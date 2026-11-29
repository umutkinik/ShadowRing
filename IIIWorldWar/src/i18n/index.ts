// Lightweight, dependency-free, fully typed i18n.
//
// - English (`en`) is the source language and the default.
// - Every locale must implement every key of `en` (`Messages` type → compile error otherwise).
// - Arabic switches the whole HUD to right-to-left (`<html dir="rtl">`).
// - Country names come from Natural Earth (`CountryMeta.names[lang]`), not from these tables.
// - The language code list is mirrored in Rust: src-tauri/src/settings.rs → SUPPORTED_LANGUAGES.

import { useGame } from '../store/gameStore';
import type { CountryMeta } from '../ipc/types';
import { en } from './locales/en';
import { tr } from './locales/tr';
import { ru } from './locales/ru';
import { zh } from './locales/zh';
import { ar } from './locales/ar';

export type MessageKey = keyof typeof en;
export type Messages = Record<MessageKey, string>;

export type Language = 'en' | 'tr' | 'ru' | 'zh' | 'ar';
export const DEFAULT_LANGUAGE: Language = 'en';

export interface LanguageInfo {
  code: Language;
  /** Endonym shown in the language picker */
  native: string;
  /** BCP 47 locale for Intl formatting */
  locale: string;
  dir: 'ltr' | 'rtl';
  /** Scripts without letter case / with joined glyphs must not be letter-spaced */
  letterSpacing: boolean;
}

export const LANGUAGES: LanguageInfo[] = [
  { code: 'en', native: 'English', locale: 'en-US', dir: 'ltr', letterSpacing: true },
  { code: 'tr', native: 'Türkçe', locale: 'tr-TR', dir: 'ltr', letterSpacing: true },
  { code: 'ru', native: 'Русский', locale: 'ru-RU', dir: 'ltr', letterSpacing: true },
  { code: 'zh', native: '简体中文', locale: 'zh-CN', dir: 'ltr', letterSpacing: false },
  { code: 'ar', native: 'العربية', locale: 'ar', dir: 'rtl', letterSpacing: false },
];

const TABLES: Record<Language, Messages> = { en, tr, ru, zh, ar };

export function normalizeLanguage(code: string | undefined | null): Language {
  return LANGUAGES.some((l) => l.code === code) ? (code as Language) : DEFAULT_LANGUAGE;
}

export const languageInfo = (lang: Language): LanguageInfo =>
  LANGUAGES.find((l) => l.code === lang) ?? LANGUAGES[0];

export type TFunction = (key: MessageKey, vars?: Record<string, string | number>) => string;

export function translator(lang: Language): TFunction {
  const table = TABLES[lang] ?? en;
  return (key, vars) => {
    let s: string = table[key] ?? en[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}

/** Untyped lookup for data-driven keys (continents, subregions) with graceful fallback. */
export function tData(lang: Language, prefix: 'continent' | 'subregion', value: string): string {
  const key = `${prefix}.${value}` as MessageKey;
  return (TABLES[lang] as Record<string, string>)[key] ?? (en as Record<string, string>)[key] ?? value;
}

export function countryName(c: CountryMeta, lang: Language): string {
  return c.names[lang] ?? c.name;
}

// ------------------------------------------------------------------ React hooks

export function useLang(): Language {
  return useGame((s) => normalizeLanguage(s.settings.interface.language));
}

export function useT(): TFunction {
  const lang = useLang();
  // translator() is cheap (closure over a static table); no memo needed.
  return translator(lang);
}

/** Applies <html lang/dir> so CSS logical properties mirror the HUD for RTL. */
export function applyDocumentLanguage(lang: Language) {
  const info = languageInfo(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = info.dir;
}

// ------------------------------------------------------------------ formatting

export function formatCompact(n: number, lang: Language): string {
  return new Intl.NumberFormat(languageInfo(lang).locale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);
}

/** USD, compact (gdp_md is in millions of USD). */
export function formatUsdCompact(usd: number, lang: Language): string {
  return new Intl.NumberFormat(languageInfo(lang).locale, {
    style: 'currency',
    currency: 'USD',
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(usd);
}

export function formatUsd(usd: number, lang: Language): string {
  return new Intl.NumberFormat(languageInfo(lang).locale, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(usd);
}

export function formatGameDate(d: Date, lang: Language): string {
  return new Intl.DateTimeFormat(languageInfo(lang).locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(d);
}

export function formatLonLat([lon, lat]: [number, number], lang: Language): string {
  const t = translator(lang);
  const nf = new Intl.NumberFormat(languageInfo(lang).locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const f = (v: number, pos: MessageKey, neg: MessageKey) => `${nf.format(Math.abs(v))}° ${t(v >= 0 ? pos : neg)}`;
  return `${f(lat, 'geo.N', 'geo.S')}  ${f(lon, 'geo.E', 'geo.W')}`;
}

export function formatPercent(fraction: number, lang: Language, digits = 1): string {
  if (!Number.isFinite(fraction)) return '—';
  return new Intl.NumberFormat(languageInfo(lang).locale, {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(fraction);
}

export function formatNumber(n: number, lang: Language, digits = 0): string {
  if (!Number.isFinite(n)) return '—';
  return new Intl.NumberFormat(languageInfo(lang).locale, { maximumFractionDigits: digits }).format(n);
}

/** İlişki değeri → kategori anahtarı */
export function relationKey(rel: number): MessageKey {
  if (rel <= -50) return 'rel.hostile';
  if (rel <= -15) return 'rel.unfriendly';
  if (rel < 15) return 'rel.neutral';
  if (rel < 50) return 'rel.friendly';
  return 'rel.allied';
}
