// Cephe görünümü sahnesi: süren bir kara muharebesinin yakın plan canlandırması.
// Kendi WebGL bağlamında çalışır (strateji haritasının motorundan bağımsız). Askerlerin ve
// araçların sayısı simülasyondaki birliklerin gücünden gelir; güç düştükçe sahadakiler de düşer.
// Buradaki ateş görseldir — muharebenin sonucunu simülasyon belirler, oyuncu onu taktik ve
// ateş desteği emirleriyle etkiler.

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { UnitModel } from '../engine/unitModels';
import type { BattleUnit } from './battle';

export type Theme = 'grass' | 'snow' | 'dry' | 'forest' | 'rock';

export interface FrontOptions {
  theme: Theme;
  urban: boolean;
  /** Birim türü → model (zırhlı, mekanize, topçu, hava) */
  models: Map<number, UnitModel>;
  ownColor: [number, number, number];
  enemyColor: [number, number, number];
  seed: number;
  /** Patlama sesi için (sahne kendisi ses çalmaz) */
  onBoom: (big: boolean) => void;
}

export interface FrontState {
  ours: BattleUnit[];
  theirs: BattleUnit[];
  /** Destekteki kendi topçularımız (muharebe hücresinin dışında) */
  artillery: BattleUnit[];
  role: 'attack' | 'defend';
  /** Çatışma sürüyor mu (yoksa taraflar siperde bekler, ateş seyrektir) */
  hot: boolean;
}

const W = 160; // saha genişliği (x)
const D = 120; // derinlik (z); oyuncu +z tarafında, kameraya yakın
const TRENCH_Z = 17;
/** Figürler sahaya göre abartılı ölçeklidir (strateji oyunlarındaki gibi okunaklı olsun diye) */
const MAN = 2.1;
const MAX_SOLDIERS = 170;
const MAX_VEHICLES = 12;
const MAX_PARTICLES = 1400;
const MAX_TRACERS = 260;
const MAX_CRATERS = 90;
const HALF = 1.9; // siper yarı genişliği
const KIND = { infantry: 0, mechanized: 1, armor: 2, artillery: 3, air: 4 } as const;

/** Deterministik rastgele (sahne yerleşimi her açılışta aynı muharebe için aynı olsun). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const THEMES: Record<Theme, { base: string; alt: string; mud: string; sky: number; fog: number; light: number }> = {
  grass: { base: '#5d6b3c', alt: '#6f7a45', mud: '#3f3524', sky: 0x9fb4c4, fog: 0x8fa2ad, light: 1.0 },
  snow: { base: '#dfe5ea', alt: '#c9d2da', mud: '#4a4034', sky: 0xc9d4dc, fog: 0xcfd8de, light: 1.12 },
  dry: { base: '#a08a5c', alt: '#b29b6b', mud: '#5a4830', sky: 0xc8bfa6, fog: 0xbfb49a, light: 1.08 },
  forest: { base: '#4a5a33', alt: '#56653a', mud: '#372f20', sky: 0x94a8b4, fog: 0x7f9096, light: 0.92 },
  rock: { base: '#7c776c', alt: '#8d877b', mud: '#463f35', sky: 0xaab6c0, fog: 0x9aa6ae, light: 1.0 },
};

/** Siper hattı: yan (+1 oyuncu, −1 düşman) ve x için z. */
function trenchZ(side: number, x: number) {
  return side * TRENCH_Z + 2.6 * Math.sin(x * 0.07 + side) + 1.4 * Math.sin(x * 0.19 + 2 * side);
}

function groundTexture(theme: Theme, urban: boolean, rand: () => number): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const th = THEMES[theme];
  g.fillStyle = th.base;
  g.fillRect(0, 0, S, S);
  // Düzensiz lekeler
  for (let i = 0; i < 900; i++) {
    const r = 6 + rand() * 46;
    g.globalAlpha = 0.05 + rand() * 0.1;
    g.fillStyle = rand() < 0.5 ? th.alt : rand() < 0.5 ? th.mud : th.base;
    g.beginPath();
    g.ellipse(rand() * S, rand() * S, r, r * (0.5 + rand() * 0.6), rand() * 3, 0, 7);
    g.fill();
  }
  // Tarla izleri / rüzgâr çizgileri
  g.globalAlpha = theme === 'snow' ? 0.1 : 0.07;
  g.strokeStyle = th.mud;
  g.lineWidth = 1.5;
  for (let y = 0; y < S; y += 9) {
    g.beginPath();
    g.moveTo(0, y + Math.sin(y) * 3);
    g.lineTo(S, y + Math.cos(y * 0.7) * 3);
    g.stroke();
  }
  const toPx = (x: number, z: number): [number, number] => [((x + W / 2) / W) * S, ((z + D / 2) / D) * S];
  // Siper çevresi: çiğnenmiş çamur
  for (const side of [1, -1]) {
    for (let pass = 0; pass < 2; pass++) {
      g.globalAlpha = pass ? 0.75 : 0.35;
      g.strokeStyle = th.mud;
      g.lineWidth = pass ? 26 : 62;
      g.lineCap = 'round';
      g.beginPath();
      for (let x = -W / 2; x <= W / 2; x += 2) {
        const [px, py] = toPx(x, trenchZ(side, x));
        if (x === -W / 2) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
    }
  }
  // Araç izleri
  g.globalAlpha = 0.28;
  g.strokeStyle = th.mud;
  g.lineWidth = 3;
  for (let i = 0; i < 7; i++) {
    const x0 = rand() * S;
    for (const off of [0, 9]) {
      g.beginPath();
      g.moveTo(x0 + off, S);
      g.bezierCurveTo(x0 + off + 60 * (rand() - 0.5), S * 0.7, x0 + off + 90 * (rand() - 0.5), S * 0.4, x0 + off + 120 * (rand() - 0.5), 0);
      g.stroke();
    }
  }
  if (urban) {
    // Yol
    g.globalAlpha = 0.8;
    g.strokeStyle = '#4b4b48';
    g.lineWidth = 22;
    g.beginPath();
    g.moveTo(S * 0.62, 0);
    g.lineTo(S * 0.56, S);
    g.stroke();
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function softDot(inner: string, outer: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 1, 32, 32, 31);
  grad.addColorStop(0, inner);
  grad.addColorStop(1, outer);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

type RGB = [number, number, number];

function paint(geo: THREE.BufferGeometry, color: RGB): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set(color, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

interface SoldierParts {
  /** Gövde + baş + miğfer + sırt çantası; eksen kalçada (y=0), yüz +z */
  body: THREE.BufferGeometry;
  /** Kol: eksen omuzda, aşağı uzanır */
  arm: THREE.BufferGeometry;
  /** Bacak: eksen kalçada, aşağı uzanır (postal dahil) */
  leg: THREE.BufferGeometry;
  /** Tüfek: eksen kabzada, +z yönünde uzanır */
  rifle: THREE.BufferGeometry;
}

// Eklem konumları (kök = ayak tabanı, birimler metreye yakın)
const HIP_Y = 0.92;
const SHOULDER_Y = 0.5; // kalçadan yukarı
const SHOULDER_X = 0.25;
const HIP_X = 0.11;

/** Eklemli piyade parçaları. Kumaş ve miğfer rengi tarafa göre köşe renklerine işlenir. */
function soldierParts(cloth: RGB, helmet: RGB): SoldierParts {
  const dark = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
  const skin: RGB = [0.78, 0.6, 0.47];
  const body = mergeGeometries([
    // Gövde: belde dar, omuzda geniş
    paint(new THREE.CylinderGeometry(0.2, 0.16, 0.56, 8).scale(1.25, 1, 0.8).translate(0, 0.28, 0), cloth),
    // Yelek / teçhizat
    paint(new THREE.BoxGeometry(0.36, 0.3, 0.3).translate(0, 0.3, 0.02), dark(cloth, 0.72)),
    paint(new THREE.BoxGeometry(0.42, 0.07, 0.3).translate(0, 0.03, 0), dark(cloth, 0.5)),
    // Sırt çantası
    paint(new THREE.BoxGeometry(0.3, 0.34, 0.16).translate(0, 0.32, -0.2), dark(cloth, 0.8)),
    // Boyun, baş, miğfer
    paint(new THREE.CylinderGeometry(0.06, 0.07, 0.08, 6).translate(0, 0.6, 0), skin),
    paint(new THREE.SphereGeometry(0.115, 10, 8).scale(1, 1.12, 1).translate(0, 0.74, 0.01), skin),
    paint(new THREE.SphereGeometry(0.15, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.56).translate(0, 0.76, 0), helmet),
  ])!;
  const arm = mergeGeometries([
    paint(new THREE.CapsuleGeometry(0.058, 0.24, 3, 6).translate(0, -0.16, 0), cloth),
    paint(new THREE.CapsuleGeometry(0.05, 0.22, 3, 6).translate(0, -0.44, 0), cloth),
    paint(new THREE.SphereGeometry(0.052, 6, 5).translate(0, -0.6, 0), skin),
  ])!;
  const leg = mergeGeometries([
    paint(new THREE.CapsuleGeometry(0.085, 0.3, 3, 6).translate(0, -0.22, 0), dark(cloth, 0.9)),
    paint(new THREE.CapsuleGeometry(0.068, 0.3, 3, 6).translate(0, -0.62, 0), dark(cloth, 0.9)),
    // Postal
    paint(new THREE.BoxGeometry(0.12, 0.13, 0.26).translate(0, -0.86, 0.05), [0.1, 0.09, 0.08]),
  ])!;
  const rifle = mergeGeometries([
    paint(new THREE.BoxGeometry(0.045, 0.07, 0.5).translate(0, 0, 0.12), [0.13, 0.12, 0.11]),
    paint(new THREE.CylinderGeometry(0.014, 0.014, 0.4, 5).rotateX(Math.PI / 2).translate(0, 0.012, 0.56), [0.08, 0.08, 0.08]),
    paint(new THREE.BoxGeometry(0.04, 0.1, 0.22).translate(0, -0.03, -0.2), [0.24, 0.17, 0.1]),
    paint(new THREE.BoxGeometry(0.035, 0.14, 0.05).translate(0, -0.1, 0.12), [0.1, 0.1, 0.1]),
  ])!;
  for (const g of [body, arm, leg, rifle]) g.computeVertexNormals();
  return { body, arm, leg, rifle };
}

interface SoldierRig {
  body: THREE.InstancedMesh;
  arms: THREE.InstancedMesh;
  legs: THREE.InstancedMesh;
  rifles: THREE.InstancedMesh;
  n: number;
}

function treeGeometry(snow: boolean): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, y: number, color: [number, number, number]) => {
    geo.translate(0, y, 0);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set(color, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(geo.toNonIndexed());
  };
  const leaf: [number, number, number] = snow ? [0.62, 0.7, 0.68] : [0.2, 0.33, 0.17];
  add(new THREE.CylinderGeometry(0.22, 0.3, 2.2, 6), 1.1, [0.28, 0.2, 0.13]);
  add(new THREE.ConeGeometry(1.9, 3.4, 7), 3.4, leaf);
  add(new THREE.ConeGeometry(1.4, 2.8, 7), 5.2, leaf);
  add(new THREE.ConeGeometry(0.9, 2.2, 7), 6.8, snow ? [0.85, 0.9, 0.9] : leaf);
  return mergeGeometries(parts)!;
}

interface Soldier {
  side: number;
  alive: boolean;
  /** Siperdeki yeri ve ileri mevzi */
  hx: number;
  hz: number;
  fx: number;
  fz: number;
  x: number;
  z: number;
  bold: number;
  cooldown: number;
  up: number; // siperden doğrulma (0..1)
  fall: number; // devrilme (0..1)
  phase: number;
  yaw: number;
}
interface Vehicle {
  side: number;
  kind: number;
  alive: boolean;
  hx: number;
  hz: number;
  fx: number;
  fz: number;
  x: number;
  z: number;
  cooldown: number;
  recoil: number;
  bold: number;
  smoke: number;
  yaw: number;
}
interface Particle {
  life: number;
  age: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  grow: number;
  r: number;
  g: number;
  b: number;
  a: number;
  gravity: number;
  glow: number;
}
interface Tracer {
  age: number;
  life: number;
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  warm: number;
}
interface Pending {
  at: number;
  x: number;
  z: number;
  size: number;
}

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute vec4 aColor;
  attribute float aGlow;
  varying vec4 vColor;
  varying float vGlow;
  uniform float uScale;
  void main() {
    vColor = aColor;
    vGlow = aGlow;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
    gl_Position = projectionMatrix * mv;
  }
`;
const PARTICLE_FRAG = /* glsl */ `
  varying vec4 vColor;
  varying float vGlow;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = (1.0 - smoothstep(mix(0.35, 0.0, vGlow), 1.0, r)) * vColor.a;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor.rgb * (1.0 + vGlow * 1.6), a);
    #include <colorspace_fragment>
  }
`;

export class FrontScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 0.5, 600);
  private readonly rand: () => number;
  private readonly soldiers: Soldier[] = [];
  private readonly vehicles: Vehicle[] = [];
  private readonly rigs = new Map<number, SoldierRig>();
  private readonly root = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly vehicleMesh = new Map<number, THREE.InstancedMesh>();
  private readonly planeMesh: THREE.InstancedMesh | null = null;
  private readonly particles: Particle[] = [];
  private readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pPos = new Float32Array(MAX_PARTICLES * 3);
  private readonly pCol = new Float32Array(MAX_PARTICLES * 4);
  private readonly pSize = new Float32Array(MAX_PARTICLES);
  private readonly pGlow = new Float32Array(MAX_PARTICLES);
  private readonly tracers: Tracer[] = [];
  private readonly tracerLines: THREE.LineSegments;
  private readonly tPos = new Float32Array(MAX_TRACERS * 6);
  private readonly tCol = new Float32Array(MAX_TRACERS * 6);
  private readonly craters: THREE.InstancedMesh;
  private craterCount = 0;
  private readonly pending: Pending[] = [];
  private readonly strike: { t: number; active: boolean; dir: number } = { t: 0, active: false, dir: 1 };
  private state: FrontState | null = null;
  private running = true;
  private raf = 0;
  private last = 0;
  private time = 0;
  private shake = 0;
  private readonly target = new THREE.Vector3(0, 0, 5);
  private distance = 96;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly v = new THREE.Vector3();
  private readonly sc = new THREE.Vector3();
  private readonly col = new THREE.Color();
  private readonly ownTint = new THREE.Color();
  private readonly enemyTint = new THREE.Color();
  private readonly disposables: { dispose: () => void }[] = [];
  private drag: { x: number; y: number } | null = null;
  private readonly snow: THREE.Points | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly opts: FrontOptions,
  ) {
    this.rand = rng(opts.seed);
    const th = THEMES[opts.theme];
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color(th.fog);
    this.scene.fog = new THREE.Fog(th.fog, 150, 330);

    // Işık: alçak güneş → uzun gölgeler
    this.scene.add(new THREE.HemisphereLight(th.sky, 0x4a4234, 1.05 * th.light));
    const sun = new THREE.DirectionalLight(0xfff0d8, 2.2 * th.light);
    sun.position.set(-70, 62, 38);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -W / 2 - 8;
    sc.right = W / 2 + 8;
    sc.top = D / 2 + 8;
    sc.bottom = -D / 2 - 8;
    sc.near = 10;
    sc.far = 260;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);

    // Kumaş tonları: askeri yeşil / gri, ülke renginden hafif pay alır
    this.ownTint.setRGB(0.26, 0.3, 0.17).lerp(new THREE.Color(...opts.ownColor), 0.14);
    this.enemyTint.setRGB(0.33, 0.26, 0.19).lerp(new THREE.Color(...opts.enemyColor), 0.14);

    this.buildGround();
    this.buildTrenches();
    this.buildProps();

    // Eklemli askerler: taraf başına gövde / kol / bacak / tüfek örnekli ağları
    const smat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    this.disposables.push(smat);
    const rgb = (c: THREE.Color): RGB => [c.r, c.g, c.b];
    for (const side of [1, -1]) {
      const tint = side === 1 ? this.ownTint : this.enemyTint;
      const helmet = tint.clone().multiplyScalar(0.62);
      const parts = soldierParts(rgb(tint), rgb(helmet));
      const make = (geo: THREE.BufferGeometry, count: number) => {
        const mesh = new THREE.InstancedMesh(geo, smat, count);
        mesh.castShadow = true;
        mesh.frustumCulled = false;
        mesh.count = 0;
        this.scene.add(mesh);
        this.disposables.push(geo);
        return mesh;
      };
      const cap = MAX_SOLDIERS + 70; // yerdeki ölüler dahil
      this.rigs.set(side, {
        body: make(parts.body, cap),
        arms: make(parts.arm, cap * 2),
        legs: make(parts.leg, cap * 2),
        rifles: make(parts.rifle, cap),
        n: 0,
      });
    }

    for (const kind of [KIND.mechanized, KIND.armor, KIND.artillery]) {
      const model = opts.models.get(kind);
      const geo = model?.geometry ?? new THREE.BoxGeometry(0.95, 0.35, 0.5).translate(0, 0.175, 0);
      const mat = model?.material ?? new THREE.MeshStandardMaterial({ color: 0x5a6048, roughness: 0.7 });
      const mesh = new THREE.InstancedMesh(geo, mat, MAX_VEHICLES * 2);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      this.scene.add(mesh);
      this.vehicleMesh.set(kind, mesh);
      if (!model) this.disposables.push(geo, mat as THREE.Material);
    }
    const air = opts.models.get(KIND.air);
    if (air) {
      this.planeMesh = new THREE.InstancedMesh(air.geometry, air.material, 3);
      this.planeMesh.castShadow = true;
      this.planeMesh.frustumCulled = false;
      this.planeMesh.count = 0;
      this.scene.add(this.planeMesh);
    }

    // Parçacıklar (duman, ateş, toprak, namlu alevi)
    const pgeo = new THREE.BufferGeometry();
    pgeo.setAttribute('position', new THREE.BufferAttribute(this.pPos, 3));
    pgeo.setAttribute('aColor', new THREE.BufferAttribute(this.pCol, 4));
    pgeo.setAttribute('aSize', new THREE.BufferAttribute(this.pSize, 1));
    pgeo.setAttribute('aGlow', new THREE.BufferAttribute(this.pGlow, 1));
    const pmat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      uniforms: { uScale: { value: 600 } },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(pgeo, pmat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    this.scene.add(this.points);
    this.disposables.push(pgeo, pmat);

    // Mermi izleri
    const tgeo = new THREE.BufferGeometry();
    tgeo.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3));
    tgeo.setAttribute('color', new THREE.BufferAttribute(this.tCol, 3));
    const tmat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.tracerLines = new THREE.LineSegments(tgeo, tmat);
    this.tracerLines.frustumCulled = false;
    this.tracerLines.renderOrder = 11;
    this.scene.add(this.tracerLines);
    this.disposables.push(tgeo, tmat);

    // Krater izleri
    const ctex = softDot('rgba(18,14,10,0.92)', 'rgba(40,30,20,0)');
    const cgeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const cmat = new THREE.MeshBasicMaterial({ map: ctex, transparent: true, depthWrite: false });
    this.craters = new THREE.InstancedMesh(cgeo, cmat, MAX_CRATERS);
    this.craters.count = 0;
    this.craters.frustumCulled = false;
    this.craters.renderOrder = 2;
    this.scene.add(this.craters);
    this.disposables.push(ctex, cgeo, cmat);
    // Savaş çoktan başlamış: saha kraterlerle açılır
    for (let i = 0; i < 26; i++) this.crater((this.rand() - 0.5) * W * 0.9, (this.rand() - 0.5) * 56, 2.5 + this.rand() * 4);

    if (opts.theme === 'snow') {
      const n = 700;
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) pos.set([(this.rand() - 0.5) * W * 1.3, this.rand() * 60, (this.rand() - 0.5) * D * 1.3], i * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.5, transparent: true, opacity: 0.85, depthWrite: false });
      this.snow = new THREE.Points(g, mat);
      this.snow.frustumCulled = false;
      this.scene.add(this.snow);
      this.disposables.push(g, mat);
    }

    this.bindInput();
    this.resize();
    this.raf = requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ kurulum

  private buildGround() {
    const tex = groundTexture(this.opts.theme, this.opts.urban, this.rand);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.96 });
    const field = new THREE.Mesh(new THREE.PlaneGeometry(W, D).rotateX(-Math.PI / 2), mat);
    field.receiveShadow = true;
    this.scene.add(field);
    // Sahanın ötesi: sisin içinde kaybolan düz zemin
    const far = new THREE.Mesh(
      new THREE.PlaneGeometry(1200, 1200).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: THEMES[this.opts.theme].base, roughness: 1 }),
    );
    far.position.y = -0.05;
    far.receiveShadow = true;
    this.scene.add(far);
    this.disposables.push(tex, mat, field.geometry, far.geometry, far.material);
  }

  private buildTrenches() {
    const th = THEMES[this.opts.theme];
    const floorMat = new THREE.MeshBasicMaterial({ color: 0x15110c });
    const bermMat = new THREE.MeshStandardMaterial({ color: th.mud, roughness: 1, flatShading: true });
    const plankMat = new THREE.MeshStandardMaterial({ color: 0x4d3d2a, roughness: 0.9 });
    const plankGeo = new THREE.BoxGeometry(0.16, 1.0, 0.16);
    const planks = new THREE.InstancedMesh(plankGeo, plankMat, 400);
    let pi = 0;
    for (const side of [1, -1]) {
      const floor: number[] = [];
      const berm: number[] = [];
      const front = -side; // düşmana bakan yön
      for (let x = -W / 2; x < W / 2; x += 2) {
        const z0 = trenchZ(side, x);
        const z1 = trenchZ(side, x + 2);
        const quad = (out: number[], a: number[], b: number[], c: number[], d: number[]) => out.push(...a, ...b, ...c, ...a, ...c, ...d);
        quad(floor, [x, 0.03, z0 - HALF], [x, 0.03, z0 + HALF], [x + 2, 0.03, z1 + HALF], [x + 2, 0.03, z1 - HALF]);
        // Ön siper yığını (yüksek) ve arka yığın (alçak)
        for (const [dir, h, w] of [
          [front, 1.5 + 0.35 * Math.sin(x * 1.7), 3.4],
          [-front, 0.7, 2.0],
        ] as const) {
          const foot = (zz: number) => zz + dir * HALF;
          const peak = (zz: number) => zz + dir * (HALF + w * 0.4);
          const out = (zz: number) => zz + dir * (HALF + w);
          const A = [x, 0, foot(z0)];
          const B = [x, h, peak(z0)];
          const C = [x, 0, out(z0)];
          const A2 = [x + 2, 0, foot(z1)];
          const B2 = [x + 2, h, peak(z1)];
          const C2 = [x + 2, 0, out(z1)];
          if (dir > 0) {
            quad(berm, A, B, B2, A2);
            quad(berm, B, C, C2, B2);
          } else {
            quad(berm, A2, B2, B, A);
            quad(berm, B2, C2, C, B);
          }
        }
        if (pi < 398 && x % 4 === 0) {
          for (const dz of [-HALF + 0.05, HALF - 0.05]) {
            this.m.makeTranslation(x, 0.25, z0 + dz);
            planks.setMatrixAt(pi++, this.m);
          }
        }
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(floor, 3));
      const f = new THREE.Mesh(fg, floorMat);
      f.renderOrder = 1;
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(berm, 3));
      bg.computeVertexNormals();
      const b = new THREE.Mesh(bg, bermMat);
      b.castShadow = b.receiveShadow = true;
      this.scene.add(f, b);
      this.disposables.push(fg, bg);
    }
    planks.count = pi;
    planks.castShadow = true;
    this.scene.add(planks);
    this.disposables.push(floorMat, bermMat, plankMat, plankGeo);
  }

  private buildProps() {
    const { theme, urban } = this.opts;
    const r = this.rand;
    const clearOfTrench = (x: number, z: number) => Math.abs(z - trenchZ(1, x)) > 6 && Math.abs(z - trenchZ(-1, x)) > 6;
    // Ağaçlar
    const trees = theme === 'forest' ? 150 : theme === 'dry' || theme === 'rock' ? 10 : 34;
    const tgeo = treeGeometry(theme === 'snow');
    const tmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true });
    const tmesh = new THREE.InstancedMesh(tgeo, tmat, trees);
    let n = 0;
    for (let i = 0; i < trees * 4 && n < trees; i++) {
      const x = (r() - 0.5) * W * 1.25;
      const z = (r() - 0.5) * D * 1.25;
      // Orman dışında ağaçlar kenarlarda toplanır, ateş hattı açıktır
      const open = Math.abs(z) < 15 && Math.abs(x) < W * 0.42;
      if (!clearOfTrench(x, z) || (theme !== 'forest' && (open || r() < 0.4)) || (theme === 'forest' && open && r() < 0.75)) continue;
      const s = 0.8 + r() * 0.9;
      this.m.compose(this.v.set(x, 0, z), this.q.setFromEuler(this.e.set(0, r() * 6, 0)), this.sc.set(s, s * (0.9 + r() * 0.4), s));
      tmesh.setMatrixAt(n++, this.m);
    }
    tmesh.count = n;
    tmesh.castShadow = true;
    this.scene.add(tmesh);
    this.disposables.push(tgeo, tmat);

    // Çalılar / kayalar
    const bgeo = new THREE.IcosahedronGeometry(1, 0);
    const bmat = new THREE.MeshStandardMaterial({
      color: theme === 'rock' || theme === 'dry' ? 0x6f6a5e : theme === 'snow' ? 0x5b5345 : 0x39472a,
      roughness: 1,
      flatShading: true,
    });
    const bushes = new THREE.InstancedMesh(bgeo, bmat, 150);
    n = 0;
    for (let i = 0; i < 150; i++) {
      const x = (r() - 0.5) * W;
      const z = (r() - 0.5) * D;
      if (!clearOfTrench(x, z)) continue;
      const s = 0.5 + r() * (theme === 'rock' ? 2.2 : 1.1);
      this.m.compose(this.v.set(x, s * 0.2, z), this.q.setFromEuler(this.e.set(r(), r() * 6, r())), this.sc.set(s * 1.3, s * 0.6, s));
      bushes.setMatrixAt(n++, this.m);
    }
    bushes.count = n;
    bushes.castShadow = bushes.receiveShadow = true;
    this.scene.add(bushes);
    this.disposables.push(bgeo, bmat);

    // Tank engelleri (iki siper arasında)
    const hgeo = mergeGeometries([
      new THREE.BoxGeometry(2.4, 0.16, 0.16).rotateZ(0.7),
      new THREE.BoxGeometry(2.4, 0.16, 0.16).rotateZ(-0.7),
      new THREE.BoxGeometry(0.16, 0.16, 2.4).rotateX(0.7),
    ])!.translate(0, 0.75, 0);
    const hmat = new THREE.MeshStandardMaterial({ color: 0x2c2a27, roughness: 0.6, metalness: 0.5 });
    const hogs = new THREE.InstancedMesh(hgeo, hmat, 46);
    n = 0;
    for (const side of [1, -1]) {
      for (let x = -W / 2 + 6; x < W / 2 - 4 && n < 46; x += 6.5 + r() * 2) {
        this.m.compose(this.v.set(x, 0, trenchZ(side, x) - side * (8 + r() * 2)), this.q.setFromEuler(this.e.set(0, r() * 3, 0)), this.sc.setScalar(1));
        hogs.setMatrixAt(n++, this.m);
      }
    }
    hogs.count = n;
    hogs.castShadow = true;
    this.scene.add(hogs);
    this.disposables.push(hgeo, hmat);

    if (urban) {
      // Şehir kenarı: harap binalar
      const ugeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
      const umat = new THREE.MeshStandardMaterial({ color: 0x8b8377, roughness: 0.9 });
      const blocks = new THREE.InstancedMesh(ugeo, umat, 26);
      n = 0;
      for (let i = 0; i < 26; i++) {
        const side = i % 2 ? 1 : -1;
        const x = (r() - 0.5) * W * 0.95;
        const z = side * (36 + r() * 20);
        this.m.compose(this.v.set(x, 0, z), this.q.setFromEuler(this.e.set(0, r() * 0.4, 0)), this.sc.set(7 + r() * 9, 5 + r() * 12, 6 + r() * 7));
        blocks.setMatrixAt(n, this.m);
        blocks.setColorAt(n++, this.col.setHSL(0.08, 0.08, 0.36 + r() * 0.2));
      }
      blocks.count = n;
      blocks.castShadow = blocks.receiveShadow = true;
      this.scene.add(blocks);
      this.disposables.push(ugeo, umat);
    }
  }

  // ------------------------------------------------------------------ durum

  /** Simülasyondaki birliklerden sahadaki asker / araç sayılarını güncelle. */
  setState(state: FrontState) {
    this.state = state;
    for (const side of [1, -1]) {
      const units = side === 1 ? state.ours : state.theirs;
      const support = side === 1 ? state.artillery : [];
      let men = 0;
      const veh: Record<number, number> = { [KIND.mechanized]: 0, [KIND.armor]: 0, [KIND.artillery]: 0 };
      for (const u of units) {
        if (u.kind === KIND.infantry) men += 24 * u.strength;
        else if (u.kind === KIND.mechanized) {
          men += 12 * u.strength;
          veh[KIND.mechanized] += 2 * u.strength;
        } else if (u.kind === KIND.armor) {
          men += 6 * u.strength;
          veh[KIND.armor] += 3 * u.strength;
        } else if (u.kind === KIND.artillery) {
          men += 6 * u.strength;
          veh[KIND.artillery] += 3 * u.strength;
        }
      }
      for (const u of support) veh[KIND.artillery] += 2 * u.strength;
      this.matchSoldiers(side, Math.min(MAX_SOLDIERS, Math.max(units.length ? 10 : 0, Math.round(men))));
      let budget = MAX_VEHICLES;
      for (const kind of [KIND.armor, KIND.mechanized, KIND.artillery]) {
        const want = Math.min(budget, Math.round(veh[kind]));
        budget -= want;
        this.matchVehicles(side, kind, want);
      }
    }
  }

  setRunning(v: boolean) {
    this.running = v;
  }

  /** Bu yanın askerleri ne kadar ileri çıkıyor (0 = siperde, 1 = genel taarruz). */
  private advance(side: number): number {
    const st = this.state;
    if (!st) return 0;
    if (side === 1) {
      const own = st.ours.filter((u) => u.own);
      const tactic = own.length ? own.reduce((a, u) => a + (u.tactic === 1 ? 1 : u.tactic === 2 ? -1 : 0), 0) / own.length : 0;
      const base = !st.hot ? 0 : st.role === 'attack' ? 0.4 : 0.05;
      return THREE.MathUtils.clamp(base + tactic * 0.5, 0, 1);
    }
    return st.hot && st.role === 'defend' ? 0.55 : 0.05;
  }

  private matchSoldiers(side: number, want: number) {
    const mine = this.soldiers.filter((s) => s.side === side);
    let alive = mine.filter((s) => s.alive).length;
    const r = this.rand;
    while (alive < want) {
      // Takviye: siperde yeni bir yer
      const hx = (r() - 0.5) * (W - 24);
      const hz = trenchZ(side, hx) + (r() - 0.5) * 1.6;
      const fx = hx + (r() - 0.5) * 10;
      const fz = trenchZ(-side, fx) + side * (9 + r() * 16);
      this.soldiers.push({
        side, alive: true, hx, hz, fx, fz, x: hx, z: hz + side * (mine.length ? 14 : 0), bold: r(), cooldown: r() * 3, up: 0, fall: 0,
        phase: r() * 6.28, yaw: side === 1 ? Math.PI : 0,
      });
      alive++;
    }
    if (alive > want) {
      // Kayıp: önce açıkta olanlar düşer
      const pool = mine.filter((s) => s.alive).sort((a, b) => Math.abs(a.z - a.hz) - Math.abs(b.z - b.hz));
      while (alive > want && pool.length) {
        const s = r() < 0.7 ? pool.pop()! : pool.splice(Math.floor(r() * pool.length), 1)[0];
        s.alive = false;
        alive--;
      }
    }
    // Çok eski cesetleri temizle (örnek sınırı aşılmasın)
    const dead = this.soldiers.filter((s) => !s.alive && s.fall >= 1);
    for (let i = 0; i < dead.length - 60; i++) this.soldiers.splice(this.soldiers.indexOf(dead[i]), 1);
  }

  private matchVehicles(side: number, kind: number, want: number) {
    const mine = this.vehicles.filter((v) => v.side === side && v.kind === kind);
    let alive = mine.filter((v) => v.alive).length;
    const r = this.rand;
    while (alive < want) {
      const hx = (r() - 0.5) * (W - 30);
      const back = kind === KIND.artillery ? 26 + r() * 8 : 10 + r() * 6;
      const hz = trenchZ(side, hx) + side * back;
      const fx = hx + (r() - 0.5) * 8;
      const fz = side * (2 + r() * 9);
      this.vehicles.push({ side, kind, alive: true, hx, hz, fx, fz, x: hx, z: hz, cooldown: 1 + r() * 5, recoil: 0, bold: r(), smoke: 0, yaw: 0 });
      alive++;
    }
    while (alive > want) {
      const v = mine.filter((x) => x.alive).sort((a, b) => Math.abs(b.z - b.hz) - Math.abs(a.z - a.hz))[0];
      if (!v) break;
      v.alive = false;
      alive--;
      this.explode(v.x, v.z, 3.2);
    }
  }

  // ------------------------------------------------------------------ efektler

  private spawn(p: Partial<Particle> & { x: number; y: number; z: number; life: number; size: number }) {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push({ age: 0, vx: 0, vy: 0, vz: 0, grow: 0, r: 1, g: 1, b: 1, a: 1, gravity: 0, glow: 0, ...p });
  }

  private crater(x: number, z: number, size: number) {
    const i = this.craterCount % MAX_CRATERS;
    this.craterCount++;
    this.m.compose(this.v.set(x, 0.04 + (i % 7) * 0.002, z), this.q.identity(), this.sc.set(size, 1, size * (0.8 + this.rand() * 0.4)));
    this.craters.setMatrixAt(i, this.m);
    this.craters.count = Math.min(this.craterCount, MAX_CRATERS);
    this.craters.instanceMatrix.needsUpdate = true;
  }

  /** Top mermisi / bomba patlaması. */
  private explode(x: number, z: number, size: number) {
    const r = Math.random;
    this.spawn({ x, y: 1, z, life: 0.12, size: size * 6, r: 1, g: 0.92, b: 0.8, a: 0.9, glow: 1 });
    for (let i = 0; i < 9; i++) {
      this.spawn({
        x: x + (r() - 0.5) * size, y: 0.8 + r() * size * 0.6, z: z + (r() - 0.5) * size, life: 0.35 + r() * 0.3, size: size * (1.3 + r() * 1.3),
        vx: (r() - 0.5) * 5, vy: 3 + r() * 5, vz: (r() - 0.5) * 5, r: 1, g: 0.6 + r() * 0.2, b: 0.3, a: 0.85, glow: 0.6, grow: 1.6,
      });
    }
    const snowy = this.opts.theme === 'snow';
    for (let i = 0; i < 16; i++) {
      // Toprak / kar sütunu, ardından dağılan duman
      const c = snowy && i % 2 ? 0.9 : 0.3 + r() * 0.2;
      this.spawn({
        x: x + (r() - 0.5) * size * 0.8, y: 0.5, z: z + (r() - 0.5) * size * 0.8, life: 2.2 + r() * 2.6, size: size * (1.5 + r() * 1.7),
        vx: (r() - 0.5) * 3 + 1.2, vy: 4 + r() * 7, vz: (r() - 0.5) * 3, r: c, g: c * 0.96, b: c * 0.9, a: 0.5, grow: 1.2, gravity: -3.2,
      });
    }
    for (let i = 0; i < 14; i++) {
      this.spawn({
        x, y: 0.4, z, life: 0.7 + r() * 0.7, size: 0.5 + r() * 0.6, vx: (r() - 0.5) * 22, vy: 8 + r() * 13, vz: (r() - 0.5) * 22,
        r: 0.14, g: 0.11, b: 0.08, a: 1, gravity: -26,
      });
    }
    this.crater(x, z, size * 2.2);
    this.shake = Math.min(1.2, this.shake + size * 0.16);
    this.opts.onBoom(size > 2.5);
    // Yakındaki askerler siner
    for (const s of this.soldiers) if (s.alive && Math.hypot(s.x - x, s.z - z) < size * 3) s.cooldown = Math.max(s.cooldown, 1.2 + r());
  }

  private tracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number, warm: number, life = 0.16) {
    if (this.tracers.length >= MAX_TRACERS) this.tracers.shift();
    this.tracers.push({ age: 0, life, ax, ay, az, bx, by, bz, warm });
  }

  /** Topçu ateşi: düşman siperine yoğun atış. */
  barrage() {
    for (let i = 0; i < 16; i++) {
      const x = (Math.random() - 0.5) * (W - 30);
      this.pending.push({ at: this.time + 0.5 + i * 0.22 + Math.random() * 0.2, x, z: trenchZ(-1, x) + (Math.random() - 0.5) * 9, size: 2.4 + Math.random() * 1.6 });
    }
  }

  /** Hava saldırısı: uçaklar düşman hattı boyunca geçer, bomba sırası düşer. */
  airStrike() {
    this.strike.active = true;
    this.strike.t = 0;
    this.strike.dir = Math.random() < 0.5 ? 1 : -1;
    for (let i = 0; i < 10; i++) {
      const x = this.strike.dir * (-W / 2 + 14 + i * ((W - 28) / 9));
      this.pending.push({ at: this.time + 1.5 + i * 0.16, x, z: trenchZ(-1, x) + (Math.random() - 0.5) * 5, size: 3.4 + Math.random() * 1.2 });
    }
  }

  // ------------------------------------------------------------------ döngü

  private update(dt: number) {
    const st = this.state;
    const r = Math.random;
    this.time += dt;
    const fighting = this.running && !!st && st.ours.length > 0 && st.theirs.length > 0;
    // Çatışma yokken karşılıklı taciz ateşi: seyrek
    const tempo = st?.hot ? 1 : 0.25;
    const alive = { 1: this.soldiers.filter((s) => s.side === 1 && s.alive), [-1]: this.soldiers.filter((s) => s.side === -1 && s.alive) } as Record<number, Soldier[]>;
    const adv = { 1: this.advance(1), [-1]: this.advance(-1) } as Record<number, number>;

    // ---- askerler
    for (const s of this.soldiers) {
      if (!s.alive) {
        s.fall = Math.min(1, s.fall + dt * 3);
        continue;
      }
      const forward = s.bold < adv[s.side];
      const tx = forward ? s.fx : s.hx;
      const tz = forward ? s.fz : s.hz;
      const dx = tx - s.x;
      const dz = tz - s.z;
      const dist = Math.hypot(dx, dz);
      const moving = dist > 0.4 && this.running;
      if (moving) {
        const sp = 5.2 * dt;
        s.x += (dx / dist) * Math.min(sp, dist);
        s.z += (dz / dist) * Math.min(sp, dist);
        s.yaw = Math.atan2(dx, dz);
        s.phase += dt * 11;
      } else {
        s.yaw = s.side === 1 ? Math.PI : 0;
      }
      s.cooldown -= dt;
      const shooting = fighting && !moving && s.cooldown <= 0;
      if (shooting) {
        const foes = alive[-s.side];
        if (foes.length) {
          const f = foes[Math.floor(r() * foes.length)];
          const inTrench = Math.abs(s.z - s.hz) < 1;
          const y = inTrench ? 0.75 : 0.55;
          // Kısa seri: 1–3 mermi izi
          const burst = 1 + Math.floor(r() * 3);
          for (let k = 0; k < burst; k++) {
            this.tracer(s.x, y * MAN, s.z - s.side * 1.6, f.x + (r() - 0.5) * 5, 0.5 + r() * 1.5, f.z + (r() - 0.5) * 4, s.side, 0.14 + k * 0.05);
          }
          this.spawn({ x: s.x, y: y * MAN, z: s.z - s.side * 1.8, life: 0.08, size: 3.4, r: 1, g: 0.85, b: 0.5, a: 1, glow: 1 });
          if (r() < 0.25) this.spawn({ x: f.x + (r() - 0.5) * 4, y: 0.2, z: f.z + (r() - 0.5) * 3, life: 0.5, size: 1.4, vy: 2.5, r: 0.5, g: 0.46, b: 0.4, a: 0.5, grow: 2 });
        }
        s.cooldown = (0.5 + r() * 2.6) / tempo;
        s.up = 1;
      }
      s.up = Math.max(0, s.up - dt * 1.6);
    }

    // ---- araçlar
    for (const v of this.vehicles) {
      if (!v.alive) {
        // Enkaz dumanı
        v.smoke -= dt;
        if (v.smoke <= 0) {
          v.smoke = 0.16;
          const c = 0.08 + r() * 0.1;
          this.spawn({ x: v.x + (r() - 0.5), y: 1.6, z: v.z + (r() - 0.5), life: 3 + r() * 2, size: 3 + r() * 2.5, vx: 1.6, vy: 3.5 + r() * 2, vz: 0.3, r: c + 0.15, g: c + 0.15, b: c + 0.15, a: 0.5, grow: 1.2 });
          if (r() < 0.3) this.spawn({ x: v.x, y: 1.2, z: v.z, life: 0.4, size: 3, vy: 2, r: 1, g: 0.5, b: 0.1, a: 0.8, glow: 0.7 });
        }
        continue;
      }
      const mobile = v.kind !== KIND.artillery;
      const forward = mobile && v.bold < adv[v.side] * 1.15;
      const tx = forward ? v.fx : v.hx;
      const tz = forward ? v.fz : v.hz;
      const dx = tx - v.x;
      const dz = tz - v.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.5 && this.running) {
        const sp = 3.4 * dt;
        v.x += (dx / dist) * Math.min(sp, dist);
        v.z += (dz / dist) * Math.min(sp, dist);
        // Paletlerden toz / kar
        if (r() < 0.4) {
          const c = this.opts.theme === 'snow' ? 0.9 : 0.42;
          this.spawn({ x: v.x + (r() - 0.5) * 2, y: 0.3, z: v.z + v.side * 2.5, life: 1 + r(), size: 2.5 + r() * 2, vy: 1.2, r: c, g: c * 0.95, b: c * 0.88, a: 0.35, grow: 1.5 });
        }
      }
      v.recoil = Math.max(0, v.recoil - dt * 3);
      v.cooldown -= dt;
      if (fighting && v.cooldown <= 0) {
        const tx2 = (r() - 0.5) * (W - 30);
        const tz2 = trenchZ(-v.side, tx2) + (r() - 0.5) * 12;
        v.recoil = 1;
        if (v.kind === KIND.mechanized) {
          for (let k = 0; k < 5; k++) this.tracer(v.x, 2.2, v.z - v.side * 3, tx2 + (r() - 0.5) * 6, 0.6, tz2 + (r() - 0.5) * 5, v.side, 0.16 + k * 0.06);
          v.cooldown = (1.2 + r() * 2.5) / tempo;
        } else {
          // Tank / top: namlu alevi + gecikmeli isabet
          this.spawn({ x: v.x, y: 3.2, z: v.z - v.side * 6.2, life: 0.12, size: 12, r: 1, g: 0.8, b: 0.5, a: 1, glow: 1 });
          for (let k = 0; k < 4; k++) {
            this.spawn({ x: v.x, y: 2, z: v.z - v.side * 4.5, life: 1 + r(), size: 3 + r() * 2, vx: (r() - 0.5) * 2, vy: 1 + r(), vz: -v.side * (2 + r() * 3), r: 0.7, g: 0.68, b: 0.64, a: 0.4, grow: 2 });
          }
          const lob = v.kind === KIND.artillery;
          if (!lob) this.tracer(v.x, 2.2, v.z - v.side * 4, tx2, 0.8, tz2, v.side, 0.22);
          this.pending.push({ at: this.time + (lob ? 1.4 + r() * 0.6 : 0.2), x: tx2, z: tz2, size: lob ? 2.6 + r() : 1.6 + r() * 0.6 });
          this.opts.onBoom(false);
          v.cooldown = ((lob ? 4 : 3) + r() * 4) / tempo;
        }
      }
    }

    // ---- uzaktan gelen topçu (iki taraf da birbirini döver)
    if (fighting && r() < dt * 0.22 * tempo) {
      const side = r() < 0.5 ? 1 : -1;
      const x = (r() - 0.5) * (W - 20);
      this.pending.push({ at: this.time + 0.3, x, z: trenchZ(side, x) + (r() - 0.5) * 16, size: 2 + r() * 1.6 });
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      if (this.pending[i].at <= this.time) {
        const p = this.pending.splice(i, 1)[0];
        this.explode(p.x, p.z, p.size);
      }
    }

    // ---- hava saldırısı
    if (this.strike.active) this.strike.t += dt;

    // ---- parçacıklar
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.gravity < -10 && p.y < 0.1) p.age = p.life; // toprak parçası yere düştü
      else if (p.gravity < 0 && p.vy < 0.6) {
        // duman: yükselişi yavaşlar, sürüklenir
        p.vy = Math.max(p.vy, 0.6);
        p.gravity = 0;
      }
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      this.tracers[i].age += dt;
      if (this.tracers[i].age >= this.tracers[i].life) this.tracers.splice(i, 1);
    }
    this.shake = Math.max(0, this.shake - dt * 2.4);
  }

  private draw() {
    // ---- askerler: her biri için duruş (koşu, nişan, sürünme, düşme) eklem açılarına çevrilir
    for (const rig of this.rigs.values()) rig.n = 0;
    for (const s of this.soldiers) {
      const rig = this.rigs.get(s.side)!;
      if (rig.n >= rig.body.instanceMatrix.count) continue;
      const home = Math.abs(s.z - s.hz) < 1.6 && Math.abs(s.x - s.hx) < 1.6;
      const prone = !home && Math.abs(s.z - s.fz) < 0.6 && Math.abs(s.x - s.fx) < 0.6;
      const running = s.alive && !home && !prone;
      // Kök: ayak tabanı. Siperde gövdenin altı zeminin altında kalır; ateş ederken doğrulur.
      let y = 0;
      let pitch = 0;
      let roll = 0;
      // Eklem açıları (radyan, X ekseni etrafında; + öne doğru)
      let legL = 0;
      let legR = 0;
      let armL = 0;
      let armR = 0;
      let rifleY = 0.42; // tüfeğin kalçadan yüksekliği
      let rifleZ = 0.2;
      let riflePitch = 0;
      let rifleYaw = 0;
      if (!s.alive) {
        const dir = s.phase > 3 ? 1 : -1;
        pitch = 1.5 * s.fall * dir;
        y = (home ? -0.55 : 0.12) * MAN * s.fall;
        roll = 0.25 * s.fall * dir;
        legL = 0.35 * s.fall;
        legR = -0.2 * s.fall;
        armL = -1.9 * s.fall;
        armR = -0.6 * s.fall;
        rifleY = 0.1;
        rifleZ = 0.5;
        rifleYaw = 1.1;
      } else if (running) {
        const sw = Math.sin(s.phase);
        y = Math.abs(Math.cos(s.phase)) * 0.07 * MAN;
        pitch = 0.2;
        legL = sw * 0.85;
        legR = -sw * 0.85;
        // Tüfek göğüs hizasında çapraz taşınır
        armL = -1.05 + sw * 0.12;
        armR = -0.75 - sw * 0.12;
        rifleY = 0.36;
        rifleZ = 0.22;
        rifleYaw = 0.75;
        riflePitch = -0.25;
      } else if (prone) {
        pitch = 1.38;
        y = 0.16 * MAN;
        legL = 0.12;
        legR = -0.1;
        armL = -2.7;
        armR = -2.5;
        rifleY = 0.62;
        rifleZ = 0.2;
        riflePitch = -1.38; // gövde yatık, namlu ufka bakar
      } else {
        // Siperde: beklerken tüfek aşağıda, ateş ederken omuzda
        const aim = s.up;
        y = (-0.95 + aim * 0.45) * MAN;
        armL = -0.5 - aim * 1.0;
        armR = -0.35 - aim * 1.05;
        rifleY = 0.22 + aim * 0.24;
        rifleZ = 0.16 + aim * 0.1;
        riflePitch = 0.5 * (1 - aim);
        pitch = 0.12 * aim;
      }
      this.e.set(pitch, s.yaw, roll, 'YXZ');
      this.root.compose(this.v.set(s.x, y, s.z), this.q.setFromEuler(this.e), this.sc.setScalar(MAN));
      const put = (mesh: THREE.InstancedMesh, i: number, x: number, yy: number, z: number, rx: number, ry = 0) => {
        this.e.set(rx, ry, 0, 'YXZ');
        this.local.compose(this.v.set(x, yy, z), this.q.setFromEuler(this.e), this.sc.setScalar(1));
        mesh.setMatrixAt(i, this.m.multiplyMatrices(this.root, this.local));
      };
      const i = rig.n++;
      put(rig.body, i, 0, HIP_Y, 0, 0);
      put(rig.legs, i * 2, -HIP_X, HIP_Y, 0, -legL);
      put(rig.legs, i * 2 + 1, HIP_X, HIP_Y, 0, -legR);
      put(rig.arms, i * 2, -SHOULDER_X, HIP_Y + SHOULDER_Y, 0, armL, -0.25);
      put(rig.arms, i * 2 + 1, SHOULDER_X, HIP_Y + SHOULDER_Y, 0, armR, 0.2);
      put(rig.rifles, i, 0.1, HIP_Y + rifleY, rifleZ, riflePitch, rifleYaw);
    }
    for (const rig of this.rigs.values()) {
      rig.body.count = rig.rifles.count = rig.n;
      rig.arms.count = rig.legs.count = rig.n * 2;
      for (const m of [rig.body, rig.arms, rig.legs, rig.rifles]) m.instanceMatrix.needsUpdate = true;
    }

    // ---- araçlar
    const counts = new Map<number, number>();
    for (const v of this.vehicles) {
      const mesh = this.vehicleMesh.get(v.kind);
      if (!mesh) continue;
      const i = counts.get(v.kind) ?? 0;
      if (i >= mesh.instanceMatrix.count) continue;
      counts.set(v.kind, i + 1);
      // Model önü +X; düşmana (−yan·z) baksın
      const yaw = v.side === 1 ? Math.PI / 2 : -Math.PI / 2;
      const scale = v.kind === KIND.artillery ? 9 : 11;
      this.e.set(0, yaw, v.alive ? 0 : 0.12);
      this.m.compose(this.v.set(v.x, 0, v.z + v.side * v.recoil * 0.35), this.q.setFromEuler(this.e), this.sc.setScalar(scale));
      mesh.setMatrixAt(i, this.m);
      this.col.copy(v.side === 1 ? this.ownTint : this.enemyTint).lerp(new THREE.Color(1, 1, 1), 0.55);
      if (!v.alive) this.col.setRGB(0.12, 0.11, 0.1);
      mesh.setColorAt(i, this.col);
    }
    for (const [kind, mesh] of this.vehicleMesh) {
      mesh.count = counts.get(kind) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    // ---- uçaklar
    if (this.planeMesh) {
      let pc = 0;
      if (this.strike.active) {
        const k = this.strike.t / 3.4;
        if (k >= 1) this.strike.active = false;
        else {
          for (let i = 0; i < 3; i++) {
            const x = this.strike.dir * (-W * 0.9 + k * W * 1.8 - i * 9);
            const z = trenchZ(-1, 0) + (i - 1) * 7;
            // Jet modelinin burnu +Z; uçuş yönü ±X
            this.e.set(0, this.strike.dir > 0 ? Math.PI / 2 : -Math.PI / 2, Math.sin(this.time * 2 + i) * 0.15);
            this.m.compose(this.v.set(x, 20 + i, z), this.q.setFromEuler(this.e), this.sc.setScalar(13));
            this.planeMesh.setMatrixAt(pc++, this.m);
          }
        }
      }
      this.planeMesh.count = pc;
      this.planeMesh.instanceMatrix.needsUpdate = true;
    }

    // ---- parçacıklar
    const np = this.particles.length;
    for (let i = 0; i < np; i++) {
      const p = this.particles[i];
      const k = p.age / p.life;
      this.pPos.set([p.x, p.y, p.z], i * 3);
      const fade = p.glow > 0.5 ? 1 - k : Math.min(1, k * 8) * (1 - k);
      // Ateş söndükçe kurum rengine döner
      const cool = p.glow > 0 && p.glow < 1 ? k : 0;
      // Renkler sRGB düşünülerek verilir; çıkış dönüşümü için doğrusala çevrilir (≈ γ 2)
      const cr = p.r * (1 - cool * 0.8);
      const cg = p.g * (1 - cool * 0.85);
      const cb = p.b * (1 - cool * 0.5);
      this.pCol.set([cr * cr, cg * cg, cb * cb, p.a * fade], i * 4);
      this.pSize[i] = p.size * (1 + p.grow * k);
      this.pGlow[i] = p.glow * (1 - k);
    }
    const pg = this.points.geometry;
    pg.setDrawRange(0, np);
    pg.attributes.position.needsUpdate = true;
    pg.attributes.aColor.needsUpdate = true;
    pg.attributes.aSize.needsUpdate = true;
    pg.attributes.aGlow.needsUpdate = true;

    // ---- mermi izleri: yol üzerinde ilerleyen kısa parlak çizgi
    const nt = this.tracers.length;
    for (let i = 0; i < nt; i++) {
      const t = this.tracers[i];
      const k = t.age / t.life;
      const k0 = Math.max(0, k - 0.22);
      const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
      this.tPos.set(
        [lerp(t.ax, t.bx, k0), lerp(t.ay, t.by, k0), lerp(t.az, t.bz, k0), lerp(t.ax, t.bx, k), lerp(t.ay, t.by, k), lerp(t.az, t.bz, k)],
        i * 6,
      );
      const c = t.warm > 0 ? [1.6, 1.25, 0.5] : [1.6, 0.7, 0.4];
      this.tCol.set([c[0] * 0.2, c[1] * 0.2, c[2] * 0.2, ...c], i * 6);
    }
    const tg = this.tracerLines.geometry;
    tg.setDrawRange(0, nt * 2);
    tg.attributes.position.needsUpdate = true;
    tg.attributes.color.needsUpdate = true;

    if (this.snow) {
      const pos = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) - 0.12;
        if (y < 0) y = 60;
        pos.setY(i, y);
        pos.setX(i, pos.getX(i) + 0.03);
      }
      pos.needsUpdate = true;
    }
  }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min((now - (this.last || now)) / 1000, 0.05);
    this.last = now;
    this.update(dt);
    this.draw();
    // Kamera: eğik bakış + hafif salınım + patlama sarsıntısı
    const sway = Math.sin(this.time * 0.13) * 2.5;
    const sh = this.shake * 0.5;
    this.camera.position.set(
      this.target.x + sway + (Math.random() - 0.5) * sh,
      this.distance * 0.8 + (Math.random() - 0.5) * sh,
      this.target.z + this.distance * 0.62,
    );
    this.camera.lookAt(this.target.x, 0, this.target.z);
    this.renderer.render(this.scene, this.camera);
  };

  // ------------------------------------------------------------------ girdi

  private bindInput() {
    const c = this.canvas;
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointerleave', this.onUp);
    c.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('resize', this.resize);
  }
  private onDown = (e: PointerEvent) => {
    this.drag = { x: e.clientX, y: e.clientY };
  };
  private onMove = (e: PointerEvent) => {
    if (!this.drag) return;
    const k = this.distance / 620;
    this.target.x = THREE.MathUtils.clamp(this.target.x - (e.clientX - this.drag.x) * k, -W * 0.42, W * 0.42);
    this.target.z = THREE.MathUtils.clamp(this.target.z - (e.clientY - this.drag.y) * k * 1.3, -D * 0.34, D * 0.34);
    this.drag = { x: e.clientX, y: e.clientY };
  };
  private onUp = () => {
    this.drag = null;
  };
  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    this.distance = THREE.MathUtils.clamp(this.distance * Math.exp(e.deltaY * 0.0012), 28, 140);
  };

  resize = () => {
    const host = this.canvas.parentElement ?? this.canvas;
    const w = Math.max(host.clientWidth, 1);
    const h = Math.max(host.clientHeight, 1);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.points.material.uniforms.uScale.value = h * 1.6;
  };

  dispose() {
    cancelAnimationFrame(this.raf);
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointerleave', this.onUp);
    c.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.resize);
    for (const d of this.disposables) d.dispose();
    this.renderer.dispose();
  }
}
