import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js'; import { answer, rules, TOOLS } from '../js/ask.js'; import { chatAi } from '../js/ai.js'; import { demoState } from '../js/demo.js';

const today = '2026-12-26';
const make = (...items) => items.reduce((s, i, n) => D.put(s, i, n + 1), D.emptyState());
const acc = (id, name, currency = 'USD', o = {}) => ({ id, type: 'account', name, currency, opening: 100, ...o });
const tx = (id, o) => ({ id, type: 'tx', kind: 'expense', date: '2026-12-10', accountId: 'a', amount: 10, category: 'Еда', ...o });
const ask = (s, name, args) => answer(s, today, name, args);

test('каждый запрос работает на примере, личного в ответах нет', () => {
  const s = [{ id: 'us', proof: 'СЕКРЕТ' }, { id: 'y1', proof: 'СЕКРЕТ' }, { id: 's1', residencies: ['ES'] }].reduce((x, { id, ...o }) => D.put(x, { ...x.items[id], ...o }, 99), demoState(today));
  const args = { transfer_ways: { from: 'Счёт в США', to: 'Банк в Аргентине', amount: 1000 } };
  const all = TOOLS.map((t) => { const r = ask(s, t.name, args[t.name]); assert.equal(r.error, undefined, `${t.name}: ${r.error}`); return JSON.stringify(r); }).join('\n');
  for (const secret of ['СЕКРЕТ', '"ES"', '"PT"', 'FATCA', 'Годовая декларация', 'Папка', 'residenc', 'declaration']) assert.ok(!all.includes(secret), secret);
  assert.ok(!rules(today).includes('Счёт в США')); assert.deepEqual(TOOLS.map((t) => [t.type, t.parameters.type]), TOOLS.map(() => ['function', 'object']));
});
test('счета и прогноз совпадают с экранами', () => {
  const s = demoState(today); const f = D.forecast(s, today, 2); const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);
  const a = ask(s, 'accounts'); near(a.total, f.startTotal); near(a.available, f.startFree); near(a.accounts.find((x) => x.name === 'Счёт в Европе').balance, 1250);
  const g = ask(s, 'forecast', { months: 2 }); assert.equal(g.months.length, 3); near(g.months[2].endTotal, f.months[2].end); assert.equal(g.topUp.length, Object.values(f.accounts).flatMap((x) => x.topups).length);
  assert.equal(ask(s, 'forecast', { months: 0 }).months.length, 1); assert.equal(ask(s, 'forecast', { months: 99 }).months.length, 13); assert.equal(ask(s, 'forecast').months.length, 4);
  const lost = make(acc('a', 'А'), { id: 'r', type: 'rule', kind: 'expense', name: 'Аренда', amount: 1, currency: 'USD', accountId: 'x', freq: 'month', interval: 1, start: '2027-01-01', category: 'Дом' }); assert.deepEqual(ask(lost, 'forecast').notCounted, ['Аренда']);
});
test('операции: отбор, итоги по валютам, группы без самих записей', () => {
  const s = make(acc('a', 'Банк'), acc('b', 'Песо', 'ARS'), { id: 'rates', type: 'rates', date: today, values: { ARS: { v: 1000 } } }, acc('c', 'Без курса', 'XXX'),
    tx('1', { note: 'Кофе' }), tx('2', { accountId: 'b', amount: 5000 }), tx('3', { date: '2026-11-01', category: 'Дом' }), tx('4', { accountId: 'c', amount: 7 }), tx('5', { kind: 'income', amount: 50, category: undefined }));
  const food = ask(s, 'operations', { kind: 'expense', category: 'еда', from: '2026-12-01' });
  assert.deepEqual(food.totals, [{ kind: 'expense', count: 3, byCurrency: { USD: 10, ARS: 5000, XXX: 7 }, inBase: 15, notInBase: 1 }]); assert.equal(food.rows.length, 3);
  const by = ask(s, 'operations', { kind: 'expense', group: 'month' }); assert.equal(by.rows, undefined); assert.deepEqual(by.totals[0].groups.map((g) => [g.name, g.count]).sort(), [['2026-11', 1], ['2026-12', 3]]);
  assert.equal(ask(s, 'operations', { text: 'КОФ' }).rows[0].note, 'Кофе'); assert.equal(ask(s, 'operations', { account: 'банк', kind: 'income' }).totals[0].inBase, 50); assert.deepEqual(ask(s, 'operations', { to: '2020-01-01' }).totals, []);
  const many = Array.from({ length: 60 }, (_, i) => tx(`m${i}`, {})); const big = ask(make(acc('a', 'Банк'), ...many), 'operations', {}); assert.equal(big.totals[0].count, 60); assert.equal(big.shown, 50); assert.equal(big.rows.length, 50);
});
test('план: далёкая дата ограничена годом', () => {
  const s = make(acc('a', 'А'), { id: 'r', type: 'rule', kind: 'expense', name: 'Аренда', amount: 1, currency: 'USD', accountId: 'a', freq: 'week', interval: 1, start: '2027-01-01', category: 'Дом' });
  const p = ask(s, 'plan', { until: '9999-12-31' }); assert.equal(p.until, D.addDays(today, 366)); assert.equal(p.events.length, 50); assert.equal(ask(s, 'plan', { until: '2027-01-02' }).events.length, 1); assert.match(ask(s, 'plan', { until: '2027-99-99' }).error, /ГГГГ/);
});
test('ошибка в запросе возвращается агенту, а не ломает чат', () => {
  const s = make(acc('a', 'Банк USD'), acc('b', 'Банк ARS', 'ARS'));
  for (const [name, args, re] of [['operations', { account: 'Банк' }, /несколько/], ['operations', { account: 'Нет' }, /нет/], ['operations', { from: 'вчера' }, /ГГГГ/], ['operations', { category: 'Яхты' }, /Есть: Еда/], ['transfer_ways', { from: 'Банк USD', to: 'Банк ARS' }, /больше нуля/], ['wipe', {}, /нет/], ['constructor', {}, /нет/]]) assert.match(ask(s, name, args).error, re, name);
  assert.equal(ask(s, 'operations', { group: 'constructor' }).rows.length, 0);
});

const talk = async (replies, o = {}, history = []) => {
  const real = globalThis.fetch; const asked = [];
  globalThis.fetch = async (url, init) => { asked.push(JSON.parse(init.body)); return new Response(JSON.stringify(replies[Math.min(asked.length, replies.length) - 1])); };
  try { return { asked, got: await chatAi({ use: 'gemini', gemini: { key: 'КЛЮЧ' } }, { rules: 'правила', tools: TOOLS, run: () => ({ total: 5 }), ...o }, history, 'Сколько?') }; } finally { globalThis.fetch = real; }
};
const call = { status: 'requires_action', steps: [{ type: 'thought', signature: 'подпись' }, { type: 'function_call', id: 'c1', name: 'accounts', arguments: {} }] };
const said = (text) => ({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] });
test('разговор: запрос к приложению, ответ, продолжение', async () => {
  const { asked, got } = await talk([call, said('**Пять**')]);
  assert.equal(got.text, 'Пять'); assert.equal(asked.length, 2); assert.ok(asked.every((b) => b.store === false && b.system_instruction === 'правила')); assert.ok(!JSON.stringify(asked).includes('КЛЮЧ'));
  assert.deepEqual(asked[1].input.map((x) => x.type), ['user_input', 'thought', 'function_call', 'function_result']); assert.deepEqual(asked[1].input[1], call.steps[0]);
  assert.deepEqual(asked[1].input[3], { type: 'function_result', call_id: 'c1', name: 'accounts', result: [{ type: 'text', text: '{"total":5}' }] });
  const next = await talk([said('Да')], {}, got.history); assert.equal(next.asked[0].input.length, 6);
  let { history } = got; for (let i = 0; i < 8; i++) history = (await talk([call, said('Да')], {}, history)).got.history;
  assert.equal(history.filter((x) => x.type === 'user_input').length, 5); assert.equal(history[0].type, 'user_input'); assert.equal(history.filter((x) => x.type === 'function_call').length, history.filter((x) => x.type === 'function_result').length);
});
test('разговор: после шести запросов данные больше не уходят, но ответ будет', async () => {
  let runs = 0; const { asked, got } = await talk([...Array(7).fill(call), said('Записи нет')], { run: () => { runs += 1; return {}; } });
  assert.equal(got.text, 'Записи нет'); assert.equal(runs, 6); assert.match(asked.at(-1).input.at(-1).result[0].text, /больше нет/);
});
test('разговор: чат закрыли, пустой ответ, бесконечные запросы', async () => {
  let runs = 0; const shut = await talk([call], { signal: AbortSignal.abort(), run: () => { runs += 1; } }); assert.equal(shut.got, null); assert.equal(shut.asked.length, 1); assert.equal(runs, 0);
  await assert.rejects(talk([said(' ')]), /ничего не ответил/); await assert.rejects(talk([call]), /слишком сложным/); await assert.rejects(talk([{ status: 'incomplete' }]), /оборвался/);
});
