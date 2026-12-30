// Лист своего напоминания: срок без суммы. Расходы и декларации приходят в «Напоминания» сами.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { esc, day, dayYear } from './format.js';
import { sheet, input, check, uid, showIf } from './sheet.js';
import { repeatInputs, repeatFields, readRepeat } from './repeat.js';

const FORM = 'name start freq interval before note approx'.split(' ');
const { def: BEFORE, max: MAX } = TYPES.reminder.fields.before;

/** Отметить ближайшую дату сделанной. */
export const doneReminder = (app, id) => {
  const r = D.get(app.state, id);
  const date = r && D.nextOwn(r, app.today);
  if (!date) return;
  const next = D.nextOwn({ ...r, doneTo: date }, app.today);
  app.commit((s) => D.put(s, { ...D.get(s, id), doneTo: date }), next ? `Отмечено, следующий раз ${dayYear(next)}` : 'Отмечено');
};

/**
 * item — напоминание, которое правят. about — откуда открыли форму: { link, date, texts }.
 * keep(id, запись) — сохранить не в данные, а в форму ещё не сохранённой записи; без записи — удалить.
 */
export const reminderForm = (app, { item: r, about, keep } = {}) => {
  const id = r?.id ?? uid();
  const open = r && D.nextOwn(r, app.today);
  const shown = open ?? r?.start ?? about?.date ?? app.today;
  const source = r && !about && D.remindedItem(app.state, r);
  const s = sheet({
    title: 'Напоминание', focus: r ? null : '[name=name]',
    body: `${r && !keep ? `<button type="button" class="btn" data-mark>${open ? `Сделано: ${day(open)}` : 'Вернуть в список'}</button>` : ''}
      ${input('Что сделать', 'name', r?.name, 'maxlength="80" autocomplete="off" placeholder="Продлить документ"')}
      ${!r && about?.texts.length ? `<div class="chips hints">${about.texts.map((t) => `<button type="button" data-text>${esc(t)}</button>`).join('')}</div>` : ''}
      ${source ? `<button type="button" class="btn ghost" data-source>Открыть: ${esc(D.itemName(source))}</button>` : ''}
      ${input(r && r.freq !== 'once' ? 'Ближайшая дата' : 'Когда', 'start', shown, 'type="date" required')}
      ${check('Дата примерная', 'approx', r?.approx)}
      ${repeatInputs(repeatFields(r ?? { freq: 'once' }), (f) => f !== 'budget')}
      ${input('Предупредить за, дней', 'before', r?.before ?? BEFORE, 'inputmode="numeric" autocomplete="off"', 'Тогда напоминание появится на «Обзоре».')}
      ${input('Заметка', 'note', r?.note, 'maxlength="200" autocomplete="off"')}
      ${r || about ? '' : '<p class="note">Если нужно платить, внеси это расходом в план: тогда сумма войдёт в прогноз, а срок появится здесь.</p>'}`,
    onInput: (v, form) => showIf(form, '[data-custom]', v.freq === 'custom'),
    onSave: (v) => {
      const before = v.before.trim() ? D.parseNum(v.before) : BEFORE;
      if (!Number.isInteger(before) || before < 0 || before > MAX) throw new Error(`Предупредить: целое число дней от 0 до ${MAX}`);
      const made = fresh({ ...carry(r, FORM), ...(!r && about?.link), id, type: 'reminder', ...readRepeat(v), before, ...filled({ name: v.name.trim(), start: v.start, note: v.note.trim() }), ...(v.approx && { approx: true }) });
      const next = D.remindAgain(r, made, shown);
      if (keep) keep(id, next); else app.commit((x) => D.put(x, next), 'Напоминание сохранено');
    },
    onDelete: r && (() => (keep ? keep(id) : app.commit((x) => D.remove(x, id), 'Напоминание удалено'))),
  });
  s.form.addEventListener('click', (e) => {
    if (e.target.matches('[data-text]')) s.form.elements.name.value = e.target.textContent;
    const now = e.target.matches('[data-source]') && D.get(app.state, source.id);
    if (now) app.open(now);
  });
  const mark = s.form.querySelector('[data-mark]');
  if (mark) mark.onclick = () => {
    if (open) doneReminder(app, id);
    else app.commit((x) => { const { doneTo, ...rest } = D.get(x, id); return D.put(x, rest); }, 'Снова в списке');
    s.close();
  };
};
