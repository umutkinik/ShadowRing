//! Tarama-çizgisi (scanline) poligon rasterleştirici.
//!
//! Her poligon bağımsız olarak yatay piksel açıklıklarına ([`Span`]) dönüştürülür; bu adım
//! `rayon` ile tüm çekirdeklerde paralel çalışır. Ardından açıklıklar tek iş parçacığında
//! hedef tampona yazılır (yazma çakışması olmaz, sonuç deterministiktir).
//!
//! Doldurma kuralı **even-odd**'dur: delikler (iç halkalar) otomatik olarak boş kalır.
//! Bir piksel, merkezi (`x+0.5, y+0.5`) poligonun içindeyse boyanır.

use super::{Equirect, geojson::Polygon};

/// `y` satırında `[x0, x1)` aralığındaki pikseller.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    pub y: u32,
    pub x0: u32,
    pub x1: u32,
}

/// Bir poligonu (dış halka + delikler) piksel açıklıklarına çevirir.
pub fn polygon_spans(poly: &Polygon, proj: &Equirect, out: &mut Vec<Span>) {
    let (w, h) = (proj.width as i64, proj.height as i64);

    // Piksel uzayındaki dikey sınırlar.
    let mut ymin = f64::MAX;
    let mut ymax = f64::MIN;
    for p in poly.iter().flatten() {
        let y = proj.to_pixel(*p)[1];
        ymin = ymin.min(y);
        ymax = ymax.max(y);
    }
    if ymin >= ymax {
        return;
    }
    // Merkezi [ymin, ymax) içinde kalan satırlar.
    let row0 = ((ymin - 0.5).ceil() as i64).clamp(0, h);
    let row1 = ((ymax - 0.5).ceil() as i64).clamp(0, h);
    if row0 >= row1 {
        return;
    }

    // Satır başına kesişim listesi: kenar sayısıyla doğrusal maliyet.
    let mut rows: Vec<Vec<f64>> = vec![Vec::new(); (row1 - row0) as usize];
    for ring in poly {
        let n = ring.len();
        if n < 3 {
            continue;
        }
        for i in 0..n {
            let a = proj.to_pixel(ring[i]);
            let b = proj.to_pixel(ring[(i + 1) % n]); // halkayı kapat
            if a[1] == b[1] {
                continue; // yatay kenar kesişim üretmez
            }
            let (lo, hi) = if a[1] < b[1] { (a, b) } else { (b, a) };
            // yc ∈ [lo.y, hi.y) koşulunu sağlayan satır merkezleri
            let r0 = ((lo[1] - 0.5).ceil() as i64).max(row0);
            let r1 = ((hi[1] - 0.5).ceil() as i64).min(row1);
            let inv_slope = (hi[0] - lo[0]) / (hi[1] - lo[1]);
            for r in r0..r1 {
                let yc = r as f64 + 0.5;
                rows[(r - row0) as usize].push(lo[0] + (yc - lo[1]) * inv_slope);
            }
        }
    }

    for (i, xs) in rows.iter_mut().enumerate() {
        if xs.len() < 2 {
            continue;
        }
        xs.sort_unstable_by(f64::total_cmp);
        for pair in xs.chunks_exact(2) {
            let x0 = ((pair[0] - 0.5).ceil() as i64).clamp(0, w);
            let x1 = ((pair[1] - 0.5).ceil() as i64).clamp(0, w);
            if x0 < x1 {
                out.push(Span {
                    y: (row0 + i as i64) as u32,
                    x0: x0 as u32,
                    x1: x1 as u32,
                });
            }
        }
    }
}

/// Açıklıkları `value` ile hedef tampona yazar. Döndürülen değer boyanan piksel sayısıdır.
pub fn fill_spans<T: Copy>(buf: &mut [T], width: u32, spans: &[Span], value: T) -> u32 {
    let mut count = 0u32;
    for s in spans {
        let row = (s.y * width) as usize;
        buf[row + s.x0 as usize..row + s.x1 as usize].fill(value);
        count += s.x1 - s.x0;
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raster(poly: &Polygon, w: u32, h: u32) -> Vec<u8> {
        let proj = Equirect::new(w, h);
        let mut spans = Vec::new();
        polygon_spans(poly, &proj, &mut spans);
        let mut buf = vec![0u8; (w * h) as usize];
        fill_spans(&mut buf, w, &spans, 1);
        buf
    }

    #[test]
    fn square_covers_expected_pixels() {
        // 36x18 raster → 1 piksel = 10°. [-180..-140] x [50..90] = 4x4 piksel.
        let sq = vec![vec![
            [-180.0, 90.0],
            [-140.0, 90.0],
            [-140.0, 50.0],
            [-180.0, 50.0],
        ]];
        let buf = raster(&sq, 36, 18);
        assert_eq!(buf.iter().filter(|&&v| v == 1).count(), 16);
        assert_eq!(buf[0], 1);
        assert_eq!(buf[3 * 36 + 3], 1);
        assert_eq!(buf[4 * 36 + 4], 0);
    }

    #[test]
    fn hole_is_left_empty() {
        let outer = vec![
            [-180.0, 90.0],
            [-120.0, 90.0],
            [-120.0, 30.0],
            [-180.0, 30.0],
        ];
        let hole = vec![
            [-170.0, 80.0],
            [-130.0, 80.0],
            [-130.0, 40.0],
            [-170.0, 40.0],
        ];
        let buf = raster(&vec![outer, hole], 36, 18);
        // 6x6 dış - 4x4 delik = 20
        assert_eq!(buf.iter().filter(|&&v| v == 1).count(), 20);
        assert_eq!(buf[2 * 36 + 2], 0);
    }

    #[test]
    fn degenerate_polygons_are_ignored() {
        assert!(
            raster(&vec![vec![[0.0, 0.0], [1.0, 0.0]]], 36, 18)
                .iter()
                .all(|&v| v == 0)
        );
        assert!(raster(&vec![], 36, 18).iter().all(|&v| v == 0));
    }
}
