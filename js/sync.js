// Синхронизация: один зашифрованный файл в приватном репозитории через GitHub API.
import { merge, sameState, fileGone } from './domain.js';
import { open, seal, toB64, fromB64 } from './crypto.js';

const API = 'https://api.github.com';
const fail = (message, code) => Object.assign(new Error(message), { code });

const LONG = 300000; // большой файл по мобильной сети
const call = async (cfg, path, init = {}) => {
  let res;
  try {
    res = await fetch(`${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      ...init, cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(init.wait ?? 60000), // зависший запрос не должен держать синхронизацию
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${cfg.token}`, 'X-GitHub-Api-Version': '2022-11-28' },
    });
  } catch { throw fail('Нет связи с GitHub', 'OFFLINE'); }
  if (res.status === 401) throw fail('GitHub не принял токен: он неверный или истёк', 'AUTH');
  if (res.status === 403 || res.status === 429) throw fail('У токена нет права Contents: Read and write, либо превышен лимит запросов', 'AUTH');
  return res;
};
const FILE = 'data.enc.json';

/** Проверка перед подключением: репозиторий виден токену и закрыт от посторонних. */
export const checkRepo = async (cfg) => {
  const res = await call(cfg, '');
  if (res.status === 404) throw fail('Репозиторий не найден. Проверь имя и что токен выдан именно на него', 'REPO');
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  if (!(await res.json()).private) throw fail('Этот репозиторий публичный. Для данных нужен приватный', 'PUBLIC');
};

/** file — какой из файлов репозитория: данные или предложения агента. */
export const pull = async (cfg, file = FILE, wait) => {
  const res = await call(cfg, `/contents/${file}`, { wait });
  if (res.status === 404) return null;
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  const meta = await res.json();
  let body = meta.content;
  if (!body) { // файлы больше 1 МБ отдаются только через blobs
    const blob = await call(cfg, `/git/blobs/${meta.sha}`, { wait });
    if (!blob.ok) throw fail(`GitHub ответил ${blob.status}`, 'HTTP');
    body = (await blob.json()).content;
  }
  return { sha: meta.sha, env: JSON.parse(new TextDecoder().decode(fromB64(body))) };
};

const push = async (cfg, env, sha, file, wait) => {
  const content = toB64(new TextEncoder().encode(JSON.stringify(env)));
  const res = await call(cfg, `/contents/${file}`, { method: 'PUT', wait, body: JSON.stringify({ message: 'sync', content, ...(sha ? { sha } : {}) }) });
  if (res.status === 409 || res.status === 422) return false; // другое устройство успело раньше
  if (res.status === 404) throw fail('Токен не может писать в репозиторий: нужно право Contents: Read and write', 'AUTH');
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  return true;
};

/** Забрать, слить, отправить. Возвращает объединённое состояние. */
export const sync = async (cfg, vault, state, file = FILE) => {
  let current = state;
  for (let i = 0; i < 4; i++) {
    const remote = await pull(cfg, file);
    if (!remote && file !== FILE && !Object.keys(current.items).length) return current; // предложений ещё не было, пустой файл не нужен
    if (remote) {
      if (remote.env.salt !== vault.salt) throw Object.assign(fail('Файл на GitHub зашифрован другим паролем', 'SALT'), { env: remote.env });
      const theirs = await open(vault, remote.env);
      current = merge(current, theirs);
      if (sameState(current, theirs)) return current;
    }
    if (await push(cfg, await seal(vault, current), remote?.sha, file)) return current;
  }
  throw fail('Не удалось записать: файл всё время меняется. Повтори позже', 'CONFLICT');
};

// ---------- исходники документов ----------
const DIR = 'files';
const pathOf = (id) => `${DIR}/${id}.enc.json`;
const SAFE = /^[\w-]+$/; // id попадает в адрес запроса
/** Какие файлы уже лежат в репозитории: id → sha. */
const PAGE = 1000; // больше записей список папки не отдаёт
const json = async (cfg, path, wait) => {
  const res = await call(cfg, path, { wait });
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  return res.json();
};
/** Вся папка через дерево git: его предел — 100 000 записей. */
const whole = async (cfg) => {
  const dir = (await json(cfg, '/contents')).find((f) => f.name === DIR && f.type === 'dir');
  const tree = dir ? await json(cfg, `/git/trees/${dir.sha}`, LONG) : { tree: [] };
  if (tree.truncated) throw fail('В папке files слишком много файлов, GitHub не отдаёт её список целиком', 'HTTP');
  return tree.tree.map((f) => ({ name: f.path, sha: f.sha }));
};
const stored = async (cfg) => {
  const res = await call(cfg, `/contents/${DIR}`);
  if (res.status === 404) return new Map();
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  const short = await res.json();
  const list = short.length < PAGE ? short : await whole(cfg);
  return new Map(list.filter((f) => f.name.endsWith('.enc.json')).map((f) => [f.name.slice(0, -9), f.sha]));
};
/** Зашифрованный исходник или null, если его ещё не отправили. */
export const pullFile = async (cfg, id) => (SAFE.test(id) ? (await pull(cfg, pathOf(id), LONG))?.env ?? null : null);
/**
 * Отправляет новые исходники и убирает те, чьи записи удалены. local(id) — зашифрованный файл с этого устройства.
 * Файл без записи не трогаем: её могло добавить другое устройство. Возвращает id всего, что лежит в репозитории.
 */
export const syncFiles = async (cfg, state, local) => {
  const files = Object.values(state.items).filter((i) => i.type === 'file' && SAFE.test(i.id));
  if (!files.length) return new Set();
  let there = await stored(cfg);
  for (const f of files) {
    const gone = fileGone(state, f);
    for (let i = 0; there.has(f.id) === gone; i++) {
      if (i === 4) throw fail('Не удалось записать файл: репозиторий всё время меняется. Повтори позже', 'CONFLICT');
      if (i) { there = await stored(cfg); if (there.has(f.id) !== gone) break; }
      if (gone) {
        const res = await call(cfg, `/contents/${pathOf(f.id)}`, { method: 'DELETE', body: JSON.stringify({ message: 'sync', sha: there.get(f.id) }) });
        if (res.ok || res.status === 404) there.delete(f.id);
        else if (res.status !== 409 && res.status !== 422) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
      } else {
        const env = await local(f.id);
        if (!env) break; // файл на другом устройстве, оно и отправит
        if (await push(cfg, env, undefined, pathOf(f.id), LONG)) there.set(f.id, '');
      }
    }
  }
  return new Set(there.keys());
};
