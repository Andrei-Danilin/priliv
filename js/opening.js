// Лист начального остатка счёта: законно ли получены деньги, откуда они и какие документы это подтверждают.
import * as D from './domain.js';
import { TYPES, webUrl } from './schema.js';
import { esc, money, dayYear } from './format.js';
import { sheet, input, area, check } from './forms.js';

const dated = (d) => (d.kind === 'statement' ? `${dayYear(d.from)} – ${dayYear(d.to)}` : dayYear(d.date));
const linkOf = (d) => (/^https?:/i.test(d.original ?? '') ? webUrl(d.original) : '');

/** docsOf(state, account) — документы счёта и его сервиса, addDoc(done) открывает форму нового. */
export const openingSheet = (app, accountId, { docsOf, addDoc, fileButtons }) => {
  const acc = D.get(app.state, accountId);
  if (!acc) return;
  const picked = new Set(acc.proofIds);
  // Тарифы и договоры об условиях происхождение денег не доказывают
  const fits = (d) => d.kind !== 'terms' || picked.has(d.id);
  const row = (d) => {
    const link = linkOf(d);
    return `${check(esc(d.name), `doc:${esc(d.id)}`, picked.has(d.id), esc([TYPES.doc.fields.kind.options[d.kind], dated(d), !link && d.original].filter(Boolean).join(', ')))}
      ${link ? `<a class="btn ghost" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Открыть «${esc(d.name)}»</a>` : ''}${fileButtons(app, d.id)}`;
  };
  const docs = () => {
    const own = docsOf(app.state, acc).filter(fits);
    const other = D.list(app.state, 'doc').filter((d) => fits(d) && !own.some((x) => x.id === d.id)).sort((a, b) => a.name.localeCompare(b.name));
    return `${own.map(row).join('') || '<p class="note">Подойдёт справка о доходах, договор продажи, поданная декларация или выписка.</p>'}
      ${other.length ? `<details class="more" ${other.some((d) => picked.has(d.id)) ? 'open' : ''}><summary>Документы других счетов</summary>${other.map(row).join('')}</details>` : ''}`;
  };
  const s = sheet({
    title: 'Легальность',
    back: () => { s.form.querySelector('[data-docs]').innerHTML = docs(); },
    body: `<p class="note">${esc(acc.name)}: начальный остаток ${money(acc.opening || 0, acc.currency)}, до первой внесённой операции.</p>
      ${check('Деньги получены законно', 'legal', acc.openingLegal, 'Заработаны или получены раньше, до начала учёта. Это твоя отметка, подтверждением считается только документ.')}
      ${area('Откуда эти деньги', 'note', acc.openingNote, 'rows="3" maxlength="500" placeholder="Например, зарплата за прошлые годы, налоги уплачены"')}
      <section><h3>Доказательства</h3><div data-docs>${docs()}</div>
        <button type="button" class="btn ghost" data-add>Добавить документ</button>
        ${input('Где ещё лежит подтверждение', 'proof', acc.proof, 'maxlength="200" autocomplete="off" placeholder="Папка на диске"')}</section>`,
    onInput: (_, form, target) => { if (target?.name?.startsWith('doc:')) picked[target.checked ? 'add' : 'delete'](target.name.slice(4)); },
    onSave: (v) => {
      const { openingLegal, openingNote, proof, proofIds, ...rest } = D.get(app.state, accountId) ?? acc;
      const ids = [...picked].filter((id) => D.get(app.state, id));
      const next = { ...rest, ...(v.legal && { openingLegal: true }), ...(v.note.trim() && { openingNote: v.note.trim() }), ...(v.proof.trim() && { proof: v.proof.trim() }), ...(ids.length && { proofIds: ids }) };
      app.commit((x) => D.put(x, next), 'Сохранено');
    },
  });
  s.form.querySelector('[data-docs]').onclick = (e) => { const f = D.get(app.state, e.target.closest('[data-file]')?.dataset.file); if (f) app.file(f); };
  s.form.querySelector('[data-add]').onclick = () => addDoc((id) => picked.add(id));
};
