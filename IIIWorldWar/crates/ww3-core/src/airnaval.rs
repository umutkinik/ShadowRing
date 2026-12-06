//! Hava ve deniz harekâtı.
//!
//! - **Hava görevleri** (ordu başına): yakın destek (kara muharebelerine güç katar), hava üstünlüğü
//!   (menzildeki düşman hava kanatlarını avlar) ve stratejik bombardıman (düşman şehirlerindeki
//!   sanayiyi yıkar; hava savunması ve önleyiciler bombardıman kanadını yıpratır).
//! - **Abluka**: limanlarının önünü düşman filoları tutan ülkenin ekonomisi ve geliri erir.
//! - **Çıkarma**: kara yolu olmayan hedefe, yakında donanma üstünlüğü varsa deniz yoluyla nakil.

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::military::{AIR_RANGE_CELLS, AirMission, Unit, UnitKind};
use crate::nav::{Domain, NavGrid};
use crate::state::GameState;
use crate::war::{GameEvent, allied};

/// Yakın desteğin etkili olduğu yarıçap (hücre).
pub const SUPPORT_RANGE: f32 = 9.0;
/// Ablukanın sayılması için filonun limana uzaklığı (hücre).
pub const BLOCKADE_RANGE: f32 = 2.5;
/// Tam ablukanın yıllık ekonomik etkisi ve gelir kaybı.
pub const BLOCKADE_GDP_DRAG: f64 = 0.06;
pub const BLOCKADE_REVENUE_LOSS: f64 = 0.2;
/// Çıkarma: hedefe bu yarıçapta donanma gerekir; kıyıdan en çok bu kadar içeriden yüklenir.
pub const LANDING_FLEET_RANGE: f32 = 8.0;
pub const EMBARK_RANGE: u32 = 3;
pub const UNITS_PER_FLEET: usize = 4;

/// Denizde nakledilen birlik.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Transit {
    pub unit: Unit,
    pub origin: u32,
    pub target: u32,
    pub arrive: u32,
}

fn at_war(m: &[bool], n: usize, a: u16, b: u16) -> bool {
    m[a as usize * n + b as usize]
}

/// Birliğin hava görevi: oyuncu orduları ayarına uyar; yapay zekâ duruma göre seçer.
pub fn mission_of(
    st: &GameState,
    data: &GameData,
    nav: &NavGrid,
    m: &[bool],
    humans: &[u16],
    u: &Unit,
) -> AirMission {
    if humans.contains(&u.owner) && !st.auto_command.contains(&u.owner) {
        return st
            .armies
            .iter()
            .find(|a| a.owner == u.owner && a.id == u.army)
            .map(|a| a.mission)
            .unwrap_or_default();
    }
    let n = data.len();
    let enemy_air = st.units.iter().any(|e| {
        e.kind == UnitKind::AirWing
            && at_war(m, n, u.owner, e.owner)
            && nav.distance(u.cell, e.cell) <= AIR_RANGE_CELLS
    });
    if enemy_air && u.id % 2 == 0 {
        AirMission::Superiority
    } else if u.id % 3 == 0 {
        AirMission::Strategic
    } else {
        AirMission::Support
    }
}

/// Günlük hava harekâtı.
pub fn air_daily(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    m: &[bool],
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) {
    let n = data.len();
    let wings: Vec<(usize, AirMission)> = st
        .units
        .iter()
        .enumerate()
        .filter(|(_, u)| u.kind == UnitKind::AirWing && u.path.is_empty() && u.strength > 0.2)
        .filter(|(_, u)| (0..n as u16).any(|e| at_war(m, n, u.owner, e)))
        .map(|(i, u)| (i, mission_of(st, data, nav, m, humans, u)))
        .collect();
    for &(i, mission) in &wings {
        let (owner, cell) = (st.units[i].owner, st.units[i].cell);
        match mission {
            AirMission::Support => {}
            AirMission::Superiority => {
                // En yakın düşman hava kanadıyla it dalaşı
                let foe = st
                    .units
                    .iter()
                    .enumerate()
                    .filter(|(_, e)| {
                        e.kind == UnitKind::AirWing
                            && e.strength > 0.05
                            && at_war(m, n, owner, e.owner)
                    })
                    .filter(|(_, e)| nav.distance(cell, e.cell) <= AIR_RANGE_CELLS)
                    .min_by(|a, b| {
                        nav.distance(cell, a.1.cell)
                            .total_cmp(&nav.distance(cell, b.1.cell))
                            .then(a.1.id.cmp(&b.1.id))
                    })
                    .map(|(j, _)| j);
                if let Some(j) = foe {
                    let (mine, theirs) = (
                        st.units[i].strength * (1.0 + st.units[i].experience),
                        st.units[j].strength,
                    );
                    // Avcı görevindeki kanat üstün: daha çok vurur, daha az kaybeder
                    st.units[j].strength = (st.units[j].strength - 0.06 * mine).max(0.0);
                    st.units[j].org = (st.units[j].org - 0.15).max(0.0);
                    st.units[i].strength = (st.units[i].strength - 0.035 * theirs).max(0.0);
                    st.units[i].experience = (st.units[i].experience + 0.01).min(1.0);
                }
            }
            AirMission::Strategic => {
                // Menzildeki en değerli düşman şehri (düşmanın elinde olan)
                let target = data
                    .cities
                    .iter()
                    .enumerate()
                    .filter(|(_, c)| {
                        at_war(m, n, owner, c.country)
                            && st.controller[c.cell as usize] == c.country + 1
                    })
                    .filter(|(_, c)| nav.distance(cell, c.cell) <= AIR_RANGE_CELLS)
                    .max_by(|a, b| {
                        a.1.vp
                            .cmp(&b.1.vp)
                            .then(
                                nav.distance(cell, b.1.cell)
                                    .total_cmp(&nav.distance(cell, a.1.cell)),
                            )
                            .then(b.0.cmp(&a.0))
                    })
                    .map(|(_, c)| (c.country, c.cell));
                let Some((victim, city_cell)) = target else {
                    continue;
                };
                let ad = st.countries[victim as usize].equipment.air_defense as f32;
                let adf = ((ad / (ad + 600.0)).min(0.6)
                    + crate::research::intercept_bonus(&st.countries[victim as usize]))
                .min(0.85);
                let interceptors = st
                    .units
                    .iter()
                    .filter(|e| {
                        e.kind == UnitKind::AirWing
                            && e.strength > 0.2
                            && at_war(m, n, owner, e.owner)
                    })
                    .filter(|e| nav.distance(e.cell, city_cell) <= AIR_RANGE_CELLS)
                    .count()
                    .min(3) as f32;
                let power = st.units[i].strength * (1.0 - adf) / (1.0 + 0.5 * interceptors);
                st.units[i].strength =
                    (st.units[i].strength - (0.015 + adf * 0.05 + 0.025 * interceptors)).max(0.0);
                let c = &mut st.countries[victim as usize];
                let destroyed = 0.06 * power as f64;
                // Önce askeri sanayi, sonra sivil
                let mil = destroyed.min(c.mil_factories * 0.5);
                c.mil_factories = (c.mil_factories - mil).max(0.0);
                c.civ_factories = (c.civ_factories - (destroyed - mil) * 0.5).max(0.0);
                c.stability = (c.stability - 0.0015 * power as f64).max(0.0);
                c.war_weariness = (c.war_weariness + 0.001 * power as f64).min(1.0);
                // Olay: biriken yıkım bir fabrikayı geçince duyurulur
                let acc = match st
                    .raid_acc
                    .iter_mut()
                    .find(|r| r.0 == owner && r.1 == victim)
                {
                    Some(r) => r,
                    None => {
                        st.raid_acc.push((owner, victim, 0.0));
                        st.raid_acc.last_mut().unwrap()
                    }
                };
                acc.2 += destroyed as f32;
                if acc.2 >= 1.0 {
                    let factories = acc.2;
                    acc.2 = 0.0;
                    events.push(GameEvent::AirRaid {
                        by: owner,
                        target: victim,
                        cell: city_cell,
                        factories,
                    });
                }
            }
        }
    }
}

/// Ülke başına abluka oranı (0..1): önünde düşman filosu olup dost filo olmayan limanların payı.
pub fn blockade(st: &GameState, data: &GameData, nav: &NavGrid, m: &[bool]) -> Vec<f32> {
    let n = data.len();
    let fleets: Vec<&Unit> = st
        .units
        .iter()
        .filter(|u| u.kind == UnitKind::Fleet && u.strength > 0.1)
        .collect();
    let mut out = vec![0.0; n];
    if fleets.is_empty() {
        return out;
    }
    #[allow(clippy::needless_range_loop)] // aynı indeksle birden çok dizi
    for c in 0..n {
        let ports = &nav.ports[c];
        if ports.is_empty()
            || st.countries[c].capitulated
            || !(0..n as u16).any(|e| at_war(m, n, c as u16, e))
        {
            continue;
        }
        // Büyük kıyılarda her 4 limandan biri örneklenir (maliyet)
        let step = (ports.len() / 40).max(1);
        let (mut blocked, mut total) = (0u32, 0u32);
        for &p in ports.iter().step_by(step) {
            total += 1;
            let mut enemy = false;
            let mut friend = false;
            for f in &fleets {
                if nav.distance(p, f.cell) > BLOCKADE_RANGE {
                    continue;
                }
                if at_war(m, n, c as u16, f.owner) {
                    enemy = true;
                } else if f.owner as usize == c || allied(data, st, c as u16, f.owner) {
                    friend = true;
                }
            }
            if enemy && !friend {
                blocked += 1;
            }
        }
        out[c] = blocked as f32 / total.max(1) as f32;
    }
    out
}

/// Ablukanın günlük ekonomik etkisi + eşik geçişinde olay.
pub fn apply_blockade(
    st: &mut GameState,
    shares: &[f32],
    previous: &[f32],
    events: &mut Vec<GameEvent>,
) {
    for (c, &b) in shares.iter().enumerate() {
        if b <= 0.0 {
            continue;
        }
        let k = &mut st.countries[c];
        k.gdp *= 1.0 - b as f64 * BLOCKADE_GDP_DRAG / 365.0;
        k.treasury -= k.budget.tax_income * b as f64 * BLOCKADE_REVENUE_LOSS;
        if b >= 0.3 && previous.get(c).copied().unwrap_or(0.0) < 0.3 {
            events.push(GameEvent::Blockade {
                country: c as u16,
                share: b,
            });
        }
    }
}

fn coastal(nav: &NavGrid, cell: u32) -> bool {
    nav.neighbors8(cell).any(|(c, _)| !nav.is_land(c))
}

/// Çıkarma mümkün mü? Mümkünse nakil süresi (gün); değilse neden (i18n anahtarı).
pub fn landing_days(
    st: &GameState,
    data: &GameData,
    nav: &NavGrid,
    m: &[bool],
    u: &Unit,
    goal: u32,
) -> Result<u32, &'static str> {
    let n = data.len();
    if u.kind.domain() != Domain::Land {
        return Err("noRoute");
    }
    if !nav.is_land(goal) || !coastal(nav, goal) {
        return Err("notCoastal");
    }
    let ctrl = st.controller[goal as usize];
    if ctrl == 0
        || !(ctrl - 1 == u.owner
            || allied(data, st, u.owner, ctrl - 1)
            || at_war(m, n, u.owner, ctrl - 1))
    {
        return Err("notAtWar");
    }
    // Yükleme: birlik kıyıya yakın olmalı
    if !nav
        .cells_within(u.cell, EMBARK_RANGE)
        .any(|c| !nav.is_land(c))
    {
        return Err("notNearCoast");
    }
    // Hedef yakınında donanma üstünlüğü
    let (mut own, mut foe) = (0.0f32, 0.0f32);
    let mut fleets = 0usize;
    for f in st
        .units
        .iter()
        .filter(|f| f.kind == UnitKind::Fleet && nav.distance(f.cell, goal) <= LANDING_FLEET_RANGE)
    {
        if f.owner == u.owner
            || (allied(data, st, u.owner, f.owner) && !at_war(m, n, u.owner, f.owner))
        {
            own += f.strength;
            fleets += (f.owner == u.owner) as usize;
        } else if at_war(m, n, u.owner, f.owner) {
            foe += f.strength;
        }
    }
    if fleets == 0 {
        return Err("noFleet");
    }
    if foe >= own {
        return Err("noSeaControl");
    }
    let afloat = st
        .transits
        .iter()
        .filter(|t| t.unit.owner == u.owner)
        .count();
    if afloat >= fleets * UNITS_PER_FLEET {
        return Err("noCapacity");
    }
    Ok(2 + (nav.distance(u.cell, goal) / 50.0) as u32)
}

/// Birliği denize bindir. Döner: nakil süresi (gün).
pub fn embark(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    m: &[bool],
    unit_id: u32,
    goal: u32,
) -> Result<u32, &'static str> {
    let Some(i) = st.units.iter().position(|u| u.id == unit_id) else {
        return Err("noRoute");
    };
    let days = landing_days(st, data, nav, m, &st.units[i], goal)?;
    let mut unit = st.units.remove(i);
    unit.path.clear();
    unit.engaged = None;
    unit.progress = 0.0;
    let origin = unit.cell;
    st.transits.push(Transit {
        unit,
        origin,
        target: goal,
        arrive: st.tick + days * 24,
    });
    Ok(days)
}

/// Varış zamanı gelen nakilleri karaya çıkar.
pub fn land_transits(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    m: &[bool],
    events: &mut Vec<GameEvent>,
) {
    if !st.transits.iter().any(|t| st.tick >= t.arrive) {
        return;
    }
    let n = data.len();
    let tick = st.tick;
    let (due, rest): (Vec<Transit>, Vec<Transit>) = std::mem::take(&mut st.transits)
        .into_iter()
        .partition(|t| tick >= t.arrive);
    st.transits = rest;
    for t in due {
        let mut u = t.unit;
        let owner = u.owner;
        let enemy_in = |st: &GameState, c: u32| {
            st.units.iter().any(|e| {
                e.cell == c && e.kind.domain() == Domain::Land && at_war(m, n, owner, e.owner)
            })
        };
        // Hedef savunuluyorsa yakındaki boş bir kıyı hücresine çık
        let spot = std::iter::once(t.target)
            .chain(nav.neighbors8(t.target).map(|(c, _)| c))
            .filter(|&c| nav.is_land(c) && coastal(nav, c) && !enemy_in(st, c))
            .find(|&c| {
                let k = st.controller[c as usize];
                k != 0
                    && (k - 1 == owner
                        || allied(data, st, owner, k - 1)
                        || at_war(m, n, owner, k - 1))
            });
        match spot {
            Some(cell) => {
                u.cell = cell;
                u.org *= 0.5; // karaya çıkış dağınıklığı
                let k = st.controller[cell as usize];
                if k != owner + 1 && at_war(m, n, owner, k - 1) {
                    let home = nav.home[cell as usize];
                    st.controller[cell as usize] =
                        if home != 0 && home != k && allied(data, st, owner, home - 1) {
                            home
                        } else {
                            owner + 1
                        };
                    st.control_rev = st.control_rev.wrapping_add(1);
                }
                st.units.push(u);
                events.push(GameEvent::Landing {
                    country: owner,
                    cell,
                });
            }
            None => {
                // Sahil tutulmuş: kayıpla geri dön
                u.cell = t.origin;
                u.strength *= 0.8;
                u.org *= 0.3;
                st.units.push(u);
                events.push(GameEvent::LandingFailed {
                    country: owner,
                    cell: t.target,
                });
            }
        }
    }
}
