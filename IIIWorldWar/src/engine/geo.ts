// Dünya koordinat sözleşmesi (Rust `ww3_core::geo::Equirect` ile aynı):
//   x = boylam (−180…180), z = −enlem (kuzey = −z, kamera güneyden kuzeye bakar), y = yükseklik.
//   1 dünya birimi = 1 derece (~111 km ekvatorda).

export const WORLD_WIDTH = 360;
export const WORLD_HEIGHT = 180;

/** Metre → dünya birimi (abartma = 1). Everest ≈ 2.2 birim; okunabilirlik için ~20x abartılı. */
export const METERS_TO_UNITS = 0.00025;

export const MAX_LAND_M = 7000;
export const MAX_SEA_M = 8000;

/** tools/topography/build_heightmap.py ile birebir aynı çözümleme (GLSL karşılığı: terrain.glsl). */
export function decodeHeight(byte: number): number {
  if (byte >= 128) {
    const t = (byte - 128) / 127;
    return t * t * MAX_LAND_M;
  }
  const t = 1 - byte / 127;
  return -t * t * MAX_SEA_M;
}

export const lonLatToWorld = (lon: number, lat: number): [number, number] => [lon, -lat];
export const worldToLonLat = (x: number, z: number): [number, number] => [x, -z];

/** Coğrafi konum → raster piksel (sol-üst = −180°, +90°). */
export function lonLatToPixel(lon: number, lat: number, w: number, h: number): [number, number] {
  return [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
}
