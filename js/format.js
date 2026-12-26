import { localToday, diffDays } from './domain.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const nf = (max) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: max });
const f0 = nf(0);
const f2 = nf(2);
const compact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const clean = (s) => s.replace('-', '−');
/** Точная сумма — для операций и остатков; round — для сводок и прогноза. */
export const num = (v) => clean(f2.format(Math.abs(v) < 0.005 ? 0 : v));
export const round = (v) => clean(f0.format(Math.abs(v) < 0.5 ? 0 : v));
export const short = (v) => clean(compact.format(v));
export const pct = (v, digits = 1) => `${clean(nf(digits).format(v))}%`;
export const money = (v, cur) => `<span class="num">${num(v)}</span> <span class="cur">${esc(cur)}</span>`;
export const about = (v, cur) => `<span class="num">${round(v)}</span> <span class="cur">${esc(cur)}</span>`;
/** Для подстановки в поле ввода. */
export const field = (v) => (v == null || Number.isNaN(v) ? '' : f2.format(v).replace(/[\u00a0\u202f]/g, ' '));

const utc = (s) => new Date(`${s}T00:00:00Z`);
const df = (o) => new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', ...o });
const dm = df({ day: 'numeric', month: 'short' });
const mon = df({ month: 'long' });
const monS = df({ month: 'short' });
const wd = df({ weekday: 'short' });
export const day = (s) => dm.format(utc(s)).replace('.', '');
/** С годом: для документов и сроков, которые бывают давними. */
export const dayYear = (s) => `${day(s)} ${s.slice(0, 4)}`;
export const monthName = (m) => { const s = mon.format(utc(`${m}-01`)); return s[0].toUpperCase() + s.slice(1); };
export const monthShort = (m) => monS.format(utc(`${m}-01`)).replace('.', '').slice(0, 3);
export const dayHuman = (s) => {
  const d = diffDays(localToday(), s);
  if (d === 0) return 'Сегодня';
  if (d === -1) return 'Вчера';
  if (d === 1) return 'Завтра';
  return `${day(s)}, ${wd.format(utc(s))}`;
};
export const plural = (n, one, few, many) => {
  const a = n % 10; const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
