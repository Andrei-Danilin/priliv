import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveVault, seal } from '../js/crypto.js';
import { sync, account, pullAll } from '../js/drive.js';
import { emptyState, put, list } from '../js/domain.js';

// Блокировка нужна вкладкам одного устройства, а здесь в одном процессе живут разные устройства
Object.defineProperty(globalThis.navigator ?? {}, 'locks', { value: undefined, configurable: true });

// Мини-Drive в памяти
const drive = () => {
  const g = { files: new Map(), writes: 0, n: 0, hidden: new Set(), hosts: new Set(), before: null };
  globalThis.fetch = async (url, init) => {
    const u = new URL(url); g.hosts.add(u.host);
    const reply = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body ?? {}), { status });
    if (init.headers.Authorization !== 'Bearer ok') return reply(401);
    if (g.deny) return reply(403, { error: { errors: [{ reason: g.deny }] } });
    if (u.pathname.endsWith('/about')) return reply(200, { user: { emailAddress: 'me@x.test' } });
    const id = u.pathname.split('/files/')[1];
    if (init.method === 'POST') {
      const parts = init.body.split(`--${init.headers['Content-Type'].split('boundary=')[1]}`).map((p) => p.split('\r\n\r\n')[1]?.trim()).filter(Boolean);
      const meta = JSON.parse(parts[0]); assert.equal(meta.appProperties.priliv, 'data');
      const made = `f${++g.n}`; g.files.set(made, parts[1]); g.writes++;
      return reply(200, { id: made });
    }
    if (!id) {
      assert.match(u.searchParams.get('q'), /trashed=false/);
      const ids = [...g.files.keys()].filter((x) => !g.hidden.has(x)).reverse(); const from = Number(u.searchParams.get('pageToken') ?? 0);
      return reply(200, { files: ids.slice(from, from + 2).map((x) => ({ id: x })), ...(ids.length > from + 2 && { nextPageToken: String(from + 2) }) });
    }
    if (!g.files.has(id)) return reply(404);
    if (init.method === 'PATCH' && !u.pathname.startsWith('/upload')) { assert.deepEqual(JSON.parse(init.body), { trashed: true }); g.files.delete(id); return reply(200, { id }); }
    if (init.method === 'PATCH') { await g.before?.(); g.files.set(id, init.body); g.writes++; return reply(200, { id }); }
    return u.searchParams.get('alt') === 'media' ? reply(200, g.files.get(id)) : reply(200, { trashed: false });
  };
  return g;
};
const vault = await deriveVault('correct horse battery');
const device = (v = vault) => { const cfg = { type: 'drive', token: 'ok', exp: Date.now() + 1e6 }; return { cfg, run: (s) => sync(cfg, v, s, (id) => { cfg.fileId = id; }) }; };
const tx = (id) => put(emptyState(), { id, type: 'tx' });
const ids = (s) => list(s, 'tx').map((x) => x.id).sort();

test('каждое устройство пишет в свой файл, все сходятся, запрос один адрес', async () => {
  const g = drive(); const [a, b, c] = [device(), device(), device()];
  let [sa, sb, sc] = [tx('1'), tx('2'), tx('3')];
  sa = await a.run(sa); sb = await b.run(sb); sc = await c.run(sc); sa = await a.run(sa); sb = await b.run(sb);
  assert.deepEqual([ids(sa), ids(sb), ids(sc)], Array(3).fill(['1', '2', '3']));
  assert.equal(new Set([a, b, c].map((d) => d.cfg.fileId)).size, 3);
  assert.deepEqual([...g.hosts], ['www.googleapis.com']);
  const n = g.writes; await a.run(sa); await b.run(sb); await c.run(sc); assert.equal(g.writes, n, 'без изменений запись не делается');
  assert.ok(![...g.files.values()].join('').includes('"tx"'), 'содержимое зашифровано');
});
test('одновременная запись двух устройств ничего не теряет', async () => {
  const g = drive(); const [a, b] = [device(), device()];
  let sa = await a.run(tx('1')); let sb = await b.run(sa); sa = put(sa, { id: 'a', type: 'tx' }); sb = put(sb, { id: 'b', type: 'tx' });
  g.before = async () => { g.before = null; sb = await b.run(sb); }; // B записал, пока A отправлял
  sa = await a.run(sa); sb = await b.run(sb); sa = await a.run(sa);
  assert.deepEqual(ids(sa), ['1', 'a', 'b']); assert.deepEqual(ids(sb), ids(sa));
});
test('свой файл: ещё не в списке — не дублируется, удалён — создаётся заново', async () => {
  const g = drive(); const a = device();
  const s = await a.run(tx('1')); g.hidden.add(a.cfg.fileId);
  await a.run(put(s, { id: '2', type: 'tx' })); assert.equal(g.files.size, 1);
  g.files.clear(); await a.run(s); assert.equal(g.files.size, 1); assert.equal(a.cfg.fileId, 'f2');
});
test('другой пароль: просим его, потом переписываем свой файл', async () => {
  drive(); const other = await deriveVault('other password'); const a = device(); const cfg = { ...a.cfg };
  await a.run(tx('1'));
  await assert.rejects(sync(cfg, other, tx('2')), (e) => e.code === 'SALT' && e.env.salt === vault.salt);
  // свой файл под прежним паролем не мешает
  const g = drive(); g.files.set('own', JSON.stringify(await seal(other, tx('2')))); const b = device(); b.cfg.fileId = 'own';
  await b.run(tx('2')); assert.equal(JSON.parse(g.files.get('own')).salt, vault.salt); assert.equal(g.files.size, 1);
});
test('пароль сменили: файлы под прежним уходят в корзину, другое устройство узнаёт о новом', async () => {
  const g = drive(); const a = device(); const b = device(); let sa = await a.run(tx('1')); const sb = await b.run(tx('2')); sa = await a.run(sa);
  const fresh = await deriveVault('new long password'); a.cfg.past = [vault.salt];
  sa = await sync(a.cfg, fresh, sa); assert.deepEqual([...g.files.keys()], [a.cfg.fileId]); assert.equal(JSON.parse(g.files.get(a.cfg.fileId)).salt, fresh.salt); assert.deepEqual(ids(sa), ['1', '2']);
  // правка второго устройства, сделанная до ввода нового пароля, не теряется
  const late = put(sb, { id: 'late', type: 'tx' }); await assert.rejects(b.run(late), { code: 'SALT' });
  await sync(b.cfg, fresh, late, (id) => { b.cfg.fileId = id; }); assert.deepEqual(ids(await sync(a.cfg, fresh, sa)), ['1', '2', 'late']); assert.equal(g.files.size, 2);
});
test('истёкший вход, отказ и повреждённый файл понятны', async () => {
  const g = drive(); const s = emptyState(); const ok = device().cfg;
  const n = g.hosts.size; await assert.rejects(sync({ ...ok, exp: Date.now() - 1 }, vault, s), { code: 'LOGIN' }); assert.equal(g.hosts.size, n, 'без запроса в сеть');
  await assert.rejects(sync({ ...ok, token: 'bad' }, vault, s), { code: 'LOGIN' });
  g.files.set('x', '{'); await assert.rejects(pullAll(ok), { code: 'DATA' });
  g.deny = 'accessNotConfigured'; await assert.rejects(sync(ok, vault, s), /не включён/);
  g.deny = ''; assert.equal(await account(ok), 'me@x.test');
  globalThis.fetch = async () => { throw new TypeError('net'); }; await assert.rejects(sync(ok, vault, s), { code: 'OFFLINE' });
});
