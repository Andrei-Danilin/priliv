import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { snapshot, stateOf } from '../js/snapshot.js';
import { MODULES } from '../modules/index.js';
import { answer } from '../js/ask.js';
import { home } from '../js/views.js';

const today = '2026-12-26';
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≈ ${b}`);
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const rates = { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } };
const usd = { id: 'u', type: 'account', name: 'Банк', currency: 'USD', opening: 1000 };
const ars = { id: 'a', type: 'account', name: 'Песо', currency: 'ARS', opening: 500000 };
const home1 = { id: 'g', type: 'goal', name: 'Ипотека', amount: 5000, currency: 'USD', date: '2027-06-26' };
const saved = (sums, ...items) => D.saveGoal(build(rates, usd, ars, ...items), home1, sums, 2);
const pay = (o) => ({ id: 'e', type: 'rule', kind: 'expense', name: 'Аренда', amount: 300, currency: 'USD', accountId: 'u', freq: 'once', start: '2027-01-10', ...o });
const gifts = (o) => pay({ id: 'p', name: 'Подарки', approx: true, start: '2026-12-31', ...o });
const spend = (id, amount, o) => ({ id, type: 'tx', kind: 'expense', date: today, accountId: 'u', amount, category: 'Подарки', ruleId: 'p', ruleDate: '2026-12-31', ...o });

test('отложенное не входит в общую сумму и доступное, остаток счёта прежний', () => {
  const s = saved({ u: 700, a: 100000 });
  const f = D.forecast(s, today, 2);
  assert.deepEqual(D.balances(s, today), { u: 1000, a: 500000 });
  near(f.startTotal, 700); near(f.startFree, 700); near(f.reserved, 800); near(f.total.at(-1), 700); near(f.accounts.u.series[0], 300);
  const locked = D.forecast(D.put(s, { ...usd, locked: true }, 3), today, 2);
  near(locked.startTotal, 700); near(locked.startFree, 400);
});
test('платёж, на который хватает только с отложенным, просит пополнить счёт', () => {
  assert.deepEqual(D.forecast(build(usd, pay({ amount: 400 })), today, 1).accounts.u.topups, []);
  assert.deepEqual(D.forecast(saved({ u: 700 }, pay({ amount: 400 })), today, 1).accounts.u.topups, [{ date: '2027-01-10', amount: 100 }]);
});
test('инвариант прогноза с отложенным и примерной тратой', () => {
  const f = D.forecast(saved({ u: 200 }, pay(), gifts({ amount: 150 }), spend('t', 50)), today, 2);
  let from = f.startTotal;
  for (const m of f.months) { near(m.end, from + m.income - m.expense - m.loss); from = m.end; }
  near(f.months[0].approx, 100); near(f.months[1].approx, 0);
});
test('цель: где лежит, сколько осталось и по сколько в месяц', () => {
  const [g] = D.goals(saved({ u: 700, a: 300000 }), today);
  near(g.saved, 1000); near(g.left, 4000); near(g.monthly, 4000 / 6);
  assert.deepEqual(g.parts.map((p) => [p.account.id, p.amount]), [['u', 700], ['a', 300000]]);
  const [blind] = D.goals(D.saveGoal(build(usd, ars), home1, { a: 1 }), today);
  assert.deepEqual(blind.missing, ['ARS']); assert.equal(blind.left, null);
  const { amount, date, ...open } = home1;
  const [free] = D.goals(D.saveGoal(build(usd), open, { u: 5 }), today);
  assert.equal(free.left, null); assert.equal(free.monthly, null); near(free.saved, 5);
});
test('сохранение цели: правка, ноль, повтор с другого устройства, удаление', () => {
  let s = saved({ u: 700, a: 100 });
  s = D.saveGoal(s, home1, { u: 500, a: 0 }, 3);
  assert.deepEqual(D.reservedOn(s), { u: 500 }); assert.deepEqual(D.reservedOn(s, 'g'), {});
  s = D.put(s, { id: 'other', type: 'reserve', goalId: 'g', accountId: 'u', amount: 50 }, 4);
  assert.deepEqual(D.reservedOn(s), { u: 550 });
  assert.deepEqual(D.reservedOn(D.saveGoal(s, home1, {}, 5)), { u: 550 }); // не тронутое не меняется
  s = D.saveGoal(s, home1, { u: 600 }, 6);
  assert.equal(D.list(s, 'reserve').length, 1); assert.deepEqual(D.reservedOn(s), { u: 600 });
  assert.deepEqual(D.reservedOn(D.saveGoal(D.saveGoal(s, home1, { u: 0 }, 7), home1, { u: 5 }, 8)), { u: 5 });
  const gone = D.removeGoal(s, 'g', 9);
  assert.equal(D.list(gone, 'reserve').length, 0); near(D.forecast(gone, today, 1).startTotal, 1500);
  assert.equal(D.list(D.removeAccount(s, 'u', 9), 'reserve').length, 0);
  // другое устройство отложило деньги, не зная об удалении цели
  assert.deepEqual(D.reservedOn(D.merge(gone, build({ id: 'late', type: 'reserve', goalId: 'g', accountId: 'u', amount: 9 }))), {});
});
test('записи цели проходят проверку схемы', () => {
  for (const i of Object.values(saved({ u: 1 }).items).filter((x) => ['goal', 'reserve'].includes(x.type))) assert.deepEqual(problems(i), []);
  assert.equal(problems({ type: 'goal', name: 'Без суммы', currency: 'USD' }).length, 0);
  assert.equal(problems({ type: 'reserve', goalId: 'g', accountId: 'u', amount: 0 }).length, 1);
});
test('примерная трата: несколько операций уменьшают остаток, вся сумма закрывает её', () => {
  const left = (...txs) => D.pending(build(rates, usd, ars, gifts(), ...txs), today, '2027-01-31').map((p) => p.amount);
  assert.deepEqual(left(), [300]);
  assert.deepEqual(left(spend('1', 100), spend('2', 50000, { accountId: 'a' })), [150]);
  assert.deepEqual(left(spend('1', 100), spend('2', 250)), []);
  assert.deepEqual(D.pending(build(usd, gifts({ approx: false }), spend('1', 100)), today, '2027-01-31'), []); // обычный расход закрывает первая оплата
  assert.deepEqual(D.pending(build(usd, gifts({ skips: ['2026-12-31'] }), spend('1', 100)), today, '2027-01-31'), []);
});
test('примерная трата: разовую можно передвинуть, у ежегодной каждый год свой', () => {
  const [moved] = D.pending(build(usd, gifts({ start: '2027-02-10' }), spend('1', 100)), today, '2027-12-31');
  assert.equal(moved.date, '2027-02-10'); near(moved.amount, 200); near(moved.spent, 100);
  const years = D.pending(build(usd, gifts({ freq: 'month', interval: 12 }), spend('1', 100)), today, '2027-12-31');
  assert.deepEqual(years.map((p) => p.amount), [200, 300]);
});
test('примерная трата: через месяц после даты закрывается сама, если по ней тратили', () => {
  const at = (day, ...txs) => D.pending(build(usd, gifts({ freq: 'month', interval: 12 }), ...txs), day, '2027-12-01').length;
  assert.equal(at('2027-01-20', spend('1', 100)), 1); assert.equal(at('2027-02-01', spend('1', 100)), 0);
  assert.equal(at('2027-02-01'), 1); // не тратили и не закрыли: молчать нельзя
  assert.equal(at('2027-01-20', spend('1', 290)), 0); // небольшой сдвиг курса её не откроет
});
test('примерная трата: операция без курса не пропадает молча', () => {
  assert.ok(D.forecast(build(usd, ars, gifts(), spend('1', 100, { accountId: 'a' })), today, 1).missing.includes('ARS'));
});
test('примерная трата: странные данные не ломают прогноз', () => {
  const yearly = gifts({ freq: 'month', interval: 12 });
  const { ruleDate, ...loose } = spend('1', 100);
  assert.equal(D.pending(build(usd, yearly, loose), today, '2027-01-31')[0].amount, 300);
  const gone = D.removeAccount(build(usd, ars, { ...yearly, accountId: undefined }, spend('1', 290)), 'u', 2);
  assert.equal(D.pending(gone, today, '2027-01-31')[0]?.amount, 300); assert.equal(D.pending(gone, '2027-02-01', '2027-02-28').length, 0);
  for (const o of [{ id: D.taxRuleId('l', 2026) }, { category: 'Подписки', freq: 'month' }, { freq: 'budget' }, { kind: 'income' }]) assert.equal(D.isApprox(gifts(o)), false);
});
test('чат и файл для анализа считают доступное так же, как экран', () => {
  const s = saved({ u: 700 }, gifts());
  const f = D.forecast(s, today, 3);
  const a = answer(s, today, 'accounts');
  near(a.total, f.startTotal); near(a.available, f.startFree); near(a.setAside, 700);
  near(answer(s, today, 'forecast', { months: 3 }).months.at(-1).endTotal, f.total.at(-1));
  assert.deepEqual(answer(s, today, 'goals').goals.map((g) => [g.name, g.saved, g.left]), [['Ипотека', 700, 4300]]);
  assert.equal(answer(s, today, 'plan').events[0].approximate, true);
  const m = MODULES.find((x) => x.id === 'analysis');
  near(D.forecast(stateOf(snapshot(s, { today, reads: m.reads })), today, 3).startTotal, f.startTotal);
  const text = m.run(snapshot(s, { today, reads: m.reads })).files[0].content;
  assert.match(text, /Отложено на цели[^\n]*700 USD/); assert.match(text, /\| Ипотека \|/); assert.match(text, /сумма примерная/);
});
test('обзор: сумма без отложенного, цель и место, где лежат деньги', () => {
  const html = home({ state: saved({ u: 700 }), today, months: 2, offers: () => [] });
  assert.match(html, /<h1><span class="num">800/); assert.match(html, /Ипотека/); assert.match(html, /Банк[^<]*700/);
  assert.match(home({ state: saved({ u: 1200 }), today, months: 2, offers: () => [] }), /отложено больше, чем есть/);
});
