// Помощник в формах плана и операции: заполнить из документа, проверить условия в интернете, показать важное.
// Сам ничего не записывает: поля видит и сохраняет владелец, условия после сохранения идут на лист правок.
import * as D from './domain.js';
import { webUrl } from './schema.js';
import { esc } from './format.js';
import { planItems, split } from './fill.js';
import { termChanges } from './tasks.js';
import { verify, verifyPages } from './prepare.js';

/** Важное из условий. Слово «Важно» стоит в тексте: цвет не единственный знак. */
export const important = (terms) => (terms.length ? `<div class="alert warn" data-important><b>Важно</b>${terms.map((t) => `<p>${esc(t.warn)}</p>`).join('')}</div>` : '');
/** Что ушло в поиск и какие страницы открывал агент. */
export const trail = ({ queries, pages }) => `<details class="more"><summary>Запросы и страницы</summary>${queries.map((q) => `<p class="note">Поиск: ${esc(q)}</p>`).join('')}${pages.map(({ url }) => (webUrl(url) ? `<p class="note"><a href="${esc(webUrl(url))}" target="_blank" rel="noopener noreferrer">${esc(url)}</a></p>` : '')).join('')}</details>`;

/** Прочитанное → файл правок и то, что нужно листу правок: исходник и сверка цитат. place — к чему относятся условия, bare — сохранить документ и без условий. */
export const toReview = ({ got, by, source, pasted, web }, place, today, bare = false) => {
  const file = termChanges(got, { place, today, text: pasted, by, web: web?.name, bare });
  return { file, more: { source, ...(web && verifyPages(web.pages, file)), ...(pasted && verify([pasted], file)) } };
};

/**
 * Блок для формы расхода или дохода. item — сохранённая запись, kind() — о чём документ, once — можно ли записи быть разовой, repeat — повтор записи → поля формы.
 * У операции свой receipt(прочитанное, значения формы, { touched, saved }) → { fill, differ, note }, условий из интернета у неё нет.
 * onFill(имя, форма) — поле заполнено прочитанным. Возвращает { html, bind(form), touch(имя поля), has(имя поля), reprice(form), reviews(к чему относится) }.
 */
export const assist = (app, { item, kind, once, repeat, receipt, onFill }) => {
  const found = []; // прочитанное: { got, by, source?, pasted?, web?, fill, differ, note }
  const touched = new Set();
  const papers = item ? D.papersOf(app.state, item.id) : [];
  const html = `${important(D.warnings(papers, app.today))}
    ${app.demo ? '' : `<div class="chips hints" data-assist><button type="button" data-ask="doc">${receipt ? 'Заполнить из чека или снимка' : 'Заполнить из документа'}</button>${receipt ? '' : '<button type="button" data-ask="web">Проверить условия в интернете</button>'}</div><div data-found role="status"></div>`}
    ${papers.length ? `<button type="button" class="btn ghost" data-papers>Условия и документы: ${papers.length}</button>` : ''}`;

  const put = (form, { key, values }) => {
    for (const [k, x] of Object.entries(key === 'repeat' ? repeat(values) : values)) {
      const el = form.elements[k];
      if (el?.type === 'radio') el.checked = el.value === x; // выбор из одного: у группы хватает value
      else if (el) el.value = x;
      touched.add(k);
    }
    onFill?.(key, form);
    if (key === 'end') form.elements.end.closest('details').open = true;
  };
  const block = (x, i) => {
    const terms = x.got.terms ?? [];
    const rest = terms.length + (x.got.notes?.length ?? 0);
    return `<section><h3>${x.web ? `В интернете: ${esc(x.web.name)}` : esc(x.got.name || 'Из документа')}</h3>
      <p class="note">${x.fill.length ? `Заполнено: ${x.fill.map((f) => `${f.label.toLowerCase()} — ${esc(f.text)}`).join(', ')}. Сверь перед сохранением.` : 'В форме ничего не изменилось.'}${x.got.plan?.quote && x.fill.concat(x.differ).some((f) => f.key === 'price') ? ` «${esc(x.got.plan.quote)}»` : ''}${x.note ? ` ${esc(x.note)}` : ''}</p>
      ${x.differ.map((f, n) => `<p>${esc(f.label)}: ${x.web ? 'на сайте' : 'в документе'} <b>${esc(f.text)}</b>, ${f.offer ? 'а счёт в другой валюте. Впиши, сколько прошло по счёту, или возьми сумму по курсу' : 'у тебя иначе'}.</p><button type="button" class="btn ghost" data-take="${i}:${n}">Взять ${esc(f.offer ?? f.text)}</button>`).join('')}
      ${important(terms.filter((t) => t.warn))}
      <p class="note">${rest ? `Условий и заметок: ${rest}. После «Сохранить» увидишь их списком и выберешь нужные.` : x.web ? 'Других условий не нашлось.' : 'Условий в документе нет, сохранится сам документ.'}${x.web?.lost ? ` Отброшено без подтверждения: ${x.web.lost}.` : ''}</p>
      ${x.web ? trail(x.web) : ''}</section>`;
  };
  const show = (form) => {
    form.querySelector('[data-found]').innerHTML = found.map(block).join('');
    form.dispatchEvent(new Event('input')); // подписи и видимость полей зависят от подставленного
  };
  const bind = (form) => {
    const take = (x) => {
      if (receipt) {
        const r = receipt(x.got.plan, Object.fromEntries(new FormData(form)), { touched, saved: !!item });
        r.fill.forEach((i) => put(form, i));
        found.push({ ...x, ...r });
        show(form);
        return;
      }
      const { items, note } = planItems(x.got.plan, { currencies: D.currencies(app.state), today: app.today });
      const fits = items.filter((i) => form.elements[Object.keys(i.key === 'repeat' ? { freq: 1 } : i.values)[0]] && !(i.values.freq === 'once' && !once));
      const { fill, differ } = split(fits.map((i) => (i.key === 'repeat' ? { ...i, raw: i.values, values: repeat(i.values) } : i)), Object.fromEntries(new FormData(form)), { touched, saved: !!item });
      const back = (i) => (i.raw ? { ...i, values: i.raw } : i);
      fill.forEach((i) => put(form, back(i)));
      found.push({ ...x, note, fill, differ: differ.map(back) });
      show(form);
    };
    form.addEventListener('click', (e) => {
      const b = e.target.closest('[data-ask],[data-take],[data-papers]');
      if (!b) return;
      if (b.dataset.take) {
        const [i, n] = b.dataset.take.split(':').map(Number);
        const [taken] = found[i].differ.splice(n, 1);
        put(form, taken); found[i].fill.push(taken);
        if (['from', 'to'].includes(taken.key)) reprice(form);
        show(form);
      } else if (b.dataset.ask === 'doc') app.readPlan({ kind: kind(), take });
      else if (b.dataset.ask) app.checkWeb({ name: form.elements.name.value.trim(), site: form.elements.url?.value ?? '', kind: kind(), take });
      else app.papers(item.id);
    });
  };
  /** Счёт сменили, и валюта могла стать другой: сумма из чека считается заново, введённая руками остаётся. */
  const reprice = (form) => {
    for (const x of found) {
      const price = (i) => ['price', 'got', 'fee'].includes(i.key);
      for (const [k, was] of x.fill.filter(price).flatMap((i) => Object.entries(i.values))) if (form.elements[k].value === was) form.elements[k].value = '';
      const r = receipt(x.got.plan, Object.fromEntries(new FormData(form)), { touched, saved: !!item });
      const swap = (list, next) => [...list.filter((i) => !price(i)), ...next.filter(price)];
      r.fill.filter(price).forEach((i) => put(form, i));
      Object.assign(x, { fill: swap(x.fill, r.fill), differ: swap(x.differ, r.differ), note: r.note });
    }
    if (found.length) form.querySelector('[data-found]').innerHTML = found.map(block).join('');
  };
  /** Правки по прочитанному, для уже сохранённой записи. place — { ruleId } или { txId }. Из интернета без условий сохранять нечего. */
  const reviews = (place) => found.filter((x) => !x.web || x.got.terms.length).map((x) => toReview(x, place, app.today, !x.web));
  return { html, bind, touch: (name) => name && touched.add(name), has: (name) => touched.has(name), reprice, reviews };
};
