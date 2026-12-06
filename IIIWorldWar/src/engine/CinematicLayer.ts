// Sinematik sahneler: hava harekâtı (filo geçişi + bombardıman) ve nükleer saldırı (balistik /
// hipersonik füze ya da bombardıman uçağı). Sahne haritanın üzerinde, oyunun kendi 3B modelleriyle
// oynar; ne kadar uçak ve hangi taşıyıcının görüneceği saldıran ülkenin envanterinden gelir.

import * as THREE from 'three';
import type { Cinematic } from '../store/simStore';
import { cellCenter } from './NukeLayer';

const RAID_SECONDS = 9.5;
const FLY_START = 0.7;
const FLY_END = 8.2;
const PATH_HALF = 12; // hedefin iki yanında uçuş mesafesi (derece)
const ALTITUDE = 1.15;
const MISSILE_START = 1.3;
const MISSILE_IMPACT = 4.9;
const AFTER_IMPACT = 7.5;
const AFTER_INTERCEPT = 2.8;
const TRAIL_POINTS = 48;
const PLANE_SPEED = (PATH_HALF * 2) / (FLY_END - FLY_START);
const BOMB_FALL = 1.15;
const MISSILE_EASE = 1.15;
const INTERCEPT_AT = 0.7; // önleme: yolun bu oranında

const BILLBOARD_VERT = /* glsl */ `
  uniform float uSize;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    mv.xy += position.xy * uSize;
    gl_Position = projectionMatrix * mv;
  }
`;
// Bomba patlaması: hızla büyüyen ateş topu, ardından yükselen kurum bulutu.
const EXPLOSION_FRAG = /* glsl */ `
  uniform float uT;
  uniform float uSeed;
  uniform vec3 uTint;
  varying vec2 vUv;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float a = 0.5, v = 0.0;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.1 + 9.0; a *= 0.5; }
    return v;
  }
  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float t = uT;
    float n = fbm(p * 3.0 + vec2(uSeed, -t * 2.5));
    float grow = 1.0 - exp(-t * 9.0);
    // Duman yukarı doğru sürüklenir
    vec2 q = p - vec2(0.0, mix(-0.25, 0.3, t));
    float d = length(q * vec2(1.0, mix(1.0, 0.8, t))) / (0.2 + 0.62 * grow) + (n - 0.5) * 0.7;
    float body = 1.0 - smoothstep(0.65, 1.0, d);
    float heat = 1.0 - smoothstep(0.0, 0.42, t);
    float core = 1.0 - smoothstep(0.0, 0.8, d);
    vec3 fire = mix(vec3(0.85, 0.2, 0.04), vec3(1.9, 1.35, 0.7), core) * uTint;
    vec3 smoke = mix(vec3(0.06), vec3(0.34, 0.31, 0.28), n);
    vec3 col = mix(smoke, fire, heat * (0.45 + 0.75 * core));
    float flash = (1.0 - smoothstep(0.0, 0.06, t)) * (1.0 - smoothstep(0.0, 0.55, length(p)));
    col += vec3(1.8, 1.6, 1.3) * flash * uTint;
    float a = max(body * (1.0 - smoothstep(0.55, 1.0, t)), flash);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }
`;
// Füze başlığı / motor parlaması
const GLOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower;
  varying vec2 vUv;
  void main() {
    float r = length(vUv * 2.0 - 1.0);
    float a = pow(max(0.0, 1.0 - r), 2.2) * uPower;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor * (1.0 + 2.0 * a), a);
    #include <colorspace_fragment>
  }
`;
const TRAIL_VERT = /* glsl */ `
  attribute float aAlpha;
  varying float vAlpha;
  void main() {
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const TRAIL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    if (vAlpha < 0.01) discard;
    gl_FragColor = vec4(mix(uColor, vec3(2.4, 2.2, 1.9), vAlpha * vAlpha), vAlpha);
    #include <colorspace_fragment>
  }
`;

/** Kameraya dönük, uca doğru incelen iz şeridi. */
class Trail {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pts: THREE.Vector3[] = [];
  private readonly pos = new Float32Array(TRAIL_POINTS * 2 * 3);
  private readonly alpha = new Float32Array(TRAIL_POINTS * 2);
  private readonly side = new THREE.Vector3();
  private readonly seg = new THREE.Vector3();
  private readonly view = new THREE.Vector3();

  constructor(
    color: THREE.ColorRepresentation,
    private readonly width: number,
  ) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_POINTS - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        vertexShader: TRAIL_VERT,
        fragmentShader: TRAIL_FRAG,
        uniforms: { uColor: { value: new THREE.Color(color) } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 28;
  }

  push(p: THREE.Vector3) {
    this.pts.unshift(p.clone());
    if (this.pts.length > TRAIL_POINTS) this.pts.pop();
  }

  /** `fade` 0..1: tüm izi söndürür (füze yok olduktan sonra). */
  update(camera: THREE.Camera, fade = 1) {
    const n = this.pts.length;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const p = this.pts[Math.min(i, n - 1)];
      if (!p) return;
      const next = this.pts[Math.min(i + 1, n - 1)];
      const prev = this.pts[Math.max(Math.min(i, n - 1) - 1, 0)];
      this.seg.subVectors(prev, next);
      this.view.subVectors(camera.position, p);
      this.side.crossVectors(this.seg, this.view).normalize();
      const k = i >= n ? 0 : 1 - i / TRAIL_POINTS;
      const w = this.width * (0.25 + 0.75 * k);
      this.pos.set([p.x + this.side.x * w, p.y + this.side.y * w, p.z + this.side.z * w], i * 6);
      this.pos.set([p.x - this.side.x * w, p.y - this.side.y * w, p.z - this.side.z * w], i * 6 + 3);
      this.alpha[i * 2] = this.alpha[i * 2 + 1] = k * k * fade;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.aAlpha.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

interface Plane {
  mesh: THREE.Mesh;
  shadow: THREE.Mesh;
  back: number; // liderin gerisinde (derece)
  side: number; // yana kayma
  scale: number;
  drops: number[]; // bomba bırakma anları (sahne saniyesi)
  dead: boolean;
}
interface Bomb {
  mesh: THREE.Mesh;
  start: number;
  from: THREE.Vector3;
  vel: THREE.Vector3;
  fall: number; // düşme süresi
  nuclear: boolean;
}
interface Explosion {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  start: number;
  life: number;
}
interface Missile {
  head: THREE.Mesh;
  glow: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  trail: Trail;
  from: THREE.Vector3;
  to: THREE.Vector3;
  gone: number; // yok olduğu an (0 = uçuyor)
}

export interface CinematicTick {
  done: boolean;
  /** Nükleer başlık bu karede hedefe ulaştı */
  impact: boolean;
  /** Bu karede konvansiyonel bomba patladı (ses için) */
  boom: boolean;
}

export class CinematicLayer {
  readonly group = new THREE.Group();
  /** Kameranın bakacağı nokta (x, z) */
  readonly focus = new THREE.Vector2();
  active = false;
  private spec: Cinematic | null = null;
  private start0 = 0;
  private impacted = false;
  private impactAt = 0;
  private interceptAt = 0;
  private planeGeo: THREE.BufferGeometry;
  private planeMat: THREE.Material | THREE.Material[];
  private readonly shadowMat = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.38, depthWrite: false });
  private readonly bombGeo = new THREE.CapsuleGeometry(0.02, 0.09, 3, 8).rotateZ(Math.PI / 2);
  private readonly bombMat = new THREE.MeshBasicMaterial({ color: 0x1b1d1a });
  private readonly quad = new THREE.PlaneGeometry(1, 1);
  private readonly headGeo = new THREE.ConeGeometry(0.07, 0.42, 10).rotateZ(-Math.PI / 2);
  /** Modelin burnu +X değilse düzeltme açısı (Meshy jetinde burun +Z) */
  private noseYaw = 0;
  private readonly nose = new THREE.Vector3();
  private planes: Plane[] = [];
  private bombs: Bomb[] = [];
  private explosions: Explosion[] = [];
  private missiles: Missile[] = [];
  private interceptor: Missile | null = null;
  private readonly dir = new THREE.Vector2(1, 0);
  private readonly target = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly heightAt: (x: number, z: number) => number) {
    this.planeGeo = fallbackPlane();
    this.planeMat = new THREE.MeshStandardMaterial({ color: 0x6f7a72, roughness: 0.6, metalness: 0.3 });
    this.group.visible = false;
  }

  /** Oyunun hava kanadı modelini kullan (paylaşılır; burada yok edilmez). */
  setPlaneModel(geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], noseYaw = 0) {
    this.planeGeo = geometry;
    this.planeMat = material;
    this.noseYaw = noseYaw;
  }

  begin(spec: Cinematic, now: number) {
    this.clear();
    this.spec = spec;
    this.start0 = now;
    this.impacted = false;
    this.impactAt = 0;
    this.interceptAt = 0;
    this.active = true;
    this.group.visible = true;
    const [lon, lat] = cellCenter(spec.cell);
    this.target.set(lon, this.heightAt(lon, -lat), -lat);
    this.focus.set(lon, -lat);
    this.dir.set(lon - spec.from[0], -lat + spec.from[1]);
    if (this.dir.lengthSq() < 1e-4) this.dir.set(1, 0.25);
    this.dir.normalize();

    if (spec.planes > 0) {
      const heavy = spec.kind === 'nuke';
      for (let i = 0; i < spec.planes; i++) {
        const row = Math.ceil(i / 2);
        const scale = heavy && i === 0 ? 1.7 : 1.05;
        const mesh = new THREE.Mesh(this.planeGeo, this.planeMat);
        const shadow = new THREE.Mesh(this.planeGeo, this.shadowMat);
        mesh.frustumCulled = shadow.frustumCulled = false;
        shadow.renderOrder = 3;
        this.group.add(shadow, mesh);
        this.planes.push({
          mesh,
          shadow,
          back: row * 0.95,
          side: (i % 2 ? -1 : 1) * row * 0.72,
          scale,
          drops: [],
          dead: false,
        });
        // Bomba hedefe düşecek kadar önce bırakılır (yol boyu konum s = −düşüş süresi × hız)
        const p = this.planes[i];
        const count = heavy ? (i === 0 ? 1 : 0) : 2 + (i % 2);
        const s = -BOMB_FALL * PLANE_SPEED + (heavy ? 0 : (i % 3) * 0.3 - 0.3);
        const at = FLY_START + (s + p.back + PATH_HALF) / PLANE_SPEED;
        for (let k = 0; k < count; k++) p.drops.push(at + k * 0.26);
      }
    } else {
      // Balistik füze: birbirine yakın üç başlık · hipersonik: alçaktan tek, hızlı süzülen başlık
      const hyper = spec.delivery === 'hypersonic';
      const count = hyper ? 1 : 3;
      const px = -this.dir.y;
      const pz = this.dir.x;
      for (let i = 0; i < count; i++) {
        const off = (i - (count - 1) / 2) * 1.4;
        const from = new THREE.Vector3(
          this.target.x - this.dir.x * (hyper ? 15 : 9) + px * off,
          this.target.y + (hyper ? 3.2 : 9) + Math.abs(off) * 0.4,
          this.target.z - this.dir.y * (hyper ? 15 : 9) + pz * off,
        );
        const to = this.target.clone().add(new THREE.Vector3(px * off * 0.12, 0, pz * off * 0.12));
        this.missiles.push(this.makeMissile(from, to, hyper ? 0x8fd0ff : 0xffb070));
      }
      if (spec.intercepted) {
        // Başlıkların yolun %70'ine vardığı an (hızlanma eğrisi hesaba katılır)
        this.interceptAt = MISSILE_START + (MISSILE_IMPACT - MISSILE_START) * Math.pow(INTERCEPT_AT, 1 / MISSILE_EASE);
      }
    }
  }

  /** Uçağın sahnenin `t` anındaki konumu. */
  private planeAt(p: Plane, i: number, t: number, out: THREE.Vector3): THREE.Vector3 {
    const s = -PATH_HALF + (t - FLY_START) * PLANE_SPEED - p.back;
    const x = this.target.x + this.dir.x * s - this.dir.y * p.side;
    const z = this.target.z + this.dir.y * s + this.dir.x * p.side;
    const y = this.target.y + ALTITUDE + Math.sin(t * 1.3 + i * 1.7) * 0.05 + (p.scale > 1.2 ? 0.25 : 0);
    return out.set(x, y, z);
  }

  private makeMissile(from: THREE.Vector3, to: THREE.Vector3, color: number): Missile {
    const head = new THREE.Mesh(this.headGeo, new THREE.MeshBasicMaterial({ color: 0xfff4de }));
    const glow = new THREE.Mesh(
      this.quad,
      new THREE.ShaderMaterial({
        vertexShader: BILLBOARD_VERT,
        fragmentShader: GLOW_FRAG,
        uniforms: { uSize: { value: 1.3 }, uColor: { value: new THREE.Color(color) }, uPower: { value: 1 } },
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    glow.renderOrder = 29;
    head.frustumCulled = glow.frustumCulled = false;
    head.visible = glow.visible = false;
    const trail = new Trail(color, 0.11);
    this.group.add(trail.mesh, head, glow);
    return { head, glow, trail, from, to, gone: 0 };
  }

  private explode(at: THREE.Vector3, size: number, now: number, life = 2.6, tint: [number, number, number] = [1, 1, 1]) {
    const mesh = new THREE.Mesh(
      this.quad,
      new THREE.ShaderMaterial({
        vertexShader: BILLBOARD_VERT,
        fragmentShader: EXPLOSION_FRAG,
        uniforms: {
          uT: { value: 0 },
          uSize: { value: size },
          uSeed: { value: Math.random() * 40 },
          uTint: { value: new THREE.Vector3(...tint) },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,
      }),
    );
    mesh.position.copy(at);
    mesh.position.y += size * 0.3;
    mesh.frustumCulled = false;
    mesh.renderOrder = 27;
    this.group.add(mesh);
    this.explosions.push({ mesh, start: now, life });
  }

  update(now: number, camera: THREE.Camera): CinematicTick {
    const out: CinematicTick = { done: false, impact: false, boom: false };
    const spec = this.spec;
    if (!this.active || !spec) return { ...out, done: true };
    const t = now - this.start0;

    // ---- uçaklar
    if (this.planes.length) {
      const u = (t - FLY_START) / (FLY_END - FLY_START);
      const yaw = Math.atan2(-this.dir.y, this.dir.x);
      for (let i = 0; i < this.planes.length; i++) {
        const p = this.planes[i];
        const show = u > 0 && u < 1 && !p.dead;
        p.mesh.visible = p.shadow.visible = show;
        if (!show) continue;
        this.planeAt(p, i, t, p.mesh.position);
        const { x, z } = p.mesh.position;
        p.mesh.rotation.set(0, yaw + this.noseYaw, 0);
        // Hafif yalpa: burun ekseni etrafında
        p.mesh.rotateOnAxis(this.nose.set(Math.cos(this.noseYaw), 0, Math.sin(this.noseYaw)), Math.sin(t * 0.9 + i) * 0.12);
        p.mesh.scale.setScalar(p.scale);
        p.shadow.position.set(x + 0.35, this.heightAt(x, z) + 0.04, z - 0.25);
        p.shadow.rotation.set(0, yaw + this.noseYaw, 0);
        p.shadow.scale.set(p.scale, 0.01, p.scale);
        // Bırakma anları önceden hesaplıdır: kare hızı düşse de bombalar hedefe düşer
        while (p.drops.length && t >= p.drops[0]) {
          const at = p.drops.shift()!;
          const nuclear = spec.kind === 'nuke';
          if (nuclear && spec.intercepted) {
            // Önleme: taşıyıcı uçak hedefe varmadan düşürülür
            p.dead = true;
            p.mesh.visible = p.shadow.visible = false;
            this.explode(p.mesh.position, 2.2, now, 2.4, [0.8, 0.95, 1.4]);
            this.interceptAt = t;
            out.boom = true;
            break;
          }
          const mesh = new THREE.Mesh(this.bombGeo, this.bombMat);
          mesh.scale.setScalar(nuclear ? 2.2 : 1);
          mesh.frustumCulled = false;
          this.group.add(mesh);
          this.bombs.push({
            mesh,
            start: at,
            from: this.planeAt(p, i, at, new THREE.Vector3()),
            vel: new THREE.Vector3(this.dir.x * PLANE_SPEED, 0, this.dir.y * PLANE_SPEED),
            fall: BOMB_FALL,
            nuclear,
          });
        }
      }
    }

    // ---- bombalar
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      const k = (t - b.start) / b.fall;
      const x = b.from.x + b.vel.x * (t - b.start);
      const z = b.from.z + b.vel.z * (t - b.start);
      const ground = this.heightAt(x, z);
      const y = b.from.y - (b.from.y - ground) * k * k;
      if (k >= 1) {
        this.group.remove(b.mesh);
        this.bombs.splice(i, 1);
        this.tmp.set(x, ground, z);
        if (b.nuclear) {
          if (!this.impacted) {
            this.impacted = true;
            this.impactAt = t;
            out.impact = true;
          }
        } else {
          this.explode(this.tmp, 1.5 + Math.random() * 0.9, now);
          out.boom = true;
        }
        continue;
      }
      b.mesh.position.set(x, y, z);
      b.mesh.rotation.set(0, Math.atan2(-b.vel.z, b.vel.x), -Math.min(1.2, k * 1.3), 'YXZ');
    }

    // ---- füzeler
    if (this.missiles.length) {
      const u = THREE.MathUtils.clamp((t - MISSILE_START) / (MISSILE_IMPACT - MISSILE_START), 0, 1);
      const e = Math.pow(u, MISSILE_EASE); // yere yaklaşırken hızlanır
      const cut = spec.intercepted ? INTERCEPT_AT : 1;
      for (const m of this.missiles) {
        if (m.gone) {
          m.trail.update(camera, Math.max(0, 1 - (t - m.gone) / 1.6));
          continue;
        }
        if (t < MISSILE_START) continue;
        this.tmp.lerpVectors(m.from, m.to, Math.min(e, cut));
        m.head.visible = m.glow.visible = true;
        m.head.position.copy(this.tmp);
        m.glow.position.copy(this.tmp);
        m.glow.material.uniforms.uPower.value = 0.75 + 0.25 * Math.sin(t * 40);
        m.head.lookAt(m.to);
        m.head.rotateY(-Math.PI / 2);
        m.trail.push(this.tmp);
        m.trail.update(camera);
        if (e >= cut) {
          m.gone = t;
          m.head.visible = m.glow.visible = false;
          if (spec.intercepted) {
            this.explode(this.tmp, 2.0, now, 2.2, [0.8, 0.95, 1.4]);
            out.boom = true;
          } else if (!this.impacted) {
            this.impacted = true;
            this.impactAt = t;
            out.impact = true;
          }
        }
      }
      // Önleme füzesi: hedeften yükselip başlıkları havada karşılar
      if (spec.intercepted && !this.interceptor && t > MISSILE_START + 0.9) {
        const meet = this.tmp.lerpVectors(this.missiles[0].from, this.missiles[0].to, INTERCEPT_AT).clone();
        const from = this.target.clone().add(new THREE.Vector3(this.dir.x * 2.5, 0, this.dir.y * 2.5));
        this.interceptor = this.makeMissile(from, meet, 0xbfe6ff);
        this.interceptor.gone = -(MISSILE_START + 0.9); // negatif = kalkış anı
      }
      const ic = this.interceptor;
      if (ic) {
        const t0 = Math.abs(Math.min(ic.gone, 0));
        if (ic.gone < 0) {
          const k = THREE.MathUtils.clamp((t - t0) / (this.interceptAt - t0), 0, 1);
          this.tmp.lerpVectors(ic.from, ic.to, k);
          this.tmp.y += Math.sin(k * Math.PI) * 1.2;
          ic.head.visible = ic.glow.visible = true;
          ic.head.position.copy(this.tmp);
          ic.glow.position.copy(this.tmp);
          ic.glow.material.uniforms.uSize.value = 0.7;
          ic.trail.push(this.tmp);
          ic.trail.update(camera);
          if (k >= 1) {
            ic.gone = t;
            ic.head.visible = ic.glow.visible = false;
          }
        } else {
          ic.trail.update(camera, Math.max(0, 1 - (t - ic.gone) / 1.6));
        }
      }
    }

    // ---- patlamalar
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      const k = (now - ex.start) / ex.life;
      if (k >= 1) {
        this.group.remove(ex.mesh);
        ex.mesh.material.dispose();
        this.explosions.splice(i, 1);
        continue;
      }
      ex.mesh.material.uniforms.uT.value = k;
    }

    // ---- bitiş
    if (spec.kind === 'airRaid') out.done = t >= RAID_SECONDS;
    else if (this.impacted) out.done = t >= this.impactAt + AFTER_IMPACT;
    else if (spec.intercepted && this.interceptAt > 0) out.done = t >= this.interceptAt + AFTER_INTERCEPT;
    else out.done = t >= 16; // emniyet
    return out;
  }

  /** Nükleer başlık hedefe ulaştı mı (sahne atlanınca patlama yine de gösterilsin diye). */
  get detonated() {
    return this.impacted;
  }

  end() {
    this.clear();
    this.active = false;
    this.spec = null;
    this.group.visible = false;
  }

  private clear() {
    for (const p of this.planes) this.group.remove(p.mesh, p.shadow);
    for (const b of this.bombs) this.group.remove(b.mesh);
    for (const e of this.explosions) {
      this.group.remove(e.mesh);
      e.mesh.material.dispose();
    }
    for (const m of [...this.missiles, ...(this.interceptor ? [this.interceptor] : [])]) {
      this.group.remove(m.head, m.glow, m.trail.mesh);
      (m.head.material as THREE.Material).dispose();
      m.glow.material.dispose();
      m.trail.dispose();
    }
    this.planes = [];
    this.bombs = [];
    this.explosions = [];
    this.missiles = [];
    this.interceptor = null;
  }

  dispose() {
    this.clear();
    this.shadowMat.dispose();
    this.bombGeo.dispose();
    this.bombMat.dispose();
    this.quad.dispose();
    this.headGeo.dispose();
  }
}

/** Model yüklenemediyse kullanılan basit jet (ön yüz +X, taban y≈0). */
function fallbackPlane(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.42, 0);
  s.lineTo(0.05, 0.07);
  s.lineTo(-0.12, 0.34);
  s.lineTo(-0.24, 0.34);
  s.lineTo(-0.2, 0.08);
  s.lineTo(-0.34, 0.06);
  s.lineTo(-0.42, 0.18);
  s.lineTo(-0.42, -0.18);
  s.lineTo(-0.34, -0.06);
  s.lineTo(-0.2, -0.08);
  s.lineTo(-0.24, -0.34);
  s.lineTo(-0.12, -0.34);
  s.lineTo(0.05, -0.07);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false });
  g.rotateX(Math.PI / 2);
  g.translate(0, 0.05, 0);
  return g;
}
