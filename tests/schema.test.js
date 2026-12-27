import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TYPES, problems, carry, webUrl, fresh, filled } from '../js/schema.js';
import * as D from '../js/domain.js';
import { demoState } from '../js/demo.js';
import { fieldsDoc } from '../tools/build-fields.mjs';

const bad = (item, opts) => problems(item, opts).map((p) => p.field);
const route = { type: 'route', name: 'SWIFT', fromCurrency: 'USD', toCurrency: 'ARS', feePct: 0 };
const limit = { type: 'law', kind: 'limit', name: 'Лимит', amount: 100, currency: 'USD', period: 'month' };

test('доход входит в несколько деклараций, у комиссии перевода есть свой счёт', () => {
  const income = { type: 'tx', kind: 'income', date: '2026-12-01', accountId: 'a', amount: 1 };
  assert.deepEqual(bad({ ...income, declarationIds: ['d1', 'd2'] }), []); assert.deepEqual(bad({ ...income, declarationIds: 'd1' }), ['declarationIds']);
  const move = { ...income, kind: 'transfer', toAccountId: 'b', toAmount: 1, fee: 0.01, feeCurrency: 'SOL', feeAccountId: 's' };
  assert.deepEqual(bad(move), []); assert.deepEqual(bad({ ...income, feeAccountId: 's' }), ['feeAccountId']);
});
test('записи примера соответствуют описанию полей', () => {
  for (const i of Object.values(demoState('2026-12-26').items)) assert.deepEqual(problems(i), [], i.id);
});
test('старые счёт и операция без новых полей верны', () => {
  assert.deepEqual(bad({ type: 'account', name: 'Счёт', currency: 'USD', opening: -5, locked: false }), []);
  assert.deepEqual(bad({ type: 'tx', kind: 'income', date: '2026-12-01', accountId: 'a', amount: 1 }), []);
});
test('обязательные поля зависят от вида записи', () => {
  assert.deepEqual(bad({ type: 'status', kind: 'citizenship', country: 'AR' }), []);
  assert.deepEqual(bad({ type: 'status', kind: 'residency', country: 'AR' }), ['from']);
  assert.deepEqual(bad({ type: 'service', name: 'Кошелёк', kind: 'wallet' }), []);
  assert.deepEqual(bad({ type: 'service', name: 'Банк', kind: 'bank' }), ['country']);
  assert.deepEqual(bad(route), []);
  assert.deepEqual(bad({ ...route, feeFixed: 10 }), ['feeCurrency']);
  assert.deepEqual(bad({ type: 'law', kind: 'exchange', name: 'CRS', country: 'AR' }), ['toCountry', 'system', 'state']);
  assert.deepEqual(bad({ type: 'law', kind: 'declaration', name: 'Годовая', country: 'AR', scope: 'all', due: [{ year: 2026, date: '2027-06-30' }] }), []);
  assert.deepEqual(bad(limit), ['kind']); assert.deepEqual(bad({ ...limit, country: 'AR' }), []);
});
test('неверные значения находятся', () => {
  assert.deepEqual(bad({ type: 'quote', from: 'USD', to: 'ARS', rate: 0, place: 'Обменник', date: '2026-02-31' }), ['rate', 'date']);
  assert.deepEqual(bad({ ...route, fromCurrency: 'usd', feePct: '1' }), ['fromCurrency', 'feePct']);
  assert.deepEqual(bad({ ...route, min: 500, max: 100 }), ['max']);
  assert.deepEqual(bad({ type: 'service', name: 'X', kind: 'constructor', country: 'AR' }), ['kind']);
  assert.deepEqual(bad({ type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'a', amount: 1, category: 'Еда', toAmount: 5 }), ['toAmount']);
  for (const i of [null, {}, { type: 'toString' }]) assert.deepEqual(bad(i), ['type']);
});
test('агент обязан указать источник и дату проверки, человек — нет', () => {
  assert.deepEqual(bad(route, { by: 'agent' }), ['source', 'checkedOn']);
  assert.deepEqual(bad({ ...route, source: 'сайт', checkedOn: '2026-12-26' }, { by: 'agent' }), []);
});
test('удалённая запись и незнакомое поле — не ошибка', () => {
  assert.deepEqual(bad({ type: 'route', deleted: true }), []);
  assert.deepEqual(bad({ ...route, future: 1 }), []);
});
test('ссылки ведут на известные виды записей', () => {
  for (const d of Object.values(TYPES)) for (const f of Object.values(d.fields)) if (f.t === 'ref' || f.of === 'ref') assert.ok(TYPES[f.to], f.label);
});
test('правка сохраняет поля вне формы, но не поля другого вида операции', () => {
  const tx = { id: 't', type: 'tx', kind: 'transfer', amount: 5, fee: 2, routeId: 'r', future: 'x' };
  assert.deepEqual(carry(tx, ['id', 'type', 'kind', 'amount']), { fee: 2, routeId: 'r', future: 'x' });
  assert.deepEqual(carry(tx, ['id', 'type', 'kind', 'amount'], 'expense'), { future: 'x' });
  assert.deepEqual(carry(undefined, []), {});
});
test('списки: свои вместо начальных, используемая валюта не пропадает', () => {
  const s = D.put(D.emptyState(), { id: 'a', type: 'account', name: 'Счёт', currency: 'RUB' }, 1);
  assert.deepEqual(D.currencies(s), D.DEFAULT_CURRENCIES); assert.deepEqual(D.routes(s), D.DEFAULT_ROUTES);
  const own = D.put(s, { id: 'settings', type: 'settings', base: 'EUR', currencies: ['USD', 'USDT', 'BRL'], routes: ['Мой'] }, 1);
  assert.deepEqual(D.currencies(own), ['USD', 'USDT', 'BRL', 'EUR', 'RUB']); assert.deepEqual(D.routes(own), ['Мой']);
  assert.deepEqual(D.ratedCurrencies(own), ['BRL', 'EUR', 'RUB']);
});
test('docs/fields.md собран из текущего описания', () => {
  assert.equal(fs.readFileSync(path.resolve(import.meta.dirname, '../docs/fields.md'), 'utf8'), fieldsDoc(), 'выполни npm run fields');
});
test('условие и документ: к чему относятся, единицы, источник', () => {
  const term = { type: 'term', kind: 'transfer', accountId: 'a', value: 1, unit: 'pct' };
  assert.deepEqual(bad(term), []);
  assert.deepEqual(bad({ ...term, accountId: undefined }), ['kind']); assert.deepEqual(bad({ ...term, accountId: undefined, serviceId: 's' }), []);
  assert.deepEqual(bad({ ...term, min: 10 }), ['currency']); assert.deepEqual(bad({ ...term, unit: 'sum' }), ['currency']);
  assert.deepEqual(bad({ ...term, value: undefined, unit: undefined }), ['value', 'text']);
  assert.deepEqual(bad({ type: 'term', kind: 'restriction', accountId: 'a', text: 'Нет переводов за границу' }), []);
  assert.deepEqual(bad(term, { by: 'agent' }), ['docId', 'page', 'quote']);
  assert.deepEqual(bad({ type: 'doc', kind: 'terms', name: 'Тарифы', accountId: 'a' }), ['date']);
  assert.deepEqual(bad({ type: 'doc', kind: 'statement', name: 'Декабрь', accountId: 'a', from: '2026-12-01', to: '2026-11-01' }), ['to']);
});
test('вместе со счётом удаляются его документы и условия, чужие остаются', () => {
  const s = [{ id: 'a', type: 'account' }, { id: 'd', type: 'doc', accountId: 'a' }, { id: 't', type: 'term', accountId: 'a' }, { id: 'o', type: 'term', accountId: 'b' }, { id: 'x', type: 'tx', accountId: 'a' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  const next = D.removeAccount(s, 'a', 2);
  assert.deepEqual(Object.values(next.items).filter((i) => !i.deleted).map((i) => i.id), ['o', 'x']);
});

test('адрес сервиса: только http и https, без пароля внутри', () => {
  assert.equal(webUrl(' example.com/a?b=1 '), 'https://example.com/a?b=1');
  assert.equal(webUrl('http://example.com'), 'http://example.com');
  assert.equal(webUrl('пример.рф'), 'https://пример.рф');
  for (const bad of ['', null, undefined, 'просто текст', 'example', 'javascript:alert(1)', 'javascript://example.com/%0aalert(1)', 'JavaScript://example.com', 'data:text/html,x', 'file:///etc/x.y', 'ftp://example.com', 'mailto:a@example.com', 'https://user:pass@example.com', 'java\nscript:alert(1)']) assert.equal(webUrl(bad), '', String(bad));
  const rule = { id: 'p', type: 'rule', kind: 'expense', name: 'Облако', amount: 10, currency: 'USD', accountId: 'a', freq: 'month', interval: 1, start: '2027-01-10', category: 'Подписки' };
  assert.deepEqual(problems(rule), []); // старая запись без новых полей
  assert.deepEqual(problems({ ...rule, url: 'https://example.com', note: 'Семейный' }), []);
  assert.deepEqual(problems({ ...rule, url: 'javascript:alert(1)' }).map((p) => p.field), ['url']);
  assert.deepEqual(problems({ ...rule, kind: 'income', category: undefined, url: 'https://example.com' }).map((p) => p.field), ['url']);
});

test('декларация по расписанию и напоминание: старые записи верны, новые проверяются', () => {
  const old = { type: 'law', kind: 'declaration', name: 'Годовая', country: 'AR', scope: 'all', due: [{ year: 2026, date: '2027-06-30' }] };
  assert.deepEqual(bad(old), []); assert.deepEqual(bad({ type: 'filing', lawId: 'l', year: 2026, date: '2027-06-01' }), []);
  assert.deepEqual(bad({ ...old, due: [] }), ['due']); assert.deepEqual(bad({ ...old, due: [], every: 'month' }), ['start']);
  assert.deepEqual(bad({ ...old, due: [], every: 'quarter', start: '2027-01-20', lag: 0, pay: true, payAfter: 5 }), []);
  const note = { type: 'reminder', name: 'Продлить документ', start: '2027-01-20', freq: 'once' };
  assert.deepEqual(bad(note), []); assert.deepEqual(bad({ ...note, freq: 'budget', name: '' }), ['name', 'freq']);
  assert.deepEqual(bad({ ...old, due: [], every: 'month', start: '2027-01-20', lag: 0.5, payAfter: 1.5 }), ['lag', 'payAfter']); assert.deepEqual(bad({ ...note, interval: 1.5, before: 0.5 }), ['interval', 'before']);
});

test('помощники форм: пустое не пишется, запись с ошибкой не сохраняется', () => {
  assert.deepEqual(filled({ a: '', b: null, c: undefined, d: 0, e: false, f: 'x' }), { d: 0, e: false, f: 'x' });
  const ok = { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 };
  assert.equal(fresh(ok), ok); assert.throws(() => fresh({ ...ok, currency: '' }), /Валюта/);
});
test('числа, от которых зависят даты, ограничены: расчёт на крайних значениях не падает', () => {
  const rule = { id: 'p', type: 'rule', kind: 'income', name: 'Контракт', amount: 10, currency: 'USD', accountId: 'us', freq: 'week', interval: 1, start: '2027-01-10' };
  const note = { id: 'n', type: 'reminder', name: 'Продлить', start: '2027-01-20', freq: 'week' };
  assert.deepEqual(bad({ ...rule, interval: 1200, delay: 366, index: { pct: 1000, every: 120, next: '2027-02-01' } }), []);
  assert.deepEqual(bad({ ...rule, interval: 1.5 }), ['interval']); assert.deepEqual(bad({ ...rule, interval: 1e15 }), ['interval']);
  assert.deepEqual(bad({ ...rule, delay: 1e15 }), ['delay']); assert.deepEqual(bad({ ...rule, delay: 1.5 }), ['delay']);
  for (const index of [{ pct: 5, every: 1.5, next: '2027-02-01' }, { pct: 5, every: 1e15, next: '2027-02-01' }, { pct: 1e308, every: 1, next: '2027-02-01' }, { pct: -100, every: 1, next: '2027-02-01' }]) assert.deepEqual(bad({ ...rule, index }), ['index']);
  assert.deepEqual(bad({ ...note, interval: 1e15 }), ['interval']);
  const far = [{ ...rule, interval: 1200, delay: 366, index: { pct: 1000, every: 120, next: '2027-02-01' } }, { ...rule, id: 'q', start: '0001-01-01' }, { ...rule, id: 'r', freq: 'month', start: '9999-12-31' }, { ...note, interval: 1200, before: 366 }];
  const s = far.reduce((x, i) => D.put(x, i), demoState('2026-12-26'));
  assert.doesNotThrow(() => { D.forecast(s, '2026-12-26', 6); D.reminders(s, '2026-12-26'); D.orphanRules(s, '2026-12-26'); });
});
