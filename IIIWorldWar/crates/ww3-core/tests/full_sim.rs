//! Gerçek veriyle (242 ülke) uzun simülasyon: denge, determinizm ve performans.

use std::{sync::Arc, time::Instant};

use ww3_core::{
    WorldMap,
    data::GameData,
    save,
    sim::{Command, Simulation},
    state::{Resource, TICKS_PER_DAY},
};

const GEOJSON: &[u8] = include_bytes!("../../../data/geo/countries_50m.geojson");
const COUNTRIES: &str = include_str!("../../../data/countries.json");
const BLOCS: &str = include_str!("../../../data/blocs.json");

fn data() -> Arc<GameData> {
    let map = WorldMap::from_geojson(GEOJSON, 1024, 512).unwrap();
    Arc::new(GameData::build(map.countries, COUNTRIES, BLOCS, &[]).unwrap())
}

#[test]
fn two_years_of_real_world() {
    let data = data();
    let mut sim = Simulation::new_game(data.clone());
    let tur = data.index_of("TUR").unwrap();
    let usa = data.index_of("USA").unwrap();
    let n = data.len();

    // Başlangıç değerleri gerçek veriden gelmeli.
    let s0 = sim.state.countries[usa].clone();
    assert!(s0.gdp > 2.5e13, "ABD GSYİH {}", s0.gdp);
    assert_eq!(s0.equipment.carriers, 11.0);
    assert_eq!(
        sim.state.countries[data.index_of("RUS").unwrap()]
            .equipment
            .nuclear_warheads,
        5580.0
    );
    let rel = sim.relations_row(usa);
    assert!(rel[data.index_of("GBR").unwrap()] > 50);
    assert!(rel[data.index_of("RUS").unwrap()] < -50);
    assert!(rel[tur] > 0, "NATO müttefiki");

    sim.queue(Command::SetPlayer {
        country: tur as u16,
    });
    sim.queue(Command::BuildFactory {
        country: tur as u16,
        kind: ww3_core::state::FactoryKind::Civilian,
    });
    let t = Instant::now();
    let days = 730;
    for _ in 0..days * TICKS_PER_DAY {
        sim.step();
    }
    let el = t.elapsed();
    eprintln!(
        "{days} gün / {n} ülke: {el:?} ({:.2} ms/gün)",
        el.as_secs_f64() * 1000.0 / days as f64
    );
    assert!(el.as_secs_f64() < 20.0);

    let d = sim.date();
    assert_eq!((d.year, d.month, d.day), (2028, 12, 31)); // 2028 artık yıl
    for c in &sim.state.countries {
        let g = c.gdp / c.base.gdp;
        assert!(
            c.gdp.is_finite() && (0.7..1.5).contains(&g),
            "{}: GSYİH oranı {g:.3}",
            c.iso3
        );
        assert!(
            c.inflation.is_finite() && c.inflation < 1.5,
            "{}: enflasyon {}",
            c.iso3,
            c.inflation
        );
        assert!(
            c.stockpile.iter().all(|v| v.is_finite() && *v >= 0.0),
            "{} stok",
            c.iso3
        );
    }
    for (i, p) in sim.state.market.price.iter().enumerate() {
        let b = Resource::ALL[i].base_price();
        eprintln!("fiyat[{i}] = {:.2}x", p / b);
        assert!(*p > b * 0.5 && *p < b * 3.0);
    }
    let t1 = &sim.state.countries[tur];
    eprintln!(
        "TUR: GSYİH {:.0} mlr$ (×{:.3}), enfl {:.1}%, istikrar {:.2}, sivil fab {} (başl. {}), tank {:.0}",
        t1.gdp / 1e9,
        t1.gdp / t1.base.gdp,
        t1.inflation * 100.0,
        t1.stability,
        t1.civ_factories,
        t1.base.civ_factories,
        t1.equipment.tanks
    );
    assert!(t1.civ_factories >= t1.base.civ_factories + 1.0);

    // Kayıt → yükleme → aynı gelecek
    let bytes = save::encode(&sim.state, "test", 0.0).unwrap();
    eprintln!("kayıt boyutu: {} KB", bytes.len() / 1024);
    let (_, st) = save::decode(&bytes).unwrap();
    let mut b = Simulation::from_state(data, st).unwrap();
    for _ in 0..TICKS_PER_DAY * 30 {
        sim.step();
        b.step();
    }
    assert_eq!(sim.state, b.state);
}
