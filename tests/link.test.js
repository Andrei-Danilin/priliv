import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import * as L from '../js/link.js';
import { duePreset, readRule } from '../js/entry.js';
import { problems } from '../js/schema.js';

const today = '2026-12-26';
const acc = { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 1000 };
const gift = { id: 'g', type: 'rule', kind: 'expense', name: 'Подарок', amount: 100, currency: 'USD', accountId: 'a', freq: 'once', interval: 1, start: '2026-12-27' };
const paid = { id: 't', type: 'tx', kind: 'expense', date: '2026-12-26', accountId: 'a', amount: 100, category: 'Другое', note: 'Подарок' };
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const left = (s) => D.pending(s, today, '2027-12-31').map(L.eventKey);
const end = (s) => D.forecast(s, today, 1).accounts.a.series.at(-1);
const tx = (o) => ({ kind: 'expense', amount: 100, date: today, accountId: 'a', note: '', ...o });

test('оплата раньше и позже плановой даты закрывает запись, без связи сумма вычитается дважды', () => {
  for (const start of ['2026-12-20', today, '2027-01-10']) {
    const rule = { ...gift, start }; const s = build(acc, rule, paid);
    assert.equal(end(s), 800); assert.equal(left(s).length, 1);
    const linked = D.put(s, L.relink(s, paid, D.pending(s, today, '2027-12-31')[0]), 2);
    assert.equal(end(linked), 900); assert.deepEqual(left(linked), []); assert.deepEqual(L.closedAs(linked, rule), { state: 'paid', date: today });
  }
});
test('похожая запись: по сумме и счёту до 10 дней, по названию — с любой суммой', () => {
  const s = build(acc, { ...acc, id: 'b' }, gift); const events = L.openEvents(s, today); const got = (o) => L.eventKey(L.suggest(s, events, tx(o)));
  assert.equal(got({}), 'g|2026-12-27'); assert.equal(got({ amount: 104 }), 'g|2026-12-27'); assert.equal(got({ amount: 110 }), '');
  assert.equal(got({ date: '2026-12-10' }), ''); assert.equal(got({ accountId: 'b' }), ''); assert.equal(got({ kind: 'income' }), '');
  assert.equal(got({ amount: 1, accountId: 'b', date: '2026-12-10', note: ' подарок ' }), 'g|2026-12-27'); assert.equal(got({ amount: NaN }), ''); assert.equal(got({ date: '' }), '');
});
test('выбор: ближайшая дата каждой записи и событие самой операции', () => {
  const rent = { ...gift, id: 'r', freq: 'month', name: 'Аренда', start: '2026-12-20' }; const own = { ...paid, ruleId: 'r', ruleDate: '2026-12-20' };
  const s = build(acc, rent, gift, own); const keys = (...a) => L.choices(...a).map(L.eventKey);
  assert.deepEqual(keys(L.openEvents(s, today), 'expense'), ['g|2026-12-27', 'r|2027-01-20']);
  assert.deepEqual(keys(L.openEvents(s, today, own), 'expense'), ['r|2026-12-20', 'g|2026-12-27']);
  assert.deepEqual(keys(L.openEvents(s, today), 'expense', ['r|2027-02-20']), ['g|2026-12-27', 'r|2027-01-20', 'r|2027-02-20']); assert.deepEqual(keys(L.openEvents(s, today), 'income'), []);
  // запись на паузе: своё событие всё равно в списке, иначе сохранение сняло бы связь
  assert.deepEqual(keys(L.openEvents(build(acc, { ...rent, paused: true }, own), today, own), 'expense'), ['r|2026-12-20']);
});
test('отвязанная операция снова открывает запись, её группа и люди остаются', () => {
  const rule = { ...gift, groupId: 'k', people: [{ id: 'p', amount: 100 }], inBudget: true }; const people = [{ id: 'k', type: 'group', name: 'Семья' }, { id: 'p', type: 'person', name: 'Аня' }];
  const s = build(acc, ...people, rule); const on = L.relink(s, { ...paid, note: '' }, L.openEvents(s, today)[0]);
  assert.deepEqual([on.ruleId, on.ruleDate, on.inBudget, on.note], ['g', '2026-12-27', true, 'Подарок']);
  const off = L.relink(D.put(s, on, 2), on, null);
  for (const k of ['ruleId', 'ruleDate', 'inBudget', 'partial']) assert.ok(!(k in off), k);
  assert.equal(off.groupId, 'k'); assert.deepEqual(off.people.map((x) => x.id), ['p']); assert.equal(left(D.put(s, off, 3)).length, 1);
});
test('связали оплату не за всех: доли остальных ждут в плане', () => {
  const s = build(acc, { id: 'p', type: 'person', name: 'Аня' }, { id: 'q', type: 'person', name: 'Боря' }, { ...gift, people: [{ id: 'p', amount: 60 }, { id: 'q', amount: 40 }] });
  const on = L.relink(s, { ...paid, amount: 60, people: [{ id: 'p', amount: 60 }] }, L.openEvents(s, today)[0]);
  assert.equal(on.partial, true); assert.deepEqual(D.pending(D.put(s, on, 2), today, '2027-01-31').map((p) => p.amount), [40]);
});
test('дату оплаченной записи поправили на день оплаты: она не возвращается, далёкий перенос — новый платёж', () => {
  const s = build(acc, gift, { ...paid, ruleId: 'g', ruleDate: gift.start }); const move = (start) => left(L.saveRule(s, gift, { ...gift, start }, today, 2));
  assert.deepEqual(move('2026-12-26'), []); assert.deepEqual(move('2027-01-05'), []); assert.deepEqual(move('2027-12-27'), ['g|2027-12-27']);
  assert.deepEqual(L.saveRule(s, null, { ...gift, id: 'n' }, today, 2).items.n.start, gift.start);
});
test('чем закрыта запись', () => {
  assert.deepEqual(L.closedAs(build(acc, gift), { ...gift, skips: [gift.start] }), { state: 'skipped' });
  assert.deepEqual(L.closedAs(build(acc), { ...gift, freq: 'month', end: '2026-12-01' }), { state: 'over', date: '2026-12-01' });
});
test('несколько счетов: форма, оплата, похожая запись, перенос в план', () => {
  const [b, c] = ['b', 'c'].map((id) => ({ ...acc, id }));
  const v = { name: 'Такси', amount: '100', currency: 'USD', start: '2026-12-27', freq: 'once', category: 'Такси', note: '', ixPct: '', ...{ accountId: '', accountIds: ['a', 'b'] } };
  const rule = readRule({ state: build(acc, b, c), kind: 'expense', v, id: 'g', today });
  assert.deepEqual([rule.accountId, rule.accountIds, problems(rule)], [undefined, ['a', 'b'], []]);
  // выбрали один счёт — списка в записи больше нет
  const one = readRule({ state: build(acc, b, c, rule), rule, kind: 'expense', v: { ...v, accountId: 'b', accountIds: undefined }, id: 'g', today });
  assert.deepEqual([one.accountId, one.accountIds], ['b', undefined]);
  assert.equal(problems({ ...rule, accountId: 'a' }).length, 1);
  const s = build(acc, b, c, rule); const events = L.openEvents(s, today);
  assert.deepEqual(['a', 'b', 'c'].map((accountId) => !!L.suggest(s, events, tx({ accountId }))), [true, true, false]);
  // счёт прошлой оплаты подставляется, только если он среди отмеченных
  const month = { ...rule, freq: 'month' }; const before = (accountId) => duePreset(build(acc, b, c, month, { ...paid, accountId, ruleId: 'g', ruleDate: '2026-12-27' }), month, '2027-01-27', today).accountId;
  assert.deepEqual([duePreset(s, rule, rule.start, today).accountId, before('b'), before('c')], [undefined, 'b', undefined]);
  const later = D.toPlan(s, { ...paid, id: 'n', date: '2027-01-05', accountId: 'c', ruleId: 'g', ruleDate: rule.start }, 2);
  assert.deepEqual([D.get(later, 'g').accountId, D.get(later, 'g').accountIds], ['c', undefined]);
});
