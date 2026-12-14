/* Bölüm 1 — Kapanan Liman (gri kutu). Tüm konumlar KARO birimindedir (x, y, w, h).
   Zemin üstü = satır 16, çatı = satır 9, servis tüneli zemini = satır 24. */
(function () {
  'use strict';
  var KH = (window.KH = window.KH || {});
  KH.LEVELS = KH.LEVELS || {};
  KH.LEVELS.liman = {
    id: 'liman', nameKey: 'chapter1', width: 250, height: 27, safeUntil: 50,
    solids: [
      [-1, 0, 1, 27, 'wall'], [250, 0, 1, 27, 'wall'],
      // İskele (boşluklar su; ilk bölümde düşmek hasar vermez)
      [0, 16, 14, 11, 'pier'], [17, 16, 19, 11, 'pier'],
      [39, 16, 89, 11, 'ground'],
      [128, 16, 64, 3, 'ground'], [128, 24, 64, 3, 'ground'],   // rota bölgesi: zemin plakası + tünel tabanı
      [192, 16, 58, 11, 'ground'],
      [22, 14, 2, 2, 'crate'],
      // Konteyner geçidi
      [56, 14, 5, 2, 'container'], [72, 14, 6, 2, 'container'], [75, 12, 3, 2, 'container'],
      // Çatı yolu
      [118, 9, 16, 1, 'roof'], [137, 9, 8, 1, 'roof'], [148, 9, 10, 1, 'roof'], [152, 7, 3, 2, 'container'],
      [161, 9, 9, 1, 'roof'], [173, 9, 18, 1, 'roof'],
      // Tünel
      [150, 22, 3, 2, 'crate'],
      // Vinç rıhtımı sağ duvarı
      [239, 0, 1, 16, 'wall']
    ],
    platforms: [[27, 12, 5], [213, 12, 4], [231, 12, 4]],
    // Kırılgan engeller: 'barricade' yalnız Maki ile, 'crate' atış/dalış/Maki ile kırılır
    fragiles: [[131, 10, 2, 6, 'barricade'], [147, 14, 2, 2, 'crate'], [174, 14, 2, 2, 'crate']],
    sign: { x: 101, floor: 16 },
    cell: { x: 106.5, floor: 16 },
    sockets: [{ kind: 'blue', x: 111.5, floor: 16 }, { kind: 'yellow', x: 121, floor: 16 }],
    lift: { x: 114, w: 4, bottom: 16, top: 9 },
    maki: { x: 123.5, floor: 16 },
    doors: [
      { id: 'service', x: 128.5, floor: 16, to: { x: 130, floor: 24 }, route: 'service' },
      { id: 'exit', x: 188.5, floor: 24, to: { x: 193.5, floor: 16 } }
    ],
    gate: { x: 189, y: 10, h: 6 },                 // yalnız soldan açılır; birleşme alanından geri dönülmez
    workers: [{ id: 'w1', x: 76.5, floor: 12 }, { id: 'w2', x: 141, floor: 16 }, { id: 'w3', x: 178, floor: 9 }],
    panels: [
      { x: 136, w: 3, floor: 24, phase: 0 }, { x: 143, w: 3, floor: 24, phase: 1.2 },
      { x: 160, w: 4, floor: 24, phase: 0 }, { x: 173, w: 3, floor: 24, phase: 0 }, { x: 178, w: 3, floor: 24, phase: 1.2 }
    ],
    enemies: [
      // Konteyner geçidi: üç sinyali tek tek tanıt
      { t: 'beetle', x: 66, floor: 16 }, { t: 'beetle', x: 83, floor: 16 },
      { t: 'shutter', x: 90, floor: 16 }, { t: 'lantern', x: 97, floor: 16 },
      // Zemin koridoru (Maki rotası)
      { t: 'beetle', x: 137, floor: 16 }, { t: 'beetle', x: 145, floor: 16 }, { t: 'shutter', x: 153, floor: 16 },
      { t: 'beetle', x: 159, floor: 16 }, { t: 'lantern', x: 164, floor: 16 }, { t: 'beetle', x: 170, floor: 16 },
      { t: 'shutter', x: 180, floor: 16 }, { t: 'beetle', x: 185, floor: 16 },
      // Çatı
      { t: 'lantern', x: 141, floor: 9 }, { t: 'beetle', x: 149.5, floor: 9 }, { t: 'lantern', x: 165, floor: 9 },
      { t: 'shutter', x: 184, floor: 9 },
      // Tünel
      { t: 'beetle', x: 156, floor: 24 }, { t: 'shutter', x: 168, floor: 24 }, { t: 'beetle', x: 184, floor: 24 }
    ],
    hints: [
      { x: 5, floor: 16, key: 'hint_move' }, { x: 11.5, floor: 16, key: 'hint_jump' },
      { x: 29.5, floor: 12, key: 'hint_dive' }, { x: 44, floor: 16, key: 'hint_dodge' },
      { x: 52, floor: 16, key: 'hint_fire' }, { x: 63, floor: 16, key: 'hint_beetle' },
      { x: 87, floor: 16, key: 'hint_shutter' }, { x: 94.5, floor: 16, key: 'hint_lantern' }
    ],
    checkpoints: [
      { id: 'start', x: 2, floor: 16 },
      { id: 'depot', x: 99, floor: 16, storyOnly: true },
      { id: 'merge', x: 196, floor: 16, beacon: true }
    ],
    radio: [
      { x: 0, lines: [['sp_radio', 'r_intro1'], ['sp_mihver', 'r_intro2'], ['sp_sera', 'r_intro3']] },
      { x: 99, lines: [['sp_sera', 'r_depot']] },
      { x: 196, lines: [['sp_sera', 'r_check']] }
    ],
    boss: { trigger: 214, wall: 209, x0: 210, x1: 239, floor: 16, lamps: [212, 217, 222, 227, 232, 237] }
  };
})();
