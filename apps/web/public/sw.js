/* Stormchaser service worker: makes the app installable and lets its shell open offline.
 *
 * - Pages (navigations): network first, falling back to the cached shell when offline.
 * - /assets/* (content-hashed bundles): cache first, they never change.
 * - /cesium/*, icons, fonts CSS: stale-while-revalidate.
 * - Everything else, including weather data, map tiles and the API: straight to the network,
 *   never cached here (it must always be current).
 */
// Filled in at build time (vite/sw-precache.ts): a hash of this build's bundles, and their list.
const VERSION = 'dev';
const PRECACHE = [];
const SHELL = `shell-${VERSION}`;
const ASSETS = `assets-${VERSION}`;
const SHELL_FILES = ['/', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)),
      caches.open(ASSETS).then((c) => c.addAll(PRECACHE)),
    ]),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => ![SHELL, ASSETS].includes(k)).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

// The page asks a waiting worker to take over after the user clicks "Reload".
// The page also sends the same-origin files it loaded before this worker took control
// (e.g. the Cesium pieces it uses), so they are available offline too.
self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
  else if (event.data?.type === 'warm' && Array.isArray(event.data.urls)) {
    event.waitUntil(
      caches
        .open(ASSETS)
        .then((c) =>
          Promise.all(
            event.data.urls
              .filter((u) =>
                /^\/(cesium|wasm|icons)\//.test(new URL(u, self.location.origin).pathname),
              )
              .map((u) => c.match(u).then((hit) => hit || c.add(u).catch(() => {}))),
          ),
        ),
    );
  }
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res.ok) cache.put('/', res.clone());
    return res;
  } catch {
    return (await cache.match('/')) || Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  const fresh = fetch(request)
    .then((res) => {
      if (res.ok) cache.put(request, res.clone());
      return res;
    })
    .catch(() => hit || Response.error());
  return hit || fresh;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
    return;
  }
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/assets/')) event.respondWith(cacheFirst(request));
    else if (
      url.pathname.startsWith('/cesium/') ||
      url.pathname.startsWith('/icons/') ||
      url.pathname.startsWith('/wasm/')
    )
      event.respondWith(staleWhileRevalidate(request));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request));
  }
});
