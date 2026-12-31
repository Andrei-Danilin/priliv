// Документы счёта и условия из них: комиссии, лимиты, сроки. Исходники лежат отдельными зашифрованными файлами.
import * as D from './domain.js';
import { TYPES, carry, fresh, filled, webUrl } from './schema.js';
import { esc, dayYear, plural, raw, termValue } from './format.js';
import { FILE_LIMIT, pictureType, readSource } from './files.js';
import { readerSheet, webReview } from './reader.js';
import { tabs, rows } from './lists.js';
import { toB64 } from './crypto.js';
import { sheet, over, shut, input, fileInput, select, seg, showIf, uid } from './sheet.js';

const opts = (type, field) => Object.entries(TYPES[type].fields[field].options);
const label = (type, field, v) => TYPES[type].fields[field].options[v] ?? '';
const TERM_FORM = 'kind value unit min max currency text warn from to docId page quote confirmed'.split(' ');
const DOC_FORM = 'kind name date from to original'.split(' ');


/** Записи счёта и его сервиса или записи плана. */
const papersOf = (state, type, acc) => D.list(state, type).filter((i) => i.accountId === acc.id || i.ruleId === acc.id || i.txId === acc.id || (acc.serviceId && i.serviceId === acc.serviceId));
export const docsOf = (state, acc) => papersOf(state, 'doc', acc).sort((a, b) => ((a.date ?? a.to) < (b.date ?? b.to) ? 1 : -1));

/** К чему привязать новую запись. */
const placeOf = (x) => ({ [{ rule: 'ruleId', tx: 'txId' }[x.type] ?? 'accountId']: x.id });
/** У операции своей валюты нет, она в валюте счёта. */
const currencyOf = (state, x) => x.currency ?? D.get(state, x.accountId)?.currency ?? 'USD';

/** Всё, что известно об условиях счёта, записи плана или операции: собственные записи и записи сервиса. */
export const papersSheet = (app, accountId) => {
  const { state, today } = app;
  const acc = D.get(state, accountId);
  const mine = (type) => papersOf(state, type, acc);
  const plan = acc.type !== 'account';
  const once = acc.type === 'tx'; // чек читают в форме самой операции, искать в интернете о ней нечего
  const old = (t) => !!t.to && t.to < today;
  const terms = mine('term').sort((a, b) => old(a) - old(b) || !!b.warn - !!a.warn || label('term', 'kind', a.kind).localeCompare(label('term', 'kind', b.kind)));
  const docs = docsOf(state, acc);
  const termRow = (t) => {
    const doc = D.get(state, t.docId);
    const small = [t.text, doc && `${doc.name}${t.page ? `, с. ${t.page}` : ''}`, old(t) ? `Действовало до ${dayYear(t.to)}` : t.from > today && `Начнёт действовать ${dayYear(t.from)}`].filter(Boolean);
    return `<li><button type="button" class="row ${old(t) ? 'off' : ''}" data-term="${esc(t.id)}"><span class="main">${esc(label('term', 'kind', t.kind))}${t.warn ? `<em class="warn">Важно. ${esc(t.warn)}</em>` : ''}${small.map((x) => `<small>${esc(x)}</small>`).join('')}${t.confirmed ? '' : '<em>не проверено</em>'}</span><span class="amt">${esc(termValue(t))}</span></button></li>`;
  };
  const docRow = (d) => `<li><button type="button" class="row" data-doc="${esc(d.id)}"><span class="main">${esc(d.name)}<small>${esc(label('doc', 'kind', d.kind))}, ${d.kind === 'statement' ? `${dayYear(d.from)} – ${dayYear(d.to)}` : dayYear(d.date)}</small></span></button></li>`;
  const s = sheet({
    title: D.itemName(acc), add: 'Добавить условие или документ', back: () => papersSheet(app, accountId),
    body: tabs(`papers-${accountId}`, 'Условия или документы', [{ id: 'terms', name: 'Условия', n: terms.length, body: `<section>${terms.length ? rows(`terms-${accountId}`, terms.map(termRow), { must: terms.map((t) => !old(t) && (t.warn || !t.confirmed)) }) : `<p class="note">${once ? 'Внеси гарантию или срок возврата.' : plan ? 'Внеси цену, правила продления и отказа.' : 'Внеси комиссии, лимиты и ограничения из тарифов счёта.'}</p>`}
        ${app.demo || once ? '' : '<button type="button" class="btn ghost" data-new="web">Проверить условия в интернете</button>'}</section>` }, { id: 'docs', name: 'Документы', n: docs.length, body: `<section>${docs.length ? rows(`docs-${accountId}`, docs.map(docRow)) : '<p class="note">Приложи договор, тарифы, выписку или справку, чтобы источник всегда был под рукой.</p>'}
        ${plan || app.demo ? '' : '<button type="button" class="btn ghost" data-new="csv">Загрузить выписку</button>'}
        ${app.demo || once ? '' : '<button type="button" class="btn ghost" data-new="read">Прочитать тарифы или договор</button>'}</section>` }]),
  });
  s.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-term],[data-doc],[data-new]');
    if (!b) return;
    const { term, doc } = b.dataset;
    const add = b.dataset.new || (s.form.querySelector('[data-tab=terms]').ariaPressed === 'true' ? 'term' : 'doc'); // кнопка в шапке добавляет в открытую вкладку
    // Загрузка идёт в несколько листов, в конце последний закрывается сам (shut)
    if (add === 'csv') app.upload(accountId);
    else if (add === 'read') over(() => readerSheet(app, accountId, shut));
    else if (add === 'web') {
      const service = D.get(app.state, acc.serviceId);
      over(() => webReview(app, service ? { serviceId: service.id } : placeOf(acc), service?.name ?? (plan ? acc.name : ''), shut));
    } else if (term || (!doc && add === 'term')) over(() => termForm(app, accountId, D.get(app.state, term)));
    else if (D.get(app.state, doc)?.lines) app.open(D.get(app.state, doc)); // выписка открывается сверкой
    else over(() => docForm(app, accountId, D.get(app.state, doc)));
  });
};

/** Открыть условие или документ не со счёта и не из плана. У записи сервиса берётся любой его счёт, без счетов показать её негде. */
export const paperForm = (app, item) => {
  const acc = D.get(app.state, item.accountId) ?? D.get(app.state, item.ruleId) ?? D.get(app.state, item.txId) ?? D.list(app.state, 'account').find((a) => a.serviceId === item.serviceId);
  if (!acc) return app.toast('Сначала добавь счёт в этом сервисе');
  return (item.type === 'term' ? termForm : docForm)(app, acc.id, item);
};

const termForm = (app, accountId, term) => {
  const docs = docsOf(app.state, D.get(app.state, accountId));
  const t = term ?? { kind: 'transfer', unit: 'pct' };
  const start = { value: raw(t.value), min: raw(t.min), max: raw(t.max) };
  const cur = t.currency ?? currencyOf(app.state, D.get(app.state, accountId));
  sheet({
    title: term ? 'Условие' : 'Новое условие', save: term && !term.confirmed ? 'Подтвердить' : 'Сохранить',
    body: `${t.quote ? `<p class="note">${t.url ? 'Со страницы' : 'Из документа'}: «${esc(t.quote)}»</p>` : ''}${webUrl(t.url) ? `<a class="btn ghost" href="${esc(webUrl(t.url))}" target="_blank" rel="noopener noreferrer">Открыть страницу</a>` : ''}
      ${select('Вид', 'kind', opts('term', 'kind'), t.kind)}
      <div class="two">${input('Значение', 'value', start.value, 'inputmode="decimal" autocomplete="off" placeholder="0"')}${select('Единица', 'unit', opts('term', 'unit'), t.unit ?? 'pct')}</div>
      <div class="two" data-range>${input('Не меньше', 'min', start.min, 'inputmode="decimal" autocomplete="off"')}${input('Не больше', 'max', start.max, 'inputmode="decimal" autocomplete="off"')}</div>
      <div data-cur-box>${select('Валюта', 'currency', [...new Set([...D.currencies(app.state), cur])].map((c) => [c, c]), cur)}</div>
      ${input('Важно', 'warn', t.warn, 'maxlength="300" autocomplete="off" placeholder="Например, продлевается само"', 'Чем условие может удивить. Приложение выделит его.')}
      ${input('Когда действует', 'text', t.text, 'maxlength="200" autocomplete="off" placeholder="Например, только для SWIFT"')}
      <details class="more" ${t.docId || t.from || t.to ? 'open' : ''}><summary>Источник и срок</summary>
        ${docs.length ? select('Документ', 'docId', [['', 'Не указан'], ...docs.map((d) => [d.id, d.name])], t.docId ?? '') : ''}
        ${input('Страница', 'page', t.page ?? '', 'inputmode="numeric" autocomplete="off"')}
        ${input('Цитата', 'quote', t.quote, 'maxlength="300" autocomplete="off"', 'Без номеров счетов и документов.')}
        ${input('Действует с', 'from', t.from ?? '', 'type="date"')}
        ${input('Действует по', 'to', t.to ?? '', 'type="date"', 'Если тариф изменился, укажи здесь последний день и добавь новое условие.')}
      </details>`,
    onInput: (v, form) => {
      showIf(form, '[data-range]', v.unit === 'pct');
      showIf(form, '[data-cur-box]', v.unit === 'sum' || (v.unit === 'pct' && !!(v.min.trim() || v.max.trim())));
    },
    onSave: (v) => {
      const read = (name, what, thousands) => {
        if (term && v[name] === start[name] && v.unit === term.unit) return term[name];
        if (!v[name].trim()) return undefined;
        const x = D.parseNum(v[name], { thousands });
        if (!(x >= 0)) throw new Error(`${what}: введи число`);
        return x;
      };
      const value = read('value', 'Значение', v.unit === 'sum');
      const range = v.unit === 'pct' && value !== undefined ? { min: read('min', 'Не меньше', true), max: read('max', 'Не больше', true) } : {};
      const page = v.page.trim() ? Number(v.page) : undefined;
      if (page !== undefined && !(Number.isInteger(page) && page > 0)) throw new Error('Страница: введи целое число');
      const money = (value !== undefined && v.unit === 'sum') || range.min !== undefined || range.max !== undefined;
      const next = { ...carry(term, TERM_FORM), ...(term ? {} : placeOf(D.get(app.state, accountId))), id: term?.id ?? uid(), type: 'term', confirmed: true,
        ...filled({ kind: v.kind, value, unit: value === undefined ? '' : v.unit, ...range, currency: money ? v.currency : '', text: v.text.trim(), warn: v.warn.trim(), from: v.from, to: v.to, docId: v.docId ?? t.docId, page, quote: v.quote.trim() }) };
      app.commit((s) => D.put(s, fresh(next)), 'Условие сохранено');
    },
    onDelete: term && (() => app.commit((s) => D.remove(s, term.id), 'Условие удалено')),
  });
};

const kb = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} КБ` : `${(n / 1e6).toFixed(1).replace('.', ',')} МБ`);
export const fileButtons = (app, docId) => D.filesOf(app.state, docId).map((f) => `<button type="button" class="btn ghost" data-file="${esc(f.id)}">Показать «${esc(f.name)}»</button>`).join('');
/** Просмотр исходника. Сохранить — отдельное нажатие: iPhone открывает «Поделиться» только сразу после него. */
export const fileSheet = (app, file) => {
  const s = sheet({
    title: 'Исходник',
    body: `<p class="note">${esc(file.name)}, ${kb(file.size)}${{ local: '. Хранится только на этом устройстве: GitHub не подключён', wait: '. Ещё не отправлен на GitHub' }[app.fileState(file.id)] ?? ''}</p><p class="note" role="status" data-state>Открываю…</p><div data-view></div>
      <button type="button" class="btn" data-save hidden>Открыть или сохранить</button>`,
    onDelete: () => app.commit((x) => D.remove(x, file.id), 'Исходник удалён'),
    sure: 'Точно удалить? В истории GitHub останется зашифрованная копия',
  });
  app.fileBytes(file).then((bytes) => {
    if (!s.form.isConnected) return;
    const mime = pictureType(bytes);
    s.form.querySelector('[data-state]').textContent = '';
    if (mime) s.form.querySelector('[data-view]').append(Object.assign(new Image(), { className: 'scan', alt: file.name, src: `data:${mime};base64,${toB64(bytes)}` }));
    const b = s.form.querySelector('[data-save]');
    b.hidden = false; b.onclick = () => app.download(file.name, file.mime, bytes);
  }, (e) => { s.form.querySelector('[data-state]').textContent = ''; s.complain(e); });
};

/** done(id) — документ сохранён. */
export const docForm = (app, accountId, doc, { kind = 'terms', done } = {}) => {
  const d = doc ?? { kind };
  const loaded = doc ? D.statementTxs(app.state, doc.id).length : 0;
  const s = sheet({
    title: doc ? 'Документ' : 'Новый документ', focus: doc ? null : '[name=name]',
    body: `${seg('kind', opts('doc', 'kind').filter(([k]) => k !== 'statement' || d.kind === k || D.get(app.state, accountId).type === 'account'), d.kind)}
      ${input('Название', 'name', d.name, 'maxlength="80" autocomplete="off" placeholder="Тарифы, договор, выписка"')}
      <div data-one>${input('Дата документа', 'date', d.date ?? '', 'type="date"')}</div>
      <div data-period>${input('Начало периода', 'from', d.from ?? '', 'type="date"')}${input('Конец периода', 'to', d.to ?? '', 'type="date"')}</div>
      ${input('Где лежит оригинал', 'original', d.original, 'maxlength="200" autocomplete="off" placeholder="Папка или ссылка"')}
      <section><h3>Исходник</h3><div data-files>${doc ? fileButtons(app, doc.id) : ''}</div>
        ${app.demo ? '<p class="note">В примере файлы не прикладываются.</p>' : fileInput('Приложить файлы', 'files', 'multiple accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx,.csv,.txt,.eml"', 'До 10 МБ каждый. Шифруются твоим паролем до отправки на GitHub.')}</section>`,
    back: () => { s.form.querySelector('[data-files]').innerHTML = doc ? fileButtons(app, doc.id) : ''; },
    onInput: (v, form) => { showIf(form, '[data-one]', v.kind !== 'statement'); showIf(form, '[data-period]', v.kind === 'statement'); },
    onSave: async (v, form) => {
      const dates = v.kind === 'statement' ? { from: v.from, to: v.to } : { date: v.date };
      const next = { ...carry(doc, DOC_FORM), ...(doc ? {} : placeOf(D.get(app.state, accountId))), id: doc?.id ?? uid(), type: 'doc', ...filled({ kind: v.kind, name: v.name.trim(), ...dates, original: v.original.trim() }) };
      fresh(next);
      const sources = await Promise.all([...(form.elements.files?.files ?? [])].map((f) => readSource(f, FILE_LIMIT)));
      const files = await app.keep(sources);
      if (!form.isConnected) { app.unkeep(files); return; } // лист закрыли, пока шифровались файлы
      app.commit((x) => D.addFiles(D.put(x, next), next.id, files), 'Документ сохранён');
      done?.(next.id);
    },
    onDelete: doc && (() => app.commit((s) => (loaded ? D.removeStatement(s, doc.id, app.today) : D.remove(s, doc.id)), 'Документ удалён')),
    sure: loaded ? `Точно удалить? Удалятся и ${loaded} ${plural(loaded, 'операция', 'операции', 'операций')} из выписки` : 'Точно удалить? Условия из него останутся',
  });
  s.form.querySelector('[data-files]').onclick = (e) => { const f = D.get(app.state, e.target.closest('[data-file]')?.dataset.file); if (f) app.file(f); };
};
