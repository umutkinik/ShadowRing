import { useEffect } from 'react';
import { CountryPanel } from './hud/CountryPanel';
import { LoadingScreen } from './hud/LoadingScreen';
import { MapModeBar, StatusBar } from './hud/MapModeBar';
import { MapViewport } from './hud/MapViewport';
import { SettingsMenu } from './hud/SettingsMenu';
import { TopBar } from './hud/TopBar';
import { MAP_MODES, useGame } from './store/gameStore';
import { applyDocumentLanguage, useLang } from './i18n';

/** 1080p → 1.0, 1440p → ~1.33, 2160p → 2.0 (CSS piksel yüksekliğine göre). */
function autoUiScale() {
  return Math.min(Math.max(window.innerHeight / 1080, 0.8), 2.2);
}

function useUiScale() {
  const uiScale = useGame((s) => s.settings.interface.uiScale);
  useEffect(() => {
    const apply = () =>
      document.documentElement.style.setProperty('--ui-scale', String(uiScale > 0 ? uiScale : autoUiScale()));
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [uiScale]);
}

function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      const g = useGame.getState();
      if (e.key === 'Escape') {
        if (g.settingsOpen) g.setSettingsOpen(false);
        else if (g.selectedId) g.select(0);
        else g.setSettingsOpen(true);
        return;
      }
      const mode = MAP_MODES.find((m) => m.hotkey === e.key);
      if (mode) {
        e.preventDefault();
        g.setMapMode(mode.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function useDocumentLanguage() {
  const lang = useLang();
  useEffect(() => applyDocumentLanguage(lang), [lang]);
}

export default function App() {
  useDocumentLanguage();
  useUiScale();
  useHotkeys();
  const ready = useGame((s) => s.stage === 'ready');

  return (
    <main className="relative h-full w-full">
      <MapViewport />
      {ready && (
        <div className="pointer-events-none absolute inset-0">
          <TopBar />
          <CountryPanel />
          <StatusBar />
          <MapModeBar />
          <SettingsMenu />
        </div>
      )}
      <LoadingScreen />
    </main>
  );
}
