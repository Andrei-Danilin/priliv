// Что из прочитанного документа или страницы подставить в форму записи плана, а что только показать рядом с введённым.
// Чистые функции без DOM и сети.
import { occurrences, addDays, addMonths, parseNum } from './domain.js';
import { isCurrency, isDate, webUrl } from './schema.js';
import { dayYear, field, num, plural } from './format.js';

const AHEAD = 13; // месяцев вперёд ищем ближайшую дату: хватает и на оплату раз в год
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const everyText = (freq, n) => {
  if (freq === 'once') return 'один раз';
  if (freq === 'week') return n === 1 ? 'каждую неделю' : `раз в ${n} ${plural(n, 'неделю', 'недели', 'недель')}`;
  return n === 1 ? 'каждый месяц' : n === 12 ? 'раз в год' : `раз в ${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`;
};

/**
 * Ответ модели о цене и сроках → { items: [{ key, label, text, values }], note }. values — значения полей формы, у повтора { freq, interval }.
 * Прошедшая дата платежа переносится на ближайшую по расписанию. Валюта не из списка владельца в форму не ставится.
 */
export const planItems = (plan, { currencies, today }) => {
  const items = []; const notes = [];
  const add = (key, label, say, values) => items.push({ key, label, text: say, values });
  const name = text(plan?.name).slice(0, 60);
  if (name) add('name', 'Название', name, { name });
  const { amount, currency } = plan ?? {};
  if (Number.isFinite(amount) && amount > 0 && isCurrency(currency)) {
    if (currencies.includes(currency)) add('price', 'Сумма', `${num(amount)} ${currency}`, { amount: field(amount), currency });
    else notes.push(`Цена ${num(amount)} ${currency}: такой валюты нет в твоём списке, добавь её в настройках.`);
  }
  const interval = plan?.interval ?? 1;
  const repeat = ['once', 'week', 'month'].includes(plan?.freq) && Number.isInteger(interval) && interval >= 1 && interval <= 99 ? { freq: plan.freq, interval } : null;
  if (repeat) add('repeat', 'Повтор', everyText(repeat.freq, interval), repeat);
  const end = isDate(plan?.end) ? plan.end : undefined;
  if (end < today) notes.push(`Срок уже закончился: ${dayYear(end)}.`);
  else if (isDate(plan?.start)) {
    const dates = plan.start >= today ? [plan.start] : repeat ? occurrences({ ...repeat, start: plan.start, end }, today, addMonths(addDays(today, 1), Math.max(AHEAD, interval + 1))) : [];
    // От 28 февраля расписание пошло бы по 28-м числам: берём дату с тем же числом, что в документе
    const start = (repeat?.freq === 'month' && dates.find((d) => d.slice(8) === plan.start.slice(8))) || dates[0];
    if (start) add('start', 'Ближайшая дата', dayYear(start), { start });
    if (start !== dates[0]) notes.push(`Платёж ${dayYear(dates[0])} в план не войдёт: в этом месяце нет ${Number(plan.start.slice(8))}-го числа.`);
  }
  if (end >= today) add('end', 'Последняя дата', dayYear(end), { end });
  const url = text(plan?.site) && webUrl(plan.site);
  if (url) add('url', 'Адрес сервиса', url, { url });
  return { items, note: notes.join(' ') };
};

const equal = (key, a, b) => (key === 'amount' ? parseNum(a ?? '') === parseNum(b) : (a ?? '') === String(b));
/**
 * Сравнение с тем, что уже в форме: fill — подставить, differ — показать рядом. Введённое владельцем не меняется.
 * v — значения формы, touched — поля, которые он трогал, saved — запись плана уже была.
 */
export const split = (items, v, { touched, saved }) => {
  const price = items.find((i) => i.key === 'price')?.values;
  const free = { name: !v.name?.trim(), price: !v.amount?.trim() && !(touched.has('currency') && v.currency !== price?.currency), url: !v.url?.trim(), end: !v.end && !saved && !touched.has('end'), repeat: !saved && !['freq', 'every', 'unit'].some((k) => touched.has(k)), start: !saved && !touched.has('start') };
  const fresh = items.filter((i) => Object.entries(i.values).some(([k, x]) => !equal(k, v[k], x)));
  return { fill: fresh.filter((i) => free[i.key]), differ: fresh.filter((i) => !free[i.key] && i.key !== 'name') };
};
