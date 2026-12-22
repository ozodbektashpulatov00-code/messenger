// Ilova qobig'ini telefonda saqlaydi: server uxlab yotganda ham kalkulyator ochiladi.
// Sahifaning o'zi avval serverdan so'raladi (yangilik darhol ko'rinsin); javob kechiksa, saqlangan nusxa beriladi.
const CACHE = 'shell-v6';
const SHELL = ['/', '/calc.js?v=5', '/manifest.json', '/icon-192.png', '/icon-512.png', '/vendor/lottie_light.min.js', '/socket.io/socket.io.js'];
const WAIT_MS = 2500;
const loading = new Map(); // bir vaqtda ikki marta so'ralsa ham bitta yuklash
// Stiker fayllari telefonda alohida saqlanadi (oddiy brauzer keshi kichik, ilovada ~20 MB): to'plam bir marta yuklanadi, keyin internetsiz ochiladi.
// Server uyg'onganda har stikerni bazadan qayta o'qimaydi (vaqt ham, bepul trafik ham tejaladi).
const STK_CACHE = 'stiker-v1';
const STK_RE = /^\/lib\/[a-z0-9]{2,40}\/\d{3}\.(tgs|webm|webp|png|jpg|gif)$/;
const PUSH_LOG = 'push-log'; // oxirgi bildirishnoma qachon kelgani (sozlamalarda ko'rinadi)
const STK_MAX = 6000; // shundan oshsa, eng eskilari o'chiriladi
let stkPuts = 0;
async function trimStickers(cache) {
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - STK_MAX))) await cache.delete(k);
}
async function stickerFile(req) {
  const cache = await caches.open(STK_CACHE).catch(() => null);
  const saved = await cache?.match(req.url);
  if (saved) return saved;
  if (!loading.has(req.url)) {
    loading.set(req.url, (async () => {
      const res = await fetch(req.url, { credentials: 'same-origin' }); // video qismlab so'rasa ham butun fayl olinadi
      if (res.status === 200 && cache) {
        await cache.put(req.url, res.clone()).catch(() => {});
        if (++stkPuts % 200 === 0) trimStickers(cache).catch(() => {});
      }
      return res;
    })().finally(() => loading.delete(req.url)));
  }
  return (await loading.get(req.url)).clone();
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== STK_CACHE && k !== PUSH_LOG).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (STK_RE.test(url.pathname)) return e.respondWith(stickerFile(e.request));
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
  e.waitUntil((async () => {
    const shown = await self.registration.showNotification('Kalkulyator', {
      body: 'Hisoblashni bajaring',
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      tag: 'calc',      // bir nechta xabar bitta yozuvga birlashadi
      renotify: true,
    }).then(() => true, () => false);
    const log = { t: 'push', at: Date.now(), shown };
    await caches.open(PUSH_LOG).then((c) => c.put('/push-log', new Response(JSON.stringify(log)))).catch(() => {});
    for (const c of await self.clients.matchAll({ includeUncontrolled: true })) c.postMessage(log);
  })());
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
