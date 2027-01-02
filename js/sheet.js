// Нижний лист, стопка листов, ожидание агента и элементы формы. Общее для всех листов, о записях ничего не знает.
import * as D from './domain.js';
import { esc, field } from './format.js';
import { input, select } from './fields.js';
import { chosen } from './files.js';

export { input, select };
const dlg = () => document.getElementById('sheet');
export const uid = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

// ---------- стопка листов ----------
// Виден только верхний лист. Нижние вынуты из страницы вместе с введённым: после возврата в них всё как было.
const levels = []; // { form, close, back, hold, scroll, complain, calm }
let above = false;
/** Открыть лист поверх текущего: после «Отмена», «Сохранить» и «Удалить» покажется прежний. Без over новый лист заменяет текущий. */
export const over = (open) => { above = true; try { return open(); } finally { above = false; } };
/** Закрыть верхний лист. */
export const shut = () => { const top = levels.at(-1); if (top) top.close(); else if (dlg().open) dlg().close(); };
/** Данные изменились не из формы, например перетаскиванием: верхний лист показывает их заново. */
export const refresh = () => levels.at(-1)?.back?.();
/** Escape и нажатие мимо листа. Лист с кнопкой сохранения закрывают только его кнопки: случайное нажатие не должно стирать введённое. */
export const dismiss = () => { if (!levels.at(-1)?.hold) shut(); };

/**
 * Вставка файла из буфера и перетаскивание в окно: файл попадает в поле выбора на верхнем листе, дальше всё как при обычном выборе.
 * Брошенный мимо файл гасим всегда: иначе браузер открыл бы его вместо приложения и введённое пропало бы.
 */
export const watchFiles = (page) => {
  const field = () => { const form = levels.at(-1)?.form; return form?.querySelector('[type=submit]:disabled, .busy') ? null : form?.querySelector('input[type=file]'); };
  const lit = (on) => field()?.form.classList.toggle('drop', on);
  const put = (box, files) => {
    const { complain, calm } = levels.at(-1);
    calm();
    try {
      const all = new DataTransfer();
      for (const f of chosen(files, { accept: box.accept, multiple: box.multiple, had: [...box.files] })) all.items.add(f);
      box.files = all.files;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      box.scrollIntoView({ block: 'nearest' });
    } catch (e) { complain(e); }
  };
  page.addEventListener('paste', (e) => {
    const box = field(); const files = [...(e.clipboardData?.files ?? [])];
    // Из таблиц и писем текст копируется вместе с картинкой: в поле для текста нужен он
    if (!box || !files.length || (e.target.matches?.('input, textarea') && e.clipboardData.getData('text/plain'))) return;
    e.preventDefault();
    put(box, files.map((f) => (f.name === 'image.png' ? new File([f], 'Снимок экрана.png', { type: f.type }) : f)));
  });
  const drag = (run) => (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); run(e); } };
  page.addEventListener('dragover', drag((e) => { e.dataTransfer.dropEffect = field() ? 'copy' : 'none'; lit(true); }));
  page.addEventListener('dragleave', (e) => { if (!e.relatedTarget) lit(false); }); // ушли из окна, а не на соседний элемент
  page.addEventListener('drop', drag((e) => { lit(false); const box = field(); if (box && e.dataTransfer.files.length) put(box, [...e.dataTransfer.files]); }));
};

/**
 * Нижний лист с формой. onSave(values) бросает Error с текстом — он показывается в форме. false из onSave и onDelete оставляет лист открытым.
 * add — подпись кнопки «Добавить» в шапке листа со списком, её нажатие ловит сам лист по [data-new].
 * back() вызывается, когда закрылся лист, открытый поверх этого: список пересобирает себя, форма обновляет то, что могло измениться.
 */
export const sheet = ({ title, body, save = 'Сохранить', onSave, onDelete, sure = 'Точно удалить?', onInput, focus, back, add }) => {
  const d = dlg();
  if (!d.open) { levels.length = 0; d.replaceChildren(); }
  const form = Object.assign(document.createElement('form'), { method: 'dialog', noValidate: true });
  form.innerHTML = `<header><button type="button" class="link" data-close>Отмена</button><h2>${esc(title)}</h2>${onSave ? `<button type="submit" class="link strong">${save}</button>` : add ? `<button type="button" class="link strong" data-new aria-label="${esc(add)}">Добавить</button>` : '<span></span>'}</header>
    <p class="err" role="alert" hidden></p>
    <div class="body">${body}${onDelete ? '<button type="button" class="btn danger" data-del>Удалить</button>' : ''}</div>`;
  const err = form.querySelector('.err');
  const pane = (f) => f.querySelector('.body');
  const close = () => {
    const i = levels.findIndex((l) => l.form === form);
    if (i < 0) return; // лист уже закрыт или заменён другим
    for (const l of levels.splice(i)) l.form.remove();
    const prev = levels.at(-1);
    if (!prev) { if (d.open) d.close(); return; }
    d.append(prev.form);
    prev.back?.();
    const now = levels.at(-1); // back() мог закрыть и этот лист: его записи больше нет
    if (now) pane(now.form).scrollTop = prev.scroll;
  };
  const top = levels.at(-1);
  const complain = (e) => { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); };
  const calm = () => { err.hidden = true; };
  const level = { form, close, back, hold: !!onSave, complain, calm };
  if (top && above) { top.scroll = pane(top.form).scrollTop; top.form.remove(); levels.push(level); } else { top?.form.remove(); levels.splice(-1, 1, level); }
  above = false;
  d.append(form);
  d.oncancel = (e) => { e.preventDefault(); dismiss(); };
  const values = () => Object.fromEntries(new FormData(form));
  form.querySelector('[data-close]').onclick = close;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]');
    if (!onSave || btn.disabled) return;
    btn.disabled = true; calm();
    try { if ((await onSave(values(), form)) !== false) close(); } catch (x) { complain(x); } finally { btn.disabled = false; }
  };
  const del = form.querySelector('[data-del]');
  if (del) del.onclick = () => { if (del.dataset.sure) { if (onDelete() !== false) close(); } else { del.dataset.sure = '1'; del.textContent = typeof sure === 'function' ? sure() : sure; } };
  form.oninput = (e) => onInput?.(values(), form, e.target);
  // После ввода показываем число так, как приложение его поняло
  form.onchange = (e) => {
    if (e.target.matches('[data-num]')) { const v = D.parseNum(e.target.value); if (!Number.isNaN(v)) e.target.value = field(v); }
  };
  onInput?.(values(), form, null);
  if (!d.open) d.showModal();
  pane(form).scrollTop = 0;
  if (focus) form.querySelector(focus)?.focus();
  return { form, close, complain };
};

/**
 * Ожидание агента: экран закрыт, видно, что работа идёт и сколько уже прошло. run(signal) — сама работа.
 * Возвращает её результат или null, если нажали «Отменить»: запрос тогда обрывается, ответ уже не нужен.
 */
export const busy = async (form, what, run, note = 'Длинный документ может занять несколько минут. ') => {
  const control = new AbortController();
  const under = [...form.children]; const last = document.activeElement;
  const cover = Object.assign(document.createElement('div'), { className: 'busy' });
  cover.innerHTML = `<i class="spin" aria-hidden="true"></i><p role="status"><b>${esc(what)}</b></p><p class="note">Прошло <span data-past>0:00</span>. ${esc(note)}Не закрывай приложение.</p><button type="button" class="btn ghost" data-stop>Отменить</button>`;
  const stop = cover.querySelector('[data-stop]');
  const stopped = new Promise((done) => { stop.onclick = () => { control.abort(); done(null); }; });
  const start = performance.now();
  const timer = setInterval(() => { const s = Math.floor((performance.now() - start) / 1000); cover.querySelector('[data-past]').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }, 1000);
  for (const n of under) n.inert = true;
  form.append(cover); stop.focus();
  try { return await Promise.race([run(control.signal), stopped]); } finally {
    clearInterval(timer); cover.remove();
    for (const n of under) n.inert = false;
    last?.focus?.();
  }
};

// ---------- элементы ----------
/** Поле выбора файла. Подсказка о вставке видна только там, где есть мышь. */
export const fileInput = (label, name, attrs, hint = '') => input(label, name, '', `type="file" ${attrs}`, `${hint}<span class="desk">Можно перетащить файл в окно или вставить из буфера.</span>`);
/** value массивом — можно отметить несколько. more — кнопка после вариантов, см. adder(). */
export const chips = (label, name, opts, value, cls = '', more = '') => `<fieldset class="f"><legend>${label}</legend><div class="chips ${cls}">${opts.map(([v, t]) => `<label><input type="${Array.isArray(value) ? 'checkbox' : 'radio'}" name="${name}" value="${esc(v)}" ${[value].flat().includes(v) ? 'checked' : ''}><span>${esc(t)}</span></label>`).join('')}${more}</div></fieldset>`;
export const area = (label, name, value = '', attrs = '') => `<label class="f"><span>${label}</span><textarea name="${name}" ${attrs}>${esc(value)}</textarea></label>`;
export const check = (label, name, on, hint = '') => `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
export const seg = (name, opts, value) => `<div class="seg" role="radiogroup">${opts.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
export const NUM = 'inputmode="decimal" autocomplete="off" data-num';
export const amountBox = (name, value, cur, label) => `<label class="big"><span>${label}</span><span class="line"><input name="${name}" value="${esc(value)}" ${NUM} placeholder="0"><b data-cur>${esc(cur)}</b></span></label>`;
/** «+» у выбора: открывает строку, где вписывают новый вариант. key — приставка пометок, field — имя поля, near — «рядом с …» в ошибке. */
export const adder = (key, field, { label, placeholder, near, max = 40 }) => ({
  plus: (text = '+', cls = '') => `<button type="button" class="${cls}" data-more-${key} aria-label="${label}">${text}</button>`,
  line: `<div class="line" data-new-${key} hidden><input name="${field}" maxlength="${max}" autocomplete="off" placeholder="${placeholder}" aria-label="${placeholder}"><button type="button" class="btn ghost" data-add-${key}>Добавить</button></div>`,
  /** add(название) — когда вписали и нажали «Добавить» или Enter. */
  bind: (box, add) => {
    const line = box.querySelector(`[data-new-${key}]`); const input = line.querySelector('input');
    const done = () => { const name = input.value.trim(); if (!name) return; input.value = ''; line.hidden = true; add(name); };
    box.addEventListener('click', (e) => {
      if (e.target.closest(`[data-more-${key}]`)) { line.hidden = false; input.focus(); }
      if (e.target.closest(`[data-add-${key}]`)) done();
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); done(); } });
  },
  /** Вписали, но не добавили: молча терять это нельзя. */
  check: (v) => { if (v[field]?.trim()) throw new Error(`Нажми «Добавить» рядом с ${near}`); },
});
export const showIf = (form, sel, on) => form.querySelectorAll(sel).forEach((n) => { n.hidden = !on; });
