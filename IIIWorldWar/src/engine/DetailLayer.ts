// Yakın plan harita ayrıntıları: ormanlarda ağaçlar, şehirlerde bina kümeleri ve şehirleri
// bağlayan yollar. Yalnızca kamera yaklaşınca görünür; uzakta harita sade kalır.
//
// - Ağaçlar: arazi ızgarasındaki (data/terrain.bin) orman hücrelerine, kameranın çevresindeki
//   pencere içinde deterministik olarak serpilir; kamera kaydıkça pencere yeniden kurulur.
// - Binalar ve yollar: şehir verisinden (data/cities.json) bir kez kurulur. Yollar gerçek yol
//   verisi değildir — aynı ülkedeki yakın şehirleri bağlayan temsili hatlardır.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CITIES } from '../sim/cities';
import { loadTerrain } from '../sim/terrain';
import { NAV_H, NAV_W } from '../sim/types';

const FOREST = 6;
const WATER = 0;
const MAX_TREES = 26000;
const TREE_FAR = 26; // bu kamera uzaklığının ötesinde ağaç yok
const CITY_FAR = 42;
const ROAD_FAR = 60;

function hash(a: number, b: number) {
  let h = (a * 374761393 + b * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function colored(geo: THREE.BufferGeometry, color: [number, number, number]) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(color, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export class DetailLayer {
  readonly group = new THREE.Group();
  private readonly trees: THREE.InstancedMesh;
  private readonly buildings: THREE.InstancedMesh;
  private readonly roads: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private grid: Uint8Array | null = null;
  /** Orman yoğunluğu (public/textures/forest.webp, 0–255; satır 0 = kuzey) */
  private forest: { w: number; h: number; data: Uint8ClampedArray } | null = null;
  private key = '';
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly e = new THREE.Euler();
  private readonly c = new THREE.Color();

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    // Ağaç: iki katlı konik taç + gövde (taban y=0, boy 1)
    const tgeo = mergeGeometries([
      colored(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5).translate(0, 0.15, 0), [0.3, 0.22, 0.14]),
      colored(new THREE.ConeGeometry(0.3, 0.55, 6).translate(0, 0.5, 0), [1, 1, 1]),
      colored(new THREE.ConeGeometry(0.2, 0.45, 6).translate(0, 0.8, 0), [1.1, 1.1, 1.1]),
    ])!;
    const tmat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.trees = new THREE.InstancedMesh(tgeo, tmat, MAX_TREES);
    this.trees.count = 0;
    this.trees.frustumCulled = false;
    this.trees.visible = false;

    // Bina: taban y=0 birim küp + koyu çatı
    const bgeo = mergeGeometries([
      colored(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), [1, 1, 1]),
      colored(new THREE.BoxGeometry(1.04, 0.08, 1.04).translate(0, 1.02, 0), [0.45, 0.42, 0.4]),
    ])!;
    const bmat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const total = CITIES.reduce((a, c) => a + DetailLayer.blocks(c.pop, c.capital), 0);
    this.buildings = new THREE.InstancedMesh(bgeo, bmat, Math.max(total, 1));
    this.buildings.frustumCulled = false;
    this.buildings.visible = false;

    this.roads = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshBasicMaterial({ color: 0xcdbf9a, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.roads.frustumCulled = false;
    this.roads.renderOrder = 1;
    this.roads.visible = false;

    this.group.add(this.roads, this.trees, this.buildings);
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (!g) return;
      g.drawImage(img, 0, 0);
      const rgba = g.getImageData(0, 0, c.width, c.height).data;
      const data = new Uint8ClampedArray(c.width * c.height);
      for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4];
      this.forest = { w: c.width, h: c.height, data };
      this.key = '';
    };
    img.src = '/textures/forest.webp';
    void loadTerrain().then((g) => {
      this.grid = g;
      this.rebuild();
    });
  }

  private static blocks(pop: number, capital: boolean) {
    return Math.min(22, 5 + Math.round(Math.sqrt(pop / 1e6) * 5) + (capital ? 3 : 0));
  }

  private kind(lon: number, lat: number): number {
    if (!this.grid) return -1;
    const x = ((Math.floor(((lon + 180) / 360) * NAV_W) % NAV_W) + NAV_W) % NAV_W;
    const y = Math.min(NAV_H - 1, Math.max(0, Math.floor(((90 - lat) / 180) * NAV_H)));
    return this.grid[y * NAV_W + x] & 0x0f;
  }

  /** Noktadaki orman yoğunluğu (0–1). Yoğunluk dokusu yoksa arazi sınıfına düşer. */
  private density(lon: number, lat: number): number {
    const f = this.forest;
    if (!f) return this.kind(lon, lat) === FOREST ? 0.8 : 0;
    const x = Math.min(f.w - 1, Math.max(0, Math.floor(((lon + 180) / 360) * f.w)));
    const y = Math.min(f.h - 1, Math.max(0, Math.floor(((90 - lat) / 180) * f.h)));
    return f.data[y * f.w + x] / 255;
  }

  /** Şehir binaları ve yollar (arazi abartısı değişince yeniden kurulur). */
  rebuild() {
    if (!this.grid) return;
    this.key = '';
    // ---- binalar
    let n = 0;
    CITIES.forEach((city, ci) => {
      const count = DetailLayer.blocks(city.pop, city.capital);
      const spread = 0.07 + Math.sqrt(count) * 0.035;
      for (let k = 0; k < count; k++) {
        const r = Math.sqrt(hash(ci * 31 + k, 7)) * spread;
        const a = hash(ci * 31 + k, 11) * Math.PI * 2;
        const x = city.lon + Math.cos(a) * r;
        const z = -city.lat + Math.sin(a) * r * 0.85;
        // Merkeze yakın bloklar daha yüksek
        const tall = (0.035 + hash(ci * 31 + k, 13) * 0.07) * (1.6 - r / spread) * (city.capital ? 1.25 : 1);
        const w = 0.028 + hash(ci * 31 + k, 17) * 0.03;
        this.e.set(0, hash(ci, 3) * 1.5, 0);
        this.m.compose(this.v.set(x, this.heightAt(x, z), z), this.q.setFromEuler(this.e), this.s.set(w, tall, w * (0.7 + hash(k, ci) * 0.7)));
        this.buildings.setMatrixAt(n, this.m);
        const g = 0.62 + hash(ci * 31 + k, 19) * 0.3;
        this.buildings.setColorAt(n, this.c.setRGB(g, g * 0.97, g * 0.9));
        n++;
      }
    });
    this.buildings.count = n;
    this.buildings.instanceMatrix.needsUpdate = true;
    if (this.buildings.instanceColor) this.buildings.instanceColor.needsUpdate = true;

    // ---- yollar: her şehir, aynı ülkedeki en yakın iki şehre bağlanır
    const pos: number[] = [];
    const idx: number[] = [];
    const done = new Set<string>();
    CITIES.forEach((a, i) => {
      const near = CITIES.map((b, j) => ({ j, d: Math.hypot(b.lon - a.lon, b.lat - a.lat), same: b.iso3 === a.iso3 }))
        .filter((o) => o.j !== i && o.same && o.d < 9)
        .sort((x, y) => x.d - y.d)
        .slice(0, 2);
      for (const { j, d } of near) {
        const id = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (done.has(id)) continue;
        done.add(id);
        const b = CITIES[j];
        const steps = Math.max(2, Math.ceil(d / 0.2));
        // Hafif kıvrım: düz cetvel çizgisi gibi durmasın
        const bend = (hash(i, j) - 0.5) * d * 0.12;
        const pts: [number, number][] = [];
        let wet = false;
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const off = Math.sin(t * Math.PI) * bend;
          const lon = a.lon + (b.lon - a.lon) * t - ((b.lat - a.lat) / d) * off;
          const lat = a.lat + (b.lat - a.lat) * t + ((b.lon - a.lon) / d) * off;
          if (k > 0 && k < steps && this.kind(lon, lat) === WATER) wet = true;
          pts.push([lon, lat]);
        }
        if (wet) continue; // deniz aşan bağlantı çizilmez
        const base = pos.length / 3;
        const half = 0.014;
        pts.forEach(([lon, lat], k) => {
          const p0 = pts[Math.max(0, k - 1)];
          const p1 = pts[Math.min(steps, k + 1)];
          let dx = p1[0] - p0[0];
          let dz = -(p1[1] - p0[1]);
          const len = Math.hypot(dx, dz) || 1;
          dx /= len;
          dz /= len;
          const x = lon;
          const z = -lat;
          const y = this.heightAt(x, z) + 0.01;
          pos.push(x - dz * half, y, z + dx * half, x + dz * half, y, z - dx * half);
          if (k > 0) {
            const q = base + k * 2;
            idx.push(q - 2, q - 1, q, q - 1, q + 1, q);
          }
        });
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    this.roads.geometry.dispose();
    this.roads.geometry = geo;
  }

  /** Kameranın baktığı noktaya ve uzaklığına göre görünürlük + ağaç penceresi. */
  update(cx: number, cz: number, distance: number, enabled: boolean) {
    const ready = enabled && this.grid !== null;
    this.buildings.visible = ready && distance < CITY_FAR;
    this.roads.visible = ready && distance < ROAD_FAR;
    this.roads.material.opacity = 0.6 * (1 - THREE.MathUtils.smoothstep(distance, ROAD_FAR * 0.6, ROAD_FAR));
    this.trees.visible = ready && distance < TREE_FAR;
    if (!this.trees.visible || !this.grid) return;
    // Pencere: bakılan noktanın çevresi, kuzeye doğru biraz uzun (kamera kuzeye bakar)
    const halfW = Math.min(30, distance * 1.25 + 3);
    const north = Math.min(30, distance * 1.3 + 3);
    const south = Math.min(16, distance * 0.6 + 2);
    const gx = Math.round(cx / 2);
    const gz = Math.round(cz / 2);
    const key = `${gx}:${gz}:${Math.round(distance / 3)}`;
    if (key === this.key) return;
    this.key = key;
    // Aday noktalar ince bir ızgarada (adım uzaklıkla büyür); orman yoğunluğu kadarı ağaç olur
    const step = THREE.MathUtils.clamp(distance * 0.0085, 0.07, 0.26);
    const size = 0.1 + distance * 0.0075;
    const lonA = gx * 2 - halfW;
    const lonB = gx * 2 + halfW;
    const latA = Math.max(-85, -(gz * 2) - south); // dünya z = −enlem
    const latB = Math.min(85, -(gz * 2) + north);
    let n = 0;
    for (let iy = Math.floor(latA / step); iy <= Math.ceil(latB / step) && n < MAX_TREES; iy++) {
      for (let ix = Math.floor(lonA / step); ix <= Math.ceil(lonB / step) && n < MAX_TREES; ix++) {
        const wx = (ix + hash(ix, iy)) * step;
        const lat = (iy + hash(iy, ix + 91)) * step;
        const d = this.density(wx, lat);
        if (d < 0.24 || hash(ix * 5 + 3, iy * 7 + 1) > THREE.MathUtils.smoothstep(d, 0.24, 0.7)) continue;
        if (this.kind(wx, lat) === WATER) continue;
        const wz = -lat;
        const s = size * (0.7 + hash(ix + 17, iy * 5) * 0.7);
        this.e.set(0, hash(ix ^ iy, 5) * 6.28, 0);
        this.m.compose(this.v.set(wx, this.heightAt(wx, wz), wz), this.q.setFromEuler(this.e), this.s.set(s, s * (0.9 + hash(ix, iy + 3) * 0.5), s));
        this.trees.setMatrixAt(n, this.m);
        // Kuzeyde koyu iğne yapraklı, güneyde daha canlı yeşil
        const cold = THREE.MathUtils.smoothstep(Math.abs(lat), 42, 60);
        const t = hash(ix * 3, iy * 11);
        this.trees.setColorAt(n, this.c.setRGB(0.16 + 0.1 * t - 0.04 * cold, 0.3 + 0.12 * t - 0.05 * cold, 0.13 + 0.06 * t));
        n++;
      }
    }
    this.trees.count = n;
    this.trees.instanceMatrix.needsUpdate = true;
    if (this.trees.instanceColor) this.trees.instanceColor.needsUpdate = true;
  }

  dispose() {
    for (const m of [this.trees, this.buildings]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.roads.geometry.dispose();
    this.roads.material.dispose();
  }
}
