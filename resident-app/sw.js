/* ============================================================
   Wallu — Resident App service worker
   ------------------------------------------------------------
   Caches the app shell (HTML/CSS/JS/icons) so the app itself still opens —
   Home screen, hold-to-send button included — even with zero network at
   all, not just "no data plan". This is the foundation the low-connectivity
   fallback (SMS/USSD, see js/app.js "CONNECTIVITY & SMS/USSD FALLBACK")
   builds on: an app that can't even open is no use offering an SMS
   fallback. Cross-origin requests (Google Fonts, Leaflet CDN, map tiles)
   are left to the network as-is — those degrade gracefully on their own
   (see README) and aren't required for the shell to be usable.
   ============================================================ */
const CACHE = 'wallu-resident-shell-v1';
const SHELL_FILES = [
  './',
  './index.html',
  './css/style.css',
  './js/app.js',
  './manifest.json',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return; // let cross-origin requests pass through untouched

  // Cache-first, with a background refresh — the shell must render instantly
  // and offline; a stale cached copy for a few minutes is a fine trade-off.
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(res => {
        if (res && res.ok) caches.open(CACHE).then(cache => cache.put(req, res.clone()));
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
