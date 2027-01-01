// Таблица банка → операции и остатки по валютам. Форматы не зашиты в код: столбцы находит приложение или агент,
// а их названия запоминаются в записи format. Поэтому новый или переставленный столбец чтению не мешает. Без DOM и сети.
import { decimalOf, detect, isDate, isMoney, isRest, lines, parseDate, parseMoney } from './statement.js';
import { plain } from './conflicts.js';

/** Столбцы, которые запоминает формат. Без даты и суммы таблицу не прочитать. */
export const ROLES = ['date', 'text', 'amount', 'debit', 'credit', 'currency', 'balance', 'fee', 'state'];
const whole = (c) => c.date >= 0 && (c.amount >= 0 || c.debit >= 0 || c.credit >= 0);

/** Похожи ли названия столбцов: одно начинается с другого («Importe» и «Importe ARS») или отличается парой букв. */
const alike = (a, b) => {
  if (a.length < 4 || b.length < 4) return false;
  if (a.startsWith(b) || b.startsWith(a)) return true;
  if (Math.abs(a.length - b.length) > 2 || Math.max(a.length, b.length) < 6) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce((out, up, j) => { out.push(j ? Math.min(up + 1, out[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i); return out; }, []);
  return row[b.length] <= 2;
};
const place = (name, heads) => {
  const exact = heads.indexOf(name);
  if (exact >= 0) return exact;
  const close = heads.flatMap((h, i) => (alike(name, h) ? [i] : []));
  return close.length === 1 ? close[0] : -1;
};
/** Шапка из строки head и всё, что под ней похоже на операции. */
const under = (rows, head) => ({
  names: rows[head].map((n, i) => n || `Столбец ${i + 1}`), head,
  data: rows.slice(head + 1).filter((r) => r.some(isDate) && r.some(isMoney)),
});
/** Таблица в знакомом формате или null. Пропал хоть один нужный столбец — формат не подходит, лучше разобрать заново. */
const known = (rows, format) => {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const heads = rows[i].map(plain);
    const cols = Object.fromEntries(ROLES.map((r) => [r, format.roles[r] ? place(format.roles[r], heads) : -1]));
    const found = Object.values(cols).filter((c) => c >= 0);
    if (!whole(cols) || new Set(found).size !== found.length || ROLES.some((r) => format.roles[r] && cols[r] < 0)) continue;
    const table = under(rows, i);
    if (table.data.length) return { ...table, cols, order: format.order ?? 'dmy', flip: !!format.flip, format };
  }
  return null;
};
const round = (v) => Math.round(v * 1e8) / 1e8 || 0;
const CENT = 0.011;
/** Остатки по столбцу «Остаток»: строки могут идти и от старых к новым, и наоборот. broken — остатки не сходятся со строками. */
const chain = (rows) => {
  if (!rows.length || rows.some((r) => r.balance === undefined)) return null;
  const fits = (list) => list.slice(1).filter((r, i) => Math.abs(list[i].balance + r.amount - r.balance) < CENT).length;
  const back = [...rows].reverse();
  const down = fits(back) > fits(rows) || (fits(back) === fits(rows) && rows[0].date > rows.at(-1).date);
  const list = down ? back : rows;
  return { list, opening: round(list[0].balance - list[0].amount), closing: list.at(-1).balance, broken: fits(list) < (list.length - 1) * 0.9 };
};
/** Столбец остатка, который не узнали по названию: только в нём каждая строка продолжает предыдущую. */
const balanceBy = (found) => {
  const { cols, data, names } = found;
  if (cols.balance >= 0 || !whole(cols) || data.length < 3) return cols;
  const used = new Set(Object.values(cols));
  const balance = names.findIndex((_, i) => {
    if (used.has(i)) return false;
    const run = chain(lines(found, { ...found, cols: { ...cols, balance: i } }).out);
    return run && !run.broken;
  });
  return { ...cols, balance };
};
/** Как прочитать таблицу: по знакомому формату, а если его нет — по содержимому. null — операций в ней не видно. */
export const readTable = (rows, formats = []) => {
  for (const f of formats) { const t = known(rows, f); if (t) return t; }
  const found = detect(rows);
  if (!found.data.length) return null;
  const head = rows.indexOf(found.data[0]) - 1;
  return { ...found, cols: balanceBy(found), head: head >= 0 && !rows[head].some(isDate) ? head : -1, flip: false };
};
/** Поля записи format: названия столбцов вместо номеров. Без шапки запоминать нечего. */
export const learn = ({ names, head, cols, order, flip }) => {
  if (!(head >= 0) || !whole(cols)) return null;
  const roles = Object.fromEntries(ROLES.filter((r) => cols[r] >= 0).map((r) => [r, plain(names[cols[r]])]));
  return Object.values(roles).every(Boolean) ? { roles, order, ...(flip && { flip: true }) } : null;
};

/** Что смущает в прочитанном: чем меньше, тем вернее. 0 — вопросов нет. */
export const doubts = ({ table, parts, bad }) => (whole(table.cols) ? 0 : 100) + bad + (table.unsure ? 10 : 0) + (parts.length ? 0 : 50) + parts.filter((p) => p.off !== null && p.off !== 0).length * 20;

const EDGE = {
  opening: /saldo (inicial|anterior)|initial.?balance|opening|(остат|баланс|сальдо).*(начал|входящ)|(начал|входящ).*(остат|баланс|сальдо)/i,
  closing: /saldo (final|actual|al\b)|final.?balance|closing|(остат|баланс|сальдо).*(конец|конеч|исходящ)|(конеч|исходящ).*(остат|баланс|сальдо)/i,
};
/** Валюта, названная над таблицей: «Moneda | Dólares». Песо понимаем как аргентинские. '' — не названа или незнакома. */
const NAMES = [[/^d[oó]lar|^dollar|^доллар/i, 'USD'], [/^euro|^евро/i, 'EUR'], [/^pesos?\b/i, 'ARS'], [/^рубл/i, 'RUB']];
const stated = (rows, { head }) => {
  for (const r of rows.slice(0, Math.max(head, 0))) {
    const at = r.findIndex((c) => /^(moneda|currency|валюта|divisa)\s*:?$/i.test(c));
    const word = at < 0 ? '' : r.slice(at + 1).find(Boolean) ?? '';
    if (word) return /^[A-Z]{3,4}$/.test(word) ? word : NAMES.find(([re]) => re.test(word))?.[1] ?? '';
  }
  return '';
};
/**
 * Свежие строки без остатка банк ещё не провёл: они могут измениться и придут в следующей выписке, поэтому сейчас их не берём.
 * Только если они стоят с нового края, а остальные строки сходятся с остатками.
 */
const posted = (list) => {
  const has = (r) => r.balance !== undefined;
  const [from, to] = [list.findIndex(has), list.findLastIndex(has) + 1];
  const rest = list.slice(Math.max(from, 0), to);
  const run = rest.length > 1 && rest.length < list.length ? chain(rest) : null;
  return run && !run.broken && (run.list[0] === rest[0] ? from === 0 : to === list.length) ? rest : list;
};
/** Остаток, подписанный над таблицей или под ней: число справа от подписи или под ней. */
const labelled = (rows, table, key) => {
  const skip = new Set([...table.data.filter((r) => !isRest(r, table.cols)), table.head >= 0 ? rows[table.head] : null]);
  for (const [i, r] of rows.entries()) {
    const at = skip.has(r) ? -1 : r.findIndex((c) => EDGE[key].test(c));
    if (at < 0) continue;
    const near = r.slice(at + 1).find(isMoney) ?? (skip.has(rows[i + 1]) ? undefined : [rows[i + 1]?.[at]].find((c) => c && isMoney(c)));
    const own = near ?? /[-−]?[\d.,\s]*\d$/.exec(r[at])?.[0];
    const v = own ? parseMoney(own.trim(), decimalOf([own])) : NaN;
    if (Number.isFinite(v)) return v;
  }
  return undefined;
};

/** Выписка по одной валюте. off — расхождение строк с остатками, none — что ставить, если остатков нет. */
const part = (currency, list, opening, closing, none = null, waiting = 0) => {
  const known = opening !== undefined && closing !== undefined;
  const sum = list.reduce((s, l) => s + l.amount, 0);
  return { currency, opening, closing, ...(waiting && { waiting }), off: known ? round(Math.round((opening + sum - closing) * 100) / 100) : none,
    lines: list.map(({ date, amount, text }) => ({ date, amount, text })).sort((a, b) => a.date.localeCompare(b.date)) };
};

/**
 * Прочитанная таблица → выписки, по одной на валюту: [{ currency, lines, opening, closing, off }] и bad — непрочитанные строки.
 * off — насколько строки расходятся с остатками из самого файла, null — сверить не с чем. waiting — сколько свежих строк банк ещё не провёл. Так видно, что столбцы поняты верно.
 */
export const statements = (rows, table) => {
  const { out, bad } = lines(table, table);
  const by = {}; const named = stated(rows, table);
  for (const l of out) (by[l.currency] ??= []).push(l);
  const single = Object.keys(by).length === 1;
  const parts = Object.entries(by).map(([code, all]) => {
    const currency = code || named; const list = posted(all);
    const run = chain(list);
    const opening = (single ? labelled(rows, table, 'opening') : undefined) ?? (run?.broken ? undefined : run?.opening);
    const closing = (single ? labelled(rows, table, 'closing') : undefined) ?? (run?.broken ? undefined : run?.closing);
    return part(currency, run?.list ?? list, opening, closing, run?.broken ? NaN : null, all.length - list.length);
  });
  return { parts, bad };
};
/** Можно ли записывать без вопросов: всё прочитано, и строки сошлись с остатками. */
export const sure = (table, { parts, bad }) => whole(table.cols) && !bad && parts.length > 0 && parts.every((p) => p.off === 0);

/** За период операций не было: в файле только строки остатков. */
export const isEmpty = ({ data, cols }, { parts, bad }) => !parts.length && !bad && data.every((r) => isRest(r, cols) && r.some((c) => EDGE.opening.test(c) || EDGE.closing.test(c)));

/** Ответ агента о PDF или снимке → то же, что из таблицы. */
export const fromPaper = (got) => {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  const rows = list(got?.rows);
  const balances = list(got?.balances);
  // Остаток за период не изменился, значит операций и правда не было
  if (!rows.length && balances.length && balances.every((b) => Number.isFinite(b.opening) && b.opening === b.closing)) return { bad: 0, parts: [] };
  if (!rows.length) throw new Error('Операций в выписке не нашлось');
  const code = (x) => String(x.currency ?? '').trim().toUpperCase();
  const only = new Set([...rows, ...balances].map(code).filter(Boolean)).size === 1 ? [...rows, ...balances].map(code).find(Boolean) : '';
  const by = {}; let bad = 0;
  for (const r of rows) {
    const date = parseDate(String(r.date ?? ''));
    if (!date || !Number.isFinite(r.amount) || !r.amount) { bad++; continue; }
    (by[code(r) || only] ??= []).push({ date, amount: round(r.amount), text: String(r.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) });
  }
  const num = (v) => (Number.isFinite(v) ? v : undefined);
  return { bad, parts: Object.entries(by).map(([currency, lines]) => {
    const b = balances.find((x) => (code(x) || only) === currency);
    return part(currency, lines, num(b?.opening), num(b?.closing));
  }) };
};

/** Что увидит агент, если столбцы не поняты: начало и конец таблицы, длинный текст обрезан. */
export const sample = (rows) => {
  const cut = (r, n) => ({ n, cells: r.slice(0, 40).map((c) => c.slice(0, 60)) });
  const head = rows.slice(0, 25).map(cut);
  return rows.length <= 28 ? rows.map(cut) : [...head, ...rows.slice(-3).map((r, i) => cut(r, rows.length - 3 + i))];
};
/** Ответ агента о столбцах → таблица или null. Номерам не верим: столбец должен быть в таблице и содержать даты и суммы. */
export const fromLayout = (got, rows) => {
  const head = Number.isInteger(got?.head) && got.head >= 0 && got.head < rows.length ? got.head : -1;
  if (head < 0) return null;
  const table = under(rows, head);
  const width = Math.max(0, ...table.data.map((r) => r.length));
  const cols = Object.fromEntries(ROLES.map((r) => [r, Number.isInteger(got[r]) && got[r] >= 0 && got[r] < width ? got[r] : -1]));
  if (!whole(cols) || !table.data.some((r) => isDate(r[cols.date] ?? ''))) return null;
  return { ...table, names: Array.from({ length: width }, (_, i) => table.names[i] ?? `Столбец ${i + 1}`), cols, order: got.order === 'mdy' ? 'mdy' : 'dmy', flip: got.flip === true };
};
