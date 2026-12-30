/* Map, drawing, input and interface. Rules live in sim.js, routing in routing.js. */
(function () {
  'use strict';
  var R = window.TGRouting, S = window.TGSim;
  var MODES = S.MODES, BAL = S.BAL;
  var Z = 14;                       // reference zoom: all game coordinates are map pixels at this zoom
  var LEGACY_KEY = 'transit-game-save-v1';          // older versions kept the save in localStorage
  var Store = window.TGStore;
  var DAY_SEC = 40;                 // real seconds per game day at 1x
  var PALETTE = ['#FFCB0D', '#E8472B', '#2A64B0', '#3DAA5B', '#F28A1E', '#9B5DE5', '#00BBF9', '#F15BB5', '#FF6F61', '#B5E61D', '#06D6A0', '#C77DFF', '#FFD166', '#EF476F', '#118AB2', '#8D6E63', '#B0B7C3', '#FFFFFF', '#00A896', '#FF9F1C'];
  var COLOR_NAMES = { '#FFCB0D': 'Yellow', '#E8472B': 'Red', '#2A64B0': 'Blue', '#3DAA5B': 'Green', '#F28A1E': 'Orange', '#9B5DE5': 'Purple', '#00BBF9': 'Cyan', '#F15BB5': 'Pink' };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(v) { return S.fmtMoney(v); }
  function newMoney(t) { return String(t).replace(/€(\d{4,}(?:\.\d+)?)M/g, function (m0, v) { return fmt(+v * 1e6); }); }   // v125: goal titles saved before v118 (€52200.0M → €52.2B)
  function num(v) { return Math.round(v).toLocaleString('en-IE'); }
  function big(v) { var a = Math.abs(v); return a >= 1e9 ? (v / 1e9).toFixed(a >= 1e10 ? 1 : 2) + ' bn' : a >= 1e7 ? (v / 1e6).toFixed(1) + 'M' : num(v); }   // v118: short form for tiles

  var map, canvas, ctx, dpr = 1;
  var state = null, centerPx = null;
  var gfx = new Map();
  var V = { cx: 0, cy: 0, s: 1, w: 0, h: 0 };
  var ui = { tool: 'move', editing: null, selLine: null, selStation: null, sheet: 'none', speed: 1, dayProg: 0, showDemand: true, view: { waiting: true, names: true, vehicles: true, markers: true, chunks: true, landmarks: true, snap: true, bright: 1, hide: {} }, hover: null, pendingStation: null, lastS: 0, hint: false };
  var saveTimer = null;
  var tileErrors = 0, tilesLoaded = false;
  function noTiles() { return tileErrors >= 4 && !tilesLoaded; }

  var ICON = {
    hand: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5v-3a1.5 1.5 0 0 1 3 0V11m0-3.5a1.5 1.5 0 0 1 3 0V14a6 6 0 0 1-6 6h-1.5a5 5 0 0 1-4-2L4 14.5a1.6 1.6 0 0 1 2.5-2L8 14"/></svg>',
    pin: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 8v8M8 12h8"/></svg>',
    lines: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18h6l4-4h6M4 6h8l4 4h4"/></svg>',
    eye: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    gear: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg>',
    save: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 19h14"/></svg>',
    chart: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 20V11m7 9V5m7 15v-6"/></svg>',
    flag: '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 21V4m0 1h11l-2 4 2 4H6"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  };

  /* ---------- geometry between the map and the game ---------- */
  function mppAt(lat) { return 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, Z); }
  function updateView() {
    var sz = map.getSize(), c = map.project(map.getCenter(), Z);
    V = { cx: c.x - centerPx.x, cy: c.y - centerPx.y, s: map.getZoomScale(map.getZoom(), Z), w: sz.x, h: sz.y };
  }
  /* v113: the map repeats past 180°. OX is the offset (in game units, a multiple of the world width) of the copy of the world being
     drawn or tapped; it is 0 except while one of those runs, so everything else sees the one real copy. */
  var OX = 0;
  function toScreen(p) { return { x: (p.x + OX - V.cx) * V.s + V.w / 2, y: (p.y - V.cy) * V.s + V.h / 2 }; }
  function toGame(sx, sy) { return { x: (sx - V.w / 2) / V.s + V.cx - OX, y: (sy - V.h / 2) / V.s + V.cy }; }
  function worldLeft() { return state && state.center && state.wsz ? -(state.center.lng + 180) / 360 * state.wsz : 0; }
  function copyAt(gx) { return state && state.wsz ? Math.floor((gx - worldLeft()) / state.wsz) * state.wsz : 0; }   // offset of the copy under a game x (OX = 0)
  function copyOffsets() {   // offsets of every copy of the world on screen (at most 5)
    if (!state || !state.wsz || !state.center) return [0];
    var o = OX; OX = 0;
    var a = copyAt(toGame(0, 0).x), b = copyAt(toGame(V.w, 0).x), out = [];
    OX = o;
    for (var k = a; k <= b && out.length < 5; k += state.wsz) out.push(k);
    return out.length ? out : [0];
  }
  function lineWidth() { return Math.max(4, Math.min(9, 7 * Math.pow(V.s, 0.3))); }
  function stationRadius() { return Math.max(5.5, Math.min(12, 8 * Math.pow(V.s, 0.4))); }

  /* ---------- line layout (routing + bundling) ---------- */
  /* v112: stops placed on the next copy of the world (past 180°, e.g. Santiago at 289° E on the day-1437 save) are moved back onto the
     real one; one without a country then gets its town and country looked up again, and its area loads like any other. */
  function fixWrappedStops() {
    if (!state || !state.wsz || !state.center) return;
    var n = 0;
    state.stations.forEach(function (s0) {
      var nx = S.wrapX(state, s0.x);
      if (nx === s0.x) return;
      s0.x = nx; n++;
      if (!s0.cc) { s0.town = undefined; s0.cc = undefined; }
    });
    if (n) { scheduleSave(); setTimeout(function () { toast(n === 1 ? 'A stop past the 180° line was moved back onto the map.' : n + ' stops past the 180° line were moved back onto the map.', 5000); }, 2500); }
  }
  var edgeShape = new Map();   // v136: 'stopA-stopB' -> the shape every line between those two stops uses, and the line it comes from
  function sharedFlip(lineId, idx) {   // flipping a bend two stops share with other lines flips it for all of them
    var L = S.lineById(state, lineId), u = L.stations[idx], v = L.stations[idx + 1], sh = edgeShape.get(u < v ? u + '-' + v : v + '-' + u);
    if (sh && S.lineById(state, sh.line)) S.toggleFlip(state, sh.line, sh.k); else S.toggleFlip(state, lineId, idx);
  }
  function relayout() {
    if (!state) return;
    var sMap = S.stationMap(state);
    var lw = lineWidth(), spacing = (lw + 2) / V.s;
    var items = [], next = new Map();
    edgeShape = new Map();
    state.lines.forEach(function (L) {
      var old = gfx.get(L.id);
      var t = old ? old.t : 0;
      if (L.stations.length < 2) { next.set(L.id, { segs: [], base: [], path: [], len: 0, baseLen: 0, t: t }); return; }
      var pts = L.stations.map(function (id) { return sMap.get(id); });
      var straight = !!MODES[L.mode].straight;
      if (straight && state.wsz) {   // v112: a flight across 180° is drawn the short way: each next airport is moved by a world width when that is shorter
        var un = [{ x: pts[0].x, y: pts[0].y }];
        for (var ui0 = 1; ui0 < pts.length; ui0++) un.push({ x: un[ui0 - 1].x + S.wrapDx(pts[ui0].x - un[ui0 - 1].x, state.wsz), y: pts[ui0].y });
        pts = un;
      }
      var segs = R.buildSegments(pts, L.flips, straight);
      var base = R.buildBasePath(pts, L.flips, straight);
      if (!straight) {   // v136: two stops in a row that another line also joins take that line's shape, so lines sharing stops bend together
        var changed = false;
        for (var k = 0; k < segs.length; k++) {
          var u = L.stations[k], v = L.stations[k + 1], key = u < v ? u + '-' + v : v + '-' + u, sh = edgeShape.get(key);
          if (!sh) { edgeShape.set(key, { pts: u < v ? segs[k] : segs[k].slice().reverse(), line: L.id, k: k }); continue; }
          var own = u < v ? sh.pts : sh.pts.slice().reverse();
          if (own.length !== segs[k].length || own.some(function (q, m) { return q.x !== segs[k][m].x || q.y !== segs[k][m].y; })) { segs[k] = own; changed = true; }
        }
        if (changed) { base = [segs[0][0]]; segs.forEach(function (sg) { for (var m = 1; m < sg.length; m++) base.push(sg[m]); }); base = base.filter(function (q, m) { return !m || Math.hypot(q.x - base[m - 1].x, q.y - base[m - 1].y) > 0.01; }); }
      }
      if (straight) { next.set(L.id, { segs: segs, base: base, path: base, len: R.pathLength(base), baseLen: R.pathLength(base), t: t }); return; }   // flights are not bundled with other lines
      items.push({ id: L.id, base: base, segs: segs, stops: L.stations, group: L.branchOf || L.id });   // v85: branches are drawn on top of their main line
      next.set(L.id, { segs: segs, base: base, path: null, len: 0, baseLen: R.pathLength(base), t: t });
    });
    var lay = R.layoutLines(items, spacing);
    items.forEach(function (it) {
      var g = next.get(it.id);
      g.path = lay.get(it.id);
      g.len = R.pathLength(g.path);
    });
    gfx = next;
  }

  /* ---------- drawing ---------- */
  /* shown only when map tiles cannot load, so you still have something to navigate by */
  function drawGrid() {
    var step = 128; while (step * V.s < 48) step *= 2;   // v164: zoomed far out it was thousands of lines
    var x0 = Math.floor((V.cx - V.w / 2 / V.s) / step) * step, y0 = Math.floor((V.cy - V.h / 2 / V.s) / step) * step;
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'; ctx.lineWidth = 1; ctx.beginPath();
    for (var gx = x0; gx < V.cx + V.w / 2 / V.s + step; gx += step) { var a = toScreen({ x: gx, y: 0 }).x; ctx.moveTo(a, 0); ctx.lineTo(a, V.h); }
    for (var gy = y0; gy < V.cy + V.h / 2 / V.s + step; gy += step) { var b = toScreen({ x: 0, y: gy }).y; ctx.moveTo(0, b); ctx.lineTo(V.w, b); }
    ctx.stroke();
  }

  /* v164: the heat map (homes and jobs) is painted once into square tiles, like map tiles, and while the map moves the tiles just slide along.
     Before, every block on screen was painted again on every frame of a drag (about 950,000 blocks are in the day-2409 save).
     A tile is painted again when the day or the blocks change; until then the old one stays. Only a few are painted per frame, the ones on
     screen first; after a zoom the old zoom's tiles fill in, stretched, until the new ones are ready. */
  var blockGrid = null, BG_CELL = 2048;
  function blockIndex() {   // v173: blocks that were only added (a map area arrived) are put into the index there is; it was built again from all the blocks, a long freeze on a big map
    var all = state.blocks, G = blockGrid;
    if (G && G.st === state && G.all === all && G.n === all.length) return G;
    if (!G || G.st !== state || G.all !== all || G.n > all.length || (G.n && G.last !== all[G.n - 1])) G = blockGrid = { n: 0, st: state, all: all, last: null, g: new Map(), news: [] };
    var from = G.n, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (var i = from; i < all.length; i++) {
      var b = all[i], k = Math.floor(b.x / BG_CELL) + ',' + Math.floor(b.y / BG_CELL), a = G.g.get(k); if (!a) G.g.set(k, a = []); a.push(b); a.day = undefined;
      if (b.x < x0) x0 = b.x; if (b.x > x1) x1 = b.x; if (b.y < y0) y0 = b.y; if (b.y > y1) y1 = b.y;
    }
    if (from && all.length > from) { G.news.push({ n: all.length, x0: x0, y0: y0, x1: x1, y1: y1 }); if (G.news.length > 30) G.news.shift(); }
    G.n = all.length; G.last = all[G.n - 1];
    return G;
  }
  function heatDay() { return Math.floor(state.day / 5); }   // v183: the glow follows the slow growth every 5 days; it was painted again after every day, for a change nobody can see
  function heatFresh(t, i, j) {   // is this square of glow still right? Blocks added somewhere else don't change it
    if (!t || t.day !== heatDay()) return false;
    if (t.n === state.blocks.length) return true;
    var G = blockIndex(), N = G.news, side = HT / (V.s * heat.q), pad = 90 / V.s, k = 0;
    if (t.n > G.n || !N.length || t.n < (G.news.length === 30 ? N[0].n : 0) || t.all !== G.all) return false;
    for (; k < N.length; k++) if (N[k].n > t.n && N[k].x1 > i * side - pad && N[k].x0 < (i + 1) * side + pad && N[k].y1 > j * side - pad && N[k].y0 < (j + 1) * side + pad) return false;
    t.n = G.n;
    return true;
  }
  var HT = 512, HEAT_PX = 6e6, HEAT_MS = 6;   // tile size in its own pixels; work allowed per frame: pixels painted, milliseconds
  var heat = { st: null, s: 0, q: 0, tiles: new Map(), old: null, oldS: 0 }, heatPad = null;
  function heatFree(t) { if (t.c && t.c.close) t.c.close(); t.c = null; }
  function heatDrop(m) { if (m) m.forEach(heatFree); }
  function paintHeatTile(t, i, j) {   // returns how many pixels of glow it painted
    // v165: all tiles are painted on one canvas and kept as plain pictures: phones allow only so many fast canvases at once
    var off = !!(window.OffscreenCanvas && OffscreenCanvas.prototype.transferToImageBitmap), c;
    if (off) { try { c = heatPad = heatPad || new OffscreenCanvas(HT, HT); if (!c.getContext('2d')) off = false; } catch (e) { off = false; } }
    if (!off) { c = t.c && t.c.getContext ? t.c : document.createElement('canvas'); if (c.width !== HT) { c.width = HT; c.height = HT; } }
    var hc = c.getContext('2d'), k = V.s * heat.q, side = HT / k, x0 = i * side, y0 = j * side, pad = 90 / V.s;
    hc.setTransform(1, 0, 0, 1, 0, 0); hc.globalCompositeOperation = 'source-over'; hc.globalAlpha = 1; hc.clearRect(0, 0, HT, HT);
    hc.globalCompositeOperation = 'lighter';
    var I = blockIndex(), gx0 = Math.floor((x0 - pad) / BG_CELL), gx1 = Math.floor((x0 + side + pad) / BG_CELL), gy0 = Math.floor((y0 - pad) / BG_CELL), gy1 = Math.floor((y0 + side + pad) / BG_CELL);
    var home = heatSprite('home'), job = heatSprite('job'), px = 0;
    function cell(a) {
      if (a.day !== heatDay()) { a.day = heatDay(); a.mx = 0; for (var q = 0; q < a.length; q++) a.mx = Math.max(a.mx, a[q].pop, a[q].jobs); }
      if (Math.sqrt(a.mx) * 2.3 * V.s > 1) px += drawHeat(hc, a, -x0 * k, -y0 * k, k, heat.q, home, job);   // else even its biggest block is too small to show
    }
    if ((gx1 - gx0 + 1) * (gy1 - gy0 + 1) > I.g.size) I.g.forEach(function (a, key) {   // zoomed far out: walk the cells there are
      var z = key.indexOf(','), gx = +key.slice(0, z), gy = +key.slice(z + 1); if (gx >= gx0 && gx <= gx1 && gy >= gy0 && gy <= gy1) cell(a);
    });
    else for (var gx = gx0; gx <= gx1; gx++) for (var gy = gy0; gy <= gy1; gy++) { var a = I.g.get(gx + ',' + gy); if (a) cell(a); }
    t.day = heatDay(); t.n = state.blocks.length; t.all = state.blocks; t.any = px > 0;
    if (off) { heatFree(t); if (t.any) t.c = c.transferToImageBitmap(); } else t.c = c;
    return px;
  }
  function drawBlocks() {
    if (!ui.showDemand) return;
    if (ui.view.chunks) drawChunks();
    var q = Math.min(dpr, 1);   // a glow is soft anyway: on sharp screens it is painted at normal resolution and stretched
    if (heat.st !== state || heat.q !== q) { heatDrop(heat.tiles); heatDrop(heat.old); heat = { st: state, s: V.s, q: q, tiles: new Map(), old: null, oldS: 0 }; }
    if (heat.s !== V.s) {
      var ready = 0; heat.tiles.forEach(function (t) { if (t.day !== undefined) ready++; });
      if (ready || !heat.old) { heatDrop(heat.old); heat.old = heat.tiles; heat.oldS = heat.s; } else heatDrop(heat.tiles);
      heat.tiles = new Map(); heat.s = V.s;
    }
    var W = V.w * dpr, H = V.h * dpr, size = Math.round(HT * dpr / q), ox = Math.round(W / 2 - (V.cx - OX) * V.s * dpr), oy = Math.round(H / 2 - V.cy * V.s * dpr);
    var i0 = Math.floor(-ox / size), i1 = Math.floor((W - 1 - ox) / size), j0 = Math.floor(-oy / size), j1 = Math.floor((H - 1 - oy) / size), ci = (i0 + i1) / 2, cj = (j0 + j1) / 2, todo = [];
    for (var i = i0 - 1; i <= i1 + 1; i++) for (var j = j0 - 1; j <= j1 + 1; j++) {
      var t = heat.tiles.get(i + ',' + j), on = i >= i0 && i <= i1 && j >= j0 && j <= j1;
      if (!heatFresh(t, i, j)) todo.push({ i: i, j: j, t: t, p: (t ? 100 : 0) + (on ? 0 : 1000) + Math.hypot(i - ci, j - cj) });   // missing on screen, then out of date, then the ring just outside
    }
    if (todo.length && !(heat.old && performance.now() - pace.zoomed < 140)) {   // v165: not in the middle of a pinch: the old tiles are stretched until it ends
      todo.sort(function (a, b) { return a.p - b.p; });
      var t0 = performance.now(), px = 0;
      for (var n = 0; n < todo.length; n++) {
        var d = todo[n]; if (slide ? d.p >= 100 || px > HEAT_PX / 4 || (n && performance.now() - t0 > HEAT_MS / 2) : n && (px > HEAT_PX || performance.now() - t0 > HEAT_MS || d.p >= 100)) break;   // at least one a frame; out-of-date and outside ones one at a time
        if (!d.t) heat.tiles.set(d.i + ',' + d.j, d.t = { i: d.i, j: d.j });
        px += paintHeatTile(d.t, d.i, d.j);
      }
      var keep = (i1 - i0 + 3) * (j1 - j0 + 3) * copyOffsets().length + 12;
      if (heat.tiles.size > keep) heat.tiles.forEach(function (t, k) { if (heat.tiles.size > keep && (t.i < i0 - 1 || t.i > i1 + 1 || t.j < j0 - 1 || t.j > j1 + 1)) { heat.tiles.delete(k); heatFree(t); } });
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'lighter';
    var gaps = false;
    for (var a = i0; a <= i1; a++) for (var b = j0; b <= j1; b++) {
      var e = heat.tiles.get(a + ',' + b); if (!e) { gaps = true; continue; }
      if (e.any) ctx.drawImage(e.c, ox + a * size, oy + b * size, size, size);
    }
    if (gaps && heat.old) {   // tiles of the zoom before, stretched, only where the new ones are missing
      ctx.beginPath();
      for (var a2 = i0; a2 <= i1; a2++) for (var b2 = j0; b2 <= j1; b2++) if (!heat.tiles.get(a2 + ',' + b2)) ctx.rect(ox + a2 * size, oy + b2 * size, size, size);
      ctx.clip();
      var f = V.s / heat.oldS * size;
      heat.old.forEach(function (o) { var x = ox + o.i * f, y = oy + o.j * f; if (o.any && x < W && y < H && x + f > 0 && y + f > 0) ctx.drawImage(o.c, x, y, f, f); });
    } else if (!gaps && heat.old) { heatDrop(heat.old); heat.old = null; }
    ctx.restore();
  }
  function drawHeat(hc, a, sx, sy, k, q, home, job) {   // k: pixels per game unit in the tile
    var n = 0;
    for (var i = 0; i < a.length; i++) {
      var b = a[i], rp = Math.sqrt(b.pop) * 2.3 * k, rj = Math.sqrt(b.jobs) * 2.3 * k, m = rp > rj ? rp : rj;
      if (m <= q) continue;
      var px = b.x * k + sx, py = b.y * k + sy;
      if (px < -m || py < -m || px > HT + m || py > HT + m) continue;
      if (rp > q) { hc.globalAlpha = Math.min(0.5, 0.10 + Math.sqrt(b.pop) / 110); hc.drawImage(home, px - rp, py - rp, rp * 2, rp * 2); n += rp * rp * 4 + 60; }
      if (rj > q) { hc.globalAlpha = Math.min(0.55, 0.12 + Math.sqrt(b.jobs) / 100); hc.drawImage(job, px - rj, py - rj, rj * 2, rj * 2); n += rj * rj * 4 + 60; }
    }
    return n;
  }

  /* Heat map: each block is a soft glow, and glows add up where blocks overlap. */
  var heatSprites = {};
  function heatSprite(kind) {
    if (heatSprites[kind]) return heatSprites[kind];
    var c = document.createElement('canvas'); c.width = c.height = 96;
    var g = c.getContext('2d'), col = kind === 'home' ? '255,120,0' : '30,120,255';
    var gr = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    gr.addColorStop(0, 'rgba(' + col + ',1)'); gr.addColorStop(0.35, 'rgba(' + col + ',0.55)'); gr.addColorStop(0.7, 'rgba(' + col + ',0.16)'); gr.addColorStop(1, 'rgba(' + col + ',0)');
    g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
    heatSprites[kind] = c;
    return c;
  }

  /* Shows which parts of the map have real homes and jobs loaded. */
  function drawChunks() {
    if (state.source !== 'osm' || !state.wsz || !window.TGOsm || !centerPx) return;
    var tl = map.unproject(L.point(centerPx.x + V.cx - OX - V.w / 2 / V.s, centerPx.y + V.cy - V.h / 2 / V.s), Z);   // v113: this copy's part of the view
    var br = map.unproject(L.point(centerPx.x + V.cx - OX + V.w / 2 / V.s, centerPx.y + V.cy + V.h / 2 / V.s), Z);
    var keys = TGOsm.chunksIn({ s: br.lat, n: tl.lat, w: Math.max(-180, tl.lng), e: Math.min(180, br.lng) }, 40);
    if (!keys) return;   // v152: more than 40 on screen: nothing is drawn, and the list is not built (it was, every frame)
    ctx.save();
    ctx.font = '600 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    keys.forEach(function (k) {
      var bd = chunkPxBounds(k), a = toScreen({ x: bd.x0, y: bd.y0 }), c = toScreen({ x: bd.x1, y: bd.y1 });
      var loaded = state.chunks && state.chunks[k];
      if (loaded) {
        ctx.setLineDash([6, 6]); ctx.strokeStyle = 'rgba(255,255,255,0.14)'; ctx.lineWidth = 1;
        ctx.strokeRect(a.x, a.y, c.x - a.x, c.y - a.y);
      } else {
        ctx.fillStyle = 'rgba(0,0,0,0.38)'; ctx.fillRect(a.x, a.y, c.x - a.x, c.y - a.y);
        if (map.getZoom() >= LOAD_ZOOM) {
          var x0 = Math.max(a.x, 0), x1 = Math.min(c.x, V.w), y0 = Math.max(a.y, 0), y1 = Math.min(c.y, V.h);
          if (x1 - x0 > 120 && y1 - y0 > 40) {
            var msg = inFlight[k] ? 'Loading homes and jobs…' : bulk.on && chunkFailed[k] && Date.now() - chunkFailed[k] < 90000 ? 'Could not load, retrying soon' : 'Homes and jobs not loaded';
            ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillText(msg, (x0 + x1) / 2, (y0 + y1) / 2);
          }
        }
      }
    });
    if (OX === ui.mainOX && map.getZoom() < LOAD_ZOOM && keys.some(function (k) { return !(state.chunks && state.chunks[k]); })) {
      ctx.fillStyle = 'rgba(255,255,255,0.8)'; ctx.fillText('Dark areas: homes and jobs not loaded yet', V.w / 2, V.h * 0.3);
    }
    ctx.restore();
  }

  function catchRadiusFor(sid) {
    var best = 0;
    state.lines.forEach(function (L) {
      if (L.stations.length >= 2 && L.stations.indexOf(sid) >= 0) best = Math.max(best, MODES[L.mode].catchM);
    });
    var st = S.stationMap(state).get(sid);
    return st ? best / S.mScale(state, st.y) : 0;
  }

  function reachMetres() {   // stop id -> its reach in metres: the widest of its lines
    var best = new Map();
    state.lines.forEach(function (L) {
      if (L.stations.length < 2) return;
      var m = MODES[L.mode].catchM;
      L.stations.forEach(function (id) { if (!(best.get(id) >= m)) best.set(id, m); });
    });
    return best;
  }
  /* v170: the thin reach rings of all stops, while a line is built: painted once into a picture a bit larger than the screen, which then moves and
     grows with the map. It is painted again after a change (relayout makes a new gfx), when the map comes to rest at another zoom, or when it no longer
     fills the screen. They used to be painted on every frame. */
  var ringPics = {};   // by copy of the world
  function drawRings() {
    var P = ringPics[OX], now = performance.now(), k = P ? V.s / P.s : 1;
    function place() { k = V.s / P.s; return { x: (P.cx - V.cx) * V.s + V.w / 2 - P.w * k / 2, y: (P.cy - V.cy) * V.s + V.h / 2 - P.h * k / 2 }; }
    var ok = P && P.gfx === gfx && P.st === state && P.ox === OX, q;
    if (ok) {
      q = place();
      var fills = q.x <= 0.5 && q.y <= 0.5 && q.x + P.w * k >= V.w - 0.5 && q.y + P.h * k >= V.h - 0.5;
      if (pace.was ? (!fills || k > 2.5) && now - P.t > 200 : !fills || Math.abs(k - 1) > 0.001) ok = false;
    }
    if (!ok) {
      var m = slide ? 1.05 : TOUCH ? 1.5 : 1.2, w = Math.ceil(V.w * m), h = Math.ceil(V.h * m), d = Math.min(sharpness(false), Math.sqrt(6e6 / (w * h))), c = P ? P.c : document.createElement('canvas');
      if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
      var g = c.getContext('2d'), best = reachMetres();
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height); g.setTransform(d, 0, 0, d, 0, 0);
      g.lineWidth = 1; g.strokeStyle = 'rgba(255,255,255,0.3)';
      state.stations.forEach(function (s) {
        if (ui.selStation === s.id) return;
        var x = (s.x + OX - V.cx) * V.s + w / 2, y = (s.y - V.cy) * V.s + h / 2, r = (best.get(s.id) || MODES.bus.catchM) / S.mScale(state, s.y) * V.s;
        if (r < 9 || x + r < 0 || y + r < 0 || x - r > w || y - r > h) return;   // under 9: hidden behind the stop's own dot
        g.beginPath(); g.arc(x, y, r, 0, 6.283); g.stroke();
      });
      P = ringPics[OX] = { c: c, gfx: gfx, st: state, ox: OX, cx: V.cx, cy: V.cy, s: V.s, w: w, h: h, t: now };
      q = place();
    }
    if (Math.abs(k - 1) < 0.001) { q.x = Math.round(q.x * dpr) / dpr; q.y = Math.round(q.y * dpr) / dpr; }
    ctx.drawImage(P.c, q.x, q.y, P.w * k, P.h * k);
  }

  function drawCatchments() {
    var showAll = ui.tool === 'station' || ui.editing;
    if (!showAll) ringPics = {};
    if (!showAll && !ui.selStation) return;
    if (showAll) drawRings();
    if (!ui.selStation) return;
    var best = reachMetres(), seen = [];
    state.stations.forEach(function (s) {
      if (ui.selStation !== s.id) return;
      var px = (s.x + OX - V.cx) * V.s + V.w / 2, py = (s.y - V.cy) * V.s + V.h / 2;
      var r = (best.get(s.id) || MODES.bus.catchM) / S.mScale(state, s.y) * V.s;
      if (px + r < 0 || py + r < 0 || px - r > V.w || py - r > V.h) return;
      seen.push([px, py, r]);
    });
    ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 1.5; ctx.setLineDash([6, 6]);   // the picked stop: filled and dashed
    seen.forEach(function (c) { ctx.beginPath(); ctx.arc(c[0], c[1], c[2], 0, 6.283); ctx.fill(); ctx.stroke(); });
    ctx.setLineDash([]);
  }

  /* v167: names on the map are drawn once into small pictures and reused (outlined text is slow to paint, worst on phones). A few new ones per
     frame; the others follow on the next frames. */
  var labels = new Map(), labelPad = null, labelT = 0;
  function drawLabel(text, x, y, st) {   // st: { key, font, size, line, stroke, fill, left: starts at x (else centred on it) }; y = middle of the text
    var k = st.key + text, d = sharpness(false), e = labels.get(k);
    if (e && e.d !== d) { if (e.c.close) e.c.close(); labels.delete(k); e = null; }
    if (!e) {
      if (labelT > 4) return;   // ms used for new names in this frame
      var t0 = performance.now(), pad = Math.ceil(st.line / 2) + 1, off = !!(window.OffscreenCanvas && OffscreenCanvas.prototype.transferToImageBitmap), c = null, g = null;
      if (off) { try { c = labelPad = labelPad || new OffscreenCanvas(8, 8); g = c.getContext('2d'); } catch (er) { g = null; } }
      if (!g) { off = false; c = document.createElement('canvas'); g = c.getContext('2d'); }
      g.font = st.font;
      var w = Math.ceil(g.measureText(text).width) + pad * 2, h = Math.ceil(st.size * 1.5) + pad * 2;
      c.width = Math.max(1, Math.round(w * d)); c.height = Math.round(h * d);
      g.setTransform(d, 0, 0, d, 0, 0); g.font = st.font; g.textAlign = 'left'; g.textBaseline = 'middle'; g.lineJoin = 'round';
      g.lineWidth = st.line; g.strokeStyle = st.stroke; g.fillStyle = st.fill;
      g.strokeText(text, pad, h / 2); g.fillText(text, pad, h / 2);
      e = { c: off ? c.transferToImageBitmap() : c, w: c.width / d, h: h, pad: pad, d: d };
      if (off) e.w = e.c.width / d;
      labels.set(k, e);
      if (labels.size > 700) { var n = 0; labels.forEach(function (o, ok) { if (n++ < 200) { if (o.c.close) o.c.close(); labels.delete(ok); } }); }
      labelT += performance.now() - t0;
    }
    var lx = st.left ? x - e.pad : x - e.w / 2, ly = y - e.h / 2;
    ctx.drawImage(e.c, Math.round(lx * dpr) / dpr, Math.round(ly * dpr) / dpr, e.w, e.c.height / e.d);
  }
  var LB_STOP = { key: 's', font: '600 12px system-ui, sans-serif', size: 12, line: 4, stroke: 'rgba(20,21,23,0.85)', fill: '#E9E9E9', left: true };
  var LB_LAND = { key: 'l', font: '600 11px system-ui, sans-serif', size: 11, line: 3, stroke: 'rgba(0,0,0,0.75)', fill: '#F4E3B2' };

  function freshN(r) { var p = TGGoals.reqProgress(state, r); return p.done ? 'done' : p.text.split(' stops')[0] + ' stops'; }
  /* contract markers and event areas */
  var nnCache = {};
  var legCache = {};
  function drawTour(g, top) {   // v192: world tour: shows in order, green when played or ready, red when missed, with the concert day
    var lc = legCache[g.id], now = Date.now();
    if (!lc || lc.st !== state || now - lc.t > 2000) lc = legCache[g.id] = { st: state, t: now, v: TGGoals.tourView(state, g) };
    var P = g.towns.map(toScreen), next = -1;
    g.towns.forEach(function (T, i) { if (next < 0 && T.res === undefined) next = i; });
    ctx.save(); ctx.lineCap = 'round';
    if (!top) for (var i = 1; i < P.length; i++) {
      var ok = g.towns[i].res === 1 || (g.towns[i].res === undefined && lc.v[i].ok);
      ctx.strokeStyle = g.towns[i].res === 0 ? 'rgba(255,107,107,0.4)' : 'rgba(255,203,13,' + (ok ? 0.85 : 0.45) + ')'; ctx.lineWidth = ok ? 3.5 : 2.5; ctx.setLineDash(ok ? [] : [6, 8]);
      ctx.beginPath(); ctx.moveTo(P[i - 1].x, P[i - 1].y); ctx.lineTo(P[i].x, P[i].y); ctx.stroke();
    }
    ctx.setLineDash([]); ctx.textAlign = 'center';
    if (top) g.towns.forEach(function (T, i) {
      var q = P[i], c = T.res === 0 ? '#FF6B6B' : T.res === 1 || lc.v[i].ok ? '#6FD08C' : '#FFCB0D', t = (i + 1) + '. ' + T.n + (T.res === 1 ? ' ✓' : T.res === 0 ? ' ✗' : ' · day ' + T.day);
      ctx.beginPath(); ctx.arc(q.x, q.y, i === next ? 9 : 7, 0, 6.283); ctx.fillStyle = 'rgba(20,21,23,0.9)'; ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = i === next ? 3.5 : 2.5; ctx.stroke();
      ctx.font = (i === next ? '700 13px' : '600 12px') + ' system-ui, sans-serif'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,23,0.85)';
      ctx.strokeText(t, q.x, q.y - 14); ctx.fillStyle = c; ctx.fillText(t, q.x, q.y - 14);
    });
    ctx.restore(); ctx.textAlign = 'left';
  }
  function drawMarkers() {
    if (!ui.view.markers || !window.TGGoals || !state.goals) return;
    var t = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    state.goals.active.forEach(function (g) {
      if (g.key === 'tour') { drawTour(g, false); return; }
      if (g.towns) {   // v106: corridor goal, yellow: joined legs solid, the rest dashed
        var lc = legCache[g.id], lnow = Date.now();   // v176: worked out at most every 2 s; it went over the whole network on every frame
        if (!lc || lc.st !== state || lnow - lc.t > 2000) lc = legCache[g.id] = { st: state, t: lnow, n: TGGoals.corridorLegs(state, g.towns) >= g.towns.length - 1 ? g.towns.length - 1 : TGGoals.firstOpenLeg(state, g.towns) };
        var lg = lc.n;
        ctx.save(); ctx.lineCap = 'round';
        for (var ci = 0; ci < g.towns.length - 1; ci++) {
          var ca = toScreen(g.towns[ci]), cb = toScreen(g.towns[ci + 1]);
          ctx.strokeStyle = ci < lg ? 'rgba(255,203,13,0.85)' : 'rgba(255,203,13,0.45)'; ctx.lineWidth = ci < lg ? 4 : 2.5; ctx.setLineDash(ci < lg ? [] : [6, 8]);
          ctx.beginPath(); ctx.moveTo(ca.x, ca.y); ctx.lineTo(cb.x, cb.y); ctx.stroke();
        }
        ctx.setLineDash([]);
        g.towns.forEach(function (c, i) {
          var q = toScreen(c); ctx.fillStyle = i <= lg ? '#FFCB0D' : 'rgba(20,21,23,0.9)'; ctx.strokeStyle = '#FFCB0D'; ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.rect(q.x - 6, q.y - 6, 12, 12); ctx.fill(); ctx.stroke();
          ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,23,0.85)';
          ctx.strokeText(c.n, q.x, q.y - 12); ctx.fillStyle = '#FFE27A'; ctx.fillText(c.n, q.x, q.y - 12);
        });
        ctx.restore(); ctx.textAlign = 'left';
        return;
      }
      if (!g.spot) return;
      var p = toScreen(g.spot), r = Math.max(10, (g.r || (g.key === 'spot' ? (TGGoals.SPOT_M || 1000) : (TGGoals.LM_M || 500))) / S.mScale(state, g.spot.y) * V.s), pulse = 1 + 0.08 * Math.sin(t * 3);
      ctx.strokeStyle = '#FFCB0D'; ctx.fillStyle = 'rgba(255,203,13,0.12)'; ctx.lineWidth = 2.5; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.arc(p.x, p.y, r * pulse, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#FFCB0D'; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 6.283); ctx.fill();
      ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#FFCB0D';
      ctx.fillText(g.wn || 'Goal', p.x, p.y - r * pulse - 6);
    });
    var onLineIds = null;
    function findOnLine() { onLineIds = {}; state.lines.forEach(function (L) { if (L.stations.length >= 2) L.stations.forEach(function (id) { onLineIds[id] = 1; }); }); }   // v177: with the town's stops at most every 2 s, not every frame
    var reqGroups = null;
    var JR = state.req && state.req.jour;
    if (JR) {   // v104: journey, gold: legs done solid, the next leg dashed, the rest dotted
      ctx.save(); ctx.lineCap = 'round';
      for (var ji = 0; ji < JR.cities.length - 1; ji++) {
        var ja = toScreen(JR.cities[ji]), jb = toScreen(JR.cities[ji + 1]);
        ctx.strokeStyle = ji < JR.step ? 'rgba(255,203,13,0.9)' : ji === JR.step ? 'rgba(255,203,13,0.75)' : 'rgba(255,203,13,0.35)';
        ctx.lineWidth = ji < JR.step ? 4 : 2.5; ctx.setLineDash(ji < JR.step ? [] : ji === JR.step ? [10, 8] : [2, 8]);
        ctx.beginPath(); ctx.moveTo(ja.x, ja.y); ctx.lineTo(jb.x, jb.y); ctx.stroke();
      }
      ctx.setLineDash([]);
      JR.cities.forEach(function (c, i) {
        var q = toScreen(c), done = i <= JR.step, next = i === JR.step + 1, rr = next ? 9 + 2 * Math.sin(t * 2.5) : 6;
        var jr = done ? 0 : 5000 / S.mScale(state, c.y) * V.s;   // v191: where a stop counts (journeyStep: within 5 km), strongest for the next city
        if (jr > rr + 4 && q.x + jr > 0 && q.x - jr < V.w && q.y + jr > 0 && q.y - jr < V.h) {
          ctx.strokeStyle = next ? '#FFCB0D' : 'rgba(255,203,13,0.5)'; ctx.fillStyle = next ? 'rgba(255,203,13,0.10)' : 'rgba(255,203,13,0.04)'; ctx.lineWidth = next ? 2.5 : 1.5; ctx.setLineDash([8, 6]);
          ctx.beginPath(); ctx.arc(q.x, q.y, jr, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
        }
        ctx.fillStyle = done ? '#FFCB0D' : 'rgba(20,21,23,0.9)'; ctx.strokeStyle = '#FFCB0D'; ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(q.x, q.y, rr, 0, 6.283); ctx.fill(); ctx.stroke();
        if (done || next || V.s > 0.02) {
          var jl = '🧭 ' + c.n + (next ? ' (next)' : '');
          ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,23,0.85)';
          ctx.strokeText(jl, q.x, q.y - rr - 6); ctx.fillStyle = '#FFE27A'; ctx.fillText(jl, q.x, q.y - rr - 6);
        }
      });
      ctx.restore(); ctx.textAlign = 'left';
    }
    ((state.req && state.req.active) || []).forEach(function (r) {   // v93: city requests, purple
      // v96: second circle on the asking town's nearest stop (what to connect to), its other stops dotted, and a dashed link between the two
      var tStops = [], tBest = null, tbd = Infinity;
      var nc = nnCache[r.id], now0 = Date.now(), nn, og = '', fresh = nc && now0 - nc.t < 2000 && nc.st === state;
      if (fresh) { tStops = nc.stops; tBest = nc.near; } else { if (!onLineIds) findOnLine(); state.stations.forEach(function (s0) { if (s0.town === r.town && (s0.cc || '') === (r.cc || '') && onLineIds[s0.id]) { tStops.push(s0); var d0 = Math.hypot(s0.x - r.spot.x, s0.y - r.spot.y); if (d0 < tbd) { tbd = d0; tBest = s0; } } }); }
      if (fresh) { nn = nc.nn; og = nc.og; }   // v114: worked out at most every 2 s, not every frame
      else { nn = TGGoals.reqNearest ? TGGoals.reqNearest(state, r, reqGroups || (reqGroups = TGGoals.netGroups(state))) : null; 
        // v186: a day trip counts changes, so its marker says how many there are now ("network (nearest: X)" read as if X was good enough)
        if (r.type === 'outing') { if (nc && nc.st === state && nc.og !== undefined && nc.sig === state.lines.length + '|' + state.stations.length && now0 - nc.ot < 15000) { og = nc.og; var ot0 = nc.ot; } else { var op = TGGoals.reqProgress(state, r); og = op.text.indexOf('change') >= 0 ? op.text : ''; ot0 = now0; } }
        nnCache[r.id] = { og: og, ot: ot0, sig: state.lines.length + '|' + state.stations.length, t: now0, nn: nn, st: state, stops: tStops, near: tBest }; }   // v102: nearest stop joined to the town's network, not only stops named after the town
      if (nn) tBest = nn.stop;
      if (r.type === 'feeder' || r.type === 'fresh') tBest = null;   // v106: nothing to join to: the marker is the whole request
      if (tBest) {
        var q = toScreen(tBest), p0 = toScreen(r.spot);
        ctx.strokeStyle = 'rgba(205,178,255,0.75)'; ctx.lineWidth = 2; ctx.setLineDash([2, 7]);
        ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(q.x, q.y); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(176,124,255,0.85)';
        tStops.forEach(function (s0) { var z = toScreen(s0); ctx.beginPath(); ctx.arc(z.x, z.y, 3.5, 0, 6.283); ctx.fill(); });
        var qr = 20 + 2 * Math.sin(t * 2.5);
        ctx.strokeStyle = '#B07CFF'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(q.x, q.y, qr, 0, 6.283); ctx.stroke();
        ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center';
        var tl = r.type === 'ferry' ? '⛴ ferry from: ' + tBest.name : r.type === 'stlink' ? '🏛 join to: ' + tBest.name : og ? '🏛 ' + tBest.name + ': ' + og.charAt(0).toLowerCase() + og.slice(1) : '🏛 ' + r.town + ' network (nearest: ' + tBest.name + ')';
        ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,23,0.85)'; ctx.strokeText(tl, q.x, q.y + qr + 15); ctx.fillStyle = '#CDB2FF'; ctx.fillText(tl, q.x, q.y + qr + 15);
        ctx.textAlign = 'left';
      }
      var p = toScreen(r.spot), rr = Math.max(12, r.r / S.mScale(state, r.spot.y) * V.s), pulse = 1 + 0.06 * Math.sin(t * 2.5);
      ctx.strokeStyle = '#B07CFF'; ctx.fillStyle = 'rgba(176,124,255,0.13)'; ctx.lineWidth = 2.5; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.arc(p.x, p.y, rr * pulse, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = '#B07CFF'; ctx.beginPath(); ctx.arc(p.x, p.y, 5, 0, 6.283); ctx.fill();
      ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center';
      var lbl = r.type === 'ferry' ? '⛴ Ferry to ' + r.place + ' (' + r.town + ')' : r.type === 'stlink' ? '🏛 ' + r.town + ': join ' + r.place : r.type === 'feeder' ? '🏛 ' + r.town + ': a local line here' : r.type === 'twin' ? '🏛 ' + r.place + ' ↔ ' + r.town + (r.ground ? ' (ground only)' : ' (any way)') : r.type === 'fresh' ? '🏛 ' + r.town + ' wants a network (' + freshN(r) + ')' : r.type === 'airport' ? '🏛 ' + r.town + ' ↔ airport (ground)' :
        '🏛 ' + (r.place || r.dbName || 'Request') + (r.type === 'link' ? ' ↔ ' : ' → ') + r.town + (r.type === 'link' ? (r.ground ? ' (ground only)' : ' (any way)') : '');
      ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(20,21,23,0.85)'; ctx.strokeText(lbl, p.x, p.y - rr * pulse - 6); ctx.fillStyle = '#CDB2FF'; ctx.fillText(lbl, p.x, p.y - rr * pulse - 6);
      ctx.textAlign = 'left';
    });
    var sMap = S.stationMap(state);
    TGGoals.activeEvents(state).forEach(function (e) {
      var sp = e.spot || (e.x !== undefined ? e : null);
      if (sp) {
        var p = toScreen(sp), r = sp.r / S.mScale(state, sp.y) * V.s;
        ctx.strokeStyle = '#6FD08C'; ctx.fillStyle = 'rgba(111,208,140,0.10)'; ctx.lineWidth = 2; ctx.setLineDash([4, 6]);
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.283); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
      } else {
        var ids = e.closedIds || (e.type === 'closure' ? [e.stationId] : []);
        ids.forEach(function (sid) {
          var s = sMap.get(sid); if (!s) return;
          var q = toScreen(s);
          ctx.strokeStyle = '#FF6B6B'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(q.x, q.y, stationRadius() + 6, 0, 6.283); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(q.x - 5, q.y - 5); ctx.lineTo(q.x + 5, q.y + 5); ctx.moveTo(q.x + 5, q.y - 5); ctx.lineTo(q.x - 5, q.y + 5); ctx.stroke();
        });
      }
    });
  }

  /* v170: only the part of a path that is on screen is given to the canvas. Zoomed in on a city, a flight to another continent is hundreds of thousands
     of pixels long, and every dash of every flight in the world was worked out on every frame: that was most of the drawing time. The dashes keep
     their place along the whole path (lineDashOffset), so nothing looks different. */
  function strokePath(pts, width, color, dash, ox) {
    if (pts.length < 2) return;
    ox = (ox || 0) + OX;
    var m = width + 4, x0 = -m, y0 = -m, x1 = V.w + m, y1 = V.h + m, per = 0, along = 0, open = false, any = false;
    if (dash) dash.forEach(function (d) { per += d; });
    ctx.lineWidth = width; ctx.strokeStyle = color; ctx.lineJoin = 'round'; ctx.lineCap = 'butt';
    ctx.setLineDash(dash || []);
    function end() { if (open && dash) ctx.stroke(); open = false; }   // each dashed piece has its own offset, so it is drawn by itself
    if (!dash) ctx.beginPath();
    var ax = (pts[0].x + ox - V.cx) * V.s + V.w / 2, ay = (pts[0].y - V.cy) * V.s + V.h / 2;
    for (var i = 1; i < pts.length; i++) {
      var bx = (pts[i].x + ox - V.cx) * V.s + V.w / 2, by = (pts[i].y - V.cy) * V.s + V.h / 2, dx = bx - ax, dy = by - ay, t0 = 0, t1 = 1, len = dash ? Math.hypot(dx, dy) : 0;
      if (dx) { var u = (x0 - ax) / dx, v = (x1 - ax) / dx; if (u > v) { var w = u; u = v; v = w; } if (u > t0) t0 = u; if (v < t1) t1 = v; } else if (ax < x0 || ax > x1) t1 = -1;
      if (dy) { var u2 = (y0 - ay) / dy, v2 = (y1 - ay) / dy; if (u2 > v2) { var w2 = u2; u2 = v2; v2 = w2; } if (u2 > t0) t0 = u2; if (v2 < t1) t1 = v2; } else if (ay < y0 || ay > y1) t1 = -1;
      if (t0 <= t1) {
        if (!open || t0 > 0) {
          end(); if (dash) { ctx.beginPath(); ctx.lineDashOffset = (along + t0 * len) % per; }
          ctx.moveTo(ax + dx * t0, ay + dy * t0); open = any = true;
        }
        ctx.lineTo(t1 < 1 ? ax + dx * t1 : bx, t1 < 1 ? ay + dy * t1 : by);
        if (t1 < 1) end();
      } else end();
      along += len; ax = bx; ay = by;
    }
    if (dash) { end(); ctx.setLineDash([]); ctx.lineDashOffset = 0; } else if (any) ctx.stroke();
  }

  /* v177: does any part of this line come within m px of the screen? Most of the lines in a world-wide network don't, and they cost time on every frame. */
  function pathNear(g, m) {
    var pts = g.path, x0 = V.cx - OX - (V.w / 2 + m) / V.s, x1 = V.cx - OX + (V.w / 2 + m) / V.s, y0 = V.cy - (V.h / 2 + m) / V.s, y1 = V.cy + (V.h / 2 + m) / V.s, i;
    if (g.boxFor !== pts || g.boxN !== pts.length) {
      var b = [Infinity, Infinity, -Infinity, -Infinity];
      for (i = 0; i < pts.length; i++) { if (pts[i].x < b[0]) b[0] = pts[i].x; if (pts[i].y < b[1]) b[1] = pts[i].y; if (pts[i].x > b[2]) b[2] = pts[i].x; if (pts[i].y > b[3]) b[3] = pts[i].y; }
      g.box = b; g.boxFor = pts; g.boxN = pts.length;
    }
    if (g.box[2] < x0 || g.box[0] > x1 || g.box[3] < y0 || g.box[1] > y1) return false;
    for (i = 1; i < pts.length; i++) {
      var a = pts[i - 1], c = pts[i];
      if (Math.max(a.x, c.x) < x0 || Math.min(a.x, c.x) > x1 || Math.max(a.y, c.y) < y0 || Math.min(a.y, c.y) > y1) continue;
      var dx = c.x - a.x, dy = c.y - a.y, k = [dx * (y0 - a.y) - dy * (x0 - a.x), dx * (y0 - a.y) - dy * (x1 - a.x), dx * (y1 - a.y) - dy * (x0 - a.x), dx * (y1 - a.y) - dy * (x1 - a.x)];
      if (!(k[0] > 0 && k[1] > 0 && k[2] > 0 && k[3] > 0) && !(k[0] < 0 && k[1] < 0 && k[2] < 0 && k[3] < 0)) return true;   // the screen's corners are not all on one side of it
    }
    return false;
  }
  function drawEndBar(a, b, width, color) {
    var pa = toScreen(a);
    if (pa.x < -40 || pa.y < -40 || pa.x > V.w + 40 || pa.y > V.h + 40) return;
    var pb = toScreen(b), d = R.unit(pb, pa); if (!d) return;
    var nx = -d.y, ny = d.x, half = width * 1.15;
    ctx.beginPath();
    ctx.moveTo(pa.x + nx * half, pa.y + ny * half); ctx.lineTo(pa.x - nx * half, pa.y - ny * half);
    ctx.lineWidth = Math.max(3, width * 0.5); ctx.strokeStyle = color; ctx.lineCap = 'butt'; ctx.stroke();
  }

  function drawLines() {
    var lw = lineWidth();
    state.lines.forEach(function (L) {
      var g = gfx.get(L.id);
      if (!g || g.path.length < 2 || !lineShown(L)) return;
      var dim = ui.selLine && ui.selLine !== L.id && !ui.editing ? 0.45 : 1;
      ctx.globalAlpha = dim;
      if (MODES[L.mode].straight) {
        strokePath(g.path, lw * 0.55, L.color, [lw * 2.2, lw * 1.6]);
        var w0 = state.wsz, x0w = state.center ? -(state.center.lng + 180) / 360 * state.wsz : 0, mn = Infinity, mx = -Infinity;   // x0w: the world's left edge (180° W)   // v112: the part past 180° is drawn again on the other side
        g.path.forEach(function (p) { mn = Math.min(mn, p.x); mx = Math.max(mx, p.x); });
        if (w0 && mx > x0w + w0) strokePath(g.path, lw * 0.55, L.color, [lw * 2.2, lw * 1.6], -w0);
        if (w0 && mn < x0w) strokePath(g.path, lw * 0.55, L.color, [lw * 2.2, lw * 1.6], w0);
      } else if (pathNear(g, 50)) strokePath(g.path, lw, L.color); else { ctx.globalAlpha = 1; return; }
      drawEndBar(g.path[0], g.path[1], lw, L.color);
      drawEndBar(g.path[g.path.length - 1], g.path[g.path.length - 2], lw, L.color);
      ctx.globalAlpha = 1;
    });
    if (ui.selLine) {
      var sg = gfx.get(ui.selLine), sl = S.lineById(state, ui.selLine);
      if (sg && sl && sg.path.length >= 2 && !ui.editing && lineShown(sl)) {
        ctx.globalAlpha = 0.9;
        strokePath(sg.path, lw + 6, 'rgba(255,255,255,0.18)');
        if (MODES[sl.mode].straight) strokePath(sg.path, lw * 0.55, sl.color, [lw * 2.2, lw * 1.6]); else strokePath(sg.path, lw, sl.color);
        ctx.globalAlpha = 1;
      }
    }
  }

  function drawVehicles(dt) {
    var lw = lineWidth();
    state.lines.forEach(function (L) {
      var g = gfx.get(L.id);
      if (!g || g.path.length < 2 || !L.vehicles) return;
      var m = MODES[L.mode];
      if (ui.speed > 0 && !state.over) g.t += dt * ui.speed * m.speed * 4 / (2 * Math.max(40, g.baseLen));
      var loop = S.isLoop(L);
      var load = state.stats && state.stats.lines[L.id] ? Math.min(1, state.stats.lines[L.id].load) : 0;
      if (!ui.view.vehicles || !lineShown(L) || !pathNear(g, 70)) return;
      var nDraw = Math.min(L.vehicles, V.s < 0.05 ? 15 : V.s < 0.2 ? 30 : 60), simple = V.s < FAR_S, sx = [];   // v114: fewer when zoomed far out, where they are specks   // big fleets are drawn as at most 60 vehicles per line, evenly spread, to keep the map smooth
      for (var i = 0; i < nDraw; i++) {
        var ph = ((g.t + i / nDraw) % 1 + 1) % 1, u, back;
        if (loop) { var p2 = (ph * 2) % 1; back = i % 2 === 1; u = back ? 1 - p2 : p2; }   // loops: vehicles go round, half of them each way
        else { back = ph >= 0.5; u = ph < 0.5 ? ph * 2 : 2 - ph * 2; }
        if (g.cumFor !== g.path) { g.cum = R.cumLengths(g.path); g.cumFor = g.path; }
        var pt = R.pointAlongCum(g.path, g.cum, u * g.len);
        var p = toScreen(pt);
        if (p.x < -60 || p.y < -60 || p.x > V.w + 60 || p.y > V.h + 60) continue;   // v114: off screen, nothing to draw
        var ang = pt.ang + (back ? Math.PI : 0);
        var len = lw * (m.vlen || 2.8) * (S.tierOf(L).len || 1), wid = lw * 1.3;
        if (simple) { var sl = Math.min(len, lw * 3) * 0.35, hx = Math.cos(ang) * sl, hy = Math.sin(ang) * sl; sx.push(p.x - hx, p.y - hy, p.x + hx, p.y + hy); continue; }
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(ang);
        drawVehicleShape(L.mode, len, wid, L.color, load);
        ctx.restore();
      }
      if (sx.length) {   // v152: zoomed far out a vehicle is a speck: all of a line's are one short dash each, drawn together (was thousands of shapes a frame)
        ctx.lineCap = 'round'; ctx.beginPath();
        for (var k = 0; k < sx.length; k += 4) { ctx.moveTo(sx[k], sx[k + 1]); ctx.lineTo(sx[k + 2], sx[k + 3]); }
        ctx.strokeStyle = '#17181a'; ctx.lineWidth = lw * 0.8 + 2; ctx.stroke();
        ctx.strokeStyle = '#F2F2F2'; ctx.lineWidth = lw * 0.8; ctx.stroke();
        ctx.lineCap = 'butt';
      }
    });
  }
  var FAR_S = 0.04;   // v152: below this scale (about zoom 9) vehicles and stations are drawn the simple way

  /* One shape per mode, drawn top-down with the front pointing right (+x).
   * The coloured fill gets stronger the fuller the vehicle is. */
  function bodyCar(x, y, w, h, r, color, load) {
    ctx.fillStyle = '#F2F2F2'; ctx.strokeStyle = '#17181a'; ctx.lineWidth = 1.6;
    roundRect(x, y, w, h, r); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 0.3 + 0.7 * load; ctx.fillStyle = color;
    roundRect(x + 1.5, y + 1.5, Math.max(2, w - 3), Math.max(2, h - 3), Math.max(1, r - 1)); ctx.fill();
    ctx.globalAlpha = 1;
  }
  function windows(x0, x1, h, n) {
    var gap = (x1 - x0) / n, ww = gap * 0.62;
    ctx.fillStyle = 'rgba(15,20,26,0.78)';
    for (var i = 0; i < n; i++) ctx.fillRect(x0 + gap * i + (gap - ww) / 2, -h / 2, ww, h);
  }
  function drawVehicleShape(mode, len, wid, color, load) {
    var h = wid / 2, i;
    if (mode === 'plane') {
      var L2 = len * 1.25, span = wid * 2.1;
      ctx.fillStyle = '#F2F2F2'; ctx.strokeStyle = '#17181a'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(L2 / 2, 0);
      ctx.quadraticCurveTo(L2 * 0.32, -wid * 0.28, L2 * 0.12, -wid * 0.28);
      ctx.lineTo(-L2 * 0.04, -span / 2); ctx.lineTo(-L2 * 0.16, -span / 2); ctx.lineTo(-L2 * 0.12, -wid * 0.28);
      ctx.lineTo(-L2 * 0.38, -wid * 0.26); ctx.lineTo(-L2 * 0.5, -wid * 0.62); ctx.lineTo(-L2 * 0.5, -wid * 0.5);
      ctx.lineTo(-L2 * 0.5, wid * 0.5); ctx.lineTo(-L2 * 0.5, wid * 0.62); ctx.lineTo(-L2 * 0.38, wid * 0.26);
      ctx.lineTo(-L2 * 0.12, wid * 0.28); ctx.lineTo(-L2 * 0.16, span / 2); ctx.lineTo(-L2 * 0.04, span / 2);
      ctx.lineTo(L2 * 0.12, wid * 0.28); ctx.quadraticCurveTo(L2 * 0.32, wid * 0.28, L2 / 2, 0);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.globalAlpha = 0.3 + 0.7 * load; ctx.fillStyle = color;
      ctx.fillRect(-L2 * 0.3, -wid * 0.12, L2 * 0.55, wid * 0.24);
      ctx.globalAlpha = 1;
      return;
    }
    if (mode === 'ferry') {
      ctx.fillStyle = '#F2F2F2'; ctx.strokeStyle = '#17181a'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(len / 2, 0); ctx.quadraticCurveTo(len * 0.3, -h, len * 0.05, -h); ctx.lineTo(-len / 2 + 3, -h);
      ctx.quadraticCurveTo(-len / 2, -h, -len / 2, -h + 3); ctx.lineTo(-len / 2, h - 3); ctx.quadraticCurveTo(-len / 2, h, -len / 2 + 3, h);
      ctx.lineTo(len * 0.05, h); ctx.quadraticCurveTo(len * 0.3, h, len / 2, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.globalAlpha = 0.3 + 0.7 * load; ctx.fillStyle = color; roundRect(-len * 0.32, -h * 0.55, len * 0.5, h * 1.1, 2); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = 'rgba(15,20,26,0.78)'; ctx.fillRect(len * 0.0, -h * 0.3, len * 0.12, h * 0.6);
      return;
    }
    if (mode === 'tram' || mode === 'lightrail') {
      var parts = mode === 'tram' ? 2 : 3, gap = 2, cw = (len - gap * (parts - 1)) / parts;
      for (i = 0; i < parts; i++) {
        var x = -len / 2 + i * (cw + gap);
        bodyCar(x, -h * 0.9, cw, h * 1.8, 3, color, load); windows(x + 2, x + cw - 2, h * 0.7, 2);
      }
      ctx.fillStyle = '#17181a'; for (i = 1; i < parts; i++) ctx.fillRect(-len / 2 + i * (cw + gap) - gap, -1, gap, 2);
      return;
    }
    if (mode === 'hsr') {   // v93: a long white train with a pointed nose at both ends
      var hc = 5, hg = 1.2, hw = (len - hg * (hc - 1)) / hc;
      for (i = 0; i < hc; i++) {
        var hx = -len / 2 + i * (hw + hg);
        if (i === 0 || i === hc - 1) {
          var dir = i === 0 ? -1 : 1, bx = i === 0 ? hx + hw : hx;
          ctx.fillStyle = '#F2F2F2'; ctx.strokeStyle = '#17181a'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(bx, -h * 0.85); ctx.quadraticCurveTo(bx + dir * hw * 1.1, -h * 0.75, bx + dir * hw * 1.45, 0);
          ctx.quadraticCurveTo(bx + dir * hw * 1.1, h * 0.75, bx, h * 0.85); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.fillStyle = 'rgba(15,20,26,0.78)'; ctx.fillRect(Math.min(bx, bx + dir * hw * 0.75), -h * 0.32, hw * 0.35, h * 0.64);
          ctx.globalAlpha = 0.3 + 0.7 * load; ctx.fillStyle = color; ctx.fillRect(Math.min(bx, bx + dir * hw * 0.4) , h * 0.45, hw * 0.4, h * 0.25); ctx.globalAlpha = 1;
        } else { bodyCar(hx, -h * 0.85, hw, h * 1.7, 2, color, load); windows(hx + 1.2, hx + hw - 1.2, h * 0.55, 3); }
      }
      return;
    }
    if (mode === 'metro' || mode === 'rail' || mode === 'intercity') {
      var cars = mode === 'metro' ? 3 : mode === 'rail' ? 3 : 4, g2 = 1.5, w2 = (len - g2 * (cars - 1)) / cars;
      for (i = 0; i < cars; i++) {
        var x0 = -len / 2 + i * (w2 + g2), nose = i === cars - 1 && mode === 'intercity';
        if (nose) {
          ctx.fillStyle = '#F2F2F2'; ctx.strokeStyle = '#17181a'; ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(x0, -h * 0.9); ctx.lineTo(x0 + w2 * 0.55, -h * 0.9); ctx.quadraticCurveTo(x0 + w2 * 1.35, -h * 0.7, x0 + w2 * 1.35, 0);
          ctx.quadraticCurveTo(x0 + w2 * 1.35, h * 0.7, x0 + w2 * 0.55, h * 0.9); ctx.lineTo(x0, h * 0.9); ctx.closePath(); ctx.fill(); ctx.stroke();
          ctx.globalAlpha = 0.3 + 0.7 * load; ctx.fillStyle = color; ctx.fillRect(x0 + 1.5, -h * 0.55, w2 * 0.8, h * 1.1); ctx.globalAlpha = 1;
          ctx.fillStyle = 'rgba(15,20,26,0.78)'; ctx.fillRect(x0 + w2 * 0.8, -h * 0.35, w2 * 0.35, h * 0.7);
        } else { bodyCar(x0, -h * 0.9, w2, h * 1.8, 2.5, color, load); windows(x0 + 1.5, x0 + w2 - 1.5, h * 0.6, mode === 'metro' ? 2 : 3); }
      }
      return;
    }
    // bus and coach: a rounded body, side windows and a windscreen
    var big = mode === 'coach';
    bodyCar(-len / 2, -h * 0.95, len, h * 1.9, 4, color, load);
    windows(-len / 2 + 3, len / 2 - len * 0.2, h * 0.75, big ? 5 : 3);
    ctx.fillStyle = 'rgba(15,20,26,0.85)'; ctx.fillRect(len / 2 - len * 0.17, -h * 0.7, len * 0.12, h * 1.4);
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }

  function drawPreview() {
    if (!ui.editing || !ui.hover) return;
    var L = S.lineById(state, ui.editing);
    if (!L || !L.stations.length) return;
    var sMap = S.stationMap(state);
    var target = toGame(ui.hover.x, ui.hover.y);
    var snap = stationAt(ui.hover);
    if (snap) target = snap;
    if (ui.insertMode && L.stations.length >= 2) {
      var ix = insertIndex(L, target), pa = sMap.get(L.stations[ix - 1]), pb = sMap.get(L.stations[ix]), st2 = !!MODES[L.mode].straight;
      strokePath(R.routeSegment(pa, target, null, false, st2), lineWidth(), L.color + '99', [10, 8]);
      strokePath(R.routeSegment(target, pb, null, false, st2), lineWidth(), L.color + '99', [10, 8]);
      var pp = toScreen(target);
      ctx.beginPath(); ctx.arc(pp.x, pp.y, stationRadius(), 0, 6.283);
      ctx.setLineDash([4, 3]); ctx.lineWidth = 3; ctx.strokeStyle = L.color; ctx.stroke(); ctx.setLineDash([]);
      return;
    }
    if (S.isLoop(L)) return;
    var front = pickEnd(L, target);
    if (snap && L.stations.length >= 3 && (snap.id === L.stations[0] || snap.id === L.stations[L.stations.length - 1])) front = snap.id !== L.stations[0];   // closing a loop: draw from the other end
    var from = sMap.get(L.stations[front ? 0 : L.stations.length - 1]);
    var g = gfx.get(L.id), prevDir = null;
    if (g && g.base.length >= 2) {
      prevDir = front ? R.unit(g.base[1], g.base[0]) : R.unit(g.base[g.base.length - 2], g.base[g.base.length - 1]);
    }
    var seg = R.routeSegment(from, target, prevDir, false, !!MODES[L.mode].straight);
    strokePath(seg, lineWidth(), L.color + '99', [10, 8]);
    var p = toScreen(target);
    ctx.beginPath(); ctx.arc(p.x, p.y, stationRadius(), 0, 6.283);
    ctx.setLineDash([4, 3]); ctx.lineWidth = 3; ctx.strokeStyle = L.color; ctx.stroke(); ctx.setLineDash([]);
  }

  /* v187: the walking links as they are now. The day's numbers bring them once a day (stats.walk); after a change they are worked out here at once, so a
     new stop does not look unconnected until the day ends. Riders and money still wait for the end of the day. */
  var walkRev = 0, walkAt = 0, walkC = { st: null, stats: null, rev: -1, list: [] };
  function walksNow() {
    if (walkC.st === state && walkC.stats === state.stats && walkC.rev === walkRev) return walkC.list;
    if (walkC.st === state && performance.now() - walkAt < 250) return walkC.list;   // the new stop is painted first, its links a moment later
    var wl = (state.stats && state.stats.walk) || [];
    if (calc.stale || calc.busy) {
      var f = window.TGGoals ? TGGoals.fx(state) : null, off = (f && f.strike) || {};
      wl = S.walkLinks(state, null, state.lines.filter(function (L) { return L.stations.length >= 2 && !off[L.id]; }));
    }
    walkC = { st: state, stats: state.stats, rev: walkRev, list: wl };
    return wl;
  }
  /* v197: the numbers get the new links too, so goals, requests and badges count a walk between two stops as soon as it is there, not from the next day on */
  function refreshWalks() { if (!state || !state.stats || !state.stats.lines) return; walkAt = 0; walkC.st = null; state.stats.walk = walksNow(); }
  function drawWalks() {   // v67: dotted white links between stops close enough to walk between
    if (V.s < 0.5) return;
    var wl = walksNow();
    if (!wl.length) return;
    var sMap = S.stationMap(state), vis = shownStations();
    ctx.save(); ctx.setLineDash([2, 4]); ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    wl.forEach(function (w) {
      var a = sMap.get(w.a), b = sMap.get(w.b);
      if (!a || !b || !stationVisible(vis, a.id) || !stationVisible(vis, b.id)) return;
      var pa = toScreen(a), pb = toScreen(b);
      if (Math.max(pa.x, pb.x) < -20 || Math.min(pa.x, pb.x) > V.w + 20 || Math.max(pa.y, pb.y) < -20 || Math.min(pa.y, pb.y) > V.h + 20) return;
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
    });
    ctx.restore();
  }

  var linesAt = null;
  function drawStations() {
    var r0 = stationRadius();
    if (!linesAt || linesAt.st !== state || linesAt.gfx !== gfx || performance.now() - linesAt.t > 1000) {   // v177: counted again when a line changes (quickLayout, relayout), not on every frame
      linesAt = { st: state, gfx: gfx, t: performance.now(), m: new Map() };
      state.lines.forEach(function (L) { L.stations.forEach(function (id) { linesAt.m.set(id, (linesAt.m.get(id) || 0) + 1); }); });
    }
    var perStation = linesAt.m;
    var showNames = ui.view.names && V.s >= 0.9, vis = shownStations();
    var editEnds = null, eL = ui.editing ? S.lineById(state, ui.editing) : null;
    if (eL && eL.stations.length && !S.isLoop(eL)) editEnds = { color: eL.color, ids: [eL.stations[0], eL.stations[eL.stations.length - 1]] };
    var far = V.s < FAR_S, fp = far ? [[], [], [], []] : null;   // v152: zoomed far out, all the stations are drawn together (three kinds) and the waiting dots are left out
    state.stations.forEach(function (s) {
      var p = toScreen(s);
      if (p.x < -40 || p.y < -40 || p.x > V.w + 40 || p.y > V.h + 40) return;
      if (!stationVisible(vis, s.id)) return;
      var n = perStation.get(s.id) || 0;
      var r = n > 1 ? r0 * 1.35 : r0;
      if (far && ui.selStation !== s.id && !(editEnds && editEnds.ids.indexOf(s.id) >= 0)) {
        fp[n > 1 ? 0 : n ? 1 : 2].push(p.x, p.y, r);
        var w0 = ui.view.waiting && state.stats && state.stats.waiting[s.id];
        if (w0) { var pp = Math.min(8, Math.ceil(w0 / 30)); for (var q = 0; q < pp; q++) { var aq = -Math.PI / 2 + (q - (pp - 1) / 2) * 0.5; fp[3].push(p.x + Math.cos(aq) * (r + 7), p.y + Math.sin(aq) * (r + 7)); } }
        return;
      }
      if (ui.selStation === s.id) {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 9, 0, 6.283);
        ctx.fillStyle = 'rgba(255,255,255,0.16)'; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      }
      if (editEnds && editEnds.ids.indexOf(s.id) >= 0) {
        ctx.beginPath(); ctx.arc(p.x, p.y, r + 8, 0, 6.283);
        ctx.setLineDash([5, 4]); ctx.lineWidth = 3; ctx.strokeStyle = editEnds.color; ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.283);
      ctx.fillStyle = '#1b1d1f'; ctx.fill();
      ctx.lineWidth = n > 1 ? 4.5 : 3.5;
      ctx.strokeStyle = n ? '#F2F2F2' : '#8a8f95';
      if (!n) ctx.setLineDash([3, 3]);
      ctx.stroke(); ctx.setLineDash([]);
      var w = ui.view.waiting && state.stats && state.stats.waiting[s.id];
      if (w) {
        var pips = Math.min(8, Math.ceil(w / 30));
        for (var i = 0; i < pips; i++) {
          var a = -Math.PI / 2 + (i - (pips - 1) / 2) * 0.5;
          ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * (r + 7), p.y + Math.sin(a) * (r + 7), 2.6, 0, 6.283);
          ctx.fillStyle = '#F28A1E'; ctx.fill();
        }
      }
      if (showNames) {
        drawLabel(cutName(s.name, 28), p.x + r + 7, p.y + 1, LB_STOP);
      }
    });
    if (far) [[0, 4.5, '#F2F2F2'], [1, 3.5, '#F2F2F2'], [2, 3.5, '#8a8f95']].forEach(function (k) {
      var a = fp[k[0]]; if (!a.length) return;
      ctx.beginPath();
      for (var i = 0; i < a.length; i += 3) { ctx.moveTo(a[i] + a[i + 2], a[i + 1]); ctx.arc(a[i], a[i + 1], a[i + 2], 0, 6.283); }
      ctx.fillStyle = '#1b1d1f'; ctx.fill(); ctx.lineWidth = k[1]; ctx.strokeStyle = k[2]; ctx.stroke();
    });
    if (far && fp[3].length) {   // the waiting dots, all in one go
      ctx.beginPath();
      for (var j = 0; j < fp[3].length; j += 2) { ctx.moveTo(fp[3][j] + 2.6, fp[3][j + 1]); ctx.arc(fp[3][j], fp[3][j + 1], 2.6, 0, 6.283); }
      ctx.fillStyle = '#F28A1E'; ctx.fill();
    }
  }

  /* v165: phones have a lot of pixels (a Pixel 8 Pro about 4 million, 120 times a second), and all of them were painted on every frame.
     - Standing still, a touch screen is painted at most 30 times a second.
     - On a touch screen the map is painted at up to 2x sharpness, and at 1.5x while it moves.
     - If moving is still slow (under about 48 frames a second), on any device, it goes down a step while moving: 1.5x, then 1x. Full sharpness is back 0.2 s after it stops.
     - During a pinch the lines are laid out again only after a big change in zoom instead of on every step, and the glow is stretched until the pinch ends. */
  var TOUCH = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  var pace = { key: '', moved: -1e9, zoomed: -1e9, s: 0, level: TOUCH ? 1 : 0, sum: 0, n: 0, last: 0, was: false, cost: TOUCH ? 40 : 17, slow: 0, panel: -1e9 };
  function sharpness(moving) {
    var d = window.devicePixelRatio || 1;
    if (ui.view.smooth) d = Math.min(d, 1);   // v155: "Smooth" draws the map at normal resolution on sharp (Retina) screens: a quarter of the pixels to fill
    if (TOUCH) d = Math.min(d, 2);
    return moving && pace.level ? Math.min(d, pace.level === 1 ? 1.5 : 1) : d;
  }
  function paceFrame(now, gap) {   // true = paint this frame
    var c = map.getCenter(), z = map.getZoom(), key = c.lat + '|' + c.lng + '|' + z, moved = key !== pace.key;
    if (z !== pace.s) { if (pace.s) pace.zoomed = now; pace.s = z; }
    if (moved) { pace.key = key; pace.moved = now; }
    var moving = now - pace.moved < (slide ? 600 : 200);   // v173: between two swipes the sliding picture stays, so the next swipe doesn't start with heavy work
    if (moving && pace.was && moved) {
      if (gap < 400) { pace.sum += gap; pace.n++; }   // longer gaps are something else (a day ending, a save)
      if (pace.n >= 12) { if (pace.sum / pace.n > 21 && pace.level < 2 && sharpness(true) > 1) pace.level++; pace.sum = pace.n = 0; }
    }
    var began = moving && !pace.was;
    pace.was = moving;
    if (!moving) {
      if (slide) { resizeCanvas(false); return true; }
      pace.slow = 0;
    } else {
      pace.slow = Math.max(pace.slow, began || gap > 400 ? 0 : gap);
      if (slideAlong(now)) return false;
      if (slide && !moved && now - pace.moved > 200 && now - slide.t < 350) return false;
      if (pace.slow) { pace.cost += (pace.slow - pace.cost) * 0.3; pace.slow = 0; }
      if (pace.cost > SLIDE_MS) { startSlide(now); return true; }
      if (slide) { resizeCanvas(true); return true; }
    }
    if (sharpness(moving) !== dpr) { resizeCanvas(moving); return true; }
    if (!moving && pace.last && now - pace.panel < 400 && now - pace.last < 2000) { drawDt = Math.min(drawDt, 0.1); return false; }   // v175: a panel is being tapped or scrolled: the map behind it waits
    return moving || !TOUCH || now - pace.last > 31;
  }
  /* v173: scrolling and zooming on a big network. Moving the background map is cheap; painting the whole network again on every frame is not.
     So where a painted frame takes long (pace.cost, measured while the map moves), the network is painted on a canvas somewhat larger than the
     screen, with most of the spare room on the side the map is moving to, and that canvas slides (or stretches) along with the map. It is painted
     again when its edge would come into view, when the zoom has changed a lot, or after a few frames' worth of time so the vehicles keep going. */
  var SLIDE_MS = 19, SLIDE_ROOM = 0.45, slide = null, trail = { x: 0, y: 0, s: 0, t: 0, vx: 0, vy: 0 };
  function slideAlong(now) {   // true = the picture there is was moved to its new place, nothing to paint
    updateView();
    var dt = now - trail.t;
    if (dt > 0) {   // how fast the map moves, in screen pixels per ms
      var ok = dt < 300 && trail.s === V.s, f = Math.min(1, dt / 50);
      trail.vx = ok ? trail.vx + ((V.cx - trail.x) * V.s / dt - trail.vx) * f : 0; trail.vy = ok ? trail.vy + ((V.cy - trail.y) * V.s / dt - trail.vy) * f : 0;
      trail.x = V.cx; trail.y = V.cy; trail.s = V.s; trail.t = now;
    }
    if (!slide || !state || !pace.last || slide.st !== state || now - slide.t > Math.max(100, Math.min(350, pace.cost * 5))) return false;
    var k = V.s / slide.s, x = (slide.cx - V.cx) * V.s + (V.w - slide.w * k) / 2, y = (slide.cy - V.cy) * V.s + (V.h - slide.h * k) / 2;
    if (k > 1.6 || k < 0.6 || x > 0 || y > 0 || x + slide.w * k < V.w || y + slide.h * k < V.h) return false;
    if (Math.abs(k - 1) < 0.001) { k = 1; x = Math.round(x * dpr) / dpr; y = Math.round(y * dpr) / dpr; }
    canvas.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + k + ')';
    return true;
  }
  function startSlide(now) {   // the next picture: its size and place
    var w = V.w + 2 * Math.ceil(V.w * SLIDE_ROOM / 2), h = V.h + 2 * Math.ceil(V.h * SLIDE_ROOM / 2), mx = (w - V.w) * 0.42, my = (h - V.h) * 0.42;
    var lx = Math.max(-mx, Math.min(mx, trail.vx * 250)), ly = Math.max(-my, Math.min(my, trail.vy * 250));
    dpr = sharpness(true);
    lx = Math.round(lx * dpr) / dpr; ly = Math.round(ly * dpr) / dpr;
    var cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; canvas.style.width = w + 'px'; canvas.style.height = h + 'px'; }
    slide = { st: state, w: w, h: h, cx: V.cx + lx / V.s, cy: V.cy + ly / V.s, s: V.s, x: (V.w - w) / 2 + lx, y: (V.h - h) / 2 + ly, t: now };
    canvas.style.transform = 'translate(' + slide.x + 'px,' + slide.y + 'px)';
  }
  function draw(dt) {
    updateView();
    if (!slide) return paint(dt);
    var real = V, hov = ui.hover;   // everything is drawn as if the screen were as large as the canvas; taps and the rest see the real screen
    V = { cx: slide.cx, cy: slide.cy, s: V.s, w: slide.w, h: slide.h };
    if (hov) ui.hover = { x: hov.x - slide.x, y: hov.y - slide.y };
    try { paint(dt); } finally { V = real; ui.hover = hov; }
  }
  function paint(dt) {
    if (V.s !== ui.lastS) {
      var tn = performance.now();
      var zr = V.s / (ui.lastS || V.s);   // v167: during a pinch only when the zoom has changed a lot since; then once more when it ends
      if (!ui.lastS || tn - pace.zoomed > 140 || zr > 1.8 || zr < 0.55) { ui.lastS = V.s; relayout(); }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, V.w, V.h);
    if (!state) return;
    // v111: each layer on its own, so one that fails (a marker, say) can't stop the lines and stations from being drawn
    layer('grid', function () { if (noTiles()) drawGrid(); });
    // v113: everything else once for each copy of the world on screen, so lines and stops show on both sides of 180°
    labelT = 0;
    var offs = copyOffsets(), hoverCopy = ui.hover ? copyAt(toGame(ui.hover.x, ui.hover.y).x) : 0;
    ui.mainOX = copyAt(V.cx);
    offs.forEach(function (ox, i) {
      OX = ox;
      layer('blocks', drawBlocks);
      layer('markers', drawMarkers);
      layer('catchments', drawCatchments);
      layer('lines', drawLines);
      layer('vehicles', function () { drawVehicles(i === 0 ? dt : 0); });   // vehicles move once a frame, not once per copy
      if (ox === hoverCopy) layer('preview', drawPreview);
      layer('landmarks', drawLandmarks);
      layer('walks', drawWalks);
      layer('stations', drawStations);
      layer('tour', function () { if (state.goals) state.goals.active.forEach(function (g) { if (g.key === 'tour') drawTour(g, true); }); });   // v192: concert names above the stops, the legs under the lines
      layer('trip', drawTrip);
    });
    OX = 0;
  }
  var layerErr = {};
  function layer(name, f) {
    try { f(); }
    catch (e) {
      if (!layerErr[name]) { layerErr[name] = 1; console.error('Transit Game: the ' + name + ' layer failed to draw', e); }
      ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
  }

  function resizeCanvas(moving) {
    dpr = sharpness(moving === true);
    slide = null; canvas.style.transform = '';
    var sz = map.getSize();
    canvas.width = Math.round(sz.x * dpr); canvas.height = Math.round(sz.y * dpr);
    canvas.style.width = sz.x + 'px'; canvas.style.height = sz.y + 'px';
  }

  /* ---------- hit testing ---------- */
  function stationAt(cp) {
    if (!state) return null;
    var best = null, bd = 26, vis = shownStations();
    state.stations.forEach(function (s) {
      if (!stationVisible(vis, s.id)) return;
      var p = toScreen(s), d = Math.hypot(p.x - cp.x, p.y - cp.y);
      if (d < bd) { bd = d; best = s; }
    });
    return best;
  }
  function segmentHit(lineId, g) {
    var gf = gfx.get(lineId); if (!gf) return -1;
    var best = -1, bd = 14 / V.s;
    gf.segs.forEach(function (seg, i) { var d = R.distToPath(seg, g); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  function lineHit(g) {
    var best = null, bd = 12 / V.s;
    state.lines.forEach(function (L) {
      var gf = gfx.get(L.id); if (!gf || gf.path.length < 2 || !lineShown(L)) return;
      var d = R.distToPath(gf.path, g); if (d < bd) { bd = d; best = L.id; }
    });
    return best;
  }

  /* ---------- v144: move a station ----------
     Station panel > Move, then tap the new spot. Free, up to MOVE_MAX_M away; the station keeps its name, lines and vehicles, and it has to
     stay clear of other stops and keep each line's minimum stop spacing (as when a stop moves onto the real one). Undo puts it back. */
  var MOVE_MAX_M = 1000;
  function moveTap(g, hit) {
    var s = S.stationMap(state).get(ui.movingStation);
    if (!s) { ui.movingStation = null; renderBanner(); return; }
    if (hit && hit.id !== s.id) { toast('Tap an empty spot, not another stop', 2500); return; }
    var d = Math.hypot(S.wrapDx(g.x - s.x, state.wsz || Infinity), g.y - s.y) * S.mScale(state, s.y);
    if (hit || d < 5) { toast('Tap where the station should go', 2500); return; }
    if (d > MOVE_MAX_M) { toast('Too far: a station can move up to ' + MOVE_MAX_M / 1000 + ' km. For further, build a new one.', 3500); return; }
    var p = { x: s.x + S.wrapDx(g.x - s.x, state.wsz || Infinity), y: g.y };
    if (!canMoveTo(state, s, p)) { toast('Too close to another stop, or to the next stop on one of its lines', 3500); return; }
    s.x = p.x; s.y = p.y;
    ui.movingStation = null; ui.selStation = s.id; ui.sheet = 'station';
    toast('Moved ' + s.name + ' ' + Math.round(d) + ' m', 2600);
    renderBanner(); afterChange();
  }

  /* ---------- input ---------- */
  function onTap(cp) {
    if (!state || state.over) return;
    updateView();
    var g = toGame(cp.x, cp.y), ox = copyAt(g.x);
    OX = ox; g = toGame(cp.x, cp.y); var hit = stationAt(cp); OX = 0;   // v113: a tap on another copy of the world is a tap on the real map
    if (ui.editing) return editTap(g, hit);
    if (ui.movingStation) return moveTap(g, hit);
    if (ui.branchPick) {   // v85: choosing where a branch leaves the line
      var BL = S.lineById(state, ui.branchPick);
      if (!BL) { ui.branchPick = null; renderBanner(); return; }
      if (!hit || BL.stations.indexOf(hit.id) < 0) { toast('Tap a stop on ' + lineRaw(BL), 2500); return; }
      var bi = BL.stations.indexOf(hit.id);
      if (bi === 0 || bi === BL.stations.length - 1) { toast('That is an end of the line: just extend the line from there', 3500); return; }
      ui.branchAt = hit.id; ui.sheet = 'branch'; renderSheet(); return;
    }
    if (ui.tool === 'station') {
      if (hit) return selectStation(hit.id);
      var r = S.addStation(state, g.x, g.y);
      if (!r.ok) toast(r.msg); else { toast('Station built, ' + fmt(BAL.stationCost)); queueName(r.id); queueReal(r.id, 'any'); afterChange(); }
      return;
    }
    if (hit) return selectStation(hit.id);
    if (ui.selLine) {
      var idx = segmentHit(ui.selLine, g);
      if (idx >= 0 && MODES[S.lineById(state, ui.selLine).mode].straight) { toast('Flights always go straight'); return; }
      if (idx >= 0) { sharedFlip(ui.selLine, idx); toast('Bend flipped'); afterChange(); return; }
    }
    var lid = lineHit(g);
    if (lid) return selectLine(lid);
    ui.selLine = null; ui.selStation = null; ui.sheet = 'none'; renderSheet();
  }

  /* Which end of the line a new stop joins: the end nearest to where you tapped. */
  function pickEnd(L, g) {
    if (L.stations.length < 2 || L.branchOf) return false;   // v85: a branch grows from its own end, the far side of where it leaves the main line
    var sMap = S.stationMap(state), a = sMap.get(L.stations[0]), b = sMap.get(L.stations[L.stations.length - 1]);
    return Math.hypot(a.x - g.x, a.y - g.y) < Math.hypot(b.x - g.x, b.y - g.y);
  }

  /* Insert mode: which section of the line a new stop splits, the one whose drawn path is nearest to the tap. */
  function insertIndex(L, g) {
    var gf = gfx.get(L.id), best = L.stations.length - 1, bd = Infinity;
    if (!gf || !gf.segs) return best;
    gf.segs.forEach(function (seg, i) { var d = R.distToPath(seg, g); if (d < bd) { bd = d; best = i + 1; } });
    return best;
  }

  function editTap(g, hit) {
    var L = S.lineById(state, ui.editing);
    if (!L) return;
    flushTrack();
    var created = false, before = state.balance, sid;
    if (hit) sid = hit.id;
    else {
      var r = S.addStation(state, g.x, g.y);
      if (!r.ok) return toast(r.msg);
      sid = r.id; created = true;
    }
    var res = ui.insertMode ? S.insertStopInLine(state, L.id, sid, insertIndex(L, hit ? hit : g)) : S.addStopToLine(state, L.id, sid, pickEnd(L, hit ? hit : g));
    if (!res.ok) {
      if (created) {
        state.stations.pop(); state.balance = before;
        var m = /^Need (.+) for this stop$/.exec(res.msg || '');
        if (m) {
          var sm = S.stationMap(state), tmp = { id: -1, x: g.x, y: g.y };
          var c = (ui.insertMode ? MODES[L.mode].platform : S.stopCost(state, L, tmp, sm, pickEnd(L, g)).cost) + BAL.stationCost;
          return toast('Need ' + fmt(c) + ' (stop plus new station), you have ' + fmt(before));
        }
      }
      return toast(res.msg);
    }
    ui.hint = false;
    if (TOUCH) ui.hover = null;   // v170: no finger hovers: the dashed preview line stayed behind on the screen after every tap
    if (created) { queueName(sid); queueReal(sid, L.mode); }
    toast(res.loop ? 'Loop closed, ' + fmt(res.cost) : 'Stop added, ' + fmt(res.cost + (created ? BAL.stationCost : 0)) + (res.note ? '. ' + res.note : ''));
    if (res.recolored) { var Lc = S.lineById(state, L.id); setTimeout(function () { toast('Another line at this stop had nearly the same colour, so this line is now ' + (COLOR_NAMES[Lc.color] ? COLOR_NAMES[Lc.color].toLowerCase() : 'a new colour') + '. Change it with Colour.', 4200); }, 1600); }
    afterChange();
  }

  function setTool(t) {
    ui.tool = ui.tool === t ? 'move' : t;
    if (ui.editing) finishEditing();
    renderDock();
    if (ui.tool === 'station') toast('Tap the map to build stations');
  }

  function selectStation(id) {
    ui.renamingStation = false; ui.selStation = id; ui.selLine = null; ui.sheet = 'station'; renderSheet(); renderDock();
  }
  function selectLine(id) {
    ui.renaming = false; ui.pickingColor = false; ui.pickingTier = false; ui.selLine = id; ui.selStation = null; ui.sheet = 'line'; renderSheet();
  }

  function setLineColor(c) {
    var L = state && S.lineById(state, ui.selLine);
    if (!L || !/^#[0-9a-fA-F]{6}$/.test(c)) return;
    L.color = c.toUpperCase(); L.autoColor = false; ui.pickingColor = false;   // your own choice is never changed automatically
    var root = L.branchOf ? S.lineById(state, L.branchOf) : L;   // v85: a line and its branches share one colour
    state.lines.forEach(function (o) { if (o === root || (root && o.branchOf === root.id)) { o.color = L.color; o.autoColor = false; } });
    relayout();
    renderSheet(); renderBanner(); updateHud(); scheduleSave();
  }

  function startEditing(lineId) {
    ui.editing = lineId; ui.insertMode = false; ui.selLine = lineId; ui.selStation = null; ui.sheet = 'none'; ui.tool = 'move';
    renderSheet(); renderBanner(); renderDock();
  }
  function finishEditing() {
    var L = S.lineById(state, ui.editing);
    ui.editing = null; ui.insertMode = false; ui.hover = null;
    if (L && L.stations.length < 2) {
      while (L.stations.length) S.undoLastStop(state, L.id);
      S.deleteLine(state, L.id);
      ui.selLine = null; ui.sheet = 'none';
      toast('Line needs at least two stops, so it was cancelled');
      afterChange();
    } else if (L) {
      ui.sheet = 'line'; ui.selLine = L.id;
      afterChange();
    }
    renderBanner(); renderDock();
  }


  /* ---------- station names from OpenStreetMap (Nominatim reverse geocoding, one request per second) ---------- */
  var nameQueue = [], nameBusy = false;
  /* ---------- v73: real stops ---------- */
  var realQ = [], realBusy = false;
  function queueReal(id, mode, manual) {
    if (!manual && !ui.view.snap && manual !== 'code') return;
    var job = { id: id, mode: mode, manual: manual === true, codeOnly: manual === 'code' };
    if (job.codeOnly) realQ.unshift(job); else realQ.push(job);   // v86: an airport code is a tiny lookup, so it goes first
    pumpReal();
  }
  function modeOfStation(id) {
    var best = null;
    state.lines.forEach(function (L) { if (L.stations.indexOf(id) >= 0 && (!best || S.MODE_ORDER.indexOf(L.mode) > S.MODE_ORDER.indexOf(best))) best = L.mode; });
    return best || 'any';
  }
  function pumpReal() {
    if (realBusy || !realQ.length || !state) return;
    var job = realQ.shift(), st = state, s = S.stationMap(st).get(job.id);
    if (!s || (s.custom && !job.manual && !job.codeOnly)) return pumpReal();
    var ll = map.unproject(L.point(centerPx.x + s.x, centerPx.y + s.y), Z), t = TGOsm.STOP_TAGS[job.mode] || TGOsm.STOP_TAGS.any;
    var dLat = t.r / 111320, dLng = t.r / (111320 * Math.cos(ll.lat * Math.PI / 180));
    realBusy = true;
    if (job.manual) toast('Looking for a real stop near ' + s.name + '…', 2500);
    fetchOverpass(TGOsm.stopQuery(job.mode, ll.lat, ll.lng), 30000, null, { s: ll.lat - dLat, n: ll.lat + dLat, w: ll.lng - dLng, e: ll.lng + dLng })
      .then(function (json) { if (st === state) applyReal(st, s, job, TGOsm.pickStop(job.mode, json && json.elements, ll.lat, ll.lng)); })
      .catch(function (e) {
        if (job.manual) toast('Could not look up real stops right now (' + ((e && e.message) || 'no answer') + '). Try again in a bit.', 4500);
        if (job.codeOnly) setTimeout(function () { delete autoAsked[job.id + 'plane']; updateAutoNames(); }, 60000);   // v86: servers busy: ask again in a minute
      })
      .then(function () { setTimeout(function () { realBusy = false; pumpReal(); }, 700); });
  }
  /* A stop may move onto the real one only if it stays clear of other stops and keeps the minimum spacing on its lines. */
  function canMoveTo(st, s, p) {
    var sMap = S.stationMap(st), ms = S.mScale(st, p.y), ok = true;
    st.stations.forEach(function (o) { if (o !== s && Math.hypot(o.x - p.x, o.y - p.y) * ms < 30) ok = false; });
    st.lines.forEach(function (L) {
      var i = L.stations.indexOf(s.id); if (i < 0) return;
      var need = MODES[L.mode].minSpacingM || 0;
      [i - 1, i + 1, L.stations.lastIndexOf(s.id) - 1, L.stations.lastIndexOf(s.id) + 1].forEach(function (j) {
        var nb = sMap.get(L.stations[j]); if (!nb || nb === s) return;
        if (Math.hypot(nb.x - p.x, nb.y - p.y) * ms < need * 0.95) ok = false;
      });
    });
    return ok;
  }
  var NAME_MAX = 60;   // v197: was 28, so "Uluslararası İstanbul Otogarı" was kept as "Uluslararası İstanbul Otoga…"; the map still shows 28
  function cutName(n, max) { n = String(n || ''); return n.length > max ? n.slice(0, max - 1) + '…' : n; }
  /* v197: names cut short before are looked up once more, one at a time, while nothing else is loading: something at the stop whose name begins the same. Names you
     typed are left alone. s.nf = not found, not asked again. */
  var fullBusy = false, fullTried = {}, fullN = 0;
  function pumpFullNames() {
    if (!state || fullBusy || realBusy || lmBusy || ferBusy || nBusy() || bulk.on || ui.editing || coolUntil > Date.now() || state.source !== 'osm') return;
    var st = state, s = st.stations.find(function (q) { return /…$/.test(q.name) && !q.custom && !q.nf && !fullTried[q.id]; });
    if (!s) { if (fullN) { say('Found the full names of ' + fullN + (fullN === 1 ? ' stop' : ' stops') + ' that were cut short.', 5000); fullN = 0; } return; }
    fullTried[s.id] = 1;
    if (!s.real) { s.named = false; s.nf = 1; queueName(s.id); return; }   // a street name: made again by the usual lookup
    var was = s.name, pre = was.slice(0, -1).trim(), ll = map.unproject(L.point(centerPx.x + s.x, centerPx.y + s.y), Z), r = s.icao ? 0.04 : 0.005, k = r / Math.cos(ll.lat * Math.PI / 180);
    var box = { s: ll.lat - r, n: ll.lat + r, w: ll.lng - k, e: ll.lng + k }, bx = '(' + [box.s, box.w, box.n, box.e].map(function (v) { return v.toFixed(5); }).join(',') + ')', rx = pre.slice(0, 24).trim().replace(/[^\p{L}\p{N} ,-]/gu, '.'), air = s.icao ? '["aeroway"="aerodrome"]' : '';
    fullBusy = true;
    fetchOverpass('[out:json][timeout:20];(' + ['name', 'name:en'].map(function (t) { return 'nwr["' + t + '"~"^' + rx + '"]' + air + bx + ';'; }).join('') + ');out center tags 40;', 25000, null, box).then(function (json) {
      if (st !== state || s.name !== was || !json || !json.elements) return;
      var best = null, bv = Infinity;
      json.elements.forEach(function (e) {
        var t = e.tags || {}, n = [t['name:en'], t.name].filter(function (v) { return v && v.indexOf(pre) === 0; })[0]; if (!n) return;
        var la = e.lat !== undefined ? e.lat : e.center && e.center.lat, lo = e.lon !== undefined ? e.lon : e.center && e.center.lon;
        var v = Math.hypot(la - ll.lat, lo - ll.lng) + (air || t.public_transport || t.railway || /bus_stop/.test(t.highway) || /bus_station|ferry_terminal/.test(t.amenity) ? 0 : 1);   // a real stop before a street or a shop
        if (v < bv) { bv = v; best = n; }
      });
      if (!best) { s.nf = 1; return; }
      s.name = cutName(best, NAME_MAX); fullN++; if (best.length > NAME_MAX) s.nf = 1;
      scheduleSave(); if (ui.sheet === 'station' && ui.selStation === s.id && !ui.renamingStation) renderSheet();
    }).catch(function () { /* asked again the next time the game is opened */ }).then(function () { fullBusy = false; });
  }
  setInterval(pumpFullNames, 1500);
  function applyReal(st, s, job, r, silent) {
    if (job.codeOnly) {   // v84: only the airport code was wanted, for an automatic line name
      s.icao = (r && r.icao) || ''; if (r && r.iata) s.iata = r.iata; scheduleSave(); updateAutoNames(); return { named: false, moved: false };
    }
    if (r && r.icao) s.icao = r.icao;
    if (r && r.iata) s.iata = r.iata;
    if (!r) {
      if (job.manual) toast('No real stop found near ' + s.name, 3500);
      else if (job.mode === 'ferry' && !silent) checkWater(st, s);
      return { named: false, moved: false };
    }
    var name = cutName(r.name, NAME_MAX), p = projFn(r.lat, r.lng), moved = false;
    if (r.d > 8 && canMoveTo(st, s, p)) { s.x = p.x; s.y = p.y; moved = true; }
    if (!s.custom || job.manual) { s.name = name; s.named = true; s.real = true; s.custom = false; }
    if (silent) return { named: true, moved: moved };
    if (moved) afterChange(); else { scheduleSave(); if (ui.sheet === 'station') renderSheet(); }
    toast('Real stop: ' + name + (moved ? ' (moved ' + Math.round(r.d) + ' m)' : ''), 2600);
    return { named: true, moved: moved };
  }
  /* v74: a ferry stop with no ferry terminal nearby: warn if there is no water within 600 m either (map data can be patchy, so it only warns). */
  function checkWater(st, s) {
    var ll = map.unproject(L.point(centerPx.x + s.x, centerPx.y + s.y), Z), d = 0.006;
    fetchOverpass(TGOsm.waterQuery(ll.lat, ll.lng, 600), 25000, null, { s: ll.lat - d, n: ll.lat + d, w: ll.lng - d * 1.8, e: ll.lng + d * 1.8 }).then(function (json) {
      if (st === state && json && json.elements && !json.elements.length) toast('⚠ ' + s.name + ' does not look like it is near water. A ferry stop should be on the shore.', 6000);
    }).catch(function () { /* no answer: say nothing */ });
  }

  /* v74: real stops for every stop at once, one map request per area instead of one per stop. */
  var realAll = null;
  function startRealAll() {
    var sMap = S.stationMap(state), groups = {}, planes = [], n = 0;
    state.stations.forEach(function (st0) {
      if (st0.custom) return;
      var mode = modeOfStation(st0.id);
      if (mode === 'any' && !state.lines.some(function (L) { return L.stations.indexOf(st0.id) >= 0; })) return;
      if (mode === 'plane') { planes.push(st0.id); return; }
      var ll = map.unproject(L.point(centerPx.x + st0.x, centerPx.y + st0.y), Z), k = TGOsm.chunkAt(ll.lat, ll.lng);
      (groups[k] || (groups[k] = [])).push({ id: st0.id, mode: mode, lat: ll.lat, lng: ll.lng }); n++;
    });
    realAll = { list: Object.keys(groups).map(function (k) { return groups[k]; }), done: 0, total: Object.keys(groups).length, named: 0, moved: 0, busy: false };
    planes.forEach(function (id) { queueReal(id, 'plane', false); });
    toast('Looking up real stops for ' + (n + planes.length) + ' stops in ' + realAll.total + ' areas…', 4000);
    pumpRealAll();
  }
  function pumpRealAll() {
    if (!realAll || realAll.busy || !state) return;
    if (!realAll.list.length) {
      var ra = realAll; realAll = null;
      afterChange();
      toast('Real stops: ' + ra.named + ' stops got their real name, ' + ra.moved + ' moved onto the real spot.', 6000);
      return;
    }
    var grp = realAll.list.shift(), st = state, modes = [], r0 = 0;
    grp.forEach(function (g) { if (modes.indexOf(g.mode) < 0) modes.push(g.mode); r0 = Math.max(r0, (TGOsm.STOP_TAGS[g.mode] || TGOsm.STOP_TAGS.any).r); });
    var la = grp.map(function (g) { return g.lat; }), lo = grp.map(function (g) { return g.lng; }), lat0 = la[0];
    var dLat = r0 / 111320, dLng = r0 / (111320 * Math.cos(lat0 * Math.PI / 180));
    var box = { s: Math.min.apply(null, la) - dLat, n: Math.max.apply(null, la) + dLat, w: Math.min.apply(null, lo) - dLng, e: Math.max.apply(null, lo) + dLng };
    realAll.busy = true;
    fetchOverpass(TGOsm.stopsBoxQuery(modes, box), 70000, null, box).then(function (json) {
      if (st !== state || !realAll) return;
      var els = (json && json.elements) || [], sMap = S.stationMap(st);
      grp.forEach(function (g) {
        var s0 = sMap.get(g.id); if (!s0 || s0.custom) return;
        var rad = (TGOsm.STOP_TAGS[g.mode] || TGOsm.STOP_TAGS.any).r, cosl = Math.cos(g.lat * Math.PI / 180);
        var near = els.filter(function (e) {
          var a = e.lat !== undefined ? e.lat : e.center && e.center.lat, b = e.lon !== undefined ? e.lon : e.center && e.center.lon;
          return a !== undefined && Math.hypot((a - g.lat) * 111320, (b - g.lng) * 111320 * cosl) <= rad;
        });
        var res = applyReal(st, s0, { mode: g.mode, manual: false }, TGOsm.pickStop(g.mode, near, g.lat, g.lng), true);
        if (res.named) realAll.named++; if (res.moved) realAll.moved++;
      });
      relayout(); scheduleSave();
    }).catch(function () { /* this area failed: skip it */ }).then(function () {
      if (!realAll) return;
      realAll.done++; realAll.busy = false;
      if (ui.sheet === 'save') renderSheet();
      setTimeout(pumpRealAll, 600);
    });
  }

  /* ---------- v73: landmarks, loaded in the background for every area that has homes and jobs ---------- */
  var lmBusy = false, lmFail = {};
  function lmInfo() {
    var keys = Object.keys(state.chunks || {}), done = state.lmDone || {};
    return { total: keys.length, done: keys.filter(function (k) { return done[k]; }).length, found: (state.landmarks || []).length };
  }
  function pumpLandmarks() {
    if (!state || lmBusy || nBusy() || bulk.on || coolUntil > Date.now() || state.source !== 'osm') return;
    if (!state.landmarks) state.landmarks = [];
    if (!state.lmDone) state.lmDone = {};
    var now = Date.now(), keys = Object.keys(state.chunks).filter(function (k) { return !state.lmDone[k] && !(lmFail[k] > now - 300000); });
    if (!keys.length) return;
    var sMap = S.stationMap(state), pts = [];
    state.lines.forEach(function (L) { if (L.stations.length >= 2) L.stations.forEach(function (id) { var q = sMap.get(id); if (q) pts.push(q); }); });
    function score(k) {
      var b = chunkPxBounds(k), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, d = Infinity;
      for (var i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 400))) d = Math.min(d, Math.hypot(pts[i].x - cx, pts[i].y - cy));
      return d;
    }
    var key = keys.reduce(function (a, k) { return score(k) < score(a) ? k : a; });
    var st = state, box = TGOsm.chunkBox(key);
    lmBusy = true;
    fetchOverpass(TGOsm.landmarkQuery(box, 50), 70000, null, box).then(function (json) {
      if (st !== state) return;
      var have = {}; st.landmarks.forEach(function (l) { have[l.id] = 1; });
      TGOsm.parseLandmarks(json && json.elements).forEach(function (l) {
        if (have[l.id]) return;
        var p = projFn(l.lat, l.lng), def = TGOsm.LANDMARK[l.kind];
        st.landmarks.push({ id: l.id, name: l.name, kind: l.kind, x: p.x, y: p.y });
        if (def.w > 0) st.blocks.push({ x: p.x, y: p.y, pop: 0, jobs: Math.round(def.w * (st.jobScale || TGOsm.CFG.defaultScale)), cap: 0, jcap: 0, lm: l.id });   // visitors: an extra job-like draw that does not grow
      });
      st.lmDone[key] = 1;
      scheduleSave();
      if (ui.sheet === 'save') renderSheet();
    }).catch(function () { lmFail[key] = Date.now(); }).then(function () { lmBusy = false; });
  }
  setInterval(pumpLandmarks, 2500);
  /* v107: real ferry routes around your network, for ferry requests. One query per 2° square that has stops on working lines,
     refreshed every 120 game days; kept in state.ferries (ends in game coordinates) and state.ferDone. */
  var ferBusy = false, ferFail = {};
  function pumpFerries() {
    if (!state || ferBusy || lmBusy || nBusy() || bulk.on || coolUntil > Date.now() || state.source !== 'osm') return;
    if (!state.ferries) state.ferries = [];
    if (!state.ferDone) state.ferDone = {};
    var cells = {}, sMap = S.stationMap(state), now = Date.now();
    state.lines.forEach(function (ln) {
      if (ln.stations.length < 2) return;
      ln.stations.forEach(function (id) {
        var q = sMap.get(id); if (!q) return;
        var ll = map.unproject(L.point(centerPx.x + q.x, centerPx.y + q.y), Z), k = Math.floor(ll.lat / 2) + ':' + Math.floor(ll.lng / 2);
        cells[k] = 1;
      });
    });
    var key = Object.keys(cells).filter(function (k) { var d = state.ferDone[k]; return (d === undefined || state.day - d >= 120) && !(ferFail[k] > now - 600000); })[0];
    if (!key) return;
    var p = key.split(':'), la = +p[0] * 2, lo = +p[1] * 2, box = { s: la - 0.3, n: la + 2.3, w: lo - 0.3, e: lo + 2.3 }, st = state;
    ferBusy = true;
    fetchOverpass(TGOsm.ferryQuery(box, 60), 80000, null, box).then(function (json) {
      if (st !== state) return;
      var have = {}; st.ferries.forEach(function (f) { have[f.id] = 1; });
      TGOsm.parseFerries(json && json.elements).forEach(function (f) {
        if (have[f.id]) return;
        var a = projFn(f.a.lat, f.a.lng), b = projFn(f.b.lat, f.b.lng);
        st.ferries.push({ id: f.id, name: f.name, aName: f.aName, bName: f.bName, a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y }, km: f.km });
      });
      st.ferDone[key] = st.day;
      scheduleSave();
    }).catch(function () { ferFail[key] = Date.now(); }).then(function () { ferBusy = false; });
  }
  setInterval(pumpFerries, 4000);
  function landmarksNear(s, maxM) {
    var ms = S.mScale(state, s.y);
    return (state.landmarks || []).map(function (l) { return { l: l, d: Math.hypot(l.x - s.x, l.y - s.y) * ms }; })
      .filter(function (o) { return o.d <= maxM; }).sort(function (a, b) { return a.d - b.d; });
  }
  var emojiCache = {};
  function emojiSprite(icon, size) {
    var k = icon + size + '@' + dpr; if (emojiCache[k]) return emojiCache[k];
    var c = document.createElement('canvas'), w = Math.ceil(size * 1.6);
    c.width = c.height = Math.ceil(w * dpr);
    var g = c.getContext('2d'); g.scale(dpr, dpr); g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = size + 'px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif'; g.fillText(icon, w / 2, w / 2);
    return (emojiCache[k] = c);
  }
  var lmNear = null;
  function drawLandmarks() {
    if (!ui.view.landmarks || !state.landmarks || !state.landmarks.length || V.s < 0.45) return;
    var big = V.s >= 0.9;
    ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var lx0 = V.cx - OX - (V.w / 2 + 40) / V.s, lx1 = V.cx - OX + (V.w / 2 + 40) / V.s, ly0 = V.cy - (V.h / 2 + 30) / V.s, ly1 = V.cy + (V.h / 2 + 30) / V.s;
    var K = lmNear, all = state.landmarks;   // v177: only those within about a screen of the view are looked at each frame, not all 46,000
    if (!K || K.all !== all || K.n !== all.length || lx0 < K.x0 || lx1 > K.x1 || ly0 < K.y0 || ly1 > K.y1 || lx1 - lx0 < (K.x1 - K.x0) / 6) {
      var ex = lx1 - lx0, ey = ly1 - ly0;
      K = lmNear = { all: all, n: all.length, x0: lx0 - ex, x1: lx1 + ex, y0: ly0 - ey, y1: ly1 + ey };
      K.list = all.filter(function (l) { return l.x > K.x0 && l.x < K.x1 && l.y > K.y0 && l.y < K.y1; });
    }
    K.list.forEach(function (l) {
      if (l.x < lx0 || l.x > lx1 || l.y < ly0 || l.y > ly1) return;   // v167: before anything else: nearly all of them are off screen
      var def = TGOsm.LANDMARK[l.kind]; if (!def) return;
      if (!big && def.w === 0) return;   // universities and hospitals only when zoomed in
      var p = toScreen(l);
      var spr = emojiSprite(def.icon, big ? 18 : 14);   // v152: drawn once into a small picture and reused (emoji text is slow to paint)
      ctx.globalAlpha = 0.95; ctx.drawImage(spr, p.x - spr.width / (2 * dpr), p.y - spr.height / (2 * dpr), spr.width / dpr, spr.height / dpr);
      if (V.s >= 1.3 || (big && def.w >= 200)) {
        var nm = l.name.length > 26 ? l.name.slice(0, 25) + '…' : l.name;
        drawLabel(nm, p.x, p.y + 15, LB_LAND);
      }
    });
    ctx.restore();
  }

  function queueName(id) {
    if (nameQueue.indexOf(id) < 0) nameQueue.push(id);
    pumpNames();
  }
  function queueUnnamed() {
    state.stations.forEach(function (s) { if (!s.named || s.cc === undefined) queueName(s.id); });
    // v91: stops on lines whose town is not known yet (saves from before v84) are looked up too, so they show up in Cities
    var onLine = {}; state.lines.forEach(function (L) { L.stations.forEach(function (id) { onLine[id] = 1; }); });
    state.stations.forEach(function (s) { if (s.town === undefined && onLine[s.id]) queueName(s.id); });
  }
  function pumpNames() {
    if (nameBusy || !nameQueue.length || !state) return;
    var st = state, id = nameQueue.shift();
    if (typeof id === 'string' && id.indexOf('req:') === 0) {   // v93: name of a city request's place
      var rq = ((st.req && st.req.active) || []).filter(function (q) { return 'req:' + q.id === id; })[0];
      if (!rq) return pumpNames();
      nameBusy = true;
      var rl = map.unproject(L.point(centerPx.x + rq.spot.x, centerPx.y + rq.spot.y), Z);
      fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=en&zoom=' + (rq.real && rq.type !== 'area' ? 10 : 14) + '&addressdetails=1&lat=' + rl.lat.toFixed(6) + '&lon=' + rl.lng.toFixed(6))
        .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
        .then(function (j) {
          var a = (j && j.address) || {};
          var pl = rq.type === 'area' ? (a.suburb || a.neighbourhood || a.quarter || a.city_district || a.village || a.town || a.hamlet)
            : rq.real ? (a.city || a.town || a.village || a.municipality || a.hamlet) : (a.village || a.town || a.suburb || a.hamlet || a.city || a.municipality);
          rq.place = pl && pl !== rq.town ? pl : (rq.dbName || a.suburb || a.neighbourhood || a.village || a.town || '');
          if (a.country_code) rq.ccB = a.country_code.toUpperCase();
          scheduleSave(); if (ui.sheet === 'goals') renderSheet();
        })
        .catch(function () { rq.asked = 0; })
        .then(function () { setTimeout(function () { nameBusy = false; pumpNames(); }, 1100); });
      return;
    }
    if (typeof id === 'string' && id.indexOf('en:') === 0) return pumpEnglish(st, id);
    var s = S.stationMap(st).get(id);
    if (!s || (s.named && s.cc !== undefined && s.town !== undefined)) return pumpNames();
    nameBusy = true;
    var ll = map.unproject(L.point(centerPx.x + s.x, centerPx.y + s.y), Z);
    fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=en&zoom=17&addressdetails=1&lat=' + ll.lat.toFixed(6) + '&lon=' + ll.lng.toFixed(6))
      .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
      .then(function (j) { if (st === state) applyName(st, s, j); })
      .catch(function () {
        s.nameTries = (s.nameTries || 0) + 1;
        if (s.nameTries < 3) setTimeout(function () { if (st === state) queueName(id); }, 8000);
        else if (s.town === undefined) s.town = '';
      })
      .then(function () { setTimeout(function () { nameBusy = false; pumpNames(); }, 1100); });
  }
  /* v159: city names in one language. OpenStreetMap answered in the browser's language, so a game played on a Polish and an English
     computer had New York as "New York" (37 stops) and "Nowy Jork" (45), as two cities with their own page, mood and requests. All
     lookups now ask for English. Stops looked up in another language are known by their country ("Niemcy" is not "Germany"): each of
     their towns is looked up once more, in the background, and the doubles become one city. Names of stops and lines stay as they are.
     s.en = looked up in English, so a country OpenStreetMap spells differently from the browser (Turkey, Türkiye) is asked only once. */
  var enTries = {}, enMerged = [];
  function foreignStops(st) {
    var D; try { D = new Intl.DisplayNames(['en'], { type: 'region' }); } catch (e) { return []; }
    return st.stations.filter(function (s) {
      if (s.en || !s.cc || !s.country || s.town === undefined) return false;
      try { return D.of(s.cc) !== s.country; } catch (e) { return false; }
    });
  }
  function queueEnglish() {
    enTries = {}; enMerged = [];
    var seen = {};
    foreignStops(state).forEach(function (s) { var k = 'en:' + cityKey(s); if (!seen[k]) { seen[k] = 1; nameQueue.push(k); } });
    pumpNames();
  }
  function pumpEnglish(st, id) {
    var list = foreignStops(st).filter(function (s) { return 'en:' + cityKey(s) === id; }), s = list[0];
    if (!s) return pumpNames();
    nameBusy = true;
    var ll = map.unproject(L.point(centerPx.x + s.x, centerPx.y + s.y), Z);
    fetch('https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=en&zoom=17&addressdetails=1&lat=' + ll.lat.toFixed(6) + '&lon=' + ll.lng.toFixed(6))
      .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
      .then(function (j) {
        var a = (j && j.address) || {};
        if (st !== state || String(a.country_code || '').toUpperCase() !== s.cc) return;
        setCityEnglish(list, a.city || a.town || a.village || a.municipality || a.hamlet || s.town, a.country || '');
      })
      .catch(function () { enTries[id] = (enTries[id] || 0) + 1; if (enTries[id] < 3) setTimeout(function () { if (st === state) { nameQueue.push(id); pumpNames(); } }, 8000); })   // still no answer: asked again the next time the game opens
      .then(function () {
        setTimeout(function () {
          nameBusy = false;
          if (enMerged.length && !nameQueue.some(function (q) { return String(q).indexOf('en:') === 0; })) { toast('City names are now all in English. Joined into one: ' + enMerged.slice(0, 6).join(', ') + (enMerged.length > 6 ? ' and ' + (enMerged.length - 6) + ' more' : '') + '.', 7000); enMerged = []; }
          pumpNames();
        }, 1100);
      });
  }
  function setCityEnglish(list, town, country) {
    var from = cityKey(list[0]), old = list[0].town, cc = list[0].cc, auto = [];
    if (town !== old) {
      state.lines.forEach(function (L) { if (L.autoNamed && L.name && autoLineName(L) === L.name) auto.push(L); });
      if (state.stations.some(function (s) { return s.town === town && s.cc === cc; })) enMerged.push(town);
    }
    list.forEach(function (s) { s.town = town; s.country = country; s.en = 1; });
    if (town !== old) {
      auto.forEach(function (L) { if (autoLineName(L) !== L.name) L.keepName = lineEnds(L); });   // an automatic name stays until the line's ends change
      if (window.TGGoals && TGGoals.renameCity) TGGoals.renameCity(state, from, cc + '|' + town, town);
      if (ui.cityKey === from) ui.cityKey = cc + '|' + town;
    }
    scheduleSave();
    if (ui.sheet === 'cities' || ui.sheet === 'city') { clearTimeout(ui.cityTimer); ui.cityTimer = setTimeout(renderSheet, 1500); }
  }
  function lineEnds(L) { return L.stations[0] + '-' + L.stations[L.stations.length - 1]; }
  function applyName(st, s, j) {
    var a = (j && j.address) || {};
    s.cc = String(a.country_code || '').toUpperCase(); s.country = a.country || ''; s.en = 1;
    s.town = a.city || a.town || a.village || a.municipality || a.hamlet || '';   // v84: used for automatic line names
    if (ui.sheet === 'cities' || ui.sheet === 'city') { clearTimeout(ui.cityTimer); ui.cityTimer = setTimeout(renderSheet, 1500); }   // v91: the list fills in as towns arrive
    if (s.named) { scheduleSave(); updateAutoNames(); return; }                 // only the country was missing, keep the name
    var base = a.road || a.pedestrian || a.footway || a.cycleway || a.path || a.neighbourhood || a.suburb || a.quarter || a.village || a.town || a.city_district || a.hamlet;
    if (!base) { s.named = true; return; }
    var area = a.suburb || a.neighbourhood || a.quarter || a.city_district || '';
    if (/^[A-Za-z]?\d{1,4}[A-Za-z]?$/.test(String(base).trim())) {            // a bare road number such as "811"
      var place = a.suburb || a.village || a.hamlet || a.neighbourhood || a.town || a.city_district || a.city || '';
      base = 'Road ' + String(base).trim() + (place ? ' (' + place + ')' : ''); area = '';
    }
    var taken = function (n) { return st.stations.some(function (o) { return o !== s && o.name.toLowerCase() === n.toLowerCase(); }); };
    var name = base;
    if (taken(name) && area && area !== base) name = base + ' (' + area + ')';
    for (var k = 2; taken(name); k++) name = base + ' ' + k;
    s.name = cutName(name, NAME_MAX);
    s.named = true;
    scheduleSave();
    updateAutoNames();
    if (ui.sheet === 'station') renderSheet();
  }

  /* ---------- v75: the daily calculation in a background worker ---------- */
  // The heavy calculation (computeNetwork) runs in js/worker.js so the map never freezes. The screen keeps the last numbers
  // until the new ones arrive (well under a second on a PC). If workers are not available (the test build in Claude, an old
  // browser) or the worker fails or takes over 25 s, it falls back to calculating here as before.
  var calc = { w: null, ok: false, busy: false, again: false, stale: false, growing: 0, sync: null, sum: null, seq: 0, cbs: [], forState: null, timer: 0, lastMs: 0 };
  function initCalc() {
    if (calc.w || typeof Worker === 'undefined' || location.protocol === 'file:') return;
    try {
      calc.w = new Worker('js/worker.js');
      calc.w.onmessage = onCalc;
      calc.w.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); calcFallback(); };
      calc.ok = true;
    } catch (e) { calc.w = null; calc.ok = false; }
  }
  var CALC_SKIP = { blocks: 1, history: 1, goals: 1, landmarks: 1, lmDone: 1, chunks: 1, parts: 1, ach: 1, stats: 1 };
  /* v166: long work in short slices, so the map keeps moving: go() does a little and returns true when it is finished; about 5 ms of it at a
     time, then the page gets a turn. */
  var sliceCh = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null, sliceQ = [];
  if (sliceCh) sliceCh.port1.onmessage = function () { var f = sliceQ.shift(); if (f) f(); };
  function sliced(go, done) {
    function run() {
      var t0 = performance.now(), end = false;
      while (!(end = go()) && performance.now() - t0 < 5) { /* go on */ }
      if (end) done(); else wait();
    }
    function wait() {   // after the next frame is painted; a hidden page has no frames, so there it just goes on
      if (document.hidden || !sliceCh) { setTimeout(run, 0); return; }
      var ran = false, once = function () { if (!ran) { ran = true; run(); } };
      requestAnimationFrame(function () { sliceQ.push(once); sliceCh.port2.postMessage(0); });
      setTimeout(once, 120);
    }
    wait();
  }
  var SLICE_N = 4000;   // blocks per go
  /* Copies the blocks into numbers, w per block, in slices. Blocks that were added meanwhile (a map area that loaded) are added at the end; if the
     list was replaced, it starts again, in one go. */
  function packBlocks(st, w, put, now, done) {
    var list = st.blocks, n = list.length, a = new Float64Array(n * w), i = 0;
    function finish() {
      if (st.blocks !== list || st.blocks.length < n) { list = st.blocks; n = list.length; a = new Float64Array(n * w); i = 0; }
      else if (list.length > n) { var more = new Float64Array(list.length * w); more.set(a); a = more; n = list.length; }
      for (; i < n; i++) put(a, i * w, list[i], i);
      done(a);
    }
    if (now) { finish(); return; }
    sliced(function () { for (var to = Math.min(n, i + SLICE_N); i < to; i++) put(a, i * w, list[i], i); return i >= n; }, finish);
  }
  function putCalc(a, o, b) { a[o] = b.x; a[o + 1] = b.y; a[o + 2] = b.pop; a[o + 3] = b.jobs; a[o + 4] = b.cap === undefined ? NaN : b.cap; a[o + 5] = b.jcap === undefined ? NaN : b.jcap; }
  /* v183: the worker keeps its own copy of the homes and jobs and lets it grow at the end of the day just like the page does, so the numbers no longer wait
     until about a million blocks have grown here, are copied and sent. calc.sync says what it has: of which game and list, how many (n), and after
     which calculation (seq). Blocks that were only added are sent along. Anything that changes blocks in another way must call blocksChanged(): then
     everything is sent once more, as it is when the two sums differ after growing. */
  function blocksChanged() { if (calc.sync) calc.sync.dirty = true; }
  function sendCalc(growFirst) {
    var st = state, seq = ++calc.seq, Y = calc.sync;
    calc.stale = false;   // v182: these include every change and every area loaded so far
    calc.busy = true; calc.forState = st;
    clearTimeout(calc.timer);
    function gone() {   // another game was opened meanwhile, or the worker failed
      if (seq !== calc.seq || !calc.ok) return true;
      if (st === state) return false;
      calc.busy = false; calc.cbs = []; if (calc.again && state && !calc.growing) { calc.again = false; sendCalc(); }
      return true;
    }
    var same = Y && !Y.dirty && Y.st === st && Y.list === st.blocks && st.blocks.length >= Y.n;
    if (same && growFirst) same = st.gv && !(st.rb && !st.rbg) && st.blocks.length >= BAL.maxBlocks && st.stats && st.stats._seq === Y.seq;
    if (same) {
      var add = new Float64Array((st.blocks.length - Y.n) * 6);
      for (var k = Y.n; k < st.blocks.length; k++) putCalc(add, (k - Y.n) * 6, st.blocks[k]);
      Y.n = st.blocks.length; Y.seq = seq;
      postCalc(st, seq, { add: add, grow: !!growFirst }, add);
      if (growFirst && calc.ok) growHere(st, seq);
      return;
    }
    function pack() {
      if (gone()) return;
      var N = { st: st, list: st.blocks, n: 0, seq: seq, dirty: false }; calc.sync = N;
      packBlocks(st, 6, putCalc, false, function (a) { if (gone()) { if (calc.sync === N) calc.sync = null; return; } N.list = st.blocks; N.n = a.length / 6; postCalc(st, seq, { all: a }, a); });
    }
    if (!growFirst) { pack(); return; }
    growBlocks(st, pack);
  }
  function growBlocks(st, done) {   // the homes and jobs of the new day, in slices
    var g = S.growSteps(st, st.stats && st.stats._served), i = 0;
    sliced(function () { if (st !== state) return true; var to = Math.min(g.n, i + SLICE_N); g.step(i, to); i = to; return i >= g.n; }, function () { if (st === state) g.end(); done(g.sum()); });
  }
  function growHere(st, seq) {   // while the worker already works on the numbers; until it is done no other calculation starts and the day does not end
    calc.growing = seq; calc.sum = null;
    growBlocks(st, function (sum) {
      if (calc.growing !== seq) return;
      calc.growing = 0; sumCheck(seq, sum);
      if (calc.again && !calc.busy && state) { calc.again = false; requestStats(); }
    });
  }
  function sumCheck(seq, sum) {   // called with the page's sum and with the worker's
    if (!calc.sum || calc.sum.seq !== seq) { calc.sum = { seq: seq, v: sum }; return; }
    if (calc.sum.v !== sum) blocksChanged();
    calc.sum = null;
  }
  function postCalc(st, seq, msg, a) {
    var slim = {};
    Object.keys(st).forEach(function (k) { if (!CALC_SKIP[k]) slim[k] = st[k]; });
    msg.seq = seq; msg.state = slim;
    calcWatch(seq, 0);
    try { calc.w.postMessage(msg, [a.buffer]); }
    catch (e) { calcFallback(); }
  }
  /* v195: a big world on a slow phone may need more than the 25 s the worker used to get; after that everything was calculated on the page, which froze the map every time
     until the game was opened again. Now it gets CALC_WAIT seconds of running time (a phone or laptop that was asleep does not count), and one that is
     really stuck is started again, twice at most, before the page takes over. */
  var CALC_WAIT = 180;
  function calcWatch(seq, s) {
    clearTimeout(calc.timer);
    calc.timer = setTimeout(function () {
      if (!calc.busy || seq !== calc.seq) return;
      if (s + 5 < CALC_WAIT) { calcWatch(seq, s + 5); return; }
      calc.stuck = (calc.stuck || 0) + 1;
      if (calc.stuck > 2) { calcFallback(); return; }
      try { calc.w.terminate(); } catch (e) { /* ignore */ }
      calc.w = null; calc.ok = false; calc.sync = null; calc.busy = false; initCalc();
      if (!calc.ok) { calcFallback(); return; }
      if (calc.growing) calc.again = true; else { calc.again = false; sendCalc(); }   // homes still growing here: asked again when that is done
    }, 5000);
  }
  function calcFallback() {   // the worker is not usable: from now on calculate here
    clearTimeout(calc.timer);
    try { if (calc.w) calc.w.terminate(); } catch (e) { /* ignore */ }
    calc.w = null; calc.ok = false; calc.busy = false; calc.again = false; calc.sync = null;
    if (state) { state.stats = S.computeNetwork(state); calcDone(); }
  }
  function onCalc(ev) {
    var d = ev.data;
    if (d.plan) { var pc = planCb; if (pc && pc.id === d.plan) { planCb = null; pc.f(d.res); } return; }   // v188
    if (d.seq !== calc.seq) return;
    clearTimeout(calc.timer); calc.busy = false;
    if (d.sum !== undefined) sumCheck(d.seq, d.sum);
    if (calc.forState !== state) { calc.cbs = []; if (calc.again && state && !calc.growing) { calc.again = false; sendCalc(); } return; }
    if (d.error) { calcFallback(); return; }
    calc.lastMs = d.ms; calc.stuck = 0;
    if (calc.again && !calc.growing) { calc.again = false; sendCalc(); return; }   // something changed while it was working: do it again with the latest network
    state.stats = d.stats;
    try { Object.defineProperty(state.stats, '_seq', { value: d.seq, enumerable: false, configurable: true }); } catch (e) { /* ignore */ }
    if (d.served) { try { Object.defineProperty(state.stats, '_served', { value: d.served, enumerable: false, configurable: true }); } catch (e) { /* ignore */ } }   // v127: for tomorrow's growth
    if (calc.stale) refreshWalks();   // built on while it was calculating
    calcDone();
  }
  function calcDone() {
    var cbs = calc.cbs; calc.cbs = [];
    cbs.forEach(function (f) { try { f(); } catch (e) { console.error(e); } });
    updateHud();
    var ae = document.activeElement;
    if (ui.sheet !== 'none' && !(ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) renderSheet();
  }
  /* Asks for fresh numbers; then() runs once they are in. */
  function requestStats(then, growFirst) {
    if (then) calc.cbs.push(then);
    if (!state) return;
    if (!calc.ok) { calc.stale = false; state.stats = S.computeNetwork(state); calcDone(); return; }
    if (calc.busy || calc.growing) { calc.again = true; return; }   // (a day only ends when it is not busy, so growFirst never gets lost here)
    sendCalc(growFirst);
  }

  /* v182: riders and money are worked out only when a day ends (and when a game is opened or Fix crowding needs them). Everything that changes in between,
     what you build, vehicles and map areas that load, waits for that: calc.stale says that there is something the shown numbers do not count yet.
     Before, every change and (until v181) every loaded area started a calculation, which kept a phone busy. */
  function areaStats() { calc.stale = true; }

  /* ---------- state changes ---------- */
  var goalSoon = 0;
  /* v166, v170: the check of goals, requests and badges, a few at a time. Money it pays is kept out of the next Undo. */
  function checkSliced(st, done) {
    if (!window.TGGoals || st !== state) { if (done) done(); return; }
    var out = [], step = TGGoals.checkSteps(st, out);
    sliced(function () { if (st !== state) return true; var b = st.balance, end = step(); undo.mark += st.balance - b; return end; }, function () {
      if (st !== state) return;
      var b = st.balance; handleEvents(out); undo.mark += st.balance - b;
      updateHud(); if (done) done();
    });
  }
  /* v171: a stop added while building is drawn at once: only this line gets its new shape before the next frame. The rest follows right after: the
     Undo copy and the automatic name, and, when no stop was added for a moment, all the lines laid side by side again (relayout). */
  var trackLater = 0, layLater = 0;
  function flushTrack() {   // before anything else changes the network, so that every stop has its own Undo
    if (!trackLater) return;
    clearTimeout(trackLater); trackLater = 0;
    if (state) { undoTrack(); updateAutoNames(); renderBanner(); }
  }
  function quickLayout(L) {
    linesAt = null;
    var old = gfx.get(L.id), t = old ? old.t : 0, sMap = S.stationMap(state);
    if (L.stations.length < 2) { gfx.set(L.id, { segs: [], base: [], path: [], len: 0, baseLen: 0, t: t }); return; }
    var pts = L.stations.map(function (id) { return sMap.get(id); }), base = R.buildBasePath(pts, L.flips, false), len = R.pathLength(base);
    gfx.set(L.id, { segs: R.buildSegments(pts, L.flips, false), base: base, path: base, len: len, baseLen: len, t: t });
  }
  function editChange(L) {
    quickLayout(L); pace.last = 0;   // paint the very next frame
    if (!trackLater) trackLater = setTimeout(flushTrack, 120);
    clearTimeout(layLater); layLater = setTimeout(function () { layLater = 0; relayout(); }, 400);
    updateHud(); renderSheet(); renderBanner(); scheduleSave(); calc.stale = true; walkRev++; walkAt = performance.now();
  }
  function goalsSoon() {   // v182: a finished request or goal is still noticed right after building, not only when the day ends
    clearTimeout(goalSoon); var st = state;
    goalSoon = setTimeout(function () { goalSoon = 0; if (!ui.editing) checkSliced(st); }, 500);
  }
  function afterChange() {
    var eL = ui.editing && calc.ok && !ui.undoing ? S.lineById(state, ui.editing) : null;
    if (eL && !MODES[eL.mode].straight) return editChange(eL);
    clearTimeout(trackLater); trackLater = 0; clearTimeout(layLater); layLater = 0;
    undoTrack();
    relayout();
    updateAutoNames();
    calc.stale = true; walkRev++; refreshWalks();   // v182: counted when the day ends
    if (!ui.editing) goalsSoon();   // while a line is being built the goals wait until it is done (Done comes here too)
    updateHud(); renderSheet(); renderBanner(); scheduleSave();
  }
  function handleEvents(events) {
    var achs = events.filter(function (e) { return e.type === 'ach'; });
    if (achs.length > 2) {   // v83: many at once (for example after an update adds new badges): one message instead of a pile
      events = events.filter(function (e) { return e.type !== 'ach'; });
      say('🏆 ' + achs.length + ' new achievements: ' + achs.slice(0, 4).map(function (e) { return e.ach.title; }).join(', ') + (achs.length > 4 ? ' and more' : '') + '. See Goals > Achievements.', 7000);
    }
    var steps = events.filter(function (e) { return e.type === 'jStep'; });
    if (steps.length > 1) {   // v181: one new line finished several legs of the journey: say all of them, not only the last
      events = events.filter(function (e) { return e.type !== 'jStep'; });
      var sj = steps[0].jour, sn = steps.map(function (e) { return e.city.n; }), sl = sn.pop();
      var first = sn.shift(); say('🧭 Journey: you reached ' + (first || sl) + '! That joins up ' + sn.concat(sl).join(' and ').replace(/ and (?=.* and )/g, ', ') + ' too, so ' + steps.length + ' legs are done: +' + fmt(sj.stepReward * steps.length) + '. Next: ' + sj.cities[sj.cities.indexOf(steps[steps.length - 1].city) + 1].n + '.', 8000);
    }
    events.forEach(function (ev) {
      if (ev.type === 'unlock') say(MODES[ev.mode].name + ' unlocked!', 4200);
      else if (ev.type === 'over') showOver();
      else if (ev.type === 'goal') say('Goal done: ' + ev.goal.title + '. +' + fmt(ev.goal.reward), 5200);
      else if (ev.type === 'tourShow') say(ev.ok ? '🎸 Sold out in ' + ev.city + '!' + (ev.next ? ' Next show: ' + ev.next.n + ', day ' + ev.next.day + '.' : '') : 'The band could not reach ' + ev.city + ', so that show is off.' + (ev.next ? ' Next: ' + ev.next.n + ', day ' + ev.next.day + '.' : ''), 5200);
      else if (ev.type === 'goalExpired') say((ev.goal.key === 'tour' ? 'The tour is over, no shows played: ' : 'Contract ran out: ') + ev.goal.title, 4200);
      else if (ev.type === 'goalRetired') say('Goal missed after ' + TGGoals.goalDays(ev.goal) + ' days: ' + ev.goal.title + '. A new one takes its place.', 4800);
      else if (ev.type === 'event') say((ev.event.good ? 'Good news: ' : 'Trouble: ') + ev.event.title, 5200);
      else if (ev.type === 'eventEnd') say('Over: ' + ev.event.title, 3000);
      else if (ev.type === 'reqNew') { pumpReqNames(); say('🏛 New request from ' + ev.req.town + ': ' + (ev.req.type === 'link' ? 'a big contract to ' + (ev.req.dbName || 'a city far away') + ', ' + ev.req.km + ' km' : ev.req.type === 'ferry' ? 'a ferry to ' + ev.req.place : ev.req.type === 'stlink' ? 'join ' + ev.req.place + ' and ' + ev.req.toName : ev.req.type === 'feeder' ? 'a local line for ' + ev.req.place : ev.req.type === 'twin' ? 'twin towns with ' + ev.req.place + ', ' + ev.req.km + ' km' : ev.req.type === 'outing' ? 'an easy day out at ' + ev.req.place : ev.req.type === 'poi' ? ev.req.place + ' needs a stop' : ev.req.type === 'airport' ? 'join it to its airport, ' + ev.req.place : ev.req.type === 'border' ? (ev.req.dbName || 'a town') + ' across the border wants a link' : ev.req.type === 'fresh' ? 'it wants lines of its own' : ev.req.type === 'area' ? 'a neighbourhood wants a stop' : 'a town nearby wants a link') + '. See Goals › Requests.', 5200); }
      else if (ev.type === 'jNew') say('🧭 A new journey: ' + ev.jour.cities.map(function (c) { return c.n; }).join(' → ') + '. See Goals › Requests.', 6000);
      else if (ev.type === 'jStep') say('🧭 Journey: you reached ' + ev.city.n + '! +' + fmt(ev.jour.stepReward) + '. Next: ' + ev.jour.cities[ev.jour.cities.indexOf(ev.city) + 1].n + '.', 6000);
      else if (ev.type === 'jDone') say('🧭 Journey complete: ' + ev.jour.cities.map(function (c) { return c.n; }).join(' → ') + '! +' + fmt(ev.jour.reward), 7000);
      else if (ev.type === 'reqDone') say('🏛 ' + ev.req.town + ' is pleased: ' + (ev.req.place || 'the request') + ' is connected. +' + fmt(ev.req.reward), 5200);
      else if (ev.type === 'reqWithdrawn') say('🏛 ' + ev.req.town + ' withdrew its request for ' + (ev.req.place || 'a link') + ': it is part of a bigger city. No mood lost.', 5200);
      else if (ev.type === 'reqMissed') say('🏛 ' + ev.req.town + ' is disappointed: ' + (ev.req.place || 'the request') + ' was not connected in time', 5200);
      else if (ev.type === 'ach') say('🏆 Achievement: ' + ev.ach.title + ' ' + ev.ach.icon, 5200);
      else if (ev.type === 'achBulk') say('🏆 ' + ev.count + ' achievements unlocked from your progress so far. See Goals > Achievements.', 6500);
    });
    if (ui.sheet === 'goals') renderSheet();
  }

  function dayEnd() {
    flushTrack();
    var st = state, later = calc.ok && !calc.busy, events = S.endDay(state, { later: calc.ok, growLater: later });
    handleEvents(events); undoMark();
    if (state.balance < 0 && !state.over) toast('You are in debt. ' + (BAL.bankruptDays - state.negDays) + ' more day(s) and you go bankrupt', 4200);
    if (calc.ok) requestStats(function () {
      checkSliced(st, daySave);
    }, later);   // the new day's numbers come from the worker, then the goals are checked
    else daySave();
    updateHud(); renderSheet();
  }

  /* ---------- HUD, dock, banner, toast ---------- */
  function updateHud() {
    if (!state) return;
    $('hudDay').textContent = 'Day ' + state.day + (window.TGGoals ? ' · ' + TGGoals.seasonOf(state.day).name : '');
    var bal = $('hudBal'); bal.textContent = fmt(state.balance); bal.className = state.balance < 0 ? 'neg' : '';
    var st = state.stats || { riders: 0, profit: 0 };
    $('hudRiders').textContent = num(st.riders);
    var pr = $('hudProfit'); pr.textContent = (st.profit >= 0 ? '+' : '') + fmt(st.profit); pr.className = st.profit < 0 ? 'neg' : 'pos';
    $('dayBar').style.width = Math.round(ui.dayProg * 100) + '%';
    document.querySelectorAll('[data-speed]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(+b.getAttribute('data-speed') === ui.speed));
    });
  }

  function updateLegend() {
    var el = $('legend'); if (!el) return;
    el.className = state && ui.showDemand && !ui.legendHidden ? 'legend' : 'legend hidden';
  }

  function renderDock() {
    updateLegend();
    $('dock').innerHTML =
      dockBtn('move', ICON.hand, 'Move', ui.tool === 'move' && !ui.editing && ui.sheet !== 'lines') +
      dockBtn('station', ICON.pin, 'Station', ui.tool === 'station') +
      dockBtn('lines', ICON.lines, 'Lines', ui.sheet === 'lines' || ui.sheet === 'line' || ui.sheet === 'newline' || ui.sheet === 'cities' || ui.sheet === 'city') +
      dockBtn('demand', ICON.eye, 'Demand', ui.showDemand) +
      dockBtn('goals', ICON.flag, 'Goals', ui.sheet === 'goals') +
      dockBtn('stats', ICON.chart, 'Stats', ui.sheet === 'stats') +
      dockBtn('save', ICON.gear, 'Menu', ui.sheet === 'save');
  }
  function dockBtn(act, icon, label, on) {
    return '<button type="button" class="dockbtn" data-dock="' + act + '" aria-pressed="' + on + '">' + icon + '<span>' + label + '</span></button>';
  }

  function renderBanner() {
    var b = $('banner');
    if (ui.editing) {
      var L = S.lineById(state, ui.editing);
      if (!L) { b.className = 'banner hidden'; return; }
      b.className = 'banner';
      b.innerHTML = '<span class="dot" style="background:' + L.color + '"></span><span class="btxt">' + lineName(L) + ' (' + MODES[L.mode].name.toLowerCase() + '). ' + (ui.insertMode ? 'Insert mode: tap the map or an existing station and it joins the nearest part of the line.' : (L.branchOf ? 'Branch: tap the map or a station and it is added after ' + esc(S.stationMap(state).get(L.stations[L.stations.length - 1]).name) + '.' : S.isLoop(L) ? 'This line is a loop. Use Insert a stop, or Open the loop in the line panel.' : 'Tap the map near either end of the line to extend it, or tap an existing station. Tap the stop at the other end to close it into a loop.')) + '</span>' +
        (ui.insertMode ? '' : '<button type="button" class="btn small" data-act="undo">Undo</button>') + '<button type="button" class="btn small primary" data-act="done">Done</button>';
    } else if (ui.movingStation && state && S.stationMap(state).get(ui.movingStation)) {   // v144: moving a station
      var MS = S.stationMap(state).get(ui.movingStation);
      b.className = 'banner';
      b.innerHTML = '<span class="btxt">Moving <b>' + esc(MS.name) + '</b>: tap its new spot, up to ' + MOVE_MAX_M / 1000 + ' km away. Its lines follow.</span><button type="button" class="btn small" data-act="smovecancel">Cancel</button>';
    } else if (ui.branchPick && state && S.lineById(state, ui.branchPick)) {
      var BLn = S.lineById(state, ui.branchPick);
      b.className = 'banner';
      b.innerHTML = '<span class="dot" style="background:' + BLn.color + '"></span><span class="btxt">New branch of ' + lineName(BLn) + ': tap the stop where the branch leaves the line.</span><button type="button" class="btn small" data-act="branchcancel">Cancel</button>';
    } else if (ui.hint && state && !state.lines.length) {
      b.className = 'banner';
      b.innerHTML = '<span class="btxt">Welcome! Tap <b>Lines</b>, then <b>New line</b>, and tap the map to place stops. Orange and blue blobs show where people live and work.</span>';
    } else b.className = 'banner hidden';
  }

  var toastTimer = null;
  function toast(msg, ms) {
    if (toastNow && performance.now() - toastNow.at < 1500) sayQ.unshift(toastNow);   // news that was hardly on screen comes back after this
    toastNow = null; showToast(msg, ms || 2400);
  }
  function showToast(msg, ms) {
    var t = $('toast'); t.textContent = msg; t.className = 'toast show';
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; toastTimer = null; toastNow = null; nextSay(); }, ms);
  }
  /* v195: news (goals, requests, events, badges) waits its turn; several on one day used to replace each other, so only the last was seen. An answer to something you do
     (toast) is still shown at once. */
  var sayQ = [], toastNow = null;
  function say(msg, ms) { sayQ.push({ msg: msg, ms: ms }); if (sayQ.length > 12) sayQ.shift(); if (!toastTimer) nextSay(); }
  function nextSay() {
    var q = sayQ.shift(); if (!q) return;
    q.at = performance.now(); toastNow = q; showToast(q.msg, sayQ.length ? Math.min(q.ms || 4000, 3800) : q.ms || 4000);
  }

  /* ---------- sheet ---------- */
  function colorName(L) { return COLOR_NAMES[L.color] || ('Line ' + (L.n || L.id)); }
  /* ---------- v84: automatic line names ----------
     A line without a name of your own is called after its ends, in your style: "[IC] Warszawa - Kraków", "[PLANE] EIDW - EGLL",
     and inside one town "[BUS] Dublin Abbey Street - Brackenstown Road". The names update as the line changes. Renaming a line
     yourself switches it off for that line; saving an empty name switches it back on. */
  var MODE_TAG = { bus: 'BUS', tram: 'TRAM', lightrail: 'LR', metro: 'M', rail: 'CR', intercity: 'IC', hsr: 'HSR', coach: 'C', ferry: 'F', plane: 'PLANE' };
  function endName(q) { return shortName(cutName(q.name, 28)); }   // v197: line names are made from the first 28 letters of a stop's name, as before
  function shortName(n) { return String(n || '').replace(/\s*\(.*?\)\s*$/, '').replace(/…$/, '').trim(); }
  function autoLineName(L, sm0) {
    var n = L.stations.length; if (n < 2) return null;
    var sm = sm0 || S.stationMap(state), loop = S.isLoop(L), a = sm.get(L.stations[0]), b = sm.get(L.stations[loop ? n - 2 : n - 1]);
    if (!a || !b) return null;
    var tag = '[' + (MODE_TAG[L.mode] || L.mode.toUpperCase()) + '] ', ta = a.town || '', tb = b.town || '', nm;
    if (L.mode === 'plane') nm = (a.icao || a.iata || (ta ? shortName(ta) : endName(a))) + ' - ' + (b.icao || b.iata || (tb ? shortName(tb) : endName(b)));
    else if (loop) nm = (ta || endName(a)) + ' loop';
    else if (ta && tb && ta !== tb) nm = ta + ' - ' + tb;
    else {
      nm = endName(a) + ' - ' + endName(b);
      if (ta && (tag + ta + ' ' + nm).length <= 40) nm = ta + ' ' + nm;
    }
    nm = tag + nm;
    if (nm.length > 40 && !loop && L.mode !== 'plane' && !(ta && tb && ta !== tb)) {   // v101: too long: keep only the area part of names like "Grottarossa/Istituto Asisium"
      var cut = function (x) { x = shortName(cutName(x, 28)); var i = x.indexOf('/'); return i > 0 ? x.slice(0, i).trim() : x; };   // keep the area: "Grottarossa"
      var nm2 = tag + cut(a.name) + ' - ' + cut(b.name);
      if (ta && (tag + ta + ' ' + cut(a.name) + ' - ' + cut(b.name)).length <= 40) nm2 = tag + ta + ' ' + cut(a.name) + ' - ' + cut(b.name);
      if (nm2.length > 40) nm2 = tag + cut(a.name).slice(0, Math.max(6, 39 - tag.length - 3 - cut(b.name).length)).trim() + ' - ' + cut(b.name);
      nm = nm2;
    }
    if (nm.length > 40 && !loop && L.mode !== 'plane' && ta && tb && ta !== tb) nm = tag + ta.split(/[\s-]/)[0] + ' - ' + tb.split(/[\s-]/)[0];   // v101: "Ostrów Lubelski - Międzyrzec Podlaski" -> "Ostrów - Międzyrzec"
    return nm.length > 40 ? nm.slice(0, 39) + '…' : nm;
  }
  var autoAsked = {};
  function updateAutoNames() {
    if (!state) return;
    var sm = S.stationMap(state), changed = false;
    state.lines.forEach(function (L) {
      if (L.name && !L.autoNamed) return;   // a name you typed yourself
      if (L.stations.length < 2) return;
      var loop = S.isLoop(L), ends = [L.stations[0], L.stations[loop ? L.stations.length - 2 : L.stations.length - 1]];
      ends.forEach(function (id) {   // fetch what the name needs: the town (Nominatim) and, for planes, the airport code (OpenStreetMap)
        var s0 = sm.get(id); if (!s0 || autoAsked[id + L.mode]) return;
        if (s0.town === undefined) { autoAsked[id + L.mode] = 1; queueName(id); }
        if (L.mode === 'plane' && !s0.icao && state.source === 'osm') { autoAsked[id + L.mode] = 1; queueReal(id, 'plane', 'code'); }   // v86: also asks again (once a session) when an earlier lookup found no code
      });
      if (L.keepName && L.name) { if (L.keepName === lineEnds(L)) return; delete L.keepName; }   // v159
      var nm = autoLineName(L, sm);
      if (nm && nm !== L.name) { L.name = nm; L.autoNamed = true; changed = true; }
    });
    if (changed) { scheduleSave(); if (ui.sheet === 'line' || ui.sheet === 'lines') renderSheet(); renderBanner(); }
  }

  function lineRaw(L) { return L.name || (COLOR_NAMES[L.color] ? COLOR_NAMES[L.color] + ' line' : 'Line ' + (L.n || L.id)); }
  function lineName(L) { return esc(lineRaw(L)); }
  function profitHtml(v) { return '<span class="' + (v < 0 ? 'neg' : 'pos') + '">' + (v < 0 ? '−' : '+') + fmt(Math.abs(v)) + '</span>'; }   // v118: no space after the sign, so it fits a tile

  /* ---------- v86: follow a passenger ---------- */
  function fmtMin(m) { m = Math.max(1, Math.round(m)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60 ? (m % 60) + ' min' : ''); }
  function fmtDist(m) { return m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m < 10000 ? (m / 1000).toFixed(1) : Math.round(m / 1000)) + ' km'; }
  function legPath(leg) {   // the leg drawn along its line, with the line's own bends
    var L = S.lineById(state, leg.lid), sm = S.stationMap(state);
    if (!L) return [];
    var st = L.stations, a = leg.ids[0], b = leg.ids[1], i0 = -1, dir = 1;
    for (var i = 0; i < st.length; i++) {
      if (st[i] !== a) continue;
      if (st[i + 1] === b) { i0 = i; dir = 1; break; }
      if (i > 0 && st[i - 1] === b) { i0 = i; dir = -1; break; }
    }
    if (i0 < 0) return leg.ids.map(function (id) { return sm.get(id); });
    var gf = gfx.get(L.id), n = leg.ids.length - 1;
    if (gf && gf.segs && gf.segs.length === st.length - 1 && !MODES[L.mode].straight) {   // v136: the shapes as drawn (shared with other lines)
      var out = [];
      for (var q = 0; q < n; q++) {
        var sg = dir === 1 ? gf.segs[i0 + q] : gf.segs[i0 - q - 1].slice().reverse();
        sg.forEach(function (p, m) { if (!m && out.length) return; out.push(p); });
      }
      return out;
    }
    var pts = [], fl = [];
    if (dir === 1) { for (var k = 0; k <= n; k++) pts.push(sm.get(st[i0 + k])); fl = L.flips.slice(i0, i0 + n); }
    else { for (var k2 = 0; k2 <= n; k2++) pts.push(sm.get(st[i0 - k2])); fl = L.flips.slice(i0 - n, i0).reverse(); }
    return R.buildBasePath(pts, fl, !!MODES[L.mode].straight);
  }
  function followPassenger(sid, kind) {
    var t0 = Date.now(), res = S.samplePassenger(state, sid, kind || 'any');
    if (!res.ok) { toast(res.msg, 4000); return; }
    var sm = S.stationMap(state), path = [{ x: res.home.x, y: res.home.y }, sm.get(res.from)], parts = [{ kind: 'walk', pts: [{ x: res.home.x, y: res.home.y }, sm.get(res.from)] }];
    var ci = 0;
    res.legs.forEach(function (lg, i) {
      if (i > 0) { var ch = res.changes[ci++]; if (ch && ch.at !== ch.to) parts.push({ kind: 'walk', pts: [sm.get(ch.at), sm.get(ch.to)] }); }
      var lp = legPath(lg); var Ln = S.lineById(state, lg.lid);
      parts.push({ kind: 'ride', color: Ln ? Ln.color : '#fff', straight: Ln && MODES[Ln.mode].straight, pts: lp });
    });
    parts.push({ kind: 'walk', pts: [sm.get(res.to), { x: res.dest.x, y: res.dest.y }] });
    var all = []; parts.forEach(function (p) { p.pts.forEach(function (q) { all.push(q); }); });
    res.parts = parts; res.all = all; res.len = R.pathLength(all); res.t0 = performance.now(); res.kindAsked = kind || 'any'; res.ms = Date.now() - t0;
    ui.trip = res; ui.sheet = 'trip'; ui.selStation = null; renderSheet(); renderDock();
    fitGame(all, true);
  }
  function fitGame(pts, padBottom) {
    if (!pts.length) return;
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    pts.forEach(function (p) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); });
    var a = map.unproject(L.point(centerPx.x + x0, centerPx.y + y0), Z), b = map.unproject(L.point(centerPx.x + x1, centerPx.y + y1), Z);
    var sh = $('sheet'), sr = padBottom && sh && sh.offsetHeight ? sh.getBoundingClientRect() : null, side = sr && sr.left > V.w * 0.4;   // v192: on a wide screen the panel is at the right: leave room there, not at the bottom (it zoomed out to the whole world)
    var hb = sr && !side ? Math.min(sh.offsetHeight, V.h * 0.6) : 0;
    map.fitBounds(L.latLngBounds(a, b), side ? { paddingTopLeft: [60, 100], paddingBottomRight: [40 + V.w - sr.left, 120], maxZoom: 16, animate: true } : { paddingTopLeft: [40, 150], paddingBottomRight: [40, 40 + hb], maxZoom: 16, animate: true });
  }
  function drawTrip() {
    var T = ui.trip; if (!T || ui.sheet !== 'trip') return;
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    T.parts.forEach(function (p) {
      var sp = p.pts.map(toScreen);
      ctx.beginPath(); sp.forEach(function (q, i) { if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); });
      if (p.kind === 'walk') { ctx.setLineDash([3, 6]); ctx.lineWidth = 3.5; ctx.strokeStyle = '#FFFFFF'; ctx.stroke(); ctx.setLineDash([]); }
      else {
        ctx.lineWidth = 15; ctx.strokeStyle = 'rgba(255,255,255,0.85)'; if (p.straight) ctx.setLineDash([16, 10]); ctx.stroke();
        ctx.lineWidth = 9; ctx.strokeStyle = p.color; ctx.stroke(); ctx.setLineDash([]);
      }
    });
    function pin(pt, fill, label) {
      var q = toScreen(pt);
      ctx.beginPath(); ctx.arc(q.x, q.y, 11, 0, 6.283); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.font = '13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.fillText(label, q.x, q.y + 1); ctx.textAlign = 'left';
    }
    var lmk = T.dest.lm && (state.landmarks || []).find(function (l) { return l.id === T.dest.lm; });
    pin(T.home, '#E0892B', '⌂');
    pin(T.dest, '#2F7FD8', lmk ? TGOsm.LANDMARK[lmk.kind].icon : (T.kind === 'long' ? '★' : '▪'));
    // the passenger, travelling the whole trip again and again (about 9 s a loop)
    var f = ((performance.now() - T.t0) / 9000) % 1, P = R.pointAlong(T.all, f * T.len);
    if (P) { var q = toScreen(P); ctx.beginPath(); ctx.arc(q.x, q.y, 7, 0, 6.283); ctx.fillStyle = '#FFE14D'; ctx.fill(); ctx.lineWidth = 2.5; ctx.strokeStyle = '#25272A'; ctx.stroke(); }
    ctx.restore();
  }
  function sheetTrip() {
    var T = ui.trip; if (!T) return '';
    var sm = S.stationMap(state), A = sm.get(T.from), B = sm.get(T.to);
    var lmk = T.dest.lm && (state.landmarks || []).find(function (l) { return l.id === T.dest.lm; });
    var where = lmk ? TGOsm.LANDMARK[lmk.kind].icon + ' ' + esc(lmk.name) : (T.kind === 'long' ? (B.town ? esc(B.town) : 'near ' + esc(B.name)) : 'work near ' + esc(B.name));
    var h = head('One passenger', (T.kind === 'long' ? 'Long trip' : 'Everyday trip') + ' · ' + fmtMin(T.total) + ' door to door · ' + fmtDist(T.straightKm * 1000) + ' as the crow flies');
    var rows = [];
    rows.push('<li><span class="tico home">⌂</span><div><b>' + (T.walkIn > 2000 ? 'Lives ' + fmtDist(T.walkIn) + ' from ' + esc(A.name) : 'Lives near ' + esc(A.name)) + '</b><br>' + (T.airHome && !T.legs.length ? '' : '') + (T.airHome ? '<span class="muted small">no other stop of yours is closer to them</span><br>' : '') + '<span class="muted small">one of ' + num(T.home.pop) + ' people in this block</span></div></li>');
    rows.push('<li><span class="tico walk">' + (T.walkIn > 2000 ? '🚕' : '🚶') + '</span><div>' + (T.walkIn > 2000 ? 'Gets a lift or a taxi ' + fmtDist(T.walkIn) : 'Walks ' + fmtDist(T.walkIn)) + ' to <b>' + esc(A.name) + '</b> <span class="muted small">' + fmtMin(T.inMin) + ', then waits about ' + T.wait + ' min</span></div></li>');
    var ci = 0;
    T.legs.forEach(function (lg, i) {
      if (i > 0) {
        var ch = T.changes[ci++];
        if (ch) rows.push('<li><span class="tico walk">' + (ch.at !== ch.to ? '🚶' : '⇄') + '</span><div>' + (ch.at !== ch.to ? 'Walks ' + fmtDist(ch.walkM) + ' from ' + esc(sm.get(ch.at).name) + ' to <b>' + esc(sm.get(ch.to).name) + '</b>' : 'Changes at <b>' + esc(sm.get(ch.at).name) + '</b>') + ' <span class="muted small">' + fmtMin(ch.min) + '</span></div></li>');
      }
      var Ln = S.lineById(state, lg.lid); if (!Ln) return;
      var crowd = lg.load > 1 ? ' <span class="neg small">' + Math.round(lg.load * 100) + '% full at peak: some people get left behind</span>' : (lg.load > 0.85 ? ' <span class="muted small">busy, ' + Math.round(lg.load * 100) + '% full</span>' : '');
      rows.push('<li><span class="tico ride" style="background:' + Ln.color + '"></span><div><a href="#" data-act="gotoline" data-id="' + Ln.id + '"><b>' + lineName(Ln) + '</b></a><br>' + esc(sm.get(lg.ids[0]).name) + ' → <b>' + esc(sm.get(lg.ids[lg.ids.length - 1]).name) + '</b> <span class="muted small">' + (lg.ids.length - 1) + (lg.ids.length === 2 ? ' stop' : ' stops') + ', ' + fmtDist(lg.km * 1000) + ', ' + fmtMin(lg.min) + '</span>' + crowd + '</div></li>');
    });
    rows.push('<li><span class="tico walk">' + (T.walkOut > 2000 ? '🚕' : '🚶') + '</span><div>' + (T.walkOut > 2000 ? 'Goes the last ' + fmtDist(T.walkOut) + ' by taxi or local transport to ' : 'Walks ' + fmtDist(T.walkOut) + ' to ') + where + ' <span class="muted small">' + fmtMin(T.outMin) + '</span></div></li>');
    h += '<ol class="trip">' + rows.join('') + '</ol>';
    h += '<p class="muted small">The yellow dot is them. Picked the way the game picks trips: where people live, where the jobs are, and the quickest way over your network.</p>';
    h += '<div class="btnrow"><button type="button" class="btn primary" data-act="tripagain" data-id="' + T.from + '">Another passenger</button>' +
      '<button type="button" class="btn" data-act="tripkind" data-id="' + T.from + '" data-k="local">Everyday trip</button>' +
      '<button type="button" class="btn" data-act="tripkind" data-id="' + T.from + '" data-k="long">Long trip</button>' +
      '<button type="button" class="btn" data-act="tripstop" data-id="' + T.from + '">Back to the stop</button></div>';
    return h;
  }

  /* ---------- v86: city pages ---------- */
  var FLAG_OFF = 127397;
  function flagOf(cc) { return cc && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(cc.charCodeAt(0) + FLAG_OFF, cc.charCodeAt(1) + FLAG_OFF) : ''; }
  function cityKey(s) { return (s.cc || '') + '|' + (s.town || ''); }
  function cityList() {
    var st = state.stats || {}, near = st.near || {}, from = st.from || {}, to = st.to || {}, wait = st.waiting || {};
    var used = {}; state.lines.forEach(function (L) { if (L.stations.length >= 2) L.stations.forEach(function (id) { used[id] = 1; }); });
    var map0 = new Map();
    state.stations.forEach(function (s) {
      if (!used[s.id] || s.town === undefined || !s.town) return;
      var k = cityKey(s), c = map0.get(k);
      if (!c) map0.set(k, c = { key: k, town: s.town, cc: s.cc || '', country: s.country || '', stops: [], pop: 0, jobs: 0, from: 0, to: 0, wait: 0 });
      c.stops.push(s); var nr = near[s.id]; if (nr) { c.pop += nr[0]; c.jobs += nr[1]; }
      c.from += from[s.id] || 0; c.to += to[s.id] || 0; c.wait += wait[s.id] || 0;
    });
    var out = [], cityOf = {}; map0.forEach(function (c) { c.lines = []; c.stops.forEach(function (s) { cityOf[s.id] = c; }); out.push(c); });
    state.lines.forEach(function (L) {   // v168: one pass over the lines, not one for each city
      if (L.stations.length >= 2) L.stations.forEach(function (id) { var c = cityOf[id]; if (c && c.lines[c.lines.length - 1] !== L) c.lines.push(L); });
    });
    return out.sort(function (a, b) { return (b.from + b.to) - (a.from + a.to); });
  }
  function linesTabs(on) {   // v92: Lines and Cities are two tabs of the Lines button
    return '<div class="segrow"><button type="button" class="seg' + (on === 'lines' ? ' on' : '') + '" data-act="lines">Lines</button>' +
      '<button type="button" class="seg' + (on === 'cities' ? ' on' : '') + '" data-act="cities">Cities</button></div>';
  }
  function sheetCities() {
    var list = cityList(), q = (ui.cityQ || '').trim().toLowerCase();
    var onL = {}; state.lines.forEach(function (L) { if (L.stations.length >= 2) L.stations.forEach(function (id) { onL[id] = 1; }); });
    var nt = state.stations.filter(function (s) { return s.town === undefined && onL[s.id]; }).length;
    var h = head('Cities', list.length + (list.length === 1 ? ' place' : ' places') + ' with working stops');
    h += linesTabs('cities');
    if (nt) h += '<p class="muted small">' + (nameQueue.length || nameBusy ? 'Looking up the towns of ' + nt + ' stops, one a second (about ' + Math.max(1, Math.ceil(nt * 1.2 / 60)) + ' min). The list fills in as they arrive; you can keep playing.' : nt + ' stops have no town yet. <a href="#" data-act="lookuptowns">Look them up now</a>') + '</p>';
    h += '<input id="cityQ" class="search" type="search" placeholder="Find a city" value="' + esc(ui.cityQ || '') + '" autocomplete="off">';
    h += '<div class="citylist">' + list.filter(function (c) { return !q || c.town.toLowerCase().indexOf(q) >= 0 || c.country.toLowerCase().indexOf(q) >= 0; }).map(function (c) {
      var md = window.TGGoals && TGGoals.moodOf ? TGGoals.moodOf(state, c.key) : 50, hasReq = ((state.req && state.req.active) || []).some(function (r) { return r.city === c.key; });
      return '<button type="button" class="cityrow" data-act="city" data-key="' + esc(c.key) + '"><span class="flag">' + flagOf(c.cc) + '</span><span class="cname"><b>' + esc(c.town) + ' ' + moodFace(md) + (hasReq ? ' 🏛' : '') + '</b><span class="muted small">' +
        c.lines.length + (c.lines.length === 1 ? ' line' : ' lines') + ' · ' + c.stops.length + (c.stops.length === 1 ? ' stop' : ' stops') + '</span></span><span class="cnum"><b>' + num(c.from + c.to) + '</b><span class="muted small">trips / day</span></span></button>';
    }).join('') + '</div>';
    return h;
  }
  /* ---------- v161: map poster ----------
     A metro-style picture of one city's lines, drawn by js/poster.js in a worker. Nothing in the save changes. */
  var PO = { key: null, on: {}, dark: false, seed: 1, busy: false, part: 0, img: null, url: '', msg: '', seq: 0, w: null };
  var PO_LOCAL = { metro: 1, tram: 1, lightrail: 1, rail: 1, ferry: 1, bus: 1 };
  function posterCities() { return cityList().map(function (c) { c.pl = c.lines.filter(function (L) { return PO_LOCAL[L.mode]; }); return c; }).filter(function (c) { return c.pl.length; }).sort(function (a, b) { return b.pl.length - a.pl.length || b.stops.length - a.stops.length; }); }
  function posterStop() { if (PO.w && PO.busy) { PO.w.terminate(); PO.w = null; } PO.busy = false; PO.seq++; }
  function posterClear() { posterStop(); if (PO.w) { PO.w.terminate(); PO.w = null; } if (PO.url) URL.revokeObjectURL(PO.url); PO.url = ''; PO.img = null; PO.msg = ''; }
  function posterOpen(key) {
    var list = posterCities();
    if (!list.length) { toast('Build a local line first: the poster shows metro, tram, light rail, commuter rail, bus and ferry lines', 4000); return; }
    var c = list.find(function (x) { return x.key === key; }) || list[0];
    if (PO.key !== c.key || PO.game !== state.seed) {
      posterClear(); PO.key = c.key; PO.game = state.seed; PO.on = {}; PO.seed = 1;
      var rails = c.pl.filter(function (L) { return L.mode !== 'bus' && L.mode !== 'ferry'; }), sm = S.stationMap(state);
      (rails.length ? rails : c.pl).forEach(function (L) {   // buses, ferries and trains that run far out of town start unticked
        if (L.mode === 'rail') { var mid = c.stops[0], far = L.stations.some(function (id) { var q = sm.get(id); return Math.hypot(q.x - mid.x, q.y - mid.y) * S.mScale(state, mid.y) > 70000; }); if (far && rails.length > 1) return; }
        PO.on[L.id] = 1;
      });
    }
    ui.sheet = 'poster'; ui.selLine = null; ui.selStation = null; renderSheet(); renderDock(); $('sheet').scrollTop = 0;
  }
  function sheetPoster() {
    var list = posterCities(), c = list.find(function (x) { return x.key === PO.key; }), h = head('Map poster', 'Your lines as a metro map, to download');
    if (!c) return h + '<p class="muted">No local lines here any more.</p>';
    h += '<label class="fld small"><span class="muted">City</span><select id="posterCity">' + list.slice(0, 80).map(function (x) { return '<option value="' + esc(x.key) + '"' + (x === c ? ' selected' : '') + '>' + esc(x.town) + (x.country ? ', ' + esc(x.country) : '') + ' (' + x.pl.length + ')</option>'; }).join('') + '</select></label>';
    if (PO.url) h += '<a href="' + PO.url + '" target="_blank" rel="noopener"><img class="posterimg" src="' + PO.url + '" alt="Map poster of ' + esc(c.town) + '"></a>';
    if (PO.busy) h += '<div class="muted small">Drawing the map, up to 15 seconds. You can keep playing.</div><span class="bar"><span id="posterBar" style="width:' + Math.round(5 + PO.part * 95) + '%;background:#6FD08C"></span></span>';
    if (PO.msg) h += '<p class="small neg">' + esc(PO.msg) + '</p>';
    var n = c.pl.filter(function (L) { return PO.on[L.id]; }).length;
    if (PO.url && !PO.busy) h += '<button type="button" class="btn big primary" data-act="postersave">Download picture</button><div class="btnrow"><button type="button" class="btn" data-act="postershuffle">Try another layout</button></div>';
    h += '<div class="segrow"><button type="button" class="seg' + (PO.dark ? '' : ' on') + '" data-act="posterdark" data-id="0">Light</button><button type="button" class="seg' + (PO.dark ? ' on' : '') + '" data-act="posterdark" data-id="1">Dark</button></div>';
    if (!PO.url || PO.stale) h += '<button type="button" class="btn big primary" data-act="postermake"' + (n && !PO.busy ? '' : ' disabled') + '>' + (PO.busy ? 'Drawing…' : n ? 'Draw the map' : 'Tick at least one line') + '</button>';
    h += '<div class="muted small"><b>Lines on the map</b></div><div class="togglelist">' + c.pl.map(function (L) { return '<label class="posterline"><input type="checkbox" data-poster="' + L.id + '"' + (PO.on[L.id] ? ' checked' : '') + '><span class="dot" style="background:' + L.color + '"></span><span>' + lineName(L) + '</span></label>'; }).join('') + '</div>';
    return h;
  }
  function posterMake() {
    var c = posterCities().find(function (x) { return x.key === PO.key; }); if (!c || PO.busy) return;
    var ls = c.pl.filter(function (L) { return PO.on[L.id]; }); if (!ls.length) return;
    var sm = S.stationMap(state), used = {}, rail = {};
    ls.forEach(function (L) { L.stations.forEach(function (id) { used[id] = 1; if (L.mode !== 'bus') rail[id] = 1; }); });
    posterStop(); var seq = PO.seq; PO.busy = true; PO.part = 0; PO.msg = ''; PO.stale = false;
    var fail = function (m) { if (seq !== PO.seq) return; posterStop(); PO.stale = true; PO.msg = m; if (ui.sheet === 'poster') renderSheet(); };
    try { PO.w = PO.w || new Worker('js/poster.js'); } catch (e) { fail('This browser could not start the drawing.'); return; }
    PO.w.onerror = function () { fail('The map could not be drawn. Reload the page and try again.'); };
    PO.w.onmessage = function (ev) {
      var d = ev.data; if (d.seq !== PO.seq) return;
      if (d.part !== undefined) { PO.part = d.part; var b = $('posterBar'); if (b) b.style.width = Math.round(5 + d.part * 95) + '%'; return; }
      if (d.error || !d.out) { fail('The map could not be drawn' + (d.error ? ' (' + d.error + ')' : '') + '.'); return; }
      posterPng(d.out).then(function (blob) {
        if (seq !== PO.seq) return;
        PO.busy = false; if (PO.url) URL.revokeObjectURL(PO.url);   // the worker stays, with its layout, so light and dark switch at once
        PO.img = blob; PO.url = URL.createObjectURL(blob); PO.name = c.town; if (ui.sheet === 'poster') renderSheet(); else toast('Your map poster of ' + c.town + ' is ready: Menu › Map poster', 4000);
      }, function () { fail('The picture is too big for this browser. Untick a few lines and try again.'); });
    };
    PO.w.postMessage({ seq: seq, title: c.town, sub: 'day ' + state.day, dark: PO.dark, seed: PO.seed, ms: 9000,
      lines: ls.map(function (L) { return { id: L.id, fam: L.branchOf || L.id, name: lineRaw(L).replace(/^\[[^\]]*\]\s*/, ''), color: L.color, stations: L.stations.slice() }; }),
      stations: Object.keys(used).map(function (id) { var q = sm.get(+id); return { id: q.id, name: cutName(q.name, 28), x: q.x, y: q.y, r: rail[id] ? 1 : 0 }; }),
      walks: ((state.stats && state.stats.walk) || []).filter(function (w) { return used[w.a] && used[w.b]; }) });
    if (ui.sheet === 'poster') renderSheet();
  }
  function posterPng(o) {   // SVG text -> PNG, as sharp as phones allow (about 16 million pixels)
    return new Promise(function (ok, no) {
      var im = new Image(), u = URL.createObjectURL(new Blob([o.svg], { type: 'image/svg+xml;charset=utf-8' })), k = Math.min(2, Math.sqrt(16e6 / (o.w * o.h)));
      im.onload = function () {
        try {
          var cv = document.createElement('canvas'); cv.width = Math.floor(o.w * k); cv.height = Math.floor(o.h * k);
          cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height); URL.revokeObjectURL(u);
          cv.toBlob(function (b) { cv.width = cv.height = 0; if (b) ok(b); else no(); }, 'image/png');
        } catch (e) { no(e); }
      };
      im.onerror = function () { URL.revokeObjectURL(u); no(); };
      im.src = u;
    });
  }
  function posterSave() {
    if (!PO.url) return;
    var a = document.createElement('a'); a.href = PO.url; a.download = 'map-' + (PO.name || 'city').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-') + '-day-' + state.day + (PO.dark ? '-dark' : '') + '.png';
    document.body.appendChild(a); a.click(); a.remove(); toast('Map poster downloaded');
  }

  function sheetCity() {
    var c = cityList().find(function (x) { return x.key === ui.cityKey; });
    if (!c) return head('City', 'No working stops here any more', 'cities');
    var st = state.stats || { lines: {} };
    var mood = window.TGGoals && TGGoals.moodOf ? TGGoals.moodOf(state, c.key) : 50;
    var h = head(flagOf(c.cc) + ' ' + esc(c.town), esc(c.country || '') + ' · council mood ' + moodFace(mood) + ' ' + mood + '/100', 'cities');
    var myReq = ((state.req && state.req.active) || []).filter(function (r) { return r.city === c.key; });
    if (myReq.length) h += '<p class="small">🏛 <b>' + reqTitle(myReq[0]) + '</b> <a href="#" data-act="reqshow" data-id="' + myReq[0].id + '">Show on map</a> · <a href="#" data-act="reqtab">all requests</a></p>';
    var myHist = ((state.req && state.req.hist) || []).filter(function (r) { return r.city === c.key; });
    h += '<div class="stats"><div><b>' + num(c.pop) + '</b><span>residents near your stops</span></div><div><b>' + num(c.jobs) + '</b><span>jobs near your stops</span></div>' +
      '<div><b>' + num(c.from) + '</b><span>trips by people living here</span></div><div><b>' + num(c.to) + '</b><span>trips coming here</span></div>' +
      '<div><b>' + c.stops.length + '</b><span>stops</span></div><div><b>' + num(c.wait) + '</b><span>left behind / day</span></div></div>';
    var modes = {}; c.lines.forEach(function (L) { modes[L.mode] = (modes[L.mode] || 0) + 1; });
    h += '<p class="muted small">' + Object.keys(modes).map(function (m) { return modes[m] + ' ' + MODES[m].name.toLowerCase(); }).join(' · ') + '</p>';
    var lines = c.lines.slice().sort(function (a, b) { return ((st.lines[b.id] || {}).riders || 0) - ((st.lines[a.id] || {}).riders || 0); });
    h += '<div class="muted small"><b>Lines</b> (busiest first)</div><div class="citylist">' + lines.map(function (L) {
      var ls = st.lines[L.id] || { riders: 0, profit: 0 };
      return '<button type="button" class="cityrow" data-act="gotoline" data-id="' + L.id + '"><span class="dot" style="background:' + L.color + '"></span><span class="cname"><b>' + lineName(L) + '</b><span class="muted small">' + MODES[L.mode].name + (L.branchOf ? ' branch' : '') + ' · ' + S.stopCount(L) + ' stops</span></span><span class="cnum"><b>' + num(ls.riders) + '</b><span class="small">' + profitHtml(ls.profit) + '</span></span></button>';
    }).join('') + '</div>';
    var busy = c.stops.map(function (s) { return { s: s, n: ((st.from || {})[s.id] || 0) + ((st.to || {})[s.id] || 0) }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5);
    h += '<div class="muted small"><b>Busiest stops</b></div><div class="citylist">' + busy.map(function (o) {
      return '<button type="button" class="cityrow" data-act="gostop" data-id="' + o.s.id + '"><span class="cname"><b>' + esc(o.s.name) + '</b></span><span class="cnum"><b>' + num(o.n) + '</b><span class="muted small">trips start or end</span></span></button>';
    }).join('') + '</div>';
    var lms = []; (state.landmarks || []).forEach(function (l) {
      var d = TGOsm.LANDMARK[l.kind]; if (!d) return;
      for (var i = 0; i < c.stops.length; i++) { var s0 = c.stops[i]; if (Math.hypot(l.x - s0.x, l.y - s0.y) * S.mScale(state, s0.y) <= ((window.TGGoals && TGGoals.LM_M) || 500)) { lms.push(d.icon + ' ' + esc(l.name)); break; } }
    });
    if (lms.length) h += '<p class="muted small"><b>Landmarks served (' + lms.length + ')</b>: ' + lms.slice(0, 12).join(' · ') + (lms.length > 12 ? ' and ' + (lms.length - 12) + ' more' : '') + '</p>';
    h += reqHistHtml(myHist, 20, false);
    h += '<div class="btnrow"><button type="button" class="btn primary" data-act="cityshow">Show on map</button>' + (c.lines.some(function (L) { return PO_LOCAL[L.mode]; }) ? '<button type="button" class="btn" data-act="poster" data-key="' + esc(c.key) + '">Map poster</button>' : '') + '</div>';
    return h;
  }

  /* ---------- v86: undo ----------
     After every change the game remembers how the stations and lines looked before it, and what it cost.
     Undo puts them back and gives the money back (vehicles at full price). Station names found since are kept. */
  var undo = { stack: [], cur: null, mark: 0, redo: [] };   // v130: redo, for an undo pressed by mistake
  function undoSig() {
    return JSON.stringify([state.stations.map(function (s) { return s.id + '@' + Math.round(s.x * 10) + ',' + Math.round(s.y * 10); }), state.lines.map(function (L) {   // v144: positions too, so a moved station can be undone
      return [L.id, L.stations, L.flips, L.vehicles, L.tier || 0, L.mode, L.color, L.autoNamed ? '' : (L.name || ''), L.branchOf || 0];
    })]);
  }
  /* v142: a yes/no question with buttons that say what they do (the browser's own box only offers OK and Cancel) */
  function ask(html, yes, no, onYes, good) {   // v160: good = a normal button, not a red one
    var bg = document.createElement('div'); bg.className = 'askbg';
    bg.innerHTML = '<div class="askbox" role="dialog" aria-modal="true"><div>' + html + '</div><div class="lrow"><button type="button" class="btn" data-a="no">' + esc(no) + '</button><button type="button" class="btn ' + (good ? 'primary' : 'danger') + '" data-a="yes">' + esc(yes) + '</button></div></div>';
    function close() { bg.remove(); document.removeEventListener('keydown', key); }
    function key(e) { if (e.key === 'Escape') close(); }
    bg.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-a');
      if (a === 'yes') { close(); onYes(); } else if (a === 'no' || e.target === bg) close();
    });
    document.addEventListener('keydown', key);
    document.body.appendChild(bg);
    bg.querySelector('[data-a="no"]').focus();
  }
  function undoSnap(sig) { return { sig: sig, stations: JSON.parse(JSON.stringify(state.stations)), lines: JSON.parse(JSON.stringify(state.lines)), lineCount: state.lineCount }; }
  function undoReset() { undo.stack = []; undo.redo = []; undo.cur = state ? undoSnap(undoSig()) : null; undo.mark = state ? state.balance : 0; }
  function undoLabel(a, b) {
    var la = {}, lb = {}; a.lines.forEach(function (L) { la[L.id] = L; }); b.lines.forEach(function (L) { lb[L.id] = L; });
    var nm = function (L) { return lineRaw(L); };
    for (var id in lb) if (!la[id]) return lb[id].branchOf ? 'New branch ' + nm(lb[id]) : 'New line';
    for (var id2 in la) if (!lb[id2]) return 'Deleted ' + nm(la[id2]);
    var nv = 0; for (var id4 in lb) if (la[id4].vehicles !== lb[id4].vehicles) nv++;
    if (nv > 1) return 'Vehicles on ' + nv + ' lines';   // v160: Fix crowding
    for (var id3 in lb) {
      var A = la[id3], B = lb[id3];
      if (A.stations.length < B.stations.length) return 'Stop added to ' + nm(B);
      if (A.stations.length > B.stations.length) return 'Stop removed from ' + nm(B);
      if (A.vehicles !== B.vehicles && (A.tier || 0) === (B.tier || 0)) return 'Vehicles on ' + nm(B) + ': ' + A.vehicles + ' → ' + B.vehicles;
      if ((A.tier || 0) !== (B.tier || 0)) return 'Vehicle type on ' + nm(B);
      if (A.color !== B.color) return 'Colour of ' + nm(B);
      if ((A.autoNamed ? '' : A.name || '') !== (B.autoNamed ? '' : B.name || '')) return 'Renamed ' + nm(B);
      if (JSON.stringify(A.stations) !== JSON.stringify(B.stations)) return 'Reversed or rearranged ' + nm(B);
      if (JSON.stringify(A.flips) !== JSON.stringify(B.flips)) return 'Bend on ' + nm(B);
      if ((A.branchOf || 0) !== (B.branchOf || 0)) return 'Branch change on ' + nm(B);
    }
    if (a.stations.length === b.stations.length) {   // v144
      for (var si = 0; si < a.stations.length; si++) { var sa = a.stations[si], sb = b.stations[si]; if (sa.id === sb.id && (Math.abs(sa.x - sb.x) > 0.05 || Math.abs(sa.y - sb.y) > 0.05)) return 'Moved ' + sb.name; }
    }
    if (a.stations.length < b.stations.length) return 'New station';
    if (a.stations.length > b.stations.length) return 'Removed station';
    return 'Change';
  }
  function undoTrack() {
    if (!state || ui.undoing) return;
    var sig = undoSig();
    if (!undo.cur) { undoReset(); return; }
    if (sig === undo.cur.sig) { undo.mark = state.balance; return; }
    var now = undoSnap(sig);
    undo.stack.push({ snap: undo.cur, cost: undo.mark - state.balance, label: undoLabel(undo.cur, now) });
    if (undo.stack.length > 30) undo.stack.shift();
    undo.redo = [];   // a new change: what was undone can't be redone any more
    undo.cur = now; undo.mark = state.balance;
    showUndo(true);
  }
  function undoMark() { if (state) undo.mark = state.balance; }   // money that came in or went out for other reasons (a new day, a goal) is not part of the next change
  // v130: Undo and Redo stay under the top bar while there is something to undo or redo; what they would undo is shown for 9 s after a change
  function showUndo(fresh) {
    var b = $('undoBtn'), r = $('redoBtn'); if (!b) return;
    var top = undo.stack[undo.stack.length - 1], rtop = undo.redo[undo.redo.length - 1];
    if (fresh) { ui.undoLong = true; clearTimeout(ui.undoTimer); ui.undoTimer = setTimeout(function () { ui.undoLong = false; showUndo(); }, 9000); }
    if (!top || !state) b.className = 'undobtn hidden';
    else { b.innerHTML = '↶ Undo' + (ui.undoLong ? ' <span>' + esc(top.label) + '</span>' : ''); b.title = 'Undo: ' + top.label; b.className = 'undobtn'; }
    if (!r) return;
    if (!rtop || !state) r.className = 'undobtn hidden';
    else { r.innerHTML = '↷ Redo' + (ui.undoLong ? ' <span>' + esc(rtop.label) + '</span>' : ''); r.title = 'Redo: ' + rtop.label; r.className = 'undobtn'; }
  }
  function undoRestore(snap) {   // put stations and lines back as in snap (keeping names found since)
    // v170: while you build a line, Undo and Redo keep you building it, as long as the line is still there
    if (ui.editing && !snap.lines.some(function (L) { return L.id === ui.editing; })) { ui.editing = null; ui.insertMode = false; }
    ui.hover = null;
    var curS = S.stationMap(state);
    state.stations = snap.stations.map(function (s) {
      var c = curS.get(s.id); if (!c) return JSON.parse(JSON.stringify(s));
      c.x = s.x; c.y = s.y;   // v158: and its place: undoing a move left the station where it had been moved to
      return c;
    });
    state.lines = JSON.parse(JSON.stringify(snap.lines));
    state.lineCount = snap.lineCount;
  }
  function undoAfter() {
    if (ui.selLine && !S.lineById(state, ui.selLine)) { ui.selLine = null; if (ui.sheet === 'line' || ui.sheet === 'branch') ui.sheet = 'none'; }
    if (ui.selStation && !S.stationMap(state).get(ui.selStation)) { ui.selStation = null; if (ui.sheet === 'station') ui.sheet = 'none'; }
    ui.branchPick = null; ui.movingStation = null; ui.trip = null; if (ui.sheet === 'trip') ui.sheet = 'none';
    undo.cur = undoSnap(undoSig()); undo.mark = state.balance;
    ui.undoing = true; afterChange(); ui.undoing = false;
    renderDock();
  }
  function doRedo() {
    flushTrack();
    var r = undo.redo.pop(); if (!r || !state) { toast('Nothing to redo'); return; }
    undo.stack.push({ snap: undo.cur, cost: r.cost, label: r.label });
    undoRestore(r.snap);
    state.balance -= r.cost;   // the change costs again what undoing it gave back
    undoAfter();
    toast('Redone: ' + r.label + (Math.abs(r.cost) >= 1 ? (r.cost > 0 ? ' (' + fmt(r.cost) + ')' : ' (' + fmt(-r.cost) + ' back)') : ''), 3500);
    showUndo(true);
  }
  function doUndo() {
    flushTrack();
    var e = undo.stack.pop(); if (!e || !state) { toast('Nothing to undo'); return; }
    undo.redo.push({ snap: undo.cur, cost: e.cost, label: e.label });   // v130: so it can be redone
    undoRestore(e.snap);
    state.balance += e.cost;
    undoAfter();
    toast('Undone: ' + e.label + (Math.abs(e.cost) >= 1 ? (e.cost > 0 ? ' (' + fmt(e.cost) + ' back)' : ' (' + fmt(-e.cost) + ' paid back)') : ''), 3500);
    showUndo(true);
  }

  function renderSheet() {
    var el = $('sheet');
    if (ui.renaming && ui.sheet === 'line' && document.activeElement && document.activeElement.id === 'lineNameInput') return;
    if (ui.sheet === 'line' && document.activeElement && (document.activeElement.id === 'vehInput' || document.activeElement.id === 'lineColorInput')) return;
    if (ui.renamingStation && ui.sheet === 'station' && document.activeElement && document.activeElement.id === 'stationNameInput') return;
    if (ui.sheet === 'search' && document.activeElement && document.activeElement.id === 'searchInput') return;
    if (ui.sheet === 'cities' && document.activeElement && document.activeElement.id === 'cityQ') return;
    if (!state || ui.sheet === 'none' || (ui.editing && ui.sheet !== 'search')) { el.className = 'sheet hidden'; el.innerHTML = ''; return; }
    el.className = 'sheet';
    var html = '';
    if (ui.sheet === 'lines') html = sheetLines();
    else if (ui.sheet === 'line') html = sheetLine();
    else if (ui.sheet === 'station') html = sheetStation();
    else if (ui.sheet === 'newline') html = sheetNewLine();
    else if (ui.sheet === 'save') html = sheetSave();
    else if (ui.sheet === 'stats') html = sheetStats();
    else if (ui.sheet === 'goals') html = sheetGoals();
    else if (ui.sheet === 'search') html = sheetSearch();
    else if (ui.sheet === 'branch') html = sheetBranch();
    else if (ui.sheet === 'trip') html = sheetTrip();
    else if (ui.sheet === 'cities') html = sheetCities();
    else if (ui.sheet === 'city') html = sheetCity();
    else if (ui.sheet === 'poster') html = sheetPoster();
    el.innerHTML = html;
    if (ui.sheet === 'search' && ui.search && ui.search.focus) { ui.search.focus = false; var si0 = $('searchInput'); if (si0) { si0.focus(); si0.select(); } }
  }

  /* ---------- v76: find a place on the map ---------- */
  function openSearch() {
    if (!state) return;
    if (ui.sheet !== 'search') ui.prevSheet = ui.sheet;
    ui.search = ui.search || { q: '', results: null, busy: false, msg: '' };
    ui.search.focus = true;
    ui.sheet = 'search'; renderSheet(); renderDock();
  }
  function closeSearch() { ui.sheet = ui.editing ? 'none' : (ui.prevSheet && ui.prevSheet !== 'search' ? ui.prevSheet : 'none'); renderSheet(); renderDock(); }
  function runSearch(q) {
    q = (q || '').trim(); if (!q) return;
    var S0 = ui.search; S0.q = q; S0.busy = true; S0.msg = ''; S0.results = null; renderSheetForce();
    var b = map.getBounds(), vb = [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map(function (v) { return v.toFixed(4); }).join(',');
    fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&accept-language=en&limit=8&addressdetails=1&viewbox=' + vb + '&q=' + encodeURIComponent(q))
      .then(function (r) { if (!r.ok) throw new Error('status ' + r.status); return r.json(); })
      .then(function (list) { S0.results = list || []; if (!S0.results.length) S0.msg = 'Nothing found for "' + q + '". Try adding the town or country.'; })
      .catch(function (e) { S0.msg = 'Search did not answer (' + ((e && e.message) || 'no connection') + '). Try again in a moment.'; })
      .then(function () { S0.busy = false; renderSheetForce(); });
  }
  function renderSheetForce() { var ae = document.activeElement; if (ae && ae.id === 'searchInput') ae.blur(); renderSheet(); }
  function placeLabel(r) {
    var a = r.address || {}, where = a.city || a.town || a.village || a.suburb || a.county || a.state || '', ctry = a.country || '';
    var kind = String(r.type || r.category || '').replace(/_/g, ' ');
    return { title: r.name || (r.display_name || '').split(',')[0], sub: [kind, where, ctry].filter(function (x, i, arr) { return x && arr.indexOf(x) === i; }).join(' · ') };
  }
  function sheetSearch() {
    var S0 = ui.search || { q: '' }, L0 = ui.editing ? S.lineById(state, ui.editing) : null;
    var h = head('Find a place', L0 ? 'Adding stops to ' + lineName(L0) + ': pick a result to add it as a stop' : 'Search for a station, street, landmark or town');
    h += '<div class="renamerow"><input id="searchInput" type="search" placeholder="For example Coimbra-B or Croke Park" value="' + esc(S0.q || '') + '" autocomplete="off" enterkeyhint="search">' +
      '<button type="button" class="btn primary" data-act="dosearch">Search</button></div>';
    if (S0.busy) h += '<p class="muted small">Searching…</p>';
    if (S0.msg) h += '<p class="muted small">' + esc(S0.msg) + '</p>';
    if (S0.results && S0.results.length) {
      h += '<div class="sresults">';
      S0.results.forEach(function (r, i) {
        var lb = placeLabel(r);
        h += '<div class="sres"><span><b>' + esc(lb.title) + '</b><br><span class="muted small">' + esc(lb.sub) + '</span></span><div class="btnrow">' +
          '<button type="button" class="btn small" data-act="sgo" data-id="' + i + '">Show on map</button>' +
          (L0 ? '<button type="button" class="btn small primary" data-act="sadd" data-id="' + i + '">Add as stop</button>' : '') + '</div></div>';
      });
      h += '</div><p class="muted small">Search by OpenStreetMap Nominatim.</p>';
    }
    return h;
  }
  function searchGo(r, zoomTo) {
    map.setView([+r.lat, +r.lon], Math.max(map.getZoom(), zoomTo || 15), { animate: true });
  }
  function searchAdd(r) {
    var L0 = S.lineById(state, ui.editing); if (!L0) return;
    var g = projFn(+r.lat, +r.lon), sm = S.stationMap(state), hit = null, best = Infinity;
    state.stations.forEach(function (s0) { var d = Math.hypot(s0.x - g.x, s0.y - g.y) * S.mScale(state, g.y); if (d < 60 && d < best) { best = d; hit = s0; } });
    var n0 = state.stations.length, lb = placeLabel(r);
    searchGo(r, 14);
    editTap(g, hit);
    if (state.stations.length > n0) {   // a new stop was made: name it after the place found (a real-stop lookup may still refine it)
      var ns = state.stations[state.stations.length - 1];
      if (/station|halt|stop|platform|terminal|aerodrome|airport/i.test((r.type || '') + ' ' + (r.category || '') + ' ' + (r.class || ''))) { ns.name = cutName(lb.title, NAME_MAX); ns.named = true; ns.real = true; }
    }
    ui.sheet = 'none'; renderSheet();
  }

  function sheetBranch() {
    var L0 = S.lineById(state, ui.branchPick), sm = S.stationMap(state), at = sm.get(ui.branchAt);
    if (!L0 || !at) { ui.branchPick = null; return ''; }
    var a = sm.get(L0.stations[0]), z = sm.get(L0.stations[L0.stations.length - 1]);
    var h = head('New branch from ' + esc(at.name), 'Which part of ' + lineName(L0) + ' should the branch trains also run along?');
    h += '<div class="sresults">' +
      '<button type="button" class="tier" data-act="branchkeep" data-id="start"><b>Towards ' + esc(a.name) + '</b><span class="muted small">Branch trains run ' + esc(a.name) + ' – ' + esc(at.name) + ', then along the new branch</span></button>' +
      '<button type="button" class="tier" data-act="branchkeep" data-id="end"><b>Towards ' + esc(z.name) + '</b><span class="muted small">Branch trains run ' + esc(z.name) + ' – ' + esc(at.name) + ', then along the new branch</span></button>' +
      '</div><p class="muted small">The branch is a line of its own with its own vehicles (2 to start), in the same colour. The shared part costs nothing extra.</p>' +
      '<div class="btnrow"><button type="button" class="btn" data-act="branchcancel">Cancel</button></div>';
    return h;
  }
  function head(title, sub, back) {
    return '<div class="shead">' + (back ? '<button type="button" class="iconbtn" data-act="' + back + '" aria-label="Back">‹</button>' : '') +
      '<div class="stitle"><h2>' + title + '</h2>' + (sub ? '<div class="muted">' + sub + '</div>' : '') + '</div>' +
      '<button type="button" class="iconbtn" data-act="close" aria-label="Close">' + ICON.close + '</button></div>';
  }

  function clockTime(t) { var d = new Date(t); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  function toggleRow(key, label, hint, on, modeKey) {
    return '<button type="button" class="toggle" data-act="set" data-key="' + key + '"' + (modeKey ? ' data-mode="' + modeKey + '"' : '') + ' aria-pressed="' + on + '">' +
      '<span class="tgtxt"><b>' + label + '</b>' + (hint ? '<span class="muted small">' + hint + '</span>' : '') + '</span><span class="sw"><i></i></span></button>';
  }
  /* ---- scaling back cities that grew without a ceiling (saves from before v50) ---- */
  function chunkStats() {
    var g = {};
    state.blocks.forEach(function (b) {
      var ll = map.unproject(L.point(centerPx.x + b.x, centerPx.y + b.y), Z), k = TGOsm.chunkAt(ll.lat, ll.lng);
      var r = g[k] || (g[k] = { n: 0, pop: 0, jobs: 0 }); r.n++; r.pop += b.pop; r.jobs += b.jobs;
    });
    return g;
  }
  function median(a) { a = a.slice().sort(function (x, y) { return x - y; }); return a.length ? a[Math.floor(a.length / 2)] : 0; }
  /* An area that has not grown much has about 50 to 150 people per block. A map area whose blocks average more than one and a half times the typical
   * area is scaled down to that level (homes and jobs separately), keeping its shape. Areas at or below it are left alone. */
  function rebalancePlan() {
    var g = chunkStats(), keys = Object.keys(g).filter(function (k) { return g[k].n >= 3; });
    var tp = Math.max(150, 1.5 * median(keys.map(function (k) { return g[k].pop / g[k].n; })));
    var tj = Math.max(40, 1.5 * median(keys.map(function (k) { return g[k].jobs / g[k].n; })));
    var fp = {}, fj = {}, hit = 0, p0 = 0, p1 = 0;
    keys.forEach(function (k) {
      var r = g[k], ap = r.pop / r.n, aj = r.jobs / r.n;
      fp[k] = ap > tp ? tp / ap : 1; fj[k] = aj > tj ? tj / aj : 1;
      if (fp[k] < 1 || fj[k] < 1) hit++;
      p0 += r.pop; p1 += r.pop * fp[k];
    });
    return { fp: fp, fj: fj, areas: hit, before: p0, after: p1, tp: tp, tj: tj };
  }
  function rebalanceHtml() {
    if (!state || !state.blocks || state.source !== 'osm' || !window.TGOsm || state.rb || !(state.legacy || !state.gv)) return '';
    var plan = rebalancePlan();
    if (!plan.areas) return '';
    return '<div class="mapdata"><b>Cities that grew too big</b>' +
      '<span class="muted small">Before v50 homes and jobs grew without a limit, so old cities can be far bigger than real life. ' + plan.areas + ' map areas are well above a typical size. ' +
      'Scaling them back would take residents on your map from ' + num(Math.round(plan.before)) + ' to about ' + num(Math.round(plan.after)) + '. Earnings will drop. Make a backup first.</span>' +
      '<button type="button" class="btn" data-act="rebalance">Scale them back</button></div>';
  }
  function rebalanceNow() {
    var plan = rebalancePlan();
    if (!window.confirm('Scale back ' + plan.areas + ' oversized map areas? Residents on the map go from ' + num(Math.round(plan.before)) + ' to about ' + num(Math.round(plan.after)) + '. This cannot be undone (a backup file first is a good idea).')) return;
    state.blocks.forEach(function (b) {
      var ll = map.unproject(L.point(centerPx.x + b.x, centerPx.y + b.y), Z), k = TGOsm.chunkAt(ll.lat, ll.lng);
      if (plan.fp[k] !== undefined) { b.pop *= plan.fp[k]; b.jobs *= plan.fj[k]; }
      if (b.cap === undefined || (b.cap === 0 && b.jcap === 0)) { b.cap = b.pop * BAL.growthCap; b.jcap = b.jobs * BAL.growthCap; }   // blocks start growing again, up to 4x their new size
    });
    state.rb = 1; state.rbg = 1; blocksChanged();
    if (!state.gv) { state.gv = 2; state.legacy = 1; }   // done before any day has passed since the update: do not freeze everything on the next day
    afterChange(); renderSheet();
    save();   // v158: homes are only in the full save
    toast('Scaled back ' + plan.areas + ' areas');
  }

  function viewSettingsHtml() {
    var v = ui.view;
    var h = '<div class="muted small"><b>Show on the map</b></div><div class="togglelist">' +
      toggleRow('demand', 'Homes and jobs', 'Orange and blue blobs', ui.showDemand) +
      toggleRow('chunks', 'Loaded areas', 'Dashed outlines and darkened areas', v.chunks) +
      toggleRow('waiting', 'Waiting passengers', 'Orange dots around stations', v.waiting) +
      toggleRow('names', 'Station names', 'Shown when zoomed in', v.names) +
      toggleRow('vehicles', 'Vehicles', 'The moving buses, trains and so on', v.vehicles) +
      toggleRow('markers', 'Goals and events', 'Gold goal rings, green rush rings, closures', v.markers) +
      toggleRow('landmarks', 'Landmarks', 'Stadiums, sights, museums, universities, hospitals', v.landmarks) +
      '</div><div class="muted small"><b>Drawing</b></div><div class="togglelist">' +
      toggleRow('smooth', 'Smooth (lower resolution)', (window.devicePixelRatio || 1) > 1 ? 'Your screen is sharp (Retina): the map is drawn at ' + (window.devicePixelRatio || 1) + 'x. On, it is drawn at 1x: a little softer, much less work, smoother on laptops' : 'Your screen is already drawn at 1x, so this changes nothing here', !!v.smooth) +
      '</div>' + (getTileKey() ? '' : '<div class="muted small"><b>Street map brightness</b></div><div class="segrow">' + ['Dark', 'Bright', 'Extra bright'].map(function (n, i) { return '<button type="button" class="seg' + (v.bright === i ? ' on' : '') + '" data-act="mapbright" data-id="' + i + '">' + n + '</button>'; }).join('') + '</div>') +
      '<div class="muted small"><b>Building</b></div><div class="togglelist">' +
      toggleRow('snap', 'Use real stops', 'A new stop moves onto the nearest real station or stop and takes its name', v.snap) +
      '</div>' + (state.source === 'osm' ? (realAll ? '<div class="muted small">Real stops for all stops: ' + realAll.done + ' of ' + realAll.total + ' areas done, ' + realAll.named + ' renamed, ' + realAll.moved + ' moved…</div>'
        : '<button type="button" class="btn" data-act="realall">Use real stops for all my stops</button><div class="muted small">Renames your stops after the real stop or station nearby and moves them onto it where the spacing allows. Names you typed yourself are kept.</div>') : '');
    var present = S.MODE_ORDER.filter(function (k) { return state.lines.some(function (L) { return L.mode === k; }); });
    if (present.length > 1) {
      h += '<div class="muted small"><b>Lines by mode</b> (hidden lines still run and earn money)</div><div class="togglelist">';
      present.forEach(function (k) { h += toggleRow('mode', MODES[k].name + ' lines', '', !v.hide[k], k); });
      h += '</div>';
    }
    return h;
  }
  function sheetSave() {
    var h = head('Menu', 'Autosave is on. ' + (ui.lastSaved ? 'Last saved at ' + clockTime(ui.lastSaved) + '.' : 'Saving…'));
    var ut = undo.stack[undo.stack.length - 1];
    var rt = undo.redo[undo.redo.length - 1];   // v130
    h += '<div class="btnrow"><button type="button" class="btn" data-act="undo"' + (ut ? '' : ' disabled') + '>↶ Undo' + (ut ? ': ' + esc(ut.label) : ' (nothing to undo)') + '</button></div>' +
      (rt ? '<div class="btnrow"><button type="button" class="btn" data-act="redo">↷ Redo: ' + esc(rt.label) + '</button></div>' : '') + (undo.stack.length > 1 ? '<p class="muted small">' + undo.stack.length + ' changes can be undone, newest first. Undo works for building and changing lines and stations since the game was opened.</p>' : '');
    h += '<button type="button" class="btn big" data-act="poster">🗺 Map poster</button>';
    h += mapDataHtml();
    h += rebalanceHtml();
    h += viewSettingsHtml();
    h += '<div class="muted small"><b>Save and backup</b></div>';
    h += '<button type="button" class="btn big primary" data-act="export">Download backup file</button>' +
      '<button type="button" class="btn big" data-act="import">Load backup file…</button>' +
      '<div class="muted small">A backup file lets you keep a copy or move the game to another device. Loading one replaces the game you are playing now.</div>' +
      '<button type="button" class="btn big" data-act="menu">Back to start screen</button>' +
      '<div class="muted small">Your game is saved first. Pick Continue to come back to it, or start a new game (a new game replaces the saved one).</div>';
    if (ui.snaps && ui.snaps.length) {
      h += '<div class="muted small"><b>Older autosaves</b> (every few minutes)</div>';
      ui.snaps.forEach(function (e) {
        h += '<button type="button" class="btn big" data-act="snap" data-slot="' + e.slot + '">Day ' + e.day + ' · saved at ' + clockTime(e.at) + '</button>';
      });
    }
    return h;
  }

  /* ---------- backup files ---------- */
  /* ---------- v82: smaller saves ----------
     Homes/jobs blocks and landmarks are stored as short lists with sensible rounding instead of objects with 16-digit numbers
     (a day-1173 save: 19 MB to about 6 MB). Backups are also gzip-compressed (.json.gz, about 2 MB). Old saves still load. */
  function r1(v) { return Math.round(v * 10) / 10; }
  function packData(data) {
    var st = data.state, out = {}, k;
    for (k in data) if (k !== 'state') out[k] = data[k];
    var ps = {};
    for (k in st) if (k !== 'blocks' && k !== 'landmarks') ps[k] = st[k];
    ps.pk = 1;
    ps.bk = st.blocks.map(function (b) {
      var a = [r1(b.x), r1(b.y), r1(b.pop), r1(b.jobs), b.cap === undefined ? null : Math.round(b.cap), b.jcap === undefined ? null : Math.round(b.jcap)];
      if (b.lm) a.push(b.lm);
      return a;
    });
    if (st.landmarks) ps.lk = st.landmarks.map(function (l) { return [l.id, l.name, l.kind, r1(l.x), r1(l.y)]; });
    out.state = ps;
    return out;
  }
  function unpackData(data) {
    var st = data && data.state;
    if (!st || !st.pk) return data;
    st.blocks = (st.bk || []).map(function (a) {
      var b = { x: a[0], y: a[1], pop: a[2], jobs: a[3] };
      if (a[4] !== null && a[4] !== undefined) b.cap = a[4];
      if (a[5] !== null && a[5] !== undefined) b.jcap = a[5];
      if (a[6]) b.lm = a[6];
      return b;
    });
    if (st.lk) st.landmarks = st.lk.map(function (a) { return { id: a[0], name: a[1], kind: a[2], x: a[3], y: a[4] }; });
    delete st.bk; delete st.lk; delete st.pk;
    return data;
  }
  function parseSave(txt) { return unpackData(JSON.parse(txt)); }
  function gzipText(txt) {
    if (typeof CompressionStream === 'undefined') return Promise.resolve(null);
    try { return new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).blob(); }
    catch (e) { return Promise.resolve(null); }
  }
  function readBackupFile(file) {   // -> text, whether the file is plain JSON or gzip
    return file.arrayBuffer().then(function (buf) {
      var u = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
      if (u[0] === 0x1f && u[1] === 0x8b) {
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed backups. Try Chrome, Edge, Firefox or a recent Safari.');
        return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      }
      return new TextDecoder().decode(buf);
    });
  }

  function viewNow() { var c = map.getCenter(); return { lat: c.lat, lng: c.lng, zoom: map.getZoom() }; }
  function exportSave() {
    // v195: when the browser would not store the game, the stored copy is an older one: the backup is then made from the game as it is now
    (state ? save() : Promise.resolve()).then(function () { return state && saveFailed ? JSON.stringify(packData({ state: state, view: viewNow(), dayProg: ui.dayProg, savedAt: Date.now() })) : Store.get('main'); }).then(function (raw) {
      if (!raw) return toast('Nothing to back up yet.');
      var day = state ? state.day : 0; if (!state) try { day = JSON.parse(raw).state.day; } catch (e) { /* ignore */ }
      return gzipText(raw).then(function (gz) {
        var url = URL.createObjectURL(gz || new Blob([raw], { type: 'application/json' }));
        var a = document.createElement('a');
        a.href = url; a.download = 'transit-game-day-' + day + (gz ? '.json.gz' : '.json');
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        toast('Backup file downloaded (' + (Math.round((gz ? gz.size : raw.length) / 1e5) / 10) + ' MB).');
      });
    });
  }

  function restoreData(data, msg) {
    var st = data && data.state;
    if (!st || st.v !== 1 || !st.center || !Array.isArray(st.stations) || !Array.isArray(st.lines) || !Array.isArray(st.blocks)) return toast('That is not a Transit Game save.');
    data.savedAt = Date.now();   // v158: this copy is now the newest
    var raw = JSON.stringify(packData(data));
    // v63: if the browser says no (usually it is out of space because the older copies are 10 MB each), delete the older copies and try again;
    // if it still says no, start the game anyway from memory and say so, instead of refusing to load.
    Store.put('main', raw).then(function (ok) { return ok ? ok : freeSnapshots().then(function () { return Store.put('main', raw); }); }).then(function (ok) {
      ui.dayProg = data.dayProg || 0;
      baseAt = data.savedAt; pendingAt = 0; dropQuick();   // v158: the quick save of the game before it is not for this one
      beginGame(st, data.view);
      if (ok) toast(msg + ' Day ' + st.day + '.');
      else { saveFailed = true; toast(msg + ' Day ' + st.day + '. But this browser would not store it (' + (Store.lastError || 'no space') + '), so it is only in memory: download a backup from the Menu before you close the page.', 12000); }
    });
  }
  function restoreSnapshot(slot) {
    Store.get(slot).then(function (raw) {
      var data; try { data = parseSave(raw); } catch (e) { return toast('That copy could not be read.'); }
      if (state && !confirm('Replace the game you are playing with this older copy?')) return;
      restoreData(data, 'Older copy loaded.');
    });
  }

  function importSave(file) {
    if (!file) return;
    readBackupFile(file).then(function (txt) {
      var data;
      try { data = parseSave(txt); } catch (e) { return toast('That is not a Transit Game backup.'); }
      if (state && !confirm('Replace the game you are playing with this backup?')) return;
      restoreData(data, 'Backup loaded.');
    }).catch(function (e) { toast((e && e.message) || 'Could not read that file.', 6000); });
  }

  /* A small line chart as inline SVG. */
  function spark(values, color, label, fmtV) {
    if (values.length < 2) return '<div class="muted small">' + label + ': not enough days yet.</div>';
    var W = 300, H = 70, P = 4, lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    if (hi === lo) { hi += 1; lo -= 1; }
    var pts = values.map(function (v, i) { return (P + (W - 2 * P) * i / (values.length - 1)).toFixed(1) + ',' + (H - P - (H - 2 * P) * (v - lo) / (hi - lo)).toFixed(1); }).join(' ');
    var zero = lo < 0 && hi > 0 ? '<line x1="0" x2="' + W + '" y1="' + (H - P - (H - 2 * P) * (0 - lo) / (hi - lo)).toFixed(1) + '" y2="' + (H - P - (H - 2 * P) * (0 - lo) / (hi - lo)).toFixed(1) + '" stroke="#555" stroke-dasharray="3 3"/>' : '';
    return '<div class="chartbox"><div class="lrow"><b>' + label + '</b><span class="grow"></span><span class="muted">' + fmtV(values[values.length - 1]) + ' now</span></div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" width="100%" height="70" role="img" aria-label="' + label + '">' + zero +
      '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>' +
      '<div class="lrow muted small"><span>' + fmtV(lo) + '</span><span class="grow"></span><span>' + fmtV(hi) + '</span></div></div>';
  }
  function pct(a, b) { return b > 0 ? Math.round(100 * a / b) : 0; }

  function sheetStats() {
    var st = state.stats || { riders: 0, revenue: 0, cost: 0, profit: 0, waiting: {}, lines: {} };
    var cov = st.cov ? st.cov : S.coverage(state), vehicles = 0, km = 0, working = 0, sm0 = S.stationMap(state);   // v127: from the last calculation
    state.lines.forEach(function (L) { vehicles += L.vehicles; km += S.lineLenM(state, L, sm0) / 1000; if (L.stations.length >= 2) working++; });
    var h = head('Network stats', 'Day ' + state.day);
    h += '<div class="stats">' +
      '<div><b>' + fmt(state.balance) + '</b><span>balance</span></div>' +
      '<div><b>' + num(st.riders) + '</b><span>riders / day</span></div>' +
      '<div><b>' + profitHtml(st.profit) + '</b><span>profit / day</span></div>' +
      '<div><b>' + fmt(st.revenue) + '</b><span>fares / day</span></div>' +
      '<div><b>' + fmt(st.cost) + '</b><span>costs / day</span></div>' +
      '<div><b>' + big(state.lifetimePax) + '</b><span>passengers so far</span></div></div>';
    h += '<div class="stats">' +
      '<div><b>' + num(working) + '</b><span>working lines</span></div>' +
      '<div><b>' + num(state.stations.length) + '</b><span>stops</span></div>' +
      '<div><b>' + num(vehicles) + '</b><span>vehicles</span></div>' +
      '<div><b>' + num(km) + '</b><span>km of routes</span></div>' +
      '<div><b>' + Object.keys(countriesServed()).length + '</b><span>countries</span></div>' +
      '<button type="button" class="statlink" data-act="cities"><b>Cities ›</b><span>towns you serve</span></button></div>';
    h += '<div class="chartbox"><div class="lrow"><b>Within reach of a stop</b></div>' +
      '<div class="lrow muted small"><span>Residents</span><span class="grow"></span><span>' + num(cov.popReached) + ' of ' + num(cov.pop) + ' (' + pct(cov.popReached, cov.pop) + '%)</span></div>' +
      '<span class="bar"><span style="width:' + pct(cov.popReached, cov.pop) + '%;background:#FFB454"></span></span>' +
      '<div class="lrow muted small"><span>Jobs</span><span class="grow"></span><span>' + num(cov.jobsReached) + ' of ' + num(cov.jobs) + ' (' + pct(cov.jobsReached, cov.jobs) + '%)</span></div>' +
      '<span class="bar"><span style="width:' + pct(cov.jobsReached, cov.jobs) + '%;background:#6CA8FF"></span></span></div>';
    var hist = state.history || [];
    h += spark(hist.map(function (e) { return e.balance; }), '#E9E9E9', 'Balance', fmt);
    h += spark(hist.map(function (e) { return e.riders; }), '#6CA8FF', 'Riders per day', num);
    h += spark(hist.map(function (e) { return e.profit; }), '#6FD08C', 'Profit per day', fmt);
    if (hist.length >= 2) h += '<div class="muted small">Last ' + hist.length + ' days.</div>';

    var rows = state.lines.filter(function (L) { return st.lines[L.id]; }).sort(function (a, b) { return st.lines[b.id].profit - st.lines[a.id].profit; });
    if (rows.length) {
      h += '<div class="muted small"><b>Lines, best profit first</b></div>';
      rows.forEach(function (L) {
        var ls = st.lines[L.id];
        h += '<button type="button" class="card linecard" data-act="selline" data-id="' + L.id + '"><span class="lrow"><span class="dot" style="background:' + L.color + '"></span><b>' + lineName(L) + '</b><span class="grow"></span>' + profitHtml(ls.profit) + '/day</span>' +
          '<span class="muted">' + num(ls.riders) + ' riders · ' + Math.round(ls.load * 100) + '% full at peak</span></button>';
      });
    }
    var sMap = S.stationMap(state);
    var wait = Object.keys(st.waiting || {}).map(function (id) { return { id: +id, n: st.waiting[id] }; }).filter(function (w) { return w.n >= 1 && sMap.get(w.id); }).sort(function (a, b) { return b.n - a.n; }).slice(0, 5);
    if (wait.length) {
      h += '<div class="muted small"><b>Where people are left behind</b> (trips per day)</div>';
      wait.forEach(function (w) {
        h += '<button type="button" class="card linecard" data-act="selstation" data-id="' + w.id + '"><span class="lrow"><b>' + esc(sMap.get(w.id).name) + '</b><span class="grow"></span><span class="neg">' + num(w.n) + '</span></span></button>';
      });
    }
    return h;
  }

  function achHtml(T, al) {
    var h = '', next = al.filter(function (a) { return !a.day && a.frac > 0 && a.frac < 1; }).sort(function (a, b) { return b.frac - a.frac; }).slice(0, 4);   // v161
    if (next.length) h += '<div class="muted small achgroup"><b>Nearly there</b></div><div class="achs">' + next.map(function (a) { return '<div class="ach"><span class="achicon">' + a.icon + '</span><span class="achtxt"><b>' + esc(a.title) + '</b><span class="muted small">' + esc(a.desc) + '</span><span class="bar"><span style="width:' + Math.round(a.frac * 100) + '%;background:#F2C14E"></span></span></span><span class="muted small achday">' + Math.floor(a.frac * 100) + '%</span></div>'; }).join('') + '</div>';
    T.ACH_GROUPS.forEach(function (g) {
      var items = al.filter(function (a) { return a.group === g[0]; });
      if (!items.length) return;
      h += '<div class="muted small achgroup"><b>' + esc(g[1]) + '</b> · ' + items.filter(function (a) { return a.day; }).length + ' of ' + items.length + '</div><div class="achs">';
      items.forEach(function (a) {
        var sub = a.day ? 'Day ' + a.day : (a.frac !== null ? Math.round(a.frac * 100) + '%' : 'Not yet');
        h += '<div class="ach' + (a.day ? ' got' : '') + '"><span class="achicon">' + a.icon + '</span><span class="achtxt"><b>' + esc(a.title) + '</b><span class="muted small">' + esc(a.desc) + '</span>' +
          (!a.day && a.frac !== null ? '<span class="bar"><span style="width:' + Math.round(a.frac * 100) + '%;background:#F2C14E"></span></span>' : '') +
          '</span><span class="muted small achday">' + sub + '</span></div>';
      });
      h += '</div>';
    });
    return h;
  }

  /* v147: Canary Islands squares used to be asked of the Europe server, which has no data there; when the other servers failed too, its
     empty answer was kept. Once, squares there that hold no homes and no jobs at all are marked not loaded, so they load again. */
  function fixCanaryChunks() {
    if (!state || state.cfix || !state.chunks || state.source !== 'osm') return;
    state.cfix = 1;
    var has = {}, n = 0;
    state.blocks.forEach(function (b) { var ll = map.unproject(L.point(centerPx.x + b.x, centerPx.y + b.y), Z); if (ll.lat > 27.4 && ll.lat < 29.6 && ll.lng > -18.4 && ll.lng < -13.2) has[TGOsm.chunkAt(ll.lat, ll.lng)] = 1; });
    Object.keys(state.chunks).forEach(function (k) {
      var b = TGOsm.chunkBox(k);
      if (b.s >= 27.4 && b.n <= 29.6 && b.w >= -18.4 && b.e <= -13.2 && !has[k]) { delete state.chunks[k]; for (var q = 0; q < 4; q++) delete (state.parts || {})[k + '#' + q]; n++; }
    });
    if (n) { scheduleSave(); setTimeout(function () { toast('Reloading ' + n + ' Canary Islands map ' + (n === 1 ? 'area' : 'areas') + ' that came back empty.', 5000); }, 3000); }
  }

  /* v154: the Algerian and Tunisian coast (35.6-37.44° N, 1.2° W-11.3° E) used to be asked of the Europe server, which has no data there,
     so Tunis loaded empty and v146 filled it with estimated homes. Once, squares there with no real data (no jobs at all) are loaded again,
     the estimated homes in them (no jobs, no job ceiling) are removed, and the towns there are checked again by the population floor. */
  function fixNorthAfricaChunks() {
    if (!state || state.nafix || !state.chunks || state.source !== 'osm') return;
    state.nafix = 1;
    function inBand(la, lo) { return la >= 35.6 && la <= 37.44 && lo >= -1.2 && lo <= 11.3; }
    var real = {}, cand = {}, n = 0;
    state.blocks.forEach(function (b) { var ll = map.unproject(L.point(centerPx.x + b.x, centerPx.y + b.y), Z); if (inBand(ll.lat, ll.lng) && b.jobs > 0) real[TGOsm.chunkAt(ll.lat, ll.lng)] = 1; });
    Object.keys(state.chunks).forEach(function (k) {
      var b = TGOsm.chunkBox(k);
      if (b.s >= 35.6 - 1e-6 && b.n <= 37.44 + 1e-6 && b.w >= -1.2 - 1e-6 && b.e <= 11.3 + 1e-6 && !real[k]) cand[k] = 1;
    });
    if (!Object.keys(cand).length) return;
    var before = state.blocks.length;
    state.blocks = state.blocks.filter(function (b) {
      if (b.jobs > 0 || b.jcap > 0) return true;
      var ll = map.unproject(L.point(centerPx.x + b.x, centerPx.y + b.y), Z);
      return !cand[TGOsm.chunkAt(ll.lat, ll.lng)];
    });
    Object.keys(cand).forEach(function (k) { delete state.chunks[k]; for (var q = 0; q < 4; q++) delete (state.parts || {})[k + '#' + q]; n++; });
    Object.keys(state.pfDone || {}).forEach(function (key) {
      var xy = key.split('|')[2].split(','), ll = map.unproject(L.point(centerPx.x + +xy[0], centerPx.y + +xy[1]), Z);
      if (cand[TGOsm.chunkAt(ll.lat, ll.lng)]) delete state.pfDone[key];
    });
    scheduleSave();
    setTimeout(function () { toast('Reloading ' + n + ' map areas on the Algerian and Tunisian coast that came back empty' + (before > state.blocks.length ? ' (estimated homes there removed until the real ones load)' : '') + '.', 6000); }, 3500);
  }

  /* ---------- v146: population floor ----------
     Where OpenStreetMap barely draws homes (Mexico City had 186,000 residents within 15 km, Puebla 7,800, Tunis none), towns of 50,000+
     with less than 5% of their real population in the game are topped up to 15% (S.popFloor). Runs when a game opens and when an area
     finishes loading; only the loaded part of a town counts. */
  var pfPlaces = null;
  function runPopFloor(opening, area) {   // v168: area = the map area that has just loaded: only towns that reach into it
    if (!state || state.source !== 'osm' || !pfPlaces || !state.chunks) return;
    var st = state, loadedKeys = st.chunks, box = area ? TGOsm.chunkBox(area) : null, cand = pfPlaces.filter(function (P) {
      if (box) { var q = TGOsm.bboxFor(P.la, P.lo, 20000); if (q.s > box.n || q.n < box.s || q.w > box.e || q.e < box.w) return false; }
      return TGOsm.chunksIn(TGOsm.bboxFor(P.la, P.lo, 20000)).some(function (k) { return loadedKeys[k]; });
    });
    if (!cand.length) return;
    var res = S.popFloor(st, cand, function (x, y) { var ll = map.unproject(L.point(centerPx.x + x, centerPx.y + y), Z); return !!loadedKeys[TGOsm.chunkAt(ll.lat, ll.lng)]; });
    if (!res.added) return;
    blocksChanged();
    scheduleSave(!!area); if (area) areaStats(); else requestStats();
    if (opening || res.added > 20000) {
      var top = res.towns.slice().sort(function (a, b) { return b.add - a.add; }).slice(0, 3).map(function (t) { return t.n + ' +' + num(Math.round(t.add)); });
      toast('Map data is thin in ' + res.towns.length + (res.towns.length === 1 ? ' town' : ' towns') + ': added homes for ' + num(Math.round(res.added)) + ' residents (' + top.join(', ') + ').', 7000);
    }
  }

  /* ---------- v99: real places (GeoNames, towns of 15,000+) for city requests ---------- */
  var placesRaw = null;
  function loadPlaces() {
    if (!window.TGGoals || !TGGoals.setPlaces || !state || state.source !== 'osm') return;
    var use = function (raw) {
      placesRaw = raw;
      var list = raw.map(function (a) { var p = map.project(L.latLng(a[2], a[3]), Z); return { n: a[0], cc: a[1], x: p.x - centerPx.x, y: p.y - centerPx.y, p: a[4], d: a[5] ? 1 : 0, la: a[2] }; });
      TGGoals.setPlaces(list, function (la, lo) { var q = map.project(L.latLng(la, lo), Z); return { x: q.x - centerPx.x, y: q.y - centerPx.y }; });   // v106: projection for capitals not in the list
      pfPlaces = raw.filter(function (a) { return !a[5] && a[4] >= 50000; }).map(function (a) { var p = map.project(L.latLng(a[2], a[3]), Z); return { n: a[0], cc: a[1], x: p.x - centerPx.x, y: p.y - centerPx.y, p: a[4], la: a[2], lo: a[3] }; });
      runPopFloor(true);
    };
    if (placesRaw) return use(placesRaw);
    fetch('data/cities.json').then(function (r) { if (!r.ok) throw new Error('no places'); return r.json(); }).then(use).catch(function () { /* requests fall back to homes and jobs */ });
  }

  /* ---------- v93: city requests ---------- */
  function moodFace(v) { return v >= 70 ? '😀' : v >= 50 ? '🙂' : v >= 30 ? '😐' : '😠'; }
  function reqTitle(r) {
    var pl = esc(r.place || r.dbName || (r.type === 'area' ? 'a neighbourhood' : 'a town nearby'));
    if (r.type === 'link') return 'Big contract: ' + esc(r.town) + ' ↔ ' + pl;
    if (r.type === 'ferry') return '⛴ Ferry: ' + esc(r.fromName || r.town) + ' → ' + pl;
    if (r.type === 'stlink') return 'Join ' + pl + ' and ' + esc(r.toName || 'the other station');
    if (r.type === 'feeder') return 'A local line for ' + pl;
    if (r.type === 'twin') return 'Twin towns: ' + esc(r.town) + ' ↔ ' + pl;
    if (r.type === 'poi') return 'A stop for ' + pl;
    if (r.type === 'outing') return '🎟 Day out: ' + esc(r.town) + ' → ' + pl;
    if (r.type === 'airport') return 'Join ' + esc(r.town) + ' to its airport';
    if (r.type === 'border') return 'Across the border: ' + pl + ' → ' + esc(r.town);
    if (r.type === 'fresh') return pl + ' wants a network';
    return r.type === 'area' ? 'A stop for ' + pl : 'Connect ' + pl + ' to ' + esc(r.town);
  }
  function rDist(r) { return r.r >= 1000 ? (r.r / 1000) + " km" : r.r + " m"; }   // v137: the circle size as written in the request
  function reqDesc(r) {
    var pl = esc(r.place || r.dbName || 'This place');
    if (r.type === 'link') return 'Join ' + esc(r.town) + ' to ' + pl + ' (' + num(r.pop) + ' people, ' + num(r.km) + ' km away). ' + (r.ground ? '<b>Ground only</b>: trains, coaches, buses or ferries, no flights.' : '<b>Any way</b>, flights included.') +
      (r.limit ? ' The quickest trip, stop to stop, must take <b>' + Math.round(r.limit / 60 * 10) / 10 + ' h or less</b>.' : '') + ' Needs a stop within 5 km of ' + pl + (r.ground ? '' : ' (or an airport within 25 km)') + ' joined to ' + esc(r.town) + '\'s network; changes are fine. Both towns\' moods +20.';
    if (r.type === 'ferry') return 'A real ferry route' + (r.fname ? ' (' + esc(r.fname) + ')' : '') + ' runs ' + num(r.km) + ' km from ' + esc(r.fromName || r.town) + ' to ' + pl + ', but you have no ferry on it. Run a ferry line with a stop within 1 km of each end, joined to ' + esc(r.town) + '\'s network.';
    if (r.type === 'stlink') return pl + ' and ' + esc(r.toName || '') + ' are both ' + esc(r.town) + ' stations, ' + r.km + ' km apart, but your lines don\'t join them. Join them on the ground with any lines (changes fine; a short walk between stops counts).';
    if (r.type === 'feeder') return 'Only long-distance lines stop at ' + pl + ', so few people can get there. Put a local line on it: bus, tram, light rail, metro, commuter rail or ferry (a stop a short walk away counts).';
    if (r.type === 'twin') return esc(r.town) + ' and ' + pl + ' (' + flagOf(r.ccB) + ', ' + num(r.km) + ' km away) want to be twin towns. Join them ' + (r.ground ? '<b>on the ground</b> (trains, coaches, buses, ferries; no flights)' : '<b>any way</b>, flights included') + '; changes fine. Any of your stops in ' + pl + ' joined to ' + esc(r.town) + '\'s network counts. Both towns\' moods +15.';
    if (r.type === 'poi') return pl + ', ' + esc(r.town) + '\'s ' + ((window.TGGoals && TGGoals.POI_KINDS[r.lmKind]) || 'landmark') + ' ' + r.km + ' km from its nearest stop, has no stop. Put a stop within 500 m of it, joined to ' + esc(r.town) + '\'s network.';
    if (r.type === 'outing') return 'People in ' + esc(r.town) + ' want an easy day out at ' + pl + ', a ' + ({ zoo: 'zoo', themepark: 'theme park', museum: 'museum' }[r.lmKind] || 'sight') + ' ' + r.km + ' km away. Get them there with <b>one change at most</b> and no flights: a stop within 500 m of it, on a line from ' + esc(r.town) + ' or one change from it (a short walk between stops counts as a change).';
    if (r.type === 'airport') return pl + (r.code ? ' (' + esc(r.code) + ')' : '') + ', ' + r.km + ' km from ' + esc(r.town) + ', has flights but no way to get there on the ground. Join it to ' + esc(r.town) + '\'s network with trains, buses, trams or coaches (changes fine, flights don\'t count).';
    if (r.type === 'border') return pl + ' (' + flagOf(r.ccB) + ' ' + num(r.pop) + ' people, ' + r.km + ' km away over the border) wants a link to ' + esc(r.town) + '. Put a stop within ' + rDist(r) + ' of the marker, joined to ' + esc(r.town) + '\'s network.';
    if (r.type === 'fresh') return pl + ' (' + num(r.pop) + ' people, ' + r.km + ' km from your nearest stop) has none of your lines yet. Open lines with at least ' + r.need + ' stops within ' + Math.round(r.r / 1000) + ' km of the centre. It doesn\'t need to join anything else.';
    return r.type === 'area' ? pl + ', ' + r.km + ' km from ' + esc(r.town) + '\'s nearest stop, has no stop: ' + num(r.pop) + ' people live and ' + num(r.jobs) + ' work there. Put a stop within ' + rDist(r) + ' of the marker, joined to ' + esc(r.town) + '\'s network.'
      : pl + ' (' + num(r.pop) + ' people, ' + r.km + ' km out) wants a link into ' + esc(r.town) + '. Put a stop within ' + rDist(r) + ' of the marker, on a line joined to ' + esc(r.town) + '\'s network (a shared stop or a short walk counts).';
  }
  function requestsHtml(T) {
    if (!T.ensureReq) return '';
    var R = T.ensureReq(state), h = journeyHtml(T, R) + '<div class="muted small"><b>City requests</b> 🏛 towns you serve asking for a connection</div>';
    if (!R.active.length) h += '<div class="card muted">No requests right now. ' + (state.day < R.next ? 'The next one comes in about ' + (R.next - state.day) + ' days.' : 'One comes as soon as a town you serve has somewhere that needs you.') + '</div>';
    var prog = T.reqView(state);
    R.active.forEach(function (r) {
      var p = prog(r), left = Math.max(0, r.deadline - state.day + 1), mood = T.moodOf(state, r.city);
      h += '<div class="card goalcard reqcard"><span class="lrow"><b>' + reqTitle(r) + '</b><span class="grow"></span><span class="pos">+' + fmt(r.reward) + '</span></span>' +
        '<span class="muted">' + flagOf(r.cc) + ' ' + esc(r.town) + ' council ' + moodFace(mood) + ' · ' + reqDesc(r) + '</span>' +
        (r.type === 'fresh' ? '<span class="bar"><span style="width:' + Math.round(Math.min(1, (parseInt(p.text, 10) || (p.done ? r.need : 0)) / r.need) * 100) + '%;background:#B07CFF"></span></span>' : '') +
        '<span class="lrow muted small"><span>' + esc(p.text) + '</span><span class="grow"></span><span>' + left + ' days left</span></span>' +
        '<span class="lrow"><button type="button" class="btn small" data-act="reqshow" data-id="' + r.id + '">Show on map</button><span class="grow"></span><button type="button" class="btn small" data-act="reqdecline" data-id="' + r.id + '">Decline</button></span></div>';
    });
    if (R.done || R.missed || R.declined) h += '<div class="muted small">' + R.done + ' done · ' + R.missed + ' missed' + (R.declined ? ' · ' + R.declined + ' declined' : '') + '. Done: +15 town mood, missed: −10, declined: −5.</div>';
    return h;
  }
  /* v104: journeys */
  function journeyHtml(T, R) {
    if (!T.journeyStep) return '';
    var J = R.jour, h = '<div class="muted small"><b>Journey</b> 🧭 join real cities one after another, on the ground</div>';
    if (!J) {
      h += '<div class="card muted">No journey right now. ' + (R.nextJour !== undefined && state.day < R.nextJour ? 'The next one comes in about ' + (R.nextJour - state.day) + ' days.' : 'One comes as soon as there is somewhere to go.') + '</div>';
    } else {
      var p = J.step < J.cities.length - 1 ? T.journeyStep(state, J, J.step) : { text: '' };
      h += '<div class="card goalcard jourcard"><span class="lrow"><b>' + esc(T.journeyName(J)) + '</b><span class="grow"></span><span class="pos">+' + fmt(J.stepReward) + ' a leg, +' + fmt(J.reward) + ' at the end</span></span>' +
        '<div class="jsteps">' + J.cities.map(function (c, i) {
          var st = i <= J.step ? '✅' : i === J.step + 1 ? '➡️' : '⬜';
          return '<span class="jstep' + (i === J.step + 1 ? ' on' : '') + '">' + st + ' ' + flagOf(c.cc) + ' ' + esc(c.n) + (i > 0 && J.done[i - 1] !== undefined ? ' <span class="muted small">day ' + J.done[i - 1] + '</span>' : '') + '</span>';
        }).join('<span class="muted"> → </span>') + '</div>' +
        '<span class="muted">Join each city to the one before it on the ground: trains, coaches, buses or ferries, changes fine, no flights. A stop within 5 km of the next city counts: anywhere in the gold circle on the map. No deadline.</span>' +
        '<span class="lrow muted small"><span>Next: ' + esc(J.cities[J.step + 1].n) + ' · ' + esc(p.text) + '</span></span>' +
        '<span class="lrow"><button type="button" class="btn small" data-act="jshow">Show on map</button><span class="grow"></span><button type="button" class="btn small" data-act="jabandon">Give up</button></span></div>';
    }
    if (R.jhist && R.jhist.length) h += '<div class="reqhist">' + R.jhist.slice(0, 5).map(function (j) {
      return '<div class="reqrow"><span>' + (j.result === 'done' ? '🏁' : '➖') + '</span><span class="cname"><b>' + j.names.map(esc).join(' → ') + '</b><span class="muted small">' + (j.result === 'done' ? 'completed' : 'given up after ' + j.legs + ' leg' + (j.legs === 1 ? '' : 's')) + ' on day ' + j.day + '</span></span></div>';
    }).join('') + '</div>';
    return h;
  }
  function reqHistHtml(list, max, more) {   // v94: past requests
    if (!list.length) return '';
    var icon = { done: '✅', missed: '❌', declined: '➖', withdrawn: '↩️' };
    var h = '<div class="muted small" style="margin-top:8px"><b>Past requests</b></div><div class="reqhist">' + list.slice(0, max).map(function (r) {
      var what = r.type === 'ferry' ? '⛴ ' + esc(r.fromName || r.town) + ' → ' + esc(r.place || '') : r.type === 'stlink' ? esc(r.place || 'A station') + ' ↔ ' + esc(r.toName || '') : r.type === 'feeder' ? 'A local line for ' + esc(r.place || 'a station') : r.type === 'twin' ? esc(r.town) + ' ↔ ' + esc(r.place || '') + ' <span class="muted small">(twin towns)</span>' : r.type === 'outing' ? '🎟 ' + esc(r.town) + ' → ' + esc(r.place || 'a day out') : r.type === 'poi' ? 'A stop for ' + esc(r.place || 'a landmark') : r.type === 'airport' ? esc(r.town) + ' ↔ its airport ' + esc(r.place || '') : r.type === 'border' ? esc(r.place || r.dbName || 'A town') + ' → ' + esc(r.town) + ' <span class="muted small">(across the border)</span>' : r.type === 'fresh' ? 'A network for ' + esc(r.town) : r.type === 'link' ? esc(r.town) + ' ↔ ' + esc(r.place || r.dbName || 'a city') + ' <span class="muted small">(' + r.km + ' km, ' + (r.ground ? 'ground' : 'any way') + ')</span>' : r.type === 'area' ? 'A stop for ' + esc(r.place || r.dbName || 'a neighbourhood') : esc(r.place || r.dbName || 'A town nearby') + ' → ' + esc(r.town);
      return '<div class="reqrow"><span>' + icon[r.result] + '</span><span class="cname"><b>' + what + '</b><span class="muted small">' + flagOf(r.cc) + ' ' + esc(r.town) + ' · ' + (r.result === 'done' ? 'connected' : r.result) + (r.day === null ? ' before this list existed' : ' on day ' + r.day + (r.start === null || r.start === undefined ? '' : ' (asked day ' + r.start + ')')) + '</span></span>' + (r.result === 'done' ? '<span class="pos small">+' + fmt(r.reward) + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    if (more && list.length > max) h += '<a href="#" class="small" data-act="reqhistall">Show all ' + list.length + '</a>';
    return h;
  }
  function requestTownsHtml(T) {   // v96: which towns asked, which were connected and which were not
    var R = T.ensureReq(state), hist = R.hist || [], f = ui.reqFilter || 'all', towns = {};
    hist.forEach(function (r) { var t = towns[r.city] || (towns[r.city] = { town: r.town, cc: r.cc, done: 0, missed: 0, declined: 0, withdrawn: 0 }); t[r.result]++; });
    R.active.forEach(function (r) { if (!towns[r.city]) towns[r.city] = { town: r.town, cc: r.cc, done: 0, missed: 0, declined: 0, withdrawn: 0 }; });
    Object.keys(R.mood || {}).forEach(function (k) { if (!towns[k]) { var p = k.split('|'); towns[k] = { town: p[1], cc: p[0], done: 0, missed: 0, declined: 0, withdrawn: 0 }; } });
    var keys = Object.keys(towns).sort(function (a, b) { return T.moodOf(state, b) - T.moodOf(state, a); });
    var h = '';
    if (keys.length) {
      h += '<div class="muted small" style="margin-top:10px"><b>Towns that asked</b> (mood, connected / missed / declined)</div><div class="citylist">' + keys.map(function (k) {
        var t = towns[k], md = T.moodOf(state, k), act = R.active.filter(function (r) { return r.city === k; }).length;
        return '<button type="button" class="cityrow" data-act="city" data-key="' + esc(k) + '"><span class="flag">' + flagOf(t.cc) + '</span><span class="cname"><b>' + esc(t.town) + (act ? ' 🏛' : '') + '</b><span class="muted small">' + moodFace(md) + ' mood ' + md + '/100</span></span>' +
          '<span class="cnum"><b>✅ ' + t.done + ' · ❌ ' + t.missed + ' · ➖ ' + t.declined + '</b>' + (t.withdrawn ? '<span class="muted small">↩️ ' + t.withdrawn + ' withdrawn</span>' : '') + '</span></button>';
      }).join('') + '</div>';
    }
    var list = hist.filter(function (r) { return f === 'all' || (f === 'done' ? r.result === 'done' : r.result !== 'done'); });
    h += '<div class="segrow" style="margin-top:10px">' + [['all', 'All'], ['done', 'Connected'], ['not', 'Not connected']].map(function (o) { return '<button type="button" class="seg' + (f === o[0] ? ' on' : '') + '" data-act="reqfilter" data-id="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div>';
    h += list.length ? reqHistHtml(list, ui.reqHistAll ? 60 : 15, true) : '<p class="muted small">' + (hist.length ? 'None here yet.' : 'Past requests show up here once they are connected, missed or declined.') + (R.done && !hist.length ? ' (Requests finished before this list existed only count in the totals.)' : '') + '</p>';
    return h;
  }
  function pumpReqNames() {   // the marker's place name (suburb, village or town) from OpenStreetMap
    ((state && state.req && state.req.active) || []).forEach(function (r) { if (r.place === undefined && !r.asked) { r.asked = 1; nameQueue.unshift('req:' + r.id); pumpNames(); } });   // goes ahead of stop names
  }

  function sheetGoals() {
    var T = window.TGGoals;
    if (!T) return head('Goals', 'Not available');
    var G = T.ensure(state), m, se = T.seasonOf(state.day);
    var h = head('Goals and events', 'Day ' + state.day + ' · ' + se.name + ' (' + se.note + ')');
    var ac = T.achCount(state);   // v168: the badges themselves only on their own tab
    var RQ = T.ensureReq ? T.ensureReq(state) : { active: [] };
    h += '<div class="segrow"><button type="button" class="seg' + (ui.goalTab !== 'ach' && ui.goalTab !== 'req' ? ' on' : '') + '" data-act="goaltab" data-id="goals">Goals</button>' +
      '<button type="button" class="seg' + (ui.goalTab === 'req' ? ' on' : '') + '" data-act="goaltab" data-id="req">Requests' + (RQ.active.length ? ' 🏛' + RQ.active.length : '') + '</button>' +
      '<button type="button" class="seg' + (ui.goalTab === 'ach' ? ' on' : '') + '" data-act="goaltab" data-id="ach">Badges ' + ac.done + '/' + ac.all + '</button></div>';
    if (ui.goalTab === 'ach') return h + achHtml(T, T.achList(state));
    if (ui.goalTab === 'req') return h + requestsHtml(T) + requestTownsHtml(T);   // v96: requests have their own tab
    m = T.viewMetrics(state);   // v175: only this tab needs them
    var labels = { build: 'Build', numbers: 'Numbers', contract: 'Contract', challenge: 'Challenge' };
    if (RQ.active.length) h += '<div class="card muted small reqcard" data-act="goaltab" data-id="req" style="cursor:pointer">🏛 ' + RQ.active.length + (RQ.active.length === 1 ? ' city request' : ' city requests') + ' waiting: ' + RQ.active.map(function (r) { return esc(r.town); }).join(', ') + ' ›</div>';
    h += '<div class="muted small"><b>Active goals</b>, paid when done</div>';
    G.active.forEach(function (g) {
      var p = T.progress(state, g, m), list = !p.bad && /^(\d+ of \d+) \((.+)\)$/.exec(p.text || '');   // v163: "29 of 31 (Tirana, Vienna…)": the names get a line of their own
      var left = g.deadline !== undefined ? Math.max(0, g.deadline - state.day + 1) + ' days left'
        : g.start !== undefined && T.goalDays ? (function () { var d = Math.max(1, g.start + T.goalDays(g) - state.day); return d <= 10 ? '<span class="neg">missed in ' + d + (d === 1 ? ' day' : ' days') + '</span>' : 'missed in ' + d + ' days'; })() : '';   // v125
      h += '<div class="card goalcard"><span class="lrow"><b>' + esc(newMoney(g.title)) + '</b><span class="grow"></span><span class="pos">+' + fmt(g.reward) + '</span></span>' +
        '<span class="muted">' + labels[g.kind] + ' · ' + esc(T.goalDesc(g)) + '</span>' +
        '<span class="bar"><span style="width:' + Math.round(p.frac * 100) + '%;background:#6FD08C"></span></span>' +
        '<span class="lrow muted small"><span' + (p.bad ? ' class="neg"' : '') + '>' + esc(p.bad || (list ? list[1] : p.text)) + '</span><span class="grow"></span><span>' + left + '</span></span>' +
        (list ? '<span class="muted small goallist">' + esc(list[2]) + '</span>' : '') +
        (p.hint ? '<span class="muted small goalhint">💡 ' + esc(p.hint) + '</span>' : '') +
        '<span class="lrow">' + (g.spot || g.towns ? '<button type="button" class="btn small" data-act="gotospot" data-id="' + g.id + '">Show on map</button>' : '') + '<span class="grow"></span><button type="button" class="btn small" data-act="skipgoal" data-id="' + g.id + '">Skip</button></span></div>';
    });
    var evs = T.activeEvents(state);
    h += '<div class="muted small"><b>Events right now</b></div>';
    if (!evs.length) h += '<div class="card muted">Nothing unusual. Things can happen any day: strikes, fuel prices, closures and storms, but also festivals and matches.</div>';
    evs.forEach(function (e) {
      var left = Math.max(1, e.until - state.day + 1);
      h += '<div class="card goalcard"><span class="lrow"><span class="dot" style="background:' + (e.good ? '#6FD08C' : '#FF6B6B') + '"></span><b>' + esc(e.title) + '</b><span class="grow"></span><span class="muted small">' + left + ' day' + (left > 1 ? 's' : '') + ' left</span></span>' +
        '<span class="muted">' + esc(e.text) + '</span></div>';
    });
    h += '<div class="stats"><div><b>' + G.count + '</b><span>goals done</span></div><div><b>' + fmt(G.earned) + '</b><span>earned from goals</span></div><div><b>' + G.failed + '</b><span>contracts missed</span></div></div>';
    if (G.done.length) {
      h += '<div class="muted small"><b>Recently done</b></div>';
      G.done.slice(0, 5).forEach(function (d) {
        h += '<div class="lrow muted small"><span>Day ' + d.day + ' · ' + esc(newMoney(d.title)) + '</span><span class="grow"></span><span class="pos">+' + fmt(d.reward) + '</span></div>';
      });
    }
    if (G.missed && G.missed.length) {
      h += '<div class="muted small"><b>Recently missed</b> <span class="muted">(including goals that stayed open too long: 90 days, 180 for the big ones)</span></div>';
      G.missed.slice(0, 5).forEach(function (d) {
        h += '<div class="lrow muted small"><span>Day ' + d.day + ' · ' + esc(newMoney(d.title)) + (d.retired ? ' (' + (d.days ? 'after ' + d.days + ' days' : 'out of time') + ')' : '') + '</span><span class="grow"></span><span class="neg">missed</span></div>';
      });
    } else if (G.failed) h += '<div class="muted small">Contracts missed before this update were not recorded by name.</div>';
    return h;
  }

  /* ---------- the lines list: search, sort and filters ---------- */
  /* ---------- what is shown on the map (Menu > Show on the map) ---------- */
  var VIEW_KEY = 'transit-game-view';
  function loadView() {
    try {
      var o = JSON.parse(window.localStorage.getItem(VIEW_KEY) || 'null');
      if (!o) return;
      ['waiting', 'names', 'vehicles', 'markers', 'chunks', 'landmarks', 'snap'].forEach(function (k) { if (o[k] === false) ui.view[k] = false; });
      if (o.bright === 0 || o.bright === 2) ui.view.bright = o.bright;   // v177: how bright the street map is
      if (o.smooth === true) ui.view.smooth = true;   // v155
      if (o.hide && typeof o.hide === 'object') ui.view.hide = o.hide;
      if (o.demand === false) ui.showDemand = false;
    } catch (e) { /* ignore */ }
  }
  function saveView() {
    try { window.localStorage.setItem(VIEW_KEY, JSON.stringify({ waiting: ui.view.waiting, names: ui.view.names, vehicles: ui.view.vehicles, markers: ui.view.markers, chunks: ui.view.chunks, landmarks: ui.view.landmarks, snap: ui.view.snap, hide: ui.view.hide, demand: ui.showDemand, smooth: !!ui.view.smooth, bright: ui.view.bright })); } catch (e) { /* ignore */ }
  }
  function lineShown(L) { return !ui.view.hide[L.mode]; }
  /* A station is hidden only when every line through it is hidden. Stations with no line stay visible. */
  function shownStations() {
    var any = Object.keys(ui.view.hide).some(function (k) { return ui.view.hide[k]; });
    if (!any) return null;
    var seen = new Map();
    state.lines.forEach(function (L) {
      L.stations.forEach(function (id) { seen.set(id, (seen.get(id) || false) || lineShown(L)); });
    });
    return seen;   // id -> true when at least one visible line serves it; ids without any line are absent
  }
  function stationVisible(map, id) { return !map || !map.has(id) || map.get(id); }

  var LV_KEY = 'transit-game-linesview';
  var SORTS = [['new', 'Oldest first'], ['newest', 'Newest first'], ['name', 'Name A to Z'], ['profit', 'Profit, high to low'], ['profitlow', 'Profit, low to high'],
    ['riders', 'Most riders'], ['load', 'Most crowded'], ['stops', 'Most stops'], ['length', 'Longest'], ['vehicles', 'Most vehicles']];
  var STATUSES = [['all', 'All lines'], ['crowded', 'Crowded (85%+ full)'], ['over', 'Overloaded (95%+)'], ['loss', 'Losing money'], ['quiet', 'Nearly empty (under 20%)'],
    ['disrupted', 'Hit by an event'], ['unfinished', 'Unfinished (under 2 stops)']];
  function lv() {
    if (!ui.lv) {
      ui.lv = { sort: 'new', mode: 'all', status: 'all', country: 'all', q: '' };
      try { var o = JSON.parse(window.localStorage.getItem(LV_KEY) || 'null'); if (o) { ui.lv.sort = o.sort || 'new'; ui.lv.mode = o.mode || 'all'; ui.lv.status = o.status || 'all'; ui.lv.country = o.country || 'all'; } } catch (e) { /* ignore */ }
    }
    return ui.lv;
  }
  function saveLv() { try { window.localStorage.setItem(LV_KEY, JSON.stringify({ sort: ui.lv.sort, mode: ui.lv.mode, status: ui.lv.status, country: ui.lv.country })); } catch (e) { /* ignore */ } }
  function lvActive() { var v = lv(); return v.mode !== 'all' || v.status !== 'all' || v.country !== 'all' || !!v.q; }

  /* Countries come from the stop names (Nominatim). Stops not named yet have no country. */
  function countriesServed() {   // v118: country codes of stops on working lines
    var out = {}, sMap = S.stationMap(state);
    state.lines.forEach(function (L) { if (L.stations.length >= 2 && L.vehicles > 0) L.stations.forEach(function (id) { var q = sMap.get(id); if (q && q.cc) out[q.cc] = 1; }); });
    return out;
  }
  function lineCountries(L, sMap) {
    var out = [];
    L.stations.forEach(function (id) {
      var s = sMap.get(id); if (!s || !s.cc) return;
      if (!out.some(function (c) { return c.cc === s.cc; })) out.push({ cc: s.cc, name: s.country || s.cc });
    });
    return out;
  }
  /* v160: Fix crowding: buys the vehicles that bring every line over 100% full at peak (people are left behind) down to about CROWD_TO,
     which leaves room for the summer's 6% more riders. The load is worked out from everyone who wants to ride, not only those who fit,
     so vehicles x load / target is the number needed. A line with fewer places for a few days (an event) is planned on its normal ones. */
  var CROWD_TO = 0.9;
  /* v193: a line set by Fix line is left alone only while its numbers still hold: when clearly more people want to ride than then (a new connection, a town that
     grew) and a full vehicle earns more than it costs, it is an ordinary crowded line again. hl = how full it was planned to be (older saves: 1.2). */
  function held(L) {
    if (!L.hold) return false;
    var ls = state.stats && state.stats.lines && state.stats.lines[L.id], f = window.TGGoals ? TGGoals.fx(state) : { cap: {} };
    if (!ls || !(L.vehicles > 0)) return true;
    return (ls.load || 0) * (f.cap[L.id] || 1) <= Math.max(1, L.hl || 1.2) * 1.2 || (ls.revenue || 0) / L.vehicles <= S.vehDay(L) * 1.1;
  }
  function crowdPlan(only) {
    var P = { rows: [], n: 0, cost: 0, day: 0, capped: [] }, st = state.stats, f = window.TGGoals ? TGGoals.fx(state) : { cap: {} };
    if (!st || !st.lines) return P;
    state.lines.forEach(function (L) {
      if ((only ? L.id !== only : held(L)) || L.stations.length < 2 || !(L.vehicles > 0)) return;   // v188: hold = set by Fix line, where more vehicles would lose money
      var load = ((st.lines[L.id] || {}).load || 0) * (f.cap[L.id] || 1);
      if (load <= 1) return;
      var want = Math.ceil(L.vehicles * load / CROWD_TO - 1e-9), add = Math.min(BAL.maxVehicles, want) - L.vehicles;
      if (want > BAL.maxVehicles) P.capped.push(L);
      if (add <= 0) return;
      P.rows.push({ L: L, load: load, add: add, cost: add * S.vehPrice(L) });
      P.n += add; P.cost += add * S.vehPrice(L); P.day += add * S.vehDay(L);
    });
    P.rows.sort(function (a, b) { return b.load - a.load; });
    return P;
  }
  function fixCrowding(only) {
    if (calc.stale) requestStats();   // these must be the latest numbers
    if (calc.busy || calc.again) {   // the numbers do not count the latest change yet: buying on them could buy twice
      toast('Working out the latest numbers first…', 2500);
      var st0 = state; calc.cbs.push(function () { if (state === st0) fixCrowding(only); }); return;
    }
    var P = crowdPlan(only), many = P.rows.length > 1;
    var cap = P.capped.length ? '<p class="muted small">' + P.capped.slice(0, 3).map(lineName).join(', ') + (P.capped.length > 3 ? ' and ' + (P.capped.length - 3) + ' more' : '') + ': ' + BAL.maxVehicles + ' vehicles is the most a line can have, so a bigger vehicle type (Change type) is needed too.</p>' : '';
    if (!P.rows.length) { toast(P.capped.length ? 'Already at ' + BAL.maxVehicles + ' vehicles: choose a bigger vehicle type with Change type' : 'No line is over 100% full now', 4000); return; }
    var short = state.balance < P.cost, st1 = state;
    ask('<b>Fix crowding' + (many ? ' on ' + P.rows.length + ' lines' : ' on ' + lineName(P.rows[0].L)) + '?</b><p>Buys <b>' + num(P.n) + ' vehicle' + (P.n > 1 ? 's' : '') + '</b> for <b>' + fmt(P.cost) + '</b>, to bring ' + (many ? 'each line' : 'it') + ' down to about ' + Math.round(CROWD_TO * 100) + '% full at peak. They cost ' + fmt(P.day) + ' a day to run.</p>' +
      '<div class="muted small">' + P.rows.slice(0, 6).map(function (o) { return lineName(o.L) + ': ' + Math.round(o.load * 100) + '% full, ' + o.L.vehicles + ' → ' + (o.L.vehicles + o.add); }).join('<br>') + (P.rows.length > 6 ? '<br>and ' + (P.rows.length - 6) + ' more' : '') + '</div>' + cap +
      (short ? '<p class="small neg">You have ' + fmt(state.balance) + ', so the fullest lines go first until the money runs out.</p>' : ''),
      'Buy ' + num(P.n), 'Cancel', function () {
        if (state !== st1) return;
        var n = 0, bal = state.balance, broke = false;
        P.rows.forEach(function (o) {
          if (!S.lineById(state, o.L.id)) return;
          for (var i = 0; i < o.add && !broke; i++) { if (state.balance < S.vehPrice(o.L)) { broke = true; break; } if (S.setVehicles(state, o.L.id, 1).ok) n++; else break; }
        });
        if (n) { toast('Bought ' + num(n) + ' vehicle' + (n > 1 ? 's' : '') + ' for ' + fmt(bal - state.balance) + (broke ? '. The money ran out before the rest' : '') + '. Undo takes it all back.', 5000); afterChange(); }
        else toast('Not enough money for a vehicle', 3000);
      }, true);
  }
  /* v188: Fix line: the vehicle type and number with which a losing line earns money in every season (S.planLine). It is worked out in the background
     worker, which has the routes. The line then has hold: the Fix crowding button for all lines leaves it alone, because the extra vehicles would make it lose
     money again. Changing its vehicles by hand ends that. */
  var planCb = null, planSeq = 0;
  function askPlan(L, f) {
    var id = ++planSeq, dem = TGGoals.seasonDemands, slim = {};
    if (!calc.ok) { f(S.planLine(state, L.id, dem)); return; }
    Object.keys(state).forEach(function (k) { if (!CALC_SKIP[k]) slim[k] = state[k]; });
    planCb = { id: id, f: f };
    setTimeout(function () { if (planCb && planCb.id === id) { planCb = null; f(null); } }, 90000);
    try { calc.w.postMessage({ plan: id, line: L.id, demands: dem, state: slim }); } catch (e) { planCb = null; f(null); }
  }
  function fixLine(id) {
    var L = S.lineById(state, id), st0 = state; if (!L) return;
    if (calc.stale) requestStats();
    if (calc.busy || calc.again || calc.growing) { toast('Working out the latest numbers first…', 2500); calc.cbs.push(function () { if (state === st0) setTimeout(function () { if (state === st0) fixLine(id); }, 50); }); return; }
    var was = L.vehicles + ':' + L.tier;
    askPlan(L, function (P) {
      L = S.lineById(state, id);
      if (state !== st0 || !L || L.vehicles + ':' + L.tier !== was) return;
      if (!P || P.why) { toast(P && P.why === 'strike' ? 'This line is on strike: it earns again when the strike is over' : 'That did not work out, please try again', 4000); return; }
      var a = P.now, b = P.best, D = TGGoals.seasonDemands, nm = lineName(L), ty = function (o) { return o.n + ' × ' + esc(S.tierOf({ mode: L.mode, tier: o.tier }).name); };
      if (a.min >= 0) { toast(lineRaw(L) + ' is fine: it only loses money because of an event, and earns about ' + fmt(a.avg) + ' a day in a normal year', 6000); return; }
      var others = P.others > 1000 ? '<p class="muted small">Its riders also pay about ' + fmt(P.others) + ' a day on your other lines.</p>' : '';
      if (!b || (b.n === a.n && b.tier === a.tier) || (!P.earns && b.avg - a.avg < Math.abs(a.avg) * 0.2)) {
        ask('<b>' + nm + ' can\'t earn money yet</b><p>No vehicle type or number helps: it has too few riders for what it costs to run (now about ' + fmt(a.avg) + ' a day). More stops or connections could bring more.</p>' + others, 'OK', 'Close', function () { /* nothing to do */ }, true);
        var nb = document.querySelector('.askbg:last-child [data-a="no"]'); if (nb) nb.remove();   // only OK here
        return;
      }
      var W = D.indexOf(Math.min.apply(null, D)), N = D.indexOf(1);
      var row = function (n, o) { return '<tr><td>' + n + '</td><td>' + ty(o) + '</td><td>' + profitHtml(o.p[N]) + '</td><td>' + profitHtml(o.p[W]) + '</td></tr>'; };
      ask('<b>' + (P.earns ? 'Fix ' + nm + '?' : nm + ' can\'t earn money yet, but it can lose less') + '</b>' +
        '<table class="fixt"><tr><th></th><th>Vehicles</th><th>Profit / day</th><th>In winter</th></tr>' + row('Now', a) + row('After', b) + '</table>' +
        '<p>' + (b.price > 0 ? 'Costs <b>' + fmt(b.price) + '</b>.' : b.price < 0 ? 'You get <b>' + fmt(-b.price) + '</b> back.' : '') + (b.load > 1.005 ? ' It will be up to ' + Math.round(b.load * 100) + '% full: more vehicles would lose money, so the Fix crowding button for all lines will leave it alone.' : '') + '</p>' + others,
        P.earns ? 'Fix it' : 'Lose less', 'Cancel', function () {
          var q = S.lineById(state, id);
          if (state !== st0 || !q || q.vehicles + ':' + q.tier !== was) { toast('The line has changed meanwhile, please try again', 3000); return; }
          if (b.price > 0 && state.balance < b.price) { toast('Need ' + fmt(b.price), 3000); return; }
          state.balance -= b.price; q.vehicles = b.n; if (S.TIERS[q.mode]) q.tier = b.tier; q.hold = 1; q.hl = Math.round(b.load * 100) / 100;
          toast(lineRaw(q) + ' now has ' + b.n + ' × ' + S.tierOf({ mode: q.mode, tier: b.tier }).name + '. Undo takes it back.', 5000); afterChange(); renderSheet();
        }, true);
    });
  }
  function lineRows() {
    var sMap = S.stationMap(state);
    var v = lv(), st = state.stats || { lines: {} }, fxo = window.TGGoals ? TGGoals.fx(state) : null, q = v.q.trim().toLowerCase();
    var rows = state.lines.map(function (L, i) {
      var ls = st.lines[L.id] || { load: 0, profit: 0, riders: 0 };
      return { L: L, ls: ls, i: i, km: S.lineLenM(state, L, sMap) / 1000, hit: !!(fxo && (fxo.strike[L.id] || (fxo.cap[L.id] || 1) < 1)), work: L.stations.length >= 2, countries: lineCountries(L, sMap) };
    });
    rows = rows.filter(function (r) {
      if (v.mode !== 'all' && r.L.mode !== v.mode) return false;
      if (v.country === 'none') { if (r.countries.length) return false; }
      else if (v.country !== 'all' && !r.countries.some(function (c) { return c.cc === v.country; })) return false;
      if (q && lineRaw(r.L).toLowerCase().indexOf(q) < 0) return false;
      switch (v.status) {
        case 'crowded': return r.work && r.ls.load >= 0.85;
        case 'over': return r.work && r.ls.load >= 0.95;
        case 'loss': return r.work && r.ls.profit < 0;
        case 'quiet': return r.work && r.ls.load < 0.2;
        case 'disrupted': return r.hit;
        case 'unfinished': return !r.work;
      }
      return true;
    });
    var by = {
      new: function (a, b) { return a.i - b.i; },
      newest: function (a, b) { return b.i - a.i; },
      name: function (a, b) { return lineRaw(a.L).localeCompare(lineRaw(b.L), undefined, { numeric: true, sensitivity: 'base' }); },
      profit: function (a, b) { return b.ls.profit - a.ls.profit; },
      profitlow: function (a, b) { return a.ls.profit - b.ls.profit; },
      riders: function (a, b) { return b.ls.riders - a.ls.riders; },
      load: function (a, b) { return b.ls.load - a.ls.load; },
      stops: function (a, b) { return S.stopCount(b.L) - S.stopCount(a.L); },
      length: function (a, b) { return b.km - a.km; },
      vehicles: function (a, b) { return b.L.vehicles - a.L.vehicles; }
    };
    rows.sort(function (a, b) { return (by[v.sort] || by.new)(a, b) || a.i - b.i; });
    return rows;
  }
  function lineListHtml() {
    var rows = lineRows(), h = '';
    if (state.lines.length > 1 || lvActive()) {
      h += '<div class="lrow muted small"><span>Showing ' + rows.length + ' of ' + state.lines.length + ' lines</span><span class="grow"></span>' +
        (lvActive() ? '<button type="button" class="linkbtn" data-act="clearlv">Clear filters</button>' : '') + '</div>';
    }
    rows.forEach(function (r) {
      var L = r.L, ls = r.ls;
      h += '<button type="button" class="card linecard" data-act="selline" data-id="' + L.id + '">' +
        '<span class="lrow"><span class="dot" style="background:' + L.color + '"></span><b>' + lineName(L) + '</b><span class="grow"></span>' + profitHtml(ls.profit) + '/day</span>' +
        '<span class="muted">' + MODES[L.mode].name + (L.branchOf ? ' branch' : '') + ' · ' + S.stopCount(L) + ' stops' + (S.isLoop(L) ? ' (loop)' : '') + ' · ' + r.km.toFixed(1) + ' km · ' + L.vehicles + ' vehicles' + (r.countries.length ? ' · ' + esc(r.countries.map(function (c) { return c.name; }).slice(0, 2).join(', ')) + (r.countries.length > 2 ? ' +' + (r.countries.length - 2) : '') : '') + (r.hit ? ' · <span class="neg">disrupted</span>' : '') + '</span>' +
        '<span class="bar"><span style="width:' + Math.min(100, Math.round(ls.load * 100)) + '%;background:' + (ls.load > 0.85 ? '#F28A1E' : '#E9E9E9') + '"></span></span>' +
        '<span class="muted">' + Math.round(ls.load * 100) + '% full at peak · ' + num(ls.riders) + ' riders</span></button>';
    });
    if (!rows.length && state.lines.length) h += '<div class="card muted">No lines match. Try clearing the filters.</div>';
    return h;
  }
  function sheetLines() {
    var h = head('Lines', state.lines.length ? '' : 'You have no lines yet'), v = lv();
    h += linesTabs('lines');
    h += '<button type="button" class="btn big dashed" data-act="newline">+ New line</button>';   // v115: at the top, not below 70+ lines
    if (state.lines.length >= 2) {
      var modes = {}; state.lines.forEach(function (L) { modes[L.mode] = true; });
      var opt = function (list, cur) { return list.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>'; }).join(''); };
      var cMap = {}, sM = S.stationMap(state), anyNone = false;
      state.lines.forEach(function (L) { var cs = lineCountries(L, sM); if (!cs.length) anyNone = true; cs.forEach(function (c) { cMap[c.cc] = c.name; }); });
      var countryList = [['all', 'All countries']].concat(Object.keys(cMap).sort(function (a, b) { return cMap[a].localeCompare(cMap[b]); }).map(function (k) { return [k, cMap[k]]; }));
      if (anyNone) countryList.push(['none', 'Country not known yet']);
      if (v.country !== 'all' && v.country !== 'none' && !cMap[v.country]) countryList.push([v.country, v.country]);
      var modeList = [['all', 'All modes']].concat(S.MODE_ORDER.filter(function (k) { return modes[k] || v.mode === k; }).map(function (k) { return [k, MODES[k].name]; }));
      h += '<div class="lfilters"><input id="lineSearch" type="search" placeholder="Search lines by name" value="' + esc(v.q) + '" autocomplete="off">' +
        '<div class="lfrow"><label>Sort<select data-lv="sort">' + opt(SORTS, v.sort) + '</select></label>' +
        '<label>Mode<select data-lv="mode">' + opt(modeList, v.mode) + '</select></label>' +
        '<label>Show<select data-lv="status">' + opt(STATUSES, v.status) + '</select></label></div>' +
        (countryList.length > 1 ? '<div class="lfrow"><label>Country<select data-lv="country">' + opt(countryList, v.country) + '</select></label></div>' : '') + '</div>';
    }
    var cp = crowdPlan();
    if (cp.rows.length) h += '<button type="button" class="btn big" data-act="fixcrowd">Fix crowding: ' + cp.rows.length + (cp.rows.length === 1 ? ' line' : ' lines') + ', ' + num(cp.n) + ' vehicles, ' + fmt(cp.cost) + '</button>';
    h += '<div id="lineList" class="lineList">' + lineListHtml() + '</div>';
    return h;
  }

  function sheetNewLine() {
    var h = head('New line', ui.pendingStation ? 'Starting from the selected station' : 'Pick a transport mode', 'lines');
    S.MODE_ORDER.forEach(function (k) {
      var m = MODES[k], open = S.isUnlocked(state, k);
      h += '<button type="button" class="card modecard' + (open ? '' : ' locked') + '" data-act="mode" data-mode="' + k + '"' + (open ? '' : ' disabled') + '>' +
        '<span class="lrow"><b>' + m.name + '</b><span class="grow"></span><span class="muted">' + (open ? m.speed + ' km/h · ' + m.cap + ' seats' : m.soon ? 'Coming soon' : 'Locked') + '</span></span>' +
        '<span class="muted">' + (open ? (m.straight ? 'Route ' : 'Track ') + fmt(m.trackKm) + '/km · stop ' + fmt(m.platform) + ' · vehicle ' + fmt(m.vehicle) + ' · stops at least ' + (m.minSpacingM >= 1000 ? (m.minSpacingM / 1000) + ' km' : m.minSpacingM + ' m') + ' apart'
          : m.soon ? m.soon : 'Unlocks at ' + num(m.unlockPax) + ' total passengers (' + num(state.lifetimePax) + ' so far)') + '</span></button>';
    });
    return h;
  }

  function sheetLine() {
    var L = S.lineById(state, ui.selLine);
    if (!L) return '';
    var m = MODES[L.mode], ls = (state.stats && state.stats.lines[L.id]) || { riders: 0, load: 0, profit: 0, cost: 0 };
    var km = S.lineLenM(state, L) / 1000, lc = S.lineReach(state, L.id);
    var h = head('<span class="dot" style="background:' + L.color + '"></span> ' + lineName(L), m.name + ' · ' + S.stopCount(L) + ' stops' + (S.isLoop(L) ? ' · loop' : '') + ' · ' + km.toFixed(1) + ' km', 'lines');
    if (ui.renaming) {
      h += '<div class="renamerow"><input id="lineNameInput" type="text" maxlength="40" placeholder="Empty = automatic name from its ends" value="' + esc(L.name || '') + '" autocomplete="off"><button type="button" class="btn primary" data-act="saverename">Save</button><button type="button" class="btn" data-act="cancelrename">Cancel</button></div>';
    }
    h += '<div class="stats">' +
      '<div><b>' + num(ls.riders) + '</b><span>riders / day</span></div>' +
      '<div><b>' + Math.round(ls.load * 100) + '%</b><span>full at peak</span></div>' +
      '<div><b>' + profitHtml(ls.profit) + '</b><span>profit / day</span></div>' +
      '<div><b>' + fmt(ls.cost) + '</b><span>running cost / day</span></div>' +
      '<div><b>' + num(lc.popReached) + '</b><span>residents near stops</span></div>' +
      '<div><b>' + num(lc.jobsReached) + '</b><span>jobs near stops</span></div></div>';
    if (calc.stale) h += '<p class="muted small">Riders and profit update at the end of the day.</p>';   // v182
    var tier = S.tierOf(L);
    h += '<div class="tierrow"><span><b>' + esc(tier.name) + '</b> <span class="muted">· ' + S.vehCap(L) + ' places each · ' + fmt(S.vehPrice(L)) + ' to buy · ' + fmt(S.vehDay(L)) + '/day</span></span>' +
      (S.TIERS[L.mode] ? '<button type="button" class="btn small" data-act="tiers">' + (ui.pickingTier ? 'Close' : 'Change type') + '</button>' : '') + '</div>';
    if (ui.pickingTier && S.TIERS[L.mode]) {
      var curT = L.tier === undefined ? S.baseTier(L.mode) : L.tier;
      h += '<div class="tiers"><span class="muted small">The whole fleet switches at once: the new vehicles are bought and the old ones sold at half price.</span>' + S.TIERS[L.mode].map(function (t, i) {
        var price = m.vehicle * t.k, day = m.vehicleDay * t.k, sw = S.tierSwitchCost(L, i), on = i === curT;
        return '<button type="button" class="tier' + (on ? ' on' : '') + '" data-act="settier" data-id="' + i + '"' + (on ? ' disabled' : '') + '>' +
          '<span class="lrow"><b>' + esc(t.name) + '</b><span class="grow"></span><span>' + t.cap + ' places</span></span>' +
          '<span class="muted small">' + fmt(price) + ' each · ' + fmt(day) + '/day · ' + (on ? 'in use' : (sw >= 0 ? 'switch ' + L.vehicles + ': ' + fmt(sw) : 'switch ' + L.vehicles + ': ' + fmt(-sw) + ' back')) + '</span></button>';
      }).join('') + '</div>';
    }
    h += '<div class="stepper"><span><b>Vehicles</b> <span class="muted">(' + fmt(S.vehPrice(L)) + ' each)</span></span><span class="grow"></span>' +
      '<button type="button" class="round" data-act="vminus" aria-label="Sell a vehicle">−</button><input id="vehInput" class="vinput" type="number" inputmode="numeric" min="1" max="' + S.BAL.maxVehicles + '" value="' + L.vehicles + '" aria-label="Number of vehicles">' +
      '<button type="button" class="round primary" data-act="vplus" aria-label="Buy a vehicle">+</button></div>';
    var cp1 = crowdPlan(L.id);
    if (cp1.rows.length && held(L)) h += '<p class="muted small">Set by Fix line: a few people are left behind, but more vehicles would lose money.</p>';
    else if (cp1.rows.length) h += '<div class="btnrow"><button type="button" class="btn" data-act="fixcrowd1">Fix crowding: buy ' + num(cp1.n) + ' for ' + fmt(cp1.cost) + '</button></div>';
    if (ls.profit < 0 && L.stations.length >= 2 && L.vehicles > 0 && !ls.strike && !(L.hold && calc.stale)) h += '<div class="btnrow"><button type="button" class="btn" data-act="fixline">Fix line: stop it losing money</button></div>';   // v188
    if (cp1.capped.length) h += '<p class="muted small">Too full even with ' + BAL.maxVehicles + ' vehicles: choose a bigger vehicle type with Change type.</p>';
    if (ui.pickingColor) {
      h += '<div class="swatches"><span class="muted small">Line colour</span><div class="swrow">' + PALETTE.map(function (c) {
        return '<button type="button" class="sw' + (c.toLowerCase() === String(L.color).toLowerCase() ? ' on' : '') + '" data-act="setcolor" data-color="' + c + '" style="background:' + c + '" aria-label="Colour ' + c + '"></button>';
      }).join('') + '<label class="sw custom" title="Pick any colour">+<input id="lineColorInput" type="color" value="' + (/^#[0-9a-fA-F]{6}$/.test(L.color) ? L.color : '#ffffff') + '"></label></div></div>';
    }
    var parentL = L.branchOf ? S.lineById(state, L.branchOf) : null, kids = state.lines.filter(function (o) { return o.branchOf === L.id; });
    if (parentL) h += '<p class="muted small">Branch of <a href="#" data-act="gotoline" data-id="' + parentL.id + '">' + lineName(parentL) + '</a>. New stops are added at its own end.</p>';
    if (kids.length) h += '<p class="muted small">Branches: ' + kids.map(function (o) { return '<a href="#" data-act="gotoline" data-id="' + o.id + '">' + lineName(o) + '</a>'; }).join(', ') + '</p>';
    h += '<div class="btnrow"><button type="button" class="btn primary" data-act="edit">Add stops</button>' +
      (L.stations.length >= 2 ? '<button type="button" class="btn" data-act="insert">Insert a stop</button>' : '') +
      (S.isLoop(L) ? '<button type="button" class="btn" data-act="openloop">Open the loop</button>' : '<button type="button" class="btn" data-act="undostop"' + (L.stations.length ? '' : ' disabled') + '>Undo last stop</button>') +
      '<button type="button" class="btn" data-act="rename">Rename</button>' +
      '<button type="button" class="btn" data-act="colour">Colour</button>' +
      (L.branchOf ? '' : '<button type="button" class="btn" data-act="reverse">Reverse</button>') +
      (!MODES[L.mode].straight && !S.isLoop(L) && L.stations.length >= 3 ? '<button type="button" class="btn" data-act="branch">Add a branch</button>' : '') +
      '<button type="button" class="btn danger" data-act="delete">Delete</button></div>';
    h += MODES[L.mode].straight ? '<p class="muted small tip">Planes fly in a straight line between airports.</p>' : '<p class="muted small tip">Tip: tap a segment of this line on the map to flip its bend.</p>';
    return h;
  }

  function sheetStation() {
    var s = S.stationMap(state).get(ui.selStation);
    if (!s) return '';
    var serving = state.lines.filter(function (L) { return L.stations.indexOf(s.id) >= 0 && L.stations.length >= 2; });
    var r = catchRadiusFor(s.id) || MODES.bus.catchM / S.mScale(state, s.y), pop = 0, jobs = 0;
    S.blocksAround(state, [{ x: s.x, y: s.y, r: r }]).forEach(function (b) { if (Math.hypot(b.x - s.x, b.y - s.y) <= r) { pop += b.pop; jobs += b.jobs; } });
    var waiting = state.stats && state.stats.waiting[s.id] || 0;
    var h = head(esc(s.name), serving.length ? 'Served by ' + serving.length + (serving.length > 1 ? ' lines' : ' line') : 'No lines yet');
    h += '<div class="chips">' + serving.map(function (L) { return '<button type="button" class="chip chipbtn" data-act="gotoline" data-id="' + L.id + '"><span class="dot" style="background:' + L.color + '"></span>' + lineName(L) + ' ›</button>'; }).join('') + '</div>';   // v89: tap a line to open it
    if (serving.length) {
      h += '<div class="rmlines">' + serving.map(function (L) {
        var can = S.isLoop(L) ? S.stopCount(L) > 3 : L.stations.length > 2;
        return '<button type="button" class="btn small" data-act="rmfromline" data-id="' + L.id + '"' + (can ? '' : ' disabled title="A line needs two stops"') + '>Remove from ' + lineName(L) + '</button>';
      }).join('') + '</div>';
    }
    var walks = walksNow().filter(function (w) { return w.a === s.id || w.b === s.id; });
    if (walks.length) {
      var sm2 = S.stationMap(state);
      h += '<p class="muted small">Walking interchange: ' + walks.map(function (w) {
        var o = sm2.get(w.a === s.id ? w.b : w.a); if (!o) return '';
        var ol = state.lines.filter(function (L) { return L.stations.indexOf(o.id) >= 0 && L.stations.length >= 2; }).map(function (L) { return '<span class="dot" style="background:' + L.color + '"></span>'; }).join('');
        return '<b>' + esc(o.name) + '</b> ' + ol + ' (' + w.m + ' m, ' + Math.max(1, Math.round(w.m / S.BAL.walkSpeed)) + ' min walk)';
      }).join(', ') + '</p>';
    }
    h += '<div class="stats"><div><b>' + num(pop) + '</b><span>residents nearby</span></div><div><b>' + num(jobs) + '</b><span>jobs nearby</span></div>' +
      '<div><b>' + num(waiting) + '</b><span>left behind / day</span></div></div>';
    if (ui.renamingStation) {
      h += '<div class="renamerow"><input id="stationNameInput" type="text" maxlength="' + NAME_MAX + '" placeholder="Station name (empty = automatic)" value="' + esc(s.name) + '" autocomplete="off"><button type="button" class="btn primary" data-act="ssave">Save</button><button type="button" class="btn" data-act="scancel">Cancel</button></div>';
    }
    if (s.town) h += '<p class="muted small">' + flagOf(s.cc) + ' <a href="#" data-act="cityof" data-id="' + s.id + '">' + esc(s.town) + ' city page</a></p>';
    if (serving.length) h += '<div class="btnrow"><button type="button" class="btn primary" data-act="follow">Follow a passenger</button></div>';
    h += '<div class="btnrow"><button type="button" class="btn' + (serving.length ? '' : ' primary') + '" data-act="linefrom">New line from here</button>' +
      '<button type="button" class="btn" data-act="srename">Rename</button>' +
      '<button type="button" class="btn" data-act="smove">Move</button>' +
      (state.source === 'osm' ? '<button type="button" class="btn" data-act="realstop">' + (s.real ? 'Look up real stop again' : 'Use the real stop here') + '</button>' : '') +
      (serving.length ? '' : '<button type="button" class="btn danger" data-act="rmstation">Remove station</button>') + '</div>';
    var nearL = landmarksNear(s, 800).slice(0, 4);
    if (nearL.length) h += '<p class="muted small">Nearby: ' + nearL.map(function (o) { var d = TGOsm.LANDMARK[o.l.kind]; return d.icon + ' <b>' + esc(o.l.name) + '</b> (' + d.label + ', ' + Math.round(o.d / 10) * 10 + ' m)'; }).join(' · ') + '</p>';
    return h;
  }

  function onSheetClick(e) {
    var t = e.target.closest('[data-act]'); if (!t || !state) return;
    var act = t.getAttribute('data-act'), id = +t.getAttribute('data-id');
    var res;
    switch (act) {
      case 'speed': bulk.speed = Math.max(1, Math.min(3, id)); try { window.localStorage.setItem('transit-game-loadspeed', String(bulk.speed)); } catch (e2) { /* ignore */ } renderSheet(); setTimeout(ensureView, 50); break;
      case 'skiparea': skipLoading(); break;
      case 'unskip': skippedKeys = {}; chunkFailed = {}; bulk.on = true; setTimeout(ensureView, 50); renderSheet(); break;
      case 'loadfirst': bulk.first = bulk.first === id ? null : id; bulk.on = true; chunkFailed = {}; setTimeout(ensureView, 50); renderSheet(); break;
      case 'mapbright': ui.view.bright = id; saveView(); setTiles(); renderSheet(); break;
      case 'rebalance': rebalanceNow(); break;
      case 'corefirst': bulk.core = !bulk.core; if (bulk.core) { bulk.on = true; chunkFailed = {}; setTimeout(ensureView, 50); } renderSheet(); break;
      case 'bulkload': if (bulk.on) bulk.on = false; else bulk.on = true; if (!bulk.on) bulk.core = false; if (bulk.on) { chunkFailed = {}; setTimeout(ensureView, 50); } renderSheet(); break;
      case 'set': {
        var key = t.getAttribute('data-key');
        if (key === 'demand') { ui.showDemand = !ui.showDemand; if (ui.showDemand) ui.legendHidden = false; }
        else if (key === 'mode') { var mk = t.getAttribute('data-mode'); if (ui.view.hide[mk]) delete ui.view.hide[mk]; else ui.view.hide[mk] = true; if (ui.selLine && ui.view.hide[(S.lineById(state, ui.selLine) || {}).mode]) ui.selLine = null; }
        else ui.view[key] = !ui.view[key];
        if (key === 'smooth') resizeCanvas();
        saveView(); renderSheet(); renderDock(); break;
      }
      case 'dosearch': { var sq = $('searchInput'); runSearch(sq ? sq.value : ''); break; }
      case 'sgo': { var r1 = ui.search && ui.search.results && ui.search.results[+t.getAttribute('data-id')]; if (r1) { searchGo(r1); ui.sheet = ui.editing ? 'none' : 'none'; renderSheet(); renderDock(); } break; }
      case 'sadd': { var r2 = ui.search && ui.search.results && ui.search.results[+t.getAttribute('data-id')]; if (r2) searchAdd(r2); break; }
      case 'close': if (ui.sheet === 'search') { closeSearch(); break; }
        ui.trip = null; ui.renaming = false; ui.renamingStation = false; ui.sheet = 'none'; ui.selLine = null; ui.selStation = null; ui.pendingStation = null; renderSheet(); renderDock(); break;
      case 'lines': ui.sheet = 'lines'; ui.selStation = null; ui.pendingStation = null; renderSheet(); renderDock(); break;
      case 'selline': selectLine(id); break;
      case 'rmfromline':
        if (!window.confirm('Take this stop off the line? The station stays on the map and you get half the cost back.')) break;
        res = S.removeStopFromLine(state, id, ui.selStation);
        if (!res.ok) toast(res.msg); else { toast('Stop removed, ' + fmt(res.refund) + ' back'); afterChange(); renderSheet(); }
        break;
      case 'clearlv': lv().mode = 'all'; lv().status = 'all'; lv().country = 'all'; lv().q = ''; saveLv(); renderSheet(); break;
      case 'selstation': selectStation(id); break;
      case 'goaltab': ui.goalTab = t.getAttribute('data-id'); renderSheet(); break;
      case 'skipgoal': {
        var gq = ((state.goals && state.goals.active) || []).filter(function (q) { return q.id === id; })[0];   // v142: ask first, a skipped goal does not come back
        if (!gq) break;
        ask('Skip <b>' + esc(gq.title) + '</b>?<br><span class="muted small">It will not come back, and a different goal takes its place.</span>', 'Skip', 'Keep', function () {
          var sk = TGGoals.skip(state, id);
          if (sk) { toast('Skipped: ' + sk.title); scheduleSave(); renderSheet(); }
        });
        break;
      }
      case 'gotospot': {
        var gg = state.goals && state.goals.active.filter(function (q) { return q.id === id; })[0];
        if (gg && gg.towns) { fitGame(gg.towns, true); break; }   // v106: corridor
        if (gg && gg.spot && gg.r > 2000) { var gw = gg.r / S.mScale(state, gg.spot.y); ui.sheet = 'none'; renderSheet(); renderDock(); fitGame([{ x: gg.spot.x - gw, y: gg.spot.y - gw }, { x: gg.spot.x + gw, y: gg.spot.y + gw }], false); break; }   // v192: the whole circle
        if (gg && gg.spot) { map.setView(map.unproject(L.point(centerPx.x + gg.spot.x, centerPx.y + gg.spot.y), Z), Math.max(map.getZoom(), 14), { animate: true }); ui.sheet = 'none'; renderSheet(); renderDock(); }
        break;
      }
      case 'rename': ui.renaming = true; renderSheet(); setTimeout(function () { var i = $('lineNameInput'); if (i) { i.focus(); i.select(); } }, 30); break;
      case 'realall': if (!realAll && confirm('Look up the real stop for every stop on your lines? Stops get the real name and move onto the real spot where the spacing allows. Names you typed yourself are kept.')) { startRealAll(); renderSheet(); } break;
      case 'realstop': if (ui.selStation) queueReal(ui.selStation, modeOfStation(ui.selStation), true); break;
      case 'srename': ui.renamingStation = true; renderSheet(); setTimeout(function () { var i = $('stationNameInput'); if (i) { i.focus(); i.select(); } }, 30); break;
      case 'scancel': ui.renamingStation = false; renderSheet(); break;
      case 'ssave': {
        var si = $('stationNameInput'), st2 = S.stationMap(state).get(ui.selStation);
        if (st2 && si) {
          var nm2 = si.value.trim().slice(0, NAME_MAX);
          if (nm2) { st2.name = nm2; st2.named = true; st2.custom = true; }
          else { st2.custom = false; st2.named = false; st2.name = 'Stop ' + st2.id; queueName(st2.id); }   // back to the automatic street name
        }
        ui.renamingStation = false;
        if (window.TGGoals) handleEvents(TGGoals.check(state));   // v72: a naming goal finishes at once, not at the end of the day
        updateHud(); renderSheet(); scheduleSave(); break;
      }
      case 'cancelrename': ui.renaming = false; renderSheet(); break;
      case 'saverename':
        var li = $('lineNameInput'), ln = S.lineById(state, ui.selLine);
        if (ln && li) { var nm = li.value.trim().slice(0, 40); if (nm) { ln.name = nm; ln.autoNamed = false; } else { delete ln.name; ln.autoNamed = true; updateAutoNames(); } }
        ui.renaming = false; renderSheet(); renderBanner(); scheduleSave(); break;
      case 'newline': ui.sheet = 'newline'; renderSheet(); break;
      case 'export': exportSave(); break;
      case 'import': $('importFile').click(); break;
      case 'menu': save().then(function () { if (saveFailed) { toast('This browser could not store your game, so it stays open. Download a backup from the Menu first.', 8000); return; } state = null; ui.sheet = 'none'; renderSheet(); $('start').className = 'overlay'; $('startMsg').textContent = ''; refreshContinue(); }); break;
      case 'snap': restoreSnapshot(t.getAttribute('data-slot')); break;
      case 'mode':
        res = S.startLine(state, t.getAttribute('data-mode'));
        if (!res.ok) return toast(res.msg);
        if (ui.pendingStation) {
          var add = S.addStopToLine(state, res.id, ui.pendingStation);
          if (!add.ok) toast(add.msg);
          ui.pendingStation = null;
        }
        startEditing(res.id); afterChange(); break;
      case 'colour': ui.pickingColor = !ui.pickingColor; renderSheet(); break;
      case 'tiers': ui.pickingTier = !ui.pickingTier; renderSheet(); break;
      case 'settier': {
        var Lt = S.lineById(state, ui.selLine), ti = +t.getAttribute('data-id'), tt = Lt && S.TIERS[Lt.mode][ti];
        var rt = S.setTier(state, ui.selLine, ti);
        if (rt.ok) { ui.pickingTier = false; toast(lineRaw(Lt) + ' now runs ' + tt.name + (rt.cost >= 0 ? ', ' + fmt(rt.cost) : ', ' + fmt(-rt.cost) + ' back')); afterChange(); }
        else toast(rt.msg);
        renderSheet(); break;
      }
      case 'setcolor': setLineColor(t.getAttribute('data-color')); break;
      case 'edit': startEditing(ui.selLine); break;
      case 'insert': startEditing(ui.selLine); ui.insertMode = true; renderBanner(); toast('Tap the map: the stop joins the nearest part of the line'); break;
      case 'done': finishEditing(); break;
      case 'smove': if (ui.selStation) { ui.movingStation = ui.selStation; ui.sheet = 'none'; renderSheet(); renderBanner(); toast('Tap the new spot for the station', 3000); } break;   // v144
      case 'smovecancel': ui.movingStation = null; ui.sheet = ui.selStation ? 'station' : 'none'; renderSheet(); renderBanner(); break;
      case 'branch': ui.branchPick = ui.selLine; ui.sheet = 'none'; renderSheet(); renderBanner(); toast('Tap the stop where the branch leaves the line', 3500); break;
      case 'branchcancel': ui.branchPick = null; ui.branchAt = null; ui.sheet = ui.selLine ? 'line' : 'none'; renderSheet(); renderBanner(); break;
      case 'branchkeep': {
        var rb = S.createBranch(state, ui.branchPick, ui.branchAt, t.getAttribute('data-id'));
        ui.branchPick = null; ui.branchAt = null;
        if (!rb.ok) { toast(rb.msg, 4000); ui.sheet = 'line'; renderSheet(); renderBanner(); break; }
        afterChange(); startEditing(rb.line.id);
        toast('Branch made. Now tap the stops of the branch, starting next to where it leaves the line.', 5000);
        break;
      }
      case 'follow': followPassenger(ui.selStation, 'any'); break;
      case 'tripagain': followPassenger(id, ui.trip ? ui.trip.kindAsked : 'any'); break;
      case 'tripkind': followPassenger(id, t.getAttribute('data-k')); break;
      case 'tripstop': ui.trip = null; selectStation(id); break;
      case 'cities': ui.sheet = 'cities'; ui.selLine = null; ui.selStation = null; renderSheet(); renderDock(); break;
      case 'lookuptowns': queueUnnamed(); renderSheet(); break;
      case 'city': ui.cityKey = t.getAttribute('data-key'); ui.sheet = 'city'; renderSheet(); $('sheet').scrollTop = 0; break;
      case 'stats': ui.sheet = 'stats'; renderSheet(); break;
      case 'cityshow': { var cc0 = cityList().find(function (x) { return x.key === ui.cityKey; }); if (cc0) fitGame(cc0.stops, true); break; }
      case 'gostop': { var gs = S.stationMap(state).get(id); if (gs) { selectStation(id); fitGame([gs, { x: gs.x + 40, y: gs.y + 40 }, { x: gs.x - 40, y: gs.y - 40 }], true); } break; }
      case 'cityof': { var cs = S.stationMap(state).get(id); if (cs) { ui.cityKey = cityKey(cs); ui.sheet = 'city'; renderSheet(); } break; }
      case 'undo': doUndo(); break;
      case 'redo': doRedo(); break;
      case 'reqhistall': ui.reqHistAll = true; renderSheet(); break;
      case 'reqfilter': ui.reqFilter = t.getAttribute('data-id'); renderSheet(); break;
      case 'goals': ui.sheet = 'goals'; ui.goalTab = 'goals'; renderSheet(); renderDock(); break;
      case 'reqtab': ui.sheet = 'goals'; ui.goalTab = 'req'; renderSheet(); renderDock(); break;
      case 'reqshow': { var rq2 = ((state.req && state.req.active) || []).filter(function (q) { return q.id === id; })[0]; if (rq2) { var rp = rq2.r / S.mScale(state, rq2.spot.y) * 2.5, ns = []; state.stations.forEach(function (s0) { if (s0.town === rq2.town) ns.push(s0); }); var near0 = ns.sort(function (a, b) { return Math.hypot(a.x - rq2.spot.x, a.y - rq2.spot.y) - Math.hypot(b.x - rq2.spot.x, b.y - rq2.spot.y); })[0]; var pts = [{ x: rq2.spot.x - rp, y: rq2.spot.y - rp }, { x: rq2.spot.x + rp, y: rq2.spot.y + rp }]; if (near0) pts.push(near0); fitGame(pts, true); } break; }
      case 'jshow': { var JJ = state.req && state.req.jour; if (JJ) { var a0 = JJ.cities[JJ.step], b0 = JJ.cities[JJ.step + 1]; fitGame([a0, b0], true); } break; }
      case 'jabandon': if (window.TGGoals && confirm('Give up this journey? Legs you built stay built; you get a new journey in about 10 days.')) { var ab = TGGoals.abandonJourney(state); if (ab) toast('Journey given up'); renderSheet(); scheduleSave(); } break;
      case 'reqdecline': if (window.TGGoals) { var dr = TGGoals.declineRequest(state, id); if (dr) toast(dr.town + ' takes note (mood −5)'); renderSheet(); scheduleSave(); } break;
      case 'gotoline': { var gl = +t.getAttribute('data-id'); if (S.lineById(state, gl)) selectLine(gl); break; }
      case 'undostop': {   // v195: takes the last added stop off this line (it used to undo the last change anywhere)
        var uL = S.lineById(state, ui.selLine), uM = S.stationMap(state), uId = uL && uL.stations[uL.lastAdd === 'start' && uL.stations.length > 1 ? 0 : uL.stations.length - 1], uB = state.balance;
        res = S.undoLastStop(state, ui.selLine);
        if (!res.ok) { toast(res.msg); break; }
        toast((uM.get(uId) ? uM.get(uId).name : 'The last stop') + ' is off the line, ' + fmt(state.balance - uB) + ' back' + (uL.stations.length < 2 ? '. Now tap the stop it should go to' : ''), 4500);
        if (uL.stations.length < 2) startEditing(uL.id);   // one stop is not a line: choose another now (Done without one cancels the line)
        afterChange(); break;
      }
      case 'reverse': S.reverseLine(state, ui.selLine); afterChange(); break;
      case 'openloop': { var ro = S.openLoop(state, ui.selLine); if (ro.ok) { toast('Loop opened, ' + fmt(ro.refund) + ' back'); afterChange(); } break; }
      case 'delete':
        if (window.confirm('Delete this line? You get half the vehicle cost back.')) { S.deleteLine(state, ui.selLine); ui.selLine = null; ui.sheet = 'lines'; afterChange(); }
        break;
      case 'poster': posterOpen(t.getAttribute('data-key')); break;
      case 'postermake': posterMake(); break;
      case 'postershuffle': PO.seed++; posterMake(); break;
      case 'posterdark': { var pd0 = id === 1; if (pd0 !== PO.dark) { PO.dark = pd0; if (PO.url && !PO.busy) posterMake(); else { if (PO.busy) { posterStop(); posterMake(); } else renderSheet(); } } break; }
      case 'postersave': posterSave(); break;
      case 'fixcrowd': fixCrowding(); break;
      case 'fixline': fixLine(ui.selLine); break;
      case 'fixcrowd1': fixCrowding(ui.selLine); break;
      case 'vplus': res = S.setVehicles(state, ui.selLine, 1); if (!res.ok) toast(res.msg); afterChange(); break;
      case 'vminus': res = S.setVehicles(state, ui.selLine, -1); if (!res.ok) toast(res.msg); afterChange(); break;
      case 'linefrom': ui.pendingStation = ui.selStation; ui.sheet = 'newline'; renderSheet(); break;
      case 'rmstation':
        res = S.removeStation(state, ui.selStation);
        if (!res.ok) toast(res.msg); else { ui.selStation = null; ui.sheet = 'none'; afterChange(); }
        break;
    }
  }

  /* ---------- save / load ---------- */
  var lastSnap = 0, saveFailed = false;
  var savingNow = null;   // the save being packed
  function save(atOnce) {   // atOnce: the page is being left, no time for slices
    if (!state) return Promise.resolve();
    lastSaveAt = Date.now(); if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    var c = map.getCenter(), data = { state: state, view: { lat: c.lat, lng: c.lng, zoom: map.getZoom() }, dayProg: ui.dayProg, savedAt: Date.now() }, day = state.day;
    pendingAt = data.savedAt;
    var snap = Date.now() - lastSnap > 5 * 60 * 1000;
    var p = packRaw(data, atOnce === true, snap ? day : null).then(function (r) {
      if (!r) { saveFailed = true; return; }
      if (r.stored) {   // v166: the worker has already written it
        baseAt = data.savedAt; ui.lastSaved = Date.now(); saveFailed = false; if (snap) lastSnap = Date.now();
        if (ui.sheet === 'save') renderSheet();
        return;
      }
      if (r.newer) return r.newer;
      return storeRaw(r.raw, day, data.savedAt);
    }, function () { saveFailed = true; /* could not pack: try again at the next save */ });
    if (savingNow && savingNow.data === data) savingNow.p = p;
    return p;
  }
  /* v152: the save text is built in js/saveworker.js, so the map does not freeze for half a second at every save of a big world.
     If the worker cannot be used, it is built here as before. */
  var packW = { w: null, ok: true, seq: 0, wait: {} };
  /* v166: the blocks are copied in slices, and the worker also writes the text to storage itself (25 MB and more coming back to the page and
     going out again froze the map twice). -> { stored } or, if it could not write, { raw }, { newer: promise } when a newer save took over. */
  function packRaw(data, now, snapDay) {
    if (packW.ok && !packW.w) {
      try {
        packW.w = new Worker('js/saveworker.js');
        packW.w.onmessage = function (ev) { var d = ev.data, cb = packW.wait[d.seq]; delete packW.wait[d.seq]; if (cb) cb(d); };
        packW.w.onerror = function () { packW.ok = false; packW.w = null; var w = packW.wait; packW.wait = {}; Object.keys(w).forEach(function (k) { w[k]({ error: 'worker failed' }); }); };
      } catch (e) { packW.ok = false; packW.w = null; }
    }
    function here() { try { return Promise.resolve({ raw: JSON.stringify(packData(data)) }); } catch (e) { return Promise.reject(e); } }
    if (!packW.ok || !packW.w) return here();
    var st = data.state, me = savingNow = { data: data, p: null }, lm = [];
    function put(a, o, b, i) {
      if (!i) lm = [];
      if (b.lm) lm.push(i, b.lm);
      a[o] = b.x; a[o + 1] = b.y; a[o + 2] = b.pop; a[o + 3] = b.jobs;
      a[o + 4] = b.cap === undefined ? NaN : +b.cap; a[o + 5] = b.jcap === undefined ? NaN : +b.jcap;
    }
    return new Promise(function (resolve) {
      packBlocks(st, 6, put, now, function (a) {
        if (savingNow !== me) { resolve({ newer: savingNow && savingNow.p }); return; }   // a newer save has started: this one must not land after it
        savingNow = null;
        var ps = {}, head = {}, k, seq = ++packW.seq;
        for (k in st) if (k !== 'blocks' && k !== 'landmarks') ps[k] = st[k];
        for (k in data) if (k !== 'state') head[k] = data[k]; head.state = ps;
        packW.wait[seq] = function (d) { if (d.error) here().then(resolve, function () { resolve(null); }); else resolve(d); };
        try { packW.w.postMessage({ seq: seq, head: head, blocks: a, lm: lm, landmarks: st.landmarks || null, snapDay: snapDay }, [a.buffer]); }
        catch (e) { delete packW.wait[seq]; packW.ok = false; here().then(resolve, function () { resolve(null); }); }
      });
    });
  }
  function storeRaw(raw, day, at) {
    var p = Store.put('main', raw).then(function (ok) {
      if (ok) { baseAt = at; ui.lastSaved = Date.now(); saveFailed = false; if (ui.sheet === 'save') renderSheet(); }
      else if (!saveFailed) {
        saveFailed = true;
        // out of space? the older copies are the biggest thing we store, so drop them and try the main save once more
        return freeSnapshots().then(function () { return Store.put('main', raw); }).then(function (ok2) {   // v195: waited for, so a backup knows how it went
          if (ok2) { baseAt = at; saveFailed = false; ui.lastSaved = Date.now(); toast('Browser storage was full, so the older copies were deleted. The game is saved.', 5000); }
          else toast('Could not save in this browser (' + (Store.lastError || 'no space') + '). Download a backup from the Menu.', 8000);
        });
      }
    });
    if (Date.now() - lastSnap > 5 * 60 * 1000) { lastSnap = Date.now(); p = p.then(function () { return writeSnapshot(raw, day); }); }
    return p;
  }

  function freeSnapshots() {
    ui.snaps = [];
    return Promise.all(['snap0', 'snap1', 'snap2', 'snapmeta'].map(function (k) { return Store.del(k); }));
  }
  /* A few older copies of the save, so a mistake can be undone. */
  function readMeta() { return Store.get('snapmeta').then(function (m) { try { return m ? JSON.parse(m) : { n: 0, list: [] }; } catch (e) { return { n: 0, list: [] }; } }); }
  function writeSnapshot(raw, day) {
    return readMeta().then(function (meta) {
      var slot = 'snap' + (meta.n % 3);
      return Store.put(slot, raw).then(function (ok) {
        if (!ok) return;
        meta.list = meta.list.filter(function (e) { return e.slot !== slot; });
        meta.list.push({ slot: slot, day: day, at: Date.now() });
        meta.n += 1;
        return Store.put('snapmeta', JSON.stringify(meta));
      });
    });
  }
  function loadSnapshotList() {
    return readMeta().then(function (meta) { ui.snaps = meta.list.slice().sort(function (a, b) { return b.at - a.at; }); });
  }

  /* Resolves to the saved game or null. Moves a save from the old localStorage location when it finds one. */
  function loadSave() {
    return Store.get('main').then(function (raw) {
      if (raw) { try { return applyQuick(parseSave(raw)); } catch (e) { return null; } }
      var old = null;
      try { old = window.localStorage.getItem(LEGACY_KEY); } catch (e) { /* ignore */ }
      if (!old) return null;
      var parsed; try { parsed = JSON.parse(old); } catch (e) { return null; }
      return Store.put('main', old).then(function (ok) {
        if (ok) { try { window.localStorage.removeItem(LEGACY_KEY); } catch (e) { /* ignore */ } }
        return parsed;
      });
    });
  }
  // v114: the end-of-day save at most once every 30 s: at 8x speed a day ends every few seconds, and writing a big save (11 MB) briefly
  // freezes the map. Changes you make and leaving or hiding the game still save at once.
  // v128: autosave at most once every 3 minutes (writing a big save, 12 MB on day 1600, briefly freezes the map, worst on phones).
  // Every change marks the game as needing a save; leaving or hiding the game, and loading a backup, still save at once.
  var AUTOSAVE_MS = 180000, lastSaveAt = 0;
  function daySave() { scheduleSave(); }
  function scheduleSave(slow) {
    if (!slow) quickSoon();   // v158; v181: not for homes that loaded, which the quick save leaves out anyway
    if (saveTimer) return;   // a save is already coming
    saveTimer = setTimeout(function () { saveTimer = null; save(); }, Math.max(600, lastSaveAt + AUTOSAVE_MS - Date.now()));
  }

  /* v158: the quick save. The full save (25 MB and more on a big world) is written in the background and does not finish when the page is
     closed or refreshed, so whatever changed since the last one was lost. What you build and earn (QUICK_KEYS: everything but the homes,
     landmarks and loaded map areas, well under 1 MB) is also written at once to localStorage: half a second after a change, every 20 s
     while the game runs and when the page is left. loadSave puts it on top of the full save it belongs to (base = that save's savedAt).
     Map areas and homes are left out together on purpose: an area marked loaded without its homes would stay empty for good. */
  var QUICK_KEY = 'transit-game-quick', baseAt = 0, pendingAt = 0, quickTimer = null;
  var QUICK_KEYS = ['stations', 'lines', 'nextId', 'lineCount', 'balance', 'day', 'negDays', 'over', 'lifetimePax', 'history', 'stats', 'goals', 'req', 'ev', 'ach', 'unlocked', 'seed'];
  function quickSave() {
    if (quickTimer) { clearTimeout(quickTimer); quickTimer = null; }
    if (!state) return;
    try {
      var c = map.getCenter(), part = {};
      QUICK_KEYS.forEach(function (k) { if (state[k] !== undefined) part[k] = state[k]; });
      window.localStorage.setItem(QUICK_KEY, JSON.stringify({ at: Date.now(), base: [baseAt, pendingAt], center: state.center, view: { lat: c.lat, lng: c.lng, zoom: map.getZoom() }, dayProg: ui.dayProg, state: part }));
    } catch (e) { /* no room or not allowed: the full save is still made */ }
  }
  function quickSoon() { if (!quickTimer) quickTimer = setTimeout(quickSave, ui.editing ? 3000 : 500); }   // v170: fewer while a line is built; leaving the page still saves at once
  function dropQuick() { try { window.localStorage.removeItem(QUICK_KEY); } catch (e) { /* ignore */ } }
  function applyQuick(data) {
    var st = data && data.state, q = null;
    baseAt = (data && data.savedAt) || 0; pendingAt = 0;
    try { q = JSON.parse(window.localStorage.getItem(QUICK_KEY)); } catch (e) { return data; }
    if (!st || !baseAt || !q || !q.state || !q.center || !st.center || !(q.at > baseAt) || q.base.indexOf(baseAt) < 0 || q.center.lat !== st.center.lat || q.center.lng !== st.center.lng) return data;
    QUICK_KEYS.forEach(function (k) { if (q.state[k] !== undefined) st[k] = q.state[k]; });
    data.view = q.view; data.dayProg = q.dayProg;
    return data;
  }

  /* v197: a line still being built when the game was closed stayed behind with one stop or none: it is taken away when the game opens, its stop refunded */
  function dropGhostLines() {
    state.lines.filter(function (L) { return L.stations.length < 2; }).forEach(function (L) { while (L.stations.length) if (!S.undoLastStop(state, L.id).ok) break; S.deleteLine(state, L.id); });
  }

  /* ---------- new game and start screen ---------- */
  function beginGame(st, view) {
    state = st; sayQ = []; toastNow = null;
    ui.trip = null; undo.stack = []; undo.cur = null;   // v86: undo starts fresh for each game
    if (!state.chunks) state.chunks = {};
    centerPx = map.project(L.latLng(st.center.lat, st.center.lng), Z);
    map.setView(view ? [view.lat, view.lng] : [st.center.lat, st.center.lng], view ? view.zoom : 14, { animate: false });
    ui.editing = null; ui.selLine = null; ui.selStation = null; ui.sheet = 'none'; ui.tool = 'move'; ui.speed = 1;
    ui.hint = !st.lines.length;
    ui.lastS = 0;
    $('start').className = 'overlay hidden';
    $('over').className = 'overlay hidden';
    dropGhostLines(); fixWrappedStops(); fixCanaryChunks(); fixNorthAfricaChunks(); relayout(); initCalc(); undoReset(); loadPlaces(); updateAutoNames();
    if (state.stats && state.stats.lines && calc.ok) requestStats();   // a loaded game shows its saved numbers at once and the worker refreshes them
    else state.stats = S.computeNetwork(state);
    if (window.TGGoals) { TGGoals.ensure(state); var evs0 = TGGoals.check(state); setTimeout(function () { handleEvents(evs0.filter(function (e) { return e.type === 'ach' || e.type === 'achBulk'; })); }, 1500); }
    updateHud(); renderDock(); renderSheet(); renderBanner();
    state.stations.forEach(function (x) { if (x.named && !x.custom && /^[A-Za-z]?\d{1,4}[A-Za-z]?$/.test(String(x.name).trim())) { x.named = false; x.name = 'Stop ' + x.id; } });
    nameQueue = []; queueUnnamed(); queueEnglish();
    ((state.req && state.req.active) || []).forEach(function (r) { if (r.place === undefined) r.asked = 0; }); pumpReqNames();
    upgradeOldSave(state);
    setTimeout(ensureView, 2500);
    if (state.over) showOver();
  }

  // v61: five servers. overpass.kumi.systems is the old name of overpass.private.coffee (same operator), z.overpass-api.de is one of the two machines behind overpass-api.de,
  // and ovp.dresel.systems is a free Europe-only copy (no key, updated nightly): it is only asked about squares inside Europe, because for anywhere else it would answer "nothing here" and the area would be saved empty.
  var OVERPASS = [
    { url: 'https://overpass-api.de/api/interpreter' },
    { url: 'https://overpass.kumi.systems/api/interpreter' },
    { url: 'https://overpass.private.coffee/api/interpreter' },
    { url: 'https://z.overpass-api.de/api/interpreter' },
    { url: 'https://ovp.dresel.systems/api/interpreter', trustEmpty: true, boxes: [{ s: 37.44, n: 71.3, w: -11, e: 24 }, { s: 36, n: 37.44, w: -11, e: -1.2 }, { s: 36, n: 37.44, w: 11.3, e: 24 },   // v154: south of 37.44° N (a square edge) only Spain and Sicily-Greece, not Algiers or Tunis (not on this server)
      { s: 36, n: 46, w: 24, e: 32 }, { s: 62, n: 67, w: -25, e: -11 },   // Europe without western Russia, plus Iceland
      // v129: more of Europe, clear of Russia, Syria, Iraq, Georgia and Armenia (a wrong guess only costs time: v122 asks the others when this server finds nothing)
      { s: 59.6, n: 62.5, w: 19.5, e: 27.5 }, { s: 62.5, n: 70.1, w: 20.5, e: 28 },   // Finland (Helsinki, Tampere, Turku, Oulu)
      { s: 55.7, n: 59.7, w: 24, e: 27.5 }, { s: 51.2, n: 55.7, w: 24, e: 30.5 },      // Estonia, Latvia, Lithuania, Belarus
      { s: 46, n: 51.6, w: 22, e: 33.5 },                                             // Ukraine (west of 33.5° E) and Moldova
      { s: 36, n: 42.1, w: 32, e: 36 }, { s: 37.5, n: 41.2, w: 36, e: 43.3 }, { s: 40.8, n: 42.1, w: 32, e: 41.4 },   // the rest of Turkey (Ankara, Adana, Trabzon)
      { s: 34.3, n: 35.8, w: 32, e: 34.7 }, { s: 35.5, n: 36.25, w: 14.0, e: 14.9 }, { s: 34.7, n: 36, w: 23.4, e: 27.4 },   // Cyprus, Malta (v145: with 25 km of sea all round, for Luqa airport's reach), Crete and Karpathos
      { s: 32.3, n: 33.2, w: -17.4, e: -16.2 }, { s: 36.8, n: 39.8, w: -31.4, e: -24.9 },   // Madeira, Azores (v147: the Canary Islands are on the Africa server, tested)
      { s: 76.3, n: 80.9, w: 10, e: 34 },   // Svalbard
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: 55.2, n: 56.2, w: 24, e: 27.5 }, { s: 36.9, n: 37.6, w: 36.7, e: 40.5 }, { s: 36.2, n: 37.6, w: 35.9, e: 36.4 }, { s: 37.2, n: 37.6, w: 40.4, e: 41.7 }, { s: 37.4, n: 39.7, w: 41.6, e: 44.1 },   // Panevėžys, south-eastern Turkey
      { s: 68.4, n: 71.4, w: 23.9, e: 31.3 }, { s: 69.9, n: 71.4, w: 14, e: 24.1 }, { s: 66, n: 70, w: 27.9, e: 42 }, { s: 41.6, n: 55.9, w: 23.7, e: 24.3 }, { s: 44.3, n: 44.7, w: 33.3, e: 35.2 }, { s: 43.35, n: 43.6, w: 39.5, e: 40 },   // northern Norway, Murmansk
      // v194: the sea side of airports: squares within reach of Paphos, Porto Santo, Santa Maria, Flores, Karpathos and Lampedusa were just outside every box, so only the slow worldwide servers were asked and they never loaded
      { s: 32.8, n: 33.4, w: -16.8, e: -16 }, { s: 36.6, n: 37.4, w: -25.6, e: -24.7 }, { s: 39, n: 39.9, w: -31.7, e: -31.3 }, { s: 35, n: 36.1, w: 26.8, e: 27.7 }, { s: 35.2, n: 36, w: 12.1, e: 13.1 },
      { s: 44.5, n: 70, w: 27.5, e: 44.9 }, { s: 43.4, n: 44.5, w: 38.5, e: 40 }] },   // v147: European Russia west of 45° E (Moscow, St Petersburg, Volgograd, Rostov), tested on the server: it has data up to 45° E; and Sochi, short of Abkhazia
    // v62: the same operator runs one server per continent (Geofabrik extracts). The rectangles are deliberately cautious and stay clear of the borders between extracts.
    { url: 'https://ovp.dresel.systems/api-as/interpreter', trustEmpty: true, boxes: [
      { s: 29.6, n: 33.3, w: 34.2, e: 36.5 },   // Israel and the nearby Levant
      { s: 12, n: 30, w: 44, e: 60 },           // Arabian peninsula and the Gulf
      { s: 8, n: 30, w: 68, e: 92 },            // India and neighbours
      { s: 20, n: 43.6, w: 100, e: 146 },       // eastern Asia (v151: up to 43.6° N, where the box below starts: Beijing's north and its airport, Shenyang, Sapporo were outside)
      { s: -8, n: 20, w: 96, e: 125 },          // south-east Asia
      { s: 42.3, n: 43.6, w: 131, e: 140 },     // v147: Vladivostok (China and North Korea next to it are on this server too)
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: 27.6, n: 33.4, w: 34.9, e: 44.2 }, { s: 23.5, n: 27.8, w: 35.6, e: 44.2 }, { s: 20.5, n: 23.7, w: 38, e: 44.2 }, { s: 17.9, n: 20.7, w: 39.3, e: 44.2 },   // Jordan and western Saudi Arabia (Jeddah, Mecca, Medina)
      { s: 13.6, n: 18.1, w: 42.2, e: 44.2 }, { s: 12.6, n: 13.8, w: 43.2, e: 44.2 },   // western Yemen
      { s: 33.1, n: 35.8, w: 35.1, e: 42.7 }, { s: 35.6, n: 36.6, w: 36.9, e: 42.7 }, { s: 35.6, n: 36.2, w: 36.6, e: 37.1 },   // Lebanon and Syria
      { s: 5.8, n: 8.2, w: 79.4, e: 82.1 }, { s: -1, n: 8.2, w: 72.5, e: 74 }, { s: 6, n: 20.1, w: 91.9, e: 96.2 }, { s: 1, n: 6.4, w: 94.8, e: 96.2 },   // Sri Lanka, the Maldives, Andaman Islands and western Myanmar, Aceh
      { s: 4.4, n: 20, w: 124.8, e: 127.3 }, { s: -9.2, n: 4.6, w: 124.8, e: 140.95 }, { s: -11.1, n: -7.8, w: 105, e: 127.4 },   // the eastern Philippines, eastern Indonesia, Bali to Timor
      { s: 41.5, n: 42.6, w: 41.5, e: 43.8 }, { s: 40.6, n: 41.55, w: 43.72, e: 44.15 }, { s: 36.8, n: 39.3, w: 44.85, e: 45.2 }, { s: 42.3, n: 43.7, w: 43.2, e: 48.8 }, { s: 41.1, n: 42.5, w: 46.2, e: 51.2 },   // western Georgia, Gyumri, Khoy, the Russian Caucasus and northern Azerbaijan
      // v184: the gap between these boxes (every place named was found on the server); they overlap a little, so a square on a seam fits in one
      { s: 36.8, n: 44, w: 51, e: 100.3 },      // Central Asia and western China (Almaty, Bishkek, Tashkent, Dushanbe, Ashgabat, Aktau, Kashgar, Urumqi)
      { s: 29.7, n: 37.2, w: 60, e: 100.3 },    // Afghanistan, Pakistan's north, Kashmir, Tibet (Kabul, Lahore, Islamabad, Lhasa)
      { s: 22, n: 30, w: 59.7, e: 68.3 },       // Karachi
      { s: 19.8, n: 30, w: 91.7, e: 100.3 },    // Assam, northern Myanmar, Yunnan
      { s: 29.7, n: 41.2, w: 45, e: 60.3 },     // Iran and Azerbaijan (Tehran, Mashhad, Tabriz, Baku); east of Turkey
      { s: 29.7, n: 36.9, w: 42.5, e: 45.3 },   // Iraq (Baghdad); south of Turkey
      { s: 40.05, n: 41.4, w: 44, e: 45.3 }, { s: 41.2, n: 42.4, w: 43.7, e: 46.4 },   // Yerevan, Tbilisi
      { s: 43.6, n: 82, w: 40, e: 180 }         // v147: Russia east of 40° E (Kazan, Samara, Yekaterinburg, Novosibirsk), Kazakhstan, Mongolia; north of Georgia and Azerbaijan
    ] },
    { url: 'https://ovp.dresel.systems/api-na/interpreter', trustEmpty: true, boxes: [{ s: 19, n: 50, w: -125, e: -88 }, { s: 30.5, n: 50, w: -88.5, e: -66 }, { s: 24.3, n: 30.6, w: -83, e: -79.6 }, { s: 29, n: 30.6, w: -88, e: -83 }, { s: 18.6, n: 22.5, w: -160.6, e: -154.6 }, { s: 15.7, n: 19.1, w: -105.6, e: -92.4 }, { s: 18.55, n: 21.7, w: -92.4, e: -86.7 },
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: 43, n: 52, w: -66.2, e: -52 }, { s: 49.8, n: 83, w: -141, e: -52 }, { s: 51, n: 71.5, w: -170, e: -140 }, { s: 59, n: 83.6, w: -60, e: -26 },   // Atlantic Canada, the rest of Canada (Calgary, Edmonton), Alaska, Greenland
      { s: 32, n: 32.8, w: -65.2, e: -64.2 }, { s: 20, n: 21.7, w: -87.7, e: -86.3 }, { s: 14.4, n: 15.8, w: -94, e: -92.2 }, { s: 15.6, n: 16.2, w: -94, e: -91.9 }, { s: 16.1, n: 18.7, w: -94, e: -91.4 }, { s: 48.2, n: 49.9, w: -129, e: -124.8 }, { s: 18.47, n: 18.7, w: -89.2, e: -87.6 }] },   // v150: Florida out to 79.6° W (Miami Beach and its sea; the Bahamas are on another server) and down to Key West, plus the Panhandle; v122: also Hawaii; v126: southern Mexico (Córdoba, Oaxaca, Acapulco) and the Yucatán, clear of Guatemala and Belize   // v81: also the Midwest, the east coast and Florida (keeping clear of the Bahamas and Cuba)   // Mexico and the USA
    // v79: Africa, South America and Oceania. Again cautious rectangles that stay clear of other continents (Spain, Sinai, Yemen, Panama, New Guinea).
    { url: 'https://ovp.dresel.systems/api-af/interpreter', trustEmpty: true, boxes: [
      { s: 20, n: 27.5, w: -17.5, e: 11 }, { s: 27.5, n: 35.6, w: -13.3, e: 11 },   // Morocco, Algeria, Tunisia (v154: not as far west as Madeira)
      { s: 35.6, n: 37.44, w: -1.2, e: 11.3 },   // v154: the Algerian and Tunisian coast (Algiers, Annaba, Tunis, Bizerte), which the Europe box used to take
      { s: 27.5, n: 29.5, w: -18.3, e: -13.3 },  // v147: the Canary Islands (this server has them, the Europe one does not)
      { s: 21.5, n: 31.7, w: 24.7, e: 33.5 },   // Egypt west of Sinai
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: 19.9, n: 34.2, w: 10.9, e: 24.9 }, { s: 34, n: 35.8, w: 10.9, e: 11.4 },   // Libya, the Tunisian coast
      { s: 19.9, n: 21.7, w: 24.7, e: 33.5 }, { s: 27.6, n: 31.7, w: 33.3, e: 34.15 }, { s: 19.9, n: 27.8, w: 33.3, e: 35.4 }, { s: 19.9, n: 23.6, w: 35.2, e: 37.5 },   // northern Sudan, Sinai, the Egyptian Red Sea coast
      { s: 10.8, n: 15, w: 37.4, e: 42.4 }, { s: 14.8, n: 18.1, w: 37.4, e: 40.8 }, { s: 17.9, n: 20, w: 37.4, e: 38.8 }, { s: 10.8, n: 12.55, w: 42.2, e: 43.4 }, { s: 10.8, n: 12.1, w: 43.2, e: 52 },   // eastern Ethiopia, Eritrea, Djibouti, northern Somalia
      { s: 35.5, n: 35.95, w: -6.3, e: -4.9 }, { s: 14.6, n: 17.4, w: -25.6, e: -22.5 }, { s: -26, n: 0, w: 51.8, e: 64 },   // Tangier, Cape Verde, Mauritius, Réunion and the Seychelles
      { s: 10.9, n: 20, w: -18, e: 37.5 },        // the Sahel and West Africa
      { s: -35, n: 11, w: -18, e: 52 }          // the rest of Africa south of the Horn
    ] },
    // v156: Central America and the Caribbean (tested on the server: Nassau, Havana, Kingston, Santo Domingo, Port-au-Prince, San Juan, Belize,
    // Guatemala City, San José, Panama City; Cancún is on the North America one). Kept clear of Mexico, Florida and Colombia. Its "nothing here"
    // is not taken at once (no trustEmpty): the boxes take in some sea and small islands that may belong to other servers.
    { url: 'https://ovp.dresel.systems/api-ca/interpreter', boxes: [
      { s: 20.9, n: 27.3, w: -79.4, e: -72.6, sea: true },   // v162: sea = true: every island in the box was found on this server, so "nothing here" is sea and is taken at once. The Bahamas (Nassau, Freeport, Bimini) and eastern Cuba
      { s: 19.8, n: 23.3, w: -85, e: -72.6, sea: true },     // Cuba (Havana)
      { s: 17.5, n: 20.2, w: -78.5, e: -65.2, sea: true },   // Jamaica, Haiti, the Dominican Republic, Puerto Rico
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: 12.5, n: 18.8, w: -65.4, e: -59.2, sea: true }, { s: 13.9, n: 15.2, w: -92.1, e: -91.4 },   // the Lesser Antilles, western Guatemala
      { s: 7, n: 13.9, w: -92.3, e: -77.4 },      // El Salvador, Honduras, Nicaragua, Costa Rica, Panama, the Guatemalan coast
      { s: 13.9, n: 15.9, w: -91.5, e: -83 }, { s: 15.9, n: 17.8, w: -91.4, e: -83 }, { s: 17.8, n: 18.1, w: -89.15, e: -87.4 }   // Guatemala, Belize
    ] },
    { url: 'https://ovp.dresel.systems/api-sa/interpreter', trustEmpty: true, boxes: [{ s: 12, n: 12.9, w: -70.5, e: -69.5 }, { s: -27.7, n: -26.6, w: -109.9, e: -108.8 }, { s: -56, n: 7, w: -82, e: -34 }, { s: 7, n: 12.5, w: -76.5, e: -59 }, { s: -2, n: 1.2, w: -92.3, e: -89 }, { s: 6.5, n: 8.7, w: -77.2, e: -59 }] },
    { url: 'https://ovp.dresel.systems/api-oc/interpreter', trustEmpty: true, boxes: [{ s: -44, n: -11, w: 112, e: 154 }, { s: -48, n: -34, w: 166, e: 179 },
      // v185: holes between the boxes, found by checking every town of 15,000+ in data/cities.json; each was tested on its server
      { s: -12, n: 0, w: 141.05, e: 156.2 }, { s: -34.2, n: 5, w: 153.8, e: 180 }, { s: -30, n: 5, w: -180, e: -129 }, { s: 0, n: 21, w: 129.6, e: 172.5 }, { s: -45, n: -43, w: -177.6, e: -175 }] }   // Papua New Guinea, the Pacific islands (Fiji, Samoa, Tahiti, New Caledonia, Guam, Palau)
  ];
  function inBox(b, r) { var E = 1e-6; return b.s >= r.s - E && b.n <= r.n + E && b.w >= r.w - E && b.e <= r.e + E; }   // v145: a square ending at 14.7 works out as 14.700000000000001, which used to count as outside a box ending at 14.7
  function trustsEmpty(srv, b) { return !!srv.trustEmpty || !!(b && srv.boxes && srv.boxes.some(function (r) { return r.sea && inBox(b, r); })); }
  function serversFor(b) {
    if (!b) return OVERPASS.filter(function (x) { return !x.boxes; });
    return OVERPASS.filter(function (x) { return !x.boxes || x.boxes.some(function (r) { return inBox(b, r); }); });
  }
  var lastLoadError = '';
  var coolUntil = 0, coolStep = 0;   // when every server fails to answer, pause for a while instead of hammering them (45 s, then 90 s, up to 3 min)
  function waitCool() {
    return new Promise(function (res) { (function tick() { if (skipping || Date.now() >= coolUntil) res(); else setTimeout(tick, 500); })(); });
  }
  function noteServerResult(ok, why) {
    if (ok) { coolStep = 0; return; }
    if (/failed to fetch|networkerror|no connection|server busy|load failed/i.test(why || '')) {
      coolStep = Math.min(4, coolStep + 1);
      var wait = Math.min(180, 45 * coolStep) * 1000;
      coolUntil = Math.max(coolUntil, Date.now() + wait);
      lastLoadError = 'the map servers are not answering (' + (why || 'no connection') + '), pausing ' + Math.round(wait / 1000) + ' s';
    }
  }
  var nextServer = 0, srvActive = {};   // v154: requests running on each server   // each request starts on the next server, so several at once spread out
  var skipHooks = [], skipping = false, skippedKeys = {};   // "Skip this area" cancels the running load and puts the area on a skip list
  function skipLoading() { skipping = true; skipHooks.slice().forEach(function (h) { h(); }); setTimeout(function () { skipping = false; }, 150); }

  /* Asks the servers, not all at once: the next one joins in if the first is slow (hedged request).
   * The first good answer wins and the others are cancelled. An answer that says the query timed out is treated as a failure. */
  var areaW = null, areaBad = false, areaWait = {}, areaId = 0;
  /* v181: gives an answer of a map server to areaworker.js; resolves to { bad } or { remark, elements }, the elements being one packed list of points */
  function readAway(buf, conv) {
    return new Promise(function (resolve) {
      function here() {   // no worker: read it on the page, as before
        var txt = new TextDecoder().decode(buf);
        try { resolve(JSON.parse(txt)); } catch (e) { resolve({ bad: txt.slice(0, 4000) }); }
      }
      if (!areaW && !areaBad) {
        try {
          areaW = new Worker('js/areaworker.js');
          areaW.onmessage = function (e) { var w = areaWait[e.data.id]; delete areaWait[e.data.id]; if (w) w(e.data); };
          areaW.onerror = function () { areaBad = true; areaW = null; var all = areaWait; areaWait = {}; Object.keys(all).forEach(function (k) { all[k]({ fail: true }); }); };
        } catch (e) { areaBad = true; }
      }
      if (!areaW) { here(); return; }
      var id = ++areaId;
      areaWait[id] = function (d) {
        if (d.fail) here();
        else if (d.bad !== undefined) resolve({ bad: d.bad });
        else resolve({ remark: d.remark, elements: d.n < 0 ? undefined : d.n ? [{ packed: d.pts }] : [] });
      };
      areaW.postMessage({ id: id, buf: buf, cx: conv.cx, cy: conv.cy, size: 256 * Math.pow(2, Z), mpp: conv.mpp });
    });
  }
  function fetchOverpass(query, timeoutMs, note, area, conv) {   // conv: only the homes and jobs are wanted, as points (readAway)
    timeoutMs = timeoutMs || 60000;
    var SRV = serversFor(area);
    note = note || function () {};
    var hook = null, startAt = nextServer++;
    if (timeoutMs <= 30000) SRV.forEach(function (x, i) { if (x.boxes) startAt = i; });   // v169: small lookups ask the region's own server first, not after up to three slow worldwide ones (7 s each)
    function drop() { var i = skipHooks.indexOf(hook); if (i >= 0) skipHooks.splice(i, 1); }
    var prom = new Promise(function (resolve, reject) {
      var ctls = [], timers = [], finished = false, failed = 0, started = 0, reason = '', emptyHold = null;
      var landData = /landuse/.test(query);   // v122: a homes-and-jobs query (not landmarks, stops or ferries)
      hook = function () { if (finished) return; finished = true; stopAll(); reject(new Error('skipped')); };
      skipHooks.push(hook);
      if (skipping) { hook(); return; }
      function stopAll(except) {
        timers.forEach(clearTimeout);
        ctls.forEach(function (c) { if (c !== except) { try { c.abort(); } catch (e) { /* ignore */ } } });
      }
      function fail(why) {
        failed++; reason = why || reason;
        if (finished) return;
        if (started < SRV.length) launch();                  // a server answered badly: try the next at once
        else if (failed >= started) { finished = true; stopAll(); if (emptyHold) resolve(emptyHold); else reject(new Error(reason || 'failed')); }   // v122: nobody else answered: the regional server's empty answer stands
      }
      function launch(again, tries) {   // again = place in SRV of a regional server that was busy and is asked once more
        // v154: no more than 3 requests at a time to one regional server (it allows 4 per user, and refused the rest as busy): wait for a turn
        var ix = again != null ? again : (startAt + started) % SRV.length, nx = SRV[ix];
        if (finished) return;   // v169: a small lookup (a real stop you asked for) may use the 4th place, so it does not wait behind the map areas
        if (nx.boxes && (srvActive[nx.url] || 0) >= (timeoutMs <= 30000 ? 4 : 3)) { timers.push(setTimeout(function () { launch(again, tries); }, 800)); return; }
        if (again == null) started++;
        var ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        if (ctl) ctls.push(ctl);
        var t = setTimeout(function () { if (ctl) try { ctl.abort(); } catch (e) { /* ignore */ } }, timeoutMs);
        timers.push(t);
        var srv = nx, surl = srv.url, slotDone = false;
        srvActive[surl] = (srvActive[surl] || 0) + 1;
        function freeSlot() { if (!slotDone) { slotDone = true; srvActive[surl]--; } }
        var host = surl.replace(/^https:\/\//, '').replace(/\/interpreter$/, '').replace(/\/api$/, '');   // v80: keep the path so the continent servers can be told apart
        note('ask', host);
        var fp = fetch(surl, {
          method: 'POST', body: 'data=' + encodeURIComponent(query),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl ? ctl.signal : undefined
        }).then(function (r) {
          if (!r.ok) throw new Error(r.status === 429 ? 'server busy' : r.status === 504 || r.status === 408 ? 'too heavy for the server (gateway time-out ' + r.status + ')' : 'server error ' + r.status);
          // v78: some servers answer with an XML or HTML page instead of JSON (busy, rate limit, time-out). Read it and say what it means.
          function badPage(t) {
            if (/rate_limited|too many requests|slot|dispatcher|please check \/api\/status/i.test(t)) throw new Error('server busy');
            if (/timed out|timeout|out of memory|runtime error/i.test(t)) throw new Error('too heavy for the server');
            throw new Error('server sent an error page instead of map data');
          }
          if (conv) return r.arrayBuffer().then(function (buf) { return finished ? null : readAway(buf, conv); }).then(function (j) { if (j && j.bad !== undefined) badPage(j.bad); return j; });
          return r.text().then(function (txt) { try { return JSON.parse(txt); } catch (e) { return badPage(txt.slice(0, 4000)); } });
        }).then(function (json) {
          if (json && json.remark && /error|timed out|out of memory/i.test(json.remark)) throw new Error('too heavy for the server');
          if (finished) return;
          // v122: a regional server that finds nothing may simply not have that area: keep its answer and ask the others first
          if (landData && srv.boxes && json && json.elements && !json.elements.length && SRV.length > 1 && !trustsEmpty(srv, area)) { emptyHold = json; throw new Error('no data from the regional server, asking the others'); }   // v154: the tested servers' "nothing here" (sea) is taken at once
          finished = true; stopAll(ctl); resolve(json);
        }).catch(function (e) {
          clearTimeout(t);
          var why0 = e && e.name === 'AbortError' ? 'timed out' : (e && e.message) || 'no connection';
          if (!finished) note('fail', host + ': ' + why0);
          // v162: a regional server is often busy for only a few seconds: ask it again (up to 4 times, 10 s apart: what its busy answer asks for) instead of giving up on the area. It is the only one that surely has it
          if (!finished && srv.boxes && why0 === 'server busy' && (tries || 0) < 4) {
            timers.push(setTimeout(function () { launch(ix, (tries || 0) + 1); }, 10500));
            if (started < SRV.length) launch();
            return;
          }
          fail(why0);
        });
        fp.then(freeSlot, freeSlot);
        if (started < SRV.length) timers.push(setTimeout(function () { if (!finished && started < SRV.length) launch(); }, 7000));
      }
      launch();
    });
    prom.then(drop, drop);
    return prom;
  }

  /* One chunk of the world. If the whole square is too heavy (a dense city), it is cut into four smaller squares, and again if needed.
   * Pieces that worked are remembered, so a retry only repeats the pieces that failed. */
  var REQ_SERVER_S = 100, REQ_CLIENT_MS = 125000;   // v54: busy servers answer slowly, so each request gets 100 s on the server and 125 s before the game gives up (was 40-55 s and 45-60 s)
  var pieceCache = new Map(), denseBoxes = {};
  function boxId(b) { return [b.s, b.w, b.n, b.e].map(function (v) { return v.toFixed(5); }).join(','); }
  function splitBox(b) {
    var mlat = (b.s + b.n) / 2, mlng = (b.w + b.e) / 2;
    return [{ s: b.s, n: mlat, w: b.w, e: mlng }, { s: b.s, n: mlat, w: mlng, e: b.e }, { s: mlat, n: b.n, w: b.w, e: mlng }, { s: mlat, n: b.n, w: mlng, e: b.e }];
  }
  function fetchBox(b, depth, startSplit, tr) {
    tr = tr || {};
    var id = boxId(b) + (tr.conv ? '|' + tr.conv.cx + ',' + tr.conv.cy : '');   // v181: points belong to this game's centre
    if (skipping) return Promise.reject(new Error('skipped'));
    if (pieceCache.has(id)) { if (tr.kept) tr.kept.push(id); return Promise.resolve(pieceCache.get(id)); }
    startSplit = startSplit || !!denseBoxes[id];
    function pieces() {
      var out = [], chain = Promise.resolve();
      splitBox(b).forEach(function (q, qi) {
        chain = chain.then(function () {
          if (depth === 0 && tr.doneParts && tr.doneParts[qi]) { out.push([]); tr.done = qi + 1; return null; }   // this quarter was saved by an earlier try
          if (tr.stack) { tr.stack.length = depth; tr.stack[depth] = qi + 1; }
          if (depth === 0 && tr.conv) tr.conv = { cx: tr.conv.cx, cy: tr.conv.cy, mpp: mppAt((q.s + q.n) / 2) };
          return fetchBox(q, depth + 1, false, tr).then(function (els) {
            if (depth === 0 && tr.onPiece) { tr.onPiece(qi, els, q); out.push([]); (tr.kept || []).forEach(function (kid) { pieceCache.delete(kid); }); tr.kept = []; } else out.push(els);   // v197: a quarter that is in the game is not needed in memory any more   // v56: a finished quarter is saved at once
            if (tr.stack && depth === 0) tr.done = qi + 1;
          });
        });
      });
      return chain.then(function () { return [].concat.apply([], out); });
    }
    // every chunk is requested as four smaller squares (about 3.6 km), and a square that still fails is cut into four again, down to about 1 km (three levels)
    var run = (depth === 0 || startSplit) && depth < 3 ? pieces() :
      waitCool().then(function () { tr.reqAt = Date.now(); tr.host = ''; return fetchOverpass(TGOsm.buildQuery(b, REQ_SERVER_S), REQ_CLIENT_MS, function (kind, txt) { if (kind === 'ask') { tr.host = txt; tr.tries = (tr.tries || 0) + 1; } else { tr.err = txt; tr.errAt = Date.now(); var ci = txt.indexOf(': '); if (ci > 0) { (tr.srv || (tr.srv = {}))[txt.slice(0, ci)] = txt.slice(ci + 2); } } }, b, tr.conv); }).then(function (json) { noteServerResult(true); return json.elements || []; })
        .catch(function (e) {
          if (e && e.message === 'skipped') throw e;
          var why = e && e.message || '';
          if (/failed to fetch|networkerror|no connection|server busy|load failed|error page/i.test(why)) { noteServerResult(false, why); tr.err = why; tr.errAt = Date.now(); throw e; }   // a network problem is not a sign the square is too heavy: do not cut it up
          lastLoadError = why; denseBoxes[id] = true; tr.err = why + ' (cutting the square into 4 smaller ones)'; tr.errAt = Date.now(); if (depth >= 3) throw e; return pieces();
        });
    return run.then(function (els) { if (depth) { pieceCache.set(id, els); if (tr.kept) tr.kept.push(id); } return els; });
  }
  var jobs = {}, lastJob = {};   // live progress of the area being loaded: pieces done, what is being asked, last error (shown in the Map data card)
  function fetchChunkElements(key, hooks) {
    var old = lastJob[key] || {};
    var tr = jobs[key] = { t0: Date.now(), stack: [], done: 0, tries: 0, host: '', err: old.err || '', errAt: old.errAt || 0, reqAt: 0, srv: old.srv };   // v80: keep what each server said last time
    if (hooks) { tr.doneParts = hooks.doneParts; tr.onPiece = hooks.onPiece; tr.kept = []; if (centerPx) tr.conv = { cx: centerPx.x, cy: centerPx.y, mpp: 0 }; }
    return fetchBox(TGOsm.chunkBox(key), 0, false, tr).then(function (r) { delete jobs[key]; delete lastJob[key]; return r; }, function (e) { lastJob[key] = { err: tr.err, errAt: tr.errAt, srv: tr.srv }; delete jobs[key]; throw e; });
  }
  function jobText(k) {
    var tr = jobs[k]; if (!tr) return 'starting…';
    var now = Date.now(), sec = function (t) { return Math.round((now - t) / 1000); };
    var out = 'Square ' + Math.min(4, tr.done + 1) + ' of 4' + (tr.stack.length > 1 ? ' (cut smaller: part ' + tr.stack.slice(1).join(' › ') + ' of 4)' : '') + ' · ' + sec(tr.t0) + ' s so far';
    if (coolUntil > now) out += '<br>Servers did not answer, waiting ' + Math.ceil((coolUntil - now) / 1000) + ' s before trying again';
    else if (tr.reqAt) out += '<br>Asking ' + esc(tr.host || '…') + ' for ' + sec(tr.reqAt) + ' s (attempt ' + (tr.tries || 1) + ')';
    if (!tr.err && lastLoadError) out += '<br>Last problem: ' + esc(lastLoadError);
    if (tr.err) out += '<br>Last problem ' + sec(tr.errAt) + ' s ago: ' + esc(tr.err);
    if (tr.srv) out += '<br><span class="small">Each server: ' + Object.keys(tr.srv).map(function (h) { return esc(h) + ' – ' + esc(tr.srv[h]); }).join('; ') + '</span>';
    return out;
  }
  setInterval(function () {
    var el = $('jobLive'); if (!el || !nBusy()) return;
    el.innerHTML = Object.keys(inFlight).map(function (k) { return '<b>' + esc(nearestStationName(k)) + '</b><br>' + jobText(k); }).join('<br><br>');
  }, 1000);
  function fetchKeysElements(keys) {
    var seen = new Set(), all = [], chain = Promise.resolve();
    keys.forEach(function (k, i) {
      chain = chain.then(function () { setLoadTag(keys.length > 1 ? 'Loading homes and jobs ' + (i + 1) + '/' + keys.length + '…' : 'Loading homes and jobs…'); return fetchChunkElements(k); })
        .then(function (els) { els.forEach(function (e) { var id = e.type + e.id; if (!seen.has(id)) { seen.add(id); all.push(e); } }); });
    });
    return chain.then(function () { return all; });
  }

  /* ---------- real homes and jobs, loaded one chunk at a time ---------- */
  var chunkBusy = false, chunkFailed = {}, chunkTimer = null, LOAD_ZOOM = 13;
  var bulk = { on: false, left: 0, first: null, speed: 2, core: false }, inFlight = {};
  function nBusy() { return Object.keys(inFlight).length; }
  try { var sp0 = +window.localStorage.getItem('transit-game-loadspeed'); if (sp0 >= 1 && sp0 <= 3) bulk.speed = sp0; } catch (e) { /* ignore */ }   // first = id of the stop whose area is loaded first

  /* Which map areas (chunks) the network needs: everything within reach of a stop on a working line. */
  function needInfo() {
    var sMap = S.stationMap(state), radius = {}, per = [], all = {}, isPlane = {};
    state.lines.forEach(function (Ln) {
      if (Ln.stations.length < 2) return;
      var r = MODES[Ln.mode].catchM;
      Ln.stations.forEach(function (id) { if (!radius[id] || radius[id] < r) radius[id] = r; if (Ln.mode === 'plane') isPlane[id] = true; });
    });
    Object.keys(radius).forEach(function (id) {
      var st = sMap.get(+id); if (!st) return;
      var ll = map.unproject(L.point(centerPx.x + st.x, centerPx.y + st.y), Z);
      var ks = TGOsm.chunksIn(TGOsm.bboxFor(ll.lat, ll.lng, radius[id]));
      var miss = ks.filter(function (k) { return !(state.chunks && state.chunks[k]); });
      ks.forEach(function (k) { all[k] = 1; });
      var ck = TGOsm.chunkAt(ll.lat, ll.lng);
      per.push({ id: st.id, name: st.name, total: ks.length, missing: miss.length, keys: miss, ll: ll, ck: ck, ckMissing: !(state.chunks && state.chunks[ck]), plane: !!isPlane[id] });
    });
    var keys = Object.keys(all), missing = keys.filter(function (k) { return !(state.chunks && state.chunks[k]); });
    per = per.filter(function (x) { return x.missing > 0; }).sort(function (a, b) { return b.missing - a.missing; });
    return { total: keys.length, missing: missing, per: per };
  }
  function nearestStationName(key) {
    var b = TGOsm.chunkBox(key), p = projFn((b.s + b.n) / 2, (b.w + b.e) / 2), best = null, bd = Infinity;
    state.stations.forEach(function (st) { var d = Math.hypot(st.x - p.x, st.y - p.y); if (d < bd) { bd = d; best = st; } });
    return best ? best.name : 'the map';
  }
  function mapDataHtml() {
    if (!state || state.source !== 'osm' || !window.TGOsm || !centerPx) return '';
    var ni = needInfo(), loaded = ni.total - ni.missing.length, now = Date.now();
    var failed = ni.missing.filter(function (k) { return chunkFailed[k] && now - chunkFailed[k] < 90000; }).length;
    var pct = ni.total ? Math.round(100 * loaded / ni.total) : 100;
    var h = '<div class="muted small"><b>Map data</b> (homes and jobs)</div><div class="card mapdata">' +
      '<span class="lrow"><b>Around your stops</b><span class="grow"></span><span class="muted">' + loaded + ' of ' + ni.total + ' areas · ' + pct + '%</span></span>' +
      '<span class="bar"><i style="width:' + pct + '%"></i></span>';
    if (nBusy()) {
      h += '<span class="muted small">Loading now</span><span class="muted small" id="jobLive">' + Object.keys(inFlight).map(function (k) { return '<b>' + esc(nearestStationName(k)) + '</b><br>' + jobText(k); }).join('<br><br>') + '</span>';
      h += '<button type="button" class="btn" data-act="skiparea">' + (nBusy() > 1 ? 'Skip these areas' : 'Skip this area') + '</button>';
    }
    else if (ni.missing.length && bulk.on) h += '<span class="muted">Waiting for the next area…</span>';
    else if (!ni.missing.length) h += '<span class="muted">Everything your stops can reach is loaded.</span>';
    else h += '<span class="muted">' + ni.missing.length + ' areas around your stops are not loaded yet. Tap the button below to load them.</span>';
    var nSkipped = ni.missing.filter(function (k) { return skippedKeys[k]; }).length;
    if (nSkipped) h += '<span class="muted small">' + nSkipped + ' area' + (nSkipped > 1 ? 's' : '') + ' skipped.</span><button type="button" class="btn" data-act="unskip">Try the skipped areas again</button>';
    if (failed) h += '<span class="neg small">' + failed + ' area' + (failed > 1 ? 's' : '') + (bulk.on ? ' failed and will be tried again soon.</span>' : ' failed.</span>');
    if (ni.per.length) {
      h += '<span class="muted small"><b>Missing data near</b></span>';
      h += '<span class="muted small">Tap a stop to load its area first.</span>';
      h += '<div class="picklist">';
      ni.per.forEach(function (x) {
        var first = bulk.first === x.id;
        h += '<button type="button" class="lrow small pick' + (first ? ' on' : '') + '" data-act="loadfirst" data-id="' + x.id + '"><span>' + esc(x.name) + (first ? ' · loading first' : '') + '</span><span class="grow"></span><span class="muted">' + (x.total - x.missing) + ' of ' + x.total + '</span></button>';
      });
      h += '</div>';
    }
    h += '<span class="muted small"><b>Loading speed</b> (how many areas at once)</span><span class="lrow speedrow">' +
      [[1, 'Careful'], [2, 'Normal'], [3, 'Fast']].map(function (o) { return '<button type="button" class="btn' + (bulk.speed === o[0] ? ' primary' : '') + '" data-act="speed" data-id="' + o[0] + '">' + o[1] + ' (' + o[0] + ')</button>'; }).join('') + '</span>';
    if (ni.per.some(function (x) { return x.ckMissing; })) h += '<button type="button" class="btn' + (bulk.core ? ' primary' : '') + '" data-act="corefirst">' + (bulk.core ? 'Loading the centre of each stop first…' : 'Load the centre of each stop first (airports first)') + '</button>';
    if (ni.missing.length) h += '<button type="button" class="btn big ' + (bulk.on ? '' : 'primary') + '" data-act="bulkload">' + (bulk.on ? 'Stop loading' : 'Load data around my stops') + '</button>';
    if (state.landmarks || state.lmDone) { var li = lmInfo(); h += '<span class="muted small">Landmarks: ' + li.done + ' of ' + li.total + ' areas checked, ' + num(li.found) + ' found' + (li.done < li.total ? ' (loads in the background when nothing else is loading)' : '') + '</span>'; }
    else h += '<span class="muted small">Landmarks load in the background once the homes and jobs above are in.</span>';
    return h + '</div>';
  }
  function worldParams() {
    return { wy0: centerPx.y, wsz: 256 * Math.pow(2, Z) };
  }
  function projFn(la, lo) {
    var p = map.project(L.latLng(la, lo), Z);
    return { x: p.x - centerPx.x, y: p.y - centerPx.y };
  }
  function chunkPxBounds(key) {
    var b = TGOsm.chunkBox(key), a = projFn(b.n, b.w), c = projFn(b.s, b.e);
    return { x0: a.x, y0: a.y, x1: c.x, y1: c.y, midLat: (b.s + b.n) / 2 };
  }
  function setLoadTag(txt) {
    var el = $('loadTag'); if (!el) return;
    el.textContent = txt || ''; el.className = txt ? 'loadtag' : 'loadtag hidden';
  }

  function ensureView() {
    if (!state || chunkBusy || state.source !== 'osm' || !state.wsz || !state.popScale || !window.TGOsm) return;
    if ($('start').className.indexOf('hidden') < 0) return;
    var c = map.getCenter(), now = Date.now(), keys = [], coreOrder = false;
    function fresh(k) { return !(state.chunks && state.chunks[k]) && !inFlight[k] && !skippedKeys[k] && !(chunkFailed[k] && now - chunkFailed[k] < 90000); }
    if (bulk.on) {   // v180: only when a load button in Menu was tapped; looking around the map loads nothing
      var ni = needInfo();
      bulk.left = ni.missing.length;
      if (bulk.core) {   // first the one area under each stop (airports first), so every stop has some demand before the wide areas load
        var seenC = {}, cores = ni.per.filter(function (x) { return x.ckMissing; }).sort(function (a, b) { return (b.plane ? 1 : 0) - (a.plane ? 1 : 0); })
          .filter(function (x) { if (seenC[x.ck]) return false; seenC[x.ck] = 1; return fresh(x.ck); });
        if (cores.length) { keys = cores.map(function (x) { return x.ck; }); c = cores[0].ll; coreOrder = true; }
        else if (!ni.per.some(function (x) { return x.ckMissing; })) { bulk.core = false; toast('The centre of every stop is loaded. Now the wider areas.', 3500); }
      }
      var pri = !keys.length && bulk.first ? ni.per.filter(function (x) { return x.id === bulk.first; })[0] : null;
      if (bulk.first && !pri) bulk.first = null;                       // that stop is fully loaded
      if (pri) { keys = pri.keys.filter(fresh); if (keys.length) c = pri.ll; }
      if (!keys.length) keys = ni.missing.filter(fresh);
      if (!keys.length && ni.missing.length && ni.missing.every(function (k) { return skippedKeys[k]; })) { bulk.on = false; toast('Queue finished. Some areas were skipped.', 3500); if (ui.sheet === 'save') renderSheet(); }
      if (!ni.missing.length) { bulk.on = false; toast('All the data around your stops is loaded', 3500); if (ui.sheet === 'save') renderSheet(); }
    }
    var room = bulk.speed - nBusy();
    if (!keys.length || room <= 0) return;
    if (!coreOrder) keys.sort(function (a, b) {
      function d(k) { var x = TGOsm.chunkBox(k); return Math.hypot((x.s + x.n) / 2 - c.lat, ((x.w + x.e) / 2 - c.lng) * Math.cos(c.lat * Math.PI / 180)); }
      return d(a) - d(b);
    });
    keys.slice(0, room).forEach(function (k) { loadChunks([k], state); });
  }

  function loadChunks(keys, st) {
    inFlight[keys[0]] = true; skipping = false;
    setLoadTag(bulk.on && bulk.left ? 'Loading map data, ' + bulk.left + ' areas left…' : 'Loading homes and jobs…');
    if (ui.sheet === 'save') renderSheet();
    // v56: each finished quarter of an area (about 3.6 km) is turned into homes and jobs and saved straight away; the area counts as loaded when all four are in.
    // If a later quarter fails, the earlier ones stay and a retry only asks for the missing ones.
    var k0 = keys[0], addedAny = 0;
    if (!st.parts) st.parts = {};
    var doneParts = {}; for (var qi0 = 0; qi0 < 4; qi0++) if (st.parts[k0 + '#' + qi0]) doneParts[qi0] = true;
    function finishStats() { if (addedAny && st === state) { addedAny = 0; areaStats(); scheduleSave(true); } }
    return fetchChunkElements(k0, {
      doneParts: doneParts,
      onPiece: function (qi, els, box) {
        if (st !== state) return;
        var a = projFn(box.n, box.w), c2 = projFn(box.s, box.e), bnd = { x0: Math.min(a.x, c2.x), y0: Math.min(a.y, c2.y), x1: Math.max(a.x, c2.x), y1: Math.max(a.y, c2.y) };
        var blocks = TGOsm.buildChunkBlocks(els, projFn, mppAt((box.s + box.n) / 2), bnd, { popScale: st.popScale, jobScale: st.jobScale });
        blocks.forEach(function (b) { st.blocks.push(b); });
        st.parts[k0 + '#' + qi] = 1; addedAny += blocks.length + 1;
        scheduleSave(true);
      }
    }).then(function () {
      if (st !== state) return;
      st.chunks[k0] = 1;
      for (var q1 = 0; q1 < 4; q1++) delete st.parts[k0 + '#' + q1];
      addedAny += 1; runPopFloor(false, k0); finishStats();
    }).catch(function (e) {
      if (e && e.message === 'skipped') { finishStats(); keys.forEach(function (k) { skippedKeys[k] = true; }); toast('Skipped this area. You can load it later from the Menu.', 3500); return; }
      finishStats();
      keys.forEach(function (k) { chunkFailed[k] = Date.now(); });
      toast('Could not load homes and jobs' + (lastLoadError ? ' (' + lastLoadError + ')' : '') + '. Will retry.', 4500);
      clearTimeout(chunkTimer); chunkTimer = setTimeout(ensureView, 95000);
    }).then(function () {
      delete inFlight[keys[0]]; if (!nBusy()) setLoadTag('');
      if (ui.sheet === 'save') renderSheet();
      setTimeout(ensureView, 1500);
    });
  }

  /* Games saved before the world map existed only have homes and jobs within 3.5 km of the start.
   * Give them true distances and load the wider area around the start, leaving their existing blocks alone. */
  function upgradeOldSave(st) {
    if (!st.wsz) { st.wy0 = centerPx.y; st.wsz = 256 * Math.pow(2, Z); st.cos0 = Math.cos(st.center.lat * Math.PI / 180); }
    if (!st.chunks) st.chunks = {};
    if (st.source !== 'osm' || st.popScale || !window.TGOsm) return;
    st.legacyR = TGOsm.CFG.startRadiusM / st.mpp;
    chunkBusy = true; setLoadTag('Loading homes and jobs…');
    var keys = TGOsm.chunksIn(TGOsm.bboxFor(st.center.lat, st.center.lng, TGOsm.CFG.startRadiusM));
    fetchKeysElements(keys).then(function (els) {
      if (st !== state) return;
      var cal = TGOsm.calibrate(els, projFn, st.mpp, TGOsm.CFG.startRadiusM);
      st.popScale = cal ? cal.popScale : TGOsm.CFG.defaultScale;
      st.jobScale = cal ? cal.jobScale : TGOsm.CFG.defaultScale;
      keys.forEach(function (k) {
        var bnd = chunkPxBounds(k);
        TGOsm.buildChunkBlocks(els, projFn, mppAt(bnd.midLat), bnd, { popScale: st.popScale, jobScale: st.jobScale }).forEach(function (b) {
          if (Math.hypot(b.x, b.y) >= st.legacyR) st.blocks.push(b);
        });
        st.chunks[k] = 1;
      });
      requestStats(); scheduleSave();
      toast('Loaded homes and jobs for the wider area.');
    }).catch(function () {
      toast('Could not load the wider area yet. Will retry next time you open the game.', 5000);
    }).then(function () { chunkBusy = false; setLoadTag(''); setTimeout(ensureView, 1500); });
  }

  function newGameAt(lat, lng) {
    var mpp = mppAt(lat), useReal = !$('realData') || $('realData').checked;
    centerPx = map.project(L.latLng(lat, lng), Z);
    var world = worldParams();
    function go(blocks, scales, keys) {
      var seed = (Date.now() & 0x7fffffff);
      var w = { wy0: world.wy0, wsz: world.wsz, popScale: scales ? scales.popScale : TGOsm.CFG.defaultScale, jobScale: scales ? scales.jobScale : TGOsm.CFG.defaultScale };
      var st = S.newState({ lat: lat, lng: lng }, mpp, seed, blocks, w);
      if (blocks && keys) keys.forEach(function (k) { st.chunks[k] = 1; });
      ui.dayProg = 0;
      chunkFailed = {};
      baseAt = 0; pendingAt = 0; dropQuick();   // v158
      beginGame(st, null);
      save();
      if (useReal && !blocks) toast('Real building data was not available, using a generated city.');
      else if (blocks) toast('Homes and jobs loaded from OpenStreetMap.');
      setTimeout(ensureView, 2500);
    }
    if (!useReal || !window.TGOsm) { go(null, null, null); return; }
    $('startMsg').textContent = 'Loading buildings and land use from OpenStreetMap…';
    $('startBtn').disabled = true;
    var keys = TGOsm.chunksIn(TGOsm.bboxFor(lat, lng, TGOsm.CFG.startRadiusM));
    fetchKeysElements(keys).then(function (els) {
      var cal = TGOsm.calibrate(els, projFn, mpp, TGOsm.CFG.startRadiusM);
      if (!cal) return [null, null];
      var blocks = [];
      keys.forEach(function (k) {
        var bnd = chunkPxBounds(k);
        TGOsm.buildChunkBlocks(els, projFn, mppAt(bnd.midLat), bnd, cal).forEach(function (b) { blocks.push(b); });
      });
      return [blocks.length >= 8 ? blocks : null, cal];
    }).catch(function () { return [null, null]; }).then(function (r) {
      $('startBtn').disabled = false;
      $('startMsg').textContent = '';
      go(r[0], r[1], r[0] ? keys : null);
    });
  }

  function refreshContinue() {
    loadSave().then(function (saved) {
      var btn = $('continueBtn');
      if (saved && saved.state && saved.state.v === 1 && !saved.state.over) {
        btn.className = 'btn big';
        btn.onclick = function () { ui.dayProg = saved.dayProg || 0; beginGame(saved.state, saved.view); };
      } else btn.className = 'btn big hidden';
    });
  }

  function startFromSearch() {
    var q = $('place').value.trim(), msg = $('startMsg');
    if (!q) { msg.textContent = 'Type a city or place first.'; return; }
    msg.textContent = 'Searching…';
    $('startBtn').disabled = true;
    fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&q=' + encodeURIComponent(q))
      .then(function (r) { if (!r.ok) throw new Error('bad status'); return r.json(); })
      .then(function (res) {
        $('startBtn').disabled = false;
        if (!res.length) { msg.textContent = 'Could not find that place. Try adding the country.'; return; }
        $('offlineBtn').className = 'btn big hidden';
        msg.textContent = '';
        newGameAt(parseFloat(res[0].lat), parseFloat(res[0].lon));
      })
      .catch(function () {
        $('startBtn').disabled = false;
        msg.textContent = 'Search failed. Check your internet connection, or start in Dublin without searching.';
        $('offlineBtn').className = 'btn big';
      });
  }

  function showOver() {
    $('overText').textContent = 'You ran out of money on day ' + state.day + '. Your network carried ' + num(state.lifetimePax) + ' passengers in total.';
    $('over').className = 'overlay';
  }

  /* ---------- main loop ---------- */
  var lastT = performance.now(), saveAcc = 0, drawDt = 0;
  function frame(now) {
    var dtRaw = now - lastT, dt = Math.min(0.1, dtRaw / 1000); lastT = now;
    if (state && !state.over && ui.speed > 0 && $('start').className.indexOf('hidden') >= 0) {
      ui.dayProg += dt * ui.speed / DAY_SEC;
      if (ui.dayProg >= 1) { if (calc.busy || calc.growing) ui.dayProg = 0.999; else { ui.dayProg = 0; dayEnd(); } }   // wait for the background calculation before the day closes
      $('dayBar').style.width = Math.round(ui.dayProg * 100) + '%';
      saveAcc += dt; if (saveAcc > 20) { saveAcc = 0; quickSave(); }   // v158: only the quick save; this made a full save every 20 s, so the 3 minutes of v128 never applied
    }
    drawDt += dt;
    if (paceFrame(now, dtRaw)) { draw(state && ui.speed > 0 && $('start').className.indexOf('hidden') >= 0 ? drawDt : 0); drawDt = 0; pace.last = now; }
    requestAnimationFrame(frame);
  }

  /* ---------- boot ---------- */
  /* Map tiles. With a free CARTO key we get the real dark map. Without one we use plain OpenStreetMap tiles
   * and darken them with a CSS filter, so the game still works. */
  var TILE_KEY = 'transit-game-tilekey', tileLayer = null, keyTimer = null;
  function getTileKey() { try { return (localStorage.getItem(TILE_KEY) || '').trim(); } catch (e) { return ''; } }
  /* v177: the bright OpenStreetMap tiles are darkened once, when each arrives. As a CSS filter on the whole map (five effects over the full screen) the
     graphics chip had to do it all again for every frame, which made phones without a CARTO key crawl. Browsers without canvas filters keep the CSS one. */
  var DIMS = ['invert(1) hue-rotate(180deg) brightness(0.62) contrast(0.95) saturate(0.45)', 'invert(1) hue-rotate(180deg) brightness(1.25) contrast(0.65) saturate(0.6)', 'invert(1) hue-rotate(180deg) brightness(1.55) contrast(0.55) saturate(0.7)'];   // dark (as before), bright, extra bright
  function dimNow() { return DIMS[ui.view.bright] || DIMS[1]; }
  var dimWorker = null, dimJobs = {}, dimN = 0;
  function canDim() {
    if (dimWorker) return true;
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof OffscreenCanvasRenderingContext2D === 'undefined' || !('filter' in OffscreenCanvasRenderingContext2D.prototype)) return false;
    try { dimWorker = new Worker('js/tileworker.js'); } catch (e) { return false; }
    dimWorker.onmessage = function (e) { var f = dimJobs[e.data.id]; delete dimJobs[e.data.id]; if (f) f(e.data.blob); };
    dimWorker.onerror = function () { var js = dimJobs; dimJobs = {}; dimWorker = { postMessage: function (m) { if (!m.drop) setTimeout(function () { var f = dimJobs[m.id]; delete dimJobs[m.id]; if (f) f(null); }, 0); } }; Object.keys(js).forEach(function (k) { js[k](null); }); };
    return true;
  }
  function dimLayer(url, opt) {
    var Dim = L.TileLayer.extend({
      createTile: function (coords, done) {
        var img = document.createElement('img'), id = ++dimN, from = this.getTileUrl(coords), made = null;
        img.alt = ''; img.setAttribute('role', 'presentation'); img.dimId = id;
        img.onload = function () { if (made) URL.revokeObjectURL(made); img.onload = null; done(null, img); };
        img.onerror = function (e) { if (made) URL.revokeObjectURL(made); done(e, img); };
        dimJobs[id] = function (blob) {
          if (blob) { made = URL.createObjectURL(blob); img.src = made; }
          else { img.style.filter = dimNow(); img.src = from; }   // the helper could not: this tile the old way
        };
        dimWorker.postMessage({ id: id, url: from, filter: dimNow() });
        return img;
      }
    }), layer = new Dim(url, opt);
    layer.on('tileunload', function (e) { var id = e.tile.dimId; if (dimJobs[id]) { delete dimJobs[id]; dimWorker.postMessage({ id: id, drop: true }); } });
    return layer;
  }
  /* v190: a map picture that did not arrive is asked for again, a little later each time, as long as it is still on the map. Before, one failure
     (a busy server, a short break in the connection) left a black square until the map was moved away and back. */
  var TILE_WAIT = [2, 6, 15, 40];
  function retryTile(layer, img, coords, dim, n) {
    if (n >= TILE_WAIT.length) return;
    setTimeout(function () {
      if (!img.isConnected || layer !== tileLayer) return;
      img.onload = function () { img.onload = img.onerror = null; if (img.isConnected) { tilesLoaded = true; L.DomUtil.addClass(img, 'leaflet-tile-loaded'); } };
      img.onerror = function () { img.onload = img.onerror = null; retryTile(layer, img, coords, dim, n + 1); };
      if (dim) img.style.filter = dimNow();
      img.src = L.Util.template(layer._url, { x: coords.x, y: coords.y, z: coords.z });
    }, TILE_WAIT[n] * 1000 * (0.8 + Math.random() * 0.4));   // not all at the same moment
  }
  function setTiles() {
    if (tileLayer) map.removeLayer(tileLayer);
    var key = getTileKey();
    document.body.classList.toggle('dimtiles', !key && !canDim()); document.body.style.setProperty('--dim', dimNow());
    tileLayer = key
      ? L.tileLayer('https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=' + encodeURIComponent(key), { maxZoom: 20, attribution: '© OpenStreetMap contributors © CARTO' })
      : (canDim() ? dimLayer : L.tileLayer)('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' });
    tileLayer.addTo(map);
    tileLayer.on('tileload', function () { tilesLoaded = true; });
    tileLayer.on('tileerror', function (e) { retryTile(this, e.tile, e.coords, !key && !!dimWorker, 0); tileErrors++; if (key && tileErrors === 6 && !tilesLoaded) toast('Map tiles are not loading. Check the map key.', 6000); });
  }

  function init() {
    loadView();
    map = L.map('map', {
      zoomControl: false, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 100,
      zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false,
      doubleClickZoom: false, boxZoom: false, minZoom: 3, maxZoom: 18, attributionControl: true
    }).setView([53.3498, -6.2603], 14);
    map.attributionControl.setPrefix(false); map.attributionControl.addAttribution('Places © GeoNames (CC BY 4.0)'); if (document.documentElement.classList.contains('noflags')) map.attributionControl.addAttribution('Flags © Twemoji (CC BY 4.0)');   // v140   // v99: town list for city requests
    L.control.scale({ metric: true, imperial: false, position: 'bottomleft', maxWidth: 110 }).addTo(map);
    setTiles();
    centerPx = map.project(map.getCenter(), Z);

    canvas = $('overlay'); ctx = canvas.getContext('2d');
    ['touchstart', 'touchmove', 'wheel', 'scroll', 'pointerdown'].forEach(function (t) {   // v175: painting the map at full sharpness and scrolling a panel over it got in each other's way
      $('sheet').addEventListener(t, function () { pace.panel = performance.now(); }, { passive: true, capture: true });
    });
    resizeCanvas();
    map.on('resize', resizeCanvas);
    window.addEventListener('resize', function () { map.invalidateSize(); resizeCanvas(); });
    map.on('click', function (e) { onTap(e.containerPoint); });
    map.on('mousemove', function (e) { ui.hover = e.containerPoint; });
    map.on('mouseout', function () { ui.hover = null; });

    $('sheet').addEventListener('click', onSheetClick);
    $('sheet').addEventListener('change', function (e) {
      if (e.target && e.target.id === 'lineColorInput') { setLineColor(e.target.value); return; }
      if (e.target && e.target.id === 'vehInput' && state && ui.selLine) {
        var vr = S.setVehicleCount(state, ui.selLine, e.target.value);
        if (!vr.ok) toast(vr.msg); else if (vr.msg) toast(vr.msg);
        e.target.blur(); afterChange(); renderSheet(); return;
      }
      if (e.target && e.target.id === 'posterCity' && state) { posterOpen(e.target.value); return; }
      var pl = e.target && e.target.getAttribute && e.target.getAttribute('data-poster');
      if (pl && state) { if (e.target.checked) PO.on[pl] = 1; else delete PO.on[pl]; PO.stale = true; if (PO.busy) posterStop(); var sc = $('sheet').scrollTop; renderSheet(); $('sheet').scrollTop = sc; return; }
      var k = e.target && e.target.getAttribute && e.target.getAttribute('data-lv');
      if (!k || !state) return;
      lv()[k] = e.target.value; saveLv(); renderSheet();
    });
    $('sheet').addEventListener('input', function (e) {
      if (!e.target || e.target.id !== 'lineSearch' || !state) return;
      lv().q = e.target.value;
      var box = $('lineList'); if (box) box.innerHTML = lineListHtml();
    });
    $('sheet').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && e.target.id === 'stationNameInput') { e.preventDefault(); onSheetClick({ target: document.querySelector('[data-act=ssave]') }); }
      if (e.key === 'Enter' && e.target.id === 'vehInput') { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Enter' && e.target.id === 'lineNameInput') { e.preventDefault(); onSheetClick({ target: document.querySelector('[data-act=saverename]') }); }
    });
    $('banner').addEventListener('click', onSheetClick);
    $('sheet').addEventListener('input', function (e) { if (e.target.id === 'cityQ') { ui.cityQ = e.target.value; var keep = e.target.selectionStart; e.target.blur(); renderSheet(); var ci2 = $('cityQ'); if (ci2) { ci2.focus(); try { ci2.setSelectionRange(keep, keep); } catch (e3) { /* ignore */ } } } });
    $('undoBtn').addEventListener('click', doUndo);
    $('redoBtn').addEventListener('click', doRedo);
    $('dock').addEventListener('click', function (e) {
      var b = e.target.closest('[data-dock]'); if (!b || !state) return;
      var a = b.getAttribute('data-dock');
      if (a === 'move') { ui.tool = 'move'; if (ui.editing) finishEditing(); ui.sheet = 'none'; ui.selLine = null; ui.selStation = null; renderSheet(); renderDock(); }
      else if (a === 'station') setTool('station');
      else if (a === 'lines') { if (ui.editing) finishEditing(); ui.tool = 'move'; ui.sheet = ui.sheet === 'lines' ? 'none' : 'lines'; ui.selStation = null; renderSheet(); renderDock(); }
      else if (a === 'demand') { ui.showDemand = !ui.showDemand; if (ui.showDemand) ui.legendHidden = false; saveView(); renderDock(); }
      else if (a === 'goals') { if (ui.editing) finishEditing(); ui.tool = 'move'; ui.sheet = ui.sheet === 'goals' ? 'none' : 'goals'; ui.selLine = null; ui.selStation = null; ui.renaming = false; if (ui.sheet === 'goals') ui.goalsSeen = true; renderSheet(); renderDock(); }
      else if (a === 'stats') { if (ui.editing) finishEditing(); ui.tool = 'move'; ui.sheet = ui.sheet === 'stats' ? 'none' : 'stats'; ui.selLine = null; ui.selStation = null; ui.renaming = false; renderSheet(); renderDock(); }
      else if (a === 'save') { if (ui.editing) finishEditing(); ui.tool = 'move'; ui.sheet = ui.sheet === 'save' ? 'none' : 'save'; ui.selLine = null; ui.selStation = null; renderSheet(); renderDock(); if (ui.sheet === 'save') loadSnapshotList().then(function () { if (ui.sheet === 'save') renderSheet(); }); }
    });
    document.querySelectorAll('[data-speed]').forEach(function (b) {
      b.addEventListener('click', function () { ui.speed = +b.getAttribute('data-speed'); updateHud(); });
    });
    window.addEventListener('keydown', function (e) {
      if (!state || e.target.tagName === 'INPUT') return;
      if (e.key === 'Escape') { if (ui.editing) finishEditing(); else { ui.tool = 'move'; ui.sheet = 'none'; ui.selLine = null; ui.selStation = null; renderSheet(); renderDock(); } }
      if (e.key === ' ') { e.preventDefault(); ui.speed = ui.speed === 0 ? 1 : 0; updateHud(); }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) { e.preventDefault(); doUndo(); }
      else if ((e.ctrlKey || e.metaKey) && (((e.key === 'z' || e.key === 'Z') && e.shiftKey) || e.key === 'y' || e.key === 'Y')) { e.preventDefault(); doRedo(); }   // v130
    });
    window.addEventListener('pagehide', function () { quickSave(); save(true); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) { quickSave(); save(true); } });

    $('tileKey').value = getTileKey();
    function applyKey() {
      var v = $('tileKey').value.trim();
      try { localStorage.setItem(TILE_KEY, v); } catch (e) { /* ignore */ }
      tileErrors = 0; tilesLoaded = false;
      setTiles();
      $('startMsg').textContent = v ? 'Map key saved. The dark map shows once you start a game.' : 'Map key removed.';
    }
    $('tileKey').addEventListener('change', applyKey);
    $('tileKey').addEventListener('input', function () { clearTimeout(keyTimer); keyTimer = setTimeout(applyKey, 700); });
    $('legendClose').addEventListener('click', function () { ui.legendHidden = true; updateLegend(); });
    $('searchBtn').addEventListener('click', function () { if (ui.sheet === 'search') closeSearch(); else openSearch(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target && e.target.id === 'searchInput') { e.preventDefault(); runSearch(e.target.value); } });
    $('startBtn').addEventListener('click', startFromSearch);
    $('importBtn').addEventListener('click', function () { $('importFile').click(); });
    $('importFile').addEventListener('change', function () { importSave(this.files[0]); this.value = ''; });
    $('offlineBtn').addEventListener('click', function () { newGameAt(53.3498, -6.2603); });
    $('place').addEventListener('keydown', function (e) { if (e.key === 'Enter') startFromSearch(); });
    $('againBtn').addEventListener('click', function () { $('over').className = 'overlay hidden'; $('start').className = 'overlay'; state = null; });
    Store.persist();
    refreshContinue();
    renderDock();
    requestAnimationFrame(frame);
    try {
      if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) navigator.serviceWorker.register('sw.js').catch(function () {});
    } catch (e) { /* not available here */ }
  }

  window.addEventListener('load', init);
  /* test helper: draws every vehicle shape big on a given canvas */
  function shapeSheet(c) {
    var old = ctx, modes = ['bus', 'coach', 'tram', 'lightrail', 'metro', 'rail', 'intercity', 'hsr', 'ferry', 'plane'];
    ctx = c.getContext('2d'); ctx.fillStyle = '#222'; ctx.fillRect(0, 0, c.width, c.height);
    modes.forEach(function (m, i) {
      ctx.save(); ctx.translate(c.width / 2, 40 + i * 70); ctx.scale(2.5, 2.5);
      drawVehicleShape(m, 9 * (MODES[m].vlen || 2.8), 9 * 1.3, '#1E88E5', 0.7);
      ctx.restore();
      ctx.fillStyle = '#ccc'; ctx.font = '14px sans-serif'; ctx.fillText(m, 10, 45 + i * 70);
    });
    ctx = old;
  }
  window.TG = { shapeSheet: shapeSheet, get state() { return state; }, ui: ui, get gfx() { return gfx; }, get map() { return map; }, get V() { return V; }, afterChange: function () { afterChange(); }, get calc() { return calc; }, get jobs() { return jobs; }, renderSheet: function () { renderSheet(); }, selectLine: function (id) { selectLine(id); }, selectStation: function (id) { selectStation(id); }, tapAt: function (x, y) { updateView(); onTap(toScreen({ x: x, y: y })); } };
})();
