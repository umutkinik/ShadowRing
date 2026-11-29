import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { instantiate, getModel } from './engine/assets.js';
import { UNITS, ENEMIES, STAR_MULT } from './data.js';
import { heroWalkClip, inPlace, rigMaterials, GAIT } from './anim.js';
import { VFX } from './vfx.js';

const V = new THREE.Vector3(), V2 = new THREE.Vector3();
const d2 = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function disposeSkinned(obj) { obj.traverse(o => { if (o.isSkinnedMesh) o.skeleton.dispose(); }); }

// ---------- mermiler ----------
function colored(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo, c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g;
}
function shaftGeo(len, r, tipLen, tipR, wood, steel, fletch) {
  const parts = [];
  const s = new THREE.CylinderGeometry(r, r, len, 6); s.rotateX(Math.PI / 2); parts.push(colored(s, wood));
  const t = new THREE.ConeGeometry(tipR, tipLen, 6); t.rotateX(Math.PI / 2); t.translate(0, 0, len / 2 + tipLen / 2); parts.push(colored(t, steel));
  if (fletch) for (let i = 0; i < 3; i++) { const f = new THREE.BoxGeometry(0.004, 0.07, 0.14); f.translate(0, 0.04, -len / 2 + 0.08); f.rotateZ(i * 2.094); parts.push(colored(f, fletch)); }
  return mergeGeometries(parts);
}
let PROJ = null;
function projAssets() {
  if (PROJ) return PROJ;
  const std = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.5 });
  PROJ = {
    arrow: { geo: shaftGeo(0.75, 0.014, 0.09, 0.03, 0x6b4a2a, 0x9aa0aa, 0xe8e2d0), mat: std, arc: 0.1 },
    stone: { geo: new THREE.IcosahedronGeometry(0.085, 1), mat: new THREE.MeshStandardMaterial({ color: 0x77736a, roughness: 0.9 }), arc: 0.2 },
    bolt: { geo: new THREE.SphereGeometry(0.13, 12, 8), glow: true, arc: 0 },
    glowMat: new Map(),
    glowFor(hex) {
      if (!this.glowMat.has(hex)) this.glowMat.set(hex, new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(3.2) }));
      return this.glowMat.get(hex);
    },
  };
  return PROJ;
}

// ---------- can çubukları ----------
const barBg = new THREE.SpriteMaterial({ color: 0x0c0a10, depthTest: false, transparent: true, opacity: 0.85, toneMapped: false });
const barMat = { hero: new THREE.SpriteMaterial({ color: 0x4fd06a, depthTest: false, toneMapped: false }), enemy: new THREE.SpriteMaterial({ color: 0xd93a2e, depthTest: false, toneMapped: false }) };
class Bar {
  constructor(group, w, kind) {
    this.w = w; this.group = group;
    this.bg = new THREE.Sprite(barBg); this.bg.scale.set(w + 0.08, 0.15, 1);
    this.fill = new THREE.Sprite(barMat[kind]); this.fill.center.set(0, 0.5);
    this.bg.renderOrder = 30; this.fill.renderOrder = 31;
    this.bg.visible = this.fill.visible = false;
    group.add(this.bg, this.fill);
  }
  update(pos, y, k, right, allow = true) {
    const show = allow && k < 0.999 && k > 0;
    this.bg.visible = this.fill.visible = show;
    if (!show) return;
    this.bg.position.set(pos.x, y, pos.z);
    this.fill.scale.set(this.w * k, 0.09, 1);
    this.fill.position.set(pos.x - right.x * this.w / 2, y - right.y * this.w / 2, pos.z - right.z * this.w / 2);
  }
  dispose() { this.group.remove(this.bg, this.fill); }
}

// ---------- kahraman birliği ----------
class Hero {
  constructor(b, unit, home) {
    this.b = b; this.unit = unit; this.def = UNITS[unit.hero];
    const m = b.mods, star = unit.star, mult = STAR_MULT[star - 1];
    this.ranged = this.def.role === 'ranged';
    this.maxHp = this.def.hp * mult * m.hp; this.hp = this.maxHp;
    this.dmg = this.def.dmg * mult * (this.ranged ? m.ranged : m.melee);
    this.range = this.def.range + (this.ranged ? m.rangeBonus : 0);
    this.home = home.clone(); this.pos = home.clone();
    this.alive = true; this.cd = Math.random() * 0.5; this.target = null; this.healT = 2 + Math.random();
    this.obj = instantiate(unit.hero, { height: 1.4 * (1 + 0.16 * (star - 1)) });
    this.height = this.obj.userData.height;
    this.obj.position.copy(this.pos);
    this.obj.rotation.y = Math.PI / 2 + b.faceYaw;
    const md = getModel(unit.hero), atk = getModel(unit.hero + '_attack');
    this.rig = rigMaterials(this.obj, 0);
    this.mixer = new THREE.AnimationMixer(this.obj.userData.inner);
    this.idle = this.mixer.clipAction(md.animations[0]); this.idle.play();
    this.walkA = this.mixer.clipAction(heroWalkClip()); this.walkA.setEffectiveWeight(0); this.walkA.play();
    this.walkA.time = Math.random() * 1;
    this.mixer.update(Math.random() * 3);
    if (atk?.animations[0]) { this.attack = this.mixer.clipAction(atk.animations[0]); this.attack.setEffectiveWeight(0); this.attack.play(); }
    this.atkT = 0; this.wW = 0; this.aW = 0;
    if (star > 1) { // yıldız halkası
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.55, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(star === 2 ? 0xffc94a : 0xc77dff).multiplyScalar(2.2), transparent: true, opacity: 0.8, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2; ring.position.y = 0.05; ring.userData.ownGeo = true;
      this.obj.add(ring); this.ring = ring;
    }
    this.bar = new Bar(b.hud, 0.85, 'hero');
    b.scene.add(this.obj);
  }
  center(out) { return out.copy(this.pos).setY(this.pos.y + this.height * 0.55); }

  moveTo(p, stop, dt) {
    const dx = p.x - this.pos.x, dz = p.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d <= stop) return true;
    const s = Math.min(d - stop, this.def.speed * dt);
    this.pos.x += dx / d * s; this.pos.z += dz / d * s;
    this.face(dx, dz, dt);
    this.walk = 1;
    return false;
  }
  face(dx, dz, dt) {
    const want = Math.atan2(dx, dz);
    let a = want - this.obj.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a));
    this.obj.rotation.y += a * Math.min(1, dt * 10);
  }

  update(dt) {
    if (!this.alive) return;
    const b = this.b;
    this.cd -= dt; this.walk = 0;
    if (b.mods.regen) this.hp = Math.min(this.maxHp, this.hp + b.mods.regen * dt);
    let t = this.target;
    if (this.ranged) {
      t = null; let best = -1;
      for (const e of b.enemies) if (e.alive && d2(e.pos, this.pos) <= this.range && e.dist > best) { best = e.dist; t = e; }
      this.target = t;
      if (!t) this.moveTo(this.home, 0.05, dt);
      else { this.face(t.pos.x - this.pos.x, t.pos.z - this.pos.z, dt); if (this.cd <= 0) { this.cd = 1 / this.def.rate; b.shoot(this, t); this.atkT = 0.6; } }
      if (this.def.heal) {
        this.healT -= dt;
        if (this.healT <= 0) {
          this.healT = 3;
          let low = null;
          for (const h of b.heroes) if (h.alive && h.hp < h.maxHp && (!low || h.hp / h.maxHp < low.hp / low.maxHp)) low = h;
          if (low) { low.hp = Math.min(low.maxHp, low.hp + this.def.heal * this.unit.star * 2); b.fx.burst(low.center(V), 0x9dffb0, { count: 10, speed: 1.4, size: 0.18, life: 0.6, gravity: -2 }); }
        }
      }
    } else {
      const leash = 6.5;
      if (!t || !t.alive || t.def.flying || d2(t.pos, this.home) > leash + 1) {
        t = null; let best = 1e9;
        for (const e of b.enemies) {
          if (!e.alive || e.def.flying || d2(e.pos, this.home) > leash) continue;
          const d = d2(e.pos, this.pos); if (d < best) { best = d; t = e; }
        }
        this.target = t;
      }
      if (!t) this.moveTo(this.home, 0.05, dt);
      else if (this.moveTo(t.pos, this.range * 0.85 + (t.def.boss || t.def.elite ? 0.6 : 0), dt) && this.cd <= 0) {
        this.cd = 1 / this.def.rate; this.atkT = 0.6;
        this.face(t.pos.x - this.pos.x, t.pos.z - this.pos.z, 1);
        b.melee(this, t);
      }
    }
    // birbirine girmesinler
    for (const o of b.heroes) {
      if (o === this || !o.alive) continue;
      const dx = this.pos.x - o.pos.x, dz = this.pos.z - o.pos.z, d = Math.hypot(dx, dz);
      if (d < 0.7 && d > 1e-4) { const k = (0.7 - d) * 0.5; this.pos.x += dx / d * k; this.pos.z += dz / d * k; }
    }
    this.pos.y = b.world.heightAt(this.pos.x, this.pos.z);
    this.obj.position.copy(this.pos);
    this.atkT -= dt;
    // idle / yürüyüş / saldırı karışımı (yumuşak geçiş)
    const step = (v, to, r) => v + Math.sign(to - v) * Math.min(Math.abs(to - v), dt * r);
    this.aW = step(this.aW, this.attack && this.atkT > 0 ? 1 : 0, 7);
    this.wW = step(this.wW, this.walk ? 1 : 0, 6);
    const w = this.wW * (1 - this.aW);
    if (this.attack) { this.attack.setEffectiveWeight(this.aW); this.attack.timeScale = 1.6; }
    this.walkA.setEffectiveWeight(w); this.walkA.timeScale = 1.15 * this.def.speed / 2.4;
    this.idle.setEffectiveWeight(Math.max(0, 1 - this.aW - w));
    this.rig.uHit.value = Math.max(0, this.rig.uHit.value - dt * 7);
    this.mixer.update(dt);
  }

  damage(n) {
    if (!this.alive) return;
    this.hp -= n;
    this.rig.uHitCol.value.setRGB(0.9, 0.15, 0.08); this.rig.uHit.value = 0.8;
    if (this.hp <= 0) this.b.heroDied(this);
  }

  dispose() { this.bar.dispose(); this.b.scene.remove(this.obj); disposeSkinned(this.obj); this.rig.dispose(); if (this.ring) this.ring.geometry.dispose(); }
}

// ---------- düşman ----------
class Enemy {
  constructor(b, def, hpScale) {
    this.b = b; this.def = def;
    this.maxHp = def.hp * hpScale; this.hp = this.maxHp; this.dmg = def.dmg * (1 + (hpScale - 1) * 0.6);
    this.dist = 0; this.alive = true; this.seg = { seg: 0 }; this.cd = 0.5;
    this.lateral = def.boss || def.elite ? 0 : (Math.random() - 0.5) * 1.1;
    this.slowT = 0; this.slowF = 1; this.poison = 0; this.poisonT = 0; this.tick = 0;
    this.phase = Math.random() * 6.28; this.spawnT = 0; this.stepT = 0;
    this.pos = new THREE.Vector3();
    this.obj = def.wide ? instantiate(def.id, { maxDim: def.size }) : instantiate(def.id, { height: def.size });
    this.inner = this.obj.userData.inner; this.innerY = this.inner.position.y;
    this.height = this.obj.userData.height;
    const m = getModel(def.id);
    if (m.animations.length) {
      this.mixer = new THREE.AnimationMixer(this.inner);
      this.walkAct = this.mixer.clipAction(inPlace(m.animations[0]));
      this.walkAct.timeScale = THREE.MathUtils.clamp(def.speed / 1.6, 0.6, 1.3); this.walkAct.play();
    }
    this.gait = this.mixer ? 0 : (GAIT[def.id] || 1);
    this.rig = rigMaterials(this.obj, this.gait);
    // adım uzunluğu ≈ boyun %75'i → hız ile senkron bacak frekansı (kayma olmasın)
    this.stride = Math.max(0.5, this.height * (def.id === 'wolfrider' ? 0.9 : 0.75));
    this.heavy = (def.boss || def.elite) && !this.mixer;
    this.bar = new Bar(b.hud, def.boss ? 2.4 : def.elite ? 1.6 : 0.95, 'enemy');
    b.scene.add(this.obj);
    this.place(0); this.obj.scale.setScalar(0.01);
  }
  center(out) { return out.copy(this.pos).setY(this.pos.y + this.height * 0.55); }

  place(dt) {
    const b = this.b, s = b.world.path.sample(this.dist, this.seg);
    const x = s.x - s.dz * this.lateral, z = s.z + s.dx * this.lateral;
    const fly = this.def.flying ? 2.4 + Math.sin(b.time * 2.1 + this.phase) * 0.35 : 0;
    this.pos.set(x, b.world.heightAt(x, z) + fly, z);
    this.obj.position.copy(this.pos);
    let a = Math.atan2(s.dx, s.dz) - this.obj.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a));
    this.obj.rotation.y += a * Math.min(1, dt * 9 || 1);
  }

  update(dt) {
    const b = this.b, def = this.def;
    if (this.slowT > 0) { this.slowT -= dt; if (this.slowT <= 0) this.slowF = 1; }
    if (this.poison > 0) {
      this.poisonT -= dt; this.tick -= dt;
      if (this.tick <= 0) { this.tick = 0.5; this.damage(this.poison * 4 * 0.5, 'poison'); if (!this.alive) return; b.fx.puff(this.center(V), 0x55ff44, 0.22, 0.5, { rise: 0.8, intensity: 1.2 }); }
      if (this.poisonT <= 0) this.poison = 0;
    }
    this.cd -= dt;
    // yakın kahramanı bul (uçanlar savaşmadan geçer)
    let foe = null;
    if (!def.flying) {
      let best = def.range + 0.35;
      for (const h of b.targets()) {
        if (!h.alive) continue;
        let d = d2(h.pos, this.pos);
        if (h.def.taunt && d < 3.2) d -= 1.5; // Baldric dikkati çeker
        if (d < best) { best = d; foe = h; }
      }
    }
    let moving = false;
    if (foe) {
      let a = Math.atan2(foe.pos.x - this.pos.x, foe.pos.z - this.pos.z) - this.obj.rotation.y; a = Math.atan2(Math.sin(a), Math.cos(a));
      this.obj.rotation.y += a * Math.min(1, dt * 8);
      if (this.cd <= 0) {
        this.cd = 1 / def.rate;
        foe.damage(this.dmg, this);
        const big = def.boss || def.elite, at = foe.center(V);
        b.vfx.impact(at, 0xff5a3a, { heavy: big, gore: 0x9a1010, light: big });
        b.vfx.slash(at, foe.pos.x - this.pos.x, foe.pos.z - this.pos.z, 0xff4a2a, big ? 1.8 : 1, 0.2);
        if (big) { b.world.shake = Math.max(b.world.shake, 0.25); b.audio.play('hit', 0.6, 0.5); b.vfx.ring(foe.pos, 0xff6a2a, 2.6, 0.45); }
        this.lunge = 0.25;
      }
    } else {
      const sp = def.speed * this.slowF;
      this.dist += sp * dt; moving = true;
      this.place(dt);
    }
    if (this.lunge > 0) { this.lunge -= dt; this.inner.position.z = Math.sin((0.25 - this.lunge) / 0.25 * Math.PI) * 0.3; }
    if (this.spawnT < 1) { this.spawnT = Math.min(1, this.spawnT + dt * 2.6); this.obj.scale.setScalar(this.spawnT * (2 - this.spawnT)); }
    const sp = moving ? def.speed * this.slowF : 0, R = this.rig;
    R.uHit.value = Math.max(0, R.uHit.value - dt * 9);
    if (this.mixer) this.mixer.update(dt * (moving ? this.slowF : 0.25));
    else {
      // gölgelendiricide yürüyüş: faz hızla orantılı, durunca bacaklar toparlanır
      R.uAmp.value += ((moving ? 1 : 0) - R.uAmp.value) * Math.min(1, dt * 6);
      R.uPhase.value += def.flying ? dt * 9 : (sp / this.stride) * Math.PI * 2 * dt + (moving ? 0 : dt * 0.6);
      const inner = this.inner, ph = R.uPhase.value;
      if (def.flying) { inner.position.y = this.innerY - Math.sin(ph) * 0.12 * this.height; inner.rotation.z = Math.sin(b.time * 0.9 + this.phase) * 0.12; }
      else {
        inner.position.y = this.innerY + Math.abs(Math.sin(ph)) * 0.045 * this.height * R.uAmp.value;
        inner.rotation.z = Math.sin(ph) * 0.035 * R.uAmp.value;
        inner.rotation.x = 0.06 * R.uAmp.value;
        if (this.heavy && moving) {
          this.stepT -= dt;
          if (this.stepT <= 0) { this.stepT = Math.PI / Math.max(0.5, (sp / this.stride) * Math.PI * 2); b.fx.burst(V.copy(this.pos).setY(this.pos.y + 0.15), 0x8c7f66, { count: 9, speed: 1.6, size: 0.55, life: 0.9, gravity: -0.2, smoke: true, alpha: 0.5 }); b.world.shake = Math.max(b.world.shake, 0.12); }
        }
      }
    }
    if (this.dist >= b.world.path.length) b.leak(this);
  }

  damage(n, type, pen = 0) {
    if (!this.alive) return 0;
    const armor = type === 'physical' ? this.def.armor * (1 - pen) : 0, dealt = n * (1 - armor);
    this.hp -= dealt;
    this.rig.uHitCol.value.setRGB(0.95, 0.75, 0.55); this.rig.uHit.value = 0.85;
    this.knock = 0.12;
    if (this.hp <= 0) this.b.kill(this);
    return dealt;
  }

  dispose() { this.bar.dispose(); this.b.scene.remove(this.obj); disposeSkinned(this.obj); this.rig.dispose(); }
}

// ---------- savaş ----------
export class Battle {
  constructor(world, fx, audio, hooks) {
    this.world = world; this.fx = fx; this.audio = audio; this.hooks = hooks; this.scene = world.scene;
    this.hud = new THREE.Group(); this.scene.add(this.hud);
    this.heroes = []; this.enemies = []; this.dying = []; this.projectiles = []; this.bolts = [];
    this.time = 0; this.active = false; this.faceYaw = 0;
    this.boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.5, 4, 6), transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.vfx = new VFX(this.scene, fx);
    this.player = null; // birinci şahıs komutan (varsa)
  }
  targets() { return this.player && this.player.alive ? [...this.heroes, this.player] : this.heroes; }

  /** Ordu dizilişi: yolun kale ucunda; yakın dövüşçüler önde, menzilliler arkada. */
  formation(army) {
    const P = this.world.path, L = P.length, s = { seg: 0 };
    const at = (d, off) => { P.sample(d, s); return new THREE.Vector3(s.x - s.dz * off, 0, s.z + s.dx * off); };
    const end = P.sample(L - 7, {});
    this.faceYaw = Math.atan2(-end.dx, -end.dz) - Math.PI / 2;
    const rows = { melee: army.filter(u => UNITS[u.hero].role === 'melee'), ranged: army.filter(u => UNITS[u.hero].role === 'ranged') };
    const homes = new Map();
    const place = (list, d0) => list.forEach((u, i) => {
      const row = Math.floor(i / 5), col = i % 5, n = Math.min(5, list.length - row * 5);
      homes.set(u.uid, at(d0 - row * 1.3, (col - (n - 1) / 2) * 1.15));
    });
    place(rows.melee, L - 8.5);
    place(rows.ranged, L - 4.6);
    return homes;
  }

  /** Orduyu sahneye diz. fresh: yeni gelen birliklerin uid'leri (çağırma efekti için). */
  deploy(army, mods, fresh = new Set(), merged = new Set()) {
    this.mods = mods;
    for (const h of this.heroes) h.dispose();
    const homes = this.formation(army);
    this.heroes = army.map(u => {
      const h = new Hero(this, u, homes.get(u.uid));
      h.pos.y = this.world.heightAt(h.pos.x, h.pos.z); h.obj.position.copy(h.pos);
      if (fresh.has(u.uid) || merged.has(u.uid)) {
        const big = merged.has(u.uid);
        this.fx.burst(V.copy(h.pos).setY(h.pos.y + 0.8), big ? 0xffd27a : UNITS[u.hero].color, { count: big ? 40 : 18, speed: big ? 4 : 2.6, size: 0.2, life: 0.7, gravity: -1.5, up: 1 });
        this.fx.burst(V.copy(h.pos).setY(h.pos.y + 0.2), 0xc9b48a, { count: 8, speed: 1.6, size: 0.6, life: 0.8, gravity: 0.3, smoke: true, alpha: 0.45 });
        if (big) this.fx.flash(V.copy(h.pos).setY(h.pos.y + 1.4), 0xffd27a, 25, 0.5, 6);
        h.obj.scale.setScalar(0.01); h.grow = 0;
      }
      return h;
    });
  }

  start(wave) {
    this.wave = wave; this.spawned = 0; this.waveT = 0; this.active = true; this.boss = null;
  }

  clearEnemies() {
    for (const e of [...this.enemies, ...this.dying]) e.dispose();
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    for (const b of this.bolts) { this.scene.remove(b.mesh); b.mesh.geometry.dispose(); }
    this.enemies = []; this.dying = []; this.projectiles = []; this.bolts = []; this.boss = null;
    this.vfx.clear();
  }
  clearAll() { this.clearEnemies(); for (const h of this.heroes) h.dispose(); this.heroes = []; this.active = false; }

  spawn(id) {
    const e = new Enemy(this, ENEMIES[id], this.wave.hpScale);
    this.enemies.push(e);
    const p = this.world.portalPos;
    this.fx.burst(V.set(p.x, p.y, p.z), 0x9b4dff, { count: e.def.boss ? 40 : 10, speed: e.def.boss ? 5 : 2.5, size: 0.3, life: 0.6, gravity: 0 });
    if (e.def.boss) { this.boss = e; this.world.shake = 0.5; this.fx.flash(p, 0xa050ff, 60, 0.8, 16); this.audio.play('roar', 0.8); this.hooks.onBoss?.(e); }
    else if (e.def.elite) this.audio.play('roar', 0.5, 1.2);
  }

  // ---------- saldırılar ----------
  melee(h, e) {
    const def = h.def;
    let dmg = h.dmg * this.auraFor(h), crit = false;
    if (def.crit && Math.random() < def.crit) { dmg *= 3; crit = true; }
    const c = e.center(V), heavy = crit || def.pen || h.unit.star > 1;
    if (def.poison) { e.poison = Math.min(6, e.poison + h.unit.star); e.poisonT = 5; this.fx.burst(c, 0x55ff44, { count: 10, speed: 2, size: 0.25, life: 0.6, gravity: -1 }); }
    this.vfx.slash(c, e.pos.x - h.pos.x, e.pos.z - h.pos.z, def.color, heavy ? 1.5 : 1.1);
    this.vfx.impact(c, def.color, { heavy, gore: 0x5a1a7a, light: heavy });
    if (crit) { this.hooks.floatText?.(c, Math.round(dmg) + '!', 'crit'); this.world.shake = Math.max(this.world.shake, 0.12); }
    this.audio.play('hit', heavy ? 0.35 : 0.2, 0.8 + Math.random() * 0.4);
    e.damage(dmg, 'physical', def.pen || 0);
    if (!e.alive && def.goldOnKill) this.hooks.gold?.(def.goldOnKill, c);
  }
  auraFor(h) {
    for (const k of this.heroes) if (k !== h && k.alive && k.def.aura && d2(k.pos, h.pos) < 3.2) return 1 + k.def.aura;
    return 1;
  }
  shoot(h, e) {
    const A = projAssets(), def = A[h.def.style] || A.bolt;
    const mesh = new THREE.Mesh(def.geo, def.glow ? A.glowFor(h.def.color) : def.mat);
    mesh.castShadow = !def.glow;
    const from = V.set(h.pos.x, h.pos.y + h.height * 0.75, h.pos.z);
    mesh.position.copy(from);
    this.scene.add(mesh);
    const dest = e.center(new THREE.Vector3());
    this.projectiles.push({ mesh, def, hero: h, target: e, dest, base: from.clone(), total: Math.max(0.1, from.distanceTo(dest)), speed: h.def.style === 'arrow' ? 22 : 15, dmg: h.dmg * this.auraFor(h) });
    this.audio.play(h.def.magic ? 'magic' : 'arrow', 0.18, 0.9 + Math.random() * 0.25);
  }
  updateProjectile(p, dt) {
    if (p.target && p.target.alive) p.target.center(p.dest); else p.target = null;
    const to = V.copy(p.dest).sub(p.base), len = to.length(), step = p.speed * dt, hit = len <= step;
    if (hit) p.base.copy(p.dest); else p.base.addScaledVector(to, step / len);
    const m = p.mesh, prog = 1 - Math.min(1, len / p.total), px = m.position.x, py = m.position.y, pz = m.position.z;
    m.position.copy(p.base); m.position.y += Math.sin(prog * Math.PI) * p.def.arc * p.total;
    if (!hit) {
      V2.set(m.position.x * 2 - px, m.position.y * 2 - py, m.position.z * 2 - pz);
      if (V2.distanceToSquared(m.position) > 1e-8) m.lookAt(V2);
      if (p.def.glow && Math.random() < 0.8) this.fx.puff(m.position, p.hero.def.color, 0.22, 0.3, { jitter: 0.3 });
      return false;
    }
    const h = p.hero, def = h.def, e = p.target, at = p.dest;
    if (def.magic) { this.vfx.blast(at, def.color, 0.7); this.audio.play('magic', 0.25, 1.3); }
    else this.vfx.impact(at, 0xffd9a0, { gore: 0x5a1a7a, light: false });
    if (!e || !e.alive) return true;
    let dmg = p.dmg;
    if (def.airBonus && e.def.flying) dmg *= def.airBonus;
    if (def.slow) { e.slowT = 1.8; e.slowF = Math.min(e.slowF, 1 - def.slow); }
    e.damage(dmg, def.magic ? 'magic' : 'physical');
    if (!e.alive && def.goldOnKill) this.hooks.gold?.(def.goldOnKill, at);
    if (def.chain) {
      let from = e, cd = dmg * 0.6; const seen = new Set([e]), fp = at.clone();
      for (let i = 0; i < def.chain + h.unit.star - 1; i++) {
        let next = null, nd = 3.2;
        for (const o of this.enemies) { if (seen.has(o) || !o.alive) continue; const d = d2(o.pos, from.pos); if (d < nd) { nd = d; next = o; } }
        if (!next) break;
        const np = next.center(new THREE.Vector3());
        this.lightning(fp, np, 0.06, 0.2, 0.6); this.vfx.impact(np, def.color, { gore: 0x5a1a7a });
        seen.add(next); next.damage(cd, 'magic'); from = next; fp.copy(np); cd *= 0.6;
      }
    }
    return true;
  }
  lightning(a, b, width, life, jag) {
    const N = Math.max(4, Math.ceil(a.distanceTo(b) / 0.7)), pts = [], cam = this.world.camera.position;
    for (let i = 0; i <= N; i++) {
      const p = new THREE.Vector3().lerpVectors(a, b, i / N);
      if (i && i < N) { p.x += (Math.random() - 0.5) * jag; p.y += (Math.random() - 0.5) * jag * 0.6; p.z += (Math.random() - 0.5) * jag; }
      pts.push(p);
    }
    const pos = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const dir = V.subVectors(pts[Math.min(N, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      const side = V2.subVectors(cam, pts[i]).cross(dir).normalize().multiplyScalar(width);
      pos.push(pts[i].x + side.x, pts[i].y + side.y, pts[i].z + side.z, pts[i].x - side.x, pts[i].y - side.y, pts[i].z - side.z);
      if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, this.boltMat); mesh.frustumCulled = false; mesh.renderOrder = 12;
    this.scene.add(mesh); this.bolts.push({ mesh, t: life });
  }

  // ---------- olaylar ----------
  kill(e) {
    if (!e.alive) return;
    e.alive = false;
    this.enemies.splice(this.enemies.indexOf(e), 1);
    const c = e.center(V), big = e.def.boss || e.def.elite;
    this.hooks.gold?.(e.def.gold, c);
    this.fx.burst(c, 0x8c33d9, { count: big ? 70 : 22, speed: big ? 6 : 4, size: big ? 0.45 : 0.3, life: big ? 1 : 0.55, gravity: 1 });
    this.fx.burst(c, 0x5a1a7a, { count: big ? 30 : 12, speed: 4, size: 0.14, life: 0.8, gravity: 12, up: 1, intensity: 0.8 });
    this.vfx.ring(e.pos, 0x9a4dff, big ? 4 : 1.6, big ? 0.7 : 0.4);
    this.fx.burst(c, 0x1c1024, { count: big ? 20 : 5, speed: 1.5, size: big ? 1.3 : 0.6, life: 1.1, gravity: -0.6, smoke: true, alpha: 0.6 });
    if (big) { this.fx.flash(c, 0xb060ff, 70, 0.8, 16); this.world.shake = 0.6; }
    this.audio.play('die', big ? 0.9 : 0.3, 0.9 + Math.random() * 0.3);
    e.deathT = 0; e.bar.update(e.pos, 0, 1, V2); this.dying.push(e);
    if (this.boss === e) this.boss = null;
  }
  leak(e) {
    e.alive = false;
    this.enemies.splice(this.enemies.indexOf(e), 1);
    e.dispose();
    if (this.boss === e) this.boss = null;
    this.fx.burst(this.world.endPos, 0xff5533, { count: 18, speed: 3, size: 0.3, life: 0.5 });
    this.world.damage = 1; this.world.shake = Math.max(this.world.shake, 0.35);
    this.audio.play('hit', 0.9, 0.5);
    this.hooks.gateHit?.(e.def.leak);
  }
  heroDied(h) {
    h.alive = false; h.deathT = 0;
    this.fx.burst(h.center(V), 0xfff0c0, { count: 14, speed: 2, size: 0.2, life: 0.7, gravity: -1 });
    this.audio.play('die', 0.4, 1.3);
  }

  update(dt) {
    this.time += dt;
    if (this.active) {
      this.waveT += dt;
      const L = this.wave.list;
      while (this.spawned < L.length && L[this.spawned].t <= this.waveT) this.spawn(L[this.spawned++].id);
    }
    for (const e of [...this.enemies]) e.update(dt);
    for (const h of this.heroes) {
      if (h.grow != null) { h.grow = Math.min(1, h.grow + dt * 3); h.obj.scale.setScalar(h.grow * (2 - h.grow)); if (h.grow >= 1) h.grow = null; }
      if (h.alive) h.update(dt);
      else if (h.deathT != null && h.deathT < 1) { h.deathT += dt * 1.5; h.obj.scale.setScalar(Math.max(0.001, 1 - h.deathT)); h.obj.position.y -= dt * 0.6; }
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) if (this.updateProjectile(this.projectiles[i], dt)) { this.scene.remove(this.projectiles[i].mesh); this.projectiles.splice(i, 1); }
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const e = this.dying[i]; e.deathT += dt;
      const fall = Math.min(1, e.deathT / 0.35);
      e.inner.rotation.x = -fall * fall * (e.def.flying ? 0.6 : 1.45);
      if (e.def.flying) e.obj.position.y = Math.max(this.world.heightAt(e.pos.x, e.pos.z), e.obj.position.y - dt * 9);
      if (e.deathT > 0.9) e.obj.position.y -= dt * 0.9;
      if (e.rig) e.rig.uAmp.value *= 0.9;
      if (e.deathT > 1.9) { e.dispose(); this.dying.splice(i, 1); }
    }
    this.vfx.update(dt);
    for (let i = this.bolts.length - 1; i >= 0; i--) { const b = this.bolts[i]; b.t -= dt; if (b.t <= 0) { this.scene.remove(b.mesh); b.mesh.geometry.dispose(); this.bolts.splice(i, 1); } }
    const p = this.world.portalPos;
    if (p && Math.random() < dt * 12) this.fx.puff(V.set(p.x + (Math.random() - 0.5) * 2, p.y - 0.6 + Math.random() * 2, p.z + (Math.random() - 0.5) * 2), 0x8a3dff, 0.16, 1.1, { rise: 0.7, jitter: 0.5, intensity: 1.3 });
    if (this.active && this.spawned >= this.wave.list.length && !this.enemies.length) {
      this.active = false;
      this.hooks.won?.();
    }
    if (this.active && this.heroes.length && this.heroes.every(h => !h.alive) && this.spawned >= this.wave.list.length) {
      // ordu yok oldu: kalanlar kaleye yürür — kale dayanırsa yine de kazanılır
    }
  }

  frame() {
    const cam = this.world.camera, right = V.setFromMatrixColumn(cam.matrixWorld, 0), fps = this.world.fps;
    // Birinci şahısta can çubukları kameranın dibine gelince ekranı kaplamasın:
    // yakındakileri gizle, kendi birliklerimizinkini hiç gösterme.
    const far = p => !fps || Math.hypot(p.x - cam.position.x, p.z - cam.position.z) > 3.5;
    for (const e of this.enemies) e.bar.update(e.pos, e.pos.y + e.height + (e.def.flying ? 0.5 : 0.3), e.hp / e.maxHp, right, far(e.pos));
    for (const h of this.heroes) h.bar.update(h.pos, h.pos.y + h.height + 0.25, h.alive ? h.hp / h.maxHp : 0, right, !fps);
  }
}
