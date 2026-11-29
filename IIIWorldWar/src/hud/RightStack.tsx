// Sağ sütun: savaş durumu, diplomatik mesajlar (teklif / tehdit) ve ilk-oyun rehberi.

import { useEffect, useMemo, useState } from 'react';
import { countryName, useLang, useT, type MessageKey } from '../i18n';
import { sim } from '../sim/controller';
import { U, UF } from '../sim/frame';
import { useGame } from '../store/gameStore';
import { toast, useSim } from '../store/simStore';

import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';
import { PlayersPanel } from './Multiplayer';
import { ObjectivesPanel } from './Objectives';
import { WarPanel } from './WarPanel';

function Messages() {
  const t = useT();
  const lang = useLang();
  const player = useSim((s) => s.player);
  const ov = useSim((s) => s.diploOverview);
  const countries = useGame((g) => g.countries);
  const focusCountry = useGame((g) => g.focusCountry);
  if (player < 0 || !ov || (!ov.offers.length && !ov.threats.length)) return null;
  const name = (i: number) => (countries[i] ? countryName(countries[i], lang) : '?');
  const open = (i: number) => {
    useGame.setState({ panelTab: 'diplomacy' });
    focusCountry(i + 1);
  };
  return (
    <aside className="hud-panel pointer-events-auto shrink-0 overflow-hidden" data-testid="messages">
      <div className="hud-ribbon flex items-center gap-2 px-3 py-1.5">
        <Icon name="scroll-unfurled" className="h-4 w-4 text-brass-300" />
        <span className="hud-title text-sm">{t('offers.title')}</span>
      </div>
      <div className="space-y-2 p-2">
        {ov.threats.map((th) => (
          <button
            key={`t${th.target}`}
            className="hud-well block w-full border-alert-500/50 p-2 text-start hover:brightness-125"
            onClick={() => open(th.target)}
          >
            <div className="flex items-center gap-2 text-sm font-bold text-alert-500">
              <Flag iso2={countries[th.target]?.iso2} className="h-4" />
              <span className="min-w-0 flex-1">{t('offers.threat', { a: name(th.target) })}</span>
            </div>
            <div className="mt-1 text-[calc(0.72rem*var(--text-scale,1))] text-olive-400">
              {th.ready ? t('offers.threatReady') : t('diplo.daysLeft', { n: th.daysLeft })}
            </div>
            <div className="mt-1 h-1.5 bg-ink-800">
              <div className="h-full" style={{ width: `${Math.round(th.progress * 100)}%`, background: 'linear-gradient(#e2705c,#9a2e20)' }} />
            </div>
          </button>
        ))}
        {ov.offers.map((o) => (
          <div key={`o${o.from}`} className="hud-well p-2">
            <button className="flex w-full items-center gap-2 text-start text-sm font-bold text-ink-100" onClick={() => open(o.from)}>
              <Flag iso2={countries[o.from]?.iso2} className="h-4" />
              <span className="min-w-0 flex-1">
                {t('offers.offer', { a: name(o.from), x: t(`diplo.pact.${o.kind}` as MessageKey) })}
              </span>
            </button>
            <div className="mt-1 text-[calc(0.72rem*var(--text-scale,1))] text-olive-400">
              {t(`diplo.desc.${o.kind}` as MessageKey)} · {t('diplo.daysLeft', { n: o.daysLeft })}
            </div>
            <div className="mt-1.5 flex gap-1.5">
              <button
                className="hud-btn flex-1 !py-1 text-xs"
                data-testid="offer-accept"
                onClick={() => sim.command({ type: 'answerOffer', country: player, from: o.from, accept: true })}
              >
                {t('offers.accept')}
              </button>
              <button
                className="hud-btn flex-1 !py-1 text-xs"
                onClick={() => sim.command({ type: 'answerOffer', country: player, from: o.from, accept: false })}
              >
                {t('offers.decline')}
              </button>
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}

const GUIDE_KEY = 'ww3.guide';
type StepId = 'time' | 'build' | 'train' | 'diplo' | 'move';
const STEPS: { id: StepId; icon: GameIconName }[] = [
  { id: 'time', icon: 'play-button' },
  { id: 'build', icon: 'factory' },
  { id: 'train', icon: 'visored-helm' },
  { id: 'diplo', icon: 'shaking-hands' },
  { id: 'move', icon: 'flag-objective' },
];

function loadGuide(): { done: StepId[]; hidden: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(GUIDE_KEY) ?? 'null');
    if (v && Array.isArray(v.done)) return { done: v.done, hidden: !!v.hidden };
  } catch {
    /* yok say */
  }
  return { done: [], hidden: false };
}

/** İlk-oyun rehberi: adımlar oyuncu yaptıkça kendiliğinden işaretlenir. */
function Guide() {
  const t = useT();
  const phase = useSim((s) => s.phase);
  const player = useSim((s) => s.player);
  const paused = useSim((s) => s.paused);
  const detail = useSim((s) => s.playerDetail);
  const ov = useSim((s) => s.diploOverview);
  const units = useSim((s) => s.units);
  const [state, setState] = useState(loadGuide);

  const moving = useMemo(() => {
    if (!units) return false;
    for (let i = 0; i < units.count; i++) {
      const f = units.data[i * U.STRIDE + U.FLAGS] | 0;
      if (f & UF.OWN && f & UF.MOVING) return true;
    }
    return false;
  }, [units]);

  const active = phase === 'playing' && player >= 0 && !state.hidden;
  const now: Record<StepId, boolean> = {
    time: !paused,
    build: !!detail && detail.index === player && detail.construction.length > 0,
    train: !!detail && detail.index === player && detail.training.length > 0,
    diplo: !!ov && (ov.improving.length > 0 || ov.pacts.length > 0 || ov.justifications.length > 0),
    move: moving,
  };
  const fresh = active ? STEPS.filter((s) => now[s.id] && !state.done.includes(s.id)).map((s) => s.id) : [];
  const freshKey = fresh.join();
  useEffect(() => {
    if (!freshKey) return;
    setState((prev) => {
      const done = [...prev.done, ...(freshKey.split(',') as StepId[]).filter((id) => !prev.done.includes(id))];
      const all = done.length >= STEPS.length;
      if (all) toast(t('guide.done'));
      const next = { done, hidden: all };
      localStorage.setItem(GUIDE_KEY, JSON.stringify(next));
      return next;
    });
  }, [freshKey, t]);

  if (!active) return null;
  const open = (id: StepId) => {
    const g = useGame.getState();
    if (id === 'time') void sim.setPaused(false);
    else if (id === 'build' || id === 'train') {
      useGame.setState({ panelTab: id === 'build' ? 'economy' : 'military' });
      g.focusCountry(player + 1);
    } else if (id === 'diplo') g.setMapMode('diplomacy');
  };
  const current = STEPS.find((s) => !state.done.includes(s.id))?.id;
  return (
    <aside className="hud-panel pointer-events-auto shrink-0 overflow-hidden" data-testid="guide">
      <div className="hud-ribbon flex items-center gap-2 px-3 py-1.5">
        <Icon name="compass" className="h-4 w-4 text-brass-300" />
        <span className="hud-title flex-1 text-sm">{t('guide.title')}</span>
        <span className="font-mono text-xs text-olive-400">
          {state.done.length} / {STEPS.length}
        </span>
        <button
          className="hud-btn hud-icon-btn !h-6 !w-6 text-sm leading-none"
          title={t('guide.hide')}
          onClick={() => {
            const next = { ...state, hidden: true };
            localStorage.setItem(GUIDE_KEY, JSON.stringify(next));
            setState(next);
          }}
        >
          ×
        </button>
      </div>
      <div className="space-y-1 p-2">
        {STEPS.map((s) => {
          const done = state.done.includes(s.id);
          const cur = s.id === current;
          return (
            <button
              key={s.id}
              className={`flex w-full items-start gap-2 px-1.5 py-1 text-start hover:bg-white/5 ${done ? 'opacity-50' : ''} ${
                cur ? 'hud-well' : ''
              }`}
              data-step={s.id}
              data-done={done}
              onClick={() => open(s.id)}
            >
              <Icon name={done ? 'check-mark' : s.icon} className={`mt-0.5 h-4 w-4 shrink-0 ${done ? 'text-radar-400' : 'text-brass-300'}`} />
              <span className="min-w-0">
                <span className={`block text-sm font-bold ${done ? 'text-olive-400 line-through' : 'text-ink-100'}`}>
                  {t(`guide.${s.id}.t` as MessageKey)}
                </span>
                {cur && (
                  <span className="block text-[calc(0.72rem*var(--text-scale,1))] leading-snug text-olive-400">
                    {t(`guide.${s.id}.d` as MessageKey)}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

export function RightStack() {
  return (
    <div className="pointer-events-none absolute end-2 top-16 flex max-h-[calc(100vh-19.5rem)] w-[min(calc(21rem*var(--panel-scale,1)),36vw)] flex-col gap-2 overflow-y-auto">
      <PlayersPanel />
      <ObjectivesPanel />
      <WarPanel />
      <Messages />
      <Guide />
    </div>
  );
}
