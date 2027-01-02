// Листы групп: новый составной расход или доход одним действием, сама группа с частями и итогами, выбор записей из плана.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { esc, plural, about, freqText, monthFacts, paidMark, loadHead, loadRow, loadText } from './format.js';
import { fold, movable, rows, tabs } from './lists.js';
import { guessCategory } from './hints.js';
import { sheet, over, input, select, check, uid, showIf } from './sheet.js';
import { accOpts, payInput, pickField, statRows } from './parts.js';
import { whoKit } from './who.js';
import { readRepeat, FREQ } from './repeat.js';

const NUM = 'inputmode="decimal" autocomplete="off" data-num placeholder="0"';
const MAX = TYPES.group.fields.name.max;
const PARTS = 6; // частей на листе новой группы, остальные добавляются потом
const NOWHERE = 'Никуда, сама по себе';
const WORDS = {
  expense: { title: 'Составной расход', name: 'Скалодром, школа, машина', parent: 'Ребёнок, дом', parts: ['Занятия', 'Дорога'], add: 'Добавить расход' },
  income: { title: 'Составной доход', name: 'Работодатель, проект', parent: 'Работа', parts: ['Зарплата', 'Премия'], add: 'Добавить доход' },
};
const nameInput = (label, name, value, placeholder) => input(label, name, value, `maxlength="${MAX}" autocomplete="off" placeholder="${placeholder}"`);
const ruleNote = (state, r) => [r.byGroup ? 'лимит на всю группу' : freqText(r), !r.byGroup && r.category, r.paused && 'на паузе'].filter(Boolean).map(esc).join(', ');
const amount = (r, today) => `${D.isApprox(r) ? '≈ ' : ''}${r.kind === 'income' ? '+' : '−'}${about(D.amountAt(r, today), r.currency)}`;

/** Записи плана, которые можно взять в группу: действующие доходы и расходы не из неё. */
const spare = (app, id, kind) => {
  const active = D.activeRules(app.state, app.today); const of = D.grouper(app.state);
  return D.list(app.state, 'rule').filter((r) => (kind ? r.kind === kind && !of(r) : r.kind !== 'transfer' && of(r) !== id) && active.has(r.id)).sort((a, b) => a.name.localeCompare(b.name));
};
const pickRules = ({ state, today }, list) => rows('group-take', list.map((r, i) => `<li><label class="row pick"><input type="checkbox" name="take${i}"><span class="main">${esc(r.name)}<small>${[esc(D.groupName(state, r.groupId)), ruleNote(state, r)].filter(Boolean).join(', ')}</small></span><span class="amt ${r.kind}">${amount(r, today)}</span></label></li>`));
const taken = (v, list) => list.filter((r, i) => v[`take${i}`]).map((r) => r.id);

// ---------- новая группа ----------
export const newGroup = (app, { kind = 'expense', parent } = {}) => {
  const { state, today } = app;
  if (!D.list(state, 'account').length) return app.account();
  const w = WORDS[kind];
  const spend = kind === 'expense';
  const id = uid(); const parentId = uid();
  const list = spare(app, id, kind);
  const roots = D.list(state, 'group').filter((g) => !D.parentGroup(state, g));
  const last = D.list(state, 'rule').filter((r) => r.kind === kind && D.payers(state, r).length).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const own = last ? D.payers(state, last) : [D.accountGroups(state)[0].accounts[0]];
  const pay = spend ? payInput(state, own.map((a) => a.id), true) : null;
  const currency = select('Валюта', 'currency', D.currencies(state).map((c) => [c, c]), own[0].currency);
  const cats = D.categories(state);
  const ids = Array.from({ length: PARTS }, uid);
  const up = parent ? null : pickField(roots.map((g) => g.name), '', { name: 'parent', label: 'Входит в', none: NOWHERE, fresh: { label: 'Добавить верхнюю группу', placeholder: w.parent, near: '«Входит в»', max: MAX } });
  let open = 2;
  let curTouched = false;
  const kit = whoKit(state);
  // Первая часть обычно на каждого, следующие, например дорога, общие
  const who = ids.map((_, n) => kit.block({ key: String(n), field: `amount${n}`, together: n > 0 }));
  const touched = new Set(); // категории, выбранные руками
  const part = (n) => `<fieldset class="part" data-part="${n}"><legend>Часть ${n + 1}</legend>
    ${input('Что', `name${n}`, '', `maxlength="60" autocomplete="off" placeholder="${w.parts[n] ?? 'Ещё одна сумма'}"`)}
    <div class="two short">${input('<i data-sumname>Сумма</i>', `amount${n}`, '', NUM)}${select('Как часто', `freq${n}`, FREQ.filter(([f]) => f !== 'budget' && f !== 'custom'), n === 1 && spend ? 'week1' : 'month1')}</div>
    <div class="two even">${input('Ближайшая дата', `start${n}`, today, 'type="date"')}${spend ? select('Категория', `category${n}`, cats.map((c) => [c, c]), cats.includes('Другое') ? 'Другое' : cats[0]) : ''}</div>
    ${who[n].html}
    ${spend ? check('Сумма примерная', `approx${n}`, false, 'Каждый раз выходит по-разному, например такси.') : ''}</fieldset>`;
  /** Заполненные части. Недописанная — ошибка, пустая пропускается. */
  const read = (v) => ids.flatMap((rid, n) => {
    const [name, sum] = [v[`name${n}`].trim(), v[`amount${n}`].trim()];
    if (!name && !sum) return [];
    if (!name) throw new Error(`Часть ${n + 1}: дай название`);
    const { amount: whole, people } = who[n].read(v);
    const value = D.parseNum(whole);
    if (!(value > 0)) throw new Error(`${name}: введи сумму больше нуля`);
    if (!v[`start${n}`]) throw new Error(`${name}: укажи дату`);
    const r = { id: rid, type: 'rule', kind, name, amount: value, currency: v.currency, ...(v.accountId && { accountId: v.accountId }), ...(v.accountIds && { accountIds: v.accountIds }), ...readRepeat({ freq: v[`freq${n}`] }), start: v[`start${n}`], ...(spend && { category: v[`category${n}`] }), ...(people && { people }) };
    if (v[`approx${n}`] && D.canApprox(r)) r.approx = true;
    return [fresh(r)];
  });
  const s = sheet({
    title: w.title, focus: '[name=name]',
    body: `${nameInput('Название', 'name', '', w.name)}
      ${parent ? `<p class="note">Входит в «${esc(parent.name)}».</p>` : up.html}
      ${pay ? `${pay.html}${currency}` : `<div class="two even">${select('На счёт', 'accountId', accOpts(state), own[0].id)}${currency}</div>`}
      ${ids.map((_, n) => part(n)).join('')}
      <button type="button" class="btn ghost" data-morepart>Ещё часть</button>
      ${list.length ? `<details class="more"><summary>Взять из плана</summary>${pickRules(app, list)}</details>` : ''}
      <p class="lead" data-total role="status"></p>`,
    onInput: (v, form, target) => {
      if (pay) Object.assign(v, pay.read(form, target));
      form.querySelectorAll('[data-part]').forEach((n, i) => { n.hidden = i >= open; });
      showIf(form, '[data-morepart]', open < PARTS);
      const [, key, n] = /^(category|name|freq)(\d)$/.exec(target?.name ?? '') ?? [];
      if (target?.name === 'currency') curTouched = true;
      if (target?.name === 'accountId' && v.accountId && !curTouched) v.currency = form.elements.currency.value = D.get(state, v.accountId).currency;
      if (key === 'category') touched.add(n);
      if (key === 'name' && spend && !touched.has(n)) { const c = guessCategory(state, target.value); if (c) v[`category${n}`] = form.elements[`category${n}`].value = c; }
      form.querySelectorAll('[data-part]').forEach((at, i) => {
        if (i) who[i].copy(form, v, who[0].ids(v));
        who[i].sync(v, form, target, { cur: v.currency });
        at.querySelector('[data-sumname]').textContent = who[i].each(v) ? 'Сумма каждому' : 'Сумма';
      });
      let text = '';
      try {
        const load = D.groupLoad(state, [...read(v), ...taken(v, list).map((x) => D.get(state, x))], today);
        text = loadText(load, kind) && `Всего ${loadText(load, kind)}`;
      } catch { /* часть ещё вводят, ошибку покажет сохранение */ }
      form.querySelector('[data-total]').innerHTML = text;
    },
    onSave: (v, form) => {
      if (pay) Object.assign(v, pay.read(form));
      up?.check(v);
      const group = fresh({ id, type: 'group', ...filled({ name: v.name.trim(), parentId: parent?.id }) });
      const rules = read(v); const take = taken(v, list);
      if (!rules.length && !take.length) throw new Error('Добавь хотя бы одну часть');
      app.commit((x) => D.saveGroup(D.putAll(x, kit.added(...rules.map((r) => r.people))), group, { parent: v.parent, parentId, rules, take }), 'Добавлено в план');
    },
  });
  for (const w of who) w.bind(s.form);
  up?.bind(s.form);
  s.form.querySelector('[data-morepart]').onclick = () => { open += 1; s.form.dispatchEvent(new Event('input')); s.form.elements[`name${open - 1}`].focus(); };
  return s;
};

/** Перенести записи плана в группу. */
const takeSheet = (app, group) => {
  const list = spare(app, group.id);
  sheet({
    title: 'Взять из плана', save: 'Добавить',
    body: `<p class="note">Выбранные записи и все их операции войдут в «${esc(group.name)}». Суммы и даты не изменятся.</p>${list.length ? pickRules(app, list) : '<p class="note">Других доходов и расходов в плане нет.</p>'}`,
    onSave: (v) => {
      const take = taken(v, list);
      if (!take.length) throw new Error('Отметь хотя бы одну запись');
      app.commit((s) => take.reduce((x, id) => D.moveRule(x, id, group.id), s), 'Добавлено в группу');
    },
  });
};

// ---------- все группы ----------
/** Тёзка на том же месте: вписанное в форме название попало бы не в ту группу. */
const single = (state, next) => {
  if (D.list(state, 'group').some((g) => g.id !== next.id && g.name.toLowerCase() === next.name.toLowerCase() && (D.parentGroup(state, g)?.id ?? '') === (next.parentId ?? ''))) throw new Error('Такая группа уже есть');
};
const parentSelect = (roots, value = '') => (roots.length ? select('Входит в', 'parentId', [['', NOWHERE], ...roots.map((g) => [g.id, g.name])], value) : '');
/** Строка записи плана, нажатие открывает её форму. done — её оплата за этот месяц из D.paidEvents(). */
const ruleRow = ({ state, today }, r, on, done) => `<li><button type="button" class="row ${on ? '' : 'off'}" data-rule="${esc(r.id)}"><span class="main">${esc(r.name)}<small>${ruleNote(state, r)}</small>${done ? paidMark(done, true) : ''}</span><span class="amt ${r.kind}">${amount(r, today)}</span></button></li>`;
/** Все группы со своими записями плана: завести, открыть состав, перенести запись в другую группу. Законченных записей тут нет. */
const board = (app, kind) => {
  const { state, today } = app;
  const active = D.activeRules(state, today);
  const byName = (xs) => xs.sort((a, b) => a.name.localeCompare(b.name));
  const among = byName(D.list(state, 'rule').filter((r) => r.kind !== 'transfer' && (active.has(r.id) || r.paused)));
  const { groups, loose } = D.groupTree(state, among.filter((r) => r.kind === kind), { empty: true, among });
  const line = (r) => ({ id: r.id, html: movable(r.id, ruleRow(app, r, active.has(r.id))) });
  const place = (xs) => D.inOrder(state, kind, xs);
  const list = (key, xs, o) => rows(key, xs.map((x) => x.html), { drag: kind, must: xs.map((x) => x.must), ...o }); // под «Показать ещё» уходят только записи
  const box = ({ group: g, parts, inner = [] }) => {
    const all = [...parts, ...inner.flatMap((x) => x.parts)];
    const key = `board-${kind}-${g.id}`;
    return { id: g.id, must: true, html: movable(g.id, `<li data-into="${esc(g.id)}" data-name="${esc(g.name)}">${fold(key, `<span class="main">${esc(g.name)}<small>${all.length ? `${all.length} ${plural(all.length, 'запись', 'записи', 'записей')}` : 'пока пусто'}</small></span><span class="amt">${loadHead(D.groupLoad(state, all.filter((r) => active.has(r.id)), today), kind)}</span>`,
      list(key, [{ must: true, html: `<li><button type="button" class="row" data-g="${esc(g.id)}" aria-label="Состав и итоги: ${esc(g.name)}"><span class="main link">Состав и итоги</span></button></li>` }, ...place([...inner.map(box), ...parts.map(line)])], { cls: 'rows inner' }), false, 'tree')}</li>`) };
  };
  const tops = groups.map(box);
  return `<div data-across>${tops.length ? list(`board-${kind}`, place(tops)) : '<p class="note">Группа собирает расходы и доходы на одно дело: «Ребёнок», «Машина», «Работа».</p>'}
    ${tops.length || loose.length ? `<section data-into="" data-name="Без группы"><h3>Без группы</h3>${loose.length ? list(`board-loose-${kind}`, place(loose.map(line))) : '<p class="note">Все записи в группах. Чтобы убрать запись из группы, перетащи её сюда.</p>'}</section>` : ''}</div>`;
};
export const groupsSheet = (app) => {
  const draw = () => tabs('board', 'Что показать', [{ id: 'expense', name: 'Расходы', body: board(app, 'expense') }, { id: 'income', name: 'Доходы', body: board(app, 'income') }]);
  const s = sheet({
    title: 'Группы', add: 'Добавить группу', back: () => { s.form.querySelector('[data-board]').innerHTML = draw(); },
    body: `<p class="note">Перетащи запись в другую группу: мышкой сразу, пальцем после короткого удержания.</p><div data-board>${draw()}</div>`,
  });
  s.form.querySelector('[data-close]').textContent = 'Закрыть';
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g],[data-rule],[data-new]');
    if (!b) return;
    const { g, rule } = b.dataset;
    if (rule) app.open(D.get(app.state, rule)); else over(() => (g ? groupSheet(app, g) : groupForm(app)));
  });
  return s;
};
/** Пустая группа без частей: записи в неё добавят потом. */
const groupForm = (app) => sheet({
  title: 'Новая группа', focus: '[name=name]',
  body: `${nameInput('Название', 'name', '', WORDS.expense.name)}${parentSelect(D.list(app.state, 'group').filter((g) => !D.parentGroup(app.state, g)))}`,
  onSave: (v) => {
    const next = fresh({ id: uid(), type: 'group', ...filled({ name: v.name.trim(), parentId: v.parentId }) });
    single(app.state, next);
    app.commit((x) => D.put(x, next), 'Группа добавлена');
  },
});

// ---------- группа ----------
/** Есть ли у группы лимит, который ещё не закончился. */
const limits = (state, today, id) => D.list(state, 'rule').some((r) => r.byGroup && r.groupId === id && !(r.end && r.end < today));
export const groupSheet = (app, id) => {
  const first = D.get(app.state, id);
  if (!first) return undefined;
  const inner = () => D.innerGroups(app.state, id);
  const kindOf = () => { const has = D.inGroup(app.state, id); const rs = D.list(app.state, 'rule').filter(has); return rs.length && rs.every((r) => r.kind === 'income') ? 'income' : 'expense'; };
  const parts = () => {
    const { state, today } = app;
    const of = D.grouper(state); const active = D.activeRules(state, today);
    const done = Object.fromEntries(D.paidEvents(state, today, `${D.monthOf(today)}-01`, '9999').filter((e) => !e.spread).map((e) => [e.ruleId, e]));
    const { paid, left } = D.groupStats(state, id, today);
    const rough = D.list(state, 'rule').some((r) => D.isApprox(r) && D.inGroup(state, id)(r));
    const facts = monthFacts(D.monthOf(today), [paid.expense, paid.n ? paid.currency : left.currency], [left.expense, left.n ? left.currency : paid.currency], rough && left.expense);
    const list = [...inner().map((g) => {
      const has = D.inGroup(state, g.id); const load = D.groupLoad(state, D.list(state, 'rule').filter((r) => active.has(r.id) && has(r)), today);
      return { id: g.id, html: `<li><button type="button" class="row" data-g="${esc(g.id)}"><span class="main">${esc(g.name)}</span><span class="amt">${['expense', 'income'].map((k) => loadRow(load, k)).join('')}</span></button></li>` };
    }), ...D.list(state, 'rule').filter((r) => of(r) === id).sort((a, b) => active.has(b.id) - active.has(a.id) || a.name.localeCompare(b.name))
      .map((r) => ({ id: r.id, html: ruleRow(app, r, active.has(r.id), done[r.id]) }))];
    return `${facts ? `<dl class="facts">${facts}</dl>` : ''}${list.length ? rows('group-parts', D.inOrder(state, kindOf(), list).map((x) => x.html)) : '<p class="note">Частей пока нет.</p>'}
      <button type="button" class="btn ghost" data-x="part">${WORDS[kindOf()].add}</button><button type="button" class="btn ghost" data-x="take">Взять из плана</button>
      ${kindOf() === 'expense' && !limits(state, today, id) ? '<button type="button" class="btn ghost" data-x="limit">Лимит на месяц для группы</button>' : ''}
      ${D.parentGroup(state, D.get(state, id)) ? '' : '<button type="button" class="btn ghost" data-x="inner">Составной расход или доход внутри</button>'}`;
  };
  const sums = () => {
    return `${statRows(D.groupStats(app.state, id, app.today), app.today)}
      <button type="button" class="btn ghost" data-x="ops">Все операции группы</button>`;
  };
  const roots = D.list(app.state, 'group').filter((g) => g.id !== id && !D.parentGroup(app.state, g));
  const draw = (form) => { form.querySelector('[data-parts]').innerHTML = parts(); form.querySelector('[data-sums]').innerHTML = sums(); };
  const s = sheet({
    title: 'Группа',
    back: () => { if (D.get(app.state, id)) draw(s.form); else s.close(); },
    body: `${nameInput('Название', 'name', first.name, WORDS.expense.name)}
      ${inner().length ? '' : parentSelect(roots, D.parentGroup(app.state, first)?.id)}
      ${tabs('group', 'Раздел группы', [{ id: 'parts', name: 'Состав', body: '<div data-parts></div>' }, { id: 'sums', name: 'Итоги', body: '<div data-sums></div>' }])}`,
    onSave: (v) => {
      const now = D.get(app.state, id);
      const kept = v.parentId === undefined ? now.parentId : v.parentId;
      const next = fresh({ ...carry(now, ['name', 'parentId']), id, type: 'group', ...filled({ name: v.name.trim(), parentId: kept }) });
      if (next.name === now.name && (next.parentId ?? '') === (now.parentId ?? '')) return;
      single(app.state, next);
      app.commit((x) => D.put(x, next), 'Сохранено');
    },
    onDelete: () => app.commit((x) => D.removeGroup(x, id), 'Группа удалена'),
    sure: 'Точно удалить? Записи плана и операции останутся',
  });
  draw(s.form);
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-x],[data-g],[data-rule]');
    if (!b) return;
    const { x, g, rule } = b.dataset;
    if (g) over(() => groupSheet(app, g));
    if (rule) app.open(D.get(app.state, rule));
    if (x === 'part' || x === 'limit') {
      const like = D.list(app.state, 'rule').filter(D.inGroup(app.state, id)).sort((a, c) => c.updatedAt - a.updatedAt)[0];
      app.planPart({ kind: kindOf(), preset: { groupId: id, ...(x === 'limit' && { name: 'Прочие траты', freq: 'budget', byGroup: true }), ...(like && filled({ accountId: D.get(app.state, like.accountId)?.id, accountIds: like.accountIds, currency: like.currency })) } });
    }
    if (x === 'take') over(() => takeSheet(app, D.get(app.state, id)));
    if (x === 'inner') over(() => newGroup(app, { kind: kindOf(), parent: D.get(app.state, id) }));
    if (x === 'ops') app.showOps(id);
  });
  return s;
};
