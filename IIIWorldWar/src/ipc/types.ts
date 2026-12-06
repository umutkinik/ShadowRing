// Rust tarafındaki tiplerle birebir eşleşen IPC sözleşmesi.
// Kaynaklar: crates/ww3-core/src/country.rs, src-tauri/src/settings.rs, src-tauri/src/commands.rs

export type CountryId = number;

export interface CountryMeta {
  id: CountryId;
  iso3: string;
  /** ISO alpha-2 (bayrak atlası); tanınmayan bölgelerde boş */
  iso2: string;
  /** Default short English name */
  name: string;
  /** Language code → localized name (Natural Earth NAME_xx) */
  names: Partial<Record<string, string>>;
  name_long: string;
  continent: string;
  subregion: string;
  pop_est: number;
  gdp_md: number;
  /** [lon, lat] */
  label: [number, number];
  /** [minLon, minLat, maxLon, maxLat] */
  bbox: [number, number, number, number];
  pixel_count: number;
}

export type WindowMode = 'windowed' | 'borderless' | 'fullscreen';
export type Antialiasing = 'off' | 'fxaa' | 'smaa';
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export interface GameSettings {
  display: {
    windowMode: WindowMode;
    windowedSize: [number, number];
  };
  graphics: {
    renderScale: number;
    antialiasing: Antialiasing;
    terrainQuality: Quality;
    terrainExaggeration: number;
    bloom: boolean;
    fpsLimit: number;
    showFps: boolean;
  };
  interface: {
    uiScale: number;
    /** Yalnızca yazı boyutu çarpanı (0.85–1.6) */
    textScale: number;
    language: string;
    edgePan: boolean;
    cameraPanSpeed: number;
    /** Hava harekâtı ve nükleer saldırılarda kısa sinematik sahne oynat */
    cinematics: boolean;
  };
  audio: { master: number; music: number; sfx: number };
}

export const DEFAULT_SETTINGS: GameSettings = {
  display: { windowMode: 'windowed', windowedSize: [1600, 900] },
  graphics: {
    renderScale: 1,
    antialiasing: 'fxaa',
    terrainQuality: 'high',
    terrainExaggeration: 1,
    bloom: true,
    fpsLimit: 0,
    showFps: false,
  },
  interface: { uiScale: 0, textScale: 1.15, language: 'en', edgePan: false, cameraPanSpeed: 1, cinematics: true },
  audio: { master: 0.8, music: 0.6, sfx: 0.8 },
};

export interface AppInfo {
  name: string;
  version: string;
  engineVersion: string;
  os: string;
  arch: string;
  debug: boolean;
}

/** `WW3M` ikili ülke-kimlik raster'ı (bkz. crates/ww3-core/src/map.rs). */
export interface IdRaster {
  width: number;
  height: number;
  countryCount: number;
  ids: Uint16Array;
}
