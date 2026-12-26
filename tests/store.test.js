// Локальная база: приложение должно пережить обрыв соединения с IndexedDB.
import test from 'node:test';
import assert from 'node:assert/strict';

const data = new Map();
const base = { opens: 0, last: null, failOpen: 0, abort: 0 };
const later = (fn) => setTimeout(fn);
const connect = () => {
  const d = {
    closed: false,
    close() { d.closed = true; },
    transaction() {
      if (d.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
      const t = { error: null };
      const act = (fn) => { const r = {}; later(() => { if (base.abort-- > 0) { t.error = new DOMException('Connection lost', 'UnknownError'); d.closed = true; t.onabort(); } else { r.result = fn(); t.oncomplete(); } }); return r; };
      t.objectStore = () => ({ get: (k) => act(() => data.get(k)), put: (v, k) => act(() => { data.set(k, v); }), delete: (k) => act(() => { data.delete(k); }), clear: () => act(() => data.clear()) });
      return t;
    },
  };
  return d;
};
globalThis.indexedDB = {
  open() {
    const r = {}; base.opens++;
    later(() => { if (base.failOpen-- > 0) { r.error = new Error('open'); r.onerror(); } else { r.result = base.last = connect(); r.onsuccess(); } });
    return r;
  },
};
const store = await import('../js/store.js');
const reset = () => { base.failOpen = 0; base.abort = 0; };

test('запись проходит после закрытия соединения', async () => {
  reset(); await store.write('a', 1); base.last.close();
  await store.write('a', 2); assert.equal(await store.read('a'), 2);
});
test('событие close: следующее обращение открывает базу заново', async () => {
  reset(); await store.read('a'); const n = base.opens; base.last.onclose();
  await store.write('a', 3); assert.equal(base.opens, n + 1); assert.equal(data.get('a'), 3);
});
test('обрыв посреди записи: одна повторная попытка', async () => {
  reset(); base.abort = 1;
  await store.write('a', 4); assert.equal(data.get('a'), 4);
});
test('база не отвечает: ошибка видна, а после восстановления запись проходит', async () => {
  reset(); base.abort = 2;
  await assert.rejects(store.write('a', 5)); assert.equal(data.get('a'), 4);
  reset(); await store.write('a', 5); assert.equal(data.get('a'), 5);
});
