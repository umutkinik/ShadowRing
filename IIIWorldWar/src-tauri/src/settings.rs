//! Kalıcı oyun/grafik ayarları (`<app_config_dir>/settings.json`).
//!
//! Alan adları `camelCase` olarak serileştirilir ve `src/ipc/types.ts` içindeki
//! `GameSettings` tipiyle birebir eşleşir.

use std::{fs, path::PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, LogicalSize, Manager, WebviewWindow};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum WindowMode {
    #[default]
    Windowed,
    /// Kenarlıksız pencere, bulunduğu monitörü kaplar (alt-tab dostu).
    Borderless,
    /// İşletim sisteminin tam ekran modu (macOS'ta ayrı Space).
    Fullscreen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Antialiasing {
    Off,
    #[default]
    Fxaa,
    Smaa,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Quality {
    Low,
    Medium,
    #[default]
    High,
    Ultra,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DisplaySettings {
    pub window_mode: WindowMode,
    /// Pencereli moddaki mantıksal boyut.
    pub windowed_size: [u32; 2],
}

impl Default for DisplaySettings {
    fn default() -> Self {
        Self {
            window_mode: WindowMode::Windowed,
            windowed_size: [1600, 900],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct GraphicsSettings {
    /// Dahili çözünürlük çarpanı (0.5–2.0). Cihaz piksel oranıyla çarpılır.
    pub render_scale: f32,
    pub antialiasing: Antialiasing,
    /// Arazi ızgara yoğunluğu (köşe sayısı).
    pub terrain_quality: Quality,
    /// Dikey abartma (1.0 = gerçekçi; strateji okunabilirliği için varsayılan yüksek).
    pub terrain_exaggeration: f32,
    pub bloom: bool,
    /// 0 = sınırsız (ekran yenileme hızına bağlı).
    pub fps_limit: u32,
    pub show_fps: bool,
}

impl Default for GraphicsSettings {
    fn default() -> Self {
        Self {
            render_scale: 1.0,
            antialiasing: Antialiasing::Fxaa,
            terrain_quality: Quality::High,
            terrain_exaggeration: 1.0,
            bloom: true,
            fps_limit: 0,
            show_fps: false,
        }
    }
}

/// Desteklenen arayüz dilleri (`src/i18n/index.ts` → `LANGUAGES` ile aynı sıra).
pub const SUPPORTED_LANGUAGES: [&str; 5] = ["en", "tr", "ru", "zh", "ar"];
pub const DEFAULT_LANGUAGE: &str = "en";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct InterfaceSettings {
    /// 0 = otomatik (1080p → 1.0, 1440p → 1.25, 2160p → 1.5).
    pub ui_scale: f32,
    /// Yalnızca yazı boyutu çarpanı (0.85–1.6); panel düzeni aynı kalır.
    pub text_scale: f32,
    pub language: String,
    pub edge_pan: bool,
    pub camera_pan_speed: f32,
    /// Hava harekâtı ve nükleer saldırılarda kısa sinematik sahne.
    pub cinematics: bool,
}

impl Default for InterfaceSettings {
    fn default() -> Self {
        Self {
            ui_scale: 0.0,
            text_scale: 1.15,
            language: DEFAULT_LANGUAGE.into(),
            edge_pan: false,
            camera_pan_speed: 1.0,
            cinematics: true,
        }
    }
}

/// Ses düzeyleri (0–1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AudioSettings {
    pub master: f32,
    pub music: f32,
    pub sfx: f32,
}

impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            master: 0.8,
            music: 0.6,
            sfx: 0.8,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct GameSettings {
    pub display: DisplaySettings,
    pub graphics: GraphicsSettings,
    pub interface: InterfaceSettings,
    pub audio: AudioSettings,
}

impl GameSettings {
    /// Elle düzenlenmiş/bozuk değerleri güvenli aralıklara çeker.
    pub fn sanitized(mut self) -> Self {
        let g = &mut self.graphics;
        g.render_scale = finite_or(g.render_scale, 1.0).clamp(0.5, 2.0);
        g.terrain_exaggeration = finite_or(g.terrain_exaggeration, 1.0).clamp(0.0, 4.0);
        if g.fps_limit != 0 {
            g.fps_limit = g.fps_limit.clamp(30, 360);
        }
        let i = &mut self.interface;
        i.ui_scale = finite_or(i.ui_scale, 0.0);
        if i.ui_scale != 0.0 {
            i.ui_scale = i.ui_scale.clamp(0.75, 2.5);
        }
        i.camera_pan_speed = finite_or(i.camera_pan_speed, 1.0).clamp(0.25, 4.0);
        i.text_scale = finite_or(i.text_scale, 1.15).clamp(0.85, 1.6);
        if !SUPPORTED_LANGUAGES.contains(&i.language.as_str()) {
            i.language = DEFAULT_LANGUAGE.into();
        }
        let a = &mut self.audio;
        a.master = finite_or(a.master, 0.8).clamp(0.0, 1.0);
        a.music = finite_or(a.music, 0.6).clamp(0.0, 1.0);
        a.sfx = finite_or(a.sfx, 0.8).clamp(0.0, 1.0);
        let [w, h] = &mut self.display.windowed_size;
        *w = (*w).clamp(1280, 7680);
        *h = (*h).clamp(720, 4320);
        self
    }
}

fn finite_or(v: f32, d: f32) -> f32 {
    if v.is_finite() { v } else { d }
}

fn settings_path(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_config_dir()?.join("settings.json"))
}

/// Ayar dosyasını okur; yoksa ya da bozuksa varsayılanlara döner (oyun asla açılışta çökmez).
pub fn load(app: &AppHandle) -> GameSettings {
    let Ok(path) = settings_path(app) else {
        return GameSettings::default();
    };
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice::<GameSettings>(&bytes)
            .map(GameSettings::sanitized)
            .unwrap_or_else(|e| {
                log::warn!(
                    "ayarlar okunamadı ({}): {e}; varsayılanlar kullanılıyor",
                    path.display()
                );
                GameSettings::default()
            }),
        Err(_) => GameSettings::default(),
    }
}

pub fn save(app: &AppHandle, s: &GameSettings) -> Result<(), String> {
    let path = settings_path(app).map_err(|e| e.to_string())?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // Atomik yazım: önce geçici dosya, sonra yeniden adlandır.
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?;
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Pencere modunu uygular. Windows ve macOS'ta aynı davranışı hedefler.
pub fn apply_display(win: &WebviewWindow, d: &DisplaySettings) -> tauri::Result<()> {
    match d.window_mode {
        WindowMode::Fullscreen => {
            win.set_decorations(true)?;
            win.set_fullscreen(true)?;
        }
        WindowMode::Borderless => {
            win.set_fullscreen(false)?;
            win.set_decorations(false)?;
            if let Some(m) = win.current_monitor()? {
                win.set_position(*m.position())?;
                win.set_size(*m.size())?;
            } else {
                win.maximize()?;
            }
        }
        WindowMode::Windowed => {
            win.set_fullscreen(false)?;
            win.set_decorations(true)?;
            win.unmaximize()?;
            win.set_size(LogicalSize::new(d.windowed_size[0], d.windowed_size[1]))?;
            win.center()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn partial_json_fills_defaults_and_clamps() {
        let s: GameSettings = serde_json::from_str(
            r#"{"graphics":{"renderScale":9,"fpsLimit":5},"display":{"windowMode":"borderless"}}"#,
        )
        .unwrap();
        let s = s.sanitized();
        assert_eq!(s.graphics.render_scale, 2.0);
        assert_eq!(s.graphics.fps_limit, 30);
        assert_eq!(s.display.window_mode, WindowMode::Borderless);
        assert_eq!(s.interface.language, "en");
    }

    #[test]
    fn unknown_language_falls_back_to_english() {
        let s: GameSettings = serde_json::from_str(r#"{"interface":{"language":"xx"}}"#).unwrap();
        assert_eq!(s.sanitized().interface.language, "en");
        let s: GameSettings = serde_json::from_str(r#"{"interface":{"language":"ar"}}"#).unwrap();
        assert_eq!(s.sanitized().interface.language, "ar");
    }
}
