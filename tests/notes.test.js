import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../js/domain.js';
import { problems } from '../js/schema.js';
import { entries, grouped, search, topics, noteState, TOPICS } from '../js/notes.js';
import { forAgent } from '../js/agent.js';
import { applyChanges, prepare, FORMAT } from '../js/changes.js';
import { termChanges } from '../js/tasks.js';
import { snapshot } from '../js/snapshot.js';
import { answer, TOOLS } from '../js/ask.js';

const today = '2026-12-26';
const note = (id, o) => ({ id, type: 'note', name: id, text: 'текст', ...o });
const make = (...items) => items.reduce((s, i, n) => D.put(s, i, n + 1), D.emptyState());
const bank = { id: 's', type: 'service', name: 'Банк А', kind: 'bank', country: 'ES' };
const acc = { id: 'a', type: 'account', name: 'Счёт А', currency: 'EUR', opening: 0, serviceId: 's' };
const ids = (list) => list.map((e) => e.item.id);

test('у записи обязательны заголовок и текст, агент указывает источник', () => {
  assert.deepEqual(problems(note('n')), []);
  assert.deepEqual(problems({ type: 'note' }).map((p) => p.field), ['name', 'text']);
  assert.deepEqual(problems(note('n'), { by: 'agent' }).map((p) => p.field), ['source', 'checkedOn']);
});
test('записи других разделов попадают в общий список, служебные — нет', () => {
  const st = make(bank, acc, note('n', { topic: 'Моя тема' }),
    { id: 'r', type: 'route', name: 'SWIFT', fromCurrency: 'USD', toCurrency: 'EUR', feePct: 1.2 },
    { id: 't', type: 'term', kind: 'upkeep', accountId: 'a', value: 5, unit: 'sum', currency: 'EUR' },
    { id: 'd', type: 'doc', kind: 'terms', name: 'Тарифы', accountId: 'a', date: today },
    { id: 'l', type: 'law', kind: 'declaration', name: 'Годовая', country: 'ES', scope: 'income', due: [{ year: 2025, date: '2026-06-30' }] },
    { id: 'f', type: 'filing', lawId: 'l', year: 2025, date: '2026-05-01' },
    { id: 'p', type: 'status', kind: 'residency', country: 'ES', from: '2020-01-01' },
    { id: 'x', type: 'tx', kind: 'income', date: today, accountId: 'a', amount: 1 });
  const all = entries(st, today);
  assert.deepEqual(ids(all).sort(), ['d', 'l', 'n', 'p', 'r', 's', 't']);
  const by = Object.fromEntries(all.map((e) => [e.item.id, e]));
  assert.equal(by.r.value, '1,2%'); assert.equal(by.t.value, '5 EUR'); assert.ok(by.l.small.includes('подано за 2025 год'));
  assert.deepEqual(topics(all), [...TOPICS.filter((t) => t !== 'ИП'), 'Моя тема']);
  assert.deepEqual(ids(search(all, { topic: 'Комиссии' })), ['t']);
});
test('поиск: все слова, любой регистр, «ё» и окончания не мешают', () => {
  const st = make(bank, note('one', { name: 'Комиссии за вывод', text: 'Счёт в евро', serviceId: 's', country: 'ES' }), note('two', { name: 'Срок отчёта' }));
  const all = entries(st, today).filter((e) => e.own);
  for (const q of ['комиссия', 'СЧЕТ вывод', 'банка', 'испания']) assert.deepEqual(ids(search(all, { q })), ['one'], q);
  assert.deepEqual(ids(search(all, { q: 'отчеты' })), ['two']);
  assert.deepEqual(search(all, { q: 'комиссия отчёт' }), []); assert.equal(search(all, { q: '  ' }).length, 2);
});
test('совпадение в заголовке выше совпадения в тексте', () => {
  const st = make(note('title', { name: 'Лимит' }), note('body', { text: 'лимит' }));
  assert.deepEqual(ids(search(entries(st, today), { q: 'лимит' })), ['title', 'body']);
});
test('устаревшая запись: срок верности прошёл или пора проверить', () => {
  const st = make();
  assert.equal(noteState(st, note('n'), today), '');
  assert.equal(noteState(st, note('n', { to: '2026-12-25' }), today), 'expired'); assert.equal(noteState(st, note('n', { to: today }), today), '');
  assert.equal(noteState(st, note('n', { checkAgain: today }), today), 'stale'); assert.equal(noteState(st, note('n', { checkedOn: '2025-01-01' }), today), 'stale');
});
test('прежняя заметка из правил показывается вместе с записями', () => {
  const [e] = entries(make({ id: 'w', type: 'law', kind: 'note', name: 'Старая', text: 'Правило' }), today);
  assert.ok(e.own); assert.deepEqual(ids(search([e], { q: 'правило' })), ['w']);
});
test('удаление сервиса и счёта не удаляет запись, а только убирает ссылку', () => {
  const st = make(bank, acc, note('n', { serviceId: 's' }), note('m', { accountId: 'a' }));
  const next = D.removeAccount(D.removeService(st, 's', 50), 'a', 60);
  assert.deepEqual(['n', 'm'].map((id) => { const { updatedAt, ...i } = D.get(next, id); return i; }), [note('n'), note('m')]);
});
const closed = (share) => make(bank, acc, note('n', { name: 'Перевод', text: 'ТЕКСТ', to: '2026-01-01', source: 'Сайт', share }), { id: 'p', type: 'status', kind: 'citizenship', country: 'PT', share },
  { id: 'l', type: 'law', kind: 'declaration', name: 'ГОДОВАЯ', country: 'ES', scope: 'income', due: [{ year: 2025, date: '2026-06-30' }], share }, { id: 'f', type: 'filing', lawId: 'l', year: 2025, date: '2026-05-01', share },
  { id: 'e', type: 'law', kind: 'exchange', name: 'x', country: 'ES', toCountry: 'PT', system: 'crs', state: 'active', share });
test('чат находит только отмеченное владельцем', () => {
  const ask = (st, args) => answer(st, today, 'knowledge', args);
  for (const args of [{}, { query: 'перевод' }, { query: 'годовая' }, { query: 'Португалия' }, { topic: 'Банк' }]) assert.doesNotMatch(JSON.stringify(ask(closed(), args)), /ТЕКСТ|ГОДОВАЯ|Португал|Перевод/, JSON.stringify(args));
  assert.match(ask(closed(), { query: 'перевод' }).hint, /нет или она закрыта/);
  const st = closed(true); const [n] = ask(st, { query: 'переводы банк' }).records;
  assert.deepEqual([n.title, n.text, n.source, n.outdated], ['Перевод', 'ТЕКСТ', 'Сайт', 'срок верности прошёл']);
  assert.deepEqual(ask(st, { query: 'годовая' }).records[0].deadlines, [{ year: 2025, until: '2026-06-30', filedOn: '2026-05-01' }]);
  assert.equal(ask(st, { query: 'португалия' }).total, 2); assert.match(ask(st, { topic: 'Яхты' }).error, /Есть:/); assert.ok(ask(st, {}).titles.length >= 4);
  // декларация открыта, подача закрыта: дата подачи не уходит
  const half = D.put(st, { ...D.get(st, 'f'), share: undefined }); assert.deepEqual(ask(half, { query: 'годовая' }).records[0].deadlines, [{ year: 2025, until: '2026-06-30' }]);
});
test('отмеченная запись видна внешнему агенту, соседние закрытые — нет', () => {
  const st = D.put(closed(true), note('z', { text: 'ЗАКРЫТО' })); const out = forAgent(st, { today });
  assert.ok(['n', 'p', 'f'].every((id) => out.items.some((i) => i.id === id))); assert.doesNotMatch(JSON.stringify(out), /ЗАКРЫТО/); assert.ok(out.hidden.includes('note')); assert.ok(out.fields.note);
  assert.deepEqual(forAgent(closed(), { today }).items.map((i) => i.type).filter((t) => ['note', 'status', 'filing'].includes(t)), []);
});
test('агент не может открыть запись сам', () => {
  const [r] = prepare(closed(), { format: FORMAT, v: 1, changes: [{ id: 'n', set: { share: true } }] }); assert.match(r.errors[0], /ставит только/);
});
test('файл владельца содержит базу знаний, но не другое личное', () => {
  const st = make(bank, acc, note('n', { text: 'ВИДНО' }), { id: 'p', type: 'status', kind: 'citizenship', country: 'ZZ' });
  const out = forAgent(st, { today, notes: true }); const text = JSON.stringify(out);
  assert.match(text, /ВИДНО/); assert.doesNotMatch(text, /"ZZ"/); assert.ok(out.fields.note.fields.text); assert.ok(!out.hidden.includes('note') && out.hidden.includes('status'));
});
test('агент может исправить длинную запись, но не длиннее предела', () => {
  const st = make(note('n'));
  const errors = (n) => prepare(st, { format: FORMAT, v: 1, changes: [{ id: 'n', set: { text: 'я'.repeat(n) } }] })[0].errors;
  assert.deepEqual(errors(4000), []); assert.match(errors(4001)[0], /длиннее 4000/);
});
test('записи не видны агенту, модулям и чату без разрешения', () => {
  const st = make(bank, acc, note('n', { name: 'СЕКРЕТ', text: 'СЕКРЕТ' }));
  assert.doesNotMatch(JSON.stringify(forAgent(st, { today })), /СЕКРЕТ/); assert.ok(forAgent(st, { today }).hidden.includes('note'));
  assert.match(JSON.stringify(forAgent(st, { today, priv: true })), /СЕКРЕТ/);
  assert.doesNotMatch(JSON.stringify(snapshot(st, { today, reads: ['note'] })), /СЕКРЕТ/);
  for (const t of TOOLS) assert.doesNotMatch(JSON.stringify(answer(st, today, t.name, { from: 'Счёт А', to: 'Счёт А', amount: 1 })), /СЕКРЕТ/, t.name);
});

const sub = { id: 'sub', type: 'rule', kind: 'expense', name: 'Домен example.com', amount: 12, currency: 'USD', freq: 'month', interval: 12, start: '2027-05-01', category: D.SUBSCRIPTIONS };
const shape = (list, o) => grouped(list, o).map((s) => [s.name, ...s.groups.map((g) => [g.name, ...ids(g.list)])]);
test('записи собираются по подписке, банку и счёту, остальные — по теме', () => {
  const st = make(bank, acc, sub, { ...sub, id: 'gift', name: 'Подарки', category: 'Другое' }, { id: 'own', type: 'account', name: 'Сейф', currency: 'EUR', opening: 0 },
    { id: 'd', type: 'doc', kind: 'terms', name: 'Домен example.com', ruleId: 'sub', date: today }, { id: 't', type: 'term', kind: 'upkeep', ruleId: 'sub', value: 12, unit: 'sum', currency: 'USD', warn: 'Продлится само', docId: 'd' },
    note('old', { ruleId: 'sub', docId: 'd' }), note('byDoc', { docId: 'd' }), note('gone', { ruleId: 'нет', serviceId: 's' }), note('acc', { accountId: 'a', topic: 'Налоги', to: '2026-01-01' }), note('safe', { accountId: 'own' }),
    note('plan', { ruleId: 'gift' }), note('tax', { topic: 'Налоги' }), note('mine', { topic: 'моя тема' }), note('mine2', { topic: 'Моя тема' }), note('none'));
  const all = entries(st, today);
  assert.deepEqual(shape(all), [['Подписки', ['Домен example.com', 'byDoc', 'old', 't', 'd']], ['Расходы', ['Подарки', 'plan']], ['Банки и счета', ['Банк А', 'gone', 's'], ['Сейф', 'safe'], ['Счёт А', 'acc']],
    ['По темам', ['Налоги', 'tax'], ['Моя тема', 'mine2', 'mine'], ['Без темы', 'none']]]);
  const [subs, , banks] = grouped(all); assert.deepEqual([subs.groups[0].important, subs.groups[0].check, banks.groups[2].check], [1, 0, 1]);
  // запись без темы находится по теме своей подписки, название не повторяется
  assert.deepEqual(ids(search(all, { topic: 'Подписки' })).sort(), ['byDoc', 'd', 'old', 't']); assert.deepEqual(all.find((e) => e.item.id === 'old').small, ['Домен example.com']);
  assert.deepEqual(all.find((e) => e.item.id === 'byDoc').links, ['Домен example.com']);
});
test('в поиске порядок групп задаёт совпадение, а не алфавит', () => {
  const st = make(bank, note('text', { text: 'лимит', serviceId: 's' }), note('title', { name: 'Лимит', topic: 'Налоги' }));
  assert.deepEqual(shape(search(entries(st, today), { q: 'лимит' }), { ranked: true }), [['По темам', ['Налоги', 'title']], ['Банки и счета', ['Банк А', 'text']]]);
});
test('прочитанное из снимка попадает в группу своей записи, группа называется как запись и меняет название вместе с ней', () => {
  const got = { name: 'Снимок', date: null, terms: [{ kind: 'other', text: 'Срок', page: 1, quote: 'x' }], notes: [{ name: 'Как отменить', text: 'В настройках', page: 1, quote: 'y' }] };
  const kinds = [[sub, 'Подписки'], [{ ...sub, id: 'exp', name: 'Аренда', category: 'Аренда' }, 'Расходы'], [{ ...sub, id: 'inc', kind: 'income', name: 'Контракт', category: undefined, accountId: 'a' }, 'Доходы'], [acc, 'Банки и счета']];
  for (const [home, section] of kinds) {
    const file = termChanges(got, { place: { [home.type === 'rule' ? 'ruleId' : 'accountId']: home.id }, today, by: 'Claude' });
    const st = make(bank, acc, ...(home === acc ? [] : [home]));
    let n = 0; const full = applyChanges(st, file, { today, uid: () => `new${n += 1}` });
    const group = (s) => grouped(entries(s, today)).find((x) => x.name === section).groups.find((g) => g.key === home.id);
    assert.deepEqual([group(full).name, group(full).list.map((e) => e.item.type).sort()], [home.name, ['doc', 'note', 'term']]);
    assert.equal(group(D.put(full, { ...D.get(full, home.id), name: 'Новое имя' })).name, 'Новое имя');
  }
});
test('одна запись о подписке тоже стоит под её названием, сам банк и одиночная тема — без заголовка', () => {
  const all = grouped(entries(make(bank, sub, note('n', { ruleId: 'sub' }), note('t', { topic: 'Налоги' })), today));
  assert.deepEqual(all.flatMap((s) => s.groups).map((g) => [g.name, g.plain]), [['Домен example.com', false], ['Банк А', true], ['Налоги', true]]);
});
test('счёт назван как его банк — группа одна', () => {
  const st = make(bank, { ...acc, name: bank.name }, note('n', { accountId: 'a' }), note('m', { serviceId: 's' }));
  assert.deepEqual(shape(entries(st, today)), [['Банки и счета', ['Банк А', 'm', 'n', 's']]]);
});
test('чек разовой операции — группа с её названием и датой, чек по плану — в группе записи плана', () => {
  const paid = { id: 'x', type: 'tx', kind: 'expense', date: today, accountId: 'a', amount: 5, category: 'Дом', note: 'Чайник' };
  const st = make(bank, acc, sub, paid, { ...paid, id: 'y', kind: 'income', note: undefined }, { ...paid, id: 'z', ruleId: 'sub', ruleDate: today }, note('n', { txId: 'x' }), note('m', { txId: 'y' }), note('k', { txId: 'z' }));
  assert.deepEqual(shape(entries(st, today)).slice(0, 3), [['Подписки', ['Домен example.com', 'k']], ['Расходы', ['Чайник', 'n']], ['Доходы', ['Дом', 'm']]]);
  assert.equal(grouped(entries(st, today))[1].groups[0].small, '26 дек 2026');
});
