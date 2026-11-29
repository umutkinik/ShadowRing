//! III World War — Tauri v2 masaüstü kabuğu.
//!
//! Sorumluluklar (Faz 1):
//! - Pencere yaşam döngüsü ve ekran modu (pencereli / kenarlıksız / tam ekran)
//! - Kalıcı ayarlar (`settings.json`)
//! - `ww3-core` dünya haritasını üretip ikili IPC ile ön yüze vermek
//!
//! Sonraki fazlar: simülasyon döngüsü + Channel akışı (Faz 2), `.ww3save` & `mods/` (Faz 2),
//! `steamworks-rs`, LAN keşfi (Faz 4).

mod commands;
mod settings;
mod world;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(if cfg!(debug_assertions) { log::LevelFilter::Debug } else { log::LevelFilter::Info })
                .build(),
        )
        .manage(world::WorldState::default())
        .setup(|app| {
            let handle = app.handle().clone();

            // Kaydedilmiş ekran modunu pencere görünür olmadan uygula (titreme olmasın).
            let s = settings::load(&handle);
            if let Some(win) = app.get_webview_window("main") {
                if let Err(e) = settings::apply_display(&win, &s.display) {
                    log::warn!("ekran modu uygulanamadı: {e}");
                }
                let _ = win.show();
                let _ = win.set_focus();
            }

            // Haritayı ön yüz istemeden önce arka planda üretmeye başla.
            std::thread::Builder::new().name("ww3-world-load".into()).spawn(move || {
                if let Err(e) = handle.state::<world::WorldState>().get_or_load(&handle) {
                    log::error!("dünya haritası yüklenemedi: {e}");
                }
            })?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::save_settings,
            commands::world_countries,
            commands::world_raster,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("III World War başlatılamadı");
}
