// Araştırma ekranı: beş dal × dört seviye. Aynı anda tek proje yürür.

import { useT, type MessageKey } from '../i18n';
import { TECH_BRANCHES, sim } from '../sim/controller';
import { useSim } from '../store/simStore';

import { Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const ICON: GameIconName[] = ['tank', 'jet-fighter', 'battleship', 'factory', 'radar-dish'];
const MAX = 4;

/** Üst çubuk düğmesi: süren projenin ilerlemesi (yoksa dikkat çeker). */
export function ResearchButton() {
  const t = useT();
  const r = useSim((s) => (s.phase === 'playing' && s.playerDetail?.index === s.player ? s.playerDetail.research : null));
  if (!r) return null;
  const idle = !r.current && r.levels.some((l) => l < MAX);
  return (
    <button
      className={`hud-btn relative flex items-center gap-1.5 overflow-hidden !px-2 text-sm ${idle ? '!border-brass-300' : ''}`}
      data-testid="research-button"
      title={t('tech.title')}
      onClick={() => useSim.setState({ researchOpen: true })}
    >
      <Icon name="atom" className={`h-4 w-4 ${idle ? 'animate-pulse text-brass-300' : ''}`} />
      <span className="font-mono text-xs">{r.current ? `${Math.round(r.current[1] * 100)}%` : idle ? '!' : '✓'}</span>
      {r.current && (
        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-[#e6c777]" style={{ width: `${Math.round(r.current[1] * 100)}%` }} />
      )}
    </button>
  );
}

export function ResearchPanel() {
  const t = useT();
  const open = useSim((s) => s.researchOpen);
  const player = useSim((s) => s.player);
  const r = useSim((s) => (s.playerDetail?.index === s.player ? s.playerDetail.research : null));
  if (!open || !r || player < 0) return null;
  const close = () => useSim.setState({ researchOpen: false });
  return (
    <div className="pointer-events-auto absolute inset-0 z-40 flex items-center justify-center bg-black/60" onClick={close}>
      <div className="hud-panel w-[46rem] overflow-hidden" data-testid="research-panel" onClick={(e) => e.stopPropagation()}>
        <div className="hud-ribbon flex items-center gap-2 px-4 py-2">
          <Icon name="atom" className="h-5 w-5 text-brass-300" />
          <h2 className="hud-title flex-1 text-xl">{t('tech.title')}</h2>
          <span className="text-xs text-olive-400">{t('tech.speed', { x: r.speed.toFixed(2) })}</span>
          <button className="hud-btn hud-icon-btn !h-7 !w-7 text-lg leading-none" onClick={close}>
            ×
          </button>
        </div>
        <p className="px-4 pt-3 text-sm text-olive-400">{t('tech.hint')}</p>
        <div className="space-y-2 p-4">
          {TECH_BRANCHES.map((b, i) => {
            const level = r.levels[i];
            const active = r.current?.[0] === i;
            const maxed = level >= MAX;
            return (
              <div key={b} className={`hud-well flex items-center gap-3 p-2.5 ${active ? '!border-brass-300' : ''}`} data-branch={b}>
                <div className="flex h-12 w-12 shrink-0 items-center justify-center border border-brass-400/40 bg-gradient-to-b from-[#3a4630] to-[#1c2318]">
                  <Icon name={ICON[i]} className="h-8 w-8 text-brass-300" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-base font-bold text-ink-100">{t(`tech.${b}` as MessageKey)}</span>
                    <span className="text-xs text-olive-400">{t(`tech.${b}.d` as MessageKey)}</span>
                  </div>
                  {/* Seviye basamakları */}
                  <div className="mt-1.5 flex gap-1">
                    {Array.from({ length: MAX }, (_, k) => (
                      <div key={k} className="relative h-2.5 flex-1 overflow-hidden bg-ink-800">
                        <div
                          className="absolute inset-y-0 start-0"
                          style={{
                            width: k < level ? '100%' : active && k === level ? `${Math.round((r.current?.[1] ?? 0) * 100)}%` : '0%',
                            background: k < level ? 'linear-gradient(#7fd08a,#3f8a4c)' : 'linear-gradient(#e6c777,#9a7a2e)',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
                <div className="w-36 shrink-0 text-end">
                  {maxed ? (
                    <span className="text-sm font-bold text-radar-400">{t('tech.maxed')}</span>
                  ) : active ? (
                    <span className="font-mono text-sm text-khaki">{t('diplo.daysLeft', { n: r.current?.[2] ?? 0 })}</span>
                  ) : (
                    <button
                      className="hud-btn w-full !py-1 text-xs"
                      data-testid={`research-${b}`}
                      onClick={() => sim.command({ type: 'startResearch', country: player, branch: i })}
                    >
                      {t('tech.start', { n: level + 1, d: r.days[i] })}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {r.current && <p className="px-4 pb-3 text-xs text-ink-600">{t('tech.switchWarning')}</p>}
      </div>
    </div>
  );
}
