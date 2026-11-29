//! Dünya haritasının yüklenmesi ve önbelleklenmesi.
//!
//! Harita ilk istendiğinde (veya uygulama açılışında arka planda) `ww3-core` ile üretilir,
//! ikili gösterimi bir kez kodlanır ve sonraki çağrılarda yeniden kullanılır.

use std::{
    path::PathBuf,
    sync::{Arc, OnceLock},
    time::Instant,
};

use tauri::{AppHandle, Manager, path::BaseDirectory};
use ww3_core::WorldMap;

/// ID raster çözünürlüğü (yükseklik haritasıyla aynı: 4096x2048 ≈ 9.8 km/piksel ekvatorda).
pub const RASTER_WIDTH: u32 = 4096;
pub const RASTER_HEIGHT: u32 = 2048;

const GEOJSON_REL: &str = "data/geo/countries_50m.geojson";

pub struct LoadedWorld {
    pub map: WorldMap,
    /// `WorldMap::encode_raster` çıktısı (IPC'ye kopyasız verilmek üzere hazır).
    pub raster: Arc<Vec<u8>>,
}

#[derive(Default)]
pub struct WorldState {
    cell: OnceLock<Result<Arc<LoadedWorld>, String>>,
}

impl WorldState {
    /// Haritayı döndürür; henüz üretilmediyse **çağıran iş parçacığında** üretir.
    /// Eşzamanlı çağrılar üretimin bitmesini bekler (tek seferlik başlatma).
    pub fn get_or_load(&self, app: &AppHandle) -> Result<Arc<LoadedWorld>, String> {
        self.cell.get_or_init(|| load(app).map(Arc::new)).clone()
    }
}

fn geojson_path(app: &AppHandle) -> Result<PathBuf, String> {
    // Paketlenmiş uygulama: bundle.resources ile kopyalanan dosya.
    if let Ok(p) = app.path().resolve(GEOJSON_REL, BaseDirectory::Resource) {
        if p.exists() {
            return Ok(p);
        }
    }
    // Geliştirme: depo kökündeki veri klasörü.
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join(GEOJSON_REL);
    if dev.exists() {
        return Ok(dev);
    }
    Err(format!("{GEOJSON_REL} bulunamadı"))
}

fn load(app: &AppHandle) -> Result<LoadedWorld, String> {
    let t = Instant::now();
    let path = geojson_path(app)?;
    let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let map = WorldMap::from_geojson(&bytes, RASTER_WIDTH, RASTER_HEIGHT).map_err(|e| e.to_string())?;
    let raster = Arc::new(map.encode_raster());
    log::info!(
        "dünya haritası hazır: {} ülke, {}x{} raster, {:?}",
        map.countries.len(),
        map.width,
        map.height,
        t.elapsed()
    );
    Ok(LoadedWorld { map, raster })
}
