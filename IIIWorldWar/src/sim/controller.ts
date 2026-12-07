// Oyun akışı denetleyicisi: arka ucu başlatır, kareleri store'a aktarır ve yüksek seviyeli
// eylemleri (yeni oyun, ülke seç, hız, kayıt) sunar. React bileşenleri yalnızca buradan konuşur.

import type { CountryMeta, IdRaster } from '../ipc/types';
import { useGame } from '../store/gameStore';
import { toast, useSim } from '../store/simStore';
import { createBackend, type SimBackend, type Speed } from './backend';
import { decodeMessage, type GameEvent } from './frame';
import { lonLatToCell, type SimCommand } from './types';
import { audio } from '../audio/audio';
import { cityName, cityNear } from './cities';
import { steam } from '../ipc/steam';
import { initMultiplayer, mp } from './multiplayer';
import { useMp } from '../store/mpStore';
import { countryName, formatNumber, normalizeLanguage, translator, type MessageKey } from '../i18n';
import { NEWS_LIMIT, restoreNews, storeNews, toNews, type NewsItem } from './news';
import { cellCenter } from '../engine/NukeLayer';

const t = () => translator(normalizeLanguage(useGame.getState().settings.interface.language));

let backend: SimBackend | null = null;

export const TECH_BRANCHES = ['land', 'air', 'naval', 'industry', 'defense'] as const;

function describeEvent(e: GameEvent): string {
  const tr = t();
  const countries = useGame.getState().countries;
  const lang = normalizeLanguage(useGame.getState().settings.interface.language);
  const name = (i: number) => (countries[i] ? countryName(countries[i], lang) : '?');
  switch (e.type) {
    case 'warDeclared':
      return tr(e.joined.length ? 'event.warJoined' : 'event.war', {
        a: name(e.attacker),
        b: name(e.defender),
        n: e.joined.length,
      });
    case 'peaceSigned':
      return tr('event.peace', { a: name(e.a), b: name(e.b) });
    case 'peaceRejected':
      return tr('event.peaceRejected', { b: name(e.to) });
    case 'capitulated':
      return tr('event.capitulated', { a: name(e.country) });
    case 'capitalCaptured':
      return tr('event.capital', { a: name(e.by), b: name(e.country) });
    case 'cityCaptured': {
      const city = cityNear(e.city, countries[e.country]?.iso3);
      return tr('event.city', { a: name(e.by), x: city ? cityName(city, lang) : name(e.country) });
    }
    case 'peaceOffered':
      return tr('event.peaceOffered', { a: name(e.from), b: name(e.to) });
    case 'diploAccepted':
      return tr('event.diploAccepted', { b: name(e.to), x: tr(`diplo.act.${e.action}` as MessageKey) });
    case 'diploRejected':
      return tr('event.diploRejected', { b: name(e.to), x: tr(`diplo.act.${e.action}` as MessageKey) });
    case 'justificationReady':
      return tr('event.justified', { b: name(e.target) });
    case 'pactSigned':
      return tr(e.kind === 'guarantee' ? 'event.pactGuarantee' : 'event.pactSigned', {
        a: name(e.a),
        b: name(e.b),
        x: tr(`diplo.pact.${e.kind === 'guarantee' ? 'alliance' : e.kind}` as MessageKey),
      });
    case 'pactBroken':
      return tr('event.pactBroken', { a: name(e.a), b: name(e.b), x: tr(`diplo.pact.${e.kind}` as MessageKey) });
    case 'objectiveCompleted':
      return tr('event.objective', { x: tr(`obj.${e.kind}` as MessageKey, { b: '' }).replace(/[:：]\s*$/, '') });
    case 'victory':
      return tr('end.victory');
    case 'nuclearStrike': {
      const city = cityNear(e.cell, countries[e.target]?.iso3);
      const where = city && city.cell === e.cell ? cityName(city, lang) : name(e.target);
      return tr(e.intercepted ? 'event.nukeIntercepted' : 'event.nuke', { a: name(e.by), x: where });
    }
    case 'airRaid': {
      const city = cityNear(e.cell, countries[e.target]?.iso3);
      return tr('event.airRaid', { a: name(e.by), x: city ? cityName(city, lang) : name(e.target), n: Math.floor(e.factories) });
    }
    case 'blockade':
      return tr('event.blockade', { a: name(e.country), x: Math.round(e.share * 100) });
    case 'amphibiousLaunched':
      return tr('event.amphibious', { n: e.units, d: e.days });
    case 'landing':
      return tr('event.landing', { a: name(e.country) });
    case 'landingFailed':
      return tr('event.landingFailed');
    case 'orderFailed':
      return tr(`order.fail.${e.reason}` as MessageKey);
    case 'researchDone':
      return tr('event.research', { x: tr(`tech.${TECH_BRANCHES[e.branch] ?? 'land'}` as MessageKey), n: e.level });
    case 'decision':
      return tr(`evt.${e.kind}.title` as MessageKey);
    case 'tensionLevel':
      return tr(`tension.reached.${Math.min(3, Math.max(1, e.level))}` as MessageKey);
    case 'sanctionImposed':
      return tr('event.sanction', { a: name(e.from), b: name(e.to) });
    case 'armsSent':
      return tr('event.arms', { a: name(e.from), b: name(e.to) });
    case 'intervention':
      return tr('event.intervention', { a: name(e.country), b: name(e.with), c: name(e.against) });
    case 'peaceConference':
      return tr('event.conference', { a: name(e.victor), b: name(e.loser) });
    case 'peaceSettled':
      return tr(`event.settled.${e.terms}` as MessageKey, { a: name(e.victor), b: name(e.loser) });
    case 'warThreat':
      return tr('event.warThreat', { a: name(e.from), b: name(e.to) });
    case 'offerReceived':
      return tr('event.offer', { a: name(e.from), x: tr(`diplo.pact.${e.kind}` as MessageKey) });
    case 'fireSupport':
      return tr(e.air ? 'event.airStrike' : 'event.barrage');
    case 'unitTrained':
      return tr('event.trained', { x: tr(`unit.${e.kind}` as MessageKey) });
  }
}

export { describeEvent };

// ---------------------------------------------------------------- sinematik sahneler

/** Hava kanadı birim türü (UNIT_KINDS sırası) */
const AIR_WING = 4;
const RAID_COOLDOWN_TICKS = 24 * 30; // aynı hedef için oyun içi 30 gün
const CINE_GAP_MS = 40_000; // iki hava harekâtı sahnesi arasında gerçek süre
let cinePending = false;
let lastCineEnd = -1e9;
const raidShown = new Map<number, number>();

type StrikeEvent = Extract<GameEvent, { type: 'nuclearStrike' | 'airRaid' }>;

/**
 * Olay için sinematik sahne başlatmayı dener. `true` dönerse sahne oynayacaktır (nükleer
 * patlama sahnenin içinde, füze düştüğü anda tetiklenir).
 */
function tryCinematic(e: StrikeEvent): boolean {
  const g = useGame.getState();
  const s = useSim.getState();
  if (!g.settings.interface.cinematics || !backend) return false;
  if (s.phase !== 'playing' || s.pauseMenuOpen || s.cinematic || cinePending || s.endScreen || s.front) return false;
  if (e.type === 'airRaid') {
    if (performance.now() - lastCineEnd < CINE_GAP_MS) return false;
    const last = raidShown.get(e.cell);
    if (last !== undefined && s.tick - last < RAID_COOLDOWN_TICKS && s.tick >= last) return false;
    raidShown.set(e.cell, s.tick);
  }
  cinePending = true;
  const tr = t();
  const lang = normalizeLanguage(g.settings.interface.language);
  const name = (i: number) => (g.countries[i] ? countryName(g.countries[i], lang) : '?');
  const city = cityNear(e.cell, g.countries[e.target]?.iso3);
  const where = city ? `${cityName(city, lang)}, ${name(e.target)}` : name(e.target);
  const from = g.countries[e.by]?.label ?? cellCenter(e.cell);
  void backend
    .detail(e.by)
    .then((d) => {
      const eq = d?.equipment;
      // Envanter = depodaki uçaklar + hava kanatlarına dağıtılmış olanlar
      const wings = d?.units?.[AIR_WING] ?? 0;
      const perWing = d?.unitCards?.[AIR_WING]?.equipment.find((x) => x[0] === 'fighters')?.[1] ?? 36;
      const fighters = Math.floor((eq?.fighters ?? 0) + wings * perWing);
      const squad = Math.min(9, Math.max(3, 2 + Math.round(Math.log2(fighters / 25 + 1))));
      const base = { nonce: performance.now(), by: e.by, target: e.target, cell: e.cell, from: from as [number, number] };
      const line = `${name(e.by)} → ${where}`;
      if (e.type === 'airRaid') {
        useSim.setState({
          cinematic: {
            ...base,
            kind: 'airRaid',
            planes: squad,
            delivery: 'bomber',
            intercepted: false,
            title: tr('cine.airRaid'),
            line,
            detail: tr('cine.airDetail', { n: squad, f: formatNumber(fighters, lang) }),
          },
        });
        return;
      }
      const delivery = (eq?.hypersonic ?? 0) >= 1 ? 'hypersonic' : (eq?.ballistic_missiles ?? 0) >= 1 ? 'ballistic' : 'bomber';
      const stock = Math.floor(delivery === 'hypersonic' ? (eq?.hypersonic ?? 0) : delivery === 'ballistic' ? (eq?.ballistic_missiles ?? 0) : fighters);
      useSim.setState({
        cinematic: {
          ...base,
          kind: 'nuke',
          planes: delivery === 'bomber' ? (fighters >= 50 ? 3 : 1) : 0,
          delivery,
          intercepted: e.intercepted,
          title: tr(e.intercepted ? 'cine.nukeIntercepted' : 'cine.nuke'),
          line,
          detail: tr(`cine.del.${delivery}` as MessageKey, {
            n: formatNumber(stock, lang),
            w: formatNumber(Math.floor(eq?.nuclear_warheads ?? 0), lang),
          }),
        },
      });
    })
    .catch(() => {
      // Envanter okunamadı: sahnesiz devam (patlama hemen gösterilir)
      if (e.type === 'nuclearStrike' && !e.intercepted) {
        useSim.setState({ blast: { cell: e.cell, nonce: performance.now() } });
        audio.play('nuke');
      }
    })
    .finally(() => {
      cinePending = false;
    });
  return true;
}

/** Sahne boyunca tek oyunculu oyunu durdurur, bitince kaldığı yerden sürdürür. */
function bindCinematicPause() {
  let resume = false;
  useSim.subscribe((s, p) => {
    if (s.cinematic === p.cinematic) return;
    if (s.cinematic && !p.cinematic) {
      resume = !s.paused && !useMp.getState().active;
      if (resume) void backend?.setPaused(true);
    } else if (!s.cinematic && p.cinematic) {
      lastCineEnd = performance.now();
      if (resume && s.phase === 'playing' && !s.pauseMenuOpen) void backend?.setPaused(false);
      resume = false;
    }
  });
}

export async function initSim(countries: CountryMeta[], raster: IdRaster) {
  backend = await createBackend(countries, raster);
  useSim.setState({ backend: backend.kind });
  await backend.subscribe((buf) => {
    try {
      const m = decodeMessage(buf);
      const s = useSim.getState();
      switch (m.kind) {
        case 'frame':
          s.applyFrame(m.frame);
          break;
        case 'units': {
          // Artık var olmayan (yok edilen) birimleri seçimden çıkar
          const ids = new Set<number>();
          for (let i = 0; i < m.units.count; i++) ids.add(m.units.data[i * 12]);
          const sel = s.selectedUnits.filter((id) => ids.has(id));
          useSim.setState(sel.length !== s.selectedUnits.length ? { units: m.units, selectedUnits: sel } : { units: m.units });
          break;
        }
        case 'layers':
          useSim.setState({ layers: m.layers });
          break;
        case 'events': {
          const tick = s.tick;
          useSim.setState({ eventLog: [...m.events.map((event) => ({ event, tick })).reverse(), ...s.eventLog].slice(0, 50) });
          const p = s.player;
          // Dünya gündemi: bildirimlerden bağımsız, dünyadaki her önemli olay kayda geçer
          const fresh = m.events.map((e) => toNews(e, tick, p, s.playerWars)).filter((n): n is NewsItem => n !== null);
          if (fresh.length) useSim.setState({ news: [...fresh.reverse(), ...s.news].slice(0, NEWS_LIMIT) });
          for (const e of m.events) {
            // Steam başarımları
            if (e.type === 'warDeclared' && (e.attacker === p || e.defender === p)) steam.unlock('FIRST_WAR');
            if (e.type === 'capitulated' && e.country !== p && s.playerWars.includes(e.country)) steam.unlock('FIRST_VICTORY');
            if (e.type === 'diploAccepted' && (e.from === p || e.to === p) && e.action === 'alliance') steam.unlock('FIRST_ALLIANCE');
            // Başkalarının diplomasi / eğitim olayları oyuncuyu ilgilendirmez
            if ((e.type === 'diploAccepted' || e.type === 'diploRejected') && e.from !== p) continue;
            if ((e.type === 'justificationReady' || e.type === 'unitTrained') && e.country !== p) continue;
            if (e.type === 'peaceOffered' && e.to !== p && e.from !== p) continue;
            if ((e.type === 'warThreat' || e.type === 'offerReceived') && e.to !== p) continue;
            if ((e.type === 'objectiveCompleted' || e.type === 'victory') && e.country !== p) continue;
            if (e.type === 'peaceConference' && e.victor !== p) continue; // sonucu ayrıca duyurulur
            if (e.type === 'nuclearStrike' && !tryCinematic(e)) {
              if (!e.intercepted) useSim.setState({ blast: { cell: e.cell, nonce: performance.now() } });
              audio.play(e.intercepted ? 'alert' : 'nuke');
            }
            if (e.type === 'airRaid' && (e.by === p || e.target === p)) tryCinematic(e);
            if (e.type === 'fireSupport') {
              if (e.country === p) useSim.setState({ frontFx: { air: e.air, nonce: performance.now() } });
              // Cephe görünümü açıkken sahne zaten gösterir; ayrıca bildirim gerekmez
              if (e.country !== p || useSim.getState().front) continue;
            }
            if (e.type === 'researchDone' && e.country !== p) continue;
            if (e.type === 'decision') continue; // karar ekranı kendisi açılır
            // Hava / deniz harekâtı: yalnızca oyuncuyu ilgilendirenler
            if (e.type === 'airRaid' && e.by !== p && e.target !== p) continue;
            if (e.type === 'blockade' && e.country !== p && !s.playerWars.includes(e.country)) continue;
            if (
              (e.type === 'amphibiousLaunched' || e.type === 'landing' || e.type === 'landingFailed' || e.type === 'orderFailed') &&
              e.country !== p
            )
              continue;
            // Yaptırım / silah yardımı: yalnızca oyuncu ya da savaştığı ülkeler taraf ise
            if (
              (e.type === 'sanctionImposed' || e.type === 'armsSent') &&
              e.from !== p &&
              e.to !== p &&
              !s.playerWars.includes(e.from) &&
              !s.playerWars.includes(e.to)
            )
              continue;
            // Şehir düşüşleri: yalnızca oyuncunun savaşlarında bildirilir
            if (e.type === 'cityCaptured' && e.by !== p && e.country !== p && !s.playerWars.includes(e.country)) continue;
            if (e.type === 'victory') useSim.setState({ endScreen: 'victory' });
            if (e.type === 'capitulated' && e.country === p) useSim.setState({ endScreen: 'defeat' });
            // Dünya haberi paktlar: yalnızca oyuncuyu ilgilendirenler bildirilir
            // (kendisi, komşuları, pakt ortakları ya da savaştığı ülkeler taraf ise).
            if (e.type === 'pactSigned' || e.type === 'pactBroken') {
              const near = new Set<number>([
                p,
                ...(s.playerDetail?.neighbors ?? []),
                ...(s.diploOverview?.pacts.map((x) => x.other) ?? []),
                ...s.playerWars,
              ]);
              if (!near.has(e.a) && !near.has(e.b)) continue;
            }
            const involvesPlayer =
              (e.type === 'warDeclared' && (e.attacker === p || e.defender === p || e.joined.includes(p))) ||
              (e.type === 'peaceSigned' && (e.a === p || e.b === p)) ||
              e.type === 'peaceRejected' ||
              e.type === 'diploRejected' ||
              e.type === 'warThreat' ||
              e.type === 'tensionLevel' ||
              e.type === 'nuclearStrike' ||
              e.type === 'orderFailed' ||
              e.type === 'landingFailed' ||
              (e.type === 'airRaid' && e.target === p) ||
              (e.type === 'blockade' && e.country === p) ||
              (e.type === 'intervention' && e.against === p) ||
              (e.type === 'sanctionImposed' && e.to === p) ||
              (e.type === 'capitulated' && e.country === p) ||
              (e.type === 'capitalCaptured' && e.country === p) ||
              (e.type === 'cityCaptured' && e.country === p);
            if (e.type !== 'nuclearStrike')
              audio.play(
              e.type === 'warDeclared' || e.type === 'intervention' || e.type === 'tensionLevel'
                ? 'war'
                : e.type === 'peaceSigned'
                  ? 'peace'
                  : e.type === 'diploAccepted'
                    ? 'accept'
                    : e.type === 'diploRejected' || e.type === 'peaceRejected'
                      ? 'reject'
                      : e.type === 'unitTrained' || e.type === 'researchDone'
                        ? 'trained'
                        : 'alert',
            );
            toast(describeEvent(e), involvesPlayer && e.type !== 'peaceSigned' ? 'error' : 'info');
          }
          break;
        }
      }
    } catch (e) {
      console.error(e);
    }
  });
  bindCinematicPause();
  await backend.newGame();
  await steam.init();
  await initMultiplayer(
    (why) => {
      // Sunucu kapandı / bağlantı koptu: ana menüye dön, yerel simülasyonu geri getir.
      toast(t()('mp.closed', { x: why }), 'error');
      useGame.getState().select(0);
      useSim.setState({ phase: 'menu', pauseMenuOpen: false, selectedUnits: [], eventLog: [], news: [], newsSeen: 0, newsOpen: false, cinematic: null, front: null });
      void backend?.newGame();
    },
    (code) => toast(t()(code === 'country_taken' ? 'mp.err.countryTaken' : 'mp.err.connect', { x: code }), 'error'),
  );
  // İlişki satırı: odak ülke (seçili, yoksa oyuncu) değişince yenile.
  let lastKey = '';
  const refreshRelations = () => {
    const focus = useGame.getState().selectedId - 1 >= 0 ? useGame.getState().selectedId - 1 : useSim.getState().player;
    const key = `${focus}:${useSim.getState().revision}`;
    if (key === lastKey || !backend) return;
    lastKey = key;
    if (focus < 0) {
      useSim.setState({ relations: null });
      return;
    }
    void backend.relations(focus).then((row) => useSim.setState({ relations: { index: focus, row } }));
  };
  useGame.subscribe((s, p) => s.selectedId !== p.selectedId && refreshRelations());
  // Oyuncunun savaş listesi (üst çubuk rozeti)
  useSim.subscribe((s, p) => {
    if ((s.revision !== p.revision || s.player !== p.player || s.eventLog !== p.eventLog) && backend) {
      if (s.player < 0) {
        if (s.playerWars.length) useSim.setState({ playerWars: [] });
        if (s.playerDetail) useSim.setState({ playerDetail: null, diploOverview: null, objectives: null });
        return;
      }
      void backend.detail(s.player).then((d) => {
        useSim.setState({ playerDetail: d });
        const w = d?.atWarWith ?? [];
        if (w.join() !== useSim.getState().playerWars.join()) useSim.setState({ playerWars: w });
      });
      void backend.diplomacyOverview(s.player).then((diploOverview) => useSim.setState({ diploOverview }));
      void backend.objectives(s.player).then((objectives) => useSim.setState({ objectives }));
      void backend.warSummary(s.player).then((warSummary) => {
        if (warSummary.length || useSim.getState().warSummary.length) useSim.setState({ warSummary });
      });
    }
  });
  useSim.subscribe((s, p) => (s.player !== p.player || s.revision !== p.revision) && refreshRelations());
}

const need = () => {
  if (!backend) throw new Error('Simülasyon hazır değil');
  return backend;
};

/** Çok oyunculuda hız/duraklatma yalnızca ev sahibindedir. */
function hostOnly() {
  const m = useMp.getState();
  if (m.active && !m.host) {
    toast(t()('mp.hostOnly'));
    return false;
  }
  return true;
}

function enterPick() {
  useGame.getState().select(0);
  useSim.setState({ phase: 'pick', pauseMenuOpen: false, selectedUnits: [], eventLog: [], news: [], newsSeen: 0, newsOpen: false, cinematic: null, front: null, player: -1 });
}

export const sim = {
  async hostGame(name: string) {
    await mp.host(name);
    enterPick();
  },

  async joinGame(address: string, name: string) {
    await mp.join(address, name);
    enterPick();
  },

  /** Oturumdan çık ve yerel (tek oyunculu) simülasyona dön. */
  async leaveMultiplayer() {
    if (!useMp.getState().active) return;
    await mp.leave();
    await need().newGame();
  },

  get backend() {
    return backend;
  },

  async newGame() {
    await need().newGame();
    useGame.getState().select(0);
    useSim.setState({ phase: 'pick', pauseMenuOpen: false, selectedUnits: [], eventLog: [], news: [], newsSeen: 0, newsOpen: false, cinematic: null, front: null });
  },

  async playAs(index: number) {
    const b = need();
    await b.command({ type: 'setPlayer', country: index });
    if (useMp.getState().active) {
      // Sunucu ülkeyi verdi mi? (başkası almış olabilir) — oyunu ev sahibi başlatır.
      for (let i = 0; i < 40 && useSim.getState().player !== index; i++) await new Promise((r) => setTimeout(r, 50));
      if (useSim.getState().player === index) {
        useSim.setState({ phase: 'playing' });
        steam.unlock('FIRST_MULTIPLAYER');
        steam.presence(useGame.getState().countries[index]?.name ?? null);
      }
      return;
    }
    await b.setSpeed(1);
    await b.setPaused(false);
    useSim.setState({ phase: 'playing' });
    steam.presence(useGame.getState().countries[index]?.name ?? null);
  },

  async setSpeed(speed: Speed) {
    if (!hostOnly()) return;
    await need().setSpeed(speed);
    if (useSim.getState().paused) await need().setPaused(false);
  },

  async setPaused(paused: boolean) {
    if (useMp.getState().active && !useMp.getState().host) return; // sessiz: menü açılışı vb.
    await need().setPaused(paused);
  },

  async togglePause() {
    if (!hostOnly()) return;
    await need().setPaused(!useSim.getState().paused);
  },

  command: (cmd: SimCommand) => need().command(cmd),
  detail: (index: number) => need().detail(index),
  diplomacy: (player: number, target: number) => need().diplomacy(player, target),
  nuclearPreview: (player: number, cell: number) => need().nuclearPreview(player, cell),
  diplomacyOverview: (player: number) => need().diplomacyOverview(player),
  listSaves: () => need().listSaves(),
  deleteSave: (id: string) => need().deleteSave(id),
  listMods: () => need().listMods(),

  async save(name: string) {
    const info = await need().save(name);
    storeNews(info.id, useSim.getState().news);
    toast(t()('save.saved', { name: info.header.name }));
    return info;
  },

  /** Seçili birimlere hareket emri (dünya koordinatı). */
  async orderMove(lon: number, lat: number) {
    const s = useSim.getState();
    if (s.player < 0 || !s.selectedUnits.length) return;
    audio.play('order');
    await need().command({ type: 'moveUnits', country: s.player, units: s.selectedUnits, cell: lonLatToCell(lon, lat) });
  },

  async stopSelected() {
    const s = useSim.getState();
    if (s.player < 0 || !s.selectedUnits.length) return;
    await need().command({ type: 'stopUnits', country: s.player, units: s.selectedUnits });
  },

  /** Seçili birimleri en yakın iyi ikmalli bölgeye çeker. */
  async resupplySelected() {
    const s = useSim.getState();
    if (s.player < 0 || !s.selectedUnits.length) return;
    audio.play('order');
    await need().command({ type: 'resupply', country: s.player, units: s.selectedUnits });
  },

  async load(id: string) {
    await need().load(id);
    useGame.getState().select(0);
    const news = restoreNews(id);
    useSim.setState({ phase: 'playing', pauseMenuOpen: false, saveDialog: null, selectedUnits: [], eventLog: [], news, newsSeen: news[0]?.id ?? 0, newsOpen: false, cinematic: null, front: null });
    // Menünün kapanması "devam" tetiklemesin: yüklenen oyun duraklatılmış başlar.
    await need().setPaused(true);
  },
};

// Hata ayıklama / otomatik test kancası: adres çubuğunda ?debug varsa store'lar pencereye açılır.
if (typeof window !== 'undefined' && window.location.search.includes('debug')) {
  (window as unknown as { __ww3: unknown }).__ww3 = { useSim, useGame, sim };
}
