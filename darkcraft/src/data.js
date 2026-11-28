// DarkCraft — oyun verisi. Ad ve metinler tek yerden değişir: GAME_NAME + STRINGS.
export const GAME_NAME = { tr: 'DarkCraft', en: 'DarkCraft' };

export const HERO_IDS = ['kael', 'faelyn', 'borin', 'baldric', 'elwin', 'milo', 'pip', 'sylwen', 'ravox'];

// Kahraman birlikleri. role: melee (öne çıkar) / ranged (arkada durur, uçanları da vurur)
export const UNITS = {
  kael:    { role: 'melee',  hp: 130, dmg: 14, rate: 1.0, range: 1.3, speed: 2.6, style: 'slash',  color: 0xffd966, aura: 0.15 },
  baldric: { role: 'melee',  hp: 250, dmg: 8,  rate: 0.9, range: 1.3, speed: 2.2, style: 'spear',  color: 0xd9994d, taunt: true },
  borin:   { role: 'melee',  hp: 165, dmg: 22, rate: 0.7, range: 1.3, speed: 2.3, style: 'axe',    color: 0xb8b8c8, pen: 0.6 },
  milo:    { role: 'melee',  hp: 80,  dmg: 12, rate: 1.4, range: 1.2, speed: 3.2, style: 'dagger', color: 0xccd9eb, crit: 0.25 },
  ravox:   { role: 'melee',  hp: 95,  dmg: 9,  rate: 1.1, range: 1.3, speed: 3.0, style: 'poison', color: 0x6be652, poison: true },
  faelyn:  { role: 'ranged', hp: 65,  dmg: 11, rate: 1.4, range: 7.5, speed: 2.4, style: 'arrow',  color: 0xd1ad6b, airBonus: 1.6 },
  elwin:   { role: 'ranged', hp: 60,  dmg: 13, rate: 0.8, range: 6.5, speed: 2.2, style: 'bolt',   color: 0x73ccff, chain: 2, magic: true },
  pip:     { role: 'ranged', hp: 55,  dmg: 6,  rate: 1.2, range: 6,   speed: 2.6, style: 'stone',  color: 0x9a9488, goldOnKill: 1 },
  sylwen:  { role: 'ranged', hp: 65,  dmg: 7,  rate: 0.9, range: 7,   speed: 2.2, style: 'bolt',   color: 0xe8f2ff, slow: 0.35, magic: true, heal: 8 },
};

// Yıldız çarpanı (★1 / ★2 / ★3): 3 aynı birlik birleşip bir üst yıldıza çıkar
export const STAR_MULT = [1, 1.9, 3.4];
export const ARMY_CAP = 12;

// size: hedef yükseklik; wide: en büyük boyuta göre ölçek
export const ENEMIES = {
  void_spawn:     { hp: 45,   speed: 2.0, armor: 0,    dmg: 6,  rate: 1.0, range: 1.2, cost: 4,  gold: 1,  leak: 5,  size: 1.15 },
  wolfrider:      { hp: 60,   speed: 3.6, armor: 0,    dmg: 8,  rate: 1.1, range: 1.3, cost: 6,  gold: 1,  leak: 5,  size: 1.75 },
  bloodclaw:      { hp: 180,  speed: 1.5, armor: 0.35, dmg: 14, rate: 0.9, range: 1.3, cost: 14, gold: 2,  leak: 8,  size: 1.95 },
  sky_terror:     { hp: 80,   speed: 2.6, armor: 0,    dmg: 10, rate: 1.0, range: 1.2, cost: 10, gold: 2,  leak: 6,  size: 2.3, wide: true, flying: true },
  molgroth:       { hp: 700,  speed: 1.2, armor: 0.25, dmg: 26, rate: 0.7, range: 1.8, cost: 0,  gold: 10, leak: 15, size: 3.2, elite: true },
  morwen:         { hp: 950,  speed: 1.1, armor: 0.3,  dmg: 22, rate: 1.0, range: 1.9, cost: 0,  gold: 10, leak: 15, size: 3.8, wide: true, elite: true },
  malketh:        { hp: 1100, speed: 1.0, armor: 0.15, dmg: 30, rate: 0.8, range: 1.7, cost: 0,  gold: 12, leak: 15, size: 2.9, elite: true },
  stone_behemoth: { hp: 1300, speed: 0.9, armor: 0.3,  dmg: 40, rate: 0.5, range: 2.0, cost: 0,  gold: 25, leak: 40, size: 3.1, boss: true },
  shroud_king:    { hp: 2300, speed: 1.3, armor: 0.2,  dmg: 32, rate: 0.9, range: 1.9, cost: 0,  gold: 25, leak: 40, size: 2.8, boss: true },
  zarok:          { hp: 5200, speed: 0.9, armor: 0.3,  dmg: 55, rate: 0.7, range: 2.2, cost: 0,  gold: 50, leak: 60, size: 4.4, boss: true },
};
for (const [id, e] of Object.entries(ENEMIES)) e.id = id;

export const FIGHTS = 12; // 3 perde × 4 savaş, her perdenin sonunda boss

// Çarkın 8 hattı: 3 satır, 3 sütun, 2 köşegen
export const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

export const START_BAG = { kael: 2, faelyn: 2, borin: 2, baldric: 2, gold: 3, void: 3 };
export const START_GATE = 100;
export const BASE_REROLLS = 2;

export const RELICS = {
  whetstone: { icon: '🗡️' }, // yakın dövüş +30% hasar
  eagle:     { icon: '🦅' }, // menzilli +1.5 menzil, +15% hasar
  purse:     { icon: '💰' }, // altın rünleri ×2
  wall:      { icon: '🛡️' }, // kapı +40 azami can, tam onarım
  chain:     { icon: '⛓️' }, // her hat 1 yerine 2 ek birlik
  extra:     { icon: '🔄' }, // savaş başına +1 yeniden çevirme
  banner:    { icon: '🚩' }, // tüm birliklere +25% can
  shadow:    { icon: '🌑' }, // her boş rün 3 altın verir
  regen:     { icon: '🌿' }, // birlikler savaşta saniyede 2 can yeniler
};

export function mods(relics) {
  const has = k => relics.includes(k);
  return {
    melee: has('whetstone') ? 1.3 : 1,
    ranged: has('eagle') ? 1.15 : 1,
    rangeBonus: has('eagle') ? 1.5 : 0,
    hp: has('banner') ? 1.25 : 1,
    goldMul: has('purse') ? 2 : 1,
    lineBonus: has('chain') ? 2 : 1,
    rerolls: BASE_REROLLS + (has('extra') ? 1 : 0),
    voidGold: has('shadow') ? 3 : 0,
    regen: has('regen') ? 2 : 0,
  };
}

/** Savaş yolu (three.js koordinatları): düşmanlar sağdaki kapıdan gelir, soldaki kaleyi korursun. */
export function fightPath(i) {
  const v = [
    [[11, -1], [5, 2], [-1, -1.5], [-6, 0.5], [-10.5, 0]],
    [[11, 3], [5, -2], [0, 2.5], [-5, -1], [-10.5, 0]],
    [[11, -3], [5, -3], [1, 3], [-5, 1.5], [-10.5, 0]],
    [[11, 1.5], [6, -3], [1, 0], [-4, -2], [-10.5, 0]],
  ][i % 4];
  return v.map(([x, z]) => ({ x, z }));
}

export function rngOf(seed) {
  let a = seed | 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Dalga üretimi: savaş numarasına göre bütçe + perde havuzu + elit/boss. */
export function makeWave(i, seed) {
  const r = rngOf(seed * 977 + i * 131), act = Math.floor(i / 4), boss = i % 4 === 3;
  const pools = [
    ['void_spawn', 'void_spawn', 'void_spawn', 'wolfrider'],
    ['void_spawn', 'void_spawn', 'wolfrider', 'bloodclaw', 'sky_terror'],
    ['void_spawn', 'wolfrider', 'bloodclaw', 'bloodclaw', 'sky_terror'],
  ][act];
  let budget = (26 + i * 23) * (boss ? 0.55 : 1);
  const ids = [];
  while (budget > 0) { const id = pools[Math.floor(r() * pools.length)]; ids.push(id); budget -= ENEMIES[id].cost; }
  const elite = { 5: 'molgroth', 9: 'morwen', 10: 'malketh' }[i];
  if (elite) ids.splice(Math.floor(ids.length * 0.6), 0, elite);
  if (boss) ids.push(['stone_behemoth', 'shroud_king', 'zarok'][act]);
  const list = []; let t = 1;
  ids.forEach((id, k) => {
    const d = ENEMIES[id];
    if (d.boss) t += 2.5;
    list.push({ id, t });
    t += (d.boss || d.elite ? 1.6 : 0.5 + r() * 0.45) + (k % 7 === 6 ? 2.2 : 0);
  });
  return { list, hpScale: 1 + i * 0.12, act, boss };
}

export const STRINGS = {
  tr: {
    tagline: 'Çarkı çevir. Ordunu çağır. Kaleyi savun.',
    new_run: 'Yeni Sefer', settings: 'Ayarlar', quit: 'Çıkış', credits: 'Krediler', close: 'Kapat',
    language: 'Dil', quality: 'Kalite', fullscreen: 'Tam ekran', q_high: 'Yüksek', q_medium: 'Orta', q_low: 'Düşük',
    loading: 'Yükleniyor…', fight: 'Savaş', gate: 'Kale', gold: 'Altın', army: 'Ordu', bag: 'Rün Kesesi',
    spin: 'Çevir', respin: 'Yeniden çevir', summon: 'Çağır', rerolls_left: '{n} hak', lock_hint: 'Saklamak istediğin rünlere dokun, kalanları yeniden çevir.',
    first_hint: 'Çarkı çevir: her kahraman rünü bir birlik çağırır. 3\'lü hat ekstra birlik verir.',
    merge_hint: '3 aynı birlik birleşip bir üst yıldıza çıkar.',
    preview_none: 'Henüz rün yok', lines: '{n} hat!', gold_runes: '+{n} altın',
    battle: 'Savaş!', boss_incoming: 'Boss geliyor!', wave_incoming: 'Boşluk ordusu geliyor!',
    victory: 'Zafer!', fight_won: 'Savaş kazanıldı', reward_pick: 'Bir ödül seç', skip: 'Geç', continue: 'Devam',
    shop: 'Tüccar', buy_rune: '+1 {hero} rünü', buy_relic: 'Kalıntı: {relic}', paid_spin: 'Ek çevirme', sold_out: 'Satıldı', repair: 'Kaleyi onar (+30)', purge: 'Boş rün yak',
    card_rune: '+2 {hero} rünü', card_rune_new: 'Yeni kahraman: {hero}', card_purge: 'Arınma', card_purge_d: 'Keseden 2 boş rün çıkar',
    run_won: 'Diyar kurtuldu!', run_lost: 'Kale düştü', run_stats: '{f}. savaşa ulaştın · {u} birlik · {r} kalıntı',
    main_menu: 'Ana Menü', army_full: 'Ordu dolu: fazla birlikler altına çevrildi', merged: '{hero} ★{s} oldu!',
    pause: 'Duraklatıldı', resume: 'Devam', abandon: 'Seferi bırak',
    void: 'Boş', gold_rune: 'Altın',
    'hero.kael': 'Kael', 'hero.faelyn': 'Faelyn', 'hero.borin': 'Borin', 'hero.baldric': 'Baldric', 'hero.elwin': 'Elwin',
    'hero.milo': 'Milo', 'hero.pip': 'Pip', 'hero.sylwen': 'Sylwen', 'hero.ravox': 'Ravox',
    'role.kael': 'Kılıç ustası · yakındakilere +%15 hasar', 'role.baldric': 'Muhafız · çok dayanıklı, düşmanları üstüne çeker',
    'role.borin': 'Baltacı · zırh deler', 'role.milo': 'Hırsız · %25 kritik ×3', 'role.ravox': 'Suikastçı · zehir yığar',
    'role.faelyn': 'Okçu · uzun menzil, uçanlara ekstra', 'role.elwin': 'Büyücü · zincir şimşek',
    'role.pip': 'Sapancı · öldürdüğü her düşman +1 altın', 'role.sylwen': 'Işık hanımı · yavaşlatır ve iyileştirir',
    'enemy.stone_behemoth': 'Taş Behemot', 'enemy.shroud_king': 'Kefen Kralı', 'enemy.zarok': 'Zarok, Boşluk Efendisi',
    'enemy.molgroth': 'Molgroth', 'enemy.morwen': 'Morwen', 'enemy.malketh': 'Malketh',
    'relic.whetstone': 'Bileği Taşı', 'relic.whetstone.d': 'Yakın dövüşçüler +%30 hasar',
    'relic.eagle': 'Kartal Gözü', 'relic.eagle.d': 'Menzilliler +1.5 menzil, +%15 hasar',
    'relic.purse': 'Cömert Kese', 'relic.purse.d': 'Altın rünleri iki kat altın verir',
    'relic.wall': 'Taş Sur', 'relic.wall.d': 'Kale +40 azami can ve tam onarım',
    'relic.chain': 'Zincir Rün', 'relic.chain.d': 'Her 3\'lü hat 2 ek birlik verir',
    'relic.extra': 'Uğurlu Para', 'relic.extra.d': 'Her savaşta +1 yeniden çevirme',
    'relic.banner': 'Savaş Sancağı', 'relic.banner.d': 'Tüm birliklere +%25 can',
    'relic.shadow': 'Gölge Taşı', 'relic.shadow.d': 'Her boş rün 3 altın verir',
    'relic.regen': 'Yaşam Kökü', 'relic.regen.d': 'Birlikler savaşta saniyede 2 can yeniler',
    credits_body: 'Müzik: “Heroic Age” — Kevin MacLeod (incompetech.com), CC BY 4.0 · 3B modeller: Meshy AI · Dokular: Poly Haven (CC0) · Font: Cinzel (OFL) · Motor: three.js',
    controls: 'Sürükle: kaydır · Tekerlek: yakınlaş · Sağ tık: döndür · Boşluk: çevir',
    fps_click: 'Savaşa katılmak için tıkla', fps_keys: 'WASD yürü · Fare bak · Sol tık kılıç · Sağ tık ateş topu · E şok dalgası · Shift koş · V görünüm',
    tactical_keys: 'V: birinci şahsa dön', you_died: 'Düştün! Kalede yeniden doğuyorsun…', commander: 'Komutan',
    ab_sword: 'Kılıç', ab_bolt: 'Ateş topu', ab_wave: 'Şok dalgası',
  },
  en: {
    tagline: 'Spin the reels. Summon your army. Hold the keep.',
    new_run: 'New Run', settings: 'Settings', quit: 'Quit', credits: 'Credits', close: 'Close',
    language: 'Language', quality: 'Quality', fullscreen: 'Fullscreen', q_high: 'High', q_medium: 'Medium', q_low: 'Low',
    loading: 'Loading…', fight: 'Fight', gate: 'Keep', gold: 'Gold', army: 'Army', bag: 'Rune Bag',
    spin: 'Spin', respin: 'Respin', summon: 'Summon', rerolls_left: '{n} left', lock_hint: 'Tap runes to hold them, then respin the rest.',
    first_hint: 'Spin the reels: each hero rune summons a unit. A line of 3 grants a bonus unit.',
    merge_hint: '3 identical units merge into a higher star.',
    preview_none: 'No runes yet', lines: '{n} line(s)!', gold_runes: '+{n} gold',
    battle: 'Fight!', boss_incoming: 'Boss incoming!', wave_incoming: 'The Void host approaches!',
    victory: 'Victory!', fight_won: 'Fight won', reward_pick: 'Choose a reward', skip: 'Skip', continue: 'Continue',
    shop: 'Merchant', buy_rune: '+1 {hero} rune', buy_relic: 'Relic: {relic}', paid_spin: 'Extra spin', sold_out: 'Sold', repair: 'Repair keep (+30)', purge: 'Burn a blank rune',
    card_rune: '+2 {hero} runes', card_rune_new: 'New hero: {hero}', card_purge: 'Purge', card_purge_d: 'Remove 2 blank runes from the bag',
    run_won: 'The realm is saved!', run_lost: 'The keep has fallen', run_stats: 'Reached fight {f} · {u} units · {r} relics',
    main_menu: 'Main Menu', army_full: 'Army full: extra units turned into gold', merged: '{hero} reached ★{s}!',
    pause: 'Paused', resume: 'Resume', abandon: 'Abandon run',
    void: 'Blank', gold_rune: 'Gold',
    'hero.kael': 'Kael', 'hero.faelyn': 'Faelyn', 'hero.borin': 'Borin', 'hero.baldric': 'Baldric', 'hero.elwin': 'Elwin',
    'hero.milo': 'Milo', 'hero.pip': 'Pip', 'hero.sylwen': 'Sylwen', 'hero.ravox': 'Ravox',
    'role.kael': 'Swordmaster · +15% damage to nearby allies', 'role.baldric': 'Guardian · very tough, draws enemies',
    'role.borin': 'Axeman · pierces armor', 'role.milo': 'Rogue · 25% crit ×3', 'role.ravox': 'Assassin · stacking poison',
    'role.faelyn': 'Archer · long range, bonus vs flyers', 'role.elwin': 'Wizard · chain lightning',
    'role.pip': 'Slinger · +1 gold per kill', 'role.sylwen': 'Lady of light · slows and heals',
    'enemy.stone_behemoth': 'Stone Behemoth', 'enemy.shroud_king': 'Shroud King', 'enemy.zarok': 'Zarok, the Void Lord',
    'enemy.molgroth': 'Molgroth', 'enemy.morwen': 'Morwen', 'enemy.malketh': 'Malketh',
    'relic.whetstone': 'Whetstone', 'relic.whetstone.d': 'Melee units +30% damage',
    'relic.eagle': 'Eagle Eye', 'relic.eagle.d': 'Ranged units +1.5 range, +15% damage',
    'relic.purse': 'Generous Purse', 'relic.purse.d': 'Gold runes give double gold',
    'relic.wall': 'Stone Rampart', 'relic.wall.d': 'Keep +40 max HP and full repair',
    'relic.chain': 'Chain Rune', 'relic.chain.d': 'Each line of 3 grants 2 bonus units',
    'relic.extra': 'Lucky Coin', 'relic.extra.d': '+1 respin every fight',
    'relic.banner': 'War Banner', 'relic.banner.d': 'All units +25% HP',
    'relic.shadow': 'Shadow Stone', 'relic.shadow.d': 'Each blank rune gives 3 gold',
    'relic.regen': 'Liferoot', 'relic.regen.d': 'Units regenerate 2 HP/s in battle',
    credits_body: 'Music: “Heroic Age” — Kevin MacLeod (incompetech.com), CC BY 4.0 · 3D models: Meshy AI · Textures: Poly Haven (CC0) · Font: Cinzel (OFL) · Engine: three.js',
    controls: 'Drag: pan · Wheel: zoom · Right-drag: rotate · Space: spin',
    fps_click: 'Click to join the fight', fps_keys: 'WASD move · Mouse look · LMB sword · RMB fireball · E shockwave · Shift sprint · V view',
    tactical_keys: 'V: back to first person', you_died: 'You fell! Respawning at the keep…', commander: 'Commander',
    ab_sword: 'Sword', ab_bolt: 'Fireball', ab_wave: 'Shockwave',
  },
};
