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
    #[wasm_bindgen(constructor)]
    pub fn new(meta_json: &str, countries_json: &str, blocs_json: &str) -> Result<WasmSim, JsError> {
        let meta: Vec<CountryMeta> = serde_json::from_str(meta_json).map_err(js_err)?;
        let data = GameData::build(meta, countries_json, blocs_json, &[]).map_err(js_err)?;
        Ok(Self { sim: Simulation::new_game(Arc::new(data)) })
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

    /// JSON komut (bkz. `Command`), örn. `{"type":"setTaxRate","country":3,"rate":0.2}`.
    pub fn command(&mut self, json: &str) -> Result<(), JsError> {
        let cmd: Command = serde_json::from_str(json).map_err(js_err)?;
        self.sim.queue(cmd);
        Ok(())
    }

    /// Ülke ayrıntısı (JSON) ya da boş dize.
    pub fn detail(&self, index: u32) -> String {
        self.sim.detail(index as usize).and_then(|d| serde_json::to_string(&d).ok()).unwrap_or_default()
    }

    /// İlişki satırı (i8 → u8 olarak; JS tarafında Int8Array ile okunur).
    pub fn relations(&self, index: u32) -> Vec<u8> {
        self.sim.relations_row(index as usize).into_iter().map(|v| v as u8).collect()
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
