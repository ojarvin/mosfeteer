/**
 * Opens the web version without a network. The build
 * (scripts/build_browser_only.mjs) writes VERSION and FILES above this text:
 * the files of one version, each with a hash of its contents in its address.
 * The page comes from the host when there is a network, so a new version
 * shows at the next start, and from the store when there is none.
 */

const PREFIX = 'mosfeteer-';
const STORE = `${PREFIX}${VERSION}`;
/** How long the host has to answer before the stored page opens. */
const ANSWER_MS = 3000;

self.addEventListener('install', (ev) => {
  ev.waitUntil((async () => {
    await (await caches.open(STORE)).addAll(FILES);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil((async () => {
    // A page that is open has loaded all of its files: the old ones can go.
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== STORE) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function page(request) {
  const stored = await (await caches.open(STORE)).match(FILES[0]);
  const answer = fetch(request.url, { cache: 'no-cache' }).then((response) => (response.ok ? response : null), () => null);
  const late = new Promise((resolve) => { setTimeout(resolve, ANSWER_MS, null); });
  return (stored ? await Promise.race([answer, late]) : await answer) || stored || Response.error();
}

self.addEventListener('fetch', (ev) => {
  const { request } = ev;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  ev.respondWith(request.mode === 'navigate' ? page(request) : caches.match(request).then((stored) => stored || fetch(request)));
});
