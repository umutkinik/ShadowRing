//! Utility-AI (askeri). Oyuncu dışındaki her ülke 6 saatte bir birliklerini değerlendirir.
//!
//! Her boşta birim için aday eylemler puanlanır ve en yüksek fayda seçilir:
//! - **Saldırı**: cephedeki düşman hücresi. Fayda = değer × min(üstünlük, 3) / (1 + 0.3·mesafe)
//!   / (1 + 0.8·aynı hedefe atanan birim). Değer: düşman başkenti 12, kendi işgal altındaki
//!   toprağımız 6, diğer düşman hücresi 2. Üstünlük = kendi gücü / (hücredeki düşman gücü + 5).
//! - **Geri çekilme**: moral < 0.35 ya da güç < 0.35 → en yakın kendi çekirdek hücresine.
//! - **Hava**: en yakın cepheye yakın hava desteği. **Deniz**: menzildeki düşman filosuna.
//! - **Barış**: savaşta değilken yabancı topraktaki birlikler eve döner.
//!
//! Stratejik kararlar (günlük): sınır komşusuna savaş ilanı (ilişki ≤ −90, güç oranı ≥ 1.3,
//! `ai_aggression`'a bağlı olasılık) ve iki tarafın da yorulduğu savaşlarda barış.

use crate::military::Stance;
use std::collections::{BTreeMap, BTreeSet};

use crate::combat::{Ctx, occupancy};
use crate::military::{AIR_RANGE_CELLS, UnitKind};
use crate::nav::Domain;
use crate::state::GameState;
use crate::war::{GameEvent, allied, declare_war, make_peace};

pub const PLAN_INTERVAL_TICKS: u32 = 6;
const MAX_ORDERS_PER_COUNTRY: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Order {
    pub unit: usize,
    pub goal: u32,
}

/// Bir ülkenin askeri gücü (birimler + envanter).
pub fn power(st: &GameState, c: u16) -> f32 {
    let units: f32 = st
        .units
        .iter()
        .filter(|u| u.owner == c)
        .map(|u| {
            let s = u.stats();
            (s.soft_attack + s.hard_attack + s.defense) * u.strength * (0.5 + 0.5 * u.org)
        })
        .sum();
    units + st.countries[c as usize].equipment.power() as f32 / 40.0
}

fn at_war_any(ctx: &Ctx, c: u16) -> bool {
    let n = ctx.data.len();
    ctx.at_war[c as usize * n..(c as usize + 1) * n]
        .iter()
        .any(|&b| b)
}

/// Taktik planlama: emirleri üretir (yolları çağıran toplu A* ile çözer).
pub fn plan(
    st: &GameState,
    ctx: &Ctx,
    stance: &dyn Fn(&crate::military::Unit) -> Stance,
) -> Vec<Order> {
    let nav = ctx.nav;
    let n = ctx.data.len();
    let occ = occupancy(&st.units);

    // Cephe: (düşman hücresi c, ona komşu dost kontrolü X) çiftleri.
    let mut pairs: BTreeSet<(u32, u16)> = BTreeSet::new();
    for (c, &y) in st.controller.iter().enumerate() {
        if y == 0 {
            continue;
        }
        for (nb, _) in nav.neighbors8(c as u32) {
            let x = st.controller[nb as usize];
            if x != 0 && x != y && ctx.at_war(x - 1, y - 1) {
                pairs.insert((c as u32, x - 1));
            }
        }
    }
    let mut fronts: BTreeMap<u16, Vec<u32>> = BTreeMap::new();
    for a in 0..n as u16 {
        if !at_war_any(ctx, a) {
            continue;
        }
        let v: BTreeSet<u32> = pairs
            .iter()
            .filter(|&&(c, x)| {
                let y = st.controller[c as usize] - 1;
                ctx.at_war(a, y) && (x == a || allied(ctx.data, st, a, x))
            })
            .map(|&(c, _)| c)
            .collect();
        fronts.insert(a, v.into_iter().collect());
    }

    let enemy_power = |cell: u32, me: u16| -> f32 {
        occ.land
            .get(&cell)
            .map(|v| {
                v.iter()
                    .filter(|&&j| ctx.at_war(me, st.units[j].owner))
                    .map(|&j| {
                        let u = &st.units[j];
                        u.stats().defense * u.strength * (0.3 + 0.7 * u.org)
                    })
                    .sum()
            })
            .unwrap_or(0.0)
    };

    let mut orders = Vec::new();
    let mut per_country: BTreeMap<u16, usize> = BTreeMap::new();
    let mut assigned: BTreeMap<u32, u32> = BTreeMap::new();

    for (i, u) in st.units.iter().enumerate() {
        if !u.path.is_empty() || u.engaged.is_some() {
            continue;
        }
        let mode = stance(u);
        if mode == Stance::Manual {
            continue;
        }
        let count = per_country.entry(u.owner).or_default();
        if *count >= MAX_ORDERS_PER_COUNTRY {
            continue;
        }
        let me = u.owner;
        let capital = nav.capital[me as usize];
        let goal = match fronts.get(&me) {
            // ---- Barış: yabancı topraktaysa eve dön ----
            None => {
                if u.kind.domain() == Domain::Land && !ctx.is_friendly_ctrl(st, me, u.cell) {
                    capital
                } else {
                    None
                }
            }
            Some(front) if u.kind.domain() == Domain::Land => {
                if u.org < 0.35 || u.strength < 0.35 {
                    // Geri çekil: en yakın kendi çekirdek hücresi
                    if nav.home[u.cell as usize] == me + 1
                        && st.controller[u.cell as usize] == me + 1
                    {
                        None
                    } else {
                        nav.cells_within(u.cell, 10)
                            .filter(|&c| {
                                nav.home[c as usize] == me + 1
                                    && st.controller[c as usize] == me + 1
                            })
                            .min_by(|&a, &b| {
                                nav.distance(u.cell, a)
                                    .total_cmp(&nav.distance(u.cell, b))
                                    .then(a.cmp(&b))
                            })
                            .or(capital)
                    }
                } else {
                    let s = u.stats();
                    let my = (s.soft_attack + s.hard_attack) * u.strength * (0.3 + 0.7 * u.org);
                    let mut best: Option<(f32, u32)> = None;
                    for &c in front {
                        let d = nav.distance(u.cell, c);
                        if d > 8.0 {
                            continue;
                        }
                        let home = nav.home[c as usize];
                        let value =
                            if nav.capital.get(home.wrapping_sub(1) as usize) == Some(&Some(c)) {
                                12.0
                            } else if home == me + 1 {
                                6.0
                            } else {
                                2.0
                            };
                        // Şehirler öncelikli hedeftir (zafer puanı teslimiyeti getirir)
                        let value =
                            value + ctx.data.city(c).map_or(0.0, |city| city.vp as f32 * 2.0);
                        let adv = my / (enemy_power(c, me) + 5.0);
                        let crowd = *assigned.get(&c).unwrap_or(&0) as f32;
                        let score = value * adv.min(3.0) / (1.0 + 0.3 * d) / (1.0 + 0.8 * crowd);
                        if best.is_none_or(|(b, bc)| score > b || (score == b && c < bc)) {
                            best = Some((score, c));
                        }
                    }
                    match best {
                        Some((score, c)) if score > 0.15 => Some(c),
                        _ => front.iter().copied().min_by(|&a, &b| {
                            nav.distance(u.cell, a)
                                .total_cmp(&nav.distance(u.cell, b))
                                .then(a.cmp(&b))
                        }),
                    }
                }
            }
            Some(front) => match u.kind {
                UnitKind::AirWing => front
                    .iter()
                    .copied()
                    .filter(|&c| nav.distance(u.cell, c) <= AIR_RANGE_CELLS)
                    .max_by(|&a, &b| {
                        enemy_power(a, me)
                            .total_cmp(&enemy_power(b, me))
                            .then(b.cmp(&a))
                    }),
                _ => st
                    .units
                    .iter()
                    .filter(|e| e.kind == UnitKind::Fleet && ctx.at_war(me, e.owner))
                    .map(|e| e.cell)
                    .filter(|&c| nav.distance(u.cell, c) <= 30.0)
                    .min_by(|&a, &b| {
                        nav.distance(u.cell, a)
                            .total_cmp(&nav.distance(u.cell, b))
                            .then(a.cmp(&b))
                    })
                    // Düşman filosu yoksa: en yakın düşman limanını ablukaya al
                    .or_else(|| {
                        (0..n as u16)
                            .filter(|&e| ctx.at_war(me, e) && !st.countries[e as usize].capitulated)
                            .flat_map(|e| nav.ports[e as usize].iter().copied().step_by(3))
                            .filter(|&c| {
                                nav.distance(u.cell, c) <= 60.0 && nav.distance(u.cell, c) > 1.5
                            })
                            .min_by(|&a, &b| {
                                nav.distance(u.cell, a)
                                    .total_cmp(&nav.distance(u.cell, b))
                                    .then(a.cmp(&b))
                            })
                    }),
            },
        };
        // Savunma duruşu: düşman hücresine girme; hedefin dost tarafındaki komşu hücrede mevzilen.
        let goal = match goal {
            Some(g)
                if mode == Stance::Defend
                    && u.kind.domain() == Domain::Land
                    && !ctx.is_friendly_ctrl(st, me, g) =>
            {
                nav.neighbors8(g)
                    .map(|(c, _)| c)
                    .filter(|&c| ctx.is_friendly_ctrl(st, me, c))
                    .min_by(|&a, &b| {
                        nav.distance(u.cell, a)
                            .total_cmp(&nav.distance(u.cell, b))
                            .then(a.cmp(&b))
                    })
            }
            g => g,
        };
        if let Some(g) = goal {
            if g != u.cell {
                *assigned.entry(g).or_default() += 1;
                *count += 1;
                orders.push(Order { unit: i, goal: g });
            }
        }
    }
    orders
}

/// Günlük stratejik kararlar (yalnızca yapay zekâ ülkeleri).
pub fn daily_decisions(
    st: &mut GameState,
    ctx: &Ctx,
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) -> bool {
    let n = ctx.data.len();
    let mut changed = false;
    let aggression = st.ai_aggression.clamp(0.0, 1.0) as f64;
    // Savaş ilanı
    if aggression > 0.0 {
        let nav = ctx.nav;
        for a in 0..n as u16 {
            if humans.contains(&a) || st.countries[a as usize].capitulated {
                continue;
            }
            for &b in &nav.neighbors[a as usize] {
                if crate::peace::puppet_of(st, a).is_some()
                    || st.relations[a as usize * n + b as usize] > -90
                    || st.countries[b as usize].capitulated
                    || st.wars.iter().any(|w| w.opposed(a, b))
                {
                    continue;
                }
                // Caydırıcılık: nükleer silahı olmayan, nükleer güce saldırmaz
                if crate::nuclear::armed(st, b) && !crate::nuclear::armed(st, a) {
                    continue;
                }
                let ratio = power(st, a) / power(st, b).max(1.0);
                if ratio < 1.3 {
                    continue;
                }
                // Yıllık ~%30 × saldırganlık
                // İnsan hedefe baskın yok: önce gerekçe üretilir (oyuncu uyarılır), hazır olunca saldırılır.
                if humans.contains(&b) {
                    if crate::diplomacy::has_casus_belli(st, a, b) {
                        if let Some(ev) = declare_war(st, ctx.data, a, b) {
                            events.push(ev);
                            changed = true;
                        }
                    } else if !st
                        .diplomacy
                        .justifications
                        .iter()
                        .any(|j| j.country == a && j.target == b)
                        && st.next_random() < 0.5 * aggression / 365.0
                    {
                        let tick = st.tick;
                        st.diplomacy
                            .justifications
                            .push(crate::diplomacy::Justification {
                                country: a,
                                target: b,
                                start: tick,
                                done: tick + 30 * 24,
                                announced: true,
                            });
                        events.push(GameEvent::WarThreat { from: a, to: b });
                    }
                    continue;
                }
                if st.next_random() < 0.3 * aggression / 365.0 {
                    if let Some(ev) = declare_war(st, ctx.data, a, b) {
                        events.push(ev);
                        changed = true;
                    }
                }
            }
        }
    }
    // İki lider de yorgunsa ya da savaş 3 yılı aştıysa barış
    let wars: Vec<(u16, u16, u32)> = st
        .wars
        .iter()
        .map(|w| (w.attackers[0], w.defenders[0], w.start_tick))
        .collect();
    for (a, d, start) in wars {
        if humans.contains(&a) || humans.contains(&d) {
            continue;
        }
        let tired = st.countries[a as usize].war_weariness > 0.45
            && st.countries[d as usize].war_weariness > 0.45;
        if (tired || st.tick.saturating_sub(start) > 24 * 365 * 3)
            && make_peace(st, Some(ctx.nav), a, d)
        {
            events.push(GameEvent::PeaceSigned { a, b: d });
            changed = true;
        }
    }
    changed
}

/// Oyuncunun barış teklifini yapay zekâ kabul eder mi?
pub fn accepts_peace(st: &GameState, ctx: &Ctx, ai: u16, other: u16) -> bool {
    let nav = ctx.nav;
    let cells = &nav.country_cells[ai as usize];
    let held = cells
        .iter()
        .filter(|&&c| st.controller[c as usize] == ai + 1)
        .count();
    let control = held as f32 / cells.len().max(1) as f32;
    st.countries[ai as usize].war_weariness > 0.35
        || control < 0.85
        || power(st, ai) < 0.8 * power(st, other)
}
