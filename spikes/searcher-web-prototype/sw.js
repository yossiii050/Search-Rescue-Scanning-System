// Prototype service worker: network first (always the latest page), cache only as the offline fallback.
const CACHE = 'searcher-proto-v3';
const SHELL = ['./', './index.html', './lab.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))),
  );
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).searchParams.has('ping')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request)),
  );
});
self.addEventListener('message', (e) => {
  if (e.data === 'notify-test') {
    self.registration.showNotification('בדיקת התראה', {
      body: 'ההתראה הגיעה דרך ה-service worker',
      vibrate: [200, 100, 200],
    });
  }
});
