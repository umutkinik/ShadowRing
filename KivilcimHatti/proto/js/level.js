/* Oda şablonu derleyicisi: her oda kendi yerel karo koordinatlarıyla yazılır, burada uç uca eklenir.
   Yeni bölüm = yeni oda listesi; game.js düz (birleştirilmiş) yapıyı okur. */
(function () {
  'use strict';
  var KH = (window.KH = window.KH || {});
  KH.LEVELS = KH.LEVELS || {};
  KH.buildLevel = function (def) {
    var L = {
      id: def.id, nameKey: def.nameKey, height: def.height, width: 0, safeUntil: 0, rooms: [],
      solids: [], platforms: [], fragiles: [], backdrops: [], sockets: [], doors: [], workers: [], panels: [], enemies: [], hints: [], checkpoints: [], radio: []
    };
    var off = 0, safeOpen = true;
    function sx(o) { var c = Object.assign({}, o); c.x = o.x + off; if (o.to) c.to = { x: o.to.x + off, floor: o.to.floor }; return c; }
    function rect(a) { var c = a.slice(); c[0] += off; return c; }
    def.rooms.forEach(function (r) {
      L.rooms.push({ id: r.id, x0: off, x1: off + r.w });
      ['solids', 'platforms', 'fragiles', 'backdrops'].forEach(function (k) { (r[k] || []).forEach(function (a) { L[k].push(rect(a)); }); });
      ['sockets', 'doors', 'workers', 'panels', 'enemies', 'hints', 'checkpoints', 'radio'].forEach(function (k) { (r[k] || []).forEach(function (o) { L[k].push(sx(o)); }); });
      ['sign', 'cell', 'lift', 'maki', 'gate'].forEach(function (k) { if (r[k]) L[k] = sx(r[k]); });
      if (r.boss) {
        var b = Object.assign({}, r.boss); b.trigger += off; b.wall += off; b.x0 += off; b.x1 += off;
        b.lamps = r.boss.lamps.map(function (x) { return x + off; }); L.boss = b;
      }
      off += r.w;
      if (safeOpen && r.safe) L.safeUntil = off; else safeOpen = false;
    });
    L.width = off;
    L.solids.push([-1, 0, 1, def.height, 'wall'], [off, 0, 1, def.height, 'wall']);
    L.roomAt = function (tileX) { for (var i = 0; i < L.rooms.length; i++) if (tileX < L.rooms[i].x1) return L.rooms[i].id; return L.rooms[L.rooms.length - 1].id; };
    return L;
  };
})();
