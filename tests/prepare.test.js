import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { guide, context, verify, RULES } from '../js/prepare.js';
import { TERMS, comparePairs } from '../js/gemini.js';
import { FORMAT, prepare } from '../js/changes.js';
import { TYPES } from '../js/schema.js';
import * as D from '../js/domain.js';
import { SKILL, skillDoc } from '../tools/build-skill.mjs';
import { report } from '../tools/check-prepared.mjs';

test('инструкция одна: скил собран из неё, Gemini получает те же правила', () => {
  assert.equal(fs.readFileSync(SKILL, 'utf8'), skillDoc(), 'выполни npm run skill'); assert.ok(skillDoc().includes(guide()));
  for (const r of RULES) { assert.ok(guide().includes(r)); assert.ok(TERMS.prompt.includes(r)); }
});
test('инструкция знает нужные поля, скрытых и чужих в ней нет', () => {
  const text = guide(); for (const t of ['term', 'doc', 'route', 'law', 'note', 'service']) for (const [k, f] of Object.entries(TYPES[t].fields)) if (!f.owner && !f.private) assert.ok(text.includes(`\`${k}\``), `${t}.${k}`);
  assert.doesNotMatch(text, /`(residencies|original|confirmed|hash)`/);
});
test('пример из инструкции проходит проверку приложения', () => {
  const file = JSON.parse(guide().match(/```json\n([\s\S]*?)\n```/)[1]); assert.equal(file.format, FORMAT);
  const s = D.put(D.emptyState(), { id: 'id сервиса', type: 'service', name: 'X', kind: 'wallet' }, 1); assert.deepEqual(prepare(s, file).flatMap((r) => r.errors), []);
});
test('в приложенных данных только названия, без остатков и личного', () => {
  const s = [{ id: 's', type: 'service', name: 'Б', kind: 'bank', country: 'ZZ', residencies: ['QQ'] }, { id: 'a', type: 'account', name: 'С', currency: 'USD', opening: 777, serviceId: 's', proof: 'СЕКРЕТ' }].reduce((x, i) => D.put(x, i, 1), D.emptyState());
  const text = guide(context(s, '2026-12-26')); assert.match(text, /"id":"a"/); assert.doesNotMatch(text, /777|СЕКРЕТ|QQ/);
});
test('сверка с документом: выдуманная цитата, не та страница, пропущенное число', () => {
  const pages = ['General terms\nSupport answers in 5 days', 'Withdrawal  fee is\n1.5% of the amount\nMinimum “USD 3”'];
  const set = (page, quote) => ({ type: 'term', set: { page, quote } });
  const { wrong, missed } = verify(pages, { changes: [set(2, 'withdrawal fee is 1.5% of the amount'), set(1, 'Minimum "USD 3"'), set(2, 'fee is 2%')] });
  assert.deepEqual(wrong, [{ index: 1, text: 'цитата на странице 2, а не 1' }, { index: 2, text: 'такой цитаты в документе нет' }]); assert.deepEqual(missed, [{ page: 1, text: 'support answers in 5 days' }]);
});
test('программа проверки: ошибки полей отдельно от ссылок на записи владельца', () => {
  const r = report(JSON.stringify({ format: FORMAT, v: 1, changes: [{ type: 'doc', id: 'd', set: { kind: 'terms', name: 'У', serviceId: 'чужой', date: '2026-01-01' } }, { type: 'term', set: { kind: 'limit', serviceId: 'чужой', docId: 'd', value: 5, unit: 'sum', page: 1, quote: 'Limit 5' } }] }), 'Limit 5 USD', '2026-12-26');
  assert.match(r.errors.join(), /Валюта: не заполнено/); assert.equal(r.links.length, 2); assert.equal(r.missed.length, 0);
});
test('ответ о парах: несуществующие номера и вердикты отбрасываются', () => {
  const p = (o) => ({ new: 1, with: 'old', n: 0, verdict: 'conflict', why: 'Разный срок', ...o });
  assert.deepEqual(comparePairs({ pairs: [p(), p({ n: 9 }), p({ new: 7 }), p({ verdict: 'x' }), p({ with: 'new', n: 1 }), null] }, [{ n: 1 }], [{ n: 0 }]), [{ new: 1, with: 'old', n: 0, text: 'Противоречие: Разный срок' }]);
  assert.deepEqual(comparePairs(null, [], []), []);
});
