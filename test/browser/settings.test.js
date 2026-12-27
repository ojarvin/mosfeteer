/** Settings are kept: the Display toggles come back as they were left after
 *  the editor is reloaded. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('settings', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier() }, width: 1400, height: 900 });
    await h.open('amp');
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const ids = ['btn-grid', 'btn-guides', 'btn-crosshair', 'btn-net-beams'];
  const checked = () => h.evaluate(`${JSON.stringify(ids)}.map((id) => document.getElementById(id).getAttribute('aria-checked'))`);
  const shown = () => h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('net-beams.js')}]).then(([s, b]) => [s.editor.showGrid, s.editor.guidesVisible, s.editor.crosshairVisible, b.netBeamsShown()])`);

  test('each Settings item says what it does in one sentence when hovered', async () => {
    await h.click('#btn-settings');
    const items = await h.evaluate(`[...document.querySelectorAll('#settings-menu [role^="menuitem"]')].filter((el) => !el.hidden).map((el) => [el.textContent.trim(), el.title])`);
    await h.click('#btn-settings');
    assert.ok(items.length >= 18, String(items.length));
    for (const [name, title] of items) assert.match(title, /^[A-Z][^.;:]*\.$/, name);
  });

  test('the Display toggles are kept after a reload', async () => {
    assert.deepEqual(await shown(), [true, true, false, true]);
    for (const id of ids) await h.click(`#${id}`);
    assert.deepEqual(await shown(), [false, false, true, false]);
    // Marked, so the wait below is for the reloaded page, not this one.
    await h.evaluate(`window.__beforeReload = true`);
    await h.send('Page.reload', {});
    await h.until(`!window.__beforeReload && typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`, 15000);
    assert.deepEqual(await shown(), [false, false, true, false]);
    assert.deepEqual(await checked(), ['false', 'false', 'true', 'false']);
  });

  test('Wire hops draws the arcs at once, keeps the design clean, and stays on after a reload', async () => {
    const arcs = () => h.evaluate(`(document.querySelector('#canvas path.wire-ink')?.getAttribute('d').match(/A /g) || []).length`);
    const draw = async () => h.evaluate(`['clear', 'add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'add resistor R3 --at 200 -200 --rot 90', 'add resistor R4 --at 200 200 --rot 90', 'connect R1.b R2.a', 'connect R3.b R4.a'].forEach((line) => window.__run(line))`);
    await draw();
    await h.settle();
    assert.equal(await arcs(), 0);
    const saved = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => JSON.stringify(m.editor.circuit.toJSON().nets))`);
    const before = await saved();
    await h.click('#btn-wire-hops');
    await h.settle();
    assert.equal(await arcs(), 1);
    assert.equal(await saved(), before);
    // The copy and the export draw through the same renderer.
    assert.ok(await h.evaluate(`${h.module('../core/render.js')}.then((r) => ${h.module('editor-state.js')}.then((m) => r.svgString(m.editor.circuit).includes(' A 16 16 ')))`));
    await h.evaluate(`window.__beforeReload = true; localStorage.getItem('mosfeteer.wireHops')`);
    await h.send('Page.reload', {});
    await h.until(`!window.__beforeReload && typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`, 15000);
    assert.equal(await h.evaluate(`document.getElementById('btn-wire-hops').getAttribute('aria-checked')`), 'true');
    await draw();
    await h.settle();
    assert.equal(await arcs(), 1);
    await h.evaluate(`${h.module('command-line-ui.js')}.then((m) => m.ACTIONS['wire-hops'](false))`);
    await h.settle();
    assert.equal(await arcs(), 0);
  });
});
