import { useEffect } from 'react';
import { CountryPanel } from './hud/CountryPanel';
import { LoadingScreen } from './hud/LoadingScreen';
import { MapModeBar, StatusBar } from './hud/MapModeBar';
import { MapViewport } from './hud/MapViewport';
import { SettingsMenu } from './hud/SettingsMenu';
import { TopBar } from './hud/TopBar';
import { MAP_MODES, useGame } from './store/gameStore';
import { applyDocumentLanguage, useLang } from './i18n';
import { MainMenu, MapLegend, PauseMenu, PickBanner, SaveDialog, Toast } from './hud/Menus';
import { PlayerBar } from './hud/SimControls';
import { ConfirmWar, UnitPanel } from './hud/MilitaryHud';
import { sim } from './sim/controller';
import { useSim } from './store/simStore';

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
      const s = useSim.getState();
      if (g.stage !== 'ready') return;
      if (e.key === 'Escape') {
        // Katmanlı geri: ayarlar → kayıt penceresi → seçim → duraklatma menüsü
        if (g.settingsOpen) g.setSettingsOpen(false);
        else if (s.saveDialog) useSim.setState({ saveDialog: null });
        else if (s.confirmWar !== null) useSim.setState({ confirmWar: null });
        else if (s.selectedUnits.length) useSim.setState({ selectedUnits: [] });
        else if (g.selectedId) g.select(0);
        else if (s.phase === 'playing') useSim.setState({ pauseMenuOpen: !s.pauseMenuOpen });
        else if (s.phase === 'pick') useSim.setState({ phase: 'menu' });
        return;
      }
      const playing =
        s.phase === 'playing' && !s.pauseMenuOpen && !g.settingsOpen && !s.saveDialog && s.confirmWar === null;
      if (playing && e.code === 'Space') {
        e.preventDefault();
        void sim.togglePause();
        return;
      }
      if (playing && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
        void sim.setSpeed(([1, 2, 4] as const)[Number(e.code.slice(-1)) - 1]);
        return;
      }
      if (playing && (e.ctrlKey || e.metaKey) && e.code === 'KeyS') {
        e.preventDefault();
        void sim.save('quicksave');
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

/** Duraklatma menüsü açıkken simülasyonu durdur; kapanınca önceki duruma dön. */
function usePauseMenuFreeze() {
  useEffect(() => {
    let wasPaused = true;
    return useSim.subscribe((s, p) => {
      if (s.pauseMenuOpen && !p.pauseMenuOpen) {
        wasPaused = s.paused;
        void sim.setPaused(true);
      } else if (!s.pauseMenuOpen && p.pauseMenuOpen && s.phase === 'playing' && !wasPaused) {
        void sim.setPaused(false);
      }
    });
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
  usePauseMenuFreeze();
  const ready = useGame((s) => s.stage === 'ready');

  return (
    <main className="relative h-full w-full">
      <MapViewport />
      {ready && (
        <div className="pointer-events-none absolute inset-0">
          <TopBar />
          <PlayerBar />
          <PickBanner />
          <CountryPanel />
          <StatusBar />
          <MapLegend />
          <MapModeBar />
          <UnitPanel />
          <ConfirmWar />
          <MainMenu />
          <PauseMenu />
          <SaveDialog />
          <SettingsMenu />
          <Toast />
        </div>
      )}
      <LoadingScreen />
    </main>
  );
}
