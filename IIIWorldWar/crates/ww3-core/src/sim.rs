//! Sabit adımlı simülasyon. 1 tick = 1 oyun saati; ekonomi günde bir (24 tick'te bir) güncellenir.
//!
//! Gerçek zamana bağlama (hız, duraklatma) **sürücünün** işidir: Tauri'de bir arka plan
//! iş parçacığı, tarayıcıda WASM döngüsü, çevrimiçi modda yetkili sunucu (Faz 4). Hepsi aynı
//! `step()` fonksiyonunu çağırır → deterministik ve her ortamda birebir aynı sonuç.
//!
//! Oyuncu eylemleri [`Command`] olarak kuyruğa alınır ve bir sonraki tick'in başında uygulanır
//! (çok oyunculu modda sunucu aynı kuyruğu tüm istemcilerin komutlarıyla doldurur).

use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::ai;
use crate::combat::{self, Ctx};
use crate::data::GameData;
use crate::economy::{self, Trade};
use crate::logistics;
use crate::military::{self, Army, Stance, Unit, UnitKind};
use crate::nav::{Domain, NavGrid, PathRequest};
use crate::state::*;
use crate::war::{self, GameEvent};

#[cfg(feature = "parallel")]
use rayon::prelude::*;

/// Simülasyon hızları (gerçek saniye başına tick).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Speed {
    #[default]
    X1,
    X2,
    X4,
}

impl Speed {
    pub const fn ticks_per_second(self) -> f64 {
        match self {
            Speed::X1 => 6.0, // 1 oyun günü = 4 sn
            Speed::X2 => 12.0,
            Speed::X4 => 24.0,
        }
    }
    pub const fn code(self) -> u8 {
        match self {
            Speed::X1 => 1,
            Speed::X2 => 2,
            Speed::X4 => 4,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    SetPlayer {
        country: u16,
    },
    ClearPlayer,
    SetTaxRate {
        country: u16,
        rate: f64,
    },
    SetMilitaryBudget {
        country: u16,
        pct: f64,
    },
    BuildFactory {
        country: u16,
        kind: FactoryKind,
    },
    CancelConstruction {
        country: u16,
        index: u32,
    },
    // ---- Faz 3 ----
    /// Birlikleri hedef hücreye gönder (yol A* ile bulunur; ulaşılamazsa yok sayılır).
    MoveUnits {
        country: u16,
        units: Vec<u32>,
        cell: u32,
    },
    StopUnits {
        country: u16,
        units: Vec<u32>,
    },
    /// Muharebe taktiği (dengeli / taarruz / siper).
    SetTactic {
        country: u16,
        units: Vec<u32>,
        tactic: crate::military::Tactic,
    },
    /// Çatışmadaki birliklerin hedefine topçu ateşi ya da hava saldırısı çağırır.
    FireSupport {
        country: u16,
        units: Vec<u32>,
        air: bool,
    },
    /// Seçili birimleri en yakın iyi ikmalli bölgeye çeker.
    Resupply {
        country: u16,
        units: Vec<u32>,
    },
    /// Envanter + insan gücünden yeni birim (başkentte / limanda).
    Recruit {
        country: u16,
        kind: UnitKind,
    },
    DeclareWar {
        country: u16,
        target: u16,
    },
    /// Ateşkes teklifi: hedef yapay zekâ ise kabul edip etmeyeceğine karar verir.
    ProposePeace {
        country: u16,
        target: u16,
    },
    SetAiAggression {
        value: f32,
    },
    /// Diplomatik eylem (bkz. `diplomacy::DiploAction`).
    Diplo {
        country: u16,
        target: u16,
        action: crate::diplomacy::DiploAction,
    },
    CancelTraining {
        country: u16,
        index: u32,
    },
    /// Orduyu yapay zekâ yönetsin (oyuncu yine de elle emir verebilir).
    SetAutoCommand {
        country: u16,
        on: bool,
    },
    /// Yapay zekâdan gelen teklife yanıt.
    AnswerOffer {
        country: u16,
        from: u16,
        accept: bool,
    },
    /// Birlikleri orduya bağla (`army = 0`: ordudan çıkar). Ordu yoksa oluşturulur.
    AssignArmy {
        country: u16,
        units: Vec<u32>,
        army: u8,
    },
    SetArmyStance {
        country: u16,
        army: u8,
        stance: Stance,
    },
    SetAirMission {
        country: u16,
        army: u8,
        mission: crate::military::AirMission,
    },
    /// Seferberlik düzeyi (tam seferberlik yalnızca savaşta)
    SetMobilization {
        country: u16,
        level: Mobilization,
    },
    SetProductionFocus {
        country: u16,
        focus: ProductionFocus,
    },
    /// Araştırma başlat (dal: 0 kara · 1 hava · 2 deniz · 3 sanayi · 4 füze savunması)
    StartResearch {
        country: u16,
        branch: u8,
    },
    /// Bekleyen olayda seçenek (0 ya da 1)
    ChooseEvent {
        country: u16,
        option: u8,
    },
    /// Barış konferansı kararı (yalnızca galip).
    PeaceTerms {
        country: u16,
        loser: u16,
        terms: crate::peace::Terms,
    },
    /// Nükleer saldırı (hedef: ızgara hücresi)
    NuclearStrike {
        country: u16,
        cell: u32,
    },
}

impl Command {
    /// Komutu veren ülke (sunucu, istemcinin yalnızca kendi ülkesine emir verdiğini doğrular).
    /// `None`: oturum düzeyi komut (oyuncu atama, yapay zekâ ayarı) — çok oyunculuda yalnızca sunucu/ev sahibi.
    pub fn actor(&self) -> Option<u16> {
        match self {
            Command::SetTaxRate { country, .. }
            | Command::SetMilitaryBudget { country, .. }
            | Command::BuildFactory { country, .. }
            | Command::CancelConstruction { country, .. }
            | Command::MoveUnits { country, .. }
            | Command::StopUnits { country, .. }
            | Command::Resupply { country, .. }
            | Command::SetTactic { country, .. }
            | Command::FireSupport { country, .. }
            | Command::Recruit { country, .. }
            | Command::DeclareWar { country, .. }
            | Command::ProposePeace { country, .. }
            | Command::Diplo { country, .. }
            | Command::CancelTraining { country, .. }
            | Command::SetAutoCommand { country, .. }
            | Command::AnswerOffer { country, .. }
            | Command::AssignArmy { country, .. }
            | Command::SetArmyStance { country, .. }
            | Command::SetAirMission { country, .. }
            | Command::SetMobilization { country, .. }
            | Command::SetProductionFocus { country, .. }
            | Command::StartResearch { country, .. }
            | Command::ChooseEvent { country, .. }
            | Command::PeaceTerms { country, .. }
            | Command::NuclearStrike { country, .. } => Some(*country),
            Command::SetPlayer { .. } | Command::ClearPlayer | Command::SetAiAggression { .. } => {
                None
            }
        }
    }
}

pub const MAX_CONSTRUCTION: usize = 6;
/// Aynı anda eğitilebilecek birim sayısı.
pub const MAX_TRAINING: usize = 5;
/// Gerekçesiz savaş ilanının bedeli.
pub const SURPRISE_WAR_STABILITY: f64 = 0.08;
pub const SURPRISE_WAR_RELATIONS: i32 = 12;
pub const TAX_RANGE: (f64, f64) = (0.05, 0.60);
pub const MIL_RANGE: (f64, f64) = (0.0, 0.25);

pub struct Simulation {
    pub data: Arc<GameData>,
    pub state: GameState,
    queue: Vec<Command>,
    /// Her günlük güncellemede veya komut uygulamasında artar (anlık görüntü önbelleği için).
    revision: u32,
    /// Türetilmiş savaş matrisi (`n*n`), savaşlar değişince yeniden kurulur.
    at_war: Vec<bool>,
    /// Bu tick çözülecek yol istekleri: (birim kimliği, istek)
    pending_paths: Vec<(u32, PathRequest)>,
    events: Vec<GameEvent>,
    /// Oyuncunun ikmal alanı (0–255), günlük; "İkmal" harita modu için.
    supply_grids: Vec<(u16, Vec<u8>)>,
    supply_rev: u32,
    /// Çok oyunculu: `state.player` dışındaki insan oyuncular (kayda yazılmaz; sunucu belirler).
    humans: Vec<u16>,
    /// İnsanlar arası bekleyen ateşkes teklifleri (teklif eden, hedef).
    peace_offers: Vec<(u16, u16)>,
    /// Ülke başına abluka oranı (günlük türetilir)
    blockade: Vec<f32>,
    /// Bu tick oyuncu emriyle yol isteyen birlikler (yol yoksa çıkarma denenir)
    player_moves: Vec<(u32, u32)>,
}

impl Simulation {
    /// Verilerden yeni oyun (1 Ocak 2027).
    pub fn new_game(data: Arc<GameData>) -> Self {
        let mut countries: Vec<CountryState> = data
            .meta
            .iter()
            .zip(&data.inputs)
            .map(|(m, i)| economy::derive_country(m, i))
            .collect();
        economy::calibrate(&mut countries);
        let state = GameState {
            tick: 0,
            player: None,
            countries,
            market: Market {
                price: Resource::ALL.map(|r| r.base_price()),
                ..Default::default()
            },
            relations: data.initial_relations.clone(),
            seed: 0x5757_3333,
            units: Vec::new(),
            next_unit_id: 1,
            wars: Vec::new(),
            next_war_id: 1,
            controller: data
                .nav
                .as_ref()
                .map(|n| n.home.clone())
                .unwrap_or_default(),
            control_rev: 1,
            ai_aggression: 0.35,
            diplomacy: crate::diplomacy::Diplomacy {
                influence: vec![crate::diplomacy::START_INFLUENCE; data.len()],
                ..Default::default()
            },
            training: Vec::new(),
            auto_command: Vec::new(),
            armies: Vec::new(),
            objectives: Vec::new(),
            conferences: Vec::new(),
            annexed: Vec::new(),
            puppets: Vec::new(),
            tension: 15.0, // 2027 dünyası sakin başlamaz
            tension_level: 0,
            nuked: Vec::new(),
            retaliations: Vec::new(),
            transits: Vec::new(),
            raid_acc: Vec::new(),
            pending_events: Vec::new(),
            event_cooldown: Vec::new(),
            sanctions: Vec::new(),
        };
        let mut sim = Self::wrap(data, state);
        sim.deploy_initial_forces();
        sim
    }

    fn wrap(data: Arc<GameData>, state: GameState) -> Self {
        let at_war = war::war_matrix(&state.wars, data.len());
        Self {
            data,
            state,
            queue: Vec::new(),
            revision: 1,
            at_war,
            pending_paths: Vec::new(),
            events: Vec::new(),
            supply_grids: Vec::new(),
            humans: Vec::new(),
            peace_offers: Vec::new(),
            blockade: Vec::new(),
            player_moves: Vec::new(),
            supply_rev: 0,
        }
    }

    /// Başlangıç kuvvetleri: aktif personel ve envanterden birimler kurulur ve konuşlandırılır.
    fn deploy_initial_forces(&mut self) {
        let Some(nav) = self.data.nav.clone() else {
            return;
        };
        let n = self.data.len();
        for i in 0..n {
            if nav.country_cells[i].is_empty() {
                continue;
            }
            let kinds = military::initial_force(&self.state.countries[i]);
            let hostile: Vec<u16> = nav.neighbors[i]
                .iter()
                .copied()
                .filter(|&j| self.state.relations[i * n + j as usize] <= -50)
                .collect();
            let land = kinds.iter().filter(|k| k.domain() == Domain::Land).count();
            let mut cells = military::deployment_cells(&nav, i, &hostile, land).into_iter();
            let capital = nav.capital[i].unwrap_or(nav.country_cells[i][0]);
            let port = nav.ports[i]
                .iter()
                .copied()
                .min_by_key(|&p| (nav.octile(p, capital), p));
            for kind in kinds {
                let cell = match kind.domain() {
                    Domain::Land => cells.next().unwrap_or(capital),
                    Domain::Air => capital,
                    Domain::Naval => match port {
                        Some(p) => p,
                        None => continue,
                    },
                };
                let got = military::consume(&mut self.state.countries[i], kind, 1.0, true);
                if got < 0.5 {
                    continue;
                }
                self.spawn(i as u16, kind, cell, got as f32, 0.9);
            }
        }
    }

    fn spawn(&mut self, owner: u16, kind: UnitKind, cell: u32, strength: f32, org: f32) -> u32 {
        let id = self.state.next_unit_id;
        self.state.next_unit_id += 1;
        self.state.units.push(Unit {
            id,
            owner,
            kind,
            cell,
            path: Vec::new(),
            progress: 0.0,
            strength,
            org,
            supply: 1.0,
            experience: 0.0,
            engaged: None,
            retreating: false,
            army: 0,
            tactic: Default::default(),
            ability_ready: 0,
        });
        id
    }

    /// Simülasyonda biriken olayları boşaltır (sürücü arayüze iletir).
    pub fn take_events(&mut self) -> Vec<GameEvent> {
        std::mem::take(&mut self.events)
    }

    pub fn at_war(&self, a: u16, b: u16) -> bool {
        self.at_war
            .get(a as usize * self.data.len() + b as usize)
            .copied()
            .unwrap_or(false)
    }

    /// Oyuncunun ikmal alanı ve sürümü.
    pub fn supply_grid(&self) -> (Option<&[u8]>, u32) {
        (
            self.state.player.and_then(|p| self.supply_grid_for(p)),
            self.supply_rev,
        )
    }

    /// Belirli bir insan oyuncunun ikmal alanı.
    pub fn supply_grid_for(&self, country: u16) -> Option<&[u8]> {
        self.supply_grids
            .iter()
            .find(|(c, _)| *c == country)
            .map(|(_, g)| g.as_slice())
    }

    /// Çok oyunculu oturumdaki insan oyuncular (yapay zekâ bu ülkeleri yönetmez).
    pub fn set_humans(&mut self, humans: Vec<u16>) {
        self.humans = humans;
    }

    /// `state.player` + çok oyunculu insanlar.
    pub fn human_list(&self) -> Vec<u16> {
        let mut v = self.humans.clone();
        if let Some(p) = self.state.player {
            if !v.contains(&p) {
                v.push(p);
            }
        }
        v
    }

    pub fn is_human(&self, c: u16) -> bool {
        self.state.player == Some(c) || self.humans.contains(&c)
    }

    fn rebuild_war_matrix(&mut self) {
        self.at_war = war::war_matrix(&self.state.wars, self.data.len());
    }

    /// Kayıttan yüklenmiş durumla simülasyon. Ülke listesi verilerle uyuşmalıdır.
    pub fn from_state(data: Arc<GameData>, state: GameState) -> Result<Self, String> {
        if state.countries.len() != data.len()
            || state
                .countries
                .iter()
                .zip(&data.meta)
                .any(|(c, m)| c.iso3 != m.iso3)
        {
            return Err("kayıt, yüklü harita/veri ile uyumsuz (ülke listesi farklı)".into());
        }
        if let Some(nav) = &data.nav {
            if state.controller.len() != nav.len() {
                return Err("kayıt, yüklü harita ızgarasıyla uyumsuz".into());
            }
        }
        Ok(Self::wrap(data, state))
    }

    pub fn revision(&self) -> u32 {
        self.revision
    }

    pub fn date(&self) -> GameDate {
        GameDate::from_tick(self.state.tick)
    }

    pub fn queue(&mut self, cmd: Command) {
        self.queue.push(cmd);
    }

    /// Bir tick ilerlet.
    pub fn step(&mut self) {
        let cmds = std::mem::take(&mut self.queue);
        if !cmds.is_empty() {
            for c in cmds {
                self.apply(c);
            }
            self.revision = self.revision.wrapping_add(1);
        }
        if let Some(nav) = self.data.nav.clone() {
            self.military_tick(&nav);
        }
        self.state.tick += 1;
        if self.state.tick % TICKS_PER_DAY == 0 {
            crate::diplomacy::daily(&mut self.state, &mut self.events);
            let humans = self.human_list();
            crate::diplomacy::ai_offers(&mut self.state, &self.data, &humans, &mut self.events);
            crate::diplomacy::ai_pacts(&mut self.state, &self.data, &humans, &mut self.events);
            crate::objectives::daily(&mut self.state, &mut self.events);
            if let Some(nav) = self.data.nav.clone() {
                self.military_daily(&nav);
            }
            self.daily();
            self.revision = self.revision.wrapping_add(1);
        }
    }

    /// Saatlik askeri adım: yapay zekâ planı → toplu A* → hareket → muharebe.
    fn military_tick(&mut self, nav: &NavGrid) {
        let data = self.data.clone();
        // Otomatik komutaya devredilen insan orduları da yapay zekâca yönetilir.
        if self.state.tick % ai::PLAN_INTERVAL_TICKS == 0 {
            let ctx = Ctx {
                data: &data,
                nav,
                at_war: &self.at_war,
            };
            // Yapay zekâ ülkeleri ve otomatik komutadaki oyuncular saldırır; diğer oyuncu birlikleri
            // ordusunun duruşuna uyar (ordusuz / elle duruş → dokunulmaz).
            let humans: Vec<u16> = self
                .human_list()
                .into_iter()
                .filter(|c| !self.state.auto_command.contains(c))
                .collect();
            let armies = &self.state.armies;
            let stance = |u: &Unit| {
                if !humans.contains(&u.owner) {
                    Stance::Attack
                } else if u.army == 0 {
                    Stance::Manual
                } else {
                    armies
                        .iter()
                        .find(|a| a.owner == u.owner && a.id == u.army)
                        .map(|a| a.stance)
                        .unwrap_or_default()
                }
            };
            for o in ai::plan(&self.state, &ctx, &stance) {
                let u = &self.state.units[o.unit];
                let req = PathRequest {
                    start: u.cell,
                    goal: o.goal,
                    domain: u.kind.domain(),
                    owner: u.owner,
                    max_expand: 40_000,
                };
                self.pending_paths.push((u.id, req));
            }
        }
        self.resolve_paths(nav);
        let ctx = Ctx {
            data: &data,
            nav,
            at_war: &self.at_war,
        };
        let mut captured = Vec::new();
        combat::movement(&mut self.state, &ctx, &mut captured);
        // Başkent düştü mü? (hücre bu tick'te el değiştirdiyse)
        for &(cell, by) in &captured {
            let home = nav.home[cell as usize];
            if home != 0
                && home != by + 1
                && nav.capital[home as usize - 1] == Some(cell)
                && self.state.controller[cell as usize] == by + 1
            {
                self.events.push(GameEvent::CapitalCaptured {
                    by,
                    country: home - 1,
                });
            } else if let Some(&ci) = data.city_at.get(&cell) {
                let city = &data.cities[ci as usize];
                if city.vp >= 2
                    && !city.capital
                    && self.state.controller[cell as usize] == by + 1
                    && city.country != by
                {
                    let _ = ci;
                    self.events.push(GameEvent::CityCaptured {
                        by,
                        country: city.country,
                        city: cell,
                    });
                }
            }
        }
        combat::combat(&mut self.state, &ctx);
        if !self.state.transits.is_empty() {
            let at_war = self.at_war.clone();
            crate::airnaval::land_transits(&mut self.state, &data, nav, &at_war, &mut self.events);
        }
    }

    /// Oyuncunun savaşlarının özeti (savaş paneli).
    pub fn war_summary(&self, player: u16) -> Vec<war::WarFront> {
        match self.data.nav.as_deref() {
            Some(nav) if (player as usize) < self.data.len() => {
                war::war_summary(&self.state, &self.data, nav, &self.at_war, player)
            }
            _ => Vec::new(),
        }
    }

    /// Bekleyen yol isteklerini toplu (paralel) A* ile çöz ve birimlere ata.
    fn resolve_paths(&mut self, nav: &NavGrid) {
        let data = self.data.clone();
        if !self.pending_paths.is_empty() {
            let pending = std::mem::take(&mut self.pending_paths);
            let reqs: Vec<PathRequest> = pending.iter().map(|(_, r)| r.clone()).collect();
            let ctx = Ctx {
                data: &data,
                nav,
                at_war: &self.at_war,
            };
            let st = &self.state;
            let paths = nav.find_paths(&reqs, |r, c| match r.domain {
                Domain::Land => ctx.land_passable(st, r.owner, c),
                Domain::Naval => !nav.is_land(c),
                Domain::Air => true,
            });
            let moves = std::mem::take(&mut self.player_moves);
            // Kara yolu bulunamayan oyuncu emirleri: deniz yoluyla çıkarma dene
            let mut launched: Vec<(u16, u32, u32, u32)> = Vec::new(); // (ülke, hücre, gün, birlik)
            let mut failed: Vec<(u16, &'static str)> = Vec::new();
            for ((id, req), path) in pending.into_iter().zip(paths) {
                if path.is_none() && req.domain == Domain::Land {
                    if let Some(&(_, goal)) = moves.iter().find(|m| m.0 == id) {
                        let at_war = self.at_war.clone();
                        match crate::airnaval::embark(
                            &mut self.state,
                            &data,
                            nav,
                            &at_war,
                            id,
                            goal,
                        ) {
                            Ok(days) => match launched
                                .iter_mut()
                                .find(|l| l.0 == req.owner && l.1 == goal)
                            {
                                Some(l) => l.3 += 1,
                                None => launched.push((req.owner, goal, days, 1)),
                            },
                            Err(why) => {
                                if !failed.iter().any(|f| f.0 == req.owner) {
                                    failed.push((req.owner, why));
                                }
                            }
                        }
                    }
                    continue;
                }
                let (Some(mut path), Some(u)) =
                    (path, self.state.units.iter_mut().find(|u| u.id == id))
                else {
                    continue;
                };
                path.reverse(); // `path.last()` = sıradaki hücre
                u.path = path;
                u.progress = 0.0;
                u.engaged = None;
            }
            for (country, cell, days, units) in launched {
                self.events.push(GameEvent::AmphibiousLaunched {
                    country,
                    cell,
                    days,
                    units,
                });
            }
            for (country, why) in failed {
                // Aynı emirde çıkarma başlatılabildiyse hata bildirme
                self.events.push(GameEvent::OrderFailed {
                    country,
                    reason: why.into(),
                });
            }
        }
    }

    /// Günlük askeri adım: ikmal/takviye, savaş yorgunluğu, teslimiyet, stratejik kararlar.
    fn military_daily(&mut self, nav: &NavGrid) {
        let data = self.data.clone();
        let humans = self.human_list();
        let at_war = self.at_war.clone(); // günde bir kez; `self` ödünç alınmasın diye
        let ctx = Ctx {
            data: &data,
            nav,
            at_war: &at_war,
        };
        let grids = logistics::daily(&mut self.state, &ctx, &humans);
        if !grids.is_empty() {
            self.supply_grids = grids;
            self.supply_rev = self.supply_rev.wrapping_add(1);
        }
        war::daily_weariness(&mut self.state);
        crate::airnaval::air_daily(
            &mut self.state,
            &data,
            nav,
            &at_war,
            &humans,
            &mut self.events,
        );
        let shares = crate::airnaval::blockade(&self.state, &data, nav, &at_war);
        crate::airnaval::apply_blockade(&mut self.state, &shares, &self.blockade, &mut self.events);
        self.blockade = shares;
        self.finish_training();
        self.ai_mobilize();
        let wars_before = self.state.wars.len();
        war::check_capitulation(&mut self.state, &data, nav, &mut self.events);
        crate::peace::daily(&mut self.state, &data, nav, &humans, &mut self.events);
        let escalated = crate::escalation::daily(&mut self.state, &data, &humans, &mut self.events)
            | crate::nuclear::daily(
                &mut self.state,
                &data,
                nav,
                &at_war,
                &humans,
                &mut self.events,
            );
        let changed = ai::daily_decisions(&mut self.state, &ctx, &humans, &mut self.events);
        if changed || escalated || wars_before != self.state.wars.len() {
            self.rebuild_war_matrix();
        }
    }

    /// Duraklatılmışken komutları hemen uygular (arayüz anında tepki görsün).
    pub fn flush_commands(&mut self) {
        let cmds = std::mem::take(&mut self.queue);
        if !cmds.is_empty() {
            for c in cmds {
                self.apply(c);
            }
            if let Some(nav) = self.data.nav.clone() {
                self.resolve_paths(&nav);
            }
            self.revision = self.revision.wrapping_add(1);
        }
    }

    fn daily(&mut self) {
        let day = self.state.tick / TICKS_PER_DAY;
        let humans = self.human_list();
        let n = self.state.countries.len();
        let relations = &self.state.relations;
        // Ekonomik oto-pilot (oyuncu dışındaki ülkeler; Faz 3'te Utility-AI ile değiştirilecek).
        // Yük dağılımı: her ülke haftada bir, indeksine göre farklı günde düşünür.
        for (i, c) in self.state.countries.iter_mut().enumerate() {
            if !humans.contains(&(i as u16)) && (day as usize + i) % 7 == 0 {
                let hostile = (0..n).any(|j| j != i && relations[i * n + j] <= -60);
                autopilot(c, hostile);
            }
        }
        let price = self.state.market.price;
        let warring: Vec<bool> = (0..n)
            .map(|i| self.at_war[i * n..(i + 1) * n].iter().any(|&b| b))
            .collect();
        // Seferberlik: yapay zekâ savaşta kısmi, toprak kaybederken ya da dünya savaşında tam
        // seferberliğe geçer; barışta geri döner. Oyuncunun tam seferberliği barışta kısmiye iner.
        let world_war = crate::escalation::level(self.state.tension) >= 3;
        for i in 0..n {
            let human = humans.contains(&(i as u16));
            let c = &self.state.countries[i];
            let level = if human {
                if c.mobilization == Mobilization::Total && !warring[i] {
                    Mobilization::Partial
                } else {
                    c.mobilization
                }
            } else if !warring[i] {
                Mobilization::Peace
            } else {
                let losing = self.data.nav.as_ref().is_some_and(|nav| {
                    let cells = &nav.country_cells[i];
                    let lost = cells
                        .iter()
                        .filter(|&&x| self.state.controller[x as usize] != i as u16 + 1)
                        .count();
                    lost * 10 > cells.len()
                });
                if losing || world_war {
                    Mobilization::Total
                } else {
                    Mobilization::Partial
                }
            };
            self.state.countries[i].mobilization = level;
        }
        #[cfg(feature = "parallel")]
        let trades: Vec<Trade> = self
            .state
            .countries
            .par_iter_mut()
            .zip(&warring)
            .map(|(c, &w)| economy::daily_update(c, &price, w))
            .collect();
        #[cfg(not(feature = "parallel"))]
        let trades: Vec<Trade> = self
            .state
            .countries
            .iter_mut()
            .zip(&warring)
            .map(|(c, &w)| economy::daily_update(c, &price, w))
            .collect();
        economy::update_market(&mut self.state.market, &trades);
        crate::escalation::apply_sanctions(&mut self.state);
        let at_war = self.at_war.clone();
        crate::research::daily(&mut self.state, &humans, &at_war, &mut self.events);
        let data = self.data.clone();
        crate::events::daily(&mut self.state, &data, &at_war, &humans, &mut self.events);
    }

    fn apply(&mut self, cmd: Command) {
        if matches!(
            cmd,
            Command::MoveUnits { .. }
                | Command::StopUnits { .. }
                | Command::Resupply { .. }
                | Command::SetTactic { .. }
                | Command::FireSupport { .. }
                | Command::Recruit { .. }
                | Command::DeclareWar { .. }
                | Command::ProposePeace { .. }
                | Command::SetAiAggression { .. }
                | Command::Diplo { .. }
                | Command::CancelTraining { .. }
                | Command::SetAutoCommand { .. }
                | Command::AnswerOffer { .. }
                | Command::AssignArmy { .. }
                | Command::SetArmyStance { .. }
                | Command::SetAirMission { .. }
                | Command::SetMobilization { .. }
                | Command::SetProductionFocus { .. }
                | Command::StartResearch { .. }
                | Command::ChooseEvent { .. }
                | Command::PeaceTerms { .. }
                | Command::NuclearStrike { .. }
        ) {
            return self.apply_military(cmd);
        }
        let st = &mut self.state;
        let country =
            |i: u16, st: &mut GameState| st.countries.get_mut(i as usize).map(|_| i as usize);
        match cmd {
            Command::SetPlayer { country: i } => {
                if (i as usize) < st.countries.len() {
                    st.player = Some(i);
                    self.on_human_joined(i);
                }
            }
            Command::ClearPlayer => st.player = None,
            Command::SetTaxRate { country: i, rate } => {
                if let Some(i) = country(i, st) {
                    st.countries[i].tax_rate =
                        finite(rate, st.countries[i].tax_rate).clamp(TAX_RANGE.0, TAX_RANGE.1);
                }
            }
            Command::SetMilitaryBudget { country: i, pct } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    c.military_budget =
                        finite(pct, c.military_budget).clamp(MIL_RANGE.0, MIL_RANGE.1);
                }
            }
            Command::BuildFactory { country: i, kind } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    if c.construction.len() < MAX_CONSTRUCTION {
                        c.construction.push(Construction {
                            kind,
                            days_left: kind.build_days(),
                        });
                    }
                }
            }
            Command::CancelConstruction { country: i, index } => {
                if let Some(i) = country(i, st) {
                    let c = &mut st.countries[i];
                    if (index as usize) < c.construction.len() {
                        c.construction.remove(index as usize);
                    }
                }
            }
            _ => {}
        }
    }

    fn apply_military(&mut self, cmd: Command) {
        match cmd {
            Command::MoveUnits {
                country,
                units,
                cell,
            } => {
                let Some(nav) = self.data.nav.clone() else {
                    return;
                };
                if cell as usize >= nav.len() {
                    return;
                }
                for u in self
                    .state
                    .units
                    .iter()
                    .filter(|u| u.owner == country && units.contains(&u.id))
                {
                    let req = PathRequest {
                        start: u.cell,
                        goal: cell,
                        domain: u.kind.domain(),
                        owner: u.owner,
                        max_expand: 80_000,
                    };
                    self.pending_paths.push((u.id, req));
                    self.player_moves.push((u.id, cell));
                }
            }
            Command::StopUnits { country, units } => {
                for u in self
                    .state
                    .units
                    .iter_mut()
                    .filter(|u| u.owner == country && units.contains(&u.id))
                {
                    u.path.clear();
                    u.progress = 0.0;
                    u.engaged = None;
                }
            }
            Command::SetTactic {
                country,
                units,
                tactic,
            } => {
                for u in self
                    .state
                    .units
                    .iter_mut()
                    .filter(|u| u.owner == country && units.contains(&u.id))
                {
                    u.tactic = tactic;
                }
            }
            Command::FireSupport {
                country,
                units,
                air,
            } => {
                let Some(nav) = self.data.nav.clone() else {
                    return;
                };
                let ctx = Ctx {
                    data: &self.data,
                    nav: &nav,
                    at_war: &self.at_war,
                };
                match crate::combat::fire_support(&mut self.state, &ctx, country, &units, air) {
                    Ok(cell) => self
                        .events
                        .push(GameEvent::FireSupport { country, cell, air }),
                    Err(e) => {
                        let reason = match e {
                            crate::combat::SupportError::NotEngaged => "notEngaged",
                            crate::combat::SupportError::NoArtillery => "noArtillery",
                            crate::combat::SupportError::NoAir => "noAir",
                        };
                        self.events.push(GameEvent::OrderFailed {
                            country,
                            reason: reason.into(),
                        });
                    }
                }
            }
            Command::Resupply { country, units } => {
                let Some(nav) = self.data.nav.clone() else {
                    return;
                };
                let ctx = Ctx {
                    data: &self.data,
                    nav: &nav,
                    at_war: &self.at_war,
                };
                let grid = match self.supply_grid_for(country) {
                    Some(g) => g.to_vec(),
                    None => crate::logistics::supply_field(&self.state, &ctx, country)
                        .iter()
                        .map(|&d| (crate::logistics::supply_level(d) * 255.0).round() as u8)
                        .collect(),
                };
                let mut sent = 0;
                let mut asked = 0;
                for u in self
                    .state
                    .units
                    .iter()
                    .filter(|u| u.owner == country && units.contains(&u.id))
                {
                    asked += 1;
                    let domain = u.kind.domain();
                    let Some(goal) = crate::logistics::resupply_target(
                        &grid,
                        &nav,
                        country,
                        u.cell,
                        domain,
                        |c| domain != Domain::Land || ctx.land_passable(&self.state, country, c),
                    ) else {
                        continue;
                    };
                    sent += 1;
                    let req = PathRequest {
                        start: u.cell,
                        goal,
                        domain,
                        owner: u.owner,
                        max_expand: 80_000,
                    };
                    self.pending_paths.push((u.id, req));
                    self.player_moves.push((u.id, goal));
                }
                if asked > 0 && sent == 0 {
                    self.events.push(GameEvent::OrderFailed {
                        country,
                        reason: "alreadySupplied".into(),
                    });
                }
            }
            Command::Recruit { country, kind } => self.train(country, kind),
            Command::CancelTraining { country, index } => {
                self.cancel_training(country, index as usize)
            }
            Command::SetAutoCommand { country, on } => {
                self.state.auto_command.retain(|&c| c != country);
                if on && (country as usize) < self.data.len() {
                    self.state.auto_command.push(country);
                }
            }
            Command::AssignArmy {
                country,
                units,
                army,
            } => {
                for u in self
                    .state
                    .units
                    .iter_mut()
                    .filter(|u| u.owner == country && units.contains(&u.id))
                {
                    u.army = army;
                }
                if army != 0
                    && !self
                        .state
                        .armies
                        .iter()
                        .any(|a| a.owner == country && a.id == army)
                {
                    self.state.armies.push(Army {
                        owner: country,
                        id: army,
                        stance: Stance::Manual,
                        mission: Default::default(),
                    });
                }
                self.prune_armies(country);
            }
            Command::SetMobilization { country, level } => {
                let n = self.data.len();
                let i = country as usize;
                if i < n {
                    let warring = self.at_war[i * n..(i + 1) * n].iter().any(|&b| b);
                    // Tam seferberlik ancak savaşta ilan edilebilir
                    if level != Mobilization::Total || warring {
                        self.state.countries[i].mobilization = level;
                    }
                }
            }
            Command::ChooseEvent { country, option } => {
                crate::events::choose(&mut self.state, country, option);
            }
            Command::StartResearch { country, branch } => {
                if let Some(c) = self.state.countries.get_mut(country as usize) {
                    crate::research::start(c, branch);
                }
            }
            Command::SetProductionFocus { country, focus } => {
                if let Some(c) = self.state.countries.get_mut(country as usize) {
                    c.focus = focus;
                }
            }
            Command::SetAirMission {
                country,
                army,
                mission,
            } => {
                if let Some(a) = self
                    .state
                    .armies
                    .iter_mut()
                    .find(|a| a.owner == country && a.id == army)
                {
                    a.mission = mission;
                }
            }
            Command::SetArmyStance {
                country,
                army,
                stance,
            } => {
                if let Some(a) = self
                    .state
                    .armies
                    .iter_mut()
                    .find(|a| a.owner == country && a.id == army)
                {
                    a.stance = stance;
                }
            }
            Command::NuclearStrike { country, cell } => {
                if let Some(nav) = self.data.nav.clone() {
                    let at_war = self.at_war.clone();
                    crate::nuclear::strike(
                        &mut self.state,
                        &self.data,
                        &nav,
                        &at_war,
                        country,
                        cell,
                        &mut self.events,
                    );
                }
            }
            Command::PeaceTerms {
                country,
                loser,
                terms,
            } => {
                if let Some(nav) = self.data.nav.clone() {
                    crate::peace::resolve(
                        &mut self.state,
                        &self.data,
                        &nav,
                        country,
                        loser,
                        terms,
                        &mut self.events,
                    );
                }
            }
            Command::AnswerOffer {
                country,
                from,
                accept,
            } => {
                crate::diplomacy::answer_offer(
                    &mut self.state,
                    country,
                    from,
                    accept,
                    &mut self.events,
                );
            }
            Command::Diplo {
                country,
                target,
                action,
            } => {
                crate::diplomacy::apply(
                    &mut self.state,
                    &self.data,
                    country,
                    target,
                    action,
                    &mut self.events,
                );
            }
            Command::DeclareWar { country, target } => {
                let justified = !self.is_human(country)
                    || crate::diplomacy::has_casus_belli(&self.state, country, target);
                if let Some(ev) = war::declare_war(&mut self.state, &self.data, country, target) {
                    if !justified {
                        crate::escalation::raise(&mut self.state, 4.0, &mut self.events);
                        // Gerekçesiz (ani) saldırı: iç istikrar ve dünya kamuoyu bedeli
                        let n = self.data.len();
                        let c = &mut self.state.countries[country as usize];
                        c.stability = (c.stability - SURPRISE_WAR_STABILITY).max(0.0);
                        for o in 0..n {
                            if o != country as usize
                                && !self.state.wars.iter().any(|w| w.opposed(country, o as u16))
                            {
                                let i = country as usize * n + o;
                                let v = (self.state.relations[i] as i32 - SURPRISE_WAR_RELATIONS)
                                    .clamp(-100, 100) as i8;
                                self.state.relations[i] = v;
                                self.state.relations[o * n + country as usize] = v;
                            }
                        }
                    }
                    self.events.push(ev);
                    self.rebuild_war_matrix();
                }
            }
            Command::ProposePeace { country, target } => self.propose_peace(country, target),
            Command::SetAiAggression { value } => {
                self.state.ai_aggression = if value.is_finite() {
                    value.clamp(0.0, 1.0)
                } else {
                    0.35
                };
            }
            _ => {}
        }
    }

    /// Oyuncu istihdamı: maliyet peşin düşülür, birim eğitim süresi sonunda konuşlanır.
    fn train(&mut self, country: u16, kind: UnitKind) {
        let i = country as usize;
        if i >= self.data.len()
            || self.state.countries[i].capitulated
            || self
                .state
                .training
                .iter()
                .filter(|t| t.owner == country)
                .count()
                >= MAX_TRAINING
            || (kind == UnitKind::Fleet && !self.state.countries[i].coastal)
        {
            return;
        }
        let c = &self.state.countries[i];
        if !military::can_afford(c, kind, 1.0, c.manpower) {
            return;
        }
        if military::consume(&mut self.state.countries[i], kind, 1.0, false) > 0.99 {
            let start = self.state.tick;
            self.state.training.push(Training {
                owner: country,
                kind,
                start,
                done: start + kind.train_days() * TICKS_PER_DAY,
            });
        }
    }

    fn cancel_training(&mut self, country: u16, index: usize) {
        let Some(pos) = self
            .state
            .training
            .iter()
            .enumerate()
            .filter(|(_, t)| t.owner == country)
            .nth(index)
            .map(|(p, _)| p)
        else {
            return;
        };
        let t = self.state.training.remove(pos);
        military::refund(&mut self.state.countries[country as usize], t.kind);
    }

    /// Eğitimi biten birimleri konuşlandır.
    fn finish_training(&mut self) {
        let tick = self.state.tick;
        if !self.state.training.iter().any(|t| tick >= t.done) {
            return;
        }
        let (done, rest): (Vec<Training>, Vec<Training>) = std::mem::take(&mut self.state.training)
            .into_iter()
            .partition(|t| tick >= t.done);
        self.state.training = rest;
        for t in done {
            if let Some(cell) = self.deploy_cell(t.owner, t.kind) {
                self.spawn(t.owner, t.kind, cell, 1.0, 0.6);
                self.events.push(GameEvent::UnitTrained {
                    country: t.owner,
                    kind: t.kind,
                });
            }
        }
    }

    fn deploy_cell(&self, country: u16, kind: UnitKind) -> Option<u32> {
        let nav = self.data.nav.as_ref()?;
        let i = country as usize;
        let capital = match nav.capital[i] {
            Some(c) if self.state.controller[c as usize] == country + 1 => c,
            _ => nav.country_cells[i]
                .iter()
                .copied()
                .find(|&c| self.state.controller[c as usize] == country + 1)?,
        };
        match kind.domain() {
            Domain::Naval => nav.ports[i]
                .iter()
                .copied()
                .min_by_key(|&p| (nav.octile(p, capital), p)),
            _ => Some(capital),
        }
    }

    /// Boşalan orduları sil.
    fn prune_armies(&mut self, country: u16) {
        let units = &self.state.units;
        self.state.armies.retain(|a| {
            a.owner != country || units.iter().any(|u| u.owner == country && u.army == a.id)
        });
    }

    /// Bir insan oyuncu ülkeyi devraldı: hedefleri kur, birlikleri ordulara ayır (ilk seferde).
    pub fn on_human_joined(&mut self, country: u16) {
        if country as usize >= self.data.len() {
            return;
        }
        crate::objectives::init(&mut self.state, &self.data, country);
        if self.state.armies.iter().any(|a| a.owner == country) {
            return;
        }
        let Some(nav) = self.data.nav.clone() else {
            return;
        };
        // Kara birlikleri batıdan doğuya sıralanıp en çok 8 orduya bölünür; hava ve donanma ayrı.
        let mut land: Vec<(u32, u32)> = self
            .state
            .units
            .iter()
            .filter(|u| u.owner == country && u.kind.domain() == Domain::Land)
            .map(|u| (u.cell % nav.w, u.id))
            .collect();
        land.sort_unstable();
        let size = land.len().div_ceil(8).max(10);
        let mut next: u8 = 1;
        let mut assign: Vec<(u32, u8)> = Vec::new();
        for chunk in land.chunks(size) {
            assign.extend(chunk.iter().map(|&(_, id)| (id, next)));
            next += 1;
        }
        for domain in [Domain::Air, Domain::Naval] {
            let ids: Vec<u32> = self
                .state
                .units
                .iter()
                .filter(|u| u.owner == country && u.kind.domain() == domain)
                .map(|u| u.id)
                .collect();
            if !ids.is_empty() {
                assign.extend(ids.into_iter().map(|id| (id, next)));
                next += 1;
            }
        }
        for (id, army) in assign {
            if let Some(u) = self.state.units.iter_mut().find(|u| u.id == id) {
                u.army = army;
            }
        }
        for id in 1..next {
            self.state.armies.push(Army {
                owner: country,
                id,
                stance: Stance::Manual,
                mission: Default::default(),
            });
        }
    }

    /// Nükleer saldırı önizlemesi (onay penceresi).
    pub fn nuclear_preview(&self, player: u16, cell: u32) -> crate::nuclear::StrikePreview {
        crate::nuclear::preview(&self.state, &self.data, &self.at_war, player, cell)
    }

    pub fn objectives(&self, player: u16) -> Option<crate::objectives::ObjectivesView> {
        crate::objectives::view(&self.state, player)
    }

    /// Diplomasi ekranı (oyuncu → hedef).
    pub fn diplomacy(&self, player: u16, target: u16) -> Option<crate::diplomacy::DiploView> {
        crate::diplomacy::view(&self.state, &self.data, player, target)
    }

    pub fn diplomacy_overview(&self, player: u16) -> Option<crate::diplomacy::DiploOverview> {
        crate::diplomacy::overview(&self.state, player)
    }

    fn recruit(&mut self, country: u16, kind: UnitKind) {
        let Some(nav) = self.data.nav.clone() else {
            return;
        };
        let i = country as usize;
        if i >= self.data.len() || self.state.countries[i].capitulated {
            return;
        }
        let capital = match nav.capital[i] {
            Some(c) if self.state.controller[c as usize] == country + 1 => c,
            _ => match nav.country_cells[i]
                .iter()
                .copied()
                .find(|&c| self.state.controller[c as usize] == country + 1)
            {
                Some(c) => c,
                None => return,
            },
        };
        let cell = match kind.domain() {
            Domain::Naval => match nav.ports[i]
                .iter()
                .copied()
                .min_by_key(|&p| (nav.octile(p, capital), p))
            {
                Some(p) => p,
                None => return,
            },
            _ => capital,
        };
        let c = &self.state.countries[i];
        if !military::can_afford(c, kind, 1.0, c.manpower) {
            return;
        }
        let got = military::consume(&mut self.state.countries[i], kind, 1.0, false);
        if got > 0.99 {
            self.spawn(country, kind, cell, 1.0, 0.3);
        }
    }

    /// Savaştaki yapay zekâ ülkeleri seferberlik yapar: günde en fazla bir birim (büyük ülkeler
    /// nüfusa göre daha fazla), rezerv envanter ve insan gücü yettiği sürece.
    fn ai_mobilize(&mut self) {
        let n = self.data.len();
        for c in 0..n as u16 {
            if self.is_human(c)
                || self.state.countries[c as usize].capitulated
                || !self.at_war[c as usize * n..(c as usize + 1) * n]
                    .iter()
                    .any(|&b| b)
            {
                continue;
            }
            let per_day = 1 + (self.state.countries[c as usize].population / 60e6) as usize;
            for k in 0..per_day {
                let st = &self.state.countries[c as usize];
                let pick = [UnitKind::Armor, UnitKind::Mechanized, UnitKind::Infantry]
                    .into_iter()
                    .skip(if k % 3 == 2 { 0 } else { 1 })
                    .find(|&kind| military::can_afford(st, kind, 1.0, st.manpower));
                match pick {
                    Some(kind) => self.recruit(c, kind),
                    None => break,
                }
            }
        }
    }

    fn propose_peace(&mut self, country: u16, target: u16) {
        let Some(nav) = self.data.nav.clone() else {
            return;
        };
        if !self.state.wars.iter().any(|w| w.opposed(country, target)) {
            return;
        }
        let ctx = Ctx {
            data: &self.data,
            nav: &nav,
            at_war: &self.at_war,
        };
        if self.is_human(target) {
            // İnsan hedef: karşılıklı teklif gerekir.
            if let Some(i) = self
                .peace_offers
                .iter()
                .position(|&o| o == (target, country))
            {
                self.peace_offers.swap_remove(i);
            } else {
                if !self.peace_offers.contains(&(country, target)) {
                    self.peace_offers.push((country, target));
                    self.events.push(GameEvent::PeaceOffered {
                        from: country,
                        to: target,
                    });
                }
                return;
            }
        } else if !ai::accepts_peace(&self.state, &ctx, target, country) {
            self.events.push(GameEvent::PeaceRejected {
                from: country,
                to: target,
            });
            return;
        }
        if war::make_peace(&mut self.state, Some(&nav), country, target) {
            self.events.push(GameEvent::PeaceSigned {
                a: country,
                b: target,
            });
            self.rebuild_war_matrix();
        }
    }

    /// Bir ülkenin ilişki satırı (−100…100), harita "Diplomasi" modu için.
    pub fn relations_row(&self, i: usize) -> Vec<i8> {
        let n = self.state.countries.len();
        if i >= n {
            return vec![0; n];
        }
        self.state.relations[i * n..(i + 1) * n].to_vec()
    }

    /// Seçili ülke paneli için ayrıntı (küçük, isteğe bağlı → JSON).
    pub fn detail(&self, i: usize) -> Option<CountryDetail> {
        let c = self.state.countries.get(i)?;
        Some(CountryDetail {
            index: i as u16,
            iso3: c.iso3.clone(),
            equipment: c.equipment.clone(),
            military_personnel: c.military_personnel,
            cyber: c.cyber,
            construction: c.construction.clone(),
            budget: c.budget.clone(),
            blocs: self.data.country_blocs[i]
                .iter()
                .map(|&b| self.data.blocs[b as usize].id.clone())
                .collect(),
            base_tax_rate: c.base.tax_rate,
            base_military_budget: c.base.military_budget,
            social_rate: c.social_rate,
            construction_slots: MAX_CONSTRUCTION as u32,
            factory_costs: [
                FactoryKind::Civilian.cost_usd(),
                FactoryKind::Military.cost_usd(),
            ],
            factory_days: [
                FactoryKind::Civilian.build_days(),
                FactoryKind::Military.build_days(),
            ],
            recruitable: UnitKind::ALL.map(|k| {
                self.data
                    .nav
                    .as_ref()
                    .is_some_and(|nav| !nav.country_cells[i].is_empty())
                    && (k != UnitKind::Fleet || c.coastal)
                    && military::can_afford(c, k, 1.0, c.manpower)
            }),
            units: UnitKind::ALL.map(|k| {
                self.state
                    .units
                    .iter()
                    .filter(|u| u.owner as usize == i && u.kind == k)
                    .count() as u32
            }),
            at_war_with: (0..self.data.len() as u16)
                .filter(|&j| self.at_war(i as u16, j))
                .collect(),
            capitulated: c.capitulated,
            casualties: c.casualties,
            war_weariness: c.war_weariness,
            unit_cards: UnitKind::ALL
                .iter()
                .map(|&k| {
                    let s = k.stats();
                    UnitCard {
                        kind: k,
                        manpower: s.manpower,
                        equipment: s
                            .equipment
                            .iter()
                            .map(|&(f, need)| {
                                (f.key().to_owned(), need, military::eq_get(&c.equipment, f))
                            })
                            .collect(),
                        soft_attack: s.soft_attack,
                        hard_attack: s.hard_attack,
                        defense: s.defense,
                        speed_km_day: s.speed_km_day,
                        days: k.train_days(),
                        affordable: (k != UnitKind::Fleet || c.coastal)
                            && military::can_afford(c, k, 1.0, c.manpower),
                    }
                })
                .collect(),
            training: self
                .state
                .training
                .iter()
                .filter(|t| t.owner as usize == i)
                .map(|t| TrainingView {
                    kind: t.kind,
                    progress: (self.state.tick.saturating_sub(t.start) as f32
                        / (t.done - t.start).max(1) as f32)
                        .min(1.0),
                    days_left: t
                        .done
                        .saturating_sub(self.state.tick)
                        .div_ceil(TICKS_PER_DAY),
                })
                .collect(),
            training_slots: MAX_TRAINING as u32,
            influence: self
                .state
                .diplomacy
                .influence
                .get(i)
                .copied()
                .unwrap_or(0.0),
            auto_command: self.state.auto_command.contains(&(i as u16)),
            neighbors: self
                .data
                .nav
                .as_ref()
                .map(|nav| nav.neighbors[i].clone())
                .unwrap_or_default(),
            armies: self
                .state
                .armies
                .iter()
                .filter(|a| a.owner as usize == i)
                .cloned()
                .collect(),
            research: crate::research::view(c),
            pending_event: crate::events::view(&self.state, i as u16),
            mobilization: c.mobilization,
            focus: c.focus,
            monthly_output: {
                let o = economy::military_output(c);
                [
                    o.tanks,
                    o.afv,
                    o.artillery,
                    o.fighters + o.attack_helicopters,
                    o.drones,
                    o.frigates + o.submarines + o.destroyers,
                    o.ballistic_missiles + o.hypersonic,
                ]
                .map(|v| v * 30.0)
            },
            blockade: self.blockade.get(i).copied().unwrap_or(0.0),
            in_transit: self
                .state
                .transits
                .iter()
                .filter(|t| t.unit.owner as usize == i)
                .count() as u32,
            nuked: self.state.nuked.iter().map(|x| x.0).collect(),
            nuclear_armed: crate::nuclear::armed(&self.state, i as u16),
            sanctioners: self
                .state
                .sanctions
                .iter()
                .filter(|s| s.1 as usize == i)
                .map(|s| s.0)
                .collect(),
            sanction_pressure: crate::escalation::pressure(&self.state, i as u16) as f32,
            annexed_by: crate::peace::annexed_by(&self.state, i as u16),
            puppet_of: crate::peace::puppet_of(&self.state, i as u16),
            conferences: crate::peace::views(&self.state, self.data.nav.as_deref(), i as u16),
        })
    }
}

fn finite(v: f64, fallback: f64) -> f64 {
    if v.is_finite() { v } else { fallback }
}

/// Basit ekonomik oto-pilot: bütçeyi dengede tut, zenginleşince fabrika kur, tehdit altındaysa
/// savunma bütçesini artır.
fn autopilot(c: &mut CountryState, hostile_neighbor: bool) {
    let balance_ratio = c.budget.balance() * 365.0 / c.gdp;
    let debt_ratio = c.debt / c.gdp;
    if balance_ratio < -0.03 && debt_ratio > 0.8 {
        c.tax_rate = (c.tax_rate + 0.003).min(c.base.tax_rate + 0.06);
    } else if c.stability < 0.45 {
        c.tax_rate = (c.tax_rate - 0.003)
            .max(c.base.tax_rate - 0.04)
            .max(TAX_RANGE.0);
    }
    // Hazine erirken açık veriliyorsa vergiyi kademeli artır (borç sarmalına girmeden).
    if balance_ratio < -0.005 && c.treasury < c.gdp * 0.01 {
        c.tax_rate = (c.tax_rate + 0.002).min(c.base.tax_rate + 0.06);
    }
    let mil_target = c.base.military_budget * if hostile_neighbor { 1.1 } else { 1.0 };
    c.military_budget += (mil_target - c.military_budget) * 0.1;
    if c.construction.len() < 2 && c.treasury > c.gdp * 0.04 && c.gdp > 2e10 {
        let kind = if hostile_neighbor && c.mil_factories < c.civ_factories * 0.5 {
            FactoryKind::Military
        } else {
            FactoryKind::Civilian
        };
        c.construction.push(Construction {
            kind,
            days_left: kind.build_days(),
        });
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CountryDetail {
    pub index: u16,
    pub iso3: String,
    pub equipment: Equipment,
    pub military_personnel: f64,
    pub cyber: f64,
    pub construction: Vec<Construction>,
    pub budget: Budget,
    pub blocs: Vec<String>,
    pub base_tax_rate: f64,
    pub base_military_budget: f64,
    pub social_rate: f64,
    pub construction_slots: u32,
    pub factory_costs: [f64; 2],
    pub factory_days: [u32; 2],
    /// `UnitKind::ALL` sırasıyla: şimdi istihdam edilebilir mi
    pub recruitable: [bool; 6],
    /// `UnitKind::ALL` sırasıyla mevcut birim sayısı
    pub units: [u32; 6],
    pub at_war_with: Vec<u16>,
    pub capitulated: bool,
    pub casualties: f64,
    pub war_weariness: f64,
    pub unit_cards: Vec<UnitCard>,
    pub training: Vec<TrainingView>,
    pub training_slots: u32,
    pub influence: f32,
    pub auto_command: bool,
    /// Kara komşuları (ülke indeksleri)
    pub neighbors: Vec<u16>,
    pub armies: Vec<Army>,
    pub research: crate::research::ResearchView,
    /// Karar bekleyen olay
    pub pending_event: Option<crate::events::EventView>,
    pub mobilization: Mobilization,
    pub focus: ProductionFocus,
    /// Aylık üretim: tank, zırhlı araç, topçu, uçak (+helikopter), SİHA, gemi, füze
    pub monthly_output: [f64; 7],
    /// Abluka oranı (0..1) ve denizde nakledilen birlik sayısı
    pub blockade: f32,
    pub in_transit: u32,
    /// Dünyada nükleer saldırıya uğramış hücreler (harita izi)
    pub nuked: Vec<u32>,
    /// Fırlatmaya hazır mı (başlık + füze)
    pub nuclear_armed: bool,
    /// Yaptırım: uygulayanlar ve ekonomik baskı (0..0,6)
    pub sanctioners: Vec<u16>,
    pub sanction_pressure: f32,
    pub annexed_by: Option<u16>,
    pub puppet_of: Option<u16>,
    /// Bu ülkenin karar vermesi gereken barış konferansları
    pub conferences: Vec<crate::peace::ConferenceView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnitCard {
    pub kind: UnitKind,
    pub manpower: f64,
    /// (teçhizat anahtarı, gereken, eldeki)
    pub equipment: Vec<(String, f64, f64)>,
    pub soft_attack: f32,
    pub hard_attack: f32,
    pub defense: f32,
    pub speed_km_day: f32,
    pub days: u32,
    pub affordable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingView {
    pub kind: UnitKind,
    pub progress: f32,
    pub days_left: u32,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data::tests::sample;

    fn sim() -> Simulation {
        Simulation::new_game(Arc::new(sample()))
    }

    #[test]
    fn ticks_and_days() {
        let mut s = sim();
        let r0 = s.revision();
        for _ in 0..23 {
            s.step();
        }
        assert_eq!(s.revision(), r0);
        s.step();
        assert_eq!(s.state.tick, 24);
        assert_eq!(s.revision(), r0 + 1);
        assert_eq!(s.date().day, 2);
    }

    #[test]
    fn commands_are_validated() {
        let mut s = sim();
        s.queue(Command::SetPlayer { country: 0 });
        s.queue(Command::SetTaxRate {
            country: 0,
            rate: 9.0,
        });
        s.queue(Command::SetMilitaryBudget {
            country: 0,
            pct: f64::NAN,
        });
        s.queue(Command::SetTaxRate {
            country: 99,
            rate: 0.3,
        }); // geçersiz ülke → yok sayılır
        for _ in 0..8 {
            s.queue(Command::BuildFactory {
                country: 0,
                kind: FactoryKind::Military,
            });
        }
        s.flush_commands();
        assert_eq!(s.state.player, Some(0));
        assert_eq!(s.state.countries[0].tax_rate, TAX_RANGE.1);
        assert!((s.state.countries[0].military_budget - 0.02).abs() < 1e-9);
        assert_eq!(s.state.countries[0].construction.len(), MAX_CONSTRUCTION);
    }

    #[test]
    fn deterministic() {
        let mut a = sim();
        let mut b = sim();
        for _ in 0..24 * 90 {
            a.step();
            b.step();
        }
        assert_eq!(a.state, b.state);
    }

    #[test]
    fn command_json_shape() {
        let c: Command =
            serde_json::from_str(r#"{"type":"buildFactory","country":3,"kind":"military"}"#)
                .unwrap();
        assert_eq!(
            c,
            Command::BuildFactory {
                country: 3,
                kind: FactoryKind::Military
            }
        );
        let c: Command =
            serde_json::from_str(r#"{"type":"setTaxRate","country":1,"rate":0.2}"#).unwrap();
        assert_eq!(
            c,
            Command::SetTaxRate {
                country: 1,
                rate: 0.2
            }
        );
    }
}
