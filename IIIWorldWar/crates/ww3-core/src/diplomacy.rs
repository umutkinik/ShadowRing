//! Diplomasi: nüfuz puanı, ilişki geliştirme, paktlar (saldırmazlık / ittifak / garanti),
//! savaş gerekçesi ve dış yardım. Yapay zekânın her teklife verdiği yanıt **gerekçeleriyle**
//! hesaplanır (`evaluate`) ve arayüzde aynen gösterilir — oyuncu neden ret yediğini görür.

use serde::{Deserialize, Serialize};

use crate::ai;
use crate::data::GameData;
use crate::state::GameState;
use crate::war::GameEvent;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PactKind {
    NonAggression,
    Alliance,
    /// `a`, `b`'nin bağımsızlığını garanti eder (tek yönlü).
    Guarantee,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Pact {
    pub a: u16,
    pub b: u16,
    pub kind: PactKind,
    pub since: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Justification {
    pub country: u16,
    pub target: u16,
    pub start: u32,
    pub done: u32,
    pub announced: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Diplomacy {
    /// Ülke başına diplomatik nüfuz puanı.
    pub influence: Vec<f32>,
    pub pacts: Vec<Pact>,
    /// (geliştiren, hedef)
    pub improving: Vec<(u16, u16)>,
    pub justifications: Vec<Justification>,
    /// Yapay zekâdan insan oyunculara bekleyen teklifler.
    pub offers: Vec<Offer>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
    pub from: u16,
    pub to: u16,
    pub kind: PactKind,
    pub expires: u32,
}

pub const OFFER_VALID_DAYS: u32 = 30;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiploAction {
    ImproveRelations,
    StopImproving,
    NonAggression,
    CancelNonAggression,
    Alliance,
    LeaveAlliance,
    Guarantee,
    RevokeGuarantee,
    JustifyWar,
    SendAid,
    /// Ekonomik yaptırım: hedefin büyümesini ve gelirini düşürür
    Sanction,
    LiftSanction,
    /// Savaştaki ülkeye envanterden silah gönder
    SendArms,
}

pub const START_INFLUENCE: f32 = 50.0;
pub const MAX_INFLUENCE: f32 = 300.0;
pub const IMPROVE_UPKEEP: f32 = 0.5;
pub const IMPROVE_CAP: i8 = 80;
/// Gerekçe hazır olduktan sonra bu kadar gün geçerli kalır.
pub const JUSTIFICATION_VALID_DAYS: u32 = 180;

impl DiploAction {
    pub const fn cost(self) -> f32 {
        match self {
            DiploAction::NonAggression => 15.0,
            DiploAction::Alliance => 40.0,
            DiploAction::Guarantee => 20.0,
            DiploAction::JustifyWar => 25.0,
            DiploAction::SendAid => 5.0,
            DiploAction::Sanction => 20.0,
            DiploAction::SendArms => 10.0,
            _ => 0.0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reason {
    pub key: String,
    pub value: i32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Evaluation {
    pub score: i32,
    pub reasons: Vec<Reason>,
}

fn rel(st: &GameState, a: u16, b: u16) -> i8 {
    st.relations[a as usize * st.countries.len() + b as usize]
}

fn add_rel(st: &mut GameState, a: u16, b: u16, d: i32) {
    let n = st.countries.len();
    let v = (st.relations[a as usize * n + b as usize] as i32 + d).clamp(-100, 100) as i8;
    st.relations[a as usize * n + b as usize] = v;
    st.relations[b as usize * n + a as usize] = v;
}

fn opposed(st: &GameState, a: u16, b: u16) -> bool {
    st.wars.iter().any(|w| w.opposed(a, b))
}

/// Simetrik paktlar için sıra önemsiz; garanti için `a → b`.
pub fn has_pact(st: &GameState, a: u16, b: u16, kind: PactKind) -> bool {
    st.diplomacy.pacts.iter().any(|p| {
        p.kind == kind
            && ((p.a == a && p.b == b) || (kind != PactKind::Guarantee && p.a == b && p.b == a))
    })
}

fn shared_bloc(data: &GameData, a: u16, b: u16) -> bool {
    data.country_blocs[a as usize]
        .iter()
        .any(|x| data.country_blocs[b as usize].contains(x))
}

/// Savaş gerekçesi üretme süresi (gün): ilişkiler kötüyse daha kısa.
pub fn justify_days(st: &GameState, from: u16, to: u16) -> u32 {
    let r = rel(st, from, to) as i32;
    (45 - ((-r - 30) / 2).clamp(0, 30)) as u32
}

/// Dış yardım tutarı (USD): GSYİH'nin %0,5'i, en az 0,5 milyar.
pub fn aid_amount(st: &GameState, from: u16) -> f64 {
    (st.countries[from as usize].gdp * 0.005).max(5e8)
}

/// Yapay zekânın `from`'un teklifine bakışı. Skor ≥ 0 → kabul.
pub fn evaluate(
    st: &GameState,
    data: &GameData,
    from: u16,
    to: u16,
    action: DiploAction,
) -> Option<Evaluation> {
    let base = match action {
        DiploAction::NonAggression => -10,
        DiploAction::Alliance => -40,
        _ => return None,
    };
    let n = data.len();
    let mut reasons = vec![Reason {
        key: "base".into(),
        value: base,
    }];
    let mut push = |key: &str, value: i32| {
        if value != 0 {
            reasons.push(Reason {
                key: key.into(),
                value,
            });
        }
    };
    let r = rel(st, from, to) as i32;
    push(
        "relations",
        if action == DiploAction::Alliance {
            r * 4 / 5
        } else {
            r / 2
        },
    );
    if shared_bloc(data, from, to) {
        push(
            "sharedBloc",
            if action == DiploAction::Alliance {
                25
            } else {
                20
            },
        );
    }
    // Hedefin müttefiki bizimle savaşta mı / ortak düşman var mı
    let mut common_enemy = false;
    let mut ally_of_enemy = false;
    for c in 0..n as u16 {
        if c == from || c == to {
            continue;
        }
        let we_fight = opposed(st, from, c);
        if we_fight && (opposed(st, to, c) || rel(st, to, c) <= -60) {
            common_enemy = true;
        }
        if we_fight
            && (data.military_allies[to as usize * n + c as usize]
                || has_pact(st, to, c, PactKind::Alliance))
        {
            ally_of_enemy = true;
        }
    }
    if common_enemy {
        push("commonEnemy", 25);
    }
    if ally_of_enemy {
        push("allyOfEnemy", -60);
    }
    let (pf, pt) = (ai::power(st, from), ai::power(st, to).max(1.0));
    if action == DiploAction::NonAggression && pf > pt * 2.0 {
        push("fearsYou", 15);
    }
    if action == DiploAction::Alliance {
        if pf < pt * 0.25 {
            push("tooWeak", -15);
        }
        let in_mil_bloc = |c: u16| {
            data.country_blocs[c as usize]
                .iter()
                .any(|&b| data.blocs[b as usize].kind == crate::data::BlocKind::Military)
        };
        if in_mil_bloc(to) && !data.military_allies[from as usize * n + to as usize] {
            push("otherBloc", -30);
        }
        if st.wars.iter().any(|w| w.involves(from)) && !common_enemy {
            push("yourWars", -20);
        }
    }
    let score = reasons.iter().map(|r| r.value).sum();
    Some(Evaluation { score, reasons })
}

/// Eylem şu an yapılamıyorsa nedeni (i18n anahtarı).
pub fn blocked(
    st: &GameState,
    data: &GameData,
    from: u16,
    to: u16,
    action: DiploAction,
) -> Option<&'static str> {
    use DiploAction as A;
    let n = data.len();
    if from == to || from as usize >= n || to as usize >= n {
        return Some("self");
    }
    if st.countries[to as usize].capitulated || st.countries[from as usize].capitulated {
        return Some("capitulated");
    }
    let war = opposed(st, from, to);
    let nap = has_pact(st, from, to, PactKind::NonAggression);
    let ally = has_pact(st, from, to, PactKind::Alliance);
    let bloc_ally = data.military_allies[from as usize * n + to as usize];
    let guar = has_pact(st, from, to, PactKind::Guarantee);
    let improving = st.diplomacy.improving.contains(&(from, to));
    let why = match action {
        A::ImproveRelations if war => Some("atWar"),
        A::ImproveRelations if improving => Some("already"),
        A::ImproveRelations if rel(st, from, to) >= IMPROVE_CAP => Some("maxRelations"),
        A::StopImproving if !improving => Some("notActive"),
        A::NonAggression if war => Some("atWar"),
        A::NonAggression if nap || ally || bloc_ally => Some("already"),
        A::CancelNonAggression if !nap => Some("notActive"),
        A::Alliance if war => Some("atWar"),
        A::Alliance if ally || bloc_ally => Some("already"),
        A::LeaveAlliance if !ally => Some("notActive"),
        A::Guarantee if war => Some("atWar"),
        A::Guarantee if guar => Some("already"),
        A::RevokeGuarantee if !guar => Some("notActive"),
        A::JustifyWar if war => Some("atWar"),
        A::JustifyWar if nap || ally || bloc_ally => Some("pact"),
        A::JustifyWar
            if st
                .diplomacy
                .justifications
                .iter()
                .any(|j| j.country == from && j.target == to) =>
        {
            Some("already")
        }
        A::Sanction if crate::escalation::has_sanction(st, from, to) => Some("already"),
        A::Sanction if ally || bloc_ally => Some("pact"),
        A::LiftSanction if !crate::escalation::has_sanction(st, from, to) => Some("notActive"),
        A::SendArms if war => Some("atWar"),
        A::SendArms if !st.wars.iter().any(|w| w.involves(to)) => Some("notAtWar"),
        A::SendAid if war => Some("atWar"),
        A::SendAid if st.countries[from as usize].treasury < aid_amount(st, from) => {
            Some("noMoney")
        }
        _ => None,
    };
    why.or_else(|| {
        (st.diplomacy
            .influence
            .get(from as usize)
            .copied()
            .unwrap_or(0.0)
            < action.cost())
        .then_some("noInfluence")
    })
}

/// Eylemi uygular. Kabul/ret olayları `events`'e eklenir. Döner: bir şey değişti mi.
pub fn apply(
    st: &mut GameState,
    data: &GameData,
    from: u16,
    to: u16,
    action: DiploAction,
    events: &mut Vec<GameEvent>,
) -> bool {
    use DiploAction as A;
    if blocked(st, data, from, to, action).is_some() {
        return false;
    }
    if let Some(ev) = evaluate(st, data, from, to, action) {
        if ev.score < 0 {
            // Ret: nüfuzun yarısı yanar.
            st.diplomacy.influence[from as usize] -= action.cost() * 0.5;
            events.push(GameEvent::DiploRejected { from, to, action });
            return true;
        }
    }
    st.diplomacy.influence[from as usize] -= action.cost();
    let tick = st.tick;
    let pact = |st: &mut GameState, kind| {
        st.diplomacy.pacts.push(Pact {
            a: from,
            b: to,
            kind,
            since: tick,
        })
    };
    let unpact = |st: &mut GameState, kind: PactKind| {
        st.diplomacy.pacts.retain(|p| {
            !(p.kind == kind
                && ((p.a == from && p.b == to)
                    || (kind != PactKind::Guarantee && p.a == to && p.b == from)))
        })
    };
    match action {
        A::ImproveRelations => st.diplomacy.improving.push((from, to)),
        A::StopImproving => st.diplomacy.improving.retain(|&p| p != (from, to)),
        A::NonAggression => {
            pact(st, PactKind::NonAggression);
            add_rel(st, from, to, 10);
            events.push(GameEvent::DiploAccepted { from, to, action });
        }
        A::CancelNonAggression => {
            unpact(st, PactKind::NonAggression);
            add_rel(st, from, to, -20);
        }
        A::Alliance => {
            pact(st, PactKind::Alliance);
            unpact(st, PactKind::NonAggression);
            add_rel(st, from, to, 20);
            events.push(GameEvent::DiploAccepted { from, to, action });
        }
        A::LeaveAlliance => {
            unpact(st, PactKind::Alliance);
            add_rel(st, from, to, -30);
        }
        A::Guarantee => {
            pact(st, PactKind::Guarantee);
            add_rel(st, from, to, 15);
            events.push(GameEvent::DiploAccepted { from, to, action });
        }
        A::RevokeGuarantee => {
            unpact(st, PactKind::Guarantee);
            add_rel(st, from, to, -10);
        }
        A::JustifyWar => {
            let days = justify_days(st, from, to);
            st.diplomacy.justifications.push(Justification {
                country: from,
                target: to,
                start: tick,
                done: tick + days * 24,
                announced: false,
            });
            st.diplomacy.improving.retain(|&p| p != (from, to));
            add_rel(st, from, to, -10);
        }
        A::Sanction => {
            crate::escalation::impose_sanction(st, from, to, events);
        }
        A::LiftSanction => {
            crate::escalation::lift_sanction(st, from, to);
        }
        A::SendArms => {
            crate::escalation::send_arms(st, from, to, events);
        }
        A::SendAid => {
            let amount = aid_amount(st, from);
            st.countries[from as usize].treasury -= amount;
            st.countries[to as usize].treasury += amount;
            add_rel(st, from, to, 6);
            events.push(GameEvent::DiploAccepted { from, to, action });
        }
    }
    true
}

/// Geçerli (hazır ve süresi dolmamış) savaş gerekçesi var mı?
pub fn has_casus_belli(st: &GameState, from: u16, to: u16) -> bool {
    st.diplomacy
        .justifications
        .iter()
        .any(|j| j.country == from && j.target == to && st.tick >= j.done)
}

/// Günlük nüfuz geliri.
pub fn influence_income(st: &GameState, c: u16) -> f32 {
    1.0 + (st.countries[c as usize].gdp / 5e12).min(1.0) as f32
}

/// Günlük diplomasi adımı.
pub fn daily(st: &mut GameState, events: &mut Vec<GameEvent>) {
    let n = st.countries.len();
    if st.diplomacy.influence.len() != n {
        st.diplomacy.influence.resize(n, START_INFLUENCE);
    }
    for c in 0..n {
        let inc = influence_income(st, c as u16);
        let v = &mut st.diplomacy.influence[c];
        *v = (*v + inc).min(MAX_INFLUENCE);
    }
    // İlişki geliştirme: günde +1, nüfuz bakım maliyetiyle
    let pairs = std::mem::take(&mut st.diplomacy.improving);
    let mut keep = Vec::with_capacity(pairs.len());
    for (a, b) in pairs {
        if opposed(st, a, b)
            || rel(st, a, b) >= IMPROVE_CAP
            || st.diplomacy.influence[a as usize] < IMPROVE_UPKEEP
        {
            continue;
        }
        st.diplomacy.influence[a as usize] -= IMPROVE_UPKEEP;
        add_rel(st, a, b, 1);
        keep.push((a, b));
    }
    st.diplomacy.improving = keep;
    // Gerekçeler: hazır olunca bildir; süresi dolanı ya da hedefi düşeni sil
    let tick = st.tick;
    for j in &mut st.diplomacy.justifications {
        if !j.announced && tick >= j.done {
            j.announced = true;
            events.push(GameEvent::JustificationReady {
                country: j.country,
                target: j.target,
            });
        }
    }
    let dead: Vec<bool> = st.countries.iter().map(|c| c.capitulated).collect();
    st.diplomacy.justifications.retain(|j| {
        tick < j.done + JUSTIFICATION_VALID_DAYS * 24
            && !dead[j.target as usize]
            && !dead[j.country as usize]
    });
    st.diplomacy
        .pacts
        .retain(|p| !dead[p.a as usize] && !dead[p.b as usize]);
    st.diplomacy
        .offers
        .retain(|o| tick < o.expires && !dead[o.from as usize] && !dead[o.to as usize]);
}

/// Yapay zekâ ülkeleri insan oyunculara pakt / ittifak teklif eder (oyuncu başına tek bekleyen teklif).
pub fn ai_offers(st: &mut GameState, data: &GameData, humans: &[u16], events: &mut Vec<GameEvent>) {
    let n = data.len() as u16;
    for &h in humans {
        if st.countries[h as usize].capitulated || st.diplomacy.offers.iter().any(|o| o.to == h) {
            continue;
        }
        // Günde ~%4: bir aday seç
        if st.next_random() > 0.04 {
            continue;
        }
        let mut best: Option<(i32, u16, PactKind)> = None;
        for c in 0..n {
            if c == h
                || humans.contains(&c)
                || st.countries[c as usize].capitulated
                || opposed(st, h, c)
            {
                continue;
            }
            for (action, kind) in [
                (DiploAction::Alliance, PactKind::Alliance),
                (DiploAction::NonAggression, PactKind::NonAggression),
            ] {
                if blocked_ignoring_cost(st, data, h, c, action) {
                    continue;
                }
                let r = rel(st, h, c) as i32;
                // Saldırmazlık yalnızca gergin-ama-düşman-olmayan ilişkilerde anlamlı
                if kind == PactKind::NonAggression && !(-40..=40).contains(&r) {
                    continue;
                }
                if let Some(ev) = evaluate(st, data, h, c, action) {
                    let bonus = if kind == PactKind::Alliance { 20 } else { 0 };
                    if ev.score >= 10 && best.is_none_or(|b| ev.score + bonus > b.0) {
                        best = Some((ev.score + bonus, c, kind));
                    }
                }
            }
        }
        if let Some((_, c, kind)) = best {
            st.diplomacy.offers.push(Offer {
                from: c,
                to: h,
                kind,
                expires: st.tick + OFFER_VALID_DAYS * 24,
            });
            events.push(GameEvent::OfferReceived {
                from: c,
                to: h,
                kind,
            });
        }
    }
}

/// Bir ülkenin taraf olabileceği en çok pakt (ittifak ağlarının tüm dünyayı sarmasını önler).
const AI_MAX_PACTS: usize = 3;
/// Günlük deneme sayısı (rastgele bir ülke × komşuları / blok ortakları).
const AI_PACT_TRIES: usize = 3;

fn pact_count(st: &GameState, c: u16) -> usize {
    st.diplomacy
        .pacts
        .iter()
        .filter(|p| p.a == c || p.b == c)
        .count()
}

/// Yapay zekâ ülkeleri kendi aralarında diplomasi yapar: ittifak, saldırmazlık paktı, küçük
/// komşuya garanti; ilişkiler bozulunca saldırmazlık paktını bozar. İki taraf da istekli olmalıdır.
pub fn ai_pacts(st: &mut GameState, data: &GameData, humans: &[u16], events: &mut Vec<GameEvent>) {
    let n = data.len();
    if n < 2 {
        return;
    }
    let ai = |st: &GameState, c: u16| !humans.contains(&c) && !st.countries[c as usize].capitulated;
    // Düşmanlaşan taraflar saldırmazlık paktını bozar
    let broken: Vec<(u16, u16)> = st
        .diplomacy
        .pacts
        .iter()
        .filter(|p| {
            p.kind == PactKind::NonAggression
                && ai(st, p.a)
                && ai(st, p.b)
                && rel(st, p.a, p.b) <= -60
        })
        .map(|p| (p.a, p.b))
        .collect();
    for (a, b) in broken {
        st.diplomacy
            .pacts
            .retain(|p| !(p.kind == PactKind::NonAggression && p.a == a && p.b == b));
        events.push(GameEvent::PactBroken {
            a,
            b,
            kind: PactKind::NonAggression,
        });
    }
    for _ in 0..AI_PACT_TRIES {
        let a = (st.next_random() * n as f64) as u16 % n as u16;
        if !ai(st, a) || pact_count(st, a) >= AI_MAX_PACTS {
            continue;
        }
        // Adaylar: kara komşuları + blok ortakları
        let mut cand: Vec<u16> = data
            .nav
            .as_ref()
            .map(|nav| nav.neighbors[a as usize].clone())
            .unwrap_or_default();
        for &b in &data.country_blocs[a as usize] {
            cand.extend(data.blocs[b as usize].members.iter().copied());
        }
        cand.retain(|&b| {
            b != a && ai(st, b) && pact_count(st, b) < AI_MAX_PACTS && !opposed(st, a, b)
        });
        cand.sort_unstable();
        cand.dedup();
        if cand.is_empty() {
            continue;
        }
        let b = cand[(st.next_random() * cand.len() as f64) as usize % cand.len()];
        let neighbors = data
            .nav
            .as_ref()
            .is_some_and(|nav| nav.neighbors[a as usize].contains(&b));
        let r = rel(st, a, b) as i32;
        let willing = |st: &GameState, action, margin: i32| {
            !blocked_ignoring_cost(st, data, a, b, action)
                && evaluate(st, data, a, b, action).is_some_and(|e| e.score >= margin)
                && evaluate(st, data, b, a, action).is_some_and(|e| e.score >= margin)
        };
        let tick = st.tick;
        // Garanti: büyük güç, kendinden güçlü bir hasmı olan dost küçük komşusunu / blok ortağını korur.
        let guarantee = r >= 20
            && !has_pact(st, a, b, PactKind::Guarantee)
            && !has_pact(st, a, b, PactKind::Alliance)
            && !data.military_allies[a as usize * n + b as usize]
            && ai::power(st, a) > ai::power(st, b) * 2.0
            // Garantör ya komşudur ya da uzaktan güç yansıtabilen büyük bir ekonomidir
            && (neighbors || st.countries[a as usize].gdp >= 2e12)
            // Tehdit somut olmalı: korunan ülkenin, ondan güçlü ve hasım bir komşusu
            && (0..n as u16).any(|c| {
                c != a
                    && c != b
                    && rel(st, b, c) <= -40
                    && rel(st, a, c) < 40
                    && ai::power(st, c) > ai::power(st, b)
                    && data.nav.as_ref().is_none_or(|nav| nav.neighbors[b as usize].contains(&c))
            });
        if willing(st, DiploAction::Alliance, 10) {
            st.diplomacy.pacts.retain(|p| {
                !(p.kind == PactKind::NonAggression
                    && ((p.a == a && p.b == b) || (p.a == b && p.b == a)))
            });
            st.diplomacy.pacts.push(Pact {
                a,
                b,
                kind: PactKind::Alliance,
                since: tick,
            });
            add_rel(st, a, b, 10);
            events.push(GameEvent::PactSigned {
                a,
                b,
                kind: PactKind::Alliance,
            });
        } else if guarantee {
            st.diplomacy.pacts.push(Pact {
                a,
                b,
                kind: PactKind::Guarantee,
                since: tick,
            });
            add_rel(st, a, b, 10);
            events.push(GameEvent::PactSigned {
                a,
                b,
                kind: PactKind::Guarantee,
            });
        } else if neighbors && (-45..=30).contains(&r) && willing(st, DiploAction::NonAggression, 0)
        {
            // Gergin ama düşman olmayan komşular birbirini güvenceye alır
            st.diplomacy.pacts.push(Pact {
                a,
                b,
                kind: PactKind::NonAggression,
                since: tick,
            });
            add_rel(st, a, b, 10);
            events.push(GameEvent::PactSigned {
                a,
                b,
                kind: PactKind::NonAggression,
            });
        }
    }
}

fn blocked_ignoring_cost(
    st: &GameState,
    data: &GameData,
    from: u16,
    to: u16,
    action: DiploAction,
) -> bool {
    matches!(blocked(st, data, from, to, action), Some(w) if w != "noInfluence")
}

/// Oyuncunun yapay zekâ teklifine yanıtı.
pub fn answer_offer(
    st: &mut GameState,
    to: u16,
    from: u16,
    accept: bool,
    events: &mut Vec<GameEvent>,
) {
    let Some(i) = st
        .diplomacy
        .offers
        .iter()
        .position(|o| o.to == to && o.from == from)
    else {
        return;
    };
    let o = st.diplomacy.offers.remove(i);
    if !accept {
        add_rel(st, from, to, -5);
        return;
    }
    if opposed(st, from, to) {
        return;
    }
    if o.kind == PactKind::Alliance {
        st.diplomacy.pacts.retain(|p| {
            !(p.kind == PactKind::NonAggression
                && ((p.a == from && p.b == to) || (p.a == to && p.b == from)))
        });
    }
    st.diplomacy.pacts.push(Pact {
        a: to,
        b: from,
        kind: o.kind,
        since: st.tick,
    });
    add_rel(
        st,
        from,
        to,
        if o.kind == PactKind::Alliance { 20 } else { 10 },
    );
    let action = if o.kind == PactKind::Alliance {
        DiploAction::Alliance
    } else {
        DiploAction::NonAggression
    };
    events.push(GameEvent::DiploAccepted {
        from: to,
        to: from,
        action,
    });
}

/// Savaş başladığında: taraflar arasındaki paktlar ve gerekçe düşer.
pub fn on_war(st: &mut GameState, a: u16, b: u16) {
    st.diplomacy
        .pacts
        .retain(|p| !((p.a == a && p.b == b) || (p.a == b && p.b == a)));
    st.diplomacy
        .improving
        .retain(|&(x, y)| !((x == a && y == b) || (x == b && y == a)));
    st.diplomacy
        .justifications
        .retain(|j| !(j.country == a && j.target == b));
}

// ------------------------------------------------------------------ arayüz görünümü

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionView {
    pub action: DiploAction,
    pub cost: f32,
    pub blocked: Option<String>,
    pub eval: Option<Evaluation>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JustView {
    pub target: u16,
    pub progress: f32,
    pub days_left: u32,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PactView {
    pub other: u16,
    pub kind: PactKind,
    /// Garanti için: biz mi veriyoruz
    pub outgoing: bool,
}

/// `player`'ın `target`'a karşı diplomasi ekranı.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiploView {
    pub influence: f32,
    pub influence_per_day: f32,
    pub relation: i8,
    pub at_war: bool,
    pub bloc_ally: bool,
    pub improving: bool,
    pub pacts: Vec<PactView>,
    pub justification: Option<JustView>,
    pub justify_days: u32,
    pub aid_amount: f64,
    pub actions: Vec<ActionView>,
}

fn just_view(st: &GameState, j: &Justification) -> JustView {
    let total = (j.done - j.start).max(1) as f32;
    JustView {
        target: j.target,
        progress: ((st.tick.saturating_sub(j.start)) as f32 / total).min(1.0),
        days_left: j.done.saturating_sub(st.tick).div_ceil(24),
        ready: st.tick >= j.done,
    }
}

fn pacts_of(st: &GameState, c: u16) -> Vec<PactView> {
    st.diplomacy
        .pacts
        .iter()
        .filter(|p| p.a == c || p.b == c)
        .map(|p| PactView {
            other: if p.a == c { p.b } else { p.a },
            kind: p.kind,
            outgoing: p.a == c,
        })
        .collect()
}

pub fn view(st: &GameState, data: &GameData, player: u16, target: u16) -> Option<DiploView> {
    use DiploAction as A;
    let n = data.len();
    if player as usize >= n || target as usize >= n || player == target {
        return None;
    }
    let improving = st.diplomacy.improving.contains(&(player, target));
    let nap = has_pact(st, player, target, PactKind::NonAggression);
    let ally = has_pact(st, player, target, PactKind::Alliance);
    let guar = has_pact(st, player, target, PactKind::Guarantee);
    let list = [
        if improving {
            A::StopImproving
        } else {
            A::ImproveRelations
        },
        A::SendAid,
        if nap {
            A::CancelNonAggression
        } else {
            A::NonAggression
        },
        if ally { A::LeaveAlliance } else { A::Alliance },
        if guar {
            A::RevokeGuarantee
        } else {
            A::Guarantee
        },
        if crate::escalation::has_sanction(st, player, target) {
            A::LiftSanction
        } else {
            A::Sanction
        },
        A::SendArms,
        A::JustifyWar,
    ];
    Some(DiploView {
        influence: st
            .diplomacy
            .influence
            .get(player as usize)
            .copied()
            .unwrap_or(0.0),
        influence_per_day: influence_income(st, player),
        relation: rel(st, player, target),
        at_war: opposed(st, player, target),
        bloc_ally: data.military_allies[player as usize * n + target as usize],
        improving,
        pacts: pacts_of(st, player)
            .into_iter()
            .filter(|p| p.other == target)
            .collect(),
        justification: st
            .diplomacy
            .justifications
            .iter()
            .find(|j| j.country == player && j.target == target)
            .map(|j| just_view(st, j)),
        justify_days: justify_days(st, player, target),
        aid_amount: aid_amount(st, player),
        actions: list
            .into_iter()
            .map(|action| ActionView {
                action,
                cost: action.cost(),
                blocked: blocked(st, data, player, target, action).map(str::to_owned),
                eval: evaluate(st, data, player, target, action),
            })
            .collect(),
    })
}

/// Oyuncunun kendi diplomasi özeti (kendi ülke paneli + uyarılar).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiploOverview {
    pub influence: f32,
    pub influence_per_day: f32,
    pub pacts: Vec<PactView>,
    pub improving: Vec<u16>,
    pub justifications: Vec<JustView>,
    pub offers: Vec<OfferView>,
    /// Bize karşı savaş gerekçesi üreten ülkeler
    pub threats: Vec<JustView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OfferView {
    pub from: u16,
    pub kind: PactKind,
    pub days_left: u32,
}

pub fn overview(st: &GameState, player: u16) -> Option<DiploOverview> {
    if player as usize >= st.countries.len() {
        return None;
    }
    Some(DiploOverview {
        influence: st
            .diplomacy
            .influence
            .get(player as usize)
            .copied()
            .unwrap_or(0.0),
        influence_per_day: influence_income(st, player),
        pacts: pacts_of(st, player),
        improving: st
            .diplomacy
            .improving
            .iter()
            .filter(|p| p.0 == player)
            .map(|p| p.1)
            .collect(),
        justifications: st
            .diplomacy
            .justifications
            .iter()
            .filter(|j| j.country == player)
            .map(|j| just_view(st, j))
            .collect(),
        offers: st
            .diplomacy
            .offers
            .iter()
            .filter(|o| o.to == player)
            .map(|o| OfferView {
                from: o.from,
                kind: o.kind,
                days_left: o.expires.saturating_sub(st.tick).div_ceil(24),
            })
            .collect(),
        threats: st
            .diplomacy
            .justifications
            .iter()
            .filter(|j| j.target == player)
            .map(|j| JustView {
                target: j.country,
                ..just_view(st, j)
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;
    use crate::sim::{Command, Simulation};
    use std::sync::Arc;

    #[test]
    fn pacts_justification_and_training_flow() {
        let mut s = Simulation::new_game(Arc::new(sample()));
        s.queue(Command::SetPlayer { country: 0 });
        s.step();
        // AAA–BBB düşman (−90): saldırmazlık reddedilir, gerekçe 15 günde hazır olur.
        let v = s.diplomacy(0, 1).unwrap();
        let nap = v
            .actions
            .iter()
            .find(|a| a.action == DiploAction::NonAggression)
            .unwrap();
        assert!(nap.eval.as_ref().unwrap().score < 0);
        assert_eq!(v.justify_days, 15);
        s.queue(Command::Diplo {
            country: 0,
            target: 1,
            action: DiploAction::NonAggression,
        });
        s.queue(Command::Diplo {
            country: 0,
            target: 1,
            action: DiploAction::JustifyWar,
        });
        s.step();
        assert!(
            s.take_events()
                .iter()
                .any(|e| matches!(e, GameEvent::DiploRejected { .. }))
        );
        assert!(!has_casus_belli(&s.state, 0, 1));
        let stab = s.state.countries[0].stability;
        for _ in 0..24 * 16 {
            s.step();
        }
        assert!(has_casus_belli(&s.state, 0, 1));
        assert!(s.take_events().iter().any(|e| matches!(
            e,
            GameEvent::JustificationReady {
                country: 0,
                target: 1
            }
        )));
        // Gerekçeli savaş: istikrar cezası yok (günlük sapma dışında)
        s.queue(Command::DeclareWar {
            country: 0,
            target: 1,
        });
        s.step();
        assert!(s.at_war(0, 1));
        assert!(s.state.countries[0].stability > stab - 0.05);
        assert!(s.state.diplomacy.justifications.is_empty());
        // Nüfuz birikir, harcanır
        assert!(s.state.diplomacy.influence[0] > 0.0);
    }
}
