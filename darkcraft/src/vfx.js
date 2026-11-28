// Vuruş efektleri: kılıç yayı, yere yayılan şok halkası, büyü patlaması.
import * as THREE from 'three';

const arcGeo = (() => {
  // Ucuna doğru incelen hilal: renk köşelerde sönümlenir (vertex alfa yerine renk → additive)
  const g = new THREE.RingGeometry(0.55, 1.0, 28, 2, -1.15, 2.3);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), a = Math.atan2(y, x), r = Math.hypot(x, y);
    const k = Math.pow(Math.max(0, 1 - Math.abs(a) / 1.15), 0.7) * Math.pow((r - 0.55) / 0.45, 1.4);
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
})();
const ringGeo = (() => {
  const g = new THREE.RingGeometry(0.8, 1.0, 64, 1);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getY(i)), k = (r - 0.8) / 0.2; col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.rotateX(-Math.PI / 2);
  return g;
})();

export class VFX {
  constructor(scene, fx) {
    this.scene = scene; this.fx = fx; this.items = [];
  }
  mat(color, k) {
    return new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  }

  /** Kılıç/balta yayı: hedef noktasında, saldırı yönüne dik parlayan hilal. */
  slash(at, dirX, dirZ, color, size = 1.1, life = 0.22) {
    const m = new THREE.Mesh(arcGeo, this.mat(color, 3));
    m.position.copy(at);
    m.rotation.order = 'YXZ';
    m.rotation.y = Math.atan2(dirX, dirZ) + Math.PI / 2;
    m.rotation.x = (Math.random() - 0.5) * 0.9;
    m.rotation.z = (Math.random() - 0.5) * 1.6;
    m.renderOrder = 13;
    this.scene.add(m);
    this.items.push({ m, t: 0, life, s0: size * 0.55, s1: size * 1.25, kind: 'arc' });
  }

  /** Yerde genişleyen şok halkası (ağır vuruş, patlama, yetenek). */
  ring(at, color, radius = 2.5, life = 0.45) {
    const m = new THREE.Mesh(ringGeo, this.mat(color, 2.6));
    m.position.set(at.x, at.y + 0.08, at.z);
    m.renderOrder = 12;
    this.scene.add(m);
    this.items.push({ m, t: 0, life, s0: 0.15, s1: radius, kind: 'ring' });
  }

  /** Vuruş kıvılcımı + kan/öz sıçraması + kısa ışık. */
  impact(at, color, { heavy = false, gore = 0x7a1a2a, light = true } = {}) {
    const fx = this.fx;
    fx.burst(at, 0xfff2d0, { count: heavy ? 18 : 9, speed: heavy ? 7 : 5, size: 0.08, life: 0.22, gravity: 6, drag: 2, intensity: 2.2 });
    fx.burst(at, color, { count: heavy ? 22 : 10, speed: heavy ? 4.5 : 3, size: heavy ? 0.3 : 0.2, life: 0.32, gravity: 0 });
    fx.burst(at, gore, { count: heavy ? 16 : 8, speed: 3.2, size: 0.12, life: 0.6, gravity: 11, up: 0.8, intensity: 0.8 });
    if (light) fx.flash(at, color, heavy ? 26 : 12, heavy ? 0.22 : 0.14, heavy ? 7 : 5);
  }

  /** Büyü patlaması: parlak çekirdek + halka + duman. */
  blast(at, color, radius = 2) {
    const fx = this.fx;
    fx.burst(at, color, { count: 40, speed: 5 * radius / 2, size: 0.36, life: 0.55, gravity: -0.5, up: 0.6 });
    fx.burst(at, 0xffffff, { count: 12, speed: 2, size: 0.5, life: 0.18, gravity: 0, intensity: 2.5 });
    fx.burst(at, 0x1a1412, { count: 10, speed: 1.4, size: 1.1, life: 1.2, gravity: -0.8, smoke: true, alpha: 0.5 });
    fx.flash(at, color, 60, 0.35, radius * 5);
    this.ring({ x: at.x, y: at.y - 0.7, z: at.z }, color, radius * 1.3, 0.5);
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      const k = Math.min(1, it.t / it.life), e = 1 - Math.pow(1 - k, 3);
      it.m.scale.setScalar(it.s0 + (it.s1 - it.s0) * e);
      it.m.material.opacity = 1 - k * k;
      if (k >= 1) { this.scene.remove(it.m); it.m.material.dispose(); this.items.splice(i, 1); }
    }
  }
  clear() { for (const it of this.items) { this.scene.remove(it.m); it.m.material.dispose(); } this.items = []; }
}
