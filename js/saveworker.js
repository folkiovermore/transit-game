/* v152: turns the game into the text that is saved, away from the screen. With 635,000 blocks this is about 25 MB and took half a second
 * on the page, which froze the map at every save. game.js sends the state without its blocks and landmarks (head), the blocks packed as
 * x, y, pop, jobs, cap, jcap in one Float64Array (NaN = no ceiling yet), the landmark ids of blocks that have one (lm: [index, id, ...])
 * and the landmarks; this builds exactly what packData in game.js builds and sends back the text. */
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
    self.postMessage({ seq: d.seq, raw: JSON.stringify(head) });
  } catch (e) {
    self.postMessage({ seq: d.seq, error: String((e && e.message) || e) });
  }
};
