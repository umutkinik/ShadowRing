//! `.ww3save` kayıt dosyaları: `serde` + `bincode` + `zstd`.
//!
//! | ofset | içerik                                                        |
//! |-------|---------------------------------------------------------------|
//! | 0     | `b"WW3S"`                                                     |
//! | 4     | `u32` format sürümü                                            |
//! | 8     | `u32` başlık JSON uzunluğu (L)                                  |
//! | 12    | başlık JSON ([`SaveHeader`]) — listeleme için açmadan okunur    |
//! | 12+L  | zstd( bincode( [`GameState`] ) )                               |
//!
//! zstd için saf Rust `ruzstd` kullanılır: masaüstü ve WebAssembly aynı kod yolunu paylaşır,
//! çıktı standart zstd çerçevesidir (`zstd -d` ile açılabilir).

use std::io::Read;

use serde::{Deserialize, Serialize};

use crate::state::{GameDate, GameState};

pub const MAGIC: [u8; 4] = *b"WW3S";
/// 2: Faz 3 (birimler, savaşlar, kontrol ızgarası)
pub const FORMAT: u32 = 12;
pub const EXTENSION: &str = "ww3save";

#[derive(Debug, thiserror::Error)]
pub enum SaveError {
    #[error("kayıt dosyası değil (sihirli bayt yok)")]
    NotASave,
    #[error("desteklenmeyen kayıt sürümü: {0}")]
    Version(u32),
    #[error("kayıt bozuk: {0}")]
    Corrupt(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveHeader {
    pub name: String,
    /// Unix zaman damgası (ms)
    pub saved_at_ms: f64,
    pub tick: u32,
    pub date: GameDate,
    pub player_iso3: Option<String>,
    pub engine_version: String,
}

fn bincode_cfg() -> impl bincode::config::Config {
    bincode::config::standard()
}

pub fn encode(state: &GameState, name: &str, saved_at_ms: f64) -> Result<Vec<u8>, SaveError> {
    let header = SaveHeader {
        name: name.to_owned(),
        saved_at_ms,
        tick: state.tick,
        date: GameDate::from_tick(state.tick),
        player_iso3: state
            .player
            .and_then(|p| state.countries.get(p as usize))
            .map(|c| c.iso3.clone()),
        engine_version: crate::ENGINE_VERSION.to_owned(),
    };
    let header_json = serde_json::to_vec(&header).map_err(|e| SaveError::Corrupt(e.to_string()))?;
    let body = bincode::serde::encode_to_vec(state, bincode_cfg())
        .map_err(|e| SaveError::Corrupt(e.to_string()))?;
    let compressed = ruzstd::encoding::compress_to_vec(
        body.as_slice(),
        ruzstd::encoding::CompressionLevel::Fastest,
    );

    let mut out = Vec::with_capacity(12 + header_json.len() + compressed.len());
    out.extend_from_slice(&MAGIC);
    out.extend_from_slice(&FORMAT.to_le_bytes());
    out.extend_from_slice(&(header_json.len() as u32).to_le_bytes());
    out.extend_from_slice(&header_json);
    out.extend_from_slice(&compressed);
    Ok(out)
}

fn split(bytes: &[u8]) -> Result<(SaveHeader, &[u8]), SaveError> {
    if bytes.len() < 12 || bytes[0..4] != MAGIC {
        return Err(SaveError::NotASave);
    }
    let format = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
    if format != FORMAT {
        return Err(SaveError::Version(format));
    }
    let len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    let header_bytes = bytes
        .get(12..12 + len)
        .ok_or_else(|| SaveError::Corrupt("başlık kesik".into()))?;
    let header =
        serde_json::from_slice(header_bytes).map_err(|e| SaveError::Corrupt(e.to_string()))?;
    Ok((header, &bytes[12 + len..]))
}

/// Yalnızca başlığı okur (kayıt listesi için; gövde açılmaz).
pub fn read_header(bytes: &[u8]) -> Result<SaveHeader, SaveError> {
    split(bytes).map(|(h, _)| h)
}

pub fn decode(bytes: &[u8]) -> Result<(SaveHeader, GameState), SaveError> {
    let (header, body) = split(bytes)?;
    let mut raw = Vec::new();
    ruzstd::decoding::StreamingDecoder::new(body)
        .map_err(|e| SaveError::Corrupt(e.to_string()))?
        .read_to_end(&mut raw)
        .map_err(|e| SaveError::Corrupt(e.to_string()))?;
    let (state, _) = bincode::serde::decode_from_slice(&raw, bincode_cfg())
        .map_err(|e| SaveError::Corrupt(e.to_string()))?;
    Ok((header, state))
}

/// Dosya adı için güvenli hale getirir (yol ayırıcıları ve denetim karakterleri atılır).
pub fn sanitize_name(name: &str) -> String {
    let s: String = name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || " -_.()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let s = s.trim_matches('.').trim();
    let s: String = s.chars().take(64).collect();
    if s.is_empty() { "save".into() } else { s }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;
    use crate::sim::{Command, Simulation};
    use std::sync::Arc;

    #[test]
    fn roundtrip() {
        let mut sim = Simulation::new_game(Arc::new(sample()));
        sim.queue(Command::SetPlayer { country: 1 });
        for _ in 0..24 * 40 {
            sim.step();
        }
        let bytes = encode(&sim.state, "Test kaydı", 1_700_000_000_000.0).unwrap();
        let h = read_header(&bytes).unwrap();
        assert_eq!(h.name, "Test kaydı");
        assert_eq!(h.player_iso3.as_deref(), Some("BBB"));
        assert_eq!(h.date.month, 2);
        let (_, state) = decode(&bytes).unwrap();
        assert_eq!(state, sim.state);

        // Yüklenen durumdan devam eden simülasyon, kesintisiz olanla aynı sonucu vermeli.
        let mut resumed = Simulation::from_state(sim.data.clone(), state).unwrap();
        for _ in 0..24 * 10 {
            sim.step();
            resumed.step();
        }
        assert_eq!(sim.state, resumed.state);
    }

    #[test]
    fn rejects_garbage() {
        assert!(matches!(decode(b"nope"), Err(SaveError::NotASave)));
        let mut sim = Simulation::new_game(Arc::new(sample()));
        sim.step();
        let mut bytes = encode(&sim.state, "x", 0.0).unwrap();
        let n = bytes.len();
        bytes.truncate(n - 10);
        assert!(decode(&bytes).is_err());
    }

    #[test]
    fn names() {
        assert_eq!(sanitize_name("../../etc/passwd"), "_.._etc_passwd");
        assert_eq!(sanitize_name("  "), "save");
        assert_eq!(sanitize_name("Türkiye 2027"), "Türkiye 2027");
    }
}
