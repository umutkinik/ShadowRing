// III World War — arazi + harita modu fragment shader'ı (GLSL 3.00 ES)
//
// Tüm siyasi/bölgesel boyama, sınırlar, kıyı çizgileri, fare-üstü ve seçim vurgusu
// ülke ID raster'ı (R16UI) + palet dokusu üzerinden burada yapılır. Harita modu değiştirmek
// yalnızca `uMapMode` uniform'unu ve palet dokusunu güncellemektir — geometri yeniden kurulmaz.

precision highp float;
precision highp int;
precision highp usampler2D;

uniform sampler2D uHeight;
uniform sampler2D uNormal;
uniform usampler2D uIds;
uniform sampler2D uPalette;       // genişlik = ülke sayısı + 1, sRGB 8-bit
uniform ivec2 uIdSize;
uniform int uMapMode;             // 0 = palet (siyasi/bölgesel), 1 = arazi
uniform int uHovered;
uniform int uSelected;
uniform float uTime;
uniform vec3 uSunDir;
uniform float uBorderWidth;       // ekran pikseli
uniform float uReliefStrength;
uniform float uPaletteMix;
// ---- Faz 3 katmanları (yol bulma ızgarası çözünürlüğünde, 0,5°) ----
uniform usampler2D uOcc;          // işgalci ülke + 1 (0 = asıl sahibinde)
uniform sampler2D uPolitical;     // siyasi palet (işgal şeritleri her modda siyasi renkte)
uniform sampler2D uSupply;        // oyuncu ikmal alanı (0..1)
uniform sampler2D uFog;           // görünürlük (1 = görünür)
uniform ivec2 uNavSize;
uniform int uFogEnabled;
uniform int uOverlay;             // 0 yok · 1 ikmal · 2 istihbarat
uniform sampler2D uForest;        // orman yoğunluğu (0–1)
uniform sampler2D uSide;          // R = dost kontrolü, G = savaştaki düşman kontrolü (doğrusal filtreli)

in vec2 vGeoUv;
in vec3 vWorld;

layout(location = 0) out highp vec4 fragColor;

#include "terrain_common"

int idAt(vec2 px) {
  ivec2 ip = ivec2(floor(px));
  ip.x = ((ip.x % uIdSize.x) + uIdSize.x) % uIdSize.x;
  ip.y = clamp(ip.y, 0, uIdSize.y - 1);
  return int(texelFetch(uIds, ip, 0).r);
}

vec3 paletteAt(int id) {
  return texelFetch(uPalette, ivec2(id, 0), 0).rgb;
}

// Hipsometrik renk rampası (sRGB)
vec3 hypsometric(float h, float absLat) {
  vec3 c = mix(vec3(0.30, 0.40, 0.24), vec3(0.47, 0.49, 0.30), smoothstep(0.0, 400.0, h));
  c = mix(c, vec3(0.56, 0.49, 0.34), smoothstep(300.0, 1400.0, h));
  c = mix(c, vec3(0.50, 0.43, 0.36), smoothstep(1400.0, 3000.0, h));
  c = mix(c, vec3(0.62, 0.60, 0.58), smoothstep(3000.0, 4300.0, h));
  c = mix(c, vec3(0.93, 0.94, 0.97), smoothstep(4300.0, 5600.0, h));
  // Kutup buzulları
  c = mix(c, vec3(0.88, 0.91, 0.95), smoothstep(64.0, 72.0, absLat) * 0.85);
  return c;
}

float gridLine(float coord, float spacing) {
  float f = abs(fract(coord / spacing + 0.5) - 0.5) * spacing;
  float w = fwidth(coord);
  return 1.0 - smoothstep(0.0, w * 1.2, f);
}

const vec2 DIRS[8] = vec2[8](
  vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
  vec2(0.7071, 0.7071), vec2(-0.7071, 0.7071), vec2(0.7071, -0.7071), vec2(-0.7071, -0.7071)
);

// Yakın mesafe için pürüzsüz bölge alanı: 2x2 texel ayak izinde her ID için bilineer
// "üyelik" alanı kurulur; en güçlü iki ID'nin eşit olduğu eş-çizgi sınırdır. Böylece
// raster merdivenleri yumuşak köşegenlere dönüşür ve çizgiler sabit ekran kalınlığında kalır.
void smoothRegion(vec2 px, out int idOwn, out int idOther, out float distTex) {
  vec2 p = px - 0.5;
  vec2 i0 = floor(p);
  vec2 t = p - i0;
  int ids[4] = int[4](
    idAt(i0 + vec2(0.5, 0.5)), idAt(i0 + vec2(1.5, 0.5)),
    idAt(i0 + vec2(0.5, 1.5)), idAt(i0 + vec2(1.5, 1.5))
  );
  float best = -1.0, second = -1.0;
  vec2 gBest = vec2(0.0), gSecond = vec2(0.0);
  idOwn = ids[0];
  idOther = ids[0];
  for (int k = 0; k < 4; k++) {
    int cand = ids[k];
    bool dup = false;
    for (int j = 0; j < k; j++) dup = dup || ids[j] == cand;
    if (dup) continue;
    float fa = float(ids[0] == cand), fb = float(ids[1] == cand);
    float fc = float(ids[2] == cand), fd = float(ids[3] == cand);
    float f = mix(mix(fa, fb, t.x), mix(fc, fd, t.x), t.y);
    vec2 g = vec2(mix(fb - fa, fd - fc, t.y), mix(fc - fa, fd - fb, t.x));
    if (f > best) {
      second = best; gSecond = gBest; idOther = idOwn;
      best = f; gBest = g; idOwn = cand;
    } else if (f > second) {
      second = f; gSecond = g; idOther = cand;
    }
  }
  distTex = second < 0.0 ? 1e3 : (best - second) / max(length(gBest - gSecond), 1e-3);
}

float lineMask(float distPx, float widthPx) {
  return 1.0 - smoothstep(widthPx * 0.5 - 0.6, widthPx * 0.5 + 0.6, distPx);
}

void main() {
  vec2 px = vGeoUv * vec2(uIdSize);
  float absLat = abs(vWorld.z);
  vec2 fw = fwidth(px);
  float texPerPx = max(max(fw.x, fw.y), 1e-4);
  // 0 = yakın (texel > ekran pikseli), 1 = uzak
  float far = smoothstep(0.35, 0.8, texPerPx);

  int id;
  float border, coastLine, selLine, hovLine;
  if (far > 0.0) {
    // --- Uzak: komşu örnekleme (ekran uzayında sabit kalınlık) ---
    id = idAt(px);
    float r = texPerPx * uBorderWidth * 0.5;
    float rSel = texPerPx * uBorderWidth * 1.1;
    int diff = 0, coast = 0, selEdge = 0, hovEdge = 0;
    for (int i = 0; i < 8; i++) {
      int n = idAt(px + DIRS[i] * r);
      if (n != id) {
        diff++;
        if (n == 0 || id == 0) coast++;
      }
      if (uSelected > 0) {
        int ns = idAt(px + DIRS[i] * rSel);
        if ((ns == uSelected) != (id == uSelected)) selEdge++;
      }
      if (uHovered > 0 && (n == uHovered) != (id == uHovered)) hovEdge++;
    }
    border = clamp(float(diff) / 3.0, 0.0, 1.0);
    coastLine = clamp(float(coast) / 3.0, 0.0, 1.0);
    selLine = clamp(float(selEdge) / 3.0, 0.0, 1.0);
    hovLine = clamp(float(hovEdge) / 3.0, 0.0, 1.0);
  }
  if (far < 1.0) {
    // --- Yakın: pürüzsüz bölge alanı ---
    int own, other;
    float distTex;
    smoothRegion(px, own, other, distTex);
    float distPx = distTex / texPerPx;
    float b = lineMask(distPx, uBorderWidth);
    float c = (own == 0 || other == 0) ? b : 0.0;
    float sl = (uSelected > 0 && (own == uSelected) != (other == uSelected))
      ? lineMask(distPx, uBorderWidth * 2.4) : 0.0;
    float hl = (uHovered > 0 && (own == uHovered) != (other == uHovered)) ? b : 0.0;
    if (far <= 0.0) {
      id = own;
      border = b; coastLine = c; selLine = sl; hovLine = hl;
    } else {
      border = mix(b, border, far);
      coastLine = mix(c, coastLine, far);
      selLine = mix(sl, selLine, far);
      hovLine = mix(hl, hovLine, far);
    }
  }

  // --- Kabartma ve ışık ---
  float h = decodeHeight(texture(uHeight, vGeoUv).r);
  vec3 nt = texture(uNormal, vGeoUv).xyz * 2.0 - 1.0;
  bool water = id == 0;
  nt.xy *= water ? uReliefStrength * 0.18 : uReliefStrength;
  // Tanjant uzayı: x = doğu (+X), y = kuzey (−Z), z = yukarı (+Y)
  vec3 N = normalize(vec3(nt.x, max(nt.z, 0.05), -nt.y));
  float diffuse = max(dot(N, uSunDir), 0.0);
  vec3 V = normalize(cameraPosition - vWorld);

  vec3 col;
  if (water) {
    float depth = max(-h, 0.0);
    float t = sqrt(clamp(depth / 6000.0, 0.0, 1.0));
    col = mix(vec3(0.17, 0.34, 0.40), vec3(0.035, 0.085, 0.15), t);
    col *= 0.78 + 0.35 * diffuse;
    vec3 Hh = normalize(V + uSunDir);
    col += vec3(0.45, 0.58, 0.62) * pow(max(dot(N, Hh), 0.0), 400.0) * 0.12;
    // Taktik koordinat ızgarası (10°)
    float g = max(gridLine(vWorld.x, 10.0), gridLine(vWorld.z, 10.0));
    col = mix(col, vec3(0.30, 0.48, 0.52), g * 0.22);
    // Kıyı parıltısı
    col = mix(col, vec3(0.32, 0.52, 0.55), coastLine * 0.35);
  } else {
    float light = 0.40 + 0.78 * diffuse;
    vec3 terrain = hypsometric(max(h, 0.0), absLat) * light;
    if (uMapMode == 1) {
      col = terrain;
    } else {
      vec3 pal = paletteAt(id) * (0.55 + 0.6 * diffuse);
      col = mix(terrain, pal, uPaletteMix);
    }
    // Orman: koyu yeşil örtü + yakında ağaç dokusu (savunma +%30, hareket yavaş)
    float forest = smoothstep(0.35, 0.8, texture(uForest, vGeoUv).r);
    if (forest > 0.0) {
      vec2 tp = vWorld.xz * 16.0;
      vec2 cellId = floor(tp);
      float rnd = fract(sin(dot(cellId, vec2(12.9898, 78.233))) * 43758.5453);
      vec2 off = (vec2(rnd, fract(rnd * 7.31)) - 0.5) * 0.5;
      float tree = 1.0 - smoothstep(0.12, 0.34, length(fract(tp) - 0.5 - off));
      float nearCam = 1.0 - smoothstep(18.0, 60.0, distance(cameraPosition, vWorld));
      float cover = forest * (uMapMode == 1 ? 0.85 : 0.5);
      col = mix(col, col * vec3(0.52, 0.74, 0.50), cover);
      col *= 1.0 - forest * tree * nearCam * 0.38 * step(0.25, rnd);
    }
    // İşgal: işgalcinin renginde çapraz şerit
    ivec2 nc = clamp(ivec2(vGeoUv * vec2(uNavSize)), ivec2(0), uNavSize - 1);
    int occRaw = int(texelFetch(uOcc, nc, 0).r);
    bool annexed = occRaw >= 32768;   // 15. bit: kalıcı (ilhak edilmiş) toprak
    int occ = occRaw & 32767;
    if (occ > 0 && uMapMode != 1) {
      // İşgal şeritli, ilhak düz renk
      float stripe = annexed ? 0.0 : smoothstep(0.42, 0.5, abs(fract((vWorld.x - vWorld.z) * 1.4) - 0.5) * 2.0);
      vec3 oc = texelFetch(uPolitical, ivec2(occ, 0), 0).rgb * (0.55 + 0.6 * diffuse);
      col = mix(col, oc, (1.0 - stripe) * 0.85);
    }
    if (uOverlay == 1) {
      // İkmal: kırmızı (zayıf) → yeşil (tam); menzil dışı karartılır
      float s = texture(uSupply, vGeoUv).r;
      vec3 sc = mix(vec3(0.78, 0.22, 0.16), vec3(0.95, 0.78, 0.25), smoothstep(0.0, 0.5, s));
      sc = mix(sc, vec3(0.30, 0.72, 0.38), smoothstep(0.5, 1.0, s));
      col = s > 0.004 ? mix(terrain, sc * (0.55 + 0.6 * diffuse), 0.8) : terrain * 0.45;
    }
    // Cephe: dost ve düşman kontrolünün buluştuğu yerde parlayan hat; düşman toprağı hafif kızıl
    vec2 side = texture(uSide, vGeoUv).rg;
    col = mix(col, vec3(0.75, 0.16, 0.12), side.g * 0.16);
    // Ekranda sabit kalınlıkta hat: (dost − düşman) sıfır geçişine piksel cinsinden uzaklık
    float fd = side.r - side.g;
    float fpx = abs(fd) / max(fwidth(fd), 1e-5);
    float both = step(0.12, min(side.r, side.g));
    float glow = (1.0 - smoothstep(2.5, 11.0, fpx)) * both;
    float core = (1.0 - smoothstep(1.2, 3.2, fpx)) * both;
    if (glow > 0.0) {
      float dash = 0.75 + 0.25 * sin((vWorld.x + vWorld.z) * 9.0 - uTime * 5.0);
      col = mix(col, vec3(0.9, 0.2, 0.08), glow * 0.45);
      col = mix(col, vec3(1.6, 0.5, 0.16) * dash, core);
    }
    if (id == uHovered) col = mix(col, vec3(1.0), 0.13);
    if (id == uSelected) {
      float pulse = 0.5 + 0.5 * sin(uTime * 2.6);
      col = mix(col, vec3(1.0, 0.86, 0.45), 0.14 + 0.06 * pulse);
    }
    // Ülke sınırı
    col = mix(col, vec3(0.04, 0.05, 0.06), border * (uMapMode == 1 ? 0.45 : 0.8));
  }
  // Kıyı çizgisi
  col = mix(col, vec3(0.02, 0.04, 0.05), coastLine * 0.75);

  // Fare-üstü ve seçim konturu (HDR → bloom)
  col = mix(col, vec3(0.95, 0.95, 0.9), hovLine * 0.55);
  if (selLine > 0.0) {
    float pulse = 0.5 + 0.5 * sin(uTime * 2.6);
    col = mix(col, vec3(1.3, 1.08, 0.55) * (0.9 + 0.2 * pulse), selLine);
  }

  // Fog of War: görünmeyen bölgeler soluk ve karanlık
  if (uFogEnabled == 1 || uOverlay == 2) {
    float f = smoothstep(0.05, 0.95, texture(uFog, vGeoUv).r);
    vec3 grey = vec3(dot(col, vec3(0.3, 0.59, 0.11)));
    float dark = uOverlay == 2 ? 0.25 : 0.5;
    col = mix(grey * dark, col, f);
    if (uOverlay == 2) {
      // İstihbarat: radar kapsaması yeşil tarama
      float g = max(gridLine(vWorld.x, 2.0), gridLine(vWorld.z, 2.0));
      col = mix(col, vec3(0.37, 0.83, 0.69), f * (0.12 + 0.25 * g));
    }
  }

  // sRGB yazım değerleri → doğrusal; çıkış renk uzayı dönüşümü three.js'e bırakılır.
  fragColor = linearToOutputTexel(vec4(pow(max(col, 0.0), vec3(2.2)), 1.0));
}
