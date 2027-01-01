// Разбор выписки CSV: кодировка, разделитель, столбцы, даты и суммы. Чистые функции без DOM и сети.
import { addDays, canPay, diffDays, feeDebit, list, pending, round8 } from './domain.js';
import { isLike, near } from './link.js';

/** Сумма до восьми знаков, нечисло — ноль. */
export const round = (v) => round8(v) || 0;

/** Банки отдают UTF-8, UTF-16, а старые выгрузки — кириллицу или латиницу Windows. */
export const decode = (bytes) => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* не UTF-8 */ }
  // В русском тексте такие байты идут подряд, в испанском стоят по одному
  let run = 0; let long = 0;
  for (const b of bytes) { run = b >= 0xc0 ? run + 1 : 0; if (run === 3) long++; }
  return new TextDecoder(long ? 'windows-1251' : 'windows-1252').decode(bytes);
};

const split = (text, sep) => {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === sep) { row.push(cell.trim()); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
};
/** Разделитель — тот, с которым больше всего строк одинаковой ширины. */
export const parseCsv = (text) => {
  const score = (rows) => {
    const widths = {};
    for (const r of rows) if (r.length > 1) widths[r.length] = (widths[r.length] ?? 0) + 1;
    return Math.max(0, ...Object.entries(widths).map(([w, n]) => n * 100 + Number(w)));
  };
  return [';', '\t', ',', '|'].map((sep) => split(text.replace(/^\ufeff/, ''), sep)).reduce((a, b) => (score(b) > score(a) ? b : a));
};

const real = (y, m, d) => {
  const s = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s) ? s : null;
};
/** order: 'dmy' или 'mdy'. Год впереди понятен без подсказки. */
export const parseDate = (s, order = 'dmy') => {
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/.exec(s);
  if (m) return real(m[1], m[2], m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/.exec(s);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : m[3];
  return order === 'mdy' ? real(y, m[1], m[2]) : real(y, m[2], m[1]);
};
export const isDate = (s) => !!(parseDate(s, 'dmy') ?? parseDate(s, 'mdy'));

const SIGN = '[-−–+]';
const UNIT = '(?:U\\$S|US\\$|[A-Za-z]{3,4}|[$€₽]|руб\\.?|р\\.)';
const MONEY = new RegExp(`^\\(?\\s*${SIGN}?\\s*${UNIT}?\\s*${SIGN}?\\s*[\\d.,'\\s\\u00a0\\u202f]*\\d[.,]?\\s*${UNIT}?\\s*${SIGN}?\\s*\\)?$`);
export const isMoney = (s) => MONEY.test(s) && !isDate(s);
const digits = (s) => s.replace(/[^\d.,]/g, '').replace(/^[.,]+(?=\D)|[.,]+$/g, '');
/** Дробный разделитель один на весь столбец: по одной сумме «1.500» его не узнать. */
export const decimalOf = (cells) => {
  for (const s of cells.map(digits)) {
    const last = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
    if (last < 0) continue;
    const c = s[last]; const other = c === '.' ? ',' : '.';
    if (s.includes(other)) return s.indexOf(c) === last ? c : other;
    if (s.indexOf(c) !== last) return other;
    if (s.length - last - 1 !== 3 || /^0?[.,]/.test(s)) return c;
  }
  return null;
};
export const parseMoney = (s, dec) => {
  if (!isMoney(s)) return NaN;
  const minus = /[-−–]/.test(s) || /^\(.*\)$/.test(s.trim());
  const v = Number(digits(s).split('').filter((c) => /\d/.test(c) || c === dec).join('').replace(',', '.'));
  return minus ? -v : v;
};

const HEAD = {
  balance: /saldo|balance|остаток/i,
  debit: /d[eé]bito|debit|cargo|retiro|egreso|списан|расход|дебет|withdraw|paid out/i,
  credit: /cr[eé]dito|credit|abono|dep[oó]sito|ingreso|зачислен|приход|поступлен|кредит|deposit|paid in/i,
  amount: /importe|monto|amount|сумма|valor|betrag/i,
  date: /fecha|date|дата|datum/i,
  text: /descrip|concepto|detalle|movimiento|описан|назначен|операци|основан|payee|narrative|memo|reference|merchant|name/i,
  currency: /moneda|currency|валюта|divisa/i,
  fee: /^(fee|fees|commission|comisi[oó]n|комиссия)$/i,
  state: /^(state|status|estado|статус)$/i,
};
const isCode = (s) => /^(?=.*\d)\S{8,}$/.test(s);
const most = (cells, test) => { const full = cells.filter(Boolean); return full.length > 0 && full.filter(test).length >= full.length * 0.6; };

/** Идут ли даты по порядку в любую сторону: по такой дате банк и провёл деньги. */
const inOrder = (cells) => { const d = cells.map((s) => parseDate(s) ?? s.slice(0, 10)); const up = (l) => l.every((x, i) => !i || l[i - 1] <= x); return up(d) || up([...d].reverse()); };
/** Находит шапку и столбцы. Номер столбца −1 значит «не нашёл»: приложение спросит. */
export const detect = (rows) => {
  const data = rows.filter((r) => r.some(isDate) && r.some(isMoney));
  const first = rows.indexOf(data[0]);
  const head = first > 0 && !rows[first - 1].some(isDate) ? rows[first - 1] : [];
  const width = Math.max(0, ...data.map((r) => r.length));
  const cols = Array.from({ length: width }, (_, i) => ({ i, name: head[i] ?? '', cells: data.map((r) => r[i] ?? '') }));
  const dates = cols.filter((c) => most(c.cells, isDate));
  const money = cols.filter((c) => most(c.cells, isMoney) && !HEAD.balance.test(c.name) && !HEAD.fee.test(c.name));
  const by = (from, key) => from.find((c) => HEAD[key].test(c.name))?.i ?? -1;
  const pair = [by(money, 'debit'), by(money, 'credit')];
  const two = pair[0] >= 0 && pair[1] >= 0 && pair[0] !== pair[1];
  const signed = money.find((c) => c.cells.some((s) => parseMoney(s, '.') < 0));
  const net = two ? undefined : money.find((c) => HEAD.amount.test(c.name) && /\bnet[oa]?\b/i.test(c.name))?.i; // комиссия уже вычтена
  const amount = two ? -1 : [net, by(money, 'amount'), signed?.i, money.find((c) => decimalOf(c.cells))?.i, money[0]?.i].find((i) => i >= 0) ?? -1;
  // Номера вроде 48d7fcf1-24fd-4b6b — тоже не описание, даже если столбец называется Reference
  const words = cols.filter((c) => !dates.includes(c) && !most(c.cells, isMoney) && !most(c.cells, isCode));
  // Служебные слова вроде available_money — не описание
  const size = (c) => c.cells.reduce((n, s) => n + (s.includes('_') ? 0 : s.length), 0);
  const text = by(words, 'text') >= 0 ? by(words, 'text') : words.reduce((a, c) => (!a || size(c) > size(a) ? c : a), null)?.i ?? -1;
  const named = dates.filter((c) => HEAD.date.test(c.name)); const days = named.length ? named : dates;
  const date = (days.find((c) => inOrder(c.cells)) ?? days[0])?.i ?? -1;
  const some = (order) => date >= 0 && data.every((r) => !r[date] || !isDate(r[date]) || parseDate(r[date], order));
  return {
    names: cols.map((c) => c.name || `Столбец ${c.i + 1}`), data,
    cols: { date, amount, debit: two ? pair[0] : -1, credit: two ? pair[1] : -1, text, currency: by(cols, 'currency'), balance: by(cols.filter((c) => most(c.cells, isMoney)), 'balance'), fee: net >= 0 ? -1 : by(cols.filter((c) => c.cells.some(isMoney)), 'fee'), state: by(cols, 'state') },
    order: some('dmy') || !some('mdy') ? 'dmy' : 'mdy', unsure: some('dmy') && some('mdy') && data.some((r) => !/^\d{4}/.test(r[date])),
  };
};

/** Операция не прошла или ещё не проведена: денег она не двигала. */
const VOID = /^(reverted|declined|failed|pending|cancell?ed|rejected|rechazad[oa]|cancelad[oa]|pendiente|отклонен[ао]?|отменен[ао]?|в обработке)$/i;
/** «Payment - Amount: USD5.00; Merchant: SHOP; Card No: …» → «Payment: SHOP». Остальной текст не меняется. */
const tidy = (s) => {
  const [head, kind] = /^([\p{L} ]{3,30}) - (?=.*;)/u.exec(s) ?? [];
  if (!kind) return s;
  const who = /\b(?:Merchant|Beneficiary|Sender): *([^;]+)/i.exec(s)?.[1].replace(/^\d\//, '').split('\\')[0];
  return `${kind}: ${who ?? s.slice(head.length).replace(/^(?:Transaction )?Amount[^;]*;\s*/i, '')}`;
};
/** В столбце описания одни и те же слова («Pago aprobado») — какие столбцы добавить, чтобы строки различались. */
const extra = (data, cols) => {
  const at = (i) => data.map((r) => r[i] ?? '');
  if (!(cols.text >= 0) || data.length < 10 || new Set(at(cols.text)).size > data.length / 10) return [];
  const used = new Set(Object.values(cols));
  return Array.from({ length: Math.max(...data.map((r) => r.length)) }, (_, i) => i).filter((i) => !used.has(i) && at(i).some(Boolean) && !at(i).some((s) => isDate(s) || isMoney(s)) && !most(at(i), isCode) && new Set(at(i)).size > 1);
};
/** Строка «Остаток на начало»: остаток есть, а суммы нет. Это не операция и не ошибка чтения. */
export const isRest = (r, { amount, debit, credit, balance }) => isMoney(r[balance] ?? '') && ![amount, debit, credit].some((i) => i >= 0 && r[i]);
/** Строки выписки со знаком: плюс — пришло, минус — списано. bad — строки, которые прочитать не удалось. balance — остаток после строки. */
export const lines = ({ data }, { cols, order, flip }) => {
  const cell = (r, i) => (i >= 0 ? r[i] ?? '' : '');
  const dec = (i) => decimalOf(data.map((r) => cell(r, i)));
  const [a, d, c, b, f] = [cols.amount, cols.debit, cols.credit, cols.balance, cols.fee].map((i) => dec(i ?? -1));
  const more = extra(data, cols);
  const say = (r) => tidy([cell(r, cols.text), ...more.map((i) => cell(r, i)).filter((s) => s && !s.includes('_'))].join(', ').replace(/\s+/g, ' ')).slice(0, 120);
  const out = []; let bad = 0;
  for (const r of data) {
    if (VOID.test(cell(r, cols.state ?? -1).trim()) || isRest(r, cols)) continue;
    const date = parseDate(cell(r, cols.date), order);
    let amount = cols.amount >= 0 ? parseMoney(cell(r, cols.amount), a) * (flip ? -1 : 1)
      : Math.abs(parseMoney(cell(r, cols.credit), c) || 0) - Math.abs(parseMoney(cell(r, cols.debit), d) || 0);
    amount = round8(amount - Math.abs(parseMoney(cell(r, cols.fee ?? -1), f) || 0));
    const balance = parseMoney(cell(r, cols.balance ?? -1), b);
    if (!date || !amount) { bad++; continue; }
    out.push({ date, amount, text: say(r), currency: cell(r, cols.currency).trim().toUpperCase(), ...(Number.isFinite(balance) && { balance }) });
  }
  return { out, bad };
};

/**
 * Сопоставляет строки с тем, что уже есть: twin — такая операция внесена (та же сумма, до 3 дней разницы),
 * due — ожидаемое событие плана (сумма в пределах 5 %, до 10 дней). Каждая запись подходит только одной строке.
 * left — операции счёта, которым строки не нашлось: [{ t, amount }], amount со знаком.
 */
export const compare = (state, account, rows, today) => {
  // Разделённая операция в банке осталась одним списанием, поэтому её части складываются
  const whole = new Map();
  for (const t of list(state, 'tx').filter((x) => x.kind !== 'transfer' && x.accountId === account.id && !(x.adjust && x.docId))) { // «не расписано» — это сами строки, а не операция
    const key = `${t.splitId ?? t.id}|${t.date}`; const amount = t.kind === 'income' ? t.amount : -t.amount;
    whole.set(key, { t: whole.get(key)?.t ?? t, amount: (whole.get(key)?.amount ?? 0) + amount });
  }
  // Отдельную комиссию перевода банк показывает своей строкой
  const moves = [...whole.values(), ...list(state, 'tx').filter((t) => t.kind === 'transfer').flatMap((t) => [
    ...(t.accountId === account.id ? [{ t, amount: -t.amount }] : []),
    ...(t.toAccountId === account.id ? [{ t, amount: t.toAmount }] : []),
    ...(feeDebit(state, t)?.[0] === account.id ? [{ t, amount: -t.fee }] : []),
  ])];
  const last = rows.reduce((m, r) => (r.date > m ? r.date : m), today);
  const due = pending(state, today, addDays(last, 10)).filter((p) => !p.approx && canPay(state, p.rule, account.id) && p.rule.kind !== 'transfer' && p.rule.currency === account.currency);
  const known = new Map(list(state, 'tx').filter((t) => t.note && t.category).sort((a, b) => a.updatedAt - b.updatedAt).map((t) => [t.note.toLowerCase(), t.category]));
  const take = (from, test, gap) => {
    const best = from.filter(test).sort((a, b) => gap(a) - gap(b))[0];
    if (best) from.splice(from.indexOf(best), 1);
    return best;
  };
  const twins = rows.map((r) => take(moves, (m) => Math.abs(m.amount - r.amount) < 0.005 && near(m.t.date, r.date, 3), (m) => Math.abs(diffDays(m.t.date, r.date)))?.t);
  const matched = rows.map((r, i) => {
    const foreign = !!r.currency && /^[A-Z]{3,4}$/.test(r.currency) && r.currency !== account.currency;
    const plan = twins[i] || foreign ? undefined : take(due, (p) => isLike(p, { kind: r.amount > 0 ? 'income' : 'expense', amount: Math.abs(r.amount), date: r.date }), (p) => Math.abs(diffDays(p.date, r.date)));
    return { ...r, twin: twins[i], due: plan, foreign, category: plan?.rule.category ?? known.get(r.text.toLowerCase()), fee: r.amount < 0 && /comisi[oó]n|commission|\bfee\b|комисси/i.test(r.text) };
  });
  return { rows: matched, left: moves };
};
