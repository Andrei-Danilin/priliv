import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { snapshot } from '../js/snapshot.js';
import { demoState } from '../js/demo.js';
import { TYPES } from '../js/schema.js';
import module from '../modules/analysis/module.js';
import { facts } from '../modules/analysis/report.js';

const today = '2026-12-26';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const run = (state, o) => { const out = module.run(snapshot(state, { today, reads: module.reads, priv: module.private }), o); return { ...out, text: out.files[0].content }; };
const part = (text, title) => text.split('\n## ').find((s) => s.startsWith(title)) ?? '';
const usd = { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 100 };
const ars = { id: 'p', type: 'account', name: 'Песо', currency: 'ARS', opening: 0 };
const rates = { id: 'rates', type: 'rates', values: { ARS: { v: 1000 } } };
const tx = (id, kind, date, accountId, amount, o) => ({ id, type: 'tx', kind, date, accountId, amount, ...o });

test('файл для анализа: числа те же, что считает domain.js', () => {
  const state = demoState(today);
  const { text, files: [f] } = run(state);
  assert.equal(f.name, `priliv-analysis-${today}.txt`);
  const fc = D.forecast(state, today, 6);
  const r2 = (v) => String(Math.round(v * 100) / 100);
  assert.ok(text.includes(`Всего: ${r2(fc.startTotal)} USD. Доступно: ${r2(fc.startFree)} USD.`));
  const rows = part(text, 'Прогноз по месяцам');
  for (const m of fc.months) assert.ok(rows.includes(`| ${m.month} | ${r2(m.income)} | ${r2(m.expense)} | ${r2(m.loss)} | ${r2(m.end)} | ${r2(m.endFree)} |`), m.month);
  for (const a of D.list(state, 'account')) for (const t of fc.accounts[a.id].topups) assert.ok(part(text, 'Каких денег').includes(`| ${a.name} | ${t.date} | ${r2(t.amount)} | ${a.currency} |`));
  assert.doesNotMatch(text, /undefined|NaN|\[object|null/);
});
test('файл для анализа: личных полей нет ни одного', () => {
  // каждое личное поле схемы получает метку, метка не должна попасть в файл
  const marked = Object.entries(TYPES).filter(([, t]) => !t.system).flatMap(([type, t]) => D.list(demoState(today), type).map((i) => ({
    ...i, ...Object.fromEntries(Object.entries(t.fields).filter(([, x]) => x.t === 'text' && (t.private || x.private)).map(([k]) => [k, 'ЛИЧНОЕ'])),
    ...(type === 'status' && { country: 'NZ' }), ...(type === 'service' && { residencies: ['NZ'] }), ...(i.withheld && { withheld: 987654 }),
  })));
  const state = build(...marked);
  assert.match(JSON.stringify(state), /ЛИЧНОЕ/);
  assert.doesNotMatch(run(state).text, /ЛИЧНОЕ|Новая Зеландия|NZ|987654/);
});
test('файл для анализа: сроки выбираются, операции раньше периода и будущие в список не входят', () => {
  const state = build(usd, tx('a', 'expense', '2026-08-31', 'u', 1, { category: 'Старое' }), tx('b', 'expense', '2026-09-01', 'u', 2, { category: 'Первое' }), tx('c', 'expense', '2027-01-05', 'u', 3, { category: 'Будущее' }));
  const { text } = run(state, { ahead: '2', back: '3' });
  const ops = part(text, 'Операции с 2026-09-01');
  assert.match(ops, /Первое/); assert.doesNotMatch(ops, /Старое|Будущее/);
  assert.match(part(text, 'Ожидаемые события'), /2027-01-05 \| расход \| Будущее \| 3 \| USD \| -3/);
  assert.match(text, /\| 2027-02 \|/); assert.doesNotMatch(part(text, 'Прогноз по месяцам'), /2027-03/);
  assert.match(run(state, { ahead: 'x', back: '999' }).text, /Операции с 2025-12-01/); // чужие значения — начальные
});
test('итоги по месяцам: переводы не входят, валюты не смешиваются, нет курса — не ноль', () => {
  const state = build(usd, ars, { ...ars, id: 'e', name: 'Евро', currency: 'EUR' }, rates,
    tx('1', 'expense', '2026-12-01', 'p', 5000, { category: 'Еда' }), tx('2', 'expense', '2026-12-02', 'u', 7, { category: 'Еда' }), tx('3', 'expense', '2026-12-03', 'p', 1000, { category: 'Еда' }),
    tx('4', 'transfer', '2026-12-04', 'u', 50, { toAccountId: 'p', toAmount: 49000, route: 'P2P', loss: 2 }), tx('5', 'income', '2026-12-05', 'e', 40));
  assert.deepEqual(facts(state, '2026-12-01', today).map((g) => [g.kind, g.category, g.currency, g.amount, g.value]), [['income', '', 'EUR', 40, null], ['expense', 'Еда', 'ARS', 6000, 6], ['expense', 'Еда', 'USD', 7, 7]]);
  const { text, notes } = run(state);
  assert.match(text, /ВНИМАНИЕ: нет курса EUR/); assert.ok(notes.some((x) => /Нет курса EUR/.test(x)));
  assert.match(text, /\| 2026-12 \(не закончен\) \| 0 \| 13 \| -13 \| часть сумм без курса/);
});
test('событие в валюте без курса не показано нулём', () => {
  const rule = { id: 'r', type: 'rule', kind: 'income', name: 'Контракт', amount: 90, currency: 'USD', accountId: 'e', freq: 'month', interval: 1, start: '2027-01-10' };
  assert.match(part(run(build({ ...usd, id: 'e', currency: 'EUR' }, rule)).text, 'Ожидаемые события'), /Контракт \| 90 \| USD \| нет курса/);
});
test('текст пользователя не ломает таблицу, удалённый счёт назван', () => {
  const state = D.remove(build(usd, ars, tx('1', 'expense', '2026-12-01', 'u', 0.00000005, { category: 'a|b', note: 'раз\n## два' }), tx('2', 'expense', '2026-12-02', 'p', 3, { category: 'Еда' })), 'p', 2);
  const { text } = run(state);
  assert.ok(text.includes('| 2026-12-01 | расход | Счёт | 0.00000005 | USD | a\\|b |  |  | раз ## два |')); assert.match(text, /удалённый счёт/);
});
test('без счетов файл не собирается, а просит их добавить', () => assert.throws(() => run(D.emptyState()), /добавь/));
