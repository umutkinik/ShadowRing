//! Ekonomi: başlangıç değerlerinin türetilmesi ve günlük güncelleme.
//!
//! Model bilinçli olarak sade ve okunabilir tutulmuştur (strateji oyunu dengesi > ekonometri):
//! - GSYİH taban büyümeyle büyür; yüksek enflasyon, düşük istikrar, savaş yorgunluğu ve
//!   vergi artışları büyümeyi düşürür; yeni sivil fabrikalar artırır.
//! - Bütçe = vergi + kaynak ihracatı − (askeri + sosyal harcama + ithalat + faiz + inşaat).
//!   Açık borçla kapatılır; borç/açık enflasyonu iter.
//! - Kaynaklar: üretim − tüketim stoka eklenir; stok tavanını aşan kısım dünya fiyatından
//!   ihraç edilir, eksik kısım ithal edilir. Dünya fiyatları küresel arz/talebe göre kayar.
//! - Askeri fabrikalar her gün üretim puanı üretir; puanlar doktrin ağırlıklarına göre teçhizata dönüşür.

use crate::country::CountryMeta;
use crate::data::{CountryInput, MilitaryInput};
use crate::state::*;

const DAYS: f64 = 365.0;
/// Stok tavanı (gün cinsinden tüketim).
const STOCK_CAP_DAYS: f64 = 180.0;
const STOCK_START_DAYS: f64 = 60.0;
const INTEREST_RATE: f64 = 0.03;
/// İthalatçıların tutmaya çalıştığı stratejik rezerv (gün cinsinden tüketim).
const RESERVE_DAYS: f64 = 45.0;
/// Kaynak ticaretinin devlet bütçesine yansıyan payı (kalanı özel sektörde kalır).
const TRADE_STATE_SHARE: f64 = 0.2;
/// Başlangıç bütçesi bu kadar fazla verecek şekilde kalibre edilir (GSYİH oranı / yıl).
const TARGET_SURPLUS: f64 = 0.004;
/// Savaşta: askeri harcama çarpanı artışı + seferberlik gideri (GSYİH oranı / yıl).
const WAR_MILITARY_EXTRA: f64 = 0.5;
const WAR_MOBILIZATION: f64 = 0.008;
/// Askeri fabrika başına günlük üretim puanı.
const MIL_POINTS_PER_FACTORY: f64 = 3.0;

fn opt_pct(v: Option<f64>) -> Option<f64> {
    v.map(|x| x / 100.0)
}

/// Statik veriden (eksikleri türeterek) başlangıç durumunu kurar.
pub fn derive_country(meta: &CountryMeta, input: &CountryInput) -> CountryState {
    let e = &input.economy;
    let gdp = e.gdp_usd.unwrap_or(meta.gdp_md * 1e6).max(1e7);
    let population = e.population.unwrap_or(meta.pop_est).max(1_000.0);
    let tiny = population < 200_000.0;

    // Tek yıllık uç değerler (petrol patlaması, kriz) uzun vadeli taban büyümeye yumuşatılır.
    let growth = opt_pct(e.gdp_growth_pct)
        .unwrap_or(0.025)
        .clamp(-0.04, 0.08);
    let inflation = opt_pct(e.inflation_pct).unwrap_or(0.03).clamp(-0.02, 1.5);
    let tax_rate = opt_pct(e.tax_revenue_pct_gdp)
        .unwrap_or(0.15)
        .clamp(0.05, 0.45);
    let debt = opt_pct(e.debt_pct_gdp).unwrap_or(0.5).clamp(0.0, 3.0) * gdp;
    let mil_default = if tiny { 0.0 } else { 0.012 };
    let military_budget = opt_pct(e.military_spending_pct_gdp)
        .unwrap_or(mil_default)
        .clamp(0.0, 0.25);
    let personnel = e
        .military_personnel
        .unwrap_or(if tiny { 0.0 } else { population * 0.003 });
    let industry = opt_pct(e.industry_pct_gdp).unwrap_or(0.25).clamp(0.02, 0.8);
    let manufacturing = opt_pct(e.manufacturing_pct_gdp)
        .unwrap_or(0.12)
        .clamp(0.0, 0.6);
    let agriculture = opt_pct(e.agriculture_pct_gdp)
        .unwrap_or(0.08)
        .clamp(0.0, 0.7);

    // --- Kaynak üretimi (gün başına) ---
    let r = &input.resources;
    let oil = r.oil_kbd.unwrap_or_else(|| {
        // Petrol rantı ≈ üretim × (fiyat − maliyet); ortalama marj ~$35/varil
        opt_pct(e.oil_rents_pct_gdp).unwrap_or(0.0) * gdp / DAYS / 35.0 / 1000.0
    });
    let gas = r
        .gas_bcm_year
        .map(|b| b * 1000.0 / DAYS)
        .unwrap_or_else(|| {
            // ~$150 / bin m³ marj → bin m³/yıl → mcm/gün
            opt_pct(e.gas_rents_pct_gdp).unwrap_or(0.0) * gdp / 150.0 / 1000.0 / DAYS
        });
    let rare = r.rare_earth_t_year.unwrap_or(0.0) / DAYS;
    let steel = r
        .steel_mt_year
        .map(|m| m * 1000.0 / DAYS)
        .unwrap_or(gdp * manufacturing / 1e9 * 0.03 * 1000.0 / DAYS);
    let food = r
        .food_mt_year
        .map(|m| m * 1000.0 / DAYS)
        .unwrap_or_else(|| match e.arable_land_ha {
            Some(ha) => ha * 3.0 / 1000.0 / DAYS, // ~3 t/ha tahıl eşdeğeri
            None => gdp * agriculture / 1e9 * 400.0 / DAYS,
        });
    let production = [oil, gas, rare, steel, food];

    // --- Tüketim (kalibrasyon öncesi; dünya toplamı sonra üretime eşitlenir) ---
    let gdp_bn = gdp / 1e9;
    let consumption = [
        gdp_bn * 0.97,
        gdp_bn * 0.104,
        gdp * manufacturing / 1e9 * 0.06,
        gdp * industry / 1e9 * 0.185,
        population * 0.33 / 1000.0 / DAYS,
    ];

    let mil_spend_bn = gdp * military_budget / 1e9;
    let equipment = derive_equipment(
        &input.military,
        mil_spend_bn,
        personnel / 1000.0,
        meta.coastal,
    );
    let nuclear = equipment.nuclear_warheads > 0.0;
    let cyber = input
        .military
        .cyber
        .unwrap_or(((gdp / population) / 2000.0 + mil_spend_bn).clamp(3.0, 60.0));
    let civ_factories = if gdp > 1e9 {
        (gdp * industry / 1e9 / 20.0).round().max(1.0)
    } else {
        0.0
    };
    let mil_factories = (mil_spend_bn * 0.25).round();

    // Sosyal harcama: başlangıçta bütçe hafif açık verecek şekilde kalibre edilir.
    let social_rate = (tax_rate - military_budget + 0.01).clamp(0.03, 0.4);
    let inflation_target = (inflation * 0.5).clamp(0.02, 0.15);
    let stability = (0.72 - (inflation - 0.1).max(0.0) * 0.3).clamp(0.3, 0.85);

    CountryState {
        iso3: meta.iso3.clone(),
        gdp,
        population,
        population_growth: opt_pct(e.population_growth_pct)
            .unwrap_or(0.008)
            .clamp(-0.03, 0.05),
        growth,
        inflation,
        tax_rate,
        military_budget,
        social_rate,
        treasury: gdp * 0.03,
        debt,
        stability,
        war_weariness: 0.0,
        manpower: population * 0.012,
        military_personnel: personnel,
        civ_factories,
        mil_factories,
        construction: Vec::new(),
        production,
        consumption,
        stockpile: [0.0; RESOURCE_COUNT],
        equipment,
        cyber,
        coastal: meta.coastal,
        budget: Budget::default(),
        base: Baseline {
            gdp,
            population,
            tax_rate,
            military_budget,
            civ_factories,
            growth,
            inflation_target,
        },
        capitulated: false,
        casualties: 0.0,
        mobilization: Mobilization::default(),
        focus: ProductionFocus::default(),
        // Başlangıç teknolojisi: kişi başı gelire göre 0–2; nükleer güçlerde füze savunması +1
        tech: {
            let base = ((gdp / population.max(1.0)) / 20_000.0)
                .floor()
                .clamp(0.0, 2.0) as u8;
            let mut t = [base; 5];
            if nuclear {
                t[crate::research::DEFENSE] += 1;
            }
            t
        },
        research: None,
    }
}

fn derive_equipment(
    m: &MilitaryInput,
    spend_bn: f64,
    personnel_k: f64,
    coastal: bool,
) -> Equipment {
    let naval = if coastal { 1.0 } else { 0.0 };
    let d = |v: Option<f64>, f: f64| v.unwrap_or(f.round().max(0.0));
    Equipment {
        tanks: d(m.tanks, personnel_k * 1.5 + spend_bn * 5.0),
        afv: d(m.afv, personnel_k * 6.0 + spend_bn * 40.0),
        artillery: d(m.artillery, personnel_k * 2.0 + spend_bn * 10.0),
        fighters: d(m.fighters, spend_bn * 3.5),
        attack_helicopters: d(m.attack_helicopters, spend_bn),
        drones: d(m.drones, spend_bn * 2.0),
        air_defense: d(m.air_defense, spend_bn + personnel_k * 0.05),
        carriers: d(m.carriers, 0.0),
        destroyers: d(m.destroyers, 0.0),
        frigates: d(m.frigates, spend_bn * 0.25 * naval),
        submarines: d(
            m.submarines,
            if spend_bn > 5.0 {
                spend_bn * 0.15 * naval
            } else {
                0.0
            },
        ),
        ballistic_missiles: d(m.ballistic_missiles, 0.0),
        hypersonic: d(m.hypersonic, 0.0),
        nuclear_warheads: d(m.nuclear_warheads, 0.0),
    }
}

/// Dünya tüketimini dünya üretimine eşitler ve başlangıç stoklarını kurar.
pub fn calibrate(countries: &mut [CountryState]) {
    for r in 0..RESOURCE_COUNT {
        let prod: f64 = countries.iter().map(|c| c.production[r]).sum();
        let cons: f64 = countries.iter().map(|c| c.consumption[r]).sum();
        let k = if cons > 0.0 { prod / cons } else { 1.0 };
        for c in countries.iter_mut() {
            c.consumption[r] *= k;
            // Net ihracatçılar dolu depoyla başlar (ilk günden ihraç eder), diğerleri 60 günlük stokla.
            let days = if c.production[r] > c.consumption[r] * 1.02 {
                STOCK_CAP_DAYS
            } else {
                STOCK_START_DAYS
            };
            c.stockpile[r] = c.consumption[r] * days;
        }
    }
    // Bütçe kalibrasyonu: sosyal harcama, başlangıçta küçük bir fazla verecek şekilde ayarlanır
    // (vergi − savunma − faiz ± kaynak ticareti). Aksi halde borçlu ülkeler ilk günden batar.
    for c in countries.iter_mut() {
        let trade: f64 = (0..RESOURCE_COUNT)
            .map(|r| (c.production[r] - c.consumption[r]) * Resource::ALL[r].base_price())
            .sum::<f64>()
            * TRADE_STATE_SHARE
            * DAYS
            / c.gdp.max(1.0);
        let interest = c.debt * INTEREST_RATE / c.gdp.max(1.0);
        c.social_rate =
            (c.tax_rate - c.military_budget - interest + trade - TARGET_SURPLUS).clamp(0.02, 0.5);
    }
}

/// Günlük askeri üretim (teçhizat adedi): seferberlik düzeyi ve üretim önceliğine göre.
pub fn military_output(c: &CountryState) -> Equipment {
    let mut out = Equipment::default();
    let budget_ratio = if c.base.military_budget > 0.0 {
        (c.military_budget / c.base.military_budget).clamp(0.2, 3.0)
    } else {
        c.military_budget * 50.0
    };
    let factories = c.mil_factories + c.civ_factories * c.mobilization.civ_conversion();
    let pts = factories
        * MIL_POINTS_PER_FACTORY
        * budget_ratio
        * c.mobilization.output()
        * crate::research::output_mult(c);
    if pts <= 0.0 {
        return out;
    }
    let eq = &c.equipment;
    let [w_land, w_air, w_naval, w_strat] = c.focus.weights();
    let naval = if c.coastal { w_naval } else { 0.0 };
    let strategic = if eq.ballistic_missiles > 0.0 {
        w_strat
    } else {
        0.0
    };
    let total = w_land + w_air + naval + strategic;
    let land = pts * w_land / total;
    let air = pts * w_air / total;
    let sea = pts * naval / total;
    let strat = pts * strategic / total;

    out.tanks = land * 0.35 / 20.0;
    out.afv = land * 0.35 / 6.0;
    out.artillery = land * 0.30 / 10.0;
    out.fighters = air * 0.45 / 100.0;
    out.attack_helicopters = air * 0.15 / 50.0;
    out.drones = air * 0.25 / 8.0;
    out.air_defense = air * 0.15 / 150.0;
    if sea > 0.0 {
        out.frigates = sea * 0.45 / 4000.0;
        out.submarines = sea * 0.30 / 6000.0;
        // Yalnızca hâlihazırda muhrip/uçak gemisi işletebilen donanmalar bunları üretir.
        if eq.destroyers > 0.0 {
            out.destroyers = sea * 0.25 / 8000.0;
        } else {
            out.frigates += sea * 0.25 / 4000.0;
        }
    }
    if strat > 0.0 {
        out.ballistic_missiles = strat * 0.7 / 120.0;
        if eq.hypersonic > 0.0 {
            out.hypersonic = strat * 0.3 / 800.0;
        } else {
            out.ballistic_missiles += strat * 0.3 / 120.0;
        }
    }
    out
}

fn produce_military(c: &mut CountryState) {
    let o = military_output(c);
    let eq = &mut c.equipment;
    eq.tanks += o.tanks;
    eq.afv += o.afv;
    eq.artillery += o.artillery;
    eq.fighters += o.fighters;
    eq.attack_helicopters += o.attack_helicopters;
    eq.drones += o.drones;
    eq.air_defense += o.air_defense;
    eq.frigates += o.frigates;
    eq.submarines += o.submarines;
    eq.destroyers += o.destroyers;
    eq.ballistic_missiles += o.ballistic_missiles;
    eq.hypersonic += o.hypersonic;
}

/// Günlük ticaret hacmi (küresel piyasa için).
#[derive(Debug, Default, Clone, Copy)]
pub struct Trade {
    pub exports: ResArr,
    pub imports: ResArr,
    pub production: ResArr,
    pub consumption: ResArr,
}

/// Tek ülkenin bir günlük güncellemesi. Ülkeler birbirinden bağımsızdır (paralel çalıştırılabilir);
/// etkileşim yalnızca dünya fiyatları (`price`) üzerindendir.
pub fn daily_update(c: &mut CountryState, price: &ResArr, at_war: bool) -> Trade {
    let mut trade = Trade::default();
    let mut b = Budget::default();

    // Nüfus ve insan gücü
    c.population *= 1.0 + c.population_growth / DAYS;
    let manpower_cap = c.population * c.mobilization.manpower_share();
    c.manpower += (manpower_cap - c.manpower) / 30.0;

    // İnşaat (maliyet süreye yayılır)
    let mut done = Vec::new();
    for (i, k) in c.construction.iter_mut().enumerate() {
        b.construction += k.kind.cost_usd() / k.kind.build_days() as f64;
        k.days_left = k.days_left.saturating_sub(1);
        if k.days_left == 0 {
            done.push(i);
        }
    }
    for i in done.into_iter().rev() {
        match c.construction.remove(i).kind {
            FactoryKind::Civilian => c.civ_factories += 1.0,
            FactoryKind::Military => c.mil_factories += 1.0,
        }
    }

    produce_military(c);

    // Kaynaklar: tüketim ekonomiyle (gıda nüfusla) ölçeklenir
    let econ_scale = c.gdp / c.base.gdp.max(1.0);
    let pop_scale = c.population / c.base.population.max(1.0);
    // Aynı indeksle birden çok dizi (üretim, tüketim, stok, fiyat, ticaret) güncellenir.
    #[allow(clippy::needless_range_loop)]
    for r in 0..RESOURCE_COUNT {
        let scale = if r == Resource::Food as usize {
            pop_scale
        } else {
            econ_scale
        };
        let cons = c.consumption[r] * scale;
        // Arz esnekliği: dünya fiyatı tabanın üzerindeyse üreticiler kapasiteyi yavaşça artırır.
        if c.production[r] > 0.0 {
            let signal = price[r] / Resource::ALL[r].base_price() - 1.0;
            c.production[r] *= 1.0 + (signal * 0.0004).clamp(-0.0004, 0.0008);
        }
        trade.production[r] = c.production[r];
        trade.consumption[r] = cons;
        c.stockpile[r] += c.production[r] - cons;
        let cap = cons * STOCK_CAP_DAYS;
        if c.stockpile[r] > cap {
            let x = c.stockpile[r] - cap;
            trade.exports[r] = x;
            b.exports += x * price[r] * TRADE_STATE_SHARE;
            c.stockpile[r] = cap;
        } else if c.stockpile[r] < cons * RESERVE_DAYS {
            // Rezervi korumak için ithalat: açığı kapat + rezervi günde en çok bir günlük tüketim kadar doldur.
            let x = (cons * RESERVE_DAYS - c.stockpile[r])
                .min(cons.max(0.0))
                .max(-c.stockpile[r])
                .max(0.0);
            trade.imports[r] = x;
            b.imports += x * price[r] * TRADE_STATE_SHARE;
            c.stockpile[r] += x;
        }
    }

    // Bütçe
    b.tax_income = c.gdp * c.tax_rate / DAYS;
    b.military = c.gdp * c.military_budget * (1.0 + c.mobilization.spending()) / DAYS;
    if at_war {
        // Savaş pahalıdır: harekât giderleri + seferberlik
        b.military += c.gdp * (c.military_budget * WAR_MILITARY_EXTRA + WAR_MOBILIZATION) / DAYS;
    }
    b.social = c.gdp * c.social_rate / DAYS;
    b.interest = c.debt * INTEREST_RATE / DAYS;
    let balance = b.balance();
    c.treasury += balance;
    if c.treasury < 0.0 {
        c.debt += -c.treasury;
        c.treasury = 0.0;
    } else if c.debt > 0.0 && c.treasury > c.gdp * 0.05 {
        // Fazla nakdi borç ödemeye ayır
        let pay = (c.treasury - c.gdp * 0.05).min(c.debt);
        c.debt -= pay;
        c.treasury -= pay;
    }
    c.budget = b;

    // Enflasyon: hedefe yakınsar; açık ve aşırı borç yukarı iter
    let deficit_ratio = (-balance * DAYS / c.gdp).max(0.0);
    let debt_ratio = c.debt / c.gdp;
    let equilibrium =
        c.base.inflation_target + deficit_ratio * 0.6 + (debt_ratio - 1.2).max(0.0) * 0.05;
    c.inflation += (equilibrium - c.inflation) / 180.0;

    // İstikrar
    let target = 0.75
        - (c.tax_rate - c.base.tax_rate) * 1.5
        - (c.inflation - 0.08).max(0.0) * 0.8
        - c.war_weariness * 0.6
        - c.mobilization.stability_cost()
        + if c.growth > 0.0 { 0.02 } else { -0.05 };
    c.stability = (c.stability + (target.clamp(0.0, 1.0) - c.stability) / 60.0).clamp(0.0, 1.0);

    // Büyüme
    let factory_bonus = if c.base.civ_factories > 0.0 {
        ((c.civ_factories - c.base.civ_factories) / c.base.civ_factories.max(5.0) * 0.03).min(0.02)
    } else {
        0.0
    };
    // Yüksek enflasyon büyümeyi düşürür ama sınırlı (gerçekte %30+ enflasyonla büyüyen ekonomiler var).
    c.growth = c.base.growth
        - ((c.inflation - 0.06).max(0.0) * 0.08).min(0.04)
        - (0.6 - c.stability).max(0.0) * 0.05
        - c.war_weariness * 0.05
        - c.mobilization.growth_cost()
        + crate::research::growth_bonus(c)
        - (c.tax_rate - c.base.tax_rate) * 0.3
        + factory_bonus;
    c.gdp *= 1.0 + c.growth / DAYS;
    c.war_weariness *= 0.995;

    trade
}

/// Küresel piyasa: fiyat, dünya tüketiminin üretime oranına göre (esneklik 3) hedefe kayar.
/// Başlangıçta dünya kalibre edildiği için oran 1'dir; ekonomiler büyüdükçe talep artar,
/// fiyat yükselir, üreticiler kapasite ekler (bkz. `daily_update`).
pub fn update_market(market: &mut Market, trades: &[Trade]) {
    for r in 0..RESOURCE_COUNT {
        market.exports[r] = trades.iter().map(|t| t.exports[r]).sum();
        market.imports[r] = trades.iter().map(|t| t.imports[r]).sum();
        let prod: f64 = trades.iter().map(|t| t.production[r]).sum();
        let cons: f64 = trades.iter().map(|t| t.consumption[r]).sum();
        let base = Resource::ALL[r].base_price();
        if prod <= 0.0 || cons <= 0.0 {
            continue;
        }
        let target = (base * (cons / prod).powi(3)).clamp(base * 0.3, base * 4.0);
        market.price[r] += (target - market.price[r]) * 0.05;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;

    fn states() -> Vec<CountryState> {
        let d = sample();
        let mut s: Vec<_> = d
            .meta
            .iter()
            .zip(&d.inputs)
            .map(|(m, i)| derive_country(m, i))
            .collect();
        calibrate(&mut s);
        s
    }

    #[test]
    fn derivation_uses_data_and_fills_gaps() {
        let s = states();
        assert_eq!(s[0].gdp, 1e12);
        assert!((s[0].tax_rate - 0.20).abs() < 1e-9);
        assert!((s[0].production[Resource::Oil as usize] - 2000.0).abs() < 1e-9);
        assert_eq!(s[1].equipment.tanks, 1234.0); // veri
        assert!(s[1].equipment.fighters > 0.0); // türetilmiş
        assert_eq!(s[1].equipment.frigates, 0.0); // kıyısı yok → donanma yok
        // NE tahmininden (gdp_md) türetilen ülke
        assert_eq!(s[2].gdp, 100_000.0 * 1e6);
    }

    #[test]
    fn calibration_balances_world() {
        let s = states();
        for r in 0..RESOURCE_COUNT {
            let p: f64 = s.iter().map(|c| c.production[r]).sum();
            let c: f64 = s.iter().map(|c| c.consumption[r]).sum();
            assert!((p - c).abs() <= 1e-6 * p.max(1.0), "kaynak {r}: {p} vs {c}");
        }
    }

    #[test]
    fn a_year_stays_sane() {
        let mut s = states();
        let mut market = Market {
            price: Resource::ALL.map(|r| r.base_price()),
            ..Default::default()
        };
        for _ in 0..365 {
            let trades: Vec<_> = s
                .iter_mut()
                .map(|c| daily_update(c, &market.price, false))
                .collect();
            update_market(&mut market, &trades);
        }
        for c in &s {
            assert!(c.gdp.is_finite() && c.gdp > 0.0);
            assert!((0.0..=1.0).contains(&c.stability));
            assert!(
                c.inflation.is_finite() && c.inflation < 1.0,
                "{}: {}",
                c.iso3,
                c.inflation
            );
            let g = c.gdp / c.base.gdp;
            assert!((0.85..1.2).contains(&g), "{} GSYİH oranı {g}", c.iso3);
        }
        // Askeri fabrikası olan ülke teçhizat üretmiş olmalı
        assert!(s[0].equipment.fighters > states()[0].equipment.fighters);
        for (r, p) in market.price.iter().enumerate() {
            let base = Resource::ALL[r].base_price();
            assert!(*p > base * 0.5 && *p < base * 2.0);
        }
    }

    #[test]
    fn construction_completes() {
        let mut s = states();
        let price = Resource::ALL.map(|r| r.base_price());
        let before = s[0].civ_factories;
        s[0].construction.push(Construction {
            kind: FactoryKind::Civilian,
            days_left: 3,
        });
        for _ in 0..3 {
            daily_update(&mut s[0], &price, false);
        }
        assert_eq!(s[0].civ_factories, before + 1.0);
        assert!(s[0].construction.is_empty());
    }
}
