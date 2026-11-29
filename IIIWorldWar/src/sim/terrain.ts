// Arazi ızgarası (data/terrain.bin): 720x360, satır 0 = kuzey. Alt 4 bit sınıf, 7. bit nehir.
// Rust `nav::Terrain` ile aynı değerler; arayüzde imleç altındaki arazinin etkisini göstermek için.

import { NAV_H, NAV_W } from './types';

export type TerrainClass = 'water' | 'plain' | 'hills' | 'mountain' | 'highMountain' | 'arctic' | 'forest';
const CLASSES: TerrainClass[] = ['water', 'plain', 'hills', 'mountain', 'highMountain', 'arctic', 'forest'];
/** [hareket maliyeti, savunma çarpanı] — Rust `Terrain::move_cost` / `defense` */
export const TERRAIN_EFFECT: Record<TerrainClass, [number, number]> = {
  water: [1, 1],
  plain: [1, 1],
  hills: [1.5, 1.25],
  mountain: [2.5, 1.6],
  highMountain: [4, 1.8],
  arctic: [2.5, 1.3],
  forest: [1.6, 1.3],
};
export const RIVER_EFFECT: [number, number] = [1.3, 1.25];

let grid: Uint8Array | null = null;
let pending: Promise<Uint8Array> | null = null;

export function loadTerrain(): Promise<Uint8Array> {
  pending ??= import('../../data/terrain.bin?url')
    .then(async (m) => new Uint8Array(await (await fetch(m.default)).arrayBuffer()))
    .then((g) => (grid = g));
  return pending;
}

export interface TerrainInfo {
  kind: TerrainClass;
  river: boolean;
  /** Toplam hareket maliyeti ve savunma çarpanı (nehir dahil) */
  move: number;
  defense: number;
}

export function terrainAt(lon: number, lat: number): TerrainInfo | null {
  if (!grid) {
    void loadTerrain();
    return null;
  }
  const x = Math.min(NAV_W - 1, Math.max(0, Math.floor(((lon + 180) / 360) * NAV_W)));
  const y = Math.min(NAV_H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * NAV_H)));
  const b = grid[y * NAV_W + x];
  const kind = CLASSES[b & 0x0f] ?? 'plain';
  const river = (b & 0x80) !== 0;
  const [m, d] = TERRAIN_EFFECT[kind];
  return { kind, river, move: m * (river ? RIVER_EFFECT[0] : 1), defense: d * (river ? RIVER_EFFECT[1] : 1) };
}
