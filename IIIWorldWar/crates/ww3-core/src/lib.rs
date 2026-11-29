//! # ww3-core
//!
//! *III World War* için grafik ve arayüzden **tamamen bağımsız** oyun motoru.
//! Bu crate hem tek oyunculu yerel simülasyonda (Tauri süreci içinde) hem de
//! çevrimiçi yetkili sunucuda (`ww3-server`, Faz 4) birebir aynı şekilde kullanılır.
//! Bu yüzden burada `tauri`, `three`, pencere ya da dosya sistemi bağımlılığı **olamaz**:
//! girdi olarak bayt/dize alır, çıktı olarak düz veri yapıları ve ikili tamponlar üretir.
//!
//! ## Faz 1 kapsamı
//! - [`geo`]: GeoJSON ayrıştırma, eşdikdörtgen projeksiyon ve paralel (rayon) tarama-çizgisi
//!   rasterleştirici.
//! - [`map`]: Ülke kimlik haritası (`u16` ID raster'ı) + ülke meta verisi ve ikili IPC formatı.
//!
//! ## Sonraki fazlar (yer tutucu modüller değil, plan)
//! - Faz 2: `sim` (sabit tick döngüsü), `economy`, `data` (countries.json), `save` (.ww3save)
//! - Faz 3: `military`, `pathfinding` (A*), `logistics`, `ai` (Utility-AI), `fow`

pub mod country;
pub mod geo;
pub mod map;

pub use country::{CountryId, CountryMeta};
pub use map::{WorldMap, WorldMapError};

/// Motorun anlamsal sürümü (kayıt dosyası ve ağ protokolü uyumluluğunda kullanılacak).
pub const ENGINE_VERSION: &str = env!("CARGO_PKG_VERSION");
