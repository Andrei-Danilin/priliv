// Локальное хранилище: IndexedDB, одна таблица ключ-значение.
let dbp;
const forget = (p, d) => { if (dbp === p) dbp = undefined; d?.close(); };
const db = () => {
  if (dbp) return dbp;
  const p = new Promise((ok, fail) => {
    const r = indexedDB.open('priliv', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => {
      const d = r.result;
      d.onclose = () => forget(p); // браузер сам закрыл соединение
      d.onversionchange = () => forget(p, d);
      ok(d);
    };
    r.onerror = () => { forget(p); fail(r.error); };
  });
  dbp = p;
  return p;
};
const attempt = async (mode, fn) => {
  const p = db();
  const d = await p;
  try {
    return await new Promise((ok, fail) => {
      const t = d.transaction('kv', mode);
      const r = fn(t.objectStore('kv'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => fail(t.error ?? new Error('Запись прервана'));
    });
  } catch (e) { forget(p, d); throw e; }
};
/** Соединение может оборваться в любой момент, поэтому один раз повторяем на новом. */
const run = (mode, fn) => attempt(mode, fn).catch(() => attempt(mode, fn));
export const read = (k) => run('readonly', (s) => s.get(k));
export const write = (k, v) => run('readwrite', (s) => s.put(v, k));
export const drop = (k) => run('readwrite', (s) => s.delete(k));
export const keys = () => run('readonly', (s) => s.getAllKeys());
export const wipe = () => run('readwrite', (s) => s.clear());
