// JB Pickle Finder background script: shows alerts, and keeps the app opening when offline.
// Pages and data always come from the network first, so nobody sees stale games; the saved copy is only for offline.
const CACHE = 'jbpf-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;  // Reclub, Supabase, raw data: straight to network
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, {ignoreSearch: true}).then(r => r || caches.match('./'))));
});

self.addEventListener('push', e => {
  let m = {};
  try { m = e.data.json(); } catch { m = {title: 'JB Pickle Finder', body: e.data && e.data.text()}; }
  e.waitUntil(self.registration.showNotification(m.title || 'JB Pickle Finder', {
    body: m.body || '', tag: m.tag, data: {url: m.url || './'},
    icon: 'icons/icon-192.png', badge: 'icons/badge-96.png'
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(clients.openWindow(e.notification.data.url));
});
