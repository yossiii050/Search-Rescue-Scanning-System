// Service worker of the field web app (ADR-0026 rule 2). Lessons of the searcher web prototype:
//   - Network first: the phone always gets the latest app; the cache is only the offline fallback.
//   - Caches are named by the app version, and every older cache is deleted on activate.
//   - The page can ask which version runs: postMessage({ type: 'GET_VERSION' }) answers
//     { type: 'VERSION', version } on the reply port (or to the sender when no port is given).
// The build replaces the token below with the app version (vite.config.ts); it stays a token in dev.
const APP_VERSION = '__APP_VERSION__';
const CACHE_PREFIX = 'sar-field-';
const CACHE = `${CACHE_PREFIX}${APP_VERSION}`;
const SHELL = ['/', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/mark.svg'];
// Server calls are never cached: they are live data, and some carry tokens.
const NETWORK_ONLY_PREFIXES = ['/v1/', '/auth/', '/hubs/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NETWORK_ONLY_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;
  event.respondWith(networkFirst(request));
});

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      void caches.open(CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    // An installed app opened offline on a route (for example /field): the shell renders it.
    if (request.mode === 'navigate') {
      const shell = await caches.match('/');
      if (shell) return shell;
    }
    throw error;
  }
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'GET_VERSION') return;
  const reply = { type: 'VERSION', version: APP_VERSION };
  const port = event.ports && event.ports[0];
  if (port) port.postMessage(reply);
  else if (event.source) event.source.postMessage(reply);
});
