// Листы счёта, записи плана и ожидаемого события. Операция — в txform.js.
import * as D from './domain.js';
import { TYPES, webUrl } from './schema.js';
import { esc, field, money, day, plural, about } from './format.js';
import { sheet, over, input, select, chips, area, check, seg, showIf, uid, NUM } from './sheet.js';
import { assist } from './assist.js';
import { rows } from './lists.js';
import { guessCategory, remindDate } from './hints.js';
import { repeatFields, repeatInputs, readRepeat } from './repeat.js';
import { duePreset, factPreset, lastPayment, readRule } from './entry.js';
import { saveRule } from './link.js';
import { accOpts, budgetOf, categoryField, groupField, payInput, remindBlock, KEPT } from './parts.js';
import { whoKit } from './who.js';
import { txForm } from './txform.js';

// ---------- счёт ----------
const OPENING = { proved: 'есть подтверждение', legal: 'легален, без документов', none: 'не подтверждён' };
export const readBalance = (s) => {
  const v = s.trim() ? D.parseNum(s) : 0;
  if (Number.isNaN(v)) throw new Error('Остаток должен быть числом');
  return v;
};
/** На сколько поправили остаток. Число в поле округлено, поэтому без правки пользователя остаток не трогаем. */
export const movedBalance = (text, now) => (text === field(now) ? 0 : readBalance(text) - now);

/** Что произойдёт после правки остатка: по умолчанию выравнивание, по отметке — другой начальный остаток. */
export const adjustBox = `<div data-moved hidden><p class="note" role="status"></p>${check('Это ошибка в начальном остатке', 'opening', false, 'Например, опечатка при добавлении счёта. Операция не появится.')}</div>`;
/** moves — [{ text — введённое в поле, now — остаток, currency }]. */
export const showMoved = (form, moves, opening) => {
  const sums = moves.flatMap(({ text, now, currency }) => {
    let by = 0;
    try { by = movedBalance(text, now); } catch { /* число ещё не введено */ }
    return Math.abs(by) < 1e-8 ? [] : [`${by < 0 ? '−' : '+'}${money(Math.abs(by), currency)}`];
  });
  showIf(form, '[data-moved]', sums.length > 0);
  form.querySelector('[data-moved] p').innerHTML = opening ? `Начальный остаток изменится: ${sums.join(', ')}.` : `В «Операции» запишется выравнивание: ${sums.join(', ')}.`;
};

/** Правка счёта. Новый счёт открывает js/banks.js. */
export const accountForm = (app, acc) => {
  if (!acc) return app.bank();
  const services = D.list(app.state, 'service').sort((a, b) => a.name.localeCompare(b.name));
  const now = D.balances(app.state, app.today)[acc.id];
  const orphans = (s) => D.orphanRules(s, app.today).length;
  const papers = D.papersOf(app.state, acc.id).length;
  const kept = D.reservedOn(app.state)[acc.id];
  const lost = orphans(D.remove(app.state, acc.id)) - orphans(app.state);
  const after = [lost && `Из прогноза ${plural(lost, 'выпадет', 'выпадут', 'выпадут')} ${lost} ${plural(lost, 'запись', 'записи', 'записей')} плана`,
    papers && `${lost ? 'удалятся' : 'Удалятся'} условия и документы: ${papers}`, kept && `${lost || papers ? 'цели' : 'Цели'} потеряют отложенное здесь`].filter(Boolean).join(', ');
  const opening = () => `Начальный остаток: ${OPENING[D.openingState(app.state, D.get(app.state, acc.id) ?? acc)]}`;
  const s = sheet({
    title: 'Счёт', back: () => { s.form.querySelector('[data-opening]').textContent = opening(); },
    body: `${input('Название', 'name', acc.name, 'required maxlength="40" autocomplete="off" placeholder="Банк, кошелёк или наличные"')}
      <p class="note">Валюта счёта: ${esc(acc.currency)}</p>
      <button type="button" class="btn ghost" data-bank>${D.get(app.state, acc.serviceId) ? 'Добавить другую валюту' : 'Наличные, банк, другая валюта'}</button>${D.cashTargets(app.state, acc).length ? '<button type="button" class="btn ghost" data-move>Переложить в другое место</button>' : ''}
      ${input('Сейчас на счёте', 'balance', field(now), 'inputmode="text" autocomplete="off" data-num placeholder="0"', 'Если сумма разошлась с банком, просто впиши верную.')}
      ${adjustBox}
      ${kept ? `<p class="note">Из них отложено на цели ${money(kept, acc.currency)}. Изменить можно в «Плане», в разделе «Цели».</p>` : ''}
      ${check('Деньги трудно вывести', 'locked', acc.locked, 'Счёт войдёт в общую сумму, но не в «доступно».')}
      ${services.length ? select('Сервис', 'serviceId', [['', 'Не указан'], ...services.map((x) => [x.id, x.name])], D.get(app.state, acc.serviceId)?.id ?? '') : '<p class="note">Банки, биржи и кошельки можно описать в настройках, в разделе «Справочники».</p>'}
      ${select('Доступ', 'access', Object.entries(TYPES.account.fields.access.options), acc.access ?? 'ok')}
      <p class="note" data-blocked>Деньги останутся в общей сумме, но не в «доступно».</p>
      <button type="button" class="btn ghost" data-opening>${opening()}</button>
      <button type="button" class="btn ghost" data-money>Откуда эти деньги</button>
      <button type="button" class="btn ghost" data-papers>Условия и документы${papers ? `: ${papers}` : ''}</button>`,
    onInput: (v, form) => { showIf(form, '[data-blocked]', v.access === 'blocked'); showMoved(form, [{ text: v.balance, now, currency: acc.currency }], v.opening); },
    onSave: (v) => {
      const name = v.name.trim();
      if (!name) throw new Error('Дай счёту название');
      const cur = D.get(app.state, acc.id) ?? acc; // пока форма была открыта, лист поверх неё мог изменить счёт
      const next = { ...cur, name, locked: !!v.locked };
      for (const [k, value] of [['serviceId', v.serviceId ?? acc.serviceId], ['access', v.access === 'ok' ? '' : v.access]]) if (value) next[k] = value; else delete next[k];
      const by = movedBalance(v.balance, now);
      app.commit((s) => D.moveBalance(D.put(s, next), acc.id, by, { today: app.today, opening: !!v.opening }), by && !v.opening ? 'Счёт сохранён, разница записана в операции' : 'Счёт сохранён');
    },
    onDelete: () => app.commit((s) => D.removeAccount(s, acc.id), 'Счёт удалён'),
    sure: after ? `Точно удалить? ${after}` : undefined,
  });
  s.form.querySelector('[data-papers]').onclick = () => app.papers(acc.id);
  const move = s.form.querySelector('[data-move]');
  if (move) move.onclick = () => app.move(acc);
  s.form.querySelector('[data-bank]').onclick = () => app.bank({ account: acc });
  s.form.querySelector('[data-money]').onclick = () => app.money({ account: acc });
  s.form.querySelector('[data-opening]').onclick = () => app.opening(acc.id);
};

// ---------- правило плана ----------
const sureText = (state, ruleId, today) => {
  const kept = D.remindersOf(state, { ruleId }, today).length;
  if (D.papersOf(state, ruleId).length) return `Точно удалить? Удалятся и её условия с документами${kept ? ', напоминания останутся' : ''}`;
  return kept ? KEPT : undefined;
};
/** fact — запись начали «плюсом»: вверху можно переключить на операцию. kinds — там же выбирается и вид записи. */
export const ruleForm = (app, { rule, kind = 'expense', preset, fact, kinds, folk } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return accountForm(app);
  const r = rule ?? { kind, freq: 'month', interval: 1, start: app.today, ...preset };
  if (!rule && r.kind === 'transfer' && accounts.length < 2) return app.toast('Для перевода нужны два счёта');
  const own = D.payers(state, r).map((a) => a.id);
  const accountId = own[0] ?? ((rule && D.paidLater(rule)) || (!rule && r.approx) ? '' : r.accountId ?? (r.accountIds ? undefined : accounts.find((a) => a.id !== r.toAccountId).id));
  const pay = r.kind === 'expense' ? payInput(state, own.length ? own : [accountId], !rule) : null;
  const toId = r.toAccountId ?? accounts.find((a) => a.id !== accountId)?.id;
  const currency = r.currency ?? D.get(state, accountId)?.currency ?? 'USD';
  const names = { income: 'Доход', expense: 'Расход', transfer: 'Перевод' };
  const sub = D.isSubscription(r);
  const rough = D.isApprox(r);
  const cats = [...new Set([...D.categories(state), ...(r.category ? [r.category] : [])])];
  const cat = r.kind === 'expense' ? categoryField(cats, r.category ?? (cats.includes('Другое') ? 'Другое' : cats[0]), { list: true }) : null;
  const groups = r.kind === 'transfer' ? null : groupField(state, D.groupName(state, r.groupId) || r.group);
  let inParts = false; // поверх формы открыт состав группы
  let more = false; // после сохранения открыть следующую часть
  let sumWas = ''; // сумма до заполнения из документа
  let curTouched = !!r.currency;
  let catTouched = !!r.category;
  const helper = r.kind === 'transfer' ? null : assist(app, { onFill: (key, form) => { if (form.elements.amount.value !== sumWas) who.together(form); sumWas = form.elements.amount.value; }, item: rule, kind: () => r.kind, once: !sub, repeat: repeatFields });
  const kit = whoKit(state, folk);
  const who = kit.block({ people: r.people, amount: r.amount });
  /** Введённое в другую форму: сумма целиком, люди со своими долями. */
  const whole = (v) => (r.kind === 'transfer' ? v : { ...v, ...who.read(v) });
  const remind = remindBlock(app, rule ? { ruleId: rule.id } : null, (v) => {
    let rep = { freq: 'once' };
    try { rep = readRepeat(v); } catch { /* свой период ещё не введён */ }
    return { item: { kind: r.kind, category: v.category, ...rep }, date: remindDate({ ...rep, start: v.start }, app.today) };
  });
  /** Прочитанный документ и напоминания в другую форму не перейдут, поэтому после них переключателей нет. */
  const showTop = (form) => showIf(form, '[data-top]', !remind.drafted() && !helper?.reviews({}).length);
  /** Операция поверх этой формы: «Отмена» вернёт сюда, введённое останется. */
  const toFact = (raw) => { const v = whole(raw); over(() => txForm(app, { ...factPreset(state, r.kind, v), folk: kit.fresh(), newCats: cat?.fresh(), done: () => s.close() })); };
  const toKind = (raw) => { const v = whole(raw); return ruleForm(app, { kind: v.as, fact, kinds, folk: kit.fresh(), preset: { name: v.name, ...(v.as !== 'transfer' && { group: v.group, people: v.people }), amount: D.parseNum(v.amount) || undefined, start: v.start, note: v.note, ...(v.accountId && { accountId: v.accountId }), ...(curTouched && { currency: v.currency }) } }); };
  const s = sheet({
    back: () => {
      // Из «Состава» эту же запись могли изменить или удалить: форма со старой затёрла бы новое
      if (inParts) {
        inParts = false;
        const now = D.get(app.state, rule.id);
        if (!now) { s.close(); return; }
        if (now.updatedAt !== rule.updatedAt) { ruleForm(app, { rule: now }); return; }
      }
      remind.draw(); if (fact) { s.form.querySelector('[name=when]').checked = true; showTop(s.form); }
    },
    title: sub ? (rule ? 'Подписка' : 'Новая подписка') : rough ? 'Примерная трата' : rule ? names[r.kind] : `${names[r.kind]} в план`,
    focus: rule || r.name ? null : '[name=name]',
    body: `${fact ? `<div data-top>${seg('when', [['plan', 'В план'], ['fact', 'Уже случилось']], 'plan')}${kinds ? seg('as', Object.entries(names).filter(([k]) => k !== 'transfer' || accounts.length > 1), r.kind) : ''}</div>` : ''}
      ${rule && D.get(state, rule.groupId) ? `<ul class="rows"><li><button type="button" class="row" data-parts-of="${esc(rule.groupId)}"><span class="main">Входит в группу<small>${esc(D.groupName(state, rule.groupId))}</small></span><span class="amt link">Состав</span></button></li></ul>` : ''}
      ${input('Название', 'name', r.name, `required maxlength="60" autocomplete="off" placeholder="${{ income: 'Зарплата, контракт', expense: sub ? 'Музыка, облако, связь' : rough ? 'Подарки, день рождения, отпуск' : 'Аренда, школа, еда', transfer: 'Пополнение счёта' }[r.kind]}"`)}
      ${helper?.html ?? ''}
      <div class="two">${input('<i data-sumname>Сумма</i>', 'amount', field(who.shown), `${NUM} placeholder="0"`)}${select('Валюта', 'currency', D.currencies(state).map((c) => [c, c]), currency)}</div>
      ${r.kind === 'expense' ? `<div data-approx>${check('Сумма примерная', 'approx', r.approx, 'Войдёт в прогноз с пометкой ≈. Трат по ней можно записать несколько, пока не закроешь.')}</div>` : ''}
      ${r.kind === 'expense' ? `<div data-inbudget>${check('<i data-within>Входит в месячный бюджет</i>', 'inBudget', r.inBudget, 'Он уменьшится на эту сумму. Без отметки трата считается сверх него.')}</div>` : ''}
      ${pay ? pay.html : chips(r.kind === 'income' ? 'На счёт' : 'Со счёта', 'accountId', accOpts(state), accountId)}
      ${r.kind === 'transfer' ? chips('На счёт', 'toAccountId', accOpts(state), toId) : ''}
      ${cat ? `<div data-cat>${cat.html}</div>` : ''}
      ${groups ? `${groups.html}${who.html}` : ''}
      ${!rule && !sub && r.kind !== 'transfer' ? '<button type="button" class="btn ghost" data-more-part>Сохранить и добавить ещё часть</button>' : ''}
      ${repeatInputs(repeatFields(r), (f) => (sub ? f !== 'budget' && f !== 'once' : f !== 'budget' || r.kind === 'expense'))}
      ${r.kind === 'expense' ? `<div data-budget>${check('Лимит на всю группу', 'byGroup', r.byGroup)}<p class="note" data-counts></p></div>` : ''}
      ${input('<i data-start></i>', 'start', r.start, 'type="date" required')}
      ${r.kind === 'income' ? input('Может задержаться, дней', 'delay', r.delay || '', 'inputmode="numeric" autocomplete="off" placeholder="0"', 'Прогноз рассчитывает на самую позднюю дату.') : ''}
      ${r.kind === 'transfer' ? input('Потери на переводе, %', 'loss', field(r.loss), 'inputmode="decimal" autocomplete="off" placeholder="0"') : ''}
      ${r.kind === 'expense' ? `<div data-url>${input('Адрес сервиса', 'url', r.url, 'inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" maxlength="500" placeholder="example.com"')}</div>` : ''}
      ${area('Заметка', 'note', r.note, 'rows="2" maxlength="500"')}
      ${remind.html}
      <details class="more" ${r.index || r.end || r.paused ? 'open' : ''}><summary>Индексация и срок</summary>
        ${r.kind === 'transfer' ? '' : `<div class="two">${input('Рост, %', 'ixPct', field(r.index?.pct), 'inputmode="decimal" autocomplete="off" placeholder="0"')}${input('Раз в N мес', 'ixEvery', r.index?.every ?? '', 'inputmode="numeric" autocomplete="off" placeholder="3"')}</div>
        ${input('Ближайшее повышение', 'ixNext', r.index?.next ?? '', 'type="date"')}`}
        ${input('Последняя дата', 'end', r.end ?? '', 'type="date"', 'Оставь пустым, если срока нет.')}
        ${check('На паузе', 'paused', r.paused, 'Не учитывать в прогнозе.')}
      </details>`,
    onInput: (v, form, target) => {
      if (pay) Object.assign(v, pay.read(form, target));
      if (['when', 'as'].includes(target?.name)) {
        try { if (target.name === 'as') toKind(v); else toFact(v); } catch (e) { form.querySelector(target.name === 'as' ? `[name=as][value=${r.kind}]` : '[name=when]').checked = true; s.complain(e); }
        return;
      }
      helper?.touch(target?.name);
      if (r.kind !== 'transfer') { who.sync(v, form, target, { whole: v.freq === 'budget', cur: v.currency }); form.querySelector('[data-sumname]').textContent = who.each(v) ? 'Сумма каждому' : 'Сумма'; }
      sumWas = form.elements.amount.value;
      if (fact) showTop(form);
      showIf(form, '[data-budget]', v.freq === 'budget');
      const wide = v.freq === 'budget' && !!v.byGroup;
      if (r.kind === 'expense') {
        showIf(form, '[data-cat]', !wide);
        form.querySelector('[data-counts]').textContent = wide ? 'Остаток на месяц уменьшает каждая трата, у которой выбрана эта группа или вложенная в неё. Платежи из плана идут отдельно.' : 'Для трат без точной даты, например еды. Записанные расходы этой категории уменьшают остаток на месяц.';
      }
      showIf(form, '[data-custom]', v.freq === 'custom');
      form.querySelector('[data-start]').textContent = v.freq === 'once' ? 'Дата' : v.freq === 'budget' ? 'Считать с' : 'Ближайшая дата';
      if (target?.name === 'currency') curTouched = true;
      if (target?.name === 'category') catTouched = true;
      if (target?.name === 'name' && r.kind === 'expense' && !catTouched) {
        const hit = guessCategory(state, v.name, cats);
        if (hit) form.elements.category.value = hit;
      }
      showIf(form, '[data-approx]', D.canApprox({ ...rule, kind: r.kind, freq: ['once', 'budget'].includes(v.freq) ? v.freq : 'month', category: v.category }));
      const budget = r.kind === 'expense' && v.freq === 'once' && budgetOf(state, { category: form.elements.category.value, date: v.start }, v.group, r.groupId);
      showIf(form, '[data-inbudget]', r.kind === 'expense' && v.freq === 'once' && !!(r.inBudget || budget));
      if (r.kind === 'expense') form.querySelector('[data-within]').textContent = budget ? `Входит в «${budget.name}»` : 'Входит в месячный бюджет';
      if (r.kind === 'expense') showIf(form, '[data-url]', !!r.url || !!v.url || target?.name === 'url' || form.elements.category.value === D.SUBSCRIPTIONS);
      if (target?.name === 'accountId' && v.accountId && !curTouched && !helper?.has('currency')) form.elements.currency.value = D.get(state, v.accountId).currency;
    },
    onSave: (v, form) => {
      if (pay) Object.assign(v, pay.read(form));
      if (!v.byGroup || v.freq !== 'budget') cat?.check(v);
      const group = groups?.read(v, r.groupId) ?? { add: [] };
      if (r.kind !== 'transfer') Object.assign(v, who.read(v), { groupId: group.id });
      const again = more; more = false;
      if (again && !group.id) throw new Error('Выбери группу: она объединит все части');
      const next = readRule({ state, rule, kind: r.kind, v, id: rule?.id ?? uid(), today: app.today });
      app.commit((x) => remind.save(saveRule(D.putAll(cat ? cat.save(x, next.category) : x, [...group.add, ...kit.added(next.people)]), rule, next, app.today), { ruleId: next.id }), 'План обновлён');
      // Условия из прочитанного проверяет владелец, когда запись, к которой они относятся, уже есть
      const reviews = helper?.reviews({ ruleId: next.id }) ?? [];
      if (!reviews.length && !again) return true;
      // Следующая часть: та же группа и те же люди, но сумма на всех общая, например дорога
      if (!reviews.length) { ruleForm(app, { kind: r.kind, preset: { groupId: next.groupId, people: next.people?.map((p) => ({ id: p.id })), currency: next.currency, ...(next.accountId && { accountId: next.accountId }), ...(next.accountIds && { accountIds: next.accountIds }) } }); return false; }
      app.reviewAll(reviews);
      return false;
    },
    onDelete: rule && (() => app.commit((s) => D.remove(s, rule.id), 'Удалено из плана')),
    sure: rule && sureText(state, rule.id, app.today),
  });
  remind.start(s.form);
  if (r.kind !== 'transfer') who.bind(s.form);
  cat?.bind(s.form);
  groups?.bind(s.form);
  const up = s.form.querySelector('[data-parts-of]');
  if (up) up.onclick = () => { inParts = true; app.group(rule.groupId); };
  const part = s.form.querySelector('[data-more-part]');
  if (part) part.onclick = () => { more = true; s.form.requestSubmit(); };
  helper?.bind(s.form);
};

/** Подтвердить ожидаемое событие: та же форма операции, уже заполненная. */
export const confirmDue = (app, rule, date) => txForm(app, {
  kind: rule.kind, preset: duePreset(app.state, rule, date, app.today), sample: lastPayment(app.state, rule).sample,
  due: rule.kind === 'transfer' || D.isApprox(rule) ? undefined : { amount: D.dueOf(app.state, rule, date).amount, currency: rule.currency },
});
export const dueSheet = (app, rule, date) => {
  const part = D.isApprox(rule) && D.pending(app.state, app.today, date).find((p) => p.rule.id === rule.id && p.date === date);
  const rest = !part && D.dueOf(app.state, rule, date);
  const names = (rest.people ?? []).map((p) => D.get(app.state, p.id)?.name).filter(Boolean).join(', ');
  const verb = part ? 'Записать трату' : { income: 'Пришло', expense: 'Оплачено', transfer: 'Переведено' }[rule.kind];
  const s = sheet({ title: `${D.ruleTitle(app.state, rule)}, ${day(date)}`, body: `${part ? `<p class="note">${part.spent ? `Потрачено ${about(part.spent, rule.currency)}, осталось` : 'Запланировано'} ≈ ${about(part.amount, rule.currency)}. Трат может быть несколько.</p>` : rest.amount < D.amountAt(rule, date) ? `<p class="note">За остальных уже оплачено. Осталось ${about(rest.amount, rule.currency)}${names ? `: ${esc(names)}` : ''}.</p>` : ''}<div class="stack"><button type="button" class="btn" data-x="ok">${verb}</button><button type="button" class="btn ghost" data-x="skip">${part?.spent ? 'Больше трат не будет' : 'Пропустить этот раз'}</button><button type="button" class="btn ghost" data-x="edit">Изменить в плане</button>${D.get(app.state, rule.groupId) ? `<button type="button" class="btn ghost" data-x="parts">Состав группы «${esc(D.get(app.state, rule.groupId).name)}»</button>` : ''}${webUrl(rule.url) ? `<a class="btn ghost" href="${esc(webUrl(rule.url))}" target="_blank" rel="noopener noreferrer">Открыть сайт сервиса</a>` : ''}</div>` });
  s.form.onclick = (e) => {
    const x = e.target.dataset?.x;
    if (x === 'ok') confirmDue(app, rule, date);
    if (x === 'edit') ruleForm(app, { rule });
    if (x === 'parts') app.parts(rule.groupId);
    if (x === 'skip') { app.commit((st) => D.put(st, { ...rule, skips: [...(rule.skips ?? []), date] }), part?.spent ? 'Закрыто' : 'Пропущено'); s.close(); }
  };
};

/** Операции с будущей датой, внесённые до того, как будущее стало жить в плане. */
export const aheadSheet = (app) => {
  const { state } = app;
  const list = D.aheadTxs(state, app.today);
  if (!list.length) return;
  const nameOf = (id) => D.get(state, id).name;
  sheet({
    title: 'Перенести в план', save: 'Перенести',
    body: `<p class="note">Эти дни ещё не наступили. Записи появятся в «Плане» и в «Ближайших 30 днях». Когда оплатишь или получишь деньги, отметь галочкой, тогда изменится и остаток счёта.</p>
      ${rows('ahead', list.map((t) => `<li class="row static"><time>${day(t.date)}</time><span class="main">${esc(t.note || t.category || { income: 'Доход', transfer: 'Перевод' }[t.kind])}<small>${esc(nameOf(t.accountId))}${t.kind === 'transfer' ? ` → ${esc(nameOf(t.toAccountId))}` : ''}</small></span><span class="amt ${t.kind}">${{ income: '+', expense: '−', transfer: '' }[t.kind]}${money(t.amount, D.get(state, t.accountId).currency)}</span></li>`))}`,
    onSave: () => { app.commit((s) => D.planAhead(s, app.today), 'Перенесено в план'); },
  });
};
