// Duman testi: üç rotayı da basit bir botla baştan sona oynatır (Playwright + Chromium).
// Kullanım: node tools/smoke.mjs [ekran-görüntüsü-klasörü]
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.argv[2];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto('file://' + root + '/index.html');
await page.evaluate(() => { KH.save.data.settings.lang = 'tr'; KH.save.data.settings.sound = false; });

function botSrc() {
  window.runBot = function (route, opts) {
    const D = KH.game.debug, I = KH.input.state, T = 16, log = [];
    let result = null; KH.game.hooks.result = r => { result = r; };
    const radio = []; KH.game.hooks.radio = l => radio.push(...l.map(x => x[1]));
    D.manual(true); KH.game.start(null);
    let tap = 0, lastX = 0, stuckT = 0, steps = 0, minHp = 99;
    const want = { roof: 'blue', maki: 'yellow' }[route];
    while (!result && steps < 120 * 420) {
      const G = D.G, p = G.p; steps++;
      if (opts.god) p.hp = p.maxHp;
      minHp = Math.min(minHp, p.hp);
      const mx = p.x + p.w / 2, feet = p.y + p.h;
      let right = true, left = false, jump = false, fire = true, down = false;
      const solid = (x, y) => G.col.some(s => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) || G.plats.some(s => x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + 6);
      if (p.onGround && (solid(p.x + p.w + 6, feet - 4) || solid(p.x + p.w + 6, p.y + 2) || !solid(p.x + p.w + 8, feet + 4) && !solid(p.x + p.w + 8, feet + 40))) jump = true;
      if (!p.onGround && p.vy < 0) jump = true;
      // rota kararları
      const ctx = G.ctx;
      if (ctx && tap === 0) {
        if (ctx.type === 'socket' && ctx.o.kind === want && G.hasCell) tap = 3;
        if (ctx.type === 'door' && (ctx.o.exit || (route === 'service' && G.route !== 'service'))) tap = 3;
      }
      if (tap > 0) { fire = tap !== 2 ? false : true; if (tap === 2) right = false; tap--; if (tap === 0) tap = -60; } else if (tap < 0) tap++;
      const lf = G.lift, sock = k => G.sockets.find(o => o.kind === k), door = G.doors[0];
      if (route === 'roof' && lf.on && p.y > lf.y1 + 6 && mx > lf.x - 60 && mx < lf.x + lf.w + 40) {
        const c = lf.x + lf.w / 2; right = mx < c - 4; left = mx > c + 4; jump = false;
      }
      if (want && !G.cellUsed && G.hasCell && mx > sock(want).x + 6) { right = false; left = true; }
      if (route === 'service' && G.route !== 'service' && mx > door.x + 6 && mx < door.x + 44 && Math.abs(feet - door.y) < 6) { right = false; left = true; }
      if (G.boss) { // boss: çekirdek açıkken yaklaş, süpürmede zıpla
        const b = G.boss; right = left = false;
        if (b.state === 'locked') { if (mx < b.cx - 60) right = true; else if (mx > b.cx + 60) left = true; else if (mx < b.cx) { right = true; if (b.cx - mx > 30) right = false; p.face = 1; } else { left = true; if (mx - b.cx > 30) left = false; p.face = -1; } }
        if (b.state === 'sweep' && Math.abs(b.cx - mx) < 70 && p.onGround) jump = true;
        if (b.state === 'slamLock' && Math.abs(b.shadowX - mx) < 40) { if (mx < b.shadowX && mx > b.x0 + 60) left = true; else right = true; }
      }
      I.left = left; I.right = right; I.jump = jump; I.fire = fire; I.down = down; I.dodge = false;
      D.step(1);
      if (steps % 120 === 0) {
        if (Math.abs(p.x - lastX) < 2 && !G.boss && G.state === 'play') stuckT++; else stuckT = 0;
        lastX = p.x;
        if (stuckT === 8) { log.push('STUCK x=' + (p.x / T).toFixed(1) + ' y=' + (p.y / T).toFixed(1) + ' mode=' + p.mode + ' route=' + G.route); break; }
      }
      if (opts.snapAt && opts.snapAt.length && p.x > opts.snapAt[0] * T) { opts.snapAt.shift(); break; }
    }
    const G = D.G;
    return { route, result, steps, secs: steps / 120, log, minHp, radio, x: G ? G.p.x / 16 : null, state: G && G.state, rescued: G && G.rescued, deaths: G && G.deaths, gRoute: G && G.route };
  };
}
await page.evaluate(botSrc);
let fail = false;
for (const route of ['roof', 'maki', 'service']) {
  const r = await page.evaluate(([route]) => runBot(route, { god: true }), [route]);
  const ok = r.result && r.result.route === route;
  if (!ok) fail = true;
  console.log(ok ? 'OK  ' : 'FAIL', route, JSON.stringify({ secs: r.secs.toFixed(1), result: r.result, log: r.log, x: r.x, state: r.state, gRoute: r.gRoute }));
}
// Hasarlı koşu: ölüm + ücretsiz tekrar + kontrol noktası çalışıyor mu
const m = await page.evaluate(() => runBot('service', { god: false }));
console.log('mortal service run:', JSON.stringify({ secs: m.secs.toFixed(1), deaths: m.deaths, done: !!m.result, x: m.x, log: m.log }));
if (shots) {
  await page.evaluate(() => KH.game.debug.manual(false));
  for (const [name, x] of [['01-iskele', 8], ['02-konteyner', 112], ['03-depo', 154], ['04-rotalar', 200]]) {
    await page.evaluate(([x]) => runBot('maki', { god: true, snapAt: [x] }), [x]);
    await page.evaluate(() => { document.querySelectorAll('.screen').forEach(s => s.classList.remove('show')); document.body.classList.add('playing', 'touch'); });
    await page.waitForTimeout(120);
    await page.screenshot({ path: path.join(shots, name + '.png') });
  }
}
if (errors.length) { fail = true; console.log('PAGE ERRORS', errors); }
await browser.close();
process.exit(fail ? 1 : 0);
