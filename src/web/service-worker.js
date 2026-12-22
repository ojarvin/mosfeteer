/**
 * Opens the web version without a network. The build
 * (scripts/build_browser_only.mjs) writes VERSION and FILES above this text:
 * the files of one version, each with a hash of its contents in its address.
 * The page opens from the store immediately. The browser asks the host for a new
 * version of this file at each start, and the new files go into a store of
 * their own. The page then offers the new version (web-app.js).
 */

const PREFIX = 'mosfeteer-';
const STORE = `${PREFIX}${VERSION}`;
self.addEventListener('install', (ev) => {
  ev.waitUntil((async () => {
    const store = await caches.open(STORE);
    // A file with the same contents has the same address: a version before
    // this one can have it already (the fonts), and it is not downloaded again.
    await Promise.all(FILES.map(async (file) => {
      const before = /\?v=/.test(file) ? await caches.match(file) : null;
      if (before) await store.put(file, before);
      else await store.add(new Request(file, { cache: 'no-cache' }));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil((async () => {
    // A page of the version before this one can still ask for its files: the
    // newest old store stays. The names come in the order of their creation.
    const old = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== STORE);
    for (const name of old.slice(0, -1)) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function page(request) {
  return await (await caches.open(STORE)).match(FILES[0]) || fetch(request);
}

/** A file of this version, or of the version of a page that is still open. */
async function file(request) {
  return await (await caches.open(STORE)).match(request) || await caches.match(request) || fetch(request);
}

self.addEventListener('fetch', (ev) => {
  const { request } = ev;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  ev.respondWith(request.mode === 'navigate' ? page(request) : file(request));
});
