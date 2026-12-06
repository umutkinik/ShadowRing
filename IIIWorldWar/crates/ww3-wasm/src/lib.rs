//! `ww3-core` simülasyonunun WebAssembly bağlaması.
//!
//! Masaüstü uygulaması simülasyonu Tauri sürecinde (Rust iş parçacığı) çalıştırır. Tarayıcı
//! önizlemesi (`npm run dev`) ve ileride web demosu ise **aynı Rust kodunu** bu crate üzerinden
//! çalıştırır; TypeScript tarafı iki arka ucu aynı arayüzle kullanır (`src/sim/backend.ts`).
//!
//! Derleme: `npm run build:wasm` (cargo → wasm32-unknown-unknown → wasm-bindgen → src/sim/wasm/)

use std::sync::Arc;

use wasm_bindgen::prelude::*;
use ww3_core::{
    CountryMeta,
    data::GameData,
    nav::{NAV_H, NAV_W, NavGrid},
    save,
    sim::{Command, Simulation, Speed},
    snapshot,
};

fn js_err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

#[wasm_bindgen]
pub struct WasmSim {
    sim: Simulation,
}

#[wasm_bindgen]
impl WasmSim {
    /// `meta_json`: harita ülke listesi (CountryMeta[]), diğerleri data/ dosyalarının içeriği.
    /// `ids`: ülke ID raster'ı (tarayıcıda zaten çözülmüş olan), `terrain`: data/terrain.bin.
    #[wasm_bindgen(constructor)]
    pub fn new(
        meta_json: &str,
        countries_json: &str,
        blocs_json: &str,
        ids: &[u16],
        id_width: u32,
        id_height: u32,
        terrain: &[u8],
        cities_json: &str,
    ) -> Result<WasmSim, JsError> {
        let meta: Vec<CountryMeta> = serde_json::from_str(meta_json).map_err(js_err)?;
        if ids.len() != (id_width * id_height) as usize || terrain.len() != (NAV_W * NAV_H) as usize
        {
            return Err(JsError::new("ID raster / terrain.bin boyutu hatalı"));
        }
        let nav = NavGrid::build(ids, id_width, id_height, terrain, NAV_W, NAV_H, &meta);
        let data = GameData::build(meta, countries_json, blocs_json, &[])
            .map_err(js_err)?
            .with_nav(nav);
        let data = if cities_json.is_empty() {
            data
        } else {
            data.with_cities(cities_json).map_err(js_err)?
        };
        Ok(Self {
            sim: Simulation::new_game(Arc::new(data)),
        })
    }

    /// Yeni oyun (aynı verilerle).
    #[wasm_bindgen(js_name = newGame)]
    pub fn new_game(&mut self) {
        self.sim = Simulation::new_game(self.sim.data.clone());
    }

    pub fn advance(&mut self, ticks: u32) {
        for _ in 0..ticks {
            self.sim.step();
        }
    }

    #[wasm_bindgen(js_name = flushCommands)]
    pub fn flush_commands(&mut self) {
        self.sim.flush_commands();
    }

    pub fn tick(&self) -> u32 {
        self.sim.state.tick
    }

    pub fn revision(&self) -> u32 {
        self.sim.revision()
    }

    /// `WW3F` ikili kare. speed: 1/2/4.
    pub fn snapshot(&self, speed: u8, paused: bool, with_countries: bool) -> Vec<u8> {
        let speed = match speed {
            2 => Speed::X2,
            4 => Speed::X4,
            _ => Speed::X1,
        };
        snapshot::encode(&self.sim, speed, paused, with_countries)
    }

    /// `WW3U` birim karesi; Fog of War oyuncunun gözünden.
    pub fn units(&self) -> Vec<u8> {
        snapshot::encode_units(&self.sim, self.sim.state.player)
    }

    /// `WW3L` kontrol + ikmal katmanı.
    pub fn layers(&self) -> Vec<u8> {
        snapshot::encode_layers(&self.sim, true).unwrap_or_default()
    }

    /// Katman sürümü (kontrol rev ‖ ikmal rev) — değişince `layers()` yeniden çekilir.
    #[wasm_bindgen(js_name = layersKey)]
    pub fn layers_key(&self) -> f64 {
        self.sim.state.control_rev as f64 * 4_294_967_296.0 + self.sim.supply_grid().1 as f64
    }

    /// `WW3E` olay karesi ya da boş dizi.
    #[wasm_bindgen(js_name = takeEvents)]
    pub fn take_events(&mut self) -> Vec<u8> {
        let ev = self.sim.take_events();
        if ev.is_empty() {
            Vec::new()
        } else {
            snapshot::encode_events(&ev)
        }
    }

    /// JSON komut (bkz. `Command`), örn. `{"type":"setTaxRate","country":3,"rate":0.2}`.
    pub fn command(&mut self, json: &str) -> Result<(), JsError> {
        let cmd: Command = serde_json::from_str(json).map_err(js_err)?;
        self.sim.queue(cmd);
        Ok(())
    }

    /// Ülke ayrıntısı (JSON) ya da boş dize.
    pub fn detail(&self, index: u32) -> String {
        self.sim
            .detail(index as usize)
            .and_then(|d| serde_json::to_string(&d).ok())
            .unwrap_or_default()
    }

    /// Oyuncunun savaş özeti (JSON dizi).
    #[wasm_bindgen(js_name = warSummary)]
    pub fn war_summary(&self, player: u32) -> String {
        serde_json::to_string(&self.sim.war_summary(player as u16)).unwrap_or_else(|_| "[]".into())
    }

    /// Diplomasi ekranı (JSON) ya da boş dize.
    pub fn diplomacy(&self, player: u32, target: u32) -> String {
        self.sim
            .diplomacy(player as u16, target as u16)
            .and_then(|d| serde_json::to_string(&d).ok())
            .unwrap_or_default()
    }

    #[wasm_bindgen(js_name = nuclearPreview)]
    pub fn nuclear_preview(&self, player: u32, cell: u32) -> String {
        serde_json::to_string(&self.sim.nuclear_preview(player as u16, cell)).unwrap_or_default()
    }

    /// Oyuncu hedefleri (JSON) ya da boş dize.
    pub fn objectives(&self, player: u32) -> String {
        self.sim
            .objectives(player as u16)
            .and_then(|d| serde_json::to_string(&d).ok())
            .unwrap_or_default()
    }

    #[wasm_bindgen(js_name = diplomacyOverview)]
    pub fn diplomacy_overview(&self, player: u32) -> String {
        self.sim
            .diplomacy_overview(player as u16)
            .and_then(|d| serde_json::to_string(&d).ok())
            .unwrap_or_default()
    }

    /// İlişki satırı (i8 → u8 olarak; JS tarafında Int8Array ile okunur).
    pub fn relations(&self, index: u32) -> Vec<u8> {
        self.sim
            .relations_row(index as usize)
            .into_iter()
            .map(|v| v as u8)
            .collect()
    }

    pub fn save(&self, name: &str, now_ms: f64) -> Result<Vec<u8>, JsError> {
        save::encode(&self.sim.state, name, now_ms).map_err(js_err)
    }

    pub fn load(&mut self, bytes: &[u8]) -> Result<(), JsError> {
        let (_, state) = save::decode(bytes).map_err(js_err)?;
        self.sim = Simulation::from_state(self.sim.data.clone(), state).map_err(js_err)?;
        Ok(())
    }

    /// Kayıt başlığı (JSON), gövdeyi açmadan.
    #[wasm_bindgen(js_name = saveHeader)]
    pub fn save_header(bytes: &[u8]) -> Result<String, JsError> {
        let h = save::read_header(bytes).map_err(js_err)?;
        serde_json::to_string(&h).map_err(js_err)
    }
}
