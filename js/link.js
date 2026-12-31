// Связь операции с записью плана: какая запись похожа, привязать, отвязать, чем запись закрыта. Без DOM и сети.
import * as D from './domain.js';
import { leftOut } from './entry.js';

const DAYS = 10; // насколько день оплаты расходится с планом
const PART = 0.05; // и насколько сумма
const NAME_DAYS = 31; // с тем же названием сумма может быть любой, а день — дальше
const YEAR = 12;
const near = (a, b, days) => Math.abs(D.diffDays(a, b)) <= days;
const plain = (s) => (s ?? '').trim().toLowerCase().replaceAll('ё', 'е');

/** Похожа ли оплата на событие плана p: тот же вид, близкие сумма (в валюте записи) и день. */
export const isLike = (p, { kind, amount, date }) => p.rule.kind === kind && Math.abs(p.amount - amount) <= p.amount * PART && near(p.date, date, DAYS);
/** Событие плана одной строкой, для поля выбора. */
export const eventKey = (p) => (p ? `${p.rule.id}|${p.date}` : '');

/** Событие, которое закрывает эта операция. null — она не из плана или запись плана удалена. */
export const eventOf = (state, tx) => {
  const rule = tx?.ruleId && D.get(state, tx.ruleId);
  if (!rule) return null;
  const date = D.isApprox(rule) && rule.freq === 'once' ? rule.start : tx.ruleDate;
  return date ? { rule, date, amount: D.amountAt(rule, date) } : null;
};
/** Неотмеченное в плане на год вперёд и то, что закрывает сама операция tx. */
export const openEvents = (state, today, tx) => {
  const own = eventOf(state, tx);
  const { [tx?.id]: _, ...items } = state.items;
  const open = D.pending({ ...state, items }, today, D.addMonths(today, YEAR));
  return own && !open.some((p) => eventKey(p) === eventKey(own)) ? [own, ...open] : open;
};
/** Что предложить в поле: у каждой записи ближайшая неотмеченная дата и события keep. */
export const choices = (events, kind, keep = []) => {
  const seen = new Set();
  const fits = events.filter((p) => p.rule.kind === kind);
  return fits.filter((p) => { const first = !seen.has(p.rule.id); seen.add(p.rule.id); return first || keep.includes(eventKey(p)); });
};
/** Событие, похожее на вводимую операцию: по названию или по счёту и сумме. */
export const suggest = (state, events, { kind, amount, date, accountId, note }) => {
  if (!date) return null;
  const currency = D.get(state, accountId)?.currency;
  const named = (p) => p.rule.kind === kind && !!plain(note) && plain(p.rule.name) === plain(note) && near(p.date, date, NAME_DAYS);
  const alike = (p) => !D.isApprox(p.rule) && (D.paidLater(p.rule) || p.rule.accountId === accountId) && p.rule.currency === currency && isLike(p, { kind, amount, date });
  const gap = (p) => Math.abs(D.diffDays(p.date, date));
  return events.filter((p) => named(p) || alike(p)).sort((a, b) => named(b) - named(a) || gap(a) - gap(b))[0] ?? null;
};

/** Операция с другой связью. p — событие плана, null — операция больше не из плана: группа и люди записи остаются у неё. */
export const relink = (state, tx, p) => {
  const { ruleId, ruleDate, inBudget, partial, ...own } = tx;
  if (!p) {
    const groupId = tx.kind === 'transfer' ? undefined : D.get(state, tx.groupId)?.id ?? D.get(state, ruleId)?.groupId;
    const people = tx.people ?? D.peopleOf(state, tx);
    return { ...own, ...(groupId && { groupId }), ...(people && { people }) };
  }
  const waits = tx.kind !== 'transfer' && !D.isApprox(p.rule) && leftOut(p.people, tx.people).length > 0; // оплачено не за всех
  return { ...own, ...(!own.note && { note: p.rule.name }), ruleId: p.rule.id, ruleDate: p.date, ...(tx.kind === 'expense' && p.rule.inBudget && { inBudget: true }), ...(waits && { partial: true }) };
};

/**
 * Правка записи плана. Дату разовой записи поправили на настоящий день оплаты — оплата остаётся с ней,
 * иначе запись вернулась бы неоплаченной. Дальний перенос — это уже новый платёж.
 */
export const saveRule = (state, prev, next, today, now = Date.now()) => {
  const out = D.put(state, D.reschedule(prev, next, today), now);
  if (prev?.freq !== 'once' || next.freq !== 'once' || prev.start === next.start || !near(prev.start, next.start, DAYS)) return out;
  return D.list(out, 'tx').filter((t) => t.ruleId === next.id && t.ruleDate === prev.start).reduce((s, t) => D.put(s, { ...t, ruleDate: next.start }, now), out);
};

/** Чем закрыта запись, которой больше нет в прогнозе: { state: 'paid' | 'skipped' | 'over', date }. */
export const closedAs = (state, rule) => {
  const last = D.list(state, 'tx').filter((t) => t.ruleId === rule.id).map((t) => t.date).sort().at(-1);
  if (rule.freq === 'once') return last ? { state: 'paid', date: last } : { state: rule.skips?.length ? 'skipped' : 'over' };
  return { state: 'over', date: rule.end };
};
