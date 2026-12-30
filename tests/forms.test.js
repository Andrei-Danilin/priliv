import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { repeatRule, nextRepeat, repeatFields, readRepeat } from '../js/repeat.js';
import { duePreset } from '../js/entry.js';

const today = '2026-12-26';
const base = [{ id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 1000 }];
const setup = (tx, freq) => {
  const rule = repeatRule(tx, freq, 'USD', today, 'r');
  return { rule, state: [...base, { ...tx, ruleId: rule.id, ruleDate: tx.date }, rule].reduce((s, i) => D.put(s, i, 1), D.emptyState()) };
};
const pay = (o) => ({ id: 't', type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 100, category: 'Дом', ...o });
const dates = (state, to) => D.pending(state, today, to).map((p) => p.date);

test('повтор: записанная операция не считается второй раз', () => {
  const { rule, state } = setup(pay({ note: 'Аренда' }), 'month1');
  assert.deepEqual(problems(rule), []);
  assert.equal(rule.name, 'Аренда'); assert.equal(rule.category, 'Дом');
  assert.deepEqual(dates(state, '2027-02-28'), ['2027-01-26', '2027-02-26']);
  const f = D.forecast(state, today, 2);
  assert.equal(f.accounts.u.series.at(-1), 700);
});
test('повтор: операция с будущей датой тоже считается один раз', () => {
  const { state } = setup(pay({ date: '2027-01-05' }), 'month1');
  assert.equal(D.forecast(state, today, 1).accounts.u.series.at(-1), 900);
});
test('повтор: у операции из прошлого нет опоздавших событий, 31-е число сохраняется', () => {
  const { rule, state } = setup(pay({ date: '2026-08-31' }), 'month1');
  assert.deepEqual(dates(state, '2027-03-31'), ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(nextRepeat(rule, today), '2026-12-31');
});
test('повтор: ближайшая дата и название без заметки', () => {
  const income = { id: 't', type: 'tx', kind: 'income', date: today, accountId: 'u', amount: 100 };
  const next = (tx, freq) => nextRepeat(repeatRule(tx, freq, 'USD', today, 'r'), today);
  assert.equal(next(income, 'week2'), '2027-01-09'); assert.equal(next(income, 'month12'), '2027-12-26');
  assert.equal(next({ ...income, date: '2026-12-19' }, 'week1'), today);
  assert.equal(next({ ...income, date: '2027-01-05' }, 'month1'), '2027-02-05');
  const rule = repeatRule(income, 'week2', 'USD', today, 'r');
  assert.equal(rule.name, 'Доход'); assert.deepEqual(problems(rule), []);
  assert.equal(repeatRule(pay(), 'month1', 'USD', today, 'r').name, 'Дом');
});

test('свой период: правка записи его не меняет', () => {
  for (const r of [{ freq: 'month', interval: 1 }, { freq: 'month', interval: 4 }, { freq: 'month', interval: 12 }, { freq: 'month', interval: 24 }, { freq: 'week', interval: 2 }, { freq: 'week', interval: 6 }]) {
    const f = repeatFields(r);
    assert.deepEqual(readRepeat({ ...f, every: String(f.every) }), r);
  }
  assert.deepEqual(repeatFields({ freq: 'month', interval: 24 }), { freq: 'custom', every: 2, unit: 'year' });
  assert.deepEqual(readRepeat({ freq: 'once' }), { freq: 'once', interval: 1 });
  for (const every of ['', '0', '1,5', 'два', '100']) assert.throws(() => readRepeat({ freq: 'custom', every, unit: 'month' }), /от 1 до 99/);
});
test('подтверждение перевода: «Пришло» с плановыми потерями, как в прогнозе', () => {
  const eur = { id: 'e', type: 'account', name: 'Евро', currency: 'EUR', opening: 0 };
  const rates = { id: 'rates', type: 'rates', values: { EUR: { v: 0.5 } } };
  const move = { id: 'm', type: 'rule', kind: 'transfer', name: 'Пополнить', amount: 100, currency: 'USD', accountId: 'u', toAccountId: 'e', freq: 'month', interval: 1, start: today };
  const state = [...base, eur, rates, move].reduce((s, i) => D.put(s, i, 1), D.emptyState());
  const lossy = duePreset(state, { ...move, loss: 5 }, today, today);
  assert.equal(lossy.amount, 100); assert.equal(lossy.toAmount, 47.5); assert.equal(lossy.toAccountId, 'e');
  assert.equal(D.forecast(D.put(state, { ...move, loss: 5 }, 2), today, 0).accounts.e.series[0], 47.5);
  // Без потерь поле пустое: форма сама считает по курсу и пересчитывает при смене суммы
  assert.equal(duePreset(state, move, today, today).toAmount, undefined);
  // Нет курса — сумму не выдумываем
  assert.equal(duePreset(state, { ...move, currency: 'RUB', loss: 5 }, today, today).amount, undefined);
});
test('подтверждение расхода без счёта: сначала валюта плана, потом счёт и обмен прошлого раза', () => {
  const school = { id: 's', type: 'rule', kind: 'expense', name: 'Школа', currency: 'ARS', amount: 300000, freq: 'month', interval: 1, start: today, category: 'Школа' };
  const rates = { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } };
  const cash = { id: 'c', type: 'account', name: 'Наличные', currency: 'ARS', opening: 0 };
  const state = [...base, cash, rates, school].reduce((s, i) => D.put(s, i, 1), D.emptyState());
  const first = duePreset(state, school, today, today);
  assert.equal(first.accountId, undefined); assert.equal(first.amount, 300000);
  const paid = D.put(state, pay({ ruleId: 's', ruleDate: today }), 2);
  assert.deepEqual([duePreset(paid, school, today, today).accountId, duePreset(paid, school, today, today).amount], ['u', 300]);
  const swap = { id: 'x', type: 'tx', kind: 'transfer', date: today, accountId: 'u', toAccountId: 'c', amount: 300, toAmount: 300000 };
  const swapped = [swap, pay({ accountId: 'c', amount: 300000, ruleId: 's', ruleDate: today, exchangeId: 'x' })].reduce((s, i) => D.put(s, i, 3), state);
  assert.equal(duePreset(swapped, { ...school, accountId: 'u' }, today, today).accountId, 'c');
});
