import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { planItems, receiptFill, split, transferFill } from '../js/fill.js';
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
  assert.deepEqual(keys(planItems({ name: ' ', amount: -1, currency: 'USD', freq: 'daily', start: '31.12', end: '2020-01-01', site: 'javascript:x' }, o).items), []); assert.deepEqual(planItems(undefined, o).items, []); assert.match(planItems({ end: '2020-01-01' }, o).note, /закончился/);
  assert.deepEqual(keys(planItems({ ...plan, freq: null }, o).items), ['name', 'price', 'url']); // без повтора прошедшая дата ни о чём не говорит
});
test('дата из документа: короткий месяц не сбивает число, законченный срок не оживает', () => {
  const start = (p, day) => { const r = planItems({ ...plan, ...p }, { ...o, today: day }); return [r.items.find((i) => i.key === 'start')?.values.start, r.note]; };
  const [date, note] = start({}, '2027-02-05'); assert.equal(date, '2027-03-31'); assert.match(note, /28 февр 2027.*31-го/);
  assert.equal(start({ interval: 12, start: '2024-02-29' }, '2026-12-26')[0], '2027-02-28'); // такого числа за год нет совсем
  assert.equal(start({ freq: 'week', start: '2026-12-01' }, '2026-12-26')[0], '2026-12-29');
  assert.deepEqual(start({ end: '2026-12-28' }, '2026-12-26'), [undefined, '']); assert.match(start({ end: '2026-12-01' }, '2026-12-26')[1], /закончился/); assert.equal(start({ end: '2026-12-01' }, '2026-12-26')[0], undefined);
});
test('введённое владельцем не меняется, расхождение видно', () => {
  const { items } = planItems(plan, o); const none = { touched: new Set(), saved: false };
  assert.deepEqual(keys(split(items, blank, none).fill), ['name', 'price', 'start', 'url']); // повтор уже такой
  const typed = split(items, { ...blank, name: 'Моя', amount: '10' }, { touched: new Set(['start']), saved: false }); assert.deepEqual([keys(typed.fill), keys(typed.differ)], [['url'], ['price', 'start']]);
  assert.deepEqual(keys(split(items, { ...blank, amount: '11,99' }, none).differ), []); assert.deepEqual(keys(split(items, { ...blank, amount: '11,99', currency: 'EUR' }, none).differ), ['price']);
  assert.deepEqual(keys(split(items, blank, { touched: new Set(), saved: true }).differ), ['start']);
  const euro = split(items, { ...blank, currency: 'EUR' }, { touched: new Set(['currency']), saved: false }); assert.ok(!keys(euro.fill).includes('price')); assert.ok(keys(euro.differ).includes('price')); // выбранную валюту документ не меняет
  const end = planItems({ ...plan, end: '2027-06-30' }, o).items; const at = (t) => keys(split(end, blank, t).fill).includes('end');
  assert.deepEqual([at(none), at({ ...none, saved: true }), at({ touched: new Set(['end']), saved: false })], [true, false, false]);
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
  // прежнее условие без предупреждения: новое предупреждение не пропадает как точный повтор
  const { warn, ...calm } = next.items[D.papersOf(next, 'r').find((i) => i.type === 'term').id]; const old = D.put(next, calm, 9e12);
  const again = inspect(old, prepare(old, file), today)[1].rival; assert.deepEqual([again.exact, again.fields], [false, ['warn']]);
});
test('заметки из документа подписки: относятся к ней, после удаления остаются без ссылки', () => {
  const file = termChanges({ name: 'Условия', date: '2026-01-01', terms: [], notes: [{ name: 'Поддержка', text: 'Отвечает сутки', page: 1, quote: 'q' }] }, { place: { ruleId: 'r' }, today });
  assert.deepEqual(prepare(state, file).flatMap((r) => r.errors), []);
  const next = applyChanges(state, file, { today, uid }); const [note] = D.list(next, 'note'); assert.equal(note.ruleId, 'r');
  const other = termChanges({ name: 'Условия', date: '2026-01-01', terms: [], notes: [{ name: 'Поддержка', text: 'Отвечает час', page: 1, quote: 'q' }] }, { place: { ruleId: 'r2' }, today }); assert.equal(inspect(next, prepare(next, other), today)[1].rival, null);
  const left = D.get(D.remove(next, 'r'), note.id); assert.equal(left.text, 'Отвечает сутки'); assert.equal(left.ruleId, undefined);
});
test('условия из интернета: вместо страницы документа — адрес, цитата сверяется', () => {
  const url = 'https://music.example/terms'; const { page, ...web } = { ...term, url };
  const file = termChanges({ terms: [web, { ...web, quote: 'Cancel any time' }] }, { place: { ruleId: 'r' }, today, web: 'Музыка' });
  assert.deepEqual(prepare(state, file).flatMap((r) => r.errors), []); assert.equal(file.changes[0].set.name, 'Проверка в интернете: Музыка');
  assert.deepEqual(verifyPages([{ url, text: 'It **renews\nautomatically**.' }], file).wrong.map((w) => w.index), [2]); assert.equal(verifyPages([{ url, text: '' }], file).wrong.length, 2);
  assert.ok(problems({ id: 't', type: 'term', kind: 'other', text: 'x', ruleId: 'r', docId: 'd', quote: 'q' }, { by: 'agent' }).some((p) => p.field === 'page'));
  assert.throws(() => termChanges({}, { place: { ruleId: 'r' }, today }), /не нашлось/); assert.equal(termChanges({}, { place: { ruleId: 'r' }, today, bare: true }).changes.length, 1);
});

const rates = { USD: 1, ARS: 1500, EUR: 0.9 };
const receipt = { name: 'Магазин', amount: 12.5, currency: 'USD', date: '2026-12-20', quote: 'Total 12.50' };
const open = { note: '', amount: '', date: today }; const calm = { rates, touched: new Set(), saved: false };
test('чек: пустая форма заполняется, введённое остаётся', () => {
  const r = receiptFill(receipt, open, { ...calm, currency: 'USD' });
  assert.deepEqual(Object.assign({}, ...r.fill.map((i) => i.values)), { note: 'Магазин', amount: '12,5', date: '2026-12-20' }); assert.deepEqual([r.differ, r.note], [[], '']);
  const mine = receiptFill(receipt, { note: 'Моё', amount: '10', date: '2026-12-19' }, { ...calm, currency: 'USD', touched: new Set(['date']) });
  assert.deepEqual([keys(mine.fill), keys(mine.differ)], [[], ['price', 'date']]);
  assert.deepEqual(keys(receiptFill(receipt, { ...open, amount: '5' }, { ...calm, currency: 'USD', saved: true }).fill), ['note']);
  assert.deepEqual(receiptFill(undefined, open, { ...calm, currency: 'USD' }), { fill: [], differ: [], note: '' });
});
test('чек в другой валюте: сумма сама не ставится, по курсу только предлагается', () => {
  const r = receiptFill(receipt, open, { ...calm, currency: 'ARS' });
  assert.ok(!keys(r.fill).includes('price')); assert.equal(r.differ[0].text, '12,5 USD'); assert.equal(D.parseNum(r.differ[0].values.amount), 18750); assert.match(r.differ[0].offer, /18\s750 ARS/);
  assert.match(receiptFill(receipt, open, { ...calm, currency: 'GEL' }).note, /12,5 USD, а счёт в GEL, и курса нет/);
  assert.match(receiptFill({ ...receipt, currency: null }, open, { ...calm, currency: 'USD' }).note, /валюта не названа/);
  for (const amount of [0, -5, null, '12']) assert.ok(!keys(receiptFill({ ...receipt, amount }, open, { ...calm, currency: 'USD' }).fill).includes('price'));
  assert.ok(!keys(receiptFill({ ...receipt, date: '20.12' }, open, { ...calm, currency: 'USD' }).fill).includes('date'));
});
test('документ чека живёт с операцией: удаляется с ней, запись базы знаний остаётся без ссылки', () => {
  const paid = { id: 't', type: 'tx', kind: 'expense', date: today, accountId: 'a', amount: 12.5, category: 'Дом', note: 'Магазин' };
  const base = [{ id: 'a', type: 'account', name: 'А', currency: 'USD', opening: 0 }, paid].reduce((s, i) => D.put(s, i, 1), D.emptyState());
  const got = { name: 'Чек', date: null, terms: [{ kind: 'deadline', value: 30, unit: 'days', text: 'Возврат', page: 1, quote: 'q' }], notes: [{ name: 'Гарантия', text: 'Год', page: 1, quote: 'w' }] };
  const file = termChanges(got, { place: { txId: 't' }, today, by: 'Claude' });
  const st = applyChanges(base, file, { today, uid }); assert.deepEqual(D.papersOf(st, 't').map((i) => i.type), ['doc', 'term']);
  const doc = termChanges({ ...got, plan: { date: '2026-12-20' } }, { place: { txId: 't' }, today, by: 'Claude' }); assert.deepEqual([doc.changes[0].set.kind, doc.changes[0].set.date], ['other', '2026-12-20']); assert.doesNotMatch(doc.title, /Даты/);
  const gone = D.removeTx(st, 't', 50); assert.deepEqual(['doc', 'term'].flatMap((t) => D.list(gone, t)), []);
  const [n] = D.list(gone, 'note'); assert.equal(n.name, 'Гарантия'); assert.equal(n.txId, undefined); assert.deepEqual(problems(n), []);
  assert.deepEqual(D.balances(st, today), D.balances(base, today));
});

const acc = (id, name, currency, serviceId) => ({ id, type: 'account', name, currency, opening: 0, ...(serviceId && { serviceId }) });
const swap = { sent: 250, sentCurrency: 'USDT', got: 400000, gotCurrency: 'ARS', rate: 1600, fee: null, feeCurrency: null, date: '2026-12-20', from: 'Example Exchange', to: 'Superpago', way: 'p2p', quote: 'q' };
const made = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const wallets = made({ id: 's', type: 'service', name: 'Example', kind: 'exchange' }, acc('usd', 'Банк USD', 'USD'), acc('cold', 'Кошелёк', 'USDT'), acc('ex', 'USDT', 'USDT', 's'), acc('cash', 'Наличные', 'ARS'), acc('pago', 'Super Pago', 'ARS'));
const form = { accountId: 'usd', toAccountId: 'cash', amount: '', toAmount: '', fee: '', date: today, route: 'SWIFT' };
const turn = (plan, v, more) => transferFill({ ...swap, ...plan }, { ...form, ...v }, { ...calm, state: wallets, ...more });
const put = (r) => Object.assign({}, ...r.fill.map((i) => i.values));

test('обмен со снимка: счета по валюте и названию, суммы, способ, дата', () => {
  const r = turn(); assert.deepEqual(put(r), { accountId: 'ex', toAccountId: 'pago', amount: '250', toAmount: '400 000', route: 'P2P', date: '2026-12-20' }); assert.deepEqual([r.differ, r.note], [[], '']);
  const other = turn({ to: 'Другой банк' }, { toAccountId: 'usd' }); assert.equal(put(other).toAccountId, 'cash'); assert.match(other.note, /«Другой банк», счёта с таким названием нет, выбран «Наличные»/);
  const none = turn({ gotCurrency: 'GEL' }); assert.match(none.note, /нет другого счёта в GEL.*Пришло 400\s000 GEL, а счёт в ARS/); assert.ok(!('toAmount' in put(none)));
  assert.match(turn({ from: null }).note, /Со счёта: подходят несколько счетов/); assert.match(turn({ gotCurrency: null }).note, /валюта не названа/);
});
test('обмен со снимка: без названия берётся счёт из последнего такого перевода', () => {
  const past = D.put(wallets, { id: 't', type: 'tx', kind: 'transfer', date: '2026-12-01', accountId: 'ex', toAccountId: 'pago', amount: 1, toAmount: 1600 }, 2);
  const r = turn({ from: null, to: null }, {}, { state: past }); assert.deepEqual([put(r).accountId, put(r).toAccountId, r.note], ['ex', 'pago', '']);
});
test('обмен со снимка: выбранное и введённое владельцем не меняется', () => {
  const r = turn({}, { accountId: 'cold', amount: '240' }, { touched: new Set(['accountId', 'date']) }); assert.deepEqual(Object.keys(put(r)).sort(), ['route', 'toAccountId', 'toAmount']); assert.deepEqual(keys(r.differ), ['from', 'price', 'date']);
  const wrong = turn({}, {}, { touched: new Set(['accountId']) }); assert.ok(!('amount' in put(wrong))); assert.match(wrong.note, /250 USDT, а счёт в USD/); assert.equal(wrong.differ[0].values.accountId, 'ex');
  const saved = turn({}, { accountId: 'ex', toAccountId: 'pago', amount: '250', toAmount: '400 000' }, { saved: true, own: true }); assert.deepEqual([saved.fill, keys(saved.differ)], [[], ['way', 'date']]);
});
test('обмен со снимка: комиссия и сверка с курсом из документа', () => {
  assert.equal(put(turn({ fee: 0.5, feeCurrency: 'USDT' })).fee, '0,5'); assert.match(turn({ fee: 0.5, feeCurrency: 'TRX' }).note, /Комиссия 0,5 TRX: впиши/); assert.ok(!('fee' in put(turn({ fee: 0, feeCurrency: 'USDT' }))));
  assert.match(turn({ got: 40000 }).note, /не сходятся с курсом 1\s600/); assert.equal(turn({ rate: 1 / 1600 }).note, '');
  assert.deepEqual(transferFill(undefined, form, { ...calm, state: wallets }), { fill: [], differ: [], note: '' });
  assert.match(receiptFill({ ...receipt, exchange: true }, open, { ...calm, currency: 'USD' }).note, /Похоже на обмен/); assert.ok(!keys(receiptFill({ ...receipt, exchange: true }, open, { ...calm, currency: 'USD' }).fill).includes('price'));
});
