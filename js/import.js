// Загрузка выписки CSV: выбор файла, проверка столбцов, список строк. Файл разбирается на устройстве исходник хранится зашифрованным.
import * as D from './domain.js';
import { decode, parseCsv, detect, lines, match } from './statement.js';
import { FILE_LIMIT, readSource, sha } from './files.js';
import { problems } from './schema.js';
import { esc, money, num, dayYear, plural } from './format.js';
import { sheet, input, fileInput, select, check, showIf, uid } from './sheet.js';

const LIMIT = 5e6;

export const importSheet = (app, accountId, done) => {
  const acc = D.get(app.state, accountId);
  sheet({
    title: 'Выписка из банка', save: 'Дальше',
    body: `<p class="note">Счёт: ${esc(acc.name)}, ${esc(acc.currency)}. Файл разбирается на этом устройстве. Исходник сохранится вместе с документом, зашифрованным.</p>
      ${fileInput('Файл CSV', 'file', 'accept=".csv,.txt,.tsv,text/csv,text/plain"', 'Если банк отдаёт Excel, сохрани файл как CSV.')}`,
    onSave: async (v) => {
      if (!v.file?.size) throw new Error('Выбери файл выписки');
      if (v.file.size > LIMIT) throw new Error('Файл больше 5 МБ. Выгрузи выписку за меньший срок');
      const source = await readSource(v.file);
      const found = detect(parseCsv(decode(source.bytes)));
      if (!found.data.length) throw new Error('Не нашёл в файле строк с датой и суммой. Нужна выписка в формате CSV');
      await reviewStatement(app, accountId, found, source, done);
      return false;
    },
  });
};

/** Проверка строк перед записью. found — таблица из CSV или прочитанная из PDF, source — сам файл, note — что о ней сказать. */
export const reviewStatement = async (app, accountId, found, source, done, note = '') => {
  const hash = await sha(source.bytes);
  const acc = D.get(app.state, accountId);
  const again = D.list(app.state, 'doc').some((d) => d.hash === hash && d.accountId === accountId);
  const cols = (none) => [...(none ? [['-1', none]] : []), ...found.names.map((n, i) => [String(i), n])];
  const { cols: c } = found;
  const lost = c.date < 0 || (c.amount < 0 && c.debit < 0);
  let rows = [];
  const setup = (v) => ({ order: v.order, flip: !!v.flip, cols: { date: Number(v.date), text: Number(v.text), currency: c.currency, amount: v.mode === 'one' ? Number(v.amount) : -1, debit: v.mode === 'two' ? Number(v.debit) : -1, credit: v.mode === 'two' ? Number(v.credit) : -1 } });
  const line = (r, i) => {
    const why = r.twin ? 'Похоже, уже внесено' : r.foreign ? `Валюта ${r.currency}, а счёт в ${acc.currency}` : r.due ? `По плану: ${r.due.rule.name}` : '';
    return `<li><label class="row pick"><input type="checkbox" name="row" value="${i}" ${r.twin || r.foreign ? '' : 'checked'} ${r.foreign ? 'disabled' : ''}><span class="main">${esc(r.text || (r.amount > 0 ? 'Доход' : 'Расход'))}<small>${dayYear(r.date)}</small>${why ? `<small>${esc(why)}</small>` : ''}</span><span class="amt ${r.amount > 0 ? 'income' : ''}">${r.amount > 0 ? '+' : '−'}${money(Math.abs(r.amount), r.foreign ? r.currency : acc.currency)}</span></label></li>`;
  };
  const chosen = (form) => [...form.querySelectorAll('[name=row]:checked')].map((x) => rows[Number(x.value)]);
  const total = (list) => list.filter((r) => r.date <= app.today).reduce((s, r) => s + r.amount, 0);
  const now = D.balances(app.state, app.today)[acc.id];

  const { form } = sheet({
    title: 'Проверь строки', save: 'Добавить',
    body: `${note ? `<p class="note">${esc(note)}</p>` : ''}${source.bytes.length > FILE_LIMIT ? '<p class="note">Файл больше 10 МБ, исходник в приложении не сохранится.</p>' : ''}${again ? '<p class="note"><b>Этот файл уже загружали.</b> Внесённые строки сняты с отметки.</p>' : ''}
      <details class="more" ${lost || found.unsure ? 'open' : ''}><summary>Столбцы файла</summary>
        ${select('Дата', 'date', cols(c.date < 0 && 'Выбери'), c.date)}
        ${select('Порядок в дате', 'order', [['dmy', 'День, месяц, год'], ['mdy', 'Месяц, день, год']], found.order)}
        ${select('Сумма', 'mode', [['one', 'В одном столбце'], ['two', 'Списания и зачисления отдельно']], c.debit >= 0 ? 'two' : 'one')}
        <div data-one>${select('Столбец суммы', 'amount', cols(c.amount < 0 && 'Выбери'), c.amount)}${check('Плюс означает списание', 'flip', false, 'Так бывает в выписках по картам.')}</div>
        <div data-two>${select('Списания', 'debit', cols(c.debit < 0 && 'Выбери'), c.debit)}${select('Зачисления', 'credit', cols(c.credit < 0 && 'Выбери'), c.credit)}</div>
        ${select('Описание', 'text', cols('Нет'), c.text)}</details>
      <p class="note" data-sum></p>
      <ul class="rows" data-list></ul>
      ${select('Остаток на счёте', 'balance', [['keep', 'Уже верный, не менять'], ['move', 'Изменить на эти суммы']], 'keep')}
      <p class="note" data-balance></p>`,
    onInput: (v, f, target) => {
      showIf(f, '[data-one]', v.mode === 'one'); showIf(f, '[data-two]', v.mode === 'two');
      let bad = 0;
      if (!target || !['row', 'balance'].includes(target.name)) {
        const s = setup(v); const got = lines(found, s);
        rows = match(app.state, acc, got.out, app.today); bad = got.bad;
        f.querySelector('[data-list]').innerHTML = rows.map(line).join('');
        f.dataset.bad = bad;
      }
      bad = Number(f.dataset.bad);
      const list = chosen(f); const fees = list.filter((r) => r.fee);
      f.querySelector('[data-sum]').textContent = [`Отмечено ${list.length} из ${rows.length}.`,
        bad && `${plural(bad, 'Не прочитана', 'Не прочитаны', 'Не прочитано')} ${bad} ${plural(bad, 'строка', 'строки', 'строк')}: проверь столбцы.`,
        found.unsure && 'По датам непонятно, где день, а где месяц: проверь порядок.',
        fees.length && `Комиссии: ${num(-fees.reduce((s, r) => s + r.amount, 0))} ${acc.currency}.`].filter(Boolean).join(' ');
      f.querySelector('[data-balance]').textContent = `Сейчас ${num(now)} ${acc.currency}, после загрузки будет ${num(v.balance === 'keep' ? now : now + total(list))} ${acc.currency}.`;
    },
    onSave: async (v) => {
      const list = chosen(form);
      if (!list.length) throw new Error('Отметь хотя бы одну строку');
      const dates = list.map((r) => r.date).sort();
      const keep = v.balance === 'keep';
      const doc = { id: uid(), type: 'doc', kind: 'statement', name: 'Выписка', accountId, from: dates[0], to: dates.at(-1), hash, keep };
      const txs = list.map((r) => ({
        id: uid(), type: 'tx', kind: r.amount > 0 ? 'income' : 'expense', date: r.date, accountId, amount: Math.abs(r.amount), docId: doc.id,
        ...(r.text && { note: r.text }), ...(r.amount < 0 && { category: r.category ?? 'Другое' }), ...(r.due && { ruleId: r.due.rule.id, ruleDate: r.due.date, ...(r.due.people && { people: D.fitPeople(r.due.people, r.due.amount, Math.abs(r.amount)) }) }),
      }));
      const wrong = [doc, ...txs].flatMap((i) => problems(i))[0];
      if (wrong) throw new Error(wrong.text);
      const files = source.bytes.length > FILE_LIMIT ? [] : await app.keep([source]);
      if (!form.isConnected) { app.unkeep(files); return false; }
      app.commit((s) => D.addFiles(D.addStatement(s, doc, txs, app.today), doc.id, files), `${plural(txs.length, 'Добавлена', 'Добавлены', 'Добавлено')} ${txs.length} ${plural(txs.length, 'операция', 'операции', 'операций')}`);
      done?.();
      return false;
    },
  });
};
