// Правки, предложенные агентом: проверка, применение, журнал и отмена. Чистые функции без DOM и сети.
// Файл: { format: 'priliv-changes', v: 1, title, by, changes: [правка] }. Правка:
//   { type, id?, set: { поле: значение } }   новая запись; id временный, на него могут ссылаться другие правки
//   { id, base?, set: { поле: значение } }   изменить поля; null очищает поле
//   { id, base?, remove: true }              удалить
// base — updatedAt записи, которую видел агент. Если она с тех пор изменилась, правка не применяется.
import { get, list, put, remove, merge, budgetClash } from './domain.js';
import { TYPES, problems, isObj } from './schema.js';

export const FORMAT = 'priliv-changes';
const MAX = 500;
const KEEP_LOGS = 50;
const TEXT = 1000; // знаков в одном тексте правки, если в схеме у поля нет своего предела max
const tooLong = (v, max = TEXT) => (typeof v === 'string' ? v.length > max : Array.isArray(v) ? v.some((x) => tooLong(x)) : isObj(v) && Object.entries(v).some(([k, x]) => tooLong(k) || tooLong(x)));
const SINGLE = ['settings', 'rates'];
const empty = (v) => v === undefined || v === null || v === '';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const fieldsOf = (type) => (typeof type === 'string' && Object.hasOwn(TYPES, type) && !TYPES[type].system ? TYPES[type].fields : null);

/** Ссылки записи на другие записи: [{ field, to, id }]. */
export const refs = (item) => Object.entries(TYPES[item?.type]?.fields ?? {}).flatMap(([field, f]) => {
  if (f.t === 'ref' && item[field]) return [{ field, to: f.to, id: item[field] }];
  if (f.t === 'people' && Array.isArray(item[field])) return item[field].filter(isObj).map((p) => ({ field, to: 'person', id: p.id }));
  return f.of === 'ref' && Array.isArray(item[field]) ? item[field].map((id) => ({ field, to: f.to, id })) : [];
});
// Операция и напоминание остаются связаны с удалённой записью, это обычное дело
const loose = (item, r) => item.type === 'reminder' || (item.type === 'tx' && ['ruleId', 'splitId'].includes(r.field));
const holds = (item, id) => refs(item).some((r) => r.id === id && !loose(item, r));

/** Текст → файл правок. Агент может прислать его внутри блока ```json. */
export const readChanges = (text) => {
  let file;
  try { file = JSON.parse(text.replace(/^\ufeff/, '').trim().replace(/^```\w*\s*\n/, '').replace(/\n\s*```$/, '')); } catch { throw new Error('Это не файл правок: не удалось прочитать JSON'); }
  if (file?.format !== FORMAT || !Array.isArray(file.changes)) throw new Error('Это не файл правок «Прилива»');
  if (file.v !== 1) throw new Error('Файл правок другой версии. Обнови приложение');
  if (!file.changes.length) throw new Error('В файле нет правок');
  if (file.changes.length > MAX) throw new Error(`В файле больше ${MAX} правок. Раздели его на части`);
  return file;
};

const draft = (state, c) => {
  const errors = [];
  if (!isObj(c)) return { op: 'add', type: '', before: null, after: null, errors: ['Правку не удалось прочитать'] };
  const id = typeof c.id === 'string' ? c.id : '';
  const before = id && Object.hasOwn(state.items, id) ? get(state, id) : null;
  const type = before?.type ?? c.type;
  const op = c.remove === true ? 'remove' : before ? 'edit' : 'add';
  const fields = fieldsOf(type);
  if (!before && (op === 'remove' || !c.type)) errors.push('Такой записи нет, возможно, её удалили');
  else if (!fields) errors.push('Такой вид записи агент не меняет');
  else if (before && c.type && c.type !== type) errors.push('Вид записи не совпадает');
  else if (!before && SINGLE.includes(type)) errors.push('Эту запись создаёт только приложение');
  else if (!before && id && Object.hasOwn(state.items, id)) errors.push('Такой записи нет, возможно, её удалили');
  if (before && c.base !== undefined && c.base !== before.updatedAt) errors.push('Запись изменилась после того, как агент её прочитал');
  if (errors.length) return { op, type, id, before, after: null, errors };
  if (op === 'remove') {
    if (type === 'account' || SINGLE.includes(type) || (type === 'doc' && list(state, 'tx').some((t) => t.docId === id))) errors.push('Удалить это можно только в приложении');
    return { op, type, id, before, after: null, errors };
  }
  const set = isObj(c.set) ? c.set : {};
  const after = { ...before, id, type };
  for (const [k, v] of Object.entries(set)) {
    if (!Object.hasOwn(fields, k)) errors.push(`Неизвестное поле «${k}»`);
    else if (fields[k].owner) errors.push(`${fields[k].label}: ставит только приложение или ты`);
    else if (tooLong(v, fields[k].t === 'text' ? fields[k].max : TEXT)) errors.push(`${fields[k].label}: текст длиннее ${(fields[k].t === 'text' && fields[k].max) || TEXT} знаков`);
    else if (empty(v)) delete after[k];
    else after[k] = v;
  }
  if (before && !Object.keys(set).some((k) => !same(before[k], after[k]))) errors.push('Правка ничего не меняет');
  if (before && type === 'account' && after.currency !== before.currency) errors.push('Валюту счёта менять нельзя');
  if (type === 'term') delete after.confirmed; // изменённое условие владелец проверяет заново
  errors.push(...problems(after, { by: before ? undefined : 'agent' }).map((p) => p.text));
  return { op, type, id, before, after, errors };
};

/** Проверяет правки все вместе: [{ op, type, id, before, after, errors }]. Правка с errors применена не будет. today — чтобы не принять операцию из будущего. */
export const prepare = (state, file, today) => {
  const rows = file.changes.map((c) => draft(state, c));
  const final = new Map(Object.values(state.items).filter((i) => !i.deleted).map((i) => [i.id, i]));
  const seen = new Set();
  for (const r of rows) {
    if (r.id && seen.has(r.id)) r.errors.push('Эта запись уже есть в другой правке');
    seen.add(r.id);
    if (today && r.type === 'tx' && r.after?.date > today && r.after.date !== r.before?.date) r.errors.push('Дата операции ещё не наступила. Будущее вносится в план: rule с freq once');
    if (r.errors.length) continue;
    if (r.op === 'remove') final.delete(r.id); else if (r.id) final.set(r.id, r.after);
  }
  for (const r of rows) {
    if (r.op === 'remove' && !r.errors.length && [...final.values()].some((i) => holds(i, r.id))) r.errors.push('На эту запись ссылаются другие');
    if (!r.after) continue;
    if (r.type === 'rule' && !r.errors.length) {
      const known = new Set(r.before ? budgetClash(list(state, 'rule'), r.before).map((x) => x.id) : []);
      const twin = budgetClash([...final.values()].filter((i) => i.type === 'rule'), r.after).find((x) => !known.has(x.id));
      if (twin) r.errors.push(`На категорию «${r.after.category ?? ''}» уже есть бюджет «${twin.name}»`);
    }
    if (r.type === 'group' && r.after.parentId && !r.errors.length && (r.after.parentId === r.id || final.get(r.after.parentId)?.parentId || (r.id && [...final.values()].some((i) => i.type === 'group' && i.parentId === r.id)))) r.errors.push('Группы вкладываются не глубже двух уровней');
    const old = new Set(r.before ? refs(r.before).map((x) => `${x.field}|${x.id}`) : []);
    for (const x of refs(r.after)) if (!old.has(`${x.field}|${x.id}`) && final.get(x.id)?.type !== x.to) r.errors.push(`${TYPES[r.type].fields[x.field].label}: такой записи нет`);
  }
  return rows;
};

const relink = (item, ids) => {
  const out = { ...item };
  for (const { field } of refs(item)) out[field] = Array.isArray(out[field]) ? out[field].map((x) => (isObj(x) ? { ...x, id: ids.get(x.id) ?? x.id } : ids.get(x) ?? x)) : ids.get(out[field]) ?? out[field];
  return out;
};

/** Применяет правки целиком или бросает ошибку. Прежний вид записей остаётся в журнале. */
export const applyChanges = (state, file, { today, uid, from, now = Date.now() }) => {
  const rows = prepare(state, file, today);
  const wrong = rows.find((r) => r.errors.length);
  if (wrong) throw new Error(wrong.errors[0]);
  const ids = new Map(rows.filter((r) => r.op === 'add' && r.id).map((r) => [r.id, uid()]));
  const changes = [];
  let next = state;
  for (const r of rows) {
    const id = r.op === 'add' ? ids.get(r.id) ?? uid() : r.id;
    next = r.op === 'remove' ? remove(next, id, now) : put(next, { ...relink(r.after, ids), id }, now);
    changes.push({ id, before: r.before, after: r.after ? next.items[id] : null, stamp: next.items[id].updatedAt });
  }
  const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const log = { id: uid(), type: 'log', title: str(file.title, 120) || 'Правки агента', date: today, changes, ...(str(file.by, 60) && { by: str(file.by, 60) }), ...(from && { from }) };
  next = put(next, log, now);
  return logs(next).slice(KEEP_LOGS).reduce((s, l) => remove(s, l.id, now), next);
};
export const logs = (state) => list(state, 'log').sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);

/** Что вернётся при отмене. Записи, которые потом изменили или стали использовать, не трогаем: skipped. */
export const undoChanges = (state, logId, now = Date.now()) => {
  const log = get(state, logId);
  if (!log || log.undone) return { state, done: 0, skipped: [] };
  const skipped = [];
  const ready = [];
  // Удалённую запись не возвращаем, если с тех пор пропал её счёт или документ
  const back = new Set(log.changes.filter((c) => c.before).map((c) => c.id));
  const whole = (c) => c.after || !c.before || refs(c.before).every((r) => loose(c.before, r) || back.has(r.id) || get(state, r.id));
  for (const c of log.changes) (state.items[c.id]?.updatedAt === c.stamp && whole(c) ? ready : skipped).push(c);
  let next = ready.filter((c) => c.before).reduce((s, c) => put(s, c.before, now), state);
  let fresh = ready.filter((c) => !c.before);
  // Созданное вместе удаляется вместе: сначала то, на что никто не ссылается
  for (let moved = true; moved;) {
    moved = false;
    for (const c of fresh) {
      if (Object.values(next.items).some((i) => !i.deleted && i.type !== 'file' && i.id !== c.id && holds(i, c.id))) continue;
      next = remove(next, c.id, now); fresh = fresh.filter((x) => x !== c); moved = true;
    }
  }
  skipped.push(...fresh);
  const done = log.changes.length - skipped.length;
  return { state: done ? put(next, { ...log, undone: true }, now) : state, done, skipped };
};

// ---------- восстановление из копии ----------
/**
 * Что даст слияние с копией: next — итог, added — новые записи, updated — в копии правка позже,
 * gone — записи копии, удалённые здесь позже неё (они не вернутся), same — без изменений. Повреждённая копия — ошибка.
 */
export const restorePlan = (state, data) => {
  if (data?.v !== 1 || !isObj(data.items)) throw new Error('Неизвестный формат данных');
  for (const [id, r] of Object.entries(data.items)) if (!isObj(r) || r.id !== id || typeof r.type !== 'string' || !Number.isFinite(r.updatedAt)) throw new Error('Файл копии повреждён');
  const next = merge(state, data);
  const out = { next, added: 0, updated: 0, gone: 0, same: 0 };
  for (const [id, r] of Object.entries(data.items)) {
    const l = state.items[id];
    if (!l) out.added++;
    else if (next.items[id] !== l) out.updated++;
    else if (l.deleted && !r.deleted) out.gone++;
    else out.same++;
  }
  return out;
};
