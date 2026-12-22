/* v161: the metro map poster. Runs as a worker (game.js sends the ticked lines, this sends back an SVG picture), so the layout never
 * freezes the game. Steps: stops a short walk apart become one interchange; the network is cut into straight runs at interchanges, ends
 * and real bends; the bends are placed on a grid by simulated annealing so runs go at 0, 45 or 90 degrees, keep roughly their real direction
 * and stay clear of each other; then every stop name gets the direction with the fewest overlaps. Nothing in the save is touched. */
(function (root) {
  'use strict';
  var U = 54, W0 = 7, FONT = "'Helvetica Neue', Helvetica, Arial, sans-serif";
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function lum(c) { var n = parseInt(String(c).slice(1), 16) || 0; return (0.2126 * (n >> 16 & 255) + 0.7152 * (n >> 8 & 255) + 0.0722 * (n & 255)) / 255; }
  var ctx = null;
  try { ctx = new OffscreenCanvas(10, 10).getContext('2d'); } catch (e) { ctx = null; }
  function textW(t, size, bold) {
    if (ctx) { ctx.font = (bold ? '700 ' : '500 ') + size + 'px ' + FONT; return ctx.measureText(t).width; }
    return t.length * size * (bold ? 0.58 : 0.54);
  }
  function oct(dx, dy) { dx = Math.abs(dx); dy = Math.abs(dy); return dx === 0 || dy === 0 || dx === dy; }
  function pd(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
  function side(p, q, r) { return Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])); }
  function crosses(a, b, c, d) { return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b); }

  /* d: { lines: [{ id, fam, name, color, stations }], stations: [{ id, name, x, y }], walks: [{ a, b, m }], title, sub, dark, seed, ms (time allowed) } */
  function layout(d) {
    var seed = (d.seed || 1) * 7919 + 7, sm = {}, t0 = Date.now();
    function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    d.stations.forEach(function (s) { sm[s.id] = s; });
    var lines = d.lines, on = {};
    lines.forEach(function (L) { L.stations.forEach(function (i) { (on[i] = on[i] || {})[L.id] = 1; }); });
    // interchanges
    var par = {};
    function find(i) { while (par[i] !== undefined && par[i] !== i) i = par[i]; return i; }
    function plain(i) { return String(sm[i].name).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').replace(/station$/, ''); }
    d.walks.slice().sort(function (a, b) { return a.m - b.m; }).forEach(function (w) {   // closest pairs first
      if (!on[w.a] || !on[w.b] || w.m > 450) return;
      var na = plain(w.a), nb = plain(w.b), same = Math.min(na.length, nb.length) > 3 && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0);   // Châtelet and Châtelet - Les Halles
      if (same) { var fa = find(w.a), fb = find(w.b); if (fa !== fb) par[fa] = fb; return; }
      if (w.m > 330) return;
      for (var k in on[w.a]) if (on[w.b][k]) return;   // two stops of one line stay two stops
      var a = find(w.a), b = find(w.b); if (a === b) return;
      var la = {}, bad = false;   // nor may joining two groups put one line in twice
      Object.keys(on).forEach(function (i) { if (find(+i) === a) for (var q in on[i]) la[q] = 1; });
      Object.keys(on).forEach(function (i) { if (find(+i) === b) for (var q in on[i]) if (la[q]) bad = true; });
      if (!bad) par[a] = b;
    });
    var N = {}, seqs = lines.map(function (L) { var q = []; L.stations.forEach(function (i) { var f = find(i); if (q[q.length - 1] !== f) q.push(f); }); return { L: L, q: q }; }).filter(function (o) { return o.q.length > 1; });
    Object.keys(on).forEach(function (i) {
      var f = find(+i), s = sm[i], o = N[f] || (N[f] = { id: f, x: 0, y: 0, n: 0, names: [], lines: {}, adj: [] });
      o.x += s.x; o.y += s.y; o.n++; o.names.push([Object.keys(on[i]).length + (s.r === 0 ? 0 : 100), s.name]); for (var k in on[i]) o.lines[k] = 1;
    });
    Object.keys(N).forEach(function (k) { N[k].x /= N[k].n; N[k].y /= N[k].n; });
    function ek(a, b) { return a < b ? a + '|' + b : b + '|' + a; }
    var eL = {}, key = {};
    seqs.forEach(function (o) {
      o.q.forEach(function (a, i) {
        if (!i) return; var b = o.q[i - 1];
        if (N[a].adj.indexOf(b) < 0) { N[a].adj.push(b); N[b].adj.push(a); }
        (eL[ek(a, b)] = eL[ek(a, b)] || {})[o.L.id] = 1;
      });
      if (o.q[0] === o.q[o.q.length - 1]) for (var c = 0; c < 6; c++) key[o.q[Math.floor(c * (o.q.length - 1) / 6)]] = 1;   // a loop needs corners
    });
    function sig(a, b) { return Object.keys(eL[ek(a, b)]).sort().join(); }
    Object.keys(N).forEach(function (k) { var o = N[k], A = o.adj; if (A.length && (A.length !== 2 || sig(o.id, A[0]) !== sig(o.id, A[1]) || Object.keys(o.lines).length > Object.keys(eL[ek(o.id, A[0])]).length)) key[k] = 1; });
    // straight runs between those points, cut where the real line bends
    var chains = [], seen = {}, pairs = {};
    function cut(p, a, b) {
      if (b - a >= 4) {
        var A = N[p[a]], B = N[p[b]], dd = Math.hypot(B.x - A.x, B.y - A.y) || 1, w = 0, wi = -1;
        for (var i = a + 2; i <= b - 2; i++) { var C = N[p[i]], h = Math.abs((B.x - A.x) * (A.y - C.y) - (A.x - C.x) * (B.y - A.y)) / dd; if (h > w) { w = h; wi = i; } }
        if (w / dd > 0.13 && wi > 0) { cut(p, a, wi); cut(p, wi, b); return; }
      }
      var pk = ek(p[a], p[b]);
      if (pairs[pk] && b - a >= 2) { var mid = (a + b) >> 1; cut(p, a, mid); cut(p, mid, b); return; }   // two ways between the same points
      pairs[pk] = 1; chains.push(p.slice(a, b + 1));
    }
    Object.keys(key).forEach(function (k0) {
      var k = +k0;
      N[k].adj.forEach(function (n0) {
        if (seen[ek(k, n0)]) return;
        var pre = k, c = n0, p = [k], guard = 0;
        while (guard++ < 5000) { seen[ek(pre, c)] = 1; p.push(c); if (key[c]) break; var nx = N[c].adj[0] === pre ? N[c].adj[1] : N[c].adj[0]; pre = c; c = nx; }
        cut(p, 0, p.length - 1);
      });
    });
    var again = true;   // two ways between the same two points (one with a stop, one without): bend the one with stops
    while (again) {
      again = false; var by = {}; chains.forEach(function (c) { var q = ek(c[0], c[c.length - 1]); (by[q] = by[q] || []).push(c); });
      Object.keys(by).forEach(function (q) {
        if (by[q].length < 2) return;
        by[q].slice().sort(function (a, b) { return b.length - a.length; }).slice(0, by[q].length - 1).forEach(function (c) { if (c.length < 3) return; var m = (c.length - 1) >> 1; chains.splice(chains.indexOf(c), 1, c.slice(0, m + 1), c.slice(m)); again = true; });
      });
    }
    var V = [], ix = {};
    chains.forEach(function (c) { [c[0], c[c.length - 1]].forEach(function (v) { if (ix[v] === undefined) { ix[v] = V.length; V.push(v); } }); });
    var E = chains.map(function (c) { return { c: c, a: ix[c[0]], b: ix[c[c.length - 1]], n: c.length - 1 }; });
    if (!E.length) return null;
    // parts of the network that are not joined: tie each to its nearest neighbour with an invisible link, so it lands on the right side
    var steps = []; E.forEach(function (e) { var A = N[V[e.a]], B = N[V[e.b]]; steps.push(Math.hypot(A.x - B.x, A.y - B.y) / e.n); });
    steps.sort(function (a, b) { return a - b; }); var unit = steps[steps.length >> 1] || 1;
    var cp = V.map(function (_, i) { return i; }); function cf(i) { while (cp[i] !== i) i = cp[i]; return i; }
    E.forEach(function (e) { cp[cf(e.a)] = cf(e.b); });
    for (;;) {
      var bd = Infinity, bi = -1, bj = -1;
      for (var i1 = 0; i1 < V.length; i1++) for (var j1 = i1 + 1; j1 < V.length; j1++) if (cf(i1) !== cf(j1)) { var d1 = Math.hypot(N[V[i1]].x - N[V[j1]].x, N[V[i1]].y - N[V[j1]].y); if (d1 < bd) { bd = d1; bi = i1; bj = j1; } }
      if (bi < 0) break;
      cp[cf(bi)] = cf(bj); E.push({ ghost: 1, c: [V[bi], V[bj]], a: bi, b: bj, n: Math.max(4, Math.min(12, bd / unit)) });
    }
    E.forEach(function (e, i) {
      var A = N[V[e.a]], B = N[V[e.b]]; e.i = i; e.g = Math.atan2(B.y - A.y, B.x - A.x);
      var t = Math.round(e.g / (Math.PI / 4)) * Math.PI / 4; e.want = Math.max(e.n, e.n === 1 ? 2 : 3); e.tx = Math.cos(t) * e.want; e.ty = Math.sin(t) * e.want;
    });
    var at = V.map(function () { return []; }); E.forEach(function (e) { at[e.a].push(e); at[e.b].push(e); });
    var P = V.map(function () { return [0, 0]; });
    for (var it = 0; it < 4000; it++) for (var v0 = 1; v0 < V.length; v0++) {
      var x = 0, y = 0, w0 = 0;
      for (var q0 = 0; q0 < at[v0].length; q0++) { var e0 = at[v0][q0], kk = 1 / e0.want, o0 = e0.b === v0 ? P[e0.a] : P[e0.b], sg = e0.b === v0 ? 1 : -1; x += kk * (o0[0] + sg * e0.tx); y += kk * (o0[1] + sg * e0.ty); w0 += kk; }
      P[v0][0] = x / w0; P[v0][1] = y / w0;
    }
    P.forEach(function (p) { p[0] = Math.round(p[0]); p[1] = Math.round(p[1]); });
    var lp = V.map(function () { return []; });
    V.forEach(function (_, i) { at[i].forEach(function (e, xx) { at[i].forEach(function (f, yy) {
      if (yy <= xx || e.ghost || f.ghost) return;
      function sg(q) { return eL[q.a === i ? ek(q.c[0], q.c[1]) : ek(q.c[q.c.length - 1], q.c[q.c.length - 2])]; }
      var se = sg(e), sf = sg(f); for (var k in se) if (sf[k]) { lp[i].push([e, f]); return; }
    }); }); });
    // costs, split so that moving one point only needs the parts it touches
    function eCost(e) {
      var A = P[e.a], B = P[e.b], dx = B[0] - A[0], dy = B[1] - A[1], l = Math.hypot(dx, dy), c = 0; if (!l) return 600;
      if (!e.ghost && !oct(dx, dy)) c += 25 + 4 * Math.min(Math.abs(dx), Math.abs(dy), Math.abs(Math.abs(dx) - Math.abs(dy)));
      var da = Math.abs(Math.atan2(dy, dx) - e.g); if (da > Math.PI) da = 2 * Math.PI - da;
      c += da * da * (12 + Math.min(e.n, 25) * 1.5) + Math.pow((l - e.want) / Math.sqrt(e.want), 2) * 3; if (l < e.n * 0.9) c += 40 * (e.n * 0.9 - l);
      return c;
    }
    function veCost(j, e) { if (e.ghost || j === e.a || j === e.b) return 0; var q = pd(P[j], P[e.a], P[e.b]); return (q < 1.9 ? (1.9 - q) * 45 : 0) + (q < 3.6 ? (3.6 - q) * 9 : 0); }
    function eeCost(e, f) { if (e.ghost || f.ghost || f.a === e.a || f.a === e.b || f.b === e.a || f.b === e.b) return 0; 
      var a = P[e.a], b = P[e.b], c = P[f.a], q = P[f.b]; if (!crosses(a, b, c, q)) return 0;
      var dn = (b[0] - a[0]) * (q[1] - c[1]) - (b[1] - a[1]) * (q[0] - c[0]); if (!dn) return 400;
      var t = ((c[0] - a[0]) * (q[1] - c[1]) - (c[1] - a[1]) * (q[0] - c[0])) / dn, u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / dn, z = 0;
      [[t * e.n, Math.hypot(b[0] - a[0], b[1] - a[1]) / e.n], [u * f.n, Math.hypot(q[0] - c[0], q[1] - c[1]) / f.n]].forEach(function (h) { var o = Math.abs(h[0] - Math.round(h[0])) * h[1]; if (o < 0.45) z += (0.45 - o) * 180; });   // a crossing right on a stop looks like an interchange
      return 250 + z;
    }
    function dirAt(i, e) { var s = e.a === i ? 1 : -1; return Math.atan2(s * (P[e.b][1] - P[e.a][1]), s * (P[e.b][0] - P[e.a][0])); }
    function vCost(i) {
      var c = 0;
      lp[i].forEach(function (z) { var q = Math.abs(dirAt(i, z[0]) - dirAt(i, z[1])); if (q > Math.PI) q = 2 * Math.PI - q; q = Math.PI - q; c += q < 0.1 ? 0 : q < 0.9 ? 4 : q < 1.7 ? 16 : 90; });
      var A = []; at[i].forEach(function (e) { if (!e.ghost) A.push(dirAt(i, e)); }); A.sort(function (a, b) { return a - b; });
      for (var k = 1; k < A.length; k++) if (A[k] - A[k - 1] < 0.6) c += 120;
      if (A.length > 1 && A[0] + 2 * Math.PI - A[A.length - 1] < 0.6) c += 120;
      return c;
    }
    function full() {
      var c = 0; for (var i = 0; i < E.length; i++) { c += eCost(E[i]); for (var j = 0; j < V.length; j++) c += veCost(j, E[i]); for (var k = i + 1; k < E.length; k++) c += eeCost(E[i], E[k]); }
      for (var v = 0; v < V.length; v++) c += vCost(v); return c;
    }
    function near(i) {
      var c = vCost(i), m = at[i], k, j;
      for (k = 0; k < m.length; k++) {
        var e = m[k]; c += eCost(e) + vCost(e.a === i ? e.b : e.a);
        for (j = 0; j < V.length; j++) if (j !== i) c += veCost(j, e);
        for (j = 0; j < E.length; j++) c += eeCost(e, E[j]);
      }
      for (j = 0; j < E.length; j++) c += veCost(i, E[j]);
      return c;
    }
    var sides = E.map(function (e) {   // everything on one side of a run, so whole branches can move together
      var s = {}, list = [e.b], q = [e.b]; s[e.b] = 1;
      while (q.length) { var v = q.pop(); at[v].forEach(function (f) { if (f === e) return; var o = f.a === v ? f.b : f.a; if (!s[o]) { s[o] = 1; list.push(o); q.push(o); } }); }
      return s[e.a] ? null : list;
    }).filter(Boolean);
    var best = P.map(function (p) { return p.slice(); }), bc = full(), left = d.ms || 9000, IT = Math.min(160000, 30000 + V.length * 2500), RUNS = 4;
    for (var run = 0; run < RUNS; run++) {
      var c = full(), r0 = Date.now(), slot = (left - (r0 - t0)) / (RUNS - run), fr = 0; if (slot <= 50) break;
      for (var n0 = 0; ; n0++) {
        if (n0 % 200 === 0) { fr = Math.max(n0 / IT, (Date.now() - r0) / slot); if (fr >= 1) break; }
        var T = 30 * Math.pow(1 - fr, 2) + 0.05, mm = fr < 0.5 ? 3 : 1.6, mx = Math.round((rnd() - 0.5) * 2 * mm), my = Math.round((rnd() - 0.5) * 2 * mm); if (!mx && !my) continue;
        var nc, g, i2;
        if (sides.length && rnd() < 0.25) {
          g = sides[Math.floor(rnd() * sides.length) % sides.length];
          for (i2 = 0; i2 < g.length; i2++) { P[g[i2]][0] += mx; P[g[i2]][1] += my; }
          nc = full(); if (nc <= c || rnd() < Math.exp((c - nc) / T)) c = nc; else for (i2 = 0; i2 < g.length; i2++) { P[g[i2]][0] -= mx; P[g[i2]][1] -= my; }
        } else {
          i2 = Math.floor(rnd() * V.length) % V.length; var was = near(i2); P[i2][0] += mx; P[i2][1] += my; nc = near(i2) - was;
          if (nc <= 0 || rnd() < Math.exp(-nc / T)) c += nc; else { P[i2][0] -= mx; P[i2][1] -= my; }
        }
        if (c < bc - 1e-6) { bc = c; best = P.map(function (p) { return p.slice(); }); }
      }
      P = best.map(function (p) { return p.slice(); });
      if (d.onRun) d.onRun((run + 1) / RUNS);
    }
    return { N: N, E: E.filter(function (e) { return !e.ghost; }), V: V, P: P, key: key, eL: eL, ek: ek, cost: bc, ms: Date.now() - t0 };
  }

  function draw(d, G) {
    var N = G.N, P = G.P, pos = {}, dirs = {}, segs = [], fam = {}, colr = {}, legend = [];
    var bg = d.dark ? '#14171A' : '#FBF9F4', ink = d.dark ? '#F4F2EC' : '#1B1D1F', soft = d.dark ? '#9AA0A6' : '#6B6F75', rule = d.dark ? '#33383D' : '#D9D5CB', dotFill = d.dark ? '#14171A' : '#FFFFFF';
    d.lines.forEach(function (L) { fam[L.id] = L.fam; });
    d.lines.slice().sort(function (a, b) { return (a.id === a.fam ? 0 : 1) - (b.id === b.fam ? 0 : 1); }).forEach(function (L) { if (!colr[L.fam]) { colr[L.fam] = L.color; legend.push(L); } });
    function pale(c) { var q = lum(c); return d.dark ? q < 0.16 : q > 0.8; }   // a white line on white paper gets a thin edge
    G.E.forEach(function (e) {
      var A = P[e.a], B = P[e.b], dx = B[0] - A[0], dy = B[1] - A[1], pts = [A, B];
      if (!oct(dx, dy)) { var m = Math.min(Math.abs(dx), Math.abs(dy)); pts = [A, [A[0] + Math.sign(dx) * m, A[1] + Math.sign(dy) * m], B]; }
      var L = [0]; for (var i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      e.c.forEach(function (id, k) {
        var dd = L[L.length - 1] * k / e.n, i = 1; while (i < pts.length - 1 && dd > L[i]) i++;
        var f = (dd - L[i - 1]) / ((L[i] - L[i - 1]) || 1);
        pos[id] = [(pts[i - 1][0] + f * (pts[i][0] - pts[i - 1][0])) * U, (pts[i - 1][1] + f * (pts[i][1] - pts[i - 1][1])) * U];
        (dirs[id] = dirs[id] || []).push(Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]));
      });
      var fs = {}; for (var l in G.eL[G.ek(e.c[0], e.c[1])]) fs[fam[l]] = 1;
      var fl = Object.keys(fs).map(Number).sort(function (a, b) { return a - b; }), p = pts.map(function (q) { return [q[0] * U, q[1] * U]; });
      fl.forEach(function (f, i) {
        var o = (i - (fl.length - 1) / 2) * (W0 + 2);
        segs.push({ f: f, s: p.map(function (q, k) {
          var a = p[Math.max(0, k - 1)], b = p[Math.min(p.length - 1, k + 1)], fp = (b[0] < a[0] || (b[0] === a[0] && b[1] < a[1])) ? -1 : 1, h = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          return [q[0] - (b[1] - a[1]) / h * o * fp, q[1] + (b[0] - a[0]) / h * o * fp];
        }) });
      });
    });
    function label(o) {
      var x = o.names.slice().sort(function (a, b) { return b[0] - a[0] || b[1].length - a[1].length; })[0][1].replace(/\s*\([^)]*\)?\s*$/, '');
      if (/…$/.test(x)) x = x.replace(/\s+(and|\/|-|&)\s+\S*…$/, '').replace(/\s+\S*…$/, '');
      return x;
    }
    // names: 18 places round each stop are tried, the one with the fewest overlaps wins
    function quad(x, y, a, w, h) { var c = Math.cos(a), s = Math.sin(a); return [[0, -h / 2], [w, -h / 2], [w, h / 2], [0, h / 2]].map(function (q) { return [x + q[0] * c - q[1] * s, y + q[0] * s + q[1] * c]; }); }
    function box(Q) { var r = [1e9, 1e9, -1e9, -1e9]; Q.forEach(function (p) { r[0] = Math.min(r[0], p[0]); r[1] = Math.min(r[1], p[1]); r[2] = Math.max(r[2], p[0]); r[3] = Math.max(r[3], p[1]); }); return r; }
    function mk(Q) { return { q: Q, b: box(Q) }; }
    function hit(A, B) {
      if (A.b[2] <= B.b[0] || B.b[2] <= A.b[0] || A.b[3] <= B.b[1] || B.b[3] <= A.b[1]) return false;
      for (var z = 0; z < 2; z++) { var Q = z ? B.q : A.q; for (var i = 0; i < 4; i++) {
        var a = Q[i], b = Q[(i + 1) % 4], nx = b[1] - a[1], ny = a[0] - b[0], a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
        for (var k = 0; k < 4; k++) { var u = A.q[k][0] * nx + A.q[k][1] * ny, v = B.q[k][0] * nx + B.q[k][1] * ny; a0 = Math.min(a0, u); a1 = Math.max(a1, u); b0 = Math.min(b0, v); b1 = Math.max(b1, v); }
        if (a1 <= b0 || b1 <= a0) return false;
      } }
      return true;
    }
    var track = []; segs.forEach(function (g) { for (var i = 1; i < g.s.length; i++) { var a = g.s[i - 1], b = g.s[i], h = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / h * 4, ny = (b[0] - a[0]) / h * 4; track.push(mk([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]])); } });
    var ids = Object.keys(pos), dots = ids.map(function (id) { var p = pos[id]; return { id: id, k: mk([[p[0] - 9, p[1] - 9], [p[0] + 9, p[1] - 9], [p[0] + 9, p[1] + 9], [p[0] - 9, p[1] + 9]]) }; });
    ids.sort(function (a, b) { return Object.keys(N[b].lines).length - Object.keys(N[a].lines).length || (G.key[b] ? 1 : 0) - (G.key[a] ? 1 : 0); });
    var items = ids.map(function (id) {
      var p = pos[id], o = N[id], fs = {}; for (var l in o.lines) fs[fam[l]] = 1;
      var big = Object.keys(fs).length > 1 || o.adj.length === 1, t = label(o), size = big ? 14.5 : 13.5, w = textW(t, size, big) + 4, dd = big ? 15 : 11, D = Math.SQRT1_2 * dd, horiz = dirs[id].some(function (u) { return Math.abs(Math.sin(u)) < 0.1; }), c = [];
      function add(ox, oy, a, end, pen) {
        var g = a * Math.PI / 180, q = quad(p[0] + ox, p[1] + oy, g, w, 13), s = pen;
        if (end) q = q.map(function (z) { return [z[0] - w * Math.cos(g), z[1] - w * Math.sin(g)]; });
        var k = mk(q); track.forEach(function (b) { if (hit(k, b)) s += 90; }); dots.forEach(function (b) { if (b.id !== id && hit(k, b.k)) s += 60; });
        c.push({ s: s, k: k, x: p[0] + ox, y: p[1] + oy, a: a, end: end, t: t, big: big, size: size });
      }
      add(dd, 0, 0, false, horiz ? 6 : 0); add(-dd, 0, 0, true, horiz ? 7 : 1); add(D, -D, -45, false, horiz ? 0 : 5); add(-D, D, -45, true, horiz ? 1 : 6); add(D, D, 45, false, 3); add(-D, -D, 45, true, 4);
      add(D, -D, 0, false, 2); add(D, D, 0, false, 2); add(-D, -D, 0, true, 3); add(-D, D, 0, true, 3);
      add(dd + 11, 0, 0, false, 9); add(-dd - 11, 0, 0, true, 9); add(D + 3, -D - 7, 0, false, 9); add(D + 3, D + 7, 0, false, 9); add(-D - 3, -D - 7, 0, true, 9); add(-D - 3, D + 7, 0, true, 9);
      add(-w / 2, -dd - 8, 0, false, 11); add(-w / 2, dd + 8, 0, false, 11);
      return { c: c, at: c.reduce(function (m, q, i) { return q.s < c[m].s ? i : m; }, 0) };
    });
    for (var pass = 0; pass < 6; pass++) {   // names settle against each other over a few rounds
      var moved = 0;
      items.forEach(function (it, i) {
        var b = 0, bs = 1e9;
        it.c.forEach(function (q, j) { var s = q.s + (j === it.at ? -0.5 : 0); if (s < bs) items.forEach(function (o, z) { if (z !== i && hit(q.k, o.c[o.at].k)) s += 100; }); if (s < bs) { bs = s; b = j; } });
        it.bs = bs; if (b !== it.at) { it.at = b; moved++; }
      });
      if (!moved) break;
    }
    var clash = items.filter(function (it) { return it.bs >= 55; }).length;
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    items.forEach(function (it) { var b = it.c[it.at].k.b; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); });
    ids.forEach(function (id) { x0 = Math.min(x0, pos[id][0] - 12); x1 = Math.max(x1, pos[id][0] + 12); y0 = Math.min(y0, pos[id][1] - 12); y1 = Math.max(y1, pos[id][1] + 12); });
    var M = 60, k = Math.max(1, Math.min(2.2, (x1 - x0) / 1100)), H = 130 * k;   // title and legend grow with a big map
    var lw = Math.max.apply(null, legend.map(function (L) { return textW(L.name, 15 * k, true); })) + 85 * k, w = Math.max(x1 - x0 + 2 * M, 700, lw + 2 * M, textW(d.title, 46 * k, true) + 2 * M), per = Math.max(1, Math.min(4, Math.floor((w - 2 * M) / lw))), LH = 30 * k, rows = Math.ceil(legend.length / per);
    var h = H + 20 + (y1 - y0) + 50 + rows * LH + M, tx = (w - (x1 - x0)) / 2 - x0, ty = H + 20 - y0, g = '';
    segs.forEach(function (s) { if (pale(colr[s.f])) g += line(s, soft, W0 + 2.4); });
    segs.forEach(function (s) { g += line(s, colr[s.f], W0); });
    function line(s, c, sw) { return '<polyline points="' + s.s.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '" fill="none" stroke="' + esc(c) + '" stroke-width="' + sw + '" stroke-linejoin="round" stroke-linecap="round"/>'; }
    ids.forEach(function (id) {
      var p = pos[id], o = N[id], fs = {}, any = null; for (var l in o.lines) { fs[fam[l]] = 1; any = fam[l]; }
      g += Object.keys(fs).length > 1 ? '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="9" fill="' + dotFill + '" stroke="' + ink + '" stroke-width="3.5"/>'
        : '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="' + (o.adj.length === 1 ? 6.5 : 4.6) + '" fill="' + dotFill + '" stroke="' + (pale(colr[any]) ? soft : esc(colr[any])) + '" stroke-width="2.6"/>';
    });
    items.forEach(function (it) { var l = it.c[it.at]; g += '<text transform="translate(' + l.x.toFixed(1) + ',' + l.y.toFixed(1) + ') rotate(' + l.a + ')" text-anchor="' + (l.end ? 'end' : 'start') + '" dy="4.6" font-size="' + l.size + '" font-weight="' + (l.big ? 700 : 500) + '" fill="' + ink + '" stroke="' + bg + '" stroke-width="3" paint-order="stroke">' + esc(l.t) + '</text>'; });
    var ly = H + 20 + (y1 - y0) + 40, lg = '';
    legend.forEach(function (L, i) {
      var X = M + (i % per) * ((w - 2 * M) / per), Y = ly + Math.floor(i / per) * LH + 26 * k;
      if (pale(L.color)) lg += '<line x1="' + X + '" x2="' + (X + 34 * k) + '" y1="' + Y + '" y2="' + Y + '" stroke="' + soft + '" stroke-width="' + (8 * k + 2.4) + '" stroke-linecap="round"/>';
      lg += '<line x1="' + X + '" x2="' + (X + 34 * k) + '" y1="' + Y + '" y2="' + Y + '" stroke="' + esc(L.color) + '" stroke-width="' + 8 * k + '" stroke-linecap="round"/><text x="' + (X + 48 * k) + '" y="' + (Y + 5 * k) + '" font-size="' + 15 * k + '" font-weight="600" fill="' + ink + '">' + esc(L.name) + '</text>';
    });
    w = Math.ceil(w); h = Math.ceil(h);
    return { w: w, h: h, clash: clash, stations: ids.length, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '" font-family="' + FONT + '"><rect width="100%" height="100%" fill="' + bg + '"/><text x="' + M + '" y="' + 82 * k + '" font-size="' + 46 * k + '" font-weight="800" fill="' + ink + '">' + esc(d.title) + '</text><text x="' + M + '" y="' + 110 * k + '" font-size="' + 17 * k + '" fill="' + soft + '">' + esc(legend.length + (legend.length === 1 ? ' line · ' : ' lines · ') + ids.length + ' stations · ' + d.sub) + '</text><g transform="translate(' + tx.toFixed(1) + ',' + ty.toFixed(1) + ')">' + g + '</g><line x1="' + M + '" x2="' + (w - M) + '" y1="' + ly + '" y2="' + ly + '" stroke="' + rule + '"/>' + lg + '</svg>' };
  }

  var last = null;   // the last layout, so switching between light and dark does not work it out again
  function make(d) {
    var k = JSON.stringify([d.seed, d.lines.map(function (L) { return [L.id, L.stations]; }), d.stations.map(function (s) { return [s.id, s.x, s.y]; }), d.walks]);
    var G = last && last.k === k ? last.G : layout(d); if (!G) return null;
    last = { k: k, G: G };
    var o = draw(d, G); o.ms = G.ms; o.cost = Math.round(G.cost); return o;
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { make: make };
  else root.onmessage = function (ev) {
    var d = ev.data;
    d.onRun = function (f) { root.postMessage({ seq: d.seq, part: f }); };
    try { root.postMessage({ seq: d.seq, out: make(d) }); } catch (e) { root.postMessage({ seq: d.seq, error: String((e && e.message) || e) }); }
  };
})(typeof self !== 'undefined' ? self : globalThis);
