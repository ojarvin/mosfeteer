/** Fingers on the drawing (touch-input.js, main.js): the view, taps, holds,
 *  drags, the touch bar, the insert menu's list, and the toolbar's Undo and
 *  Redo. */

import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('touch', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier() }, width: 1180, height: 820 });
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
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
  let paper; // a point with nothing under it

  beforeEach(async () => {
    await h.passTime(1000);
    await h.evaluate(`document.getElementById('touch-select-more').getAttribute('aria-pressed') === 'true' && document.getElementById('touch-select-more').click()`);
    await h.open('amp');
    for (let i = 0; i < 3; i += 1) await h.key('Escape');
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    paper = await at(240, 120);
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

  test('a second finger takes back a part on its way', async () => {
    const from = await center('M1');
    const before = await origin('M1');
    const history = await ed('e.history.length');
    await touch('touchStart', from);
    for (let k = 1; k <= 5; k += 1) await touch('touchMove', { x: from.x + 20 * k, y: from.y });
    await h.settle();
    assert.notDeepEqual(await origin('M1'), before);
    await touch('touchStart', { x: from.x + 100, y: from.y }, { x: from.x + 100, y: from.y + 80 });
    await touch('touchEnd');
    await h.settle();
    assert.deepEqual(await origin('M1'), before);
    assert.equal(await ed('e.history.length'), history);
  });

  test('one finger moves the view from paper and a part from the part, one undo step', async () => {
    const before = await view();
    await finger(paper, { x: paper.x - 100, y: paper.y });
    await h.settle();
    const after = await view();
    assert.ok(after.x > before.x);
    assert.equal(after.w, before.w);
    const start = await origin('M1');
    const from = await center('M1');
    const history = await ed('e.history.length');
    await finger(from, { x: from.x + 150, y: from.y });
    await h.settle();
    assert.ok((await origin('M1')).x > start.x);
    assert.equal(await ed('e.history.length'), history + 1);
  });

  test('a tap selects and a double tap opens the menu; on paper it opens the parts list', async () => {
    const m1 = await center('M1');
    await slowTap(m1);
    assert.deepEqual(await selection(), ['M1']);
    assert.equal(await menuOpen(), false);
    await slowTap(paper);
    assert.deepEqual(await selection(), []);
    await tap(m1);
    await tap(m1);
    assert.equal(await menuOpen(), true);
    await h.key('Escape');
    await h.passTime(1000);
    await slowTap(paper);
    assert.equal(await insertBody(), null);
    await tap(paper);
    await tap(paper);
    assert.ok(await insertBody());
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
    await h.evaluate(`document.querySelector('.insert-menu-body').scrollTop = 900`);
    await h.evaluate(`${h.module('main.js')}.then((m) => m.render())`);
    assert.equal((await insertBody()).top, 900);
    await h.key('ArrowDown');
    await h.settle();
    const shown = await h.evaluate(`(() => { const b = document.querySelector('.insert-menu-body').getBoundingClientRect(); const i = document.querySelector('.insert-menu-item.active').getBoundingClientRect(); return i.top >= b.top - 1 && i.bottom <= b.bottom + 1; })()`);
    assert.ok(shown, 'the arrow keys bring their entry into view');
    await h.key('n');
    await h.key('m');
    assert.match(await h.evaluate(`document.querySelector('.insert-menu-item.active').textContent`), /NMOS/);
  });

  test('a part and a wire land where the finger lets go', async () => {
    const count = await ed('c.components.size');
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.beginPlacing('resistor'))`);
    const target = await at(400, 320);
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

  test('the touch bar shows for touch and goes for the mouse; its buttons act on the selection', async () => {
    const bar = () => h.evaluate(`(() => { const b = document.getElementById('touch-bar'); return b.hidden ? null : [...b.querySelectorAll('button:not(:disabled)')].map((el) => el.id); })()`);
    const press = async (id) => {
      const p = await h.evaluate(`(() => { const r = document.getElementById('${id}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await slowTap(p);
    };
    await slowTap(paper);
    assert.deepEqual(await bar(), ['touch-select-more']);
    await slowTap(await center('RD'));
    assert.deepEqual(await bar(), ['touch-select-more', 'touch-rotate', 'touch-mirror', 'touch-delete', 'touch-cancel']);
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
});
