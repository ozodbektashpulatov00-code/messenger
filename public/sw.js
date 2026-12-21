// Ilova qobig'ini telefonda saqlaydi: server uxlab yotganda ham kalkulyator ochiladi.
// Sahifaning o'zi avval serverdan so'raladi (yangilik darhol ko'rinsin); javob kechiksa, saqlangan nusxa beriladi.
const CACHE = 'shell-v4';
const SHELL = ['/', '/calc.js?v=3', '/manifest.json', '/icon-192.png', '/icon-512.png', '/vendor/lottie_light.min.js', '/socket.io/socket.io.js'];
const WAIT_MS = 2500;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const page = e.request.mode === 'navigate';
  const key = page ? '/' : url.pathname + url.search;
  if (!SHELL.includes(key)) return; // socket ulanishi va stikerlar bu yerda saqlanmaydi

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key);
    const fresh = fetch(e.request).then((res) => {
      if (res.ok) e.waitUntil(cache.put(key, res.clone()));
      return res;
    });
    if (!cached) return fresh;
    e.waitUntil(fresh.catch(() => {}));
    if (!page) return cached;
    return Promise.race([
      fresh.then((res) => (res.ok ? res : cached), () => cached), // uxlab yotgan server 503 beradi
      new Promise((resolve) => setTimeout(resolve, WAIT_MS, cached)),
    ]);
  })());
});

// ---- Bildirishnoma ----
// Server faqat "yangi narsa bor" deydi: xabar matni ham, kimdan kelgani ham yo'q.
// Telefonda faqat "Hisoblashni bajaring" chiqadi (kalkulyator ko'rinishi saqlanadi).
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('Kalkulyator', {
    body: 'Hisoblashni bajaring',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: 'calc',      // bir nechta xabar bitta yozuvga birlashadi
    renotify: true,
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = list.find((c) => new URL(c.url).origin === location.origin);
    if (win) return win.focus();
    return self.clients.openWindow('/');
  })());
});
