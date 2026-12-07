// Prototype service worker: caches the shell so the page opens offline.
const CACHE = 'searcher-proto-v2';
const SHELL = ['./', './index.html', './lab.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).searchParams.has('ping')) return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
self.addEventListener('message', (e) => {
  if (e.data === 'notify-test') {
    self.registration.showNotification('בדיקת התראה', {
      body: 'ההתראה הגיעה דרך ה-service worker',
      vibrate: [200, 100, 200],
    });
  }
});
