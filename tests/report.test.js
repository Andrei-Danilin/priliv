import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { put, emptyState, yearReport } from '../js/domain.js'; import { reportDoc, reportCsv, LANGS } from '../js/report.js'; import { makePdf, readFont, wrap } from '../js/pdf.js';
const font = (n) => new Uint8Array(fs.readFileSync(path.join(import.meta.dirname, `../css/fonts/report-${n}.ttf`)));
const fonts = { regular: font('regular'), bold: font('bold') };
const state = (n = 2) => [{ id: 'u', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 }, { id: 'l', type: 'law', kind: 'declaration', name: 'Годовая', country: 'BR', scope: 'all', currency: 'BRL', due: [{ year: 2026, date: '2027-04-30' }] },
  ...Array.from({ length: n }, (_, i) => ({ id: `i${String(i).padStart(3, '0')}`, type: 'tx', kind: 'income', date: '2026-03-01', accountId: 'u', amount: 1234.5, withheld: 10, note: i ? `Оплата ${i}` : '=Договор, "А"', origin: 'contract', proof: 'папка', declarationIds: ['l'], ...(i !== 1 && { taxRates: { BRL: 5.4321 } }) }))].reduce((s, i) => put(s, i, 1), emptyState());
const report = (n) => yearReport(state(n), 'l', 2026, '2026-12-26');
const text = (pdf) => new TextDecoder('latin1').decode(pdf);

test('содержание отчёта на всех языках, все подписи заполнены', () => {
  for (const [lang] of LANGS) {
    const doc = reportDoc(report(), { lang, today: '2026-12-26', person: 'Ann' });
    assert.doesNotMatch(JSON.stringify(doc.blocks), /undefined|null|NaN/, lang); assert.match(JSON.stringify(doc.blocks), /Ann/);
    const { cols, rows } = doc.blocks.find((b) => b.table).table; for (const r of rows) assert.equal(r.length, cols.length);
  }
  const en = JSON.stringify(reportDoc(report(), { lang: 'en', today: '2026-12-26' })); assert.match(en, /1,244\.50 USD/); assert.match(en, /not included in the total: 1/); assert.match(en, /Brazil/);
});
test('таблица отчёта: точные числа, формула не выполнится', () => {
  const [, a, b] = reportCsv(report(), { lang: 'en' }).split('\n');
  assert.equal(a, `2026-03-01,"'=Договор, ""А""",Contract,Счёт,,USD,1244.5,10,5.4321,6760.24845,папка`); assert.match(b, /1244\.5,10,,,папка$/);
});
test('PDF: таблица ссылок верна, страницы по числу строк', async () => {
  const one = text(await makePdf(reportDoc(report(), { lang: 'ru', today: '2026-12-26' }), fonts));
  assert.match(one, /^%PDF-1\.7/); assert.match(one, /%%EOF\n$/);
  const start = Number(one.match(/startxref\n(\d+)/)[1]); assert.equal(one.slice(start, start + 4), 'xref');
  one.slice(start).match(/\d{10} 00000 n/g).forEach((l, i) => assert.ok(one.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `объект ${i + 1}`));
  assert.match(text(await makePdf(reportDoc(report(120), { lang: 'es', today: '2026-12-26' }), fonts)), /\/Count [4-9]/);
});
test('перенос строк: слова, длинное слово, знаки кириллицы в шрифте', () => {
  const f = readFont(fonts.regular);
  for (const c of 'Ёжик ñ € ₽ — « » №') assert.ok(f.glyphs.has(c.codePointAt(0)), c);
  assert.deepEqual(wrap(f, 'раз два три', 10, 45), ['раз два', 'три']); assert.equal(wrap(f, 'ы'.repeat(50), 10, 60).join(''), 'ы'.repeat(50)); assert.deepEqual(wrap(f, '', 10, 60), ['']);
});
