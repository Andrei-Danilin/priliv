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
