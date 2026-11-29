// Bayrak + rakam atlası: public/textures/flags.png + flags.json
//
// Kaynak: flag-icons (MIT, https://github.com/lipis/flag-icons) — 4x3 SVG bayraklar.
// Headless Chromium ile 64x48 karolara rasterleştirilir; son satırlar birlik sayacındaki
// sayılar için 0–9 rakamlarını içerir. Çalışma anında tek doku → tek draw call, SVG yok.
//
// Kullanım: node tools/flags/build_flag_atlas.cjs
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'node_modules/flag-icons/flags/4x3');
const TW = 64, TH = 48, COLS = 16;

(async () => {
  const codes = fs.readdirSync(SRC).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
  const digitsStart = Math.ceil(codes.length / COLS) * COLS; // rakamlar yeni satırdan başlar
  const total = digitsStart + 10;
  const rows = Math.ceil(total / COLS);
  const W = COLS * TW, H = rows * TH;
  const cell = (i) => `left:${(i % COLS) * TW}px;top:${Math.floor(i / COLS) * TH}px;width:${TW}px;height:${TH}px`;
  const imgs = codes
    .map((c, i) => {
      const svg = fs.readFileSync(path.join(SRC, c + '.svg')).toString('base64');
      return `<img style="position:absolute;${cell(i)}" src="data:image/svg+xml;base64,${svg}">`;
    })
    .join('');
  const digits = [...Array(10)]
    .map((_, d) => `<div class="d" style="position:absolute;${cell(digitsStart + d)}">${d}</div>`)
    .join('');
  const html = `<html><body style="margin:0;background:transparent">
    <style>.d{font:700 44px/48px "DejaVu Sans Condensed","DejaVu Sans",Arial,sans-serif;color:#fff;text-align:center}</style>
    <div style="position:relative;width:${W}px;height:${H}px">${imgs}${digits}</div></body></html>`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  const out = path.join(ROOT, 'public/textures/flags.png');
  await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: W, height: H } });
  await browser.close();
  const index = Object.fromEntries(codes.map((c, i) => [c, i]));
  fs.writeFileSync(
    path.join(ROOT, 'public/textures/flags.json'),
    JSON.stringify({ tileW: TW, tileH: TH, cols: COLS, rows, digits: digitsStart, flags: index }),
  );
  console.log(`${codes.length} bayrak + 10 rakam → ${out} (${W}x${H}, ${(fs.statSync(out).size / 1024) | 0} KB)`);
})();
