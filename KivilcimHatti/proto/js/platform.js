/* Platform servisleri: kayıt, dil, ses, titreşim, giriş, yerel telemetri.
   Oyun mantığı (game.js) bunlara yalnızca KH.* arayüzünden dokunur. */
(function () {
  'use strict';
  var KH = (window.KH = window.KH || {});

  // ---------- Yerel kayıt: sürümlü, yedekli yazım ----------
  var SAVE_KEY = 'kh.save', SAVE_VERSION = 1, mem = {};
  function store(op, key, val) {
    try {
      if (op === 'get') return window.localStorage.getItem(key);
      if (op === 'set') window.localStorage.setItem(key, val);
      if (op === 'del') window.localStorage.removeItem(key);
    } catch (e) {
      if (op === 'get') return mem[key] === undefined ? null : mem[key];
      if (op === 'set') mem[key] = val;
      if (op === 'del') delete mem[key];
    }
    return null;
  }
  function defaults() {
    return {
      v: SAVE_VERSION,
      settings: { lang: null, difficulty: 'story', aimAssist: true, lefty: false, btnScale: 1, vibration: true, shake: true, sound: true, fps30: false },
      checkpoint: null, best: {}, rescuedEver: [], routesSeen: [], badges: []
    };
  }
  function migrate(d) {
    var base = defaults();
    if (!d || typeof d !== 'object') return base;
    // v1: ilk şema. Sonraki sürümlerde alan dönüşümleri buraya eklenir.
    var out = Object.assign(base, d);
    out.settings = Object.assign(defaults().settings, d.settings || {});
    out.v = SAVE_VERSION;
    return out;
  }
  function parse(s) { try { return s ? JSON.parse(s) : null; } catch (e) { return null; } }
  KH.save = {
    data: null,
    load: function () {
      var d = parse(store('get', SAVE_KEY)) || parse(store('get', SAVE_KEY + '.bak'));
      this.data = migrate(d);
      return this.data;
    },
    write: function () {
      var cur = store('get', SAVE_KEY);
      if (parse(cur)) store('set', SAVE_KEY + '.bak', cur);   // bozuk yazımda son sağlam kayıt kalsın
      store('set', SAVE_KEY, JSON.stringify(this.data));
    },
    reset: function () {
      var keep = this.data.settings;
      store('del', SAVE_KEY); store('del', SAVE_KEY + '.bak');
      this.data = defaults(); this.data.settings = keep; this.write();
    }
  };

  // ---------- Dil ----------
  KH.i18n = {
    lang: 'en',
    detect: function () {
      var list = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']);
      for (var i = 0; i < list.length; i++) {
        var p = String(list[i]).toLowerCase().split('-')[0];
        if (p === 'zh') return 'zh-Hans';
        if (KH.STRINGS[p]) return p;
      }
      return 'en';
    },
    set: function (id) {
      this.lang = KH.STRINGS[id] ? id : 'en';
      var meta = KH.LANGS.filter(function (l) { return l.id === KH.i18n.lang; })[0];
      this.rtl = !!(meta && meta.rtl);
      document.documentElement.lang = this.lang;
    }
  };
  KH.t = function (key) {
    var s = KH.STRINGS[KH.i18n.lang];
    return (s && s[key]) || KH.STRINGS.en[key] || key;
  };

  // ---------- Ses (sentez; varlık dosyası yok) ----------
  var ac = null, rainGain = null;
  var SFX = {
    jump: ['square', 300, 520, 0.09, 0.05], dive: ['sawtooth', 600, 150, 0.16, 0.05], land: ['triangle', 120, 50, 0.12, 0.12],
    shot: ['square', 900, 500, 0.05, 0.03], hit: ['square', 220, 110, 0.08, 0.07], pop: ['sawtooth', 400, 60, 0.2, 0.09],
    tink: ['triangle', 1500, 1300, 0.05, 0.05], hurt: ['sawtooth', 200, 70, 0.25, 0.1], dodge: ['sine', 500, 900, 0.1, 0.04],
    pick: ['sine', 660, 1320, 0.18, 0.07], deny: ['square', 150, 120, 0.15, 0.06], power: ['sine', 220, 880, 0.4, 0.08],
    save: ['sine', 520, 1040, 0.3, 0.07], warn: ['square', 880, 880, 0.07, 0.05], warn2: ['square', 1175, 1175, 0.12, 0.06],
    crouch: ['triangle', 200, 420, 0.3, 0.05], whistle: ['sine', 1400, 500, 0.5, 0.04], buzz: ['sawtooth', 90, 90, 0.3, 0.04],
    slam: ['sawtooth', 90, 30, 0.4, 0.16], step: ['triangle', 80, 50, 0.08, 0.1], crash: ['sawtooth', 260, 40, 0.3, 0.1],
    lamp: ['sine', 700, 1050, 0.22, 0.06], door: ['triangle', 300, 200, 0.2, 0.06]
  };
  KH.audio = {
    unlock: function () {
      if (ac) { if (ac.state === 'suspended') ac.resume(); return; }
      try {
        var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
        ac = new AC();
        var len = ac.sampleRate * 2, buf = ac.createBuffer(1, len, ac.sampleRate), d = buf.getChannelData(0);
        for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        var src = ac.createBufferSource(); src.buffer = buf; src.loop = true;
        var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.4;
        rainGain = ac.createGain(); rainGain.gain.value = 0;
        src.connect(f); f.connect(rainGain); rainGain.connect(ac.destination); src.start();
        this.rain(this._rain);
      } catch (e) { ac = null; }
    },
    rain: function (on) { this._rain = on; if (rainGain) rainGain.gain.value = on && KH.save.data.settings.sound ? 0.025 : 0; },
    sfx: function (name) {
      if (!ac || !KH.save.data.settings.sound) return;
      var s = SFX[name]; if (!s) return;
      try {
        var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
        o.type = s[0]; o.frequency.setValueAtTime(s[1], t); o.frequency.exponentialRampToValueAtTime(Math.max(20, s[2]), t + s[3]);
        g.gain.setValueAtTime(s[4], t); g.gain.exponentialRampToValueAtTime(0.0005, t + s[3]);
        o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + s[3] + 0.02);
      } catch (e) { /* ses isteğe bağlı */ }
    }
  };
  KH.haptic = function (ms) {
    if (!KH.save.data.settings.vibration) return;
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* yok say */ }
  };

  // ---------- Yerel telemetri (ağ yok): terk/ölüm noktaları için olay günlüğü ----------
  KH.telemetry = {
    events: [],
    log: function (name, data) { this.events.push({ t: Date.now(), name: name, data: data || {} }); if (this.events.length > 500) this.events.shift(); }
  };

  // ---------- Giriş: klavye + dokunmatik aynı durum nesnesine yazar ----------
  var st = { left: false, right: false, down: false, jump: false, fire: false, dodge: false };
  var kb = {}, touch = { left: false, right: false, down: false, jump: false, fire: false, dodge: false };
  var KEYMAP = {
    ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowDown: 'down', KeyS: 'down',
    Space: 'jump', KeyZ: 'jump', ArrowUp: 'jump', KeyW: 'jump', KeyX: 'fire', KeyJ: 'fire', KeyC: 'dodge', KeyK: 'dodge', ShiftLeft: 'dodge'
  };
  function merge() { for (var k in st) st[k] = !!(kb[k] || touch[k]); }
  KH.input = {
    state: st, onPause: null, onSkip: null,
    clear: function () { kb = {}; for (var k in touch) touch[k] = false; merge(); },
    init: function () {
      window.addEventListener('keydown', function (e) {
        if (e.code === 'Escape' || e.code === 'KeyP') { if (KH.input.onPause) KH.input.onPause(); return; }
        if (e.code === 'Enter' && KH.input.onSkip) KH.input.onSkip();
        var a = KEYMAP[e.code]; if (!a) return;
        kb[a] = true; merge(); e.preventDefault();
      });
      window.addEventListener('keyup', function (e) { var a = KEYMAP[e.code]; if (!a) return; kb[a] = false; merge(); });
      window.addEventListener('blur', function () { KH.input.clear(); });

      var pad = document.getElementById('pad'), nub = document.getElementById('nub'), padId = null;
      function padMove(e) {
        var r = pad.getBoundingClientRect();
        var dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2), dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        touch.left = dx < -0.22; touch.right = dx > 0.22; touch.down = dy > 0.5;
        var cx = Math.max(-1, Math.min(1, dx)), cy = Math.max(-1, Math.min(1, dy));
        nub.style.transform = 'translate(' + (cx * 30) + '%,' + (cy * 30) + '%)';
        merge();
      }
      function padEnd(e) {
        if (e.pointerId !== padId) return;
        padId = null; touch.left = touch.right = touch.down = false; nub.style.transform = ''; merge();
      }
      pad.addEventListener('pointerdown', function (e) { padId = e.pointerId; try { pad.setPointerCapture(padId); } catch (x) { } padMove(e); e.preventDefault(); });
      pad.addEventListener('pointermove', function (e) { if (e.pointerId === padId) padMove(e); });
      pad.addEventListener('pointerup', padEnd); pad.addEventListener('pointercancel', padEnd);

      [['bJump', 'jump'], ['bFire', 'fire'], ['bDodge', 'dodge']].forEach(function (b) {
        var el = document.getElementById(b[0]);
        function set(v) { return function (e) { touch[b[1]] = v; el.classList.toggle('on', v); merge(); if (v) { try { el.setPointerCapture(e.pointerId); } catch (x) { } } e.preventDefault(); }; }
        el.addEventListener('pointerdown', set(true));
        el.addEventListener('pointerup', set(false)); el.addEventListener('pointercancel', set(false));
      });
    }
  };
})();
