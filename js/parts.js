// Части, общие для форм операции и записи плана: выбор счёта и группы, напоминания к записи.
import * as D from './domain.js';
import { esc, dayYear, about, monthName } from './format.js';
import { input } from './fields.js';
import { remindTexts } from './hints.js';
import { chips, showIf, uid } from './sheet.js';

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
/** Группа вписывается или выбирается из списка. Новую заводит readGroup() вместе с записью. */
export const groupInput = (state, value = '', { name = 'group', label = 'Группа', list = true } = {}) => `${input(label, name, value, 'maxlength="123" autocomplete="off" list="groups" placeholder="Скалолазание или Дети / Школа"')}
  ${list ? `<datalist id="groups">${D.groupOptions(state).map(([, name]) => `<option value="${esc(name)}"></option>`).join('')}</datalist>` : ''}`;
/** { id, add }: id группы и записи, которых ещё нет. was — прежняя группа: название не меняли, значит, и она та же, даже если есть тёзка. */
export const readGroup = (state, text = '', was) => (text && text === D.groupName(state, was) ? { id: was, add: [] } : D.groupFor(state, text, [uid(), uid()]));
/** Бюджет или лимит группы, который уменьшит трата с введённой группой. was — прежняя группа. Новой группы ещё нет, поэтому у неё нет и лимита. */
export const budgetOf = (state, tx, text, was) => D.budgetFor(state, { ...tx, groupId: text && text === D.groupName(state, was) ? was : text?.trim() ? D.findGroup(state, text)?.id : undefined });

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
