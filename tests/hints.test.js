import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js'; import { frequent, lastLike, lastWay, transferHints, remindDate, remindTexts } from '../js/hints.js';

const today = '2026-12-26';
const make = (...items) => items.reduce((s, i, n) => D.put(s, i, n + 1), D.emptyState());
const acc = (id, currency = 'USD', o = {}) => ({ id, type: 'account', name: id, currency, opening: 0, ...o });
const ex = (id, date, note, o = {}) => ({ id, type: 'tx', kind: 'expense', date, accountId: 'a', amount: 1, category: 'Еда', note, ...o });
const tr = (id, date, o = {}) => ({ id, type: 'tx', kind: 'transfer', date, accountId: 'a', toAccountId: 'b', amount: 100, toAmount: 98, route: 'P2P', loss: 2, ...o });
const rates = { id: 'rates', type: 'rates', date: today, values: { ARS: { v: 1000 } } };
const ask = (s, o = {}) => transferHints(s, { accountId: 'a', toAccountId: 'b', route: 'P2P', amount: 200, date: today, ...o });

test('частые операции: повторы за 90 дней, без плана и выписки, запись самая новая', () => {
  const s = make(ex('1', '2026-12-01', 'Кофе'), ex('2', '2026-12-05', ' кофе ', { category: 'Дом' }), ex('3', '2026-12-06', 'Разовое'),
    ex('4', '2026-01-01', 'Давно'), ex('5', '2026-01-02', 'Давно'), ...[6, 7].map((n) => ex(`${n}`, '2026-12-07', 'План', { ruleId: 'r', ruleDate: today })), ...[8, 9].map((n) => ex(`${n}`, '2026-12-07', 'Банк', { docId: 'd' })));
  assert.deepEqual(frequent(s, 'expense', today).map((t) => t.id), ['2']); assert.deepEqual(frequent(s, 'income', today), []);
  assert.equal(lastLike(s, 'expense', 'КОФЕ').category, 'Дом'); assert.equal(lastLike(s, 'expense', ' '), null); assert.equal(lastLike(s, 'income', 'кофе'), null);
});
test('перевод без тарифа: способ и сумма по прошлым переводам этой пары', () => {
  const s = make(acc('a'), acc('b'), tr('1', '2026-12-01', { loss: 40, toAmount: 60 }), tr('2', '2026-12-02'), tr('3', '2026-12-03', { loss: 1, toAmount: 99 }), tr('4', '2026-12-04', { loss: 3, toAmount: 97 }), tr('5', '2026-12-05', { route: 'SWIFT', loss: 50 }));
  assert.equal(lastWay(s, 'a', 'b'), 'SWIFT'); assert.equal(lastWay(s, 'b', 'a'), null);
  const { got, tariff, fees } = ask(s); assert.equal(tariff, null); assert.equal(got.by, 'past'); assert.ok(Math.abs(got.value - 196) < 1e-9, 'середина трёх последних'); assert.deepEqual(fees, []);
  for (const o of [{ amount: NaN }, { amount: 0 }, { toAccountId: 'a' }, { accountId: undefined }]) assert.deepEqual(ask(s, o), { tariff: null, got: null, fees: [] });
  assert.equal(ask(s, { route: 'USDT' }).got, null);
});
test('отдельная комиссия не искажает долю полученного и повторяется как в прошлый раз', () => {
  const own = make(acc('a'), acc('b'), tr('1', '2026-12-01', { fee: 25, toAmount: 100, loss: 20 }));
  assert.ok(Math.abs(ask(own).got.value - 200) < 1e-9); assert.deepEqual(ask(own).fees, [{ fee: 25, currency: 'USD' }]);
  const sol = make(acc('a'), acc('b'), tr('1', '2026-12-01', { fee: 0.01, feeCurrency: 'SOL' })); assert.equal(ask(sol).got, null); assert.deepEqual(ask(sol).fees, [{ fee: 0.01, currency: 'SOL' }]);
  const gone = make(acc('a'), acc('b'), tr('1', '2026-12-01', { fee: 1, feeAccountId: 'x' })); assert.deepEqual(ask(gone).fees, []);
  const third = make(acc('a'), acc('b'), acc('c', 'ARS'), tr('1', '2026-12-01', { fee: 9, feeAccountId: 'c' })); assert.deepEqual(ask(third).fees, [{ fee: 9, currency: 'ARS', accountId: 'c' }]);
});
test('тариф важнее истории, но неполный и вне пределов сумму не подсказывает', () => {
  const way = (o) => ({ id: 'w', type: 'route', name: 'P2P', fromCurrency: 'USD', toCurrency: 'USD', feePct: 10, ...o });
  const at = (o, ...more) => ask(make(acc('a'), acc('b'), way(o), ...more));
  assert.deepEqual([at({}).got.by, at({}).got.value], ['tariff', 180]); assert.equal(at({ min: 500 }).got, null); assert.equal(at({ max: 100 }).got, null); assert.ok(at({ min: 500 }).tariff);
  assert.equal(at({ min: 500 }, tr('1', '2026-12-01')).got.by, 'past');
  const part = ask(make(acc('a'), acc('b', 'ARS'), rates, way({ toCurrency: 'ARS' }))); assert.equal(part.tariff.full, false); assert.equal(part.got, null);
});
test('условия счёта: пределы, валюта, срок, способ, только проверенные', () => {
  const term = (o) => ({ id: 'm', type: 'term', kind: 'transfer', accountId: 'a', value: 1, unit: 'pct', confirmed: true, ...o });
  const fee = (o, a = {}, q = {}) => ask(make(rates, acc('a', 'USD', a), acc('b'), term(o)), q).fees.map((x) => [x.fee, x.currency]);
  assert.deepEqual(fee({}), [[2, 'USD']]); assert.deepEqual(fee({ min: 5, currency: 'USD' }), [[5, 'USD']]); assert.deepEqual(fee({ max: 1000, currency: 'ARS' }), [[1, 'USD']]);
  assert.deepEqual(fee({ value: 3000, unit: 'sum', currency: 'ARS' }), [[3, 'USD']]); assert.deepEqual(fee({ value: 3, unit: 'sum', currency: 'XXX' }), [], 'нет курса');
  assert.deepEqual(fee({ accountId: undefined, serviceId: 's' }, { serviceId: 's' }), [[2, 'USD']]); assert.deepEqual(fee({ accountId: undefined, serviceId: 's' }), []);
  for (const o of [{ confirmed: false }, { to: '2026-12-25' }, { from: '2026-12-27' }, { kind: 'withdrawal' }, { text: 'только SWIFT' }, { value: 0 }]) assert.deepEqual(fee(o), []);
  assert.deepEqual(fee({ text: 'только SWIFT' }, {}, { route: 'SWIFT' }), [[2, 'USD']]);
});

test('напоминание: день берётся из расписания записи', () => {
  const at = (o, next) => remindDate({ freq: 'month', interval: 1, start: today, ...o }, today, next);
  assert.equal(at({ start: '2027-01-10' }), '2027-01-10'); assert.equal(at({ start: '2026-03-31' }), '2026-12-31'); assert.equal(at({}), today);
  assert.equal(at({}, true), '2027-01-26'); assert.equal(at({ start: '2026-01-05', interval: 24 }), '2028-01-05'); assert.equal(at({ freq: 'week', start: '2026-12-01', interval: 2 }), '2026-12-29');
  assert.equal(at({ freq: 'once', start: '2026-12-01' }), today); assert.equal(at({ freq: 'budget', start: '2026-12-01' }), today); assert.equal(at({ start: '' }), today);
});
test('напоминание: готовые тексты зависят от вида записи', () => {
  assert.match(remindTexts({ kind: 'expense', category: D.SUBSCRIPTIONS, freq: 'month' })[0], /дату списания/); assert.match(remindTexts({ kind: 'expense', category: 'Дом', freq: 'once' })[0], /списалось/);
  assert.match(remindTexts({ kind: 'transfer' })[1], /другим способом/); assert.deepEqual(remindTexts({}), []);
});
