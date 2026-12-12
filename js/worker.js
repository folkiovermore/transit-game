/* v75: runs the daily calculation (computeNetwork) away from the screen, so a big world never freezes the map.
 * game.js sends a slim copy of the state (everything except the big lists it does not need) with the homes and jobs
 * packed as x, y, pop, jobs in one Float64Array; this sends back the stats. */
/* global importScripts, TGSim */
importScripts('sim.js', 'goals.js');
self.onmessage = function (ev) {
  var d = ev.data, st = d.state, a = d.blocks, n = a.length / 4, blocks = new Array(n);
  for (var i = 0; i < n; i++) blocks[i] = { x: a[i * 4], y: a[i * 4 + 1], pop: a[i * 4 + 2], jobs: a[i * 4 + 3] };
  st.blocks = blocks;
  try {
    var t0 = Date.now(), stats = TGSim.computeNetwork(st);
    var served = stats._served ? stats._served.slice() : null;   // v127: which blocks have a stop in reach (a copy, so the worker keeps its own)
    self.postMessage({ seq: d.seq, stats: stats, ms: Date.now() - t0, served: served }, served ? [served.buffer] : []);
  } catch (e) {
    self.postMessage({ seq: d.seq, error: String((e && e.message) || e) });
  }
};
