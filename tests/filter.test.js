import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { finder, findBar, isFinding } from '../js/filter.js';
import { plan, operations, remindersView } from '../js/views.js';

const today = '2026-12-26';
const items = [
  { id: 'u', type: 'account', name: 'Банк', currency: 'USD', opening: 0 }, { id: 'a', type: 'account', name: 'Песо', currency: 'ARS', opening: 0 },
  { id: 't1', type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 50, note: 'Аптека', category: 'Здоровье' },
  { id: 't2', type: 'tx', kind: 'transfer', date: today, accountId: 'u', toAccountId: 'a', amount: 100, toAmount: 170000, route: 'P2P' },
  { id: 't3', type: 'tx', kind: 'income', date: today, accountId: 'a', amount: 100 },
  { id: 't4', type: 'tx', kind: 'expense', date: today, accountId: 'нет', amount: 7, note: 'Ёлка' },
  { id: 'r1', type: 'rule', kind: 'expense', name: 'Отпуск', amount: 1500, currency: 'USD', freq: 'once', start: '2027-01-10', approx: true, category: 'Досуг' },
  { id: 'r2', type: 'rule', kind: 'expense', name: 'Аренда', amount: 900, currency: 'USD', accountId: 'u', freq: 'month', interval: 1, start: '2027-01-05', category: 'Дом' },
  { id: 'g', type: 'goal', name: 'Квартира', amount: 5000, currency: 'USD' }, { id: 'v', type: 'reserve', goalId: 'g', accountId: 'a', amount: 1 },
  { id: 'n', type: 'reminder', name: 'Паспорт', start: '2027-01-02', freq: 'once' },
];
const state = items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const ids = (find) => { const fits = finder(state, find, today); return items.filter((i) => !['account', 'reserve'].includes(i.type) && fits(i)).map((i) => i.id); };

test('текст: заметка, категория, счёт и способ, ё как е, форма слова не важна', () => {
  assert.deepEqual(ids({ q: 'аптеки' }), ['t1']); assert.deepEqual(ids({ q: 'здоровье' }), ['t1']); assert.deepEqual(ids({ q: 'p2p банк' }), ['t2']);
  assert.deepEqual(ids({ q: 'елка' }), ['t4']); assert.deepEqual(ids({ q: 'доход' }), ['t3']);
});
test('сумма и валюта сверяются у одной и той же суммы, без пересчёта', () => {
  assert.deepEqual(ids({ min: '100', max: '100' }), ['t2', 't3']); assert.deepEqual(ids({ min: '1 000', currency: 'ARS' }), ['t2']);
  assert.deepEqual(ids({ max: '100', currency: 'ARS' }), ['t3']); assert.deepEqual(ids({ min: '900', max: '1.500', currency: 'USD' }), ['r1', 'r2']);
});
test('счёт: у перевода любой из двух, у цели — где отложено', () => {
  assert.deepEqual(ids({ accountId: 'a' }), ['t2', 't3', 'g']); assert.deepEqual(ids({ accountId: 'u' }), ['t1', 't2', 'r2']);
});
test('пустой фильтр и недописанное число ничего не скрывают', () => {
  assert.equal(isFinding({ q: ' ', min: '-', max: '' }), false); assert.equal(ids({ min: ',' }).length, 8); assert.equal(ids(undefined).length, 8);
});
test('панель есть у длинного списка и у включённого фильтра, текст экранирован', () => {
  assert.equal(findBar({ state }, 7, 7), ''); assert.match(findBar({ state }, 8, 8), /name="q"/);
  const bar = findBar({ state, find: { q: '"><b>' , min: '5' } }, 1, 0); assert.match(bar, /Фильтр: 1/); assert.match(bar, /Найдено: 0/); assert.doesNotMatch(bar, /"><b>/);
});
test('экраны показывают найденное, примерная трата — среди расходов', () => {
  const all = plan({ state, today }); const expense = all.match(/data-panel="expense"[\s\S]*?data-panel="subs"/)[0];
  assert.match(expense, /Аренда[\s\S]*Отпуск[\s\S]*≈ /); assert.doesNotMatch(all, /data-tab="approx"/);
  assert.doesNotMatch(plan({ state, today, find: { q: 'отпуск' } }), /Аренда</);
  const ops = operations({ state, today, filter: 'expense', find: { max: '10' } }); assert.match(ops, /Ёлка/); assert.doesNotMatch(ops, /Аптека/);
  const due = remindersView({ state, today, find: { min: '1000' } }); assert.match(due, /Отпуск/); assert.doesNotMatch(due, /Аренда|Паспорт/);
});
test('выравнивание находится по слову и ложится под фильтр в своём разделе', () => {
  const s = D.put(state, { id: 'j', type: 'tx', kind: 'income', date: today, accountId: 'u', amount: 3, note: 'Возврат', adjust: true }, 1);
  assert.ok(finder(s, { q: 'выравнивание' }, today)(D.get(s, 'j')));
  assert.match(operations({ state: s, today, filter: 'adjust', by: 'month' }), /Возврат[\s\S]*выравнивание/); assert.match(operations({ state: s, today, filter: 'adjust', find: { min: '9' } }), /Ничего не нашлось/);
});
