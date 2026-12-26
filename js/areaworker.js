/* v181: reads the map servers' answers (1 to 5 MB each) away from the page and turns them into weighted points of homes and jobs.
   In: { id, buf, cx, cy, size, mpp }. Out: { id, n: elements in the answer, remark, pts: Float64Array of x, y, pop, jobs } or { id, bad: start of an answer that is not JSON } or { id, fail }. */
/* global importScripts, TGOsm */
importScripts('osm.js');
self.onmessage = function (e) {
  var m = e.data, txt, json;
  try {
    txt = new TextDecoder().decode(m.buf);
    try { json = JSON.parse(txt); } catch (x) { self.postMessage({ id: m.id, bad: txt.slice(0, 4000) }); return; }
    var s = TGOsm.collectSamples(json.elements, TGOsm.projector(m.size, m.cx, m.cy), m.mpp), a = new Float64Array(s.length * 4);
    for (var i = 0; i < s.length; i++) { a[i * 4] = s[i].x; a[i * 4 + 1] = s[i].y; a[i * 4 + 2] = s[i].pop; a[i * 4 + 3] = s[i].jobs; }
    self.postMessage({ id: m.id, n: json.elements ? json.elements.length : -1, remark: json.remark ? String(json.remark) : '', pts: a }, [a.buffer]);
  } catch (x) { self.postMessage({ id: m.id, fail: true }); }
};
