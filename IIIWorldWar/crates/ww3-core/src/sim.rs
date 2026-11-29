//! Sabit adımlı simülasyon. 1 tick = 1 oyun saati; ekonomi günde bir (24 tick'te bir) güncellenir.
//!
//! Gerçek zamana bağlama (hız, duraklatma) **sürücünün** işidir: Tauri'de bir arka plan
//! iş parçacığı, tarayıcıda WASM döngüsü, çevrimiçi modda yetkili sunucu (Faz 4). Hepsi aynı
//! `step()` fonksiyonunu çağırır → deterministik ve her ortamda birebir aynı sonuç.
//!
//! Oyuncu eylemleri [`Command`] olarak kuyruğa alınır ve bir sonraki tick'in başında uygulanır
//! (çok oyunculu modda sunucu aynı kuyruğu tüm istemcilerin komutlarıyla doldurur).

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::data::GameData;
use crate::economy::{self, Trade};
use crate::state::*;

#[cfg(feature = "parallel")]
use rayon::prelude::*;

/// Simülasyon hızları (gerçek saniye başına tick).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Speed {
    #[default]
    X1,
    X2,
    X4,
}

impl Speed {
    pub const fn ticks_per_second(self) -> f64 {
        match self {
            Speed::X1 => 6.0, // 1 oyun günü = 4 sn
            Speed::X2 => 12.0,
            Speed::X4 => 24.0,
        }
    }
    pub const fn code(self) -> u8 {
        match self {
            Speed::X1 => 1,
            Speed::X2 => 2,
            Speed::X4 => 4,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    SetPlayer { country: u16 },
    ClearPlayer,
    SetTaxRate { country: u16, rate: f64 },
    SetMilitaryBudget { country: u16, pct: f64 },
    BuildFactory { country: u16, kind: FactoryKind },
    CancelConstruction { country: u16, index: u32 },
}

pub const MAX_CONSTRUCTION: usize = 6;
pub const TAX_RANGE: (f64, f64) = (0.05, 0.60);
pub const MIL_RANGE: (f64, f64) = (0.0, 0.25);

pub struct Simulation {
    pub data: Arc<GameData>,
    pub state: GameState,
    queue: Vec<Command>,
    /// Her günlük güncellemede veya komut uygulamasında artar (anlık görüntü önbelleği için).
    revision: u32,
}

impl Simulation {
    /// Verilerden yeni oyun (1 Ocak 2027).
    pub fn new_game(data: Arc<GameData>) -> Self {
        let mut countries: Vec<CountryState> =
            data.meta.iter().zip(&data.inputs).map(|(m, i)| economy::derive_country(m, i)).collect();
        economy::calibrate(&mut countries);
        let state = GameState {
            tick: 0,
            player: None,
            countries,
            market: Market { price: Resource::ALL.map(|r| r.base_price()), ..Default::default() },
            relations: data.initial_relations.clone(),
            seed: 0x5757_3333,
        };
        Self { data, state, queue: Vec::new(), revision: 1 }
    }

    /// Kayıttan yüklenmiş durumla simülasyon. Ülke listesi verilerle uyuşmalıdır.
    pub fn from_state(data: Arc<GameData>, state: GameState) -> Result<Self, String> {
        if state.countries.len() != data.len()
            || state.countries.iter().zip(&data.meta).any(|(c, m)| c.iso3 != m.iso3)
        {
            return Err("kayıt, yüklü harita/veri ile uyumsuz (ülke listesi farklı)".into());
        }
        Ok(Self { data, state, queue: Vec::new(), revision: 1 })
    }

    pub fn revision(&self) -> u32 {
        self.revision
    }

    pub fn date(&self) -> GameDate {
        GameDate::from_tick(self.state.tick)
    }

    pub fn queue(&mut self, cmd: Command) {
        self.queue.push(cmd);
    }

    /// Bir tick ilerlet.
    pub fn step(&mut self) {
        let cmds = std::mem::take(&mut self.queue);
        if !cmds.is_empty() {
            for c in cmds {
                self.apply(c);
            }
            self.revision = self.revision.wrapping_add(1);
        }
        self.state.tick += 1;
        if self.state.tick % TICKS_PER_DAY == 0 {
            self.daily();
            self.revision = self.revision.wrapping_add(1);
        }
    }

    /// Duraklatılmışken komutları hemen uygular (arayüz anında tepki görsün).
    pub fn flush_commands(&mut self) {
        let cmds = std::mem::take(&mut self.queue);
        if !cmds.is_empty() {
            for c in cmds {
                self.apply(c);
            }
            self.revision = self.revision.wrapping_add(1);
        }
    }

    fn daily(&mut self) {
        let day = self.state.tick / TICKS_PER_DAY;
        let player = self.state.player;
        let n = self.state.countries.len();
        let relations = &self.state.relations;
        // Ekonomik oto-pilot (oyuncu dışındaki ülkeler; Faz 3'te Utility-AI ile değiştirilecek).
        // Yük dağılımı: her ülke haftada bir, indeksine göre farklı günde düşünür.
        for (i, c) in self.state.countries.iter_mut().enumerate() {
            if Some(i as u16) != player && (day as usize + i) % 7 == 0 {
                let hostile = (0..n).any(|j| j != i && relations[i * n + j] <= -60);
                autopilot(c, hostile);
            }
        }
        let price = self.state.market.price;
        #[cfg(feature = "parallel")]
        let trades: Vec<Trade> =
            self.state.countries.par_iter_mut().map(|c| economy::daily_update(c, &price)).collect();
        #[cfg(not(feature = "parallel"))]
        let trades: Vec<Trade> = self.state.countries.iter_mut().map(|c| economy::daily_update(c, &price)).collect();
        economy::update_market(&mut self.state.market, &trades);
    }

    fn apply(&mut self, cmd: Command) {
        let st = &mut self.state;
        let country = |i: u16, st: &mut GameState| st.countries.get_mut(i as usize).map(|_| i as usize);
        match cmd {
            Command::SetPlayer { country: i } => {
                if (i as usize) < st.countries.len() {
                    st.player = Some(i);
                }
            }
            Command::ClearPlayer => st.player = None,
            Command::SetTaxRate { country: i, rate } => {
                if let Some(i) = country(i, st) {
                    st.countries[i].tax_rate = finite(rate, st.countries[i].tax_rate).clamp(TAX_RANGE.0, TAX_RANGE.1);
                }
            }
            Command::SetMilitaryBudget { country: i, pct } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    c.military_budget = finite(pct, c.military_budget).clamp(MIL_RANGE.0, MIL_RANGE.1);
                }
            }
            Command::BuildFactory { country: i, kind } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    if c.construction.len() < MAX_CONSTRUCTION {
                        c.construction.push(Construction { kind, days_left: kind.build_days() });
                    }
                }
            }
            Command::CancelConstruction { country: i, index } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    if (index as usize) < c.construction.len() {
                        c.construction.remove(index as usize);
                    }
                }
            }
        }
    }

    /// Bir ülkenin ilişki satırı (−100…100), harita "Diplomasi" modu için.
    pub fn relations_row(&self, i: usize) -> Vec<i8> {
        let n = self.state.countries.len();
        if i >= n {
            return vec![0; n];
        }
        self.state.relations[i * n..(i + 1) * n].to_vec()
    }

    /// Seçili ülke paneli için ayrıntı (küçük, isteğe bağlı → JSON).
    pub fn detail(&self, i: usize) -> Option<CountryDetail> {
        let c = self.state.countries.get(i)?;
        Some(CountryDetail {
            index: i as u16,
            iso3: c.iso3.clone(),
            equipment: c.equipment.clone(),
            military_personnel: c.military_personnel,
            cyber: c.cyber,
            construction: c.construction.clone(),
            budget: c.budget.clone(),
            blocs: self.data.country_blocs[i].iter().map(|&b| self.data.blocs[b as usize].id.clone()).collect(),
            base_tax_rate: c.base.tax_rate,
            base_military_budget: c.base.military_budget,
            social_rate: c.social_rate,
            construction_slots: MAX_CONSTRUCTION as u32,
            factory_costs: [FactoryKind::Civilian.cost_usd(), FactoryKind::Military.cost_usd()],
            factory_days: [FactoryKind::Civilian.build_days(), FactoryKind::Military.build_days()],
        })
    }
}

fn finite(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

/// Basit ekonomik oto-pilot: bütçeyi dengede tut, zenginleşince fabrika kur, tehdit altındaysa
/// savunma bütçesini artır.
fn autopilot(c: &mut CountryState, hostile_neighbor: bool) {
    let balance_ratio = c.budget.balance() * 365.0 / c.gdp;
    let debt_ratio = c.debt / c.gdp;
    if balance_ratio < -0.03 && debt_ratio > 0.8 {
        c.tax_rate = (c.tax_rate + 0.003).min(c.base.tax_rate + 0.06);
    } else if c.stability < 0.45 {
        c.tax_rate = (c.tax_rate - 0.003).max(c.base.tax_rate - 0.04).max(TAX_RANGE.0);
    }
    let mil_target = c.base.military_budget * if hostile_neighbor { 1.25 } else { 1.0 };
    c.military_budget += (mil_target - c.military_budget) * 0.1;
    if c.construction.len() < 2 && c.treasury > c.gdp * 0.04 && c.gdp > 2e10 {
        let kind = if hostile_neighbor && c.mil_factories < c.civ_factories * 0.5 {
            FactoryKind::Military
        } else {
            FactoryKind::Civilian
        };
        c.construction.push(Construction { kind, days_left: kind.build_days() });
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountryDetail {
    pub index: u16,
    pub iso3: String,
    pub equipment: Equipment,
    pub military_personnel: f64,
    pub cyber: f64,
    pub construction: Vec<Construction>,
    pub budget: Budget,
    pub blocs: Vec<String>,
    pub base_tax_rate: f64,
    pub base_military_budget: f64,
    pub social_rate: f64,
    pub construction_slots: u32,
    pub factory_costs: [f64; 2],
    pub factory_days: [u32; 2],
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;

    fn sim() -> Simulation {
        Simulation::new_game(Arc::new(sample()))
    }

    #[test]
    fn ticks_and_days() {
        let mut s = sim();
        let r0 = s.revision();
        for _ in 0..23 {
            s.step();
        }
        assert_eq!(s.revision(), r0);
        s.step();
        assert_eq!(s.state.tick, 24);
        assert_eq!(s.revision(), r0 + 1);
        assert_eq!(s.date().day, 2);
    }

    #[test]
    fn commands_are_validated() {
        let mut s = sim();
        s.queue(Command::SetPlayer { country: 0 });
        s.queue(Command::SetTaxRate { country: 0, rate: 9.0 });
        s.queue(Command::SetMilitaryBudget { country: 0, pct: f64::NAN });
        s.queue(Command::SetTaxRate { country: 99, rate: 0.3 }); // geçersiz ülke → yok sayılır
        for _ in 0..8 {
            s.queue(Command::BuildFactory { country: 0, kind: FactoryKind::Military });
        }
        s.flush_commands();
        assert_eq!(s.state.player, Some(0));
        assert_eq!(s.state.countries[0].tax_rate, TAX_RANGE.1);
        assert!((s.state.countries[0].military_budget - 0.02).abs() < 1e-9);
        assert_eq!(s.state.countries[0].construction.len(), MAX_CONSTRUCTION);
    }

    #[test]
    fn deterministic() {
        let mut a = sim();
        let mut b = sim();
        for _ in 0..24 * 90 {
            a.step();
            b.step();
        }
        assert_eq!(a.state, b.state);
    }

    #[test]
    fn command_json_shape() {
        let c: Command = serde_json::from_str(r#"{"type":"buildFactory","country":3,"kind":"military"}"#).unwrap();
        assert_eq!(c, Command::BuildFactory { country: 3, kind: FactoryKind::Military });
        let c: Command = serde_json::from_str(r#"{"type":"setTaxRate","country":1,"rate":0.2}"#).unwrap();
        assert_eq!(c, Command::SetTaxRate { country: 1, rate: 0.2 });
    }
}
