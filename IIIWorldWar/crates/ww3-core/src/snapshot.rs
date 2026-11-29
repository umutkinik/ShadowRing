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
    let st = &sim.state;
    let n = if with_countries { st.countries.len() } else { 0 };
    let mut out = Vec::with_capacity(HEADER_LEN + n * FIELD_COUNT * 4);
    out.extend_from_slice(&MAGIC);
    out.extend_from_slice(&VERSION.to_le_bytes());
    out.extend_from_slice(&st.tick.to_le_bytes());
    out.extend_from_slice(&(n as u32).to_le_bytes());
    out.extend_from_slice(&(FIELD_COUNT as u32).to_le_bytes());
    out.push(speed.code());
    out.push(paused as u8);
    out.extend_from_slice(&st.player.map(|p| p as i16).unwrap_or(-1).to_le_bytes());
    out.extend_from_slice(&sim.revision().to_le_bytes());
    for p in st.market.price {
        out.extend_from_slice(&(p as f32).to_le_bytes());
    }
    out.resize(HEADER_LEN, 0);

    let mut row = [0f32; FIELD_COUNT];
    for c in st.countries.iter().take(n) {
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
            let scale = if r == Resource::Food as usize { pop } else { econ };
            row[STOCK + r] = c.stockpile[r] as f32;
            row[PRODUCTION + r] = c.production[r] as f32;
            row[CONSUMPTION + r] = (c.consumption[r] * scale) as f32;
        }
        row[BALANCE_BN] = (c.budget.balance() / 1e9) as f32;
        row[MILITARY_POWER] = c.equipment.power() as f32;
        row[NUCLEAR_WARHEADS] = c.equipment.nuclear_warheads as f32;
        row[CONSTRUCTION] = c.construction.len() as f32;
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
