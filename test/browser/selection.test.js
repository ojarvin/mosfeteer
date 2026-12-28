/** Selecting and editing objects in a browser: stacked clicks, labels
 *  edited in place, sets dragged whole, copies, line vertices, and names. */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { editing } from './fixtures.js';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';

/** A rail from R1.b (0,80) down to R2.a (0,400), and R3 to its right with a
 *  wire from its pin a (320,240) that ends free at (160,160). */
function stubBesideRail() {
  const circuit = new Circuit();
  for (const line of ['add resistor R1 --at 0 0 --rot 90', 'add resistor R2 --at 0 480 --rot 90', 'connect R1.b R2.a', 'add resistor R3 --at 400 240']) runCommand(circuit, line);
  const path = [{ x: 320, y: 240 }, { x: 320, y: 160 }, { x: 160, y: 160 }];
  const net = circuit.createWireNet({ route: path, branches: [path] });
  net.terminals.push({ comp: 'R3', term: 'a' });
  return circuit.toJSON();
}

/** A wire along y = 0 from R1.b to R2.a, and a label whose box ends on it. */
function labelOnWire() {
  const circuit = new Circuit();
  for (const line of ['add resistor R1 --at 0 0', 'add resistor R2 --at 640 0', 'connect R1.b R2.a']) runCommand(circuit, line);
  circuit.addLabel({ text: 'note', x: 320, y: -40 });
  return circuit.toJSON();
}

/** R1 at the origin, and a free wire down through its body at x = 0. */
function wireThroughPart() {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const path = [{ x: 0, y: -200 }, { x: 0, y: 200 }];
  circuit.createWireNet({ route: path, branches: [path] });
  return circuit.toJSON();
}

/** Lines and arrows of every kind of heads, a box, a note, and a part. */
function strokes() {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0 --rot 90');
  const arrow = (y, arrowhead) => circuit.addAnnotation('arrow', { x: 200, y, end: { x: 400, y }, ...(arrowhead ? { style: { arrowhead } } : {}) }).id;
  const ids = { one: arrow(0), back: arrow(80, 'start'), both: arrow(160, 'both') };
  ids.line = circuit.addAnnotation('line', { points: [{ x: 200, y: 240 }, { x: 400, y: 240 }] }).id;
  ids.box = circuit.addAnnotation('box', { x: 520, y: 0, end: { x: 680, y: 160 } }).id;
  ids.note = circuit.addLabel({ text: 'note', x: 520, y: 280 }).id;
  return { json: circuit.toJSON(), ids };
}

describe('selection and editing', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { edit: editing() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });
  beforeEach(async () => {
    // An editor left open by a test is closed first.
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.inlineInput?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))`);
    await h.open('edit');
    await h.key('Escape');
    await h.key('Escape');
    await h.evaluate(`window.__load(${JSON.stringify(editing())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
  });

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const press = async (x, y, { modifiers = 0, to = null, detail = 1 } = {}) => {
    const p = await at(x, y);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0, modifiers });
    await h.mouse('mousePressed', p.x, p.y, { modifiers, clickCount: detail });
    if (to) {
      const q = await at(to.x, to.y);
      for (let k = 1; k <= 6; k++) await h.mouse('mouseMoved', p.x + (q.x - p.x) * k / 6, p.y + (q.y - p.y) * k / 6, { buttons: 1, modifiers });
      await h.mouse('mouseReleased', q.x, q.y, { modifiers, clickCount: detail });
    } else {
      await h.mouse('mouseReleased', p.x, p.y, { modifiers, clickCount: detail });
    }
    await h.settle();
  };
  const until = (expression) => h.until(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const selected = () => ed(`({ parts: [...e.multi].length ? [...e.multi] : (e.selected ? [e.selected] : []), labels: [...e.selLabels].map((id) => c.labels.get(id)?.text ?? id) })`);
  const noteId = () => ed(`[...c.labels.values()].find((l) => l.text === 'note').id`);

  test('Select same arrowheads picks the arrows with as many heads, either way; same line style only what draws a dashed or solid line', async () => {
    const { json, ids } = strokes();
    await h.evaluate(`window.__load(${JSON.stringify(json)})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    const menuItems = () => h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].map((b) => b.textContent.trim())`);
    const pick = async (x, y, item) => {
      const p = await at(x, y);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await h.tap(p.x, p.y, { button: 'right' });
      await h.until(`!document.querySelector('.component-context-menu').hidden`);
      if (!item) return;
      await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim() === ${JSON.stringify(item)}).click()`);
    };
    const picked = () => ed('[...e.selLabels].sort()');
    await pick(300, 0, 'Same arrowheads');
    assert.deepEqual(await picked(), [ids.one, ids.back].sort());
    await pick(300, 0, 'Same line style');
    assert.deepEqual(await picked(), [ids.one, ids.back, ids.both, ids.line].sort(), 'the dashed box, the note, and the part are left out');
    await pick(0, 0);
    const items = await menuItems();
    assert.ok(items.includes('Same color') && !items.includes('Same line style') && !items.includes('Same arrowheads'), 'a part has no line style');
    await h.key('Escape');
  });

  test('a still click on a selected object picks the next one stacked under it, and a press drags the selected one', async () => {
    // Clicks apart, as a hand makes them: two quick ones are a double-click.
    // passTime moves the page's clock past the double-click time.
    await press(0, 0);
    const first = await selected();
    await h.passTime(600);
    await press(0, 0);
    const second = await selected();
    assert.notDeepEqual(first, second, 'the second click picks the other object');
    const picked = [first, second].map((s) => (s.parts.includes('R1') ? 'R1' : s.labels.includes('note') ? 'note' : '?'));
    assert.deepEqual(picked.sort(), ['R1', 'note']);
    await h.passTime(600);
    await press(0, 0);
    assert.deepEqual(await selected(), first, 'and round again');
    // Pressed again and dragged, the selected object moves, the other stays.
    await h.passTime(600);
    const r1 = await ed(`c.components.get('R1').transform.y`);
    const note = await ed(`c.labels.get(${JSON.stringify(await noteId())}).anchorWorld().y`);
    await press(0, 0, { to: { x: 0, y: 160 } });
    const moved = { r1: await ed(`c.components.get('R1').transform.y`) - r1, note: await ed(`c.labels.get(${JSON.stringify(await noteId())}).anchorWorld().y`) - note };
    assert.deepEqual(Object.values(moved).sort((a, b) => a - b), [0, 160], JSON.stringify(moved));
  });

  test("a click on a wire along a label's box picks the wire; a click on the text picks the label", async () => {
    await h.evaluate(`window.__load(${JSON.stringify(labelOnWire())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    const id = await noteId();
    assert.equal(await ed(`(() => { const r = c.labels.get(${JSON.stringify(id)}).bbox(); return r.y + r.h; })()`), 0, 'the box ends on the wire');
    await press(300, 2);
    assert.deepEqual(await selected(), { parts: [], labels: [] });
    assert.ok(await ed('!!e.selectedWire || e.selectedWires.size > 0'), 'the wire is picked');
    await h.passTime(600);
    await press(320, -30);
    assert.deepEqual((await selected()).labels, ['note']);
    // A right click there opens the wire's menu, and a double-click edits no label.
    const p = await at(300, 2);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    assert.deepEqual((await selected()).labels, [], 'the menu is the wire\'s');
    await h.key('Escape');
    await h.passTime(600);
    await press(300, 2, { detail: 2 });
    assert.equal(await h.evaluate(`!!document.querySelector('.label-inline-editor')`), false);
  });

  test('a click and a right click pick the same object: a wire through a part\'s body before the part', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(wireThroughPart())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    await press(0, 20);
    assert.ok(await ed('!!e.selectedWire || e.selectedWires.size > 0'), 'the click picks the wire');
    assert.deepEqual((await selected()).parts, []);
    await h.key('Escape');
    await h.passTime(600);
    const p = await at(0, 20);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    assert.ok(await ed('e.selectedNets.size === 1'), 'the menu is the wire\'s net');
    assert.deepEqual((await selected()).parts, []);
    await h.key('Escape');
  });

  test("the inline editor covers the label's text, stays on it when zoomed, and never scrolls the page", async () => {
    const id = await noteId();
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection([${JSON.stringify(id)}]); m.render(); })`);
    // Where the text is drawn (hidden while it is edited), from its own box.
    const textAt = () => h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('canvas-view.js')}]).then(([s, v]) => { const ink = s.editor.circuit.labels.get(${JSON.stringify(id)}).inkRect(); const a = v.worldToClient(ink.x, ink.y); const b = v.worldToClient(ink.x + ink.w, ink.y + ink.h); return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, h: b.y - a.y }; })`);
    await h.key('t');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.inlineInput)`);
    const over = async () => {
      const o = await h.evaluate(`${h.module('editor-state.js')}.then((m) => {
        const input = m.editor.inlineInput.getBoundingClientRect();
        return { input: { x: input.x + input.width / 2, y: input.y + input.height / 2, h: input.height }, position: getComputedStyle(m.editor.inlineInput).position, scroll: [window.scrollX, window.scrollY] };
      })`);
      return { ...o, text: await textAt() };
    };
    const check = (o, when) => {
      assert.equal(o.position, 'fixed', when);
      assert.deepEqual(o.scroll, [0, 0], when);
      assert.ok(o.text, 'the label is drawn');
      assert.ok(Math.abs(o.input.y - o.text.y) <= Math.max(6, o.text.h / 2), `${when}: ${JSON.stringify(o)}`);
      assert.ok(o.input.h <= o.text.h * 3, `${when}: as tall as its text, not its grid box: ${JSON.stringify(o)}`);
    };
    check(await over(), 'opened');
    await h.evaluate(`(() => { const c = document.getElementById('canvas'); const r = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, ctrlKey: true, clientX: r.x + r.width / 3, clientY: r.y + r.height / 3, bubbles: true, cancelable: true })); })()`);
    await h.settle();
    check(await over(), 'zoomed');
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.inlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))`);
  });

  test('a set dragged whole keeps its net label on its side', async () => {
    const label = () => ed(`(() => { const l = [...c.labels.values()].find((l) => l.text === 'OUT'); return { side: l.netSide, x: l.anchorWorld().x, y: l.anchorWorld().y }; })()`);
    const before = await label();
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.selectAll(); m.render(); })`);
    await h.key('m');
    await press(600, 0, { to: { x: 600, y: 240 } });
    await h.key('Escape');
    const after = await label();
    assert.equal(after.side, before.side);
    assert.equal(after.y - before.y, 240, JSON.stringify({ before, after }));
  });

  test('a drag of all the parts carries their wires as drawn, with no new route', async () => {
    const wire = () => ed(`c.netOfTerminal({ comp: 'R2', term: 'b' }).paths()`);
    const before = await wire();
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.selectAll(); m.render(); })`);
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => {
      const model = Object.getPrototypeOf(m.editor.circuit);
      const { rerouteNet } = model;
      window.__routes = 0;
      model.rerouteNet = function (...args) { window.__routes += 1; return rerouteNet.apply(this, args); };
      window.__unspy = () => { model.rerouteNet = rerouteNet; };
    })`);
    await press(600, 0, { to: { x: 720, y: 240 } });
    assert.equal(await h.evaluate('window.__unspy() ?? window.__routes'), 0);
    const [dx, dy] = await ed(`[c.components.get('R2').transform.x - 600, c.components.get('R2').transform.y]`);
    assert.ok(dx > 0 && dy > 0);
    assert.deepEqual(await wire(), before.map((path) => path.map((p) => ({ x: p.x + dx, y: p.y + dy }))));
  });

  test('a pair of parts dragged across a part that stays takes its wire around that part', async () => {
    const circuit = new Circuit();
    for (const line of ['add resistor R1 --at 0 0', 'add resistor R2 --at 800 0', 'connect R1.b R2.a', 'add resistor R3 --at 400 400']) runCommand(circuit, line);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['R1', 'R2']); m.render(); })`);
    await press(0, 0, { to: { x: 0, y: 400 } });
    assert.equal(await ed(`c.components.get('R2').transform.y`), 400);
    const clear = await ed(`(() => { const b = c.components.get('R3').bboxWorld(); return c.netOfTerminal('R1.b').paths().every((path) => path.slice(1).every((q, i) => { const p = path[i];
      return Math.max(p.x, q.x) <= b.x || Math.min(p.x, q.x) >= b.x + b.w || Math.max(p.y, q.y) <= b.y || Math.min(p.y, q.y) >= b.y + b.h; })); })()`);
    assert.ok(clear, 'the wire keeps clear of R3');
  });

  test('the side panel keeps its rows during a drag of a label, and follows the drop', async () => {
    const id = await noteId();
    const box = await ed(`c.labels.get('${id}').bbox()`);
    await h.evaluate(`window.__row = document.querySelector('#components-list .row')`);
    const p = await at(box.x + box.w / 2, box.y + box.h / 2);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', p.x, p.y);
    for (let k = 1; k <= 6; k += 1) await h.mouse('mouseMoved', p.x, p.y - 20 * k, { buttons: 1 });
    await h.settle();
    assert.notEqual(await ed(`c.labels.get('${id}').anchor.y`), 0, 'the label moves');
    assert.ok(await h.evaluate('window.__row.isConnected'), 'the rows are not built again');
    await h.mouse('mouseReleased', p.x, p.y - 120);
    await h.settle();
    const { y } = await ed(`c.labels.get('${id}').anchor`);
    assert.match(await h.evaluate(`document.getElementById('detail').textContent`), new RegExp(`Anchor0, ${y}`));
  });

  test('Ctrl on a line drags a copy of it; a Ctrl-click without a drag toggles it in the selection', async () => {
    const lines = () => ed(`[...c.labels.values()].filter((l) => l.kind === 'line').length`);
    await press(100, 400, { modifiers: 2, to: { x: 100, y: 800 } });
    assert.equal(await lines(), 2, 'a copy');
    await h.key('u');
    assert.equal(await lines(), 1);
    await press(100, 400, { modifiers: 2 });
    const id = await ed(`[...c.labels.values()].find((l) => l.kind === 'line').id`);
    assert.ok(await ed(`e.selLabels.has(${JSON.stringify(id)})`), 'toggled in');
    await press(100, 400, { modifiers: 2 });
    assert.equal(await ed(`e.selLabels.has(${JSON.stringify(id)})`), false, 'and out');
  });

  test('Ctrl/Cmd takes objects out of the selection: a click toggles one, a box takes out what it holds', async () => {
    const circuit = new Circuit();
    for (const line of ['add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'add resistor R3 --at 800 0', 'connect R2.b R3.a', 'annotation add note 400 400']) runCommand(circuit, line);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const state = () => ed(`({ parts: [...e.multi].sort(), labels: [...e.selLabels].map((id) => c.labels.get(id).text).sort(), wires: e.selectedWires.size, nets: e.selectedNets.size })`);
    const corners = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => { const r = document.getElementById('canvas').getBoundingClientRect(); return [m.clientToWorld(r.left + 8, r.top + 8), m.clientToWorld(r.right - 8, r.bottom - 8)]; })`);
    const all = async () => {
      await press(corners[0].x, corners[0].y, { to: corners[1] });
      assert.deepEqual(await state(), { parts: ['R1', 'R2', 'R3'], labels: ['R_{1}', 'R_{2}', 'R_{3}', 'note'], wires: 1, nets: 1 });
    };
    const ctrl = 2;
    await all();
    // A part goes with its own name; the rest stays.
    await press(400, 0, { modifiers: ctrl });
    assert.deepEqual(await state(), { parts: ['R1', 'R3'], labels: ['R_{1}', 'R_{3}', 'note'], wires: 1, nets: 1 });
    await h.passTime(600);
    await press(400, 0, { modifiers: ctrl });
    assert.deepEqual((await state()).parts, ['R1', 'R2', 'R3'], 'and comes back');
    // A wire goes on its own, and its net is no longer selected whole.
    await press(600, 0, { modifiers: ctrl });
    assert.deepEqual(await state(), { parts: ['R1', 'R2', 'R3'], labels: ['R_{1}', 'R_{3}', 'note'], wires: 0, nets: 0 });
    await press(400, 400, { modifiers: ctrl });
    assert.deepEqual((await state()).labels, ['R_{1}', 'R_{3}']);
    // A Ctrl box takes out what it holds and keeps the rest.
    await all();
    await press(corners[0].x, corners[0].y, { modifiers: ctrl, to: { x: 200, y: 160 } });
    assert.deepEqual(await state(), { parts: ['R2', 'R3'], labels: ['R_{2}', 'R_{3}', 'note'], wires: 1, nets: 1 });
    await press(corners[0].x, corners[0].y, { modifiers: ctrl, to: { x: corners[1].x, y: 160 } });
    assert.deepEqual(await state(), { parts: [], labels: ['note'], wires: 0, nets: 0 });
  });

  test("a box catching only some of a line's vertices picks them; they drag together and go with Delete", async () => {
    const points = () => ed(`[...c.labels.values()].find((l) => l.kind === 'line').points.map((p) => p.x + ',' + p.y)`);
    // Only the picked corner moves; the others stay.
    // A box around the corner at (200, 400) alone.
    await press(160, 320, { to: { x: 240, y: 440 } });
    assert.ok(await ed(`!!e.selectedVertices`), 'the vertex is picked');
    await press(200, 400, { to: { x: 240, y: 400 } });
    assert.deepEqual(await points(), ['0,400', '240,400', '200,560']);
    await h.key('Delete');
    assert.deepEqual(await points(), ['0,400', '200,560']);
  });

  test("a selected arrow's middle handle bends it, one undo step each; dragged back onto the line it is straight", async () => {
    const id = await ed(`c.addAnnotation('arrow', { points: [{ x: 800, y: 0 }, { x: 800, y: 160 }] }).id`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const arrow = (expression) => ed(`(() => { const a = c.labels.get(${JSON.stringify(id)}); return ${expression}; })()`);
    const handle = () => h.evaluate(`!!document.querySelector('.annotation-bend-handle')`);
    assert.equal(await handle(), false, 'no handle until selected');
    await press(800, 40);
    await until(`e.selLabels.has(${JSON.stringify(id)})`);
    assert.equal(await handle(), true, 'a selected straight arrow offers its bend');
    const history = await ed('e.history.length');
    await press(800, 80, { to: { x: 880, y: 80 } });
    assert.deepEqual(await arrow('[a.isBent(), a.points.map((p) => p.x + \',\' + p.y)]'), [true, ['800,0', '880,80', '800,160']]);
    assert.equal(await ed('e.history.length'), history + 1, 'one undo step');
    // Drawn as one curve, its head at the end.
    assert.ok(await h.evaluate(`[...document.querySelectorAll('#canvas path')].some((p) => /^M [^A-Z]+ Q /.test(p.getAttribute('d') || ''))`));
    await h.key('z', { ctrlKey: true });
    await until(`!c.labels.get(${JSON.stringify(id)}).isBent()`);
    // Selected again (undo let it go), bent again, then the bow dragged
    // onto the straight line: straight.
    await press(800, 40);
    await until(`e.selLabels.has(${JSON.stringify(id)})`);
    await press(800, 80, { to: { x: 720, y: 80 } });
    assert.equal(await arrow('a.isBent()'), true);
    await press(720, 80, { to: { x: 800, y: 120 } });
    assert.deepEqual(await arrow('[a.isBent(), a.points.length]'), [false, 2]);
    // A press on a bent arrow's line, away from the handle, moves it whole.
    await press(800, 80, { to: { x: 880, y: 80 } });
    await press(800, 0, { to: { x: 800, y: -80 } });
    assert.equal(await arrow('a.isBent()'), true, 'its end moved, still bent');
    assert.deepEqual(await arrow('a.points[0]'), { x: 800, y: -80 });
  });

  test('the side panel marks the selection on its rows, and Ctrl+click on a selected net row clears it', async () => {
    const refs = await ed('[...c.components.keys()].slice(0, 2)');
    const rows = () => h.evaluate(`[...document.querySelectorAll('#components-list [role=option]')].map((row) => [row.dataset.refdes, row.classList.contains('selected'), row.getAttribute('aria-selected'), row.tabIndex])`);
    await h.evaluate(`window.__firstRow = document.querySelector('#components-list [role=option]')`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(${JSON.stringify(refs)}); m.render(); })`);
    const marked = await rows();
    for (const [ref, selected, aria, tab] of marked) {
      const on = refs.includes(ref);
      assert.deepEqual([selected, aria, tab], [on, String(on), on ? 0 : -1], ref);
    }
    // The selection alone changed: the rows are the ones built for the drawing.
    assert.equal(await h.evaluate(`window.__firstRow === document.querySelector('#components-list [role=option]')`), true);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection([]); m.render(); })`);
    const cleared = await rows();
    assert.ok(cleared.every(([, selected, aria]) => !selected && aria === 'false'));
    // With nothing selected, Tab reaches the first row.
    assert.deepEqual(cleared.map(([, , , tab]) => tab), cleared.map((_, i) => (i === 0 ? 0 : -1)));
    const net = await h.evaluate(`document.querySelector('#nets-list [role=option]').id`);
    await h.evaluate(`document.getElementById('${net}').click()`);
    await h.until(`document.getElementById('${net}').getAttribute('aria-selected') === 'true'`);
    await h.passTime(1000);
    await h.evaluate(`document.getElementById('${net}').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))`);
    await h.until(`document.getElementById('${net}').getAttribute('aria-selected') === 'false'`);
    assert.equal(await ed('e.selectedNets.size'), 0);
  });

  test("renaming a net to another net's name asks first, offering to keep them separate", async () => {
    // A net sharing no part with OUT.
    for (const line of ['add resistor R4 --at 600 640', 'add resistor R5 --at 1000 640', 'connect R4.b R5.a']) await h.evaluate(`window.__run(${JSON.stringify(line)})`);
    const id = await ed(`c.netOfTerminal({ comp: 'R4', term: 'b' }).id`);
    await h.evaluate(`document.getElementById('net-option-${id}').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await h.until(`document.activeElement?.tagName === 'INPUT' && !!document.activeElement.closest('#side-panel')`);
    await h.evaluate(`(() => { const input = document.activeElement; input.value = 'OUT'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent.trim() === 'Keep separate')`);
    await h.evaluate(`[...document.querySelectorAll('dialog[open] button')].find((b) => b.textContent.trim() === 'Keep separate').click()`);
    // The field stays open for a correction (unless the panel redrew under
    // the prompt); Esc there drops the edit -- left open, the next blur would
    // commit it again.
    await h.until(`!document.querySelector('dialog[open]')`);
    await h.settle();
    await h.evaluate(`(() => { const input = document.querySelector('#side-panel input:focus'); if (input) input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); })()`);
    await h.until(`!document.querySelector('#side-panel input:focus') && !document.querySelector('dialog[open]')`);
    assert.notEqual(await ed(`c.nets.get(${JSON.stringify(id)}).name`), 'OUT');
  });

  test('a port is not given a name another port carries', async () => {
    const label = await ed(`c.labelOf('IN2').id`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection([${JSON.stringify(label)}]); m.render(); })`);
    await h.key('t');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.inlineInput)`);
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const input = m.editor.inlineInput; input.value = 'IN'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })`);
    await h.settle();
    assert.equal(await ed(`c.components.has('IN2')`), true, 'IN2 keeps its name');
    assert.match(await h.evaluate(`[...document.querySelectorAll('#log > *')].slice(-3).map((n) => n.textContent).join(' | ')`), /IN|in use|already/i);
    await h.key('Escape');
  });

  test('a copy held with Alt mirrors a second set across the axis; both commit as one, and the panel lists neither until then', async () => {
    const parts = () => ed('c.components.size');
    const before = await parts();
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['R1']); m.render(); })`);
    await h.key('c');
    await press(-80, 0); // the source: R1, at its pin
    const ghost = () => ed('e.drag?.mode === "copyghost" ? [...e.drag.ghost.refs, ...(e.drag.ghost.mirror?.refs || [])] : []');
    const p = await at(-80, 240);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await until('e.cursor.x === -80 && e.cursor.y === 240');
    await until('e.drag?.mode === "copyghost" && e.drag.ghost.refs.length === 1');
    try {
      await h.key('Alt', { altKey: true });
      const q = await at(-80, 400);
      await h.mouse('mouseMoved', q.x, q.y, { button: 'none', buttons: 0, modifiers: 1 });
      await until('e.cursor.y === 400 && !!e.drag?.ghost?.mirror');
      const refs = await ghost();
      assert.equal(refs.length, 2, 'a mirrored second set');
      const listed = await h.evaluate(`[...document.querySelectorAll('#side-panel .row')].map((r) => r.textContent)`);
      assert.ok(!refs.some((ref) => listed.some((text) => new RegExp(`\\b${ref}\\b`).test(text))), 'the ghost is not in the parts list yet');
      await h.key('Enter', { altKey: true });
    } finally {
      await h.evaluate(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', bubbles: true }))`);
    }
    await h.key('Escape');
    await h.key('Escape');
    assert.equal(await parts(), before + 2);
    await h.key('u');
    assert.equal(await parts(), before, 'one undo for the pair');
  });

  test('with nothing selected, the copy tool copies the part clicked alone, not the wire it holds whole', async () => {
    const diode = new Circuit();
    for (const line of ['add nmos M1 --at 0 0', 'connect M1.d M1.g', 'annotation add margin 1600 1000']) runCommand(diode, line);
    await h.evaluate(`window.__load(${JSON.stringify(diode.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.key('c');
    await press(-40, 20);
    assert.equal(await ed('e.drag?.mode'), 'copyghost');
    const p = await at(800, 0);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await until('e.cursor.x === 800 || e.drag?.moved');
    await press(800, 0);
    await h.key('Escape');
    await h.key('Escape');
    const copy = await ed(`[...c.components.values()].find((p) => p.type === 'nmos' && p.refdes !== 'M1')?.refdes`);
    assert.ok(copy, 'a copy was placed');
    assert.equal(await ed(`c.netOfTerminal({ comp: ${JSON.stringify(copy)}, term: 'g' })`), null, 'its gate is not wired to its drain');
    assert.ok(await ed(`!!c.netOfTerminal({ comp: 'M1', term: 'g' })`), 'the original keeps its wire');
  });

  test('with a selection, the copy and move tools start from a click on empty canvas', async () => {
    const resistors = () => ed(`[...c.components.values()].filter((p) => p.type === 'resistor').map((p) => p.transform.x + ',' + p.transform.y).sort()`);
    const before = await resistors();
    const to = async (x, y) => {
      const p = await at(x, y);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await until(`(e.cursor.x === ${x} && e.cursor.y === ${y}) || e.drag?.moved`);
      await press(x, y);
    };
    // Copy: the source click on nothing, the drop 400 below it.
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['R2']); m.render(); })`);
    await h.key('c');
    await press(600, 240);
    assert.equal(await ed('e.drag?.mode'), 'copyghost', 'the click started the copy');
    await to(600, 640);
    await h.key('Escape');
    await h.key('Escape');
    assert.deepEqual(await resistors(), [...before, '600,400'].sort(), 'a copy of R2 400 below it');
    // Move: the same from empty canvas carries R2 itself.
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['R2']); m.render(); })`);
    await h.key('m');
    await press(400, 240);
    assert.equal(await ed('e.drag?.mode'), 'move', 'the click started the move');
    await to(400, 400);
    assert.equal(await ed(`c.components.get('R2').transform.y`), 160);
    // Labels alone move the same way.
    const note = await noteId();
    const y = await ed(`c.labels.get(${JSON.stringify(note)}).anchorWorld().y`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection([]); m.setLabelSelection([${JSON.stringify(note)}]); m.render(); })`);
    await h.key('m');
    await press(-200, 240);
    assert.equal(await ed('e.drag?.mode'), 'labelmove', 'the click started the label move');
    await to(-200, 320);
    assert.equal(await ed(`c.labels.get(${JSON.stringify(note)}).anchorWorld().y`), y + 80);
  });

  test('a copied wire whose free end lands on the middle of a wire joins it there', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(stubBesideRail())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const stub = await ed(`c.netOfTerminal({ comp: 'R3', term: 'a' }).id`);
    await h.evaluate(`Promise.all([${h.module('main.js')}, ${h.module('editor-state.js')}]).then(([m, s]) => { m.setSelection(['R3']); s.editor.selectedWires = new Set(['${stub}:0:1', '${stub}:0:2']); m.render(); })`);
    await h.key('c');
    await press(400, 240); // the source: R3
    // Down a cell and left four: the wire's end lands on the rail at (0,240).
    const p = await at(240, 320);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await until('e.drag?.mode === "copyghost" && e.cursor.x === 240 && e.cursor.y === 320');
    const rings = await h.evaluate(`${h.module('main.js')}.then((m) => m.placementJoinPoints())`);
    assert.ok(rings.some((q) => q.x === 0 && q.y === 240), `the join is ringed before the drop: ${JSON.stringify(rings)}`);
    await press(240, 320);
    await h.key('Escape');
    await h.key('Escape');
    const copy = await ed(`[...c.components.values()].find((p) => p.type === 'resistor' && p.transform.x === 240 && p.transform.y === 320)?.refdes`);
    assert.ok(copy, 'the copy landed');
    assert.equal(await ed(`c.netOfTerminal({ comp: ${JSON.stringify(copy)}, term: 'a' }) === c.netOfTerminal({ comp: 'R1', term: 'b' })`), true, 'the copied wire joined the rail');
    assert.equal(await ed(`[...c.components.values()].some((p) => p.type === 'solder' && p.transform.x === 0 && p.transform.y === 240)`), true, 'with a junction dot');
    assert.notEqual(await ed(`c.netOfTerminal({ comp: 'R3', term: 'a' }) === c.netOfTerminal({ comp: 'R1', term: 'b' })`), true, 'the source stays apart');
  });

  test('a moved wire whose free end lands on the middle of a wire joins it there', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(stubBesideRail())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const stub = await ed(`c.netOfTerminal({ comp: 'R3', term: 'a' }).id`);
    await h.evaluate(`Promise.all([${h.module('main.js')}, ${h.module('editor-state.js')}]).then(([m, s]) => { m.setSelection(['R3']); s.editor.selectedWires = new Set(['${stub}:0:1', '${stub}:0:2']); m.render(); })`);
    await press(400, 240, { to: { x: 240, y: 320 } });
    assert.equal(await ed(`c.components.get('R3').transform.x === 240 && c.components.get('R3').transform.y === 320`), true, 'R3 moved');
    assert.equal(await ed(`c.netOfTerminal({ comp: 'R3', term: 'a' }) === c.netOfTerminal({ comp: 'R1', term: 'b' })`), true, 'its wire joined the rail');
    assert.equal(await ed(`[...c.components.values()].some((p) => p.type === 'solder' && p.transform.x === 0 && p.transform.y === 240)`), true, 'with a junction dot');
    await h.key('u');
    assert.notEqual(await ed(`c.netOfTerminal({ comp: 'R3', term: 'a' }) === c.netOfTerminal({ comp: 'R1', term: 'b' })`), true, 'one undo takes it all back');
  });

  test('a part placed with a pin on another\'s pin joins it, and recent placements lead the insert menu', async () => {
    await h.key('i');
    for (const ch of 'resistor') await h.key(ch);
    await h.key('Enter');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.pendingPlace)`);
    // R1.b is at (80, 0): a new resistor at (160, 0) puts its a pin there.
    const p = await at(160, 0);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await until('e.cursor.x === 160 && e.cursor.y === 0');
    const parts = await ed('c.components.size');
    await h.mouse('mousePressed', p.x, p.y);
    await h.mouse('mouseReleased', p.x, p.y);
    await until(`c.components.size === ${parts + 1}`);
    await h.key('Escape');
    await h.key('Escape');
    const joined = await ed(`c.netOfTerminal({ comp: 'R1', term: 'b' })?.terminals.map((t) => t.comp + '.' + t.term).sort()`);
    assert.equal(joined?.length, 2, String(JSON.stringify(joined)));
    await h.key('i');
    const groups = await h.evaluate(`[...document.querySelectorAll('.insert-menu .insert-menu-category')].map((g) => g.textContent)`);
    assert.equal(groups[0], 'Recent');
    assert.match(await h.evaluate(`document.querySelector('.insert-menu .insert-menu-group').textContent`), /[Rr]esistor/);
    await h.key('c');
    assert.notEqual(await h.evaluate(`document.querySelector('.insert-menu .insert-menu-category')?.textContent`), 'Recent', 'a search is answered by its matches alone');
    assert.equal(await h.evaluate(`getComputedStyle(document.querySelector('.insert-menu-body')).overflowY`), 'auto');
    await h.key('Escape');
  });

  test('the selected part\'s size, value, and small-signal attributes are edited in the panel, each one undo step', async () => {
    await h.evaluate(`window.__run('add nmos M1 --at -800 0')`);
    const select = (refdes) => h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection([${JSON.stringify(refdes)}]); m.render(); })`);
    const type = (selector, text) => h.evaluate(`(() => { const i = document.querySelector(${JSON.stringify(selector)}); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await select('M1');
    await h.until(`!!document.querySelector('.detail-properties .detail-field')`);
    const history = await ed('e.history.length');
    await type('.detail-properties .detail-field', '2u/180n x4');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('M1').size?.m === 4)`);
    assert.deepEqual(await ed(`(({ w, l, m }) => ({ w, l, m }))(c.components.get('M1').size)`), { w: '2u', l: '180n', m: 4 });
    assert.equal(await ed('e.history.length'), history + 1, 'one undo step');
    // A size that does not read is refused, and the field shows the size again.
    await type('.detail-properties .detail-field', '2u');
    await h.settle();
    assert.equal(await ed(`c.components.get('M1').size.w`), '2u');
    assert.equal(await h.evaluate(`document.querySelector('.detail-properties .detail-field').value`), '2u/180n x4');
    // The attributes: the context menu's, from the panel; the button says what is set.
    assert.equal(await h.evaluate(`document.querySelector('.detail-attributes').textContent`), 'Defaults');
    await h.click('.detail-attributes');
    await h.until(`[...document.querySelectorAll('#component-context-menu button')].some((b) => b.textContent.startsWith('Output resistance'))`);
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith('Output resistance')).click()`);
    await h.until(`[...document.querySelectorAll('.context-submenu button')].some((b) => b.textContent.startsWith('Ignore channel-length'))`);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu button')].find((b) => b.textContent.startsWith('Ignore channel-length')).click()`);
    await h.until(`document.querySelector('.detail-attributes')?.textContent === 'r_o → ∞'`);
    // A resistor's value.
    await select('R1');
    await h.until(`document.querySelector('.detail-properties .detail-field')?.getAttribute('aria-label') === 'R1 value'`);
    await type('.detail-properties .detail-field', '10k');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('R1').value === '10k')`);
  });

  test('a selected part glows on its own: the nets it touches are not lit', async () => {
    const p = await at(600, 0);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.selected === 'R2')`);
    const far = await at(600, 800);
    await h.mouse('mouseMoved', far.x, far.y, { button: 'none', buttons: 0 });
    await h.settle();
    assert.equal(await h.evaluate(`!!document.querySelector('#canvas .selection-glow')`), true);
    assert.equal(await h.evaluate(`document.querySelectorAll('#canvas .editor-overlay polyline').length`), 0);
  });

  test('a double-click on a part edits its name in place', async () => {
    const p = await at(600, 0); // R2's body, nothing over it
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    // Apart from the last test's clicks.
    await h.passTime(700);
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 1 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 1 });
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 2 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 2 });
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.inlineInput)`);
    assert.match(await ed(`e.inlineInput.value`), /^R_?\{?2\}?$/);
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.inlineInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))`);
  });

  test('a selected chopper drags wider from a corner handle, in one undo step', async () => {
    const circuit = new Circuit();
    // R1 keeps the fitted view wide enough for the drag.
    for (const line of ['add chopper CH1 --at 0 0', 'add resistor R1 --at 800 400']) runCommand(circuit, line);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await press(0, 0);
    await until(`e.multi.has('CH1')`);
    await h.until(`!!document.querySelector('[data-resize-id="CH1"] [data-resize-handle="se"]')`);
    await press(160, 40, { to: { x: 320, y: 40 } });
    await until(`c.components.get('CH1').blockSize.w === 480`);
    assert.deepEqual(await ed(`c.components.get('CH1').bboxWorld()`), { x: -160, y: -40, w: 480, h: 80 });
    await h.key('z', { ctrlKey: true });
    await until(`c.components.get('CH1').blockSize.w === 320`);
  });

  test('Shift makes a box square from a corner handle, and Ctrl pressed during the drag keeps its center', async () => {
    const circuit = new Circuit();
    const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 160, y: 80 } });
    circuit.addAnnotation('box', { x: 800, y: 480, end: { x: 840, y: 520 } }); // keeps the fitted view wide
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await press(80, 0);
    await until(`e.selLabels.has(${JSON.stringify(box.id)})`);
    await h.until(`!!document.querySelector('[data-resize-id=${JSON.stringify(box.id)}] [data-resize-handle="se"]')`);
    const bbox = () => ed(`(({ x, y, w, h }) => ({ x, y, w, h }))(c.labels.get(${JSON.stringify(box.id)}).bbox())`);
    const shift = 8;
    const p = await at(160, 80);
    const q = await at(320, 120);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', p.x, p.y);
    for (let k = 1; k <= 6; k++) await h.mouse('mouseMoved', p.x + (q.x - p.x) * k / 6, p.y + (q.y - p.y) * k / 6, { buttons: 1, modifiers: shift });
    await h.settle();
    // The corner takes the larger side; the top-left corner stays.
    assert.deepEqual(await bbox(), { x: 0, y: 0, w: 320, h: 320 });
    // Ctrl pressed with no pointer move: the square keeps the old center.
    await h.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true, shiftKey: true }))`);
    await h.settle();
    assert.deepEqual(await bbox(), { x: -160, y: -200, w: 480, h: 480 });
    // Shift let go: Ctrl alone mirrors each moved edge about the center.
    await h.evaluate(`window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', ctrlKey: true }))`);
    await h.settle();
    assert.deepEqual(await bbox(), { x: -160, y: -40, w: 480, h: 160 });
    await h.mouse('mouseReleased', q.x, q.y, { modifiers: 2 });
    await h.settle();
    assert.deepEqual(await bbox(), { x: -160, y: -40, w: 480, h: 160 });
    await h.key('z', { ctrlKey: true });
    await until(`c.labels.get(${JSON.stringify(box.id)}).bbox().w === 160`);
  });

  test('a solder dot that goes with its wire goes out of the selection', async () => {
    const circuit = new Circuit();
    for (const line of ['add resistor RA --at 0 0', 'add resistor RB --at 200 0', 'add resistor RC --at 400 0', 'connect RA.b RB.b', 'connect RB.b RC.b']) runCommand(circuit, line);
    const dots = [...circuit.components.values()].filter((c) => c.type === 'solder').map((c) => c.refdes);
    assert.equal(dots.length, 1);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    const chosen = await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([{ editor: e }, main]) => {
      main.setSelection([...e.circuit.components.keys()], ${JSON.stringify(dots[0])});
      main.commit(() => { e.circuit.removeNet([...e.circuit.nets.keys()][0]); e.circuit.syncJunctionSolders(); });
      main.render();
      return { parts: [...e.multi].sort(), first: e.selected, gone: !e.circuit.components.has(${JSON.stringify(dots[0])}) };
    })`);
    assert.deepEqual(chosen, { parts: ['RA', 'RB', 'RC'], first: 'RA', gone: true });
  });

  test('a click takes a wire from the same small distance at each zoom', async () => {
    const circuit = new Circuit();
    circuit.createWireNet({ route: [{ x: -400, y: 0 }, { x: 400, y: 0 }] });
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    const picked = (y) => h.evaluate(`${h.module('main.js')}.then((m) => !!m.pickWire({ x: 0, y: ${y} }))`);
    for (const percent of [10000, 100]) {
      await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.zoomToPercent(${percent}))`);
      assert.equal(await picked(6), true, `on the wire at ${percent}%`);
      assert.equal(await picked(28), false, `beside the wire at ${percent}%`);
    }
  });
});
