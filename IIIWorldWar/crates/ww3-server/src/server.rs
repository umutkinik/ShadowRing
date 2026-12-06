//! Yetkili sunucu: simülasyonu sürer, komutları doğrular, her istemciye kendi görüşünü akıtır.

use std::{
    io,
    net::{Shutdown, TcpListener, TcpStream},
    sync::{
        Arc, Condvar, Mutex, MutexGuard,
        mpsc::{SyncSender, TrySendError, sync_channel},
    },
    thread,
    time::{Duration, Instant},
};

use ww3_core::{
    sim::{Command, Simulation, Speed},
    snapshot,
};

use crate::discovery::{self, LanInfo};
use crate::proto::{self, Claim, Control, Hello, Lobby, PlayerInfo, RpcRequest, Welcome, kind};

const MAX_CATCHUP_TICKS: u32 = 48;
const UNITS_INTERVAL: Duration = Duration::from_millis(80);
const LAYERS_INTERVAL: Duration = Duration::from_millis(500);
/// İstemci başına bekleyen çerçeve kuyruğu; dolarsa istemci çok yavaştır ve düşürülür.
const SEND_QUEUE: usize = 512;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub name: String,
    /// 0 = işletim sistemi boş bir port seçer.
    pub port: u16,
    pub max_players: u32,
    /// LAN keşif yanıtlayıcısını aç.
    pub discovery: bool,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            name: "III World War".into(),
            port: proto::DEFAULT_PORT,
            max_players: 16,
            discovery: true,
        }
    }
}

struct Client {
    id: u32,
    name: String,
    country: Option<u16>,
    host: bool,
    tx: SyncSender<Vec<u8>>,
    stream: TcpStream,
    dead: bool,
    force_full: bool,
    sent_revision: u32,
    sent_tick: u32,
    sent_flags: (u8, bool),
    units_tick: u32,
    units_at: Instant,
    layers_key: (u32, u32),
    layers_at: Instant,
}

impl Client {
    fn send(&mut self, bytes: Vec<u8>) {
        if self.dead {
            return;
        }
        match self.tx.try_send(bytes) {
            Ok(()) => {}
            Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => self.dead = true,
        }
    }

    fn reset_stream(&mut self) {
        self.force_full = true;
        self.units_tick = u32::MAX;
        self.layers_key = (u32::MAX, u32::MAX);
    }
}

struct Shared {
    sim: Simulation,
    speed: Speed,
    paused: bool,
    clients: Vec<Client>,
    next_id: u32,
    shutdown: bool,
    name: String,
    max_players: u32,
}

impl Shared {
    fn lobby(&self) -> Lobby {
        Lobby {
            players: self
                .clients
                .iter()
                .filter(|c| !c.dead)
                .map(|c| PlayerInfo {
                    id: c.id,
                    name: c.name.clone(),
                    country: c.country,
                    host: c.host,
                })
                .collect(),
            max_players: self.max_players,
        }
    }

    fn broadcast(&mut self, bytes: &[u8]) {
        for c in &mut self.clients {
            c.send(bytes.to_vec());
        }
    }

    /// Lobi değişti: insan listesini simülasyona işle, herkese duyur.
    fn sync_lobby(&mut self) {
        let humans: Vec<u16> = self
            .clients
            .iter()
            .filter(|c| !c.dead)
            .filter_map(|c| c.country)
            .collect();
        self.sim.set_humans(humans);
        let msg = proto::json_frame(kind::LOBBY, &self.lobby());
        self.broadcast(&msg);
    }

    /// Ölü istemcileri ayıkla; ev sahibi gittiyse en eski istemci devralır.
    fn reap(&mut self) {
        if !self.clients.iter().any(|c| c.dead) {
            return;
        }
        for c in self.clients.iter().filter(|c| c.dead) {
            let _ = c.stream.shutdown(Shutdown::Both);
            log::info!("oyuncu ayrıldı: {} (#{})", c.name, c.id);
        }
        self.clients.retain(|c| !c.dead);
        if !self.clients.iter().any(|c| c.host) {
            if let Some(c) = self.clients.first_mut() {
                c.host = true;
                let w = Welcome {
                    client_id: c.id,
                    host: true,
                    server_name: self.name.clone(),
                };
                c.send(proto::json_frame(kind::WELCOME, &w));
            }
        }
        if self.clients.is_empty() {
            self.paused = true; // kimse yokken dünya ilerlemesin
        }
        self.sync_lobby();
    }
}

type Inner = Arc<(Mutex<Shared>, Condvar)>;

fn lock(inner: &Inner) -> MutexGuard<'_, Shared> {
    inner.0.lock().unwrap_or_else(|p| p.into_inner())
}

/// Çalışan sunucunun tutamacı; bırakılınca sunucu kapanır.
pub struct ServerHandle {
    inner: Inner,
    port: u16,
}

impl ServerHandle {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Simülasyona salt-okur erişim (ev sahibinin kayıt alması için).
    pub fn read<R>(&self, f: impl FnOnce(&Simulation) -> R) -> R {
        f(&lock(&self.inner).sim)
    }

    pub fn player_count(&self) -> usize {
        lock(&self.inner).clients.len()
    }

    pub fn shutdown(&self) {
        let mut g = lock(&self.inner);
        g.shutdown = true;
        for c in &g.clients {
            let _ = c.stream.shutdown(Shutdown::Both);
        }
        drop(g);
        self.inner.1.notify_all();
    }
}

impl Drop for ServerHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// Sunucuyu başlatır (duraklatılmış). `sim`: yeni oyun ya da yüklenmiş kayıt.
pub fn start(mut sim: Simulation, cfg: ServerConfig) -> io::Result<ServerHandle> {
    let listener = TcpListener::bind(("0.0.0.0", cfg.port))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    // Tek oyunculu "oyuncu" alanı sunucuda kullanılmaz; insanlar lobiden gelir.
    sim.state.player = None;
    let data_hash = proto::data_hash(&sim.data);
    let inner: Inner = Arc::new((
        Mutex::new(Shared {
            sim,
            speed: Speed::X1,
            paused: true,
            clients: Vec::new(),
            next_id: 1,
            shutdown: false,
            name: proto::clean_name(&cfg.name),
            max_players: cfg.max_players.clamp(1, 64),
        }),
        Condvar::new(),
    ));

    let acc = inner.clone();
    thread::Builder::new()
        .name("ww3-accept".into())
        .spawn(move || accept_loop(listener, acc, data_hash))?;
    let tick = inner.clone();
    thread::Builder::new()
        .name("ww3-server-sim".into())
        .spawn(move || run(tick))?;
    if cfg.discovery {
        let d = inner.clone();
        let id = discovery::session_id();
        let info = move || {
            let g = lock(&d);
            (!g.shutdown).then(|| LanInfo {
                id,
                name: g.name.clone(),
                port,
                players: g.clients.len() as u32,
                max_players: g.max_players,
                protocol: proto::PROTOCOL,
                tick: g.sim.state.tick,
            })
        };
        if let Err(e) = discovery::serve(info) {
            log::warn!("LAN keşfi başlatılamadı (oyun yine de IP ile bulunabilir): {e}");
        }
    }
    log::info!("sunucu dinliyor: 0.0.0.0:{port}");
    Ok(ServerHandle { inner, port })
}

fn accept_loop(listener: TcpListener, inner: Inner, data_hash: u64) {
    loop {
        if lock(&inner).shutdown {
            return;
        }
        match listener.accept() {
            Ok((stream, addr)) => {
                let inner = inner.clone();
                let _ = thread::Builder::new()
                    .name("ww3-client".into())
                    .spawn(move || {
                        if let Err(e) = serve_client(stream, inner, data_hash) {
                            log::debug!("istemci {addr} kapandı: {e}");
                        }
                    });
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(100))
            }
            Err(e) => {
                log::warn!("bağlantı kabul edilemedi: {e}");
                thread::sleep(Duration::from_millis(250));
            }
        }
    }
}

fn reject(stream: &mut TcpStream, why: &str) -> io::Result<()> {
    proto::write_frame(stream, kind::ERROR, why.as_bytes())?;
    let _ = stream.shutdown(Shutdown::Both);
    Err(io::Error::other(why.to_owned()))
}

fn serve_client(mut stream: TcpStream, inner: Inner, data_hash: u64) -> io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    // El sıkışma zaman aşımı: bağlanıp susan soketler iş parçacığı tutmasın.
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let (k, payload) = proto::read_frame(&mut stream, proto::MAX_CLIENT_FRAME)?;
    let hello: Hello = match (k, serde_json::from_slice(&payload)) {
        (kind::HELLO, Ok(h)) => h,
        _ => return reject(&mut stream, "bad_hello"),
    };
    if hello.protocol != proto::PROTOCOL {
        return reject(&mut stream, "version_mismatch");
    }
    if hello.data_hash != data_hash {
        return reject(&mut stream, "data_mismatch");
    }
    stream.set_read_timeout(None)?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;

    let (tx, rx) = sync_channel::<Vec<u8>>(SEND_QUEUE);
    let id = {
        let mut g = lock(&inner);
        if g.shutdown {
            return Ok(());
        }
        if g.clients.len() as u32 >= g.max_players {
            drop(g);
            return reject(&mut stream, "server_full");
        }
        let id = g.next_id;
        g.next_id += 1;
        let host = g.clients.is_empty();
        let now = Instant::now();
        let mut c = Client {
            id,
            name: proto::clean_name(&hello.name),
            country: None,
            host,
            tx,
            stream: stream.try_clone()?,
            dead: false,
            force_full: true,
            sent_revision: 0,
            sent_tick: u32::MAX,
            sent_flags: (0, true),
            units_tick: u32::MAX,
            units_at: now,
            layers_key: (u32::MAX, u32::MAX),
            layers_at: now,
        };
        log::info!(
            "oyuncu katıldı: {} (#{id}){}",
            c.name,
            if host { " [ev sahibi]" } else { "" }
        );
        c.send(proto::json_frame(
            kind::WELCOME,
            &Welcome {
                client_id: id,
                host,
                server_name: g.name.clone(),
            },
        ));
        g.clients.push(c);
        g.sync_lobby();
        id
    };
    inner.1.notify_all();

    // Yazıcı: kuyruktaki çerçeveleri sokete döker.
    let mut w = stream.try_clone()?;
    let writer = thread::Builder::new()
        .name("ww3-client-tx".into())
        .spawn(move || {
            use std::io::Write;
            while let Ok(bytes) = rx.recv() {
                if w.write_all(&bytes).is_err() {
                    break;
                }
            }
            let _ = w.shutdown(Shutdown::Both);
        })?;

    // Okuyucu
    let result = loop {
        match proto::read_frame(&mut stream, proto::MAX_CLIENT_FRAME) {
            Ok((k, payload)) => {
                let mut g = lock(&inner);
                if g.shutdown {
                    break Ok(());
                }
                handle(&mut g, id, k, &payload);
                drop(g);
                inner.1.notify_all();
            }
            Err(e) => break Err(e),
        }
    };
    {
        let mut g = lock(&inner);
        if let Some(c) = g.clients.iter_mut().find(|c| c.id == id) {
            c.dead = true;
        }
        g.reap();
    }
    let _ = writer.join();
    result
}

fn handle(g: &mut Shared, id: u32, k: u8, payload: &[u8]) {
    let Some(ci) = g.clients.iter().position(|c| c.id == id) else {
        return;
    };
    let (host, country) = (g.clients[ci].host, g.clients[ci].country);
    match k {
        kind::CLAIM => {
            if let Ok(claim) = serde_json::from_slice::<Claim>(payload) {
                claim_country(g, ci, claim.country);
            }
        }
        kind::COMMAND => {
            let Ok(cmd) = serde_json::from_slice::<Command>(payload) else {
                return;
            };
            match (&cmd, cmd.actor()) {
                // Tek oyunculu arayüzle uyum: oyuncu atama = ülke sahiplenme.
                (Command::SetPlayer { country }, _) => return claim_country(g, ci, Some(*country)),
                (Command::ClearPlayer, _) => return claim_country(g, ci, None),
                // Oturum ayarları yalnızca ev sahibinden
                (_, None) if !host => return,
                // Ülke komutları: yalnızca kendi ülken için
                (_, Some(actor)) if Some(actor) != country => return,
                _ => {}
            }
            g.sim.queue(cmd);
            if g.paused {
                g.sim.flush_commands();
                for c in &mut g.clients {
                    c.units_tick = u32::MAX;
                }
            }
        }
        kind::CONTROL => {
            if !host {
                return;
            }
            if let Ok(ctl) = serde_json::from_slice::<Control>(payload) {
                if let Some(s) = ctl.speed {
                    g.speed = match s {
                        2 => Speed::X2,
                        4 => Speed::X4,
                        _ => Speed::X1,
                    };
                }
                if let Some(p) = ctl.paused {
                    g.paused = p;
                }
            }
        }
        kind::RPC => {
            if payload.len() < 4 {
                return;
            }
            let Ok(req) = serde_json::from_slice::<RpcRequest>(&payload[4..]) else {
                return;
            };
            // Gizli bilgi sızmasın: diplomasi görünümleri yalnızca kendi ülken için.
            let own = |p: u16| Some(p) == country;
            let body = match req {
                RpcRequest::Detail { index } => serde_json::to_vec(&g.sim.detail(index as usize)),
                RpcRequest::Relations { index } => {
                    serde_json::to_vec(&g.sim.relations_row(index as usize))
                }
                RpcRequest::WarSummary { player } => serde_json::to_vec(&g.sim.war_summary(player)),
                RpcRequest::Diplomacy { player, target } if own(player) => {
                    serde_json::to_vec(&g.sim.diplomacy(player, target))
                }
                RpcRequest::NuclearPreview { player, cell } if own(player) => {
                    serde_json::to_vec(&g.sim.nuclear_preview(player, cell))
                }
                RpcRequest::Objectives { player } if own(player) => {
                    serde_json::to_vec(&g.sim.objectives(player))
                }
                RpcRequest::DiplomacyOverview { player } if own(player) => {
                    serde_json::to_vec(&g.sim.diplomacy_overview(player))
                }
                _ => Ok(b"null".to_vec()),
            }
            .unwrap_or_else(|_| b"null".to_vec());
            let mut out = payload[..4].to_vec();
            out.extend_from_slice(&body);
            g.clients[ci].send(proto::frame(kind::RPC_REPLY, &out));
        }
        _ => {}
    }
}

fn claim_country(g: &mut Shared, ci: usize, country: Option<u16>) {
    if let Some(c) = country {
        let n = g.sim.data.len();
        let id = g.clients[ci].id;
        if c as usize >= n
            || g.sim.state.countries[c as usize].capitulated
            || g.clients.iter().any(|o| o.id != id && o.country == Some(c))
        {
            g.clients[ci].send(proto::frame(kind::ERROR, b"country_taken"));
            return;
        }
    }
    g.clients[ci].country = country;
    if let Some(c) = country {
        g.sim.on_human_joined(c);
    }
    g.clients[ci].reset_stream();
    g.sync_lobby();
}

fn run(inner: Inner) {
    let mut last = Instant::now();
    let mut carry = 0.0f64;
    loop {
        let mut g = lock(&inner);
        if g.shutdown {
            return;
        }
        let running = !g.paused && !g.clients.is_empty();
        if running {
            let now = Instant::now();
            let due = now.duration_since(last).as_secs_f64() * g.speed.ticks_per_second() + carry;
            last = now;
            let ticks = (due.floor() as u32).min(MAX_CATCHUP_TICKS);
            carry = if ticks == MAX_CATCHUP_TICKS {
                0.0
            } else {
                due - ticks as f64
            };
            for _ in 0..ticks {
                g.sim.step();
            }
        } else {
            last = Instant::now();
            carry = 0.0;
        }
        emit(&mut g);
        g.reap();
        let wait = if running {
            Duration::from_secs_f64((1.0 / g.speed.ticks_per_second()).min(1.0 / 30.0))
        } else {
            Duration::from_millis(250)
        };
        let _ = inner.1.wait_timeout(g, wait);
    }
}

/// Tek oyunculu sürücüyle aynı politika, istemci başına: saat/ülke karesi her tick, ülke verisi
/// yalnızca revizyon değişince; birimler ≤ 12 Hz (istemcinin Fog of War'ı ile); katmanlar ≤ 2 Hz.
fn emit(g: &mut Shared) {
    let events = g.sim.take_events();
    if !events.is_empty() {
        let msg = proto::frame(kind::FRAME, &snapshot::encode_events(&events));
        g.broadcast(&msg);
    }
    let Shared {
        sim,
        clients,
        speed,
        paused,
        ..
    } = g;
    let flags = (speed.code(), *paused);
    let (tick, revision) = (sim.state.tick, sim.revision());
    let now = Instant::now();
    for c in clients.iter_mut().filter(|c| !c.dead) {
        let full = c.force_full || revision != c.sent_revision;
        if full || tick != c.sent_tick || flags != c.sent_flags {
            c.send(proto::frame(
                kind::FRAME,
                &snapshot::encode_for(sim, *speed, *paused, full, c.country),
            ));
            c.sent_tick = tick;
            c.sent_revision = revision;
            c.sent_flags = flags;
            c.force_full = false;
        }
        if tick != c.units_tick
            && (c.units_tick == u32::MAX || now.duration_since(c.units_at) >= UNITS_INTERVAL)
        {
            c.send(proto::frame(
                kind::FRAME,
                &snapshot::encode_units(sim, c.country),
            ));
            c.units_tick = tick;
            c.units_at = now;
        }
        let key = (sim.state.control_rev, sim.supply_grid().1);
        if key != c.layers_key
            && (c.layers_key.0 == u32::MAX || now.duration_since(c.layers_at) >= LAYERS_INTERVAL)
        {
            if let Some(bytes) = snapshot::encode_layers_for(sim, c.country) {
                c.send(proto::frame(kind::FRAME, &bytes));
            }
            c.layers_key = key;
            c.layers_at = now;
        }
    }
}
