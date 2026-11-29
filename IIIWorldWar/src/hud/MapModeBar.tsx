import { countryName, formatLonLat, useLang, useT } from '../i18n';
import { MAP_MODES, useGame, type MapMode } from '../store/gameStore';
import { Flag, Icon } from './Icon';
import { terrainAt, type TerrainClass } from '../sim/terrain';
import type { GameIconName } from './gameIcons';
import type { MessageKey } from '../i18n';

const TERRAIN_ICON: Record<TerrainClass, GameIconName> = {
  water: 'anchor',
  plain: 'wheat',
  hills: 'stone-pile',
  mountain: 'mountains',
  highMountain: 'mountains',
  arctic: 'crystal-growth',
  forest: 'pine-tree',
};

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
  const terrain = hovered && lonLat ? terrainAt(lonLat[0], lonLat[1]) : null;

  return (
    <div className="hud-panel pointer-events-none absolute start-2 bottom-2 flex items-center gap-3 px-3 py-1.5">
      {hovered ? <Flag iso2={hovered.iso2} className="h-6" /> : <Icon name="compass" className="h-6 w-6 text-olive-500" />}
      <div className="min-w-40">
        <div className="text-base leading-tight font-bold">
          {hovered ? countryName(hovered, lang) : lonLat ? t('status.intlWaters') : '—'}
        </div>
        <div className="font-mono text-[calc(0.78rem*var(--text-scale,1))] text-olive-400">{lonLat ? formatLonLat(lonLat, lang) : ''}</div>
      </div>
      {terrain && (
        <div className="border-s border-white/10 ps-3" data-testid="terrain-info">
          <div className="flex items-center gap-1.5 text-sm font-bold text-ink-100">
            <Icon name={TERRAIN_ICON[terrain.kind]} className="h-4 w-4 text-brass-300" />
            {t(`terrain.${terrain.kind}` as MessageKey)}
            {terrain.river && <span className="text-[#7db9e8]">· {t('terrain.river')}</span>}
          </div>
          <div className="font-mono text-[calc(0.72rem*var(--text-scale,1))]">
            <span className={terrain.defense > 1 ? 'text-radar-400' : 'text-olive-400'}>
              {t('terrain.defense')} {terrain.defense > 1 ? '+' : ''}
              {Math.round((terrain.defense - 1) * 100)}%
            </span>
            <span className={`ms-2 ${terrain.move > 1 ? 'text-alert-500' : 'text-olive-400'}`}>
              {t('terrain.speed')} {terrain.move > 1 ? '−' : ''}
              {Math.round((1 - 1 / terrain.move) * 100)}%
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
