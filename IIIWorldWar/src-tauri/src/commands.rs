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

use crate::{
    mods::ModInfo,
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
pub fn sim_subscribe(host: State<SimHost>, on_frame: Channel<InvokeResponseBody>) {
    host.subscribe(on_frame);
}

/// Yeni oyun (duraklatılmış). Harita/veri henüz hazır değilse hazır olmasını bekler.
#[tauri::command]
pub async fn sim_new_game(app: AppHandle) -> CmdResult<()> {
    let world = blocking_world(app.clone()).await?;
    app.state::<SimHost>().new_game(world.data.clone());
    Ok(())
}

#[tauri::command]
pub fn sim_set_speed(host: State<SimHost>, speed: u8) {
    host.set_speed(match speed {
        2 => Speed::X2,
        4 => Speed::X4,
        _ => Speed::X1,
    });
}

#[tauri::command]
pub fn sim_set_paused(host: State<SimHost>, paused: bool) {
    host.set_paused(paused);
}

#[tauri::command]
pub fn sim_command(host: State<SimHost>, command: Command) -> CmdResult<()> {
    host.command(command).map_err(CommandError::Msg)
}

#[tauri::command]
pub fn sim_detail(host: State<SimHost>, index: u16) -> Option<CountryDetail> {
    host.read(|s| s.detail(index as usize)).flatten()
}

/// Oyuncunun savaşlarının cephe özeti (küçük → JSON).
#[tauri::command]
pub fn sim_war_summary(host: State<SimHost>, player: u16) -> Vec<ww3_core::war::WarFront> {
    host.read(|s| s.war_summary(player)).unwrap_or_default()
}

#[tauri::command]
pub fn sim_diplomacy(host: State<SimHost>, player: u16, target: u16) -> Option<ww3_core::diplomacy::DiploView> {
    host.read(|s| s.diplomacy(player, target)).flatten()
}

#[tauri::command]
pub fn sim_diplomacy_overview(host: State<SimHost>, player: u16) -> Option<ww3_core::diplomacy::DiploOverview> {
    host.read(|s| s.diplomacy_overview(player)).flatten()
}

/// İlişki satırı: `Int8Array` olarak okunacak ham baytlar.
#[tauri::command]
pub fn sim_relations(host: State<SimHost>, index: u16) -> Response {
    let row = host.read(|s| s.relations_row(index as usize)).unwrap_or_default();
    Response::new(row.into_iter().map(|v| v as u8).collect::<Vec<u8>>())
}

#[tauri::command]
pub async fn list_mods(app: AppHandle) -> CmdResult<Vec<ModInfo>> {
    Ok(blocking_world(app).await?.mods.clone())
}

// ------------------------------------------------------------------ kayıtlar

#[tauri::command]
pub async fn save_game(app: AppHandle, name: String) -> CmdResult<SaveInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = app
            .state::<SimHost>()
            .read(|s| save::encode(&s.state, &name, saves::now_ms()))
            .ok_or("aktif oyun yok")?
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
