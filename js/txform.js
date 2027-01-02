// Лист операции: расход, перевод, доход, оплата по плану и обмен перед ней. Запись собирает entry.js.
import * as D from './domain.js';
import { TYPES } from './schema.js';
import { esc, field, tidy, num, pct, fine, about, day, dayYear, rateLine } from './format.js';
import { sheet, input, select, chips, check, seg, showIf, uid, amountBox } from './sheet.js';
import { assist } from './assist.js';
import { receiptFill, transferFill } from './fill.js';
import { frequent, lastLike, lastWay, transferHints, remindDate } from './hints.js';
import { REPEAT, schedule, nextRepeat } from './repeat.js';
import { exact, feeSource, isAhead, leftOut, lossText, readTx, saveTx, taxCurrencies, taxLaws, transferSums, withRepeat } from './entry.js';
import { choices, eventKey, eventOf, openEvents, relink, suggest } from './link.js';
import { accOpts, budgetOf, categoryField, groupField, NO_GROUP, remindBlock, KEPT } from './parts.js';
import { whoKit } from './who.js';

/** Удалённый счёт остаётся в выборе только у операции, которая на нём записана. */
const withGone = (state, id) => (id && !D.get(state, id) ? [[id, 'Удалённый счёт']] : []);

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
    const cut = D.round8;
    const [amount, toAmount] = [cut(sent), cut(got)];
    if (!(amount > 0 && toAmount > 0)) throw new Error('Обмен: сумма слишком маленькая');
    return D.exchangeTx(state, linked, { id: uid(), date: v.date, accountId: v.exFrom, toAccountId: accountId, toCurrency: cur(v.accountId), amount, toAmount, route: v.exRoute });
  };
  return { html, update, read };
};

// ---------- связь с планом ----------
/** Поле «По плану» и подсказка о похожей записи. t.ruleId у новой операции — её открыли из плана, эту связь здесь не меняют. */
const planBlock = (state, { tx, t, today, cur }) => {
  const fixed = !tx && eventOf(state, t);
  const events = fixed || tx?.adjust ? [] : openEvents(state, today, tx);
  const was = eventKey(eventOf(state, tx));
  const by = (key) => events.find((p) => eventKey(p) === key) ?? null;
  const text = (p) => `${D.ruleTitle(state, p.rule)}, ${day(p.date)}`;
  const sumOf = (p) => `${num(p.amount)} ${p.rule.currency}`;
  let kind = null; let like = null; let extra = [];
  /** Выбранное событие. undefined — связь не меняли. */
  const read = (v) => (fixed || tx?.adjust || (v.due ?? '') === was ? undefined : by(v.due));
  const update = (v, form, later) => {
    if (fixed) return;
    const el = form.elements.due;
    const draw = () => {
      const list = choices(events, v.kind, extra);
      const on = list.some((p) => eventKey(p) === v.due) ? v.due : '';
      el.innerHTML = [['', 'Не из плана'], ...list.map((p) => [eventKey(p), `${text(p)}, ${sumOf(p)}`])].map(([k, x]) => `<option value="${esc(k)}">${esc(x)}</option>`).join('');
      el.value = v.due = on;
    };
    if (kind === null) v.due = was;
    if (kind !== v.kind) { kind = v.kind; extra = [was]; draw(); }
    showIf(form, '[data-due]', !later && el.options.length > 1);
    like = v.due || later || v.repeat ? null : suggest(state, events, { ...v, amount: D.parseNum(v.amount) });
    if (like && !extra.includes(eventKey(like))) { extra.push(eventKey(like)); draw(); }
    const p = later ? null : by(v.due);
    const other = p && v.due !== was && !D.isApprox(p.rule) && cur(v.accountId) === p.rule.currency && Math.abs(D.parseNum(v.amount) - p.amount) > 0.005;
    form.querySelector('[data-planned]').textContent = p ? `По плану: ${text(p)}.${other ? ` Там ${sumOf(p)}, запись закроется целиком.` : ''}` : '';
    const offer = form.querySelector('[data-like-plan]');
    offer.hidden = !like;
    offer.textContent = like ? `Это из плана: ${text(like)}` : '';
  };
  return {
    top: `<p class="note" data-planned>${fixed ? `По плану: ${esc(text(fixed))}.` : ''}</p>${fixed ? '' : '<button type="button" class="btn ghost" data-like-plan hidden></button>'}`,
    field: fixed ? '' : `<div data-due>${select('По плану', 'due', [], '')}</div>`,
    update, read, take: () => like,
  };
};

// ---------- операция ----------
/** Куда, сколько пришло, курс, способ и комиссия. from и to — выбранные счета, last — прошлая операция того же вида. */
const transferFields = (state, { tx, t, from, to, last, feeFrom, feeOpts }) => `<div data-t>${chips('На счёт', 'toAccountId', [...accOpts(state), ...withGone(state, tx?.toAccountId)], to)}
    ${amountBox('toAmount', field(t.toAmount), '', 'Пришло')}
    <div data-rate>${input('<i data-ratename>Курс</i>', 'rate', '', 'inputmode="decimal" autocomplete="off" placeholder="0"')}<p class="note" data-fair></p></div><p class="note" data-loss></p>
    ${chips('Как переводил', 'route', [...new Set([...D.routeNames(state), ...(t.route ? [t.route] : [])])].map((r) => [r, r]), t.route ?? lastWay(state, from, to) ?? (last?.kind === 'transfer' ? last.route : undefined))}
    <p class="note" data-tariff></p><div class="chips hints" data-hints></div>
    <details class="more" ${t.fee ? 'open' : ''}><summary>Комиссия отдельно</summary>
      ${input('Сумма комиссии', 'fee', exact(t.fee), 'inputmode="decimal" autocomplete="off" placeholder="0"')}${select('Откуда списана', 'feeFrom', feeOpts, feeFrom)}
      <p class="note">Если банк или сеть списали её сверх отправленной суммы.</p></details>
    ${tx?.kind === 'transfer' ? '<button type="button" class="btn ghost" data-money>Откуда эти деньги</button>' : ''}</div>`;
const incomeFields = (t, laws, fxCurs) => `<div data-i><details class="more" ${t.origin || t.proof || t.declarationIds?.length ? 'open' : ''}><summary>Происхождение и декларации</summary>
    ${select('Происхождение', 'origin', [['', 'Не указано'], ...Object.entries(TYPES.tx.fields.origin.options)], t.origin ?? '')}
    ${input('Подтверждение', 'proof', t.proof, 'maxlength="200" autocomplete="off" placeholder="Договор, папка на диске"', 'Где лежит документ.')}
    ${laws.map((l, i) => check(esc(`Входит в «${l.name}»`), `law${i}`, t.declarationIds?.includes(l.id))).join('') || '<p class="note">Виды деклараций добавляются в настройках, в разделе «Справочники».</p>'}
    ${fxCurs.map((c) => `<div data-fx="${esc(c)}"><label class="f"><span data-fxname>Курс</span><input name="fx_${esc(c)}" value="${esc(exact(t.taxRates?.[c]))}" inputmode="decimal" autocomplete="off" placeholder="0"><small>Официальный курс на дату дохода, по правилам страны.</small></label></div>`).join('')}
    ${input('Удержанный налог', 'withheld', exact(t.withheld), 'inputmode="decimal" autocomplete="off" placeholder="0"', 'Если налог вычли до зачисления. В сумму операции он не входит.')}</details></div>`;

/** done() — после записи, например закрыть форму, поверх которой открыта эта. due — сумма по плану { amount, currency }: пока её не поправили, она пересчитывается в валюту выбранного счёта. sample — обмен прошлой такой оплаты, folk и newCats — люди и категории, добавленные в прежней форме. */
export const txForm = (app, { tx, kind = 'expense', preset, due, sample, done, folk, newCats } = {}) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  if (!accounts.length) return app.bank();
  const recent = D.list(state, 'tx').sort((a, b) => b.updatedAt - a.updatedAt);
  const lastOf = (k) => recent.find((t) => t.kind === k && !t.adjust && D.get(state, t.accountId));
  const t = tx ?? { kind, date: app.today, ...preset };
  const last = lastOf(t.kind);
  const suits = D.payers(state, D.get(state, t.ruleId) ?? {}).map((a) => a.id); // счета, отмеченные в плане, стоят первыми
  const from = t.accountId ?? (due ? undefined : last?.accountId ?? accounts[0].id);
  const to = t.toAccountId ?? (last?.toAccountId !== from ? last?.toAccountId : null) ?? accounts.find((a) => a.id !== from)?.id;
  // Частые категории первыми: быстрее попасть пальцем
  const freq = recent.slice(0, 200).reduce((m, x) => { if (x.category) m[x.category] = (m[x.category] || 0) + 1; return m; }, {});
  const cats = [...new Set([...D.categories(state), ...(t.category ? [t.category] : [])])].sort((a, b) => (freq[b] || 0) - (freq[a] || 0));
  const cat = categoryField(cats, t.category, { seeds: newCats });
  const kinds = [['expense', 'Расход'], ['transfer', 'Перевод'], ['income', 'Доход']].filter(([k]) => k !== 'transfer' || t.kind === k || accounts.length > 1);
  const rates = D.ratesOf(state);
  const canRepeat = !tx && !t.ruleId; // у события плана повтор уже есть
  const linked = D.exchangeOf(state, tx);
  // Платил наличными впервые: счёт наличных можно завести прямо здесь
  const cash = due && accounts.find((a) => a.currency === due.currency && (D.isCash(state, a) || /налич/i.test(a.name)));
  const purse = D.list(state, 'service').find((x) => x.kind === 'cash') ?? { id: uid(), type: 'service', name: 'Наличные', kind: 'cash' };
  const newCash = due && t.kind === 'expense' && !cash ? { id: uid(), name: D.bankAccountName(purse.name, due.currency), currency: due.currency, opening: 0 } : null;
  const cur = (id) => (id === NEW ? newCash?.currency : D.get(state, id)?.currency) ?? '';
  const planned = planBlock(state, { tx, t, today: app.today, cur });
  const exchange = exchangeBlock(state, { linked, sample, cur, nameOf: (id) => (id === NEW ? newCash.name : D.get(state, id)?.name ?? 'удалённый счёт') });
  let amountTouched = !due;
  // Подсказки только для новой записи: у старой всё уже выбрано владельцем
  const usual = tx || t.ruleId ? [] : ['expense', 'income'].flatMap((k) => frequent(state, k, app.today));
  const notes = tx ? [] : [...new Set(recent.filter((x) => x.note && !x.docId).map((x) => x.note))].slice(0, 50);
  const chosen = { category: !!t.category, route: !!t.route, toAmount: !!t.toAmount, group: !!t.groupId || !!t.group };
  let hints = null;
  const setChip = (form, name, value) => { for (const el of form.querySelectorAll(`[name=${name}]`)) el.checked = el.value === value; };
  const feeFrom = feeSource(t, cur);
  const feeOpts = [['', 'Со счёта отправки'], ...accounts.map((a) => [`a:${a.id}`, `${a.name}, ${a.currency}`]), ...(t.feeAccountId && !cur(t.feeAccountId) ? [[feeFrom, 'Удалённый счёт']] : []),
    ...[...new Set([...D.currencies(state), ...recent.map((x) => x.feeCurrency), t.feeCurrency].filter(Boolean))].map((c) => [`c:${c}`, `${c}, счёт не указан`])];
  const laws = taxLaws(state);
  const fxCurs = taxCurrencies(laws);
  const fxOn = (v, c) => c !== cur(v.accountId) && laws.some((l, i) => l.currency === c && v[`law${i}`]);
  const ofRule = t.ruleId && D.get(state, t.ruleId);
  const groupOf = D.grouper(state);
  const ruled = !D.get(state, t.groupId) && D.groupName(state, ofRule?.groupId); // группа приходит из записи плана
  const groups = ruled ? null : groupField(state, D.groupName(state, t.groupId) || t.group);
  const kit = whoKit(state, folk);
  const people = t.people ?? D.peopleOf(state, tx);
  const approx = D.isApprox(ofRule); // сумму примерной траты впишет владелец, а как она делится, известно
  const who = kit.block({ people, amount: t.amount, base: approx && !t.amount ? D.amountAt(ofRule, t.ruleDate) : t.amount, due: !tx && !!t.ruleId });
  /** Сумма всей записи: в поле может стоять доля одного. */
  const sum = (v, form) => (v.kind === 'transfer' ? form.elements.amount.value : who.text(form));
  const left = (v) => (tx || approx || v.kind === 'transfer' ? [] : leftOut(t.ruleId && t.people, who.ids(v).map((id) => ({ id }))));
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
      if (key === 'price') { amountTouched = true; who.together(form); }
      if (key === 'got') chosen.toAmount = true;
      if (key === 'way') chosen.route = true;
      if (key === 'fee') { form.elements.feeFrom.value = ''; form.elements.fee.closest('details').open = true; }
      if (['from', 'to'].includes(key) && !chosen.route) { const way = lastWay(state, form.elements.accountId.value, form.elements.toAccountId.value); if (way) setChip(form, 'route', way); }
      if (key === 'note' && !tx && form.elements.kind.value === 'expense' && !chosen.category) setChip(form, 'category', lastLike(state, 'expense', form.elements.note.value)?.category);
    },
  });
  /** Перевод: подсказки, курс, сколько придёт и потери — всё пересчитывается при вводе. */
  const showTransfer = (v, form, target) => {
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
    const { sent, fair, got } = transferSums(v, cur, rates);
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
    form.querySelector('[data-loss]').textContent = lossText(state, t, v, cur);
  };

  const title = tx ? 'Операция' : 'Новая операция';
  const s = sheet({
    title, back: () => remind.draw(),
    focus: tx || t.amount ? null : '[name=amount]',
    body: `${seg('kind', kinds, t.kind)}
      ${input('Название', 'note', t.note, 'maxlength="120" autocomplete="off" placeholder="Необязательно" list="notes"')}<datalist id="notes">${notes.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      ${amountBox('amount', field(t.kind === 'transfer' ? t.amount : who.shown), '', 'Сумма')}
      ${helper.html}
      ${usual.length ? `<fieldset class="f" data-usual><legend>Как раньше</legend><div class="chips">${usual.map((x, i) => `<button type="button" data-like="${i}" data-kind="${x.kind}">${esc(x.note)}</button>`).join('')}</div></fieldset>` : ''}
      ${chips('Счёт', 'accountId', [...accOpts(state).sort(([a], [b]) => suits.includes(b) - suits.includes(a)), ...withGone(state, tx?.accountId), ...(newCash ? [[NEW, `${newCash.name}, новый счёт`]] : [])], from)}
      ${planned.top}
      ${transferFields(state, { tx, t, from, to, last, feeFrom, feeOpts })}
      ${incomeFields(t, laws, fxCurs)}
      ${tx?.adjust ? `<div data-adjust>${check('Это выравнивание', 'adjust', true, 'Разница после правки остатка. Сними отметку, если это обычная операция. Остаток счёта от этого не изменится.')}</div>` : ''}
      ${exchange.html}
      <div data-e>${cat.html}</div>
      <div data-group>${ruled ? `<p class="note">Группа: ${esc(ruled)}. Меняется в записи плана.</p>` : groups.html}</div>
      <div data-w>${who.html}<p class="note" data-left role="status"></p></div>
      ${tx && D.canSplit(state, tx) ? '<button type="button" class="btn ghost" data-cut>Разделить на части</button>' : ''}
      ${input('Дата', 'date', t.date, 'type="date" required')}<p class="note" data-ahead></p>
      ${planned.field}
      ${canRepeat ? `<div data-r>${select('Повторять', 'repeat', REPEAT, '')}<p class="note" data-next></p></div>` : ''}
      ${remind.html}`,
    onInput: (v, form, target) => {
      helper.touch(target?.name);
      if (v.kind !== 'transfer') v.amount = who.sync(v, form, target, { cur: cur(v.accountId) });
      const waits = left(v);
      form.querySelector('[data-left]').textContent = waits.length ? `${kit.nameOf(waits)}: оплата останется в плане.` : '';
      showIf(form, '[data-w]', v.kind !== 'transfer');
      if (target?.name in chosen) chosen[target.name] = !!target.value;
      if (usual.length) {
        for (const b of form.querySelectorAll('[data-like]')) b.hidden = b.dataset.kind !== v.kind;
        showIf(form, '[data-usual]', usual.some((x) => x.kind === v.kind));
      }
      if (!tx && target?.name === 'note' && v.kind === 'expense' && !chosen.category) { const like = lastLike(state, 'expense', v.note); setChip(form, 'category', like?.category); v.category = like?.category; if (form.elements.group && !chosen.group) form.elements.group.value = D.groupName(state, like?.groupId); }
      showIf(form, '[data-group]', v.kind !== 'transfer');
      // Без выбора трата войдёт в группу бюджета своей категории: пишем об этом в пустом выборе
      const auto = form.elements.group && D.groupName(state, groupOf({ type: 'tx', kind: v.kind, date: v.date, category: v.category || 'Другое', ruleId: t.ruleId, inBudget: t.inBudget }));
      if (form.elements.group) form.elements.group.options[0].text = auto ? `По бюджету: ${auto}` : NO_GROUP;
      if (!tx && !chosen.route && ['accountId', 'toAccountId'].includes(target?.name)) {
        const way = lastWay(state, v.accountId, v.toAccountId);
        if (way) { setChip(form, 'route', way); v.route = way; }
      }
      const later = isAhead(v, tx, app.today);
      planned.update(v, form, later);
      const within = v.kind === 'expense' && !v.repeat && !t.ruleId && !v.due && budgetOf(state, { category: v.category || 'Другое', date: v.date }, v.group, t.groupId);
      form.querySelector('[type=submit]').textContent = later ? 'Запланировать' : 'Сохранить';
      form.querySelector('header h2').textContent = later ? 'В план' : title;
      form.querySelector('[data-ahead]').textContent = !later ? '' : `Этот день ещё не наступил, поэтому запись уйдёт в план. ${v.kind === 'income' ? 'Когда деньги придут' : v.kind === 'transfer' ? 'Когда переведёшь' : 'Когда оплатишь'}, отметь её галочкой.${within ? ` Сумма войдёт в «${within.name}».` : ''}`;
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
        const x = D.convert(due.amount, due.currency, cur(v.accountId) || due.currency, rates);
        if (x === null) form.elements.amount.value = ''; else who.set(form, tidy(x));
        v.amount = sum(v, form);
      }
      // Другая пара валют: вписанный курс к ней не относится
      if (chosen.toAmount === 'rate' && ['accountId', 'toAccountId'].includes(target?.name)) { chosen.toAmount = false; form.elements.rate.value = form.elements.toAmount.value = ''; }
      if (['accountId', 'toAccountId'].includes(target?.name)) { helper.reprice(form); for (const k of ['toAmount', 'fee', 'feeFrom']) v[k] = form.elements[k].value; v.amount = sum(v, form); }
      if (via) exchange.update(v, form, target);
      showIf(form, '[data-t]', v.kind === 'transfer'); showIf(form, '[data-i]', v.kind === 'income' && !v.adjust);
      if (tx?.adjust) showIf(form, '[data-adjust]', v.kind !== 'transfer');
      showIf(form, '[data-e]', v.kind === 'expense');
      const legend = form.querySelector('[name=accountId]').closest('fieldset').querySelector('legend');
      legend.textContent = { expense: via ? 'Оплатил со счёта' : 'Со счёта', transfer: 'Со счёта', income: 'На счёт' }[v.kind];
      form.querySelector('[name=amount]').closest('.big').querySelector('span').textContent = v.kind === 'transfer' ? 'Отправлено' : who.each(v) ? 'Сумма каждому' : 'Сумма';
      const [c1, c2] = form.querySelectorAll('[data-cur]');
      c1.textContent = cur(v.accountId) || (due?.currency ?? ''); c2.textContent = cur(v.toAccountId);
      if (canRepeat) {
        showIf(form, '[data-r]', v.kind !== 'transfer' && !v.due); // у записи плана повтор свой
        const next = v.repeat && v.date ? nextRepeat({ ...schedule(v.repeat), start: v.date }, app.today) : null;
        form.querySelector('[data-next]').textContent = next ? `Следующий раз ${dayYear(next)}. Изменить или остановить можно в «Плане».` : '';
      }
      for (const box of form.querySelectorAll('[data-fx]')) { box.hidden = !fxOn(v, box.dataset.fx); box.querySelector('[data-fxname]').textContent = `Курс: сколько ${box.dataset.fx} за 1 ${cur(v.accountId)}`; }
      if (v.kind === 'transfer') showTransfer(v, form, target);
    },
    onSave: (v) => {
      if (v.kind === 'expense') cat.check(v);
      const later = isAhead(v, tx, app.today);
      const added = v.accountId === NEW;
      const accountId = added ? newCash.id : v.accountId;
      const group = v.kind === 'transfer' || !groups ? { add: [] } : groups.read(v, t.groupId);
      if (v.kind !== 'transfer') { v.partial = left(v).length > 0; Object.assign(v, who.read(v)); }
      v.groupId = ruled ? t.groupId : group.id;
      const event = later ? undefined : planned.read(v);
      if (event) v.repeat = '';
      const entered = readTx({ state, tx, t, v, id: tx?.id ?? uid(), accountId, today: app.today, currencyOf: cur });
      const read = event === undefined ? entered : relink(state, entered, event);
      const swap = v.kind === 'expense' && v.via && !later ? exchange.read(v, accountId) : null;
      if (swap) read.exchangeId = swap.id;
      const { tx: next, rule } = v.repeat && v.kind !== 'transfer' ? withRepeat(read, { freq: v.repeat, currency: cur(v.accountId), today: app.today, id: uid(), later }) : { tx: read };
      const link = rule ? { ruleId: rule.id } : later ? { ruleId: D.planId(state, next) } : { txId: next.id };
      // Отметку «Сначала обменял» сняли — обмена не было, его запись убираем
      const unused = linked && v.kind === 'expense' && !swap && !later ? linked.id : null;
      app.commit((x) => remind.save(saveTx(cat.save(x, read.category), { add: [...group.add, ...kit.added(read.people)], tx: next, later, rule, swap, unused, cash: added && { service: purse, account: newCash } }), link),
        later ? `Запланировано на ${day(next.date)}` : rule ? 'Записано, повтор добавлен в план' : swap ? 'Записаны обмен и оплата' : 'Записано');
      done?.();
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
  who.bind(s.form);
  cat.bind(s.form);
  groups?.bind(s.form);
  helper.bind(s.form);
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-like],[data-like-plan],[data-got],[data-fee]');
    if (!b) return;
    const { form } = s; const el = form.elements;
    if ('likePlan' in b.dataset) {
      const p = planned.take();
      el.due.value = eventKey(p);
      if (p.rule.category && el.kind.value === 'expense' && !chosen.category) { setChip(form, 'category', p.rule.category); chosen.category = true; }
    } else if (b.dataset.like) {
      const like = usual[b.dataset.like];
      el.note.value = like.note;
      if (like.category) { setChip(form, 'category', like.category); chosen.category = true; }
      if (el.group) { el.group.value = D.groupName(state, like.groupId); chosen.group = true; }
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
  const cut = s.form.querySelector('[data-cut]');
  if (cut) cut.onclick = () => app.split(tx, s.close);
  if (origin) origin.onclick = () => app.money({ tx });
};
