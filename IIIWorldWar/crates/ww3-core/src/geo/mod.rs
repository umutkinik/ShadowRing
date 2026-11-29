//! Coğrafi yardımcılar: GeoJSON okuma, projeksiyon ve rasterleştirme.

pub mod geojson;
pub mod raster;

/// Boylam/enlem (derece) çifti.
pub type LonLat = [f64; 2];

/// Eşdikdörtgen (plate carrée) projeksiyon: derece → raster piksel uzayı.
///
/// Piksel `(0,0)` sol-üst köşe = (-180°, +90°). Piksel merkezleri `+0.5` ofsetindedir.
/// Three.js tarafındaki dünya düzlemi aynı eşlemeyi kullanır (bkz. `src/engine/geo.ts`).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Equirect {
    pub width: u32,
    pub height: u32,
}

impl Equirect {
    pub fn new(width: u32, height: u32) -> Self {
        assert!(width > 0 && height > 0, "raster boyutu sıfır olamaz");
        Self { width, height }
    }

    #[inline]
    pub fn to_pixel(&self, [lon, lat]: LonLat) -> [f64; 2] {
        [
            (lon + 180.0) / 360.0 * self.width as f64,
            (90.0 - lat) / 180.0 * self.height as f64,
        ]
    }

    #[inline]
    pub fn to_lonlat(&self, [x, y]: [f64; 2]) -> LonLat {
        [
            x / self.width as f64 * 360.0 - 180.0,
            90.0 - y / self.height as f64 * 180.0,
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn projection_roundtrip() {
        let p = Equirect::new(4096, 2048);
        for ll in [[0.0, 0.0], [-180.0, 90.0], [180.0, -90.0], [28.97, 41.01]] {
            let back = p.to_lonlat(p.to_pixel(ll));
            assert!((back[0] - ll[0]).abs() < 1e-9 && (back[1] - ll[1]).abs() < 1e-9);
        }
        assert_eq!(p.to_pixel([-180.0, 90.0]), [0.0, 0.0]);
        assert_eq!(p.to_pixel([0.0, 0.0]), [2048.0, 1024.0]);
    }
}
