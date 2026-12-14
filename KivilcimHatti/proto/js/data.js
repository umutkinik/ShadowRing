/* KIVILCIM HATTI — ayar tablosu. Oyun hissi buradan ayarlanır; game.js'e dokunmadan değiştir.
   Birimler: mantıksal piksel (ekran yüksekliği 270), saniye. 1 karo = 16 px. */
(function () {
  'use strict';
  var KH = (window.KH = window.KH || {});
  KH.TUNE = {
    gravity: 900, maxFall: 520, jumpBuffer: 0.12, coyote: 0.1,
    ada: {
      w: 12, h: 22, speed: 120, accel: 1400, airAccel: 900, jumpV: 335,
      diveV: 430, diveRadius: 30, diveLag: 0.12, diveBossDmg: 4,
      swipeReach: 28, swipeDmg: 2, swipeCd: 0.3,
      dodgeSpeed: 270, dodgeTime: 0.26, dodgeCd: 0.55, hurtInv: 1.0,
      hp: { story: 5, arcade: 3 }
    },
    shot: { speed: 330, range: 190, cd: 0.17, aimRange: 190, aimCone: { story: 40, arcade: 18 } },
    maki: {
      w: 26, h: 30, speed: 86, accel: 500, airAccel: 300, jumpV: 255,
      energy: 100, drain: 2.0, hitCost: 12, ramCost: 5, breakCost: 3,
      shoveCd: 0.45, shoveReach: 30, shoveDmg: 3
    },
    beetle: { hp: 2, w: 16, h: 10, walk: 28, sense: 110, crouch: 0.5, leapVx: 190, leapVy: 300, rest: 0.6 },
    shutter: { hp: 4, w: 16, h: 24, walk: 26, sense: 160, trigger: 52, windup: 0.45, lungeSpeed: 240, lungeTime: 0.25, open: 0.9 },
    lantern: { hp: 2, w: 14, h: 14, speed: 45, sense: 200, cd: 2.4, warn: 0.7, boltV: 260, hover: 78 },
    panel: { off: 1.2, warn: 0.6, on: 0.6 },
    boss: {
      hp: 72, phase2: 48, phase3: 24, railH: 150, idle: 1.0,
      sweepWarn: [1.1, 0.9, 0.8], sweepSpeed: [320, 350, 380],
      slamTrack: 0.9, slamLock: 0.35, slamRadius: 32, locked: [2.4, 2.4, 2.0],
      patterns: [['sweep', 'slamLock'], ['sweep2', 'slamLock'], ['spawn', 'slam', 'sweep', 'slamLock']]
    },
    // Derece: puan = süre + hasar + işçi; S>=5, A=4, B>=2, C
    grade: { fast: 240, ok: 330 }
  };
})();
