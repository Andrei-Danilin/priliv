// Фильтр списков с деньгами: текст, сумма, валюта, счёт. Отбор — чистые функции, панель — разметка над списком. Без сети.
import * as D from './domain.js';
import { esc } from './format.js';
import { input, select } from './fields.js';
import { low, words } from './notes.js';
import { FULL } from './lists.js';

const EXTRA = ['min', 'max', 'currency', 'accountId', 'groupId']; // то, что лежит под кнопкой «Фильтр»
const bound = (s) => { const v = D.parseNum(s); return Number.isNaN(v) ? null : v; };
/** Действующие условия. Недописанное число условием не считается. */
const active = (find = {}) => ({ words: words(find.q ?? ''), min: bound(find.min), max: bound(find.max), currency: find.currency || null, accountId: find.accountId || null, groupId: find.groupId || null });
const extras = (find) => { const a = active(find); return EXTRA.filter((k) => a[k] !== null).length; };
export const isFinding = (find) => active(find).words.length + extras(find) > 0;

const NAMES = { income: 'Доход', expense: 'Расход', transfer: 'Перевод' };
/** Что известно о записи: тексты, суммы в своих валютах, счета. */
const FACTS = {
  tx: (state, t) => ({ texts: [NAMES[t.kind], D.itemName(t), t.note, t.category, t.route, t.adjust && D.ADJUST], accounts: [t.accountId, t.toAccountId],
    sums: [[t.amount, D.get(state, t.accountId)?.currency], ...(t.kind === 'transfer' ? [[t.toAmount, D.get(state, t.toAccountId)?.currency]] : [])] }),
  rule: (state, r, today) => ({ texts: [NAMES[r.kind], r.name, r.note, r.category], accounts: [...D.payers(state, r).map((a) => a.id), r.toAccountId], sums: [[D.amountAt(r, today), r.currency]] }),
  goal: (state, g, today) => { const { parts, saved } = D.goals(state, today).find((x) => x.goal.id === g.id); return { texts: [g.name, g.note], accounts: parts.map((p) => p.account.id), sums: [[g.amount ?? saved, g.currency]] }; },
  reminder: (state, r) => ({ texts: [r.name, r.note], accounts: [], sums: [] }),
};
/**
 * Проверка записи по фильтру. amount — сумма, если на экране она не такая, как в записи (остаток примерной траты).
 * Сумма сравнивается в валюте самой записи, без пересчёта по курсу; валюта и сумма должны совпасть у одной и той же суммы.
 */
export const finder = (state, find, today) => {
  if (!isFinding(find)) return () => true;
  const f = active(find);
  const of = D.grouper(state);
  const mine = f.groupId ? D.inGroup(state, f.groupId) : () => true;
  return (item, amount) => {
    const { texts, accounts, sums } = FACTS[item.type]?.(state, item, today) ?? { texts: [item.name], accounts: [], sums: [] };
    const own = item.type === 'reminder' ? D.remindedItem(state, item) : item; // напоминание — в группе своей записи
    const text = low([...texts, D.groupName(state, of(own)), ...(D.peopleOf(state, own) ?? []).map((p) => D.get(state, p.id)?.name), ...accounts.map((id) => D.get(state, id)?.name)].filter(Boolean).join(' '));
    const fits = ([v, cur]) => (f.min === null || v >= f.min) && (f.max === null || v <= f.max) && (!f.currency || cur === f.currency);
    return f.words.every((w) => text.includes(w)) && mine(own) && (!f.accountId || accounts.includes(f.accountId))
      && ((f.min === null && f.max === null && !f.currency) || (amount === undefined ? sums : sums.map(([, cur]) => [amount, cur])).some(fits));
  };
};

const NUM = 'inputmode="decimal" autocomplete="off" placeholder="Любая"';
/** Панель над списком. Короткому списку фильтр не нужен. total — сколько записей всего, n — сколько нашлось. */
export const findBar = ({ state, find = {}, findOpen = false }, total, n) => {
  const on = isFinding(find);
  if (!on && !findOpen && total <= FULL) return '';
  const count = extras(find);
  return `<div class="find">
      <div class="line"><input type="search" name="q" value="${esc(find.q)}" aria-label="Найти по тексту" placeholder="Найти" enterkeyhint="search" autocomplete="off" autocapitalize="off">
        <button type="button" class="btn ghost" data-act="findOpen" aria-expanded="${findOpen}">Фильтр${count ? `: ${count}` : ''}</button></div>
      <div class="two even" ${findOpen ? '' : 'hidden'}>${input('Сумма от', 'min', find.min, NUM)}${input('Сумма до', 'max', find.max, NUM)}
        ${select('Валюта', 'currency', [['', 'Любая'], ...D.currencies(state).map((c) => [c, c])], find.currency ?? '')}
        ${select('Счёт', 'accountId', [['', 'Любой'], ...D.accountGroups(state).flatMap((g) => g.accounts).map((a) => [a.id, a.name])], find.accountId ?? '')}
        ${D.list(state, 'group').length ? select('Группа', 'groupId', [['', 'Любая'], ...D.groupOptions(state)], find.groupId ?? '') : ''}</div>
    </div>${on ? `<p class="note found"><span role="status">Найдено: ${n}</span><button type="button" class="link" data-act="findClear">Сбросить</button></p>` : ''}`;
};
