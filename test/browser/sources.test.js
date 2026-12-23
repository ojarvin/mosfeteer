/** A part's options from its right-click menu, in a browser: a voltage
 *  source's waveform, a dither's shape, a sum's input signs, a
 *  multiplexer's inputs; a tone's value edited in place. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';

function sources() {
  const circuit = new Circuit();
  for (const line of ['add voltage_source V1 --at 0 0', 'add current_source I1 --at 400 0', 'add dither DTH1 --at 0 400 --value "rect 0.5"',
    'add gain K1 --at 400 400 --value k', 'add signal_sum S1 --at 800 400', 'connect DTH1.out K1.in', 'connect K1.out S1.w',
    'add tone TONE1 --at 0 800 --value "A_{ripple} f_{ripple}"',
    'add mux U1 --at 1600 0', 'add input A --at 1200 -40', 'connect A.p U1.a', 'add output Y --at 2000 0', 'connect U1.y Y.p']) runCommand(circuit, line);
  return circuit.toJSON();
}

describe('source waveforms', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { sources: sources() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const rightClick = async (x, y) => {
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
  };
  const menuItems = () => h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].map((b) => b.textContent.trim())`);

  test('the menu offers a voltage source a sine, a pulse or noise, and one undo takes it back', async () => {
    await h.open('sources');
    await rightClick(0, 0);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith('Waveform')).click()`);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Waveform"] button')].find((b) => b.textContent.trim() === 'Sine').click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent('V1').waveform === 'sine')`);
    assert.ok(await h.evaluate(`!!document.querySelector('[data-ref="V1"] path[d^="M -22 0 C"]')`), 'drawn in the circle');
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.getComponent('V1').waveform)`);
    // A current source has no such menu.
    await h.key('Escape');
    await rightClick(400, 0);
    assert.ok(!(await menuItems()).some((item) => item.startsWith('Waveform')));
    await h.key('Escape');
  });

  test("a multiplexer's inputs are a choice in its options, one undo each; a wired input stays", async () => {
    await h.open('sources');
    const inputs = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent('U1').muxInputs)`);
    await rightClick(1600, 0);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith('Inputs')).click()`);
    const items = await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Inputs"] button')].map((b) => b.textContent.trim())`);
    // Seven counts, the one it has checked.
    assert.deepEqual(items, ['2✓', '3', '4', '5', '6', '7', '8']);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Inputs"] button')].find((b) => b.textContent.trim() === '4').click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent('U1').muxInputs === 4)`);
    // Drawn with its four numbered inputs, the first still wired.
    const numbers = await h.evaluate(`[...document.querySelectorAll('svg text')].map((t) => t.textContent.trim()).filter((t) => /^\\d$/.test(t))`);
    assert.deepEqual([...new Set(numbers)].sort(), ['0', '1', '2', '3']);
    assert.ok(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.netOfTerminal({ comp: 'U1', term: 'a' }).terminals.some((t) => t.comp === 'A'))`));
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent('U1').muxInputs === 2)`);
    // Other parts have no such menu.
    await rightClick(400, 0);
    assert.ok(!(await menuItems()).some((item) => item.startsWith('Inputs')));
    await h.key('Escape');
    assert.equal(await inputs(), 2);
  });

  const choose = async (submenu, item) => {
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(submenu)})).click()`);
    const items = await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label=${JSON.stringify(submenu)}] button')].map((b) => b.textContent.trim())`);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label=${JSON.stringify(submenu)}] button')].find((b) => b.textContent.trim() === ${JSON.stringify(item)}).click()`);
    return items;
  };
  const value = (ref) => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent(${JSON.stringify(ref)}).value)`);

  test("a dither's shape is a choice in the part's options; its amplitude stays", async () => {
    await rightClick(0, 400);
    // The options are a group of their own.
    const group = await h.evaluate(`[...document.querySelectorAll('.component-context-menu > .context-menu-group')].map((g) => [...g.querySelectorAll(':scope > button')].map((b) => b.firstChild.textContent.trim()))`);
    assert.ok(group.some((items) => items.join() === 'Dither shape'), JSON.stringify(group));
    const shapes = await choose('Dither shape', 'Triangular');
    assert.deepEqual(shapes, ['Rectangular✓', 'Triangular', 'Binary', 'Ternary', 'Gaussian']);
    assert.equal(await value('DTH1'), 'tri 0.5');
  });

  test("a sum's input signs are each positive or negative; a gain has none", async () => {
    await rightClick(400, 400);
    assert.ok(!(await menuItems()).some((item) => item.startsWith('Input polarity')));
    await h.key('Escape');
    await rightClick(800, 400);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith('Input polarity')).click()`);
    const inputs = await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Input polarity"] > button')].map((b) => b.firstChild.textContent)`);
    assert.deepEqual(inputs, ['n input', 's input', 'w input']);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Input polarity"] > button')].find((b) => b.firstChild.textContent === 'w input').click()`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="w input"] button')].map((b) => b.textContent.trim())`), ['Positive✓', 'Negative']);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="w input"] button')].find((b) => b.textContent.trim() === 'Negative').click()`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.getComponent('S1').negativeInputs.has('w'))`), true);
  });

  test("a tone's value is edited in a box as wide as its text, over the small circle", async () => {
    await h.key('Escape');
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(0, 800))`);
    await h.tap(p.x, p.y);
    await h.key('t');
    await h.until(`!!document.querySelector('.tf-inline-editor')`);
    const box = await h.evaluate(`(() => { const i = document.querySelector('.tf-inline-editor'); const c = document.querySelector('[data-ref="TONE1"]').getBoundingClientRect(); return { value: i.value, scroll: i.scrollWidth, client: i.clientWidth, circle: c.width }; })()`);
    assert.equal(box.value, 'A_{ripple} f_{ripple}');
    // One line, wider than the circle it sits on.
    assert.ok(box.scroll <= box.client && box.client > box.circle, JSON.stringify(box));
    await h.key('Escape');
    await h.until(`!document.querySelector('.tf-inline-editor')`);
  });

  test("a tone's phase is typed as a third number and drawn beside it", async () => {
    await h.key('Escape');
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(0, 800))`);
    // Apart from the last test's click on the same part: not a double-click.
    await h.passTime(700);
    await h.tap(p.x, p.y);
    await h.key('t');
    await h.until(`!!document.querySelector('.tf-inline-editor')`);
    await h.evaluate(`(() => { const i = document.querySelector('.tf-inline-editor'); i.value = '0.5 1/4 90°'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`!document.querySelector('.tf-inline-editor')`);
    const tone = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const c = m.editor.circuit; return { value: c.getComponent('TONE1').value, label: [...c.labels.values()].find((l) => l.owner === 'TONE1').text }; })`);
    assert.deepEqual(tone, { value: '0.5 0.25 90', label: '$\\pm 0.5\\text{ FS, }f = 0.25\\text{ }f_s\\text{, }\\varphi = 90\\degree$' });
    await h.key('z', { ctrlKey: true });
  });

  // Where a coefficient's label is after a load: it is placed again then.
  const labelPlaces = (refs) => h.evaluate(`Promise.all([${h.module('editor-state.js')}, import('/src/core/model.js')]).then(([m, model]) => {
    const c = m.editor.circuit;
    const loaded = model.Circuit.fromJSON(c.toJSON());
    const place = (circuit, ref) => { const l = [...circuit.labels.values()].find((x) => x.owner === ref && x.role === 'transfer-function'); return { anchor: l.anchorWorld(), align: l.textAlign() }; };
    return ${JSON.stringify(refs)}.map((ref) => ({ ref, rotation: c.components.get(ref).transform.rotation, now: place(c, ref), loaded: place(loaded, ref) }));
  })`);

  test("a tone turned during a drag puts its label beside it at once, as a load does", async () => {
    await h.open('sources');
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(0, 800))`);
    const q = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(0, 880))`);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.passTime(700);
    await h.mouse('mousePressed', p.x, p.y);
    for (let k = 1; k <= 4; k++) await h.mouse('mouseMoved', p.x, p.y + (q.y - p.y) * k / 4, { buttons: 1 });
    await h.key('r');
    await h.mouse('mouseReleased', q.x, q.y);
    await h.settle();
    const [tone] = await labelPlaces(['TONE1']);
    assert.equal(tone.rotation, 90);
    assert.deepEqual(tone.now, tone.loaded);
    assert.equal(tone.now.align, 'left', 'right of the part');
    await h.key('z', { ctrlKey: true });
  });

  test('parts turned together put each coefficient label beside its part at once', async () => {
    await h.open('sources');
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['DTH1', 'K1']); m.render(); })`);
    await h.key('r');
    await h.settle();
    const [gain] = await labelPlaces(['K1']);
    assert.equal(gain.rotation, 90);
    assert.deepEqual(gain.now, gain.loaded);
    await h.key('z', { ctrlKey: true });
  });
});
