// Claude API владельца: как отправить запрос и прочитать ответ. Задачи — в tasks.js, выбор сервиса и ход разговора — в ai.js. Без DOM.
import { toB64 } from './crypto.js';

const API = 'https://api.anthropic.com/v1/messages';
const MAX_TOKENS = 64000; // вместе с размышлениями модели
const START = 300000; // мс до начала ответа: сюда входит отправка файла по медленной сети
const SILENCE = 90000; // мс тишины посреди ответа; пока модель думает, сервер присылает ping
const CUT = ['max_tokens', 'model_context_window_exceeded']; // ответ оборван на полуслове
const PAUSES = 3; // сколько раз продолжить чтение страниц, если сервер прервался
const [SEARCHES, PAGES, PAGE] = [3, 5, 10000]; // пределы одной проверки: запросов в поиск, попыток открыть страницу (неудачные тоже считаются) и токенов с каждой. От них зависит цена
const fail = (message) => new Error(message);

const explain = (status, body) => {
  const { type, message = '' } = body?.error ?? {};
  if (status === 402 || type === 'billing_error' || /credit balance/i.test(message)) return 'Деньги на Claude API кончились. Дождись новых кредитов, пополни счёт или выбери Gemini в настройках';
  if (/usage limits/i.test(message)) return 'Достигнут лимит расходов, который ты поставил в Claude Console. Подними его или выбери Gemini в настройках';
  if (/web (search|fetch)/i.test(message) && /not enabled|disabled/i.test(message)) return 'В Claude Console выключен поиск в интернете. Включи его: Settings → Capabilities';
  if (/CORS/.test(message)) return 'В этой организации Claude Console запрещены запросы из браузера';
  if (status === 401) return 'Claude не принял ключ. Проверь его в настройках и срок действия в Claude Console';
  if (status === 403) return 'У ключа нет доступа к Claude API, или Claude не работает в этой стране';
  if (status === 404) return 'Такой модели Claude нет. Проверь её название в настройках';
  if (status === 413) return 'Файл слишком большой для Claude. Раздели его на части';
  if (status === 429 || type === 'rate_limit_error') return 'Слишком много запросов к Claude. Попробуй через минуту';
  return status >= 500 || status === 200 ? 'Claude сейчас не отвечает. Попробуй позже' : `Claude не принял запрос (${status})`;
};

/** Событие потока → блоки ответа. Блоки собираются целиком: их надо вернуть модели без изменений. */
const collect = (out, e) => {
  const b = out.blocks[e.index];
  if (e.type === 'error') throw fail(explain(200, e));
  if (e.type === 'content_block_start') out.blocks[e.index] = { ...e.content_block };
  if (e.type === 'content_block_delta' && b) {
    const d = e.delta;
    if (d.type === 'text_delta') b.text += d.text;
    if (d.type === 'thinking_delta') b.thinking += d.thinking;
    if (d.type === 'citations_delta') (b.citations ??= []).push(d.citation);
    if (d.type === 'signature_delta') b.signature = d.signature;
    if (d.type === 'input_json_delta') out.json[e.index] = (out.json[e.index] ?? '') + d.partial_json;
  }
  if (e.type === 'message_delta') out.stop = e.delta.stop_reason ?? out.stop;
  if (e.type === 'message_stop') out.done = true;
};
/** Ответ идёт потоком: длинный документ читается минутами, а iPhone обрывает молчащее соединение. */
const read = async (res, alive) => {
  const out = { blocks: [], json: {}, stop: null, done: false };
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let rest = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    alive();
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop();
    for (const l of lines) if (l.startsWith('data:')) collect(out, JSON.parse(l.slice(5)));
  }
  if (!out.done) throw fail('Связь с Claude оборвалась. Попробуй ещё раз и не закрывай приложение, пока он отвечает');
  // Вызов, оборванный на лимите, может не разобраться: ниже такой ответ всё равно отбрасывается по stop
  if (!CUT.includes(out.stop)) for (const [i, s] of Object.entries(out.json)) if (s) out.blocks[i].input = JSON.parse(s);
  return out;
};

const send = async ({ key, model }, request, signal) => {
  const control = new AbortController(); let timer;
  if (signal?.aborted) control.abort();
  signal?.addEventListener('abort', () => control.abort());
  let late = false;
  const wait = (ms) => { clearTimeout(timer); timer = setTimeout(() => { late = true; control.abort(); }, ms); };
  try {
    wait(START);
    const res = await fetch(API, {
      method: 'POST', cache: 'no-store', referrerPolicy: 'strict-origin', signal: control.signal,
      // Последний заголовок разрешает запрос из браузера: ключ здесь не общий, а самого владельца
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21', 'anthropic-dangerous-direct-browser-access': 'true' },
      body: JSON.stringify({ model: model || claude.model, max_tokens: MAX_TOKENS, stream: true, ...request, output_config: { effort: 'medium', ...request.output_config } }),
    });
    if (!res.ok) throw fail(explain(res.status, await res.json().catch(() => null)));
    const { blocks, stop } = await read(res, () => wait(SILENCE));
    if (stop === 'refusal') throw fail('Claude отказался отвечать на этот запрос');
    return { blocks, stop, cut: CUT.includes(stop) };
  } catch (e) {
    if (late) throw fail('Claude перестал отвечать. Попробуй ещё раз');
    if (e instanceof TypeError || e.name === 'AbortError') throw fail('Нет связи с Claude');
    if (e instanceof SyntaxError) throw fail('Claude ответил не по форме. Попробуй ещё раз');
    throw e;
  } finally { clearTimeout(timer); control.abort(); } // после ошибки остаток ответа не нужен, а он платный
};

/** Claude требует закрытые объекты, а null рядом с enum — отдельной веткой. */
const strict = ({ enum: options, description, ...s }) => {
  if (options?.includes(null)) return { description, anyOf: [{ type: 'string', enum: options.filter((x) => x !== null) }, { type: 'null' }] };
  return {
    ...s, ...(description && { description }), ...(options && { enum: options }), ...(s.items && { items: strict(s.items) }),
    ...(s.properties && { properties: Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, strict(v)])), additionalProperties: false }),
  };
};
const textOf = (blocks) => blocks.filter((b) => b.type === 'text').map((b) => b.text);
/** Страница открывается только с того сайта, на который ведёт ссылка. direct — без запуска кода на стороне Anthropic. */
const pageTool = (url) => ({ type: 'web_fetch_20260318', name: 'web_fetch', max_uses: 2, max_content_tokens: 50000, allowed_domains: [new URL(url).hostname], allowed_callers: ['direct'] });
/** Поиск и чтение найденного. Сайт указан — ничего, кроме него и его поддоменов, агент не увидит. */
const webTools = (site) => ['web_search', 'web_fetch'].map((name) => ({
  type: `${name}_20260318`, name, allowed_callers: ['direct'], ...(name === 'web_search' ? { max_uses: SEARCHES } : { max_uses: PAGES, max_content_tokens: PAGE }), ...(site && { allowed_domains: [site] }),
}));
/** Один запрос с ответом по схеме. После каждой страницы сервер отправляет модели всё накопленное заново, кэш делает это дешевле. Возвращает текст ответа и все блоки, в том числе страницы, которые открыл сервер. */
const solve = async (own, content, schema, tools, long, signal) => {
  const messages = [{ role: 'user', content }]; const all = [];
  for (let i = 0; i < PAUSES; i++) {
    const { blocks, stop, cut } = await send(own, { messages, ...(tools && { tools, cache_control: { type: 'ephemeral' } }), output_config: { format: { type: 'json_schema', schema: strict(schema) } } }, signal);
    if (cut) throw fail(long);
    all.push(...blocks);
    if (stop !== 'pause_turn') return { text: stop === 'end_turn' ? textOf(blocks).at(-1) : '', blocks: all };
    messages.push({ role: 'assistant', content: blocks });
  }
  throw fail('Claude не дочитал страницу. Попробуй ещё раз');
};

export const claude = {
  name: 'Claude', owner: 'Anthropic', model: 'claude-opus-5-6',
  ask: async (own, { prompt, schema }, { bytes, mime, url, text }, signal) => {
    if (mime === 'image/heic') throw fail('Claude не читает HEIC. Сохрани фото как JPG');
    const content = url ? `${prompt}\n\nСсылка: ${url}` : text !== undefined ? `${prompt}\n\n${text}`
      : [{ type: mime === 'application/pdf' ? 'document' : 'image', source: { type: 'base64', media_type: mime, data: toB64(bytes) } }, { type: 'text', text: prompt }];
    return (await solve(own, content, schema, url && [pageTool(url)], 'Документ слишком длинный, ответ оборвался. Раздели файл на части', signal)).text;
  },
  /** Поиск в интернете: ответ, запросы, которые ушли в поиск, и открытые страницы { url, text } и refused — коды отказов по тем, что не открылись. У PDF текста нет. */
  search: async (own, { prompt, schema }, site, signal) => {
    const { text, blocks } = await solve(own, prompt, schema, webTools(site), 'Условий слишком много, ответ оборвался. Уточни тариф', signal);
    const opened = blocks.filter((b) => b.type === 'web_fetch_tool_result').map((b) => b.content);
    return { text, queries: blocks.filter((b) => b.type === 'server_tool_use' && b.name === 'web_search').map((b) => b.input?.query).filter(Boolean),
      pages: opened.filter((c) => c?.type === 'web_fetch_result').map(({ url, content }) => ({ url, text: content?.source?.type === 'text' ? content.source.data : '' })),
      refused: opened.flatMap((c) => c?.error_code ?? []) };
  },
  question: (text) => ({ role: 'user', content: text }),
  isQuestion: (step) => step.role === 'user' && typeof step.content === 'string',
  /** Мысли модели годятся только для разговора, который не меняли. Старые вопросы из него выпадают, поэтому из прежних ответов мысли убираем. */
  past: (steps) => steps.map((s) => (s.role === 'assistant' ? { ...s, content: s.content.filter((b) => !b.type.endsWith('thinking')) } : s)),
  turn: async (own, { rules, tools }, steps, signal) => {
    const { blocks, stop, cut } = await send(own, { system: rules, tools: tools.map(({ name, description, parameters }) => ({ name, description, input_schema: parameters })), messages: steps }, signal);
    return { added: [{ role: 'assistant', content: blocks }], cut, text: textOf(blocks).join('\n'), calls: stop === 'tool_use' ? blocks.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input })) : [] };
  },
  results: (list) => [{ role: 'user', content: list.map(({ id, data }) => ({ type: 'tool_result', tool_use_id: id, content: JSON.stringify(data) })) }],
};
