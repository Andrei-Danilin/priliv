// Оболочка модулей: список, форма параметров, выдача файла. Модуль получает только снимок данных.
import { MODULES } from '../modules/index.js';
import { snapshot } from './snapshot.js';
import { esc } from './format.js';
import { sheet, input, select } from './forms.js';

/** Запуск модуля на снимке данных: { files: [{ name, type, content }] }. */
export const runModule = async (module, state, today, options = {}) => {
  const data = snapshot(state, { today, reads: module.reads, priv: !!module.private });
  const out = await module.run(data, options);
  if (!Array.isArray(out?.files) || !out.files.length) throw new Error('Модуль не вернул файл');
  return out;
};
const optionField = (o) => (o.options ? select(esc(o.label), o.name, o.options.map((x) => (Array.isArray(x) ? x : [x, x])), o.value ?? '') : input(esc(o.label), o.name, o.value ?? '', 'maxlength="80" autocomplete="off"', esc(o.hint ?? '')));

export const modulesSheet = (app) => {
  const s = sheet({
    title: 'Отчёты и выгрузки',
    body: `<ul class="rows">${MODULES.map((m) => `<li><button type="button" class="row" data-module="${esc(m.id)}"><span class="main">${esc(m.title)}<small>${esc(m.about)}</small>${m.private ? '<em class="soft">видит личные поля</em>' : ''}</span></button></li>`).join('')}</ul>`,
  });
  s.form.addEventListener('click', (e) => { const m = MODULES.find((x) => x.id === e.target.closest('[data-module]')?.dataset.module); if (m) moduleSheet(app, m); });
};

const moduleSheet = (app, module) => {
  const fields = module.options(snapshot(app.state, { today: app.today, reads: module.reads, priv: !!module.private }));
  let ready = null; // результат готовим заранее: «Поделиться» на iPhone открывается только сразу после нажатия
  const s = sheet({
    title: module.title,
    body: `<p class="note">${esc(module.about)}</p>${fields.map(optionField).join('')}<button type="button" class="btn" data-run>Скачать</button>`,
    onInput: () => { ready = null; },
  });
  const prepare = () => { ready ??= runModule(module, app.state, app.today, Object.fromEntries(new FormData(s.form))); return ready; };
  s.form.addEventListener('change', () => prepare().catch(() => {}));
  prepare().catch(() => {});
  s.form.querySelector('[data-run]').onclick = async (e) => {
    e.target.disabled = true;
    try { for (const f of (await prepare()).files) await app.download(f.name, f.type, f.content); } catch (x) { ready = null; s.complain(x); } finally { e.target.disabled = false; }
  };
};
