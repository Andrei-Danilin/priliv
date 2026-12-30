// Проверка новых записей перед добавлением: повторы, разные значения для одного и того же, сомнительные числа и сроки.
// Ничего не исправляет: находит похожую запись и собирает правки по решению владельца. Без DOM и сети.
import { TYPES, isObj, isShared, filled } from './schema.js';
import { list, addDays } from './domain.js';
import { refs } from './changes.js';
import { snapshot, stateOf } from './snapshot.js';

// ---------- числа и слова ----------
const TOKEN = /\d+(?:[ \u00a0\u202f'’]\d{3}(?!\d)|[.,]\d+)*/g;
/** Как можно прочитать запись числа: «1.500» — и полторы тысячи, и полтора. */
const readings = (token) => {
  const s = token.replace(/[ \u00a0\u202f'’]/g, '');
  const parts = s.split(/[.,]/);
  if (parts.length === 1) return [Number(s)];
  const out = [Number(`${parts.slice(0, -1).join('')}.${parts.at(-1)}`)];
  if (parts.slice(1).every((p) => p.length === 3)) out.push(Number(parts.join('')));
  return out;
};
/** Числа в тексте, каждое — список возможных прочтений. */
export const numbersIn = (text) => (String(text ?? '').match(TOKEN) ?? []).map(readings);
const FREE = /бесплат|без комисс|не взима|не удержива|\bfree\b|\bno (?:fee|charge|cost)|waived|gratis|gratuit|grátis|sin (?:cargo|costo|comisi)|sem (?:custo|taxa)|kostenlos/i;
export const hasNumber = (text, v) => numbersIn(text).some((r) => r.some((x) => Math.abs(x - v) < 1e-9)) || (v === 0 && FREE.test(text));

const SMALL = new Set('и в во на по с со к за из от до для при или не the of for and or to in on de la el para por'.split(' '));
export const plain = (s) => String(s ?? '').toLowerCase().replaceAll('ё', 'е').replace(/[^\p{L}\p{N}.,]+/gu, ' ').replace(/[.,](?!\d)/g, '').replace(/\s+/g, ' ').trim();
const words = (s) => new Set(plain(s).split(' ').filter((w) => w && !/^[\d.,]+$/.test(w) && !SMALL.has(w)).map((w) => w.slice(0, 5)));
const figures = (s) => numbersIn(s).map((r) => r[0]).sort((a, b) => a - b).join();
/** Об одном ли говорят два коротких текста. strict — внутри одного документа, где соседние строки похожи по делу. */
export const alike = (a, b, strict = false) => {
  const [x, y] = [words(a), words(b)];
  if (strict ? figures(a) !== figures(b) : figures(a) && figures(b) && figures(a) !== figures(b)) return false;
  if (!x.size || !y.size) return strict ? x.size === y.size : true;
  const both = [...x].filter((w) => y.has(w)).length;
  return strict ? both === new Set([...x, ...y]).size : both / Math.min(x.size, y.size) >= 0.7;
};

// ---------- что считать одним и тем же ----------
const eq = (a, b, ...fields) => fields.every((k) => (a[k] ?? null) === (b[k] ?? null));
const overlap = (a, b, from = 'from', to = 'to') => (a[from] ?? '') <= (b[to] ?? '\uffff') && (b[from] ?? '') <= (a[to] ?? '\uffff');
const ranges = (a, b) => (a.min ?? 0) <= (b.max ?? Infinity) && (b.min ?? 0) <= (a.max ?? Infinity);
const text = (k) => (a, b) => plain(a[k]) === plain(b[k]);
const years = (l) => new Map((l.due ?? []).map((d) => [d.year, d.date]));

const homed = (x) => !!(x.serviceId || x.accountId || x.ruleId || x.txId);

/** Для вида записи: near — речь об одном и том же, facts — поля, которые при этом должны совпадать. */
const RULES = {
  service: { near: text('name'), facts: ['kind', 'country'] },
  account: { near: (a, b) => text('name')(a, b) && eq(a, b, 'currency'), facts: [] },
  doc: { near: (a, b, o) => eq(a, b, 'kind', 'date', 'from', 'to') && o.place(a, b) && text('name')(a, b), facts: [] },
  term: {
    near: (a, b, o) => o.place(a, b) && eq(a, b, 'kind') && overlap(a, b) && (a.value == null) === (b.value == null) && eq(a, b, 'unit')
      && !(a.currency && b.currency && a.currency !== b.currency) && alike(a.text, b.text, o.strict),
    facts: ['value', 'min', 'max'], text: 'text',
  },
  route: {
    near: (a, b, o) => eq(a, b, 'fromServiceId', 'toServiceId', 'fromCurrency', 'toCurrency') && ranges(a, b) && (!a.network || !b.network || text('network')(a, b)) && alike(a.name, b.name, o.strict),
    facts: ['feePct', 'feeFixed', 'feeCurrency', 'markupPct', 'min', 'max', 'daysMin', 'daysMax'], text: 'name',
  },
  law: {
    near: (a, b, o) => eq(a, b, 'kind', 'country') && overlap(a, b) && {
      exchange: () => eq(a, b, 'toCountry', 'system'),
      declaration: () => eq(a, b, 'scope') && alike(a.name, b.name, o.strict),
      limit: () => eq(a, b, 'serviceId', 'routeId', 'currency', 'period') && alike(a.name, b.name, o.strict),
      note: () => alike(a.name, b.name, o.strict),
    }[a.kind]?.(),
    facts: ['state', 'amount', 'text', 'every', 'start', 'lag', 'pay', 'payAfter'], text: 'name',
  },
  note: {
    // Записи без общего места сравниваем по заголовку: владелец мог не указать сервис
    near: (a, b, o) => overlap(a, b) && (!a.country || !b.country || a.country === b.country) && (!homed(a) || !homed(b) || o.place(a, b)) && alike(a.name, b.name, o.strict),
    facts: ['text'], text: 'name',
  },
  person: { near: text('name'), facts: [] },
  group: { near: (a, b) => text('name')(a, b) && eq(a, b, 'parentId'), facts: [] },
  status: { near: (a, b) => eq(a, b, 'kind', 'country') && overlap(a, b), facts: ['from', 'to'] },
  filing: { near: (a, b) => eq(a, b, 'lawId', 'year', 'month'), facts: ['date'] },
};

const defOf = (type, k) => TYPES[type].fields[k].def ?? null;
/** null — записи о разном; иначе { fields: чем расходятся, exact: повтор слово в слово }. */
const compare = (a, b, o) => {
  const rule = RULES[a.type];
  if (!rule || a.type !== b.type || !rule.near(a, b, o)) return null;
  const fields = rule.facts.filter((k) => (typeof a[k] === 'string' && typeof b[k] === 'string' ? plain(a[k]) !== plain(b[k]) : (a[k] ?? defOf(a.type, k)) !== (b[k] ?? defOf(b.type, k))));
  if (a.warn && !b.warn) fields.push('warn'); // новое предупреждение не должно пропасть вместе с повтором
  let fresh = false;
  if (a.due) {
    const old = years(b);
    if (a.due.some((d) => old.has(d.year) && old.get(d.year) !== d.date)) fields.push('due');
    fresh = a.due.some((d) => !old.has(d.year));
  }
  return { fields, exact: !fields.length && !fresh && (!rule.text || text(rule.text)(a, b)) };
};

// ---------- сомнения в самой записи ----------
const ORDER_OF_TRUST = ['min', 'max', 'value'];
const doubtsOf = (r, find, today) => {
  const [a, fields] = [r.after, TYPES[r.type].fields];
  const out = [];
  if (fields.quote && a.quote) {
    for (const k of ORDER_OF_TRUST) if (typeof a[k] === 'number' && a[k] !== r.before?.[k] && !hasNumber(a.quote, a[k])) out.push(`${fields[k].label}: числа ${String(a[k]).replace('.', ',')} нет в цитате`);
    const lost = numbersIn(a.text).filter((x) => !x.some((v) => hasNumber(a.quote, v) || ORDER_OF_TRUST.some((k) => a[k] === v)));
    if (lost.length) out.push(`${fields.text.label}: есть числа, которых нет в цитате`);
  }
  if (a.unit === 'pct' && a.value > 100) out.push('Больше 100%');
  if (a.to && a.to < today) out.push('Срок действия уже прошёл');
  if (a.checkedOn > today) out.push('Дата проверки ещё не наступила');
  if (r.type === 'doc' && a.kind !== 'statement' && a.date > today) out.push('Дата документа ещё не наступила');
  const doc = a.docId && find(a.docId);
  if (doc?.date && a.to && a.to < doc.date) out.push('Перестало действовать раньше даты документа');
  return out;
};

/** Правки, у каждой из которых есть id: иначе на решение о ней нельзя сослаться. */
export const named = (file) => ({ ...file, changes: file.changes.map((c, i) => (isObj(c) && !c.id ? { ...c, id: `row-${i}` } : c)) });

/**
 * Проверка строк prepare(): для каждой { doubts: [текст], rival }.
 * rival — самая близкая запись о том же: { item, row?, fields, exact, more }. row — номер строки этого же файла, more — сколько ещё похожих.
 */
export const inspect = (state, rows, today) => {
  const live = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.after && !r.errors.length);
  const made = new Map(live.map(({ r }) => [r.id, r.after]));
  const find = (id) => made.get(id) ?? state.items[id];
  // Новый сервис может оказаться уже внесённым: дальше сравниваем так, будто это он и есть
  const alias = new Map();
  const real = (item) => refs(item).reduce((x, { field, id }) => (typeof x[field] === 'string' && alias.has(id) ? { ...x, [field]: alias.get(id) } : x), item);
  const serviceOf = (x) => { const acc = x.serviceId ? null : find(x.accountId); return x.serviceId ?? (acc && real(acc).serviceId); };
  // Условие сервиса относится и к его счетам, условия двух разных счетов — о разном
  const place = (a, b) => (a.txId || b.txId ? a.txId === b.txId : a.ruleId || b.ruleId ? a.ruleId === b.ruleId : a.accountId && b.accountId ? a.accountId === b.accountId : !!serviceOf(a) && serviceOf(a) === serviceOf(b));
  const touched = new Set(live.filter(({ r }) => r.before).map(({ r }) => r.id));
  const gone = new Set(rows.filter((r) => r.op === 'remove').map((r) => r.id));
  const closest = (r, i) => {
    if (r.before || !RULES[r.type]) return null;
    const mine = real(r.after);
    const old = list(state, r.type).filter((x) => !gone.has(x.id)).map((x) => ({ item: made.get(x.id) ?? x, ...compare(mine, made.get(x.id) ?? x, { place }) }));
    const near = live.filter((x) => x.i < i && !x.r.before && x.r.type === r.type).map((x) => ({ item: x.r.after, row: x.i, ...compare(mine, real(x.r.after), { place, strict: true }) }));
    const found = [...old, ...near].filter((x) => x.fields);
    // Сначала точный повтор, потом прежние записи, потом меньше расхождений
    found.sort((x, y) => y.exact - x.exact || (x.row !== undefined) - (y.row !== undefined) || x.fields.length - y.fields.length);
    return found.length ? { ...found[0], more: found.length - 1, touched: touched.has(found[0].item.id) } : null;
  };
  const out = rows.map((r) => ({ doubts: r.after && !r.errors.length ? doubtsOf(r, find, today) : [], rival: null }));
  // Сервисы первыми, за ними то, что на них ссылается
  const order = ['service', 'account', 'doc', 'route', 'law'];
  const rank = (t) => (order.includes(t) ? order.indexOf(t) : order.length);
  for (const { r, i } of [...live].sort((a, b) => rank(a.r.type) - rank(b.r.type) || a.i - b.i)) {
    out[i].rival = closest(r, i);
    if (out[i].rival && ['service', 'account', 'doc', 'route', 'law'].includes(r.type)) alias.set(r.id, alias.get(out[i].rival.item.id) ?? out[i].rival.item.id);
  }
  return out;
};

// ---------- сравнение по смыслу ----------
const COMPARED = ['term', 'route', 'law', 'note'];
const HIDE = ['id', 'type', 'updatedAt', 'docId', 'page', 'url', 'quote', 'source', 'checkedOn', 'checkAgain', 'confirmed', 'share', 'people'];
/**
 * Что уйдёт в ИИ для сравнения: { fresh, old }, записи с номерами n. Прежние берутся из снимка без личного
 * и только те, что касаются тех же сервисов и стран, что и новые.
 */
export const forCompare = (state, rows, today) => {
  const seen = stateOf(snapshot(state, { today, reads: [...COMPARED, 'service', 'account', 'rule'] }));
  const made = new Map(rows.filter((r) => r.after).map((r) => [r.id, r.after]));
  const find = (id) => made.get(id) ?? seen.items[id];
  const place = (x) => [x.serviceId, x.fromServiceId, x.toServiceId, find(x.accountId)?.serviceId, x.accountId, x.ruleId, x.country].filter(Boolean).map((v) => plain(find(v)?.name ?? v));
  const show = (x, n) => ({ n, kind: TYPES[x.type].label, ...filled(Object.fromEntries(Object.entries(x).filter(([k]) => !HIDE.includes(k) && Object.hasOwn(TYPES[x.type].fields, k) && !TYPES[x.type].fields[k].private)
    .map(([k, v]) => { const f = TYPES[x.type].fields[k]; return [f.label, f.t === 'ref' ? find(v)?.name : f.t === 'enum' ? f.options[v] : v]; }))) });
  const added = rows.map((r, n) => ({ r, n })).filter(({ r }) => r.op === 'add' && !r.errors.length && COMPARED.includes(r.type));
  const places = new Set(added.flatMap(({ r }) => place(r.after)));
  const touched = new Set(rows.filter((r) => r.before).map((r) => r.id));
  // Прежние записи базы знаний и правила государств уходят, только если владелец отметил, что агенту можно их читать. Лимиты видны всегда
  const mayRead = (x) => isShared(x) || (x.type !== 'note' && x.type !== 'law') || x.kind === 'limit';
  const kept = COMPARED.flatMap((t) => list(state, t)).filter(mayRead).filter((x) => !touched.has(x.id) && !(x.to < today)).filter((x) => { const p = place(x); return p.length ? p.some((v) => places.has(v)) : x.type !== 'law' && x.type !== 'note'; });
  return { fresh: added.map(({ r, n }) => show(r.after, n)), old: kept.map(show), ids: kept.map((x) => x.id) };
};
/** Пары из ответа добавляются только там, где приложение само ничего не нашло. */
export const withPairs = (state, rows, checks, pairs, ids) => checks.map((c, i) => {
  const p = pairs.find((x) => x.new === i);
  if (c.rival || !p) return c;
  const item = p.with === 'old' ? state.items[ids[p.n]] : rows[p.n].after;
  // Записи разного вида заменить одну другой нельзя
  return { ...c, rival: { item, ...(p.with === 'new' && { row: p.n }), fields: [], exact: false, more: 0, touched: item.type !== rows[i].type, why: p.text } };
});

// ---------- решение владельца ----------
/** Что можно выбрать для спорной строки: old — прежняя, new — новая вместо неё, both — обе, close — прежняя до даты новой. */
export const choices = (item, rival) => {
  const old = rival.item;
  const dated = rival.row === undefined && TYPES[item.type].fields.to && item.from && item.from > (old.from ?? '') && !(old.to < item.from);
  return ['old', ...(rival.touched ? [] : ['new']), 'both', ...(dated && !rival.touched ? ['close'] : [])];
};

/** Новые значения поверх прежней записи. Скрытое от агента, поля владельца и связи, о которых новая запись молчит, остаются. */
const over = (old, item) => {
  const set = {};
  for (const [k, f] of Object.entries(TYPES[old.type].fields)) {
    if (f.owner) continue;
    const next = k === 'due' && item.due ? [...new Map([...years(old), ...years(item)])].map(([year, date]) => ({ year, date })).sort((a, b) => a.year - b.year) : item[k];
    if (next === undefined ? !f.private && f.t !== 'ref' && old[k] !== undefined : JSON.stringify(next) !== JSON.stringify(old[k])) set[k] = next ?? null;
  }
  return set;
};

/**
 * Файл правок по решениям: picks[i] — true (принять), false (отклонить) или выбор из choices().
 * Ссылки на отклонённый повтор переходят на прежнюю запись.
 */
export const decide = (file, rows, checks, picks) => {
  const to = new Map();
  const drop = new Set(); const swap = new Map(); const extra = [];
  const taken = new Set();
  rows.forEach((r, i) => {
    const pick = picks[i]; const rival = checks[i].rival;
    if (!pick) { drop.add(i); return; }
    if (pick === true || pick === 'both') return;
    const old = rival.item;
    if (pick === 'old') { drop.add(i); to.set(r.id, old.id); return; }
    if (rival.row !== undefined) { drop.add(rival.row); to.set(old.id, r.id); return; }
    if (taken.has(old.id)) throw new Error('Одну прежнюю запись можно заменить только одной новой');
    taken.add(old.id);
    if (pick === 'close') { extra.push({ id: old.id, base: old.updatedAt, set: { to: addDays(r.after.from, -1) } }); return; }
    to.set(r.id, old.id);
    swap.set(i, old);
  });
  const last = (id) => { let x = id; for (let n = 0; to.has(x) && n <= to.size; n++) x = to.get(x); return x; };
  const relink = (item) => refs(item).reduce((x, { field }) => ({ ...x, [field]: Array.isArray(x[field]) ? x[field].map(last) : last(x[field]) }), item);
  const changes = rows.flatMap((r, i) => {
    if (drop.has(i)) return [];
    if (swap.has(i)) { const old = swap.get(i); const set = over(old, relink(r.after)); return Object.keys(set).length ? [{ id: old.id, base: old.updatedAt, set }] : []; }
    // Принимаем ровно то, что показано: если запись успела измениться, правка не пройдёт
    const c = { ...file.changes[i], ...(r.before && { base: r.before.updatedAt }) };
    if (!r.after || !isObj(c.set)) return [c];
    const linked = relink({ ...c.set, type: r.type });
    delete linked.type;
    return [{ ...c, set: linked }];
  });
  return { ...file, changes: [...extra, ...changes] };
};
