//! Steam Workshop uyumlu mod klasörü: `<app_data_dir>/mods/<mod>/`
//!
//! ```text
//! mods/
//! └── my-mod/
//!     ├── mod.json        {"name": "...", "version": "1.0", "enabled": true, "priority": 0}
//!     ├── countries.json  data/countries.json ile aynı şema, KISMİ (yalnızca değişen alanlar)
//!     └── blocs.json      data/blocs.json ile aynı şema, KISMİ
//! ```
//! Mod'lar `priority` (sonra klasör adı) sırasıyla temel verinin üzerine derinlemesine birleştirilir
//! (`ww3_core::data::merge_json`). Faz 4'te Steam Workshop indirmeleri de bu klasöre bağlanacak.

use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Manifest {
    name: Option<String>,
    version: Option<String>,
    enabled: Option<bool>,
    priority: i32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub enabled: bool,
    pub error: Option<String>,
}

pub fn mods_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("mods"))
}

/// `(mod kimliği, countries.json yaması, blocs.json yaması)`
pub type ModPatch = (String, Option<String>, Option<String>);

/// Etkin mod'ların yamalarını `(ad, countries, blocs)` olarak döndürür. Bozuk mod oyunu
/// çökertmez; hata `ModInfo.error` ile arayüze bildirilir.
pub fn load_enabled(app: &AppHandle) -> (Vec<ModInfo>, Vec<ModPatch>) {
    let Some(dir) = mods_dir(app) else {
        return (vec![], vec![]);
    };
    let _ = fs::create_dir_all(&dir);
    let Ok(entries) = fs::read_dir(&dir) else {
        return (vec![], vec![]);
    };

    let mut found: Vec<(i32, String, PathBuf, Manifest, Option<String>)> = Vec::new();
    for e in entries.flatten() {
        let path = e.path();
        if !path.is_dir() {
            continue;
        }
        let id = e.file_name().to_string_lossy().into_owned();
        let (manifest, error) = match fs::read_to_string(path.join("mod.json")) {
            Ok(t) => match serde_json::from_str::<Manifest>(&t) {
                Ok(m) => (m, None),
                Err(err) => (Manifest::default(), Some(format!("mod.json: {err}"))),
            },
            Err(_) => (Manifest::default(), None),
        };
        found.push((manifest.priority, id, path, manifest, error));
    }
    found.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));

    let mut infos = Vec::new();
    let mut patches = Vec::new();
    for (_, id, path, m, mut error) in found {
        let enabled = m.enabled.unwrap_or(true) && error.is_none();
        if enabled {
            let read = |f: &str| fs::read_to_string(path.join(f)).ok();
            let (c, b) = (read("countries.json"), read("blocs.json"));
            // Sözdizimini önceden doğrula: bozuk JSON yalnızca o modu devre dışı bırakır.
            for (f, t) in [("countries.json", &c), ("blocs.json", &b)] {
                if let Some(t) = t {
                    if let Err(err) = serde_json::from_str::<serde_json::Value>(t) {
                        error = Some(format!("{f}: {err}"));
                    }
                }
            }
            if error.is_none() {
                patches.push((id.clone(), c, b));
            }
        }
        infos.push(ModInfo {
            name: m.name.unwrap_or_else(|| id.clone()),
            version: m.version.unwrap_or_default(),
            enabled: enabled && error.is_none(),
            error,
            id,
        });
    }
    for i in &infos {
        match &i.error {
            Some(e) => log::warn!("mod '{}' devre dışı: {e}", i.id),
            None if i.enabled => log::info!("mod yüklendi: {} {}", i.name, i.version),
            None => {}
        }
    }
    (infos, patches)
}
