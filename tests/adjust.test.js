// Выравнивание: остаток поправили руками, разница стала операцией с пометкой.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems, carry } from '../js/schema.js';
import { frequent } from '../js/hints.js';
import { answer } from '../js/ask.js';
import { facts } from '../modules/analysis/report.js';
import { yearReport } from '../modules/year-report/report.js';

const today = '2026-12-26';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const usd = { id: 'u', type: 'account', name: 'Банк', currency: 'USD', opening: 1000, proof: 'папка' };
const food = { id: 'b', type: 'rule', kind: 'expense', name: 'Еда', amount: 300, currency: 'USD', accountId: 'u', freq: 'budget', interval: 1, start: '2026-12-01', category: 'Еда' };
const move = (s, by, o) => D.moveBalance(s, 'u', by, { today, ...o }, 10);
const all = (s) => D.list(s, 'tx');
const id = 'adjust-u-2026-12-26';

test('разница становится расходом или доходом с пометкой, начальный остаток прежний', () => {
  const less = move(build(usd), -120.1);
  assert.deepEqual(all(less).map(({ updatedAt, ...t }) => t), [{ id, type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 120.1, adjust: true, category: D.ADJUST }]);
  const more = move(build(usd), 30);
  assert.equal(all(more)[0].kind, 'income'); assert.equal(all(more)[0].category, undefined);
  for (const [s, bal] of [[less, 879.9], [more, 1030]]) { assert.equal(D.balances(s, today).u, bal); assert.equal(D.get(s, 'u').opening, 1000); assert.deepEqual(problems(all(s)[0]), []); }
  const s = build(usd); assert.equal(move(s, 0), s); assert.equal(D.moveBalance(s, 'нет', 5, { today }), s);
});
test('ошибка в начальном остатке: операции нет', () => {
  const s = move(build(usd), -100, { opening: true });
  assert.deepEqual(all(s), []); assert.equal(D.get(s, 'u').opening, 900);
});
test('за день одно выравнивание на счёт, дописанное владельцем не меняется', () => {
  const s = move(move(build(usd), -120), 50);
  assert.deepEqual(all(s).map((t) => [t.id, t.kind, t.amount]), [[id, 'expense', 70]]);
  assert.deepEqual(all(move(s, 100)).map((t) => [t.kind, t.amount, t.category]), [['income', 30, undefined]]);
  const back = move(s, 70); assert.deepEqual(all(back), []); assert.equal(D.balances(back, today).u, 1000);
  assert.equal(all(move(back, -5)).length, 1); // после удаления та же запись появляется снова
  for (const known of [{ note: 'Рынок' }, { category: 'Еда' }, { adjust: undefined }, { date: '2026-12-25' }]) {
    const next = move(D.put(s, { ...D.get(s, id), ...known }), -5);
    assert.deepEqual(all(next).map((t) => [t.id, t.amount]), [[id, 70], [`${id}-2`, 5]]); assert.equal(D.balances(next, today).u, 925);
  }
  const paper = move(D.put(s, { id: 'd', type: 'doc', kind: 'other', name: 'Чек', txId: id }), 70);
  assert.equal(all(paper).length, 2); // к записи приложен документ: терять его нельзя
});
test('два устройства поправили один остаток без связи: разница вычитается один раз', () => {
  const s = build(usd);
  const both = D.merge(D.moveBalance(s, 'u', -200, { today }, 10), D.moveBalance(s, 'u', -200, { today }, 20));
  assert.equal(D.balances(both, today).u, 800);
});
test('бюджет: трата без записи не уменьшает его, пока не выбрана категория', () => {
  const s = move(build(usd, food), -100);
  assert.equal(D.budgetMonth(s, food, '2026-12', today).spent, 0);
  assert.equal(D.budgetMonth(D.put(s, { ...D.get(s, id), category: 'Еда' }), food, '2026-12', today).spent, 100);
});
test('выравнивание в плюс — не доход: декларации, риски и происхождение', () => {
  const law = { id: 'l', type: 'law', kind: 'declaration', name: 'Годовая', country: 'US', scope: 'income', currency: 'USD', due: [{ year: 2026, date: '2027-04-15' }] };
  const s = move(build(usd, law), 200);
  assert.ok(!D.risks(s, today).some((r) => r.kind === 'income'));
  const parts = D.moneyOf(s, 'u', today);
  assert.deepEqual(parts.map((p) => [p.from, p.amount, p.confirmed]), [['u', 1000, true], [null, 200, false]]);
  const marked = (o) => D.put(s, { ...D.get(s, id), declarationIds: ['l'], ...o });
  assert.equal(yearReport(marked(), 'l', 2026, today).rows.length, 0); assert.equal(D.declarations(marked(), today, '2027-12-31')[0].n, 0);
  const real = marked({ adjust: undefined }); // владелец снял отметку: обычный доход
  assert.equal(yearReport(real, 'l', 2026, today).rows.length, 1); assert.equal(D.declarations(real, today, '2027-12-31')[0].n, 1); assert.ok(D.risks(real, today).some((r) => r.kind === 'income'));
});
test('итоги, выгрузки и подсказки отличают выравнивание', () => {
  const s = move(build(usd, { ...usd, id: 'e', currency: 'EUR' }), -100);
  const two = D.moveBalance(s, 'e', 7, { today }, 10);
  assert.deepEqual(D.adjusted(two, '2026-12'), [{ currency: 'EUR', spent: 0, got: 7 }, { currency: 'USD', spent: 100, got: 0 }]); assert.deepEqual(D.adjusted(two, '2026-11'), []);
  assert.deepEqual(facts(two, '2026-12-01', today).map((g) => [g.kind, g.category]).sort(), [['expense', D.ADJUST], ['income', D.ADJUST]]);
  assert.match(D.toCsv(s), /,adjustment,group,people\n.*,yes,,$/); assert.equal(D.itemName(all(move(build(usd), 5))[0]), D.ADJUST);
  assert.equal(answer(s, today, 'operations', {}).rows[0].adjustment, true);
  const noted = [1, 2].reduce((x, n) => D.put(x, { id: `t${n}`, type: 'tx', kind: 'expense', date: today, accountId: 'u', amount: 5, category: 'Еда', note: 'Рынок', adjust: true }), s);
  assert.deepEqual(frequent(noted, 'expense', today), []);
  assert.equal(carry(all(s)[0], [], 'transfer').adjust, undefined);
});
