// Составные расходы и доходы: группа → группа внутри → записи плана.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { prepare } from '../js/changes.js';
import { answer } from '../js/ask.js';
import { finder } from '../js/filter.js';
import { plan, home, operations } from '../js/views.js';
import { MODULES } from '../modules/index.js';
import { snapshot } from '../js/snapshot.js';

const today = '2026-12-26';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const ars = { id: 'a', type: 'account', name: 'Банк', currency: 'ARS', opening: 1000000 };
const rates = { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } };
const group = (id, name, parentId) => ({ id, type: 'group', name, ...(parentId && { parentId }) });
const rule = (id, name, amount, o = {}) => ({ id, type: 'rule', kind: 'expense', name, amount, currency: 'ARS', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-05', category: 'Кружки', groupId: 'g', ...o });
const taxi = (o) => rule('t', 'Такси', 15000, { freq: 'week', start: '2026-12-07', approx: true, category: 'Транспорт', ...o });
const tx = (id, amount, o = {}) => ({ id, type: 'tx', kind: 'expense', date: '2026-12-08', accountId: 'a', amount, category: 'Транспорт', ...o });
const base = (...more) => build(rates, ars, group('p', 'Ребёнок'), group('g', 'Скалодром', 'p'), rule('m', 'Занятия', 90000), taxi(), ...more);
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);

test('группа складывает части с разными периодами', () => {
  const s = base();
  const x = D.groupStats(s, 'g', today);
  near(x.monthly.expense, 90000 + (15000 * 52) / 12); assert.equal(x.monthly.currency, 'ARS'); assert.equal(x.approx, true);
  near(D.groupStats(s, 'p', today).monthly.expense, x.monthly.expense);
  assert.equal(D.groupName(s, 'g'), 'Ребёнок / Скалодром');
});
test('месяц: потрачено и ещё ожидается, как в прогнозе', () => {
  const s = base(tx('1', 21000, { ruleId: 't', ruleDate: '2026-12-07' }), tx('2', 5000, { groupId: 'p' }), tx('3', 900));
  const g = D.groupStats(s, 'g', today); const p = D.groupStats(s, 'p', today);
  near(g.months[0].expense, 21000); near(p.months[0].expense, 26000); assert.equal(p.months[0].month, '2026-12');
  // не отмеченные 14 и 21 декабря стоят сегодняшним днём, впереди 28-е
  near(g.left.expense, 45000);
  near(D.forecast(s, today, 0).months[0].expense, 45);
});
test('операция наследует группу записи плана, своя важнее, перевод в группы не входит', () => {
  const s = base(group('q', 'Другое'), rule('b', 'Обеды', 100, { freq: 'budget', category: 'Еда', start: '2026-12-01' }));
  const of = D.grouper(s);
  assert.equal(of(tx('1', 1, { ruleId: 't' })), 'g'); assert.equal(of(tx('1', 1, { ruleId: 't', groupId: 'q' })), 'q'); assert.equal(of(tx('1', 1)), null);
  assert.equal(of(tx('1', 1, { category: 'Еда' })), 'g'); assert.equal(of(tx('1', 1, { category: 'Еда', date: '2026-11-30' })), null); // бюджет ещё не начался
  assert.equal(of({ ...tx('1', 1, { groupId: 'g' }), kind: 'transfer' }), null); assert.equal(of(tx('1', 1, { groupId: 'нет' })), null);
});
test('запись плана удалили — прошлые траты остаются в группе', () => {
  const s = D.remove(base(tx('1', 21000, { ruleId: 't' })), 't', 5);
  assert.equal(D.get(s, '1').groupId, 'g'); near(D.groupStats(s, 'g', today).months[0].expense, 21000);
});
test('удаление группы поднимает содержимое на уровень выше', () => {
  const s = base(tx('1', 5, { groupId: 'g' }));
  const up = D.removeGroup(s, 'g', 5); assert.equal(D.get(up, 'm').groupId, 'p'); assert.equal(D.get(up, '1').groupId, 'p');
  const free = D.removeGroup(s, 'p', 5); assert.equal(D.get(free, 'g').parentId, undefined); assert.equal(D.get(free, 'm').groupId, 'g');
  assert.equal(D.get(D.removeGroup(up, 'p', 6), 'm').groupId, undefined);
});
test('два устройства вложили группы друг в друга: каждая видна один раз', () => {
  const s = build(ars, group('x', 'X', 'y'), group('y', 'Y', 'x'), group('z', 'Z', 'x'), rule('m', 'А', 1, { groupId: 'x' }), rule('n', 'Б', 1, { groupId: 'z' }));
  const t = D.groupTree(s, D.list(s, 'rule'), { empty: true });
  assert.deepEqual(t.groups.map((g) => g.group.id).sort(), ['x', 'y', 'z']); assert.deepEqual(t.loose, []);
  D.groupStats(s, 'x', today);
});
test('дерево: только группы с нужными записями, пустую группу не теряем', () => {
  const s = base(group('w', 'Работа'), rule('i', 'Зарплата', 5, { kind: 'income', groupId: 'w', category: undefined }), group('e', 'Пустая'), rule('l', 'Аренда', 9, { groupId: undefined }));
  const t = D.groupTree(s, D.list(s, 'rule').filter((r) => r.kind === 'expense'));
  assert.deepEqual(t.groups.map((g) => g.group.id), ['p']); assert.deepEqual(t.groups[0].inner.map((g) => [g.group.id, g.parts.length]), [['g', 2]]); assert.deepEqual(t.loose.map((r) => r.id), ['l']);
  assert.deepEqual(D.groupTree(s, [], { empty: true }).groups.map((g) => g.group.id), ['e']);
});
test('новый составной расход: группа, родитель по имени и части одним действием', () => {
  const s = base();
  const { groupId, ...part } = rule('n', 'Занятия', 5);
  const next = D.saveGroup(s, group('h', 'Лошади'), { parent: ' ребёнок ', parentId: 'new', rules: [part], take: ['m'] }, 5);
  assert.equal(D.get(next, 'h').parentId, 'p'); assert.equal(D.get(next, 'new'), null); assert.equal(D.get(next, 'n').groupId, 'h'); assert.equal(D.get(next, 'm').groupId, 'h');
  const other = D.saveGroup(s, group('h', 'Корм'), { parent: 'Кот', parentId: 'new' }, 5);
  assert.equal(D.get(other, 'new').name, 'Кот'); assert.equal(D.get(other, 'h').parentId, 'new');
  assert.equal(D.get(D.saveGroup(s, group('h', 'Кот'), { parent: 'кот', parentId: 'new' }, 5), 'h').parentId, undefined); // сама в себя не входит
});
test('еженедельная примерная трата закрывается, когда настал следующий раз', () => {
  const dates = (day, ...txs) => D.pending(build(rates, ars, taxi({ start: '2026-12-21' }), ...txs), day, '2026-12-28').map((p) => p.date);
  const paid = tx('1', 9000, { ruleId: 't', ruleDate: '2026-12-21' });
  assert.deepEqual(dates('2026-12-26', paid), ['2026-12-21', '2026-12-28']); assert.deepEqual(dates('2026-12-28', paid), ['2026-12-28']);
  assert.deepEqual(dates('2026-12-28'), ['2026-12-21', '2026-12-28']); // не тратили — молчать нельзя
});
test('будущая трата и повтор сохраняют группу', () => {
  const s = D.toPlan(base(), tx('f', 5, { date: '2027-01-02', groupId: 'g', note: 'Скальники' }), 5);
  assert.equal(D.get(s, 'plan-f').groupId, 'g');
  const moved = D.toPlan(base(), tx('f', 5, { date: '2027-01-02', ruleId: 'm', ruleDate: '2027-01-05' }), 5);
  assert.equal(D.get(moved, 'plan-f').groupId, 'g');
});
test('схема и правки агента: не глубже двух уровней', () => {
  const s = base();
  for (const i of Object.values(s.items)) assert.deepEqual(problems(i), []);
  assert.equal(problems(rule('x', 'П', 1, { kind: 'transfer', toAccountId: 'a', category: undefined })).length, 1);
  const errors = (...changes) => prepare(s, { changes }, today).flatMap((r) => r.errors);
  assert.deepEqual(errors({ type: 'group', id: 'n', set: { name: 'Лошади', parentId: 'p' } }, { type: 'rule', set: { ...rule('', 'Занятия', 5, { groupId: 'n' }), id: undefined, type: undefined } }).filter((e) => !/Неизвестное поле/.test(e)), []);
  assert.match(errors({ type: 'group', set: { name: 'Глубже', parentId: 'g' } })[0], /двух уровней/);
  assert.match(errors({ type: 'group', id: 'n', set: { name: 'Семья' } }, { id: 'p', set: { parentId: 'n' } })[0], /двух уровней/);
  assert.match(errors({ id: 'g', set: { parentId: 'g' } })[0], /двух уровней/);
});
test('фильтр, чат, выгрузки и экраны знают о группе', () => {
  const s = base(tx('1', 21000, { ruleId: 't', note: 'Такси' }), tx('2', 5, { note: 'Прочее' }));
  const has = (find) => D.list(s, 'tx').filter(finder(s, find, today)).map((t) => t.id);
  assert.deepEqual(has({ groupId: 'p' }), ['1']); assert.deepEqual(has({ q: 'скалодром' }), ['1']);
  const ops = answer(s, today, 'operations', { inGroup: 'ребёнок', group: 'group' });
  assert.deepEqual(ops.totals[0].groups.map((g) => [g.name, g.byCurrency.ARS]), [['Ребёнок / Скалодром', 21000]]);
  assert.equal(answer(s, today, 'plan').events[0].group, 'Ребёнок / Скалодром');
  for (const id of ['analysis', 'ops-csv']) { const m = MODULES.find((x) => x.id === id); assert.match(m.run(snapshot(s, { today, reads: m.reads })).files[0].content, /Ребёнок \/ Скалодром/, id); }
  assert.match(home({ state: s, today, months: 2, offers: () => [] }), /Такси<\/span>[\s\S]*?Ребёнок \/ Скалодром, /); assert.match(operations({ state: s, today }), /Ребёнок \/ Скалодром, /);
  // по месяцам: внутри месяца та же иерархия с суммами. В «Операциях» и под фильтром раскрыта, в «Плане» свёрнута
  const opened = /<details class="group tree"[^>]* open><summary[^>]*><span class="main">Ребёнок[\s\S]*?<details class="group tree"[^>]* open><summary[^>]*><span class="main">Скалодром[\s\S]*?Такси/;
  for (const [page, find] of [[operations], [plan, { q: 'такси' }]]) assert.match(page({ state: s, today, by: 'month', months: 2, find }), opened);
  for (const by of ['', 'week', 'month']) assert.doesNotMatch(plan({ state: s, today, by, months: 2 }), /<details class="group tree"[^>]* open>/);
  const html = plan({ state: s, today });
  assert.match(html, /Ребёнок[\s\S]*155.000[\s\S]*в мес\.[\s\S]*Скалодром[\s\S]*Занятия/);
});

test('перенос записи плана в другую группу: операции идут за ней, остальное в записи прежнее', () => {
  const rule = (id, o = {}) => ({ id, type: 'rule', kind: 'expense', name: id, amount: 10, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-05', category: 'Другое', ...o });
  const limit = { freq: 'budget', byGroup: true };
  const s = [{ id: 'a', type: 'account', name: 'Банк', currency: 'USD', opening: 0 }, { id: 'g1', type: 'group', name: 'Дом' }, { id: 'g2', type: 'group', name: 'Дети' }, rule('r', { groupId: 'g1', note: 'x' }), rule('l1', { ...limit, groupId: 'g1' }), rule('l2', { ...limit, groupId: 'g2' }), { id: 't', type: 'tx', kind: 'expense', date: '2026-12-05', accountId: 'a', amount: 10, ruleId: 'r', ruleDate: '2026-12-05' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  const moved = D.moveRule(s, 'r', 'g2', 5);
  assert.deepEqual(D.get(moved, 'r'), { ...D.get(s, 'r'), groupId: 'g2', updatedAt: 5 });
  assert.equal(D.grouper(moved)(D.get(moved, 't')), 'g2');
  assert.ok(!('groupId' in D.get(D.moveRule(s, 'r', ''), 'r')));
  for (const [id, to] of [['r', 'g1'], ['r', 'нет такой'], ['нет', 'g1']]) assert.equal(D.moveRule(s, id, to), s); // лишней правки нет
  assert.throws(() => D.moveRule(s, 'l1', ''), /без группы/); assert.throws(() => D.moveRule(s, 'l1', 'g2'), /уже есть лимит «l2»/);
  assert.equal(D.get(D.moveRule(D.remove(s, 'l2'), 'l1', 'g2'), 'l1').groupId, 'g2');
});
test('группа, где остались только законченные записи, видна, если смотреть на действующие', () => {
  const s = [{ id: 'g', type: 'group', name: 'Ремонт' }, { id: 'r', type: 'rule', kind: 'expense', name: 'Плитка', amount: 1, currency: 'USD', freq: 'once', start: '2026-01-01', groupId: 'g' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  assert.equal(D.groupTree(s, [], { empty: true }).groups.length, 0); assert.equal(D.groupTree(s, [], { empty: true, among: [] }).groups.length, 1);
});
