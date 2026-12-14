/* Menüler, ayarlar, telsiz altyazısı, sonuç ekranı ve açılış. */
(function () {
  'use strict';
  var KH = window.KH, $ = function (id) { return document.getElementById(id); };
  var sd, screens = ['menu', 'settings', 'pause', 'result', 'log'], settingsFrom = 'menu', lastResult = null;

  function show(id) {
    screens.forEach(function (s) { $(s).classList.toggle('show', s === id); });
    document.body.classList.toggle('playing', !id);
    if (id) { var f = $(id).querySelector('.btn.primary'); if (f) f.focus({ preventScroll: true }); }
  }
  function applyLang() {
    KH.i18n.set(sd.settings.lang);
    var dir = KH.i18n.rtl ? 'rtl' : 'ltr';
    screens.concat(['radio', 'rotate']).forEach(function (s) { $(s).dir = dir; });   // menüler çevrilir; oyun haritası ve kontroller çevrilmez
    Array.prototype.forEach.call(document.querySelectorAll('[data-i18n]'), function (el) { el.textContent = KH.t(el.getAttribute('data-i18n')); });
    if (lastResult) fillResult(lastResult);
  }
  function applySettings() {
    var s = sd.settings;
    document.body.classList.toggle('lefty', !!s.lefty);
    document.documentElement.style.setProperty('--bs', s.btnScale);
    KH.audio.rain(KH.game.isRunning());
  }
  function fmtTime(t) { var m = Math.floor(t / 60), s = (t % 60).toFixed(1); return m + ':' + (s.length < 4 ? '0' : '') + s; }

  // ---- Telsiz: kısa, altyazılı, kesilebilir; oyunu durdurmaz
  var queue = [], radioT = null;
  function radioNext() {
    clearTimeout(radioT);
    var l = queue.shift();
    if (!l) { $('radio').hidden = true; return; }
    $('radioWho').textContent = KH.t(l[0]); $('radioText').textContent = KH.t(l[1]); $('radio').hidden = false;
    radioT = setTimeout(radioNext, 2200 + KH.t(l[1]).length * 45);
  }
  function radioSkip() { queue = []; radioNext(); }
  KH.game.hooks.radio = function (lines) { var idle = $('radio').hidden; queue = queue.concat(lines); if (idle) radioNext(); };

  var lastCtx = null;
  KH.game.hooks.context = function (type) { if (type !== lastCtx) { lastCtx = type; $('bFire').textContent = type ? '✋' : '✦'; } };

  function fillResult(r) {
    $('rTime').textContent = fmtTime(r.time); $('rWork').textContent = r.rescued + ' / ' + r.workers; $('rDmg').textContent = r.damage;
    $('rRoute').textContent = KH.t('route_' + r.route); $('rGrade').textContent = r.grade;
    $('rBest').textContent = fmtTime(r.best.time) + ' · ' + r.best.grade;
    $('rRoutes').innerHTML = '';
    ['roof', 'maki', 'service'].forEach(function (k) {
      var c = document.createElement('span'); c.className = 'chip' + (r.routesSeen.indexOf(k) >= 0 ? ' on' : ''); c.textContent = KH.t('route_' + k); $('rRoutes').appendChild(c);
    });
    $('rHidden').hidden = !r.hidden;
  }
  KH.game.hooks.result = function (r) { lastResult = r; radioSkip(); fillResult(r); KH.audio.rain(false); show('result'); };

  // ---- Test günlüğü: dış oyuncu testinde kopyalanıp nota yapıştırılır (ağa hiçbir şey gönderilmez)
  var logFrom = 'pause';
  function buildLog() {
    var s = sd.settings, ev = KH.telemetry.events, t0 = ev.length ? ev[0].t : Date.now(), out = [];
    out.push('KIVILCIM HATTI playtest log');
    out.push('screen ' + window.innerWidth + 'x' + window.innerHeight + ' @' + (window.devicePixelRatio || 1) + ' touch=' + document.body.classList.contains('touch'));
    out.push('lang=' + s.lang + ' difficulty=' + s.difficulty + ' aimAssist=' + s.aimAssist + ' lefty=' + s.lefty + ' btn=' + s.btnScale + ' fps30=' + s.fps30);
    var deaths = {}, n = 0;
    ev.forEach(function (e) { if (e.name === 'death') { deaths[e.data.room] = (deaths[e.data.room] || 0) + 1; n++; } });
    out.push('deaths=' + n + ' ' + Object.keys(deaths).map(function (k) { return k + ':' + deaths[k]; }).join(' '));
    out.push('---');
    ev.forEach(function (e) {
      var d = Object.keys(e.data).map(function (k) { return k + '=' + e.data[k]; }).join(' ');
      out.push('+' + ((e.t - t0) / 1000).toFixed(0) + 's ' + e.name + (d ? ' ' + d : ''));
    });
    return out.join('\n');
  }
  function openLog(from) { logFrom = from; $('logText').value = buildLog(); $('lCopy').textContent = KH.t('copy'); show('log'); }
  function copyLog() {
    var ta = $('logText'), done = function () { $('lCopy').textContent = KH.t('copied'); };
    function fallback() { try { ta.focus(); ta.select(); if (document.execCommand('copy')) done(); } catch (e) { } }
    try { navigator.clipboard.writeText(ta.value).then(done, fallback); } catch (e) { fallback(); }
  }

  function play(resume) {
    KH.audio.unlock(); radioSkip(); lastResult = null;
    try { var el = document.documentElement; if (el.requestFullscreen && document.body.classList.contains('touch')) el.requestFullscreen().then(function () { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () { }); }).catch(function () { }); } catch (e) { }
    KH.input.clear(); KH.game.start(resume); KH.audio.rain(true); show(null);
  }
  function pause() { if (!KH.game.active() || !KH.game.isRunning()) return; KH.game.pause(); KH.audio.rain(false); KH.input.clear(); show('pause'); }
  function resume() { show(null); KH.game.resume(); KH.audio.rain(true); }
  function toMenu() { KH.game.stop(); radioSkip(); KH.audio.rain(false); $('mCont').hidden = !sd.checkpoint; show('menu'); }

  function bindSettings() {
    var s = sd.settings, L = $('sLang');
    KH.LANGS.forEach(function (l) { var o = document.createElement('option'); o.value = l.id; o.textContent = l.name; L.appendChild(o); });
    function sync() { L.value = s.lang; $('sDiff').value = s.difficulty; $('sSize').value = String(s.btnScale); $('sAim').checked = s.aimAssist; $('sLefty').checked = s.lefty; $('sVib').checked = s.vibration; $('sShake').checked = s.shake; $('sSound').checked = s.sound; $('sFps').checked = s.fps30; }
    function commit() { KH.save.write(); applySettings(); }
    L.onchange = function () { s.lang = L.value; commit(); applyLang(); sync(); };
    $('sDiff').onchange = function () { s.difficulty = $('sDiff').value; commit(); };
    $('sSize').onchange = function () { s.btnScale = parseFloat($('sSize').value); commit(); };
    [['sAim', 'aimAssist'], ['sLefty', 'lefty'], ['sVib', 'vibration'], ['sShake', 'shake'], ['sSound', 'sound'], ['sFps', 'fps30']].forEach(function (p) {
      $(p[0]).onchange = function () { s[p[1]] = $(p[0]).checked; commit(); if (p[1] === 'vibration' && s.vibration) KH.haptic(30); };
    });
    $('sReset').onclick = function () { KH.save.reset(); sd = KH.save.data; s = sd.settings; $('sReset').textContent = KH.t('reset_done'); };
    $('sBack').onclick = function () { $('sReset').textContent = KH.t('reset_save'); if (settingsFrom === 'menu') toMenu(); else show('pause'); };
    sync();
  }

  function boot() {
    sd = KH.save.load();
    if (!sd.settings.lang) sd.settings.lang = KH.i18n.detect();
    var touchy = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
    document.body.classList.toggle('touch', touchy);
    $('mKeys').hidden = touchy && !window.matchMedia('(pointer:fine)').matches;
    KH.input.init(); KH.game.init($('c'));
    bindSettings(); applyLang(); applySettings();
    $('mCont').hidden = !sd.checkpoint;

    $('mPlay').onclick = function () { play(null); };
    $('mCont').onclick = function () { play(sd.checkpoint); };
    $('mSet').onclick = function () { settingsFrom = 'menu'; show('settings'); };
    $('pSet').onclick = function () { settingsFrom = 'pause'; show('settings'); };
    $('pResume').onclick = resume; $('pRestart').onclick = function () { play(null); }; $('pMenu').onclick = toMenu;
    $('rReplay').onclick = function () { play(null); }; $('rMenu').onclick = toMenu;
    $('pLog').onclick = function () { openLog('pause'); }; $('rLog').onclick = function () { openLog('result'); };
    $('lCopy').onclick = copyLog; $('lBack').onclick = function () { show(logFrom); };
    $('bPause').onclick = pause; $('radioSkip').onclick = radioSkip;
    KH.input.onPause = function () { if ($('pause').classList.contains('show')) resume(); else pause(); };
    KH.input.onSkip = function () { if (!$('radio').hidden) radioSkip(); };
    document.addEventListener('visibilitychange', function () { if (document.hidden) pause(); });   // arka plana alınınca duraklat
    document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    show('menu');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
