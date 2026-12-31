// Синхронизация через Google Drive. У Drive v3 нет описанной условной записи («запиши, если файл не менялся»),
// поэтому каждое устройство пишет только в свой файл, а читает все. Затереть чужую правку так невозможно.
import { merge, sameState } from './domain.js';
import { open, seal } from './crypto.js';

const API = 'https://www.googleapis.com';
const MARK = { priliv: 'data' }; // по этой метке находим свои файлы, даже если их переименовали
const fail = (message, code) => Object.assign(new Error(message), { code });

const call = async (cfg, path, init = {}) => {
  if (!cfg.token || cfg.exp <= Date.now()) throw fail('Вход в Google истёк. Войди снова, чтобы отправить изменения', 'LOGIN');
  let res;
  try {
    res = await fetch(`${API}${path}`, { ...init, cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000), headers: { ...init.headers, Authorization: `Bearer ${cfg.token}` } });
  } catch { throw fail('Нет связи с Google Drive', 'OFFLINE'); }
  if (res.status === 401) throw fail('Вход в Google истёк. Войди снова, чтобы отправить изменения', 'LOGIN');
  if (res.status === 404) return null;
  if (res.status === 403 || res.status === 429) {
    const reason = (await res.json().catch(() => null))?.error?.errors?.[0]?.reason;
    if (reason === 'storageQuotaExceeded') throw fail('На Google Drive закончилось место', 'HTTP');
    if (reason === 'accessNotConfigured') throw fail('В проекте Google Cloud не включён Google Drive API', 'HTTP');
    throw fail('Google Drive отказал в доступе или превышен лимит запросов', 'HTTP');
  }
  if (!res.ok) throw fail(`Google Drive ответил ${res.status}`, 'HTTP');
  return res;
};
const json = async (cfg, path, init) => (await call(cfg, path, init))?.json();

/** Почта вошедшего: показать в настройках и подставить при следующем входе. */
export const account = async (cfg) => (await json(cfg, '/drive/v3/about?fields=user(emailAddress)'))?.user?.emailAddress ?? '';

const list = async (cfg) => {
  const files = []; let page = '';
  do {
    const q = new URLSearchParams({ q: "appProperties has { key='priliv' and value='data' } and trashed=false", fields: 'nextPageToken,files(id)', orderBy: 'modifiedTime desc', pageSize: '100', ...(page && { pageToken: page }) });
    const r = await json(cfg, `/drive/v3/files?${q}`);
    if (!r) throw fail('Google Drive ответил 404', 'HTTP');
    files.push(...r.files.map((f) => f.id)); page = r.nextPageToken;
  } while (page);
  return files;
};
const read = async (cfg, id) => {
  const res = await call(cfg, `/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
  if (!res) return null; // файл удалили, пока читали список
  const text = await res.text().catch(() => { throw fail('Нет связи с Google Drive', 'OFFLINE'); });
  try { return { id, env: JSON.parse(text) }; } catch { throw fail('Файл данных на Google Drive повреждён. Верни прежнюю версию файла или удали его', 'DATA'); }
};

/** Все файлы данных, свежие первыми. */
export const pullAll = async (cfg) => {
  const ids = await list(cfg);
  // только что созданный файл может ещё не попасть в список
  if (cfg.fileId && !ids.includes(cfg.fileId)) {
    const own = await json(cfg, `/drive/v3/files/${encodeURIComponent(cfg.fileId)}?fields=trashed`);
    if (own && !own.trashed) ids.push(cfg.fileId);
  }
  return (await Promise.all(ids.map((id) => read(cfg, id)))).filter(Boolean);
};

const create = async (cfg, env) => {
  const tag = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const edge = `priliv${tag}`;
  const part = (type, body) => `--${edge}\r\nContent-Type: ${type}\r\n\r\n${body}\r\n`;
  const body = `${part('application/json; charset=UTF-8', JSON.stringify({ name: `priliv-data-${tag}.enc.json`, mimeType: 'application/json', appProperties: MARK }))}${part('application/json', JSON.stringify(env))}--${edge}--`;
  const made = await json(cfg, '/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${edge}` }, body });
  if (!made?.id) throw fail('Google Drive не создал файл', 'HTTP');
  return made.id;
};
const update = (cfg, id, env) => call(cfg, `/upload/drive/v3/files/${encodeURIComponent(id)}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(env) });

// Вкладки одного устройства пишут в один файл, поэтому работают по очереди
const oneTab = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('priliv-drive', fn) : fn());

/**
 * Прочитать файлы всех устройств, слить, записать свой. onFile получает id созданного файла.
 * cfg.past — соли паролей, которые сменили на этом устройстве. Содержимое таких файлов уже в state, поэтому они уходят в корзину:
 * их устройство увидит новый файл, спросит новый пароль и создаст свой заново.
 */
export const sync = (cfg, vault, state, onFile = () => {}) => oneTab(async () => {
  let current = state; let own = null; let ownState = null; const stale = [];
  for (const { id, env } of await pullAll(cfg)) {
    if (id === cfg.fileId) own = id;
    if (env?.salt !== vault.salt) {
      // Свой файл под прежним паролем: перешли на пароль другого устройства, его содержимое уже в state
      if (id === cfg.fileId) continue;
      if (cfg.past?.includes(env?.salt)) { stale.push(id); continue; }
      throw Object.assign(fail('Данные на Google Drive зашифрованы другим паролем', 'SALT'), { env });
    }
    const theirs = await open(vault, env);
    if (id === cfg.fileId) ownState = theirs;
    current = merge(current, theirs);
  }
  if (!ownState || !sameState(current, ownState)) {
    const env = await seal(vault, current);
    if (!own || !(await update(cfg, own, env))) await onFile(await create(cfg, env));
  }
  for (const id of stale) await call(cfg, `/drive/v3/files/${encodeURIComponent(id)}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' });
  return current;
});
