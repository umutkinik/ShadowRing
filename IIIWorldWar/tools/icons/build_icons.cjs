// game-icons.net (CC BY 3.0, https://game-icons.net — Lorc, Delapouite ve katkıda bulunanlar)
// setinden arayüzde kullanılan ikonları ayıklar → src/hud/gameIcons.ts
// Kullanım: node tools/icons/build_icons.cjs
const fs = require('fs');
const path = require('path');
const set = require('@iconify-json/game-icons/icons.json');

const NAMES = [
  'two-coins', 'coins', 'factory', 'profit', 'histogram', 'scales', 'rank-3', 'crossed-swords', 'oil-drum',
  'barrel', 'tank', 'jet-fighter', 'battleship', 'cannon', 'radar-sweep', 'earth-africa-europe', 'mountains',
  'gears', 'wheat', 'metal-bar', 'gold-bar', 'crystal-growth', 'gas-pump', 'pause-button', 'play-button',
  'save', 'cog', 'exit-door', 'magnifying-glass', 'vertical-banner', 'flag-objective', 'anchor', 'dove',
  'meeple-group', 'radar-dish', 'spy', 'truck', 'bank', 'money-stack', 'shield', 'medal', 'visored-helm',
  'chess-knight', 'falling', 'trade', 'globe', 'compass', 'eye-target', 'nuclear', 'atom', 'fist',
  'scroll-unfurled', 'hourglass', 'minerals', 'stone-pile', 'anvil', 'fire', 'explosion-rays', 'barbed-wire',
  'artillery-shell', 'person', 'crown', 'skull-crossed-bones', 'heart-plus', 'castle', 'broken-shield', 'stack',
  'shaking-hands', 'megaphone', 'receive-money', 'public-speaker', 'sands-of-time', 'hazard-sign',
  'checked-shield', 'cancel', 'check-mark', 'sprint', 'bullseye', 'sword-clash', 'scroll-quill', 'cycle', 'pine-tree',
];
const out = {};
for (const n of NAMES) {
  const icon = set.icons[n];
  if (!icon) throw new Error(`ikon yok: ${n}`);
  out[n] = icon.body;
}
const ts = `// OTOMATİK ÜRETİLDİ — tools/icons/build_icons.cjs
// İkonlar: game-icons.net (CC BY 3.0) — Lorc, Delapouite ve katkıda bulunanlar. Atıf: README.
/* eslint-disable */
export const GAME_ICONS = ${JSON.stringify(out, null, 0)} as const;
export type GameIconName = keyof typeof GAME_ICONS;
`;
fs.writeFileSync(path.join(__dirname, '../../src/hud/gameIcons.ts'), ts);
console.log(`${NAMES.length} ikon → src/hud/gameIcons.ts (${(ts.length / 1024).toFixed(0)} KB)`);
