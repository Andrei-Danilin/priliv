import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import http from 'node:http'; import { spawn } from 'node:child_process'; import { createInterface } from 'node:readline'; import { pathToFileURL } from 'node:url';
import * as D from '../js/domain.js'; import { deriveVault, seal, open, toB64, fromB64 } from '../js/crypto.js';
import { applyChanges, FORMAT, logs } from '../js/changes.js'; import { INBOX, waiting, outcome, settle } from '../js/inbox.js';

const root = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'priliv-mcp-')); const db = path.join(dir, 'github.json');
const PW = 'длинный пароль 123';
const vault = await deriveVault(PW);
const read = () => JSON.parse(fs.readFileSync(db, 'utf8'));
const load = async (name) => open(vault, JSON.parse(new TextDecoder().decode(fromB64(read()[name].content))));
const store = async (name, state) => { const all = fs.existsSync(db) ? read() : {}; all[name] = { content: toB64(new TextEncoder().encode(JSON.stringify(await seal(vault, state)))), sha: String(Number(all[name]?.sha ?? 0) + 1) }; fs.writeFileSync(db, JSON.stringify(all)); };
const start = [{ id: 'a', type: 'account', name: 'Счёт', currency: 'USD', opening: 10, proof: 'СЕКРЕТ' }, { id: 't', type: 'tx', kind: 'expense', date: '2026-12-01', accountId: 'a', amount: 4, category: 'Еда' }].reduce((s, i) => D.put(s, i, 5), D.emptyState());

const run = () => {
  // --import принимает адрес: путь C:\… в Windows Node читает как схему «c:»
  const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(root, 'tests/mcp-github.mjs')).href, path.join(root, 'mcp/server.mjs')], { env: { ...process.env, TEST_GITHUB: db, PRILIV_NO_BROWSER: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
  const wait = new Map(); let n = 0; const raw = [];
  createInterface({ input: p.stdout }).on('line', (l) => { raw.push(l); const m = JSON.parse(l); wait.get(m.id)?.(m); wait.delete(m.id); });
  let dead; p.on('exit', (code) => { dead = new Error(`MCP-сервер завершился, код ${code}`); wait.forEach((ok) => ok(Promise.reject(dead))); }); p.stdin.on('error', () => {});
  const ask = (method, params, id = ++n) => new Promise((ok, fail) => { if (dead) { fail(dead); return; } wait.set(id, ok); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const call = async (name, args = {}) => { const { result } = await ask('tools/call', { name, arguments: args }); const t = result.content[0].text; return { bad: !!result.isError, text: t, data: /^[{[]/.test(t) ? JSON.parse(t) : null }; };
  return { p, ask, call, raw, write: (s) => p.stdin.write(s) };
};
const post = (url, fields, headers = {}) => new Promise((ok, fail) => {
  const u = new URL(url); const r = http.request(url, { method: fields ? 'POST' : 'GET', headers: { ...(fields && { Origin: u.origin, 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers } }, async (res) => { let b = ''; for await (const c of res) b += c; ok({ status: res.statusCode, body: b, headers: res.headers }); });
  r.on('error', fail); r.end(fields && new URLSearchParams(fields).toString());
});

test('MCP: вход, чтение, предложение, откат', async (t) => {
  await store('data.enc.json', start);
  const m = run(); t.after(() => { m.p.kill(); fs.rmSync(dir, { recursive: true, maxRetries: 5 }); });
  assert.equal((await m.ask('initialize', { protocolVersion: '2025-06-18', clientInfo: { name: 'Клиент' } })).result.protocolVersion, '2025-06-18');
  // новая версия протокола: без рукопожатия
  const meta = (v) => ({ _meta: { 'io.modelcontextprotocol/protocolVersion': v } });
  const d = (await m.ask('server/discover', meta('2026-07-28'))).result; assert.equal(d.resultType, 'complete'); assert.ok(d.supportedVersions.includes('2026-07-28'));
  assert.equal((await m.ask('tools/list', meta('1900-01-01'))).error.code, -32022); assert.equal((await m.ask('нет')).error.code, -32601);
  assert.equal((await m.ask('tools/list')).result.tools.length, 5);

  // до входа данных нет; адрес страницы не меняется
  const locked = await m.call('read_data'); assert.ok(locked.bad); const url = /http:\/\/127\.0\.0\.1:\S+/.exec(locked.text)[0]; assert.ok((await m.call('history')).text.includes(url));
  const form = { owner: 'me', repo: 'data', token: 't0k', password: PW };
  assert.equal((await post(url)).status, 200); assert.equal((await post(new URL('/', url).href)).status, 404);
  assert.equal((await post(url, null, { Host: 'evil.example' })).status, 404); assert.equal((await post(url, form, { Origin: 'https://evil.example' })).status, 403);
  const wrong = await post(url, { ...form, owner: 'me', password: 'не тот <b>' }); assert.match(wrong.body, /Пароль не подошёл/); assert.ok(!wrong.body.includes('t0k') && !wrong.body.includes('не тот')); assert.ok((await m.call('history')).bad);
  assert.match((await post(url, form)).body, /Доступ открыт/);

  const got = (await m.call('read_data')).data; assert.equal(got.balances.a, 6); assert.ok(!JSON.stringify(got).includes('СЕКРЕТ'));
  assert.deepEqual((await m.call('read_data', { types: ['tx'], from: '2026-12-02' })).data.items, []);
  // ошибка в одной правке: не отправлено ничего
  const bad = await m.call('propose_changes', { title: 'Т', changes: [{ id: 't', base: 5, set: { amount: 7 } }, { id: 'a', set: { name: 'Б' } }, { id: 'a', base: 5, remove: true }] });
  assert.ok(bad.bad); assert.deepEqual(bad.data.changes.map((c) => c.index), [1, 2]); assert.ok(!read()[INBOX]);
  const before = read()['data.enc.json'];
  const { offer_id: id } = (await m.call('propose_changes', { title: 'Тариф', changes: [{ id: 't', base: 5, set: { amount: 7 } }] })).data;
  assert.deepEqual(read()['data.enc.json'], before, 'данные не тронуты'); assert.ok(!fs.readFileSync(db, 'utf8').includes('Тариф'));

  // владелец принял в приложении, отметка в файле предложений ещё не дошла
  const [o] = waiting(start, await load(INBOX)); assert.equal(o.id, id); assert.equal(o.by, 'Клиент'); assert.equal(o.file.format, FORMAT);
  const next = applyChanges(start, o.file, { today: '2026-12-26', uid: () => 'log1', from: id }); await store('data.enc.json', next); assert.deepEqual(waiting(next, await load(INBOX)), []);
  const h = (await m.call('history')).data; assert.equal(h.log[0].id, logs(next)[0].id); assert.equal(h.offers[0].status, 'принято');
  const undo = (await m.call('propose_undo', { log_id: 'log1' })).data; assert.match((await m.call('propose_undo', { log_id: 'log1' })).text, /уже ждёт/); assert.match((await m.call('propose_undo', { log_id: 't' })).text, /нет/);
  assert.equal((await m.call('withdraw', { offer_id: undo.offer_id })).data.status, 'Отозвано'); assert.ok((await m.call('withdraw', { offer_id: id })).bad);
  const box = await load(INBOX); assert.deepEqual(waiting(next, box), []); assert.equal(outcome(next, box.items[undo.offer_id]), 'withdrawn'); assert.ok(!settle(box, id, 'accepted').items[id].file);

  // владелец сменил пароль: доступ закрывается, страница входа открывается снова
  const fresh = await deriveVault('новый длинный пароль'); const all = read(); all['data.enc.json'].content = toB64(new TextEncoder().encode(JSON.stringify(await seal(fresh, next)))); fs.writeFileSync(db, JSON.stringify(all));
  const shut = await m.call('read_data'); assert.ok(shut.bad); assert.match(shut.text, /Пароль от данных сменили/); const again = /http:\/\/127\.0\.0\.1:\S+/.exec(shut.text)[0];
  assert.match((await post(again, { ...form, password: 'новый длинный пароль' })).body, /Доступ открыт/); assert.equal((await m.call('read_data')).data.balances.a, 3);

  m.write('мусор\n'); m.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'); assert.deepEqual((await m.ask('ping')).result, {});
  assert.ok(!m.raw.join('').includes(PW) && !m.raw.join('').includes('t0k'));
});
