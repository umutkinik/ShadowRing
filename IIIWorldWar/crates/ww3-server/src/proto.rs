//! Tel protokolü: `| u32 LE uzunluk | u8 tür | yük |` (uzunluk = tür + yük).
//!
//! Sık ve büyük veri (kareler) ham ikili `WW3F/WW3U/WW3L/WW3E` olarak, seyrek veri JSON olarak taşınır.

use std::io::{self, Read, Write};

use serde::{Deserialize, Serialize};
use ww3_core::data::GameData;

pub const PROTOCOL: u32 = 1;
pub const DEFAULT_PORT: u16 = 47625;
pub const DISCOVERY_PORT: u16 = 47624;
/// Tek çerçeve üst sınırı (bozuk/kötü niyetli uzunlukları reddetmek için).
pub const MAX_FRAME: usize = 16 << 20;
/// İstemciden gelen çerçeveler küçüktür; sunucu daha sıkı sınır uygular.
pub const MAX_CLIENT_FRAME: usize = 256 << 10;

pub mod kind {
    // İstemci → sunucu
    pub const HELLO: u8 = 1;
    pub const CLAIM: u8 = 2;
    pub const COMMAND: u8 = 3;
    pub const CONTROL: u8 = 4;
    pub const RPC: u8 = 5;
    // Sunucu → istemci
    pub const WELCOME: u8 = 64;
    pub const LOBBY: u8 = 65;
    pub const FRAME: u8 = 66;
    pub const RPC_REPLY: u8 = 67;
    pub const ERROR: u8 = 68;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    pub name: String,
    pub protocol: u32,
    /// Ülke listesinin özeti: farklı harita/mod ile bağlanmayı engeller.
    pub data_hash: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Claim {
    pub country: Option<u16>,
}

/// Oyun hızı / duraklatma (yalnızca ev sahibi).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Control {
    pub speed: Option<u8>,
    pub paused: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum RpcRequest {
    Detail { index: u16 },
    Relations { index: u16 },
    WarSummary { player: u16 },
    Diplomacy { player: u16, target: u16 },
    DiplomacyOverview { player: u16 },
    Objectives { player: u16 },
    NuclearPreview { player: u16, cell: u32 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Welcome {
    pub client_id: u32,
    pub host: bool,
    pub server_name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerInfo {
    pub id: u32,
    pub name: String,
    pub country: Option<u16>,
    pub host: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lobby {
    pub players: Vec<PlayerInfo>,
    pub max_players: u32,
}

/// Hazır çerçeve baytları (yazıcı iş parçacığına kuyruklanır).
pub fn frame(kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(5 + payload.len());
    out.extend_from_slice(&((payload.len() + 1) as u32).to_le_bytes());
    out.push(kind);
    out.extend_from_slice(payload);
    out
}

pub fn json_frame<T: Serialize>(kind: u8, value: &T) -> Vec<u8> {
    frame(kind, &serde_json::to_vec(value).unwrap_or_default())
}

pub fn write_frame(w: &mut impl Write, kind: u8, payload: &[u8]) -> io::Result<()> {
    w.write_all(&frame(kind, payload))
}

pub fn read_frame(r: &mut impl Read, max: usize) -> io::Result<(u8, Vec<u8>)> {
    let mut len = [0u8; 4];
    r.read_exact(&mut len)?;
    let len = u32::from_le_bytes(len) as usize;
    if len == 0 || len > max {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("geçersiz çerçeve uzunluğu: {len}"),
        ));
    }
    let mut buf = vec![0u8; len];
    r.read_exact(&mut buf)?;
    let kind = buf[0];
    buf.remove(0);
    Ok((kind, buf))
}

/// Ülke listesi + ızgara boyutunun FNV-1a özeti.
pub fn data_hash(data: &GameData) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |bytes: &[u8]| {
        for &b in bytes {
            h ^= b as u64;
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
    };
    for m in &data.meta {
        eat(m.iso3.as_bytes());
        eat(b"|");
    }
    eat(&(data.nav.as_ref().map(|n| n.len()).unwrap_or(0) as u64).to_le_bytes());
    h
}

/// Oyuncu adını temizler (denetim karakterleri yok, en çok 24 karakter).
pub fn clean_name(name: &str) -> String {
    let s: String = name.chars().filter(|c| !c.is_control()).take(24).collect();
    let s = s.trim().to_owned();
    if s.is_empty() { "Player".into() } else { s }
}
