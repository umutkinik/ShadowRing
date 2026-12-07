//! Simülasyon karesinin ikili gösterimi (`WW3F`). JSON yok: ön yüz bunu doğrudan
//! `Float32Array` olarak okur (bkz. `src/sim/frame.ts`).
//!
//! | ofset | tip        | alan                                                      |
//! |-------|------------|-----------------------------------------------------------|
//! | 0     | `[u8;4]`   | `b"WW3F"`                                                 |
//! | 4     | `u32`      | sürüm (= 1)                                               |
//! | 8     | `u32`      | tick                                                      |
//! | 12    | `u32`      | ülke sayısı (0 = yalnızca başlık, ülke bloğu yok)          |
//! | 16    | `u32`      | ülke başına alan sayısı ([`FIELD_COUNT`])                  |
//! | 20    | `u8`       | hız kodu (1/2/4)                                          |
//! | 21    | `u8`       | duraklatıldı mı                                           |
//! | 22    | `i16`      | oyuncu ülke indeksi (−1 = yok)                            |
//! | 24    | `u32`      | revizyon (ülke bloğu değiştiğinde artar)                   |
//! | 28    | `f32[5]`   | dünya fiyatları (USD / birim)                             |
//! | 48    | 16 bayt    | ayrılmış                                                  |
//! | 64    | `f32[n*F]` | ülke alanları, ülke-öncelikli                             |

use crate::sim::{Simulation, Speed};
use crate::state::{RESOURCE_COUNT, Resource};

pub const MAGIC: [u8; 4] = *b"WW3F";
pub const VERSION: u32 = 1;
pub const HEADER_LEN: usize = 64;

/// Ülke başına alanlar. Sıra `src/sim/frame.ts` → `F` ile aynı olmalıdır.
pub mod field {
    pub const GDP_BN: usize = 0;
    pub const POPULATION_M: usize = 1;
    pub const TREASURY_BN: usize = 2;
    pub const DEBT_BN: usize = 3;
    pub const GROWTH: usize = 4;
    pub const INFLATION: usize = 5;
    pub const TAX_RATE: usize = 6;
    pub const MILITARY_BUDGET: usize = 7;
    pub const STABILITY: usize = 8;
    pub const WAR_WEARINESS: usize = 9;
    pub const MANPOWER_K: usize = 10;
    pub const CIV_FACTORIES: usize = 11;
    pub const MIL_FACTORIES: usize = 12;
    /// 13..18 stok (petrol, gaz, nadir toprak, çelik, gıda)
    pub const STOCK: usize = 13;
    /// 18..23 günlük üretim
    pub const PRODUCTION: usize = 18;
    /// 23..28 günlük tüketim
    pub const CONSUMPTION: usize = 23;
    /// Günlük bütçe dengesi (milyar USD)
    pub const BALANCE_BN: usize = 28;
    /// Konvansiyonel askeri güç endeksi
    pub const MILITARY_POWER: usize = 29;
    pub const NUCLEAR_WARHEADS: usize = 30;
    pub const CONSTRUCTION: usize = 31;
    pub const COUNT: usize = 32;
}
pub const FIELD_COUNT: usize = field::COUNT;

/// Kareyi kodlar. `with_countries = false` ise yalnızca 64 baytlık başlık üretilir
/// (ülke verisi yalnızca günlük değişir; saat ilerlerken her tick'te 15 KB göndermeye gerek yok).
pub fn encode(sim: &Simulation, speed: Speed, paused: bool, with_countries: bool) -> Vec<u8> {
    encode_for(sim, speed, paused, with_countries, sim.state.player)
}

/// `encode`, başlıktaki oyuncu alanı `player` olacak şekilde (çok oyunculu: istemci başına).
pub fn encode_for(
    sim: &Simulation,
    speed: Speed,
    paused: bool,
    with_countries: bool,
    player: Option<u16>,
) -> Vec<u8> {
    let st = &sim.state;
    let n = if with_countries {
        st.countries.len()
    } else {
        0
    };
    let mut out = Vec::with_capacity(HEADER_LEN + n * FIELD_COUNT * 4);
    out.extend_from_slice(&MAGIC);
    out.extend_from_slice(&VERSION.to_le_bytes());
    out.extend_from_slice(&st.tick.to_le_bytes());
    out.extend_from_slice(&(n as u32).to_le_bytes());
    out.extend_from_slice(&(FIELD_COUNT as u32).to_le_bytes());
    out.push(speed.code());
    out.push(paused as u8);
    out.extend_from_slice(&player.map(|p| p as i16).unwrap_or(-1).to_le_bytes());
    out.extend_from_slice(&sim.revision().to_le_bytes());
    for p in st.market.price {
        out.extend_from_slice(&(p as f32).to_le_bytes());
    }
    // 48: dünya gerilimi (f32)
    out.extend_from_slice(&st.tension.to_le_bytes());
    out.resize(HEADER_LEN, 0);

    let mut row = [0f32; FIELD_COUNT];
    for (idx, c) in st.countries.iter().enumerate().take(n) {
        use field::*;
        let econ = c.gdp / c.base.gdp.max(1.0);
        let pop = c.population / c.base.population.max(1.0);
        row[GDP_BN] = (c.gdp / 1e9) as f32;
        row[POPULATION_M] = (c.population / 1e6) as f32;
        row[TREASURY_BN] = (c.treasury / 1e9) as f32;
        row[DEBT_BN] = (c.debt / 1e9) as f32;
        row[GROWTH] = c.growth as f32;
        row[INFLATION] = c.inflation as f32;
        row[TAX_RATE] = c.tax_rate as f32;
        row[MILITARY_BUDGET] = c.military_budget as f32;
        row[STABILITY] = c.stability as f32;
        row[WAR_WEARINESS] = c.war_weariness as f32;
        row[MANPOWER_K] = (c.manpower / 1e3) as f32;
        row[CIV_FACTORIES] = c.civ_factories as f32;
        row[MIL_FACTORIES] = c.mil_factories as f32;
        for r in 0..RESOURCE_COUNT {
            let scale = if r == Resource::Food as usize {
                pop
            } else {
                econ
            };
            row[STOCK + r] = c.stockpile[r] as f32;
            row[PRODUCTION + r] = c.production[r] as f32;
            row[CONSUMPTION + r] = (c.consumption[r] * scale) as f32;
        }
        row[BALANCE_BN] = (c.budget.balance() / 1e9) as f32;
        row[MILITARY_POWER] = c.equipment.power() as f32;
        row[NUCLEAR_WARHEADS] = c.equipment.nuclear_warheads as f32;
        // Negatif: ülke ilhak edilmiş; değer −(galip indeksi + 1) (etiket gizlenir, galibin rengine boyanır)
        row[CONSTRUCTION] = match st.annexed.iter().find(|&&(l, _)| l as usize == idx) {
            Some(&(_, winner)) => -(winner as f32 + 1.0),
            None => c.construction.len() as f32,
        };
        for v in row {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;
    use std::sync::Arc;

    #[test]
    fn layout() {
        let sim = Simulation::new_game(Arc::new(sample()));
        let full = encode(&sim, Speed::X2, false, true);
        assert_eq!(full.len(), HEADER_LEN + 3 * FIELD_COUNT * 4);
        assert_eq!(&full[0..4], b"WW3F");
        assert_eq!(full[20], 2);
        assert_eq!(i16::from_le_bytes([full[22], full[23]]), -1);
        let gdp = f32::from_le_bytes(full[HEADER_LEN..HEADER_LEN + 4].try_into().unwrap());
        assert!((gdp - 1000.0).abs() < 0.01); // 1e12 USD = 1000 milyar
        let head = encode(&sim, Speed::X1, true, false);
        assert_eq!(head.len(), HEADER_LEN);
        assert_eq!(head[21], 1);
    }
}

// =====================================================================================
// Faz 3: birimler, harita katmanları, olaylar
// =====================================================================================

use crate::military::Unit;
use crate::nav::{NavGrid, cell_center};
use crate::war::{GameEvent, allied};

pub const UNITS_MAGIC: [u8; 4] = *b"WW3U";
pub const LAYERS_MAGIC: [u8; 4] = *b"WW3L";
pub const EVENTS_MAGIC: [u8; 4] = *b"WW3E";
pub const UNIT_STRIDE: usize = 12;
pub const UNITS_HEADER: usize = 16;
pub const LAYERS_HEADER: usize = 24;

/// Birim bayrakları (`WW3U` kaydının 8. alanı).
pub mod flag {
    pub const MOVING: u32 = 1;
    pub const ENGAGED: u32 = 2;
    pub const RETREATING: u32 = 4;
    pub const LOW_SUPPLY: u32 = 8;
    /// İzleyicinin kendisi ya da müttefiki
    pub const FRIENDLY: u32 = 16;
    pub const OWN: u32 = 32;
    /// İzleyiciyle savaşta
    pub const ENEMY: u32 = 64;
}

/// Görünürlük (Fog of War): izleyicinin ve müttefiklerinin kontrol ettiği hücreler + 1 hücre
/// sınır radarı + dost birimlerin görüş yarıçapı. `None` izleyici → her şey görünür.
pub fn visibility(sim: &Simulation, nav: &NavGrid, viewer: u16) -> Vec<bool> {
    let st = &sim.state;
    let data = &sim.data;
    let mut vis = vec![false; nav.len()];
    let n = data.len();
    let friendly: Vec<bool> = (0..n as u16).map(|c| allied(data, st, viewer, c)).collect();
    for (c, &ctrl) in st.controller.iter().enumerate() {
        if ctrl != 0 && friendly[ctrl as usize - 1] {
            vis[c] = true;
            for (d, _) in nav.neighbors8(c as u32) {
                vis[d as usize] = true;
            }
        }
    }
    for u in &st.units {
        if friendly[u.owner as usize] {
            for c in nav.cells_within(u.cell, u.stats().vision) {
                vis[c as usize] = true;
            }
        }
    }
    vis
}

/// Birimin görüntü konumu: bulunduğu hücreden sıradaki hücreye `progress` kadar (sarmalı).
pub fn unit_position(nav: &NavGrid, u: &Unit) -> (f32, f32, f32) {
    let (lon, lat) = cell_center(nav.w, nav.h, u.cell);
    let toward = u.engaged.or(u.path.last().copied());
    let Some(next) = toward else {
        return (lon, lat, 0.0);
    };
    let (mut nlon, nlat) = cell_center(nav.w, nav.h, next);
    if nlon - lon > 180.0 {
        nlon -= 360.0;
    } else if lon - nlon > 180.0 {
        nlon += 360.0;
    }
    let p = if u.engaged.is_some() {
        0.35
    } else {
        u.progress
    };
    let heading = (nlat - lat).atan2(nlon - lon);
    let mut x = lon + (nlon - lon) * p;
    if x < -180.0 {
        x += 360.0;
    } else if x > 180.0 {
        x -= 360.0;
    }
    (x, lat + (nlat - lat) * p, heading)
}

/// `WW3U`: | magic | u32 sürüm | u32 tick | u32 adet | f32[adet × 12] |
/// Kayıt: id, boylam, enlem, sahip, tür, güç, moral, ikmal, bayraklar, hedef boylam, hedef enlem, yön (rad).
/// Fog of War **burada** uygulanır: izleyicinin görmediği düşman birimleri hiç gönderilmez
/// (istemci tarafında hile ile açılamaz — çok oyunculu yetkili sunucu ile aynı kural).
pub fn encode_units(sim: &Simulation, viewer: Option<u16>) -> Vec<u8> {
    let st = &sim.state;
    let Some(nav) = sim.data.nav.as_deref() else {
        let mut out = Vec::from(UNITS_MAGIC);
        out.extend_from_slice(&1u32.to_le_bytes());
        out.extend_from_slice(&st.tick.to_le_bytes());
        out.extend_from_slice(&0u32.to_le_bytes());
        return out;
    };
    let vis = viewer.map(|v| visibility(sim, nav, v));
    let n = sim.data.len();
    let friendly: Vec<bool> = match viewer {
        Some(v) => (0..n as u16).map(|c| allied(&sim.data, st, v, c)).collect(),
        None => vec![false; n],
    };
    let visible: Vec<&Unit> = st
        .units
        .iter()
        .filter(|u| {
            vis.as_ref()
                .is_none_or(|vis| friendly[u.owner as usize] || vis[u.cell as usize])
        })
        .collect();
    let mut out = Vec::with_capacity(UNITS_HEADER + visible.len() * UNIT_STRIDE * 4);
    out.extend_from_slice(&UNITS_MAGIC);
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&st.tick.to_le_bytes());
    out.extend_from_slice(&(visible.len() as u32).to_le_bytes());
    for u in visible {
        let (lon, lat, heading) = unit_position(nav, u);
        let dest = u
            .engaged
            .or(u.path.first().copied())
            .map(|c| cell_center(nav.w, nav.h, c))
            .unwrap_or((lon, lat));
        let mut f = 0u32;
        if !u.path.is_empty() {
            f |= flag::MOVING;
        }
        if u.engaged.is_some() {
            f |= flag::ENGAGED;
        }
        if u.retreating {
            f |= flag::RETREATING;
        }
        if u.supply < 0.3 {
            f |= flag::LOW_SUPPLY;
        }
        if friendly[u.owner as usize] {
            f |= flag::FRIENDLY;
        }
        if Some(u.owner) == viewer {
            f |= flag::OWN;
            // Ordu numarası bayrakların 8–15. bitlerinde (yalnızca kendi birliklerinde)
            f |= (u.army as u32) << 8;
            // 16–17: taktik · 18: ateş desteği hazır
            f |= (u.tactic as u32) << 16;
            if u.ability_ready <= st.tick {
                f |= 1 << 18;
            }
        }
        if viewer.is_some_and(|v| sim.at_war(v, u.owner)) {
            f |= flag::ENEMY;
        }
        for v in [
            u.id as f32,
            lon,
            lat,
            u.owner as f32,
            u.kind as u8 as f32,
            u.strength,
            u.org,
            u.supply,
            f as f32,
            dest.0,
            dest.1,
            heading,
        ] {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

/// `WW3L`: | magic | u32 sürüm | u32 w | u32 h | u32 kontrol rev | u32 bayrak (bit0: ikmal var) |
/// u16[w*h] işgalci (ülke indeksi + 1; asıl sahibin kontrolündeyse 0) | u8[w*h] ikmal (0–255) |
pub fn encode_layers(sim: &Simulation, with_supply: bool) -> Option<Vec<u8>> {
    encode_layers_for(sim, if with_supply { sim.state.player } else { None })
}

/// `encode_layers`, ikmal alanı `viewer`'ınki olacak şekilde.
pub fn encode_layers_for(sim: &Simulation, viewer: Option<u16>) -> Option<Vec<u8>> {
    let nav = sim.data.nav.as_deref()?;
    let st = &sim.state;
    let supply = viewer.and_then(|v| sim.supply_grid_for(v));
    let mut out = Vec::with_capacity(LAYERS_HEADER + nav.len() * 3);
    out.extend_from_slice(&LAYERS_MAGIC);
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&nav.w.to_le_bytes());
    out.extend_from_slice(&nav.h.to_le_bytes());
    out.extend_from_slice(&st.control_rev.to_le_bytes());
    out.extend_from_slice(&(supply.is_some() as u32).to_le_bytes());
    let mut annexed = vec![false; st.countries.len()];
    for &(l, _) in &st.annexed {
        annexed[l as usize] = true;
    }
    // İşgalci: kontrol eden asıl sahip değilse ülke indeksi + 1, değilse 0 (ön yüz şerit çizer).
    for (&c, &home) in st.controller.iter().zip(&nav.home) {
        // 15. bit: asıl sahibi ilhak edilmiş → kalıcı toprak (şerit yerine düz renk)
        let occ = if c != home {
            c | if home != 0 && annexed[home as usize - 1] {
                0x8000
            } else {
                0
            }
        } else {
            0
        };
        out.extend_from_slice(&occ.to_le_bytes());
    }
    if let Some(s) = supply {
        out.extend_from_slice(s);
    }
    Some(out)
}

/// `WW3E`: | magic | u32 sürüm | JSON dizi (UTF-8) |
pub fn encode_events(events: &[GameEvent]) -> Vec<u8> {
    let mut out = Vec::from(EVENTS_MAGIC);
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&serde_json::to_vec(events).unwrap_or_else(|_| b"[]".to_vec()));
    out
}
