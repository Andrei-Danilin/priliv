// Правки от агента: загрузка файла, просмотр «было → стало», журнал и отмена. Без подтверждения ничего не меняется.
import * as D from './domain.js';
import { TYPES, isObj } from './schema.js';
import { FILE_LIMIT } from './files.js';
import { readChanges, prepare, applyChanges, undoChanges, logs } from './changes.js';
import { esc, dayYear, plural, termValue } from './format.js';
import { tabs, rows as folded } from './lists.js';
import { sheet, busy, fileInput, check, uid } from './sheet.js';
import { named, inspect, choices, decide, forCompare, withPairs } from './conflicts.js';
import { askAi, serviceOf } from './ai.js';
import { compareTask, comparePairs } from './tasks.js';
import { guide, context } from './prepare.js';

const LIMIT = 2e6;
const OPS = { add: 'Добавить', edit: 'Изменить', remove: 'Удалить' };
const DONE = { add: 'Добавлено', edit: 'Изменено', remove: 'Удалено' };
const count = (n) => `${n} ${plural(n, 'правка', 'правки', 'правок')}`;

/** Значение поля для чтения. find(id) возвращает запись, на которую ссылается поле. Неверное значение показываем как есть. */
const show = (v, f, find) => {
  if (v == null || v === '') return 'пусто';
  if (f?.t === 'people' && Array.isArray(v)) return v.map((p) => { const x = find(p?.id); return `${x ? x.name : 'удалённый человек'}${p?.amount ? ` ${show(p.amount, null, find)}` : ''}`; }).join(', ');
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
const detail = ({ op, before, after, set }, find, shown = []) => {
  const now = after ?? (op === 'remove' ? before : isObj(set) ? set : {});
  const fields = TYPES[(after ?? before)?.type]?.fields ?? {};
  const keys = [...new Set([...Object.keys(fields), ...Object.keys(now)])].filter((k) => !['id', 'type', 'updatedAt', ...shown].includes(k));
  const changed = op === 'edit' ? keys.filter((k) => JSON.stringify(before?.[k]) !== JSON.stringify(now[k])) : keys.filter((k) => now[k] != null && now[k] !== '');
  return changed.map((k) => {
    const label = fields[k]?.label ?? k; const v = show(now[k], fields[k], find);
    if (k === 'warn' && now[k]) return `<em class="warn">Важно. ${esc(v)}</em>`;
    return `<small>${esc(label)}: ${op === 'edit' ? `${esc(show(before?.[k], fields[k], find))} → <b>${esc(v)}</b>` : esc(v)}</small>`;
  }).join('');
};
const head = (words, r) => {
  const label = Object.hasOwn(TYPES, r.type ?? '') ? TYPES[r.type].label : '';
  const name = nameOf(r.before) || nameOf(r.after);
  return `${words[r.op]}: ${esc([label, name && `«${name}»`].filter(Boolean).join(' ') || 'неизвестная запись')}`;
};
// Новые документ, условие и заметка — одной строкой: их бывает много, а денег они не двигают. Остальное и любые изменения видны целиком
const BRIEF = { doc: (x) => `Документ: ${esc(x.name)}`, note: (x) => `Заметка: ${esc(nameOf(x))}`, term: (x) => `${termValue(x) ? `<b>${esc(termValue(x))}</b> ` : ''}${esc(x.text || TYPES.term.fields.kind.options[x.kind])}` };
/** Строка списка правок. tag, cls, control — чем её отмечают; marks — то, что нельзя прятать: ошибки и сомнения; rival — похожая запись { box, item }. */
const entry = (words, r, find, { tag = 'div', cls = 'row', control = '', marks = '', rival } = {}) => {
  const short = r.op === 'add' && BRIEF[r.after?.type];
  const open = `<${tag} class="${cls}">${control}<span class="main">`; const close = `${marks}</span></${tag}>`;
  if (!short) return `${open}${head(words, r)}${detail(r, find)}${close}${rival ? `${rival.box}${rival.exact ? '' : `<div class="full">${prior(rival, find)}</div>`}` : ''}`;
  return `${open}<span class="line">${short(r.after)}</span>${r.after.warn ? `<em class="warn">Важно. ${esc(r.after.warn)}</em>` : ''}${close}<button type="button" class="link" data-more aria-expanded="false" aria-label="Подробнее: ${esc(nameOf(r.after))}">Ещё</button>
    <div class="full" hidden>${detail(r, find, ['warn'])}${rival ? prior(rival, find) : ''}</div>${rival?.box ?? ''}`;
};
const prior = ({ item }, find) => `<p><b>Прежняя: ${esc(nameOf(item))}</b>${detail({ op: 'add', after: item }, find)}</p>`;
/** «Ещё» у строки: поля, цитата и источник. */
const unfold = (form) => form.addEventListener('click', (e) => {
  const b = e.target.closest('[data-more]');
  if (!b) return;
  const full = b.nextElementSibling; full.hidden = !full.hidden;
  b.textContent = full.hidden ? 'Ещё' : 'Скрыть'; b.setAttribute('aria-expanded', String(!full.hidden));
});

/** Раздел «Правки агента»: загрузка и журнал. */
export const agentSheet = (app) => {
  const list = logs(app.state);
  const offers = app.offers();
  const offerRow = (o) => `<li><button type="button" class="row" data-offer="${esc(o.id)}"><span class="main">${esc(o.undo ? `Отменить: ${D.get(app.state, o.undo).title}` : String(o.file?.title ?? 'Правки'))}<small>${esc(o.by ?? 'Агент')}, ${dayYear(o.date)}</small></span></button></li>`;
  const row = (l) => `<li><button type="button" class="row ${l.undone ? 'off' : ''}" data-log="${esc(l.id)}"><span class="main">${esc(l.title)}<small>${dayYear(l.date)}, ${count(l.changes.length)}${l.by ? `, ${esc(l.by)}` : ''}</small>${l.undone ? '<em class="soft">отменено</em>' : ''}</span></button></li>`;
  const s = sheet({
    title: 'Правки агента', save: 'Дальше', back: () => agentSheet(app),
    body: `${offers.length ? `<section><h3>Ждут решения</h3><ul class="rows">${offers.map(offerRow).join('')}</ul></section>` : ''}${tabs('agent', 'Правки или журнал', [{ id: 'new', name: 'Новые правки', body: `<section><h3>Данные для агента</h3><p class="note">Все записи с базой знаний, остатки и инструкция одним файлом. Он не зашифрован: давай его только агенту, которому доверяешь.</p>
        ${check('Показать личное', 'priv', false, 'Гражданства, резидентства, декларации, где лежат документы. Записи базы знаний входят всегда.')}
        <button type="button" class="btn ghost" data-give="copy">Скопировать</button><button type="button" class="btn ghost" data-give="file">Сохранить файл</button></section>
      <section><h3>Разобрать документ</h3><p class="note">Договор, условия биржи или выжимка из беседы превратятся в записи с источником и цитатой. Скопируй инструкцию в Claude, Gemini или другой чат, приложи документ, а ответ загрузи ниже. Названия твоих сервисов и счетов уйдут в этот чат вместе с инструкцией. Остатков в ней нет.</p>
        <button type="button" class="btn ghost" data-guide="copy">Скопировать инструкцию</button><button type="button" class="btn ghost" data-guide="file">Сохранить инструкцию файлом</button>
        ${app.demo ? '' : `<button type="button" class="btn ghost" data-read>Разобрать здесь через ${serviceOf(app.ai).name}</button>`}</section>
      <section><h3>Ответ агента</h3><p class="note">Агент предлагает правки файлом или текстом. Сначала ты увидишь их список, без твоего подтверждения ничего не изменится.</p>
      ${fileInput('Файл правок', 'file', 'accept=".json,.txt,application/json,text/plain"')}
      <label class="f"><span>Или вставь текст</span><textarea name="text" rows="4" autocapitalize="off" autocorrect="off" spellcheck="false"></textarea></label></section>` }, { id: 'log', name: 'Журнал', n: list.length, body: `<section>${list.length ? folded('log', list.map(row)) : '<p class="note">Здесь появятся принятые правки. Их можно будет отменить.</p>'}</section>` }])}`,
    onSave: async (v) => {
      if (v.file?.size > LIMIT) throw new Error('Файл больше 2 МБ. Раздели его на части');
      const text = v.file?.size ? await v.file.text() : v.text;
      if (!text.trim()) throw new Error('Выбери файл или вставь текст правок');
      reviewSheet(app, readChanges(text));
      return false;
    },
  });
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-log],[data-give],[data-offer],[data-guide],[data-read]');
    if (!b) return;
    if (b.dataset.log) { logSheet(app, b.dataset.log); return; }
    if (b.dataset.offer) {
      const o = offers.find((x) => x.id === b.dataset.offer);
      try { if (o.undo) logSheet(app, o.undo, o.id); else reviewSheet(app, readChanges(JSON.stringify(o.file)), undefined, o.id); } catch (x) { app.settle(o.id, 'declined'); s.complain(new Error(`${x.message}. Предложение отклонено`)); }
      return;
    }
    if (b.dataset.read !== undefined) { app.read(); return; }
    const priv = s.form.elements.priv.checked;
    const how = b.dataset.guide;
    if (b.dataset.give === 'file') { app.exportAll(priv); return; }
    const text = how ? guide(context(app.state, app.today)) : app.exportText(priv);
    if (how === 'file') { app.download('priliv-instrukciya.txt', 'text/plain', text); return; }
    navigator.clipboard.writeText(text).then(() => { b.textContent = 'Скопировано'; }, () => s.complain(new Error('Браузер не дал скопировать. Сохрани файл')));
  });
};

/** Документ принятых правок (новый журнал в next): новый или прежний, на который они ссылаются. */
const sourceDoc = (state, next) => {
  const made = logs(next).find((l) => !state.items[l.id]).changes.map((c) => c.after && next.items[c.id]).filter(Boolean);
  return made.find((x) => x.type === 'doc')?.id ?? made.map((x) => x.docId).find((id) => D.get(next, id));
};
const DECLINE = '<button type="button" class="btn ghost" data-decline>Отклонить предложение</button>';
const onDecline = (app, form, offerId) => { form.querySelector('[data-decline]').onclick = () => { app.settle(offerId, 'declined'); app.toast('Предложение отклонено'); agentSheet(app); }; };

const PICKS = { old: 'Оставить прежнюю', new: 'Заменить прежнюю новой', both: 'Оставить обе' };
/** Похожая запись рядом с новой и выбор владельца. Расхождения показаны полями, решение не подставлено, кроме точного повтора. */
const rivalBox = (r, i, rival, find, picked) => {
  const say = (k) => { const f = TYPES[r.type].fields[k]; return `${f.label}: ${show(rival.item[k], f, find)} → ${show(r.after[k], f, find)}`; };
  const why = rival.why ?? (rival.exact ? 'Такая запись уже есть' : rival.fields.length ? `Расходится. ${rival.fields.map(say).join('. ')}` : 'Похоже на уже внесённое');
  const label = (c) => (rival.row !== undefined && c !== 'both' ? { old: 'Оставить первую', new: 'Оставить эту' }[c] : c === 'close' ? `Прежняя до ${dayYear(D.addDays(r.after.from, -1))}, дальше новая` : PICKS[c]);
  return `<div class="rival"><p><em>${esc(why)}</em></p><p><b>${rival.row === undefined ? 'Прежняя запись' : 'В этом же файле'}</b> ${esc(nameOf(rival.item))}${rival.more ? `<small>Похожих записей ещё: ${rival.more}</small>` : ''}</p>
    <div class="chips">${choices(r.after, rival).map((c) => `<label><input type="radio" name="pick-${i}" value="${c}" ${(picked ?? (rival.exact ? 'old' : '')) === c ? 'checked' : ''}><span>${esc(label(c))}</span></label>`).join('')}</div></div>`;
};

/** Список правок с отметками. Принимаются только отмеченные, спорные — по выбору владельца. again — то, что уже выбрано, при повторной отрисовке. */
export const reviewSheet = (app, source, done = () => agentSheet(app), offerId, again = {}) => {
  const file = again.file ?? named(source);
  const rows = prepare(app.state, file, app.today);
  const found = inspect(app.state, rows, app.today);
  const checks = again.pairs ? withPairs(app.state, rows, found, again.pairs, again.ids) : found;
  const made = new Map(rows.filter((r) => r.after).map((r) => [r.id, r.after]));
  const find = (id) => made.get(id) ?? D.get(app.state, id);
  const bad = rows.filter((r) => r.errors.length).length;
  const wrong = (i) => (again.wrong ?? []).filter((x) => x.index === i).map((x) => x.text);
  const missed = again.missed ?? [];
  const rivals = rows.flatMap((_, i) => (checks[i].rival ? [i] : []));
  const mind = again.picks ?? [];
  const ai = serviceOf(app.ai);
  const marks = (r, i) => `${r.errors.map((e) => `<em>${esc(e)}</em>`).join('')}${[...wrong(i), ...checks[i].doubts].map((e) => `<em>Сверь с источником. ${esc(e)}</em>`).join('')}`;
  const line = (r, i) => {
    const { rival } = checks[i];
    const how = rival ? { rival: { ...rival, box: rivalBox(r, i, rival, find, mind[i]) } }
      : { tag: 'label', cls: 'row pick', control: `<input type="checkbox" name="row" value="${i}" ${r.errors.length ? 'disabled' : mind[i] === false ? '' : 'checked'}>` };
    return `<li class="brief" ${rival ? `data-rival="${i}"` : ''}>${entry(OPS, { ...r, set: file.changes[i]?.set }, find, { ...how, marks: marks(r, i) })}</li>`;
  };
  const picks = (form) => rows.map((r, i) => (checks[i].rival ? form.querySelector(`[name="pick-${i}"]:checked`)?.value : form.querySelector(`[name=row][value="${i}"]`).checked));
  // Важное первым: в длинном списке его легко пропустить
  const order = rows.map((_, i) => i).sort((a, b) => !!rows[b].after?.warn - !!rows[a].after?.warn);
  const alerts = rows.filter((r) => r.after?.warn && !r.errors.length).length;
  const added = rows.some((r) => r.op === 'add' && !r.errors.length);
  const { form, complain } = sheet({
    title: 'Проверь правки', save: 'Принять',
    body: `${typeof file.title === 'string' ? `<h3>${esc(file.title.slice(0, 120))}</h3>` : ''}<p class="note" data-sum role="status"></p>
      ${again.sent ? `<p class="note">${esc(again.result)}</p><details class="more"><summary>Ушло в ${esc(again.owner)}</summary><pre>${esc(JSON.stringify(again.sent, null, 1))}</pre></details>` : ''}
      ${missed.length ? `<details class="more"><summary>В тексте есть числа, которых нет в записях: ${missed.length}</summary>${missed.map((x) => `<p class="note">${esc(x.text)}</p>`).join('')}</details>` : ''}
      ${again.trail ?? ''}<ul class="rows">${order.map((i) => line(rows[i], i)).join('')}</ul>
      ${added && !app.demo && !again.sent ? `<section><button type="button" class="btn ghost" data-ai>Найти противоречия по смыслу</button><p class="note" data-ask>Повторы и разные числа приложение уже поискало само. По смыслу сравнит ${ai.name}: в ${ai.owner} уйдут новые записи и прежние о тех же сервисах и странах. Личное не уходит. Прежние записи базы знаний, декларации и правила обмена уходят, только если ты разрешил агенту их читать.</p></section>` : ''}${offerId ? DECLINE : ''}`,
    onInput: (v, f) => {
      const p = picks(f); const open = rivals.filter((i) => !p[i]).length;
      f.querySelector('[data-sum]').textContent = `Отмечено ${p.filter((x) => x && x !== 'old').length} из ${rows.length}.${alerts ? ` Важных: ${alerts}, они первые.` : ''}${bad ? ` С ошибками: ${bad}, их принять нельзя.` : ''}${rivals.length ? ` Спорных: ${rivals.length}${open ? `, без решения: ${open}` : ', все решены'}.` : ''}`;
    },
    onSave: async () => {
      const p = picks(form);
      const open = rivals.find((i) => !p[i]);
      if (open !== undefined) { form.querySelector(`[data-rival="${open}"]`).scrollIntoView({ block: 'center' }); throw new Error('Есть спорные записи без решения. Выбери, что с ними делать'); }
      if (!p.some(Boolean)) throw new Error('Отметь хотя бы одну правку');
      const next = decide(file, rows, checks, p);
      const n = next.changes.length;
      const { source } = again;
      const files = n && source && source.bytes.length <= FILE_LIMIT ? await app.keep([source]) : [];
      if (!form.isConnected) { app.unkeep(files); return false; }
      if (n) {
        let docId;
        try {
          app.commit((s) => {
            const x = applyChanges(s, next, { today: app.today, uid, from: offerId });
            docId = files.length ? sourceDoc(s, x) : undefined;
            return docId ? D.addFiles(x, docId, files) : x;
          }, `${plural(n, 'Принята', 'Приняты', 'Принято')} ${count(n)}`);
        } finally { if (!docId) app.unkeep(files); }
        if (source && !docId) app.toast(files.length ? 'Исходник не сохранён: документ не принят' : 'Исходник не сохранён: файл больше 10 МБ', 5000);
      } else app.toast('Прежние записи оставлены без изменений');
      if (offerId) app.settle(offerId, n ? 'accepted' : 'declined');
      done();
      return false;
    },
  });
  unfold(form);
  if (again.skip) Object.assign(form.querySelector('[data-close]'), { textContent: 'Пропустить', onclick: again.skip });
  if (offerId) onDecline(app, form, offerId);
  const b = form.querySelector('[data-ai]');
  if (b) b.onclick = async () => {
    const back = (more) => reviewSheet(app, source, done, offerId, { ...again, file, picks: picks(form), ...more });
    if (!app.ai) { app.setAi(() => back()); return; }
    const { fresh, old, ids } = forCompare(app.state, rows, app.today);
    if (!fresh.length) { complain(new Error('Сравнивать по смыслу нечего: новых условий, тарифов и правил в файле нет')); return; }
    const sent = () => { form.querySelector('[data-ask]').textContent = `Новые записи могли уйти в ${ai.owner}.`; };
    try {
      const got = await busy(form, `${ai.name} сравнивает: новых ${fresh.length}, прежних ${old.length}`, (signal) => askAi(app.ai, compareTask(fresh, old), { text: '' }, signal));
      if (!got) { sent(); return; }
      const pairs = comparePairs(got, fresh, old);
      const news = pairs.filter((x) => !checks[x.new].rival).length;
      back({ pairs, ids, owner: ai.owner, sent: { new: fresh, old }, result: `${ai.name} сравнил новых ${fresh.length} и прежних ${old.length}. ${news ? `Нашёл спорных: ${news}, они отмечены ниже.` : 'Новых противоречий не нашёл.'} Он может ошибиться.` });
    } catch (e) { sent(); complain(e); }
  };
};

const logSheet = (app, id, offerId) => {
  const log = D.get(app.state, id);
  if (!log) return agentSheet(app);
  const find = (x) => D.get(app.state, x) ?? log.changes.find((c) => c.id === x)?.after;
  const line = (c) => { const r = { ...c, op: !c.before ? 'add' : c.after ? 'edit' : 'remove', type: (c.before ?? c.after)?.type }; return `<li class="brief">${entry(DONE, r, find)}</li>`; };
  const { skipped } = undoChanges(app.state, id);
  const s = sheet({
    title: log.title,
    body: `${offerId ? '<p class="note"><b>Агент предлагает отменить эти правки.</b></p>' : ''}<p class="note">${dayYear(log.date)}${log.by ? `, ${esc(log.by)}` : ''}${log.undone ? '. Отменено' : ''}</p><ul class="rows log">${log.changes.map(line).join('')}</ul>
      ${log.undone ? '' : `${skipped.length ? `<p class="note">${count(skipped.length)} отменить нельзя: записи с тех пор изменились или на них ссылаются другие.</p>` : ''}
      ${skipped.length < log.changes.length ? '<button type="button" class="btn danger" data-undo>Отменить правки</button>' : ''}`}${offerId ? DECLINE : ''}`,
  });
  unfold(s.form);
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
