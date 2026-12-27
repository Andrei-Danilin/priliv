import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path';
import * as D from '../js/domain.js';
import { snapshot, stateOf } from '../js/snapshot.js';
import { MODULES } from '../modules/index.js';

const today = '2026-12-26';
const state = [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 10, proof: 'СЕКРЕТ' }, { id: 's', type: 'status', kind: 'citizenship', country: 'ZZ' },
  { id: 'rates', type: 'rates', values: { EUR: { v: 0.9 } } }, { id: 'x', type: 'tx', kind: 'expense', date: today, accountId: 'a', amount: 4, category: 'Еда', note: '=1+1' }].reduce((s, i) => D.put(s, i, 5), D.emptyState());

test('снимок: только заявленные виды записей, личное по разрешению, менять нельзя', () => {
  const data = snapshot(state, { today, reads: ['account'] });
  assert.deepEqual(data.items.map((i) => i.type).sort(), ['account', 'rates']);
  assert.doesNotMatch(JSON.stringify(data), /СЕКРЕТ|"ZZ"/);
  assert.match(JSON.stringify(snapshot(state, { today, reads: ['account'], priv: true })), /СЕКРЕТ/);
  assert.throws(() => { data.items[0].name = 'x'; }, TypeError); assert.throws(() => { data.items.push({}); }, TypeError);
  assert.equal(D.get(state, 'a').name, 'Счёт');
  assert.equal(D.ratesOf(stateOf(data)).EUR, 0.9); assert.equal(data.balances.a, 6);
});
test('у каждого модуля есть описание договора, id не повторяются', () => {
  for (const m of MODULES) {
    assert.match(m.id, /^[a-z][a-z0-9-]*$/); assert.ok(m.title && m.about && Array.isArray(m.reads) && typeof m.private === 'boolean');
    assert.ok(Array.isArray(m.options(snapshot(state, { today, reads: m.reads, priv: m.private }))));
  }
  assert.equal(new Set(MODULES.map((m) => m.id)).size, MODULES.length);
});
test('операции в CSV: модуль даёт ту же таблицу, что и расчёт по полному состоянию', async () => {
  const m = MODULES.find((x) => x.id === 'ops-csv');
  const { files: [f] } = await m.run(snapshot(state, { today, reads: m.reads, priv: m.private }));
  assert.equal(f.name, `priliv-${today}.csv`); assert.equal(f.content, `\ufeff${D.toCsv(state)}`); assert.match(f.content, /'=1\+1/);
});

// Граница модуля: только разрешённые импорты, без сети, хранилищ и DOM
const root = path.resolve(import.meta.dirname, '..');
const files = fs.readdirSync(path.join(root, 'modules'), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => f.split(path.sep).join('/'));
test('модули импортируют только разрешённое и не трогают сеть, хранилища и страницу', () => {
  assert.ok(files.includes('index.js'));
  for (const f of files) {
    const code = fs.readFileSync(path.join(root, 'modules', f), 'utf8');
    for (const [, from] of code.matchAll(/(?<!['"])(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)) assert.match(from, /^\.\/[\w./-]+\.js$|^\.\.\/\.\.\/js\/(domain|format|snapshot)\.js$/, `${f}: ${from}`);
    assert.doesNotMatch(code, /\b(fetch|XMLHttpRequest|WebSocket|indexedDB|localStorage|sessionStorage|document|window|globalThis|navigator|eval|Function)\b|\bimport\s*\(/, f);
  }
});

const calendar = MODULES.find((m) => m.id === 'calendar');
const ics = async (items, options) => calendar.run(snapshot(items.reduce((s, i) => D.put(s, i, 5), state), { today, reads: calendar.reads, priv: calendar.private }), options);
test('календарь: события на год, предупреждения, экранирование, суммы только по выбору', async () => {
  const items = [{ id: 'r', type: 'rule', kind: 'expense', name: 'Аренда', amount: 500, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2026-12-10' },
    { id: 'n', type: 'reminder', name: 'Документ;\rпродлить, очень длинное название для проверки переноса строк', start: '2027-01-15', freq: 'once', before: 7 },
    { id: 'l', type: 'law', kind: 'declaration', name: 'Отчёт', country: 'AR', scope: 'all', every: 'quarter', start: '2027-01-20', pay: true }];
  const { files: [f] } = await ics(items);
  assert.equal(f.type, 'text/calendar'); assert.match(f.name, /\.ics$/);
  assert.ok(f.content.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)); assert.doesNotMatch(f.content, /[^\r]\n/);
  const text = f.content.replaceAll('\r\n ', ''); const events = text.split('BEGIN:VEVENT').slice(1);
  assert.equal(events.filter((e) => e.includes('SUMMARY:Аренда')).length, 12); // прошедшее не выгружается
  assert.equal(events.filter((e) => /SUMMARY:Подать: Отчёт за [1-4] квартал 202[67]\r/.test(e)).length, 4); assert.equal(events.filter((e) => e.includes('SUMMARY:Налог: Отчёт')).length, 4);
  const doc = events.find((e) => e.includes('Документ'));
  assert.match(doc, /Документ\\;\\nпродлить\\, очень/); assert.match(doc, /DTSTART;VALUE=DATE:20270115\r\nDTEND;VALUE=DATE:20270116/); assert.match(doc, /TRIGGER:PT10H/); assert.match(doc, /TRIGGER:-P6DT14H/);
  assert.equal(new Set(text.match(/^UID:.*$/gm)).size, events.length); assert.doesNotMatch(text, /500/);
  assert.match((await ics(items, { sums: 'yes' })).files[0].content, /Аренда\\, 500 USD/);
  assert.doesNotMatch((await ics(items, { what: 'own' })).files[0].content, /Аренда/);
  await assert.rejects(ics([]), /сроков нет/);
});
