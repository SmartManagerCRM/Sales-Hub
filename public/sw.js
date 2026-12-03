/* SmartManager service worker.
 * - App shell (static assets) is cached for fast starts and offline.
 * - API responses are NEVER cached except an allowlist of non-sensitive GETs, and the API cache is wiped on logout.
 * - Order, customer, license, account and admin data are never stored by the service worker. */
const VERSION = 'v1';
const SHELL = `smh-shell-${VERSION}`;
const API = `smh-api-${VERSION}`;
const API_ALLOW = [/^\/api\/meta$/, /^\/api\/auth\/config$/];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['/offline.html', '/manifest.webmanifest', '/icons/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => ![SHELL, API].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data && e.data.type === 'clear-api-cache') e.waitUntil(caches.delete(API)); });

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (!API_ALLOW.some((r) => r.test(url.pathname))) return; // network only, never cached
    e.respondWith(fetch(req).then((res) => { if (res.ok) { const c = res.clone(); caches.open(API).then((x) => x.put(req, c)); } return res; }).catch(() => caches.match(req)));
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/offline.html')));
    return;
  }
  // hashed build assets, fonts and icons: cache-first
  if (/\/(assets|icons)\//.test(url.pathname)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) { const c = res.clone(); caches.open(SHELL).then((x) => x.put(req, c)); } return res; })));
  }
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = (e.notification.data && e.notification.data.url) || '/orders';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if ('focus' in c) { c.navigate(target); return c.focus(); } }
    return self.clients.openWindow(target);
  }));
});
