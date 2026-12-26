// Правки от агента: загрузка файла, просмотр «было → стало», журнал и отмена. Без подтверждения ничего не меняется.
import * as D from './domain.js';
import { TYPES } from './schema.js';
import { readChanges, prepare, applyChanges, undoChanges, logs } from './changes.js';
import { forAgent } from './agent.js';
import { esc, dayYear, plural } from './format.js';
import { sheet, input, check, uid } from './forms.js';

const LIMIT = 2e6;
const OPS = { add: 'Добавить', edit: 'Изменить', remove: 'Удалить' };
const DONE = { add: 'Добавлено', edit: 'Изменено', remove: 'Удалено' };
const count = (n) => `${n} ${plural(n, 'правка', 'правки', 'правок')}`;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Значение поля для чтения. find(id) возвращает запись, на которую ссылается поле. Неверное значение показываем как есть. */
const show = (v, f, find) => {
  if (v == null || v === '') return 'пусто';
  if (Array.isArray(v)) return v.length ? v.map((x) => show(x, { t: f?.of, to: f?.to }, find)).join(', ') : 'пусто';
  if (f?.t === 'ref') { const x = find(v); return x ? nameOf(x) || TYPES[x.type]?.label || 'запись' : 'удалённая запись'; }
  if (f?.t === 'enum') return Object.hasOwn(f.options, v) ? f.options[v] : String(v);
  if (typeof v === 'boolean') return v ? 'да' : 'нет';
  if (typeof v === 'number') return String(v).replace('.', ','); // без округления: видно ровно то, что запишется
  if (f?.t === 'date' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v))) return dayYear(v);
  if (f?.t === 'rates' && isObj(v)) return Object.entries(v).map(([c, x]) => `${c} ${show(x?.v, null, find)}`).join(', ');
  return isObj(v) ? JSON.stringify(v) : String(v);
};
const nameOf = (item) => {
  const x = item?.name || item?.note || item?.text || item?.quote;
  return typeof x === 'string' ? x : '';
};
const detail = ({ op, before, after, set }, find) => {
  const now = after ?? (op === 'remove' ? before : isObj(set) ? set : {});
  const fields = TYPES[(after ?? before)?.type]?.fields ?? {};
  const keys = [...new Set([...Object.keys(fields), ...Object.keys(now)])].filter((k) => !['id', 'type', 'updatedAt'].includes(k));
  const changed = op === 'edit' ? keys.filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(now[k])) : keys.filter((k) => now[k] != null && now[k] !== '');
  return changed.map((k) => {
    const label = fields[k]?.label ?? k; const v = show(now[k], fields[k], find);
    return `<small>${esc(label)}: ${op === 'edit' ? `${esc(show(before?.[k], fields[k], find))} → <b>${esc(v)}</b>` : esc(v)}</small>`;
  }).join('');
};
const head = (words, r) => {
  const label = Object.hasOwn(TYPES, r.type ?? '') ? TYPES[r.type].label : '';
  const name = nameOf(r.before) || nameOf(r.after);
  return `${words[r.op]}: ${esc([label, name && `«${name}»`].filter(Boolean).join(' ') || 'неизвестная запись')}`;
};

/** Раздел «Правки агента»: загрузка и журнал. */
export const agentSheet = (app) => {
  const list = logs(app.state);
  const offers = app.offers();
  const offerRow = (o) => `<li><button type="button" class="row" data-offer="${esc(o.id)}"><span class="main">${esc(o.undo ? `Отменить: ${D.get(app.state, o.undo).title}` : String(o.file?.title ?? 'Правки'))}<small>${esc(o.by ?? 'Агент')}, ${dayYear(o.date)}</small></span></button></li>`;
  const row = (l) => `<li><button type="button" class="row ${l.undone ? 'off' : ''}" data-log="${esc(l.id)}"><span class="main">${esc(l.title)}<small>${dayYear(l.date)}, ${count(l.changes.length)}${l.by ? `, ${esc(l.by)}` : ''}</small>${l.undone ? '<em class="soft">отменено</em>' : ''}</span></button></li>`;
  const s = sheet({
    title: 'Правки агента', save: 'Дальше',
    body: `${offers.length ? `<section><h3>Ждут решения</h3><ul class="rows">${offers.map(offerRow).join('')}</ul></section>` : ''}<section><h3>Данные для агента</h3><p class="note">Записи, остатки и инструкция одним файлом. Он не зашифрован: давай его только агенту, которому доверяешь.</p>
        ${check('Показать личное', 'priv', false, 'Гражданства, резидентства, декларации, где лежат документы.')}
        <button type="button" class="btn ghost" data-give="copy">Скопировать</button><button type="button" class="btn ghost" data-give="file">Сохранить файл</button></section>
      <section><h3>Ответ агента</h3><p class="note">Агент предлагает правки файлом или текстом. Сначала ты увидишь их список, без твоего подтверждения ничего не изменится.</p>
      ${input('Файл правок', 'file', '', 'type="file" accept=".json,.txt,application/json,text/plain"')}
      <label class="f"><span>Или вставь текст</span><textarea name="text" rows="4" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></label></section>
      <section><h3>Журнал</h3>${list.length ? `<ul class="rows">${list.map(row).join('')}</ul>` : '<p class="note">Здесь появятся принятые правки. Их можно будет отменить.</p>'}</section>`,
    onSave: async (v) => {
      if (v.file?.size > LIMIT) throw new Error('Файл больше 2 МБ. Раздели его на части');
      const text = v.file?.size ? await v.file.text() : v.text;
      if (!text.trim()) throw new Error('Выбери файл или вставь текст правок');
      reviewSheet(app, readChanges(text));
      return false;
    },
  });
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-log],[data-give],[data-offer]');
    if (!b) return;
    if (b.dataset.log) { logSheet(app, b.dataset.log); return; }
    if (b.dataset.offer) {
      const o = offers.find((x) => x.id === b.dataset.offer);
      try { if (o.undo) logSheet(app, o.undo, o.id); else reviewSheet(app, readChanges(JSON.stringify(o.file)), undefined, o.id); } catch (x) { app.settle(o.id, 'declined'); s.complain(new Error(`${x.message}. Предложение отклонено`)); }
      return;
    }
    const text = JSON.stringify(forAgent(app.state, { today: app.today, priv: s.form.elements.priv.checked }));
    if (b.dataset.give === 'file') { app.download(`priliv-agent-${app.today}.json`, 'application/json', text); return; }
    navigator.clipboard.writeText(text).then(() => { b.textContent = 'Скопировано'; }, () => s.complain(new Error('Браузер не дал скопировать. Сохрани файл')));
  });
};

const DECLINE = '<button type="button" class="btn ghost" data-decline>Отклонить предложение</button>';
const onDecline = (app, form, offerId) => { form.querySelector('[data-decline]').onclick = () => { app.settle(offerId, 'declined'); app.toast('Предложение отклонено'); agentSheet(app); }; };

/** Список правок с отметками. Принимаются только отмеченные. */
export const reviewSheet = (app, file, done = () => agentSheet(app), offerId) => {
  const rows = prepare(app.state, file);
  const made = new Map(rows.filter((r) => r.after && r.id).map((r) => [r.id, r.after]));
  const find = (id) => made.get(id) ?? D.get(app.state, id);
  const ready = rows.filter((r) => !r.errors.length).length;
  const line = (r, i) => `<li><label class="row pick"><input type="checkbox" name="row" value="${i}" ${r.errors.length ? 'disabled' : 'checked'}><span class="main">${head(OPS, r)}${detail({ ...r, set: file.changes[i]?.set }, find)}${r.errors.map((e) => `<em>${esc(e)}</em>`).join('')}</span></label></li>`;
  const picked = (form) => [...form.querySelectorAll('[name=row]:checked')].map((x) => Number(x.value));
  const { form } = sheet({
    title: 'Проверь правки', save: 'Принять',
    body: `${typeof file.title === 'string' ? `<h3>${esc(file.title.slice(0, 120))}</h3>` : ''}<p class="note" data-sum></p>
      <ul class="rows">${rows.map(line).join('')}</ul>${offerId ? DECLINE : ''}`,
    onInput: (v, f) => {
      f.querySelector('[data-sum]').textContent = `Отмечено ${picked(f).length} из ${rows.length}.${ready < rows.length ? ` С ошибками: ${rows.length - ready}, их принять нельзя.` : ''}`;
    },
    onSave: () => {
      const take = picked(form);
      if (!take.length) throw new Error('Отметь хотя бы одну правку');
      // Принимаем ровно то, что показано: если запись успела измениться, правка не пройдёт
      const changes = take.map((i) => ({ ...file.changes[i], ...(rows[i].before && { base: rows[i].before.updatedAt }) }));
      app.commit((s) => applyChanges(s, { ...file, changes }, { today: app.today, uid, from: offerId }), `${plural(take.length, 'Принята', 'Приняты', 'Принято')} ${count(take.length)}`);
      if (offerId) app.settle(offerId, 'accepted');
      done();
      return false;
    },
  });
  if (offerId) onDecline(app, form, offerId);
};

const logSheet = (app, id, offerId) => {
  const log = D.get(app.state, id);
  if (!log) return agentSheet(app);
  const find = (x) => D.get(app.state, x) ?? log.changes.find((c) => c.id === x)?.after;
  const line = (c) => { const r = { ...c, op: !c.before ? 'add' : c.after ? 'edit' : 'remove', type: (c.before ?? c.after)?.type }; return `<li><div class="row"><span class="main">${head(DONE, r)}${detail(r, find)}</span></div></li>`; };
  const { skipped } = undoChanges(app.state, id);
  const s = sheet({
    title: log.title,
    body: `${offerId ? '<p class="note"><b>Агент предлагает отменить эти правки.</b></p>' : ''}<p class="note">${dayYear(log.date)}${log.by ? `, ${esc(log.by)}` : ''}${log.undone ? '. Отменено' : ''}</p><ul class="rows log">${log.changes.map(line).join('')}</ul>
      ${log.undone ? '' : `${skipped.length ? `<p class="note">${count(skipped.length)} отменить нельзя: записи с тех пор изменились или на них ссылаются другие.</p>` : ''}
      ${skipped.length < log.changes.length ? '<button type="button" class="btn danger" data-undo>Отменить правки</button>' : ''}`}${offerId ? DECLINE : ''}`,
  });
  if (offerId) onDecline(app, s.form, offerId);
  const b = s.form.querySelector('[data-undo]');
  if (b) b.onclick = () => {
    if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Точно отменить?'; return; }
    let done = 0;
    app.commit((x) => { const u = undoChanges(x, id); done = u.done; return u.state; });
    if (offerId) app.settle(offerId, 'accepted');
    app.toast(`${plural(done, 'Отменена', 'Отменены', 'Отменено')} ${count(done)}`);
    agentSheet(app);
  };
};
