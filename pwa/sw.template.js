/* Service worker for Nutrition Label Checker. Built into dist/sw.js by pwa/plugin.ts, which fills in
 * VERSION and PRECACHE. Plain JS on purpose: it runs as-is in the browser. Paths are relative to
 * this file, so the same worker serves the app at / (Mac server) or under a folder (GitHub Pages).
 *
 * - The whole app (page, scripts, styles, manifest, icons) is cached on install, so it opens
 *   offline.
 * - Pages: network first, so a new version shows on the next visit; the cached page when offline.
 * - Other files from this site: cache first, and kept once fetched. That covers the browser-only
 *   reader's files (about 7 MB, fetched on the first photo), so reading works offline after that.
 * - api/ is never cached: photos and readings stay out of the cache.
 */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `label-checker-${VERSION}`;
const SCOPE = new URL('./', self.location.href).href;
const PAGE = SCOPE; // the app's single page

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((p) => new URL(p, SCOPE).href)))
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
  if (!url.href.startsWith(SCOPE) || url.pathname.startsWith(new URL('api/', SCOPE).pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(PAGE, copy));
          }
          return response;
        })
        .catch(() => caches.match(PAGE, { cacheName: CACHE }).then((cached) => cached ?? offlineResponse())),
    );
    return;
  }

  event.respondWith(
    caches.match(request, { cacheName: CACHE }).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok && response.type === 'basic') {
            const copy = response.clone();
            void caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});

function offlineResponse() {
  return new Response('Offline, and the app has not been cached yet.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}
