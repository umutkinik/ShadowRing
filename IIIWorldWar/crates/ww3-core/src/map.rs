//! Dünya haritası: ülke kimlik raster'ı + ülke meta verisi.
//!
//! Three.js tarafı bu raster'ı bir `RG8` veri dokusu olarak GPU'ya yükler; siyasi renkler,
//! sınırlar, seçim vurgusu ve harita modları tamamen shader'da ID → palet araması ile çizilir.
//! Böylece harita modları arasında geçiş yalnızca bir uniform / palet dokusu güncellemesidir.
//!
//! ## İkili format (`WW3M`, sürüm 1, little-endian)
//! | ofset | tip              | alan                    |
//! |-------|------------------|-------------------------|
//! | 0     | `[u8; 4]`        | sihirli `b"WW3M"`       |
//! | 4     | `u32`            | sürüm (= 1)             |
//! | 8     | `u32`            | genişlik                |
//! | 12    | `u32`            | yükseklik               |
//! | 16    | `u32`            | ülke sayısı (0 hariç)   |
//! | 20    | `u32`            | ayrılmış (0)            |
//! | 24    | `u16[w*h]`       | satır-öncelikli ID'ler  |
//!
//! Başlık 24 bayttır; böylece veri bölümü JS'te kopyasız `Uint16Array(buf, 24)` ile okunabilir.

#[cfg(feature = "parallel")]
use rayon::prelude::*;

use crate::country::{CountryId, CountryMeta};
use crate::geo::{
    Equirect,
    geojson::{self, Feature, GeoJsonError},
    raster::{self, Span},
};

pub const MAGIC: [u8; 4] = *b"WW3M";
pub const FORMAT_VERSION: u32 = 1;
pub const HEADER_LEN: usize = 24;

#[derive(Debug, thiserror::Error)]
pub enum WorldMapError {
    #[error(transparent)]
    GeoJson(#[from] GeoJsonError),
    #[error("ülke sayısı u16 sınırını aşıyor: {0}")]
    TooManyCountries(usize),
    #[error("ikili harita bozuk: {0}")]
    Corrupt(&'static str),
}

#[derive(Debug, Clone)]
pub struct WorldMap {
    pub width: u32,
    pub height: u32,
    /// Satır-öncelikli, `width * height` uzunluğunda.
    pub ids: Vec<u16>,
    /// `countries[i].id == CountryId(i + 1)`.
    pub countries: Vec<CountryMeta>,
}

impl WorldMap {
    /// Natural Earth biçimli (bkz. `tools/geo/slim_countries.py`) GeoJSON'dan harita üretir.
    ///
    /// Beklenen özellikler: `iso3`, `name`, `names` (dil → ad), `name_long`, `continent`, `subregion`,
    /// `pop_est`, `gdp_md`, `label_lon`, `label_lat`. Eksik olanlar boş/0 kabul edilir.
    pub fn from_geojson(bytes: &[u8], width: u32, height: u32) -> Result<Self, WorldMapError> {
        let features = geojson::parse_feature_collection(bytes)?;
        Self::from_features(&features, width, height)
    }

    pub fn from_features(
        features: &[Feature],
        width: u32,
        height: u32,
    ) -> Result<Self, WorldMapError> {
        if features.len() >= u16::MAX as usize {
            return Err(WorldMapError::TooManyCountries(features.len()));
        }
        let proj = Equirect::new(width, height);

        // 1) Paralel: her ülke için piksel açıklıklarını hesapla.
        let to_spans = |f: &Feature| {
            let mut out = Vec::new();
            for poly in &f.polygons {
                raster::polygon_spans(poly, &proj, &mut out);
            }
            out
        };
        #[cfg(feature = "parallel")]
        let spans: Vec<Vec<Span>> = features.par_iter().map(to_spans).collect();
        #[cfg(not(feature = "parallel"))]
        let spans: Vec<Vec<Span>> = features.iter().map(to_spans).collect();

        // 2) Sıralı: tampona yaz (deterministik; çakışmada sonraki ülke kazanır).
        let mut ids = vec![0u16; width as usize * height as usize];
        let mut countries = Vec::with_capacity(features.len());
        for (i, (f, sp)) in features.iter().zip(&spans).enumerate() {
            let id = CountryId(i as u16 + 1);
            raster::fill_spans(&mut ids, width, sp, id.0);

            let bbox = f.bbox();
            let label = match (f.prop_f64("label_lon"), f.prop_f64("label_lat")) {
                (Some(lon), Some(lat)) => [lon, lat],
                _ => [(bbox[0] + bbox[2]) * 0.5, (bbox[1] + bbox[3]) * 0.5],
            };
            let s = |k: &str| f.prop_str(k).unwrap_or_default().to_owned();
            countries.push(CountryMeta {
                id,
                iso3: s("iso3"),
                iso2: f
                    .prop_str("iso2")
                    .filter(|v| v.len() == 2)
                    .unwrap_or_default()
                    .to_owned(),
                name: s("name"),
                names: f.prop_str_map("names"),
                name_long: s("name_long"),
                continent: s("continent"),
                subregion: s("subregion"),
                pop_est: f.prop_f64("pop_est").unwrap_or(0.0),
                gdp_md: f.prop_f64("gdp_md").unwrap_or(0.0),
                label,
                bbox,
                pixel_count: 0,
                coastal: false,
            });
        }

        // 3) Piksel sayıları + bir pikselden küçük ülkeler (Vatikan, Monako, Tuvalu…) için
        //    etiket noktasına tek piksel bırak; böylece her ülke seçilebilir kalır.
        let mut counts = vec![0u32; countries.len() + 1];
        for &v in &ids {
            counts[v as usize] += 1;
        }
        //    Komşu mikro devletler (ör. Saint-Martin / Sint Maarten) aynı pikseli paylaşabilir;
        //    bu yüzden etiket çevresinde, sahibini piksel'siz bırakmayacak en yakın hücre aranır.
        for c in &mut countries {
            if counts[c.id.index()] != 0 {
                continue;
            }
            let [lx, ly] = proj.to_pixel(c.label);
            let (lx, ly) = (lx as i64, ly as i64);
            'search: for r in 0i64..=8 {
                for dy in -r..=r {
                    for dx in -r..=r {
                        if dx.abs().max(dy.abs()) != r {
                            continue; // yalnızca r yarıçaplı halkanın kenarı
                        }
                        let x = (lx + dx).rem_euclid(width as i64) as usize;
                        let y = (ly + dy).clamp(0, height as i64 - 1) as usize;
                        let cell = &mut ids[y * width as usize + x];
                        let owner = *cell as usize;
                        if owner == 0 || counts[owner] > 1 {
                            if owner != 0 {
                                counts[owner] -= 1;
                            }
                            *cell = c.id.0;
                            counts[c.id.index()] = 1;
                            break 'search;
                        }
                    }
                }
            }
        }
        for c in &mut countries {
            c.pixel_count = counts[c.id.index()];
        }

        // 4) Kıyı tespiti: denizle (ID 0) 4-komşu olan herhangi bir piksel → kıyı ülkesi
        //    (donanma üretimi ve liman lojistiği için). Hazar gibi iç denizler de sayılır.
        let (w, h) = (width as usize, height as usize);
        let mut coastal = vec![false; countries.len() + 1];
        for y in 0..h {
            for x in 0..w {
                let id = ids[y * w + x] as usize;
                if id == 0 || coastal[id] {
                    continue;
                }
                let sea = |xx: usize, yy: usize| ids[yy * w + xx] == 0;
                if sea((x + 1) % w, y)
                    || sea((x + w - 1) % w, y)
                    || (y > 0 && sea(x, y - 1))
                    || (y + 1 < h && sea(x, y + 1))
                {
                    coastal[id] = true;
                }
            }
        }
        for c in &mut countries {
            c.coastal = coastal[c.id.index()];
        }

        Ok(Self {
            width,
            height,
            ids,
            countries,
        })
    }

    #[inline]
    pub fn id_at_pixel(&self, x: u32, y: u32) -> CountryId {
        if x >= self.width || y >= self.height {
            return CountryId::NONE;
        }
        CountryId(self.ids[(y * self.width + x) as usize])
    }

    /// Verilen coğrafi konumdaki ülke.
    pub fn country_at(&self, lon: f64, lat: f64) -> CountryId {
        let [x, y] = Equirect::new(self.width, self.height).to_pixel([lon, lat]);
        if x < 0.0 || y < 0.0 {
            return CountryId::NONE;
        }
        self.id_at_pixel(x as u32, y as u32)
    }

    pub fn country(&self, id: CountryId) -> Option<&CountryMeta> {
        id.0.checked_sub(1)
            .and_then(|i| self.countries.get(i as usize))
    }

    pub fn find_iso3(&self, iso3: &str) -> Option<&CountryMeta> {
        self.countries
            .iter()
            .find(|c| c.iso3.eq_ignore_ascii_case(iso3))
    }

    /// Raster'ı IPC / disk için ikili formata yazar (bkz. modül dokümantasyonu).
    pub fn encode_raster(&self) -> Vec<u8> {
        let mut out = Vec::with_capacity(HEADER_LEN + self.ids.len() * 2);
        out.extend_from_slice(&MAGIC);
        out.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
        out.extend_from_slice(&self.width.to_le_bytes());
        out.extend_from_slice(&self.height.to_le_bytes());
        out.extend_from_slice(&(self.countries.len() as u32).to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        for id in &self.ids {
            out.extend_from_slice(&id.to_le_bytes());
        }
        out
    }

    /// [`encode_raster`](Self::encode_raster) çıktısını çözer (meta veri hariç).
    pub fn decode_raster(bytes: &[u8]) -> Result<(u32, u32, Vec<u16>), WorldMapError> {
        if bytes.len() < HEADER_LEN || bytes[0..4] != MAGIC {
            return Err(WorldMapError::Corrupt("sihirli bayt yok"));
        }
        let u32_at = |o: usize| u32::from_le_bytes(bytes[o..o + 4].try_into().unwrap());
        if u32_at(4) != FORMAT_VERSION {
            return Err(WorldMapError::Corrupt("desteklenmeyen sürüm"));
        }
        let (w, h) = (u32_at(8), u32_at(12));
        let body = &bytes[HEADER_LEN..];
        if body.len() != w as usize * h as usize * 2 {
            return Err(WorldMapError::Corrupt("veri uzunluğu uyuşmuyor"));
        }
        let ids = body
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        Ok((w, h, ids))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO: &[u8] = br#"{"type":"FeatureCollection","features":[
        {"type":"Feature","properties":{"iso3":"AAA","name":"A","label_lon":-170,"label_lat":80},
         "geometry":{"type":"Polygon","coordinates":[[[-180,90],[-140,90],[-140,50],[-180,50]]]}},
        {"type":"Feature","properties":{"iso3":"TNY","name":"Tiny","names":{"tr":"Minik"},"label_lon":5,"label_lat":5},
         "geometry":{"type":"Polygon","coordinates":[[[5,5],[5.1,5],[5.1,5.1]]]}}
    ]}"#;

    #[test]
    fn builds_ids_and_meta() {
        let m = WorldMap::from_geojson(TWO, 36, 18).unwrap();
        assert_eq!(m.countries.len(), 2);
        assert_eq!(m.country_at(-175.0, 85.0), CountryId(1));
        assert_eq!(m.country_at(0.0, 0.0), CountryId::NONE);
        assert_eq!(m.countries[0].pixel_count, 16);
        // Bir pikselden küçük ülke yine de etiket noktasında seçilebilir olmalı.
        assert_eq!(m.country_at(5.0, 5.0), CountryId(2));
        assert_eq!(m.countries[1].pixel_count, 1);
        assert_eq!(m.countries[1].localized_name("tr"), "Minik");
        assert_eq!(m.countries[1].localized_name("ru"), "Tiny"); // geri düşüş
        assert_eq!(m.find_iso3("tny").unwrap().id, CountryId(2));
        assert_eq!(m.country(CountryId(1)).unwrap().iso3, "AAA");
        assert!(m.country(CountryId::NONE).is_none());
    }

    #[test]
    fn binary_roundtrip() {
        let m = WorldMap::from_geojson(TWO, 36, 18).unwrap();
        let bin = m.encode_raster();
        assert_eq!(bin.len(), HEADER_LEN + 36 * 18 * 2);
        let (w, h, ids) = WorldMap::decode_raster(&bin).unwrap();
        assert_eq!((w, h), (36, 18));
        assert_eq!(ids, m.ids);
        assert!(WorldMap::decode_raster(&bin[..10]).is_err());
    }
}
