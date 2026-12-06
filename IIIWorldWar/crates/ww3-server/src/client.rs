//! İstemci: sunucuya bağlanır, kareleri/lobi olaylarını geri çağrıyla iletir, komut ve RPC gönderir.

use std::{
    collections::HashMap,
    io::{self, Write},
    net::{Shutdown, TcpStream, ToSocketAddrs},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, Ordering},
        mpsc::{Sender, channel},
    },
    thread,
    time::Duration,
};

use ww3_core::sim::Command;

use crate::proto::{self, Claim, Control, Hello, Lobby, RpcRequest, Welcome, kind};

#[derive(Debug)]
pub enum ServerEvent {
    Welcome(Welcome),
    Lobby(Lobby),
    /// Ham `WW3F/WW3U/WW3L/WW3E` karesi
    Frame(Vec<u8>),
    /// Sunucunun bildirdiği hata kodu (ör. `country_taken`, `server_full`)
    Error(String),
    /// Bağlantı kapandı (neden)
    Closed(String),
}

type Pending = Arc<Mutex<HashMap<u32, Sender<Vec<u8>>>>>;

pub struct NetClient {
    writer: Mutex<TcpStream>,
    pending: Pending,
    next_rpc: AtomicU32,
    closed: Arc<AtomicBool>,
}

impl NetClient {
    /// `addr`: "host:port" ya da yalnızca "host" (varsayılan port eklenir).
    pub fn connect(
        addr: &str,
        name: &str,
        data_hash: u64,
        on_event: impl Fn(ServerEvent) + Send + 'static,
    ) -> io::Result<Self> {
        let addr = if addr.contains(':') {
            addr.to_owned()
        } else {
            format!("{addr}:{}", proto::DEFAULT_PORT)
        };
        let target = addr
            .to_socket_addrs()?
            .next()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "adres çözülemedi"))?;
        let mut stream = TcpStream::connect_timeout(&target, Duration::from_secs(5))?;
        stream.set_nodelay(true)?;
        stream.set_write_timeout(Some(Duration::from_secs(10)))?;
        let hello = Hello {
            name: proto::clean_name(name),
            protocol: proto::PROTOCOL,
            data_hash,
        };
        stream.write_all(&proto::json_frame(kind::HELLO, &hello))?;

        let pending: Pending = Arc::default();
        let closed = Arc::new(AtomicBool::new(false));
        let mut reader = stream.try_clone()?;
        let (p, c) = (pending.clone(), closed.clone());
        thread::Builder::new()
            .name("ww3-net-rx".into())
            .spawn(move || {
                let why = loop {
                    match proto::read_frame(&mut reader, proto::MAX_FRAME) {
                        Ok((kind::FRAME, payload)) => on_event(ServerEvent::Frame(payload)),
                        Ok((kind::WELCOME, payload)) => {
                            if let Ok(w) = serde_json::from_slice(&payload) {
                                on_event(ServerEvent::Welcome(w));
                            }
                        }
                        Ok((kind::LOBBY, payload)) => {
                            if let Ok(l) = serde_json::from_slice(&payload) {
                                on_event(ServerEvent::Lobby(l));
                            }
                        }
                        Ok((kind::RPC_REPLY, payload)) if payload.len() >= 4 => {
                            let id = u32::from_le_bytes(payload[..4].try_into().unwrap());
                            if let Some(tx) =
                                p.lock().unwrap_or_else(|e| e.into_inner()).remove(&id)
                            {
                                let _ = tx.send(payload[4..].to_vec());
                            }
                        }
                        Ok((kind::ERROR, payload)) => on_event(ServerEvent::Error(
                            String::from_utf8_lossy(&payload).into_owned(),
                        )),
                        Ok(_) => {}
                        Err(e) => break e.to_string(),
                    }
                };
                let by_us = c.swap(true, Ordering::SeqCst);
                p.lock().unwrap_or_else(|e| e.into_inner()).clear(); // bekleyen RPC'ler hemen hata alsın
                on_event(ServerEvent::Closed(if by_us { "left".into() } else { why }));
            })?;
        Ok(Self {
            writer: Mutex::new(stream),
            pending,
            next_rpc: AtomicU32::new(1),
            closed,
        })
    }

    fn send(&self, bytes: &[u8]) -> io::Result<()> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(io::Error::new(
                io::ErrorKind::NotConnected,
                "bağlantı kapalı",
            ));
        }
        self.writer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .write_all(bytes)
    }

    pub fn claim(&self, country: Option<u16>) -> io::Result<()> {
        self.send(&proto::json_frame(kind::CLAIM, &Claim { country }))
    }

    pub fn command(&self, cmd: &Command) -> io::Result<()> {
        self.send(&proto::json_frame(kind::COMMAND, cmd))
    }

    pub fn control(&self, speed: Option<u8>, paused: Option<bool>) -> io::Result<()> {
        self.send(&proto::json_frame(
            kind::CONTROL,
            &Control { speed, paused },
        ))
    }

    /// İstek-yanıt (JSON gövde). Zaman aşımında ya da bağlantı koparsa hata.
    pub fn rpc(&self, req: &RpcRequest, timeout: Duration) -> io::Result<Vec<u8>> {
        let id = self.next_rpc.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = channel();
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, tx);
        let mut payload = id.to_le_bytes().to_vec();
        payload.extend_from_slice(&serde_json::to_vec(req).unwrap_or_default());
        if let Err(e) = self.send(&proto::frame(kind::RPC, &payload)) {
            self.pending
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id);
            return Err(e);
        }
        rx.recv_timeout(timeout).map_err(|_| {
            self.pending
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id);
            io::Error::new(io::ErrorKind::TimedOut, "sunucu yanıt vermedi")
        })
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    pub fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let _ = self
            .writer
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .shutdown(Shutdown::Both);
    }
}

impl Drop for NetClient {
    fn drop(&mut self) {
        self.close();
    }
}
