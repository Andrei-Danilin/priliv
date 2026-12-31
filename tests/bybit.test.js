import test from 'node:test'; import assert from 'node:assert/strict'; import { createHmac } from 'node:crypto';
import * as D from '../js/domain.js'; import * as R from '../js/reconcile.js'; import { SWAP, checkKey, lineOf, readBybit, sign } from '../js/bybit.js'; import { problems } from '../js/schema.js';

const own = { key: 'k1', secret: 's1' };
const at = (date, h = 12) => String(new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).getTime() / 1000);
const move = (id, date, dir, amt, type, o = {}) => ({ memberId: 'MEMBER1', currency: 'USDT', ioDirection: dir, txnAmt: amt, createTime: at(date), showBusiTypeEn: type, descriptionEn: type, currcCursor: id, ...o });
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
/** Остатки: { FUND: { USDT: '1' }, UNIFIED: … }, earn — позиции или код ошибки, overview — сводка. */
const money = ({ FUND = {}, UNIFIED = {}, earn = [], log = [], overview }) => (url) => {
  if (url.pathname.endsWith('transaction-log')) return log === null ? { retCode: 10005 } : ok({ list: log.filter((r) => r.transactionTime >= Number(url.searchParams.get('startTime')) && r.transactionTime <= Number(url.searchParams.get('endTime'))) });
  const type = url.searchParams.get('accountType');
  if (type) return ok({ balance: ['USDT', 'USDC'].map((coin) => ({ coin, walletBalance: { FUND, UNIFIED }[type][coin] ?? '0' })) });
  if (url.pathname.endsWith('earn/position')) return Array.isArray(earn) ? ok({ list: url.searchParams.get('category') === 'FlexibleSaving' ? earn : [] }) : { retCode: earn };
  return url.pathname.endsWith('asset-overview') ? overview ?? { retCode: 10005 } : undefined;
};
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
  const eu = (url) => (url.host !== 'api.bybit.eu' ? { retCode: 10003 } : url.pathname.endsWith('query-api') ? info() : money({ FUND: { USDT: '1' } })(url) ?? ok({ list: [] }));
  const [got] = await net(eu, () => checkKey(own)); assert.equal(got.site, 'eu');
  const [, asked] = await net(eu, () => readBybit({ ...own, ...got }, { USDT: D.localToday() })); assert.ok(asked.every((x) => x.url.host === 'api.bybit.eu'));
  const [, once] = await net(() => ({ retCode: 10004 }), () => checkKey(own).catch(() => 0)); assert.ok(once.every((x) => x.url.host === 'api.bybit.com'));
});
test('движения: недели, страницы, без повторов, номера владельца и чужих монет', async () => {
  const day = (n) => D.addDays(D.localToday(), n);
  const all = [move('3', day(-1), 'O', '100', 'Withdraw'), move('2', day(-9), 'I', '250.5', 'Deposit'), move('1', day(-9), 'O', '0', 'Fee'), move('b', day(-1), 'I', '1', 'x', { currency: 'BTC' })];
  const [{ expires, coins }, asked] = await net((url) => {
    if (url.pathname.endsWith('query-api')) return info();
    const sum = money({ FUND: { USDT: '150.50000000' } })(url); if (sum) return sum;
    const q = Object.fromEntries(url.searchParams); assert.ok(q.createTimeTo - q.createTimeFrom < 7 * 86400); assert.equal(q.limit, '100');
    const inside = all.filter((r) => Number(r.createTime) >= q.createTimeFrom && Number(r.createTime) <= q.createTimeTo);
    return ok({ nextPageCursor: q.cursor ? '' : 'next', list: inside });
  }, () => readBybit(own, { USDT: day(-10) }));
  assert.equal(expires, '2027-03-20'); assert.equal(coins.USDT.closing, 150.5);
  assert.deepEqual(coins.USDT.lines, [{ date: day(-9), amount: 250.5, text: 'Deposit' }, { date: day(-1), amount: -100, text: 'Withdraw' }]);
  assert.equal(coins.USDT.raw.moves.length, 3); assert.doesNotMatch(JSON.stringify(coins), /MEMBER1|memberId/); assert.ok(asked.some((x) => x.url.searchParams.get('cursor') === 'next'));
});
test('непонятное движение или нет остатка — не загружаем ничего', async () => {
  assert.equal(lineOf(move('1', '2026-12-01', '?', '5', 'x')), null); assert.equal(lineOf(move('1', '2026-12-01', 'I', 'много', 'x')), null);
  const load = (list, balance) => net((url) => (url.pathname.endsWith('query-api') ? info() : money({ FUND: balance })(url) ?? ok({ list })), () => readBybit(own, { USDT: D.localToday() }));
  await assert.rejects(load([move('1', D.localToday(), '?', '5', 'x')], {}), /не понимает/); await assert.rejects(load([], { USDT: '' }), /остаток USDT/);
});

test('остаток — Funding, Earn и торговый счёт, перекладывание между ними не приход и не расход', async () => {
  const day = D.localToday(); const row = (id, dir, amt, type, text, o) => move(id, day, dir, amt, type, { descriptionEn: text, ...o });
  const list = [row('1', 'I', '579', 'Earn', 'Easy Earn | Flexible Redemption'), row('2', 'O', '579', 'Fiat', 'P2P Sale'), row('3', 'I', '0.12', 'Earn', 'Easy Earn | Flexible Interest Distribution'),
    row('4', 'O', '50', 'Earn', 'Easy Earn | Flexible Subscription'), row('5', 'O', '7', 'Transfer', 'Transfer to Unified Trading Account'), row('6', 'O', '3', 'Withdraw', 'Withdraw')];
  const load = (o) => net((url) => (url.pathname.endsWith('query-api') ? info() : money({ FUND: { USDT: '1' }, UNIFIED: { USDT: '7', USDC: '20' }, ...o })(url) ?? ok({ list })), () => readBybit(own, { USDT: day })).then(([x]) => x);
  const got = await load({ earn: [{ coin: 'USDT', amount: '1000.5' }, { coin: 'BTC', amount: 'x' }] });
  assert.deepEqual([got.coins.USDT.closing, got.coins.USDT.places, got.totals], [1008.5, { funding: 1, trade: 7, earn: 1000.5 }, { USDT: 1008.5, USDC: 20 }]);
  assert.deepEqual(got.coins.USDT.lines.map((l) => l.amount), [-3, 0.12, -579]); assert.equal(got.coins.USDT.raw.moves.length, 6);
  // у ключа нет права на Earn: сумма из общей сводки, но не из устаревшей
  const overview = (snapshotTime) => ok({ list: [{ accountType: 'Earn', snapshotTime: String(snapshotTime), categories: [{ category: 'Easy', coinDetail: [{ coin: 'USDT', equity: '900' }] }] }, { accountType: 'FundingAccount', coinDetail: [{ coin: 'USDT', equity: '1' }] }] });
  const after = Number(at(day)) * 1000; assert.equal((await load({ earn: 10005, overview: overview(after + 1) })).coins.USDT.closing, 908);
  await assert.rejects(load({ earn: 10005, overview: overview(after - 1) }), /не обновил/); await assert.rejects(load({ earn: 10005 }), /«Earn»/); await assert.rejects(load({ earn: 10006 }), /Слишком много/);
});

test('продажа P2P частями — одна строка, торговый счёт: обмен по заявке, пополнение снаружи, перевод с Funding не двоится', async () => {
  const day = D.localToday(); const t = Number(at(day, 0)); const when = { createTime: String(t) };
  const list = [move('4', day, 'I', '40', 'Transfer in', { descriptionEn: 'Transfer from Unified Trading Account', ...when }), move('2', day, 'O', '89.75', 'Fiat', { descriptionEn: 'P2P Sale', createTime: String(t + 1) }), move('1', day, 'O', '0.25', 'Fiat', { descriptionEn: 'P2P Sale', ...when }), move('3', day, 'O', '90', 'Fiat', { descriptionEn: 'P2P Sale', createTime: String(t + 600) })];
  const log = (id, type, currency, change, o) => ({ id, type, currency, change, transactionTime: String(t * 1000 + 1000), orderId: '', ...o });
  const trades = [log('a', 'TRADE', 'USDC', '-30', { orderId: 'o' }), log('b', 'TRADE', 'USDC', '-20', { orderId: 'o' }), log('c', 'TRADE', 'USDT', '49.9', { orderId: 'o' }), log('d', 'TRANSFER_OUT', 'USDT', '-40'), log('e', 'TRANSFER_IN', 'USDC', '100'), log('f', 'FLEXIBLE_STAKING_SUBSCRIPTION', 'USDT', '-5')];
  const load = (o) => net((url) => (url.pathname.endsWith('query-api') ? info() : money(o)(url) ?? ok({ list })), () => readBybit(own, { USDT: day, USDC: day })).then(([x]) => x);
  const { coins, blind } = await load({ log: trades }); assert.equal(blind, false);
  assert.deepEqual(coins.USDT.lines.map((l) => [l.amount, l.text]), [[-90, 'Fiat: P2P Sale'], [-90, 'Fiat: P2P Sale'], [49.9, SWAP]]);
  assert.deepEqual(coins.USDC.lines.map((l) => [l.amount, l.text]), [[100, 'Торговый счёт: transfer in'], [-50, SWAP]]);
  assert.equal((await load({ log: null })).blind, true); await assert.rejects(load({ log: [log('a', 'TRADE', 'USDT', '')] }), /не понимает/);
  // обмен USDC на USDT между двумя сверками — один перевод
  const doc = (id, accountId, lines) => ({ id, type: 'doc', kind: 'statement', name: 'Bybit', accountId, from: day, to: day, open: true, feed: 'bybit', lines });
  const s = build({ id: 'c', type: 'account', name: 'C', currency: 'USDC', opening: 0 }, { id: 'a', type: 'account', name: 'T', currency: 'USDT', opening: 0 }, doc('dc', 'c', coins.USDC.lines), doc('dt', 'a', coins.USDT.lines));
  const row = R.reconcile(s, D.get(s, 'dt'), day).missing.find((r) => r.text === SWAP); const pair = R.pairOf(s, D.get(s, 'dt'), row, day); const got = R.transferOf(row, D.get(s, 'dt'), pair);
  assert.deepEqual([got.accountId, got.toAccountId, got.amount, got.toAmount, Math.round(got.loss * 10) / 10], ['c', 'a', 50, 49.9, 0.2]); assert.deepEqual(problems({ ...got, id: 'x' }), []);
});

const today = '2027-01-05';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
test('обмен монет: закрытие одной сверки не прибавляет его к общей сумме, учтённый руками второй раз не пишется', () => {
  const doc = (id, accountId, closing, lines) => ({ id, type: 'doc', kind: 'statement', name: 'Bybit', accountId, from: '2027-01-02', to: today, since: '2027-01-02', open: true, feed: 'bybit', closing, lines });
  const swap = (amount) => ({ date: '2027-01-03', amount, text: SWAP }); const all = (st) => { const b = D.balances(st, today); return [b.a, b.c]; };
  const out500 = { date: '2027-01-04', amount: -500, text: 'Withdraw' };
  const s = build({ id: 'a', type: 'account', name: 'T', currency: 'USDT', opening: 650 }, { id: 'c', type: 'account', name: 'C', currency: 'USDC', opening: 751 }, doc('dt', 'a', 350, [swap(200), out500]), doc('dc', 'c', 551, [swap(-200)]));
  for (const id of ['dt', 'dc']) { const x = R.closeDoc(s, D.get(s, id), today, 2); assert.deepEqual(all(x), [id === 'dt' ? 350 : 850, 551]); assert.equal(D.list(x, 'tx').filter((t) => t.kind === 'transfer').length, 1); }
  const both = R.closeDoc(R.closeDoc(s, D.get(s, 'dt'), today, 2), D.get(s, 'dc'), today, 3); assert.deepEqual(all(both), [350, 551]);
  // остаток второй монеты уже поправили: через начальный остаток или выравниванием на близкую сумму
  for (const by of [(x) => D.moveBalance(x, 'c', -200, { today, opening: true }, 2), (x) => D.moveBalance(x, 'c', -199, { today }, 2)]) {
    const x = by(s); assert.equal(D.list(R.putSwaps(x, D.get(x, 'dt'), today), 'tx').filter((t) => t.kind === 'transfer').length, 0);
  }
});
test('монета без счёта: её выносят с общего счёта, сумма прежняя, обмен и движения сходятся', () => {
  // на счёте записаны обе монеты: было 1000, вывели 100, значит 900. На бирже 350 USDT и 551 USDC
  const near = { id: 'a', type: 'account', name: 'Биржа USDT', currency: 'USDT', opening: 1000 };
  const s = build(near, { id: 't', type: 'tx', kind: 'expense', date: '2027-01-02', accountId: 'a', amount: 100, category: 'x' });
  const usdt = { id: 'dt', from: '2027-01-02', today, closing: 350, lines: [{ date: '2027-01-02', amount: -100, text: 'Withdraw' }, { date: '2027-01-03', amount: 199.8, text: SWAP }] };
  const usdc = { id: 'dc', from: '2027-01-02', today, closing: 551, lines: [{ date: '2027-01-02', amount: 1, text: 'Interest' }, { date: '2027-01-03', amount: -200, text: SWAP }] };
  assert.equal(R.isMixed(s, near, 350, 551, today), true); assert.equal(R.isMixed(build({ ...near, opening: 360 }), near, 350, 551, today), false);
  const account = { id: 'c', type: 'account', name: 'Биржа USDC', currency: 'USDC', locked: false };
  const got = R.addCoin(s, account, near, usdc, 2); let x = D.put(got.state, R.feedDoc(got.state, { ...usdt, accountId: 'a' }), 2);
  const sum = (st) => Object.values(D.balances(st, today)).reduce((a, b) => a + b, 0);
  assert.equal(sum(x), 900); assert.deepEqual([D.get(x, 'c').opening, D.get(x, 'a').opening], [750, 250]); assert.deepEqual(problems(D.get(x, 'dc')), []);
  assert.deepEqual(R.feedTotal(x, ['a', 'c'], today), { coins: [{ currency: 'USDT', sum: 350 }, { currency: 'USDC', sum: 551 }], usd: 901, app: 900 });
  const doc = D.get(x, 'dc'); const row = R.reconcile(x, doc, today).missing.find((r) => r.text === SWAP);
  x = D.put(x, { ...R.transferOf(row, doc, R.pairOf(x, doc, row, today)), id: 'sw' }, 3);
  const left = (id) => { const r = R.reconcile(x, D.get(x, id), today); return [r.diff, r.missing.map((m) => m.amount), r.earlier]; };
  assert.deepEqual(left('dc'), [1, [1], 0]); assert.deepEqual(left('dt'), [0.2, [], 0.2]);
  // повтор помнит начало, хотя первая операция позже; без соседа сумма растёт
  assert.equal(R.feedFrom(x, 'c', today), '2027-01-02'); assert.equal(sum(R.addCoin(s, account, null, usdc, 2).state), 1650);
});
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
