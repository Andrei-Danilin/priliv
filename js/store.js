// Локальное хранилище: IndexedDB, одна таблица ключ-значение.
let dbp;
const db = () => (dbp ??= new Promise((ok, fail) => {
  const r = indexedDB.open('priliv', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = undefined; fail(r.error); };
}));
const run = async (mode, fn) => {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction('kv', mode);
    const r = fn(t.objectStore('kv'));
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => fail(t.error);
  });
};
export const read = (k) => run('readonly', (s) => s.get(k));
export const write = (k, v) => run('readwrite', (s) => s.put(v, k));
export const drop = (k) => run('readwrite', (s) => s.delete(k));
export const wipe = () => run('readwrite', (s) => s.clear());
