// Исходники документов: упаковка, связь с документом, отправка и удаление на GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveVault, seal, open, toB64 } from '../js/crypto.js';
import { FILE_LIMIT, pack, unpack, pictureType, chosen } from '../js/files.js';
import { syncFiles, pullFile } from '../js/sync.js';
import { applyChanges, prepare, undoChanges, logs } from '../js/changes.js';
import { problems } from '../js/schema.js';
import { forAgent } from '../js/agent.js';
import * as D from '../js/domain.js';

const vault = await deriveVault('correct horse battery');
const bytes = new TextEncoder().encode('содержимое документа');
const cfg = { owner: 'me', repo: 'data', token: 'ok' };
const doc = { id: 'd', type: 'doc', kind: 'other', name: 'Справка', accountId: 'a', date: '2020-01-01' };
const build = (...items) => items.reduce((s, i) => D.put(s, i, 1), D.emptyState());

/** GitHub с папкой files: конфликты, сбои и порядок запросов. */
const github = (fail = []) => {
  const g = { files: new Map(), log: [], n: 0 };
  globalThis.fetch = async (url, { method = 'GET', body }) => {
    const reply = (status, x) => new Response(JSON.stringify(x ?? {}), { status });
    const name = url.split('/contents/files/')[1]; const b = body && JSON.parse(body);
    if (/\/contents\/files$/.test(url)) return g.files.size ? reply(200, [...g.files].slice(0, 1000).map(([k, f]) => ({ name: k, sha: f.sha }))) : reply(404); // как GitHub: не больше 1000
    if (/\/contents$/.test(url)) return reply(200, [{ name: 'data.enc.json', type: 'file', sha: 'd' }, { name: 'files', type: 'dir', sha: 'tree1' }]);
    if (/\/git\/trees\/tree1$/.test(url)) { g.log.push('TREE'); return reply(200, { truncated: !!g.cut, tree: [...g.files].map(([k, f]) => ({ path: k, sha: f.sha, type: 'blob' })) }); }
    if (/\/git\/blobs\//.test(url)) return reply(200, { content: [...g.files.values()].find((f) => f.sha === url.split('/').at(-1)).content });
    if (method !== 'GET') { g.log.push(`${method} ${name}`); if (fail.length) return reply(fail.shift()); }
    if (method === 'PUT') { if (g.files.has(name)) return reply(422); g.files.set(name, { sha: `s${++g.n}`, content: b.content }); return reply(201); }
    if (method === 'DELETE') { if (g.files.get(name)?.sha !== b.sha) return reply(409); g.files.delete(name); return reply(200); }
    return g.files.has(name) ? reply(200, { sha: g.files.get(name).sha, content: '' }) : reply(404); // содержимое больше 1 МБ идёт через blobs
  };
  return g;
};

test('файл: туда-обратно, подмена, пределы и имя', async () => {
  const { record, body } = await pack({ name: '../a/договор.pdf', mime: 'application/pdf', bytes }, 'f1');
  assert.equal(record.name, '.. a договор.pdf'); assert.equal(record.size, bytes.length); assert.deepEqual(problems({ ...record, docId: 'd' }), []);
  const env = await seal(vault, body); assert.ok(!JSON.stringify(env).includes('договор'));
  assert.deepEqual(await unpack(record, await open(vault, env)), bytes);
  await assert.rejects(unpack({ ...record, id: 'f2' }, body), /подменён/); await assert.rejects(unpack(record, { id: 'f1', data: toB64(new Uint8Array([1])) }), /подменён/);
  await assert.rejects(pack({ name: 'x', bytes: new Uint8Array(FILE_LIMIT + 1) }, 'f'), /больше 10 МБ/); await assert.rejects(pack({ name: 'x', bytes: new Uint8Array() }, 'f'), /пустой/);
  assert.equal((await pack({ name: `${'я'.repeat(300)}.pdf`, mime: 'bad"<', bytes }, 'f')).record.mime, 'application/octet-stream');
  assert.match((await pack({ name: `${'я'.repeat(300)}.pdf`, bytes }, 'f')).record.name, /^я{100}….*\.pdf$/);
  assert.equal(pictureType(new Uint8Array([0xff, 0xd8, 0xff])), 'image/jpeg'); assert.equal(pictureType(bytes), '');
});
test('исходник живёт вместе с документом, агент его не видит и не удаляет', () => {
  const f = { id: 'f', type: 'file', name: 'СЕКРЕТ', mime: 'text/plain', size: 1, hash: 'h' };
  const base = build({ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 0 }, doc);
  const s = D.addFiles(base, 'd', [f, { ...f, id: 'g' }]); assert.deepEqual(D.filesOf(s, 'd').map((x) => x.id), ['f']); // тот же файл один раз
  assert.ok(!JSON.stringify(forAgent(s, { today: '2026-12-26', priv: true })).includes('СЕКРЕТ'));
  assert.match(prepare(s, { changes: [{ id: 'd', remove: true }] })[0].errors[0], /ссылаются/); assert.ok(prepare(s, { changes: [{ id: 'f', remove: true }] })[0].errors.length);
  for (const x of [D.remove(s, 'd'), D.removeAccount(s, 'a')]) assert.ok(x.items.f.deleted);
  // отмена правок агента убирает документ, к которому приложение сохранило исходник
  let n = 0; const t = applyChanges(base, { changes: [{ type: 'doc', id: 'x', set: { kind: 'other', name: 'Тариф', date: '2026-01-01', accountId: 'a' } }] }, { today: '2026-12-26', uid: () => `n${++n}` });
  const made = logs(t)[0].changes[0].id; const u = undoChanges(D.addFiles(t, made, [f]), logs(t)[0].id);
  assert.equal(u.done, 1); assert.ok(u.state.items[made].deleted && u.state.items.f.deleted);
});
test('GitHub: отправка, чтение на другом устройстве, удаление', async () => {
  const { record, body } = await pack({ name: 'a.pdf', mime: 'application/pdf', bytes }, 'f1'); const env = await seal(vault, body);
  const g = github([409]); let s = D.addFiles(build(doc), 'd', [record]);
  assert.deepEqual([...await syncFiles(cfg, s, async () => null)], []); assert.equal(g.log.length, 0); // файл на другом устройстве
  assert.deepEqual([...await syncFiles(cfg, s, async () => env)], ['f1']); assert.deepEqual(g.log, ['PUT f1.enc.json', 'PUT f1.enc.json']); // после конфликта повтор
  await syncFiles(cfg, s, async () => env); assert.equal(g.log.length, 2); // второй раз не отправляется
  assert.deepEqual(await unpack(record, await open(vault, await pullFile(cfg, 'f1'))), bytes); assert.equal(await pullFile(cfg, 'нет'), null); assert.equal(await pullFile(cfg, '../data'), null);
  g.files.set('чужой.enc.json', { sha: 'z', content: '' }); s = D.remove(s, 'd');
  s = D.put(s, { ...record, docId: 'd' }); // другое устройство приложило файл, не зная, что документ удалён
  await syncFiles(cfg, s, async () => env); assert.deepEqual([...g.files.keys()], ['чужой.enc.json']); // файл без записи не трогаем
  assert.deepEqual([...await syncFiles(cfg, D.emptyState(), async () => env)], []);
});
test('GitHub всё время отвечает конфликтом: ошибка видна, без бесконечного повтора', async () => {
  const { record, body } = await pack({ name: 'a', bytes }, 'f1'); const env = await seal(vault, body);
  const g = github(Array(9).fill(409)); await assert.rejects(syncFiles(cfg, D.addFiles(build(doc), 'd', [record]), async () => env), { code: 'CONFLICT' }); assert.equal(g.log.length, 4);
});

test('вставленные и брошенные файлы: вид, количество, добавление к выбранным', () => {
  const file = (name, type = '') => ({ name, type });
  const accept = 'application/pdf,image/png,.pdf,.png'; const [png, pdf, xls] = [file('Снимок экрана.png', 'image/png'), file('Договор.PDF'), file('a.xls', 'application/vnd.ms-excel')];
  assert.deepEqual(chosen([png], { accept, had: [pdf] }), [png]);
  assert.deepEqual(chosen([pdf], { accept, multiple: true, had: [png] }), [png, pdf]);
  assert.deepEqual(chosen([xls], { accept: '' }), [xls]);
  assert.throws(() => chosen([png, xls], { accept, multiple: true }), /«a\.xls» сюда не подходит. Нужен \.pdf, \.png/);
  assert.throws(() => chosen([png, pdf], { accept }), /только один файл/);
});
test('в папке 1000 файлов и больше: список берётся целиком, отправленное не отправляется снова', async () => {
  const g = github();
  for (let i = 0; i < 1000; i++) g.files.set(`x${i}.enc.json`, { sha: `x${i}`, content: '' });
  g.files.set('f1.enc.json', { sha: 'last', content: '' }); // 1001-й: в коротком списке папки его нет
  const record = { id: 'f1', type: 'file', name: 'a.pdf', mime: 'application/pdf', size: 1, hash: 'h' }; const env = { v: 1 };
  const s = D.addFiles(build(doc), 'd', [record]);
  const there = await syncFiles(cfg, s, async () => env);
  assert.ok(there.has('f1')); assert.equal(there.size, 1001); assert.deepEqual(g.log, ['TREE']);
  // удаление берёт sha из того же списка
  await syncFiles(cfg, D.remove(s, 'd'), async () => env); assert.ok(!g.files.has('f1.enc.json')); assert.equal(g.files.size, 1000);
  g.cut = true; await assert.rejects(syncFiles(cfg, s, async () => env), { code: 'HTTP' });
});
