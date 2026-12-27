import test from 'node:test';
import assert from 'node:assert/strict';
import { askAi } from '../js/ai.js';
import { termChanges, statementTable, tariffTask, tariffValues, pageUrl, TERMS } from '../js/tasks.js';
import { prepare } from '../js/changes.js';
import { lines } from '../js/statement.js';
import * as D from '../js/domain.js';

const today = '2026-12-26';
const state = D.put(D.emptyState(), { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 }, 1);
const term = (o) => ({ kind: 'transfer', value: 1.5, unit: 'pct', min: 10, max: null, currency: 'USD', text: 'SWIFT', page: 2, quote: '1,5%', ...o });
const file = { bytes: new Uint8Array([1, 2]), mime: 'application/pdf' };
const mock = async (status, body, run) => {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); if (body instanceof Error) throw body; return new Response(JSON.stringify(body), { status }); };
  try { return [await run(), calls]; } finally { globalThis.fetch = real; }
};
const answer = (text) => ({ status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text }] }] });

test('запрос: ключ в заголовке, файл внутри, хранение выключено', async () => {
  const [got, [{ url, init }]] = await mock(200, answer('{"terms":[]}'), () => askAi({ use: 'gemini', gemini: { key: 'K' } }, TERMS, file));
  const body = JSON.parse(init.body); assert.deepEqual(got, { terms: [] }); assert.ok(!url.includes('K=') && !url.includes('key')); assert.equal(init.headers['x-goog-api-key'], 'K');
  assert.equal(body.store, false); assert.deepEqual(body.input[0], { type: 'document', mime_type: 'application/pdf', data: 'AQI=' });
});
test('понятные ошибки, ключа в них нет', async () => {
  const bad = [[400, [{ error: { details: [{ reason: 'API_KEY_INVALID' }] } }], /не принял ключ/], [429, {}, /Лимит/], [404, {}, /модели/], [503, null, /не отвечает/], [200, { status: 'incomplete' }, /слишком длинный/], [200, answer('нет'), /не по форме/], [0, new TypeError('x'), /Нет связи/]];
  for (const [status, body, re] of bad) await assert.rejects(mock(status, body, () => askAi({ use: 'gemini', gemini: { key: 'SECRET' } }, TERMS, file)), (e) => re.test(e.message) && !e.message.includes('SECRET'));
});
test('тарифы превращаются в правки, неполные помечаются ошибкой', () => {
  const f = termChanges({ name: 'Тарифы', date: '2026-01-01', terms: [term(), term({ value: 0, unit: 'sum', min: null }), term({ kind: 'restriction', value: null, unit: null, min: null, currency: null }), term({ quote: null }), term({ kind: 'transfer', value: null, unit: null })] }, { place: { accountId: 'a' }, today });
  const rows = prepare(state, f); assert.deepEqual(rows.map((r) => r.errors.length > 0), [false, false, false, false, true, false]);
  assert.match(rows[4].errors.join(), /Цитата/); assert.equal(rows[1].after.confirmed, undefined);
  assert.match(termChanges({ terms: [term()] }, { place: { accountId: 'a' }, today }).title, /сегодняшняя/); assert.throws(() => termChanges({}, { place: { accountId: 'a' }, today }), /не нашлось/);
});
test('число без подходящей единицы остаётся словами, бесплатное — нулём', () => {
  const none = { min: null, max: null, currency: null };
  const got = termChanges({ terms: [term({ ...none, kind: 'withdrawal', value: 3, unit: null, text: 'Бесплатные снятия', quote: 'First 3 withdrawals are free' }), term({ ...none, kind: 'limit', value: 12, unit: 'months', text: 'Раз в 12 месяцев' }),
    term({ ...none, kind: 'withdrawal', value: 0, unit: 'sum' }), term({ ...none, kind: 'restriction', value: null, unit: null, text: null, quote: 'No cash' }), term({ ...none, value: 5, unit: 'sum' })] }, { place: { accountId: 'a' }, today });
  const [, a, b, c, d, e] = prepare(state, got); assert.deepEqual([a, b, c, d].flatMap((r) => r.errors), []); assert.match(e.errors.join(), /Валюта/); // чего не знаем, того не придумываем
  assert.deepEqual([a.after.kind, a.after.value, a.after.text], ['other', undefined, 'Бесплатные снятия. First 3 withdrawals are free']); assert.equal(b.after.text, 'Раз в 12 месяцев');
  assert.deepEqual([c.after.value, c.after.unit], [0, 'pct']); assert.deepEqual([d.after.kind, d.after.text], ['restriction', 'No cash']);
});
test('порог у суммы не пропадает: он остаётся в тексте', () => {
  const got = termChanges({ terms: [term({ kind: 'withdrawal', value: 5.5, unit: 'sum', min: 13, currency: 'USDT', text: 'Вывод' }), term({ value: 5.5, unit: 'sum', min: 13, max: 1.5, currency: 'USDT', text: 'Вывод от 13 USDT' }), term({ kind: 'other', value: null, unit: null, min: 20, text: 'Перевод' })] }, { place: { accountId: 'a' }, today });
  const [, a, b, c] = prepare(state, got); assert.deepEqual([a, b, c].flatMap((r) => r.errors), []);
  assert.deepEqual([a.after.value, a.after.min, a.after.text], [5.5, undefined, 'Вывод. Не меньше: 13 USDT']); assert.equal(b.after.text, 'Вывод от 13 USDT. Не больше: 1,5 USDT'); assert.equal(c.after.text, 'Перевод. Не меньше: 20 USD');
});
test('срок не датой остаётся словами, длинное обрезается', () => {
  const got = termChanges({ terms: [term({ from: '1 October 2026', to: null }), term({ from: '2026-10-01', to: '2026-01-01' }), term({ from: '2026-01-01', to: '2026-12-31' }), term({ text: 'я'.repeat(1500), quote: 'q'.repeat(1500) })], notes: [{ name: 'Порядок', text: 'я'.repeat(5000), page: 1, quote: 'q' }] }, { place: { accountId: 'a' }, today });
  const rows = prepare(state, got); assert.deepEqual(rows.flatMap((r) => r.errors), []); const [, a, b, c, d, n] = rows.map((r) => r.after);
  assert.deepEqual([a.from, a.text], [undefined, 'SWIFT. Действует с: 1 October 2026']); assert.equal(b.text, 'SWIFT. Действует с: 2026-10-01. Действует по: 2026-01-01'); assert.deepEqual([c.from, c.to, c.text], ['2026-01-01', '2026-12-31', 'SWIFT']);
  assert.deepEqual([d.text.length, d.text.at(-1), d.quote], [1000, '…', 'q'.repeat(300)]); assert.equal(n.text.length, 4000);
});
test('выписка: суммы не искажаются, остатки сверяются', () => {
  const rows = [{ date: '2026-12-01', text: 'A', amount: -1500, currency: 'USD' }, { date: '2026-12-02', text: null, amount: 0.12345678, currency: null }, { date: '2026-12-03', text: 'B', amount: 1.005, currency: 'USD' }, { date: 'x', text: 'C', amount: 5, currency: null }];
  const { found, off } = statementTable({ opening: 2000, closing: 506.13, rows }); const { out, bad } = lines(found, { cols: found.cols, order: 'dmy' });
  assert.deepEqual(out.map((r) => r.amount), [-1500, 0.12345678, 1.005]); assert.equal(bad, 1); assert.equal(off, 0);
  assert.equal(statementTable({ opening: 2000, closing: 600, rows }).off, -93.87); assert.equal(statementTable({ opening: null, closing: 1, rows }).off, null); assert.throws(() => statementTable({ rows: [] }), /не нашлось/);
});
test('тариф по ссылке: запрос без лишнего, значения проверяются', async () => {
  const task = tariffTask({ name: 'USDT', network: 'Solana', from: 'USDT', to: 'ARS' });
  const [, [{ init }]] = await mock(200, answer('{"found":false}'), () => askAi({ use: 'gemini', gemini: { key: 'K' } }, task, { url: 'https://example.com/fees' }));
  const body = JSON.parse(init.body); assert.deepEqual(body.tools, [{ type: 'url_context' }]); assert.match(body.input, /Solana[\s\S]*https:\/\/example\.com\/fees/);
  const ok = { found: true, feePct: 0, feeFixed: 0.5, feeCurrency: 'USDT', markupPct: null, min: -1, max: 'много', daysMin: null, daysMax: null, quote: 'Fee 0.5 USDT' };
  assert.deepEqual(tariffValues(ok, ['USDT']).values, { feePct: 0, feeFixed: 0.5, feeCurrency: 'USDT' });
  for (const [x, re] of [[{ ...ok, found: false }, /не нашлось/], [{ ...ok, quote: null }, /не нашлось/], [{ ...ok, feeCurrency: 'SOL' }, /SOL/], [{ found: true, quote: 'x' }, /не нашлось/], [null, /не нашлось/]]) assert.throws(() => tariffValues(x, ['USDT']), re);
  assert.equal(pageUrl(' https://example.com/a '), 'https://example.com/a'); for (const u of ['тарифы', 'http://a.b', 'https://u:p@a.b', 'javascript:1']) assert.throws(() => pageUrl(u));
});
