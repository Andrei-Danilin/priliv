// ИИ владельца: какой сервис выбран, чей ключ и как идёт разговор. Claude — основной, Gemini — запасной. Без DOM.
// Само приложение на другой сервис не переходит: данные ушли бы не туда, куда разрешил владелец.
import { claude } from './claude.js';
import { gemini } from './gemini.js';

const fail = (message) => new Error(message);
export const SERVICES = { claude, gemini };
/** Настройка на устройстве: { use, claude: { key, model }, gemini: { key, model } }. Прежний вид — один ключ Gemini: { key, model }. */
export const readAi = (saved) => (saved?.key ? { use: 'gemini', gemini: { key: saved.key, model: saved.model } } : saved ?? null);
/** Выбранный сервис. Ключа ещё нет — основной. */
export const serviceOf = (ai) => SERVICES[ai?.use] ?? claude;
/** Новый ключ или модель сервиса. Он же становится выбранным. */
export const withKey = (ai, use, own) => ({ ...ai, use, [use]: own });
/** Без ключа сервиса. Остался ключ другого — отвечает он, не осталось — null. */
export const withoutKey = (ai, use) => {
  const { [use]: gone, ...rest } = ai;
  const other = Object.keys(SERVICES).find((k) => rest[k]);
  return other ? { ...rest, use: other } : null;
};

const parse = (service, text) => { try { return JSON.parse(text); } catch { throw fail(`${service.name} ответил не по форме. Попробуй ещё раз`); } };
/** signal обрывает запрос: владелец передумал ждать. Один запрос с файлом { bytes, mime }, страницей { url } или текстом { text }. Возвращает разобранный JSON по схеме задачи. */
export const askAi = async (ai, task, source, signal) => {
  const service = serviceOf(ai);
  return parse(service, await service.ask(ai[ai.use], task, source, signal));
};
/** Умеет ли выбранный сервис искать условия. Gemini — нет: правила Google не разрешают сохранять найденное его поиском. */
export const canSearch = (ai) => !!serviceOf(ai).search;
/** Поиск в интернете. site — искать только на нём. Возвращает { got, queries, pages, refused }. */
export const searchAi = async (ai, task, site, signal) => {
  const service = serviceOf(ai);
  const { text, ...rest } = await service.search(ai[ai.use], task, site, signal);
  return { got: parse(service, text), ...rest };
};

const ROUNDS = 6; // запросов к приложению подряд на один вопрос
const ENOUGH = { error: 'Запросов на этот вопрос больше нет. Ответь по тому, что уже получено, и скажи, чего не нашлось' };
export const TURNS = 5; // вопросов в памяти чата: вместе с ними заново уходят и прежние ответы приложения
/**
 * Вопрос в чате. history — шаги прежнего разговора, run(name, args) — ответ приложения на запрос агента.
 * signal: ждать перестали — запрос обрывается, данные больше не уходят. Возвращает { text, history } или null.
 */
export const chatAi = async (ai, { rules, tools, run, signal }, history, question) => {
  const service = serviceOf(ai);
  const all = [...service.past(history), service.question(question)];
  // Последние вопросы целиком: запрос агента нельзя оторвать от ответа на него
  const steps = all.slice(all.flatMap((s, i) => (service.isQuestion(s) ? [i] : [])).slice(-TURNS)[0]);
  for (let i = 0; i < ROUNDS + 2; i++) { // сверх запросов: отказ в лишнем и ответ после него
    const got = await service.turn(ai[ai.use], { rules, tools }, steps, signal);
    if (signal?.aborted) return null;
    if (got.cut) throw fail('Ответ оборвался. Спроси короче');
    steps.push(...got.added);
    if (!got.calls.length) {
      const text = got.text.replaceAll('**', '').trim();
      if (!text) throw fail(`${service.name} ничего не ответил. Попробуй спросить иначе`);
      return { text, history: steps };
    }
    steps.push(...service.results(got.calls.map((c) => ({ ...c, data: i < ROUNDS ? run(c.name, c.args) : ENOUGH }))));
  }
  throw fail('Вопрос оказался слишком сложным. Раздели его на части');
};
