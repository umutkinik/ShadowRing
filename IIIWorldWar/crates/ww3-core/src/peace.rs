//! Barış konferansı: teslim olan ülkenin kaderi — ilhak, kukla devlet ya da tazminatla serbest bırakma.
//!
//! Teslimiyet anında en çok toprağı tutan işgalci "galip" olur ve koşulları belirler. Yapay zekâ
//! galip hemen karar verir; insan galibe 30 gün tanınır (süre dolarsa kukla devlet kurulur).

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::diplomacy::{Pact, PactKind};
use crate::nav::NavGrid;
use crate::state::{GameState, RESOURCE_COUNT};
use crate::war::GameEvent;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Terms {
    /// Herkes elindeki toprağı alır; kalan topraklar galibe geçer.
    Annex,
    /// Ülke geri kurulur, galibin müttefiki olur ve haraç öder.
    Puppet,
    /// Ülke serbest bırakılır, savaş tazminatı öder.
    Liberate,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conference {
    pub loser: u16,
    pub victor: u16,
    pub deadline: u32,
}

pub const DECISION_DAYS: u32 = 30;
/// İlhakta kazanana geçen ekonomi payı (savaş yıkımı sonrası).
pub const ANNEX_ECONOMY: f64 = 0.5;
/// Kuklanın günlük vergi gelirinden efendisine giden pay.
pub const PUPPET_TRIBUTE: f64 = 0.15;
/// Tazminat: yenilenin GSYİH oranı.
pub const REPARATIONS: f64 = 0.05;

/// Teslimiyet anında çağrılır (savaşlar budanmadan önce): galibi belirle, konferansı aç.
pub fn open(st: &mut GameState, nav: &NavGrid, loser: u16, events: &mut Vec<GameEvent>) {
    let mut held = vec![0u32; st.countries.len()];
    for &c in &nav.country_cells[loser as usize] {
        let k = st.controller[c as usize];
        if k != 0 && k != loser + 1 {
            held[k as usize - 1] += 1;
        }
    }
    let Some((victor, _)) = held
        .iter()
        .enumerate()
        .filter(|&(_, &n)| n > 0)
        .max_by_key(|&(i, &n)| (n, std::cmp::Reverse(i)))
    else {
        return;
    };
    let victor = victor as u16;
    st.conferences.retain(|c| c.loser != loser);
    st.conferences.push(Conference {
        loser,
        victor,
        deadline: st.tick + DECISION_DAYS * 24,
    });
    events.push(GameEvent::PeaceConference { loser, victor });
}

/// Yapay zekâ galibin tercihi: zayıf komşuyu ilhak eder, diğerlerini kukla yapar.
fn ai_terms(st: &GameState, nav: &NavGrid, victor: u16, loser: u16) -> Terms {
    let neighbor = nav.neighbors[victor as usize].contains(&loser);
    if neighbor && st.countries[loser as usize].gdp < st.countries[victor as usize].gdp * 0.5 {
        Terms::Annex
    } else {
        Terms::Puppet
    }
}

/// Günlük: yapay zekâ galipler karar verir, süresi dolan insan konferansları kuklayla kapanır;
/// kuklalar haraç öder.
pub fn daily(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) {
    let due: Vec<(u16, u16, Terms)> = st
        .conferences
        .iter()
        .filter_map(|c| {
            if !humans.contains(&c.victor) {
                Some((c.loser, c.victor, ai_terms(st, nav, c.victor, c.loser)))
            } else if st.tick >= c.deadline {
                Some((c.loser, c.victor, Terms::Puppet))
            } else {
                None
            }
        })
        .collect();
    for (loser, victor, terms) in due {
        resolve(st, data, nav, victor, loser, terms, events);
    }
    // Haraç
    let puppets = st.puppets.clone();
    for (p, m) in puppets {
        if st.countries[p as usize].capitulated || st.countries[m as usize].capitulated {
            continue;
        }
        let amount = st.countries[p as usize].budget.tax_income * PUPPET_TRIBUTE;
        st.countries[p as usize].treasury -= amount;
        st.countries[m as usize].treasury += amount;
    }
    let dead: Vec<bool> = st.countries.iter().map(|c| c.capitulated).collect();
    st.puppets
        .retain(|&(p, m)| !dead[p as usize] && !dead[m as usize]);
}

fn add_rel(st: &mut GameState, a: u16, b: u16, d: i32) {
    let n = st.countries.len();
    let v = (st.relations[a as usize * n + b as usize] as i32 + d).clamp(-100, 100) as i8;
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

fn set_rel(st: &mut GameState, a: u16, b: u16, v: i8) {
    let n = st.countries.len();
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

/// Ülkeyi geri kur: toprakları iade et, teslimiyeti kaldır.
fn restore(st: &mut GameState, nav: &NavGrid, loser: u16) {
    for &c in &nav.country_cells[loser as usize] {
        st.controller[c as usize] = loser + 1;
    }
    let c = &mut st.countries[loser as usize];
    c.capitulated = false;
    c.war_weariness = 0.3;
    c.stability = c.stability.max(0.4);
    st.control_rev = st.control_rev.wrapping_add(1);
}

/// Konferansı sonuçlandır. Geçersizse (konferans yok / galip değil) `false`.
pub fn resolve(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    victor: u16,
    loser: u16,
    terms: Terms,
    events: &mut Vec<GameEvent>,
) -> bool {
    let Some(i) = st
        .conferences
        .iter()
        .position(|c| c.loser == loser && c.victor == victor)
    else {
        return false;
    };
    st.conferences.remove(i);
    let n = data.len();
    match terms {
        Terms::Annex => {
            // Yenilenin hâlâ tuttuğu hücreler galibe; diğer işgalciler ellerindekini korur.
            let cells = &nav.country_cells[loser as usize];
            let mut share = vec![0u32; n];
            for &c in cells {
                let k = &mut st.controller[c as usize];
                if *k == loser + 1 || *k == 0 {
                    *k = victor + 1;
                }
                share[*k as usize - 1] += 1;
            }
            st.control_rev = st.control_rev.wrapping_add(1);
            let total = cells.len().max(1) as f64;
            let l = st.countries[loser as usize].clone();
            for (k, &cnt) in share.iter().enumerate() {
                if cnt == 0 || k == loser as usize {
                    continue;
                }
                let s = cnt as f64 / total;
                let w = &mut st.countries[k];
                w.gdp += l.gdp * ANNEX_ECONOMY * s;
                w.base.gdp += l.gdp * ANNEX_ECONOMY * s; // tüketim ölçeği sıçramasın
                w.population += l.population * s;
                w.base.population += l.population * s;
                w.civ_factories += (l.civ_factories * ANNEX_ECONOMY * s).floor();
                w.mil_factories += (l.mil_factories * ANNEX_ECONOMY * s).floor();
                w.manpower += l.manpower * 0.3 * s;
                for r in 0..RESOURCE_COUNT {
                    w.production[r] += l.production[r] * s;
                    w.consumption[r] += l.consumption[r] * s * ANNEX_ECONOMY;
                }
                w.coastal |= l.coastal && s > 0.3;
            }
            // Yenilen ülke haritadan silinir (kayıt kalır, ekonomi sıfırlanır).
            let c = &mut st.countries[loser as usize];
            c.gdp = (c.gdp * 1e-4).max(1.0);
            c.population = (c.population * 1e-4).max(1.0);
            c.civ_factories = 0.0;
            c.mil_factories = 0.0;
            c.manpower = 0.0;
            c.production = [0.0; RESOURCE_COUNT];
            c.consumption = [0.0; RESOURCE_COUNT];
            c.construction.clear();
            st.annexed.retain(|&(l, _)| l != loser);
            st.annexed.push((loser, victor));
            crate::escalation::raise(st, 6.0, events);
            st.puppets.retain(|&(p, m)| p != loser && m != loser);
            // İlhak içeride direniş, dışarıda tepki doğurur.
            let v = &mut st.countries[victor as usize];
            v.stability = (v.stability - 0.05).max(0.0);
            for o in 0..n as u16 {
                if o != victor && o != loser && !crate::war::allied(data, st, victor, o) {
                    add_rel(st, victor, o, -8);
                }
            }
        }
        Terms::Puppet => {
            restore(st, nav, loser);
            st.puppets.retain(|&(p, _)| p != loser);
            st.puppets.push((loser, victor));
            st.diplomacy
                .pacts
                .retain(|p| !((p.a == loser && p.b == victor) || (p.a == victor && p.b == loser)));
            st.diplomacy.pacts.push(Pact {
                a: victor,
                b: loser,
                kind: PactKind::Alliance,
                since: st.tick,
            });
            set_rel(st, victor, loser, 80);
        }
        Terms::Liberate => {
            restore(st, nav, loser);
            let amount = st.countries[loser as usize].gdp * REPARATIONS;
            st.countries[loser as usize].debt += amount;
            st.countries[victor as usize].treasury += amount;
            st.diplomacy
                .pacts
                .retain(|p| !((p.a == loser && p.b == victor) || (p.a == victor && p.b == loser)));
            st.diplomacy.pacts.push(Pact {
                a: victor,
                b: loser,
                kind: PactKind::NonAggression,
                since: st.tick,
            });
            set_rel(st, victor, loser, -30);
            for o in 0..n as u16 {
                if o != victor && o != loser {
                    add_rel(st, victor, o, 3); // ölçülü galip
                }
            }
        }
    }
    events.push(GameEvent::PeaceSettled {
        victor,
        loser,
        terms,
    });
    true
}

pub fn annexed_by(st: &GameState, c: u16) -> Option<u16> {
    st.annexed.iter().find(|&&(l, _)| l == c).map(|&(_, w)| w)
}

pub fn puppet_of(st: &GameState, c: u16) -> Option<u16> {
    st.puppets.iter().find(|&&(p, _)| p == c).map(|&(_, m)| m)
}

/// Arayüz: oyuncunun karar vermesi gereken konferanslar ve her seçeneğin önizlemesi.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConferenceView {
    pub loser: u16,
    pub days_left: u32,
    /// İlhakta oyuncuya geçecek toprak payı (0..1) ve yaklaşık GSYİH
    pub annex_share: f32,
    pub annex_gdp: f64,
    pub tribute_per_day: f64,
    pub reparations: f64,
}

pub fn views(st: &GameState, nav: Option<&NavGrid>, player: u16) -> Vec<ConferenceView> {
    st.conferences
        .iter()
        .filter(|c| c.victor == player)
        .map(|c| {
            let l = &st.countries[c.loser as usize];
            let share = nav
                .map(|nav| {
                    let cells = &nav.country_cells[c.loser as usize];
                    let mine = cells
                        .iter()
                        .filter(|&&x| {
                            let k = st.controller[x as usize];
                            k == player + 1 || k == c.loser + 1 || k == 0
                        })
                        .count();
                    mine as f32 / cells.len().max(1) as f32
                })
                .unwrap_or(1.0);
            ConferenceView {
                loser: c.loser,
                days_left: c.deadline.saturating_sub(st.tick).div_ceil(24),
                annex_share: share,
                annex_gdp: l.gdp * ANNEX_ECONOMY * share as f64,
                tribute_per_day: l.gdp * l.tax_rate / 365.0 * PUPPET_TRIBUTE,
                reparations: l.gdp * REPARATIONS,
            }
        })
        .collect()
}
