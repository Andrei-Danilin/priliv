// Запись из полей формы: то, что раньше считалось внутри листа операции.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { factPreset, readTx, readFee, readRule, lossText, saveTx, withRepeat } from '../js/entry.js';

const today = '2026-12-26';
const base = [
  { id: 'rates', type: 'rates', values: { EUR: { v: 0.5 }, SOL: { v: 0.01 } } },
  { id: 'u', type: 'account', name: 'Доллары', currency: 'USD', opening: 1000 },
  { id: 'e', type: 'account', name: 'Евро', currency: 'EUR', opening: 100 },
];
const make = (...items) => [...base, ...items].reduce((s, i) => D.put(s, i, 1), D.emptyState());
const curOf = (state) => (id) => D.get(state, id)?.currency ?? '';
const empty = { kind: 'expense', date: today, accountId: 'u', amount: '10', note: '', fee: '', feeFrom: '', toAmount: '', proof: '', withheld: '' };
const read = (state, v, { tx, t = tx ?? {} } = {}) => readTx({ state, tx, t, v: { ...empty, ...v }, id: tx?.id ?? 'n', accountId: v.accountId ?? 'u', today, currencyOf: curOf(state) });

test('расход: категория по умолчанию, поля записи верны', () => {
  const tx = read(make(), { note: ' Кофе ' });
  assert.deepEqual(tx, { id: 'n', type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 10, note: 'Кофе', category: 'Другое' });
  assert.deepEqual(problems(tx), []);
});

test('ошибки ввода называют, что исправить', () => {
  const state = make({ id: 'r', type: 'rule', kind: 'expense', name: 'Подарки', amount: 5, currency: 'USD', freq: 'once', start: '2027-01-10', approx: true });
  assert.throws(() => read(state, { date: '' }), /Укажи дату/);
  assert.throws(() => read(state, { accountId: '' }), /Выбери счёт/);
  assert.throws(() => read(state, { amount: '0' }), /больше нуля/);
  assert.throws(() => read(state, { kind: 'transfer', toAccountId: 'u' }), /два разных счёта/);
  assert.throws(() => read(state, { kind: 'transfer', toAccountId: 'e', fee: '-1' }), /Комиссия/);
  assert.throws(() => read(state, { date: '2027-01-10' }, { t: { ruleId: 'r', ruleDate: '2027-01-10' } }), /уже в плане как примерная/);
});

test('правка не теряет поля, которых нет в форме, и чужие декларации', () => {
  const law = (id, name) => ({ id, type: 'law', kind: 'declaration', name, country: 'BR', currency: 'EUR', due: [] });
  const state = make(law('b', 'Б'), law('a', 'А'));
  const tx = { id: 't', type: 'tx', kind: 'income', date: today, accountId: 'u', amount: 10, declarationIds: ['gone', 'b'], taxRates: { EUR: 0.123456789 }, withheld: 1.23456, docId: 'd', updatedAt: 1 };
  // law0 — «А»: форма показывает декларации по названию. Нетронутые числа не округляются
  const next = read(state, { kind: 'income', law0: 'on', fx_EUR: '0,123456789', withheld: '1,23456' }, { tx });
  assert.deepEqual(next.declarationIds, ['gone', 'a']);
  assert.deepEqual([next.taxRates, next.withheld, next.docId], [{ EUR: 0.123456789 }, 1.23456, 'd']);
  assert.equal(read(state, { kind: 'income', fx_EUR: '' }, { tx }).taxRates, undefined);
});

test('выравнивание: снятая отметка требует настоящей категории', () => {
  const tx = { id: 't', type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 10, category: D.ADJUST, adjust: true };
  assert.throws(() => read(make(), { category: D.ADJUST }, { tx }), /Выбери категорию/);
  assert.equal(read(make(), { adjust: 'on' }, { tx }).category, D.ADJUST);
  assert.equal(read(make(), { category: 'Еда' }, { tx }).adjust, undefined);
});

test('перевод: сумма по курсу, потери и тариф', () => {
  const state = make({ id: 'w', type: 'route', name: 'SWIFT', pct: 1 });
  const v = { kind: 'transfer', toAccountId: 'e', amount: '100', route: 'SWIFT' };
  const auto = read(state, v);
  assert.equal(auto.toAmount, 50); assert.equal(auto.loss, undefined); assert.equal(auto.routeId, D.matchRoute(state, 'SWIFT', 'u', 'e')?.id);
  const typed = read(state, { ...v, toAmount: '45' });
  assert.equal(Math.round(typed.loss), 10);
  // без правки сумм потери остаются прежними, даже если курс уже другой
  const later = D.put(state, { id: 'rates', type: 'rates', values: { EUR: { v: 0.9 } } }, 2);
  assert.equal(read(later, { ...v, toAmount: '45', note: 'x' }, { tx: { ...typed, updatedAt: 1 } }).loss, typed.loss);
  assert.notEqual(read(later, { ...v, toAmount: '46' }, { tx: { ...typed, updatedAt: 1 } }).loss, typed.loss);
});

test('комиссия: со счёта отправки, с другого счёта, в валюте без счёта', () => {
  const state = make(); const fee = (v, t = {}) => readFee(state, t, { ...empty, ...v }, curOf(state));
  assert.deepEqual(fee({ fee: '2' }), { inSent: 2, fields: { fee: 2 }, bad: false });
  assert.deepEqual(fee({ fee: '2', feeFrom: 'a:e' }), { inSent: 4, fields: { fee: 2, feeCurrency: 'EUR', feeAccountId: 'e' }, bad: false });
  assert.deepEqual(fee({ fee: '0,01', feeFrom: 'c:SOL' }), { inSent: 1, fields: { fee: 0.01, feeCurrency: 'SOL' }, bad: false });
  assert.equal(fee({ fee: '1', feeFrom: 'c:XYZ' }).inSent, null);
  // счёт комиссии удалён: её валюта берётся из самой записи
  assert.deepEqual(fee({ fee: '3', feeFrom: 'a:gone' }, { fee: 3, feeAccountId: 'gone', feeCurrency: 'EUR' }).fields, { fee: 3, feeCurrency: 'EUR', feeAccountId: 'gone' });
});

test('строка о потерях: каждый случай, когда посчитать нельзя, назван', () => {
  const state = make({ id: 'x', type: 'account', name: 'Без курса', currency: 'XYZ', opening: 0 });
  const text = (v) => lossText(state, {}, { ...empty, kind: 'transfer', toAccountId: 'e', amount: '100', ...v }, curOf(state));
  assert.equal(text({ amount: '' }), '');
  assert.match(text({ toAccountId: 'gone' }), /Счёт удалён/);
  assert.match(text({ toAccountId: 'x', toAmount: '5' }), /Нет курса для этой пары/);
  assert.match(text({}), /запишется сумма по курсу/);
  assert.match(text({ toAmount: '45', fee: '1', feeFrom: 'c:XYZ' }), /Нет курса для комиссии/);
  assert.match(text({ toAmount: '45' }), /Потери 10%, это 5 EUR/);
  assert.match(text({ toAmount: '55' }), /Выгоднее курса на 10%/);
});

test('повтор: операция подтверждает первое событие, группа переходит в план', () => {
  const tx = read(make(), { kind: 'income', origin: 'job', groupId: 'g' });
  const now = withRepeat(tx, { freq: 'month1', currency: 'USD', today, id: 'r', later: false });
  assert.deepEqual([now.tx.ruleId, now.tx.ruleDate, now.tx.groupId, now.rule.groupId, now.rule.draft], ['r', today, undefined, 'g', undefined]);
  const later = withRepeat({ ...tx, date: '2027-01-10' }, { freq: 'month1', currency: 'USD', today, id: 'r', later: true });
  assert.equal(later.tx.ruleId, undefined); assert.deepEqual(later.rule.draft, { origin: 'job' });
});

test('запись: операция, будущая трата, обмен, снятый обмен, новый счёт наличных', () => {
  const state = make(); const tx = read(state, {});
  assert.equal(D.balances(saveTx(state, { tx }), today).u, 990);
  // будущий день: операции нет, остаток прежний, запись в плане
  const ahead = saveTx(state, { tx: { ...tx, date: '2027-01-10' }, later: true });
  assert.equal(D.list(ahead, 'tx').length, 0); assert.equal(D.list(ahead, 'rule').length, 1);
  // будущая с повтором: только запись плана
  const { rule } = withRepeat({ ...tx, date: '2027-01-10' }, { freq: 'month1', currency: 'USD', today, id: 'r', later: true });
  const plan = saveTx(state, { tx: { ...tx, date: '2027-01-10' }, later: true, rule });
  assert.deepEqual([D.list(plan, 'tx').length, D.list(plan, 'rule').map((r) => r.id)], [0, ['r']]);
  // обмен перед оплатой в наличные, которых ещё не было
  const account = { id: 'c', name: 'Наличные EUR', currency: 'EUR', opening: 0 }; const service = { id: 's', type: 'service', name: 'Наличные', kind: 'cash' };
  const swap = { id: 'x', type: 'tx', kind: 'transfer', date: today, accountId: 'u', toAccountId: 'c', amount: 100, toAmount: 50 };
  const paid = saveTx(state, { tx: { ...tx, accountId: 'c', amount: 40, exchangeId: 'x' }, swap, cash: { service, account } });
  assert.deepEqual([D.balances(paid, today).u, D.balances(paid, today).c], [900, 10]); assert.ok(D.isCash(paid, D.get(paid, 'c')));
  // отметку сняли: запись обмена убирается
  assert.equal(D.get(saveTx(paid, { tx, unused: 'x' }), 'x'), null);
});

test('запись плана: индексация, период, второй бюджет', () => {
  const v = { name: 'Еда', start: '2027-01-01', accountId: 'u', amount: '100', currency: 'USD', freq: 'budget', category: 'Еда', note: '' };
  const budget = readRule({ state: make(), kind: 'expense', v, id: 'b', today });
  assert.deepEqual(problems(budget), []); const state = make(budget);
  assert.throws(() => readRule({ state, kind: 'expense', v, id: 'c', today }), /уже есть бюджет «Еда»/);
  assert.equal(readRule({ state, rule: budget, kind: 'expense', v: { ...v, amount: '120' }, id: 'b', today }).amount, 120);
  // сумму обновили после прошедшего повышения: следующее — в будущем
  const rent = { ...v, name: 'Аренда', category: 'Аренда', freq: 'month1', ixPct: '5', ixEvery: '3', ixNext: '2026-12-01' };
  const old = readRule({ state, kind: 'expense', v: rent, id: 'a', today }); assert.equal(old.index.next, '2026-12-01');
  assert.equal(readRule({ state, rule: old, kind: 'expense', v: { ...rent, amount: '110' }, id: 'a', today }).index.next, '2027-03-01');
  assert.throws(() => readRule({ state, kind: 'expense', v: { ...rent, end: '2026-01-01' }, id: 'a', today }), /раньше первой/);
});

test('«Уже случилось»: введённое в форме плана переходит в операцию', () => {
  const v = { name: ' Аренда ', amount: '100', currency: 'USD', accountId: 'u', category: 'Аренда', groupId: '' };
  assert.deepEqual(factPreset(make(), 'expense', v), { kind: 'expense', preset: { accountId: 'u', amount: 100, note: 'Аренда', category: 'Аренда' } });
  // счёт в другой валюте или ещё не выбран: сумму пересчитает форма операции
  assert.deepEqual(factPreset(make(), 'expense', { ...v, accountId: 'e' }), { kind: 'expense', preset: { accountId: 'e', amount: 50, note: 'Аренда', category: 'Аренда' }, due: { amount: 100, currency: 'USD' } });
  assert.deepEqual(factPreset(make(), 'expense', { ...v, accountId: '' }).due, { amount: 100, currency: 'USD' });
  // без суммы и без курса число не выдумывается
  assert.deepEqual(factPreset(make(), 'income', { name: '', amount: '', currency: 'USD', accountId: 'u' }), { kind: 'income', preset: { accountId: 'u' } });
  assert.equal(factPreset(make(), 'expense', { ...v, currency: 'RUB' }).preset.amount, undefined);
  assert.deepEqual(factPreset(make(), 'transfer', { name: 'Пополнить', amount: '10', currency: 'USD', accountId: 'u', toAccountId: 'e' }), { kind: 'transfer', preset: { accountId: 'u', toAccountId: 'e', amount: 10, note: 'Пополнить' } });
});
