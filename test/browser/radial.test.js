/** The radial menu in a browser: what the ring offers for each object, the
 *  children that a slide past a tile opens, the ring at the edge of the page,
 *  the end of a wire, a part on its way to its place, and the Atlas. */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { start, browserSkip } from './harness.js';
import { amplifier, modulator } from './fixtures.js';

describe('radial menu', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier(), other: amplifier() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });
  beforeEach(async () => {
    await h.open('amp');
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
  });

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const at = async (x, y) => {
    await h.settle();
    return h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  };
  const body = async (refdes) => {
    const b = await ed(`c.components.get('${refdes}').bboxWorld()`);
    return at(b.x + b.w / 2, b.y + b.h / 2);
  };
  const run = async (...lines) => { for (const line of lines) await h.evaluate(`window.__run(${JSON.stringify(line)})`); await h.settle(); };
  const fit = async () => { await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`); await h.settle(); };
  const tiles = () => h.evaluate(`(() => { const menu = document.querySelector('.radial-menu:not(.radial-chosen)'); if (!menu) return []; const { left, top } = menu.style; const radius = parseFloat(menu.style.getPropertyValue('--radial-radius')); return [...menu.querySelectorAll('.radial-item')].map((el) => { const a = parseFloat(el.style.getPropertyValue('--radial-angle')) * Math.PI / 180; return { label: el.querySelector('.radial-label').textContent, off: el.classList.contains('disabled'), lit: el.classList.contains('active'), x: parseFloat(left) + radius * Math.sin(a), y: parseFloat(top) - radius * Math.cos(a) }; }); })()`);
  const labels = async () => (await tiles()).map((t) => t.label);
  const tile = async (label) => {
    const found = (await tiles()).find((t) => t.label === label);
    assert.ok(found, `${label} in ${await labels()}`);
    return found;
  };
  const move = (p) => h.mouse('mouseMoved', p.x, p.y, { button: 'right', buttons: 2 });
  const press = async (p) => {
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', p.x, p.y, { button: 'right' });
    await h.runTimers(330);
    await h.until(`!!document.querySelector('.radial-menu')`);
  };
  const release = async (p) => { await h.mouse('mouseReleased', p.x, p.y, { button: 'right' }); await h.settle(); };
  const open = () => h.evaluate(`!!document.querySelector('.radial-menu:not(.radial-chosen), .radial-catcher')`);
  /** Hold, slide to `label`, and let go on it. */
  const choose = async (p, label) => {
    await press(p);
    const t = await tile(label);
    await move(t);
    await release(t);
  };
  const click = async (label) => { const t = await tile(label); await h.tap(t.x, t.y); await h.settle(); };

  test('the ring of a part turns, mirrors, and deletes it', async () => {
    await press(await body('RD'));
    assert.deepEqual(await labels(), ['Rotate', 'Mirror', 'Change type', 'Copy', 'Delete', 'Move', 'Value', 'More']);
    await h.key('Escape');
    assert.equal(await open(), false);
    await release(await body('RD'));
    const before = await ed(`c.components.get('RD').transform.rotation`);
    await choose(await body('RD'), 'Rotate');
    assert.notEqual(await ed(`c.components.get('RD').transform.rotation`), before);
    await choose(await body('M1'), 'Delete');
    assert.equal(await ed(`c.components.has('M1')`), false);
  });

  test('the ring of a sum flips the sign of each wired input, the ring of an input pin flips its own, and More opens the menu', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(modulator())})`);
    await fit();
    const negative = () => ed(`[...c.components.get('S1').negativeInputs].sort()`);
    assert.deepEqual(await negative(), ['s']);
    await choose(await body('S1'), 'Signs');
    assert.deepEqual((await tiles()).map((t) => t.label + (t.off ? ' off' : '')), ['Left to −', 'Top to − off', 'Bottom to +']);
    await click('Left to −');
    assert.deepEqual(await negative(), ['s', 'w']);
    await choose(await at(-1240, 0), 'Positive');
    assert.deepEqual(await negative(), ['s']);
    // An output pin has no sign.
    await press(await at(-1160, 0));
    assert.ok(!(await labels()).some((label) => ['Positive', 'Negative'].includes(label)));
    await h.key('Escape');
    await release(await at(-1160, 0));
    await choose(await body('S1'), 'More');
    await click('Menu…');
    assert.ok(await h.evaluate(`!document.getElementById('component-context-menu').hidden && [...document.querySelectorAll('#component-context-menu button')].some((b) => b.textContent.startsWith('Input polarity'))`));
    await h.key('Escape');
  });

  test('Change type stays open for a click when it is let go, and has each type', async () => {
    await choose(await body('RD'), 'Change type');
    assert.equal(await open(), true);
    const first = await labels();
    assert.equal(first.at(-1), 'More');
    await click('More');
    const all = [...first.slice(0, -1), ...await labels()];
    const expected = await h.evaluate(`import('/src/core/swap.js').then((m) => m.swapCandidates('resistor').length)`);
    assert.equal(all.length, expected);
    assert.ok(all.length > 8, `${all}`);
    const c = await h.evaluate(`(() => { const r = document.querySelector('.radial-hub').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.tap(c.x, c.y);
    assert.deepEqual(await labels(), first, 'the center goes back');
    await click('C');
    assert.equal(await open(), false);
    assert.equal(await ed(`[...c.components.values()].filter((p) => p.type === 'capacitor').length`), 1);
  });

  test('a slide past a tile opens its children around the pointer, and one stroke picks one', async () => {
    const paper = { x: 1000, y: 640 };
    await press(paper);
    await move({ x: 1000, y: 540 });
    await move({ x: 1000, y: 490 });
    assert.deepEqual(await labels(), ['NMOS', 'NMOS bulk', 'NPN'], 'with no rest');
    const bulk = await tile('NMOS bulk');
    await move(bulk);
    await release(bulk);
    assert.equal(await ed('e.pendingPlace?.type'), 'nmosb');
    await h.key('Escape');
    await h.key('Escape');
    // Too far, in one direction: still what the tile stands for.
    await press(paper);
    for (const y of [700, 760, 800, 860]) await move({ x: 1000, y });
    await release({ x: 1000, y: 860 });
    assert.equal(await ed('e.pendingPlace?.type'), 'ground');
    await h.key('Escape');
    await h.key('Escape');
  });

  test('one stroke opens one ring: the next opens after a turn, or a stop and a new move', async () => {
    await h.evaluate(`window.__run('delete M1')`);
    await h.evaluate(`window.__run('delete RD')`);
    await h.settle();
    const paper = { x: 1050, y: 540 };
    // The palette's More has rings of its own: More, then a palette.
    const second = async () => {
      await press(paper);
      const more = await tile('More');
      const d = Math.hypot(more.x - paper.x, more.y - paper.y);
      const out = (n) => ({ x: paper.x + ((more.x - paper.x) / d) * n, y: paper.y + ((more.y - paper.y) / d) * n });
      const first = await labels();
      await move(out(100));
      await move(out(150));
      const ring = await labels();
      assert.notDeepEqual(ring, first);
      return { out, ring };
    };
    const { out, ring } = await second();
    for (const n of [200, 250, 290, 330, 370]) await move(out(n));
    assert.deepEqual(await labels(), ring, 'the same stroke goes on');
    await h.runTimers(1000);
    assert.deepEqual(await labels(), ring, 'a stop to read the ring');
    await h.passTime(200);
    await move(out(372));
    assert.deepEqual(await labels(), ring, 'a tremble is not a move');
    await move(out(400));
    assert.notDeepEqual(await labels(), ring, 'a new move after the stop');
    await h.key('Escape');
    await release(out(400));
    // A turn needs no stop.
    const again = await second();
    const start = again.out(150);
    const turned = (await tiles()).find((t) => t.off === false && Math.abs((t.x - start.x) * (paper.y - start.y) - (t.y - start.y) * (paper.x - start.x)) > 3000);
    const past = (n) => ({ x: start.x + (turned.x - start.x) * n, y: start.y + (turned.y - start.y) * n });
    await move(past(0.6));
    await move(past(1));
    await move(past(1.8));
    assert.notDeepEqual(await labels(), again.ring, `past ${turned.label}`);
    await h.key('Escape');
    await release(past(1.8));
  });

  test('a rest in the center goes back one ring only, around the pointer, and never falls through', async () => {
    await h.evaluate(`window.__run('delete M1')`);
    await h.evaluate(`window.__run('delete RD')`);
    await h.settle();
    const paper = { x: 1050, y: 540 };
    await press(paper);
    const first = await labels();
    const hub = () => h.evaluate(`(() => { const r = document.querySelector('.radial-hub').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    // Two rings down, each opened by a rest on its tile.
    await move(await tile('More'));
    await h.runTimers(400);
    const second = await labels();
    assert.notDeepEqual(second, first);
    const next = (await tiles()).find((t) => !['Text', 'Search…', 'More'].includes(t.label));
    await h.passTime(200);
    await move(paper);
    await move(next);
    await h.runTimers(400);
    const third = await labels();
    assert.notDeepEqual(third, second);
    const c = await hub();
    await move({ x: c.x + 60, y: c.y });
    await move(c);
    await h.runTimers(400);
    assert.deepEqual(await labels(), third, 'a short stop in the center stays');
    await h.runTimers(600);
    assert.deepEqual(await labels(), second, 'back one ring');
    assert.deepEqual(await hub(), c, 'around the pointer');
    assert.deepEqual((await tiles()).filter((t) => t.lit), []);
    for (const dx of [6, 30, 0, 12, 2]) { await move({ x: c.x + dx, y: c.y }); await h.runTimers(700); }
    assert.deepEqual(await labels(), second, 'small moves in the center stay on this ring');
    await move({ x: c.x + 90, y: c.y });
    await move(c);
    await h.runTimers(600);
    assert.deepEqual(await labels(), first, 'out and in again goes back again');
    await h.key('Escape');
    await release(c);
  });

  test('two quick taps in the center go back one ring', async () => {
    await choose(await body('RD'), 'Change type');
    const first = await labels();
    await click('More');
    const hub = await h.evaluate(`(() => { const r = document.querySelector('.radial-hub').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.tap(hub.x, hub.y);
    await h.tap(hub.x, hub.y);
    assert.deepEqual(await labels(), first);
    await h.key('Escape');
  });

  test('Escape with a part from the ring ends insert mode; with one from the insert menu it goes back to the menu', async () => {
    const paper = { x: 1000, y: 640 };
    const state = () => ed('[e.mode, e.pendingPlace?.type ?? null]');
    await press(paper);
    await move({ x: 1000, y: 540 });
    await release({ x: 1000, y: 540 });
    assert.deepEqual(await state(), ['insert', 'nmos']);
    await h.tap(1000, 640);
    await h.settle();
    assert.deepEqual(await state(), ['insert', 'nmos'], 'the next one is in hand');
    await h.key('Escape');
    assert.deepEqual(await state(), ['normal', null]);
    await h.key('i');
    await h.key('Enter');
    assert.equal((await state())[0], 'insert');
    assert.ok((await state())[1]);
    await h.key('Escape');
    assert.deepEqual(await state(), ['insert', null], 'the menu again');
    await h.key('Escape');
    assert.deepEqual(await state(), ['normal', null]);
  });

  test('at a corner of the page the whole ring shows, and a small move cancels', async () => {
    const corner = await h.evaluate(`(() => { const r = document.querySelector('#canvas').getBoundingClientRect(); for (let d = 6; d < 200; d += 6) { const p = { x: r.right - d, y: Math.min(r.bottom, 900) - d }; if (document.elementFromPoint(p.x, p.y)?.closest('#canvas')) return p; } return null; })()`);
    assert.ok(corner.x > 1270 || corner.y > 770, JSON.stringify(corner));
    await press(corner);
    for (const t of await tiles()) assert.ok(t.x > 32 && t.x < 1400 - 32 && t.y > 32 && t.y < 900 - 32, JSON.stringify(t));
    const near = { x: corner.x - 5, y: corner.y - 5 };
    await move(near);
    await release(near);
    assert.equal(await open(), false);
    assert.equal(await ed('e.pendingPlace'), null);
  });

  test('the parts to add fit the drawing: blocks for signal flow, gates for logic, with the others in More', async () => {
    const paper = async () => ed('(() => { const v = e.view; return { x: v.x + v.w * 0.9, y: v.y + v.h * 0.85 }; })()').then((p) => at(p.x, p.y));
    for (const [line, first] of [['add quantizer Q1 --at 0 0', ['Sum', 'Gain', 'H(z)', 'Sampling', 'Quantizer', 'More', 'Sources', 'Ports']], ['add nand2_gate X1 --at 0 0', ['NAND', 'NOR', 'XOR', 'Flip-flops', 'Mux, latch', 'More', 'Ports', 'Inverter']]]) {
      await h.evaluate(`Promise.all([import('/src/core/model.js')]).then(([m]) => window.__load(new m.Circuit().toJSON()))`);
      await run(line);
      await fit();
      const p = await paper();
      await press(p);
      assert.deepEqual(await labels(), first);
      const more = await tile('More');
      await move(more);
      await release(more);
      assert.ok((await labels()).includes('Circuit'));
      await click('Circuit');
      assert.equal((await labels())[1], 'Passives');
      await h.key('Escape');
      assert.equal(await open(), false);
    }
  });

  test('with several parts selected, the ring acts on all of them', async () => {
    await run('add resistor R7 --at 800 0', 'add resistor R8 --at 800 400');
    await fit();
    await h.evaluate(`Promise.all([${h.module('main.js')}]).then(([m]) => { m.setSelection(['R7', 'R8']); m.render(); })`);
    await choose(await body('R7'), 'Change type');
    assert.match(await h.evaluate(`document.querySelector('.radial-hub').textContent`), /Change type/);
    await click('L');
    assert.equal(await ed(`[...c.components.values()].filter((p) => p.type === 'inductor').length`), 2);
  });

  test('a switch opens and closes from its ring', async () => {
    await run('add switch_open S1 --at 800 0');
    await fit();
    await choose(await body('S1'), 'Close');
    assert.equal(await ed(`c.components.get('S1').type`), 'switch_closed');
    await choose(await body('S1'), 'Open');
    assert.equal(await ed(`c.components.get('S1').type`), 'switch_open');
  });

  test('a connected pin names, highlights, and disconnects its net', async () => {
    const pin = await ed(`c.components.get('VOUT').worldTerminals()[0]`);
    await run('add resistor R7 --at 800 0', 'add resistor R8 --at 1200 0', 'connect R7.b R8.a');
    await fit();
    assert.ok(pin);
    const b = await ed(`c.components.get('R7').worldTerminals().find((t) => t.name === 'b')`);
    const p = await at(b.x, b.y);
    await press(p);
    assert.deepEqual(await labels(), ['Name net', 'Net label', 'Highlight', 'Disconnect', 'Select net', 'Wire']);
    await h.key('Escape');
    await release(p);
    await choose(p, 'Disconnect');
    await press(p);
    assert.deepEqual(await labels(), ['Supply', 'Stub + label', 'Port', 'Ground', 'VCM', 'Wire'], 'with no wire, the pin offers what to connect');
    await h.key('Escape');
    await release(p);
    assert.equal(await ed(`c.netOfTerminal({ comp: 'R7', term: 'b' })?.terminals.length > 1`), false);
    await h.key('u');
    assert.equal(await ed(`c.netOfTerminal({ comp: 'R7', term: 'b' }).terminals.length`), 2, 'one undo step');
  });

  test('a text, a box, and a line have rings for their look', async () => {
    await run('annotation add NOTE1 Hello 800 0', 'annotation box BOX1 800 200 1200 400');
    await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([m, main]) => { const c = m.editor.circuit; if (!c.labels.get('BOX1')) c.addLabel({ kind: 'box', id: 'BOX1', x: 800, y: 200, x2: 1200, y2: 400, text: '' }); main.render(); })`);
    await fit();
    const text = await ed(`(() => { const b = c.labels.get('NOTE1').bbox(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })()`);
    const p = await at(text.x, text.y);
    await press(p);
    assert.deepEqual(await labels(), ['Edit', 'Bold', 'Color', 'Copy', 'Delete', 'Move', 'Size', 'Italic']);
    await h.key('Escape');
    await release(p);
    await choose(p, 'Color');
    await click('teal');
    assert.equal(await ed(`c.labels.get('NOTE1').style.color`), 'teal');
    await choose(p, 'Size');
    await click('Large');
    assert.equal(await ed(`c.labels.get('NOTE1').style.width`), 'thick');
    const box = await ed(`[...c.labels.values()].find((l) => l.kind === 'box')?.bbox()`);
    assert.ok(box, 'a box is on the drawing');
    const edge = await at(box.x + box.w / 2, box.y);
    await press(edge);
    assert.deepEqual(await labels(), ['Color', 'Line', 'Width', 'Copy', 'Delete', 'Move', 'Shape', 'Order']);
    await h.key('Escape');
    await release(edge);
    await choose(edge, 'Line');
    await click('Dotted');
    assert.equal(await ed(`[...c.labels.values()].find((l) => l.kind === 'box').style.lineStyle`), 'dotted');
  });

  test('Move and Copy in the ring of a text pick it up; a click puts it down', async () => {
    await run('annotation add NOTE1 Hello 800 0');
    await fit();
    const b = await ed(`c.labels.get('NOTE1').bbox()`);
    const from = await at(b.x + b.w / 2, b.y + b.h / 2);
    const start = await ed(`c.labels.get('NOTE1').anchor.y`);
    for (const [label, count] of [['Move', 1], ['Copy', 2]]) {
      await choose(from, label);
      const to = { x: from.x, y: from.y + 250 };
      await h.mouse('mouseMoved', to.x, to.y, { button: 'none', buttons: 0 });
      await h.tap(to.x, to.y);
      await h.settle();
      for (let i = 0; i < 3; i += 1) await h.key('Escape');
      assert.equal(await ed(`[...c.labels.values()].filter((l) => l.text === 'Hello').length`), count, label);
      if (label === 'Move') {
        assert.ok(await ed(`c.labels.get('NOTE1').anchor.y`) > start, 'moved down');
        await h.key('u');
        await h.passTime(1000);
      }
    }
  });

  test('a data plot changes to a log axis and back from its ring', async () => {
    await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([m, main]) => { m.editor.circuit.addLabel({ kind: 'box', id: 'P1', x: 800, y: 0, x2: 1400, y2: 400, text: '', plot: { kind: 'data', x: { label: 'f', scale: 'linear' }, y: { label: 'y', scale: 'linear' }, traces: [{ label: 'a', color: '#3b74e0', points: [[1, 1], [10, 2], [100, 3]] }] } }); main.render(); })`);
    await fit();
    const box = await ed(`c.labels.get('P1').bbox()`);
    const edge = await at(box.x + box.w / 2, box.y);
    await choose(edge, 'Log axis');
    assert.equal(await ed(`c.labels.get('P1').plot.x.scale`), 'log');
    await choose(edge, 'Linear axis');
    assert.equal(await ed(`c.labels.get('P1').plot.x.scale`), 'linear');
  });

  test('a part on its way to its place turns, mirrors, and changes type, and stays in hand', async () => {
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.beginPlacing('nmos'))`);
    const p = { x: 1000, y: 600 };
    await choose(p, 'Rotate');
    assert.equal(await ed('e.pendingPlace.rotation'), 90);
    await choose(p, 'Change type');
    await click('PMOS');
    assert.deepEqual(await ed('[e.pendingPlace.type, e.pendingPlace.rotation]'), ['pmos', 90]);
    await choose(p, 'Stop');
    assert.deepEqual(await ed('[e.pendingPlace, e.mode]'), [null, 'normal']);
  });

  test('a wire dropped in space opens the ring: a click wires the part there, and a click away keeps no wire', async () => {
    const from = await ed(`c.components.get('RD').worldTerminals().find((t) => t.name === 'a')`);
    const a = await at(from.x, from.y);
    const b = await at(from.x + 400, from.y);
    const drop = async () => {
      await h.mouse('mouseMoved', a.x, a.y, { button: 'none', buttons: 0 });
      await h.mouse('mousePressed', a.x, a.y);
      for (let k = 1; k <= 6; k += 1) await h.mouse('mouseMoved', a.x + ((b.x - a.x) * k) / 6, a.y, { buttons: 1 });
      await h.mouse('mouseReleased', b.x, b.y);
      await h.until(`document.querySelectorAll('.radial-item').length === 8`);
    };
    const count = await ed('c.components.size');
    await drop();
    assert.deepEqual(await labels(), ['Supply', 'Passives', 'Ports', 'Devices', 'Ground', 'Net label', 'End here', 'Search…']);
    await h.tap(b.x, b.y + 300);
    await h.settle();
    assert.equal(await open(), false);
    assert.deepEqual(await ed('[!!e.wire, e.drag, c.components.size]'), [false, null, count]);
    await drop();
    await click('Passives');
    await click('C');
    const cap = await ed(`[...c.components.values()].find((p) => p.type === 'capacitor')?.refdes`);
    assert.ok((await ed(`c.netOfTerminal({ comp: 'RD', term: 'a' }).terminals.map((t) => t.comp)`)).includes(cap), 'wired to it');
    assert.equal(await ed('!!e.wire'), false);
  });

  test('a left press while a right hold has a ring open does nothing, and the ring still picks', async () => {
    const p = await body('RD');
    const before = await ed(`c.components.get('RD').transform.rotation`);
    await press(p);
    await h.mouse('mousePressed', p.x + 5, p.y + 5, { button: 'left', buttons: 3 });
    await h.mouse('mouseReleased', p.x + 5, p.y + 5, { button: 'left', buttons: 2 });
    const t = await tile('Rotate');
    await move(t);
    await release(t);
    assert.equal(await open(), false);
    assert.equal(await ed('e.drag'), null);
    assert.notEqual(await ed(`c.components.get('RD').transform.rotation`), before);
  });

  test('a key that edits, and a new document, close an open ring', async () => {
    await choose(await body('RD'), 'Change type');
    assert.equal(await open(), true);
    await h.key('Delete');
    await h.settle();
    assert.equal(await open(), false);
    assert.equal(await ed(`c.components.has('RD')`), false);
    await choose(await body('M1'), 'Change type');
    assert.equal(await open(), true);
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    await h.settle();
    assert.equal(await open(), false);
    assert.equal(await ed('e.drag'), null);
  });

  test('a tile over the side panel lights and opens its children', async () => {
    const hidden = await h.evaluate(`document.querySelector('.canvas-pane').getBoundingClientRect().right`);
    const edge = { x: Math.round(hidden) - 15, y: 400 };
    await press(edge);
    const t = await tile('Passives');
    assert.ok(t.x > edge.x + 15, 'the tile is over the panel');
    await move(t);
    await h.settle();
    assert.equal((await tiles()).find((one) => one.label === 'Passives')?.lit, true);
    await h.runTimers(400);
    assert.ok((await labels()).includes('R'), `the children: ${await labels()}`);
    await h.key('Escape');
    await release(edge);
  });

  test('the shape and the stack of a box in a selection act on all the boxes, one undo step', async () => {
    await ed(`(c.addLabel({ kind: 'box', id: 'B1', x: 800, y: 0, end: { x: 1000, y: 200 }, text: '' }), c.addLabel({ kind: 'box', id: 'B2', x: 1200, y: 0, end: { x: 1400, y: 200 }, text: '' }), 1)`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.markModelChanged(); m.setSelection([]); m.setLabelSelection(['B1', 'B2'], undefined, true); m.render(); })`);
    await fit();
    const steps = await ed('e.history.length');
    await choose(await at(800, 100), 'Shape');
    await click('Circle');
    assert.deepEqual(await ed(`['B1', 'B2'].map((id) => c.labels.get(id).shape)`), ['circle', 'circle']);
    assert.equal(await ed('e.history.length'), steps + 1);
  });

  test('a hold on a design in the Atlas opens its ring, and Duplicate makes a copy', async () => {
    const desk = () => h.evaluate(`${h.module('atlas.js')}.then((m) => m.atlasSnapshot())`);
    await h.click('#app-mark');
    await h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return !!s && !s.busy && s.tiles.length > 0; })`, 10000);
    const other = async () => { const t = (await desk()).tiles.find((d) => d.name === 'other'); return { x: t.screen.x + t.screen.w / 2, y: t.screen.y + t.screen.h / 2 }; };
    await press(await other());
    assert.deepEqual(await labels(), ['Open', 'Tags', 'Duplicate', 'Delete', 'Copy image', 'Rename']);
    const copy = await tile('Duplicate');
    await move(copy);
    await release(copy);
    await h.until(`${h.module('atlas.js')}.then((m) => m.atlasSnapshot()?.tiles.some((t) => t.name === 'other copy'))`, 10000);
    assert.ok(existsSync(join(h.workspace, 'other copy.json')));
    assert.equal(await open(), false);
    await h.click('#app-mark');
  });
});
