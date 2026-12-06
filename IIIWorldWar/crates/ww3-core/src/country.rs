use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Kompakt ülke kimliği. `0` = hiçbir ülke (okyanus / sahipsiz alan).
///
/// ID raster'ında piksel başına `u16` olarak saklanır; bu nedenle en fazla 65 535 ülke /
/// bölge desteklenir (Faz 3'te eyalet/bölge ID'leri için de aynı tip genişletilebilir).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct CountryId(pub u16);

impl CountryId {
    pub const NONE: CountryId = CountryId(0);

    #[inline]
    pub fn is_none(self) -> bool {
        self.0 == 0
    }

    #[inline]
    pub fn index(self) -> usize {
        self.0 as usize
    }
}

/// Harita katmanından gelen statik ülke bilgisi (Natural Earth kaynaklı).
///
/// Ekonomi/askeri veriler Faz 2'de `data/countries.json` içinden ISO3 koduyla eşlenecek.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CountryMeta {
    pub id: CountryId,
    /// ISO 3166-1 alpha-3 (Natural Earth `ADM0_A3`). Tartışmalı bölgeler için NE kodu kullanılır
    /// (ör. `KOS`, `CYN`, `SOL`).
    pub iso3: String,
    /// ISO 3166-1 alpha-2 (bayrak atlası için; tanınmayan bölgelerde boş).
    #[serde(default)]
    pub iso2: String,
    /// Varsayılan (İngilizce, kısa) ad.
    pub name: String,
    /// Dil kodu (`en`, `tr`, `ru`, `zh`, `ar`, …) → yerelleştirilmiş ad. Mod'lar yeni dil ekleyebilir.
    pub names: BTreeMap<String, String>,
    pub name_long: String,
    pub continent: String,
    pub subregion: String,
    pub pop_est: f64,
    pub gdp_md: f64,
    /// Etiket/kamera odak noktası `[lon, lat]` (derece).
    pub label: [f64; 2],
    /// Sınır kutusu `[min_lon, min_lat, max_lon, max_lat]` (derece).
    pub bbox: [f64; 4],
    /// ID raster'ında kapladığı piksel sayısı (alan tahmini ve LOD için).
    pub pixel_count: u32,
    /// Denize kıyısı var mı (ID raster'ından hesaplanır).
    #[serde(default)]
    pub coastal: bool,
}

impl CountryMeta {
    /// İstenen dildeki ad; yoksa varsayılan ada düşer.
    pub fn localized_name(&self, lang: &str) -> &str {
        self.names
            .get(lang)
            .map(String::as_str)
            .unwrap_or(&self.name)
    }
}
