import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../js/conflicts.js';
import { FORMAT, prepare, applyChanges, logs, undoChanges } from '../js/changes.js';
import * as D from '../js/domain.js';

const T = '2026-12-26';
let n = 0;
const uid = () => `n${++n}`;
const base = [
  { id: 's', type: 'service', name: 'Биржа Альфа', kind: 'exchange', country: 'ZZ', residencies: ['YY'] }, { id: 's2', type: 'service', name: 'Банк Бета', kind: 'bank', country: 'ZZ' },
  { id: 'a', type: 'account', name: 'Счёт USD', currency: 'USD', opening: 0, serviceId: 's' }, { id: 'd', type: 'doc', kind: 'terms', name: 'Условия', serviceId: 's', date: '2026-01-01', original: 'сейф' },
  { id: 'w', type: 'term', kind: 'withdrawal', serviceId: 's', value: 1, unit: 'pct', min: 3, currency: 'USD', text: 'Вывод на карту', docId: 'd', page: 4, quote: 'Withdrawal 1%, min 3 USD', confirmed: true },
  { id: 'r', type: 'route', name: 'SWIFT', fromServiceId: 's', fromCurrency: 'USD', toCurrency: 'USD', feePct: 0, feeFixed: 20, feeCurrency: 'USD', source: 'сайт', checkedOn: '2026-05-01' },
  { id: 'l', type: 'law', kind: 'declaration', name: 'Годовая декларация', country: 'ZZ', scope: 'income', due: [{ year: 2025, date: '2026-04-30' }], source: 'сайт', checkedOn: '2026-05-01' },
].reduce((s, i) => D.put(s, i, 1), D.emptyState());
const term = (o) => ({ type: 'term', set: { kind: 'withdrawal', serviceId: 's', value: 1, unit: 'pct', min: 3, currency: 'USD', text: 'Вывод на карту', docId: 'd', page: 9, quote: 'Card withdrawal: 1% (min. USD 3)', ...o } });
const file = (...changes) => K.named({ format: FORMAT, v: 1, title: 'Условия', changes });
const look = (state, f) => { const rows = prepare(state, f); assert.deepEqual(rows.flatMap((r) => r.errors), []); return [rows, K.inspect(state, rows, T)]; };
const rivals = (...changes) => look(base, file(...changes))[1].map((c) => c.rival);
const apply = (f, picks, state = base) => { const [rows, checks] = look(state, f); const next = K.decide(f, rows, checks, picks); return next.changes.length ? applyChanges(state, next, { today: T, uid, now: 10 }) : state; };
const live = (s, type) => D.list(s, type);

test('числа в цитате узнаются в разной записи', () => {
  for (const [q, v] of [['Fee 1,5 %', 1.5], ['до 1.500,00 USD', 1500], ['up to USD 1,500', 1500], ['1 500 000 руб', 1500000], ['0.00012 BTC', 0.00012], ['Вывод бесплатный', 0], ['no fee', 0]]) assert.ok(K.hasNumber(q, v), q);
  for (const [q, v] of [['Fee 1.5%', 15], ['Fee 25 USD', 2.5], ['комиссия банка', 0]]) assert.ok(!K.hasNumber(q, v), q);
});
test('тот же факт: повтор, похожее и расхождение различаются', () => {
  const [same] = rivals(term()); assert.equal(same.item.id, 'w'); assert.equal(same.exact, true);
  const [near] = rivals(term({ text: 'Вывод на карту, для всех клиентов' })); assert.equal(near.exact, false); assert.deepEqual(near.fields, []);
  const [other] = rivals(term({ value: 1.5, min: 5 })); assert.deepEqual(other.fields, ['value', 'min']);
  assert.equal(rivals(term({ serviceId: undefined, accountId: 'a', value: 2 }))[0].item.id, 'w'); // счёт этого же сервиса
});
test('разное не считается противоречием', () => {
  for (const o of [{ serviceId: 's2' }, { kind: 'transfer' }, { currency: 'EUR' }, { unit: 'sum', min: undefined }, { text: 'Снятие в банкомате' }, { from: '2027-01-01', to: '2027-02-01', serviceId: 's2' }]) assert.equal(rivals(term(o))[0], null, JSON.stringify(o));
  const old = D.put(base, { ...D.get(base, 'w'), to: '2026-06-30' }, 2);
  assert.equal(look(old, file(term({ value: 2, from: '2026-07-01' })))[1][0].rival, null); // сроки не пересекаются
  const tier = (min, max, text) => term({ kind: 'transfer', text });
  assert.deepEqual(rivals(tier(0, 0, 'До 1000 USD'), tier(0, 0, 'Свыше 5000 USD')), [null, null]); // ступени тарифа
});
test('документ спорит сам с собой', () => {
  const x = { kind: 'transfer', text: 'Исходящий перевод SWIFT' };
  const [a, b] = rivals(term(x), term({ ...x, value: 2, page: 31 })); assert.equal(a, null); assert.equal(b.row, 0); assert.deepEqual(b.fields, ['value']);
  const f = file(term(x), term({ ...x, value: 2, page: 31 }));
  const values = (picks) => live(apply(f, picks), 'term').filter((t) => t.kind === 'transfer').map((t) => t.value);
  assert.deepEqual([values([true, 'old']), values([true, 'new']), values([true, 'both']), values([true, false])], [[1], [2], [1, 2], [1]]);
});
test('тарифы, правила и сервисы', () => {
  const route = (o) => ({ type: 'route', set: { name: 'Перевод SWIFT', fromServiceId: 's', fromCurrency: 'USD', toCurrency: 'USD', feePct: 0, feeFixed: 20, feeCurrency: 'USD', source: 'договор', checkedOn: T, ...o } });
  assert.deepEqual(rivals(route())[0].fields, []); assert.deepEqual(rivals(route({ feeFixed: 25 }))[0].fields, ['feeFixed']); assert.equal(rivals(route({ toCurrency: 'EUR' }))[0], null); assert.equal(rivals(route({ name: 'P2P' }))[0], null);
  const law = (due) => ({ type: 'law', set: { kind: 'declaration', name: 'Декларация годовая', country: 'ZZ', scope: 'income', due, source: 'закон', checkedOn: T } });
  assert.deepEqual(rivals(law([{ year: 2025, date: '2026-05-31' }]))[0].fields, ['due']);
  const [add] = rivals(law([{ year: 2026, date: '2027-04-30' }])); assert.deepEqual([add.fields, add.exact], [[], false]);
  const often = (o) => ({ type: 'law', set: { kind: 'declaration', name: 'Квартальный отчёт', country: 'ZZ', scope: 'all', every: 'quarter', start: '2027-01-20', source: 'закон', checkedOn: T, ...o } });
  const q = apply(file(often()), [true]); assert.equal(look(q, file(often({ lag: 1 })))[1][0].rival.exact, true); assert.deepEqual(look(q, file(often({ start: '2027-01-25' })))[1][0].rival.fields, ['start']);
  // новый год дополняет прежние сроки, а не стирает их
  assert.deepEqual(D.get(apply(file(law([{ year: 2026, date: '2027-04-30' }])), ['new']), 'l').due.map((d) => d.year), [2025, 2026]);
  assert.deepEqual(rivals({ type: 'service', set: { name: '«Биржа альфа»', kind: 'broker', country: 'ZZ' } })[0].fields, ['kind']);
});
test('уже внесённый сервис: записи переходят на прежний, повтор внутри него виден', () => {
  const f = file({ type: 'service', id: 'new', set: { name: 'Биржа Альфа', kind: 'exchange', country: 'ZZ' } }, { type: 'doc', id: 'doc', set: { kind: 'terms', name: 'Ред. 2', date: '2026-12-01', serviceId: 'new' } }, term({ serviceId: 'new', docId: 'doc', value: 2 }), term({ serviceId: 'new', docId: 'doc', kind: 'deadline', value: 3, unit: 'days', min: undefined, currency: undefined, text: 'Зачисление', quote: '3 days' }));
  const [, checks] = look(base, f); assert.equal(checks[0].rival.exact, true); assert.equal(checks[2].rival.item.id, 'w');
  const s = apply(f, ['old', true, 'new', true]);
  assert.equal(live(s, 'service').length, 2); assert.equal(live(s, 'term').length, 2); assert.ok(live(s, 'term').every((t) => t.serviceId === 's')); assert.ok(live(s, 'doc').every((d) => d.serviceId === 's'));
  assert.equal(D.get(s, 'w').value, 2); assert.equal(D.get(s, D.get(s, 'w').docId).name, 'Ред. 2'); assert.equal(D.get(s, 'w').confirmed, undefined); // заменённое проверяется заново
});
test('замена не стирает скрытое от агента и отменяется целиком', () => {
  const s = apply(file({ type: 'service', set: { name: 'Биржа Альфа', kind: 'broker', country: 'ZZ' } }, term({ min: undefined, currency: undefined, value: 4 })), ['new', 'new']);
  assert.deepEqual([D.get(s, 's').kind, D.get(s, 's').residencies], ['broker', ['YY']]); const w = D.get(s, 'w'); assert.deepEqual([w.value, w.min, w.docId], [4, undefined, 'd']);
  const u = undoChanges(s, logs(s)[0].id, 20).state; assert.equal(D.get(u, 'w').min, 3); assert.equal(D.get(u, 'w').confirmed, true); assert.equal(D.get(u, 's').kind, 'exchange');
});
test('новая редакция с датой: прежнее условие закрывается накануне', () => {
  const f = file(term({ value: 2, from: '2027-02-01' })); const [rows, checks] = look(base, f);
  assert.deepEqual(K.choices(rows[0].after, checks[0].rival), ['old', 'new', 'both', 'close']);
  const s = apply(f, ['close']); assert.equal(D.get(s, 'w').to, '2027-01-31'); assert.equal(live(s, 'term').length, 2);
  assert.ok(!K.choices(...(() => { const [r, c] = look(base, file(term({ value: 2 }))); return [r[0].after, c[0].rival]; })()).includes('close'));
});
test('одну прежнюю запись нельзя заменить дважды; оставить прежнюю — ничего не менять', () => {
  assert.throws(() => apply(file(term({ value: 2, text: 'Вывод на карту Visa' }), term({ value: 3, text: 'Вывод на карту Mir' })), ['new', 'new']), /только одной новой/);
  assert.equal(apply(file(term({ value: 2 })), ['old']), base);
});
test('сомнения: число не из цитаты, прошедший срок, даты из будущего', () => {
  const doubts = (c) => look(base, file(c))[1][0].doubts.join('; ');
  assert.equal(doubts(term()), ''); assert.match(doubts(term({ value: 1.7 })), /Значение: числа 1,7 нет в цитате/); assert.match(doubts(term({ text: 'Вывод от 700 USD' })), /есть числа, которых нет в цитате/);
  assert.match(doubts(term({ to: '2026-01-31' })), /уже прошёл/); assert.match(doubts(term({ to: '2025-12-01' })), /раньше даты документа/); assert.match(doubts({ type: 'doc', set: { kind: 'terms', name: 'X', serviceId: 's', date: '2027-01-01' } }), /ещё не наступила/);
});
test('в сравнение по смыслу не уходит личное и постороннее, чужие номера отбрасываются', () => {
  const s = [{ id: 'st', type: 'status', kind: 'citizenship', country: 'QQ' }, { id: 'w2', type: 'term', kind: 'other', serviceId: 's2', text: 'ПОСТОРОННЕЕ' }].reduce((x, i) => D.put(x, i, 1), base);
  const f = file(term({ text: 'Перевод на банковскую карту', kind: 'transfer' })); const [rows, checks] = look(s, f); assert.equal(checks[0].rival, null);
  const { fresh, old, ids } = K.forCompare(s, rows, T); const text = JSON.stringify({ fresh, old });
  assert.doesNotMatch(text, /YY|QQ|сейф|ПОСТОРОННЕЕ|confirmed/); assert.ok(ids.includes('w') && !ids.includes('w2')); assert.match(text, /Биржа Альфа/);
  const country = { id: 'c1', type: 'law', kind: 'declaration', name: 'ЗАКРЫТО', country: 'ZZ', scope: 'all', due: [{ year: 2026, date: '2027-05-01' }] };
  const more = [country, { ...country, id: 'c2', name: 'ОТКРЫТО', share: true }, { id: 'c3', type: 'note', name: 'ЗАКРЫТО', text: 'x', country: 'ZZ' }, { id: 'c4', type: 'note', name: 'БЕЗ МЕСТА', text: 'x', share: true }, { id: 'c5', type: 'law', kind: 'limit', name: 'ЛИМИТ', country: 'ZZ', amount: 5, currency: 'USD', period: 'day' }].reduce((x, i) => D.put(x, i, 1), s);
  const law = file({ type: 'law', set: { kind: 'exchange', name: 'Обмен', country: 'ZZ', toCountry: 'YY', system: 'crs', state: 'active', source: 'x', checkedOn: T } });
  const sent = JSON.stringify(K.forCompare(more, prepare(more, law), T).old); assert.match(sent, /ОТКРЫТО/); assert.match(sent, /ЛИМИТ/); assert.doesNotMatch(sent, /ЗАКРЫТО|БЕЗ МЕСТА|share/);
  const out = K.withPairs(s, rows, checks, [{ new: 0, with: 'old', n: ids.indexOf('w'), text: 'Противоречие: x' }], ids); assert.equal(out[0].rival.item.id, 'w'); assert.equal(out[0].rival.why, 'Противоречие: x');
  assert.deepEqual(K.choices(rows[0].after, K.withPairs(s, rows, checks, [{ new: 0, with: 'old', n: ids.indexOf('r'), text: '' }], ids)[0].rival), ['old', 'both']); // разного вида
});
