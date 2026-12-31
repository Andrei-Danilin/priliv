// Человек, на которого тратят: имя, доступ агента, итоги его долей.
import * as D from './domain.js';
import { carry, filled, fresh } from './schema.js';
import { esc, plural } from './format.js';
import { sheet, input, check, uid } from './sheet.js';
import { listSheet, statRows } from './parts.js';

/** Все люди: завести заранее, переименовать, удалить. */
export const peopleSheet = (app) => listSheet(() => peopleSheet(app), 'Люди', D.persons(app.state), (p) => {
  const n = ['rule', 'tx'].flatMap((type) => D.list(app.state, type)).filter((i) => i.people?.some((x) => x.id === p.id)).length;
  return `<span class="main">${esc(p.name)}<small>${n ? `${n} ${plural(n, 'запись', 'записи', 'записей')}` : 'записей пока нет'}</small></span>`;
}, 'Добавь тех, на кого тратишь. Потом отметишь их в форме расхода или дохода.', 'Добавить человека', (id) => personSheet(app, id));

/** Без id — новый человек. */
export const personSheet = (app, id = uid()) => {
  const known = D.get(app.state, id);
  const first = known ?? {};
  return sheet({
    title: known ? 'Человек' : 'Новый человек', focus: known ? null : '[name=name]',
    body: `${input('Имя', 'name', first.name, 'required maxlength="40" autocomplete="off"')}
      ${check('Агенту можно читать', 'share', first.share, 'Без отметки агент видит доли, но не имя.')}
      ${known ? `<h3>Только его доли</h3><p class="note">Общее с другими сюда не входит, оно стоит отдельной строкой в виде «Люди».</p>
      ${statRows(D.personStats(app.state, id, app.today), app.today)}` : ''}`,
    onSave: (v) => {
      const name = v.name.trim();
      if (D.persons(app.state).some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) throw new Error('Такое имя уже есть');
      const next = fresh({ ...carry(D.get(app.state, id), ['name', 'share']), id, type: 'person', ...filled({ name, share: v.share ? true : null }) });
      app.commit((x) => D.put(x, next), 'Сохранено');
    },
    onDelete: known && (() => app.commit((x) => D.removePerson(x, id), 'Человек удалён')),
    sure: 'Точно удалить? Записи останутся, доля станет общей',
  });
};
