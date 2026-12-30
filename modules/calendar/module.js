// Сроки из «Напоминаний» файлом iCalendar (.ics): календарь телефона предупредит и при закрытом приложении.
import { addMonths, addDays, deadlines } from '../../js/domain.js';
import { stateOf } from '../../js/snapshot.js';
import { num, dayYear, plural, periodName } from '../../js/format.js';

const text = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/([;,])/g, '\\$1');
/** Строка не длиннее 75 байт, продолжение начинается с пробела (RFC 5545). */
const fold = (line) => {
  const size = (c) => { const n = c.codePointAt(0); return n < 0x80 ? 1 : n < 0x800 ? 2 : n < 0x10000 ? 3 : 4; };
  let out = ''; let used = 0;
  for (const c of line) {
    if (used + size(c) > 75) { out += '\r\n '; used = 1; }
    out += c; used += size(c);
  }
  return out;
};
const title = ({ kind, name, source }, sums) => {
  if (kind === 'filing') return `Подать: ${name} за ${periodName(source)}`;
  if (kind === 'tax') return `Налог: ${name} за ${periodName(source)}`;
  return kind === 'rule' && sums ? `${name}, ${source.approx ? 'около ' : ''}${num(source.amount)} ${source.rule.currency}` : kind === 'own' && source.approx ? `${name}, дата примерная` : name;
};
const alarm = (name, trigger) => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${name}`, `TRIGGER:${trigger}`, 'END:VALARM'];
const event = (x, stamp, sums) => {
  const name = text(title(x, sums));
  const compact = (d) => d.replaceAll('-', '');
  return ['BEGIN:VEVENT', `UID:${text(`${x.kind}-${x.key}-${x.date}`)}@priliv`, `DTSTAMP:${compact(stamp)}T000000Z`,
    `DTSTART;VALUE=DATE:${compact(x.date)}`, `DTEND;VALUE=DATE:${compact(addDays(x.date, 1))}`, `SUMMARY:${name}`, 'TRANSP:TRANSPARENT',
    // Событие на весь день начинается в полночь, поэтому 10 утра — это сдвиг от неё
    ...alarm(name, 'PT10H'), ...(x.before ? alarm(name, `-P${x.before - 1}DT14H`) : []), 'END:VEVENT'];
};

export default {
  id: 'calendar',
  title: 'Сроки в календарь',
  about: 'Сроки из «Напоминаний» на год вперёд, файлом для календаря iPhone. Календарь напомнит, даже если приложение закрыто. Файл не зашифрован, а названия увидит сервис, где хранится календарь.',
  reads: ['law', 'filing', 'reminder', 'rule', 'group', 'account', 'tx'],
  private: true, // подачи деклараций и свои напоминания — личные записи
  options: () => [
    { name: 'what', label: 'Что выгрузить', options: [['all', 'Всё'], ['own', 'Без расходов плана']], value: 'all' },
    { name: 'sums', label: 'Суммы в названиях', options: [['no', 'Не показывать'], ['yes', 'Показывать']], value: 'no' },
  ],
  run: (data, { what = 'all', sums = 'no' } = {}) => {
    const to = addMonths(data.today, 12);
    const items = deadlines(stateOf(data), data.today, to).filter((x) => x.date >= data.today && x.date <= to && (what === 'all' || x.kind !== 'rule'));
    if (!items.length) throw new Error('На год вперёд сроков нет');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Priliv//RU', 'CALSCALE:GREGORIAN', ...items.flatMap((x) => event(x, data.today, sums === 'yes')), 'END:VCALENDAR'];
    return {
      notes: [
        `${items.length} ${plural(items.length, 'срок', 'срока', 'сроков')}, до ${dayYear(to)}.`,
        'На iPhone открой файл и добавь все события. Лучше в отдельный календарь: перед следующей выгрузкой его можно удалить целиком, потому что изменённые сроки iPhone сам может не обновить.',
      ],
      files: [{ name: `priliv-${data.today}.ics`, label: 'Скачать для календаря', type: 'text/calendar', content: `${lines.map(fold).join('\r\n')}\r\n` }],
    };
  },
};
