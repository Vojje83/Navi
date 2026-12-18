// Service worker: gör att appen kan installeras och öppnas även utan nät (själva appen – kartor,
// rutter och sökning kräver fortfarande internet). Egna filer hämtas först från nätet så att
// uppdateringar kommer direkt; cachen används när nätet saknas. Externa tjänster rörs inte.

const CACHE = 'navi-shell-v1';
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/app.css',
  'vendor/maplibre-gl/maplibre-gl.js',
  'vendor/maplibre-gl/maplibre-gl.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'js/main.js',
  'js/config.js',
  'js/storage.js',
  'js/geo.js',
  'js/format.js',
  'js/icons.js',
  'js/mapview.js',
  'js/routing.js',
  'js/guidance.js',
  'js/simulator.js',
  'js/gps.js',
  'js/nmea.js',
  'js/voice.js',
  'js/search.js',
  'js/overpass.js',
  'js/cameras.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error()))),
  );
});
