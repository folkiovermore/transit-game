/* Turns OpenStreetMap land use and points of interest into "blocks" of homes and jobs.
 * The world is cut into chunks of about 9 km. Each chunk is loaded on its own when the player looks at it.
 * Pure functions, no DOM and no network: game.js does the fetching. */
(function (root) {
  'use strict';

  var CFG = {
    startRadiusM: 3500,            // the area around the start point that is used to calibrate how many people the game shows
    targetPop: 14000,              // ...so that this area holds about this many residents...
    targetJobs: 9000,              // ...and this many jobs. Every other place then uses the same scale.
    defaultScale: 0.15,            // used when calibration is not possible
    chunkDeg: 0.08,                // chunk height in degrees of latitude (about 9 km)
    maxCells: 450,                 // per chunk
    cellSizesM: [300, 400, 550, 800],
    sampleM: 100,                  // spacing used to spread a land use area over the map
    popPerM2: 0.011,               // residents per m2 of residential land use
    jobsPerM2: { commercial: 0.015, retail: 0.012, industrial: 0.004 },
    apartmentPop: 45,              // residents per mapped apartment building
    office: 8, shop: 4,
    amenityJobs: { school: 30, college: 60, university: 120, hospital: 150 }
  };

  /* ---------- chunks ---------- */
  function rowLngStep(row) {
    var latMid = (row + 0.5) * CFG.chunkDeg;
    var c = Math.max(0.05, Math.cos(Math.min(85, Math.abs(latMid)) * Math.PI / 180));
    return Math.round(CFG.chunkDeg / c * 100) / 100;
  }
  function chunkAt(lat, lng) {
    var row = Math.floor(lat / CFG.chunkDeg), step = rowLngStep(row), col = Math.floor(lng / step);
    return row + ':' + col;
  }
  function chunkBox(key) {
    var p = key.split(':'), row = +p[0], col = +p[1], step = rowLngStep(row);
    return { s: row * CFG.chunkDeg, n: (row + 1) * CFG.chunkDeg, w: col * step, e: (col + 1) * step };
  }
  /* All chunks that touch a lat/lng box. v152: max, if given, stops early and returns null once there would be more than that many
     (zoomed out to the whole world the view holds millions, and the map only wanted to know there were more than 40). */
  function chunksIn(box, max) {
    var out = [], r0 = Math.floor(box.s / CFG.chunkDeg), r1 = Math.floor(box.n / CFG.chunkDeg);
    if (max !== undefined && r1 - r0 + 1 > max) return null;
    for (var r = r0; r <= r1; r++) {
      if (max !== undefined) { var st0 = rowLngStep(r); if (out.length + Math.floor(box.e / st0) - Math.floor(box.w / st0) + 1 > max) return null; }
      var step = rowLngStep(r), c0 = Math.floor(box.w / step), c1 = Math.floor(box.e / step);
      for (var c = c0; c <= c1; c++) out.push(r + ':' + c);
    }
    return out;
  }
  function unionBox(keys) {
    var u = null;
    keys.forEach(function (k) {
      var b = chunkBox(k);
      u = u ? { s: Math.min(u.s, b.s), n: Math.max(u.n, b.n), w: Math.min(u.w, b.w), e: Math.max(u.e, b.e) } : b;
    });
    return u;
  }
  function bboxFor(lat, lng, radiusM) {
    var dLat = radiusM / 111320, dLng = radiusM / (111320 * Math.cos(lat * Math.PI / 180));
    return { s: lat - dLat, n: lat + dLat, w: lng - dLng, e: lng + dLng };
  }

  /* Overpass QL: land use outlines with geometry, then points and buildings as centres. */
  function buildQuery(b, timeoutSec) {
    var box = '(' + [b.s, b.w, b.n, b.e].map(function (v) { return v.toFixed(5); }).join(',') + ')';
    return '[out:json][timeout:' + (timeoutSec || 90) + '];\n' +
      '(way["landuse"~"^(residential|commercial|retail|industrial)$"]' + box + ';);\n' +
      'out geom;\n' +
      '(node["office"]' + box + ';node["shop"]' + box + ';' +
      'nwr["amenity"~"^(school|college|university|hospital)$"]' + box + ';' +
      'way["building"="apartments"]' + box + ';);\n' +
      'out center;';
  }

  /* ---------- geometry ---------- */
  function polyArea(pts) {
    var a = 0;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
    return Math.abs(a / 2);
  }
  function inPoly(x, y, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (((pts[i].y > y) !== (pts[j].y > y)) && (x < (pts[j].x - pts[i].x) * (y - pts[i].y) / (pts[j].y - pts[i].y) + pts[i].x)) inside = !inside;
    }
    return inside;
  }

  /* v181: the same projection as the map's (Leaflet, spherical Mercator), for the worker: size = world width in game px, cx and cy = the start centre */
  function projector(size, cx, cy) {
    var R = 6378137, d = Math.PI / 180, a = 0.5 / (Math.PI * R), top = 85.0511287798;
    return function (la, lo) {
      var sin = Math.sin(Math.max(Math.min(top, la), -top) * d);
      return { x: size * (a * (R * lo * d) + 0.5) - cx, y: size * (-a * (R * Math.log((1 + sin) / (1 - sin)) / 2) + 0.5) - cy };
    };
  }

  /* Every home and job in the data as a list of weighted points {x, y, pop, jobs}, in game pixels. */
  function collectSamples(elements, proj, mpp) {
    var samples = [];
    (elements || []).forEach(function (el) {
      if (el.packed) { for (var pi = 0, P = el.packed; pi < P.length; pi += 4) samples.push({ x: P[pi], y: P[pi + 1], pop: P[pi + 2], jobs: P[pi + 3] }); return; }   // v181: already worked out by areaworker.js
      var t = el.tags || {};
      if (el.geometry && t.landuse) {
        var pts = el.geometry.map(function (g) { return proj(g.lat, g.lon); });
        if (pts.length < 3) return;
        var isPop = t.landuse === 'residential';
        var perM2 = isPop ? CFG.popPerM2 : CFG.jobsPerM2[t.landuse];
        if (!perM2) return;
        var total = polyArea(pts) * mpp * mpp * perM2;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        pts.forEach(function (p) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
        var step = Math.max(CFG.sampleM / mpp, Math.sqrt((maxX - minX) * (maxY - minY) / 1500));
        var found = [];
        for (var x = minX + step / 2; x < maxX; x += step) for (var y = minY + step / 2; y < maxY; y += step) {
          if (inPoly(x, y, pts)) found.push({ x: x, y: y });
        }
        if (!found.length) {
          var cx = 0, cy = 0;
          pts.forEach(function (p) { cx += p.x; cy += p.y; });
          found.push({ x: cx / pts.length, y: cy / pts.length });
        }
        found.forEach(function (f) { samples.push({ x: f.x, y: f.y, pop: isPop ? total / found.length : 0, jobs: isPop ? 0 : total / found.length }); });
        return;
      }
      var lat = el.lat !== undefined ? el.lat : el.center && el.center.lat;
      var lon = el.lon !== undefined ? el.lon : el.center && el.center.lon;
      if (lat === undefined || lon === undefined) return;
      var p = proj(lat, lon), pop = 0, jobs = 0;
      if (t.building === 'apartments') pop = CFG.apartmentPop;
      else if (t.amenity && CFG.amenityJobs[t.amenity]) jobs = CFG.amenityJobs[t.amenity];
      else if (t.office) jobs = CFG.office;
      else if (t.shop) jobs = CFG.shop;
      if (pop || jobs) samples.push({ x: p.x, y: p.y, pop: pop, jobs: jobs });
    });
    return samples;
  }

  /* How strongly to scale raw numbers so the area around the start point holds about targetPop and targetJobs.
   * Returns null when there is not enough data (no homes or no jobs mapped). */
  function calibrate(elements, proj, mpp, radiusM) {
    var maxR = (radiusM || CFG.startRadiusM) / mpp, pop = 0, jobs = 0;
    collectSamples(elements, proj, mpp).forEach(function (s) {
      if (Math.hypot(s.x, s.y) <= maxR) { pop += s.pop; jobs += s.jobs; }
    });
    if (pop < 1 || jobs < 1) return null;
    return { popScale: CFG.targetPop / pop, jobScale: CFG.targetJobs / jobs, rawPop: Math.round(pop), rawJobs: Math.round(jobs) };
  }

  /* Blocks for the samples that fall inside bounds {x0,y0,x1,y1} (game pixels). May return an empty list. */
  function buildChunkBlocks(elements, proj, mpp, bounds, scales) {
    var ps = scales && scales.popScale || CFG.defaultScale, js = scales && scales.jobScale || CFG.defaultScale;
    var samples = collectSamples(elements, proj, mpp).filter(function (s) {
      return s.x >= bounds.x0 && s.x < bounds.x1 && s.y >= bounds.y0 && s.y < bounds.y1;
    });
    if (!samples.length) return [];
    var blocks = [];
    for (var ci = 0; ci < CFG.cellSizesM.length; ci++) {
      var cellPx = CFG.cellSizesM[ci] / mpp, cells = new Map();
      samples.forEach(function (s) {
        var key = Math.floor(s.x / cellPx) + ',' + Math.floor(s.y / cellPx);
        var c = cells.get(key);
        if (!c) { c = { pop: 0, jobs: 0, wx: 0, wy: 0, w: 0 }; cells.set(key, c); }
        var w = s.pop * ps + s.jobs * js;
        c.pop += s.pop; c.jobs += s.jobs; c.wx += s.x * w; c.wy += s.y * w; c.w += w;
      });
      blocks = [];
      cells.forEach(function (c) {
        var pop = c.pop * ps, jobs = c.jobs * js;
        if (pop + jobs < 6 || c.w <= 0) return;
        blocks.push({ x: c.wx / c.w, y: c.wy / c.w, pop: Math.round(pop), jobs: Math.round(jobs) });
      });
      if (blocks.length <= CFG.maxCells) break;
    }
    return blocks;
  }

  /* ---------- v73: real stops and landmarks ---------- */
  // What counts as a real stop for each mode, and how far from the tap to look (metres).
  var STOP_TAGS = {
    bus: { r: 120, q: ['node["highway"="bus_stop"]["name"]', 'nwr["amenity"="bus_station"]["name"]'] },
    coach: { r: 300, q: ['nwr["amenity"="bus_station"]["name"]', 'node["highway"="bus_stop"]["name"]'] },
    // v90: stations are often drawn as areas (ways) rather than points, and some only carry public_transport=station (for example Rivas Vaciamadrid on Madrid's line 9), so look for both
    tram: { r: 150, q: ['node["railway"="tram_stop"]["name"]', 'node["public_transport"="stop_position"]["tram"="yes"]["name"]', 'nwr["public_transport"="station"]["tram"="yes"]["name"]'] },
    lightrail: { r: 300, q: ['nwr["railway"~"^(station|halt|tram_stop)$"]["name"]', 'nwr["public_transport"="station"]["name"]', 'node["public_transport"="stop_position"]["light_rail"="yes"]["name"]'] },
    metro: { r: 300, q: ['nwr["station"="subway"]["name"]', 'nwr["railway"~"^(station|halt)$"]["name"]', 'nwr["public_transport"="station"]["name"]', 'node["public_transport"="stop_position"]["subway"="yes"]["name"]', 'node["railway"="stop"]["name"]'] },
    rail: { r: 350, q: ['nwr["railway"~"^(station|halt)$"]["name"]', 'nwr["public_transport"="station"]["train"="yes"]["name"]', 'node["railway"="stop"]["name"]'] },
    intercity: { r: 500, q: ['nwr["railway"="station"]["name"]', 'nwr["public_transport"="station"]["train"="yes"]["name"]'] },
    ferry: { r: 600, q: ['nwr["amenity"="ferry_terminal"]["name"]', 'node["public_transport"="stop_position"]["ferry"="yes"]["name"]'] },
    hsr: { r: 800, q: ['nwr["railway"="station"]["name"]', 'nwr["public_transport"="station"]["train"="yes"]["name"]'] },
    plane: { r: 15000, q: ['nwr["aeroway"="aerodrome"]["iata"]["name"]'] },
    any: { r: 150, q: ['node["railway"~"^(station|halt|tram_stop)$"]["name"]', 'node["highway"="bus_stop"]["name"]', 'nwr["amenity"="ferry_terminal"]["name"]'] }
  };
  function stopQuery(mode, lat, lng) {
    var t = STOP_TAGS[mode] || STOP_TAGS.any, around = '(around:' + t.r + ',' + lat.toFixed(6) + ',' + lng.toFixed(6) + ')';
    // v169: airports are asked for in a square: with a circle of 15 km the North America server needed over 20 s and gave up (1.4 s with the square). pickStop leaves out the corners
    if (mode === 'plane') { var bb = bboxFor(lat, lng, t.r); around = '(' + [bb.s, bb.w, bb.n, bb.e].map(function (v) { return v.toFixed(6); }).join(',') + ')'; }
    return '[out:json][timeout:20];(' + t.q.map(function (q) { return q + around + ';'; }).join('') + ');out center tags 60;';
  }
  /* Picks the best real stop: the earlier tag groups in STOP_TAGS win, then the nearest. Returns { name, lat, lng, d } or null. */
  function pickStop(mode, els, lat, lng) {
    var t = STOP_TAGS[mode] || STOP_TAGS.any, best = null;
    function rank(tags) {
      for (var i = 0; i < t.q.length; i++) {
        var ok = t.q[i].match(/\["([^"]+)"(?:(=|~)"([^"]+)")?\]/g).every(function (part) {
          var m = part.match(/\["([^"]+)"(?:(=|~)"([^"]+)")?\]/), v = tags[m[1]];
          if (v === undefined) return false;
          if (!m[2]) return true;
          return m[2] === '=' ? v === m[3] : new RegExp(m[3]).test(v);
        });
        if (ok) return i;
      }
      return 9;
    }
    (els || []).forEach(function (e) {
      var la = e.lat !== undefined ? e.lat : e.center && e.center.lat, lo = e.lon !== undefined ? e.lon : e.center && e.center.lon;
      if (la === undefined || !e.tags || !e.tags.name) return;
      var d = Math.hypot((la - lat) * 111320, (lo - lng) * 111320 * Math.cos(lat * Math.PI / 180)), r = rank(e.tags) + (mode === 'plane' && !e.tags.icao ? 0.5 : 0);   // v86: an airport with an ICAO code wins over a nearby airfield without one
      if (mode === 'plane' && d > t.r + 3000) return;   // v169: a corner of the square (3 km more, as the middle of a big airport lies behind its edge)
      if (!best || r < best.r || (r === best.r && d < best.d)) best = { name: e.tags['name:en'] && mode === 'plane' ? e.tags['name:en'] : e.tags.name, lat: la, lng: lo, d: d, r: r, icao: e.tags.icao || '', iata: e.tags.iata || '' };
    });
    return best;
  }

  /* v74: one query for many stops at once: every tag group of the given modes inside a box. */
  function stopsBoxQuery(modes, b) {
    var box = '(' + [b.s, b.w, b.n, b.e].map(function (v) { return v.toFixed(5); }).join(',') + ')', seen = {}, parts = [];
    modes.forEach(function (m) { (STOP_TAGS[m] || STOP_TAGS.any).q.forEach(function (q) { if (!seen[q]) { seen[q] = 1; parts.push(q + box + ';'); } }); });
    return '[out:json][timeout:60];(' + parts.join('') + ');out center tags 3000;';
  }
  function waterQuery(lat, lng, r) {
    var around = '(around:' + (r || 600) + ',' + lat.toFixed(6) + ',' + lng.toFixed(6) + ')';
    return '[out:json][timeout:20];(way["natural"="coastline"]' + around + ';nwr["natural"="water"]' + around + ';way["waterway"~"^(river|canal|riverbank)$"]' + around + ';nwr["water"]' + around + ';);out ids 1;';
  }

  // Landmarks: places people travel to. w = extra visitors a day as raw jobs (the chunk job scale is applied in game.js); 0 = shown only (already counted as jobs).
  var LANDMARK = {
    stadium: { icon: '🏟', w: 400, label: 'stadium' },
    themepark: { icon: '🎢', w: 300, label: 'theme park' },
    zoo: { icon: '🦁', w: 200, label: 'zoo' },
    mall: { icon: '🛍', w: 250, label: 'shopping centre' },
    attraction: { icon: '⭐', w: 120, label: 'sight' },
    museum: { icon: '🏛', w: 100, label: 'museum' },
    university: { icon: '🎓', w: 0, label: 'university' },
    hospital: { icon: '🏥', w: 0, label: 'hospital' }
  };
  function landmarkQuery(b, timeoutSec) {
    var box = '(' + [b.s, b.w, b.n, b.e].map(function (v) { return v.toFixed(5); }).join(',') + ')';
    return '[out:json][timeout:' + (timeoutSec || 60) + '];(' +
      'nwr["leisure"="stadium"]["name"]' + box + ';' +
      'nwr["tourism"~"^(theme_park|zoo|museum)$"]["name"]' + box + ';' +
      'nwr["tourism"="attraction"]["name"]["wikipedia"]' + box + ';' +
      'nwr["shop"="mall"]["name"]' + box + ';' +
      'nwr["amenity"~"^(university|hospital)$"]["name"]' + box + ';' +
      ');out center tags 400;';
  }
  /* v107: real ferry routes (ways tagged route=ferry) with their geometry, for ferry requests */
  function ferryQuery(b, timeoutSec) {
    var box = '(' + [b.s, b.w, b.n, b.e].map(function (v) { return v.toFixed(4); }).join(',') + ')';
    return '[out:json][timeout:' + (timeoutSec || 60) + '];way["route"="ferry"]' + box + ';out tags geom;';
  }
  /* -> [{ id, name, a: { lat, lng }, b: { lat, lng }, km }]: the two ends of each route; very short ones (river crossings under 1 km) are left out */
  function parseFerries(els) {
    var out = [];
    (els || []).forEach(function (e) {
      var g = e.geometry; if (e.type !== 'way' || !g || g.length < 2) return;
      var km = 0;
      for (var i = 1; i < g.length; i++) km += Math.hypot((g[i].lat - g[i - 1].lat) * 111.2, (g[i].lon - g[i - 1].lon) * 111.2 * Math.cos(g[i].lat * Math.PI / 180));
      if (km < 1) return;
      var t = e.tags || {}, name = t.name || (t.from && t.to ? t.from + ' – ' + t.to : '');
      out.push({ id: 'w' + e.id, name: name, aName: t.from || '', bName: t.to || '', a: { lat: g[0].lat, lng: g[0].lon }, b: { lat: g[g.length - 1].lat, lng: g[g.length - 1].lon }, km: Math.round(km * 10) / 10 });
    });
    return out;
  }
  function landmarkKind(t) {
    if (t.leisure === 'stadium') return 'stadium';
    if (t.tourism === 'theme_park') return 'themepark';
    if (t.tourism === 'zoo') return 'zoo';
    if (t.tourism === 'museum') return 'museum';
    if (t.tourism === 'attraction') return 'attraction';
    if (t.shop === 'mall') return 'mall';
    if (t.amenity === 'university') return 'university';
    if (t.amenity === 'hospital') return 'hospital';
    return null;
  }
  /* -> [{ id, name, kind, lat, lng }], one per name and kind (a campus mapped in many parts is kept once). */
  function parseLandmarks(els) {
    var out = [], seen = {};
    (els || []).forEach(function (e) {
      if (!e.tags || !e.tags.name) return;
      var k = landmarkKind(e.tags); if (!k) return;
      var la = e.lat !== undefined ? e.lat : e.center && e.center.lat, lo = e.lon !== undefined ? e.lon : e.center && e.center.lon;
      if (la === undefined) return;
      var key = k + '|' + e.tags.name.toLowerCase();
      if (seen[key]) return; seen[key] = 1;
      out.push({ id: e.type[0] + e.id, name: e.tags.name, kind: k, lat: la, lng: lo });
    });
    return out;
  }

  var api = {
    STOP_TAGS: STOP_TAGS, stopQuery: stopQuery, pickStop: pickStop, stopsBoxQuery: stopsBoxQuery, waterQuery: waterQuery, LANDMARK: LANDMARK, landmarkQuery: landmarkQuery, parseLandmarks: parseLandmarks, ferryQuery: ferryQuery, parseFerries: parseFerries,
    CFG: CFG, bboxFor: bboxFor, buildQuery: buildQuery, chunkAt: chunkAt, chunkBox: chunkBox, chunksIn: chunksIn, unionBox: unionBox,
    projector: projector, collectSamples: collectSamples, calibrate: calibrate, buildChunkBlocks: buildChunkBlocks
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TGOsm = api;
})(typeof window !== 'undefined' ? window : globalThis);
