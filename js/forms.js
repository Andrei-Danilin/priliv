import * as D from './domain.js';
import { TYPES, carry, webUrl } from './schema.js';
import { esc, field, tidy, num, pct, fine, about, money, day, dayYear, plural, rateLine } from './format.js';
import { input, select } from './fields.js';
import { assist } from './assist.js';
import { receiptFill, transferFill } from './fill.js';
import { chosen } from './files.js';
import { rows } from './lists.js';
import { frequent, guessCategory, lastLike, lastWay, transferHints, remindDate, remindTexts } from './hints.js';

export { input, select };
const dlg = () => document.getElementById('sheet');
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---------- стопка листов ----------
// Виден только верхний лист. Нижние вынуты из страницы вместе с введённым: после возврата в них всё как было.
const levels = []; // { form, close, back, hold, scroll, complain, calm }
let above = false;
/** Открыть лист поверх текущего: после «Отмена», «Сохранить» и «Удалить» покажется прежний. Без over новый лист заменяет текущий. */
export const over = (open) => { above = true; try { return open(); } finally { above = false; } };
/** Закрыть верхний лист. */
export const shut = () => { const top = levels.at(-1); if (top) top.close(); else if (dlg().open) dlg().close(); };
/** Escape и нажатие мимо листа. Лист с кнопкой сохранения закрывают только его кнопки: случайное нажатие не должно стирать введённое. */
export const dismiss = () => { if (!levels.at(-1)?.hold) shut(); };

/**
 * Вставка файла из буфера и перетаскивание в окно: файл попадает в поле выбора на верхнем листе, дальше всё как при обычном выборе.
 * Брошенный мимо файл гасим всегда: иначе браузер открыл бы его вместо приложения и введённое пропало бы.
 */
export const watchFiles = (page) => {
  const field = () => { const form = levels.at(-1)?.form; return form?.querySelector('[type=submit]:disabled, .busy') ? null : form?.querySelector('input[type=file]'); };
  const lit = (on) => field()?.form.classList.toggle('drop', on);
  const put = (box, files) => {
    const { complain, calm } = levels.at(-1);
    calm();
    try {
      const all = new DataTransfer();
      for (const f of chosen(files, { accept: box.accept, multiple: box.multiple, had: [...box.files] })) all.items.add(f);
      box.files = all.files;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.scrollIntoView({ block: 'nearest' });
    } catch (e) { complain(e); }
  };
  page.addEventListener('paste', (e) => {
    const box = field(); const files = [...(e.clipboardData?.files ?? [])];
    // Из таблиц и писем текст копируется вместе с картинкой: в поле для текста нужен он
    if (!box || !files.length || (e.target.matches?.('input, textarea') && e.clipboardData.getData('text/plain'))) return;
    e.preventDefault();
    put(box, files.map((f) => (f.name === 'image.png' ? new File([f], 'Снимок экрана.png', { type: f.type }) : f)));
  });
  const drag = (run) => (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); run(e); } };
  page.addEventListener('dragover', drag((e) => { e.dataTransfer.dropEffect = field() ? 'copy' : 'none'; lit(true); }));
  page.addEventListener('dragleave', (e) => { if (!e.relatedTarget) lit(false); }); // ушли из окна, а не на соседний элемент
  page.addEventListener('drop', drag((e) => { lit(false); const box = field(); if (box && e.dataTransfer.files.length) put(box, [...e.dataTransfer.files]); }));
};

/**
 * Нижний лист с формой. onSave(values) бросает Error с текстом — он показывается в форме. false из onSave и onDelete оставляет лист открытым.
 * back() вызывается, когда закрылся лист, открытый поверх этого: список пересобирает себя, форма обновляет то, что могло измениться.
 */
export const sheet = ({ title, body, save = 'Сохранить', onSave, onDelete, sure = 'Точно удалить?', onInput, focus, back }) => {
  const d = dlg();
  if (!d.open) { levels.length = 0; d.replaceChildren(); }
  const form = Object.assign(document.createElement('form'), { method: 'dialog', noValidate: true });
  form.innerHTML = `<header><button type="button" class="link" data-close>Отмена</button><h2>${esc(title)}</h2>${onSave ? `<button type="submit" class="link strong">${save}</button>` : '<span></span>'}</header>
    <p class="err" role="alert" hidden></p>
    <div class="body">${body}${onDelete ? '<button type="button" class="btn danger" data-del>Удалить</button>' : ''}</div>`;
  const err = form.querySelector('.err');
  const pane = (f) => f.querySelector('.body');
  const close = () => {
    const i = levels.findIndex((l) => l.form === form);
    if (i < 0) return; // лист уже закрыт или заменён другим
    for (const l of levels.splice(i)) l.form.remove();
    const prev = levels.at(-1);
    if (!prev) { if (d.open) d.close(); return; }
    d.append(prev.form);
    prev.back?.();
    pane(levels.at(-1).form).scrollTop = prev.scroll;
  };
  const top = levels.at(-1);
  const complain = (e) => { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };
  const calm = () => { err.hidden = true; };
  const level = { form, close, back, hold: !!onSave, complain, calm };
  if (top && above) { top.scroll = pane(top.form).scrollTop; top.form.remove(); levels.push(level); } else { top?.form.remove(); levels.splice(-1, 1, level); }
  above = false;
  d.append(form);
  d.oncancel = (e) => { e.preventDefault(); dismiss(); };
  const values = () => Object.fromEntries(new FormData(form));
  form.querySelector('[data-close]').onclick = close;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (!onSave || btn.disabled) return;
    btn.disabled = true; calm();
    try { if ((await onSave(values(), form)) !== false) close(); } catch (x) { complain(x); } finally { btn.disabled = false; }
  };
  const del = form.querySelector('[data-del]');
  if (del) del.onclick = () => { if (del.dataset.sure) { if (onDelete() !== false) close(); } else { del.dataset.sure = '1'; del.textContent = typeof sure === 'function' ? sure() : sure; } };
  form.oninput = (e) => onInput?.(values(), form, e.target);
  // После ввода показываем число так, как приложение его поняло
  form.onchange = (e) => {
    if (e.target.matches('[data-num]')) { const v = D.parseNum(e.target.value); if (!Number.isNaN(v)) e.target.value = field(v); }
  };
  onInput?.(values(), form, null);
  if (!d.open) d.showModal();
  pane(form).scrollTop = 0;
  if (focus) form.querySelector(focus)?.focus();
  return { form, close, complain };
};

/**
 * Ожидание агента: экран закрыт, видно, что работа идёт и сколько уже прошло. run(signal) — сама работа.
 * Возвращает её результат или null, если нажали «Отменить»: запрос тогда обрывается, ответ уже не нужен.
 */
export const busy = async (form, what, run) => {
  const control = new AbortController();
  const under = [...form.children]; const last = document.activeElement;
  const cover = Object.assign(document.createElement('div'), { className: 'busy' });
  cover.innerHTML = `<i class="spin" aria-hidden="true"></i><p role="status"><b>${esc(what)}</b></p><p class="note">Прошло <span data-past>0:00</span>. Длинный документ может занять несколько минут. Не закрывай приложение.</p><button type="button" class="btn ghost" data-stop>Отменить</button>`;
  const stop = cover.querySelector('[data-stop]');
  const stopped = new Promise((done) => { stop.onclick = () => { control.abort(); done(null); }; });
  const start = performance.now();
  const timer = setInterval(() => { const s = Math.floor((performance.now() - start) / 1000); cover.querySelector('[data-past]').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
  for (const n of under) n.inert = true;
  form.append(cover); stop.focus();
  try { return await Promise.race([run(control.signal), stopped]); } finally {
    clearInterval(timer); cover.remove();
    for (const n of under) n.inert = false;
    last?.focus?.();
  }
};

// ---------- элементы ----------
/** Поле выбора файла. Подсказка о вставке видна только там, где есть мышь. */
export const fileInput = (label, name, attrs, hint = '') => input(label, name, '', `type="file" ${attrs}`, `${hint}<span class="desk">Можно перетащить файл в окно или вставить из буфера.</span>`);
export const chips = (label, name, opts, value, cls = '') => `<fieldset class="f"><legend>${label}</legend><div class="chips ${cls}">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${esc(v)}" ${v === value ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}</div></fieldset>`;
export const area = (label, name, value = '', attrs = '') => `<label class="f"><span>${label}</span><textarea name="${name}" ${attrs}>${esc(value)}</textarea></label>`;
export const check = (label, name, on, hint = '') => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
export const seg = (name, opts, value) => `<div class="seg" role="radiogroup">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
const NUM = 'inputmode="decimal" autocomplete="off" data-num';
const amountBox = (name, value, cur, label) => `<label class="big"><span>${label}</span><span class="line"><input name="${name}" value="${esc(value)}" ${NUM} placeholder="0"><b data-cur>${esc(cur)}</b></span></label>`;

const positive = (s, what = 'сумму') => { const v = D.parseNum(s); if (!(v > 0)) throw new Error(`Введи ${what} больше нуля`); return v; };
export const accOpts = (state) => D.accountGroups(state).flatMap((g) => g.accounts).map((a) => [a.id, a.name]);
/** Удалённый счёт остаётся в выборе только у операции, которая на нём записана. */
const withGone = (state, id) => (id && !D.get(state, id) ? [[id, 'Удалённый счёт']] : []);
const needAccount = (id) => { if (!id) throw new Error('Выбери счёт'); };
// Поля, которыми управляет форма. Остальные поля записи правка не трогает.
const TX_FORM = 'kind date accountId amount note category toAccountId toAmount route routeId loss fee feeCurrency feeAccountId exchangeId origin proof declarationIds withheld taxRates ruleId ruleDate inBudget adjust groupId'.split(' ');
const RULE_FORM = 'kind name amount currency accountId toAccountId freq interval start end from paused category delay loss index url note approx inBudget groupId'.split(' ');
/** Выбор группы. Групп ещё нет — поля нет: их заводят в «Плане» составным расходом. */
const groupSelect = (state, id) => (D.list(state, 'group').length ? select('Группа', 'groupId', [['', 'Без группы'], ...D.groupOptions(state)], D.get(state, id)?.id ?? '') : '');
export const showIf = (form, sel, on) => form.querySelectorAll(sel).forEach((n) => { n.hidden = !on; });

// ---------- повтор ----------
export const FREQ = [['month1', 'Каждый месяц'], ['budget', 'Понемногу весь месяц'], ['once', 'Один раз'], ['week1', 'Каждую неделю'], ['week2', 'Раз в 2 недели'], ['month2', 'Раз в 2 месяца'], ['month3', 'Раз в 3 месяца'], ['month6', 'Раз в полгода'], ['month12', 'Раз в год'], ['custom', 'Другой период']];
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
/** «Как часто» и свой период. Второе поле видно только при freq = custom, это делает форма. */
export const repeatInputs = (rep, fits) => `${select('Как часто', 'freq', FREQ.filter(([f]) => fits(f)), rep.freq)}
      <div class="two even" data-custom>${input('Раз в сколько', 'every', rep.every, 'inputmode="numeric" autocomplete="off" placeholder="4"')}${select('Период', 'unit', UNITS, rep.unit)}</div>`;
const REPEAT = [['', 'Не повторять'], ...FREQ.filter(([f]) => /\d$/.test(f))];
/**
 * Запись плана по операции. Начинается с даты самой операции, поэтому та подтверждает первое событие (ruleId + ruleDate).
 * Повторы, прошедшие до сегодня, в план не попадают: остаток на счёте их уже учитывает.
 */
export const repeatRule = (tx, freq, currency, today, id) => ({
  id, type: 'rule', kind: tx.kind, name: tx.note || tx.category || 'Доход', amount: tx.amount, currency, accountId: tx.accountId, ...schedule(freq), start: tx.date,
  ...(tx.category && { category: tx.category }), ...(tx.groupId && { groupId: tx.groupId }), ...(tx.date < today && { from: today }),
});
export const nextRepeat = (rule, today) => {
  const from = rule.start < today ? today : D.addDays(rule.start, 1);
  return D.occurrences(rule, from, D.addMonths(from, 13))[0];
};

// ---------- напоминания к записи ----------
/**
 * Кнопка «Добавить напоминание» и несделанные напоминания записи. link — к чему они относятся: { ruleId } или { txId }.
 * Без link запись ещё не сохранена: напоминания ждут здесь, и save() кладёт их вместе с ней.
 * about(values) — { item, date }: по ним предлагаются текст и день.
 */
const remindBlock = (app, link, about) => {
  let drafts = [];
  let form = null;
  const shown = () => (link ? D.remindersOf(app.state, link, app.today) : drafts.map((item) => ({ item, date: item.start })));
  const draw = () => {
    form.querySelector('[data-remind]').innerHTML = `${shown().map(({ item, date }) => `<button type="button" class="btn ghost" data-r-id="${esc(item.id)}">${dayYear(date)}: ${esc(item.name)}</button>`).join('')}<button type="button" class="btn ghost" data-r-id="">${shown().length ? 'Ещё напоминание' : 'Добавить напоминание'}</button>`;
  };
  const keep = link ? undefined : (id, next) => { drafts = [...drafts.filter((r) => r.id !== id), ...(next ? [next] : [])].sort((a, b) => a.start.localeCompare(b.start)); };
  return {
    html: '<div data-remind></div>',
    draw,
    start: (f) => {
      form = f; draw();
      form.querySelector('[data-remind]').onclick = (e) => {
        const id = e.target.closest('button')?.dataset.rId;
        if (id === undefined) return;
        const { item, date } = about(Object.fromEntries(new FormData(form)));
        app.remind({ item: shown().find((x) => x.item.id === id)?.item, about: { link, date, texts: remindTexts(item) }, keep });
      };
    },
    save: (state, to) => drafts.reduce((s, r) => D.put(s, { ...r, ...to }), state),
  };
};
const KEPT = 'Точно удалить? Напоминания останутся';

// ---------- оплата через обмен ----------
const NEW = 'new'; // счёт наличных, которого ещё нет: появится вместе с операцией
const rateText = (v) => (v > 0 ? String(Number(v.toPrecision(7))).replace('.', ',') : '');
/**
 * Блок «Сначала обменял» в форме расхода: откуда, сколько отдал, курс, сколько получил. Меняешь одно число, остальные пересчитываются.
 * linked — уже записанный обмен этой операции, sample — обмен прошлой оплаты: из него берутся только счёт и способ, но не курс.
 */
const exchangeBlock = (state, { linked, sample, cur, nameOf }) => {
  const rates = D.ratesOf(state);
  const accounts = D.list(state, 'account');
  const past = D.list(state, 'tx').sort((a, b) => b.updatedAt - a.updatedAt).map((t) => D.exchangeOf(state, t)).find((x) => x && D.get(state, x.accountId));
  const like = linked ?? sample ?? past;
  const from = like?.accountId ?? (accounts.length === 1 ? accounts[0].id : undefined);
  const names = [...new Set([...D.routeNames(state), ...(linked?.route ? [linked.route] : [])])];
  const x = linked ? { sent: linked.amount, got: linked.toAmount, rate: linked.toAmount / linked.amount } : { sent: NaN, got: NaN, rate: NaN };
  const typed = new Set(linked ? ['sent', 'got'] : []);
  let pair = null;
  const html = `<div data-x>${check('Сначала обменял', 'via', linked || sample, 'P2P, обменник или снятие. Запишутся обмен и оплата, сдача останется на счёте.')}
    <div data-xf>${chips('Обменял со счёта', 'exFrom', [...accOpts(state), ...withGone(state, linked?.accountId)], from)}
      <div class="two even">${input('<i data-l="sent"></i>', 'exSent', '', 'inputmode="decimal" autocomplete="off" placeholder="0"')}${input('<i data-l="rate"></i>', 'exRate', '', 'inputmode="decimal" autocomplete="off" placeholder="0"')}</div>
      ${input('<i data-l="got"></i>', 'exGot', '', 'inputmode="decimal" autocomplete="off" placeholder="0"')}
      <p class="note" data-xnote></p>
      ${select('Как менял', 'exRoute', names.map((n) => [n, n]), like?.route ?? names.find((n) => n === 'Обмен') ?? names[0])}</div></div>`;

  const update = (v, form, target) => {
    const a = cur(v.exFrom); const b = cur(v.accountId);
    const next = `${a}|${b}`;
    if (pair !== null && pair !== next) { // другая валюта: прежние числа к ней не относятся
      const [a0, b0] = pair.split('|');
      if (a0 !== a) { typed.delete('sent'); x.sent = NaN; }
      if (b0 !== b) { typed.delete('got'); x.got = NaN; }
      x.rate = NaN;
    }
    if (a && a === b && !(x.rate > 0)) x.rate = 1;
    pair = next;
    const flip = D.flipped(a, b, rates);
    const key = { exSent: 'sent', exRate: 'rate', exGot: 'got' }[target?.name];
    if (key) {
      const n = D.parseNum(target.value, { thousands: key !== 'rate' });
      x[key] = key === 'rate' && flip ? 1 / n : n;
      if (n > 0) typed.add(key); else typed.delete(key);
      if (key === 'rate' && typed.has('sent')) typed.delete('got');
    }
    const pay = D.parseNum(v.amount);
    if (target || !linked) {
      const next = D.solveExchange({ ...x, pay }, key ?? 'pay', [...typed]);
      for (const k of ['sent', 'got']) x[k] = k === key || typed.has(k) ? next[k] : tidy(next[k]);
      x.rate = next.rate;
    }
    const put = (name, text) => { if (target?.name !== name) form.elements[name].value = text; };
    put('exSent', field(x.sent)); put('exGot', field(x.got)); put('exRate', rateText(flip ? 1 / x.rate : x.rate));
    const fair = a && b ? D.convert(1, a, b, rates) : null;
    form.elements.exRate.placeholder = fair ? rateText(flip ? 1 / fair : fair) : '0';
    const label = (k, text) => { form.querySelector(`[data-l=${k}]`).textContent = text; };
    label('sent', a ? `Отдал, ${a}` : 'Отдал'); label('got', b ? `Получил, ${b}` : 'Получил');
    label('rate', a && b ? `Курс, ${flip ? `${a} за 1 ${b}` : `${b} за 1 ${a}`}` : 'Курс');
    const parts = [];
    if (x.sent > 0 && x.got > 0 && a && b) {
      const loss = D.transferLoss(x.sent, a, x.got, b, rates);
      if (loss !== null && Math.abs(loss) >= 0.05) parts.push(loss > 0 ? `Потери ${pct(loss)}.` : `Выгоднее курса на ${pct(-loss)}.`);
      const rest = x.got - pay;
      if (rest > 0.005) parts.push(`Сдача ${num(rest)} ${b} останется на счёте «${nameOf(v.accountId)}».`);
      if (rest < -0.005) parts.push(`Ещё ${num(-rest)} ${b} спишется с остатка счёта «${nameOf(v.accountId)}».`);
    }
    form.querySelector('[data-xnote]').textContent = parts.join(' ');
  };

  /** Запись перевода для этой оплаты. */
  const read = (v, accountId) => {
    if (!v.exFrom) throw new Error('Выбери, с какого счёта обменял');
    if (v.exFrom === v.accountId) throw new Error('Обмен: выбери два разных счёта');
    const { sent, got } = x;
    if (!(sent > 0 && got > 0)) throw new Error('Обмен: укажи курс или сколько отдал и получил');
    const cut = (n) => Math.round(n * 1e8) / 1e8;
    const [amount, toAmount] = [cut(sent), cut(got)];
    if (!(amount > 0 && toAmount > 0)) throw new Error('Обмен: сумма слишком маленькая');
    return D.exchangeTx(state, linked, { id: uid(), date: v.date, accountId: v.exFrom, toAccountId: accountId, toCurrency: cur(v.accountId), amount, toAmount, route: v.exRoute });
  };
  return { html, update, read };
};

// ---------- операция ----------
/** due — сумма по плану { amount, currency }: пока её не поправили, она пересчитывается в валюту выбранного счёта. sample — обмен прошлой такой оплаты. */
export const txForm = (app, { tx, kind = 'expense', preset, due, sample } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return accountForm(app);
  const recent = D.list(state, 'tx').sort((a, b) => b.updatedAt - a.updatedAt);
  const lastOf = (k) => recent.find((t) => t.kind === k && !t.adjust && D.get(state, t.accountId));
  const t = tx ?? { kind, date: app.today, ...preset };
  const last = lastOf(t.kind);
  const from = t.accountId ?? (due ? undefined : last?.accountId ?? accounts[0].id);
  const to = t.toAccountId ?? (last?.toAccountId !== from ? last?.toAccountId : null) ?? accounts.find((a) => a.id !== from)?.id;
  // Частые категории первыми: быстрее попасть пальцем
  const freq = recent.slice(0, 200).reduce((m, x) => { if (x.category) m[x.category] = (m[x.category] || 0) + 1; return m; }, {});
  const cats = [...new Set([...D.categories(state), ...(t.category ? [t.category] : [])])].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
  const kinds = [['expense', 'Расход'], ['transfer', 'Перевод'], ['income', 'Доход']].filter(([k]) => k !== 'transfer' || t.kind === k || accounts.length > 1);
  const rates = D.ratesOf(state);
  const canRepeat = !tx && !t.ruleId; // у события плана повтор уже есть
  const linked = D.exchangeOf(state, tx);
  // Платил наличными впервые: счёт наличных можно завести прямо здесь
  const cash = due && accounts.find((a) => a.currency === due.currency && (D.isCash(state, a) || /налич/i.test(a.name)));
  const purse = D.list(state, 'service').find((x) => x.kind === 'cash') ?? { id: uid(), type: 'service', name: 'Наличные', kind: 'cash' };
  const newCash = due && t.kind === 'expense' && !cash ? { id: uid(), name: D.bankAccountName(purse.name, due.currency), currency: due.currency, opening: 0 } : null;
  const cur = (id) => (id === NEW ? newCash?.currency : D.get(state, id)?.currency) ?? '';
  const exchange = exchangeBlock(state, { linked, sample, cur, nameOf: (id) => (id === NEW ? newCash.name : D.get(state, id)?.name ?? 'удалённый счёт') });
  let amountTouched = !due;
  // Подсказки только для новой записи: у старой всё уже выбрано владельцем
  const usual = tx || t.ruleId ? [] : ['expense', 'income'].flatMap((k) => frequent(state, k, app.today));
  const notes = tx ? [] : [...new Set(recent.filter((x) => x.note && !x.docId).map((x) => x.note))].slice(0, 50);
  // Будущее уходит в план. Строка выписки остаётся операцией: её дату дал банк
  const ahead = (v) => v.date > app.today && !tx?.docId;
  const chosen = { category: !!t.category, route: !!t.route, toAmount: !!t.toAmount, groupId: !!t.groupId };
  let hints = null;
  const setChip = (form, name, value) => { for (const el of form.querySelectorAll(`[name=${name}]`)) el.checked = el.value === value; };
  // Откуда списана отдельная комиссия: '' — счёт отправки, 'a:id' — другой счёт, 'c:SOL' — счёт неизвестен
  const feeFrom = t.feeAccountId ? `a:${t.feeAccountId}` : t.feeCurrency && t.feeCurrency !== cur(t.accountId) ? `c:${t.feeCurrency}` : '';
  const feeText = t.fee ? String(t.fee).replace('.', ',') : '';
  const feeOpts = [['', 'Со счёта отправки'], ...accounts.map((a) => [`a:${a.id}`, `${a.name}, ${a.currency}`]), ...(t.feeAccountId && !cur(t.feeAccountId) ? [[feeFrom, 'Удалённый счёт']] : []),
    ...[...new Set([...D.currencies(state), ...recent.map((x) => x.feeCurrency), t.feeCurrency].filter(Boolean))].map((c) => [`c:${c}`, `${c}, счёт не указан`])];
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
  // Курсы для деклараций: поле на каждую валюту, в которой их подают. Число без правки не округляем
  const exact = (x) => (x ? String(x).replace('.', ',') : '');
  const fxCurs = [...new Set(laws.map((l) => l.currency).filter(Boolean))];
  const fxOn = (v, c) => c !== cur(v.accountId) && laws.some((l, i) => l.currency === c && v[`law${i}`]);
  const readNum = (s, was, what) => {
    if (s === exact(was)) return was;
    const x = s.trim() ? D.parseNum(s, { thousands: false }) : 0;
    if (!(x >= 0)) throw new Error(`${what}: введи число`);
    return x || undefined;
  };
  const ofRule = t.ruleId && D.get(state, t.ruleId);
  const groupOf = D.grouper(state);
  const ruled = !D.get(state, t.groupId) && D.groupName(state, ofRule?.groupId); // группа приходит из записи плана
  const remind = remindBlock(app, ofRule ? { ruleId: ofRule.id } : tx ? { txId: tx.id } : null, (v) => ({
    item: { kind: v.kind, category: v.category, freq: v.repeat ? 'month' : 'once' },
    // Без повтора «в следующий раз» — через месяц
    date: remindDate(ofRule || { ...schedule(v.repeat || 'month1'), start: v.date }, app.today, true),
  }));
  const helper = assist(app, {
    item: tx, kind: () => ({ income: 'received', transfer: 'transfer' })[s.form.elements.kind.value] ?? 'paid',
    // По виду прочитанного, а не формы: вид записи после чтения могли сменить
    receipt: (plan, v, o) => (plan && 'sent' in plan ? transferFill(plan, v, { ...o, state, own: !!t.accountId }) : receiptFill(plan, v, { ...o, currency: cur(v.accountId), rates })),
    onFill: (key, form) => {
      if (key === 'price') amountTouched = true;
      if (key === 'got') chosen.toAmount = true;
      if (key === 'way') chosen.route = true;
      if (key === 'fee') { form.elements.feeFrom.value = ''; form.elements.fee.closest('details').open = true; }
      if (['from', 'to'].includes(key) && !chosen.route) { const way = lastWay(state, form.elements.accountId.value, form.elements.toAccountId.value); if (way) setChip(form, 'route', way); }
      if (key === 'note' && !tx && form.elements.kind.value === 'expense' && !chosen.category) setChip(form, 'category', lastLike(state, 'expense', form.elements.note.value)?.category);
    },
  });
  const calc = (v) => {
    const sent = D.parseNum(v.amount);
    const known = cur(v.accountId) && cur(v.toAccountId); // у удалённого счёта валюта неизвестна
    const fair = sent > 0 && known ? D.convert(sent, cur(v.accountId), cur(v.toAccountId), rates) : null;
    return { sent, fair, got: v.toAmount?.trim() ? D.parseNum(v.toAmount) : fair };
  };

  const title = tx ? 'Операция' : 'Новая операция';
  const s = sheet({
    title, back: () => remind.draw(),
    focus: tx || t.amount ? null : '[name=amount]',
    body: `${seg('kind', kinds, t.kind)}
      ${amountBox('amount', field(t.amount), '', 'Сумма')}
      ${helper.html}
      ${usual.length ? `<fieldset class="f" data-usual><legend>Как раньше</legend><div class="chips">${usual.map((x, i) => `<button type="button" data-like="${i}" data-kind="${x.kind}">${esc(x.note)}</button>`).join('')}</div></fieldset>` : ''}
      ${chips('Счёт', 'accountId', [...accOpts(state), ...withGone(state, tx?.accountId), ...(newCash ? [[NEW, `${newCash.name}, новый счёт`]] : [])], from)}
      <div data-t>${chips('На счёт', 'toAccountId', [...accOpts(state), ...withGone(state, tx?.toAccountId)], to)}
        ${amountBox('toAmount', field(t.toAmount), '', 'Пришло')}
        <div data-rate>${input('<i data-ratename>Курс</i>', 'rate', '', 'inputmode="decimal" autocomplete="off" placeholder="0"')}<p class="note" data-fair></p></div><p class="note" data-loss></p>
        ${chips('Как переводил', 'route', [...new Set([...D.routeNames(state), ...(t.route ? [t.route] : [])])].map((r) => [r, r]), t.route ?? lastWay(state, from, to) ?? (last?.kind === 'transfer' ? last.route : undefined))}
        <p class="note" data-tariff></p><div class="chips hints" data-hints></div>
        <details class="more" ${t.fee ? 'open' : ''}><summary>Комиссия отдельно</summary>
          ${input('Сумма комиссии', 'fee', feeText, 'inputmode="decimal" autocomplete="off" placeholder="0"')}${select('Откуда списана', 'feeFrom', feeOpts, feeFrom)}
          <p class="note">Если банк или сеть списали её сверх отправленной суммы.</p></details>
        ${tx?.kind === 'transfer' ? '<button type="button" class="btn ghost" data-money>Откуда эти деньги</button>' : ''}</div>
      <div data-i><details class="more" ${t.origin || t.proof || t.declarationIds?.length ? 'open' : ''}><summary>Происхождение и декларации</summary>
        ${select('Происхождение', 'origin', [['', 'Не указано'], ...Object.entries(TYPES.tx.fields.origin.options)], t.origin ?? '')}
        ${input('Подтверждение', 'proof', t.proof, 'maxlength="200" autocomplete="off" placeholder="Договор, папка на диске"', 'Где лежит документ.')}
        ${laws.map((l, i) => check(esc(`Входит в «${l.name}»`), `law${i}`, t.declarationIds?.includes(l.id))).join('') || '<p class="note">Виды деклараций добавляются в настройках, в разделе «Справочники».</p>'}
        ${fxCurs.map((c) => `<div data-fx="${esc(c)}"><label class="f"><span data-fxname>Курс</span><input name="fx_${esc(c)}" value="${esc(exact(t.taxRates?.[c]))}" inputmode="decimal" autocomplete="off" placeholder="0"><small>Официальный курс на дату дохода, по правилам страны.</small></label></div>`).join('')}
        ${input('Удержанный налог', 'withheld', exact(t.withheld), 'inputmode="decimal" autocomplete="off" placeholder="0"', 'Если налог вычли до зачисления. В сумму операции он не входит.')}</details></div>
      ${tx?.adjust ? `<div data-adjust>${check('Это выравнивание', 'adjust', true, 'Разница после правки остатка. Сними отметку, если это обычная операция. Остаток счёта от этого не изменится.')}</div>` : ''}
      ${exchange.html}
      <div data-e>${chips('Категория', 'category', cats.map((c) => [c, c]), t.category)}</div>
      <div data-group>${ruled ? `<p class="note">Группа: ${esc(ruled)}. Меняется в записи плана.</p>` : groupSelect(state, t.groupId)}</div>
      ${input('Дата', 'date', t.date, 'type="date" required')}<p class="note" data-ahead></p>
      ${canRepeat ? `<div data-r>${select('Повторять', 'repeat', REPEAT, '')}<p class="note" data-next></p></div>` : ''}
      ${input('Заметка', 'note', t.note, 'maxlength="120" autocomplete="off" list="notes"')}<datalist id="notes">${notes.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      ${remind.html}`,
    onInput: (v, form, target) => {
      helper.touch(target?.name);
      if (target?.name in chosen) chosen[target.name] = !!target.value;
      if (usual.length) {
        for (const b of form.querySelectorAll('[data-like]')) b.hidden = b.dataset.kind !== v.kind;
        showIf(form, '[data-usual]', usual.some((x) => x.kind === v.kind));
      }
      if (!tx && target?.name === 'note' && v.kind === 'expense' && !chosen.category) { const like = lastLike(state, 'expense', v.note); setChip(form, 'category', like?.category); v.category = like?.category; if (form.elements.groupId && !chosen.groupId) form.elements.groupId.value = D.get(state, like?.groupId)?.id ?? ''; }
      showIf(form, '[data-group]', v.kind !== 'transfer');
      // Без выбора трата войдёт в группу бюджета своей категории: пишем об этом прямо в списке
      const auto = form.elements.groupId && D.groupName(state, groupOf({ type: 'tx', kind: v.kind, date: v.date, category: v.category || 'Другое', ruleId: t.ruleId, inBudget: t.inBudget }));
      if (form.elements.groupId) form.elements.groupId.options[0].textContent = auto ? `По бюджету: ${auto}` : 'Без группы';
      if (!tx && !chosen.route && ['accountId', 'toAccountId'].includes(target?.name)) {
        const way = lastWay(state, v.accountId, v.toAccountId);
        if (way) { setChip(form, 'route', way); v.route = way; }
      }
      const later = ahead(v);
      form.querySelector('[type=submit]').textContent = later ? 'Запланировать' : 'Сохранить';
      form.querySelector('header h2').textContent = later ? 'В план' : title;
      form.querySelector('[data-ahead]').textContent = !later ? '' : `Этот день ещё не наступил, поэтому запись уйдёт в план. ${v.kind === 'income' ? 'Когда деньги придут' : v.kind === 'transfer' ? 'Когда переведёшь' : 'Когда оплатишь'}, отметь её галочкой.${v.kind === 'expense' && !v.repeat && !t.ruleId && D.hasBudget(state, v.category || 'Другое', v.date) ? ` Сумма войдёт в бюджет «${v.category || 'Другое'}».` : ''}`;
      const via = v.kind === 'expense' && !!v.via && !later; // обмен записывается, когда он уже был
      showIf(form, '[data-x]', v.kind === 'expense' && !later); showIf(form, '[data-xf]', via);
      const pickAccount = (id) => { for (const el of form.querySelectorAll('[name=accountId]')) el.checked = el.value === id; v.accountId = id; };
      if (newCash) {
        form.querySelector(`[name=accountId][value=${NEW}]`).closest('label').hidden = !via;
        if (target?.name === 'via' && via && cur(v.accountId) !== due.currency) pickAccount(NEW);
        if (!via && v.accountId === NEW) pickAccount(undefined);
      } else if (cash && target?.name === 'via' && via && cur(v.accountId) !== due.currency) pickAccount(cash.id);
      if (target?.name === 'amount') amountTouched = true;
      if (!amountTouched && ['accountId', 'via'].includes(target?.name)) {
        const sum = D.convert(due.amount, due.currency, cur(v.accountId) || due.currency, rates);
        v.amount = form.elements.amount.value = sum === null ? '' : field(tidy(sum));
      }
      // Другая пара валют: вписанный курс к ней не относится
      if (chosen.toAmount === 'rate' && ['accountId', 'toAccountId'].includes(target?.name)) { chosen.toAmount = false; form.elements.rate.value = form.elements.toAmount.value = ''; }
      if (['accountId', 'toAccountId'].includes(target?.name)) { helper.reprice(form); for (const k of ['amount', 'toAmount', 'fee', 'feeFrom']) v[k] = form.elements[k].value; }
      if (via) exchange.update(v, form, target);
      showIf(form, '[data-t]', v.kind === 'transfer'); showIf(form, '[data-i]', v.kind === 'income' && !v.adjust);
      if (tx?.adjust) showIf(form, '[data-adjust]', v.kind !== 'transfer');
      showIf(form, '[data-e]', v.kind === 'expense');
      const legend = form.querySelector('[name=accountId]').closest('fieldset').querySelector('legend');
      legend.textContent = { expense: via ? 'Оплатил со счёта' : 'Со счёта', transfer: 'Со счёта', income: 'На счёт' }[v.kind];
      form.querySelector('[name=amount]').closest('.big').querySelector('span').textContent = v.kind === 'transfer' ? 'Отправлено' : 'Сумма';
      const [c1, c2] = form.querySelectorAll('[data-cur]');
      c1.textContent = cur(v.accountId) || (due?.currency ?? ''); c2.textContent = cur(v.toAccountId);
      if (canRepeat) {
        showIf(form, '[data-r]', v.kind !== 'transfer');
        const next = v.repeat && v.date ? nextRepeat({ ...schedule(v.repeat), start: v.date }, app.today) : null;
        form.querySelector('[data-next]').textContent = next ? `Следующий раз ${dayYear(next)}. Изменить или остановить можно в «Плане».` : '';
      }
      for (const box of form.querySelectorAll('[data-fx]')) { box.hidden = !fxOn(v, box.dataset.fx); box.querySelector('[data-fxname]').textContent = `Курс: сколько ${box.dataset.fx} за 1 ${cur(v.accountId)}`; }
      if (v.kind !== 'transfer') return;
      hints = transferHints(state, { ...v, amount: D.parseNum(v.amount), date: v.date });
      // Подставленное число следит за суммой, пока его не поправили руками
      if (chosen.toAmount === 'hint') v.toAmount = form.elements.toAmount.value = hints.got ? field(tidy(hints.got.value)) : '';
      const [a, b] = [cur(v.accountId), cur(v.toAccountId)];
      const flip = D.flipped(a, b, rates);
      const turned = (x) => (flip ? 1 / x : x); // курс в поле всегда в удобном направлении
      if (target?.name === 'rate') {
        chosen.toAmount = v.rate.trim() ? 'rate' : false;
        if (!chosen.toAmount) v.toAmount = form.elements.toAmount.value = '';
      }
      if (chosen.toAmount === 'rate' && D.parseNum(v.amount) > 0) {
        const { got } = D.solveExchange({ sent: D.parseNum(v.amount), rate: turned(D.parseNum(v.rate, { thousands: false })) }, 'rate', ['sent']);
        v.toAmount = form.elements.toAmount.value = got > 0 ? field(tidy(got)) : '';
      }
      const { sent, fair, got } = calc(v);
      showIf(form, '[data-rate]', a && b && a !== b);
      if (chosen.toAmount !== 'rate') form.elements.rate.value = v.toAmount?.trim() && sent > 0 && got > 0 ? rateText(turned(got / sent)) : '';
      const market = D.dealRate(1, a, D.convert(1, a, b, rates), b, rates);
      form.elements.rate.placeholder = market ? rateText(market.rate) : '0';
      form.querySelector('[data-ratename]').textContent = `Курс, ${flip ? `${a} за 1 ${b}` : `${b} за 1 ${a}`}`;
      form.querySelector('[data-fair]').textContent = market ? `По курсу приложения ${rateLine(market)}.` : '';
      form.querySelector('[name=toAmount]').placeholder = fair ? field(tidy(fair)) : '0';
      const { tariff } = hints;
      form.querySelector('[data-tariff]').innerHTML = tariff ? `По тарифу ${tariff.full ? 'около' : 'не меньше'} ${pct(tariff.pct)}, это ${about(tariff.lost, cur(v.accountId))}`
        : !tx && hints.got ? `В прошлые разы ${hints.got.pct >= 0 ? `терялось около ${pct(hints.got.pct)}` : `выходило выгоднее курса на ${pct(-hints.got.pct)}`}` : '';
      form.querySelector('[data-hints]').innerHTML = tx ? '' : [
        !v.toAmount?.trim() && hints.got && `<button type="button" data-got>Вписать: придёт ${esc(num(hints.got.value))} ${esc(cur(v.toAccountId))}</button>`,
        ...(v.fee.trim() ? [] : hints.fees.map((x, i) => `<button type="button" data-fee="${i}">Вписать комиссию ${esc(fine(tidy(x.fee)))} ${esc(x.currency)}<small>${x.term ? `Условия счёта${x.term.text ? `: ${esc(x.term.text)}` : ''}` : 'Как в прошлый раз'}</small></button>`)),
      ].filter(Boolean).join('');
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
      const later = ahead(v);
      if (later && D.isApprox(ofRule)) throw new Error('Эта трата уже в плане как примерная. Запиши её, когда оплатишь');
      needAccount(v.accountId);
      if (v.kind === 'transfer') needAccount(v.toAccountId);
      const amount = positive(v.amount);
      const added = v.accountId === NEW;
      const accountId = added ? newCash.id : v.accountId;
      const next = { ...carry(tx, TX_FORM, v.kind), id: tx?.id ?? uid(), type: 'tx', kind: v.kind, date: v.date, accountId, amount };
      const swap = v.kind === 'expense' && v.via && !later ? exchange.read(v, accountId) : null;
      if (swap) next.exchangeId = swap.id;
      if (v.note.trim()) next.note = v.note.trim();
      if (t.ruleId) { next.ruleId = t.ruleId; next.ruleDate = t.ruleDate; }
      if (v.adjust && v.kind !== 'transfer') next.adjust = true;
      if (v.kind === 'expense') next.category = v.category || (next.adjust ? D.ADJUST : 'Другое');
      if (tx?.adjust && !next.adjust && next.category === D.ADJUST) throw new Error('Выбери категорию этого расхода');
      if (v.kind === 'expense' && t.inBudget) next.inBudget = true;
      if (v.kind !== 'transfer' && v.groupId) next.groupId = v.groupId;
      if (v.kind === 'income') {
        if (v.origin) next.origin = v.origin;
        if (v.proof.trim()) next.proof = v.proof.trim();
        const ids = [...(t.declarationIds ?? []).filter((id) => !laws.some((l) => l.id === id)), ...laws.filter((_, i) => v[`law${i}`]).map((l) => l.id)];
        if (ids.length) next.declarationIds = ids;
        const withheld = v.withheld === exact(t.withheld) ? t.withheld : v.withheld.trim() ? D.parseNum(v.withheld) : 0;
        if (withheld !== undefined && !(withheld >= 0)) throw new Error('Удержанный налог: введи число');
        if (withheld) next.withheld = withheld;
        const fx = { ...t.taxRates };
        for (const c of fxCurs) { const x = readNum(v[`fx_${c}`], t.taxRates?.[c], `Курс ${c}`); if (x) fx[c] = x; else delete fx[c]; }
        if (Object.keys(fx).length) next.taxRates = fx;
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
      const rule = v.repeat && v.kind !== 'transfer' ? repeatRule(next, v.repeat, cur(v.accountId), app.today, uid()) : null;
      if (rule && later) Object.assign(rule, D.draftOf(next, ['origin', 'declarationIds']));
      else if (rule) { Object.assign(next, { ruleId: rule.id, ruleDate: next.date }); delete next.groupId; }
      const link = rule ? { ruleId: rule.id } : later ? { ruleId: D.planId(state, next) } : { txId: next.id };
      // Отметку «Сначала обменял» сняли — обмена не было, его запись убираем
      const unused = linked && v.kind === 'expense' && !swap && !later;
      app.commit((x) => {
        let out = unused ? D.remove(x, linked.id) : x;
        if (added) out = D.saveBank(out, { service: purse, add: [newCash] });
        out = later && !rule ? D.toPlan(out, next) : [swap, rule, later ? null : next].filter(Boolean).reduce((y, i) => D.put(y, i), out);
        return remind.save(out, link);
      },
        later ? `Запланировано на ${day(next.date)}` : rule ? 'Записано, повтор добавлен в план' : swap ? 'Записаны обмен и оплата' : 'Записано');
      // У операции с повтором документ относится к самой записи плана: условия нужны и в следующий раз
      const reviews = helper.reviews(link);
      if (!reviews.length) return true;
      app.reviewAll(reviews);
      return false;
    },
    onDelete: tx && (() => app.commit((s) => D.removeTx(s, tx.id), 'Удалено')),
    sure: linked ? 'Точно удалить? Обмен тоже удалится' : tx && D.papersOf(state, tx.id).length ? 'Точно удалить? Удалятся и её документы' : tx && D.remindersOf(state, { txId: tx.id }, app.today).length ? KEPT : undefined,
  });
  remind.start(s.form);
  helper.bind(s.form);
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-like],[data-got],[data-fee]');
    if (!b) return;
    const { form } = s; const el = form.elements;
    if (b.dataset.like) {
      const like = usual[b.dataset.like];
      el.note.value = like.note;
      if (like.category) { setChip(form, 'category', like.category); chosen.category = true; }
      if (el.groupId) { el.groupId.value = D.get(state, like.groupId)?.id ?? ''; chosen.groupId = true; }
      if (cur(like.accountId)) setChip(form, 'accountId', like.accountId);
    } else if (b.dataset.fee) {
      const x = hints.fees[b.dataset.fee];
      el.fee.value = String(tidy(x.fee)).replace('.', ',');
      el.feeFrom.value = x.accountId ? `a:${x.accountId}` : x.currency === cur(form.querySelector('[name=accountId]:checked')?.value) ? '' : `c:${x.currency}`;
      el.fee.closest('details').open = true;
    } else chosen.toAmount = 'hint';
    form.dispatchEvent(new Event('input'));
  });
  const origin = s.form.querySelector('[data-money]');
  if (origin) origin.onclick = () => app.money({ tx });
};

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
export const ruleForm = (app, { rule, kind = 'expense', preset } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return accountForm(app);
  const r = rule ?? { kind, freq: 'month', interval: 1, start: app.today, ...preset };
  if (!rule && r.kind === 'transfer' && accounts.length < 2) return app.toast('Для перевода нужны два счёта');
  const accountId = (rule && D.paidLater(rule)) || (!rule && r.approx) ? '' : r.accountId ?? accounts.find((a) => a.id !== r.toAccountId).id;
  const toId = r.toAccountId ?? accounts.find((a) => a.id !== accountId)?.id;
  const currency = r.currency ?? D.get(state, accountId)?.currency ?? 'USD';
  const names = { income: 'Доход', expense: 'Расход', transfer: 'Перевод' };
  const sub = D.isSubscription(r);
  const rough = D.isApprox(r);
  const cats = [...new Set([...D.categories(state), ...(r.category ? [r.category] : [])])];
  let curTouched = !!r.currency;
  let catTouched = !!r.category;
  const helper = r.kind === 'transfer' ? null : assist(app, { item: rule, kind: () => r.kind, once: !sub, repeat: repeatFields });
  const remind = remindBlock(app, rule ? { ruleId: rule.id } : null, (v) => {
    let rep = { freq: 'once' };
    try { rep = readRepeat(v); } catch { /* свой период ещё не введён */ }
    return { item: { kind: r.kind, category: v.category, ...rep }, date: remindDate({ ...rep, start: v.start }, app.today) };
  });
  const s = sheet({
    back: () => remind.draw(),
    title: sub ? (rule ? 'Подписка' : 'Новая подписка') : rough ? 'Примерная трата' : rule ? names[r.kind] : `${names[r.kind]} в план`,
    focus: rule || r.name ? null : '[name=name]',
    body: `${input('Название', 'name', r.name, `required maxlength="60" autocomplete="off" placeholder="${{ income: 'Зарплата, контракт', expense: sub ? 'Музыка, облако, связь' : rough ? 'Подарки, день рождения, отпуск' : 'Аренда, школа, еда', transfer: 'Пополнение счёта' }[r.kind]}"`)}
      ${helper?.html ?? ''}
      <div class="two">${input('Сумма', 'amount', field(r.amount), `${NUM} placeholder="0"`)}${select('Валюта', 'currency', D.currencies(state).map((c) => [c, c]), currency)}</div>
      ${r.kind === 'expense' ? `<div data-approx>${check('Сумма примерная', 'approx', r.approx, 'Войдёт в прогноз с пометкой ≈. Трат по ней можно записать несколько, пока не закроешь.')}</div>` : ''}
      ${r.kind === 'expense' ? `<div data-inbudget>${check('Входит в бюджет категории', 'inBudget', r.inBudget, 'Бюджет уменьшится на эту сумму. Без отметки трата считается сверх него.')}</div>` : ''}
      ${chips(r.kind === 'income' ? 'На счёт' : 'Со счёта', 'accountId', [...accOpts(state), ...(r.kind === 'expense' ? [['', 'Решу при оплате']] : [])], accountId)}
      <p class="note" data-later>В прогнозе сумма уменьшит общий остаток. Счёт выберешь, когда отметишь оплату.</p>
      ${r.kind === 'transfer' ? chips('На счёт', 'toAccountId', accOpts(state), toId) : ''}
      ${r.kind === 'expense' ? select('Категория', 'category', cats.map((c) => [c, c]), r.category ?? (cats.includes('Другое') ? 'Другое' : cats[0])) : ''}
      ${r.kind === 'transfer' ? '' : groupSelect(state, r.groupId)}
      ${repeatInputs(repeatFields(r), (f) => (sub ? f !== 'budget' && f !== 'once' : f !== 'budget' || r.kind === 'expense'))}
      <p class="note" data-budget>Для трат без точной даты, например еды. Записанные расходы этой категории уменьшают остаток на месяц.</p>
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
      helper?.touch(target?.name);
      showIf(form, '[data-budget]', v.freq === 'budget');
      showIf(form, '[data-later]', v.accountId === '');
      showIf(form, '[data-custom]', v.freq === 'custom');
      form.querySelector('[data-start]').textContent = v.freq === 'once' ? 'Дата' : v.freq === 'budget' ? 'Считать с' : 'Ближайшая дата';
      if (target?.name === 'currency') curTouched = true;
      if (target?.name === 'category') catTouched = true;
      if (target?.name === 'name' && r.kind === 'expense' && !catTouched) {
        const hit = guessCategory(state, v.name, cats);
        if (hit) form.elements.category.value = hit;
      }
      showIf(form, '[data-approx]', D.canApprox({ ...rule, kind: r.kind, freq: ['once', 'budget'].includes(v.freq) ? v.freq : 'month', category: v.category }));
      showIf(form, '[data-inbudget]', r.kind === 'expense' && v.freq === 'once' && (r.inBudget || D.hasBudget(state, form.elements.category.value, v.start)));
      if (r.kind === 'expense') showIf(form, '[data-url]', !!r.url || !!v.url || target?.name === 'url' || form.elements.category.value === D.SUBSCRIPTIONS);
      if (target?.name === 'accountId' && v.accountId && !curTouched && !helper?.has('currency')) form.elements.currency.value = D.get(state, v.accountId).currency;
    },
    onSave: (v) => {
      const name = v.name.trim();
      if (!name) throw new Error('Дай название');
      if (!v.start) throw new Error('Укажи дату');
      if (v.accountId !== '') needAccount(v.accountId);
      if (r.kind === 'transfer') needAccount(v.toAccountId);
      const amount = positive(v.amount);
      const next = { ...carry(rule, RULE_FORM), id: rule?.id ?? uid(), type: 'rule', kind: r.kind, name, amount, currency: v.currency, ...(v.accountId && { accountId: v.accountId }), ...readRepeat(v), start: v.start };
      if (r.kind === 'expense') next.category = v.category;
      if (v.groupId) next.groupId = v.groupId;
      if (v.approx && D.canApprox(next)) next.approx = true;
      if (v.inBudget && next.kind === 'expense' && next.freq === 'once') next.inBudget = true;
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
      // Второй бюджет на ту же категорию не заводим. Пару, которая уже есть, править можно: иначе её не разобрать
      const rules = D.list(state, 'rule');
      const known = new Set(rule ? D.budgetClash(rules, rule).map((x) => x.id) : []);
      const twin = D.budgetClash(rules, next).find((x) => !known.has(x.id));
      if (twin) throw new Error(`На категорию «${next.category}» уже есть бюджет «${twin.name}». Измени его или выбери другую категорию`);
      app.commit((x) => remind.save(D.put(x, D.reschedule(rule, next, app.today)), { ruleId: next.id }), 'План обновлён');
      // Условия из прочитанного проверяет владелец, когда запись, к которой они относятся, уже есть
      const reviews = helper?.reviews({ ruleId: next.id }) ?? [];
      if (!reviews.length) return true;
      app.reviewAll(reviews);
      return false;
    },
    onDelete: rule && (() => app.commit((s) => D.remove(s, rule.id), 'Удалено из плана')),
    sure: rule && sureText(state, rule.id, app.today),
  });
  remind.start(s.form);
  helper?.bind(s.form);
};

/** Прошлая оплата этой записи плана и её обмен, если счета обоих ещё есть. */
const lastPayment = (state, rule) => {
  if (rule.kind !== 'expense') return {};
  const before = D.list(state, 'tx').filter((t) => t.ruleId === rule.id && t.kind === 'expense' && D.get(state, t.accountId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt)[0];
  const swap = D.exchangeOf(state, before);
  return { before, sample: swap && D.get(state, swap.accountId) ? swap : null };
};
/**
 * Операция, которой подтверждается событие плана. У перевода с плановыми потерями «Пришло» уже с их учётом,
 * как в прогнозе: иначе галочка зачислила бы больше, чем обещал прогноз.
 */
export const duePreset = (state, rule, date, today) => {
  const { before, sample } = lastPayment(state, rule);
  const accountId = sample ? before.accountId : rule.accountId ?? before?.accountId; // у расхода без счёта — как в прошлый раз
  const amount = D.isApprox(rule) ? NaN : D.amountAt(rule, date); // сколько ушло на самом деле, знает только владелец
  const rates = D.ratesOf(state);
  const sum = (id) => { const x = D.convert(amount, rule.currency, id ? D.get(state, id)?.currency : rule.currency, rates); return x === null || Number.isNaN(x) ? undefined : x; };
  const preset = { kind: rule.kind, date: today, accountId, amount: sum(accountId), note: rule.name, category: rule.category, ruleId: rule.id, ruleDate: date, ...(rule.inBudget && { inBudget: true }) };
  if (preset.amount !== undefined) preset.amount = tidy(preset.amount);
  // Происхождение и декларации — как в прошлый раз, документ у каждого поступления свой
  const past = rule.kind === 'income' && D.list(state, 'tx').filter((t) => t.ruleId === rule.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  if (past) Object.assign(preset, { origin: past.origin, declarationIds: past.declarationIds });
  if (rule.draft) {
    const { accountId: _, toAccountId, amount: sent, toAmount, loss, ...details } = rule.draft; // суммы и счета — из самой записи плана
    Object.assign(preset, details, past && { origin: past.origin ?? rule.draft.origin, declarationIds: past.declarationIds ?? rule.draft.declarationIds });
    preset.declarationIds = preset.declarationIds?.filter((id) => D.get(state, id)); // декларацию могли удалить
  }
  if (rule.kind === 'transfer') {
    preset.toAccountId = rule.toAccountId;
    const got = sum(rule.toAccountId);
    const agreed = D.agreedGot(state, rule, preset.amount);
    if (agreed > 0) preset.toAmount = tidy(agreed);
    else if (rule.loss > 0 && got !== undefined) preset.toAmount = tidy(got * (1 - rule.loss / 100));
  }
  return preset;
};
/** Подтвердить ожидаемое событие: та же форма операции, уже заполненная. */
export const confirmDue = (app, rule, date) => txForm(app, {
  kind: rule.kind, preset: duePreset(app.state, rule, date, app.today), sample: lastPayment(app.state, rule).sample,
  due: rule.kind === 'transfer' || D.isApprox(rule) ? undefined : { amount: D.amountAt(rule, date), currency: rule.currency },
});
export const dueSheet = (app, rule, date) => {
  const part = D.isApprox(rule) && D.pending(app.state, app.today, date).find((p) => p.rule.id === rule.id && p.date === date);
  const verb = part ? 'Записать трату' : { income: 'Пришло', expense: 'Оплачено', transfer: 'Переведено' }[rule.kind];
  const s = sheet({ title: `${D.ruleTitle(app.state, rule)}, ${day(date)}`, body: `${part ? `<p class="note">${part.spent ? `Потрачено ${about(part.spent, rule.currency)}, осталось` : 'Запланировано'} ≈ ${about(part.amount, rule.currency)}. Трат может быть несколько.</p>` : ''}<div class="stack"><button type="button" class="btn" data-x="ok">${verb}</button><button type="button" class="btn ghost" data-x="skip">${part?.spent ? 'Больше трат не будет' : 'Пропустить этот раз'}</button><button type="button" class="btn ghost" data-x="edit">Изменить в плане</button>${webUrl(rule.url) ? `<a class="btn ghost" href="${esc(webUrl(rule.url))}" target="_blank" rel="noopener noreferrer">Открыть сайт сервиса</a>` : ''}</div>` });
  s.form.onclick = (e) => {
    const x = e.target.dataset?.x;
    if (x === 'ok') confirmDue(app, rule, date);
    if (x === 'edit') ruleForm(app, { rule });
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
