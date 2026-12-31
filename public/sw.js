const CACHE = 'ingobia-v18-6e4e0a30';
// Critical shell only. Legal routes are precached as index copies; icons and
// the native bridge are runtime-cached on first real use instead of competing
// with first load on slow mobile data.
const SHELL = ['/', '/index.html', '/assets/styles.4ff24827f969.min.css', '/assets/app.c80fe8b847dd.min.js', '/api-config.js', '/firebase-config.js', '/google-auth.js', '/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion', '/manifest.webmanifest', '/icon.svg', '/icon-mark.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/logo-lockup.svg'];
const NAVIGATION_TIMEOUT_MS = 2500;

self.addEventListener('install', (event) => {
  // One missing optional asset must not fail the whole precache.
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.allSettled(
    SHELL.map((path) => cache.add(path)),
  )));
});
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function cacheResponse(request, response) {
  if (response.ok && response.type === 'basic') {
    const cache = await caches.open(CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/auth/') || url.pathname.startsWith('/download/')) return;

  if (request.mode === 'navigate') {
    // Fresh HTML when the network answers promptly; cached shell instead of
    // an indefinite spinner when it does not.
    event.respondWith((async () => {
      try {
        const network = fetch(request).then((response) => cacheResponse(request, response));
        event.waitUntil(network.catch(() => {}));
        const response = await Promise.race([
          network,
          new Promise((_, reject) => setTimeout(() => reject(new Error('navigation-timeout')), NAVIGATION_TIMEOUT_MS)),
        ]);
        return response;
      } catch {
        return (await caches.match(request, { ignoreSearch: true }))
          || (await caches.match('/index.html'))
          || fetch(request);
      }
    })());
    return;
  }

  // Stale-while-revalidate for static assets: repeat visits paint from cache
  // immediately while the fresh copy lands for the next visit. The previous
  // network-first strategy made the cache useless for startup speed.
  event.respondWith((async () => {
    const cached = await caches.match(request);
    const network = fetch(request)
      .then((response) => cacheResponse(request, response))
      .catch(() => cached || new Response('', { status: 504, statusText: 'Offline' }));
    if (cached) {
      event.waitUntil(network.catch(() => {}));
      return cached;
    }
    return network;
  })());
});
