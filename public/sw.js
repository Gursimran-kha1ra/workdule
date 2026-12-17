/* global self, caches */
// Workdule service worker. Makes the site installable and shows a friendly page when offline.
// It never caches pages or data: a guard must never see an out-of-date schedule or clock in
// against old information. Everything goes to the network; only the offline page is stored.
const CACHE = 'wd-offline-v1';
const OFFLINE = ['/offline.html', '/vendor/bootstrap/css/bootstrap.min.css', '/css/tokens.css', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return; // let the browser handle everything else normally
  e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')));
});
