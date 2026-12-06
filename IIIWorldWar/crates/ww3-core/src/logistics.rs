//! İkmal hatları (günlük).
//!
//! Her ülke için ikmal kaynağı, **kendisinin ve müttefiklerinin kontrol ettiği çekirdek toprak**tır
//! (asıl sahibi = kontrol eden). Oradan, yine dost kontrolündeki kara hücreleri boyunca en fazla
//! [`SUPPLY_RANGE`] hücre BFS yapılır. Bu sayede:
//! - Düşman toprağına derin dalan kolların ikmali zayıflar,
//! - Kuşatılan (dost hatla bağlantısı kesilen) birliklerin ikmali sıfıra iner → moral/güç erir,
//! - Müttefik topraklarında (ör. NATO'nun doğu kanadı) konuşlanan birlikler tam ikmal alır.
//!
//! Ülke hesapları birbirinden bağımsızdır → `rayon` ile paralel.

#[cfg(feature = "parallel")]
use rayon::prelude::*;

use crate::combat::Ctx;
use crate::military::{AIR_RANGE_CELLS, UnitKind, reinforce};
use crate::nav::Domain;
use crate::state::{GameState, Resource};

pub const SUPPLY_RANGE: u8 = 14;
const UNREACHABLE: u8 = u8::MAX;

/// Bir ülkenin ikmal mesafe alanı (hücre başına adım; `u8::MAX` = ulaşılamaz).
pub fn supply_field(st: &GameState, ctx: &Ctx, owner: u16) -> Vec<u8> {
    let nav = ctx.nav;
    let mut dist = vec![UNREACHABLE; nav.len()];
    let mut frontier = Vec::new();
    for (c, &ctrl) in st.controller.iter().enumerate() {
        if ctrl == 0 || nav.home[c] != ctrl {
            continue;
        }
        let k = ctrl - 1;
        if (k == owner || ctx.is_friendly_ctrl(st, owner, c as u32))
            && !st.countries[k as usize].capitulated
        {
            dist[c] = 0;
            frontier.push(c as u32);
        }
    }
    let mut d = 0u8;
    while !frontier.is_empty() && d < SUPPLY_RANGE {
        d += 1;
        let mut next = Vec::new();
        for &c in &frontier {
            for (n, _) in nav.neighbors8(c) {
                if dist[n as usize] == UNREACHABLE
                    && nav.is_land(n)
                    && ctx.is_friendly_ctrl(st, owner, n)
                {
                    dist[n as usize] = d;
                    next.push(n);
                }
            }
        }
        frontier = next;
    }
    dist
}

/// Mesafe → ikmal seviyesi (0..1).
#[inline]
pub fn supply_level(d: u8) -> f32 {
    if d == UNREACHABLE {
        0.0
    } else {
        1.0 - d as f32 / (SUPPLY_RANGE as f32 + 2.0)
    }
}

/// Günlük lojistik: ikmal, takviye, moral toparlanması, ikmalsizlik yıpranması, yakıt tüketimi.
/// Oyuncu ülkesinin ikmal alanını (harita "İkmal" modu için 0–255) döndürür.
pub fn daily(st: &mut GameState, ctx: &Ctx, humans: &[u16]) -> Vec<(u16, Vec<u8>)> {
    let nav = ctx.nav;
    let n = st.countries.len();
    // İkmal hesabı gereken ülkeler: birliği olanlar (+ oyuncu)
    let mut need = vec![false; n];
    for u in &st.units {
        need[u.owner as usize] = true;
    }
    for &p in humans {
        need[p as usize] = true;
    }
    let owners: Vec<u16> = (0..n as u16).filter(|&i| need[i as usize]).collect();
    let state: &GameState = st;
    #[cfg(feature = "parallel")]
    let fields: Vec<(u16, Vec<u8>)> = owners
        .par_iter()
        .map(|&o| (o, supply_field(state, ctx, o)))
        .collect();
    #[cfg(not(feature = "parallel"))]
    let fields: Vec<(u16, Vec<u8>)> = owners
        .iter()
        .map(|&o| (o, supply_field(state, ctx, o)))
        .collect();
    let mut by_owner: Vec<Option<&Vec<u8>>> = vec![None; n];
    for (o, f) in &fields {
        by_owner[*o as usize] = Some(f);
    }

    let mut oil = vec![0.0f64; n];
    for i in 0..st.units.len() {
        let u = &st.units[i];
        let Some(field) = by_owner[u.owner as usize] else {
            continue;
        };
        let target = match u.kind.domain() {
            Domain::Land => supply_level(field[u.cell as usize]),
            Domain::Naval => {
                // Kendi limanına 25 hücre içinde mi?
                let ports = &nav.ports[u.owner as usize];
                if ports.iter().any(|&p| nav.distance(p, u.cell) <= 25.0) {
                    1.0
                } else {
                    0.2
                }
            }
            Domain::Air => {
                let ok = nav
                    .cells_within(u.cell, AIR_RANGE_CELLS as u32)
                    .step_by(3)
                    .any(|c| field[c as usize] != UNREACHABLE && field[c as usize] <= 2);
                if ok { 1.0 } else { 0.1 }
            }
        };
        oil[u.owner as usize] += u.stats().oil_per_day * u.strength as f64;
        let u = &mut st.units[i];
        u.supply += (target - u.supply).clamp(-0.25, 0.25);
        if u.engaged.is_none() {
            u.org = (u.org + 0.15 * u.supply.max(0.1)).min(1.0);
        }
        if u.supply < 0.2 {
            u.strength -= 0.012; // ikmalsizlik: yıpranma
        }
    }
    // Takviye (envanter + insan gücü → birim gücü)
    for i in 0..st.units.len() {
        let owner = st.units[i].owner as usize;
        let (units, countries) = (&mut st.units, &mut st.countries);
        reinforce(&mut units[i], &mut countries[owner]);
    }
    for (i, o) in oil.into_iter().enumerate() {
        st.countries[i].stockpile[Resource::Oil as usize] -= o;
    }
    st.units
        .retain(|u| u.strength > 0.05 || u.kind == UnitKind::Fleet && u.strength > 0.0);

    humans
        .iter()
        .filter_map(|&p| {
            by_owner[p as usize].map(|f| {
                let g = f
                    .iter()
                    .map(|&d| {
                        if d == UNREACHABLE {
                            0
                        } else {
                            (supply_level(d) * 255.0).round() as u8
                        }
                    })
                    .collect();
                (p, g)
            })
        })
        .collect()
}

/// İkmali iyi sayılan eşik (0–255 ızgarada; ≈ %78).
pub const RESUPPLY_GOOD: u8 = 200;

/// "İkmale çek" emri için hedef: birimin bulunduğu yerden en yakın, ikmali iyi olan hücre.
/// Kara ve hava birimleri ikmal ızgarasına, donanma en yakın kendi limanına gider.
/// Birim zaten iyi ikmal alıyorsa ya da ulaşılabilir bir yer yoksa `None`.
pub fn resupply_target(
    grid: &[u8],
    nav: &crate::nav::NavGrid,
    owner: u16,
    cell: u32,
    domain: Domain,
    passable: impl Fn(u32) -> bool,
) -> Option<u32> {
    if domain == Domain::Naval {
        let ports = nav.ports.get(owner as usize)?;
        let best = ports
            .iter()
            .copied()
            .min_by(|&a, &b| nav.distance(a, cell).total_cmp(&nav.distance(b, cell)))?;
        return (nav.distance(best, cell) > 3.0).then_some(best);
    }
    if grid.get(cell as usize).copied().unwrap_or(0) >= RESUPPLY_GOOD {
        return None;
    }
    let mut seen = vec![false; nav.len()];
    let mut queue = std::collections::VecDeque::from([cell]);
    seen[cell as usize] = true;
    let mut expanded = 0u32;
    while let Some(c) = queue.pop_front() {
        if grid[c as usize] >= RESUPPLY_GOOD {
            return Some(c);
        }
        expanded += 1;
        if expanded > 60_000 {
            break;
        }
        for (n, _) in nav.neighbors8(c) {
            if !seen[n as usize] && passable(n) {
                seen[n as usize] = true;
                queue.push_back(n);
            }
        }
    }
    None
}
