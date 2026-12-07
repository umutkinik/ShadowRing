//! Savaş durumu: ilan, ittifak dayanışması (NATO 5. madde benzeri), ateşkes, teslimiyet.

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::diplomacy::{self, PactKind, has_pact};
use crate::nav::NavGrid;
use crate::state::{GameState, War};

/// Arayüze bildirilen olaylar (simülasyon içinde birikir, sürücü tarafından boşaltılır).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GameEvent {
    WarDeclared {
        attacker: u16,
        defender: u16,
        joined: Vec<u16>,
    },
    PeaceSigned {
        a: u16,
        b: u16,
    },
    PeaceRejected {
        from: u16,
        to: u16,
    },
    /// İnsan oyuncuya ateşkes teklifi (kabul = karşı teklif).
    PeaceOffered {
        from: u16,
        to: u16,
    },
    DiploAccepted {
        from: u16,
        to: u16,
        action: crate::diplomacy::DiploAction,
    },
    DiploRejected {
        from: u16,
        to: u16,
        action: crate::diplomacy::DiploAction,
    },
    JustificationReady {
        country: u16,
        target: u16,
    },
    /// Yapay zekâ `to`'ya karşı savaş hazırlığına başladı.
    WarThreat {
        from: u16,
        to: u16,
    },
    OfferReceived {
        from: u16,
        to: u16,
        kind: PactKind,
    },
    ObjectiveCompleted {
        country: u16,
        kind: String,
    },
    PeaceConference {
        loser: u16,
        victor: u16,
    },
    /// Gerilim düzeyi yükseldi (1 gergin · 2 kriz · 3 dünya savaşı)
    TensionLevel {
        level: u8,
    },
    /// Oyuncuya karar gerektiren olay
    Decision {
        country: u16,
        kind: crate::events::EventKind,
    },
    ResearchDone {
        country: u16,
        branch: u8,
        level: u8,
    },
    AirRaid {
        by: u16,
        target: u16,
        cell: u32,
        factories: f32,
    },
    Blockade {
        country: u16,
        share: f32,
    },
    /// Çıkarma başladı (deniz nakli)
    AmphibiousLaunched {
        country: u16,
        cell: u32,
        days: u32,
        units: u32,
    },
    Landing {
        country: u16,
        cell: u32,
    },
    LandingFailed {
        country: u16,
        cell: u32,
    },
    /// Emir uygulanamadı (neden: i18n anahtarı)
    OrderFailed {
        country: u16,
        reason: String,
    },
    /// Oyuncunun çağırdığı ateş desteği hedefi vurdu
    FireSupport {
        country: u16,
        cell: u32,
        air: bool,
    },
    NuclearStrike {
        by: u16,
        target: u16,
        cell: u32,
        intercepted: bool,
    },
    SanctionImposed {
        from: u16,
        to: u16,
    },
    ArmsSent {
        from: u16,
        to: u16,
    },
    /// `country`, `with`'in yanında `against`'e karşı savaşa girdi
    Intervention {
        country: u16,
        with: u16,
        against: u16,
    },
    PeaceSettled {
        victor: u16,
        loser: u16,
        terms: crate::peace::Terms,
    },
    Victory {
        country: u16,
    },
    /// Yapay zekâ ülkeleri arasında pakt (garanti: `a`, `b`'yi garanti eder).
    PactSigned {
        a: u16,
        b: u16,
        kind: PactKind,
    },
    PactBroken {
        a: u16,
        b: u16,
        kind: PactKind,
    },
    UnitTrained {
        country: u16,
        kind: crate::military::UnitKind,
    },
    Capitulated {
        country: u16,
    },
    /// `by`, `country`'nin başkentini ele geçirdi.
    CapitalCaptured {
        by: u16,
        country: u16,
    },
    /// Büyük bir şehir (zafer puanı ≥ 2) el değiştirdi. `city`: şehrin ızgara hücresi.
    CityCaptured {
        by: u16,
        country: u16,
        city: u32,
    },
}

/// Bir savaşın oyuncu açısından özeti (savaş paneli için).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WarFront {
    pub enemy: u16,
    /// Düşman topraklarının bizim tarafımızca (biz + müttefikler) tutulan oranı (0..1)
    pub we_hold: f32,
    /// Bizim topraklarımızın bu düşman tarafından tutulan oranı (0..1)
    pub they_hold: f32,
    pub enemy_casualties: f64,
    pub enemy_units: u32,
    pub enemy_capitulated: bool,
    /// Düşmanın şehir zafer puanı: elimizdeki / toplam
    pub cities_held: u32,
    pub cities_total: u32,
}

/// `player`'ın savaşta olduğu her ülke için cephe özeti.
pub fn war_summary(
    st: &GameState,
    data: &GameData,
    nav: &NavGrid,
    at_war: &[bool],
    player: u16,
) -> Vec<WarFront> {
    let n = data.len();
    let enemies: Vec<u16> = (0..n as u16)
        .filter(|&e| at_war[player as usize * n + e as usize])
        .collect();
    if enemies.is_empty() {
        return Vec::new();
    }
    let my_cells = &nav.country_cells[player as usize];
    enemies
        .into_iter()
        .map(|e| {
            let cells = &nav.country_cells[e as usize];
            let ours = cells
                .iter()
                .filter(|&&c| {
                    let k = st.controller[c as usize];
                    k != 0 && k != e + 1 && at_war[(k as usize - 1) * n + e as usize]
                })
                .count();
            let theirs = my_cells
                .iter()
                .filter(|&&c| st.controller[c as usize] == e + 1)
                .count();
            WarFront {
                enemy: e,
                we_hold: ours as f32 / cells.len().max(1) as f32,
                they_hold: theirs as f32 / my_cells.len().max(1) as f32,
                enemy_casualties: st.countries[e as usize].casualties,
                enemy_units: st.units.iter().filter(|u| u.owner == e).count() as u32,
                enemy_capitulated: st.countries[e as usize].capitulated,
                cities_held: data
                    .cities
                    .iter()
                    .filter(|c| c.country == e && st.controller[c.cell as usize] != e + 1)
                    .map(|c| c.vp as u32)
                    .sum(),
                cities_total: data.country_vp[e as usize],
            }
        })
        .collect()
}

/// `n*n` savaş matrisi (türetilmiş; kayda yazılmaz, savaşlar değişince yeniden kurulur).
pub fn war_matrix(wars: &[War], n: usize) -> Vec<bool> {
    let mut m = vec![false; n * n];
    for w in wars {
        for &a in &w.attackers {
            for &d in &w.defenders {
                m[a as usize * n + d as usize] = true;
                m[d as usize * n + a as usize] = true;
            }
        }
    }
    m
}

/// Müttefik mi: aynı askeri blok ya da çok yakın ilişki (≥ 80). Askeri geçiş hakkı verir.
pub fn allied(data: &GameData, st: &GameState, a: u16, b: u16) -> bool {
    let n = data.len();
    a == b
        || data.military_allies[a as usize * n + b as usize]
        || st.relations[a as usize * n + b as usize] >= 80
        || has_pact(st, a, b, PactKind::Alliance)
}

fn set_rel(st: &mut GameState, n: usize, a: u16, b: u16, v: i8) {
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

/// Savaş ilan et. Hedefin askeri müttefikleri savunmaya katılır (saldırganla müttefik olanlar hariç).
/// Zaten savaştalarsa ya da biri teslim olmuşsa `None`.
pub fn declare_war(
    st: &mut GameState,
    data: &GameData,
    attacker: u16,
    target: u16,
) -> Option<GameEvent> {
    let n = data.len();
    if attacker == target
        || attacker as usize >= n
        || target as usize >= n
        || st.countries[attacker as usize].capitulated
        || st.countries[target as usize].capitulated
        || st.wars.iter().any(|w| w.opposed(attacker, target))
        || allied(data, st, attacker, target)
            && data.military_allies[attacker as usize * n + target as usize]
        || has_pact(st, attacker, target, PactKind::NonAggression)
        || has_pact(st, attacker, target, PactKind::Alliance)
    {
        return None;
    }
    let mut defenders = vec![target];
    for c in 0..n as u16 {
        if c != target
            && c != attacker
            && !st.countries[c as usize].capitulated
            && (data.military_allies[target as usize * n + c as usize]
                || has_pact(st, target, c, PactKind::Alliance)
                || has_pact(st, c, target, PactKind::Guarantee))
            && !allied(data, st, attacker, c)
        {
            defenders.push(c);
        }
    }
    for &d in &defenders {
        set_rel(st, n, attacker, d, -100);
        diplomacy::on_war(st, attacker, d);
    }
    // Saldırganlık diğer ülkelerin gözünde itibarı düşürür.
    for c in 0..n as u16 {
        if c != attacker && !defenders.contains(&c) {
            let i = attacker as usize * n + c as usize;
            let v = (st.relations[i] as i32 - if allied(data, st, target, c) { 15 } else { 4 })
                .clamp(-100, 100) as i8;
            set_rel(st, n, attacker, c, v);
        }
    }
    st.tension = (st.tension + crate::escalation::war_impact(st, attacker, &defenders))
        .min(crate::escalation::MAX_TENSION);
    let joined = defenders[1..].to_vec();
    st.wars.push(War {
        id: st.next_war_id,
        attackers: vec![attacker],
        defenders,
        start_tick: st.tick,
    });
    st.next_war_id += 1;
    Some(GameEvent::WarDeclared {
        attacker,
        defender: target,
        joined,
    })
}

/// `a` ile `b` arasında barış. İkisi de savaşın liderleriyse savaş tamamen biter; değilse yan
/// katılımcı savaştan çekilir. Kontrol, statüko ante bellum'a döner (teslim olanlar hariç).
pub fn make_peace(st: &mut GameState, nav: Option<&NavGrid>, a: u16, b: u16) -> bool {
    let Some(wi) = st.wars.iter().position(|w| w.opposed(a, b)) else {
        return false;
    };
    let w = &mut st.wars[wi];
    let leaders = [w.attackers[0], w.defenders[0]];
    if leaders.contains(&a) && leaders.contains(&b) {
        st.wars.remove(wi);
    } else {
        let leaver = if leaders.contains(&a) { b } else { a };
        w.attackers.retain(|&c| c != leaver);
        w.defenders.retain(|&c| c != leaver);
        if w.attackers.is_empty() || w.defenders.is_empty() {
            st.wars.remove(wi);
        }
    }
    restore_control(st, nav);
    true
}

/// Artık savaşta olmayan işgalleri geri ver (teslim olmuş ülkelerin toprakları işgalde kalır).
pub fn restore_control(st: &mut GameState, nav: Option<&NavGrid>) {
    let Some(nav) = nav else { return };
    let n = st.countries.len();
    let m = war_matrix(&st.wars, n);
    let mut changed = false;
    for (c, ctrl) in st.controller.iter_mut().enumerate() {
        let home = nav.home[c];
        if *ctrl == home || home == 0 || *ctrl == 0 {
            continue;
        }
        let (h, o) = (home as usize - 1, *ctrl as usize - 1);
        if !m[h * n + o] && !st.countries[h].capitulated {
            *ctrl = home;
            changed = true;
        }
    }
    if changed {
        st.control_rev = st.control_rev.wrapping_add(1);
    }
}

/// Toprağının ≥ %75'i işgal altındaki ülke teslim olur: savaşlardan çekilir, birlikleri dağılır.
pub fn check_capitulation(
    st: &mut GameState,
    data: &GameData,
    nav: &NavGrid,
    events: &mut Vec<GameEvent>,
) {
    let n = st.countries.len();
    let mut occupied = vec![0u32; n];
    for (c, &home) in nav.home.iter().enumerate() {
        if home > 0 && st.controller[c] != home {
            occupied[home as usize - 1] += 1;
        }
    }
    let mut lost_vp = vec![0u32; n];
    for c in &data.cities {
        if st.controller[c.cell as usize] != c.country + 1 {
            lost_vp[c.country as usize] += c.vp as u32;
        }
    }
    #[allow(clippy::needless_range_loop)] // aynı indeksle birden çok dizi
    for i in 0..n {
        let total = nav.country_cells[i].len() as u32;
        let c = &st.countries[i];
        if c.capitulated || total < 4 || !st.wars.iter().any(|w| w.involves(i as u16)) {
            continue;
        }
        // Teslimiyet: toprağın %75'i YA DA şehir zafer puanının %70'i (ve toprağın en az %40'ı) düşünce.
        let vp_total = data.country_vp.get(i).copied().unwrap_or(0);
        let cities_fallen =
            vp_total > 0 && lost_vp[i] * 10 >= vp_total * 7 && occupied[i] * 5 >= total * 2;
        if occupied[i] * 4 >= total * 3 || cities_fallen {
            st.countries[i].capitulated = true;
            let me = i as u16;
            st.units.retain(|u| u.owner != me);
            for w in &mut st.wars {
                w.attackers.retain(|&x| x != me);
                w.defenders.retain(|&x| x != me);
            }
            st.wars
                .retain(|w| !w.attackers.is_empty() && !w.defenders.is_empty());
            events.push(GameEvent::Capitulated { country: me });
            crate::peace::open(st, nav, me, events);
        }
    }
}

/// Savaşan ülkelerin günlük savaş yorgunluğu (süre + kayıplar).
pub fn daily_weariness(st: &mut GameState) {
    let n = st.countries.len();
    let mut at_war = vec![false; n];
    for w in &st.wars {
        for &c in w.attackers.iter().chain(&w.defenders) {
            at_war[c as usize] = true;
        }
    }
    for (i, c) in st.countries.iter_mut().enumerate() {
        if at_war[i] {
            let casualty_share = c.casualties / c.population.max(1.0);
            c.war_weariness = (c.war_weariness + 0.0015 + casualty_share * 0.002).min(1.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;
    use crate::sim::Simulation;
    use std::sync::Arc;

    #[test]
    fn allies_join_defense_and_peace_restores() {
        let sim = Simulation::new_game(Arc::new(sample()));
        let mut st = sim.state.clone();
        let d = &sim.data;
        // BBB (EAST) → AAA (WEST): CCC, AAA'nın askeri müttefiki → savunmaya katılır.
        let ev = declare_war(&mut st, d, 1, 0).unwrap();
        assert_eq!(
            ev,
            GameEvent::WarDeclared {
                attacker: 1,
                defender: 0,
                joined: vec![2]
            }
        );
        let m = war_matrix(&st.wars, 3);
        assert!(m[3 + 2] && m[3]); // BBB–CCC ve BBB–AAA
        assert!(declare_war(&mut st, d, 1, 0).is_none()); // tekrar ilan edilemez
        // CCC ayrı barış imzalar → savaş AAA–BBB arasında sürer.
        assert!(make_peace(&mut st, None, 1, 2));
        assert_eq!(st.wars[0].defenders, vec![0]);
        assert!(make_peace(&mut st, None, 0, 1));
        assert!(st.wars.is_empty());
    }

    #[test]
    fn cannot_attack_bloc_ally() {
        let sim = Simulation::new_game(Arc::new(sample()));
        let mut st = sim.state.clone();
        assert!(declare_war(&mut st, &sim.data, 0, 2).is_none()); // AAA ve CCC aynı askeri blokta
    }
}
