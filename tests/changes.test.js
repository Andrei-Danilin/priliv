import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../js/changes.js';
import * as D from '../js/domain.js';

const T = '2026-12-26';
let n = 0;
const uid = () => `n${++n}`;
const file = (...changes) => ({ format: C.FORMAT, v: 1, title: 'Тарифы', by: 'Агент', changes });
const base = [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 10 }, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'a', amount: 5, category: 'Еда', note: 'Кофе' },
  { id: 'c', type: 'term', kind: 'transfer', accountId: 'a', value: 1, unit: 'pct', confirmed: true }].reduce((s, i) => D.put(s, i, 1), D.emptyState());
const errors = (s, ...changes) => C.prepare(s, file(...changes)).map((r) => r.errors);
const apply = (s, f, now = 10) => C.applyChanges(s, f, { today: T, uid, now });
const term = { kind: 'limit', accountId: 'a', value: 100, unit: 'sum', currency: 'USD', docId: 'new-doc', page: 2, quote: 'Лимит 100' };
const doc = { id: 'new-doc', type: 'doc', set: { kind: 'terms', name: 'Тарифы', accountId: 'a', date: '2026-12-01' } };

test('новые записи получают свои id, ссылки между ними сохраняются', () => {
  const s = apply(base, file({ type: 'term', set: term }, doc));
  const d = D.list(s, 'doc')[0]; const t = D.list(s, 'term').find((x) => x.kind === 'limit');
  assert.notEqual(d.id, 'new-doc'); assert.equal(t.docId, d.id); assert.equal(t.confirmed, undefined);
  assert.equal(C.logs(s)[0].changes.length, 2);
});
test('правка меняет только названные поля, null очищает, отмена возвращает всё', () => {
  const s = apply(base, file({ id: 't', base: 1, set: { amount: 7, note: null } }));
  const t = D.get(s, 't'); assert.equal(t.amount, 7); assert.equal(t.category, 'Еда'); assert.ok(!('note' in t));
  const u = C.undoChanges(s, C.logs(s)[0].id, 20); assert.equal(u.done, 1);
  const { updatedAt, ...back } = D.get(u.state, 't'); const { updatedAt: _, ...was } = base.items.t; assert.deepEqual(back, was);
  assert.equal(C.logs(u.state)[0].undone, true);
  // на другом устройстве отмена побеждает правку
  assert.equal(D.get(D.merge(s, u.state), 't').amount, 5);
});
test('удаление и его отмена', () => {
  const s = apply(base, file({ id: 't', remove: true })); assert.equal(D.get(s, 't'), null);
  assert.equal(D.get(C.undoChanges(s, C.logs(s)[0].id, 20).state, 't').note, 'Кофе');
});
test('отмена не трогает то, что потом изменили или стали использовать', () => {
  const s = apply(base, file({ id: 't', set: { amount: 7 } }, { type: 'account', id: 'x', set: { name: 'Новый', currency: 'EUR' } }, doc, { type: 'term', set: term }));
  const acc = D.list(s, 'account').find((x) => x.name === 'Новый');
  const later = D.put(D.put(s, { ...D.get(s, 't'), amount: 8 }, 30), { id: 'z', type: 'tx', kind: 'income', date: T, accountId: acc.id, amount: 1 }, 30);
  const u = C.undoChanges(later, C.logs(s)[0].id, 40);
  assert.equal(u.done, 2); assert.equal(u.skipped.length, 2); assert.equal(D.get(u.state, 't').amount, 8); assert.ok(D.get(u.state, acc.id));
  assert.equal(D.list(u.state, 'doc').length, 0); assert.equal(D.list(u.state, 'term').length, 1);
  assert.equal(C.undoChanges(base, 'нет').done, 0);
});
test('опасные и ошибочные правки отклоняются', () => {
  const [e] = errors(base, { id: 't', base: 0, set: { amount: 7 } }); assert.match(e[0], /изменилась после/);
  const cases = [[{ id: 'a', remove: true }, /только в приложении/], [{ id: 'нет', set: { amount: 1 } }, /Такой записи нет/], [{ id: 't', set: { amount: 5 } }, /ничего не меняет/],
    [{ id: 't', set: { summa: 1 } }, /Неизвестное поле «summa»/], [{ id: 't', set: { updatedAt: 99 } }, /Неизвестное поле/], [{ id: 'c', set: { confirmed: true } }, /ставит только/], [{ id: 't', set: { amount: -1 } }, /неверное значение/],
    [{ id: 't', set: { accountId: 'c' } }, /Счёт: такой записи нет/], [{ type: 'log', set: {} }, /не меняет/], [{ type: 'settings', set: { base: 'EUR' } }, /только приложение/], [{ type: 'constructor', set: {} }, /не меняет/], [null, /не удалось/],
    [{ type: 'route', set: { name: 'SWIFT', fromCurrency: 'USD', toCurrency: 'ARS', feePct: 1 } }, /Источник: не заполнено/]];
  for (const [c, re] of cases) assert.match(errors(base, c)[0].join(), re, JSON.stringify(c));
  assert.match(errors(base, { id: 't', set: { amount: 7 } }, { id: 't', remove: true })[1].join(), /уже есть в другой/);
  assert.throws(() => apply(base, file({ id: 't', set: { amount: 7 } }, { type: 'term', set: term })), /Документ: такой записи нет/);
});
test('удалённое не возвращается к удалённому счёту, валюта счёта не меняется', () => {
  const s = apply(base, file({ id: 't', remove: true }));
  const u = C.undoChanges(D.removeAccount(s, 'a'), C.logs(s)[0].id, 1e13); assert.equal(u.done, 0); assert.equal(u.skipped.length, 1);
  assert.match(errors(base, { id: 'a', set: { currency: 'EUR' } })[0].join(), /Валюту счёта/);
});
test('нельзя удалить запись, на которую ссылаются; изменённое условие проверяется заново', () => {
  const s = D.put(base, { id: 'd', type: 'doc', kind: 'terms', name: 'Т', accountId: 'a', date: T }, 1);
  const linked = D.put(s, { ...D.get(s, 'c'), docId: 'd' }, 2);
  assert.match(errors(linked, { id: 'd', remove: true })[0].join(), /ссылаются/); assert.deepEqual(errors(linked, { id: 'd', remove: true }, { id: 'c', remove: true }), [[], []]);
  assert.equal(D.get(apply(base, file({ id: 'c', set: { value: 2 } })), 'c').confirmed, undefined);
});
test('файл правок: JSON в блоке, чужой формат, версия', () => {
  assert.equal(C.readChanges('```json\n' + JSON.stringify(file({ id: 't', remove: true })) + '\n```').changes.length, 1);
  for (const [t, re] of [['привет', /JSON/], ['{}', /не файл правок/], [JSON.stringify({ ...file({}), v: 2 }), /другой версии/], [JSON.stringify(file()), /нет правок/]]) assert.throws(() => C.readChanges(t), re);
});
test('в журнале остаются последние 50 записей', () => {
  let s = base; for (let i = 0; i < 53; i++) s = apply(s, file({ id: 't', set: { amount: 10 + i } }), 100 + i);
  assert.equal(C.logs(s).length, 50); assert.equal(C.logs(s)[0].changes[0].after.amount, 62);
});

test('восстановление из копии: что добавится, обновится и что останется удалённым', () => {
  const acc = (id, at, o = {}) => ({ id, type: 'account', name: id, currency: 'USD', opening: 0, updatedAt: at, ...o });
  const now = { v: 1, items: { a: acc('a', 5), b: { id: 'b', type: 'account', updatedAt: 9, deleted: true }, c: acc('c', 7, { name: 'новее' }) } };
  const copy = { v: 1, items: { a: acc('a', 5), b: acc('b', 3), c: acc('c', 2), d: acc('d', 1), e: acc('e', 6) } };
  const r = C.restorePlan(now, copy);
  assert.deepEqual([r.added, r.updated, r.gone, r.same], [2, 0, 1, 2]);
  assert.deepEqual(Object.keys(r.next.items).sort(), ['a', 'b', 'c', 'd', 'e']); assert.equal(r.next.items.b.deleted, true); assert.equal(r.next.items.c.name, 'новее');
  assert.deepEqual(D.merge(now, copy), r.next);
  assert.equal(C.restorePlan(now, { v: 1, items: { c: acc('c', 8, { name: 'из копии' }) } }).updated, 1);
  // повреждённая копия не должна попасть в данные
  for (const bad of [null, { v: 2, items: {} }, { v: 1, items: [] }, { v: 1, items: { x: acc('y', 1) } }, { v: 1, items: { x: { id: 'x', type: 'account' } } }, { v: 1, items: { x: 'текст' } }, { v: 1, items: { x: { id: 'x', type: 5, updatedAt: 1 } } }]) assert.throws(() => C.restorePlan(now, bad), /копи|формат/i);
});

test('слишком длинный текст в правке агента отклоняется', () => {
  assert.match(errors(base, { id: 't', set: { note: 'я'.repeat(1001) } })[0][0], /Название.*длиннее 1000/);
  assert.deepEqual(errors(base, { id: 't', set: { note: 'я'.repeat(1000) } })[0], []);
  assert.match(errors(base, { type: 'settings', id: 'settings', set: { categories: ['Еда', 'ю'.repeat(1001)] } }).flat().join(' '), /длиннее 1000|только приложение/);
});
test('агент не заводит второй бюджет на ту же категорию, а прежнюю пару править можно', () => {
  const budget = (o) => ({ type: 'rule', kind: 'expense', name: 'Еда', category: 'Еда', accountId: 'a', amount: 300, currency: 'USD', freq: 'budget', interval: 1, start: '2026-12-01', ...o });
  const one = D.put(base, budget({ id: 'b1' }), 1);
  const { id, type, ...set } = budget({ name: 'Рынок' });
  assert.match(errors(one, { type, id: 'x', set })[0][0], /уже есть бюджет «Еда»/);
  assert.deepEqual(errors(one, { type, id: 'x', set: { ...set, category: 'Дом' } }), [[]]);
  assert.match(errors(base, { type, id: 'x', set }, { type, id: 'y', set })[1][0], /уже есть бюджет/); // два в одном файле
  const two = D.put(one, budget({ id: 'b2', name: 'Рынок' }), 1);
  assert.deepEqual(errors(two, { id: 'b2', set: { end: '2026-12-31' } }), [[]]);
});
test('напоминание не мешает агенту удалить запись, к которой оно относится', () => {
  const st = [{ id: 't', type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'a', amount: 1, category: 'Дом' }, { id: 'n', type: 'reminder', name: 'Проверить', start: '2027-01-02', freq: 'once', txId: 't' }].reduce((s, i) => D.put(s, i, 1), D.emptyState());
  assert.deepEqual(C.prepare(st, { changes: [{ id: 't', remove: true }] })[0].errors, []);
});
