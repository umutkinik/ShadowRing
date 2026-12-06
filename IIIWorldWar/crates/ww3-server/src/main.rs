//! Adanmış sunucu: `ww3-server [--port N] [--name AD] [--max-players N] [--data KLASÖR] [--save DOSYA]`
//!
//! İlk bağlanan oyuncu ev sahibi olur (hız / duraklatma onun elindedir).

use std::{path::PathBuf, process::ExitCode, sync::Arc};

use ww3_core::{
    WorldMap,
    data::GameData,
    nav::{NAV_H, NAV_W, NavGrid},
    save,
    sim::Simulation,
};
use ww3_server::{
    proto,
    server::{self, ServerConfig},
};

struct StderrLog;
impl log::Log for StderrLog {
    fn enabled(&self, m: &log::Metadata) -> bool {
        m.level() <= log::Level::Info
    }
    fn log(&self, r: &log::Record) {
        if self.enabled(r.metadata()) {
            eprintln!("[{}] {}", r.level(), r.args());
        }
    }
    fn flush(&self) {}
}

fn load(dir: &PathBuf) -> Result<GameData, String> {
    let read = |rel: &str| {
        std::fs::read(dir.join(rel)).map_err(|e| format!("{}: {e}", dir.join(rel).display()))
    };
    let text = |rel: &str| String::from_utf8(read(rel)?).map_err(|e| format!("{rel}: {e}"));
    let map = WorldMap::from_geojson(&read("geo/countries_50m.geojson")?, 4096, 2048)
        .map_err(|e| e.to_string())?;
    let nav = NavGrid::build(
        &map.ids,
        map.width,
        map.height,
        &read("terrain.bin")?,
        NAV_W,
        NAV_H,
        &map.countries,
    );
    let data = GameData::build(
        map.countries,
        &text("countries.json")?,
        &text("blocs.json")?,
        &[],
    )
    .map_err(|e| e.to_string())?
    .with_nav(nav);
    match text("cities.json") {
        Ok(json) => data.with_cities(&json).map_err(|e| e.to_string()),
        Err(_) => Ok(data),
    }
}

fn run() -> Result<(), String> {
    let mut cfg = ServerConfig::default();
    let mut data_dir = PathBuf::from("data");
    let mut save_file: Option<PathBuf> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = || args.next().ok_or_else(|| format!("{a} bir değer bekliyor"));
        match a.as_str() {
            "--port" => cfg.port = val()?.parse().map_err(|_| "geçersiz port")?,
            "--name" => cfg.name = val()?,
            "--max-players" => {
                cfg.max_players = val()?.parse().map_err(|_| "geçersiz oyuncu sayısı")?
            }
            "--data" => data_dir = val()?.into(),
            "--save" => save_file = Some(val()?.into()),
            "-h" | "--help" => {
                println!(
                    "ww3-server [--port {}] [--name AD] [--max-players 16] [--data data] [--save oyun.ww3save]",
                    proto::DEFAULT_PORT
                );
                return Ok(());
            }
            _ => return Err(format!("bilinmeyen argüman: {a}")),
        }
    }
    log::info!("veri yükleniyor: {}", data_dir.display());
    let data = Arc::new(load(&data_dir)?);
    let sim = match save_file {
        Some(p) => {
            let bytes = std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))?;
            let (_, state) = save::decode(&bytes).map_err(|e| e.to_string())?;
            Simulation::from_state(data, state)?
        }
        None => Simulation::new_game(data),
    };
    let handle = server::start(sim, cfg).map_err(|e| e.to_string())?;
    log::info!("hazır — port {} (durdurmak için Ctrl+C)", handle.port());
    loop {
        std::thread::park();
    }
}

fn main() -> ExitCode {
    let _ = log::set_logger(&StderrLog).map(|()| log::set_max_level(log::LevelFilter::Info));
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("hata: {e}");
            ExitCode::FAILURE
        }
    }
}
