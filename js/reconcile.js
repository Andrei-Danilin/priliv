// Сверка счёта с выпиской: что сошлось, чего нет в приложении, чего нет в банке и почему отличается остаток. Без DOM и сети.
// Выписка — запись doc. Пока сверка открыта (open), в lines лежат все её строки, после закрытия — только не расписанные.
import * as D from './domain.js';
import { compare } from './statement.js';
import { SWAP } from './bybit.js';
import { guessCategory } from './hints.js';

const round = (v) => Math.round(v * 1e8) / 1e8 || 0;
const total = (list) => round(list.reduce((s, x) => s + x.amount, 0));
export const restId = (doc) => `rest-${doc.id}`;
const statementsOf = (state, accountId) => D.list(state, 'doc').filter((d) => d.kind === 'statement' && d.accountId === accountId && d.lines);
/** Последняя закрытая сверка счёта, except — без этой выписки. */
export const lastClosed = (state, accountId, except) => statementsOf(state, accountId).filter((d) => !d.open && d.id !== except).sort((a, b) => b.to.localeCompare(a.to))[0] ?? null;
export const openDocs = (state) => D.list(state, 'doc').filter((d) => d.kind === 'statement' && d.open && D.get(state, d.accountId)).sort((a, b) => a.from.localeCompare(b.from));

/**
 * С какого дня считать строки: после прошлой сверки, а в первый раз — с первой операции счёта.
 * Раньше приложение счёт не вело, и те траты уже учтены в начальном остатке.
 */
export const startOf = (state, doc) => {
  if (doc.since) return doc.since;
  const last = lastClosed(state, doc.accountId, doc.id);
  if (last) return last.to;
  const own = D.list(state, 'tx').filter((t) => (t.accountId === doc.accountId || t.toAccountId === doc.accountId) && t.docId !== doc.id).map((t) => t.date).sort()[0];
  if (own) return own > doc.to ? D.addDays(doc.to, 1) : own;
  // Операций ещё нет: остаток вписан сегодня и совпал — всё из выписки в нём уже есть
  const same = doc.closing !== undefined && Math.abs(doc.closing - (D.get(state, doc.accountId)?.opening ?? 0)) < 0.005;
  return same ? D.addDays(doc.to, 1) : doc.from;
};
/** Строки с номерами: по номеру черновик находит себя в выписке. */
const numbered = (doc) => doc.lines.map((l, i) => ({ ...l, i }));
/** Строки последнего дня прошлой сверки уже разобраны: выписку могли взять в середине дня. */
const unseen = (lines, last) => {
  const had = last.lines.filter((l) => l.date === last.to).map((l) => `${l.amount}|${l.text}`);
  return lines.filter((l) => { const i = l.date === last.to ? had.indexOf(`${l.amount}|${l.text}`) : -1; if (i >= 0) had.splice(i, 1); return i < 0; });
};

/** Черновики: строки без пары, с догадкой о категории. */
const drafts = (state, rows) => rows.filter((r) => !r.twin).map((r) => (r.amount < 0 && !r.category ? { ...r, category: guessCategory(state, r.text) } : r));

/**
 * Сверка: missing — строки, которых нет в приложении, extra — операции, которых нет в банке, same — сошлось, before — строк до начала учёта.
 * diff — остаток банка минус остаток приложения, earlier — разница, которая была ещё до этих строк, adjusted — прежнее выравнивание.
 * rest — сколько останется не расписанным, если закрыть сейчас. Без остатка в выписке bank и diff — null.
 */
export const reconcile = (state, doc, today) => {
  const account = D.get(state, doc.accountId);
  const since = startOf(state, doc);
  const last = lastClosed(state, doc.accountId, doc.id);
  const again = last?.to === since;
  const later = numbered(doc).filter((l) => l.date >= since);
  const fresh = again ? unseen(later, last) : later;
  const { rows, left } = compare(state, account, fresh, today);
  const inside = left.filter(({ t }) => (again ? t.date > since : t.date >= since) && t.date <= doc.to && t.date <= today);
  const [adjusts, extra] = [inside.filter(({ t }) => t.adjust), inside.filter(({ t }) => !t.adjust)];
  const missing = drafts(state, rows);
  const app = round(D.balances(state, doc.to < today ? doc.to : today)[account.id]);
  const bank = doc.closing ?? null;
  const diff = bank === null ? null : round(bank - app);
  const adjusted = total(adjusts);
  const rest = diff === null ? total(missing) : round(diff + total(extra));
  return { account, since, missing, extra, same: rows.filter((r) => r.twin), before: doc.lines.length - fresh.length, app, bank, diff, adjusted, rest,
    earlier: diff === null ? 0 : round(rest - total(missing) + adjusted) };
};

/** Операция из строки выписки: событие плана подтверждается, категория — как в прошлый раз. */
export const draftOf = (row, doc) => {
  const amount = Math.abs(row.amount);
  return { type: 'tx', kind: row.amount > 0 ? 'income' : 'expense', date: row.date, accountId: doc.accountId, amount, docId: doc.id,
    ...(row.text && { note: row.text }), ...(row.amount < 0 && row.category && { category: row.category }),
    ...(row.due && { ruleId: row.due.rule.id, ruleDate: row.due.date, ...(row.due.people && { people: D.fitPeople(row.due.people, row.due.amount, amount) }) }) };
};
/** Строку можно записать одним нажатием: известно, что это было. */
export const isClear = (row) => !!row.due || !!row.category;

/** Одной операцией — всё, что не расписали. Пометка adjust: бюджеты и декларации её не считают. */
const putRest = (state, doc, sum, today, now) => {
  const id = restId(doc);
  if (Math.abs(sum) < 0.005) return D.get(state, id) ? D.remove(state, id, now) : state;
  return D.put(state, { id, type: 'tx', kind: sum > 0 ? 'income' : 'expense', date: doc.to < today ? doc.to : today, accountId: doc.accountId, amount: Math.abs(sum), adjust: true, docId: doc.id, note: 'Не расписано по выписке', ...(sum < 0 && { category: D.ADJUST }) }, now);
};
/** Закрывает сверку: остаток становится как в банке, кроме операций, которых банк ещё не показал. Обмены между монетами биржи записываются переводами. */
export const closeDoc = (before, doc, today, now = Date.now()) => {
  const state = putSwaps(before, doc, today, now);
  const { rest, missing, since } = reconcile(state, doc, today);
  const lost = new Set(missing.map((r) => r.i));
  // Последний день остаётся целиком: следующая выписка может начаться с него же. ok — строка разобрана
  const lines = doc.lines.flatMap((l, i) => (lost.has(i) ? [l] : l.date === doc.to ? [{ ...l, ok: true }] : []));
  const { open, ...closed } = doc;
  return putRest(D.put(state, { ...closed, since, lines }, now), doc, rest, today, now);
};
/** Что осталось не расписанным в закрытой сверке: rows — строки, sum — их операция. */
export const restOf = (state, doc, today) => {
  const { rows } = compare(state, D.get(state, doc.accountId), numbered(doc).filter((l) => !l.ok), today);
  return { rows: drafts(state, rows), found: rows.filter((r) => r.twin), sum: signed(D.get(state, restId(doc))) };
};
const signed = (t) => (!t ? 0 : t.kind === 'income' ? t.amount : -t.amount);
/** Строку закрытой сверки расписали позже: её сумма уходит из общей операции, остаток счёта прежний. */
export const absorb = (state, doc, today, now = Date.now()) => {
  const { found, sum } = restOf(state, doc, today);
  if (!found.length) return state;
  const done = new Set(found.map((r) => r.i));
  return putRest(D.put(state, { ...doc, lines: doc.lines.map((l, i) => (done.has(i) ? { ...l, ok: true } : l)) }, now), doc, round(sum - total(found)), today, now);
};
/** Не расписанное по категориям, большое сверху: [{ name, amount, n }]. */
export const byCategory = (rows) => {
  const out = {};
  for (const r of rows) { const name = r.amount > 0 ? 'Поступления' : r.category ?? 'Непонятно что'; const x = out[name] ??= { name, amount: 0, n: 0 }; x.amount = round(x.amount + r.amount); x.n++; }
  return Object.values(out).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
};
const close = (a, b) => Math.abs(a + b) <= Math.abs(a) * 0.02;
/** Пара между двумя открытыми выписками: деньги ушли с одного своего счёта и пришли на другой. На бирже это и обмен USDC на USDT. { doc, row } или null. */
export const pairOf = (state, doc, row, today) => {
  const currency = D.get(state, doc.accountId)?.currency;
  for (const other of openDocs(state)) {
    const swap = doc.feed && other.feed && row.text === SWAP;
    if (other.accountId === doc.accountId || (D.get(state, other.accountId).currency !== currency && !swap)) continue;
    const hit = reconcile(state, other, today).missing.find((r) => (swap ? r.text === SWAP && r.amount * row.amount < 0 && close(r.amount, row.amount) : Math.abs(r.amount + row.amount) < 0.005) && Math.abs(D.diffDays(r.date, row.date)) <= 3);
    if (hit) return { doc: other, row: hit };
  }
  return null;
};
/** Перевод между своими счетами вместо двух операций. */
export const transferOf = (row, doc, pair) => {
  const [from, to] = row.amount < 0 ? [doc, pair.doc] : [pair.doc, doc];
  const [amount, toAmount] = [row, pair.row].sort((a, b) => a.amount - b.amount).map((r) => Math.abs(r.amount));
  return { type: 'tx', kind: 'transfer', date: row.amount < 0 ? row.date : pair.row.date, accountId: from.accountId, toAccountId: to.accountId, amount, toAmount, loss: Math.max(0, (1 - toAmount / amount) * 100), docId: doc.id };
};
/**
 * Объясняет ли строка разницу. Нет — она уже учтена: остаток поправили руками, и запись посчитала бы её второй раз.
 * Прежние выравнивания здесь не прибавляем обратно: они и есть такая правка.
 */
const explains = (state, doc, row, today) => { const { rest, missing } = reconcile(state, doc, today); const other = round(rest - total(missing)); return Math.abs(other) <= Math.abs(other + row.amount); };
/** Обмен монет, у которого нашлась вторая половина, и он ещё не учтён ни на одном из двух счетов. */
export const isFresh = (state, doc, row, pair, today) => explains(state, doc, row, today) && explains(state, pair.doc, pair.row, today);
const nextSwap = (state, doc, today) => {
  if (!doc.feed) return null;
  for (const row of reconcile(state, doc, today).missing.filter((r) => r.text === SWAP)) {
    const pair = pairOf(state, doc, row, today);
    if (pair && isFresh(state, doc, row, pair, today)) return transferOf(row, doc, pair);
  }
  return null;
};
/**
 * Записывает обмены монет переводами. Иначе сверка одной монеты прибавила бы их сама,
 * а на счёте другой они остались бы не списаны, и общая сумма выросла бы на обмен.
 */
export const putSwaps = (state, doc, today, now = Date.now()) => {
  const tx = nextSwap(state, doc, today);
  if (!tx) return state;
  const base = `swap-${tx.accountId}-${tx.date}-${tx.amount}`;
  let id = base;
  for (let n = 2; D.get(state, id); n++) id = `${base}-${n}`;
  return putSwaps(D.put(state, { ...tx, id }, now), doc, today, now);
};
/** Более ранняя открытая сверка того же счёта: её закрывают первой, иначе остатки собьются. */
export const before = (state, doc) => openDocs(state).find((d) => d.accountId === doc.accountId && d.id !== doc.id && d.to < doc.to) ?? null;
/** Удаляет сверку и её общую операцию. Записанные из неё операции остаются: их записал владелец. */
export const dropDoc = (state, doc, now = Date.now()) => {
  const kept = D.statementTxs(state, doc.id).filter((t) => t.id !== restId(doc)).reduce((s, { docId, ...t }) => D.put(s, t, now), state);
  return D.remove(putRest(kept, doc, 0, doc.to, now), doc.id, now);
};
const openFeed = (state, accountId) => openDocs(state).find((d) => d.accountId === accountId && d.feed);
/** С какого дня забирать движения напрямую: с последней сверки или с начала открытой, иначе с первой операции счёта, а без них за месяц. */
export const feedFrom = (state, accountId, today) => lastClosed(state, accountId)?.to ?? openFeed(state, accountId)?.since
  ?? D.list(state, 'tx').filter((t) => t.accountId === accountId || t.toAccountId === accountId).map((t) => t.date).sort()[0] ?? D.addDays(today, -30);
/** Сверка из движений биржи. Незаконченная прежняя обновляется, а не добавляется второй. since — счёт только что заведён, учёт с этого дня. null — нового нет и остаток верный. */
export const feedDoc = (state, { id, accountId, from, today, lines, closing, places, since }) => {
  const old = openFeed(state, accountId);
  const doc = { ...(old ?? { id, type: 'doc', kind: 'statement', name: 'Bybit', accountId, open: true, feed: 'bybit' }), from, to: today, lines, closing, ...(places && { places }), ...(since && { since }) };
  const got = reconcile(state, doc, today);
  return old || since || got.missing.length || Math.abs(got.diff) >= 0.005 ? doc : null;
};
/**
 * Счёт для монеты, которой в приложении ещё не было, и его сверка: { state, doc }. feed — то же, что у feedDoc().
 * Начальный остаток — сколько было на бирже на первый день, чтобы движения с того дня можно было записать.
 * near — счёт, на котором эта монета записана вместе с другой: из его начального остатка она вычитается, общая сумма прежняя.
 */
export const addCoin = (state, account, near, feed, now = Date.now()) => {
  const opening = round(feed.closing - total(feed.lines));
  const added = D.put(state, { ...account, opening }, now);
  const split = near ? D.moveBalance(added, near.id, -opening, { today: feed.today, opening: true }, now) : added;
  const doc = feedDoc(split, { ...feed, accountId: account.id, since: feed.from });
  return { state: D.put(split, doc, now), doc };
};
/** Похоже ли, что на счёте записаны обе монеты: его остаток почти равен их сумме и к ней ближе, чем к своей монете. */
export const isMixed = (state, account, own, other, today) => { const now = D.balances(state, today)[account.id]; const off = Math.abs(now - own - other); return off < Math.abs(now - own) && off <= (own + other) * 0.02; };
/** Сколько всего на бирже по счетам ids: { coins: [{ currency, sum }], usd, app }, app — сколько на них же в приложении. Без сверки счёт уже сходится, берём его остаток. */
export const feedTotal = (state, ids, today) => {
  const bal = D.balances(state, today);
  const coins = ids.map((id) => ({ currency: D.get(state, id).currency, sum: openFeed(state, id)?.closing ?? bal[id] }));
  const usd = (list) => { const v = list.map((c) => D.convert(c.sum, c.currency, 'USD', D.ratesOf(state))); return v.includes(null) ? null : round(v.reduce((s, x) => s + x, 0)); };
  return { coins, usd: usd(coins), app: usd(ids.map((id, i) => ({ currency: coins[i].currency, sum: bal[id] }))) };
};
/**
 * Деньги ушли с биржи: чаще всего это обмен на наличные или на счёт в другой валюте. Сколько пришло, знает только владелец.
 * Возвращает поля перевода: счёт и способ — как в прошлый раз, без него первый счёт наличных. null — строка не об этом.
 */
export const swapOf = (state, doc, row) => {
  if (!doc.feed || row.amount > 0 || row.due || row.category || !/withdraw|p2p|fiat|otc|sell/i.test(row.text)) return null;
  const { currency } = D.get(state, doc.accountId);
  const other = (id) => D.get(state, id) && D.get(state, id).currency !== currency;
  const last = D.list(state, 'tx').filter((t) => t.kind === 'transfer' && t.accountId === doc.accountId && other(t.toAccountId)).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt)[0];
  const toAccountId = last?.toAccountId ?? D.list(state, 'account').find((a) => D.isCash(state, a) && other(a.id))?.id;
  return toAccountId ? { kind: 'transfer', date: row.date, accountId: doc.accountId, toAccountId, amount: Math.abs(row.amount), docId: doc.id, ...(last?.route && { route: last.route }) } : null;
};
/** Дней без сверки, после которых о ней пора напомнить. */
const STALE = 35;
/** Счета, которые уже сверяли, но давно: [{ account, to }]. */
export const staleAccounts = (state, today) => D.list(state, 'account').flatMap((account) => {
  const last = lastClosed(state, account.id);
  return last && !openDocs(state).some((d) => d.accountId === account.id) && D.diffDays(last.to, today) > STALE ? [{ account, to: last.to }] : [];
}).sort((a, b) => a.to.localeCompare(b.to));
