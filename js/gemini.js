// Gemini API владельца: как отправить запрос и прочитать ответ. Задачи — в tasks.js, выбор сервиса и ход разговора — в ai.js. Без DOM.
import { toB64 } from './crypto.js';

const API = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const fail = (message) => new Error(message);

const explain = (status, body) => {
  const e = (Array.isArray(body) ? body[0] : body)?.error;
  const reason = e?.details?.find((d) => d.reason)?.reason;
  if (reason === 'API_KEY_INVALID' || status === 401) return 'Gemini не принял ключ. Проверь его в настройках';
  if (status === 403) return 'У ключа нет доступа к Gemini API или он запрещён для этого сайта';
  if (status === 404) return 'Такой модели Gemini нет. Проверь её название в настройках';
  if (status === 413) return 'Файл слишком большой для Gemini. Раздели его на части';
  if (status === 429) return 'Лимит запросов или денег в Gemini исчерпан. Попробуй позже';
  return status >= 500 ? 'Gemini сейчас не отвечает. Попробуй позже' : `Gemini не принял запрос (${status})`;
};

const send = async ({ key, model }, request, slow, signal) => {
  let res; let body; let late = false;
  const control = new AbortController();
  const timer = setTimeout(() => { late = true; control.abort(); }, 180000);
  if (signal?.aborted) control.abort();
  signal?.addEventListener('abort', () => control.abort());
  try {
    res = await fetch(API, {
      method: 'POST', cache: 'no-store', referrerPolicy: 'strict-origin', signal: control.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ model: model || gemini.model, store: false, ...request }), // store: false — Google не хранит запрос для продолжения разговора
    });
    body = await res.json().catch(() => null);
  } catch { throw fail(late ? `Gemini не ответил за 3 минуты. ${slow}` : 'Нет связи с Gemini'); } finally { clearTimeout(timer); }
  if (!res.ok) throw fail(explain(res.status, body));
  return body;
};
const said = (body) => (body?.steps ?? []).filter((s) => s.type === 'model_output').flatMap((s) => s.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('');

export const gemini = {
  name: 'Gemini', owner: 'Google', model: 'gemini-3.8-flash',
  ask: async (own, { prompt, schema }, { bytes, mime, url, text }, signal) => {
    const body = await send(own, {
      ...(url ? { input: `${prompt}\n\nСсылка: ${url}`, tools: [{ type: 'url_context' }] }
        : text !== undefined ? { input: `${prompt}\n\n${text}` } : { input: [{ type: mime === 'application/pdf' ? 'document' : 'image', mime_type: mime, data: toB64(bytes) }, { type: 'text', text: prompt }] }),
      response_format: { type: 'text', mime_type: 'application/json', schema },
    }, 'Попробуй позже или возьми файл поменьше', signal);
    if (body?.status === 'incomplete') throw fail('Документ слишком длинный, ответ оборвался. Раздели файл на части');
    return said(body);
  },
  question: (text) => ({ type: 'user_input', content: [{ type: 'text', text }] }),
  isQuestion: (step) => step.type === 'user_input',
  past: (steps) => steps,
  turn: async (own, { rules, tools }, steps, signal) => {
    const body = await send(own, { system_instruction: rules, tools, input: steps }, 'Попробуй позже', signal);
    const added = (body?.steps ?? []).filter((s) => s.type !== 'user_input'); // вместе с мыслями модели: без них она не продолжит
    return { added, cut: body?.status === 'incomplete', text: said(body), calls: added.filter((s) => s.type === 'function_call').map((c) => ({ id: c.id, name: c.name, args: c.arguments })) };
  },
  results: (list) => list.map(({ id, name, data }) => ({ type: 'function_result', call_id: id, name, result: [{ type: 'text', text: JSON.stringify(data) }] })),
};
