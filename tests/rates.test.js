import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRates, complete } from '../js/rates.js';

const withFetch = async (answers, fn) => {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => { const a = answers[new URL(url).host]; if (!a) throw new Error('offline'); return { ok: true, json: async () => a }; };
  try { return await fn(); } finally { globalThis.fetch = real; }
};
const world = { rates: { ARS: 1400, EUR: 0.9 } };

test('курс песо: нет выбранного вида или источник молчит — официальный вместо него не берётся', async () => {
  const blue = [{ casa: 'blue', compra: 1500 }];
  assert.deepEqual(await withFetch({ 'open.er-api.com': world, 'dolarapi.com': blue }, () => fetchRates('blue', ['ARS', 'EUR'])), { ARS: 1500, EUR: 0.9 });
  assert.deepEqual(await withFetch({ 'open.er-api.com': world, 'dolarapi.com': blue }, () => fetchRates('cripto', ['ARS', 'EUR'])), { EUR: 0.9 });
  assert.deepEqual(await withFetch({ 'open.er-api.com': world, 'dolarapi.com': { error: 'x' } }, () => fetchRates('cripto', ['ARS', 'EUR'])), { EUR: 0.9 });
  assert.deepEqual(await withFetch({ 'open.er-api.com': world }, () => fetchRates('cripto', ['ARS', 'EUR'])), { EUR: 0.9 });
  assert.deepEqual(await withFetch({ 'open.er-api.com': world }, () => fetchRates('oficial', ['ARS'])), { ARS: 1400 });
});
test('курсы обновлены полностью, только если получены все, кроме заданных вручную', () => {
  assert.equal(complete({ EUR: 0.9, ARS: 1500 }, ['ARS', 'EUR']), true);
  assert.equal(complete({ EUR: 0.9 }, ['ARS', 'EUR']), false);
  assert.equal(complete({ EUR: 0.9 }, ['ARS', 'EUR'], { ARS: { v: 1500, manual: true } }), true);
  assert.equal(complete({ EUR: 0.9 }, ['ARS', 'EUR'], { ARS: { v: 1500 } }), false);
});
