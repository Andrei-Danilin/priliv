import test from 'node:test'; import assert from 'node:assert/strict'; import { createHmac } from 'node:crypto';
import * as D from '../js/domain.js'; import * as R from '../js/reconcile.js'; import { checkKey, lineOf, readFunding, sign } from '../js/bybit.js'; import { problems } from '../js/schema.js';

const own = { key: 'k1', secret: 's1' };
const at = (date, h = 12) => String(new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).getTime() / 1000);
const move = (id, date, dir, amt, type, o = {}) => ({ memberId: '777', currency: 'USDT', ioDirection: dir, txnAmt: amt, createTime: at(date), showBusiTypeEn: type, descriptionEn: type, currcCursor: id, ...o });
/** Подменяет сеть. answers(url) → тело или undefined. */
const net = async (answers, run) => {
  const [real, asked] = [globalThis.fetch, []];
  globalThis.fetch = async (u, o) => {
    const url = new URL(u); asked.push({ url, headers: o.headers });
    const body = url.pathname === '/v5/market/time' ? { retCode: 0, time: Date.now() + 5000 } : answers(url);
    return new Response(JSON.stringify(body), { status: 200 });
  };
  try { return [await run(), asked]; } finally { globalThis.fetch = real; }
};
const ok = (result) => ({ retCode: 0, result });
const info = (o) => ok({ readOnly: 1, expiredAt: '2027-03-20T10:00:00Z', ...o });

test('подпись совпадает с HMAC-SHA256 из Node, время берётся у биржи', async () => {
  assert.equal(await sign('секрет', 'текст'), createHmac('sha256', 'секрет').update('текст').digest('hex'));
  const [got, asked] = await net(() => info(), () => checkKey(own));
  assert.deepEqual(got, { expires: '2027-03-20', site: 'com' });
  const h = asked[1].headers; assert.ok(Math.abs(h['X-BAPI-TIMESTAMP'] - Date.now() - 5000) < 1000);
  assert.equal(h['X-BAPI-SIGN'], createHmac('sha256', 's1').update(`${h['X-BAPI-TIMESTAMP']}k1${h['X-BAPI-RECV-WINDOW']}`).digest('hex')); assert.ok(!JSON.stringify([...asked]).includes('s1"'));
});
test('ключ с правом торговли не принимаем, бессрочный — без даты, ошибки по-русски', async () => {
  await assert.rejects(net(() => info({ readOnly: 0 }), () => checkKey(own)), /не только читать/);
  assert.deepEqual((await net(() => info({ expiredAt: '1970-01-01T00:00:00Z' }), () => checkKey(own)))[0], { expires: '', site: 'com' });
  for (const [code, text] of [[10002, /Часы/], [10003, /не знает/], [10004, /секрет/], [33004, /истёк/], [99999, /99999/]]) await assert.rejects(net(() => ({ retCode: code }), () => checkKey(own)), text);
});
test('ключ с bybit.eu: сайт находится сам, дальше запросы идут только туда', async () => {
  const eu = (url) => (url.host !== 'api.bybit.eu' ? { retCode: 10003 } : url.pathname.endsWith('query-api') ? info() : url.pathname.endsWith('balance') ? ok({ balance: [{ coin: 'USDT', walletBalance: '1' }] }) : ok({ list: [] }));
  const [got] = await net(eu, () => checkKey(own)); assert.equal(got.site, 'eu');
  const [, asked] = await net(eu, () => readFunding({ ...own, ...got }, { USDT: D.localToday() })); assert.ok(asked.every((x) => x.url.host === 'api.bybit.eu'));
  const [, once] = await net(() => ({ retCode: 10004 }), () => checkKey(own).catch(() => 0)); assert.ok(once.every((x) => x.url.host === 'api.bybit.com'));
});
test('движения: недели, страницы, без повторов, номера владельца и чужих монет', async () => {
  const day = (n) => D.addDays(D.localToday(), n);
  const all = [move('3', day(-1), 'O', '100', 'Withdraw'), move('2', day(-9), 'I', '250.5', 'Deposit'), move('1', day(-9), 'O', '0', 'Fee'), move('b', day(-1), 'I', '1', 'x', { currency: 'BTC' })];
  const [{ expires, coins }, asked] = await net((url) => {
    if (url.pathname.endsWith('query-api')) return info();
    if (url.pathname.endsWith('balance')) return ok({ balance: [{ coin: 'USDT', walletBalance: '150.50000000' }] });
    const q = Object.fromEntries(url.searchParams); assert.ok(q.createTimeTo - q.createTimeFrom < 7 * 86400); assert.equal(q.limit, '100');
    const inside = all.filter((r) => Number(r.createTime) >= q.createTimeFrom && Number(r.createTime) <= q.createTimeTo);
    return ok({ nextPageCursor: q.cursor ? '' : 'next', list: inside });
  }, () => readFunding(own, { USDT: day(-10) }));
  assert.equal(expires, '2027-03-20'); assert.equal(coins.USDT.closing, 150.5);
  assert.deepEqual(coins.USDT.lines, [{ date: day(-9), amount: 250.5, text: 'Deposit' }, { date: day(-1), amount: -100, text: 'Withdraw' }]);
  assert.equal(coins.USDT.raw.length, 3); assert.doesNotMatch(JSON.stringify(coins), /777|memberId/); assert.ok(asked.some((x) => x.url.searchParams.get('cursor') === 'next'));
});
test('непонятное движение или нет остатка — не загружаем ничего', async () => {
  assert.equal(lineOf(move('1', '2026-12-01', '?', '5', 'x')), null); assert.equal(lineOf(move('1', '2026-12-01', 'I', 'много', 'x')), null);
  const load = (list, balance) => net((url) => (url.pathname.endsWith('query-api') ? info() : url.pathname.endsWith('balance') ? ok({ balance }) : ok({ list })), () => readFunding(own, { USDT: D.localToday() }));
  await assert.rejects(load([move('1', D.localToday(), '?', '5', 'x')], []), /не понимает/); await assert.rejects(load([], []), /остаток USDT/);
});

const today = '2027-01-05';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const acc = { id: 'a', type: 'account', name: 'Биржа', currency: 'USDT', opening: 500 };
const home = [{ id: 'sv', type: 'service', kind: 'cash', name: 'Дом' }, { id: 'p', type: 'account', name: 'Песо', currency: 'ARS', opening: 0, serviceId: 'sv' }];
const feed = (s, id, lines, closing) => R.feedDoc(s, { id, accountId: 'a', from: R.feedFrom(s, 'a', today), today, lines, closing });
const out = { date: '2027-01-03', amount: -100, text: 'Withdraw' };

test('загрузка: повтор обновляет открытую сверку, после закрытия строки не возвращаются', () => {
  const t = { id: 't', type: 'tx', kind: 'income', date: '2027-01-02', accountId: 'a', amount: 40, category: 'x' };
  let s = build(acc, t); assert.equal(R.feedFrom(s, 'a', today), '2027-01-02'); assert.equal(R.feedFrom(build(acc), 'a', today), '2026-12-06');
  const first = feed(s, 'd1', [{ date: '2027-01-02', amount: 40, text: 'Deposit' }, out], 440); assert.deepEqual([first.id, first.to, first.feed, problems(first)], ['d1', today, 'bybit', []]);
  s = D.put(s, first, 2); const again = feed(s, 'd2', [...first.lines, { date: today, amount: -7, text: 'Withdraw' }], 433); assert.deepEqual([again.id, again.lines.length], ['d1', 3]);
  s = D.put(s, again, 3); s = R.closeDoc(s, D.get(s, 'd1'), today, 4); assert.equal(D.balances(s, today).a, 433);
  assert.equal(R.feedFrom(s, 'a', today), today); assert.equal(feed(s, 'd3', [{ date: today, amount: -7, text: 'Withdraw' }], 433), null);
  const next = feed(s, 'd3', [{ date: today, amount: -7, text: 'Withdraw' }, { date: today, amount: -9, text: 'Withdraw' }], 424); assert.deepEqual(R.reconcile(s, next, today).missing.map((r) => r.amount), [-9]);
});
test('вывод с биржи — обмен на наличные или туда же, куда в прошлый раз', () => {
  const doc = { id: 'd', type: 'doc', kind: 'statement', name: 'Bybit', accountId: 'a', from: '2027-01-01', to: today, open: true, feed: 'bybit', lines: [out] };
  const s = build(acc, ...home, doc);
  assert.deepEqual(R.swapOf(s, doc, out), { kind: 'transfer', date: out.date, accountId: 'a', toAccountId: 'p', amount: 100, docId: 'd' });
  const before = { id: 'x', type: 'tx', kind: 'transfer', date: '2026-12-01', accountId: 'a', toAccountId: 'q', amount: 5, toAmount: 7000, route: 'P2P' };
  const o = R.swapOf(D.put(D.put(s, { id: 'q', type: 'account', name: 'Другой', currency: 'ARS', opening: 0 }, 1), before, 1), doc, out); assert.deepEqual([o.toAccountId, o.route], ['q', 'P2P']);
  for (const [d, r] of [[doc, { ...out, amount: 100 }], [doc, { ...out, text: 'Earn' }], [{ ...doc, feed: undefined }, out], [doc, { ...out, category: 'Еда' }]]) assert.equal(R.swapOf(s, d, r), null);
  assert.equal(R.swapOf(build(acc, doc), doc, out), null);
});
