//! # ww3-core
//!
//! *III World War* için grafik ve arayüzden **tamamen bağımsız** oyun motoru.
//! Bu crate hem tek oyunculu yerel simülasyonda (Tauri süreci içinde) hem de
//! çevrimiçi yetkili sunucuda (`ww3-server`, Faz 4) birebir aynı şekilde kullanılır.
//! Bu yüzden burada `tauri`, `three`, pencere ya da dosya sistemi bağımlılığı **olamaz**:
//! girdi olarak bayt/dize alır, çıktı olarak düz veri yapıları ve ikili tamponlar üretir.
//!
//! ## Modüller
//! - Faz 1 — [`geo`]: GeoJSON, projeksiyon, paralel rasterleştirici · [`map`]: ülke ID raster'ı.
//! - Faz 2 — [`data`]: countries.json / blocs.json + mod yamaları · [`state`]: oyun durumu ·
//!   [`economy`]: ekonomi/kaynak/üretim · [`sim`]: sabit tick döngüsü, komutlar, oto-pilot ·
//!   [`snapshot`]: ikili kare (`WW3F`) · [`save`]: `.ww3save` (bincode + zstd).
//! - Faz 3 (plan): `military`, `pathfinding` (A*), `logistics`, `ai` (Utility-AI), `fow`.
//!
//! `parallel` özelliği (varsayılan) rayon ile çok çekirdekli çalışır; WASM derlemesinde kapalıdır.

pub mod ai;
pub mod airnaval;
pub mod combat;
pub mod country;
pub mod data;
pub mod diplomacy;
pub mod economy;
pub mod escalation;
pub mod events;
pub mod geo;
pub mod logistics;
pub mod map;
pub mod military;
pub mod nav;
pub mod nuclear;
pub mod objectives;
pub mod peace;
pub mod research;
pub mod save;
pub mod sim;
pub mod snapshot;
pub mod state;
pub mod war;

pub use country::{CountryId, CountryMeta};
pub use map::{WorldMap, WorldMapError};

/// Motorun anlamsal sürümü (kayıt dosyası ve ağ protokolü uyumluluğunda kullanılacak).
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
