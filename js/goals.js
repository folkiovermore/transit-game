/* Seasons, random events and goals. Plugs into the simulation through hooks (see setHooks in sim.js).
 * Everything lives in state.ev (events) and state.goals, so it is saved with the game. Pure functions, no DOM. */
(function (root) {
  'use strict';
  var S = (typeof module !== 'undefined' && module.exports) ? require('./sim.js') : root.TGSim;
  var MODES = S.MODES;

  var YEAR = 120;                                   // days in a game year
  var SEASONS = [
    { name: 'Spring', demand: 1.0, note: 'normal demand' },
    { name: 'Summer', demand: 1.06, note: 'tourists: 6% more riders' },
    { name: 'Autumn', demand: 1.0, note: 'normal demand' },
    { name: 'Winter', demand: 0.92, note: 'cold: 8% fewer riders' }
  ];
  function seasonOf(day) { return SEASONS[Math.floor(((day - 1) % YEAR) / (YEAR / 4))]; }

  /* ---------- small helpers ---------- */
  function rnd(state) {
    var e = state.ev;
    e.seed = (Math.imul(e.seed, 1664525) + 1013904223) >>> 0;
    return e.seed / 4294967296;
  }
  function pick(state, arr) { return arr[Math.floor(rnd(state) * arr.length) % arr.length]; }
  function lineName(L) { return L.name || ('Line ' + (L.n || L.id)); }
  function working(state) { return state.lines.filter(function (L) { return L.stations.length >= 2; }); }
  /* v178: points sorted into squares, so "is there one near here" looks at a few of them and not at the whole network. near(x, y, r, f): calls f for
     every point within r px each way (and some just outside) until f says true. */
  function gridOf(list, cell) {
    var g = new Map();
    list.forEach(function (p) { var cx = Math.floor(p.x / cell), col = g.get(cx); if (!col) g.set(cx, col = new Map()); var cy = Math.floor(p.y / cell), a = col.get(cy); if (a) a.push(p); else col.set(cy, [p]); });
    return function near(x, y, r, f) {
      for (var i = Math.floor((x - r) / cell), i1 = Math.floor((x + r) / cell); i <= i1; i++) {
        var col = g.get(i); if (!col) continue;
        for (var j = Math.floor((y - r) / cell), j1 = Math.floor((y + r) / cell); j <= j1; j++) { var a = col.get(j); if (a) for (var k = 0; k < a.length; k++) if (f(a[k])) return true; }
      }
      return false;
    };
  }
  function distM(state, a, b) { return Math.hypot(a.x - b.x, a.y - b.y) * S.mScale(state, (a.y + b.y) / 2); }
  function round5k(v) { return Math.max(5000, Math.round(v / 5000) * 5000); }
  function niceUp(v) {                               // next round number above v: 100, 250, 500, 1000, 2500 ... at any size
    if (!(v >= 100)) return 100;                     // v102: above 100M it used to return 1.5x v, so money goals in big games asked for nearly double the balance
    var p = Math.pow(10, Math.floor(Math.log10(v)));
    var steps = [1, 2.5, 5, 10];
    for (var i = 0; i < steps.length; i++) if (steps[i] * p > v) return steps[i] * p;
    return 10 * p;
  }
  function ceil3(v) {                                 // v102: round up to 3 significant digits (€25.38B -> €25.4B)
    if (v < 100) return Math.max(1, Math.ceil(v));
    var p = Math.pow(10, Math.floor(Math.log10(v)) - 2);
    return Math.ceil(v / p) * p;
  }
  var LM_M = 500;                                    // v137: a landmark counts with a stop within 500 m (was 400 m)
  var TOWN_M = 2500, AREA_M = 800;                    // v137: town and border-town requests 2.5 km (was 1 km), neighbourhoods 800 m (was 500 m)
  var SPOT_M = 1000;                                  // v103: "Serve the marked busy area" counts a stop within 1 km (was 400 m)
  var LONG_GOALS = { corridor: 1, capitals: 1, capitalsair: 1, roundworld: 1, busyair: 1, islandair: 1, national: 1, olympic: 1, borders: 1, metrocities: 1, famous: 1, regions: 1, wonder: 1, conthop: 1 };   // 180 days before they are retired
  var RETIRE_DAYS = 90;
  function goalDays(g) { return LONG_GOALS[g.key] ? 2 * RETIRE_DAYS : RETIRE_DAYS; }   // v125: how long a goal without a deadline stays                               // v102: a goal without a deadline that is still open after this many days makes way for a new one
  function niceRound(v) {                             // 2 significant digits
    if (v < 10) return Math.max(1, Math.round(v));
    var p = Math.pow(10, Math.floor(Math.log10(v)) - 1);
    return Math.round(v / p) * p;
  }
  var money = S.fmtMoney;

  /* ---------- events ---------- */
  function ensureEv(state) {
    if (!state.ev) state.ev = { list: [], seed: ((state.seed | 0) ^ 0x9e3779b9) >>> 0, nextId: 1 };
    return state.ev;
  }
  function activeEvents(state) {
    var ev = ensureEv(state);
    return ev.list.filter(function (e) { return state.day <= e.until; });
  }

  /* What the world looks like today: demand, cost and fare multipliers, reduced capacity, striking lines,
   * closed stops and rush areas. Newer events carry generic fields (dm, cm, fm, caps, closedIds, spot),
   * the first six keep their original fields so older saves still work. */
  function fx(state) {
    var out = { demand: seasonOf(state.day).demand, cost: 1, fare: 1, cap: {}, strike: {}, closed: {}, spots: [] };
    if (!state.ev) return out;
    state.ev.list.forEach(function (e) {
      if (state.day > e.until) return;
      if (e.type === 'strike') out.strike[e.lineId] = true;
      else if (e.type === 'closure') out.closed[e.stationId] = true;
      else if (e.type === 'fuel') out.cost *= e.mult;
      else if (e.type === 'storm') out.demand *= e.mult;
      else if (e.type === 'festival' || e.type === 'match') out.spots.push({ x: e.x, y: e.y, r: e.r, mult: e.mult });
      if (e.dm) out.demand *= e.dm;
      if (e.cm) out.cost *= e.cm;
      if (e.fm) out.fare *= e.fm;
      if (e.caps) Object.keys(e.caps).forEach(function (id) { out.cap[id] = Math.min(out.cap[id] || 1, e.caps[id]); });
      if (e.closedIds) e.closedIds.forEach(function (id) { out.closed[id] = true; });
      if (e.spot) out.spots.push({ x: e.spot.x, y: e.spot.y, r: e.spot.r, mult: e.spot.mult });
    });
    return out;
  }

  /* ---------- the event catalogue ---------- */
  var MODE_NAME = function (k) { return MODES[k].name.toLowerCase(); };
  function profitNow(state) { return Math.max(0, state.stats ? state.stats.profit : 0); }

  function spotEvent(title, text, r, mult, days, season) {
    return {
      good: true, season: season,
      needs: function (st, c) { return c.stations.length > 0; },
      build: function (st, e, c) {
        var s = pick(st, c.stations);
        e.spot = { x: s.x, y: s.y, r: r, mult: mult }; e.until = st.day + days - 1;
        e.title = title + ' near ' + s.name; e.text = text;
      }
    };
  }
  /* v75: events at real landmarks you serve (a stop on a working line within LM_M, 500 m since v137). */
  function lmNear(state, kinds) {
    // v166: stops go into every cell their circle touches, so a landmark looks in one cell only (number keys, no text): about 10x faster
    var sMap = S.stationMap(state), grid = new Map(), out = [], CELL = 256, seen = {}, want = {}, lms = state.landmarks || [];
    kinds.forEach(function (k) { want[k] = 1; });
    working(state).forEach(function (L) { L.stations.forEach(function (id) {
      if (seen[id]) return; seen[id] = 1;
      var q = sMap.get(id); if (!q) return;
      var r = LM_M / S.mScale(state, q.y) * 1.02, x1 = Math.floor((q.x + r) / CELL), y1 = Math.floor((q.y + r) / CELL);
      for (var gx = Math.floor((q.x - r) / CELL); gx <= x1; gx++) for (var gy = Math.floor((q.y - r) / CELL); gy <= y1; gy++) {
        var k = gx * 1e6 + gy, a = grid.get(k); if (a) a.push(q); else grid.set(k, [q]);
      }
    }); });
    for (var n = 0; n < lms.length; n++) {
      var l = lms[n]; if (!want[l.kind]) continue;
      var list = grid.get(Math.floor(l.x / CELL) * 1e6 + Math.floor(l.y / CELL)); if (!list) continue;
      for (var i = 0; i < list.length; i++) if (distM(state, list[i], l) <= LM_M) { out.push(l); break; }
    }
    return out;
  }
  function lmEvent(kinds, title, text, r, mult, days, season) {
    return {
      good: true, season: season, landmark: true,
      needs: function (st) { return lmNear(st, kinds).length > 0; },
      build: function (st, e) {
        var l = pick(st, lmNear(st, kinds));
        e.spot = { x: l.x, y: l.y, r: r, mult: mult }; e.until = st.day + days - 1; e.lm = l.id;
        e.title = title.replace('{name}', l.name); e.text = text;
      }
    };
  }
  function globalEvent(good, title, text, days, fields, season, weight) {
    return {
      good: good, season: season, weight: weight,
      needs: function (st, c) { return c.lines.length > 0; },
      build: function (st, e) { for (var k in fields) e[k] = fields[k]; e.until = st.day + days - 1; e.title = title; e.text = text; }
    };
  }
  function oneOff(good, title, factor, text, cap) {
    return {
      good: good, oneOff: true,
      needs: function (st, c) { return c.lines.length > 0 && (good || st.balance > 20000); },
      build: function (st, e) {
        var amt = Math.max(10000, Math.round(profitNow(st) * factor / 5000) * 5000);
        if (!good) amt = Math.min(amt, Math.max(5000, Math.round(st.balance * 0.25 / 5000) * 5000));
        e.money = good ? amt : -amt; e.until = st.day;
        e.title = title; e.text = text + ' ' + (good ? '+' : '-') + money(amt) + '.';
        st.balance += e.money;
      }
    };
  }
  function capEvent(title, text, days, mult, pickLines) {
    return {
      good: false,
      needs: function (st, c) { return pickLines(st, c, true).length > 0; },
      build: function (st, e, c) {
        var ls = pickLines(st, c, false);
        e.caps = {}; ls.forEach(function (L) { e.caps[L.id] = mult; });
        e.until = st.day + days - 1;
        e.title = title.replace('%', ls.length === 1 ? lineName(ls[0]) : ls.length + ' lines');
        e.text = text;
      }
    };
  }
  var anyLine = function (st, c, dry) { return dry ? c.lines : [pick(st, c.lines)]; };
  var nonBus = function (st, c, dry) { var l = c.lines.filter(function (L) { return L.mode !== 'bus'; }); return dry ? l : [pick(st, l)]; };
  var roadLines = function (st, c, dry) { var l = c.lines.filter(function (L) { return L.mode === 'bus' || L.mode === 'tram'; }); return dry ? l : l; };
  var oneMode = function (st, c, dry) {
    if (dry) return c.lines;
    var m = pick(st, c.lines).mode;
    return c.lines.filter(function (L) { return L.mode === m; });
  };

  var CATALOGUE = {
    // --- bad ---
    strike: {
      good: false,
      needs: function (st, c) { return c.lines.length > 0; },
      build: function (st, e, c) { var L = pick(st, c.lines); e.lineId = L.id; e.until = st.day + 2; e.title = 'Strike on ' + lineName(L); e.text = 'No service for 3 days. Only track and stop costs continue.'; }
    },
    fuel: {
      good: false,
      needs: function (st, c) { return c.lines.length > 0; },
      build: function (st, e) { e.mult = 1.5; e.until = st.day + 6; e.title = 'Fuel prices up'; e.text = 'Vehicle and track running costs are 50% higher for a week.'; }
    },
    closure: {
      good: false,
      needs: function (st, c) { return c.stations.length > 0; },
      build: function (st, e, c) { var s = pick(st, c.stations); e.stationId = s.id; e.until = st.day + 3; e.title = s.name + ' closed'; e.text = 'Closed for repairs for 4 days, so nobody boards or leaves there.'; }
    },
    storm: globalEvent(false, 'Storm', 'Fewer people travel for 2 days.', 2, { mult: 0.65 }),
    flu: globalEvent(false, 'Flu wave', 'One in five commuters stays home for 6 days.', 6, { dm: 0.8 }, null, 1),
    evasion: globalEvent(false, 'Fare dodging wave', 'Fewer people pay for their ticket: fares are 15% lower for 5 days.', 5, { fm: 0.85 }),
    pricewar: globalEvent(false, 'Taxi price war', 'Cheap taxis lure riders away: 12% fewer riders for a week.', 7, { dm: 0.88 }),
    breakdown: capEvent('Breakdowns on %', 'Vehicles are out of action, so capacity is 40% lower for 3 days.', 3, 0.6, anyLine),
    signal: capEvent('Signal failure on %', 'Trains crawl: capacity is halved for 2 days.', 2, 0.5, nonBus),
    roadworks: capEvent('Road works on %', 'Delays on bus and tram lines: capacity is 25% lower for 5 days.', 5, 0.75, roadLines),
    shortage: capEvent('Driver shortage on %', 'Not enough crew: capacity is 20% lower for 5 days.', 5, 0.8, oneMode),
    flood: {
      good: false,
      needs: function (st, c) { return c.stations.length > 1; },
      build: function (st, e, c) {
        var a = pick(st, c.stations), b = pick(st, c.stations.filter(function (s) { return s.id !== a.id; }));
        e.closedIds = [a.id, b.id]; e.until = st.day + 2;
        e.title = 'Flooding at ' + a.name + ' and ' + b.name; e.text = 'Both stops closed for 3 days.';
      }
    },
    vandal: oneOff(false, 'Vandalism', 0.6, 'Repairs after a bad night.'),
    // --- good ---
    festival: {
      good: true,
      needs: function (st, c) { return c.stations.length > 0; },
      build: function (st, e, c) { var s = pick(st, c.stations); e.x = s.x; e.y = s.y; e.stationId = s.id; e.r = 1500; e.mult = 3; e.until = st.day + 2; e.title = 'Festival near ' + s.name; e.text = 'Crowds in the area for 3 days. Serve them while it lasts.'; }
    },
    match: {
      good: true,
      needs: function (st, c) { return c.stations.length > 0; },
      build: function (st, e, c) {
        var sd = lmServed(st).filter(function (l) { return l.kind === 'stadium'; });
        if (sd.length) { var l = pick(st, sd); e.x = l.x; e.y = l.y; e.r = 1200; e.mult = 4; e.until = st.day + 1; e.title = 'Big match at ' + l.name; e.text = 'A rush of fans around the stadium for 2 days.'; return; }   // v73: a real stadium you serve
        var s = pick(st, c.stations); e.x = s.x; e.y = s.y; e.stationId = s.id; e.r = 1200; e.mult = 4; e.until = st.day + 1; e.title = 'Big match near ' + s.name; e.text = 'A rush of riders around this stop for 2 days.';
      }
    },
    concert: spotEvent('Concert', 'A sold-out show: a big rush of riders for one day.', 1000, 3.5, 1),
    cupfinal: lmEvent(['stadium'], 'Cup final at {name}', 'The biggest match of the year: fans from everywhere for one day.', 1500, 6, 1),
    stadiumgig: lmEvent(['stadium'], 'Stadium concert at {name}', 'A world tour stops here: two sold-out nights.', 1400, 4.5, 2, 'Summer'),
    exhibition: lmEvent(['museum'], 'Blockbuster exhibition at {name}', 'Queues around the block for a week.', 800, 2.5, 7),
    parkrush: lmEvent(['themepark'], 'Summer rush at {name}', 'School holidays: the park is packed for 5 days.', 1500, 3, 5, 'Summer'),
    zoobaby: lmEvent(['zoo'], 'New baby animal at {name}', 'Everyone wants to see it: busy for 5 days.', 1000, 2.5, 5, 'Spring'),
    sales: lmEvent(['mall'], 'Big sales at {name}', 'Bargain hunters for 3 days.', 1000, 3, 3, 'Winter'),
    lights: lmEvent(['attraction'], 'Light festival at {name}', 'Evening crowds for 3 days.', 1500, 3, 3, 'Winter'),
    graduation: lmEvent(['university'], 'Graduation week at {name}', 'Families from far and wide for 4 days.', 1200, 2, 4, 'Summer'),
    opendays: lmEvent(['university'], 'Open days at {name}', 'Future students visit for 2 days.', 1000, 1.8, 2, 'Autumn'),
    market: spotEvent('Market days', 'A busy market keeps the area full for 5 days.', 800, 2, 5),
    marathon: spotEvent('City marathon', 'Thousands of runners and spectators across a wide area for a day.', 2500, 2, 1),
    xmas: spotEvent('Christmas market', 'Winter crowds for 3 days.', 1500, 2.5, 3, 'Winter'),
    beach: spotEvent('Beach weather', 'Everyone heads out for 3 days.', 3000, 2, 3, 'Summer'),
    tourists: globalEvent(true, 'Tourist boom', 'Visitors everywhere: 20% more riders for 5 days.', 5, { dm: 1.2 }),
    surge: globalEvent(true, 'Back-to-work week', 'Commuting is up: 15% more riders for 4 days.', 4, { dm: 1.15 }),
    cheapfuel: globalEvent(true, 'Cheap fuel', 'Running costs are 20% lower for a week.', 7, { cm: 0.8 }),
    subsidy: oneOff(true, 'Government subsidy', 1.5, 'A grant for public transport.'),
    sponsor: oneOff(true, 'Sponsor deal', 1.0, 'A company pays to advertise on your network.')
  };
  var EVENT_TYPES = Object.keys(CATALOGUE);

  function spawnEvent(state, forceType) {
    var ev = ensureEv(state);
    var lines = working(state);
    if (!lines.length) return null;
    var sMap = S.stationMap(state), stations = [], seen = {};
    lines.forEach(function (L) { L.stations.forEach(function (id) { if (!seen[id] && sMap.get(id)) { seen[id] = true; stations.push(sMap.get(id)); } }); });
    var ctx = { lines: lines, stations: stations };
    var season = seasonOf(state.day).name, running = activeEvents(state).map(function (e) { return e.type; });
    var wantGood = rnd(state) < 0.45;
    var pool = EVENT_TYPES.filter(function (t) {
      var d = CATALOGUE[t];
      if (forceType) return t === forceType && d.needs(state, ctx);
      return d.good === wantGood && (!d.season || d.season === season) && running.indexOf(t) < 0 && d.needs(state, ctx);
    });
    if (!pool.length) return null;
    var lmPool = pool.filter(function (t) { return CATALOGUE[t].landmark; });
    if (!forceType && lmPool.length && rnd(state) < 0.5) pool = lmPool;   // v75: once you serve landmarks, half the good events happen at them
    var type = pick(state, pool), def = CATALOGUE[type];
    var e = { id: ev.nextId++, type: type, good: def.good, start: state.day };
    def.build(state, e, ctx);
    ev.list.push(e);
    return e;
  }

  function eventsDaily(state) {
    var ev = ensureEv(state), out = [];
    ev.list = ev.list.filter(function (e) {
      if (state.day > e.until) { out.push({ type: 'eventEnd', event: e }); return false; }
      return true;
    });
    if (state.day > 4 && activeEvents(state).length < 2 && rnd(state) < 0.10) {
      var e = spawnEvent(state);
      if (e) out.push({ type: 'event', event: e });
    }
    return out;
  }

  /* ---------- goals ---------- */
  var CONTINENT = {};
  [['Europe', 'AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA VA XK'],
   ['Asia', 'AE AF AM AZ BD BH BN BT CN GE HK ID IL IN IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TL TM TR TW UZ VN YE'],
   ['North America', 'AG BB BS BZ CA CR CU DM DO GD GT HN HT JM KN LC MX NI PA PR SV TT US VC'],
   ['South America', 'AR BO BR CL CO EC GY PE PY SR UY VE'],
   ['Africa', 'AO BF BI BJ BW CD CF CG CI CM CV DJ DZ EG ER ET GA GH GM GN GQ GW KE KM LR LS LY MA MG ML MR MU MW MZ NA NE NG RW SC SD SL SN SO SS ST SZ TD TG TN TZ UG ZA ZM ZW'],
   ['Oceania', 'AU FJ NZ PG SB VU WS TO KI MH FM PW NR TV']].forEach(function (c) { c[1].split(' ').forEach(function (k) { CONTINENT[k] = c[0]; }); });
  var LM_W = { stadium: 400, themepark: 300, zoo: 200, mall: 250, attraction: 120, museum: 100 }, LM_ICON = { stadium: '🏟', themepark: '🎢', zoo: '🦁', mall: '🛍', attraction: '⭐', museum: '🏛' };
  function lmServed(state) {   // landmarks with a stop on a working line within LM_M, 500 m since v137 (v83: grid lookup, thousands of landmarks)
    return lmNear(state, Object.keys(LM_W));
  }
  function pickUsed(state, m, filter) {
    var c = Object.keys(m.modeCount).filter(filter || function () { return true; });
    return c.length ? c[Math.floor(rnd(state) * c.length) % c.length] : null;
  }
  function modeName(k) { return MODES[k].name.toLowerCase(); }

  function ensureGoals(state) {
    if (!state.goals) state.goals = { active: [], done: [], count: 0, failed: 0, earned: 0, nextId: 1 };
    ensureEv(state);
    var G = state.goals;
    // v117: the 6 goals retired in Monika's game before v116 kept no record; put them in the missed list once (titles and days from her
    // day-1289 to day-1494 saves: a goal is retired on the day it turns 90 days old; the first two on loading v102 on day 1289)
    if (!G.v192) { G.v192 = 1; if (G.recent) G.recent = G.recent.filter(function (k) { return k !== 'famous'; }); }   // v192: 11 new famous routes, so that goal may come back at once
    if (!G.rbf) {
      G.rbf = 1;
      var past = [['Airline: 120,000 riders a day on one route', 1289], ['Save up €29715.8M', 1289], ['A star line: €82.5M a day', 1381], ['28 walking interchanges', 1417], ['Run lines in 7 separate places', 1471], ['Serve 530 landmarks', 1478]];
      if ((G.retired || 0) >= 2 && G.count >= 75 && !(G.missed || []).some(function (d) { return d.retired; })) {
        G.missed = G.missed || [];
        past.slice(0, G.retired).forEach(function (p) { if (state.day >= p[1]) G.missed.push({ title: p[0], day: p[1], retired: 1 }); });
        G.missed.sort(function (a, b) { return b.day - a.day; });
        if (G.missed.length > 25) G.missed.length = 25;
      }
    }
    return G;
  }

  function metrics(state) {
    var lines = working(state), sMap = S.stationMap(state);
    var m = { lines: lines.length, maxKm: 0, modes: {}, ccs: [], stationsWithCc: 0, maxLineProfit: 0, allBus: lines.length > 0, maxLoad: 0, stuck: 0, vehicles: 0, maxHub: 0, planeRiders: 0, profitable: 0, stops: 0, maxStops: 0, crossBorder: false, kmMode: {}, named: 0, maxLineRiders: 0, waiting: 0, reachPop: 0, reachJobs: 0, totalPop: 0, totalJobs: 0, maxLoopStops: 0, modeHub: 0, airHub: 0, modeCount: {}, modeFleet: {}, modeRiders: {}, groundKm: 0, netModes: 0, conts: [], real: 0, walks: 0, upgraded: 0, topTier: 0, minLoad: 99, lmServed: 0, stadiums: 0, maxLineKmGround: 0 };
    var stModes = {}, stPlanes = {};
    var hubCount = {};
    var stats = state.stats || { lines: {}, riders: 0, profit: 0 };
    var ids = [], seen = {};
    lines.forEach(function (L) {
      m.maxKm = Math.max(m.maxKm, S.lineLenM(state, L, sMap) / 1000);
      m.modes[L.mode] = true; m.vehicles += L.vehicles;
      var lkm = S.lineLenM(state, L, sMap) / 1000;
      m.kmMode[L.mode] = Math.max(m.kmMode[L.mode] || 0, lkm); m.maxStops = Math.max(m.maxStops, S.stopCount ? S.stopCount(L) : L.stations.length);
      var lcc = [];
      L.stations.forEach(function (sid) { var q = sMap.get(sid); if (q && q.cc && lcc.indexOf(q.cc) < 0) lcc.push(q.cc); });
      if (lcc.length >= 2) { m.crossBorder = true; if (L.mode !== 'plane') m.groundBorder = true; }
      L.stations.forEach(function (sid) { hubCount[sid] = (hubCount[sid] || 0) + 1; m.maxHub = Math.max(m.maxHub, hubCount[sid]); });
      // v66 goal data
      if (S.isLoop && S.isLoop(L)) m.maxLoopStops = Math.max(m.maxLoopStops, S.stopCount(L));
      m.modeCount[L.mode] = (m.modeCount[L.mode] || 0) + 1;
      m.modeFleet[L.mode] = (m.modeFleet[L.mode] || 0) + L.vehicles;
      if (L.mode !== 'plane') m.groundKm += lkm;
      L.stations.forEach(function (sid) {
        var o = stModes[sid] || (stModes[sid] = {}); o[L.mode] = 1; m.modeHub = Math.max(m.modeHub, Object.keys(o).length);
        if (L.mode === 'plane') { stPlanes[sid] = (stPlanes[sid] || 0) + 1; m.airHub = Math.max(m.airHub, stPlanes[sid]); }
      });
      if (L.mode !== 'bus') m.allBus = false;
      var TT = S.TIERS && S.TIERS[L.mode];   // v83 goal data: vehicle types, ground length
      if (TT && L.tier !== undefined && L.tier > S.baseTier(L.mode)) m.upgraded++;
      if (TT && L.tier === TT.length - 1) m.topTier++;
      if (L.mode !== 'plane') m.maxLineKmGround = Math.max(m.maxLineKmGround, lkm);
      var ls = stats.lines[L.id];
      if (ls) {
        m.maxLineProfit = Math.max(m.maxLineProfit, ls.profit); m.maxLoad = Math.max(m.maxLoad, ls.load);
        if (ls.profit > 0) m.profitable++;
        if (L.mode === 'plane') m.planeRiders = Math.max(m.planeRiders, ls.riders);
        m.maxLineRiders = Math.max(m.maxLineRiders, ls.riders);
        m.modeRiders[L.mode] = Math.max(m.modeRiders[L.mode] || 0, ls.riders);
        if (ls.load >= 0.95 && L.vehicles >= S.BAL.maxVehicles) m.stuck++;     // full and cannot take more vehicles
        if (L.vehicles > 0) m.minLoad = Math.min(m.minLoad, ls.load);
      }
      L.stations.forEach(function (id) {
        if (seen[id]) return; seen[id] = true; ids.push(id);
        var s = sMap.get(id);
        if (s && s.cc !== undefined) m.stationsWithCc++;
        if (s && s.cc && m.ccs.indexOf(s.cc) < 0) m.ccs.push(s.cc);
      });
    });
    m.stops = ids.length;
    ids.forEach(function (id) { var q = sMap.get(id); if (q && q.real) m.real++; });
    m.walks = (stats.walk || []).length;
    if (m.minLoad === 99) m.minLoad = 0;
    var lsv = lmServed(state); m.lmServed = lsv.length; m.lmKinds = {}; lsv.forEach(function (l) { m.lmKinds[l.kind] = (m.lmKinds[l.kind] || 0) + 1; }); m.stadiums = lsv.filter(function (l) { return l.kind === 'stadium'; }).length;
    m.ccs.forEach(function (cc) { var ct = CONTINENT[cc]; if (ct && m.conts.indexOf(ct) < 0) m.conts.push(ct); });
    // modes joined into one network by shared stations
    var np = {};
    function nf(a) { while (np[a] !== undefined && np[a] !== a) a = np[a]; return a; }
    lines.forEach(function (L) { var r0 = nf(L.stations[0]); if (np[r0] === undefined) np[r0] = r0; L.stations.forEach(function (sid) { var r = nf(sid); if (np[r] === undefined) np[r] = r; if (r !== r0) np[r] = r0; }); });
    var wlk = (state.stats && state.stats.walk) || [];
    wlk.forEach(function (w) { if (np[w.a] === undefined || np[w.b] === undefined) return; var ra = nf(w.a), rb = nf(w.b); if (ra !== rb) np[rb] = ra; });
    var netM = {};
    lines.forEach(function (L) { var r = nf(L.stations[0]); (netM[r] || (netM[r] = {}))[L.mode] = 1; });
    Object.keys(netM).forEach(function (r) { m.netModes = Math.max(m.netModes, Object.keys(netM[r]).length); });
    state.stations.forEach(function (q) { if (q.custom) m.named++; });
    var wt = state.stats && state.stats.waiting;
    if (wt) Object.keys(wt).forEach(function (k) { m.waiting += wt[k] || 0; });
    // v83: coverage scans every home and job block, so it is worked out once per new set of numbers (state.stats), not on every goal check
    var cv = state.stats && state.stats.cov ? state.stats.cov   // v178: also while areas are loading (a second behind; counting a million squares again froze phones)   // v127: worked out with the day's numbers
      : state.stats && state.stats._cov && state.stats._covN === state.blocks.length ? state.stats._cov : S.coverage(state);
    if (state.stats) { try { Object.defineProperty(state.stats, '_cov', { value: cv, enumerable: false, configurable: true, writable: true }); Object.defineProperty(state.stats, '_covN', { value: state.blocks.length, enumerable: false, configurable: true, writable: true }); } catch (e) { /* ignore */ } }
    m.reachPop = cv.popReached; m.reachJobs = cv.jobsReached; m.totalPop = cv.pop; m.totalJobs = cv.jobs;
    // separate places: stops that share a line or sit within 15 km of each other belong together
    var parent = {};
    ids.forEach(function (id) { parent[id] = id; });
    function find(a) { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; }
    function join(a, b) { parent[find(a)] = find(b); }
    lines.forEach(function (L) { for (var i = 1; i < L.stations.length; i++) join(L.stations[0], L.stations[i]); });
    var pts = ids.map(function (id) { var q = sMap.get(id); return { id: id, q: q, x: q.x, y: q.y, lim: 15000 / S.mScale(state, q.y) * 1.001 }; });   // v166: far pairs (nearly all of a million) are left out before anything else
    for (var i = 0; i < pts.length; i++) for (var j = i + 1, A = pts[i]; j < pts.length; j++) {
      var B = pts[j], lim = A.lim > B.lim ? A.lim : B.lim, dx = A.x - B.x, dy = A.y - B.y;
      if (dx > lim || dx < -lim || dy > lim || dy < -lim || find(A.id) === find(B.id)) continue;
      if (distM(state, A.q, B.q) <= 15000) join(A.id, B.id);
    }
    var roots = {};
    ids.forEach(function (id) { roots[find(id)] = true; });
    m.places = Object.keys(roots).length;
    return m;
  }

  /* ---------- v161: numbers for the newer goals and badges ----------
     Worked out only when a goal or an unearned badge asks for them, and once per metrics object m. */
  var OLYMPIC = [['Athens', 'GR'], ['Paris', 'FR'], ['St. Louis', 'US'], ['London', 'GB'], ['Stockholm', 'SE'], ['Antwerpen', 'BE'], ['Amsterdam', 'NL'], ['Los Angeles', 'US'], ['Berlin', 'DE'], ['Helsinki', 'FI'], ['Melbourne', 'AU'], ['Rome', 'IT'],
    ['Tokyo', 'JP'], ['Mexico City', 'MX'], ['Munich', 'DE'], ['Montréal', 'CA'], ['Moscow', 'RU'], ['Seoul', 'KR'], ['Barcelona', 'ES'], ['Atlanta', 'US'], ['Sydney', 'AU'], ['Beijing', 'CN'], ['Rio de Janeiro', 'BR']];   // Summer Games 1896-2024: 23 cities
  var CITY_M = 10000, LM_PLURAL = { museum: 'museums', zoo: 'zoos', themepark: 'theme parks', stadium: 'stadiums' };
  function memo(m, key, f) { if (!m._x) Object.defineProperty(m, '_x', { value: {}, enumerable: false }); return m._x[key] !== undefined ? m._x[key] : (m._x[key] = f()); }
  function placeOf(n, cc) { var b = null; (PLACE_BY_NAME[normName(n)] || []).forEach(function (P) { if (P.cc === cc && !P.d && (!b || P.p > b.p)) b = P; }); return b; }
  function reachStops(state, m) { return memo(m, 'stops', function () { return groundStops(state, true); }); }
  function cityReached(state, m, P) {   // a stop within 10 km of the centre, or an airport within 25 km (the same as for capitals)
    var st = reachStops(state, m);
    for (var i = 0; i < st.length; i++) { var q = st[i].s; if (Math.abs(q.x - P.x) < 6000 && Math.abs(q.y - P.y) < 6000 && distM(state, q, P) <= (st[i].air ? CAPITAL_AIR_M : CITY_M)) return true; }
    return false;
  }
  function splitReached(state, m, list) {   // -> { served: [places], missing: [places, nearest to your stops first] }
    var o = { served: [], missing: [] }, st = reachStops(state, m);
    list.forEach(function (P) {   // v168: one pass for both questions
      var d = Infinity, hit = false;
      for (var i = 0; i < st.length; i++) {
        var q = st[i].s, dx = Math.abs(q.x - P.x), dy = Math.abs(q.y - P.y), e = dx + dy;
        if (e < d) d = e;
        if (dx < 6000 && dy < 6000 && distM(state, q, P) <= (st[i].air ? CAPITAL_AIR_M : CITY_M)) { hit = true; break; }
      }
      if (hit) o.served.push(P); else o.missing.push({ P: P, d: d });
    });
    o.missing = o.missing.sort(function (a, b) { return a.d - b.d; }).map(function (q) { return q.P; });
    return o;
  }
  function millions(state, m) { return memo(m, 'mil', function () { return splitReached(state, m, (PLACES || []).filter(function (P) { return !P.d && !P.sat && P.p >= 1e6; })); }); }
  function olympics(state, m) { return memo(m, 'oly', function () { return splitReached(state, m, OLYMPIC.map(function (o) { return placeOf(o[0], o[1]); }).filter(Boolean)); }); }
  function borders(state, m) {   // pairs of countries joined by one line on the ground or water
    return memo(m, 'bord', function () {
      var sMap = S.stationMap(state), out = {};
      working(state).forEach(function (L) {
        if (L.vehicles <= 0 || MODES[L.mode].straight) return;
        var c = {}; L.stations.forEach(function (id) { var q = sMap.get(id); if (q && q.cc) c[q.cc] = 1; });
        c = Object.keys(c).sort(); for (var i = 0; i < c.length; i++) for (var j = i + 1; j < c.length; j++) out[c[i] + '-' + c[j]] = 1;
      });
      return Object.keys(out);
    });
  }
  function townStats(state, m) {   // per town: lines and modes on the ground; metro towns: the town where a metro line has most of its stops
    return memo(m, 'town', function () {
      var sMap = S.stationMap(state), T = {}, met = {}, o = { lines: null, modes: null, metro: [], all: [] };
      working(state).forEach(function (L) {
        if (L.vehicles <= 0 || MODES[L.mode].straight) return;
        var c = {}, top = null; L.stations.forEach(function (id) { var k = cityKey(sMap.get(id)); if (k) { c[k] = (c[k] || 0) + 1; if (!top || c[k] > c[top]) top = k; } });
        Object.keys(c).forEach(function (k) { var t = T[k] = T[k] || { town: k.slice(k.indexOf('|') + 1), key: k, n: 0, modes: {} }; if (!L.branchOf) t.n++; t.modes[L.mode] = 1; });
        if (L.mode === 'metro' && top) met[top] = 1;
      });
      Object.keys(T).forEach(function (k) { var t = T[k]; t.nm = Object.keys(t.modes).length; o.all.push(t); if (!o.lines || t.n > o.lines.n) o.lines = t; if (!o.modes || t.nm > o.modes.nm) o.modes = t; });
      // a London line may have most stops in Hillingdon and another in Westminster: metro towns within 30 km of each other are one city
      var pts = Object.keys(met).map(function (k) { var a = null; state.stations.some(function (q) { if (cityKey(q) === k) { a = q; return true; } return false; }); return { k: k, s: a }; }), used = [];
      pts.forEach(function (p) { if (!used.some(function (u) { return distM(state, u.s, p.s) < 30000; })) { used.push(p); o.metro.push(p.k.slice(p.k.indexOf('|') + 1)); } });
      return o;
    });
  }
  function topCities(cc) {   // the 5 biggest cities of a country (no suburbs or districts)
    return (PLACES || []).filter(function (P) { return P.cc === cc && !P.d && !P.sat && P.p >= 50000; }).sort(function (a, b) { return b.p - a.p; }).slice(0, 5);
  }
  /* v176: the regions of a country, each with its main city (~ : either one counts). Only countries where every region has a city in data/cities.json. */
  var REGIONS = {
    PL: "Dolnośląskie:Wrocław|Kujawsko-Pomorskie:Bydgoszcz~Toruń|Lubelskie:Lublin|Lubuskie:Gorzów Wielkopolski~Zielona Góra|Łódzkie:Łódź|Małopolskie:Kraków|Mazowieckie:Warsaw|Opolskie:Opole|Podkarpackie:Rzeszów|Podlaskie:Białystok|Pomorskie:Gdańsk|Śląskie:Katowice|Świętokrzyskie:Kielce|Warmińsko-Mazurskie:Olsztyn|Wielkopolskie:Poznań|Zachodniopomorskie:Szczecin",
    DE: "Baden-Württemberg:Stuttgart|Bavaria:Munich|Berlin:Berlin|Brandenburg:Potsdam|Bremen:Bremen|Hamburg:Hamburg|Hesse:Wiesbaden|Lower Saxony:Hannover|Mecklenburg-Vorpommern:Schwerin|North Rhine-Westphalia:Düsseldorf|Rhineland-Palatinate:Mainz|Saarland:Saarbrücken|Saxony:Dresden|Saxony-Anhalt:Magdeburg|Schleswig-Holstein:Kiel|Thuringia:Erfurt",
    FR: "Auvergne-Rhône-Alpes:Lyon|Bourgogne-Franche-Comté:Dijon|Brittany:Rennes|Centre-Val de Loire:Orléans|Corsica:Ajaccio|Grand Est:Strasbourg|Hauts-de-France:Lille|Île-de-France:Paris|Normandy:Rouen|Nouvelle-Aquitaine:Bordeaux|Occitanie:Toulouse|Pays de la Loire:Nantes|Provence-Alpes-Côte d'Azur:Marseille",
    ES: "Andalusia:Sevilla|Aragon:Zaragoza|Asturias:Oviedo|Balearic Islands:Palma|Basque Country:Gasteiz / Vitoria|Canary Islands:Las Palmas de Gran Canaria~Santa Cruz de Tenerife|Cantabria:Santander|Castile and León:Valladolid|Castilla-La Mancha:Toledo|Catalonia:Barcelona|Extremadura:Mérida|Galicia:Santiago de Compostela|La Rioja:Logroño|Madrid:Madrid|Murcia:Murcia|Navarre:Pamplona|Valencian Community:Valencia",
    IT: "Abruzzo:L'Aquila|Aosta Valley:Aosta|Apulia:Bari|Basilicata:Potenza|Calabria:Catanzaro|Campania:Naples|Emilia-Romagna:Bologna|Friuli Venezia Giulia:Trieste|Lazio:Rome|Liguria:Genoa|Lombardy:Milan|Marche:Ancona|Molise:Campobasso|Piedmont:Turin|Sardinia:Cagliari|Sicily:Palermo|Trentino-Alto Adige:Trento|Tuscany:Florence|Umbria:Perugia|Veneto:Venice",
    PT: "Aveiro:Aveiro|Beja:Beja|Braga:Braga|Bragança:Bragança|Castelo Branco:Castelo Branco|Coimbra:Coimbra|Évora:Évora|Faro:Faro|Guarda:Guarda|Leiria:Leiria|Lisbon:Lisbon|Portalegre:Portalegre|Porto:Porto|Santarém:Santarém|Setúbal:Setúbal|Viana do Castelo:Viana do Castelo|Vila Real:Vila Real|Viseu:Viseu",
    CZ: "Prague and Central Bohemia:Prague|South Bohemia:České Budějovice|Plzeň:Plzeň~Pilsen|Karlovy Vary:Karlovy Vary|Ústí nad Labem:Ústí nad Labem|Liberec:Liberec|Hradec Králové:Hradec Králové|Pardubice:Pardubice|Vysočina:Jihlava|South Moravia:Brno|Olomouc:Olomouc|Moravia-Silesia:Ostrava|Zlín:Zlín",
    NL: "Drenthe:Assen|Flevoland:Lelystad|Friesland:Leeuwarden|Gelderland:Arnhem|Groningen:Groningen|Limburg:Maastricht|North Brabant:s-Hertogenbosch~'s-Hertogenbosch~Den Bosch|North Holland:Haarlem|Overijssel:Zwolle|South Holland:The Hague~Den Haag|Utrecht:Utrecht|Zeeland:Middelburg"
  };
  var REGION_WORD = { PL: 'voivodeship', DE: 'state', PT: 'district', NL: 'province', ES: 'autonomous community' };
  function regionsOf(state, m, cc) {   // -> { served: ['Lubelskie (Lublin)'], missing: [the same, nearest to your stops first] }
    return memo(m, 'reg' + cc, function () {
      var o = { served: [], missing: [] }, st = memo(m, 'gstops', function () { return groundStops(state); });
      REGIONS[cc].split('|').forEach(function (row) {
        var a = row.split(':'), hit = null, best = null;
        a[1].split('~').forEach(function (n) {
          var P = placeOf(n, cc), d = Infinity; if (!P) return;
          st.forEach(function (q) { var e = Math.hypot(q.x - P.x, q.y - P.y); if (e < d) { d = e; } });
          if (!best || d < best.d) best = { P: P, d: d };
        });
        if (!best) return;
        hit = st.some(function (q) { return Math.abs(q.x - best.P.x) < 6000 && Math.abs(q.y - best.P.y) < 6000 && distM(state, q, best.P) <= CITY_M; });
        var nm = a[0] === best.P.n ? a[0] : a[0] + ' (' + best.P.n + ')';
        if (hit) o.served.push(nm); else o.missing.push({ n: nm, d: best.d });
      });
      o.missing = o.missing.sort(function (x, y) { return x.d - y.d; }).map(function (q) { return q.n; });
      return o;
    });
  }
  /* v176: famous routes, each stop checked against at least one source (see README); real lines of any kind, with changes, may join them */
  var FAMOUS = [
    ['Orient Express', 'the 1888-89 timetable of the most famous train of all', 'Paris:FR|Munich:DE|Vienna:AT|Budapest:HU|Belgrade:RS|Istanbul:TR'],
    ['Simplon Orient Express', 'the southern Orient Express, through the Simplon Tunnel from 1919', 'Paris:FR|Lausanne:CH|Milan:IT|Venice:IT|Belgrade:RS|Sofia:BG|Istanbul:TR'],
    ['Nord Express', 'the luxury train of 1896, sent to Warsaw after the First World War', 'Paris:FR|Köln:DE|Hannover:DE|Berlin:DE|Warsaw:PL'],
    ['Sud Express', 'from Paris to Lisbon, by way of Salamanca since 1895', 'Paris:FR|Bordeaux:FR|Salamanca:ES|Lisbon:PT'],
    ['Rheingold', 'the 1928 luxury train along the Rhine', 'Amsterdam:NL|Düsseldorf:DE|Köln:DE|Mainz:DE|Mannheim:DE|Karlsruhe:DE|Basel:CH'],
    ['Flying Scotsman', 'the classic train from London to Scotland', 'London:GB|York:GB|Newcastle upon Tyne:GB|Edinburgh:GB'],
    ['Camino de Santiago', 'the French Way of the pilgrims across Spain', 'Pamplona:ES|Logroño:ES|Burgos:ES|León:ES|Ponferrada:ES|Santiago de Compostela:ES'],
    ['Via Francigena', 'the pilgrims\' road from Canterbury to Rome', 'Canterbury:GB|Reims:FR|Besançon:FR|Lausanne:CH|Aosta:IT|Pavia:IT|Lucca:IT|Siena:IT|Rome:IT'],
    ['Amber Road', 'the ancient trade route from the Baltic to the Danube', 'Gdańsk:PL|Bydgoszcz:PL|Konin:PL|Kalisz:PL|Wrocław:PL|Kłodzko:PL|Brno:CZ|Vienna:AT'],
    ['Route 66', 'the Mother Road across America', 'Chicago:US|St. Louis:US|Tulsa:US|Oklahoma City:US|Amarillo:US|Albuquerque:US|Flagstaff:US|Los Angeles:US'],
    ['California Zephyr', 'the train over the Rockies and the Sierra Nevada', 'Chicago:US|Omaha:US|Denver:US|Salt Lake City:US|Reno:US|Oakland:US'],
    ['Acela', 'the fast line of the American east coast', 'Boston:US|New York City:US|Philadelphia:US|Baltimore:US|Washington, D.C.:US'],
    // v192: a place that is not in data/cities.json carries its own coordinates (name:country:latitude:longitude)
    ['Trans-Siberian', 'the longest railway line in the world, from Moscow to the Pacific', 'Moscow:RU|Perm:RU|Yekaterinburg:RU|Omsk:RU|Novosibirsk:RU|Krasnoyarsk:RU|Irkutsk:RU|Ulan-Ude:RU|Chita:RU|Khabarovsk:RU|Vladivostok:RU'],
    ['Tokaido Shinkansen', 'the first high-speed line in the world', 'Tokyo:JP|Yokohama:JP|Nagoya:JP|Kyoto:JP|Osaka:JP'],
    ['Coast Starlight', 'the train along the west coast of America', 'Seattle:US|Portland:US:45.523:-122.676|Sacramento:US|Oakland:US|San Jose:US|Santa Barbara:US|Los Angeles:US'],
    ['Silk Road', 'the caravans across China, along the Hexi Corridor and round the desert', 'Xi\'an:CN:34.258:108.929|Lanzhou:CN|Zhangye:CN|Jiayuguan:CN|Dunhuang:CN:40.142:94.662|Turpan:CN|Kashgar:CN'],
    ['The Ghan', 'the train through the middle of Australia', 'Adelaide:AU|Alice Springs:AU|Katherine:AU:-14.465:132.264|Darwin:AU'],
    ['Indian Pacific', 'the train from one ocean to the other', 'Sydney:AU|Broken Hill:AU|Adelaide:AU|Kalgoorlie:AU:-30.749:121.466|Perth:AU'],
    ['The Canadian', 'the train across Canada', 'Toronto:CA|Winnipeg:CA|Saskatoon:CA|Edmonton:CA|Kamloops:CA|Vancouver:CA'],
    ['Blue Train', 'the luxury train of South Africa', 'Pretoria:ZA|Kimberley:ZA|Cape Town:ZA'],
    ['Al Boraq', 'the first high-speed train in Africa', 'Tangier:MA|Kenitra:MA|Rabat:MA|Casablanca:MA'],
    ['Eastern & Oriental Express', 'the 1993 luxury train down the Malay Peninsula', 'Bangkok:TH|Butterworth:MY|Kuala Lumpur:MY|Singapore:SG'],
    ['Reunification Express', 'the railway that joins the north and south of Vietnam', 'Hanoi:VN|Vinh:VN|Huế:VN|Da Nang:VN|Nha Trang:VN|Ho Chi Minh City:VN']
  ];
  function famousTowns(F) {   // null when one of the cities is not in the list of places
    var out = F[2].split('|').map(function (x) { var a = x.split(':'), P = a[3] ? (PROJECT ? PROJECT(+a[2], +a[3]) : null) : placeOf(a[0], a[1]); if (P && a[3]) P = { n: a[0], x: P.x, y: P.y }; return P ? { n: a[0] === 'Köln' ? 'Cologne' : P.n, x: P.x, y: P.y, r: CITY_M } : null; });
    return out.every(Boolean) ? out : null;
  }
  /* ---------- v192: world tour, wonders of the world, continent hopper ---------- */
  /* Wonders: [name, country, latitude, longitude, the real way there]. Each was looked up in OpenStreetMap (Dec 2026): a public stop lies within a
     few km. A stop within 25 km counts (Monika's wish). Uluru and Mount Rushmore were left out: only a resort shuttle and a heritage railway near them. */
  var WONDER_M = 25000, WONDER_FAR = 100000;
  var WONDERS = [
    ['Taj Mahal', 'IN', 27.1751, 78.0421, 'Agra Metro, line 1 to Taj Mahal or Taj East Gate'],
    ['Machu Picchu', 'PE', -13.1631, -72.5450, 'the bus from Aguas Calientes up to the gate; trains from Cusco end in Aguas Calientes'],
    ['Pyramids of Giza', 'EG', 29.9773, 31.1325, 'a bus from Cairo, or from the metro at Giza'],
    ['Petra', 'JO', 30.3222, 35.4517, 'the JETT coach from Amman'],
    ['Angkor Wat', 'KH', 13.4125, 103.8670, 'a coach to Siem Reap, the town next to it'],
    ['Great Wall of China', 'CN', 40.3540, 116.0060, 'bus 877 from Beijing to Badaling'],
    ['Colosseum', 'IT', 41.8902, 12.4922, 'Rome metro, line B'],
    ['Chichén Itzá', 'MX', 20.6843, -88.5678, 'the ADO coach from Mérida or Cancún'],
    ['Christ the Redeemer', 'BR', -22.9519, -43.2105, 'the Corcovado train up the mountain'],
    ['Stonehenge', 'GB', 51.1789, -1.8262, 'a bus from Salisbury'],
    ['Eiffel Tower', 'FR', 48.8584, 2.2945, 'Paris metro, or a boat on the Seine'],
    ['Sagrada Família', 'ES', 41.4036, 2.1744, 'Barcelona metro, lines 2 and 5'],
    ['Acropolis', 'GR', 37.9715, 23.7267, 'Athens metro, to Akropoli'],
    ['Hagia Sophia', 'TR', 41.0086, 28.9802, 'Istanbul tram T1, to Sultanahmet'],
    ['Neuschwanstein Castle', 'DE', 47.5576, 10.7498, 'a bus from Füssen station to Hohenschwangau'],
    ['Mont-Saint-Michel', 'FR', 48.6361, -1.5115, 'the bus to the foot of the mount'],
    ['Alhambra', 'ES', 37.1761, -3.5881, 'a city bus in Granada'],
    ['Grand Canyon', 'US', 36.0570, -112.1390, 'the Grand Canyon Railway from Williams'],
    ['Statue of Liberty', 'US', 40.6892, -74.0445, 'the ferry from New York or New Jersey'],
    ['Golden Gate Bridge', 'US', 37.8199, -122.4783, 'San Francisco bus 28'],
    ['Niagara Falls', 'CA', 43.0799, -79.0747, 'a city bus on either side, or bus 40A from Buffalo'],
    ['Fushimi Inari Shrine', 'JP', 34.9671, 135.7727, 'the JR Nara Line from Kyoto to Inari'],
    ['Sydney Opera House', 'AU', -33.8568, 151.2153, 'a train or ferry to Circular Quay'],
    ['Iguazú Falls', 'BR', -25.6953, -54.4367, 'bus 120 from Foz do Iguaçu to the park, then the park bus; or the little train on the Argentine side'],
    ['Borobudur', 'ID', -7.6079, 110.2038, 'a bus from Yogyakarta to Borobudur terminal'],
    ['Burj Khalifa', 'AE', 25.1972, 55.2744, 'Dubai Metro, red line'],
    ['Table Mountain', 'ZA', -33.9484, 18.4030, 'a city bus in Cape Town'],
    ['Victoria Falls', 'ZW', -17.9243, 25.8572, 'the train from Bulawayo'],
    ['Pompeii', 'IT', 40.7510, 14.4869, 'the train between Naples and Sorrento, to Pompei Scavi'],
    ['Leaning Tower of Pisa', 'IT', 43.7230, 10.3966, 'a city bus from Pisa station'],
    ['Wieliczka Salt Mine', 'PL', 49.9832, 20.0553, 'a bus or train from Kraków'],
    ['Red Square', 'RU', 55.7539, 37.6208, 'Moscow metro'],
    ['Forbidden City', 'CN', 39.9163, 116.3972, 'Beijing subway, line 1'],
    ['Terracotta Army', 'CN', 34.3841, 109.2785, 'bus 613 from Lintong station, near Xi\'an'],
    ['Giant\'s Causeway', 'GB', 55.2408, -6.5116, 'the bus along the coast'],
    ['Gornergrat and the Matterhorn', 'CH', 45.9835, 7.7847, 'the mountain railway from Zermatt'],
    ['Jungfraujoch', 'CH', 46.5475, 7.9853, 'the mountain railway from Kleine Scheidegg'],
    ['Teotihuacán', 'MX', 19.6925, -98.8438, 'the coach from Mexico City'],
    ['Milford Sound', 'NZ', -44.6716, 167.9256, 'the InterCity coach from Te Anau or Queenstown'],
    ['Geirangerfjord', 'NO', 62.1015, 7.2065, 'the ferry from Hellesylt'],
    ['Ephesus', 'TR', 37.9411, 27.3419, 'the train from İzmir to Selçuk'],
    ['Hobbiton', 'NZ', -37.8721, 175.6829, 'the InterCity coach from Auckland or Hamilton to Matamata']
  ];
  function lonOf(state, q) { var l = state.center.lng + q.x / state.wsz * 360; return ((l + 540) % 360 + 360) % 360 - 180; }
  /* The continent a stop is on. Countries on two continents are split: Turkey at the Bosphorus and the Dardanelles, Egypt at the Suez Canal, Russia at the Urals;
     Ceuta and Melilla are in Africa. */
  var BOSPHORUS = [[40.98, 28.99], [41.028, 29.005], [41.0455, 29.0345], [41.073, 29.05], [41.0915, 29.0615], [41.135, 29.075], [41.165, 29.075], [41.203, 29.111], [41.24, 29.13]];   // latitude, longitude of mid-water, south to north
  var MARMARA = [[26.15, 40.03], [26.4, 40.17], [26.7, 40.42], [27.5, 40.65], [28.99, 40.9]];   // longitude, latitude, west to east
  function along(list, v) { if (v <= list[0][0]) return list[0][1]; for (var i = 1; i < list.length; i++) if (v <= list[i][0]) return list[i - 1][1] + (list[i][1] - list[i - 1][1]) * (v - list[i - 1][0]) / (list[i][0] - list[i - 1][0]); return list[list.length - 1][1]; }
  function contOf(state, q) {
    var c = CONTINENT[q.cc]; if (!c) return null;
    if (!/^(TR|EG|RU|ES)$/.test(q.cc) || !state.center || !state.wsz) return c;
    var la = latOf(state, q), lo = lonOf(state, q);
    if (q.cc === 'TR') return la >= 40.98 ? (lo < along(BOSPHORUS, la) ? 'Europe' : 'Asia') : (lo < 28.99 && la > along(MARMARA, lo) ? 'Europe' : 'Asia');
    if (q.cc === 'EG') return lo > 32.55 && la > 27.6 && (la > 29.9 || lo > 32.5 + (29.9 - la) * 0.55) ? 'Asia' : 'Africa';
    if (q.cc === 'RU') return lo > 60 || lo < 0 ? 'Asia' : 'Europe';
    return la < 35.95 && lo > -7 ? 'Africa' : 'Europe';
  }
  var CONT_PAIRS = [
    [['Europe', 'Africa'], 'The ferry from Algeciras in Spain to Tangier in Morocco is a real way across.'],
    [['Europe', 'Asia'], 'In Istanbul the Marmaray train goes under the Bosphorus, and ferries cross it.'],
    [['Africa', 'Asia'], 'Coaches from Cairo to Sharm el-Sheikh go under the Suez Canal, into the Asian part of Egypt.']
  ];
  function contNets(state) {   // continent -> { network: 1 }, ground and water only
    var ground = netGroups(state, true), per = {};
    groundStops(state).forEach(function (q) { var c = contOf(state, q), g = c && ground(q.id); if (c && g !== null) (per[c] = per[c] || {})[g] = 1; });
    return per;
  }
  function contsJoined(per, list) { var a = per[list[0]]; return !!a && Object.keys(a).some(function (g) { return list.every(function (c) { return per[c] && per[c][g]; }); }); }
  function wonderState(state, spot, r) {   // 2: served and joined to somewhere at least 100 km away, 1: a stop but not joined, 0: no stop
    var any = netGroups(state, false), gs = {}, hit = false, w = r / S.mScale(state, spot.y) * 1.02;
    var st = groundStops(state);
    st.forEach(function (q) { if (Math.abs(q.y - spot.y) < w && Math.abs(S.wrapDx(q.x - spot.x, state.wsz)) < w && distM(state, q, spot) <= r) { hit = true; var g = any(q.id); if (g !== null) gs[g] = 1; } });
    if (!hit) return 0;
    return groundStops(state, true).some(function (o) { return gs[any(o.s.id)] && distM(state, o.s, spot) >= WONDER_FAR; }) ? 2 : 1;
  }
  /* World tour: g.towns = the shows, in order: { n, x, y, day, res } (res: 1 played, 0 missed, not there yet: still to come). A show is played when on its day
     the city is joined, any way, to the last city where the band played. */
  var BANDS = ['The Delayed Departures', 'Standing Room Only', 'The Last Tram Home', 'Leaves on the Line', 'The Window Seats', 'Quiet Carriage Riot', 'Lost Property', 'The Ticket Inspectors', 'Signal Failure', 'The Missed Connections'];
  var NO_TOUR = {}; 'UA RU BY SY LB YE SD SS AF LY SO PS IR IQ KP MM ML BF NE CD CF HT VE ER'.split(' ').forEach(function (k) { NO_TOUR[k] = 1; });   // no concerts in war zones or where you can hardly get to at the moment
  var TOUR_FIRST = 14, TOUR_GAP = 12, TOUR_N = 6;
  function cityNets(state, P, any, stops) {   // the networks (flights included) that serve a city
    var out = {}, w = CAPITAL_AIR_M / S.mScale(state, P.y) * 1.02;
    stops.forEach(function (o) {
      var q = o.s; if (Math.abs(q.y - P.y) > w || Math.abs(S.wrapDx(q.x - P.x, state.wsz)) > w) return;
      if (distM(state, q, P) <= (o.air ? CAPITAL_AIR_M : CITY_M)) { var g = any(q.id); if (g !== null) out[g] = 1; }
    });
    return out;
  }
  function tourView(state, g) {   // for every show: is it ready as things stand now
    var any = netGroups(state, false), stops = groundStops(state, true), last = null;
    return g.towns.map(function (T) {
      var ns = cityNets(state, T, any, stops), ok = Object.keys(ns).length > 0 && (!last || Object.keys(ns).some(function (k) { return last[k]; }));
      if (T.res === 1 || (T.res === undefined && ok)) last = ns;   // a missed show is left out: the next city is compared with the one before it
      return { served: Object.keys(ns).length > 0, ok: ok };
    });
  }
  function tourDay(state, g, out) {   // the shows of today: played or missed. A missed one costs its share of the reward
    var due = g.towns.filter(function (T) { return T.res === undefined && state.day >= T.day; }); if (!due.length) return;
    var v = tourView(state, g);
    g.towns.forEach(function (T, i) { if (due.indexOf(T) >= 0) { T.res = v[i].ok ? 1 : 0; out.push({ type: 'tourShow', goal: g, city: T.n, ok: !!T.res, next: g.towns[i + 1] || null }); } });
    if (g.towns.every(function (T) { return T.res !== undefined; })) {
      var n = g.towns.filter(function (T) { return T.res; }).length;
      if (n && n < g.towns.length) { g.reward = round5k(g.reward * n / g.towns.length); g.title += ' (' + n + ' of ' + g.towns.length + ' shows)'; }
    }
  }
  /* v176: airports with flights and no ground stop within 3 km, each with the real city it most likely serves */
  function lonelyAirports(state, m) {
    return memo(m, 'lonely', function () {
      var g = memo(m, 'gstops', function () { return groundStops(state); }), out = [];
      airInfo(state).airports.forEach(function (a) {
        var s0 = a.s, lim = CORRIDOR_M / S.mScale(state, s0.y) * 1.02, best = null, bw = 0;
        if (!s0.cc || g.some(function (q) { return Math.abs(q.x - s0.x) < lim && Math.abs(q.y - s0.y) < lim && distM(state, q, s0) <= CORRIDOR_M; })) return;
        (PLACES || []).forEach(function (P) {
          if (P.d || P.cc !== s0.cc || P.p < 50000 || Math.abs(P.x - s0.x) > 30000 || Math.abs(P.y - s0.y) > 30000) return;
          var d = distM(state, P, s0); if (d < 2000 || d > 60000) return;
          var w = P.p * Math.exp(-d / 20000); if (w > bw) { bw = w; best = { P: P, d: d }; }
        });
        if (best) out.push({ s: s0, P: best.P, d: best.d, n: a.lines.length, near: g.some(function (q) { return Math.abs(q.x - best.P.x) < 4000 && Math.abs(q.y - best.P.y) < 4000 && distM(state, q, best.P) <= 5000; }) });
      });
      return out;
    });
  }
  function nationalNet(state, m, list) {   // the most of these cities joined in one network without flights
    var ground = memo(m, 'gnet', function () { return netGroups(state, true); }), st = memo(m, 'gstops', function () { return groundStops(state); }), per = {};
    list.forEach(function (P) {
      var gs = {}; st.forEach(function (q) { if (Math.abs(q.x - P.x) < 6000 && Math.abs(q.y - P.y) < 6000 && distM(state, q, P) <= CITY_M) { var g = ground(q.id); if (g !== null) gs[g] = 1; } });
      Object.keys(gs).forEach(function (g) { (per[g] = per[g] || []).push(P.n); });
    });
    var best = []; Object.keys(per).forEach(function (g) { if (per[g].length > best.length) best = per[g]; });
    return best;
  }
  function countryName(state, cc) { for (var i = 0; i < state.stations.length; i++) if (state.stations[i].cc === cc && state.stations[i].country) return state.stations[i].country; return cc; }
  function latOf(state, q) { var W = state.wsz, l = state.center.lat * Math.PI / 180, cy = (0.5 - Math.log((1 + Math.sin(l)) / (1 - Math.sin(l))) / (4 * Math.PI)) * W; return Math.atan(Math.sinh(Math.PI * (1 - 2 * (q.y + cy) / W))) * 180 / Math.PI; }
  function lats(state, m) {
    return memo(m, 'lat', function () {
      var o = { max: -90, min: 90 }; if (!state.center || !state.wsz) return o;
      reachStops(state, m).forEach(function (q) { var l = latOf(state, q.s); o.max = Math.max(o.max, l); o.min = Math.min(o.min, l); }); return o;
    });
  }

  function rewardBase(state) {
    var p = state.stats ? state.stats.profit : 0;
    return Math.min(2000000, Math.max(50000, p * 2));
  }

  /* Each maker returns a goal (without id) or null when it makes no sense for this game right now. */
  var MAKERS = {
    linelen: function (state, m, base) {   // v139: ground lines only (a flight is one real flight; long flights have their own goal), and +25% once lines are long
      var G0 = m.maxLineKmGround, X = G0 * (G0 < 200 ? 1.6 : 1.25), step = X > 500 ? 50 : 5;
      X = Math.max(10, Math.ceil(X / step) * step);
      return { kind: 'build', title: 'Build a ground line ' + X + ' km long', desc: 'One line on the ground (no flights) with at least ' + X + ' km of route.', target: X, ground: 1, reward: round5k(base * 1.0) };
    },
    places: function (state, m, base) {
      if (!m.lines) return null;
      var N = m.places + 1;
      return { kind: 'build', title: 'Run lines in ' + N + ' separate places', desc: 'Networks that are not joined by a line and are at least 15 km apart, like another town or city.', target: N, reward: round5k(base * 1.5) };
    },
    countries: function (state, m, base) {
      if (!m.stationsWithCc) return null;
      var N = Math.max(2, m.ccs.length + 1);
      return { kind: 'build', title: 'Run lines in ' + N + ' countries', desc: 'Stops on working lines in ' + N + ' different countries. Countries are found from the stop names, so give new stops a moment.', target: N, reward: round5k(base * 2.5) };
    },
    lines: function (state, m, base) {
      var N = m.lines + 2;
      return { kind: 'build', title: 'Operate ' + N + ' lines', desc: 'Have ' + N + ' working lines at the same time.', target: N, reward: round5k(base * 0.8) };
    },
    modeline: function (state, m, base) {
      var c = S.MODE_ORDER.filter(function (k) { return k !== 'bus' && S.isUnlocked(state, k) && !m.modes[k]; });
      if (!c.length) return null;
      var k = c[Math.floor(rnd(state) * c.length) % c.length];
      return { kind: 'build', title: 'Open a ' + MODES[k].name.toLowerCase() + ' line', desc: 'A working ' + MODES[k].name.toLowerCase() + ' line with at least two stops.', mode: k, target: 1, reward: round5k(base * 1.2) };
    },
    pax: function (state, m, base) {
      var T = niceUp(state.lifetimePax);
      return { kind: 'numbers', title: 'Carry ' + num(T) + ' passengers in total', desc: 'All passengers carried so far, across all your lines.', target: T, reward: round5k(base * 1.5) };
    },
    dailyriders: function (state, m, base) {
      var cur = state.stats ? state.stats.riders : 0;
      var T = niceRound(Math.max(500, cur * 1.5));
      return { kind: 'numbers', title: 'Reach ' + num(T) + ' riders a day', desc: 'Riders per day across the whole network.', target: T, reward: round5k(base * 1.0) };
    },
    profit: function (state, m, base) {
      var cur = state.stats ? Math.max(0, state.stats.profit) : 0;
      var T = Math.max(5000, round5k(cur * 1.5));
      return { kind: 'numbers', title: 'Earn ' + money(T) + ' profit a day', desc: 'Daily profit after all costs.', target: T, reward: round5k(base * 1.2) };
    },
    balance: function (state, m, base) {
      // v102: about 60 days of today's profit, at least 10% and at most 40% more than you have (was 1.4x, which became 2.1x above €100M)
      var bal = Math.max(state.balance, 200000), pr = state.stats ? Math.max(0, state.stats.profit) : 0;
      var T = ceil3(Math.min(bal * 1.4, Math.max(bal * 1.1, bal + pr * 60)));
      return { kind: 'numbers', title: 'Save up ' + money(T), desc: 'Have this much in the bank.', target: T, reward: round5k(base * 0.8) };
    },
    spot: function (state, m, base) {
      if (!m.lines) return null;
      var reach = S.reachList(state), nearC = gridOf(reach, 300), nearF = gridOf(reach, 6000);
      var sMap = S.stationMap(state), best = [];
      // v178: the busiest first, in bands, until there are the 12 that can be used, and only the stops around each (it was every stop for every square: over a minute on a big save)
      function within(b, R) { return function (q) { return Math.hypot(b.x - q.x, b.y - q.y) < R; }; }
      for (var hi = Infinity, lo = 16000; hi > 250 && best.length < 12; hi = lo, lo = Math.max(250, lo / 2)) {
        var band = [];
        state.blocks.forEach(function (b) { var w = b.pop + b.jobs; if (w >= lo && w < hi) band.push({ b: b, w: w }); });
        band.sort(function (a, c) { return c.w - a.w; });
        for (var i = 0; i < band.length && best.length < 12; i++) {
          var b = band[i].b, ms = S.mScale(state, b.y), far = 50000 / ms, close = (SPOT_M + 300) / ms;   // v57: within 50 km of a stop
          if (!nearC(b.x, b.y, close, within(b, close)) && nearF(b.x, b.y, far, within(b, far))) best.push(band[i]);   // v103: no busy area that a stop already reaches
        }
      }
      if (!best.length) return null;
      var top = best.slice(0, Math.min(12, best.length));
      var c = top[Math.floor(rnd(state) * top.length) % top.length];
      return { kind: 'contract', title: 'Serve the marked busy area', desc: 'Put a stop on a working line within 1 km of the marker. About ' + num(c.b.pop) + ' people live and ' + num(c.b.jobs) + ' jobs are right there.',
        spot: { x: c.b.x, y: c.b.y }, target: 1, days: 25, reward: round5k(base * 1.3) };
    },
    ridersoon: function (state, m, base) {
      var cur = state.stats ? state.stats.riders : 0;
      if (cur < 50) return null;
      var T = niceRound(cur * (cur > 100000 ? 1.1 : 1.25));   // v102: +10% for big networks (was +25% at any size)
      return { kind: 'contract', title: 'Reach ' + num(T) + ' riders a day within 15 days', desc: 'Grow the network quickly for a bonus. No penalty if you miss it.', target: T, days: 15, reward: round5k(base * 1.8) };
    },
    busonly: function (state, m, base) {
      if (!m.lines || !m.allBus) return null;
      var cur = state.stats ? Math.max(0, state.stats.profit) : 0;
      var T = Math.max(5000, round5k(cur * 1.5));
      return { kind: 'challenge', title: 'Bus-only: earn ' + money(T) + ' a day', desc: 'Reach this daily profit while every line is a bus line.', target: T, reward: round5k(base * 2.0) };
    },
    allprofit: function (state, m, base) {
      if (m.lines < 3) return null;
      return { kind: 'challenge', title: 'Every line in the black', desc: 'All ' + m.lines + '+ working lines earn a profit at the same time (at least 3 lines). A new line that has not found its riders yet counts against you.', target: 3, reward: round5k(base * 1.5) };
    },
    airline: function (state, m, base) {
      if (!m.modes.plane) return null;
      var T = niceRound(Math.max(100, m.planeRiders * 1.5));
      return { kind: 'challenge', title: 'Airline: ' + num(T) + ' riders a day on one route', desc: 'Get a single plane line to carry this many riders per day.', target: T, reward: round5k(base * 2.0) };
    },
    hub: function (state, m, base) {
      if (m.lines < 2) return null;
      var N = Math.max(3, m.maxHub + 1);
      return { kind: 'build', title: 'Build a hub: ' + N + ' lines at one stop', desc: 'One stop served by ' + N + ' different working lines, so people can change there.', target: N, reward: round5k(base * 1.0) };
    },
    fleet: function (state, m, base) {
      var T = Math.ceil((m.vehicles + 10) / 5) * 5;   // ten more than now, so the goal costs a modest amount
      return { kind: 'numbers', title: 'Run ' + num(T) + ' vehicles', desc: 'Total vehicles across all your lines.', target: T, reward: round5k(base * 0.8) };
    },
    stops: function (state, m, base) {
      if (!m.lines) return null;
      var N = Math.ceil((m.stops + 10) / 5) * 5;
      return { kind: 'build', title: 'Open ' + N + ' stops', desc: 'Stops on working lines, counted once each. You have ' + m.stops + ' now.', target: N, reward: round5k(base * 0.8) };
    },
    modemix: function (state, m, base) {
      var c = Object.keys(m.modes).length, N = c + 1;
      var open = S.MODE_ORDER.filter(function (k) { return S.isUnlocked(state, k); }).length;
      if (!m.lines || N > open) return null;
      return { kind: 'build', title: 'Run ' + N + ' different modes at once', desc: 'Working lines of ' + N + ' different transport modes at the same time.', target: N, reward: round5k(base * 1.3) };
    },
    longstops: function (state, m, base) {
      if (!m.lines) return null;
      var N = Math.max(8, Math.ceil((m.maxStops + 4) / 2) * 2);
      return { kind: 'build', title: 'A line with ' + N + ' stops', desc: 'One line with at least ' + N + ' stops.', target: N, reward: round5k(base * 0.8) };
    },
    crossborder: function (state, m, base) {
      if (!m.stationsWithCc || m.crossBorder) return null;
      return { kind: 'build', title: 'Cross a border with one line', desc: 'A single line with stops in two different countries. Countries are found from the stop names, so give new stops a moment.', target: 1, reward: round5k(base * 2.0) };
    },
    modekm: function (state, m, base) {
      var KM = { tram: 6, lightrail: 12, rail: 20, metro: 12, coach: 40, intercity: 80, hsr: 150, ferry: 12, plane: 600 };
      var c = Object.keys(KM).filter(function (k) { return S.isUnlocked(state, k) && (m.kmMode[k] || 0) < KM[k]; });
      if (!c.length) return null;
      var k = c[Math.floor(rnd(state) * c.length) % c.length];
      return { kind: 'build', title: 'A ' + MODES[k].name.toLowerCase() + ' line ' + KM[k] + ' km long', desc: 'One working ' + MODES[k].name.toLowerCase() + ' line with at least ' + KM[k] + ' km of route.', mode: k, target: KM[k], reward: round5k(base * 1.2) };
    },
    namer: function (state, m, base) {
      if (!m.lines) return null;
      var N = m.named + 3;
      return { kind: 'build', title: 'Give ' + N + ' stops your own names', desc: 'Tap a stop, then Rename. You have named ' + m.named + ' so far.', target: N, reward: round5k(base * 0.5) };
    },
    reachpop: function (state, m, base) {
      if (!m.lines || m.reachPop >= m.totalPop * 0.9) return null;
      var T = Math.min(niceUp(m.reachPop * 1.2), Math.floor(m.totalPop * 0.9));
      if (T <= m.reachPop) return null;
      return { kind: 'numbers', title: 'Put ' + num(T) + ' residents near a stop', desc: 'Homes within walking distance of a stop on a working line. ' + num(m.reachPop) + ' now.', target: T, reward: round5k(base * 1.0) };
    },
    reachjobs: function (state, m, base) {
      if (!m.lines || m.reachJobs >= m.totalJobs * 0.9) return null;
      var T = Math.min(niceUp(m.reachJobs * 1.2), Math.floor(m.totalJobs * 0.9));
      if (T <= m.reachJobs) return null;
      return { kind: 'numbers', title: 'Put ' + num(T) + ' jobs near a stop', desc: 'Workplaces within walking distance of a stop on a working line. ' + num(m.reachJobs) + ' now.', target: T, reward: round5k(base * 1.0) };
    },
    busyline: function (state, m, base) {
      if (!m.lines) return null;
      var T = niceRound(Math.max(300, m.maxLineRiders * 1.4));
      return { kind: 'numbers', title: 'One line, ' + num(T) + ' riders a day', desc: 'Get a single line to carry this many riders per day.', target: T, reward: round5k(base * 1.2) };
    },
    waiting: function (state, m, base) {
      if (m.waiting < 300) return null;
      var mag = Math.pow(10, Math.floor(Math.log10(m.waiting * 0.7)) - 1);
      var T = Math.max(100, Math.round(m.waiting * 0.7 / mag) * mag);
      return { kind: 'challenge', title: 'Leave fewer than ' + num(T) + ' people behind', desc: 'People left waiting at stops per day, across the network. Add vehicles or lines where it is crowded. ' + num(m.waiting) + ' now.', target: T, reward: round5k(base * 1.5) };
    },
    quickbal: function (state, m, base) {
      // v102: saving 25% faster than today's profit allows (balance + 25 days of profit), at most 1.25x the balance. Was 1.25x the balance, rounded up to
      // 1.9x above €100M: €20B in the bank asked for €17B more in 20 days while earning €100M a day.
      var pr = state.stats ? state.stats.profit : 0;
      if (pr <= 0) return null;
      var bal = Math.max(state.balance, 200000);
      var T = ceil3(Math.min(bal * 1.25, bal + pr * 25));
      return { kind: 'contract', title: 'Reach ' + money(T) + ' in the bank within 20 days', desc: 'Save quickly for a bonus. No penalty if you miss it.', target: T, days: 20, reward: round5k(base * 1.6) };
    },
    quickprofit: function (state, m, base) {
      var cur = state.stats ? state.stats.profit : 0;
      if (cur <= 0) return null;
      var T = Math.max(5000, round5k(cur * (cur > 1000000 ? 1.1 : 1.2)));   // v102: +10% for big networks (was +20% at any size)
      return { kind: 'contract', title: 'Earn ' + money(T) + ' a day within 20 days', desc: 'Lift your daily profit fast for a bonus. No penalty if you miss it.', target: T, days: 20, reward: round5k(base * 1.6) };
    },
    quickstops: function (state, m, base) {
      if (!m.lines) return null;
      var N = m.stops + 8;
      return { kind: 'contract', title: 'Open 8 new stops within 15 days', desc: 'Have ' + N + ' stops on working lines (you have ' + m.stops + ' now). No penalty if you miss it.', target: N, days: 15, reward: round5k(base * 1.4) };
    },
    // ---- v83 ----
    realnames: function (state, m, base) {
      if (state.source !== 'osm' || m.stops < 10 || m.real >= m.stops) return null;
      var N = Math.min(m.stops, m.real + Math.max(10, Math.round(m.stops * 0.1)));
      return { kind: 'build', title: 'Real names: ' + N + ' stops', desc: 'Stops on working lines named after the real stop or station. Tap a stop and Use the real stop here, or Menu > Use real stops for all my stops. ' + m.real + ' now.', target: N, reward: round5k(base * 0.9) };
    },
    walklinks: function (state, m, base) {
      if (m.lines < 3) return null;
      var N = m.walks + (m.walks < 5 ? 1 : 2);
      return { kind: 'build', title: N + ' walking interchanges', desc: 'Pairs of stops on different lines within ' + S.BAL.walkM + ' m of each other (the dotted white links). ' + m.walks + ' now.', target: N, reward: round5k(base * 1.1) };
    },
    upgrade: function (state, m, base) {
      if (!S.TIERS || m.lines < 2) return null;
      var N = m.upgraded + 2;
      return { kind: 'build', title: 'Bigger vehicles on ' + N + ' lines', desc: 'Lines running a bigger vehicle type than standard (Change type in the line panel). ' + m.upgraded + ' now.', target: N, reward: round5k(base * 1.0) };
    },
    landmarks: function (state, m, base) {
      if (!(state.landmarks || []).length) return null;
      var N = m.lmServed + Math.max(3, Math.round(m.lmServed * 0.15));
      return { kind: 'build', title: 'Serve ' + N + ' landmarks', desc: 'Stadiums, sights, museums, zoos, theme parks and shopping centres with a stop within 500 m. ' + m.lmServed + ' now.', target: N, reward: round5k(base * 1.3) };
    },
    lean: function (state, m, base) {
      if (m.lines < 4) return null;
      return { kind: 'challenge', title: 'Lean network: every line 25% full', desc: 'Every working line at least 25% full at peak, so no vehicles stand around empty. Fewer vehicles or a smaller vehicle type help.', target: 0.25, reward: round5k(base * 1.8) };
    },
    landmark: function (state, m, base) {   // v73: serve a real landmark
      var lms = (state.landmarks || []).filter(function (l) { return LM_W[l.kind]; });
      if (!lms.length || !m.lines) return null;
      var served = {}; lmServed(state).forEach(function (l) { served[l.id] = 1; });
      var sMap = S.stationMap(state), pts = [];
      working(state).forEach(function (L) { L.stations.forEach(function (id) { var q = sMap.get(id); if (q) pts.push(q); }); });
      var step = Math.max(1, Math.floor(pts.length / 300)), nearF = gridOf(pts.filter(function (q, i) { return i % step === 0; }), 6000), c = [];
      lms = lms.filter(function (l) { return !served[l.id]; }).sort(function (a, b) { return LM_W[b.kind] - LM_W[a.kind]; });
      for (var i = 0; i < lms.length && c.length < 12; i++) { var lm = lms[i]; if (nearF(lm.x, lm.y, 52000 / S.mScale(state, lm.y), function (q) { return distM(state, q, lm) < 50000; })) c.push(lm); }   // v178: only the first 12 are ever used
      if (!c.length) return null;
      var l = c[Math.floor(rnd(state) * Math.min(12, c.length)) % Math.min(12, c.length)];
      return { kind: 'build', title: 'Serve ' + l.name, desc: LM_ICON[l.kind] + ' Put a stop on a working line within 500 m of this ' + ({ stadium: 'stadium', themepark: 'theme park', zoo: 'zoo', mall: 'shopping centre', attraction: 'famous sight', museum: 'museum' })[l.kind] + '. Tap Show on map.', spot: { x: l.x, y: l.y }, target: 1, reward: round5k(base * 1.4) };
    },
    // ---- v66: more goals for big networks ----
    loop: function (state, m, base) {
      if (m.lines < 2) return null;
      var N = Math.max(6, m.maxLoopStops + 4);
      return { kind: 'build', title: (m.maxLoopStops ? 'A bigger loop: ' : 'Build a loop line: ') + N + ' stops', desc: 'One line closed into a circle with at least ' + N + ' stops (while adding stops, tap the stop at the other end). Think circle lines like Madrid 6 or the Glasgow Subway.', target: N, reward: round5k(base * 1.3) };
    },
    modehub: function (state, m, base) {
      var open = S.MODE_ORDER.filter(function (k) { return S.isUnlocked(state, k); }).length;
      var N = Math.max(2, m.modeHub + 1);
      if (m.lines < 2 || N > open) return null;
      return { kind: 'build', title: 'Interchange: ' + N + ' modes at one stop', desc: 'One station served by lines of ' + N + ' different modes, like a big city terminal. Best now: ' + m.modeHub + '.', target: N, reward: round5k(base * 1.3) };
    },
    continents: function (state, m, base) {
      if (!m.conts.length || m.conts.length >= 6) return null;
      var N = m.conts.length + 1;
      return { kind: 'build', title: 'Run lines on ' + N + ' continents', desc: 'Stops on working lines in ' + N + ' different continents. You are on ' + m.conts.join(', ') + '.', target: N, reward: round5k(base * 3.0) };
    },
    airhub: function (state, m, base) {
      if (!m.modes.plane) return null;
      var N = Math.max(2, m.airHub + 1);
      return { kind: 'build', title: 'Hub airport: ' + N + ' routes from one airport', desc: 'One airport stop served by ' + N + ' plane lines. Best now: ' + m.airHub + '.', target: N, reward: round5k(base * 1.5) };
    },
    modefleet: function (state, m, base) {
      var k = pickUsed(state, m);
      if (!k) return null;
      var cur = m.modeFleet[k] || 0, T = Math.ceil((cur * 1.3 + 5) / 5) * 5;
      return { kind: 'numbers', title: 'Run ' + num(T) + ' ' + modeName(k) + ' vehicles', desc: 'All your ' + modeName(k) + ' vehicles together. ' + num(cur) + ' now.', mode: k, target: T, reward: round5k(base * 1.0) };
    },
    moderiders: function (state, m, base) {
      var FLOOR = { bus: 2000, tram: 5000, lightrail: 8000, coach: 1000, rail: 10000, metro: 20000, intercity: 3000, hsr: 5000, ferry: 1000 };
      var k = pickUsed(state, m, function (q) { return q !== 'plane'; });
      if (!k) return null;
      var T = niceRound(Math.max(FLOOR[k] || 1000, (m.modeRiders[k] || 0) * 1.4));
      return { kind: 'numbers', title: 'A ' + modeName(k) + ' line with ' + num(T) + ' riders a day', desc: 'Get one ' + modeName(k) + ' line this busy. Best now: ' + num(m.modeRiders[k] || 0) + '.', mode: k, target: T, reward: round5k(base * 1.2) };
    },
    modecount: function (state, m, base) {
      var k = pickUsed(state, m, function (q) { return q !== 'bus'; });
      if (!k) return null;
      var N = (m.modeCount[k] || 0) + 1;
      return { kind: 'build', title: 'Run ' + N + ' ' + modeName(k) + ' lines', desc: 'Working ' + modeName(k) + ' lines at the same time. ' + (m.modeCount[k] || 0) + ' now.', mode: k, target: N, reward: round5k(base * 1.1) };
    },
    groundkm: function (state, m, base) {
      if (!m.lines || m.groundKm < 5) return null;
      var T = niceUp(m.groundKm * 1.25);
      return { kind: 'build', title: num(T) + ' km of routes on the ground', desc: 'All your lines together, flights not counted (water routes count). ' + num(m.groundKm) + ' km now.', target: T, reward: round5k(base * 1.2) };
    },
    netmodes: function (state, m, base) {
      var open = S.MODE_ORDER.filter(function (k) { return S.isUnlocked(state, k); }).length;
      var N = Math.max(3, m.netModes + 1);
      if (m.lines < 2 || N > open) return null;
      return { kind: 'build', title: N + ' modes in one connected network', desc: 'Lines of ' + N + ' different modes joined by shared stations or a short walk, so people can change between all of them. Best now: ' + m.netModes + '.', target: N, reward: round5k(base * 1.4) };
    },
    longflight: function (state, m, base) {
      if (!m.modes.plane) return null;
      var cur = m.kmMode.plane || 0, X = Math.ceil(Math.max(1000, cur * 1.15, cur + 500) / 500) * 500;
      if (X > 15000) return null;   // the longest real flights are about 15,000 km
      return { kind: 'build', title: 'Fly ' + num(X) + ' km nonstop', desc: 'One plane line at least ' + num(X) + ' km long. Longest now: ' + num(cur) + ' km.', target: X, reward: round5k(base * 1.6) };
    },
    rescue: function (state, m, base) {
      var stl = (state.stats && state.stats.lines) || {}, worst = null;
      working(state).forEach(function (L) { var ls = stl[L.id]; if (ls && L.vehicles && (!worst || ls.profit < worst.p)) worst = { L: L, p: ls.profit }; });
      if (!worst || m.lines < 4) return null;
      var T = round5k(Math.max(10000, worst.p * 2 + 10000));
      return { kind: 'contract', title: 'Turn around ' + (worst.L.name || 'your weakest line') + ' within 20 days', desc: 'Get this line to ' + money(T) + ' profit a day (it makes ' + money(worst.p) + ' now). More stops, better places or fewer vehicles all help. No penalty if you miss it.', lineId: worst.L.id, target: T, days: 20, reward: round5k(base * 1.6) };
    },
    quickplace: function (state, m, base) {
      if (!m.lines) return null;
      var N = m.places + 1;
      return { kind: 'contract', title: 'A line in a new place within 20 days', desc: 'Have ' + N + ' separate places (networks not joined by a line, 15+ km apart). No penalty if you miss it.', target: N, days: 20, reward: round5k(base * 1.8) };
    },
    starline: function (state, m, base) {
      if (!m.lines) return null;
      var T = Math.max(3000, round5k(m.maxLineProfit * 1.5));
      return { kind: 'challenge', title: 'A star line: ' + money(T) + ' a day', desc: 'Get a single line to earn this much profit per day.', target: T, reward: round5k(base * 1.5) };
    },
    // v106: five real towns in one country, roughly in a straight line, starting from a town you serve; join each to the next on the ground
    corridor: function (state, m, base) {
      var c = makeCorridor(state); if (!c) return null;
      var names = c.map(function (t) { return t.n; });
      return { kind: 'build', title: 'Corridor: ' + names.join(' → '), desc: 'Join these real towns one after another on the ground (trains, coaches, buses, ferries; one line or several, changes fine; no flights). A stop within ' + (CORRIDOR_M / 1000) + ' km of each town counts.', towns: c, target: c.length - 1, reward: round5k(base * 3) };
    },
    // v106: national capitals joined in one ground network
    capitals: function (state, m, base) {
      if (!CAP_PTS.length) return null;
      var cj = capitalsJoined(state, false); if (cj.served < 2) return null;
      var T = Math.max(2, cj.best + 1);
      return { kind: 'build', title: 'Capital collector: ' + T + ' capitals on the ground', desc: 'Have ' + T + ' national capitals joined in one network without flights (trains, coaches, buses, ferries; changes fine). A capital counts with a ground stop within ' + (CAPITAL_M / 1000) + ' km of its centre. Joined now: ' + (cj.bestNames.length ? cj.bestNames.join(' + ') : 'none') + '.', target: T, reward: round5k(base * 3.5) };
    },
    // v108: the same by air: flights count, so the target is 2 more than you have
    capitalsair: function (state, m, base) {
      if (!CAP_PTS.length || !m.modes.plane) return null;
      var cj = capitalsJoined(state, true); if (cj.served < 2) return null;
      var T = Math.max(3, cj.best + 2);
      if (T > cj.served + 6) return null;
      return { kind: 'build', title: 'Capitals by air: ' + T + ' capitals in one network', desc: 'Have ' + T + ' national capitals joined in one network, flights included (changes fine). A capital counts with a stop within ' + (CAPITAL_M / 1000) + ' km of its centre, or an airport within ' + (CAPITAL_AIR_M / 1000) + ' km. Joined now (' + cj.best + '): ' + (cj.bestNames.length ? cj.bestNames.join(', ') : 'none') + '.', target: T, reward: round5k(base * 3) };
    },
    // ---------- v109: flight goals ----------
    busyair: function (state, m, base) {
      if (!m.modes.plane) return null;
      var b = busyServed(state); if (b.served.length >= BUSY_AIRPORTS.length) return null;
      var T = b.served.length + 1;
      return { kind: 'build', title: 'Busiest airports: ' + T + ' of the world\'s top 20', desc: 'Fly to ' + T + ' of the 20 busiest airports in the world (2025 passengers). Served now (' + b.served.length + '): ' + (b.served.join(', ') || 'none') + '. Not yet: ' + b.missing.slice(0, 6).join(', ') + (b.missing.length > 6 ? '…' : '') + '.', target: T, reward: round5k(base * 2.5) };
    },
    aircountries: function (state, m, base) {
      if (!m.modes.plane) return null;
      var n = airInfo(state).ccs.length, T = n + 1;
      return { kind: 'build', title: 'Fly to ' + T + ' countries', desc: 'Have airports on your plane lines in ' + T + ' different countries (' + n + ' now). Any real route counts.', target: T, reward: round5k(base * 2) };
    },
    airhub2: function (state, m, base) {
      if (!m.modes.plane || m.airHub < 5) return null;
      var n = airInfo(state).hubs5, T = n + 1;
      return { kind: 'build', title: 'Another hub: ' + T + ' airports with 5+ routes', desc: 'Have ' + T + ' airports each served by 5 or more plane lines (' + n + ' now).', target: T, reward: round5k(base * 2) };
    },
    worldhub: function (state, m, base) {
      if (!m.modes.plane) return null;
      var w = airInfo(state).worldHub; if (w.n >= 6) return null;
      var T = Math.max(2, w.n + 1);
      return { kind: 'build', title: 'World hub: one airport with routes to ' + T + ' continents', desc: 'One airport with flights to ' + T + ' continents (the airport\'s own continent counts). Best now: ' + (w.name || 'none') + ', ' + w.n + '.', target: T, reward: round5k(base * 2.5) };
    },
    roundworld: function (state, m, base) {
      if (!m.modes.plane) return null;
      var r = roundGap(state); if (r.gap <= ROUND_GAP) return null;
      return { kind: 'build', title: 'Round the world by air', desc: 'Have airports in one network (flights, and ground lines between them, changes fine) spread all the way around the globe, with no gap of more than ' + ROUND_GAP + '° of longitude between them. Biggest gap now: ' + Math.round(r.gap) + '°' + (r.between ? ' (' + r.between + ')' : '') + '.', target: 1, reward: round5k(base * 5) };
    },
    airrail: function (state, m, base) {
      if (!m.modes.plane) return null;
      var n = airInfo(state).linked, T = n + 1;
      if (T > airInfo(state).airports.length) return null;
      return { kind: 'build', title: 'Airport links: ' + T + ' airports with 2+ ground lines', desc: 'Have ' + T + ' airports each served by at least 2 ground lines (metro, rail, tram, light rail, bus or coach) stopping within ' + (AIR_LINK_M / 1000) + ' km (' + n + ' now).', target: T, reward: round5k(base * 1.8) };
    },
    domestic: function (state, m, base) {
      if (!m.modes.plane) return null;
      var d = airInfo(state).domestic, T = Math.max(3, d.n + 1);
      if (T > 10) return null;
      return { kind: 'build', title: 'Domestic network: ' + T + ' airports in one country', desc: 'Have ' + T + ' airports in one country joined by domestic flights (both ends in that country, changes fine). Best now: ' + (d.cc ? d.n + ' in ' + d.cc : 'none') + '.', target: T, reward: round5k(base * 2) };
    },
    islandair: function (state, m, base) {
      if (!m.modes.plane) return null;
      var i = islandsServed(state); if (!i.missing.length) return null;
      var T = i.served.length + 1;
      return { kind: 'build', title: 'Island hopper: fly to ' + T + (T === 1 ? ' island' : ' islands'), desc: 'Fly to ' + T + (T === 1 ? ' island' : ' islands') + ' (' + i.served.length + ' now' + (i.served.length ? ': ' + i.served.join(', ') : '') + '). Some near your airports: ' + i.missing.slice(0, 5).join(', ') + '.', target: T, reward: round5k(base * 2) };
    },
    // ---------- v161: goals about real cities and countries ----------
    millioncity: function (state, m, base) {
      if (!PLACES || !m.lines) return null;
      var c = millions(state, m); if (!c.missing.length) return null;
      var T = Math.min(c.served.length + 2, c.served.length + c.missing.length);
      return { kind: 'build', title: 'Big cities: serve ' + T + ' cities of a million', desc: 'Have a stop within 10 km of the centre, or an airport within 25 km, in ' + T + ' cities with over 1 million people (suburbs not counted). ' + c.served.length + ' now.', target: T, reward: round5k(base * 1.8) };
    },
    olympic: function (state, m, base) {
      if (!PLACES || !m.lines) return null;
      var c = olympics(state, m); if (!c.missing.length || (!c.served.length && !m.modes.plane)) return null;
      var T = c.served.length + 1;
      return { kind: 'build', title: 'Olympic cities: serve ' + T + ' of 23', desc: 'Serve ' + T + ' cities that have hosted the Summer Olympics (1896 to 2024). Still missing: ' + c.missing.map(function (P) { return P.n; }).join(', ') + '.', target: T, reward: round5k(base * 1.8) };
    },
    borders: function (state, m, base) {
      if (!m.crossBorder) return null;
      var n = borders(state, m).length, T = n + 1;
      return { kind: 'build', title: 'Border hopper: ' + T + ' pairs of countries', desc: 'Join ' + T + ' different pairs of countries with a single line on the ground or water, like Spain and Portugal (' + n + ' now). One line through three countries makes three pairs.', target: T, reward: round5k(base * 2) };
    },
    national: function (state, m, base) {   // the 5 biggest cities of a country you already serve
      if (!PLACES || !m.lines) return null;
      var c = [];
      m.ccs.forEach(function (cc) {
        var L = topCities(cc); if (L.length < 5) return;
        for (var i = 1; i < 5; i++) if (distM(state, L[0], L[i]) > 1000000) return;   // not across a continent
        var b = nationalNet(state, m, L).length; if (b >= 1 && b <= 4) c.push({ cc: cc, L: L, b: b });
      });
      if (!c.length) return null;
      var k = pickWeighted(state, c, function (q) { return q.b * q.b; }), nm = countryName(state, k.cc);
      return { kind: 'build', title: 'National network: the 5 biggest cities of ' + nm, desc: 'Join ' + k.L.map(function (P) { return P.n; }).join(', ') + ' in one network without flights (trains, coaches, buses, ferries; changes fine). A city counts with a stop within 10 km of its centre.', cc: k.cc, target: 5, reward: round5k(base * 3) };
    },
    // ---------- v176 ----------
    famous: function (state, m, base) {   // the cities of a legendary route joined one after another on the ground
      if (!PLACES || !m.lines) return null;
      var ground = memo(m, 'gnet', function () { return netGroups(state, true); }), st = memo(m, 'gstops', function () { return groundStops(state); }), c = [];
      FAMOUS.forEach(function (F) {
        var T = famousTowns(F); if (!T) return;
        var n = T.filter(function (P) { var w = P.r / S.mScale(state, P.y) * 1.02; return st.some(function (q) { return Math.abs(q.x - P.x) < w && Math.abs(q.y - P.y) < w && distM(state, q, P) <= P.r; }); }).length;
        // v192: a route with no ground stop yet counts too when one of its cities has an airport of yours (Japan by air: the Shinkansen)
        var fly = !n && T.some(function (P) { return cityReached(state, m, P); });
        if ((n || fly) && corridorLegs(state, T, ground, st) < T.length - 1) c.push({ F: F, T: T, w: n ? n * n / T.length : 0.3 });
      });
      if (!c.length) return null;
      var k = pickWeighted(state, c, function (q) { return q.w; });
      return { kind: 'build', title: 'Famous route: ' + k.F[0], desc: 'Follow ' + k.F[1] + ': join ' + k.T.map(function (P) { return P.n; }).join(' → ') + ' on the ground (trains, coaches, buses, ferries; any lines, changes fine; no flights). A stop within ' + CITY_M / 1000 + ' km of each centre counts.', towns: k.T, target: k.T.length - 1, reward: round5k(base * (2 + k.T.length * 0.4)) };
    },
    // ---------- v192 ----------
    tour: function (state, m, base) {   // a band plays 6 big cities: each has to be joined to the one before by its concert day
      if (!PLACES || !m.lines) return null;
      var stops = groundStops(state, true), cells = {}, reps = [], have = [], reachable = [];
      stops.forEach(function (o) { var k = Math.floor(o.s.x / 4000) + ',' + Math.floor(o.s.y / 4000); if (cells[k]) cells[k].push(o); else { cells[k] = [o]; reps.push(o.s); } });   // one stop stands for its square of the map: going over every stop for every city took 0.4 s
      PLACES.forEach(function (P) {
        if (P.p < 300000 || P.d || P.sat || NO_TOUR[P.cc]) return;
        var cx = Math.floor(P.x / 4000), cy = Math.floor(P.y / 4000), w = CAPITAL_AIR_M / S.mScale(state, P.y), n = Math.ceil(w / 4000);
        for (var i = cx - n; i <= cx + n; i++) for (var j = cy - n; j <= cy + n; j++) if (cells[i + ',' + j] && cells[i + ',' + j].some(function (o) { return distM(state, o.s, P) <= (o.air ? CAPITAL_AIR_M : CITY_M); })) { have.push(P); return; }
        w = 500000 / S.mScale(state, P.y);   // new cities not far from something you have
        if (reps.some(function (q) { return Math.abs(q.y - P.y) < w && Math.abs(q.x - P.x) < w && distM(state, q, P) <= 500000; })) reachable.push(P);
      });
      if (have.length < 2 || !reachable.length) return null;
      for (var t = 0; t < 12; t++) {
        var T = [pickWeighted(state, have, function (P) { return Math.sqrt(P.p); })], fresh = 0;
        while (T.length < TOUR_N) {
          var A = T[T.length - 1], want = T.length % 2 === 1, near = function (P) { if (T.indexOf(P) >= 0) return false; var d = distM(state, A, P); return d >= 150000 && d <= 1500000 && T.every(function (q) { return distM(state, q, P) >= 100000; }); };
          var c = (want ? reachable : have).filter(near), isNew = want; if (!c.length) { c = (want ? have : reachable).filter(near); isNew = !want; }
          if (!c.length) break;
          T.push(pickWeighted(state, c, function (P) { return Math.sqrt(P.p); })); if (isNew) fresh++;
        }
        if (T.length < TOUR_N || !fresh || fresh > 4) continue;
        var g = { kind: 'build', title: '🎸 World tour: ' + pick(state, BANDS), towns: T.map(function (P, i) { return { n: P.n === 'Köln' ? 'Cologne' : P.n, x: P.x, y: P.y, day: state.day + TOUR_FIRST + i * TOUR_GAP }; }), target: TOUR_N, reward: round5k(base * (3 + fresh * 0.7)) };
        g.desc = 'The band plays ' + g.towns.map(function (P) { return P.n; }).join(' → ') + '. By each concert day, have that city joined to the one before it, any way you like (flights and changes fine): a stop within 10 km of the centre, or an airport within 25 km. If you miss a show, the tour goes on without it, and every show played pays its share.';
        g.days = TOUR_FIRST + (TOUR_N - 1) * TOUR_GAP;
        return g;
      }
      return null;
    },
    wonder: function (state, m, base) {   // one of the world's great sights, with a real way to get there
      if (!PROJECT || !m.lines) return null;
      var st = groundStops(state, true), c = [];
      WONDERS.forEach(function (W) {
        var q = PROJECT(W[2], W[3]), sp = { x: q.x, y: q.y }, r = WONDER_M, d = Infinity;
        st.forEach(function (o) { var e = distM(state, o.s, sp); if (e < d) d = e; });
        if (d <= r && wonderState(state, sp, r) === 2) return;
        c.push({ W: W, sp: sp, r: r, w: 1 / (500 + d / 1000) });   // nearer ones first, but the far ones do come up
      });
      if (!c.length) return null;
      var k = pickWeighted(state, c, function (q) { return q.w; });
      return { kind: 'build', title: '🗿 Wonders of the world: ' + k.W[0], desc: 'Bring people to ' + (/^(Taj|Pyramids|Great Wall|Colosseum|Eiffel|Acropolis|Alhambra|Grand|Statue|Golden|Leaning|Forbidden|Terracotta|Wieliczka|Giant)/.test(k.W[0]) ? 'the ' : '') + k.W[0] + ': a stop within ' + k.r / 1000 + ' km of it on a ground line, joined to a place at least 100 km away (flights and changes fine).', spot: k.sp, r: k.r, how: k.W[4], wn: k.W[0], target: 1, reward: round5k(base * 2.5) };
    },
    conthop: function (state, m, base) {   // two continents in one network without flying
      if (!m.lines) return null;
      var per = contNets(state), c = CONT_PAIRS.filter(function (p) { return (per[p[0][0]] || per[p[0][1]]) && !contsJoined(per, p[0]); });
      if (c.length) {
        var k = pickWeighted(state, c, function (p) { return per[p[0][0]] && per[p[0][1]] ? 3 : 1; });
        return { kind: 'build', title: '🌍 Continent hopper: ' + k[0].join(' and '), desc: 'Join ' + k[0].join(' and ') + ' in one network without flying (trains, coaches, buses, ferries; changes fine). One stop on each side is enough.', conts: k[0], how: k[1], target: 1, reward: round5k(base * 3) };
      }
      var all = ['Europe', 'Africa', 'Asia']; if (!per.Europe || contsJoined(per, all)) return null;
      return { kind: 'build', title: '🌍 Continent hopper: three continents', desc: 'Join Europe, Africa and Asia in one network without flying (trains, coaches, buses, ferries; changes fine).', conts: all, how: 'You have all three crossings, now make them one network.', target: 1, reward: round5k(base * 4) };
    },
    regions: function (state, m, base) {   // every region of a country you already serve
      if (!PLACES || !m.lines) return null;
      var c = m.ccs.filter(function (cc) { return REGIONS[cc]; }).map(function (cc) { return { cc: cc, r: regionsOf(state, m, cc) }; }).filter(function (q) { return q.r.served.length && q.r.missing.length; });
      if (!c.length) return null;
      var k = pickWeighted(state, c, function (q) { return q.r.served.length; }), n = k.r.served.length, all = n + k.r.missing.length, T = k.r.missing.length <= 6 ? all : n + 5, w = REGION_WORD[k.cc] || 'region', ws = w.replace(/y$/, 'ie') + 's';
      return { kind: 'build', title: (T === all ? 'Every ' + w + ' of ' + countryName(state, k.cc) : 'Around ' + countryName(state, k.cc) + ': ' + T + ' of ' + all + ' ' + ws), desc: 'Have a ground stop within ' + CITY_M / 1000 + ' km of the main city in ' + (T === all ? 'all ' + all : T + ' of the ' + all) + ' ' + ws + '. They don\'t have to be joined.', cc: k.cc, target: T, reward: round5k(base * (1.5 + (T - n) * 0.5)) };
    },
    airsave: function (state, m, base) {   // an airport with flights and no way to get there on the ground
      if (!PLACES || !m.modes.plane) return null;
      var c = lonelyAirports(state, m).filter(function (a) { return !ensureReq(state).active.some(function (q) { return q.airId === a.s.id; }); }); if (!c.length) return null;
      var k = pickWeighted(state, c, function (a) { return a.n * Math.sqrt(a.P.p) * (a.near ? 8 : 1); }), nm = /…$/.test(k.s.name || '…') ? k.P.n + ' airport' : k.s.name;   // your lines already in the city: much more likely
      return { kind: 'build', title: 'Rescue ' + nm, desc: nm + ' has flights but no way to get there on the ground. Join it to ' + k.P.n + ' (' + Math.round(k.d / 1000) + ' km) by train, bus, coach, tram or metro; changes fine. Needs a stop within ' + CORRIDOR_M / 1000 + ' km of the airport and one within 5 km of the centre of ' + k.P.n + '.', sid: k.s.id, towns: [{ n: nm, x: k.s.x, y: k.s.y }, { n: k.P.n, x: k.P.x, y: k.P.y, r: 5000 }], target: 1, reward: round5k(base * 2) };
    },
    citylines: function (state, m, base) {
      var t = townStats(state, m).lines; if (!t || m.lines < 3) return null;
      var T = t.n + 1;
      return { kind: 'build', title: 'Big city network: ' + T + ' lines in one city', desc: 'One city served by ' + T + ' ground lines (branches and flights not counted). Best now: ' + t.town + ', ' + t.n + '.', target: T, reward: round5k(base * 1.2) };
    },
    citymodes: function (state, m, base) {
      var t = townStats(state, m).modes, open = S.MODE_ORDER.filter(function (k) { return k !== 'plane' && S.isUnlocked(state, k); }).length; if (!t || t.nm + 1 > open) return null;
      return { kind: 'build', title: 'A city with everything: ' + (t.nm + 1) + ' modes', desc: 'One city with lines of ' + (t.nm + 1) + ' different modes, flights not counted. Best now: ' + t.town + ' with ' + Object.keys(t.modes).map(modeName).join(', ') + '.', target: t.nm + 1, reward: round5k(base * 1.5) };
    },
    metrocities: function (state, m, base) {
      if (!S.isUnlocked(state, 'metro')) return null;
      var c = townStats(state, m).metro, T = c.length + 1;
      return { kind: 'build', title: 'Metro in ' + T + (T === 1 ? ' city' : ' cities'), desc: 'Run a metro line in ' + T + ' different cities at least 30 km apart' + (c.length ? ' (now: ' + c.join(', ') + ')' : '') + '.', target: T, reward: round5k(base * 1.6) };
    },
    lmkind: function (state, m, base) {
      var have = {}; (state.landmarks || []).forEach(function (l) { have[l.kind] = (have[l.kind] || 0) + 1; });
      var c = Object.keys(LM_PLURAL).filter(function (k) { return (have[k] || 0) >= (m.lmKinds[k] || 0) + 5; }); if (!c.length || !m.lines) return null;
      var k = pick(state, c), n = m.lmKinds[k] || 0, T = n + Math.max(2, Math.min(15, Math.round(n * 0.1)));
      return { kind: 'build', title: LM_ICON[k] + ' Serve ' + T + ' ' + LM_PLURAL[k], desc: 'Stops on working lines within 500 m of ' + T + ' ' + LM_PLURAL[k] + '. ' + n + ' now.', lm: k, target: T, reward: round5k(base * 1.4) };
    }
  };
  function num(v) { return Math.round(v).toLocaleString('en-GB'); }

  /* How far along a goal is. frac 0..1, text for the card. */
  function progress(state, g, m) {
    m = m || metrics(state);
    var st = state.stats || { riders: 0, profit: 0, lines: {} };
    var f = 0, text = '', done = false, bad = '';
    switch (g.key) {
      case 'linelen': { var lk0 = g.ground ? m.maxLineKmGround : m.maxKm; f = lk0 / g.target; text = lk0.toFixed(1) + ' of ' + g.target + ' km'; break; }
      case 'places': f = m.places / g.target; text = m.places + ' of ' + g.target + ' places'; break;
      case 'countries': f = m.ccs.length / g.target; text = m.ccs.length + ' of ' + g.target + ' countries'; break;
      case 'lines': f = m.lines / g.target; text = m.lines + ' of ' + g.target + ' lines'; break;
      case 'modeline': f = m.modes[g.mode] ? 1 : 0; text = f ? 'Done' : 'Not yet'; break;
      case 'pax': f = state.lifetimePax / g.target; text = num(state.lifetimePax) + ' of ' + num(g.target); break;
      case 'dailyriders': case 'ridersoon': f = st.riders / g.target; text = num(st.riders) + ' of ' + num(g.target) + ' a day'; break;
      case 'profit': f = st.profit / g.target; text = money(st.profit) + ' of ' + money(g.target) + ' a day'; break;
      case 'balance': f = state.balance / g.target; text = money(state.balance) + ' of ' + money(g.target); break;
      case 'realnames': f = m.real / g.target; text = m.real + ' of ' + g.target + ' stops'; break;
      case 'walklinks': f = m.walks / g.target; text = m.walks + ' of ' + g.target + ' links'; break;
      case 'upgrade': f = m.upgraded / g.target; text = m.upgraded + ' of ' + g.target + ' lines'; break;
      case 'landmarks': f = m.lmServed / g.target; text = m.lmServed + ' of ' + g.target + ' landmarks'; break;
      case 'lean': f = Math.min(1, m.minLoad / g.target); text = 'Emptiest line: ' + Math.round(m.minLoad * 100) + '% full (goal 25%)'; break;
      case 'busyair': { var bs = busyServed(state); f = bs.served.length / g.target; text = bs.served.length + ' of ' + g.target + (bs.served.length ? ' (' + bs.served.join(', ') + ')' : ''); break; }
      case 'aircountries': { var ac = airInfo(state).ccs.length; f = ac / g.target; text = ac + ' of ' + g.target + ' countries'; break; }
      case 'airhub2': { var h5 = airInfo(state).hubs5; f = h5 / g.target; text = h5 + ' of ' + g.target + ' airports with 5+ routes'; break; }
      case 'worldhub': { var wh = airInfo(state).worldHub; f = wh.n / g.target; text = 'Best: ' + (wh.name || 'none') + ', ' + wh.n + ' of ' + g.target + ' continents'; break; }
      case 'roundworld': { var rg = roundGap(state); f = Math.max(0, Math.min(1, (360 - rg.gap) / (360 - ROUND_GAP))); text = rg.gap <= ROUND_GAP ? 'All the way round!' : 'Biggest gap: ' + Math.round(rg.gap) + '°' + (rg.between ? ' (' + rg.between + ')' : '') + ', needs ' + ROUND_GAP + '° or less'; break; }
      case 'airrail': { var ar = airInfo(state).linked; f = ar / g.target; text = ar + ' of ' + g.target + ' airports'; break; }
      case 'domestic': { var dm = airInfo(state).domestic; f = dm.n / g.target; text = 'Best: ' + dm.n + (dm.cc ? ' in ' + dm.cc : '') + ' of ' + g.target; break; }
      case 'islandair': { var il = islandsServed(state); f = il.served.length / g.target; text = il.served.length + ' of ' + g.target + (il.served.length ? ' (' + il.served.join(', ') + ')' : ''); break; }
      case 'corridor': { var cl = corridorLegs(state, g.towns); f = cl / g.target; text = cl + ' of ' + g.target + ' legs joined' + (cl < g.target ? ' · next: ' + g.towns[firstOpenLeg(state, g.towns)].n + ' → ' + g.towns[firstOpenLeg(state, g.towns) + 1].n : ''); break; }
      case 'famous': { var fo = firstOpenLeg(state, g.towns), fl0 = corridorLegs(state, g.towns); f = fl0 / g.target; text = fl0 + ' of ' + g.target + ' legs joined' + (fl0 < g.target ? ' · next: ' + g.towns[fo].n + ' → ' + g.towns[fo + 1].n : ''); break; }
      case 'regions': { var rg0 = PLACES ? regionsOf(state, m, g.cc) : { served: [], missing: [] }; f = rg0.served.length / g.target; text = rg0.served.length + ' of ' + g.target + (rg0.served.length ? ' (' + rg0.served.join(', ') + ')' : ''); break; }
      case 'tour': {
        var tv = tourView(state, g), np = 0, nx = -1; g.towns.forEach(function (T, i) { if (T.res === 1) np++; if (T.res === undefined && nx < 0) nx = i; });
        f = nx < 0 ? (np ? 1 : 0) : Math.min(0.99, np / g.target);
        text = np + ' of ' + g.target + ' shows played';
        if (nx >= 0) { var td = g.towns[nx].day - state.day; text += ' · next: ' + g.towns[nx].n + (td <= 0 ? ' tonight' : td === 1 ? ' tomorrow' : ' in ' + td + ' days') + ', ' + (tv[nx].ok ? 'ready ✓' : tv[nx].served ? 'served, but not joined to the last show' : 'no stop there yet'); }
        break;
      }
      case 'wonder': { var ws = wonderState(state, g.spot, g.r || WONDER_M); f = ws / 2; text = ws === 2 ? 'Open to visitors' : ws ? 'A stop is there, but it isn\'t joined to anywhere 100 km away' : 'No stop near it yet'; break; }
      case 'conthop': { var cp = contNets(state), cj0 = contsJoined(cp, g.conts), on = g.conts.filter(function (c) { return cp[c]; }); f = cj0 ? 1 : 0; text = cj0 ? 'Joined' : on.length === g.conts.length ? 'You have ground lines on all of them, but not joined yet' : 'Ground lines in ' + (on.join(' and ') || 'none of them') + ' so far'; break; }
      case 'airsave': {
        var as = S.stationMap(state).get(g.sid); if (!as) { bad = 'That airport stop is gone'; text = 'Airport gone'; break; }
        g.towns[0].x = as.x; g.towns[0].y = as.y;   // it may have been moved
        f = corridorLegs(state, g.towns); text = f ? 'Joined' : 'Not joined to ' + g.towns[1].n + ' on the ground yet'; break;
      }
      case 'capitalsair': { var cj3 = capitalsJoined(state, true); f = cj3.best / g.target; text = cj3.best + ' of ' + g.target + (cj3.bestNames.length ? ' (' + cj3.bestNames.join(', ') + ')' : ''); break; }
      case 'capitals': { var cj2 = capitalsJoined(state, false); f = cj2.best / g.target; text = cj2.best + ' of ' + g.target + (cj2.bestNames.length ? ' (' + cj2.bestNames.join(', ') + ')' : ''); break; }
      case 'landmark':
      case 'spot': {
        var sMap = S.stationMap(state), hit = false;
        var reachM = g.key === 'spot' ? SPOT_M : LM_M;   // v103: busy areas 1 km (was 400 m), landmarks 500 m since v137
        working(state).forEach(function (L) { L.stations.forEach(function (id) { var s = sMap.get(id); if (s && distM(state, s, g.spot) <= reachM) hit = true; }); });
        f = hit ? 1 : 0; text = hit ? 'Served' : 'No stop near the marker yet'; break;
      }
      case 'busonly':
        f = st.profit / g.target; text = money(st.profit) + ' of ' + money(g.target) + ' a day';
        if (!m.lines) { f = 0; bad = 'Build a bus line first'; }
        else if (!m.allBus) { f = Math.min(f, 0.99); bad = 'Only bus lines allowed'; }
        break;
      case 'allprofit':
        f = m.lines ? m.profitable / m.lines : 0; text = m.profitable + ' of ' + m.lines + ' lines in profit';
        if (m.lines < g.target) bad = 'Needs at least ' + g.target + ' lines';
        break;
      case 'airline': f = m.planeRiders / g.target; text = num(m.planeRiders) + ' of ' + num(g.target) + ' a day'; if (!m.modes.plane) bad = 'Needs a plane line'; break;
      case 'hub': f = m.maxHub / g.target; text = 'Best stop: ' + m.maxHub + ' of ' + g.target + ' lines'; break;
      case 'fleet': f = m.vehicles / g.target; text = num(m.vehicles) + ' of ' + num(g.target) + ' vehicles'; break;
      case 'stops': case 'quickstops': f = m.stops / g.target; text = m.stops + ' of ' + g.target + ' stops'; break;
      case 'modemix': { var mc = Object.keys(m.modes).length; f = mc / g.target; text = mc + ' of ' + g.target + ' modes'; break; }
      case 'longstops': f = m.maxStops / g.target; text = 'Longest line: ' + m.maxStops + ' of ' + g.target + ' stops'; break;
      case 'crossborder': f = m.crossBorder ? 1 : 0; text = m.crossBorder ? 'Done' : 'No line crosses a border yet'; break;
      case 'modekm': { var km = m.kmMode[g.mode] || 0; f = km / g.target; text = km.toFixed(1) + ' of ' + g.target + ' km'; break; }
      case 'namer': f = m.named / g.target; text = m.named + ' of ' + g.target + ' named'; break;
      case 'reachpop': f = m.reachPop / g.target; text = num(m.reachPop) + ' of ' + num(g.target) + ' residents'; break;
      case 'reachjobs': f = m.reachJobs / g.target; text = num(m.reachJobs) + ' of ' + num(g.target) + ' jobs'; break;
      case 'busyline': f = m.maxLineRiders / g.target; text = 'Best line: ' + num(m.maxLineRiders) + ' of ' + num(g.target) + ' a day'; break;
      case 'waiting':
        f = m.waiting <= g.target ? 1 : g.target / Math.max(1, m.waiting); text = num(m.waiting) + ' left behind, goal under ' + num(g.target);
        if (!m.lines) bad = 'Build a line first';
        break;
      case 'quickbal': f = state.balance / g.target; text = money(state.balance) + ' of ' + money(g.target); break;
      case 'quickprofit': f = st.profit / g.target; text = money(st.profit) + ' of ' + money(g.target) + ' a day'; break;
      case 'millioncity': { var c1 = millions(state, m); f = c1.served.length / g.target; text = c1.served.length + ' of ' + g.target + ' cities'; break; }
      case 'olympic': { var c2 = olympics(state, m); f = c2.served.length / g.target; text = c2.served.length + ' of ' + g.target + ' cities'; break; }
      case 'borders': { var c3 = borders(state, m).length; f = c3 / g.target; text = c3 + ' of ' + g.target + ' pairs'; break; }
      case 'national': { var c4 = PLACES ? nationalNet(state, m, topCities(g.cc)) : []; f = c4.length / g.target; text = c4.length + ' of ' + g.target + ' joined' + (c4.length ? ': ' + c4.join(', ') : ''); break; }
      case 'citylines': { var c5 = townStats(state, m).lines; f = (c5 ? c5.n : 0) / g.target; text = c5 ? c5.town + ': ' + c5.n + ' of ' + g.target + ' lines' : 'No city yet'; break; }
      case 'citymodes': { var c6 = townStats(state, m).modes; f = (c6 ? c6.nm : 0) / g.target; text = c6 ? c6.town + ': ' + c6.nm + ' of ' + g.target + ' modes (' + Object.keys(c6.modes).map(modeName).join(', ') + ')' : 'No city yet'; break; }
      case 'metrocities': { var c7 = townStats(state, m).metro.length; f = c7 / g.target; text = c7 + ' of ' + g.target + (c7 ? ' (' + townStats(state, m).metro.join(', ') + ')' : ''); break; }
      case 'lmkind': { var c8 = (m.lmKinds || {})[g.lm] || 0; f = c8 / g.target; text = c8 + ' of ' + g.target + ' ' + LM_PLURAL[g.lm]; break; }
      case 'loop': f = m.maxLoopStops / g.target; text = m.maxLoopStops ? 'Biggest loop: ' + m.maxLoopStops + ' of ' + g.target + ' stops' : 'No loop yet'; break;
      case 'modehub': f = m.modeHub / g.target; text = 'Best stop: ' + m.modeHub + ' of ' + g.target + ' modes'; break;
      case 'continents': f = m.conts.length / g.target; text = m.conts.length + ' of ' + g.target + ' continents'; break;
      case 'airhub': f = m.airHub / g.target; text = 'Best airport: ' + m.airHub + ' of ' + g.target + ' routes'; break;
      case 'modefleet': { var fl = m.modeFleet[g.mode] || 0; f = fl / g.target; text = num(fl) + ' of ' + num(g.target) + ' vehicles'; break; }
      case 'moderiders': { var mr = m.modeRiders[g.mode] || 0; f = mr / g.target; text = 'Best ' + modeName(g.mode) + ' line: ' + num(mr) + ' of ' + num(g.target) + ' a day'; break; }
      case 'modecount': { var mc2 = m.modeCount[g.mode] || 0; f = mc2 / g.target; text = mc2 + ' of ' + g.target + ' ' + modeName(g.mode) + ' lines'; break; }
      case 'groundkm': f = m.groundKm / g.target; text = num(m.groundKm) + ' of ' + num(g.target) + ' km'; break;
      case 'netmodes': f = m.netModes / g.target; text = 'Best network: ' + m.netModes + ' of ' + g.target + ' modes'; break;
      case 'longflight': { var pk = m.kmMode.plane || 0; f = pk / g.target; text = num(pk) + ' of ' + num(g.target) + ' km'; break; }
      case 'rescue': {
        var rl = S.lineById(state, g.lineId), rs = st.lines && st.lines[g.lineId];
        if (!rl) { f = 0; bad = 'That line was deleted'; text = 'Line gone'; break; }
        var rp = rs ? rs.profit : 0; f = rp / g.target; text = money(rp) + ' of ' + money(g.target) + ' a day'; break;
      }
      case 'quickplace': f = m.places / g.target; text = m.places + ' of ' + g.target + ' places'; break;
      case 'starline': f = m.maxLineProfit / g.target; text = money(m.maxLineProfit) + ' of ' + money(g.target) + ' a day'; break;
    }
    if (!isFinite(f) || f < 0) f = 0;
    done = f >= 1 && !bad;
    if (bad && f >= 1) f = 0.99;
    var hint = done ? '' : goalHint(state, g, m);   // v119: which line, stop or airport is closest
    return { frac: Math.min(1, f), text: text, bad: bad, done: done, hint: hint };
  }

  /* v120: capitals goals: a capital whose stops sit in networks that aren't joined (Paris: Gare Montparnasse on its own, Gare du Nord
     with RER B) is named with a stop from each, and how many capitals joining them would give; else the nearest capital not reached */
  function capitalHint(state, anyWay) {
    if (!CAP_PTS.length) return '';
    var ground = netGroups(state, !anyWay), stops = groundStops(state, anyWay), lineCount = {}, per = {}, capGroups = [];
    working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { lineCount[id] = (lineCount[id] || 0) + 1; }); });
    CAP_PTS.forEach(function (c) {
      var gs = {};
      stops.forEach(function (o) {
        var s0 = anyWay ? o.s : o, lim = anyWay && o.air ? CAPITAL_AIR_M : CAPITAL_M;
        if (Math.abs(s0.x - c.x) > 6000 || Math.abs(s0.y - c.y) > 6000) return;
        var d = distM(state, s0, c); if (d > lim) return;
        var gk = ground(s0.id); if (gk === null) return;
        var cur = gs[gk], score = (lineCount[s0.id] || 0) * 1e6 - d;   // the stop with the most lines stands for its network, then the nearest
        if (!cur || score > cur.score) gs[gk] = { s: s0, score: score };
      });
      Object.keys(gs).forEach(function (gk) { (per[gk] = per[gk] || {})[c.n] = 1; });
      capGroups.push({ c: c, gs: gs });
    });
    var best = 0; Object.keys(per).forEach(function (gk) { best = Math.max(best, Object.keys(per[gk]).length); });
    var split = null;
    capGroups.forEach(function (cg) {
      var ks = Object.keys(cg.gs); if (ks.length < 2) return;
      var all = {}; ks.forEach(function (gk) { Object.keys(per[gk]).forEach(function (n) { all[n] = 1; }); });
      var n = Object.keys(all).length;
      if (n > best && (!split || n > split.n)) split = { cg: cg, ks: ks, n: n };
    });
    if (split) {
      var names = split.ks.sort(function (a, b) { return Object.keys(per[b]).length - Object.keys(per[a]).length; }).map(function (gk) { return split.cg.gs[gk].s.name; });
      return split.cg.c.n + ' is in ' + names.length + ' networks that aren\'t joined: ' + (names.length === 2 ? names[0] + ' and ' + names[1] : listNames(names, 3)) + '. Joining them gives ' + split.n + ' capitals.';
    }
    // otherwise: the capital not yet in your best network that is nearest to it
    var bestG = null; Object.keys(per).forEach(function (gk) { if (!bestG || Object.keys(per[gk]).length > Object.keys(per[bestG]).length) bestG = gk; });
    if (!bestG) return '';
    var inBest = per[bestG], bs = stops.map(function (o) { return anyWay ? o.s : o; }).filter(function (s0) { return String(ground(s0.id)) === bestG; }), near = null;
    CAP_PTS.forEach(function (c) {
      if (inBest[c.n]) return;
      var d = Infinity; bs.forEach(function (s0) { d = Math.min(d, distM(state, s0, c)); });
      if (d < Infinity && (!near || d < near.d)) near = { c: c, d: d };
    });
    return near ? 'Nearest capital to add: ' + near.c.n + ' (' + num(near.d / 1000) + ' km from that network)' : '';
  }

  /* v119: for goals about one line, stop, airport or network, say which one is closest to the target */
  function lineLabel(L) { return L.name || ('Line ' + (L.n || L.id)); }
  function listNames(a, max) { max = max || 3; return a.slice(0, max).join(', ') + (a.length > max ? ' and ' + (a.length - max) + ' more' : ''); }
  var MODE_NAMES = { bus: 'bus', tram: 'tram', lightrail: 'light rail', coach: 'coach', rail: 'commuter rail', metro: 'metro', intercity: 'intercity', hsr: 'high-speed rail', ferry: 'ferry', plane: 'plane' };
  /* v163: what to do, without the numbers and names of the day the goal was made: the progress line and the hint show those, up to date.
     Works on the text, so goals already open in a save are tidied too. */
  function goalDesc(g) {
    return (g.desc || '')
      .replace(/ (Joined now|Served now|Best now|Longest now|Biggest gap now|Still missing)\b.*$/, '')
      .replace(/ You have (named )?[\d,]+ (now|so far)\.$/, '').replace(/ [\d,.]+( km)? now\.$/, '')
      .replace(/ \((\d+ now: |\d+ now\)\. Some near|now: ).*$/, '.')
      .replace(/ \((you have |it makes )?[^() ]+ now\)/, '');
  }
  function goalHint(state, g, m) {
    var sMap = S.stationMap(state), lines = working(state), stats = state.stats || { lines: {} };
    function topLine(score, unit) {   // the line with the highest score
      var best = null, bv = -Infinity;
      lines.forEach(function (L) { var v = score(L); if (v !== null && v > bv) { bv = v; best = L; } });
      return best ? 'Closest: ' + lineLabel(best) + (unit ? ' (' + unit(bv) + ')' : '') : '';
    }
    function stopCounts(filter) {   // stop id -> lines through it (of lines passing filter)
      var c = {}; lines.forEach(function (L) { if (filter && !filter(L)) return; var seen = {}; L.stations.forEach(function (id) { if (seen[id]) return; seen[id] = 1; c[id] = (c[id] || 0) + 1; }); }); return c;
    }
    function nearTarget(c, target, what) {   // stops one short of the target (else the best ones)
      var ids = Object.keys(c), best = 0; ids.forEach(function (id) { if (c[id] < target) best = Math.max(best, c[id]); });
      if (!best) return '';
      var names = ids.filter(function (id) { return c[id] === best; }).map(function (id) { var q = sMap.get(+id); return q ? q.name : id; });
      return 'Closest: ' + listNames(names) + ' (' + best + ' ' + what + ')';
    }
    switch (g.key) {
      case 'busyair': { var bm = busyServed(state).missing; return bm.length ? 'Busiest still to add: ' + listNames(bm, 6) : ''; }
      case 'islandair': { var im = islandsServed(state).missing; return im.length ? 'Near your airports: ' + im.slice(0, 5).join(', ') : ''; }
      case 'millioncity': case 'olympic': { var ms = (g.key === 'olympic' ? olympics : millions)(state, m).missing; return ms.length ? (g.key === 'olympic' ? 'Still missing, nearest first: ' : 'Nearest to your stops: ') + ms.slice(0, g.key === 'olympic' ? 23 : 3).map(function (P) { return P.n; }).join(', ') : ''; }
      case 'national': { if (!PLACES) return ''; var tc = topCities(g.cc), jn = nationalNet(state, m, tc), left = tc.filter(function (P) { return jn.indexOf(P.n) < 0; }).map(function (P) { return P.n; }); return left.length ? 'Still to join: ' + left.join(', ') : ''; }
      case 'regions': { var rm = PLACES ? regionsOf(state, m, g.cc).missing : []; return rm.length ? 'Still missing, nearest first: ' + rm.join(', ') : ''; }
      case 'citymodes': return 'Any city counts. Most modes now: ' + townStats(state, m).all.slice().sort(function (a, b) { return b.nm - a.nm; }).slice(0, 4).map(function (t) { return t.town + ' ' + t.nm; }).join(', ');
      case 'hub': return nearTarget(stopCounts(), g.target, 'lines');
      case 'airhub': case 'airhub2': return nearTarget(stopCounts(function (L) { return S.MODES[L.mode].straight; }), g.key === 'airhub2' ? 5 : g.target, 'routes');
      case 'modehub': {
        var md = {}; lines.forEach(function (L) { L.stations.forEach(function (id) { (md[id] = md[id] || {})[L.mode] = 1; }); });
        var c = {}; Object.keys(md).forEach(function (id) { c[id] = Object.keys(md[id]).length; });
        var h = nearTarget(c, g.target, 'modes'); if (!h) return '';
        var bestId = Object.keys(c).filter(function (id) { return c[id] < g.target; }).sort(function (a, b) { return c[b] - c[a]; })[0];
        return h + ': ' + Object.keys(md[bestId]).map(function (k) { return MODE_NAMES[k] || k; }).join(', ');
      }
      case 'netmodes': {
        var gr = netGroups(state), nets = {};
        lines.forEach(function (L) { var r = gr(L.stations[0]); if (r === null) return; var n = nets[r] = nets[r] || { modes: {}, towns: {} }; n.modes[L.mode] = 1; L.stations.forEach(function (id) { var q = sMap.get(id); if (q && q.town) n.towns[q.town] = (n.towns[q.town] || 0) + 1; }); });
        var best = null; Object.keys(nets).forEach(function (r) { if (!best || Object.keys(nets[r].modes).length > Object.keys(best.modes).length) best = nets[r]; });
        if (!best) return '';
        var town = Object.keys(best.towns).sort(function (a, b) { return best.towns[b] - best.towns[a]; })[0];
        var missing = S.MODE_ORDER.filter(function (k) { return !best.modes[k] && (!state.unlocked || k === 'bus' || state.unlocked[k]); }).map(function (k) { return MODE_NAMES[k] || k; });
        return 'Best: the ' + (town || 'biggest') + ' network · missing: ' + (missing.join(', ') || 'none');
      }
      case 'wonder': return g.how ? 'The real way there: ' + g.how + '.' : '';
      case 'conthop': return g.how || '';
      case 'tour': {
        var tv2 = tourView(state, g), miss = g.towns.filter(function (T, i) { return T.res === undefined && !tv2[i].ok; });
        return miss.length ? 'Still to join: ' + miss.map(function (T) { return T.n + ' (day ' + T.day + ')'; }).join(', ') : 'Every show left is ready.';
      }
      case 'worldhub': {
        var ap = {}; lines.forEach(function (L) { if (!S.MODES[L.mode].straight || L.vehicles <= 0) return; L.stations.forEach(function (id) { var cs = ap[id] = ap[id] || {}; L.stations.forEach(function (o) { var q = sMap.get(o); if (q && q.cc && CONTINENT[q.cc]) cs[CONTINENT[q.cc]] = 1; }); }); });
        var bid = null; Object.keys(ap).forEach(function (id) { if (!bid || Object.keys(ap[id]).length > Object.keys(ap[bid]).length) bid = id; });
        if (!bid) return ''; var bq = sMap.get(+bid);
        return 'Closest: ' + (bq ? bq.name : bid) + ' (' + Object.keys(ap[bid]).join(', ') + ')';
      }
      case 'airline': return topLine(function (L) { var ls = stats.lines[L.id]; return L.mode === 'plane' && ls ? ls.riders : null; }, function (v) { return num(v) + ' a day'; });
      case 'starline': return topLine(function (L) { var ls = stats.lines[L.id]; return ls ? ls.profit : null; }, function (v) { return money(v) + ' a day'; });
      case 'busyline': return topLine(function (L) { var ls = stats.lines[L.id]; return ls ? ls.riders : null; }, function (v) { return num(v) + ' a day'; });
      case 'linelen': return topLine(function (L) { return g.ground && S.MODES[L.mode].straight ? null : S.lineLenM(state, L, sMap) / 1000; }, function (v) { return num(v) + ' km'; });
      case 'longflight': return topLine(function (L) { return S.MODES[L.mode].straight ? S.lineLenM(state, L, sMap) / 1000 : null; }, function (v) { return num(v) + ' km'; });
      case 'longstops': return topLine(function (L) { return S.stopCount ? S.stopCount(L) : L.stations.length; }, function (v) { return v + ' stops'; });
      case 'capitals': case 'capitalsair': return capitalHint(state, g.key === 'capitalsair');
      case 'loop': return topLine(function (L) { return S.isLoop && S.isLoop(L) ? S.stopCount(L) : null; }, function (v) { return v + ' stops'; });
    }
    return '';
  }

  function makeGoal(state, key, m) {
    var g = MAKERS[key](state, m, rewardBase(state));
    if (!g) return null;
    g.key = key;
    return g;
  }

  function refill(state, m) {
    var G = ensureGoals(state), added = []; m = m || metrics(state);
    var guard = 0;
    while (G.active.length < 3 && guard++ < 40) {
      var haveKeys = G.active.map(function (g) { return g.key; });
      var haveKinds = G.active.map(function (g) { return g.kind; });
      var keys = Object.keys(MAKERS).filter(function (k) { return haveKeys.indexOf(k) < 0 && k !== G.avoidKey; });
      if (!keys.length) break;
      // v66: avoid the last 12 goal types you finished, missed or skipped, so the same ones do not keep coming back
      var recent = G.recent || [], notRecent = keys.filter(function (k) { return recent.indexOf(k) < 0; });
      if (notRecent.length >= 3) keys = notRecent;
      // prefer a kind that is not shown yet, and not the one just completed
      // v104: no longer one goal of each kind; at most one numbers goal and one challenge at a time, place goals weighted up (goalWeight)
      var capped = keys.filter(function (k) { var kd = kindOf(k); return !((kd === 'numbers' || kd === 'challenge') && haveKinds.indexOf(kd) >= 0); });
      var pool = capped.length ? capped : keys;
      var g = null, tries = pool.slice();
      while (!g && tries.length) {
        var tw = 0; tries.forEach(function (q) { tw += goalWeight(q, G); });
        var pk = rnd(state) * tw, ix = 0;
        for (; ix < tries.length - 1; ix++) { pk -= goalWeight(tries[ix], G); if (pk <= 0) break; }
        var k = tries.splice(ix, 1)[0];
        g = makeGoal(state, k, m);
      }
      if (!g) {   // nothing in the preferred group fits this game right now: try every other type, then the recent ones too
        var rest = Object.keys(MAKERS).filter(function (q) { return haveKeys.indexOf(q) < 0 && pool.indexOf(q) < 0; });
        rest.sort(function (a, b) { return (recent.indexOf(a) >= 0) - (recent.indexOf(b) >= 0); });
        while (!g && rest.length) g = makeGoal(state, rest.shift(), m);
      }
      if (!g) break;
      g.id = G.nextId++;
      g.start = state.day;
      if (g.days) g.deadline = state.day + g.days;
      if (FRESH[g.key]) (G.had = G.had || {})[g.key] = 1;
      G.active.push(g); added.push(g);
    }
    return added;
  }
  /* v104: goals that send you somewhere on the map come up 3x as often, number goals (save, earn, carry X) a third as often */
  var PLACE_GOALS = { corridor: 1, capitals: 1, capitalsair: 1, busyair: 1, aircountries: 1, worldhub: 1, roundworld: 1, domestic: 1, islandair: 1, spot: 1, landmark: 1, landmarks: 1, quickplace: 1, places: 1, countries: 1, crossborder: 1, continents: 1, longflight: 1, millioncity: 1, olympic: 1, borders: 1, national: 1, metrocities: 1, lmkind: 1, famous: 1, regions: 1, airsave: 1, tour: 1, wonder: 1, conthop: 1 };
  var FRESH = { tour: 1, wonder: 1, conthop: 1 };   // v192: new types come up sooner until you have had each once
  function goalWeight(k, G) { return FRESH[k] && G && !(G.had && G.had[k]) ? 12 : PLACE_GOALS[k] ? 3 : kindOf(k) === 'numbers' ? 0.33 : 1; }
  function remember(G, key) { if (!G.recent) G.recent = []; G.recent.unshift(key); if (G.recent.length > 12) G.recent.length = 12; }
  function kindOf(key) { return { linelen: 'build', places: 'build', countries: 'build', lines: 'build', modeline: 'build', pax: 'numbers', dailyriders: 'numbers', profit: 'numbers', balance: 'numbers', spot: 'contract', ridersoon: 'contract', busonly: 'challenge', allprofit: 'challenge', airline: 'challenge', starline: 'challenge', hub: 'build', fleet: 'numbers', stops: 'build', modemix: 'build', longstops: 'build', crossborder: 'build', modekm: 'build', namer: 'build', reachpop: 'numbers', reachjobs: 'numbers', busyline: 'numbers', waiting: 'challenge', quickbal: 'contract', quickprofit: 'contract', quickstops: 'contract', loop: 'build', modehub: 'build', continents: 'build', airhub: 'build', modefleet: 'numbers', moderiders: 'numbers', modecount: 'build', groundkm: 'build', netmodes: 'build', longflight: 'build', rescue: 'contract', quickplace: 'contract', landmark: 'build', realnames: 'build', walklinks: 'build', upgrade: 'build', landmarks: 'build', lean: 'challenge', corridor: 'build', capitals: 'build', capitalsair: 'build', busyair: 'build', aircountries: 'build', airhub2: 'build', worldhub: 'build', roundworld: 'build', airrail: 'build', domestic: 'build', islandair: 'build', millioncity: 'build', olympic: 'build', borders: 'build', national: 'build', citylines: 'build', citymodes: 'build', metrocities: 'build', lmkind: 'build', famous: 'build', regions: 'build', airsave: 'build', tour: 'build', wonder: 'build', conthop: 'build' }[key]; }

  /* Drop a goal you do not want, free. A different one takes its place. */
  function skip(state, id) {
    var G = ensureGoals(state), g = G.active.filter(function (q) { return q.id === id; })[0];
    if (!g) return null;
    G.active = G.active.filter(function (q) { return q.id !== id; });
    G.skipped = (G.skipped || 0) + 1;
    G.avoidKey = g.key; remember(G, g.key);
    refill(state);
    G.avoidKey = null;
    return g;
  }

  /* Checks every active goal: pays out finished ones, drops expired contracts, tops the list up. Returns events for the UI. */
  var LAST_M = null;   // v161: the day's numbers, worked out once and used again for the badges
  function check(state) {
    var G = ensureGoals(state), out = [], m = metrics(state);
    var keep = [];
    G.active.forEach(function (g) {
      if (!MAKERS[g.key]) return;
      if (g.key === 'spot' && g.desc) g.desc = g.desc.replace('within 400 m', 'within 1 km');
      if (g.key === 'walklinks' && g.desc) g.desc = g.desc.replace('within 350 m', 'within ' + S.BAL.walkM + ' m');   // v143
      if (g.key === 'linelen' && !g.ground) {   // v139: an open line-length goal made from a flight becomes a ground one, same reward and days
        var ng = MAKERS.linelen(state, m, 0); g.title = ng.title; g.desc = ng.desc; g.target = ng.target; g.ground = 1;
      }
      if ((g.key === 'landmark' || g.key === 'landmarks') && g.desc) g.desc = g.desc.replace('within 400 m', 'within 500 m');   // v137   // v103: busy areas made before 1 km   // a goal type that no longer exists (for example the old "no crowding"): dropped without penalty
      if (g.key === 'tour') tourDay(state, g, out);
      var p = progress(state, g, m);
      if (p.done) {
        state.balance += g.reward;
        G.count++; G.earned += g.reward; G.lastKind = g.kind; remember(G, g.key);
        G.done.unshift({ title: g.title, reward: g.reward, day: state.day });
        if (G.done.length > 25) G.done.pop();
        out.push({ type: 'goal', goal: g });
      } else if (g.deadline !== undefined && state.day > g.deadline) {
        G.failed++; G.lastKind = g.kind; remember(G, g.key);
        if (!G.missed) G.missed = [];
        G.missed.unshift({ title: g.title, day: state.day });
        if (G.missed.length > 25) G.missed.pop();
        out.push({ type: 'goalExpired', goal: g });
      } else if (g.deadline === undefined && g.start !== undefined && state.day - g.start >= goalDays(g)) {   // v106: corridors and capitals get 180 days
        // v102: open-ended goals that sat unfinished for 90 days are retired, no penalty, so they don't block a slot for ever
        G.retired = (G.retired || 0) + 1; remember(G, g.key);
        if (!G.missed) G.missed = [];   // v116: listed with the missed ones, marked retired, so it doesn't just vanish
        G.missed.unshift({ title: g.title, day: state.day, retired: 1, days: goalDays(g) });
        if (G.missed.length > 25) G.missed.pop();
        out.push({ type: 'goalRetired', goal: g });
      } else keep.push(g);
    });
    G.active = keep;
    refill(state, m); LAST_M = m;
    return out;
  }

  /* ---------- v68b: achievements, permanent badges kept in state.ach = { id: day } ---------- */
  var ACH = [];
  function tierAch(group, icon, list, get, unit) {
    list.forEach(function (t, i) { ACH.push({ id: group + i, group: group, icon: icon, title: t[1], desc: t[2] || '', target: t[0], get: get, unit: unit || '' }); });
  }
  function oneAch(group, id, icon, title, desc, test) { ACH.push({ id: id, group: group, icon: icon, title: title, desc: desc, test: test }); }
  function achLine(state, f) { return working(state).some(function (L) { return L.vehicles > 0 && f(L); }); }
  function topTier(mode) { return function (state) { return achLine(state, function (L) { var t = S.TIERS && S.TIERS[mode]; return L.mode === mode && t && L.tier === t.length - 1; }); }; }
  var GROUPS = [['pax', 'Passengers carried'], ['riders', 'Riders a day'], ['profit', 'Profit a day'], ['bal', 'Savings'], ['lines', 'Lines'], ['stops', 'Stops'], ['ctry', 'Countries'], ['cont', 'Continents'], ['reach', 'People near a stop'], ['days', 'Time'], ['goals', 'Goals done'], ['net', 'Network'], ['fleet', 'Fleet'], ['far', 'Distance'], ['gkm', 'Ground routes'], ['planes', 'Airline'], ['real', 'Real names'], ['lms', 'Landmarks'], ['req', 'City requests'], ['jour', 'Journeys'], ['mil', 'Big cities'], ['oly', 'Olympic cities'], ['bord', 'Borders'], ['metc', 'Metro cities'], ['clin', 'One city'], ['fly', 'Airports'], ['globe', 'Around the globe'], ['veh', 'Vehicles'], ['spec', 'Special']];
  tierAch('pax', '🎟', [[1e6, 'First million', 'Carry 1 million passengers in total'], [1e7, 'Ten million'], [1e8, 'Hundred million'], [1e9, 'A billion journeys'], [1e10, 'Ten billion journeys'], [2.5e10, 'Twenty-five billion journeys']], function (state) { return state.lifetimePax || 0; });
  tierAch('riders', '👥', [[1e4, 'Busy town', '10,000 riders in one day'], [1e5, 'Big city'], [1e6, 'Million a day'], [5e6, 'Five million a day'], [1e7, 'Ten million a day'], [2e7, 'Twenty million a day'], [5e7, 'Fifty million a day']], function (state) { return state.stats ? state.stats.riders : 0; });
  tierAch('profit', '💶', [[1e5, 'In the money', '€100k profit in one day'], [1e6, 'A million a day'], [1e7, 'Ten million a day'], [1e8, 'Hundred million a day'], [1e9, 'A billion a day'], [2e9, 'Two billion a day'], [5e9, 'Five billion a day']], function (state) { return state.stats ? state.stats.profit : 0; }, '€');
  tierAch('bal', '🏦', [[1e6, 'Millionaire', '€1 million in the bank'], [1e8, 'Rich'], [1e9, 'Billionaire'], [1e10, 'Ten billion'], [1e11, 'Hundred billion'], [5e11, 'Half a trillion'], [1e12, 'Trillionaire'], [5e12, 'Five trillion']], function (state) { return state.balance; }, '€');
  tierAch('lines', '〰', [[5, 'A real network', '5 lines running'], [10, 'Ten lines'], [25, 'Twenty-five lines'], [50, 'Fifty lines'], [100, 'A hundred lines'], [150, '150 lines'], [200, 'Two hundred lines'], [300, 'Three hundred lines']], function (state, m) { return m.lines; });
  tierAch('stops', '⦿', [[50, 'Fifty stops', '50 stops on working lines'], [100, 'A hundred stops'], [250, '250 stops'], [500, '500 stops'], [1000, 'A thousand stops'], [1500, '1,500 stops'], [2000, 'Two thousand stops'], [3000, 'Three thousand stops']], function (state, m) { return m.stops; });
  tierAch('ctry', '🗺', [[2, 'Going abroad', 'Lines in 2 countries'], [5, 'Five flags'], [10, 'Ten countries'], [15, 'Fifteen countries'], [25, 'Twenty-five countries'], [40, 'Forty countries'], [50, 'Fifty countries'], [75, 'Seventy-five countries'], [100, 'A hundred countries']], function (state, m) { return m.ccs.length; });
  tierAch('cont', '🌍', [[2, 'Two continents', 'Lines on 2 continents'], [3, 'Three continents'], [4, 'Four continents'], [5, 'Five continents'], [6, 'Around the world', 'Lines on every inhabited continent']], function (state, m) { return m.conts.length; });
  tierAch('reach', '🏘', [[1e5, 'Neighbourhood', '100,000 people live near a stop'], [1e6, 'A million in reach'], [1e7, 'Ten million in reach'], [5e7, 'Fifty million in reach'], [1e8, 'Hundred million in reach'], [2e8, 'Two hundred million in reach']], function (state, m) { return m.reachPop; });
  tierAch('days', '📅', [[120, 'First year', 'Run for a whole game year (120 days)'], [365, 'Day 365'], [1000, 'Day 1,000'], [2000, 'Veteran', 'Day 2,000'], [3000, 'Day 3,000'], [3650, 'Ten real years', 'Day 3,650'], [5000, 'Day 5,000']], function (state) { return state.day; });
  tierAch('goals', '🏁', [[10, 'Goal getter', 'Finish 10 goals'], [50, 'Fifty goals'], [100, 'A hundred goals'], [250, 'Goal machine', 'Finish 250 goals']], function (state) { return (state.goals && state.goals.count) || 0; });
  oneAch('net', 'allmodes', '🚦', 'Every mode', 'Run at least one line of every mode at the same time', function (state, m) { return S.MODE_ORDER.every(function (k) { return m.modes[k]; }); });
  oneAch('net', 'loop', '⭕', 'Full circle', 'Run a loop line', function (state, m) { return m.maxLoopStops > 0; });
  oneAch('net', 'walk', '🚶', 'Mind the gap', 'Have a walking interchange between two lines', function (state) { return !!(state.stats && state.stats.walk && state.stats.walk.length); });
  oneAch('net', 'hub5', '✳', 'Grand interchange', 'One stop served by 5 lines', function (state, m) { return m.maxHub >= 5; });
  oneAch('net', 'modes4', '🔀', 'Integrated network', '4 modes joined in one network', function (state, m) { return m.netModes >= 4; });
  oneAch('net', 'border', '🛂', 'No passport needed', 'A line on the ground or water that crosses a border', function (state, m) { return !!m.groundBorder; });
  oneAch('net', 'black', '✅', 'All in the black', 'Every line makes money, with 20 lines or more', function (state, m) { return m.lines >= 20 && m.profitable === m.lines; });
  oneAch('net', 'stops40', '🛑', 'Stopping service', 'One line with 40 stops', function (state, m) { return m.maxStops >= 40; });
  oneAch('net', 'airhub', '🛫', 'Hub airport', 'One airport with 5 routes', function (state, m) { return m.airHub >= 5; });
  oneAch('net', 'matchday', '🏟', 'Matchday', 'A stop within 500 m of a stadium', function (state) { return lmServed(state).some(function (l) { return l.kind === 'stadium'; }); });
  oneAch('net', 'tourist10', '📸', 'Tourist trail', 'Stops near 10 landmarks', function (state) { return lmServed(state).length >= 10; });
  oneAch('net', 'tourist50', '🗽', 'Grand tour', 'Stops near 50 landmarks', function (state) { return lmServed(state).length >= 50; });
  oneAch('fleet', 'full', '🚌', 'Full fleet', 'A line with 150 vehicles', function (state) { return achLine(state, function (L) { return L.vehicles >= 150; }); });
  oneAch('fleet', 'a380', '✈', 'Superjumbo', 'A plane line flying the A380', topTier('plane'));
  oneAch('fleet', 'bendy', '🪗', 'Double bendy', 'A bus line with double bendy buses', topTier('bus'));
  oneAch('fleet', 'cruise', '🛳', 'Cruise ferry', 'A ferry line with cruise ferries', topTier('ferry'));
  oneAch('fleet', 'metro10', '🚇', 'Ten-car metro', 'A metro line with 10-car trains', topTier('metro'));
  oneAch('fleet', 'small', '🚐', 'Small is beautiful', 'A line that makes money with the smallest vehicle type', function (state) { var st = state.stats || { lines: {} }; return achLine(state, function (L) { return L.tier === 0 && S.TIERS && S.TIERS[L.mode] && st.lines[L.id] && st.lines[L.id].profit > 0; }); });
  oneAch('far', 'km100', '📏', 'Long line', 'A ground line 100 km long', function (state, m) { return Object.keys(m.kmMode).some(function (k) { return k !== 'plane' && m.kmMode[k] >= 100; }); });
  oneAch('far', 'fly5000', '🌐', 'Long haul', 'A flight of 5,000 km', function (state, m) { return (m.kmMode.plane || 0) >= 5000; });
  oneAch('far', 'fly10000', '🌏', 'Ultra long haul', 'A flight of 10,000 km', function (state, m) { return (m.kmMode.plane || 0) >= 10000; });
  // ---- v83: more badges ----
  oneAch('far', 'roundworld', '🌍', 'Round the world', 'Airports in one network all the way round the globe, no gap over 60°', function (state) { return roundGap(state).gap <= ROUND_GAP; });   // v109
  oneAch('far', 'fly14000', '🛰', 'Longest flight', 'A flight of 14,000 km, like Singapore to New York', function (state, m) { return (m.kmMode.plane || 0) >= 14000; });
  oneAch('far', 'ground500', '🚄', 'Cross-country', 'A ground line 500 km long', function (state, m) { return m.maxLineKmGround >= 500; });
  tierAch('gkm', '🛤', [[1000, 'Thousand kilometres', '1,000 km of routes on the ground'], [5000, 'Five thousand kilometres'], [10000, 'Ten thousand kilometres'], [20000, 'Twenty thousand kilometres'], [40000, 'Round the Earth', 'As long as the Equator']], function (state, m) { return m.groundKm; });
  tierAch('planes', '✈', [[10, 'Airline', '10 plane lines'], [25, 'Flag carrier', '25 plane lines'], [50, 'Global airline', '50 plane lines'], [75, 'Sky empire'], [100, 'A hundred routes'], [150, 'World airline']], function (state, m) { return m.modeCount.plane || 0; });
  tierAch('real', '🏷', [[50, 'On the map', '50 stops with real names'], [250, 'Real network', '250 stops with real names'], [500, 'Every name right', '500 stops with real names'], [1000, 'By the book'], [2000, 'Walking atlas']], function (state, m) { return m.real; });
  tierAch('lms', '🎡', [[100, 'City break', 'Stops near 100 landmarks'], [250, 'Travel guide', 'Stops near 250 landmarks'], [500, 'Sightseer'], [1000, 'A thousand sights'], [2000, 'Seen it all']], function (state, m) { return m.lmServed; });
  tierAch('req', '🏛', [[1, 'Good neighbour', 'Complete a city request'], [5, 'Town hall regular'], [15, 'Council favourite'], [40, 'Freedom of the city'], [75, 'Key to the city'], [150, 'Honorary mayor']], function (state) { return (state.req && state.req.done) || 0; });   // v93
  tierAch('jour', '🧭', [[1, 'Pathfinder', 'Finish a journey'], [3, 'Wayfarer', 'Finish 3 journeys'], [10, 'Grand tour', 'Finish 10 journeys'], [20, 'Explorer'], [40, 'Marco Polo']], function (state) { return (state.req && state.req.jdone) || 0; });   // v104
  oneAch('net', 'hub10', '🌟', 'Mega hub', 'One stop served by 10 lines', function (state, m) { return m.maxHub >= 10; });
  oneAch('net', 'modehub4', '🚉', 'Grand terminal', 'One stop served by 4 different modes', function (state, m) { return m.modeHub >= 4; });
  oneAch('net', 'netall', '🌐', 'One big network', 'All 9 modes joined in one connected network', function (state, m) { return m.netModes >= 9; });
  oneAch('net', 'walk5', '👟', 'Short walks', '5 walking interchanges', function (state, m) { return m.walks >= 5; });
  oneAch('net', 'loop20', '🔄', 'Circle line', 'A loop line with 20 stops', function (state, m) { return m.maxLoopStops >= 20; });
  oneAch('net', 'stadiums5', '⚽', 'Away days', 'Stops near 5 stadiums', function (state, m) { return m.stadiums >= 5; });
  oneAch('net', 'lean', '⚖', 'Lean network', 'Every line at least 25% full at peak, with 10 lines or more', function (state, m) { return m.lines >= 10 && m.minLoad >= 0.25; });
  oneAch('fleet', 'upg10', '⬆', 'Fleet renewal', '10 lines with bigger vehicles than standard', function (state, m) { return m.upgraded >= 10; });
  oneAch('fleet', 'top5', '🏆', 'Biggest and best', '5 lines running the biggest vehicle type', function (state, m) { return m.topTier >= 5; });
  oneAch('fleet', 'ferries5', '⚓', 'Admiral', '5 ferry lines', function (state, m) { return (m.modeCount.ferry || 0) >= 5; });
  oneAch('fleet', 'cashcow', '🐄', 'Cash cow', 'One line making €25 million a day', function (state, m) { return m.maxLineProfit >= 2.5e7; });
  oneAch('fleet', 'megaline', '🚇', 'Mega line', 'One line with 250,000 riders a day', function (state, m) { return m.maxLineRiders >= 250000; });

  // ---- v161: cities, borders, the globe ----
  tierAch('mil', '🌆', [[5, 'City slicker'], [20, 'Bright lights'], [50, 'Fifty big cities'], [75, 'Urban legend'], [100, 'A hundred big cities'], [200, 'Megacity master']], function (state, m) { return PLACES ? millions(state, m).served.length : 0; });
  tierAch('oly', '🏅', [[5, 'Bronze medal'], [12, 'Silver medal'], [18, 'Gold medal'], [23, 'Olympic champion']], function (state, m) { return PLACES ? olympics(state, m).served.length : 0; });
  tierAch('bord', '🛂', [[3, 'Neighbours'], [10, 'Border hopper'], [20, 'No borders'], [35, 'One continent']], function (state, m) { return borders(state, m).length; });
  tierAch('metc', '🚇', [[3, 'Going underground'], [8, 'Tunnel vision'], [15, 'Metro mogul'], [25, 'Mole of the world']], function (state, m) { return townStats(state, m).metro.length; });
  tierAch('clin', '🏙', [[5, 'Local hero'], [10, 'City network'], [15, 'Transport authority'], [25, 'Runs the whole town']], function (state, m) { var t = townStats(state, m).lines; return t ? t.n : 0; });
  oneAch('clin', 'cmod5', '🎛', 'Five ways to work', 'One city with 5 modes, flights not counted', function (state, m) { var t = townStats(state, m).modes; return !!t && t.nm >= 5; });
  oneAch('clin', 'cmod7', '🎚', 'A city with everything', 'One city with 7 modes, flights not counted', function (state, m) { var t = townStats(state, m).modes; return !!t && t.nm >= 7; });
  tierAch('fly', '🏝', [[5, 'Island hopper'], [10, 'Beach season'], [20, 'Castaway'], [35, 'Lord of the isles']], function (state, m) { return AIR_READY() ? memo(m, 'isl', function () { return islandsServed(state).served.length; }) : 0; });
  oneAch('fly', 'busy10', '🛬', 'Frequent flyer', 'Fly to 10 of the world\'s 20 busiest airports', function (state, m) { return AIR_READY() && memo(m, 'busy', function () { return busyServed(state).served.length; }) >= 10; });
  oneAch('fly', 'busy20', '🛫', 'All the big ones', 'Fly to all 20 of the world\'s busiest airports', function (state, m) { return AIR_READY() && memo(m, 'busy', function () { return busyServed(state).served.length; }) >= 20; });
  oneAch('fly', 'hub15', '✳', 'Fortress hub', 'One airport with 15 routes', function (state, m) { return m.airHub >= 15; });
  oneAch('fly', 'link5', '🚆', 'Land and go', '5 airports with at least 2 ground lines each', function (state, m) { return memo(m, 'link', function () { return airInfo(state).linked; }) >= 5; });
  oneAch('fly', 'link15', '🧳', 'Mind the luggage', '15 airports with at least 2 ground lines each', function (state, m) { return memo(m, 'link', function () { return airInfo(state).linked; }) >= 15; });
  oneAch('globe', 'arctic', '🦌', 'Polar express', 'A stop north of the Arctic Circle', function (state, m) { return lats(state, m).max > 66.56; });
  oneAch('globe', 'south', '🦘', 'Down under', 'A stop in the southern hemisphere', function (state, m) { return lats(state, m).min < 0; });
  oneAch('globe', 'forties', '🌬', 'Roaring Forties', 'A stop south of 40° south', function (state, m) { return lats(state, m).min < -40; });
  oneAch('globe', 'ushuaia', '🏔', 'End of the world', 'A stop south of 54° south, like Ushuaia', function (state, m) { return lats(state, m).min < -54; });
  oneAch('globe', 'cap10', '🚂', 'Capital express', '10 capitals joined without flights', function (state, m) { return CAP_PTS.length > 0 && memo(m, 'capg', function () { return capitalsJoined(state, false).best; }) >= 10; });
  oneAch('globe', 'cap20', '👑', 'Grand Europe', '20 capitals joined without flights', function (state, m) { return CAP_PTS.length > 0 && memo(m, 'capg', function () { return capitalsJoined(state, false).best; }) >= 20; });
  oneAch('globe', 'cap50', '🌐', 'Diplomat', '50 capitals in one network, flights included', function (state) { return CAP_PTS.length > 0 && capitalsJoined(state, true).best >= 50; });
  tierAch('veh', '🚍', [[500, 'Big garage'], [2500, 'Bigger garage'], [5000, 'Where do they all park?'], [7500, 'Traffic jam'], [10000, 'Ten thousand vehicles']], function (state, m) { return m.vehicles; });
  oneAch('spec', 'noleft', '🤝', 'Nobody left behind', 'Not one passenger left behind, with 50 lines or more', function (state, m) { return m.lines >= 50 && !!state.stats && m.waiting < 1; });
  oneAch('spec', 'ground2000', '🛌', 'Are we there yet?', 'A ground line 2,000 km long', function (state, m) { return m.maxLineKmGround >= 2000; });
  oneAch('spec', 'mega1m', '🐘', 'Million line', 'One line with a million riders a day', function (state, m) { return m.maxLineRiders >= 1e6; });
  oneAch('spec', 'bus500', '🚌', 'King of the road', 'A bus line with 500,000 riders a day', function (state, m) { return (m.modeRiders.bus || 0) >= 500000; });
  oneAch('spec', 'cow100', '🐮', 'Golden cow', 'One line making €100 million a day', function (state, m) { return m.maxLineProfit >= 1e8; });
  oneAch('spec', 'hub20', '🕸', 'Spider in the web', 'One stop served by 20 lines', function (state, m) { return m.maxHub >= 20; });
  oneAch('spec', 'loops3', '🎠', 'Merry-go-round', 'Run 3 loop lines', function (state) { return working(state).filter(function (L) { return L.vehicles > 0 && S.isLoop(L); }).length >= 3; });
  oneAch('spec', 'stops80', '🐌', 'Stops everywhere', 'One line with 80 stops', function (state, m) { return m.maxStops >= 80; });
  oneAch('spec', 'black150', '💚', 'Everything pays', 'Every line makes money, with 150 lines or more', function (state, m) { return m.lines >= 150 && m.profitable === m.lines; });
  oneAch('spec', 'zoo25', '🦒', 'Zookeeper', 'Stops near 25 zoos', function (state, m) { return ((m.lmKinds || {}).zoo || 0) >= 25; });
  oneAch('spec', 'park10', '🎢', 'Thrill seeker', 'Stops near 10 theme parks', function (state, m) { return ((m.lmKinds || {}).themepark || 0) >= 10; });
  oneAch('spec', 'mus250', '🖼', 'Night at the museum', 'Stops near 250 museums', function (state, m) { return ((m.lmKinds || {}).museum || 0) >= 250; });
  oneAch('spec', 'stad50', '🥅', 'Season ticket', 'Stops near 50 stadiums', function (state, m) { return m.stadiums >= 50; });
  oneAch('spec', 'happy', '😍', 'Everybody loves you', '5 cities with a council mood of 100', function (state) { var md = (state.req && state.req.mood) || {}; return Object.keys(md).filter(function (k) { return md[k] >= 100; }).length >= 5; });
  function AIR_READY() { return !!PROJECT; }

  var DESC = { mil: 'Serve {n} cities with over a million people', oly: 'Serve {n} cities that hosted the Summer Olympics', bord: '{n} pairs of countries joined by one ground line', metc: 'Metro lines in {n} cities', clin: '{n} ground lines in one city', fly: 'Fly to {n} islands', veh: '{n} vehicles running', req: 'Complete {n} city requests', jour: 'Finish {n} journeys', pax: '{n} passengers carried in total', riders: '{n} riders in one day', profit: '€{n} profit in one day', bal: '€{n} in the bank', lines: '{n} lines running', stops: '{n} stops on working lines', ctry: 'Lines in {n} countries', cont: 'Lines on {n} continents', reach: '{n} people live near a stop', days: 'Reach day {n}', goals: 'Finish {n} goals', gkm: '{n} km of routes on the ground', planes: '{n} plane lines', real: '{n} stops with real names', lms: 'Stops near {n} landmarks' };
  function big(v) { return v >= 1e12 ? (v / 1e12) + ' trillion' : v >= 1e9 ? (v / 1e9) + ' billion' : v >= 1e6 ? (v / 1e6) + ' million' : v >= 1e5 && v % 1000 === 0 ? (v / 1000) + 'k' : num(v); }
  function achDone(state, a, m) { return a.test ? !!a.test(state, m) : a.get(state, m) >= a.target; }
  function checkAch(state, m) { var a = achSteps(state, m), out = []; while (!a.next(out)) { /* all in one go */ } return out; }
  function achSteps(state, m) {   // v166: next(out) looks at one more badge; true when all are done
    m = m || metrics(state);
    var first = !state.ach, n = 0, i = 0;
    if (!state.ach) state.ach = {};
    return { next: function (out) {
      while (i < ACH.length && state.ach[ACH[i].id]) i++;
      if (i < ACH.length) {
        var a = ACH[i++];
        if (achDone(state, a, m)) { state.ach[a.id] = state.day; n++; if (!first) out.push({ type: 'ach', ach: a }); }
        return false;
      }
      if (first && n) out.push({ type: 'achBulk', count: n });
      return true;
    } };
  }
  /* v168: the numbers for the Goals panel, kept until something they depend on changes (lines, vehicles, stops, the day's numbers), so opening it
     or the start of a day does not work everything out again. The daily check itself always uses fresh numbers. */
  var VIEW = { sig: '', stats: null, m: null }, placesN = 0;
  function viewSig(state) {
    var a = [state.seed, state.day, placesN, state.blocks.length, (state.landmarks || []).length, state.wsz];
    state.lines.forEach(function (L) { a.push(L.id, L.mode, L.vehicles, L.tier, L.branchOf, L.stations.join(',')); });
    state.stations.forEach(function (s) { a.push(s.id, s.x, s.y, s.cc, s.town, s.name, s.custom, s.real, s.icao); });
    return a.join('|');
  }
  function keepView(state, m) { VIEW = { sig: viewSig(state), stats: state.stats, m: m }; return m; }
  function viewMetrics(state) { return VIEW.m && VIEW.stats === state.stats && VIEW.sig === viewSig(state) ? VIEW.m : keepView(state, metrics(state)); }
  function achCount(state) { var n = 0; ACH.forEach(function (a) { if (state.ach && state.ach[a.id]) n++; }); return { done: n, all: ACH.length }; }
  function achList(state) {
    var m = viewMetrics(state);
    return ACH.map(function (a) {
      var v = a.get ? a.get(state, m) : null;
      return { id: a.id, group: a.group, icon: a.icon, title: a.title, desc: a.get ? DESC[a.group].replace('{n}', big(a.target)) : a.desc, day: state.ach && state.ach[a.id], frac: a.get ? Math.max(0, Math.min(1, v / a.target)) : null, now: v, target: a.target, unit: a.unit };
    });
  }

  /* ---------- v93: city requests ----------
     A town you serve asks for a connection: a neighbourhood next to it with no stop ('area', 1.5 to 8 km out) or a satellite town or village
     ('town', 6 to 35 km out). Done when a stop on a working line is within reach of the marker AND that stop is joined to the town's network
     (same lines, shared stops or walking interchanges). Each town has a mood (0-100, starts at 50): done +15, missed -10, declined -5. */
  function ensureReq(state) {
    if (!state.req) state.req = { active: [], next: state.day + 3, mood: {}, done: 0, missed: 0, nid: 1 };
    var R = state.req;
    (R.active || []).forEach(function (r) {   // v137: open requests get the bigger circles too
      if ((r.type === 'town' || r.type === 'border') && r.r === 1000) r.r = TOWN_M;
      else if (r.type === 'area' && r.r === 500) r.r = AREA_M;
    });
    // v97: the first request ever (Radzyń Podlaski to Międzyrzec Podlaski) was connected before the history list existed: put it in once
    if (!R.bf) {
      R.bf = 1;
      if (R.done && R.mood && R.mood['PL|Międzyrzec Podlaski'] !== undefined && !(R.hist || []).some(function (h) { return h.city === 'PL|Międzyrzec Podlaski' && h.result === 'done'; })) {
        R.hist = R.hist || [];
        R.hist.push({ id: 0, type: 'town', city: 'PL|Międzyrzec Podlaski', town: 'Międzyrzec Podlaski', cc: 'PL', place: 'Radzyń Podlaski', start: null, day: 1266, result: 'done', reward: 4400000, pop: 10571, km: 23.9 });
      }
    }
    if (R.bf < 2) { R.bf = 2; (R.hist || []).forEach(function (h) { if (h.id === 0 && h.city === 'PL|Międzyrzec Podlaski' && h.day === null) h.day = 1266; }); }   // v98: connected on day 1266
    return R;
  }
  function cityKey(s) { return s && s.town ? (s.cc || '') + '|' + s.town : null; }
  /* v159: a city got its English name ("Nowy Jork" is "New York"): requests, their history, the mood and the journey follow. If both names
     had a mood, what each gained or lost is added up, as if it had been one city all along. */
  function renameCity(state, from, to, town) {
    var R = ensureReq(state), M = R.mood, tail = from.slice(from.indexOf('|') + 1);
    if (from === to) return;
    if (M[from] !== undefined) { M[to] = Math.max(0, Math.min(100, moodOf(state, to) + M[from] - 50)); delete M[from]; }
    R.active.concat(R.hist || []).forEach(function (r) {
      if (r.city === from) { r.city = to; r.town = town; }
      if (r.cityB === from) { r.cityB = to; if (r.place === tail) r.place = town; }
    });
    if (R.jour && R.jour.city === from) R.jour.city = to;
  }
  function logReq(state, r, result) {   // v94: past requests, newest first, up to 60
    var R = ensureReq(state); R.hist = R.hist || [];
    R.hist.unshift({ id: r.id, type: r.type, city: r.city, town: r.town, cc: r.cc, place: r.place || '', start: r.start, day: state.day, result: result, reward: result === 'done' ? r.reward : 0, pop: r.pop, km: r.km, dbName: r.dbName, ground: r.ground, limit: r.limit });
    if (R.hist.length > 60) R.hist.length = 60;
  }
  function moodOf(state, key) { var R = ensureReq(state); return R.mood[key] === undefined ? 50 : R.mood[key]; }
  function setMood(state, key, d) { var R = ensureReq(state); R.mood[key] = Math.max(0, Math.min(100, moodOf(state, key) + d)); }
  function netGroups(state, groundOnly) {   // which stops are joined together by lines, shared stops and walking interchanges (v104: groundOnly leaves flights out)
    var par = {};
    function f(a) { while (par[a] !== undefined && par[a] !== a) { par[a] = par[par[a]] === undefined ? par[a] : par[par[a]]; a = par[a]; } return a; }
    function u(a, b) { if (par[a] === undefined) par[a] = a; if (par[b] === undefined) par[b] = b; var x = f(a), y = f(b); if (x !== y) par[x] = y; }
    working(state).forEach(function (L) { if (groundOnly && S.MODES[L.mode].straight) return; for (var i = 1; i < L.stations.length; i++) u(L.stations[0], L.stations[i]); });
    ((state.stats && state.stats.walk) || []).forEach(function (w) { u(w.a, w.b); });
    return function (id) { return par[id] === undefined ? null : f(id); };
  }
  /* v99: real places from GeoNames (towns of 15,000+ people, CC BY 4.0), loaded by the game from data/cities.json and placed on the
     game map: { n: name, cc, x, y, p: population, d: 1 for a district of a bigger city }. Without them requests fall back to homes and jobs. */
  var PLACES = null;
  var PLACE_BY_NAME = {};
  function normName(x) { return String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, ''); }
  function setPlaces(list, project) {
    placesN++;
    PLACES = list && list.length ? list : null; PLACE_BY_NAME = {};
    (PLACES || []).forEach(function (P) { var k = normName(P.n); (PLACE_BY_NAME[k] = PLACE_BY_NAME[k] || []).push(P); });
    markSatellites();
    if (project) PROJECT = project;
    setCapitals(project);
    AIR_PTS = null;
  }
  /* v106: national capitals, matched by name in the GeoNames places; the ones under 15,000 people or spelled differently there are placed from these coordinates */
  var CAPITALS = { AL: 'Tirana', AD: 'Andorra la Vella', AT: 'Vienna', BY: 'Minsk', BE: 'Brussels', BA: 'Sarajevo', BG: 'Sofia', HR: 'Zagreb', CY: 'Nicosia', CZ: 'Prague', DK: 'Copenhagen', EE: 'Tallinn', FI: 'Helsinki', FR: 'Paris', DE: 'Berlin', GR: 'Athens', HU: 'Budapest', IS: 'Reykjavík', IE: 'Dublin', IT: 'Rome', XK: 'Pristina', LV: 'Riga', LT: 'Vilnius', LU: 'Luxembourg', MT: 'Valletta', MD: 'Chisinau', MC: 'Monaco', ME: 'Podgorica', NL: 'Amsterdam', MK: 'Skopje', NO: 'Oslo', PL: 'Warsaw', PT: 'Lisbon', RO: 'Bucharest', RU: 'Moscow', SM: 'San Marino', RS: 'Belgrade', SK: 'Bratislava', SI: 'Ljubljana', ES: 'Madrid', SE: 'Stockholm', CH: 'Bern', UA: 'Kyiv', GB: 'London', TR: 'Ankara', GE: 'Tbilisi', AM: 'Yerevan', AZ: 'Baku', MA: 'Rabat', DZ: 'Algiers', TN: 'Tunis', LY: 'Tripoli', EG: 'Cairo', IL: 'Jerusalem', JO: 'Amman', LB: 'Beirut', SY: 'Damascus', US: 'Washington', CA: 'Ottawa', MX: 'Mexico City', AU: 'Canberra', NZ: 'Wellington', JP: 'Tokyo', CN: 'Beijing', KR: 'Seoul', IN: 'New Delhi', BR: 'Brasília', AR: 'Buenos Aires', CL: 'Santiago', PE: 'Lima', CO: 'Bogotá', ZA: 'Pretoria', KE: 'Nairobi', NG: 'Abuja', TH: 'Bangkok', VN: 'Hanoi', ID: 'Jakarta', PH: 'Manila', MY: 'Kuala Lumpur', SG: 'Singapore', SA: 'Riyadh', AE: 'Abu Dhabi', QA: 'Doha', IR: 'Tehran', PK: 'Islamabad', KZ: 'Astana',
    // v196: every other country (the 193 UN members, the Vatican, Palestine, Taiwan and Kosovo: 197 in all); Equatorial Guinea moved its capital in January 2026
    VA: 'Vatican City', PS: 'Ramallah', IQ: 'Baghdad', KW: 'Kuwait City', BH: 'Manama', OM: 'Muscat', YE: 'Sanaa', AF: 'Kabul', TM: 'Ashgabat', UZ: 'Tashkent', TJ: 'Dushanbe', KG: 'Bishkek', MN: 'Ulaanbaatar', KP: 'Pyongyang', TW: 'Taipei', NP: 'Kathmandu', BT: 'Thimphu', BD: 'Dhaka', LK: 'Sri Jayawardenepura Kotte', MV: 'Malé', MM: 'Naypyidaw', LA: 'Vientiane', KH: 'Phnom Penh', BN: 'Bandar Seri Begawan', TL: 'Dili', PG: 'Port Moresby', FJ: 'Suva', SB: 'Honiara', VU: 'Port Vila', WS: 'Apia', TO: 'Nuku\'alofa', TV: 'Funafuti', KI: 'South Tarawa', MH: 'Majuro', FM: 'Palikir', PW: 'Ngerulmud', NR: 'Yaren', GT: 'Guatemala City', BZ: 'Belmopan', SV: 'San Salvador', HN: 'Tegucigalpa', NI: 'Managua', CR: 'San José', PA: 'Panama City', CU: 'Havana', JM: 'Kingston', HT: 'Port-au-Prince', DO: 'Santo Domingo', BS: 'Nassau', BB: 'Bridgetown', TT: 'Port of Spain', AG: 'Saint John\'s', KN: 'Basseterre', DM: 'Roseau', LC: 'Castries', VC: 'Kingstown', GD: 'Saint George\'s', VE: 'Caracas', GY: 'Georgetown', SR: 'Paramaribo', EC: 'Quito', BO: 'Sucre', PY: 'Asunción', UY: 'Montevideo', LI: 'Vaduz', SD: 'Khartoum', SS: 'Juba', ER: 'Asmara', ET: 'Addis Ababa', DJ: 'Djibouti', SO: 'Mogadishu', UG: 'Kampala', RW: 'Kigali', BI: 'Gitega', TZ: 'Dodoma', MZ: 'Maputo', MW: 'Lilongwe', ZM: 'Lusaka', ZW: 'Harare', BW: 'Gaborone', NA: 'Windhoek', LS: 'Maseru', SZ: 'Mbabane', MG: 'Antananarivo', MU: 'Port Louis', SC: 'Victoria', KM: 'Moroni', AO: 'Luanda', CD: 'Kinshasa', CG: 'Brazzaville', GA: 'Libreville', GQ: 'Ciudad de la Paz', CM: 'Yaoundé', CF: 'Bangui', TD: 'N\'Djamena', NE: 'Niamey', BF: 'Ouagadougou', ML: 'Bamako', MR: 'Nouakchott', SN: 'Dakar', GM: 'Banjul', GW: 'Bissau', GN: 'Conakry', SL: 'Freetown', LR: 'Monrovia', CI: 'Yamoussoukro', GH: 'Accra', TG: 'Lomé', BJ: 'Porto-Novo', CV: 'Praia', ST: 'São Tomé' };
  var CAPITAL_EXTRA = { MT: [35.899, 14.514], SM: [43.936, 12.447], KZ: [51.169, 71.449],
    VA: [41.902, 12.453], MN: [47.887, 106.906], LK: [6.894, 79.902], MM: [19.763, 96.079], TV: [-8.521, 179.196], KI: [1.33, 172.979], FM: [6.917, 158.158], PW: [7.501, 134.624], NR: [-0.547, 166.921], BZ: [17.251, -88.759], PA: [8.983, -79.517], KN: [17.302, -62.717], GD: [12.056, -61.749], LI: [47.141, 9.521], GQ: [1.59, 10.82] };
  var CAP_PTS = [], CAPITAL_M = 10000;
  function setCapitals(project) {
    CAP_PTS = [];
    if (!PLACES) return;
    Object.keys(CAPITALS).forEach(function (cc) {
      var best = null;
      (PLACE_BY_NAME[normName(CAPITALS[cc])] || []).forEach(function (P) { if (P.cc === cc && !P.d && (!best || P.p > best.p)) best = P; });
      if (best) CAP_PTS.push({ n: CAPITALS[cc], cc: cc, x: best.x, y: best.y });
      else if (CAPITAL_EXTRA[cc] && project) { var q = project(CAPITAL_EXTRA[cc][0], CAPITAL_EXTRA[cc][1]); CAP_PTS.push({ n: CAPITALS[cc], cc: cc, x: q.x, y: q.y }); }
    });
  }
  function groundStops(state, anyWay) {   // stops on working ground lines with vehicles (v108 anyWay: flights too, airports marked .air)
    var sMap = S.stationMap(state), out = [], seen = {};
    working(state).forEach(function (L) {
      var air = S.MODES[L.mode].straight;
      if (L.vehicles <= 0 || (air && !anyWay)) return;
      L.stations.forEach(function (id) { var s0 = sMap.get(id); if (!s0) return; if (!seen[id]) { seen[id] = { s: s0, air: false }; out.push(seen[id]); } if (air) seen[id].air = true; });
    });
    return out.map(function (o) { return anyWay ? o : o.s; });
  }
  var CAPITAL_AIR_M = 25000;   // v108: by air, an airport within 25 km counts (as in big contracts)
  function capitalsJoined(state, anyWay) {
    var ground = netGroups(state, !anyWay), stops = groundStops(state, anyWay), per = {}, served = 0;
    CAP_PTS.forEach(function (c) {
      var gs = {};
      stops.forEach(function (o) {
        var s0 = anyWay ? o.s : o, lim = anyWay && o.air ? CAPITAL_AIR_M : CAPITAL_M;
        if (Math.abs(s0.x - c.x) < 6000 && Math.abs(s0.y - c.y) < 6000 && distM(state, s0, c) <= lim) { var g = ground(s0.id); if (g !== null) gs[g] = 1; }
      });
      var ks = Object.keys(gs); if (ks.length) served++;
      ks.forEach(function (g) { (per[g] = per[g] || []).push(c.n); });
    });
    var best = [];
    Object.keys(per).forEach(function (g) { if (per[g].length > best.length) best = per[g]; });
    return { best: best.length, bestNames: best, served: served };
  }
  /* v106: corridors */
  var CORRIDOR_M = 3000;
  /* ---------- v109: flight goals ----------
     Airports are stops on working plane lines. A listed airport counts when a stop's ICAO or IATA code matches, or it is within 15 km. */
  var PROJECT = null, AIR_PTS = null, AIR_MATCH_M = 15000, AIR_LINK_M = 1500, ROUND_GAP = 60;
  // the 20 busiest airports by passengers in 2025 (ACI World figures as reported by CNN, WorldAtlas and others, April 2026)
  var BUSY_AIRPORTS = [['KATL', 'ATL', 'Atlanta', 33.6407, -84.4277], ['OMDB', 'DXB', 'Dubai', 25.2532, 55.3657], ['RJTT', 'HND', 'Tokyo Haneda', 35.5494, 139.7798], ['KDFW', 'DFW', 'Dallas/Fort Worth', 32.8998, -97.0403],
    ['ZSPD', 'PVG', 'Shanghai Pudong', 31.1443, 121.8083], ['KORD', 'ORD', 'Chicago O\'Hare', 41.9742, -87.9073], ['EGLL', 'LHR', 'London Heathrow', 51.47, -0.4543], ['LTFM', 'IST', 'Istanbul', 41.2753, 28.7519],
    ['ZGGG', 'CAN', 'Guangzhou', 23.3924, 113.2988], ['KDEN', 'DEN', 'Denver', 39.8561, -104.6737], ['VIDP', 'DEL', 'Delhi', 28.5562, 77.1], ['RKSI', 'ICN', 'Seoul Incheon', 37.4602, 126.4407],
    ['KLAX', 'LAX', 'Los Angeles', 33.9416, -118.4085], ['LFPG', 'CDG', 'Paris CDG', 49.0097, 2.5479], ['ZBAA', 'PEK', 'Beijing Capital', 40.0799, 116.6031], ['WSSS', 'SIN', 'Singapore', 1.3644, 103.9915],
    ['EHAM', 'AMS', 'Amsterdam', 52.3105, 4.7683], ['LEMD', 'MAD', 'Madrid', 40.4983, -3.5676], ['ZGSZ', 'SZX', 'Shenzhen', 22.6393, 113.8107], ['WMKK', 'KUL', 'Kuala Lumpur', 2.7456, 101.7099]];
  // islands with airports: [island, ICAO, IATA, lat, lng]; an island with several airports is listed once per airport
  var ISLANDS = [['Mallorca', 'LEPA', 'PMI', 39.5517, 2.7388], ['Ibiza', 'LEIB', 'IBZ', 38.8729, 1.3731], ['Menorca', 'LEMH', 'MAH', 39.8626, 4.2186], ['Tenerife', 'GCTS', 'TFS', 28.0445, -16.5725], ['Tenerife', 'GCXO', 'TFN', 28.4827, -16.3415],
    ['Gran Canaria', 'GCLP', 'LPA', 27.9319, -15.3866], ['Lanzarote', 'GCRR', 'ACE', 28.9455, -13.6052], ['Fuerteventura', 'GCFV', 'FUE', 28.4527, -13.8638], ['Madeira', 'LPMA', 'FNC', 32.6979, -16.7745], ['São Miguel (Azores)', 'LPPD', 'PDL', 37.7412, -25.6979],
    ['Terceira (Azores)', 'LPLA', 'TER', 38.7618, -27.0908], ['Malta', 'LMML', 'MLA', 35.8575, 14.4775], ['Corsica', 'LFKJ', 'AJA', 41.9236, 8.8029], ['Corsica', 'LFKB', 'BIA', 42.5527, 9.4837], ['Sardinia', 'LIEE', 'CAG', 39.2515, 9.0543],
    ['Sardinia', 'LIEO', 'OLB', 40.8987, 9.5176], ['Sicily', 'LICJ', 'PMO', 38.176, 13.091], ['Sicily', 'LICC', 'CTA', 37.4668, 15.0664], ['Crete', 'LGIR', 'HER', 35.3397, 25.1803], ['Crete', 'LGSA', 'CHQ', 35.5317, 24.1497],
    ['Rhodes', 'LGRP', 'RHO', 36.4054, 28.0862], ['Corfu', 'LGKR', 'CFU', 39.6019, 19.9117], ['Santorini', 'LGSR', 'JTR', 36.3992, 25.4793], ['Mykonos', 'LGMK', 'JMK', 37.4351, 25.3481], ['Cyprus', 'LCLK', 'LCA', 34.8751, 33.6249],
    ['Cyprus', 'LCPH', 'PFO', 34.718, 32.4857], ['Iceland', 'BIKF', 'KEF', 63.985, -22.6056], ['Isle of Man', 'EGNS', 'IOM', 54.0833, -4.6239], ['Jersey', 'EGJJ', 'JER', 49.2079, -2.1955], ['Guernsey', 'EGJB', 'GCI', 49.435, -2.602],
    ['Faroe Islands', 'EKVG', 'FAE', 62.0636, -7.2772], ['Shetland', 'EGPB', 'LSI', 59.8789, -1.2956], ['Orkney', 'EGPA', 'KOI', 58.9578, -2.905], ['Gotland', 'ESSV', 'VBY', 57.6628, 18.3462], ['Bornholm', 'EKRN', 'RNN', 55.0633, 14.7596],
    ['Oahu (Hawaii)', 'PHNL', 'HNL', 21.3187, -157.9225], ['Bali', 'WADD', 'DPS', -8.7482, 115.1675], ['Mauritius', 'FIMP', 'MRU', -20.4302, 57.6836],
    // v110: more islands
    ['Lampedusa', 'LICD', 'LMP', 35.4979, 12.6181], ['Pantelleria', 'LICG', 'PNL', 36.8165, 11.9689], ['Elba', 'LIRJ', 'EBA', 42.7603, 10.2394], ['Kos', 'LGKO', 'KGS', 36.7933, 27.0917], ['Lesbos', 'LGMT', 'MJT', 39.0567, 26.5983],
    ['Chios', 'LGHI', 'JKH', 38.3432, 26.1406], ['Samos', 'LGSM', 'SMI', 37.69, 26.9117], ['Zakynthos', 'LGZA', 'ZTH', 37.7509, 20.8843], ['Kefalonia', 'LGKF', 'EFL', 38.12, 20.5005], ['Skiathos', 'LGSK', 'JSI', 39.1771, 23.5037],
    ['Paros', 'LGPA', 'PAS', 37.0103, 25.1281], ['Naxos', 'LGNX', 'JNX', 37.0811, 25.3681], ['Karpathos', 'LGKP', 'AOK', 35.4214, 27.146], ['La Palma', 'GCLA', 'SPC', 28.6265, -17.7556], ['El Hierro', 'GCHI', 'VDE', 27.8148, -17.8871],
    ['La Gomera', 'GCGM', 'GMZ', 28.0296, -17.2146], ['Porto Santo', 'LPPS', 'PXO', 33.0734, -16.35], ['Faial (Azores)', 'LPHR', 'HOR', 38.52, -28.7159], ['Pico (Azores)', 'LPPI', 'PIX', 38.5543, -28.4413], ['Santa Maria (Azores)', 'LPAZ', 'SMA', 36.9714, -25.1706],
    ['Flores (Azores)', 'LPFL', 'FLW', 39.4553, -31.1314], ['Djerba', 'DTTJ', 'DJE', 33.875, 10.7755], ['Brač', 'LDSB', 'BWK', 43.2857, 16.6797], ['Krk', 'LDRI', 'RJK', 45.2169, 14.5703], ['Saaremaa', 'EEKE', 'URE', 58.2299, 22.5095],
    ['Hiiumaa', 'EEKA', 'KDL', 58.9908, 22.8307], ['Åland', 'EFMA', 'MHQ', 60.1222, 19.8982], ['Sylt', 'EDXW', 'GWT', 54.9132, 8.3405], ['Lofoten', 'ENSH', 'SVJ', 68.2433, 14.6692], ['Svalbard', 'ENSB', 'LYR', 78.2461, 15.4656],
    ['Tromsøya', 'ENTC', 'TOS', 69.6833, 18.9189], ['Lewis (Stornoway)', 'EGPO', 'SYY', 58.2156, -6.3311], ['Islay', 'EGPI', 'ILY', 55.6819, -6.2567], ['Barra', 'EGPR', 'BRR', 57.0228, -7.4431], ['Isles of Scilly', 'EGHE', 'ISC', 49.9133, -6.2917],
    ['Alderney', 'EGJA', 'ACI', 49.7061, -2.2147], ['Aran Islands', 'EIIM', 'IOR', 53.1067, -9.6536], ['Greenland', 'BGGH', 'GOH', 64.1909, -51.6781], ['Sal (Cape Verde)', 'GVAC', 'SID', 16.7414, -22.9494], ['Santiago (Cape Verde)', 'GVNP', 'RAI', 14.9245, -23.4935],
    ['São Tomé', 'FPST', 'TMS', 0.3782, 6.7122], ['Zanzibar', 'HTZA', 'ZNZ', -6.222, 39.2249], ['Madagascar', 'FMMI', 'TNR', -18.7969, 47.4788], ['Réunion', 'FMEE', 'RUN', -20.8871, 55.5103], ['Mahé (Seychelles)', 'FSIA', 'SEZ', -4.6743, 55.5218],
    ['Malé (Maldives)', 'VRMM', 'MLE', 4.1918, 73.5291], ['Sri Lanka', 'VCBI', 'CMB', 7.1808, 79.8841], ['Bermuda', 'TXKF', 'BDA', 32.364, -64.6787], ['Puerto Rico', 'TJSJ', 'SJU', 18.4394, -66.0018], ['Jamaica', 'MKJP', 'KIN', 17.9357, -76.7875],
    ['Jamaica', 'MKJS', 'MBJ', 18.5037, -77.9134], ['Cuba', 'MUHA', 'HAV', 22.9892, -82.4091], ['Barbados', 'TBPB', 'BGI', 13.0746, -59.4925], ['Aruba', 'TNCA', 'AUA', 12.5014, -70.0152], ['Curaçao', 'TNCC', 'CUR', 12.1889, -68.9598],
    ['New Providence (Bahamas)', 'MYNN', 'NAS', 25.039, -77.4662], ['Hispaniola', 'MDSD', 'SDQ', 18.4297, -69.6689], ['Hispaniola', 'MDPC', 'PUJ', 18.5674, -68.3634], ['Trinidad', 'TTPP', 'POS', 10.5954, -61.3372], ['Martinique', 'TFFF', 'FDF', 14.591, -61.0032],
    ['Guadeloupe', 'TFFR', 'PTP', 16.2653, -61.5318], ['Maui (Hawaii)', 'PHOG', 'OGG', 20.8986, -156.4305], ['Hawaii Island', 'PHKO', 'KOA', 19.7388, -156.0456], ['Kauai (Hawaii)', 'PHLI', 'LIH', 21.976, -159.339], ['Vancouver Island', 'CYYJ', 'YYJ', 48.6469, -123.4258],
    ['Newfoundland', 'CYYT', 'YYT', 47.6186, -52.7519], ['Prince Edward Island', 'CYYG', 'YYG', 46.29, -63.1211], ['Martha\'s Vineyard', 'KMVY', 'MVY', 41.3931, -70.6143], ['Nantucket', 'KACK', 'ACK', 41.2531, -70.0602], ['Key West', 'KEYW', 'EYW', 24.5561, -81.7596],
    ['Galápagos', 'SEGS', 'GPS', -0.4538, -90.2659], ['Easter Island', 'SCIP', 'IPC', -27.1648, -109.4219], ['Tierra del Fuego', 'SAWH', 'USH', -54.8433, -68.2958], ['Hokkaido', 'RJCC', 'CTS', 42.7752, 141.6923], ['Okinawa', 'ROAH', 'OKA', 26.1958, 127.6459],
    ['Jeju', 'RKPC', 'CJU', 33.5113, 126.493], ['Taiwan', 'RCTP', 'TPE', 25.0777, 121.2328], ['Hainan', 'ZJSY', 'SYX', 18.3029, 109.4122], ['Phuket', 'VTSP', 'HKT', 8.1132, 98.3169], ['Koh Samui', 'VTSM', 'USM', 9.5478, 100.0623],
    ['Penang', 'WMKP', 'PEN', 5.2971, 100.2768], ['Langkawi', 'WMKL', 'LGK', 6.3297, 99.7287], ['Luzon', 'RPLL', 'MNL', 14.5086, 121.0194], ['Cebu', 'RPVM', 'CEB', 10.3075, 123.9794], ['Lombok', 'WADL', 'LOP', -8.7573, 116.2767],
    ['Java', 'WIII', 'CGK', -6.1256, 106.6559], ['Borneo', 'WBKK', 'BKI', 5.9372, 116.0511], ['Sumatra', 'WIMM', 'KNO', 3.6422, 98.8853], ['Tasmania', 'YMHB', 'HBA', -42.8361, 147.5103], ['North Island (NZ)', 'NZAA', 'AKL', -37.0082, 174.785],
    ['South Island (NZ)', 'NZCH', 'CHC', -43.4894, 172.5322], ['Fiji', 'NFFN', 'NAN', -17.7554, 177.4431], ['Tahiti', 'NTAA', 'PPT', -17.5537, -149.6066], ['Bora Bora', 'NTTB', 'BOB', -16.4444, -151.7513], ['New Caledonia', 'NWWW', 'NOU', -22.0146, 166.213],
    ['Guam', 'PGUM', 'GUM', 13.4834, 144.7959], ['Upolu (Samoa)', 'NSFA', 'APW', -13.83, -172.0083], ['Bahrain', 'OBBI', 'BAH', 26.2708, 50.6336], ['Lantau (Hong Kong)', 'VHHH', 'HKG', 22.308, 113.9185]];
  function airPts() {
    if (AIR_PTS || !PROJECT) return AIR_PTS || { busy: [], islands: [] };
    function pt(a, i) { var q = PROJECT(a[i], a[i + 1]); return { x: q.x, y: q.y }; }
    AIR_PTS = { busy: BUSY_AIRPORTS.map(function (a) { return pt(a, 3); }), islands: ISLANDS.map(function (a) { return pt(a, 3); }) };
    return AIR_PTS;
  }
  function airInfo(state) {   // airports and the numbers the flight goals use
    var sMap = S.stationMap(state), ap = {}, ground = [], ccs = {};
    working(state).forEach(function (L) {
      if (L.vehicles <= 0) return;
      if (S.MODES[L.mode].straight) L.stations.forEach(function (id) { var s0 = sMap.get(id); if (!s0) return; var a = ap[id] = ap[id] || { s: s0, lines: [] }; a.lines.push(L); });
      else ground.push(L);
    });
    var airports = Object.keys(ap).map(function (k) { return ap[k]; });
    airports.forEach(function (a) { if (a.s.cc) ccs[a.s.cc] = 1; });
    var hubs5 = airports.filter(function (a) { return a.lines.length >= 5; }).length;
    var wh = { n: 0, name: '' };
    airports.forEach(function (a) {
      var cs = {};
      a.lines.forEach(function (L) { L.stations.forEach(function (id) { var o = sMap.get(id); if (o && o.cc && CONTINENT[o.cc]) cs[CONTINENT[o.cc]] = 1; }); });
      var n = Object.keys(cs).length; if (n > wh.n) wh = { n: n, name: a.s.name };
    });
    var linked = 0;
    airports.forEach(function (a) {
      var ls = 0, lim = AIR_LINK_M / S.mScale(state, a.s.y) * 1.02;   // v166: far stops are left out before the exact distance
      ground.forEach(function (L) { if (L.stations.some(function (id) { var o = sMap.get(id); return o && Math.abs(o.x - a.s.x) < lim && Math.abs(o.y - a.s.y) < lim && distM(state, o, a.s) <= AIR_LINK_M; })) ls++; });
      if (ls >= 2) linked++;
    });
    var par = {};   // domestic flights: airports of one country joined by flights inside it
    function f(x) { while (par[x] !== x) x = par[x] = par[par[x]]; return x; }
    airports.forEach(function (a) { par[a.s.id] = a.s.id; });
    working(state).forEach(function (L) {
      if (L.vehicles <= 0 || !S.MODES[L.mode].straight) return;
      var cc = null, same = L.stations.every(function (id) { var o = sMap.get(id); if (!o || !o.cc) return false; cc = cc || o.cc; return o.cc === cc; });
      if (same) for (var i = 1; i < L.stations.length; i++) if (par[L.stations[i]] !== undefined && par[L.stations[0]] !== undefined) par[f(L.stations[i])] = f(L.stations[0]);
    });
    var comp = {}, dom = { n: 0, cc: '' };
    airports.forEach(function (a) { var r = f(a.s.id); (comp[r] = comp[r] || []).push(a); });
    Object.keys(comp).forEach(function (r) { var c = comp[r]; if (c.length > dom.n && c.length >= 2) dom = { n: c.length, cc: c[0].s.country || c[0].s.cc }; });
    return { airports: airports, ccs: Object.keys(ccs), hubs5: hubs5, worldHub: wh, linked: linked, domestic: dom };
  }
  function matchList(state, list, pts) {   // -> indexes of the list served by an airport of yours
    var air = airInfo(state).airports, out = [];
    list.forEach(function (a, i) {
      var hit = air.some(function (q) {
        var s0 = q.s;
        var ci = list === ISLANDS ? 1 : 0;   // ICAO at ci, IATA at ci + 1
        if ((s0.icao && s0.icao === a[ci]) || (s0.iata && s0.iata === a[ci + 1])) return true;
        var p = pts[i]; return p && Math.abs(s0.x - p.x) < 4000 && Math.abs(s0.y - p.y) < 4000 && distM(state, s0, p) <= AIR_MATCH_M;
      });
      if (hit) out.push(i);
    });
    return out;
  }
  function busyServed(state) {
    var idx = matchList(state, BUSY_AIRPORTS, airPts().busy), served = idx.map(function (i) { return BUSY_AIRPORTS[i][2]; });
    return { served: served, missing: BUSY_AIRPORTS.filter(function (a, i) { return idx.indexOf(i) < 0; }).map(function (a) { return a[2]; }) };
  }
  function islandsServed(state) {
    var idx = matchList(state, ISLANDS, airPts().islands), served = {}, pts = airPts().islands, air = airInfo(state).airports;
    idx.forEach(function (i) { served[ISLANDS[i][0]] = 1; });
    var miss = {};
    ISLANDS.forEach(function (a, i) {
      if (served[a[0]] || !pts[i]) return;
      var d = Infinity; air.forEach(function (q) { d = Math.min(d, distM(state, q.s, pts[i])); });
      if (miss[a[0]] === undefined || d < miss[a[0]]) miss[a[0]] = d;
    });
    return { served: Object.keys(served), missing: Object.keys(miss).sort(function (a, b) { return miss[a] - miss[b]; }) };
  }
  function lngOf(state, s0) { var cx = (state.center.lng + 180) / 360 * state.wsz; return ((s0.x + cx) / state.wsz) * 360 - 180; }
  function roundGap(state) {   // the smallest "biggest longitude gap" over your networks (any way) that have airports
    var g = netGroups(state), by = {}, air = airInfo(state).airports, best = { gap: 360, between: '' };
    if (!state.center || !state.wsz) return best;
    air.forEach(function (a) { var k = g(a.s.id); if (k !== null) (by[k] = by[k] || []).push({ lng: lngOf(state, a.s), name: a.s.name }); });
    Object.keys(by).forEach(function (k) {
      var l = by[k].sort(function (a, b) { return a.lng - b.lng; }); if (l.length < 2) return;
      var gap = 0, between = '';
      for (var i = 0; i < l.length; i++) {
        var a = l[i], b = l[(i + 1) % l.length], d = i === l.length - 1 ? b.lng + 360 - a.lng : b.lng - a.lng;
        if (d > gap) { gap = d; between = a.name + ' – ' + b.name; }
      }
      if (gap < best.gap) best = { gap: gap, between: between };
    });
    return best;
  }
  function makeCorridor(state) {
    if (!PLACES) return null;
    var T = servedTowns(state), RT = realTowns(state, T), keys = Object.keys(RT);
    if (!keys.length) return null;
    for (var tries = 0; tries < 12; tries++) {
      var A = RT[pickWeighted(state, keys, function (k) { return Math.sqrt(RT[k].P.p); })].P;
      var ms = S.mScale(state, A.y), pad = 450000 / ms, ends = [];
      PLACES.forEach(function (P) {
        if (P.d || P.sat || P.p < 50000 || P.cc !== A.cc || Math.abs(P.x - A.x) > pad || Math.abs(P.y - A.y) > pad || sameName(P.n, A.n)) return;   // one country: no corridors across the sea to another
        var d = distM(state, A, P); if (d >= 150000 && d <= 450000) ends.push({ P: P, d: d });
      });
      if (!ends.length) continue;
      var B = pickWeighted(state, ends, function (e) { return Math.sqrt(e.P.p); }).P;
      var vx = B.x - A.x, vy = B.y - A.y, L2 = vx * vx + vy * vy, mid = [];
      var x0 = Math.min(A.x, B.x) - 15000 / ms, x1 = Math.max(A.x, B.x) + 15000 / ms, y0 = Math.min(A.y, B.y) - 15000 / ms, y1 = Math.max(A.y, B.y) + 15000 / ms;
      PLACES.forEach(function (P) {
        if (P.d || P.p < 15000 || P.cc !== A.cc || P.x < x0 || P.x > x1 || P.y < y0 || P.y > y1 || P === A || P === B) return;
        var t = ((P.x - A.x) * vx + (P.y - A.y) * vy) / L2; if (t < 0.1 || t > 0.9) return;
        var off = distM(state, P, { x: A.x + t * vx, y: A.y + t * vy }); if (off > 12000) return;
        mid.push({ P: P, t: t });
      });
      mid.sort(function (a, b) { return b.P.p - a.P.p; });
      var pickd = [];
      mid.forEach(function (c) { if (pickd.length < 3 && pickd.every(function (q) { return distM(state, q.P, c.P) > 25000; }) && distM(state, c.P, A) > 25000 && distM(state, c.P, B) > 25000) pickd.push(c); });
      if (pickd.length < 3) continue;
      pickd.sort(function (a, b) { return a.t - b.t; });
      var towns = [A].concat(pickd.map(function (c) { return c.P; })).concat([B]).map(function (P) { return { n: P.n, cc: P.cc, x: P.x, y: P.y }; });
      if (corridorLegs(state, towns) >= 3) continue;   // nearly all there already
      return towns;
    }
    return null;
  }
  function legJoined(state, a, b, stops, ground) {
    var ga = {}, ok = false, ra = (a.r || CORRIDOR_M) / S.mScale(state, a.y) * 1.02, rb = (b.r || CORRIDOR_M) / S.mScale(state, b.y) * 1.02;
    function box(q, c, w) { return Math.abs(q.y - c.y) < w && Math.abs(S.wrapDx(q.x - c.x, state.wsz)) < w; }
    stops.forEach(function (s0) { if (box(s0, a, ra) && distM(state, s0, a) <= (a.r || CORRIDOR_M)) { var g = ground(s0.id); if (g !== null) ga[g] = 1; } });
    stops.forEach(function (s0) { if (!ok && box(s0, b, rb) && distM(state, s0, b) <= (b.r || CORRIDOR_M) && ga[ground(s0.id)]) ok = true; });
    return ok;
  }
  function corridorLegs(state, towns, ground, stops) {
    ground = ground || netGroups(state, true); stops = stops || groundStops(state); var n = 0;
    for (var i = 0; i < towns.length - 1; i++) if (legJoined(state, towns[i], towns[i + 1], stops, ground)) n++;
    return n;
  }
  function firstOpenLeg(state, towns) {
    var ground = netGroups(state, true), stops = groundStops(state);
    for (var i = 0; i < towns.length - 1; i++) if (!legJoined(state, towns[i], towns[i + 1], stops, ground)) return i;
    return towns.length - 2;
  }
  /* v104: a place within 25 km of a city at least 3 times its size is its suburb or satellite (Orsay, Saint-Germain-en-Laye, Stevenage):
     journeys skip those, so they run between real cities. Needs P.la (latitude), which the game passes; without it nothing is marked. */
  function markSatellites() {
    if (!PLACES || PLACES[0].la === undefined) return;
    var CELL = 4096, grid = {};
    PLACES.forEach(function (P) { if (P.d) return; var k = Math.floor(P.x / CELL) + ',' + Math.floor(P.y / CELL); (grid[k] = grid[k] || []).push(P); });
    PLACES.forEach(function (P) {
      if (P.d) return;
      var r = 25000 / (9.5546 * Math.cos(P.la * Math.PI / 180)), cx = Math.floor(P.x / CELL), cy = Math.floor(P.y / CELL), span = Math.ceil(r / CELL);
      for (var i = cx - span; i <= cx + span && !P.sat; i++) for (var j = cy - span; j <= cy + span && !P.sat; j++) {
        (grid[i + ',' + j] || []).forEach(function (Q) { if (Q === P || Q.p <= P.p) return;
          var dq = Math.hypot(Q.x - P.x, Q.y - P.y);
          if (Q.p >= P.p * 3 && dq < r) P.sat = 1;
          if (Q.cc === P.cc && dq < r * 0.4 && (!P.main || Q.p > P.main.p)) P.main = Q; });   // v189: grown together with a bigger city within 10 km in the same country (Zapopan and Guadalajara): a journey uses that one
      }
    });
  }
  function servedTowns(state) {
    var sMap = S.stationMap(state), on = {}, cities = {}, all = [];
    working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { on[id] = 1; }); });
    Object.keys(on).forEach(function (id) {
      var s0 = sMap.get(+id); if (!s0) return; all.push(s0);
      var k = cityKey(s0); if (!k) return;
      (cities[k] = cities[k] || { key: k, town: s0.town, cc: s0.cc || '', stops: [] }).stops.push(s0);
    });
    return { cities: cities, all: all, on: on };
  }
  function nearestDist(state, p, list) { var bd = Infinity; for (var i = 0; i < list.length; i++) { var q = list[i]; if (Math.abs(q.x - p.x) > 4000 || Math.abs(q.y - p.y) > 4000) continue; var d = distM(state, p, q); if (d < bd) bd = d; } return bd; }
  function pickWeighted(state, list, wf) { var tw = 0; list.forEach(function (x) { tw += wf(x); }); var t = rnd(state) * tw; for (var i = 0; i < list.length; i++) { t -= wf(list[i]); if (t <= 0) return list[i]; } return list[list.length - 1]; }
  function sameName(a, b) { return normName(a) === normName(b); }
  function placeRequest(state, C, type, all, cities) {   // a real town (or a named district for 'area') near the asking town
    if (!PLACES) return null;
    var lo = type === 'area' ? 1500 : 6000, hi = type === 'area' ? 8000 : 35000, freeM = type === 'area' ? AREA_M : TOWN_M, cand = [];
    var ms = S.mScale(state, C.stops[0].y), pad = hi / ms, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    C.stops.forEach(function (s0) { x0 = Math.min(x0, s0.x); x1 = Math.max(x1, s0.x); y0 = Math.min(y0, s0.y); y1 = Math.max(y1, s0.y); });
    PLACES.forEach(function (P) {
      if (P.x < x0 - pad || P.x > x1 + pad || P.y < y0 - pad || P.y > y1 + pad) return;
      if (type === 'area' ? !P.d : P.d) return;   // districts for neighbourhood requests, towns for town requests
      if (type === 'town' && P.p > 150000) return;   // a big city is not a satellite town (big contracts handle those)
      if (sameName(P.n, C.town)) return;
      var dC = Infinity; C.stops.forEach(function (s0) { dC = Math.min(dC, distM(state, P, s0)); });
      if (dC < lo || dC > hi) return;
      if (nearestDist(state, P, all) < freeM) return;
      if (!nearestIsOwn(state, P, C, all)) return;   // v105: the asking town's own stop must be the closest one (was: town requests only, and only towns bigger than it)
      cand.push({ P: P, d: dC });
    });
    if (!cand.length) return null;
    var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.P.p); });
    return { spot: { x: pick.P.x, y: pick.P.y }, pop: pick.P.p, jobs: 0, km: Math.round(pick.d / 100) / 10, dbName: pick.P.n, real: 1 };
  }
  // big contract: join a town you serve to a real city 50-800 km away that your network does not reach yet
  function makeLink(state) {
    if (!PLACES) return null;
    var T = servedTowns(state), popOf = {};
    // big contracts start from real towns: one matching a place of 30,000+ people (by name, within 30 km), or with 15+ of your stops
    Object.keys(T.cities).forEach(function (k) {
      var C0 = T.cities[k], s0 = C0.stops[0], best = 0;
      (PLACE_BY_NAME[normName(C0.town)] || []).forEach(function (P) { if (!P.d && P.p > best && Math.abs(P.x - s0.x) * S.mScale(state, s0.y) < 30000 && Math.abs(P.y - s0.y) * S.mScale(state, s0.y) < 30000) best = P.p; });
      popOf[k] = best || (C0.stops.length >= 15 ? C0.stops.length * 5000 : 0);
    });
    var keys = Object.keys(T.cities).filter(function (k) { return T.cities[k].stops.length >= 2 && popOf[k] >= 30000; });
    if (!keys.length) return null;
    var groups = netGroups(state), R = ensureReq(state);
    for (var tries = 0; tries < 8; tries++) {
      var C = T.cities[pickWeighted(state, keys, function (k) { return Math.sqrt(popOf[k]); })];
      var cx = 0, cy = 0; C.stops.forEach(function (s0) { cx += s0.x; cy += s0.y; }); var A = { x: cx / C.stops.length, y: cy / C.stops.length };
      var myGroups = {}; C.stops.forEach(function (s0) { var g = groups(s0.id); if (g !== null) myGroups[g] = 1; });
      var ms = S.mScale(state, A.y), pad = 800000 / ms, cand = [];
      PLACES.forEach(function (P) {
        if (P.d || P.p < 50000 || Math.abs(P.x - A.x) > pad || Math.abs(P.y - A.y) > pad) return;
        if (sameName(P.n, C.town)) return;
        var d = distM(state, A, P); if (d < 50000 || d > 800000) return;
        // already joined? a stop within 5 km of it that is in the same network as the town
        for (var i = 0; i < T.all.length; i++) { var q = T.all[i]; if (Math.abs(q.x - P.x) * ms < 5000 && Math.abs(q.y - P.y) * ms < 5000 && distM(state, q, P) < 5000 && myGroups[groups(q.id)]) return; }
        if (R.active.some(function (r) { return r.type === 'link' && sameName(r.dbName, P.n); })) return;
        cand.push({ P: P, d: d });
      });
      if (!cand.length) continue;
      var pick = pickWeighted(state, cand, function (c) { return c.P.p * Math.exp(-c.d / 350000); });
      var km = Math.round(pick.d / 1000), ground = km < 120 ? true : km > 600 ? false : rnd(state) < 0.5;
      var limit = null;
      if (rnd(state) < 0.5 && pick.P.cc === C.cc) limit = ground ? Math.ceil((km / (km > 150 ? 130 : 75) * 60 + 60) / 30) * 30 : Math.ceil((km / 450 * 60 + 150) / 30) * 30;
      var base = rewardBase(state);
      var lk = { id: 0, type: 'link', city: C.key, town: C.town, cc: C.cc, spot: { x: pick.P.x, y: pick.P.y }, r: 5000, dbName: pick.P.n, ccB: '', pop: pick.P.p, jobs: 0, km: km,
        ground: ground, limit: limit, start: state.day, deadline: state.day + 90, reward: round5k(base * (limit ? 7 : 5)), real: 1 };
      if (linkProgress(state, lk).done) continue;   // already joined (e.g. through an airport 20 km out): pick another
      lk.id = R.nid++;
      return lk;
    }
    return null;
  }
  function makeRequest(state) {
    var sMap = S.stationMap(state), on = {}, cities = {};
    working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { on[id] = 1; }); });
    Object.keys(on).forEach(function (id) {
      var s0 = sMap.get(+id), k = cityKey(s0); if (!k) return;
      (cities[k] = cities[k] || { key: k, town: s0.town, cc: s0.cc || '', stops: [] }).stops.push(s0);
    });
    var keys = Object.keys(cities).filter(function (k) { return cities[k].stops.length >= 2 && !ensureReq(state).active.some(function (r) { return r.city === k; }); });
    if (!keys.length) return null;
    var tw = 0; keys.forEach(function (k) { tw += Math.sqrt(cities[k].stops.length); });
    var t = rnd(state) * tw, C = cities[keys[keys.length - 1]];
    for (var i = 0; i < keys.length; i++) { t -= Math.sqrt(cities[keys[i]].stops.length); if (t <= 0) { C = cities[keys[i]]; break; } }
    var allOn = []; state.stations.forEach(function (s0) { if (on[s0.id]) allOn.push(s0); });
    // v104: more kinds of request. Each is tried in a random order weighted as below; the old area/town requests are the fallback.
    var kinds = [['poi', 0.25], ['airport', 0.15], ['border', 0.15], ['fresh', 0.12], ['stlink', 0.15], ['feeder', 0.15], ['twin', 0.12], ['ferry', 0.15], ['outing', 0.22]], order = [];   // v106: stlink, feeder, twin
    while (kinds.length) { var tk = 0; kinds.forEach(function (k) { tk += k[1]; }); var pk = rnd(state) * tk, ki = 0; for (; ki < kinds.length - 1; ki++) { pk -= kinds[ki][1]; if (pk <= 0) break; } order.push(kinds.splice(ki, 1)[0][0]); }
    if (rnd(state) < 0.4) order = [];   // about 40% of requests stay the classic neighbourhood or town ones
    for (var oi = 0; oi < order.length; oi++) { var nq = NEW_REQ[order[oi]](state, C, allOn, cities); if (nq) return nq; }
    var type = rnd(state) < 0.5 ? 'area' : 'town';
    for (var a2 = 0; a2 < 2; a2++) {   // v99: real towns and districts first
      var tp = a2 ? (type === 'area' ? 'town' : 'area') : type, rp = placeRequest(state, C, tp, allOn, cities);
      if (rp) {
        var R0 = ensureReq(state), b0 = rewardBase(state);
        return { id: R0.nid++, type: tp, city: C.key, town: C.town, cc: C.cc, spot: rp.spot, r: tp === 'area' ? AREA_M : TOWN_M, pop: rp.pop, jobs: 0, km: rp.km, dbName: rp.dbName, real: 1,
          start: state.day, deadline: state.day + (tp === 'area' ? 40 : 60), reward: round5k(b0 * (tp === 'area' ? 1.5 : 2.2)) };
      }
    }
    for (var attempt = 0; attempt < 2; attempt++, type = type === 'area' ? 'town' : 'area') {
      var lo = type === 'area' ? 1500 : 6000, hi = type === 'area' ? 8000 : 35000, cellM = type === 'area' ? 700 : 2000, freeM = type === 'area' ? AREA_M : TOWN_M;
      var ms = S.mScale(state, C.stops[0].y), x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      C.stops.forEach(function (s0) { x0 = Math.min(x0, s0.x); x1 = Math.max(x1, s0.x); y0 = Math.min(y0, s0.y); y1 = Math.max(y1, s0.y); });
      var pad = hi / ms, cellPx = cellM / ms, cells = {};
      state.blocks.forEach(function (b) {
        if (b.x < x0 - pad || b.x > x1 + pad || b.y < y0 - pad || b.y > y1 + pad || !(b.pop + b.jobs > 0) || b.lm) return;
        var k = Math.floor(b.x / cellPx) + ',' + Math.floor(b.y / cellPx), c = cells[k];
        if (!c) c = cells[k] = { x: 0, y: 0, w: 0, pop: 0, jobs: 0 };
        var w = b.pop + b.jobs; c.x += b.x * w; c.y += b.y * w; c.w += w; c.pop += b.pop; c.jobs += b.jobs;
      });
      var all = []; state.stations.forEach(function (s0) { if (on[s0.id]) all.push(s0); });
      var cand = [];
      Object.keys(cells).forEach(function (k) {
        var c = cells[k]; if (!c.w) return;
        var p = { x: c.x / c.w, y: c.y / c.w };
        if (type === 'area' ? c.pop + c.jobs < 1500 : c.pop < 3000) return;
        var dCity = Infinity; C.stops.forEach(function (s0) { dCity = Math.min(dCity, distM(state, p, s0)); });
        if (dCity < lo || dCity > hi) return;
        for (var j = 0; j < all.length; j++) if (Math.abs(all[j].x - p.x) * ms < freeM && Math.abs(all[j].y - p.y) * ms < freeM && distM(state, p, all[j]) < freeM) return;
        if (!nearestIsOwn(state, p, C, all)) return;   // v105: closest to the asking town's own stops (v95 only checked bigger towns)
        cand.push({ p: p, pop: c.pop, jobs: c.jobs, score: type === 'area' ? c.pop + c.jobs : c.pop, d: dCity });
      });
      if (!cand.length) continue;
      cand.sort(function (a, b) { return b.score - a.score; });
      var top = cand.slice(0, 8), pick = top[Math.floor(rnd(state) * top.length) % top.length];
      var R = ensureReq(state), base = rewardBase(state), days = type === 'area' ? 40 : 60;
      return { id: R.nid++, type: type, city: C.key, town: C.town, cc: C.cc, spot: { x: pick.p.x, y: pick.p.y }, r: type === 'area' ? AREA_M : TOWN_M,
        pop: Math.round(pick.pop), jobs: Math.round(pick.jobs), km: Math.round(pick.d / 100) / 10, start: state.day, deadline: state.day + days, reward: round5k(base * (type === 'area' ? 1.5 : 2.2)) };
    }
    return null;
  }
  /* ---------- v104: new kinds of city request ----------
     poi:     the town's hospital, university, stadium, zoo or theme park (a real landmark 1.5-8 km out) has no stop: a stop within 500 m, joined to the town.
     airport: an airport you fly from, within 40 km of the town, is not joined to the town on the ground: join them with any ground line (changes fine).
     border:  a real town of 15,000+ just over the border (8-60 km) asks for a link: a stop within 1 km, joined to the town's network.
     fresh:   a real city of 100,000+ within 300 km of your network that you have not touched yet asks for a network of its own: 3 stops on working lines within 8 km. */
  function reqBase(state, C, type, extra) {
    var R = ensureReq(state), b = rewardBase(state);
    var days = { poi: 40, airport: 60, border: 75, fresh: 90, stlink: 60, feeder: 40, twin: 90, ferry: 60, outing: 75 }[type], mult = { poi: 1.6, airport: 2.0, border: 2.6, fresh: 3.0, stlink: 2.0, feeder: 1.6, twin: 3.0, ferry: 2.2, outing: 2.0 }[type];
    var r = { id: R.nid++, type: type, city: C.key, town: C.town, cc: C.cc, start: state.day, deadline: state.day + days, reward: round5k(b * mult), jobs: 0 };
    Object.keys(extra).forEach(function (k) { r[k] = extra[k]; });
    return r;
  }
  // a whole hospital or university, not one building or department of it
  function goodPoiName(n) { return !!n && n.length <= 50 && n.indexOf('(') < 0 && !/^(departament|department|facult|faculty|aula|edific|building|pabell|pavilh|m[oó]dul|laborat|lab |school of|escuela de|escola de|instituto de investig|centro de investig|research|annex|block|wing|bloco|bloque|residen|library|biblioteca)/i.test(n); }
  var POI_KINDS = { hospital: 'hospital', university: 'university', stadium: 'stadium', zoo: 'zoo', themepark: 'theme park' };
  var NEW_REQ = {
    poi: function (state, C, all, cities) {
      if (!state.landmarks || !state.landmarks.length) return null;
      var ms = S.mScale(state, C.stops[0].y), pad = 8000 / ms, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, cand = [];
      C.stops.forEach(function (s0) { x0 = Math.min(x0, s0.x); x1 = Math.max(x1, s0.x); y0 = Math.min(y0, s0.y); y1 = Math.max(y1, s0.y); });
      state.landmarks.forEach(function (l) {
        if (!POI_KINDS[l.kind] || !goodPoiName(l.name) || l.x < x0 - pad || l.x > x1 + pad || l.y < y0 - pad || l.y > y1 + pad) return;
        var dC = Infinity; C.stops.forEach(function (s0) { dC = Math.min(dC, distM(state, l, s0)); });
        if (dC < 1500 || dC > 8000) return;
        if (nearestDist(state, l, all) < 600) return;
        if (!nearestIsOwn(state, l, C, all)) return;   // v105: it is closest to another town's stops
        if (ensureReq(state).active.some(function (q) { return q.lmId === l.id; })) return;
        cand.push({ l: l, d: dC });
      });
      if (!cand.length) return null;
      var w = { hospital: 4, university: 4, stadium: 1, zoo: 1, themepark: 1 }, pick = pickWeighted(state, cand, function (c) { return w[c.l.kind]; });
      return reqBase(state, C, 'poi', { spot: { x: pick.l.x, y: pick.l.y }, r: 500, place: pick.l.name, lmId: pick.l.id, lmKind: pick.l.kind, km: Math.round(pick.d / 100) / 10, pop: 0 });
    },
    airport: function (state, C0, all, cities) {   // looks at every town you serve, not only the one picked: airports without a ground link are few
      var sMap = S.stationMap(state), air = {}, ground = netGroups(state, true), R = ensureReq(state);
      working(state).forEach(function (L) { if (L.vehicles > 0 && S.MODES[L.mode].straight) L.stations.forEach(function (id) { air[id] = 1; }); });
      var gnd = all.filter(function (s0) { return !air[s0.id]; }), cand = [];
      Object.keys(air).forEach(function (id) {
        var a = sMap.get(+id); if (!a) return;
        if (R.active.some(function (q) { return q.type === 'airport' && q.airId === a.id; })) return;
        var g = ground(a.id), best = null, bd = Infinity;
        Object.keys(cities).forEach(function (k) {
          var C = cities[k]; if (C.stops.length < 2 || R.active.some(function (q) { return q.city === k; })) return;
          var dC = Infinity, joined = false;
          C.stops.forEach(function (s0) { if (air[s0.id]) return; dC = Math.min(dC, distM(state, a, s0)); if (g !== null && ground(s0.id) === g) joined = true; });
          if (joined || dC > 40000) return;
          if (!best || C.stops.length > best.stops.length || (C.stops.length === best.stops.length && dC < bd)) { best = C; bd = dC; }   // the biggest town near it asks
        });
        if (best && !partOfBigger(state, a, best, gnd, cities)) {
          // v148: skip it when it already counts as joined the way the request checks it (a ground stop within 1 km of the airport, joined to
          // the town): the airport stop itself may have only flights, so the check above missed it and Rome Ciampino was asked twice
          var tmp = { type: 'airport', city: best.key, town: best.town, cc: best.cc, spot: { x: a.x, y: a.y }, r: 1000, airId: a.id };
          if (!reqProgress(state, tmp).done) cand.push({ a: a, C: best, d: bd });
        }
      });
      if (!cand.length) return null;
      var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.C.stops.length); });
      return reqBase(state, pick.C, 'airport', { spot: { x: pick.a.x, y: pick.a.y }, r: 1000, place: pick.a.name, airId: pick.a.id, code: pick.a.icao || pick.a.iata || '', km: Math.round(pick.d / 100) / 10, pop: 0 });
    },
    border: function (state, C, all, cities) {
      if (!PLACES || !C.cc) return null;
      var ms = S.mScale(state, C.stops[0].y), pad = 60000 / ms, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, cand = [];
      C.stops.forEach(function (s0) { x0 = Math.min(x0, s0.x); x1 = Math.max(x1, s0.x); y0 = Math.min(y0, s0.y); y1 = Math.max(y1, s0.y); });
      PLACES.forEach(function (P) {
        if (P.d || !P.cc || P.cc === C.cc || P.x < x0 - pad || P.x > x1 + pad || P.y < y0 - pad || P.y > y1 + pad) return;
        var dC = Infinity; C.stops.forEach(function (s0) { dC = Math.min(dC, distM(state, P, s0)); });
        if (dC < 8000 || dC > 60000) return;
        if (nearestDist(state, P, all) < TOWN_M) return;
        cand.push({ P: P, d: dC });
      });
      if (!cand.length) return null;
      var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.P.p) * Math.exp(-c.d / 30000); });
      return reqBase(state, C, 'border', { spot: { x: pick.P.x, y: pick.P.y }, r: TOWN_M, dbName: pick.P.n, ccB: pick.P.cc, pop: pick.P.p, km: Math.round(pick.d / 100) / 10, real: 1 });
    },
    fresh: function (state, C, all) {
      if (!PLACES || !all.length) return null;
      var x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      all.forEach(function (s0) { x0 = Math.min(x0, s0.x); x1 = Math.max(x1, s0.x); y0 = Math.min(y0, s0.y); y1 = Math.max(y1, s0.y); });
      var ms = S.mScale(state, (y0 + y1) / 2), pad = 300000 / ms, R = ensureReq(state), cand = [];
      PLACES.forEach(function (P) {
        if (P.d || P.p < 100000 || P.x < x0 - pad || P.x > x1 + pad || P.y < y0 - pad || P.y > y1 + pad) return;
        var bq = null, bb = Infinity; for (var i = 0; i < all.length; i++) { var q = all[i], ex = P.x - q.x, ey = P.y - q.y, dd = ex * ex + ey * ey; if (dd < bb) { bb = dd; bq = q; } }   // v178: the metres only for the nearest one
        var d = distM(state, P, bq); if (d < 15000 || d > 300000) return;
        if (R.active.some(function (q) { return q.type === 'fresh' && sameName(q.dbName, P.n); })) return;
        cand.push({ P: P, d: d });
      });
      if (!cand.length) return null;
      var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.P.p) * Math.exp(-c.d / 150000); });
      var key = pick.P.cc + '|' + pick.P.n;
      return reqBase(state, { key: key, town: pick.P.n, cc: pick.P.cc }, 'fresh', { spot: { x: pick.P.x, y: pick.P.y }, r: 8000, dbName: pick.P.n, place: pick.P.n, pop: pick.P.p, km: Math.round(pick.d / 1000), need: 3 });
    }
  };
  /* v106 requests:
     stlink: two rail-type stations of one town (rail, intercity, HSR, metro, light rail), 350 m-15 km apart, that are not joined on the ground
             (Gare Montparnasse and Denfert-Rochereau): join them with any ground lines.
     feeder: a stop served only by coaches, intercity or high-speed trains, with no local line there or a short walk away: give it one
             (bus, tram, light rail, metro, commuter rail or ferry).
     twin:   two towns you serve in different countries (real places of 50,000+), 150-1,500 km apart, not joined yet: join them, on the
             ground under 600 km, any way above. Both towns' moods +15. */
  var LOCAL_MODES = { bus: 1, tram: 1, lightrail: 1, metro: 1, rail: 1, ferry: 1 }, LONG_MODES = { intercity: 1, hsr: 1, coach: 1 }, STATION_MODES = { rail: 1, intercity: 1, hsr: 1, metro: 1, lightrail: 1 };
  function stopModes(state) {   // stop id -> { mode: 1 } over working lines with vehicles
    var out = {};
    working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { (out[id] = out[id] || {})[L.mode] = 1; }); });
    return out;
  }
  function hasLocal(state, id, modes) {
    var ok = Object.keys(modes[id] || {}).some(function (k) { return LOCAL_MODES[k]; });
    ((state.stats && state.stats.walk) || []).forEach(function (w) { var o = w.a === id ? w.b : w.b === id ? w.a : null; if (o !== null && Object.keys(modes[o] || {}).some(function (k) { return LOCAL_MODES[k]; })) ok = true; });
    return ok;
  }
  function usedStop(state, id) { return ensureReq(state).active.some(function (q) { return q.stopId === id || q.toId === id || q.airId === id; }); }
  NEW_REQ.stlink = function (state, C0, all, cities) {
    var modes = stopModes(state), ground = netGroups(state, true), R = ensureReq(state), cand = [];
    Object.keys(cities).forEach(function (k) {
      var C = cities[k]; if (C.stops.length < 3 || R.active.some(function (q) { return q.city === k; })) return;
      var st = C.stops.filter(function (s0) { return Object.keys(modes[s0.id] || {}).some(function (md) { return STATION_MODES[md]; }) && ground(s0.id) !== null; });
      var best = null;
      for (var i = 0; i < st.length; i++) for (var j = i + 1; j < st.length; j++) {
        var a = st[i], b = st[j]; if (ground(a.id) === ground(b.id)) continue;
        var d = distM(state, a, b); if (d < S.BAL.walkM || d > 15000) continue;   // v143: closer than a walk counts as joined anyway
        if (!best || d < best.d) best = { a: a, b: b, d: d };
      }
      if (!best || usedStop(state, best.a.id) || usedStop(state, best.b.id)) return;
      // the stop in the smaller network is the one to join
      var na = 0, nb = 0; C.stops.forEach(function (s0) { var g = ground(s0.id); if (g === ground(best.a.id)) na++; if (g === ground(best.b.id)) nb++; });
      if (na > nb) best = { a: best.b, b: best.a, d: best.d };
      cand.push({ C: C, p: best });
    });
    if (!cand.length) return null;
    var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.C.stops.length); });
    return reqBase(state, pick.C, 'stlink', { spot: { x: pick.p.a.x, y: pick.p.a.y }, r: 350, stopId: pick.p.a.id, toId: pick.p.b.id, place: pick.p.a.name, toName: pick.p.b.name, km: Math.round(pick.p.d / 100) / 10, pop: 0 });
  };
  NEW_REQ.feeder = function (state, C0, all, cities) {
    var modes = stopModes(state), sMap = S.stationMap(state), R = ensureReq(state), cand = [];
    Object.keys(modes).forEach(function (id) {
      var ms = modes[id], ks = Object.keys(ms); id = +id;
      if (!ks.some(function (k) { return LONG_MODES[k]; }) || ks.some(function (k) { return LOCAL_MODES[k] || S.MODES[k].straight; })) return;
      if (hasLocal(state, id, modes) || usedStop(state, id)) return;
      var s0 = sMap.get(id), k = cityKey(s0); if (!k || R.active.some(function (q) { return q.city === k; })) return;
      var near = (state.stats && state.stats.near && state.stats.near[id]) || null, w = near ? 1 + ((near[0] || 0) + (near[1] || 0)) / 1000 : 1;   // residents and jobs whose nearest stop it is
      cand.push({ s: s0, k: k, w: w });
    });
    if (!cand.length) return null;
    var pick = pickWeighted(state, cand, function (c) { return Math.sqrt(c.w) * (Object.keys(modes[c.s.id]).some(function (md) { return md === 'hsr' || md === 'intercity'; }) ? 2 : 1); });
    var C = cities[pick.k] || { key: pick.k, town: pick.s.town, cc: pick.s.cc || '' };
    return reqBase(state, C, 'feeder', { spot: { x: pick.s.x, y: pick.s.y }, r: 350, stopId: pick.s.id, place: pick.s.name, km: 0, pop: 0 });
  };
  /* v176: a day out. How many lines someone from a town has to take to each stop, without flights: 1 = direct, 2 = one change (a short walk between stops counts as one) */
  function ridesFrom(state, city) {
    var sMap = S.stationMap(state), lines = working(state).filter(function (L) { return L.vehicles > 0 && !S.MODES[L.mode].straight; }), at = {}, walk = {}, rides = {}, usedL = {}, front = [];
    lines.forEach(function (L) { L.stations.forEach(function (id) { (at[id] = at[id] || []).push(L); }); });
    S.walkLinks(state, sMap, lines).forEach(function (w) { (walk[w.a] = walk[w.a] || []).push(w.b); (walk[w.b] = walk[w.b] || []).push(w.a); });
    Object.keys(at).forEach(function (id) { if (cityKey(sMap.get(+id)) === city) { rides[id] = 0; front.push(id); } });
    for (var n = 1; n <= 6 && front.length; n++) {
      var board = {}, next = [];
      front.forEach(function (id) { board[id] = 1; if (n > 1) (walk[id] || []).forEach(function (b) { board[b] = 1; }); });
      Object.keys(board).forEach(function (id) { (at[id] || []).forEach(function (L) {
        if (usedL[L.id]) return; usedL[L.id] = 1;
        L.stations.forEach(function (o) { if (rides[o] === undefined) { rides[o] = n; next.push(o); } });
      }); });
      front = next;
    }
    return rides;
  }
  function nearestTown(state, p) {
    var b = null, bd = Infinity;
    (PLACES || []).forEach(function (P) { if (P.d || Math.abs(P.x - p.x) > 20000 || Math.abs(P.y - p.y) > 20000) return; var d = Math.hypot(P.x - p.x, P.y - p.y); if (d < bd) { bd = d; b = P; } });
    return b;
  }
  function outingRides(state, spot, r, rides) {   // the fewest lines to a stop near the spot; 0 = no stop there, Infinity = a stop, but no way
    var sMap = S.stationMap(state), best = 0, lim = r / S.mScale(state, spot.y) * 1.02;
    groundStops(state).forEach(function (q) { if (Math.abs(q.x - spot.x) > lim || Math.abs(q.y - spot.y) > lim || distM(state, q, spot) > r) return; var n = rides[q.id]; n = n === undefined ? Infinity : Math.max(1, n); if (!best || n < best) best = n; });
    return best;
  }
  // the map calls every petting farm a zoo and every play hall a theme park: only names that sound like the real thing are asked for
  var OUTING = { zoo: 3, themepark: 3, museum: 0.5 }, OUTING_NAME = {
    zoo: /\bzoo|zool|aquari|acquario|ocean[aá]r|sea life|safari|wildlife|biopar[ck]|tierpark|tiergarten|m[eé]nagerie|parc animalier/i,
    themepark: /disney|universal studios|legoland|six flags|parque warner|ast[eé]rix|tayto|emerald park|phantasialand|heide park|europa-park|movie park|energylandia|gardaland|magicland|mirabilandia|chessington|thorpe park|alton towers|port ?aventura|efteling|tibidabo|parque de atracciones|jardin d.acclimatation|lun[ae] ?park|prater|busch gardens|seaworld|knott|isla m[aá]gica|zoomarine|france miniature|portugal dos|theme park|amusement park|freizeitpark|wesołe miasteczko|cinecitt/i,
    museum: /national|nacional|nazionale|narodowe|prado|louvre|orsay|pompidou|guggenheim|british museum|science (museum|cent)|natural history|histoire naturelle|reina sof|thyssen|gulbenkian|uffizi|borghese|capitolin|\btate\b|victoria and albert|polin|powstania|kopernik|deutsches|picasso|transport museum|railway museum|rodin|modern art|arte moderna/i
  }, NOT_OUTING = /mini|petting|streichel|kinder|children|kids|farm|trampoline|adventure park|discovery cent|playground|depot|stare zoo|kleine|heimat/i;
  NEW_REQ.outing = function (state, C) {
    if (!state.landmarks || !state.landmarks.length || C.stops.length < 3) return null;
    var ms = S.mScale(state, C.stops[0].y), pad = 60000 / ms, c0 = C.stops[0], rides = null, near = [];
    state.landmarks.forEach(function (l) {
      if (!OUTING[l.kind] || !goodPoiName(l.name) || !OUTING_NAME[l.kind].test(l.name) || NOT_OUTING.test(l.name) || Math.abs(l.x - c0.x) > pad || Math.abs(l.y - c0.y) > pad) return;
      var d = Infinity; C.stops.forEach(function (s0) { d = Math.min(d, distM(state, l, s0)); });
      if (d < 3000 || d > 60000 || ensureReq(state).active.some(function (q) { return q.lmId === l.id; })) return;
      near.push({ l: l, d: d });
    });
    for (var tries = 0; tries < 25 && near.length; tries++) {
      var k = pickWeighted(state, near, function (q) { return OUTING[q.l.kind] * Math.exp(-q.d / 25000); }); near.splice(near.indexOf(k), 1);
      var np = nearestTown(state, k.l); if (np && C.cc && np.cc !== C.cc) continue;   // over the border: no
      rides = rides || ridesFrom(state, C.key);
      var n = outingRides(state, k.l, LM_M, rides);
      if (n && n <= 2 || (!n && rnd(state) < 0.6)) continue;   // good already; places that have a stop of yours come up more often
      return reqBase(state, C, 'outing', { spot: { x: k.l.x, y: k.l.y }, r: LM_M, place: k.l.name, lmId: k.l.id, lmKind: k.l.kind, km: Math.round(k.d / 1000), pop: 0 });
    }
    return null;
  };
  NEW_REQ.twin = function (state) {
    if (!PLACES) return null;
    var T = servedTowns(state), RT = realTowns(state, T), keys = Object.keys(RT).filter(function (k) { return RT[k].C.stops.length >= 3; }), R = ensureReq(state), cand = [];
    for (var i = 0; i < keys.length; i++) for (var j = i + 1; j < keys.length; j++) {
      var A = RT[keys[i]], B = RT[keys[j]]; if (!A.C.cc || !B.C.cc || A.C.cc === B.C.cc) continue;
      if (R.active.some(function (q) { return q.city === A.C.key || q.city === B.C.key || q.cityB === A.C.key || q.cityB === B.C.key; })) continue;
      var d = distM(state, A.P, B.P); if (d < 150000 || d > 1500000) continue;
      cand.push({ A: A, B: B, d: d });
    }
    for (var tries = 0; tries < 6 && cand.length; tries++) {
      var c = pickWeighted(state, cand, function (q) { return Math.sqrt(Math.sqrt(q.A.P.p * q.B.P.p)) * Math.exp(-q.d / 600000); });
      cand.splice(cand.indexOf(c), 1);
      if (rnd(state) < 0.5) c = { A: c.B, B: c.A, d: c.d };   // either one may ask
      var km = Math.round(c.d / 1000), r = reqBase(state, c.A.C, 'twin', { spot: { x: c.B.P.x, y: c.B.P.y }, r: 5000, place: c.B.C.town, dbName: c.B.C.town, ccB: c.B.C.cc, cityB: c.B.C.key, pop: c.B.P.p, km: km, ground: km <= 600 });
      if (!twinProgress(state, r).done) return r;
      R.nid--;   // already joined: give the id back and try another pair
    }
    return null;
  };
  /* v107: ferry: a real ferry route from OpenStreetMap (state.ferries, loaded by the game around your network) with one end within 30 km
     of a town you serve (the town whose stop is nearest that end) and no ferry of yours on it. Done when one working ferry line has a stop
     within 1 km of each end and is joined to the town's network. */
  var FERRY_END_M = 1000;
  function placeName(state, p, maxM) {   // nearest real place, else null
    if (!PLACES) return null;
    var best = null, bd = maxM;
    PLACES.forEach(function (P) { if (Math.abs(P.x - p.x) > 20000 || Math.abs(P.y - p.y) > 20000) return; var d = distM(state, P, p); if (d < bd) { bd = d; best = P; } });
    return best ? best.n : null;
  }
  function ferryLine(state, r) {   // a working ferry line serving both ends -> that line, else null
    var sMap = S.stationMap(state), hit = null;
    working(state).forEach(function (L) {
      if (hit || L.mode !== 'ferry' || L.vehicles <= 0) return;
      var nearA = false, nearB = false;
      L.stations.forEach(function (id) { var s0 = sMap.get(id); if (!s0) return; if (distM(state, s0, r.from) <= FERRY_END_M) nearA = true; if (distM(state, s0, r.spot) <= FERRY_END_M) nearB = true; });
      if (nearA && nearB) hit = L;
    });
    return hit;
  }
  // the far end's name from the route's own tags or name ('Dublin – Holyhead': the part that is not the near end)
  function ferryEndName(f, end, nearName) {
    if (f[end + 'Name']) return f[end + 'Name'];
    var parts = String(f.name || '').split(/\s*(?:–|—|-|↔|<->|\bto\b)\s*/).filter(function (x) { return x; });
    if (parts.length < 2) return null;
    var other = parts.filter(function (x) { return normName(x).indexOf(normName(nearName)) < 0 && normName(nearName).indexOf(normName(x)) < 0; });
    return other.length ? other[other.length - 1] : null;
  }
  /* v179: the names of a ferry's two ends. The nearest town is often the same for both (Ellis Island and Liberty Island are both nearest to the Financial
     District), and the map's own two names are not always in the order of the ends. So they are matched by the other ferries that use the same pier. */
  function ferryParts(f) {
    if (f.aName && f.bName) return [f.aName, f.bName];
    var p = String(f.name || '').split(/\s+(?:–|—|-|↔|<->)\s+/).filter(Boolean);
    return p.length === 2 ? p : null;
  }
  function ferryEnds(state, f) {   // -> { a, b } or null when it can't tell
    var P = ferryParts(f); if (!P || normName(P[0]) === normName(P[1])) return null;
    function votes(end, name) {
      return state.ferries.filter(function (o) {
        if (o === f || o.name === f.name || !(o.a && o.b)) return false;
        var q = ferryParts(o); if (!q || !(normName(q[0]) === normName(name) || normName(q[1]) === normName(name))) return false;
        return [o.a, o.b].some(function (e) { return Math.abs(e.x - end.x) < 100 && Math.abs(e.y - end.y) < 100 && distM(state, e, end) < 400; });
      }).length;
    }
    var same = votes(f.a, P[0]) + votes(f.b, P[1]), swap = votes(f.a, P[1]) + votes(f.b, P[0]);
    return same > swap ? { a: P[0], b: P[1] } : swap > same ? { a: P[1], b: P[0] } : null;
  }
  function ferryNames(state, f, toA, from, to, town) {   // -> [from, to]
    var n0 = placeName(state, from, 15000) || town, n1 = placeName(state, to, 15000) || ferryEndName(f, toA ? 'a' : 'b', n0) || f.name || 'the other side';
    if (normName(n0) !== normName(n1)) return [n0, n1];
    var E = ferryEnds(state, f);
    return E ? (toA ? [E.b, E.a] : [E.a, E.b]) : [n0, 'the other side'];
  }
  NEW_REQ.ferry = function (state, C0, all, cities) {
    var F = state.ferries; if (!F || !F.length || !all.length) return null;
    var R = ensureReq(state), cand = [], nearS = gridOf(all, 4000);
    F.forEach(function (f) {
      if (f.km > 600 || R.active.some(function (q) { return q.ferryId === f.id; })) return;
      [[f.a, f.b], [f.b, f.a]].forEach(function (e) {
        var best = null, bd = Infinity;
        nearS(e[0].x, e[0].y, 8000, function (s0) { if (Math.abs(s0.x - e[0].x) > 8000 || Math.abs(s0.y - e[0].y) > 8000) return; var d = distM(state, s0, e[0]); if (d < bd) { bd = d; best = s0; } });
        if (!best || bd > 30000) return;
        var k = cityKey(best); if (!k || !cities[k] || cities[k].stops.length < 2 || R.active.some(function (q) { return q.city === k; })) return;
        cand.push({ f: f, from: e[0], to: e[1], C: cities[k], d: bd });
      });
    });
    for (var tries = 0; tries < 6 && cand.length; tries++) {
      var c = pickWeighted(state, cand, function (q) { return Math.sqrt(q.C.stops.length) * Math.exp(-q.d / 15000); });
      cand.splice(cand.indexOf(c), 1);
      var names = ferryNames(state, c.f, c.to === c.f.a, c.from, c.to, c.C.town);
      var r = reqBase(state, c.C, 'ferry', { spot: { x: c.to.x, y: c.to.y }, r: FERRY_END_M, from: { x: c.from.x, y: c.from.y }, ferryId: c.f.id, fname: c.f.name, place: names[1], fromName: names[0], km: c.f.km, pop: 0 });
      if (!ferryLine(state, r)) return r;
      R.nid--;   // you already run it
    }
    return null;
  };
  function twinProgress(state, r) {   // joined when any stop of the other town (by its name) can be reached from the asking town's stops
    var sMap = S.stationMap(state), from = [], to = [];
    working(state).forEach(function (L) {
      if (L.vehicles <= 0 || (r.ground && S.MODES[L.mode].straight)) return;
      L.stations.forEach(function (id) { var s0 = sMap.get(id); if (!s0) return; var k = cityKey(s0); if (k === r.city && from.indexOf(id) < 0) from.push(id); if (k === r.cityB && to.indexOf(id) < 0) to.push(id); });
    });
    if (!to.length) return { done: false, text: 'No ' + (r.ground ? 'ground ' : '') + 'stop in ' + r.place };
    if (!from.length) return { done: false, text: 'No ' + (r.ground ? 'ground ' : '') + 'stop in ' + r.town };
    var tm = S.networkTimes(state, from, r.ground), best = Infinity;
    to.forEach(function (id) { if (tm.has(id)) best = Math.min(best, tm.get(id)); });
    if (best === Infinity) return { done: false, text: 'Not joined' + (r.ground ? ' on the ground' : '') + ' yet' };
    return { done: true, text: 'Joined: ' + Math.floor(best / 60) + ' h ' + Math.round(best % 60) + ' min' };
  }
  /* v175: how the open requests are doing, for the panel: kept like viewMetrics, because a twin request works out travel times over the whole network */
  var RVIEW = { sig: '', stats: null, by: {} };
  function reqView(state) {
    var sig = viewSig(state) + '#' + activeEvents(state).map(function (e) { return JSON.stringify(e); }).join();
    if (RVIEW.sig !== sig || RVIEW.stats !== state.stats) RVIEW = { sig: sig, stats: state.stats, by: {} };
    var by = RVIEW.by;
    return function (r) { var k = JSON.stringify(r); return by[k] || (by[k] = reqProgress(state, r)); };
  }
  function freshCount(state, r) {
    var sMap = S.stationMap(state), seen = {}, n = 0;
    working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { if (seen[id]) return; seen[id] = 1; var s0 = sMap.get(id); if (s0 && distM(state, s0, r.spot) <= r.r) n++; }); });
    return n;
  }

  /* ---------- v104: journeys ----------
     A chain of 3-4 real cities (60,000+ people, not suburbs of a bigger one, 60-300 km apart, heading the same way) starting from a town you serve, e.g. Biała Podlaska → Lublin
     → Rzeszów → Kraków. Step by step, join each city to the one before it on the ground (trains, coaches, buses, ferries; changes fine; no flights):
     a stop within 5 km of the next city reached from stops within 5 km of the last one. No deadline; one journey at a time; you can give it up. */
  function realTowns(state, T) {
    var out = {};
    Object.keys(T.cities).forEach(function (k) {
      var C0 = T.cities[k], s0 = C0.stops[0], best = null;
      if (C0.stops.length < 2) return;
      (PLACE_BY_NAME[normName(C0.town)] || []).forEach(function (P) { if (!P.d && (!best || P.p > best.p) && distM(state, P, s0) < 30000) best = P; });
      if (best && !best.sat && best.p >= 50000) out[k] = { C: C0, P: best };
    });
    return out;
  }
  function makeJourney(state) {
    if (!PLACES) return null;
    var T = servedTowns(state), RT = realTowns(state, T), keys = Object.keys(RT);
    if (!keys.length) return null;
    for (var tries = 0; tries < 10; tries++) {
      var st = RT[pickWeighted(state, keys, function (k) { return Math.sqrt(RT[k].P.p); })];
      var chain = [{ n: st.C.town, cc: st.C.cc, x: st.P.x, y: st.P.y, p: st.P.p }], want = 3 + (rnd(state) < 0.5 ? 1 : 0), heading = null;
      for (var step = 0; step < want; step++) {
        var cur = chain[chain.length - 1], ms = S.mScale(state, cur.y), pad = 300000 / ms, cand = [];
        PLACES.forEach(function (P) {
          if (P.d || P.sat || P.main || P.p < 60000 || Math.abs(P.x - cur.x) > pad || Math.abs(P.y - cur.y) > pad) return;
          var d = distM(state, cur, P); if (d < 60000 || d > 300000) return;
          if (chain.some(function (c) { return sameName(c.n, P.n) || distM(state, c, P) < 50000; })) return;
          var hd = Math.atan2(P.y - cur.y, P.x - cur.x);
          if (heading !== null) { var dh = Math.abs(((hd - heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); if (dh > Math.PI / 3) return; }   // keep going the same way (within 60°)
          if (nearestDist(state, P, T.all) < 5000 && step === want - 1) return;   // the destination is somewhere new
          cand.push({ P: P, d: d, hd: hd });
        });
        if (!cand.length) break;
        var pick = pickWeighted(state, cand, function (c) { return c.P.p * Math.exp(-c.d / 150000); });
        heading = pick.hd;
        chain.push({ n: pick.P.n, cc: pick.P.cc, x: pick.P.x, y: pick.P.y, p: pick.P.p });
      }
      if (chain.length < 4) continue;
      var R = ensureReq(state), J = { id: R.nid++, city: st.C.key, cities: chain, step: 0, start: state.day, done: [], stepReward: round5k(rewardBase(state) * 3), reward: round5k(rewardBase(state) * 8) };
      while (J.step < chain.length - 1 && journeyStep(state, J, J.step).done) J.step++;   // legs you already have count at once
      if (J.step >= chain.length - 2) continue;   // nearly all built already: find a better one
      J.done = []; for (var i = 0; i < J.step; i++) J.done.push(state.day);
      return J;
    }
    return null;
  }
  function journeyStep(state, J, i) {
    var sMap = S.stationMap(state), A = J.cities[i], B = J.cities[i + 1], from = [], to = [];
    working(state).forEach(function (L) {
      if (L.vehicles <= 0 || S.MODES[L.mode].straight) return;
      L.stations.forEach(function (id) {
        var s0 = sMap.get(id); if (!s0) return;
        if ((i === 0 ? cityKey(s0) === J.city || distM(state, s0, A) <= 5000 : distM(state, s0, A) <= 5000) && from.indexOf(id) < 0) from.push(id);
        if (distM(state, s0, B) <= 5000 && to.indexOf(id) < 0) to.push(id);
      });
    });
    if (!to.length) return { done: false, text: 'No ground stop within 5 km of ' + B.n + ' yet' };
    if (!from.length) return { done: false, text: 'No ground stop within 5 km of ' + A.n };
    var tm = S.networkTimes(state, from, true), best = Infinity;
    to.forEach(function (id) { if (tm.has(id)) best = Math.min(best, tm.get(id)); });
    if (best === Infinity) return { done: false, text: B.n + ' has a stop, but it is not joined to ' + A.n + ' on the ground' };
    return { done: true, text: 'Joined: ' + Math.floor(best / 60) + ' h ' + Math.round(best % 60) + ' min' };
  }
  function checkJourney(state) {
    var R = ensureReq(state), out = [], J = R.jour;
    if (J && PLACES) for (var ci = J.step + 1; ci < J.cities.length; ci++) {   // v189: a journey from before: cities not reached yet become the main city too
      var jc = J.cities[ci], jp = (PLACE_BY_NAME[normName(jc.n)] || []).filter(function (P) { return P.main && P.cc === jc.cc && Math.abs(P.x - jc.x) < 5 && Math.abs(P.y - jc.y) < 5; })[0];
      if (jp && !J.cities.some(function (c) { return sameName(c.n, jp.main.n); })) J.cities[ci] = { n: jp.main.n, cc: jp.main.cc, x: jp.main.x, y: jp.main.y, p: jp.main.p };
    }
    if (J) {
      while (J.step < J.cities.length - 1 && journeyStep(state, J, J.step).done) {
        J.done.push(state.day); J.step++;
        var last = J.step >= J.cities.length - 1;
        if (!last) { state.balance += J.stepReward; out.push({ type: 'jStep', jour: J, city: J.cities[J.step] }); }
      }
      if (J.step >= J.cities.length - 1) {
        state.balance += J.reward; setMood(state, J.city, 20);
        R.jdone = (R.jdone || 0) + 1; logJourney(state, J, 'done');
        R.jour = null; R.nextJour = state.day + 15 + Math.floor(rnd(state) * 10);
        out.push({ type: 'jDone', jour: J });
      }
    }
    if (R.nextJour === undefined) R.nextJour = state.day + 3;
    if (!R.jour && PLACES && state.day >= R.nextJour) {
      var nj = makeJourney(state);
      if (nj) { R.jour = nj; out.push({ type: 'jNew', jour: nj }); }
      else R.nextJour = state.day + 10;
    }
    return out;
  }
  function logJourney(state, J, result) {
    var R = ensureReq(state); R.jhist = R.jhist || [];
    R.jhist.unshift({ id: J.id, names: J.cities.map(function (c) { return c.n; }), cc: J.cities[0].cc, start: J.start, day: state.day, result: result, legs: J.step });
    if (R.jhist.length > 30) R.jhist.length = 30;
  }
  function abandonJourney(state) {
    var R = ensureReq(state), J = R.jour; if (!J) return null;
    logJourney(state, J, 'abandoned'); R.jour = null; R.nextJour = state.day + 10;
    return J;
  }
  function journeyName(J) { return 'Journey to ' + J.cities[J.cities.length - 1].n; }

  // v95: the spot is closer to another town you serve that is bigger than the one asking (Paris's 20th arrondissement for Palaiseau)
  /* v105: a place belongs to the town whose stop is closest to it. Stops around Paris are named after their own suburbs (Sevran, Aulnay,
     Tremblay), so v95's "closer to a bigger town" check let Palaiseau ask for Chelles on the other side of Paris. Neighbourhood, town and
     landmark requests now need the asking town's own stop to be the nearest working stop. */
  function nearestIsOwn(state, p, C, all) {
    var best = null, bd = Infinity;
    all.forEach(function (s0) { var d = distM(state, p, s0); if (d < bd) { bd = d; best = s0; } });
    return !best || cityKey(best) === C.key;
  }
  function partOfBigger(state, p, C, all, cities) {
    var best = null, bd = Infinity;
    all.forEach(function (s0) { var d = distM(state, p, s0); if (d < bd) { bd = d; best = s0; } });
    var k = best && cityKey(best);
    return !!(k && k !== C.key && cities[k] && cities[k].stops.length > C.stops.length);
  }
  function linkProgress(state, r) {
    var sMap = S.stationMap(state), from = [], to = [];
    state.stations.forEach(function (s0) { if (cityKey(s0) === r.city) from.push(s0.id); });
    working(state).forEach(function (L) {
      if (L.vehicles <= 0 || (r.ground && S.MODES[L.mode].straight)) return;
      var air = S.MODES[L.mode].straight;
      L.stations.forEach(function (id) { var s0 = sMap.get(id); if (s0 && to.indexOf(id) < 0 && distM(state, s0, r.spot) <= (air ? 25000 : r.r)) to.push(id); });
    });
    var nm = r.place || r.dbName;
    if (!to.length) return { done: false, text: 'No ' + (r.ground ? 'ground ' : '') + 'stop near ' + nm + ' yet' };
    var tm = S.networkTimes(state, from, r.ground), best = Infinity;
    to.forEach(function (id) { if (tm.has(id)) best = Math.min(best, tm.get(id)); });
    if (best === Infinity) return { done: false, text: nm + ' has a stop, but it is not joined to ' + r.town + (r.ground ? ' on the ground' : '') };
    var h = Math.floor(best / 60) + ' h ' + Math.round(best % 60) + ' min';
    if (r.limit && best > r.limit) return { done: false, text: 'Joined, but the quickest trip is ' + h + ' (needs ' + Math.round(r.limit / 60 * 10) / 10 + ' h or less)' };
    return { done: true, text: 'Joined: ' + h + ' stop to stop' };
  }
  function reqCityGroups(state, r, groups) {
    // v100: the town's network = its stops away from the request (new stops at the marker often get the same town name, e.g. La Giustiniana is in Rome)
    var awayM = r.type === 'area' || r.type === 'poi' ? 800 : 2000, cityGroups = {};
    state.stations.forEach(function (s0) { if (cityKey(s0) === r.city && distM(state, s0, r.spot) > awayM) { var g = groups(s0.id); if (g !== null) cityGroups[g] = 1; } });
    return cityGroups;
  }
  /* v102: the stop nearest the marker that already counts as the town's network (any stop joined to it, whatever its own town:
     Aéroport CDG is in Tremblay-en-France but joined to Paris by RER B). The map's "nearest" ring used to look at stops named after the town only. */
  function reqNearest(state, r, groups) {
    if (r.type === 'link' || r.type === 'fresh' || r.type === 'feeder') return null;
    if (r.type === 'ferry') return { stop: { x: r.from.x, y: r.from.y, name: r.fromName || r.town }, m: distM(state, r.from, r.spot) };
    if (r.type === 'stlink') { var sb = S.stationMap(state).get(r.toId); return sb ? { stop: sb, m: distM(state, sb, r.spot) } : null; }
    if (r.type === 'twin') { var bt = null, bdt = Infinity; state.stations.forEach(function (s0) { if (cityKey(s0) === r.city) { var dd = distM(state, s0, r.spot); if (dd < bdt) { bdt = dd; bt = s0; } } }); return bt ? { stop: bt, m: bdt } : null; }
    groups = r.type === 'airport' ? netGroups(state, true) : groups || netGroups(state);   // v104: an airport must be joined on the ground
    var cityGroups = reqCityGroups(state, r, groups), sMap = S.stationMap(state), best = null, bd = Infinity;
    working(state).forEach(function (L) {
      L.stations.forEach(function (id) {
        var g = groups(id); if (g === null || !cityGroups[g]) return;
        var s0 = sMap.get(id); if (!s0) return;
        var d = distM(state, s0, r.spot); if (d < bd) { bd = d; best = s0; }
      });
    });
    return best ? { stop: best, m: bd } : null;
  }
  function reqProgress(state, r, groups) {
    if (r.type === 'link') return linkProgress(state, r);
    if (r.type === 'twin') return twinProgress(state, r);
    if (r.type === 'outing') {
      var on = outingRides(state, r.spot, r.r, ridesFrom(state, r.city));
      if (!on) return { done: false, text: 'No stop near ' + (r.place || 'it') + ' yet' };
      if (on === Infinity) return { done: false, text: 'There is a stop, but no way there from ' + r.town + ' yet' };
      return { done: on <= 2, text: on === 1 ? 'Direct from ' + r.town : 'Now ' + (on - 1) + (on === 2 ? ' change' : ' changes') + ' from ' + r.town + (on > 2 ? ', needs 1 or none' : '') };
    }
    if (r.type === 'ferry') {
      var fl = ferryLine(state, r);
      if (!fl) return { done: false, text: 'No ferry of yours on this route yet' };
      var fg = netGroups(state), ok2 = false, cg = {};
      state.stations.forEach(function (s0) { if (cityKey(s0) === r.city) { var g = fg(s0.id); if (g !== null) cg[g] = 1; } });
      fl.stations.forEach(function (id) { if (cg[fg(id)]) ok2 = true; });
      return ok2 ? { done: true, text: 'The ferry runs' } : { done: false, text: 'A ferry runs, but it is not joined to ' + r.town + '\'s network yet' };
    }
    if (r.type === 'stlink') {
      var gs = netGroups(state, true), ga = gs(r.stopId), gb = gs(r.toId);
      if (ga === null || gb === null) return { done: false, text: (ga === null ? r.place : r.toName) + ' is not on a working ground line' };
      return ga === gb ? { done: true, text: 'Joined' } : { done: false, text: 'Not joined yet' };
    }
    if (r.type === 'feeder') {
      var md = stopModes(state);
      if (!md[r.stopId]) return { done: false, text: 'The stop is not on a working line' };
      return hasLocal(state, r.stopId, md) ? { done: true, text: 'A local line serves it' } : { done: false, text: 'No local line there yet' };
    }
    if (r.type === 'fresh') { var nf = freshCount(state, r); return nf >= r.need ? { done: true, text: r.town + ' has its first lines' } : { done: false, text: nf + ' of ' + r.need + ' stops within ' + Math.round(r.r / 1000) + ' km' }; }
    var sMap = S.stationMap(state), near = [];
    if (r.type === 'airport' && r.airId !== undefined) { var ap0 = sMap.get(r.airId); if (ap0) r.spot = { x: ap0.x, y: ap0.y }; }   // v157: the request follows its airport stop if it was moved (Move, or a real-stop lookup)
    groups = r.type === 'airport' ? netGroups(state, true) : groups || netGroups(state);
    var cityGroups = reqCityGroups(state, r, groups);
    working(state).forEach(function (L) { L.stations.forEach(function (id) { var s0 = sMap.get(id); if (s0 && distM(state, s0, r.spot) <= r.r && near.indexOf(s0) < 0) near.push(s0); }); });
    if (!near.length) return { done: false, text: r.type === 'airport' ? 'The airport stop is gone' : 'No stop near the marker yet' };
    var ok = near.some(function (s0) { return cityGroups[groups(s0.id)]; });
    if (r.type === 'airport') return ok ? { done: true, text: 'Joined to ' + r.town + ' on the ground' } : { done: false, text: 'Not joined to ' + r.town + ' on the ground yet' };
    return ok ? { done: true, text: 'Connected to ' + r.town } : { done: false, text: 'There is a stop, but it is not joined to ' + r.town + '\'s network yet' };
  }
  function checkRequests(state) {
    var R = ensureReq(state), out = [], groups = null, keep = [];
    R.active.forEach(function (r) {
      if (r.type === 'ferry' && r.from && normName(r.fromName) === normName(r.place)) {   // v179: asked before, with one name for both ends
        var fr = (state.ferries || []).filter(function (f) { return f.id === r.ferryId; })[0];
        if (fr) { var nn = ferryNames(state, fr, distM(state, fr.a, r.spot) < distM(state, fr.b, r.spot), r.from, r.spot, r.town); r.fromName = nn[0]; r.place = nn[1]; }
      }
      groups = groups || netGroups(state);
      var p = reqProgress(state, r, groups);
      if (!p.done && r.type === 'town' && !r.v) {   // v95: requests made before the check above are looked at once; a wrong one is withdrawn with no penalty
        r.v = 1;
        var sMap0 = S.stationMap(state), on0 = {}, cities0 = {}, all0 = [];
        working(state).forEach(function (L) { if (L.vehicles > 0) L.stations.forEach(function (id) { on0[id] = 1; }); });
        Object.keys(on0).forEach(function (id) { var s0 = sMap0.get(+id); if (!s0) return; all0.push(s0); var k = cityKey(s0); if (k) (cities0[k] = cities0[k] || { key: k, stops: [] }).stops.push(s0); });
        if (cities0[r.city] && partOfBigger(state, r.spot, cities0[r.city], all0, cities0)) { logReq(state, r, 'withdrawn'); out.push({ type: 'reqWithdrawn', req: r }); return; }
      }
      if (p.done) { state.balance += r.reward; setMood(state, r.city, r.type === 'link' ? 20 : 15); if ((r.type === 'link' || r.type === 'border') && r.place && r.ccB) setMood(state, r.ccB + '|' + r.place, 20); if (r.type === 'twin' && r.cityB) setMood(state, r.cityB, 15); R.done++; logReq(state, r, 'done'); out.push({ type: 'reqDone', req: r }); return; }
      if (state.day > r.deadline) { setMood(state, r.city, -10); R.missed++; logReq(state, r, 'missed'); out.push({ type: 'reqMissed', req: r }); return; }
      keep.push(r);
    });
    R.active = keep;
    if (R.nextLink === undefined) R.nextLink = state.day + 10;
    if (PLACES && state.day >= R.nextLink && !R.active.some(function (q) { return q.type === 'link'; })) {   // v99: at most one big contract at a time
      var lk = makeLink(state);
      if (lk) { R.active.push(lk); out.push({ type: 'reqNew', req: lk }); R.nextLink = state.day + 25 + Math.floor(rnd(state) * 15); }
      else R.nextLink = state.day + 10;
    }
    if (R.active.filter(function (q) { return q.type !== 'link'; }).length < 2 && state.day >= R.next) {
      var nr = makeRequest(state);
      if (nr) { R.active.push(nr); out.push({ type: 'reqNew', req: nr }); R.next = state.day + 12 + Math.floor(rnd(state) * 10); }
      else R.next = state.day + 5;
    }
    return out.concat(checkJourney(state));
  }
  function declineRequest(state, id) {
    var R = ensureReq(state), r = R.active.filter(function (q) { return q.id === id; })[0];
    if (!r) return null;
    R.active = R.active.filter(function (q) { return q.id !== id; }); setMood(state, r.city, -5); R.declined = (R.declined || 0) + 1; logReq(state, r, 'declined');
    return r;
  }

  var checkGoals = check;
  check = function (state) { var out = checkGoals(state); out = out.concat(checkRequests(state)); out = out.concat(checkAch(state, LAST_M)); LAST_M = null; return out; };

  /* v166: the same daily check in steps, for the page: call the function it returns once per slice of time until it says true; what happened is added to out. */
  function checkSteps(state, out) {
    var at = 0, ach = null;
    return function () {
      if (at === 0) { Array.prototype.push.apply(out, checkGoals(state)); if (LAST_M) keepView(state, LAST_M); at = 1; return false; }
      if (at === 1) { Array.prototype.push.apply(out, checkRequests(state)); ach = achSteps(state, LAST_M); LAST_M = null; at = 2; return false; }
      return ach.next(out);
    };
  }

  S.setHooks({ fx: fx, events: eventsDaily, goals: check });

  var api = {
    seasonDemands: SEASONS.map(function (s) { return s.demand; }), ensure: ensureGoals, renameCity: renameCity, check: function (s) { return check(s); }, checkSteps: checkSteps, reqView: reqView, viewMetrics: viewMetrics, achCount: achCount, achList: achList, ACH_GROUPS: GROUPS, checkAch: checkAch, skip: skip, progress: progress, metrics: metrics, fx: fx, seasonOf: seasonOf, SEASONS: SEASONS,
    activeEvents: activeEvents, ensureReq: ensureReq, reqProgress: reqProgress, reqNearest: reqNearest, SPOT_M: SPOT_M, RETIRE_DAYS: RETIRE_DAYS, LM_M: LM_M, tourView: tourView, contOf: contOf, WONDERS: WONDERS, FAMOUS: FAMOUS, famousTowns: famousTowns, makeGoal: makeGoal, goalDays: goalDays, corridorLegs: corridorLegs, firstOpenLeg: firstOpenLeg, capitalsJoined: capitalsJoined, journeyStep: journeyStep, journeyName: journeyName, abandonJourney: abandonJourney, makeJourney: makeJourney, checkJourney: checkJourney, POI_KINDS: POI_KINDS, netGroups: netGroups, setPlaces: setPlaces, makeLink: makeLink, declineRequest: declineRequest, moodOf: moodOf, makeRequest: makeRequest, checkRequests: checkRequests, spawnEvent: spawnEvent, EVENT_TYPES: EVENT_TYPES, goalDesc: goalDesc, GOAL_TYPES: Object.keys(MAKERS), makeGoal: function (state, key) { return makeGoal(state, key, metrics(state)); }, YEAR: YEAR
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TGGoals = api;
})(typeof window !== 'undefined' ? window : globalThis);
