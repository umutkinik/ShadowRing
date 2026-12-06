//! Kararlı olaylar: ülkenin durumuna göre tetiklenen, iki seçenekli krizler ve fırsatlar.
//!
//! İnsan oyuncuya karar ekranı açılır (20 gün içinde seçmezse ilk seçenek uygulanır); yapay zekâ
//! ülkeleri aynı olayları yaşar ve hemen bir seçenek uygular. Ülke başına olaylar arasında en az
//! 60 gün bulunur.

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::state::{GameState, Mobilization, Resource};
use crate::war::GameEvent;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EventKind {
    /// Petrol pahalı ve ülke ithalatçı
    EnergyCrisis,
    /// İstikrar çok düşük
    CoupAttempt,
    /// Savaş yorgunluğu + düşük istikrar
    Protests,
    /// Savaşta ve hazine boşalıyor
    WarBonds,
    /// Komşuda savaş var
    RefugeeWave,
    /// Savaşta: silah tüccarı
    ArmsDealer,
    /// Uzun süren topyekûn seferberlik
    GeneralStrike,
    /// Araştırma sürerken atılım
    Breakthrough,
    /// Rastgele: doğal afet
    Disaster,
    /// Rastgele: casusluk skandalı (`other` ile)
    SpyScandal,
}

pub const ALL: [EventKind; 10] = [
    EventKind::EnergyCrisis,
    EventKind::CoupAttempt,
    EventKind::Protests,
    EventKind::WarBonds,
    EventKind::RefugeeWave,
    EventKind::ArmsDealer,
    EventKind::GeneralStrike,
    EventKind::Breakthrough,
    EventKind::Disaster,
    EventKind::SpyScandal,
];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingEvent {
    pub country: u16,
    pub kind: EventKind,
    /// İlgili diğer ülke (mülteci dalgası, casusluk)
    pub other: Option<u16>,
    pub expires: u32,
}

pub const DECISION_DAYS: u32 = 20;
pub const COOLDOWN_DAYS: u32 = 60;

fn rel_add(st: &mut GameState, a: u16, b: u16, d: i32) {
    let n = st.countries.len();
    let v = (st.relations[a as usize * n + b as usize] as i32 + d).clamp(-100, 100) as i8;
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

/// Olayın bugün tetiklenme olasılığı (koşul sağlanmıyorsa 0) ve ilgili ülke.
fn chance(
    st: &GameState,
    data: &GameData,
    at_war: &[bool],
    c: u16,
    kind: EventKind,
) -> (f64, Option<u16>) {
    let n = data.len();
    let k = &st.countries[c as usize];
    let warring = at_war[c as usize * n..(c as usize + 1) * n]
        .iter()
        .any(|&b| b);
    let oil = Resource::Oil as usize;
    let neighbors = || {
        data.nav
            .as_ref()
            .map(|nav| nav.neighbors[c as usize].as_slice())
            .unwrap_or(&[])
    };
    match kind {
        EventKind::EnergyCrisis => {
            let pricey = st.market.price[oil] > Resource::Oil.base_price() * 1.35;
            let importer = k.production[oil] < k.consumption[oil] * 0.7;
            ((pricey && importer) as u8 as f64 / 45.0, None)
        }
        EventKind::CoupAttempt => ((k.stability < 0.33) as u8 as f64 / 40.0, None),
        EventKind::Protests => (
            (k.stability < 0.5 && k.war_weariness > 0.25) as u8 as f64 / 40.0,
            None,
        ),
        EventKind::WarBonds => (
            (warring && k.treasury < k.gdp * 0.005) as u8 as f64 / 30.0,
            None,
        ),
        EventKind::RefugeeWave => {
            let src = neighbors().iter().copied().find(|&b| {
                !at_war[c as usize * n + b as usize]
                    && at_war[b as usize * n..(b as usize + 1) * n]
                        .iter()
                        .any(|&x| x)
                    && !st.countries[b as usize].capitulated
            });
            (src.is_some() as u8 as f64 / 60.0, src)
        }
        EventKind::ArmsDealer => (
            (warring && k.treasury > k.gdp * 0.01) as u8 as f64 / 70.0,
            None,
        ),
        EventKind::GeneralStrike => (
            (k.mobilization == Mobilization::Total && k.war_weariness > 0.2) as u8 as f64 / 50.0,
            None,
        ),
        EventKind::Breakthrough => (k.research.is_some() as u8 as f64 / 220.0, None),
        EventKind::Disaster => (1.0 / 900.0, None),
        EventKind::SpyScandal => {
            let spy = neighbors().iter().copied().find(|&b| {
                st.relations[c as usize * n + b as usize] <= -20
                    && !at_war[c as usize * n + b as usize]
                    && !st.countries[b as usize].capitulated
            });
            (spy.is_some() as u8 as f64 / 300.0, spy)
        }
    }
}

/// Seçeneğin etkisini uygula (0 ya da 1).
pub fn apply(st: &mut GameState, ev: &PendingEvent, option: u8) {
    let i = ev.country as usize;
    let first = option == 0;
    let gdp = st.countries[i].gdp;
    let c = &mut st.countries[i];
    let stab = |c: &mut crate::state::CountryState, d: f64| {
        c.stability = (c.stability + d).clamp(0.0, 1.0)
    };
    match ev.kind {
        EventKind::EnergyCrisis => {
            if first {
                // Sübvansiyon
                c.treasury -= gdp * 0.008;
                stab(c, 0.03);
            } else {
                // Karne
                stab(c, -0.05);
            }
        }
        EventKind::CoupAttempt => {
            if first {
                // Bastır
                stab(c, 0.12);
                c.manpower *= 0.95;
                c.war_weariness = (c.war_weariness + 0.05).min(1.0);
            } else {
                // Uzlaş
                stab(c, 0.07);
                c.tax_rate = (c.tax_rate - 0.02).max(crate::sim::TAX_RANGE.0);
                if let Some(v) = st.diplomacy.influence.get_mut(i) {
                    *v = (*v - 20.0).max(0.0);
                }
            }
        }
        EventKind::Protests => {
            if first {
                // Taviz
                c.military_budget = (c.military_budget - 0.005).max(0.0);
                stab(c, 0.08);
            } else {
                stab(c, -0.04);
                c.war_weariness = (c.war_weariness + 0.05).min(1.0);
            }
        }
        EventKind::WarBonds => {
            if first {
                c.treasury += gdp * 0.03;
                c.debt += gdp * 0.035;
            }
        }
        EventKind::RefugeeWave => {
            if first {
                c.population *= 1.003;
                stab(c, -0.03);
                if let Some(o) = ev.other {
                    rel_add(st, ev.country, o, 10);
                }
            } else {
                stab(c, 0.01);
                if let Some(o) = ev.other {
                    rel_add(st, ev.country, o, -10);
                }
            }
        }
        EventKind::ArmsDealer => {
            if first {
                c.treasury -= gdp * 0.005;
                c.equipment.tanks += 40.0 + c.equipment.tanks * 0.04;
                c.equipment.afv += 120.0 + c.equipment.afv * 0.04;
                c.equipment.artillery += 60.0 + c.equipment.artillery * 0.04;
            }
        }
        EventKind::GeneralStrike => {
            if first {
                c.mobilization = Mobilization::Partial;
                stab(c, 0.06);
            } else {
                stab(c, -0.06);
                c.war_weariness = (c.war_weariness + 0.05).min(1.0);
            }
        }
        EventKind::Breakthrough => {
            if first {
                if let Some((b, p)) = c.research {
                    let need = crate::research::days_needed(c, b as usize).unwrap_or(0.0);
                    c.research = Some((b, p + need * 0.3));
                }
            } else {
                c.treasury += gdp * 0.003;
            }
        }
        EventKind::Disaster => {
            if first {
                c.treasury -= gdp * 0.004;
                stab(c, 0.02);
            } else {
                stab(c, -0.04);
                c.gdp *= 0.997;
            }
        }
        EventKind::SpyScandal => {
            if first {
                // Sınır dışı et
                stab(c, 0.02);
                if let Some(o) = ev.other {
                    rel_add(st, ev.country, o, -15);
                }
            } else if let Some(v) = st.diplomacy.influence.get_mut(i) {
                // Örtbas et, koz olarak sakla
                *v += 10.0;
            }
        }
    }
}

/// Oyuncunun kararı.
pub fn choose(st: &mut GameState, country: u16, option: u8) -> bool {
    let Some(i) = st.pending_events.iter().position(|e| e.country == country) else {
        return false;
    };
    let ev = st.pending_events.remove(i);
    apply(st, &ev, option.min(1));
    true
}

/// Günlük: süresi dolan kararlar, yeni olay tetikleme.
pub fn daily(
    st: &mut GameState,
    data: &GameData,
    at_war: &[bool],
    humans: &[u16],
    events: &mut Vec<GameEvent>,
) {
    let tick = st.tick;
    // Süresi dolanlar: ilk seçenek
    while let Some(i) = st.pending_events.iter().position(|e| tick >= e.expires) {
        let ev = st.pending_events.remove(i);
        apply(st, &ev, 0);
    }
    let n = data.len();
    if st.event_cooldown.len() != n {
        st.event_cooldown.resize(n, 30 * 24); // oyunun ilk ayı sakin
    }
    for c in 0..n as u16 {
        let i = c as usize;
        if st.countries[i].capitulated
            || tick < st.event_cooldown[i]
            || st.pending_events.iter().any(|e| e.country == c)
        {
            continue;
        }
        let human = humans.contains(&c);
        // Yapay zekâ ülkelerinde yük dağıtımı: her ülke haftada bir bakar
        if !human && (tick / 24 + c as u32) % 7 != 0 {
            continue;
        }
        let scale = if human { 1.0 } else { 7.0 };
        for kind in ALL {
            let (p, other) = chance(st, data, at_war, c, kind);
            if p <= 0.0 || st.next_random() >= p * scale {
                continue;
            }
            st.event_cooldown[i] = tick + COOLDOWN_DAYS * 24;
            let ev = PendingEvent {
                country: c,
                kind,
                other,
                expires: tick + DECISION_DAYS * 24,
            };
            if human {
                st.pending_events.push(ev);
                events.push(GameEvent::Decision { country: c, kind });
            } else {
                let option = (st.next_random() < 0.4) as u8;
                apply(st, &ev, option);
            }
            break;
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventView {
    pub kind: EventKind,
    pub other: Option<u16>,
    pub days_left: u32,
}

pub fn view(st: &GameState, country: u16) -> Option<EventView> {
    st.pending_events
        .iter()
        .find(|e| e.country == country)
        .map(|e| EventView {
            kind: e.kind,
            other: e.other,
            days_left: e.expires.saturating_sub(st.tick).div_ceil(24),
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;
    use crate::sim::{Command, Simulation};
    use std::sync::Arc;

    #[test]
    fn decision_applies_chosen_option_and_expires_to_default() {
        let mut s = Simulation::new_game(Arc::new(sample()));
        s.queue(Command::SetPlayer { country: 0 });
        s.step();
        let ev = |expires| PendingEvent {
            country: 0,
            kind: EventKind::WarBonds,
            other: None,
            expires,
        };
        // Seçenek 1 (reddet): hiçbir şey değişmez
        s.state.pending_events.push(ev(u32::MAX));
        assert_eq!(
            s.detail(0).unwrap().pending_event.unwrap().kind,
            EventKind::WarBonds
        );
        let (t0, d0) = (s.state.countries[0].treasury, s.state.countries[0].debt);
        s.queue(Command::ChooseEvent {
            country: 0,
            option: 1,
        });
        s.step();
        assert!(s.state.pending_events.is_empty());
        assert_eq!(s.state.countries[0].debt, d0);
        // Süresi dolan karar: ilk seçenek (tahvil) uygulanır
        s.state.pending_events.push(ev(s.state.tick));
        for _ in 0..24 {
            s.step();
        }
        assert!(s.state.pending_events.is_empty());
        assert!(s.state.countries[0].debt > d0 && s.state.countries[0].treasury > t0);
        // Başka ülkenin kararına karışılamaz
        s.state.pending_events.push(PendingEvent {
            country: 1,
            kind: EventKind::Disaster,
            other: None,
            expires: u32::MAX,
        });
        s.queue(Command::ChooseEvent {
            country: 0,
            option: 0,
        });
        s.step();
        assert_eq!(s.state.pending_events.len(), 1);
    }
}
