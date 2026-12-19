/**
 * One IndexedDB database as promises: `run(stores, mode, action)` does
 * `action` in one transaction and resolves its result when the browser has
 * stored it. A request that `action` returns gives its result.
 */
export function browserStore(indexedDBImpl, name, stores) {
  let database = null;
  const open = () => (database ||= new Promise((resolve, reject) => {
    const request = indexedDBImpl.open(name, 1);
    request.onupgradeneeded = () => { for (const store of stores) request.result.createObjectStore(store); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error); };
  }));
  return {
    async run(names, mode, action) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(names, mode);
        let request = null;
        transaction.oncomplete = () => resolve(request?.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
        request = action(transaction) || null;
      });
    },
  };
}
