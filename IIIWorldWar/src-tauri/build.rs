use std::{env, fs, path::PathBuf};

fn main() {
    if env::var_os("CARGO_FEATURE_STEAM").is_some() {
        steam_redist();
    }
    tauri_build::build()
}

/// Steamworks yeniden dağıtılabilir kitaplığını (`steamworks-sys` crate'iyle gelir) ikilinin yanına
/// ve paketleme için `steam-redist/` klasörüne kopyalar; ikili kitaplığı kendi klasöründe arar.
fn steam_redist() {
    let os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let (dir, file) = match os.as_str() {
        "macos" => ("osx", "libsteam_api.dylib"),
        "windows" => ("win64", "steam_api64.dll"),
        _ => ("linux64", "libsteam_api.so"),
    };
    let home = env::var_os("CARGO_HOME").map(PathBuf::from).or_else(|| {
        env::var_os("HOME")
            .or_else(|| env::var_os("USERPROFILE"))
            .map(|h| PathBuf::from(h).join(".cargo"))
    });
    let found = home.and_then(|h| {
        let mut hits: Vec<PathBuf> = fs::read_dir(h.join("registry/src"))
            .ok()?
            .flatten()
            .flat_map(|reg| fs::read_dir(reg.path()).into_iter().flatten().flatten())
            .filter(|e| {
                e.file_name()
                    .to_string_lossy()
                    .starts_with("steamworks-sys-")
            })
            .map(|e| {
                e.path()
                    .join("lib/steam/redistributable_bin")
                    .join(dir)
                    .join(file)
            })
            .filter(|p| p.exists())
            .collect();
        hits.sort();
        hits.pop()
    });
    let Some(src) = found else {
        println!(
            "cargo:warning=Steam kitaplığı ({file}) bulunamadı; ikilinin yanına elle kopyalayın"
        );
        return;
    };
    // Paketleme (tauri.steam.*.conf.json bu yolu kullanır)
    let redist = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap()).join("steam-redist");
    let _ = fs::create_dir_all(&redist);
    let _ = fs::copy(&src, redist.join(file));
    // Geliştirme: target/<profil>/ (OUT_DIR = target/<profil>/build/<paket>/out)
    if let Some(profile_dir) = PathBuf::from(env::var("OUT_DIR").unwrap())
        .ancestors()
        .nth(3)
    {
        let _ = fs::copy(&src, profile_dir.join(file));
    }
    match os.as_str() {
        "linux" => println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN"),
        "macos" => {
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path");
            println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
        }
        _ => {}
    }
}
