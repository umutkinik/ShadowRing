//! Dinamik oyun durumu. Kayıt dosyasına (`.ww3save`) yazılan her şey buradadır.
//!
//! Birimler (tüm günlük değerler "gün başına"):
//! - para: USD · oranlar: kesir (0.18 = %18)
//! - petrol: bin varil (kb) · gaz: milyon m³ (mcm) · nadir toprak: ton · çelik/gıda: bin ton (kt)

use serde::{Deserialize, Serialize};

use crate::military::Unit;

pub const RESOURCE_COUNT: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Resource {
    Oil = 0,
    Gas = 1,
    RareEarth = 2,
    Steel = 3,
    Food = 4,
}

impl Resource {
    pub const ALL: [Resource; RESOURCE_COUNT] = [
        Resource::Oil,
        Resource::Gas,
        Resource::RareEarth,
        Resource::Steel,
        Resource::Food,
    ];

    /// Başlangıç dünya fiyatı (USD / birim).
    pub const fn base_price(self) -> f64 {
        match self {
            Resource::Oil => 80_000.0,       // $80/varil × 1000
            Resource::Gas => 300_000.0,      // $300 / bin m³ × 1000
            Resource::RareEarth => 40_000.0, // $40/kg
            Resource::Steel => 600_000.0,    // $600/t × 1000
            Resource::Food => 250_000.0,     // $250/t × 1000
        }
    }
}

pub type ResArr = [f64; RESOURCE_COUNT];

/// Askeri teçhizat envanteri (üretim kesirli biriktiği için `f64`; arayüz tabana yuvarlar).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Equipment {
    pub tanks: f64,
    pub afv: f64,
    pub artillery: f64,
    pub fighters: f64,
    pub attack_helicopters: f64,
    pub drones: f64,
    pub air_defense: f64,
    pub carriers: f64,
    pub destroyers: f64,
    pub frigates: f64,
    pub submarines: f64,
    pub ballistic_missiles: f64,
    pub hypersonic: f64,
    pub nuclear_warheads: f64,
}

impl Equipment {
    /// Konvansiyonel askeri güç endeksi (log ölçekte gösterilir; nükleer dahil değil).
    pub fn power(&self) -> f64 {
        self.tanks * 1.0
            + self.afv * 0.15
            + self.artillery * 0.4
            + self.fighters * 8.0
            + self.attack_helicopters * 3.0
            + self.drones * 1.2
            + self.air_defense * 6.0
            + self.carriers * 400.0
            + self.destroyers * 60.0
            + self.frigates * 30.0
            + self.submarines * 45.0
            + self.ballistic_missiles * 4.0
            + self.hypersonic * 25.0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FactoryKind {
    Civilian,
    Military,
}

impl FactoryKind {
    pub const fn cost_usd(self) -> f64 {
        match self {
            FactoryKind::Civilian => 1.5e9,
            FactoryKind::Military => 2.0e9,
        }
    }
    pub const fn build_days(self) -> u32 {
        match self {
            FactoryKind::Civilian => 150,
            FactoryKind::Military => 180,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Construction {
    pub kind: FactoryKind,
    pub days_left: u32,
}

/// Bir günün bütçe dökümü (USD/gün) — arayüzde gösterim için.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Budget {
    pub tax_income: f64,
    pub exports: f64,
    pub military: f64,
    pub social: f64,
    pub imports: f64,
    pub interest: f64,
    pub construction: f64,
}

impl Budget {
    pub fn balance(&self) -> f64 {
        self.tax_income + self.exports
            - self.military
            - self.social
            - self.imports
            - self.interest
            - self.construction
    }
}

/// Oyunun başındaki referans değerler (dengeleme/AI hedefleri için).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Baseline {
    pub gdp: f64,
    pub population: f64,
    pub tax_rate: f64,
    pub military_budget: f64,
    pub civ_factories: f64,
    pub growth: f64,
    pub inflation_target: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CountryState {
    pub iso3: String,
    pub gdp: f64,
    pub population: f64,
    pub population_growth: f64,
    pub growth: f64,
    pub inflation: f64,
    pub tax_rate: f64,
    pub military_budget: f64,
    pub social_rate: f64,
    pub treasury: f64,
    pub debt: f64,
    pub stability: f64,
    pub war_weariness: f64,
    pub manpower: f64,
    pub military_personnel: f64,
    pub civ_factories: f64,
    pub mil_factories: f64,
    pub construction: Vec<Construction>,
    pub production: ResArr,
    pub consumption: ResArr,
    pub stockpile: ResArr,
    pub equipment: Equipment,
    /// Siber savaş kapasitesi (0–100).
    pub cyber: f64,
    pub coastal: bool,
    pub budget: Budget,
    pub base: Baseline,
    /// Teslim oldu (kendi topraklarının çoğu işgal altında) — savaşlardan çekilir.
    pub capitulated: bool,
    /// Toplam asker kaybı (kişi)
    pub casualties: f64,
    /// Savaş ekonomisi: seferberlik düzeyi ve üretim önceliği
    pub mobilization: Mobilization,
    pub focus: ProductionFocus,
    /// Teknoloji seviyeleri (0–4): kara, hava, deniz, sanayi, füze savunması
    pub tech: [u8; 5],
    /// Süren araştırma: (dal, geçen gün)
    pub research: Option<(u8, f32)>,
}

/// Seferberlik düzeyi: askeri üretimi ve insan gücünü artırır, ekonomiye ve istikrara mal olur.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mobilization {
    #[default]
    Peace,
    Partial,
    Total,
}

impl Mobilization {
    /// Askeri fabrika üretim çarpanı
    pub const fn output(self) -> f64 {
        match self {
            Mobilization::Peace => 1.0,
            Mobilization::Partial => 1.6,
            Mobilization::Total => 2.6,
        }
    }
    /// Askere alınabilir nüfus oranı
    pub const fn manpower_share(self) -> f64 {
        match self {
            Mobilization::Peace => 0.012,
            Mobilization::Partial => 0.02,
            Mobilization::Total => 0.035,
        }
    }
    /// Yıllık büyüme kaybı
    pub const fn growth_cost(self) -> f64 {
        match self {
            Mobilization::Peace => 0.0,
            Mobilization::Partial => 0.012,
            Mobilization::Total => 0.035,
        }
    }
    /// İstikrar hedefindeki düşüş
    pub const fn stability_cost(self) -> f64 {
        match self {
            Mobilization::Peace => 0.0,
            Mobilization::Partial => 0.03,
            Mobilization::Total => 0.09,
        }
    }
    /// Savunma harcamasındaki artış oranı
    pub const fn spending(self) -> f64 {
        match self {
            Mobilization::Peace => 0.0,
            Mobilization::Partial => 0.3,
            Mobilization::Total => 0.8,
        }
    }
    /// Sivil fabrikaların askeri üretime katkı oranı
    pub const fn civ_conversion(self) -> f64 {
        match self {
            Mobilization::Total => 0.2,
            _ => 0.0,
        }
    }
}

/// Askeri üretim önceliği: fabrika emeğinin kara / hava / deniz / stratejik hatlara dağılımı.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProductionFocus {
    #[default]
    Balanced,
    Land,
    Air,
    Naval,
    Strategic,
}

impl ProductionFocus {
    /// (kara, hava, deniz, stratejik)
    pub const fn weights(self) -> [f64; 4] {
        match self {
            ProductionFocus::Balanced => [0.45, 0.32, 0.15, 0.08],
            ProductionFocus::Land => [0.75, 0.15, 0.05, 0.05],
            ProductionFocus::Air => [0.2, 0.65, 0.1, 0.05],
            ProductionFocus::Naval => [0.2, 0.15, 0.6, 0.05],
            ProductionFocus::Strategic => [0.25, 0.2, 0.1, 0.45],
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Market {
    pub price: ResArr,
    /// Son günün küresel ihracat/ithalat hacmi.
    pub exports: ResArr,
    pub imports: ResArr,
}

/// Simülasyonun tamamı. Saat: 1 tick = 1 oyun saati; tick 0 = 1 Ocak 2027 00:00 UTC.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct GameState {
    pub tick: u32,
    pub player: Option<u16>,
    pub countries: Vec<CountryState>,
    pub market: Market,
    /// `n*n` ikili ilişkiler (−100…100).
    pub relations: Vec<i8>,
    /// Deterministik rastgele sayı üretecinin durumu (xorshift64*).
    pub seed: u64,
    // ---- Faz 3: askeri ----
    pub units: Vec<Unit>,
    pub next_unit_id: u32,
    pub wars: Vec<War>,
    pub next_war_id: u32,
    /// Izgara hücresi başına fiili kontrol: ülke indeksi + 1 (0 = deniz). Başlangıçta `NavGrid::home`.
    pub controller: Vec<u16>,
    /// Kontrol haritası her değiştiğinde artar (harita katmanı akışı için).
    pub control_rev: u32,
    /// Yapay zekânın savaş başlatma eğilimi (0 = asla, 1 = saldırgan).
    pub ai_aggression: f32,
    // ---- Oynanış: diplomasi + eğitim kuyruğu ----
    pub diplomacy: crate::diplomacy::Diplomacy,
    pub training: Vec<Training>,
    /// Ordusunu yapay zekâya ("Genelkurmay") devreden insan oyuncular.
    pub auto_command: Vec<u16>,
    /// Oyuncu orduları (duruşlarıyla); birimler `Unit::army` ile bağlanır.
    pub armies: Vec<crate::military::Army>,
    pub objectives: Vec<crate::objectives::PlayerObjectives>,
    // ---- Barış sonuçları ----
    /// Karar bekleyen barış konferansları
    pub conferences: Vec<crate::peace::Conference>,
    /// (ilhak edilen, ana galip)
    pub annexed: Vec<(u16, u16)>,
    /// (kukla, efendi)
    pub puppets: Vec<(u16, u16)>,
    // ---- Tırmanma ----
    /// Dünya gerilimi (0–100)
    pub tension: f32,
    /// Duyurulan son gerilim düzeyi (0–3)
    pub tension_level: u8,
    /// (uygulayan, hedef)
    pub sanctions: Vec<(u16, u16)>,
    // ---- Nükleer ----
    /// Vurulan hücreler: (hücre, tick)
    pub nuked: Vec<(u32, u32)>,
    /// Bekleyen misillemeler: (kurban, saldıran)
    pub retaliations: Vec<(u16, u16)>,
    // ---- Hava / deniz ----
    /// Denizde nakledilen birlikler (çıkarma)
    pub transits: Vec<crate::airnaval::Transit>,
    /// Bombardıman birikimi: (saldıran, hedef, yıkılan fabrika)
    pub raid_acc: Vec<(u16, u16, f32)>,
    // ---- Kararlı olaylar ----
    pub pending_events: Vec<crate::events::PendingEvent>,
    /// Ülke başına: bu tick'ten önce yeni olay yok
    pub event_cooldown: Vec<u32>,
}

/// Eğitimdeki birim: teçhizat ve insan gücü peşin düşülür, `done` tick'inde konuşlanır.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Training {
    pub owner: u16,
    pub kind: crate::military::UnitKind,
    pub start: u32,
    pub done: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct War {
    pub id: u32,
    /// İlk eleman savaşı başlatan (lider).
    pub attackers: Vec<u16>,
    /// İlk eleman hedef (lider); diğerleri askeri ittifak gereği katılanlar.
    pub defenders: Vec<u16>,
    pub start_tick: u32,
}

impl War {
    pub fn involves(&self, c: u16) -> bool {
        self.attackers.contains(&c) || self.defenders.contains(&c)
    }
    pub fn opposed(&self, a: u16, b: u16) -> bool {
        (self.attackers.contains(&a) && self.defenders.contains(&b))
            || (self.attackers.contains(&b) && self.defenders.contains(&a))
    }
}

impl GameState {
    /// xorshift64* — deterministik, kayıtla birlikte saklanır.
    pub fn next_random(&mut self) -> f64 {
        let mut x = self.seed.max(1);
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.seed = x;
        (x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11) as f64 / (1u64 << 53) as f64
    }
}

pub const START_YEAR: i32 = 2027;
pub const TICKS_PER_DAY: u32 = 24;

/// Oyun tarihi (UTC).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct GameDate {
    pub year: i32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
}

impl GameDate {
    pub fn from_tick(tick: u32) -> Self {
        // 2027-01-01 = Unix gün 20819
        let days = 20_819 + (tick / TICKS_PER_DAY) as i64;
        let (year, month, day) = civil_from_days(days);
        Self {
            year,
            month,
            day,
            hour: tick % TICKS_PER_DAY,
        }
    }
}

/// Howard Hinnant'ın `civil_from_days` algoritması (proleptik Gregoryen).
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    ((if m <= 2 { y + 1 } else { y }) as i32, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(
            GameDate::from_tick(0),
            GameDate {
                year: 2027,
                month: 1,
                day: 1,
                hour: 0
            }
        );
        assert_eq!(
            GameDate::from_tick(24 * 31 + 5),
            GameDate {
                year: 2027,
                month: 2,
                day: 1,
                hour: 5
            }
        );
        assert_eq!(
            GameDate::from_tick(24 * 365),
            GameDate {
                year: 2028,
                month: 1,
                day: 1,
                hour: 0
            }
        );
        // 2028 artık yıl
        assert_eq!(
            GameDate::from_tick(24 * (365 + 59)),
            GameDate {
                year: 2028,
                month: 2,
                day: 29,
                hour: 0
            }
        );
    }
}
