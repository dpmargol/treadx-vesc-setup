// Offline support. Network-first so a new deploy is picked up straight away;
// the cache is only used when there is no signal (e.g. in a barn or field).
const CACHE = 'treadx-setup-v10';
const SHELL = [
  './',
  'index.html',
  'css/app.css',
  'js/app.js',
  'js/vesc/packet.js',
  'js/vesc/commands.js',
  'js/vesc/client.js',
  'js/vesc/config.js',
  'js/vesc/layouts.js',
  'js/profiles.js',
  'js/setup.js',
  'js/transport/ble-web.js',
  'js/transport/demo.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })),
  );
});
