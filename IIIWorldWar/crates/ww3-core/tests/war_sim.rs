//! Gerçek dünya + askeri sistem: konuşlanma, yapay zekâ ile savaş, ikmal, performans, determinizm.

use std::{sync::Arc, time::Instant};

use ww3_core::{
    WorldMap,
    data::GameData,
    military::UnitKind,
    nav::{NAV_H, NAV_W, NavGrid},
    save,
    sim::{Command, Simulation},
    state::TICKS_PER_DAY,
    war::GameEvent,
};

const GEOJSON: &[u8] = include_bytes!("../../../data/geo/countries_50m.geojson");
const COUNTRIES: &str = include_str!("../../../data/countries.json");
const BLOCS: &str = include_str!("../../../data/blocs.json");
const TERRAIN: &[u8] = include_bytes!("../../../data/terrain.bin");
const CITIES: &str = include_str!("../../../data/cities.json");

fn data() -> Arc<GameData> {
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
    Arc::new(
        GameData::build(map.countries, COUNTRIES, BLOCS, &[])
            .unwrap()
            .with_nav(nav)
            .with_cities(CITIES)
            .unwrap(),
    )
}

#[test]
fn world_war_scenario() {
    let data = data();
    let t = Instant::now();
    let mut sim = Simulation::new_game(data.clone());
    eprintln!(
        "yeni oyun + konuşlanma: {:?}, {} birim",
        t.elapsed(),
        sim.state.units.len()
    );
    assert!(
        sim.state.units.len() >= 2000,
        "en az 2000 birim beklenir: {}",
        sim.state.units.len()
    );

    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (rus, ukr, usa, tur) = (iso("RUS"), iso("UKR"), iso("USA"), iso("TUR"));
    let count = |sim: &Simulation, c: u16, k: Option<UnitKind>| {
        sim.state
            .units
            .iter()
            .filter(|u| u.owner == c && k.is_none_or(|k| u.kind == k))
            .count()
    };
    eprintln!(
        "USA {} (zırh {}, filo {}, hava {}) · TUR {} · RUS {} · UKR {}",
        count(&sim, usa, None),
        count(&sim, usa, Some(UnitKind::Armor)),
        count(&sim, usa, Some(UnitKind::Fleet)),
        count(&sim, usa, Some(UnitKind::AirWing)),
        count(&sim, tur, None),
        count(&sim, rus, None),
        count(&sim, ukr, None)
    );
    assert!(count(&sim, usa, Some(UnitKind::Fleet)) >= 10);
    assert!(count(&sim, tur, None) >= 30);
    // Envanter birimlere dönüştü (rezerv kaldı)
    let tanks = sim.state.countries[tur as usize].equipment.tanks;
    assert!(
        tanks < 2200.0 * 0.5 && tanks > 0.0,
        "TUR rezerv tank {tanks}"
    );

    sim.queue(Command::SetAiAggression { value: 0.0 }); // yalnızca senaryodaki savaş
    sim.queue(Command::DeclareWar {
        country: rus,
        target: ukr,
    });
    let ctl0 = sim.state.control_rev;
    let t = Instant::now();
    let days = 60;
    let mut events = Vec::new();
    for _ in 0..days * TICKS_PER_DAY {
        sim.step();
        events.extend(sim.take_events());
    }
    let el = t.elapsed();
    eprintln!(
        "{days} gün savaş: {el:?} ({:.1} ms/gün)",
        el.as_secs_f64() * 1000.0 / days as f64
    );
    assert!(
        matches!(events[0], GameEvent::WarDeclared { attacker, defender, .. } if attacker == rus && defender == ukr)
    );

    // Başkent olayı yalnızca başkent gerçekten el değiştirdiğinde üretilir: aynı ülke için art arda
    // gelen iki olayın ele geçireni farklı olmalı (aynı işgalci başkentten her geçtiğinde yinelenmez).
    let mut last_captor = std::collections::BTreeMap::new();
    for e in &events {
        if let GameEvent::CapitalCaptured { by, country } = e {
            assert_ne!(
                last_captor.insert(*country, *by),
                Some(*by),
                "başkent olayı yinelendi: {e:?}"
            );
        }
    }

    let ukr_cells = &data.nav.as_ref().unwrap().country_cells[ukr as usize];
    let occupied = ukr_cells
        .iter()
        .filter(|&&c| sim.state.controller[c as usize] != ukr + 1)
        .count();
    let moving = sim
        .state
        .units
        .iter()
        .filter(|u| u.owner == rus && !u.path.is_empty())
        .count();
    eprintln!(
        "UKR işgal: {occupied}/{} hücre · RUS hareketli birim {moving} · kayıplar RUS {:.0} UKR {:.0} · yorgunluk {:.2}/{:.2}",
        ukr_cells.len(),
        sim.state.countries[rus as usize].casualties,
        sim.state.countries[ukr as usize].casualties,
        sim.state.countries[rus as usize].war_weariness,
        sim.state.countries[ukr as usize].war_weariness,
    );
    assert!(sim.state.control_rev != ctl0, "toprak el değiştirmeli");
    assert!(
        sim.state.countries[ukr as usize].casualties > 0.0,
        "çatışma olmalı"
    );
    // İkmal hesaplandı
    let sup: f32 = sim
        .state
        .units
        .iter()
        .filter(|u| u.owner == rus)
        .map(|u| u.supply)
        .sum::<f32>()
        / count(&sim, rus, None).max(1) as f32;
    assert!(sup > 0.3 && sup <= 1.0, "ortalama ikmal {sup}");

    // Fog of War: UKR oyuncusu gibi bakınca uzaktaki Rus birimleri (ör. Uzak Doğu) gönderilmez.
    let all = ww3_core::snapshot::encode_units(&sim, None);
    let fog = ww3_core::snapshot::encode_units(&sim, Some(ukr));
    let count_of = |b: &[u8]| u32::from_le_bytes(b[12..16].try_into().unwrap());
    eprintln!(
        "birim karesi: tümü {} · UKR görüşü {} ({} KB)",
        count_of(&all),
        count_of(&fog),
        all.len() / 1024
    );
    assert!(count_of(&fog) < count_of(&all) / 2);
    let layers = ww3_core::snapshot::encode_layers(&sim, true).unwrap();
    assert_eq!(
        layers.len(),
        24 + 720 * 360 * 2 + 720 * 360 * (sim.supply_grid().0.is_some() as usize)
    );
    let d = sim.detail(rus as usize).unwrap();
    assert!(d.at_war_with.contains(&ukr));

    // Kayıt → yükleme → aynı gelecek (birimler dahil)
    let bytes = save::encode(&sim.state, "savaş", 0.0).unwrap();
    eprintln!("kayıt: {} KB", bytes.len() / 1024);
    let (_, st) = save::decode(&bytes).unwrap();
    let mut b = Simulation::from_state(data, st).unwrap();
    for _ in 0..TICKS_PER_DAY * 5 {
        sim.step();
        b.step();
    }
    assert_eq!(sim.state, b.state);
}

/// Barış konferansı: teslim olan ülke için ilhak / kukla / tazminat sonuçları.
#[test]
fn peace_conference_terms() {
    use ww3_core::peace::{self, Terms};
    let data = data();
    let nav = data.nav.clone().unwrap();
    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (tur, syr) = (iso("TUR"), iso("SYR"));
    let mut sim = Simulation::new_game(data.clone());
    sim.queue(Command::SetAiAggression { value: 0.0 });
    sim.queue(Command::SetPlayer { country: tur });
    sim.queue(Command::SetAutoCommand {
        country: tur,
        on: true,
    });
    sim.queue(Command::DeclareWar {
        country: tur,
        target: syr,
    });
    let mut days = 0;
    while !sim.state.countries[syr as usize].capitulated {
        for _ in 0..TICKS_PER_DAY {
            sim.step();
        }
        days += 1;
        assert!(days < 400, "Suriye 400 günde teslim olmadı");
    }
    eprintln!("Suriye {days}. günde teslim oldu");
    // Oyuncu galip: konferans kararını bekler (yapay zekâ gibi hemen çözülmez)
    assert!(
        sim.state
            .conferences
            .iter()
            .any(|c| c.loser == syr && c.victor == tur)
    );
    let view = sim.detail(tur as usize).unwrap().conferences;
    assert_eq!(view.len(), 1);
    assert!(view[0].annex_share > 0.5 && view[0].reparations > 0.0);
    let cells = &nav.country_cells[syr as usize];
    let base = sim.state.clone();

    // 1) İlhak: tüm Suriye hücreleri başkasının, ekonomi galibe eklenir, ülke haritadan silinir
    let gdp0 = sim.state.countries[tur as usize].gdp;
    sim.queue(Command::PeaceTerms {
        country: tur,
        loser: syr,
        terms: Terms::Annex,
    });
    sim.step();
    assert_eq!(peace::annexed_by(&sim.state, syr), Some(tur));
    assert!(
        cells
            .iter()
            .all(|&c| sim.state.controller[c as usize] != syr + 1)
    );
    assert!(sim.state.countries[tur as usize].gdp > gdp0);
    assert!(sim.state.countries[syr as usize].capitulated && sim.state.conferences.is_empty());
    let layers = ww3_core::snapshot::encode_layers(&sim, false).unwrap();
    let occ = |c: u32| {
        u16::from_le_bytes(
            layers[24 + c as usize * 2..26 + c as usize * 2]
                .try_into()
                .unwrap(),
        )
    };
    assert!(
        occ(cells[0]) & 0x8000 != 0,
        "ilhak edilen hücre kalıcı toprak olarak işaretlenmeli"
    );
    // İlhak edilen toprak sonraki günlerde geri verilmez
    for _ in 0..TICKS_PER_DAY * 3 {
        sim.step();
    }
    assert!(
        cells
            .iter()
            .all(|&c| sim.state.controller[c as usize] != syr + 1)
    );

    // 2) Kukla: ülke geri kurulur, müttefik olur, haraç öder
    let mut sim = Simulation::from_state(data.clone(), base.clone()).unwrap();
    sim.queue(Command::PeaceTerms {
        country: tur,
        loser: syr,
        terms: Terms::Puppet,
    });
    sim.step();
    assert_eq!(peace::puppet_of(&sim.state, syr), Some(tur));
    assert!(!sim.state.countries[syr as usize].capitulated);
    assert!(
        cells
            .iter()
            .all(|&c| sim.state.controller[c as usize] == syr + 1)
    );
    assert!(ww3_core::war::allied(&data, &sim.state, tur, syr));

    // 3) Tazminat: serbest bırakılır, borçlanır, saldırmazlık paktı kurulur
    let mut sim = Simulation::from_state(data.clone(), base).unwrap();
    let debt0 = sim.state.countries[syr as usize].debt;
    sim.queue(Command::PeaceTerms {
        country: tur,
        loser: syr,
        terms: Terms::Liberate,
    });
    // Galip olmayan ülkenin kararı yok sayılır
    sim.queue(Command::PeaceTerms {
        country: syr,
        loser: syr,
        terms: Terms::Annex,
    });
    sim.step();
    assert!(
        !sim.state.countries[syr as usize].capitulated
            && sim.state.countries[syr as usize].debt > debt0
    );
    assert!(ww3_core::diplomacy::has_pact(
        &sim.state,
        tur,
        syr,
        ww3_core::diplomacy::PactKind::NonAggression
    ));
    assert!(peace::annexed_by(&sim.state, syr).is_none());
}

/// Nükleer saldırı: mühimmat harcanır, birlikler erir, gerilim ve dünya tepkisi yükselir;
/// nükleer güce sahip yapay zekâ kurban misilleme yapar.
#[test]
fn nuclear_strike_and_retaliation() {
    use ww3_core::nuclear;
    let data = data();
    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (ind, pak, bra) = (iso("IND"), iso("PAK"), iso("BRA"));
    let mut sim = Simulation::new_game(data.clone());
    sim.queue(Command::SetAiAggression { value: 0.0 });
    sim.queue(Command::SetPlayer { country: ind });
    sim.step();
    // Savaşta değilken vurulamaz
    let cell = sim
        .state
        .units
        .iter()
        .find(|u| u.owner == pak && u.kind == UnitKind::Infantry)
        .unwrap()
        .cell;
    assert_eq!(
        sim.nuclear_preview(ind, cell).blocked.as_deref(),
        Some("notAtWar")
    );
    sim.queue(Command::DeclareWar {
        country: ind,
        target: pak,
    });
    sim.step();
    let p = sim.nuclear_preview(ind, cell);
    assert!(
        p.blocked.is_none()
            && p.target == Some(pak)
            && p.first_use
            && p.retaliation
            && p.enemy_units > 0,
        "{p:?}"
    );

    let (w0, t0) = (nuclear::warheads(&sim.state, ind), sim.state.tension);
    let rel0 = sim.relations_row(ind as usize)[bra as usize];
    let pak_w0 = nuclear::warheads(&sim.state, pak);
    let strength0: f32 = sim
        .state
        .units
        .iter()
        .filter(|u| u.cell == cell)
        .map(|u| u.strength)
        .sum();
    // Önleme şansa bağlı: isabet edene kadar (en çok 12 başlık) dene
    let mut launched = 0.0;
    let mut events = Vec::new();
    while sim.state.nuked.is_empty() && launched < 12.0 {
        sim.queue(Command::NuclearStrike { country: ind, cell });
        sim.step();
        launched += 1.0;
        events.extend(sim.take_events());
    }
    assert!(
        !sim.state.nuked.is_empty(),
        "12 başlığın hiçbiri isabet etmedi"
    );
    assert_eq!(nuclear::warheads(&sim.state, ind), w0 - launched);
    assert!(events.iter().any(
        |e| matches!(e, GameEvent::NuclearStrike { by, intercepted: false, .. } if *by == ind)
    ));
    let strength1: f32 = sim
        .state
        .units
        .iter()
        .filter(|u| u.cell == cell)
        .map(|u| u.strength)
        .sum();
    assert!(
        strength1 < strength0 * 0.5,
        "birlikler erimeli: {strength0} → {strength1}"
    );
    assert!(
        sim.state.tension >= (t0 + 30.0).min(100.0),
        "gerilim fırlamalı: {t0} → {}",
        sim.state.tension
    );
    assert!(
        sim.relations_row(ind as usize)[bra as usize] < rel0 - 15,
        "dünya tepkisi"
    );
    assert!(sim.detail(ind as usize).unwrap().nuked.contains(&cell));

    // Pakistan (nükleer yapay zekâ) ertesi gün karşılık verir
    for _ in 0..TICKS_PER_DAY * 2 {
        sim.step();
        events.extend(sim.take_events());
    }
    assert!(
        nuclear::warheads(&sim.state, pak) < pak_w0,
        "misilleme bekleniyordu"
    );
    assert!(events.iter().any(
        |e| matches!(e, GameEvent::NuclearStrike { by, target, .. } if *by == pak && *target == ind)
    ));
}

/// Hava görevleri, abluka ve çıkarma harekâtı.
#[test]
fn air_missions_blockade_and_landing() {
    use ww3_core::military::AirMission;
    use ww3_core::{airnaval, nav::Domain};
    let data = data();
    let nav = data.nav.clone().unwrap();
    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (tur, cyp, syr) = (iso("TUR"), iso("CYP"), iso("SYR"));
    let mut sim = Simulation::new_game(data.clone());
    sim.queue(Command::SetAiAggression { value: 0.0 });
    sim.queue(Command::SetPlayer { country: tur });
    sim.queue(Command::DeclareWar {
        country: tur,
        target: cyp,
    });
    sim.queue(Command::DeclareWar {
        country: tur,
        target: syr,
    });
    sim.step();
    assert!(sim.at_war(tur, cyp) && sim.at_war(tur, syr));

    // --- Stratejik bombardıman: hava ordusunun görevi değişir, Suriye sanayisi erir
    let air_army = sim
        .state
        .units
        .iter()
        .find(|u| u.owner == tur && u.kind == UnitKind::AirWing)
        .unwrap()
        .army;
    assert_ne!(air_army, 0);
    sim.queue(Command::SetAirMission {
        country: tur,
        army: air_army,
        mission: AirMission::Strategic,
    });
    let factories = |sim: &Simulation| {
        [syr, cyp]
            .iter()
            .map(|&c| {
                sim.state.countries[c as usize].mil_factories
                    + sim.state.countries[c as usize].civ_factories
            })
            .sum::<f64>()
    };
    let f0 = factories(&sim);

    // --- Abluka + çıkarma: Kıbrıs'ın bir kıyı hücresi ve önündeki su
    let target = *nav.country_cells[cyp as usize]
        .iter()
        .find(|&&c| {
            nav.neighbors8(c).any(|(x, _)| !nav.is_land(x))
                && !sim.state.units.iter().any(|u| u.cell == c)
        })
        .expect("Kıbrıs'ta boş kıyı hücresi");
    let land = sim
        .state
        .units
        .iter()
        .find(|u| u.owner == tur && u.kind == UnitKind::Infantry)
        .unwrap()
        .clone();
    // Donanma yokken çıkarma olmaz
    let m = ww3_core::war::war_matrix(&sim.state.wars, data.len());
    for f in sim
        .state
        .units
        .iter_mut()
        .filter(|u| u.owner == tur && u.kind == UnitKind::Fleet)
    {
        f.cell = nav.ports[tur as usize][0];
    }
    // Birliği kıyıya, filoları Kıbrıs limanının önüne al
    let coast = *nav.country_cells[tur as usize]
        .iter()
        .find(|&&c| nav.neighbors8(c).any(|(x, _)| !nav.is_land(x)))
        .unwrap();
    sim.state
        .units
        .iter_mut()
        .find(|u| u.id == land.id)
        .unwrap()
        .cell = coast;
    let unit = sim
        .state
        .units
        .iter()
        .find(|u| u.id == land.id)
        .unwrap()
        .clone();
    let far = airnaval::landing_days(&sim.state, &data, &nav, &m, &unit, target);
    let port = nav.ports[cyp as usize][0];
    for f in sim
        .state
        .units
        .iter_mut()
        .filter(|u| u.owner == tur && u.kind == UnitKind::Fleet)
    {
        f.cell = port;
        f.path.clear();
    }
    // Kıbrıs'ın filosu varsa uzaklaştır (deniz üstünlüğü bizde olsun)
    sim.state
        .units
        .retain(|u| !(u.owner == cyp && u.kind.domain() == Domain::Naval));
    assert!(
        airnaval::landing_days(&sim.state, &data, &nav, &m, &unit, target).is_ok(),
        "önce: {far:?}"
    );
    assert!(
        airnaval::blockade(&sim.state, &data, &nav, &m)[cyp as usize] > 0.0,
        "abluka bekleniyordu"
    );

    sim.queue(Command::MoveUnits {
        country: tur,
        units: vec![land.id],
        cell: target,
    });
    sim.step();
    let ev = sim.take_events();
    assert!(
        ev.iter().any(|e| matches!(e, GameEvent::AmphibiousLaunched { country, cell, .. } if *country == tur && *cell == target)),
        "çıkarma başlamalıydı: {ev:?}"
    );
    assert!(
        !sim.state.units.iter().any(|u| u.id == land.id),
        "birlik denizde olmalı"
    );
    assert_eq!(sim.detail(tur as usize).unwrap().in_transit, 1);

    let mut events = Vec::new();
    for _ in 0..TICKS_PER_DAY * 6 {
        sim.step();
        events.extend(sim.take_events());
    }
    // Birlik karaya çıkmış olmalı (sonraki muharebede yok olmuş olabilir; olaya bakılır)
    let landed_at = events.iter().find_map(|e| match e {
        GameEvent::Landing { country, cell } if *country == tur => Some(*cell),
        _ => None,
    });
    let cell = landed_at.expect("çıkarma olayı bekleniyordu");
    assert_eq!(nav.home[cell as usize], cyp + 1, "Kıbrıs'a çıkmalı");
    assert!(sim.state.transits.is_empty());

    // Bombardıman birkaç gün içinde iz bırakır
    for _ in 0..TICKS_PER_DAY * 10 {
        sim.step();
        events.extend(sim.take_events());
    }
    // Hedef, menzildeki en değerli düşman şehridir (Şam ya da Lefkoşa)
    let f1 = factories(&sim);
    assert!(f1 < f0, "bombardıman sanayiyi eritmeli: {f0} → {f1}");
}

#[test]
fn resupply_order_pulls_units_back() {
    let data = data();
    let mut sim = Simulation::new_game(data.clone());
    let nav = data.nav.clone().unwrap();
    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (rus, ukr) = (iso("RUS"), iso("UKR"));
    sim.queue(Command::SetAiAggression { value: 0.0 });
    sim.queue(Command::SetPlayer { country: rus });
    sim.queue(Command::DeclareWar {
        country: rus,
        target: ukr,
    });
    for _ in 0..TICKS_PER_DAY * 2 {
        sim.step();
    }
    // Bir Rus kara birliğini Ukrayna'nın içine, ikmal hattının dışına koy
    let deep = nav.capital[ukr as usize].unwrap();
    let id = {
        let u = sim
            .state
            .units
            .iter_mut()
            .find(|u| u.owner == rus && u.kind == UnitKind::Infantry)
            .unwrap();
        u.cell = deep;
        u.path.clear();
        u.id
    };
    let grid = sim.supply_grid_for(rus).unwrap().to_vec();
    assert!(
        grid[deep as usize] < 200,
        "hedef hücre ikmalsiz olmalı: {}",
        grid[deep as usize]
    );

    sim.queue(Command::Resupply {
        country: rus,
        units: vec![id],
    });
    sim.step();
    sim.step();
    let u = sim
        .state
        .units
        .iter()
        .find(|u| u.id == id)
        .expect("birim yaşıyor");
    assert!(!u.path.is_empty(), "ikmale çekilen birim yola çıkmalı");
    assert!(
        u.path.iter().any(|&c| grid[c as usize] >= 200),
        "rota iyi ikmalli bir hücreye varmalı"
    );

    // Zaten ikmalli birim için emir reddedilir
    let home = sim
        .state
        .units
        .iter()
        .find(|u| {
            u.owner == rus
                && u.kind == UnitKind::Infantry
                && u.id != id
                && grid[u.cell as usize] >= 200
        })
        .unwrap()
        .id;
    sim.queue(Command::Resupply {
        country: rus,
        units: vec![home],
    });
    sim.step();
    let ev = sim.take_events();
    assert!(ev.iter().any(
        |e| matches!(e, GameEvent::OrderFailed { reason, .. } if reason == "alreadySupplied")
    ));
}

#[test]
fn tactics_and_fire_support() {
    use ww3_core::military::Tactic;
    let data = data();
    let mut sim = Simulation::new_game(data.clone());
    let iso = |s: &str| data.index_of(s).unwrap() as u16;
    let (rus, ukr) = (iso("RUS"), iso("UKR"));
    sim.queue(Command::SetAiAggression { value: 0.0 });
    sim.queue(Command::DeclareWar {
        country: rus,
        target: ukr,
    });
    // Çatışma başlayana kadar ilerlet
    let mut engaged = None;
    for _ in 0..TICKS_PER_DAY * 40 {
        sim.step();
        if let Some(u) = sim
            .state
            .units
            .iter()
            .find(|u| u.owner == rus && u.engaged.is_some())
        {
            engaged = Some((u.id, u.engaged.unwrap()));
            break;
        }
    }
    let (id, target) = engaged.expect("Rus birliği çatışmaya girmeli");
    sim.take_events();
    sim.queue(Command::SetTactic {
        country: rus,
        units: vec![id],
        tactic: Tactic::Assault,
    });
    let org_before: f32 = sim
        .state
        .units
        .iter()
        .filter(|u| u.cell == target && u.owner == ukr)
        .map(|u| u.org)
        .sum();
    sim.queue(Command::FireSupport {
        country: rus,
        units: vec![id],
        air: true,
    });
    sim.step();
    assert_eq!(
        sim.state
            .units
            .iter()
            .find(|u| u.id == id)
            .map(|u| u.tactic),
        Some(Tactic::Assault)
    );
    let ev = sim.take_events();
    assert!(
        ev.iter().any(
            |e| matches!(e, GameEvent::FireSupport { cell, air: true, .. } if *cell == target)
        ),
        "hava saldırısı hedefi vurmalı: {ev:?}"
    );
    let org_after: f32 = sim
        .state
        .units
        .iter()
        .filter(|u| u.cell == target && u.owner == ukr)
        .map(|u| u.org)
        .sum();
    assert!(
        org_after < org_before,
        "hedefteki düşman moral kaybetmeli: {org_before} → {org_after}"
    );
    // Bekleme süresi: vuran kanatlar hemen yeniden kullanılamaz
    assert!(
        sim.state
            .units
            .iter()
            .any(|u| u.owner == rus && u.ability_ready > sim.state.tick)
    );
    // Çatışmada olmayan birlik için destek reddedilir
    let idle = sim
        .state
        .units
        .iter()
        .find(|u| u.owner == rus && u.engaged.is_none())
        .unwrap()
        .id;
    sim.queue(Command::FireSupport {
        country: rus,
        units: vec![idle],
        air: false,
    });
    sim.step();
    assert!(
        sim.take_events()
            .iter()
            .any(|e| matches!(e, GameEvent::OrderFailed { reason, .. } if reason == "notEngaged"))
    );
}
