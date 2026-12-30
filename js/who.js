// «Для кого»: выбор людей и долей в формах операции, записи плана и группы. Считает entry.js, здесь только поля.
import * as D from './domain.js';
import { esc, field, num } from './format.js';
import { seg, showIf, uid } from './sheet.js';
import { shareMode, sharePeople } from './entry.js';

const MODES = [['each', 'Каждому'], ['all', 'На всех'], ['own', 'Разные']];
const values = (form) => Object.fromEntries(new FormData(form));

/**
 * Люди одной формы. seeds — добавленные в форме, из которой открыли эту, но ещё не сохранённые.
 * На листе блоков бывает несколько: имя, добавленное в одном, появляется во всех.
 */
export const whoKit = (state, seeds = []) => {
  const list = [...D.persons(state), ...seeds];
  const blocks = [];

  /** Отметки людей и добавление имени. key — приставка полей, ids — кто отмечен, grown(form, i) — в списке новый человек. */
  const picker = ({ key = '', ids = [], grown }) => {
    const [who, fresh] = [(i) => `who${key}_${i}`, `newwho${key}`];
    const box = (form) => form.querySelector(`[data-who="${key}"]`);
    const chip = (p, i, on) => `<label><input type="checkbox" name="${who(i)}" ${on ? 'checked' : ''}><span>${esc(p.name)}</span></label>`;
    const chosen = (v) => list.map((p, i) => i).filter((i) => v[who(i)]);
    const add = (form) => {
      const input = form.elements[fresh]; const name = input.value.trim();
      if (!name) return;
      let i = list.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
      if (i < 0) { i = list.push({ id: uid(), type: 'person', name }) - 1; for (const b of blocks) b.grow(form, i); }
      input.value = ''; input.closest('[data-new-who]').hidden = true;
      form.elements[who(i)].checked = true;
      form.elements[who(i)].dispatchEvent(new Event('input', { bubbles: true }));
    };
    const it = {
      who, box, chosen,
      wrap: (more = '') => `<fieldset class="f who" data-who="${key}"><legend>Для кого</legend>
        <div class="chips">${list.map((p, i) => chip(p, i, ids.includes(p.id))).join('')}<button type="button" data-more-who aria-label="Добавить человека">${list.length ? '+' : 'Добавить человека'}</button></div>
        <div class="line" data-new-who hidden><input name="${fresh}" maxlength="40" autocomplete="off" placeholder="Имя" aria-label="Имя"><button type="button" class="btn ghost" data-add-who>Добавить</button></div>${more}</fieldset>`,
      grow: (form, i) => {
        const plus = box(form).querySelector('[data-more-who]');
        plus.insertAdjacentHTML('beforebegin', chip(list[i], i, false)); plus.textContent = '+';
        grown?.(form, i);
      },
      bind: (form) => {
        box(form).addEventListener('click', (e) => {
          if (e.target.closest('[data-more-who]')) { box(form).querySelector('[data-new-who]').hidden = false; form.elements[fresh].focus(); }
          if (e.target.closest('[data-add-who]')) add(form);
        });
        form.elements[fresh].addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(form); } });
      },
      ids: (v) => chosen(v).map((i) => list[i].id),
      check: (v) => { if (v[fresh]?.trim()) throw new Error('Нажми «Добавить» рядом с именем'); },
    };
    blocks.push(it);
    return it;
  };

  /**
   * Люди вместе с суммой. people и amount — с чем открыта форма, base — сумма, от которой посчитаны доли, field — имя поля суммы,
   * due — это оплата события плана: снятый человек уносит свою долю, а общий остаток платится вместе с последними.
   * together — новую сумму сначала считать общей. shown — что поставить в поле суммы: при «Каждому» там доля одного.
   */
  const block = ({ key = '', people = [], amount, base = amount, field: sumName = 'amount', together = false, due = false } = {}) => {
    const [own, split] = [(i) => `own${key}_${i}`, `split${key}`];
    const start = new Map(people.map((p) => [p.id, amount > 0 || !base ? p.amount : undefined]));
    const share = (p, i) => `<label class="f" data-own="${i}"><span>${esc(p.name)}</span><input name="${own(i)}" value="${esc(field(start.get(p.id)))}" inputmode="decimal" autocomplete="off" data-num placeholder="0"></label>`;
    const picked = picker({ key, ids: people.map((p) => p.id), grown: (form, i) => box(form).querySelector('[data-shares]').insertAdjacentHTML('beforeend', share(list[i], i)) });
    const { box, chosen } = picked;
    let keep = amount > 0; // сумма уже была: отметка людей её не увеличивает
    let mode = people.length ? shareMode(people, base) : keep || together ? 'all' : 'each';
    let follow = !keep || mode !== 'own' || D.near(people.reduce((s, p) => s + p.amount, 0), amount); // общая сумма складывается из долей
    let touched = people.length > 0;
    let full = amount; // сумма события целиком
    const read = (v) => sharePeople({ ids: picked.ids(v), mode: v[split] ?? mode, amount: D.parseNum(v[sumName]), own: chosen(v).map((i) => D.parseNum(v[own(i)])) });
    const text = (v) => { const { total } = read(v); return total === D.parseNum(v[sumName]) || Number.isNaN(total) ? v[sumName] : String(total).replace('.', ','); };
    const write = (form, v, name, x) => { v[name] = form.elements[name].value = field(x > 0 ? Math.round(x * 1e8) / 1e8 : NaN); };
    const turn = (form, v, m) => { v[split] = m; for (const r of form.querySelectorAll(`[name=${split}]`)) r.checked = r.value === m; };
    return {
      shown: mode === 'each' && people.length > 1 && amount > 0 ? amount / people.length : amount,
      html: picked.wrap(`<div data-split>${seg(split, MODES, mode)}</div>
        <div class="two even" data-shares>${list.map(share).join('')}</div>
        <p class="note" data-share role="status"></p>`),
      bind: picked.bind, ids: picked.ids,
      /** Приводит поля в порядок после ввода и возвращает сумму записи текстом. whole — делить нельзя, cur — валюта. */
      sync: (v, form, target, { whole = false, cur = '' } = {}) => {
        const on = chosen(v); const n = on.length;
        const name = typeof target?.name === 'string' ? target.name : ''; // у самой формы name — это поле «Название»
        const marked = name.startsWith(`who${key}_`);
        if (marked) touched = true;
        if (whole && v[split] !== 'all') { keep ||= n > 1; turn(form, v, 'all'); }
        const next = v[split];
        const sum = () => on.reduce((s, i) => s + (D.parseNum(v[own(i)]) || 0), 0);
        if (next !== mode) {
          const was = D.parseNum(v[sumName]);
          const total = mode === 'each' && n > 1 ? was * n : was;
          if (next === 'own') { for (const i of on) write(form, v, own(i), total / n); write(form, v, sumName, total); follow = true; }
          else if (next === 'each' && n > 1 && (keep || mode === 'own')) write(form, v, sumName, total / n);
          else if (next === 'all' && keep) write(form, v, sumName, total);
          mode = next;
        } else if (mode === 'own') {
          if (name === sumName) follow = D.near(sum(), D.parseNum(v[sumName]));
          else if (due && marked) write(form, v, sumName, n === people.length ? full : sum());
          else if (follow && (name.startsWith(`own${key}_`) || marked)) write(form, v, sumName, sum());
        }
        const at = box(form);
        showIf(at, '[data-split]', !whole && (n > 1 || (n === 1 && mode === 'own')));
        showIf(at, '[data-shares]', mode === 'own' && n > 0);
        at.querySelectorAll('[data-own]').forEach((el) => { el.hidden = !on.includes(Number(el.dataset.own)); });
        const { total } = read(v);
        const given = sum();
        at.querySelector('[data-share]').textContent = !n ? '' : mode === 'own' ? (D.near(given, total) || !(total > 0) ? '' : given < total ? `Поделено ${num(given)} из ${num(total)} ${cur}, остальное общее.` : `Доли вместе ${num(given)} ${cur}, это больше суммы.`)
          : n < 2 ? '' : mode === 'all' ? 'Сумма общая и на доли не делится.' : total > 0 ? `${n} × ${num(total / n)} = ${num(total)} ${cur}` : 'Впиши сумму на одного, приложение умножит.';
        return text(v);
      },
      each: (v) => mode === 'each' && chosen(v).length > 1,
      /** Сумма записи по тому, что сейчас в форме. */
      text: (form) => text(values(form)),
      /** Сумму поставило приложение: она на всю запись, доли меняются вместе с ней. */
      set: (form, total) => {
        const v = values(form); const n = chosen(v).length;
        if (mode === 'own') { const was = read(v).total; for (const i of chosen(v)) write(form, v, own(i), (D.parseNum(v[own(i)]) * total) / was); }
        write(form, v, sumName, mode === 'each' && n > 1 ? total / n : total);
        if (n === people.length) full = total;
      },
      /** Сумма взята из документа: она на всех. */
      together: (form) => { keep = true; const v = values(form); if (chosen(v).length > 1) { mode = 'all'; turn(form, v, 'all'); } },
      /** Те же люди, что в другом блоке, пока здесь не выбрали своих. */
      copy: (form, v, ids) => {
        if (touched) return;
        list.forEach((p, i) => { const on = ids.includes(p.id); form.elements[picked.who(i)].checked = on; if (on) v[picked.who(i)] = 'on'; else delete v[picked.who(i)]; });
      },
      read: (v) => {
        picked.check(v);
        const { people: out, total } = read(v);
        for (const p of out ?? []) if ('amount' in p && !(p.amount > 0)) throw new Error(`${list.find((x) => x.id === p.id).name}: введи долю или сними отметку`);
        const given = (out ?? []).reduce((s, p) => s + (p.amount ?? 0), 0);
        if (given > total && !D.near(given, total)) throw new Error('Доли вместе больше суммы');
        return { amount: text(v), people: out };
      },
    };
  };
  /** Новые люди, которых отметили: их записи сохраняются вместе с формой. */
  const added = (...people) => { const used = new Set(people.flat().filter(Boolean).map((p) => p.id ?? p)); return list.filter((p) => !p.updatedAt && used.has(p.id)); };
  return { block, picker, added, fresh: () => list.filter((p) => !p.updatedAt), nameOf: (ids) => D.listNames(ids.map((id) => list.find((p) => p.id === id)?.name ?? 'удалённый человек')) };
};
