/* Mini Metro style auto-routing: every segment between two stations is at most
 * one straight (horizontal/vertical) leg plus one 45 degree diagonal leg.
 * Also lays out parallel offsets where several lines share a corridor.
 * Pure functions, no DOM. Coordinates are plain {x, y} in map pixels. */
(function (root) {
  'use strict';
  var SQ2 = Math.SQRT1_2;

  function sign(v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }

  function unit(a, b) {
    var dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
    return l < 1e-9 ? null : { x: dx / l, y: dy / l };
  }

  function turnAngle(d1, d2) {
    if (!d1 || !d2) return 0;
    var dot = Math.max(-1, Math.min(1, d1.x * d2.x + d1.y * d2.y));
    return Math.acos(dot);
  }

  /* Route from a to b. prevDir is the unit direction the line was travelling when it
   * arrived at a (or null). flip swaps the two possible bend layouts. */
  function routeSegment(a, b, prevDir, flip, straight) {
    if (straight) return [a, b];
    var dx = b.x - a.x, dy = b.y - a.y;
    var adx = Math.abs(dx), ady = Math.abs(dy);
    var sx = sign(dx), sy = sign(dy);
    if (adx < 1e-6 || ady < 1e-6 || Math.abs(adx - ady) < 1e-6) return [a, b];
    var dmin = Math.min(adx, ady);
    var diagPt = { x: a.x + sx * dmin, y: a.y + sy * dmin };
    var straightPt = adx > ady
      ? { x: a.x + sx * (adx - ady), y: a.y }
      : { x: a.x, y: a.y + sy * (ady - adx) };
    var optDiagFirst = [a, diagPt, b];
    var optStraightFirst = [a, straightPt, b];
    var tDiag = turnAngle(prevDir, unit(a, diagPt));
    var tStraight = turnAngle(prevDir, unit(a, straightPt));
    var useDiag = tDiag < tStraight - 1e-9;
    if (flip) useDiag = !useDiag;
    return useDiag ? optDiagFirst : optStraightFirst;
  }

  /* points: station positions in order. flips: array (length points.length-1) of booleans.
   * Returns one polyline per segment between consecutive stations. */
  function buildSegments(points, flips, straight) {
    var segs = [];
    var prevDir = null;
    for (var i = 0; i < points.length - 1; i++) {
      var seg = routeSegment(points[i], points[i + 1], prevDir, !!(flips && flips[i]), straight);
      segs.push(seg);
      prevDir = unit(seg[seg.length - 2], seg[seg.length - 1]);
    }
    return segs;
  }

  /* The whole line as one polyline (consecutive duplicates removed). */
  function buildBasePath(points, flips, straight) {
    if (!points.length) return [];
    var out = [points[0]];
    buildSegments(points, flips, straight).forEach(function (seg) {
      for (var k = 1; k < seg.length; k++) out.push(seg[k]);
    });
    return dedupe(out);
  }

  function dedupe(pts) {
    var out = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i], q = out[out.length - 1];
      if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 0.01) out.push({ x: p.x, y: p.y });
    }
    return out;
  }

  function pathLength(pts) {
    var s = 0;
    for (var i = 0; i < pts.length - 1; i++) s += Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    return s;
  }

  var CLASSES = {
    h: { d: { x: 1, y: 0 }, n: { x: 0, y: 1 } },
    v: { d: { x: 0, y: 1 }, n: { x: 1, y: 0 } },
    a: { d: { x: SQ2, y: SQ2 }, n: { x: -SQ2, y: SQ2 } },
    b: { d: { x: SQ2, y: -SQ2 }, n: { x: SQ2, y: SQ2 } }
  };

  /* lines: [{id, base: [points]}]. Returns Map id -> offset polyline.
   * Legs of different lines that lie on the same straight corridor are laid side by side. */
  function layoutLines(lines, spacing) {
    var legs = [];
    var perLine = new Map();
    var sides = bundleSides(lines);
    lines.forEach(function (L) {
      var mine = [], pieces = [];
      if (L.segs && L.stops) L.segs.forEach(function (sg, k) { for (var m = 0; m < sg.length - 1; m++) pieces.push([sg[m], sg[m + 1], k]); });
      else for (var b0 = 0; b0 < L.base.length - 1; b0++) pieces.push([L.base[b0], L.base[b0 + 1], -1]);
      for (var i = 0; i < pieces.length; i++) {
        var p = pieces[i][0], q = pieces[i][1];
        var dx = q.x - p.x, dy = q.y - p.y;
        if (Math.hypot(dx, dy) < 1e-6) continue;
        var cls = Math.abs(dy) < 1e-6 ? 'h' : Math.abs(dx) < 1e-6 ? 'v' : (dx * dy > 0 ? 'a' : 'b');
        var C = CLASSES[cls];
        var leg = {
          lineId: L.id, grp: L.group !== undefined ? L.group : L.id, p: p, q: q, cls: cls, n: C.n, edge: pieces[i][2],
          tp: p.x * C.d.x + p.y * C.d.y,
          tq: q.x * C.d.x + q.y * C.d.y,
          c: p.x * C.n.x + p.y * C.n.y,
          subs: null
        };
        mine.push(leg);
        legs.push(leg);
      }
      perLine.set(L.id, mine);
    });

    // v133: legs on practically the same line (closer across than one line width, like a bus whose stops are a few metres off the
    // metro's) share one corridor: they are moved onto its middle and then laid side by side, instead of being drawn on top of each other
    var groups = new Map(), byCls = {};
    legs.forEach(function (g) { (byCls[g.cls] = byCls[g.cls] || []).push(g); });
    var tol = Math.max(1, spacing * 0.9);
    Object.keys(byCls).forEach(function (cls) {
      var list = byCls[cls].sort(function (x, y) { return x.c - y.c; }), cur = null, n = 0;
      list.forEach(function (g) {
        if (!cur || g.c - cur.c0 > tol) { cur = { c0: g.c, legs: [] }; groups.set(cls + ':' + (n++), cur.legs); }
        cur.legs.push(g);
      });
    });
    groups.forEach(function (list) {   // the corridor's middle, for groups with more than one line
      var ids = {}; list.forEach(function (g) { ids[g.grp] = 1; });
      if (Object.keys(ids).length < 2) { list.forEach(function (g) { g.shift = 0; }); return; }
      var cs = 0; list.forEach(function (g) { cs += g.c; }); var cm = cs / list.length;
      list.forEach(function (g) { g.shift = cm - g.c; });
    });

    // v134: fixed lanes. Along a shared stretch (legs that overlap, chained together) each line keeps one lane for the whole stretch,
    // instead of moving back to the middle whenever another line joins or leaves: a line running straight stays straight (the metro
    // past Picoas used to kink where the bus left it). Lines that never overlap may share a lane, so a stretch is no wider than needed.
    groups.forEach(function (list) {
      var ids = new Set(list.map(function (g) { return g.grp; }));   // a line and its branches count as one, so they are drawn on top of each other
      if (ids.size < 2) return;
      var par = list.map(function (g, i) { return i; });
      function f(i) { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; }
      var lo = list.map(function (g) { return Math.min(g.tp, g.tq); }), hi = list.map(function (g) { return Math.max(g.tp, g.tq); });
      for (var i = 0; i < list.length; i++) for (var j = i + 1; j < list.length; j++) {
        var ov = Math.min(hi[i], hi[j]) - Math.max(lo[i], lo[j]);
        if (list[i].grp === list[j].grp ? ov > -0.5 : ov > 0.5) par[f(i)] = f(j);   // a line's own legs that touch, or two lines that overlap
      }
      var clusters = {};
      list.forEach(function (g, i) { (clusters[f(i)] = clusters[f(i)] || []).push(i); });
      Object.keys(clusters).forEach(function (k) {
        var mem = clusters[k], ext = {};
        mem.forEach(function (i) { var e = ext[list[i].grp] || (ext[list[i].grp] = { lo: Infinity, hi: -Infinity, ivs: [] }); e.lo = Math.min(e.lo, lo[i]); e.hi = Math.max(e.hi, hi[i]); e.ivs.push([lo[i], hi[i]]); });
        var grps = Object.keys(ext).map(Number).sort(function (x, y) { return x - y; });
        if (grps.length < 2) return;   // only one line here: it stays on its own route
        // v136: lines that share stops keep the same order along the whole bundle, around bends too (like the Oslo metro map): the line
        // that leaves the bundle to the right runs on the right. Each pair of lines votes, and the stretch is ordered by the votes.
        var score = {}, pv = {}; grps.forEach(function (gid) { score[gid] = 0; });
        mem.forEach(function (i) {
          var a = list[i]; if (a.edge < 0) return;
          var dx = a.q.x - a.p.x, dy = a.q.y - a.p.y, l = Math.hypot(dx, dy), sgn = sign((-dy / l) * a.n.x + (dx / l) * a.n.y);
          mem.forEach(function (j) {
            var b = list[j]; if (b.grp === a.grp) return;
            var sd = sides.get(a.lineId + '|' + a.edge + '|' + b.lineId);
            if (!sd) return;
            var key = a.grp + '|' + b.grp; pv[key] = (pv[key] || 0) + sd * sgn;   // sd > 0: b runs to the right of a, seen in a's direction of travel
          });
        });
        Object.keys(pv).forEach(function (key) { var v = sign(pv[key]), ab = key.split('|'); score[ab[1]] += v; score[ab[0]] -= v; });   // one vote for each two lines
        grps.sort(function (x, y) { return (score[x] - score[y]) || (x - y); });
        function overlaps(a, b) { return ext[a].ivs.some(function (u) { return ext[b].ivs.some(function (v) { return Math.min(u[1], v[1]) - Math.max(u[0], v[0]) > 0.5; }); }); }
        var lane = {}, nLanes = 0;
        grps.forEach(function (gid) {
          var used = {}; grps.forEach(function (o) { if (lane[o] !== undefined && overlaps(gid, o)) used[lane[o]] = 1; });
          var l = 0; while (used[l]) l++;
          lane[gid] = l; nLanes = Math.max(nLanes, l + 1);
        });
        if (nLanes < 2) return;
        mem.forEach(function (i) {
          var g = list[i], off = (lane[g.grp] - (nLanes - 1) / 2) * spacing + (g.shift || 0);
          g.subs = [{ a: g.tp, b: g.tq, off: off }];
        });
      });
    });

    var result = new Map();
    lines.forEach(function (L) {
      var segs = [];   // v129: the offset pieces of the line, joined below without sideways steps
      (perLine.get(L.id) || []).forEach(function (g) {
        if (!g.subs || !g.subs.length) { segs.push({ a: { x: g.p.x, y: g.p.y }, b: { x: g.q.x, y: g.q.y } }); return; }
        var span = g.tq - g.tp;
        g.subs.forEach(function (s) {
          var ua = (s.a - g.tp) / span, ub = (s.b - g.tp) / span;
          segs.push({ a: { x: g.p.x + (g.q.x - g.p.x) * ua + g.n.x * s.off, y: g.p.y + (g.q.y - g.p.y) * ua + g.n.y * s.off },
                      b: { x: g.p.x + (g.q.x - g.p.x) * ub + g.n.x * s.off, y: g.p.y + (g.q.y - g.p.y) * ub + g.n.y * s.off } });
        });
      });
      smoothJoins(segs, spacing);
      var pts = [];
      segs.forEach(function (sg) { pts.push(sg.a, sg.b); });
      result.set(L.id, pts.length ? octilinear(dedupe(pts)) : L.base.slice());
    });
    return result;
  }

  /* v136: for every two lines that share a run of stops, which side of the other each one runs on. The run's ends decide: the line
     that leaves (or arrives) more to the right takes the right-hand lane, so the lines never swap sides inside the run. A line that
     ends there counts as going straight on. Returns a Map 'lineA|edge|lineB' -> +1 (B right of A in A's direction) or -1. */
  function bundleSides(lines) {
    var out = new Map(), byEdge = new Map(), info = new Map();
    lines.forEach(function (L) {
      if (!L.segs || !L.stops) return;
      info.set(L.id, L);
      for (var k = 0; k < L.stops.length - 1; k++) {
        var u = L.stops[k], v = L.stops[k + 1], key = u < v ? u + '-' + v : v + '-' + u;
        var e = byEdge.get(key); if (!e) byEdge.set(key, e = []);
        e.push({ L: L, k: k });
      }
    });
    function dep(L, k) { var sg = L.segs[k]; return sg && sg.length > 1 ? unit(sg[0], sg[1]) : null; }                     // leaving stop k
    function arr(L, k) { var sg = L.segs[k - 1]; return sg && sg.length > 1 ? unit(sg[sg.length - 2], sg[sg.length - 1]) : null; }   // arriving at stop k
    function ahead(L, k, step) {   // from stop k, the way to the stops after the next one (up to three), in the line's order (step 1) or back (-1)
      var S0 = L.stops, m = k + step * Math.min(3, step > 0 ? S0.length - 1 - k : k);
      if (m === k) return null;
      var p = L.segs[step > 0 ? k : k - 1][step > 0 ? 0 : L.segs[k - 1].length - 1], q = step > 0 ? L.segs[m - 1][L.segs[m - 1].length - 1] : L.segs[m][0];
      return unit(p, q);
    }
    function turn(d, e) { return e ? Math.atan2(d.x * e.y - d.y * e.x, d.x * e.x + d.y * e.y) : 0; }   // > 0: to the right (y points down)
    byEdge.forEach(function (list) {
      if (list.length < 2) return;
      for (var x = 0; x < list.length; x++) for (var y = 0; y < list.length; y++) {
        var A = list[x].L, B = list[y].L; if (A === B || out.has(A.id + '|' + list[x].k + '|' + B.id)) continue;
        var SA = A.stops, SB = B.stops, i = list[x].k, j = list[y].k, dir = SB[j] === SA[i] ? 1 : -1;
        var jb = dir === 1 ? j : j + 1;   // B's index of A's stop i
        var i0 = i, j0 = jb, i1 = i + 1, j1 = jb + dir;
        while (i0 > 0 && SB[j0 - dir] !== undefined && SA[i0 - 1] === SB[j0 - dir]) { i0--; j0 -= dir; }
        while (i1 < SA.length - 1 && SB[j1 + dir] !== undefined && SA[i1 + 1] === SB[j1 + dir]) { i1++; j1 += dir; }
        var sd = 0, dEnd = arr(A, i1);
        if (dEnd) {   // where the run ends, in A's direction
          var ea = i1 < SA.length - 1 ? dep(A, i1) : dEnd;
          var eb = dir === 1 ? (j1 < SB.length - 1 ? dep(B, j1) : dEnd) : (j1 > 0 ? neg(arr(B, j1)) : dEnd);
          var t = turn(dEnd, eb) - turn(dEnd, ea);
          if (Math.abs(t) <= 0.05) t = turn(dEnd, ahead(B, j1, dir)) - turn(dEnd, ahead(A, i1, 1));   // the same way out: where the next stops are
          if (Math.abs(t) > 0.05) sd = t > 0 ? 1 : -1;
        }
        var dSt = dep(A, i0);
        if (!sd && dSt) {   // otherwise where it starts: the line that comes in from the right runs on the right
          var aa = i0 > 0 ? arr(A, i0) : dSt;
          var ab = dir === 1 ? (j0 > 0 ? arr(B, j0) : dSt) : (j0 < SB.length - 1 ? neg(dep(B, j0)) : dSt);
          var t2 = turn(dSt, ab) - turn(dSt, aa);   // arriving turned more to the right = coming from the left
          if (Math.abs(t2) <= 0.05) { var ba = ahead(A, i0, -1), bb = ahead(B, j0, -dir); t2 = turn(dSt, bb ? neg(bb) : null) - turn(dSt, ba ? neg(ba) : null); }
          if (Math.abs(t2) > 0.05) sd = t2 > 0 ? -1 : 1;
        }
        if (!sd) sd = A.id < B.id ? 1 : -1;   // nothing to tell them apart: still one fixed order along the whole run
        for (var m = i0; m < i1; m++) out.set(A.id + '|' + m + '|' + B.id, sd);
      }
    });
    return out;
  }
  function neg(d) { return d ? { x: -d.x, y: -d.y } : null; }

  /* v129: where two pieces of a line meet but were shifted by different amounts (a line running beside another for part of its way),
     they used to be joined by a short sideways step. At a bend the pieces now meet where their shifted lines cross; along a straight
     stretch the line slides across gently, like a lane change. A join is only changed when the result stays close (within a few line widths). */
  function smoothJoins(segs, spacing) {
    var maxMove = Math.max(1, spacing) * 4;
    smoothJoinsGaps(segs, spacing, maxMove);
    dropTinyPieces(segs, spacing, maxMove);
  }
  /* v132: a piece shorter than about two line widths between two longer ones (stops a few metres off the street's line make these):
     between two parallel runs it becomes a gentle lane change, at a corner the two runs meet in one clean corner. On the day-1600 save
     this took the sharp jags left at zoom 14-18 from 37/24/18/6/4 (v130) to 8/7/4/0/0. */
  function dropTinyPieces(segs, spacing, maxMove) {
    var tiny = spacing * 2, changed = true, guard = 0;
    while (changed && guard++ < 4) {
      changed = false;
      for (var i = 1; i < segs.length - 1; i++) {
        var T = segs[i], lt = Math.hypot(T.b.x - T.a.x, T.b.y - T.a.y);
        if (lt >= tiny) continue;
        var P = segs[i - 1], Q = segs[i + 1];
        if (Math.hypot(P.b.x - T.a.x, P.b.y - T.a.y) > 0.01 || Math.hypot(T.b.x - Q.a.x, T.b.y - Q.a.y) > 0.01) continue;   // only joined pieces
        var px = P.b.x - P.a.x, py = P.b.y - P.a.y, lp = Math.hypot(px, py), qx = Q.b.x - Q.a.x, qy = Q.b.y - Q.a.y, lq = Math.hypot(qx, qy);
        if (lp < tiny || lq < tiny) continue;
        var ux = px / lp, uy = py / lp, vx = qx / lq, vy = qy / lq, cross = ux * vy - uy * vx;
        if (Math.abs(cross) < 1e-3) {
          if (ux * vx + uy * vy <= 0) continue;   // a U-turn: leave it
          var side = Math.abs((Q.a.x - P.b.x) * uy - (Q.a.y - P.b.y) * ux);   // how far apart the two runs are, across
          var along = (Q.a.x - P.b.x) * ux + (Q.a.y - P.b.y) * uy;
          var back = Math.min(Math.max(side - along, 0), lp * 0.45, lq * 0.45);   // v135: the lane change is at 45 degrees, like on a metro map
          P.b = { x: P.b.x - ux * back / 2, y: P.b.y - uy * back / 2 };
          Q.a = { x: Q.a.x + vx * back / 2, y: Q.a.y + vy * back / 2 };
          segs.splice(i, 1, { a: { x: P.b.x, y: P.b.y }, b: { x: Q.a.x, y: Q.a.y } }); changed = true;
        } else {
          var t = ((Q.a.x - P.a.x) * vy - (Q.a.y - P.a.y) * vx) / (px * vy - py * vx);
          var X = { x: P.a.x + px * t, y: P.a.y + py * t };
          var ta = (X.x - P.a.x) * ux + (X.y - P.a.y) * uy, tb = (Q.b.x - X.x) * vx + (Q.b.y - X.y) * vy;
          if (ta > 0.01 && tb > 0.01 && Math.hypot(X.x - T.a.x, X.y - T.a.y) <= maxMove && Math.hypot(X.x - T.b.x, X.y - T.b.y) <= maxMove) {
            P.b = X; Q.a = { x: X.x, y: X.y }; segs.splice(i, 1); i--; changed = true;
          }
        }
      }
    }
  }
  function smoothJoinsGaps(segs, spacing, maxMove) {
    // v131: pieces that already continue each other in a straight line become one, so a bend is joined to the whole straight run
    for (var m = segs.length - 1; m > 0; m--) {
      var P = segs[m - 1], Q = segs[m];
      if (Math.hypot(Q.a.x - P.b.x, Q.a.y - P.b.y) > 0.01) continue;
      var px = P.b.x - P.a.x, py = P.b.y - P.a.y, qx = Q.b.x - Q.a.x, qy = Q.b.y - Q.a.y, lp = Math.hypot(px, py), lq = Math.hypot(qx, qy);
      if (lp < 1e-6 || lq < 1e-6) continue;
      if (Math.abs(px * qy - py * qx) / (lp * lq) < 1e-4 && px * qx + py * qy > 0) { P.b = Q.b; segs.splice(m, 1); }
    }
    for (var i = 0; i < segs.length - 1; i++) {
      var A = segs[i], B = segs[i + 1];
      var gap = Math.hypot(B.a.x - A.b.x, B.a.y - A.b.y);
      if (gap < 0.01) continue;   // already joined
      var dax = A.b.x - A.a.x, day = A.b.y - A.a.y, la = Math.hypot(dax, day);
      var dbx = B.b.x - B.a.x, dby = B.b.y - B.a.y, lb = Math.hypot(dbx, dby);
      if (la < 1e-6 || lb < 1e-6) continue;
      var ux = dax / la, uy = day / la, vx = dbx / lb, vy = dby / lb, cross = ux * vy - uy * vx;
      if (Math.abs(cross) > 1e-3) {   // a bend: meet where the two shifted lines cross
        var t = ((B.a.x - A.a.x) * vy - (B.a.y - A.a.y) * vx) / (dax * vy - day * vx);
        var X = { x: A.a.x + dax * t, y: A.a.y + day * t };
        var ta = ((X.x - A.a.x) * ux + (X.y - A.a.y) * uy), tb = ((B.b.x - X.x) * vx + (B.b.y - X.y) * vy);
        if (ta > 0.01 && tb > 0.01 && Math.hypot(X.x - A.b.x, X.y - A.b.y) <= maxMove && Math.hypot(X.x - B.a.x, X.y - B.a.y) <= maxMove) { A.b = X; B.a = { x: X.x, y: X.y }; }
      } else if (ux * vx + uy * vy > 0) {   // the same direction, shifted sideways: a lane change at 45 degrees (v135), not a notch
        var side = Math.abs((B.a.x - A.b.x) * uy - (B.a.y - A.b.y) * ux), along = (B.a.x - A.b.x) * ux + (B.a.y - A.b.y) * uy;
        var back = Math.min(Math.max(side - along, 0), la * 0.45, lb * 0.45);
        if (back > 0.01) {
          A.b = { x: A.b.x - ux * back / 2, y: A.b.y - uy * back / 2 };
          B.a = { x: B.a.x + vx * back / 2, y: B.a.y + vy * back / 2 };
        }
      }
    }
  }

  /* v135: every piece of a drawn line runs at 0, 45 or 90 degrees, like a metro map. A piece left at any other angle (a lane change
     with no room, or two shifted pieces that could not meet cleanly) becomes one straight and one 45 degree piece, bent the way
     that turns least from the piece before it. */
  function octilinear(pts) {
    if (pts.length < 2) return pts;
    var out = [pts[0]], prevDir = null;
    for (var i = 1; i < pts.length; i++) {
      var a = out[out.length - 1], b = pts[i], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
      if (l < 1e-6) continue;
      var ang = Math.atan2(dy, dx) * 180 / Math.PI, r = ((ang % 45) + 45) % 45;
      if (Math.min(r, 45 - r) > 0.25) {
        var seg = routeSegment(a, b, prevDir, false, false);
        for (var k = 1; k < seg.length - 1; k++) out.push(seg[k]);
      }
      out.push(b);
      prevDir = unit(out[out.length - 2], b);
    }
    return mergeStraight(dedupe(out));
  }
  function mergeStraight(pts) {
    var out = [pts[0]];
    for (var i = 1; i < pts.length; i++) {
      var n = out.length;
      if (n >= 2) {
        var a = out[n - 2], b = out[n - 1], c = pts[i];
        var ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
        if (Math.abs(ux * vy - uy * vx) < 1e-4 * Math.hypot(ux, uy) * Math.hypot(vx, vy) && ux * vx + uy * vy > 0) { out[n - 1] = c; continue; }
      }
      out.push(pts[i]);
    }
    return out;
  }

  /* v152: the same, with the running distances worked out once per line (cum, from cumLengths): a binary search instead of walking the
     line from its start for every vehicle on every frame. */
  function cumLengths(pts) {
    var c = new Float64Array(pts.length); c[0] = 0;
    for (var i = 1; i < pts.length; i++) c[i] = c[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return c;
  }
  function pointAlongCum(pts, cum, d) {
    var n = pts.length; if (n === 1) return { x: pts[0].x, y: pts[0].y, ang: 0 };
    var lo = 0, hi = n - 1;
    if (d <= 0) hi = 1; else if (d >= cum[n - 1]) lo = n - 2;
    else { while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; } }
    var i = Math.min(lo, n - 2), l = cum[i + 1] - cum[i], t = l > 0 ? Math.max(0, Math.min(1, (d - cum[i]) / l)) : 0;
    return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t, ang: Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x) };
  }

  /* Point at distance d along a polyline, plus its heading. */
  function pointAlong(pts, d) {
    if (pts.length === 1) return { x: pts[0].x, y: pts[0].y, ang: 0 };
    var rem = d;
    for (var i = 0; i < pts.length - 1; i++) {
      var l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
      if (rem <= l || i === pts.length - 2) {
        var t = l > 0 ? Math.min(1, rem / l) : 0;
        return {
          x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
          y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
          ang: Math.atan2(pts[i + 1].y - pts[i].y, pts[i + 1].x - pts[i].x)
        };
      }
      rem -= l;
    }
    return { x: pts[0].x, y: pts[0].y, ang: 0 };
  }

  /* Distance from point to polyline. */
  function distToPath(pts, p) {
    var best = Infinity;
    for (var i = 0; i < pts.length - 1; i++) {
      var a = pts[i], b = pts[i + 1];
      var vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
      var t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2)) : 0;
      best = Math.min(best, Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t)));
    }
    return best;
  }

  var api = {
    routeSegment: routeSegment,
    buildBasePath: buildBasePath,
    buildSegments: buildSegments,
    layoutLines: layoutLines,
    pathLength: pathLength,
    pointAlong: pointAlong, cumLengths: cumLengths, pointAlongCum: pointAlongCum,
    distToPath: distToPath,
    unit: unit, _bundleSides: bundleSides
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TGRouting = api;
})(typeof window !== 'undefined' ? window : globalThis);
