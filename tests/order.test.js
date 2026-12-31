// Порядок списков, который задал владелец перетаскиванием.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { forAgent } from '../js/agent.js';
import { undoChanges } from '../js/changes.js';
import { plan, home } from '../js/views.js';

const today = '2026-12-26';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const group = (id, name, parentId) => ({ id, type: 'group', name, ...(parentId && { parentId }) });
const rule = (id, name, o = {}) => ({ id, type: 'rule', kind: 'expense', name, amount: 10, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-05', category: 'Другое', ...o });
const base = (...more) => build({ id: 'a', type: 'account', name: 'Банк', currency: 'USD', opening: 100 }, group('g1', 'Аренда'), group('g2', 'Жизнь'), rule('r1', 'Дом', { groupId: 'g1' }), rule('r2', 'Еда', { groupId: 'g2' }), rule('r3', 'Кафе', { groupId: 'g2' }), rule('r4', 'Врач'), ...more);
const ids = (s) => s.items['order-expense'].ids;
/** Строки расходов сверху вниз, как на экране. */
const shown = (s, o = {}) => [...plan({ state: s, today, ...o }).split('data-panel="expense"')[1].split('data-panel="subs"')[0].matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]);

test('без своего порядка всё как раньше: группы по названию, потом записи', () => {
  assert.deepEqual(shown(base()), ['g1', 'r1', 'g2', 'r2', 'r3', 'r4']);
});
test('порядок верхнего уровня и внутри группы независимы, группу можно поставить после записи', () => {
  let s = D.saveOrder(base(), 'expense', ['r4', 'g2', 'g1']);
  assert.deepEqual(shown(s), ['r4', 'g2', 'r2', 'r3', 'g1', 'r1']);
  s = D.saveOrder(s, 'expense', ['r3', 'r2']);
  assert.deepEqual(shown(s), ['r4', 'g2', 'r3', 'r2', 'g1', 'r1']);
  assert.deepEqual(problems(s.items['order-expense']), []);
});
test('новое встаёт в конец, удалённое из порядка уходит, ещё не пришедшее с другого устройства остаётся', () => {
  let s = D.saveOrder(base(), 'expense', ['r4', 'чужая', 'g2', 'g1']);
  s = D.put(s, group('g0', 'Авто')); s = D.put(s, rule('r5', 'Бензин', { groupId: 'g0' }));
  assert.deepEqual(shown(s).filter((x) => !/r[1235]/.test(x)), ['r4', 'g2', 'g1', 'g0']);
  assert.deepEqual(ids(D.saveOrder(D.remove(s, 'r4'), 'expense', ['g1', 'g2'])), ['чужая', 'g1', 'g2']);
});
test('перестановка не трогает записи: правка суммы на другом устройстве не теряется', () => {
  const s = base();
  const here = D.saveOrder(s, 'expense', ['g2', 'g1', 'r4'], 20); const there = D.put(s, rule('r4', 'Врач', { amount: 99 }), 10);
  for (const x of [D.merge(here, there), D.merge(there, here)]) { assert.equal(D.get(x, 'r4').amount, 99); assert.equal(shown(x)[0], 'g2'); }
});
test('агент порядка не видит, отменить его правку порядок не мешает', () => {
  const s = D.saveOrder(D.put(base(), rule('new', 'Новое'), 5), 'expense', ['new', 'r4']);
  assert.ok(!JSON.stringify(forAgent(s, { today, priv: true, notes: true })).includes('order-expense'));
  const log = { id: 'l', type: 'log', title: 'x', date: today, changes: [{ id: 'new', before: null, after: s.items.new, stamp: 5 }] };
  assert.equal(undoChanges(D.put(s, log), 'l').done, 1);
});
test('под фильтром и по неделям строки не перетаскиваются', () => {
  assert.deepEqual(shown(base(), { find: { q: 'еда' } }), []);
  assert.doesNotMatch(plan({ state: base(), today, by: 'week', months: 2 }), /data-(order|key)=/);
});
test('счета: организации и счета внутри них в порядке владельца, на экране и в выборе', () => {
  const acc = (id, name, serviceId) => ({ id, type: 'account', name, currency: 'USD', opening: 1, ...(serviceId && { serviceId }) });
  let s = build(acc('x', 'Один'), { id: 's', type: 'service', kind: 'bank', name: 'Банк' }, acc('b1', 'Банк USD', 's'), acc('b2', 'Банк EUR', 's'), acc('y', 'Два'));
  const all = () => D.accountGroups(s).flatMap((g) => g.accounts).map((a) => a.id);
  assert.deepEqual(all(), ['x', 'b1', 'b2', 'y']);
  s = D.saveOrder(D.saveOrder(s, 'accounts', ['s', 'y', 'x']), 'accounts', ['b2', 'b1']);
  assert.deepEqual(all(), ['b2', 'b1', 'y', 'x']);
  assert.deepEqual([...home({ state: s, today, months: 2, offers: () => [] }).matchAll(/data-key="([^"]+)"/g)].map((m) => m[1]), ['s', 'b2', 'b1', 'y', 'x']);
});
