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

// ---------- смена пароля ----------
const SEALED = /\.enc\.json$/;
const MANY = 50; const pause = () => new Promise((ok) => { setTimeout(ok, 800); }); // GitHub ограничивает число записей в минуту
const post = async (cfg, path, body) => {
  const res = await call(cfg, path, { method: 'POST', wait: LONG, body: JSON.stringify(body) });
  if (res.status === 404) throw fail('Токен не может писать в репозиторий: нужно право Contents: Read and write', 'AUTH');
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  return res.json();
};
/**
 * Перешифровывает данные, предложения и исходники с ключа old на next одним коммитом: на GitHub либо всё прежнее, либо всё новое.
 * Возвращает состояние, слитое с тем, что лежало на GitHub. Повтор с тем же next после обрыва безопасен.
 */
export const rekey = async (cfg, old, next, state, onStep = () => {}) => {
  const { default_branch: branch } = await json(cfg, '');
  const made = new Map(); // sha прежнего файла → sha нового; null — файл не наш или повреждён, остаётся как был
  let current = state; let unsure = false;
  const convert = async ({ path, sha }) => {
    const { content } = await json(cfg, `/git/blobs/${sha}`, LONG);
    const main = path === FILE;
    let body = null;
    try {
      const env = JSON.parse(new TextDecoder().decode(fromB64(content)));
      if (main && env.salt === next.salt) { current = merge(current, await open(next, env)); return true; } // коммит дошёл, потерялся только ответ
      if (main && env.salt !== old.salt) throw Object.assign(fail('Файл на GitHub зашифрован другим паролем', 'SALT'), { env });
      if (env.salt === old.salt) body = await open(old, env);
    } catch (e) { if (main) throw e; }
    if (main) body = current = merge(current, body);
    made.set(sha, body && (await post(cfg, '/git/blobs', { content: JSON.stringify(await seal(next, body)), encoding: 'utf-8' })).sha);
    return false;
  };
  const once = async () => {
    const ref = await call(cfg, `/git/ref/heads/${encodeURI(branch)}`);
    if (ref.status === 404 || ref.status === 409) return true; // репозиторий пуст, данные отправит обычная синхронизация
    if (!ref.ok) throw fail(`GitHub ответил ${ref.status}`, 'HTTP');
    const parent = (await ref.json()).object.sha;
    const root = await json(cfg, `/git/trees/${(await json(cfg, `/git/commits/${parent}`)).tree.sha}`);
    const dir = root.tree.find((f) => f.path === DIR && f.type === 'tree');
    const inner = dir ? await json(cfg, `/git/trees/${dir.sha}`, LONG) : { tree: [] };
    if (root.truncated || inner.truncated) throw fail('В репозитории слишком много файлов, GitHub не отдаёт их список целиком', 'HTTP');
    const files = [...root.tree, ...inner.tree.map((f) => ({ ...f, path: `${DIR}/${f.path}` }))].filter((f) => f.type === 'blob' && SEALED.test(f.path))
      .sort((a, b) => (b.path === FILE) - (a.path === FILE)); // данные первыми: чужой пароль виден до долгой работы
    for (const [i, f] of files.entries()) {
      onStep(i, files.length);
      if (made.has(f.sha)) continue;
      if (await convert(f)) return true;
      if (files.length > MANY) await pause();
    }
    onStep(files.length, files.length);
    const changed = files.filter((f) => made.get(f.sha)).map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: made.get(f.sha) }));
    if (!changed.length) return true;
    const tree = await post(cfg, '/git/trees', { base_tree: root.sha, tree: changed });
    const commit = await post(cfg, '/git/commits', { message: 'sync', tree: tree.sha, parents: [parent] });
    let res;
    try { res = await call(cfg, `/git/refs/heads/${encodeURI(branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha, force: false }) }); } catch (e) {
      if (e.code !== 'OFFLINE') throw e;
    }
    if (res?.ok) return true;
    if (!res || res.status >= 500) unsure = true; // запись могла пройти: следующий круг это увидит
    else if (res.status !== 409 && res.status !== 422) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
    return false;
  };
  try {
    for (let i = 0; i < 4; i++) if (await once()) return current;
  } catch (e) { if (!unsure) throw e; }
  throw unsure ? fail('Связь с GitHub оборвалась на последнем шаге. Нажми «Сменить» ещё раз. Если приложение спросит пароль от данных, введи новый', 'OFFLINE')
    : fail('Не удалось записать: файлы всё время меняются. Повтори позже', 'CONFLICT');
};
