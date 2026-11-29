import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { THEMES } from '../themes.js';
import { instantiate, loadTexture, averageColor } from './assets.js';
import { createTreeKit } from './trees.js';

// ---------- gürültü / rastgele ----------
export function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
function fbm(x, z) {
  return vnoise(x, z) * 0.5 + vnoise(x * 2.03 + 11.5, z * 2.03 + 3.7) * 0.25 +
    vnoise(x * 4.1 + 5.2, z * 4.1 + 17.1) * 0.125 + vnoise(x * 8.2 + 1.3, z * 8.2 + 9.9) * 0.0625;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function distPoly(x, z, pts) {
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const t = Math.min(1, Math.max(0, ((x - a.x) * abx + (z - a.z) * abz) / (abx * abx + abz * abz)));
    const dx = x - (a.x + abx * t), dz = z - (a.z + abz * t);
    const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

// ---------- yol ----------
/** Keskin waypoint çizgisini yuvarlatılmış köşeli, yay uzunluğuyla örneklenmiş yola çevirir. */
function buildPath(waypoints) {
  const w = waypoints.map(p => ({ x: p.x, z: p.z }));
  const n = w.length;
  const d0 = norm(w[0].x - w[1].x, w[0].z - w[1].z);
  const start = { x: w[0].x + d0.x * 4.5, z: w[0].z + d0.z * 4.5 };
  const ctrl = [start, ...w];
  const d1 = norm(w[n - 1].x - w[n - 2].x, w[n - 1].z - w[n - 2].z);
  const endsAtEdge = Math.abs(w[n - 1].x) >= 9.9;
  if (endsAtEdge) ctrl.push({ x: w[n - 1].x + d1.x * 3.2, z: w[n - 1].z + d1.z * 3.2 });

  const pts = [];
  const push = (x, z) => {
    const l = pts[pts.length - 1];
    if (!l || Math.hypot(l.x - x, l.z - z) > 1e-4) pts.push({ x, z });
  };
  const line = (a, b) => {
    const len = Math.hypot(b.x - a.x, b.z - a.z), steps = Math.max(1, Math.ceil(len / 0.2));
    for (let i = 0; i <= steps; i++) push(a.x + (b.x - a.x) * i / steps, a.z + (b.z - a.z) * i / steps);
  };
  let prev = ctrl[0];
  for (let i = 1; i < ctrl.length - 1; i++) {
    const p = ctrl[i], a = ctrl[i - 1], b = ctrl[i + 1];
    const la = Math.hypot(p.x - a.x, p.z - a.z), lb = Math.hypot(b.x - p.x, b.z - p.z);
    const r = Math.min(1.0, la / 2 - 0.05, lb / 2 - 0.05);
    const pa = { x: p.x + (a.x - p.x) / la * r, z: p.z + (a.z - p.z) / la * r };
    const pb = { x: p.x + (b.x - p.x) / lb * r, z: p.z + (b.z - p.z) / lb * r };
    line(prev, pa);
    for (let k = 1; k < 8; k++) {
      const t = k / 8, u = 1 - t;
      push(u * u * pa.x + 2 * u * t * p.x + t * t * pb.x, u * u * pa.z + 2 * u * t * p.z + t * t * pb.z);
    }
    prev = pb;
  }
  line(prev, ctrl[ctrl.length - 1]);

  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const length = cum[cum.length - 1];
  return {
    ctrl, pts, cum, length, start, end: ctrl[ctrl.length - 1], startDir: { x: -d0.x, z: -d0.z }, endDir: d1, endsAtEdge,
    /** d mesafesindeki nokta + yön. hint: önceki segment indeksi (hızlandırma). */
    sample(d, out) {
      d = Math.min(length, Math.max(0, d));
      let i = out.seg || 0;
      if (i >= cum.length - 1) i = cum.length - 2;
      while (i > 0 && cum[i] > d) i--;
      while (i < cum.length - 2 && cum[i + 1] < d) i++;
      const a = pts[i], b = pts[i + 1], sl = cum[i + 1] - cum[i] || 1, t = (d - cum[i]) / sl;
      out.seg = i;
      out.x = a.x + (b.x - a.x) * t; out.z = a.z + (b.z - a.z) * t;
      out.dx = (b.x - a.x) / sl; out.dz = (b.z - a.z) / sl;
      return out;
    },
  };
}
function norm(x, z) { const l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }

// ---------- prosedürel geometri ----------
function paint(geom, fn) {
  const p = geom.attributes.position, c = new Float32Array(p.count * 3), col = new THREE.Color();
  for (let i = 0; i < p.count; i++) { fn(col, p.getX(i), p.getY(i), p.getZ(i)); c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b; }
  geom.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geom;
}
function strip(g) { // birleştirme için ortak öznitelik kümesi
  const o = g.index ? g.toNonIndexed() : g;
  o.deleteAttribute('uv');
  return o;
}
function blob(r, detail, seed) {
  let g = new THREE.IcosahedronGeometry(r, detail);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g = mergeVertices(g, 1e-4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / r, y = p.getY(i) / r, z = p.getZ(i) / r;
    const n = 0.7 + 0.42 * vnoise(x * 1.9 + seed, y * 1.9 + z * 1.9 + seed * 1.7) +
      0.3 * vnoise(x * 5.5 + seed * 3.1, y * 5.5 - z * 5.5 + seed) + 0.12 * vnoise(x * 13 + seed, z * 13 + y * 13);
    p.setXYZ(i, x * n * r, y * n * r, z * n * r);
  }
  g.computeVertexNormals();
  return g;
}
function deadTreeGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.05, 0.17, 2.6, 6); trunk.translate(0, 1.3, 0);
  parts.push(strip(trunk));
  const br = [[1.3, 0.9, 0.5, 1.0], [1.7, -0.8, 2.4, 0.9], [2.1, 0.7, 4.0, 0.7], [2.3, -0.6, 5.3, 0.6], [1.0, -0.9, 1.4, 0.7]];
  for (const [y, tilt, yaw, len] of br) {
    const b = new THREE.CylinderGeometry(0.015, 0.06, len, 5);
    b.translate(0, len / 2, 0); b.rotateZ(tilt); b.rotateY(yaw); b.translate(0, y, 0);
    parts.push(strip(b));
  }
  return paint(mergeGeometries(parts), (c, x, y) => { const s = 0.7 + 0.3 * hash2(Math.round(y * 9), Math.round(x * 9)); c.setRGB(0.1 * s, 0.085 * s, 0.08 * s); });
}
function rockGeometry() {
  const g = blob(1, 3, 3.1); g.scale(1, 0.62, 0.85); g.computeVertexNormals();
  return paint(strip(g), (c, x, y, z) => { const s = 0.6 + 0.6 * vnoise(x * 4 + 4, z * 4 + y * 3); c.setRGB(0.34 * s, 0.33 * s, 0.32 * s); });
}
function grassBladeGeometry() {
  // 3 bıçaklı tutam; normaller yukarı → çim zeminle aynı ışığı alır
  const pos = [], uv = [], col = [], idx = [];
  for (let b = 0; b < 3; b++) {
    const ang = b * 2.1 + 0.3, ca = Math.cos(ang), sa = Math.sin(ang), lean = 0.12 + b * 0.05, base = pos.length / 3;
    const rows = [[0.03, 0], [0.024, 0.5], [0.003, 1]];
    for (const [hw, h] of rows) {
      for (const s of [-1, 1]) {
        const lx = s * hw, lz = lean * h * h + (b - 1) * 0.05;
        pos.push(lx * ca - lz * sa, h, lx * sa + lz * ca);
        uv.push(s * 0.5 + 0.5, h);
        const k = 0.45 + 0.6 * h; col.push(k, k, k * (1 - 0.12 * h));
      }
    }
    const tri = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4];
    for (let i = 0; i < tri.length; i += 3) {
      idx.push(base + tri[i], base + tri[i + 1], base + tri[i + 2]);
      idx.push(base + tri[i], base + tri[i + 2], base + tri[i + 1]); // arka yüz: normal yine yukarı kalsın diye çift üçgen
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(pos.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx);
  return g;
}

// Bloom'dan önce: NaN/sonsuz pikselleri sıfırla, aşırı parlakları kırp.
// (Yakın çekimde tek bir bozuk piksel bloom bulanıklığıyla ekranın büyük kısmını siyaha boyuyordu.)
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      bool bad = !(c.r == c.r) || !(c.g == c.g) || !(c.b == c.b) || !(c.a == c.a) || any(greaterThan(abs(c), vec4(65000.0)));
      c = bad ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(clamp(c.rgb, 0.0, 24.0), c.a);
      gl_FragColor = c;
    }`,
};

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uVignette: { value: 1.25 }, uDamage: { value: 0 }, uFlash: { value: 0 }, uSat: { value: 0.78 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uVignette, uDamage, uFlash, uSat, uTime; varying vec2 vUv;
    float h12(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5; float r2 = dot(d, d);
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, uSat);
      // karanlık gotik ton: gölgeler soğuk-kahve, parlaklar sıcak; hafif kontrast
      c.rgb = mix(c.rgb * vec3(0.92, 0.86, 0.82), c.rgb * vec3(1.06, 0.98, 0.88), smoothstep(0.05, 0.6, l));
      c.rgb = (c.rgb - 0.5) * 1.06 + 0.5;
      c.rgb += (h12(vUv * 1000.0 + uTime) - 0.5) * 0.035; // film grenı
      c.rgb *= 1.0 - uVignette * smoothstep(0.12, 0.62, r2);
      c.rgb += vec3(0.9, 0.05, 0.02) * uDamage * smoothstep(0.08, 0.5, r2) * 1.6;
      c.rgb += vec3(0.75, 0.82, 1.0) * uFlash;
      gl_FragColor = c;
    }`,
};

export const QUALITY = {
  high: { pr: 2, shadow: 4096, grass: 150000, post: true, msaa: 4 },
  medium: { pr: 1.5, shadow: 2048, grass: 70000, post: true, msaa: 2 },
  low: { pr: 1, shadow: 1024, grass: 20000, post: false, msaa: 0 },
};

export class World {
  constructor(canvas, quality) {
    this.canvas = canvas;
    this.quality = quality;
    const q = QUALITY[quality];
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !q.post, powerPreference: 'high-performance' });
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.5, 900); // dar açı: izometriğe yakın 3/4 görünüm
    this.camera.position.set(0, 22, 18);

    const c = this.controls = new OrbitControls(this.camera, canvas);
    c.enableDamping = true; c.dampingFactor = 0.09;
    c.screenSpacePanning = false;
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.minPolarAngle = 0.25; c.maxPolarAngle = 1.2;
    c.zoomSpeed = 0.9; c.panSpeed = 0.9; c.rotateSpeed = 0.5;
    c.target.set(0, 0, 0.6);
    c.addEventListener('change', () => {
      c.target.x = THREE.MathUtils.clamp(c.target.x, -13, 13);
      c.target.z = THREE.MathUtils.clamp(c.target.z, -10, 10);
      c.target.y = 0;
    });

    // Gökyüzü + güneş
    this.sky = new Sky();
    this.sky.scale.setScalar(800);
    this.sky.material.fog = false;
    // Güneş diski varsayılan olarak ~60.000 kat parlak: birinci şahısta ufka bakınca yarım-float
    // görüntü tamponu taşıyor (sonsuz → NaN) ve bloom ekranı siyah bloklarla kaplıyordu.
    // Gökyüzünün geri kalanı da bloom eşiğinin çok üstünde: kıs ve üst sınır koy (gotik, kasvetli gök).
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('( 760.0 * sundisc )', '( 5.0 * sundisc )')
      .replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor * 0.38, vec3( 1.4 ) ), 1.0 );');
    this.scene.add(this.sky);
    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -27; sc.right = 27; sc.top = 21; sc.bottom = -21; sc.near = 1; sc.far = 160;
    this.sun.shadow.radius = 2.5; this.sun.shadow.bias = -0.0003; this.sun.shadow.normalBias = 0.05;
    this.sun.shadow.mapSize.setScalar(q.shadow);
    this.scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.35);
    this.scene.add(this.hemi);
    this.scene.fog = new THREE.FogExp2(0xa9bfd0, 0.012);
    this.pmrem = new THREE.PMREMGenerator(r);
    this.sunDir = new THREE.Vector3();

    this.levelGroup = new THREE.Group();
    this.scene.add(this.levelGroup);
    this.uTime = { value: 0 };
    this.shake = 0; this.damage = 0; this.flashAmt = 0;
    this.path = null; this.level = null; this.theme = THEMES[0];
    this._tmp = new THREE.Vector3();

    this.setupPost();
    this.geos = null;
  }

  async init() {
    [this.grassTex, this.dirtTex] = await Promise.all([loadTexture('grass_diff.jpg'), loadTexture('dirt_diff.jpg')]);
    this.grassAvg = averageColor(this.grassTex);
    this.geos = { rock: rockGeometry(), blade: grassBladeGeometry() };
    this.treeKit = createTreeKit(this.uTime, deadTreeGeometry());
    this.rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
  }

  setupPost() {
    const q = QUALITY[this.quality];
    this.composer = null;
    if (!q.post) return;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.msaa });
    const comp = this.composer = new EffectComposer(this.renderer, rt);
    comp.addPass(new RenderPass(this.scene, this.camera));
    comp.addPass(new ShaderPass(SanitizeShader));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.55, 1.9);
    comp.addPass(this.bloom);
    this.grade = new ShaderPass(GradeShader);
    comp.addPass(this.grade);
    comp.addPass(new OutputPass());
  }

  setQuality(quality) {
    if (quality === this.quality) return;
    this.quality = quality;
    const q = QUALITY[quality];
    this.sun.shadow.mapSize.setScalar(q.shadow);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    this.setupPost();
    this.resize();
    if (this.level) this.buildGrass();
  }

  resize() {
    const w = this.canvas.clientWidth || window.innerWidth, h = this.canvas.clientHeight || window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, QUALITY[this.quality].pr);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) { this.composer.setPixelRatio(pr); this.composer.setSize(w, h); }
    // Tüm savaş alanını kadraja sığdıran mesafe
    const tv = Math.tan(THREE.MathUtils.degToRad(28 / 2)); // genel bakış açısına göre (FPS açısı değil)
    this.fitDist = Math.max(15.8 / (tv * this.camera.aspect), 9.6 / tv);
    this.controls.minDistance = 9; this.controls.maxDistance = this.fitDist * 1.3;
    this.viewH = h * pr;
  }

  resetCamera() {
    const elev = THREE.MathUtils.degToRad(52), d = this.fitDist;
    this.controls.target.set(0, 0, 0.8);
    this.camera.position.set(0, Math.sin(elev) * d, 0.8 + Math.cos(elev) * d);
    this.controls.update();
  }

  // ---------- tema ----------
  applyTheme(theme) {
    this.theme = theme;
    const u = this.sky.material.uniforms;
    u.turbidity.value = theme.sky.turbidity; u.rayleigh.value = theme.sky.rayleigh;
    u.mieCoefficient.value = theme.sky.mie; u.mieDirectionalG.value = theme.sky.mieG;
    this.sunDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - theme.sun.elevation), THREE.MathUtils.degToRad(theme.sun.azimuth));
    u.sunPosition.value.copy(this.sunDir);
    this.sun.color.set(theme.sun.color); this.sun.intensity = theme.sun.intensity;
    this.sun.position.copy(this.sunDir).multiplyScalar(70);
    this.sun.target.position.set(0, 0, 0);
    this.scene.fog.color.set(theme.fog.color); this.scene.fog.density = theme.fog.density;
    this.hemi.color.set(theme.fog.color); this.hemi.groundColor.set(0x3a3228); this.hemi.intensity = 0.12;
    this.renderer.toneMappingExposure = theme.exposure;
    // Ortam aydınlatması (IBL): parlaklığı kontrol edilebilir sade bir gök gradyanından
    if (!this.envScene) {
      this.envMat = new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false,
        uniforms: { uZen: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uGnd: { value: new THREE.Color() }, uSun: { value: new THREE.Vector3() }, uSunCol: { value: new THREE.Color() } },
        vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
        fragmentShader: `uniform vec3 uZen, uHor, uGnd, uSun, uSunCol; varying vec3 vDir;
          void main(){ vec3 d = normalize(vDir);
            vec3 c = d.y > 0.0 ? mix(uHor, uZen, pow(d.y, 0.55)) : mix(uHor, uGnd, smoothstep(0.0, -0.25, d.y));
            c += uSunCol * pow(max(dot(d, uSun), 0.0), 48.0) * 2.5;
            gl_FragColor = vec4(c, 1.0); }`,
      });
      this.envScene = new THREE.Scene();
      this.envScene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), this.envMat));
    }
    const eu = this.envMat.uniforms;
    eu.uZen.value.set(theme.env[0]); eu.uHor.value.set(theme.env[1]); eu.uGnd.value.set(theme.env[2]);
    eu.uSun.value.copy(this.sunDir); eu.uSunCol.value.set(theme.sun.color);
    if (this.envRT) this.envRT.dispose();
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 1, 200);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = theme.envIntensity;
    if (this.bloom) this.bloom.strength = theme.bloom;
  }

  // ---------- arazi ----------
  heightAt(x, z) {
    const L = this.level;
    if (!L) return 0;
    const dp = distPoly(x, z, this.path.ctrl);
    let dn = Infinity;
    for (const n of L.nodes) { const d = Math.hypot(x - n.x, z - n.z); if (d < dn) dn = d; }
    const dbox = Math.max(Math.abs(x) - 13.5, Math.abs(z) - 9.5, 0);
    const corridor = smooth(2.2, 7, dp);
    const south = z > 6 ? 1 - 0.92 * smooth(6, 13, z) : 1;
    const s = L.no * 13.7;
    let h = smooth(0, 10, dbox) * corridor * south * (1.0 + fbm(x * 0.06 + s, z * 0.06) * 8);
    h += smooth(16, 60, dbox) * south * corridor * fbm(x * 0.022 + 9 + s, z * 0.022) * 30;
    h += (fbm(x * 0.3 + s, z * 0.3) - 0.47) * 0.24 * smooth(0.8, 2.4, dp) * smooth(1.1, 2.2, dn);
    h -= 0.06 * (1 - smooth(0.45, 1.05, dp));
    if (z > 12) h -= (z - 12) * 0.1;
    return h;
  }

  buildLevel(level) {
    // Eski bölümü temizle
    for (const o of [...this.levelGroup.children]) {
      this.levelGroup.remove(o);
      o.traverse(m => { if (m.userData.ownGeo && m.geometry) m.geometry.dispose(); if (m.userData.ownMat && m.material) m.material.dispose(); });
    }
    if (this.splatTex) this.splatTex.dispose();
    this.level = level;
    this.path = buildPath(level.waypoints);
    this.applyTheme(THEMES[level.act]);
    this.rng = mulberry32(level.no * 7919 + 13);
    this.buildSplat();
    this.buildTerrain();
    this.buildGrass();
    this.buildTrees();
    this.buildLandmarks();
    this.buildMotes();
    this.resetCamera();
  }

  buildSplat() {
    const W = 1024, H = 804, min = { x: -28, z: -22 }, size = { x: 56, z: 44 };
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    const px = x => (x - min.x) / size.x * W, pz = z => (z - min.z) / size.z * H, u = W / size.x;
    ctx.globalCompositeOperation = 'lighter'; ctx.lineJoin = ctx.lineCap = 'round';
    for (const [w, a] of [[2.3, 35], [1.9, 50], [1.6, 60], [1.4, 60], [1.2, 60]]) {
      ctx.strokeStyle = `rgb(${a},0,0)`; ctx.lineWidth = w * u;
      ctx.beginPath();
      this.path.pts.forEach((p, i) => (i ? ctx.lineTo(px(p.x), pz(p.z)) : ctx.moveTo(px(p.x), pz(p.z))));
      ctx.stroke();
    }
    const spot = (x, z, r, ch) => {
      const g = ctx.createRadialGradient(px(x), pz(z), 0, px(x), pz(z), r * u);
      g.addColorStop(0, ch); g.addColorStop(0.55, ch); g.addColorStop(1, '#000');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px(x), pz(z), r * u, 0, 7); ctx.fill();
    };
    for (const n of this.level.nodes) spot(n.x, n.z, 1.5, 'rgb(0,230,0)');
    spot(this.path.start.x, this.path.start.z, 3.2, 'rgb(0,255,0)');
    spot(this.path.end.x, this.path.end.z, 3.4, 'rgb(0,255,0)');
    const t = this.splatTex = new THREE.CanvasTexture(cv);
    t.flipY = false; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
    this.splatRect = { min, size };
  }

  buildTerrain() {
    const X0 = -80, X1 = 80, Z0 = -85, Z1 = 34, NX = 260, NZ = 194;
    const pos = new Float32Array((NX + 1) * (NZ + 1) * 3), uv = new Float32Array((NX + 1) * (NZ + 1) * 2);
    let k = 0, j = 0;
    for (let iz = 0; iz <= NZ; iz++) for (let ix = 0; ix <= NX; ix++) {
      const x = X0 + (X1 - X0) * ix / NX, z = Z0 + (Z1 - Z0) * iz / NZ;
      pos[k++] = x; pos[k++] = this.heightAt(x, z); pos[k++] = z;
      uv[j++] = x * 0.22; uv[j++] = z * 0.22;
    }
    const idx = new Uint32Array(NX * NZ * 6); k = 0;
    for (let iz = 0; iz < NZ; iz++) for (let ix = 0; ix < NX; ix++) {
      const a = iz * (NX + 1) + ix, b = a + 1, c = a + NX + 1, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeVertexNormals();

    const th = this.theme, sr = this.splatRect;
    const mat = new THREE.MeshStandardMaterial({ map: this.grassTex, bumpMap: this.grassTex, bumpScale: 1.6, roughness: 0.96, metalness: 0 });
    const uniforms = {
      uDirt: { value: this.dirtTex }, uSplat: { value: this.splatTex },
      uSplatMin: { value: new THREE.Vector2(sr.min.x, sr.min.z) }, uSplatSize: { value: new THREE.Vector2(sr.size.x, sr.size.z) },
      uGrassTint: { value: new THREE.Vector3(...th.grassTint) }, uDirtTint: { value: new THREE.Vector3(...th.dirtTint) },
      uRockTint: { value: new THREE.Vector3(...th.rockTint) }, uLava: { value: th.lava }, uSnow: { value: th.snow }, uTime: this.uTime,
    };
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWPos; varying float vNy;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = position; vNy = normal.y;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */`#include <common>
          varying vec3 vWPos; varying float vNy;
          uniform sampler2D uDirt, uSplat; uniform vec2 uSplatMin, uSplatSize;
          uniform vec3 uGrassTint, uDirtTint, uRockTint; uniform float uLava, uSnow, uTime;
          float gLava;`)
        .replace('#include <map_fragment>', /* glsl */`
          vec2 wuv = vWPos.xz;
          vec3 g1 = texture2D(map, wuv * 0.22).rgb;
          vec3 g2 = texture2D(map, wuv * 0.041 + 0.37).rgb;
          vec3 g3 = texture2D(map, wuv * 0.009 + 0.11).rgb;
          vec3 grassC = g1 * (0.5 + 1.1 * g2.g) * (0.7 + 0.75 * g3.g) * uGrassTint * 1.0;
          vec3 d1 = texture2D(uDirt, wuv * 0.31).rgb;
          vec3 dirtC = d1 * (0.75 + 0.6 * g2.r) * uDirtTint;
          float rl = dot(texture2D(uDirt, wuv * 0.09).rgb, vec3(0.34)) ;
          vec3 rockC = vec3(rl * 1.5 + 0.08) * uRockTint * (0.7 + 0.6 * g2.b);
          vec2 suv = (wuv - uSplatMin) / uSplatSize;
          vec3 sp = texture2D(uSplat, suv).rgb * step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
          float brk = (g1.g - 0.3) * 0.5 + (g2.g - 0.3) * 0.5;
          float pathM = smoothstep(0.4, 0.56, sp.r + brk * 0.8);
          float padM = smoothstep(0.42, 0.75, sp.g + brk) * 0.85;
          float rockM = smoothstep(0.1, 0.3, (1.0 - vNy) + (g2.b - 0.25) * 0.18);
          vec3 col = mix(grassC, dirtC, max(pathM, padM));
          col = mix(col, rockC, rockM * (1.0 - pathM));
          float snowM = uSnow * smoothstep(0.55, 0.95, vNy + (g2.r - 0.3) * 0.5 - pathM - padM + smoothstep(1.0, 9.0, vWPos.y) * 0.5) * (0.45 + 0.4 * g3.g);
          col = mix(col, vec3(0.6, 0.64, 0.7), snowM);
          float crack = smoothstep(0.035, 0.0, abs(g2.r - 0.32 - 0.05 * sin(wuv.x * 0.3))) * smoothstep(0.2, 0.5, g3.g);
          gLava = uLava * crack * (1.0 - pathM) * (1.0 - padM) * (0.7 + 0.3 * sin(uTime * 1.3 + wuv.x * 0.7 + wuv.y * 0.5));
          col = mix(col, col * 0.25, gLava);
          diffuseColor.rgb = col;`)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(3.2, 0.75, 0.12) * gLava;');
    };
    mat.customProgramCacheKey = () => 'terrain';
    const mesh = this.terrain = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    mesh.userData.ownGeo = mesh.userData.ownMat = true;
    this.levelGroup.add(mesh);
  }

  /** Yol ve platformlardan uzak mı? */
  clearOf(x, z, dPath, dNode) {
    if (distPoly(x, z, this.path.ctrl) < dPath) return false;
    for (const n of this.level.nodes) if (Math.hypot(x - n.x, z - n.z) < dNode) return false;
    return true;
  }

  buildGrass() {
    if (this.grass) { this.levelGroup.remove(this.grass); this.grass.material.dispose(); this.grass = null; }
    const th = this.theme, target = Math.floor(QUALITY[this.quality].grass * th.grassDensity);
    if (target < 10) return;
    const rng = mulberry32(this.level.no * 31 + 5);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = this.uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
          vec3 ip = vec3(instanceMatrix[3]);
          float wv = sin(uTime * 1.6 + ip.x * 0.33 + ip.z * 0.21) + 0.45 * sin(uTime * 3.4 + ip.x * 1.2 - ip.z * 0.9);
          float hf = uv.y * uv.y;
          transformed.x += wv * 0.085 * hf; transformed.z += wv * 0.045 * hf;`);
    };
    mat.customProgramCacheKey = () => 'grass';
    const mesh = new THREE.InstancedMesh(this.geos.blade, mat, target);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler(), col = new THREE.Color();
    const base = this.grassAvg, gc = th.grassColor, gt = th.grassTint, frost = new THREE.Color(0.5, 0.56, 0.62);
    let n = 0, tries = 0;
    while (n < target && tries < target * 6) {
      tries++;
      const x = (rng() * 2 - 1) * 31, z = -26 + rng() * 43;
      const far = Math.max(Math.abs(x) - 14, Math.abs(z + 1) - 10, 0);
      if (rng() < far / 17) continue;
      if (distPoly(x, z, this.path.ctrl) < 1.0 + rng() * 0.35) continue;
      let ok = true;
      for (const nd of this.level.nodes) if (Math.hypot(x - nd.x, z - nd.z) < 1.25) { ok = false; break; }
      if (!ok) continue;
      if (Math.hypot(x - this.path.start.x, z - this.path.start.z) < 2.6 || Math.hypot(x - this.path.end.x, z - this.path.end.z) < 2.8) continue;
      const patch = vnoise(x * 0.35 + 3, z * 0.35 + 8);
      if (patch < 0.22 && rng() < 0.8) continue;
      p.set(x, this.heightAt(x, z) - 0.02, z);
      e.set((rng() - 0.5) * 0.3, rng() * 6.283, (rng() - 0.5) * 0.3); q.setFromEuler(e);
      const hgt = (0.17 + rng() * 0.2) * (0.7 + patch * 0.7);
      s.set(1.2 + rng() * 0.8, hgt, 1.2 + rng() * 0.8);
      mesh.setMatrixAt(n, m.compose(p, q, s));
      const v = 0.85 + rng() * 0.3, dry = rng() < 0.07 ? 1 : 0;
      col.setRGB(base.r * gt[0] * gc[0] * v * (1 + dry * 0.35) * 1.45, base.g * gt[1] * gc[1] * v * 1.45, base.b * gt[2] * gc[2] * v * (1 - dry * 0.2) * 1.45);
      if (th.frost) col.lerp(frost, th.frost);
      mesh.setColorAt(n, col);
      n++;
    }
    mesh.count = n;
    mesh.receiveShadow = true; mesh.frustumCulled = false;
    mesh.userData.ownMat = true;
    this.grass = mesh;
    this.levelGroup.add(mesh);
  }

  buildTrees() {
    const th = this.theme, rng = this.rng, kit = this.treeKit;
    const place = (parts, count, opts) => {
      if (!count) return;
      const meshes = parts.map(pt => {
        const mesh = new THREE.InstancedMesh(pt.geo, pt.mat, count);
        if (pt.depth) mesh.customDepthMaterial = pt.depth;
        mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
        return mesh;
      });
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler(), col = new THREE.Color(), white = new THREE.Color(1, 1, 1);
      let n = 0, tries = 0;
      while (n < count && tries < count * 40) {
        tries++;
        const inField = rng() < opts.inField;
        const x = inField ? (rng() * 2 - 1) * 14 : (rng() * 2 - 1) * 46;
        const z = inField ? -9.5 + rng() * 15 : -52 + rng() * 60;
        if (!inField && Math.abs(x) < 14 && z > -10.5) continue;
        if (z > 5.5 && Math.abs(x) < 20) continue; // kameranın önünü kapatma
        if (!this.clearOf(x, z, opts.dPath, opts.dNode)) continue;
        if (Math.hypot(x - this.path.start.x, z - this.path.start.z) < 4 || Math.hypot(x - this.path.end.x, z - this.path.end.z) < 5) continue;
        const sc = (opts.min + rng() * (opts.max - opts.min)) * (inField ? opts.fieldScale : 1);
        p.set(x, this.heightAt(x, z) - opts.sink * sc, z);
        e.set((rng() - 0.5) * opts.tilt, rng() * 6.283, (rng() - 0.5) * opts.tilt); q.setFromEuler(e);
        s.set(sc * (0.85 + rng() * 0.3), sc * (opts.squash ? 0.6 + rng() * 0.7 : 0.9 + rng() * 0.3), sc * (0.85 + rng() * 0.3));
        m.compose(p, q, s);
        const v = 0.8 + rng() * 0.4, warm = rng();
        col.setRGB(v * opts.tint[0] * (1 + warm * (opts.warm || 0)), v * opts.tint[1], v * opts.tint[2] * (1 - warm * (opts.warm || 0)));
        meshes.forEach((mesh, i) => { mesh.setMatrixAt(n, m); mesh.setColorAt(n, parts[i].tint === false ? white : col); });
        n++;
      }
      for (const mesh of meshes) { mesh.count = n; this.levelGroup.add(mesh); }
    };
    const snow = th.snow ? [1.25, 1.4, 1.5] : [1.05, 1.1, 1.05];
    place(kit.pine, th.trees.pine, { inField: 0.03, dPath: 4.2, dNode: 2.6, min: 1.25, max: 2.0, fieldScale: 0.75, sink: 0.05, tilt: 0.06, tint: snow, warm: 0.08 });
    place(kit.leaf, th.trees.leaf, { inField: 0.04, dPath: 4.2, dNode: 2.8, min: 1.2, max: 1.9, fieldScale: 0.8, sink: 0.05, tilt: 0.1, tint: [1.15, 1.2, 1.0], warm: 0.3 });
    place(kit.dead, th.trees.dead, { inField: 0.1, dPath: 3.6, dNode: 2.2, min: 1.1, max: 2.0, fieldScale: 0.85, sink: 0.05, tilt: 0.25, tint: th.lava ? [0.3, 0.26, 0.26] : [1.0, 0.95, 0.9] });
    const rt = th.rockTint;
    place([{ geo: this.geos.rock, mat: this.rockMat }], th.rocks, { inField: 0.4, dPath: 1.5, dNode: 1.8, min: 0.35, max: 1.5, fieldScale: 0.5, sink: 0.28, tilt: 0.6, squash: true, tint: [rt[0] * 1.3, rt[1] * 1.3, rt[2] * 1.3] });
  }

  /** Dekor için yoldan/platformdan uzak rastgele nokta. */
  findSpot(dPath, dNode, taken, zMax = 4) {
    for (let i = 0; i < 300; i++) {
      const x = (this.rng() * 2 - 1) * 13, z = -9.5 + this.rng() * (zMax + 9.5);
      if (!this.clearOf(x, z, dPath, dNode)) continue;
      if (taken.some(t => Math.hypot(t.x - x, t.z - z) < 4)) continue;
      taken.push({ x, z });
      return { x, z };
    }
    return null;
  }

  buildLandmarks() {
    const P = this.path, th = this.theme, G = this.levelGroup;
    // --- Boşluk Kapısı (düşman girişi) ---
    const portal = this.portal = new THREE.Group();
    const stone = new THREE.MeshStandardMaterial({ color: 0x2a2630, roughness: 0.85, metalness: 0.1 });
    const arch = new THREE.Mesh(new THREE.TorusGeometry(1.75, 0.3, 7, 22), stone);
    const ap = arch.geometry.attributes.position;
    for (let i = 0; i < ap.count; i++) { const k = 0.9 + 0.22 * hash2(i * 7, i * 13); ap.setXYZ(i, ap.getX(i) * k, ap.getY(i) * k, ap.getZ(i) * (0.8 + 0.5 * hash2(i, 5))); }
    arch.geometry.computeVertexNormals();
    arch.castShadow = true; arch.userData.ownGeo = true;
    this.portalMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: /* glsl */`uniform float uTime; varying vec2 vUv;
        void main(){ vec2 p = vUv - 0.5; float r = length(p) * 2.0; float a = atan(p.y, p.x);
          float sw = sin(a * 3.0 + r * 9.0 - uTime * 2.4) * 0.5 + 0.5; float sw2 = sin(a * 5.0 - r * 14.0 + uTime * 1.7) * 0.5 + 0.5;
          float m = smoothstep(1.0, 0.75, r);
          vec3 c = mix(vec3(0.25, 0.03, 0.6), vec3(1.3, 0.4, 2.4), sw * sw2) * (0.35 + 1.6 * sw * (1.0 - r * 0.6));
          c += vec3(2.0, 1.2, 3.0) * smoothstep(0.35, 0.0, r) * 0.5;
          gl_FragColor = vec4(c * m, m); }`,
    });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.68, 40), this.portalMat);
    disc.userData.ownGeo = true;
    portal.add(arch, disc);
    const pl = new THREE.PointLight(0x9a4dff, 26, 13, 1.8); pl.position.set(0, 0.4, 0.8);
    portal.add(pl);
    portal.position.set(P.start.x, this.heightAt(P.start.x, P.start.z) + 1.05, P.start.z);
    portal.rotation.y = Math.atan2(P.startDir.x, P.startDir.z);
    G.add(portal);
    this.portalPos = new THREE.Vector3(P.start.x, 1.1, P.start.z);

    // --- Savunulan kale kapısı / kule (yol sonu) ---
    const eo = P.endsAtEdge ? 1.6 : 1.9, ex = P.end.x + P.endDir.x * eo, ez = P.end.z + P.endDir.z * eo;
    const keep = P.endsAtEdge ? instantiate('act2_gate', { maxDim: 7 }) : instantiate('act1_watchtower', { height: 3.4 });
    keep.position.set(ex, this.heightAt(ex, ez) - 0.1, ez);
    keep.rotation.y = Math.atan2(-P.endDir.x, -P.endDir.z);
    G.add(keep);
    const tl = new THREE.PointLight(0xffa24d, 14, 11, 1.8);
    tl.position.set(P.end.x - P.endDir.x * 0.8, 1.6, P.end.z - P.endDir.z * 0.8);
    G.add(tl);
    this.torch = tl;
    this.endPos = new THREE.Vector3(P.end.x, 0.5, P.end.z);

    // --- Perde dekoru ---
    const taken = [{ x: P.start.x, z: P.start.z }, { x: ex, z: ez }];
    const put = (name, opts, n, dP, yaw = true) => {
      for (let i = 0; i < n; i++) {
        const s = this.findSpot(dP, dP, taken);
        if (!s) return;
        const o = instantiate(name, opts);
        o.position.set(s.x, this.heightAt(s.x, s.z) - 0.12, s.z);
        if (yaw) o.rotation.y = this.rng() * 6.283;
        o.scale.multiplyScalar(0.85 + this.rng() * 0.35);
        G.add(o);
      }
    };
    if (th.name === 'greenhollow') put('act1_watchtower', { height: 3.6 }, 1, 2.6);
    if (th.name === 'emberwaste') { put('act3_spire', { height: 4.2 }, 3, 2.4); put('act3_rocks', { maxDim: 3.4 }, 3, 2.9); }
  }

  buildMotes() {
    const mo = this.theme.motes, n = mo.count;
    const pos = new Float32Array(n * 3), ph = new Float32Array(n);
    for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() * 2 - 1) * 24; pos[i * 3 + 1] = Math.random() * 9; pos[i * 3 + 2] = -18 + Math.random() * 32; ph[i] = Math.random() * 100; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('phase', new THREE.BufferAttribute(ph, 1));
    const mode = { float: 0, snow: 1, ember: 2 }[mo.mode];
    const mat = this.motesMat = new THREE.ShaderMaterial({
      uniforms: { uTime: this.uTime, uColor: { value: new THREE.Color(mo.color) }, uSize: { value: mo.size }, uScale: { value: 600 }, uMode: { value: mode } },
      transparent: true, depthWrite: false, blending: mode === 1 ? THREE.NormalBlending : THREE.AdditiveBlending,
      vertexShader: /* glsl */`attribute float phase; uniform float uTime, uSize, uScale; uniform int uMode; varying float vA;
        void main(){ vec3 p = position; float t = uTime + phase;
          if (uMode == 0) { p.x += sin(t * 0.4) * 0.8; p.y = 0.3 + mod(p.y + sin(t * 0.3) * 0.6, 5.0); p.z += cos(t * 0.33) * 0.8; vA = 0.35 + 0.65 * abs(sin(t * 1.3)); }
          else if (uMode == 1) { p.y = mod(p.y - uTime * (0.7 + fract(phase) * 0.6), 9.0); p.x += sin(t * 0.8) * 0.5 + uTime * 0.2; p.x = mod(p.x + 24.0, 48.0) - 24.0; vA = 0.8; }
          else { p.y = mod(p.y + uTime * (0.5 + fract(phase) * 1.2), 9.0); p.x += sin(t * 1.1 + p.y) * 0.5; p.z += cos(t * 0.9 + p.y) * 0.4; vA = (1.0 - p.y / 9.0) * (0.6 + 0.4 * sin(t * 5.0)); }
          vec4 mv = modelViewMatrix * vec4(p, 1.0); float z = -mv.z; vA *= smoothstep(0.5, 2.0, z);
          gl_PointSize = min(uSize * uScale / max(0.1, z), 64.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: /* glsl */`uniform vec3 uColor; uniform int uMode; varying float vA;
        void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.2, r) * vA; if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * (uMode == 1 ? 1.0 : 2.2), a); }`,
    });
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false; pts.renderOrder = 9;
    pts.userData.ownGeo = pts.userData.ownMat = true;
    this.levelGroup.add(pts);
  }

  /** Kahraman portresi (HUD butonları için) — küçük hedefe çizip dataURL döndürür. */
  portrait(name) {
    const S = 160, rt = new THREE.WebGLRenderTarget(S, S, { samples: 4 });
    const sc = new THREE.Scene();
    sc.environment = this.scene.environment; sc.environmentIntensity = 0.15;
    const o = instantiate(name);
    sc.add(o, new THREE.HemisphereLight(0xffffff, 0x554433, 0.9));
    const dl = new THREE.DirectionalLight(0xfff0dd, 1.5); dl.position.set(2, 3, 4); sc.add(dl);
    const h = o.userData.height, cam = new THREE.PerspectiveCamera(26, 1, 0.1, 20);
    cam.position.set(0.45, h * 0.86, 2.15); cam.lookAt(0, h * 0.8, 0);
    const prevTM = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setRenderTarget(rt); this.renderer.setClearColor(0x000000, 0); this.renderer.clear(); this.renderer.render(sc, cam);
    const buf = new Uint8Array(S * S * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, S, S, buf);
    this.renderer.setRenderTarget(null); this.renderer.toneMapping = prevTM;
    rt.dispose();
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const ctx = cv.getContext('2d'), img = ctx.createImageData(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const si = ((S - 1 - y) * S + x) * 4, di = (y * S + x) * 4;
      for (let c = 0; c < 3; c++) img.data[di + c] = Math.min(255, Math.pow(buf[si + c] / 255, 1 / 2.2) * 255 * 1.05);
      img.data[di + 3] = buf[si + 3];
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL('image/png');
  }

  update(dt, time) {
    this.uTime.value = time;
    if (!this.fps) this.controls.update();
    this.damage = Math.max(0, this.damage - dt * 1.6);
    this.flashAmt = Math.max(0, this.flashAmt - dt * 5);
    this.shake = Math.max(0, this.shake - dt * 0.75);
    if (this.torch) this.torch.intensity = 13 + Math.sin(time * 11) * 1.6 + Math.sin(time * 23.7) * 1.2;
    if (this.motesMat) this.motesMat.uniforms.uScale.value = this.viewH / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
  }

  render() {
    const cam = this.camera, o = this._tmp.copy(cam.position);
    if (this.shake > 0) { const k = this.shake * 0.4; cam.position.x += (Math.random() - 0.5) * k; cam.position.y += (Math.random() - 0.5) * k * 0.6; cam.position.z += (Math.random() - 0.5) * k; }
    if (this.composer) {
      this.grade.uniforms.uDamage.value = this.damage;
      this.grade.uniforms.uFlash.value = this.flashAmt;
      this.grade.uniforms.uTime.value = this.uTime.value % 100;
      this.composer.render();
    } else this.renderer.render(this.scene, cam);
    cam.position.copy(o);
  }
}
