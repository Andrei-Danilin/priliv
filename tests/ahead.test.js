// Операция с будущей датой становится записью плана
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { duePreset } from '../js/entry.js';
import { applyChanges, prepare } from '../js/changes.js';
import { forAgent } from '../js/agent.js';

const today = '2026-12-26';
const usd = { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 1000 };
const eur = { id: 'e', type: 'account', name: 'Евро', currency: 'EUR', opening: 0 };
const rates = { id: 'rates', type: 'rates', values: { EUR: { v: 0.5 } } };
const build = (...items) => [usd, eur, rates, ...items].reduce((s, i) => D.put(s, i, 1), D.emptyState());
const tx = (o) => ({ id: 't', type: 'tx', kind: 'expense', date: '2027-01-03', accountId: 'u', amount: 100, category: 'Транспорт', note: 'Поездка', ...o });
const same = (a, b) => { // прогноз до и после переноса один и тот же
  const [x, y] = [a, b].map((s) => D.forecast(s, today, 2));
  for (const id of ['u', 'e']) x.accounts[id].series.forEach((v, i) => assert.ok(Math.abs(v - y.accounts[id].series[i]) < 1e-6, `${id}, день ${i}`));
  x.months.forEach((m, i) => { for (const k of ['income', 'expense', 'end']) assert.ok(Math.abs(m[k] - y.months[i][k]) < 1e-6, `${k}, месяц ${i}`); });
};
const valid = (s) => assert.deepEqual(D.list(s, 'rule').flatMap((r) => problems(r)), []);

test('будущая трата: видна в плане, прогноз прежний, остаток меняется после оплаты', () => {
  const old = build(tx()); const s = D.planAhead(old, today, 2); valid(s); same(old, s);
  assert.deepEqual(D.list(s, 'tx'), []); assert.deepEqual(D.aheadTxs(s, today), []);
  const [p] = D.pending(s, today, D.addDays(today, 30));
  assert.deepEqual([p.rule.name, p.date, p.amount, p.rule.category, p.rule.freq], ['Поездка', '2027-01-03', 100, 'Транспорт', 'once']);
  assert.equal(D.balances(s, '2027-01-05').u, 1000); assert.equal(D.pending(s, '2027-01-05', '2027-01-05')[0].late, true);
  const paid = D.put(s, { id: 'p', type: 'tx', ...duePreset(s, p.rule, p.date, '2027-01-03') }, 3);
  assert.deepEqual(D.pending(paid, '2027-01-03', '2027-02-01'), []); assert.equal(D.balances(paid, '2027-01-03').u, 900);
});
test('два устройства перенесли одно и то же: запись одна', () => {
  const s = build(tx()); const m = D.merge(D.planAhead(s, today, 2), D.planAhead(s, today, 3));
  assert.equal(D.list(m, 'rule').length, 1); assert.equal(D.list(m, 'tx').length, 0);
});
test('сегодняшние операции, строки выписки и операции без счёта не трогаем', () => {
  const s = build(tx({ id: 'a', date: today }), tx({ id: 'b', docId: 'd' }), tx({ id: 'c', accountId: 'нет' }));
  assert.deepEqual(D.aheadTxs(s, today), []); assert.equal(D.list(D.planAhead(s, today, 2), 'tx').length, 3);
});
test('бюджет: перенос в план не считает трату дважды ни до оплаты, ни после', () => {
  const b = { id: 'b', type: 'rule', kind: 'expense', name: 'Дорога', category: 'Транспорт', accountId: 'u', currency: 'USD', amount: 310, freq: 'budget', start: '2027-01-01' };
  const old = build(b, tx()); const s = D.planAhead(old, today, 2); valid(s); same(old, s);
  const m = D.budgetMonth(s, b, '2027-01', today); assert.equal(m.ahead, 100); assert.ok(Math.abs(m.open - 210) < 1e-9);
  const p = D.pending(s, today, '2027-01-31')[0]; assert.equal(p.rule.inBudget, true);
  const paid = D.put(s, { id: 'p', type: 'tx', ...duePreset(s, p.rule, p.date, '2027-01-03') }, 3);
  const after = D.budgetMonth(paid, b, '2027-01', '2027-01-03'); assert.deepEqual([after.spent, after.ahead], [100, 0]);
  // без отметки плановая трата идёт сверх бюджета, как раньше
  const { inBudget, ...apart } = p.rule; assert.equal(D.budgetMonth(D.put(s, apart, 3), b, '2027-01', today).ahead, 0);
});
test('перевод: сколько придёт, способ и комиссия сохраняются до оплаты', () => {
  const old = build(tx({ kind: 'transfer', category: undefined, toAccountId: 'e', toAmount: 47.5, route: 'P2P', fee: 2 }));
  const s = D.planAhead(old, today, 2); valid(s); const [r] = D.list(s, 'rule'); assert.equal(r.loss, 5);
  const p = duePreset(s, r, r.start, '2027-01-03'); assert.deepEqual([p.amount, p.toAmount, p.route, p.fee], [100, 47.5, 'P2P', 2]);
});
test('перевод: вписанный курс действует и при оплате, пока запись плана о том же', () => {
  // 1 USD = 0,6 EUR при рыночных 0,5: выгоднее рынка, потерь в плане нет
  const s = D.planAhead(build(tx({ kind: 'transfer', category: undefined, toAccountId: 'e', toAmount: 60, loss: -20 })), today, 2); valid(s); const [r] = D.list(s, 'rule');
  const got = (rule, st = s) => duePreset(st, rule, rule.start, '2027-01-03').toAmount;
  assert.equal(r.loss, 0); assert.equal(got(r), 60); assert.equal(got({ ...r, amount: 200 }), 120);
  assert.equal(got(r, D.put(s, { ...rates, values: { EUR: { v: 0.8 } } }, 3)), 60); // рынок сдвинулся, договорённость прежняя
  const free = D.planAhead(build(tx({ kind: 'transfer', category: undefined, toAccountId: 'e', toAmount: 50 })), today, 2); // «Пришло» не вписывали
  assert.equal(got(D.list(free, 'rule')[0], D.put(free, { ...rates, values: { EUR: { v: 0.8 } } }, 3)), undefined);
  assert.equal(got({ ...r, loss: 10 }), 45); assert.equal(got({ ...r, toAccountId: 'u' }), undefined);
});
test('доход: происхождение и декларации ждут оплаты, агент личное не видит', () => {
  const law = { id: 'l', type: 'law', kind: 'declaration', name: 'Декларация' };
  const s = D.planAhead(build(law, tx({ kind: 'income', category: undefined, origin: 'salary', proof: 'папка', declarationIds: ['l', 'удалена'] })), today, 2); valid(s);
  const [r] = D.list(s, 'rule'); const p = duePreset(s, r, r.start, '2027-01-03');
  assert.deepEqual([p.origin, p.proof, p.declarationIds], ['salary', 'папка', ['l']]);
  assert.doesNotMatch(JSON.stringify(forAgent(s, { today })), /папка/);
});
test('чек, условие, заметка и напоминание переходят вместе с тратой', () => {
  const s = D.planAhead(build(tx(), { id: 'd', type: 'doc', kind: 'other', name: 'Билет', date: today, txId: 't' }, { id: 'c', type: 'term', kind: 'other', text: 'Возврат', docId: 'd', txId: 't' },
    { id: 'n', type: 'note', name: 'Н', text: 'x', txId: 't' }, { id: 'r', type: 'reminder', name: 'Выехать', start: '2027-01-02', freq: 'once', txId: 't' }), today, 2);
  for (const id of ['d', 'c', 'n', 'r']) { assert.equal(D.get(s, id).ruleId, 'plan-t', id); assert.equal(D.get(s, id).txId, undefined); }
});
test('оплата по плану с будущей датой: событие одно, остальные даты на месте', () => {
  const rent = { id: 'r', type: 'rule', kind: 'expense', name: 'Аренда', category: 'Аренда', accountId: 'u', currency: 'USD', amount: 100, freq: 'month', interval: 1, start: '2027-01-05' };
  const old = build(rent, tx({ ruleId: 'r', ruleDate: '2027-01-05', date: '2027-01-08', amount: 120, category: 'Аренда' }));
  const s = D.planAhead(old, today, 2); valid(s); same(old, s);
  assert.deepEqual(D.pending(s, today, '2027-02-28').map((p) => [p.date, p.amount]), [['2027-01-08', 120], ['2027-02-05', 100]]);
  // разовая запись остаётся той же, меняются дата и сумма
  const once = D.planAhead(build({ ...rent, freq: 'once' }, tx({ ruleId: 'r', ruleDate: '2027-01-05', date: '2027-01-08', amount: 120 })), today, 2);
  assert.deepEqual(D.list(once, 'rule').map((r) => [r.id, r.start, r.amount, r.name]), [['r', '2027-01-08', 120, 'Аренда']]);
  // примерная: трата возвращается в остаток
  const trip = { ...rent, id: 'a', approx: true, freq: 'once', category: 'Досуг' };
  const back = D.planAhead(build(trip, tx({ ruleId: 'a', ruleDate: '2027-01-05', amount: 40 })), today, 2);
  assert.deepEqual(D.pending(back, today, '2027-01-31').map((p) => [p.rule.id, p.amount]), [['a', 100]]);
});
test('агент: операцию из будущего принять нельзя, правку заметки у прежней можно', () => {
  const s = build(tx()); const { id, type, ...set } = tx();
  const add = { changes: [{ type: 'tx', set }] };
  assert.match(prepare(s, add, today)[0].errors[0], /ещё не наступила/); assert.throws(() => applyChanges(s, add, { today, uid: () => 'x' }), /ещё не наступила/);
  assert.deepEqual(prepare(s, { changes: [{ id: 't', set: { note: 'Дорога' } }] }, today)[0].errors, []);
});
