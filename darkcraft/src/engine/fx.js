import * as THREE from 'three';

const VERT = /* glsl */`
attribute float size;
attribute vec4 pcolor;
varying vec4 vColor;
uniform float uScale;
void main() {
  vColor = pcolor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float z = -mv.z;
  // kameranın dibindeki parçacık ekranı kaplamasın: yakında sönümle, boyutu sınırla
  vColor.a *= smoothstep(0.35, 1.3, z);
  gl_PointSize = min(size * uScale / max(0.1, z), 220.0);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
varying vec4 vColor;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = smoothstep(1.0, 0.15, r);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

/** CPU güdümlü yumuşak nokta parçacıkları (ateş/büyü için eklemeli, duman/toz için normal karışım). */
class ParticleLayer {
  constructor(scene, max, additive) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4);
    this.size = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.rgb = new Float32Array(max * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: { uScale: { value: 600 } },
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 11 : 10;
    scene.add(this.points);
    this.cursor = 0;
  }

  spawn(x, y, z, vx, vy, vz, r, g, b, a, life, s0, s1, grav, drag) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.rgb[i * 3] = r; this.rgb[i * 3 + 1] = g; this.rgb[i * 3 + 2] = b;
    this.a0[i] = a; this.life[i] = life; this.maxLife[i] = life;
    this.s0[i] = s0; this.s1[i] = s1; this.grav[i] = grav; this.drag[i] = drag;
  }

  update(dt) {
    const { pos, vel, life, maxLife, col, size, rgb } = this;
    for (let i = 0; i < this.max; i++) {
      if (life[i] <= 0) { if (size[i] !== 0) size[i] = 0; continue; }
      life[i] -= dt;
      const k = Math.max(0, life[i] / maxLife[i]); // 1 → 0
      const d = Math.max(0, 1 - this.drag[i] * dt);
      vel[i * 3] *= d; vel[i * 3 + 1] = vel[i * 3 + 1] * d - this.grav[i] * dt; vel[i * 3 + 2] *= d;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      size[i] = life[i] > 0 ? this.s1[i] + (this.s0[i] - this.s1[i]) * k : 0;
      const fade = Math.min(1, k * 2.2) * Math.min(1, (1 - k) * 12 + 0.25);
      col[i * 4] = rgb[i * 3]; col[i * 4 + 1] = rgb[i * 3 + 1]; col[i * 4 + 2] = rgb[i * 3 + 2];
      col[i * 4 + 3] = this.a0[i] * fade;
    }
    const g = this.points.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.pcolor.needsUpdate = true;
    g.attributes.size.needsUpdate = true;
  }

  clear() { this.life.fill(0); this.size.fill(0); }
}

const _c = new THREE.Color();

export class FX {
  constructor(scene) {
    this.scene = scene;
    this.glow = new ParticleLayer(scene, 3500, true);
    this.smoke = new ParticleLayer(scene, 1500, false);
    // Sabit ışık havuzu — ışık sayısı değişmez, shader yeniden derlenmez
    this.lights = [];
    for (let i = 0; i < 5; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 12, 1.8);
      l.userData = { t: 0, dur: 0, peak: 0, follow: null };
      scene.add(l);
      this.lights.push(l);
    }
  }

  setViewport(height, fov) {
    const s = height / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    this.glow.mat.uniforms.uScale.value = s;
    this.smoke.mat.uniforms.uScale.value = s;
  }

  /** Küresel patlama. opts: count, speed, size, life, gravity, up, drag, smoke, alpha, intensity */
  burst(p, color, opts = {}) {
    const { count = 12, speed = 2.5, size = 0.25, life = 0.45, gravity = 3, up = 0.6, drag = 1.5,
      smoke = false, alpha = 1, intensity = 1.6, sizeEnd = smoke ? size * 2.2 : 0.02, spread = 0.1 } = opts;
    const layer = smoke ? this.smoke : this.glow;
    _c.set(color);
    const k = smoke ? 1 : intensity;
    for (let i = 0; i < count; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      const sp = speed * (0.35 + Math.random() * 0.65);
      const vx = Math.sin(ph) * Math.cos(th) * sp, vz = Math.sin(ph) * Math.sin(th) * sp;
      const vy = Math.abs(Math.cos(ph)) * sp * (0.4 + up) + up;
      const v = 0.8 + Math.random() * 0.4;
      layer.spawn(
        p.x + (Math.random() - 0.5) * spread, p.y + (Math.random() - 0.5) * spread, p.z + (Math.random() - 0.5) * spread,
        vx, vy, vz, _c.r * k * v, _c.g * k * v, _c.b * k * v, alpha,
        life * (0.6 + Math.random() * 0.6), size * (0.7 + Math.random() * 0.6), sizeEnd, gravity, drag);
    }
  }

  /** Hareketli nesnenin arkasında iz bırakmak için tek parçacık. */
  puff(p, color, size = 0.2, life = 0.35, opts = {}) {
    const { smoke = false, intensity = 1.5, alpha = 0.9, rise = 0.2, jitter = 0.25, gravity = 0 } = opts;
    const layer = smoke ? this.smoke : this.glow;
    _c.set(color);
    const k = smoke ? 1 : intensity;
    layer.spawn(p.x, p.y, p.z, (Math.random() - 0.5) * jitter, rise + (Math.random() - 0.5) * jitter, (Math.random() - 0.5) * jitter,
      _c.r * k, _c.g * k, _c.b * k, alpha, life, size, smoke ? size * 2.4 : 0.02, gravity, 0.8);
  }

  /** Kısa süreli nokta ışığı (patlama, şimşek). follow verilirse nesneyi izler. */
  flash(p, color, intensity = 20, dur = 0.25, range = 10, follow = null) {
    let best = this.lights[0];
    for (const l of this.lights) {
      if (l.userData.t <= 0) { best = l; break; }
      if (l.userData.t < best.userData.t) best = l;
    }
    best.color.set(color);
    best.position.set(p.x, p.y, p.z);
    best.distance = range;
    best.userData = { t: dur, dur, peak: intensity, follow };
    best.intensity = intensity;
    return best;
  }

  update(dt) {
    this.glow.update(dt);
    this.smoke.update(dt);
    for (const l of this.lights) {
      const u = l.userData;
      if (u.t <= 0) { l.intensity = 0; continue; }
      u.t -= dt;
      if (u.follow) {
        if (u.follow.parent) { u.follow.getWorldPosition(l.position); l.position.y += 0.6; u.t = Math.max(u.t, 0.05); }
        else u.follow = null;
      }
      l.intensity = u.follow ? u.peak : u.peak * Math.max(0, u.t / u.dur);
    }
  }

  clear() {
    this.glow.clear(); this.smoke.clear();
    for (const l of this.lights) { l.userData.t = 0; l.userData.follow = null; l.intensity = 0; }
  }
}
