//! Nükleer silahlar ve caydırıcılık.
//!
//! - Saldırı: bir başlık + bir füze harcar; hedefin hava savunması önleyebilir (hipersonik füze
//!   önlemeyi yarıya indirir). İsabet: hücredeki tüm birlikler ağır kayıp verir, şehir varsa nüfus
//!   ve ekonomi yıkılır, hücre "yanık" olarak işaretlenir.
//! - Bedel: dünya gerilimi fırlar, tüm dünyayla ilişkiler çöker (ilk kullanım daha da ağır).
//! - Misilleme: nükleer güce sahip yapay zekâ kurbanlar karşılık verir; nükleersiz kurbanın nükleer
//!   müttefikleri savaşa girebilir (genişletilmiş caydırıcılık).
//! - Yapay zekâ nükleeri ancak son çare olarak (çöküşün eşiğinde) ilk kullanır ve nükleer güce
//!   sahip olmayan ülkeler nükleer güçlere savaş açmaz.

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::escalation;
use crate::nav::NavGrid;
use crate::state::GameState;
use crate::war::{GameEvent, allied};

/// Aynı hücredeki birliklerin kalan gücü / komşu hücrelerdekilerin kalan gücü.
pub const BLAST_CENTER: f32 = 0.25;
pub const BLAST_RING: f32 = 0.7;
/// Şehir nüfusunun ölen oranı.
pub const CITY_DEATHS: f64 = 0.4;
pub const MAX_SCARS: usize = 300;

fn rel_add(st: &mut GameState, a: u16, b: u16, d: i32) {
    let n = st.countries.len();
    let v = (st.relations[a as usize * n + b as usize] as i32 + d).clamp(-100, 100) as i8;
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

pub fn warheads(st: &GameState, c: u16) -> f64 {
    st.countries[c as usize].equipment.nuclear_warheads
}

/// Fırlatılabilir mi: başlık + taşıyıcı (balistik ya da hipersonik füze).
pub fn armed(st: &GameState, c: u16) -> bool {
    let e = &st.countries[c as usize].equipment;
    e.nuclear_warheads >= 1.0 && e.ballistic_missiles + e.hypersonic >= 1.0
}

/// Hedef ülkenin önleme olasılığı (0..0,6).
pub fn intercept_chance(st: &GameState, target: u16, hypersonic: bool) -> f32 {
    let ad = st.countries[target as usize].equipment.air_defense as f32;
    let base = ((ad / (ad + 400.0)).min(0.6)
        + crate::research::intercept_bonus(&st.countries[target as usize]))
    .min(0.85);
    if hypersonic { base * 0.5 } else { base }
}

/// Hedef hücreyi kontrol eden ülke; vurulamıyorsa neden (i18n anahtarı).
pub fn target_of(
    st: &GameState,
    at_war: &[bool],
    from: u16,
    cell: u32,
) -> Result<u16, &'static str> {
    let n = st.countries.len();
    if !armed(st, from) {
        return Err("noWeapon");
    }
    let ctrl = st.controller.get(cell as usize).copied().unwrap_or(0);
    if ctrl == 0 {
        return Err("water");
    }
    let owner = ctrl - 1;
    if owner == from {
        // Kendi toprağındaki işgalci yığınına da vurulabilir
        let enemy_here = st
            .units
            .iter()
            .any(|u| u.cell == cell && at_war[from as usize * n + u.owner as usize]);
        return if enemy_here {
            Ok(owner)
        } else {
            Err("ownLand")
        };
    }
    if !at_war[from as usize * n + owner as usize] {
        return Err("notAtWar");
    }
    Ok(owner)
}

/// Misilleme kapasitesi: kurbanın kendisi ya da müttefiklerinden biri nükleer güç mü?
pub fn retaliation_risk(st: &GameState, data: &GameData, victim: u16, attacker: u16) -> bool {
    armed(st, victim)
        || (0..data.len() as u16)
            .any(|c| c != attacker && c != victim && armed(st, c) && allied(data, st, c, victim))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StrikePreview {
    pub blocked: Option<String>,
    pub target: Option<u16>,
    pub intercept_chance: f32,
    /// Hedef hücredeki şehrin ızgara hücresi (varsa) ve tahmini can kaybı
    pub city: bool,
    pub deaths: f64,
    pub enemy_units: u32,
    pub own_units: u32,
    pub retaliation: bool,
    pub first_use: bool,
    pub warheads: f64,
}

pub fn preview(
    st: &GameState,
    data: &GameData,
    at_war: &[bool],
    from: u16,
    cell: u32,
) -> StrikePreview {
    let n = data.len();
    let target = target_of(st, at_war, from, cell);
    let near = |u: &crate::military::Unit| u.cell == cell;
    let enemy_units = st
        .units
        .iter()
        .filter(|u| near(u) && at_war[from as usize * n + u.owner as usize])
        .count() as u32;
    let own_units = st
        .units
        .iter()
        .filter(|u| near(u) && (u.owner == from || allied(data, st, from, u.owner)))
        .count() as u32;
    let city = data.city(cell);
    StrikePreview {
        blocked: target.err().map(str::to_owned),
        target: target.ok(),
        intercept_chance: target
            .map(|t| {
                intercept_chance(
                    st,
                    t,
                    st.countries[from as usize].equipment.hypersonic >= 1.0,
                )
            })
            .unwrap_or(0.0),
        city: city.is_some(),
        deaths: city.map(|c| c.pop as f64 * CITY_DEATHS).unwrap_or(0.0),
        enemy_units,
        own_units,
        retaliation: target.is_ok_and(|t| retaliation_risk(st, data, t, from)),
        first_use: st.nuked.is_empty(),
        warheads: warheads(st, from),
    }
}

/// Nükleer saldırı. Geçersizse `false`.
pub fn strike(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    at_war: &[bool],
    from: u16,
    cell: u32,
    events: &mut Vec<GameEvent>,
) -> bool {
    let Ok(target) = target_of(st, at_war, from, cell) else {
        return false;
    };
    let n = data.len();
    // Mühimmat: hipersonik varsa önce o
    let hyper = {
        let e = &mut st.countries[from as usize].equipment;
        e.nuclear_warheads -= 1.0;
        if e.hypersonic >= 1.0 {
            e.hypersonic -= 1.0;
            true
        } else {
            e.ballistic_missiles -= 1.0;
            false
        }
    };
    let first_use = st.nuked.is_empty();
    let intercepted = st.next_random() < intercept_chance(st, target, hyper) as f64;
    events.push(GameEvent::NuclearStrike {
        by: from,
        target,
        cell,
        intercepted,
    });

    // Siyasi bedel isabet etmese de ödenir (niyet ortada)
    let scale = if intercepted { 0.5 } else { 1.0 };
    escalation::raise(st, (if first_use { 40.0 } else { 20.0 }) * scale, events);
    for o in 0..n as u16 {
        if o != from && !allied(data, st, from, o) {
            rel_add(
                st,
                from,
                o,
                (-(if first_use { 40.0 } else { 20.0 }) * scale) as i32,
            );
        }
    }
    let a = &mut st.countries[from as usize];
    a.stability = (a.stability - 0.08 * scale as f64).max(0.0);
    if !st.retaliations.contains(&(target, from)) {
        st.retaliations.push((target, from));
    }
    if intercepted {
        return true;
    }

    // Patlama: merkez ve çevre halka (dost-düşman ayırmaz)
    let ring: Vec<u32> = nav.neighbors8(cell).map(|(c, _)| c).collect();
    for u in &mut st.units {
        if u.cell == cell {
            u.strength *= BLAST_CENTER;
            u.org = 0.0;
            u.path.clear();
            u.engaged = None;
        } else if ring.contains(&u.cell) {
            u.strength *= BLAST_RING;
            u.org *= 0.5;
        }
    }
    if let Some(city) = data.city(cell) {
        let c = &mut st.countries[city.country as usize];
        let deaths = (city.pop as f64 * CITY_DEATHS).min(c.population * 0.5);
        let share = (city.pop as f64 / c.population.max(1.0) * 0.8).min(0.25);
        c.population -= deaths;
        c.casualties += deaths;
        c.gdp *= 1.0 - share;
        c.stability = (c.stability - 0.15).max(0.0);
    }
    let t = &mut st.countries[target as usize];
    t.war_weariness = (t.war_weariness + 0.15).min(1.0);
    st.nuked.push((cell, st.tick));
    if st.nuked.len() > MAX_SCARS {
        st.nuked.remove(0);
    }
    true
}

/// Yapay zekâ için en değerli hedef: düşman birlik yığınları ve düşmanın elindeki şehirler.
fn best_target(
    st: &GameState,
    data: &GameData,
    nav: &NavGrid,
    at_war: &[bool],
    from: u16,
    enemy: u16,
) -> Option<u32> {
    let n = data.len();
    let mut score: std::collections::BTreeMap<u32, f32> = std::collections::BTreeMap::new();
    for u in &st.units {
        if u.owner == enemy && u.kind.domain() == crate::nav::Domain::Land {
            *score.entry(u.cell).or_default() += u.strength * 10.0;
        }
    }
    for c in &data.cities {
        if c.country == enemy && st.controller[c.cell as usize] == enemy + 1 {
            *score.entry(c.cell).or_default() += c.vp as f32 * 6.0;
        }
    }
    score
        .into_iter()
        .filter(|&(cell, _)| target_of(st, at_war, from, cell).is_ok())
        // Kendi birliklerinin / müttefiklerinin üstüne atma
        .filter(|&(cell, _)| {
            !st.units.iter().any(|u| {
                (u.cell == cell || nav.neighbors8(cell).any(|(x, _)| x == u.cell))
                    && (u.owner == from
                        || (allied(data, st, from, u.owner)
                            && !at_war[from as usize * n + u.owner as usize]))
            })
        })
        .max_by(|a, b| a.1.total_cmp(&b.1).then(b.0.cmp(&a.0)))
        .map(|(cell, _)| cell)
}

/// Günlük: bekleyen misillemeler ve yapay zekânın son çare kullanımı.
/// Döner: savaş kompozisyonu değişti mi.
pub fn daily(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    at_war: &[bool],
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) -> bool {
    let n = data.len();
    let mut changed = false;
    // 1) Misilleme
    let pending = std::mem::take(&mut st.retaliations);
    for (victim, attacker) in pending {
        if st.countries[attacker as usize].capitulated {
            continue;
        }
        if !humans.contains(&victim)
            && armed(st, victim)
            && !st.countries[victim as usize].capitulated
        {
            // Orantılı karşılık: 1–2 başlık
            let count = 1 + (st.next_random() < 0.5) as usize;
            for _ in 0..count {
                if let Some(cell) = best_target(st, data, nav, at_war, victim, attacker) {
                    strike(st, data, nav, at_war, victim, cell, events);
                }
            }
            // Misilleme zinciri tek adımda kesilir: karşı tarafın yeni misillemesi ertesi güne kalır
            continue;
        }
        // Nükleersiz (ya da insan) kurban: nükleer müttefikler savaşa girer
        let Some(wi) = st.wars.iter().position(|w| w.opposed(victim, attacker)) else {
            continue;
        };
        let victim_defends = st.wars[wi].defenders.contains(&victim);
        for ally in 0..n as u16 {
            if ally == attacker
                || humans.contains(&ally)
                || st.wars[wi].involves(ally)
                || st.countries[ally as usize].capitulated
                || !armed(st, ally)
                || !allied(data, st, ally, victim)
                || allied(data, st, ally, attacker)
                || st.next_random() > 0.5
            {
                continue;
            }
            escalation::join(st, data, wi, ally, victim_defends, events);
            changed = true;
        }
    }
    // 2) Son çare: çöküşün eşiğindeki nükleer yapay zekâ
    for c in 0..n as u16 {
        if humans.contains(&c) || st.countries[c as usize].capitulated || !armed(st, c) {
            continue;
        }
        let cells = &nav.country_cells[c as usize];
        if cells.is_empty() {
            continue;
        }
        let lost = cells
            .iter()
            .filter(|&&x| st.controller[x as usize] != c + 1)
            .count();
        if lost * 2 < cells.len() || st.next_random() > 0.15 {
            continue;
        }
        // En çok toprağını tutan düşman
        let mut held = vec![0u32; n];
        for &x in cells {
            let k = st.controller[x as usize];
            if k != 0 && k != c + 1 && at_war[c as usize * n + k as usize - 1] {
                held[k as usize - 1] += 1;
            }
        }
        let Some((enemy, _)) = held
            .iter()
            .enumerate()
            .filter(|&(_, &v)| v > 0)
            .max_by_key(|&(i, &v)| (v, std::cmp::Reverse(i)))
        else {
            continue;
        };
        if let Some(cell) = best_target(st, data, nav, at_war, c, enemy as u16) {
            strike(st, data, nav, at_war, c, cell, events);
        }
    }
    changed
}
