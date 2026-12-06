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
use ww3_core::{
    WorldMap,
    data::GameData,
    nav::{NAV_H, NAV_W, NavGrid},
};

use crate::mods;

/// ID raster çözünürlüğü (yükseklik haritasıyla aynı: 4096x2048 ≈ 9.8 km/piksel ekvatorda).
pub const RASTER_WIDTH: u32 = 4096;
pub const RASTER_HEIGHT: u32 = 2048;

const GEOJSON_REL: &str = "data/geo/countries_50m.geojson";

pub struct LoadedWorld {
    pub map: WorldMap,
    /// `WorldMap::encode_raster` çıktısı (IPC'ye kopyasız verilmek üzere hazır).
    pub raster: Arc<Vec<u8>>,
    /// Simülasyonun statik verisi (countries.json + blocs.json + etkin mod'lar).
    pub data: Arc<GameData>,
    pub mods: Vec<mods::ModInfo>,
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

/// `data/…` dosyasını bulur: önce paketlenmiş kaynaklar, sonra (geliştirmede) depo kökü.
pub fn data_path(app: &AppHandle, rel: &str) -> Result<PathBuf, String> {
    if let Ok(p) = app.path().resolve(rel, BaseDirectory::Resource) {
        if p.exists() {
            return Ok(p);
        }
    }
    let dev = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join(rel);
    if dev.exists() {
        return Ok(dev);
    }
    Err(format!("{rel} bulunamadı"))
}

fn read_text(app: &AppHandle, rel: &str) -> Result<String, String> {
    let p = data_path(app, rel)?;
    std::fs::read_to_string(&p).map_err(|e| format!("{}: {e}", p.display()))
}

fn load(app: &AppHandle) -> Result<LoadedWorld, String> {
    let t = Instant::now();
    let path = data_path(app, GEOJSON_REL)?;
    let bytes = std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display()))?;
    let map =
        WorldMap::from_geojson(&bytes, RASTER_WIDTH, RASTER_HEIGHT).map_err(|e| e.to_string())?;
    let raster = Arc::new(map.encode_raster());
    let (mut mods, patches) = mods::load_enabled(app);
    let countries = read_text(app, "data/countries.json")?;
    let blocs = read_text(app, "data/blocs.json")?;
    let data = match GameData::build(map.countries.clone(), &countries, &blocs, &patches) {
        Ok(d) => d,
        Err(e) if !patches.is_empty() => {
            // Şema hatalı bir mod oyunu açılmaz hale getirmesin: mod'suz yükle, hatayı bildir.
            log::error!("mod verisi uygulanamadı, mod'lar devre dışı: {e}");
            for m in mods.iter_mut().filter(|m| m.enabled) {
                m.enabled = false;
                m.error = Some(e.to_string());
            }
            GameData::build(map.countries.clone(), &countries, &blocs, &[])
                .map_err(|e| e.to_string())?
        }
        Err(e) => return Err(e.to_string()),
    };
    log::info!(
        "dünya haritası hazır: {} ülke, {}x{} raster, {:?}",
        map.countries.len(),
        map.width,
        map.height,
        t.elapsed()
    );
    let terrain_path = data_path(app, "data/terrain.bin")?;
    let terrain =
        std::fs::read(&terrain_path).map_err(|e| format!("{}: {e}", terrain_path.display()))?;
    let nav = NavGrid::build(
        &map.ids,
        map.width,
        map.height,
        &terrain,
        NAV_W,
        NAV_H,
        &map.countries,
    );
    let data = data.with_nav(nav);
    // Şehirler isteğe bağlıdır (eski veri klasörleriyle de açılsın)
    let data = match read_text(app, "data/cities.json") {
        Ok(json) => data.with_cities(&json).map_err(|e| e.to_string())?,
        Err(e) => {
            log::warn!("şehir verisi yok: {e}");
            data
        }
    };
    log::info!(
        "oyun verisi: {} ülke, {} blok, {} mod, {}x{} ızgara",
        data.len(),
        data.blocs.len(),
        mods.len(),
        NAV_W,
        NAV_H
    );
    Ok(LoadedWorld {
        map,
        raster,
        data: Arc::new(data),
        mods,
    })
}
