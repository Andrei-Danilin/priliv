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
const SUBS = 'Подписки';
const PLAN = { expense: 'Расходы', income: 'Доходы', transfer: MOVES };
/** Тема записи о плане или операции, для остального — undefined. */
const planTopic = (about) => (about?.type === 'rule' && D.isSubscription(about) ? SUBS : ['rule', 'tx'].includes(about?.type) ? PLAN[about.kind] : undefined);
const FILED = 3; // последних подач в строке декларации
const TERM_FEES = ['transfer', 'conversion', 'upkeep', 'withdrawal'];
// Что показать о записи каждого раздела. Порядок здесь — порядок в списке
const VIEWS = {
  route: (state, r) => ({ topic: MOVES, value: tariffText(r), small: [`${r.fromCurrency} → ${r.toCurrency}`, r.network] }),
  term: (state, t, about) => ({ topic: planTopic(about) ?? (TERM_FEES.includes(t.kind) ? FEES : BANK), title: label('term', 'kind', t.kind), value: termValue(t), small: [t.text, t.warn && `Важно: ${t.warn}`] }),
  law: (state, l) => LAWS[l.kind]?.(state, l),
  status: (state, s) => ({ topic: STATUS, title: label('status', 'kind', s.kind), value: '', small: [countryName(s.country), s.from && `с ${dayYear(s.from)}`, s.to && `по ${dayYear(s.to)}`] }),
  service: (state, s) => ({ topic: BANK, value: label('service', 'kind', s.kind), small: [s.country && countryName(s.country), s.docsUntil && `документы до ${dayYear(s.docsUntil)}`] }),
  doc: (state, d, about) => ({ topic: planTopic(about) ?? BANK, value: d.kind === 'other' ? 'Документ' : label('doc', 'kind', d.kind), small: [d.kind === 'statement' ? `${dayYear(d.from)} – ${dayYear(d.to)}` : dayYear(d.date)] }),
};
const LINKS = ['accountId', 'ruleId', 'txId', 'serviceId', 'fromServiceId', 'toServiceId', 'routeId'];
const linked = (state, i, fields) => fields.map((f) => D.get(state, i[f])).filter(Boolean).map(D.itemName);
const uniq = (names) => [...new Set(names)];

/** К чему относится запись: запись плана, операция, счёт или банк (сервис). Чек к операции из плана лежит вместе с этой записью плана. Своей ссылки нет — та, что у документа. */
export const aboutOf = (state, item) => {
  if (item.type === 'service') return item;
  // Счёт назван так же, как его банк: одна группа, а не две с одинаковым заголовком
  const account = (a) => { const bank = D.get(state, a?.serviceId); return bank && bank.name === a.name ? bank : a; };
  const of = (i) => D.get(state, i.ruleId) ?? D.get(state, D.get(state, i.txId)?.ruleId) ?? D.get(state, i.txId) ?? account(D.get(state, i.accountId)) ?? D.get(state, i.serviceId);
  const doc = D.get(state, item.docId);
  return of(item) ?? (doc && of(doc)) ?? null;
};

export const low = (s) => s.toLowerCase().replaceAll('ё', 'е');
const BANKS = 'Банки и счета';
const LOOSE = 'По темам';
const NO_TOPIC = 'Без темы';
const SECTIONS = [SUBS, ...Object.values(PLAN), BANKS, LOOSE];
const groupOf = (about, topic) => (about ? { key: about.id, name: D.itemName(about), section: planTopic(about) ?? BANKS, ...(about.type === 'tx' && { small: dayYear(about.date) }) }
  : { key: `topic:${low(topic)}`, name: topic || NO_TOPIC, section: LOOSE });

/** small — подписи целиком, links и facts — они же по частям: внутри группы её название не повторяется. */
const entry = (state, item, about, today, { topic = '', title = item.name, value = '', small = [], own = false }) => {
  const names = uniq(linked(state, item, LINKS));
  const facts = small.filter(Boolean);
  const lines = [uniq([...names, ...linked(state, item, ['docId'])]).join(', '), ...facts].filter(Boolean);
  const more = [topic, about && D.itemName(about), value, ...lines, item.text, item.source, item.quote, item.country && countryName(item.country)].filter(Boolean).join(' ');
  return { item, own, topic, title, value, small: lines, facts, links: names.length || !about || about === item ? names : [D.itemName(about)], group: groupOf(about, topic),
    old: isOld(item, today), state: own ? noteState(state, item, today) : '', name: low(title), text: low(`${title} ${more}`) };
};
/** Весь список: сначала свои записи, новые выше, потом сведения из других разделов. */
export const entries = (state, today) => {
  const notes = [...D.list(state, 'note'), ...D.list(state, 'law').filter(isNote)].sort((a, b) => b.updatedAt - a.updatedAt)
    .map((n) => { const about = aboutOf(state, n); return entry(state, n, about, today, { topic: n.topic || planTopic(about), own: true, small: [n.country && countryName(n.country)] }); });
  const rest = Object.entries(VIEWS).flatMap(([type, view]) => D.list(state, type).filter((i) => !isNote(i))
    .flatMap((i) => { const about = aboutOf(state, i); const v = view(state, i, about); return v ? [entry(state, i, about, today, v)] : []; })
    .sort((a, b) => a.old - b.old || a.title.localeCompare(b.title, 'ru')));
  return [...notes, ...rest];
};
/** Темы, по которым есть что показать: сначала начальные, потом свои. */
export const topics = (list) => {
  const used = new Set(list.map((e) => e.topic).filter(Boolean));
  return [...TOPICS.filter((t) => used.has(t)), ...[...used].filter((t) => !TOPICS.includes(t)).sort((a, b) => a.localeCompare(b, 'ru'))];
};

/**
 * Список по разделам и группам: [{ name, groups: [{ key, name, small, list, plain, important, check }] }]. Группа — то, к чему относятся записи, и называется так же, а без этого — тема.
 * plain — заголовок не нужен: в группе один сам банк или одна запись по теме.
 * ranked: порядок списка важнее алфавита, так показываются результаты поиска.
 */
export const grouped = (list, { ranked = false } = {}) => {
  const groups = new Map();
  for (const e of list) {
    if (!groups.has(e.group.key)) groups.set(e.group.key, { ...e.group, list: [] });
    groups.get(e.group.key).list.push(e);
  }
  const all = [...groups.values()].map((g) => ({ ...g, plain: g.list.length === 1 && (g.section === LOOSE || g.list[0].item.id === g.key), important: g.list.filter((e) => e.item.warn && !e.old).length, check: g.list.filter((e) => e.state).length }));
  const place = (g) => (g.section !== LOOSE ? 0 : g.name === NO_TOPIC ? TOPICS.length + 1 : TOPICS.includes(g.name) ? TOPICS.indexOf(g.name) : TOPICS.length);
  if (!ranked) all.sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name, 'ru'));
  const names = ranked ? uniq(all.map((g) => g.section)) : SECTIONS;
  return names.map((name) => ({ name, groups: all.filter((g) => g.section === name) })).filter((x) => x.groups.length);
};

// Грубая основа слова: «комиссия» находит «комиссии». Короткие слова не режем
const ENDING = /(ами|ями|ов|ев|ей|ам|ям|ах|ях|ом|ем|[аеиоуыэюяйь]{1,2})$/;
const stem = (w) => (w.length > 4 ? w.replace(ENDING, '') : w);
/** Слова запроса без окончаний. */
export const words = (q) => low(q).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);
/** Записи, где есть все слова запроса. Совпавшие заголовком — выше. any: если таких нет, подойдут и с частью слов. */
export const search = (list, { q = '', topic = '', any = false } = {}) => {
  const asked = words(q);
  const mine = list.filter((e) => !topic || low(e.topic) === low(topic));
  const found = mine.filter((e) => asked.every((w) => e.text.includes(w)));
  if (!asked.length) return found;
  const hits = (e) => asked.filter((w) => e.text.includes(w)).length;
  if (any && !found.length) return mine.filter(hits).sort((a, b) => hits(b) - hits(a));
  const inTitle = (e) => asked.every((w) => e.name.includes(w));
  return [...found.filter(inTitle), ...found.filter((e) => !inTitle(e))];
};
