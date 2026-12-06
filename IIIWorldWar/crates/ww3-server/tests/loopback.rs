//! Uçtan uca: gerçek veriyle sunucu + iki istemci (yetki, görüş ayrımı, RPC, keşif).

use std::{
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use ww3_core::{
    WorldMap,
    data::GameData,
    nav::{NAV_H, NAV_W, NavGrid},
    sim::{Command, CountryDetail, Simulation},
};
use ww3_server::{
    client::{NetClient, ServerEvent},
    discovery,
    proto::{self, Lobby, RpcRequest},
    server::{self, ServerConfig},
};

const GEOJSON: &[u8] = include_bytes!("../../../data/geo/countries_50m.geojson");
const COUNTRIES: &str = include_str!("../../../data/countries.json");
const BLOCS: &str = include_str!("../../../data/blocs.json");
const TERRAIN: &[u8] = include_bytes!("../../../data/terrain.bin");
const CITIES: &str = include_str!("../../../data/cities.json");

#[derive(Default)]
struct Seen {
    host: Option<bool>,
    lobby: Option<Lobby>,
    /// Son WW3F karesindeki (tick, oyuncu, duraklatıldı)
    frame: Option<(u32, i16, bool)>,
    units: usize,
    errors: Vec<String>,
    closed: bool,
}

fn connect(port: u16, name: &str, hash: u64) -> (NetClient, Arc<Mutex<Seen>>) {
    let seen = Arc::new(Mutex::new(Seen::default()));
    let s = seen.clone();
    let c = NetClient::connect(&format!("127.0.0.1:{port}"), name, hash, move |ev| {
        let mut g = s.lock().unwrap();
        match ev {
            ServerEvent::Welcome(w) => g.host = Some(w.host),
            ServerEvent::Lobby(l) => g.lobby = Some(l),
            ServerEvent::Frame(b) => match &b[..4] {
                b"WW3F" => {
                    let tick = u32::from_le_bytes(b[8..12].try_into().unwrap());
                    let player = i16::from_le_bytes(b[22..24].try_into().unwrap());
                    g.frame = Some((tick, player, b[21] != 0));
                }
                b"WW3U" => g.units = u32::from_le_bytes(b[12..16].try_into().unwrap()) as usize,
                _ => {}
            },
            ServerEvent::Error(e) => g.errors.push(e),
            ServerEvent::Closed(_) => g.closed = true,
        }
    })
    .unwrap();
    (c, seen)
}

fn wait(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(20);
    while !ok() {
        assert!(Instant::now() < end, "zaman aşımı: {what}");
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn two_players_authoritative_session() {
    let map = WorldMap::from_geojson(GEOJSON, 4096, 2048).unwrap();
    let nav = NavGrid::build(
        &map.ids,
        map.width,
        map.height,
        TERRAIN,
        NAV_W,
        NAV_H,
        &map.countries,
    );
    let data = Arc::new(
        GameData::build(map.countries, COUNTRIES, BLOCS, &[])
            .unwrap()
            .with_nav(nav)
            .with_cities(CITIES)
            .unwrap(),
    );
    let hash = proto::data_hash(&data);
    let (tur, grc) = (
        data.index_of("TUR").unwrap() as u16,
        data.index_of("GRC").unwrap() as u16,
    );

    let cfg = ServerConfig {
        name: "Test".into(),
        port: 0,
        max_players: 2,
        discovery: true,
    };
    let srv = server::start(Simulation::new_game(data.clone()), cfg).unwrap();
    let port = srv.port();

    // Yanlış veriyle bağlanan reddedilir
    let (_bad, bad_seen) = connect(port, "Bad", hash ^ 1);
    wait("veri uyuşmazlığı reddi", || {
        bad_seen.lock().unwrap().closed
    });
    assert_eq!(bad_seen.lock().unwrap().errors, ["data_mismatch"]);

    let (a, sa) = connect(port, "Ayşe", hash);
    wait("A karşılama", || sa.lock().unwrap().host.is_some());
    let (b, sb) = connect(port, "Boris", hash);
    wait("B karşılama", || sb.lock().unwrap().host.is_some());
    assert_eq!(
        sa.lock().unwrap().host,
        Some(true),
        "ilk bağlanan ev sahibidir"
    );
    assert_eq!(sb.lock().unwrap().host, Some(false));

    // Sunucu dolu
    let (_c, sc) = connect(port, "Cem", hash);
    wait("dolu sunucu reddi", || sc.lock().unwrap().closed);
    assert_eq!(sc.lock().unwrap().errors, ["server_full"]);

    // Ülke sahiplenme: aynı ülke iki kişiye verilmez
    a.claim(Some(tur)).unwrap();
    wait("A → TUR", || {
        sa.lock().unwrap().frame.is_some_and(|f| f.1 == tur as i16)
    });
    b.claim(Some(tur)).unwrap();
    wait("B reddi", || {
        sb.lock()
            .unwrap()
            .errors
            .contains(&"country_taken".to_owned())
    });
    b.claim(Some(grc)).unwrap();
    wait("B → GRC", || {
        sb.lock().unwrap().frame.is_some_and(|f| f.1 == grc as i16)
    });
    wait("lobi", || {
        sa.lock()
            .unwrap()
            .lobby
            .as_ref()
            .is_some_and(|l| l.players.iter().filter(|p| p.country.is_some()).count() == 2)
    });
    assert_eq!(srv.read(|s| s.human_list().len()), 2);

    // Fog of War istemci başına: iki oyuncu farklı sayıda birim görür
    wait("birim kareleri", || {
        sa.lock().unwrap().units > 0 && sb.lock().unwrap().units > 0
    });
    assert_ne!(sa.lock().unwrap().units, sb.lock().unwrap().units);

    // Yetki: B, A'nın ülkesinin vergisini değiştiremez; A kendi vergisini değiştirir
    let tax0 = srv.read(|s| s.state.countries[tur as usize].tax_rate);
    b.command(&Command::SetTaxRate {
        country: tur,
        rate: 0.55,
    })
    .unwrap();
    b.command(&Command::SetAiAggression { value: 1.0 }).unwrap(); // ev sahibi değil → yok sayılır
    b.control(None, Some(false)).unwrap(); // ev sahibi değil → duraklatma kalkmaz
    a.command(&Command::SetAiAggression { value: 0.0 }).unwrap();
    thread::sleep(Duration::from_millis(300));
    assert_eq!(srv.read(|s| s.state.countries[tur as usize].tax_rate), tax0);
    assert_eq!(srv.read(|s| s.state.ai_aggression), 0.0);
    assert!(
        sa.lock().unwrap().frame.unwrap().2,
        "B duraklatmayı kaldıramaz"
    );
    a.command(&Command::SetTaxRate {
        country: tur,
        rate: 0.31,
    })
    .unwrap();
    wait("A vergi", || {
        (srv.read(|s| s.state.countries[tur as usize].tax_rate) - 0.31).abs() < 1e-9
    });

    // RPC: ayrıntı herkese, diplomasi yalnızca kendi ülkene
    let d: Option<CountryDetail> = serde_json::from_slice(
        &b.rpc(&RpcRequest::Detail { index: tur }, Duration::from_secs(5))
            .unwrap(),
    )
    .unwrap();
    assert_eq!(d.unwrap().iso3, "TUR");
    let spy = b
        .rpc(
            &RpcRequest::DiplomacyOverview { player: tur },
            Duration::from_secs(5),
        )
        .unwrap();
    assert_eq!(spy, b"null");
    let own = b
        .rpc(
            &RpcRequest::DiplomacyOverview { player: grc },
            Duration::from_secs(5),
        )
        .unwrap();
    assert_ne!(own, b"null");

    // Ev sahibi oyunu başlatır: saat iki istemcide de ilerler
    a.control(Some(4), Some(false)).unwrap();
    wait("saat ilerliyor", || {
        sa.lock().unwrap().frame.is_some_and(|f| f.0 >= 24)
            && sb.lock().unwrap().frame.is_some_and(|f| f.0 >= 24)
    });

    // LAN keşfi (yayın kapalı ortamlarda geri döngü yanıtı yeter)
    match discovery::discover(Duration::from_millis(600)) {
        Ok(games) => {
            if let Some(g) = games.iter().find(|g| g.info.port == port) {
                assert_eq!(g.info.name, "Test");
                assert_eq!(g.info.players, 2);
            } else {
                eprintln!("uyarı: keşif yanıtı alınamadı (UDP kısıtlı ortam olabilir)");
            }
        }
        Err(e) => eprintln!("uyarı: keşif çalıştırılamadı: {e}"),
    }

    // Ev sahibi ayrılınca B devralır, A'nın ülkesi yapay zekâya döner
    a.close();
    wait("ev sahipliği devri", || {
        sb.lock().unwrap().host == Some(true)
    });
    wait("insan listesi", || {
        srv.read(|s| s.human_list()) == vec![grc]
    });
    assert_eq!(srv.player_count(), 1);
    srv.shutdown();
    wait("sunucu kapanışı", || sb.lock().unwrap().closed);
}
