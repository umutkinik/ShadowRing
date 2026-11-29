//! Ön yüze (TypeScript) açılan Tauri komutları.
//!
//! Kural: küçük ve seyrek veri (ayarlar, ülke listesi) JSON ile; büyük ve/veya sık veri
//! (harita raster'ı, Faz 2+ birim durumları) **ikili** (`tauri::ipc::Response`) ile gönderilir.
//! Tüm ağır işler `spawn_blocking` ile arka plan iş parçacığında yapılır; ana (UI) iş
//! parçacığı asla bloklanmaz.

use serde::Serialize;
use tauri::{AppHandle, Manager, State, ipc::Response};
use ww3_core::CountryMeta;

use crate::{
    settings::{self, GameSettings},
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

/// Ülke meta verisi (~240 kayıt, küçük → JSON).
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

async fn blocking_world(app: AppHandle) -> CmdResult<std::sync::Arc<crate::world::LoadedWorld>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: State<WorldState> = app.state();
        state.get_or_load(&app)
    })
    .await
    .map_err(|e| CommandError::Msg(e.to_string()))?
    .map_err(CommandError::Msg)
}
