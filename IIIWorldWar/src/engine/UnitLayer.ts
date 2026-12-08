// Birim görselleştirme (HOI4 tarzı).
//
// Veri: Rust'tan ~12 Hz gelen `WW3U` ikili karesi; konumlar kareler arasında enterpole edilir.
//
// 1) Sayaçlar — her ülkenin birimleri **ekran uzayında kümelenir**: yakınlaştıkça ayrışır,
//    uzaklaştıkça tek sayaçta birleşir (sayı rozeti). Sayaç: koyu mat plaka + gerçek ülke bayrağı
//    (atlas) + NATO sembolü + birlik sayısı + güç/moral çubukları. Taraf yalnızca üst kenardaki
//    ince şeritle belirtilir (kendi: altın · müttefik: mavi · düşman: kırmızı). Tek draw call.
// 2) Muharebe işaretleri — saldıran küme ile hedef hücre arasında çapraz kılıç.
// 3) Yakın plan 3B modeller — boyalı (askeri yeşil / gri, ülke rengi yalnızca hafif ton): paletli
//    tank, 8 tekerli ZMA, kundağı motorlu top, kasklı asker timi, delta kanatlı jet, muhrip;
//    altlarında yumuşak zemin gölgesi. Küme başına en fazla 4 model, düzen içinde.
// 4) Uzak zoom'da kalabalık azaltma: oyuncuyla ilgisi olmayan (tarafsız) birimler gizlenir.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CountryMeta } from '../ipc/types';
import { U, UF, type UnitsFrame } from '../sim/frame';
import { politicalColor } from './palette';

/** Bu mesafeden yakında 3B modeller çizilir (uzaklaştıkça model sayısı azalır, boyutu büyür). */
const NEAR_LOD_DISTANCE = 85;
/** Bu mesafeden uzakta tarafsız birimler gizlenir. */
const DECLUTTER_DISTANCE = 95;
const COUNTER_H = 24; // px
const COUNTER_ASPECT = 3.0;

export interface FlagAtlas {
  image: ImageBitmap;
  cols: number;
  rows: number;
  digits: number;
  flags: Record<string, number>;
}

export async function loadFlagAtlas(): Promise<FlagAtlas> {
  const [meta, blob] = await Promise.all([
    fetch('/textures/flags.json').then((r) => r.json()),
    fetch('/textures/flags.png').then((r) => r.blob()),
  ]);
  const image = await createImageBitmap(blob, { premultiplyAlpha: 'none', imageOrientation: 'flipY' });
  return { image, cols: meta.cols, rows: meta.rows, digits: meta.digits, flags: meta.flags };
}

interface Track {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  idx: number;
}

interface Cluster {
  owner: number;
  ids: number[];
  kinds: number[];
  x: number;
  z: number;
  sx: number;
  sy: number;
  str: number;
  org: number;
  sup: number;
  flags: number;
  selected: number;
  heading: number;
  battle: [number, number] | null;
  dest: [number, number] | null;
}

// =====================================================================================
// 3B modeller (köşe renkli, +X ileri)
// =====================================================================================

const C = {
  hull: new THREE.Color(0x56603f),
  hullDark: new THREE.Color(0x3c4430),
  track: new THREE.Color(0x232323),
  wheel: new THREE.Color(0x303030),
  metal: new THREE.Color(0x4a4d4f),
  barrel: new THREE.Color(0x2d3127),
  uniform: new THREE.Color(0x5b6544),
  helmet: new THREE.Color(0x3f472f),
  skin: new THREE.Color(0xb08866),
  navy: new THREE.Color(0x6f7880),
  navyDeck: new THREE.Color(0x4d555c),
  air: new THREE.Color(0x8a9198),
  canopy: new THREE.Color(0x24384a),
};

function paint(g: THREE.BufferGeometry, color: THREE.Color) {
  const geo = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k);
  const n = geo.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([color.r, color.g, color.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: THREE.Color) =>
  paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), c);
const cylX = (r: number, len: number, x: number, y: number, z: number, c: THREE.Color, seg = 10) =>
  paint(new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z), c);
const cylZ = (r: number, len: number, x: number, y: number, z: number, c: THREE.Color, seg = 10) =>
  paint(new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2).translate(x, y, z), c);
const cylY = (r0: number, r1: number, h: number, x: number, y: number, z: number, c: THREE.Color, seg = 10) =>
  paint(new THREE.CylinderGeometry(r0, r1, h, seg).translate(x, y, z), c);
/** Yandan profil (x,y) → z yönünde kalınlık */
function prism(profile: [number, number][], depth: number, c: THREE.Color, y = 0) {
  const s = new THREE.Shape(profile.map(([x, yy]) => new THREE.Vector2(x, yy)));
  return paint(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }).translate(0, y, -depth / 2), c);
}
/** Üstten görünüş (x,z) → y yönünde yükseklik */
function slab(outline: [number, number][], height: number, y: number, c: THREE.Color) {
  const s = new THREE.Shape(outline.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: height, bevelEnabled: false })
    .rotateX(Math.PI / 2)
    .translate(0, y + height, 0);
  return paint(g, c);
}
const merge = (parts: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(parts)!;
  g.computeVertexNormals();
  return g;
};

function tank() {
  const parts = [
    prism([[-0.42, 0.08], [0.36, 0.08], [0.46, 0.15], [0.34, 0.22], [-0.4, 0.22], [-0.44, 0.16]], 0.3, C.hull),
    box(0.86, 0.1, 0.09, 0, 0.08, 0.19, C.track),
    box(0.86, 0.1, 0.09, 0, 0.08, -0.19, C.track),
    cylY(0.15, 0.17, 0.09, -0.04, 0.27, 0, C.hullDark, 8),
    box(0.14, 0.07, 0.24, -0.2, 0.27, 0, C.hullDark),
    cylX(0.022, 0.48, 0.34, 0.28, 0, C.barrel, 8),
    cylX(0.032, 0.06, 0.58, 0.28, 0, C.barrel, 8),
    cylY(0.03, 0.03, 0.04, -0.08, 0.33, 0.06, C.metal, 6),
  ];
  for (let i = 0; i < 5; i++) {
    const x = -0.32 + i * 0.16;
    parts.push(cylZ(0.05, 0.1, x, 0.07, 0.2, C.wheel, 8), cylZ(0.05, 0.1, x, 0.07, -0.2, C.wheel, 8));
  }
  return merge(parts);
}

function apc() {
  const parts = [
    prism([[-0.4, 0.1], [0.3, 0.1], [0.44, 0.2], [0.3, 0.28], [-0.4, 0.28]], 0.3, C.hull),
    cylY(0.07, 0.08, 0.06, 0.02, 0.31, 0, C.hullDark, 8),
    cylX(0.014, 0.22, 0.16, 0.32, 0, C.barrel, 6),
  ];
  for (let i = 0; i < 4; i++) {
    const x = -0.28 + i * 0.18;
    parts.push(cylZ(0.065, 0.06, x, 0.07, 0.17, C.wheel, 10), cylZ(0.065, 0.06, x, 0.07, -0.17, C.wheel, 10));
  }
  return merge(parts);
}

function artillery() {
  return merge([
    prism([[-0.4, 0.08], [0.34, 0.08], [0.42, 0.16], [-0.4, 0.2]], 0.3, C.hull),
    box(0.86, 0.09, 0.08, 0, 0.07, 0.18, C.track),
    box(0.86, 0.09, 0.08, 0, 0.07, -0.18, C.track),
    box(0.34, 0.16, 0.26, -0.14, 0.28, 0, C.hullDark),
    cylX(0.03, 0.62, 0.3, 0.3, 0, C.barrel, 8).rotateZ(0.32).translate(0.02, -0.06, 0),
  ]);
}

function infantry() {
  const parts: THREE.BufferGeometry[] = [];
  const pos: [number, number][] = [[0.16, 0], [0, 0.13], [0, -0.13], [-0.16, 0.06], [-0.16, -0.2]];
  for (const [x, z] of pos) {
    parts.push(
      cylY(0.04, 0.05, 0.12, x, 0.06, z, C.uniform, 6),
      cylY(0.055, 0.045, 0.12, x, 0.18, z, C.uniform, 6),
      cylY(0.028, 0.028, 0.03, x, 0.255, z, C.skin, 6),
      paint(new THREE.SphereGeometry(0.04, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(x, 0.27, z), C.helmet),
      box(0.2, 0.018, 0.018, x + 0.06, 0.18, z + 0.05, C.barrel),
    );
  }
  return merge(parts);
}

function jet() {
  const tail = () => prism([[-0.3, 0], [-0.18, 0], [-0.26, 0.14], [-0.31, 0.14]], 0.012, C.air, 0.02);
  return merge([
    cylX(0.045, 0.62, 0, 0, 0, C.air, 10),
    paint(new THREE.ConeGeometry(0.045, 0.16, 10).rotateZ(-Math.PI / 2).translate(0.39, 0, 0), C.air),
    paint(new THREE.SphereGeometry(0.04, 8, 6).scale(2.2, 0.8, 0.9).translate(0.18, 0.04, 0), C.canopy),
    slab([[0.12, 0], [-0.2, 0.34], [-0.26, 0.34], [-0.2, 0], [-0.26, -0.34], [-0.2, -0.34]], 0.015, -0.01, C.air),
    tail().translate(0, 0, 0.06),
    tail().translate(0, 0, -0.06),
  ]);
}

function ship() {
  return merge([
    slab([[0.62, 0], [0.4, 0.11], [-0.48, 0.11], [-0.52, 0], [-0.48, -0.11], [0.4, -0.11]], 0.1, 0, C.navy),
    slab([[0.56, 0], [0.38, 0.09], [-0.46, 0.09], [-0.46, -0.09], [0.38, -0.09]], 0.012, 0.1, C.navyDeck),
    box(0.26, 0.14, 0.15, -0.06, 0.18, 0, C.navy),
    box(0.14, 0.1, 0.12, -0.08, 0.29, 0, C.navy),
    cylY(0.012, 0.012, 0.24, -0.06, 0.42, 0, C.metal, 6),
    box(0.02, 0.02, 0.12, -0.06, 0.48, 0, C.metal),
    cylY(0.05, 0.055, 0.05, 0.3, 0.13, 0, C.navyDeck, 8),
    cylX(0.012, 0.14, 0.38, 0.15, 0, C.barrel, 6),
    box(0.12, 0.06, 0.1, -0.32, 0.14, 0, C.navyDeck),
  ]);
}

// =====================================================================================
// Sayaç ve muharebe shader'ları
// =====================================================================================

const BILLBOARD_VERT = /* glsl */ `
  attribute vec4 aInfo;   // bayrak karosu (−1 = yok), tür, sayı, seçili
  attribute vec4 aStats;  // güç, moral, bayraklar, ikmal
  attribute vec3 aColor;
  uniform vec2 uSize;     // dünya birimi
  varying vec2 vUv;
  varying vec4 vInfo;
  varying vec4 vStats;
  varying vec3 vColor;
  void main() {
    vUv = uv;
    vInfo = aInfo;
    vStats = aStats;
    vColor = aColor;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    gl_Position = projectionMatrix * mv;
  }
`;

const COUNTER_FRAG = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform vec3 uAtlasInfo; // sütun, satır, rakam başlangıcı
  uniform vec2 uPx;        // sayaç piksel boyutu
  varying vec2 vUv;
  varying vec4 vInfo;
  varying vec4 vStats;
  varying vec3 vColor;

  vec4 tile(float index, vec2 uv) {
    float c = mod(index, uAtlasInfo.x);
    float r = floor(index / uAtlasInfo.x);
    return texture2D(uAtlas, (vec2(c, uAtlasInfo.y - 1.0 - r) + uv) / uAtlasInfo.xy);
  }
  float seg(vec2 p, vec2 a, vec2 b, float w) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return 1.0 - smoothstep(w - 0.07, w + 0.07, length(pa - ba * h));
  }
  float ellipse(vec2 p, vec2 r, float w) {
    float d = abs(length(p / r) - 1.0) * min(r.x, r.y);
    return 1.0 - smoothstep(w - 0.07, w + 0.07, d);
  }
  bool bit(float v, float b) { return mod(floor(v / b), 2.0) > 0.5; }

  void main() {
    vec2 px = vUv * uPx;
    float flags = vStats.z;
    bool own = bit(flags, 32.0), friendly = bit(flags, 16.0), enemy = bit(flags, 64.0);
    bool selected = vInfo.w > 0.5;

    // Yuvarlatılmış koyu plaka
    vec2 q = abs(px - uPx * 0.5) - (uPx * 0.5 - 2.0);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 2.0;
    if (d > 0.5) discard;
    float edge = smoothstep(-1.4, -0.4, d);
    vec3 col = mix(vec3(0.075, 0.085, 0.095), vec3(0.15, 0.165, 0.17), vUv.y);
    if (selected) col += vec3(0.08, 0.07, 0.035);

    // Bayrak (sol)
    float fh = uPx.y - 12.0;
    vec2 fo = vec2(4.0, 8.0);
    float flagW = fh * 4.0 / 3.0;
    vec2 fuv = (px - fo) / vec2(flagW, fh);
    if (fuv.x >= 0.0 && fuv.y >= 0.0 && fuv.x <= 1.0 && fuv.y <= 1.0) {
      vec3 f = vInfo.x >= 0.0 ? tile(vInfo.x, fuv).rgb : vColor;
      col = f * (0.84 + 0.16 * fuv.y);
    }

    // NATO sembolü (orta)
    float sx0 = fo.x + flagW + 4.0;
    float sw = fh * 1.4;
    vec2 s = (px - vec2(sx0 + sw * 0.5, fo.y + fh * 0.5)) / vec2(sw * 0.5, fh * 0.5);
    if (abs(s.x) <= 1.0 && abs(s.y) <= 1.0) {
      vec3 ink = vec3(0.84, 0.83, 0.78);
      float frame = step(0.8, max(abs(s.x), abs(s.y)));
      float m = 0.0;
      int k = int(vInfo.y + 0.5);
      if (k == 0 || k == 1) m = max(seg(s, vec2(-0.8, -0.72), vec2(0.8, 0.72), 0.12), seg(s, vec2(-0.8, 0.72), vec2(0.8, -0.72), 0.12));
      if (k == 1 || k == 2) m = max(m, ellipse(s, vec2(0.55, 0.4), 0.12));
      if (k == 3) m = 1.0 - smoothstep(0.2, 0.3, length(s * vec2(1.0, 1.5)));
      if (k == 4) m = max(seg(s, vec2(-0.7, -0.25), vec2(0.0, 0.42), 0.12), seg(s, vec2(0.0, 0.42), vec2(0.7, -0.25), 0.12));
      if (k == 5) m = max(seg(s, vec2(0.0, -0.55), vec2(0.0, 0.55), 0.12),
                          max(seg(s, vec2(-0.35, 0.35), vec2(0.35, 0.35), 0.12),
                              ellipse(s - vec2(0.0, -0.05), vec2(0.5, 0.5), 0.12) * step(s.y, -0.05)));
      col = mix(col, ink, max(frame * 0.85, m));
    }

    // Birlik sayısı (sağ)
    float n = vInfo.z;
    if (n > 1.5) {
      float dx0 = sx0 + sw + 3.0;
      float dw = fh * 0.72;
      float tens = floor(n / 10.0);
      float ones = mod(n, 10.0);
      float slot = floor((px.x - dx0) / dw);
      vec2 duv = vec2(fract((px.x - dx0) / dw), (px.y - fo.y) / fh);
      if (duv.y >= 0.0 && duv.y <= 1.0 && slot >= 0.0 && slot < (tens > 0.0 ? 2.0 : 1.0)) {
        float digit = tens > 0.0 && slot < 0.5 ? tens : ones;
        float a = tile(uAtlasInfo.z + digit, vec2(clamp(0.5 + (duv.x - 0.5) * 0.7, 0.0, 1.0), duv.y)).a;
        col = mix(col, vec3(0.95, 0.92, 0.82), a);
      }
    }

    // Güç (yeşil) ve moral (amber) çubukları
    float t = (px.x - 4.0) / (uPx.x - 8.0);
    if (t >= 0.0 && t <= 1.0) {
      if (px.y >= 2.5 && px.y < 4.3) col = t < vStats.y ? vec3(0.84, 0.64, 0.22) : vec3(0.04);
      if (px.y >= 4.3 && px.y < 6.6) col = t < vStats.x ? mix(vec3(0.76, 0.24, 0.18), vec3(0.34, 0.7, 0.34), vStats.x) : vec3(0.04);
    }

    // Taraf şeridi (üst kenar): kendi · müttefik · savaştaki düşman
    if (px.y > uPx.y - 3.0 && (own || friendly || enemy)) {
      col = own ? vec3(0.93, 0.74, 0.3) : friendly ? vec3(0.36, 0.58, 0.86) : vec3(0.84, 0.22, 0.18);
    }
    // İkmal yetersiz: sağ üstte turuncu köşe
    if (vStats.w < 0.3 && (uPx.x - px.x) + (uPx.y - px.y) < 8.0) col = vec3(0.95, 0.55, 0.1);
    col = mix(col, selected ? vec3(0.98, 0.84, 0.46) : vec3(0.0), edge);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

const BATTLE_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  float seg(vec2 p, vec2 a, vec2 b, float w) {
    vec2 pa = p - a, ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return 1.0 - smoothstep(w - 0.05, w + 0.05, length(pa - ba * h));
  }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float pulse = 0.5 + 0.5 * sin(uTime * 5.0);
    vec3 col = mix(vec3(0.42, 0.09, 0.06), vec3(0.72, 0.2, 0.1), pulse * (1.0 - r));
    float sw = max(seg(p, vec2(-0.55, -0.55), vec2(0.5, 0.5), 0.11), seg(p, vec2(0.55, -0.55), vec2(-0.5, 0.5), 0.11));
    float guard = max(seg(p, vec2(-0.52, -0.18), vec2(-0.18, -0.52), 0.08), seg(p, vec2(0.52, -0.18), vec2(0.18, -0.52), 0.08));
    col = mix(col, vec3(0.93, 0.9, 0.82), max(sw, guard));
    col = mix(col, vec3(0.03), smoothstep(0.84, 0.95, r));
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

// Akan hareket / saldırı okları (zeminde, +X yönünde uzanan şerit)
const ARROW_VERT = /* glsl */ `
  attribute vec4 aArrow; // rgb + dünya uzunluğu
  varying vec2 vUv;
  varying vec4 vArrow;
  void main() {
    vUv = uv;
    vArrow = aArrow;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;
const ARROW_FRAG = /* glsl */ `
  uniform float uTime;
  uniform float uWidth; // dünya birimi
  varying vec2 vUv;
  varying vec4 vArrow;
  void main() {
    float len = max(vArrow.a, 0.001);
    float along = vUv.x;
    float across = abs(vUv.y - 0.5) * 2.0;
    float head = clamp(uWidth * 1.7 / len, 0.05, 0.6);   // ok başının uzunluk oranı
    float hs = 1.0 - head;
    float shape = along < hs ? step(across, 0.42) : step(across, (1.0 - along) / head);
    if (shape < 0.5) discard;
    // Uca doğru akan şeritler
    float chev = 0.5 + 0.5 * sin((along * len / uWidth) * 2.2 - uTime * 6.0 - across * 1.4);
    float edge = along < hs ? smoothstep(0.24, 0.42, across) : 0.0;
    vec3 col = vArrow.rgb * (0.55 + 0.6 * chev) + edge * 0.25;
    float a = (0.42 + 0.32 * chev) * smoothstep(0.0, 0.08, along);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

// Muharebe efektleri: namlu/patlama parlaması → genişleyen duman (ekrana dönük, zamanla döngüsel)
const FX_VERT = /* glsl */ `
  attribute vec4 aInfo; // tohum, boyut çarpanı, kip (0 patlama · 1 toz · 2 dümen suyu · 3 namlu alevi), -
  uniform vec2 uSize;
  uniform float uTime;
  varying vec2 vUv;
  varying float vT;
  varying float vSeed;
  varying float vMode;
  void main() {
    vUv = uv;
    vSeed = aInfo.x;
    vMode = aInfo.z;
    float speed = aInfo.z > 2.5 ? 3.4 : aInfo.z > 0.5 ? 1.1 : 0.55 + aInfo.x * 0.6;
    vT = fract(uTime * speed + aInfo.x * 7.31);
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float grow = 0.35 + 0.9 * smoothstep(0.0, 1.0, vT);
    mv.xy += position.xy * uSize * aInfo.y * grow;
    // Duman yükselir; toz ve dümen suyu yere yakın kalır
    mv.y += uSize.y * vT * (aInfo.z > 0.5 ? 0.12 : 0.5);
    gl_Position = projectionMatrix * mv;
  }
`;
const FX_FRAG = /* glsl */ `
  varying vec2 vUv;
  varying float vT;
  varying float vSeed;
  varying float vMode;
  float h21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
  }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    // Kıvrımlı kenar: düz daire yerine kabaran duman
    float n = vn(p * 3.0 + vSeed * 40.0 + vec2(0.0, -vT * 2.0)) * 0.6 + vn(p * 7.0 - vSeed * 13.0) * 0.4;
    float r = length(p) + (n - 0.5) * 0.45;
    if (r > 1.0) discard;
    if (vMode > 2.5) {
      // Namlu alevi: kısa, parlak çakım
      float f = (1.0 - smoothstep(0.0, 0.22, vT)) * (1.0 - smoothstep(0.0, 0.9, r));
      if (f < 0.02) discard;
      gl_FragColor = vec4(vec3(1.9, 1.5, 0.8) * f, f);
      #include <colorspace_fragment>
      return;
    }
    if (vMode > 0.5) {
      // Paletlerin kaldırdığı toz (1) ya da geminin dümen suyu (2)
      vec3 c = vMode > 1.5 ? vec3(0.82, 0.9, 0.92) : mix(vec3(0.52, 0.45, 0.34), vec3(0.66, 0.6, 0.5), n);
      float a = (1.0 - smoothstep(0.25, 1.0, r)) * (1.0 - vT) * (vMode > 1.5 ? 0.5 : 0.42);
      if (a < 0.02) discard;
      gl_FragColor = vec4(c, a);
      #include <colorspace_fragment>
      return;
    }
    // İlk %16: parlak patlama; sonrası: yükselip sönen duman
    float flash = 1.0 - smoothstep(0.0, 0.16, vT);
    float body = 1.0 - smoothstep(0.3, 1.0, r);
    vec3 fire = mix(vec3(1.0, 0.42, 0.08), vec3(1.8, 1.5, 0.9), (1.0 - r) * flash);
    vec3 smoke = mix(vec3(0.10, 0.09, 0.09), vec3(0.34, 0.32, 0.30), n) + 0.06 * vSeed;
    // Soğuyan çekirdekte kor
    smoke += vec3(0.9, 0.3, 0.05) * (1.0 - smoothstep(0.0, 0.5, r)) * (1.0 - smoothstep(0.16, 0.45, vT));
    vec3 col = mix(smoke, fire, flash);
    float a = body * mix(0.7 * (1.0 - vT), 1.0, flash);
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  grd.addColorStop(0, 'rgba(0,0,0,0.5)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

const MAX_TRACERS = 3000;

// =====================================================================================

export class UnitLayer {
  readonly group = new THREE.Group();
  private models: THREE.InstancedMesh[];
  private shadows!: THREE.InstancedMesh;
  private counters!: THREE.InstancedMesh;
  private battles!: THREE.InstancedMesh;
  private arrows!: THREE.InstancedMesh;
  private fx!: THREE.InstancedMesh;
  private aArrow!: THREE.InstancedBufferAttribute;
  private aFx!: THREE.InstancedBufferAttribute;
  private readonly arrowMat: THREE.ShaderMaterial;
  private readonly fxMat: THREE.ShaderMaterial;
  private readonly rollQ = new THREE.Quaternion();
  private readonly xAxis = new THREE.Vector3(1, 0, 0);
  private aInfo!: THREE.InstancedBufferAttribute;
  private aStats!: THREE.InstancedBufferAttribute;
  private aColor!: THREE.InstancedBufferAttribute;
  private readonly counterMat: THREE.ShaderMaterial;
  private readonly battleMat: THREE.ShaderMaterial;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly lines: THREE.LineSegments;
  /** Çatışan birliklerden hedefe uzanan mermi izleri */
  private readonly tracers: THREE.LineSegments;
  private readonly tPos = new Float32Array(MAX_TRACERS * 6);
  private readonly tCol = new Float32Array(MAX_TRACERS * 6);
  private capacity = 0;

  private readonly tints: THREE.Color[];
  private readonly flagTile: number[];
  private readonly colors: [number, number, number][];

  private frame: UnitsFrame | null = null;
  private tracks = new Map<number, Track>();
  private frameAt = 0;
  private interval = 160;
  private clusters: Cluster[] = [];
  /** Oyuncunun metin boyutu ayarı (sayaç boyutu) */
  textScale = 1;

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);

  constructor(
    countries: CountryMeta[],
    atlas: FlagAtlas | null,
    private readonly heightAt: (x: number, z: number) => number,
  ) {
    this.colors = countries.map((c) => politicalColor(c).map((v) => v / 255) as [number, number, number]);
    // Ülke rengi modellere yalnızca hafif ton olarak karışır — askeri boya korunur.
    const white = new THREE.Color(1, 1, 1);
    this.tints = [white, ...this.colors.map(([r, g, b]) => white.clone().lerp(new THREE.Color(r, g, b), 0.3))];
    this.flagTile = countries.map((c) => {
      const code = c.iso2?.toLowerCase();
      return atlas && code && atlas.flags[code] !== undefined ? atlas.flags[code] : -1;
    });

    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.15 });
    this.models = [infantry(), apc(), tank(), artillery(), jet(), ship()].map((g) => new THREE.InstancedMesh(g, mat, 1));

    const atlasTex = new THREE.Texture(atlas?.image);
    atlasTex.colorSpace = THREE.SRGBColorSpace;
    atlasTex.flipY = false;
    atlasTex.generateMipmaps = true;
    atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
    atlasTex.needsUpdate = !!atlas;
    this.counterMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_VERT,
      fragmentShader: COUNTER_FRAG,
      uniforms: {
        uAtlas: { value: atlasTex },
        uAtlasInfo: { value: new THREE.Vector3(atlas?.cols ?? 1, atlas?.rows ?? 1, atlas?.digits ?? 0) },
        uSize: { value: new THREE.Vector2(1, 1) },
        uPx: { value: new THREE.Vector2(COUNTER_H * COUNTER_ASPECT, COUNTER_H) },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.battleMat = new THREE.ShaderMaterial({
      vertexShader: BILLBOARD_VERT,
      fragmentShader: BATTLE_FRAG,
      uniforms: { uSize: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 } },
      depthTest: false,
      depthWrite: false,
    });
    this.shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false });
    this.arrowMat = new THREE.ShaderMaterial({
      vertexShader: ARROW_VERT,
      fragmentShader: ARROW_FRAG,
      uniforms: { uTime: { value: 0 }, uWidth: { value: 0.3 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.fxMat = new THREE.ShaderMaterial({
      vertexShader: FX_VERT,
      fragmentShader: FX_FRAG,
      uniforms: { uTime: { value: 0 }, uSize: { value: new THREE.Vector2(1, 1) } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.lines = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineDashedMaterial({ color: 0xe8cf88, dashSize: 0.3, gapSize: 0.18, transparent: true, opacity: 0.7 }),
    );
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 5;
    const tgeo = new THREE.BufferGeometry();
    tgeo.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3));
    tgeo.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3));
    this.tracers = new THREE.LineSegments(
      tgeo,
      new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }),
    );
    this.tracers.frustumCulled = false;
    this.tracers.renderOrder = 18;
    this.ensureCapacity(2048);
  }

  private ensureCapacity(n: number) {
    if (n <= this.capacity) return;
    const cap = Math.max(n, this.capacity * 2);
    this.group.clear();
    const make = (geo: THREE.BufferGeometry, mat: THREE.Material, order = 0) => {
      const m = new THREE.InstancedMesh(geo, mat, cap);
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = order;
      return m;
    };
    this.models = this.models.map((m) => {
      const next = make(m.geometry, m.material as THREE.Material, 1);
      next.setColorAt(0, new THREE.Color(1, 1, 1));
      return next;
    });
    this.shadows = make(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.shadowMat);
    const billboard = () =>
      new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1) as unknown as THREE.InstancedBufferGeometry);
    const cgeo = billboard();
    this.aInfo = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.aStats = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    cgeo.setAttribute('aInfo', this.aInfo);
    cgeo.setAttribute('aStats', this.aStats);
    cgeo.setAttribute('aColor', this.aColor);
    this.counters = make(cgeo, this.counterMat, 20);
    const bgeo = billboard();
    bgeo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    bgeo.setAttribute('aStats', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    bgeo.setAttribute('aColor', new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3));
    this.battles = make(bgeo, this.battleMat, 21);
    const ageo = new THREE.InstancedBufferGeometry().copy(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2) as unknown as THREE.InstancedBufferGeometry,
    );
    this.aArrow = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    ageo.setAttribute('aArrow', this.aArrow);
    this.arrows = make(ageo, this.arrowMat, 3);
    const fgeo = billboard();
    this.aFx = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4 * 6), 4);
    fgeo.setAttribute('aInfo', this.aFx);
    this.fx = new THREE.InstancedMesh(fgeo, this.fxMat, cap * 6);
    this.fx.count = 0;
    this.fx.frustumCulled = false;
    this.fx.renderOrder = 19;
    this.group.add(this.shadows, this.arrows, ...this.models, this.lines, this.tracers, this.fx, this.battles, this.counters);
    this.capacity = cap;
  }

  /** Kodla üretilen yedek modeli gerçek (Meshy) modelle değiştirir. */
  /** Birlik sayaçlarını (bayraklı kutular) göster / gizle — sinematik sahnede gizlenir. */
  setCountersVisible(v: boolean) {
    this.counters.visible = v;
    this.lines.visible = v;
  }

  /** Bir birim türünün modeli (sinematik sahneler aynı modeli paylaşır). */
  modelOf(kind: number): { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] } {
    const m = this.models[kind];
    return { geometry: m.geometry, material: m.material };
  }

  setModel(kind: number, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[]) {
    const old = this.models[kind];
    if (!old) return;
    const next = new THREE.InstancedMesh(geometry, material, this.capacity);
    next.count = 0;
    next.frustumCulled = false;
    next.renderOrder = old.renderOrder;
    next.setColorAt(0, new THREE.Color(1, 1, 1));
    this.group.remove(old);
    this.group.add(next);
    this.models[kind] = next;
  }

  setFrame(f: UnitsFrame) {
    const now = performance.now();
    if (this.frame) this.interval = Math.min(Math.max(now - this.frameAt, 50), 400) * 0.6 + this.interval * 0.4;
    const t = this.progress(now);
    const next = new Map<number, Track>();
    const d = f.data;
    for (let i = 0; i < f.count; i++) {
      const o = i * U.STRIDE;
      const id = d[o + U.ID];
      const x = d[o + U.LON];
      const z = -d[o + U.LAT];
      const prev = this.tracks.get(id);
      let px = x;
      let pz = z;
      if (prev) {
        px = prev.x0 + (prev.x1 - prev.x0) * t;
        pz = prev.z0 + (prev.z1 - prev.z0) * t;
        if (Math.abs(x - px) > 180) px = x; // antimeridyen sıçraması
      }
      next.set(id, { x0: px, z0: pz, x1: x, z1: z, idx: i });
    }
    this.tracks = next;
    this.frame = f;
    this.frameAt = now;
    this.ensureCapacity(f.count);
  }

  private progress(now: number) {
    return Math.min((now - this.frameAt) / this.interval, 1);
  }

  update(
    camera: THREE.PerspectiveCamera,
    distance: number,
    viewportW: number,
    viewportH: number,
    time: number,
    selected: Set<number>,
    hasPlayer: boolean,
  ) {
    const f = this.frame;
    this.clusters = [];
    if (!f) return;
    const t = this.progress(performance.now());
    const near = distance < NEAR_LOD_DISTANCE;
    const worldPerPx = (2 * distance * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(viewportH, 1);
    const ch = Math.round((near ? COUNTER_H * (0.6 + 0.3 * Math.min(1, distance / NEAR_LOD_DISTANCE)) : COUNTER_H) * this.textScale);
    const cw = Math.round(ch * COUNTER_ASPECT);
    this.counterMat.uniforms.uSize.value.set(cw * worldPerPx, ch * worldPerPx);
    this.counterMat.uniforms.uPx.value.set(cw, ch);
    this.battleMat.uniforms.uSize.value.set(20 * worldPerPx, 20 * worldPerPx);
    this.battleMat.uniforms.uTime.value = time;
    this.arrowMat.uniforms.uTime.value = time;
    this.arrowMat.uniforms.uWidth.value = 9 * worldPerPx;
    this.fxMat.uniforms.uTime.value = time;
    this.fxMat.uniforms.uSize.value.set(34 * worldPerPx, 34 * worldPerPx);
    const declutter = distance > DECLUTTER_DISTANCE;
    const d = f.data;

    // ---- 1) Enterpolasyon + ekran izdüşümü + ekran uzayında kümeleme (ülke başına) ----
    const grid = new Map<number, Cluster>();
    const cellW = cw * 0.95;
    const cellH = ch * 1.35;
    for (const [id, tr] of this.tracks) {
      const o = tr.idx * U.STRIDE;
      const flags = d[o + U.FLAGS] | 0;
      if (declutter && (!hasPlayer || !(flags & (UF.FRIENDLY | UF.ENEMY)))) continue;
      const x = tr.x0 + (tr.x1 - tr.x0) * t;
      const z = tr.z0 + (tr.z1 - tr.z0) * t;
      this.v.set(x, this.heightAt(x, z), z).project(camera);
      if (this.v.z > 1 || Math.abs(this.v.x) > 1.15 || Math.abs(this.v.y) > 1.15) continue;
      const sx = (this.v.x + 1) * 0.5 * viewportW;
      const sy = (1 - this.v.y) * 0.5 * viewportH;
      const owner = d[o + U.OWNER] | 0;
      const key = owner * 1e6 + Math.floor(sx / cellW) * 1000 + Math.floor(sy / cellH);
      let c = grid.get(key);
      if (!c) {
        c = {
          owner, ids: [], kinds: [], x: 0, z: 0, sx: 0, sy: 0, str: 0, org: 0, sup: 0,
          flags: 0, selected: 0, heading: d[o + U.HEADING], battle: null, dest: null,
        };
        grid.set(key, c);
      }
      c.ids.push(id);
      c.kinds.push(d[o + U.KIND] | 0);
      c.x += x;
      c.z += z;
      c.sx += sx;
      c.sy += sy;
      c.str += d[o + U.STRENGTH];
      c.org += d[o + U.ORG];
      c.sup += d[o + U.SUPPLY];
      c.flags |= flags;
      if (selected.has(id)) {
        c.selected++;
        if (flags & (UF.MOVING | UF.ENGAGED)) c.dest = [d[o + U.DEST_LON], -d[o + U.DEST_LAT]];
      }
      if (flags & UF.ENGAGED && !c.battle) c.battle = [d[o + U.DEST_LON], -d[o + U.DEST_LAT]];
    }

    // ---- 2) Örnek tamponları ----
    const counts = [0, 0, 0, 0, 0, 0];
    let nCounters = 0;
    let nBattles = 0;
    let nShadows = 0;
    const linePts: number[] = [];
    // Modeller uzaklaştıkça büyür (ekranda ~sabit boy), küme başına gösterilen sayı azalır.
    const modelScale = THREE.MathUtils.clamp(distance * 0.04, 0.14, 3.4);
    const perCluster = distance < 30 ? 4 : distance < 55 ? 2 : 1;
    let nArrows = 0;
    let nFx = 0;
    let nTr = 0;
    const fxCap = this.fx.instanceMatrix.count;
    const fxAt = (x: number, y: number, z: number, seed: number, size: number, mode: number) => {
      if (nFx >= fxCap) return;
      this.m.makeTranslation(x, y, z);
      this.fx.setMatrixAt(nFx, this.m);
      this.aFx.setXYZW(nFx, seed, size, mode, 0);
      nFx++;
    };
    const arrowW = 9 * worldPerPx;
    const order = [2, 1, 0, 3, 4, 5]; // baskın tür: zırh > mekanize > piyade > topçu > hava > deniz

    for (const c of grid.values()) {
      const n = c.ids.length;
      c.x /= n;
      c.z /= n;
      c.sx /= n;
      c.sy /= n;
      this.clusters.push(c);
      const ground = this.heightAt(c.x, c.z);
      const kind = order.find((k) => c.kinds.includes(k)) ?? c.kinds[0];
      const baseY = kind === 5 ? 0.02 : ground;

      this.m.makeTranslation(c.x, baseY + (near ? modelScale * 1.05 : 0.05), c.z);
      this.counters.setMatrixAt(nCounters, this.m);
      this.aInfo.setXYZW(nCounters, this.flagTile[c.owner] ?? -1, kind, Math.min(n, 99), c.selected > 0 ? 1 : 0);
      this.aStats.setXYZW(nCounters, c.str / n, c.org / n, c.flags, c.sup / n);
      const [r, g, b] = this.colors[c.owner] ?? [0.5, 0.5, 0.5];
      this.aColor.setXYZ(nCounters, r, g, b);
      nCounters++;

      if (c.battle) {
        let bx = c.battle[0];
        if (bx - c.x > 180) bx -= 360;
        else if (c.x - bx > 180) bx += 360;
        const mx = (c.x + bx) / 2;
        const mz = (c.z + c.battle[1]) / 2;
        const my = this.heightAt(mx, mz) + 0.08;
        this.m.makeTranslation(mx, my, mz);
        this.battles.setMatrixAt(nBattles++, this.m);
        // Patlama / duman: muharebe noktasının çevresinde 5 döngüsel efekt
        for (let k = 0; k < 6; k++) {
          const seed = ((c.ids[0] * 0.137 + k * 0.618) % 1 + 1) % 1;
          const ang = seed * 6.283 + k * 1.9;
          const rad = (8 + 30 * seed) * worldPerPx;
          this.m.makeTranslation(mx + Math.cos(ang) * rad, my, mz + Math.sin(ang) * rad);
          this.fx.setMatrixAt(nFx, this.m);
          this.aFx.setXYZW(nFx, seed, 0.7 + seed * 0.9, 0, 0);
          nFx++;
        }
      }

      // Kendi birliklerinin hareket (yeşil) / saldırı (kırmızı) okları
      if (c.flags & UF.OWN && c.flags & (UF.MOVING | UF.ENGAGED)) {
        const o = this.tracks.get(c.ids[0])!.idx * U.STRIDE;
        let dx = d[o + U.DEST_LON] - c.x;
        const dz = -d[o + U.DEST_LAT] - c.z;
        if (dx > 180) dx -= 360;
        else if (dx < -180) dx += 360;
        const full = Math.hypot(dx, dz);
        if (full > arrowW * 3) {
          const len = Math.min(full, 16);
          const ux = dx / full;
          const uz = dz / full;
          const start = arrowW * 1.5;
          const cx = c.x + ux * (start + (len - start) / 2);
          const cz = c.z + uz * (start + (len - start) / 2);
          this.q.setFromAxisAngle(this.up, Math.atan2(-uz, ux));
          this.m.compose(this.v.set(cx, this.heightAt(cx, cz) + 0.05, cz), this.q, this.sc.set(len - start, 1, arrowW));
          this.arrows.setMatrixAt(nArrows, this.m);
          const attack = (c.flags & UF.ENGAGED) !== 0;
          const sel = c.selected > 0 ? 1.25 : 1;
          if (attack) this.aArrow.setXYZW(nArrows, 0.95 * sel, 0.2 * sel, 0.12 * sel, len - start);
          else this.aArrow.setXYZW(nArrows, 0.35 * sel, 0.85 * sel, 0.4 * sel, len - start);
          nArrows++;
        }
      }

      if (near) {
        const shown = Math.min(n, perCluster);
        const cos = Math.cos(c.heading);
        const sin = Math.sin(c.heading);
        const engaged = (c.flags & UF.ENGAGED) !== 0;
        const moving = (c.flags & UF.MOVING) !== 0;
        for (let i = 0; i < shown; i++) {
          // Tek model gösterilirken baskın tür; değilse sıradaki üyeler
          const k = shown === 1 ? kind : c.kinds[i];
          const phase = (c.ids[i] * 0.37) % 6.283;
          const lateral = shown > 1 ? (i % 2 === 0 ? 0.38 : -0.38) * modelScale : 0;
          const back = (Math.floor(i / 2) - (shown > 2 ? 0.5 : 0)) * 0.8 * modelScale;
          let wx = c.x - back * cos + lateral * sin;
          let wz = c.z + back * sin + lateral * cos;
          let yaw = c.heading;
          let roll = 0;
          let lift = 0;
          const s = k === 5 ? modelScale * 1.5 : k === 4 ? modelScale * 0.9 : modelScale;
          if (k === 4) {
            // Hava kanadı: hedef üzerinde yatışlı daire çizer
            const a = time * (engaged ? 1.5 : 0.8) + phase;
            const r = 0.9 * modelScale;
            wx += Math.cos(a) * r;
            wz += Math.sin(a) * r;
            yaw = Math.atan2(-Math.cos(a), -Math.sin(a));
            roll = -0.55;
          } else if (k === 5) {
            roll = Math.sin(time * 1.3 + phase) * 0.07; // dalgada yalpa
          } else if (engaged) {
            // Ateş: geri tepme
            const kick = Math.max(0, Math.sin(time * 7 + phase));
            const rec = -kick * kick * 0.14 * s;
            wx += rec * cos;
            wz -= rec * sin;
          } else if (moving) {
            lift = Math.abs(Math.sin(time * 9 + phase)) * 0.018 * s; // yürüyüş sarsıntısı
          }
          const gy = k === 5 ? 0.01 : this.heightAt(wx, wz);
          const y = k === 4 ? gy + 1.2 * modelScale + 0.1 : gy + lift;
          const seed = (phase / 6.283 + 0.13) % 1;
          if (moving && !engaged && k <= 3 && k !== 0) {
            // Araçların arkasında toz
            fxAt(wx - 0.5 * s * cos, gy + 0.03 * s, wz + 0.5 * s * sin, seed, 0.5, 1);
          } else if (moving && k === 5) {
            // Geminin dümen suyu
            fxAt(wx - 0.75 * s * cos, 0.015, wz + 0.75 * s * sin, seed, 0.6, 2);
            fxAt(wx - 1.15 * s * cos, 0.015, wz + 1.15 * s * sin, (seed + 0.5) % 1, 0.75, 2);
          }
          if (engaged && c.battle && k <= 3) {
            // Namlu alevi + hedefe uzanan mermi izleri (topçuda kavisli)
            let bx = c.battle[0];
            if (bx - wx > 180) bx -= 360;
            else if (wx - bx > 180) bx += 360;
            const bz = c.battle[1];
            const by = this.heightAt(bx, bz) + 0.05 * s;
            const my = gy + (k === 0 ? 0.22 : 0.3) * s;
            const mx = wx + 0.45 * s * cos;
            const mz = wz - 0.45 * s * sin;
            fxAt(mx, my, mz, seed, k === 3 || k === 2 ? 0.75 : 0.42, 3);
            const shots = k === 0 || k === 1 ? 5 : 2;
            const arc = k === 3 ? 1.1 * s : 0;
            for (let j = 0; j < shots && nTr < MAX_TRACERS; j++) {
              const u = (time * (k === 3 ? 0.9 : 2.4) + phase + j * 0.31) % 1;
              const u0 = Math.max(0, u - (k === 3 ? 0.14 : 0.3));
              // Hedef çevresine dağılım
              const jx = bx + Math.sin(phase * 3 + j * 2.1) * 0.25 * s;
              const jz = bz + Math.cos(phase * 5 + j * 1.3) * 0.25 * s;
              const at = (q: number, o: number) => {
                this.tPos[o] = mx + (jx - mx) * q;
                this.tPos[o + 1] = my + (by - my) * q + Math.sin(q * Math.PI) * arc;
                this.tPos[o + 2] = mz + (jz - mz) * q;
              };
              at(u0, nTr * 6);
              at(u, nTr * 6 + 3);
              const fade = Math.sin(u * Math.PI);
              this.tCol.set([0.5 * fade, 0.35 * fade, 0.12 * fade, 2.4 * fade, 1.9 * fade, 0.8 * fade], nTr * 6);
              nTr++;
            }
          }
          this.q.setFromAxisAngle(this.up, yaw);
          if (roll) this.q.multiply(this.rollQ.setFromAxisAngle(this.xAxis, roll));
          this.m.compose(this.v.set(wx, y, wz), this.q, this.sc.setScalar(s));
          this.models[k].setMatrixAt(counts[k], this.m);
          this.models[k].setColorAt(counts[k], this.tints[c.owner + 1] ?? this.tints[0]);
          counts[k]++;
          if (k !== 5) {
            this.q.setFromAxisAngle(this.up, yaw);
            this.m.compose(this.v.set(wx, gy + 0.008, wz), this.q, this.sc.set(s * 1.3, 1, s * 0.9));
            this.shadows.setMatrixAt(nShadows++, this.m);
          }
        }
      }

      if (c.dest && Math.abs(c.dest[0] - c.x) < 180) {
        linePts.push(c.x, ground + 0.06, c.z, c.dest[0], this.heightAt(c.dest[0], c.dest[1]) + 0.06, c.dest[1]);
      }
    }

    for (let k = 0; k < 6; k++) {
      const mesh = this.models[k];
      mesh.count = counts[k];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.shadows.count = nShadows;
    this.shadows.instanceMatrix.needsUpdate = true;
    this.counters.count = nCounters;
    this.counters.instanceMatrix.needsUpdate = true;
    this.aInfo.needsUpdate = this.aStats.needsUpdate = this.aColor.needsUpdate = true;
    this.battles.count = nBattles;
    this.battles.instanceMatrix.needsUpdate = true;
    this.arrows.count = nArrows;
    this.arrows.instanceMatrix.needsUpdate = true;
    this.aArrow.needsUpdate = true;
    this.fx.count = nFx;
    this.fx.instanceMatrix.needsUpdate = true;
    this.aFx.needsUpdate = true;
    this.tracers.geometry.setDrawRange(0, nTr * 2);
    this.tracers.geometry.attributes.position.needsUpdate = true;
    this.tracers.geometry.attributes.color.needsUpdate = true;
    this.lines.geometry.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
    this.lines.computeLineDistances();
  }

  /** Ekran noktasındaki kendi sayacının (kümenin) tüm birimleri. */
  pickAt(sx: number, sy: number): number[] | null {
    const cw = COUNTER_H * COUNTER_ASPECT * this.textScale;
    let best: Cluster | null = null;
    let bd = Infinity;
    for (const c of this.clusters) {
      if (!(c.flags & UF.OWN)) continue;
      const dx = Math.abs(c.sx - sx);
      const dy = Math.abs(c.sy - sy);
      if (dx <= cw * 0.55 && dy <= COUNTER_H * this.textScale * 0.9 && dx * dx + dy * dy < bd) {
        bd = dx * dx + dy * dy;
        best = c;
      }
    }
    return best ? best.ids : null;
  }

  pickRect(x0: number, y0: number, x1: number, y1: number): number[] {
    const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
    const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
    return this.clusters
      .filter((c) => c.flags & UF.OWN && c.sx >= ax && c.sx <= bx && c.sy >= ay && c.sy <= by)
      .flatMap((c) => c.ids);
  }

  dispose() {
    for (const m of this.models) m.geometry.dispose();
    this.counters.geometry.dispose();
    this.battles.geometry.dispose();
    this.counterMat.dispose();
    this.battleMat.dispose();
    this.arrowMat.dispose();
    this.fxMat.dispose();
    this.shadowMat.dispose();
    this.lines.geometry.dispose();
  }
}
