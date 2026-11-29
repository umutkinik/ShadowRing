// Birinci şahıs komutan: savaşa içeriden katıl.
// WASD yürü · fare bak · sol tık kılıç · sağ tık ateş topu · E şok dalgası · Shift koş
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const V = new THREE.Vector3(), V2 = new THREE.Vector3(), FWD = new THREE.Vector3();
const EYE = 1.62;

function swordMesh() {
  const steel = new THREE.MeshStandardMaterial({ color: 0xd4d8e0, metalness: 0.75, roughness: 0.3, emissive: 0x1a1612 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a1f18, metalness: 0.2, roughness: 0.8 });
  const gold = new THREE.MeshStandardMaterial({ color: 0x9a7a3a, metalness: 0.9, roughness: 0.35 });
  const blade = new THREE.BoxGeometry(0.06, 0.9, 0.012); blade.translate(0, 0.55, 0);
  const tip = new THREE.ConeGeometry(0.043, 0.16, 4); tip.rotateY(Math.PI / 4); tip.scale(1, 1, 0.28); tip.translate(0, 1.08, 0);
  const fuller = new THREE.BoxGeometry(0.012, 0.75, 0.016); fuller.translate(0, 0.5, 0);
  const g = new THREE.Group();
  const b = new THREE.Mesh(mergeGeometries([blade, tip]), steel), f = new THREE.Mesh(fuller, new THREE.MeshStandardMaterial({ color: 0x6a6e78, metalness: 1, roughness: 0.4 }));
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.045), gold); guard.position.y = 0.1;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.025, 0.2, 8), dark); grip.position.y = -0.01;
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.035, 10, 8), gold); pommel.position.y = -0.12;
  g.add(b, f, guard, grip, pommel);
  g.traverse(o => { if (o.isMesh) { o.renderOrder = 50; o.frustumCulled = false; } });
  return g;
}

export class Player {
  constructor(battle, world, fx, audio, hooks) {
    this.b = battle; this.world = world; this.fx = fx; this.audio = audio; this.hooks = hooks;
    this.pos = new THREE.Vector3(); this.yaw = 0; this.pitch = -0.08;
    this.alive = false; this.def = { taunt: false, flying: false }; this.height = 1.8;
    this.keys = new Set(); this.cd = { sword: 0, bolt: 0, wave: 0 };
    this.swing = 1; this.bob = 0; this.bolts = []; this.respawn = 0;
    this.sword = swordMesh();
    this.hand = new THREE.Group(); this.hand.add(this.sword);
    this.hand.position.set(0.36, -0.46, -0.62); this.sword.scale.setScalar(0.85);
    this.light = new THREE.PointLight(0xffb070, 0, 6, 2);
    this.hand.add(this.light);
  }
  center(out) { return out.copy(this.pos).setY(this.pos.y + 1.1); }

  setup(fight) {
    this.maxHp = 260 + fight * 25; this.hp = this.maxHp;
    this.dmg = 26 + fight * 3.2;
    this.alive = true; this.respawn = 0;
    this.spawnPoint();
  }
  spawnPoint() {
    // ordunun arkasında, kale kapısının önünde doğ (birliklerin içinde değil)
    const P = this.world.path, s = P.sample(P.length - 2.2, {});
    this.pos.set(s.x, 0, s.z);
    this.yaw = Math.atan2(-s.dx, -s.dz) + Math.PI; // düşmanlara (yolun başına) bak
    this.pitch = -0.12;
  }

  attach(camera) {
    camera.add(this.hand);
    if (!camera.parent) this.world.scene.add(camera);
  }
  detach(camera) { camera.remove(this.hand); }

  forward(out) { return out.set(-Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), -Math.cos(this.yaw) * Math.cos(this.pitch)); }

  look(dx, dy) {
    this.yaw -= dx * 0.0024;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy * 0.0024, -1.2, 1.0);
  }

  // ---------- yetenekler ----------
  attackSword() {
    if (!this.alive || this.cd.sword > 0) return;
    this.cd.sword = 0.42; this.swing = 0;
    this.audio.play('arrow', 0.35, 0.6);
    // ileri koni: 2.6 birim, ±60°
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    let hits = 0;
    setTimeout(() => {
      for (const e of [...this.b.enemies]) {
        if (!e.alive) continue;
        const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z, d = Math.hypot(dx, dz), reach = 2.6 + (e.def.boss || e.def.elite ? 0.9 : 0);
        if (d > reach || (dx * fx + dz * fz) / (d || 1) < 0.45) continue;
        if (e.def.flying && e.pos.y - this.pos.y > 2.2 && this.pitch < 0.35) continue;
        const crit = Math.random() < 0.15, dmg = this.dmg * (crit ? 2.2 : 1), c = e.center(V);
        const dealt = e.damage(dmg, 'physical', 0.3);
        this.b.vfx.slash(c, -fz, fx, crit ? 0xffe08a : 0xffb070, crit ? 2 : 1.5, 0.24);
        this.b.vfx.impact(c, 0xffc080, { heavy: crit, gore: 0x5a1a7a });
        this.hooks.floatText(c, Math.round(dealt) + (crit ? '!' : ''), crit ? 'crit' : 'dmg');
        if (!e.def.boss) e.dist = Math.max(0, e.dist - 0.5); // geri savrulma
        hits++;
      }
      if (hits) { this.audio.play('hit', 0.6, 0.8 + Math.random() * 0.3); this.world.shake = Math.max(this.world.shake, 0.1 + hits * 0.03); this.hooks.hitmark(); }
    }, 110);
  }

  castBolt() {
    if (!this.alive || this.cd.bolt > 0) return;
    this.cd.bolt = 1.1;
    const dir = this.forward(new THREE.Vector3());
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.6, 0.4) }));
    const cam = this.world.camera;
    m.position.copy(cam.position).addScaledVector(dir, 0.8).add(V.set(0.18, -0.15, 0).applyQuaternion(cam.quaternion));
    this.world.scene.add(m);
    this.bolts.push({ m, dir, t: 0 });
    this.audio.play('flame', 0.5, 1.3);
    this.light.intensity = 6; setTimeout(() => { this.light.intensity = 0; }, 90);
  }

  shockwave() {
    if (!this.alive || this.cd.wave > 0) return;
    this.cd.wave = 8;
    const at = V2.copy(this.pos).setY(this.pos.y + 0.6);
    this.b.vfx.blast(at, 0xff7a2a, 2.4);
    this.b.vfx.ring(this.pos, 0xffc080, 6, 0.6);
    this.audio.play('quake', 0.8, 1.2); this.audio.play('roar', 0.3, 1.6);
    this.world.shake = 0.6;
    for (const e of [...this.b.enemies]) {
      const d = Math.hypot(e.pos.x - this.pos.x, e.pos.z - this.pos.z);
      if (d > 4.2 || e.def.flying) continue;
      const dealt = e.damage(this.dmg * 2.2, 'magic');
      this.hooks.floatText(e.center(V), Math.round(dealt), 'dmg');
      if (!e.def.boss) e.dist = Math.max(0, e.dist - 2.2);
      e.slowT = 2; e.slowF = 0.4;
    }
  }

  damage(n) {
    if (!this.alive) return;
    this.hp -= n;
    this.world.damage = Math.min(1, this.world.damage + 0.45);
    this.world.shake = Math.max(this.world.shake, 0.18);
    this.audio.play('hit', 0.5, 0.6);
    if (this.hp <= 0) {
      this.alive = false; this.hp = 0; this.respawn = 6;
      this.hooks.died();
    }
  }

  update(dt) {
    for (const k in this.cd) this.cd[k] = Math.max(0, this.cd[k] - dt);
    // ateş topları
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i]; b.t += dt;
      const step = 24 * dt, from = V.copy(b.m.position);
      b.m.position.addScaledVector(b.dir, step);
      this.fx.puff(b.m.position, 0xff7a22, 0.35, 0.3, { jitter: 0.25 });
      let hit = null;
      for (const e of this.b.enemies) {
        if (!e.alive) continue;
        const c = e.center(V2), r = Math.max(0.7, e.height * 0.35);
        // parça-nokta uzaklığı
        const ab = FWD.copy(b.m.position).sub(from), t = THREE.MathUtils.clamp(c.clone().sub(from).dot(ab) / ab.lengthSq(), 0, 1);
        if (from.clone().addScaledVector(ab, t).distanceTo(c) < r) { hit = e; break; }
      }
      const ground = this.world.heightAt(b.m.position.x, b.m.position.z);
      if (hit || b.m.position.y < ground || b.t > 1.6) {
        const at = b.m.position.clone();
        this.b.vfx.blast(at, 0xff6a1a, 1.2);
        this.audio.play('hit', 0.6, 0.5);
        for (const e of [...this.b.enemies]) {
          const d = e.center(V2).distanceTo(at);
          if (d > 1.8) continue;
          const dealt = e.damage(this.dmg * (e === hit ? 1.4 : 0.7), 'fire');
          this.hooks.floatText(e.center(V2), Math.round(dealt), 'dmg');
        }
        if (hit) this.hooks.hitmark();
        this.world.scene.remove(b.m); b.m.geometry.dispose(); b.m.material.dispose();
        this.bolts.splice(i, 1);
      }
    }
    if (!this.alive) {
      this.respawn -= dt;
      if (this.respawn <= 0) { this.hp = this.maxHp; this.alive = true; this.spawnPoint(); this.hooks.respawned(); }
      return;
    }
    // yürüme
    const k = this.keys, sprint = k.has('ShiftLeft') || k.has('ShiftRight');
    let mx = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0), mz = (k.has('KeyS') ? 1 : 0) - (k.has('KeyW') ? 1 : 0);
    const moving = mx || mz;
    if (moving) {
      const l = Math.hypot(mx, mz); mx /= l; mz /= l;
      const sp = (sprint ? 7.2 : 4.6) * dt, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
      this.pos.x += (mx * c + mz * s) * sp;
      this.pos.z += (-mx * s + mz * c) * sp;
      this.bob += dt * (sprint ? 13 : 9.5);
    }
    // düşmanlara/birliklere girmesin
    for (const o of [...this.b.enemies, ...this.b.heroes]) {
      if (!o.alive) continue;
      const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z, d = Math.hypot(dx, dz), r = 0.55 + (o.def?.boss ? 0.9 : o.def?.elite ? 0.6 : 0.2);
      if (d < r && d > 1e-4) { this.pos.x += dx / d * (r - d); this.pos.z += dz / d * (r - d); }
    }
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -17, 17);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -12, 10);
    this.pos.y = this.world.heightAt(this.pos.x, this.pos.z);
    this.hp = Math.min(this.maxHp, this.hp + dt * 2);
  }

  /** Kamerayı göz hizasına koy + silah salınımı. */
  camera(cam, dt) {
    const bobY = Math.sin(this.bob) * 0.045, bobX = Math.cos(this.bob * 0.5) * 0.03;
    cam.position.set(this.pos.x, this.pos.y + EYE + bobY, this.pos.z);
    cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    // kılıç: bekleme duruşu ↔ sağdan sola savuruş
    this.swing = Math.min(1, this.swing + dt / 0.32);
    const s = this.swing, e = s < 1 ? Math.sin(s * Math.PI) : 0, a = s < 1 ? -1.6 + s * 3.2 : 0;
    this.hand.position.set(0.42 + bobX - e * 0.36, -0.42 + bobY * 0.6 + e * 0.18, -0.7 - e * 0.15);
    this.hand.rotation.set(-0.3 - e * 0.7, 0.2 + a * 0.5, -0.7 + a * 1.1);
  }

  clear() {
    for (const b of this.bolts) { this.world.scene.remove(b.m); b.m.geometry.dispose(); b.m.material.dispose(); }
    this.bolts = []; this.alive = false;
  }
}
