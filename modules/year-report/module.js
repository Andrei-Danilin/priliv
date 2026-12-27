// Отчёт за год по декларации: PDF и таблица CSV на выбранном языке.
import { list } from '../../js/domain.js';
import { num, day, plural } from '../../js/format.js';
import { stateOf } from '../../js/snapshot.js';
import { LANGS, yearReport, reportDoc, reportCsv } from './report.js';

const laws = (state) => list(state, 'law').filter((l) => l.kind === 'declaration').sort((a, b) => a.name.localeCompare(b.name));
const incomeName = (t) => t.note || 'Доход';

export default {
  id: 'year-report',
  title: 'Отчёт за год',
  about: 'Доходы за год по декларации: удержанный налог, пересчёт в её валюту, подтверждения и остатки счетов. Это справка по твоим записям, она не заменяет декларацию. Файлы не зашифрованы.',
  reads: ['tx', 'account', 'service', 'law'],
  private: true, // подтверждения, декларации, удержанный налог и курсы — личные поля
  options: (data) => {
    const state = stateOf(data);
    const own = laws(state);
    const now = +data.today.slice(0, 4);
    const years = [...new Set([now, ...own.flatMap((l) => (l.due ?? []).map((d) => d.year)), ...list(state, 'tx').filter((t) => t.kind === 'income').map((t) => +t.date.slice(0, 4))])].sort((a, b) => b - a);
    return [
      { name: 'law', label: 'Декларация', options: own.length ? own.map((l) => [l.id, l.name]) : [['', 'Деклараций нет']], value: own[0]?.id ?? '' },
      { name: 'year', label: 'Год', options: years.map((y) => [String(y), String(y)]), value: String(now) },
      { name: 'lang', label: 'Язык', options: LANGS, value: 'ru' },
      { name: 'person', label: 'Имя в отчёте', hint: 'Необязательно. В приложении не сохраняется. Заметки и названия останутся на том языке, на котором записаны.' },
    ];
  },
  run: (data, { law, year, lang = 'ru', person = '' } = {}) => {
    const r = yearReport(stateOf(data), law, +year, data.today);
    if (!r) throw new Error('Сначала добавь декларацию: настройки, раздел «Справочники»');
    const o = { lang: LANGS.some(([k]) => k === lang) ? lang : 'ru', today: data.today, person: person.trim() };
    const bare = r.rows.filter((x) => r.currency && x.rate === null);
    const notes = [
      `${r.law.name}: ${r.rows.length} ${plural(r.rows.length, 'доход', 'дохода', 'доходов')}${r.currency && r.rows.length ? `, итого ${num(r.total)} ${r.currency}` : ''}.`,
      !r.currency && 'У декларации не указана валюта, поэтому суммы не пересчитаны. Её можно указать в настройках, в разделе «Справочники».',
      bare.length && `Без курса эти доходы не войдут в итог: ${bare.map((x) => `${day(x.tx.date)} ${incomeName(x.tx)}`).join('; ')}. Курс вносится в самой операции, в разделе «Происхождение и декларации».`,
    ].filter(Boolean);
    const name = `priliv-${r.year}-${o.lang}`;
    return { notes, files: [
      { name: `${name}.pdf`, label: 'Скачать PDF', doc: reportDoc(r, o) },
      { name: `${name}.csv`, label: 'Скачать таблицу CSV', type: 'text/csv', content: `\ufeff${reportCsv(r, o)}` },
    ] };
  },
};
