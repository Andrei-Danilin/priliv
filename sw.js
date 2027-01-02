// Сначала сеть (свежая версия), без сети — сохранённая копия. Чужие адреса не трогаем.
const CACHE = 'priliv-v47';
const MODULES = ['index', 'analysis/module', 'analysis/report', 'calendar/module', 'ops-csv/module', 'year-report/module', 'year-report/report'];
const FILES = ['./', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-180.png', 'css/fonts/report-regular.ttf', 'css/fonts/report-bold.ttf',
  ...['agent', 'ai', 'app', 'arrange', 'ask', 'assist', 'banks', 'bybit', 'catalog', 'changes', 'chart', 'chat', 'claude', 'config', 'conflicts', 'crypto', 'demo', 'domain', 'drag', 'drive', 'entry', 'exchange', 'fields', 'files', 'fill', 'filter', 'format', 'formats', 'forms', 'gemini', 'goals', 'google', 'groups', 'hints', 'incomes', 'import', 'inbox', 'knowledge', 'link', 'lists', 'modules', 'notes', 'notices', 'opening', 'papers', 'parts', 'password', 'pdf', 'people', 'prepare', 'rates', 'reader', 'reconcile', 'reminders', 'repeat', 'review', 'schema', 'settle', 'sheet', 'snapshot', 'statement', 'store', 'sync', 'table', 'tasks', 'txform', 'views', 'visibility', 'who'].map((f) => `js/${f}.js`),
  ...MODULES.map((f) => `modules/${f}.js`)];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('priliv-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = async () => (await cache.match(e.request, { ignoreSearch: true })) ?? (e.request.mode === 'navigate' ? cache.match('./') : undefined);
    try {
      const res = await fetch(e.request, { cache: 'no-cache', signal: AbortSignal.timeout(4000) });
      // Без части после #: при возвращении со входа Google там временный токен
      if (res.ok) await cache.put(new Request(e.request.url.split('#')[0]), res.clone());
      // Сервер сломался (5xx): рабочая копия лучше страницы ошибки
      return res.status >= 500 ? (await saved()) ?? res : res;
    } catch {
      return (await saved()) ?? Response.error();
    }
  })());
});
