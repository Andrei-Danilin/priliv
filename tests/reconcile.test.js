import test from 'node:test'; import assert from 'node:assert/strict';
import * as D from '../js/domain.js'; import * as R from '../js/reconcile.js'; import { problems } from '../js/schema.js';

const today = '2027-01-05';
const acc = { id: 'a', type: 'account', name: 'Банк', currency: 'ARS', opening: 1000 };
const tx = (id, date, amount, o = {}) => ({ id, type: 'tx', kind: amount > 0 ? 'income' : 'expense', date, accountId: 'a', amount: Math.abs(amount), ...(amount < 0 && { category: 'Еда' }), ...o });
const line = (date, amount, text = 'x') => ({ date, amount, text });
const doc = (lines, o = {}) => ({ id: 'd', type: 'doc', kind: 'statement', name: 'Выписка', accountId: 'a', from: '2026-12-01', to: '2026-12-31', open: true, lines, ...o });
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());
const bal = (s, on) => D.balances(s, on).a;
const close = (s, id = 'd') => R.closeDoc(s, D.get(s, id), today, 5);

test('сверка: сошлось, нет у меня, нет в банке, разница объяснена', () => {
  const s = build(acc, tx('t1', '2026-12-01', -100), tx('cafe', '2026-12-14', -80), doc([line('2026-12-02', -100), line('2026-12-12', -385, 'Супермаркет'), line('2026-12-31', 20, 'Проценты')], { closing: 535 }));
  const r = R.reconcile(s, D.get(s, 'd'), today);
  assert.deepEqual([r.same.length, r.missing.map((x) => x.text), r.extra.map((x) => x.t.id)], [1, ['Супермаркет', 'Проценты'], ['cafe']]);
  assert.deepEqual([r.app, r.bank, r.diff, r.rest, r.earlier], [820, 535, -285, -365, 0]);
});
test('закрытие: остаток как в банке, кроме операций, которых банк ещё не показал', () => {
  const s = close(build(acc, tx('t1', '2026-12-01', -100), tx('late', '2026-12-31', -80), doc([line('2026-12-02', -100), line('2026-12-12', -385), line('2026-12-31', 20)], { closing: 535 })));
  assert.equal(bal(s, '2026-12-31'), 535 - 80);
  const rest = D.get(s, 'rest-d'); assert.deepEqual([rest.amount, rest.date, rest.adjust, rest.docId], [365, '2026-12-31', true, 'd']); assert.deepEqual([...problems(rest), ...problems(D.get(s, 'd'))], []);
  assert.deepEqual(D.get(s, 'd').lines, [line('2026-12-12', -385), line('2026-12-31', 20)]); assert.equal(D.get(s, 'd').open, undefined);
  // удаление выписки возвращает прежний остаток
  const gone = R.dropDoc(D.put(s, { ...R.draftOf({ amount: -7, date: '2026-12-05', text: 'x', category: 'Еда' }, D.get(s, 'd')), id: 'own' }), D.get(s, 'd'), 9);
  assert.deepEqual([bal(gone, today), D.get(gone, 'd'), D.get(gone, 'own').docId], [813, null, undefined]);
});
test('без остатка в выписке не расписанное — сумма строк, сошлось всё — лишней операции нет', () => {
  assert.equal(D.get(close(build(acc, tx('t1', '2026-12-01', -1), doc([line('2026-12-01', -1), line('2026-12-05', -30)]))), 'rest-d').amount, 30);
  assert.equal(D.get(close(build(acc, tx('t1', '2026-12-01', -1), doc([line('2026-12-01', -1)], { closing: 999 }))), 'rest-d'), null);
});
test('строки до начала учёта не считаются пропущенными', () => {
  const lines = [line('2026-12-05', -500), line('2026-12-26', -100), line('2026-12-28', -7)];
  const s = build(acc, tx('t1', '2026-12-26', -100), doc(lines, { closing: 893 }));
  const r = R.reconcile(s, D.get(s, 'd'), today); assert.deepEqual([r.since, r.before, r.missing.length, r.rest, r.earlier], ['2026-12-26', 1, 1, -7, 0]);
  // операций ещё нет, а остаток уже верный
  const e = build(acc, doc(lines, { closing: 1000 })); assert.deepEqual([R.reconcile(e, D.get(e, 'd'), today).missing.length, R.reconcile(e, D.get(e, 'd'), today).rest], [0, 0]);
});
test('ошибка в прежнем остатке показана отдельно, прежнее выравнивание не удваивается', () => {
  const s = build(acc, tx('t1', '2026-12-01', -100), tx('adj', '2026-12-20', -40, { adjust: true, category: D.ADJUST }), doc([line('2026-12-01', -100), line('2026-12-12', -50)], { closing: 840 }));
  const r = R.reconcile(s, D.get(s, 'd'), today); assert.deepEqual([r.diff, r.adjusted, r.rest, r.earlier, r.extra.length], [-20, -40, -20, -10, 0]);
  assert.equal(bal(close(s), '2026-12-31'), 840);
});
test('следующая выписка начинается с того же дня: разобранное не всплывает, опоздавшее находится', () => {
  let s = close(build(acc, tx('t1', '2026-12-01', -100), tx('late', '2026-12-31', -80), doc([line('2026-12-01', -100), line('2026-12-31', -5, 'Метро')], { closing: 895 })));
  s = D.put(s, doc([line('2026-12-31', -5, 'Метро'), line('2026-12-31', -6, 'Вечер'), line('2027-01-02', -80)], { id: 'n', from: '2026-12-31', to: '2027-01-04', closing: 809 }), 6);
  const r = R.reconcile(s, D.get(s, 'n'), today);
  assert.deepEqual([r.missing.map((x) => x.text), r.same.map((x) => x.twin.id), r.extra.length, r.rest, r.earlier], [['Вечер'], ['late'], 0, -6, 0]);
  assert.equal(bal(close(s, 'n'), today), 809);
});
test('строку закрытой сверки расписали позже: остаток прежний, общая операция меньше', () => {
  let s = close(build(acc, tx('t1', '2026-12-01', -100), doc([line('2026-12-01', -100), line('2026-12-12', -385, 'Супермаркет'), line('2026-12-20', -15, 'Такси')], { closing: 500 })));
  const before = bal(s, today); const { rows, sum } = R.restOf(s, D.get(s, 'd'), today); assert.deepEqual([rows.length, sum], [2, -400]);
  s = R.absorb(D.put(s, { ...R.draftOf(rows[0], D.get(s, 'd')), id: 'new', category: 'Еда' }, 7), D.get(s, 'd'), today, 8);
  assert.equal(bal(s, today), before); assert.equal(D.get(s, 'rest-d').amount, 15); assert.equal(R.restOf(s, D.get(s, 'd'), today).rows.length, 1);
});
test('одна не расписанная строка не принимает за пару собственную общую операцию', () => {
  const s = close(build(acc, tx('t1', '2026-12-01', -100), doc([line('2026-12-01', -100), line('2026-12-31', -30)], { closing: 870 })));
  assert.equal(R.restOf(s, D.get(s, 'd'), today).found.length, 0);
});
test('черновик: категория как раньше, событие плана, перевод между своими счетами', () => {
  const s = build(acc, { ...acc, id: 'b', name: 'Другой' }, tx('t0', '2026-11-01', -9, { note: 'Кофейня', category: 'Досуг' }), { id: 'r', type: 'rule', kind: 'income', name: 'Оплата', amount: 300, currency: 'ARS', accountId: 'a', freq: 'once', start: '2026-12-10' },
    doc([line('2026-12-03', -9, 'Кофейня'), line('2026-12-10', 300, 'Cliente'), line('2026-12-15', -50, 'Transferencia')]), doc([line('2026-12-16', 50, 'Recibida')], { id: 'e', accountId: 'b', since: '2026-12-01' }));
  const d = D.get(s, 'd'); const [a, b, c] = R.reconcile(s, d, today).missing;
  assert.deepEqual([a.category, R.isClear(a), b.due.rule.id, R.isClear(c)], ['Досуг', true, 'r', false]);
  assert.deepEqual([R.draftOf(b, d).ruleDate, R.draftOf(b, d).docId], ['2026-12-10', 'd']); assert.deepEqual(problems({ ...R.draftOf(a, d), id: 'z' }), []);
  const pair = R.pairOf(s, d, c, today); assert.equal(pair.doc.id, 'e');
  const move = { ...R.transferOf(c, d, pair), id: 'm' }; assert.deepEqual([problems(move), move.accountId, move.toAccountId, move.date], [[], 'a', 'b', '2026-12-15']);
  assert.deepEqual([d, D.get(s, 'e')].map((x) => R.reconcile(D.put(s, move), x, today).missing.some((r) => Math.abs(r.amount) === 50)), [false, false]);
  assert.equal(R.pairOf(s, d, a, today), null);
});
test('две открытые выписки одного счёта закрывают по порядку', () => {
  const s = build(acc, doc([line('2026-12-01', -1)]), doc([line('2027-01-02', -1)], { id: 'n', to: '2027-01-02' }));
  assert.deepEqual([R.before(s, D.get(s, 'n')).id, R.before(s, D.get(s, 'd'))], ['d', null]);
});
test('напоминание: только счета, которые уже сверяли', () => {
  const s = close(build(acc, { ...acc, id: 'b' }, doc([line('2026-12-01', -1)])));
  assert.deepEqual(R.staleAccounts(s, '2027-02-01').map((x) => x.account.id), []); assert.deepEqual(R.staleAccounts(s, '2027-02-10').map((x) => [x.account.id, x.to]), [['a', '2026-12-31']]);
  assert.deepEqual(R.byCategory([{ amount: -5, category: 'Еда' }, { amount: -9 }, { amount: 2 }, { amount: -7, category: 'Еда' }]), [{ name: 'Еда', amount: -12, n: 2 }, { name: 'Непонятно что', amount: -9, n: 1 }, { name: 'Поступления', amount: 2, n: 1 }]);
});
test('комиссия перевода — отдельная строка банка: сходится, а пока банк её не показал, закрытие ничего не добавляет', () => {
  const other = { id: 'b', type: 'account', name: 'Другой', currency: 'ARS', opening: 0 };
  const move = { id: 'm', type: 'tx', kind: 'transfer', date: '2026-12-10', accountId: 'a', toAccountId: 'b', amount: 100, toAmount: 100, fee: 5 };
  const shown = build(acc, other, move, doc([line('2026-12-10', -100, 'Перевод'), line('2026-12-10', -5, 'Комиссия')], { closing: 895 }));
  const r = R.reconcile(shown, D.get(shown, 'd'), today);
  assert.deepEqual([r.same.length, r.missing.length, r.extra.length, r.rest], [2, 0, 0, 0]);
  assert.deepEqual(D.get(close(shown), 'd').lines, []);
  // банк ещё не провёл ни перевод, ни комиссию
  const late = close(build(acc, other, move, doc([], { closing: 1000 })));
  assert.deepEqual([D.get(late, 'rest-d'), bal(late, today)], [null, 895]);
  // комиссию списали с другого счёта: к этому она не относится
  const far = build(acc, other, { ...move, feeAccountId: 'b' }, doc([line('2026-12-10', -100, 'Перевод')], { closing: 900 }));
  assert.deepEqual([R.reconcile(far, D.get(far, 'd'), today).extra.length, R.reconcile(far, D.get(far, 'd'), today).rest], [0, 0]);
});
