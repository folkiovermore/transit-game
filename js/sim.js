/* Game rules and economy. Pure functions on a plain JSON state, no DOM.
 * All tuning numbers live in MODES and BAL so they are easy to change. */
(function (root) {
  'use strict';

  var MODES = {
    bus:   { name: 'Bus',   speed: 20, cap: 80,  trackKm: 80000,   platform: 8000,   vehicle: 120000,  vehicleDay: 250,  maintKmDay: 15,  minSpacingM: 40,   dwellMin: 0.6, catchM: 550, unlockPax: 0 },
    tram:  { name: 'Tram',  speed: 30, cap: 200, trackKm: 600000,  platform: 60000,  vehicle: 700000,  vehicleDay: 600,  maintKmDay: 120, minSpacingM: 100,  dwellMin: 0.8, catchM: 700, unlockPax: 15000 },
    rail:  { name: 'Rail',  speed: 80, cap: 600, trackKm: 1500000, platform: 250000, vehicle: 1800000, vehicleDay: 1400, maintKmDay: 300, minSpacingM: 400, dwellMin: 1.5, catchM: 2500, unlockPax: 100000 },
    metro: { name: 'Metro', speed: 55, cap: 800, trackKm: 3500000, platform: 500000, vehicle: 2500000, vehicleDay: 1800, maintKmDay: 500, minSpacingM: 300,  dwellMin: 1.0, catchM: 900, unlockPax: 300000 }
  };
  MODES.rail.name = 'Commuter rail';
  // v149: people get to rail stations by bike, car or feeder bus, not only on foot: reach 2.5 km for commuter rail (was 1.5), 5 km for
  // intercity (was 2.5) and 8 km for high-speed rail (was 3). On the day-1819 save riders went from 5.17M to 7.12M and profit from €505M to €586M a day.
  MODES.lightrail = { name: 'Light rail', speed: 40, cap: 400, trackKm: 1100000, platform: 150000, vehicle: 1400000, vehicleDay: 800, maintKmDay: 180, minSpacingM: 300, dwellMin: 0.9, catchM: 800, unlockPax: 50000 };
  MODES.intercity = { name: 'Intercity rail', speed: 160, cap: 700, trackKm: 1200000, platform: 800000, vehicle: 4000000, vehicleDay: 2500, maintKmDay: 100, minSpacingM: 8000, dwellMin: 4, catchM: 5000, unlockPax: 1500000 };
  MODES.ferry = { name: 'Ferry', speed: 25, cap: 300, trackKm: 150000, platform: 300000, vehicle: 1500000, vehicleDay: 700, maintKmDay: 20, minSpacingM: 500, dwellMin: 3, catchM: 4000, unlockPax: 40000 };
  MODES.coach = { name: 'Coach', speed: 70, cap: 50, trackKm: 120000, platform: 40000, vehicle: 260000, vehicleDay: 420, maintKmDay: 25, minSpacingM: 5000, dwellMin: 6, catchM: 1500, unlockPax: 75000 };
  // v93: high-speed rail (AVE, TGV, ICE, Eurostar): faster than intercity, stations far apart, dear to build
  MODES.hsr = { name: 'High-speed rail', speed: 250, cap: 420, trackKm: 2600000, platform: 1500000, vehicle: 8000000, vehicleDay: 4500, maintKmDay: 220, minSpacingM: 20000, dwellMin: 3, catchM: 8000, unlockPax: 2000000 };
  MODES.plane = { boardMin: 60, name: 'Plane', speed: 850, cap: 180, trackKm: 3000, platform: 20000000, platDay: 15000, vehicle: 15000000, vehicleDay: 60000, fareMult: 0.2, maintKmDay: 0, minSpacingM: 150000, dwellMin: 35, catchM: 25000, unlockPax: 3000000, straight: true };
  MODES.bus.vlen = 1.7; MODES.coach.vlen = 2.4; MODES.plane.vlen = 3.4; MODES.tram.vlen = 2.2; MODES.lightrail.vlen = 2.6; MODES.metro.vlen = 2.8; MODES.rail.vlen = 3.2; MODES.intercity.vlen = 3.6; MODES.hsr.vlen = 3.9; MODES.ferry.vlen = 2.4;
  /* v68: vehicle types. A whole line uses one type. k scales the vehicle price and its daily cost; len scales the drawing.
     The type marked base matches the old numbers, so existing lines are unchanged until you switch. */
  var TIERS = {
    bus: [{ name: 'Midibus', cap: 45, k: 0.7, len: 0.8 }, { name: 'Single-decker', cap: 80, k: 1, base: true }, { name: 'Double-decker', cap: 100, k: 1.3, len: 1.05 }, { name: 'Bendy bus', cap: 130, k: 1.5, len: 1.45 }, { name: 'Double bendy bus', cap: 180, k: 2, len: 1.9 }],
    coach: [{ name: 'Midi coach', cap: 35, k: 0.75, len: 0.8 }, { name: 'Coach', cap: 50, k: 1, base: true }, { name: 'Double-deck coach', cap: 80, k: 1.4, len: 1.05 }],
    tram: [{ name: 'Short tram (30 m)', cap: 150, k: 0.8, len: 0.8 }, { name: 'Tram (40 m)', cap: 200, k: 1, base: true }, { name: 'Long tram (55 m)', cap: 300, k: 1.4, len: 1.35 }, { name: 'Two coupled trams', cap: 400, k: 1.9, len: 1.8 }],
    lightrail: [{ name: '2 cars', cap: 260, k: 0.7, len: 0.7 }, { name: '3 cars', cap: 400, k: 1, base: true }, { name: '4 cars', cap: 530, k: 1.3, len: 1.3 }],
    metro: [{ name: '4 cars', cap: 550, k: 0.7, len: 0.7 }, { name: '6 cars', cap: 800, k: 1, base: true }, { name: '8 cars', cap: 1100, k: 1.35, len: 1.3 }, { name: '10 cars', cap: 1350, k: 1.65, len: 1.6 }],
    rail: [{ name: '3 cars', cap: 350, k: 0.6, len: 0.6 }, { name: '6 cars', cap: 600, k: 1, base: true }, { name: '8 cars', cap: 800, k: 1.3, len: 1.3 }, { name: '12 cars', cap: 1200, k: 1.9, len: 1.8 }],
    intercity: [{ name: '5 cars', cap: 400, k: 0.6, len: 0.65 }, { name: '9 cars', cap: 700, k: 1, base: true }, { name: '12 cars', cap: 900, k: 1.25, len: 1.3 }, { name: 'Double-deck pair', cap: 1100, k: 1.5, len: 1.6 }],
    ferry: [{ name: 'Water bus', cap: 100, k: 0.4, len: 0.6 }, { name: 'Passenger ferry', cap: 300, k: 1, base: true }, { name: 'Large ferry', cap: 800, k: 2, len: 1.4 }, { name: 'Cruise ferry', cap: 1800, k: 3.5, len: 1.9 }],
    hsr: [{ name: 'Short set (6 cars)', cap: 300, k: 0.8, len: 0.8 }, { name: 'Single set (AVE, ICE 3)', cap: 420, k: 1, base: true }, { name: 'Double-deck set (TGV Duplex)', cap: 510, k: 1.2 }, { name: 'Long set (Eurostar e320)', cap: 900, k: 1.9, len: 1.5 }, { name: 'Two double-deck sets', cap: 1020, k: 2.3, len: 1.8 }],
    plane: [{ name: 'Embraer E175', cap: 88, k: 0.55, len: 0.75 }, { name: '737-800 / A320', cap: 180, k: 1, base: true }, { name: '737 MAX 10 / A321neo', cap: 220, k: 1.15, len: 1.15 }, { name: 'A330 / 787', cap: 300, k: 1.7, len: 1.35 }, { name: 'A380', cap: 520, k: 2.7, len: 1.6 }]
  };
  function baseTier(mode) { var t = TIERS[mode] || []; for (var i = 0; i < t.length; i++) if (t[i].base) return i; return 0; }
  function tierOf(line) {
    var t = TIERS[line.mode];
    if (!t) return { name: MODES[line.mode].name, cap: MODES[line.mode].cap, k: 1, base: true };
    var i = line.tier === undefined ? baseTier(line.mode) : line.tier;
    return t[Math.max(0, Math.min(t.length - 1, i))];
  }
  function vehCap(line) { var m = MODES[line.mode], t = tierOf(line); return t.base ? m.cap : t.cap; }
  function vehPrice(line) { return MODES[line.mode].vehicle * tierOf(line).k; }
  function vehDay(line) { return MODES[line.mode].vehicleDay * tierOf(line).k; }
  /* Switches the whole fleet of a line to another type: buys the new vehicles and sells the old ones at half price. */
  function setTier(state, lineId, idx) {
    var line = lineById(state, lineId), t = line && TIERS[line.mode];
    if (!t || idx < 0 || idx >= t.length) return { ok: false, msg: 'No such vehicle type' };
    var cur = line.tier === undefined ? baseTier(line.mode) : line.tier;
    if (idx === cur) return { ok: false, msg: 'Already using that type' };
    var cost = tierSwitchCost(line, idx);
    if (cost > 0 && state.balance < cost) return { ok: false, msg: 'Need ' + fmtMoney(cost) };
    state.balance -= cost; line.tier = idx; delete line.hold; delete line.hl;
    return { ok: true, cost: cost };
  }
  function tierSwitchCost(line, idx) {
    var m = MODES[line.mode], t = TIERS[line.mode];
    return line.vehicles * (m.vehicle * t[idx].k - 0.5 * vehPrice(line));
  }

  var MODE_ORDER = ['bus', 'tram', 'lightrail', 'coach', 'rail', 'metro', 'intercity', 'hsr', 'ferry', 'plane'];

  var BAL = {
    startBalance: 3000000,
    stationCost: 20000,
    stationDay: 8,
    platformDay: 12,
    fareBase: 4,
    fareKm: 1.0,
    tripRate: 0.6,
    gravityM: 4000,
    peakShare: 0.35,
    peakHours: 3,
    operHours: 18,
    transferMin: 5,
    walkM: 500,          // v67: stops this close count as an interchange: people walk between them (v143: 500 m, was 350 m)
    walkSpeed: 80,       // metres a minute, about 5 km/h
    waitMin: 4,
    minStationGapM: 40,
    maxVehicles: 250,   // v96: was 150
    bankruptDays: 3,
    maxBlocks: 1500,
    growthCap: 2,              // a block can grow to this many times its size when it appeared (2 = doubles at most)
    growthServedBonus: 1.5,    // the ceiling is this much higher while a working stop is within reach
    longRate: 0.04,            // share of residents who make a long-distance trip each day
    longGravityM: 120000,      // how quickly long-distance demand falls off with distance
    longMinM: 25000,           // trips shorter than this are covered by the local model
    longCellM: 8000,
    airRate: 0.004,            // share of residents who take a flight each day (only counts places served by a plane line)
    airGravityM: 1500000,      // flights fall off with distance much more slowly than ground trips
    airMinM: 300000,           // closer than this, flying is not worth it
    airMetroM: 60000,          // how far around an airport counts as the place you are flying to
    maxDetour: 7,              // v141: a trip more than this many times slower than driving or flying is not made
    roadFactor: 1.25, carKmh: 85, carExtraMin: 30,   // driving: road distance is about 1.25x the straight line, plus parking and traffic
    flyKmh: 800, flyExtraMin: 240                     // flying: 4 hours door to door on top of the flight
  };

  var COLORS = ['#FFCB0D', '#E8472B', '#2A64B0', '#3DAA5B', '#F28A1E', '#9B5DE5', '#00BBF9', '#F15BB5'];
  // v77: more clearly different colours to choose from when a new line has to avoid the colours at its stops
  var MORE_COLORS = ['#FF6F61', '#B5E61D', '#06D6A0', '#C77DFF', '#FFD166', '#EF476F', '#118AB2', '#8D6E63', '#B0B7C3', '#00A896', '#FF9F1C'];

  /* Optional extensions (events, seasons, goals) plug in here; see js/goals.js. */
  var HOOKS = {};
  var NOFX = { demand: 1, cost: 1, fare: 1, cap: {}, strike: {}, closed: {}, spots: [] };
  function getFx(state) { return (HOOKS.fx && HOOKS.fx(state)) || NOFX; }

  /* ---------- helpers ---------- */
  function rng(state) {
    return function () {
      state.seed = (state.seed + 0x6D2B79F5) | 0;
      var t = Math.imul(state.seed ^ (state.seed >>> 15), 1 | state.seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { return Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r()); }

  function edgeLenPx(a, b) {
    var adx = Math.abs(b.x - a.x), ady = Math.abs(b.y - a.y);
    var dmin = Math.min(adx, ady), dmax = Math.max(adx, ady);
    return dmin * Math.SQRT2 + (dmax - dmin);
  }
  /* Metres per game pixel at a given y. The map is Web Mercator, so real distances shrink towards the poles. */
  function mScale(state, y) {
    if (!state.wsz) return state.mpp;
    var n = Math.PI * (1 - 2 * (state.wy0 + y) / state.wsz);
    return state.mpp * Math.cos(Math.atan(Math.sinh(n))) / state.cos0;
  }
  /* straight = true for planes: they fly in a straight line instead of bending at 45 degrees. */
  /* v112: the map wraps at 180°. Flights take the short way across it (Auckland – Santiago over the Pacific), and stops are kept on
     the one real copy of the world (x + the world x of the game's centre between 0 and the world width state.wsz). */
  function wrapDx(dx, w) { return w ? dx - w * Math.round(dx / w) : dx; }
  function worldX0(state) { return (state.center.lng + 180) / 360 * state.wsz; }
  function wrapX(state, x) {
    if (!state || !state.wsz || !state.center) return x;
    var w = state.wsz, X = x + worldX0(state);
    return x - w * Math.floor(X / w);
  }
  function edgeLenFor(a, b, straight, w) { return straight ? Math.hypot(wrapDx(b.x - a.x, w), b.y - a.y) : edgeLenPx(a, b); }
  function edgeM(state, a, b, straight) { return edgeLenFor(a, b, straight, state.wsz) * mScale(state, (a.y + b.y) / 2); }
  function stationMap(state) {
    var m = new Map();
    state.stations.forEach(function (s) { m.set(s.id, s); });
    return m;
  }
  function lineLenPx(state, line, sMap) {
    sMap = sMap || stationMap(state);
    var s = 0;
    for (var i = 0; i < line.stations.length - 1; i++) s += edgeLenFor(sMap.get(line.stations[i]), sMap.get(line.stations[i + 1]), MODES[line.mode].straight, state.wsz);
    return s;
  }
  function lineLenM(state, line, sMap) {
    sMap = sMap || stationMap(state);
    var s = 0;
    for (var i = 0; i < line.stations.length - 1; i++) s += edgeM(state, sMap.get(line.stations[i]), sMap.get(line.stations[i + 1]), MODES[line.mode].straight);
    return s;
  }
  function roundTripHours(state, line, sMap) {
    var m = MODES[line.mode];
    var km = lineLenM(state, line, sMap) / 1000;
    return Math.max(0.05, 2 * km / m.speed + 2 * line.stations.length * m.dwellMin / 60);
  }
  function peakCapacity(state, line, sMap) {
    var m = MODES[line.mode];
    return line.vehicles * vehCap(line) * BAL.peakHours / roundTripHours(state, line, sMap);
  }

  /* ---------- state ---------- */
  function newState(center, mpp, seed, blocks, world) {
    var st = {
      v: 1, seed: seed | 0, day: 1, balance: BAL.startBalance, lifetimePax: 0, negDays: 0, over: false,
      center: center, mpp: mpp, nextId: 1,
      stations: [], lines: [], blocks: [], stats: null, history: [], source: 'generated', chunks: {},
      gv: 2   // growth ceiling in force from the start (older saves have no gv and are converted on the first day)
    };
    if (world) { st.wy0 = world.wy0; st.wsz = world.wsz; st.cos0 = Math.cos(center.lat * Math.PI / 180); st.popScale = world.popScale; st.jobScale = world.jobScale; }
    if (blocks && blocks.length) { st.blocks = blocks.slice(); st.source = 'osm'; }
    else genBlocks(st, 70);
    st.stats = computeNetwork(st);
    return st;
  }

  /* Homes and jobs. Jobs cluster in the middle, homes spread outwards. */
  function genBlocks(state, count) {
    var r = rng(state);
    var sigma = 1400 / state.mpp;
    for (var i = 0; i < count; i++) {
      var ang = r() * Math.PI * 2;
      var dist = Math.abs(gauss(r)) * sigma;
      var core = Math.exp(-dist / sigma);
      state.blocks.push({
        x: Math.cos(ang) * dist, y: Math.sin(ang) * dist,
        pop: Math.round(60 + r() * 220 * (0.4 + 0.6 * (1 - core * 0.4))),
        jobs: Math.round(15 + r() * 160 * (0.3 + 1.7 * core))
      });
    }
  }

  function reachList(state, sMap, onlyLine, groundOnly) {
    sMap = sMap || stationMap(state);
    var best = new Map(), fx = getFx(state);
    state.lines.forEach(function (L) {
      if (L.stations.length < 2 || (onlyLine !== undefined && L.id !== onlyLine) || fx.strike[L.id]) return;
      if (groundOnly && MODES[L.mode].straight) return;   // v71: an airport's 25 km pull is for flights only
      var cm = MODES[L.mode].catchM;
      L.stations.forEach(function (id) { if (fx.closed[id]) return; if (!best.has(id) || best.get(id) < cm) best.set(id, cm); });
    });
    var out = [];
    best.forEach(function (cm, id) { var s = sMap.get(id); if (s) out.push({ id: id, x: s.x, y: s.y, r: cm / mScale(state, s.y) }); });
    return out;
  }
  /* v114: a grid over the reach list (built once per list, kept on it), so finding a block's nearest stop looks at the stops around it
     instead of every stop: about 170 million checks a day became a few million on the day-1437 save. Stops with a reach wider than
     a grid cell (airports, 25 km) are kept in a short list that is always checked. */
  function reachIndex(reach) {
    if (reach._idx) return reach._idx;
    var big = [], small = [], maxR = 0;
    reach.forEach(function (R) { if (R.r > 2000) big.push(R); else { small.push(R); if (R.r > maxR) maxR = R.r; } });
    var cell = Math.max(64, maxR), grid = new Map();
    small.forEach(function (R) {
      var k = Math.floor(R.x / cell) + ',' + Math.floor(R.y / cell), a = grid.get(k);
      if (!a) grid.set(k, a = []);
      a.push(R);
    });
    var idx = { cell: cell, grid: grid, big: big };
    try { Object.defineProperty(reach, '_idx', { value: idx, enumerable: false }); } catch (e) { reach._idx = idx; }
    return idx;
  }
  function nearestReach(b, reach) {
    var best = null, bd = Infinity, bxx = b.x, byy = b.y;
    function test(R) {
      var dx = bxx - R.x, dy = byy - R.y;
      if (dx > R.r || dx < -R.r || dy > R.r || dy < -R.r) return;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d <= R.r && (d < bd || (d === bd && best !== null && R._o < bestO))) { bd = d; best = R.id; bestO = R._o; }
    }
    var bestO = 0;
    if (reach.length < 40) { for (var i = 0; i < reach.length; i++) { reach[i]._o = i; test(reach[i]); } return best; }
    var I = reachIndex(reach);
    if (reach[0]._o === undefined) reach.forEach(function (R, j) { R._o = j; });   // list order breaks ties, as the plain loop did
    for (var j = 0; j < I.big.length; j++) test(I.big[j]);
    var cx = Math.floor(bxx / I.cell), cy = Math.floor(byy / I.cell);
    for (var gx = cx - 1; gx <= cx + 1; gx++) for (var gy = cy - 1; gy <= cy + 1; gy++) {
      var a = I.grid.get(gx + ',' + gy); if (!a) continue;
      for (var k = 0; k < a.length; k++) test(a[k]);
    }
    return best;
  }

  /* v67: pairs of stops on working lines that are close enough to walk between (and are not the same stop).
     Returns [{ a, b, m }] with the walking distance in metres. */
  function walkLinks(state, sMap, lines) {
    if (!(BAL.walkM > 0)) return [];
    sMap = sMap || stationMap(state);
    lines = lines || state.lines.filter(function (L) { return L.stations.length >= 2; });
    var on = {}, ids = [];
    var lof = {};
    lines.forEach(function (L) { L.stations.forEach(function (id) { if (!on[id]) { on[id] = 1; ids.push(id); } (lof[id] || (lof[id] = {}))[L.id] = 1; }); });
    function share(a, b) { for (var k in lof[a]) if (lof[b][k]) return true; return false; }   // stops on the same line are already joined by it
    var grid = new Map(), out = [];
    ids.forEach(function (id) {
      var st = sMap.get(id); if (!st) return;
      var cell = BAL.walkM / mScale(state, st.y), k = Math.floor(st.x / cell) + ',' + Math.floor(st.y / cell);
      (grid.get(k) || grid.set(k, []).get(k)).push(st);
    });
    ids.forEach(function (id) {
      var a = sMap.get(id); if (!a) return;
      var cell = BAL.walkM / mScale(state, a.y), cx = Math.floor(a.x / cell), cy = Math.floor(a.y / cell);
      for (var gx = cx - 1; gx <= cx + 1; gx++) for (var gy = cy - 1; gy <= cy + 1; gy++) {
        var list = grid.get(gx + ',' + gy); if (!list) continue;
        list.forEach(function (b) {
          if (b.id <= a.id || share(a.id, b.id)) return;
          var d = Math.hypot(a.x - b.x, a.y - b.y) * mScale(state, (a.y + b.y) / 2);
          if (d <= BAL.walkM) out.push({ a: a.id, b: b.id, m: Math.round(d) });
        });
      }
    });
    return out;
  }

  /* v168: an address book of the homes and jobs: which blocks lie in which square of 512 px, so questions about one place look at the squares
     around it and not at every block in the world. Kept as long as the list of blocks is the same one; new blocks are added at the next question. */
  var IDX_C = 512, blockIdx = { list: null, n: 0, cells: null };
  function blockIndex(state) {
    var I = blockIdx, bl = state.blocks;
    if (I.list !== bl || bl.length < I.n) { I.list = bl; I.n = 0; I.cells = new Map(); }
    for (; I.n < bl.length; I.n++) {
      var b = bl[I.n], k = Math.floor(b.x / IDX_C) * 1e6 + Math.floor(b.y / IDX_C), a = I.cells.get(k);
      if (a) a.push(b); else I.cells.set(k, [b]);
    }
    return I.cells;
  }
  function blocksAround(state, spots) {   // the blocks in every square that one of the circles { x, y, r } touches, each once
    var cells = blockIndex(state), seen = new Set(), out = [];
    spots.forEach(function (q) {
      var x1 = Math.floor((q.x + q.r) / IDX_C), y1 = Math.floor((q.y + q.r) / IDX_C);
      for (var gx = Math.floor((q.x - q.r) / IDX_C); gx <= x1; gx++) for (var gy = Math.floor((q.y - q.r) / IDX_C); gy <= y1; gy++) {
        var k = gx * 1e6 + gy; if (seen.has(k)) continue; seen.add(k);
        var a = cells.get(k); if (a) for (var i = 0; i < a.length; i++) out.push(a[i]);
      }
    });
    return out;
  }
  function lineReach(state, lineId) {   // residents and jobs near one line's stops (what coverage(state, lineId) says for them)
    var reach = reachList(state, null, lineId), c = { popReached: 0, jobsReached: 0 };
    blocksAround(state, reach).forEach(function (b) { if (nearestReach(b, reach) !== null) { c.popReached += b.pop; c.jobsReached += b.jobs; } });
    return c;
  }

  /* How much of the population and the jobs lie within walking distance of a stop on a working line. */
  function coverage(state, onlyLine) {
    var reach = reachList(state, null, onlyLine), c = { pop: 0, popReached: 0, jobs: 0, jobsReached: 0 };
    state.blocks.forEach(function (b) {
      c.pop += b.pop; c.jobs += b.jobs;
      if (nearestReach(b, reach) !== null) { c.popReached += b.pop; c.jobsReached += b.jobs; }
    });
    return c;
  }

  /* ---------- the daily network calculation ---------- */
  var MIN_OD_TRIPS = 0.01, LONG_CUT = 10, netCache = null, FULL_EVERY = 5;   // v153: a full calculation at least every 5 days
  function netSig(state, fx, lines, sMap) {   // everything the trips and routes depend on, but not vehicles or vehicle types
    var parts = [state.blocks.length, state.wsz, JSON.stringify(fx.spots || []), Object.keys(fx.closed || {}).sort().join(','), Object.keys(fx.strike || {}).sort().join(',')];
    var seen = {};
    lines.forEach(function (L) {
      parts.push(L.id + ':' + L.mode + ':' + L.stations.join(','));
      L.stations.forEach(function (id) { if (seen[id]) return; seen[id] = 1; var q = sMap.get(id); if (q) parts.push(id + '@' + Math.round(q.x * 10) + ',' + Math.round(q.y * 10)); });
    });
    // v153: the day, the season's demand and the slow daily growth of homes are left out: on the days in between full calculations (FULL_EVERY)
    // the routes are reused and the trips scaled by the demand (see computeNetwork)
    return parts.join('|');
  }
  /* v198: the day's calculation, written again: the same trips, routes, riders and money as before (checked on three saves, equal to 9 digits or more), about 4 times
     faster (13.1 s -> 2.7 s on the day-3089 save, 68 s -> 10 s on a world twice as big) and with far less memory. What changed:
     - The trips from one stop are worked out in one row of numbers and sent on their way at once. There was a list of all pairs of stops (2.8 million) first.
     - Everyone leaving from one stop shares a tree of quickest routes, so riders, crowding and money are added up along its branches. There was a list of steps for each
       of 867,000 pairs.
     - Distances use 1/cosh from two numbers kept per stop, instead of a sine and a logarithm each time; e^-x for everyday trips comes from a table (exact to a billionth). */
  function nearestAll(state, blocks, ground, all) {   // for every block: the nearest stop on the ground, and with flights; as places in the list all (-1 = none)
    var N = all.length, gi = new Map(), rG = new Float64Array(N), C = 512, cells = new Map(), n = blocks.length, G = new Int32Array(n), A = new Int32Array(n);
    ground.forEach(function (R) { gi.set(R.id, R.r); });
    all.forEach(function (R, i) { rG[i] = gi.has(R.id) ? gi.get(R.id) : -1; var x1 = Math.floor((R.x + R.r) / C), y1 = Math.floor((R.y + R.r) / C); for (var x = Math.floor((R.x - R.r) / C); x <= x1; x++) for (var y = Math.floor((R.y - R.r) / C); y <= y1; y++) { var k = x * 1e6 + y, l = cells.get(k); if (l) l.push(i); else cells.set(k, [i]); } });
    var X = new Float64Array(N), Y = new Float64Array(N), RA = new Float64Array(N); all.forEach(function (R, i) { X[i] = R.x; Y[i] = R.y; RA[i] = R.r * R.r; if (rG[i] >= 0) rG[i] *= rG[i]; });
    var lk = NaN, list = null;
    for (var i = 0; i < n; i++) {
      var b = blocks[i], bx = b.x, by = b.y, k = Math.floor(bx / C) * 1e6 + Math.floor(by / C), g = -1, a = -1, dg = Infinity, da = Infinity;
      if (k !== lk) { lk = k; list = cells.get(k); }
      if (list) for (var j = 0; j < list.length; j++) { var q = list[j], dx = bx - X[q], dy = by - Y[q], d = dx * dx + dy * dy; if (d <= RA[q] && d < da) { da = d; a = q; } if (d <= rG[q] && d < dg) { dg = d; g = q; } }
      G[i] = g; A[i] = a;
    }
    return { g: G, a: A };
  }
  function computeNetwork(state) {
    var sMap = stationMap(state), fx = getFx(state), reach = reachList(state, sMap);
    var lines = state.lines.filter(function (L) { return L.stations.length >= 2 && !fx.strike[L.id]; });
    var blocks = state.blocks, NB = blocks.length, sig = netSig(state, fx, lines, sMap), dk = 1, i, j, k, p;
    var lineIx = new Map(), NLn = lines.length, cap = new Float64Array(NLn), lenKm = new Float64Array(NLn);
    lines.forEach(function (L, ix) { lineIx.set(L.id, ix); cap[ix] = peakCapacity(state, L, sMap) * (fx.cap[L.id] || 1); lenKm[ix] = lineLenM(state, L, sMap) / 1000; });
    var C = netCache && netCache.sig === sig && state.day >= netCache.day && state.day - netCache.day < FULL_EVERY && netCache.demand > 0 ? netCache : null;
    if (C) { dk = fx.demand / C.demand; if (C.day !== state.day && C.reachPop > 0) { var rp = 0; for (i = 0; i < NB; i++) if (C.served[i]) rp += blocks[i].pop; C.gk = rp / C.reachPop; dk *= C.gk; } }
    else {
      var nodes = [], nodeIdx = new Map(), atStation = new Map(), adj = [], E = { line: [], seg: [], dir: [], km: [], kf: [], key: [] };
      var node = function (sid, ix) { var kk = sid * 4096 + ix, n = nodeIdx.get(kk); if (n === undefined) { n = nodes.length; nodeIdx.set(kk, n); nodes.push(sid); adj.push([]); if (!atStation.has(sid)) atStation.set(sid, []); atStation.get(sid).push(n); } return n; };
      var nseg = 0;
      lines.forEach(function (L, ix) {
        var m = MODES[L.mode], fm = m.fareMult || 1, q;
        for (q = 0; q < L.stations.length; q++) node(L.stations[q], ix);
        for (q = 0; q < L.stations.length - 1; q++) {
          var a = sMap.get(L.stations[q]), b = sMap.get(L.stations[q + 1]), km = edgeM(state, a, b, m.straight) / 1000, w = km / m.speed * 60 + m.dwellMin + (m.boardMin || 0), na = node(a.id, ix), nb = node(b.id, ix);
          for (var d = 0; d < 2; d++) { var e = E.line.length; E.line.push(ix); E.seg.push(nseg); E.dir.push(d); E.kf.push(km * fm); if (d) adj[nb].push(na, w, e); else adj[na].push(nb, w, e); }
          E.key.push(L.id + ':' + q); nseg++;
        }
      });
      atStation.forEach(function (l) { l.forEach(function (x) { l.forEach(function (y) { if (x !== y) adj[x].push(y, BAL.transferMin, -1); }); }); });
      var walks = walkLinks(state, sMap, lines);
      walks.forEach(function (wl) {
        if (fx.closed[wl.a] || fx.closed[wl.b]) return;
        var A = atStation.get(wl.a) || [], B = atStation.get(wl.b) || [], w = BAL.transferMin + wl.m / BAL.walkSpeed;
        A.forEach(function (x) { B.forEach(function (y) { adj[x].push(y, w, -1); adj[y].push(x, w, -1); }); });
      });
      var NN = nodes.length, aS = new Int32Array(NN + 1), tot = 0; for (i = 0; i < NN; i++) { aS[i] = tot; tot += adj[i].length / 3; } aS[NN] = tot;
      var aT = new Int32Array(tot), aW = new Float64Array(tot), aE = new Int32Array(tot); for (i = 0, k = 0; i < NN; i++) for (j = 0; j < adj[i].length; j += 3, k++) { aT[k] = adj[i][j]; aW[k] = adj[i][j + 1]; aE[k] = adj[i][j + 2]; }
      var eL = Int32Array.from(E.line), eS = Int32Array.from(E.seg), eD = Int32Array.from(E.dir), eK = Float64Array.from(E.kf);

      var near = nearestAll(state, blocks, reachList(state, sMap, undefined, true), reach), hG = near.g, hA = near.a, NS = reach.length;
      var served = new Uint8Array(NB), cov = { pop: 0, jobs: 0, popReached: 0, jobsReached: 0, n: NB }, reachPop = 0, nearBy = {};
      var spots = fx.spots.map(function (sp) { return { sp: sp, r: sp.r / mScale(state, sp.y) * 1.05 }; });
      var nPop = new Float64Array(NS), nJob = new Float64Array(NS), popA = new Float64Array(NS), attrA = new Float64Array(NS), hasA = new Uint8Array(NS);
      var D0c = BAL.gravityM / state.mpp, CELL = D0c * 1.5, MC = Math.max(1, D0c * 0.12), jAgg = new Map(), hAgg = new Map(), potential = 0, cellPx = BAL.longCellM / state.mpp, cells = new Map(), cellPx4 = cellPx * 4, cells4 = new Map();
      var jx = [], jy = [], jw = [], js = [], hx = [], hy = [], ht = [], hs = [], TRD = BAL.tripRate * fx.demand, lf = NaN, fc = null, lf4 = NaN, fc4 = null;
      for (i = 0; i < NB; i++) {
        var b = blocks[i], pop = b.pop, jobs = b.jobs, g = hG[i], a = hA[i], sm = 1, x = b.x, y = b.y;
        for (j = 0; j < spots.length; j++) { var Q = spots[j], sp = Q.sp; if (x - sp.x > Q.r || sp.x - x > Q.r || y - sp.y > Q.r || sp.y - y > Q.r) continue; if (Math.hypot(x - sp.x, y - sp.y) * mScale(state, y) <= sp.r) sm = Math.max(sm, sp.mult); }
        cov.pop += pop; cov.jobs += jobs;
        var at = jobs + 0.3 * pop;
        if (a >= 0) { served[i] = 1; cov.popReached += pop; cov.jobsReached += jobs; reachPop += pop; popA[a] += pop; attrA[a] += at; hasA[a] = 1; }
        if (g >= 0) { nPop[g] += pop; nJob[g] += jobs; }
        var fk = Math.floor(x / cellPx) * 67108864 + Math.floor(y / cellPx); if (fk !== lf) { lf = fk; fc = cells.get(fk); if (!fc) cells.set(fk, fc = { x: 0, y: 0, w: 0 }); } fc.x += x * at; fc.y += y * at; fc.w += at;
        fk = Math.floor(x / cellPx4) * 67108864 + Math.floor(y / cellPx4); if (fk !== lf4) { lf4 = fk; fc4 = cells4.get(fk); if (!fc4) cells4.set(fk, fc4 = { x: 0, y: 0, w: 0 }); } fc4.x += x * at; fc4.y += y * at; fc4.w += at;
        var k1 = ((Math.floor(x / MC) + 200000) * 400009 + (Math.floor(y / MC) + 200000)) * (NS + 1) + g + 1, w1 = jobs * sm, t1 = pop * TRD * sm, z;
        if (w1 > 0) { z = jAgg.get(k1); if (z === undefined) { jAgg.set(k1, z = jx.length); jx.push(0); jy.push(0); jw.push(0); js.push(g); } jx[z] += x * w1; jy[z] += y * w1; jw[z] += w1; }
        potential += t1; if (g < 0) continue;
        z = hAgg.get(k1); if (z === undefined) { hAgg.set(k1, z = hx.length); hx.push(0); hy.push(0); ht.push(0); hs.push(g); } hx[z] += x * t1; hy[z] += y * t1; ht[z] += t1;
      }
      for (i = 0; i < NS; i++) if (nPop[i] || nJob[i]) nearBy[reach[i].id] = [nPop[i], nJob[i]];
      // jobs in squares, next to each other in memory
      var NJ = jx.length, jc = new Map(), jl = []; for (i = 0; i < NJ; i++) { jx[i] /= jw[i]; jy[i] /= jw[i]; k = (Math.floor(jx[i] / CELL) + 200000) * 400009 + Math.floor(jy[i] / CELL) + 200000; z = jc.get(k); if (z) z.push(i); else { jc.set(k, z = [i]); jl.push(k); } }
      var gx0 = new Float64Array(NJ), gy0 = new Float64Array(NJ), gw0 = new Float64Array(NJ), gs0 = new Int32Array(NJ), gp = new Map(), q0 = 0;
      jl.forEach(function (kk) { var l = jc.get(kk), st = q0; for (var u = 0; u < l.length; u++, q0++) { gx0[q0] = jx[l[u]]; gy0[q0] = jy[l[u]]; gw0[q0] = jw[l[u]]; gs0[q0] = js[l[u]]; } gp.set(kk, st * 2097152 + q0); });
      var homesOf = []; for (i = 0; i < NS; i++) homesOf.push([]); for (i = 0; i < hx.length; i++) if (ht[i] > 0) homesOf[hs[i]].push(i);

      // metres per pixel halfway between two points, without any sine or logarithm: 1/cosh((na+nb)/2) from e^(na/2) and e^(nb/2)
      var W = state.wsz, KM = W ? state.mpp / state.cos0 * 2 : state.mpp, half = function (yy) { return W ? Math.exp(Math.PI * (1 - 2 * (state.wy0 + yy) / W) / 2) : 1; };
      var SX = new Float64Array(NS), SY = new Float64Array(NS), SH = new Float64Array(NS); for (i = 0; i < NS; i++) { SX[i] = reach[i].x; SY[i] = reach[i].y; SH[i] = half(SY[i]); }
      function flat(cm) { var l = []; cm.forEach(function (c) { if (c.w > 0) l.push([c.x / c.w, c.y / c.w, c.w]); }); l.sort(function (u, v) { return u[0] - v[0]; }); var n = l.length, o = { n: n, x: new Float64Array(n), y: new Float64Array(n), w: new Float64Array(n), h: new Float64Array(n) }; for (var u = 0; u < n; u++) { o.x[u] = l[u][0]; o.y[u] = l[u][1]; o.w[u] = l[u][2]; o.h[u] = half(o.y[u]); } return o; }
      function lower(arr, v) { var lo = 0, hi = arr.length; while (lo < hi) { var mid = (lo + hi) >> 1; if (arr[mid] < v) lo = mid + 1; else hi = mid; } return lo; }
      function dist(ax, ay, ah, bx, by, bh) { var dx = ax - bx, dy = ay - by, e; if (!W) return Math.sqrt(dx * dx + dy * dy) * KM; if (dx > W / 2 || dx < -W / 2) dx -= W * Math.round(dx / W); e = ah * bh; return Math.sqrt(dx * dx + dy * dy) * KM / (e + 1 / e); }
      var F = flat(cells), F4 = flat(cells4), nA = 0; for (i = 0; i < NS; i++) { if (hasA[i]) nA++; }
      var air = [], airAt = [], airSet = new Set(); lines.forEach(function (L) { if (MODES[L.mode].straight) L.stations.forEach(function (sid) { airSet.add(sid); }); });
      if (airSet.size >= 2) for (i = 0; i < NS; i++) if (airSet.has(reach[i].id)) { var sw = 0; for (j = 0; j < F4.n; j++) if (dist(SX[i], SY[i], SH[i], F4.x[j], F4.y[j], F4.h[j]) <= BAL.airMetroM) sw += F4.w[j]; if (sw > 0) { air.push(i); airAt.push(sw); } }
      var row = new Float64Array(NS), acc = new Float64Array(NS), touched = new Int32Array(NS), trees = [], flow = new Float64Array(nseg * 2);
      var dT = new Float64Array(NN), pv = new Int32Array(NN), pe = new Int32Array(NN), done = new Uint8Array(NN), ord = new Int32Array(NN), mark = new Int32Array(NN), nt = new Float64Array(NN), rides = new Int32Array(NN), hk = new Float64Array(tot + NN), hv = new Int32Array(tot + NN), hn = 0;
      var eq, ei, ET = new Float64Array(6145); for (i = 0; i < 6145; i++) ET[i] = Math.exp(-i / 512); var LG = BAL.longGravityM, AG = BAL.airGravityM;
      for (var so = 0; so < NS; so++) {   // one stop after another: everyday trips, long trips, flights, the quickest routes, and the trips put on them
        var HL = homesOf[so], any = false; row.fill(0);
        for (var hh = 0; hh < HL.length; hh++) {
          var h = HL[hh], trips = ht[h], px = hx[h] / trips, py = hy[h] / trips, inv = mScale(state, py) / BAL.gravityM, cx = Math.floor(px / CELL), cy = Math.floor(py / CELL), wsum = 0, ntc = 0;
          for (var gx = cx - 4; gx <= cx + 4; gx++) { var ex = gx * CELL > px ? gx * CELL - px : ((gx + 1) * CELL < px ? px - (gx + 1) * CELL : 0); for (var gy = cy - 4; gy <= cy + 4; gy++) {
            var ey = gy * CELL > py ? gy * CELL - py : ((gy + 1) * CELL < py ? py - (gy + 1) * CELL : 0); if ((ex * ex + ey * ey) * inv * inv > 36) continue;
            var rg = gp.get((gx + 200000) * 400009 + gy + 200000); if (rg === undefined) continue;
            for (var u = Math.floor(rg / 2097152), ue = rg % 2097152; u < ue; u++) { var qx = px - gx0[u], qy = py - gy0[u], wv = gw0[u] * (eq = Math.sqrt(qx * qx + qy * qy) * inv * 512, eq < 6143 ? (ei = eq | 0, (eq = (eq - ei) / 512, ET[ei] * (1 - eq * (1 - eq / 2)))) : 0), si = gs0[u]; wsum += wv; if (si >= 0 && si !== so) { if (acc[si] === 0) touched[ntc++] = si; acc[si] += wv; } }
          } }
          if (wsum > 0) { any = true; for (u = 0; u < ntc; u++) { row[touched[u]] += acc[touched[u]] * trips / wsum; acc[touched[u]] = 0; } }
        }
        if (hasA[so] && nA >= 2) {
          var ax = SX[so], ay = SY[so], ah = SH[so], cut = LONG_CUT * LG / mScale(state, ay) * 1.2, Z = 0, d2;
          for (u = lower(F.x, ax - cut), ue = F.n; u < ue && F.x[u] <= ax + cut; u++) { if (F.y[u] - ay > cut || ay - F.y[u] > cut) continue; d2 = dist(ax, ay, ah, F.x[u], F.y[u], F.h[u]); if (d2 >= BAL.longMinM) Z += F.w[u] * Math.exp(-d2 / LG); }
          if (Z > 0) { var ltr = popA[so] * BAL.longRate * fx.demand / Z; if (ltr > 0) { any = true; for (j = 0; j < NS; j++) { if (!hasA[j] || j === so) continue; var ddx = SX[j] - ax, ddy = SY[j] - ay; if (ddy > cut || ddy < -cut) continue; if (ddx > cut || ddx < -cut) { ddx = wrapDx(ddx, W); if (ddx > cut || ddx < -cut) continue; } d2 = dist(ax, ay, ah, SX[j], SY[j], SH[j]); if (d2 >= BAL.longMinM) row[j] += ltr * attrA[j] * Math.exp(-d2 / LG); } } }
          if (air.length >= 2) { Z = 0; for (u = 0; u < F4.n; u++) { d2 = dist(ax, ay, ah, F4.x[u], F4.y[u], F4.h[u]); if (d2 >= BAL.airMinM) Z += F4.w[u] * Math.exp(-d2 / AG); } if (Z > 0) { var atr = popA[so] * BAL.airRate * fx.demand / Z; for (u = 0; u < air.length; u++) { j = air[u]; if (j === so) continue; d2 = dist(ax, ay, ah, SX[j], SY[j], SH[j]); if (d2 >= BAL.airMinM) { row[j] += atr * airAt[u] * Math.exp(-d2 / AG); any = true; } } } }
        }
        if (!any) continue;
        // quickest routes from here (same order as before for equal times: time, then node)
        dT.fill(Infinity); done.fill(0); hn = 0; var on = 0, st0 = atStation.get(reach[so].id) || [];
        for (u = 0; u < st0.length; u++) { dT[st0[u]] = BAL.waitMin; pv[st0[u]] = -1; pe[st0[u]] = -1; push(BAL.waitMin, st0[u]); }
        while (hn) { var du = hk[0], v = pop1(); if (done[v] || du > dT[v]) continue; done[v] = 1; rides[v] = pv[v] < 0 ? 0 : rides[pv[v]] + (pe[v] >= 0 ? 1 : 0); ord[on++] = v; for (u = aS[v]; u < aS[v + 1]; u++) { var nd = du + aW[u], to = aT[u]; if (nd < dT[to]) { dT[to] = nd; pv[to] = v; pe[to] = aE[u]; push(nd, to); } } }
        nt.fill(0); mark.fill(0); var cnt = 0;
        for (j = 0; j < NS; j++) {
          if (row[j] < MIN_OD_TRIPS) continue; var l2 = atStation.get(reach[j].id), bn = -1, bd = Infinity; if (!l2) continue; for (u = 0; u < l2.length; u++) if (dT[l2[u]] < bd) { bd = dT[l2[u]]; bn = l2[u]; }
          if (bn < 0) continue; var dk1 = dist(SX[so], SY[so], SH[so], SX[j], SY[j], SH[j]) / 1000, ref = Math.min(dk1 * BAL.roadFactor / BAL.carKmh * 60 + BAL.carExtraMin, BAL.flyExtraMin + dk1 / BAL.flyKmh * 60);
          if (bd + 2 * BAL.waitMin > BAL.maxDetour * ref || !rides[bn]) continue;
          nt[bn] = row[j]; for (var c = bn; c >= 0 && !mark[c]; c = pv[c]) { mark[c] = 1; cnt++; }
        }
        // the part of the tree that is used: per place its stop (n), the place before it (p), the ride to it (e, -1 = a change or a walk) and the trips that end there (t)
        if (cnt) { var tr = { so: reach[so].id, n: new Int32Array(cnt), p: new Int32Array(cnt), e: new Int32Array(cnt), t: new Float64Array(cnt) }, m2 = 0; for (u = 0; u < on; u++) { v = ord[u]; if (!mark[v]) continue; mark[v] = ++m2; tr.n[m2 - 1] = nodes[v]; tr.p[m2 - 1] = pv[v] < 0 ? -1 : mark[pv[v]] - 1; tr.e[m2 - 1] = pe[v]; nt[v] && (tr.t[m2 - 1] = nt[v]); }
          var sub = tr.t.slice(); for (p = cnt - 1; p > 0; p--) { if (tr.p[p] < 0) continue; if (tr.e[p] >= 0) flow[eS[tr.e[p]] * 2 + eD[tr.e[p]]] += sub[p]; sub[tr.p[p]] += sub[p]; } trees.push(tr); }
      }
      function push(key, vv) { var ii = hn++; while (ii > 0) { var pi = (ii - 1) >> 1; if (!(key < hk[pi] || (key === hk[pi] && vv < hv[pi]))) break; hk[ii] = hk[pi]; hv[ii] = hv[pi]; ii = pi; } hk[ii] = key; hv[ii] = vv; }
      function pop1() { var top = hv[0]; hn--; if (hn) { var lk = hk[hn], lv = hv[hn], ii = 0; for (;;) { var l = 2 * ii + 1, r = l + 1, ck = lk, cv = lv, cc = -1; if (l < hn && (hk[l] < ck || (hk[l] === ck && hv[l] < cv))) { cc = l; ck = hk[l]; cv = hv[l]; } if (r < hn && (hk[r] < ck || (hk[r] === ck && hv[r] < cv))) cc = r; if (cc < 0) break; hk[ii] = hk[cc]; hv[ii] = hv[cc]; ii = cc; } hk[ii] = lk; hv[ii] = lv; } return top; }
      C = netCache = { sig: sig, day: state.day, demand: fx.demand, reachPop: reachPop, gk: 1, walks: walks, potential: potential, served: served, cov: cov, near: nearBy, trees: trees, flow: flow, eL: eL, eS: eS, eD: eD, eK: eK, segKey: E.key, segLine: Int32Array.from(E.line.filter(function (x0, ii) { return !(ii & 1); })) };
    }
    var eL2 = C.eL, eS2 = C.eS, eK2 = C.eK, NSg = C.segKey.length, ratio = new Float64Array(NSg), inv1 = new Float64Array(NSg), edgeLoad = {}, load = new Float64Array(NLn), revL = new Float64Array(NLn), ridL = new Float64Array(NLn);
    for (i = 0; i < NSg; i++) { var f0 = C.flow[2 * i], f1 = C.flow[2 * i + 1]; inv1[i] = 1; if (!(f0 > 0 || f1 > 0)) continue; var li = C.segLine[i], r0 = cap[li] > 0 ? Math.max(f0, f1) * dk * BAL.peakShare / cap[li] : 99; ratio[i] = r0; inv1[i] = r0 > 1 ? 1 / r0 : 1; edgeLoad[C.segKey[i]] = r0; if (r0 > load[li]) load[li] = r0; }
    var stats = { lines: {}, riders: 0, revenue: 0, cost: 0, profit: 0, waiting: {}, potentialTrips: C.potential * dk, edgeLoad: edgeLoad, from: {}, to: {}, near: C.near }, captured = 0;
    var mx = 0; C.trees.forEach(function (t) { if (t.n.length > mx) mx = t.n.length; }); var fr = new Float64Array(mx), kms = new Float64Array(mx), lst = new Int32Array(mx), RV = new Float64Array(mx), RD = new Float64Array(mx), toS = new Map();
    C.trees.forEach(function (T) {   // outwards: the tightest place on the way and the fare; then back: everyone's fare and rides added to each line
      var n = T.n.length, from = 0, wait = 0, e, pr;
      for (p = 0; p < n; p++) {
        pr = T.p[p]; e = T.e[p]; if (pr < 0) { fr[p] = 1; kms[p] = 0; lst[p] = -1; } else { fr[p] = fr[pr]; kms[p] = kms[pr]; lst[p] = lst[pr]; }
        if (e >= 0) { var v1 = inv1[eS2[e]]; if (v1 < fr[p]) fr[p] = v1; kms[p] += eK2[e]; lst[p] = eL2[e]; }
        var tq = T.t[p]; if (tq > 0) { var cr = tq * dk * fr[p], rv = cr * 2 * (BAL.fareBase + BAL.fareKm * kms[p]) * fx.fare; captured += cr; RV[p] = rv / kms[p]; RD[p] = cr * 2; stats.revenue += rv; from += cr * 2; toS.set(T.n[p], (toS.get(T.n[p]) || 0) + cr * 2); var lo2 = tq * dk - cr; if (lo2 > 0) wait += lo2; } else { RV[p] = 0; RD[p] = 0; }
      }
      for (p = n - 1; p > 0; p--) { pr = T.p[p]; if (pr < 0) continue; e = T.e[p]; if (e >= 0) { li = eL2[e]; revL[li] += RV[p] * eK2[e]; if (lst[pr] !== li) ridL[li] += RD[p]; } RV[pr] += RV[p]; RD[pr] += RD[p]; }
      stats.riders += from; stats.from[T.so] = from; if (wait > 0) stats.waiting[T.so] = wait;
    });
    toS.forEach(function (v, id) { stats.to[id] = v; });
    lines.forEach(function (L, ix) { var m = MODES[L.mode], sh = sharedWithParent(state, L), cost = (L.vehicles * vehDay(L) + Math.max(0, lenKm[ix] - sh.km) * m.maintKmDay) * fx.cost + Math.max(0, L.stations.length - sh.stops) * (m.platDay || BAL.platformDay); stats.lines[L.id] = { riders: ridL[ix], revenue: revL[ix], cost: cost, profit: revL[ix] - cost, load: load[ix] }; });
    state.lines.forEach(function (L) { if (stats.lines[L.id] !== undefined) return; var idle = 0; if (L.stations.length >= 2 && fx.strike[L.id]) idle = MODES[L.mode].maintKmDay * lineLenM(state, L, sMap) / 1000 * fx.cost + L.stations.length * (MODES[L.mode].platDay || BAL.platformDay); stats.lines[L.id] = { riders: 0, revenue: 0, cost: idle, profit: -idle, load: 0, strike: !!(L.stations.length >= 2 && fx.strike[L.id]) }; });
    Object.keys(stats.lines).forEach(function (id) { stats.cost += stats.lines[id].cost; });
    stats.cost += state.stations.length * BAL.stationDay; stats.profit = stats.revenue - stats.cost; stats.captured = captured; stats.cov = C.cov;
    Object.defineProperty(stats, '_served', { value: C.served, enumerable: false, configurable: true }); stats.walk = C.walks; stats._day = state.day; stats._nb = NB; stats._nl = state.lines.length;
    return stats;
  }

  /* v188: Fix line. The best vehicle type and number for one line, over a normal year: demands = the seasons' demand, without events. It uses the
     routes of the last calculation, which do not depend on vehicles, so for every type and number the riders and money come out as the
     daily calculation would give them. Of the choices that earn money in every season it takes the one that is best for the whole network (riders of
     this line pay on other lines too), with the price of the vehicles spread over PAYBACK days. If nothing earns, the one that loses least. */
  var PAYBACK = 240;
  function planLine(state, lineId, demands) {
    var fx = getFx(state), sMap = stationMap(state), L = lineById(state, lineId);
    if (!L || L.stations.length < 2 || !(L.vehicles > 0)) return { why: 'none' };
    if (fx.strike[L.id]) return { why: 'strike' };
    var lines = state.lines.filter(function (l) { return l.stations.length >= 2 && !fx.strike[l.id]; });
    if (!netCache || netCache.day !== state.day && !(state.day > netCache.day && state.day - netCache.day < FULL_EVERY) || netCache.sig !== netSig(state, fx, lines, sMap)) computeNetwork(state);
    var C = netCache, m = MODES[L.mode], capOf = {};
    lines.forEach(function (l) { capOf[l.id] = peakCapacity(state, l, sMap); });
    var sh = sharedWithParent(state, L), rt = roundTripHours(state, L, sMap);
    var fixed = Math.max(0, lineLenM(state, L, sMap) / 1000 - sh.km) * m.maintKmDay + Math.max(0, L.stations.length - sh.stops) * (m.platDay || BAL.platformDay);
    // v198: the trips over this line, from the trees of routes: per trip the tightest place on other lines (ro), the busiest one on this line (pf), and the fare
    var mine = [], me = lines.indexOf(L), ns = C.segKey.length, sr = new Float64Array(ns), sp = new Float64Array(ns), si, zero = new Uint8Array(ns);
    for (si = 0; si < ns; si++) { var pk0 = Math.max(C.flow[2 * si], C.flow[2 * si + 1]) * BAL.peakShare, ln = C.segLine[si], cp0 = capOf[lines[ln].id]; if (ln === me) sp[si] = pk0; else if (cp0 > 0) sr[si] = pk0 / cp0; else zero[si] = 1; }
    C.trees.forEach(function (T) {
      var n = T.n.length, ro = new Float64Array(n), pf = new Float64Array(n), z = new Uint8Array(n), km = new Float64Array(n), own = new Float64Array(n);
      for (var p = 0; p < n; p++) {
        var q = T.p[p], e = T.e[p]; if (q >= 0) { ro[p] = ro[q]; pf[p] = pf[q]; z[p] = z[q]; km[p] = km[q]; own[p] = own[q]; }
        if (e >= 0) { var g = C.eS[e]; km[p] += C.eK[e]; if (C.eL[e] === me) { own[p] += C.eK[e]; if (sp[g] > pf[p]) pf[p] = sp[g]; } else { if (sr[g] > ro[p]) ro[p] = sr[g]; if (zero[g]) z[p] = 1; } }
        if (T.t[p] > 0 && own[p] > 0) mine.push({ trips: T.t[p], ro: ro[p], pf: pf[p], z: z[p], km: km[p], own: own[p] });
      }
    });
    /* per season: riders and money of each route grow with this line's places up to T, where another line or the demand is the limit */
    var W = demands.map(function (dem) {
      var d = dem / C.demand * C.gk, rows = mine.map(function (r) {
        var f = Math.min(1, r.z ? 1 / 99 : 1, r.ro > 0 ? 1 / (r.ro * d) : 1), pf = r.pf * d, all = r.trips * d * 2 * (BAL.fareBase + BAL.fareKm * r.km);
        return { t: f * pf, f: f, pf: pf, all: all, own: all * r.own / r.km };
      }).sort(function (a, b) { return a.t - b.t; });
      var n = rows.length, A = new Float64Array(n + 1), B = new Float64Array(n + 1), AO = new Float64Array(n + 1), BO = new Float64Array(n + 1), pk = 0;
      for (var i = 0; i < n; i++) { A[i + 1] = A[i] + rows[i].all * rows[i].f; AO[i + 1] = AO[i] + rows[i].own * rows[i].f; if (rows[i].pf > pk) pk = rows[i].pf; }
      for (i = n - 1; i >= 0; i--) { B[i] = B[i + 1] + rows[i].all / rows[i].pf; BO[i] = BO[i + 1] + rows[i].own / rows[i].pf; }
      return { peak: pk, at: function (cap) {
        var lo = 0, hi = n; while (lo < hi) { var mid = (lo + hi) >> 1; if (rows[mid].t <= cap) lo = mid + 1; else hi = mid; }
        return { own: AO[lo] + BO[lo] * cap, all: A[lo] + B[lo] * cap };
      } };
    });
    var T = TIERS[L.mode], cur = L.tier === undefined ? baseTier(L.mode) : L.tier, v = L.vehicles, old = vehPrice(L);
    function look(tier, n) {
      var tl = { mode: L.mode, tier: tier, vehicles: n }, cap = n * vehCap(tl) * BAL.peakHours / rt, cost = n * vehDay(tl) + fixed, p = vehPrice(tl);
      var o = { tier: tier, n: n, cost: cost, p: [], net: 0, avg: 0, load: 0 };
      W.forEach(function (w) { var r = w.at(cap); o.p.push(r.own - cost); o.avg += (r.own - cost) / W.length; o.net += (r.all - cost) / W.length; o.load = Math.max(o.load, w.peak / cap); });
      o.min = Math.min.apply(null, o.p);
      o.price = tier === cur ? (n > v ? (n - v) * p : (n - v) * p * 0.5) : n * p - v * old * 0.5;   // sold at half price, as everywhere
      return o;
    }
    var now = look(cur, v), good = null, least = null;
    for (var ti = 0; ti < (T ? T.length : 1); ti++) for (var k = 1; k <= BAL.maxVehicles; k++) {
      var o = look(T ? ti : cur, k);
      if (o.price > 0 && o.price > state.balance) continue;
      o.score = o.net - o.price / PAYBACK;
      if (o.min >= o.cost * 0.01 && (!good || o.score > good.score)) good = o;
      if (!least || o.avg - o.price / PAYBACK > least.avg - least.price / PAYBACK) least = o;
    }
    return { now: now, best: good || least, earns: !!good, others: now.net - now.avg };
  }

  /* ---------- growth and the daily tick ---------- */
  /* v146: population floor. OpenStreetMap is thin in some countries: neighbourhoods are not drawn as residential land, the only thing
     that becomes homes (Mexico City had 186,000 residents within 15 km, Puebla 7,800, Tunis none). places: real towns of 50,000+ in
     loaded areas, {n, cc, x, y, p} in game pixels. A town whose residents within its radius (about 4,000 people per km2, 2 to 20 km)
     are below low x its real population is topped up to target x it, once: the median town of the 507 on the day-1819 save was at 0.29
     (France 0.40, Poland 0.46, Mexico 0.04), so low 0.05 only catches massive gaps and target 0.15 leaves them on the low side of normal.
     The extra residents go to the town's existing blocks, more near the centre; a town with almost no blocks gets new ones on a grid. */
  var POPFLOOR = { low: 0.05, target: 0.15, density: 4000, minR: 2000, maxR: 20000, spacing: 800, minShare: 0.15 };
  // loaded(x, y) -> true when the map area at that point is loaded. Only the loaded part of a town is compared with the same share of its
  // real population (coach stops load only the areas near them), and residents are added only there. A town is checked again when more
  // of it loads; one that was topped up is then above low, so nothing is added twice.
  function popFloor(state, places, loaded, opt) {
    opt = opt || {};
    var low = opt.low || POPFLOOR.low, target = opt.target || POPFLOOR.target, done = state.pfDone || (state.pfDone = {});
    var out = { added: 0, newBlocks: 0, towns: [] };
    places.slice().sort(function (a, b) { return b.p - a.p; }).forEach(function (P) {
      var key = P.cc + '|' + P.n + '|' + Math.round(P.x) + ',' + Math.round(P.y);
      if (done[key]) return;
      var ms = mScale(state, P.y), rM = Math.max(POPFLOOR.minR, Math.min(POPFLOOR.maxR, Math.sqrt(P.p / (Math.PI * POPFLOOR.density)) * 1000)), r = rM / ms;
      var step = POPFLOOR.spacing / ms, pts = [], inPts = 0;   // the town's circle on an 800 m grid: which part of it is loaded
      for (var gx = -r; gx <= r + 1e-9; gx += step) for (var gy = -r; gy <= r + 1e-9; gy += step) {
        var dd = Math.hypot(gx, gy); if (dd > r) continue;
        inPts++; if (loaded(P.x + gx, P.y + gy)) pts.push({ x: P.x + gx, y: P.y + gy, d: dd });
      }
      var share = inPts ? pts.length / inPts : 0;
      if (share < POPFLOOR.minShare) return;
      if (share >= 0.999) done[key] = 1;   // all of it is loaded: no need to look again
      var near = [], have = 0;   // v168: from the address book of blocks (it was built anew for the whole world after every map area)
      blocksAround(state, [{ x: P.x, y: P.y, r: r }]).forEach(function (b) { var d = Math.hypot(wrapDx(b.x - P.x, state.wsz), b.y - P.y); if (d <= r) { near.push({ b: b, d: d }); have += b.pop; } });
      var real = P.p * share;
      if (have >= low * real) return;
      var add = target * real - have; if (add <= 0) return;
      if (near.length < 8 * share) {   // next to no data here: new blocks on the loaded part of the grid, denser towards the middle
        pts.forEach(function (q) { var nb = { x: q.x, y: q.y, pop: 0, jobs: 0 }; state.blocks.push(nb); near.push({ b: nb, d: q.d, fresh: true }); out.newBlocks++; });
      }
      var wsum = 0; near.forEach(function (o) { o.w = (o.b.pop + 0.3 * o.b.jobs + 50) * (1 - 0.7 * o.d / r); wsum += o.w; });
      if (!(wsum > 0)) return;
      near.forEach(function (o) {
        var a = add * o.w / wsum; o.b.pop += a;
        if (o.fresh) { o.b.cap = o.b.pop * BAL.growthCap; o.b.jcap = 0; }
        else if (o.b.cap > 0) o.b.cap += a * BAL.growthCap;
      });
      out.added += add; out.towns.push({ n: P.n, cc: P.cc, p: P.p, share: share, had: have, add: add });
    });
    return out;
  }
  function grow(state, srv) { var g = growSteps(state, srv); g.step(0, g.n); g.end(); }
  /* v166: the same growth in steps, so the page can spread it over several frames: step(from, to) for all of 0..n, then end(). */
  function growSteps(state, srv) {   // v127: srv = which blocks have a stop in reach, from the last calculation (blocks added since are checked here)
    rng(state)(); var r = rng({ seed: state.seed }), sum = 0;   // v183: a row of random numbers of its own, so the page and the worker let their copies grow exactly alike
    var reach = reachList(state);
    // Saves from before the growth ceiling (v50): every block stops growing where it is (cap 0 and jcap 0). Blocks from then on get a ceiling.
    if (!state.gv) { state.blocks.forEach(function (b) { if (b.cap === undefined) { b.cap = 0; b.jcap = 0; } }); state.gv = 2; state.legacy = 1; }
    // after "Scale them back" the blocks that were frozen start growing again, up to 4x their new size
    if (state.rb && !state.rbg) {
      state.blocks.forEach(function (b) { if (b.cap === 0 && b.jcap === 0) { b.cap = b.pop * BAL.growthCap; b.jcap = b.jobs * BAL.growthCap; } });
      state.rbg = 1;
    }
    function room(v, cap) { return cap > 0 ? Math.max(0, 1 - v / cap) : 0; }
    function one(b, bi) {
      if (b.cap === undefined) { b.cap = b.pop * BAL.growthCap; b.jcap = b.jobs * BAL.growthCap; }   // a new block may grow to 4x its size when it appeared
      if (b.cap === 0 && b.jcap === 0) return;   // frozen
      var served = srv && bi < srv.length ? srv[bi] === 1 : nearestReach(b, reach) !== null;
      var g = (0.003 + r() * 0.006) * (served ? 2.2 : 1), bonus = served ? BAL.growthServedBonus : 1;
      // logistic: growth slows as the block nears its ceiling (50% higher ceiling near a working stop)
      b.pop *= 1 + g * room(b.pop, b.cap * bonus);
      b.jobs *= 1 + g * 0.8 * room(b.jobs, b.jcap * bonus);
    }
    var list = state.blocks;
    return { n: list.length, step: function (i, to) { for (; i < to; i++) { one(list[i], i); sum += list[i].pop + list[i].jobs; } }, end: spawn, sum: function () { return sum; } };
    function spawn() {
    if (state.blocks.length && state.blocks.length < BAL.maxBlocks) {
      var spawns = 1 + (r() < 0.4 ? 1 : 0);
      for (var s = 0; s < spawns; s++) {
        var total = 0;
        state.blocks.forEach(function (b) { total += b.pop; });
        var pick = r() * total, base = state.blocks[0];
        for (var i = 0; i < state.blocks.length; i++) { pick -= state.blocks[i].pop; if (pick <= 0) { base = state.blocks[i]; break; } }
        var ang = r() * Math.PI * 2, d = (150 + r() * 600) / mScale(state, base.y);
        state.blocks.push({ x: base.x + Math.cos(ang) * d, y: base.y + Math.sin(ang) * d, pop: Math.round(40 + r() * 80), jobs: Math.round(10 + r() * 60) });
      }
    }
    }
  }

  function endDay(state, opts) {
    var events = [];
    opts = opts || {};
    // the numbers were already worked out after the last change; do not repeat the heavy calculation unless something moved
    // v154: when the page has the background calculation (opts.later), the day is closed with the latest numbers it has, even if map areas
    // loaded since: it asks for fresh ones right after. Before, any area loaded during the day made this run the full calculation on the
    // page, which froze the map for several seconds at every day end while areas were loading.
    var fresh = state.stats && state.stats._day === state.day && state.stats._nb === state.blocks.length && state.stats._nl === state.lines.length;
    var stats = fresh || (opts.later && state.stats && state.stats.lines) ? state.stats : computeNetwork(state);
    state.balance += stats.profit;
    state.lifetimePax += stats.riders;
    state.history.push({ day: state.day, riders: Math.round(stats.riders), profit: Math.round(stats.profit), balance: Math.round(state.balance) });
    if (state.history.length > 120) state.history.shift();
    state.day += 1;
    if (HOOKS.events) events = events.concat(HOOKS.events(state) || []);
    if (state.balance < 0) state.negDays += 1; else state.negDays = 0;
    if (state.negDays >= BAL.bankruptDays) { state.over = true; events.push({ type: 'over' }); }
    if (!opts.growLater) grow(state, opts.served || (state.stats && state.stats._served));   // v166: with growLater the page does it in steps (growSteps)
    if (!opts.later) {   // v75: with later, game.js works the new numbers out in the background and checks the goals when they are in
      state.stats = computeNetwork(state);
      if (HOOKS.goals) events = events.concat(HOOKS.goals(state) || []);
    }
    MODE_ORDER.forEach(function (k) {
      if (!MODES[k].soon && !isUnlocked(state, k) && state.lifetimePax >= MODES[k].unlockPax) {
        state.unlocked = state.unlocked || {};
        state.unlocked[k] = true;
        events.push({ type: 'unlock', mode: k });
      }
    });
    return events;
  }

  function isUnlocked(state, mode) {
    if (MODES[mode].soon) return false;
    return MODES[mode].unlockPax === 0 || !!(state.unlocked && state.unlocked[mode]);
  }

  /* ---------- player actions: each returns {ok, msg} ---------- */
  function fmtMoney(v) {
    var a = Math.abs(v), s = v < 0 ? '-' : '';
    if (a >= 1e9) return s + '€' + (a / 1e9).toFixed(a >= 1e11 ? 0 : a >= 1e10 ? 1 : 2) + 'B';   // v118: €39.3B, not €39262.7M
    if (a >= 1e6) return s + '€' + (a / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M';
    if (a >= 1e3) return s + '€' + Math.round(a / 1e3) + 'k';
    return s + '€' + Math.round(a);
  }

  function addStation(state, x, y) {
    x = wrapX(state, x);   // v112: a stop placed on the next copy of the world (past 180°) goes on the real one
    for (var i = 0; i < state.stations.length; i++) {
      if (Math.hypot(state.stations[i].x - x, state.stations[i].y - y) * mScale(state, y) < BAL.minStationGapM) return { ok: false, msg: 'Too close to another station' };
    }
    if (state.balance < BAL.stationCost) return { ok: false, msg: 'Not enough money' };
    state.balance -= BAL.stationCost;
    var id = state.nextId++;
    state.stations.push({ id: id, x: x, y: y, name: 'Stop ' + id, named: false });
    return { ok: true, id: id, x: x };
  }

  function removeStation(state, id) {
    var used = state.lines.some(function (L) { return L.stations.indexOf(id) >= 0; });
    if (used) return { ok: false, msg: 'Remove it from its lines first' };
    state.stations = state.stations.filter(function (s) { return s.id !== id; });
    state.balance += BAL.stationCost * 0.5;
    return { ok: true };
  }

  function hslHex(h, sat, lig) {
    var c = (1 - Math.abs(2 * lig - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = lig - c / 2, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    function hx(v) { var t = Math.round((v + m) * 255).toString(16); return t.length < 2 ? '0' + t : t; }
    return '#' + hx(r) + hx(g) + hx(b);
  }

  function startLine(state, mode) {
    if (!isUnlocked(state, mode)) return { ok: false, msg: MODES[mode].soon || (MODES[mode].name + ' is still locked') };
    var used = state.lines.map(function (L) { return L.color; });
    var color = COLORS.find(function (c) { return used.indexOf(c) < 0; });
    for (var hi = 0; !color; hi++) {
      var cand = hslHex((hi * 137.508 + 20) % 360, 0.68, 0.56);
      if (used.indexOf(cand) < 0) color = cand;
    }
    state.lineCount = (state.lineCount || state.lines.length) + 1;
    var line = { id: state.nextId++, n: state.lineCount, color: color, mode: mode, stations: [], flips: [], vehicles: 0, autoColor: true };
    state.lines.push(line);
    return { ok: true, id: line.id };
  }

  /* v65: a loop line repeats its first station at the end (A B C D A), so every edge, length, route and drawing works unchanged.
     It needs at least three different stops. */
  function isLoop(line) { var n = line.stations.length; return n >= 4 && line.stations[0] === line.stations[n - 1]; }
  function stopCount(line) { return isLoop(line) ? line.stations.length - 1 : line.stations.length; }

  function lineById(state, id) {
    return state.lines.find(function (L) { return L.id === id; });
  }

  function stopCost(state, line, station, sMap, atStart) {
    var m = MODES[line.mode];
    var cost = m.platform;
    var nId = line.stations.length ? line.stations[atStart ? 0 : line.stations.length - 1] : null;
    var neighbour = nId !== null ? sMap.get(nId) : null;
    var segKm = neighbour ? edgeM(state, neighbour, station, m.straight) / 1000 : 0;
    return { cost: cost + segKm * m.trackKm, segKm: segKm };
  }

  /* atStart = true extends the line from its first station instead of its last. */
  function addStopToLine(state, lineId, stationId, atStart) {
    var line = lineById(state, lineId);
    if (!line) return { ok: false, msg: 'No line selected' };
    var sMap = stationMap(state), station = sMap.get(stationId);
    if (!station) return { ok: false, msg: 'No station there' };
    if (isLoop(line)) return { ok: false, msg: 'This line is a loop. Use Insert a stop, or open the loop first.' };
    var n0 = line.stations.length;
    if (n0 >= 3 && (stationId === line.stations[0] || stationId === line.stations[n0 - 1])) {
      // tapping one end of the line while extending the other closes it into a loop
      var first = sMap.get(line.stations[0]), last = sMap.get(line.stations[n0 - 1]), m0 = MODES[line.mode];
      var ck = edgeM(state, last, first, m0.straight) / 1000, cc = ck * m0.trackKm;
      if (state.balance < cc) return { ok: false, msg: 'Need ' + fmtMoney(cc) + ' to close the loop' };
      state.balance -= cc;
      line.stations.push(line.stations[0]); line.flips.push(false); line.lastAdd = 'close';
      return { ok: true, cost: cc, note: 'Loop closed', loop: true, recolored: fixLineColor(state, line) };
    }
    if (line.stations.indexOf(stationId) >= 0) return { ok: false, msg: 'Already on this line' };
    var front = !!atStart && line.stations.length >= 2;
    var m = MODES[line.mode];
    var res = stopCost(state, line, station, sMap, front);
    if (line.stations.length) {
      var nb = sMap.get(line.stations[front ? 0 : line.stations.length - 1]);
      var dm = Math.hypot(nb.x - station.x, nb.y - station.y) * mScale(state, station.y);
      if (dm < m.minSpacingM) return { ok: false, msg: 'Too close for ' + m.name + ' (min ' + (m.minSpacingM >= 1000 ? m.minSpacingM / 1000 + ' km' : m.minSpacingM + ' m') + ')' };
    }
    if (state.balance < res.cost) return { ok: false, msg: 'Need ' + fmtMoney(res.cost) + ' for this stop' };
    state.balance -= res.cost;
    if (front) { line.stations.unshift(stationId); line.flips.unshift(false); }
    else { if (line.stations.length) line.flips.push(false); line.stations.push(stationId); }
    line.lastAdd = front ? 'start' : 'end';
    var note = null;
    if (line.stations.length === 2 && line.vehicles === 0) {
      var buy = Math.min(2, Math.floor(state.balance / vehPrice(line)));
      line.vehicles = buy;
      state.balance -= buy * vehPrice(line);
      note = buy ? 'Bought ' + buy + ' vehicles' : 'No money left for vehicles';
    }
    return { ok: true, cost: res.cost, note: note, recolored: fixLineColor(state, line) };
  }

  /* Adds a stop in the middle of a line, at position `index` (1 .. number of stops - 1), between the stops now at index-1 and index.
     Costs the platform plus any extra track the longer route needs. */
  /* v77: a line whose colour the game picked (autoColor) changes colour when it shares a stop with a line of the same colour. Colours you pick yourself never change.
     v174: "the same" is now "looks alike": with 200 lines every ready-made colour was taken, so new lines got generated ones, a shade apart from each other,
     and only exactly equal colours counted as a clash. The colour is chosen at the first stop, to stand out from the lines at its stops and, a little less strictly,
     from the ones within 15 km; far apart the ready-made colours are used again. A line and its branches change together. */
  var ALIKE = 25, labs = {}, autoPool = null;
  function labOf(hex) {   // CIE Lab: distances in it are close to how different two colours look
    if (labs[hex]) return labs[hex];
    var v = [1, 3, 5].map(function (i) { var c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
    function f(t) { return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }
    var x = f((0.4124 * v[0] + 0.3576 * v[1] + 0.1805 * v[2]) / 0.9505), y = f(0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]), z = f((0.0193 * v[0] + 0.1192 * v[1] + 0.9505 * v[2]) / 1.089);
    return (labs[hex] = [116 * y - 16, 500 * (x - y), 200 * (y - z)]);
  }
  function colorDiff(a, b) { var p = labOf(a), q = labOf(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
  function fixLineColor(state, line) {   // true = the line had a colour that looks like another one at its stops, and has a new one now
    if (!line || line.stations.length < 1) return false;
    var grp = line.branchOf || line.id, fam = state.lines.filter(function (o) { return (o.branchOf || o.id) === grp; }), root = lineById(state, grp) || line;
    if (!root.autoColor || fam.some(function (o) { return o.autoColor === false; })) return false;
    var first = fam.length === 1 && line.stations.length === 1, mine = {}, shared = {}, used = {}, others = [];
    fam.forEach(function (o) { o.stations.forEach(function (id) { mine[id] = 1; }); });
    state.lines.forEach(function (o) {
      if ((o.branchOf || o.id) === grp) return;
      others.push(o); used[o.color] = (used[o.color] || 0) + 1;
      if (o.stations.some(function (id) { return mine[id]; })) shared[o.color] = 1;
    });
    function least(set, c) { var d = 999; for (var k in set) d = Math.min(d, colorDiff(k, c)); return d; }
    var now = least(shared, line.color);
    if (!first && now >= ALIKE) return false;
    var spots = state.stations.filter(function (t) { return mine[t.id]; }), near = {}, close = {};
    state.stations.forEach(function (t) { if (spots.some(function (q) { return Math.hypot(q.x - t.x, q.y - t.y) * mScale(state, q.y) < 15000; })) close[t.id] = 1; });
    others.forEach(function (o) { if (!near[o.color] && o.stations.some(function (id) { return close[id]; })) near[o.color] = 1; });
    if (!autoPool) {
      autoPool = COLORS.concat(MORE_COLORS);
      for (var h = 0; h < 360; h += 15) autoPool.push(hslHex(h, 0.75, 0.5), hslHex(h, 0.8, 0.7));
      autoPool = autoPool.filter(function (c) { return labOf(c)[0] > 40; });   // darker ones are hard to see on the dark map
    }
    var pick = null, best = -1e9;
    autoPool.forEach(function (c, i) {
      var a = least(shared, c), b = least(near, c);
      var v = Math.min(a, 45) * 3 + Math.min(b, 35) - Math.min(used[c] || 0, 20) * 0.5 - i * 0.05;   // when equal: the less used one, then the order of the list
      if (v > best) { best = v; pick = c; }
    });
    if (!pick || pick === line.color || (!first && least(shared, pick) < now + 4)) return false;   // so many lines here that nothing stands out much better: leave it
    fam.forEach(function (o) { o.color = pick; });
    return !first;
  }

  function insertStopInLine(state, lineId, stationId, index) {
    var line = lineById(state, lineId);
    if (!line) return { ok: false, msg: 'No line selected' };
    if (line.stations.length < 2) return { ok: false, msg: 'Finish the line first' };
    var sMap = stationMap(state), station = sMap.get(stationId);
    if (!station) return { ok: false, msg: 'No station there' };
    if (line.stations.indexOf(stationId) >= 0) return { ok: false, msg: 'Already on this line' };
    index = Math.max(1, Math.min(line.stations.length - 1, index | 0));
    var m = MODES[line.mode], pa = sMap.get(line.stations[index - 1]), pb = sMap.get(line.stations[index]);
    var da = Math.hypot(pa.x - station.x, pa.y - station.y) * mScale(state, station.y);
    var db = Math.hypot(pb.x - station.x, pb.y - station.y) * mScale(state, station.y);
    if (da < m.minSpacingM || db < m.minSpacingM) return { ok: false, msg: 'Too close to a neighbouring stop for ' + m.name + ' (min ' + (m.minSpacingM >= 1000 ? m.minSpacingM / 1000 + ' km' : m.minSpacingM + ' m') + ')' };
    var oldKm = edgeM(state, pa, pb, m.straight) / 1000;
    var newKm = edgeM(state, pa, station, m.straight) / 1000 + edgeM(state, station, pb, m.straight) / 1000;
    var cost = m.platform + Math.max(0, newKm - oldKm) * m.trackKm;
    if (state.balance < cost) return { ok: false, msg: 'Need ' + fmtMoney(cost) + ' for this stop' };
    state.balance -= cost;
    line.stations.splice(index, 0, stationId);
    line.flips.splice(index - 1, 1, false, false);
    return { ok: true, cost: cost, recolored: fixLineColor(state, line) };
  }

  /* Removes the stop that was added most recently (from whichever end it was added). */
  function undoLastStop(state, lineId) {
    var line = lineById(state, lineId);
    if (!line || !line.stations.length) return { ok: false, msg: 'Nothing to undo' };
    var sMap = stationMap(state), m = MODES[line.mode];
    if (isLoop(line)) return openLoop(state, lineId, 1);
    var front = line.lastAdd === 'start' && line.stations.length > 1;
    var n = line.stations.length;
    var refund = m.platform;
    if (n > 1) {
      var a = sMap.get(front ? line.stations[0] : line.stations[n - 1]);
      var b = sMap.get(front ? line.stations[1] : line.stations[n - 2]);
      refund += edgeM(state, a, b, m.straight) / 1000 * m.trackKm;
    }
    if (front) { line.stations.shift(); line.flips.shift(); }
    else { line.stations.pop(); if (n > 1) line.flips.pop(); }
    state.balance += refund;
    if (line.stations.length < 2 && line.vehicles) { state.balance += line.vehicles * vehPrice(line); line.vehicles = 0; }
    return { ok: true };
  }

  /* Turns a loop back into an ordinary line by taking away the closing section. share = part of its track refunded. */
  function openLoop(state, lineId, share) {
    var line = lineById(state, lineId);
    if (!line || !isLoop(line)) return { ok: false, msg: 'Not a loop' };
    var sMap = stationMap(state), m = MODES[line.mode], n = line.stations.length;
    var km = edgeM(state, sMap.get(line.stations[n - 2]), sMap.get(line.stations[0]), m.straight) / 1000;
    line.stations.pop(); line.flips.pop(); line.lastAdd = 'end';
    var refund = (share === undefined ? 0.5 : share) * km * m.trackKm;
    state.balance += refund;
    return { ok: true, refund: refund };
  }

  /* Takes a stop off a line (any position). The station itself stays on the map. Needs at least two stops to remain.
     Refunds half the platform and half of any track that is no longer needed. */
  function removeStopFromLine(state, lineId, stationId) {
    var line = lineById(state, lineId);
    if (!line) return { ok: false, msg: 'No line selected' };
    var k = line.stations.indexOf(stationId);
    if (k < 0) return { ok: false, msg: 'Not on this line' };
    if (line.stations.length <= 2) return { ok: false, msg: 'A line needs two stops. Delete the line instead.' };
    var sMap = stationMap(state), m = MODES[line.mode], n = line.stations.length;
    function km(i, j) { return edgeM(state, sMap.get(line.stations[i]), sMap.get(line.stations[j]), m.straight) / 1000; }
    if (isLoop(line)) {
      if (n - 1 <= 3) return { ok: false, msg: 'A loop needs three stops. Open the loop first.' };
      var fr = k === 0 ? Math.max(0, km(n - 2, 0) + km(0, 1) - km(n - 2, 1)) : Math.max(0, km(k - 1, k) + km(k, k + 1) - km(k - 1, k + 1));
      var rf = 0.5 * (m.platform + fr * m.trackKm);
      if (k === 0) {   // the stop where the loop joins: the next stop becomes the joining point
        line.stations = line.stations.slice(1, n - 1); line.stations.push(line.stations[0]);
        line.flips = line.flips.slice(1, n - 2); line.flips.push(false);
      } else { line.stations.splice(k, 1); line.flips.splice(k - 1, 2, false); }
      state.balance += rf;
      return { ok: true, refund: rf };
    }
    var freed = 0;
    if (k === 0) freed = km(0, 1);
    else if (k === n - 1) freed = km(n - 2, n - 1);
    else freed = Math.max(0, km(k - 1, k) + km(k, k + 1) - km(k - 1, k + 1));
    var refund = 0.5 * (m.platform + freed * m.trackKm);
    if (k === 0) { line.stations.shift(); line.flips.shift(); }
    else if (k === n - 1) { line.stations.pop(); line.flips.pop(); }
    else { line.stations.splice(k, 1); line.flips.splice(k - 1, 2, false); }
    state.balance += refund;
    return { ok: true, refund: refund };
  }

  function setVehicles(state, lineId, delta) {
    var line = lineById(state, lineId), m = line && MODES[line.mode];
    if (!line || line.stations.length < 2) return { ok: false, msg: 'Add at least two stops first' };
    delete line.hold; delete line.hl;   // v188: chosen by the player from now on, not by Fix line
    if (delta > 0) {
      if (line.vehicles >= BAL.maxVehicles) return { ok: false, msg: 'Maximum of ' + BAL.maxVehicles + ' vehicles reached' };
      var vp = vehPrice(line);
      if (state.balance < vp) return { ok: false, msg: 'Need ' + fmtMoney(vp) };
      state.balance -= vp; line.vehicles += 1;
    } else {
      if (line.vehicles <= 1) return { ok: false, msg: 'Keep at least one vehicle' };
      state.balance += vehPrice(line) * 0.5; line.vehicles -= 1;
    }
    return { ok: true };
  }

  // set the fleet to an exact number: buys what you can afford, sells down at half price
  function setVehicleCount(state, lineId, target) {
    var line = lineById(state, lineId);
    if (!line || line.stations.length < 2) return { ok: false, msg: 'Add at least two stops first' };
    target = Math.floor(+target);
    if (!isFinite(target)) return { ok: false, msg: 'Type a number' };
    var wanted = target;
    target = Math.max(1, Math.min(BAL.maxVehicles, target));
    var msg = wanted > BAL.maxVehicles ? 'Maximum of ' + BAL.maxVehicles + ' vehicles' : '';
    while (line.vehicles < target) {
      var r = setVehicles(state, lineId, 1);
      if (!r.ok) { msg = 'Only ' + line.vehicles + ' now: ' + r.msg; break; }
    }
    while (line.vehicles > target) setVehicles(state, lineId, -1);
    return { ok: true, msg: msg, count: line.vehicles };
  }

  /* v85: branches. A branch is its own line (own trains, own riders) that runs over part of its main line and then
     goes its own way, like the Piccadilly line's Heathrow and Uxbridge branches. It shares the main line's colour, is drawn on
     top of it where they share track, and pays nothing extra for the shared track and platforms. */
  function sharedWithParent(state, L) {
    var out = { km: 0, stops: 0 };
    if (!L.branchOf) return out;
    var P = lineById(state, L.branchOf); if (!P) return out;
    var pairs = {}, onP = {}, sMap = null;
    // shared with the main line or with an older branch of the same family (a branch of a branch)
    state.lines.forEach(function (Q) {
      if (Q === L || !(Q === P || (Q.branchOf === P.id && Q.id < L.id))) return;
      for (var i = 0; i < Q.stations.length; i++) { onP[Q.stations[i]] = 1; if (i) { pairs[Q.stations[i - 1] + '|' + Q.stations[i]] = 1; pairs[Q.stations[i] + '|' + Q.stations[i - 1]] = 1; } }
    });
    for (var j = 0; j < L.stations.length; j++) {
      if (onP[L.stations[j]]) out.stops++;
      if (j && pairs[L.stations[j - 1] + '|' + L.stations[j]]) {
        sMap = sMap || stationMap(state);
        out.km += edgeM(state, sMap.get(L.stations[j - 1]), sMap.get(L.stations[j]), MODES[L.mode].straight) / 1000;
      }
    }
    return out;
  }
  /* Makes a branch of lineId that shares the main line from the far end given by keep ('start' or 'end') up to stationId.
     The branch point becomes the branch's last stop, so new stops are added from there. */
  function createBranch(state, lineId, stationId, keep) {
    var P = lineById(state, lineId);
    if (!P) return { ok: false, msg: 'No such line' };
    if (isLoop(P)) return { ok: false, msg: 'A loop cannot have branches. Open the loop first.' };
    if (MODES[P.mode].straight) return { ok: false, msg: 'Flights cannot branch: add another flight instead.' };
    var i = P.stations.indexOf(stationId);
    if (i < 0) return { ok: false, msg: 'That stop is not on this line' };
    if (i === 0 || i === P.stations.length - 1) return { ok: false, msg: 'Pick a stop that is not at the end of the line: from an end, just extend the line.' };
    var st, fl;
    if (keep === 'start') { st = P.stations.slice(0, i + 1); fl = P.flips.slice(0, i); }
    else { st = P.stations.slice(i).reverse(); fl = P.flips.slice(i).reverse(); }
    if (st.length < 2) return { ok: false, msg: 'Pick a stop that is not at the end of the line: from an end, just extend the line.' };
    var root = P.branchOf ? lineById(state, P.branchOf) || P : P;
    state.lineCount = (state.lineCount || 0) + 1;
    var B = { id: state.nextId++, n: state.lineCount, color: P.color, mode: P.mode, stations: st, flips: fl, vehicles: 0, branchOf: root.id, tier: P.tier };
    if (P.name && !P.autoNamed) B.name = (P.name + ' branch').slice(0, 40); else B.autoNamed = true;
    state.lines.push(B);
    var buy = Math.min(2, Math.floor(state.balance / vehPrice(B)));
    B.vehicles = buy; state.balance -= buy * vehPrice(B);
    return { ok: true, line: B };
  }

  /* v86: follow one passenger. Picks someone who lives near stop sid, where they go (a job nearby for an everyday trip,
     or another town 25 km+ away for a long trip) and the route the game's riders take there: the same network, times and
     change penalties as computeNetwork. kind: 'any', 'local' or 'long'. r: a random function (0..1). */
  function samplePassenger(state, sid, kind, r) {
    r = r || Math.random; kind = kind || 'any';
    var sMap = stationMap(state), fx = getFx(state), S0 = sMap.get(sid);
    if (!S0) return { ok: false, msg: 'No such stop' };
    var lines = state.lines.filter(function (L) { return L.stations.length >= 2 && !fx.strike[L.id]; });
    if (!lines.some(function (L) { return L.stations.indexOf(sid) >= 0; })) return { ok: false, msg: 'No working line stops here yet' };
    var ground = reachList(state, sMap, undefined, true), all = reachList(state, sMap);
    // a grid over the stops so finding the nearest stop of a block is quick
    function gridOf(reach) {
      var maxR = 1; reach.forEach(function (R) { if (R.r > maxR) maxR = R.r; });
      var g = new Map(), cs = maxR;
      reach.forEach(function (R) { var k = Math.floor(R.x / cs) + ',' + Math.floor(R.y / cs); var c = g.get(k); if (!c) g.set(k, c = []); c.push(R); });
      return function (b) {
        var cx = Math.floor(b.x / cs), cy = Math.floor(b.y / cs), best = null, bd = Infinity;
        for (var gx = cx - 1; gx <= cx + 1; gx++) for (var gy = cy - 1; gy <= cy + 1; gy++) {
          var c = g.get(gx + ',' + gy); if (!c) continue;
          for (var i = 0; i < c.length; i++) { var R = c[i], d = Math.hypot(b.x - R.x, b.y - R.y); if (d <= R.r && d < bd) { bd = d; best = R.id; } }
        }
        return best;
      };
    }
    var nearG = gridOf(ground), nearA = gridOf(all);
    var onlyAir = !ground.some(function (R) { return R.id === sid; });
    // where they live
    var homes = [], hw = 0;
    function findHomes(useAir) {
      var homeOf = useAir ? nearA : nearG, ent = (useAir ? all : ground).find(function (R) { return R.id === sid; });
      homes = []; hw = 0; if (!ent) return;
      state.blocks.forEach(function (b) {
        if (!(b.pop > 0) || Math.abs(b.x - S0.x) > ent.r || Math.abs(b.y - S0.y) > ent.r) return;
        if (homeOf(b) !== sid) return;
        homes.push(b); hw += b.pop;
      });
    }
    var airHome = onlyAir;
    findHomes(onlyAir);
    // v87: an airport with a ground line (Heathrow with the Piccadilly line) often has no homes of its own on the ground: the stops around it
    // are closer for everyone. For flights, though, people come from all over its 25 km reach, so follow one of them on a long trip.
    if (!homes.length && !onlyAir && lines.some(function (L) { return MODES[L.mode].straight && L.stations.indexOf(sid) >= 0; })) {
      findHomes(true);
      if (homes.length) { airHome = true; if (kind === 'local') return { ok: false, msg: 'Nobody lives closer to this stop than to another one, so no everyday trips start here. Try Long trip: people fly from here.' }; kind = 'long'; }
    }
    if (!homes.length) return { ok: false, msg: S0 && lines.some(function (L) { return MODES[L.mode].straight && L.stations.indexOf(sid) >= 0; }) ? 'Nobody\'s nearest stop is this one yet: everyone around it is closer to another stop.' : 'Nobody lives closer to this stop than to another one (or no homes are loaded here yet). Try a stop next door.' };
    var t = r() * hw, home = homes[homes.length - 1];
    for (var hi = 0; hi < homes.length; hi++) { t -= homes[hi].pop; if (t <= 0) { home = homes[hi]; break; } }

    // the network
    var nodes = [], idx = new Map(), at = new Map(), adj = [];
    function node(s, l) { var k = s + '|' + l; if (!idx.has(k)) { idx.set(k, nodes.length); nodes.push({ sid: s, lid: l }); adj.push([]); if (!at.has(s)) at.set(s, []); at.get(s).push(nodes.length - 1); } return idx.get(k); }
    lines.forEach(function (L) {
      var m = MODES[L.mode];
      for (var j = 0; j < L.stations.length - 1; j++) {
        var a = sMap.get(L.stations[j]), b = sMap.get(L.stations[j + 1]);
        var km = edgeM(state, a, b, m.straight) / 1000, w = km / m.speed * 60 + m.dwellMin + (m.boardMin || 0);
        var na = node(a.id, L.id), nb = node(b.id, L.id);
        adj[na].push({ to: nb, w: w, e: { lid: L.id, i: j, km: km } }); adj[nb].push({ to: na, w: w, e: { lid: L.id, i: j, km: km } });
      }
    });
    at.forEach(function (list) { list.forEach(function (x) { list.forEach(function (y) { if (x !== y) adj[x].push({ to: y, w: BAL.transferMin, e: null }); }); }); });
    walkLinks(state, sMap, lines).forEach(function (wl) {
      if (fx.closed[wl.a] || fx.closed[wl.b]) return;
      var w = BAL.transferMin + wl.m / BAL.walkSpeed;
      (at.get(wl.a) || []).forEach(function (x) { (at.get(wl.b) || []).forEach(function (y) { adj[x].push({ to: y, w: w, e: null, walk: wl.m }); adj[y].push({ to: x, w: w, e: null, walk: wl.m }); }); });
    });
    // shortest times from the home stop (binary heap)
    var n = nodes.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), via = new Array(n), heap = [];
    function push(i, d) { heap.push([d, i]); var k = heap.length - 1; while (k > 0) { var p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; var tmp = heap[p]; heap[p] = heap[k]; heap[k] = tmp; k = p; } }
    function pop() { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var k = 0; for (;;) { var l = 2 * k + 1, rr = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (rr < heap.length && heap[rr][0] < heap[m][0]) m = rr; if (m === k) break; var tmp = heap[m]; heap[m] = heap[k]; heap[k] = tmp; k = m; } } return top; }
    (at.get(sid) || []).forEach(function (i) { dist[i] = BAL.waitMin; push(i, BAL.waitMin); });
    while (heap.length) {
      var it = pop(), u = it[1]; if (it[0] > dist[u]) continue;
      adj[u].forEach(function (ed) { var nd = dist[u] + ed.w; if (nd < dist[ed.to]) { dist[ed.to] = nd; prev[ed.to] = u; via[ed.to] = ed; push(ed.to, nd); } });
    }
    var best = new Map();   // station -> best node
    for (var q = 0; q < n; q++) if (dist[q] < Infinity) { var sq = nodes[q].sid, bq = best.get(sq); if (bq === undefined || dist[q] < dist[bq]) best.set(sq, q); }
    best.delete(sid);
    if (!best.size) return { ok: false, msg: 'From here the network goes nowhere yet' };

    function distM(a, b) { return Math.hypot(wrapDx(a.x - b.x, state.wsz), a.y - b.y) * mScale(state, (a.y + b.y) / 2); }
    // everyday trip: a job nearby (gravity model), at a stop they can reach
    var D0 = BAL.gravityM / mScale(state, home.y), lim = D0 * 6, loc = [], lw = 0, longS = [], gw = 0;
    function pickLocal() {
      state.blocks.forEach(function (b) {
        if (!(b.jobs > 0) || Math.abs(b.x - home.x) > lim || Math.abs(b.y - home.y) > lim) return;
        var st = nearG(b); if (st === null || !best.has(st)) return;
        var w = b.jobs * Math.exp(-Math.hypot(b.x - home.x, b.y - home.y) / D0);
        if (w > 0) { loc.push([b, st, w]); lw += w; }
      });
    }
    // long trip: another place 25 km+ away (flights fall off much more slowly than ground trips)
    function pickLong() {
      var attr = new Map();
      state.blocks.forEach(function (b) {
        var a = b.jobs + 0.3 * b.pop; if (!(a > 0)) return;
        var st = nearA(b); if (st === null || !best.has(st)) return;
        attr.set(st, (attr.get(st) || 0) + a);
      });
      attr.forEach(function (a, st) {
        var d = distM(S0, sMap.get(st)); if (d < BAL.longMinM) return;
        var w = a * Math.exp(-d / (d >= BAL.airMinM ? BAL.airGravityM : BAL.longGravityM)) * (d >= BAL.airMinM ? BAL.airRate / BAL.longRate : 1);
        if (w > 0) { longS.push([st, w]); gw += w; }
      });
    }
    var want = kind;
    if (want !== 'long') pickLocal();
    if (want !== 'local') pickLong();
    if (want === 'any') want = lw > 0 && (gw <= 0 || r() < 0.85) ? 'local' : 'long';
    var dest, to, destKind = want;
    if (want === 'local') {
      if (!(lw > 0)) return { ok: false, msg: 'No jobs within reach of the network from here yet', kinds: { long: gw > 0 } };
      var tl = r() * lw, pick = loc[loc.length - 1];
      for (var li = 0; li < loc.length; li++) { tl -= loc[li][2]; if (tl <= 0) { pick = loc[li]; break; } }
      dest = pick[0]; to = pick[1];
    } else {
      if (!(gw > 0)) return { ok: false, msg: 'No other town 25 km or more away can be reached from here yet', kinds: { local: lw > 0 } };
      var tg = r() * gw, pk = longS[longS.length - 1];
      for (var gi = 0; gi < longS.length; gi++) { tg -= longS[gi][1]; if (tg <= 0) { pk = longS[gi]; break; } }
      to = pk[0];
      var T = sMap.get(to), cand = [], cw = 0, rr2 = (all.find(function (R) { return R.id === to; }) || { r: 0 }).r;
      state.blocks.forEach(function (b) { if (Math.abs(b.x - T.x) > rr2 || Math.abs(b.y - T.y) > rr2) return; var a = b.jobs + 0.3 * b.pop; if (a > 0 && nearA(b) === to) { cand.push([b, a]); cw += a; } });
      var tc = r() * cw; dest = cand.length ? cand[cand.length - 1][0] : { x: T.x, y: T.y, jobs: 0, pop: 0 };
      for (var ci = 0; ci < cand.length; ci++) { tc -= cand[ci][1]; if (tc <= 0) { dest = cand[ci][0]; break; } }
    }
    // the route, as legs on lines with changes in between
    var chain = []; for (var c = best.get(to); c >= 0; c = prev[c]) chain.push(c); chain.reverse();
    var legs = [], changes = [], cur = null, load = state.stats && state.stats.edgeLoad || {};
    for (var k2 = 1; k2 < chain.length; k2++) {
      var ed = via[chain[k2]], A = nodes[chain[k2 - 1]], B = nodes[chain[k2]];
      if (ed.e) {
        if (!cur || cur.lid !== ed.e.lid) { cur = { lid: ed.e.lid, ids: [A.sid], min: 0, km: 0, load: 0 }; legs.push(cur); }
        cur.ids.push(B.sid); cur.min += ed.w; cur.km += ed.e.km; cur.load = Math.max(cur.load, load[ed.e.lid + ':' + ed.e.i] || 0);
      } else {
        changes.push({ at: A.sid, to: B.sid, walkM: ed.walk || 0, min: ed.w });
        cur = null;
      }
    }
    var walkIn = distM(home, S0), walkOut = distM(dest, sMap.get(to));
    // more than 2 km from the stop (an airport's 25 km reach) they do not walk: a lift, a taxi or local transport, about 25 km/h
    function accessMin(m) { return m > 2000 ? 5 + m / 416 : m / BAL.walkSpeed; }
    var total = accessMin(walkIn) + dist[best.get(to)] + accessMin(walkOut);
    return { ok: true, kind: destKind, airHome: airHome, home: { x: home.x, y: home.y, pop: home.pop }, dest: { x: dest.x, y: dest.y, jobs: dest.jobs, lm: dest.lm },
      from: sid, to: to, walkIn: walkIn, walkOut: walkOut, inMin: accessMin(walkIn), outMin: accessMin(walkOut), wait: BAL.waitMin, legs: legs, changes: changes, total: total, straightKm: distM(home, dest) / 1000 };
  }

  /* v99: quickest time in minutes from any of fromIds to every station, over working lines (no flights when groundOnly),
     with the same ride times, waits, changes and walking interchanges as the rest of the game. Returns a Map station id -> minutes. */
  function networkTimes(state, fromIds, groundOnly) {
    var sMap = stationMap(state), fx = getFx(state);
    var lines = state.lines.filter(function (L) { return L.stations.length >= 2 && L.vehicles > 0 && !fx.strike[L.id] && !(groundOnly && MODES[L.mode].straight); });
    var nodes = [], idx = new Map(), at = new Map(), adj = [];
    function node(s, l) { var k = s + '|' + l; if (!idx.has(k)) { idx.set(k, nodes.length); nodes.push(s); adj.push([]); if (!at.has(s)) at.set(s, []); at.get(s).push(nodes.length - 1); } return idx.get(k); }
    lines.forEach(function (L) {
      var m = MODES[L.mode];
      for (var j = 0; j < L.stations.length - 1; j++) {
        var a = sMap.get(L.stations[j]), b = sMap.get(L.stations[j + 1]); if (!a || !b) continue;
        var w = edgeM(state, a, b, m.straight) / 1000 / m.speed * 60 + m.dwellMin + (m.boardMin || 0);
        var na = node(a.id, L.id), nb = node(b.id, L.id); adj[na].push([nb, w]); adj[nb].push([na, w]);
      }
    });
    at.forEach(function (list) { list.forEach(function (x) { list.forEach(function (y) { if (x !== y) adj[x].push([y, BAL.transferMin]); }); }); });
    walkLinks(state, sMap, lines).forEach(function (wl) {
      var w = BAL.transferMin + wl.m / BAL.walkSpeed;
      (at.get(wl.a) || []).forEach(function (x) { (at.get(wl.b) || []).forEach(function (y) { adj[x].push([y, w]); adj[y].push([x, w]); }); });
    });
    var n = nodes.length, dist = new Float64Array(n).fill(Infinity), heap = [];
    function push(i, d) { heap.push([d, i]); var k = heap.length - 1; while (k > 0) { var p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; var t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p; } }
    function pop() { var top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; var k = 0; for (;;) { var l = 2 * k + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; var t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m; } } return top; }
    fromIds.forEach(function (id) { (at.get(id) || []).forEach(function (i) { if (dist[i] > BAL.waitMin) { dist[i] = BAL.waitMin; push(i, BAL.waitMin); } }); });
    while (heap.length) { var it = pop(), u = it[1]; if (it[0] > dist[u]) continue; adj[u].forEach(function (e) { var nd = dist[u] + e[1]; if (nd < dist[e[0]]) { dist[e[0]] = nd; push(e[0], nd); } }); }
    var out = new Map();
    for (var q = 0; q < n; q++) if (dist[q] < Infinity) { var sid = nodes[q]; if (!out.has(sid) || dist[q] < out.get(sid)) out.set(sid, dist[q]); }
    fromIds.forEach(function (id) { if (at.has(id)) out.set(id, 0); });
    return out;
  }

  function deleteLine(state, lineId) {
    var line = lineById(state, lineId);
    if (!line) return { ok: false };
    state.lines.forEach(function (o) { if (o.branchOf === lineId) delete o.branchOf; });   // its branches become lines of their own
    state.balance += line.vehicles * vehPrice(line) * 0.5;
    state.lines = state.lines.filter(function (L) { return L.id !== lineId; });
    return { ok: true };
  }

  function reverseLine(state, lineId) {
    var line = lineById(state, lineId);
    if (!line) return { ok: false };
    line.stations.reverse();
    line.flips.reverse();
    if (line.lastAdd) line.lastAdd = line.lastAdd === 'start' ? 'end' : 'start';
    return { ok: true };
  }

  function toggleFlip(state, lineId, segIdx) {
    var line = lineById(state, lineId);
    if (!line || segIdx < 0 || segIdx >= line.flips.length) return { ok: false };
    line.flips[segIdx] = !line.flips[segIdx];
    return { ok: true };
  }

  var api = {
    coverage: coverage, lineReach: lineReach, blocksAround: blocksAround, mScale: mScale, edgeM: edgeM, wrapX: wrapX, wrapDx: wrapDx, lineLenM: lineLenM, MODES: MODES, MODE_ORDER: MODE_ORDER, BAL: BAL, COLORS: COLORS,
    newState: newState, computeNetwork: computeNetwork, growSteps: growSteps, endDay: endDay, isUnlocked: isUnlocked,
    addStation: addStation, removeStation: removeStation, startLine: startLine, addStopToLine: addStopToLine,
    undoLastStop: undoLastStop, insertStopInLine: insertStopInLine, removeStopFromLine: removeStopFromLine, setVehicles: setVehicles, setVehicleCount: setVehicleCount, deleteLine: deleteLine, reverseLine: reverseLine,
    toggleFlip: toggleFlip, lineById: lineById, stationMap: stationMap, edgeLenPx: edgeLenPx, edgeLenFor: edgeLenFor,
    planLine: planLine, TIERS: TIERS, tierOf: tierOf, baseTier: baseTier, vehCap: vehCap, vehPrice: vehPrice, vehDay: vehDay, setTier: setTier, tierSwitchCost: tierSwitchCost,
    createBranch: createBranch, popFloor: popFloor, POPFLOOR: POPFLOOR, samplePassenger: samplePassenger, networkTimes: networkTimes, sharedWithParent: sharedWithParent, fixLineColor: fixLineColor, isLoop: isLoop, stopCount: stopCount, openLoop: openLoop, walkLinks: walkLinks,
    lineLenPx: lineLenPx, roundTripHours: roundTripHours, peakCapacity: peakCapacity, stopCost: stopCost,
    fmtMoney: fmtMoney, reachList: reachList, nearestReach: nearestReach, setHooks: function (h) { HOOKS = h || {}; }, getFx: getFx
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TGSim = api;
})(typeof window !== 'undefined' ? window : globalThis);
