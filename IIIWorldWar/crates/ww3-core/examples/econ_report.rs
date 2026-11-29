//! Ekonomi denge raporu: seçili ülkelerin bütçe/hazine/borç seyri (barış ve savaş).
//! Kullanım: cargo run --release -p ww3-core --example econ_report

use std::sync::Arc;

use ww3_core::{
    WorldMap,
    data::GameData,
    nav::{NAV_H, NAV_W, NavGrid},
    sim::{Command, Simulation},
    state::{Resource, TICKS_PER_DAY},
};

const GEOJSON: &[u8] = include_bytes!("../../../data/geo/countries_50m.geojson");
const COUNTRIES: &str = include_str!("../../../data/countries.json");
const BLOCS: &str = include_str!("../../../data/blocs.json");
const TERRAIN: &[u8] = include_bytes!("../../../data/terrain.bin");
const CITIES: &str = include_str!("../../../data/cities.json");

fn row(sim: &Simulation, iso: &str) {
    let i = sim.data.index_of(iso).unwrap();
    let c = &sim.state.countries[i];
    let b = &c.budget;
    let y = 365.0 / c.gdp * 100.0;
    let oil = Resource::Oil as usize;
    let days = if c.consumption[oil] > 0.0 { c.stockpile[oil] / (c.consumption[oil] * c.gdp / c.base.gdp) } else { f64::NAN };
    println!(
        "  {iso} gsyih {:>7.0}Mr büyüme {:>5.1}% | denge {:>6.2}% (vergi {:>5.1} ihr {:>4.1} ask {:>4.1} sos {:>5.1} ith {:>4.1} faiz {:>4.1} inş {:>3.1}) | hazine {:>5.1}% borç {:>5.0}% enf {:>4.1}% ist {:>3.0}% petrol {:>4.0}g",
        c.gdp / 1e9,
        c.growth * 100.0,
        b.balance() * y,
        b.tax_income * y,
        b.exports * y,
        b.military * y,
        b.social * y,
        b.imports * y,
        b.interest * y,
        b.construction * y,
        c.treasury / c.gdp * 100.0,
        c.debt / c.gdp * 100.0,
        c.inflation * 100.0,
        c.stability * 100.0,
        days,
    );
}

fn main() {
    let map = WorldMap::from_geojson(GEOJSON, 4096, 2048).unwrap();
    let nav = NavGrid::build(&map.ids, map.width, map.height, TERRAIN, NAV_W, NAV_H, &map.countries);
    let data = Arc::new(GameData::build(map.countries, COUNTRIES, BLOCS, &[]).unwrap().with_nav(nav).with_cities(CITIES).unwrap());
    let list = ["USA", "CHN", "RUS", "TUR", "DEU", "SAU", "IND", "SYR", "JPN", "NGA"];
    for war in [false, true] {
        let mut sim = Simulation::new_game(data.clone());
        sim.queue(Command::SetAiAggression { value: 0.0 });
        if war {
            let iso = |s: &str| data.index_of(s).unwrap() as u16;
            sim.queue(Command::DeclareWar { country: iso("TUR"), target: iso("SYR") });
            sim.queue(Command::DeclareWar { country: iso("RUS"), target: iso("UKR") });
        }
        println!("=== {} ===", if war { "SAVAŞ (TUR→SYR, RUS→UKR)" } else { "BARIŞ" });
        for day in 0..=730 {
            if [1, 90, 365, 730].contains(&day) {
                println!("gün {day}");
                for iso in list {
                    row(&sim, iso);
                }
            }
            for _ in 0..TICKS_PER_DAY {
                sim.step();
            }
        }
        let d = &sim.state.diplomacy;
        let cnt = |k| d.pacts.iter().filter(|p| p.kind == k).count();
        use ww3_core::diplomacy::PactKind as K;
        println!("paktlar: ittifak {}, saldırmazlık {}, garanti {}", cnt(K::Alliance), cnt(K::NonAggression), cnt(K::Guarantee));
        // Garantilerin tümü + ilk 14 diğer pakt
        let shown = d.pacts.iter().filter(|p| p.kind == K::Guarantee).chain(d.pacts.iter().filter(|p| p.kind != K::Guarantee).take(14));
        for p in shown {
            println!("   {:?} {} – {} (gün {})", p.kind, sim.state.countries[p.a as usize].iso3, sim.state.countries[p.b as usize].iso3, p.since / 24);
        }
        // Dünya özeti
        let n = sim.state.countries.len() as f64;
        let deficit = sim.state.countries.iter().filter(|c| c.budget.balance() < 0.0).count() as f64;
        let broke = sim.state.countries.iter().filter(|c| c.treasury <= 0.0).count() as f64;
        let debt: f64 = sim.state.countries.iter().map(|c| c.debt).sum::<f64>() / sim.state.countries.iter().map(|c| c.gdp).sum::<f64>();
        println!("dünya: açık veren %{:.0}, hazinesi boş %{:.0}, borç/GSYİH %{:.0}, petrol fiyatı {:.1}", deficit / n * 100.0, broke / n * 100.0, debt * 100.0, sim.state.market.price[Resource::Oil as usize]);
    }
}
