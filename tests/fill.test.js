import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { planItems, split } from '../js/fill.js';
import { termChanges } from '../js/tasks.js';
import { verifyPages } from '../js/prepare.js';
import { applyChanges, prepare, undoChanges, logs } from '../js/changes.js';
import { inspect } from '../js/conflicts.js';
import { problems } from '../js/schema.js';

const today = '2026-12-26'; const o = { currencies: ['USD', 'EUR'], today };
const plan = { name: 'Музыка', amount: 11.99, currency: 'USD', freq: 'month', interval: 1, start: '2026-10-31', end: null, site: 'music.example', quote: 'q' };
const keys = (l) => l.map((i) => i.key);
const blank = { name: '', amount: '', currency: 'USD', freq: 'month', interval: '1', start: today, end: '', url: '' };
const state = [{ id: 'r', type: 'rule', kind: 'expense', name: 'Музыка', amount: 5, currency: 'USD', freq: 'month', start: today }, { id: 'r2', type: 'rule', kind: 'expense', name: 'Кино', amount: 5, currency: 'USD', freq: 'month', start: today }].reduce((s, i) => D.put(s, i, 1), D.emptyState());
let n = 0; const uid = () => `n${++n}`;
const term = { kind: 'other', value: null, unit: null, text: 'Продление', warn: 'Продлевается само', page: 1, quote: 'Renews automatically' };

test('поля формы из документа: прошедшая дата переносится, чужая валюта не ставится', () => {
  const { items } = planItems(plan, o); assert.deepEqual(keys(items), ['name', 'price', 'repeat', 'start', 'url']);
  assert.equal(items[1].text, '11,99 USD'); assert.equal(items[2].text, 'каждый месяц'); assert.deepEqual(items[3].values, { start: '2026-12-31' }); assert.equal(items[4].values.url, 'https://music.example');
  const year = planItems({ ...plan, interval: 12, start: '2024-12-25' }, o).items; assert.equal(year[2].text, 'раз в год'); assert.equal(year[3].values.start, '2027-12-25');
  const other = planItems({ ...plan, currency: 'GEL' }, o); assert.ok(!keys(other.items).includes('price')); assert.match(other.note, /11,99 GEL/);
  assert.deepEqual(keys(planItems({ name: ' ', amount: -1, currency: 'USD', freq: 'daily', start: '31.12', end: '2020-01-01', site: 'javascript:x' }, o).items), []); assert.deepEqual(planItems(undefined, o).items, []);
  assert.deepEqual(keys(planItems({ ...plan, freq: null }, o).items), ['name', 'price', 'url']); // без повтора прошедшая дата ни о чём не говорит
});
test('введённое владельцем не меняется, расхождение видно', () => {
  const { items } = planItems(plan, o); const none = { touched: new Set(), saved: false };
  assert.deepEqual(keys(split(items, blank, none).fill), ['name', 'price', 'start', 'url']); // повтор уже такой
  const typed = split(items, { ...blank, name: 'Моя', amount: '10' }, { touched: new Set(['start']), saved: false }); assert.deepEqual([keys(typed.fill), keys(typed.differ)], [['url'], ['price', 'start']]);
  assert.deepEqual(keys(split(items, { ...blank, amount: '11,99' }, none).differ), []); assert.deepEqual(keys(split(items, { ...blank, amount: '11,99', currency: 'EUR' }, none).differ), ['price']);
  assert.deepEqual(keys(split(items, blank, { touched: new Set(), saved: true }).differ), ['start']);
});
test('условия подписки: документ, важное, удаление вместе с ней', () => {
  const file = termChanges({ name: 'Условия', date: '2026-01-01', terms: [term], notes: [] }, { place: { ruleId: 'r' }, today });
  assert.deepEqual(prepare(state, file).flatMap((r) => r.errors), []);
  const next = applyChanges(state, file, { today, uid }); assert.equal(D.papersOf(next, 'r').length, 2); assert.deepEqual(D.warnings(D.papersOf(next, 'r'), today).map((t) => t.warn), ['Продлевается само']);
  assert.deepEqual(D.warnings([{ type: 'term', warn: 'x', to: '2020-01-01' }], today), []);
  // агент не удалит подписку, на которую ссылаются условия, а владелец удаляет всё вместе, с файлами
  assert.match(prepare(next, { changes: [{ id: 'r', remove: true }] })[0].errors[0], /ссылаются/);
  const doc = D.papersOf(next, 'r').find((i) => i.type === 'doc'); const gone = D.remove(D.addFiles(next, doc.id, [{ id: 'f', type: 'file', hash: 'h' }]), 'r');
  assert.equal(D.papersOf(gone, 'r').length, 0); assert.ok(gone.items.f.deleted); assert.ok(D.get(gone, 'r2'));
  assert.equal(undoChanges(next, logs(next)[0].id).done, 2);
  // то же условие другой подписки — не повтор
  const twin = (id) => { const f = termChanges({ name: 'Условия', date: '2026-01-01', terms: [term] }, { place: { ruleId: id }, today }); return inspect(next, prepare(next, f), today)[1].rival; }; assert.ok(twin('r').exact); assert.equal(twin('r2'), null);
});
test('условия из интернета: вместо страницы документа — адрес, цитата сверяется', () => {
  const url = 'https://music.example/terms'; const { page, ...web } = { ...term, url };
  const file = termChanges({ terms: [web, { ...web, quote: 'Cancel any time' }] }, { place: { ruleId: 'r' }, today, web: 'Музыка' });
  assert.deepEqual(prepare(state, file).flatMap((r) => r.errors), []); assert.equal(file.changes[0].set.name, 'Проверка в интернете: Музыка');
  assert.deepEqual(verifyPages([{ url, text: 'It **renews\nautomatically**.' }], file).wrong.map((w) => w.index), [2]); assert.equal(verifyPages([{ url, text: '' }], file).wrong.length, 2);
  assert.ok(problems({ id: 't', type: 'term', kind: 'other', text: 'x', ruleId: 'r', docId: 'd', quote: 'q' }, { by: 'agent' }).some((p) => p.field === 'page'));
  assert.throws(() => termChanges({}, { place: { ruleId: 'r' }, today }), /не нашлось/); assert.equal(termChanges({}, { place: { ruleId: 'r' }, today, bare: true }).changes.length, 1);
});
