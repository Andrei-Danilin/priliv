// Длинные экраны и списки: вкладки по смыслу и сворачивание того, что по смыслу не делится.
import { esc } from './format.js';

export const FULL = 7; // до семи строк список виден целиком
const SHORT = 5; // длиннее — первые пять и кнопка

const picked = new Map(); // какая вкладка открыта: переживает перерисовку экрана и возврат на лист
const unfolded = new Set();
const folds = new Map(); // раскрыта ли группа: только те, которые трогали

/** Открыть вкладку заранее, например из предупреждения: 'plan:expense'. */
export const pick = (path) => { const [key, id] = path.split(':'); picked.set(key, id); };
/** Ушли на другой экран: длинные списки снова короткие. */
export const refold = () => { unfolded.clear(); folds.clear(); };

/**
 * Вкладки. parts — [{ id, name, body, n, alert }]: n — сколько внутри записей, alert — что требует внимания, показывается вместо числа.
 * Все вкладки лежат в странице, поэтому введённое в поля на скрытых не теряется. Сначала открыта первая непустая.
 */
export const tabs = (key, label, parts) => {
  const on = (parts.find((p) => p.id === picked.get(key)) ?? parts.find((p) => p.n !== 0) ?? parts[0]).id;
  const count = (p) => (p.alert ? `<small class="bad">${esc(p.alert)}</small>` : p.n === undefined ? '' : `<small>${p.n}</small>`);
  return `<div class="tabs" data-tabs="${esc(key)}"><div class="seg ${parts.length > 4 ? 'many' : ''}" role="group" aria-label="${esc(label)}">${parts.map((p) => `<button type="button" data-tab="${p.id}" aria-pressed="${p.id === on}">${esc(p.name)}${count(p)}</button>`).join('')}</div>
    ${parts.map((p) => `<div class="panel" data-panel="${p.id}" ${p.id === on ? '' : 'hidden'}>${p.body}</div>`).join('')}</div>`;
};

/** Строка, которую можно перетащить (js/drag.js). Список вокруг неё — rows() с drag. */
export const movable = (id, html) => html.replace('<li', () => `<li data-key="${esc(id)}"`);
/**
 * Список строк `<li>`. Длинный показан началом, остальное открывает кнопка.
 * must — для каждой строки, что её нельзя скрывать: просрочено, выпало из прогноза, требует решения.
 * drag — в каком списке запомнить порядок строк movable() после перетаскивания.
 */
export const rows = (key, items, { must = [], cls = 'rows', drag = '' } = {}) => {
  const hide = (i) => items.length > FULL && i >= SHORT && !must[i];
  const rest = items.filter((x, i) => hide(i)).length;
  const open = unfolded.has(key);
  return `<ul class="${cls}"${drag ? ` data-order="${esc(drag)}"` : ''}>${items.map((x, i) => (hide(i) ? x.replace('<li', `<li data-rest ${open ? '' : 'hidden'}`) : x)).join('')}</ul>${rest > 0 ? `<button type="button" class="btn ghost" data-unfold="${esc(key)}" aria-expanded="${open}">${label(open, rest)}</button>` : ''}`;
};
/** Группа, которая раскрывается нажатием: раскрытая остаётся такой и после правки записи. first — открыта сразу, cls — ещё один класс. */
export const fold = (key, head, body, first, cls = '') => `<details class="group ${cls}" data-fold="${esc(key)}" ${folds.get(key) ?? first ? 'open' : ''}><summary class="row">${head}</summary>${body}</details>`;
/** Заголовок блока, который сворачивается целиком («Уведомления», «Сводка плана»). act переключает, note видно в свёрнутом, mark — готовый HTML справа. */
export const boxHead = (act, open, title, note = '', mark = '') => `<h2><button class="head" data-act="${act}" data-open="${open ? 1 : ''}" aria-expanded="${open}"><span class="main">${title}${open || !note ? '' : `<small>${note}</small>`}</span>${open ? '' : mark}</button></h2>`;
const label = (open, rest) => (open ? 'Свернуть' : `Показать ещё ${rest}`);

/** Одно на страницу: вкладки и кнопки списков работают и на экранах, и на листах. */
export const watchLists = (page) => { page.addEventListener('click', press); page.addEventListener('toggle', (e) => { if (e.target.dataset?.fold) folds.set(e.target.dataset.fold, e.target.open); }, true); };
const press = (e) => {
  const tab = e.target.closest('[data-tab]');
  if (tab) {
    const box = tab.closest('[data-tabs]');
    picked.set(box.dataset.tabs, tab.dataset.tab);
    for (const b of tab.parentElement.children) b.setAttribute('aria-pressed', String(b === tab));
    for (const p of box.querySelectorAll(':scope > [data-panel]')) p.hidden = p.dataset.panel !== tab.dataset.tab;
  }
  const more = e.target.closest('[data-unfold]');
  if (!more) return;
  const { unfold: key } = more.dataset;
  const rest = more.previousElementSibling.querySelectorAll(':scope > [data-rest]');
  const open = !unfolded.has(key);
  unfolded[open ? 'add' : 'delete'](key);
  for (const li of rest) li.hidden = !open;
  more.textContent = label(open, rest.length); more.setAttribute('aria-expanded', String(open));
  if (!open) more.scrollIntoView({ block: 'nearest' });
};
