// Человек, на которого тратят: имя, доступ агента, итоги его долей.
import * as D from './domain.js';
import { carry, filled, fresh } from './schema.js';
import { sheet, input, check } from './sheet.js';
import { statRows } from './parts.js';

export const personSheet = (app, id) => {
  const first = D.get(app.state, id);
  return sheet({
    title: 'Человек',
    body: `${input('Имя', 'name', first.name, 'required maxlength="40" autocomplete="off"')}
      ${check('Агенту можно читать', 'share', first.share, 'Без отметки агент видит доли, но не имя.')}
      <h3>Только его доли</h3><p class="note">Общее с другими сюда не входит, оно стоит отдельной строкой в виде «Люди».</p>
      ${statRows(D.personStats(app.state, id, app.today), app.today)}`,
    onSave: (v) => {
      const name = v.name.trim();
      if (D.persons(app.state).some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) throw new Error('Такое имя уже есть');
      const next = fresh({ ...carry(D.get(app.state, id), ['name', 'share']), id, type: 'person', ...filled({ name, share: v.share ? true : null }) });
      app.commit((x) => D.put(x, next), 'Сохранено');
    },
    onDelete: () => app.commit((x) => D.removePerson(x, id), 'Человек удалён'),
    sure: 'Точно удалить? Записи останутся, доля станет общей',
  });
};
