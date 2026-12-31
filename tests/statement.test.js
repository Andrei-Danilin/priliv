import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../js/statement.js';
import * as D from '../js/domain.js';

const read = (text, opts) => { const d = S.detect(S.parseCsv(text)); return S.lines(d, { cols: d.cols, order: d.order, ...opts }); };
const pairs = (text, opts) => read(text, opts).out.map((r) => [r.date, r.amount, r.text]);

test('испанская выписка: шапка сверху, точка с запятой, списание и зачисление, остаток не путается с суммой', () => {
  const csv = 'Banco Ejemplo\nCuenta;Caja de ahorro\n\nFecha;Concepto;Débito;Crédito;Saldo\n03/12/2026;"Transferencia; recibida";;1.500.000,00;1.600.000,00\n05/12/2026;Comisión;1.500,50;;1.598.499,50\n';
  assert.deepEqual(pairs(csv), [['2026-12-03', 1500000, 'Transferencia; recibida'], ['2026-12-05', -1500.5, 'Comisión']]);
});
test('русская выписка в windows-1251, минус у списаний', () => {
  const text = 'Дата операции;Описание;Сумма\n25.12.2026 10:20:00;Кафе "Лес";-1 250,00\n26.12.2026;Зачисление;90 000,00\n';
  const bytes = Uint8Array.from(text, (c) => { const u = c.charCodeAt(0); return u >= 0x410 && u <= 0x44f ? u - 0x350 : u; });
  assert.deepEqual(pairs(S.decode(bytes)), [['2026-12-25', -1250, 'Кафе "Лес"'], ['2026-12-26', 90000, 'Зачисление']]);
});
test('кодировки: UTF-8, UTF-16 и латиница Windows', () => {
  assert.equal(S.decode(new TextEncoder().encode('Débito')), 'Débito');
  assert.equal(S.decode(Uint8Array.of(0xff, 0xfe, 0x41, 0, 0x42, 0)), 'AB');
  assert.equal(S.decode(Uint8Array.of(0x44, 0xe9, 0x62)), 'Déb');
});
test('американские даты узнаются по дню больше 12, спорные помечаются', () => {
  const csv = 'Date,Description,Amount\n12/05/2026,Coffee,-4.50\n12/25/2026,"Gift, card","-1,200.00"\n';
  assert.deepEqual(pairs(csv), [['2026-12-05', -4.5, 'Coffee'], ['2026-12-25', -1200, 'Gift, card']]);
  assert.equal(S.detect(S.parseCsv(csv)).unsure, false);
  const odd = S.detect(S.parseCsv('Date,Text,Amount\n05/06/2026,A,1.00\n')); assert.equal(odd.unsure, true); assert.equal(odd.order, 'dmy');
  assert.equal(S.detect(S.parseCsv('Date,Text,Amount\n2026-06-05,A,1.00\n')).unsure, false);
});
test('дробный разделитель определяется по всему столбцу', () => {
  for (const [cells, dec] of [[['1.500', '20,5'], ','], [['1,234.56'], '.'], [['1.500'], null], [['1.500.000'], ','], [['0,125'], ','], [['100'], null], [['1.234,567'], ',']]) assert.equal(S.decimalOf(cells), dec, cells.join());
  for (const [s, dec, v] of [['(12,50)', ',', -12.5], ['1.500', null, 1500], ['$ 1.234,56', ',', 1234.56], ['−3', null, -3], ['100.00-', '.', -100], ['USD 5.00', '.', 5]]) assert.equal(S.parseMoney(s, dec), v, s);
  for (const s of ['', 'abc', '12/05/2026']) assert.ok(Number.isNaN(S.parseMoney(s, '.')), s);
});
test('без шапки, перевёрнутый знак, непрочитанные строки посчитаны', () => {
  assert.deepEqual(pairs('2026-12-01,Shop one,10.00\n2026-12-02,Shop two,20.00\n', { flip: true }), [['2026-12-01', -10, 'Shop one'], ['2026-12-02', -20, 'Shop two']]);
  assert.equal(read('Date,Text,Amount\n2026-12-01,A,1.00\n2026-12-01,B,0.00\n').bad, 1);
  assert.deepEqual(S.detect(S.parseCsv('просто текст')).data, []);
});
test('внесённое и плановое находится, каждая запись подходит одной строке', () => {
  const acc = { id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 };
  const s = [acc, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-10', accountId: 'u', amount: 5, note: 'Кофе', category: 'Досуг' }, { id: 'm', type: 'tx', kind: 'transfer', date: '2026-12-11', accountId: 'z', toAccountId: 'u', amount: 9, toAmount: 8 },
    { id: 'r', type: 'rule', kind: 'income', name: 'Зарплата', amount: 100, currency: 'USD', accountId: 'u', freq: 'once', start: '2026-12-15' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  const row = (date, amount, text = '', currency = '') => ({ date, amount, text, currency });
  const m = S.compare(s, acc, [row('2026-12-12', -5), row('2026-12-12', -5, 'кофе'), row('2026-12-11', 8), row('2026-12-17', 98), row('2026-12-17', 100), row('2026-12-18', -1, 'Bank fee', 'EUR')], '2026-12-26').rows;
  assert.deepEqual(m.map((r) => [r.twin?.id, r.due?.rule.id, r.foreign, r.fee]), [['t', undefined, false, false], [undefined, undefined, false, false], ['m', undefined, false, false], [undefined, 'r', false, false], [undefined, undefined, false, false], [undefined, undefined, true, true]]);
  assert.equal(m[1].category, 'Досуг');
});
