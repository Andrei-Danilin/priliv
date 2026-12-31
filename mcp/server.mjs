#!/usr/bin/env node
// MCP-сервер «Прилива»: запускается на компьютере владельца, говорит с агентом через stdin и stdout.
// В stdout идут только сообщения протокола.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { TOOLS, callTool } from './tools.mjs';
import { unlockPage } from './unlock.mjs';

const MODERN = '2026-07-28'; // без рукопожатия: версия приходит в каждом запросе
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']; // с рукопожатием initialize
const IDLE = 4 * 3600e3;
const META = 'io.modelcontextprotocol/';
const serverInfo = { name: 'priliv', title: 'Прилив', version: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version };
const instructions = 'Личный учёт денег владельца. Сначала вызови read_data. Правки только предлагаются: данные меняет владелец в приложении.';
const capabilities = { tools: {} };

let session = null; let page = null; let idle; let client = '';
const lock = () => { session = null; };
const touch = () => { clearTimeout(idle); idle = setTimeout(lock, IDLE); idle.unref(); };
const browse = (url) => {
  if (process.env.PRILIV_NO_BROWSER) return;
  const [cmd, args] = { win32: ['rundll32', ['url.dll,FileProtocolHandler', url]], darwin: ['open', [url]] }[process.platform] ?? ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};
/** Адрес страницы входа. Пока она открыта, адрес один и тот же. */
const askUnlock = async () => {
  page ??= unlockPage({ owner: process.env.PRILIV_OWNER, repo: process.env.PRILIV_REPO }, (s) => { session = s; page = null; touch(); });
  const url = await page.catch((e) => { page = null; throw e; });
  browse(url);
  return `Доступ закрыт. Попроси владельца открыть на этом компьютере страницу ${url} и ввести там пароль, затем повтори запрос. Не проси пароль или токен в чате.`;
};

const text = (value, isError = false) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }], ...(isError && { isError }) });
const rpcError = (code, message, data) => Object.assign(new Error(message), { rpc: { code, message, ...(data && { data }) } });

const METHODS = {
  initialize: (p) => { client = p.clientInfo?.name ?? ''; return { protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0], capabilities, serverInfo, instructions }; },
  ping: () => ({}),
  'server/discover': () => ({ supportedVersions: [MODERN, ...LEGACY], capabilities, instructions, ttlMs: 3600000, cacheScope: 'public' }),
  'tools/list': () => ({ tools: TOOLS, ttlMs: 3600000, cacheScope: 'public' }),
  'tools/call': async (p) => {
    if (!TOOLS.some((t) => t.name === p.name)) throw rpcError(-32602, `Нет инструмента ${p.name}`);
    if (!session) return text(await askUnlock(), true);
    touch();
    try { return text(await callTool(session, p.name, p.arguments ?? {}, String(p._meta?.[`${META}clientInfo`]?.name || client || 'Агент').slice(0, 60))); } catch (e) {
      if (e.code === 'PASSWORD' || e.code === 'SALT') { lock(); return text(`Пароль от данных сменили, нужен новый. ${await askUnlock()}`, true); }
      return text(e.errors ? { error: e.message, changes: e.errors } : e.message, true);
    }
  },
};

const handle = async ({ method, params = {} }) => {
  const version = params._meta?.[`${META}protocolVersion`];
  if (version && version !== MODERN && !LEGACY.includes(version)) throw rpcError(-32022, 'Unsupported protocol version', { supported: [MODERN, ...LEGACY], requested: version });
  if (!Object.hasOwn(METHODS, method)) throw rpcError(-32601, 'Method not found');
  const result = await METHODS[method](params);
  return version === MODERN ? { resultType: 'complete', ...result, _meta: { [`${META}serverInfo`]: serverInfo } } : result;
};

const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const input = createInterface({ input: process.stdin });
input.on('line', async (line) => {
  if (!line.trim()) return;
  let m;
  try { m = JSON.parse(line); } catch { send({ id: null, error: { code: -32700, message: 'Parse error' } }); return; }
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.method !== 'string') { if (m?.id !== undefined && !('result' in m) && !('error' in m)) send({ id: m.id, error: { code: -32600, message: 'Invalid Request' } }); return; }
  if (m.id === undefined) return; // уведомления ответа не требуют
  try { send({ id: m.id, result: await handle(m) }); } catch (e) { send({ id: m.id, error: e.rpc ?? { code: -32603, message: 'Internal error' } }); }
});
input.on('close', () => { process.exitCode = 0; lock(); });
