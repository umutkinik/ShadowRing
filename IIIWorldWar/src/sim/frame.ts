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
  /** Dünya gerilimi (0–100) */
  tension: number;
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
    tension: dv.getFloat32(48, true),
    fieldCount,
    countries: n > 0 ? new Float32Array(buf, FRAME_HEADER, n * fieldCount) : null,
  };
}

/** 1 tick = 1 saat, tick 0 = 2027-01-01 00:00 UTC */
export const tickToDate = (tick: number) => new Date(Date.UTC(2027, 0, 1) + tick * 3_600_000);

// ------------------------------------------------------------------ Faz 3

export const UNIT_KINDS = ['infantry', 'mechanized', 'armor', 'artillery', 'airWing', 'fleet'] as const;
export type UnitKindId = (typeof UNIT_KINDS)[number];

/** `WW3U` kayıt alanları (Rust snapshot::encode_units) */
export const U = {
  ID: 0,
  LON: 1,
  LAT: 2,
  OWNER: 3,
  KIND: 4,
  STRENGTH: 5,
  ORG: 6,
  SUPPLY: 7,
  FLAGS: 8,
  DEST_LON: 9,
  DEST_LAT: 10,
  HEADING: 11,
  STRIDE: 12,
} as const;

export const UF = { MOVING: 1, ENGAGED: 2, RETREATING: 4, LOW_SUPPLY: 8, FRIENDLY: 16, OWN: 32, ENEMY: 64 } as const;

/** Görüş yarıçapları (hücre) — Rust `UnitStats::vision` ile aynı; istemci tarafı sis dokusu için. */
export const VISION: Record<number, number> = { 0: 2, 1: 2, 2: 2, 3: 2, 4: 5, 5: 4 };

export interface UnitsFrame {
  tick: number;
  count: number;
  data: Float32Array;
  receivedAt: number;
}

export interface LayersFrame {
  w: number;
  h: number;
  controlRev: number;
  controller: Uint16Array;
  supply: Uint8Array | null;
}

export type GameEvent =
  | { type: 'warDeclared'; attacker: number; defender: number; joined: number[] }
  | { type: 'peaceSigned'; a: number; b: number }
  | { type: 'peaceRejected'; from: number; to: number }
  | { type: 'capitulated'; country: number }
  | { type: 'capitalCaptured'; by: number; country: number }
  | { type: 'cityCaptured'; by: number; country: number; city: number }
  | { type: 'peaceOffered'; from: number; to: number }
  | { type: 'diploAccepted'; from: number; to: number; action: import('./types').DiploAction }
  | { type: 'diploRejected'; from: number; to: number; action: import('./types').DiploAction }
  | { type: 'justificationReady'; country: number; target: number }
  | { type: 'unitTrained'; country: number; kind: UnitKindId }
  | { type: 'warThreat'; from: number; to: number }
  | { type: 'objectiveCompleted'; country: number; kind: string }
  | { type: 'victory'; country: number }
  | { type: 'peaceConference'; loser: number; victor: number }
  | { type: 'tensionLevel'; level: number }
  | { type: 'decision'; country: number; kind: string }
  | { type: 'researchDone'; country: number; branch: number; level: number }
  | { type: 'airRaid'; by: number; target: number; cell: number; factories: number }
  | { type: 'blockade'; country: number; share: number }
  | { type: 'amphibiousLaunched'; country: number; cell: number; days: number; units: number }
  | { type: 'landing'; country: number; cell: number }
  | { type: 'landingFailed'; country: number; cell: number }
  | { type: 'orderFailed'; country: number; reason: string }
  | { type: 'fireSupport'; country: number; cell: number; air: boolean }
  | { type: 'nuclearStrike'; by: number; target: number; cell: number; intercepted: boolean }
  | { type: 'sanctionImposed'; from: number; to: number }
  | { type: 'armsSent'; from: number; to: number }
  | { type: 'intervention'; country: number; with: number; against: number }
  | { type: 'peaceSettled'; victor: number; loser: number; terms: import('./types').PeaceTermsKind }
  | { type: 'pactSigned'; a: number; b: number; kind: import('./types').PactKind }
  | { type: 'pactBroken'; a: number; b: number; kind: import('./types').PactKind }
  | { type: 'offerReceived'; from: number; to: number; kind: import('./types').PactKind };

export type SimMessage =
  | { kind: 'frame'; frame: SimFrame }
  | { kind: 'units'; units: UnitsFrame }
  | { kind: 'layers'; layers: LayersFrame }
  | { kind: 'events'; events: GameEvent[] };

const MAGIC_U = 0x55335757; // "WW3U"
const MAGIC_L = 0x4c335757; // "WW3L"
const MAGIC_E = 0x45335757; // "WW3E"

export function decodeMessage(buf: ArrayBuffer): SimMessage {
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic === MAGIC_U) {
    const count = dv.getUint32(12, true);
    return {
      kind: 'units',
      units: {
        tick: dv.getUint32(8, true),
        count,
        data: new Float32Array(buf, 16, count * U.STRIDE),
        receivedAt: performance.now(),
      },
    };
  }
  if (magic === MAGIC_L) {
    const w = dv.getUint32(8, true);
    const h = dv.getUint32(12, true);
    const n = w * h;
    const hasSupply = (dv.getUint32(20, true) & 1) !== 0;
    return {
      kind: 'layers',
      layers: {
        w,
        h,
        controlRev: dv.getUint32(16, true),
        controller: new Uint16Array(buf, 24, n),
        supply: hasSupply ? new Uint8Array(buf, 24 + n * 2, n) : null,
      },
    };
  }
  if (magic === MAGIC_E) {
    return { kind: 'events', events: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8))) };
  }
  return { kind: 'frame', frame: decodeFrame(buf) };
}
