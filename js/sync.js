// Синхронизация: один зашифрованный файл в приватном репозитории через GitHub API.
import { merge, sameState } from './domain.js';
import { open, seal, toB64, fromB64 } from './crypto.js';

const API = 'https://api.github.com';
const fail = (message, code) => Object.assign(new Error(message), { code });

const call = async (cfg, path, init = {}) => {
  let res;
  try {
    res = await fetch(`${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}${path}`, {
      ...init, cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000), // зависший запрос не должен держать синхронизацию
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
export const pull = async (cfg, file = FILE) => {
  const res = await call(cfg, `/contents/${file}`);
  if (res.status === 404) return null;
  if (!res.ok) throw fail(`GitHub ответил ${res.status}`, 'HTTP');
  const meta = await res.json();
  let body = meta.content;
  if (!body) { // файлы больше 1 МБ отдаются только через blobs
    const blob = await call(cfg, `/git/blobs/${meta.sha}`);
    if (!blob.ok) throw fail(`GitHub ответил ${blob.status}`, 'HTTP');
    body = (await blob.json()).content;
  }
  return { sha: meta.sha, env: JSON.parse(new TextDecoder().decode(fromB64(body))) };
};

const push = async (cfg, env, sha, file) => {
  const content = toB64(new TextEncoder().encode(JSON.stringify(env)));
  const res = await call(cfg, `/contents/${file}`, { method: 'PUT', body: JSON.stringify({ message: 'sync', content, ...(sha ? { sha } : {}) }) });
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
