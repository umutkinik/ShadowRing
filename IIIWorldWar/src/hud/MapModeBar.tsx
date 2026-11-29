import { formatLonLat, countryName, useLang, useT } from '../i18n';
import { MAP_MODES, useGame } from '../store/gameStore';

export function MapModeBar() {
  const t = useT();
  const mapMode = useGame((s) => s.mapMode);
  const setMapMode = useGame((s) => s.setMapMode);

  return (
    <nav className="hud-panel pointer-events-auto absolute end-3 bottom-3 flex gap-1 p-1.5">
      {MAP_MODES.map((m) => {
        const name = t(`mapmode.${m.id}`);
        return (
          <button
            key={m.id}
            className="hud-btn flex flex-col items-center !px-3 text-sm"
            data-active={mapMode === m.id}
            disabled={!!m.phase}
            title={m.phase ? t('phase.locked', { n: m.phase }) : t('mapmode.tooltip', { name, key: m.hotkey })}
            onClick={() => setMapMode(m.id)}
          >
            <span>{name}</span>
            <span className="font-mono text-[0.55rem] text-olive-400/70">
              {m.phase ? t('phase.tag', { n: m.phase }) : m.hotkey}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Alt köşe: imleç koordinatı + fare altındaki ülke. */
export function StatusBar() {
  const t = useT();
  const lang = useLang();
  const lonLat = useGame((s) => s.cursorLonLat);
  const hovered = useGame((s) => (s.hoveredId ? s.countries[s.hoveredId - 1] : undefined));

  return (
    <div className="hud-panel pointer-events-none absolute start-3 bottom-3 flex min-w-80 items-center gap-4 px-4 py-2">
      <div>
        <div className="hud-label">{t('status.coordinates')}</div>
        <div className="font-mono text-sm text-radar-400">{lonLat ? formatLonLat(lonLat, lang) : '—'}</div>
      </div>
      <div className="h-8 w-px bg-ink-600" />
      <div>
        <div className="hud-label">{t('status.region')}</div>
        <div className="text-base font-semibold">
          {hovered ? countryName(hovered, lang) : lonLat ? t('status.intlWaters') : '—'}
        </div>
      </div>
      <div className="ms-auto font-mono text-[0.6rem] leading-tight text-ink-600">
        {t('status.help1')}
        <br />
        {t('status.help2')}
      </div>
    </div>
  );
}
