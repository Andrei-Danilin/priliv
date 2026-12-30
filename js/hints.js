// Подсказки при вводе операции: из прошлых записей, тарифов и условий счёта. Без DOM и сети, наружу ничего не уходит.
import * as D from './domain.js';

const RECENT = 90; // дней: давние привычки не подсказываем
const same = (s) => (s ?? '').trim().toLowerCase();
const newest = (a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt;
/** Введённое руками: у события плана и строки выписки заметка не выбор владельца. */
const typed = (state, kind) => D.list(state, 'tx').filter((t) => t.kind === kind && !t.ruleId && !t.docId && !t.adjust && same(t.note)).sort(newest);

/** Последняя такая же операция: по ней заполняются категория и счёт. */
export const lastLike = (state, kind, note) => (same(note) ? typed(state, kind).find((t) => same(t.note) === same(note)) ?? null : null);

/** Категория по названию расхода: как у прошлой такой же траты, иначе название само её содержит («Школа Марии» → «Школа»). */
export const guessCategory = (state, name, cats = D.categories(state)) => {
  const last = lastLike(state, 'expense', name)?.category;
  return cats.includes(last) ? last : cats.find((c) => same(name).includes(same(c)));
};

/** Операции, которые повторялись за последние 90 дней, частые первыми. От каждой — самая новая запись. */
export const frequent = (state, kind, today, limit = 4) => {
  const found = new Map();
  for (const t of typed(state, kind)) {
    if (t.date < D.addDays(today, -RECENT)) break;
    const x = found.get(same(t.note)) ?? { tx: t, n: 0 };
    x.n += 1; found.set(same(t.note), x);
  }
  return [...found.values()].filter((x) => x.n > 1).sort((a, b) => b.n - a.n || newest(a.tx, b.tx)).slice(0, limit).map((x) => x.tx);
};

const between = (state, fromId, toId) => D.list(state, 'tx').filter((t) => t.kind === 'transfer' && t.accountId === fromId && t.toAccountId === toId).sort(newest);
/** Каким способом последний раз переводил между этими счетами. */
export const lastWay = (state, fromId, toId) => between(state, fromId, toId).find((t) => t.route)?.route ?? null;

/** Какая доля отправленного дошла, без отдельной комиссии. null — по записи не понять. */
const arrived = (t) => {
  if (t.loss == null || (t.fee && (t.feeCurrency || t.feeAccountId))) return null;
  return ((t.amount + (t.fee ?? 0)) / t.amount) * (1 - t.loss / 100);
};
const middle = (list) => { const s = [...list].sort((a, b) => a - b); const i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };

/** Комиссия по условию счёта в валюте отправки. null — нет курса. */
const termFee = (t, amount, cur, rates) => {
  const own = (v) => D.convert(v, t.currency, cur, rates);
  if (t.unit === 'sum') return own(t.value);
  const [min, max] = [t.min, t.max].map((v) => (v == null ? undefined : own(v)));
  if (min === null || max === null) return null;
  return Math.min(Math.max((amount * t.value) / 100, min ?? 0), max ?? Infinity);
};
const active = (t, date) => !(t.from > date) && !(t.to < date);

/**
 * Что известно о цене перевода amount способом route на дату date.
 * tariff — цена по тарифу; got { value, pct, by } — сколько придёт: по тарифу, а без него по трём последним переводам;
 * fees [{ fee, currency, accountId, term }] — отдельная комиссия: по проверенным условиям счёта или как в прошлый раз (без term).
 */
export const transferHints = (state, { accountId, toAccountId, route, amount, date }) => {
  const [a, b] = [D.get(state, accountId), D.get(state, toAccountId)];
  if (!a || !b || a.id === b.id || !(amount > 0)) return { tariff: null, got: null, fees: [] };
  const rates = D.ratesOf(state);
  const past = between(state, a.id, b.id).filter((t) => t.route === route);
  const known = D.matchRoute(state, route, a.id, b.id);
  const tariff = known && D.routeCost(known, amount, rates);
  const fits = tariff?.full && !(amount < known.min) && !(amount > known.max);
  const shares = past.map(arrived).filter((x) => x > 0).slice(0, 3);
  const fair = D.convert(amount, a.currency, b.currency, rates);
  const got = fits && tariff.received > 0 ? { value: tariff.received, pct: tariff.pct, by: 'tariff' }
    : shares.length && fair ? { value: fair * middle(shares), pct: (1 - middle(shares)) * 100, by: 'past' } : null;

  // Условие «только для SWIFT» к другому способу не относится
  const ways = D.routeNames(state).map(same);
  const about = (t) => { const named = ways.filter((w) => same(t.text).includes(w)); return !named.length || named.includes(same(route)); };
  const terms = known ? [] : D.list(state, 'term').filter((t) => t.kind === 'transfer' && t.confirmed && ['pct', 'sum'].includes(t.unit) && t.value != null
    && (t.accountId === a.id || (a.serviceId && t.serviceId === a.serviceId)) && active(t, date) && about(t))
    .map((term) => ({ term, fee: termFee(term, amount, a.currency, rates), currency: a.currency })).filter((x) => x.fee > 0);
  const paid = past[0]?.fee ? past[0] : null;
  const before = paid && !(paid.feeAccountId && !D.get(state, paid.feeAccountId))
    ? [{ fee: paid.fee, currency: paid.feeCurrency ?? D.get(state, paid.feeAccountId)?.currency ?? a.currency, ...(paid.feeAccountId && { accountId: paid.feeAccountId }) }] : [];
  return { tariff, got, fees: [...before, ...terms].slice(0, 3) };
};

const REMIND = {
  subscription: ['Проверить дату списания', 'Пополнить счёт к списанию', 'Проверить цену и условия'],
  expense: ['Проверить, что списалось', 'Пополнить счёт заранее', 'Проверить сумму'],
  income: ['Проверить, что деньги пришли', 'Проверить сумму'],
  transfer: ['Проверить, что деньги пришли', 'Пополнить другим способом'],
};
/** О чём обычно напоминают у такой записи. */
export const remindTexts = (item) => REMIND[D.isSubscription(item) ? 'subscription' : item.kind] ?? [];
/** На какой день предложить напоминание: ближайшая дата расписания. next — сегодняшняя уже прошла, нужен следующий раз. */
export const remindDate = (rule, today, next = false) => {
  if (!rule.start) return today;
  const from = next ? D.addDays(today, 1) : today;
  if (rule.start >= from || rule.freq === 'once' || rule.freq === 'budget') return rule.start > from ? rule.start : from;
  return D.occurrences(rule, from, D.addMonths(from, (rule.interval || 1) + 1))[0] ?? from;
};
