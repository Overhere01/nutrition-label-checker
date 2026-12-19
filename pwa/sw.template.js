/* Service worker for Nutrition Label Checker. Built into dist/sw.js by pwa/plugin.ts, which fills in
 * VERSION and PRECACHE. Plain JS on purpose: it runs as-is in the browser.
 *
 * - The whole app (page, scripts, styles, manifest, icons) is cached on install, so it opens
 *   offline. Reading a photo needs the local server; typing values in works offline.
 * - Pages: network first, so a rebuild shows on the next visit; the cached page when offline.
 * - Built files: cache first (their names change when their content does).
 * - /api/ is never cached: photos and readings stay out of the cache.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `label-checker-${VERSION}`;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('label-checker-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/', { cacheName: CACHE }).then((cached) => cached ?? offlineResponse())),
    );
    return;
  }

  event.respondWith(caches.match(request, { cacheName: CACHE }).then((cached) => cached ?? fetch(request)));
});

function offlineResponse() {
  return new Response('Offline, and the app has not been cached yet.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
