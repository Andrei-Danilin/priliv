// Лист цели: сколько нужно, к какой дате и на каких счетах отложено. Деньги остаются на счетах, цель их только помечает.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled } from './schema.js';
import { esc, about, field, num } from './format.js';
import { sheet, input, select, area, uid } from './sheet.js';

const FORM = 'name amount currency date note'.split(' ');
const NUM = 'inputmode="decimal" autocomplete="off" data-num placeholder="0"';
const readSum = (text, what) => { const v = text.trim() ? D.parseNum(text) : 0; if (!(v >= 0)) throw new Error(`${what}: введи число`); return v; };

export const goalForm = (app, goal) => {
  const { state } = app;
  const id = goal?.id ?? uid();
  const bal = D.balances(state, app.today);
  const others = D.reservedOn(state, id);
  const mine = Object.fromEntries((D.goals(state, app.today).find((g) => g.goal.id === id)?.parts ?? []).map((p) => [p.account.id, p.amount]));
  // free — сколько можно отложить на эту цель: без отложенного на другие
  const places = D.accountGroups(state).flatMap((g) => g.accounts).map((a, i) => ({ a, name: `sum${i}`, was: mine[a.id] ?? 0, free: bal[a.id] - (others[a.id] ?? 0) })).filter((x) => x.was || x.free > 0);
  const [used, rest] = [places.filter((x) => x.was), places.filter((x) => !x.was)];
  const place = ({ a, name, was, free }) => input(esc(`${a.name}, ${a.currency}`), name, was ? field(was) : '', NUM, `Можно отложить ${num(Math.max(0, free))}`);
  /** Только счета, где сумму поменяли: остальное могло измениться на другом устройстве. */
  const readSums = (v) => Object.fromEntries(places.filter((x) => v[x.name] !== (x.was ? field(x.was) : '')).map((x) => {
    const sum = readSum(v[x.name], x.a.name);
    if (sum > x.was && sum > x.free + 0.005) throw new Error(`${x.a.name}: можно отложить не больше ${num(Math.max(0, x.free))} ${x.a.currency}`);
    return [x.a.id, sum];
  }));
  const read = (v) => ({ ...carry(goal, FORM), id, type: 'goal', ...filled({ name: v.name.trim(), amount: readSum(v.amount, 'Сколько нужно') || '', currency: v.currency, date: v.date, note: v.note.trim() }) });
  sheet({
    title: goal ? 'Цель' : 'Новая цель', focus: goal ? null : '[name=name]',
    body: `${input('На что копишь', 'name', goal?.name, 'maxlength="60" autocomplete="off" placeholder="Первый взнос, машина"')}
      <div class="two">${input('Сколько нужно', 'amount', field(goal?.amount), NUM)}${select('Валюта', 'currency', D.currencies(state).map((c) => [c, c]), goal?.currency ?? D.get(state, 'settings')?.base ?? 'USD')}</div>
      ${input('К какой дате', 'date', goal?.date, 'type="date"', 'Сумму и дату можно не указывать.')}
      ${area('Комментарий', 'note', goal?.note, `rows="2" maxlength="${TYPES.goal.fields.note.max}"`)}
      <h3>Где лежат деньги</h3>
      <p class="note">Отложенное остаётся на счёте, но не входит в общую сумму, «доступно» и прогноз.</p>
      <p class="note" data-sum></p>
      ${used.map(place).join('')}
      ${rest.length ? `<details class="more" ${used.length ? '' : 'open'}><summary>${used.length ? 'Другие счета' : 'Счета'}</summary>${rest.map(place).join('')}</details>` : ''}
      ${places.length ? '' : '<p class="note">Свободных денег на счетах пока нет.</p>'}`,
    onInput: (v, form) => {
      let text = '';
      try {
        const g = D.goals(D.saveGoal(state, { ...read(v), name: v.name }, readSums(v)), app.today).find((x) => x.goal.id === id);
        text = g.missing.length ? `Нет курса ${esc(g.missing.join(', '))}, поэтому итог не посчитать.`
          : [`Отложено ${about(g.saved, v.currency)}.`, g.left > 0 && `Осталось ${about(g.left, v.currency)}${g.monthly ? `, это по ${about(g.monthly, v.currency)} в месяц` : ''}.`, g.left === 0 && 'Вся сумма собрана.'].filter(Boolean).join(' ');
      } catch { /* число ещё вводят, ошибку покажет сохранение */ }
      form.querySelector('[data-sum]').innerHTML = text;
    },
    onSave: (v) => {
      const next = fresh(read(v));
      const sums = readSums(v);
      app.commit((s) => D.saveGoal(s, next, sums), 'Цель сохранена');
    },
    onDelete: goal && (() => app.commit((s) => D.removeGoal(s, id), 'Цель удалена')),
    sure: used.length ? 'Точно удалить? Отложенное снова станет доступным' : undefined,
  });
};
