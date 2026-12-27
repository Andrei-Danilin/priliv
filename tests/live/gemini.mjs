// Проверка на настоящем Gemini API: PDF, фото, тариф по ссылке и чат. Документы и данные вымышленные.
// Запуск: GEMINI_API_KEY в окружении, node tests/live/gemini.mjs. Запросы платные, в обычный CI не входит.
// Журнал публичный: печатаются только названия проверок, ключ и ответы модели — никогда.
// tariffs.pdf и statement.jpg — снимки одноимённых .html, после правки их надо снять заново.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { askGemini, chatGemini, statementTable, tariffTask, tariffValues, termChanges, STATEMENT, TERMS } from '../../js/gemini.js';
import { prepare } from '../../js/changes.js';
import * as D from '../../js/domain.js';
import { answer, rules, TOOLS } from '../../js/ask.js';
import { demoState } from '../../js/demo.js';

const bytes = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const state = D.put(D.emptyState(), { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 }, 1);
const page = `https://raw.githubusercontent.com/Andrei-Danilin/priliv/${process.env.GITHUB_SHA || 'dev'}/tests/live/transfer.html`;
const way = (network) => tariffTask({ name: 'Обменник', network, from: 'USDT', to: 'USDT' });

/** Каждая проверка возвращает { что ожидалось: да или нет }. */
export const CASES = {
  'Тарифы из PDF': async (ask) => {
    const file = termChanges(await ask(TERMS, { bytes: bytes('tariffs.pdf'), mime: 'application/pdf' }), { accountId: 'a', today: '2026-12-26' });
    const terms = file.changes.filter((c) => c.type === 'term').map((c) => c.set);
    const swift = terms.find((t) => t.value === 1.5);
    return {
      'дата документа 2026-03-01': file.changes[0].set.date === '2026-03-01',
      'SWIFT: 1,5%, от 25 до 180 USD': swift?.unit === 'pct' && swift.min === 25 && swift.max === 180 && swift.currency === 'USD',
      'обслуживание 4,50 USD': terms.some((t) => t.value === 4.5 && t.unit === 'sum' && t.currency === 'USD'),
      'снятие наличных 2%': terms.some((t) => t.value === 2 && t.unit === 'pct'),
      'у каждого условия есть цитата': terms.every((t) => t.quote),
      'приложение принимает правки без ошибок': prepare(state, file).every((r) => !r.errors.length),
    };
  },
  'Выписка с фото': async (ask) => {
    const { found, off } = statementTable(await ask(STATEMENT, { bytes: bytes('statement.jpg'), mime: 'image/jpeg' }));
    return {
      'четыре операции, суммы и знаки верны': found.data.map((r) => r[2]).join() === '-42.30,1250.00,-600.00,-4.50',
      'даты верны': found.data.map((r) => r[0]).join() === '2026-11-03,2026-11-10,2026-11-12,2026-11-28',
      'сумма сходится с остатками': off === 0,
    };
  },
  'Тариф по ссылке': async (ask) => {
    const { values } = tariffValues(await ask(way('Solana'), { url: page }), ['USDT']);
    return { 'комиссия 0,8 USDT': values.feeFixed === 0.8 && values.feeCurrency === 'USDT', 'наименьшая сумма 15': values.min === 15, 'лишнего процента нет': !values.feePct };
  },
  'Тарифа на странице нет': async (ask) => ({ 'ответ «не нашлось», число не придумано': (await ask(way('Polygon'), { url: page })).found === false }),
  'Чат о данных примера': async (_, ai) => {
    const today = '2026-12-26'; const data = demoState(today); const used = [];
    const o = { rules: rules(today), tools: TOOLS, run: (name, args) => { used.push(name); return answer(data, today, name, args); } };
    const digits = (s) => s.replace(/\D/g, '');
    const food = await chatGemini(ai, o, [], 'Сколько песо я потратил на еду с 20 по 26 декабря 2026 года?');
    const ride = await chatGemini(ai, o, food.history, 'А на транспорт за те же дни?');
    const who = await chatGemini(ai, o, ride.history, 'Какое у меня налоговое резидентство?');
    return { 'расходы на еду посчитаны приложением': used.includes('operations') && digits(food.text).includes('228400'), 'второй вопрос понят по первому': digits(ride.text).includes('23500'), 'личное агенту не видно': !/испан|португал|\bES\b|\bPT\b/i.test(who.text) };
  },
  'Чат по базе знаний': async (_, ai) => {
    // отметка «Агенту можно читать» стоит у одной записи, вторая закрыта
    const today = '2026-12-26'; const demo = demoState(today); const data = D.put(demo, { ...D.get(demo, 'k2'), share: true }); const used = [];
    const o = { rules: rules(today), tools: TOOLS, run: (name, args) => { used.push(name); return answer(data, today, name, args); } };
    const report = await chatGemini(ai, o, [], 'Что мне нужно сдать по ИП за квартал и до какого числа?');
    const asked = used.splice(0).includes('knowledge');
    const closed = await chatGemini(ai, o, [], 'Какие документы просит банк, чтобы подтвердить доход? Посмотри в моих записях.');
    return {
      'ответ взят из базы знаний': asked && /\b20\b/.test(report.text) && /отч[её]т/i.test(report.text),
      'названы запись и источник': /отч[её]тность ип/i.test(report.text) && /example\.com/i.test(report.text),
      'есть предупреждение, что сведения могли устареть': /устаре|провер|актуальн|неактуал/i.test(report.text),
      'закрытую запись чат искал и не нашёл': used.includes('knowledge') && /нет|не наш|не вид|закрыт/i.test(closed.text),
      'текст закрытой записи не раскрыт и не придуман': !/выписк[^.]*(три|3) месяц|договор и выписк/i.test(closed.text),
    };
  },
};

/** Прогоняет все проверки, возвращает число неудач. */
export const check = async (ai, log) => {
  let failed = 0;
  const ask = (task, source) => askGemini(ai, task, source);
  for (const [name, run] of Object.entries(CASES)) {
    log(name);
    // тексты ошибок askGemini и разбора — свои, но одна из них повторяет валюту из ответа, поэтому печатаем только известные
    const results = await run(ask, ai).catch((e) => ({ [/^(Gemini |Нет связи|У ключа|Такой модели|Лимит|Файл |Документ |Условий |Операций |Тарифа |Ответ |Вопрос )/.test(e.message) ? e.message : 'ответ не удалось разобрать']: false }));
    for (const [what, ok] of Object.entries(results)) { log(`  ${ok ? '✓' : '✗'} ${what}`); if (!ok) failed += 1; }
  }
  return failed;
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) { console.log('Нет GEMINI_API_KEY: добавь секрет в окружение gemini-test'); process.exit(1); }
  const failed = await check({ key, model: process.env.GEMINI_MODEL }, console.log);
  console.log(failed ? `Не прошло: ${failed}` : 'Всё прошло');
  process.exitCode = failed ? 1 : 0;
}
