const CACHE_NAME = 'harcript-v3.2-price-guard-v1';
const STATIC_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './js/quant.js?v=3.2&r=6',
  './js/chart.js?v=3.2&r=6',
  './js/app.js?v=3.2&r=6'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Never cache live market API, proxy servers, or Gemini API calls
  if (
    url.hostname.includes('binance.com') ||
    url.hostname.includes('binance.vision') ||
    url.hostname.includes('workers.dev') ||
    url.hostname.includes('onrender.com') ||
    url.hostname.includes('koyeb.app') ||
    url.hostname.includes('fly.dev') ||
    url.hostname.includes('railway.app') ||
    url.hostname.includes('vercel.app') ||
    url.hostname.includes('generativelanguage.googleapis.com')
  ) {
    event.respondWith(
      fetch(req).catch(() => new Response(JSON.stringify({ error: 'Offline' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      }))
    );
    return;
  }

  // Same-origin static assets: network-first bypassing HTTP disk cache so updates stay atomic
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
    );
  }
});
