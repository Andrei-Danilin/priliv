// Кто что видит: резидентства, обмен данными между странами, лимиты и причины возможных ограничений.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { esc, num, pct, day, dayYear, plural, countries, countryName, raw } from './format.js';
import { sheet, over, input, select, check, uid } from './forms.js';
import { tabs, rows } from './lists.js';
import { CHECK } from './catalog.js';

const LAW = TYPES.law.fields;
const PERIOD = { day: 'в день', month: 'в месяц', year: 'в год' };
const STATE = { ...LAW.state.options, home: 'Счёт в этой стране', unknown: 'Неизвестно, правила нет' };
const names = (list) => list.map(countryName).join(', ');
const LOUD = ['blocked', 'expired', 'over'];

// ---------- риски ----------
const riskText = (r) => ({
  blocked: () => [`${r.rule.name}: счёт заблокирован`, `${day(r.date)}, «${r.account.name}». Выбери другой счёт в плане`],
  over: () => [`${r.law.name}: лимит превышен`, `отправлено ${num(r.used)} из ${num(r.law.amount)} ${r.law.currency} ${PERIOD[r.law.period]}`],
  near: () => [`${r.law.name}: лимит почти выбран`, `отправлено ${num(r.used)} из ${num(r.law.amount)} ${r.law.currency} ${PERIOD[r.law.period]}`],
  norate: () => [`${r.law.name}: лимит не посчитать`, 'нет курса для одной из валют'],
  expired: () => [`${r.service.name}: документы истекли`, dayYear(r.date)],
  docs: () => [`${r.service.name}: документы скоро истекут`, dayYear(r.date)],
  residency: () => [`${r.service.name}: резидентство в анкете отличается`, [r.missing.length && `не указано: ${names(r.missing)}`, r.extra.length && `уже не действует: ${names(r.extra)}`].filter(Boolean).join('; ')],
  share: () => [`${r.service.name}: здесь ${pct(r.pct, 0)} всех денег`, 'при блокировке станут недоступны все сразу'],
  opening: () => [`${r.account.name}: начальный остаток не подтверждён`, r.legal ? 'отмечен легальным, документа нет' : 'не указано, откуда эти деньги'],
  income: () => [`${r.account.name}: нет подтверждения у доходов`, `${r.n} ${plural(r.n, 'доход', 'дохода', 'доходов')} за год`],
})[r.kind]();
/** Предупреждение на «Обзоре»: только то, что мешает уже сейчас. */
export const riskAlert = (state, today) => {
  const loud = D.risks(state, today).filter((r) => LOUD.includes(r.kind));
  if (!loud.length) return '';
  const [first] = loud.map(riskText);
  return `<button class="alert warn" data-act="watch" data-part="watch:risks"><b>${esc(first[0])}</b><span>${loud.length > 1 ? `И ещё ${loud.length - 1}. ` : ''}Посмотреть риски</span></button>`;
};

// ---------- общий лист ----------
const seen = (rows) => Object.values(rows.reduce((m, r) => { (m[r.account.id] ??= []).push(r); return m; }, {}));
const seeRow = (app, r, i) => {
  const small = [r.law && LAW.system.options[r.law.system], r.known === false && r.state !== 'home' && 'в анкете сервиса страны нет', r.known === null && r.state !== 'home' && 'анкета сервиса не внесена', !r.current && 'прежнее резидентство в анкете'].filter(Boolean).join(', ');
  const loud = r.state === 'active' || r.state === 'home' ? '' : 'soft';
  const check = r.law ? CHECK[D.checkState(app.state, r.law, app.today)] ?? '' : '';
  const inner = `<span class="main">${esc(countryName(r.to))}${small ? `<small>${esc(small)}</small>` : ''}${check}</span><span class="amt ${loud}">${STATE[r.state]}</span>`;
  return r.state === 'home' ? `<li class="row static">${inner}</li>` : `<li><button type="button" class="row" data-see="${i}">${inner}</button></li>`;
};
export const watchSheet = (app) => {
  const { state, today } = app;
  const risks = D.risks(state, today);
  const { rows: list, blind } = D.visibility(state, today);
  const count = (type, kind) => D.list(state, type).filter((i) => !kind || i.kind === kind).length;
  const none = !D.residencies(state, today).length;
  const s = sheet({
    title: 'Обмен и риски', back: () => watchSheet(app),
    body: tabs('watch', 'Раздел', [{ id: 'risks', name: 'Риски', n: risks.length, body: `<section>${risks.length ? rows('risks', risks.map((r) => { const [a, b] = riskText(r); const inner = `<span class="main">${esc(a)}<small>${esc(b)}</small></span>`; return r.kind === 'opening' ? `<li><button type="button" class="row" data-opening="${esc(r.account.id)}">${inner}</button></li>` : `<li class="row static">${inner}</li>`; }), { must: risks.map((r) => LOUD.includes(r.kind)) }) : '<p class="note">По твоим записям причин для беспокойства не видно.</p>'}</section>` }, { id: 'seen', name: 'Кто узнаёт', body: `<section>${none ? '<p class="note">Добавь налоговое резидентство, и здесь появится, какая страна получает данные о каждом счёте.</p>' : ''}
        ${rows('seen', seen(list).map((rs) => `<li><h4>${esc(rs[0].account.name)}<small>${esc(rs[0].service.name)}, ${esc(countryName(rs[0].service.country))}</small></h4><ul class="rows">${rs.map((r) => seeRow(app, r, list.indexOf(r))).join('')}</ul></li>`), { cls: 'plain' })}
        ${blind.length ? `<p class="note">Страна не указана, обмен неизвестен: ${esc(blind.map((a) => a.name).join(', '))}.</p>` : ''}
        <p class="note">Если данные не передаются, обязанность сообщить о счёте и доходе всё равно может быть. Проверь правила своей страны.</p></section>` }, { id: 'facts', name: 'Сведения', body: `<section>
        <button type="button" class="btn ghost" data-status>${statusLabel(state)}</button>
        <button type="button" class="btn ghost" data-list="exchange">Правила обмена: ${count('law', 'exchange')}</button>
        <button type="button" class="btn ghost" data-list="limit">Лимиты: ${count('law', 'limit')}</button></section>` }]),
  });
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-see],[data-list],[data-status],[data-opening]');
    if (b?.dataset.opening) app.opening(b.dataset.opening);
    else if (b?.matches('[data-status]')) over(() => statusSheet(app));
    else if (b?.dataset.list) over(() => listSheet(app, b.dataset.list));
    else if (b) { const r = list[b.dataset.see]; over(() => FORMS.exchange(app, r.law ?? null, { country: r.service.country, toCountry: r.to })); }
  });
};

// ---------- списки ----------
const period = (i, today) => (i.to ? `${i.to < today ? 'действовало' : 'действует'} до ${dayYear(i.to)}` : i.from ? `с ${dayYear(i.from)}` : '');
const limitFor = (state, l) => [l.serviceId && D.get(state, l.serviceId)?.name, l.routeId && D.get(state, l.routeId)?.name, l.country && countryName(l.country)].filter(Boolean).join(', ');
const LISTS = {
  exchange: { title: 'Правила обмена', add: 'Добавить правило', hint: 'Запиши, передаёт ли страна счёта данные стране твоего резидентства и откуда это известно.',
    row: (app, i) => [`${countryName(i.country)} → ${countryName(i.toCountry)}`, [LAW.system.options[i.system], period(i, app.today)], LAW.state.options[i.state]] },
  limit: { title: 'Лимиты', add: 'Добавить лимит', hint: 'Сколько можно отправить за день, месяц или год. Приложение предупредит, когда выбрано 80%.',
    row: (app, i) => { const { used } = D.limitUse(app.state, i, app.today); return [i.name, [limitFor(app.state, i), used === null ? 'нет курса, сколько отправлено — неизвестно' : `отправлено ${num(used)} ${i.currency}`, period(i, app.today)], `${num(i.amount)} ${i.currency} ${PERIOD[i.period]}`]; } },
};
const lines = (small) => small.filter(Boolean).map((t) => `<small>${esc(t)}</small>`).join('');
const listSheet = (app, key) => {
  const { title, add, hint, row } = LISTS[key];
  const items = D.list(app.state, 'law').filter((i) => i.kind === key).map((i) => ({ i, r: row(app, i) })).sort((a, b) => a.r[0].localeCompare(b.r[0]));
  const s = sheet({ title, back: () => listSheet(app, key), body: `${items.length ? rows(key, items.map(({ i, r: [name, small, amt] }) => `<li><button type="button" class="row ${i.to < app.today ? 'off' : ''}" data-id="${esc(i.id)}"><span class="main">${esc(name)}${lines(small)}${CHECK[D.checkState(app.state, i, app.today)] ?? ''}</span><span class="amt">${esc(amt)}</span></button></li>`)) : `<p class="note">${hint}</p>`}<button type="button" class="btn ghost" data-new>${add}</button>` });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) over(() => FORMS[key](app, D.get(app.state, b.dataset.id))); });
};

// ---------- гражданство и резидентство ----------
const KIND = TYPES.status.fields.kind.options;
// Короткие заголовки: длинный не помещается в шапке листа на телефоне
const STATUS = {
  citizenship: { title: 'Гражданство', add: 'Добавить гражданство', hint: 'Каких стран у тебя паспорт.' },
  residency: { title: 'Резидентство', add: 'Добавить резидентство', hint: 'Где ты платишь налоги как резидент. От этого зависит, какой стране передают данные о счетах.', note: 'Если резидентство сменилось, не удаляй прежнее, а впиши дату окончания.' },
};
/** Подпись кнопки, которая открывает лист: одна и та же в настройках и в «Обмене и рисках». */
export const statusLabel = (state) => `Гражданство и резидентство: ${D.list(state, 'status').length}`;
export const statusSheet = (app) => {
  const row = (i) => `<li><button type="button" class="row ${i.to < app.today ? 'off' : ''}" data-id="${esc(i.id)}"><span class="main">${esc(countryName(i.country))}${lines([period(i, app.today)])}</span></button></li>`;
  // Сначала действующие, внутри по названию страны
  const of = (kind) => D.list(app.state, 'status').filter((i) => i.kind === kind)
    .sort((a, b) => (a.to < app.today) - (b.to < app.today) || countryName(a.country).localeCompare(countryName(b.country)));
  const s = sheet({
    title: 'Обо мне', back: () => statusSheet(app),
    body: Object.entries(STATUS).map(([kind, { add, hint }]) => { const items = of(kind); return `<section><h3>${KIND[kind]}</h3><p class="note">${hint}</p>${items.length ? `<ul class="rows">${items.map(row).join('')}</ul>` : ''}<button type="button" class="btn ghost" data-new="${kind}">${add}</button></section>`; }).join(''),
  });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) over(() => FORMS.status(app, D.get(app.state, b.dataset.id), b.dataset.new)); });
};

// ---------- формы ----------
const dates = (i, a = 'Действует с', b = 'Действует по') => `<div class="two even">${input(a, 'from', i.from ?? '', 'type="date"')}${input(b, 'to', i.to ?? '', 'type="date"')}</div>`;
const checked = (app, item, isNew) => `${input('Источник', 'source', item.source, 'maxlength="300" autocomplete="off" placeholder="Ссылка или описание"')}
  <div class="two even">${input('Проверено', 'checkedOn', isNew ? app.today : item.checkedOn ?? '', 'type="date"')}${input('Проверить снова', 'checkAgain', item.checkAgain ?? '', 'type="date"')}</div>`;
const checkedOf = (v) => ({ from: v.from, to: v.to, source: v.source.trim(), checkedOn: v.checkedOn, checkAgain: v.checkAgain });
const share = (i) => check('Агенту можно читать', 'share', i.share, 'Чат сможет отправить эту запись в выбранный сервис, Claude или Gemini, когда ты о ней спросишь.');
const land = (label, name, value) => select(label, name, [['', 'Выбери'], ...countries()], value ?? '');
/** Сохранить и удалить одинаково у всех трёх видов. */
const actions = (app, item, managed, build) => ({
  onSave: (v) => { const next = { ...carry(item, managed), id: item?.id ?? uid(), ...filled(build(v)) }; app.commit((s) => D.put(s, fresh(next)), 'Сохранено'); },
  onDelete: item && (() => app.commit((s) => D.remove(s, item.id), 'Удалено')),
});
const CHECKED = 'from to source checkedOn checkAgain'.split(' ');
export const FORMS = {
  /** Вид выбран кнопкой, которой открыли форму, и потом не меняется. */
  status: (app, item, kind = item.kind) => sheet({
    title: STATUS[kind].title,
    body: `${land('Страна', 'country', item?.country)}${dates(item ?? {})}
      ${STATUS[kind].note ? `<p class="note">${STATUS[kind].note}</p>` : ''}${share(item ?? {})}`,
    ...actions(app, item, ['kind', 'country', 'from', 'to', 'share'], (v) => ({ type: 'status', kind, country: v.country, from: v.from, to: v.to, share: v.share && true })),
  }),
  exchange: (app, item, preset) => {
    const i = item ?? { system: 'crs', state: 'unclear', ...preset };
    sheet({
      title: item ? 'Правило обмена' : 'Новое правило',
      body: `${land('Страна счёта', 'country', i.country)}${land('Кому передаёт', 'toCountry', i.toCountry)}
        ${select('Система', 'system', Object.entries(LAW.system.options), i.system)}${select('Состояние', 'state', Object.entries(LAW.state.options), i.state)}
        ${checked(app, i, !item)}${dates(i)}${share(i)}`,
      ...actions(app, item, ['kind', 'name', 'country', 'toCountry', 'system', 'state', 'share', ...CHECKED], (v) => ({ share: v.share && true, type: 'law', kind: 'exchange', country: v.country, toCountry: v.toCountry, system: v.system, state: v.state, ...checkedOf(v),
        // Название, которое внёс агент, сохраняется, пока пара стран та же
        name: item?.country === v.country && item?.toCountry === v.toCountry && item?.system === v.system ? item.name : `${LAW.system.options[v.system]}: ${v.country} → ${v.toCountry}` })),
    });
  },
  limit: (app, item) => {
    const { state } = app;
    const i = item ?? { period: 'month' };
    const by = (type, key) => D.list(state, type).sort((a, b) => a.name.localeCompare(b.name)).map((x) => [`${key}:${x.id}`, x.name]);
    const start = i.serviceId ? `serviceId:${i.serviceId}` : i.routeId ? `routeId:${i.routeId}` : i.country ? `country:${i.country}` : '';
    const curs = [...new Set([...D.currencies(state), ...(i.currency ? [i.currency] : [])])].map((c) => [c, c]);
    const targets = [['', 'Выбери'], ...by('service', 'serviceId').map(([k, n]) => [k, `Сервис: ${n}`]), ...by('route', 'routeId').map(([k, n]) => [k, `Способ: ${n}`]), ...countries().map(([c, n]) => [`country:${c}`, `Счета в стране: ${n}`])];
    if (start && !targets.some(([k]) => k === start)) targets.push([start, 'Удалённая запись']);
    sheet({
      title: item ? 'Лимит' : 'Новый лимит', focus: item ? null : '[name=name]',
      body: `${input('Название', 'name', i.name, 'maxlength="60" autocomplete="off"')}${select('На что действует', 'target', targets, start)}
        <div class="two">${input('Сумма', 'amount', raw(i.amount), 'inputmode="decimal" autocomplete="off" placeholder="0"')}${select('Валюта', 'currency', curs, i.currency ?? curs[0][0])}</div>
        ${select('За какой срок', 'period', Object.entries(LAW.period.options), i.period)}
        <p class="note">Считаются только переводы между своими счетами.</p>${checked(app, i, !item)}${dates(i)}`,
      ...actions(app, item, ['kind', 'name', 'serviceId', 'routeId', 'country', 'amount', 'currency', 'period', ...CHECKED], (v) => {
        const amount = item && v.amount === raw(item.amount) ? item.amount : D.parseNum(v.amount);
        if (!(amount > 0)) throw new Error('Сумма: введи число больше нуля');
        const [key, id] = v.target.split(':');
        const target = v.target === start ? { serviceId: i.serviceId, routeId: i.routeId, country: i.country } : { [key]: id };
        return { type: 'law', kind: 'limit', name: v.name.trim(), amount, currency: v.currency, period: v.period, ...checkedOf(v), ...filled(target) };
      }),
    });
  },
};
