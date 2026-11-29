// `WW3F` simülasyon karesi çözücü (bkz. crates/ww3-core/src/snapshot.rs).

const MAGIC = 0x46335757; // "WW3F" little-endian
export const FRAME_HEADER = 64;

/** Ülke başına alan indeksleri — Rust `snapshot::field` ile aynı sıra. */
export const F = {
  GDP_BN: 0,
  POPULATION_M: 1,
  TREASURY_BN: 2,
  DEBT_BN: 3,
  GROWTH: 4,
  INFLATION: 5,
  TAX_RATE: 6,
  MILITARY_BUDGET: 7,
  STABILITY: 8,
  WAR_WEARINESS: 9,
  MANPOWER_K: 10,
  CIV_FACTORIES: 11,
  MIL_FACTORIES: 12,
  STOCK: 13,
  PRODUCTION: 18,
  CONSUMPTION: 23,
  BALANCE_BN: 28,
  MILITARY_POWER: 29,
  NUCLEAR_WARHEADS: 30,
  CONSTRUCTION: 31,
} as const;

export const RESOURCES = ['oil', 'gas', 'rareEarth', 'steel', 'food'] as const;
export type ResourceId = (typeof RESOURCES)[number];

export interface SimFrame {
  tick: number;
  speed: 1 | 2 | 4;
  paused: boolean;
  /** Oyuncu ülkesinin 0 tabanlı indeksi (harita ID − 1) ya da −1 */
  player: number;
  revision: number;
  prices: Float32Array;
  fieldCount: number;
  /** Ülke-öncelikli `n * fieldCount` dizi; yalnızca başlık karelerinde `null`. */
  countries: Float32Array | null;
}

export function decodeFrame(buf: ArrayBuffer): SimFrame {
  const dv = new DataView(buf);
  if (buf.byteLength < FRAME_HEADER || dv.getUint32(0, true) !== MAGIC) throw new Error('Geçersiz simülasyon karesi');
  const version = dv.getUint32(4, true);
  if (version !== 1) throw new Error(`Desteklenmeyen kare sürümü ${version}`);
  const n = dv.getUint32(12, true);
  const fieldCount = dv.getUint32(16, true);
  const speedCode = dv.getUint8(20);
  return {
    tick: dv.getUint32(8, true),
    speed: speedCode === 4 ? 4 : speedCode === 2 ? 2 : 1,
    paused: dv.getUint8(21) !== 0,
    player: dv.getInt16(22, true),
    revision: dv.getUint32(24, true),
    prices: new Float32Array(buf.slice(28, 48)),
    fieldCount,
    countries: n > 0 ? new Float32Array(buf, FRAME_HEADER, n * fieldCount) : null,
  };
}

/** 1 tick = 1 saat, tick 0 = 2027-01-01 00:00 UTC */
export const tickToDate = (tick: number) => new Date(Date.UTC(2027, 0, 1) + tick * 3_600_000);
