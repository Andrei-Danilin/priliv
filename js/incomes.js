// Доходы и декларации: сроки подачи, чего не хватает для подтверждения, из каких поступлений состоят деньги.
import * as D from './domain.js';
import { TYPES, carry } from './schema.js';
import { esc, num, pct, money, day, dayYear, plural, countries, countryName } from './format.js';
import { sheet, input, select, txForm, uid } from './forms.js';
import { fresh, filled } from './papers.js';
import { CHECK } from './catalog.js';
import { LANGS, reportDoc, reportCsv } from './report.js';
import { makePdf } from './pdf.js';

const LAW_FORM = 'name kind country scope currency due source checkedOn checkAgain'.split(' ');
const STATE = { filed: ['', 'подана'], late: ['bad', 'срок прошёл, подача не отмечена'], soon: ['bad', 'срок скоро'], later: ['soft', 'ещё не подана'] };
const GAP = { origin: 'происхождение', proof: 'подтверждение', declarations: 'декларация' };
const incomeName = (t) => t.note || TYPES.tx.fields.origin.options[t.origin] || 'Доход';
const sumText = (sums) => Object.entries(sums).map(([c, v]) => `${num(v)} ${c}`).join(', ');

// ---------- доходы за год ----------
const declRow = (d) => {
  const [cls, text] = STATE[d.state];
  const small = [`за ${d.year} год, подать до ${dayYear(d.date)}`, d.n ? `${d.n} ${plural(d.n, 'доход', 'дохода', 'доходов')}: ${sumText(d.sums)}` : 'доходы не отмечены'];
  const state = d.filing ? `<small>подана ${dayYear(d.filing.date)}</small>` : `<em class="${cls === 'soft' ? 'soft' : ''}">${text}</em>`;
  return `<li><button type="button" class="row" data-decl="${esc(d.law.id)}" data-year="${d.year}"><span class="main">${esc(d.law.name)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}${state}</span></button></li>`;
};
export const incomesSheet = (app, year) => {
  const { state, today } = app;
  const incomes = D.list(state, 'tx').filter((t) => t.kind === 'income' && t.date <= today).sort((a, b) => (a.date < b.date ? 1 : -1));
  const all = D.declarations(state, today);
  const years = [...new Set([+today.slice(0, 4), ...incomes.map((t) => +t.date.slice(0, 4)), ...all.map((d) => d.year)])].sort((a, b) => b - a);
  const y = years.includes(+year) ? +year : +today.slice(0, 4);
  const mine = incomes.filter((t) => t.date.startsWith(`${y}-`));
  const open = mine.map((t) => ({ t, gaps: D.incomeGaps(t) })).filter((x) => x.gaps.length);
  const decls = all.filter((d) => d.year === y);
  const row = ({ t, gaps }) => `<li><button type="button" class="row" data-tx="${esc(t.id)}"><time>${day(t.date)}</time><span class="main">${esc(incomeName(t))}<em class="soft">не указано: ${gaps.map((g) => GAP[g]).join(', ')}</em></span><span class="amt income">${money(t.amount, D.get(state, t.accountId)?.currency ?? '')}</span></button></li>`;
  const s = sheet({
    title: 'Доходы за год',
    body: `${select('Год', 'year', years.map((v) => [v, v]), y)}
      <section><h3>Декларации</h3>${decls.length ? `<ul class="rows">${decls.map(declRow).join('')}</ul>` : `<p class="note">За ${y} год деклараций нет. Виды деклараций и сроки вносятся в настройках, в разделе «Справочники».</p>`}</section>
      <section><h3>Что дополнить</h3>${open.length ? `<ul class="rows">${open.map(row).join('')}</ul>` : `<p class="note">${mine.length ? 'У всех доходов есть происхождение, подтверждение и декларация.' : `Доходов за ${y} год нет.`}</p>`}</section>
      <p class="note">Налог приложение не считает и суммы не пересчитывает: курс и правила у каждой страны свои.</p>`,
  });
  s.form.querySelector('[name=year]').onchange = (e) => incomesSheet(app, e.target.value);
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-decl],[data-tx]');
    if (b?.dataset.tx) txForm(app, { tx: D.get(app.state, b.dataset.tx) });
    else if (b) filingSheet(app, b.dataset.decl, +b.dataset.year);
  });
};

// ---------- подача ----------
export const filingSheet = (app, lawId, year) => {
  const d = D.declarations(app.state, app.today).find((x) => x.law.id === lawId && x.year === year);
  if (!d) return;
  const s = sheet({
    title: d.law.name,
    body: `<p class="note">За ${year} год, подать до ${dayYear(d.date)}. ${d.n ? `Отмечено доходов: ${d.n}, на сумму ${esc(sumText(d.sums))}.` : 'Ни один доход не отмечен.'}</p>
      ${input('Когда подана', 'date', d.filing?.date ?? app.today, 'type="date" required')}
      <button type="button" class="btn ghost" data-report>Отчёт за год: PDF и таблица</button>`,
    save: 'Подана',
    onSave: (v) => {
      app.commit((s) => D.put(s, fresh({ ...d.filing, id: d.filing?.id ?? uid(), type: 'filing', lawId, year, ...filled({ date: v.date }) })), 'Отмечено');
      incomesSheet(app, year); return false;
    },
    onDelete: d.filing && (() => { app.commit((s) => D.remove(s, d.filing.id), 'Отметка снята'); incomesSheet(app, year); return false; }),
    sure: 'Точно снять отметку о подаче?',
  });
  s.form.querySelector('[data-report]').onclick = () => reportSheet(app, lawId, year);
};

// ---------- отчёт за год ----------
const font = async (name) => {
  const r = await fetch(new URL(`../css/fonts/report-${name}.ttf`, import.meta.url)).catch(() => null);
  if (!r?.ok) throw new Error('Шрифт для PDF не загрузился. Проверь сеть и попробуй ещё раз');
  return new Uint8Array(await r.arrayBuffer());
};
export const reportSheet = (app, lawId, year) => {
  const report = D.yearReport(app.state, lawId, year, app.today);
  const bare = report.rows.filter((r) => report.currency && r.rate === null);
  const warn = [!report.currency && 'У декларации не указана валюта, поэтому суммы не пересчитаны. Её можно указать в настройках, в разделе «Справочники».',
    bare.length && 'Без курса эти доходы не войдут в итог:'].filter(Boolean);
  let ready = null; // шрифты и PDF готовим заранее: «Поделиться» на iPhone открывается только сразу после нажатия
  const s = sheet({
    title: `Отчёт за ${year} год`,
    body: `<p class="note">${esc(report.law.name)}: ${report.rows.length} ${plural(report.rows.length, 'доход', 'дохода', 'доходов')}${report.currency && report.rows.length ? `, итого ${num(report.total)} ${esc(report.currency)}` : ''}. Это справка по твоим записям, она не заменяет декларацию.</p>
      ${warn.map((t) => `<p class="note">${t}</p>`).join('')}
      ${bare.length ? `<ul class="rows">${bare.map((r) => `<li><button type="button" class="row" data-tx="${esc(r.tx.id)}"><time>${day(r.tx.date)}</time><span class="main">${esc(incomeName(r.tx))}</span><span class="amt">${money(r.gross, r.currency)}</span></button></li>`).join('')}</ul>` : ''}
      ${select('Язык', 'lang', LANGS, 'ru')}
      ${input('Имя в отчёте', 'person', '', 'maxlength="80" autocomplete="off"', 'Необязательно. В приложении не сохраняется.')}
      <p class="note">Заметки и названия останутся на том языке, на котором записаны. Файл не зашифрован.</p>
      <div class="stack"><button type="button" class="btn" data-pdf>Скачать PDF</button><button type="button" class="btn ghost" data-csv>Скачать таблицу CSV</button></div>`,
    onInput: () => { ready = null; },
  });
  const name = (v) => `priliv-${year}-${v.lang}`;
  const values = () => Object.fromEntries(new FormData(s.form));
  const prepare = () => { ready ??= Promise.all([font('regular'), font('bold')]).then(([regular, bold]) => makePdf(reportDoc(report, { lang: values().lang, today: app.today, person: values().person.trim() }), { regular, bold })); return ready; };
  s.form.addEventListener('change', () => prepare().catch(() => {}));
  prepare().catch(() => { ready = null; });
  s.form.querySelector('[data-pdf]').onclick = async (e) => {
    e.target.disabled = true;
    try { await app.download(`${name(values())}.pdf`, 'application/pdf', await prepare()); } catch (x) { ready = null; s.complain(x); } finally { e.target.disabled = false; }
  };
  s.form.querySelector('[data-csv]').onclick = () => app.download(`${name(values())}.csv`, 'text/csv', `\ufeff${reportCsv(report, values())}`);
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-tx]'); if (b) txForm(app, { tx: D.get(app.state, b.dataset.tx) }); });
};

// ---------- виды деклараций ----------
export const lawsSheet = (app) => {
  const laws = D.list(app.state, 'law').filter((l) => l.kind === 'declaration').sort((a, b) => a.name.localeCompare(b.name));
  const row = (l) => `<li><button type="button" class="row" data-id="${esc(l.id)}"><span class="main">${esc(l.name)}<small>${esc(countryName(l.country))}, ${TYPES.law.fields.scope.options[l.scope].toLowerCase()}</small><small>сроки за ${l.due.map((x) => x.year).sort().join(', ')}</small>${CHECK[D.checkState(app.state, l, app.today)] ?? ''}</span></button></li>`;
  const s = sheet({ title: 'Декларации', body: `${laws.length ? `<ul class="rows">${laws.map(row).join('')}</ul>` : '<p class="note">Запиши, какие декларации подаёшь и до какого числа. Приложение напомнит за месяц.</p>'}<button type="button" class="btn ghost" data-new>Добавить декларацию</button>` });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) lawForm(app, D.get(app.state, b.dataset.id)); });
};
const lawForm = (app, law) => {
  const l = law ?? { scope: 'income' };
  const due = [...(l.due ?? [])].sort((a, b) => a.year - b.year);
  const next = due.length ? due.at(-1).year + 1 : +app.today.slice(0, 4);
  const rows = [...due, { year: next }];
  const back = (change, text) => { app.commit(change, text); lawsSheet(app); return false; };
  const tied = law ? D.list(app.state, 'tx').filter((t) => t.declarationIds?.includes(law.id)).length : 0;
  sheet({
    title: law ? 'Декларация' : 'Новая декларация', focus: law ? null : '[name=name]',
    body: `${input('Название', 'name', l.name, 'maxlength="60" autocomplete="off"')}
      ${select('Страна', 'country', [['', 'Выбери'], ...countries()], l.country ?? '')}
      ${select('Чего касается', 'scope', Object.entries(TYPES.law.fields.scope.options), l.scope)}
      ${select('Валюта декларации', 'currency', [['', 'Не указана'], ...[...new Set([...D.currencies(app.state), ...(l.currency ? [l.currency] : [])])].map((c) => [c, c])], l.currency ?? '')}
      ${rows.map((r, i) => `<div class="two even">${input('За год', `year${i}`, r.year, 'inputmode="numeric" maxlength="4" autocomplete="off"')}${input('Подать до', `date${i}`, r.date ?? '', 'type="date"')}</div>`).join('')}
      <p class="note">Год без даты не сохранится. Следующий появится после сохранения.</p>
      ${input('Источник', 'source', l.source, 'maxlength="300" autocomplete="off" placeholder="Ссылка или описание"')}
      <div class="two even">${input('Проверено', 'checkedOn', law ? l.checkedOn ?? '' : app.today, 'type="date"')}${input('Проверить снова', 'checkAgain', l.checkAgain ?? '', 'type="date"')}</div>`,
    onSave: (v) => {
      const list = rows.map((_, i) => ({ year: Number(v[`year${i}`]), date: v[`date${i}`] })).filter((r) => r.date);
      if (list.some((r) => !Number.isInteger(r.year) || r.year < 1900 || r.year > 9999)) throw new Error('Год: введи четыре цифры');
      if (new Set(list.map((r) => r.year)).size < list.length) throw new Error('Один год указан дважды');
      if (!list.length) throw new Error('Укажи хотя бы один срок подачи');
      const item = { ...carry(law, LAW_FORM), id: law?.id ?? uid(), type: 'law', kind: 'declaration', due: list,
        ...filled({ name: v.name.trim(), country: v.country, scope: v.scope, currency: v.currency, source: v.source.trim(), checkedOn: v.checkedOn, checkAgain: v.checkAgain }) };
      return back((s) => D.put(s, fresh(item)), 'Декларация сохранена');
    },
    onDelete: law && (() => back((s) => D.removeLaw(s, law.id), 'Декларация удалена')),
    sure: tied ? `Точно удалить? Отметка пропадёт у доходов: ${tied}` : 'Точно удалить?',
  });
};

// ---------- откуда деньги ----------
/** Перевод или остаток счёта по частям: какой доход, сколько, есть ли подтверждение. */
export const moneySheet = (app, { tx, account }) => {
  const { state, today } = app;
  const parts = tx ? D.originOf(state, tx.id) : D.moneyOf(state, account.id, today);
  const currency = D.get(state, tx ? tx.accountId : account.id)?.currency ?? '';
  const total = parts.reduce((s, p) => s + p.amount, 0);
  const sure = parts.filter((p) => p.confirmed).reduce((s, p) => s + p.amount, 0);
  const row = (p) => {
    const from = D.get(state, p.from);
    const income = from?.type === 'tx';
    const name = !from ? 'Неизвестно' : income ? incomeName(from) : `Начальный остаток: ${from.name}`;
    const small = !from ? 'по записям таких денег на счёте не было' : income ? `${dayYear(from.date)}, ${D.get(state, from.accountId)?.name ?? 'удалённый счёт'}` : '';
    const inner = `<span class="main">${esc(name)}${small ? `<small>${esc(small)}</small>` : ''}${p.confirmed ? '<small>есть подтверждение</small>' : '<em>нет подтверждения</em>'}</span><span class="amt">${money(p.amount, currency)}<small>${pct((p.amount / total) * 100)}</small></span>`;
    return from ? `<li><button type="button" class="row" data-from="${esc(from.id)}">${inner}</button></li>` : `<li class="row static">${inner}</li>`;
  };
  const s = sheet({
    title: 'Откуда деньги',
    body: parts.length ? `<p class="note">Подтверждено ${pct(total ? (sure / total) * 100 : 0)} суммы.</p><ul class="rows">${parts.map(row).join('')}</ul>
      <p class="note">Считается, что первыми уходят самые ранние поступления. Банк или налоговая могут считать иначе.</p>` : '<p class="note">На счёте нет денег, о происхождении которых можно судить по записям.</p>',
  });
  s.form.addEventListener('click', (e) => {
    const item = D.get(app.state, e.target.closest('[data-from]')?.dataset.from);
    if (item) (item.type === 'tx' ? txForm(app, { tx: item }) : app.account(item));
  });
};
