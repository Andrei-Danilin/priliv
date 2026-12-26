import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { put, emptyState } from '../js/domain.js'; import { snapshot } from '../js/snapshot.js'; import { runModule } from '../js/modules.js'; import { makePdf, readFont, wrap } from '../js/pdf.js';
import module from '../modules/year-report/module.js'; import { yearReport, reportDoc, reportCsv, LANGS } from '../modules/year-report/report.js';

const today = '2026-12-26';
const font = (n) => new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, `../css/fonts/report-${n}.ttf`)));
const fonts = { regular: font('regular'), bold: font('bold') };
const build = (...items) => items.reduce((s, i) => put(s, i, 1), emptyState());
const usd = { id: 'u', type: 'account', name: 'Dollaria', currency: 'USD', opening: 1000 };
const ars = { id: 'a', type: 'account', name: 'Песо', currency: 'ARS', opening: 500000 };
const bank = { id: 'b1', type: 'service', name: 'Банк', kind: 'bank', country: 'US' };
const inc = (id, date, amount, o = {}) => ({ id, type: 'tx', kind: 'income', date, accountId: 'u', amount, ...o });
const law = (o) => ({ id: 'l1', type: 'law', kind: 'declaration', name: 'Годовая', country: 'US', scope: 'income', due: [{ year: 2026, date: '2027-06-15' }, { year: 2025, date: '2026-06-15' }], ...o });
const many = (n = 2) => build(usd, law({ country: 'BR', scope: 'all', currency: 'BRL' }),
  ...Array.from({ length: n }, (_, i) => inc(`i${String(i).padStart(3, '0')}`, '2026-03-01', 1234.5, { withheld: 10, note: i ? `Оплата ${i}` : '=Договор, "А"', origin: 'contract', proof: 'папка', declarationIds: ['l1'], ...(i !== 1 && { taxRates: { BRL: 5.4321 } }) })));
const report = (n) => yearReport(many(n), 'l1', 2026, today);
const text = (pdf) => new TextDecoder('latin1').decode(pdf);

test('отчёт за год: удержанный налог, свой курс, неполный итог', () => {
  const s = build({ ...usd, serviceId: 'b1' }, ars, bank, law({ currency: 'BRL', scope: 'all' }),
    inc('i2', '2026-05-01', 90, { declarationIds: ['l1'], withheld: 10, taxRates: { BRL: 5 }, origin: 'contract', proof: 'папка' }), inc('i1', '2026-03-01', 200, { declarationIds: ['l1'], taxRates: { EUR: 9 } }),
    inc('i3', '2026-06-01', 1000, { accountId: 'a', declarationIds: ['l1'], taxRates: { BRL: 0.01 } }), inc('i4', '2026-07-01', 5), inc('i5', '2025-07-01', 5, { declarationIds: ['l1'] }));
  const r = yearReport(s, 'l1', 2026, today);
  assert.deepEqual(r.rows.map((x) => [x.tx.id, x.currency, x.gross, x.rate, x.converted]), [['i1', 'USD', 200, null, null], ['i2', 'USD', 100, 5, 500], ['i3', 'ARS', 1000, 0.01, 10]]);
  assert.deepEqual(r.sums, { USD: { gross: 300, withheld: 10 }, ARS: { gross: 1000, withheld: 0 } });
  assert.deepEqual([r.total, r.totalWithheld, r.noRate], [510, 50, 1]); assert.equal(r.rows[1].country, 'US'); assert.equal(r.rows[2].country, undefined);
  // остатки: на конец года, а в текущем году — на сегодня
  assert.equal(r.balancesOn, today); assert.deepEqual(r.accounts.map((a) => [a.name, a.balance, a.country]), [['Dollaria', 1300, 'US'], ['Песо', 501000, undefined]]);
  assert.equal(yearReport(s, 'l1', 2025, today).balancesOn, '2025-12-31');
});
test('отчёт за год: своя валюта, без валюты декларации, только доходы', () => {
  const one = (o) => yearReport(build(usd, law(o), inc('i', '2026-03-01', 7, { declarationIds: ['l1'] })), 'l1', 2026, today);
  assert.deepEqual([one({ currency: 'USD' }).rows[0].rate, one({ currency: 'USD' }).total], [1, 7]);
  const none = one({}); assert.deepEqual([none.currency, none.total, none.noRate, none.accounts], [null, null, 0, null]);
  assert.equal(yearReport(build(usd), 'l1', 2026, today), null); assert.equal(yearReport(build(usd), 'u', 2026, today), null);
});
test('содержание отчёта на всех языках, все подписи заполнены', () => {
  for (const [lang] of LANGS) {
    const doc = reportDoc(report(), { lang, today, person: 'Ann' });
    assert.doesNotMatch(JSON.stringify(doc.blocks), /undefined|null|NaN/, lang); assert.match(JSON.stringify(doc.blocks), /Ann/);
    const { cols, rows } = doc.blocks.find((b) => b.table).table; for (const r of rows) assert.equal(r.length, cols.length);
  }
  const en = JSON.stringify(reportDoc(report(), { lang: 'en', today })); assert.match(en, /1,244\.50 USD/); assert.match(en, /not included in the total: 1/); assert.match(en, /Brazil/);
});
test('таблица отчёта: точные числа, формула не выполнится', () => {
  const [, a, b] = reportCsv(report(), { lang: 'en' }).split('\n');
  assert.equal(a, `2026-03-01,"'=Договор, ""А""",Contract,Dollaria,,USD,1244.5,10,5.4321,6760.24845,папка`); assert.match(b, /1244\.5,10,,,папка$/);
});
test('PDF: таблица ссылок верна, страницы по числу строк', async () => {
  const one = text(await makePdf(reportDoc(report(), { lang: 'ru', today }), fonts));
  assert.match(one, /^%PDF-1\.7/); assert.match(one, /%%EOF\n$/);
  const start = Number(one.match(/startxref\n(\d+)/)[1]); assert.equal(one.slice(start, start + 4), 'xref');
  one.slice(start).match(/\d{10} 00000 n/g).forEach((l, i) => assert.ok(one.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `объект ${i + 1}`));
  assert.match(text(await makePdf(reportDoc(report(120), { lang: 'es', today }), fonts)), /\/Count [4-9]/);
});
test('перенос строк: слова, длинное слово, знаки кириллицы в шрифте', () => {
  const f = readFont(fonts.regular);
  for (const c of 'Ёжик ñ € ₽ — « » №') assert.ok(f.glyphs.has(c.codePointAt(0)), c);
  assert.deepEqual(wrap(f, 'раз два три', 10, 45), ['раз два', 'три']); assert.equal(wrap(f, 'ы'.repeat(50), 10, 60).join(''), 'ы'.repeat(50)); assert.deepEqual(wrap(f, '', 10, 60), ['']);
});
test('модуль: параметры из снимка, PDF и таблица через оболочку, имя не сохраняется', async () => {
  const state = many();
  const fields = module.options(snapshot(state, { today, reads: module.reads, priv: true }));
  assert.deepEqual(fields.map((f) => [f.name, f.value]), [['law', 'l1'], ['year', '2026'], ['lang', 'ru'], ['person', undefined]]);
  assert.deepEqual(fields[1].options.map(([y]) => y), ['2026', '2025']);
  const out = await runModule(module, state, today, { law: 'l1', year: '2026', lang: 'en', person: ' Ann ' }, async () => fonts);
  assert.deepEqual(out.files.map((f) => [f.name, f.type, f.label]), [['priliv-2026-en.pdf', 'application/pdf', 'Скачать PDF'], ['priliv-2026-en.csv', 'text/csv', 'Скачать таблицу CSV']]);
  assert.match(text(out.files[0].content), /^%PDF-1\.7/); assert.match(out.files[1].content, /^\ufeffDate,/);
  assert.match(out.notes[0], /Годовая: 2 дохода, итого 6[\s ]760,25 BRL/); assert.match(out.notes[1], /Без курса.*1 мар Оплата 1/);
  assert.doesNotMatch(JSON.stringify(state), /Ann/);
  await assert.rejects(runModule(module, build(usd), today, { law: '', year: '2026' }, async () => fonts), /Сначала добавь декларацию/);
});
