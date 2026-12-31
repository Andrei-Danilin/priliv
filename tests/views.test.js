import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { plan } from '../js/views.js';
import * as V from '../js/views.js';
import { field, tidy } from '../js/format.js';

const today = '2026-12-26';
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const usd = { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 };
const pay = { id: 'r', type: 'rule', kind: 'income', name: 'Контракт', amount: 90000, currency: 'RUB', accountId: 'u', freq: 'month', interval: 1, start: today };

test('план: валюта без курса не считается нулём молча', () => {
  assert.match(plan({ state: build(usd, pay), today }), /Нет курса RUB/);
  assert.doesNotMatch(plan({ state: build(usd, pay, { id: 'rates', type: 'rates', values: { RUB: { v: 90 } } }), today }), /Нет курса/);
});
test('поле суммы не теряет знаки: правка заметки не меняет 0,00012', () => {
  assert.equal(D.parseNum(field(0.00012)), 0.00012);
  assert.equal(D.parseNum(field(1.23456789)), 1.23456789);
  assert.equal(field(0.1 + 0.2), '0,3'); assert.equal(field(1234.5), '1 234,5');
  assert.equal(tidy(47.4999999), 47.5); assert.equal(tidy(0.000123456789), 0.00012346);
});

test('id записи в разметке экранируется', () => {
  const s = [{ id: 'a"><i x="', type: 'account', name: 'Счёт', currency: 'USD', opening: 1 }, { id: 't"><b>', type: 'tx', kind: 'expense', date: '2026-12-26', accountId: 'a"><i x="', amount: 1, category: 'Еда' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  const html = V.home({ state: s, today: '2026-12-26', months: 2, offers: () => [] }) + V.operations({ state: s, today: '2026-12-26' }) + V.forecastView({ state: s, today: '2026-12-26', months: 2 });
  assert.doesNotMatch(html, /"><i x="|"><b>/); assert.match(html, /data-id="a&quot;&gt;&lt;i x=&quot;"/);
});

test('план: порядок по ближайшей дате, неотмеченная разовая трата не гаснет', () => {
  const r = (id, name, start, o = {}) => ({ id, type: 'rule', kind: 'expense', name, amount: 10, currency: 'USD', accountId: 'u', freq: 'month', interval: 1, start, category: 'Дом', ...o });
  const s = build(usd, r('a', 'Восьмое', '2027-01-08'), r('b', 'Тридцатое', '2026-12-30', { freq: 'once' }), r('c', 'Вчерашнее', '2026-12-25', { freq: 'once' }), r('d', 'Оплачено', '2026-12-20', { freq: 'once' }),
    { id: 't', type: 'tx', kind: 'expense', date: '2026-12-20', accountId: 'u', amount: 10, category: 'Дом', ruleId: 'd', ruleDate: '2026-12-20' });
  const html = plan({ state: s, today }); const at = ['Вчерашнее', 'Тридцатое', 'Восьмое', 'Оплачено'].map((n) => html.indexOf(n));
  assert.deepEqual(at, [...at].sort((x, y) => x - y)); assert.deepEqual([...html.matchAll(/class="row off"[^>]*data-id="(\w)"/g)].map((m) => m[1]), ['d']);
});

test('«плюс» добавляет то, что открыто на экране', () => {
  const state = build(usd);
  const at = (o, part) => { const { label, act, kind } = V.plusFor({ state, ...o }, part); return [label, act, kind]; };
  for (const tab of ['home', 'forecast', 'ops']) assert.deepEqual(at({ tab }), ['Операция', 'operation', undefined]);
  assert.deepEqual(at({ tab: 'ops', filter: 'income' }), ['Доход', 'operation', 'income']);
  assert.deepEqual(at({ tab: 'ops', filter: 'adjust' }), ['Операция', 'operation', undefined]);
  assert.deepEqual(at({ tab: 'home', filter: 'income' }), ['Операция', 'operation', undefined]); // фильтр «Операций» на другие экраны не действует
  assert.deepEqual(at({ tab: 'plan' }, 'income'), ['Доход', 'planned', 'income']);
  assert.deepEqual(at({ tab: 'plan' }, 'subs'), ['Подписка', 'subscription', undefined]);
  assert.deepEqual(at({ tab: 'plan' }, 'goals'), ['Цель', 'goal', undefined]);
  assert.deepEqual(at({ tab: 'plan' }, 'all'), ['В план', 'planned', undefined]);
  assert.deepEqual(at({ tab: 'reminders' }), ['Напоминание', 'remind', undefined]);
  assert.deepEqual(at({ tab: 'plan', state: build() }), ['Счёт', 'account', undefined]);
});

test('план: оплаченная раньше срока запись уходит из списка с датой оплаты, пауза остаётся', () => {
  const r = (id, name, o = {}) => ({ id, type: 'rule', kind: 'expense', name, amount: 10, currency: 'USD', accountId: 'u', freq: 'once', interval: 1, start: '2026-12-31', category: 'Дом', ...o });
  const s = build(usd, r('a', 'Ждёт'), r('b', 'Подарок'), r('c', 'Пропуск', { skips: ['2026-12-31'] }), r('d', 'Пауза', { paused: true }),
    { id: 't', type: 'tx', kind: 'expense', date: '2026-12-25', accountId: 'u', amount: 10, category: 'Дом', ruleId: 'b', ruleDate: '2026-12-31' });
  const [list, past] = plan({ state: s, today }).split('Оплачено и закончилось: 2');
  for (const n of ['Ждёт', 'Пауза']) assert.ok(list.includes(n) && !past.includes(n), n);
  assert.match(past, /Подарок[\s\S]*оплачено 25 дек[\s\S]*Пропуск[\s\S]*пропущено/); assert.ok(!list.includes('Подарок'));
});
