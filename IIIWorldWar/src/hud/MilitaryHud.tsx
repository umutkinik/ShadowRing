import { useMemo } from 'react';
import { countryName, formatNumber, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import { U, UNIT_KINDS } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { AssignArmyRow } from './Armies';
import { Icon } from './Icon';
import type { GameIconName } from './gameIcons';

export const KIND_ICON: GameIconName[] = ['visored-helm', 'truck', 'tank', 'cannon', 'jet-fighter', 'battleship'];

function Bar({ value, tone }: { value: number; tone: 'str' | 'org' | 'sup' }) {
  const color = tone === 'str' ? '#5fd3b0' : tone === 'org' ? '#dcb866' : '#7da7e8';
  return (
    <div className="h-1.5 w-full bg-ink-800">
      <div className="h-full" style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, background: color }} />
    </div>
  );
}

/** Seçili birimler (alt orta). */
/** Verilen (çatışmadaki) birliğin muharebesi için cephe görünümünü aç. */
function openFront(unitId: number) {
  const u = useSim.getState().units;
  if (!u) return;
  for (let i = 0; i < u.count; i++) {
    const o = i * U.STRIDE;
    if (u.data[o + U.ID] === unitId) {
      useSim.setState({ front: { lon: u.data[o + U.DEST_LON], lat: u.data[o + U.DEST_LAT] } });
      return;
    }
  }
}

export function UnitPanel() {
  const t = useT();
  const selected = useSim((s) => s.selectedUnits);
  const units = useSim((s) => s.units);

  const rows = useMemo(() => {
    if (!units || !selected.length) return [];
    const want = new Set(selected);
    const out: { id: number; kind: number; str: number; org: number; sup: number; flags: number }[] = [];
    for (let i = 0; i < units.count; i++) {
      const o = i * U.STRIDE;
      const id = units.data[o + U.ID];
      if (!want.has(id)) continue;
      out.push({
        id,
        kind: units.data[o + U.KIND] | 0,
        str: units.data[o + U.STRENGTH],
        org: units.data[o + U.ORG],
        sup: units.data[o + U.SUPPLY],
        flags: units.data[o + U.FLAGS] | 0,
      });
    }
    return out;
  }, [units, selected]);

  if (!rows.length) return null;
  const avg = (k: 'str' | 'org' | 'sup') => rows.reduce((a, r) => a + r[k], 0) / rows.length;
  const byKind = UNIT_KINDS.map((_, k) => rows.filter((r) => r.kind === k).length);

  return (
    <div
      className="hud-panel pointer-events-auto absolute start-1/2 bottom-[7.5rem] w-[min(calc(32rem*var(--panel-scale,1)),46vw)] -translate-x-1/2 p-3 rtl:translate-x-1/2"
      data-testid="unit-panel"
    >
      <div className="flex items-center justify-between">
        <span className="hud-title text-base">{t('units.selected', { n: rows.length })}</span>
        <div className="flex gap-1">
          {rows.some((r) => r.flags & 2) && (
            <button
              className="hud-btn !px-2 text-xs !border-brass-300 !text-brass-300"
              title={t('front.enterHint')}
              data-testid="unit-front"
              onClick={() => openFront(rows.find((r) => r.flags & 2)!.id)}
            >
              {t('front.enter')}
            </button>
          )}
          <button
            className="hud-btn !px-2 text-xs"
            title={t('units.resupplyHint')}
            data-testid="unit-resupply"
            onClick={() => sim.resupplySelected()}
          >
            {t('units.resupply')}
          </button>
          <button className="hud-btn !px-2 text-xs" onClick={() => sim.stopSelected()}>
            {t('units.stop')}
          </button>
          <button className="hud-btn !px-2 text-xs" onClick={() => useSim.setState({ selectedUnits: [] })}>
            {t('units.clear')}
          </button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        {byKind.map((n, k) =>
          n ? (
            <span key={k} className="hud-well flex items-center gap-1.5 px-2 py-0.5 font-semibold">
              <Icon name={KIND_ICON[k]} className="h-4 w-4 text-brass-400" /> {t(`unit.${UNIT_KINDS[k]}` as MessageKey)} ×{n}
            </span>
          ) : null,
        )}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-3 text-[calc(0.75rem*var(--text-scale,1))]">
        {(
          [
            ['units.strength', 'str'],
            ['units.org', 'org'],
            ['units.supply', 'sup'],
          ] as const
        ).map(([label, k]) => (
          <div key={k}>
            <div className="hud-label !text-[calc(0.72rem*var(--text-scale,1))]">
              {t(label)} · {Math.round(avg(k) * 100)}%
            </div>
            <Bar value={avg(k)} tone={k} />
          </div>
        ))}
      </div>
      {rows.length <= 12 && (
        <div className="mt-2 max-h-28 overflow-y-auto">
          {rows.map((r) => (
            <div key={r.id} className="grid grid-cols-[1.2rem_1fr_4rem_4rem_4rem] items-center gap-2 py-0.5 text-xs">
              <Icon name={KIND_ICON[r.kind]} className="h-4 w-4 text-brass-400" />
              <span className="truncate">
                {t(`unit.${UNIT_KINDS[r.kind]}` as MessageKey)} <span className="text-ink-600">#{r.id}</span>
                {r.flags & 2 ? <span className="ms-1 text-alert-500">⚔</span> : null}
              </span>
              <Bar value={r.str} tone="str" />
              <Bar value={r.org} tone="org" />
              <Bar value={r.sup} tone="sup" />
            </div>
          ))}
        </div>
      )}
      <AssignArmyRow />
      <div className="mt-1 text-[calc(0.72rem*var(--text-scale,1))] text-ink-600">{t('units.hint')}</div>
    </div>
  );
}

/** Savaş ilanı onayı. */
export function ConfirmWar() {
  const t = useT();
  const lang = useLang();
  const target = useSim((s) => s.confirmWar);
  const player = useSim((s) => s.player);
  const country = useGame((s) => (target !== null ? s.countries[target] : undefined));
  const ov = useSim((s) => s.diploOverview);
  if (target === null || !country) return null;
  const name = countryName(country, lang);
  const close = () => useSim.setState({ confirmWar: null });
  const justified = !!ov?.justifications.some((j) => j.target === target && j.ready);
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60">
      <div className="hud-panel w-[28rem] border-alert-500/50 p-5" data-testid="confirm-war">
        <h2 className="hud-title text-xl !text-alert-500">{t('war.confirmTitle', { name })}</h2>
        <p className="mt-3 text-sm text-olive-400">{t('war.confirmBody', { name })}</p>
        <p className={`mt-2 text-sm font-semibold ${justified ? 'text-radar-400' : 'text-alert-500'}`}>
          {t(justified ? 'diplo.warJustified' : 'diplo.warUnjustified')}
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="hud-btn text-sm" onClick={close}>
            {t('war.cancel')}
          </button>
          <button
            className="hud-btn text-sm !border-alert-500 !text-alert-500"
            data-testid="confirm-war-yes"
            onClick={() => {
              void sim.command({ type: 'declareWar', country: player, target });
              close();
            }}
          >
            {t('war.confirm')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Oyuncunun savaşları (üst çubuk rozeti). */
export function WarBadge({ enemies }: { enemies: number[] }) {
  const t = useT();
  const lang = useLang();
  const countries = useGame((s) => s.countries);
  const focusCountry = useGame((s) => s.focusCountry);
  if (!enemies.length) return null;
  return (
    <div className="group relative">
      <span
        className="hud-btn flex items-center gap-1.5 !bg-gradient-to-b !from-[#8a2f25] !to-[#56190f] !px-2 text-sm"
        data-testid="war-badge"
      >
        <Icon name="crossed-swords" className="h-4 w-4" /> {t('war.badge', { n: enemies.length })}
      </span>
      <div className="hud-panel invisible absolute end-0 top-full z-30 mt-1 w-56 p-2 group-hover:visible">
        {enemies.map((e) => (
          <button
            key={e}
            className="block w-full px-2 py-0.5 text-start text-sm hover:bg-ink-700"
            onClick={() => focusCountry(e + 1)}
          >
            {countries[e] ? countryName(countries[e], lang) : e}
          </button>
        ))}
      </div>
    </div>
  );
}

export function formatCasualties(n: number, lang: ReturnType<typeof useLang>) {
  return formatNumber(n, lang);
}
