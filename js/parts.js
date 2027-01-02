// Части, общие для форм операции и записи плана: выбор счёта и группы, напоминания к записи.
import * as D from './domain.js';
import { esc, dayYear, about, monthName } from './format.js';
import { select } from './fields.js';
import { remindTexts } from './hints.js';
import { rows } from './lists.js';
import { adder, chips, over, sheet, showIf, uid } from './sheet.js';

export const accOpts = (state) => D.accountGroups(state).flatMap((g) => g.accounts).map((a) => [a.id, a.name]);
/**
 * «Со счёта» у расхода плана: один счёт, несколько на выбор или «Решу при оплате». ids — отмеченные счета, [''] — решу при оплате.
 * preset — счёт подставило приложение: первое нажатие выбирает другой, а не добавляет к нему.
 * read(form, target) — { accountId, accountIds } для записи.
 */
export const payInput = (state, ids, preset) => {
  let untouched = preset;
  return {
    html: `${chips('Со счёта, можно несколько', 'accountId', [...accOpts(state), ['', 'Решу при оплате']], ids)}
      <p class="note" data-later>В прогнозе сумма уменьшит общий остаток. Счёт выберешь, когда отметишь оплату.</p>
      <p class="note" data-several>Прогноз считает эти счета вместе и предупредит, если на них не хватит денег. С какого платишь, выберешь при оплате.</p>`,
    read: (form, target) => {
      const boxes = [...form.querySelectorAll('[name=accountId]')];
      if (target?.name === 'accountId') {
        const others = boxes.filter((b) => b !== target);
        for (const b of others) if (untouched || !target.value || !b.value) b.checked = false;
        if (untouched || !others.some((b) => b.checked)) target.checked = true; // последний отмеченный не снимается
        untouched = false;
      }
      const chosen = boxes.filter((b) => b.checked).map((b) => b.value);
      showIf(form, '[data-later]', chosen[0] === '');
      showIf(form, '[data-several]', chosen.length > 1);
      return chosen.length > 1 ? { accountId: '', accountIds: chosen } : { accountId: chosen[0] };
    },
  };
};
/** Бюджет или лимит группы, который уменьшит трата с введённой группой. was — прежняя группа. Новой группы ещё нет, поэтому у неё нет и лимита. */
export const budgetOf = (state, tx, text, was) => D.budgetFor(state, { ...tx, groupId: text && text === D.groupName(state, was) ? was : text?.trim() ? D.findGroup(state, text)?.id : undefined });

/**
 * Выбор из известного с кнопкой «+» для нового. Подсказки к текстовому полю (datalist) iPhone не показывает, поэтому список всегда настоящий.
 * opts — названия, value — выбранное, chip — кнопками вместо выпадающего списка, none — подпись пустого выбора, fresh — { label, placeholder, near, max } для adder(),
 * match(текст) — уже известное название, записанное иначе. Добавленное появляется во всех полях листа с тем же kind.
 */
export const pickField = (opts, value = '', { name, label, kind = name, chip = false, none, fresh, match }) => {
  const added = [];
  const more = adder(name, `new${name}`, fresh);
  const all = [...new Set([...opts, value].filter(Boolean))].map((c) => [c, c]);
  return {
    html: `<div class="f adds" data-pick="${kind}">${chip ? chips(label, name, all, value, '', more.plus()) : `<div class="line">${select(label, name, [...(none ? [['', none]] : []), ...all], value)}${more.plus('+', 'btn ghost')}</div>`}${more.line}</div>`,
    bind: (form) => {
      const box = form.querySelector(`[data-more-${name}]`).closest('[data-pick]');
      const radios = () => [...box.querySelectorAll(`[name=${name}]`)];
      more.bind(box, (text) => {
        const known = (chip ? radios() : [...form.elements[name].options]).map((x) => x.value);
        let c = known.find((x) => x.toLowerCase() === text.toLowerCase()) ?? known.find((x) => x && x === match?.(text));
        if (!c) {
          c = text; added.push(c);
          if (chip) box.querySelector(`[data-more-${name}]`).insertAdjacentHTML('beforebegin', `<label><input type="radio" name="${name}" value="${esc(c)}"><span>${esc(c)}</span></label>`);
          else for (const el of form.querySelectorAll(`[data-pick="${kind}"] select`)) el.add(new Option(c, c));
        }
        const el = chip ? radios().find((x) => x.value === c) : form.elements[name];
        if (chip) el.checked = true; else el.value = c;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    },
    check: more.check,
    added: () => added,
  };
};
/** Категория: новая попадает в список владельца вместе с записью. seeds — добавленные в форме, из которой открыли эту. */
export const categoryField = (cats, value, { list = false, seeds = [] } = {}) => {
  const it = pickField([...cats, ...seeds], value, { name: 'category', label: 'Категория', chip: !list, fresh: { label: 'Добавить категорию', placeholder: 'Новая категория', near: 'категорией' } });
  const fresh = () => [...seeds, ...it.added()];
  return { ...it, fresh, save: (state, category) => (fresh().includes(category) ? D.addCategory(state, category) : state) };
};
export const NO_GROUP = 'Без группы';
/** Группа по полному названию: «Школа» или «Дети / Школа». Новую заводит read() вместе с записью. */
export const groupField = (state, value, name = 'group') => {
  const it = pickField(D.groupOptions(state).map(([, x]) => x), value, {
    name, label: 'Группа', kind: 'group', none: NO_GROUP, fresh: { label: 'Добавить группу', placeholder: 'Школа или Дети / Школа', near: 'группой', max: 123 },
    match: (text) => D.groupName(state, D.findGroup(state, text)?.id),
  });
  return {
    ...it,
    /** { id, add }: id группы и записи, которых ещё нет. was — прежняя группа: название не меняли, значит, и она та же, даже если есть тёзка. known — state вместе с ещё не записанными группами. */
    read: (v, was, known = state) => {
      it.check(v);
      return v[name] && v[name] === D.groupName(known, was) ? { id: was, add: [] } : D.groupFor(known, v[name], [uid(), uid()]);
    },
  };
};

/** Список записей: запись открывается поверх него, после неё список собирается заново (again). */
export const listSheet = (again, title, items, row, hint, add, open) => {
  const s = sheet({ title, back: again, add, body: `${items.length ? rows(title, items.map((i) => `<li><button type="button" class="row" data-id="${esc(i.id)}">${row(i)}</button></li>`)) : `<p class="note">${hint}</p>`}` });
  s.form.addEventListener('click', (e) => { const b = e.target.closest('[data-id],[data-new]'); if (b) over(() => open(b.dataset.id)); });
};

const MONTHS = 6;
/** Итоги группы или человека по D.groupStats() и D.personStats(). */
export const statRows = (x, today) => {
  const month = D.monthOf(today);
  const both = (t, rough = '') => [t.expense && `<span>${rough}−${about(t.expense, t.currency)}</span>`, t.income && `<span class="income">+${about(t.income, t.currency)}</span>`].filter(Boolean).join('<br>');
  const now = x.months.find((m) => m.month === month);
  const row = (title, note, sum) => `<li class="row static"><span class="main">${title}${note ? `<small>${note}</small>` : ''}</span><span class="amt">${sum || '—'}</span></li>`;
  const past = x.months.filter((m) => m.month !== month).slice(0, MONTHS);
  const missing = [...new Set([x.monthly, x.left, ...x.months].flatMap((t) => t.missing))];
  return `<ul class="rows">${row('В среднем за месяц', 'по плану, без разовых', both(x.monthly, x.approx ? '≈ ' : ''))}${row(monthName(month), 'уже прошло', now && both(now))}${row('Ещё ожидается', 'до конца месяца, вместе с неотмеченным', both(x.left, x.approx && x.left.expense ? '≈ ' : ''))}</ul>
    ${past.length ? `<h3>Прошлые месяцы</h3><ul class="rows">${past.map((m) => row(`${monthName(m.month)} ${m.month.slice(0, 4)}`, '', both(m))).join('')}</ul>` : ''}
    ${missing.length ? `<p class="note">Без ${esc(missing.join(', '))}: нет курса.</p>` : ''}`;
};

/**
 * Кнопка «Добавить напоминание» и несделанные напоминания записи. link — к чему они относятся: { ruleId } или { txId }.
 * Без link запись ещё не сохранена: напоминания ждут здесь, и save() кладёт их вместе с ней.
 * about(values) — { item, date }: по ним предлагаются текст и день.
 */
export const remindBlock = (app, link, about) => {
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
    drafted: () => drafts.length > 0,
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
export const KEPT = 'Точно удалить? Напоминания останутся';
