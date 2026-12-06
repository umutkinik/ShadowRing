//! Statik oyun verisi: `data/countries.json`, `data/blocs.json` ve mod yamaları.
//!
//! Tüm alanlar isteğe bağlıdır; eksikler [`crate::economy::derive_country`] ile türetilir.
//! Mod'lar aynı şemada **kısmi** JSON belgeleri sağlar ve temel veriye derinlemesine
//! birleştirilir (nesneler alan alan, diğer değerler üzerine yazılır). Böylece bir mod
//! yalnızca `{"countries": {"TUR": {"military": {"tanks": 3000}}}}` yazarak tek bir değeri değiştirebilir.

use std::{collections::BTreeMap, sync::Arc};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::country::CountryMeta;
use crate::nav::NavGrid;

#[derive(Debug, thiserror::Error)]
pub enum DataError {
    #[error("veri dosyası ayrıştırılamadı ({file}): {source}")]
    Json {
        file: String,
        source: serde_json::Error,
    },
    #[error("desteklenmeyen veri formatı ({file}): {format}")]
    Format { file: String, format: u32 },
}

/// World Bank göstergeleri (bkz. tools/data/build_countries.py). Yüzdeler 0–100 ölçeğindedir.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EconomyInput {
    pub gdp_usd: Option<f64>,
    pub population: Option<f64>,
    pub gdp_growth_pct: Option<f64>,
    pub inflation_pct: Option<f64>,
    pub tax_revenue_pct_gdp: Option<f64>,
    pub debt_pct_gdp: Option<f64>,
    pub military_spending_pct_gdp: Option<f64>,
    pub military_personnel: Option<f64>,
    pub industry_pct_gdp: Option<f64>,
    pub manufacturing_pct_gdp: Option<f64>,
    pub agriculture_pct_gdp: Option<f64>,
    pub oil_rents_pct_gdp: Option<f64>,
    pub gas_rents_pct_gdp: Option<f64>,
    pub mineral_rents_pct_gdp: Option<f64>,
    pub population_growth_pct: Option<f64>,
    pub arable_land_ha: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ResourceInput {
    pub oil_kbd: Option<f64>,
    pub gas_bcm_year: Option<f64>,
    pub rare_earth_t_year: Option<f64>,
    pub steel_mt_year: Option<f64>,
    pub food_mt_year: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct MilitaryInput {
    pub tanks: Option<f64>,
    pub afv: Option<f64>,
    pub artillery: Option<f64>,
    pub fighters: Option<f64>,
    pub attack_helicopters: Option<f64>,
    pub drones: Option<f64>,
    pub air_defense: Option<f64>,
    pub carriers: Option<f64>,
    pub destroyers: Option<f64>,
    pub frigates: Option<f64>,
    pub submarines: Option<f64>,
    pub ballistic_missiles: Option<f64>,
    pub hypersonic: Option<f64>,
    pub nuclear_warheads: Option<f64>,
    pub cyber: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct CountryInput {
    pub economy: EconomyInput,
    pub resources: ResourceInput,
    pub military: MilitaryInput,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct CountriesFile {
    pub format: u32,
    pub countries: BTreeMap<String, CountryInput>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BlocKind {
    #[default]
    Political,
    Military,
    Economic,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BlocInput {
    #[serde(default)]
    pub kind: BlocKind,
    pub members: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct BlocsFile {
    pub format: u32,
    pub blocs: BTreeMap<String, BlocInput>,
    /// `[blokA, blokB, ilişki]`
    pub rivalries: Vec<(String, String, i32)>,
    /// `[ISO3, ISO3, ilişki]` (simetrik)
    pub relations: Vec<(String, String, i32)>,
}

/// Çözülmüş blok: üyeler harita sırasına göre ülke indeksleri (0 tabanlı).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Bloc {
    pub id: String,
    pub kind: BlocKind,
    pub members: Vec<u16>,
}

/// Simülasyonun ihtiyaç duyduğu tüm statik veri. Ülke sırası = harita ID sırası − 1.
#[derive(Debug, Clone)]
pub struct GameData {
    pub meta: Vec<CountryMeta>,
    pub inputs: Vec<CountryInput>,
    pub blocs: Vec<Bloc>,
    /// Her ülkenin üye olduğu blok indeksleri.
    pub country_blocs: Vec<Vec<u16>>,
    /// Başlangıç ilişkileri, `n*n`, satır-öncelikli, −100…100.
    pub initial_relations: Vec<i8>,
    /// Aynı askeri blokta (NATO, KGAÖ, KİK…) mı? `n*n`.
    pub military_allies: Vec<bool>,
    /// Yol bulma ızgarası (Faz 3). Yoksa askeri sistem devre dışıdır (yalnızca ekonomi).
    pub nav: Option<Arc<NavGrid>>,
    /// Şehirler (zafer puanı, şehir savunması). `with_cities` ile yüklenir; yoksa boş.
    pub cities: Vec<City>,
    /// Hücre → `cities` indeksi
    pub city_at: BTreeMap<u32, u32>,
    /// Ülke başına toplam zafer puanı
    pub country_vp: Vec<u32>,
}

/// Şehir: ele geçirilmesi teslimiyete götüren stratejik hedef.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct City {
    pub name: String,
    /// Asıl sahibi (ülke indeksi)
    pub country: u16,
    pub cell: u32,
    pub lon: f32,
    pub lat: f32,
    pub pop: u32,
    pub capital: bool,
    /// Zafer puanı: başkent 5 · ≥ 5 Mn 3 · ≥ 1 Mn 2 · diğer 1
    pub vp: u8,
}

#[derive(Debug, Clone, Deserialize)]
struct CityInput {
    name: String,
    #[serde(default)]
    iso3: String,
    lon: f32,
    lat: f32,
    #[serde(default)]
    pop: u32,
    #[serde(default)]
    capital: bool,
    #[serde(default = "one")]
    vp: u8,
}

fn one() -> u8 {
    1
}

#[derive(Debug, Clone, Deserialize)]
struct CitiesFile {
    cities: Vec<CityInput>,
}

/// `patch`'i `base` üzerine derinlemesine uygular.
pub fn merge_json(base: &mut Value, patch: &Value) {
    match (base, patch) {
        (Value::Object(b), Value::Object(p)) => {
            for (k, v) in p {
                merge_json(b.entry(k.clone()).or_insert(Value::Null), v);
            }
        }
        (b, p) => *b = p.clone(),
    }
}

fn parse_value(file: &str, text: &str) -> Result<Value, DataError> {
    serde_json::from_str(text).map_err(|source| DataError::Json {
        file: file.into(),
        source,
    })
}

impl GameData {
    /// `countries_json` ve `blocs_json` temel dosyalardır; `mods` sırasıyla uygulanan
    /// `(ad, countries_yaması, blocs_yaması)` üçlüleridir.
    pub fn build(
        meta: Vec<CountryMeta>,
        countries_json: &str,
        blocs_json: &str,
        mods: &[(String, Option<String>, Option<String>)],
    ) -> Result<Self, DataError> {
        let mut countries_v = parse_value("countries.json", countries_json)?;
        let mut blocs_v = parse_value("blocs.json", blocs_json)?;
        for (name, c, b) in mods {
            if let Some(c) = c {
                merge_json(
                    &mut countries_v,
                    &parse_value(&format!("{name}/countries.json"), c)?,
                );
            }
            if let Some(b) = b {
                merge_json(
                    &mut blocs_v,
                    &parse_value(&format!("{name}/blocs.json"), b)?,
                );
            }
        }
        let countries: CountriesFile =
            serde_json::from_value(countries_v).map_err(|source| DataError::Json {
                file: "countries.json".into(),
                source,
            })?;
        let blocs_file: BlocsFile =
            serde_json::from_value(blocs_v).map_err(|source| DataError::Json {
                file: "blocs.json".into(),
                source,
            })?;
        for (file, f) in [
            ("countries.json", countries.format),
            ("blocs.json", blocs_file.format),
        ] {
            if f > 1 {
                return Err(DataError::Format {
                    file: file.into(),
                    format: f,
                });
            }
        }

        let index: BTreeMap<&str, u16> = meta
            .iter()
            .enumerate()
            .map(|(i, m)| (m.iso3.as_str(), i as u16))
            .collect();
        let n = meta.len();
        let inputs = meta
            .iter()
            .map(|m| {
                countries
                    .countries
                    .get(&m.iso3)
                    .cloned()
                    .unwrap_or_default()
            })
            .collect();

        let mut blocs = Vec::new();
        let mut country_blocs = vec![Vec::new(); n];
        for (id, b) in &blocs_file.blocs {
            let members: Vec<u16> = b
                .members
                .iter()
                .filter_map(|iso| index.get(iso.as_str()).copied())
                .collect();
            for &m in &members {
                country_blocs[m as usize].push(blocs.len() as u16);
            }
            blocs.push(Bloc {
                id: id.clone(),
                kind: b.kind,
                members,
            });
        }

        // Başlangıç ilişkileri: ortak bloklar + rakip bloklar + ikili ayarlar.
        let mut rel = vec![0i32; n * n];
        for b in &blocs {
            let bonus = match b.kind {
                BlocKind::Military => 50,
                BlocKind::Economic => 20,
                BlocKind::Political => 15,
            };
            for &a in &b.members {
                for &c in &b.members {
                    if a != c {
                        rel[a as usize * n + c as usize] += bonus;
                    }
                }
            }
        }
        let bloc_idx = |id: &str| blocs.iter().position(|b| b.id == id);
        for (a, b, v) in &blocs_file.rivalries {
            let (Some(a), Some(b)) = (bloc_idx(a), bloc_idx(b)) else {
                continue;
            };
            for &x in &blocs[a].members {
                for &y in &blocs[b].members {
                    if x != y {
                        rel[x as usize * n + y as usize] += v;
                        rel[y as usize * n + x as usize] += v;
                    }
                }
            }
        }
        for (a, b, v) in &blocs_file.relations {
            let (Some(&a), Some(&b)) = (index.get(a.as_str()), index.get(b.as_str())) else {
                continue;
            };
            rel[a as usize * n + b as usize] = *v;
            rel[b as usize * n + a as usize] = *v;
        }
        for i in 0..n {
            rel[i * n + i] = 100;
        }
        let initial_relations = rel.into_iter().map(|v| v.clamp(-100, 100) as i8).collect();
        let mut military_allies = vec![false; n * n];
        for b in blocs.iter().filter(|b| b.kind == BlocKind::Military) {
            for &a in &b.members {
                for &c in &b.members {
                    military_allies[a as usize * n + c as usize] = true;
                }
            }
        }

        Ok(Self {
            meta,
            inputs,
            blocs,
            country_blocs,
            initial_relations,
            military_allies,
            nav: None,
            cities: Vec::new(),
            city_at: BTreeMap::new(),
            country_vp: vec![0; n],
        })
    }

    /// Yol bulma ızgarasını ekler (`NavGrid::build`). Askeri sistemi etkinleştirir.
    pub fn with_nav(mut self, nav: NavGrid) -> Self {
        assert_eq!(
            nav.country_cells.len(),
            self.meta.len(),
            "ızgara ülke sayısı uyuşmuyor"
        );
        self.nav = Some(Arc::new(nav));
        self
    }

    /// Şehirleri yükler (`data/cities.json`). `with_nav`'dan SONRA çağrılmalıdır: her şehir ızgara
    /// hücresine oturtulur, ülkesi hücrenin asıl sahibinden alınır ve başkent şehirleri ızgaradaki
    /// başkent hücresini gerçek konumuna taşır.
    pub fn with_cities(mut self, json: &str) -> Result<Self, DataError> {
        let file: CitiesFile = serde_json::from_str(json).map_err(|source| DataError::Json {
            file: "cities.json".into(),
            source,
        })?;
        let Some(nav) = self.nav.as_mut() else {
            return Ok(self);
        };
        let mut cities: Vec<City> = Vec::new();
        let mut city_at: BTreeMap<u32, u32> = BTreeMap::new();
        let index: BTreeMap<&str, u16> = self
            .meta
            .iter()
            .enumerate()
            .map(|(i, m)| (m.iso3.as_str(), i as u16))
            .collect();
        for c in file.cities {
            let hint = index.get(c.iso3.as_str()).copied();
            // Kıyı şehirleri su hücresine düşebilir: en yakın kara hücresi (tercihen kendi ülkesinin)
            let at = nav.cell_at(c.lon, c.lat);
            let cell = std::iter::once(at)
                .chain(nav.neighbors8(at).map(|(x, _)| x))
                .filter(|&x| nav.home[x as usize] != 0)
                .min_by_key(|&x| {
                    (
                        hint.is_some_and(|h| nav.home[x as usize] != h + 1),
                        x != at,
                        x,
                    )
                });
            let Some(cell) = cell else { continue };
            let country = nav.home[cell as usize] - 1;
            // Veri başka ülke diyorsa (sınır kasabası yanlış hücrede) atla
            if hint.is_some_and(|h| h != country) {
                continue;
            }
            let city = City {
                name: c.name,
                country,
                cell,
                lon: c.lon,
                lat: c.lat,
                pop: c.pop,
                capital: c.capital,
                vp: c.vp.clamp(1, 9),
            };
            match city_at.get(&cell) {
                // Aynı hücrede iki şehir: daha değerlisi kalır
                Some(&i) if cities[i as usize].vp >= city.vp => {}
                Some(&i) => cities[i as usize] = city,
                None => {
                    city_at.insert(cell, cities.len() as u32);
                    cities.push(city);
                }
            }
        }
        let mut vp = vec![0u32; self.meta.len()];
        for c in &cities {
            vp[c.country as usize] += c.vp as u32;
        }
        // Başkent hücresini gerçek başkent şehrine taşı (ızgara henüz paylaşılmadıysa)
        if let Some(nav) = Arc::get_mut(nav) {
            for c in cities.iter().filter(|c| c.capital) {
                nav.capital[c.country as usize] = Some(c.cell);
            }
        }
        self.cities = cities;
        self.city_at = city_at;
        self.country_vp = vp;
        Ok(self)
    }

    /// Hücredeki şehir (varsa).
    pub fn city(&self, cell: u32) -> Option<&City> {
        self.city_at.get(&cell).map(|&i| &self.cities[i as usize])
    }

    pub fn len(&self) -> usize {
        self.meta.len()
    }

    pub fn is_empty(&self) -> bool {
        self.meta.is_empty()
    }

    pub fn index_of(&self, iso3: &str) -> Option<usize> {
        self.meta.iter().position(|m| m.iso3 == iso3)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::country::CountryId;

    pub fn meta(iso: &str, i: u16, coastal: bool) -> CountryMeta {
        CountryMeta {
            id: CountryId(i + 1),
            iso3: iso.into(),
            iso2: String::new(),
            name: iso.into(),
            names: Default::default(),
            name_long: iso.into(),
            continent: "Europe".into(),
            subregion: "Test".into(),
            pop_est: 10e6,
            gdp_md: 100_000.0,
            label: [0.0, 0.0],
            bbox: [0.0, 0.0, 1.0, 1.0],
            pixel_count: 100,
            coastal,
        }
    }

    pub const COUNTRIES: &str = r#"{"format":1,"countries":{
        "AAA":{"economy":{"gdp_usd":1e12,"population":5e7,"tax_revenue_pct_gdp":20,"military_spending_pct_gdp":2},
               "resources":{"oil_kbd":2000}},
        "BBB":{"economy":{"gdp_usd":5e11,"population":3e7},"military":{"tanks":1234}}
    }}"#;
    pub const BLOCS: &str = r#"{"format":1,
        "blocs":{"WEST":{"kind":"military","members":["AAA","CCC"]},"EAST":{"kind":"military","members":["BBB"]}},
        "rivalries":[["WEST","EAST",-45]],
        "relations":[["AAA","BBB",-90]]}"#;

    pub fn sample() -> GameData {
        let metas = vec![
            meta("AAA", 0, true),
            meta("BBB", 1, false),
            meta("CCC", 2, true),
        ];
        GameData::build(metas, COUNTRIES, BLOCS, &[]).unwrap()
    }

    #[test]
    fn builds_blocs_and_relations() {
        let d = sample();
        assert_eq!(d.blocs.len(), 2);
        let n = d.len();
        let r = |a: usize, b: usize| d.initial_relations[a * n + b];
        assert_eq!(r(0, 1), -90); // ikili ayar blok etkisinin üzerine yazar
        assert_eq!(r(0, 2), 50); // aynı askeri blok
        assert_eq!(r(2, 1), -45); // rakip bloklar
        assert_eq!(r(1, 1), 100);
        assert_eq!(d.country_blocs[0], vec![1]); // BTreeMap sırası: EAST=0, WEST=1
    }

    #[test]
    fn mods_merge_deeply() {
        let metas = vec![
            meta("AAA", 0, true),
            meta("BBB", 1, false),
            meta("CCC", 2, true),
        ];
        let m = vec![(
            "test-mod".to_string(),
            Some(r#"{"countries":{"BBB":{"military":{"drones":77}}}}"#.to_string()),
            None,
        )];
        let d = GameData::build(metas, COUNTRIES, BLOCS, &m).unwrap();
        assert_eq!(d.inputs[1].military.drones, Some(77.0));
        assert_eq!(d.inputs[1].military.tanks, Some(1234.0)); // korunur
        assert_eq!(d.inputs[1].economy.gdp_usd, Some(5e11));
    }

    #[test]
    fn bad_json_reports_file() {
        let e = GameData::build(vec![], "{", BLOCS, &[]).unwrap_err();
        assert!(e.to_string().contains("countries.json"));
    }
}
