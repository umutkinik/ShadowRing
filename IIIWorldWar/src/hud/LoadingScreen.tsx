import { useT } from '../i18n';
import { useGame, type LoadStage } from '../store/gameStore';

const STEPS = ['settings', 'map', 'textures', 'gpu'] as const satisfies readonly LoadStage[];

export function LoadingScreen() {
  const t = useT();
  const stage = useGame((s) => s.stage);
  const error = useGame((s) => s.error);
  if (stage === 'ready') return null;
  const idx = STEPS.findIndex((s) => s === stage);
  const current = STEPS[Math.max(idx, 0)];

  return (
    <div className="scanlines absolute inset-0 z-50 flex flex-col items-center justify-center bg-ink-950">
      <div className="mb-2 font-mono text-xs tracking-[0.5em] text-olive-400/70">{t('loading.classified')}</div>
      <h1 className="hud-title text-6xl tracking-[0.35em]">III World War</h1>
      <div className="mt-1 text-sm tracking-[0.3em] text-ink-600 uppercase">{t('app.subtitle')}</div>

      {error ? (
        <div className="hud-panel mt-12 max-w-xl px-6 py-4 text-center">
          <div className="hud-label !text-alert-500">{t('loading.error')}</div>
          <div className="mt-2 font-mono text-sm text-alert-500/90" dir="ltr">
            {error}
          </div>
          <button className="hud-btn mt-4" onClick={() => location.reload()}>
            {t('loading.retry')}
          </button>
        </div>
      ) : (
        <div className="mt-12 w-[28rem]">
          <div className="flex justify-between">
            {STEPS.map((s, i) => (
              <div
                key={s}
                className={`hud-label ${i < idx ? '!text-radar-400' : i === idx ? '!text-brass-300' : '!text-ink-600'}`}
              >
                {i < idx ? '■' : i === idx ? '▶' : '□'} {t(`loading.step.${s}`)}
              </div>
            ))}
          </div>
          <div className="mt-3 h-1 bg-ink-800">
            <div
              className="h-full bg-brass-400 transition-[width] duration-500"
              style={{ width: `${((Math.max(idx, 0) + 0.5) / STEPS.length) * 100}%` }}
            />
          </div>
          <div className="mt-3 text-center font-mono text-xs text-olive-400/80">{t(`loading.detail.${current}`)}…</div>
        </div>
      )}
    </div>
  );
}
