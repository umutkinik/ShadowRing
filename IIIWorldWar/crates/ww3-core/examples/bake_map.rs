//! Tarayıcı önizlemesi (`npm run dev`, Tauri dışı) için haritayı önceden pişirir.
//!
//! Tauri uygulaması aynı `WorldMap::from_geojson` fonksiyonunu çalışma anında çağırır ve
//! sonucu ikili IPC ile gönderir; tarayıcı ise bu komutun ürettiği gzip'li dosyayı okur.
//! Böylece iki yol da **aynı Rust kodundan** beslenir.
//!
//! cargo run -p ww3-core --example bake_map --release

use std::{fs, io::Write, path::PathBuf};

use flate2::{Compression, write::GzEncoder};
use ww3_core::WorldMap;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let src = fs::read(root.join("data/geo/countries_50m.geojson"))?;
    let map = WorldMap::from_geojson(&src, 4096, 2048)?;

    let out = root.join("public/map");
    fs::create_dir_all(&out)?;
    let mut gz = GzEncoder::new(Vec::new(), Compression::best());
    gz.write_all(&map.encode_raster())?;
    fs::write(out.join("world.ww3map.gz"), gz.finish()?)?;
    fs::write(
        out.join("countries.json"),
        serde_json::to_vec(&map.countries)?,
    )?;
    println!("{} ülke → {}", map.countries.len(), out.display());
    Ok(())
}
