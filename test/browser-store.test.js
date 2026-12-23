import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browserStore } from '../src/web/browser-store.js';

/** An IndexedDB with one store whose connections `closeAll` closes, as a
 *  tablet does for a page in the background. */
function fakeIndexedDB() {
  const values = new Map();
  const connections = [];
  const later = (fn) => queueMicrotask(fn);
  return {
    opened: () => connections.length,
    closeAll: () => { for (const connection of connections) connection.closed = true; },
    open() {
      const connection = {
        closed: false,
        createObjectStore() {},
        transaction() {
          if (connection.closed) throw new DOMException('The database connection is closing.', 'InvalidStateError');
          const transaction = {
            error: null,
            objectStore: () => ({
              put: (value, key) => { values.set(key, value); return { result: key }; },
              get: (key) => ({ result: values.get(key) }),
            }),
          };
          later(() => transaction.oncomplete());
          return transaction;
        },
      };
      connections.push(connection);
      const request = { result: connection };
      later(() => request.onsuccess());
      return request;
    },
  };
}

test('a store opens again after the browser closed its connection', async () => {
  const indexedDB = fakeIndexedDB();
  const store = browserStore(indexedDB, 'designs', ['files']);
  const put = (key, value) => store.run('files', 'readwrite', (t) => t.objectStore('files').put(value, key));
  const get = (key) => store.run('files', 'readonly', (t) => t.objectStore('files').get(key));
  await put('a', 1);
  assert.equal(await get('a'), 1);
  assert.equal(indexedDB.opened(), 1);
  indexedDB.closeAll();
  await put('a', 2);
  assert.equal(await get('a'), 2);
  assert.equal(indexedDB.opened(), 2);
});
