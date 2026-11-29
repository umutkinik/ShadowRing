import { useMemo, useRef, useState } from 'react';
import { quitApp, inTauri } from '../ipc/bridge';
import { countryName, useLang, useT } from '../i18n';
import { SpeedControls } from './SimControls';
import { WarBadge } from './MilitaryHud';
import { useSim } from '../store/simStore';
import { useGame } from '../store/gameStore';

function CountrySearch() {
  const t = useT();
  const lang = useLang();
  const countries = useGame((s) => s.countries);
  const focusCountry = useGame((s) => s.focusCountry);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const results = useMemo(() => {
    const n = q.trim().toLocaleLowerCase();
    if (!n) return [];
    // Search every language so "Turkey", "Türkiye", "Турция", "土耳其" or "TUR" all work.
    const hit = (s: string | undefined) => !!s && s.toLocaleLowerCase().includes(n);
    return countries
      .filter((c) => c.iso3.toLowerCase() === n || hit(c.name) || Object.values(c.names).some(hit))
      .sort((a, b) => b.pixel_count - a.pixel_count)
      .slice(0, 8);
  }, [q, countries]);

  const choose = (id: number) => {
    focusCountry(id);
    setQ('');
    setOpen(false);
    inputRef.current?.blur();
  };

  return (
    <div className="relative">
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && results[0]) choose(results[0].id);
          if (e.key === 'Escape') inputRef.current?.blur();
        }}
        placeholder={t('top.search')}
        className="w-56 border border-brass-400/25 bg-ink-900/80 px-3 py-1 font-mono text-sm text-brass-300 outline-none placeholder:text-ink-600 focus:border-brass-400/70"
      />
      {open && results.length > 0 && (
        <ul className="hud-panel absolute start-0 top-full z-30 mt-1 w-full py-1">
          {results.map((c) => (
            <li key={c.id}>
              <button
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(c.id)}
                className="flex w-full justify-between px-3 py-1 text-start hover:bg-ink-700"
              >
                <span>{countryName(c, lang)}</span>
                <span className="font-mono text-xs text-olive-400">{c.iso3}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function TopBar() {
  const t = useT();
  const setSettingsOpen = useGame((s) => s.setSettingsOpen);
  const showFps = useGame((s) => s.settings.graphics.showFps);
  const fps = useGame((s) => s.fps);
  const cpu = useGame((s) => s.frameCpuMs);
  const playerWars = useSim((s) => s.playerWars);

  return (
    <header className="hud-panel pointer-events-auto absolute inset-x-3 top-3 flex h-12 items-center gap-4 px-4">
      <div className="flex items-baseline gap-3">
        <span className="hud-title text-xl">III World War</span>
        <span className="font-mono text-[0.65rem] text-olive-400/70 uppercase">{t('app.phase')}</span>
      </div>

      <SpeedControls />

      <div className="flex-1" />
      <WarBadge enemies={playerWars} />
      <CountrySearch />
      {showFps && (
        <span className="w-28 text-end font-mono text-xs text-radar-400" data-testid="fps">
          {fps} FPS · {cpu.toFixed(1)} ms
        </span>
      )}
      <button className="hud-btn text-sm" onClick={() => setSettingsOpen(true)}>
        {t('top.settings')}
      </button>
      {inTauri && (
        <button className="hud-btn text-sm hover:!border-alert-500 hover:!text-alert-500" onClick={() => quitApp()}>
          {t('top.quit')}
        </button>
      )}
    </header>
  );
}
