//! LAN keşfi: istemci UDP yayınıyla sorar (`WW3?`), sunucular JSON ile yanıtlar (`WW3!{…}`).

use std::{
    io,
    net::{Ipv4Addr, SocketAddr, UdpSocket},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::proto::DISCOVERY_PORT;

const QUERY: &[u8] = b"WW3?";
const REPLY: &[u8] = b"WW3!";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanInfo {
    /// Oturum kimliği (aynı sunucunun birden çok arayüzden gelen yanıtlarını tekilleştirir)
    pub id: u64,
    pub name: String,
    pub port: u16,
    pub players: u32,
    pub max_players: u32,
    pub protocol: u32,
    pub tick: u32,
}

/// Bulunan oyun: bağlanılacak adresle birlikte.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LanGame {
    pub address: String,
    #[serde(flatten)]
    pub info: LanInfo,
}

pub fn session_id() -> u64 {
    let t = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(1);
    t ^ (std::process::id() as u64).rotate_left(32)
}

/// Keşif yanıtlayıcısı. `info` `None` döndürünce (sunucu kapandı) iş parçacığı biter.
pub fn serve(info: impl Fn() -> Option<LanInfo> + Send + 'static) -> io::Result<()> {
    let sock = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, DISCOVERY_PORT))?;
    sock.set_read_timeout(Some(Duration::from_millis(500)))?;
    thread::Builder::new()
        .name("ww3-discovery".into())
        .spawn(move || {
            let mut buf = [0u8; 64];
            loop {
                let from = match sock.recv_from(&mut buf) {
                    Ok((n, from)) if &buf[..n] == QUERY => Some(from),
                    Ok(_) => None,
                    Err(e)
                        if matches!(
                            e.kind(),
                            io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
                        ) =>
                    {
                        None
                    }
                    Err(_) => return,
                };
                let Some(i) = info() else { return };
                if let Some(from) = from {
                    let mut out = REPLY.to_vec();
                    out.extend_from_slice(&serde_json::to_vec(&i).unwrap_or_default());
                    let _ = sock.send_to(&out, from);
                }
            }
        })?;
    Ok(())
}

/// Yerel ağdaki oyunları arar (`timeout` boyunca yanıt toplar).
pub fn discover(timeout: Duration) -> io::Result<Vec<LanGame>> {
    let sock = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))?;
    sock.set_broadcast(true)?;
    sock.set_read_timeout(Some(Duration::from_millis(100)))?;
    // Yayın bazı ağlarda engellidir; aynı makinedeki sunucu için geri döngü de denenir.
    let mut sent = false;
    for target in [Ipv4Addr::BROADCAST, Ipv4Addr::LOCALHOST] {
        sent |= sock
            .send_to(QUERY, SocketAddr::from((target, DISCOVERY_PORT)))
            .is_ok();
    }
    if !sent {
        return Err(io::Error::other("keşif sorgusu gönderilemedi"));
    }
    let mut games: Vec<LanGame> = Vec::new();
    let mut buf = [0u8; 2048];
    let end = Instant::now() + timeout;
    while Instant::now() < end {
        let Ok((n, from)) = sock.recv_from(&mut buf) else {
            continue;
        };
        if n <= REPLY.len() || &buf[..REPLY.len()] != REPLY {
            continue;
        }
        let Ok(info) = serde_json::from_slice::<LanInfo>(&buf[REPLY.len()..n]) else {
            continue;
        };
        let address = format!("{}:{}", from.ip(), info.port);
        match games.iter_mut().find(|g| g.info.id == info.id) {
            // Geri döngü yerine gerçek LAN adresini tercih et
            Some(g) if g.address.starts_with("127.") && !from.ip().is_loopback() => {
                g.address = address
            }
            Some(_) => {}
            None => games.push(LanGame { address, info }),
        }
    }
    games.sort_by(|a, b| a.info.name.cmp(&b.info.name));
    Ok(games)
}
