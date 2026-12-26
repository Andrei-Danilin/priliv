// Сначала сеть (свежая версия), без сети — сохранённая копия. Чужие адреса не трогаем.
const CACHE = 'priliv-v10';
const FILES = ['./', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'css/fonts/report-regular.ttf', 'css/fonts/report-bold.ttf',
  ...['agent', 'app', 'catalog', 'changes', 'chart', 'crypto', 'demo', 'domain', 'format', 'forms', 'gemini', 'incomes', 'import', 'papers', 'pdf', 'rates', 'reader', 'report', 'review', 'schema', 'statement', 'store', 'sync', 'views', 'visibility'].map((f) => `js/${f}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('priliv-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      if (res.ok) await cache.put(e.request, res.clone());
      return res;
    } catch {
      return (await cache.match(e.request, { ignoreSearch: true })) ?? (e.request.mode === 'navigate' ? cache.match('./') : Response.error());
    }
  })());
});
