// Оплаченное за месяц: платёж остаётся в плане на своём месте, видно, сколько уже оплачено и сколько осталось.
import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { plan } from '../js/views.js';

const today = '2026-12-26';
const FROM = '2026-12-01';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const rule = (id, name, amount, o = {}) => ({ id, type: 'rule', kind: 'expense', name, amount, currency: 'ARS', accountId: 'a', freq: 'month', interval: 12, start: '2026-12-30', category: 'Кружки', groupId: 'g', ...o });
const tx = (id, date, amount, o = {}) => ({ id, type: 'tx', kind: 'expense', date, accountId: 'a', amount, category: 'Кружки', ...o });
const base = (...more) => build({ id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } }, { id: 'a', type: 'account', name: 'Банк', currency: 'ARS', opening: 9000000 }, { id: 'g', type: 'group', name: 'Плавание' },
  rule('full', 'Абонемент', 5330000), rule('pre', 'Предоплата', 2000000, { start: today }), ...more);
const paidPre = tx('t', today, 2000000, { ruleId: 'pre', ruleDate: today });
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/([−+≈]) /g, '$1');
const places = (s, by) => D.paidEvents(s, today, FROM, '9999', by).map((e) => [e.date, e.paidOn, e.amount]);

test('оплата стоит в месяце плана, а опоздавшая — там, где её ждали последней', () => {
  const pay = (date, ruleDate) => places(base(tx('t', date, 10, { ruleId: 'pre', ruleDate })));
  assert.deepEqual(pay('2026-12-26', '2027-01-05'), [['2027-01-05', '2026-12-26', 10]]); // заранее
  assert.deepEqual(pay('2026-12-10', '2026-11-28'), [['2026-12-10', '2026-12-10', 10]]); // с опозданием
  assert.deepEqual(pay('2026-11-28', '2026-11-28'), []); // прошлый месяц
  assert.deepEqual(pay('2026-12-29', '2026-12-29'), []); // ещё не случилось
  assert.deepEqual(places(base(tx('t', today, 10), tx('u', today, 10, { ruleId: 'нет', ruleDate: today }))), []); // не из плана
});
test('траты бюджета — одной строкой за месяц или неделю, каждая один раз', () => {
  const s = base(rule('food', 'Еда', 300, { currency: 'USD', freq: 'budget', interval: 1, start: FROM, category: 'Еда', groupId: undefined }), rule('food2', 'Еда 2', 300, { currency: 'USD', freq: 'budget', start: '2026-12-02', category: 'Еда' }),
    tx('1', '2026-12-03', 10000, { category: 'Еда' }), tx('2', '2026-12-25', 5000, { category: 'Еда' }), tx('3', '2026-12-25', 7000, { category: 'Еда', ruleId: 'pre', ruleDate: '2026-12-25', inBudget: true }));
  const budget = (by) => D.paidEvents(s, today, FROM, '9999', by).filter((e) => e.spread).map((e) => [e.ruleId, e.date, e.amount, e.currency]);
  assert.deepEqual(budget('month'), [['food', '2026-12-25', 15, 'USD']]);
  assert.deepEqual(budget('week'), [['food', '2026-12-03', 10, 'USD'], ['food', '2026-12-25', 5, 'USD']]);
});
test('примерная разовая: траты остаются с ней и после переноса даты', () => {
  const s = base(rule('trip', 'Отпуск', 500, { freq: 'once', approx: true, start: '2027-02-10' }), tx('t', '2026-12-20', 100, { ruleId: 'trip', ruleDate: '2027-01-10' }));
  assert.deepEqual(places(s), [['2027-02-10', '2026-12-20', 100]]);
});
test('план по месяцам: в группе видно оплаченное, остаток и дату платежа', () => {
  const html = plan({ state: base(paidPre), today, months: 2, by: 'month' });
  const group = text(html.match(/data-fold="planexpense-month-2026-12-01-g"[\s\S]*?<\/details>/)[0].replace(/^[^>]*>/, ''));
  assert.match(group, /Плавание 2 записи ✓ оплачено 2 000 000 ARS −5 330 000 ARS осталось/);
  assert.match(group, /Абонемент.*26 дек Предоплата ✓ оплачено −2 000 000 ARS/);
  const all = text(html);
  assert.match(all, /этот месяц, 2 записи ✓ оплачено 2 000 USD −5 330 USD осталось/);
  assert.match(all, /Сумма: 1 запись без оплаченного −5 330 000 ARS/);
  assert.match(all, /Декабрь: оплачено 2 000 USD Декабрь: осталось 5 330 USD/);
  assert.doesNotMatch(text(plan({ state: base(), today, months: 2, by: 'month' })), /✓/);
});
test('оплачено всё: группа не исчезает, осталось ноль; сумма к оплате сходится с прогнозом', () => {
  const s = base(paidPre, tx('u', today, 5330000, { ruleId: 'full', ruleDate: '2026-12-30' }));
  assert.match(text(plan({ state: s, today, months: 2, by: 'month' })), /Плавание 2 записи ✓ оплачено 7 330 000 ARS 0 ARS осталось/);
  assert.equal(D.forecast(s, today, 0).months[0].expense, 0);
  const g = D.groupStats(base(paidPre), 'g', today);
  assert.deepEqual([g.paid.expense, g.paid.currency, g.left.expense], [2000000, 'ARS', 5330000]);
});
test('обычный вид плана: у повторяющейся записи видна дата оплаты', () => {
  assert.match(text(plan({ state: base(paidPre), today })), /Предоплата раз в год, 26 дек, Банк ✓ оплачено 26 дек/);
});
