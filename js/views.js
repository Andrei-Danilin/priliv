import * as D from './domain.js';
import { closedAs } from './link.js';
import { webUrl } from './schema.js';
import { esc, money, about, num, fine, round, pct, day, dayHuman, dayYear, spanName, monthName, periodName, plural, inBank, freqText, loadHead, loadRow, rateLine, DONE, monthFacts, paidMark, paidSum } from './format.js';
import { aheadNote, allNames, filingData, fromReserve, lackNote, topupData, missingNote, noticeBlock, partOf, tick, tips } from './notices.js';
import { tabs, rows, fold, boxHead, movable } from './lists.js';
import { finder, findBar, isFinding } from './filter.js';

const sign = { income: '+', expense: '−', transfer: '' };
const accName = (state, id) => esc(D.get(state, id)?.name ?? 'удалённый счёт');
/** Счёт записи плана. У расхода его может не быть, это не ошибка, а может быть несколько. */
const payFrom = (state, r) => (D.paidLater(r) ? 'счёт при оплате' : D.payers(state, r).map((a) => esc(a.name)).join(' или ') || 'удалённый счёт');

export const empty = (title, text, btn = '') => `<div class="empty"><p><b>${title}</b></p><p>${text}</p>${btn}</div>`;

const ACCESS = { limited: '<em class="soft">доступ ограничен</em>', blocked: '<em>заблокирован</em>' };

const nothing = `<section>${empty('Ничего не нашлось', 'Измени или сбрось фильтр.')}</section>`;

// ---------- группировка ----------
/** «По людям» запоминается вместе с другими видами, но без людей и в напоминаниях такого вида нет. */
const byOf = ({ state, by = '' }, people = true) => (by === 'people' && !(people && D.persons(state).length) ? '' : by);
/** Один переключатель на всех списках с датами. first — как список выглядит без группировки, people — есть ли вид «Люди». Четыре подписи на узком экране помещаются только короткими. */
const byBar = (by, first, people) => `<div class="seg by" role="group" aria-label="Группировка">${(people ? [['', first], ['week', 'Недели'], ['month', 'Месяцы'], ['people', 'Люди']] : [['', first], ['week', 'По неделям'], ['month', 'По месяцам']]).map(([k, t]) => `<button data-act="by" data-k="${k}" aria-pressed="${k === by}">${t}</button>`).join('')}</div>`;
/**
 * Сумма показанных записей: одна строка над каждым списком, с фильтром и без него. В неё входит и то, что под «Показать ещё».
 * entries — [{ kind, amount, currency, approx }], notes — оговорки о том, что именно сложено. rate: false — про курс уже сказано в «Как посчитано».
 */
const sumLine = (state, entries, { label = 'Сумма', notes = [], rate = true } = {}) => {
  const t = D.totals(state, entries);
  if (!t.n) return '';
  const show = (v) => (t.exact ? money : about)(v, t.currency);
  const rough = (kind) => (entries.some((e) => e.kind === kind && e.approx) ? '≈ ' : '');
  const parts = [t.expense && `<span>${rough('expense')}−${show(t.expense)}</span>`, t.income && `<span class="income">+${show(t.income)}</span>`, t.transfer && `<span>${t.expense || t.income ? 'переводы ' : ''}${rough('transfer')}${show(t.transfer)}</span>`].filter(Boolean);
  const hints = [rate && !t.exact && t.currency && parts.length && 'по сегодняшнему курсу', ...notes, t.missing.length && `без ${esc(t.missing.join(', '))}: нет курса`, t.lost && `без суммы на удалённом счёте: ${t.lost}`].filter(Boolean);
  return `<p class="sum"><span>${label}: ${t.n} ${plural(t.n, 'запись', 'записи', 'записей')}${hints.length ? `<small>${hints.join(', ')}</small>` : ''}</span><b>${parts.join('') || '—'}</b></p>`;
};
/** Сумма записей плана: каждая один раз, как в списке, даже если она повторяется. */
const rulesSum = (state, today, rs, active) => sumLine(state, rs.map((r) => ({ kind: r.kind, amount: D.amountAt(r, today), currency: r.currency, approx: D.isApprox(r) })),
  { rate: false, notes: [rs.some((r) => !active(r)) && 'вместе с закончившимися и на паузе'] });
/** Сумма группы или периода: доход и расход своими строками, а когда их нет — переводы. */
const flow = (t, cur, approx) => (t.income || t.expense ? [t.income && `<span class="income">+${about(t.income, cur)}</span>`, t.expense && `<span>${approx ? '≈ ' : ''}−${about(t.expense, cur)}</span>`].filter(Boolean).join('<br>') : t.transfer ? about(t.transfer, cur) : '');
/**
 * Записи по группам. Группы свёрнуты и видны все; open — раскрыты сразу: в операциях и под фильтром, где важны сами записи.
 * entries — [{ item, html — готовая строка, must }], sum(entries) — сумма в заголовке, more(группа) — строка перед её записями.
 * order — список, порядок которого задал владелец, без него по его порядку стоят только группы; drag — список, который здесь можно перетаскивать.
 * dated — записи стоят по датам, переставить можно только группы.
 * paid у строки — уже оплачено: в сумму заголовка не входит, стоит под ним отдельно.
 * Возвращает [{ html, must }] для rows(): сначала группы, потом записи без группы, а расставленное владельцем — по его порядку.
 */
const tree = (state, key, entries, { sum, more, empty: bare, open = false, drag = '', order = '', dated = false }) => {
  const { groups, loose } = D.groupTree(state, entries, { empty: bare, item: (e) => e.item });
  const sort = (xs) => (order ? D.inOrder(state, order, xs) : D.inGroupOrder(state, xs));
  const hold = (x) => (drag ? { ...x, html: movable(x.id, x.html) } : x);
  const placed = (boxes, rs) => (dated ? [...sort(boxes).map(hold), ...rs] : sort([...boxes, ...rs]).map(hold));
  const row = (e) => ({ ...e, id: e.item?.id });
  const box = ({ group: g, parts, inner = [] }) => {
    const all = [...parts, ...inner.flatMap((x) => x.parts)];
    const kids = [...(more ? [{ html: more(g), must: true }] : []), ...placed(inner.map(box), parts.map(row))];
    const wait = all.filter((e) => e.must).length;
    const paid = D.totals(state, all.filter((e) => e.paid));
    return { id: g.id, must: !open || wait > 0, html: `<li>${fold(`${open ? 'open-' : ''}${key}-${g.id}`, `<span class="main">${esc(g.name)}<small>${all.length ? `${all.length} ${plural(all.length, 'запись', 'записи', 'записей')}` : 'пока пусто'}</small>${paidSum(paid, paid.currency)}${wait ? `<em>не отмечено или без счёта: ${wait}</em>` : ''}</span><span class="amt">${sum(all)}</span>`,
      rows(`${key}-${g.id}`, kids.map((x) => x.html), { cls: 'rows inner', must: kids.map((x) => x.must), drag }), open, 'tree')}</li>` };
  };
  return placed(groups.map(box), loose.map(row));
};
/** Список по неделям или месяцам с суммами. entries — записи для D.periods(), у каждой html — готовая строка `<li>`, must — её нельзя сворачивать. С полем item внутри периода видны группы, open, drag и more — как в tree(). */
const byPeriod = (key, { state, today, by }, entries, { open = true, drag = '', more } = {}) => {
  const { base, missing, groups } = D.periods(state, entries, by);
  const rough = (es) => es.some((e) => e.approx);
  /** Рядом с оплаченным сумма заголовка — это остаток, так и подписана. */
  const rest = (es, t, cur) => { const s = flow(t, cur, rough(es.filter((e) => !e.paid))); return es.some((e) => e.paid) ? `${s || about(0, cur)}<small>осталось</small>` : s; };
  const sum = (es) => { const t = D.totals(state, es.filter((e) => !e.paid)); return rest(es, t, t.n ? t.currency : D.totals(state, es).currency); };
  const list = (g) => (g.list[0].item ? tree(state, `${key}-${by}-${g.key}`, g.list, { sum, more, open, drag, dated: true }) : g.list);
  const lines = (id, xs) => rows(id, xs.map((x) => x.html), { cls: 'rows inner', must: xs.map((x) => x.must), drag });
  const now = by === 'week' ? D.weekOf(today) : `${D.monthOf(today)}-01`;
  return `${missingNote(missing)}${rows(`${key}-${by}`, groups.map((g, i) => `<li>${fold(`${key}-${by}-${g.key}`, `<span class="main">${spanName(by, g.key, today)}<small>${g.key === now ? `${by === 'week' ? 'эта неделя' : 'этот месяц'}, ` : ''}${g.list.length} ${plural(g.list.length, 'запись', 'записи', 'записей')}</small>${paidSum(g.paid, base)}</span><span class="amt">${rest(g.list, g, base)}</span>`,
    lines(`${key}-${by}-${g.key}`, list(g)), i === 0)}</li>`))}`;
};

// ---------- для кого ----------
/** «Аня и Боря по 50 000», «Аня 50 000, Боря 30 000» или «Аня и Боря вместе». */
const whoNote = (state, people, currency) => {
  if (!people?.length) return '';
  const ids = people.map((p) => p.id);
  const same = people.every((p) => p.amount === people[0].amount);
  if (!people[0].amount) return esc(D.whoTitle(state, ids));
  return same ? `${esc(D.whoTitle(state, ids).replace(/ вместе$/, ''))}${ids.length > 1 ? ' по' : ''} ${about(people[0].amount, currency)}` : people.map((p) => `${esc(D.whoTitle(state, [p.id]))} ${about(p.amount, currency)}`).join(', ');
};
/**
 * Список по людям: у каждого его доли, общее на нескольких и на всю семью — отдельно, поэтому суммы не считаются дважды.
 * entries — [{ item, amount }], body(ключ, строки) — что внутри, sum(строки) — сумма в заголовке, all — показать и тех, у кого ничего нет.
 */
const byPerson = (state, entries, { key, body, sum, all }) => {
  const groups = D.byPeople(state, entries, (e) => e.item);
  const idle = all ? D.persons(state).filter((p) => !groups.some((g) => g.key === p.id)).map((p) => ({ key: p.id, who: [p.id], list: [] })) : [];
  const box = ({ key: k, who, list }) => `<li>${fold(`${key}-${k}`, `<span class="main">${esc(D.whoTitle(state, who))}<small>${list.length ? `${list.length} ${plural(list.length, 'запись', 'записи', 'записей')}` : 'пока пусто'}</small></span><span class="amt">${list.length ? sum(list) : ''}</span>`,
    `${list.length ? body(`${key}-${k}`, list) : ''}${who.length === 1 && D.get(state, who[0]) ? `<ul class="rows inner"><li><button class="row" data-act="person" data-id="${esc(who[0])}"><span class="main link">Имя и итоги</span></button></li></ul>` : ''}`, true, 'tree')}</li>`;
  const mine = groups.filter((g) => g.who.length === 1);
  return `<ul class="rows">${[...mine, ...idle, ...groups.filter((g) => g.who.length !== 1)].map(box).join('')}</ul>`;
};
const partNote = (share, full, currency) => (D.near(share, full) ? '' : `из ${about(full, currency)}`);
/** Разложить уже внесённое: кнопка видна, пока есть что. */
const arrangeBtn = (state, type) => (D.ungrouped(state)[type].length > 1 ? '<button class="btn ghost" data-act="arrange">Разложить по группам</button>' : '');

// ---------- цели ----------
const goalRow = (today) => ({ goal: g, parts, saved, missing, left, monthly }) => {
  const until = g.date && `${g.date < today ? 'срок был' : 'к'} ${dayYear(g.date)}`;
  const rest = missing.length ? `нет курса ${esc(missing.join(', '))}, итог неполный` : left === 0 ? 'вся сумма собрана' : left ? `осталось ${about(left, g.currency)}${monthly ? `, по ${about(monthly, g.currency)} в месяц` : ''}` : '';
  return `<li><button class="row" data-act="goal" data-id="${esc(g.id)}"><span class="main">${esc(g.name)}${[until, rest].filter(Boolean).map((x) => `<small>${x}</small>`).join('')}
    ${g.amount ? `<progress max="${g.amount}" value="${Math.min(saved, g.amount)}">${pct(saved / g.amount * 100)}</progress>` : ''}
    <small>${parts.length ? parts.map((p) => `${esc(p.account.name)}: ${num(p.amount)} ${esc(p.account.currency)}`).join('<br>') : 'пока ничего не отложено'}</small>${g.note ? `<small>${esc(g.note)}</small>` : ''}</span>
    <span class="amt">${about(saved, g.currency)}${g.amount ? `<small>из ${about(g.amount, g.currency)}</small>` : ''}</span></button></li>`;
};
const goalRows = (state, today, fits = () => true) => { const gs = D.goals(state, today).filter((x) => fits(x.goal)); return gs.length ? rows('goals', gs.map(goalRow(today))) : ''; };
const goalsSum = (state, today, fits) => {
  const gs = D.goals(state, today).filter((x) => fits(x.goal));
  const missing = [...new Set(gs.flatMap((g) => g.missing))];
  return sumLine(state, gs.map((g) => ({ kind: 'transfer', amount: g.saved, currency: g.goal.currency })), { label: 'Отложено', rate: false, notes: [missing.length && `итог неполный, нет курса ${esc(missing.join(', '))}`] });
};

// ---------- Обзор ----------
const cashNote = (service, name) => (service?.kind === 'cash' && !/^наличные/i.test(name) ? '<small>наличные</small>' : '');
/** Главное число — деньги без отложенного, весь остаток — строкой ниже. */
const accountRow = (a, bal, kept, name, note = '') => `<button class="row" data-act="account" data-id="${esc(a.id)}"><span class="main">${esc(name)}${note}${a.locked ? '<small>трудно вывести</small>' : ''}${ACCESS[a.access] ?? ''}${kept[a.id] ? `<small>всего ${num(bal[a.id])}, отложено ${num(kept[a.id])}</small>` : ''}</span><span class="amt ${bal[a.id] - (kept[a.id] ?? 0) < 0 ? 'neg' : ''}">${money(bal[a.id] - (kept[a.id] ?? 0), a.currency)}</span></button>`;
/** Что нельзя прятать внутри свёрнутой организации: минус на счёте и ограничения доступа. */
const alarms = (accounts, free) => {
  const minus = accounts.filter((a) => free(a) < 0).map((a) => esc(a.currency));
  return `${minus.length ? `<em>минус: ${[...new Set(minus)].join(', ')}</em>` : ''}${[...new Set(accounts.map((a) => ACCESS[a.access] ?? ''))].join('')}`;
};
/** Организация с несколькими счетами — строка с остатком основной валюты и общей суммой под ним, без основной — с общей суммой, счета внутри скрыты, пока её не нажмут. Единственный счёт — сразу строкой. */
const orgRow = (state, { service, accounts }, bal, kept, base) => {
  const id = D.orgId({ service, accounts });
  if (accounts.length < 2) return movable(id, `<li>${accountRow(accounts[0], bal, kept, accounts[0].name, cashNote(service, accounts[0].name))}</li>`);
  const rates = D.ratesOf(state);
  const free = (a) => bal[a.id] - (kept[a.id] ?? 0);
  const sums = accounts.map((a) => D.convert(free(a), a.currency, base, rates));
  const total = sums.includes(null) ? '' : about(sums.reduce((x, y) => x + y, 0), base);
  const main = D.mainCurrency({ service, accounts });
  const own = accounts.filter((a) => a.currency === main).reduce((x, a) => x + free(a), 0);
  const amt = main ? `${money(own, main)}<small>${total ? `всего ${total}` : 'всего: нет курса'}</small>` : total || '<small>нет курса</small>';
  const inner = [...accounts.map((a) => movable(a.id, `<li>${accountRow(a, bal, kept, inBank(service, a))}</li>`)), `<li><button class="row" data-act="bank" data-id="${esc(service.id)}" aria-label="Изменить остатки и валюты: ${esc(service.name)}"><span class="main link">Изменить остатки и валюты</span></button></li>`];
  return movable(id, `<li>${fold(`org-${service.id}`, `<span class="main">${esc(service.name)}${cashNote(service, service.name)}<small>${[...new Set(accounts.map((a) => esc(a.currency)))].join(', ')}</small>${alarms(accounts, free)}</span><span class="amt ${main && own < 0 ? 'neg' : ''}">${amt}</span>`,
    rows(`org-${id}`, inner, { cls: 'rows inner', must: inner.map(() => true), drag: 'accounts' }), false, 'bank')}</li>`);
};
export const home = (app) => {
  const { state, today, months, ai } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return empty('Начни со счетов', 'Добавь каждый счёт, кошелёк и наличные с текущим остатком. Потом внеси доходы и обязательные расходы в план, и появится прогноз.', '<button class="btn" data-act="account">Добавить счёт</button>');
  const f = D.forecast(state, today, months);
  const bal = D.balances(state, today);
  const next = D.pending(state, today, D.addDays(today, 30));
  const kept = D.reservedOn(state);
  const locked = accounts.some((a) => !D.isFree(a));
  const goals = goalRows(state, today);
  return `
    <section class="now">
      <h1>${about(f.startTotal, f.base)}</h1>
      <p>${f.reserved ? 'на счетах без отложенного' : 'на всех счетах'}${locked ? `, свободно доступно ${about(f.startFree, f.base)}` : ''}</p>
      ${f.reserved ? `<p>На цели отложено ещё ${about(f.reserved, f.base)}, вместе ${about(f.startTotal + f.reserved, f.base)}</p>` : ''}
      ${ai ? '<button class="btn ghost" data-act="chat">Спросить агента</button>' : ''}
    </section>
    ${noticeBlock(app, f)}
    <section>
      <div class="titled"><h2>Счета</h2><button class="link strong" data-act="account" aria-label="Добавить счёт">Добавить</button></div>
      ${rows('accounts', D.accountGroups(state).map((g) => orgRow(state, g, bal, kept, f.base)), { drag: 'accounts' })}
      ${app.demo ? '' : '<button class="btn ghost" data-act="statements">Сверить с банком</button>'}
      <button class="btn ghost" data-act="watch">Обмен данными и риски</button>
    </section>
    <section>
      <h2>Ближайшие 30 дней</h2>
      ${next.length ? rows('next', next.map((p) => row(state, p, today)), { must: next.map((p) => p.late) }) : empty('Ничего не ожидается', 'Добавь в план зарплату, аренду и другие регулярные суммы.', '<button class="btn ghost" data-go="plan">Открыть план</button>')}
    </section>
    ${goals ? `<section><h2>Цели</h2>${goals}</section>` : ''}`;
};

const row = (state, p, today) => {
  const r = p.rule;
  const where = r.kind === 'transfer' ? `${accName(state, r.accountId)} → ${accName(state, r.toAccountId)}` : payFrom(state, r);
  let when = '';
  if (p.approx) when = p.late ? `<em>${p.spent ? 'ещё не закрыто' : 'не отмечено'}</em>` : '';
  else if (p.late) when = r.kind === 'income' ? '<em>опаздывает</em>' : '<em>не отмечено</em>';
  else if (p.latest !== p.date) when = `<em class="soft">${p.date < today ? 'ждём' : 'может прийти'} до ${day(p.latest)}</em>`;
  return `<li class="due"><button class="row" data-act="due" data-id="${esc(r.id)}" data-date="${p.date}">
      <time datetime="${p.date}">${day(p.date)}</time>
      <span class="main">${esc(r.name)}</span>
      <span class="amt ${r.kind}">${p.approx ? `≈ ${about(p.amount, r.currency)}` : sign[r.kind] + money(p.amount, r.currency)}</span>
      <span class="meta"><small>${r.groupId && D.get(state, r.groupId) ? `${esc(D.groupName(state, r.groupId))}, ` : ''}${where}${p.spent ? `, потрачено ${num(p.spent)} ${esc(r.currency)}` : ''}${p.people ? `, ${whoNote(state, p.people, r.currency)}` : ''}</small>${when}</span></button>
    ${tick(`data-act="confirm" data-id="${esc(r.id)}" data-date="${p.date}"`, { name: r.name, date: p.date })}</li>`;
};

// ---------- Прогноз ----------
export const forecastView = (app) => {
  const { state, today, months, focus } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length || !D.list(state, 'rule').length) return `<h1 class="title">Прогноз</h1>${empty('Пока не из чего считать', 'Нужен хотя бы один счёт и доходы или расходы в плане.', `<button class="btn" data-go="${accounts.length ? 'plan' : 'home'}">${accounts.length ? 'Открыть план' : 'Добавить счета'}</button>`)}`;
  const f = D.forecast(state, today, months);
  const net = f.total.at(-1) - f.startTotal;
  const rough = f.months.reduce((s, m) => s + m.approx, 0);
  const acc = D.get(state, focus);
  const needs = [...accounts.flatMap((a) => f.accounts[a.id].topups.map((t) => ({ t, act: topupData(a.id, t, a.currency), name: esc(a.name), cur: a.currency, why: fromReserve(f, a) ? 'иначе придётся взять из отложенного' : 'иначе уйдёт в минус' }))),
    ...f.shared.flatMap((x) => x.topups.map((t) => ({ t, act: topupData(x.to.id, t, x.currency), name: esc(allNames(x.accounts)), cur: x.currency, why: `на любой из них, иначе не хватит: ${esc(x.names.join(', '))}` })))].sort((x, y) => (x.t.date < y.t.date ? -1 : 1));
  const aside = acc ? [...new Set(f.shared.filter((x) => x.accounts.includes(acc)).flatMap((x) => x.names))] : [];
  return `
    <h1 class="title">Прогноз</h1>
    <div class="seg" role="group" aria-label="Срок прогноза, месяцев">${[2, 3, 4, 5, 6].map((n) => `<button data-act="months" data-n="${n}" aria-pressed="${n === months}">${n} мес</button>`).join('')}</div>
    ${noticeBlock(app, f, { calc: true })}
    <p class="lead">Через ${months} ${plural(months, 'месяц', 'месяца', 'месяцев')} будет ${about(f.total.at(-1), f.base)}, это на ${about(Math.abs(net), f.base)} ${net < 0 ? 'меньше' : 'больше'}, чем сейчас.${f.reserved ? ` Отложенное на цели, ${about(f.reserved, f.base)}, сюда не входит.` : ''}</p>
    ${rough > 0.5 ? `<p class="note">В расходах есть примерные траты: ≈ ${about(rough, f.base)}.</p>` : ''}
    <div class="chips scroll" role="group" aria-label="Что показать на графике"><button data-act="focus" data-id="" aria-pressed="${!acc}">Все счета</button>${D.accountGroups(state).flatMap((g) => g.accounts).map((a) => `<button data-act="focus" data-id="${esc(a.id)}" aria-pressed="${acc?.id === a.id}">${esc(a.name)}</button>`).join('')}</div>
    <div id="chart" class="chart"></div>
    ${aside.length ? `<p class="note">Без расходов, которые можно оплатить и с другого счёта: ${esc(aside.join(', '))}.</p>` : ''}
    ${tabs('forecast', 'Подробности прогноза', [{ id: 'needs', name: 'Завести на счета', body: `<section>
      ${needs.length ? rows('needs', needs.map(({ t, act, name, cur, why }) => `<li><button class="row" ${act}><time>${day(t.date)}</time><span class="main">${name}<small>${why}</small></span><span class="amt">${about(t.amount, cur)}</span></button></li>`)) : `<p class="note">${f.reserved ? 'На всех счетах хватает и без отложенного на цели.' : 'Ни один счёт не уходит в минус.'}</p>`}
      ${f.unassigned.length ? `<h3>Счёт выберешь при оплате</h3>${lackNote(today, f)}<p class="note">Приготовь эти суммы к указанному дню, на любом счёте или наличными.</p>${rows('unassigned', f.unassigned.map((u) => `<li class="row static"><time>${day(u.date)}</time><span class="main">${esc(u.names.join(', '))}<small>${monthName(D.monthOf(u.date))}</small></span><span class="amt">${u.approx ? '≈ ' : ''}${about(u.amount, u.currency)}</span></li>`))}` : ''}
    </section>` }, { id: 'months', name: 'По месяцам', body: `<section>
      <div class="table">
        <div class="tr th"><span>${esc(f.base)}</span><span>Доход</span><span>Расход</span><span>На конец</span></div>
        ${f.months.map((m) => `<details><summary class="tr"><span>${monthName(m.month)}</span><span class="num">${round(m.income)}</span><span class="num">${round(m.expense)}</span><span class="num ${m.end < 0 ? 'neg' : ''}">${round(m.end)}</span></summary>
          <ul class="sub">${m.events.map((e) => `<li><span>${e.spread ? 'весь месяц' : day(e.date)}</span><span>${esc(e.name)}</span><span class="${e.kind}">${e.approx ? '≈ ' : sign[e.kind]}${about(e.amount, e.currency)}</span></li>`).join('') || '<li><span></span><span>Событий нет</span><span></span></li>'}${m.loss > 0.5 ? `<li><span></span><span>Потери на переводах</span><span>−${about(m.loss, f.base)}</span></li>` : ''}</ul></details>`).join('')}
      </div>
      <p class="note">Доход считается по самой поздней ожидаемой дате, курсы — сегодняшние на весь срок.</p>
    </section>` }])}`;
};
export const chartData = ({ state, today, months, focus }) => {
  const f = D.forecast(state, today, months);
  const acc = D.get(state, focus);
  if (acc) return { dates: f.dates, currency: acc.currency, series: [{ name: acc.name, cls: 's1', values: f.accounts[acc.id].series }] };
  const series = [{ name: 'Всего', cls: 's1', values: f.total }];
  if (D.list(state, 'account').some((a) => !D.isFree(a))) series.push({ name: 'Доступно', cls: 's2', values: f.free });
  return { dates: f.dates, currency: f.base, series };
};

// ---------- План ----------
const siteLink = (r) => {
  const url = webUrl(r.url);
  return url ? `<a class="site" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Открыть сайт: ${esc(r.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 5H5v14h14v-5M14 4h6v6M20 4l-9 9"/></svg></a>` : '';
};
const subsGroup = (state, today, orphans, fits, none, drag) => {
  const subs = D.inOrder(state, 'subs', D.subscriptions(state, today).filter((s) => fits(s.rule)), (s) => s.rule.id);
  return { n: subs.length, body: `<section id="subs">
    ${rulesSum(state, today, subs.map((s) => s.rule), (r) => subs.some((s) => s.rule === r && s.next))}
    ${subs.length ? rows('plan-subs', subs.map(({ rule: r, next }) => movable(r.id, `<li class="linked"><button class="row ${next ? '' : 'off'}" data-act="rule" data-id="${esc(r.id)}"><span class="main">${esc(r.name)}<small>${freqText(r)}, ${payFrom(state, r)}${r.paused ? ', на паузе' : next ? '' : ', закончилась'}</small>${next ? `<small>${next < today ? 'списание' : 'спишется'} ${next.slice(0, 4) === today.slice(0, 4) ? day(next) : dayYear(next)}</small>` : ''}${next && next < today ? '<em>не отмечено</em>' : ''}${orphans.has(r.id) ? '<em>не в прогнозе, выбери счёт</em>' : ''}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span><span class="amt expense">${sign.expense}${money(D.amountAt(r, today), r.currency)}</span></button>${siteLink(r)}</li>`)), { drag: drag && 'subs', must: subs.map((s) => orphans.has(s.rule.id) || (s.next && s.next < today)) }) : `<p class="note">${none || 'Музыка, облако, связь: сумма, период, счёт и адрес сервиса.'}</p>`}</section>` };
};
/** Вход в состав группы: первой строкой в каждой раскрытой группе «Плана», на всех его видах. */
const partsRow = (g) => `<li><button class="row" data-act="group" data-id="${esc(g.id)}" aria-label="Состав и итоги: ${esc(g.name)}"><span class="main link">Состав и итоги</span></button></li>`;
/** План по датам: ещё не отмеченные события прогноза, поэтому суммы по месяцам те же, что в «Прогнозе». Оплаченное в текущем периоде и дальше стоит под ними и в эти суммы не входит. */
const planDates = (app, fits, none) => {
  const { state, today, months = 6, by } = app;
  const ahead = D.planEvents(state, today, months, by).map((e) => ({ ...e, item: D.get(state, e.ruleId ?? e.txId) })).filter((e) => fits(e.item, e.amount)).map((e) => ({ ...e, must: e.late,
    html: `<li><button class="row" data-act="${e.item.type}" data-id="${esc(e.item.id)}"><time>${day(e.spread ? e.from : e.date)}</time><span class="main">${esc(e.item.type === 'rule' ? e.item.name : e.name)}${e.spread ? `<small>понемногу до ${day(e.date)}</small>` : ''}${e.people ? `<small>${whoNote(state, e.people, e.currency)}</small>` : ''}${e.late ? '<em>не отмечено</em>' : ''}</span><span class="amt ${e.kind}">${e.approx ? '≈ ' : sign[e.kind]}${about(e.amount, e.currency)}</span></button></li>` }));
  const first = `${D.monthOf(today)}-01`;
  const start = by === 'week' ? D.weekOf : (d) => `${D.monthOf(d)}-01`;
  const done = D.paidEvents(state, today, start(today), D.endOfMonth(D.addMonths(first, months)), by).map((e) => ({ ...e, item: D.get(state, e.txId ?? e.ruleId) })).map((e) => ({ ...e, name: D.get(state, e.ruleId).name })).filter((e) => fits(e.txId ? { ...e.item, name: e.name } : e.item, e.amount)).map((e) => ({ ...e,
    html: `<li><button class="row" data-act="${e.item.type}" data-id="${esc(e.item.id)}"><time>${day(e.paidOn)}</time><span class="main">${esc(e.name)}${paidMark(e)}${e.people ? `<small>${whoNote(state, e.people, e.currency ?? '')}</small>` : ''}</span><span class="amt soft">${sign[e.kind]}${about(e.amount, e.currency ?? '')}</span></button></li>` }));
  const all = [...ahead, ...done].sort((a, b) => start(a.date).localeCompare(start(b.date))); // внутри периода сначала то, что ещё ждёт
  const part = (id, name) => { const xs = all.filter((e) => !id || e.kind === id); return { id: id || 'all', name, body: xs.length ? sumLine(state, xs.filter((e) => !e.paid), { rate: false, notes: [xs.some((e) => e.paid) && 'без оплаченного'] }) + byPeriod(`plan${id}`, app, xs, { more: partsRow, open: isFinding(app.find), drag: isFinding(app.find) ? '' : 'groups' }) : `<p class="note">${none || 'Ближайших событий нет.'}</p>` }; };
  return tabs('plan-dates', 'Что показать', [part('', 'Все'), part('expense', 'Расходы'), part('income', 'Доходы'), part('transfer', 'Переводы')]);
};
/** Из чего сложены числа «Плана». Здесь только постоянные правила: то, из-за чего суммы неверны, стоит в «Уведомлениях» и рядом с суммой. */
const planHow = (by, months) => [['Средние за месяц', 'Сумма записи делится на её период. Разовые, закончившиеся и записи на паузе не входят'],
  ['Расходы этого месяца', 'Только расходы плана за этот месяц, вместе с тратами из бюджетов. Расходы не из плана сюда не входят'],
  ...(by === 'people' ? [['Что в списке', 'У каждого его доля. Общее на нескольких стоит отдельной строкой и не делится'], ['Сумма над списком', 'По сегодняшнему курсу. Повторяющаяся запись считается один раз']]
    : by ? [['Что в списке', `Ещё не отмеченное на срок прогноза: ${months} ${plural(months, 'месяц', 'месяца', 'месяцев')}. Оплаченное стоит ниже с галочкой, в том месяце, на который было запланировано`], ['Какие даты', 'Просроченное стоит сегодняшним днём, доход — самой поздней датой'], ['Сумма над списком', 'По сегодняшнему курсу. Переводы в доходы и расходы не входят'], ['Порядок', 'Записи стоят по датам. Группу можно перетащить вверх или вниз, порядок групп один во всём «Плане»']]
    : [['Сумма над списком', 'По сегодняшнему курсу. Повторяющаяся запись считается один раз'], ['Порядок', 'Перетащи запись или группу вверх или вниз: мышкой сразу, пальцем — после короткого удержания. Новое встаёт в конец. В другую группу запись переносят на листе «Группы»']])];
/** «Сводка плана»: средние за месяц и пояснения. Свёрнутый блок помнит устройство, «Как посчитано» закрыто, пока его не откроют. */
const planGist = ({ state, today, by = '', months = 6, gist = '1' }, live, { income, expense, base, facts }) => {
  const rest = income - expense;
  const subs = live.filter(D.isSubscription);
  const { month } = D.monthlyTotal(state, subs, today);
  const fact = (name, value, more = '') => `<div><dt>${name}</dt><dd>${about(value, base)}${more}</dd></div>`;
  return `<section class="box">${boxHead('gist', !!gist, 'Сводка плана', `${rest < 0 ? 'не хватает' : 'остаётся'} ${about(Math.abs(rest), base)} в месяц`)}${gist ? `
    <dl class="facts">${fact('Приходит в месяц', income)}${fact('Уходит в месяц', expense)}${subs.length ? fact('из них подписки', month, `<small>${about(month * 12, base)} в год</small>`) : ''}${fact(rest < 0 ? 'Не хватает' : 'Остаётся', Math.abs(rest))}${facts}</dl>
    ${fold('plan-how', '<span class="main">Как посчитано</span>', tips(planHow(by, months)), false, 'how')}` : ''}</section>`;
};
/** Чем закрыта запись: оплачена, пропущена или вышел срок. */
const closedNote = (state, r) => { const x = closedAs(state, r); return `<small>${x.state === 'paid' ? `${DONE[r.kind]} ${dayYear(x.date)}` : x.state === 'skipped' ? 'пропущено' : x.date ? `закончилось ${dayYear(x.date)}` : 'закончилось'}</small>`; };
export const plan = (app) => {
  const { state, today, months = 6, find } = app;
  const by = byOf(app);
  const f = D.forecast(state, today, months);
  const rules = D.list(state, 'rule');
  const orphans = new Set(D.orphanRules(state, today).map((r) => r.id));
  const due = D.pending(state, today, D.addMonths(today, 12));
  const next = Object.fromEntries(due.map((p) => [p.rule.id, p.date]).reverse()); // ближайшая неотмеченная дата
  const live = D.activeRules(state, today);
  const active = (r) => live.has(r.id);
  const closed = (r) => !active(r) && !r.paused;
  const of = D.grouper(state);
  const when = (r) => next[r.id] ?? '9';
  const total = (kind) => D.monthlyTotal(state, rules.filter((r) => r.kind === kind && active(r)), today);
  const partly = Object.fromEntries(due.filter((p) => p.spent).map((p) => [p.rule.id, p]));
  const first = `${D.monthOf(today)}-01`;
  const paid = D.paidEvents(state, today, first, '9999');
  const paidBy = Object.fromEntries(paid.filter((e) => !e.spread).map((e) => [e.ruleId, e])); // последняя оплата этого месяца и вперёд
  const gone = (r) => closed(r) && !paidBy[r.id]; // оплаченное в этом месяце ещё стоит на своём месте
  const fits = finder(state, find, today);
  const goals = D.list(state, 'goal');
  const found = [...rules, ...goals].filter((x) => fits(x)).length;
  const none = isFinding(find) && (found ? 'Здесь ничего не нашлось, посмотри другие вкладки.' : 'Ничего не нашлось. Измени или сбрось фильтр.');
  const line = (kind) => (r, who = whoNote(state, D.fitPeople(r.people, r.amount, D.amountAt(r, today)), r.currency)) => {
    const b = r.freq === 'budget' && active(r) ? D.budgetMonth(state, r, D.monthOf(today), today) : null;
    const link = siteLink(r);
    const rough = D.isApprox(r);
    return `<li${link ? ' class="linked"' : ''}><button class="row ${active(r) ? '' : 'off'}" data-act="rule" data-id="${esc(r.id)}"><span class="main">${esc(r.name)}<small>${r.byGroup ? 'лимит на всю группу' : freqText(r)}, ${kind === 'transfer' ? `${accName(state, r.accountId)} → ${accName(state, r.toAccountId)}` : payFrom(state, r)}${r.paused ? ', на паузе' : ''}</small>${paidBy[r.id] && !partly[r.id] ? paidMark(paidBy[r.id], true) : closed(r) ? closedNote(state, r) : ''}${who ? `<small>${who}</small>` : ''}${orphans.has(r.id) ? '<em>не в прогнозе, выбери счёт</em>' : ''}${b ? `<small>потрачено ${num(b.spent)} из ${num(b.planned)} ${esc(r.currency)}</small><progress max="${b.planned}" value="${Math.min(b.spent, b.planned)}" class="${b.spent > b.planned ? 'over' : ''}">${pct(b.spent / b.planned * 100)}</progress>` : ''}${partly[r.id] ? `<small>потрачено ${num(partly[r.id].spent)} ${esc(r.currency)}, осталось ≈ ${num(partly[r.id].amount)}</small>` : ''}${rough && r.note ? `<small>${esc(r.note)}</small>` : ''}</span><span class="amt ${kind}">${rough ? '≈ ' : sign[kind]}${money(D.amountAt(r, today), r.currency)}</span></button>${link}</li>`;
  };
  const must = (r) => orphans.has(r.id) || next[r.id] < today;
  /** Записи вкладки: сначала группы, потом остальное. Пустую группу показываем в расходах, иначе её было бы не найти. */
  const planItems = (kind, rs) => tree(state, `group-${kind}`, rs.map((r) => ({ item: r, html: line(kind)(r), must: must(r) })), {
    open: isFinding(find), drag: isFinding(find) ? '' : kind, order: kind, empty: kind === 'expense' && !isFinding(find), sum: (es) => loadHead(D.groupLoad(state, es.map((e) => e.item).filter(active), today), kind),
    more: partsRow,
  });
  /** Весь план по людям: доход и расход вместе, внутри — те же группы. */
  const planPeople = () => {
    const rs = rules.filter((r) => r.kind !== 'transfer' && fits(r)).sort((a, b) => active(b) - active(a) || a.name.localeCompare(b.name));
    const sum = (es) => { const load = D.groupLoad(state, es.map((e) => ({ ...e.item, amount: e.amount })).filter(active), today); return ['expense', 'income'].map((k) => loadRow(load, k)).join(''); };
    const body = (key, es) => { const items = tree(state, key, es.map((e) => {
      const r = { ...e.item, amount: e.amount };
      return { ...e, html: line(r.kind)(r, partNote(e.amount, e.item.amount, r.currency) && `из ${about(D.amountAt(e.item, today), r.currency)}`), must: must(r) };
    }), { sum, more: partsRow, open: isFinding(find) }); return rows(key, items.map((x) => x.html), { cls: 'rows inner', must: items.map((x) => x.must) }); };
    return `<section>${rulesSum(state, today, rs, active)}${rs.length || !isFinding(find) ? byPerson(state, rs.map((r) => ({ item: r, amount: r.amount })), { key: 'plan-who', sum, body, all: !isFinding(find) }) : `<p class="note">${none}</p>`}</section>`;
  };
  // Примерные траты стоят среди обычных расходов, их отличает знак ≈
  const group = (kind, hint) => {
    const all = rules.filter((r) => r.kind === kind && (!D.isSubscription(r) || of(r)) && fits(r)).sort((a, b) => active(b) - active(a) || when(a).localeCompare(when(b)) || a.name.localeCompare(b.name));
    // Оплаченное остаётся до конца месяца, остальное закрытое лежит отдельно, поиск раскрывает его сам
    const [rs, past] = [all.filter((r) => !gone(r)), all.filter(gone)];
    const items = planItems(kind, rs);
    const wait = rs.filter((r) => !closed(r));
    return { n: wait.length, body: `<section>
      ${kind === 'transfer' ? '' : `<button class="btn ghost" data-act="group" data-kind="${kind}">Добавить составной ${kind === 'income' ? 'доход' : 'расход'}</button>`}${rulesSum(state, today, wait, active)}${items.length ? rows(`plan-${kind}`, items.map((x) => x.html), { must: items.map((x) => x.must), drag: isFinding(find) ? '' : kind }) : past.length ? '' : `<p class="note">${none || hint}</p>`}
      ${past.length ? `<details class="more" ${isFinding(find) ? 'open' : ''}><summary>Оплачено и закончилось: ${past.length}</summary>${rows(`plan-past-${kind}`, past.map((r) => line(kind)(r)))}</details>` : ''}</section>` };
  };
  if (!D.list(state, 'account').length) return `<h1 class="title">План</h1>${empty('Сначала нужны счета', 'Доходы и расходы привязаны к счёту, на который они приходят.', '<button class="btn" data-act="account">Добавить счёт</button>')}`;
  // Запись с удалённым счётом не должна прятаться за соседней вкладкой
  const lost = (id) => rules.filter((r) => orphans.has(r.id) && partOf(r) === id).length;
  const part = (id, name, x) => ({ id, name, ...x, alert: lost(id) ? `без счёта: ${lost(id)}` : '' });
  const { month: i, base, missing: noRate } = total('income'); const { month: e, missing: noRate2 } = total('expense');
  const now = D.periods(state, paid.filter((e) => e.date <= D.endOfMonth(first)), 'month');
  const facts = monthFacts(D.monthOf(today), [now.groups[0]?.paid.expense ?? 0, base], [f.months[0].expense, base], f.months[0].approx > 0);
  return `<div class="titled"><h1 class="title">План</h1><button class="link strong" data-act="groups">Группы</button></div>
    ${planGist({ ...app, by }, rules.filter(active), { income: i, expense: e, base, facts })}
    ${noticeBlock(app, f, { calc: true })}${missingNote([...new Set([...noRate, ...noRate2, ...now.missing])].filter((c) => !f.missing.includes(c)))}
    ${findBar(app, rules.length + goals.length, found)}${byBar(by, 'Записи', D.persons(state).length > 0)}${by ? '' : arrangeBtn(state, 'rule')}
    ${by === 'people' ? planPeople() : by ? planDates(app, fits, none) : tabs('plan', 'Раздел плана', [
    part('income', 'Доходы', group('income', 'Зарплаты, контракты, проценты: всё, что приходит на счета.')),
    part('expense', 'Расходы', group('expense', 'Аренда, школа, кружки, еда. У подарков или отпуска отметь «Сумма примерная»: точной ещё нет, но в прогнозе она будет.')),
    part('subs', 'Подписки', subsGroup(state, today, orphans, fits, none, !isFinding(find))),
    part('goals', 'Цели', { n: goals.filter((g) => fits(g)).length, body: `<section id="goals">
      ${goalsSum(state, today, fits)}${goalRows(state, today, fits) || `<p class="note">${none || 'Накопления, например на первый взнос. Отложенное лежит на твоих счетах, но в общую сумму и «доступно» не входит.'}</p>`}</section>` }),
    part('transfer', 'Переводы', group('transfer', 'Регулярные переводы между своими счетами, чтобы прогноз по каждому счёту был точным.')),
  ])}`;
};

// ---------- Напоминания ----------
const DUE_FILTER = { rule: ['rule'], law: ['filing', 'tax'], own: ['own'] };
const dueRow = (state, x, today) => {
  if (x.kind === 'rule') return row(state, x.source, today);
  const r = x.source;
  const own = x.kind === 'own';
  const about = own ? [r.approx && 'дата примерная', r.freq === 'once' ? '' : freqText(r), r.note].filter(Boolean).join(', ') : `${x.kind === 'filing' ? 'подать' : 'налог'} за ${periodName(r)}${x.kind !== 'tax' ? '' : r.tax.state === 'paused' ? ', платёж на паузе' : ', сумма не указана'}`;
  const far = x.date > D.addMonths(today, 11) ? `<small>${x.date.slice(0, 4)}</small>` : '';
  return `<li class="due"><button class="row" ${own ? `data-act="remind" data-id="${esc(r.id)}"` : filingData(r)}>
      <time datetime="${x.date}">${day(x.date)}${far}</time><span class="main">${esc(x.name)}</span>
      <span class="meta">${about ? `<small>${esc(about)}</small>` : ''}${x.state === 'late' ? '<em>срок прошёл</em>' : ''}</span></button>
    ${own ? tick(`data-act="reminded" data-id="${esc(r.id)}"`, x) : ''}</li>`;
};
export const remindersView = (app) => {
  const { state, today, dueFilter = '', find, months = 6 } = app;
  const by = byOf(app, false);
  const fits = finder(state, find, today);
  // По неделям и месяцам нужны все даты: без повторов суммы дальних месяцев были бы неполными
  const every = (by ? D.deadlines(state, today, D.endOfMonth(D.addMonths(`${D.monthOf(today)}-01`, months))) : D.reminders(state, today)).filter((x) => !dueFilter || DUE_FILTER[dueFilter].includes(x.kind));
  const all = every.filter((x) => (x.kind === 'rule' ? fits(x.source.rule, x.source.amount) : fits(x.kind === 'own' ? x.source : { name: x.name })));
  const entry = (x) => ({ date: x.date, kind: 'expense', ...(x.kind === 'rule' && { amount: x.source.amount, currency: x.source.rule.currency, approx: D.isApprox(x.source.rule) }) });
  const ahead = all.filter((x) => x.date >= today);
  const near = D.addDays(today, D.NEAR_DAYS);
  const part = (title, xs) => (xs.length ? `<section><h2>${title}</h2>${rows(title, xs.map((x) => dueRow(state, x, today)), { must: xs.map((x) => x.date < today) })}</section>` : '');
  const done = !dueFilter || dueFilter === 'own' ? D.doneReminders(state).filter((r) => fits(r)) : [];
  return `<h1 class="title">Напоминания</h1>
    <div class="seg" role="group" aria-label="Фильтр">${[['', 'Все'], ['rule', 'Расходы'], ['law', 'Декларации'], ['own', 'Свои']].map(([k, t]) => `<button data-act="dueFilter" data-k="${k}" aria-pressed="${k === dueFilter}">${t}</button>`).join('')}</div>
    ${findBar(app, every.length, all.length + done.length)}${byBar(by, 'По срокам')}${sumLine(state, all.map(entry))}
    ${part('Просрочено', all.filter((x) => x.date < today))}
    ${by && ahead.length ? `<section>${byPeriod('due', { ...app, by }, ahead.map((x) => ({ ...entry(x), html: dueRow(state, x, today) })))}</section>` : ''}
    ${by ? '' : part(`Ближайшие ${D.NEAR_DAYS} дней`, all.filter((x) => x.date >= today && x.date <= near))}
    ${by ? '' : part('Дальше', all.filter((x) => x.date > near))}
    ${all.length ? '' : isFinding(find) ? nothing : `<section>${empty('Сроков нет', 'Расходы из плана и декларации появятся здесь сами. Всё остальное, например продлить документ, добавь «плюсом» внизу.')}</section>`}
    ${done.length ? `<details class="more"><summary>Сделано: ${done.length}</summary>${rows('done', done.map((r) => `<li><button class="row off" data-act="remind" data-id="${esc(r.id)}"><time>${day(r.start)}</time><span class="main">${esc(r.name)}</span></button></li>`))}</details>` : ''}
    <section><button class="btn ghost" data-act="laws">Декларации и их сроки</button>
      <button class="btn ghost" data-act="calendar">Сроки в календарь телефона</button></section>`;
};

// ---------- Операции ----------
/** Строка операции. dated — дата в самой строке: в группе по неделям или месяцам дней несколько. */
const opRow = (state, t, rates, dated, of, who = whoNote(state, D.peopleOf(state, t), D.get(state, t.accountId)?.currency ?? '')) => {
  const a = D.get(state, t.accountId); const b = D.get(state, t.toAccountId);
  const title = t.kind === 'transfer' ? `${accName(state, t.accountId)} → ${accName(state, t.toAccountId)}` : esc(D.itemName(t));
  const deal = t.kind === 'transfer' && D.dealRate(t.amount, a?.currency, t.toAmount, b?.currency, rates);
  const sub = t.kind === 'transfer' ? [t.route, deal && `курс ${rateLine(deal)}`, t.loss != null ? `потери ${pct(t.loss)}` : '', t.fee ? `комиссия ${fine(t.fee)} ${t.feeCurrency ?? a?.currency ?? ''}` : '', t.note].filter(Boolean).map(esc).join(', ') : `${of(t) && !dated ? `${esc(D.groupName(state, of(t)))}, ` : ''}${t.note && t.category ? `${esc(t.category)}, ` : ''}${accName(state, t.accountId)}${D.exchangeOf(state, t) ? ', через обмен' : ''}`;
  const note = who ? `<small>${who}</small>` : '';
  return `<li><button class="row" data-act="tx" data-id="${esc(t.id)}">${dated ? `<time>${day(t.date)}</time>` : ''}<span class="main">${title}<small>${sub}</small>${note}${t.adjust ? `<em class="warn">${D.itemName(t) === D.ADJUST ? 'без подробностей' : 'выравнивание'}</em>` : ''}</span><span class="amt ${t.kind}">${sign[t.kind]}${money(t.amount, a?.currency ?? '')}${t.kind === 'transfer' ? `<small>${money(t.toAmount, b?.currency ?? '')}</small>` : ''}</span></button></li>`;
};
/** Сколько операций видно сразу. Лента по дням на вкладки не делится. */
export const OPS = 15;
const adjustNote = (state, today) => {
  const sums = D.adjusted(state, D.monthOf(today)).flatMap((x) => [x.spent && `−${money(x.spent, x.currency)}`, x.got && `+${money(x.got, x.currency)}`]).filter(Boolean);
  return `<p class="note">${sums.length ? `В этом месяце без записи прошло: ${sums.join(', ')}. ` : ''}Вспомнил, что это было? Нажми на строку и впиши название или категорию.</p>`;
};
export const operations = (app) => {
  const { state, today, filter = '', limit = OPS, find } = app;
  const by = byOf(app);
  const kinds = D.list(state, 'tx').filter((t) => !filter || (filter === 'adjust' ? t.adjust : t.kind === filter));
  const fits = finder(state, find, today);
  const all = kinds.filter((t) => fits(t)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.updatedAt - a.updatedAt));
  const views = [['', 'Все'], ['expense', 'Расходы'], ['income', 'Доходы'], ['transfer', 'Переводы'], ...(filter === 'adjust' || D.list(state, 'tx').some((t) => t.adjust) ? [['adjust', 'Выравнивания']] : [])];
  const seg = `<div class="seg ${views.length > 4 ? 'many' : ''}" role="group" aria-label="Фильтр">${views.map(([k, t]) => `<button data-act="filter" data-k="${k}" aria-pressed="${k === filter}">${t}</button>`).join('')}</div>`;
  const rates = D.ratesOf(state);
  const stats = filter === 'transfer' ? D.routeStats(state) : [];
  const entries = all.map((t) => ({ date: t.date, kind: t.kind, amount: t.amount, currency: D.get(state, t.accountId)?.currency, t }));
  const of = D.grouper(state);
  const line = (t) => opRow(state, t, rates, !!by, of);
  /** Внутри человека — месяцы, в них группы. Переводы между своими счетами ни на кого не тратятся. */
  const people = () => {
    const month = D.monthOf(today);
    const own = entries.filter((e) => e.kind !== 'transfer').map((e) => ({ ...e, item: e.t }));
    if (!own.length) return '<p class="note">У переводов между своими счетами людей нет.</p>';
    return byPerson(state, own, {
      key: 'ops-who', all: !isFinding(find) && !filter,
      sum: (es) => { const t = D.totals(state, es.filter((e) => D.monthOf(e.date) === month)); return `${flow(t, t.currency) || '—'}<small>${monthName(month)}</small>`; },
      body: (key, es) => byPeriod(key, { state, today, by: 'month' }, es.map((e) => ({ ...e, html: opRow(state, { ...e.t, amount: e.amount }, rates, true, of, partNote(e.amount, e.t.amount, e.currency ?? '')) }))),
    });
  };
  const groups = by ? [] : Object.entries(all.slice(0, limit).reduce((g, t) => { (g[t.date] ??= []).push(t); return g; }, {}));
  return `<h1 class="title">Операции</h1>${seg}${findBar(app, kinds.length, all.length)}${byBar(by, D.persons(state).length ? 'Дни' : 'По дням', D.persons(state).length > 0)}${by ? '' : arrangeBtn(state, 'tx')}${aheadNote(state, today)}
    ${stats.length ? `<section><h2>Потери по маршрутам</h2>${rows('routes', stats.map((s) => `<li class="row static"><span class="main">${esc(s.route)}<small>${s.from} → ${s.to}, ${s.n} ${plural(s.n, 'перевод', 'перевода', 'переводов')}</small></span><span class="amt num">${pct(s.avg)}</span></li>`))}</section>` : ''}
    ${filter === 'transfer' && D.list(state, 'account').length > 1 ? '<button class="btn ghost" data-act="compare">Сравнить способы перевода</button>' : ''}
    ${filter === 'income' ? '<button class="btn ghost" data-act="incomes">Доходы и декларации</button>' : ''}
    ${filter === 'adjust' ? adjustNote(state, today) : ''}
    ${sumLine(state, entries)}
    ${groups.map(([d, ts]) => `<section class="day"><h2>${dayHuman(d)}${d > today ? ', запланировано' : ''}</h2><ul class="rows">${ts.map(line).join('')}</ul></section>`).join('') || (by && all.length ? `<section>${by === 'people' ? people() : byPeriod('ops', app, entries.map((e) => ({ ...e, item: e.t, html: line(e.t) })))}<p class="note">Суммы пересчитаны по сегодняшнему курсу. Переводы между своими счетами в них не входят.</p></section>` : '') || (isFinding(find) ? nothing : '') || (filter === 'adjust' ? empty('Выравниваний нет', 'Они появляются, когда ты правишь остаток счёта.') : empty('Операций пока нет', 'Нажми «плюс» внизу, чтобы записать расход, доход или перевод.'))}
    ${!by && all.length > limit ? '<button class="btn ghost" data-act="more">Показать ещё</button>' : ''}`;
};

// ---------- «плюс» внизу ----------
const KINDS = { expense: 'Расход', income: 'Доход', transfer: 'Перевод' };
const PLUS = { subs: { label: 'Подписка', act: 'subscription' }, goals: { label: 'Цель', act: 'goal' } };
/**
 * Что добавляет «плюс» на этом экране: подпись под ним, действие и вид записи. part — открытая вкладка «Плана».
 * В «Плане» он создаёт запись плана, в «Операциях» и на сводках — операцию.
 */
export const plusFor = ({ state, tab, filter = '' }, part) => {
  if (tab === 'reminders') return { label: 'Напоминание', act: 'remind' };
  if (!D.list(state, 'account').length) return { label: 'Счёт', act: 'account' };
  if (tab === 'plan') return PLUS[part] ?? { label: KINDS[part] ?? 'В план', act: 'planned', kind: KINDS[part] ? part : undefined };
  const kind = tab === 'ops' && KINDS[filter] ? filter : undefined;
  return { label: KINDS[kind] ?? 'Операция', act: 'operation', kind };
};
