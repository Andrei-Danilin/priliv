// Справочники: сервисы, где открыты счета, и тарифы переводов между ними. Сравнение способов.
import * as D from './domain.js';
import { TYPES, carry } from './schema.js';
import { esc, num, pct, about, fine, dayYear, plural, countries, countryName } from './format.js';
import { sheet, input, select, check, showIf, uid } from './forms.js';
import { raw, fresh, filled } from './papers.js';
import { askGemini, pageUrl, tariffTask, tariffValues } from './gemini.js';

const SERVICE_FORM = 'name kind country residencies docsUntil'.split(' ');
const ROUTE_FORM = 'name fromServiceId toServiceId fromCurrency toCurrency feePct feeFixed feeCurrency markupPct min max daysMin daysMax network source checkedOn checkAgain'.split(' ');
const kinds = TYPES.service.fields.kind.options;
const byName = (a, b) => a.name.localeCompare(b.name);
export const CHECK = { unconfirmed: '<em class="soft">не подтверждено: нет источника или даты проверки</em>', stale: '<em>пора проверить снова</em>' };

/** После сохранения и удаления возвращаемся к списку, лист не закрывается. */
const back = (app, list, change, text) => { app.commit(change, text); list(app); return false; };
const listSheet = (title, items, row, hint, add, open) => {
  const s = sheet({ title, body: `${items.length ? `<ul class="rows">${items.map((i) => `<li><button type="button" class="row" data-id="${esc(i.id)}">${row(i)}</button></li>`).join('')}</ul>` : `<p class="note">${hint}</p>`}<button type="button" class="btn ghost" data-new>${add}</button>` });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) open(b.dataset.id); });
};

// ---------- сервисы ----------
export const servicesSheet = (app) => listSheet('Сервисы', D.list(app.state, 'service').sort(byName), (x) => {
  const n = D.list(app.state, 'account').filter((a) => a.serviceId === x.id).length;
  const small = [[kinds[x.kind], x.country && countryName(x.country)].filter(Boolean).join(', '), `${n} ${plural(n, 'счёт', 'счёта', 'счетов')}`, x.docsUntil && `документы до ${dayYear(x.docsUntil)}`].filter(Boolean);
  return `<span class="main">${esc(x.name)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}</span>`;
}, 'Добавь банк, биржу или кошелёк, потом выбери его в счёте.', 'Добавить сервис', (id) => serviceForm(app, D.get(app.state, id)));

const serviceForm = (app, service) => {
  const x = service ?? { kind: 'bank' };
  const tied = service ? D.ofService(app.state, x.id).length : 0;
  const places = [...new Set([...D.residencies(app.state, app.today), ...(x.residencies ?? [])])];
  sheet({
    title: service ? 'Сервис' : 'Новый сервис', focus: service ? null : '[name=name]',
    body: `${input('Название', 'name', x.name, 'maxlength="60" autocomplete="off" placeholder="Можно условное"')}
      ${select('Вид', 'kind', Object.entries(kinds), x.kind)}
      <div data-country>${select('Страна, где открыт счёт', 'country', [['', 'Выбери'], ...countries()], x.country ?? '')}
        ${places.length ? `<p class="note">Какие налоговые резидентства ты указал сервису:</p>${places.map((c) => check(esc(countryName(c)), `res${c}`, x.residencies?.includes(c))).join('')}` : ''}</div>
      ${input('Документы действуют до', 'docsUntil', x.docsUntil ?? '', 'type="date"', 'Когда истекает ближайший документ, который есть у сервиса.')}`,
    onInput: (v, form) => showIf(form, '[data-country]', !['wallet', 'cash'].includes(v.kind)),
    onSave: (v) => {
      const next = { ...carry(service, SERVICE_FORM), id: service?.id ?? uid(), type: 'service', ...filled({ name: v.name.trim(), kind: v.kind, country: ['wallet', 'cash'].includes(v.kind) ? '' : v.country, docsUntil: v.docsUntil }) };
      const told = ['wallet', 'cash'].includes(v.kind) ? [] : places.filter((c) => v[`res${c}`]);
      if (told.length) next.residencies = told;
      fresh(next);
      // Счета с названием по образцу «Банк USD» следуют за новым названием
      return back(app, servicesSheet, (s) => D.put(service && service.name !== next.name ? D.saveBank(s, { service: next }) : s, next), 'Сервис сохранён');
    },
    onDelete: service && (() => back(app, servicesSheet, (s) => D.removeService(s, service.id), 'Сервис удалён')),
    sure: tied ? `Точно удалить? Удалятся и связанные записи: ${tied}` : 'Точно удалить? Счета останутся',
  });
};

// ---------- тарифы ----------
const tariffText = (r) => [(r.feePct || !(r.feeFixed || r.markupPct)) && pct(r.feePct, 3), r.feeFixed && `${fine(r.feeFixed)} ${r.feeCurrency}`, r.markupPct != null && `курс ${pct(r.markupPct, 3)}`].filter(Boolean).join(' + ');
const daysText = (r) => {
  const [a, b] = [r.daysMin ?? r.daysMax, r.daysMax ?? r.daysMin];
  return a == null ? '' : `${a === b ? num(a) : `${num(a)}–${num(b)}`} ${plural(b, 'день', 'дня', 'дней')}`;
};
const rangeText = (r) => [r.min != null && `от ${num(r.min)}`, r.max != null && `до ${num(r.max)}`].filter(Boolean).join(' ') + (r.min != null || r.max != null ? ` ${r.fromCurrency}` : '');
const between = (state, r) => (r.fromServiceId || r.toServiceId ? `${D.get(state, r.fromServiceId)?.name ?? 'любой сервис'} → ${D.get(state, r.toServiceId)?.name ?? 'любой сервис'}` : '');

export const tariffsSheet = (app) => listSheet('Тарифы переводов', D.list(app.state, 'route').sort(byName), (r) => {
  const small = [`${r.fromCurrency} → ${r.toCurrency}`, between(app.state, r), [rangeText(r), daysText(r)].filter(Boolean).join(', ')].filter(Boolean);
  return `<span class="main">${esc(r.name)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}${CHECK[D.checkState(app.state, r, app.today)] ?? ''}</span><span class="amt">${esc(tariffText(r))}</span>`;
}, 'Запиши, сколько стоит каждый способ, и приложение сравнит их с твоими переводами.', 'Добавить тариф', (id) => tariffForm(app, D.get(app.state, id)));

const DEC = 'inputmode="decimal" autocomplete="off"';
const NUMS = { feePct: 'Комиссия', feeFixed: 'Фиксированная комиссия', markupPct: 'Наценка в курсе', min: 'Сумма от', max: 'Сумма до', daysMin: 'Срок от', daysMax: 'Срок до' };
const PERCENT = ['feePct', 'markupPct'];
const tariffForm = (app, route) => {
  const { state } = app;
  const r = route ?? {};
  const start = Object.fromEntries(Object.keys(NUMS).map((k) => [k, raw(r[k])]));
  const curs = [...new Set([...D.currencies(state), r.fromCurrency, r.toCurrency, r.feeCurrency].filter(Boolean))].map((c) => [c, c]);
  const services = [['', 'Любой'], ...D.list(state, 'service').sort(byName).map((x) => [x.id, x.name])];
  const box = (label, name, ph = '0', hint = '') => input(label, name, start[name], `${DEC} placeholder="${ph}"`, hint);
  const { form, complain } = sheet({
    title: route ? 'Тариф перевода' : 'Новый тариф', focus: route ? null : '[name=name]',
    body: `${input('Способ', 'name', r.name, 'list="ways" maxlength="40" autocomplete="off" placeholder="SWIFT, USDT, обменник"')}<datalist id="ways">${D.routeNames(state).map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
      <div class="two even">${select('Отправляешь', 'fromCurrency', curs, r.fromCurrency ?? curs[0][0])}${select('Получаешь', 'toCurrency', curs, r.toCurrency ?? (curs[1] ?? curs[0])[0])}</div>
      ${services.length > 1 ? `<div class="two even">${select('Откуда', 'fromServiceId', services, r.fromServiceId ?? '')}${select('Куда', 'toServiceId', services, r.toServiceId ?? '')}</div>` : ''}
      <div class="two even">${box('Комиссия, %', 'feePct')}${box('Наценка в курсе, %', 'markupPct', 'неизвестна')}</div>
      <p class="note">Наценка — насколько курс хуже рыночного. Без неё цена будет неполной.</p>
      <div class="two">${box('Фиксированная комиссия', 'feeFixed')}${select('Валюта', 'feeCurrency', curs, r.feeCurrency ?? r.fromCurrency ?? curs[0][0])}</div>
      <details class="more" ${['min', 'max', 'daysMin', 'daysMax', 'network'].some((k) => r[k] != null) ? 'open' : ''}><summary>Пределы и срок</summary>
        <div class="two even">${box('Сумма от', 'min', '')}${box('Сумма до', 'max', '')}</div>
        <div class="two even">${box('Дней от', 'daysMin', '')}${box('Дней до', 'daysMax', '')}</div>
        ${input('Сеть', 'network', r.network, 'maxlength="40" autocomplete="off"', 'Для криптовалют.')}</details>
      ${input('Источник', 'source', r.source, 'maxlength="300" autocomplete="off" placeholder="Ссылка или описание"')}
      ${app.ai ? '<button type="button" class="btn ghost" data-fill>Заполнить по ссылке</button><p class="note" data-hint role="status">Gemini откроет страницу из поля «Источник» и найдёт на ней тариф. Уйдут ссылка, способ, сеть и валюты.</p>' : ''}
      <div class="two even">${input('Проверено', 'checkedOn', route ? r.checkedOn ?? '' : app.today, 'type="date"')}${input('Проверить снова', 'checkAgain', r.checkAgain ?? '', 'type="date"')}</div>`,
    onSave: (v) => {
      const read = (k) => {
        if (route && v[k] === start[k]) return r[k];
        if (!v[k].trim()) return undefined;
        const x = D.parseNum(v[k], { thousands: !PERCENT.includes(k) });
        if (Number.isNaN(x)) throw new Error(`${NUMS[k]}: введи число`);
        return x;
      };
      const nums = Object.fromEntries(Object.keys(NUMS).map((k) => [k, read(k)]));
      nums.feePct ??= 0;
      const next = { ...carry(route, ROUTE_FORM), id: route?.id ?? uid(), type: 'route',
        ...filled({ ...nums, name: v.name.trim(), fromCurrency: v.fromCurrency, toCurrency: v.toCurrency, fromServiceId: v.fromServiceId, toServiceId: v.toServiceId,
          feeCurrency: nums.feeFixed ? v.feeCurrency : '', network: v.network.trim(), source: v.source.trim(), checkedOn: v.checkedOn, checkAgain: v.checkAgain }) };
      return back(app, tariffsSheet, (s) => D.put(s, fresh(next)), 'Тариф сохранён');
    },
    onDelete: route && (() => back(app, tariffsSheet, (s) => D.remove(s, route.id), 'Тариф удалён')),
    sure: 'Точно удалить? Переводы останутся',
  });
  const fill = form.querySelector('[data-fill]');
  if (fill) fill.onclick = async () => {
    const hint = form.querySelector('[data-hint]');
    const v = Object.fromEntries(new FormData(form));
    form.querySelector('.err').hidden = true; fill.disabled = true;
    try {
      const url = pageUrl(v.source);
      hint.textContent = 'Gemini читает страницу. Это может занять минуту.';
      const got = await askGemini(app.ai, tariffTask({ name: v.name.trim(), network: v.network.trim(), from: v.fromCurrency, to: v.toCurrency }), { url });
      const { values, quote } = tariffValues(got, curs.map(([c]) => c));
      if (!form.isConnected) return;
      for (const [k, x] of Object.entries(values)) form.elements[k].value = k === 'feeCurrency' ? x : raw(x);
      form.elements.checkedOn.value = app.today;
      if (['min', 'max', 'daysMin', 'daysMax'].some((k) => k in values)) form.querySelector('details').open = true;
      hint.textContent = `Заполнено: ${Object.keys(values).filter((k) => NUMS[k]).map((k) => NUMS[k].toLowerCase()).join(', ')}. На странице: «${quote}». Сверь числа и сохрани.`;
    } catch (e) { hint.textContent = ''; if (form.isConnected) complain(e); } finally { fill.disabled = false; }
  };
};

// ---------- сравнение ----------
const offerRow = (app, o, currency) => {
  const small = [o.route && between(app.state, o.route), o.route && daysText(o.route), o.own && `${o.own.n} ${plural(o.own.n, 'твой перевод', 'твоих перевода', 'твоих переводов')}, в среднем ${pct(o.own.avg)}`].filter(Boolean);
  const notes = [!o.fits && `<em>сумма вне пределов: ${esc(rangeText(o.route))}</em>`, o.route ? CHECK[D.checkState(app.state, o.route, app.today)] : '<em class="soft">тариф не записан</em>'].filter(Boolean);
  const price = o.route ? `${o.full ? '' : 'от '}${pct(o.pct)}<small>${about(o.lost, currency)}</small>` : `${pct(o.own.avg)}<small>по истории</small>`;
  return `<li class="row static ${o.fits ? '' : 'off'}"><span class="main">${esc(o.name)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}${notes.join('')}</span><span class="amt">${price}</span></li>`;
};
export const compareSheet = (app) => {
  const { state } = app;
  const accounts = D.list(state, 'account');
  const last = D.list(state, 'tx').filter((t) => t.kind === 'transfer' && D.get(state, t.accountId) && D.get(state, t.toAccountId)).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const from = last?.accountId ?? accounts[0].id;
  const opts = accounts.map((a) => [a.id, `${a.name}, ${a.currency}`]);
  sheet({
    title: 'Сравнить способы',
    body: `${select('Со счёта', 'from', opts, from)}${select('На счёт', 'to', opts, last?.toAccountId ?? accounts.find((a) => a.id !== from).id)}
      ${input('Сумма отправки', 'amount', last ? raw(last.amount) : '1000', DEC)}
      <div data-offers></div>`,
    onInput: (v, form) => {
      const amount = D.parseNum(v.amount);
      const list = v.from !== v.to && amount > 0 ? D.offers(state, v.from, v.to, amount) : [];
      const cur = D.get(state, v.from).currency;
      const why = v.from === v.to ? 'Выбери два разных счёта.' : !(amount > 0) ? 'Введи сумму больше нуля.' : 'Для этой пары валют нет ни тарифов, ни переводов. Тариф можно добавить в настройках, в разделе «Справочники».';
      form.querySelector('[data-offers]').innerHTML = list.length ? `<ul class="rows">${list.map((o) => offerRow(app, o, cur)).join('')}</ul><p class="note">Порядок — по известной цене. «От» значит, что известна не вся: итог может быть выше.</p>` : `<p class="note">${why}</p>`;
    },
  });
};
