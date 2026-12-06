//! Yol bulma ızgarası (0,5° ≈ 55 km, 720×360) ve A*.
//!
//! - Hücre sahipliği (`home`), ülke ID raster'ından hücre merkezi örneklenerek çıkarılır.
//! - Arazi sınıfları `data/terrain.bin`'den gelir (bkz. tools/topography/build_terrain_grid.py).
//! - Doğu-batı yönünde sarmalar (antimeridyen geçişi: Rusya ↔ Alaska).
//! - [`NavGrid::find_paths`] istekleri `rayon` ile paralel çözer; her iş parçacığı kendi
//!   arama tamponunu (nesil damgalı) yeniden kullanır → tahsis yok, O(ziyaret edilen hücre).

use std::{cmp::Reverse, collections::BinaryHeap};

#[cfg(feature = "parallel")]
use rayon::prelude::*;

use crate::country::CountryMeta;
use crate::geo::Equirect;

pub const NAV_W: u32 = 720;
pub const NAV_H: u32 = 360;
/// Hücre kenarı, km (ekvatorda).
pub const CELL_KM: f32 = 55.6;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Terrain {
    Water = 0,
    Plain = 1,
    Hills = 2,
    Mountain = 3,
    HighMountain = 4,
    Arctic = 5,
    /// Ormanlık düzlük / tepelik (arazi örtüsü verisinden)
    Forest = 6,
}

/// `terrain.bin` baytının 7. biti: hücreden büyük bir nehir geçer.
pub const RIVER_BIT: u8 = 0x80;
/// Nehir hattındaki savunana çarpan / nehre giren birliğe yavaşlama.
pub const RIVER_DEFENSE: f32 = 1.25;
pub const RIVER_MOVE_COST: f32 = 1.3;

impl Terrain {
    pub fn from_u8(v: u8) -> Self {
        match v & 0x0f {
            1 => Terrain::Plain,
            2 => Terrain::Hills,
            3 => Terrain::Mountain,
            4 => Terrain::HighMountain,
            5 => Terrain::Arctic,
            6 => Terrain::Forest,
            _ => Terrain::Water,
        }
    }
    /// Kara birlikleri için hareket maliyeti çarpanı.
    pub const fn move_cost(self) -> f32 {
        match self {
            Terrain::Water => 1.0,
            Terrain::Plain => 1.0,
            Terrain::Hills => 1.5,
            Terrain::Mountain => 2.5,
            Terrain::HighMountain => 4.0,
            Terrain::Arctic => 2.5,
            Terrain::Forest => 1.6,
        }
    }
    /// Savunan için savunma çarpanı.
    pub const fn defense(self) -> f32 {
        match self {
            Terrain::Water => 1.0,
            Terrain::Plain => 1.0,
            Terrain::Hills => 1.25,
            Terrain::Mountain => 1.6,
            Terrain::HighMountain => 1.8,
            Terrain::Arctic => 1.3,
            Terrain::Forest => 1.3,
        }
    }
}

/// Hareket alanı.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Domain {
    Land,
    Naval,
    Air,
}

#[derive(Debug, Clone)]
pub struct NavGrid {
    pub w: u32,
    pub h: u32,
    pub terrain: Vec<u8>,
    /// Hücrenin asıl sahibi: ülke indeksi + 1 (0 = deniz / sahipsiz).
    pub home: Vec<u16>,
    /// Her ülkenin kara hücreleri.
    pub country_cells: Vec<Vec<u32>>,
    /// Her ülkenin başkent/odak hücresi (etiket noktası).
    pub capital: Vec<Option<u32>>,
    /// Kara sınırı paylaşan ülkeler (indeks).
    pub neighbors: Vec<Vec<u16>>,
    /// Ülke kara hücresine komşu su hücreleri (limanlar / donanma doğuş noktaları).
    pub ports: Vec<Vec<u32>>,
}

#[inline]
pub fn cell_center(w: u32, h: u32, cell: u32) -> (f32, f32) {
    let x = cell % w;
    let y = cell / w;
    (
        (x as f32 + 0.5) * 360.0 / w as f32 - 180.0,
        90.0 - (y as f32 + 0.5) * 180.0 / h as f32,
    )
}

impl NavGrid {
    /// `ids`: ülke ID raster'ı (`WorldMap::ids`), `terrain`: `w*h` arazi sınıfı baytları.
    pub fn build(
        ids: &[u16],
        id_w: u32,
        id_h: u32,
        terrain: &[u8],
        w: u32,
        h: u32,
        meta: &[CountryMeta],
    ) -> Self {
        assert_eq!(ids.len(), (id_w * id_h) as usize, "ID raster boyutu");
        assert_eq!(terrain.len(), (w * h) as usize, "terrain.bin boyutu");
        let n = (w * h) as usize;
        let mut home = vec![0u16; n];
        for y in 0..h {
            for x in 0..w {
                let px = ((x as f64 + 0.5) / w as f64 * id_w as f64) as u32;
                let py = ((y as f64 + 0.5) / h as f64 * id_h as f64) as u32;
                home[(y * w + x) as usize] = ids[(py * id_w + px) as usize];
            }
        }
        // Hücre merkezine düşmeyen küçük ülkeler: etiket noktasındaki hücreyi al (sahibi
        // tek hücreli değilse).
        let count = |home: &[u16], id: u16| home.iter().filter(|&&v| v == id).count();
        let grid = Equirect::new(w, h);
        for m in meta {
            if m.pixel_count < 20 || count(&home, m.id.0) > 0 {
                continue;
            }
            let [fx, fy] = grid.to_pixel(m.label);
            let c = ((fy as u32).min(h - 1) * w + (fx as u32).min(w - 1)) as usize;
            if home[c] == 0 || count(&home, home[c]) > 1 {
                home[c] = m.id.0;
            }
        }
        let terrain: Vec<u8> = home
            .iter()
            .zip(terrain)
            .map(|(&o, &t)| {
                if o == 0 {
                    0
                } else {
                    (t & 0x0f).max(1) | (t & RIVER_BIT)
                }
            })
            .collect();

        let nc = meta.len();
        let mut country_cells = vec![Vec::new(); nc];
        for (c, &o) in home.iter().enumerate() {
            if o > 0 && (o as usize) <= nc {
                country_cells[o as usize - 1].push(c as u32);
            }
        }
        let mut g = Self {
            w,
            h,
            terrain,
            home,
            country_cells,
            capital: vec![None; nc],
            neighbors: vec![Vec::new(); nc],
            ports: vec![Vec::new(); nc],
        };
        for (i, m) in meta.iter().enumerate() {
            let [fx, fy] = grid.to_pixel(m.label);
            let target = (fy as u32).min(h - 1) * w + (fx as u32).min(w - 1);
            g.capital[i] = if g.home[target as usize] as usize == i + 1 {
                Some(target)
            } else {
                g.country_cells[i]
                    .iter()
                    .copied()
                    .min_by_key(|&c| g.octile(c, target))
            };
        }
        let mut nb = vec![std::collections::BTreeSet::new(); nc];
        let mut ports = vec![std::collections::BTreeSet::new(); nc];
        for c in 0..n as u32 {
            let o = g.home[c as usize];
            if o == 0 {
                continue;
            }
            for (d, _) in g.neighbors8(c) {
                let o2 = g.home[d as usize];
                if o2 == 0 {
                    ports[o as usize - 1].insert(d);
                } else if o2 != o {
                    nb[o as usize - 1].insert(o2 - 1);
                }
            }
        }
        g.neighbors = nb.into_iter().map(|s| s.into_iter().collect()).collect();
        g.ports = ports.into_iter().map(|s| s.into_iter().collect()).collect();
        g
    }

    #[inline]
    pub fn len(&self) -> usize {
        (self.w * self.h) as usize
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    #[inline]
    pub fn has_river(&self, c: u32) -> bool {
        self.terrain[c as usize] & RIVER_BIT != 0
    }

    #[inline]
    pub fn terrain_at(&self, c: u32) -> Terrain {
        Terrain::from_u8(self.terrain[c as usize])
    }

    #[inline]
    pub fn is_land(&self, c: u32) -> bool {
        self.terrain[c as usize] != 0
    }

    #[inline]
    pub fn center(&self, c: u32) -> (f32, f32) {
        cell_center(self.w, self.h, c)
    }

    pub fn cell_at(&self, lon: f32, lat: f32) -> u32 {
        let x = (((lon + 180.0) / 360.0 * self.w as f32).floor() as i64).rem_euclid(self.w as i64)
            as u32;
        let y = (((90.0 - lat) / 180.0 * self.h as f32).floor() as i64).clamp(0, self.h as i64 - 1)
            as u32;
        y * self.w + x
    }

    /// 8 komşu (x yönünde sarmalı) ve adım uzunluğu (1 ya da √2).
    pub fn neighbors8(&self, c: u32) -> impl Iterator<Item = (u32, f32)> + '_ {
        let (w, h) = (self.w as i64, self.h as i64);
        let x = (c % self.w) as i64;
        let y = (c / self.w) as i64;
        const D: [(i64, i64, f32); 8] = [
            (1, 0, 1.0),
            (-1, 0, 1.0),
            (0, 1, 1.0),
            (0, -1, 1.0),
            (1, 1, std::f32::consts::SQRT_2),
            (-1, 1, std::f32::consts::SQRT_2),
            (1, -1, std::f32::consts::SQRT_2),
            (-1, -1, std::f32::consts::SQRT_2),
        ];
        D.iter().filter_map(move |&(dx, dy, len)| {
            let ny = y + dy;
            if ny < 0 || ny >= h {
                return None;
            }
            let nx = (x + dx).rem_euclid(w);
            Some(((ny * w + nx) as u32, len))
        })
    }

    /// Sarmalı octile mesafe (hücre).
    pub fn octile(&self, a: u32, b: u32) -> u32 {
        let (ax, ay) = ((a % self.w) as i64, (a / self.w) as i64);
        let (bx, by) = ((b % self.w) as i64, (b / self.w) as i64);
        let mut dx = (ax - bx).abs();
        dx = dx.min(self.w as i64 - dx);
        let dy = (ay - by).abs();
        (dx.max(dy) as f32 + (std::f32::consts::SQRT_2 - 1.0) * dx.min(dy) as f32) as u32
    }

    /// Sarmalı Öklid mesafesi (hücre, gerçek değer).
    pub fn distance(&self, a: u32, b: u32) -> f32 {
        let (ax, ay) = ((a % self.w) as f32, (a / self.w) as f32);
        let (bx, by) = ((b % self.w) as f32, (b / self.w) as f32);
        let mut dx = (ax - bx).abs();
        dx = dx.min(self.w as f32 - dx);
        (dx * dx + (ay - by) * (ay - by)).sqrt()
    }

    /// `radius` içindeki hücreler (kare-daire), sarmalı.
    pub fn cells_within(&self, c: u32, radius: u32) -> impl Iterator<Item = u32> + '_ {
        let r = radius as i64;
        let (w, h) = (self.w as i64, self.h as i64);
        let x = (c % self.w) as i64;
        let y = (c / self.w) as i64;
        (-r..=r).flat_map(move |dy| {
            (-r..=r).filter_map(move |dx| {
                let ny = y + dy;
                if ny < 0 || ny >= h || dx * dx + dy * dy > r * r + r {
                    return None;
                }
                Some((ny * w + (x + dx).rem_euclid(w)) as u32)
            })
        })
    }

    /// Paralel toplu A*. `passable(cell, domain)` oyun durumuna göre (savaş, erişim) karar verir.
    /// Hava birlikleri arazi maliyetini yok sayar; deniz birlikleri yalnızca su hücrelerinde yürür.
    pub fn find_paths<F>(&self, reqs: &[PathRequest], passable: F) -> Vec<Option<Vec<u32>>>
    where
        F: Fn(&PathRequest, u32) -> bool + Sync,
    {
        let run = |scratch: &mut Scratch, r: &PathRequest| self.astar(r, &passable, scratch);
        #[cfg(feature = "parallel")]
        {
            reqs.par_iter()
                .map_init(|| Scratch::new(self.len()), |s, r| run(s, r))
                .collect()
        }
        #[cfg(not(feature = "parallel"))]
        {
            let mut s = Scratch::new(self.len());
            reqs.iter().map(|r| run(&mut s, r)).collect()
        }
    }

    fn astar<F>(&self, r: &PathRequest, passable: &F, s: &mut Scratch) -> Option<Vec<u32>>
    where
        F: Fn(&PathRequest, u32) -> bool,
    {
        if r.start == r.goal {
            return Some(Vec::new());
        }
        if !passable(r, r.goal) {
            return None;
        }
        s.next_generation();
        const SCALE: f32 = 100.0;
        let h = |c: u32| (self.octile(c, r.goal) as f32 * SCALE) as u32;
        s.visit(r.start, 0, u32::MAX);
        s.heap.push(Reverse((h(r.start), r.start)));
        let mut expanded = 0u32;
        while let Some(Reverse((_, c))) = s.heap.pop() {
            if c == r.goal {
                let mut path = Vec::new();
                let mut cur = c;
                while cur != r.start {
                    path.push(cur);
                    cur = s.came[cur as usize];
                }
                path.reverse();
                s.heap.clear();
                return Some(path);
            }
            expanded += 1;
            if expanded > r.max_expand {
                break;
            }
            let g = s.g[c as usize];
            for (d, len) in self.neighbors8(c) {
                if !passable(r, d) {
                    continue;
                }
                let step = match r.domain {
                    Domain::Land => len * self.terrain_at(d).move_cost(),
                    Domain::Naval | Domain::Air => len,
                };
                let ng = g + (step * SCALE) as u32;
                if !s.seen(d) || ng < s.g[d as usize] {
                    s.visit(d, ng, c);
                    s.heap.push(Reverse((ng + h(d), d)));
                }
            }
        }
        s.heap.clear();
        None
    }
}

#[derive(Debug, Clone)]
pub struct PathRequest {
    pub start: u32,
    pub goal: u32,
    pub domain: Domain,
    /// Kimin adına (erişim kuralları için) — ülke indeksi.
    pub owner: u16,
    pub max_expand: u32,
}

struct Scratch {
    g: Vec<u32>,
    came: Vec<u32>,
    stamp: Vec<u32>,
    generation: u32,
    heap: BinaryHeap<Reverse<(u32, u32)>>,
}

impl Scratch {
    fn new(n: usize) -> Self {
        Self {
            g: vec![0; n],
            came: vec![0; n],
            stamp: vec![0; n],
            generation: 0,
            heap: BinaryHeap::new(),
        }
    }
    fn next_generation(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        if self.generation == 0 {
            self.stamp.fill(0);
            self.generation = 1;
        }
    }
    #[inline]
    fn seen(&self, c: u32) -> bool {
        self.stamp[c as usize] == self.generation
    }
    #[inline]
    fn visit(&mut self, c: u32, g: u32, from: u32) {
        self.stamp[c as usize] = self.generation;
        self.g[c as usize] = g;
        self.came[c as usize] = from;
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::data::tests::meta;

    /// 12x6 test ızgarası: AAA batı (x 0..4), BBB doğu (x 6..10), aralarında deniz (x 5),
    /// y=0 satırında bir kara köprüsü (x 5). CCC yok (denizde).
    pub fn grid() -> NavGrid {
        let (w, h) = (12u32, 6u32);
        let mut ids = vec![0u16; (w * h) as usize];
        for y in 0..h {
            for x in 0..w {
                let id = match x {
                    0..=4 => 1,
                    5 if y == 0 => 1,
                    6..=10 => 2,
                    _ => 0,
                };
                ids[(y * w + x) as usize] = id;
            }
        }
        let mut terrain = vec![1u8; (w * h) as usize];
        terrain[(3 * w + 2) as usize] = 4; // AAA'da bir yüksek dağ
        let metas = vec![
            meta("AAA", 0, true),
            meta("BBB", 1, true),
            meta("CCC", 2, true),
        ];
        NavGrid::build(&ids, w, h, &terrain, w, h, &metas)
    }

    fn req(start: u32, goal: u32, domain: Domain) -> PathRequest {
        PathRequest {
            start,
            goal,
            domain,
            owner: 0,
            max_expand: 10_000,
        }
    }

    #[test]
    fn builds_ownership_neighbors_ports() {
        let g = grid();
        assert_eq!(g.home[0], 1);
        assert_eq!(g.home[6], 2);
        assert_eq!(g.home[11], 0);
        assert_eq!(g.terrain_at(11), Terrain::Water);
        assert_eq!(g.neighbors[0], vec![1]); // y=0 köprüsü üzerinden komşu
        assert!(!g.ports[0].is_empty());
        assert!(g.capital[0].is_some());
    }

    #[test]
    fn land_path_avoids_water_and_mountains() {
        let g = grid();
        let w = g.w;
        // AAA (0,3) → BBB (8,3): denizi geçemez, y=0 köprüsünden dolaşmalı.
        let p = g
            .find_paths(&[req(3 * w, 3 * w + 8, Domain::Land)], |_, c| g.is_land(c))
            .remove(0)
            .unwrap();
        assert_eq!(*p.last().unwrap(), 3 * w + 8);
        assert!(p.iter().all(|&c| g.is_land(c)));
        assert!(p.contains(&5)); // köprü hücresi
        assert!(!p.contains(&(3 * w + 2))); // yüksek dağdan kaçınır
    }

    #[test]
    fn naval_and_unreachable() {
        let g = grid();
        let w = g.w;
        let p = g
            .find_paths(&[req(w + 5, 5 * w + 5, Domain::Naval)], |_, c| {
                !g.is_land(c)
            })
            .remove(0)
            .unwrap();
        assert!(p.iter().all(|&c| !g.is_land(c)));
        // Kara birliği denizdeki hedefe gidemez.
        assert!(
            g.find_paths(&[req(0, 11, Domain::Land)], |_, c| g.is_land(c))
                .remove(0)
                .is_none()
        );
    }

    #[test]
    fn wraps_around_antimeridian() {
        let g = grid();
        assert_eq!(g.octile(0, 11), 1);
        assert!(g.neighbors8(0).any(|(c, _)| c == 11));
    }
}
