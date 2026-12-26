import test from 'node:test';
import assert from 'node:assert/strict';

// Service worker в Node: подменяем его окружение и вызываем обработчик fetch напрямую
const handlers = {};
const stored = new Map([['https://app.test/js/app.js', 'копия']]);
const cache = { put: async (req, res) => stored.set(req.url, await res.text()), match: async (req) => (stored.has(req.url ?? req) ? new Response(stored.get(req.url ?? req)) : undefined), addAll: async () => {} };
globalThis.self = { addEventListener: (name, fn) => { handlers[name] = fn; }, skipWaiting() {}, clients: { claim() {} } };
globalThis.caches = { open: async () => cache, keys: async () => [], delete: async () => true };
globalThis.location = { origin: 'https://app.test' };
await import('../sw.js');

const ask = async (url, answer) => {
  const real = globalThis.fetch;
  globalThis.fetch = answer;
  let reply;
  try { handlers.fetch({ request: { method: 'GET', url, mode: 'cors' }, respondWith: (p) => { reply = p; } }); return await (await reply).text(); } finally { globalThis.fetch = real; }
};

test('офлайн: при ошибке сервера отдаётся сохранённая копия, а не страница ошибки', async () => {
  assert.equal(await ask('https://app.test/js/app.js', async () => new Response('Service Unavailable', { status: 503 })), 'копия');
  assert.equal(await ask('https://app.test/js/app.js', async () => { throw new Error('offline'); }), 'копия');
  // Копии нет — честный ответ сервера; 404 копией не подменяется
  assert.equal(await ask('https://app.test/js/new.js', async () => new Response('503', { status: 503 })), '503');
  assert.equal(await ask('https://app.test/js/app.js', async () => new Response('нет', { status: 404 })), 'нет');
  assert.equal(await ask('https://app.test/js/app.js', async () => new Response('свежее')), 'свежее');
  assert.equal(await ask('https://app.test/js/app.js', async () => new Response('x', { status: 500 })), 'свежее');
});
