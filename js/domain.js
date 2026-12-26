// Расчётное ядро: чистые функции без DOM и сети.
// Даты везде — строки 'YYYY-MM-DD', курсы — единиц валюты за 1 USD.

// Начальные списки. Свои хранятся в записи settings.
export const DEFAULT_CURRENCIES = ['USD', 'ARS', 'EUR', 'RUB', 'USDT'];
export const DEFAULT_CATEGORIES = ['Еда', 'Аренда', 'Школа', 'Кружки', 'Подписки', 'Транспорт', 'Здоровье', 'Дом', 'Досуг', 'Другое'];
export const DEFAULT_ROUTES = ['SWIFT', 'USDT', 'P2P', 'Обмен', 'Свой счёт'];

// ---------- даты ----------
const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const parts = (s) => s.split('-').map(Number);
const ms = (s) => { const [y, m, d] = parts(s); return Date.UTC(y, m - 1, d); };
const fromMs = (t) => new Date(t).toISOString().slice(0, 10);

export const localToday = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
export const addDays = (s, n) => fromMs(ms(s) + n * DAY);
export const diffDays = (a, b) => Math.round((ms(b) - ms(a)) / DAY);
export const daysInMonth = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const monthOf = (s) => s.slice(0, 7);

/** Прибавляет месяцы, сохраняя исходное число: 31 янв + 1 = 28 фев, + 2 = 31 мар. */
export const addMonths = (s, n) => {
  const [y, m, d] = parts(s);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${pad(nm)}-${pad(Math.min(d, daysInMonth(ny, nm)))}`;
};
export const endOfMonth = (s) => { const [y, m] = parts(s); return `${y}-${pad(m)}-${pad(daysInMonth(y, m))}`; };
const maxDate = (a, b) => (a > b ? a : b);

// ---------- состояние ----------
// { v: 1, items: { [id]: { id, type, updatedAt, deleted?, ... } } }
// Одинаковая структура записей делает слияние устройств тривиальным.
export const emptyState = () => ({ v: 1, items: {} });
export const list = (state, type) => Object.values(state.items).filter((i) => i.type === type && !i.deleted);
export const get = (state, id) => { const i = state.items[id]; return i && !i.deleted ? i : null; };

export const put = (state, item, now = Date.now()) => {
  const prev = state.items[item.id];
  const updatedAt = Math.max(now, prev ? prev.updatedAt + 1 : 0);
  return { ...state, items: { ...state.items, [item.id]: { ...item, updatedAt } } };
};
export const remove = (state, id, now = Date.now()) => {
  const prev = state.items[id];
  return prev ? put(state, { id, type: prev.type, deleted: true }, now) : state;
};

/** Документы и условия счёта. Удаляются вместе с ним. */
export const papersOf = (state, accountId) => ['doc', 'term'].flatMap((t) => list(state, t)).filter((i) => i.accountId === accountId);
export const removeAccount = (state, id, now = Date.now()) => papersOf(state, id).reduce((s, i) => remove(s, i.id, now), remove(state, id, now));

const sumOn = (state, accountId, txs, today) => txs.filter((t) => t.date <= today).reduce((s, t) => s + effects(t).filter(([id]) => id === accountId).reduce((x, [, d]) => x + d, 0), 0);
const shift = (state, id, by, now) => { const a = get(state, id); return a && by ? put(state, { ...a, opening: (a.opening || 0) + by }, now) : state; };
/** Операции выписки. doc.keep: остаток на сегодня уже верный, поэтому начальный сдвигается на их сумму. */
export const addStatement = (state, doc, txs, today, now = Date.now()) => {
  const next = [doc, ...txs].reduce((s, i) => put(s, i, now), state);
  return doc.keep ? shift(next, doc.accountId, -sumOn(state, doc.accountId, txs, today), now) : next;
};
export const statementTxs = (state, docId) => list(state, 'tx').filter((t) => t.docId === docId);
/** Отмена загрузки: удаляет выписку и её операции, остаток возвращается к тому, каким был без них. */
export const removeStatement = (state, docId, today, now = Date.now()) => {
  const doc = get(state, docId);
  const txs = statementTxs(state, docId);
  const next = [doc, ...txs].reduce((s, i) => remove(s, i.id, now), state);
  return doc.keep ? shift(next, doc.accountId, sumOn(state, doc.accountId, txs, today), now) : next;
};

/** Побеждает более поздняя правка записи; при равенстве — удаление. */
export const merge = (a, b) => {
  const items = { ...a.items };
  for (const [id, r] of Object.entries(b.items)) {
    const l = items[id];
    if (!l || r.updatedAt > l.updatedAt || (r.updatedAt === l.updatedAt && r.deleted && !l.deleted)) items[id] = r;
  }
  return { v: 1, items };
};
export const sameState = (a, b) => {
  const ka = Object.keys(a.items);
  return ka.length === Object.keys(b.items).length
    && ka.every((k) => b.items[k] && b.items[k].updatedAt === a.items[k].updatedAt && !!b.items[k].deleted === !!a.items[k].deleted);
};

// ---------- списки пользователя ----------
/** Валюты для выбора. Валюта, которая уже используется, остаётся в списке, даже если её убрали в настройках. */
export const currencies = (state) => {
  const st = get(state, 'settings');
  return [...new Set([...(st?.currencies ?? DEFAULT_CURRENCIES), ...(st?.base ? [st.base] : []), ...list(state, 'account').map((a) => a.currency), ...list(state, 'rule').map((r) => r.currency)])];
};
export const categories = (state) => get(state, 'settings')?.categories ?? DEFAULT_CATEGORIES;
export const routes = (state) => get(state, 'settings')?.routes ?? DEFAULT_ROUTES;
/** Валюты, для которых нужен курс к доллару. USDT приравнен к доллару. */
export const ratedCurrencies = (state) => currencies(state).filter((c) => c !== 'USD' && c !== 'USDT');

// ---------- валюты ----------
export const ratesOf = (state) => {
  const r = get(state, 'rates');
  const out = { USD: 1, USDT: 1 };
  for (const [c, x] of Object.entries(r?.values ?? {})) if (x?.v > 0) out[c] = x.v;
  out.USD = 1;
  return out;
};
/**
 * Автообновление курсов. Метка чуть новее записи, на которой основано, а не «сейчас»:
 * иначе устройство, ещё не видевшее ручной курс с другого, победило бы его при слиянии.
 * Случайная добавка разводит метки двух устройств, обновившихся от одной записи.
 */
export const refreshRates = (state, got, today) => {
  const cur = get(state, 'rates') ?? { id: 'rates', type: 'rates', arsSource: 'cripto', values: {} };
  const values = { ...cur.values };
  for (const [c, v] of Object.entries(got)) if (!values[c]?.manual) values[c] = { v };
  return put(state, { ...cur, values, date: today }, (cur.updatedAt ?? 0) + 1 + Math.floor(Math.random() * 1000));
};
/** null, если курса нет: лучше показать «нет курса», чем неверную сумму. */
export const convert = (amount, from, to, rates) => {
  if (from === to) return amount;
  if (!rates[from] || !rates[to]) return null;
  return (amount / rates[from]) * rates[to];
};
/** Доля, потерянная на переводе относительно рыночного курса, в процентах. */
export const transferLoss = (sent, fromCur, received, toCur, rates) => {
  const fair = convert(sent, fromCur, toCur, rates);
  return fair ? (1 - received / fair) * 100 : null;
};

// ---------- остатки ----------
const effects = (tx) => {
  if (tx.kind === 'income') return [[tx.accountId, tx.amount]];
  if (tx.kind === 'expense') return [[tx.accountId, -tx.amount]];
  return [[tx.accountId, -tx.amount], [tx.toAccountId, tx.toAmount]];
};
export const balances = (state, onDate) => {
  const out = Object.fromEntries(list(state, 'account').map((a) => [a.id, a.opening || 0]));
  for (const tx of list(state, 'tx')) {
    if (onDate && tx.date > onDate) continue;
    for (const [id, d] of effects(tx)) if (id in out) out[id] += d;
  }
  return out;
};

// ---------- план ----------
// rule.freq: 'once' | 'week' | 'month' | 'budget'; rule.interval — каждые N недель/месяцев
export const occurrences = (rule, from, to) => {
  const until = rule.end && rule.end < to ? rule.end : to;
  const start = rule.start;
  if (rule.freq === 'once') return start >= from && start <= until ? [start] : [];
  const step = Math.max(1, rule.interval || 1);
  const out = [];
  for (let i = 0; i < 2000; i++) {
    const d = rule.freq === 'week' ? addDays(start, 7 * step * i) : addMonths(start, step * i);
    if (d > until) break;
    if (d >= from) out.push(d);
  }
  return out;
};

/** Сумма на дату с учётом индексации: +pct % начиная с index.next и далее каждые index.every месяцев. */
export const amountAt = (rule, date) => {
  const ix = rule.index;
  if (!ix || !ix.pct || !ix.next || date < ix.next) return rule.amount;
  const every = Math.max(1, ix.every || 1);
  let steps = 1;
  while (steps < 600 && addMonths(ix.next, every * steps) <= date) steps++;
  return rule.amount * (1 + ix.pct / 100) ** steps;
};

/**
 * Смена расписания действует с сегодняшнего дня (rule.from): иначе прошлые даты нового
 * расписания не совпали бы с уже подтверждёнными и вернулись как «опоздавшие».
 */
export const reschedule = (prev, next, today) => {
  const same = prev && prev.start === next.start && prev.freq === next.freq && (prev.interval || 1) === (next.interval || 1);
  if (prev && !same && next.freq !== 'budget' && next.start < today) return { ...next, from: today };
  return same && prev.from ? { ...next, from: prev.from } : next;
};

const doneSet = (state) => new Set(list(state, 'tx').filter((t) => t.ruleId).map((t) => `${t.ruleId}|${t.ruleDate}`));

const openDates = (rule, done, to) => {
  const skips = new Set(rule.skips ?? []);
  return occurrences(rule, rule.from > rule.start ? rule.from : rule.start, to).filter((d) => !done.has(`${rule.id}|${d}`) && !skips.has(d));
};
const hasAccounts = (state, rule) => !!get(state, rule.accountId) && (rule.kind !== 'transfer' || !!get(state, rule.toAccountId));

/** Правила, которые выпали из прогноза только потому, что их счёт удалён. */
export const orphanRules = (state, today) => {
  const done = doneSet(state);
  const ahead = (r) => (r.freq === 'budget' ? !(r.end && r.end < today)
    : openDates(r, done, addMonths(maxDate(r.start, today), Math.max(12, r.interval || 1))).length > 0);
  return list(state, 'rule').filter((r) => !r.paused && !hasAccounts(state, r) && ahead(r));
};

/** Ещё не подтверждённые события плана (кроме бюджетов) с номинальной датой не позже to. */
export const pending = (state, today, to) => {
  const done = doneSet(state);
  const out = [];
  for (const rule of list(state, 'rule')) {
    if (rule.freq === 'budget' || rule.paused || !hasAccounts(state, rule)) continue;
    for (const date of openDates(rule, done, to)) {
      const latest = rule.kind === 'income' ? addDays(date, rule.delay || 0) : date;
      out.push({ rule, date, latest, when: maxDate(latest, today), late: latest < today, amount: amountAt(rule, date) });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.rule.name.localeCompare(b.rule.name)));
};

/** Бюджет («понемногу весь месяц»): сколько запланировано, потрачено и осталось в месяце. */
export const budgetMonth = (state, rule, month, today) => {
  const first = `${month}-01`;
  const last = endOfMonth(first);
  const from = maxDate(rule.start, first);
  const to = rule.end && rule.end < last ? rule.end : last;
  if (from > to) return null;
  const planned = amountAt(rule, from) * ((diffDays(from, to) + 1) / (diffDays(first, last) + 1));
  const rates = ratesOf(state);
  let spent = 0;
  for (const tx of list(state, 'tx')) {
    if (tx.kind !== 'expense' || tx.ruleId || tx.category !== rule.category || tx.date < from || tx.date > to || tx.date > today) continue;
    const acc = state.items[tx.accountId];
    if (acc) spent += convert(tx.amount, acc.currency, rule.currency, rates) ?? 0;
  }
  return { planned, spent, left: Math.max(0, planned - spent), from, to };
};

/** Средняя нагрузка правила в месяц, в валюте правила. */
export const monthlyAmount = (rule) => {
  if (rule.freq === 'once') return 0;
  if (rule.freq === 'week') return (rule.amount * 52) / 12 / (rule.interval || 1);
  return rule.amount / (rule.interval || 1);
};

/**
 * Прогноз по дням от today до конца месяца «текущий + months».
 * Доход учитывается по самой поздней ожидаемой дате, просроченное — сегодняшним днём.
 */
export const forecast = (state, today, months) => {
  const end = endOfMonth(addMonths(`${monthOf(today)}-01`, months));
  const n = diffDays(today, end) + 1;
  const base = get(state, 'settings')?.base ?? 'USD';
  const rates = ratesOf(state);
  const accounts = list(state, 'account');
  const byId = Object.fromEntries(accounts.map((a) => [a.id, a]));
  const start = balances(state, today);
  const delta = Object.fromEntries(accounts.map((a) => [a.id, new Float64Array(n)]));
  const missing = new Set();
  const events = [];
  const toBase = (amount, cur) => {
    const v = convert(amount, cur, base, rates);
    if (v === null) missing.add(rates[cur] ? base : cur);
    return v ?? 0;
  };
  const inAccount = (amount, cur, acc) => {
    const v = convert(amount, cur, acc.currency, rates);
    if (v === null) missing.add(rates[cur] ? acc.currency : cur);
    return v ?? 0;
  };
  const add = (id, date, amount) => { const i = diffDays(today, date); if (i >= 0 && i < n && delta[id]) delta[id][i] += amount; };

  // Уже внесённые операции с будущей датой
  for (const tx of list(state, 'tx')) {
    if (tx.date <= today || tx.date > end || !byId[tx.accountId]) continue;
    for (const [id, d] of effects(tx)) add(id, tx.date, d);
    const v = toBase(tx.amount, byId[tx.accountId].currency);
    const got = tx.kind === 'transfer' && byId[tx.toAccountId] ? toBase(tx.toAmount, byId[tx.toAccountId].currency) : 0;
    events.push({ date: tx.date, kind: tx.kind, name: tx.note || tx.category || 'Перевод', value: tx.kind === 'transfer' ? v - got : v, amount: tx.amount, currency: byId[tx.accountId].currency });
  }

  for (const p of pending(state, today, end)) {
    if (p.when > end) continue;
    const { rule } = p;
    const acc = byId[rule.accountId];
    const ev = { date: p.when, kind: rule.kind, name: rule.name, amount: p.amount, currency: rule.currency, late: p.late, ruleId: rule.id };
    if (rule.kind === 'transfer') {
      const to = byId[rule.toAccountId];
      const out = inAccount(p.amount, rule.currency, acc);
      const got = inAccount(p.amount, rule.currency, to) * (1 - (rule.loss || 0) / 100);
      add(acc.id, p.when, -out);
      add(to.id, p.when, got);
      ev.value = toBase(out, acc.currency) - toBase(got, to.currency);
    } else {
      const v = inAccount(p.amount, rule.currency, acc);
      add(acc.id, p.when, rule.kind === 'income' ? v : -v);
      ev.value = toBase(v, acc.currency);
    }
    events.push(ev);
  }

  for (const rule of list(state, 'rule')) {
    const acc = byId[rule.accountId];
    if (rule.freq !== 'budget' || rule.paused || !acc) continue;
    for (let m = 0; m <= months; m++) {
      const month = monthOf(addMonths(`${monthOf(today)}-01`, m));
      const b = budgetMonth(state, rule, month, today);
      if (!b || b.left <= 0 || b.to < today) continue;
      const from = maxDate(b.from, today);
      const days = diffDays(from, b.to) + 1;
      const v = inAccount(b.left, rule.currency, acc);
      for (let i = 0; i < days; i++) add(acc.id, addDays(from, i), -v / days);
      events.push({ date: b.to, spread: true, kind: 'expense', name: rule.name, amount: b.left, currency: rule.currency, value: toBase(v, acc.currency), ruleId: rule.id });
    }
  }

  const dates = Array.from({ length: n }, (_, i) => addDays(today, i));
  const total = new Array(n).fill(0);
  const free = new Array(n).fill(0);
  const perAccount = {};
  let startTotal = 0;
  let startFree = 0;
  for (const acc of accounts) {
    const s0 = toBase(start[acc.id], acc.currency);
    startTotal += s0;
    if (!acc.locked) startFree += s0;
    const series = new Array(n);
    let b = start[acc.id];
    for (let i = 0; i < n; i++) {
      b += delta[acc.id][i];
      series[i] = b;
      const v = toBase(b, acc.currency);
      total[i] += v;
      if (!acc.locked) free[i] += v;
    }
    perAccount[acc.id] = { series, topups: topups(series, dates) };
  }

  const monthRows = [];
  for (let m = 0; m <= months; m++) {
    const month = monthOf(addMonths(`${monthOf(today)}-01`, m));
    const ev = events.filter((e) => monthOf(e.date) === month).sort((a, b) => (a.date < b.date ? -1 : 1));
    const sum = (k) => ev.filter((e) => e.kind === k).reduce((s, e) => s + e.value, 0);
    const last = diffDays(today, endOfMonth(`${month}-01`));
    monthRows.push({ month, income: sum('income'), expense: sum('expense'), loss: sum('transfer'), end: total[last], endFree: free[last], events: ev });
  }
  return { base, dates, total, free, startTotal, startFree, accounts: perAccount, months: monthRows, missing: [...missing] };
};

/** Когда и сколько завести на счёт, чтобы он не ушёл в минус (по одному пополнению на месяц). */
export const topups = (series, dates) => {
  const out = [];
  let added = 0;
  let i = 0;
  while (i < series.length) {
    const month = monthOf(dates[i]);
    let min = Infinity;
    let first = null;
    for (; i < series.length && monthOf(dates[i]) === month; i++) {
      const v = series[i] + added;
      if (v < -0.005 && !first) first = dates[i];
      if (v < min) min = v;
    }
    if (first) { out.push({ date: first, amount: -min }); added += -min; }
  }
  return out;
};

/** Средние потери по маршрутам переводов. */
export const routeStats = (state) => {
  const g = {};
  for (const t of list(state, 'tx')) {
    if (t.kind !== 'transfer' || t.loss == null || !t.route) continue;
    const a = state.items[t.accountId]?.currency;
    const b = state.items[t.toAccountId]?.currency;
    if (!a || !b) continue;
    const k = `${t.route}|${a}|${b}`;
    g[k] ??= { route: t.route, from: a, to: b, n: 0, sum: 0 };
    g[k].n++;
    g[k].sum += t.loss;
  }
  return Object.values(g).map((x) => ({ ...x, avg: x.sum / x.n })).sort((a, b) => a.avg - b.avg);
};

// ---------- числа ----------
/** «1 234,56», «1.234,56», «1,234.56». Одиночный разделитель с тремя цифрами после («1.500») — тысячи. */
export const parseNum = (s, { thousands = true } = {}) => {
  let t = String(s ?? '').replace(/[\s\u00a0\u202f']/g, '');
  if (!/^-?[\d.,]+$/.test(t)) return NaN;
  const dot = t.lastIndexOf('.');
  const com = t.lastIndexOf(',');
  if (dot >= 0 && com >= 0) {
    const [th, dec] = dot > com ? [',', '.'] : ['.', ','];
    t = t.split(th).join('').replace(dec, '.');
  } else if (thousands && /^-?[1-9]\d{0,2}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else t = t.replace(',', '.');
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
};

export const toCsv = (state) => {
  const name = (id) => state.items[id]?.name ?? '';
  const cur = (id) => state.items[id]?.currency ?? '';
  // Ведущие = + - @ экранируются, чтобы таблица не приняла текст за формулу
  const q = (v) => { let s = String(v ?? ''); if (/^[=+@-]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [['date', 'kind', 'account', 'amount', 'currency', 'to_account', 'to_amount', 'to_currency', 'category', 'route', 'loss_pct', 'note']];
  for (const t of list(state, 'tx').sort((a, b) => (a.date < b.date ? -1 : 1))) {
    rows.push([t.date, t.kind, name(t.accountId), t.amount, cur(t.accountId), name(t.toAccountId), t.toAmount, cur(t.toAccountId), t.category, t.route, t.loss?.toFixed(2), t.note]);
  }
  return rows.map((r) => r.map(q).join(',')).join('\n');
};
