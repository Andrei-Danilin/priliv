// Части, общие для форм операции и записи плана: выбор счёта и группы, напоминания к записи.
import * as D from './domain.js';
import { esc, dayYear } from './format.js';
import { select } from './fields.js';
import { remindTexts } from './hints.js';

export const accOpts = (state) => D.accountGroups(state).flatMap((g) => g.accounts).map((a) => [a.id, a.name]);
/** Выбор группы. Групп ещё нет — поля нет: их заводят в «Плане» составным расходом. */
export const groupSelect = (state, id) => (D.list(state, 'group').length ? select('Группа', 'groupId', [['', 'Без группы'], ...D.groupOptions(state)], D.get(state, id)?.id ?? '') : '');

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
