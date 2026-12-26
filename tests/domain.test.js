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
  assert.ok(D.toCsv(s).endsWith(`"'=1+1, ""a"""`));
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
test('выписка: остаток на сегодня не меняется, удаление возвращает всё как было', () => {
  const s = build(usd, { id: 'old', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'u', amount: 50 });
  const txs = [{ id: 'x1', type: 'tx', kind: 'income', date: '2026-12-02', accountId: 'u', amount: 300, docId: 'd' }, { id: 'x2', type: 'tx', kind: 'expense', date: '2026-12-03', accountId: 'u', amount: 20, docId: 'd' }];
  const doc = (keep) => ({ id: 'd', type: 'doc', kind: 'statement', accountId: 'u', keep });
  const on = (x) => D.balances(x, '2026-12-26').u;
  const kept = D.addStatement(s, doc(true), txs, '2026-12-26', 2); const moved = D.addStatement(s, doc(false), txs, '2026-12-26', 2);
  assert.equal(on(kept), 950); assert.equal(on(moved), 1230);
  for (const x of [kept, moved]) { const back = D.removeStatement(x, 'd', '2026-12-26', 3); assert.equal(on(back), 950); assert.deepEqual(D.list(back, 'tx').map((t) => t.id), ['old']); assert.equal(D.get(back, 'u').opening, 1000); }
});
