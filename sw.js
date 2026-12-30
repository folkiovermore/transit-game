/* Caches the game itself so it opens fast and can be installed. Map tiles always come from the network. */
const CACHE = 'transit-game-v195';
const FILES = ['./', 'index.html', 'style.css', 'manifest.webmanifest', 'js/storage.js', 'js/routing.js', 'js/sim.js', 'js/goals.js', 'js/osm.js', 'js/game.js', 'js/worker.js', 'js/saveworker.js', 'js/poster.js', 'js/tileworker.js', 'js/areaworker.js', 'data/cities.json',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/flags/TwemojiCountryFlags.woff2', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // v195: only good answers are kept; when the site answers with an error, the copy that works is used
    fetch(req).then((res) => {
      if (res.status >= 500) return caches.match(req).then((c) => c || res);
      if (res.ok && res.status === 200) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(req))
  );
});
