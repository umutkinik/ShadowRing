//! Dünya gerilimi ve tırmanma: savaşlar, ilhaklar ve müdahaleler gerilimi yükseltir; gerilim
//! yükseldikçe büyük güçler önce yaptırım uygular, sonra silah gönderir, sonunda savaşa girer.
//! En üst düzeyde askeri bloklar zincirleme devreye girer — yerel savaş dünya savaşına döner.

use serde::{Deserialize, Serialize};

use crate::ai;
use crate::data::{BlocKind, GameData};
use crate::state::GameState;
use crate::war::{GameEvent, allied};

pub const MAX_TENSION: f32 = 100.0;
/// Düzey eşikleri: sakin < 25 ≤ gergin < 50 ≤ kriz < 75 ≤ dünya savaşı
pub const LEVELS: [f32; 3] = [25.0, 50.0, 75.0];
/// Yaptırımın hedef ekonomiye yıllık etkisi (tüm dünya uygularsa) ve vergi geliri kaybı.
pub const SANCTION_GDP_DRAG: f64 = 0.08;
pub const SANCTION_REVENUE_LOSS: f64 = 0.25;
/// Silah yardımında aktarılan envanter payı.
pub const ARMS_SHARE: f64 = 0.05;

pub fn level(tension: f32) -> u8 {
    LEVELS.iter().filter(|&&t| tension >= t).count() as u8
}

fn world_gdp(st: &GameState) -> f64 {
    st.countries
        .iter()
        .filter(|c| !c.capitulated)
        .map(|c| c.gdp)
        .sum::<f64>()
        .max(1.0)
}

fn rel(st: &GameState, a: u16, b: u16) -> i32 {
    st.relations[a as usize * st.countries.len() + b as usize] as i32
}

fn add_rel(st: &mut GameState, a: u16, b: u16, d: i32) {
    let n = st.countries.len();
    let v = (st.relations[a as usize * n + b as usize] as i32 + d).clamp(-100, 100) as i8;
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

/// Gerilimi artır; düzey yükseldiyse olay üret.
pub fn raise(st: &mut GameState, amount: f32, events: &mut Vec<GameEvent>) {
    st.tension = (st.tension + amount).clamp(0.0, MAX_TENSION);
    let after = level(st.tension);
    // Düzey yükseldiyse duyur (savaş ilanı gibi doğrudan artışlar da burada yakalanır)
    if after > st.tension_level {
        events.push(GameEvent::TensionLevel { level: after });
    }
    st.tension_level = after;
}

/// Savaş ilanının gerilime etkisi: tarafların dünya ekonomisindeki payıyla büyür.
pub fn war_impact(st: &GameState, attacker: u16, defenders: &[u16]) -> f32 {
    // Ekonomik pay ile askeri güç payının ortalaması: küçük ekonomili büyük ordular da dünyayı sarsar.
    let w = world_gdp(st);
    let gdp: f64 = (st.countries[attacker as usize].gdp
        + defenders
            .iter()
            .map(|&d| st.countries[d as usize].gdp)
            .sum::<f64>())
        / w;
    let total_power: f64 = st
        .countries
        .iter()
        .map(|c| c.equipment.power())
        .sum::<f64>()
        .max(1.0);
    let power: f64 = (st.countries[attacker as usize].equipment.power()
        + defenders
            .iter()
            .map(|&d| st.countries[d as usize].equipment.power())
            .sum::<f64>())
        / total_power;
    (6.0 + 90.0 * ((gdp + power) / 2.0) as f32).min(35.0)
}

pub fn has_sanction(st: &GameState, from: u16, to: u16) -> bool {
    st.sanctions.contains(&(from, to))
}

/// Ülke üzerindeki yaptırım baskısı (0..0,6): yaptırım uygulayanların dünya ekonomisindeki payı.
pub fn pressure(st: &GameState, c: u16) -> f64 {
    let w = world_gdp(st);
    st.sanctions
        .iter()
        .filter(|&&(from, to)| to == c && !st.countries[from as usize].capitulated)
        .map(|&(from, _)| st.countries[from as usize].gdp / w)
        .sum::<f64>()
        .min(0.6)
}

pub fn impose_sanction(
    st: &mut GameState,
    from: u16,
    to: u16,
    events: &mut Vec<GameEvent>,
) -> bool {
    if from == to || has_sanction(st, from, to) {
        return false;
    }
    st.sanctions.push((from, to));
    add_rel(st, from, to, -15);
    events.push(GameEvent::SanctionImposed { from, to });
    raise(st, 0.5, events);
    true
}

pub fn lift_sanction(st: &mut GameState, from: u16, to: u16) -> bool {
    let before = st.sanctions.len();
    st.sanctions.retain(|&s| s != (from, to));
    if st.sanctions.len() != before {
        add_rel(st, from, to, 5);
        true
    } else {
        false
    }
}

/// Silah yardımı: `from` kara/hava envanterinin bir kısmını `to`'ya devreder.
pub fn send_arms(st: &mut GameState, from: u16, to: u16, events: &mut Vec<GameEvent>) -> bool {
    if from == to {
        return false;
    }
    let (f, t) = (from as usize, to as usize);
    let give = |v: f64| (v * ARMS_SHARE).floor();
    let e = st.countries[f].equipment.clone();
    let (tanks, afv, art, fig, dr) = (
        give(e.tanks),
        give(e.afv),
        give(e.artillery),
        give(e.fighters),
        give(e.drones),
    );
    if tanks + afv + art + fig + dr < 1.0 {
        return false;
    }
    {
        let s = &mut st.countries[f].equipment;
        s.tanks -= tanks;
        s.afv -= afv;
        s.artillery -= art;
        s.fighters -= fig;
        s.drones -= dr;
    }
    {
        let d = &mut st.countries[t].equipment;
        d.tanks += tanks;
        d.afv += afv;
        d.artillery += art;
        d.fighters += fig;
        d.drones += dr;
    }
    add_rel(st, from, to, 8);
    // Alıcının düşmanları bunu unutmaz
    let enemies: Vec<u16> = (0..st.countries.len() as u16)
        .filter(|&c| st.wars.iter().any(|w| w.opposed(to, c)))
        .collect();
    for c in enemies {
        if c != from {
            add_rel(st, from, c, -10);
        }
    }
    events.push(GameEvent::ArmsSent { from, to });
    raise(st, 1.0, events);
    true
}

/// Yaptırımların günlük ekonomik etkisi (ekonomi güncellemesinden sonra çağrılır).
pub fn apply_sanctions(st: &mut GameState) {
    if st.sanctions.is_empty() {
        return;
    }
    for c in 0..st.countries.len() {
        let p = pressure(st, c as u16);
        if p > 0.0 {
            let k = &mut st.countries[c];
            k.gdp *= 1.0 - p * SANCTION_GDP_DRAG / 365.0;
            k.treasury -= k.budget.tax_income * p * SANCTION_REVENUE_LOSS;
        }
    }
}

/// `m`, `w` savaşında hangi tarafı tutuyor? (+: savunan, −: saldıran; büyüklük = kararlılık)
fn sympathy(st: &GameState, m: u16, attacker: u16, defender: u16) -> i32 {
    rel(st, m, defender) - rel(st, m, attacker)
}

/// Günlük tırmanma: gerilim birikimi/sönümü ve yapay zekâ büyük güçlerinin tepkileri.
/// Döner: savaş kompozisyonu değişti mi (savaş matrisi yeniden kurulmalı).
pub fn daily(
    st: &mut GameState,
    data: &GameData,
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) -> bool {
    let n = data.len();
    // Süren savaşlar gerilimi besler, barış söndürür
    let w = world_gdp(st);
    let burn: f32 = st
        .wars
        .iter()
        .map(|war| {
            let share: f64 = war
                .attackers
                .iter()
                .chain(&war.defenders)
                .map(|&c| st.countries[c as usize].gdp)
                .sum::<f64>()
                / w;
            0.02 + 0.5 * share as f32
        })
        .sum();
    if burn > 0.0 {
        raise(st, burn.min(0.5), events);
    } else {
        st.tension = (st.tension - 0.06).max(0.0);
        raise(st, 0.0, events);
    }

    // Büyük güçler: en güçlü 12 yapay zekâ ülkesi
    let mut majors: Vec<(f32, u16)> = (0..n as u16)
        .filter(|&c| !humans.contains(&c) && !st.countries[c as usize].capitulated)
        .map(|c| (ai::power(st, c), c))
        .collect();
    majors.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    majors.truncate(12);

    let lvl = level(st.tension);
    let mut changed = false;
    let wars: Vec<(usize, u16, u16)> = st
        .wars
        .iter()
        .enumerate()
        .map(|(i, w)| (i, w.attackers[0], w.defenders[0]))
        .collect();
    for (wi, a, d) in wars {
        for &(power, m) in &majors {
            if st.wars[wi].involves(m) {
                continue;
            }
            let s = sympathy(st, m, a, d);
            if s.abs() < 60 {
                continue;
            }
            let (friend, foe) = if s > 0 { (d, a) } else { (a, d) };
            // 1) Yaptırım (her düzeyde)
            if !has_sanction(st, m, foe) && !allied(data, st, m, foe) && st.next_random() < 0.05 {
                impose_sanction(st, m, foe, events);
            }
            // 2) Silah yardımı (gergin ve üstü)
            if lvl >= 1 && st.next_random() < 0.02 {
                send_arms(st, m, friend, events);
            }
            // 3) Doğrudan müdahale (kriz ve üstü): kararlı, yeterince güçlü ve şans yaver giderse
            let chance =
                0.004 * (1 + lvl as i32 - 2).max(0) as f64 * if s.abs() >= 100 { 2.0 } else { 1.0 };
            if lvl >= 2 && power > ai::power(st, foe) * 0.4 && st.next_random() < chance {
                join(st, data, wi, m, s > 0, events);
                changed = true;
            }
        }
        // 4) Dünya savaşı düzeyi: askeri bloklar zincirleme katılır
        if lvl >= 3 {
            let sides: [Vec<u16>; 2] =
                [st.wars[wi].attackers.clone(), st.wars[wi].defenders.clone()];
            for (side_is_def, members) in [(false, &sides[0]), (true, &sides[1])] {
                for &member in members {
                    for &b in &data.country_blocs[member as usize] {
                        let bloc = &data.blocs[b as usize];
                        if bloc.kind != BlocKind::Military {
                            continue;
                        }
                        for &ally in &bloc.members {
                            let other = if side_is_def { &sides[0] } else { &sides[1] };
                            if humans.contains(&ally)
                                || st.countries[ally as usize].capitulated
                                || st.wars[wi].involves(ally)
                                || other.iter().any(|&o| allied(data, st, ally, o))
                                || st.next_random() > 0.03
                            {
                                continue;
                            }
                            join(st, data, wi, ally, side_is_def, events);
                            changed = true;
                        }
                    }
                }
            }
        }
    }
    // Savaşı biten ülkeye yaptırımlar zamanla kalkar
    let lift: Vec<(u16, u16)> = st
        .sanctions
        .iter()
        .copied()
        .filter(|&(from, to)| !humans.contains(&from) && !st.wars.iter().any(|w| w.involves(to)))
        .collect();
    for (from, to) in lift {
        if st.next_random() < 0.02 {
            lift_sanction(st, from, to);
        }
    }
    let dead: Vec<bool> = st.countries.iter().map(|c| c.capitulated).collect();
    st.sanctions
        .retain(|&(f, t)| !dead[f as usize] && !dead[t as usize]);
    changed
}

/// `m` ülkesi `wi` savaşına katılır (savunan ya da saldıran tarafta).
pub fn join(
    st: &mut GameState,
    data: &GameData,
    wi: usize,
    m: u16,
    with_defenders: bool,
    events: &mut Vec<GameEvent>,
) {
    let n = data.len();
    let foes: Vec<u16> = if with_defenders {
        st.wars[wi].attackers.clone()
    } else {
        st.wars[wi].defenders.clone()
    };
    let (friend, foe) = if with_defenders {
        (st.wars[wi].defenders[0], st.wars[wi].attackers[0])
    } else {
        (st.wars[wi].attackers[0], st.wars[wi].defenders[0])
    };
    if with_defenders {
        st.wars[wi].defenders.push(m);
    } else {
        st.wars[wi].attackers.push(m);
    }
    for &f in &foes {
        st.relations[m as usize * n + f as usize] = -100;
        st.relations[f as usize * n + m as usize] = -100;
        crate::diplomacy::on_war(st, m, f);
    }
    add_rel(st, m, friend, 20);
    events.push(GameEvent::Intervention {
        country: m,
        with: friend,
        against: foe,
    });
    let impact = war_impact(st, m, &foes) * 0.6;
    raise(st, impact, events);
}

/// Arayüz: gerilim özeti.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TensionView {
    pub tension: f32,
    pub level: u8,
}
