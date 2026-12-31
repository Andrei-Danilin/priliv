import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { duePreset, leftOut, readTx, shareMode, sharePeople, withRepeat } from '../js/entry.js';
import { compare } from '../js/statement.js';
import { answer } from '../js/ask.js';
import { snapshot } from '../js/snapshot.js';
import { applyChanges, prepare } from '../js/changes.js';

const today = '2026-12-26';
const make = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const person = (id, name, o) => ({ id, type: 'person', name, ...o });
const base = [{ id: 'settings', type: 'settings', base: 'USD' }, { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 1000 }, person('a', 'Аня'), person('b', 'Боря'), person('c', 'Вера')];
const rule = (o) => ({ id: 'r', type: 'rule', kind: 'expense', name: 'Школа', amount: 150, currency: 'USD', accountId: 'u', freq: 'month', interval: 1, start: '2026-12-20', category: 'Школа', ...o });
const tx = (id, o) => ({ id, type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'u', amount: 100, category: 'Дом', ...o });
const three = [{ id: 'a', amount: 50 }, { id: 'b', amount: 50 }, { id: 'c', amount: 50 }];
const groups = (state, list) => D.byPeople(state, list).map((g) => [D.whoTitle(state, g.who), g.list.reduce((s, x) => s + x.amount, 0)]);

test('люди: проверка поля', () => {
  const bad = (people, o) => problems(rule({ people, ...o })).length > 0;
  assert.equal(bad(three), false); assert.equal(bad([{ id: 'a' }, { id: 'b' }]), false);
  assert.ok(bad([{ id: 'a' }, { id: 'a' }])); assert.ok(bad([{ id: 'a', amount: 5 }, { id: 'b' }])); assert.ok(bad([{ id: 'a', amount: 0 }]));
  assert.ok(bad([{ id: 'a', amount: 151 }])); assert.ok(bad(three, { freq: 'budget' })); assert.equal(bad([{ id: 'a' }], { freq: 'budget' }), false);
});
test('люди: доли, общее и остаток; сумма по людям равна сумме записей', () => {
  const s = make(...base);
  const list = [tx('1', { amount: 150, people: three }), tx('2', { amount: 20, people: [{ id: 'b' }, { id: 'a' }] }), tx('3', { amount: 100, people: [{ id: 'a', amount: 60 }] }), tx('4', { amount: 7 })];
  assert.deepEqual(groups(s, list), [['Аня', 110], ['Боря', 50], ['Вера', 50], ['Аня и Боря вместе', 20], ['Вся семья', 47]]);
  assert.equal(groups(s, list).reduce((x, [, v]) => x + v, 0), 277);
});
test('люди: операция берёт людей из плана с долями от своей суммы', () => {
  const s = make(...base, rule({ people: three }));
  assert.deepEqual(D.peopleOf(s, tx('1', { ruleId: 'r', ruleDate: '2026-12-20', amount: 300 })).map((p) => p.amount), [100, 100, 100]);
  assert.equal(D.peopleOf(s, tx('1', { ruleId: 'r', people: [{ id: 'a' }] })).length, 1);
});
test('оплата не за всех: остаток ждёт в плане, потом событие закрыто', () => {
  let s = make(...base, rule({ people: three }));
  const due = () => D.pending(s, today, '2026-12-31');
  assert.equal(due()[0].amount, 150);
  s = D.put(s, tx('1', { amount: 100, ruleId: 'r', ruleDate: '2026-12-20', people: three.slice(0, 2), partial: true }), 2);
  assert.equal(due()[0].amount, 50); assert.deepEqual(due()[0].people, [three[2]]);
  assert.equal(D.forecast(s, today, 0).total.at(-1), 850);
  const p = duePreset(s, D.get(s, 'r'), '2026-12-20', today);
  assert.equal(p.amount, 50); assert.deepEqual(p.people, [three[2]]);
  assert.equal(D.pending(s, today, '2027-01-31').find((x) => x.date === '2027-01-20').amount, 150);
  s = D.put(s, tx('2', { amount: 50, ruleId: 'r', ruleDate: '2026-12-20', people: [three[2]], partial: true }), 3);
  assert.equal(due().length, 0);
  s = D.remove(s, '2', 4); assert.equal(due()[0].amount, 50);
  s = D.put(s, { ...D.get(s, 'r'), skips: ['2026-12-20'] }, 5); assert.equal(due().length, 0);
});
test('оплата не за всех: индексация и общий остаток', () => {
  let s = make(...base, rule({ amount: 160, people: three, index: { pct: 10, every: 3, next: '2026-12-01' } }));
  s = D.put(s, tx('1', { amount: 165, ruleId: 'r', ruleDate: '2026-12-20', people: three, partial: true }), 2);
  const [p] = D.pending(s, today, '2026-12-31'); assert.ok(D.near(p.amount, 11)); assert.equal(p.people, undefined);
});
test('форма: кого сняли, тот остаётся в плане; полную оплату partial не метит', () => {
  assert.deepEqual(leftOut(three, [{ id: 'a' }]), ['b', 'c']); assert.deepEqual(leftOut(three, three), []); assert.deepEqual(leftOut([{ id: 'a' }, { id: 'b' }], [{ id: 'a' }]), []); assert.deepEqual(leftOut(three, []), []);
  const s = make(...base, rule({ people: three }));
  const v = { kind: 'expense', date: today, accountId: 'u', amount: '50', note: '', category: 'Дом', people: [three[0]], partial: true };
  const read = (o) => readTx({ state: s, t: { ruleId: 'r', ruleDate: '2026-12-20' }, v: { ...v, ...o }, id: 'n', accountId: 'u', today, currencyOf: () => 'USD' });
  assert.equal(read().partial, true); assert.equal(read({ people: undefined }).partial, undefined);
  assert.throws(() => read({ date: '2027-02-01' }), /в тот день/);
});
test('форма: каждому, на всех, разные', () => {
  assert.deepEqual(sharePeople({ ids: ['a', 'b', 'c'], mode: 'each', amount: 50 }), { total: 150, people: three });
  assert.deepEqual(sharePeople({ ids: ['a', 'b'], mode: 'all', amount: 20 }), { total: 20, people: [{ id: 'a' }, { id: 'b' }] });
  assert.deepEqual(sharePeople({ ids: ['a'], mode: 'each', amount: 20 }), { total: 20, people: [{ id: 'a' }] });
  assert.deepEqual(sharePeople({ ids: [], mode: 'each', amount: 20 }), { total: 20 });
  assert.equal(shareMode(three, 150), 'each'); assert.equal(shareMode(three, 160), 'own'); assert.equal(shareMode([{ id: 'a' }, { id: 'b' }], 5), 'all');
  assert.equal(shareMode([{ id: 'a', amount: 0.001 }, { id: 'b', amount: 0.001 }], 0.004), 'own');
});
test('повтор: люди переходят в запись плана', () => {
  const { rule: r } = withRepeat(tx('1', { people: [{ id: 'a' }] }), { freq: 'month1', currency: 'USD', today, id: 'n' });
  assert.deepEqual(r.people, [{ id: 'a' }]); assert.deepEqual(problems(r), []);
});
test('удалили человека: записи целы, его доля стала общей; удалили план: люди остались у операций', () => {
  let s = make(...base, rule({ people: three }), tx('1', { amount: 150, ruleId: 'r', ruleDate: '2026-12-20' }), tx('2', { people: [{ id: 'a' }] }));
  const kept = D.remove(s, 'r', 2); assert.deepEqual(kept.items['1'].people, three);
  s = D.removePerson(s, 'a', 2);
  assert.deepEqual(D.get(s, 'r').people, three.slice(1)); assert.equal(D.get(s, '2').people, undefined);
  assert.deepEqual(groups(s, [D.get(s, 'r')]), [['Боря', 50], ['Вера', 50], ['Вся семья', 50]]); assert.equal(D.get(s, 'a'), null);
});
test('итоги человека: только его доли', () => {
  const s = make(...base, rule({ people: three }), tx('1', { amount: 90, people: [{ id: 'a' }] }), tx('2', { amount: 40, people: [{ id: 'a' }, { id: 'b' }] }));
  const x = D.personStats(s, 'a', today); assert.equal(x.monthly.expense, 50); assert.equal(x.months[0].expense, 90); assert.equal(x.left.expense, 50);
});
test('группа из строки: есть, новая, с верхней, слишком глубоко', () => {
  const s = make(...base, { id: 'g', type: 'group', name: 'Дети' }, { id: 'h', type: 'group', name: 'Школа', parentId: 'g' });
  const f = (t) => D.groupFor(s, t, ['n1', 'n2']);
  assert.deepEqual(f(''), { add: [] }); assert.deepEqual(f('дети / школа'), { id: 'h', add: [] }); assert.deepEqual(f('Школа'), { id: 'h', add: [] });
  assert.deepEqual(f('Дом'), { id: 'n1', add: [{ id: 'n1', type: 'group', name: 'Дом' }] });
  assert.deepEqual(f('дети / Кружок').add, [{ id: 'n1', type: 'group', name: 'Кружок', parentId: 'g' }]);
  assert.equal(f('Дом / Свет').add.length, 2); assert.throws(() => f('А / Б / В'), /двух/); assert.throws(() => f('я'.repeat(61)), /60/);
});
test('разложить: группа и люди сразу нескольким, остальное не меняется', () => {
  const s = make(...base, { id: 'g', type: 'group', name: 'Школа' }, rule(), tx('1', { amount: 100, note: 'Форма' }), tx('2', { ruleId: 'r', ruleDate: '2026-12-20' }), tx('3', { adjust: true }), { ...tx('4'), kind: 'transfer', toAccountId: 'u', toAmount: 1 });
  assert.deepEqual(D.ungrouped(s).tx.map((t) => t.id), ['1']); assert.deepEqual(D.ungrouped(s).rule.map((t) => t.id), ['r']);
  const n = D.arrange(s, ['1', 'r'], { groupId: 'g', who: ['a', 'b', 'c'], even: true }, 2);
  assert.deepEqual(D.get(n, '1').people, [{ id: 'a', amount: 33.33 }, { id: 'b', amount: 33.33 }, { id: 'c', amount: 33.34 }]); assert.deepEqual(D.get(n, 'r').people, three);
  assert.equal(D.get(n, '1').note, 'Форма'); assert.equal(D.ungrouped(n).tx.length + D.ungrouped(n).rule.length, 0); assert.deepEqual(D.balances(n, today), D.balances(s, today));
  assert.deepEqual([D.get(n, '1'), D.get(n, 'r')].flatMap((i) => problems(i)), []);
  assert.deepEqual(D.get(D.arrange(s, ['1'], { who: ['a', 'b'] }, 2), '1').people, [{ id: 'a' }, { id: 'b' }]);
});
test('разделить операцию: остаток тот же, выписка находит одно списание', () => {
  const s = make(...base, tx('1', { amount: 128, note: 'Скалодром' }));
  assert.throws(() => D.splitTx(s, '1', [{ id: '1', amount: 100 }, { id: '2', amount: 27 }]), /совпасть/);
  const n = D.splitTx(s, '1', [{ id: '1', amount: 112, note: 'Занятия', category: 'Дом', people: [{ id: 'a', amount: 56 }, { id: 'b', amount: 56 }] }, { id: '2', amount: 16, note: 'Такси', category: 'Дом' }], 2);
  assert.deepEqual(D.balances(n, today), D.balances(s, today)); assert.deepEqual([D.get(n, '1').note, D.get(n, '2').note, D.get(n, '2').splitId], ['Занятия', 'Такси', '1']);
  assert.deepEqual([...problems(D.get(n, '1')), ...problems(D.get(n, '2'))], []);
  assert.equal(D.canSplit(n, D.get(n, '1')), true);
  const row = { date: '2026-12-21', amount: -128, text: 'gym', currency: 'USD' };
  assert.equal(compare(n, D.get(n, 'u'), [row], today).rows[0].twin.id, '1'); assert.equal(compare(n, D.get(n, 'u'), [{ ...row, amount: -16 }], today).rows[0].twin, undefined);
});
test('агент: имена скрыты без разрешения, доли видны', () => {
  const s = make(...base.filter((i) => i.id !== 'b'), person('b', 'Боря', { share: true }), tx('1', { amount: 100, people: [{ id: 'a', amount: 60 }, { id: 'b', amount: 40 }] }));
  const seen = JSON.stringify([snapshot(s, { today, reads: ['tx', 'person'] }), answer(s, today, 'operations', {}), answer(s, today, 'operations', { group: 'person' })]);
  assert.ok(!seen.includes('Аня')); assert.ok(seen.includes('Боря'));
  const [g] = answer(s, today, 'operations', { group: 'person' }).totals; assert.deepEqual(g.groups.map((x) => [x.name, x.inBase]).sort(), [['Боря', 40], ['имя скрыто', 60]]);
  assert.match(D.toCsv(s), /Аня 60; Боря 40/);
});
test('правки агента: новый человек и доли на него', () => {
  const s = make(...base, rule());
  const file = (people, rest = []) => ({ changes: [{ type: 'person', id: 'new-1', set: { name: 'Глеб' } }, { id: 'r', base: 1, set: { people } }, ...rest] });
  const n = applyChanges(s, file([{ id: 'a', amount: 100 }, { id: 'new-1', amount: 50 }]), { today, uid: (() => { let i = 0; return () => `z${i++}`; })(), now: 5 });
  const added = D.persons(n).find((p) => p.name === 'Глеб'); assert.deepEqual(D.get(n, 'r').people, [{ id: 'a', amount: 100 }, { id: added.id, amount: 50 }]);
  assert.match(prepare(s, file([{ id: 'нет' }]), today)[1].errors[0], /такой записи нет/);
});
