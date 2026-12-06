//! Gerçek Natural Earth verisiyle uçtan uca doğrulama.

use std::time::Instant;

use ww3_core::{CountryId, WorldMap};

const GEOJSON: &[u8] = include_bytes!("../../../data/geo/countries_50m.geojson");

#[test]
fn real_world_map_points() {
    let t = Instant::now();
    let map = WorldMap::from_geojson(GEOJSON, 4096, 2048).expect("harita üretilmeli");
    eprintln!(
        "4096x2048 raster: {:?}, {} ülke",
        t.elapsed(),
        map.countries.len()
    );

    let iso = |lon: f64, lat: f64| {
        map.country(map.country_at(lon, lat))
            .map(|c| c.iso3.as_str())
    };
    assert_eq!(iso(32.85, 39.93), Some("TUR")); // Ankara
    assert_eq!(iso(2.35, 48.86), Some("FRA")); // Paris
    assert_eq!(iso(-77.04, 38.90), Some("USA")); // Washington
    assert_eq!(iso(37.62, 55.75), Some("RUS")); // Moskova
    assert_eq!(iso(116.40, 39.90), Some("CHN")); // Pekin
    assert_eq!(iso(-47.88, -15.79), Some("BRA")); // Brasília
    assert_eq!(iso(-30.0, 30.0), None); // Atlas Okyanusu
    assert_eq!(map.country_at(-30.0, 30.0), CountryId::NONE);

    // Her ülke en az bir piksele sahip olmalı (seçilebilirlik garantisi).
    assert!(map.countries.iter().all(|c| c.pixel_count > 0));
    assert!(map.find_iso3("TUR").unwrap().coastal);
    assert!(!map.find_iso3("CHE").unwrap().coastal); // İsviçre
    assert!(!map.find_iso3("MNG").unwrap().coastal); // Moğolistan
    let tur = map.find_iso3("TUR").unwrap();
    assert_eq!(tur.localized_name("en"), "Turkey");
    assert_eq!(tur.localized_name("tr"), "Türkiye");
    assert_eq!(tur.localized_name("ru"), "Турция");
    assert_eq!(tur.localized_name("zh"), "土耳其");
    assert_eq!(tur.localized_name("ar"), "تركيا");
}
