import test from 'node:test'; import assert from 'node:assert/strict'; import zlib from 'node:zlib';
import { paperType, readTables } from '../js/table.js';
import * as F from '../js/formats.js';
import { problems } from '../js/schema.js';

const bytes = (s) => new TextEncoder().encode(s);
/** Архив ZIP из текстовых файлов, как у Excel. */
const zip = (files) => {
  const parts = []; const list = []; let at = 0;
  for (const [name, s] of Object.entries(files)) {
    const [n, data] = [Buffer.from(name), Buffer.from(s)]; const packed = zlib.deflateRawSync(data);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(local, n, packed); list.push(dir, n); at += 30 + n.length + packed.length;
  }
  const dir = Buffer.concat(list); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, dir, end]));
};
const read = async (text, formats) => { const [rows] = await readTables(typeof text === 'string' ? bytes(text) : text); const table = F.readTable(rows, formats); return { rows, table, ...(table && F.statements(rows, table)) }; };
const brief = (p) => [p.currency, p.opening, p.closing, p.off, p.lines.map((l) => l.amount)];

test('Excel: общие строки, даты по стилю, числа с тремя знаками, пустые ячейки', async () => {
  const file = zip({
    'xl/sharedStrings.xml': '<sst><si><t>Date</t></si><si><r><t>Det</t></r><r><t>ails</t></r></si><si><t>Amount</t></si><si><t>Shop &amp; Co</t></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>46357</v></c><c r="B2"/><c r="C2" t="s"><v>3</v></c><c r="D2"><v>-1234.567</v></c></row><row r="3"><c r="A3" s="1"><v>46358</v></c><c r="C3" t="inlineStr"><is><t>Pay</t></is></c><c r="D3"><v>90</v></c></row></sheetData></worksheet>',
  });
  const { parts } = await read(file);
  assert.deepEqual(parts[0].lines, [{ date: '2026-12-01', amount: -1234.567, text: 'Shop & Co' }, { date: '2026-12-02', amount: 90, text: 'Pay' }]);
  await assert.rejects(readTables(Uint8Array.of(0x50, 0x4b, 3, 4, 0, 0)), /повреждён/);
  await assert.rejects(readTables(Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0)), /XLSX или CSV/);
});
test('таблица HTML под именем xls, PDF и снимки — не таблицы', async () => {
  const { parts } = await read('<html><table><tr><th>Fecha</th><th>Concepto</th><th>Importe</th></tr><tr><td>02/12/2026</td><td>Caf&#233;</td><td>-1.500,50</td></tr></table></html>');
  assert.deepEqual(parts[0].lines, [{ date: '2026-12-02', amount: -1500.5, text: 'Café' }]);
  assert.deepEqual([[0x25, 0x50, 0x44, 0x46], [0xff, 0xd8], [0x50, 0x4b, 3, 4]].map((b) => paperType(Uint8Array.from(b))), ['application/pdf', 'image/jpeg', '']);
});
test('остатки берутся из столбца, порядок строк любой, комиссия и непрошедшие операции учтены', async () => {
  const text = 'Started,Completed,Description,Amount,Fee,Currency,State,Balance\n2026-12-03 10:00:00,2026-12-03 10:00:00,Exchange,-10.00,0.50,EUR,COMPLETED,84.50\n2026-12-02 10:00:00,,Hotel,-50.00,0.00,EUR,REVERTED,\n2026-12-01 10:00:00,2026-12-01 10:00:00,Shop,-5.00,0.00,EUR,COMPLETED,95.00\n';
  const { parts, bad, table } = await read(text);
  assert.deepEqual(parts.map(brief), [['EUR', 100, 84.5, 0, [-5, -10.5]]]); assert.equal(bad, 0); assert.ok(F.sure(table, { parts, bad }));
});
test('столбец остатка без знакомого названия находится по самим числам', async () => {
  const head = 'Fecha;Que;Egreso;Ingreso;Puntos;Queda\n';
  const { parts, table } = await read(`${head}14/12/2026;Kiosco;10,00;;5;990,00\n15/12/2026;Cobro;;30,00;7;1.020,00\n16/12/2026;Taxi;20,00;;7;1.000,00\n`);
  assert.equal(table.names[table.cols.balance], 'Queda'); assert.deepEqual(parts.map(brief), [['', 1000, 1000, 0, [-10, 30, -20]]]);
});
test('остатки, подписанные над таблицей; расхождение видно', async () => {
  const text = (end) => `INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE\n1.000,00;500,00;-200,00;${end}\n\nRELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE\n01-12-2026;Pago;111;-200,00;800,00\n02-12-2026;Transferencia;112;500,00;1.300,00\n`;
  assert.deepEqual((await read(text('1.300,00'))).parts.map(brief), [['', 1000, 1300, 0, [-200, 500]]]);
  const { parts, table, bad } = await read(text('1.400,00')); assert.equal(parts[0].off, -100); assert.ok(!F.sure(table, { parts, bad }));
});
test('несколько валют в одном файле — отдельные выписки', async () => {
  const { parts } = await read('Date,Text,Amount,Currency\n2026-12-01,A,-1.00,USD\n2026-12-02,B,-2.00,EUR\n2026-12-03,C,3.00,USD\n');
  assert.deepEqual(parts.map(brief), [['USD', undefined, undefined, null, [-1, 3]], ['EUR', undefined, undefined, null, [-2]]]);
});
test('запомненный формат переживает новые, переставленные и чуть переименованные столбцы, а пропажу замечает', async () => {
  const first = await read('Fecha;Concepto;Importe;Saldo\n01/12/2026;Uno;-1,00;9,00\n02/12/2026;Dos;-2,00;7,00\n');
  const format = { id: 'f', type: 'format', name: 'Банк', ...F.learn(first.table) };
  assert.deepEqual(format.roles, { date: 'fecha', text: 'concepto', amount: 'importe', balance: 'saldo' }); assert.deepEqual(problems(format), []);
  const moved = await read('Nº;Importe ARS;Saldo;Fecha;Referencia muy larga y rara;Conceptos\n1;-1,00;9,00;01/12/2026;zzzzzzzzzzzzzzzzzzzzzzz;Uno\n', [format]);
  assert.equal(moved.table.format, format); assert.deepEqual(moved.parts[0].lines, [{ date: '2026-12-01', amount: -1, text: 'Uno' }]);
  const gone = await read('Fecha;Concepto;Total;Saldo\n01/12/2026;Uno;-1,00;9,00\n', [format]); assert.equal(gone.table.format, undefined);
  assert.equal(F.learn((await read('2026-12-01,Shop,10.00\n')).table), null);
});
test('ответ агента о столбцах проверяется', async () => {
  const [rows] = await readTables(bytes('Informe\nA;B;C\n01/12/2026;Uno;5,00\n02/12/2026;Dos;6,00\n'));
  const got = { head: 1, date: 0, text: 1, amount: 2, debit: null, credit: null, currency: null, balance: 77, fee: null, state: null, order: 'dmy', flip: true };
  const table = F.fromLayout(got, rows); assert.equal(table.cols.balance, -1); assert.deepEqual(F.statements(rows, table).parts[0].lines.map((l) => l.amount), [-5, -6]);
  for (const bad of [null, { ...got, head: 9 }, { ...got, date: 1 }, { ...got, amount: null }]) assert.equal(F.fromLayout(bad, rows), null);
  assert.equal(F.sample(Array.from({ length: 100 }, () => ['x'.repeat(100)])).length, 28); assert.equal(F.sample([['x'.repeat(100)]])[0].cells[0].length, 60);
});
test('прочитанное агентом: валюты порознь, суммы не искажаются, остатки сверяются', () => {
  const row = (date, amount, currency = null) => ({ date, text: null, amount, currency });
  const got = { rows: [row('2026-12-01', -1500, 'USD'), row('2026-12-02', 0.12345678, 'USDT'), row('2026-12-03', 1.005, 'USD'), row('x', 5, 'USD')], balances: [{ currency: 'USD', opening: 2000, closing: 501.01 }, { currency: 'USDT', opening: null, closing: 1 }] };
  const { parts, bad } = F.fromPaper(got); assert.equal(bad, 1);
  assert.deepEqual(parts.map(brief), [['USD', 2000, 501.01, 0, [-1500, 1.005]], ['USDT', undefined, 1, null, [0.12345678]]]);
  assert.equal(F.fromPaper({ ...got, balances: [{ currency: 'USD', opening: 2000, closing: 600 }] }).parts[0].off, -98.99);
  // валюту назвали только у остатка
  assert.deepEqual(F.fromPaper({ rows: [row('2026-12-01', -1)], balances: [{ currency: 'EUR', opening: 2, closing: 1 }] }).parts.map(brief), [['EUR', 2, 1, 0, [-1]]]);
  assert.throws(() => F.fromPaper({ rows: [] }), /не нашлось/);
});
test('свежие строки без остатка банк ещё не провёл: они ждут следующей выписки, валюта названа над таблицей', async () => {
  const text = ';Cuenta;1\n;Moneda;Dólares\n;Fecha;Descripción;Caja;Saldo\n;05/12/2026;Kiosco;-5.00;\n;05/12/2026;Café;-3.00;\n;04/12/2026;Tienda;-20.00;70.00\n;03/12/2026;Cliente;90.00;90.00\n';
  const { parts, table } = await read(text);
  assert.deepEqual(brief(parts[0]), ['USD', 0, 70, 0, [90, -20]]); assert.equal(parts[0].waiting, 2); assert.ok(F.sure(table, { parts, bad: 0 }));
  // пропуск со старого края — не ожидание: строки остаются, остатков нет
  const old = (await read('Fecha;Concepto;Importe;Saldo\n04/12/2026;a;-20.00;70.00\n03/12/2026;b;90.00;90.00\n02/12/2026;c;-5.00;\n')).parts[0]; assert.deepEqual([old.lines.length, old.waiting, old.closing], [3, undefined, undefined]);
  assert.equal((await read('Moneda;Coronas\nFecha;Concepto;Importe\n03/12/2026;a;-1,50\n')).parts[0].currency, '');
});
test('у каждой валюты свой столбец: строки разделены, остатки после группы проверяют их', async () => {
  const text = (end) => `Date,Details,,GEL,USD,EUR\n02/12/2026,"Payment - Amount: USD10.50; Merchant: SHOP, Land; Card No: 1",,,-10.5,\nBalance,,,0.0,89.5,0.0\n03/12/2026,"Income - Amount GEL25.00; Automatic conversion, rate: 2.5",,25,,\n03/12/2026,"Payment - Amount USD10.00; Automatic conversion, rate: 2.5",,,-10,\n03/12/2026,"Outgoing Transfer - Amount: USD5.00; Beneficiary: 1/Some Name\\3/XX; Details: x",,,-5,\n03/12/2026,Fee,,-1,,\nBalance,,,24.0,${end},0.0\n`;
  const { parts, table, bad } = await read(text('74.5'));
  assert.deepEqual(parts.map(brief), [['USD', 100, 74.5, 0, [-10.5, -10, -5]], ['GEL', 0, 24, 0, [25, -1]]]); assert.ok(F.sure(table, { parts, bad }));
  assert.deepEqual(parts[0].lines.map((l) => l.text), ['Payment: SHOP, Land', 'Payment: Automatic conversion, rate: 2.5', 'Outgoing Transfer: Some Name']);
  const wrong = await read(text('70')); assert.ok(!F.sure(wrong.table, wrong));
});
test('несколько дат и сумм: день проведения и сумма за вычетом комиссии, одинаковые описания дополнены', async () => {
  const row = (i, from, day) => `${1000 + i},available_money,Pago aprobado,${100 + i}.00,2026-12-${from}T10:00:00.000-03:00,-1.00,2026-12-${day}T10:00:00.000-03:00,${99 + i}.00,${i % 2 ? 'Código QR' : ''}`;
  const { parts, table } = await read(['ID,MEDIO,TIPO DE OPERACIÓN,VALOR DE LA COMPRA,FECHA DE ORIGEN,COMISIONES,FECHA DE APROBACIÓN,MONTO NETO,PLATAFORMA', ...Array.from({ length: 10 }, (_, i) => row(i, i % 3 ? '08' : '15', String(29 - i)))].join('\n'));
  assert.deepEqual([table.names[table.cols.date], table.names[table.cols.amount]], ['FECHA DE APROBACIÓN', 'MONTO NETO']);
  assert.deepEqual(parts[0].lines.slice(-2), [{ date: '2026-12-28', amount: 100, text: 'Pago aprobado, Código QR' }, { date: '2026-12-29', amount: 99, text: 'Pago aprobado' }]);
});
test('строка начального остатка — не операция, выписка без операций узнаётся', async () => {
  const head = 'Date,Type,Description,Memo,Amount,Balance\n2026-11-01,,Opening balance,,,$50.00\n';
  const { parts, bad, table } = await read(`${head}15/11/26,ACH,ACME LLC,Invoice 7,"$1,000.00","$1,050.00"\n18/11/26,Blockchain,TAaa...BBbb on tron,,-$600.00,$450.00\n`);
  assert.deepEqual([bad, parts.map(brief)], [0, [['', 50, 450, 0, [1000, -600]]]]);
  assert.ok(F.sure(table, { parts, bad })); assert.ok(!F.isEmpty(table, { parts, bad }));
  // Строка пропала: остаток из первой строки это покажет
  assert.equal((await read(`${head}18/11/26,Blockchain,TAaa...BBbb on tron,,-$600.00,$450.00\n`)).parts[0].off, -1000);
  const none = await read(head); assert.ok(F.isEmpty(none.table, none));
  assert.deepEqual(F.fromPaper({ rows: [], balances: [{ currency: 'USD', opening: 0, closing: 0 }] }), { bad: 0, parts: [] });
  assert.throws(() => F.fromPaper({ rows: [], balances: [{ currency: 'USD', opening: 5, closing: 0 }] }), /не нашлось/);
});
test('номера в столбце Reference — не описание, одинаковая валюта к описанию не добавляется', async () => {
  const row = (i, kind, unit) => `2026-12-${10 + i}T10:00:00.000-03:00,${1000 + i},${kind},-${100 + i}.00,${unit},48d7fcf1-24fd-4b6b-b612-${100000 + i},ARS`;
  const text = `APPROVAL DATE,SOURCE ID,TRANSACTION TYPE,SETTLEMENT NET AMOUNT,SUB UNIT,EXTERNAL REFERENCE,SETTLEMENT CURRENCY,TRANSACTION CURRENCY\n${Array.from({ length: 20 }, (_, i) => `${row(i, i === 3 ? 'PAYOUTS' : 'Approved payment', i === 3 ? '' : 'QR Code')},ARS`).join('\n')}`;
  const { parts } = await read(text);
  assert.deepEqual([parts[0].currency, parts[0].lines.length], ['ARS', 20]); assert.deepEqual([...new Set(parts[0].lines.map((l) => l.text))].sort(), ['Approved payment, QR Code', 'PAYOUTS']);
});
