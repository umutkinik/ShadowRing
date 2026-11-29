// Hedefler paneli (sağ sütun) ve zafer / yenilgi ekranı.

import { useState } from 'react';
import { countryName, formatNumber, formatPercent, formatUsdCompact, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import type { ObjectiveView } from '../sim/types';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';

import { Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const ICON: Record<string, GameIconName> = {
  economy: 'profit',
  industry: 'factory',
  army: 'visored-helm',
  diplomacy: 'shaking-hands',
  rival: 'crossed-swords',
  stability: 'scales',
};
const TAB: Record<string, 'economy' | 'military' | 'diplomacy' | 'overview'> = {
  economy: 'economy',
  industry: 'economy',
  army: 'military',
  diplomacy: 'diplomacy',
  stability: 'overview',
};

export function ObjectivesPanel() {
  const t = useT();
  const lang = useLang();
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const obj = useSim((s) => s.objectives);
  const countries = useGame((g) => g.countries);
  const [open, setOpen] = useState(true);
  if (phase !== 'playing' || player < 0 || !obj) return null;

  const value = (o: ObjectiveView) => {
    switch (o.kind) {
      case 'economy':
        return `${formatUsdCompact(o.current, lang)} / ${formatUsdCompact(o.goal, lang)}`;
      case 'stability':
        return `${formatPercent(o.current, lang, 0)} / ${formatPercent(o.goal, lang, 0)}`;
      case 'rival':
        return '';
      default:
        return `${formatNumber(Math.floor(o.current), lang)} / ${formatNumber(o.goal, lang)}`;
    }
  };
  const go = (o: ObjectiveView) => {
    const g = useGame.getState();
    if (o.kind === 'rival' && o.target !== null) {
      useGame.setState({ panelTab: 'diplomacy' });
      g.focusCountry(o.target + 1);
    } else {
      useGame.setState({ panelTab: TAB[o.kind] ?? 'overview' });
      g.select(player + 1);
    }
  };

  return (
    <aside className="hud-panel pointer-events-auto shrink-0 overflow-hidden" data-testid="objectives">
      <button className="hud-ribbon flex w-full items-center gap-2 px-3 py-1.5 text-start" onClick={() => setOpen((o) => !o)}>
        <Icon name="flag-objective" className="h-4 w-4 text-brass-300" />
        <span className="hud-title flex-1 text-sm">{t('obj.title')}</span>
        <span className="font-mono text-xs text-khaki" title={t('obj.score')}>
          {obj.score}%
        </span>
      </button>
      {open && (
        <div className="space-y-1 p-2">
          {obj.items.map((o) => {
            const rival = o.target !== null && o.target !== undefined ? countries[o.target] : undefined;
            return (
              <button
                key={o.kind}
                className={`block w-full px-1.5 py-1 text-start hover:bg-white/5 ${o.done ? 'opacity-60' : ''}`}
                data-objective={o.kind}
                data-done={o.done}
                onClick={() => go(o)}
              >
                <span className="flex items-center gap-2">
                  <Icon name={o.done ? 'check-mark' : ICON[o.kind]} className={`h-4 w-4 shrink-0 ${o.done ? 'text-radar-400' : 'text-brass-300'}`} />
                  <span className="min-w-0 flex-1 truncate text-sm font-bold text-ink-100">
                    {t(`obj.${o.kind}` as MessageKey, { b: rival ? countryName(rival, lang) : '' })}
                  </span>
                  <span className="shrink-0 font-mono text-[calc(0.66rem*var(--text-scale,1))] text-olive-400">{value(o)}</span>
                </span>
                <span className="mt-1 block h-1.5 bg-ink-800">
                  <span
                    className="block h-full transition-[width] duration-500"
                    style={{
                      width: `${Math.round(o.progress * 100)}%`,
                      background: o.done ? 'linear-gradient(#7fd08a,#3f8a4c)' : 'linear-gradient(#e6c777,#9a7a2e)',
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

/** Zafer / yenilgi ekranı. */
export function EndScreen() {
  const t = useT();
  const lang = useLang();
  const end = useSim((s) => s.endScreen);
  const player = useSim((s) => s.player);
  const country = useGame((g) => g.countries[player]);
  if (!end) return null;
  const win = end === 'victory';
  const close = () => useSim.setState({ endScreen: null });
  return (
    <div className="pointer-events-auto absolute inset-0 z-50 flex items-center justify-center bg-black/70">
      <div className={`hud-panel w-[30rem] overflow-hidden ${win ? '' : 'border-alert-500/50'}`} data-testid="end-screen">
        <h2 className={`hud-ribbon hud-title flex items-center justify-center gap-3 py-3 text-3xl ${win ? '' : '!text-alert-500'}`}>
          <Icon name={win ? 'crown' : 'broken-shield'} className="h-8 w-8" />
          {t(win ? 'end.victory' : 'end.defeat')}
        </h2>
        <p className="px-6 pt-4 text-center text-olive-400">
          {t(win ? 'end.victoryBody' : 'end.defeatBody', { a: country ? countryName(country, lang) : '' })}
        </p>
        <div className="flex justify-center gap-2 p-5">
          <button className="hud-btn text-sm" data-testid="end-continue" onClick={close}>
            {t(win ? 'end.continue' : 'end.observe')}
          </button>
          <button
            className="hud-btn text-sm"
            onClick={() => {
              close();
              void sim.setPaused(true);
              void sim.leaveMultiplayer();
              useGame.getState().select(0);
              useSim.setState({ phase: 'menu' });
            }}
          >
            {t('pause.mainMenu')}
          </button>
        </div>
      </div>
    </div>
  );
}
