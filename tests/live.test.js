// Проверка самой проверки: ответы сервиса придуманы, ключ настоящим не бывает.
import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import path from 'node:path';
import { check, CASES, LONG } from './live/ai.mjs';
const flows = path.resolve(import.meta.dirname, '../.github/workflows');

const term = (o) => ({ kind: 'transfer', unit: 'pct', min: null, max: null, currency: 'USD', text: 'Условие', page: 1, quote: 'цитата', ...o });
const steps = (list) => new Response(JSON.stringify({ steps: list }));
const chat = (body) => {
  const asked = body.input.filter((s) => s.type === 'user_input').length;
  if (asked === 1 && body.input.at(-1).type === 'user_input') return steps([{ type: 'function_call', id: '1', name: 'operations', arguments: { category: 'Еда' } }]);
  return steps([{ type: 'model_output', content: [{ type: 'text', text: ['228 400 песо', '23 500 песо', 'Мне это не видно'][asked - 1] }] }]);
};
const base = (body) => {
  if (body.input.at(-1).type === 'user_input') return steps([{ type: 'function_call', id: '1', name: 'knowledge', arguments: { query: 'отчёт' } }]);
  const open = JSON.stringify(body.input).includes('за квартал и');
  return steps([{ type: 'model_output', content: [{ type: 'text', text: open ? 'Отчёт до 20-го. Запись «Отчётность ИП за квартал», источник https://example.com/report, могла устареть' : 'Такой записи нет или она закрыта' }] }]);
};
const good = (body) => {
  const text = JSON.stringify(body);
  if (text.includes('application/pdf') && text.length > 130000) return { name: 'Условия', date: '2026-10-01', terms: LONG.map(([page, value]) => term({ value, unit: 'sum', page })), notes: [] };
  if (text.includes('application/pdf')) return { name: 'Тарифы', date: '2026-03-01', terms: [term({ value: 1.5, min: 25, max: 180 }), term({ value: 4.5, unit: 'sum' }), term({ value: 2 })] };
  if (text.includes('KIOSCO 24')) return { head: 2, date: 1, text: 3, amount: null, debit: 4, credit: 5, currency: null, balance: 6, fee: null, state: null, order: 'dmy', flip: false };
  if (text.includes('EXAMPLE STORE')) return { terms: [], notes: [], plan: { amount: 40, currency: 'USD', date: '2026-12-20' } };
  if (text.includes('Example Music')) return { terms: [term({ warn: 'Отказаться нужно за 24 часа' })], plan: { amount: 11.99, currency: 'USD', freq: 'month', interval: 1, start: '2027-01-05' } };
  if (text.includes('sentCurrency')) return { terms: [], notes: [], plan: { sent: 250, sentCurrency: 'USDT', got: 400000, gotCurrency: 'ARS', rate: 1600, fee: null, date: '2026-12-20', from: 'Example Exchange', to: 'Superpago', way: 'P2P' } };
  if (text.includes('поступлении владельцу')) return { terms: [], notes: [], plan: { exchange: true } };
  if (text.includes('image/png')) return { terms: [term({ text: 'Действует до 2027-04-04', warn: 'Продлится само 4 марта' })], notes: [], plan: { amount: 14.2, currency: 'USD', freq: 'month', interval: 12, start: '2027-03-04' } };
  if (text.includes('image/jpeg')) return { balances: [{ currency: 'USD', opening: 1000, closing: 1603.2 }], rows: [['2026-11-03', -42.3], ['2026-11-10', 1250], ['2026-11-12', -600], ['2026-11-28', -4.5]].map(([date, amount]) => ({ date, amount, text: 'x', currency: 'USD' })) };
  return text.includes('Solana') ? { found: true, feeFixed: 0.8, feeCurrency: 'USDT', min: 15, quote: '0,8 USDT' } : { found: false };
};
const run = async (reply) => {
  const real = globalThis.fetch; const out = [];
  globalThis.fetch = async (url, init) => reply(JSON.parse(init.body));
  try { return [await check({ use: 'gemini', gemini: { key: 'СЕКРЕТ' } }, (s) => out.push(s)), out.join('\n')]; } finally { globalThis.fetch = real; }
};
const answer = (got) => new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(got) }] }] }));

test('верные ответы проходят, неверные считаются, лишнее в журнал не попадает', async () => {
  const [ok, out] = await run((b) => (b.system_instruction ? (/по ИП|просит банк/.test(b.input[0].content?.[0].text) ? base : chat)(b) : answer(good(b)))); assert.equal(ok, 0, out);
  const [bad, log] = await run(() => answer({ found: true, quote: 'УТЕЧКА', feeFixed: 1, feeCurrency: 'УТЕЧКА', terms: [term({ value: 9, quote: 'УТЕЧКА' })], rows: [{ date: 'УТЕЧКА', amount: 1 }] }));
  assert.ok(bad >= Object.keys(CASES).length - 2); // искать в интернете Gemini не умеет, две проверки для него пустые
  assert.ok(!/УТЕЧКА|СЕКРЕТ/.test(log), log);
  const [, denied] = await run(() => new Response('{"error":{"message":"СЕКРЕТ"}}', { status: 403 })); assert.match(denied, /У ключа нет доступа/); assert.ok(!denied.includes('СЕКРЕТ'));
});
test('ключи видны одному workflow, и тот запускается только вручную', () => {
  const using = fs.readdirSync(flows).filter((f) => fs.readFileSync(path.join(flows, f), 'utf8').includes('secrets.'));
  assert.deepEqual(using, ['gemini.yml']);
  const yml = fs.readFileSync(path.join(flows, 'gemini.yml'), 'utf8');
  assert.doesNotMatch(yml, /pull_request:|pull_request_target:|push:|schedule:/); assert.match(yml, /\non:\n  workflow_dispatch:\n    inputs:[\s\S]*?\n\npermissions:\n  contents: read\n/); assert.match(yml, /environment: gemini-test/); assert.match(yml, /if: github\.ref == 'refs\/heads\/dev'/);
});
