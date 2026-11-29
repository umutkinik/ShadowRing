// Şehirler (data/cities.json): haritada işaret + ad, olay metinleri. Oynanış tarafı Rust'tadır
// (`GameData::with_cities`): zafer puanı teslimiyeti getirir, şehir hücresi savunana +%20 verir.

import raw from '../../data/cities.json';
import type { Language } from '../i18n';
import { lonLatToCell } from './types';

export interface City {
  name: string;
  names: Partial<Record<Language, string>>;
  iso3: string;
  lon: number;
  lat: number;
  pop: number;
  capital: boolean;
  vp: number;
  /** Izgara hücresi (yaklaşık; kıyı şehirleri Rust tarafında komşu kara hücresine kayabilir) */
  cell: number;
}

export const CITIES: City[] = (raw as { cities: Omit<City, 'cell'>[] }).cities.map((c) => ({
  ...c,
  cell: lonLatToCell(c.lon, c.lat),
}));

export const cityName = (c: City, lang: Language) => c.names[lang] ?? c.name;

/** Olaydaki hücreye en yakın şehir (aynı / komşu hücre). */
export function cityNear(cell: number, country?: string): City | undefined {
  const W = 720;
  const [x, y] = [cell % W, Math.floor(cell / W)];
  let best: City | undefined;
  let bd = 3;
  for (const c of CITIES) {
    if (country && c.iso3 !== country) continue;
    const d = Math.max(Math.abs((c.cell % W) - x), Math.abs(Math.floor(c.cell / W) - y));
    if (d < bd || (d === bd && best && c.vp > best.vp)) {
      best = c;
      bd = d;
    }
  }
  return best;
}
