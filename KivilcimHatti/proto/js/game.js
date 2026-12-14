/* KIVILCIM HATTI — oyun simülasyonu ve çizim (gri kutu).
   Sabit adımlı güncelleme (120 Hz); çizim mantıksal 270 px yüksekliğe ölçeklenir. */
(function () {
  'use strict';
  var KH = window.KH, TUNE = KH.TUNE;
  var T = 16, VIEW_H = 270, MIN_W = 480, MAX_W = 585, STEP = 1 / 120;
  var canvas, ctx, viewW = MIN_W, pxScale = 1;
  var G = null, running = false, manual = false, acc = 0, last = 0, frameN = 0;
  var I = KH.input.state, prev = {}, pressed = {};
  var hooks = { radio: function () { }, result: function () { }, context: function () { } };

  function sfx(n) { KH.audio.sfx(n); }
  function sign(v) { return v < 0 ? -1 : v > 0 ? 1 : 0; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function approach(v, t, d) { return v < t ? Math.min(v + d, t) : Math.max(v - d, t); }
  function overlap(a, b) { return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; }
  function cx(o) { return o.x + o.w / 2; }
  function cy(o) { return o.y + o.h / 2; }
  function S() { return KH.save.data.settings; }

  // ================= Dünya kurulumu =================
  function newRun(levelId, resume) {
    var L = KH.LEVELS[levelId];
    G = {
      L: L, W: L.width * T, H: L.height * T, difficulty: S().difficulty,
      time: 0, damage: 0, deaths: 0, rescued: [], route: null, radioDone: {}, toast: null, shake: 0, flash: 0
    };
    var cp = 'start';
    if (resume && resume.level === levelId) {
      cp = resume.id; G.time = resume.time || 0; G.damage = resume.damage || 0; G.deaths = resume.deaths || 0;
      G.rescued = (resume.rescued || []).slice(); G.route = resume.route || null; G.difficulty = resume.difficulty || G.difficulty;
      L.radio.forEach(function (r, i) { if (r.x * T <= cpDef(L, cp).x * T) G.radioDone[i] = true; });
    }
    buildWorld(cp);
    KH.telemetry.log('level_start', { level: levelId, cp: cp, difficulty: G.difficulty });
  }
  function cpDef(L, id) { return L.checkpoints.filter(function (c) { return c.id === id; })[0] || L.checkpoints[0]; }

  function buildWorld(cpId) {
    var L = G.L, cp = cpDef(L, cpId), merged = cp.id === 'merge';
    G.cp = cp.id;
    G.statics = L.solids.map(function (s) { return { x: s[0] * T, y: s[1] * T, w: s[2] * T, h: s[3] * T, kind: s[4], fixed: true }; });
    G.plats = L.platforms.map(function (p) { return { x: p[0] * T, y: p[1] * T, w: p[2] * T }; });
    G.blocks = L.fragiles.map(function (f) { return { x: f[0] * T, y: f[1] * T, w: f[2] * T, h: f[3] * T, kind: f[4], hp: 3, alive: true }; });
    G.lift = { x: L.lift.x * T, w: L.lift.w * T, y: L.lift.bottom * T, y0: L.lift.bottom * T, y1: L.lift.top * T, on: false, phase: 'bottom', t: 0, lift: true };
    G.lift.prevY = G.lift.y; G.plats.push(G.lift);
    G.gate = { x: L.gate.x * T, y: L.gate.y * T, w: 8, h: L.gate.h * T, open: false, kind: 'gate', lift: 0 };
    G.arenaWall = { x: L.boss.wall * T, y: 0, w: T, h: L.boss.floor * T, kind: 'wall', on: false };
    G.cell = { x: L.cell.x * T, y: L.cell.floor * T - 24, taken: merged };
    G.hasCell = false; G.cellUsed = merged;
    if (!merged) G.route = null;
    G.sockets = L.sockets.map(function (s) { return { kind: s.kind, x: s.x * T, y: s.floor * T, used: false }; });
    G.maki = { x: L.maki.x * T, y: L.maki.floor * T - TUNE.maki.h, state: 'off', e: TUNE.maki.energy };
    G.doors = L.doors.map(function (d) { return { id: d.id, x: d.x * T, y: d.floor * T, tx: d.to.x * T, ty: d.to.floor * T, route: d.route, exit: d.id === 'exit' }; });
    G.workers = L.workers.map(function (w) { return { id: w.id, x: w.x * T, y: w.floor * T - 18, saved: G.rescued.indexOf(w.id) >= 0 }; });
    G.panels = L.panels.map(function (p) { return { x: p.x * T, y: p.floor * T - 3, w: p.w * T, h: 3, phase: p.phase, state: 'off' }; });
    G.enemies = L.enemies.map(function (e) { return spawnEnemy(e.t, e.x * T, e.floor * T); });
    G.shots = []; G.bolts = []; G.parts = [];
    G.boss = null; G.bossOn = false; G.outroT = 0;
    var A = TUNE.ada;
    G.p = {
      x: cp.x * T, y: cp.floor * T - A.h, w: A.w, h: A.h, vx: 0, vy: 0, face: 1, onGround: false, hp: A.hp[G.difficulty] || 5,
      maxHp: A.hp[G.difficulty] || 5, inv: 0, hurtT: 0, dodgeT: 0, dodgeCd: 0, dodgeDir: 1, airDodged: false, diving: false,
      jumpBuf: 0, coyote: 0, jumping: false, fireCd: 0, lag: 0, mode: 'foot', ride: null, stepT: 0, dead: false, anim: 0
    };
    G.safe = { x: G.p.x, y: G.p.y };
    G.cam = { x: 0, y: 0 }; camTarget(true);
    G.state = 'play'; G.fade = 1; G.ctx = null;
    rebuildCol();
  }

  function spawnEnemy(type, x, floorY) {
    var d = TUNE[type];
    var e = { type: type, w: d.w, h: d.h, hp: d.hp, vx: 0, vy: 0, face: -1, state: 'idle', t: 0, cd: 0, dead: false, flash: 0, home: x, onGround: false };
    e.x = x - d.w / 2;
    if (type === 'lantern') { e.y = floorY - d.hover; e.baseY = e.y; e.cd = d.cd * 0.6; e.state = 'hover'; }
    else { e.y = floorY - d.h; e.state = type === 'beetle' ? 'walk' : 'guard'; }
    return e;
  }

  function rebuildCol() {
    var c = G.statics.slice();
    for (var i = 0; i < G.blocks.length; i++) if (G.blocks[i].alive) c.push(G.blocks[i]);
    if (!G.gate.open) c.push(G.gate);
    if (G.arenaWall.on) c.push(G.arenaWall);
    G.col = c;
  }

  // ================= Fizik =================
  function moveBody(b, dt) {
    var i, s, col = G.col;
    b.hitWall = 0; b.wallObj = null;
    var nx = b.x + b.vx * dt;
    if (b.vx !== 0) for (i = 0; i < col.length; i++) {
      s = col[i];
      if (nx < s.x + s.w && nx + b.w > s.x && b.y < s.y + s.h && b.y + b.h > s.y) {
        if (b.vx > 0) { nx = s.x - b.w; b.hitWall = 1; } else { nx = s.x + s.w; b.hitWall = -1; }
        b.wallObj = s;
      }
    }
    b.x = nx;
    var prevBottom = b.y + b.h, ny = b.y + b.vy * dt;
    b.onGround = false; b.ride = null; b.groundObj = null;
    for (i = 0; i < col.length; i++) {
      s = col[i];
      if (b.x < s.x + s.w && b.x + b.w > s.x && ny < s.y + s.h && ny + b.h > s.y) {
        if (b.vy > 0) { ny = s.y - b.h; b.onGround = true; b.groundObj = s; b.vy = 0; }
        else if (b.vy < 0) { ny = s.y + s.h; b.vy = 0; }
      }
    }
    if (b.vy >= 0) for (i = 0; i < G.plats.length; i++) {
      var p = G.plats[i], py0 = p.prevY === undefined ? p.y : p.prevY;
      if (b.x < p.x + p.w && b.x + b.w > p.x && prevBottom <= py0 + 1.01 && ny + b.h >= p.y) {
        ny = p.y - b.h; b.vy = 0; b.onGround = true; b.ride = p;
      }
    }
    b.y = ny;
  }
  function solidAt(x, y) {
    var i, s;
    for (i = 0; i < G.col.length; i++) { s = G.col[i]; if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) return true; }
    for (i = 0; i < G.plats.length; i++) { s = G.plats[i]; if (x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + 6) return true; }
    return false;
  }
  function floorBelow(x, y) {
    var best = G.H, i, s;
    for (i = 0; i < G.col.length; i++) { s = G.col[i]; if (x >= s.x && x < s.x + s.w && s.y >= y && s.y < best) best = s.y; }
    for (i = 0; i < G.plats.length; i++) { s = G.plats[i]; if (x >= s.x && x < s.x + s.w && s.y >= y && s.y < best) best = s.y; }
    return best;
  }

  // ================= Efekt yardımcıları =================
  function burst(x, y, n, c, sp) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * 6.283, v = (sp || 90) * (0.4 + Math.random() * 0.8);
      G.parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30, life: 0.25 + Math.random() * 0.3, c: c, s: 2 + Math.random() * 2 });
    }
  }
  function shake(a) { if (S().shake) G.shake = Math.max(G.shake, a); }
  function toast(key) { G.toast = { key: key, t: 2.4 }; }
  function radioAt(lines) { hooks.radio(lines); }
  function inView(o, mx) {
    mx = mx === undefined ? 24 : mx;
    return o.x + o.w > G.cam.x - mx && o.x < G.cam.x + viewW + mx && o.y + o.h > G.cam.y - 40 && o.y < G.cam.y + VIEW_H + 40;
  }

  // ================= Oyuncu =================
  function hurtPlayer(n, srcX) {
    var p = G.p;
    if (p.inv > 0 || p.dead || G.state !== 'play') return;
    if (p.mode === 'maki') {
      G.maki.e -= TUNE.maki.hitCost; p.inv = 0.5; shake(4); sfx('tink'); KH.haptic(20);
      burst(cx(p), cy(p), 6, '#f2c230'); return;
    }
    p.hp -= n; G.damage += n; p.inv = TUNE.ada.hurtInv; p.hurtT = TUNE.ada.hurtInv;
    p.vx = sign(cx(p) - srcX || 1) * 150; p.vy = -170; p.diving = false; p.dodgeT = 0;
    shake(5); sfx('hurt'); KH.haptic(60); G.flash = 0.12;
    if (p.hp <= 0) {
      p.dead = true; G.state = 'dead'; G.t = 1.1; G.deaths++;
      burst(cx(p), cy(p), 18, '#ff8a2a', 140);
      KH.telemetry.log('death', { x: Math.round(p.x / T), room: G.L.roomAt(p.x / T), time: Math.round(G.time), cp: G.cp, mode: p.mode });
    }
  }

  function setMode(mode) {
    var p = G.p, d = mode === 'maki' ? TUNE.maki : TUNE.ada, bottom = p.y + p.h, mid = cx(p);
    p.mode = mode; p.w = d.w; p.h = d.h; p.x = mid - d.w / 2; p.y = bottom - d.h; p.diving = false; p.dodgeT = 0;
  }
  function mount() {
    var p = G.p, m = G.maki;
    p.x = m.x + TUNE.maki.w / 2 - p.w / 2; p.y = m.y + TUNE.maki.h - p.h;
    setMode('maki'); m.state = 'ridden'; p.vx = 0; sfx('power'); shake(3);
  }
  function dismount(spent, key) {
    var p = G.p, m = G.maki;
    if (p.mode !== 'maki') return;
    m.x = p.x; m.y = p.y; m.state = spent ? 'spent' : 'ready'; m.cool = 0.8;
    setMode('foot'); p.vy = -220; p.vx = p.face * 60; p.inv = Math.max(p.inv, 0.4);
    if (key) toast(key);
    sfx(spent ? 'deny' : 'door');
  }

  function findInteract() {
    var p = G.p, i, o, bottom = p.y + p.h, mx = cx(p);
    if (p.mode !== 'foot' || !p.onGround) return null;
    if (!G.cellUsed) for (i = 0; i < G.sockets.length; i++) {
      o = G.sockets[i]; if (Math.abs(mx - o.x) < 15 && Math.abs(bottom - o.y) < 8) return { type: 'socket', o: o };
    }
    for (i = 0; i < G.doors.length; i++) {
      o = G.doors[i]; if (Math.abs(mx - o.x) < 13 && Math.abs(bottom - o.y) < 8) return { type: 'door', o: o };
    }
    return null;
  }
  function interact(it) {
    var o = it.o;
    if (it.type === 'socket') {
      if (!G.hasCell) { toast('need_cell'); sfx('deny'); return; }
      G.hasCell = false; G.cellUsed = true; o.used = true; sfx('power'); KH.haptic(40);
      if (o.kind === 'yellow') { G.maki.state = 'ready'; G.route = 'maki'; toast('cell_used_maki'); }
      else { G.lift.on = true; G.route = 'roof'; toast('cell_used_lift'); }
      KH.telemetry.log('route_choice', { route: G.route });
    } else if (it.type === 'door') {
      var p = G.p;
      p.x = o.tx - p.w / 2; p.y = o.ty - p.h; p.vx = p.vy = 0; G.fade = 0.6; sfx('door');
      if (o.route) { if (G.route !== o.route) KH.telemetry.log('route_choice', { route: o.route }); G.route = o.route; G.hasCell = false; }
      camTarget(true);
    }
  }

  // Ada'nın tamir darbesi: hedef çok yakınsa atış yerine geniş, kısa bir yay vurur (ayrı tuş yok)
  function swipe() {
    var p = G.p, A = TUNE.ada, box = { x: p.face > 0 ? cx(p) : cx(p) - A.swipeReach, y: p.y - 8, w: A.swipeReach, h: p.h + 10 }, n = 0;
    G.enemies.forEach(function (e) { if (!e.dead && inView(e) && overlap(box, e)) { hitEnemy(e, A.swipeDmg, cx(p)); n++; } });
    if (G.boss && G.boss.state === 'locked' && overlap(box, bossCore())) { hitBoss(A.swipeDmg); n++; }
    if (!n) return false;
    p.fireCd = A.swipeCd; p.swipeT = 0.14; KH.haptic(15);
    return true;
  }
  function shoot() {
    if (swipe()) return;
    var p = G.p, sh = TUNE.shot, ox = cx(p) + p.face * 8, oy = p.y + 9, ang = p.face > 0 ? 0 : Math.PI;
    if (S().aimAssist) {
      var cone = (sh.aimCone[G.difficulty] || 30) * Math.PI / 180, best = null, bd = sh.aimRange, list = G.enemies.slice();
      if (G.boss && G.boss.state === 'locked') list.push(bossCore());
      for (var i = 0; i < list.length; i++) {
        var e = list[i]; if (e.dead) continue;
        var dx = cx(e) - ox, dy = cy(e) - oy, d = Math.sqrt(dx * dx + dy * dy);
        if (dx * p.face <= 4 || d > bd) continue;
        if (Math.abs(Math.atan2(dy, Math.abs(dx))) > cone) continue;
        best = e; bd = d;
      }
      if (best) ang = Math.atan2(cy(best) - oy, cx(best) - ox);
    }
    G.shots.push({ x: ox, y: oy, vx: Math.cos(ang) * sh.speed, vy: Math.sin(ang) * sh.speed, life: sh.range / sh.speed });
    p.fireCd = sh.cd; sfx('shot');
  }
  function makiShove() {
    var p = G.p, M = TUNE.maki, box = { x: p.face > 0 ? p.x + p.w : p.x - M.shoveReach, y: p.y - 4, w: M.shoveReach, h: p.h + 4 };
    p.fireCd = M.shoveCd; p.shoveT = 0.18; sfx('step'); shake(3);
    G.enemies.forEach(function (e) { if (!e.dead && overlap(box, e)) hitEnemy(e, M.shoveDmg, cx(p), true); });
    G.blocks.forEach(function (b) { if (b.alive && overlap(box, b)) breakBlock(b); });
  }
  function breakBlock(b) {
    b.alive = false; burst(cx(b), cy(b), 14, b.kind === 'barricade' ? '#b8743a' : '#8a6a45', 130);
    sfx('crash'); shake(4); KH.haptic(25); rebuildCol();
  }

  function updatePlayer(dt) {
    var p = G.p, maki = p.mode === 'maki', d = maki ? TUNE.maki : TUNE.ada, A = TUNE.ada;
    p.inv = Math.max(0, p.inv - dt); p.hurtT = Math.max(0, p.hurtT - dt);
    p.dodgeCd = Math.max(0, p.dodgeCd - dt); p.fireCd = Math.max(0, p.fireCd - dt);
    p.shoveT = Math.max(0, (p.shoveT || 0) - dt); p.swipeT = Math.max(0, (p.swipeT || 0) - dt);
    var wasDiving = p.diving, dir = (I.right ? 1 : 0) - (I.left ? 1 : 0);
    if (p.lag > 0) { p.lag -= dt; dir = 0; }

    if (p.dodgeT > 0) {
      p.dodgeT -= dt; p.vx = p.dodgeDir * A.dodgeSpeed; p.vy = 0;
    } else {
      if (p.hurtT < A.hurtInv - 0.25) p.vx = approach(p.vx, dir * d.speed, (p.onGround ? d.accel : d.airAccel) * dt);
      if (dir) p.face = dir;
      if (pressed.jump) p.jumpBuf = TUNE.jumpBuffer;
      p.jumpBuf -= dt; p.coyote = p.onGround ? TUNE.coyote : p.coyote - dt;
      if (p.jumpBuf > 0 && p.coyote > 0 && !p.diving) {
        p.vy = -d.jumpV; p.jumpBuf = 0; p.coyote = 0; p.jumping = true; p.onGround = false; sfx(maki ? 'step' : 'jump');
      }
      if (p.jumping && !I.jump && p.vy < 0) { p.vy *= 0.45; p.jumping = false; }
      if (p.vy >= 0) p.jumping = false;
      if (!maki && !p.onGround && p.coyote <= 0 && pressed.down && !p.diving) { p.diving = true; p.vy = A.diveV; sfx('dive'); }
      if (p.diving) { p.vx = approach(p.vx, 0, 700 * dt); p.vy = Math.max(p.vy, A.diveV); }
      if (pressed.dodge) {
        if (maki) dismount(false, 'maki_parked');
        else if (p.dodgeCd <= 0 && (p.onGround || !p.airDodged)) {
          p.dodgeT = A.dodgeTime; p.dodgeDir = dir || p.face; p.face = p.dodgeDir; p.dodgeCd = A.dodgeCd;
          p.inv = Math.max(p.inv, A.dodgeTime + 0.06); if (!p.onGround) p.airDodged = true; p.diving = false; sfx('dodge');
        }
      }
      p.vy = Math.min(p.vy + TUNE.gravity * dt, p.diving ? A.diveV : TUNE.maxFall);
    }
    maki = p.mode === 'maki';

    if (p.ride && p.ride.lift) p.y = p.ride.y - p.h;      // asansörle birlikte taşı
    moveBody(p, dt);

    if (p.onGround) {
      p.airDodged = false;
      if (wasDiving) {
        p.diving = false; p.lag = A.diveLag; sfx('land'); shake(4); KH.haptic(30);
        burst(cx(p), p.y + p.h, 8, '#cfd8e3', 110);
        var px = cx(p), R = A.diveRadius;
        G.enemies.forEach(function (e) { if (!e.dead && Math.abs(cx(e) - px) < R + e.w / 2 && Math.abs(cy(e) - cy(p)) < 30) hitEnemy(e, 2, px, true); });
        if (p.groundObj && p.groundObj.kind === 'crate' && p.groundObj.alive) breakBlock(p.groundObj);
        if (G.boss && G.boss.state === 'locked' && Math.abs(G.boss.cx - px) < 26) hitBoss(A.diveBossDmg);
      }
      if (p.groundObj && p.groundObj.fixed) { G.safe.x = p.x; G.safe.y = p.y; }
    }
    if (maki) {
      if (p.hitWall && p.wallObj && p.wallObj.alive) { breakBlock(p.wallObj); G.maki.e -= TUNE.maki.breakCost; }
      G.maki.e -= TUNE.maki.drain * dt;
      if (p.onGround && Math.abs(p.vx) > 20) { p.stepT -= dt; if (p.stepT <= 0) { p.stepT = 0.34; sfx('step'); shake(1.5); } }
      if (G.maki.e <= 0) dismount(true, 'maki_spent');
      else if (p.x > cpDef(G.L, 'merge').x * T - 40) dismount(true, 'maki_parked');
    }
    p.anim += Math.abs(p.vx) * dt;

    // Düşme: su/boşluk. Güvenli bölgede hasarsız geri koy.
    if (p.y > G.H + 30) {
      p.x = G.safe.x; p.y = G.safe.y - 4; p.vx = p.vy = 0; p.diving = false;
      if (p.x > G.L.safeUntil * T) hurtPlayer(1, p.x); else p.inv = 0.6;
      G.fade = 0.5;
    }

    // Toplama, binme, kurtarma
    var m = G.maki;
    if (!G.cell.taken && Math.abs(cx(p) - G.cell.x) < 12 && Math.abs(cy(p) - (G.cell.y + 8)) < 26) {
      G.cell.taken = true; G.hasCell = true; sfx('pick'); toast('cell_got'); KH.haptic(20);
    }
    if (m.cool > 0) m.cool -= dt;
    if (p.mode === 'foot' && m.state === 'ready' && !(m.cool > 0) && overlap(p, { x: m.x, y: m.y, w: TUNE.maki.w, h: TUNE.maki.h })) mount();
    G.workers.forEach(function (w) {
      if (!w.saved && Math.abs(cx(p) - w.x) < 14 + p.w / 2 && Math.abs(cy(p) - (w.y + 9)) < 26) {
        w.saved = true; G.rescued.push(w.id); sfx('save'); toast('worker_saved'); burst(w.x, w.y, 10, '#9be7a0', 80);
        if (!G.radioDone.worker) { G.radioDone.worker = true; radioAt([['sp_worker', 'r_worker']]); }
        KH.telemetry.log('rescue', { id: w.id });
      }
    });

    // Atış / bağlamsal etkileşim
    var it = findInteract(); G.ctx = it;
    if (pressed.fire && it) interact(it);
    else if (I.fire && p.fireCd <= 0 && p.lag <= 0 && p.dodgeT <= 0) { if (p.mode === 'maki') makiShove(); else shoot(); }
  }

  // ================= Düşmanlar =================
  function hitEnemy(e, dmg, fromX, force) {
    if (e.dead) return false;
    if (e.type === 'shutter' && !force && e.state !== 'open' && (fromX - cx(e)) * e.face > 0) {
      sfx('tink'); burst(cx(e) + e.face * 9, cy(e), 3, '#dfe7ef', 60); return false;
    }
    e.hp -= dmg; e.flash = 0.1; e.vx += sign(cx(e) - fromX) * 50;
    if (e.hp <= 0) { e.dead = true; burst(cx(e), cy(e), 12, '#e36a8f', 120); sfx('pop'); } else sfx('hit');
    return true;
  }
  function edgeAhead(e) { return !solidAt(e.face > 0 ? e.x + e.w + 2 : e.x - 2, e.y + e.h + 3); }

  function updateEnemy(e, dt) {
    var p = G.p, d = TUNE[e.type], dx = cx(p) - cx(e), dy = cy(p) - cy(e), adx = Math.abs(dx);
    e.flash = Math.max(0, e.flash - dt); e.cd = Math.max(0, e.cd - dt); e.t -= dt;

    if (e.type === 'beetle') {
      if (e.state === 'walk') {
        e.vx = approach(e.vx, e.face * d.walk, 300 * dt);
        if (e.onGround && (e.hitWall || edgeAhead(e) || Math.abs(cx(e) - e.home) > 44 && sign(cx(e) - e.home) === e.face)) e.face = -e.face;
        if (e.onGround && e.cd <= 0 && adx < d.sense && Math.abs(dy) < 44) { e.state = 'crouch'; e.t = d.crouch; e.face = sign(dx) || 1; e.vx = 0; sfx('crouch'); }
      } else if (e.state === 'crouch') {
        e.vx = 0;
        if (e.t <= 0) { e.state = 'leap'; e.vx = clamp(dx / 0.66, -d.leapVx, d.leapVx); e.vy = -d.leapVy; e.onGround = false; }
      } else if (e.state === 'leap') {
        if (e.onGround) { e.state = 'rest'; e.t = d.rest; e.vx = 0; }
      } else if (e.state === 'rest') {
        e.vx = approach(e.vx, 0, 600 * dt);
        if (e.t <= 0) { e.state = 'walk'; e.cd = 0.5; e.home = cx(e); }
      }
      e.vy = Math.min(e.vy + TUNE.gravity * dt, TUNE.maxFall); moveBody(e, dt);
    } else if (e.type === 'shutter') {
      if (e.state === 'guard') {
        if (adx < d.sense && Math.abs(dy) < 40) { e.face = sign(dx) || e.face; e.vx = edgeAhead(e) ? 0 : e.face * d.walk; } else e.vx = 0;
        if (e.cd <= 0 && adx < d.trigger && Math.abs(dy) < 30) { e.state = 'windup'; e.t = d.windup; e.vx = 0; sfx('warn'); }
      } else if (e.state === 'windup') {
        e.vx = 0; if (e.t <= 0) { e.state = 'lunge'; e.t = d.lungeTime; sfx('dodge'); }
      } else if (e.state === 'lunge') {
        e.vx = edgeAhead(e) ? 0 : e.face * d.lungeSpeed;
        if (e.t <= 0 || e.hitWall) { e.state = 'open'; e.t = d.open; e.vx = 0; }
      } else if (e.state === 'open') {
        e.vx = approach(e.vx, 0, 900 * dt); if (e.t <= 0) { e.state = 'guard'; e.cd = 0.5; }
      }
      e.vy = Math.min(e.vy + TUNE.gravity * dt, TUNE.maxFall); moveBody(e, dt);
    } else if (e.type === 'lantern') {
      e.bob = (e.bob || 0) + dt;
      if (e.state === 'hover') {
        if (adx < d.sense) e.x += clamp(dx, -1, 1) * d.speed * dt * (adx > 6 ? 1 : 0);
        e.y = e.baseY + Math.sin(e.bob * 2.4) * 4;
        if (e.cd <= 0 && adx < 60) { e.state = 'warn'; e.t = d.warn; sfx('whistle'); }
      } else if (e.state === 'warn') {
        if (e.t <= 0) { G.bolts.push({ x: cx(e) - 3, y: e.y + e.h, w: 6, h: 10, vy: d.boltV }); e.state = 'hover'; e.cd = d.cd; }
      }
    }
    // Temas
    if (!e.dead && overlap(e, p)) {
      if (p.mode === 'maki') {
        if (p.inv <= 0) { hitEnemy(e, TUNE.maki.shoveDmg, cx(p), true); G.maki.e -= TUNE.maki.ramCost; p.inv = 0.3; shake(3); }
      } else if (!(e.type === 'shutter' && e.state === 'open') && !(e.type === 'beetle' && e.state === 'rest')) hurtPlayer(1, cx(e));
    }
    if (e.y > G.H + 40) e.dead = true;
  }

  // ================= Boss: Kanca-9 =================
  function startBoss() {
    var L = G.L.boss, B = TUNE.boss;
    G.bossOn = true; G.arenaWall.on = true; rebuildCol();
    G.boss = {
      hp: B.hp, maxHp: B.hp, phase: 0, state: 'intro', t: 1.6, seq: 0, floor: L.floor * T, railY: L.floor * T - B.railH,
      x0: L.x0 * T + 8, x1: L.x1 * T - 8, cx: (L.x0 + L.x1) / 2 * T, cy: L.floor * T - B.railH + 34, dir: 1, shadowX: 0, beeps: 0, hinted: false, w: 0, h: 0
    };
    if (!G.radioDone.boss) { G.radioDone.boss = true; radioAt([['sp_mihver', 'r_boss1']]); }
    KH.telemetry.log('boss_start', {});
  }
  function bossCore() { var b = G.boss; return { x: b.cx - 14, y: b.floor - 30, w: 28, h: 30 }; }
  function bossClaw() { var b = G.boss; return { x: b.cx - 14, y: b.cy - 28, w: 28, h: 28 }; }
  function hitBoss(dmg) {
    var b = G.boss, B = TUNE.boss; if (!b || b.state !== 'locked') return;
    b.hp -= dmg; b.flash = 0.08; sfx('hit'); burst(b.cx, b.floor - 18, 3, '#ffd866', 90);
    var ph = b.hp <= B.phase3 ? 2 : b.hp <= B.phase2 ? 1 : 0;
    if (ph !== b.phase) { b.phase = ph; b.seq = 0; shake(6); sfx('crash'); }
    if (b.hp <= 0) {
      b.state = 'dead'; b.t = 1.8; G.state = 'bossdead'; shake(10); sfx('slam'); KH.haptic(120);
      G.enemies.forEach(function (e) { e.dead = true; }); G.bolts = [];
    }
  }
  function updateBoss(dt) {
    var b = G.boss, B = TUNE.boss, p = G.p, ph = b.phase, hang = b.railY + 34;
    b.t -= dt; b.flash = Math.max(0, (b.flash || 0) - dt);
    switch (b.state) {
      case 'intro': b.cy = hang; if (b.t <= 0) { b.state = 'idle'; b.t = 0.6; } break;
      case 'idle':
        b.cx = approach(b.cx, clamp(cx(p), b.x0 + 20, b.x1 - 20), 60 * dt); b.cy = approach(b.cy, hang, 300 * dt);
        if (b.t <= 0) {
          var pat = B.patterns[ph], a = pat[b.seq % pat.length]; b.seq++;
          if (a === 'spawn') {
            if (G.enemies.filter(function (e) { return !e.dead; }).length < 2) {
              var sx = cx(p) < (b.x0 + b.x1) / 2 ? b.x1 - 40 : b.x0 + 40, e = spawnEnemy('beetle', sx, b.railY + 20);
              e.state = 'leap'; G.enemies.push(e); sfx('warn');
            }
            b.t = 0.5;
          } else if (a === 'sweep' || a === 'sweep2') {
            b.dir = cx(p) < (b.x0 + b.x1) / 2 ? -1 : 1; b.again = a === 'sweep2';
            b.state = 'sweepWarn'; b.t = B.sweepWarn[ph]; b.warnT = b.t; b.beeps = 0;
          } else { b.lockAfter = a === 'slamLock'; b.state = 'slamTrack'; b.t = B.slamTrack; b.shadowX = b.cx; }
        }
        break;
      case 'sweepWarn':
        var sx0 = b.dir > 0 ? b.x0 + 14 : b.x1 - 14;
        b.cx = approach(b.cx, sx0, 520 * dt); b.cy = approach(b.cy, b.floor, 260 * dt);
        var prog = 1 - b.t / b.warnT; if (prog * 3 > b.beeps) { b.beeps++; sfx('warn'); }
        if (b.t <= 0) { b.cx = sx0; b.cy = b.floor; b.state = 'sweep'; sfx('warn2'); }
        break;
      case 'sweep':
        b.cx += b.dir * B.sweepSpeed[ph] * dt;
        if (overlap(bossClaw(), p)) hurtPlayer(1, b.cx - b.dir * 20);
        if ((b.dir > 0 && b.cx >= b.x1 - 14) || (b.dir < 0 && b.cx <= b.x0 + 14)) {
          if (b.again) { b.again = false; b.dir = -b.dir; b.state = 'sweepWarn'; b.t = B.sweepWarn[ph] * 0.75; b.warnT = b.t; b.beeps = 0; }
          else { b.state = 'idle'; b.t = B.idle; }
        }
        break;
      case 'slamTrack':
        b.shadowX = approach(b.shadowX, clamp(cx(p), b.x0 + 16, b.x1 - 16), 210 * dt);
        b.cx = approach(b.cx, b.shadowX, 400 * dt); b.cy = approach(b.cy, hang, 300 * dt);
        if (b.t <= 0) { b.state = 'slamLock'; b.t = B.slamLock; sfx('warn2'); }
        break;
      case 'slamLock': b.cx = approach(b.cx, b.shadowX, 600 * dt); if (b.t <= 0) { b.cx = b.shadowX; b.state = 'slamDrop'; } break;
      case 'slamDrop':
        b.cy += 1000 * dt;
        if (b.cy >= b.floor) {
          b.cy = b.floor; shake(8); sfx('slam'); KH.haptic(50); burst(b.cx, b.floor, 14, '#cfd8e3', 150);
          if (Math.abs(cx(p) - b.cx) < B.slamRadius && p.y + p.h > b.floor - 34) hurtPlayer(1, b.cx);
          if (b.lockAfter) {
            b.state = 'locked'; b.t = B.locked[ph];
            if (!b.hinted) { b.hinted = true; radioAt([['sp_sera', 'r_boss_open']]); }
          } else { b.state = 'rise'; b.t = 0.45; }
        }
        break;
      case 'locked': if (b.t <= 0) { b.state = 'rise'; b.t = 0.6; } break;
      case 'rise': b.cy = approach(b.cy, hang, 260 * dt); if (b.t <= 0) { b.state = 'idle'; b.t = B.idle * (ph === 2 ? 0.7 : 1); } break;
    }
  }

  // ================= Dünya adımı =================
  function updateWorld(dt) {
    var p = G.p, L = G.L, i;
    G.time += dt;

    // Asansör
    var l = G.lift, riding = p.ride === l; l.prevY = l.y;
    if (l.on) {
      if (l.phase === 'bottom') { if (riding) { l.t += dt; if (l.t > 0.35) l.phase = 'up'; } else l.t = 0; }
      else if (l.phase === 'up') { l.y -= 70 * dt; if (l.y <= l.y1) { l.y = l.y1; l.phase = 'top'; l.t = 0; } }
      else if (l.phase === 'top') { l.t += dt; if ((!riding && l.t > 1) || l.t > 4) l.phase = 'down'; }
      else { l.y += 88 * dt; if (l.y >= l.y0) { l.y = l.y0; l.phase = 'bottom'; l.t = 0; } }
    }
    // Tek yönlü kepenk: yalnız soldan yaklaşınca açılır
    var g = G.gate, near = cx(p) > g.x - 56 && p.x < g.x + g.w + 2 && p.y + p.h > g.y && p.y < g.y + g.h;
    if (near !== g.open) { g.open = near; rebuildCol(); if (near) sfx('door'); }
    g.lift = approach(g.lift, g.open ? 1 : 0, dt * 5);

    updatePlayer(dt);

    // Elektrik panelleri (tünel)
    var P = TUNE.panel, cyc = P.off + P.warn + P.on;
    for (i = 0; i < G.panels.length; i++) {
      var pn = G.panels[i], ph = (G.time + pn.phase) % cyc, stt = ph < P.off ? 'off' : ph < P.off + P.warn ? 'warn' : 'on';
      if (stt !== pn.state) { pn.state = stt; if (inView(pn, 0)) { if (stt === 'warn') sfx('buzz'); else if (stt === 'on') sfx('warn2'); } }
      if (stt === 'on' && p.onGround && p.x + p.w > pn.x && p.x < pn.x + pn.w && Math.abs(p.y + p.h - pn.y - 3) < 4) hurtPlayer(1, cx(p) - p.face);
    }

    for (i = 0; i < G.enemies.length; i++) { var e = G.enemies[i]; if (!e.dead && inView(e)) updateEnemy(e, dt); }

    // Kıvılcımlar
    for (i = G.shots.length - 1; i >= 0; i--) {
      var s = G.shots[i], gone = false, k;
      s.x += s.vx * dt; s.y += s.vy * dt; s.life -= dt;
      var box = { x: s.x - 3, y: s.y - 3, w: 6, h: 6 };
      for (k = 0; k < G.enemies.length && !gone; k++) {
        var en = G.enemies[k];
        if (!en.dead && inView(en) && overlap(box, en)) { hitEnemy(en, 1, s.x - s.vx * 0.05); gone = true; }
      }
      if (!gone && G.boss && G.boss.state !== 'dead') {
        if (G.boss.state === 'locked' && overlap(box, bossCore())) { hitBoss(1); gone = true; }
        else if (overlap(box, bossClaw())) { sfx('tink'); gone = true; }
      }
      if (!gone) for (k = 0; k < G.col.length; k++) {
        var so = G.col[k];
        if (s.x >= so.x && s.x < so.x + so.w && s.y >= so.y && s.y < so.y + so.h) {
          gone = true;
          if (so.kind === 'crate' && so.alive) { so.hp--; sfx('hit'); if (so.hp <= 0) breakBlock(so); }
          else if (so.kind === 'barricade') sfx('tink');
          break;
        }
      }
      if (gone || s.life <= 0) { burst(s.x, s.y, 2, '#ffd866', 50); G.shots.splice(i, 1); }
    }
    // Fener cıvataları
    for (i = G.bolts.length - 1; i >= 0; i--) {
      var b = G.bolts[i]; b.y += b.vy * dt;
      if (overlap(b, p)) { hurtPlayer(1, cx(b)); G.bolts.splice(i, 1); continue; }
      if (solidAt(cx(b), b.y + b.h) || b.y > G.H) { burst(cx(b), b.y + b.h, 5, '#ffe9a0', 70); G.bolts.splice(i, 1); }
    }

    // Telsiz tetikleri, kontrol noktaları, boss
    for (i = 0; i < L.radio.length; i++) if (!G.radioDone[i] && p.x >= L.radio[i].x * T) { G.radioDone[i] = true; radioAt(L.radio[i].lines); }
    for (i = 0; i < L.checkpoints.length; i++) {
      var c = L.checkpoints[i], curIdx = L.checkpoints.indexOf(cpDef(L, G.cp));
      if (i > curIdx && p.x >= c.x * T && Math.abs(p.y + p.h - c.floor * T) < 40 && !(c.storyOnly && G.difficulty !== 'story')) reachCheckpoint(c);
    }
    if (!G.bossOn && p.x > L.boss.trigger * T) startBoss();
    if (G.boss && G.boss.state !== 'dead') updateBoss(dt);
  }

  function reachCheckpoint(c) {
    G.cp = c.id;
    if (c.beacon) { G.p.hp = G.p.maxHp; sfx('save'); burst(c.x * T, c.floor * T - 30, 12, '#7fd6ff', 80); }
    toast('checkpoint');
    KH.save.data.checkpoint = { level: G.L.id, id: c.id, time: G.time, damage: G.damage, deaths: G.deaths, rescued: G.rescued.slice(), route: G.route, difficulty: G.difficulty };
    KH.save.write();
    KH.telemetry.log('checkpoint', { id: c.id, time: Math.round(G.time) });
  }

  function finish() {
    var sd = KH.save.data, g = TUNE.grade, pts = 0, n = G.rescued.length;
    pts += G.time <= g.fast ? 2 : G.time <= g.ok ? 1 : 0;
    pts += G.damage === 0 ? 2 : G.damage <= 2 ? 1 : 0;
    pts += n >= 2 ? 2 : n;
    var grade = pts >= 5 ? 'S' : pts === 4 ? 'A' : pts >= 2 ? 'B' : 'C';
    var route = G.route || 'service', key = G.L.id + '.ada.' + G.difficulty, best = sd.best[key];
    if (!best || G.time < best.time) sd.best[key] = { time: G.time, grade: grade };
    if (sd.routesSeen.indexOf(route) < 0) sd.routesSeen.push(route);
    G.rescued.forEach(function (id) { if (sd.rescuedEver.indexOf(id) < 0) sd.rescuedEver.push(id); });
    var hidden = n >= G.L.workers.length;
    if (hidden && sd.badges.indexOf('liman_all') < 0) sd.badges.push('liman_all');
    sd.checkpoint = null; KH.save.write();
    KH.telemetry.log('level_complete', { time: Math.round(G.time), route: route, rescued: n, damage: G.damage, deaths: G.deaths });
    G.state = 'result'; running = false;
    hooks.result({ time: G.time, rescued: n, workers: G.L.workers.length, damage: G.damage, route: route, grade: grade, best: sd.best[key], routesSeen: sd.routesSeen.slice(), hidden: hidden });
  }

  function step(dt) {
    if (!G) return;
    for (var k in I) { pressed[k] = I[k] && !prev[k]; prev[k] = I[k]; }
    var i, pt;
    if (G.state === 'play') updateWorld(dt);
    else if (G.state === 'dead') { G.t -= dt; if (G.t <= 0) { buildWorld(G.cp); toast('retry'); } }
    else if (G.state === 'bossdead') {
      var b = G.boss; b.t -= dt; b.cy = approach(b.cy, b.floor, 200 * dt);
      if (Math.random() < 0.3) burst(b.cx + (Math.random() - 0.5) * 40, b.cy - Math.random() * 40, 2, '#ffd866', 120);
      G.p.vx = approach(G.p.vx, 0, 600 * dt); G.p.vy = Math.min(G.p.vy + TUNE.gravity * dt, TUNE.maxFall); moveBody(G.p, dt);
      if (b.t <= 0) { G.state = 'outro'; G.outroT = 0; G.lampN = 0; radioAt([['sp_sera', 'r_win']]); }
    } else if (G.state === 'outro') {
      G.outroT += dt;
      var n = Math.min(3 + G.rescued.length, Math.floor(G.outroT / 0.4));   // ışıklar sırayla: 3 hat + kurtarılan her işçi
      if (n > G.lampN) { G.lampN = n; sfx('lamp'); }
      G.p.vy = Math.min(G.p.vy + TUNE.gravity * dt, TUNE.maxFall); G.p.vx = 0; moveBody(G.p, dt);
      if (G.outroT > 3.4) finish();
    }
    for (i = G.parts.length - 1; i >= 0; i--) {
      pt = G.parts[i]; pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 300 * dt;
      if (pt.life <= 0) G.parts.splice(i, 1);
    }
    if (G.toast) { G.toast.t -= dt; if (G.toast.t <= 0) G.toast = null; }
    G.shake = Math.max(0, G.shake - 30 * dt); G.fade = Math.max(0, G.fade - 2.2 * dt); G.flash = Math.max(0, G.flash - dt);
    camTarget(false, dt);
    hooks.context(G.ctx ? G.ctx.type : null);
  }

  // ================= Kamera =================
  function camTarget(snap, dt) {
    var p = G.p, tx = cx(p) - viewW / 2 + p.face * 36, ty = cy(p) - 150;
    if (G.bossOn) { var B = G.L.boss; tx = (B.x0 + B.x1) / 2 * T - viewW / 2; ty = B.floor * T - 190; }
    tx = clamp(tx, 0, G.W - viewW); ty = clamp(ty, 0, G.H - VIEW_H);
    if (snap) { G.cam.x = tx; G.cam.y = ty; return; }
    G.cam.x += (tx - G.cam.x) * Math.min(1, dt * 6); G.cam.y += (ty - G.cam.y) * Math.min(1, dt * 5);
  }

  // ================= Çizim =================
  var COL = { pier: '#3a3027', ground: '#252f3d', wall: '#1a222e', container: '#7a4326', crate: '#6b5334', roof: '#3b4758' };
  function R(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
  function hash(n) { var x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
  function text(str, x, y, size, c, align) {
    ctx.font = '600 ' + size + 'px system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans Arabic", "Noto Sans SC", sans-serif';
    ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = c; ctx.fillText(str, x, y);
  }
  function label(str, x, y, size) {
    ctx.font = '600 ' + size + 'px system-ui, -apple-system, "Segoe UI", "Noto Sans", "Noto Sans Arabic", "Noto Sans SC", sans-serif';
    var w = ctx.measureText(str).width + 10;
    R(x - w / 2, y - size * 0.8, w, size * 1.6, 'rgba(8,14,24,.78)');
    text(str, x, y + 0.5, size, '#e8eef5');
  }

  function drawBackground() {
    var g = ctx.createLinearGradient(0, 0, 0, VIEW_H);
    g.addColorStop(0, '#0a1422'); g.addColorStop(1, '#172a43');
    ctx.fillStyle = g; ctx.fillRect(0, 0, viewW, VIEW_H);
    var i, x, h, c = G.cam, lit = G.state === 'outro' || G.state === 'result';
    for (i = 0; i < 60; i++) {           // uzak: şehir silueti
      x = i * 70 - c.x * 0.15; if (x < -80 || x > viewW) continue;
      h = 40 + hash(i) * 90; R(x, 200 - h - c.y * 0.15, 50 + hash(i + 9) * 16, h + 120, '#0f1d30');
      if (lit) R(x + 8, 210 - h - c.y * 0.15, 4, 4, '#ffd866');
    }
    for (i = 0; i < 30; i++) {           // orta: vinç ve depo siluetleri
      x = i * 190 - c.x * 0.45 + 40; if (x < -120 || x > viewW) continue;
      var by = 236 - c.y * 0.45; h = 60 + hash(i + 3) * 60;
      R(x, by - h, 8, h + 100, '#14253b'); R(x - 20, by - h, 70, 6, '#14253b'); R(x + 40, by - h, 2, 26, '#14253b');
    }
  }
  function drawRain() {
    ctx.strokeStyle = 'rgba(160,190,225,.22)'; ctx.lineWidth = 1; ctx.beginPath();
    var t = performance.now() / 1000;
    for (var i = 0; i < 46; i++) {
      var x = (hash(i) * (viewW + 80) + t * 40 * (0.7 + hash(i + 5)) - G.cam.x * 0.6) % (viewW + 80); if (x < 0) x += viewW + 80;
      var y = (hash(i + 20) * VIEW_H + t * 420 * (0.7 + hash(i + 7) * 0.6)) % VIEW_H;
      ctx.moveTo(x - 40, y); ctx.lineTo(x - 43, y + 9);
    }
    ctx.stroke();
  }

  function drawWorld() {
    var i, s, L = G.L, p = G.p, t = G.time;
    for (i = 0; i < L.backdrops.length; i++) { s = L.backdrops[i]; R(s[0] * T, s[1] * T, s[2] * T, s[3] * T, s[4]); }
    for (i = 0; i < G.statics.length; i++) {
      s = G.statics[i]; if (!inView(s, 0)) continue;
      R(s.x, s.y, s.w, s.h, COL[s.kind] || '#252f3d');
      R(s.x, s.y, s.w, 2, s.kind === 'container' ? '#a35c35' : s.kind === 'pier' ? '#5c4b3a' : '#4d5d70');
      if (s.kind === 'container') for (var k = 6; k < s.w; k += 10) R(s.x + k, s.y + 4, 2, s.h - 6, '#63351d');
    }
    for (i = 0; i < G.plats.length; i++) {
      s = G.plats[i]; if (s.lift) continue;
      R(s.x, s.y, s.w, 4, '#5f7186'); for (k = 4; k < s.w; k += 12) R(s.x + k, s.y + 4, 2, 5, '#3b4758');
    }
    // Asansör
    var l = G.lift; R(l.x + l.w / 2 - 2, l.y1 - 20, 4, l.y0 - l.y1 + 20, '#1c2836');
    R(l.x, l.y, l.w, 5, l.on ? '#4aa8ff' : '#3b4758'); R(l.x + 4, l.y + 5, l.w - 8, 2, '#22303f');
    if (l.on) { ctx.fillStyle = '#bfe2ff'; tri(l.x + l.w / 2, l.y - 10 - Math.sin(t * 5) * 2, 6, -1); }
    // Kırılganlar
    for (i = 0; i < G.blocks.length; i++) {
      s = G.blocks[i]; if (!s.alive) continue;
      if (s.kind === 'barricade') {
        R(s.x, s.y, s.w, s.h, '#59402a');
        ctx.strokeStyle = '#d9a25a'; ctx.lineWidth = 2; ctx.beginPath();
        for (k = 0; k < s.h; k += 16) { ctx.moveTo(s.x, s.y + k); ctx.lineTo(s.x + s.w, s.y + k + 16); ctx.moveTo(s.x + s.w, s.y + k); ctx.lineTo(s.x, s.y + k + 16); }
        ctx.stroke();
      } else { R(s.x, s.y, s.w, s.h, '#8a6a45'); ctx.strokeStyle = '#5b452c'; ctx.lineWidth = 1.5; ctx.strokeRect(s.x + 2, s.y + 2, s.w - 4, s.h - 4); ctx.beginPath(); ctx.moveTo(s.x + 2, s.y + 2); ctx.lineTo(s.x + s.w - 2, s.y + s.h - 2); ctx.stroke(); }
    }
    // Kepenk
    var g = G.gate; R(g.x, g.y, g.w, g.h * (1 - g.lift), '#6c7c8f');
    ctx.fillStyle = '#e8eef5'; tri(g.x - 10, g.y + g.h - 30, 5, 2);
    // Seçim tabelası
    drawSign(L.sign.x * T, L.sign.floor * T);
    // Soketler
    for (i = 0; i < G.sockets.length; i++) drawSocket(G.sockets[i]);
    // Hücre
    if (!G.cell.taken) {
      var cyy = G.cell.y + Math.sin(t * 3) * 3; drawCell(G.cell.x, cyy, 1);
      ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(G.cell.x, cyy + 6, 13 + Math.sin(t * 3) * 2, 0, 6.283); ctx.stroke();
    }
    // Kapılar
    for (i = 0; i < G.doors.length; i++) {
      s = G.doors[i]; R(s.x - 9, s.y - 28, 18, 28, '#1b2634'); ctx.strokeStyle = '#8fa3b8'; ctx.lineWidth = 1.5; ctx.strokeRect(s.x - 9, s.y - 28, 18, 28);
      walker(s.x, s.y - 40, '#e8eef5'); if (s.exit) { ctx.fillStyle = '#e8eef5'; tri(s.x + 12, s.y - 40, 4, -1); }
    }
    // İpuçları
    for (i = 0; i < L.hints.length; i++) { s = L.hints[i]; if (Math.abs(s.x * T - cx(p)) < viewW) label(KH.t(s.key), s.x * T, s.floor * T - 58, 8.5); }
    // Kontrol noktası feneri
    var mc = cpDef(L, 'merge'), on = G.cp === 'merge';
    R(mc.x * T - 2, mc.floor * T - 34, 4, 34, '#56677a'); R(mc.x * T - 6, mc.floor * T - 42, 12, 9, on ? '#7fd6ff' : '#2a3848');
    // İşçiler
    for (i = 0; i < G.workers.length; i++) {
      s = G.workers[i];
      if (s.saved) { R(s.x - 1, s.y + 6, 2, 12, '#3d5c44'); R(s.x - 4, s.y + 2, 8, 5, '#9be7a0'); continue; }
      R(s.x - 4, s.y + 6, 8, 12, '#3f8f6a'); R(s.x - 3, s.y, 6, 6, '#f0d2b0'); R(s.x - 4, s.y - 2, 8, 3, '#ffd866');
      var wv = Math.sin(t * 8) * 3; R(s.x + 4, s.y + 2 + wv, 2, 6, '#f0d2b0');
      ctx.strokeStyle = '#9be7a0'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(s.x, s.y - 12, 4, 0, 6.283); ctx.moveTo(s.x - 2, s.y - 12); ctx.lineTo(s.x + 2, s.y - 12); ctx.moveTo(s.x, s.y - 14); ctx.lineTo(s.x, s.y - 10); ctx.stroke();
    }
    // Paneller
    for (i = 0; i < G.panels.length; i++) {
      s = G.panels[i]; R(s.x, s.y, s.w, 3, s.state === 'on' ? '#ffffff' : s.state === 'warn' ? '#c9a531' : '#3a4656');
      if (s.state !== 'off') {
        ctx.strokeStyle = s.state === 'on' ? '#9fe4ff' : '#ffd866'; ctx.lineWidth = s.state === 'on' ? 2 : 1;
        if (s.state === 'on' || Math.floor(t * 12) % 2) for (k = 6; k < s.w; k += 12) {
          var hh = s.state === 'on' ? 14 : 7; ctx.beginPath(); ctx.moveTo(s.x + k, s.y); ctx.lineTo(s.x + k - 3, s.y - hh * 0.4); ctx.lineTo(s.x + k + 3, s.y - hh * 0.6); ctx.lineTo(s.x + k, s.y - hh); ctx.stroke();
        }
      }
    }
    // Maki (binilmemişken)
    if (G.maki.state !== 'ridden') drawMaki(G.maki.x, G.maki.y, 1, G.maki.state, false);
    // Düşmanlar
    for (i = 0; i < G.enemies.length; i++) if (!G.enemies[i].dead && inView(G.enemies[i], 40)) drawEnemy(G.enemies[i]);
    for (i = 0; i < G.bolts.length; i++) { s = G.bolts[i]; R(s.x, s.y, s.w, s.h, '#fff3c4'); R(s.x + 2, s.y - 6, 2, 6, 'rgba(255,243,196,.5)'); }
    if (G.boss) drawBoss();
    // Oyuncu
    if (!p.dead) drawPlayer();
    for (i = 0; i < G.shots.length; i++) { s = G.shots[i]; R(s.x - 3, s.y - 1.5, 6, 3, '#fff3c4'); R(s.x - 1.5, s.y - 3, 3, 6, '#ffd866'); }
    for (i = 0; i < G.parts.length; i++) { s = G.parts[i]; R(s.x, s.y, s.s, s.s, s.c); }
    // Bağlam balonu
    if (G.ctx) { var o = G.ctx.o; label('✋ ' + KH.t('interact'), o.x, o.y - (G.ctx.type === 'door' ? 54 : 44), 8.5); }
  }
  function tri(x, y, r, dir) {   // dir: -1 yukarı, 1 aşağı, 2 sağ
    ctx.beginPath();
    if (dir === 2) { ctx.moveTo(x - r, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x - r, y + r); }
    else { ctx.moveTo(x - r, y - r * dir); ctx.lineTo(x + r, y - r * dir); ctx.lineTo(x, y + r * dir); }
    ctx.closePath(); ctx.fill();
  }
  function walker(x, y, c) { R(x - 1.5, y - 6, 3, 3, c); R(x - 1.5, y - 2, 3, 5, c); R(x - 3, y + 3, 2, 4, c); R(x + 1, y + 3, 2, 4, c); }
  function drawCell(x, y, sc) { R(x - 4 * sc, y, 8 * sc, 13 * sc, '#e8eef5'); R(x - 2 * sc, y - 2 * sc, 4 * sc, 2 * sc, '#e8eef5'); R(x - 2.5 * sc, y + 3 * sc, 5 * sc, 8 * sc, '#39c5a0'); }
  function socketShape(kind, x, y, r, lit) {
    if (kind === 'yellow') { R(x - r, y - r, r * 2, r * 2, lit ? '#f2c230' : '#6b5a1e'); R(x - r * 0.4, y - r * 0.4, r * 0.8, r * 0.8, '#1b2634'); }
    else { ctx.fillStyle = lit ? '#4aa8ff' : '#234a70'; ctx.beginPath(); ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.3, y); ctx.lineTo(x, y + r * 1.3); ctx.lineTo(x - r * 1.3, y); ctx.closePath(); ctx.fill(); R(x - r * 0.35, y - r * 0.35, r * 0.7, r * 0.7, '#1b2634'); }
  }
  function drawSocket(s) {
    R(s.x - 2, s.y - 22, 4, 22, '#56677a');
    socketShape(s.kind, s.x, s.y - 28, 7, !G.cellUsed || s.used);
    if (!G.cellUsed && G.hasCell) { ctx.fillStyle = '#e8eef5'; tri(s.x, s.y - 44 - Math.sin(G.time * 5) * 2, 4, 1); }
  }
  function drawSign(x, y) {
    var w = 70, h = 54, top = y - 86;
    R(x + 4, y - 32, 3, 32, '#56677a'); R(x + w - 7, y - 32, 3, 32, '#56677a');
    R(x, top, w, h, 'rgba(8,14,24,.9)'); ctx.strokeStyle = '#8fa3b8'; ctx.lineWidth = 1; ctx.strokeRect(x, top, w, h);
    text(KH.t('sign_title'), x + w / 2, top + 7, 6, '#ffd866');
    drawCell(x + 9, top + 14, 0.55); text('→', x + 18, top + 18, 7, '#e8eef5'); socketShape('yellow', x + 27, top + 18, 3.5, true);
    text(KH.t('sign_yellow'), x + 34, top + 18, 5.5, '#e8eef5', 'left');
    drawCell(x + 9, top + 27, 0.55); text('→', x + 18, top + 31, 7, '#e8eef5'); socketShape('blue', x + 27, top + 31, 3, true);
    text(KH.t('sign_blue'), x + 34, top + 31, 5.5, '#e8eef5', 'left');
    walker(x + 10, top + 44, '#e8eef5'); text('→', x + 18, top + 44, 7, '#e8eef5'); R(x + 24, top + 39, 6, 10, '#8fa3b8');
    text(KH.t('sign_door'), x + 34, top + 44, 5.5, '#e8eef5', 'left');
  }
  function drawMaki(x, y, face, state, rider) {
    var M = TUNE.maki, t = G.time, sq = rider ? Math.abs(Math.sin(G.p.anim * 0.09)) * 2 : 0, on = state === 'ready' || state === 'ridden';
    var body = state === 'spent' ? '#4b4a3c' : '#8e7a2c';
    // yaylı bacaklar
    ctx.strokeStyle = '#c9ccd2'; ctx.lineWidth = 2; ctx.beginPath();
    for (var k = 0; k < 2; k++) { var lx = x + 6 + k * 14, ly = y + 18 + sq; ctx.moveTo(lx, ly); ctx.lineTo(lx - 3, ly + 3); ctx.lineTo(lx + 3, ly + 6); ctx.lineTo(lx - 3, ly + 9); ctx.lineTo(lx, y + M.h); }
    ctx.stroke();
    R(x + 2, y + M.h - 3, 9, 3, '#5a6675'); R(x + 15, y + M.h - 3, 9, 3, '#5a6675');
    R(x, y + 4 + sq, M.w, 16, body); R(x + 3, y + 7 + sq, M.w - 6, 7, '#22303f');
    if (rider) R(x + 9, y + 6 + sq, 8, 8, '#ff8a2a');
    R(x + (face > 0 ? M.w - 4 : -3), y + 10 + sq, 7, 6, '#6d5f25');
    var lampOn = on && (state === 'ridden' || Math.floor(t * 4) % 2);
    ctx.fillStyle = lampOn ? '#ffe45c' : '#4a4422'; ctx.beginPath(); ctx.arc(x + M.w / 2, y + 2 + sq, 4, 0, 6.283); ctx.fill();
    if (lampOn) { ctx.fillStyle = 'rgba(255,228,92,.18)'; ctx.beginPath(); ctx.arc(x + M.w / 2, y + 2 + sq, 11, 0, 6.283); ctx.fill(); }
    if (state === 'ready') { ctx.fillStyle = '#ffe45c'; tri(x + M.w / 2, y - 14 - Math.sin(t * 5) * 2, 5, 1); }
    if (state === 'ridden' && G.p.shoveT > 0) R(face > 0 ? x + M.w : x - M.shoveReach, y + 6, M.shoveReach, 14, 'rgba(255,228,92,.45)');
  }
  function drawPlayer() {
    var p = G.p;
    if (p.hurtT > 0 && Math.floor(p.hurtT * 16) % 2) return;
    if (p.mode === 'maki') { drawMaki(p.x, p.y, p.face, 'ridden', true); return; }
    var x = p.x, y = p.y, f = p.face;
    if (p.dodgeT > 0) {
      R(x - f * 16, y + 9, 14, 9, 'rgba(255,138,42,.25)'); R(x - f * 8, y + 8, 14, 11, 'rgba(255,138,42,.45)'); R(x - 2, y + 7, 16, 13, '#ff8a2a'); return;
    }
    if (p.diving) {
      R(x + 1, y, 10, 16, '#ff8a2a'); ctx.fillStyle = '#ffd0a0'; tri(x + 6, y + 19, 6, 1);
      R(x + 4, y - 10, 1.5, 9, 'rgba(255,255,255,.5)'); R(x + 8, y - 7, 1.5, 6, 'rgba(255,255,255,.5)'); return;
    }
    var sw = p.onGround ? Math.sin(p.anim * 0.22) * 3 : 2;
    R(x + 2, y + 16, 3, 6 - (sw > 0 ? sw * 0.5 : 0), '#2a3a4d'); R(x + 7, y + 16, 3, 6 + (sw < 0 ? sw * 0.5 : 0), '#2a3a4d');
    R(x, y + 5, 12, 12, '#ff8a2a'); R(x + (f > 0 ? 3 : 1), y, 8, 6, '#f0d2b0'); R(x + (f > 0 ? 2 : 0), y - 1, 10, 3, '#ff8a2a');
    ctx.strokeStyle = '#c9ccd2'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x + (f > 0 ? -1 : 13), y + 10, 4, 0, 6.283); ctx.stroke();
    R(x + (f > 0 ? 10 : -4), y + 8, 6, 3, '#ffd866');
    if (p.swipeT > 0) {
      ctx.strokeStyle = '#fff3c4'; ctx.lineWidth = 3; ctx.beginPath();
      ctx.arc(cx(p), y + 10, TUNE.ada.swipeReach - 4, f > 0 ? -1.1 : Math.PI - 1.1, f > 0 ? 1.1 : Math.PI + 1.1, false); ctx.stroke();
    }
  }
  function drawEnemy(e) {
    var x = e.x, y = e.y, t = G.time, c;
    if (e.type === 'beetle') {
      c = e.flash > 0 ? '#fff' : '#c2456e';
      var sq = e.state === 'crouch' ? 4 : 0;
      R(x - sq / 2, y + sq, e.w + sq, e.h - sq, c); R(x + 2, y + sq - 2, e.w - 4, 3, '#8f2f50');
      R(x + (e.face > 0 ? e.w - 4 : 1), y + 3 + sq, 3, 2, '#fff');
      if (e.state === 'crouch') {      // uyarı: iki aşağı ok + titreme
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath();
        for (var k = 0; k < 2; k++) { var yy = y - 12 + k * 5; ctx.moveTo(cx(e) - 5, yy); ctx.lineTo(cx(e), yy + 4); ctx.lineTo(cx(e) + 5, yy); }
        ctx.stroke();
      }
    } else if (e.type === 'shutter') {
      c = e.flash > 0 ? '#fff' : '#7d8fa3';
      R(x + 2, y + 2, e.w - 4, e.h - 2, c); R(x + 4, y + 5, e.w - 8, 4, '#1b2634');
      var sx = e.face > 0 ? x + e.w - 2 : x - 4;
      if (e.state === 'open') {       // kalkan yere düşük: açıklık çerçevesi
        R(sx - (e.face > 0 ? 0 : 6), y + e.h - 4, 12, 4, '#cdd6e0');
        ctx.strokeStyle = '#9be7a0'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]); ctx.strokeRect(x, y, e.w, e.h); ctx.setLineDash([]);
      } else {
        var up = e.state === 'windup' ? -5 : 0; R(sx, y - 2 + up, 6, e.h + 2, '#dfe7ef'); for (var j = 2; j < e.h; j += 5) R(sx, y + j + up, 6, 1, '#7d8fa3');
        if (e.state === 'windup' && Math.floor(t * 14) % 2) { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(cx(e), y - 18); ctx.lineTo(cx(e) + 6, y - 7); ctx.lineTo(cx(e) - 6, y - 7); ctx.closePath(); ctx.fill(); R(cx(e) - 0.75, y - 14, 1.5, 4, '#1b2634'); }
      }
    } else {
      var fy = floorBelow(cx(e), e.y + e.h), warn = e.state === 'warn', blink = warn && Math.floor(t * 14) % 2;
      ctx.fillStyle = warn ? (blink ? 'rgba(255,255,255,.75)' : 'rgba(255,255,255,.3)') : 'rgba(0,0,0,.45)';
      ctx.beginPath(); ctx.ellipse(cx(e), fy + 1, warn ? 11 : 8, 2.5, 0, 0, 6.283); ctx.fill();
      if (warn) {
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(cx(e), fy + 1, 16, 4, 0, 0, 6.283); ctx.stroke();
        ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(cx(e), e.y + e.h); ctx.lineTo(cx(e), fy); ctx.stroke(); ctx.setLineDash([]);
      }
      c = e.flash > 0 ? '#fff' : '#ffe9a0';
      R(x + 3, y - 3, e.w - 6, 3, '#56677a'); R(x, y, e.w, e.h, '#56677a'); R(x + 3, y + 3, e.w - 6, e.h - 6, c);
    }
  }
  function drawBoss() {
    var b = G.boss, B = G.L.boss, t = G.time, i;
    R(B.x0 * T, b.railY - 8, (B.x1 - B.x0) * T, 6, '#33414f');
    for (i = B.x0 * T + 8; i < B.x1 * T; i += 24) R(i, b.railY - 2, 3, 4, '#22303f');
    // Lambalar (kapanışta sırayla yanar)
    B.lamps.forEach(function (lx, n) {
      var lit = (G.state === 'outro' || G.state === 'result') && n < (G.lampN || 0);
      R(lx * T - 1, b.floor - 46, 2, 46, '#33414f');
      ctx.fillStyle = lit ? '#ffe45c' : '#26323f'; ctx.beginPath(); ctx.arc(lx * T, b.floor - 48, 4, 0, 6.283); ctx.fill();
      if (lit) { ctx.fillStyle = 'rgba(255,228,92,.16)'; ctx.beginPath(); ctx.arc(lx * T, b.floor - 48, 22, 0, 6.283); ctx.fill(); }
    });
    // Uyarılar
    if (b.state === 'sweepWarn') {
      var on = Math.floor(t * 10) % 2; ctx.fillStyle = on ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.1)';
      ctx.fillRect(b.x0, b.floor - 26, b.x1 - b.x0, 26);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath();
      for (i = b.x0 + 20; i < b.x1 - 10; i += 34) { var ax = i + ((t * 60) % 34) * b.dir; ctx.moveTo(ax - 5 * b.dir, b.floor - 20); ctx.lineTo(ax + 4 * b.dir, b.floor - 13); ctx.lineTo(ax - 5 * b.dir, b.floor - 6); }
      ctx.stroke(); R(b.x0, b.floor - 27, b.x1 - b.x0, 1, '#fff');
    }
    if (b.state === 'slamTrack' || b.state === 'slamLock') {
      var lock = b.state === 'slamLock', r = lock ? 30 : 14 + (1 - b.t / TUNE.boss.slamTrack) * 16;
      ctx.fillStyle = lock && Math.floor(t * 16) % 2 ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.5)';
      ctx.beginPath(); ctx.ellipse(b.shadowX, b.floor + 1, r, 4, 0, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = lock ? 2 : 1; ctx.beginPath(); ctx.ellipse(b.shadowX, b.floor + 1, r + 4, 6, 0, 0, 6.283);
      ctx.moveTo(b.shadowX, b.floor - 8); ctx.lineTo(b.shadowX, b.floor + 2); ctx.stroke();
    }
    // Araba, halat, kepçe
    R(b.cx - 16, b.railY - 12, 32, 12, '#7a4326'); R(b.cx - 1, b.railY, 2, Math.max(0, b.cy - 28 - b.railY), '#c9ccd2');
    var top = b.cy - 28, locked = b.state === 'locked', c = b.flash > 0 ? '#fff' : '#a35c35';
    R(b.cx - 14, top, 28, 10, c); R(b.cx - 14, top + 10, 6, 18, c); R(b.cx + 8, top + 10, 6, 18, c);
    if (locked) {
      var pulse = 5 + Math.sin(t * 12) * 1.5; ctx.fillStyle = '#ffe45c'; ctx.beginPath(); ctx.arc(b.cx, top + 19, pulse, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]); ctx.strokeRect(b.cx - 17, top - 3, 34, 34); ctx.setLineDash([]);
      R(b.cx - 16, b.floor + 2, 32 * (b.t / TUNE.boss.locked[b.phase]), 2, '#ffe45c');
    } else { R(b.cx - 8, top + 10, 16, 14, '#4a2a18'); R(b.cx - 6, top + 14, 12, 2, '#33414f'); R(b.cx - 6, top + 18, 12, 2, '#33414f'); }
    if (G.arenaWall.on) R(G.arenaWall.x, 0, T, G.arenaWall.h, '#1a222e');
  }

  function drawHUD() {
    var p = G.p, i, x = 8;
    for (i = 0; i < p.maxHp; i++) { if (i < p.hp) R(x, 8, 9, 9, '#ff8a2a'); else { ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, 8.5, 8, 8); } x += 12; }
    x += 4;
    for (i = 0; i < G.workers.length; i++) { var sv = G.rescued.indexOf(G.workers[i].id) >= 0; walker(x + 3, 13, sv ? '#9be7a0' : 'rgba(255,255,255,.25)'); x += 10; }
    if (G.hasCell) { drawCell(x + 8, 7, 0.8); }
    if (p.mode === 'maki') {
      R(8, 24, 82, 7, 'rgba(8,14,24,.7)'); R(9, 25, 80 * clamp(G.maki.e / TUNE.maki.energy, 0, 1), 5, '#f2c230');
      ctx.fillStyle = '#ffe45c'; ctx.beginPath(); ctx.arc(97, 27.5, 3.5, 0, 6.283); ctx.fill();
    }
    var tm = G.time, mm = Math.floor(tm / 60), ss = (tm % 60).toFixed(1);
    text(mm + ':' + (ss.length < 4 ? '0' : '') + ss, viewW - 46, 13, 10, '#e8eef5', 'right');
    if (G.boss && G.state !== 'outro' && G.state !== 'result') {
      var b = G.boss, B = TUNE.boss, w = 170, bx = viewW / 2 - w / 2;
      var by = VIEW_H - 14;                      // alt orta: telsiz kutusu ve başparmak bölgeleri dışında
      text(KH.t('boss_name'), viewW / 2, by - 8, 8, '#e8eef5');
      R(bx - 1, by - 1, w + 2, 7, 'rgba(8,14,24,.8)'); R(bx, by, w * clamp(b.hp / b.maxHp, 0, 1), 5, '#d9663a');
      R(bx + w * B.phase2 / B.hp, by - 2, 1, 9, '#fff'); R(bx + w * B.phase3 / B.hp, by - 2, 1, 9, '#fff');
    }
    if (G.toast) label(KH.t(G.toast.key), viewW / 2, 62, 10);
  }

  function draw() {
    if (!G) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = '#0a1422'; ctx.fillRect(0, 0, canvas.width, canvas.height); return; }
    ctx.setTransform(pxScale, 0, 0, pxScale, 0, 0);
    drawBackground();
    var sx = G.shake ? (Math.random() - 0.5) * G.shake : 0, sy = G.shake ? (Math.random() - 0.5) * G.shake : 0;
    ctx.save(); ctx.translate(Math.round(-G.cam.x + sx), Math.round(-G.cam.y + sy));
    drawWorld(); ctx.restore();
    drawRain();
    if (G.flash > 0) { ctx.fillStyle = 'rgba(255,80,60,.18)'; ctx.fillRect(0, 0, viewW, VIEW_H); }
    drawHUD();
    var f = G.state === 'dead' ? 1 - Math.max(0, G.t - 0.3) / 0.8 : G.fade;
    if (f > 0) { ctx.fillStyle = 'rgba(5,9,15,' + clamp(f, 0, 1) + ')'; ctx.fillRect(0, 0, viewW, VIEW_H); }
  }

  // ================= Döngü ve dış arayüz =================
  function resize() {
    var W = window.innerWidth, H = window.innerHeight, sc = H / VIEW_H;
    viewW = clamp(W / sc, MIN_W, MAX_W);                   // uzun ekran daha geniş görmez: 585'te sınırlı
    if (viewW * sc > W) sc = W / viewW;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.width = Math.round(viewW * sc) + 'px'; canvas.style.height = Math.round(VIEW_H * sc) + 'px';
    canvas.width = Math.round(viewW * sc * dpr); canvas.height = Math.round(VIEW_H * sc * dpr);
    pxScale = canvas.width / viewW;
  }
  function frame(ts) {
    requestAnimationFrame(frame);
    if (S().fps30 && (frameN++ & 1)) return;
    var dt = Math.min(0.1, (ts - last) / 1000); last = ts;
    if (running && !manual) { acc += dt; var n = 0; while (acc >= STEP && n++ < 30) { step(STEP); acc -= STEP; } }
    draw();
  }

  KH.game = {
    hooks: hooks,
    init: function (c) { canvas = c; ctx = c.getContext('2d'); resize(); window.addEventListener('resize', resize); requestAnimationFrame(frame); },
    start: function (resume) { newRun('liman', resume); running = true; acc = 0; },
    pause: function () { running = false; }, resume: function () { if (G && G.state !== 'result') { running = true; acc = 0; } },
    stop: function () { running = false; G = null; },
    isRunning: function () { return running; }, active: function () { return !!G && G.state !== 'result'; },
    // test/hata ayıklama
    debug: {
      get G() { return G; }, step: function (n) { for (var i = 0; i < n; i++) step(STEP); },
      manual: function (v) { manual = v; }, warp: function (id) { buildWorld(id); }, draw: draw
    }
  };
})();
