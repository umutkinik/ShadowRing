// Savaş paneli (sağ üst): her düşman için cephe durumu, süren muharebeler ve son olaylar.

import { useMemo, useState } from 'react';
import { countryName, formatNumber, useLang, useT } from '../i18n';
import { describeEvent } from '../sim/controller';
import { U, UF } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Flag, Icon } from './Icon';

const MAX_ROWS = 6;

function HoldBar({ value, tone, label }: { value: number; tone: 'us' | 'them'; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="flex items-center gap-2 text-[calc(0.7rem*var(--text-scale,1))] text-olive-400">
      <span className="w-[7.5rem] shrink-0 truncate">{label}</span>
      <div className="hud-well h-2 flex-1 overflow-hidden !p-0">
        <div
          className="h-full transition-[width] duration-500"
          style={{
            width: `${pct}%`,
            background: tone === 'us' ? 'linear-gradient(#7fd08a,#3f8a4c)' : 'linear-gradient(#e2705c,#9a2e20)',
          }}
        />
      </div>
      <span className="w-8 shrink-0 text-end font-mono text-ink-100">{pct}%</span>
    </div>
  );
}

export function WarPanel() {
  const t = useT();
  const lang = useLang();
  const phase = useSim((s) => s.phase);
  const fronts = useSim((s) => s.warSummary);
  const units = useSim((s) => s.units);
  const log = useSim((s) => s.eventLog);
  const countries = useGame((s) => s.countries);
  const focusCountry = useGame((s) => s.focusCountry);
  const [open, setOpen] = useState(true);

  // Çatışmadaki kendi birliklerimiz ≈ süren muharebe sayısı
  const battles = useMemo(() => {
    if (!units) return 0;
    let n = 0;
    for (let i = 0; i < units.count; i++) {
      const f = units.data[i * U.STRIDE + U.FLAGS] | 0;
      if (f & UF.OWN && f & UF.ENGAGED) n++;
    }
    return n;
  }, [units]);

  const sorted = useMemo(
    () => [...fronts].sort((a, b) => b.weHold + b.theyHold - (a.weHold + a.theyHold) || b.enemyUnits - a.enemyUnits),
    [fronts],
  );

  if (phase !== 'playing' || !fronts.length) return null;
  const rows = sorted.slice(0, MAX_ROWS);

  return (
    <aside
      className="hud-panel pointer-events-auto absolute end-2 top-16 w-[21rem] overflow-hidden"
      data-testid="war-panel"
    >
      <button
        className="hud-ribbon flex w-full items-center gap-2 px-3 py-1.5 text-start"
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="crossed-swords" className="h-4 w-4 text-alert-500" />
        <span className="hud-title flex-1 text-sm">{t('warpanel.title')}</span>
        {battles > 0 && (
          <span className="animate-pulse text-[calc(0.72rem*var(--text-scale,1))] text-alert-500">
            {t('warpanel.battles', { n: battles })}
          </span>
        )}
      </button>
      {open && (
        <div className="max-h-[calc(100vh-16rem)] space-y-2 overflow-y-auto p-2">
          {rows.map((f) => {
            const c = countries[f.enemy];
            return (
              <div key={f.enemy} className={`hud-well p-2 ${f.enemyCapitulated ? 'opacity-50' : ''}`}>
                <button
                  className="mb-1 flex w-full items-center gap-2 text-start hover:brightness-125"
                  onClick={() => focusCountry(f.enemy + 1)}
                >
                  <Flag iso2={c?.iso2} className="h-4" />
                  <span className="flex-1 truncate text-sm text-ink-100">{c ? countryName(c, lang) : f.enemy}</span>
                  <span className="text-[calc(0.7rem*var(--text-scale,1))] text-olive-400">
                    {t('warpanel.units', { n: f.enemyUnits })}
                  </span>
                  <span className="flex items-center gap-1 font-mono text-[calc(0.7rem*var(--text-scale,1))] text-alert-500">
                    <Icon name="crossed-swords" className="h-3 w-3" />
                    {formatNumber(f.enemyCasualties, lang)}
                  </span>
                </button>
                <HoldBar value={f.weHold} tone="us" label={t('warpanel.weHold')} />
                <HoldBar value={f.theyHold} tone="them" label={t('warpanel.theyHold')} />
              </div>
            );
          })}
          {sorted.length > rows.length && (
            <div className="px-1 text-[calc(0.72rem*var(--text-scale,1))] text-ink-600">
              {t('warpanel.more', { n: sorted.length - rows.length })}
            </div>
          )}
          {log.length > 0 && (
            <div>
              <div className="hud-title px-1 pb-1 text-[calc(0.7rem*var(--text-scale,1))]">{t('warpanel.events')}</div>
              <ul className="space-y-0.5 px-1 text-[calc(0.72rem*var(--text-scale,1))] text-olive-400">
                {log.slice(0, 4).map((l, i) => (
                  <li key={`${l.tick}-${i}`} className={i === 0 ? 'text-ink-100' : ''}>
                    {describeEvent(l.event)}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
