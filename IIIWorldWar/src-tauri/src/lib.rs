//! III World War — Tauri v2 masaüstü kabuğu.
//!
//! Sorumluluklar (Faz 1):
//! - Pencere yaşam döngüsü ve ekran modu (pencereli / kenarlıksız / tam ekran)
//! - Kalıcı ayarlar (`settings.json`)
//! - `ww3-core` dünya haritasını üretip ikili IPC ile ön yüze vermek
//!
//! Faz 2: simülasyon sürücüsü + Channel ile ikili kare akışı (`sim_host`), `.ww3save` (`saves`),
//! mod klasörü (`mods`). Faz 4: `steamworks-rs`, LAN keşfi.

mod commands;
mod mods;
mod net;
mod saves;
mod settings;
mod sim_host;
mod steam;
mod world;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                .build(),
        )
        .manage(world::WorldState::default())
        .manage(sim_host::SimHost::default())
        .manage(net::NetState::default())
        .manage(steam::SteamState::init())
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
            std::thread::Builder::new()
                .name("ww3-world-load".into())
                .spawn(move || {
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
            commands::sim_subscribe,
            commands::sim_new_game,
            commands::sim_set_speed,
            commands::sim_set_paused,
            commands::sim_command,
            commands::sim_detail,
            commands::sim_relations,
            commands::sim_war_summary,
            commands::sim_diplomacy,
            commands::sim_diplomacy_overview,
            commands::sim_objectives,
            commands::sim_nuclear_preview,
            commands::list_mods,
            commands::mp_host,
            commands::mp_join,
            commands::mp_leave,
            commands::mp_discover,
            commands::steam_status,
            commands::steam_unlock,
            commands::steam_presence,
            commands::save_game,
            commands::list_saves,
            commands::load_game,
            commands::delete_save,
        ])
        .run(tauri::generate_context!())
        .expect("III World War başlatılamadı");
}
