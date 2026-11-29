// Ordu çubuğu (alt orta): oyuncunun orduları — tıkla: seç · çift tıkla: git · duruş düğmesi:
// Elle / Saldır / Savun (Genelkurmay o orduyu cepheye sürer ya da hattı tutar).

import { useMemo } from 'react';
import { useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import { U, UF } from '../sim/frame';
import type { AirMission, Stance } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Icon } from './Icon';
import { KIND_ICON } from './MilitaryHud';
import type { GameIconName } from './gameIcons';

export interface ArmyInfo {
  id: number;
  ids: number[];
  kind: number;
  strength: number;
  engaged: number;
  moving: number;
  bbox: [number, number, number, number];
}

/** Birim karesinden ordu özetleri (ordu 0 = yedek). */
export function useArmies(): ArmyInfo[] {
  const units = useSim((s) => s.units);
  return useMemo(() => {
    const map = new Map<number, ArmyInfo & { kinds: number[] }>();
    if (units) {
      for (let i = 0; i < units.count; i++) {
        const o = i * U.STRIDE;
        const f = units.data[o + U.FLAGS] | 0;
        if (!(f & UF.OWN)) continue;
        const id = (f >> 8) & 0xff;
        let a = map.get(id);
        if (!a) {
          a = { id, ids: [], kind: 0, strength: 0, engaged: 0, moving: 0, bbox: [180, 90, -180, -90], kinds: [0, 0, 0, 0, 0, 0] };
          map.set(id, a);
        }
        a.ids.push(units.data[o + U.ID]);
        a.kinds[units.data[o + U.KIND] | 0]++;
        a.strength += units.data[o + U.STRENGTH];
        if (f & UF.ENGAGED) a.engaged++;
        else if (f & UF.MOVING) a.moving++;
        const [lon, lat] = [units.data[o + U.LON], units.data[o + U.LAT]];
        a.bbox = [Math.min(a.bbox[0], lon), Math.min(a.bbox[1], lat), Math.max(a.bbox[2], lon), Math.max(a.bbox[3], lat)];
      }
    }
    return [...map.values()]
      .map(({ kinds, ...a }) => ({ ...a, kind: kinds.indexOf(Math.max(...kinds)), strength: a.strength / a.ids.length }))
      .sort((a, b) => (a.id || 999) - (b.id || 999));
  }, [units]);
}

export function armyName(t: ReturnType<typeof useT>, a: Pick<ArmyInfo, 'id' | 'kind'>): string {
  if (a.id === 0) return t('army.reserve');
  if (a.kind === 4) return t('army.air');
  if (a.kind === 5) return t('army.navy');
  return t('army.n', { n: a.id });
}

const STANCES: Stance[] = ['manual', 'attack', 'defend'];
const MISSIONS: AirMission[] = ['support', 'superiority', 'strategic'];
const MISSION_ICON: Record<AirMission, GameIconName> = { support: 'crossed-swords', superiority: 'jet-fighter', strategic: 'explosion-rays' };
const STANCE_ICON: Record<Stance, GameIconName> = { manual: 'fist', attack: 'crossed-swords', defend: 'shield' };
const STANCE_TONE: Record<Stance, string> = { manual: 'text-ink-600', attack: 'text-alert-500', defend: 'text-radar-400' };

export function focusArmy(a: ArmyInfo) {
  const [w, s, e, n] = a.bbox;
  useGame.setState({ focusRequest: { bbox: [w - 3, s - 2, e + 3, n + 2], nonce: performance.now() } });
}

export function ArmyBar() {
  const t = useT();
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const selected = useSim((s) => s.selectedUnits);
  const detail = useSim((s) => s.playerDetail);
  const armies = useArmies();
  if (phase !== 'playing' || player < 0 || !armies.length) return null;
  const sel = new Set(selected);
  const missionOf = (id: number): AirMission => detail?.armies.find((x) => x.id === id)?.mission ?? 'support';
  const stanceOf = (id: number): Stance => detail?.armies.find((x) => x.id === id)?.stance ?? 'manual';

  return (
    <div
      className="pointer-events-none absolute start-[calc(min(25rem*var(--panel-scale,1),44vw)+1.5rem)] end-[calc(min(21rem*var(--panel-scale,1),36vw)+1.5rem)] bottom-14 flex justify-center"
      data-testid="army-bar"
    >
      <div className="pointer-events-auto flex max-w-full gap-1 overflow-x-auto">
      {armies.map((a) => {
        const active = a.ids.length > 0 && a.ids.every((id) => sel.has(id));
        const stance = stanceOf(a.id);
        const next = STANCES[(STANCES.indexOf(stance) + 1) % STANCES.length];
        return (
          <div
            key={a.id}
            className={`hud-panel flex shrink-0 items-stretch ${active ? '!border-brass-300' : ''} ${
              a.engaged ? 'shadow-[inset_0_-3px_0_#c0392b]' : a.moving ? 'shadow-[inset_0_-3px_0_#5aa469]' : ''
            }`}
            data-army={a.id}
          >
            <button
              className="flex items-center gap-1.5 px-2 py-1 text-start hover:brightness-125"
              title={t('army.hint')}
              onClick={() => useSim.setState({ selectedUnits: a.ids })}
              onDoubleClick={() => focusArmy(a)}
            >
              <Icon name={a.id === 0 ? 'stack' : KIND_ICON[a.kind]} className="h-6 w-6 text-brass-300" />
              <span>
                <span className="block text-[calc(0.74rem*var(--text-scale,1))] leading-tight font-bold whitespace-nowrap text-ink-100">
                  {armyName(t, a)}
                </span>
                <span className="flex items-center gap-1 font-mono text-[calc(0.66rem*var(--text-scale,1))] leading-tight text-olive-400">
                  {a.ids.length}
                  {a.engaged > 0 && <span className="text-alert-500">⚔{a.engaged}</span>}
                </span>
                <span className="mt-0.5 block h-1 w-14 bg-ink-800">
                  <span className="block h-full bg-[#5fd3b0]" style={{ width: `${Math.round(a.strength * 100)}%` }} />
                </span>
              </span>
            </button>
            {a.id !== 0 && a.kind === 4 && (
              <button
                className="flex flex-col items-center justify-center border-s border-white/10 px-1.5 hover:bg-white/5"
                title={`${t(`air.mission.${missionOf(a.id)}` as MessageKey)} — ${t(`air.missionHint.${missionOf(a.id)}` as MessageKey)}`}
                data-testid={`air-mission-${a.id}`}
                data-mission={missionOf(a.id)}
                onClick={() =>
                  sim.command({
                    type: 'setAirMission',
                    country: player,
                    army: a.id,
                    mission: MISSIONS[(MISSIONS.indexOf(missionOf(a.id)) + 1) % MISSIONS.length],
                  })
                }
              >
                <Icon name={MISSION_ICON[missionOf(a.id)]} className="h-4 w-4 text-brass-300" />
                <span className="text-[calc(0.58rem*var(--text-scale,1))] font-bold whitespace-nowrap text-brass-300 uppercase">
                  {t(`air.mission.${missionOf(a.id)}` as MessageKey)}
                </span>
              </button>
            )}
            {a.id !== 0 && a.kind !== 4 && (
              <button
                className="flex flex-col items-center justify-center border-s border-white/10 px-1.5 hover:bg-white/5"
                title={`${t(`army.stance.${stance}` as MessageKey)} — ${t(`army.stanceHint.${stance}` as MessageKey)}`}
                data-testid={`army-stance-${a.id}`}
                data-stance={stance}
                onClick={() => sim.command({ type: 'setArmyStance', country: player, army: a.id, stance: next })}
              >
                <Icon name={STANCE_ICON[stance]} className={`h-4 w-4 ${STANCE_TONE[stance]}`} />
                <span className={`text-[calc(0.58rem*var(--text-scale,1))] font-bold uppercase ${STANCE_TONE[stance]}`}>
                  {t(`army.stance.${stance}` as MessageKey)}
                </span>
              </button>
            )}
          </div>
        );
      })}
      </div>
    </div>
  );
}

/** Seçili birlikleri bir orduya bağlama satırı (birim panelinde). */
export function AssignArmyRow() {
  const t = useT();
  const player = useSim((s) => s.player);
  const selected = useSim((s) => s.selectedUnits);
  const armies = useArmies();
  if (player < 0 || !selected.length) return null;
  const used = new Set(armies.map((a) => a.id));
  let free = 1;
  while (used.has(free) && free < 255) free++;
  const assign = (army: number) => sim.command({ type: 'assignArmy', country: player, units: selected, army });
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 text-[calc(0.72rem*var(--text-scale,1))]">
      <span className="text-olive-400">{t('army.assign')}</span>
      {armies
        .filter((a) => a.id !== 0)
        .map((a) => (
          <button key={a.id} className="hud-btn !px-1.5 !py-0 text-xs" title={armyName(t, a)} onClick={() => assign(a.id)}>
            {a.id}
          </button>
        ))}
      <button className="hud-btn !px-1.5 !py-0 text-xs" data-testid="army-new" onClick={() => assign(free)}>
        + {t('army.new')}
      </button>
      <button className="hud-btn !px-1.5 !py-0 text-xs" onClick={() => assign(0)}>
        {t('army.reserve')}
      </button>
    </div>
  );
}
