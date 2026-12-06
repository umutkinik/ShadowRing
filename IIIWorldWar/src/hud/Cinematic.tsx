// Sinematik sahne bindirmesi: sinema şeritleri, altyazı ve "atla" düğmesi. Sahnenin kendisi
// motorda (engine/CinematicLayer) oynar; burada yalnızca çerçeve ve girdi vardır.

import { useEffect } from 'react';
import { useT } from '../i18n';
import { useGame } from '../store/gameStore';
import { useSim } from '../store/simStore';
import { Flag, Icon } from './Icon';

export function CinematicOverlay() {
  const t = useT();
  const c = useSim((s) => s.cinematic);
  const countries = useGame((s) => s.countries);
  useEffect(() => {
    if (!c) return;
    const skip = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
        e.stopImmediatePropagation();
        useSim.setState({ cinematic: null });
      }
    };
    // Yakalama aşamasında dinle: oyunun kısayolları (Esc menüsü, boşluk = duraklat) çalışmasın
    window.addEventListener('keydown', skip, true);
    return () => window.removeEventListener('keydown', skip, true);
  }, [c]);
  if (!c) return null;
  const nuke = c.kind === 'nuke';
  return (
    <div className="pointer-events-auto absolute inset-0 z-[55] flex flex-col justify-between" data-testid="cinematic" key={c.nonce}>
      <div className="cine-bar cine-bar-top flex items-end justify-end px-6 pb-2">
        <button className="hud-btn text-xs" data-testid="cinematic-skip" onClick={() => useSim.setState({ cinematic: null })}>
          {t('cine.skip')}
        </button>
      </div>
      <div className="cine-bar cine-bar-bottom flex items-start px-8 pt-3">
        <div className="cine-caption flex items-center gap-4">
          <Icon name={nuke ? 'nuclear' : 'jet-fighter'} className={`h-10 w-10 ${nuke ? 'text-alert-500' : 'text-brass-300'}`} />
          <div>
            <div className={`hud-title text-xl tracking-[0.2em] ${nuke ? '!text-alert-500' : ''}`}>{c.title}</div>
            <div className="mt-0.5 flex items-center gap-2 text-[calc(1rem*var(--text-scale,1))] font-bold text-ink-100">
              <Flag iso2={countries[c.by]?.iso2} className="h-4" />
              <span>{c.line}</span>
              <Flag iso2={countries[c.target]?.iso2} className="h-4" />
            </div>
            <div className="text-[calc(0.8rem*var(--text-scale,1))] text-olive-400">{c.detail}</div>
          </div>
        </div>
      </div>
    </div>
  );
}
