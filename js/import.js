// Загрузка выписок: файлы банка читаются, проверяются и становятся сверками. Операции отсюда не создаются.
import * as D from './domain.js';
import { askAi, serviceOf } from './ai.js';
import { LAYOUT, STATEMENT } from './tasks.js';
import { paperType, readTables } from './table.js';
import { doubts, fromLayout, fromPaper, isEmpty, learn, readTable, sample, statements, sure } from './formats.js';
import { lastClosed } from './reconcile.js';
import { FILE_LIMIT, readSource, sha } from './files.js';
import { filled, isCurrency, problems } from './schema.js';
import { esc, field, money, dayYear, plural } from './format.js';
import { sheet, busy, input, fileInput, select, check, showIf, uid } from './sheet.js';
import { rows as listOf } from './lists.js';

const ACCEPT = '.csv,.tsv,.txt,.xlsx,.xls,.pdf,.jpg,.jpeg,.png,.webp,text/csv,application/pdf,image/jpeg,image/png,image/webp';
const NONE = 'Не нашёл в файле строк с датой и суммой';

/** Файл банка → что в нём прочитано. ask(задача, источник) спрашивает агента, null — ожидание отменили. */
const readFile = async (app, file, ask) => {
  const source = await readSource(file, FILE_LIMIT);
  const hash = await sha(source.bytes);
  const again = D.list(app.state, 'doc').filter((d) => d.hash === hash && d.lines);
  if (again.length) return { again };
  const mime = paperType(source.bytes);
  if (mime) {
    if (!ask) throw new Error(`«${file.name}»: PDF и фото читает агент. Подключи его в настройках, вкладка «Данные», или выгрузи из банка Excel или CSV`);
    const got = await ask(STATEMENT, { bytes: source.bytes, mime });
    if (!got) return null;
    const paper = fromPaper(got);
    return paper.parts.length || paper.bad ? { source: { ...source, mime }, hash, byAgent: true, ...paper } : { empty: true };
  }
  const known = D.list(app.state, 'format');
  const full = (rows, table) => ({ rows, table, ...statements(rows, table) });
  const sheets = await readTables(source.bytes);
  const reads = sheets.flatMap((rows) => { const table = readTable(rows, known); return table ? [full(rows, table)] : []; }).sort((a, b) => b.table.data.length - a.table.data.length);
  let best = reads[0];
  if (best && reads.every((r) => isEmpty(r.table, r))) return { empty: true };
  let byAgent = false; let trouble = '';
  if (ask && (!best || doubts(best))) {
    const rows = best?.rows ?? [...sheets].sort((a, b) => b.length - a.length)[0] ?? [];
    try {
      const got = rows.length ? await ask(LAYOUT, { text: JSON.stringify(sample(rows)) }) : undefined;
      if (got === null) return null;
      const table = fromLayout(got, rows);
      const next = table && full(rows, table);
      if (next && (!best || doubts(next) < doubts(best))) { best = next; byAgent = true; }
    } catch (e) { trouble = e.message; } // столбцы можно указать и самому
  }
  if (!best) throw new Error(`«${file.name}»: ${NONE}${trouble ? `. ${trouble}` : ''}`);
  return { source, hash, byAgent, trouble, ...best };
};

const fits = (account, currency) => !isCurrency(currency) || account.currency === currency;
/** Счёт для валюты выписки: откуда загружают, как в прошлый раз, единственный подходящий. */
const accountFor = (state, { currency }, given, format) => {
  const own = D.get(state, given);
  if (own && fits(own, currency)) return own.id;
  const before = (format?.accountIds ?? []).map((id) => D.get(state, id)).filter((a) => a && fits(a, currency));
  if (before.length) return before.length === 1 ? before[0].id : undefined;
  // Загружали с известного счёта — подходят соседние у того же сервиса, иначе любой, если он один
  const near = D.list(state, 'account').filter((a) => (!own || (own.serviceId && a.serviceId === own.serviceId)) && fits(a, currency));
  return near.length === 1 ? near[0].id : undefined;
};
const span = ({ lines }) => [lines[0].date, lines.at(-1).date];
/** Почему эту выписку нельзя сверить: период уже закрыт. Пусто — можно. */
const late = (state, accountId, part) => { const last = lastClosed(state, accountId); return last && span(part)[1] < last.to ? `«${D.get(state, accountId).name}» уже сверен по ${dayYear(last.to)}, выписка заканчивается раньше` : ''; };

/** Записывает выписки: chosen — [{ part, accountId, closing }]. Возвращает id сверок. */
const keepRead = async (app, read, chosen, form) => {
  const docs = chosen.map(({ part, accountId, closing }) => {
    const [from, to] = span(part);
    return { id: uid(), type: 'doc', kind: 'statement', name: 'Выписка', accountId, from, to, hash: read.hash, open: true, lines: part.lines, ...filled({ opening: part.opening, closing: closing ?? part.closing }) };
  });
  const ids = chosen.map((x) => x.accountId);
  const learned = read.table && learn(read.table);
  const old = read.table?.format ?? read.old;
  const account = D.get(app.state, ids[0]);
  const format = learned && { ...(read.table.format ?? { id: old?.id ?? uid(), type: 'format', name: old?.name ?? D.get(app.state, account.serviceId)?.name ?? account.name, ...learned }), accountIds: [...new Set([...ids, ...(old?.accountIds ?? [])])] };
  const wrong = [...docs, ...(format ? [format] : [])].flatMap((i) => problems(i))[0];
  if (wrong) throw new Error(wrong.text);
  const files = await app.keep(docs.map(() => read.source));
  if (!form.isConnected) { app.unkeep(files); return null; }
  app.commit((s) => docs.reduce((x, d, i) => D.addFiles(D.put(x, d), d.id, files[i] ? [files[i]] : []), format ? D.put(s, format) : s));
  return docs.map((d) => d.id);
};

/**
 * Выбор файлов. accountId — счёт, с которого открыли, его может и не быть. done(ids) — все файлы разобраны, ids — их сверки.
 * Знакомый формат, который сошёлся с остатками, проходит без вопросов.
 */
export const importSheet = (app, accountId, done) => {
  const acc = D.get(app.state, accountId);
  const ai = app.ai && serviceOf(app.ai);
  const s = sheet({
    title: 'Выписки из банка', save: 'Дальше',
    body: `<p class="note">${acc ? `Счёт: ${esc(acc.name)}, ${esc(acc.currency)}. ` : ''}Приложение сравнит выписку с твоими операциями и покажет, чего не хватает. Само оно ничего не запишет.</p>
      ${fileInput('Файлы', 'files', `multiple accept="${ACCEPT}"`, 'Excel, CSV, PDF или фото, до 10 МБ каждый. Можно сразу несколько.')}
      <p class="note">${ai ? `Excel и CSV разбираются на этом устройстве. PDF и фото целиком, а из незнакомой таблицы около тридцати строк уйдут в ${ai.owner}, модели ${ai.name}.` : 'Excel и CSV разбираются на этом устройстве. PDF и фото читает агент, он не подключён.'} Исходник сохранится зашифрованным.</p>`,
    onSave: async (v, form) => {
      const files = [...form.elements.files.files].filter((f) => f.size);
      if (!files.length) throw new Error('Выбери файл выписки');
      const reads = [];
      for (const file of files) {
        const ask = ai && ((task, source) => busy(form, `${ai.name} читает «${file.name}»`, (signal) => askAi(app.ai, task, source, signal)));
        const read = await readFile(app, file, ask);
        if (!read || !form.isConnected) return false; // отменили
        // Один и тот же файл выбрали дважды
        if (!reads.some((r) => r.hash && r.hash === read.hash)) reads.push({ ...read, name: file.name });
      }
      await next(app, reads, accountId, [], form, done);
      return false;
    },
  });
  return s;
};
const next = async (app, [read, ...rest], given, ids, form, done) => {
  if (!read) { done(ids); return; }
  if (read.again) { app.toast('Этот файл уже загружен', 4000); await next(app, rest, given, [...ids, ...read.again.map((d) => d.id)], form, done); return; }
  if (read.empty) { app.toast(`«${read.name}»: операций за период не было, сверять нечего`, 5000); await next(app, rest, given, ids, form, done); return; }
  const go = (more, f) => next(app, rest, given, [...ids, ...more], f, done);
  const chosen = read.parts.map((part) => ({ part, accountId: accountFor(app.state, part, given, read.table?.format) }));
  if (read.table?.format && sure(read.table, read) && chosen.every((x) => x.accountId && !late(app.state, x.accountId, x.part))) {
    const more = await keepRead(app, read, chosen, form);
    if (more && waits(read.parts)) app.toast(waits(read.parts), 5000);
    if (more) await go(more, form);
    return;
  }
  checkSheet(app, read, given, go);
};

/** Свежие строки без остатка в сверку не вошли. */
const waits = (parts) => { const n = parts.reduce((x, p) => x + (p.waiting ?? 0), 0); return n && `Не взято: ${n} ${plural(n, 'строка', 'строки', 'строк')}. Банк их ещё не провёл, они придут в следующей выписке.`; };
/** Что проверено и чему верить нельзя. */
const verdict = ({ parts, bad, table, trouble, byAgent }) => {
  const offs = parts.filter((p) => p.off !== null && p.off !== 0);
  return [
    parts.length && !offs.length && parts.every((p) => p.off === 0) && 'Строки сошлись с остатками в самой выписке.',
    offs.length && `Строки не сходятся с остатками выписки${Number.isFinite(offs[0].off) ? ` на ${field(Math.abs(offs[0].off))}` : ''}. ${table ? 'Проверь столбцы.' : 'Агент мог пропустить или исказить строку.'}`,
    parts.some((p) => p.off === null) && 'Остатков в выписке не нашлось, поэтому проверь строки сам.',
    waits(parts),
    bad && `${plural(bad, 'Не прочитана', 'Не прочитаны', 'Не прочитано')} ${bad} ${plural(bad, 'строка', 'строки', 'строк')}.`,
    table?.unsure && 'По датам непонятно, где день, а где месяц: проверь порядок.',
    byAgent && 'Прочитал агент.', trouble && `Агент не помог: ${trouble}`,
  ].filter(Boolean).join(' ');
};
const line = (l, cur) => `<li><div class="row"><span class="main">${esc(l.text || (l.amount > 0 ? 'Поступление' : 'Списание'))}<small>${dayYear(l.date)}</small></span><span class="amt ${l.amount > 0 ? 'income' : ''}">${l.amount > 0 ? '+' : '−'}${money(Math.abs(l.amount), cur)}</span></div></li>`;

/** Незнакомый формат или сомнения: как прочитано, на какой счёт, сколько на счёте в банке. */
const checkSheet = (app, first, given, go) => {
  let read = first;
  const { table } = first;
  const accounts = D.list(app.state, 'account');
  const cols = (none) => [...(none ? [['-1', none]] : []), ...table.names.map((n, i) => [String(i), n])];
  const c = table?.cols;
  const setup = (v) => ({ ...table, unsure: false, order: v.order, flip: !!v.flip, format: undefined, cols: { ...c, date: Number(v.date), text: Number(v.text), currency: Number(v.currency), balance: Number(v.balance), amount: v.mode === 'one' ? Number(v.amount) : -1, debit: v.mode === 'two' ? Number(v.debit) : -1, credit: v.mode === 'two' ? Number(v.credit) : -1 } });
  const block = (p, i) => {
    const [from, to] = span(p);
    const own = accounts.filter((a) => fits(a, p.currency));
    const cur = isCurrency(p.currency) ? p.currency : D.get(app.state, given)?.currency ?? '';
    return `<section><h3>${cur ? `${esc(cur)}, ` : ''}${p.lines.length} ${plural(p.lines.length, 'строка', 'строки', 'строк')}, ${dayYear(from)} – ${dayYear(to)}</h3>
      ${own.length ? '' : `<p class="note">Счёта в ${esc(p.currency)} нет. Добавь его, чтобы сверить эту часть.</p>`}
      ${select('Счёт', `acc${i}`, [...own.map((a) => [a.id, `${a.name}, ${a.currency}`]), ['', read.parts.length > 1 ? 'Не загружать' : 'Выбери счёт']], accountFor(app.state, p, given, table?.format) ?? '')}
      ${input(`Остаток в банке на ${dayYear(to)}`, `end${i}`, field(p.closing), 'inputmode="decimal" autocomplete="off" placeholder="Необязательно"', p.closing === undefined ? 'В файле его нет. Впиши, и приложение сверит остаток.' : '')}
      ${listOf(`check-${i}`, p.lines.map((l) => line(l, cur)))}</section>`;
  };
  const draw = (f) => { f.querySelector('[data-verdict]').textContent = verdict(read); f.querySelector('[data-parts]').innerHTML = read.parts.map(block).join('') || `<p class="note">${NONE}. Проверь столбцы.</p>`; };
  const { form } = sheet({
    title: 'Проверь выписку', save: 'Сверить',
    body: `<p class="note">${esc(first.name)}. <span data-verdict></span></p>
      ${table ? `<details class="more" ${doubts(first) ? 'open' : ''}><summary>Столбцы файла</summary>
        ${select('Дата', 'date', cols(c.date < 0 && 'Выбери'), c.date)}
        ${select('Порядок в дате', 'order', [['dmy', 'День, месяц, год'], ['mdy', 'Месяц, день, год']], table.order)}
        ${select('Сумма', 'mode', [['one', 'В одном столбце'], ['two', 'Списания и зачисления отдельно']], c.debit >= 0 || c.credit >= 0 ? 'two' : 'one')}
        <div data-one>${select('Столбец суммы', 'amount', cols(c.amount < 0 && 'Выбери'), c.amount)}${check('Плюс означает списание', 'flip', table.flip, 'Так бывает в выписках по картам.')}</div>
        <div data-two>${select('Списания', 'debit', cols('Нет'), c.debit)}${select('Зачисления', 'credit', cols('Нет'), c.credit)}</div>
        ${select('Описание', 'text', cols('Нет'), c.text)}${select('Валюта', 'currency', cols('Нет'), c.currency)}${select('Остаток после операции', 'balance', cols('Нет'), c.balance)}
        <p class="note">Приложение запомнит столбцы и в следующий раз не спросит.</p></details>` : ''}
      <div data-parts></div>`,
    onInput: (v, f, target) => {
      if (table) { showIf(f, '[data-one]', v.mode === 'one'); showIf(f, '[data-two]', v.mode === 'two'); }
      if (target && /^(acc|end)\d/.test(target.name)) return;
      if (target) { const t = setup(v); read = { ...first, byAgent: false, trouble: '', old: table.format, table: t, ...statements(first.rows, t) }; }
      draw(f);
    },
    onSave: async (v) => {
      const chosen = read.parts.flatMap((part, i) => {
        const accountId = v[`acc${i}`];
        if (!accountId) return [];
        const typed = v[`end${i}`].trim();
        const closing = typed === field(part.closing) ? part.closing : typed ? D.parseNum(typed) : undefined;
        if (typed && !Number.isFinite(closing)) throw new Error('Остаток в банке: введи число');
        const why = late(app.state, accountId, part);
        if (why) throw new Error(why);
        return [{ part: typed ? part : { ...part, closing: undefined }, accountId, closing }];
      });
      if (!chosen.length) throw new Error('Выбери счёт');
      if (new Set(chosen.map((x) => x.accountId)).size < chosen.length) throw new Error('Для каждой валюты нужен свой счёт');
      const ids = await keepRead(app, read, chosen, form);
      if (ids) await go(ids, form);
      return false;
    },
  });
};
