const CACHE = 'ingobia-v18-24b69f55';
// The app cannot start offline without every CORE_SHELL entry, so a failed
// core precache must fail installation instead of activating a broken shell.
// '/' is not listed separately: navigation fallback already serves the
// cached '/index.html', so precaching both fetched the same shell twice.
// Legal chunk/routes, manifest, and icons improve the installed/offline experience
// but must not block an otherwise usable update: on a weak phone the
// optional icons alone are ~73 KB gzip, so they are fetched one by one in
// the background only after activation, never awaited by install/activate.
const CORE_SHELL = ['/index.html', '/assets/styles.2cf692fe38fb.min.css', '/assets/app.980f8dfcba6a.min.js', '/api-config.js', '/firebase-config.js', '/google-auth.js'];
const OPTIONAL_SHELL = ['/assets/legal.4cccaedeaa59.min.js', '/assets/admin-legacy.ee6bd5e78e2f.min.js', '/privacy', '/customer-terms', '/captain-guide', '/trust', '/account-deletion', '/manifest.webmanifest', '/icon.svg', '/icon-mark.svg', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/apple-touch-icon.png', '/logo-lockup.svg', '/logo-lockup-dark.svg', '/v2/index.html', '/v2/app.js', '/v2/copy.js', '/v2/legal-path.js', '/v2/styles.css', '/v2/manifest.webmanifest'];
const NAVIGATION_TIMEOUT_MS = 2500;

self.addEventListener('install', (event) => {
  // Critical shell only: install (and therefore the update becoming
  // ready) waits for nothing optional. Activate immediately instead of
  // leaving an open phone on a mixed HTML/CSS/copy generation until every
  // tab closes; activation deletes only old Cache Storage generations,
  // never account/session/draft data.
  event.waitUntil(caches.open(CACHE)
    .then((cache) => Promise.all(CORE_SHELL.map((path) => cache.add(path))))
    .then(() => self.skipWaiting()));
});
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim())
    .then(() => {
      // Optional shell fills in behind the already-active worker, one
      // file at a time so it never competes with page data on a weak
      // connection. Deliberately not returned/awaited: a slow or failed
      // icon/legal route can neither delay activation nor fail it,
      // and anything missed is runtime-cached on first real use. On
      // save-data / 2G the background fill is skipped entirely: optional
      // bytes must not spend a metered bundle or battery unasked.
      const connection = self.navigator?.connection;
      if (connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType)) return;
      caches.open(CACHE).then(async (cache) => {
        for (const path of OPTIONAL_SHELL) {
          try { await cache.add(path); } catch { /* optional: retry on use */ }
        }
      }).catch(() => {});
    }));
});

// Runtime caching is allowlist-only (C-17): a same-origin GET is cached
// only if its path is a known shell/static asset. Query strings are
// stripped from every cache key, so ?x=random variants cannot inflate the
// cache, and the entry count is capped with oldest-first trimming that
// never evicts the core shell. Auth/config helpers are network-first so a
// security fix to them lands on the first online visit, not the next one;
// the cached copy is only an offline fallback.
const MAX_CACHE_ENTRIES = 80;
// Unhashed v2 shell files are network-first for the same reason as the
// auth helpers: navigation HTML is network-first, so stale-while-revalidate
// CSS/copy/app could pair a new home with an old stylesheet and old fee
// text for one visit. The cache remains the offline fallback only.
const NETWORK_FIRST_PATHS = new Set(['/google-auth.js', '/api-config.js', '/firebase-config.js', '/native-notifications.js',
  '/v2/app.js', '/v2/copy.js', '/v2/legal-path.js', '/v2/styles.css']);
const NAVIGATION_PATHS = new Set(['/', '/index.html', '/privacy', '/customer-terms', '/captain-guide', '/trust', '/trust/', '/account-deletion', '/account-deletion/', '/v2', '/v2/', '/v2/index.html']);
const STATIC_PATHS = new Set([...CORE_SHELL, ...OPTIONAL_SHELL,
  '/sw.js', '/assets/staff.427e3549a572.min.js', '/manifest.webmanifest',
  '/icon.svg', '/icon-mark.svg', '/icon-192.png', '/icon-512.png',
  '/icon-maskable-512.png', '/apple-touch-icon.png', '/logo-lockup.svg', '/logo-lockup-dark.svg']);
const HASHED_ASSET = /^\/assets\/[a-z][a-z-]*\.[a-f0-9]{12}\.min\.(?:js|css)$/;
const cacheKeyFor = (url) => `${url.origin}${url.pathname}`;

async function trimCache(cache) {
  const keys = await cache.keys();
  let excess = keys.length - MAX_CACHE_ENTRIES;
  if (excess <= 0) return;
  for (const key of keys) {
    if (excess <= 0) break;
    const { pathname } = new URL(key.url);
    if (CORE_SHELL.includes(pathname)) continue;
    await cache.delete(key);
    excess -= 1;
  }
}

async function cacheResponse(url, response) {
  if (response.ok && response.type === 'basic') {
    const cache = await caches.open(CACHE);
    await cache.put(cacheKeyFor(url), response.clone());
    await trimCache(cache);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/auth/') || url.pathname.startsWith('/download/')) return;

  if (request.mode === 'navigate') {
    if (!NAVIGATION_PATHS.has(url.pathname)) return;
    // Fresh HTML when the network answers promptly; cached shell instead of
    // an indefinite spinner when it does not.
    event.respondWith((async () => {
      try {
        const network = fetch(request).then((response) => cacheResponse(url, response));
        event.waitUntil(network.catch(() => {}));
        const response = await Promise.race([
          network,
          new Promise((_, reject) => setTimeout(() => reject(new Error('navigation-timeout')), NAVIGATION_TIMEOUT_MS)),
        ]);
        return response;
      } catch {
        return (await caches.match(cacheKeyFor(url)))
          || (await caches.match(url.pathname.startsWith('/v2') ? '/v2/index.html' : '/index.html'))
          || fetch(request);
      }
    })());
    return;
  }

  if (!STATIC_PATHS.has(url.pathname) && !HASHED_ASSET.test(url.pathname)) return;
  const key = cacheKeyFor(url);

  if (NETWORK_FIRST_PATHS.has(url.pathname)) {
    event.respondWith((async () => {
      try {
        return await cacheResponse(url, await fetch(request));
      } catch {
        return (await caches.match(key)) || new Response('', { status: 504, statusText: 'Offline' });
      }
    })());
    return;
  }

  // Stale-while-revalidate for hashed/static assets: repeat visits paint
  // from cache immediately while the fresh copy lands for the next visit.
  event.respondWith((async () => {
    const cached = await caches.match(key);
    const network = fetch(request)
      .then((response) => cacheResponse(url, response))
      .catch(() => cached || new Response('', { status: 504, statusText: 'Offline' }));
    if (cached) {
      event.waitUntil(network.catch(() => {}));
      return cached;
    }
    return network;
  })());
});
