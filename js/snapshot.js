// Снимок данных для модулей: то же, что видит агент, только заявленные виды записей и без права что-либо менять.
// Чистые функции без DOM и сети. Модулям этот файл импортировать можно.
import { forAgent } from './agent.js';

const freeze = (v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };
// Настройки и курсы нужны любому расчёту, личного в них нет
const ALWAYS = ['settings', 'rates'];

/** Замороженная копия данных для модуля. reads — виды записей, priv — отдать и личные поля. */
export const snapshot = (state, { today, reads = [], priv = false }) => {
  const all = structuredClone(forAgent(state, { today, priv }));
  const types = new Set([...reads, ...ALWAYS]);
  const { format, v, lists, hidden } = all;
  return freeze({ format, v, today, lists, hidden, balances: all.balances, items: all.items.filter((i) => types.has(i.type)) });
};
/** Снимок в виде состояния: так модуль вызывает расчёты из domain.js. */
export const stateOf = (data) => ({ v: 1, items: Object.fromEntries(data.items.map((i) => [i.id, i])) });
