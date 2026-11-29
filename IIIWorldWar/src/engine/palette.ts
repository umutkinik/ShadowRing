// Harita modu paletleri: ID → RGB (sRGB, 0–255). Palet dokusu her mod değişiminde
// yeniden yazılır; shader değişmez.

import type { CountryMeta } from '../ipc/types';

type RGB = [number, number, number];

/** Okunabilirlik için sabitlenmiş birkaç büyük güç rengi (geri kalanı deterministik özet). */
const FIXED: Record<string, string> = {
  USA: '#3f68a8',
  RUS: '#3f7a52',
  CHN: '#b5523f',
  TUR: '#b8433f',
  GBR: '#a8506a',
  FRA: '#3d58a3',
  DEU: '#67686b',
  IND: '#c98a3c',
  JPN: '#d0a8a0',
  IRN: '#4f8a6e',
  BRA: '#4b9a55',
  UKR: '#c9b14a',
  ISR: '#6e8fc0',
  SAU: '#5e7a3a',
  KOR: '#7c8fbf',
  PRK: '#8f4a4a',
  PAK: '#3f6a4e',
  CAN: '#a84b4b',
  AUS: '#4f8f8a',
  ATA: '#d8dde3',
};

const CONTINENT: Record<string, string> = {
  Europe: '#4f6fb0',
  Asia: '#b56a3f',
  Africa: '#b09a45',
  'North America': '#4f9a6a',
  'South America': '#7a9a3f',
  Oceania: '#3f9aa0',
  Antarctica: '#d8dde3',
  'Seven seas (open ocean)': '#7a7a8a',
};

function hex(h: string): RGB {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function hsl(h: number, s: number, l: number): RGB {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

export function politicalColor(c: CountryMeta): RGB {
  const fixed = FIXED[c.iso3];
  if (fixed) return hex(fixed);
  const h = hash(c.iso3);
  return hsl(h % 360, 0.2 + ((h >>> 9) % 16) / 100, 0.38 + ((h >>> 17) % 12) / 100);
}

export function regionColor(c: CountryMeta): RGB {
  const base = hex(CONTINENT[c.continent] ?? '#888888');
  // Alt bölgeleri hafifçe ayrıştır
  const j = (hash(c.subregion) % 31) - 15;
  return base.map((v) => Math.max(0, Math.min(255, v + j))) as RGB;
}

/** Kişi başı GSYİH → renk (log ölçek, $300 … $100 000). */
export function economyColor(gdpPerCapita: number): RGB {
  if (!Number.isFinite(gdpPerCapita) || gdpPerCapita <= 0) return [90, 94, 100];
  const t = Math.min(Math.max((Math.log10(gdpPerCapita) - 2.5) / 2.5, 0), 1);
  return ramp(t, ['#7a2b2b', '#b0603a', '#c9a23f', '#5f9a4a', '#3fa0a8']);
}

/** İlişki (−100 … 100) → kırmızı / gri / mavi; kendisi altın. */
export function relationColor(rel: number, self: boolean): RGB {
  if (self) return hex('#e0b85a');
  const t = (Math.min(Math.max(rel, -100), 100) + 100) / 200;
  return ramp(t, ['#b8322a', '#c0703a', '#6b7178', '#4f86b8', '#2f6fd0']);
}

function ramp(t: number, stops: string[]): RGB {
  const x = t * (stops.length - 1);
  const i = Math.min(Math.floor(x), stops.length - 2);
  const f = x - i;
  const a = hex(stops[i]);
  const b = hex(stops[i + 1]);
  return [0, 1, 2].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)) as RGB;
}

/** RGBA8 palet verisi üretir; indeks 0 (okyanus) kullanılmaz. */
export function buildPalette(countries: CountryMeta[], color: (c: CountryMeta) => RGB): Uint8Array {
  const data = new Uint8Array((countries.length + 1) * 4);
  for (const c of countries) {
    const [r, g, b] = color(c);
    data.set([r, g, b, 255], c.id * 4);
  }
  return data;
}

export function cssColor([r, g, b]: RGB): string {
  return `rgb(${r} ${g} ${b})`;
}
