// Cephe görünümü: süren bir muharebeye yakından bakış ve doğrudan komuta.
// Sahne (front/FrontScene) muharebeyi canlandırır; buradaki düğmeler simülasyona gerçek emir
// gönderir: taktik (dengeli / taarruz / siper), topçu ateşi, hava saldırısı, geri çekilme.

import { useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../audio/audio';
import { loadUnitModels } from '../engine/unitModels';
import { politicalColor } from '../engine/palette';
import { findFronts, sectorAt, type Battle, type BattleUnit } from '../front/battle';
import { FrontScene, type Theme } from '../front/FrontScene';
import { countryName, useLang, useT, type MessageKey } from '../i18n';
import { cityName, cityNear } from '../sim/cities';
import { sim } from '../sim/controller';
import { loadTerrain, terrainAt } from '../sim/terrain';
import { lonLatToCell } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';
import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const TACTICS = ['balanced', 'assault', 'hold'] as const;
const TACTIC_ICON: Record<(typeof TACTICS)[number], GameIconName> = {
  balanced: 'scales',
  assault: 'sword-clash',
  hold: 'checked-shield',
};

function themeFor(lon: number, lat: number): Theme {
  const t = terrainAt(lon, lat);
  if (!t) return 'grass';
  if (t.kind === 'arctic' || t.kind === 'highMountain' || Math.abs(lat) > 57) return 'snow';
  if (t.kind === 'forest') return 'forest';
  if (t.kind === 'mountain') return 'rock';
  // Kuşak olarak kurak bölgeler (Kuzey Afrika, Orta Doğu, Orta Asya bozkırı)
  if (Math.abs(lat) < 36 && Math.abs(lat) > 14 && lon > -18 && lon < 78) return 'dry';
  return 'grass';
}

function SideCard({ units, country, align }: { units: BattleUnit[]; country: number; align: 'start' | 'end' }) {
  const t = useT();
  const lang = useLang();
  const c = useGame((s) => s.countries[country]);
  const str = units.reduce((a, u) => a + u.strength, 0) / Math.max(units.length, 1);
  const org = units.reduce((a, u) => a + u.org, 0) / Math.max(units.length, 1);
  const bar = (v: number, color: string) => (
    <div className="h-1.5 w-full bg-ink-800">
      <div className="h-full" style={{ width: `${Math.round(Math.min(1, v) * 100)}%`, background: color }} />
    </div>
  );
  return (
    <div className={`hud-panel w-[min(22rem,34vw)] p-2.5 ${align === 'end' ? 'text-end' : ''}`}>
      <div className={`flex items-center gap-2 ${align === 'end' ? 'flex-row-reverse' : ''}`}>
        <Flag iso2={c?.iso2} className="h-6" />
        <span className="hud-title min-w-0 flex-1 truncate text-base">{c ? countryName(c, lang) : '?'}</span>
        <span className="font-mono text-sm text-olive-400">{t('front.units', { n: units.length })}</span>
      </div>
      <div className="mt-2 space-y-1 text-[calc(0.7rem*var(--text-scale,1))] text-olive-400">
        <div>
          {t('units.strength')} · {Math.round(str * 100)}%
        </div>
        {bar(str, 'linear-gradient(#58d6bd,#2c8f7c)')}
        <div>
          {t('units.org')} · {Math.round(org * 100)}%
        </div>
        {bar(org, 'linear-gradient(#f0c268,#b9822a)')}
      </div>
    </div>
  );
}

export function FrontView() {
  const t = useT();
  const lang = useLang();
  const front = useSim((s) => s.front);
  const units = useSim((s) => s.units);
  const paused = useSim((s) => s.paused);
  const player = useSim((s) => s.player);
  const fx = useSim((s) => s.frontFx);
  const countries = useGame((s) => s.countries);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sceneRef = useRef<FrontScene | null>(null);
  const keyRef = useRef<{ lon: number; lat: number } | null>(null);
  const [ended, setEnded] = useState(false);
  const [last, setLast] = useState<Battle | null>(null);

  // Görünüm kesimi izler: cephe ilerledikçe merkez iki tarafın ortasına kayar; temas koparsa
  // yakındaki bir sonraki temas noktasına geçer.
  const battle = useMemo(() => {
    if (!front) return null;
    const key = keyRef.current ?? front;
    const here = sectorAt(units, key.lon, key.lat);
    if (here) return here;
    const next = findFronts(units).find((f) => Math.abs(f.lon - key.lon) < 4 && Math.abs(f.lat - key.lat) < 4);
    return next ? sectorAt(units, next.lon, next.lat) : null;
  }, [front, units]);

  const lostAt = useRef(0);
  useEffect(() => {
    if (!front) {
      keyRef.current = null;
      lostAt.current = 0;
      setEnded(false);
      setLast(null);
      return;
    }
    if (battle) {
      keyRef.current = { lon: battle.lon, lat: battle.lat };
      lostAt.current = 0;
      setLast(battle);
      setEnded(false);
    } else if (last) {
      // Kısa kesintiler (sis, hücre değişimi) bitiş sayılmaz
      if (!lostAt.current) lostAt.current = performance.now();
      else if (performance.now() - lostAt.current > 5000) setEnded(true);
    }
  }, [front, battle, units]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sahne: görünüm açıldığında kurulur
  const open = front !== null;
  useEffect(() => {
    if (!open || !canvasRef.current || !front) return;
    let dead = false;
    let scene: FrontScene | null = null;
    const b = sectorAt(useSim.getState().units, front.lon, front.lat);
    void Promise.all([loadUnitModels(), loadTerrain()]).then(([models]) => {
      if (dead || !canvasRef.current) return;
      const g = useGame.getState();
      const rgb = (i: number): [number, number, number] => {
        const c = g.countries[i];
        const [r, gg, bb] = c ? politicalColor(c) : [120, 120, 120];
        return [r / 255, gg / 255, bb / 255];
      };
      const cell = lonLatToCell(front.lon, front.lat);
      const city = cityNear(cell);
      let boomAt = 0;
      scene = new FrontScene(canvasRef.current, {
        theme: themeFor(front.lon, front.lat),
        urban: !!city && city.cell === cell,
        models,
        ownColor: rgb(useSim.getState().player),
        enemyColor: rgb(b?.enemy ?? 0),
        seed: cell + 7,
        onBoom: (big) => {
          const now = performance.now();
          if (now - boomAt < (big ? 250 : 700)) return;
          boomAt = now;
          audio.play('bomb');
        },
      });
      sceneRef.current = scene;
      if (b) scene.setState(b);
      scene.setRunning(!useSim.getState().paused);
    });
    return () => {
      dead = true;
      scene?.dispose();
      sceneRef.current = null;
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (battle) sceneRef.current?.setState(battle);
    else if (ended) sceneRef.current?.setState({ ours: last?.ours ?? [], theirs: [], artillery: [], role: last?.role ?? 'attack', hot: false });
  }, [battle, ended]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => sceneRef.current?.setRunning(!paused), [paused]);
  // Ateş desteği simülasyonda vurduğunda sahnede de görünür
  useEffect(() => {
    if (!fx || !open) return;
    if (fx.air) sceneRef.current?.airStrike();
    else sceneRef.current?.barrage();
  }, [fx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kısayollar: Esc = haritaya dön, boşluk = duraklat (oyunun kendi kısayollarından önce)
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        useSim.setState({ front: null });
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!front) return null;
  const b = battle ?? last;
  const mine = (b?.ours ?? []).filter((u) => u.own);
  const ids = mine.map((u) => u.id);
  const tactic = mine.length ? TACTICS[mine[0].tactic] ?? 'balanced' : 'balanced';
  const artReady = (b?.artillery ?? []).filter((u) => u.ready && u.supply > 0.3).length;
  const hot = battle?.hot ?? false;
  const airReady = (b?.air ?? []).filter((u) => u.ready && u.supply > 0.3).length;
  const cell = lonLatToCell(front.lon, front.lat);
  const city = b ? cityNear(lonLatToCell(b.lon, b.lat)) : cityNear(cell);
  const terrain = b ? terrainAt(b.lon, b.lat) : null;
  const close = () => useSim.setState({ front: null });
  const order = (cmd: Parameters<typeof sim.command>[0]) => {
    audio.play('order');
    void sim.command(cmd);
  };
  const live = !!battle && !ended;
  // Taktik doğrudan komutadır: taarruz birlikleri düşman mevzisine sürer, siper yerinde tutar
  const setTactic = (k: (typeof TACTICS)[number]) => {
    if (!b) return;
    order({ type: 'setTactic', country: player, units: ids, tactic: k });
    if (k === 'assault') void sim.command({ type: 'moveUnits', country: player, units: ids, cell: lonLatToCell(b.enemyLon, b.enemyLat) });
    else if (k === 'hold') void sim.command({ type: 'stopUnits', country: player, units: ids });
  };

  return (
    <div className="pointer-events-auto absolute inset-0 z-[45] bg-black" data-testid="front-view">
      <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="pointer-events-auto">{b && <SideCard units={b.ours} country={player} align="start" />}</div>
          <div className="hud-panel pointer-events-auto px-4 py-2 text-center">
            <div className="hud-title text-base tracking-[0.18em]">
              {city ? t('front.near', { x: cityName(city, lang) }) : t('front.title')}
            </div>
            <div className="mt-0.5 text-[calc(0.76rem*var(--text-scale,1))] text-olive-400">
              {b && t(!hot ? 'front.standoff' : b.role === 'attack' ? 'front.attacking' : 'front.defending')}
              {terrain && ` · ${t(`terrain.${terrain.kind}` as MessageKey)}`}
              {terrain && terrain.defense > 1.01 && ` · ${t('front.defBonus', { x: Math.round((terrain.defense - 1) * 100) })}`}
            </div>
            <div className="mt-1.5 flex justify-center gap-1.5">
              <button className="hud-btn !px-2.5 text-xs" data-testid="front-pause" onClick={() => void sim.togglePause()}>
                {t(paused ? 'front.resume' : 'front.pause')}
              </button>
              <button className="hud-btn !px-2.5 text-xs" data-testid="front-close" onClick={close}>
                {t('front.back')}
              </button>
            </div>
          </div>
          <div className="pointer-events-auto">{b && <SideCard units={b.theirs} country={b.enemy} align="end" />}</div>
        </div>

        {ended && (
          <div className="pointer-events-auto mx-auto hud-panel px-6 py-4 text-center" data-testid="front-ended">
            <div className="hud-title text-lg">{t('front.ended')}</div>
            <p className="mt-1 text-sm text-olive-400">{t('front.endedHint')}</p>
            <button className="hud-btn mt-3 text-sm" onClick={close}>
              {t('front.back')}
            </button>
          </div>
        )}

        <div className="pointer-events-auto mx-auto flex flex-wrap items-stretch justify-center gap-2">
          <div className="hud-panel flex items-stretch gap-1 p-1.5">
            {TACTICS.map((k) => (
              <button
                key={k}
                disabled={!live}
                className={`hud-btn flex w-[9.5rem] flex-col items-center gap-0.5 !px-2 !py-1.5 ${tactic === k ? '!border-brass-300 !text-brass-300' : ''}`}
                data-testid={`front-tactic-${k}`}
                title={t(`front.tactic.${k}.hint` as MessageKey)}
                onClick={() => setTactic(k)}
              >
                <Icon name={TACTIC_ICON[k]} className="h-6 w-6" />
                <span className="text-sm">{t(`front.tactic.${k}` as MessageKey)}</span>
                <span className="text-[calc(0.62rem*var(--text-scale,1))] font-normal normal-case tracking-normal text-olive-400">
                  {t(`front.tactic.${k}.short` as MessageKey)}
                </span>
              </button>
            ))}
          </div>
          <div className="hud-panel flex items-stretch gap-1 p-1.5">
            <button
              disabled={!live || artReady === 0}
              className="hud-btn flex w-[9.5rem] flex-col items-center gap-0.5 !px-2 !py-1.5"
              data-testid="front-barrage"
              title={t('front.barrage.hint')}
              onClick={() => order({ type: 'fireSupport', country: player, units: ids, air: false })}
            >
              <Icon name="artillery-shell" className="h-6 w-6" />
              <span className="text-sm">{t('front.barrage')}</span>
              <span className="text-[calc(0.62rem*var(--text-scale,1))] font-normal normal-case tracking-normal text-olive-400">
                {t('front.ready', { n: artReady, m: b?.artillery.length ?? 0 })}
              </span>
            </button>
            <button
              disabled={!live || airReady === 0}
              className="hud-btn flex w-[9.5rem] flex-col items-center gap-0.5 !px-2 !py-1.5"
              data-testid="front-airstrike"
              title={t('front.air.hint')}
              onClick={() => order({ type: 'fireSupport', country: player, units: ids, air: true })}
            >
              <Icon name="jet-fighter" className="h-6 w-6" />
              <span className="text-sm">{t('front.air')}</span>
              <span className="text-[calc(0.62rem*var(--text-scale,1))] font-normal normal-case tracking-normal text-olive-400">
                {t('front.ready', { n: airReady, m: b?.air.length ?? 0 })}
              </span>
            </button>
            <button
              disabled={!live}
              className="hud-btn flex w-[9.5rem] flex-col items-center gap-0.5 !px-2 !py-1.5 !border-alert-500/70"
              data-testid="front-retreat"
              title={t('front.retreat.hint')}
              onClick={() => {
                order({ type: 'stopUnits', country: player, units: ids });
                void sim.command({ type: 'resupply', country: player, units: ids });
                close();
              }}
            >
              <Icon name="sprint" className="h-6 w-6" />
              <span className="text-sm">{t('front.retreat')}</span>
              <span className="text-[calc(0.62rem*var(--text-scale,1))] font-normal normal-case tracking-normal text-olive-400">
                {t('front.retreat.short')}
              </span>
            </button>
          </div>
        </div>
      </div>
      {countries.length === 0 && null}
    </div>
  );
}
