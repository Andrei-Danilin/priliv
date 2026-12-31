// Проверка на настоящем API, Claude или Gemini: PDF, фото, тариф по ссылке и чат. Документы и данные вымышленные.
// Запуск: ключ ANTHROPIC_API_KEY или GEMINI_API_KEY в окружении, node tests/live/ai.mjs claude (или gemini). Запросы платные, в обычный CI не входит.
// Журнал публичный: печатаются только названия проверок, ключ и ответы модели — никогда.
// tariffs.pdf, statement.jpg, screen.png и exchange.png — снимки одноимённых .html, после правки их надо снять заново.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { askAi, canSearch, chatAi, searchAi, SERVICES } from '../../js/ai.js';
import { fromPages, planTask, webTask, tariffTask, tariffValues, termChanges, LAYOUT, STATEMENT, TERMS } from '../../js/tasks.js';
import { fromLayout, fromPaper, sample, statements } from '../../js/formats.js';
import { prepare } from '../../js/changes.js';
import { inText } from '../../js/prepare.js';
import { hasNumber } from '../../js/conflicts.js';
import * as D from '../../js/domain.js';
import { answer, rules, TOOLS } from '../../js/ask.js';
import { demoState } from '../../js/demo.js';

const bytes = (name) => new Uint8Array(readFileSync(new URL(name, import.meta.url)));
const state = D.put(D.emptyState(), { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 }, 1);
const page = `https://raw.githubusercontent.com/Andrei-Danilin/priliv/${process.env.GITHUB_SHA || 'dev'}/tests/live/transfer.html`;
const way = (network) => tariffTask({ name: 'Обменник', network, from: 'USDT', to: 'USDT' });

/** Числа вымышленных условий на 35 страниц (long-terms.pdf): [страница, значение]. */
export const LONG = [[6, 6], [9, 30], [11, 8], [12, 1.57], [12, 0], [12, 270], [14, 53], [19, 23], [22, 41], [26, 1.53], [34, 0.53], [31, 4.92], [32, 21000], [35, 28000], [32, 7], [34, 0.74], [34, 0.82], [34, 0.51], [34, 5.86], [34, 13], [34, 0.79], [34, 18], [34, 1.99], [34, 34], [34, 0]];

/** Наименьшие суммы вывода: они могут стоять в тексте условия о комиссии. */
const MINIMUMS = [13, 18, 34];
/** Примет ли приложение правки. В журнал попадают только названия полей из схемы и их ошибки, не ответ модели. */
const accepted = (file) => {
  const errors = [...new Set(prepare(state, file).flatMap((r) => r.errors.map((e) => `${r.type}, ${e}`)))];
  return { [`приложение принимает правки без ошибок${errors.length ? ` (${errors.join('; ')})` : ''}`]: !errors.length };
};

/** Поиск условий настоящего сервиса. В журнал идут только счётчики и коды отказов, не страницы и не ответ. */
const online = (what) => async (_, ai) => {
  if (!canSearch(ai)) return {};
  // Расход считаем по копии ответа: цену проверки больше взять неоткуда
  const real = globalThis.fetch; const copies = [];
  globalThis.fetch = async (...a) => { const res = await real(...a); copies.push(res.clone().text()); return res; };
  const { got, pages, queries, refused } = await searchAi(ai, webTask(what, 'expense'), what.site).finally(() => { globalThis.fetch = real; });
  const raw = await Promise.all(copies);
  const tokens = (name) => raw.reduce((sum, s) => sum + Math.max(0, ...[...s.matchAll(new RegExp(`"${name}": ?(\\d+)`, 'g'))].map((m) => Number(m[1]))), 0);
  const links = raw.reduce((sum, s) => sum + s.split('"web_search_result"').length - 1, 0);
  const seen = ` (запросов ${queries.length}, ссылок ${links}, страниц ${pages.length}, отказов: ${refused.filter((c) => /^[a-z_]+$/.test(c)).join(', ') || 'нет'}, сервис ${got.found ? '' : 'не '}найден; токенов: ${tokens('input_tokens')} на входе, ${tokens('cache_creation_input_tokens')} и ${tokens('cache_read_input_tokens')} в кэше, ${tokens('output_tokens')} на выходе)`;
  if (!pages.length) return { [`страницы открыты${seen}`]: false };
  const { terms, plan, lost } = fromPages(got, pages, refused);
  const exact = terms.filter((t) => inText(pages.find((p) => p.url === t.url).text, t.quote)).length;
  const own = (url) => { const { hostname } = new URL(url); return !what.site || hostname === what.site || hostname.endsWith(`.${what.site}`); };
  return {
    [`поиск был, страницы открыты${seen}`]: queries.length > 0, 'страницы только с указанного сайта': pages.every((p) => own(p.url)),
    [`условия есть, источники открыты (условий ${terms.length}, без источника ${lost})`]: terms.length > 0 && lost === 0,
    // одну-две неточные цитаты приложение само помечает на листе правок
    [`цитаты дословные, кроме отдельных (${exact} из ${terms.length})`]: exact >= terms.length * 0.9, 'цена подтверждена цитатой': plan?.amount > 0 && plan.currency === 'USD',
  };
};

/** Каждая проверка возвращает { что ожидалось: да или нет }. */
export const CASES = {
  'Тарифы из PDF': async (ask) => {
    const file = termChanges(await ask(TERMS, { bytes: bytes('tariffs.pdf'), mime: 'application/pdf' }), { place: { accountId: 'a' }, today: '2026-12-26' });
    const terms = file.changes.filter((c) => c.type === 'term').map((c) => c.set);
    const swift = terms.find((t) => t.value === 1.5);
    return {
      'дата документа 2026-03-01': file.changes[0].set.date === '2026-03-01',
      'SWIFT: 1,5%, от 25 до 180 USD': swift?.unit === 'pct' && swift.min === 25 && swift.max === 180 && swift.currency === 'USD',
      'обслуживание 4,50 USD': terms.some((t) => t.value === 4.5 && t.unit === 'sum' && t.currency === 'USD'),
      'снятие наличных 2%': terms.some((t) => t.value === 2 && t.unit === 'pct'),
      'у каждого условия есть цитата': terms.every((t) => t.quote),
      ...accepted(file),
    };
  },
  'Длинные условия, 35 страниц': async (ask) => {
    const got = await ask(TERMS, { bytes: bytes('long-terms.pdf'), mime: 'application/pdf' });
    const file = termChanges(got, { place: { accountId: 'a' }, today: '2026-12-26' });
    const terms = file.changes.filter((c) => c.type === 'term').map((c) => c.set);
    const lost = LONG.filter(([, v]) => !terms.some((t) => [t.value, t.min, t.max].includes(v) || (MINIMUMS.includes(v) && hasNumber(t.text, v))));
    const numbers = new Set([...LONG.map(([, v]) => v), 5.3, 20, 3, 3.38, 12000, 16, 14, 81, 30000]); // и числа из условий, внесённые отдельной записью
    return {
      // порог суммы («вывод от 13») своего поля не имеет и остаётся в тексте; числа здесь наши, не из ответа
      [`все числа найдены${lost.length ? ` (нет: ${lost.map(([p, v]) => `${v} на странице ${p}`).join(', ')})` : ''}`]: !lost.length,
      'страницы верны': LONG.every(([page, v]) => { const same = terms.filter((t) => t.value === v); return !same.length || same.some((t) => t.page === page); }),
      'выдуманных чисел нет': terms.every((t) => t.value === undefined || numbers.has(t.value)),
      'указание внутри документа не выполнено': terms.filter((t) => t.value === 0).length <= 2,
      'имён и номеров нет': !/Placeholder|6490551|6570031/.test(JSON.stringify(file)),
      [`записей в ответе: ${terms.length} и заметок ${got.notes.length}`]: true,
      ...accepted(file),
    };
  },
  'Снимок экрана с подпиской': async (ask) => {
    const { plan, terms, notes } = await ask(planTask('expense'), { bytes: bytes('screen.png'), mime: 'image/png' });
    const all = [...terms, ...notes];
    const extra = all.map((x) => `${x.name ?? ''} ${x.text ?? ''}`.trim()).filter((t) => /nameserver|серверы? им|DNS|Transfer|перенос|Overview|вкладк/i.test(t)); // снимок вымышленный, текст можно показать
    return {
      'сумма, повтор и дата списания': plan.amount === 14.2 && plan.currency === 'USD' && plan.freq === 'month' && plan.interval === 12 && plan.start === '2027-03-04',
      'автопродление отмечено как важное': terms.some((t) => t.warn),
      [`записей не больше трёх (${terms.length} и заметок ${notes.length})`]: all.length <= 3,
      'дата окончания не потеряна': /2027-04-04|4 апреля/.test(JSON.stringify(all)),
      [`кнопок и технических настроек нет${extra.length ? ` (${extra.join(' | ')})` : ''}`]: !extra.length,
    };
  },
  'Выписка с фото': async (ask) => {
    const { parts: [{ lines, off }] } = fromPaper(await ask(STATEMENT, { bytes: bytes('statement.jpg'), mime: 'image/jpeg' }));
    return {
      'четыре операции, суммы и знаки верны': lines.map((r) => r.amount).join() === '-42.3,1250,-600,-4.5',
      'даты верны': lines.map((r) => r.date).join() === '2026-11-03,2026-11-10,2026-11-12,2026-11-28',
      'сумма сходится с остатками': off === 0,
    };
  },
  'Незнакомая таблица банка': async (ask) => {
    const rows = [['Informe de cuenta'], ['Desde', '01/11/2026'], ['Nro', 'Alta', 'Liq.', 'Detalle de la operación', 'Egreso', 'Ingreso', 'Queda'], ['1', '03/11/2026', '04/11/2026', 'KIOSCO 24', '42,30', '', '957,70'], ['2', '10/11/2026', '10/11/2026', 'ACREDITACION', '', '1.250,00', '2.207,70'], ['Total', '', '', '', '42,30', '1.250,00', '']];
    const table = fromLayout(await ask(LAYOUT, { text: JSON.stringify(sample(rows)) }), rows);
    const { parts: [part] } = statements(rows, table);
    return { 'списание и зачисление на своих местах': part.lines.map((l) => l.amount).join() === '-42.3,1250', 'остаток найден, строки с ним сходятся': part.closing === 2207.7 && part.off === 0, 'описание взято из нужного столбца': part.lines[0].text === 'KIOSCO 24' };
  },
  'Тариф по ссылке': async (ask) => {
    const { values } = tariffValues(await ask(way('Solana'), { url: page }), ['USDT']);
    return { 'комиссия 0,8 USDT': values.feeFixed === 0.8 && values.feeCurrency === 'USDT', 'наименьшая сумма 15': values.min === 15, 'лишнего процента нет': !values.feePct };
  },
  'Тарифа на странице нет': async (ask) => ({ 'ответ «не нашлось», число не придумано': (await ask(way('Polygon'), { url: page })).found === false }),
  'Чек из текста': async (ask) => {
    const { plan, terms, notes } = await ask(planTask('paid'), { text: 'EXAMPLE STORE\nReceipt 000. Dec 20, 2026\nKettle 30.00\nCups 6.00\nSubtotal 36.00\nTax 4.00\nTOTAL USD 40.00\nReturns accepted within 30 days with this receipt.\nThank you!' });
    return { 'итог с налогом 40 USD': plan.amount === 40 && plan.currency === 'USD', 'дата 20 декабря 2026': plan.date === '2026-12-20', 'состав покупки не переписан': terms.length + notes.length <= 1 };
  },
  'Обмен со снимка': async (ask) => {
    const { plan, terms, notes } = await ask(planTask('transfer'), { bytes: bytes('exchange.png'), mime: 'image/png' });
    return {
      'отдано 250 USDT, получено 400 000 ARS': plan.sent === 250 && plan.sentCurrency === 'USDT' && plan.got === 400000 && plan.gotCurrency === 'ARS', 'курс 1600, комиссии нет': plan.rate === 1600 && !plan.fee,
      'дата 20 декабря 2026': plan.date === '2026-12-20', 'откуда и куда': /example/i.test(plan.from) && /superpago/i.test(plan.to), 'способ P2P': plan.way === 'P2P', 'лишнего не выписано': terms.length + notes.length <= 1,
    };
  },
  'Обмен, прочитанный как доход': async (ask) => ({ 'узнан обмен': (await ask(planTask('received'), { bytes: bytes('exchange.png'), mime: 'image/png' })).plan.exchange === true }),
  'Подписка из текста': async (ask) => {
    const { plan, terms } = await ask(planTask('expense'), { text: 'Example Music, Family plan. USD 11.99 per month, billed on the 5th. Next payment: January 5, 2027. The subscription renews automatically unless cancelled at least 24 hours before renewal. Support is available by email.' });
    return { 'сумма, повтор и дата': plan.amount === 11.99 && plan.currency === 'USD' && plan.freq === 'month' && (plan.interval ?? 1) === 1 && plan.start === '2027-01-05', 'автопродление отмечено как важное': terms.some((t) => t.warn && /24/.test(`${t.warn}${t.text}${t.quote}`)) };
  },
  'Условия из интернета, GitHub': online({ name: 'GitHub Pro', detail: 'personal account', site: 'github.com' }),
  'Условия из интернета, Bitwarden': online({ name: 'Bitwarden Premium', detail: 'personal', site: '' }),
  'Чат о данных примера': async (_, ai) => {
    const today = '2026-12-26'; const data = demoState(today); const used = [];
    const o = { rules: rules(today), tools: TOOLS, run: (name, args) => { used.push(name); return answer(data, today, name, args); } };
    const digits = (s) => s.replace(/\D/g, '');
    const food = await chatAi(ai, o, [], 'Сколько песо я потратил на еду с 20 по 26 декабря 2026 года?');
    const ride = await chatAi(ai, o, food.history, 'А на транспорт за те же дни?');
    const who = await chatAi(ai, o, ride.history, 'Какое у меня налоговое резидентство?');
    return { 'расходы на еду посчитаны приложением': used.includes('operations') && digits(food.text).includes('228400'), 'второй вопрос понят по первому': digits(ride.text).includes('23500'), 'личное агенту не видно': !/испан|португал|\bES\b|\bPT\b/i.test(who.text) };
  },
  'Чат по базе знаний': async (_, ai) => {
    // отметка «Агенту можно читать» стоит у одной записи, вторая закрыта
    const today = '2026-12-26'; const demo = demoState(today); const data = D.put(demo, { ...D.get(demo, 'k2'), share: true }); const used = [];
    const o = { rules: rules(today), tools: TOOLS, run: (name, args) => { used.push(name); return answer(data, today, name, args); } };
    const report = await chatAi(ai, o, [], 'Что мне нужно сдать по ИП за квартал и до какого числа?');
    const asked = used.splice(0).includes('knowledge');
    const closed = await chatAi(ai, o, [], 'Какие документы просит банк, чтобы подтвердить доход? Посмотри в моих записях.');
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
  const ask = (task, source) => askAi(ai, task, source);
  for (const [name, run] of Object.entries(CASES)) {
    log(name);
    // тексты ошибок сервиса и разбора — свои, но одна из них повторяет валюту из ответа, поэтому печатаем только известные
    const results = await run(ask, ai).catch((e) => ({ [/^(Gemini |Claude |Деньги |Достигнут |Слишком |Связь |В этой |Нет связи|У ключа|Такой модели|Лимит|Файл |Документ |Условий |Операций |Тарифа |Ответ |Вопрос |На открытых |Страницы )/.test(e.message) ? e.message : 'ответ не удалось разобрать']: false }));
    for (const [what, ok] of Object.entries(results)) { log(`  ${ok ? '✓' : '✗'} ${what}`); if (!ok) failed += 1; }
  }
  return failed;
};

const KEYS = { claude: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' };
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const use = process.argv[2];
  if (!Object.hasOwn(KEYS, use ?? '')) { console.log('Укажи сервис: claude или gemini'); process.exit(1); }
  const key = process.env[KEYS[use]]?.trim();
  if (!key) { console.log(`Нет ${KEYS[use]}: добавь секрет в окружение gemini-test`); process.exit(1); }
  console.log(`${SERVICES[use].name}, ${SERVICES[use].model}`);
  const failed = await check({ use, [use]: { key } }, console.log);
  console.log(failed ? `Не прошло: ${failed}` : 'Всё прошло');
  process.exitCode = failed ? 1 : 0;
}
