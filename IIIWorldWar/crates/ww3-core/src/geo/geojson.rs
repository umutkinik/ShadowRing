//! Minimal, bağımlılıksız GeoJSON okuyucu (yalnızca `Polygon` / `MultiPolygon`).
//!
//! Tam GeoJSON spesifikasyonu yerine oyunun ihtiyaç duyduğu alt kümeyi destekler; bu sayede
//! mod'ların sağladığı sınır dosyaları da aynı yoldan yüklenebilir.

use serde::Deserialize;
use serde_json::{Map, Value};

use super::LonLat;

/// Tek bir halka (dış sınır veya delik). Kapalı olması gerekmez; rasterleştirici kapatır.
pub type Ring = Vec<LonLat>;
/// İlk halka dış sınır, kalanlar delik (even-odd kuralıyla doldurulur).
pub type Polygon = Vec<Ring>;

#[derive(Debug, Clone)]
pub struct Feature {
    pub properties: Map<String, Value>,
    pub polygons: Vec<Polygon>,
}

impl Feature {
    pub fn prop_str(&self, key: &str) -> Option<&str> {
        self.properties.get(key).and_then(Value::as_str)
    }

    /// Dize değerli nesne özelliği (ör. `names: {"en": "...", "tr": "..."}`).
    pub fn prop_str_map(&self, key: &str) -> std::collections::BTreeMap<String, String> {
        self.properties
            .get(key)
            .and_then(Value::as_object)
            .map(|o| {
                o.iter()
                    .filter_map(|(k, v)| Some((k.clone(), v.as_str()?.to_owned())))
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn prop_f64(&self, key: &str) -> Option<f64> {
        self.properties.get(key).and_then(Value::as_f64)
    }

    /// `[min_lon, min_lat, max_lon, max_lat]`
    pub fn bbox(&self) -> [f64; 4] {
        let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
        for p in self.polygons.iter().flat_map(|poly| poly.first()).flatten() {
            b[0] = b[0].min(p[0]);
            b[1] = b[1].min(p[1]);
            b[2] = b[2].max(p[0]);
            b[3] = b[3].max(p[1]);
        }
        b
    }
}

#[derive(Debug, thiserror::Error)]
pub enum GeoJsonError {
    #[error("GeoJSON ayrıştırılamadı: {0}")]
    Json(#[from] serde_json::Error),
    #[error("FeatureCollection bekleniyordu, '{0}' bulundu")]
    NotCollection(String),
    #[error("{index}. özellikte geçersiz geometri: {reason}")]
    BadGeometry { index: usize, reason: String },
}

#[derive(Deserialize)]
struct RawCollection {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    features: Vec<RawFeature>,
}

#[derive(Deserialize)]
struct RawFeature {
    #[serde(default)]
    properties: Option<Map<String, Value>>,
    geometry: Option<RawGeometry>,
}

#[derive(Deserialize)]
struct RawGeometry {
    #[serde(rename = "type")]
    kind: String,
    coordinates: Value,
}

/// Bir `FeatureCollection` okur. Geometrisi olmayan veya Polygon/MultiPolygon dışındaki
/// özellikler sessizce atlanır.
pub fn parse_feature_collection(bytes: &[u8]) -> Result<Vec<Feature>, GeoJsonError> {
    let raw: RawCollection = serde_json::from_slice(bytes)?;
    if raw.kind != "FeatureCollection" {
        return Err(GeoJsonError::NotCollection(raw.kind));
    }
    let mut out = Vec::with_capacity(raw.features.len());
    for (index, f) in raw.features.into_iter().enumerate() {
        let Some(geom) = f.geometry else { continue };
        let bad = |reason: String| GeoJsonError::BadGeometry { index, reason };
        let polygons = match geom.kind.as_str() {
            "Polygon" => vec![
                serde_json::from_value::<Vec<Vec<[f64; 2]>>>(geom.coordinates)
                    .map_err(|e| bad(e.to_string()))?,
            ],
            "MultiPolygon" => serde_json::from_value::<Vec<Vec<Vec<[f64; 2]>>>>(geom.coordinates)
                .map_err(|e| bad(e.to_string()))?,
            _ => continue,
        };
        out.push(Feature {
            properties: f.properties.unwrap_or_default(),
            polygons,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_polygon_and_multipolygon() {
        let src = br#"{"type":"FeatureCollection","features":[
            {"type":"Feature","properties":{"iso3":"AAA"},"geometry":{"type":"Polygon","coordinates":[[[0,0],[1,0],[1,1],[0,0]]]}},
            {"type":"Feature","properties":{"iso3":"BBB"},"geometry":{"type":"MultiPolygon","coordinates":[[[[0,0],[1,0],[1,1]]],[[[5,5],[6,5],[6,6]]]]}},
            {"type":"Feature","properties":{},"geometry":{"type":"Point","coordinates":[0,0]}}
        ]}"#;
        let f = parse_feature_collection(src).unwrap();
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].prop_str("iso3"), Some("AAA"));
        assert_eq!(f[1].polygons.len(), 2);
        assert_eq!(f[1].bbox(), [0.0, 0.0, 6.0, 6.0]);
    }

    #[test]
    fn rejects_non_collection() {
        assert!(matches!(
            parse_feature_collection(br#"{"type":"Feature"}"#),
            Err(GeoJsonError::NotCollection(_))
        ));
    }
}
