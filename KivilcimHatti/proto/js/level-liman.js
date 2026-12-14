/* Bölüm 1 — Kapanan Liman (gri kutu). Odalar yerel KARO koordinatındadır: [x, y, w, h].
   Zemin üstü = satır 16, çatı = satır 9, servis tüneli tabanı = satır 24. */
(function () {
  'use strict';
  var KH = window.KH;
  KH.LEVELS.liman = KH.buildLevel({
    id: 'liman', nameKey: 'chapter1', height: 27,
    rooms: [
      { // 1 — İskele: güvenli hareket ve sıçrama (boşluklar su; düşmek hasar vermez)
        id: 'iskele', w: 70, safe: true,
        solids: [
          [0, 16, 14, 11, 'pier'], [17, 16, 19, 11, 'pier'], [39, 16, 13, 11, 'pier'], [55, 16, 15, 11, 'pier'],
          [22, 14, 2, 2, 'crate'], [44, 14, 2, 2, 'crate'], [46, 13, 2, 3, 'crate'], [60, 14, 3, 2, 'container']
        ],
        platforms: [[27, 12, 5], [64, 11, 4]],
        fragiles: [[66, 14, 2, 2, 'crate']],
        hints: [
          { x: 5, floor: 16, key: 'hint_move' }, { x: 11.5, floor: 16, key: 'hint_jump' },
          { x: 29.5, floor: 12, key: 'hint_dive' }, { x: 41.5, floor: 16, key: 'hint_dodge' }
        ],
        checkpoints: [{ id: 'start', x: 2, floor: 16 }],
        radio: [{ x: 0, lines: [['sp_radio', 'r_intro1'], ['sp_mihver', 'r_intro2'], ['sp_sera', 'r_intro3']] }]
      },
      { // 2 — Konteyner geçidi: üç sinyali önce tek tek, sonra ikili göster
        id: 'konteyner', w: 80,
        solids: [
          [0, 16, 80, 11, 'ground'],
          [6, 14, 5, 2, 'container'], [22, 14, 6, 2, 'container'], [25, 12, 3, 2, 'container'], [56, 14, 4, 2, 'container']
        ],
        platforms: [[66, 12, 4]],
        workers: [{ id: 'w1', x: 26.5, floor: 12 }],
        enemies: [
          { t: 'beetle', x: 16, floor: 16 }, { t: 'beetle', x: 33, floor: 16 },
          { t: 'shutter', x: 42, floor: 16 }, { t: 'lantern', x: 50, floor: 16 },
          { t: 'beetle', x: 62, floor: 16 }, { t: 'lantern', x: 65, floor: 16 },
          { t: 'shutter', x: 72, floor: 16 }, { t: 'beetle', x: 76, floor: 16 }
        ],
        hints: [
          { x: 2, floor: 16, key: 'hint_fire' }, { x: 13, floor: 16, key: 'hint_beetle' },
          { x: 38, floor: 16, key: 'hint_shutter' }, { x: 47.5, floor: 16, key: 'hint_lantern' }
        ],
        checkpoints: [{ id: 'depot', x: 79, floor: 16, storyOnly: true }],
        radio: [{ x: 79, lines: [['sp_sera', 'r_depot']] }]
      },
      { // 3 — Depo ve ayrılan üç rota: çatı (mavi), zemin koridoru (sarı/Maki), servis tüneli (hücresiz)
        id: 'depo', w: 112,
        backdrops: [[0, 10, 32, 6, 'rgba(20,32,48,.75)'], [28, 19, 84, 5, '#0c131d']],
        solids: [
          [0, 16, 28, 11, 'ground'], [28, 16, 84, 3, 'ground'], [28, 24, 84, 3, 'ground'],
          // çatı
          [18, 9, 16, 1, 'roof'], [37, 9, 8, 1, 'roof'], [48, 9, 10, 1, 'roof'], [52, 7, 3, 2, 'container'],
          [61, 9, 9, 1, 'roof'], [73, 9, 7, 1, 'roof'], [84, 8, 6, 1, 'roof'], [93, 9, 18, 1, 'roof'],
          // tünel
          [50, 22, 3, 2, 'crate'], [88, 22, 2, 2, 'crate']
        ],
        // 'barricade' yalnız Maki ile, 'crate' atış/dalış/Maki ile kırılır
        fragiles: [[31, 10, 2, 6, 'barricade'], [47, 14, 2, 2, 'crate'], [74, 14, 2, 2, 'crate'], [92, 14, 2, 2, 'crate']],
        sign: { x: 1, floor: 16 },
        cell: { x: 6.5, floor: 16 },
        sockets: [{ kind: 'blue', x: 11.5, floor: 16 }, { kind: 'yellow', x: 21, floor: 16 }],
        lift: { x: 14, w: 4, bottom: 16, top: 9 },
        maki: { x: 23.5, floor: 16 },
        doors: [
          { id: 'service', x: 28.5, floor: 16, to: { x: 30, floor: 24 }, route: 'service' },
          { id: 'exit', x: 108.5, floor: 24, to: { x: 113.5, floor: 16 } }
        ],
        gate: { x: 109, y: 10, h: 6 },                 // yalnız soldan açılır; birleşme alanından geri dönülmez
        workers: [{ id: 'w2', x: 41, floor: 16 }, { id: 'w3', x: 100, floor: 9 }],
        panels: [
          { x: 36, w: 3, floor: 24, phase: 0 }, { x: 43, w: 3, floor: 24, phase: 1.2 }, { x: 60, w: 4, floor: 24, phase: 0 },
          { x: 73, w: 3, floor: 24, phase: 0 }, { x: 78, w: 3, floor: 24, phase: 1.2 },
          { x: 92, w: 3, floor: 24, phase: 0 }, { x: 96, w: 3, floor: 24, phase: 1.2 }, { x: 100, w: 3, floor: 24, phase: 0 }
        ],
        enemies: [
          // zemin koridoru (Maki rotası)
          { t: 'beetle', x: 37, floor: 16 }, { t: 'beetle', x: 45, floor: 16 }, { t: 'shutter', x: 53, floor: 16 },
          { t: 'beetle', x: 59, floor: 16 }, { t: 'lantern', x: 64, floor: 16 }, { t: 'beetle', x: 70, floor: 16 },
          { t: 'shutter', x: 80, floor: 16 }, { t: 'beetle', x: 85, floor: 16 }, { t: 'lantern', x: 88, floor: 16 },
          { t: 'beetle', x: 97, floor: 16 }, { t: 'shutter', x: 102, floor: 16 }, { t: 'beetle', x: 106, floor: 16 },
          // çatı
          { t: 'lantern', x: 41, floor: 9 }, { t: 'beetle', x: 49.5, floor: 9 }, { t: 'lantern', x: 65, floor: 9 },
          { t: 'beetle', x: 76, floor: 9 }, { t: 'lantern', x: 87, floor: 8 }, { t: 'shutter', x: 105, floor: 9 },
          // tünel
          { t: 'beetle', x: 56, floor: 24 }, { t: 'shutter', x: 68, floor: 24 }, { t: 'beetle', x: 84, floor: 24 }, { t: 'shutter', x: 105, floor: 24 }
        ]
      },
      { // 4 — Birleşme ve kontrol noktası
        id: 'birlesme', w: 18,
        solids: [[0, 16, 18, 11, 'ground']],
        checkpoints: [{ id: 'merge', x: 4, floor: 16, beacon: true }],
        radio: [{ x: 4, lines: [['sp_sera', 'r_check']] }]
      },
      { // 5 — Vinç rıhtımı: Kanca-9
        id: 'rihtim', w: 42,
        solids: [[0, 16, 42, 11, 'ground'], [31, 0, 1, 16, 'wall']],
        platforms: [[5, 12, 4], [23, 12, 4]],
        boss: { trigger: 6, wall: 1, x0: 2, x1: 31, floor: 16, lamps: [4, 9, 14, 19, 24, 29] }
      }
    ]
  });
})();
