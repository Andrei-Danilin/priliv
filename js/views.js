import * as D from './domain.js';
import { webUrl } from './schema.js';
import { esc, money, about, num, fine, round, pct, day, dayHuman, dayYear, spanName, monthName, periodName, plural, inBank, freqText, loadHead, rateLine } from './format.js';
import { riskAlert } from './visibility.js';
import { tabs, rows, fold } from './lists.js';
import { finder, findBar, isFinding } from './filter.js';

const sign = { income: '+', expense: '−', transfer: '' };
const accName = (state, id) => esc(D.get(state, id)?.name ?? 'удалённый счёт');
/** Счёт записи плана. У расхода его может не быть, это не ошибка. */
const payFrom = (state, r) => (D.paidLater(r) ? 'счёт при оплате' : accName(state, r.accountId));
const lackNote = (f) => (f.lack ? `<button class="alert warn" data-go="plan" data-part="plan:expense"><b>На расходы без счёта не хватит ${about(f.lack.amount, f.base)}</b><span>Свободные деньги закончатся ${day(f.lack.date)}. Счёт для этих расходов ещё не выбран.</span></button>` : '');
const missingNote = (missing) => (missing.length ? `<button class="alert warn" data-act="settings" data-part="settings:money"><b>Нет курса ${esc(missing.join(', '))}</b><span>Эти суммы не вошли в итоги. Укажи курс в настройках.</span></button>` : '');
/** В какой вкладке «Плана» лежит запись. */
const partOf = (r) => (D.isSubscription(r) ? 'subs' : r.kind);
/** Удалённый счёт убирает платежи из прогноза, об этом нельзя молчать. */
const orphanNote = (state, today) => {
  const rs = D.orphanRules(state, today);
  if (!rs.length) return '';
  if (rs.length === 1) return `<button class="alert warn" data-act="rule" data-id="${rs[0].id}"><b>${esc(rs[0].name)}: счёт удалён</b><span>Эта сумма не вошла в прогноз. Выбери другой счёт.</span></button>`;
  return `<button class="alert warn" data-go="plan" data-part="plan:${partOf(rs[0])}"><b>${rs.length} ${plural(rs.length, 'запись', 'записи', 'записей')} плана без счёта</b><span>Счёт удалён, эти суммы не вошли в прогноз. Открой план и выбери другой счёт.</span></button>`;
};

/** Операции с будущей датой остались с прошлых версий. */
const aheadNote = (state, today) => {
  const n = D.aheadTxs(state, today).length;
  return n ? `<button class="alert warn" data-act="ahead"><b>${n} ${plural(n, 'операция', 'операции', 'операций')} с будущей датой</b><span>Будущее теперь живёт в плане. Посмотреть и перенести</span></button>` : '';
};

/** Два бюджета на одну категорию остались с прошлых версий: показываем, а не убираем сами. */
const twinNote = (state, today) => D.budgetTwins(state, today).map(({ category, rules: [first, ...rest] }) => `<button class="alert warn" data-act="rule" data-id="${esc(rest[0].id)}"><b>Несколько бюджетов на категорию «${esc(category)}»</b><span>Траты вычитаются сначала из «${esc(first.name)}», остаток из «${esc(rest[0].name)}». Оставь один: второй удали или закончи.</span></button>`).join('');

export const empty = (title, text, btn = '') => `<div class="empty"><p><b>${title}</b></p><p>${text}</p>${btn}</div>`;

const ACCESS = { limited: '<em class="soft">доступ ограничен</em>', blocked: '<em>заблокирован</em>' };

const nothing = `<section>${empty('Ничего не нашлось', 'Измени или сбрось фильтр.')}</section>`;

// ---------- группировка ----------
/** Один переключатель на всех списках с датами. first — как список выглядит без группировки. */
const byBar = (by, first) => `<div class="seg by" role="group" aria-label="Группировка">${[['', first], ['week', 'По неделям'], ['month', 'По месяцам']].map(([k, t]) => `<button data-act="by" data-k="${k}" aria-pressed="${k === by}">${t}</button>`).join('')}</div>`;
/**
 * Сумма показанных записей: одна строка над каждым списком, с фильтром и без него. В неё входит и то, что под «Показать ещё».
 * entries — [{ kind, amount, currency, approx }], notes — оговорки о том, что именно сложено.
 */
const sumLine = (state, entries, { label = 'Сумма', notes = [] } = {}) => {
  const t = D.totals(state, entries);
  if (!t.n) return '';
  const show = (v) => (t.exact ? money : about)(v, t.currency);
  const rough = (kind) => (entries.some((e) => e.kind === kind && e.approx) ? '≈ ' : '');
  const parts = [t.expense && `<span>${rough('expense')}−${show(t.expense)}</span>`, t.income && `<span class="income">+${show(t.income)}</span>`, t.transfer && `<span>${t.expense || t.income ? 'переводы ' : ''}${rough('transfer')}${show(t.transfer)}</span>`].filter(Boolean);
  const hints = [!t.exact && t.currency && parts.length && 'по сегодняшнему курсу', ...notes, t.missing.length && `без ${esc(t.missing.join(', '))}: нет курса`, t.lost && `без суммы на удалённом счёте: ${t.lost}`].filter(Boolean);
  return `<p class="sum"><span>${label}: ${t.n} ${plural(t.n, 'запись', 'записи', 'записей')}${hints.length ? `<small>${hints.join(', ')}</small>` : ''}</span><b>${parts.join('') || '—'}</b></p>`;
};
/** Сумма записей плана: каждая один раз, как в списке, даже если она повторяется. */
const rulesSum = (state, today, rs, active) => sumLine(state, rs.map((r) => ({ kind: r.kind, amount: D.amountAt(r, today), currency: r.currency, approx: D.isApprox(r) })),
  { notes: [rs.some((r) => r.freq !== 'once') && 'повторы по одному разу', rs.some((r) => !active(r)) && 'вместе с закончившимися и на паузе'] });
/** Сумма группы или периода: доход и расход своими строками, а когда их нет — переводы. */
const flow = (t, cur, approx) => (t.income || t.expense ? [t.income && `<span class="income">+${about(t.income, cur)}</span>`, t.expense && `<span>${approx ? '≈ ' : ''}−${about(t.expense, cur)}</span>`].filter(Boolean).join('<br>') : t.transfer ? about(t.transfer, cur) : '');
/**
 * Записи по группам: вся иерархия раскрыта сразу, заголовки групп неброские, а внимание — на самих записях.
 * entries — [{ item, html — готовая строка, must }], sum(entries) — сумма в заголовке, more(группа) — строка после её записей.
 * Возвращает [{ html, must }] для rows(): сначала группы, потом записи без группы.
 */
const tree = (state, key, entries, { sum, more, empty: bare }) => {
  const { groups, loose } = D.groupTree(state, entries, { empty: bare, item: (e) => e.item });
  const box = ({ group: g, parts, inner = [] }) => {
    const all = [...parts, ...inner.flatMap((x) => x.parts)];
    const kids = [...inner.map(box), ...parts, ...(more ? [{ html: more(g), must: true }] : [])];
    const wait = all.filter((e) => e.must).length;
    return { must: wait > 0, html: `<li>${fold(`${key}-${g.id}`, `<span class="main">${esc(g.name)}<small>${all.length ? `${all.length} ${plural(all.length, 'запись', 'записи', 'записей')}${wait ? `, не отмечено или без счёта: ${wait}` : ''}` : 'пока пусто'}</small></span><span class="amt">${sum(all)}</span>`,
      rows(`${key}-${g.id}`, kids.map((x) => x.html), { cls: 'rows inner', must: kids.map((x) => x.must) }), true, 'tree')}</li>` };
  };
  return [...groups.map(box), ...loose];
};
/** Список по неделям или месяцам с суммами. entries — записи для D.periods(), у каждой html — готовая строка `<li>`, must — её нельзя сворачивать. С полем item внутри периода видны группы. */
const byPeriod = (key, { state, today, by }, entries) => {
  const { base, missing, groups } = D.periods(state, entries, by);
  const rough = (es) => es.some((e) => e.approx);
  const sum = (es) => { const t = D.totals(state, es); return flow(t, t.currency, rough(es)); };
  const list = (g) => (g.list[0].item ? tree(state, `${key}-${by}-${g.key}`, g.list, { sum }) : g.list);
  const lines = (id, xs) => rows(id, xs.map((x) => x.html), { cls: 'rows inner', must: xs.map((x) => x.must) });
  const now = by === 'week' ? D.weekOf(today) : `${D.monthOf(today)}-01`;
  return `${missingNote(missing)}${rows(`${key}-${by}`, groups.map((g, i) => `<li>${fold(`${key}-${by}-${g.key}`, `<span class="main">${spanName(by, g.key, today)}<small>${g.key === now ? `${by === 'week' ? 'эта неделя' : 'этот месяц'}, ` : ''}${g.list.length} ${plural(g.list.length, 'запись', 'записи', 'записей')}</small></span><span class="amt">${flow(g, base, rough(g.list))}</span>`,
    lines(`${key}-${by}-${g.key}`, list(g)), i === 0)}</li>`))}`;
};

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
  return sumLine(state, gs.map((g) => ({ kind: 'transfer', amount: g.saved, currency: g.goal.currency })), { label: 'Отложено', notes: [missing.length && `итог неполный, нет курса ${esc(missing.join(', '))}`] });
};

// ---------- Обзор ----------
/** Денег на счёте хватит, но только вместе с отложенным на цели. */
const fromReserve = (f, a) => f.accounts[a.id].reserved > 0 && Math.min(...f.accounts[a.id].series) + f.accounts[a.id].reserved >= -0.005;
/** Отложено больше, чем лежит на счёте: накопления потрачены или сумма вписана неверно. */
const isOver = (f, a, bal) => f.accounts[a.id].reserved > 0 && bal[a.id] >= 0 && bal[a.id] - f.accounts[a.id].reserved < -0.005;
const overAlerts = (state, f, bal, today) => D.list(state, 'account').filter((a) => isOver(f, a, bal)).map((a) => {
  const { goal } = D.goals(state, today).find((g) => g.parts.some((p) => p.account.id === a.id));
  return `<button class="alert warn" data-act="goal" data-id="${esc(goal.id)}"><b>${esc(a.name)}: отложено больше, чем есть</b><span>На счёте ${about(bal[a.id], a.currency)}, на цели отложено ${about(f.accounts[a.id].reserved, a.currency)}. Поправь цель или пополни счёт.</span></button>`;
}).join('');
const topupAlerts = (state, f, bal, soon) => D.list(state, 'account').filter((a) => !isOver(f, a, bal)).flatMap((a) => {
  const [t] = f.accounts[a.id].topups;
  return t ? [{ a, t }] : [];
}).sort((x, y) => (x.t.date < y.t.date ? -1 : 1)).map(({ a, t }) => `
  <button class="alert ${t.date <= soon ? 'bad' : 'warn'}" data-act="topup" data-id="${esc(a.id)}" data-date="${t.date}" data-amount="${t.amount}">
    <b>${esc(a.name)}: не хватит ${about(t.amount, a.currency)}</b>
    <span>${fromReserve(f, a) ? `Иначе ${day(t.date)} придётся взять из отложенного на цели.` : `Уйдёт в минус ${day(t.date)}.`} Запланировать перевод</span>
  </button>`).join('');

const cashNote = (service, name) => (service?.kind === 'cash' && !/^наличные/i.test(name) ? '<small>наличные</small>' : '');
/** Главное число — деньги без отложенного, весь остаток — строкой ниже. */
const accountRow = (a, bal, kept, name, note = '') => `<button class="row" data-act="account" data-id="${esc(a.id)}"><span class="main">${esc(name)}${note}${a.locked ? '<small>трудно вывести</small>' : ''}${ACCESS[a.access] ?? ''}${kept[a.id] ? `<small>всего ${num(bal[a.id])}, отложено ${num(kept[a.id])}</small>` : ''}</span><span class="amt ${bal[a.id] - (kept[a.id] ?? 0) < 0 ? 'neg' : ''}">${money(bal[a.id] - (kept[a.id] ?? 0), a.currency)}</span></button>`;
/** Банк с несколькими валютами — одна группа с общей суммой, остальные счета — строками. */
const accountRows = (state, { service, accounts }, bal, kept, base) => {
  if (accounts.length < 2) return accounts.map((a) => `<li>${accountRow(a, bal, kept, a.name, cashNote(service, a.name))}</li>`).join('');
  const rates = D.ratesOf(state);
  const sums = accounts.map((a) => D.convert(bal[a.id] - (kept[a.id] ?? 0), a.currency, base, rates));
  const total = sums.includes(null) ? '<small>нет курса</small>' : about(sums.reduce((x, y) => x + y, 0), base);
  return `<li class="bank"><button class="row" data-act="bank" data-id="${esc(service.id)}"><span class="main">${esc(service.name)}${cashNote(service, service.name)}</span><span class="amt">${total}</span></button>${accounts.map((a) => accountRow(a, bal, kept, inBank(service, a))).join('')}</li>`;
};
const offersNote = (list) => (list.length ? `<button class="alert warn" data-act="offers"><b>Агент предлагает правки: ${list.length}</b><span>Без твоего решения ничего не изменится. Посмотреть</span></button>` : '');
/** Срочные сроки, кроме расходов плана: те уже есть в «Ближайших 30 днях». Больше трёх не показываем, остальные — в «Напоминаниях». */
const ALERTS = 3;
const dueAlerts = (state, today) => {
  const items = D.urgent(D.reminders(state, today)).filter((x) => x.kind !== 'rule');
  const alert = ({ kind, name, date, state: st, source }) => {
    const late = st === 'late' ? 'Срок прошёл. ' : '';
    const [act, title, todo] = {
      filing: () => [lawData(source), `${esc(name)} за ${periodName(source)}: подать до ${day(date)}`, 'Отметить подачу'],
      tax: () => [lawData(source), `${esc(name)} за ${periodName(source)}: налог до ${day(date)}`, 'Указать сумму или отметить оплату'],
      own: () => [`data-act="remind" data-id="${esc(source.id)}"`, `${esc(name)}: ${source.approx ? 'около ' : ''}${day(date)}`, 'Отметить или изменить'],
    }[kind]();
    return `<button class="alert ${late ? 'bad' : 'warn'}" ${act}><b>${title}</b><span>${late}${todo}</span></button>`;
  };
  const rest = items.length - ALERTS;
  return items.slice(0, ALERTS).map(alert).join('') + (rest > 0 ? `<button class="btn ghost" data-go="reminders">Ещё ${rest} ${plural(rest, 'напоминание', 'напоминания', 'напоминаний')}</button>` : '');
};

export const home = ({ state, today, months, offers, ai }) => {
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
    ${offersNote(offers())}${aheadNote(state, today)}${missingNote(f.missing)}${orphanNote(state, today)}${twinNote(state, today)}${overAlerts(state, f, bal, today)}${topupAlerts(state, f, bal, D.addDays(today, 31))}${lackNote(f)}${dueAlerts(state, today)}${riskAlert(state, today)}
    <section>
      <h2>Ближайшие 30 дней</h2>
      ${next.length ? rows('next', next.map((p) => row(state, p, today)), { must: next.map((p) => p.late) }) : empty('Ничего не ожидается', 'Добавь в план зарплату, аренду и другие регулярные суммы.', '<button class="btn ghost" data-go="plan">Открыть план</button>')}
    </section>
    ${goals ? `<section><h2>Цели</h2>${goals}</section>` : ''}
    <section>
      <h2>Счета</h2>
      ${rows('accounts', D.accountGroups(state).map((g) => accountRows(state, g, bal, kept, f.base)))}
      <button class="btn ghost" data-act="account">Добавить счёт</button>
      <button class="btn ghost" data-act="watch">Обмен данными и риски</button>
    </section>`;
};

const tick = (attrs, { name, date }) => `<button class="tick-btn" ${attrs} aria-label="Отметить: ${esc(name)}, ${day(date)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4 8-9"/></svg></button>`;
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
      <span class="meta"><small>${r.groupId && D.get(state, r.groupId) ? `${esc(D.groupName(state, r.groupId))}, ` : ''}${where}${p.spent ? `, потрачено ${num(p.spent)} ${esc(r.currency)}` : ''}</small>${when}</span></button>
    ${tick(`data-act="confirm" data-id="${esc(r.id)}" data-date="${p.date}"`, { name: r.name, date: p.date })}</li>`;
};

// ---------- Прогноз ----------
export const forecastView = ({ state, today, months, focus }) => {
  const accounts = D.list(state, 'account');
  if (!accounts.length || !D.list(state, 'rule').length) return `<h1 class="title">Прогноз</h1>${empty('Пока не из чего считать', 'Нужен хотя бы один счёт и доходы или расходы в плане.', `<button class="btn" data-go="${accounts.length ? 'plan' : 'home'}">${accounts.length ? 'Открыть план' : 'Добавить счета'}</button>`)}`;
  const f = D.forecast(state, today, months);
  const net = f.total.at(-1) - f.startTotal;
  const rough = f.months.reduce((s, m) => s + m.approx, 0);
  const acc = D.get(state, focus);
  const needs = accounts.flatMap((a) => f.accounts[a.id].topups.map((t) => ({ a, t }))).sort((x, y) => (x.t.date < y.t.date ? -1 : 1));
  return `
    <h1 class="title">Прогноз</h1>
    <div class="seg" role="group" aria-label="Срок прогноза, месяцев">${[2, 3, 4, 5, 6].map((n) => `<button data-act="months" data-n="${n}" aria-pressed="${n === months}">${n} мес</button>`).join('')}</div>
    ${missingNote(f.missing)}${orphanNote(state, today)}${twinNote(state, today)}${lackNote(f)}
    <p class="lead">Через ${months} ${plural(months, 'месяц', 'месяца', 'месяцев')} будет ${about(f.total.at(-1), f.base)}, это на ${about(Math.abs(net), f.base)} ${net < 0 ? 'меньше' : 'больше'}, чем сейчас.${f.reserved ? ` Отложенное на цели, ${about(f.reserved, f.base)}, сюда не входит.` : ''}</p>
    ${rough > 0.5 ? `<p class="note">В расходах есть примерные траты: ≈ ${about(rough, f.base)}.</p>` : ''}
    <div class="chips scroll" role="group" aria-label="Что показать на графике"><button data-act="focus" data-id="" aria-pressed="${!acc}">Все счета</button>${D.accountGroups(state).flatMap((g) => g.accounts).map((a) => `<button data-act="focus" data-id="${esc(a.id)}" aria-pressed="${acc?.id === a.id}">${esc(a.name)}</button>`).join('')}</div>
    <div id="chart" class="chart"></div>
    ${tabs('forecast', 'Подробности прогноза', [{ id: 'needs', name: 'Завести на счета', body: `<section>
      ${needs.length ? rows('needs', needs.map(({ a, t }) => `<li><button class="row" data-act="topup" data-id="${esc(a.id)}" data-date="${t.date}" data-amount="${t.amount}"><time>${day(t.date)}</time><span class="main">${esc(a.name)}<small>${fromReserve(f, a) ? 'иначе придётся взять из отложенного' : 'иначе уйдёт в минус'}</small></span><span class="amt">${about(t.amount, a.currency)}</span></button></li>`)) : `<p class="note">${f.reserved ? 'На всех счетах хватает и без отложенного на цели.' : 'Ни один счёт не уходит в минус.'}</p>`}
      ${f.unassigned.length ? `<h3>Счёт выберешь при оплате</h3><p class="note">Приготовь эти суммы к указанному дню, на любом счёте или наличными.</p>${rows('unassigned', f.unassigned.map((u) => `<li class="row static"><time>${day(u.date)}</time><span class="main">${esc(u.names.join(', '))}<small>${monthName(D.monthOf(u.date))}</small></span><span class="amt">${u.approx ? '≈ ' : ''}${about(u.amount, u.currency)}</span></li>`))}` : ''}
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
const subsGroup = (state, today, orphans, fits, none) => {
  const subs = D.subscriptions(state, today).filter((s) => fits(s.rule));
  const { month, base, missing } = D.monthlyTotal(state, subs.filter((s) => s.next).map((s) => s.rule), today);
  return { n: subs.length, body: `<section id="subs">
    ${subs.some((s) => s.next) ? `<p class="note">В среднем ${about(month, base)} в месяц, ${about(month * 12, base)} в год.${missing.length ? ` Без ${esc(missing.join(', '))}: нет курса.` : ''}</p>` : ''}
    ${rulesSum(state, today, subs.map((s) => s.rule), (r) => subs.some((s) => s.rule === r && s.next))}
    ${subs.length ? rows('plan-subs', subs.map(({ rule: r, next }) => `<li class="linked"><button class="row ${next ? '' : 'off'}" data-act="rule" data-id="${esc(r.id)}"><span class="main">${esc(r.name)}<small>${freqText(r)}, ${payFrom(state, r)}${r.paused ? ', на паузе' : next ? '' : ', закончилась'}</small>${next ? `<small>${next < today ? 'списание' : 'спишется'} ${next.slice(0, 4) === today.slice(0, 4) ? day(next) : dayYear(next)}</small>` : ''}${next && next < today ? '<em>не отмечено</em>' : ''}${orphans.has(r.id) ? '<em>не в прогнозе, выбери счёт</em>' : ''}${r.note ? `<small>${esc(r.note)}</small>` : ''}</span><span class="amt expense">${sign.expense}${money(D.amountAt(r, today), r.currency)}</span></button>${siteLink(r)}</li>`), { must: subs.map((s) => orphans.has(s.rule.id) || (s.next && s.next < today)) }) : `<p class="note">${none || 'Музыка, облако, связь: сумма, период, счёт и адрес сервиса.'}</p>`}
    <button class="btn ghost" data-act="subscription">Добавить подписку</button></section>` };
};
/** План по датам: ещё не отмеченные события прогноза, поэтому суммы по месяцам те же, что в «Прогнозе». */
const planDates = (app, fits, none) => {
  const { state, today, months = 6, by } = app;
  const all = D.planEvents(state, today, months, by).map((e) => ({ ...e, item: D.get(state, e.ruleId ?? e.txId) })).filter((e) => fits(e.item, e.amount)).map((e) => ({ ...e, must: e.late,
    html: `<li><button class="row" data-act="${e.item.type}" data-id="${esc(e.item.id)}"><time>${day(e.spread ? e.from : e.date)}</time><span class="main">${esc(e.item.type === 'rule' ? e.item.name : e.name)}${e.spread ? `<small>понемногу до ${day(e.date)}</small>` : ''}${e.late ? '<em>не отмечено</em>' : ''}</span><span class="amt ${e.kind}">${e.approx ? '≈ ' : sign[e.kind]}${about(e.amount, e.currency)}</span></button></li>` }));
  const part = (id, name) => { const xs = all.filter((e) => !id || e.kind === id); return { id: id || 'all', name, body: xs.length ? sumLine(state, xs) + byPeriod(`plan${id}`, app, xs) : `<p class="note">${none || 'Ближайших событий нет.'}</p>` }; };
  return `${tabs('plan-dates', 'Что показать', [part('', 'Все'), part('expense', 'Расходы'), part('income', 'Доходы'), part('transfer', 'Переводы')])}
    <p class="note">Здесь то, что ещё не отмечено, на срок прогноза: ${months} ${plural(months, 'месяц', 'месяца', 'месяцев')}. Просроченное стоит сегодняшним днём, доход — самой поздней датой. Переводы в суммы доходов и расходов не входят.</p>`;
};
export const plan = (app) => {
  const { state, today, find, by = '' } = app;
  const rules = D.list(state, 'rule');
  const orphans = new Set(D.orphanRules(state, today).map((r) => r.id));
  const due = D.pending(state, today, D.addMonths(today, 12));
  const next = Object.fromEntries(due.map((p) => [p.rule.id, p.date]).reverse()); // ближайшая неотмеченная дата
  const live = D.activeRules(state, today, due);
  const active = (r) => live.has(r.id);
  const of = D.grouper(state);
  const when = (r) => next[r.id] ?? '9';
  const total = (kind) => D.monthlyTotal(state, rules.filter((r) => r.kind === kind && active(r)), today);
  const partly = Object.fromEntries(due.filter((p) => p.spent).map((p) => [p.rule.id, p]));
  const fits = finder(state, find, today);
  const goals = D.list(state, 'goal');
  const found = [...rules, ...goals].filter((x) => fits(x)).length;
  const none = isFinding(find) && (found ? 'Здесь ничего не нашлось, посмотри другие вкладки.' : 'Ничего не нашлось. Измени или сбрось фильтр.');
  const line = (kind) => (r) => {
    const b = r.freq === 'budget' && active(r) ? D.budgetMonth(state, r, D.monthOf(today), today) : null;
    const link = siteLink(r);
    const rough = D.isApprox(r);
    return `<li${link ? ' class="linked"' : ''}><button class="row ${active(r) ? '' : 'off'}" data-act="rule" data-id="${esc(r.id)}"><span class="main">${esc(r.name)}<small>${freqText(r)}, ${kind === 'transfer' ? `${accName(state, r.accountId)} → ${accName(state, r.toAccountId)}` : payFrom(state, r)}${r.paused ? ', на паузе' : ''}</small>${orphans.has(r.id) ? '<em>не в прогнозе, выбери счёт</em>' : ''}${b ? `<small>потрачено ${num(b.spent)} из ${num(b.planned)} ${esc(r.currency)}</small><progress max="${b.planned}" value="${Math.min(b.spent, b.planned)}" class="${b.spent > b.planned ? 'over' : ''}">${pct(b.spent / b.planned * 100)}</progress>` : ''}${partly[r.id] ? `<small>потрачено ${num(partly[r.id].spent)} ${esc(r.currency)}, осталось ≈ ${num(partly[r.id].amount)}</small>` : ''}${rough && r.note ? `<small>${esc(r.note)}</small>` : ''}</span><span class="amt ${kind}">${rough ? '≈ ' : sign[kind]}${money(D.amountAt(r, today), r.currency)}</span></button>${link}</li>`;
  };
  const must = (r) => orphans.has(r.id) || next[r.id] < today;
  /** Записи вкладки: сначала группы, потом остальное. Пустую группу показываем в расходах, иначе её было бы не найти. */
  const planItems = (kind, rs) => tree(state, `group-${kind}`, rs.map((r) => ({ item: r, html: line(kind)(r), must: must(r) })), {
    empty: kind === 'expense' && !isFinding(find), sum: (es) => loadHead(D.groupLoad(state, es.map((e) => e.item).filter(active), today), kind),
    more: (g) => `<li><button class="row" data-act="group" data-id="${esc(g.id)}" aria-label="Состав и итоги: ${esc(g.name)}"><span class="main link">Состав и итоги</span></button></li>`,
  });
  // Примерные траты стоят среди обычных расходов, их отличает знак ≈
  const group = (kind, hint) => {
    const rs = rules.filter((r) => r.kind === kind && (!D.isSubscription(r) || of(r)) && fits(r)).sort((a, b) => active(b) - active(a) || when(a).localeCompare(when(b)) || a.name.localeCompare(b.name));
    const items = planItems(kind, rs);
    return { n: rs.length, body: `<section>
      ${rulesSum(state, today, rs, active)}${items.length ? rows(`plan-${kind}`, items.map((x) => x.html), { must: items.map((x) => x.must) }) : `<p class="note">${none || hint}</p>`}
      <button class="btn ghost" data-act="rule" data-kind="${kind}">Добавить ${{ income: 'доход', expense: 'расход', transfer: 'перевод' }[kind]}</button>${kind === 'transfer' ? '' : `<button class="btn ghost" data-act="group" data-kind="${kind}">Добавить составной ${kind === 'income' ? 'доход' : 'расход'}</button>`}${kind === 'expense' ? '<button class="btn ghost" data-act="approx">Добавить примерную трату</button>' : ''}</section>` };
  };
  if (!D.list(state, 'account').length) return `<h1 class="title">План</h1>${empty('Сначала нужны счета', 'Доходы и расходы привязаны к счёту, на который они приходят.', '<button class="btn" data-act="account">Добавить счёт</button>')}`;
  // Запись с удалённым счётом не должна прятаться за соседней вкладкой
  const lost = (id) => rules.filter((r) => orphans.has(r.id) && partOf(r) === id).length;
  const part = (id, name, x) => ({ id, name, ...x, alert: lost(id) ? `без счёта: ${lost(id)}` : '' });
  const { month: i, base, missing: noRate } = total('income'); const { month: e, missing: noRate2 } = total('expense');
  return `<h1 class="title">План</h1>
    ${twinNote(state, today)}
    <p class="lead">В среднем за месяц приходит ${about(i, base)}, уходит ${about(e, base)}. ${i >= e ? 'Остаётся' : 'Не хватает'} ${about(Math.abs(i - e), base)}.</p>
    ${missingNote([...new Set([...noRate, ...noRate2])])}
    ${by ? orphanNote(state, today) : ''}
    ${findBar(app, rules.length + goals.length, found)}${byBar(by, 'Записи')}
    ${by ? planDates(app, fits, none) : tabs('plan', 'Раздел плана', [
    part('income', 'Доходы', group('income', 'Зарплаты, контракты, проценты: всё, что приходит на счета.')),
    part('expense', 'Расходы', group('expense', 'Аренда, школа, кружки, еда. Подарки или отпуск добавь примерной тратой: точной суммы ещё нет, но в прогнозе она будет.')),
    part('subs', 'Подписки', subsGroup(state, today, orphans, fits, none)),
    part('goals', 'Цели', { n: goals.filter((g) => fits(g)).length, body: `<section id="goals">
      ${goalsSum(state, today, fits)}${goalRows(state, today, fits) || `<p class="note">${none || 'Накопления, например на первый взнос. Отложенное лежит на твоих счетах, но в общую сумму и «доступно» не входит.'}</p>`}
      <button class="btn ghost" data-act="goal">Добавить цель</button></section>` }),
    part('transfer', 'Переводы', group('transfer', 'Регулярные переводы между своими счетами, чтобы прогноз по каждому счёту был точным.')),
  ])}`;
};

// ---------- Напоминания ----------
const DUE_FILTER = { rule: ['rule'], law: ['filing', 'tax'], own: ['own'] };
const lawData = ({ law, year, month }) => `data-act="filing" data-id="${esc(law.id)}" data-year="${year}" data-month="${month ?? ''}"`;
const dueRow = (state, x, today) => {
  if (x.kind === 'rule') return row(state, x.source, today);
  const r = x.source;
  const own = x.kind === 'own';
  const about = own ? [r.approx && 'дата примерная', r.freq === 'once' ? '' : freqText(r), r.note].filter(Boolean).join(', ') : `${x.kind === 'filing' ? 'подать' : 'налог'} за ${periodName(r)}${x.kind !== 'tax' ? '' : r.tax.state === 'paused' ? ', платёж на паузе' : ', сумма не указана'}`;
  const far = x.date > D.addMonths(today, 11) ? `<small>${x.date.slice(0, 4)}</small>` : '';
  return `<li class="due"><button class="row" ${own ? `data-act="remind" data-id="${esc(r.id)}"` : lawData(r)}>
      <time datetime="${x.date}">${day(x.date)}${far}</time><span class="main">${esc(x.name)}</span>
      <span class="meta">${about ? `<small>${esc(about)}</small>` : ''}${x.state === 'late' ? '<em>срок прошёл</em>' : ''}</span></button>
    ${own ? tick(`data-act="reminded" data-id="${esc(r.id)}"`, x) : ''}</li>`;
};
export const remindersView = (app) => {
  const { state, today, dueFilter = '', find, by = '', months = 6 } = app;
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
    ${by && ahead.length ? `<section>${byPeriod('due', app, ahead.map((x) => ({ ...entry(x), html: dueRow(state, x, today) })))}</section>` : ''}
    ${by ? '' : part(`Ближайшие ${D.NEAR_DAYS} дней`, all.filter((x) => x.date >= today && x.date <= near))}
    ${by ? '' : part('Дальше', all.filter((x) => x.date > near))}
    ${all.length ? '' : isFinding(find) ? nothing : `<section>${empty('Сроков нет', 'Расходы из плана и декларации появятся здесь сами. Всё остальное, например продлить документ, добавь отдельно.')}</section>`}
    ${done.length ? `<details class="more"><summary>Сделано: ${done.length}</summary>${rows('done', done.map((r) => `<li><button class="row off" data-act="remind" data-id="${esc(r.id)}"><time>${day(r.start)}</time><span class="main">${esc(r.name)}</span></button></li>`))}</details>` : ''}
    <section><button class="btn" data-act="remind">Добавить напоминание</button>
      <button class="btn ghost" data-act="laws">Декларации и их сроки</button>
      <button class="btn ghost" data-act="calendar">Сроки в календарь телефона</button></section>`;
};

// ---------- Операции ----------
/** Строка операции. dated — дата в самой строке: в группе по неделям или месяцам дней несколько. */
const opRow = (state, t, rates, dated, of) => {
  const a = D.get(state, t.accountId); const b = D.get(state, t.toAccountId);
  const title = t.kind === 'transfer' ? `${accName(state, t.accountId)} → ${accName(state, t.toAccountId)}` : esc(D.itemName(t));
  const deal = t.kind === 'transfer' && D.dealRate(t.amount, a?.currency, t.toAmount, b?.currency, rates);
  const sub = t.kind === 'transfer' ? [t.route, deal && `курс ${rateLine(deal)}`, t.loss != null ? `потери ${pct(t.loss)}` : '', t.fee ? `комиссия ${fine(t.fee)} ${t.feeCurrency ?? a?.currency ?? ''}` : '', t.note].filter(Boolean).map(esc).join(', ') : `${of(t) && !dated ? `${esc(D.groupName(state, of(t)))}, ` : ''}${t.note && t.category ? `${esc(t.category)}, ` : ''}${accName(state, t.accountId)}${D.exchangeOf(state, t) ? ', через обмен' : ''}`;
  return `<li><button class="row" data-act="tx" data-id="${esc(t.id)}">${dated ? `<time>${day(t.date)}</time>` : ''}<span class="main">${title}<small>${sub}</small>${t.adjust ? `<em class="warn">${D.itemName(t) === D.ADJUST ? 'без подробностей' : 'выравнивание'}</em>` : ''}</span><span class="amt ${t.kind}">${sign[t.kind]}${money(t.amount, a?.currency ?? '')}${t.kind === 'transfer' ? `<small>${money(t.toAmount, b?.currency ?? '')}</small>` : ''}</span></button></li>`;
};
/** Сколько операций видно сразу. Лента по дням на вкладки не делится. */
export const OPS = 15;
const adjustNote = (state, today) => {
  const sums = D.adjusted(state, D.monthOf(today)).flatMap((x) => [x.spent && `−${money(x.spent, x.currency)}`, x.got && `+${money(x.got, x.currency)}`]).filter(Boolean);
  return `<p class="note">${sums.length ? `В этом месяце без записи прошло: ${sums.join(', ')}. ` : ''}Вспомнил, что это было? Нажми на строку и впиши категорию или заметку.</p>`;
};
export const operations = (app) => {
  const { state, today, filter = '', limit = OPS, find, by = '' } = app;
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
  const groups = by ? [] : Object.entries(all.slice(0, limit).reduce((g, t) => { (g[t.date] ??= []).push(t); return g; }, {}));
  return `<h1 class="title">Операции</h1>${seg}${findBar(app, kinds.length, all.length)}${byBar(by, 'По дням')}${aheadNote(state, today)}
    ${stats.length ? `<section><h2>Потери по маршрутам</h2>${rows('routes', stats.map((s) => `<li class="row static"><span class="main">${esc(s.route)}<small>${s.from} → ${s.to}, ${s.n} ${plural(s.n, 'перевод', 'перевода', 'переводов')}</small></span><span class="amt num">${pct(s.avg)}</span></li>`))}</section>` : ''}
    ${filter === 'transfer' && D.list(state, 'account').length > 1 ? '<button class="btn ghost" data-act="compare">Сравнить способы перевода</button>' : ''}
    ${filter === 'income' ? '<button class="btn ghost" data-act="incomes">Доходы и декларации</button>' : ''}
    ${filter === 'adjust' ? adjustNote(state, today) : ''}
    ${sumLine(state, entries)}
    ${groups.map(([d, ts]) => `<section class="day"><h2>${dayHuman(d)}${d > today ? ', запланировано' : ''}</h2><ul class="rows">${ts.map(line).join('')}</ul></section>`).join('') || (by && all.length ? `<section>${byPeriod('ops', app, entries.map((e) => ({ ...e, item: e.t, html: line(e.t) })))}<p class="note">Суммы пересчитаны по сегодняшнему курсу. Переводы между своими счетами в них не входят.</p></section>` : '') || (isFinding(find) ? nothing : '') || (filter === 'adjust' ? empty('Выравниваний нет', 'Они появляются, когда ты правишь остаток счёта.') : empty('Операций пока нет', 'Нажми «плюс» внизу, чтобы записать расход, доход или перевод.'))}
    ${!by && all.length > limit ? '<button class="btn ghost" data-act="more">Показать ещё</button>' : ''}`;
};
