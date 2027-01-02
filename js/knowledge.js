// База знаний: записи и сведения из других разделов, собранные по тому, к чему относятся, поиск и форма своей записи.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled, webUrl } from './schema.js';
import { esc, dayYear, countries } from './format.js';
import { TOPICS, entries, grouped, isNote, search, topics } from './notes.js';
import { sheet, over, input, select, check, chips, area, uid } from './sheet.js';
import { pickField } from './parts.js';

const FORM = 'type kind name text topic country source checkedOn checkAgain to docId page quote share'.split(' ');
const TARGETS = ['ruleId', 'txId', 'accountId', 'serviceId'];
const CUT = 90;
const OLD = { expired: (i) => `<em>было верно до ${dayYear(i.to)}</em>`, stale: () => '<em>пора проверить снова</em>' };

const cut = (text) => (text.length > CUT ? `${text.slice(0, CUT).trimEnd()}…` : text);
/** group — раскрытая группа, внутри неё название и тема группы не повторяются. */
const row = (e, group) => {
  const links = e.links.filter((n) => n !== group?.name);
  const small = [links.join(', '), ...e.facts, e.own && cut(e.item.text)].filter(Boolean);
  const state = OLD[e.state]?.(e.item) ?? (e.old ? `<em class="soft">действовало до ${dayYear(e.item.to)}</em>` : '');
  const side = !e.own ? e.value : [group?.name, group?.section].includes(e.topic) ? '' : e.topic;
  return `<button type="button" class="row ${e.old ? 'off' : ''}" data-id="${esc(e.item.id)}"><span class="main">${esc(e.title)}${small.map((t) => `<small>${esc(t)}</small>`).join('')}${state}</span><span class="amt soft">${esc(side)}</span></button>`;
};
/** Записи сворачиваются под названием подписки, дохода, расхода, счёта или темы. */
const block = (g, open) => (g.plain ? row(g.list[0]) : `<details class="group" ${open ? 'open' : ''}><summary class="row" data-group="${esc(g.key)}"><span class="main">${esc(g.name)}${g.small ? `<small>${esc(g.small)}</small>` : ''}${g.important ? `<em class="warn">важное: ${g.important}</em>` : ''}${g.check ? `<em>пора проверить: ${g.check}</em>` : ''}</span><span class="amt soft">${g.list.length}</span></summary>${g.list.map((e) => row(e, g)).join('')}</details>`);
const sections = (list, isOpen) => list.map((s) => `<section><h3>${s.name}</h3><ul class="rows">${s.groups.map((g) => `<li>${block(g, isOpen(g))}</li>`).join('')}</ul></section>`).join('');

const EMPTY = 'Запиши сюда то, что иначе приходится искать заново: как перевести деньги, какие документы просит банк, что и когда сдаёт ИП.';
const topicChips = (names, topic) => (names.length ? chips('Тема', 'topic', [['', 'Все'], ...names.map((t) => [t, t])], topic, 'scroll') : '');

export const knowledgeSheet = (app) => {
  let all = entries(app.state, app.today);
  const opened = new Set(); // раскрытые группы: переживают поиск и возврат из записи
  let forced = false; // нашлось поиском или группа одна: показано раскрытым, выбор владельца не меняется
  const show = (form) => {
    const v = new FormData(form);
    const found = search(all, { q: v.get('q'), topic: v.get('topic') ?? '' });
    const ranked = !!v.get('q')?.trim();
    const list = grouped(found, { ranked });
    forced = ranked || list.flatMap((x) => x.groups).length === 1;
    form.querySelector('[data-found]').innerHTML = found.length ? sections(list, (g) => forced || opened.has(g.key))
      : `<p class="note">${all.length ? 'Ничего не нашлось. Попробуй другое слово или тему.' : EMPTY}</p>`;
  };
  const s = sheet({
    title: 'База знаний', add: 'Добавить запись',
    body: `${input('Поиск', 'q', '', 'type="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" placeholder="Например, комиссия или срок"')}
      <div data-topics>${topicChips(topics(all), '')}</div>
      <div class="two even"><button type="button" class="btn ghost" data-export>Выгрузить всё</button><button type="button" class="btn ghost" data-agent>Правки агента</button></div>
      <p class="note">Файл со всеми данными, чтобы агент их проверил. Не зашифрован, гражданств, резидентств и подач в нём нет, кроме отмеченных «Агенту можно читать».</p>
      <div data-found role="status"></div>`,
    onInput: (v, form) => show(form),
    // Вернулись из записи: поиск и тема те же, список и темы — свежие
    back: () => {
      all = entries(app.state, app.today);
      const names = topics(all);
      const topic = new FormData(s.form).get('topic') ?? '';
      s.form.querySelector('[data-topics]').innerHTML = topicChips(names, names.includes(topic) ? topic : '');
      show(s.form);
    },
  });
  s.form.addEventListener('click', (e) => {
    const group = e.target.closest('[data-group]');
    if (group) { if (!forced) opened[group.parentElement.open ? 'delete' : 'add'](group.dataset.group); return; }
    const b = e.target.closest('[data-id],[data-new],[data-export],[data-agent]');
    if (!b) return;
    if ('export' in b.dataset) { app.exportAll(); return; }
    if ('agent' in b.dataset) { app.agent(); return; }
    const item = D.get(app.state, b.dataset.id);
    if (!item || isNote(item)) over(() => noteForm(app, item, new FormData(s.form).get('topic'))); else app.open(item);
  });
};

const noteForm = (app, note, topic) => {
  const { state } = app;
  const n = note ?? { topic, checkedOn: app.today };
  const by = (type, key, word, fits = () => true) => D.list(state, type).filter(fits).sort((a, b) => a.name.localeCompare(b.name)).map((x) => [`${key}:${x.id}`, `${word}: ${x.name}`]);
  const at = TARGETS.find((k) => n[k]);
  const start = at ? `${at}:${n[at]}` : '';
  const targets = [['', 'Не указан'], ...by('service', 'serviceId', 'Сервис'), ...by('account', 'accountId', 'Счёт'), ...['expense', 'income', 'transfer'].flatMap((k) => by('rule', 'ruleId', TYPES.rule.fields.kind.options[k], (x) => x.kind === k))];
  const paid = at === 'txId' && D.get(state, n.txId);
  if (paid) targets.push([start, `Операция: ${D.itemName(paid)}, ${dayYear(paid.date)}`]);
  if (!targets.some(([k]) => k === start)) targets.push([start, 'Удалённая запись']);
  const known = [...new Set([...TOPICS, ...topics(entries(state, app.today))])];
  const docs = D.list(state, 'doc').sort((a, b) => a.name.localeCompare(b.name)).map((d) => [d.id, d.name]);
  if (n.docId && !D.get(state, n.docId)) docs.push([n.docId, 'Удалённый документ']);
  const link = /^https?:/i.test(n.source ?? '') && webUrl(n.source);
  const theme = pickField(known, n.topic, { name: 'topic', label: 'Тема', none: 'Не указана', fresh: { label: 'Добавить тему', placeholder: 'Новая тема', near: 'темой' } });
  const { form } = sheet({
    title: note ? 'Запись' : 'Новая запись', focus: note ? null : '[name=name]',
    body: `${input('Заголовок', 'name', n.name, 'maxlength="100" autocomplete="off" placeholder="О чём запись"')}
      ${area('Текст', 'text', n.text, `rows="8" maxlength="${TYPES.note.fields.text.max}" placeholder="Своими словами или выжимка из документа"`)}
      ${theme.html}
      <div class="two even">${select('Страна', 'country', [['', 'Не указана'], ...countries()], n.country ?? '')}${select('К чему относится', 'target', targets, start)}</div>
      ${input('Источник', 'source', n.source, 'maxlength="300" autocomplete="off" placeholder="Ссылка или описание"')}
      ${link ? `<a class="btn ghost" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Открыть источник</a>` : ''}
      <div class="two even">${input('Проверено', 'checkedOn', n.checkedOn ?? '', 'type="date"')}${input('Верно до', 'to', n.to ?? '', 'type="date"')}</div>
      ${input('Проверить снова', 'checkAgain', n.checkAgain ?? '', 'type="date"', 'Пусто — через год после проверки.')}
      <details class="more" ${n.docId || n.page || n.quote ? 'open' : ''}><summary>Место в документе</summary>
        ${docs.length ? select('Документ', 'docId', [['', 'Не указан'], ...docs], n.docId ?? '') : ''}
        ${input('Страница', 'page', n.page ?? '', 'inputmode="numeric" autocomplete="off"')}
        ${area('Цитата', 'quote', n.quote, 'rows="3" maxlength="1000"')}</details>
      ${check('Агенту можно читать', 'share', n.share, 'Чат сможет отправить эту запись в выбранный сервис, Claude или Gemini, когда ты о ней спросишь. Увидит её и агент через MCP.')}
      <p class="note">Пароли, номера карт и документов сюда не пиши. В файл из «Выгрузить всё» запись входит и без отметки.</p>`,
    onSave: (v) => {
      theme.check(v);
      const [key, id] = v.target.split(':');
      const page = v.page.trim() ? Number(v.page) : undefined;
      if (page !== undefined && !(Number.isInteger(page) && page > 0)) throw new Error('Страница: введи целое число');
      // Выбор не менялся — остаются все прежние ссылки, их у записи бывает несколько
      const same = v.target === start;
      const next = { ...carry(note, same ? FORM : [...FORM, ...TARGETS]), id: note?.id ?? uid(), type: 'note',
        ...filled({ name: v.name.trim(), text: v.text.trim(), topic: v.topic.trim(), country: v.country, source: v.source.trim(), checkedOn: v.checkedOn, checkAgain: v.checkAgain, to: v.to, docId: v.docId, page, quote: v.quote.trim(), share: v.share && true, ...(!same && key && { [key]: id }) }) };
      app.commit((s) => D.put(s, fresh(next)), 'Запись сохранена');
    },
    onDelete: note && (() => app.commit((s) => D.remove(s, note.id), 'Запись удалена')),
  });
  theme.bind(form);
};
