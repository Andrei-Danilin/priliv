import * as D from './domain.js';
import { TYPES, carry, webUrl } from './schema.js';
import { esc, field, tidy, num, pct, about, day, dayYear, plural } from './format.js';

const dlg = () => document.getElementById('sheet');
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Нижний лист с формой. onSave(values) бросает Error с текстом — он показывается в форме. false из onSave и onDelete оставляет лист открытым. */
export const sheet = ({ title, body, save = 'Сохранить', onSave, onDelete, sure = 'Точно удалить?', onInput, focus }) => {
  const d = dlg();
  d.innerHTML = `<form method="dialog" novalidate>
    <header><button type="button" class="link" data-close>Отмена</button><h2>${esc(title)}</h2>${onSave ? `<button type="submit" class="link strong">${save}</button>` : '<span></span>'}</header>
    <p class="err" role="alert" hidden></p>
    <div class="body">${body}${onDelete ? '<button type="button" class="btn danger" data-del>Удалить</button>' : ''}</div></form>`;
  const form = d.querySelector('form');
  const err = d.querySelector('.err');
  const close = () => { if (d.open) d.close(); };
  const values = () => Object.fromEntries(new FormData(form));
  const complain = (e) => { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };
  d.querySelector('[data-close]').onclick = close;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (!onSave || btn.disabled) return;
    btn.disabled = true; err.hidden = true;
    try { if ((await onSave(values(), form)) !== false) close(); } catch (x) { complain(x); } finally { btn.disabled = false; }
  };
  const del = d.querySelector('[data-del]');
  if (del) del.onclick = () => { if (del.dataset.sure) { if (onDelete() !== false) close(); } else { del.dataset.sure = '1'; del.textContent = sure; } };
  form.oninput = (e) => onInput?.(values(), form, e.target);
  // После ввода показываем число так, как приложение его поняло
  form.onchange = (e) => {
    if (e.target.matches('[data-num]')) { const v = D.parseNum(e.target.value); if (!Number.isNaN(v)) e.target.value = field(v); }
  };
  onInput?.(values(), form, null);
  if (!d.open) d.showModal();
  d.querySelector('.body').scrollTop = 0;
  if (focus) form.querySelector(focus)?.focus();
  return { form, close, complain };
};

// ---------- элементы ----------
export const input = (label, name, value = '', attrs = '', hint = '') => `<label class="f"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}>${hint ? `<small>${hint}</small>` : ''}</label>`;
export const select = (label, name, opts, value) => `<label class="f"><span>${label}</span><select name="${name}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const chips = (label, name, opts, value) => `<fieldset class="f"><legend>${label}</legend><div class="chips">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`;
const area = (label, name, value = '', attrs = '') => `<label class="f"><span>${label}</span><textarea name="${name}" ${attrs}>${esc(value)}</textarea></label>`;
export const check = (label, name, on, hint = '') => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
export const seg = (name, opts, value) => `<div class="seg" role="radiogroup">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
const NUM = 'inputmode="decimal" autocomplete="off" data-num';
const amountBox = (name, value, cur, label) => `<label class="big"><span>${label}</span><span class="line"><input name="${name}" value="${esc(value)}" ${NUM} placeholder="0"><b data-cur>${esc(cur)}</b></span></label>`;

const positive = (s, what = 'сумму') => { const v = D.parseNum(s); if (!(v > 0)) throw new Error(`Введи ${what} больше нуля`); return v; };
const accOpts = (state) => D.accountGroups(state).flatMap((g) => g.accounts).map((a) => [a.id, a.name]);
/** Удалённый счёт остаётся в выборе только у операции, которая на нём записана. */
const withGone = (state, id) => (id && !D.get(state, id) ? [[id, 'Удалённый счёт']] : []);
const needAccount = (id) => { if (!id) throw new Error('Выбери счёт'); };
// Поля, которыми управляет форма. Остальные поля записи правка не трогает.
const TX_FORM = 'kind date accountId amount note category toAccountId toAmount route routeId loss fee feeCurrency feeAccountId origin proof declarationIds ruleId ruleDate'.split(' ');
const RULE_FORM = 'kind name amount currency accountId toAccountId freq interval start end from paused category delay loss index url note'.split(' ');
export const showIf = (form, sel, on) => form.querySelectorAll(sel).forEach((n) => { n.hidden = !on; });

// ---------- повтор ----------
const FREQ = [['month1', 'Каждый месяц'], ['budget', 'Понемногу весь месяц'], ['once', 'Один раз'], ['week1', 'Каждую неделю'], ['week2', 'Раз в 2 недели'], ['month2', 'Раз в 2 месяца'], ['month3', 'Раз в 3 месяца'], ['month6', 'Раз в полгода'], ['month12', 'Раз в год'], ['custom', 'Другой период']];
const schedule = (f) => { const m = /^(month|week)(\d+)$/.exec(f); return { freq: m ? m[1] : f, interval: m ? Number(m[2]) : 1 }; };
const UNITS = [['week', 'Недели'], ['month', 'Месяцы'], ['year', 'Годы']];
/** Повтор записи для полей формы. Периода нет в списке — «Другой период», иначе сохранение подменило бы его. */
export const repeatFields = ({ freq, interval }) => {
  if (freq !== 'week' && freq !== 'month') return { freq, every: '', unit: 'month' };
  const n = interval || 1;
  if (FREQ.some(([f]) => f === freq + n)) return { freq: freq + n, every: '', unit: 'month' };
  return freq === 'month' && n % 12 === 0 ? { freq: 'custom', every: n / 12, unit: 'year' } : { freq: 'custom', every: n, unit: freq };
};
export const readRepeat = (v) => {
  if (v.freq !== 'custom') return schedule(v.freq);
  const n = D.parseNum(v.every);
  if (!Number.isInteger(n) || n < 1 || n > 99) throw new Error('Период: целое число от 1 до 99');
  return v.unit === 'year' ? { freq: 'month', interval: n * 12 } : { freq: v.unit, interval: n };
};
const REPEAT = [['', 'Не повторять'], ...FREQ.filter(([f]) => /\d$/.test(f))];
/**
 * Запись плана по операции. Начинается с даты самой операции, поэтому та подтверждает первое событие (ruleId + ruleDate).
 * Повторы, прошедшие до сегодня, в план не попадают: остаток на счёте их уже учитывает.
 */
export const repeatRule = (tx, freq, currency, today, id) => ({
  id, type: 'rule', kind: tx.kind, name: tx.note || tx.category || 'Доход', amount: tx.amount, currency, accountId: tx.accountId, ...schedule(freq), start: tx.date,
  ...(tx.category && { category: tx.category }), ...(tx.date < today && { from: today }),
});
export const nextRepeat = (rule, today) => {
  const from = rule.start < today ? today : D.addDays(rule.start, 1);
  return D.occurrences(rule, from, D.addMonths(from, 13))[0];
};

// ---------- операция ----------
export const txForm = (app, { tx, kind = 'expense', preset } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return accountForm(app);
  const recent = D.list(state, 'tx').sort((a, b) => b.updatedAt - a.updatedAt);
  const lastOf = (k) => recent.find((t) => t.kind === k && D.get(state, t.accountId));
  const t = tx ?? { kind, date: app.today, ...preset };
  const last = lastOf(t.kind);
  const from = t.accountId ?? last?.accountId ?? accounts[0].id;
  const to = t.toAccountId ?? (last?.toAccountId !== from ? last?.toAccountId : null) ?? accounts.find((a) => a.id !== from)?.id;
  // Частые категории первыми: быстрее попасть пальцем
  const freq = recent.slice(0, 200).reduce((m, x) => { if (x.category) m[x.category] = (m[x.category] || 0) + 1; return m; }, {});
  const cats = [...new Set([...D.categories(state), ...(t.category ? [t.category] : [])])].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
  const kinds = [['expense', 'Расход'], ['transfer', 'Перевод'], ['income', 'Доход']].filter(([k]) => k !== 'transfer' || t.kind === k || accounts.length > 1);
  const rates = D.ratesOf(state);
  const canRepeat = !tx && !t.ruleId; // у события плана повтор уже есть
  const cur = (id) => D.get(state, id)?.currency ?? '';
  // Откуда списана отдельная комиссия: '' — счёт отправки, 'a:id' — другой счёт, 'c:SOL' — счёт неизвестен
  const feeFrom = t.feeAccountId ? `a:${t.feeAccountId}` : t.feeCurrency && t.feeCurrency !== cur(t.accountId) ? `c:${t.feeCurrency}` : '';
  const feeText = t.fee ? String(t.fee).replace('.', ',') : '';
  const feeOpts = [['', 'Со счёта отправки'], ...accounts.map((a) => [`a:${a.id}`, `${a.name}, ${a.currency}`]), ...(t.feeAccountId && !cur(t.feeAccountId) ? [[feeFrom, 'Удалённый счёт']] : []),
    ...[...new Set([...D.currencies(state), ...(t.feeCurrency ? [t.feeCurrency] : [])])].map((c) => [`c:${c}`, `${c}, счёт не указан`])];
  /** Поля комиссии для записи; inSent — она же в валюте отправки, null без курса. */
  const readFee = (v) => {
    const fee = v.fee === feeText ? t.fee : v.fee.trim() ? D.parseNum(v.fee) : 0;
    if (!fee) return { inSent: Number.isNaN(fee) ? null : 0, fields: {}, bad: Number.isNaN(fee) };
    const own = cur(v.accountId);
    const id = v.feeFrom.startsWith('a:') ? v.feeFrom.slice(2) : '';
    const c = v.feeFrom === feeFrom && feeFrom ? t.feeCurrency ?? cur(id) : id ? cur(id) : v.feeFrom.slice(2) || own;
    const fields = { fee, ...(c && c !== own && { feeCurrency: c }), ...(id && id !== v.accountId && { feeAccountId: id }) };
    return { inSent: c && own ? D.convert(fee, c, own, rates) : null, fields, bad: !(fee > 0) };
  };
  const laws = D.list(state, 'law').filter((l) => l.kind === 'declaration').sort((a, b) => a.name.localeCompare(b.name));
  const calc = (v) => {
    const sent = D.parseNum(v.amount);
    const known = cur(v.accountId) && cur(v.toAccountId); // у удалённого счёта валюта неизвестна
    const fair = sent > 0 && known ? D.convert(sent, cur(v.accountId), cur(v.toAccountId), rates) : null;
    return { sent, fair, got: v.toAmount?.trim() ? D.parseNum(v.toAmount) : fair };
  };

  const s = sheet({
    title: tx ? 'Операция' : 'Новая операция',
    focus: tx || t.amount ? null : '[name=amount]',
    body: `${seg('kind', kinds, t.kind)}
      ${amountBox('amount', field(t.amount), '', 'Сумма')}
      ${chips('Счёт', 'accountId', [...accOpts(state), ...withGone(state, tx?.accountId)], from)}
      <div data-t>${chips('На счёт', 'toAccountId', [...accOpts(state), ...withGone(state, tx?.toAccountId)], to)}
        ${amountBox('toAmount', field(t.toAmount), '', 'Пришло')}
        <p class="note" data-loss></p>
        ${chips('Как переводил', 'route', [...new Set([...D.routeNames(state), ...(t.route ? [t.route] : [])])].map((r) => [r, r]), t.route ?? (last?.kind === 'transfer' ? last.route : undefined))}
        <p class="note" data-tariff></p>
        <details class="more" ${t.fee ? 'open' : ''}><summary>Комиссия отдельно</summary>
          ${input('Сумма комиссии', 'fee', feeText, 'inputmode="decimal" autocomplete="off" placeholder="0"')}${select('Откуда списана', 'feeFrom', feeOpts, feeFrom)}
          <p class="note">Если банк или сеть списали её сверх отправленной суммы.</p></details>
        ${tx?.kind === 'transfer' ? '<button type="button" class="btn ghost" data-money>Откуда эти деньги</button>' : ''}</div>
      <div data-i><details class="more" ${t.origin || t.proof || t.declarationIds?.length ? 'open' : ''}><summary>Происхождение и декларации</summary>
        ${select('Происхождение', 'origin', [['', 'Не указано'], ...Object.entries(TYPES.tx.fields.origin.options)], t.origin ?? '')}
        ${input('Подтверждение', 'proof', t.proof, 'maxlength="200" autocomplete="off" placeholder="Договор, папка на диске"', 'Где лежит документ.')}
        ${laws.map((l, i) => check(esc(`Входит в «${l.name}»`), `law${i}`, t.declarationIds?.includes(l.id))).join('') || '<p class="note">Виды деклараций добавляются в настройках, в разделе «Справочники».</p>'}</details></div>
      <div data-e>${chips('Категория', 'category', cats.map((c) => [c, c]), t.category)}</div>
      ${input('Дата', 'date', t.date, 'type="date" required')}
      ${canRepeat ? `<div data-r>${select('Повторять', 'repeat', REPEAT, '')}<p class="note" data-next></p></div>` : ''}
      ${input('Заметка', 'note', t.note, 'maxlength="120" autocomplete="off"')}`,
    onInput: (v, form) => {
      showIf(form, '[data-t]', v.kind === 'transfer');
      showIf(form, '[data-e]', v.kind === 'expense');
      const legend = form.querySelector('[name=accountId]').closest('fieldset').querySelector('legend');
      legend.textContent = { expense: 'Со счёта', transfer: 'Со счёта', income: 'На счёт' }[v.kind];
      form.querySelector('[name=amount]').closest('.big').querySelector('span').textContent = v.kind === 'transfer' ? 'Отправлено' : 'Сумма';
      const [c1, c2] = form.querySelectorAll('[data-cur]');
      c1.textContent = cur(v.accountId); c2.textContent = cur(v.toAccountId);
      if (canRepeat) {
        showIf(form, '[data-r]', v.kind !== 'transfer');
        const next = v.repeat && v.date ? nextRepeat({ ...schedule(v.repeat), start: v.date }, app.today) : null;
        form.querySelector('[data-next]').textContent = next ? `Следующий раз ${dayYear(next)}. Изменить или остановить можно в «Плане».` : '';
      }
      if (v.kind !== 'transfer') return;
      const { sent, fair, got } = calc(v);
      form.querySelector('[name=toAmount]').placeholder = fair ? field(tidy(fair)) : '0';
      const tariff = D.matchRoute(state, v.route, v.accountId, v.toAccountId);
      const cost = tariff && sent > 0 ? D.routeCost(tariff, sent, rates) : null;
      form.querySelector('[data-tariff]').innerHTML = cost ? `По тарифу ${cost.full ? 'около' : 'не меньше'} ${pct(cost.pct)}, это ${about(cost.lost, cur(v.accountId))}` : '';
      const { inSent } = readFee(v);
      const out = form.querySelector('[data-loss]');
      if (!(sent > 0)) out.textContent = '';
      else if (!cur(v.accountId) || !cur(v.toAccountId)) out.textContent = 'Счёт удалён, поэтому потери не пересчитать.';
      else if (fair === null) out.textContent = 'Нет курса для этой пары, впиши полученную сумму.';
      else if (!v.toAmount?.trim()) out.textContent = 'Если оставить пустым, запишется сумма по курсу.';
      else if (inSent === null) out.textContent = 'Нет курса для комиссии, поэтому потери не посчитать.';
      else if (got > 0) {
        const l = D.transferLoss(sent, cur(v.accountId), got, cur(v.toAccountId), rates, inSent);
        out.textContent = l >= 0 ? `Потери ${pct(l)}, это ${num(D.convert(sent + inSent, cur(v.accountId), cur(v.toAccountId), rates) - got)} ${cur(v.toAccountId)}` : `Выгоднее курса на ${pct(-l)}`;
      }
    },
    onSave: (v) => {
      if (!v.date) throw new Error('Укажи дату');
      if (!v.kind) throw new Error('Выбери: расход, перевод или доход');
      needAccount(v.accountId);
      if (v.kind === 'transfer') needAccount(v.toAccountId);
      const amount = positive(v.amount);
      const next = { ...carry(tx, TX_FORM, v.kind), id: tx?.id ?? uid(), type: 'tx', kind: v.kind, date: v.date, accountId: v.accountId, amount };
      if (v.note.trim()) next.note = v.note.trim();
      if (t.ruleId) { next.ruleId = t.ruleId; next.ruleDate = t.ruleDate; }
      if (v.kind === 'expense') next.category = v.category || 'Другое';
      if (v.kind === 'income') {
        if (v.origin) next.origin = v.origin;
        if (v.proof.trim()) next.proof = v.proof.trim();
        const ids = [...(t.declarationIds ?? []).filter((id) => !laws.some((l) => l.id === id)), ...laws.filter((_, i) => v[`law${i}`]).map((l) => l.id)];
        if (ids.length) next.declarationIds = ids;
      }
      if (v.kind === 'transfer') {
        if (v.toAccountId === v.accountId) throw new Error('Выбери два разных счёта');
        const { got } = calc(v);
        if (!(got > 0)) throw new Error('Введи, сколько пришло');
        next.toAccountId = v.toAccountId;
        // Введённое записывается как есть, посчитанное по курсу округляется
        next.toAmount = v.toAmount.trim() ? Math.round(got * 1e8) / 1e8 : tidy(got);
        if (v.route) next.route = v.route;
        const { inSent, fields, bad } = readFee(v);
        if (bad) throw new Error('Комиссия: введи число больше нуля');
        Object.assign(next, fields);
        // Тариф подбирается заново, только если сменился способ или счета
        const kept = tx && tx.route === next.route && tx.accountId === v.accountId && tx.toAccountId === v.toAccountId;
        const routeId = kept ? tx.routeId : D.matchRoute(state, v.route, v.accountId, v.toAccountId)?.id;
        if (routeId) next.routeId = routeId;
        // Потери считаются по курсу на момент записи и потом не пересчитываются
        const same = tx && tx.amount === amount && tx.toAmount === next.toAmount && tx.accountId === v.accountId && tx.toAccountId === v.toAccountId && ['fee', 'feeCurrency', 'feeAccountId'].every((k) => tx[k] === next[k]);
        const loss = same ? tx.loss : v.toAmount.trim() && cur(v.accountId) && cur(v.toAccountId) ? D.transferLoss(amount, cur(v.accountId), next.toAmount, cur(v.toAccountId), rates, inSent) : null;
        if (loss != null) next.loss = loss;
      }
      if (v.repeat && v.kind !== 'transfer') {
        const rule = repeatRule(next, v.repeat, cur(v.accountId), app.today, uid());
        Object.assign(next, { ruleId: rule.id, ruleDate: next.date });
        app.commit((s) => D.put(D.put(s, rule), next), 'Записано, повтор добавлен в план');
        return;
      }
      app.commit((s) => D.put(s, next), 'Записано');
    },
    onDelete: tx && (() => app.commit((s) => D.remove(s, tx.id), 'Удалено')),
  });
  const origin = s.form.querySelector('[data-money]');
  if (origin) origin.onclick = () => app.money({ tx });
};

// ---------- счёт ----------
export const readBalance = (s) => {
  const v = s.trim() ? D.parseNum(s) : 0;
  if (Number.isNaN(v)) throw new Error('Остаток должен быть числом');
  return v;
};
/** На сколько сдвинуть начальный остаток. Число в поле округлено, поэтому без правки пользователя остаток не трогаем. */
export const movedOpening = (text, now) => (text === field(now) ? 0 : readBalance(text) - now);

/** Правка счёта. Новый счёт открывает js/banks.js. */
export const accountForm = (app, acc) => {
  if (!acc) return app.bank();
  const services = D.list(app.state, 'service').sort((a, b) => a.name.localeCompare(b.name));
  const now = D.balances(app.state, app.today)[acc.id];
  const orphans = (s) => D.orphanRules(s, app.today).length;
  const papers = D.papersOf(app.state, acc.id).length;
  const lost = orphans(D.remove(app.state, acc.id)) - orphans(app.state);
  const after = [lost && `Из прогноза ${plural(lost, 'выпадет', 'выпадут', 'выпадут')} ${lost} ${plural(lost, 'запись', 'записи', 'записей')} плана`,
    papers && `${lost ? 'удалятся' : 'Удалятся'} условия и документы: ${papers}`].filter(Boolean).join(', ');
  const s = sheet({
    title: 'Счёт',
    body: `${input('Название', 'name', acc.name, 'required maxlength="40" autocomplete="off" placeholder="Банк, кошелёк или наличные"')}
      <p class="note">Валюта счёта: ${esc(acc.currency)}</p>
      <button type="button" class="btn ghost" data-bank>${D.get(app.state, acc.serviceId) ? 'Добавить другую валюту' : 'Наличные, банк, другая валюта'}</button>${D.cashTargets(app.state, acc).length ? '<button type="button" class="btn ghost" data-move>Переложить в другое место</button>' : ''}
      ${input('Сейчас на счёте', 'balance', field(now), 'inputmode="text" autocomplete="off" data-num placeholder="0"', 'Если сумма разошлась с банком, просто впиши верную.')}
      ${check('Деньги трудно вывести', 'locked', acc.locked, 'Счёт войдёт в общую сумму, но не в «доступно».')}
      ${services.length ? select('Сервис', 'serviceId', [['', 'Не указан'], ...services.map((x) => [x.id, x.name])], D.get(app.state, acc.serviceId)?.id ?? '') : '<p class="note">Банки, биржи и кошельки можно описать в настройках, в разделе «Справочники».</p>'}
      ${select('Доступ', 'access', Object.entries(TYPES.account.fields.access.options), acc.access ?? 'ok')}
      <p class="note" data-blocked>Деньги останутся в общей сумме, но не в «доступно».</p>
      ${input('Подтверждение начального остатка', 'proof', acc.proof, 'maxlength="200" autocomplete="off" placeholder="Выписка, папка на диске"', 'Где лежит документ об остатке, с которого начат учёт.')}
      <button type="button" class="btn ghost" data-money>Откуда эти деньги</button>
      <button type="button" class="btn ghost" data-papers>Условия и документы${papers ? `: ${papers}` : ''}</button>`,
    onInput: (v, form) => showIf(form, '[data-blocked]', v.access === 'blocked'),
    onSave: (v) => {
      const name = v.name.trim();
      if (!name) throw new Error('Дай счёту название');
      const opening = (acc.opening || 0) + movedOpening(v.balance, now);
      const next = { ...acc, name, opening, locked: !!v.locked };
      for (const [k, value] of [['serviceId', v.serviceId ?? acc.serviceId], ['access', v.access === 'ok' ? '' : v.access], ['proof', v.proof.trim()]]) if (value) next[k] = value; else delete next[k];
      app.commit((s) => D.put(s, next), 'Счёт сохранён');
    },
    onDelete: () => app.commit((s) => D.removeAccount(s, acc.id), 'Счёт удалён'),
    sure: after ? `Точно удалить? ${after}` : undefined,
  });
  s.form.querySelector('[data-papers]').onclick = () => app.papers(acc.id);
  const move = s.form.querySelector('[data-move]');
  if (move) move.onclick = () => app.move(acc);
  s.form.querySelector('[data-bank]').onclick = () => app.bank({ account: acc });
  s.form.querySelector('[data-money]').onclick = () => app.money({ account: acc });
};

// ---------- правило плана ----------
export const ruleForm = (app, { rule, kind = 'expense', preset } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return accountForm(app);
  const r = rule ?? { kind, freq: 'month', interval: 1, start: app.today, ...preset };
  if (!rule && r.kind === 'transfer' && accounts.length < 2) return app.toast('Для перевода нужны два счёта');
  const accountId = r.accountId ?? accounts.find((a) => a.id !== r.toAccountId).id;
  const toId = r.toAccountId ?? accounts.find((a) => a.id !== accountId)?.id;
  const currency = r.currency ?? D.get(state, accountId)?.currency ?? 'USD';
  const names = { income: 'Доход', expense: 'Расход', transfer: 'Перевод' };
  const sub = D.isSubscription(r);
  const freqs = FREQ.filter(([f]) => (sub ? f !== 'budget' && f !== 'once' : f !== 'budget' || r.kind === 'expense'));
  const rep = repeatFields(r);
  const cats = [...new Set([...D.categories(state), ...(r.category ? [r.category] : [])])];
  let curTouched = !!r.currency;
  let catTouched = !!r.category;
  sheet({
    title: sub ? (rule ? 'Подписка' : 'Новая подписка') : rule ? names[r.kind] : `${names[r.kind]} в план`,
    focus: rule || r.name ? null : '[name=name]',
    body: `${input('Название', 'name', r.name, `required maxlength="60" autocomplete="off" placeholder="${{ income: 'Зарплата, контракт', expense: sub ? 'Музыка, облако, связь' : 'Аренда, школа, еда', transfer: 'Пополнение счёта' }[r.kind]}"`)}
      <div class="two">${input('Сумма', 'amount', field(r.amount), `${NUM} placeholder="0"`)}${select('Валюта', 'currency', D.currencies(state).map((c) => [c, c]), currency)}</div>
      ${chips(r.kind === 'income' ? 'На счёт' : 'Со счёта', 'accountId', accOpts(state), accountId)}
      ${r.kind === 'transfer' ? chips('На счёт', 'toAccountId', accOpts(state), toId) : ''}
      ${r.kind === 'expense' ? select('Категория', 'category', cats.map((c) => [c, c]), r.category ?? (cats.includes('Другое') ? 'Другое' : cats[0])) : ''}
      ${select('Как часто', 'freq', freqs, rep.freq)}
      <div class="two even" data-custom>${input('Раз в сколько', 'every', rep.every, 'inputmode="numeric" autocomplete="off" placeholder="4"')}${select('Период', 'unit', UNITS, rep.unit)}</div>
      <p class="note" data-budget>Для трат без точной даты, например еды. Записанные расходы этой категории уменьшают остаток на месяц.</p>
      ${input('<i data-start></i>', 'start', r.start, 'type="date" required')}
      ${r.kind === 'income' ? input('Может задержаться, дней', 'delay', r.delay || '', 'inputmode="numeric" autocomplete="off" placeholder="0"', 'Прогноз рассчитывает на самую позднюю дату.') : ''}
      ${r.kind === 'transfer' ? input('Потери на переводе, %', 'loss', field(r.loss), 'inputmode="decimal" autocomplete="off" placeholder="0"') : ''}
      ${r.kind === 'expense' ? `<div data-url>${input('Адрес сервиса', 'url', r.url, 'inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" maxlength="500" placeholder="example.com"')}</div>` : ''}
      ${area('Заметка', 'note', r.note, 'rows="2" maxlength="500"')}
      <details class="more" ${r.index || r.end || r.paused ? 'open' : ''}><summary>Индексация и срок</summary>
        ${r.kind === 'transfer' ? '' : `<div class="two">${input('Рост, %', 'ixPct', field(r.index?.pct), 'inputmode="decimal" autocomplete="off" placeholder="0"')}${input('Раз в N мес', 'ixEvery', r.index?.every ?? '', 'inputmode="numeric" autocomplete="off" placeholder="3"')}</div>
        ${input('Ближайшее повышение', 'ixNext', r.index?.next ?? '', 'type="date"')}`}
        ${input('Последняя дата', 'end', r.end ?? '', 'type="date"', 'Оставь пустым, если срока нет.')}
        ${check('На паузе', 'paused', r.paused, 'Не учитывать в прогнозе.')}
      </details>`,
    onInput: (v, form, target) => {
      showIf(form, '[data-budget]', v.freq === 'budget');
      showIf(form, '[data-custom]', v.freq === 'custom');
      form.querySelector('[data-start]').textContent = v.freq === 'once' ? 'Дата' : v.freq === 'budget' ? 'Считать с' : 'Ближайшая дата';
      if (target?.name === 'currency') curTouched = true;
      if (target?.name === 'category') catTouched = true;
      if (target?.name === 'name' && r.kind === 'expense' && !catTouched) {
        // «Школа Марии» → категория «Школа»
        const hit = cats.find((c) => v.name.toLowerCase().includes(c.toLowerCase()));
        if (hit) form.elements.category.value = hit;
      }
      if (r.kind === 'expense') showIf(form, '[data-url]', !!r.url || form.elements.category.value === D.SUBSCRIPTIONS);
      if (target?.name === 'accountId' && !curTouched) form.elements.currency.value = D.get(state, v.accountId).currency;
    },
    onSave: (v) => {
      const name = v.name.trim();
      if (!name) throw new Error('Дай название');
      if (!v.start) throw new Error('Укажи дату');
      needAccount(v.accountId);
      if (r.kind === 'transfer') needAccount(v.toAccountId);
      const amount = positive(v.amount);
      const next = { ...carry(rule, RULE_FORM), id: rule?.id ?? uid(), type: 'rule', kind: r.kind, name, amount, currency: v.currency, accountId: v.accountId, ...readRepeat(v), start: v.start };
      if (r.kind === 'expense') next.category = v.category;
      if (v.url?.trim()) {
        next.url = webUrl(v.url);
        if (!next.url) throw new Error('Адрес сервиса: нужен сайт, например example.com');
      }
      if (v.note.trim()) next.note = v.note.trim();
      const p = (s, what, max) => { if (!s?.trim()) return 0; const x = D.parseNum(s, { thousands: false }); if (!(x >= 0 && x <= max)) throw new Error(`${what}: число от 0 до ${max}`); return x; };
      if (r.kind === 'income') next.delay = Math.round(p(v.delay, 'Задержка', 60));
      if (r.kind === 'transfer') {
        if (v.toAccountId === v.accountId) throw new Error('Выбери два разных счёта');
        next.toAccountId = v.toAccountId; next.loss = p(v.loss, 'Потери', 99);
      }
      const ix = p(v.ixPct, 'Рост', 500);
      if (ix) {
        if (!v.ixNext) throw new Error('Укажи дату ближайшего повышения');
        next.index = { pct: ix, every: Math.max(1, Math.round(p(v.ixEvery, 'Период повышения', 24) || 3)), next: v.ixNext };
        // Сумму обновили после прошедшего повышения — значит, оно уже в ней учтено
        if (rule && rule.amount !== amount) while (next.index.next <= app.today) next.index.next = D.addMonths(next.index.next, next.index.every);
      }
      if (v.end) { if (v.end < v.start) throw new Error('Последняя дата раньше первой'); next.end = v.end; }
      if (v.paused) next.paused = true;
      app.commit((s) => D.put(s, D.reschedule(rule, next, app.today)), 'План обновлён');
    },
    onDelete: rule && (() => app.commit((s) => D.remove(s, rule.id), 'Удалено из плана')),
  });
};

/**
 * Операция, которой подтверждается событие плана. У перевода с плановыми потерями «Пришло» уже с их учётом,
 * как в прогнозе: иначе галочка зачислила бы больше, чем обещал прогноз.
 */
export const duePreset = (state, rule, date, today) => {
  const amount = D.amountAt(rule, date);
  const rates = D.ratesOf(state);
  const sum = (id) => { const x = D.convert(amount, rule.currency, D.get(state, id)?.currency, rates); return x === null ? undefined : x; };
  const preset = { kind: rule.kind, date: today, accountId: rule.accountId, amount: sum(rule.accountId), note: rule.name, category: rule.category, ruleId: rule.id, ruleDate: date };
  if (preset.amount !== undefined) preset.amount = tidy(preset.amount);
  // Происхождение и декларации — как в прошлый раз, документ у каждого поступления свой
  const past = rule.kind === 'income' && D.list(state, 'tx').filter((t) => t.ruleId === rule.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (past) Object.assign(preset, { origin: past.origin, declarationIds: past.declarationIds });
  if (rule.kind === 'transfer') {
    preset.toAccountId = rule.toAccountId;
    const got = sum(rule.toAccountId);
    if (rule.loss > 0 && got !== undefined) preset.toAmount = tidy(got * (1 - rule.loss / 100));
  }
  return preset;
};
/** Подтвердить ожидаемое событие: та же форма операции, уже заполненная. */
export const confirmDue = (app, rule, date) => txForm(app, { kind: rule.kind, preset: duePreset(app.state, rule, date, app.today) });
export const dueSheet = (app, rule, date) => {
  const verb = { income: 'Пришло', expense: 'Оплачено', transfer: 'Переведено' }[rule.kind];
  const s = sheet({ title: `${rule.name}, ${day(date)}`, body: `<div class="stack"><button type="button" class="btn" data-x="ok">${verb}</button><button type="button" class="btn ghost" data-x="skip">Пропустить этот раз</button><button type="button" class="btn ghost" data-x="edit">Изменить в плане</button>${webUrl(rule.url) ? `<a class="btn ghost" href="${esc(webUrl(rule.url))}" target="_blank" rel="noopener noreferrer">Открыть сайт сервиса</a>` : ''}</div>` });
  s.form.onclick = (e) => {
    const x = e.target.dataset?.x;
    if (x === 'ok') confirmDue(app, rule, date);
    if (x === 'edit') ruleForm(app, { rule });
    if (x === 'skip') { app.commit((st) => D.put(st, { ...rule, skips: [...(rule.skips ?? []), date] }), 'Пропущено'); s.close(); }
  };
};
