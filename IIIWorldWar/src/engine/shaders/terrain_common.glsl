// Ortak yardımcılar. decodeHeight, tools/topography/build_heightmap.py ve src/engine/geo.ts ile
// birebir aynı olmalıdır.
const float MAX_LAND_M = 7000.0;
const float MAX_SEA_M = 8000.0;

float decodeHeight(float v) {
  float b = v * 255.0;
  if (b >= 127.5) {
    float t = (b - 128.0) / 127.0;
    return t * t * MAX_LAND_M;
  }
  float t = 1.0 - b / 127.0;
  return -t * t * MAX_SEA_M;
}
