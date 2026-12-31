/* AGOGE - Service worker : l'application s'ouvre même sans réseau.
   Les données de l'API ne passent pas ici, elles sont gérées par js/api.js. */
const CACHE_NAME = 'agoge-v21';
const ASSETS = [
  '/',
  '/manifest.json',
  '/css/style.css',
  '/icons/mark-head.svg',
  '/icons/mark-crest.svg',
  '/icons/wordmark.svg',
  '/icons/favicon.png',
  '/icons/favicon.svg',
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
  '/js/chatCrypto.js',
  '/js/components/chatKeys.js',
  '/js/components/calorieCalculator.js',
  '/js/components/foodPicker.js',
  '/js/components/programParser.js',
  '/js/components/reminders.js',
  '/js/pages/home.js',
  '/js/pages/sessions.js',
  '/js/pages/nutrition.js',
  '/js/pages/body.js',
  '/js/pages/profile.js',
  '/js/pages/coach.js',
  '/js/pages/welcome.js',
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

// Cloudflare dit au navigateur de garder chaque fichier 4 heures. On demande donc au serveur si le fichier a changé
// (« no-cache »), et on retire ce délai de la réponse. Sinon, une mise à jour mélange la nouvelle page et d'anciens scripts.
function fresh(response) {
  const headers = new Headers(response.headers);
  headers.set('Cache-Control', 'no-cache');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Réseau d'abord pour toujours servir la dernière version, copie locale en secours
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const key = request.mode === 'navigate' ? '/' : request;
    try {
      const response = await fetch(request, { cache: 'no-cache' });
      if (!response.ok) return response;
      cache.put(key, response.clone());
      return fresh(response);
    } catch (e) {
      return (await cache.match(key)) || Response.error();
    }
  })());
});

// Rappels envoyés par le serveur (server/push.js)
self.addEventListener('push', (event) => {
  const { title = 'Agoge', body = '', url = '/', tag } = event.data ? event.data.json() : {};
  event.waitUntil(self.registration.showNotification(title, {
    body, tag, data: { url }, icon: '/icons/icon-192.png', badge: '/icons/mark.png', lang: 'fr'
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { url } = event.notification.data;
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window' });
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    return page.navigate(url);
  })());
});
