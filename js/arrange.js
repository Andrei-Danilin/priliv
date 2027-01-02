// Навести порядок в уже внесённом: разложить записи по группам и людям, разделить одну операцию на части.
import * as D from './domain.js';
import { fresh, filled } from './schema.js';
import { esc, about, dayYear, field, freqText, money, plural } from './format.js';
import { low, words } from './notes.js';
import { rows, tabs } from './lists.js';
import { sheet, input, select, seg, showIf, uid, NUM } from './sheet.js';
import { groupField } from './parts.js';
import { whoKit } from './who.js';

const sign = { income: '+', expense: '−' };

/** Лист остаётся открытым после каждой порции. keep — что ввели в прошлой: { group, q }. */
export const arrangeSheet = (app, keep = {}) => {
  const { state, today } = app;
  const free = D.ungrouped(state);
  const all = [...free.tx, ...free.rule];
  const kit = whoKit(state);
  const who = kit.picker({});
  const groups = groupField(state, keep.group);
  const marked = new Set();
  const nameOf = (i) => (i.type === 'rule' ? i.name : D.itemName(i));
  const about1 = (i) => (i.type === 'rule' ? [freqText(i), i.category] : [dayYear(i.date), i.category !== nameOf(i) && i.category, D.get(state, i.accountId)?.name]).filter(Boolean).join(', ');
  const text = new Map(all.map((i) => [i.id, low([nameOf(i), about1(i)].join(' '))]));
  const found = (list, q) => list.filter((i) => words(q).every((w) => text.get(i.id).includes(w)));
  const row = (i) => `<li><label class="row pick"><input type="checkbox" data-id="${esc(i.id)}" ${marked.has(i.id) ? 'checked' : ''}><span class="main">${esc(nameOf(i))}<small>${esc(about1(i))}</small></span><span class="amt ${i.kind}">${D.isApprox(i) ? '≈ ' : sign[i.kind]}${i.type === 'rule' ? about(D.amountAt(i, today), i.currency) : money(i.amount, D.get(state, i.accountId)?.currency ?? '')}</span></label></li>`;
  const body = (type, q) => {
    const list = found(free[type], q);
    return list.length ? `${list.length > 1 ? `<button type="button" class="link" data-all="${type}">Отметить все: ${list.length}</button>` : ''}${rows(`arrange-${type}`, list.map(row), { must: list.map((i) => marked.has(i.id)) })}` : `<p class="note">${free[type].length ? 'Ничего не нашлось.' : 'Все записи уже в группах.'}</p>`;
  };
  const panel = (type) => `<div data-list="${type}">${body(type, keep.q ?? '')}</div>`;
  const s = sheet({
    title: 'Группы и люди', save: 'Разложить',
    body: !all.length ? '<p class="note">Все записи уже в группах.</p>' : `<p class="note">Отметь записи, выбери группу или людей. Суммы и остатки не изменятся.</p>
      ${groups.html}
      ${who.wrap(`<div data-even>${seg('even', [['1', 'Каждому поровну'], ['', 'На всех вместе']], '1')}</div>`)}
      <p class="lead" data-count role="status"></p>
      ${input('Найти', 'q', keep.q, 'type="search" autocomplete="off" autocapitalize="off" enterkeyhint="search" placeholder="Название, категория, счёт"')}
      ${tabs('arrange', 'Что разложить', [{ id: 'tx', name: 'Операции', n: free.tx.length, body: panel('tx') }, { id: 'rule', name: 'План', n: free.rule.length, body: panel('rule') }])}`,
    onInput: (v, form, target) => {
      if (!all.length) return;
      if (target?.dataset.id) marked[target.checked ? 'add' : 'delete'](target.dataset.id);
      if (target?.name === 'q') for (const el of form.querySelectorAll('[data-list]')) el.innerHTML = body(el.dataset.list, v.q);
      showIf(form, '[data-even]', who.ids(v).length > 1);
      const n = marked.size;
      form.querySelector('[data-count]').textContent = n ? `Отмечено: ${n} ${plural(n, 'запись', 'записи', 'записей')}` : '';
    },
    onSave: (v) => {
      if (!all.length) return true;
      if (!marked.size) throw new Error('Отметь хотя бы одну запись');
      who.check(v);
      const ids = who.ids(v);
      const group = groups.read(v);
      if (!group.id && !ids.length) throw new Error('Выбери группу или отметь людей');
      app.commit((x) => D.arrange(D.putAll(x, [...group.add, ...kit.added(ids)]), [...marked], { groupId: group.id, who: ids, even: !!v.even }), `Разложено: ${marked.size}`);
      arrangeSheet(app, { group: v.group, q: v.q });
      return false;
    },
  });
  if (keep.group !== undefined || !all.length) s.form.querySelector('[data-close]').textContent = 'Закрыть';
  if (!all.length) { s.form.querySelector('[type=submit]').hidden = true; return s; }
  who.bind(s.form);
  groups.bind(s.form);
  s.form.elements.q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } }); // поиск, а не сохранение
  s.form.addEventListener('click', (e) => {
    const type = e.target.closest('[data-all]')?.dataset.all;
    if (!type) return;
    const q = s.form.elements.q.value;
    const list = found(free[type], q); const on = !list.every((i) => marked.has(i.id));
    for (const i of list) marked[on ? 'add' : 'delete'](i.id);
    s.form.querySelector(`[data-list=${type}]`).innerHTML = body(type, q);
    s.form.dispatchEvent(new Event('input'));
  });
  return s;
};

const PARTS = 6;
/** Разделить одно списание: такси и занятия, товары разным людям. done() закрывает форму самой операции, в ней уже старая сумма. */
export const splitSheet = (app, tx, done) => {
  const { state } = app;
  const cur = D.get(state, tx.accountId)?.currency ?? '';
  const cats = [...new Set([...D.categories(state), ...(tx.category ? [tx.category] : [])])];
  const ids = [tx.id, ...Array.from({ length: PARTS - 1 }, uid)];
  const kit = whoKit(state);
  const who = ids.map((_, n) => kit.block({ key: String(n), field: `amount${n}`, together: n > 0, ...(!n && { people: tx.people, amount: tx.amount }) }));
  const groups = ids.map((_, n) => groupField(state, D.groupName(state, tx.groupId), `group${n}`));
  let open = 2;
  let rest = true; // первая часть — всё, что не ушло в остальные, пока её сумму не вписали руками
  const part = (n) => `<fieldset class="part" data-part="${n}"><legend>Часть ${n + 1}</legend>
    ${input('Что', `note${n}`, n ? '' : tx.note, `maxlength="120" autocomplete="off" placeholder="${n ? 'Такси' : 'Занятия'}"`)}
    <div class="two even">${input('<i data-sumname>Сумма</i>', `amount${n}`, n ? '' : field(who[0].shown), `${NUM} placeholder="0"`)}${tx.kind === 'expense' ? select('Категория', `category${n}`, cats.map((c) => [c, c]), tx.category ?? 'Другое') : ''}</div>
    ${groups[n].html}${who[n].html}</fieldset>`;
  const sum = (v, n) => D.parseNum(who[n].read(v).amount);
  const s = sheet({
    title: 'На части', save: 'Разделить',
    body: `<p class="lead">${money(tx.amount, cur)}, ${dayYear(tx.date)}</p><p class="note">Дата и счёт у частей те же, остаток счёта не изменится.</p>
      ${ids.map((_, n) => part(n)).join('')}
      <button type="button" class="btn ghost" data-morepart>Ещё часть</button><p class="lead" data-left role="status"></p>`,
    onInput: (v, form, target) => {
      if (/^(amount0|own0_\d+)$/.test(target?.name ?? '')) rest = false;
      showIf(form, '[data-morepart]', open < PARTS);
      const totals = ids.map((_, n) => {
        const at = form.querySelector(`[data-part="${n}"]`);
        at.hidden = n >= open;
        const x = D.parseNum(who[n].sync(v, form, target, { cur }));
        at.querySelector('[data-sumname]').textContent = who[n].each(v) ? 'Сумма каждому' : 'Сумма';
        return n < open && x > 0 ? x : 0;
      });
      const others = totals.slice(1).reduce((a, b) => a + b, 0);
      if (rest && target && tx.amount > others) {
        who[0].set(form, D.round8(tx.amount - others));
        who[0].sync(Object.fromEntries(new FormData(form)), form, null, { cur });
        totals[0] = tx.amount - others;
      }
      const left = tx.amount - totals.reduce((a, b) => a + b, 0);
      form.querySelector('[data-left]').innerHTML = Math.abs(left) < 1e-7 ? '' : left > 0 ? `Осталось разделить ${money(left, cur)}` : `Лишние ${money(-left, cur)}`;
    },
    onSave: (v) => {
      let known = state; const add = [];
      const parts = ids.slice(0, open).flatMap((id, n) => {
        if (n && !v[`amount${n}`].trim() && !v[`note${n}`].trim()) return [];
        const amount = sum(v, n);
        if (!(amount > 0)) throw new Error(`Часть ${n + 1}: введи сумму больше нуля`);
        const group = groups[n].read(v, tx.groupId, known); // одинаковая новая группа в двух частях — одна группа
        known = D.putAll(known, group.add); add.push(...group.add);
        return [{ id, amount, ...filled({ note: v[`note${n}`].trim(), category: v[`category${n}`], groupId: group.id }), ...(who[n].read(v).people && { people: who[n].read(v).people }) }];
      });
      D.splitTx(state, tx.id, parts); // проверка сумм до записи
      for (const p of parts) fresh({ ...tx, ...p });
      app.commit((x) => D.splitTx(D.putAll(x, [...add, ...kit.added(...parts.map((p) => p.people))]), tx.id, parts), `Разделено на ${parts.length} ${plural(parts.length, 'часть', 'части', 'частей')}`);
      done();
    },
  });
  for (const x of [...who, ...groups]) x.bind(s.form);
  s.form.querySelector('[data-morepart]').onclick = () => { open += 1; s.form.dispatchEvent(new Event('input')); s.form.elements[`note${open - 1}`].focus(); };
  return s;
};
