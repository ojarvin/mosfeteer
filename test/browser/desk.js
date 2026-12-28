/** The Atlas in the browser tests: its state, and opening and closing it. */

/** What the Atlas shows now (atlasSnapshot, atlas.js), or null when closed. */
export const snapshot = (h) => h.evaluate(`${h.module('atlas.js')}.then((m) => m.atlasSnapshot())`);

/** Wait for `test`, an expression of the snapshot `s`. */
export const deskUntil = (h, test, ms) => h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return ${test}; })`, ms);

/** Wait until the Atlas is open and nothing in it moves or loads. */
export const deskReady = (h, test = 'true', ms = 10000) => deskUntil(h, `!!s && !s.busy && ${test}`, ms);

export const deskClosed = (h, ms = 10000) => deskUntil(h, '!s', ms);

export async function openDesk(h, test = 's.tiles.length > 0', ms) {
  if (!await snapshot(h)) await h.click('#app-mark');
  await deskReady(h, test, ms);
}

export async function closeDesk(h) {
  if (await snapshot(h)) await h.click('#app-mark');
  await deskClosed(h);
}
