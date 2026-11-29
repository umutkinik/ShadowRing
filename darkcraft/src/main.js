import * as THREE from 'three';
import { World } from './engine/world.js';
import { FX } from './engine/fx.js';
import { AudioManager } from './engine/audio.js';
import { loadModels } from './engine/assets.js';
import { Battle } from './battle.js';
import { Player } from './fps.js';
import {
  GAME_NAME, HERO_IDS, UNITS, ARMY_CAP, LINES, START_BAG, START_GATE, RELICS, FIGHTS, ENEMIES,
  mods as relicMods, fightPath, makeWave, STRINGS,
} from './data.js';

// ---------- profil ----------
const KEY = 'darkcraft_profile_v1';
const coarse = matchMedia('(pointer: coarse)').matches;
const profile = Object.assign({ lang: (navigator.language || 'en').startsWith('tr') ? 'tr' : 'en', quality: coarse ? 'medium' : 'high', best: 0, wins: 0 },
  JSON.parse(localStorage.getItem(KEY) || '{}'));
const save = () => localStorage.setItem(KEY, JSON.stringify(profile));
const params = new URLSearchParams(location.search);
if (params.get('q')) profile.quality = params.get('q');
const desktop = window.desktop || null; // Electron önyükleme köprüsü (varsa)

const $ = s => document.querySelector(s);
const t = (k, vars) => {
  let s = STRINGS[profile.lang]?.[k] ?? STRINGS.en[k] ?? k;
  if (vars) for (const [a, b] of Object.entries(vars)) s = s.replace('{' + a + '}', b);
  return s;
};
const heroName = h => t('hero.' + h);

// ---------- durum ----------
let world, fx, audio, battle, player;
let fpsWanted = true, fpsOn = false;
let phase = 'loading', speed = 1, paused = false, uidC = 0;
let run = null, cells = null, locks = new Set(), rerollsLeft = 0, spinning = false;
const SYM = {}; // sembol → resim adresi

function newRun() {
  run = {
    seed: Math.floor(Math.random() * 1e9), fight: 0, gold: 0, gate: START_GATE, gateMax: START_GATE,
    bag: { ...START_BAG }, army: [], relics: [], buys: 0, kills: 0, paidSpins: 0, shop: null,
  };
}
const M = () => relicMods(run.relics);

// ---------- semboller ----------
function symbolCanvas(kind) {
  const S = 160, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  if (kind === 'gold') {
    const r = g.createRadialGradient(S * 0.4, S * 0.35, 6, S / 2, S / 2, S * 0.4);
    r.addColorStop(0, '#fff6c4'); r.addColorStop(0.45, '#e8b83c'); r.addColorStop(1, '#7a520f');
    g.fillStyle = r; g.beginPath(); g.arc(S / 2, S / 2, S * 0.36, 0, 7); g.fill();
    g.strokeStyle = '#5a3a08'; g.lineWidth = 5; g.stroke();
    g.beginPath(); g.arc(S / 2, S / 2, S * 0.27, 0, 7); g.strokeStyle = 'rgba(90,58,8,0.6)'; g.lineWidth = 3; g.stroke();
    g.fillStyle = '#5a3a08'; g.font = 'bold 54px Georgia'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('✦', S / 2, S / 2 + 2);
  } else {
    const r = g.createRadialGradient(S / 2, S / 2, 2, S / 2, S / 2, S * 0.42);
    r.addColorStop(0, '#1a0d2a'); r.addColorStop(0.7, '#2a1640'); r.addColorStop(1, 'rgba(20,10,30,0)');
    g.fillStyle = r; g.beginPath(); g.arc(S / 2, S / 2, S * 0.42, 0, 7); g.fill();
    g.strokeStyle = 'rgba(160,110,220,0.55)'; g.lineWidth = 3;
    for (let k = 0; k < 3; k++) { g.beginPath(); for (let a = 0; a < 9; a += 0.1) { const rr = 4 + a * 5.5, aa = a + k * 2.09; g.lineTo(S / 2 + Math.cos(aa) * rr, S / 2 + Math.sin(aa) * rr); } g.stroke(); }
  }
  return c.toDataURL();
}

// ---------- çark ----------
function drawRune() {
  const entries = Object.entries(run.bag).filter(([, n]) => n > 0);
  let r = Math.random() * entries.reduce((a, [, n]) => a + n, 0);
  for (const [s, n] of entries) { r -= n; if (r <= 0) return s; }
  return entries[0][0];
}
function evaluate(cs) {
  const m = M(), lines = [];
  for (const L of LINES) { const s = cs[L[0]]; if (s !== 'void' && cs[L[1]] === s && cs[L[2]] === s) lines.push({ cells: L, sym: s }); }
  const counts = {}; cs.forEach(s => { counts[s] = (counts[s] || 0) + 1; });
  const units = {};
  for (const h of HERO_IDS) if (counts[h]) units[h] = counts[h] + lines.filter(l => l.sym === h).length * m.lineBonus;
  const gold = (counts.gold || 0) * 4 * m.goldMul + lines.filter(l => l.sym === 'gold').length * 15 + (counts.void || 0) * m.voidGold;
  return { lines, units, gold };
}

function buildMachine() {
  const grid = $('#reels'); grid.innerHTML = '';
  for (let i = 0; i < 9; i++) {
    const c = document.createElement('div'); c.className = 'cell'; c.dataset.i = i;
    c.innerHTML = '<div class="strip"></div><div class="lock">🔒</div>';
    c.onclick = () => toggleLock(i);
    grid.appendChild(c);
  }
}
function setCell(i, sym) {
  const strip = $(`#reels .cell[data-i="${i}"] .strip`);
  strip.style.transition = 'none'; strip.style.transform = 'translateY(0)';
  strip.innerHTML = sym ? `<img src="${SYM[sym]}" alt="">` : '<div class="q">?</div>';
}
function toggleLock(i) {
  if (phase !== 'spin' || !cells || spinning) return;
  locks.has(i) ? locks.delete(i) : locks.add(i);
  audio.play('click', 0.4);
  refreshMachine();
}
function spin() {
  if (phase !== 'spin' || spinning) return;
  const first = !cells;
  if (!first && rerollsLeft <= 0) {
    const cost = paidSpinCost();
    if (run.gold < cost) return;
    run.gold -= cost; run.paidSpins++; renderHud();
  } else if (!first) rerollsLeft--;
  if (first) cells = Array(9).fill(null);
  spinning = true;
  const cs = getComputedStyle(document.documentElement).getPropertyValue('--cs');
  const size = parseFloat(cs) || 88;
  let longest = 0;
  for (let i = 0; i < 9; i++) {
    if (locks.has(i)) continue;
    const final = drawRune(), col = i % 3, n = 12 + col * 4 + Math.floor(i / 3), dur = 0.75 + col * 0.28 + Math.floor(i / 3) * 0.06;
    const strip = $(`#reels .cell[data-i="${i}"] .strip`);
    const imgs = [cells[i] ? SYM[cells[i]] : null];
    for (let k = 0; k < n - 1; k++) imgs.push(SYM[drawRune()]);
    imgs.push(SYM[final]);
    strip.style.transition = 'none'; strip.style.transform = 'translateY(0)';
    strip.innerHTML = imgs.map(s => s ? `<img src="${s}" alt="">` : '<div class="q">?</div>').join('');
    void strip.offsetHeight;
    strip.style.transition = `transform ${dur}s cubic-bezier(.12,.65,.18,1.04)`;
    strip.style.transform = `translateY(${-n * size}px)`;
    cells[i] = final;
    setTimeout(() => { setCell(i, final); audio.play('click', 0.35, 0.8 + col * 0.15); }, dur * 1000);
    longest = Math.max(longest, dur);
  }
  audio.play('upgrade', 0.25, 1.6);
  setTimeout(() => { spinning = false; refreshMachine(true); }, longest * 1000 + 60);
  refreshMachine();
}

const paidSpinCost = () => 10 + run.paidSpins * 6;
function refreshMachine(settled) {
  const ev = cells && !cells.includes(null) ? evaluate(cells) : null;
  const lineCells = new Set(ev ? ev.lines.flatMap(l => l.cells) : []);
  document.querySelectorAll('#reels .cell').forEach(c => {
    const i = +c.dataset.i;
    c.classList.toggle('locked', locks.has(i));
    c.classList.toggle('line', !spinning && lineCells.has(i));
    c.classList.toggle('lockable', !!cells && !spinning);
  });
  const sb = $('#btn-spin');
  const paid = cells && rerollsLeft <= 0;
  sb.disabled = spinning || (paid && run.gold < paidSpinCost());
  sb.classList.toggle('primary', !paid);
  sb.innerHTML = !cells ? t('spin') : paid ? `${t('paid_spin')} <small><i class="ic coin"></i>${paidSpinCost()}</small>` : `${t('respin')} <small>${t('rerolls_left', { n: rerollsLeft })}</small>`;
  $('#btn-summon').disabled = spinning || !cells;
  $('#btn-summon').classList.toggle('pulse', !!cells && !spinning);
  let html = '';
  if (ev && !spinning) {
    const parts = Object.entries(ev.units).map(([h, n]) => `<span class="pv"><img src="${SYM[h]}" alt="">×${n}</span>`);
    if (ev.gold) parts.push(`<span class="pv gold">${t('gold_runes', { n: ev.gold })}</span>`);
    if (ev.lines.length) parts.push(`<span class="pv lines">${t('lines', { n: ev.lines.length })}</span>`);
    html = parts.join('') || t('preview_none');
    if (settled && ev.lines.length) { audio.play('coin', 0.7); fxLines(); }
  } else html = `<span class="hint">${!cells ? t('first_hint') : ''}</span>`;
  $('#preview').innerHTML = html;
  $('#machine-hint').textContent = cells && !spinning ? t('lock_hint') : t('merge_hint');
}
function fxLines() { const m = $('#machine'); m.classList.remove('flash'); void m.offsetWidth; m.classList.add('flash'); }

function summon() {
  if (phase !== 'spin' || spinning || !cells) return;
  const ev = evaluate(cells);
  addGold(ev.gold);
  const fresh = new Set(), merged = new Set();
  for (const [h, n] of Object.entries(ev.units)) for (let k = 0; k < n; k++) { const u = { uid: ++uidC, hero: h, star: 1 }; run.army.push(u); fresh.add(u.uid); }
  // 3 aynı → bir üst yıldız
  let changed = true;
  while (changed) {
    changed = false;
    for (const h of HERO_IDS) for (const star of [1, 2]) {
      const same = run.army.filter(u => u.hero === h && u.star === star);
      if (same.length < 3) continue;
      same.slice(0, 3).forEach(u => { run.army.splice(run.army.indexOf(u), 1); fresh.delete(u.uid); merged.delete(u.uid); });
      const nu = { uid: ++uidC, hero: h, star: star + 1 };
      run.army.push(nu); merged.add(nu.uid);
      toast(t('merged', { hero: heroName(h), s: star + 1 }), 'gold');
      changed = true;
    }
  }
  let sold = 0;
  while (run.army.length > ARMY_CAP) {
    const ones = run.army.filter(u => u.star === 1);
    const u = (ones.length ? ones : run.army).sort((a, b) => a.star - b.star)[0];
    run.army.splice(run.army.indexOf(u), 1); fresh.delete(u.uid); sold++;
  }
  if (sold) { addGold(sold * 3); toast(t('army_full'), 'warn'); }
  audio.play('build', 0.8);
  battle.deploy(run.army, M(), fresh, merged);
  cells = null; locks.clear();
  setPhase('prebattle');
  setTimeout(beginBattle, 1300);
}

function beginBattle() {
  if (phase !== 'prebattle') return;
  const wave = makeWave(run.fight, run.seed);
  setPhase('battle');
  banner(wave.boss ? t('boss_incoming') : t('wave_incoming'), wave.boss);
  battle.start(wave);
  player.setup(run.fight);
  if (fpsWanted) enterFps(); else cameraTo('battle');
}

// ---------- birinci şahıs ----------
const canvas = () => $('#game');
function enterFps() {
  fpsOn = true; tween = null;
  world.fps = true; world.controls.enabled = false; world.controls.autoRotate = false;
  const cam = world.camera; cam.fov = 70; cam.near = 0.05; cam.updateProjectionMatrix();
  fx.setViewport(world.viewH, cam.fov);
  player.attach(cam); battle.player = player;
  setSpeed(1);
  document.body.classList.add('fps');
  if (document.pointerLockElement !== canvas()) $('#fps-prompt').classList.remove('hidden');
}
function exitFps(toView = 'battle') {
  if (!fpsOn) return;
  fpsOn = false; world.fps = false; world.controls.enabled = true;
  const cam = world.camera; cam.fov = 28; cam.near = 0.5; cam.updateProjectionMatrix();
  fx.setViewport(world.viewH, cam.fov);
  player.detach(cam); battle.player = null;
  document.body.classList.remove('fps');
  $('#fps-prompt').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  cameraTo(toView);
}
function lockPointer() { const c = canvas(); if (c.requestPointerLock) Promise.resolve(c.requestPointerLock()).catch(() => {}); }

// ---------- savaş olayları ----------
function hooksForRun() {
  return {
    gold: (n, at) => { addGold(n); if (at) floatText(at, '+' + n, 'gold'); },
    floatText: (at, s, cls) => floatText(at, s, cls),
    gateHit: n => {
      run.gate = Math.max(0, run.gate - n);
      const o = $('#orb'); o.classList.remove('hit'); void o.offsetWidth; o.classList.add('hit');
      if (run.gate <= 0 && phase === 'battle') endRun(false);
    },
    onBoss: e => { $('#boss-name').textContent = t('enemy.' + e.def.id); },
    won: () => {
      if (phase !== 'battle') return;
      exitFps('battle'); player.clear();
      const bonus = 8 + Math.floor(run.fight / 4) * 4;
      addGold(bonus);
      audio.play('victory', 0.6);
      if (run.fight >= FIGHTS - 1) { endRun(true); return; }
      showReward(bonus);
    },
  };
}
function addGold(n) { if (run) run.gold += n; }

// ---------- ödül ----------
function makeCards() {
  const r = Math.random, cards = [];
  const inBag = HERO_IDS.filter(h => run.bag[h]), outBag = HERO_IDS.filter(h => !run.bag[h]);
  const pick = ex => {
    const pool = (outBag.length && r() < 0.6 ? outBag : inBag).filter(h => !ex.includes(h));
    const p = pool.length ? pool : HERO_IDS.filter(h => !ex.includes(h));
    return p[Math.floor(r() * p.length)];
  };
  const h1 = pick([]); cards.push({ type: 'rune', hero: h1 });
  cards.push({ type: 'rune', hero: pick([h1]) });
  const free = Object.keys(RELICS).filter(k => !run.relics.includes(k));
  const boss = run.fight % 4 === 3;
  if (free.length && (boss || r() < 0.65 || !run.bag.void)) cards.push({ type: 'relic', id: free[Math.floor(r() * free.length)] });
  else cards.push({ type: 'purge' });
  if (boss && free.length > 1) { const f2 = free.filter(k => k !== cards[2].id); cards[1] = { type: 'relic', id: f2[Math.floor(r() * f2.length)] }; }
  return cards;
}
function cardHtml(c) {
  if (c.type === 'rune') {
    const isNew = !run.bag[c.hero];
    return `<img src="${SYM[c.hero]}" alt=""><h4>${isNew ? t('card_rune_new', { hero: heroName(c.hero) }) : t('card_rune', { hero: heroName(c.hero) })}</h4><p>${t('role.' + c.hero)}</p>`;
  }
  if (c.type === 'relic') return `<div class="relic-ic">${RELICS[c.id].icon}</div><h4>${t('relic.' + c.id)}</h4><p>${t('relic.' + c.id + '.d')}</p>`;
  return `<img src="${SYM.void}" alt=""><h4>${t('card_purge')}</h4><p>${t('card_purge_d')}</p>`;
}
function applyCard(c) {
  if (c.type === 'rune') run.bag[c.hero] = (run.bag[c.hero] || 0) + 2;
  else if (c.type === 'relic') { run.relics.push(c.id); if (c.id === 'wall') { run.gateMax += 40; run.gate = run.gateMax; } }
  else run.bag.void = Math.max(0, (run.bag.void || 0) - 2);
}
function showReward(bonus) {
  setPhase('reward');
  $('#rw-gold').textContent = t('gold_runes', { n: bonus });
  const box = $('#cards'); box.innerHTML = ''; box.classList.remove('done');
  for (const c of makeCards()) {
    const b = document.createElement('button'); b.className = 'card ' + c.type; b.innerHTML = cardHtml(c);
    b.onclick = () => {
      if (box.classList.contains('done')) return;
      applyCard(c); audio.play('upgrade', 0.8);
      box.classList.add('done'); b.classList.add('chosen');
      $('#rw-continue').disabled = false; renderShop(); renderHud();
    };
    box.appendChild(b);
  }
  $('#rw-continue').disabled = true;
  makeShop(); renderShop();
}
const price = base => base + run.buys * 3;
function makeShop() {
  const hs = [...HERO_IDS].sort(() => Math.random() - 0.5).slice(0, 2);
  const free = Object.keys(RELICS).filter(k => !run.relics.includes(k));
  run.shop = { heroes: hs.map(h => ({ h, sold: false })), relic: free.length ? { id: free[Math.floor(Math.random() * free.length)], sold: false } : null };
}
function renderShop() {
  const sh = run.shop, items = [];
  for (const o of sh.heroes) items.push({ html: t('buy_rune', { hero: heroName(o.h) }), img: SYM[o.h], cost: price(12), ok: !o.sold, sold: o.sold, act: () => { run.bag[o.h] = (run.bag[o.h] || 0) + 1; o.sold = true; } });
  if (sh.relic) items.push({ html: `${RELICS[sh.relic.id].icon} ${t('buy_relic', { relic: t('relic.' + sh.relic.id) })}`, title: t('relic.' + sh.relic.id + '.d'), cost: 50 + run.relics.length * 10, ok: !sh.relic.sold && !run.relics.includes(sh.relic.id), sold: sh.relic.sold,
    act: () => { applyCard({ type: 'relic', id: sh.relic.id }); sh.relic.sold = true; } });
  items.push({ html: t('repair'), cost: price(12), ok: run.gate < run.gateMax, act: () => { run.gate = Math.min(run.gateMax, run.gate + 30); } });
  items.push({ html: t('purge'), cost: price(10), ok: (run.bag.void || 0) > 0, act: () => { run.bag.void--; } });
  const box = $('#shop-items'); box.innerHTML = '';
  for (const it of items) {
    const b = document.createElement('button'); b.className = 'btn small shop-item';
    if (it.title) b.title = it.title;
    b.innerHTML = `${it.img ? `<img src="${it.img}" alt="">` : ''}${it.html} ${it.sold ? `<em>${t('sold_out')}</em>` : `<i class="ic coin"></i>${it.cost}`}`;
    b.disabled = !it.ok || run.gold < it.cost;
    b.onclick = () => { if (run.gold < it.cost || !it.ok) return; run.gold -= it.cost; run.buys++; it.act(); audio.play('coin', 0.7); renderShop(); renderHud(); };
    box.appendChild(b);
  }
  renderBag('#rw-bag');
}

// ---------- sefer akışı ----------
function startRun() {
  newRun();
  speed = 1; setSpeed(1);
  startFight();
}
function startFight() {
  const i = run.fight, act = Math.floor(i / 4);
  battle.clearAll();
  fx.clear();
  world.buildLevel({ no: i + 1 + (run.seed % 7) * 18, act, waypoints: fightPath(i + (run.seed % 4)), nodes: [] });
  addBraziers();
  battle.hooks = hooksForRun();
  battle.deploy(run.army, M());
  cells = null; locks.clear(); rerollsLeft = M().rerolls; run.paidSpins = 0;
  for (let k = 0; k < 9; k++) setCell(k, null);
  setPhase('spin');
  refreshMachine();
  cameraTo('spin');
}
function endRun(won) {
  exitFps('battle'); player.clear();
  setPhase('end');
  battle.active = false;
  const reached = run.fight + 1;
  profile.best = Math.max(profile.best, won ? FIGHTS + 1 : reached); if (won) profile.wins++;
  save();
  audio.play(won ? 'victory' : 'defeat');
  setSpeed(1);
  $('#end-title').textContent = won ? t('run_won') : t('run_lost');
  $('#end-title').className = won ? 'win' : 'lose';
  $('#end-stats').textContent = t('run_stats', { f: reached, u: run.army.length, r: run.relics.length });
  setTimeout(() => show('end'), won ? 1200 : 700);
}
function continueRun() { run.fight++; startFight(); }

// ---------- menü arka planı: canlı demo savaş ----------
function startDemo() {
  battle.clearAll(); fx.clear();
  world.buildLevel({ no: 3, act: 0, waypoints: fightPath(1), nodes: [] });
  addBraziers();
  const army = ['baldric', 'kael', 'borin', 'faelyn', 'elwin', 'sylwen', 'faelyn'].map((h, i) => ({ uid: -1 - i, hero: h, star: i === 1 ? 2 : 1 }));
  battle.hooks = { won: () => setTimeout(() => phase === 'menu' && battle.start(makeWave(2, Math.random() * 1e6 | 0)), 1500) };
  battle.deploy(army, relicMods([]));
  battle.start(makeWave(2, 7));
  world.controls.autoRotate = true; world.controls.autoRotateSpeed = 0.3;
  world.camera.position.set(-17, 7.5, 13); world.controls.target.set(-6, 0.5, 0); world.controls.update();
}

// ---------- mangallar: ordu dizilişinin yanlarında yanan ateşler ----------
let braziers = [];
let brazierGeo = null;
function addBraziers() {
  if (!brazierGeo) {
    const stone = new THREE.MeshStandardMaterial({ color: 0x3a332c, roughness: 0.95 });
    const iron = new THREE.MeshStandardMaterial({ color: 0x2a2420, roughness: 0.5, metalness: 0.8 });
    const ped = new THREE.CylinderGeometry(0.26, 0.38, 0.9, 7); ped.translate(0, 0.45, 0);
    const bowl = new THREE.CylinderGeometry(0.34, 0.2, 0.26, 10, 1, true); bowl.translate(0, 1.03, 0);
    const coal = new THREE.CylinderGeometry(0.26, 0.26, 0.04, 10); coal.translate(0, 1.1, 0);
    brazierGeo = { ped, bowl, coal, stone, iron, coalMat: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 0.14, 0.03) }) };
  }
  const P = world.path, s = { seg: 0 }, B = brazierGeo;
  braziers = [];
  for (const [d, off] of [[P.length - 11, 3.6], [P.length - 11, -3.6], [P.length - 3, 3.4], [P.length - 3, -3.4]]) {
    P.sample(d, s);
    const x = s.x - s.dz * off, z = s.z + s.dx * off, g = new THREE.Group();
    const a = new THREE.Mesh(B.ped, B.stone), b = new THREE.Mesh(B.bowl, B.iron), c = new THREE.Mesh(B.coal, B.coalMat);
    a.castShadow = b.castShadow = true; a.receiveShadow = true; b.material.side = THREE.DoubleSide;
    const l = new THREE.PointLight(0xffa050, 5, 7, 1.8); l.position.y = 2.3;
    g.add(a, b, c, l); g.position.set(x, world.heightAt(x, z) - 0.05, z);
    world.levelGroup.add(g);
    braziers.push({ g, l, top: new THREE.Vector3(x, g.position.y + 1.2, z), ph: Math.random() * 9 });
  }
}
function tickBraziers(dt, time) {
  for (const b of braziers) {
    b.l.intensity = 4 + Math.sin(time * 13 + b.ph) * 0.7 + Math.sin(time * 27 + b.ph) * 0.5;
    if (Math.random() < dt * 40) fx.puff(b.top, Math.random() < 0.5 ? 0xff6a1a : 0xffa030, 0.3, 0.42, { rise: 1.6, jitter: 0.3, intensity: 1.1 });
    if (Math.random() < dt * 4) fx.puff(b.top, 0x2a2420, 0.5, 1.4, { smoke: true, alpha: 0.35, rise: 1.2, jitter: 0.3 });
  }
}

// ---------- kamera ----------
let tween = null;
function cameraTo(kind) {
  const P = world.path, s = P.sample(P.length - 6.5, {});
  const elev = THREE.MathUtils.degToRad(kind === 'spin' ? 38 : 52);
  const d = kind === 'spin' ? world.fitDist * 0.5 : world.fitDist * 0.95;
  const target = kind === 'spin' ? new THREE.Vector3(s.x + 2.5, 0, s.z + 3.2) : new THREE.Vector3(0, 0, 0.8);
  const pos = new THREE.Vector3(target.x + (kind === 'spin' ? 3 : 0), Math.sin(elev) * d, target.z + Math.cos(elev) * d);
  tween = { t: 0, fromP: world.camera.position.clone(), fromT: world.controls.target.clone(), toP: pos, toT: target };
  world.controls.autoRotate = false;
}

// ---------- arayüz ----------
function setPhase(p) {
  phase = p;
  document.body.dataset.phase = p;
  if (p === 'spin' || p === 'prebattle' || p === 'battle' || p === 'reward') show('hud');
  if (p === 'reward') $('#reward').classList.remove('hidden'); else $('#reward').classList.add('hidden');
  renderHud();
}
function show(name) {
  for (const id of ['menu', 'settings', 'credits', 'pause', 'end']) $('#' + id).classList.toggle('hidden', id !== name);
  $('#hud').classList.toggle('hidden', !['hud', 'pause', 'end'].includes(name));
}
function setSpeed(s) { speed = s; document.querySelectorAll('#speed button').forEach(b => b.classList.toggle('on', +b.dataset.s === s)); }

const cache = {};
function setText(id, v) { if (cache[id] !== v) { cache[id] = v; $('#' + id).innerHTML = v; } }
function renderHud() {
  if (!run) return;
  setText('h-fight', `${t('fight')} <b>${run.fight + 1}/${FIGHTS}</b>`);
  setText('h-gold', String(run.gold));
  setText('h-gate', String(Math.ceil(run.gate)));
  $('#orb-fill').style.height = (run.gate / run.gateMax * 100).toFixed(1) + '%';
  setText('h-relics', run.relics.map(r => `<span class="relic" title="${t('relic.' + r)} — ${t('relic.' + r + '.d')}">${RELICS[r].icon}</span>`).join(''));
  renderArmy(); renderBag('#bag');
}
function renderArmy() {
  const groups = {};
  for (const u of run.army) { const k = u.hero + u.star; (groups[k] ||= { hero: u.hero, star: u.star, n: 0 }).n++; }
  const html = Object.values(groups).sort((a, b) => b.star - a.star || HERO_IDS.indexOf(a.hero) - HERO_IDS.indexOf(b.hero))
    .map(g => `<div class="unit s${g.star}" title="${heroName(g.hero)} — ${t('role.' + g.hero)}"><img src="${SYM[g.hero]}" alt=""><span class="st">${'★'.repeat(g.star)}</span>${g.n > 1 ? `<b>×${g.n}</b>` : ''}</div>`).join('');
  setText('army', `<h5>${t('army')} ${run.army.length}/${ARMY_CAP}</h5><div class="units">${html}</div>`);
}
function renderBag(sel) {
  const total = Object.values(run.bag).reduce((a, b) => a + b, 0);
  const order = [...HERO_IDS, 'gold', 'void'].filter(s => run.bag[s]);
  const html = `<h5>${t('bag')} · ${total}</h5><div class="chips">${order.map(s => `<span class="chip" title="${s === 'gold' ? t('gold_rune') : s === 'void' ? t('void') : heroName(s)}"><img src="${SYM[s]}" alt="">${run.bag[s]}</span>`).join('')}</div>`;
  if (sel === '#bag') setText('bag', html); else $(sel).innerHTML = html;
}
function toast(s, cls = '', secs = 2.2) {
  const n = document.createElement('div'); n.className = 'toast ' + cls; n.textContent = s;
  $('#toasts').appendChild(n);
  setTimeout(() => n.classList.add('out'), secs * 1000); setTimeout(() => n.remove(), secs * 1000 + 400);
}
let bannerT;
function banner(s, boss) { const b = $('#banner'); b.textContent = s; b.className = boss ? 'show boss' : 'show'; clearTimeout(bannerT); bannerT = setTimeout(() => { b.className = ''; }, 2200); }
const floats = [];
function floatText(p, s, cls) {
  if (floats.length > 40) return;
  const n = document.createElement('div'); n.className = 'float ' + cls; n.textContent = s;
  $('#floats').appendChild(n); floats.push({ n, p: p.clone(), t: 0 });
}

function relabel() {
  document.documentElement.lang = profile.lang;
  document.title = GAME_NAME[profile.lang] || GAME_NAME.en;
  $('#title').textContent = GAME_NAME[profile.lang] || GAME_NAME.en;
  for (const n of document.querySelectorAll('[data-t]')) n.textContent = t(n.dataset.t);
  for (const k in cache) delete cache[k];
  if (run) { renderHud(); if (phase === 'spin') refreshMachine(); if (phase === 'reward') renderShop(); }
}

function buildUI() {
  $('#ui').innerHTML = `
  <div id="floats"></div>
  <div id="menu" class="screen hidden"><div class="menu-card">
    <h1 class="title" id="title"></h1><div class="subtitle" data-t="tagline"></div>
    <button class="btn big primary" id="m-new" data-t="new_run"></button>
    <button class="btn big" id="m-settings" data-t="settings"></button>
    <button class="btn big" id="m-credits" data-t="credits"></button>
    ${desktop ? '<button class="btn big" id="m-quit" data-t="quit"></button>' : ''}
    <div class="best" id="m-best"></div>
  </div></div>
  <div id="settings" class="screen hidden"><div class="panel"><h2 data-t="settings"></h2>
    <div class="row opts">
      <label><span data-t="language"></span><select id="s-lang"><option value="tr">Türkçe</option><option value="en">English</option></select></label>
      <label><span data-t="quality"></span><select id="s-quality"><option value="high" data-t="q_high"></option><option value="medium" data-t="q_medium"></option><option value="low" data-t="q_low"></option></select></label>
    </div>
    <button class="btn" id="s-full" data-t="fullscreen"></button>
    <button class="btn primary" id="s-close" data-t="close"></button></div></div>
  <div id="credits" class="screen hidden"><div class="panel"><h2 data-t="credits"></h2><p data-t="credits_body"></p><button class="btn" id="c-close" data-t="close"></button></div></div>
  <div id="hud" class="hidden">
    <div class="topbar">
      <div class="stat" id="h-fight"></div>
      <div class="stat gold"><i class="ic coin"></i><b id="h-gold">0</b></div>
      <div class="relics" id="h-relics"></div>
      <div class="spacer"></div>
      <div class="seg" id="speed"><button data-s="1" class="on">1×</button><button data-s="2">2×</button><button data-s="3">3×</button></div>
      <button class="btn icon" id="h-sound">♪</button>
      <button class="btn icon" id="h-pause">❚❚</button>
    </div>
    <div id="boss" class="hidden"><div class="boss-name" id="boss-name"></div><div class="boss-bar"><div id="boss-fill"></div></div></div>
    <div id="banner"></div><div id="toasts"></div>
    <div id="crosshair"></div>
    <div id="fps-prompt" class="hidden"><div class="panel"><h2 data-t="fps_click"></h2><p data-t="fps_keys"></p></div></div>
    <div id="fps-hud">
      <div class="php"><span data-t="commander"></span><div class="phbar"><div id="php-fill"></div></div><b id="php-n"></b></div>
      <div class="abilities">
        <div class="ab" id="ab-sword"><i>⚔</i><small>LMB</small><div class="cdv"></div><span data-t="ab_sword"></span></div>
        <div class="ab" id="ab-bolt"><i>🔥</i><small>RMB</small><div class="cdv"></div><span data-t="ab_bolt"></span></div>
        <div class="ab" id="ab-wave"><i>💥</i><small>E</small><div class="cdv"></div><span data-t="ab_wave"></span></div>
      </div>
    </div>
    <div id="view-hint"></div>
    <div id="orb"><div class="orb-fill" id="orb-fill"></div><div class="orb-glass"></div><b id="h-gate"></b><span data-t="gate"></span></div>
    <div id="side" class="panel side"><div id="army"></div><div id="bag"></div></div>
    <div id="machine" class="panel">
      <div id="reels"></div>
      <div class="machine-right">
        <div id="preview"></div>
        <button class="btn big primary" id="btn-spin"></button>
        <button class="btn big" id="btn-summon" data-t="summon"></button>
        <div id="machine-hint"></div>
      </div>
    </div>
    <div id="reward" class="screen hidden"><div class="panel wide">
      <h2 data-t="fight_won"></h2><div class="rw-gold" id="rw-gold"></div>
      <h3 data-t="reward_pick"></h3><div id="cards"></div>
      <div class="shop"><h3 data-t="shop"></h3><div id="shop-items"></div><div id="rw-bag"></div></div>
      <button class="btn big primary" id="rw-continue" data-t="continue"></button>
    </div></div>
  </div>
  <div id="pause" class="screen hidden"><div class="panel"><h2 data-t="pause"></h2>
    <button class="btn big primary" id="p-resume" data-t="resume"></button>
    <button class="btn big" id="p-settings" data-t="settings"></button>
    <button class="btn big" id="p-abandon" data-t="abandon"></button></div></div>
  <div id="end" class="screen hidden"><div class="panel"><h1 id="end-title"></h1><p id="end-stats"></p>
    <button class="btn big primary" id="e-new" data-t="new_run"></button>
    <button class="btn big" id="e-menu" data-t="main_menu"></button></div></div>`;
  buildMachine();
  let settingsBack = 'menu';
  $('#m-new').onclick = () => startRun();
  $('#m-settings').onclick = () => { settingsBack = 'menu'; show('settings'); };
  $('#m-credits').onclick = () => show('credits');
  $('#c-close').onclick = () => show('menu');
  if ($('#m-quit')) $('#m-quit').onclick = () => desktop.quit();
  $('#s-lang').value = profile.lang; $('#s-quality').value = profile.quality;
  $('#s-lang').onchange = e => { profile.lang = e.target.value; save(); relabel(); };
  $('#s-quality').onchange = e => { profile.quality = e.target.value; save(); world.setQuality(profile.quality); fx.setViewport(world.viewH, world.camera.fov); };
  $('#s-full').onclick = () => desktop ? desktop.toggleFullscreen() : (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());
  $('#s-close').onclick = () => show(settingsBack);
  $('#btn-spin').onclick = spin;
  $('#btn-summon').onclick = summon;
  $('#rw-continue').onclick = continueRun;
  document.querySelectorAll('#speed button').forEach(b => { b.onclick = () => setSpeed(+b.dataset.s); });
  $('#h-sound').onclick = () => { audio.setMuted(!audio.muted); $('#h-sound').classList.toggle('off', audio.muted); };
  $('#h-sound').classList.toggle('off', audio.muted);
  $('#h-pause').onclick = () => pause(true);
  $('#fps-prompt').onclick = () => lockPointer();
  $('#p-resume').onclick = () => { pause(false); if (fpsOn) lockPointer(); };
  $('#p-settings').onclick = () => { settingsBack = 'pause'; show('settings'); };
  $('#p-abandon').onclick = () => { paused = false; toMenu(); };
  $('#e-new').onclick = () => startRun();
  $('#e-menu').onclick = () => toMenu();
  document.addEventListener('click', e => { if (e.target.closest('.btn')) audio.play('click', 0.4); });
  relabel();
}
function pause(p) {
  if (!run || phase === 'end') return;
  paused = p; show(p ? 'pause' : 'hud');
}
function toMenu() {
  exitFps('battle'); player?.clear();
  run = null; setPhase('menu'); show('menu'); startDemo();
  $('#m-best').textContent = profile.best ? (profile.lang === 'tr' ? `En iyi: ${Math.min(profile.best, FIGHTS)}. savaş` : `Best: fight ${Math.min(profile.best, FIGHTS)}`) + (profile.wins ? ` · ${profile.wins}🏆` : '') : '';
}

// ---------- açılış ----------
const MODELS = [
  ...HERO_IDS.flatMap(h => [h, h + '_attack']), ...Object.keys(ENEMIES),
  'tier1_base', 'act1_watchtower', 'act2_gate', 'act3_rocks', 'act3_spire', 'sky_terror',
];
async function boot() {
  $('#load-text').textContent = t('loading');
  world = new World($('#game'), profile.quality);
  await Promise.all([
    loadModels([...new Set(MODELS)], (d, n) => { $('#load-fill').style.width = (d / n * 100).toFixed(0) + '%'; }),
    world.init(),
    document.fonts?.load('20px Cinzel').catch(() => {}),
  ]);
  world.resize();
  fx = new FX(world.scene); audio = new AudioManager();
  battle = new Battle(world, fx, audio, {});
  player = new Player(battle, world, fx, audio, {
    floatText: (at, s, cls) => floatText(at, s, cls),
    hitmark: () => { const c = $('#crosshair'); c.classList.remove('hit'); void c.offsetWidth; c.classList.add('hit'); },
    died: () => { banner(t('you_died'), true); },
    respawned: () => { audio.play('upgrade', 0.6); },
  });
  world.buildLevel({ no: 3, act: 0, waypoints: fightPath(1), nodes: [] });
  for (const h of HERO_IDS) SYM[h] = world.portrait(h);
  SYM.gold = symbolCanvas('gold'); SYM.void = symbolCanvas('void');
  buildUI();
  fx.setViewport(world.viewH, world.camera.fov);
  toMenu();
  $('#loading').classList.add('done'); setTimeout(() => $('#loading').remove(), 900);

  window.addEventListener('resize', () => { world.resize(); fx.setViewport(world.viewH, world.camera.fov); });
  // ---- birinci şahıs girdisi ----
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas();
    $('#fps-prompt').classList.toggle('hidden', locked || !fpsOn || paused);
    if (!locked && fpsOn && phase === 'battle' && !paused) pause(true); // ESC kilidi bırakınca duraklat
  });
  window.addEventListener('mousemove', e => { if (fpsOn && document.pointerLockElement === canvas() && !paused) player.look(e.movementX, e.movementY); });
  canvas().addEventListener('mousedown', e => {
    if (!fpsOn || paused) return;
    if (document.pointerLockElement !== canvas()) { lockPointer(); return; }
    if (e.button === 0) player.attackSword(); else if (e.button === 2) player.castBolt();
  });
  canvas().addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('keyup', e => player.keys.delete(e.code));
  window.addEventListener('blur', () => player.keys.clear());
  window.addEventListener('keydown', e => {
    if (fpsOn) {
      player.keys.add(e.code);
      if (e.code === 'KeyE') player.shockwave();
    }
    if (e.code === 'KeyV' && phase === 'battle' && !paused) {
      fpsWanted = !fpsOn;
      if (fpsOn) exitFps('battle'); else { enterFps(); lockPointer(); }
    }
    if (e.code === 'Escape') { if (phase !== 'menu' && phase !== 'end') pause(!paused); }
    else if (e.code === 'Space') { e.preventDefault(); if (phase === 'spin' && !paused) spin(); }
    else if (e.code === 'Enter' && phase === 'spin' && !paused) summon();
    else if (e.code === 'F11' && desktop) { e.preventDefault(); desktop.toggleFullscreen(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && phase === 'battle') pause(true); });

  let last = performance.now(), real = 0;
  const V = new THREE.Vector3();
  (function frame() {
    requestAnimationFrame(frame);
    const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; real += dt;
    if (tween) {
      tween.t = Math.min(1, tween.t + dt / 1.1); const k = 1 - Math.pow(1 - tween.t, 3);
      world.camera.position.lerpVectors(tween.fromP, tween.toP, k); world.controls.target.lerpVectors(tween.fromT, tween.toT, k);
      if (tween.t >= 1) tween = null;
    }
    if (!paused) {
      const steps = phase === 'battle' ? speed : 1;
      for (let i = 0; i < steps; i++) { battle.update(dt); fx.update(dt); }
      if (fpsOn) player.update(dt);
    }
    if (fpsOn) {
      player.camera(world.camera, dt);
      $('#php-fill').style.width = (player.hp / player.maxHp * 100).toFixed(1) + '%';
      setText('php-n', String(Math.ceil(player.hp)));
      for (const [k, max] of [['sword', 0.42], ['bolt', 1.1], ['wave', 8]]) $('#ab-' + k + ' .cdv').style.height = (player.cd[k] / max * 100).toFixed(0) + '%';
    }
    setText('view-hint', phase === 'battle' ? (fpsOn ? '' : t('tactical_keys')) : '');
    world.update(dt, real);
    if (!paused) tickBraziers(dt, real);
    battle.frame();
    if (run) {
      const boss = battle.boss && battle.boss.alive ? battle.boss : null;
      $('#boss').classList.toggle('hidden', !boss);
      if (boss) $('#boss-fill').style.width = (boss.hp / boss.maxHp * 100).toFixed(1) + '%';
      if (phase === 'battle' || phase === 'reward') renderHud();
    }
    const w = innerWidth, h = innerHeight;
    for (let i = floats.length - 1; i >= 0; i--) {
      const f = floats[i]; f.t += dt;
      if (f.t > 1) { f.n.remove(); floats.splice(i, 1); continue; }
      V.copy(f.p).project(world.camera);
      f.n.style.transform = `translate(${((V.x + 1) / 2 * w).toFixed(1)}px, ${((1 - V.y) / 2 * h - f.t * 46).toFixed(1)}px) translate(-50%, -50%)`;
      f.n.style.opacity = Math.min(1, (1 - f.t) * 2.5);
    }
    world.render();
  })();

  window.__rr = { jump: i => { newRun(); run.fight = i; startFight(); }, quickSpin: () => { if (phase === 'spin') { cells = Array.from({ length: 9 }, drawRune); spinning = false; } }, world, battle, fx, get run() { return run; }, get phase() { return phase; }, spin, summon, startRun, continueRun, setSpeed };
}
boot().catch(err => { console.error(err); $('#load-text').textContent = 'Error: ' + err.message; });
