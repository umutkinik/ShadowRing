//! Simülasyon sürücüsü: `ww3-core::Simulation`'ı arka plan iş parçacığında gerçek zamana bağlar
//! ve her kareyi `tauri::ipc::Channel` üzerinden **ikili** (`WW3F`) olarak ön yüze akıtır.
//!
//! - Hız: 1x = 6 tick/sn (1 oyun günü 4 sn), 2x = 12, 4x = 24.
//! - Kare politikası: tick değiştiğinde 64 baytlık başlık; ülke verisi (≈31 KB) yalnızca
//!   revizyon değiştiğinde (günlük ekonomi güncellemesi ya da komut) eklenir.
//! - Komutlar kuyruğa alınır ve bir sonraki tick'te uygulanır; duraklatılmışken anında uygulanır.

use std::{
    sync::{Arc, Condvar, Mutex},
    thread,
    time::{Duration, Instant},
};

use tauri::ipc::{Channel, InvokeResponseBody};
use ww3_core::{
    data::GameData,
    sim::{Command, Simulation, Speed},
    snapshot,
};

/// Tek seferde en fazla işlenecek tick (takılmalarda "yakalama" sarmalını önler).
const MAX_CATCHUP_TICKS: u32 = 48;

struct Inner {
    sim: Option<Simulation>,
    speed: Speed,
    paused: bool,
    channel: Option<Channel<InvokeResponseBody>>,
    sent_revision: u32,
    sent_tick: u32,
    sent_flags: (u8, bool),
    force_full: bool,
    shutdown: bool,
}

pub struct SimHost {
    inner: Arc<(Mutex<Inner>, Condvar)>,
}

impl Default for SimHost {
    fn default() -> Self {
        let inner = Arc::new((
            Mutex::new(Inner {
                sim: None,
                speed: Speed::X1,
                paused: true,
                channel: None,
                sent_revision: 0,
                sent_tick: u32::MAX,
                sent_flags: (0, true),
                force_full: true,
                shutdown: false,
            }),
            Condvar::new(),
        ));
        let worker = inner.clone();
        thread::Builder::new()
            .name("ww3-sim".into())
            .spawn(move || run(worker))
            .expect("simülasyon iş parçacığı başlatılamadı");
        Self { inner }
    }
}

impl Drop for SimHost {
    fn drop(&mut self) {
        let (m, cv) = &*self.inner;
        if let Ok(mut g) = m.lock() {
            g.shutdown = true;
        }
        cv.notify_all();
    }
}

impl SimHost {
    fn with<R>(&self, f: impl FnOnce(&mut Inner) -> R) -> R {
        let (m, cv) = &*self.inner;
        let mut g = m.lock().unwrap_or_else(|p| p.into_inner());
        let r = f(&mut g);
        cv.notify_all();
        r
    }

    pub fn subscribe(&self, ch: Channel<InvokeResponseBody>) {
        self.with(|g| {
            g.channel = Some(ch);
            g.force_full = true;
        });
    }

    pub fn new_game(&self, data: Arc<GameData>) {
        self.with(|g| {
            g.sim = Some(Simulation::new_game(data));
            g.paused = true;
            g.force_full = true;
        });
    }

    pub fn replace(&self, sim: Simulation) {
        self.with(|g| {
            g.sim = Some(sim);
            g.paused = true;
            g.force_full = true;
        });
    }

    pub fn set_speed(&self, speed: Speed) {
        self.with(|g| g.speed = speed);
    }

    pub fn set_paused(&self, paused: bool) {
        self.with(|g| g.paused = paused);
    }

    pub fn command(&self, cmd: Command) -> Result<(), String> {
        self.with(|g| match g.sim.as_mut() {
            Some(s) => {
                s.queue(cmd);
                if g.paused {
                    s.flush_commands();
                }
                Ok(())
            }
            None => Err("aktif oyun yok".into()),
        })
    }

    /// Simülasyona salt-okur erişim (ayrıntı, ilişkiler, kayıt).
    pub fn read<R>(&self, f: impl FnOnce(&Simulation) -> R) -> Option<R> {
        self.with(|g| g.sim.as_ref().map(f))
    }
}

fn run(inner: Arc<(Mutex<Inner>, Condvar)>) {
    let (m, cv) = &*inner;
    let mut last = Instant::now();
    let mut carry = 0.0f64;
    loop {
        let mut g = m.lock().unwrap_or_else(|p| p.into_inner());
        if g.shutdown {
            return;
        }
        let running = g.sim.is_some() && !g.paused;
        if running {
            let now = Instant::now();
            let due = now.duration_since(last).as_secs_f64() * g.speed.ticks_per_second() + carry;
            last = now;
            let ticks = (due.floor() as u32).min(MAX_CATCHUP_TICKS);
            carry = if ticks == MAX_CATCHUP_TICKS { 0.0 } else { due - ticks as f64 };
            if let Some(sim) = g.sim.as_mut() {
                for _ in 0..ticks {
                    sim.step();
                }
            }
        } else {
            last = Instant::now();
            carry = 0.0;
        }
        emit(&mut g);

        let wait = if running {
            Duration::from_secs_f64((1.0 / g.speed.ticks_per_second()).min(1.0 / 30.0))
        } else {
            Duration::from_millis(250)
        };
        // Duraklatılmışken komut/abonelik gelince hemen uyan.
        let _ = cv.wait_timeout(g, wait);
    }
}

fn emit(g: &mut Inner) {
    let flags = (g.speed.code(), g.paused);
    let (frame, tick, revision) = {
        let (Some(sim), Some(_)) = (g.sim.as_ref(), g.channel.as_ref()) else { return };
        let full = g.force_full || sim.revision() != g.sent_revision;
        if !full && sim.state.tick == g.sent_tick && flags == g.sent_flags {
            return;
        }
        (snapshot::encode(sim, g.speed, g.paused, full), sim.state.tick, sim.revision())
    };
    let sent = g.channel.as_ref().is_some_and(|ch| ch.send(InvokeResponseBody::Raw(frame)).is_ok());
    if !sent {
        // Ön yüz yeniden yüklendi / pencere kapandı: abonelik düşer, yeni abonelik bekle.
        g.channel = None;
        return;
    }
    g.sent_tick = tick;
    g.sent_revision = revision;
    g.sent_flags = flags;
    g.force_full = false;
}
