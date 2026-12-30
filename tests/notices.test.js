import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { isOpen, noticeBlock, notices, seenNow, within } from '../js/notices.js';
import { home } from '../js/views.js';

const today = '2026-12-30';
const build = (...items) => ({ state: items.reduce((s, i) => D.put(s, i, 1), D.emptyState()), today, months: 6, offers: () => [] });
const us = { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 100 };
const pay = (id, start, amount, o = {}) => ({ id, type: 'rule', kind: 'expense', name: id, amount, currency: 'USD', accountId: 'u', freq: 'once', start, category: 'Дом', ...o });
const own = (id, start, o = {}) => ({ id, type: 'reminder', name: id, start, freq: 'once', ...o });
const keys = (app, span) => within(notices(app), today, span).map((n) => n.key.replace(/-\d{4}-\d\d.*/, ''));

test('уведомления: сначала неделя, потом месяц и два, просроченное и без даты видны всегда', () => {
  const app = build(us, own('late', '2026-12-28'), own('week', '2027-01-06'), own('month', '2027-01-07'), own('edge', '2027-01-30'), own('two', '2027-02-28'), own('far', '2027-03-01'), pay('b', '2027-01-20', 5, { currency: 'BRL' }));
  assert.deepEqual(keys(app, 'week'), ['rate-BRL', 'own-late', 'own-week']);
  assert.deepEqual(keys(app, 'month'), ['rate-BRL', 'own-late', 'own-week', 'own-month', 'own-edge']);
  assert.deepEqual(keys(app, 'two'), ['rate-BRL', 'own-late', 'own-week', 'own-month', 'own-edge', 'own-two']);
});

test('нехватка денег видна за 14 дней, раньше — только на сроке подлиннее', () => {
  const at = (date) => build(us, pay('p', date, 150));
  assert.deepEqual(keys(at('2027-01-13'), 'week'), ['short-u']); assert.equal(notices(at('2027-01-13'))[0].level, 'bad');
  assert.deepEqual(keys(at('2027-01-14'), 'week'), []); assert.deepEqual(keys(at('2027-01-14'), 'month'), ['short-u']); assert.equal(notices(at('2027-01-14'))[0].urgent, false);
  // то же для расходов, у которых счёта ещё нет
  const later = build(us, pay('p', '2027-01-13', 150, { accountId: undefined }));
  assert.deepEqual(keys(later, 'week'), ['lack']);
});

test('своё «предупредить за N дней» важнее недели, повтор — одной строкой', () => {
  const app = build(us, own('early', '2027-01-15', { before: 30 }), own('plain', '2027-01-15'), own('often', '2026-12-20', { freq: 'week', interval: 1 }));
  assert.deepEqual(keys(app, 'week'), ['own-often', 'own-early']);
  assert.equal(keys(app, 'two').filter((k) => k === 'own-often').length, 1);
});

test('обычные расходы плана в уведомления не попадают, порядок по датам общий', () => {
  const app = build(us, pay('small', '2027-01-02', 5), pay('big', '2027-01-05', 500), own('r1', '2027-01-04'), own('r2', '2027-01-06'));
  assert.deepEqual(keys(app, 'week'), ['own-r1', 'short-u', 'own-r2']);
});

test('свёрнутый блок раскрывает только новое срочное', () => {
  const quiet = build(us, own('late', '2026-12-28'), own('week', '2027-01-06'));
  const seen = seenNow(notices(quiet));
  assert.equal(isOpen(notices(quiet), ''), true); assert.equal(isOpen(notices(quiet), seen), false);
  const more = { ...quiet, state: D.put(quiet.state, own('calm', '2027-01-05'), 2) };
  assert.equal(isOpen(notices(more), seen), false);
  const loud = { ...quiet, state: D.put(quiet.state, pay('p', '2027-01-05', 500), 2) };
  assert.equal(isOpen(notices(loud), seen), true);
  assert.equal(isOpen(notices(build(us, own('week', '2027-01-06'))), seenNow([])), false); // срочного не было, но блок свёрнут
  const html = noticeBlock({ ...quiet, seen }, D.forecast(quiet.state, today, 6));
  assert.match(html, /срочных 1, всего 2, ближайший срок 6 янв/); assert.doesNotMatch(html, /class="strip /);
});

test('счёт, который уже в минусе, не раскрывает блок каждый день заново', () => {
  const app = build({ ...us, opening: -10 });
  assert.equal(isOpen(notices({ ...app, today: '2026-12-31' }), seenNow(notices(app))), false);
});

test('на прогнозе и плане — только то, из-за чего неверны суммы', () => {
  const app = build(us, own('late', '2026-12-28'), pay('b', '2027-01-20', 5, { currency: 'BRL' }), pay('big', '2027-01-05', 500));
  const f = D.forecast(app.state, today, 6);
  const html = noticeBlock(app, f, { calc: true });
  assert.match(html, /Нет курса BRL/); assert.doesNotMatch(html, /late|не хватит|data-act="span"/);
  assert.equal(noticeBlock(build(us), D.forecast(build(us).state, today, 6)), '');
});

test('нехватка позже двух месяцев не пропадает молча, имена экранируются', () => {
  const app = build(us, pay('p', '2027-04-10', 500), own('<b>x', '2027-01-02'));
  const html = home(app);
  assert.match(html, /Позже двух месяцев не хватит денег: 1/); assert.match(html, /&lt;b&gt;x/); assert.doesNotMatch(html, /<b>x/);
});
