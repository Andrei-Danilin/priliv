// Лимит на группу: сумма на месяц, которую уменьшают траты группы не из плана, какой бы категории они ни были.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { readRule } from '../js/entry.js';
import { answer } from '../js/ask.js';
import { applyChanges, prepare } from '../js/changes.js';

const today = '2026-12-26';
const make = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const rule = (id, o) => ({ id, type: 'rule', kind: 'expense', name: id, amount: 310, currency: 'USD', accountId: 'u', freq: 'budget', interval: 1, start: '2026-12-01', category: 'Другое', ...o });
const tx = (id, amount, o) => ({ id, type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'u', amount, category: 'Дом', ...o });
const base = [{ id: 'settings', type: 'settings', base: 'USD' }, { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 5000 },
  { id: 'life', type: 'group', name: 'Жизнь' }, { id: 'home', type: 'group', name: 'Дом', parentId: 'life' }, { id: 'kids', type: 'group', name: 'Дети' }];
const limit = rule('limit', { groupId: 'life', byGroup: true });
const spent = (s, id = 'limit', month = '2026-12') => D.budgetMonth(s, D.get(s, id), month, today).spent;

test('лимит на группу: любая категория, вложенная группа тоже, чужое и плановое мимо', () => {
  const s = make(...base, limit, rule('meal', { freq: 'week', amount: 30, start: '2026-12-27', groupId: 'life' }),
    tx('a', 10, { groupId: 'life' }), tx('b', 20, { groupId: 'home', category: 'Ремонт' }), tx('c', 40, { groupId: 'kids' }), tx('d', 80), tx('e', 160, { ruleId: 'meal', ruleDate: '2026-12-20' }),
    tx('f', 5, { groupId: 'life', category: D.ADJUST, adjust: true }), tx('g', 7, { groupId: 'life', kind: 'income' }), tx('h', 3, { groupId: 'life', category: 'Другое' }), tx('i', 9, { category: 'Другое' }));
  assert.equal(spent(s), 33); // «Другое» без группы лимит не трогает
  const b = D.budgetMonth(s, limit, '2026-12', today); assert.equal(b.left, 277);
  // прогноз: размазан остаток лимита, воскресная еда идёт отдельно
  const f = D.forecast(s, today, 1);
  assert.equal(f.months[0].events.find((e) => e.ruleId === 'limit').amount, 277);
  assert.equal(f.months[0].events.filter((e) => e.ruleId === 'meal').reduce((x, e) => x + e.amount, 0), 30);
  assert.equal(f.months[1].events.find((e) => e.ruleId === 'limit').amount, 310);
});

test('лимит на группу: каждая трата уменьшает один лимит, ближайший', () => {
  const s = make(...base, limit, rule('inner', { groupId: 'home', byGroup: true }), rule('food', { category: 'Еда', groupId: 'life' }), rule('fun', { category: 'Кино' }),
    tx('a', 1, { groupId: 'home' }), tx('b', 2, { groupId: 'life', category: 'Еда' }), tx('c', 4, { category: 'Еда' }), tx('d', 8, { groupId: 'life', category: 'Кино' }), tx('e', 16, { category: 'Кино' }), tx('f', 32, { groupId: 'life' }));
  assert.deepEqual(['inner', 'food', 'fun', 'limit'].map((id) => spent(s, id)), [1, 6, 16, 40]);
  // внутренний лимит на паузе или ещё не начался: траты уходят в верхний
  for (const o of [{ paused: true }, { start: '2026-12-25' }, { end: '2026-12-10' }]) assert.equal(spent(D.put(s, { ...D.get(s, 'inner'), ...o }, 2)), 41);
  assert.equal(D.grouper(s)(tx('x', 1, { category: 'Другое' })), null); // лимит сам траты в группу не забирает
  assert.equal(D.grouper(s)(tx('x', 1, { category: 'Еда' })), 'life');
});

test('лимит на группу: разовая трата из плана и трата с будущей датой', () => {
  const once = rule('shelf', { freq: 'once', start: '2026-12-29', amount: 50, category: 'Дом', groupId: 'home', inBudget: true });
  const s = make(...base, limit, once);
  const b = D.budgetMonth(s, limit, '2026-12', today); assert.equal(b.ahead, 50); assert.equal(b.open, 260);
  const total = (x) => D.forecast(x, today, 0).months[0].expense;
  assert.equal(Math.round(total(s)), 310);
  const paid = D.put(s, tx('p', 50, { ruleId: 'shelf', ruleDate: '2026-12-29', inBudget: true, date: today }), 2);
  assert.equal(spent(paid), 50); assert.equal(Math.round(total(paid)), 260);
  // операция с будущей датой уходит в план с отметкой сама
  const moved = D.toPlan(s, tx('n', 25, { date: '2026-12-30', groupId: 'home' }), 2);
  assert.equal(D.get(moved, 'plan-n').inBudget, true); assert.equal(D.budgetMonth(moved, limit, '2026-12', today).ahead, 75);
  assert.equal(D.get(D.toPlan(s, tx('n', 25, { date: '2026-12-30' }), 2), 'plan-n').inBudget, undefined);
  assert.equal(D.budgetFor(s, tx('n', 1, { groupId: 'home' })).id, 'limit'); assert.equal(D.budgetFor(s, tx('n', 1)), undefined);
});

test('лимит на группу: один на группу, проверка поля, правки агента', () => {
  assert.deepEqual(problems(limit), []);
  assert.ok(problems({ ...limit, groupId: undefined }).length); assert.ok(problems({ ...limit, freq: 'month' }).length);
  const s = make(...base, limit, rule('cat', { groupId: 'life' }));
  assert.deepEqual(D.budgetClash(D.list(s, 'rule'), rule('new', { groupId: 'life', byGroup: true })).map((r) => r.id), ['limit']);
  assert.deepEqual(D.budgetTwins(s, today), []);
  const v = { name: 'Прочее', amount: '100', currency: 'USD', accountId: 'u', freq: 'budget', start: '2026-12-01', category: 'Другое', note: '', byGroup: true };
  const read = (o) => readRule({ state: s, kind: 'expense', v: { ...v, ...o }, id: 'n', today });
  assert.throws(() => read({}), /Выбери группу/); assert.throws(() => read({ groupId: 'life' }), /На группу «Жизнь» уже есть лимит «limit»/);
  assert.equal(read({ groupId: 'home' }).byGroup, true); assert.equal(read({ groupId: 'home', freq: 'month' }).byGroup, undefined);
  const { id: _, type, ...set } = rule('x', { groupId: 'life', byGroup: true });
  const file = (set) => ({ changes: [{ type, id: 'new-1', set }] });
  assert.match(prepare(s, file(set), today)[0].errors[0], /На группу «Жизнь» уже есть лимит/);
  assert.deepEqual(prepare(s, file({ ...set, groupId: 'home' }), today)[0].errors, []);
  let n = 0; const done = applyChanges(s, file({ ...set, groupId: 'home' }), { today, uid: () => `z${n++}`, now: 5 });
  assert.equal(D.list(done, 'rule').find((r) => r.groupId === 'home').byGroup, true);
});

test('лимит на группу: удаление группы, агент', () => {
  const s = make(...base, { ...limit, groupId: 'home' }, tx('a', 10, { groupId: 'home' }));
  const up = D.removeGroup(s, 'home', 2); assert.equal(D.get(up, 'limit').groupId, 'life'); assert.equal(spent(up), 10);
  const gone = D.removeGroup(up, 'life', 3); assert.equal(D.get(gone, 'limit').byGroup, undefined); assert.deepEqual(problems(D.get(gone, 'limit')), []);
  const list = answer(s, today, 'plan', {});
  assert.match(JSON.stringify(list), /"group":"Жизнь \/ Дом"/);
});
