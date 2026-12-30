import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { demoState } from '../js/demo.js';
import { spanName } from '../js/format.js';
import { operations, plan, remindersView } from '../js/views.js';

const today = '2026-12-26';
const demo = demoState(today);

test('неделя начинается с понедельника, в том числе через границу года', () => {
  assert.equal(D.weekOf('2026-12-28'), '2026-12-28'); assert.equal(D.weekOf('2027-01-03'), '2026-12-28'); assert.equal(D.weekOf('2027-01-04'), '2027-01-04');
  assert.match(spanName('week', '2026-12-28', today), /28 дек – 3 янв 2027/); assert.equal(spanName('month', '2026-12-01', today), 'Декабрь'); assert.equal(spanName('month', '2027-01-01', today), 'Январь 2027');
});
test('суммы: в валюте итогов, без курса — в missing, переводы отдельно, без суммы не считаются', () => {
  const s = D.put(D.emptyState(), { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } }, 1);
  const e = (date, kind, amount, currency) => ({ date, kind, amount, currency });
  const { base, missing, groups } = D.periods(s, [e('2026-12-20', 'expense', 5000, 'ARS'), e('2026-12-01', 'income', 10, 'USD'), e('2026-12-02', 'transfer', 7, 'USD'), e('2026-11-30', 'expense', 1, 'RUB'), { date: '2026-11-29', kind: 'expense' }], 'month');
  assert.equal(base, 'USD'); assert.deepEqual(missing, ['RUB']);
  assert.deepEqual(groups.map(({ list, ...g }) => ({ ...g, n: list.length })), [{ key: '2026-12-01', income: 10, expense: 5, transfer: 7, n: 3 }, { key: '2026-11-01', income: 0, expense: 0, transfer: 0, n: 2 }]);
});
test('сумма списка: одна валюта — точно в ней, разные — в валюте итогов, нет курса и удалённый счёт названы', () => {
  const s = D.put(D.emptyState(), { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } }, 1);
  const e = (kind, amount, currency) => ({ kind, amount, currency });
  assert.deepEqual(D.totals(s, [e('expense', 1.5, 'RUB'), e('expense', 2, 'RUB'), { kind: 'expense' }]), { income: 0, expense: 3.5, transfer: 0, currency: 'RUB', exact: true, missing: [], n: 2, lost: 0 });
  assert.deepEqual(D.totals(s, [e('expense', 5000, 'ARS'), e('income', 10, 'USD'), e('transfer', 7, 'USD'), e('expense', 1, 'RUB'), e('expense', 9, undefined)]), { income: 10, expense: 5, transfer: 7, currency: 'USD', exact: false, missing: ['RUB'], n: 5, lost: 1 });
  assert.equal(D.totals(s, []).n, 0);
});
test('сумма показанных записей стоит над списком с фильтром и без него', () => {
  const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/([−+]) /g, '$1');
  const s = [['a', 'Чай', 10, 'once'], ['b', 'Чай', 5.5, 'once'], ['c', 'Обед', 100, 'month']].reduce((x, [id, name, amount, freq]) => D.put(x, { id, type: 'rule', kind: 'expense', name, amount, currency: 'USDT', freq, interval: 1, start: '2027-01-02' }, 1), D.put(D.emptyState(), { id: 'w', type: 'account', name: 'Кошелёк', currency: 'USDT', opening: 0 }, 1));
  assert.match(text(plan({ state: s, today })), /Сумма: 3 записи −115,5 USDT/);
  assert.match(text(plan({ state: s, today, find: { q: 'чай' } })), /Найдено: 2.*Сумма: 2 записи −15,5 USDT/);
  assert.match(text(plan({ state: s, today, find: { q: 'чай' }, by: 'month', months: 2 })), /Сумма: 2 записи −15,5 USDT/);
  const ops = D.put(D.put(s, { id: 't', type: 'tx', kind: 'expense', date: today, accountId: 'w', amount: 3 }, 1), { id: 'u', type: 'tx', kind: 'income', date: today, accountId: 'w', amount: 4 }, 1);
  assert.match(text(operations({ state: ops, today })), /Сумма: 2 записи −3 USDT \+4 USDT/);
  assert.match(text(remindersView({ state: s, today })), /Сумма: 3 записи −115,5 USDT/);
  assert.doesNotMatch(operations({ state: s, today }), /class="sum"/);
});
test('сводка плана: средние за месяц, пояснения закрыты и зависят от вида списка', () => {
  const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const open = plan({ state: demo, today }); const how = (h) => h.match(/<details class="group how"[\s\S]*?<\/details>/)[0];
  assert.match(text(open), /Приходит в месяц [\d ]+ USD Уходит в месяц [\d ]+ USD из них подписки [\d ]+ USD [\d ]+ USD в год Остаётся [\d ]+ USD/);
  assert.doesNotMatch(how(open), /^<details[^>]* open/); assert.match(how(open), /считается один раз/); assert.match(how(plan({ state: demo, today, by: 'month', months: 2 })), /на срок прогноза: 2 месяца/);
  const shut = plan({ state: demo, today, gist: '' }); assert.doesNotMatch(shut, /class="facts"|Как посчитано/); assert.match(text(shut), /Сводка плана остаётся [\d ]+ USD в месяц/);
});
test('план по месяцам сходится с прогнозом, бюджет по неделям делится без потерь', () => {
  const f = D.forecast(demo, today, 6);
  const by = (k) => D.periods(demo, D.planEvents(demo, today, 6, k), k).groups;
  const months = by('month');
  for (const m of f.months) { const g = months.find((x) => x.key.startsWith(m.month)); for (const k of ['income', 'expense']) assert.ok(Math.abs((g?.[k] ?? 0) - m[k]) < 0.01, `${m.month} ${k}`); }
  const all = (gs, k) => gs.reduce((s, g) => s + g[k], 0);
  for (const k of ['income', 'expense']) assert.ok(Math.abs(all(by('week'), k) - all(months, k)) < 0.01, k);
  const food = D.planEvents(demo, today, 6, 'week').filter((e) => e.spread);
  assert.ok(food.length > 25); for (const e of food) { assert.ok(e.from <= e.date); assert.equal(D.weekOf(e.from), D.weekOf(e.date)); assert.equal(D.monthOf(e.from), D.monthOf(e.date)); }
});
test('экраны с группировкой: заголовки с суммами, просроченное и удалённый счёт видны', () => {
  const s = [{ id: 'x', type: 'rule', kind: 'expense', name: 'Потерянное', amount: 5, currency: 'USD', accountId: 'нет', freq: 'once', start: '2027-01-02' }, { id: 'l', type: 'rule', kind: 'expense', name: 'Забытое', amount: 5, currency: 'USD', accountId: 'us', freq: 'once', start: '2026-12-20' }].reduce((x, i) => D.put(x, i, 1), demo);
  for (const by of ['week', 'month']) {
    assert.match(operations({ state: s, today, by }), /<summary class="row">/);
    const p = plan({ state: s, today, by, months: 6 }); assert.match(p, /Потерянное: счёт удалён/); assert.match(p, /Забытое[\s\S]*?не отмечено/); assert.match(p, /Отпуск/);
    const r = remindersView({ state: s, today, by, months: 6 }); assert.match(r, /Просрочено[\s\S]*Забытое[\s\S]*<summary/); assert.match(r, /Паспорт|паспорт/);
  }
});
