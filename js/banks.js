// Новый счёт, наличные и банк с несколькими валютами. Каждая валюта — отдельный счёт, банк — сервис, на который они ссылаются.
import * as D from './domain.js';
import { TYPES, fresh, filled } from './schema.js';
import { esc, field, countries, currencyName, currencyCodes, inBank } from './format.js';
import { sheet, input, select, check, seg, showIf, uid } from './sheet.js';
import { readBalance, movedBalance, adjustBox, showMoved } from './forms.js';

const BALANCE = 'inputmode="text" autocomplete="off" data-num placeholder="0"';
// Кошельку и наличным не нужна страна, поэтому вид выбирается первым
const PLACES = [['bank', 'Банк, биржа'], ['wallet', 'Кошелёк'], ['cash', 'Наличные']];
const HINT = { bank: 'Название банка или биржи', wallet: 'Название кошелька', cash: 'Дома, с собой, в сейфе' };
const KINDS = Object.entries(TYPES.service.fields.kind.options).filter(([k]) => !['wallet', 'cash'].includes(k));
const bare = (a) => (a.name.endsWith(` ${a.currency}`) ? a.name.slice(0, -a.currency.length - 1).trim() : '') || a.name;

const moneyRow = (state, i, value = '') => {
  const own = D.currencies(state);
  const text = (c) => { const n = currencyName(c); return n === c ? c : `${c}, ${n}`; };
  const opts = (cs) => cs.map((c) => `<option value="${esc(c)}" ${c === value ? 'selected' : ''}>${esc(text(c))}</option>`).join('');
  return `<div class="two money"><label class="f"><span>Валюта</span><select name="currency${i || ''}">${value ? '' : '<option value="">Выбери</option>'}<optgroup label="Твои">${opts(own)}</optgroup><optgroup label="Все">${opts(currencyCodes().filter((c) => !own.includes(c)))}</optgroup></select></label>${input('Сейчас на счёте', `balance${i || ''}`, '', BALANCE)}</div>`;
};
const readRows = (v, count, locked) => Array.from({ length: count }, (_, i) => [v[`currency${i || ''}`], v[`balance${i || ''}`]]).flatMap(([currency, sum]) => {
  if (!currency && !sum.trim()) return [];
  if (!currency) throw new Error('Выбери валюту');
  return [{ id: uid(), currency, opening: readBalance(sum), locked }];
});

/** Без service и account — новый счёт. service — правка банка. account — добавить валюту к уже внесённому счёту. */
export const bankForm = (app, { service: asked, account } = {}) => {
  const { state } = app;
  const service = asked ?? D.get(state, account?.serviceId);
  const isNew = !service && !account;
  const services = D.list(state, 'service').sort((a, b) => a.name.localeCompare(b.name));
  const bal = D.balances(state, app.today);
  const mine = service ? D.list(state, 'account').filter((a) => a.serviceId === service.id) : account ? [account] : [];
  const loose = isNew ? [] : D.list(state, 'account').filter((a) => !D.get(state, a.serviceId) && a.id !== account?.id);
  const alike = (a) => !service && bare(a) === bare(account);
  const held = [...new Set(mine.map((a) => a.currency))];
  let count = isNew || account ? 1 : 0;
  const s = sheet({
    title: isNew ? 'Новый счёт' : service ? service.name : 'Вид и валюты',
    focus: isNew ? '[name=name]' : null,
    body: `${service ? '' : `<div data-place>${seg('place', PLACES, 'bank')}</div>`}${input('Название', 'name', service?.name ?? (account ? bare(account) : ''), `required maxlength="40" autocomplete="off" placeholder="${HINT[service?.kind] ?? HINT.bank}"`)}
      ${isNew && services.length ? select('Добавить в', 'serviceId', [['', 'Новое место'], ...services.map((x) => [x.id, x.name])], '') : ''}
      ${mine.map((a, i) => input(esc([...new Set([service ? inBank(service, a) : currencyName(a.currency), a.currency])].join(', ')), `bal${i}`, field(bal[a.id]), BALANCE)).join('')}
      ${mine.length ? adjustBox : ''}
      ${service && held.length > 1 ? select('Основная валюта', 'main', [['', 'Нет, общая сумма'], ...held.map((c) => [c, c])], D.mainCurrency({ service, accounts: mine })) : ''}
      <div data-rows>${count ? moneyRow(state, 0, isNew ? 'USD' : '') : ''}</div>
      <button type="button" class="btn ghost" data-more>Ещё валюта</button>
      ${service ? '' : `<div data-about>${select('Вид', 'kind', KINDS, 'bank')}${select('Страна, где открыт счёт', 'country', [['', 'Выбери'], ...countries()], '')}</div>`}
      ${mine.flatMap((a, i) => (D.cashTargets(state, a).length ? [`<button type="button" class="btn ghost" data-move="${i}">Переложить ${esc(a.currency)} в другое место</button>`] : [])).join('')}
      ${loose.length ? `<details class="more" ${loose.some(alike) ? 'open' : ''}><summary>Присоединить внесённые счета</summary><p class="note">Операции и остатки не изменятся.</p>${loose.map((a, i) => check(esc(`${a.name}, ${a.currency}`), `join${i}`, alike(a))).join('')}</details>` : ''}
      ${isNew ? check('Деньги трудно вывести', 'locked', false, 'Счёт войдёт в общую сумму, но не в «доступно».') : ''}`,
    onInput: (v, form, target) => {
      if (mine.length) showMoved(form, mine.map((a, i) => ({ text: v[`bal${i}`], now: bal[a.id], currency: a.currency })), v.opening);
      // Название уже внесённого банка: новая валюта попадёт в него
      if (isNew && target?.name === 'name' && services.length) form.elements.serviceId.value = services.find((x) => x.name.toLowerCase() === v.name.trim().toLowerCase())?.id ?? '';
      if (service) return;
      const picked = !!form.elements.serviceId?.value;
      form.elements.name.placeholder = HINT[v.place];
      showIf(form, '[data-place]', !picked);
      showIf(form, '[data-about]', v.place === 'bank' && !picked && (account || count > 1));
    },
    onSave: (v) => {
      const place = service ? '' : v.place;
      const name = v.name.trim() || (place === 'cash' ? 'Наличные' : '');
      if (!name) throw new Error(isNew ? 'Дай счёту название' : 'Дай название');
      const add = readRows(v, count, !!v.locked);
      if (isNew && !add.length) throw new Error('Выбери валюту');
      const known = service ?? D.get(state, v.serviceId) ?? (v.name.trim() ? null : services.find((x) => x.name === name && x.kind === 'cash'));
      if (isNew && !known && place === 'bank' && add.length === 1) {
        app.commit((x) => D.put(x, { ...add[0], type: 'account', name }), 'Счёт сохранён');
        return app.rates();
      }
      const { mainCurrency, ...kept } = known ?? {};
      const bank = known ? { ...kept, ...filled({ mainCurrency: v.main ?? mainCurrency }), name: isNew ? known.name : name }
        : fresh({ id: uid(), type: 'service', ...(place === 'bank' ? filled({ name, kind: v.kind, country: v.country }) : { name, kind: place }) });
      const join = [...(service ? [] : mine), ...loose.filter((_, i) => v[`join${i}`])].map((a) => a.id);
      const moves = mine.map((a, i) => [a.id, movedBalance(v[`bal${i}`], bal[a.id])]).filter(([, by]) => by);
      const change = (x) => D.saveBank(moves.reduce((y, [id, by]) => D.moveBalance(y, id, by, { today: app.today, opening: !!v.opening }), x), { service: bank, name: name.toLowerCase() === bank.name.toLowerCase() ? bank.name : name, join, add });
      change(app.state); // ошибка должна остаться в форме, до записи
      app.commit(change, moves.length && !v.opening ? 'Сохранено, разница записана в операции' : 'Сохранено');
      app.rates();
    },
  });
  s.form.querySelectorAll('[data-move]').forEach((b) => { b.onclick = () => app.move(mine[b.dataset.move]); });
  s.form.querySelector('[data-more]').onclick = () => {
    const rows = s.form.querySelector('[data-rows]');
    rows.insertAdjacentHTML('beforeend', moneyRow(state, count++));
    rows.lastElementChild.querySelector('select').focus();
    s.form.dispatchEvent(new Event('input'));
  };
};
