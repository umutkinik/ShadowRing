import { create } from 'zustand';
import type { AppInfo, CountryId, CountryMeta, GameSettings } from '../ipc/types';
import { DEFAULT_SETTINGS } from '../ipc/types';

export type MapMode = 'political' | 'terrain' | 'region' | 'economy' | 'diplomacy' | 'logistics' | 'intel';

export interface MapModeInfo {
  id: MapMode;
  hotkey: string;
  /** Bu modun etkinleşeceği faz (henüz yoksa) */
  phase?: number;
}

export const MAP_MODES: MapModeInfo[] = [
  { id: 'political', hotkey: 'F1' },
  { id: 'terrain', hotkey: 'F2' },
  { id: 'region', hotkey: 'F3' },
  { id: 'economy', hotkey: 'F4' },
  { id: 'diplomacy', hotkey: 'F5' },
  { id: 'logistics', hotkey: 'F6' },
  { id: 'intel', hotkey: 'F7' },
];

export type LoadStage = 'boot' | 'settings' | 'map' | 'textures' | 'gpu' | 'ready' | 'error';

export interface CameraFocusRequest {
  bbox: [number, number, number, number];
  /** Her istek benzersiz olsun ki aynı ülkeye tekrar odaklanılabilsin. */
  nonce: number;
}

interface GameState {
  stage: LoadStage;
  error: string | null;
  appInfo: AppInfo | null;
  settings: GameSettings;
  countries: CountryMeta[];
  hoveredId: CountryId;
  selectedId: CountryId;
  cursorLonLat: [number, number] | null;
  mapMode: MapMode;
  settingsOpen: boolean;
  focusRequest: CameraFocusRequest | null;
  /** Bayrak atlası dizini (arayüzde CSS sprite için) */
  flagAtlas: { cols: number; rows: number; flags: Record<string, number> } | null;
  /** Ülke paneli sekmesi */
  panelTab: 'overview' | 'diplomacy' | 'economy' | 'military';
  fps: number;
  /** Kare başına ana iş parçacığı süresi (ms; GPU hariç) */
  frameCpuMs: number;

  setStage: (stage: LoadStage) => void;
  fail: (error: string) => void;
  setHovered: (id: CountryId, lonLat: [number, number] | null) => void;
  select: (id: CountryId) => void;
  setMapMode: (m: MapMode) => void;
  setSettingsOpen: (open: boolean) => void;
  focusCountry: (id: CountryId) => void;
}

export const useGame = create<GameState>()((set, get) => ({
  stage: 'boot',
  error: null,
  appInfo: null,
  settings: DEFAULT_SETTINGS,
  countries: [],
  hoveredId: 0,
  selectedId: 0,
  cursorLonLat: null,
  mapMode: 'political',
  settingsOpen: false,
  focusRequest: null,
  flagAtlas: null,
  panelTab: 'overview',
  fps: 0,
  frameCpuMs: 0,

  setStage: (stage) => set({ stage }),
  fail: (error) => set({ stage: 'error', error }),
  setHovered: (hoveredId, cursorLonLat) => {
    if (get().hoveredId !== hoveredId || cursorLonLat !== get().cursorLonLat) {
      set({ hoveredId, cursorLonLat });
    }
  },
  select: (selectedId) => set({ selectedId }),
  setMapMode: (m) => {
    if (MAP_MODES.find((x) => x.id === m)?.phase) return; // henüz uygulanmadı
    set({ mapMode: m });
  },
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  focusCountry: (id) => {
    const c = get().countries[id - 1];
    if (!c) return;
    set({ selectedId: id, focusRequest: { bbox: c.bbox, nonce: performance.now() } });
  },
}));

export const countryById = (id: CountryId): CountryMeta | undefined =>
  id > 0 ? useGame.getState().countries[id - 1] : undefined;
