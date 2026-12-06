//! Oyuncu hedefleri ve zafer: ülkeye göre üretilen beş hedef, ilerleme ve tamamlanma olayları.

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::state::GameState;
use crate::war::GameEvent;

/// Hedef türleri (sabit sıra; `done` bu sırayla tutulur).
pub const KINDS: [&str; 5] = ["economy", "industry", "army", "diplomacy", "rival"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlayerObjectives {
    pub country: u16,
    pub start_tick: u32,
    pub gdp0: f64,
    pub factories0: f64,
    pub units0: u32,
    /// Baş rakip (en düşman komşu); yoksa beşinci hedef "istikrar" olur.
    pub rival: Option<u16>,
    pub done: [bool; 5],
    pub victory: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectiveView {
    /// `economy` · `industry` · `army` · `diplomacy` · `rival` · `stability`
    pub kind: String,
    pub progress: f32,
    pub done: bool,
    pub current: f64,
    pub goal: f64,
    pub target: Option<u16>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ObjectivesView {
    pub items: Vec<ObjectiveView>,
    /// 0–100
    pub score: u32,
    pub victory: bool,
}

pub const GDP_GROWTH_GOAL: f64 = 1.15;
pub const ARMY_GROWTH_GOAL: f64 = 1.25;
pub const PACTS_GOAL: f64 = 2.0;
pub const STABILITY_GOAL: f64 = 0.75;

fn factories(st: &GameState, c: u16) -> f64 {
    let c = &st.countries[c as usize];
    c.civ_factories + c.mil_factories
}

fn unit_count(st: &GameState, c: u16) -> u32 {
    st.units.iter().filter(|u| u.owner == c).count() as u32
}

/// Oyuncu ülkeyi devraldığında hedefleri kur (zaten varsa dokunma).
pub fn init(st: &mut GameState, data: &GameData, country: u16) {
    if st.objectives.iter().any(|o| o.country == country) || country as usize >= data.len() {
        return;
    }
    let n = data.len();
    // Baş rakip: düşman (≤ −50) kara komşuları içinde en düşmanı; eşitlikte en güçlüsü.
    let rival = data.nav.as_ref().and_then(|nav| {
        nav.neighbors[country as usize]
            .iter()
            .copied()
            .filter(|&b| {
                !st.countries[b as usize].capitulated
                    && st.relations[country as usize * n + b as usize] <= -50
            })
            .min_by(|&a, &b| {
                let (ra, rb) = (
                    st.relations[country as usize * n + a as usize],
                    st.relations[country as usize * n + b as usize],
                );
                ra.cmp(&rb)
                    .then(crate::ai::power(st, b).total_cmp(&crate::ai::power(st, a)))
                    .then(a.cmp(&b))
            })
    });
    let o = PlayerObjectives {
        country,
        start_tick: st.tick,
        gdp0: st.countries[country as usize].gdp,
        factories0: factories(st, country),
        units0: unit_count(st, country).max(1),
        rival,
        done: [false; 5],
        victory: false,
    };
    st.objectives.push(o);
}

fn factory_goal(o: &PlayerObjectives) -> f64 {
    o.factories0 + (o.factories0 * 0.1).ceil().max(4.0)
}

fn items(st: &GameState, o: &PlayerObjectives) -> Vec<ObjectiveView> {
    let c = &st.countries[o.country as usize];
    let ratio = |cur: f64, start: f64, goal: f64| {
        (((cur - start) / (goal - start).max(1e-9)) as f32).clamp(0.0, 1.0)
    };
    let pacts = st
        .diplomacy
        .pacts
        .iter()
        .filter(|p| p.a == o.country || p.b == o.country)
        .count() as f64;
    let army_goal = (o.units0 as f64 * ARMY_GROWTH_GOAL).ceil();
    let units = unit_count(st, o.country) as f64;
    let mut v = vec![
        (
            "economy",
            ratio(c.gdp, o.gdp0, o.gdp0 * GDP_GROWTH_GOAL),
            c.gdp,
            o.gdp0 * GDP_GROWTH_GOAL,
            None,
        ),
        (
            "industry",
            ratio(factories(st, o.country), o.factories0, factory_goal(o)),
            factories(st, o.country),
            factory_goal(o),
            None,
        ),
        (
            "army",
            ratio(units, o.units0 as f64, army_goal),
            units,
            army_goal,
            None,
        ),
        (
            "diplomacy",
            (pacts / PACTS_GOAL).min(1.0) as f32,
            pacts,
            PACTS_GOAL,
            None,
        ),
    ];
    match o.rival {
        Some(r) => {
            // İlerleme: rakibin işgal altındaki toprak oranı (teslimiyet eşiği %75)
            let dead = st.countries[r as usize].capitulated;
            v.push((
                "rival",
                if dead { 1.0 } else { 0.0 },
                dead as u8 as f64,
                1.0,
                Some(r),
            ));
        }
        None => v.push((
            "stability",
            (c.stability / STABILITY_GOAL).min(1.0) as f32,
            c.stability,
            STABILITY_GOAL,
            None,
        )),
    }
    v.into_iter()
        .enumerate()
        .map(
            |(i, (kind, progress, current, goal, target))| ObjectiveView {
                kind: kind.into(),
                // Tamamlanan hedef geri alınmaz (ör. ordu sonradan erise bile).
                progress: if o.done[i] { 1.0 } else { progress },
                done: o.done[i],
                current,
                goal,
                target,
            },
        )
        .collect()
}

pub fn view(st: &GameState, country: u16) -> Option<ObjectivesView> {
    let o = st.objectives.iter().find(|o| o.country == country)?;
    let items = items(st, o);
    let score =
        (items.iter().map(|i| i.progress).sum::<f32>() / items.len() as f32 * 100.0).round() as u32;
    Some(ObjectivesView {
        items,
        score,
        victory: o.victory,
    })
}

/// Günlük: tamamlanan hedefleri işaretle, hepsi bitince zafer.
pub fn daily(st: &mut GameState, events: &mut Vec<GameEvent>) {
    for idx in 0..st.objectives.len() {
        let o = &st.objectives[idx];
        if o.victory || st.countries[o.country as usize].capitulated {
            continue;
        }
        // İstikrar hedefi en az bir yıl sonra sayılır (ilk gün zaten yüksek olabilir).
        let year_passed = st.tick.saturating_sub(o.start_tick) >= 365 * 24;
        let newly: Vec<(usize, String)> = items(st, o)
            .into_iter()
            .enumerate()
            .filter(|(i, it)| {
                !o.done[*i] && it.progress >= 1.0 && (it.kind != "stability" || year_passed)
            })
            .map(|(i, it)| (i, it.kind))
            .collect();
        let country = o.country;
        for (i, kind) in newly {
            st.objectives[idx].done[i] = true;
            events.push(GameEvent::ObjectiveCompleted { country, kind });
        }
        if st.objectives[idx].done.iter().all(|&d| d) {
            st.objectives[idx].victory = true;
            events.push(GameEvent::Victory { country });
        }
    }
}
