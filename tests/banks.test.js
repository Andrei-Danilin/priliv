import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';

const today = '2026-12-26';
const make = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const service = { id: 's', type: 'service', name: 'Банк', kind: 'bank', country: 'US' };
const acc = (id, name, currency, o = {}) => ({ id, type: 'account', name, currency, opening: 100, ...o });

test('банк: счета одного сервиса стоят вместе, порядок остальных не меняется', () => {
  const s = make(service, acc('a', 'Наличные', 'USD'), acc('b', 'Банк USD', 'USD', { serviceId: 's' }), acc('c', 'Кошелёк', 'USDT'), acc('d', 'Банк EUR', 'EUR', { serviceId: 's' }));
  assert.deepEqual(D.accountGroups(s).map((g) => [g.service?.id ?? null, g.accounts.map((a) => a.id)]), [[null, ['a']], ['s', ['b', 'd']], [null, ['c']]]);
  // удалённый сервис не прячет счета
  assert.deepEqual(D.accountGroups(D.remove(s, 's')).map((g) => g.accounts.length), [1, 1, 1, 1]);
});

test('банк: новый банк с несколькими валютами одной правкой', () => {
  const s = D.saveBank(make(), { service, add: [{ id: 'a', currency: 'USD', opening: 10 }, { id: 'b', currency: 'EUR', opening: 0, locked: true }] });
  assert.deepEqual(D.list(s, 'account').map((a) => [a.name, a.currency, a.opening, a.serviceId]), [['Банк USD', 'USD', 10, 's'], ['Банк EUR', 'EUR', 0, 's']]);
  for (const i of Object.values(s.items)) assert.deepEqual(problems(i), []);
});

test('банк: внесённый счёт сохраняет операции, остаток и поля', () => {
  const before = make(acc('a', 'Банк', 'USD', { opening: 1000, access: 'limited', future: 'x' }), { id: 't', type: 'tx', kind: 'expense', date: today, accountId: 'a', amount: 40, category: 'Дом' });
  const s = D.saveBank(before, { service, join: ['a'], add: [{ id: 'b', currency: 'ARS', opening: 5 }] });
  const { updatedAt, ...a } = s.items.a;
  assert.deepEqual(a, { ...acc('a', 'Банк USD', 'USD'), opening: 1000, access: 'limited', future: 'x', serviceId: 's' });
  assert.deepEqual(s.items.t, before.items.t);
  assert.equal(D.balances(s, today).a, 960);
});

test('банк: переименование меняет только названия по образцу, без правок записи не трогаются', () => {
  const s = make(service, acc('a', 'Банк USD', 'USD', { serviceId: 's' }), acc('b', 'Накопления', 'EUR', { serviceId: 's' }));
  assert.deepEqual(D.saveBank(s, { service: D.get(s, 's') }), s);
  const next = D.saveBank(s, { service: { ...D.get(s, 's'), name: 'Другой' } });
  assert.equal(next.items.a.name, 'Другой USD'); assert.equal(next.items.b, s.items.b);
});

test('банк: одинаковые названия не появляются', () => {
  const s = make(service, acc('a', 'Банк USD', 'USD', { serviceId: 's' }));
  assert.throws(() => D.saveBank(s, { service, add: [{ id: 'b', currency: 'USD', opening: 0 }] }), /Банк USD/);
  // тот же банк, вторая карта в той же валюте: название другое
  const next = D.saveBank(s, { service, name: 'Накопления', add: [{ id: 'b', currency: 'USD', opening: 0 }] });
  assert.equal(next.items.b.name, 'Накопления USD');
  assert.equal(D.saveBank(s, { service, join: ['c'] }).items.c, undefined);
});

test('USDC, как и USDT, равен доллару, пока не задан свой курс', () => {
  const s = make(acc('a', 'Биржа', 'USDC'));
  assert.deepEqual(D.forecast(s, today, 1).missing, []); assert.equal(D.forecast(s, today, 1).startTotal, 100);
  assert.ok(!D.ratedCurrencies(s).includes('USDC'));
  // записанный раньше ручной курс действует, и его видно в настройках
  const own = D.put(s, { id: 'rates', type: 'rates', values: { USDC: { v: 1.25, manual: true } } }, 1);
  assert.equal(D.forecast(own, today, 1).startTotal, 80); assert.ok(D.ratedCurrencies(own).includes('USDC'));
});

test('наличные: переложить можно только ту же валюту в другое место', () => {
  const cash = (id, name) => ({ id, type: 'service', name, kind: 'cash' });
  const s = make(service, cash('h', 'Дома'), cash('p', 'С собой'), acc('a', 'Дома USD', 'USD', { serviceId: 'h' }), acc('b', 'Дома EUR', 'EUR', { serviceId: 'h' }), acc('c', 'С собой USD', 'USD', { serviceId: 'p' }), acc('d', 'Банк USD', 'USD', { serviceId: 's' }));
  assert.deepEqual(D.cashTargets(s, s.items.a).map((x) => x.id), ['c']);
  assert.deepEqual(D.cashTargets(s, s.items.b), []); assert.deepEqual(D.cashTargets(s, s.items.d), []);
  assert.deepEqual(problems(s.items.h), []);
});

test('банк: основная валюта сохраняется, а без счёта в ней снова видна общая сумма', () => {
  const s = make(service, acc('a', 'Банк USD', 'USD', { serviceId: 's' }), acc('b', 'Банк ARS', 'ARS', { serviceId: 's' }));
  const main = (x) => D.mainCurrency(D.accountGroups(x)[0]);
  assert.equal(main(s), '');
  const next = D.saveBank(s, { service: { ...service, mainCurrency: 'ARS' } });
  assert.equal(main(next), 'ARS'); assert.deepEqual(problems(D.get(next, 's')), []);
  assert.deepEqual(D.balances(next, today), D.balances(s, today));
  assert.equal(main(D.saveBank(next, { service })), ''); // выбор снят
  assert.equal(main(D.remove(next, 'b')), ''); // счёта в этой валюте больше нет
  assert.equal(D.mainCurrency({ service: null, accounts: [acc('c', 'Один', 'USD')] }), '');
});
