/** Fingers on the drawing (touch-input.js, main.js): the view, taps, holds,
 *  drags, the touch bar, the insert menu's list, and the toolbar's Undo and
 *  Redo. The page is a computer's with a touch screen: its main pointer is
 *  not a finger, so it keeps the wide layout (a phone or a tablet has the
 *  touch layout, phone.test.js). */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

/** How far above the finger a dragged ghost shows, in px (main.js). */
const GHOST_LIFT = 80;

describe('touch', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier() }, width: 1180, height: 820 });
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const at = async (x, y) => {
    await h.settle();
    return h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  };
  const touch = (type, ...points) => h.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  /** One finger along `points`, down at the first and up at the last. */
  const finger = (...points) => h.gesture(async () => {
    await touch('touchStart', points[0]);
    for (const [i, to] of points.slice(1).entries()) {
      const from = points[i];
      for (let k = 1; k <= 5; k += 1) await touch('touchMove', { x: from.x + ((to.x - from.x) * k) / 5, y: from.y + ((to.y - from.y) * k) / 5 });
    }
    await touch('touchEnd');
  });
  const tap = async (p) => { await finger(p); await h.settle(); };
  /** A tap that the next one does not make a double tap. */
  const slowTap = async (p) => { await tap(p); await h.passTime(1000); };
  const hold = async (p) => { await touch('touchStart', p); await h.runTimers(500); await h.settle(); };
  const view = () => ed('({ ...e.view })');
  const center = async (refdes) => {
    const b = await ed(`c.components.get('${refdes}').bboxWorld()`);
    return at(b.x + b.w / 2, b.y + b.h / 2);
  };
  const origin = (refdes) => ed(`({ x: c.components.get('${refdes}').transform.x, y: c.components.get('${refdes}').transform.y })`);
  const selection = () => ed('[...e.multi].sort()');
  const menuOpen = () => h.evaluate(`!document.getElementById('component-context-menu').hidden`);
  const ring = () => h.evaluate(`[...document.querySelectorAll('.radial-menu:not(.radial-chosen) .radial-item')].map((el) => { const r = el.getBoundingClientRect(); return { label: el.textContent.trim(), x: r.x + r.width / 2, y: r.y + r.height / 2 }; })`);
  const insertBody = () => h.evaluate(`(() => { const b = document.querySelector('.insert-menu-body'); if (!b) return null; const r = b.getBoundingClientRect(); return { top: b.scrollTop, x: r.x + r.width / 2, y: r.y, h: r.height }; })()`);
  const middle = (selector) => h.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  /** Select the object at `p`, then open its menu with More on the touch bar. */
  const openMenuOf = async (p) => {
    await slowTap(p);
    await slowTap(await middle('#touch-menu'));
  };
  /** A press with the mouse: the mouse's sizes, and no touch bar. */
  const mouseInput = async () => {
    await h.mouse('mousePressed', paper.x, paper.y);
    await h.mouse('mouseReleased', paper.x, paper.y);
    await h.runTimers(200);
    await h.settle();
  };
  const menuItem = (text) => h.evaluate(`(() => { const b = [...document.querySelectorAll('#component-context-menu button')].find((el) => el.textContent.startsWith(${JSON.stringify(text)})); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  /** Two fingers side by side at `mid`, from `gap` to `to` apart. */
  const pinch = async (mid, gap, to) => {
    const pair = (d) => [{ x: mid.x - d / 2, y: mid.y }, { x: mid.x + d / 2, y: mid.y }];
    await touch('touchStart', pair(gap)[0]);
    await touch('touchStart', ...pair(gap));
    for (let k = 1; k <= 5; k += 1) await touch('touchMove', ...pair(gap + ((to - gap) * k) / 5));
    await touch('touchEnd');
    await h.settle();
  };
  let paper; // a point with nothing under it

  beforeEach(async () => {
    await h.passTime(1000);
    await h.evaluate(`document.getElementById('touch-select-more').getAttribute('aria-pressed') === 'true' && document.getElementById('touch-select-more').click()`);
    await h.open('amp');
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    // The controls have their touch sizes before the view is fitted.
    for (const prepare of [true, false]) {
      await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
      paper = await at(240, 120);
      if (prepare) await slowTap(paper);
    }
  });

  test('two fingers zoom and move the view, also from a part, and leave the drawing as it is', async () => {
    for (const from of [paper, await center('M1')]) {
      await h.key('f');
      await h.settle();
      const before = await view();
      const parts = await ed('JSON.stringify(c.toJSON().components)');
      const second = { x: from.x + 60, y: from.y };
      await touch('touchStart', from);
      await touch('touchStart', from, second);
      for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: from.x - 5 * k, y: from.y }, { x: second.x + 5 * k, y: second.y });
      await h.settle();
      const now = await view();
      await touch('touchEnd');
      assert.ok(Math.abs(now.w / before.w - 0.5) < 0.02, `twice as far apart: twice as large, ${now.w / before.w}`);
      const mid = { x: from.x + 30, y: from.y };
      const pane = await h.evaluate(`(() => { const r = document.querySelector('.canvas-pane').getBoundingClientRect(); return { x: r.x, w: r.width }; })()`);
      const world = (v) => v.x + ((mid.x - pane.x) / pane.w) * v.w;
      assert.ok(Math.abs(world(now) - world(before)) < 2, 'the drawing stays between the fingers');
      assert.equal(await ed('JSON.stringify(c.toJSON().components)'), parts);
      assert.equal(await ed('e.drag'), null);
    }
  });

  /** The second finger goes, and the first stays: a touchEnd names the finger
   *  that goes. */
  const liftSecond = ({ x, y }) => h.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x, y, id: 1 }] });
  /** A second finger beside the one at `held`, around it from `from` to `to`
   *  degrees, and away again. */
  const twist = async (held, from, to, radius = 140) => {
    const point = (deg) => ({ x: held.x + radius * Math.cos((deg * Math.PI) / 180), y: held.y + radius * Math.sin((deg * Math.PI) / 180) });
    await touch('touchStart', held, point(from));
    for (let k = 1; k <= 12; k += 1) await touch('touchMove', held, point(from + ((to - from) * k) / 12));
    await liftSecond(point(to));
    await h.settle();
  };
  /** A tap with a second finger, `dx`, `dy` from the one at `held`. */
  const tapBeside = async (held, dx, dy) => {
    const second = { x: held.x + dx, y: held.y + dy };
    await touch('touchStart', held, second);
    await liftSecond(second);
    await h.settle();
  };
  const ghostPose = () => ed(`({ rotation: e.pendingPlace.rotation || 0, mirrorX: !!e.pendingPlace.mirrorX, mirrorY: !!e.pendingPlace.mirrorY })`);

  test('a second finger turns, flips, and zooms a new part, which lands above the first finger', async () => {
    const count = await ed('c.components.size');
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.beginPlacing('nmos'))`);
    const shown = await at(400, 160);
    // The ghost goes above the finger that drags it: the finger does not hide it.
    const held = { x: shown.x, y: shown.y + GHOST_LIFT };
    await touch('touchStart', paper);
    await touch('touchMove', { x: paper.x + 20, y: paper.y });
    await touch('touchMove', held);
    await h.settle();
    const start = await ghostPose();
    const before = await view();
    await twist(held, 0, 60);
    assert.deepEqual(await ghostPose(), { ...start, rotation: (start.rotation + 90) % 360 });
    await twist(held, 0, -60);
    assert.deepEqual(await ghostPose(), start);
    await tapBeside(held, 120, 10);
    assert.deepEqual(await ghostPose(), { ...start, mirrorX: !start.mirrorX });
    await tapBeside(held, -10, -120);
    assert.deepEqual(await ghostPose(), { ...start, mirrorX: !start.mirrorX, mirrorY: !start.mirrorY });
    assert.deepEqual(await view(), before, 'a turn and a flip leave the view');
    await touch('touchStart', held, { x: held.x + 80, y: held.y });
    for (let k = 1; k <= 6; k += 1) await touch('touchMove', held, { x: held.x + 80 + 10 * k, y: held.y });
    await liftSecond({ x: held.x + 140, y: held.y });
    await h.settle();
    assert.ok((await view()).w < before.w * 0.8, 'two fingers still zoom');
    assert.equal(await ed('c.components.size'), count, 'nothing landed yet');
    const ghost = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => { const w = m.clientToWorld(${held.x}, ${held.y - GHOST_LIFT}); return { x: Math.round(w.x / 40) * 40, y: Math.round(w.y / 40) * 40 }; })`);
    assert.notDeepEqual(ghost, await h.evaluate(`${h.module('canvas-view.js')}.then((m) => { const w = m.clientToWorld(${held.x}, ${held.y}); return { x: Math.round(w.x / 40) * 40, y: Math.round(w.y / 40) * 40 }; })`), 'not under the finger');
    await touch('touchEnd');
    await h.settle();
    const placed = await ed(`(() => { const t = [...c.components.values()].at(-1).transform; return { x: t.x, y: t.y, mirrorX: t.mirrorX, mirrorY: t.mirrorY }; })()`);
    assert.deepEqual(placed, { ...ghost, mirrorX: !start.mirrorX, mirrorY: !start.mirrorY }, 'it lands where it shows');
    assert.equal(await ed('c.components.size'), count + 1);
  });

  test('a second finger turns a move and a copy, also counterclockwise, in one undo step', async () => {
    // Where pin a is from pin b: a half turn and two flips are one pose.
    const pose = (part = `c.components.get('RD')`) => ed(`(() => { const [a, b] = ${part}.worldTerminals(); return { x: Math.sign(a.x - b.x), y: Math.sign(a.y - b.y) }; })()`);
    const from = await center('RD');
    const to = { x: from.x + 100, y: from.y };
    const history = await ed('e.history.length');
    const was = await pose();
    assert.deepEqual(was, { x: 0, y: -1 });
    await slowTap(from);
    await touch('touchStart', from);
    for (let k = 1; k <= 5; k += 1) await touch('touchMove', { x: from.x + 20 * k, y: from.y });
    await h.settle();
    await twist(to, 0, -60);
    assert.deepEqual(await pose(), { x: -1, y: 0 });
    await touch('touchEnd');
    await h.settle();
    assert.deepEqual(await pose(), { x: -1, y: 0 });
    assert.equal(await ed('e.history.length'), history + 1);
    await h.click('#btn-undo');
    assert.deepEqual(await pose(), was);

    const count = await ed('c.components.size');
    await slowTap(await center('RD'));
    await h.key('c');
    await slowTap(await center('RD'));
    assert.equal(await ed('e.drag?.mode'), 'copyghost');
    const held = await at(400, 320);
    await touch('touchStart', paper);
    await touch('touchMove', held);
    await h.settle();
    await twist(held, 0, 60);
    await touch('touchEnd');
    await h.settle();
    await h.key('Escape'); // the tool holds the next copy already
    assert.equal(await ed('c.components.size'), count + 1);
    assert.deepEqual(await pose(`[...c.components.values()].find((p) => p.type === 'resistor' && p.refdes !== 'RD')`), { x: 1, y: 0 });
  });

  test('no hint, tip, or key names a key or a click after touch input', async () => {
    const shown = () => h.evaluate(`[...document.querySelectorAll('#status, #status-keys, #status-message, #tip-card, kbd')].filter((el) => el.getClientRects().length && !el.closest('dialog')).map((el) => el.textContent).filter(Boolean).join(' | ')`);
    const KEYS = /\b(click|Esc|Enter|Alt|Shift|Ctrl)\b/i;
    await slowTap(paper);
    const seen = [];
    for (const start of [
      `m.beginPlacing('nmos')`, `(window.dispatchEvent(new Event('x')), document.getElementById('btn-mode-wire').click())`,
      `document.getElementById('btn-mode-copy').click()`, `document.getElementById('btn-mode-highlight').click()`, `document.getElementById('btn-mode-align').click()`,
    ]) {
      await h.evaluate(`${h.module('insert-menu.js')}.then((m) => { ${start}; })`);
      await h.settle();
      seen.push(await shown());
      for (let i = 0; i < 2; i += 1) await h.key('Escape');
    }
    assert.match(seen[0], /twist with a second finger/);
    for (const text of seen) assert.doesNotMatch(text, KEYS);
    await h.evaluate(`${h.module('onboarding.js')}.then((m) => { for (let i = 0; i < 9; i += 1) m.noteTip('wire-start'); })`);
    assert.equal(await h.evaluate(`document.getElementById('tip-card').hidden`), true);
    await slowTap(await middle('#btn-document-menu'));
    assert.equal(await h.evaluate(`[...document.querySelectorAll('#document-menu kbd')].filter((el) => el.getClientRects().length).length`), 0);
    await h.key('Escape');
  });

  test('the colors are all of one size, also the one in use', async () => {
    await slowTap(paper);
    await h.evaluate(`window.__run('set RD --color red')`);
    const sizes = (root) => h.evaluate(`(() => { const all = [...document.querySelectorAll('${root} .swatch')].filter((el) => el.getClientRects().length); all.find((el) => el.getAttribute('aria-checked') === 'true')?.focus(); return { count: all.length, sizes: [...new Set(all.map((el) => getComputedStyle(el).width + ' ' + getComputedStyle(el).height))] }; })()`);
    const p = await center('RD');
    await openMenuOf(p);
    const menu = await sizes('#component-context-menu');
    assert.ok(menu.count > 5);
    assert.deepEqual(menu.sizes, ['28px 28px']);
    await h.key('Escape');
    await slowTap(await middle('#btn-settings'));
    assert.deepEqual((await sizes('.settings-accent')).sizes, ['28px 28px']);
    await h.key('Escape');
  });

  test('x₂ and x² beside a label change the selected text and end at a second tap', async () => {
    await slowTap(paper);
    await h.evaluate(`Promise.all([${h.module('label-editor.js')}, ${h.module('editor-state.js')}]).then(([m, { editor }]) => m.inlineEditLabel(editor.circuit.labelOf('RD')))`);
    const bar = () => h.evaluate(`(() => { const b = document.querySelector('.markup-bar'); return { shown: !b.hidden, pressed: [...b.querySelectorAll('button')].map((el) => el.getAttribute('aria-pressed')) }; })()`);
    const value = () => h.evaluate(`document.activeElement.value`);
    assert.deepEqual(await bar(), { shown: true, pressed: ['false', 'false'] });
    await h.evaluate(`(() => { const f = document.activeElement; f.value = 'V'; f.setSelectionRange(1, 1); f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await tap(await middle('.markup-bar button:first-child'));
    assert.equal(await value(), 'V_{}');
    assert.deepEqual((await bar()).pressed, ['true', 'false']);
    await h.send('Input.insertText', { text: 'out' });
    await tap(await middle('.markup-bar button:first-child'));
    await h.send('Input.insertText', { text: 'x' });
    assert.equal(await value(), 'V_{out}x', 'the second tap ended the subscript');
    await h.evaluate(`document.activeElement.setSelectionRange(7, 8)`);
    await tap(await middle('.markup-bar button:last-child'));
    assert.equal(await value(), 'V_{out}^{x}');
    await h.key('Escape');
    assert.equal((await bar()).shown, false);
  });

  test('one finger moves the view from paper and a part that a tap selected, one undo step', async () => {
    const before = await view();
    await finger(paper, { x: paper.x - 100, y: paper.y });
    await h.settle();
    const after = await view();
    assert.ok(after.x > before.x);
    assert.equal(after.w, before.w);
    const start = await origin('M1');
    const from = await center('M1');
    const history = await ed('e.history.length');
    // A part that is not selected: the drag moves the view, not the part.
    await finger(from, { x: from.x + 150, y: from.y });
    await h.settle();
    assert.deepEqual(await origin('M1'), start);
    assert.equal(await ed('e.history.length'), history);
    assert.ok((await view()).x < after.x);
    assert.deepEqual(await selection(), []);
    // A tap selects it, and then the drag moves it.
    const there = await center('M1');
    await slowTap(there);
    assert.deepEqual(await selection(), ['M1']);
    await finger(there, { x: there.x + 150, y: there.y });
    await h.settle();
    assert.ok((await origin('M1')).x > start.x);
    assert.equal(await ed('e.history.length'), history + 1);
  });

  test('a label moves by finger only after a tap selects it', async () => {
    const id = await ed(`[...c.labels.values()].find((l) => l.owner === 'RD').id`);
    const place = () => ed(`JSON.stringify(c.labels.get('${id}'))`);
    const labelCenter = () => middle(`[data-label-id="${id}"]`);
    const was = await place();
    const from = await labelCenter();
    await finger(from, { x: from.x + 120, y: from.y });
    await h.settle();
    assert.equal(await place(), was);
    const there = await labelCenter();
    await slowTap(there);
    assert.deepEqual(await ed('[...e.selLabels]'), [id]);
    await finger(there, { x: there.x + 120, y: there.y });
    await h.settle();
    assert.notEqual(await place(), was);
  });

  test('a tap selects, a double tap edits the text, and More opens the menu; on paper a double tap opens the parts list', async () => {
    const m1 = await center('M1');
    await slowTap(m1);
    assert.deepEqual(await selection(), ['M1']);
    assert.equal(await menuOpen(), false);
    await slowTap(paper);
    assert.deepEqual(await selection(), []);
    await tap(m1);
    await tap(m1);
    assert.equal(await menuOpen(), false);
    assert.equal(await h.evaluate(`!!document.activeElement.closest('.inline-editor, .label-inline-editor') || /INPUT|TEXTAREA/.test(document.activeElement.tagName) || document.activeElement.isContentEditable`), true, 'the text opens to edit');
    await h.key('Escape');
    await h.passTime(1000);
    await openMenuOf(m1);
    assert.equal(await menuOpen(), true);
    await h.key('Escape');
    await h.passTime(1000);
    await slowTap(paper);
    assert.equal(await insertBody(), null);
    await tap(paper);
    await tap(paper);
    assert.ok(await insertBody());
  });

  test('a hold on a pin has the supply at the top of the ring and the ground at the bottom', async () => {
    await h.evaluate(`window.__run('add nmos M9 --at 400 0')`);
    const pin = await ed(`c.components.get('M9').worldTerminals().find((t) => t.name === 's')`);
    await hold(await at(pin.x, pin.y));
    const items = (await ring()).sort((a, b) => a.y - b.y);
    assert.equal(items[0].label, 'Supply');
    assert.equal(items.at(-1).label, 'Ground');
    await touch('touchCancel');
    await h.key('Escape');
  });

  test('a hold opens the ring: slide to an item, or let go and tap it', async () => {
    await hold(paper);
    let items = await ring();
    assert.ok(items.length > 4);
    const ground = items.find((item) => /Rails/.test(item.label));
    await touch('touchMove', ground);
    await touch('touchEnd');
    await h.settle();
    assert.equal(await ed('e.pendingPlace?.type'), 'ground');
    assert.equal((await ring()).length, 0);
    await h.key('Escape');
    await h.key('Escape');
    await hold(paper);
    await touch('touchEnd');
    await h.settle();
    items = await ring();
    assert.ok(items.length > 4, 'let go in the center, the ring stays');
    await tap(items.find((item) => /Passives/.test(item.label)));
    items = await ring();
    await tap(items.find((item) => item.label === 'C'));
    assert.equal(await ed('e.pendingPlace?.type'), 'capacitor');
    assert.equal(await h.evaluate(`!!document.querySelector('.radial-menu:not(.radial-chosen), .radial-catcher')`), false);
    await h.key('Escape');
    await h.key('Escape');
    await hold(paper);
    await touch('touchEnd');
    await h.settle();
    await tap(paper);
    assert.equal((await ring()).length, 0, 'a tap in the center closes it');
    assert.equal(await ed('e.drag'), null);
    assert.equal(await ed('e.pendingPlace'), null);
  });

  test('the parts list scrolls by finger and by wheel, and a repaint keeps its place', async () => {
    await h.key('i');
    await h.until(`!!document.querySelector('.insert-menu-body')`);
    const box = await insertBody();
    await touch('touchStart', { x: box.x, y: box.y + box.h - 40 });
    for (let k = 1; k <= 10; k += 1) {
      await touch('touchMove', { x: box.x, y: box.y + box.h - 40 - 20 * k });
      await h.settle();
    }
    const { top } = await insertBody();
    assert.ok(top > 100, `the finger moves the list, ${top}`);
    await touch('touchEnd');
    assert.equal(await ed('e.pendingPlace'), null, 'a swipe picks nothing');
    // The entry that Enter picks shows only after a key: a finger picks with a tap.
    await h.until(`document.documentElement.hasAttribute('data-touch')`);
    const lit = () => h.evaluate(`getComputedStyle(document.querySelector('.insert-menu-item.active')).backgroundColor === getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().replace(/^#(..)(..)(..)$/, (_, r, g, b) => 'rgb(' + [r, g, b].map((x) => parseInt(x, 16)).join(', ') + ')')`);
    assert.equal(await lit(), false, 'no entry is lit after a finger');
    await h.key('ArrowDown');
    assert.equal(await lit(), false, 'nor after a key that the touch bar sends');
    await h.evaluate(`document.querySelector('.insert-menu-body').scrollTop = 900`);
    await h.evaluate(`${h.module('main.js')}.then((m) => m.render())`);
    assert.equal((await insertBody()).top, 900);
    // A real key, as a keyboard sends it: the keys that the touch bar sends do not light an entry.
    await h.evaluate(`document.getElementById('canvas').focus()`);
    for (const type of ['keyDown', 'keyUp']) await h.send('Input.dispatchKeyEvent', { type, key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await h.settle();
    const shown = await h.evaluate(`(() => { const b = document.querySelector('.insert-menu-body').getBoundingClientRect(); const i = document.querySelector('.insert-menu-item.active').getBoundingClientRect(); return i.top >= b.top - 1 && i.bottom <= b.bottom + 1; })()`);
    assert.ok(shown, 'the arrow keys bring their entry into view');
    assert.equal(await lit(), true, 'a key lights its entry');
    await h.key('n');
    await h.key('m');
    assert.match(await h.evaluate(`document.querySelector('.insert-menu-item.active').textContent`), /NMOS/);
  });

  test('a part and a wire land where the finger lets go', async () => {
    const count = await ed('c.components.size');
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.beginPlacing('resistor'))`);
    const shown = await at(400, 320);
    const target = { x: shown.x, y: shown.y + GHOST_LIFT };
    await touch('touchStart', paper);
    await touch('touchMove', { x: paper.x + 20, y: paper.y });
    await h.settle();
    assert.equal(await ed('c.components.size'), count, 'nothing lands before the release');
    await touch('touchMove', target);
    await touch('touchEnd');
    await h.settle();
    assert.equal(await ed('c.components.size'), count + 1);
    const placed = await ed(`(() => { const p = [...c.components.values()].at(-1); return { refdes: p.refdes, x: p.transform.x, y: p.transform.y }; })()`);
    assert.deepEqual([placed.x, placed.y], [400, 320]);
    await h.key('Escape');
    await h.key('Escape');
    await h.key('w');
    const pins = await ed(`[c.components.get('${placed.refdes}').worldTerminals()[0], c.components.get('VOUT').worldTerminals()[0]].map(({ x, y }) => ({ x, y }))`);
    await finger(await at(pins[0].x, pins[0].y), await at(pins[1].x, pins[1].y));
    await h.settle();
    assert.equal(await ed(`c.netOfTerminal({ comp: '${placed.refdes}', term: c.components.get('${placed.refdes}').worldTerminals()[0].name }) === c.netOfTerminal({ comp: 'VOUT', term: c.components.get('VOUT').worldTerminals()[0].name })`), true);
  });

  test('Export is in More; Atlas, New, and Save are icons with a tooltip', async () => {
    await mouseInput();
    const buttons = await h.evaluate(`['btn-atlas', 'btn-new-document', 'btn-save'].map((id) => { const b = document.getElementById(id); return { title: b.title, icon: !!b.querySelector('.button-icon'), text: getComputedStyle(b).fontSize, width: b.offsetWidth }; })`);
    for (const [i, name] of ['Atlas (Shift+Backspace)', 'New design', 'Save'].entries()) assert.ok(buttons[i].title.startsWith(name), buttons[i].title);
    for (const b of buttons) assert.ok(b.icon && b.text === '0px' && b.width <= 34, JSON.stringify(b));
    assert.equal(await h.evaluate(`!!document.getElementById('btn-export').closest('#document-menu')`), true);
    await h.click('#btn-document-menu');
    await h.click('#btn-export');
    await h.until(`document.getElementById('export-dialog').open`);
    assert.equal(await h.evaluate(`document.getElementById('document-menu').hidden`), true);
    await h.evaluate(`document.getElementById('export-dialog').close()`);
  });

  test('Fit zooms to the selection, then to all of the drawing, in turn', async () => {
    const fit = async () => {
      await slowTap(await middle('#btn-fit'));
      await h.runTimers(1000);
      await h.settle();
      return view();
    };
    const near = (a, b) => ['x', 'y', 'w', 'h'].every((key) => Math.abs(a[key] - b[key]) < b.w * 0.01);
    const all = await fit();
    assert.ok(near(await fit(), all), 'with nothing selected, Fit shows all of the drawing');
    await slowTap(await center('RD'));
    const close = await fit();
    assert.ok(close.w < all.w * 0.9, `nearer to the selection: ${close.w} of ${all.w}`);
    assert.deepEqual(await selection(), ['RD']);
    await h.key('F', { shiftKey: true });
    await h.runTimers(1000);
    await h.settle();
    assert.ok(near(await view(), close), 'the view that Shift+F gives');
    assert.ok(near(await fit(), all), 'the second tap shows all of the drawing');
    assert.ok(near(await fit(), close), 'the third tap goes back to the selection');
  });

  test('the touch bar shows for touch and goes for the mouse; its buttons act on the selection', async () => {
    const bar = () => h.evaluate(`(() => { const b = document.getElementById('touch-bar'); return b.hidden ? null : [...b.querySelectorAll('button:not(:disabled)')].map((el) => el.id); })()`);
    const press = async (id) => {
      const p = await h.evaluate(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await slowTap(p);
    };
    await slowTap(paper);
    assert.deepEqual(await bar(), ['touch-select-more']);
    await slowTap(await center('RD'));
    assert.deepEqual(await bar(), ['touch-select-more', 'touch-rotate', 'touch-mirror', 'touch-copy', 'touch-delete', 'touch-menu', 'touch-cancel']);
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.view.x += 3000; })`);
    await press('btn-fit');
    await h.runTimers(1000);
    const part = await center('RD');
    assert.ok(part.x > 0 && part.x < 1180, 'Fit shows the selection again');
    await press('btn-fit'); // all of the drawing, for the taps below
    await h.runTimers(1000);
    const rotation = await ed(`c.components.get('RD').transform.rotation`);
    await press('touch-rotate');
    assert.equal(await ed(`c.components.get('RD').transform.rotation`), (rotation + 90) % 360);
    await h.click('#btn-undo');
    await press('touch-select-more');
    await slowTap(await center('RD'));
    await slowTap(await center('M1'));
    assert.deepEqual(await selection(), ['M1', 'RD']);
    await press('touch-cancel');
    assert.deepEqual(await selection(), []);
    await press('touch-select-more');
    const box = await ed(`c.components.get('VIN').bboxWorld()`);
    await finger(await at(box.x - 60, box.y - 60), await at(box.x + box.w + 60, box.y + box.h + 60));
    await h.settle();
    assert.deepEqual(await selection(), ['VIN'], 'a drag selects with a box');
    await press('touch-select-more');
    await press('touch-delete');
    assert.equal(await ed(`c.components.has('VIN')`), false);
    await h.mouse('mousePressed', paper.x, paper.y);
    await h.mouse('mouseReleased', paper.x, paper.y);
    assert.equal(await bar(), null);
  });

  test('in the highlight tool, the touch bar removes all highlights', async () => {
    await slowTap(paper);
    await slowTap(await middle('#btn-mode-highlight'));
    assert.equal(await h.evaluate(`document.getElementById('touch-clear-highlights').disabled`), false);
    await slowTap(await at(200, -160)); // the wire to VOUT
    assert.ok(await ed('c.netHighlights.size') > 0);
    await slowTap(await middle('#touch-clear-highlights'));
    assert.equal(await ed('c.netHighlights.size'), 0);
    await h.key('Escape');
    await h.settle();
    // The action of the tool goes with the tool.
    assert.equal(await h.evaluate(`getComputedStyle(document.getElementById('touch-clear-highlights')).display`), 'none');
  });

  test('a tap of the highlight tool on a part leaves no pin handles on it', async () => {
    await slowTap(await middle('#btn-mode-highlight'));
    await slowTap(await center('M1'));
    const pins = () => h.evaluate(`document.querySelectorAll('.gesture-pin').length`);
    assert.equal(await pins(), 0);
    await slowTap(await middle('#btn-mode-select'));
    assert.equal(await pins(), 0);
  });

  test('a menu row that a finger touches keeps its look, as in a native list', async () => {
    await slowTap(paper);
    await slowTap(await middle('#btn-document-menu'));
    assert.equal(await h.evaluate(`document.getElementById('document-menu').hidden`), false);
    // A touch leaves a hover on the row under the finger, as in Safari.
    const visibleRow = `[...document.querySelectorAll('#document-menu [role="menuitem"]:not(:disabled)')].find((b) => b.getClientRects().length)`;
    const row = await h.evaluate(`(() => { const r = ${visibleRow}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: row.x, y: row.y });
    await h.passTime(300);
    assert.equal(await h.evaluate(`${visibleRow}.matches(':hover')`), true);
    const lit = await h.evaluate(`[...document.querySelectorAll('#document-menu button')].filter((b) => b.getClientRects().length && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)').map((b) => b.textContent.trim())`);
    assert.deepEqual(lit, []);
    assert.equal(await h.evaluate(`document.activeElement.id`), 'document-menu');
    await h.evaluate(`document.getElementById('btn-document-menu').click()`);
  });

  test('a tall window ends above the touch bar, and has its own height again without the bar', async () => {
    await slowTap(paper);
    await h.key('S', { shiftKey: true });
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await h.settle();
    const bottoms = () => h.evaluate(`[document.getElementById('analysis-dialog').getBoundingClientRect().bottom, document.getElementById('touch-bar').getBoundingClientRect().top, document.querySelector('.canvas-pane').getBoundingClientRect().bottom]`);
    const [bottom, bar] = await bottoms();
    assert.ok(bottom < bar, `${bottom} above ${bar}`);
    const far = await at(-200, 200);
    await h.mouse('mousePressed', far.x, far.y);
    await h.mouse('mouseReleased', far.x, far.y);
    await h.settle();
    const [free, , pane] = await bottoms();
    assert.ok(pane - free < 16, `${free} at the bottom of ${pane}`);
    await h.click('#analysis-dialog .floating-window-close');
  });

  test('a tool strip: a second tap or a hold opens it, and a tap elsewhere only closes it', async () => {
    const open = () => h.evaluate(`!document.getElementById('wire-flyout').hidden`);
    await slowTap(await middle('#btn-mode-wire'));
    await h.settle();
    assert.equal(await open(), false, 'the first tap takes the tool');
    assert.equal(await ed('!!e.wire'), true);
    await slowTap(await middle('#btn-mode-wire'));
    assert.equal(await open(), true);
    await slowTap(paper);
    assert.equal(await open(), false);
    assert.equal(await ed('!!e.wire && !e.wire.source'), true, 'that tap starts no wire');
    await slowTap(await middle('#btn-mode-select'));
    const annotate = await middle('#btn-rail-annotate');
    await hold(annotate);
    await touch('touchEnd');
    await h.passTime(1000);
    const strip = () => h.evaluate(`!document.getElementById('rail-flyout').hidden`);
    assert.equal(await strip(), true, 'a hold opens it, and it stays');
    assert.equal(await ed('e.labelMode'), null, 'the hold takes no tool');
    await slowTap(await middle('#panel-filter'));
    assert.equal(await strip(), false, 'a tap outside the drawing closes it too');
  });

  test('the parts list has a text field: a tap types into it, and Enter picks', async () => {
    await slowTap(paper);
    await h.key('i');
    await h.until(`!!document.querySelector('.insert-menu-search')`);
    const focused = () => h.evaluate(`document.activeElement.className`);
    assert.notEqual(await focused(), 'insert-menu-search', 'the tablet keyboard stays away until a tap asks for it');
    await h.key('c');
    assert.equal(await h.evaluate(`document.querySelector('.insert-menu-search').value`), 'c', 'the drawing has the keyboard, the field shows its text');
    await h.key('Backspace');
    await slowTap(await middle('.insert-menu-search'));
    assert.equal(await focused(), 'insert-menu-search');
    const top = () => h.evaluate(`document.querySelector('.insert-menu-search').getBoundingClientRect().top`);
    const before = await top();
    await h.send('Input.insertText', { text: 'nmos' });
    await h.settle();
    assert.equal(await focused(), 'insert-menu-search', 'the list changes, the field keeps the text cursor');
    assert.equal(await top(), before, 'and its place');
    assert.match(await h.evaluate(`document.querySelector('.insert-menu-item.active').textContent`), /NMOS/);
    await h.key('Enter');
    assert.equal(await ed('e.pendingPlace?.type'), 'nmos');
    assert.equal(await h.evaluate(`document.activeElement.id`), 'canvas');
  });

  test('the controls grow for a finger and shrink for the mouse', async () => {
    const sizes = () => h.evaluate(`['#btn-undo', '#btn-mode-wire', '#btn-settings'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); })`);
    await slowTap(paper);
    assert.deepEqual(await sizes(), [44, 44, 44]);
    assert.equal(await h.evaluate(`getComputedStyle(document.getElementById('panel-filter')).fontSize`), '16px', 'Safari zooms the page to a smaller field');
    await mouseInput();
    for (const size of await sizes()) assert.ok(size < 40, `${size}`);
  });

  test('the menu of a wire selects its whole net; a submenu opens in place and the menu stays in the window', async () => {
    const wire = await at(-200, 0);
    await slowTap(wire);
    assert.deepEqual(await ed('[e.selectedNets.size, e.selectedWires.size]'), [0, 1], 'a tap selects the segment');
    await tap(wire);
    await tap(wire);
    await h.passTime(1000);
    await slowTap(await menuItem('Select whole net'));
    assert.deepEqual(await ed('[e.selectedNets.size, e.selectedWires.size, e.selectedWire]'), [1, 0, null]);
    assert.equal(await menuOpen(), false);
    const rd = await center('RD');
    await openMenuOf(rd);
    const frame = () => h.evaluate(`(() => { const m = document.getElementById('component-context-menu'); const r = m.getBoundingClientRect(); return { inside: r.top >= 0 && r.bottom <= innerHeight, wide: m.scrollWidth <= m.clientWidth }; })()`);
    assert.deepEqual(await frame(), { inside: true, wide: true });
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu > button, #component-context-menu > div > button')].find((b) => b.textContent.startsWith('Select')).scrollIntoView({ block: 'center' })`);
    await slowTap(await menuItem('Select'));
    const sub = () => h.evaluate(`(() => { const s = document.querySelector('#component-context-menu .context-submenu.open'); if (!s) return null; return { below: s.getBoundingClientRect().top >= s.previousElementSibling.getBoundingClientRect().bottom - 1, position: getComputedStyle(s).position }; })()`);
    assert.deepEqual(await sub(), { below: true, position: 'static' });
    assert.deepEqual(await frame(), { inside: true, wide: true });
    await slowTap(await menuItem('Select'));
    assert.equal(await sub(), null, 'a tap on its row closes it');
    await h.key('Escape');
  });

  test('a finger on a part and taps of a second one select more; a tap and then a drag selects with a box', async () => {
    const [a, b] = await ed(`[...c.components.values()].slice(0, 2).map((p) => p.refdes)`);
    await slowTap(paper);
    const first = await center(a);
    const second = await center(b);
    await touch('touchStart', first);
    // Fingers that land together are a tap of two (undo), not a pick.
    await h.passTime(200);
    await touch('touchStart', first, second);
    await liftSecond(second);
    await h.settle();
    assert.deepEqual(await selection(), [a, b].sort());
    await touch('touchEnd');
    await h.settle();
    await h.passTime(1000);
    assert.deepEqual(await selection(), [a, b].sort(), 'the lift of the first finger keeps them');
    assert.equal(await menuOpen(), false);
    await slowTap(paper);
    assert.deepEqual(await selection(), []);
    const before = await view();
    const all = await ed(`(() => { const r = [...c.components.values()].map((p) => p.bboxWorld()); return { x: Math.max(...r.map((q) => q.x + q.w)), y: Math.max(...r.map((q) => q.y + q.h)) }; })()`);
    const one = await ed(`c.components.get('${a}').bboxWorld()`);
    const from = await at(one.x - 30, one.y - 30);
    const to = await at(one.x + one.w + 30, one.y + one.h + 30);
    assert.ok(all.x > one.x);
    await finger(from);
    await finger(from, to);
    await h.settle();
    assert.ok((await selection()).includes(a));
    assert.deepEqual(await view(), before, 'the view stays');
    await slowTap(paper);
  });

  test('a hold on a row of the side panel opens its menu', async () => {
    await h.evaluate(`document.querySelector('.side-panel').hidden`);
    const row = await middle('.row[data-hold-menu]');
    await hold(row);
    assert.equal(await menuOpen(), true);
    await touch('touchEnd');
    await h.settle();
    assert.equal(await menuOpen(), true, 'the lift keeps it');
    await h.passTime(1000);
    await h.key('Escape');
    await slowTap(paper);
  });

  test('a hold on a button shows its name and does not press it', async () => {
    const before = await ed('e.showGrid');
    const notes = await middle('#btn-settings');
    await hold(notes);
    assert.equal(await h.evaluate(`document.querySelector('.touch-tip')?.textContent`), 'Settings');
    await touch('touchEnd');
    await h.settle();
    assert.equal(await h.evaluate(`document.getElementById('settings-menu').hidden`), true);
    await h.runTimers(2000);
    assert.equal(await h.evaluate(`!!document.querySelector('.touch-tip')`), false);
    await h.passTime(1000);
    await slowTap(notes);
    assert.equal(await h.evaluate(`document.getElementById('settings-menu').hidden`), false, 'the next tap presses it');
    await slowTap(notes);
    assert.equal(await ed('e.showGrid'), before);
    // A swatch shows the name of its color.
    await h.evaluate(`(() => { const b = document.createElement('button'); b.className = 'swatch'; b.id = 'tip-swatch'; b.setAttribute('aria-label', 'Red'); Object.assign(b.style, { position: 'fixed', left: '300px', top: '300px', width: '40px', height: '40px', zIndex: 99 }); document.body.append(b); })()`);
    await h.passTime(1000);
    await hold(await middle('#tip-swatch'));
    assert.equal(await h.evaluate(`document.querySelector('.touch-tip')?.textContent`), 'Red');
    await touch('touchEnd');
    await h.runTimers(2000);
    await h.evaluate(`document.getElementById('tip-swatch').remove()`);
  });

  test('two fingers zoom a plot along their axis, a tap reads it, and a double tap fits it', async () => {
    await h.evaluate(`${h.module('plot-view.js')}.then((m) => {
      const plot = window.__plot = m.createPlotView({ height: 300 });
      Object.assign(plot.el.style, { position: 'fixed', left: '300px', top: '200px', width: '500px', zIndex: 900, background: 'white' });
      document.body.append(plot.el);
      plot.set({ key: 'a', x: { label: 'x' }, y: { label: 'y' }, series: [{ label: 'out', points: Array.from({ length: 50 }, (_, i) => [i, i * 2]) }] });
      plot.fit();
    })`);
    await h.settle();
    const mid = { x: 560, y: 350 };
    const readout = () => h.evaluate(`(() => { const r = window.__plot.el.querySelector('[class*=readout]'); return r && !r.hidden ? r.textContent : ''; })()`);
    await tap(mid);
    assert.match(await readout(), /out: /, 'what the tap reads stays after the finger');
    await h.passTime(1000);
    assert.equal(await h.evaluate(`window.__plot.zoomed()`), false);
    await pinch(mid, 80, 160);
    const zoom = await h.evaluate(`window.__plot.ownZoom()`);
    assert.ok(zoom?.x && !zoom.y, 'fingers side by side zoom the x axis');
    assert.ok(zoom.x[1] - zoom.x[0] < 35, JSON.stringify(zoom));
    await h.passTime(1000);
    await tap(mid);
    await tap(mid);
    assert.equal(await h.evaluate(`window.__plot.zoomed()`), false);
    await h.evaluate(`window.__plot.el.remove()`);
  });

  test('two fingers zoom a reference window, and a double tap fits it', async () => {
    await h.evaluate(`${h.module('reference-window.js')}.then((m) => m.showStateInReference('amp', ${JSON.stringify(amplifier())}))`);
    await h.until(`[...document.querySelectorAll('.reference-window:not([hidden]) .reference-picture')].some((p) => !p.hidden && p.style.width)`);
    await h.settle();
    const shown = `[...document.querySelectorAll('.reference-window:not([hidden])')].find((w) => !w.querySelector('.reference-picture').hidden)`;
    const width = () => h.evaluate(`parseFloat(${shown}.querySelector('.reference-picture').style.width)`);
    const mid = await h.evaluate(`(() => { const r = ${shown}.querySelector('.reference-viewport').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const fitted = await width();
    await pinch(mid, 60, 120);
    assert.ok(Math.abs((await width()) / fitted - 2) < 0.05, `${await width()} from ${fitted}`);
    await h.passTime(1000);
    await tap(mid);
    await tap(mid);
    assert.ok(Math.abs((await width()) - fitted) < 1);
    await h.evaluate(`document.querySelectorAll('.reference-window:not([hidden]) .floating-window-close').forEach((b) => b.click())`);
  });

  test('a tap of two fingers undoes and one of three redoes, and the view stays', async () => {
    await h.evaluate(`window.__run('add resistor R9 --at 800 800')`);
    // The label of the new part is measured in the next frame, and a fitted
    // view then fits again: the taps start after that.
    await h.settle();
    const has = () => ed(`c.components.has('R9')`);
    const fingers = async (count) => {
      const points = [0, 1, 2].slice(0, count).map((i) => ({ x: paper.x + 90 * i, y: paper.y }));
      const before = await view();
      for (let i = 1; i <= count; i += 1) await touch('touchStart', ...points.slice(0, i));
      await touch('touchEnd');
      await h.settle();
      assert.deepEqual(await view(), before, 'the view stays');
    };
    await fingers(2);
    assert.equal(await has(), false);
    await fingers(3);
    assert.equal(await has(), true);
    // On a part too: the hand does not look for paper.
    const [part, far] = [await center('M1'), await center('RD')];
    await touch('touchStart', part);
    await touch('touchStart', part, far);
    await touch('touchEnd');
    await h.settle();
    assert.equal(await has(), false);
  });

  test('Undo and Redo are always in the toolbar, and dim when there is nothing to take back', async () => {
    const state = () => h.evaluate(`['btn-undo', 'btn-redo'].map((id) => { const b = document.getElementById(id); return b.offsetWidth > 0 && !b.disabled; })`);
    while ((await ed('e.history.length')) > 0) await h.key('u');
    await h.evaluate(`window.__run('add resistor R9 --at 800 800')`);
    await h.settle();
    assert.deepEqual(await state(), [true, false]);
    while ((await ed('e.history.length')) > 0) await h.click('#btn-undo');
    await h.settle();
    assert.equal(await ed(`c.components.has('R9')`), false);
    assert.deepEqual(await state(), [false, true]);
    await h.click('#btn-redo');
    await h.settle();
    assert.equal(await ed(`c.components.has('R9')`), true);
    for (const width of [1180, 820, 600]) {
      await h.send('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 1, mobile: false });
      await h.settle();
      assert.ok(await h.evaluate(`['btn-undo', 'btn-redo'].every((id) => { const r = document.getElementById(id).getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth; })`), `at ${width}`);
    }
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await h.settle();
  });

  test('a ghost that a finger drags to an edge moves the view, until the finger lifts', async () => {
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.beginPlacing('resistor'))`);
    const pane = await h.evaluate(`(() => { const r = document.querySelector('.canvas-pane').getBoundingClientRect(); return { right: r.right, y: r.top + r.height / 2 }; })()`);
    const before = await view();
    await touch('touchStart', { x: pane.right - 300, y: pane.y });
    for (const x of [250, 150, 60, 3]) await touch('touchMove', { x: pane.right - x, y: pane.y });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.view.x > ${before.x} + 80)`);
    // A second finger holds the view: it turns the ghost.
    const edge = { x: pane.right - 3, y: pane.y };
    const still = async (why) => {
      await h.settle();
      const now = await view();
      await h.settle();
      assert.equal((await view()).x, now.x, why);
    };
    await touch('touchStart', edge, { x: edge.x - 120, y: edge.y });
    await still('two fingers');
    await touch('touchEnd');
    await still('no finger');
  });

  test('Copy on the touch bar, then one drag: the copy stays where the finger lets go', async () => {
    const count = await ed('c.components.size');
    const was = await origin('RD');
    const from = await center('RD');
    await slowTap(from);
    await slowTap(await middle('#touch-copy'));
    await finger(from, { x: from.x + 160, y: from.y });
    await h.settle();
    await h.click('#btn-mode-select');
    assert.equal(await ed('c.components.size'), count + 1);
    const copy = await ed(`(() => { const t = [...c.components.values()].at(-1).transform; return { x: t.x, y: t.y }; })()`);
    assert.ok(copy.x > was.x && copy.y === was.y, JSON.stringify({ was, copy }));
    await h.click('#btn-undo');
    assert.equal(await ed('c.components.size'), count, 'one undo entry');
  });

  test('Finish ends an arrow, a line, and a wire at the last point that the finger tapped', async () => {
    // A free place in view: a corner, a leg, and a second leg.
    const spots = [{ x: 200, y: 80 }, { x: 320, y: 80 }, { x: 320, y: 160 }];
    const drawn = {
      arrow: `[...c.labels.values()].filter((l) => l.kind === 'arrow').at(-1)?.points`,
      line: `[...c.labels.values()].filter((l) => l.kind === 'line').at(-1)?.points`,
      wire: `[...c.nets.values()].flatMap((n) => [n.route, ...(n.branches ?? [])]).find((w) => w?.some((p) => p.x === 200 && p.y === 80))`,
    };
    for (const [tool, points] of Object.entries(drawn)) {
      await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
      await h.evaluate(`document.getElementById('btn-mode-${tool}').click()`);
      for (const spot of spots) await slowTap(await at(spot.x, spot.y));
      await slowTap(await middle('#touch-finish'));
      const got = await ed(`(${points} ?? []).map(({ x, y }) => ({ x, y }))`);
      assert.deepEqual(got, spots, tool);
      for (let i = 0; i < 3; i += 1) await h.key('Escape');
    }
  });

  test('a tap on a toolbar moves no draft and no ghost: the finger has no hover', async () => {
    const spot = { x: 240, y: 80 };
    const tools = {
      arrow: `document.getElementById('btn-mode-arrow').click()`,
      line: `document.getElementById('btn-mode-line').click()`,
      box: `document.getElementById('btn-mode-box').click()`,
      wire: `document.getElementById('btn-mode-wire').click()`,
      'net label': `document.getElementById('btn-mode-net-label').click()`,
      text: `document.getElementById('btn-mode-annotation').click()`,
    };
    for (const [name, arm] of Object.entries(tools)) {
      await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
      await h.evaluate(arm);
      const here = await at(spot.x, spot.y);
      if (name !== 'net label' && name !== 'text') await slowTap(here);
      const before = await ed('({ ...e.cursor })');
      // The middle of the bar's edge does no action, and a button does its own.
      for (const id of ['#touch-bar', '#touch-select-more', '#touch-rotate']) {
        await slowTap(await middle(id));
        assert.deepEqual(await ed('({ ...e.cursor })'), before, `${name}, ${id}`);
      }
      await h.evaluate(`document.getElementById('touch-select-more').getAttribute('aria-pressed') === 'true' && document.getElementById('touch-select-more').click()`);
      for (let i = 0; i < 3; i += 1) await h.key('Escape');
    }
  });

  test('Rotate and Mirror on the touch bar turn a ghost and leave it in its place', async () => {
    const from = await center('RD');
    await slowTap(from);
    await slowTap(await middle('#touch-copy'));
    const ghost = () => ed('({ mode: e.drag?.mode, x: e.cursor.x, y: e.cursor.y })');
    await slowTap(from);
    const before = await ghost();
    assert.equal(before.mode, 'copyghost');
    for (const id of ['#touch-mirror', '#touch-rotate']) {
      await slowTap(await middle(id));
      assert.deepEqual(await ghost(), before, id);
    }
  });
});
