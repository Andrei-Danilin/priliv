// Сверка счёта с выпиской: остаток в банке и у меня, черновики, закрытие периода.
import * as D from './domain.js';
import { absorb, before, byCategory, closeDoc, draftOf, dropDoc, feedTotal, isClear, isFresh, lastClosed, openDocs, pairOf, putSwaps, reconcile, restOf, swapOf, transferOf } from './reconcile.js';
import { esc, day, dayYear, money, plural } from './format.js';
import { sheet, over, uid } from './sheet.js';
import { tabs, rows } from './lists.js';
import { tick } from './notices.js';
import { SWAP } from './bybit.js';
import { bybitAccounts, bybitBlock, bybitForm, coinsForm, loadBybit } from './exchange.js';

const signed = (v, cur) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${money(Math.abs(v), cur)}`;
const fact = (name, value, small = '') => `<div><dt>${name}${small ? `<small>${small}</small>` : ''}</dt><dd>${value}</dd></div>`;
const facts = (list) => `<div class="box pad"><dl class="facts">${list.join('')}</dl></div>`;
const count = (n) => `${n} ${plural(n, 'строка', 'строки', 'строк')}`;
const nothing = (text) => `<p class="note">${text}</p>`;
const name = (r) => esc(r.text || (r.amount > 0 ? 'Поступление' : 'Списание'));
const zero = (v) => Math.abs(v) < 0.005;

/** Черновик: нажатие на строку открывает заполненную форму, галочка записывает сразу, если ясно, что это. */
const draftRow = (app, doc, cur) => (r) => {
  const pair = pairOf(app.state, doc, r, app.today);
  const swap = !pair && swapOf(app.state, doc, r);
  // Обмен монет двигает два счёта сразу: одной половиной или второй раз его не записываем
  const counted = r.text === SWAP && doc.open && !(pair && isFresh(app.state, doc, r, pair, app.today));
  const guess = counted ? 'Записывать не нужно: он уже учтён в остатке или сверен на счёте другой монеты' : swap ? `Похоже на обмен: ${D.get(app.state, swap.toAccountId).name}. Впиши, сколько получил` : pair ? `Похоже на перевод: ${D.get(app.state, pair.doc.accountId).name}` : r.due ? `По плану: ${r.due.rule.name}` : r.category ? `Похоже на «${r.category}»` : '';
  const quick = !counted && (pair || isClear(r));
  return `<li ${quick ? 'class="due"' : ''}><button type="button" class="row" data-line="${r.i}"><span class="main">${name(r)}<small>${day(r.date)}${guess ? `. ${esc(guess)}` : ''}</small></span><span class="amt ${r.amount > 0 ? 'income' : ''}">${signed(r.amount, cur)}</span></button>
    ${quick ? tick(`type="button" data-quick="${r.i}"`, { name: r.text || 'строка', date: r.date }) : ''}</li>`;
};
const ownRow = (t, amount, cur, text) => `<li><button type="button" class="row" data-tx="${esc(t.id)}"><span class="main">${esc(t.note || t.category || { income: 'Доход', expense: 'Расход', transfer: 'Перевод' }[t.kind])}<small>${text}</small></span><span class="amt ${amount > 0 ? 'income' : ''}">${signed(amount, cur)}</span></button></li>`;
const files = (app, doc) => D.filesOf(app.state, doc.id).map((f) => `<button type="button" class="btn ghost" data-file="${esc(f.id)}">Показать исходник «${esc(f.name)}»</button>`).join('');

/** Счета биржи, из которых сложен остаток. */
const PLACES = { funding: 'Funding', earn: 'Earn', trade: 'торговый счёт' };
const parts = (doc, cur) => Object.entries(PLACES).filter(([k]) => doc.places?.[k]).map(([k, n]) => `${n} ${money(doc.places[k], cur)}`).join(', ');
/** Обе монеты биржи одной суммой. Счёт один — повторять его остаток незачем. */
const together = (app, doc) => {
  const ids = bybitAccounts(app);
  if (!ids.includes(doc.accountId) || ids.length < 2) return [];
  const { coins, usd, app: mine } = feedTotal(app.state, ids, app.today);
  return usd === null ? [] : [fact('Вместе на Bybit', money(usd, 'USD'), `${coins.map((c) => money(c.sum, c.currency)).join(', ')}${Math.abs(usd - mine) < 1 ? '' : `. В «Приливе» ${money(mine, 'USD')}`}`)];
};
/** Откуда взялась разница, словами. */
const why = ({ missing, extra, earlier, diff }, cur) => {
  if (diff === null) return '';
  if (zero(diff) && !missing.length && !extra.length) return 'Всё сошлось';
  const parts = [missing.length && `${missing.length} ${plural(missing.length, 'строки', 'строк', 'строк')} нет у меня`, extra.length && `${extra.length} ${plural(extra.length, 'операции', 'операций', 'операций')} нет в банке`, !zero(earlier) && `${signed(earlier, cur)} — с прошлых периодов или из неверного остатка`].filter(Boolean);
  return parts.join(', ');
};

/** Сверка по одной выписке. Закрытая показывает только то, что осталось не расписанным. */
export const settleSheet = (app, id) => {
  const doc = D.get(app.state, id);
  const account = D.get(app.state, doc?.accountId);
  if (!account) { app.toast('Этой выписки или её счёта больше нет'); return; }
  const cur = account.currency;
  const { today } = app;
  const got = doc.open ? reconcile(app.state, doc, today) : null;
  const closed = got ? null : restOf(app.state, doc, today);
  const drafts = got ? got.missing : closed.rows.filter((r) => !r.twin);
  const list = drafts.length ? `<p class="note">Нажми на строку, чтобы записать её. Галочка записывает сразу. Остальное можно не трогать.</p>${rows(`miss-${id}`, drafts.map(draftRow(app, doc, cur)))}` : nothing(got ? 'Все строки выписки у тебя записаны.' : 'Всё расписано.');
  const s = sheet({
    title: account.name, back: () => (D.get(app.state, id) ? settleSheet(app, id) : s.close()),
    body: `<p class="note">${doc.feed ? 'Bybit' : 'Выписка'} за ${dayYear(doc.from)} – ${dayYear(doc.to)}</p>${got ? `
      ${facts([got.bank === null ? fact('В банке', 'неизвестно', 'В выписке нет остатка') : fact(`В банке на ${day(doc.to)}`, money(got.bank, cur), parts(doc, cur)), fact('В «Приливе»', money(got.app, cur)),
        ...(got.diff === null ? [] : [fact('Разница', zero(got.diff) ? money(0, cur) : `<span class="neg">${signed(got.diff, cur)}</span>`)]), ...(doc.feed ? together(app, doc) : [])])}${why(got, cur) ? nothing(why(got, cur)) : ''}
      ${tabs(`settle-${id}`, 'Что показать', [{ id: 'missing', name: 'Нет у меня', n: got.missing.length, body: list },
        { id: 'extra', name: 'Нет в банке', n: got.extra.length, body: got.extra.length ? `<p class="note">Банк мог ещё не провести операцию, или она записана не на тот счёт.</p>${rows(`extra-${id}`, got.extra.map(({ t, amount }) => ownRow(t, amount, cur, day(t.date))))}` : nothing('Лишнего нет.') },
        { id: 'same', name: 'Сошлось', n: got.same.length, body: got.same.length ? rows(`same-${id}`, got.same.map((r) => ownRow(r.twin, r.amount, cur, `${day(r.date)}, в банке: ${name(r)}`))) : nothing('Пока ничего не совпало.') }])}
      ${got.before ? nothing(`Не показано: ${count(got.before)}. Это уже сверено или было до начала учёта, ${dayYear(got.since)}.`) : ''}
      <button type="button" class="btn" data-end>Закрыть сверку</button>`
      : `${facts([fact('Сверено', dayYear(doc.to)), ...(doc.closing === undefined ? [] : [fact('Остаток в банке', money(doc.closing, cur))]), fact('Не расписано', signed(closed.sum, cur), drafts.length ? count(drafts.length) : '')])}
      <section><h3>Не расписано</h3>${list}</section>`}
      ${files(app, doc)}`,
    onDelete: () => app.commit((x) => dropDoc(x, D.get(x, id)), 'Выписка удалена'),
    sure: 'Точно удалить? Записанные из неё операции останутся',
  });
  /** Строка закрытой сверки уходит из общей операции, остаток счёта не меняется. */
  const settled = (state) => (doc.open ? state : absorb(state, D.get(state, id), today));
  s.form.onclick = (e) => {
    const b = e.target.closest('[data-line],[data-quick],[data-tx],[data-file],[data-end]');
    if (!b) return;
    const { line, quick, tx, file } = b.dataset;
    if (tx) return app.open(D.get(app.state, tx));
    if (file) return app.file(D.get(app.state, file));
    if ('end' in b.dataset) return over(() => closeSheet(app, id, s.close));
    const row = drafts.find((r) => r.i === Number(line ?? quick));
    const pair = pairOf(app.state, doc, row, today);
    const { type = 'tx', ...draft } = pair ? transferOf(row, doc, pair) : swapOf(app.state, doc, row) ?? draftOf(row, doc);
    if (line) return app.record({ kind: draft.kind, preset: draft, done: () => { if (!doc.open) app.commit(settled); } });
    app.commit((x) => settled(D.put(x, { ...draft, type, id: uid() })), 'Записано');
    return settleSheet(app, id);
  };
};

/** Перед закрытием: что останется не расписанным и каким станет остаток. */
const closeSheet = (app, id, done) => {
  const doc = D.get(app.state, id);
  const ready = putSwaps(app.state, doc, app.today);
  const swaps = D.list(ready, 'tx').filter((t) => !D.get(app.state, t.id));
  const got = reconcile(ready, doc, app.today);
  const cur = got.account.currency;
  const first = before(app.state, doc);
  if (first) { sheet({ title: 'Сначала прошлая', body: nothing(`По этому счёту ещё не закрыта выписка за ${dayYear(first.from)} – ${dayYear(first.to)}. Начни с неё.`) }); return; }
  const left = byCategory(got.missing);
  const pending = got.extra.reduce((x, r) => x + r.amount, 0);
  sheet({
    title: 'Закрыть сверку', save: 'Закрыть',
    body: `${swaps.map((t) => nothing(`Обмен запишется переводом: ${money(t.amount, D.get(ready, t.accountId).currency)} → ${money(t.toAmount, D.get(ready, t.toAccountId).currency)}, ${day(t.date)}.`)).join('')}${left.length ? `<section><h3>Останется не расписанным</h3>${rows(`left-${id}`, left.map((x) => `<li><div class="row"><span class="main">${esc(x.name)}<small>${count(x.n)}</small></span><span class="amt ${x.amount > 0 ? 'income' : ''}">${signed(x.amount, cur)}</span></div></li>`))}</section>` : ''}
      ${zero(got.earlier) ? '' : nothing(`Ещё ${signed(got.earlier, cur)} выписка не объясняет: это разница с прошлых периодов или неверный остаток.`)}
      ${zero(got.rest) ? nothing('Расписано всё, остаток не изменится.') : nothing(`Запишется одна операция «Не расписано по выписке» на ${signed(got.rest, cur)}. Строки останутся в выписке, расписать их можно и потом.`)}
      ${got.bank === null ? '' : `${facts([fact(`Остаток на ${day(doc.to)}`, money(got.app + got.rest, cur))])}${nothing(got.extra.length ? `В банке ${money(got.bank, cur)}. Разница ${signed(pending, cur)} — то, чего банк ещё не показал.` : 'Как в банке.')}`}`,
    onSave: () => { app.commit((x) => closeDoc(x, D.get(x, id), app.today), 'Сверка закрыта'); done(); return false; },
  });
};

/** Все счета: какие сверки не закончены и по какой день сверен каждый. */
export const statementsSheet = (app) => {
  const { state } = app;
  const open = openDocs(state);
  const accounts = D.list(state, 'account').map((a) => ({ a, last: lastClosed(state, a.id) })).sort((x, y) => !!y.last - !!x.last);
  const openRow = (d) => { const r = reconcile(state, d, app.today); return `<li><button type="button" class="row" data-doc="${esc(d.id)}"><span class="main">${esc(r.account.name)}<small>${day(d.from)} – ${dayYear(d.to)}. ${r.missing.length ? `Нет у меня: ${r.missing.length}` : 'Все строки записаны'}</small></span><span class="amt">${r.diff === null ? '' : zero(r.diff) ? 'Сходится' : signed(r.diff, r.account.currency)}</span></button></li>`; };
  const row = ({ a, last }) => { const rest = last && restOf(state, last, app.today).sum; return `<li><button type="button" class="row" ${last ? `data-doc="${esc(last.id)}"` : `data-acc="${esc(a.id)}"`}><span class="main">${esc(a.name)}<small>${last ? `Сверено по ${dayYear(last.to)}${zero(rest) ? '' : `, не расписано ${signed(rest, a.currency)}`}` : 'Ещё не сверялся'}</small></span></button></li>`; };
  const s = sheet({
    title: 'Сверка с банком', back: () => statementsSheet(app),
    body: `<button type="button" class="btn" data-load>Загрузить выписки</button><p class="note">Раз в неделю или месяц: Excel, CSV, PDF или фото, можно сразу по нескольким счетам.</p>
      ${bybitBlock(app)}
      ${open.length ? `<section><h3>Не закончены</h3>${rows('settle-open', open.map(openRow))}</section>` : ''}
      <section><h3>Счета</h3>${rows('settle-accounts', accounts.map(row))}</section>`,
  });
  const load = async () => {
    try {
      const got = await loadBybit(app, s.form);
      if (!got) return;
      statementsSheet(app);
      if (got.fresh.length) over(() => coinsForm(app, got)); else if (got.ids.length === 1) app.open(D.get(app.state, got.ids[0]));
    } catch (e) { s.complain(e); }
  };
  s.form.onclick = (e) => {
    const b = e.target.closest('[data-load],[data-doc],[data-acc],[data-bybit]');
    if (!b) return;
    if (b.dataset.bybit === 'load') { load(); return; }
    if (b.dataset.bybit) { over(() => bybitForm(app)); return; }
    if (b.dataset.doc) app.open(D.get(app.state, b.dataset.doc)); else app.upload(b.dataset.acc);
  };
};
