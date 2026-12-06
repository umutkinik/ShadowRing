//! Araştırma: beş dal, dörder seviye. Aynı anda tek proje yürür; hızı ülkenin kişi başı gelirine
//! bağlıdır. Etkiler: birim gücü (kara / hava / deniz), sanayi verimi ve füze savunması.

use serde::{Deserialize, Serialize};

use crate::military::UnitKind;
use crate::nav::Domain;
use crate::state::{CountryState, GameState};
use crate::war::GameEvent;

/// Dal sırası sabittir (`CountryState::tech` indeksleri).
pub const BRANCHES: [&str; 5] = ["land", "air", "naval", "industry", "defense"];
pub const LAND: usize = 0;
pub const AIR: usize = 1;
pub const NAVAL: usize = 2;
pub const INDUSTRY: usize = 3;
pub const DEFENSE: usize = 4;
pub const MAX_LEVEL: u8 = 4;
/// Seviye başına süre (gün, hız 1'de): 1 → 2 → 3 → 4
pub const DAYS: [f32; 5] = [0.0, 120.0, 200.0, 300.0, 420.0];

/// Araştırma hızı: zengin ekonomiler daha hızlı (0,7 – 1,5).
pub fn speed(c: &CountryState) -> f32 {
    let per_capita = c.gdp / c.population.max(1.0);
    0.7 + (per_capita / 40_000.0).min(1.0) as f32 * 0.8
}

/// Birim güç çarpanı (saldırı ve savunma).
pub fn unit_mult(c: &CountryState, kind: UnitKind) -> f32 {
    match kind.domain() {
        Domain::Land => 1.0 + 0.08 * c.tech[LAND] as f32,
        Domain::Air => 1.0 + 0.10 * c.tech[AIR] as f32,
        Domain::Naval => 1.0 + 0.10 * c.tech[NAVAL] as f32,
    }
}

/// Askeri fabrika verim çarpanı.
pub fn output_mult(c: &CountryState) -> f64 {
    1.0 + 0.10 * c.tech[INDUSTRY] as f64
}

/// Yıllık büyümeye katkı.
pub fn growth_bonus(c: &CountryState) -> f64 {
    0.0015 * c.tech[INDUSTRY] as f64
}

/// Füze / bombardıman önleme olasılığına ek.
pub fn intercept_bonus(c: &CountryState) -> f32 {
    0.07 * c.tech[DEFENSE] as f32
}

/// Sıradaki seviyenin süresi (gün, ülkenin hızıyla); dal doluysa `None`.
pub fn days_needed(c: &CountryState, branch: usize) -> Option<f32> {
    let next = c.tech.get(branch)? + 1;
    (next <= MAX_LEVEL).then(|| DAYS[next as usize] / speed(c))
}

/// Araştırma başlat (süren proje varsa değiştirilir; ilerleme kaybolur).
pub fn start(c: &mut CountryState, branch: u8) -> bool {
    if (branch as usize) < BRANCHES.len() && c.tech[branch as usize] < MAX_LEVEL {
        if c.research.map(|r| r.0) != Some(branch) {
            c.research = Some((branch, 0.0));
        }
        true
    } else {
        false
    }
}

/// Günlük ilerleme; yapay zekâ boş kalınca yeni proje seçer.
pub fn daily(st: &mut GameState, humans: &[u16], at_war: &[bool], events: &mut Vec<GameEvent>) {
    let n = st.countries.len();
    for i in 0..n {
        let warring = at_war
            .get(i * n..(i + 1) * n)
            .is_some_and(|r| r.iter().any(|&b| b));
        let c = &mut st.countries[i];
        if c.capitulated {
            continue;
        }
        if c.research.is_none() && !humans.contains(&(i as u16)) {
            // Savaşta: kara → hava; barışta: sanayi öncelikli; hep en düşük seviyeden
            let order: [usize; 5] = if warring {
                [LAND, AIR, DEFENSE, INDUSTRY, NAVAL]
            } else {
                [INDUSTRY, LAND, AIR, DEFENSE, NAVAL]
            };
            let pick = order
                .iter()
                .copied()
                .filter(|&b| c.tech[b] < MAX_LEVEL && (b != NAVAL || c.coastal))
                .min_by_key(|&b| c.tech[b]);
            if let Some(b) = pick {
                c.research = Some((b as u8, 0.0));
            }
        }
        let Some((branch, progress)) = c.research else {
            continue;
        };
        let b = branch as usize;
        let Some(need) = days_needed(c, b) else {
            c.research = None;
            continue;
        };
        let progress = progress + 1.0;
        if progress >= need {
            c.tech[b] += 1;
            c.research = None;
            events.push(GameEvent::ResearchDone {
                country: i as u16,
                branch,
                level: c.tech[b],
            });
        } else {
            c.research = Some((branch, progress));
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchView {
    pub levels: [u8; 5],
    /// Her dalın sıradaki seviyesi için gün (dal doluysa 0)
    pub days: [u32; 5],
    /// Süren proje: dal indeksi, ilerleme (0..1), kalan gün
    pub current: Option<(u8, f32, u32)>,
    pub speed: f32,
}

pub fn view(c: &CountryState) -> ResearchView {
    let mut days = [0u32; 5];
    for (b, d) in days.iter_mut().enumerate() {
        *d = days_needed(c, b).map(|x| x.ceil() as u32).unwrap_or(0);
    }
    ResearchView {
        levels: c.tech,
        days,
        current: c.research.and_then(|(b, p)| {
            days_needed(c, b as usize)
                .map(|need| (b, (p / need).min(1.0), (need - p).max(0.0).ceil() as u32))
        }),
        speed: speed(c),
    }
}
