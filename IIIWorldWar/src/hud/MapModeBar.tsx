import { countryName, formatLonLat, useLang, useT } from '../i18n';
import { MAP_MODES, useGame, type MapMode } from '../store/gameStore';
import { Flag, Icon } from './Icon';
import type { GameIconName } from './gameIcons';

const MODE_ICON: Record<MapMode, GameIconName> = {
  political: 'vertical-banner',
  terrain: 'mountains',
  region: 'globe',
  economy: 'two-coins',
  diplomacy: 'scroll-unfurled',
  logistics: 'truck',
  intel: 'radar-sweep',
};

/** Sağ alt: kare ikonlu harita modu düğmeleri. */
export function MapModeBar() {
  const t = useT();
  const mapMode = useGame((s) => s.mapMode);
  const setMapMode = useGame((s) => s.setMapMode);

  return (
    <nav className="hud-panel pointer-events-auto absolute end-2 bottom-2 flex items-center gap-1 p-1.5">
      {MAP_MODES.map((m) => {
        const name = t(`mapmode.${m.id}`);
        return (
          <button
            key={m.id}
            className="hud-btn hud-icon-btn !h-10 !w-10"
            data-active={mapMode === m.id}
            data-mode={m.id}
            disabled={!!m.phase}
            title={m.phase ? t('phase.locked', { n: m.phase }) : t('mapmode.tooltip', { name, key: m.hotkey })}
            onClick={() => setMapMode(m.id)}
          >
            <Icon name={MODE_ICON[m.id]} className="h-6 w-6" />
          </button>
        );
      })}
      <span className="hud-title min-w-24 ps-2 pe-1 text-sm">{t(`mapmode.${mapMode}`)}</span>
    </nav>
  );
}

/** Sol alt: imleç altındaki ülke + koordinat. */
export function StatusBar() {
  const t = useT();
  const lang = useLang();
  const lonLat = useGame((s) => s.cursorLonLat);
  const hovered = useGame((s) => (s.hoveredId ? s.countries[s.hoveredId - 1] : undefined));

  return (
    <div className="hud-panel pointer-events-none absolute start-2 bottom-2 flex items-center gap-3 px-3 py-1.5">
      {hovered ? <Flag iso2={hovered.iso2} className="h-6" /> : <Icon name="compass" className="h-6 w-6 text-olive-500" />}
      <div className="min-w-40">
        <div className="text-base leading-tight font-bold">
          {hovered ? countryName(hovered, lang) : lonLat ? t('status.intlWaters') : '—'}
        </div>
        <div className="font-mono text-[calc(0.78rem*var(--text-scale,1))] text-olive-400">{lonLat ? formatLonLat(lonLat, lang) : ''}</div>
      </div>
    </div>
  );
}
