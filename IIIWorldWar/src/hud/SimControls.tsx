import { formatGameDate, useLang, useT } from '../i18n';
import { sim } from '../sim/controller';
import { tickToDate } from '../sim/frame';
import { useSim } from '../store/simStore';
import { Icon } from './Icon';

/** Tarih kutusu + duraklat / hız kademeleri (HOI4 sağ üst köşe düzeni). */
export function SpeedControls() {
  const t = useT();
  const lang = useLang();
  const tick = useSim((s) => s.tick);
  const speed = useSim((s) => s.speed);
  const paused = useSim((s) => s.paused);
  const enabled = useSim((s) => s.phase === 'playing');

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      <button
        className="hud-btn hud-icon-btn"
        data-active={paused && enabled}
        disabled={!enabled}
        title={t('speed.pause')}
        onClick={() => sim.togglePause()}
      >
        <Icon name={paused ? 'play-button' : 'pause-button'} className="h-5 w-5" />
      </button>
      <div
        className={`hud-well px-2.5 py-1 text-center font-mono text-[calc(0.82rem*var(--text-scale,1))] font-semibold whitespace-nowrap tabular-nums ${
          paused ? 'text-alert-500' : 'text-brass-300'
        }`}
        data-testid="game-date"
      >
        {formatGameDate(tickToDate(tick), lang)}
      </div>
      <div className="flex">
        {([1, 2, 4] as const).map((s, i) => (
          <button
            key={s}
            className="hud-btn !h-9 !w-8 !px-0 text-base leading-none"
            data-active={!paused && speed >= s}
            disabled={!enabled}
            title={t('speed.x', { n: s, key: i + 1 })}
            onClick={() => sim.setSpeed(s)}
          >
            ›
          </button>
        ))}
      </div>
    </div>
  );
}
