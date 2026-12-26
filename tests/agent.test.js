import test from 'node:test';
import assert from 'node:assert/strict';
import { forAgent } from '../js/agent.js';
import { prepare, FORMAT } from '../js/changes.js';
import * as D from '../js/domain.js';

const today = '2026-12-26';
const state = [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 10, proof: 'СЕКРЕТ1', future: 'СЕКРЕТ2' }, { id: 's', type: 'status', kind: 'citizenship', country: 'ZZ' },
  { id: 'x', type: 'tx', kind: 'expense', date: today, accountId: 'a', amount: 4, category: 'Еда' }, { id: 'g', type: 'log', title: 'СЕКРЕТ3', date: today, changes: [] }].reduce((s, i) => D.put(s, i, 5), D.emptyState());

test('личное, журнал и незнакомые поля не попадают в выгрузку без разрешения', () => {
  const out = forAgent(D.remove(state, 'x'), { today }); const text = JSON.stringify(out);
  assert.doesNotMatch(text, /СЕКРЕТ|"ZZ"/); assert.deepEqual(out.items.map((i) => i.id), ['a']);
  assert.ok(out.hidden.includes('status') && out.hidden.includes('account.proof')); assert.ok(!out.fields.status && !out.fields.account.fields.proof);
});
test('с разрешением личное видно, журнал и незнакомые поля всё равно нет', () => {
  const out = forAgent(state, { today, priv: true }); const text = JSON.stringify(out);
  assert.match(text, /СЕКРЕТ1/); assert.match(text, /"ZZ"/); assert.doesNotMatch(text, /СЕКРЕТ[23]/); assert.deepEqual(out.hidden, []); assert.equal(out.balances.a, 6);
});
test('правка по выгрузке проходит проверку', () => {
  const x = forAgent(state, { today }).items.find((i) => i.id === 'x');
  assert.deepEqual(prepare(state, { format: FORMAT, v: 1, changes: [{ id: x.id, base: x.updatedAt, set: { note: 'Кофе' } }] })[0].errors, []);
});
