//! Askeri birimler: türler, şablonlar, başlangıç konuşlanması, takviye ve istihdam.
//!
//! Birimler ülkenin Faz 2 teçhizat envanterinden **kurulur**: bir zırhlı tümen gerçekten
//! 200 tank + 80 zırhlı araç + 8 000 asker tüketir. Kayıplar takviyeyle (yine envanterden ve
//! insan gücü havuzundan) giderilir; askeri fabrikalar envanteri doldurur → ekonomi ile savaş
//! aynı döngünün parçasıdır.

use serde::{Deserialize, Serialize};

use crate::nav::{Domain, NavGrid};
use crate::state::{CountryState, Equipment};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[repr(u8)]
pub enum UnitKind {
    Infantry = 0,
    Mechanized = 1,
    Armor = 2,
    Artillery = 3,
    AirWing = 4,
    Fleet = 5,
}

impl UnitKind {
    pub const ALL: [UnitKind; 6] = [
        UnitKind::Infantry,
        UnitKind::Mechanized,
        UnitKind::Armor,
        UnitKind::Artillery,
        UnitKind::AirWing,
        UnitKind::Fleet,
    ];

    pub fn from_u8(v: u8) -> Option<Self> {
        Self::ALL.get(v as usize).copied()
    }

    pub const fn domain(self) -> Domain {
        match self {
            UnitKind::AirWing => Domain::Air,
            UnitKind::Fleet => Domain::Naval,
            _ => Domain::Land,
        }
    }

    /// Eğitim süresi (gün).
    pub const fn train_days(self) -> u32 {
        match self {
            UnitKind::Infantry => 10,
            UnitKind::Artillery => 14,
            UnitKind::Mechanized => 18,
            UnitKind::Armor => 24,
            UnitKind::AirWing => 30,
            UnitKind::Fleet => 45,
        }
    }

    pub const fn stats(self) -> &'static UnitStats {
        &STATS[self as usize]
    }
}

/// Birim şablonu. Saldırı değerleri saatlik muharebe çözümünde kullanılır (bkz. `combat`).
#[derive(Debug, Clone, PartialEq)]
pub struct UnitStats {
    pub manpower: f64,
    /// (alan, adet) — teçhizat gereksinimi
    pub equipment: &'static [(EqField, f64)],
    pub soft_attack: f32,
    pub hard_attack: f32,
    pub defense: f32,
    /// 0 = tamamen yumuşak (piyade), 1 = tamamen zırhlı
    pub hardness: f32,
    pub speed_km_day: f32,
    /// Görüş yarıçapı (hücre)
    pub vision: u32,
    /// Günlük petrol tüketimi (bin varil)
    pub oil_per_day: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EqField {
    Tanks,
    Afv,
    Artillery,
    Fighters,
    Drones,
    /// Deniz puanı: firkateyn 1, denizaltı 1.5, muhrip 2, uçak gemisi 8
    NavalPoints,
}

pub const NAVAL_POINTS_PER_FLEET: f64 = 6.0;

static STATS: [UnitStats; 6] = [
    UnitStats {
        manpower: 12_000.0,
        equipment: &[(EqField::Artillery, 24.0)],
        soft_attack: 18.0,
        hard_attack: 3.0,
        defense: 30.0,
        hardness: 0.05,
        speed_km_day: 30.0,
        vision: 2,
        oil_per_day: 0.002,
    },
    UnitStats {
        manpower: 10_000.0,
        equipment: &[(EqField::Afv, 250.0)],
        soft_attack: 24.0,
        hard_attack: 10.0,
        defense: 28.0,
        hardness: 0.5,
        speed_km_day: 50.0,
        vision: 2,
        oil_per_day: 0.02,
    },
    UnitStats {
        manpower: 8_000.0,
        equipment: &[(EqField::Tanks, 200.0), (EqField::Afv, 80.0)],
        soft_attack: 32.0,
        hard_attack: 34.0,
        defense: 22.0,
        hardness: 0.75,
        speed_km_day: 50.0,
        vision: 2,
        oil_per_day: 0.04,
    },
    UnitStats {
        manpower: 5_000.0,
        equipment: &[(EqField::Artillery, 108.0)],
        soft_attack: 42.0,
        hard_attack: 8.0,
        defense: 8.0,
        hardness: 0.15,
        speed_km_day: 30.0,
        vision: 2,
        oil_per_day: 0.008,
    },
    UnitStats {
        manpower: 1_500.0,
        equipment: &[(EqField::Fighters, 36.0), (EqField::Drones, 24.0)],
        soft_attack: 30.0,
        hard_attack: 22.0,
        defense: 12.0,
        hardness: 0.0,
        speed_km_day: 12_000.0,
        vision: 5,
        oil_per_day: 0.06,
    },
    UnitStats {
        manpower: 6_000.0,
        equipment: &[(EqField::NavalPoints, NAVAL_POINTS_PER_FLEET)],
        soft_attack: 40.0,
        hard_attack: 40.0,
        defense: 40.0,
        hardness: 1.0,
        speed_km_day: 700.0,
        vision: 4,
        oil_per_day: 0.05,
    },
];

/// Hava kanatlarının dost topraktan en fazla uzaklığı (hücre ≈ 1 500 km).
pub const AIR_RANGE_CELLS: f32 = 27.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Unit {
    pub id: u32,
    pub owner: u16,
    pub kind: UnitKind,
    /// Bulunduğu hücre
    pub cell: u32,
    /// Sıradaki hücreler (ilk eleman = hedeflenen komşu hücre)
    pub path: Vec<u32>,
    /// `path[0]`'a doğru ilerleme (0..1)
    pub progress: f32,
    pub strength: f32,
    pub org: f32,
    pub supply: f32,
    pub experience: f32,
    /// Saldırılan komşu hücre (muharebe sürüyor)
    pub engaged: Option<u32>,
    pub retreating: bool,
    /// Bağlı olduğu ordu (0 = atanmamış / yedek)
    pub army: u8,
    /// Muharebe taktiği (cephe görünümünden verilir)
    pub tactic: Tactic,
    /// Ateş desteği (topçu ateşi / hava saldırısı) yeniden kullanılabileceği tick
    pub ability_ready: u32,
}

/// Muharebe taktiği: birliğin çatışmada nasıl dövüşeceği.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Tactic {
    #[default]
    Balanced,
    /// Taarruz: daha sert vurur, daha çok kayıp verir, savunması zayıflar
    Assault,
    /// Siper: yerinde tutunur; savunma güçlü, saldırı zayıf, kayıp az
    Hold,
}

impl Tactic {
    pub fn attack(self) -> f32 {
        match self {
            Tactic::Balanced => 1.0,
            Tactic::Assault => 1.3,
            Tactic::Hold => 0.6,
        }
    }
    pub fn defense(self) -> f32 {
        match self {
            Tactic::Balanced => 1.0,
            Tactic::Assault => 0.85,
            Tactic::Hold => 1.25,
        }
    }
    /// Saldırırken verilen kayıp çarpanı
    pub fn losses(self) -> f32 {
        match self {
            Tactic::Balanced => 1.0,
            Tactic::Assault => 1.35,
            Tactic::Hold => 0.6,
        }
    }
}

/// Topçu ateşinin bekleme süresi (saat) ve hava saldırısınınki.
pub const BARRAGE_COOLDOWN: u32 = 48;
pub const STRIKE_COOLDOWN: u32 = 72;

/// Ordu duruşu: birlikleri kim yönetir.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Stance {
    /// Yalnızca oyuncunun elle verdiği emirler
    #[default]
    Manual,
    /// Genelkurmay cepheye sürer ve saldırır
    Attack,
    /// Genelkurmay yalnızca dost toprakta cephe hattını tutar
    Defend,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Army {
    pub owner: u16,
    pub id: u8,
    pub stance: Stance,
    /// Hava ordularının görevi (kara/deniz ordularında kullanılmaz)
    pub mission: AirMission,
}

/// Hava görevi.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AirMission {
    /// Yakın destek: yakındaki kara muharebelerine güç katar
    #[default]
    Support,
    /// Hava üstünlüğü: menzildeki düşman hava kanatlarını avlar
    Superiority,
    /// Stratejik bombardıman: düşman şehirlerindeki sanayiyi yıkar
    Strategic,
}

impl Unit {
    pub fn stats(&self) -> &'static UnitStats {
        self.kind.stats()
    }
    pub fn destination(&self) -> Option<u32> {
        self.path.last().copied()
    }
}

impl EqField {
    pub const fn key(self) -> &'static str {
        match self {
            EqField::Tanks => "tanks",
            EqField::Afv => "afv",
            EqField::Artillery => "artillery",
            EqField::Fighters => "fighters",
            EqField::Drones => "drones",
            EqField::NavalPoints => "naval",
        }
    }
}

pub fn eq_get(e: &Equipment, f: EqField) -> f64 {
    match f {
        EqField::Tanks => e.tanks,
        EqField::Afv => e.afv,
        EqField::Artillery => e.artillery,
        EqField::Fighters => e.fighters,
        EqField::Drones => e.drones,
        EqField::NavalPoints => {
            e.frigates + e.submarines * 1.5 + e.destroyers * 2.0 + e.carriers * 8.0
        }
    }
}

/// Envanterden `amount` kadar düşer (deniz puanı en ucuz gemilerden başlayarak).
fn eq_take(e: &mut Equipment, f: EqField, mut amount: f64) {
    let mut take = |v: &mut f64, w: f64| {
        let t = (amount / w).min(*v);
        *v -= t;
        amount -= t * w;
    };
    match f {
        EqField::Tanks => take(&mut e.tanks, 1.0),
        EqField::Afv => take(&mut e.afv, 1.0),
        EqField::Artillery => take(&mut e.artillery, 1.0),
        EqField::Fighters => take(&mut e.fighters, 1.0),
        EqField::Drones => take(&mut e.drones, 1.0),
        EqField::NavalPoints => {
            take(&mut e.frigates, 1.0);
            take(&mut e.submarines, 1.5);
            take(&mut e.destroyers, 2.0);
            take(&mut e.carriers, 8.0);
        }
    }
}

/// İptal edilen eğitimin maliyetini geri ver.
pub fn refund(c: &mut CountryState, kind: UnitKind) {
    let s = kind.stats();
    c.manpower += s.manpower;
    for &(f, n) in s.equipment {
        match f {
            EqField::Tanks => c.equipment.tanks += n,
            EqField::Afv => c.equipment.afv += n,
            EqField::Artillery => c.equipment.artillery += n,
            EqField::Fighters => c.equipment.fighters += n,
            EqField::Drones => {}
            EqField::NavalPoints => c.equipment.frigates += n,
        }
    }
}

/// Bu kesir (0..1) kadar birim için envanter ve insan gücü var mı?
pub fn can_afford(c: &CountryState, kind: UnitKind, fraction: f64, manpower_pool: f64) -> bool {
    let s = kind.stats();
    // Drone'lar hava kanadı için isteğe bağlı (yoksa savaş uçağıyla telafi edilir).
    let eq_ok = s.equipment.iter().all(|&(f, n)| match (kind, f) {
        (UnitKind::AirWing, EqField::Drones) => true,
        (UnitKind::AirWing, EqField::Fighters) => {
            eq_get(&c.equipment, f) + eq_get(&c.equipment, EqField::Drones) * 0.5 >= n * fraction
        }
        _ => eq_get(&c.equipment, f) >= n * fraction,
    });
    eq_ok && manpower_pool >= s.manpower * fraction
}

/// Envanterden birim (ya da takviye) için düş. Döndürülen değer: elde edilen kesir (0..=fraction).
pub fn consume(c: &mut CountryState, kind: UnitKind, fraction: f64, from_personnel: bool) -> f64 {
    let s = kind.stats();
    let mut f = fraction;
    for &(field, n) in s.equipment {
        if kind == UnitKind::AirWing && field == EqField::Drones {
            continue;
        }
        let have = eq_get(&c.equipment, field)
            + if kind == UnitKind::AirWing {
                c.equipment.drones * 0.5
            } else {
                0.0
            };
        f = f.min(have / n);
    }
    let pool = if from_personnel {
        c.military_personnel
    } else {
        c.manpower
    };
    f = f.min(pool / s.manpower).max(0.0);
    if f <= 0.0 {
        return 0.0;
    }
    for &(field, n) in s.equipment {
        if kind == UnitKind::AirWing {
            match field {
                EqField::Drones => {
                    let d = (n * f).min(c.equipment.drones);
                    c.equipment.drones -= d;
                }
                EqField::Fighters => {
                    let need = n * f;
                    let from_f = need.min(c.equipment.fighters);
                    c.equipment.fighters -= from_f;
                    c.equipment.drones = (c.equipment.drones - (need - from_f) * 2.0).max(0.0);
                }
                _ => eq_take(&mut c.equipment, field, n * f),
            }
        } else {
            eq_take(&mut c.equipment, field, n * f);
        }
    }
    if from_personnel {
        c.military_personnel -= s.manpower * f;
    } else {
        c.manpower -= s.manpower * f;
    }
    f
}

/// Başlangıç kuvvet yapısı: aktif personel ve envanterin ~%80'i birimlere dönüştürülür.
/// Geri kalan envanter takviye rezervidir.
pub fn initial_force(c: &CountryState) -> Vec<UnitKind> {
    let mut out = Vec::new();
    let e = &c.equipment;
    let personnel = c.military_personnel * 0.8;
    if personnel < 5_000.0 {
        return out;
    }
    let cap = |v: f64, max: usize| (v.max(0.0) as usize).min(max);
    let armor = cap(e.tanks * 0.8 / 200.0, 40);
    let mech = cap((e.afv * 0.8 - armor as f64 * 80.0) / 250.0, 40);
    let art = cap(e.artillery * 0.5 / 108.0, 25);
    let air = cap((e.fighters + e.drones * 0.5) * 0.8 / 36.0, 40);
    let naval = e.frigates + e.submarines * 1.5 + e.destroyers * 2.0 + e.carriers * 8.0;
    let fleets = if c.coastal {
        cap(naval * 0.85 / NAVAL_POINTS_PER_FLEET, 30)
    } else {
        0
    };
    let used = armor as f64 * 8_000.0
        + mech as f64 * 10_000.0
        + art as f64 * 5_000.0
        + air as f64 * 1_500.0
        + fleets as f64 * 6_000.0;
    let inf = cap((personnel - used) / 12_000.0, 90).max(1);
    for (k, n) in [
        (UnitKind::Infantry, inf),
        (UnitKind::Mechanized, mech),
        (UnitKind::Armor, armor),
        (UnitKind::Artillery, art),
        (UnitKind::AirWing, air),
        (UnitKind::Fleet, fleets),
    ] {
        out.extend(std::iter::repeat_n(k, n));
    }
    out
}

/// Birimin günlük takviyesi: eksik gücü envanter ve insan gücünden (en fazla %8/gün) tamamlar.
pub fn reinforce(u: &mut Unit, c: &mut CountryState) {
    if u.engaged.is_some() || u.supply < 0.4 || u.strength >= 0.999 {
        return;
    }
    let want = (1.0 - u.strength as f64).min(0.08);
    let got = consume(c, u.kind, want, false);
    u.strength = (u.strength + got as f32).min(1.0);
}

/// Konuşlanma hücreleri: düşman komşu sınırına (varsa) ve başkent çevresine dağıt.
pub fn deployment_cells(nav: &NavGrid, country: usize, hostile: &[u16], n: usize) -> Vec<u32> {
    let cells = &nav.country_cells[country];
    if cells.is_empty() || n == 0 {
        return Vec::new();
    }
    let capital = nav.capital[country].unwrap_or(cells[0]);
    let mut border: Vec<u32> = cells
        .iter()
        .copied()
        .filter(|&c| {
            nav.neighbors8(c).any(|(d, _)| {
                let o = nav.home[d as usize];
                o > 0 && hostile.contains(&(o - 1))
            })
        })
        .collect();
    border.sort_unstable();
    let mut inner: Vec<u32> = cells.to_vec();
    inner.sort_by_key(|&c| (nav.octile(c, capital), c));
    let inner = &inner[..inner.len().min(n.max(8))];
    (0..n)
        .map(|k| {
            if !border.is_empty() && k % 2 == 0 {
                border[(k / 2 * 7) % border.len()]
            } else {
                inner[(k * 5) % inner.len()]
            }
        })
        .collect()
}
