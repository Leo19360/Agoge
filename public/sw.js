/* AGOGE - Service worker : l'application s'ouvre même sans réseau.
   Les données de l'API ne passent pas ici, elles sont gérées par js/api.js. */
const CACHE_NAME = 'agoge-v9';
const ASSETS = [
  '/',
  '/manifest.json',
  '/css/style.css',
  '/icons/mark.png',
  '/icons/favicon.png',
  '/icons/icon-192.png',
  '/fonts/barlow-latin-400-normal.woff2',
  '/fonts/barlow-latin-500-normal.woff2',
  '/fonts/barlow-latin-600-normal.woff2',
  '/fonts/barlow-latin-700-normal.woff2',
  '/fonts/barlow-condensed-latin-600-normal.woff2',
  '/fonts/barlow-condensed-latin-700-normal.woff2',
  '/fonts/cinzel-latin-700-normal.woff2',
  '/fonts/big-shoulders-stencil-text-latin-700-normal.woff2',
  '/js/theme.js',
  '/js/icons.js',
  '/js/ui.js',
  '/js/db.js',
  '/js/api.js',
  '/js/charts.js',
  '/js/components/calorieCalculator.js',
  '/js/components/foodPicker.js',
  '/js/pages/home.js',
  '/js/pages/sessions.js',
  '/js/pages/nutrition.js',
  '/js/pages/body.js',
  '/js/pages/profile.js',
  '/js/app.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Réseau d'abord pour toujours servir la dernière version, copie locale en secours
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const key = request.mode === 'navigate' ? '/' : request;
    try {
      const response = await fetch(request);
      if (response.ok) cache.put(key, response.clone());
      return response;
    } catch (e) {
      return (await cache.match(key)) || Response.error();
    }
  })());
});
