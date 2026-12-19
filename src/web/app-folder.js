/**
 * The designs folder of a browser that cannot write to a folder on the disk
 * (Safari on an iPad, Firefox): files that the browser keeps for this site,
 * in IndexedDB. It has the shape of the File System Access API's directory
 * handle, as far as persistence.js uses one, so the workspace, Save, rename,
 * delete, and the Atlas work in it as in a folder on the disk.
 */

import { browserStore } from './browser-store.js';

const DATABASE = 'mosfeteer-designs';
const FILES = 'files'; // name -> { name, lastModified, size }
const TEXTS = 'texts'; // name -> the contents: a list does not read them
/** The folder's name in the document list and in each document's path. */
const APP_FOLDER_NAME = 'My designs';

const notFound = (name) => Object.assign(new Error(`"${name}" was not found`), { name: 'NotFoundError' });

/** A full storage in plain words; any other error as it is. */
function storageError(error) {
  if (error?.name !== 'QuotaExceededError') return error;
  return Object.assign(new Error('the browser has no more space for designs. Delete designs that you do not need, then save again'), { code: 'full' });
}

/** The storage as `{ all, info, text, write, remove }`. */
function indexedDbFiles(indexedDBImpl) {
  const store = browserStore(indexedDBImpl, DATABASE, [FILES, TEXTS]);
  return {
    all: () => store.run([FILES], 'readonly', (t) => t.objectStore(FILES).getAll()),
    info: (name) => store.run([FILES], 'readonly', (t) => t.objectStore(FILES).get(name)),
    text: (name) => store.run([TEXTS], 'readonly', (t) => t.objectStore(TEXTS).get(name)),
    write: (name, text) => store.run([FILES, TEXTS], 'readwrite', (t) => {
      const files = t.objectStore(FILES);
      const before = files.get(name);
      before.onsuccess = () => {
        // Each write has a later time than the one before: the time is the
        // file's revision, also for two windows in one millisecond.
        const lastModified = Math.max(Date.now(), (before.result?.lastModified || 0) + 1);
        files.put({ name, lastModified, size: text.length }, name);
        t.objectStore(TEXTS).put(text, name);
      };
    }),
    remove: (name) => store.run([FILES, TEXTS], 'readwrite', (t) => {
      t.objectStore(FILES).delete(name);
      t.objectStore(TEXTS).delete(name);
    }),
  };
}

/**
 * The folder, as a directory handle. `files` is the storage (tests give one
 * of their own). `persist()` asks the browser to keep the site's data; it is
 * called after the first write of a page.
 */
export function appFolder({
  indexedDB = globalThis.indexedDB,
  files = indexedDbFiles(indexedDB),
  persist = () => globalThis.navigator?.storage?.persist?.(),
} = {}) {
  let asked = false;

  async function write(name, text) {
    try {
      await files.write(name, text);
    } catch (error) {
      throw storageError(error);
    }
    if (asked) return;
    asked = true;
    try { await persist(); } catch { /* the browser decides by itself */ }
  }

  const fileHandle = (name) => ({
    kind: 'file',
    name,
    async getFile() {
      const info = await files.info(name);
      if (!info) throw notFound(name);
      return {
        ...info,
        async text() {
          const text = await files.text(name);
          if (text === undefined) throw notFound(name);
          return text;
        },
      };
    },
    async createWritable() {
      let text = '';
      return {
        write: async (contents) => { text += contents; },
        close: () => write(name, text),
      };
    },
  });

  return {
    kind: 'directory',
    name: APP_FOLDER_NAME,
    async* values() {
      for (const { name } of await files.all()) yield fileHandle(name);
    },
    async getFileHandle(name, { create = false } = {}) {
      // A new file is first seen when it has contents.
      if (!create && !await files.info(name)) throw notFound(name);
      return fileHandle(name);
    },
    removeEntry: (name) => files.remove(name),
  };
}
