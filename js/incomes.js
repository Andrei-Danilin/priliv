// Доходы и декларации: сроки подачи, чего не хватает для подтверждения, из каких поступлений состоят деньги.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { esc, field, num, pct, money, day, dayYear, plural, periodName, countries, countryName } from './format.js';
import { sheet, over, input, select, check, showIf, uid } from './sheet.js';
import { txForm } from './txform.js';
import { confirmDue } from './forms.js';
import { tabs, rows } from './lists.js';
import { CHECK } from './catalog.js';

const LAW_FORM = 'name kind country scope currency due every start lag to pay payAfter source checkedOn checkAgain share'.split(' ');
const share = (i, hint) => check('Агенту можно читать', 'share', i?.share, hint);
const STATE = { filed: ['', 'подана'], late: ['bad', 'срок прошёл, подача не отмечена'], soon: ['bad', 'срок скоро'], later: ['soft', 'ещё не подана'] };
const TAX = { paid: '<small>налог оплачен</small>', none: '<small>платить нечего</small>', planned: '<em class="soft">налог в плане</em>', paused: '<em class="soft">платёж на паузе</em>', open: '<em class="soft">сумма налога не указана</em>' };
const GAP = { origin: 'происхождение', proof: 'подтверждение', declarations: 'декларация' };
const incomeName = (t) => t.note || TYPES.tx.fields.origin.options[t.origin] || 'Доход';
const sumText = (sums) => Object.entries(sums).map(([c, v]) => `${num(v)} ${c}`).join(', ');

// ---------- доходы за год ----------
const declRow = (d) => {
  const [cls, text] = STATE[d.state];
  const small = [`за ${periodName(d)}, подать до ${dayYear(d.date)}`, d.n ? `${d.n} ${plural(d.n, 'доход', 'дохода', 'доходов')}: ${sumText(d.sums)}` : 'доходы не отмечены'];
  const state = d.filing ? `<small>подана ${dayYear(d.filing.date)}</small>` : `<em class="${cls === 'soft' ? 'soft' : ''}">${text}</em>`;
  return `<li><button type="button" class="row" data-decl="${esc(d.law.id)}" data-year="${d.year}" data-month="${d.month ?? ''}"><span class="main">${esc(d.law.name)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}${state}${d.tax ? TAX[d.tax.state] : ''}</span></button></li>`;
};
export const incomesSheet = (app, year) => {
  const { state, today } = app;
  const incomes = D.list(state, 'tx').filter((t) => D.isIncome(t) && t.date <= today).sort((a, b) => (a.date < b.date ? 1 : -1));
  const all = D.declarations(state, today);
  const years = [...new Set([+today.slice(0, 4), ...incomes.map((t) => +t.date.slice(0, 4)), ...all.map((d) => d.year)])].sort((a, b) => b - a);
  const y = years.includes(+year) ? +year : +today.slice(0, 4);
  const mine = incomes.filter((t) => t.date.startsWith(`${y}-`));
  const open = mine.map((t) => ({ t, gaps: D.incomeGaps(t) })).filter((x) => x.gaps.length);
  const decls = all.filter((d) => d.year === y);
  const row = ({ t, gaps }) => `<li><button type="button" class="row" data-tx="${esc(t.id)}"><time>${day(t.date)}</time><span class="main">${esc(incomeName(t))}<em class="soft">не указано: ${gaps.map((g) => GAP[g]).join(', ')}</em></span><span class="amt income">${money(t.amount, D.get(state, t.accountId)?.currency ?? '')}</span></button></li>`;
  const s = sheet({
    title: 'Доходы за год', back: () => incomesSheet(app, y),
    body: `${select('Год', 'year', years.map((v) => [v, v]), y)}
      ${tabs('incomes', 'Декларации или доходы', [{ id: 'decls', name: 'Декларации', n: decls.length, body: `<section>${decls.length ? rows('decls', decls.map(declRow), { must: decls.map((d) => ['late', 'soon'].includes(d.state)) }) : `<p class="note">За ${y} год деклараций нет. Виды деклараций и сроки вносятся в настройках, в разделе «Справочники».</p>`}</section>` }, { id: 'open', name: 'Что дополнить', n: open.length, body: `<section>${open.length ? rows('open', open.map(row)) : `<p class="note">${mine.length ? 'У всех доходов есть происхождение, подтверждение и декларация.' : `Доходов за ${y} год нет.`}</p>`}</section>` }])}
      <p class="note">Налог приложение не считает и суммы не пересчитывает: курс и правила у каждой страны свои.</p>`,
  });
  s.form.querySelector('[name=year]').onchange = (e) => incomesSheet(app, e.target.value);
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-decl],[data-tx]');
    if (b?.dataset.tx) over(() => txForm(app, { tx: D.get(app.state, b.dataset.tx) }));
    else if (b) over(() => filingSheet(app, { id: b.dataset.decl, year: +b.dataset.year, month: +b.dataset.month || undefined }));
  });
};

// ---------- подача ----------
const TAXES = 'Налоги';
/** Налог с известной суммой — разовый расход плана: так он входит в прогноз и отмечается оплаченным, как остальные. */
const taxRule = (d, amount, v) => {
  const { skips, paused, ...old } = d.tax.rule ?? { type: 'rule', kind: 'expense', name: `Налог: ${d.law.name} за ${periodName(d)}`, freq: 'once', interval: 1, category: TAXES };
  return fresh({ ...old, id: D.taxRuleId(d.law.id, d.year, d.month), amount, currency: v.taxCurrency, start: v.taxDate });
};
/** Подача и налог за один период. */
export const filingSheet = (app, { id, year, month }) => {
  const d = D.declarations(app.state, app.today).find((x) => x.law.id === id && x.year === year && x.month === month);
  if (!d) return;
  const { law, filing, tax } = d;
  const rule = tax?.rule;
  const currency = rule?.currency ?? law.currency ?? D.get(app.state, 'settings')?.base ?? 'USD';
  const curs = [...new Set([...D.currencies(app.state), currency])].map((c) => [c, c]);
  const paid = tax?.state === 'paid';
  const payment = !tax ? '' : paid ? `<section><h3>Налог</h3><p class="note">Оплачен ${dayYear(tax.tx.date)}: ${money(tax.tx.amount, D.get(app.state, tax.tx.accountId)?.currency ?? '')}.</p></section>`
    : `<section><h3>Налог</h3>${check('Платить нечего', 'noTax', filing?.noTax)}
        <div data-tax><div class="two">${input('Сумма', 'taxAmount', field(rule?.amount), 'inputmode="decimal" autocomplete="off" data-num placeholder="Пока неизвестна"')}${select('Валюта', 'taxCurrency', curs, currency)}</div>
        ${input('Заплатить до', 'taxDate', tax.date, 'type="date"')}
        <p class="note">С суммой платёж попадёт в план и в прогноз.</p>
        <button type="button" class="btn ghost" data-plan>${rule ? 'Изменить платёж' : 'Запланировать платёж'}</button><button type="button" class="btn ghost" data-paid>Оплачено</button></div></section>`;
  /** Запись плана из полей или null, если сумма не введена. */
  const readTax = (v, need) => {
    if (!need && (!tax || paid || v.noTax || !v.taxAmount.trim())) return null;
    const amount = D.parseNum(v.taxAmount);
    if (!(amount > 0)) throw new Error('Налог: введи сумму больше нуля');
    if (!v.taxDate) throw new Error('Налог: укажи, до какого числа заплатить');
    // Платёж не меняли: иначе отметка о подаче вернула бы в план то, что владелец пропустил
    if (!need && amount === rule?.amount && v.taxDate === rule.start && v.taxCurrency === rule.currency) return null;
    return taxRule(d, amount, v);
  };
  const s = sheet({
    title: law.name,
    body: `<p class="note">За ${periodName(d)}, подать до ${dayYear(d.date)}. ${d.n ? `Отмечено доходов: ${d.n}, на сумму ${esc(sumText(d.sums))}.` : 'Ни один доход не отмечен.'}</p>
      ${input('Когда подана', 'date', filing?.date ?? app.today, 'type="date" required')}
      ${payment}
      ${share(filing, 'Чат сможет отправить дату подачи в выбранный сервис, Claude или Gemini. Отметь и саму декларацию, иначе он её не найдёт.')}
      <button type="button" class="btn ghost" data-report>Отчёт за год: PDF и таблица</button>`,
    save: filing ? 'Сохранить' : 'Подана',
    onInput: (v, form) => showIf(form, '[data-tax]', !v.noTax),
    onSave: (v) => {
      const next = readTax(v);
      const { noTax, share: shared, ...old } = filing ?? {};
      const item = fresh({ ...old, id: filing?.id ?? uid(), type: 'filing', lawId: id, year, ...(month && { month, due: d.date }), ...(paid ? noTax && { noTax } : v.noTax && { noTax: true }), ...filled({ date: v.date, share: v.share && true }) });
      app.commit((x) => {
        const saved = D.put(x, item);
        return next ? D.put(saved, next) : v.noTax && rule ? D.remove(saved, rule.id) : saved;
      }, 'Отмечено');
    },
    onDelete: filing && (() => app.commit((x) => D.remove(x, filing.id), 'Отметка снята')),
    sure: 'Точно снять отметку о подаче?',
  });
  const act = (sel, fn) => { const b = s.form.querySelector(sel); if (b) b.onclick = () => { try { fn(readTax(Object.fromEntries(new FormData(s.form)), true)); } catch (e) { s.complain(e); } }; };
  act('[data-plan]', (r) => { app.commit((x) => D.put(x, r), 'Платёж в плане'); s.close(); });
  act('[data-paid]', (r) => { app.commit((x) => D.put(x, r)); confirmDue(app, D.get(app.state, r.id), r.start); });
  s.form.querySelector('[data-report]').onclick = () => app.module('year-report', { law: id, year });
};

// ---------- виды деклараций ----------
export const lawsSheet = (app) => {
  const laws = D.list(app.state, 'law').filter((l) => l.kind === 'declaration').sort((a, b) => a.name.localeCompare(b.name));
  const row = (l) => `<li><button type="button" class="row" data-id="${esc(l.id)}"><span class="main">${esc(l.name)}<small>${esc(countryName(l.country))}, ${TYPES.law.fields.scope.options[l.scope].toLowerCase()}</small><small>${l.every ? TYPES.law.fields.every.options[l.every].toLowerCase() : `сроки за ${(l.due ?? []).map((x) => x.year).sort().join(', ')}`}</small>${CHECK[D.checkState(app.state, l, app.today)] ?? ''}</span></button></li>`;
  const s = sheet({ title: 'Декларации', back: () => lawsSheet(app), body: `${laws.length ? rows('laws', laws.map(row)) : '<p class="note">Запиши, какие декларации подаёшь и до какого числа. Приложение напомнит заранее.</p>'}<button type="button" class="btn ghost" data-new>Добавить декларацию</button>` });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) over(() => lawForm(app, D.get(app.state, b.dataset.id))); });
};
const LAGS = [[1, 'Прошлый период'], [0, 'Тот же период, в котором срок'], [2, 'Позапрошлый период']];
export const lawForm = (app, law) => {
  const l = law ?? { scope: 'income' };
  const due = [...(l.due ?? [])].sort((a, b) => a.year - b.year);
  const following = due.length ? due.at(-1).year + 1 : +app.today.slice(0, 4);
  const rows = [...due, { year: following }];
  const tied = law ? D.list(app.state, 'tx').filter((t) => t.declarationIds?.includes(law.id)).length : 0;
  sheet({
    title: law ? 'Декларация' : 'Новая декларация', focus: law ? null : '[name=name]',
    body: `${input('Название', 'name', l.name, 'maxlength="60" autocomplete="off"')}
      ${select('Страна', 'country', [['', 'Выбери'], ...countries()], l.country ?? '')}
      ${select('Чего касается', 'scope', Object.entries(TYPES.law.fields.scope.options), l.scope)}
      ${select('Валюта декларации', 'currency', [['', 'Не указана'], ...[...new Set([...D.currencies(app.state), ...(l.currency ? [l.currency] : [])])].map((c) => [c, c])], l.currency ?? '')}
      ${select('Как часто подаёшь', 'every', [['', 'Раз в год'], ...Object.entries(TYPES.law.fields.every.options)], l.every ?? '')}
      <div data-yearly>${rows.map((r, i) => `<div class="two even">${input('За год', `year${i}`, r.year, 'inputmode="numeric" maxlength="4" autocomplete="off"')}${input('Подать до', `date${i}`, r.date ?? '', 'type="date"')}</div>`).join('')}
      <p class="note">Год без даты не сохранится. Следующий появится после сохранения.</p></div>
      <div data-period>${input('Срок подачи', 'start', l.start ?? '', 'type="date"', 'Остальные сроки считаются от него. Если это всегда последний день месяца, выбери дату с 31-м числом. Выходные и праздники приложение не учитывает.')}
        ${select('Отчёт за', 'lag', LAGS.some(([n]) => n === (l.lag ?? 1)) ? LAGS : [...LAGS, [l.lag, `На ${l.lag} периодов раньше срока`]], l.lag ?? 1)}
        ${input('Подаёшь по', 'to', l.to ?? '', 'type="date"', 'Оставь пустым, если конца нет.')}
        <p class="note" data-first></p></div>
      ${check('После подачи нужно платить налог', 'pay', l.pay, 'Приложение напомнит и о платеже.')}
      <div data-pay>${input('Платёж позже подачи, дней', 'payAfter', l.payAfter ?? '', 'inputmode="numeric" autocomplete="off" placeholder="0"')}</div>
      ${input('Источник', 'source', l.source, 'maxlength="300" autocomplete="off" placeholder="Ссылка или описание"')}
      <div class="two even">${input('Проверено', 'checkedOn', law ? l.checkedOn ?? '' : app.today, 'type="date"')}${input('Проверить снова', 'checkAgain', l.checkAgain ?? '', 'type="date"')}</div>
      ${share(l, 'Чат сможет отправить название, страну и сроки в выбранный сервис, Claude или Gemini, когда ты о них спросишь.')}`,
    onInput: (v, form) => {
      showIf(form, '[data-yearly]', !v.every); showIf(form, '[data-period]', !!v.every); showIf(form, '[data-pay]', !!v.pay);
      const [d] = v.every && v.start ? D.declarations(D.put(D.emptyState(), { id: 'x', type: 'law', kind: 'declaration', every: v.every, start: v.start, lag: Number(v.lag) }), v.start) : [];
      form.querySelector('[data-first]').textContent = d ? `Первая: за ${periodName(d)}, подать до ${dayYear(d.date)}.` : '';
    },
    onSave: (v) => {
      const list = v.every ? due : rows.map((_, i) => ({ year: Number(v[`year${i}`]), date: v[`date${i}`] })).filter((r) => r.date);
      if (list.some((r) => !Number.isInteger(r.year) || r.year < 1900 || r.year > 9999)) throw new Error('Год: введи четыре цифры');
      if (new Set(list.map((r) => r.year)).size < list.length) throw new Error('Один год указан дважды');
      if (!v.every && !list.length) throw new Error('Укажи хотя бы один срок подачи');
      if (v.every && !v.start) throw new Error('Укажи срок подачи');
      const payAfter = v.pay && v.payAfter.trim() ? D.parseNum(v.payAfter) : 0;
      if (!Number.isInteger(payAfter) || payAfter < 0 || payAfter > 366) throw new Error('Платёж позже подачи: целое число дней от 0 до 366');
      const item = { ...carry(law, LAW_FORM), id: law?.id ?? uid(), type: 'law', kind: 'declaration', due: list,
        ...(v.every && { every: v.every, start: v.start, lag: Number(v.lag) }), ...(v.pay && { pay: true }), ...(payAfter && { payAfter }),
        ...filled({ name: v.name.trim(), to: v.to, country: v.country, scope: v.scope, currency: v.currency, source: v.source.trim(), checkedOn: v.checkedOn, checkAgain: v.checkAgain, share: v.share && true }) };
      app.commit((s) => D.put(s, fresh(item)), 'Декларация сохранена');
    },
    onDelete: law && (() => app.commit((s) => D.removeLaw(s, law.id), 'Декларация удалена')),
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
  const legal = parts.filter((p) => p.legal).reduce((s, p) => s + p.amount, 0);
  const row = (p) => {
    const from = D.get(state, p.from);
    const income = from?.type === 'tx';
    const name = !from ? 'Неизвестно' : income ? incomeName(from) : `Начальный остаток: ${from.name}`;
    const small = !from ? 'нет записи, откуда пришли эти деньги' : income ? `${dayYear(from.date)}, ${D.get(state, from.accountId)?.name ?? 'удалённый счёт'}` : '';
    const inner = `<span class="main">${esc(name)}${small ? `<small>${esc(small)}</small>` : ''}${p.confirmed ? '<small>есть подтверждение</small>' : p.legal ? '<em class="soft">отмечено легальным, документа нет</em>' : '<em>нет подтверждения</em>'}</span><span class="amt">${money(p.amount, currency)}<small>${pct((p.amount / total) * 100)}</small></span>`;
    return from ? `<li><button type="button" class="row" data-from="${esc(from.id)}">${inner}</button></li>` : `<li class="row static">${inner}</li>`;
  };
  const s = sheet({
    title: 'Откуда деньги', back: () => moneySheet(app, { tx, account }),
    body: parts.length ? `<p class="note">Подтверждено ${pct(total ? (sure / total) * 100 : 0)} суммы.${legal ? ` Ещё ${pct((legal / total) * 100)} отмечено легальным без документов.` : ''}</p>${rows('parts', parts.map(row))}
      <p class="note">Считается, что первыми уходят самые ранние поступления. Банк или налоговая могут считать иначе.</p>` : '<p class="note">На счёте нет денег, о происхождении которых можно судить по записям.</p>',
  });
  s.form.addEventListener('click', (e) => {
    const item = D.get(app.state, e.target.closest('[data-from]')?.dataset.from);
    if (item?.type === 'tx') over(() => txForm(app, { tx: item })); else if (item) app.opening(item.id);
  });
};
