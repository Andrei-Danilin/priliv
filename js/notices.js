// Уведомления на экранах: что показать, в каком порядке и на какой срок. Без сети.
import * as D from './domain.js';
import { esc, about, day, dayFull, dayLeft, periodName, plural } from './format.js';
import { loudRisks } from './visibility.js';
import { boxHead, rows } from './lists.js';
import { openDocs, staleAccounts } from './reconcile.js';

/** Столько идёт самый долгий перевод с запасом: о нехватке денег предупреждаем за две недели. */
export const MONEY_DAYS = 14;
const SPANS = [['week', 'Неделя'], ['month', 'Месяц'], ['two', '2 месяца']];
const ends = (today) => ({ week: D.addDays(today, 7), month: D.addMonths(today, 1), two: D.addMonths(today, 2) });

/** В какой вкладке «Плана» лежит запись. */
export const partOf = (r) => (D.isSubscription(r) ? 'subs' : r.kind);
export const filingData = ({ law, year, month }) => `data-act="filing" data-id="${esc(law.id)}" data-year="${year}" data-month="${month ?? ''}"`;
/** Денег на счёте хватит, но только вместе с отложенным на цели. */
export const fromReserve = (f, a) => f.accounts[a.id].reserved > 0 && Math.min(...f.accounts[a.id].series) + f.accounts[a.id].reserved >= -0.005;

/** «Банк, Наличные и Кошелёк» */
export const allNames = (accounts) => accounts.map((a) => a.name).join(', ').replace(/, (?=[^,]*$)/, ' и ');
export const topupData = (id, t, currency) => `data-act="topup" data-id="${esc(id)}" data-date="${t.date}" data-amount="${t.amount}" data-cur="${esc(currency)}"`;

// ---------- без даты ----------
const rate = (cur) => ({ key: `rate-${cur}`, calc: true, title: `Нет курса ${esc(cur)}`, text: 'Эти суммы не вошли в итоги. Указать курс', act: 'data-act="settings" data-part="settings:money"' });
/** Операции с будущей датой остались с прошлых версий. */
const ahead = (state, today) => {
  const n = D.aheadTxs(state, today).length;
  return n ? [{ key: 'ahead', title: `${n} ${plural(n, 'операция', 'операции', 'операций')} с будущей датой`, text: 'Будущее теперь живёт в плане. Посмотреть и перенести', act: 'data-act="ahead"' }] : [];
};
/** Мешает уже сейчас: чаще всего суммы на экране из-за этого неверны (calc). */
const broken = ({ state, today }, f) => {
  const out = f.missing.map(rate);
  const lost = D.orphanRules(state, today);
  if (lost.length === 1) out.push({ key: `lost-${lost[0].id}`, calc: true, title: `${esc(lost[0].name)}: счёт удалён`, text: 'Эта сумма не вошла в прогноз. Выбрать другой счёт', act: `data-act="rule" data-id="${esc(lost[0].id)}"` });
  // Удалённый счёт убирает платежи из прогноза, об этом нельзя молчать
  if (lost.length > 1) out.push({ key: `lost-${lost.map((r) => r.id).join('-')}`, calc: true, title: `${lost.length} ${plural(lost.length, 'запись', 'записи', 'записей')} плана без счёта`, text: 'Счёт удалён, эти суммы не вошли в прогноз. Выбрать другой счёт', act: `data-go="plan" data-part="plan:${partOf(lost[0])}"` });
  // Два бюджета на одно и то же остались с прошлых версий или пришли с двух устройств: показываем, а не убираем сами
  for (const { category, groupId, rules: [first, ...rest] } of D.budgetTwins(state, today)) out.push({ key: `twin-${rest[0].id}`, calc: true, title: groupId ? `Несколько лимитов на группу «${esc(D.groupName(state, groupId))}»` : `Несколько бюджетов на категорию «${esc(category)}»`, text: `Траты вычитаются сначала из «${esc(first.name)}», остаток из «${esc(rest[0].name)}». Оставь один: второй удали или закончи`, act: `data-act="rule" data-id="${esc(rest[0].id)}"` });
  out.push(...ahead(state, today));
  const bal = D.balances(state, today);
  for (const a of D.list(state, 'account').filter((x) => isOver(f, x, bal))) {
    const { goal } = D.goals(state, today).find((g) => g.parts.some((p) => p.account.id === a.id));
    out.push({ key: `over-${a.id}`, account: a.id, title: `${esc(a.name)}: отложено больше, чем есть`, text: `На счёте ${about(bal[a.id], a.currency)}, на цели отложено ${about(f.accounts[a.id].reserved, a.currency)}. Поправь цель или пополни счёт`, act: `data-act="goal" data-id="${esc(goal.id)}"` });
  }
  out.push(...loudRisks(state, today).map(({ key, title }) => ({ key, title: esc(title), text: 'Посмотреть риски', act: 'data-act="watch" data-part="watch:risks"' })));
  return out.map((n) => ({ ...n, level: 'warn', urgent: true }));
};
/** Отложено больше, чем лежит на счёте: накопления потрачены или сумма вписана неверно. */
const isOver = (f, a, bal) => f.accounts[a.id].reserved > 0 && bal[a.id] >= 0 && bal[a.id] - f.accounts[a.id].reserved < -0.005;

// ---------- с датой ----------
// В ключе месяц, а не день: у счёта, который уже в минусе, день нехватки сдвигается каждый день, и это не новость
const shortage = (today, n) => { const soon = n.date <= D.addDays(today, MONEY_DAYS); return { ...n, key: `${n.key}-${D.monthOf(n.date)}`, money: true, soon, urgent: soon, level: soon ? 'bad' : 'warn' }; };
/** Каждый счёт в плюсе, а на расходы без счёта денег не хватит. */
const lack = (today, f) => (f.lack ? [shortage(today, { key: 'lack', date: f.lack.date, title: `На расходы без счёта не хватит ${about(f.lack.amount, f.base)}`, text: `Свободные деньги закончатся ${day(f.lack.date)}. Счёт для этих расходов ещё не выбран`, act: 'data-go="plan" data-part="plan:expense"' })] : []);
const short = ({ state, today }, f, over) => [...lack(today, f), ...D.list(state, 'account').filter((a) => !over.has(a.id)).flatMap((a) => {
  const [t] = f.accounts[a.id].topups;
  return t ? [shortage(today, { key: `short-${a.id}`, date: t.date, title: `${esc(a.name)}: не хватит ${about(t.amount, a.currency)}`,
    text: `${fromReserve(f, a) ? `Иначе ${day(t.date)} придётся взять из отложенного на цели.` : `Уйдёт в минус ${day(t.date)}.`} Запланировать перевод`, act: topupData(a.id, t, a.currency) })] : [];
}), ...f.shared.flatMap(({ accounts, to, names, currency, topups: [t] }) => (t ? [shortage(today, { key: `short-${accounts.map((a) => a.id).sort().join('-')}`, date: t.date, title: `${esc(allNames(accounts))}: вместе не хватит ${about(t.amount, currency)}`,
  text: `Деньги закончатся ${day(t.date)}, с этих счетов оплачиваешь: ${esc(names.join(', '))}. Запланировать перевод`, act: topupData(to.id, t, currency) })] : []))];
/** Декларации, налоги и свои напоминания. Расходов плана здесь нет: они уже стоят в «Ближайших 30 днях». */
const terms = ({ state, today }) => {
  const seen = new Set();
  // Повторяющееся напоминание — одна строка, ближайшая: следующая появится после отметки
  return D.deadlines(state, today, D.addMonths(today, 13)).filter((x) => x.kind !== 'rule' && !(x.kind === 'own' && (seen.has(x.key) || !seen.add(x.key)))).map(({ kind, key, name, date, state: st, source }) => {
    const late = st === 'late';
    const own = kind === 'own';
    const when = late ? `Срок был ${dayFull(date)}` : `${source.approx && date > today ? 'Около ' : ''}${dayLeft(date, today)}`;
    const title = own ? esc(name) : `${esc(name)} за ${periodName(source)}: ${kind === 'filing' ? 'подать' : 'заплатить налог'}`;
    return { key: `${kind}-${key}-${date}`, date, late, soon: st !== 'later', urgent: date <= today, level: late ? 'bad' : own && date > today ? 'info' : 'warn', title, text: own ? when : `${when}. ${kind === 'filing' ? 'Отметить подачу' : 'Указать сумму или отметить оплату'}`,
      act: own ? `data-act="remind" data-id="${esc(source.id)}"` : filingData(source), ...(own && { done: `data-act="reminded" data-id="${esc(source.id)}"`, name }) };
  });
};

/** За сколько дней предупреждать, что ключ биржи кончается. */
const KEY_DAYS = 10;
/** Сверка с банком: не закончена или давно не делалась. Дата — день, по который счёт сверен. */
const checks = ({ state, today, bybit }) => {
  const [open, old] = [openDocs(state), staleAccounts(state, today)];
  const left = bybit?.expires ? D.diffDays(today, bybit.expires) : Infinity;
  return [...(left <= KEY_DAYS ? [{ key: `bybit-${bybit.expires}`, date: bybit.expires, title: left < 0 ? 'Ключ Bybit больше не действует' : `Ключ Bybit действует до ${dayFull(bybit.expires)}`, text: 'Создай новый и вставь его', act: 'data-act="statements"' }] : []),
    ...(open.length ? [{ key: `settle-${open[0].id}`, date: open[0].to, title: `Сверка не закончена: ${open.length === 1 ? esc(D.get(state, open[0].accountId).name) : open.length}`, text: 'Записать нужное и закрыть', act: `data-act="statements" ${open.length === 1 ? `data-id="${esc(open[0].id)}"` : ''}` }] : []),
    ...(old.length ? [{ key: `stale-${old.map((x) => x.account.id + x.to).join('-')}`, date: old[0].to, title: `Пора сверить с банком: ${old.length === 1 ? esc(old[0].account.name) : `${old.length} ${plural(old.length, 'счёт', 'счёта', 'счетов')}`}`, text: `Сверено по ${dayFull(old[0].to)}. Загрузить выписки`, act: 'data-act="statements"' }] : [])].map((n) => ({ ...n, level: 'info', soon: true, check: true }));
};

/**
 * Все уведомления: сначала ждущее решения и мешающее расчёту, потом по датам.
 *   { key, title и text — готовый HTML, act — куда ведёт, level: 'bad' | 'warn' | 'info', urgent — срочное,
 *     date — нет у того, что мешает уже сейчас, soon — показывать, даже если до срока больше недели,
 *     money — нехватка денег, check — сверка с банком, calc — из-за этого неверны суммы прогноза и плана, done — кнопка отметки }
 */
export const notices = (app, f = D.forecast(app.state, app.today, app.months)) => {
  const offers = app.offers?.().length;
  const now = broken(app, f);
  const over = new Set(now.map((n) => n.account).filter(Boolean));
  return [...(offers ? [{ key: 'offers', offer: true, level: 'info', title: `Агент предлагает правки: ${offers}`, text: 'Без твоего решения ничего не изменится. Посмотреть', act: 'data-act="offers"' }] : []),
    ...now, ...[...short(app, f, over), ...terms(app), ...checks(app)].sort((a, b) => a.date.localeCompare(b.date))];
};
/** Что видно на выбранный срок. */
export const within = (list, today, span) => list.filter((n) => !n.date || n.soon || n.date <= ends(today)[span]);

// ---------- свёрнутый блок ----------
// Помним срочное, которое владелец видел, когда сворачивал: новое срочное раскрывает блок само. Только на устройстве и только id с датами.
export const seenNow = (list) => ['seen', ...list.filter((n) => n.urgent).map((n) => n.key)].join(' ');
export const isOpen = (list, seen) => { const keys = seen ? seen.split(' ') : []; return !seen || list.some((n) => n.urgent && !keys.includes(n.key)); };

// ---------- вид ----------
const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const ICON = {
  bad: ['Срочно', '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>'],
  warn: ['Внимание', '<path d="M12 4l9 16H3zM12 10v4.5M12 17.3v.01"/>'],
  info: ['К сведению', '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>'],
};
export const tick = (attrs, { name, date }) => `<button class="tick-btn" ${attrs} aria-label="Отметить: ${esc(name)}, ${day(date)}">${svg('<path d="M6 12.5l4 4 8-9"/>')}</button>`;
const face = (n) => `<span class="ico" role="img" aria-label="${ICON[n.level][0]}">${svg(ICON[n.level][1])}</span><span><b>${n.title}</b><small>${n.text}</small></span>`;
const strip = (n) => `<li class="strip ${n.level}"><button class="go" ${n.act}>${face(n)}</button>${n.done ? tick(n.done, n) : ''}</li>`;
/** Пояснения такими же полосами, но без действия: [[заголовок, текст]]. */
export const tips = (list) => `<ul class="strips">${list.map(([title, text]) => `<li class="strip info"><div class="go">${face({ level: 'info', title, text })}</div></li>`).join('')}</ul>`;
const alone = (ns) => (ns.length ? `<ul class="strips alone">${ns.map((n) => strip({ level: 'warn', ...n })).join('')}</ul>` : '');
/** Полосы прямо у списка, к которому относятся: своего блока там нет. */
export const missingNote = (missing) => alone(missing.map(rate));
export const lackNote = (today, f) => alone(lack(today, f));
export const aheadNote = (state, today) => alone(ahead(state, today));

/** Блок для экрана. calc — только то, из-за чего неверны суммы этого экрана. */
export const noticeBlock = (app, f, { calc = false } = {}) => {
  const { today, seen = '', span = 'week' } = app;
  const end = ends(today);
  const every = notices(app, f).filter((n) => !calc || n.calc);
  const all = within(every, today, 'two');
  const later = every.filter((n) => n.money && !all.includes(n)).length;
  if (!all.length && !later) return '';
  const open = isOpen(all, seen);
  const urgent = all.filter((n) => n.urgent).length;
  const next = all.find((n) => n.date >= today);
  const head = boxHead('notices', open, 'Уведомления', [urgent && `срочных ${urgent}`, `всего ${all.length}`, next && `ближайший срок ${day(next.date)}`].filter(Boolean).join(', '), urgent ? `<b class="tally" aria-hidden="true">${urgent}</b>` : '');
  if (!open) return `<section class="box">${head}</section>`;
  const shown = within(all, today, span);
  const rest = all.length - shown.length;
  const groups = [['offer', 'Ждёт решения', (n) => n.offer], ['now', 'Нужно исправить', (n) => !n.offer && !n.date], ['late', 'Просрочено', (n) => n.late], ['check', 'Сверка с банком', (n) => n.check],
    ...SPANS.map(([id], i) => [id, `До ${dayFull(end[id])}`, (n) => n.date && !n.late && !n.check && n.date <= end[id] && !(i && n.date <= end[SPANS[i - 1][0]])]),
    ['far', 'Позже', (n) => !n.check && n.date > end.two]];
  return `<section class="box">${head}
    ${all.some((n) => n.date) ? `<div class="seg" role="group" aria-label="На какой срок">${SPANS.map(([id, name]) => `<button data-act="span" data-k="${id}" aria-pressed="${id === span}">${name}<small>${within(all, today, id).length}</small></button>`).join('')}</div>` : ''}
    ${groups.map(([id, name, fits]) => { const ns = shown.filter(fits); return ns.length ? `<h3>${name}</h3>${rows(`notes-${id}`, ns.map(strip), { cls: 'strips', must: ns.map((n) => n.urgent) })}` : ''; }).join('')}
    ${shown.length ? '' : `<p class="note">До ${dayFull(end[span])} ничего не требуется.</p>`}${rest ? `<p class="note">Дальше ещё ${rest}</p>` : ''}
    ${later ? `<button class="btn ghost" data-go="forecast" data-part="forecast:needs">Позже двух месяцев не хватит денег: ${later}</button>` : ''}</section>`;
};
