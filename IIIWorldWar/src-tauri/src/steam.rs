//! Steam köprüsü (`--features steam`): oyuncu adı, başarımlar, zengin durum (rich presence).
//!
//! Özellik kapalıyken ya da Steam istemcisi çalışmıyorken tüm çağrılar sessizce etkisizdir;
//! oyun Steam'siz de eksiksiz çalışır. Geliştirmede çalışma dizinine `steam_appid.txt` konur
//! (kendi App ID'niz gelene kadar Valve'ın test kimliği 480 kullanılabilir).

use serde::Serialize;

#[derive(Serialize, Default, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SteamStatus {
    pub available: bool,
    pub name: String,
    /// 64 bit Steam kimliği (JS'te hassasiyet kaybolmasın diye dize)
    pub id: String,
}

#[cfg(feature = "steam")]
mod imp {
    use std::{sync::Mutex, thread, time::Duration};

    use super::SteamStatus;

    #[derive(Default)]
    pub struct SteamState(Mutex<Option<steamworks::Client>>);

    impl SteamState {
        pub fn init() -> Self {
            match steamworks::Client::init() {
                Ok(client) => {
                    log::info!("Steam bağlandı: {}", client.friends().name());
                    // Geri çağrı pompası (başarım kayıt onayları vb.)
                    let pump = client.clone();
                    let _ = thread::Builder::new()
                        .name("ww3-steam".into())
                        .spawn(move || {
                            loop {
                                pump.run_callbacks();
                                thread::sleep(Duration::from_millis(100));
                            }
                        });
                    Self(Mutex::new(Some(client)))
                }
                Err(e) => {
                    log::warn!("Steam başlatılamadı (Steam'siz devam): {e}");
                    Self::default()
                }
            }
        }

        fn with<R>(&self, f: impl FnOnce(&steamworks::Client) -> R) -> Option<R> {
            self.0
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .as_ref()
                .map(f)
        }

        pub fn status(&self) -> SteamStatus {
            self.with(|c| SteamStatus {
                available: true,
                name: c.friends().name(),
                id: c.user().steam_id().raw().to_string(),
            })
            .unwrap_or_default()
        }

        pub fn unlock(&self, achievement: &str) {
            self.with(|c| {
                let stats = c.user_stats();
                if stats.achievement(achievement).set().is_ok() {
                    let _ = stats.store_stats();
                }
            });
        }

        pub fn presence(&self, text: Option<&str>) {
            self.with(|c| {
                let f = c.friends();
                match text {
                    Some(t) => {
                        f.set_rich_presence("status", Some(t));
                        f.set_rich_presence("steam_display", Some("#Status"));
                    }
                    None => f.clear_rich_presence(),
                }
            });
        }
    }
}

#[cfg(not(feature = "steam"))]
mod imp {
    use super::SteamStatus;

    #[derive(Default)]
    pub struct SteamState;

    impl SteamState {
        pub fn init() -> Self {
            Self
        }
        pub fn status(&self) -> SteamStatus {
            SteamStatus::default()
        }
        pub fn unlock(&self, _achievement: &str) {}
        pub fn presence(&self, _text: Option<&str>) {}
    }
}

pub use imp::SteamState;
