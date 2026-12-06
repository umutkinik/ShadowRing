//! Ön yüze (TypeScript) açılan Tauri komutları.
//!
//! Kural: küçük ve seyrek veri (ayarlar, ülke listesi) JSON ile; büyük ve/veya sık veri
//! (harita raster'ı, Faz 2+ birim durumları) **ikili** (`tauri::ipc::Response`) ile gönderilir.
//! Tüm ağır işler `spawn_blocking` ile arka plan iş parçacığında yapılır; ana (UI) iş
//! parçacığı asla bloklanmaz.

use serde::Serialize;
use tauri::{
    AppHandle, Manager, State,
    ipc::{Channel, InvokeResponseBody, Response},
};
use ww3_core::{
    CountryMeta, save,
    sim::{Command, CountryDetail, Simulation, Speed},
};

use ww3_server::{discovery::LanGame, proto::RpcRequest};

use crate::{
    mods::ModInfo,
    net::{self, NetState, Session},
    saves::{self, SaveInfo},
    settings::{self, GameSettings},
    sim_host::SimHost,
    world::WorldState,
};

#[derive(Debug, thiserror::Error)]
pub enum CommandError {
    #[error("{0}")]
    Msg(String),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
}

impl From<String> for CommandError {
    fn from(s: String) -> Self {
        Self::Msg(s)
    }
}

impl Serialize for CommandError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

type CmdResult<T> = Result<T, CommandError>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    name: String,
    version: String,
    engine_version: &'static str,
    os: &'static str,
    arch: &'static str,
    debug: bool,
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
    let pkg = app.package_info();
    AppInfo {
        name: pkg.name.clone(),
        version: pkg.version.to_string(),
        engine_version: ww3_core::ENGINE_VERSION,
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        debug: cfg!(debug_assertions),
    }
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> GameSettings {
    settings::load(&app)
}

/// Ayarları doğrular, kaydeder, pencere moduna uygular ve **uygulanan** değeri döndürür.
#[tauri::command]
pub async fn save_settings(app: AppHandle, new: GameSettings) -> CmdResult<GameSettings> {
    let new = new.sanitized();
    settings::save(&app, &new)?;
    if let Some(win) = app.get_webview_window("main") {
        settings::apply_display(&win, &new.display)?;
    }
    Ok(new)
}

/// Ülke meta verisi (~240 kayıt, küçük → JSON). Statik oyun verisiyle birlikte (bloklar).
#[tauri::command]
pub async fn world_countries(app: AppHandle) -> CmdResult<Vec<CountryMeta>> {
    let world = blocking_world(app).await?;
    Ok(world.map.countries.clone())
}

/// Ülke ID raster'ı (`WW3M` ikili formatı, ~16 MB) → JS tarafında `ArrayBuffer`.
#[tauri::command]
pub async fn world_raster(app: AppHandle) -> CmdResult<Response> {
    let world = blocking_world(app).await?;
    Ok(Response::new(world.raster.as_ref().clone()))
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

// ------------------------------------------------------------------ simülasyon

/// Simülasyon karelerine abone ol (`WW3F` ikili, Channel üzerinden → `ArrayBuffer`).
#[tauri::command]
pub fn sim_subscribe(
    host: State<SimHost>,
    net: State<NetState>,
    on_frame: Channel<InvokeResponseBody>,
) {
    net.set_channel(on_frame.clone());
    host.subscribe(on_frame);
}

/// Yeni oyun (duraklatılmış). Harita/veri henüz hazır değilse hazır olmasını bekler.
#[tauri::command]
pub async fn sim_new_game(app: AppHandle) -> CmdResult<()> {
    let world = blocking_world(app.clone()).await?;
    app.state::<NetState>().leave();
    app.state::<SimHost>().new_game(world.data.clone());
    Ok(())
}

#[tauri::command]
pub fn sim_set_speed(host: State<SimHost>, net: State<NetState>, speed: u8) {
    if let Some(c) = net.client() {
        let _ = c.control(Some(speed), None);
        return;
    }
    host.set_speed(match speed {
        2 => Speed::X2,
        4 => Speed::X4,
        _ => Speed::X1,
    });
}

#[tauri::command]
pub fn sim_set_paused(host: State<SimHost>, net: State<NetState>, paused: bool) {
    if let Some(c) = net.client() {
        let _ = c.control(None, Some(paused));
        return;
    }
    host.set_paused(paused);
}

#[tauri::command]
pub fn sim_command(host: State<SimHost>, net: State<NetState>, command: Command) -> CmdResult<()> {
    if let Some(c) = net.client() {
        return c
            .command(&command)
            .map_err(|e| CommandError::Msg(e.to_string()));
    }
    host.command(command).map_err(CommandError::Msg)
}

#[tauri::command]
pub fn sim_detail(host: State<SimHost>, net: State<NetState>, index: u16) -> Option<CountryDetail> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::Detail { index }).ok().flatten();
    }
    host.read(|s| s.detail(index as usize)).flatten()
}

/// Oyuncunun savaşlarının cephe özeti (küçük → JSON).
#[tauri::command]
pub fn sim_war_summary(
    host: State<SimHost>,
    net: State<NetState>,
    player: u16,
) -> Vec<ww3_core::war::WarFront> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::WarSummary { player }).unwrap_or_default();
    }
    host.read(|s| s.war_summary(player)).unwrap_or_default()
}

#[tauri::command]
pub fn sim_diplomacy(
    host: State<SimHost>,
    net: State<NetState>,
    player: u16,
    target: u16,
) -> Option<ww3_core::diplomacy::DiploView> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::Diplomacy { player, target })
            .ok()
            .flatten();
    }
    host.read(|s| s.diplomacy(player, target)).flatten()
}

#[tauri::command]
pub fn sim_diplomacy_overview(
    host: State<SimHost>,
    net: State<NetState>,
    player: u16,
) -> Option<ww3_core::diplomacy::DiploOverview> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::DiplomacyOverview { player })
            .ok()
            .flatten();
    }
    host.read(|s| s.diplomacy_overview(player)).flatten()
}

#[tauri::command]
pub fn sim_nuclear_preview(
    host: State<SimHost>,
    net: State<NetState>,
    player: u16,
    cell: u32,
) -> Option<ww3_core::nuclear::StrikePreview> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::NuclearPreview { player, cell }).ok();
    }
    host.read(|s| s.nuclear_preview(player, cell))
}

#[tauri::command]
pub fn sim_objectives(
    host: State<SimHost>,
    net: State<NetState>,
    player: u16,
) -> Option<ww3_core::objectives::ObjectivesView> {
    if let Some(c) = net.client() {
        return net::rpc(&c, RpcRequest::Objectives { player })
            .ok()
            .flatten();
    }
    host.read(|s| s.objectives(player)).flatten()
}

/// İlişki satırı: `Int8Array` olarak okunacak ham baytlar.
#[tauri::command]
pub fn sim_relations(host: State<SimHost>, net: State<NetState>, index: u16) -> Response {
    let row: Vec<i8> = match net.client() {
        Some(c) => net::rpc(&c, RpcRequest::Relations { index }).unwrap_or_default(),
        None => host
            .read(|s| s.relations_row(index as usize))
            .unwrap_or_default(),
    };
    Response::new(row.into_iter().map(|v| v as u8).collect::<Vec<u8>>())
}

#[tauri::command]
pub async fn list_mods(app: AppHandle) -> CmdResult<Vec<ModInfo>> {
    Ok(blocking_world(app).await?.mods.clone())
}

// ------------------------------------------------------------------ çok oyunculu

/// Oyun kur: bu süreçte sunucu başlatılır ve ev sahibi olarak bağlanılır. `port = 0` → varsayılan.
#[tauri::command]
pub async fn mp_host(app: AppHandle, name: String, port: u16) -> CmdResult<Session> {
    let world = blocking_world(app.clone()).await?;
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<SimHost>().clear();
        let port = if port == 0 {
            ww3_server::proto::DEFAULT_PORT
        } else {
            port
        };
        app.state::<NetState>()
            .host(&app, world.data.clone(), &name, port)
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}

#[tauri::command]
pub async fn mp_join(app: AppHandle, address: String, name: String) -> CmdResult<Session> {
    let world = blocking_world(app.clone()).await?;
    tauri::async_runtime::spawn_blocking(move || {
        let s = app
            .state::<NetState>()
            .join(&app, &world.data, &address, &name)?;
        app.state::<SimHost>().clear();
        Ok::<_, String>(s)
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}

#[tauri::command]
pub fn mp_leave(net: State<NetState>) {
    net.leave();
}

/// Yerel ağdaki oyunlar (≈1 sn dinler).
#[tauri::command]
pub async fn mp_discover() -> CmdResult<Vec<LanGame>> {
    tauri::async_runtime::spawn_blocking(|| {
        ww3_server::discovery::discover(std::time::Duration::from_millis(900))
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(|e| CommandError::Msg(e.to_string()))
}

// ------------------------------------------------------------------ Steam

#[tauri::command]
pub fn steam_status(steam: State<crate::steam::SteamState>) -> crate::steam::SteamStatus {
    steam.status()
}

/// Başarım aç (kimlik Steamworks panelindeki API adıyla aynı olmalı). Yalnızca bilinen kimlikler.
#[tauri::command]
pub fn steam_unlock(steam: State<crate::steam::SteamState>, id: String) {
    const KNOWN: [&str; 4] = [
        "FIRST_WAR",
        "FIRST_VICTORY",
        "FIRST_ALLIANCE",
        "FIRST_MULTIPLAYER",
    ];
    if KNOWN.contains(&id.as_str()) {
        steam.unlock(&id);
    }
}

#[tauri::command]
pub fn steam_presence(steam: State<crate::steam::SteamState>, text: Option<String>) {
    let text = text.map(|t| {
        t.chars()
            .filter(|c| !c.is_control())
            .take(64)
            .collect::<String>()
    });
    steam.presence(text.as_deref());
}

// ------------------------------------------------------------------ kayıtlar

#[tauri::command]
pub async fn save_game(app: AppHandle, name: String) -> CmdResult<SaveInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let net = app.state::<NetState>();
        let encode = |s: &Simulation| save::encode(&s.state, &name, saves::now_ms());
        let bytes = if net.client().is_some() {
            // Çok oyunculu: yalnızca ev sahibi (sunucu bu süreçte) kayıt alabilir.
            net.read_server(encode)
                .ok_or("yalnızca ev sahibi kayıt alabilir")?
        } else {
            app.state::<SimHost>()
                .read(encode)
                .ok_or("aktif oyun yok")?
        }
        .map_err(|e| e.to_string())?;
        saves::write(&app, &name, &bytes)
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}

#[tauri::command]
pub async fn list_saves(app: AppHandle) -> CmdResult<Vec<SaveInfo>> {
    tauri::async_runtime::spawn_blocking(move || saves::list(&app))
        .await
        .map_err(|e| CommandError::Msg(e.to_string()))?
        .map_err(CommandError::Msg)
}

#[tauri::command]
pub async fn load_game(app: AppHandle, id: String) -> CmdResult<()> {
    let world = blocking_world(app.clone()).await?;
    app.state::<NetState>().leave();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = saves::read(&app, &id)?;
        let (_, state) = save::decode(&bytes).map_err(|e| e.to_string())?;
        let sim = Simulation::from_state(world.data.clone(), state)?;
        app.state::<SimHost>().replace(sim);
        Ok::<_, String>(())
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}

#[tauri::command]
pub fn delete_save(app: AppHandle, id: String) -> CmdResult<()> {
    saves::delete(&app, &id).map_err(CommandError::Msg)
}

async fn blocking_world(app: AppHandle) -> CmdResult<std::sync::Arc<crate::world::LoadedWorld>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: State<WorldState> = app.state();
        state.get_or_load(&app)
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}
