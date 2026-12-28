/* v177: fetches a street-map tile and darkens it once, away from the page, so the graphics chip only has to show ordinary pictures.
   In: { id, url, filter } or { id, drop: true }. Out: { id, blob } or { id, fail: true }. */
var going = {};
self.onmessage = function (e) {
  var m = e.data;
  if (m.drop) { if (going[m.id]) { going[m.id].abort(); delete going[m.id]; } return; }
  var stop = going[m.id] = new AbortController();
  setTimeout(function () { if (going[m.id] === stop) stop.abort(); }, 20000);   // v190: one that hangs counts as failed, so it is asked for again
  fetch(m.url, { mode: 'cors', credentials: 'omit', signal: stop.signal }).then(function (r) {
    if (!r.ok) throw new Error('tile ' + r.status);
    return r.blob();
  }).then(createImageBitmap).then(function (pic) {
    if (!going[m.id]) return null;
    var c = new OffscreenCanvas(pic.width, pic.height), g = c.getContext('2d', { willReadFrequently: true });
    g.filter = m.filter; g.drawImage(pic, 0, 0); pic.close();
    return c.convertToBlob({ type: 'image/png' });
  }).then(function (blob) { if (blob && going[m.id]) self.postMessage({ id: m.id, blob: blob }); delete going[m.id]; })
    .catch(function () { if (going[m.id]) self.postMessage({ id: m.id, fail: true }); delete going[m.id]; });
};
