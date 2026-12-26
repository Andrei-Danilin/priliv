// Лист своего напоминания: срок без суммы. Расходы и декларации приходят в «Напоминания» сами.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { day, dayYear } from './format.js';
import { sheet, input, uid, repeatInputs, repeatFields, readRepeat, showIf } from './forms.js';

const FORM = 'name start freq interval before note'.split(' ');
const { def: BEFORE, max: MAX } = TYPES.reminder.fields.before;

/** Отметить ближайшую дату сделанной. */
export const doneReminder = (app, id) => {
  const r = D.get(app.state, id);
  const date = r && D.nextOwn(r, app.today);
  if (!date) return;
  const next = D.nextOwn({ ...r, doneTo: date }, app.today);
  app.commit((s) => D.put(s, { ...D.get(s, id), doneTo: date }), next ? `Отмечено, следующий раз ${dayYear(next)}` : 'Отмечено');
};

export const reminderForm = (app, id) => {
  const r = D.get(app.state, id);
  const open = r && D.nextOwn(r, app.today);
  const shown = open ?? r?.start ?? app.today;
  const s = sheet({
    title: 'Напоминание', focus: r ? null : '[name=name]',
    body: `${r ? `<button type="button" class="btn" data-mark>${open ? `Сделано: ${day(open)}` : 'Вернуть в список'}</button>` : ''}
      ${input('Что сделать', 'name', r?.name, 'maxlength="80" autocomplete="off" placeholder="Продлить документ"')}
      ${input(r && r.freq !== 'once' ? 'Ближайшая дата' : 'Когда', 'start', shown, 'type="date" required')}
      ${repeatInputs(repeatFields(r ?? { freq: 'once' }), (f) => f !== 'budget')}
      ${input('Предупредить за, дней', 'before', r?.before ?? BEFORE, 'inputmode="numeric" autocomplete="off"', 'Тогда напоминание появится на «Обзоре».')}
      ${input('Заметка', 'note', r?.note, 'maxlength="200" autocomplete="off"')}
      ${r ? '' : '<p class="note">Если нужно платить, внеси это расходом в план: тогда сумма войдёт в прогноз, а срок появится здесь.</p>'}`,
    onInput: (v, form) => showIf(form, '[data-custom]', v.freq === 'custom'),
    onSave: (v) => {
      const before = v.before.trim() ? D.parseNum(v.before) : BEFORE;
      if (!Number.isInteger(before) || before < 0 || before > MAX) throw new Error(`Предупредить: целое число дней от 0 до ${MAX}`);
      const next = fresh({ ...carry(r, FORM), id: r?.id ?? uid(), type: 'reminder', ...readRepeat(v), before, ...filled({ name: v.name.trim(), start: v.start, note: v.note.trim() }) });
      app.commit((x) => D.put(x, D.remindAgain(r, next, shown)), 'Напоминание сохранено');
    },
    onDelete: r && (() => app.commit((x) => D.remove(x, r.id), 'Напоминание удалено')),
  });
  const mark = s.form.querySelector('[data-mark]');
  if (mark) mark.onclick = () => {
    if (open) doneReminder(app, id);
    else app.commit((x) => { const { doneTo, ...rest } = D.get(x, id); return D.put(x, rest); }, 'Снова в списке');
    s.close();
  };
};
