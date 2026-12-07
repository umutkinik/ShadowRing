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
import { ConfirmWar, UnitPanel } from './hud/MilitaryHud';
import { RightStack } from './hud/RightStack';
import { ArmyBar } from './hud/Armies';
import { EndScreen } from './hud/Objectives';
import { PeaceConference } from './hud/Peace';
import { DecisionModal } from './hud/Decision';
import { BlastFlash, NuclearUi } from './hud/Nuclear';
import { ResearchPanel } from './hud/Research';
import { MultiplayerDialog } from './hud/Multiplayer';
import { useMp } from './store/mpStore';
import { Alerts } from './hud/Alerts';
import { NewsPanel, NewsTicker } from './hud/News';
import { CinematicOverlay } from './hud/Cinematic';
import { FrontView } from './hud/FrontView';
import { sim } from './sim/controller';
import { toast, useSim } from './store/simStore';
import { saveSettings } from './ipc/bridge';
import { audio, bindAudio } from './audio/audio';
import { U, UF } from './sim/frame';

bindAudio();

function useAudio() {
  const vol = useGame((s) => s.settings.audio);
  useEffect(() => audio.setVolumes(vol), [vol]);
  const atWar = useSim((s) => s.phase === 'playing' && s.playerWars.length > 0);
  const units = useSim((s) => s.units);
  useEffect(() => {
    let n = 0;
    if (atWar && units) {
      for (let i = 0; i < units.count; i++) {
        const f = units.data[i * U.STRIDE + U.FLAGS] | 0;
        if (f & UF.OWN && f & UF.ENGAGED) n++;
      }
    }
    audio.setWarState(atWar, n);
  }, [atWar, units]);
}

/** 1080p → 1.0, 1440p → ~1.33, 2160p → 2.0 (CSS piksel yüksekliğine göre). */
function autoUiScale() {
  return Math.min(Math.max(window.innerHeight / 1080, 0.8), 2.2);
}

/**
 * Yazı boyutu çarpanını uygular. Paneller de yazıyla birlikte (yarı oranda) genişler; aksi halde
 * büyüyen yazı sabit genişlikli kutulara sığmaz ve taşar.
 */
export function applyTextScale(scale: number) {
  const root = document.documentElement.style;
  root.setProperty('--text-scale', String(scale));
  root.setProperty('--panel-scale', String(1 + (scale - 1) * 0.5));
}

function useUiScale() {
  const uiScale = useGame((s) => s.settings.interface.uiScale);
  const textScale = useGame((s) => s.settings.interface.textScale);
  useEffect(() => {
    applyTextScale(textScale || 1);
  }, [textScale]);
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
        else if (useMp.getState().dialogOpen) useMp.setState({ dialogOpen: false });
        else if (s.saveDialog) useSim.setState({ saveDialog: null });
        else if (s.researchOpen) useSim.setState({ researchOpen: false });
        else if (s.newsOpen) useSim.setState({ newsOpen: false });
        else if (s.nukeTargeting || s.nukeTarget) useSim.setState({ nukeTargeting: false, nukeTarget: null });
        else if (s.confirmWar !== null) useSim.setState({ confirmWar: null });
        else if (s.selectedUnits.length) useSim.setState({ selectedUnits: [] });
        else if (g.selectedId) g.select(0);
        else if (s.phase === 'playing') useSim.setState({ pauseMenuOpen: !s.pauseMenuOpen });
        else if (s.phase === 'pick') useSim.setState({ phase: 'menu' });
        return;
      }
      // Ctrl/Cmd + / − : metin boyutunu anında değiştir (ayarlara kaydedilir)
      if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)) {
        e.preventDefault();
        const up = e.code === 'Equal' || e.code === 'NumpadAdd';
        const cur = g.settings.interface.textScale || 1;
        const next = Math.min(1.6, Math.max(0.85, Math.round((cur + (up ? 0.05 : -0.05)) * 100) / 100));
        const settings = { ...g.settings, interface: { ...g.settings.interface, textScale: next } };
        useGame.setState({ settings });
        void saveSettings(settings).catch(() => undefined);
        toast(`${Math.round(next * 100)}%`);
        return;
      }
      const playing =
        s.phase === 'playing' && !s.pauseMenuOpen && !g.settingsOpen && !s.saveDialog && s.confirmWar === null;
      if (playing && e.code === 'Space') {
        e.preventDefault();
        void sim.togglePause();
        return;
      }
      // Ordular: Shift+rakam = orduyu seç · Ctrl/⌘+rakam = seçili birlikleri o orduya bağla
      if (playing && /^Digit[1-9]$/.test(e.code) && (e.shiftKey || e.ctrlKey || e.metaKey) && s.player >= 0) {
        e.preventDefault();
        const army = Number(e.code.slice(-1));
        if (e.shiftKey) {
          const ids: number[] = [];
          if (s.units) {
            for (let i = 0; i < s.units.count; i++) {
              const f = s.units.data[i * U.STRIDE + U.FLAGS] | 0;
              if (f & UF.OWN && ((f >> 8) & 0xff) === army) ids.push(s.units.data[i * U.STRIDE + U.ID]);
            }
          }
          useSim.setState({ selectedUnits: ids });
        } else if (s.selectedUnits.length) {
          void sim.command({ type: 'assignArmy', country: s.player, units: s.selectedUnits, army });
        }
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
      if (useMp.getState().active) return; // çok oyunculuda menü dünyayı durdurmaz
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
  useAudio();
  const ready = useGame((s) => s.stage === 'ready');
  const cinematic = useSim((s) => s.cinematic !== null);

  return (
    <main className="relative h-full w-full">
      <MapViewport />
      {ready && (
        <div className={`pointer-events-none absolute inset-0 ${cinematic ? 'hud-cinematic' : ''}`}>
          <TopBar />
          <PickBanner />
          <CountryPanel />
          <StatusBar />
          <NewsTicker />
          <NewsPanel />
          <MapLegend />
          <MapModeBar />
          <ArmyBar />
          <UnitPanel />
          <RightStack />
          <Alerts />
          <ConfirmWar />
          <MultiplayerDialog />
          <ResearchPanel />
          <NuclearUi />
          <BlastFlash />
          <DecisionModal />
          <PeaceConference />
          <EndScreen />
          <MainMenu />
          <PauseMenu />
          <SaveDialog />
          <SettingsMenu />
          <Toast />
        </div>
      )}
      {ready && <FrontView />}
      {ready && <CinematicOverlay />}
      <LoadingScreen />
    </main>
  );
}
