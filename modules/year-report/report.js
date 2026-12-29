// Отчёт за год по декларации: расчёт, содержание на выбранном языке, таблица CSV и документ, из которого оболочка делает PDF.
import { get, list, balances, csvCell, isIncome } from '../../js/domain.js';

/**
 * Данные отчёта. Доход до налога = пришло + удержано. Курс — единиц валюты декларации за единицу валюты дохода,
 * его вносит владелец: правило курса у каждой страны своё. Без курса сумма в итог не входит, noRate — сколько таких.
 */
export const yearReport = (state, lawId, year, today) => {
  const law = get(state, lawId);
  if (law?.kind !== 'declaration') return null;
  const currency = law.currency ?? null;
  const countryOf = (accountId) => get(state, get(state, accountId)?.serviceId)?.country;
  const rows = list(state, 'tx').filter((t) => isIncome(t) && t.declarationIds?.includes(lawId) && t.date.startsWith(`${year}-`) && t.date <= today)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)).map((tx) => {
      const own = get(state, tx.accountId)?.currency ?? '';
      const gross = tx.amount + (tx.withheld ?? 0);
      const rate = !currency ? null : own === currency ? 1 : tx.taxRates?.[currency] ?? null;
      return { tx, currency: own, gross, withheld: tx.withheld ?? 0, rate, converted: rate === null ? null : gross * rate, account: get(state, tx.accountId)?.name, country: countryOf(tx.accountId) };
    });
  const sums = {};
  for (const r of rows) { const s = sums[r.currency] ??= { gross: 0, withheld: 0 }; s.gross += r.gross; s.withheld += r.withheld; }
  const rated = rows.filter((r) => r.rate !== null);
  const sum = (f) => (currency ? rated.reduce((s, r) => s + f(r), 0) : null);
  const end = `${year}-12-31`;
  const balancesOn = end < today ? end : today;
  const bal = balances(state, balancesOn);
  const accounts = law.scope === 'income' ? null : list(state, 'account').map((a) => ({ name: a.name, service: get(state, a.serviceId)?.name, country: countryOf(a.id), currency: a.currency, balance: bal[a.id] }));
  return { law, year, currency, rows, sums, total: sum((r) => r.converted), totalWithheld: sum((r) => r.withheld * r.rate), noRate: currency ? rows.length - rated.length : 0, balancesOn, accounts };
};

const T = {
  ru: { name: 'Русский', title: (y) => `Доходы за ${y} год`, decl: 'Декларация', country: 'Страна', currency: 'Валюта декларации', person: 'Кто подаёт', made: 'Составлено',
    help: 'Справка составлена по личным записям и не заменяет налоговую декларацию. Курсы внёс составитель, их нужно сверить с правилами страны.',
    incomes: 'Доходы', date: 'Дата', what: 'Доход', origin: 'Вид дохода', account: 'Счёт и его страна', gross: 'До налога', withheld: 'Удержан налог', rate: 'Курс', converted: 'В валюте декларации', proof: 'Подтверждение',
    total: 'Итого', noRate: (n) => `Без курса, в итог не вошло доходов: ${n}`, byCurrency: 'Итого по валютам', cur: 'Валюта', accounts: (d) => `Счета, остаток на ${d}`, acc: 'Счёт', service: 'Банк или сервис', balance: 'Остаток', none: 'Доходов нет.', gone: 'удалённый счёт', page: (i, n) => `Страница ${i} из ${n}`,
    origins: { salary: 'Зарплата', contract: 'Контракт', sale: 'Продажа', gift: 'Подарок', other: 'Другое' } },
  en: { name: 'English', title: (y) => `Income statement for ${y}`, decl: 'Tax return', country: 'Country', currency: 'Reporting currency', person: 'Taxpayer', made: 'Prepared on',
    help: 'This statement is based on personal records and does not replace a tax return. Exchange rates were entered by the preparer and must be checked against the rules of the country.',
    incomes: 'Income', date: 'Date', what: 'Description', origin: 'Type', account: 'Account and its country', gross: 'Before tax', withheld: 'Tax withheld', rate: 'Rate', converted: 'In reporting currency', proof: 'Evidence',
    total: 'Total', noRate: (n) => `Income items without a rate, not included in the total: ${n}`, byCurrency: 'Totals by currency', cur: 'Currency', accounts: (d) => `Accounts, balance on ${d}`, acc: 'Account', service: 'Bank or service', balance: 'Balance', none: 'No income.', gone: 'deleted account', page: (i, n) => `Page ${i} of ${n}`,
    origins: { salary: 'Salary', contract: 'Contract', sale: 'Sale', gift: 'Gift', other: 'Other' } },
  es: { name: 'Español', title: (y) => `Ingresos del año ${y}`, decl: 'Declaración', country: 'País', currency: 'Moneda de la declaración', person: 'Contribuyente', made: 'Fecha de emisión',
    help: 'Este informe se basa en registros personales y no reemplaza la declaración jurada. Los tipos de cambio fueron ingresados por quien lo prepara y deben verificarse según las normas del país.',
    incomes: 'Ingresos', date: 'Fecha', what: 'Concepto', origin: 'Tipo', account: 'Cuenta y su país', gross: 'Antes de impuestos', withheld: 'Impuesto retenido', rate: 'Tipo de cambio', converted: 'En moneda de la declaración', proof: 'Comprobante',
    total: 'Total', noRate: (n) => `Ingresos sin tipo de cambio, no incluidos en el total: ${n}`, byCurrency: 'Totales por moneda', cur: 'Moneda', accounts: (d) => `Cuentas, saldo al ${d}`, acc: 'Cuenta', service: 'Banco o servicio', balance: 'Saldo', none: 'Sin ingresos.', gone: 'cuenta eliminada', page: (i, n) => `Página ${i} de ${n}`,
    origins: { salary: 'Salario', contract: 'Contrato', sale: 'Venta', gift: 'Donación', other: 'Otro' } },
};
const LOCALE = { ru: 'ru-RU', en: 'en-GB', es: 'es-AR' };
export const LANGS = Object.entries(T).map(([k, t]) => [k, t.name]);

const tools = (lang) => {
  const t = T[lang]; const locale = LOCALE[lang];
  const sum = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
  const rate = new Intl.NumberFormat(locale, { maximumFractionDigits: 8 });
  const regions = new Intl.DisplayNames(lang, { type: 'region' });
  return { t, sum: (v) => sum.format(Math.abs(v) < 0.005 ? 0 : v), rate: (v) => rate.format(v),
    day: (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' }), country: (c) => (c ? regions.of(c) : '') };
};

/** Документ для PDF. person — имя, которое владелец ввёл перед выгрузкой, в записях его нет. */
export const reportDoc = (r, { lang, today, person = '' }) => {
  const { t, sum, rate, day, country } = tools(lang);
  const conv = !!r.currency;
  const facts = [[t.decl, r.law.name], [t.country, country(r.law.country)], conv && [t.currency, r.currency], person && [t.person, person], [t.made, day(today)]].filter(Boolean);
  const cols = [{ title: t.date, w: 10 }, { title: t.what, w: 17 }, { title: t.origin, w: 10 }, { title: t.account, w: 16 }, { title: t.gross, w: 13, right: true }, { title: t.withheld, w: 11, right: true },
    ...(conv ? [{ title: t.rate, w: 9, right: true }, { title: `${t.converted}, ${r.currency}`, w: 13, right: true }] : []), { title: t.proof, w: 16 }];
  const rows = r.rows.map((x) => [day(x.tx.date), x.tx.note ?? '', t.origins[x.tx.origin] ?? '', [x.account ?? t.gone, country(x.country)].filter(Boolean).join(', '), `${sum(x.gross)} ${x.currency}`, x.withheld ? `${sum(x.withheld)} ${x.currency}` : '',
    ...(conv ? [x.rate === null ? '—' : rate(x.rate), x.converted === null ? '—' : sum(x.converted)] : []), x.tx.proof ?? '']);
  if (conv && rows.length) rows.push([t.total, '', '', '', '', r.totalWithheld ? `${sum(r.totalWithheld)} ${r.currency}` : '', '', sum(r.total), '']);
  return { title: t.title(r.year), lang, footer: t.page, blocks: [
    { h1: t.title(r.year) }, ...facts.map(([k, v]) => ({ p: `${k}: ${v}` })),
    { h2: t.incomes }, rows.length ? { table: { cols, rows, strong: conv ? 1 : 0 } } : { p: t.none }, ...(r.noRate ? [{ p: t.noRate(r.noRate) }] : []),
    ...(rows.length ? [{ h2: t.byCurrency }, { table: { cols: [{ title: t.cur, w: 1 }, { title: t.gross, w: 2, right: true }, { title: t.withheld, w: 2, right: true }, { title: '', w: 4 }], rows: Object.entries(r.sums).map(([c, s]) => [c, sum(s.gross), sum(s.withheld), '']) } }] : []),
    ...(r.accounts?.length ? [{ h2: t.accounts(day(r.balancesOn)) }, { table: { cols: [{ title: t.acc, w: 3 }, { title: t.service, w: 3 }, { title: t.country, w: 3 }, { title: t.balance, w: 3, right: true }], rows: r.accounts.map((a) => [a.name, a.service ?? '', country(a.country), `${sum(a.balance)} ${a.currency}`]) } }] : []),
    { note: t.help }] };
};

/** Таблица доходов: числа без округления и разделителей тысяч, даты ГГГГ-ММ-ДД. */
export const reportCsv = (r, { lang }) => {
  const { t, country } = tools(lang);
  const exact = (v) => (v == null ? '' : Math.round(v * 1e8) / 1e8);
  const rows = [[t.date, t.what, t.origin, t.acc, t.country, t.cur, t.gross, t.withheld, t.rate, r.currency ? `${t.converted}, ${r.currency}` : t.converted, t.proof],
    ...r.rows.map((x) => [x.tx.date, x.tx.note, t.origins[x.tx.origin], x.account ?? t.gone, country(x.country), x.currency, exact(x.gross), exact(x.withheld), exact(x.rate), exact(x.converted), x.tx.proof])];
  return rows.map((l) => l.map(csvCell).join(',')).join('\n');
};
