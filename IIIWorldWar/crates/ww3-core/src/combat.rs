//! Saatlik hareket + çatışma çözümü.
//!
//! Model (HOI4 tarzı, sadeleştirilmiş):
//! - Kara birliği, düşman kara birliği bulunan komşu hücreye **giremez**; sınırda durur ve o hücreye
//!   saldırır (`engaged`). Bir hücreye saldıran herkes o hücredeki savunanlarla tek bir muharebede
//!   çarpışır.
//! - Her saat taraf gücü hesaplanır: (yumuşak/sert saldırı × hedef sertliği) × güç × moral ×
//!   ikmal × deneyim; savunanlar arazi ve başkent bonusu alır. Oran `r = A/(A+D)` kadar kayıp
//!   dağıtılır: moral (org) hızla, güç (strength) yavaşça düşer.
//! - Morali çöken savunan dost bir komşu hücreye çekilir; çekilecek yeri yoksa **kuşatılmış**
//!   sayılır ve yok edilir. Morali çöken saldırı durur.
//! - Kara birliği bir hücreye girdiğinde (savaştaki) düşman kontrolündeyse hücreyi ele geçirir.
//! - Hava kanatları bulunduğu hücre ve komşularındaki düşman kara birliklerine saldırır, düşman
//!   hava savunmasından yıpranır. Filolar aynı/komşu su hücresindeki düşman filolarıyla çatışır.

use std::collections::BTreeMap;

use crate::data::GameData;
use crate::military::{Unit, UnitKind};
use crate::nav::{CELL_KM, Domain, NavGrid};
use crate::state::GameState;
use crate::war::allied;

const ORG_BREAK: f32 = 0.15;
const DESTROYED: f32 = 0.05;

pub struct Ctx<'a> {
    pub data: &'a GameData,
    pub nav: &'a NavGrid,
    pub at_war: &'a [bool],
}

impl Ctx<'_> {
    #[inline]
    pub fn at_war(&self, a: u16, b: u16) -> bool {
        self.at_war[a as usize * self.data.len() + b as usize]
    }

    /// Kara birliği `owner` bu hücreye girebilir mi (kendi / müttefik / savaştaki düşman toprağı).
    pub fn land_passable(&self, st: &GameState, owner: u16, cell: u32) -> bool {
        if !self.nav.is_land(cell) {
            return false;
        }
        let ctrl = st.controller[cell as usize];
        if ctrl == 0 {
            return false;
        }
        let k = ctrl - 1;
        k == owner || self.at_war(owner, k) || allied(self.data, st, owner, k)
    }

    pub fn is_friendly_ctrl(&self, st: &GameState, owner: u16, cell: u32) -> bool {
        let ctrl = st.controller[cell as usize];
        ctrl != 0 && {
            let k = ctrl - 1;
            k == owner || allied(self.data, st, owner, k)
        }
    }
}

/// Hücre → birim indeksleri (kara ve deniz ayrı), deterministik sırada.
pub struct Occupancy {
    pub land: BTreeMap<u32, Vec<usize>>,
    pub naval: BTreeMap<u32, Vec<usize>>,
}

pub fn occupancy(units: &[Unit]) -> Occupancy {
    let mut land: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    let mut naval: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (i, u) in units.iter().enumerate() {
        match u.kind.domain() {
            Domain::Land => land.entry(u.cell).or_default().push(i),
            Domain::Naval => naval.entry(u.cell).or_default().push(i),
            Domain::Air => {}
        }
    }
    Occupancy { land, naval }
}

fn hostile_in(
    occ: &BTreeMap<u32, Vec<usize>>,
    units: &[Unit],
    ctx: &Ctx,
    cell: u32,
    owner: u16,
) -> bool {
    occ.get(&cell)
        .is_some_and(|v| v.iter().any(|&j| ctx.at_war(owner, units[j].owner)))
}

/// Hareket fazı. Yol `path` **ters sıralıdır**: `path.last()` sıradaki hücre.
pub fn movement(st: &mut GameState, ctx: &Ctx, captured: &mut Vec<(u32, u16)>) {
    let occ = occupancy(&st.units);
    let nav = ctx.nav;
    for i in 0..st.units.len() {
        let u = &st.units[i];
        if u.engaged.is_some() {
            continue;
        }
        let Some(&next) = u.path.last() else { continue };
        let owner = u.owner;
        let domain = u.kind.domain();
        // Önündeki hücrede düşman var mı → saldırı başlat.
        let blocked = match domain {
            Domain::Land => hostile_in(&occ.land, &st.units, ctx, next, owner),
            Domain::Naval => hostile_in(&occ.naval, &st.units, ctx, next, owner),
            Domain::Air => false,
        };
        if blocked {
            let u = &mut st.units[i];
            u.engaged = Some(next);
            u.progress = u.progress.min(0.45);
            continue;
        }
        if domain == Domain::Land && !ctx.land_passable(st, owner, next) {
            st.units[i].path.clear(); // barış sonrası yabancı toprak vb.
            st.units[i].progress = 0.0;
            continue;
        }
        let s = u.stats();
        let mut speed = s.speed_km_day / 24.0 / CELL_KM;
        if domain == Domain::Land {
            speed /= nav.terrain_at(next).move_cost();
            if nav.has_river(next) {
                speed /= crate::nav::RIVER_MOVE_COST; // nehir geçişi
            }
            if !ctx.is_friendly_ctrl(st, owner, next) {
                speed *= 0.3; // çatışmalı ilerleme: mayın, direniş, köprü yıkımı
            }
            speed *= 0.5 + 0.5 * u.org;
        }
        let u = &mut st.units[i];
        u.progress += speed;
        // Kara/deniz birlikleri saatte en fazla bir hücre ilerler; hava birden çok geçebilir.
        let max_steps = if domain == Domain::Air { u32::MAX } else { 1 };
        let mut steps = 0;
        while u.progress >= 1.0 && steps < max_steps {
            let Some(next) = u.path.pop() else { break };
            u.progress -= 1.0;
            u.cell = next;
            steps += 1;
            if domain == Domain::Land {
                captured.push((next, owner));
            }
        }
        if domain != Domain::Air {
            u.progress = u.progress.min(0.999);
        }
        if u.path.is_empty() {
            u.progress = 0.0;
            u.retreating = false;
        }
    }
    // Ele geçirme: savaştaki düşman kontrolündeki hücre, girilince el değiştirir.
    // `captured` çıkışta yalnızca bu tick'te GERÇEKTEN el değiştiren hücreleri içerir
    // (girilen her hücreyi değil — yoksa "başkent düştü" olayı her geçişte yinelenir).
    let entered = std::mem::take(captured);
    for &(cell, owner) in entered.iter() {
        let ctrl = st.controller[cell as usize];
        if ctrl == 0 || ctrl == owner + 1 {
            continue;
        }
        let home = nav.home[cell as usize];
        if ctx.at_war(owner, ctrl - 1) {
            // Müttefik toprağını kurtarıyorsa asıl sahibine geri ver.
            let new = if home != 0 && home != ctrl && allied(ctx.data, st, owner, home - 1) {
                home
            } else {
                owner + 1
            };
            st.controller[cell as usize] = new;
            st.control_rev = st.control_rev.wrapping_add(1);
            captured.push((cell, owner));
        }
    }
}

/// Sahibinin teknoloji seviyesinden gelen güç çarpanı.
fn tech(st: &GameState, u: &Unit) -> f32 {
    crate::research::unit_mult(&st.countries[u.owner as usize], u.kind)
}

fn power_vs(u: &Unit, enemy_hardness: f32) -> f32 {
    let s = u.stats();
    let base = s.soft_attack * (1.0 - enemy_hardness) + s.hard_attack * enemy_hardness;
    base * u.strength * (0.3 + 0.7 * u.org) * (0.4 + 0.6 * u.supply) * (1.0 + 0.5 * u.experience)
}

fn defense_of(u: &Unit, enemy_hardness: f32) -> f32 {
    let s = u.stats();
    (s.defense + 0.3 * (s.soft_attack * (1.0 - enemy_hardness) + s.hard_attack * enemy_hardness))
        * u.strength
        * (0.3 + 0.7 * u.org)
        * (0.4 + 0.6 * u.supply)
        * (1.0 + 0.5 * u.experience)
}

fn avg_hardness(units: &[Unit], idx: &[usize]) -> f32 {
    let (mut h, mut w) = (0.0, 0.0);
    for &i in idx {
        h += units[i].stats().hardness * units[i].strength;
        w += units[i].strength;
    }
    if w > 0.0 { h / w } else { 0.0 }
}

/// Kayıp uygula ve ülke kayıplarına işle.
fn hurt(st: &mut GameState, i: usize, org: f32, strength: f32) {
    let u = &mut st.units[i];
    let before = u.strength;
    u.org = (u.org - org).max(0.0);
    u.strength = (u.strength - strength).max(0.0);
    let men = (before - u.strength) as f64 * u.stats().manpower;
    st.countries[u.owner as usize].casualties += men;
}

/// Ateş desteği sonucu.
pub enum SupportError {
    NotEngaged,
    NoArtillery,
    NoAir,
}

/// Oyuncunun çağırdığı ateş desteği: `units` içindeki çatışmadaki birliklerin hedef hücresine
/// topçu ateşi (yakındaki hazır topçular) ya da hava saldırısı (menzildeki hazır hava kanatları).
/// Başarılıysa vurulan hücreyi döndürür.
pub fn fire_support(
    st: &mut GameState,
    ctx: &Ctx,
    country: u16,
    units: &[u32],
    air: bool,
) -> Result<u32, SupportError> {
    let nav = ctx.nav;
    // Saldırıyorsak hedef, saldırdığımız hücredir; savunuyorsak bize saldıranların durduğu hücre.
    let mine: Vec<&Unit> = st
        .units
        .iter()
        .filter(|u| u.owner == country && units.contains(&u.id))
        .collect();
    let target = mine.iter().find_map(|u| u.engaged).or_else(|| {
        st.units
            .iter()
            .filter(|e| ctx.at_war(country, e.owner))
            .find(|e| e.engaged.is_some_and(|c| mine.iter().any(|u| u.cell == c)))
            .map(|e| e.cell)
    });
    // Çatışma yoksa: birliklerimize en yakın (3 hücre içindeki) düşman mevzisi
    let target = target.or_else(|| {
        st.units
            .iter()
            .filter(|e| e.kind.domain() == Domain::Land && ctx.at_war(country, e.owner))
            .filter_map(|e| {
                let d = mine
                    .iter()
                    .map(|u| nav.distance(u.cell, e.cell))
                    .fold(f32::MAX, f32::min);
                (d <= 3.0).then_some((d, e.cell))
            })
            .min_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)))
            .map(|(_, c)| c)
    });
    let Some(target) = target else {
        return Err(SupportError::NotEngaged);
    };
    let tick = st.tick;
    let shooters: Vec<usize> = st
        .units
        .iter()
        .enumerate()
        .filter(|(_, u)| {
            u.owner == country && u.ability_ready <= tick && u.supply > 0.3 && u.strength > 0.2
        })
        .filter(|(_, u)| {
            if air {
                u.kind == UnitKind::AirWing
                    && u.path.is_empty()
                    && nav.distance(u.cell, target) <= crate::military::AIR_RANGE_CELLS
            } else {
                u.kind == UnitKind::Artillery && nav.distance(u.cell, target) <= 3.5
            }
        })
        .map(|(i, _)| i)
        .take(if air { 2 } else { 4 })
        .collect();
    if shooters.is_empty() {
        return Err(if air {
            SupportError::NoAir
        } else {
            SupportError::NoArtillery
        });
    }
    let victims: Vec<usize> = st
        .units
        .iter()
        .enumerate()
        .filter(|(_, u)| {
            u.cell == target && u.kind.domain() == Domain::Land && ctx.at_war(country, u.owner)
        })
        .map(|(i, _)| i)
        .collect();
    let power: f32 = shooters
        .iter()
        .map(|&i| st.units[i].strength * tech(st, &st.units[i]))
        .sum();
    let n = (victims.len() as f32).sqrt().max(1.0);
    let (org, strength) = if air { (0.2, 0.03) } else { (0.14, 0.018) };
    // Siperdeki birlikler ateş desteğinden daha az etkilenir
    for &v in &victims {
        let cover = if st.units[v].tactic == crate::military::Tactic::Hold {
            0.7
        } else {
            1.0
        };
        hurt(st, v, org * power / n * cover, strength * power / n * cover);
    }
    let ad = victims
        .first()
        .map(|&v| {
            (st.countries[st.units[v].owner as usize]
                .equipment
                .air_defense as f32
                / 150.0)
                .min(3.0)
        })
        .unwrap_or(0.0);
    for &i in &shooters {
        let u = &mut st.units[i];
        u.ability_ready = tick
            + if air {
                crate::military::STRIKE_COOLDOWN
            } else {
                crate::military::BARRAGE_COOLDOWN
            };
        u.supply = (u.supply - 0.2).max(0.0);
        if air {
            hurt(st, i, 0.02 * ad, 0.004 * ad);
        }
    }
    Ok(target)
}

/// Muharebe fazı.
pub fn combat(st: &mut GameState, ctx: &Ctx) {
    let nav = ctx.nav;
    let occ = occupancy(&st.units);

    // ---- Kara muharebeleri ----
    let mut battles: BTreeMap<u32, Vec<usize>> = BTreeMap::new();
    for (i, u) in st.units.iter().enumerate() {
        if let (Some(t), Domain::Land) = (u.engaged, u.kind.domain()) {
            battles.entry(t).or_default().push(i);
        }
    }
    for (target, attackers) in battles {
        let defenders: Vec<usize> = occ
            .land
            .get(&target)
            .map(|v| {
                v.iter()
                    .copied()
                    .filter(|&d| {
                        attackers
                            .iter()
                            .any(|&a| ctx.at_war(st.units[a].owner, st.units[d].owner))
                    })
                    .collect()
            })
            .unwrap_or_default();
        if defenders.is_empty() {
            for &a in &attackers {
                st.units[a].engaged = None; // yol açık → bir sonraki saat girer
            }
            continue;
        }
        let ha = avg_hardness(&st.units, &attackers);
        let hd = avg_hardness(&st.units, &defenders);
        // Bölgedeki hava desteği (hücre ve komşuları)
        let air = |side_owner: u16| -> f32 {
            st.units
                .iter()
                .filter(|u| u.kind == UnitKind::AirWing && u.path.is_empty())
                .filter(|u| nav.distance(u.cell, target) <= crate::airnaval::SUPPORT_RANGE)
                .filter(|u| u.owner == side_owner || allied(ctx.data, st, u.owner, side_owner))
                // Üstünlük / bombardıman görevindeki oyuncu kanatları yakın destek vermez
                .filter(|u| {
                    u.army == 0
                        || st
                            .armies
                            .iter()
                            .find(|a| a.owner == u.owner && a.id == u.army)
                            .is_none_or(|a| a.mission == crate::military::AirMission::Support)
                })
                // Muharebenin dibindeyse tam, uzaktan destekte azalan etki
                .map(|u| {
                    power_vs(u, 0.3)
                        * tech(st, u)
                        * if nav.distance(u.cell, target) <= 1.5 {
                            0.5
                        } else {
                            0.3
                        }
                })
                .sum()
        };
        let a_owner = st.units[attackers[0]].owner;
        let d_owner = st.units[defenders[0]].owner;
        let atk: f32 = attackers
            .iter()
            .map(|&i| {
                power_vs(&st.units[i], hd) * tech(st, &st.units[i]) * st.units[i].tactic.attack()
            })
            .sum::<f32>()
            + air(a_owner);
        let capital_bonus = if nav.capital[d_owner as usize] == Some(target) {
            1.4
        } else {
            1.0
        };
        // Yerinde tutunan savunan "hazırlıklı savunma" bonusu alır (siper / tahkimat).
        let def: f32 = defenders
            .iter()
            .map(|&i| {
                defense_of(&st.units[i], ha)
                    * tech(st, &st.units[i])
                    * st.units[i].tactic.defense()
                    * if st.units[i].path.is_empty() { 1.5 } else { 1.0 }
            })
            .sum::<f32>()
            * nav.terrain_at(target).defense()
            * if nav.has_river(target) { crate::nav::RIVER_DEFENSE } else { 1.0 }
            * if ctx.data.city_at.contains_key(&target) { 1.2 } else { 1.0 } // şehir savunması
            // Vatan savunması: kendi toprağında savunan daha dirençlidir (arazi bilgisi, halk desteği)
            * if nav.home[target as usize] == d_owner + 1 { 1.25 } else { 1.0 }
            * capital_bonus
            + air(d_owner);
        let r = atk / (atk + def).max(1e-3);
        let (na, nd) = (attackers.len() as f32, defenders.len() as f32);
        for &d in &defenders {
            hurt(st, d, 0.08 * r / nd.sqrt(), 0.008 * r / nd.sqrt());
        }
        for &a in &attackers {
            let k = st.units[a].tactic.losses();
            hurt(
                st,
                a,
                0.11 * (1.0 - r) / na.sqrt() * k,
                0.009 * (1.0 - r) / na.sqrt() * k,
            );
            st.units[a].experience = (st.units[a].experience + 0.0005).min(1.0);
        }
        for &d in &defenders {
            st.units[d].experience = (st.units[d].experience + 0.0005).min(1.0);
        }
        // Savunanların çözülmesi → geri çekilme ya da kuşatma
        let attacker_cells: Vec<u32> = attackers.iter().map(|&a| st.units[a].cell).collect();
        for &d in &defenders {
            if st.units[d].org > ORG_BREAK {
                continue;
            }
            let owner = st.units[d].owner;
            let retreat = nav
                .neighbors8(target)
                .map(|(c, _)| c)
                .filter(|&c| {
                    ctx.is_friendly_ctrl(st, owner, c)
                        && !hostile_in(&occ.land, &st.units, ctx, c, owner)
                })
                .max_by(|&x, &y| {
                    let dx: f32 = attacker_cells.iter().map(|&a| nav.distance(x, a)).sum();
                    let dy: f32 = attacker_cells.iter().map(|&a| nav.distance(y, a)).sum();
                    dx.total_cmp(&dy).then(y.cmp(&x))
                });
            let u = &mut st.units[d];
            match retreat {
                Some(c) => {
                    u.cell = c;
                    u.path.clear();
                    u.progress = 0.0;
                    u.retreating = true;
                    u.engaged = None;
                }
                None => u.strength = 0.0, // kuşatıldı
            }
        }
        for &a in &attackers {
            if st.units[a].org <= ORG_BREAK {
                let u = &mut st.units[a];
                u.engaged = None;
                u.path.clear();
                u.progress = 0.0;
            }
        }
    }

    // ---- Hava: yakın hava desteği / taarruz + hava savunması yıpratması ----
    for i in 0..st.units.len() {
        if st.units[i].kind != UnitKind::AirWing || !st.units[i].path.is_empty() {
            continue;
        }
        let (owner, cell) = (st.units[i].owner, st.units[i].cell);
        let targets: Vec<usize> = nav
            .cells_within(cell, 1)
            .filter_map(|c| occ.land.get(&c))
            .flatten()
            .copied()
            .filter(|&j| ctx.at_war(owner, st.units[j].owner))
            .collect();
        if targets.is_empty() {
            continue;
        }
        let p = power_vs(&st.units[i], avg_hardness(&st.units, &targets)) * tech(st, &st.units[i]);
        let share = (p / 30.0) / targets.len() as f32;
        let mut ad = 0.0f32;
        for &j in &targets {
            hurt(st, j, 0.02 * share, 0.002 * share);
            let e = st.units[j].owner as usize;
            ad = ad.max((st.countries[e].equipment.air_defense as f32 / 150.0).min(3.0));
        }
        hurt(st, i, 0.01 * ad, 0.0015 * ad);
    }

    // ---- Deniz ----
    for i in 0..st.units.len() {
        if st.units[i].kind != UnitKind::Fleet {
            continue;
        }
        let (owner, cell) = (st.units[i].owner, st.units[i].cell);
        let enemies: Vec<usize> = nav
            .cells_within(cell, 1)
            .filter_map(|c| occ.naval.get(&c))
            .flatten()
            .copied()
            .filter(|&j| ctx.at_war(owner, st.units[j].owner))
            .collect();
        if enemies.is_empty() {
            if st.units[i].engaged.is_some() {
                st.units[i].engaged = None;
            }
            continue;
        }
        let my = power_vs(&st.units[i], 1.0) * tech(st, &st.units[i]);
        let their: f32 = enemies
            .iter()
            .map(|&j| power_vs(&st.units[j], 1.0) * tech(st, &st.units[j]))
            .sum();
        let r = their / (my + their).max(1e-3);
        hurt(st, i, 0.06 * r, 0.006 * r);
        if st.units[i].org <= ORG_BREAK {
            let u = &mut st.units[i];
            u.engaged = None;
            u.path.clear();
            u.retreating = true;
        }
    }

    // Yok edilen birimler
    st.units.retain(|u| u.strength > DESTROYED);
}
