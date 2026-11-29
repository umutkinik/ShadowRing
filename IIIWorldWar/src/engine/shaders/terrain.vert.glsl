// III World War — arazi köşe shader'ı (GLSL 3.00 ES, THREE.ShaderMaterial)
// Düz ızgarayı yükseklik haritasıyla (vertex texture fetch) kabartır.

uniform sampler2D uHeight;   // R8, eşdikdörtgen, satır 0 = kuzey
uniform float uHeightScale;  // dünya birimi / metre (abartma dahil)

out vec2 vGeoUv;             // (0,0) = 180°B, 90°K — Rust raster pikseliyle aynı yön
out vec3 vWorld;

#include "terrain_common"

void main() {
  // PlaneGeometry uv.y=1 kuzey kenarıdır; veri dokularında satır 0 kuzeydir.
  vGeoUv = vec2(uv.x, 1.0 - uv.y);
  float h = decodeHeight(textureLod(uHeight, vGeoUv, 0.0).r);
  vec3 p = position;
  p.y += max(h, 0.0) * uHeightScale;
  vec4 world = modelMatrix * vec4(p, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
