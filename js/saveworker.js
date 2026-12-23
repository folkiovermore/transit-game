/* v152: turns the game into the text that is saved, away from the screen. With 635,000 blocks this is about 25 MB and took half a second
 * on the page, which froze the map at every save. game.js sends the state without its blocks and landmarks (head), the blocks packed as
 * x, y, pop, jobs, cap, jcap in one Float64Array (NaN = no ceiling yet), the landmark ids of blocks that have one (lm: [index, id, ...])
 * and the landmarks; this builds exactly what packData in game.js builds and sends back the text. */
/* v166: and writes it to storage from here too, with now and then an older copy (snapDay = its day), the same way storeRaw and writeSnapshot
 * in game.js do. If this browser cannot store from a worker, the text goes back and game.js stores it. */
/* global importScripts, TGStore */
try { importScripts('storage.js'); } catch (e) { /* the page stores it */ }
var chain = Promise.resolve();   // one save at a time, in order
function store(raw, snapDay) {
  var St = self.TGStore; if (!St) return Promise.resolve(false);
  return St.backend().then(function (b) {
    if (b !== 'idb') return false;
    return St.put('main', raw).then(function (ok) {
      if (!ok || snapDay === null || snapDay === undefined) return ok;
      return St.get('snapmeta').then(function (m) {
        var meta; try { meta = m ? JSON.parse(m) : { n: 0, list: [] }; } catch (e) { meta = { n: 0, list: [] }; }
        var slot = 'snap' + (meta.n % 3);
        return St.put(slot, raw).then(function (ok2) {
          if (!ok2) return true;
          meta.list = meta.list.filter(function (e) { return e.slot !== slot; });
          meta.list.push({ slot: slot, day: snapDay, at: Date.now() }); meta.n += 1;
          return St.put('snapmeta', JSON.stringify(meta)).then(function () { return true; });
        });
      });
    });
  }).catch(function () { return false; });
}
self.onmessage = function (ev) {
  var d = ev.data;
  try {
    var head = d.head, st = head.state, a = d.blocks, n = a.length / 6, lmOf = {}, i;
    function r1(v) { return Math.round(v * 10) / 10; }
    for (i = 0; i < d.lm.length; i += 2) lmOf[d.lm[i]] = d.lm[i + 1];
    var bk = new Array(n);
    for (i = 0; i < n; i++) {
      var o = i * 6, cap = a[o + 4], jcap = a[o + 5];
      var e = [r1(a[o]), r1(a[o + 1]), r1(a[o + 2]), r1(a[o + 3]), cap !== cap ? null : Math.round(cap), jcap !== jcap ? null : Math.round(jcap)];
      if (lmOf[i] !== undefined) e.push(lmOf[i]);
      bk[i] = e;
    }
    st.pk = 1; st.bk = bk;
    if (d.landmarks) st.lk = d.landmarks.map(function (l) { return [l.id, l.name, l.kind, r1(l.x), r1(l.y)]; });
    var raw = JSON.stringify(head); d = { seq: d.seq, snapDay: d.snapDay };
    chain = chain.then(function () { return store(raw, d.snapDay); }).then(function (ok) { self.postMessage(ok ? { seq: d.seq, stored: true } : { seq: d.seq, raw: raw }); });
  } catch (e) {
    self.postMessage({ seq: d.seq, error: String((e && e.message) || e) });
  }
};
