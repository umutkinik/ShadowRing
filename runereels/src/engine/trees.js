// Gerçekçi ağaçlar: dallanan gövde + alfa-kesmeli yaprak/iğne kartları + rüzgâr.
// Doku dosyası yok — yaprak kümesi ve çam dalı dokuları canvas üzerinde üretilir.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

function rngOf(seed) { let a = seed | 0; return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Yaprak kümesi: onlarca küçük yaprak, ortası dolu kenarı seyrek. */
function leafTexture() {
  return canvasTex(256, 256, (ctx, W, H) => {
    const r = rngOf(11);
    for (let i = 0; i < 230; i++) {
      const a = r() * 6.283, d = Math.pow(r(), 0.7) * 108, x = W / 2 + Math.cos(a) * d, y = H / 2 + Math.sin(a) * d;
      const len = 13 + r() * 13, wid = len * (0.36 + r() * 0.16), rot = r() * 6.283, l = 0.55 + r() * 0.45;
      ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
      const g = ctx.createLinearGradient(-len, 0, len, 0);
      g.addColorStop(0, `rgb(${70 * l | 0},${125 * l | 0},${38 * l | 0})`);
      g.addColorStop(1, `rgb(${120 * l | 0},${175 * l | 0},${55 * l | 0})`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.moveTo(-len, 0); ctx.quadraticCurveTo(0, -wid, len, 0); ctx.quadraticCurveTo(0, wid, -len, 0); ctx.fill();
      ctx.strokeStyle = `rgba(30,60,18,0.55)`; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-len, 0); ctx.lineTo(len, 0); ctx.stroke();
      ctx.restore();
    }
  });
}

/** Çam dalı: u=0 gövde tarafı, u=1 uç; iki yana iğne demetleri. */
function pineTexture() {
  return canvasTex(256, 128, (ctx, W, H) => {
    const r = rngOf(23);
    ctx.lineCap = 'round';
    // yan sürgünler + iğneler
    const twig = (x0, y0, x1, y1, n, nl) => {
      ctx.strokeStyle = 'rgb(62,44,28)'; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
      for (let i = 0; i < n; i++) {
        const t = i / n, px = x0 + dx * t, py = y0 + dy * t, l = 0.5 + r() * 0.5, len = nl * (1 - t * 0.5) * (0.7 + r() * 0.5);
        for (const s of [-1, 1]) {
          const ang = (0.75 + r() * 0.5) * s, nx = ux * Math.cos(ang) - uy * Math.sin(ang), ny = ux * Math.sin(ang) + uy * Math.cos(ang);
          ctx.strokeStyle = `rgb(${34 * l | 0},${92 * l | 0},${46 * l | 0})`; ctx.lineWidth = 1.3 + r();
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + nx * len, py + ny * len); ctx.stroke();
        }
      }
    };
    twig(0, H / 2, W - 8, H / 2, 70, 15);
    for (let i = 0; i < 9; i++) {
      const x = 14 + i * 24, side = i % 2 ? 1 : -1, len = (56 - i * 4.2);
      twig(x, H / 2, x + len * 0.75, H / 2 + side * len * 0.7, 26, 11);
    }
  });
}

// ---------- geometri yardımcıları ----------
class Cards {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; }
  /** c: merkez, u/v: yarı eksen vektörleri, n: gölgelendirme normali, k: [alt, üst] parlaklık */
  add(c, u, v, n, k0, k1, tint) {
    const b = this.pos.length / 3, q = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [a, d] of q) {
      this.pos.push(c.x + u.x * a + v.x * d, c.y + u.y * a + v.y * d, c.z + u.z * a + v.z * d);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(a * 0.5 + 0.5, d * 0.5 + 0.5);
      const k = a < 0 ? k0 : k1;
      this.col.push(k * tint[0], k * tint[1], k * tint[2]);
    }
    // çift yönlü görünürlük: ters sarımlı ikinci üçgen çifti (normal sabit kalır → arka yüz kararmaz)
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3, b, b + 2, b + 1, b, b + 3, b + 2);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

function barkPart(geo, base, r) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const s = 0.65 + 0.6 * r() * (0.6 + 0.4 * Math.sin(p.getY(i) * 23 + p.getX(i) * 40));
    c[i * 3] = base[0] * s; c[i * 3 + 1] = base[1] * s; c[i * 3 + 2] = base[2] * s;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
}
/** a→b arasında incelen dal. */
function limb(a, b, r0, r1, seg = 6) {
  const d = new THREE.Vector3().subVectors(b, a), len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  g.translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

function buildLeafTree() {
  const r = rngOf(101), V = (x, y, z) => new THREE.Vector3(x, y, z);
  const bark = [0.2, 0.15, 0.11], wood = [];
  wood.push(barkPart(limb(V(0, 0, 0), V(0.06, 1.5, 0.03), 0.2, 0.13, 8), bark, r));
  wood.push(barkPart(limb(V(0.06, 1.5, 0.03), V(-0.05, 2.6, -0.04), 0.13, 0.07, 7), bark, r));
  const crowns = [[0, 2.75, 0, 1.05], [0.85, 2.25, 0.25, 0.8], [-0.8, 2.3, -0.3, 0.82], [0.15, 2.15, 0.9, 0.74], [-0.2, 2.2, -0.9, 0.76], [0.25, 3.4, 0.1, 0.72], [-0.55, 3.0, 0.5, 0.6]];
  for (let i = 1; i < 5; i++) { const c = crowns[i]; wood.push(barkPart(limb(V(0.04, 1.2 + i * 0.12, 0.02), V(c[0] * 0.85, c[1] - 0.15, c[2] * 0.85), 0.085, 0.03, 5), bark, r)); }
  const cards = new Cards(), ctr = V(0, 2.4, 0);
  const u = V(), v = V(), n = V(), up = V(0, 1, 0), dir = V(), c = V();
  for (const [cx, cy, cz, cr] of crowns) {
    const N = Math.round(34 * cr * cr / 0.7);
    for (let i = 0; i < N; i++) {
      const th = r() * 6.283, ph = Math.acos(1 - r() * 1.75); // alt yarı daha seyrek
      dir.set(Math.sin(ph) * Math.cos(th), Math.cos(ph), Math.sin(ph) * Math.sin(th));
      const rad = cr * (0.45 + 0.6 * Math.pow(r(), 0.6));
      c.set(cx + dir.x * rad, cy + dir.y * rad * 0.85, cz + dir.z * rad);
      // kart düzlemi dışa bakar, rastgele eğim ve dönüşle
      n.copy(dir).add(V((r() - 0.5) * 0.9, (r() - 0.5) * 0.9, (r() - 0.5) * 0.9)).normalize();
      u.crossVectors(n, up); if (u.lengthSq() < 0.01) u.set(1, 0, 0); u.normalize();
      v.crossVectors(u, n).normalize();
      const rot = r() * 6.283, sz = cr * (0.42 + r() * 0.22), cu = Math.cos(rot), su = Math.sin(rot);
      const uu = V().copy(u).multiplyScalar(cu).addScaledVector(v, su).multiplyScalar(sz);
      const vv = V().copy(v).multiplyScalar(cu).addScaledVector(u, -su).multiplyScalar(sz);
      // gölgelendirme normali: taç merkezinden dışa → yumuşak, hacimli ışık
      const sn = V().subVectors(c, ctr).normalize().lerp(up, 0.25).normalize();
      // iç ve alt yapraklar koyu (öz-gölge), tepe ve dış yapraklar aydınlık
      const depth = rad / (cr * 1.05), hgt = THREE.MathUtils.smoothstep(c.y, 1.5, 3.9);
      const k = (0.32 + 0.5 * depth) * (0.55 + 0.6 * hgt) * (0.85 + r() * 0.3);
      const hue = r();
      cards.add(c, uu, vv, sn, k, k * 1.1, [0.92 + hue * 0.22, 1.0, 0.8 + hue * 0.25]);
    }
  }
  return { wood: mergeGeometries(wood), foliage: cards.build() };
}

function buildPine() {
  const r = rngOf(202), V = (x, y, z) => new THREE.Vector3(x, y, z);
  const H = 4.4, wood = [barkPart(limb(V(0, 0, 0), V(0, H, 0), 0.16, 0.02, 8), [0.17, 0.12, 0.085], r)];
  const cards = new Cards(), up = V(0, 1, 0);
  const tiers = 15;
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1), y = 0.95 + k * (H - 1.1), len = (1.25 - k * 1.05) * (0.9 + r() * 0.2), nb = Math.max(4, Math.round(8 - k * 3));
    const off = r() * 6.283;
    for (let b = 0; b < nb; b++) {
      const a = off + b / nb * 6.283 + (r() - 0.5) * 0.4, droop = 0.22 + 0.3 * (1 - k) + (r() - 0.5) * 0.12;
      const out = V(Math.cos(a), -droop, Math.sin(a)).normalize(), l = len * (0.8 + r() * 0.35);
      const c = V(0, y, 0).addScaledVector(out, l * 0.5 + 0.03);
      const side = V().crossVectors(out, up).normalize(), nUp = V().crossVectors(side, out).normalize();
      const sn = V(Math.cos(a) * 0.55, 0.85, Math.sin(a) * 0.55).normalize();
      const sh = (0.5 + 0.55 * k) * (0.85 + r() * 0.3), w = l * 0.42;
      const tint = [0.95 + r() * 0.15, 1, 0.95 + r() * 0.2];
      cards.add(c, V().copy(out).multiplyScalar(l * 0.5), V().copy(side).multiplyScalar(w), sn, sh * 0.5, sh, tint);            // yatay yelpaze
      cards.add(c, V().copy(out).multiplyScalar(l * 0.5), V().copy(nUp).multiplyScalar(w * 0.55), sn, sh * 0.45, sh * 0.9, tint); // dikey kesit (yandan dolgun)
    }
  }
  for (let i = 0; i < 3; i++) { // tepe sürgünü
    const a = i * 2.1, s = V(Math.cos(a), 0, Math.sin(a));
    cards.add(V(0, H + 0.12, 0), V(0, 0.45, 0), s.multiplyScalar(0.2), V(s.x * 0.5, 0.8, s.z * 0.5).normalize(), 0.7, 1.05, [1, 1, 1]);
  }
  return { wood: mergeGeometries(wood), foliage: cards.build() };
}

/** Rüzgâr: gövde yükseklikle karesel eğilir, yapraklar ayrıca titreşir. */
function addWind(mat, uTime, flutter) {
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 wip = vec3(instanceMatrix[3]);
        #else
          vec3 wip = vec3(0.0);
        #endif
        float wph = wip.x * 0.23 + wip.z * 0.17;
        // yavaş esinti dalgası araziyi boydan boya geçer + ağaca özgü salınım
        float gust = 0.55 + 0.45 * sin(uTime * 0.45 + wip.x * 0.09 + wip.z * 0.06);
        float sway = (sin(uTime * 1.25 + wph) + 0.45 * sin(uTime * 2.7 + wph * 1.9)) * gust;
        float wh = max(position.y, 0.0);
        transformed.x += sway * 0.0105 * wh * wh;
        transformed.z += sway * 0.0065 * wh * wh + cos(uTime * 0.9 + wph) * 0.003 * wh * wh;
        float fl = ${flutter.toFixed(3)};
        if (fl > 0.0) {
          float fph = position.x * 6.1 + position.y * 4.3 + position.z * 5.7 + wph;
          transformed += normal * (sin(uTime * 4.6 + fph) * 0.6 + sin(uTime * 7.9 + fph * 1.7) * 0.4) * fl * gust;
          transformed.y += sin(uTime * 3.1 + fph * 0.8) * fl * 0.6 * gust;
        }`);
  };
  mat.customProgramCacheKey = () => 'wind' + flutter + (mat.isMeshDepthMaterial ? 'd' : 's');
  return mat;
}

export function createTreeKit(uTime, deadGeo) {
  const leafTex = leafTexture(), pineTex = pineTexture();
  const leaf = buildLeafTree(), pine = buildPine();
  const foliage = (map, flutter) => {
    const mat = addWind(new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, vertexColors: true, roughness: 0.78, metalness: 0 }), uTime, flutter);
    const depth = addWind(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42 }), uTime, flutter);
    return { mat, depth };
  };
  const bark = addWind(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), uTime, 0);
  const barkDepth = addWind(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), uTime, 0);
  const lf = foliage(leafTex, 0.028), pf = foliage(pineTex, 0.014);
  return {
    leaf: [{ geo: leaf.wood, mat: bark, depth: barkDepth, tint: false }, { geo: leaf.foliage, mat: lf.mat, depth: lf.depth, tint: true }],
    pine: [{ geo: pine.wood, mat: bark, depth: barkDepth, tint: false }, { geo: pine.foliage, mat: pf.mat, depth: pf.depth, tint: true }],
    dead: [{ geo: deadGeo, mat: bark, depth: barkDepth, tint: true }],
  };
}
