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
  const items = []; let note = '';
  const add = (key, label, say, values) => items.push({ key, label, text: say, values });
  const name = text(plan?.name).slice(0, 60);
  if (name) add('name', 'Название', name, { name });
  const { amount, currency } = plan ?? {};
  if (Number.isFinite(amount) && amount > 0 && isCurrency(currency)) {
    if (currencies.includes(currency)) add('price', 'Сумма', `${num(amount)} ${currency}`, { amount: field(amount), currency });
    else note = `Цена ${num(amount)} ${currency}: такой валюты нет в твоём списке, добавь её в настройках.`;
  }
  const interval = plan?.interval ?? 1;
  const repeat = ['once', 'week', 'month'].includes(plan?.freq) && Number.isInteger(interval) && interval >= 1 && interval <= 99 ? { freq: plan.freq, interval } : null;
  if (repeat) add('repeat', 'Повтор', everyText(repeat.freq, interval), repeat);
  if (isDate(plan?.start)) {
    const [start] = plan.start >= today ? [plan.start] : repeat ? occurrences({ ...repeat, start: plan.start }, today, addMonths(addDays(today, 1), Math.max(AHEAD, interval + 1))) : [];
    if (start) add('start', 'Ближайшая дата', dayYear(start), { start });
  }
  if (isDate(plan?.end) && plan.end >= today) add('end', 'Последняя дата', dayYear(plan.end), { end: plan.end });
  const url = text(plan?.site) && webUrl(plan.site);
  if (url) add('url', 'Адрес сервиса', url, { url });
  return { items, note };
};

const equal = (key, a, b) => (key === 'amount' ? parseNum(a ?? '') === parseNum(b) : (a ?? '') === String(b));
/**
 * Сравнение с тем, что уже в форме: fill — подставить, differ — показать рядом. Введённое владельцем не меняется.
 * v — значения формы, touched — поля, которые он трогал, saved — запись плана уже была.
 */
export const split = (items, v, { touched, saved }) => {
  const free = { name: !v.name?.trim(), price: !v.amount?.trim(), url: !v.url?.trim(), end: !v.end, repeat: !saved && !['freq', 'every', 'unit'].some((k) => touched.has(k)), start: !saved && !touched.has('start') };
  const fresh = items.filter((i) => Object.entries(i.values).some(([k, x]) => !equal(k, v[k], x)));
  return { fill: fresh.filter((i) => free[i.key]), differ: fresh.filter((i) => !free[i.key] && i.key !== 'name') };
};
