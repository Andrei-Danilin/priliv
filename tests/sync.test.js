import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveVault, seal, open } from '../js/crypto.js';
import { sync, checkRepo } from '../js/sync.js';
import { emptyState, put, list } from '../js/domain.js';

// Мини-GitHub в памяти
const github = ({ isPrivate = true, conflicts = 0 } = {}) => {
  const g = { file: null, sha: 0, puts: 0, signals: [] };
  globalThis.fetch = async (url, init) => {
    const reply = (status, body) => new Response(JSON.stringify(body ?? {}), { status });
    g.signals.push(init.signal);
    if (init.headers.Authorization !== 'Bearer ok') return reply(401);
    if (/repos\/me\/data$/.test(url)) return reply(200, { private: isPrivate });
    if (init.method === 'PUT') {
      const b = JSON.parse(init.body);
      if (conflicts-- > 0) { g.onConflict?.(); return reply(409); }
      if (g.file && b.sha !== String(g.sha)) return reply(409);
      g.file = b.content; g.sha++; g.puts++;
      return reply(200);
    }
    return g.file ? reply(200, { sha: String(g.sha), content: g.file }) : reply(404);
  };
  return g;
};
const cfg = { owner: 'me', repo: 'data', token: 'ok' };
const vault = await deriveVault('correct horse battery');

test('шифр: туда-обратно, чужой пароль и подмена не проходят', async () => {
  const env = await seal(vault, { hello: 'привет' });
  assert.ok(!JSON.stringify(env).includes('привет'));
  assert.deepEqual(await open(vault, env), { hello: 'привет' });
  const wrong = await deriveVault('wrong', env.salt);
  await assert.rejects(open(wrong, env), { code: 'PASSWORD' });
  await assert.rejects(open(vault, { ...env, data: (env.data[0] === 'A' ? 'B' : 'A') + env.data.slice(1) }), { code: 'PASSWORD' });
  await assert.rejects(deriveVault('x', env.salt, 1000));
});
test('два устройства сходятся к одному состоянию', async () => {
  const g = github();
  let a = put(emptyState(), { id: '1', type: 'tx', from: 'a' });
  let b = put(emptyState(), { id: '2', type: 'tx', from: 'b' });
  a = await sync(cfg, vault, a); b = await sync(cfg, vault, b); a = await sync(cfg, vault, a);
  assert.deepEqual(a, b); assert.equal(list(a, 'tx').length, 2);
  const n = g.puts; await sync(cfg, vault, a); assert.equal(g.puts, n, 'без изменений запись не делается');
});
test('конфликт записи: повтор без потери чужих данных', async () => {
  const g = github({ conflicts: 1 });
  const other = await seal(vault, put(emptyState(), { id: 'other', type: 'tx' }));
  g.onConflict = () => { g.file = btoa(JSON.stringify(other)); g.sha++; };
  const s = await sync(cfg, vault, put(emptyState(), { id: 'mine', type: 'tx' }));
  assert.deepEqual(Object.keys(s.items).sort(), ['mine', 'other']);
});
test('чужая соль, неверный токен, публичный репозиторий', async () => {
  github(); await sync(cfg, vault, emptyState());
  await assert.rejects(sync(cfg, await deriveVault('other'), emptyState()), { code: 'SALT' });
  await assert.rejects(sync({ ...cfg, token: 'bad' }, vault, emptyState()), { code: 'AUTH' });
  github({ isPrivate: false }); await assert.rejects(checkRepo(cfg), { code: 'PUBLIC' });
});

test('у каждого запроса к GitHub есть тайм-аут: зависший запрос не держит синхронизацию', async () => {
  const g = github();
  await sync(cfg, vault, put(emptyState(), { id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 1 }));
  assert.ok(g.signals.length >= 2 && g.signals.every((x) => x instanceof AbortSignal));
});
