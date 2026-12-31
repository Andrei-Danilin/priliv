// Требования к паролю и смена пароля на GitHub одним коммитом.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN, weakness, checkNew, randomPassword } from '../js/password.js';
import { deriveVault, seal, open, fromB64, toB64 } from '../js/crypto.js';
import { rekey } from '../js/sync.js';
import { emptyState, put, list } from '../js/domain.js';

test('пароль: длина важнее знаков, простые отклоняются', () => {
  for (const ok of ['длинный пароль 123', 'совсем другой пароль', 'correct horse battery', 'k7mq2-xw9ab-c4tfr', 'мята кресло туман']) assert.equal(weakness(ok), '', ok);
  assert.match(weakness('короткий'), new RegExp(`короче ${MIN}`));
  for (const bad of ['111111111111111', '123456789012345', 'qwertyuiopasdfgh', 'passwordpassword', 'пароль пароль 123', 'абвабвабвабвабвабв', 'Priliv1234567890', 'йцукенгшщзфывапро']) assert.match(weakness(bad), /легко подобрать/, bad);
  assert.throws(() => checkNew('мята кресло туман', 'мята кресло'), /не совпадают/);
  const many = new Set(Array.from({ length: 200 }, randomPassword)); assert.equal(many.size, 200);
  for (const p of many) { assert.match(p, /^([a-km-np-z2-9]{5}-){4}[a-km-np-z2-9]{5}$/); assert.equal(weakness(p), ''); }
});

const cfg = { owner: 'me', repo: 'data', token: 'ok' };
const old = await deriveVault('прежний длинный пароль'); const next = await deriveVault('новый длинный пароль');
const tx = (id) => put(emptyState(), { id, type: 'tx' }, 1);
const text = (x) => toB64(new TextEncoder().encode(typeof x === 'string' ? x : JSON.stringify(x)));

/** Git внутри GitHub: файлы ветки меняет только запись ссылки. on(шаг) может сломать любой запрос. */
const github = async (files) => {
  const g = { blobs: new Map(), trees: new Map(), commits: new Map(), head: 'c0', n: 0, on: () => {}, log: [] };
  const blob = (content) => { const sha = `b${++g.n}`; g.blobs.set(sha, content); return sha; };
  g.trees.set('t0', Object.fromEntries(Object.entries(files).map(([k, v]) => [k, blob(text(v))]))); g.commits.set('c0', 't0');
  g.now = () => g.trees.get(g.commits.get(g.head));
  g.read = (path) => JSON.parse(new TextDecoder().decode(fromB64(g.blobs.get(g.now()[path]))));
  g.write = (path, x) => { const t = `t${++g.n}`; const c = `c${++g.n}`; g.trees.set(t, { ...g.now(), [path]: blob(text(x)) }); g.commits.set(c, t); g.head = c; };
  globalThis.fetch = async (url, { method = 'GET', body }) => {
    const path = url.split('/repos/me/data')[1]; const b = body && JSON.parse(body); const reply = (status, x) => new Response(JSON.stringify(x ?? {}), { status });
    g.log.push(`${method} ${path}`);
    const early = await g.on(method, path); if (early) return reply(early);
    const id = path.split('/').at(-1);
    let res;
    if (path === '') res = reply(200, { private: true, default_branch: 'main' });
    else if (path === '/git/ref/heads/main') res = g.head ? reply(200, { object: { sha: g.head } }) : reply(409);
    else if (path === '/git/refs/heads/main') { assert.equal(b.force, false); if (g.commits.get(`${b.sha}^`) !== g.head) return reply(422); g.head = b.sha; res = reply(200); }
    else if (method === 'GET' && path.startsWith('/git/commits/')) res = reply(200, { tree: { sha: g.commits.get(id) } });
    else if (method === 'GET' && path.startsWith('/git/trees/')) {
      const [root, dir] = id.split('-files'); const all = Object.entries(g.trees.get(root));
      const pick = all.filter(([k]) => k.startsWith('files/') === (dir !== undefined)).map(([k, sha]) => ({ path: k.replace('files/', ''), type: 'blob', sha }));
      res = reply(200, { sha: id, tree: dir === undefined && all.some(([k]) => k.startsWith('files/')) ? [...pick, { path: 'files', type: 'tree', sha: `${root}-files` }] : pick });
    } else if (method === 'GET' && path.startsWith('/git/blobs/')) res = reply(200, { content: g.blobs.get(id) });
    else if (path === '/git/blobs') { assert.equal(b.encoding, 'utf-8'); res = reply(201, { sha: blob(text(b.content)) }); }
    else if (path === '/git/trees') { const t = `t${++g.n}`; g.trees.set(t, { ...g.trees.get(b.base_tree), ...Object.fromEntries(b.tree.map((x) => [x.path, x.sha])) }); res = reply(201, { sha: t }); }
    else if (path === '/git/commits') { const c = `c${++g.n}`; g.commits.set(c, b.tree); g.commits.set(`${c}^`, b.parents[0]); res = reply(201, { sha: c }); }
    await g.on(`${method} done`, path);
    return res;
  };
  return g;
};
const full = async () => github({ 'README.md': 'моё', 'data.enc.json': await seal(old, tx('1')), 'inbox.enc.json': await seal(old, tx('offer')), 'files/a.enc.json': await seal(old, { id: 'a' }), 'files/b.enc.json': await seal(old, { id: 'b' }), 'files/чужой.enc.json': 'не json' });
const PATHS = ['data.enc.json', 'inbox.enc.json', 'files/a.enc.json', 'files/b.enc.json'];
const salts = (g) => new Set(PATHS.map((p) => g.read(p).salt));

test('смена пароля: всё одним коммитом, правки сливаются, чужое не тронуто', async () => {
  const g = await full(); const before = { ...g.now() }; const steps = [];
  const s = await rekey(cfg, old, next, tx('2'), (n, all) => steps.push(`${n}/${all}`));
  assert.deepEqual(list(s, 'tx').map((x) => x.id).sort(), ['1', '2']); assert.deepEqual([...salts(g)], [next.salt]);
  assert.deepEqual(await open(next, g.read('data.enc.json')), s); assert.deepEqual(await open(next, g.read('files/b.enc.json')), { id: 'b' });
  assert.deepEqual(list(await open(next, g.read('inbox.enc.json')), 'tx').map((x) => x.id), ['offer']);
  for (const p of ['README.md', 'files/чужой.enc.json']) assert.equal(g.now()[p], before[p]);
  assert.equal(g.log.filter((x) => x.startsWith('PATCH')).length, 1); assert.equal(steps.at(-1), '5/5');
});
test('смена пароля: сбой до последнего шага ничего не меняет', async () => {
  for (const at of ['/git/blobs', '/git/trees', '/git/commits', '/git/refs/heads/main']) {
    const g = await full(); const head = g.head; g.on = (m, p) => (m !== 'GET' && p === at ? 403 : 0);
    await assert.rejects(rekey(cfg, old, next, tx('2')), { code: 'AUTH' }); assert.equal(g.head, head); assert.deepEqual([...salts(g)], [old.salt]);
  }
});
test('смена пароля: другое устройство записало посередине — его правка цела, готовое не перешифровывается', async () => {
  const g = await full(); const theirs = await seal(old, put(tx('1'), { id: 'late', type: 'tx' }, 2)); let once = true;
  g.on = (m, p) => { if (once && m === 'POST' && p === '/git/commits') { once = false; g.write('data.enc.json', theirs); } };
  const s = await rekey(cfg, old, next, tx('2'));
  assert.deepEqual(list(s, 'tx').map((x) => x.id).sort(), ['1', '2', 'late']); assert.deepEqual([...salts(g)], [next.salt]); assert.deepEqual(await open(next, g.read('data.enc.json')), s);
  assert.equal(g.log.filter((x) => x === 'POST /git/blobs').length, 5); // четыре файла и ещё раз данные
});
test('смена пароля: ответ на последний шаг потерялся', async () => {
  // коммит дошёл: следующий круг это видит
  let g = await full(); let cut = true; g.on = (m, p) => { if (cut && m === 'PATCH done') { cut = false; throw new Error('обрыв'); } };
  assert.ok((await rekey(cfg, old, next, tx('2'))).items['2']); assert.deepEqual([...salts(g)], [next.salt]);
  // связь не вернулась: говорим, что исход неизвестен, а повтор с тем же ключом завершает смену
  g = await full(); cut = false; g.on = (m) => { if (m === 'PATCH done') cut = true; if (cut) throw new Error('обрыв'); };
  await assert.rejects(rekey(cfg, old, next, tx('2')), (e) => e.code === 'OFFLINE' && /введи новый/.test(e.message));
  g.on = () => {}; const s = await rekey(cfg, old, next, tx('3')); assert.deepEqual(Object.keys(s.items).sort(), ['1', '2', '3']); assert.deepEqual([...salts(g)], [next.salt]);
});
test('смена пароля: данные под чужим паролем не трогаем, пустой репозиторий не мешает', async () => {
  const other = await deriveVault('чужой длинный пароль'); let g = await full(); g.write('data.enc.json', await seal(other, tx('x')));
  await assert.rejects(rekey(cfg, old, next, tx('2')), (e) => e.code === 'SALT' && e.env.salt === other.salt); assert.ok(!g.log.some((x) => x.startsWith('POST')));
  g = await full(); g.head = ''; assert.deepEqual(await rekey(cfg, old, next, tx('2')), tx('2'));
});
