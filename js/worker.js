/* v75: runs the daily calculation (computeNetwork) away from the screen, so a big world never freezes the map.
 * game.js sends a slim copy of the state (everything except the big lists it does not need). v183: the homes and jobs are kept here between
 * calculations. In: all: every block, or add: only the ones added since, both packed as x, y, pop, jobs, cap, jcap (NaN = none yet) in one
 * Float64Array; grow: let them grow a day first, exactly as the page does with its own copy (same seed). Out: the stats, and after growing the
 * sum of all homes and jobs, so the page can tell that both copies are still the same. */
/* global importScripts, TGSim */
importScripts('sim.js', 'goals.js');
var kept = [], keptServed = null;
self.onmessage = function (ev) {
  var d = ev.data, st = d.state, a = d.all || d.add;
  if (d.plan) {   // v188: Fix line, on the homes and jobs kept here
    st.blocks = kept;
    try { self.postMessage({ plan: d.plan, res: TGSim.planLine(st, d.line, d.demands) }); } catch (e) { self.postMessage({ plan: d.plan, error: String((e && e.message) || e) }); }
    return;
  }
  if (d.all) { kept = []; keptServed = null; }
  for (var i = 0; i < a.length; i += 6) {
    kept.push({ x: a[i], y: a[i + 1], pop: a[i + 2], jobs: a[i + 3], cap: a[i + 4] === a[i + 4] ? a[i + 4] : undefined, jcap: a[i + 5] === a[i + 5] ? a[i + 5] : undefined });
  }
  st.blocks = kept;
  try {
    var t0 = Date.now(), sum;
    if (d.grow) { var g = TGSim.growSteps(st, keptServed); g.step(0, g.n); g.end(); sum = g.sum(); }
    var stats = TGSim.computeNetwork(st);
    keptServed = stats._served || null;
    var served = keptServed ? keptServed.slice() : null;   // v127: which blocks have a stop in reach (a copy, so the worker keeps its own)
    self.postMessage({ seq: d.seq, stats: stats, ms: Date.now() - t0, served: served, sum: sum }, served ? [served.buffer] : []);
  } catch (e) {
    self.postMessage({ seq: d.seq, error: String((e && e.message) || e) });
  }
};
