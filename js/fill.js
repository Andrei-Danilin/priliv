// Что из прочитанного документа или страницы подставить в форму записи плана или операции, а что только показать рядом с введённым.
// Чистые функции без DOM и сети.
import { occurrences, addDays, addMonths, convert, parseNum, list, get, routeNames } from './domain.js';
import { isCurrency, isDate, webUrl } from './schema.js';
import { dayYear, field, fine, num, plural, tidy } from './format.js';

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

/**
 * Прочитанный чек → то же { fill, differ, note } для формы операции. Сумма операции — всегда в валюте счёта (currency),
 * поэтому сумма в другой валюте сама не ставится: по курсу её можно только взять кнопкой (offer), а верно то, что списал банк.
 */
export const receiptFill = (plan, v, { currency, rates, touched, saved }) => {
  const items = []; const notes = [];
  const add = (key, label, say, values, free, offer) => {
    if (Object.entries(values).some(([k, x]) => !equal(k, v[k], x))) items.push({ key, label, text: say, values, free, ...(offer && { offer }) });
  };
  const name = text(plan?.name).slice(0, 60);
  if (name && !v.note?.trim()) add('note', 'Название', name, { note: name }, true);
  const { amount, currency: cur } = plan ?? {};
  if (plan?.exchange === true) notes.push('Похоже на обмен или перевод между своими счетами. Если так, выбери вверху «Перевод» и прочитай снимок ещё раз.');
  else if (Number.isFinite(amount) && amount > 0) {
    const say = `${num(amount)} ${isCurrency(cur) ? cur : ''}`.trim();
    const here = currency && isCurrency(cur) && cur !== currency ? convert(amount, cur, currency, rates) : null;
    if (!isCurrency(cur)) notes.push(`Сумма ${say}, но валюта не названа. Впиши сумму сам.`);
    else if (cur === currency) add('price', 'Сумма', say, { amount: field(amount) }, !v.amount?.trim());
    else if (here) add('price', 'Сумма', say, { amount: field(tidy(here)) }, false, `${num(tidy(here))} ${currency}`);
    else notes.push(currency ? `Сумма ${say}, а счёт в ${currency}, и курса нет. Впиши, сколько прошло по счёту.` : `Сумма ${say}. Выбери счёт.`);
  }
  if (isDate(plan?.date)) add('date', 'Дата', dayYear(plan.date), { date: plan.date }, !saved && !touched.has('date'));
  return { fill: items.filter((i) => i.free), differ: items.filter((i) => !i.free), note: notes.join(' ') };
};

const plainName = (s) => text(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** Названия совпали или одно входит в другое: «Superpago» и «Super Pago ARS». */
const alike = (a, b) => { const [x, y] = [plainName(a), plainName(b)]; return Math.min(x.length, y.length) > 2 && (x.includes(y) || y.includes(x)); };
const SIDES = {
  from: { field: 'accountId', label: 'Со счёта', name: 'from', cur: 'sentCurrency' },
  to: { field: 'toAccountId', label: 'На счёт', name: 'to', cur: 'gotCurrency' },
};
/** Счёт из документа: только в нужной валюте, сначала по названию банка или биржи, затем единственный или тот, что был в последнем таком переводе. */
const findAccount = (state, { field: key }, name, currency, except) => {
  const all = list(state, 'account').filter((a) => a.currency === currency && a.id !== except);
  const named = all.filter((a) => [a.name, a.serviceId && get(state, a.serviceId)?.name].some((n) => alike(n, name)));
  const from = named.length ? named : all;
  const last = from.length > 1 && list(state, 'tx').filter((t) => t.kind === 'transfer' && from.some((a) => a.id === t[key])).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt)[0];
  return { account: last ? get(state, last[key]) : from[0], named: named.length > 0, sure: from.length === 1 || !!last };
};

/**
 * Прочитанный снимок обмена или перевода → { fill, differ, note } для формы перевода. Счета подбираются здесь, на устройстве: их названия агенту не уходят.
 * Сумма ставится только на счёт в её валюте. own — счета в форме уже выбраны записью или планом.
 */
export const transferFill = (plan, v, { state, touched, saved, own }) => {
  const items = []; const notes = [];
  const add = (key, label, say, values, free) => { if (Object.entries(values).some(([k, x]) => !equal(k === 'toAmount' ? 'amount' : k, v[k], x))) items.push({ key, label, text: say, values, free }); };
  const p = plan ?? {};
  const chosen = { from: v.accountId, to: v.toAccountId };
  for (const [side, s] of Object.entries(SIDES)) {
    const currency = p[s.cur]; const name = text(p[s.name]);
    if (!isCurrency(currency)) continue;
    const { account, named, sure } = findAccount(state, s, name, currency, side === 'to' ? chosen.from : undefined);
    if (own || touched.has(s.field)) { // выбранный счёт не меняем, другой только предлагаем
      if (account && (named || get(state, chosen[side])?.currency !== currency)) add(side, s.label, account.name, { [s.field]: account.id }, false);
    } else if (account) {
      add(side, s.label, account.name, { [s.field]: account.id }, true);
      chosen[side] = account.id;
      if (name && !named) notes.push(`${s.label}: в документе «${name}», счёта с таким названием нет, выбран «${account.name}».`);
      else if (!sure) notes.push(`${s.label}: подходят несколько счетов, выбран «${account.name}».`);
    } else notes.push(`${s.label}: нет другого счёта в ${currency}. Добавь его или выбери счёт сам.`);
  }
  const way = text(p.way) && routeNames(state).find((r) => plainName(r) === plainName(p.way));
  if (way) add('way', 'Как переводил', way, { route: way }, !saved && !touched.has('route'));
  const sum = (key, label, amount, currency, side, to) => {
    if (!(Number.isFinite(amount) && amount > 0)) return;
    const at = get(state, chosen[side])?.currency;
    const say = `${num(amount)} ${isCurrency(currency) ? currency : ''}`.trim();
    if (!isCurrency(currency)) notes.push(`${label} ${say}, но валюта не названа. Впиши сумму сам.`);
    else if (at === currency) add(key, label, say, { [to]: field(amount) }, !v[to]?.trim());
    else notes.push(`${label} ${say}, а счёт ${at ? `в ${at}` : 'не выбран'}. Выбери счёт в ${currency}.`);
  };
  sum('price', 'Отправлено', p.sent, p.sentCurrency, 'from', 'amount');
  sum('got', 'Пришло', p.got, p.gotCurrency, 'to', 'toAmount');
  if (Number.isFinite(p.fee) && p.fee > 0) {
    const at = get(state, chosen.from)?.currency;
    const say = `${fine(p.fee)} ${isCurrency(p.feeCurrency) ? p.feeCurrency : ''}`.trim();
    if (at && p.feeCurrency === at) add('fee', 'Комиссия', say, { fee: field(p.fee) }, !v.fee?.trim());
    else notes.push(`Комиссия ${say}: впиши её в «Комиссия отдельно».`);
  }
  // Курс из документа ловит неверно прочитанную сумму
  const real = p.got / p.sent;
  if (p.rate > 0 && real > 0 && Number.isFinite(real) && ![real, 1 / real].some((r) => Math.abs(r / p.rate - 1) < 0.02)) notes.push(`Суммы не сходятся с курсом ${fine(p.rate)} из документа. Сверь их.`);
  if (isDate(p.date)) add('date', 'Дата', dayYear(p.date), { date: p.date }, !saved && !touched.has('date'));
  return { fill: items.filter((i) => i.free), differ: items.filter((i) => !i.free), note: notes.join(' ') };
};
