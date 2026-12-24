/** Pointer gestures in a browser: a pin dragged into a wire and quick-add,
 *  a part dropped on a wire, the right press (menu, radial, zoom), the
 *  knife, hovering, and the side panel's find, replace, and check. */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, sleep, browserSkip } from './harness.js';
import { amplifier, editing } from './fixtures.js';

describe('gestures', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier(), edit: editing() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });
  const fresh = async (name, state) => {
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.inlineInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))`);
    await h.evaluate(`[...document.querySelectorAll('.floating-window:not([hidden]) .floating-window-close')].forEach((b) => b.click())`);
    await h.open(name);
    await h.key('Escape');
    await h.key('Escape');
    await h.evaluate(`window.__load(${JSON.stringify(state)})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
  };
  beforeEach(() => fresh('amp', amplifier()));

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  /** Where a point of the drawing is on the page, after what was just added
   *  is drawn: a press before that finds nothing there. */
  const at = async (x, y) => {
    await h.settle();
    return h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  };
  const drag = async (from, to, { button = 'left', modifiers = 0, steps = 6, holdMs = 0 } = {}) => {
    const a = await at(from.x, from.y);
    const b = await at(to.x, to.y);
    await h.mouse('mouseMoved', a.x, a.y, { button: 'none', buttons: 0, modifiers });
    await h.mouse('mousePressed', a.x, a.y, { button, modifiers });
    if (holdMs) await sleep(holdMs);
    for (let k = 1; k <= steps; k++) await h.mouse('mouseMoved', a.x + (b.x - a.x) * k / steps, a.y + (b.y - a.y) * k / steps, { buttons: button === 'right' ? 2 : 1, modifiers });
    await h.mouse('mouseReleased', b.x, b.y, { button, modifiers });
    await h.settle();
  };

  test('a pin dragged into space draws a wire and offers parts there; a typed name places and wires it as one step', async () => {
    const history = await ed('e.history.length');
    await drag({ x: 0, y: -400 }, { x: 400, y: -400 }); // RD.a, out to the right
    await h.until(`!!document.querySelector('.radial-menu')`);
    await h.key('c');
    await h.until(`document.querySelector('.quick-add-input')?.value === 'c'`);
    await h.evaluate(`(() => { const input = document.querySelector('.quick-add-input'); input.value = 'capacitor'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.components.values()].some((c) => c.type === 'capacitor'))`);
    const cap = await ed(`[...c.components.values()].find((p) => p.type === 'capacitor').refdes`);
    const net = await ed(`c.netOfTerminal({ comp: 'RD', term: 'a' }).terminals.map((t) => t.comp).sort()`);
    assert.ok(net.includes(cap), `wired to RD.a: ${net}`);
    assert.equal(await ed('e.history.length'), history + 1, 'one undo step');
    await h.key('u');
    assert.equal(await ed(`[...c.components.values()].some((p) => p.type === 'capacitor')`), false);
  });

  test('a part placed at the end of a wire that has no route is an undo step too', async () => {
    await h.evaluate(`window.__run('add block B1 --at 800 -400')`);
    const before = await ed('[c.components.size, e.history.length]');
    await drag({ x: 0, y: -400 }, { x: 800, y: -400 }); // RD.a, into the body of the block
    await h.until(`!!document.querySelector('.radial-menu')`);
    await h.key('c');
    await h.until(`document.querySelector('.quick-add-input')?.value === 'c'`);
    await h.evaluate(`(() => { const input = document.querySelector('.quick-add-input'); input.value = 'capacitor'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.size === ${before[0] + 1})`);
    assert.equal(await ed('e.history.length'), before[1] + 1, 'one undo step');
    await h.key('u');
    assert.equal(await ed('c.components.size'), before[0]);
  });

  test('a lone part dropped onto a straight wire goes in series with it', async () => {
    // The wire from the junction to VOUT runs along y = -160 from x = 0 to 400.
    await h.evaluate(`window.__run('add resistor RS --at 200 400')`);
    // RS lies past the fitted view's edge; its label, measured on the next
    // frame, refits the view to take it in. Read RS's place after that.
    await h.settle();
    await drag({ x: 200, y: 400 }, { x: 200, y: -160 });
    const a = await ed(`c.netOfTerminal({ comp: 'RS', term: 'a' })?.terminals.map((t) => t.comp).sort()`);
    const b = await ed(`c.netOfTerminal({ comp: 'RS', term: 'b' })?.terminals.map((t) => t.comp).sort()`);
    assert.ok(a && b && a.join() !== b.join(), JSON.stringify({ a, b }));
    assert.ok([...a, ...b].includes('VOUT'), 'between the stage and VOUT');
  });

  test('a right tap on a part opens its menu on release; a hold opens the radial menu; a right drag zooms to a box', async () => {
    const p = await at(0, -320);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.gesture(async () => {
      await h.mouse('mousePressed', p.x, p.y, { button: 'right' });
      assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), true, 'not on the press');
      await h.mouse('mouseReleased', p.x, p.y, { button: 'right' });
    });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.key('Escape');
    await h.mouse('mousePressed', p.x, p.y, { button: 'right' });
    await h.runTimers(1000);
    await h.until(`document.querySelectorAll('.radial-item').length > 0`);
    await h.mouse('mouseReleased', p.x, p.y, { button: 'right' });
    await h.key('Escape');
    await h.until(`!document.querySelector('.radial-item')`);
    const before = await ed('e.view.w');
    await drag({ x: -200, y: -500 }, { x: 200, y: -100 }, { button: 'right' });
    assert.ok(await ed('e.view.w') < before * 0.8, 'zoomed into the box');
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), true, 'no menu after the zoom box');
    // Windows order: the press, the drag, the release, then the contextmenu
    // event. The event belongs to the press and opens no menu in the zoomed view.
    const from = await at(-150, -450);
    const to = await at(0, -320); // a part
    await h.evaluate(`(() => {
      const canvas = document.getElementById('canvas');
      const send = (type, p, buttons) => canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 2, buttons, view: window }));
      send('mousedown', ${JSON.stringify(from)}, 2);
      for (let k = 1; k <= 6; k++) send('mousemove', { x: ${from.x} + (${to.x} - ${from.x}) * k / 6, y: ${from.y} + (${to.y} - ${from.y}) * k / 6 }, 2);
      send('mouseup', ${JSON.stringify(to)}, 0);
    })()`);
    await h.settle();
    const end = await at(0, -320);
    await h.evaluate(`document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${end.x}, clientY: ${end.y}, button: 2 }))`);
    await h.settle();
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), true, 'no menu after the Windows-order release');
    // A contextmenu event with no right press (the menu key) opens the menu.
    await h.evaluate(`document.getElementById('canvas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${end.x}, clientY: ${end.y} }))`);
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.key('Escape');
  });

  test('the pointer on an open menu is not over the drawing: what lies under the menu is not hovered', async () => {
    const p = await at(0, -320);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    const cursor = await ed('JSON.stringify(e.cursor)');
    const box = await h.evaluate(`(() => { const r = document.querySelector('.component-context-menu').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    for (const [fx, fy] of [[0.3, 0.2], [0.6, 0.5], [0.4, 0.8]]) {
      await h.mouse('mouseMoved', box.x + box.w * fx, box.y + box.h * fy, { button: 'none', buttons: 0 });
      await h.settle();
      assert.equal(await ed('JSON.stringify(e.cursor)'), cursor, 'the drawing\'s cursor stays where the menu was opened');
    }
    await h.key('Escape');
  });

  test('the radial menu fits what is under the press: the paper, a pin, a part, a wire', async () => {
    const items = async (x, y) => {
      const p = await at(x, y);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await h.mouse('mousePressed', p.x, p.y, { button: 'right' });
      await h.runTimers(1000);
      await h.until(`document.querySelectorAll('.radial-item').length > 0`);
      const labels = await h.evaluate(`[...document.querySelectorAll('.radial-item')].map((i) => i.textContent.trim())`);
      await h.key('Escape');
      await h.mouse('mouseReleased', p.x, p.y, { button: 'right' });
      await h.settle();
      await h.key('Escape');
      return labels;
    };
    const paper = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const v = m.editor.view; return { x: Math.round((v.x + v.w * 0.9) / 40) * 40, y: Math.round((v.y + v.h * 0.85) / 40) * 40 }; })`);
    assert.deepEqual(await items(paper.x, paper.y), ['NMOS', 'Passives', 'Switches', 'Sources', 'Rails, ports', 'More', 'Macros', 'PMOS'], 'the paper: a part palette in eight places');
    const pin = await items(-120, 0); // M1's gate
    for (const label of ['Name net', 'Disconnect', 'Wire']) assert.ok(pin.some((t) => t.includes(label)), `${label} in ${pin}`);
    const wire = await items(200, -160);
    assert.ok(wire.some((t) => /Name net/.test(t)) && wire.some((t) => /Highlight/.test(t)), `${wire}`);
  });

  test('the palette groups parts by category: a dwell on Passives offers R, C, and L together', async () => {
    const paper = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const v = m.editor.view; return { x: Math.round((v.x + v.w * 0.85) / 40) * 40, y: Math.round((v.y + v.h * 0.8) / 40) * 40 }; })`);
    const ring = async (sector) => {
      const p = await at(paper.x, paper.y);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await h.mouse('mousePressed', p.x, p.y, { button: 'right' });
      await h.runTimers(1000);
      await h.until(`document.querySelectorAll('.radial-item').length === 8`);
      const angle = (sector * Math.PI) / 4;
      await h.mouse('mouseMoved', p.x + 60 * Math.sin(angle), p.y - 60 * Math.cos(angle), { button: 'right', buttons: 2 });
      await h.runTimers(1000);
      await h.until(`document.querySelector('.radial-hub')?.textContent !== 'Insert'`);
      const labels = await h.evaluate(`[...document.querySelectorAll('.radial-item .radial-label')].map((i) => i.textContent)`);
      await h.key('Escape');
      await h.mouse('mouseReleased', p.x, p.y, { button: 'right' });
      await h.settle();
      await h.key('Escape');
      return labels;
    };
    assert.deepEqual(await ring(1), ['R', 'C', 'L', 'T', 'Z', 'Diode', 'Var. R', 'Var. C', 'Var. L']);
    assert.deepEqual(await ring(2), ['Open', 'Closed', 'Chopper']);
    assert.deepEqual(await ring(6), ['Op-amp', 'Diff', 'CMFB', 'Gm', 'Gm CMFB', 'Comp.', 'Clk. comp.', 'ADC', 'DAC', 'More']);
  });

  test('a drag writes the draft one time, after the drag ends', async () => {
    await h.evaluate(`window.__run('annotation add NOTE1 Moved 400 400')`);
    const box = await ed(`c.labels.get('NOTE1').bbox()`);
    const from = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    // The draft of the new note is written before the count starts.
    await h.passTime(1000);
    await h.evaluate(`(() => {
      window.__drafts = 0;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) { if (String(key).startsWith('mosfeteer:draft:')) window.__drafts += 1; return set.call(this, key, value); };
    })()`);
    const a = await at(from.x, from.y);
    const b = await at(from.x + 200, from.y + 120);
    await h.mouse('mouseMoved', a.x, a.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', a.x, a.y);
    for (let k = 1; k <= 6; k++) {
      await h.mouse('mouseMoved', a.x + (b.x - a.x) * k / 6, a.y + (b.y - a.y) * k / 6, { buttons: 1 });
      await h.runTimers(200);
    }
    assert.equal(await ed('e.drag?.mode'), 'labelmove');
    assert.equal(await h.evaluate('window.__drafts'), 0, 'no draft during the drag');
    await h.mouse('mouseReleased', b.x, b.y);
    await h.passTime(1000);
    assert.equal(await h.evaluate('window.__drafts'), 1, 'one draft after it');
    assert.ok(await ed(`c.labels.get('NOTE1').anchor.x`) > 400);
  });

  test('a click on a part selects it without a preview copy; a drag makes one, and Esc puts the part back', async () => {
    await h.evaluate(`window.__run('add resistor RCLICK --at 800 400')`);
    // A moving part's place in the drawing is faded.
    const faded = () => h.evaluate(`[...document.querySelectorAll('#canvas [data-ref="RCLICK"]')].some((n) => n.closest('[opacity="0.34"]'))`);
    const before = await ed(`JSON.stringify(c.components.get('RCLICK').transform)`);
    const a = await at(800, 400);
    await h.mouse('mouseMoved', a.x, a.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', a.x, a.y);
    assert.deepEqual(await ed(`[e.drag?.mode, !!e.previewTransaction, e.selected]`), ['move', false, 'RCLICK']);
    await h.settle();
    assert.equal(await faded(), false, 'a press that has not moved leaves the part as it is');
    await h.mouse('mouseReleased', a.x, a.y);
    assert.deepEqual(await ed(`[e.drag, !!e.previewTransaction, e.selected]`), [null, false, 'RCLICK']);
    await h.passTime(1000);
    const b = await at(880, 480);
    await h.mouse('mousePressed', a.x, a.y);
    await h.mouse('mouseMoved', b.x, b.y, { buttons: 1 });
    assert.deepEqual(await ed(`[e.drag?.moved, !!e.previewTransaction]`), [true, true]);
    // The moving part is faded where it was.
    await h.until(`[...document.querySelectorAll('#canvas [data-ref="RCLICK"]')].some((n) => n.closest('[opacity="0.34"]'))`);
    await h.key('Escape');
    await h.mouse('mouseReleased', b.x, b.y);
    assert.deepEqual(await ed(`[e.drag, !!e.previewTransaction, JSON.stringify(c.components.get('RCLICK').transform)]`), [null, false, before]);
  });

  const main = (expression) => h.evaluate(`${h.module('main.js')}.then((m) => ${expression})`);
  const snapshot = () => main('m.snapshot()');
  const center = async (refdes) => {
    const b = await ed(`c.components.get('${refdes}').bboxWorld()`);
    return at(b.x + b.w / 2, b.y + b.h / 2);
  };
  const hover = (p) => h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
  /** Take RD in hand with the Move (`m`) or the Copy (`c`) tool. */
  const inHand = async (tool) => {
    const p = await center('RD');
    await h.tap(p.x, p.y);
    await h.key(tool);
    await h.tap(p.x, p.y);
    await hover({ x: p.x + 150, y: p.y });
    await h.settle();
    assert.equal(await ed('e.drag?.mode'), tool === 'c' ? 'copyghost' : 'move');
    return p;
  };

  test('a right press during a left drag does nothing: the drop is one undo step', async () => {
    const start = await snapshot();
    const steps = await ed('e.history.length');
    const p = await center('RD');
    await hover(p);
    await h.mouse('mousePressed', p.x, p.y);
    for (const d of [20, 60, 100]) await h.mouse('mouseMoved', p.x + d, p.y, { buttons: 1 });
    await h.mouse('mousePressed', p.x + 100, p.y, { button: 'right', buttons: 3 });
    await h.mouse('mouseReleased', p.x + 100, p.y, { button: 'right', buttons: 1 });
    assert.equal(await ed('e.drag?.mode'), 'move');
    await h.mouse('mouseReleased', p.x + 100, p.y);
    await h.settle();
    assert.equal(await ed('e.history.length'), steps + 1);
    assert.equal(await ed('!!e.previewTransaction'), false);
    assert.notEqual(await snapshot(), start);
    await h.key('u');
    assert.equal(await snapshot(), start);
  });

  for (const [tool, name] of [['m', 'Move'], ['c', 'Copy']]) {
    test(`a ${name} in hand stays through a right press; Escape puts it back, also during a pan`, async () => {
      const start = await snapshot();
      const p = await inHand(tool);
      const away = { x: p.x + 150, y: p.y };
      await h.mouse('mousePressed', away.x, away.y, { button: 'right' });
      await h.mouse('mouseReleased', away.x, away.y, { button: 'right' });
      await h.settle();
      assert.equal(await ed('e.drag?.mode'), tool === 'c' ? 'copyghost' : 'move');
      await h.mouse('mousePressed', away.x, away.y, { button: 'middle', buttons: 4 });
      await h.mouse('mouseMoved', away.x + 40, away.y, { button: 'middle', buttons: 4 });
      await h.key('Escape');
      await h.mouse('mouseReleased', away.x + 40, away.y, { button: 'middle' });
      await h.settle();
      assert.equal(await ed('e.drag'), null);
      assert.equal(await snapshot(), start);
    });

    test(`undo, redo, a delete, and a save do not see a ${name} in hand`, async () => {
      await h.evaluate(`window.__run('add resistor R7 --at 1000 0')`);
      await h.settle();
      const start = await snapshot();
      await inHand(tool);
      await h.key('u');
      await h.key('U', { shiftKey: true });
      assert.equal(await snapshot(), start, 'undo and redo');
      await inHand(tool);
      await h.key('Delete');
      await h.settle();
      assert.equal(await ed(`c.components.has('RD')`), tool === 'c');
      if (tool === 'm') await h.key('u');
      assert.equal(await snapshot(), start, 'delete');
      await h.key('Escape');
      const steps = await ed('e.history.length');
      await inHand(tool);
      await h.key('ArrowDown');
      assert.equal(await ed('e.history.length'), steps, 'an arrow key moves the ghost alone');
      assert.equal(await ed('!!e.drag'), true);
      await h.evaluate(`${h.module('document-session.js')}.then((m) => { m.saveCircuit(); })`);
      await h.settle();
      assert.equal(await ed('e.drag'), null);
      const parts = (text) => JSON.parse(text).components;
      assert.deepEqual(parts(await snapshot()), parts(start), 'save');
    });

    test(`the draft of a page that goes away has no ${name} in hand; another design opens with no question`, async () => {
      assert.equal(await h.evaluate(`${h.module('document-session.js')}.then((m) => { m.adoptMeasuredBaseline(); return m.hasUnsavedChanges(); })`), false);
      const count = await ed('c.components.size');
      const at = await ed(`c.components.get('RD').transform`);
      const p = await inHand(tool);
      await hover({ x: p.x + 200, y: p.y });
      const draft = await h.evaluate(`${h.module('document-session.js')}.then((m) => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; return Object.entries({ ...localStorage, ...sessionStorage }).filter(([key]) => key.startsWith('mosfeteer:draft:')).map(([, text]) => JSON.parse(text).state.components); })`);
      assert.equal(draft.length, 1);
      assert.equal(draft[0].length, count);
      assert.deepEqual(draft[0].find((part) => part.refdes === 'RD').transform, at);
      assert.equal(await ed('!!e.drag'), true, 'the page can come back with it still in hand');
      await h.evaluate(`${h.module('document-session.js')}.then((m) => { void m.requestDocumentAction('Opening "x"', () => { window.__ran = true; }); })`);
      await h.settle();
      const asked = await h.evaluate(`(() => { const dialog = document.getElementById('switch-dialog'); const open = dialog.open; if (open) dialog.close(); return open; })()`);
      assert.equal(asked, false);
      assert.equal(await h.evaluate('window.__ran'), true);
    });
  }

  test('Escape during a drag of a box corner, a line end, or a text puts it back', async () => {
    const cases = {
      B1: [`{ kind: 'box', id: 'B1', x: 800, y: 0, end: { x: 1200, y: 200 }, text: '' }`, () => at(1200, 200)],
      L1: [`{ kind: 'line', id: 'L1', x: 800, y: 0, end: { x: 1200, y: 0 }, text: '' }`, () => at(1200, 0)],
      N1: [`{ kind: 'label', id: 'N1', x: 800, y: 0, text: 'Hello' }`, async () => { const b = await ed(`c.labels.get('N1').bbox()`); return at(b.x + b.w / 2, b.y + b.h / 2); }],
    };
    for (const [id, [label, place]] of Object.entries(cases)) {
      await fresh('amp', amplifier());
      await h.passTime(1000);
      await ed(`(c.addLabel(${label}), 1)`);
      await main(`(m.markModelChanged(), m.setSelection([]), m.setLabelSelection(['${id}'], undefined, true), m.render(), 1)`);
      await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
      const start = await snapshot();
      const steps = await ed('e.history.length');
      const p = await place();
      await hover(p);
      await h.mouse('mousePressed', p.x, p.y);
      for (const d of [20, 50, 80]) await h.mouse('mouseMoved', p.x + d, p.y + d, { buttons: 1 });
      assert.notEqual(await snapshot(), start, `${id} moves`);
      await h.key('Escape');
      await h.mouse('mouseReleased', p.x + 80, p.y + 80);
      await h.settle();
      assert.equal(await snapshot(), start, `${id} is back`);
      assert.equal(await ed('e.history.length'), steps);
    }
  });

  test('a canceled copy and a click on a block handle keep the save history and the windows', async () => {
    await h.evaluate(`window.__run('add block BL1 --at 1200 0')`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    const kept = () => ed('({ history: c.history, windows: c.windows })');
    await ed(`(c.history = [{ id: 'x1' }], c.windows = { beats: { x: 1 } }, 1)`);
    const own = await kept();
    await inHand('c');
    await h.key('Escape');
    await h.key('Escape');
    assert.deepEqual(await kept(), own);
    const p = await center('BL1');
    await h.tap(p.x, p.y);
    await h.settle();
    const q = await h.evaluate(`(() => { const r = document.querySelector('[data-resize-handle]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.passTime(1000);
    await h.tap(q.x, q.y);
    await h.settle();
    assert.deepEqual(await kept(), own);
  });

  test('a zoom box fits clear of an open window, as F does', async () => {
    await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden])')`);
    await drag({ x: -200, y: -500 }, { x: 200, y: -100 }, { button: 'right' });
    await h.passTime(2000);
    await h.settle();
    const clear = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => {
      const win = document.querySelector('.notes-window').getBoundingClientRect();
      const a = m.worldToClient(-200, -500);
      const b = m.worldToClient(200, -100);
      return b.x <= win.left || a.x >= win.right || b.y <= win.top || a.y >= win.bottom;
    })`);
    assert.equal(clear, true);
    await h.key('N', { shiftKey: true });
  });

  test('a click on a wire, a supply, or a label leaves the focus on the drawing, and Space then adds wire stubs', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('add resistor RSPACE --at 1200 -400')`);
    await h.key('f');
    await h.settle();
    const click = async (selector) => {
      const p = await h.evaluate(`(() => { const r = document.querySelector('#canvas ${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await h.passTime(1000);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await h.mouse('mousePressed', p.x, p.y);
      await h.mouse('mouseReleased', p.x, p.y);
      await h.settle();
      return h.evaluate(`document.activeElement?.id`);
    };
    // Each of these objects took the focus from the press: Space then selected it.
    for (const selector of ['path[data-net-id][tabindex]', 'g[data-ref="VDD"][tabindex]', 'g[data-label-id][tabindex]']) {
      assert.equal(await click(selector), 'canvas', selector);
    }
    await click('g[data-ref="RSPACE"][tabindex]');
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 });
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.circuit.netOfTerminal({ comp: 'RSPACE', term: 'a' }) && !!m.editor.circuit.netOfTerminal({ comp: 'RSPACE', term: 'b' }))`);
  });

  test('a Ctrl-drag copies a part and leaves the clipboard as it was', async () => {
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['VIN']); m.copySelection?.(); })`);
    const clipboard = await ed('JSON.stringify(e.clipboard)');
    const parts = await ed('c.components.size');
    await drag({ x: 0, y: -320 }, { x: 600, y: -320 }, { modifiers: 2 });
    assert.equal(await ed('c.components.size'), parts + 1);
    assert.equal(await ed('JSON.stringify(e.clipboard)'), clipboard);
  });

  test('a short between two named nets asks which name to keep; a script records it for the check instead', async () => {
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.renameNet(m.editor.circuit.netOfTerminal({ comp: 'VIN', term: 'p' }), 'A'); m.editor.circuit.renameNet(m.editor.circuit.netOfTerminal({ comp: 'VOUT', term: 'p' }), 'B'); })`);
    await h.key('w');
    const a = await at(-200, 0);
    await h.mouse('mouseMoved', a.x, a.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', a.x, a.y);
    await h.mouse('mouseReleased', a.x, a.y);
    // Up, then along to the wire to VOUT, and Enter joins it there.
    for (const [x, y] of [[-200, -160], [200, -160]]) {
      const b = await at(x, y);
      await h.mouse('mouseMoved', b.x, b.y, { button: 'none', buttons: 0 });
      await h.mouse('mousePressed', b.x, b.y);
      await h.mouse('mouseReleased', b.x, b.y);
      await h.settle();
    }
    // Enter asks at once; Escape in the same task, before the menu has had a
    // frame to open, still cancels it, and the short is undone.
    const asked = await h.evaluate(`${h.module('editor-state.js')}.then((m) => {
      const canvas = document.getElementById('canvas');
      canvas.focus();
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      const names = m.editor.pendingNetNameChoice?.names || [];
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return names;
    })`);
    assert.ok(asked.includes('A') && asked.includes('B'), JSON.stringify(asked));
    await h.settle();
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.pendingNetNameChoice)`), null);
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), true, 'the menu never stays open');
    // (A port alone on its net carries the net's name: VIN is A now, VOUT B.)
    assert.notEqual(await ed(`c.netOfTerminal({ comp: 'A', term: 'p' }).id`), await ed(`c.netOfTerminal({ comp: 'B', term: 'p' }).id`));
    // The same short from a script keeps one name and notes the other.
    await fresh('amp', amplifier());
    const warnings = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const c = m.editor.circuit; c.renameNet(c.netOfTerminal({ comp: 'VIN', term: 'p' }), 'A'); c.renameNet(c.netOfTerminal({ comp: 'VOUT', term: 'p' }), 'B'); window.__run('connect A.p B.p'); return c.netNameWarnings.length; })`);
    assert.equal(await h.evaluate(`!!document.querySelector('dialog[open]')`), false, 'no prompt');
    assert.ok(warnings > 0);
  });

  test('a tool picked on the rail with the pointer hands the keyboard back to the drawing; the wire shapes are in its flyout', async () => {
    await h.evaluate(`(() => { const b = document.getElementById('btn-mode-move'); b.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); })()`);
    assert.equal(await h.evaluate(`document.activeElement?.id`), 'canvas');
    assert.equal(await h.evaluate(`document.getElementById('btn-mode-wire').getAttribute('aria-controls')`), 'wire-flyout');
    assert.ok(await h.evaluate(`!!document.getElementById('wire-flyout')`));
    await h.key('Escape');
  });

  test("hovering a wire lights its net's row; hovering a part's body lights the part's row", async () => {
    // A busy machine can draw the panel, or fit the view, after the pointer
    // is there: the pointer then comes from paper to the place again.
    const hover = async (x, y, read, lit) => {
      let rows;
      for (let i = 0; i < 5; i += 1) {
        for (const to of [[600, -480], [x, y]]) {
          const p = await at(...to);
          await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
        }
        await h.settle();
        rows = await h.evaluate(`[...document.querySelectorAll('#side-panel .row.hover')].map((r) => ${read}).filter(Boolean)`);
        if (lit(rows)) break;
      }
      return rows;
    };
    const nets = await hover(200, -160, 'r.textContent', (rows) => rows.length > 0);
    assert.ok(nets.some((t) => /VOUT/.test(t)), `${nets}`);
    assert.deepEqual(await hover(0, -320, 'r.dataset.refdes', (rows) => rows.length > 0), ['RD']);
  });

  test('the knife deletes whatever it cuts: a part, a wire, a note -- each stroke one undo step', async () => {
    await fresh('edit', editing());
    await h.key('Delete');
    const count = () => ed('({ parts: c.components.size, wires: [...c.nets.values()].reduce((n, net) => n + net.paths().length, 0), note: [...c.labels.values()].some((l) => l.text === "note") })');
    const before = await count();
    // Down through R3's body (x = 1000), then through the OUT wire (x = 800), then across the note.
    await drag({ x: 1000, y: -240 }, { x: 1000, y: 240 }, { modifiers: 8 });
    assert.equal((await count()).parts, before.parts - 1, 'the part');
    await drag({ x: 840, y: -240 }, { x: 840, y: 240 }, { modifiers: 8 });
    assert.ok((await count()).wires < before.wires, 'the wire');
    await drag({ x: -10, y: -60 }, { x: 10, y: 60 }, { modifiers: 8 });
    assert.equal((await count()).note, false, 'the note');
    await h.key('Escape');
    for (let k = 0; k < 3; k++) await h.key('u');
    assert.deepEqual(await count(), before, 'three strokes, three undo steps');
  });

  test('find lists matching label text; Ctrl+H replaces it in one undo step; Escape ends both', async () => {
    await h.key('f', { ctrlKey: true });
    await h.until(`document.activeElement?.id === 'panel-filter'`);
    await h.evaluate(`(() => { const f = document.getElementById('panel-filter'); f.value = 'VOUT'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await h.settle();
    assert.ok(await h.evaluate(`document.querySelectorAll('#text-matches-list .row').length`) > 0);
    await h.evaluate(`document.getElementById('panel-filter').dispatchEvent(new KeyboardEvent('keydown', { key: 'h', ctrlKey: true, bubbles: true }))`);
    await h.until(`!document.getElementById('panel-replace').hidden`);
    await h.evaluate(`(() => { const r = document.getElementById('panel-replace-input'); r.value = 'OUTPUT'; r.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const history = await ed('e.history.length');
    await h.click('#panel-replace-all');
    await h.settle();
    assert.equal(await ed(`c.components.has('OUTPUT')`), true, 'renamed through the model');
    assert.equal(await ed('e.history.length'), history + 1);
    await h.evaluate(`document.getElementById('panel-replace-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    assert.deepEqual(await h.evaluate(`[document.getElementById('panel-filter').value, document.getElementById('panel-replace-input').value]`), ['', '']);
    await h.key('u');
  });

  test('the status chip runs a check when there is none, and shows the report when there is', async () => {
    assert.equal(await h.evaluate(`!!document.querySelector('header.toolbar #btn-check')`), false, 'not in the toolbar');
    await h.click('#status-check');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.lastCheckReport)`);
    await h.evaluate(`document.body.classList.add('side-panel-collapsed')`);
    await h.click('#status-check');
    await h.settle();
    assert.equal(await h.evaluate(`!!document.getElementById('check-summary').offsetParent`), true, 'the report, in the panel');
  });

  test('Ctrl+F brings a hidden panel back to find in it', async () => {
    await h.key('P', { shiftKey: true });
    await h.settle();
    await h.key('f', { ctrlKey: true });
    await h.until(`document.activeElement?.id === 'panel-filter' && !!document.getElementById('panel-filter').offsetParent`);
    await h.key('Escape');
  });
});
