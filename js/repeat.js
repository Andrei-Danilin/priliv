// Повтор записи: выбор периода в форме и запись плана по операции. Без DOM и сети.
import * as D from './domain.js';
import { input, select } from './fields.js';

export const FREQ = [['month1', 'Каждый месяц'], ['budget', 'Понемногу весь месяц'], ['once', 'Один раз'], ['week1', 'Каждую неделю'], ['week2', 'Раз в 2 недели'], ['month2', 'Раз в 2 месяца'], ['month3', 'Раз в 3 месяца'], ['month6', 'Раз в полгода'], ['month12', 'Раз в год'], ['custom', 'Другой период']];
export const schedule = (f) => { const m = /^(month|week)(\d+)$/.exec(f); return { freq: m ? m[1] : f, interval: m ? Number(m[2]) : 1 }; };
const UNITS = [['week', 'Недели'], ['month', 'Месяцы'], ['year', 'Годы']];
/** Повтор записи для полей формы. Периода нет в списке — «Другой период», иначе сохранение подменило бы его. */
export const repeatFields = ({ freq, interval }) => {
  if (freq !== 'week' && freq !== 'month') return { freq, every: '', unit: 'month' };
  const n = interval || 1;
  if (FREQ.some(([f]) => f === freq + n)) return { freq: freq + n, every: '', unit: 'month' };
  return freq === 'month' && n % 12 === 0 ? { freq: 'custom', every: n / 12, unit: 'year' } : { freq: 'custom', every: n, unit: freq };
};
export const readRepeat = (v) => {
  if (v.freq !== 'custom') return schedule(v.freq);
  const n = D.parseNum(v.every);
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error('Период: целое число от 1 до 99');
  return v.unit === 'year' ? { freq: 'month', interval: n * 12 } : { freq: v.unit, interval: n };
};
/** «Как часто» и свой период. Второе поле видно только при freq = custom, это делает форма. */
export const repeatInputs = (rep, fits) => `${select('Как часто', 'freq', FREQ.filter(([f]) => fits(f)), rep.freq)}
      <div class="two even" data-custom>${input('Раз в сколько', 'every', rep.every, 'inputmode="numeric" autocomplete="off" placeholder="4"')}${select('Период', 'unit', UNITS, rep.unit)}</div>`;
export const REPEAT = [['', 'Не повторять'], ...FREQ.filter(([f]) => /\d$/.test(f))];
/**
 * Запись плана по операции. Начинается с даты самой операции, поэтому та подтверждает первое событие (ruleId + ruleDate).
 * Повторы, прошедшие до сегодня, в план не попадают: остаток на счёте их уже учитывает.
 */
export const repeatRule = (tx, freq, currency, today, id) => ({
  id, type: 'rule', kind: tx.kind, name: tx.note || tx.category || 'Доход', amount: tx.amount, currency, accountId: tx.accountId, ...schedule(freq), start: tx.date,
  ...(tx.category && { category: tx.category }), ...(tx.groupId && { groupId: tx.groupId }), ...(tx.people && { people: tx.people }), ...(tx.date < today && { from: today }),
});
export const nextRepeat = (rule, today) => {
  const from = rule.start < today ? today : D.addDays(rule.start, 1);
  return D.occurrences(rule, from, D.addMonths(from, 13))[0];
};
