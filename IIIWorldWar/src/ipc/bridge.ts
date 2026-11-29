// Rust ↔ TypeScript köprüsü.
//
// Tauri içinde: `invoke` ile Rust komutları çağrılır; büyük veriler ikili (`ArrayBuffer`) gelir.
// Tarayıcıda (`npm run dev` önizlemesi): aynı Rust kodunun önceden pişirdiği dosyalar
// (`cargo run -p ww3-core --example bake_map`) okunur, ayarlar localStorage'da tutulur.

import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  DEFAULT_SETTINGS,
  type AppInfo,
  type CountryMeta,
  type GameSettings,
  type IdRaster,
} from './types';

export const inTauri = isTauri();

const SETTINGS_KEY = 'ww3.settings';
const RASTER_MAGIC = 0x4d335757; // "WW3M" little-endian
const RASTER_HEADER = 24;

function mergeSettings(partial: Partial<GameSettings> | null | undefined): GameSettings {
  return {
    display: { ...DEFAULT_SETTINGS.display, ...partial?.display },
    graphics: { ...DEFAULT_SETTINGS.graphics, ...partial?.graphics },
    interface: { ...DEFAULT_SETTINGS.interface, ...partial?.interface },
    audio: { ...DEFAULT_SETTINGS.audio, ...partial?.audio },
  };
}

export async function getAppInfo(): Promise<AppInfo> {
  if (inTauri) return invoke<AppInfo>('app_info');
  return {
    name: 'III World War',
    version: '0.1.0-web',
    engineVersion: '0.1.0',
    os: 'web',
    arch: navigator.platform,
    debug: import.meta.env.DEV,
  };
}

export async function loadSettings(): Promise<GameSettings> {
  if (inTauri) return mergeSettings(await invoke<GameSettings>('get_settings'));
  try {
    return mergeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null'));
  } catch {
    return mergeSettings(null);
  }
}

/** Kaydeder ve uygulanan (Rust tarafında doğrulanmış) ayarları döndürür. */
export async function saveSettings(s: GameSettings): Promise<GameSettings> {
  if (inTauri) return mergeSettings(await invoke<GameSettings>('save_settings', { new: s }));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  if (s.display.windowMode !== 'windowed' && !document.fullscreenElement) {
    await document.documentElement.requestFullscreen?.().catch(() => undefined);
  } else if (s.display.windowMode === 'windowed' && document.fullscreenElement) {
    await document.exitFullscreen().catch(() => undefined);
  }
  return s;
}

export async function quitApp(): Promise<void> {
  if (inTauri) await invoke('quit_app');
}

export async function loadCountries(): Promise<CountryMeta[]> {
  if (inTauri) return invoke<CountryMeta[]>('world_countries');
  const r = await fetch('/map/countries.json');
  if (!r.ok) throw new Error(`countries.json: HTTP ${r.status}`);
  return r.json();
}

/** Ülke ID raster'ı — JSON değil, ham ikili tampon. */
export async function loadIdRaster(): Promise<IdRaster> {
  let buf: ArrayBuffer;
  if (inTauri) {
    buf = await invoke<ArrayBuffer>('world_raster');
  } else {
    const r = await fetch('/map/world.ww3map.gz');
    if (!r.ok) throw new Error(`world.ww3map.gz: HTTP ${r.status}`);
    buf = await maybeGunzip(await r.arrayBuffer());
  }
  return decodeRaster(buf);
}

async function maybeGunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf; // sunucu zaten açmış
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

export function decodeRaster(buf: ArrayBuffer): IdRaster {
  const dv = new DataView(buf);
  if (buf.byteLength < RASTER_HEADER || dv.getUint32(0, true) !== RASTER_MAGIC) {
    throw new Error('Geçersiz harita raster başlığı');
  }
  const version = dv.getUint32(4, true);
  if (version !== 1) throw new Error(`Desteklenmeyen raster sürümü: ${version}`);
  const width = dv.getUint32(8, true);
  const height = dv.getUint32(12, true);
  const countryCount = dv.getUint32(16, true);
  if (buf.byteLength !== RASTER_HEADER + width * height * 2) {
    throw new Error('Harita raster uzunluğu uyuşmuyor');
  }
  // Kopyasız görünüm: başlık 24 bayt → 2 bayt hizalı.
  return { width, height, countryCount, ids: new Uint16Array(buf, RASTER_HEADER, width * height) };
}
