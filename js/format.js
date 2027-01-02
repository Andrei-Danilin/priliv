import { localToday, diffDays, addDays, bankAccountName } from './domain.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const nf = (max) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: max });
const f0 = nf(0);
const f2 = nf(2);
const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const clean = (s) => s.replace('-', '−');
/** Точная сумма — для операций и остатков; round — для сводок и прогноза. */
export const num = (v) => clean(f2.format(Math.abs(v) < 0.005 ? 0 : v));
export const round = (v) => clean(f0.format(Math.abs(v) < 0.5 ? 0 : v));
/** Без округления до копеек: комиссия сети бывает 0,000005. */
export const fine = (v) => clean(nf(8).format(v));
export const short = (v) => clean(compact.format(v));
export const pct = (v, digits = 1) => `${clean(nf(digits).format(v))}%`;
export const money = (v, cur) => `<span class="num">${num(v)}</span> <span class="cur">${esc(cur)}</span>`;
export const about = (v, cur) => `<span class="num">${round(v)}</span> <span class="cur">${esc(cur)}</span>`;
const rateNum = (v) => nf(v >= 100 ? 2 : 4).format(v);
/** Курс сделки из D.dealRate(): «1 600 ARS за 1 USDT». */
export const rateLine = (r) => `${rateNum(r.rate)} ${r.cur} за 1 ${r.per}`;
/** Сумма для записи: копейки, а у суммы меньше единицы — до 8 знаков (доли монеты). */
export const tidy = (v) => { const k = Math.abs(v) < 1 ? 1e8 : 100; return Math.round(v * k) / k; };
/** Для подстановки в поле ввода. До 8 знаков: иначе правка заметки округлила бы 0,00012 до нуля. */
export const field = (v) => (v == null || Number.isNaN(v) ? '' : nf(8).format(v).replace(/[\u00a0\u202f]/g, ' '));

const utc = (s) => new Date(`${s}T00:00:00Z`);
const df = (o) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...o });
const dm = df({ day: 'numeric', month: 'short' });
const mon = df({ month: 'long' });
const monS = df({ month: 'short' });
const wd = df({ weekday: 'short' });
export const day = (s) => dm.format(utc(s)).replace('.', '');
const dmFull = df({ day: 'numeric', month: 'long' });
/** «4 января». */
export const dayFull = (s) => dmFull.format(utc(s));
/** Срок и сколько до него: «4 января, через 5 дней». */
export const dayLeft = (s, today) => { const n = diffDays(today, s); return n === 0 ? 'Сегодня' : `${dayFull(s)}, ${n === 1 ? 'завтра' : `через ${n} ${plural(n, 'день', 'дня', 'дней')}`}`; };
/** С годом: для документов и сроков, которые бывают давними. */
export const dayYear = (s) => `${day(s)} ${s.slice(0, 4)}`;
export const monthName = (m) => { const s = mon.format(utc(`${m}-01`)); return s[0].toUpperCase() + s.slice(1); };
/** Отчётный период декларации после слова «за»: «2026 год», «ноябрь 2026», «4 квартал 2026». */
export const periodName = ({ law, year, month }) => (!month ? `${year} год` : law.every === 'quarter' ? `${Math.ceil(month / 3)} квартал ${year}` : `${mon.format(utc(`${year}-${String(month).padStart(2, '0')}-01`))} ${year}`);
/** Заголовок группы: «Январь 2027» или «28 дек – 3 янв». Год — только когда он не нынешний. */
export const spanName = (by, key, today) => {
  const end = by === 'week' ? addDays(key, 6) : key;
  const year = end.slice(0, 4) === today.slice(0, 4) ? '' : ` ${end.slice(0, 4)}`;
  return (by === 'week' ? `${day(key)} – ${day(end)}` : monthName(key.slice(0, 7))) + year;
};
export const monthShort = (m) => monS.format(utc(`${m}-01`)).replace('.', '').slice(0, 3);
export const dayHuman = (s) => {
  const d = diffDays(localToday(), s);
  if (d === 0) return 'Сегодня';
  if (d === -1) return 'Вчера';
  if (d === 1) return 'Завтра';
  return `${day(s)}, ${wd.format(utc(s))}`;
};
/** Число для поля ввода без округления: комиссия бывает 0,125 %. */
export const raw = (v) => (v == null ? '' : String(v).replace('.', ','));
export const plural = (n, one, few, many) => {
  const a = n % 10; const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
/** Как часто повторяется запись плана. */
export const freqText = (r) => {
  if (r.freq === 'once') return `один раз, ${day(r.start)}`;
  if (r.freq === 'budget') return 'понемногу весь месяц';
  const n = r.interval || 1;
  if (r.freq === 'week') return n === 1 ? 'каждую неделю' : `раз в ${n} ${plural(n, 'неделю', 'недели', 'недель')}`;
  if (n % 12 === 0) return `${n === 12 ? 'раз в год' : `раз в ${n / 12} ${plural(n / 12, 'год', 'года', 'лет')}`}, ${day(r.start)}`;
  const d = Number(r.start.slice(8));
  return `${d} числа${n === 1 ? '' : `, раз в ${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`}`;
};

export const DONE = { income: 'пришло', expense: 'оплачено', transfer: 'переведено' };
/** Отметка оплаченного. Событие D.paidEvents() — с днём оплаты или без него, если день уже стоит рядом. */
export const paidMark = (e, dated) => `<small class="done">✓ ${e.spread ? 'потрачено' : e.partial ? `${DONE[e.kind]} частично` : DONE[e.kind]}${dated ? ` ${day(e.paidOn)}` : ''}</small>`;
/** Суммы оплаченного из D.totals(), по видам. Нет ничего — пустая строка. */
export const paidSum = (t, cur) => { const s = ['expense', 'income', 'transfer'].filter((k) => t?.[k]).map((k) => `${DONE[k]} ${about(t[k], cur)}`).join(', '); return s && `<small class="done">✓ ${s}</small>`; };
/** «Оплачено» и «осталось» за месяц строками таблицы .facts. Пока ничего не оплачено и платить нечего — пусто. */
export const monthFacts = (month, [paid, paidCur], [left, leftCur], rough) => (paid || left ? `<div><dt>${monthName(month)}: оплачено</dt><dd>${about(paid, paidCur)}</dd></div><div><dt>${monthName(month)}: осталось</dt><dd>${rough ? '≈ ' : ''}${about(left, leftCur)}</dd></div>` : '');

/** Нагрузка группы из D.groupLoad(): [сумма, «в месяц» или «разово»]. Нет таких сумм — пустой список. */
const loadParts = ({ monthly, once, approx }, kind) => [[monthly, 'в месяц'], [once, 'разово']].filter(([t]) => t[kind])
  .map(([t, word]) => [`${kind === 'income' ? '+' : approx ? '≈ −' : '−'}${about(t[kind], t.currency)}`, word]);
export const loadText = (load, kind) => loadParts(load, kind).map((p) => p.join(' ')).join(', ');
/** Коротко, для узкого заголовка группы. */
export const loadHead = (load, kind) => loadText(load, kind).replace('в месяц', 'в мес.');
/** То же для строки списка: пояснение под суммой. */
export const loadRow = (load, kind) => loadParts(load, kind).map(([sum, word]) => `${sum}<small>${word}</small>`).join('');

// ---------- цены ----------
/** Цена тарифа одной строкой. */
export const tariffText = (r) => [(r.feePct || !(r.feeFixed || r.markupPct)) && pct(r.feePct, 3), r.feeFixed && `${fine(r.feeFixed)} ${r.feeCurrency}`, r.markupPct != null && `курс ${pct(r.markupPct, 3)}`].filter(Boolean).join(' + ');
/** Значение условия счёта: процент, сумма или дни с пределами. */
export const termValue = (t) => {
  if (t.value == null) return '';
  const main = t.unit === 'pct' ? pct(t.value, 3) : t.unit === 'days' ? `${num(t.value)} ${plural(t.value, 'день', 'дня', 'дней')}` : t.value === 0 ? 'бесплатно' : `${num(t.value)} ${t.currency}`;
  return [main, t.min != null && `не меньше ${num(t.min)} ${t.currency}`, t.max != null && `не больше ${num(t.max)} ${t.currency}`].filter(Boolean).join(', ');
};

// ---------- валюты ----------
const CRYPTO = ['USDT', 'USDC', 'DAI', 'BTC', 'ETH', 'SOL', 'TON', 'TRX', 'BNB'];
const curNames = new Intl.DisplayNames('ru', { type: 'currency' });
/** Название валюты; у криптовалют и незнакомых кодов — сам код. */
export const currencyName = (c) => { try { const s = curNames.of(c); return s === c ? c : s[0].toUpperCase() + s.slice(1); } catch { return String(c); } };
/** Как назвать счёт внутри банка: своё название или, если его нет, валюта. */
export const inBank = (service, a) => ([service.name, bankAccountName(service.name, a.currency)].includes(a.name) ? currencyName(a.currency) : a.name);
/** Все валюты для выбора: криптовалюты и коды ISO. */
export const currencyCodes = () => [...CRYPTO, ...(Intl.supportedValuesOf?.('currency') ?? [])];

// ---------- страны ----------
const CODES = 'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(' ');
const names = new Intl.DisplayNames('ru', { type: 'region' });
export const countryName = (c) => { try { return names.of(c); } catch { return String(c); } };
/** Для списка выбора: [код, название] по алфавиту. */
export const countries = () => CODES.map((c) => [c, countryName(c)]).sort((a, b) => a[1].localeCompare(b[1], 'ru'));
