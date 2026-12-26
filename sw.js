// Сначала сеть (свежая версия), без сети — сохранённая копия. Чужие адреса не трогаем.
const CACHE = 'priliv-v3';
const FILES = ['./', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png',
  ...['app', 'chart', 'config', 'crypto', 'demo', 'domain', 'drive', 'format', 'forms', 'google', 'rates', 'store', 'sync', 'views'].map((f) => `js/${f}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('priliv-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      // Ключ без части после #: при возвращении со входа Google там временный токен
      if (res.ok) await cache.put(e.request.url.split('#')[0], res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? (e.request.mode === 'navigate' ? cache.match('./') : Response.error());
    }
  })());
});
