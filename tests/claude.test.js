import test from 'node:test'; import assert from 'node:assert/strict';
import { askAi, canSearch, chatAi, readAi, searchAi, serviceOf, withKey, withoutKey } from '../js/ai.js';
import { TERMS, STATEMENT, tariffTask, compareTask, fromPages, planTask, webTask } from '../js/tasks.js';
import { TOOLS } from '../js/ask.js';

const ai = { use: 'claude', claude: { key: 'КЛЮЧ' } };
const file = { bytes: new Uint8Array([1, 2]), mime: 'application/pdf' };
/** Поток событий, как его присылает API. size — сколько байт в одном куске: кириллица и строки рвутся посередине. */
const stream = (blocks, stop = 'end_turn', { size = 7, end = true } = {}) => {
  const events = [{ type: 'message_start', message: {} }, { type: 'ping' }, ...blocks.flatMap((b, index) => {
    const start = { type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '', signature: '' } : b.type === 'tool_use' ? { ...b, input: {} } : b };
    const part = b.type === 'text' ? [b.text.slice(0, 3), b.text.slice(3)].map((text) => ({ type: 'text_delta', text })) : b.type === 'thinking' ? [{ type: 'signature_delta', signature: b.signature }]
      : b.type === 'tool_use' ? [JSON.stringify(b.input).slice(0, 4), JSON.stringify(b.input).slice(4)].map((partial_json) => ({ type: 'input_json_delta', partial_json })) : [];
    return [start, ...part.map((delta) => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }];
  }), { type: 'message_delta', delta: { stop_reason: stop } }, ...(end ? [{ type: 'message_stop' }] : [])];
  const bytes = new TextEncoder().encode(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(''));
  return new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += size) c.enqueue(bytes.slice(i, i + size)); c.close(); } }));
};
const error = (status, type, message = '') => new Response(JSON.stringify({ type: 'error', error: { type, message } }), { status });
const mock = async (replies, run) => {
  const real = globalThis.fetch; const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, headers: init.headers, body: JSON.parse(init.body) }); const r = replies[Math.min(calls.length, replies.length) - 1]; if (r instanceof Error) throw r; return typeof r === 'function' ? r() : r.clone(); };
  try { return [await run(), calls]; } finally { globalThis.fetch = real; }
};
const text = (t) => ({ type: 'text', text: t });
const thought = { type: 'thinking', thinking: '', signature: 'подпись' };
const use = (id = 't1', input = { kind: 'expense' }) => ({ type: 'tool_use', id, name: 'operations', input });

test('документ: ключ в заголовке, файл внутри, ответ собирается из кусков', async () => {
  const [got, [{ url, headers, body }]] = await mock([stream([thought, text('{"terms":[],"name":"Тарифы"}')])], () => askAi(ai, TERMS, file));
  assert.deepEqual(got, { terms: [], name: 'Тарифы' }); assert.equal(url, 'https://api.anthropic.com/v1/messages'); assert.equal(headers['x-api-key'], 'КЛЮЧ'); assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true'); assert.ok(!JSON.stringify(body).includes('КЛЮЧ'));
  assert.equal(body.model, 'claude-opus-5-6'); assert.equal(body.stream, true); assert.equal(body.tools, undefined); assert.equal(body.output_config.effort, 'medium');
  assert.deepEqual(body.messages[0].content[0], { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'AQI=' } });
  const [, [photo]] = await mock([stream([text('{}')])], () => askAi(ai, STATEMENT, { ...file, mime: 'image/jpeg' })); assert.equal(photo.body.messages[0].content[0].type, 'image');
});
test('схемы задач в том виде, который принимает Claude', async () => {
  for (const task of [TERMS, STATEMENT, tariffTask({ from: 'USD', to: 'ARS' }), compareTask([], []), planTask('expense'), planTask('paid'), planTask('received'), planTask('transfer'), webTask({ name: 'Музыка' }, 'expense'), webTask({ name: 'Банк' })]) {
    const [, [{ body }]] = await mock([stream([text('{}')])], () => askAi(ai, task, { text: '' }));
    const walk = (s) => {
      if (s.properties) { assert.equal(s.additionalProperties, false); assert.deepEqual(s.required, Object.keys(s.properties)); Object.values(s.properties).forEach(walk); }
      if (s.items) walk(s.items);
      if (s.anyOf) { assert.equal(s.type, undefined); s.anyOf.forEach(walk); }
      assert.ok(!s.enum?.includes(null));
    };
    walk(body.output_config.format.schema);
  }
  assert.ok(TERMS.schema.properties.terms.items.properties.unit.enum.includes(null)); // сама задача не изменилась
});
test('тариф по ссылке: открывается только этот сайт, прерванное чтение продолжается', async () => {
  const task = tariffTask({ name: 'USDT', network: 'Solana', from: 'USDT', to: 'ARS' });
  const fetched = { type: 'server_tool_use', id: 's', name: 'web_fetch', input: {} };
  const [got, calls] = await mock([stream([fetched], 'pause_turn'), stream([text('{"found":false}')])], () => askAi(ai, task, { url: 'https://example.com/fees?x=1' }));
  assert.deepEqual(got, { found: false }); assert.equal(calls.length, 2); assert.deepEqual(calls[0].body.tools[0].allowed_domains, ['example.com']); assert.deepEqual(calls[0].body.tools[0].allowed_callers, ['direct']);
  assert.match(calls[0].body.messages[0].content, /Solana[\s\S]*https:\/\/example\.com\/fees\?x=1/); assert.deepEqual(calls[1].body.messages.at(-1), { role: 'assistant', content: [fetched] });
  await assert.rejects(mock([() => stream([fetched], 'pause_turn')], () => askAi(ai, task, { url: 'https://example.com/' })), /не дочитал/);
});
const page = (url, data, type = 'text') => ({ type: 'web_fetch_tool_result', tool_use_id: 'f', content: { type: 'web_fetch_result', url, content: { type: 'document', source: { type, data } } } });
test('поиск в интернете: уходит только написанное, источником бывает лишь открытая страница', async () => {
  const look = { type: 'server_tool_use', id: 's', name: 'web_search', input: { query: 'Музыка цена' } };
  const terms = [{ kind: 'other', quote: 'Renews  automatically', url: 'https://music.example/terms/#a' }, { kind: 'other', quote: 'x', url: 'https://other.example' }];
  const answer = { found: true, terms, plan: { amount: 5, currency: 'USD', quote: 'costs $5', url: 'https://music.example/terms' } };
  const [res, calls] = await mock([stream([look, page('https://music.example/terms', 'It costs $5. Renews automatically')], 'pause_turn'), stream([page('https://music.example/a.pdf', 'AQI=', 'base64'), text(JSON.stringify(answer))])],
    () => searchAi(ai, webTask({ name: 'Музыка', detail: 'семейный', site: 'music.example' }, 'expense'), 'music.example'));
  assert.deepEqual(res.queries, ['Музыка цена']); assert.deepEqual(res.pages, [{ url: 'https://music.example/terms', text: 'It costs $5. Renews automatically' }, { url: 'https://music.example/a.pdf', text: '' }]);
  const { tools, messages } = calls[0].body; assert.deepEqual(tools.map((t) => [t.name, t.allowed_domains, t.allowed_callers]), [['web_search', ['music.example'], ['direct']], ['web_fetch', ['music.example'], ['direct']]]); assert.ok(tools.every((t) => t.max_uses > 0)); assert.deepEqual(calls[0].body.cache_control, { type: 'ephemeral' }); assert.match(messages[0].content, /«Музыка» \(семейный\) на сайте https:\/\/music\.example\//); // адрес в запросе разрешает открыть главную страницу
  const got = fromPages(res.got, res.pages); assert.equal(got.lost, 1); assert.deepEqual(got.terms.map((t) => t.url), ['https://music.example/terms']); assert.equal(got.plan.amount, 5);
  assert.equal(fromPages({ ...answer, plan: { ...answer.plan, quote: 'costs $4' } }, res.pages).plan, null); // цены на странице нет — в форму она не попадёт
  for (const bad of [{ found: false, terms }, { found: true, terms: [terms[1]] }, null]) assert.throws(() => fromPages(bad, res.pages), /не нашлось/);
  // сайт не пустил: причина видна, а не «условий нет»
  const [shut] = await mock([stream([{ type: 'web_fetch_tool_result', tool_use_id: 'f', content: { type: 'web_fetch_tool_result_error', error_code: 'url_not_allowed' } }, text('{"found":false}')])], () => searchAi(ai, webTask({ name: 'Банк' }), ''));
  assert.deepEqual([shut.pages, shut.refused], [[], ['url_not_allowed']]); assert.throws(() => fromPages(shut.got, shut.pages, shut.refused), /не пускает агента/); assert.deepEqual(res.refused, []);
  const [, [free]] = await mock([stream([text('{}')])], () => searchAi(ai, webTask({ name: 'Банк' }), '')); assert.ok(free.body.tools.every((t) => !('allowed_domains' in t)));
  assert.ok(canSearch(ai)); assert.ok(!canSearch({ use: 'gemini', gemini: { key: 'g' } }));
  await assert.rejects(mock([error(400, 'invalid_request_error', 'Web search is not enabled for this organization.')], () => searchAi(ai, webTask({ name: 'Банк' }), '')), /выключен поиск/);
});
test('понятные ошибки, ключа и текста сервера в них нет', async () => {
  const bad = [[error(401, 'authentication_error', 'invalid КЛЮЧ'), /не принял ключ/], [error(401, 'authentication_error', 'CORS requests are not allowed for this Organization'), /запрещены запросы из браузера/],
    [error(400, 'invalid_request_error', 'Your credit balance is too low to access the Anthropic API.'), /Деньги на Claude API кончились/], [error(402, 'billing_error'), /кончились/], [error(400, 'invalid_request_error', 'You have reached your specified API usage limits.'), /лимит расходов/],
    [error(400, 'invalid_request_error', 'КЛЮЧ'), /не принял запрос \(400\)/], [error(403, 'permission_error'), /нет доступа/], [error(404, 'not_found_error'), /модели/], [error(413, 'request_too_large'), /слишком большой/], [error(429, 'rate_limit_error'), /Слишком много/], [error(529, 'overloaded_error'), /не отвечает/],
    [new Response('data: {"type":"error","error":{"type":"overloaded_error"}}\n\n'), /не отвечает/], [new TypeError('КЛЮЧ'), /Нет связи/], [stream([text('{')], 'end_turn', { end: false }), /оборвалась/], [stream([text('{"a":')], 'max_tokens'), /слишком длинный/],
    [stream([use()], 'model_context_window_exceeded'), /слишком длинный/], [stream([], 'refusal'), /отказался/], [stream([text('{}')], 'schema_enforcement_failed'), /не по форме/], [stream([text('нет')]), /не по форме/]];
  for (const [reply, re] of bad) await assert.rejects(mock([reply], () => askAi(ai, TERMS, file)), (e) => re.test(e.message) && !e.message.includes('КЛЮЧ'), String(re));
  await assert.rejects(askAi(ai, TERMS, { ...file, mime: 'image/heic' }), /HEIC/);
});

const talk = (replies, o = {}, history = []) => mock(replies, () => chatAi(ai, { rules: 'правила', tools: TOOLS, run: () => ({ total: 5 }), ...o }, history, 'Сколько?'));
test('разговор: запрос к приложению, ответ, продолжение', async () => {
  const [got, calls] = await talk([stream([thought, use('t1'), use('t2', {})], 'tool_use'), stream([thought, text('**Пять**')])]);
  assert.equal(got.text, 'Пять'); assert.equal(calls.length, 2); assert.ok(calls.every(({ body }) => body.system === 'правила' && body.tools.length === TOOLS.length && body.tools.every((t) => t.input_schema.type === 'object' && !t.type)));
  const [q, a, r] = calls[1].body.messages; assert.deepEqual(q, { role: 'user', content: 'Сколько?' }); assert.deepEqual(a, { role: 'assistant', content: [thought, use('t1'), use('t2', {})] }); // мысли внутри вопроса возвращаются без изменений
  assert.deepEqual(r.content.map((x) => [x.tool_use_id, x.content]), [['t1', '{"total":5}'], ['t2', '{"total":5}']]);
  const [next, [second]] = await talk([stream([thought, text('Да')])], {}, got.history);
  assert.equal(second.body.messages.length, 5); assert.ok(!JSON.stringify(second.body.messages).includes('подпись')); // история обрезается, прежние мысли к ней уже не подходят
  let { history } = next; for (let i = 0; i < 8; i++) history = (await talk([stream([use()], 'tool_use'), stream([text('Да')])], {}, history))[0].history;
  assert.equal(history.filter((s) => s.content === 'Сколько?').length, 5); assert.equal(history[0].content, 'Сколько?');
});
test('разговор: лишние запросы, закрытый чат, обрыв, пустой ответ', async () => {
  let runs = 0; const run = () => { runs += 1; return {}; };
  const [got, calls] = await talk([...Array(7).fill(0).map(() => stream([use()], 'tool_use')), stream([text('Записи нет')])], { run });
  assert.equal(got.text, 'Записи нет'); assert.equal(runs, 6); assert.match(calls.at(-1).body.messages.at(-1).content[0].content, /больше нет/);
  runs = 0; const [shut] = await talk([stream([use()], 'tool_use')], { signal: AbortSignal.abort(), run }); assert.equal(shut, null); assert.equal(runs, 0);
  await assert.rejects(talk([stream([use()], 'max_tokens')], { run }), /оборвался/); assert.equal(runs, 0); await assert.rejects(talk([stream([text(' ')])]), /ничего не ответил/);
});
test('ключи: прежний ключ Gemini остаётся, Claude добавляется рядом, после удаления отвечает другой', () => {
  assert.equal(readAi(null), null); assert.equal(serviceOf(null).name, 'Claude');
  const old = readAi({ key: 'g', model: 'm' }); assert.deepEqual(old, { use: 'gemini', gemini: { key: 'g', model: 'm' } }); assert.equal(serviceOf(old).name, 'Gemini'); assert.deepEqual(readAi(old), old);
  const both = withKey(old, 'claude', { key: 'c' }); assert.equal(serviceOf(both).name, 'Claude'); assert.equal(both.gemini.key, 'g'); assert.deepEqual(withKey(null, 'claude', { key: 'c' }), { use: 'claude', claude: { key: 'c' } });
  assert.deepEqual(withoutKey(both, 'claude'), old); assert.equal(withoutKey(both, 'gemini').use, 'claude'); assert.equal(withoutKey(old, 'gemini'), null);
});

test('отмена обрывает запрос, и новый не начинается', async () => {
  for (const service of ['claude', 'gemini']) {
    const real = globalThis.fetch; const control = new AbortController(); let asked = 0; let cut = false;
    globalThis.fetch = (url, { signal }) => { asked += 1; return new Promise((_, no) => { const end = () => { cut = true; no(new DOMException('', 'AbortError')); }; if (signal.aborted) end(); signal.addEventListener('abort', end); }); };
    try { const wait = askAi({ use: service, [service]: { key: 'K' } }, TERMS, file, control.signal); control.abort(); await assert.rejects(wait, /Нет связи/); } finally { globalThis.fetch = real; }
    assert.ok(cut); assert.equal(asked, 1);
  }
});
