// Nükleer izler: kalıcı yanık lekeleri + patlama anında parlama ve mantar bulutu.

import * as THREE from 'three';
import { NAV_H, NAV_W } from '../sim/types';

const BLAST_SECONDS = 16;
const SHOCK_SECONDS = 4.5;

const BLAST_VERT = /* glsl */ `
  uniform float uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    mv.y += uSize * 0.42; // taban yere otursun
    gl_Position = projectionMatrix * mv;
  }
`;
// Türbülanslı ateş topu → mantar bulutu: fbm gürültüsüyle kıvrılan şapka, sap ve taban toz eteği.
const BLAST_FRAG = /* glsl */ `
  uniform float uT;    // 0..1
  uniform float uSeed;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5, v = 0.0;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
  }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float t = uT;
    float rise = smoothstep(0.0, 0.28, t);
    float grow = smoothstep(0.0, 0.55, t);
    // Yukarı doğru kaynayan gürültü (şapkada dışa, sapta yukarı akar)
    float n = fbm(p * 3.2 + vec2(uSeed, -t * 3.0));
    float n2 = fbm(p * 7.0 + vec2(-uSeed, -t * 5.0));

    // Şapka: yükselip genişleyen, altı içe kıvrık elips
    float capY = mix(-0.55, 0.42, rise);
    float capR = mix(0.16, 0.66, grow);
    vec2 q = vec2(p.x, (p.y - capY) * mix(1.2, 1.75, grow));
    float dc = length(q) / capR + (n - 0.5) * 0.55 + (n2 - 0.5) * 0.18;
    float cap = 1.0 - smoothstep(0.72, 1.0, dc);
    // Şapkanın altındaki girdap halkası
    float roll = 1.0 - smoothstep(0.0, 0.35, abs(length(vec2(abs(p.x) - capR * 0.55, (p.y - capY + capR * 0.28) * 1.6)) - capR * 0.22) / capR);
    cap = max(cap, roll * 0.85 * grow);

    // Sap: tabana doğru genişler, gürültüyle dalgalanır
    float stemW = 0.085 + 0.05 * n + 0.16 * smoothstep(-0.35, -1.0, p.y);
    float stem = (1.0 - smoothstep(0.65, 1.0, abs(p.x + (n2 - 0.5) * 0.05) / stemW)) * step(p.y, capY) * rise;

    // Taban: yere yayılan toz ve ateş eteği
    float skirtW = 0.25 + 0.7 * smoothstep(0.0, 0.4, t);
    float skirt = 1.0 - smoothstep(0.55, 1.0, length(vec2(p.x / skirtW, (p.y + 0.93) / (0.10 + 0.08 * n))));

    float body = max(cap, max(stem, skirt * 0.9));
    float heat = 1.0 - smoothstep(0.18, 0.72, t);
    float core = 1.0 - smoothstep(0.0, 0.85, dc);
    // Sıcak çekirdek beyaz-sarı, kenarlar turuncu-kızıl; soğudukça kurum rengi
    vec3 fire = mix(vec3(0.85, 0.16, 0.03), vec3(2.6, 2.0, 1.1), pow(core, 0.8) * heat + 0.25 * n2 * heat);
    vec3 smoke = mix(vec3(0.07, 0.06, 0.06), vec3(0.46, 0.41, 0.36), n) * (0.55 + 0.7 * clamp(p.y - capY + 0.45, 0.0, 1.0));
    vec3 col = mix(smoke, fire, clamp(heat * (0.55 + 0.9 * core), 0.0, 1.0));
    // Soğuyan bulutun içinde hâlâ kızaran damarlar
    col += vec3(2.2, 0.6, 0.1) * pow(n2, 2.2) * (1.0 - smoothstep(0.4, 0.95, t)) * body;
    // İlk an: her şeyi yutan beyaz parlama + hale
    float flash = (1.0 - smoothstep(0.0, 0.07, t)) * (1.0 - smoothstep(0.0, 0.98, length(p)));
    float halo = (1.0 - smoothstep(0.0, 0.3, t)) * (1.0 - smoothstep(0.2, 0.95, length(p - vec2(0.0, capY * 0.5)))) * 0.5;
    col += vec3(3.5) * flash + vec3(1.8, 1.0, 0.4) * halo;
    float fade = 1.0 - smoothstep(0.72, 1.0, t);
    float a = max(max(body * fade, flash), halo);
    // Dörtgenin kenarında tam saydamlığa in (aksi halde parlama kare olarak görünür)
    a *= 1.0 - smoothstep(0.78, 1.0, max(abs(p.x), abs(p.y)));
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;

// Yerde yayılan şok dalgası halkası + ısı parlaması
const SHOCK_FRAG = /* glsl */ `
  uniform float uT; // 0..1
  varying vec2 vUv;
  void main() {
    float r = length(vUv * 2.0 - 1.0);
    float front = mix(0.05, 0.95, sqrt(uT));
    float ring = (1.0 - smoothstep(0.0, 0.07, abs(r - front))) * (1.0 - uT);
    float scorch = (1.0 - smoothstep(0.0, front, r)) * (1.0 - smoothstep(0.0, 0.5, uT)) * 0.55;
    float a = max(ring * 0.9, scorch);
    if (a < 0.01 || r > 1.0) discard;
    gl_FragColor = vec4(mix(vec3(1.6, 0.6, 0.15), vec3(2.2, 2.0, 1.6), ring), a);
    #include <colorspace_fragment>
  }
`;
const SHOCK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function scarTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grad.addColorStop(0, 'rgba(8,6,5,0.9)');
  grad.addColorStop(0.5, 'rgba(30,18,10,0.65)');
  grad.addColorStop(1, 'rgba(60,30,10,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

export function cellCenter(cell: number): [number, number] {
  const x = cell % NAV_W;
  const y = Math.floor(cell / NAV_W);
  return [((x + 0.5) / NAV_W) * 360 - 180, 90 - ((y + 0.5) / NAV_H) * 180];
}

export class NukeLayer {
  readonly group = new THREE.Group();
  private readonly scars: THREE.InstancedMesh;
  private readonly blasts: {
    mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
    shock: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
    start: number;
  }[] = [];
  private readonly m = new THREE.Matrix4();
  private key = '';

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ map: scarTexture(), transparent: true, depthTest: false, depthWrite: false });
    this.scars = new THREE.InstancedMesh(geo, mat, 300);
    this.scars.count = 0;
    this.scars.frustumCulled = false;
    this.scars.renderOrder = 2;
    this.group.add(this.scars);
  }

  /** Kalıcı izler (vurulan hücreler). */
  setScars(cells: number[]) {
    const key = cells.join();
    if (key === this.key) return;
    this.key = key;
    const n = Math.min(cells.length, 300);
    for (let i = 0; i < n; i++) {
      const [lon, lat] = cellCenter(cells[i]);
      this.m.makeScale(1.6, 1, 1.6);
      this.m.setPosition(lon, this.heightAt(lon, -lat) + 0.02, -lat);
      this.scars.setMatrixAt(i, this.m);
    }
    this.scars.count = n;
    this.scars.instanceMatrix.needsUpdate = true;
  }

  /** Patlama canlandırması başlat. */
  blast(cell: number, now: number) {
    const [lon, lat] = cellCenter(cell);
    const mat = new THREE.ShaderMaterial({
      vertexShader: BLAST_VERT,
      fragmentShader: BLAST_FRAG,
      uniforms: { uT: { value: 0 }, uSize: { value: 1 }, uSeed: { value: Math.random() * 50 } },
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    mesh.position.set(lon, this.heightAt(lon, -lat), -lat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 30;
    const shock = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      new THREE.ShaderMaterial({
        vertexShader: SHOCK_VERT,
        fragmentShader: SHOCK_FRAG,
        uniforms: { uT: { value: 0 } },
        transparent: true,
        depthTest: false,
        depthWrite: false,
      }),
    );
    shock.position.set(lon, this.heightAt(lon, -lat) + 0.03, -lat);
    shock.frustumCulled = false;
    shock.renderOrder = 4;
    this.group.add(shock, mesh);
    this.blasts.push({ mesh, shock, start: now });
  }

  /** Etkin patlama var mı (kare yeniden çizilmeli). */
  update(now: number, distance: number): boolean {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      const t = (now - b.start) / BLAST_SECONDS;
      if (t >= 1) {
        this.group.remove(b.mesh, b.shock);
        b.mesh.geometry.dispose();
        b.mesh.material.dispose();
        b.shock.geometry.dispose();
        b.shock.material.dispose();
        this.blasts.splice(i, 1);
        continue;
      }
      b.mesh.material.uniforms.uT.value = t;
      // Uzaktan da görülsün: boyut kamera uzaklığıyla büyür
      b.mesh.material.uniforms.uSize.value = Math.max(4, distance * 0.24);
      // Şok dalgası: ilk saniyelerde yerde hızla yayılır
      const st = Math.min(1, (now - b.start) / SHOCK_SECONDS);
      b.shock.material.uniforms.uT.value = st;
      b.shock.scale.setScalar(Math.max(8, distance * 0.5));
      b.shock.visible = st < 1;
    }
    return this.blasts.length > 0;
  }

  dispose() {
    this.scars.geometry.dispose();
    (this.scars.material as THREE.Material).dispose();
    for (const b of this.blasts) {
      b.mesh.geometry.dispose();
      b.mesh.material.dispose();
      b.shock.geometry.dispose();
      b.shock.material.dispose();
    }
  }
}
