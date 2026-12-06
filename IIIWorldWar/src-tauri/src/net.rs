//! Çok oyunculu oturum: gömülü sunucu (ev sahibi) + istemci bağlantısı.
//!
//! Uzak oturumdayken sunucudan gelen ikili kareler, tek oyunculu sürücünün kullandığı **aynı**
//! `Channel`'a aktarılır; ön yüz için kare kaynağı fark etmez. Lobi olayları Tauri olayıyla gider.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use serde::{Serialize, de::DeserializeOwned};
use tauri::{
    AppHandle, Emitter,
    ipc::{Channel, InvokeResponseBody},
};
use ww3_core::{data::GameData, sim::Simulation};
use ww3_server::{
    client::{NetClient, ServerEvent},
    proto::{self, RpcRequest},
    server::{self, ServerConfig, ServerHandle},
};

const RPC_TIMEOUT: Duration = Duration::from_secs(5);

type SharedChannel = Arc<Mutex<Option<Channel<InvokeResponseBody>>>>;

#[derive(Default)]
pub struct NetState {
    server: Mutex<Option<ServerHandle>>,
    client: Mutex<Option<Arc<NetClient>>>,
    channel: SharedChannel,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub hosting: bool,
    pub port: u16,
}

fn guard<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl NetState {
    pub fn set_channel(&self, ch: Channel<InvokeResponseBody>) {
        *guard(&self.channel) = Some(ch);
    }

    /// Etkin uzak bağlantı (yoksa tek oyunculu).
    pub fn client(&self) -> Option<Arc<NetClient>> {
        guard(&self.client)
            .as_ref()
            .filter(|c| !c.is_closed())
            .cloned()
    }

    /// Ev sahibiysek sunucudaki simülasyona salt-okur erişim (kayıt için).
    pub fn read_server<R>(&self, f: impl FnOnce(&Simulation) -> R) -> Option<R> {
        guard(&self.server).as_ref().map(|s| s.read(f))
    }

    pub fn leave(&self) {
        if let Some(c) = guard(&self.client).take() {
            c.close();
        }
        if let Some(s) = guard(&self.server).take() {
            s.shutdown();
        }
    }

    fn connect(
        &self,
        app: &AppHandle,
        addr: &str,
        name: &str,
        data: &GameData,
    ) -> Result<(), String> {
        let channel = self.channel.clone();
        let app = app.clone();
        let client = NetClient::connect(addr, name, proto::data_hash(data), move |ev| match ev {
            ServerEvent::Frame(bytes) => {
                if let Some(ch) = guard(&channel).as_ref() {
                    let _ = ch.send(InvokeResponseBody::Raw(bytes));
                }
            }
            ServerEvent::Welcome(w) => {
                let _ = app.emit("mp:welcome", w);
            }
            ServerEvent::Lobby(l) => {
                let _ = app.emit("mp:lobby", l);
            }
            ServerEvent::Error(e) => {
                let _ = app.emit("mp:error", e);
            }
            ServerEvent::Closed(why) => {
                let _ = app.emit("mp:closed", why);
            }
        })
        .map_err(|e| e.to_string())?;
        *guard(&self.client) = Some(Arc::new(client));
        Ok(())
    }

    pub fn host(
        &self,
        app: &AppHandle,
        data: Arc<GameData>,
        name: &str,
        port: u16,
    ) -> Result<Session, String> {
        self.leave();
        let cfg = ServerConfig {
            name: name.to_owned(),
            port,
            max_players: 16,
            discovery: true,
        };
        let handle =
            server::start(Simulation::new_game(data.clone()), cfg).map_err(|e| e.to_string())?;
        let port = handle.port();
        *guard(&self.server) = Some(handle);
        if let Err(e) = self.connect(app, &format!("127.0.0.1:{port}"), name, &data) {
            self.leave();
            return Err(e);
        }
        Ok(Session {
            hosting: true,
            port,
        })
    }

    pub fn join(
        &self,
        app: &AppHandle,
        data: &GameData,
        addr: &str,
        name: &str,
    ) -> Result<Session, String> {
        self.leave();
        self.connect(app, addr.trim(), name, data)?;
        Ok(Session {
            hosting: false,
            port: 0,
        })
    }
}

/// Uzak RPC → tipli değer (`null` → `T::default()` benzeri için `Option` kullanın).
pub fn rpc<T: DeserializeOwned>(client: &NetClient, req: RpcRequest) -> Result<T, String> {
    let bytes = client.rpc(&req, RPC_TIMEOUT).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}
