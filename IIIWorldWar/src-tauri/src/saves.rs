//! `.ww3save` dosyalarının diskte yönetimi: `<app_data_dir>/saves/`.
//! Kodlama/çözme `ww3_core::save` içindedir (aynı format WASM önizlemesinde de kullanılır).
//! Faz 4: Steam Cloud bu klasörü senkronlayacak.

use std::{fs, path::PathBuf, time::SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use ww3_core::save::{self, SaveHeader};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveInfo {
    /// Dosya adı (uzantısız) — yükleme/silme anahtarı.
    pub id: String,
    pub header: SaveHeader,
    pub size: u64,
}

pub fn saves_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("saves");
    fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

fn path_for(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    // Kimlik her zaman temizlenir: yol geçişi (../) mümkün değildir.
    Ok(saves_dir(app)?.join(format!("{}.{}", save::sanitize_name(id), save::EXTENSION)))
}

pub fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

pub fn write(app: &AppHandle, name: &str, bytes: &[u8]) -> Result<SaveInfo, String> {
    let path = path_for(app, name)?;
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    info(&path)
}

pub fn read(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    fs::read(path_for(app, id)?).map_err(|e| e.to_string())
}

pub fn delete(app: &AppHandle, id: &str) -> Result<(), String> {
    fs::remove_file(path_for(app, id)?).map_err(|e| e.to_string())
}

fn info(path: &PathBuf) -> Result<SaveInfo, String> {
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let header = save::read_header(&bytes).map_err(|e| e.to_string())?;
    let id = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(SaveInfo {
        id,
        header,
        size: bytes.len() as u64,
    })
}

/// En yeniden eskiye. Okunamayan dosyalar atlanır.
pub fn list(app: &AppHandle) -> Result<Vec<SaveInfo>, String> {
    let mut out: Vec<SaveInfo> = fs::read_dir(saves_dir(app)?)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == save::EXTENSION))
        .filter_map(|p| info(&p).ok())
        .collect();
    out.sort_by(|a, b| b.header.saved_at_ms.total_cmp(&a.header.saved_at_ms));
    Ok(out)
}
