// Оболочка модулей: список, форма параметров, выдача файла. Модуль получает только снимок данных.
import { MODULES } from '../modules/index.js';
import { snapshot } from './snapshot.js';
import { esc } from './format.js';
import { sheet, over, input, select } from './forms.js';
import { makePdf } from './pdf.js';

const font = async (name) => {
  const r = await fetch(new URL(`../css/fonts/report-${name}.ttf`, import.meta.url)).catch(() => null);
  if (!r?.ok) throw new Error('Шрифт для PDF не загрузился. Проверь сеть и попробуй ещё раз');
  return new Uint8Array(await r.arrayBuffer());
};
const webFonts = async () => { const [regular, bold] = await Promise.all([font('regular'), font('bold')]); return { regular, bold }; };

/**
 * Запуск модуля на снимке данных: { files: [{ name, type, content, label }], notes: [текст] }.
 * Файл с doc вместо content — документ из заголовков, абзацев и таблиц: PDF из него делает оболочка. fonts — откуда взять шрифты.
 */
export const runModule = async (module, state, today, options = {}, fonts = webFonts) => {
  const data = snapshot(state, { today, reads: module.reads, priv: !!module.private });
  const out = await module.run(data, options);
  if (!Array.isArray(out?.files) || !out.files.length) throw new Error('Модуль не вернул файл');
  const files = await Promise.all(out.files.map(async ({ doc, ...f }) => (doc ? { ...f, type: 'application/pdf', content: await makePdf(doc, await fonts()) } : f)));
  return { files, notes: (out.notes ?? []).map(String) };
};
const optionField = (o) => (o.options ? select(esc(o.label), o.name, o.options.map((x) => (Array.isArray(x) ? x : [x, x])), o.value ?? '') : input(esc(o.label), o.name, o.value ?? '', 'maxlength="80" autocomplete="off"', esc(o.hint ?? '')));

export const modulesSheet = (app) => {
  const s = sheet({
    title: 'Отчёты и выгрузки',
    body: `<ul class="rows">${MODULES.map((m) => `<li><button type="button" class="row" data-module="${esc(m.id)}"><span class="main">${esc(m.title)}<small>${esc(m.about)}</small>${m.private ? '<em class="soft">видит личные поля</em>' : ''}</span></button></li>`).join('')}</ul>`,
  });
  s.form.addEventListener('click', (e) => { const id = e.target.closest('[data-module]')?.dataset.module; if (id) over(() => moduleSheet(app, id)); });
};

/** Лист одного модуля. preset — значения параметров, с которыми его открыли из другого места. */
export const moduleSheet = (app, id, preset = {}) => {
  const module = MODULES.find((m) => m.id === id);
  if (!module) return;
  const fields = module.options(snapshot(app.state, { today: app.today, reads: module.reads, priv: !!module.private })).map((o) => (preset[o.name] === undefined ? o : { ...o, value: String(preset[o.name]) }));
  let ready = null; // результат готовим заранее: «Поделиться» на iPhone открывается только сразу после нажатия
  const s = sheet({
    title: module.title,
    body: `<p class="note">${esc(module.about)}</p>${fields.map(optionField).join('')}<div data-notes></div><div class="stack" data-files></div>`,
    onInput: () => { ready = null; },
  });
  const notes = s.form.querySelector('[data-notes]'); const buttons = s.form.querySelector('[data-files]');
  const show = (lines, files = []) => {
    notes.innerHTML = lines.map((t) => `<p class="note">${esc(t)}</p>`).join('');
    buttons.innerHTML = files.map((f, i) => `<button type="button" class="btn ${i ? 'ghost' : ''}" data-run="${i}">${esc(f.label ?? 'Скачать')}</button>`).join('');
  };
  const prepare = () => {
    if (ready) return ready;
    const mine = ready = runModule(module, app.state, app.today, Object.fromEntries(new FormData(s.form)));
    mine.then((out) => { if (ready === mine) show(out.notes, out.files); }, (x) => { if (ready === mine) { ready = null; show([x.message]); } });
    return mine;
  };
  s.form.addEventListener('change', () => prepare().catch(() => {}));
  prepare().catch(() => {});
  buttons.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-run]');
    if (!b) return;
    b.disabled = true;
    try { const f = (await prepare()).files[b.dataset.run]; await app.download(f.name, f.type, f.content); } catch (x) { ready = null; s.complain(x); } finally { b.disabled = false; }
  });
};
