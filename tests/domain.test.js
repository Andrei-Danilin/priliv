import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const rates = { id: 'rates', type: 'rates', values: { ARS: { v: 1000 }, EUR: { v: 0.9 }, RUB: { v: 80 } } };
const usd = { id: 'u', type: 'account', name: 'Dollaria', currency: 'USD', opening: 1000 };
const ars = { id: 'a', type: 'account', name: 'Pesobank', currency: 'ARS', opening: 500000 };
const rub = { id: 'r', type: 'account', name: 'Рублёв', currency: 'RUB', opening: 80000, locked: true };
const rule = (o) => ({ type: 'rule', currency: 'USD', freq: 'month', interval: 1, ...o });

test('31-е число не съезжает после короткого месяца', () => {
  assert.deepEqual(D.occurrences({ freq: 'month', start: '2026-12-31' }, '2026-12-01', '2027-04-30'),
    ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
});
test('недели, интервалы, разовые, дата окончания', () => {
  assert.equal(D.occurrences({ freq: 'week', interval: 2, start: '2027-01-01' }, '2027-01-01', '2027-01-31').length, 3);
  assert.deepEqual(D.occurrences({ freq: 'month', interval: 3, start: '2027-01-10', end: '2027-06-01' }, '2027-01-01', '2027-12-31'), ['2027-01-10', '2027-04-10']);
  assert.deepEqual(D.occurrences({ freq: 'once', start: '2027-01-10' }, '2027-02-01', '2027-12-31'), []);
});
test('остатки: доход, расход, перевод, будущее не считается', () => {
  const s = build(rates, usd, ars,
    { id: 't1', type: 'tx', kind: 'income', date: '2026-12-01', accountId: 'u', amount: 200 },
    { id: 't2', type: 'tx', kind: 'expense', date: '2026-12-02', accountId: 'a', amount: 100000 },
    { id: 't3', type: 'tx', kind: 'transfer', date: '2026-12-03', accountId: 'u', toAccountId: 'a', amount: 100, toAmount: 98000 },
    { id: 't4', type: 'tx', kind: 'income', date: '2027-01-01', accountId: 'u', amount: 999 });
  assert.deepEqual(D.balances(s, '2026-12-26'), { u: 1100, a: 498000 });
});
test('индексация: ступени каждые N месяцев', () => {
  const r = { amount: 100, index: { pct: 10, every: 3, next: '2027-02-01' } };
  near(D.amountAt(r, '2027-01-31'), 100); near(D.amountAt(r, '2027-02-01'), 110);
  near(D.amountAt(r, '2027-04-30'), 110); near(D.amountAt(r, '2027-05-01'), 121);
});
test('подтверждённое и пропущенное не попадает в ожидаемое, просрочка помечается', () => {
  const s = build(rates, usd, rule({ id: 'x', kind: 'income', name: 'З/п', accountId: 'u', amount: 100, start: '2026-11-05', delay: 3, skips: ['2027-01-05'] }),
    { id: 't', type: 'tx', kind: 'income', date: '2026-11-07', accountId: 'u', amount: 100, ruleId: 'x', ruleDate: '2026-11-05' });
  const p = D.pending(s, '2026-12-26', '2027-02-28');
  assert.deepEqual(p.map((e) => [e.date, e.latest, e.late, e.when]), [['2026-12-05', '2026-12-08', true, '2026-12-26'], ['2027-02-05', '2027-02-08', false, '2027-02-08']]);
});
test('смена числа не воскрешает прошлые подтверждённые даты', () => {
  const r = rule({ id: 'x', kind: 'income', name: 'З/п', accountId: 'u', amount: 100, start: '2026-10-05' });
  const done = ['2026-10-05', '2026-11-05', '2026-12-05'].map((d) => ({ id: d, type: 'tx', kind: 'income', date: d, accountId: 'u', amount: 100, ruleId: 'x', ruleDate: d }));
  const moved = D.reschedule(r, { ...r, start: '2026-10-07' }, '2026-12-26');
  const dates = (x) => D.pending(build(rates, usd, x, ...done), '2026-12-26', '2027-02-28').map((e) => e.date);
  assert.deepEqual(dates(moved), ['2027-01-07', '2027-02-07']);
  assert.deepEqual(dates(D.reschedule(moved, { ...moved, amount: 200 }, '2026-12-27')), ['2027-01-07', '2027-02-07']);
  assert.equal(D.reschedule(null, r, '2026-12-26').from, undefined);
});
test('доход считается по поздней дате', () => {
  const s = build(rates, usd, rule({ id: 'x', kind: 'income', name: 'З/п', accountId: 'u', amount: 100, start: '2027-01-05', delay: 5 }));
  const f = D.forecast(s, '2026-12-26', 1);
  const at = (d) => f.accounts.u.series[f.dates.indexOf(d)];
  assert.equal(at('2027-01-09'), 1000); assert.equal(at('2027-01-10'), 1100);
});
test('доход, чья поздняя дата за горизонтом, не ломает итоги', () => {
  const s = build(rates, usd, rule({ id: 'x', kind: 'income', name: 'З/п', accountId: 'u', amount: 100, start: '2027-01-30', delay: 5, freq: 'once' }));
  const f = D.forecast(s, '2026-12-26', 1);
  assert.equal(f.months.at(-1).income, 0); assert.equal(f.total.at(-1), 1000);
});
test('сходимость: конец = начало + доход − расход − потери, помесячно', () => {
  const s = build(rates, usd, ars, rub,
    rule({ id: 'i1', kind: 'income', name: 'A', accountId: 'u', amount: 3000, start: '2027-01-05', delay: 4 }),
    rule({ id: 'i2', kind: 'income', name: 'B', accountId: 'r', amount: 90000, currency: 'RUB', start: '2027-01-31' }),
    rule({ id: 'e1', kind: 'expense', name: 'Аренда', accountId: 'a', amount: 900000, currency: 'ARS', start: '2027-01-10', index: { pct: 8, every: 3, next: '2027-03-01' } }),
    rule({ id: 'b1', kind: 'expense', name: 'Еда', category: 'Еда', accountId: 'a', amount: 600, freq: 'budget', start: '2026-12-26' }),
    rule({ id: 't1', kind: 'transfer', name: 'USD в ARS', accountId: 'u', toAccountId: 'a', amount: 1500, start: '2027-01-08', loss: 2 }));
  for (const m of [2, 3, 4, 5, 6]) {
    const f = D.forecast(s, '2026-12-26', m);
    assert.equal(f.months.length, m + 1);
    let prev = f.startTotal;
    for (const r of f.months) { near(r.end, prev + r.income - r.expense - r.loss); prev = r.end; }
    near(f.total[0] - f.free[0], 1000);
  }
  const f = D.forecast(s, '2026-12-26', 1);
  near(f.months[1].loss, 30); near(f.months[1].expense, 900 + 600); near(f.months[1].income, 3000 + 1125);
});
test('бюджет: пропорция первого месяца, факт уменьшает остаток', () => {
  const b = rule({ id: 'b', kind: 'expense', name: 'Еда', category: 'Еда', accountId: 'a', amount: 310, freq: 'budget', start: '2026-12-22' });
  const s = build(rates, usd, ars, b,
    { id: 't0', type: 'tx', kind: 'expense', category: 'Еда', date: '2026-12-10', accountId: 'u', amount: 500 },
    { id: 't1', type: 'tx', kind: 'expense', category: 'Еда', date: '2026-12-24', accountId: 'a', amount: 40000 },
    { id: 't2', type: 'tx', kind: 'expense', category: 'Дом', date: '2026-12-24', accountId: 'a', amount: 40000 });
  const m = D.budgetMonth(s, b, '2026-12', '2026-12-26');
  near(m.planned, 100); near(m.spent, 40); near(m.left, 60);
  near(D.budgetMonth(s, b, '2027-01', '2026-12-26').left, 310);
});
test('пополнения: по одному в месяц, накопительно', () => {
  const dates = ['2027-01-30', '2027-01-31', '2027-02-01', '2027-02-02'];
  assert.deepEqual(D.topups([10, -50, -50, -80], dates), [{ date: '2027-01-31', amount: 50 }, { date: '2027-02-02', amount: 30 }]);
  assert.deepEqual(D.topups([10, 0, 5, 1], dates), []);
});
test('нет курса — валюта в missing, а не молчаливый ноль', () => {
  const f = D.forecast(build(usd, rub), '2026-12-26', 2);
  assert.deepEqual(f.missing, ['RUB']); assert.equal(f.startTotal, 1000);
});
test('слияние: поздняя правка побеждает, удаление сохраняется, порядок не важен', () => {
  const a = D.put(D.put(D.emptyState(), { id: '1', type: 'tx', n: 1 }, 10), { id: '2', type: 'tx' }, 10);
  const b = D.remove(D.put(a, { id: '1', type: 'tx', n: 2 }, 20), '2', 30);
  for (const m of [D.merge(a, b), D.merge(b, a)]) {
    assert.equal(m.items['1'].n, 2); assert.equal(D.list(m, 'tx').length, 1); assert.ok(D.sameState(m, b));
  }
  assert.ok(!D.sameState(a, b));
});
test('разбор чисел', () => {
  for (const [s, v] of [['1 234,56', 1234.56], ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1.500', 1500], ['1.500.000', 1500000], ['0,125', 0.125], ['12,5', 12.5], ['850000', 850000]]) assert.equal(D.parseNum(s), v, s);
  assert.equal(D.parseNum('82.398', { thousands: false }), 82.398);
  for (const s of ['', 'abc', '1,2,3x', '-']) assert.ok(Number.isNaN(D.parseNum(s)), s);
});
test('потери перевода и статистика маршрутов', () => {
  near(D.transferLoss(100, 'USD', 98000, 'ARS', { USD: 1, ARS: 1000 }), 2);
  const s = build(usd, ars, { id: 't', type: 'tx', kind: 'transfer', date: '2026-12-01', accountId: 'u', toAccountId: 'a', amount: 1, toAmount: 1, route: 'P2P', loss: 2 }, { id: 't2', type: 'tx', kind: 'transfer', date: '2026-12-01', accountId: 'u', toAccountId: 'a', amount: 1, toAmount: 1, route: 'P2P', loss: 4 });
  assert.equal(D.routeStats(s)[0].avg, 3);
});
test('CSV: запятые, кавычки и формулы экранированы', () => {
  const s = build(usd, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'u', amount: 5, note: '=1+1, "a"' });
  assert.ok(D.toCsv(s).split('\n').at(-1).includes(`"'=1+1, ""a"""`));
});
test('автообновление курса не отменяет ручной курс с другого устройства', () => {
  const hour = 3600000;
  const base = D.put(D.emptyState(), { id: 'rates', type: 'rates', arsSource: 'cripto', values: { ARS: { v: 1700 }, EUR: { v: 0.9 } }, date: '2026-12-25' }, hour);
  const phone = D.put(base, { ...D.get(base, 'rates'), arsSource: 'blue', values: { ARS: { v: 1500, manual: true }, EUR: { v: 0.9 } } }, 2 * hour);
  // второе устройство ещё не видело правку и обновило курсы на следующий день
  const second = D.refreshRates(base, { ARS: 1744, EUR: 0.93 }, '2026-12-26');
  assert.equal(D.get(second, 'rates').values.ARS.v, 1744); assert.equal(D.get(second, 'rates').date, '2026-12-26');
  for (const m of [D.merge(phone, second), D.merge(second, phone)]) {
    assert.deepEqual(D.get(m, 'rates').values.ARS, { v: 1500, manual: true }); assert.equal(D.get(m, 'rates').arsSource, 'blue');
    const next = D.get(D.refreshRates(m, { ARS: 1744, EUR: 0.93 }, '2026-12-26'), 'rates');
    assert.deepEqual(next.values, { ARS: { v: 1500, manual: true }, EUR: { v: 0.93 } });
  }
  // новое устройство без записи о курсах
  assert.equal(D.get(D.merge(D.refreshRates(D.emptyState(), { ARS: 1744 }, '2026-12-26'), phone), 'rates').values.ARS.v, 1500);
});
test('план с удалённым счётом находится, пока его платежи ещё впереди', () => {
  const pay = (o) => rule({ kind: 'expense', name: 'Аренда', accountId: 'u', amount: 900, start: '2027-01-10', ...o });
  const s = build(rates, usd, ars, pay({ id: 'month' }), pay({ id: 'other', accountId: 'a' }), pay({ id: 'paused', paused: true }),
    pay({ id: 'ended', start: '2026-01-10', end: '2026-12-01', from: '2026-12-26' }), pay({ id: 'budget', freq: 'budget', category: 'Еда' }),
    pay({ id: 'oldBudget', freq: 'budget', start: '2026-01-01', end: '2026-11-30' }), pay({ id: 'year', interval: 12, start: '2026-12-01' }),
    pay({ id: 'paid', freq: 'once', start: '2026-12-01' }), { id: 't', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'u', amount: 900, ruleId: 'paid', ruleDate: '2026-12-01' },
    pay({ id: 'in', kind: 'transfer', accountId: 'a', toAccountId: 'u' }));
  assert.deepEqual(D.orphanRules(s, '2026-12-26'), []);
  assert.deepEqual(D.orphanRules(D.remove(s, 'u'), '2026-12-26').map((r) => r.id).sort(), ['budget', 'in', 'month', 'year']);
});
test('выписка прежних версий: удаление возвращает всё как было', () => {
  const s = build(usd, { id: 'old', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'u', amount: 50 });
  const txs = [{ id: 'x1', type: 'tx', kind: 'income', date: '2026-12-02', accountId: 'u', amount: 300, docId: 'd' }, { id: 'x2', type: 'tx', kind: 'expense', date: '2026-12-03', accountId: 'u', amount: 20, docId: 'd' }];
  const doc = (keep) => ({ id: 'd', type: 'doc', kind: 'statement', accountId: 'u', keep });
  const on = (x) => D.balances(x, '2026-12-26').u;
  const add = (o, keep) => [doc(keep), ...txs].reduce((x, i) => D.put(x, i, 2), D.put(s, { ...usd, opening: o }, 2)); const kept = add(720, true); const moved = add(1000, false);
  assert.equal(on(kept), 950); assert.equal(on(moved), 1230);
  for (const x of [kept, moved]) { const back = D.removeStatement(x, 'd', '2026-12-26', 3); assert.equal(on(back), 950); assert.deepEqual(D.list(back, 'tx').map((t) => t.id), ['old']); assert.equal(D.get(back, 'u').opening, 1000); }
});
const sol = { id: 's', type: 'account', name: 'Газ', currency: 'SOL', opening: 1 };
const send = (o) => ({ id: 't', type: 'tx', kind: 'transfer', date: '2026-12-03', accountId: 'u', toAccountId: 'a', amount: 100, toAmount: 98000, fee: 2, ...o });
test('отдельная комиссия списывается со счёта отправки или со своего счёта', () => {
  const on = (o) => D.balances(build(rates, usd, ars, sol, send(o)), '2026-12-26');
  assert.deepEqual(on({}), { u: 898, a: 598000, s: 1 });
  assert.deepEqual(on({ feeCurrency: 'SOL', fee: 0.1, feeAccountId: 's' }), { u: 900, a: 598000, s: 0.9 });
  assert.deepEqual(on({ feeCurrency: 'SOL', fee: 0.1 }), { u: 900, a: 598000, s: 1 }); // счёт не указан: только в цену
  assert.deepEqual(on({ feeCurrency: 'SOL', fee: 0.1, feeAccountId: 'a' }), { u: 900, a: 598000, s: 1 }); // валюта счёта другая
  assert.deepEqual(on({ kind: 'expense' }), { u: 900, a: 500000, s: 1 });
});
test('цена перевода учитывает отдельную комиссию', () => {
  const r = D.ratesOf(build(rates));
  near(D.transferLoss(100, 'USD', 98000, 'ARS', r), 2);
  near(D.transferLoss(98, 'USD', 98000, 'ARS', r, 2), 2);
  assert.equal(D.transferLoss(98, 'USD', 98000, 'ARS', r, null), null); // нет курса комиссии
});
test('прогноз: комиссия будущего перевода — это потери, инвариант сохраняется', () => {
  for (const o of [{}, { feeCurrency: 'ARS', fee: 5000, feeAccountId: 'a' }, { feeCurrency: 'EUR', fee: 1 }]) {
    const f = D.forecast(build(rates, usd, ars, send({ date: '2027-01-05', ...o })), '2026-12-26', 2);
    const [dec, jan] = f.months;
    near(dec.end + jan.income - jan.expense - jan.loss, jan.end);
    near(jan.loss, o.fee === 5000 ? 7 : o.fee ? 2 : 4);
  }
});
test('заблокированный счёт в общей сумме, но не в доступной', () => {
  const s = (access) => D.forecast(build(rates, usd, { ...ars, access }), '2026-12-26', 2);
  near(s('blocked').startTotal, 1500); near(s('blocked').startFree, 1000); near(s('blocked').free.at(-1), 1000);
  near(s('limited').startFree, 1500);
});
const tariff = (o) => ({ id: 'w', type: 'route', name: 'SWIFT', fromCurrency: 'USD', toCurrency: 'ARS', feePct: 1, ...o });
test('цена по тарифу', () => {
  const r = D.ratesOf(build(rates));
  const c = D.routeCost(tariff({ feeFixed: 20000, feeCurrency: 'ARS', markupPct: 2 }), 1000, r);
  near(c.received, 970 * 0.98 * 1000); near(c.lost, 1000 - 970 * 0.98); near(c.pct, 4.94); assert.equal(c.full, true);
  assert.equal(D.routeCost(tariff(), 1000, r).full, false); // наценка неизвестна
  assert.equal(D.routeCost(tariff({ toCurrency: 'USD' }), 1000, r).full, true); // обмена нет
  const x = D.routeCost(tariff({ markupPct: 0, feeFixed: 1, feeCurrency: 'SOL' }), 1000, r); near(x.pct, 1); assert.equal(x.full, false);
  near(D.routeCost(tariff({ feeFixed: 500, feeCurrency: 'USD', markupPct: 0 }), 100, r).pct, 100); // комиссия больше суммы
});
test('сравнение способов: подходящие тарифы и своя история', () => {
  const s = build(rates, { ...usd, serviceId: 'b1' }, ars,
    tariff({ id: 'any', markupPct: 3 }), tariff({ id: 'own', markupPct: 0, fromServiceId: 'b1' }), tariff({ id: 'alien', markupPct: 0, feePct: 0, fromServiceId: 'b2' }), tariff({ id: 'eur', fromCurrency: 'EUR' }),
    tariff({ id: 'p2p', name: 'P2P', feePct: 0, markupPct: 0, min: 5000 }),
    send({ id: 'h1', fee: 0, route: 'P2P', loss: 1 }), send({ id: 'h2', fee: 0, route: 'P2P', loss: 3 }), send({ id: 'h3', fee: 0, route: 'Обмен', loss: 0.5 }));
  assert.equal(D.matchRoute(s, 'SWIFT', 'u', 'a').id, 'own'); // тариф сервиса точнее общего
  assert.equal(D.matchRoute(s, 'SWIFT', 'a', 'u'), null);
  const o = D.offers(s, 'u', 'a', 1000);
  assert.deepEqual(o.map((x) => x.route?.id ?? x.name), ['Обмен', 'own', 'any', 'p2p']); // вне пределов суммы — последним
  near(o.at(-1).own.avg, 2); assert.equal(o.at(-1).fits, false); assert.equal(o[0].pct, null);
});
test('источник и срок проверки', () => {
  const st = build({ id: 'settings', type: 'settings', reviewDays: 30 });
  const state = (o) => D.checkState(st, o, '2026-12-26');
  assert.equal(state({}), 'unconfirmed'); assert.equal(state({ source: 'x' }), 'unconfirmed');
  assert.equal(state({ source: 'x', checkedOn: '2026-12-01' }), ''); assert.equal(state({ source: 'x', checkedOn: '2026-11-01' }), 'stale');
  assert.equal(state({ source: 'x', checkedOn: '2026-12-20', checkAgain: '2026-12-26' }), 'stale'); assert.equal(state({ source: 'x', checkedOn: '2025-01-01', checkAgain: '2027-01-01' }), '');
});
test('удаление сервиса убирает его тарифы и отвязывает счета', () => {
  const s = D.removeService(build({ ...usd, serviceId: 'b1' }, { ...ars, serviceId: 'b2' }, { id: 'b1', type: 'service', name: 'Б', kind: 'bank' }, tariff({ id: 'own', toServiceId: 'b1' }), tariff({ id: 'any' })), 'b1', 5);
  assert.equal(D.get(s, 'b1'), null); assert.equal(D.get(s, 'own'), null); assert.ok(D.get(s, 'any'));
  assert.equal('serviceId' in D.get(s, 'u'), false); assert.equal(D.get(s, 'a').serviceId, 'b2');
});

test('подписки: отдельный список, стоимость в месяц и место в прогнозе', () => {
  const now = '2026-12-26';
  const sub = (id, amount, o = {}) => ({ id, type: 'rule', kind: 'expense', name: id, amount, currency: 'USD', accountId: 'u', freq: 'month', interval: 1, start: '2027-01-10', category: 'Подписки', ...o });
  const items = [{ id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 1000 },
    sub('месяц', 10), sub('год', 120, { interval: 12, start: '2027-01-05' }), sub('пауза', 50, { paused: true }), sub('конец', 50, { start: '2026-01-10', end: '2026-12-01' }),
    sub('без курса', 5, { currency: 'BRL', start: '2027-02-01' }), sub('еда', 300, { category: 'Еда' }), sub('бюджет', 70, { freq: 'budget' }), sub('разово', 70, { freq: 'once' })];
  const s = items.reduce((x, i) => D.put(x, i, 1), D.emptyState());
  assert.deepEqual(D.subscriptions(s, now).map((x) => [x.rule.id, x.next]).slice(0, 3), [['год', '2027-01-05'], ['месяц', '2027-01-10'], ['без курса', '2027-02-01']]);
  assert.deepEqual(D.subscriptions(s, now).slice(3).map((x) => x.next), [null, null]);
  assert.deepEqual(D.monthlyTotal(s, D.subscriptions(s, now).filter((x) => x.next).map((x) => x.rule), now), { month: 20, base: 'USD', missing: ['BRL'] });
  // подтверждённое списание уходит, следующим становится другое
  const paid = D.put(s, { id: 't', type: 'tx', kind: 'expense', date: now, accountId: 'u', amount: 120, category: 'Подписки', ruleId: 'год', ruleDate: '2027-01-05' }, 1);
  assert.equal(D.subscriptions(paid, now).find((x) => x.rule.id === 'год').next, '2028-01-05');
  const only = [items[0], items[1], items[2]].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  assert.equal(D.forecast(only, now, 2).accounts.u.series.at(-1), 860);
});

// ---------- доходы и декларации ----------
const inc = (id, date, amount, o = {}) => ({ id, type: 'tx', kind: 'income', date, accountId: 'u', amount, ...o });
const law = (o) => ({ id: 'l1', type: 'law', kind: 'declaration', name: 'Годовая', country: 'US', scope: 'income', due: [{ year: 2026, date: '2027-06-15' }, { year: 2025, date: '2026-06-15' }], ...o });
test('декларации: срок, подача и суммы дохода за отчётный год', () => {
  const s = build(usd, ars, law(), inc('i1', '2026-03-01', 100, { declarationIds: ['l1'] }), inc('i2', '2026-04-01', 50, { declarationIds: ['l1', 'l2'] }), inc('i3', '2026-04-01', 1000, { accountId: 'a', declarationIds: ['l1'] }),
    inc('i4', '2025-04-01', 7, { declarationIds: ['l1'] }), inc('i5', '2026-05-01', 9), { id: 'f', type: 'filing', lawId: 'l1', year: 2025, date: '2026-06-01' });
  const [a, b] = D.declarations(s, '2026-12-26');
  assert.deepEqual([a.year, a.state, b.year, b.state], [2025, 'filed', 2026, 'later']);
  assert.deepEqual(b.sums, { USD: 150, ARS: 1000 }); assert.equal(b.n, 3); assert.deepEqual(a.sums, { USD: 7 });
  const at = (today) => D.declarations(build(usd, law()), today).map((d) => d.state);
  assert.deepEqual(at('2026-06-16'), ['late', 'later']); assert.deepEqual(at('2026-06-15'), ['soon', 'later']); assert.deepEqual(at('2026-05-16'), ['soon', 'later']); assert.deepEqual(at('2026-05-15'), ['later', 'later']);
});
const monthly = (o) => law({ due: [], every: 'month', start: '2026-11-20', ...o });
const periods = (s, today, to) => D.declarations(s, today, to).map((d) => [d.year, d.month, d.date, d.state]);
test('декларация каждый месяц и квартал: период считается от срока', () => {
  assert.deepEqual(periods(build(monthly()), '2026-12-15'), [[2026, 10, '2026-11-20', 'late'], [2026, 11, '2026-12-20', 'soon']]);
  assert.deepEqual(periods(build(monthly({ lag: 0 })), '2026-12-01', '2027-01-31'), [[2026, 11, '2026-11-20', 'late'], [2026, 12, '2026-12-20', 'later'], [2027, 1, '2027-01-20', 'later']]);
  assert.deepEqual(periods(build(monthly({ every: 'quarter', start: '2027-01-31' })), '2026-12-26', '2027-12-31'), [[2026, 10, '2027-01-31', 'later'], [2027, 1, '2027-04-30', 'later'], [2027, 4, '2027-07-31', 'later'], [2027, 7, '2027-10-31', 'later']]);
  assert.deepEqual(periods(build(monthly({ start: '2028-01-20' })), '2026-12-26'), [[2027, 12, '2028-01-20', 'later']]); // первый срок далеко, но виден
  assert.deepEqual(periods(build(monthly({ to: '2026-11-30' })), '2026-12-26', '2027-12-31').map((x) => x[1]), [10, 11]);
});
test('декларация за месяц: своя подача и доходы только этого месяца', () => {
  const filed = { id: 'f', type: 'filing', lawId: 'l1', year: 2026, month: 10, date: '2026-11-18', due: '2026-11-20' };
  const s = build(usd, monthly(), filed, inc('i1', '2026-10-31', 5, { declarationIds: ['l1'] }), inc('i2', '2026-11-01', 7, { declarationIds: ['l1'] }));
  const [oct, nov] = D.declarations(s, '2026-12-15');
  assert.deepEqual([oct.state, oct.sums, nov.state, nov.sums], ['filed', { USD: 5 }, 'soon', { USD: 7 }]);
  // расписание сменили: поданное не пропадает
  assert.deepEqual(periods(D.put(s, monthly({ start: '2026-12-22' }), 5), '2026-12-15'), [[2026, 10, '2026-11-20', 'filed'], [2026, 11, '2026-12-22', 'soon']]);
  const q = D.declarations(build(usd, monthly({ every: 'quarter', start: '2027-01-20' }), inc('i1', '2026-10-01', 1, { declarationIds: ['l1'] }), inc('i2', '2026-12-31', 1, { declarationIds: ['l1'] }), inc('i3', '2026-09-30', 1, { declarationIds: ['l1'] })), '2026-12-26');
  assert.equal(q[0].n, 2);
});
test('налог у декларации: неизвестен, в плане, оплачен, платить нечего', () => {
  const tax = (...x) => { const t = D.declarations(build(usd, law({ due: [{ year: 2026, date: '2027-01-15' }], ...x[0] }), ...x.slice(1)), '2026-12-26')[0].tax; return t && [t.state, t.date]; };
  const id = D.taxRuleId('l1', 2026);
  const plan = rule({ id, kind: 'expense', name: 'Налог', amount: 90, freq: 'once', start: '2027-01-18' });
  const paid = { id: 't', type: 'tx', kind: 'expense', date: '2027-01-02', accountId: 'u', amount: 90, category: 'Налоги', ruleId: id, ruleDate: '2027-01-18' };
  assert.equal(tax({}), null);
  assert.deepEqual(tax({ pay: true, payAfter: 1 }), ['open', '2027-01-16']);
  assert.deepEqual(tax({ pay: true }, plan), ['planned', '2027-01-18']);
  assert.deepEqual(tax({ pay: true }, { ...plan, skips: ['2027-01-18'] }), ['none', '2027-01-18']);
  assert.deepEqual(tax({ pay: true }, plan, paid), ['paid', '2027-01-18']);
  // дату сдвинули после оплаты: прогноз снова ждёт платёж, и декларация говорит то же
  assert.deepEqual(tax({ pay: true }, { ...plan, start: '2027-01-25' }, paid), ['planned', '2027-01-25']);
  assert.deepEqual(tax({ pay: true }, { ...plan, paused: true }), ['paused', '2027-01-18']);
  assert.deepEqual(D.deadlines(build(usd, law({ due: [{ year: 2026, date: '2027-01-15' }], pay: true }), { ...plan, paused: true }), '2026-12-26', '2027-02-01').map((x) => x.kind), ['filing', 'tax']);
  assert.equal(tax({ pay: true }, paid)[0], 'paid'); // запись плана удалили, оплата осталась
  assert.equal(tax({ pay: true }, { id: 'f', type: 'filing', lawId: 'l1', year: 2026, date: '2026-12-20', noTax: true })[0], 'none');
  assert.notEqual(D.taxRuleId('l1', 2026, 1), D.taxRuleId('l1', 2026, 11));
});
const remind = (o) => ({ id: 'n1', type: 'reminder', name: 'Продлить', start: '2027-01-02', freq: 'once', ...o });
const lines = (xs) => xs.map((x) => [x.kind, x.date, x.state]);
test('свои напоминания: пропущенные собираются в одно, отметка закрывает и прошлые', () => {
  const at = (o, to = '2027-01-31') => lines(D.deadlines(build(remind(o)), '2026-12-26', to)).map((x) => x.slice(1));
  assert.deepEqual(at({}), [['2027-01-02', 'soon']]); assert.deepEqual(at({ before: 3 }), [['2027-01-02', 'later']]); assert.deepEqual(at({ doneTo: '2027-01-02' }), []);
  assert.deepEqual(at({ freq: 'month', start: '2026-09-10' }), [['2026-12-10', 'late'], ['2027-01-10', 'later']]);
  assert.deepEqual(at({ freq: 'month', start: '2026-09-10', doneTo: '2026-12-10' }), [['2027-01-10', 'later']]);
  // отметили заранее: следующий раз раз в два года всё равно виден
  assert.equal(D.nextOwn(remind({ freq: 'month', interval: 24, doneTo: '2027-01-02' }), '2026-12-26'), '2029-01-02');
  assert.equal(D.nextOwn(remind({ start: '2030-05-05' }), '2026-12-26'), '2030-05-05'); assert.equal(D.nextOwn(remind({ doneTo: '2027-01-02' }), '2026-12-26'), undefined);
  assert.deepEqual(D.doneReminders(build(remind({ doneTo: '2027-01-02' }), remind({ id: 'n2', freq: 'month', doneTo: '2027-01-02' }))).map((r) => r.id), ['n1']);
});
test('напоминание к записи: название с записью, список по записи, удаление записи его не трогает', () => {
  const music = { id: 'm', type: 'rule', kind: 'expense', name: 'Музыка', amount: 5, currency: 'USD', accountId: 'usd', freq: 'month', interval: 1, start: '2027-01-10', paused: true };
  const s = build(usd, music, { id: 't', type: 'tx', kind: 'transfer', date: '2026-12-20', accountId: 'usd', amount: 1 }, remind({ ruleId: 'm' }), remind({ id: 'n2', name: 'Проверить музыку', start: '2026-12-30', ruleId: 'm' }), remind({ id: 'n3', txId: 't' }), remind({ id: 'n4', ruleId: 'm', doneTo: '2027-01-02' }));
  const names = (x) => D.deadlines(x, '2026-12-26', '2027-01-31').map((y) => y.name);
  assert.deepEqual(names(s), ['Проверить музыку (Музыка)', 'Продлить (Музыка)', 'Продлить (Перевод)']);
  assert.deepEqual(D.remindersOf(s, { ruleId: 'm' }, '2026-12-26').map((x) => [x.item.id, x.date]), [['n2', '2026-12-30'], ['n1', '2027-01-02']]);
  assert.deepEqual(names(D.remove(D.remove(s, 'm'), 't')), ['Проверить музыку', 'Продлить', 'Продлить']);
});
test('правка напоминания: заметка не сбивает расписание, новая дата начинает его заново', () => {
  const prev = remind({ freq: 'month', start: '2026-10-31', doneTo: '2027-01-31' });
  const form = (o) => D.remindAgain(prev, { ...prev, start: '2027-02-28', ...o }, '2027-02-28');
  assert.deepEqual(form({ note: 'x' }), { ...prev, note: 'x' });
  assert.deepEqual([form({ start: '2027-01-15' }).start, form({ start: '2027-01-15' }).doneTo], ['2027-01-15', undefined]);
  assert.deepEqual([form({ interval: 2 }).start, form({ interval: 2 }).doneTo], ['2027-02-28', undefined]);
});
test('напоминания собирают расходы плана, декларации, налоги и свои', () => {
  const s = build(usd, rule({ id: 'e', kind: 'expense', name: 'Аренда', accountId: 'u', amount: 1, start: '2026-12-20' }), rule({ id: 'y', kind: 'expense', name: 'Домен', accountId: 'u', amount: 1, interval: 12, start: '2027-06-01' }),
    rule({ id: 'i', kind: 'income', name: 'Зарплата', accountId: 'u', amount: 1, start: '2026-12-20' }), rule({ id: 'b', kind: 'expense', name: 'Еда', category: 'Еда', accountId: 'u', amount: 1, freq: 'budget', start: '2026-12-01' }),
    monthly({ pay: true, start: '2026-12-30' }), remind());
  const all = D.reminders(s, '2026-12-26');
  assert.deepEqual(lines(all), [['rule', '2026-12-20', 'late'], ['filing', '2026-12-30', 'soon'], ['tax', '2026-12-30', 'soon'], ['own', '2027-01-02', 'soon'], ['rule', '2027-01-20', 'later'], ['rule', '2027-06-01', 'later']]);
  assert.deepEqual(D.urgent(all).map((x) => x.kind), ['rule', 'filing', 'tax', 'own']);
  // сумма налога известна: он приходит расходом плана, а не вторым напоминанием
  const known = D.put(s, rule({ id: D.taxRuleId('l1', 2026, 11), kind: 'expense', name: 'Налог', amount: 9, freq: 'once', start: '2026-12-30' }), 5);
  assert.deepEqual(D.reminders(known, '2026-12-26').filter((x) => x.date === '2026-12-30').map((x) => x.kind).sort(), ['filing', 'rule']);
});
test('чего не хватает в учёте дохода', () => {
  assert.deepEqual(D.incomeGaps({}), ['origin', 'proof', 'declarations']);
  assert.deepEqual(D.incomeGaps({ origin: 'salary', proof: 'папка', declarationIds: ['l1'] }), []); assert.deepEqual(D.incomeGaps({ origin: 'gift', proof: 'x', declarationIds: [] }), ['declarations']);
});
test('удаление декларации убирает подачи и отвязывает доходы', () => {
  const s = D.removeLaw(build(usd, law(), { id: 'f', type: 'filing', lawId: 'l1', year: 2025, date: '2026-06-01' }, inc('i1', '2026-03-01', 1, { declarationIds: ['l1', 'l2'] }), inc('i2', '2026-03-01', 1, { declarationIds: ['l1'] })), 'l1', 5);
  assert.equal(D.get(s, 'l1'), null); assert.equal(D.get(s, 'f'), null); assert.deepEqual(D.get(s, 'i1').declarationIds, ['l2']); assert.equal('declarationIds' in D.get(s, 'i2'), false);
});
const flat = (parts) => parts.map((p) => [p.from, Math.round(p.amount * 100) / 100, p.confirmed]);
test('откуда деньги: сначала уходят самые ранние поступления', () => {
  const s = build({ ...usd, opening: 100 }, ars, inc('i1', '2026-01-10', 200, { proof: 'договор' }), inc('i2', '2026-02-10', 300),
    { id: 'e', type: 'tx', kind: 'expense', date: '2026-02-15', accountId: 'u', amount: 150 },
    { id: 't', type: 'tx', kind: 'transfer', date: '2026-03-01', accountId: 'u', toAccountId: 'a', amount: 200, toAmount: 190000 },
    inc('i3', '2026-04-01', 999));
  assert.deepEqual(flat(D.originOf(s, 't')), [['i1', 150, true], ['i2', 50, false]]);
  assert.deepEqual(flat(D.moneyOf(s, 'u', '2026-03-01')), [['i2', 250, false]]);
  // на счёте получателя сначала старый остаток, доли прихода сохраняются
  assert.deepEqual(flat(D.moneyOf(s, 'a', '2026-03-01')), [['a', 500000, false], ['i1', 142500, true], ['i2', 47500, false]]);
});
test('откуда деньги: цепочка в один день, комиссия, нехватка', () => {
  const eur = { id: 'e', type: 'account', name: 'Е', currency: 'EUR', opening: 0 };
  const move = (id, a, b, amount, toAmount, o = {}) => ({ id, type: 'tx', kind: 'transfer', date: '2026-03-01', accountId: a, toAccountId: b, amount, toAmount, ...o });
  // второй перевод записан раньше первого, но без первого его не из чего сделать
  const s = build({ ...usd, opening: 0 }, { ...ars, opening: 0 }, eur, move('a2', 'a', 'e', 90000, 80), move('z1', 'u', 'a', 90, 90000, { fee: 10 }), inc('i1', '2026-03-01', 100, { proof: 'x' }));
  assert.deepEqual(flat(D.originOf(s, 'a2')), [['i1', 90000, true]]); assert.deepEqual(D.moneyOf(s, 'u', '2026-03-01'), []);
  // денег не хватило: недостача неизвестна, следующий доход сначала её закрывает
  const m = build({ ...usd, opening: 40, proof: 'выписка' }, { ...ars, opening: 0 }, move('t', 'u', 'a', 100, 100000), inc('i1', '2026-03-05', 80));
  assert.deepEqual(flat(D.originOf(m, 't')), [['u', 40, true], [null, 60, false]]); assert.deepEqual(flat(D.moneyOf(m, 'u', '2026-03-05')), [['i1', 20, false]]);
  for (const d of ['2026-03-01', '2026-03-05']) near(D.moneyOf(m, 'u', d).reduce((x, p) => x + p.amount, 0), Math.max(0, D.balances(m, d).u));
});

// ---------- кто что видит и риски ----------
const bank = (o) => ({ id: 'b1', type: 'service', name: 'Банк', kind: 'bank', country: 'US', ...o });
const lives = (id, country, o = {}) => ({ id, type: 'status', kind: 'residency', country, from: '2020-01-01', ...o });
const swap = (o) => ({ id: 'x1', type: 'law', kind: 'exchange', name: 'Обмен', country: 'US', toCountry: 'BR', system: 'crs', state: 'active', ...o });
test('кто видит счёт: правило, нет правила, своя страна, счёт без страны', () => {
  const s = build({ ...usd, serviceId: 'b1' }, { ...ars, serviceId: 'w' }, rub, bank({ residencies: ['BR', 'FR'] }), { id: 'w', type: 'service', name: 'К', kind: 'wallet' },
    lives('s1', 'BR'), lives('s2', 'US'), lives('s3', 'DE'), lives('old', 'IT', { to: '2024-01-01' }), swap(), swap({ id: 'x2', system: 'carf', state: 'unclear' }), swap({ id: 'x3', toCountry: 'DE', to: '2025-12-31' }));
  const { rows, blind } = D.visibility(s, '2026-12-26');
  assert.deepEqual(rows.map((r) => [r.account.id, r.to, r.state, r.law?.id, r.known, r.current]), [
    ['u', 'BR', 'active', 'x1', true, true], ['u', 'BR', 'unclear', 'x2', true, true], ['u', 'US', 'home', undefined, false, true],
    ['u', 'DE', 'unknown', undefined, false, true], ['u', 'FR', 'unknown', undefined, true, false]]); // правило для DE уже не действует
  assert.deepEqual(blind.map((a) => a.id), ['a', 'r']);
  // анкета не внесена: знает ли сервис о резидентстве, неизвестно
  assert.equal(D.visibility(build({ ...usd, serviceId: 'b1' }, bank(), lives('s1', 'BR')), '2026-12-26').rows[0].known, null);
  // гражданство важно только для США: там налог и FATCA зависят от него
  const c = D.visibility(build({ ...usd, serviceId: 'b1' }, bank({ country: 'FR' }), lives('s1', 'US', { kind: 'citizenship' }), lives('s2', 'IT', { kind: 'citizenship' })), '2026-12-26');
  assert.deepEqual(c.rows.map((r) => r.to), ['US']);
});
test('лимит: сколько отправлено за период', () => {
  const lim = (o) => ({ id: 'q', type: 'law', kind: 'limit', name: 'Лимит', serviceId: 'b1', amount: 1000, currency: 'USD', period: 'month', ...o });
  const t = (id, date, amount, o = {}) => send({ id, date, amount, toAmount: 1, fee: 0, ...o });
  const at = (l, ...tx) => D.limitUse(build(rates, { ...usd, serviceId: 'b1' }, ars, bank(), l, ...tx), l, '2026-12-26').used;
  assert.equal(at(lim(), t('1', '2026-12-01', 300), t('2', '2026-11-30', 5), t('3', '2026-12-27', 7)), 300);
  assert.equal(at(lim({ period: 'year' }), t('1', '2026-01-01', 300), t('2', '2026-11-30', 5)), 305); assert.equal(at(lim({ period: 'day' }), t('1', '2026-12-26', 3), t('2', '2026-12-25', 5)), 3);
  assert.equal(at(lim({ serviceId: undefined, routeId: 'r9' }), t('1', '2026-12-01', 300, { routeId: 'r9' }), t('2', '2026-12-01', 5)), 300);
  assert.equal(at(lim({ serviceId: undefined, country: 'US', currency: 'ARS' }), t('1', '2026-12-01', 2)), 2000); assert.equal(at(lim({ serviceId: undefined, country: 'FR' }), t('1', '2026-12-01', 2)), 0);
  assert.equal(at(lim({ currency: 'SOL' }), t('1', '2026-12-01', 2)), null); // нет курса — неизвестно, а не ноль
});
test('начальный остаток: документ подтверждает, отметка владельца — нет', () => {
  const paper = { id: 'd', type: 'doc', kind: 'other', name: 'Справка', accountId: 'u', date: '2020-01-01' };
  const see = (a, ...items) => { const s = build({ ...usd, opening: 100, ...a }, ...items); const [p] = D.moneyOf(s, 'u', '2026-12-26'); return [D.openingState(s, D.get(s, 'u')), p.confirmed, !!p.legal, D.risks(s, '2026-12-26').filter((r) => r.kind === 'opening').map((r) => r.legal)]; };
  assert.deepEqual(see({}), ['none', false, false, [false]]);
  assert.deepEqual(see({ openingLegal: true }), ['legal', false, true, [true]]); // отметка видна отдельно, но подтверждением не считается
  assert.deepEqual(see({ proof: 'Папка' }), ['proved', true, false, []]); // записи прежних версий
  assert.deepEqual(see({ openingLegal: true, proofIds: ['d'] }, paper), ['proved', true, false, []]);
  assert.deepEqual(see({ proofIds: ['d'] }), ['none', false, false, [false]]); // документ удалили — подтверждения больше нет
  const move = { id: 't', type: 'tx', kind: 'transfer', date: '2026-02-01', accountId: 'u', toAccountId: 'a', amount: 100, toAmount: 100000 };
  const moved = build({ ...usd, opening: 100, openingLegal: true }, { ...ars, opening: 0 }, move);
  assert.deepEqual(D.moneyOf(moved, 'a', '2026-12-26').map((p) => [p.from, p.legal]), [['u', true]]); // отметка идёт за деньгами
  assert.deepEqual(D.risks(build({ ...usd, opening: 0 }), '2026-12-26'), []); assert.deepEqual(D.risks(build({ ...usd, opening: -5 }), '2026-12-26'), []);
});
test('риски: причины по каждому счёту и сервису', () => {
  const day = '2026-12-26';
  const of = (...items) => D.risks(build(rates, ...items), day).map((r) => r.kind).filter((k) => k !== 'opening'); // о начальном остатке — отдельный тест
  const linked = { ...usd, serviceId: 'b1' };
  assert.deepEqual(of(linked, bank(), ars), ['share']); // 1000 из 1500 USD в одном сервисе
  assert.deepEqual(of(linked, bank()), []); // счёт один, сравнивать не с чем
  assert.deepEqual(of(linked, bank({ docsUntil: '2026-12-01' })), ['expired']); assert.deepEqual(of(linked, bank({ docsUntil: '2027-02-01' })), ['docs']); assert.deepEqual(of(linked, bank({ docsUntil: '2027-04-01' })), []);
  assert.deepEqual(of(linked, bank({ residencies: ['IT'] }), lives('s', 'BR')), ['residency']); assert.deepEqual(of(linked, bank({ residencies: ['BR'] }), lives('s', 'BR')), []); assert.deepEqual(of(linked, bank({ residencies: ['BR'] })), []);
  assert.deepEqual(of({ ...linked, access: 'blocked' }, bank(), rule({ id: 'p', kind: 'expense', name: 'Аренда', amount: 5, accountId: 'u', start: '2027-01-10' })), ['blocked']);
  assert.deepEqual(of(linked, bank(), inc('i', '2026-06-01', 5), inc('j', '2026-06-01', 5, { proof: 'x' }), inc('k', '2025-06-01', 5)), ['income']);
  const lim = { id: 'q', type: 'law', kind: 'limit', name: 'Лимит', serviceId: 'b1', amount: 100, currency: 'USD', period: 'month' };
  const sent = (amount) => send({ id: 't', date: '2026-12-02', amount, toAmount: 1, fee: 0 });
  const small = { ...ars, opening: 0 };
  assert.deepEqual(of({ ...linked, opening: 0 }, small, bank(), lim, sent(79)), []); assert.deepEqual(of({ ...linked, opening: 0 }, small, bank(), lim, sent(80)), ['near']); assert.deepEqual(of({ ...linked, opening: 0 }, small, bank(), lim, sent(101)), ['over']);
});
test('снятие с паузы не возвращает пропущенные платежи как опоздавшие', () => {
  const r = rule({ id: 'p', kind: 'expense', name: 'Кружок', accountId: 'u', amount: 100, start: '2026-09-10', paused: true });
  const { paused, ...on } = r;
  const back = D.reschedule(r, on, '2026-12-26');
  assert.equal(back.from, '2026-12-26');
  assert.deepEqual(D.pending(build(usd, back), '2026-12-26', '2027-02-28').map((p) => p.date), ['2027-01-10', '2027-02-10']);
  // Пауза и правка без смены расписания прошлое не трогают
  assert.equal(D.reschedule(on, r, '2026-12-26').from, undefined);
  assert.equal(D.reschedule(r, { ...r, amount: 200 }, '2026-12-26').from, undefined);
});
test('бюджет: трата в валюте без курса не считается нулём молча', () => {
  const b = rule({ id: 'b', kind: 'expense', name: 'Еда', accountId: 'u', amount: 310, freq: 'budget', start: '2026-12-01', category: 'Еда' });
  const gbp = { id: 'g', type: 'account', name: 'Фунты', currency: 'GBP', opening: 500 };
  const s = build(usd, gbp, b, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'g', amount: 50, category: 'Еда' });
  assert.deepEqual(D.budgetMonth(s, b, '2026-12', '2026-12-26').missing, ['GBP']);
  assert.ok(D.forecast(s, '2026-12-26', 1).missing.includes('GBP'));
  assert.deepEqual(D.budgetMonth(build(usd, b), b, '2026-12', '2026-12-26').missing, []);
});

// ---------- расход без счёта ----------
const school = rule({ id: 's', kind: 'expense', name: 'Школа', currency: 'ARS', amount: 300000, start: '2027-01-10', category: 'Школа' });
test('расход без счёта входит в общий прогноз и не трогает счета', () => {
  const s = build(rates, usd, ars, rub, school);
  const f = D.forecast(s, '2026-12-26', 2);
  const at = (a, d) => a[f.dates.indexOf(d)];
  near(at(f.total, '2027-01-09'), f.startTotal); near(at(f.total, '2027-01-10'), f.startTotal - 300);
  near(f.total.at(-1), f.startTotal - 600); near(f.free.at(-1), f.startFree - 600);
  assert.equal(f.accounts.a.series.at(-1), 500000); assert.deepEqual(f.accounts.a.topups, []);
  assert.deepEqual(f.unassigned, [{ date: '2027-01-10', currency: 'ARS', amount: 300000, names: ['Школа'] }, { date: '2027-02-10', currency: 'ARS', amount: 300000, names: ['Школа'] }]);
  assert.deepEqual(D.orphanRules(s, '2026-12-26'), []); assert.equal(f.lack, null);
  let start = f.startTotal;
  for (const m of f.months) { near(start + m.income - m.expense - m.loss, m.end); start = m.end; }
});
test('расход без счёта: бюджет, просрочка, нехватка и валюта без курса', () => {
  const food = rule({ id: 'f', kind: 'expense', name: 'Еда', amount: 310, freq: 'budget', start: '2027-01-01', category: 'Еда' });
  const f = D.forecast(build(rates, usd, food, { ...school, start: '2026-12-20', freq: 'once' }), '2026-12-26', 1);
  near(f.total[0], 700); near(f.total.at(-1), 390); near(f.months[1].expense, 310); near(f.months[1].end, 390);
  assert.deepEqual(f.unassigned.map((x) => [x.date, x.amount]), [['2026-12-26', 300000], ['2027-01-01', 310]]);
  const poor = D.forecast(build(rates, usd, { ...school, amount: 700000 }), '2026-12-26', 2);
  assert.equal(poor.lack.date, '2027-02-10'); near(poor.lack.amount, 400); assert.deepEqual(poor.accounts.u.topups, []);
  assert.deepEqual(D.forecast(build(usd, school), '2026-12-26', 1).missing, ['ARS']);
  // счёт в минусе сам по себе: о нём говорит topups, lack — только о расходах без счёта
  const debt = rule({ id: 'd', kind: 'expense', name: 'Аренда', accountId: 'u', amount: 1500, start: '2027-01-05', freq: 'once' });
  assert.equal(D.forecast(build(rates, usd, debt, { ...school, start: '2027-02-10' }), '2026-12-26', 1).lack, null);
  const both = D.forecast(build(rates, usd, debt, school), '2026-12-26', 1); assert.equal(both.lack.date, '2027-01-10'); near(both.lack.amount, 300);
});
test('расход без счёта подтверждается операцией с любого счёта, удалённый счёт — по-прежнему ошибка', () => {
  const s = build(rates, usd, ars, school, { id: 't', type: 'tx', kind: 'expense', date: '2027-01-09', accountId: 'u', amount: 300, category: 'Школа', ruleId: 's', ruleDate: '2027-01-10' });
  assert.deepEqual(D.pending(s, '2026-12-26', '2027-02-28').map((p) => p.date), ['2027-02-10']);
  assert.deepEqual(D.risks(s, '2026-12-26').filter((r) => r.kind === 'blocked'), []);
  assert.equal(D.orphanRules(build(rates, usd, { ...school, accountId: 'нет' }), '2026-12-26').length, 1);
  assert.equal(D.orphanRules(build(rates, usd, { ...school, kind: 'income' }), '2026-12-26').length, 1);
});

// ---------- расход с нескольких счетов ----------
const cash = { id: 'n', type: 'account', name: 'Наличные', currency: 'ARS', opening: 200000 };
const taxi = rule({ id: 'tx', kind: 'expense', name: 'Такси', currency: 'ARS', amount: 300000, accountIds: ['a', 'n'], start: '2027-01-10', category: 'Такси' });
test('расход с нескольких счетов: общая сумма уменьшается, остаток каждого счёта нет', () => {
  const s = build(rates, usd, ars, cash, taxi); const f = D.forecast(s, '2026-12-26', 1);
  near(f.total.at(-1), f.startTotal - 300); near(f.free.at(-1), f.startFree - 300); near(f.months[1].expense, 300);
  assert.deepEqual([f.accounts.a.series.at(-1), f.accounts.n.series.at(-1)], [500000, 200000]);
  assert.deepEqual([f.unassigned, f.lack, f.shared[0].topups, D.orphanRules(s, '2026-12-26')], [[], null, [], []]);
  // третий платёж уже не помещается: 900 000 против 700 000, доллары не в счёт
  const [x] = D.forecast(s, '2026-12-26', 3).shared;
  assert.deepEqual([x.accounts.map((a) => a.id), x.names, x.currency, x.topups], [['a', 'n'], ['Такси'], 'ARS', [{ date: '2027-03-10', amount: 200000 }]]);
  assert.deepEqual(D.forecast(D.put(s, { ...cash, access: 'blocked' }), '2026-12-26', 1).shared[0].topups, []);
  assert.deepEqual(D.forecast(D.put(s, { ...cash, access: 'blocked' }), '2026-12-26', 2).shared[0].topups, [{ date: '2027-02-10', amount: 100000 }]);
});
test('расход с нескольких счетов: лимит, пересекающиеся и вложенные наборы, разные валюты', () => {
  const food = rule({ id: 'f', kind: 'expense', name: 'Еда', currency: 'ARS', amount: 310000, freq: 'budget', start: '2027-01-01', category: 'Еда', accountIds: ['a', 'n'] });
  const spent = { id: 't', type: 'tx', kind: 'expense', date: '2027-01-02', accountId: 'u', amount: 50, category: 'Еда' };
  const f = D.forecast(build(rates, usd, ars, cash, food, spent), '2027-01-05', 0);
  near(f.total.at(-1), f.startTotal - 260); assert.equal(f.accounts.a.series.at(-1), 500000);
  // у каждого набора денег хватает, а у обоих вместе — нет
  const only = { ...ars, opening: 300000 }; const zero = { ...cash, opening: 0 }; const third = { ...cash, id: 'm', name: 'Кошелёк', opening: 0 };
  const once = { ...taxi, freq: 'once', amount: 200000 };
  const both = D.forecast(build(rates, usd, only, zero, third, once, { ...once, id: 't2', name: 'Обед', accountIds: ['a', 'm'] }), '2026-12-26', 1).shared.filter((x) => x.topups.length);
  assert.deepEqual(both.map((x) => [x.accounts.length, [...x.names].sort(), x.topups]), [[3, ['Обед', 'Такси'], [{ date: '2027-01-10', amount: 100000 }]]]);
  // меньший набор уже попросил денег: больший второй раз их не просит
  const inner = D.forecast(build(rates, usd, { ...only, opening: 0 }, zero, third, once, { ...once, id: 't2', name: 'Обед', amount: 1, accountIds: ['a', 'n', 'm'] }), '2026-12-26', 1).shared;
  assert.deepEqual(inner.map((x) => x.topups.map((t) => t.amount)), [[200000], [1]]);
  const mixed = D.forecast(build(rates, usd, ars, { ...once, amount: 1600000, accountIds: ['u', 'a'] }), '2026-12-26', 1).shared[0];
  assert.equal(mixed.currency, 'USD'); near(mixed.topups[0].amount, 100);
});
test('расход с нескольких счетов: удалённый счёт, риски и нехватка на расходы без счёта', () => {
  const s = build(rates, usd, ars, cash, taxi);
  const one = D.forecast(D.remove(s, 'n'), '2026-12-26', 1); assert.equal(one.accounts.a.series.at(-1), 200000); assert.deepEqual(one.shared, []);
  const none = D.remove(D.remove(s, 'n'), 'a'); assert.deepEqual(D.orphanRules(none, '2026-12-26').map((r) => r.id), ['tx']); near(D.forecast(none, '2026-12-26', 1).total.at(-1), 1000);
  const blocked = (...xs) => D.risks(xs.reduce((x, a) => D.put(x, { ...a, access: 'blocked' }), s), '2026-12-26').filter((r) => r.kind === 'blocked').length;
  assert.deepEqual([blocked(cash), blocked(cash, ars)], [0, 1]);
  // 1700 свободно, с набора уйдёт 300, без счёта 1500: не хватит 100
  const f = D.forecast(build(rates, usd, ars, cash, { ...taxi, freq: 'once' }, { ...school, freq: 'once', amount: 1500000 }), '2026-12-26', 1);
  near(f.lack.amount, 100);
  // старая версия поставила один счёт, а список остался: действует он
  assert.deepEqual(D.payers(s, { ...taxi, accountId: 'u' }).map((a) => a.id), ['u']);
});

// ---------- оплата через обмен ----------
test('обмен: отдал × курс = получил', () => {
  const x = (v, c, t) => { const r = D.solveExchange(v, c, t); return [r.sent, r.rate, r.got]; };
  assert.deepEqual(x({ rate: 1500, pay: 300000 }, 'rate'), [200, 1500, 300000]); // без сдачи
  assert.deepEqual(x({ sent: 250, rate: 1500, got: 300000, pay: 300000 }, 'sent', ['rate']), [250, 1500, 375000]); // со сдачей
  assert.deepEqual(x({ sent: 250, rate: 1500, got: 374000, pay: 300000 }, 'got', ['rate', 'sent']), [250, 1496, 374000]); // обменник округлил
  assert.deepEqual(x({ sent: 250, rate: 1600, got: 375000, pay: 300000 }, 'rate', ['sent', 'got']), [250, 1600, 400000]);
  assert.deepEqual(x({ sent: 200, rate: 1500, got: 300000, pay: 330000 }, 'pay', ['rate']), [220, 1500, 330000]);
  assert.deepEqual(x({ sent: 250, rate: 1500, got: 375000, pay: 330000 }, 'pay', ['rate', 'sent']), [250, 1500, 375000]);
  assert.ok(Number.isNaN(D.solveExchange({ sent: 250, rate: NaN, pay: 300000 }, 'sent').got)); // курс угадывать нельзя
  near(D.solveExchange({ rate: 100000, pay: 50 }, 'rate').sent, 0.0005, 1e-9); // малые суммы не превращаются в ноль
  assert.ok(Number.isNaN(D.solveExchange({ rate: NaN, pay: 300000 }, 'pay').sent));
});
test('обмен: запись перевода, правка сохраняет комиссию и потери', () => {
  const s = build(rates, usd, ars);
  const o = { id: 'x', date: '2026-12-26', accountId: 'u', toAccountId: 'a', toCurrency: 'ARS', amount: 100, toAmount: 90000, route: 'P2P' };
  const one = D.exchangeTx(s, null, o); near(one.loss, 10); assert.equal(one.id, 'x'); assert.equal('routeId' in one, false);
  const prev = { ...one, loss: 7, fee: 5, future: 'y' };
  const same = D.exchangeTx(s, prev, { ...o, id: 'новый', date: '2026-12-25' }); assert.deepEqual([same.id, same.loss, same.fee, same.future], ['x', 7, 5, 'y']);
  near(D.exchangeTx(s, prev, { ...o, toAmount: 105000 }).loss, 0); // комиссия входит в потери
  const other = D.exchangeTx(build(rates, usd, ars, rub), prev, { ...o, accountId: 'r', amount: 8000 }); assert.equal('fee' in other, false); near(other.loss, 10);
  assert.equal('loss' in D.exchangeTx(build(usd, ars), null, o), false); // нет курса — потери неизвестны
});
test('обмен: удаляется вместе с оплатой, чужой перевод не трогаем', () => {
  const pay = { id: 'p', type: 'tx', kind: 'expense', date: '2026-12-26', accountId: 'a', amount: 300000, category: 'Школа', exchangeId: 'x' };
  const ex = { id: 'x', type: 'tx', kind: 'transfer', date: '2026-12-26', accountId: 'u', toAccountId: 'a', amount: 250, toAmount: 375000 };
  const s = build(rates, usd, ars, ex, pay);
  assert.deepEqual(D.balances(s), { u: 750, a: 575000 }); // сдача осталась
  assert.deepEqual(D.balances(D.removeTx(s, 'p')), { u: 1000, a: 500000 });
  const moved = D.put(s, { ...ex, toAccountId: 'r' }); assert.equal(D.exchangeOf(moved, pay), null); assert.ok(D.get(D.removeTx(moved, 'p'), 'x'));
  assert.equal(D.exchangeOf(D.remove(s, 'x'), pay), null);
});
test('бюджет: трата с удалённого счёта не выдаётся за валюту без курса', () => {
  const b = rule({ id: 'b', kind: 'expense', name: 'Еда', accountId: 'u', amount: 310, freq: 'budget', start: '2026-12-01', category: 'Еда' });
  const eur = { id: 'e', type: 'account', name: 'Евро', currency: 'EUR', opening: 500 };
  const s = D.removeAccount(build(usd, eur, b, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'e', amount: 50, category: 'Еда' }), 'e');
  // валюта удалённого счёта неизвестна: трата не считается, но и «нет курса» о ней не пишем
  const m = D.budgetMonth(s, b, '2026-12', '2026-12-26');
  assert.deepEqual(m.missing, []); near(m.spent, 0);
  assert.deepEqual(D.forecast(s, '2026-12-26', 1).missing, []);
});
test('бюджет: внесённая трата с будущей датой не считается дважды', () => {
  const b = rule({ id: 'b', kind: 'expense', name: 'Еда', category: 'Еда', accountId: 'u', amount: 310, freq: 'budget', start: '2027-01-01' });
  const s = build(rates, usd, b, { id: 't', type: 'tx', kind: 'expense', category: 'Еда', date: '2027-01-10', accountId: 'u', amount: 100 });
  const m = D.budgetMonth(s, b, '2027-01', '2026-12-26');
  near(m.spent, 0); near(m.left, 310); near(m.ahead, 100); near(m.open, 210);
  assert.equal(D.balances(s, '2026-12-26').u, 1000); // остаток счёта меняется, когда наступит дата
  const f = D.forecast(s, '2026-12-26', 1);
  near(f.months[1].expense, 310); near(f.months[1].end, 690);
  near(D.forecast(s, '2027-01-10', 0).months[0].expense, 210); // дата наступила: трата уже в остатке счёта и в бюджете
  // трата больше бюджета: бюджет закрыт, в прогнозе только она
  const big = D.put(s, { id: 't', type: 'tx', kind: 'expense', category: 'Еда', date: '2027-01-10', accountId: 'u', amount: 400 }, 2);
  near(D.forecast(big, '2026-12-26', 1).months[1].expense, 400);
});
test('бюджет: два на одну категорию — трата вычитается один раз, сначала из раннего', () => {
  const food = (o) => rule({ kind: 'expense', category: 'Еда', accountId: 'u', freq: 'budget', start: '2026-12-01', ...o });
  const [b1, b2] = [food({ id: 'b1', name: 'Еда', amount: 310 }), food({ id: 'b2', name: 'Рынок', amount: 20000, currency: 'RUB', start: '2026-12-02' })];
  const spend = (amount) => ({ id: 't', type: 'tx', kind: 'expense', category: 'Еда', date: '2026-12-20', accountId: 'u', amount });
  const s = build(rates, usd, b1, b2, spend(100));
  near(D.budgetMonth(s, b1, '2026-12', '2026-12-26').left, 210);
  const whole = D.budgetMonth(s, b2, '2026-12', '2026-12-26');
  near(whole.spent, 0); near(whole.left, whole.planned);
  const over = D.put(s, spend(435), 2); // 310 закрывают первый, 125 USD = 10 000 RUB идут во второй
  near(D.budgetMonth(over, b1, '2026-12', '2026-12-26').left, 0);
  near(D.budgetMonth(over, b2, '2026-12', '2026-12-26').spent, 10000);
  assert.deepEqual(D.budgetTwins(s, '2026-12-26').map((g) => [g.category, g.rules.map((r) => r.id)]), [['Еда', ['b1', 'b2']]]);
  // пауза: в расчёте не участвует, но второй бюджет завести всё равно нельзя
  const paused = D.put(s, { ...b1, paused: true }, 2);
  near(D.budgetMonth(paused, b2, '2026-12', '2026-12-26').spent, 8000);
  assert.deepEqual(D.budgetClash(D.list(paused, 'rule'), b2).map((r) => r.id), ['b1']);
});
test('бюджет: второй на ту же категорию находится, прежний законченный и другой вид — нет', () => {
  const food = (o) => rule({ kind: 'expense', category: 'Еда', accountId: 'u', freq: 'budget', start: '2027-01-01', ...o });
  const rules = [food({ id: 'old', start: '2026-01-01', end: '2026-12-31' }), food({ id: 'now' }), food({ id: 'home', category: 'Дом' }), food({ id: 'rent', freq: 'month' })];
  assert.deepEqual(D.budgetClash(rules, food({ id: 'new' })).map((r) => r.id), ['now']);
  assert.deepEqual(D.budgetClash(rules, food({ id: 'now', amount: 5 })), []); // сама с собой не спорит
  assert.deepEqual(D.budgetClash(rules, food({ id: 'new', end: '2027-03-31', start: '2026-12-31' })).map((r) => r.id), ['old', 'now']);
  assert.deepEqual(D.budgetClash(rules, food({ id: 'new', freq: 'month' })), []);
  assert.deepEqual(D.budgetTwins(build(...rules.map((r) => ({ ...r }))), '2027-01-05'), []);
});

test('курс сделки: удобное направление, без справочного курса тоже виден', () => {
  const r = D.ratesOf(D.put(D.emptyState(), { id: 'rates', type: 'rates', values: { ARS: { v: 1000 }, EUR: { v: 0.5 } } }, 1));
  assert.deepEqual(D.dealRate(250, 'USDT', 400000, 'ARS', r), { rate: 1600, cur: 'ARS', per: 'USDT' });
  assert.deepEqual(D.dealRate(400000, 'ARS', 250, 'USDT', r), { rate: 1600, cur: 'ARS', per: 'USDT' });
  assert.deepEqual(D.dealRate(100, 'USD', 40, 'EUR', r), { rate: 2.5, cur: 'USD', per: 'EUR' });
  assert.deepEqual(D.dealRate(10, 'GEL', 5, 'USD', r), { rate: 2, cur: 'GEL', per: 'USD' });
  for (const a of [[1, 'USD', 1, 'USD'], [1, undefined, 1, 'USD'], [0, 'USD', 1, 'EUR'], [1, 'USD', NaN, 'EUR']]) assert.equal(D.dealRate(...a, r), null);
});

test('разовая запись, оплаченная раньше срока, сразу перестаёт быть действующей', () => {
  const r = (id, start, o) => ({ id, type: 'rule', kind: 'expense', name: id, amount: 10, currency: 'USD', accountId: 'a', freq: 'once', interval: 1, start, ...o });
  const s = [{ id: 'a', type: 'account', name: 'A', currency: 'USD', opening: 0 }, r('paid', '2026-12-31'), r('skipped', '2026-12-31', { skips: ['2026-12-31'] }), r('open', '2026-12-31'), r('late', '2026-12-01'), r('far', '2029-01-01'),
    { id: 't', type: 'tx', kind: 'expense', date: '2026-12-26', accountId: 'a', amount: 10, category: 'Другое', ruleId: 'paid', ruleDate: '2026-12-31' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  assert.deepEqual([...D.activeRules(s, '2026-12-26')].sort(), ['far', 'late', 'open']);
});

test('новая категория встаёт в конец списка, та же другими буквами не повторяется', () => {
  const first = D.addCategory(D.emptyState(), 'Кафе', 5);
  assert.deepEqual(D.categories(first), [...D.DEFAULT_CATEGORIES, 'Кафе']);
  assert.equal(D.addCategory(first, 'кафе', 6), first);
  const own = D.addCategory(D.put(D.emptyState(), { id: 'settings', type: 'settings', base: 'EUR', categories: ['Еда'], routes: ['SWIFT'] }, 1), 'Кафе', 5);
  const { updatedAt, ...st } = D.get(own, 'settings'); assert.equal(updatedAt, 5);
  assert.deepEqual(st, { id: 'settings', type: 'settings', base: 'EUR', categories: ['Еда', 'Кафе'], routes: ['SWIFT'] });
});
