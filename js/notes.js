// База знаний: свободные записи владельца и сведения из других разделов одним списком, поиск по ним.
// Без DOM и сети, записи не меняет. Сведения с отдельными полями здесь не копируются, а только показываются.
import * as D from './domain.js';
import { TYPES } from './schema.js';
import { countryName, dayYear, periodName, tariffText, termValue } from './format.js';

/** Начальные темы. Своя тема — любой другой текст в поле topic. */
export const TOPICS = ['Переводы', 'Комиссии', 'Банк', 'Налоги', 'ИП', 'Гражданство'];
const [MOVES, FEES, BANK, TAXES, , STATUS] = TOPICS;
const label = (type, field, v) => TYPES[type].fields[field].options[v] ?? '';
const isOld = (i, today) => !!i.to && i.to < today;
/** Свободная запись. Вид law/note остался от прежних версий, форма переводит его в note. */
export const isNote = (i) => i.type === 'note' || (i.type === 'law' && i.kind === 'note');

/** expired — срок «Верно до» прошёл, stale — пора проверить снова. Без дат запись считается верной. */
export const noteState = (state, item, today) => (isOld(item, today) ? 'expired' : D.reviewDue(state, item, today) ? 'stale' : '');

const LAWS = {
  declaration: (state, l) => {
    const filed = D.list(state, 'filing').filter((f) => f.lawId === l.id).sort((a, b) => a.year - b.year || (a.month ?? 0) - (b.month ?? 0));
    return { topic: TAXES, value: 'Декларация', small: [countryName(l.country), l.every && label('law', 'every', l.every).toLowerCase(), filed.length && `подано за ${filed.slice(-FILED).map((f) => periodName({ law: l, year: f.year, month: f.month })).join(', ')}`] };
  },
  exchange: (state, l) => ({ topic: TAXES, value: 'Обмен данными', title: `${countryName(l.country)} → ${countryName(l.toCountry)}`, small: [`${label('law', 'system', l.system)}: ${label('law', 'state', l.state).toLowerCase()}`] }),
  limit: (state, l) => ({ topic: MOVES, value: 'Лимит', small: [`${termValue({ value: l.amount, unit: 'sum', currency: l.currency })}, ${label('law', 'period', l.period).toLowerCase()}`, l.country && countryName(l.country)] }),
};
const PLAN = 'План'; // условия подписок и других записей плана
const FILED = 3; // последних подач в строке декларации
const TERM_FEES = ['transfer', 'conversion', 'upkeep', 'withdrawal'];
// Что показать о записи каждого раздела. Порядок здесь — порядок в списке
const VIEWS = {
  route: (state, r) => ({ topic: MOVES, value: tariffText(r), small: [`${r.fromCurrency} → ${r.toCurrency}`, r.network] }),
  term: (state, t) => ({ topic: t.ruleId ? PLAN : TERM_FEES.includes(t.kind) ? FEES : BANK, title: label('term', 'kind', t.kind), value: termValue(t), small: [t.text, t.warn && `Важно: ${t.warn}`] }),
  law: (state, l) => LAWS[l.kind]?.(state, l),
  status: (state, s) => ({ topic: STATUS, title: label('status', 'kind', s.kind), value: '', small: [countryName(s.country), s.from && `с ${dayYear(s.from)}`, s.to && `по ${dayYear(s.to)}`] }),
  service: (state, s) => ({ topic: BANK, value: label('service', 'kind', s.kind), small: [s.country && countryName(s.country), s.docsUntil && `документы до ${dayYear(s.docsUntil)}`] }),
  doc: (state, d) => ({ topic: d.ruleId ? PLAN : BANK, value: d.kind === 'other' ? 'Документ' : label('doc', 'kind', d.kind), small: [d.kind === 'statement' ? `${dayYear(d.from)} – ${dayYear(d.to)}` : dayYear(d.date)] }),
};
/** К чему относится запись: названия счёта и сервисов. */
const linked = (state, i) => [i.accountId, i.ruleId, i.serviceId, i.fromServiceId, i.toServiceId, i.routeId, i.docId].map((id) => D.get(state, id)?.name).filter(Boolean);

const low = (s) => s.toLowerCase().replaceAll('ё', 'е');
const entry = (state, item, today, { topic = '', title = item.name, value = '', small = [], own = false }) => {
  const lines = [linked(state, item).join(', '), ...small].filter(Boolean);
  const more = [topic, value, ...lines, item.text, item.source, item.quote, item.country && countryName(item.country)].filter(Boolean).join(' ');
  return { item, own, topic, title, value, small: lines, old: isOld(item, today), name: low(title), text: low(`${title} ${more}`) };
};
/** Весь список: сначала свои записи, новые выше, потом сведения из других разделов. */
export const entries = (state, today) => {
  const notes = [...D.list(state, 'note'), ...D.list(state, 'law').filter(isNote)].sort((a, b) => b.updatedAt - a.updatedAt)
    .map((n) => entry(state, n, today, { topic: n.topic, own: true, small: [n.country && countryName(n.country)] }));
  const rest = Object.entries(VIEWS).flatMap(([type, view]) => D.list(state, type).filter((i) => !isNote(i))
    .flatMap((i) => { const v = view(state, i); return v ? [entry(state, i, today, v)] : []; })
    .sort((a, b) => a.old - b.old || a.title.localeCompare(b.title, 'ru')));
  return [...notes, ...rest];
};
/** Темы, по которым есть что показать: сначала начальные, потом свои. */
export const topics = (list) => {
  const used = new Set(list.map((e) => e.topic).filter(Boolean));
  return [...TOPICS.filter((t) => used.has(t)), ...[...used].filter((t) => !TOPICS.includes(t)).sort((a, b) => a.localeCompare(b, 'ru'))];
};

// Грубая основа слова: «комиссия» находит «комиссии». Короткие слова не режем
const ENDING = /(ами|ями|ов|ев|ей|ам|ям|ах|ях|ом|ем|[аеиоуыэюяйь]{1,2})$/;
const stem = (w) => (w.length > 4 ? w.replace(ENDING, '') : w);
/** Записи, где есть все слова запроса. Совпавшие заголовком — выше. any: если таких нет, подойдут и с частью слов. */
export const search = (list, { q = '', topic = '', any = false } = {}) => {
  const words = low(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);
  const mine = list.filter((e) => !topic || low(e.topic) === low(topic));
  const found = mine.filter((e) => words.every((w) => e.text.includes(w)));
  if (!words.length) return found;
  const hits = (e) => words.filter((w) => e.text.includes(w)).length;
  if (any && !found.length) return mine.filter(hits).sort((a, b) => hits(b) - hits(a));
  const inTitle = (e) => words.every((w) => e.name.includes(w));
  return [...found.filter(inTitle), ...found.filter((e) => !inTitle(e))];
};
