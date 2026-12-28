// The small-screen layout (compact-layout.js) on a phone-sized window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './harness.js';
import { amplifier, modulator, wideAmplifier, withBeats } from './fixtures.js';

const PHONE = { width: 390, height: 844 };

async function phone(h, { width, height } = PHONE) {
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await h.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await h.settle();
}

/** A computer's wide window: a mouse is its main pointer. */
async function computer(h) {
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.settle();
}

/** Where a surface floats on a phone, beside the dock: the dock's edges,
 *  the room down to the dock, and the surface's corner radius. */
const floatBox = (h, sel) => h.evaluate(`(() => {
  const el = document.querySelector('${sel}');
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('.mode-group.mode-toolbar').getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(r.right), dockLeft: Math.round(dock.left), dockRight: Math.round(dock.right), gap: Math.round(dock.top - r.bottom), radius: parseFloat(getComputedStyle(el).borderBottomLeftRadius) };
})()`);

/** A surface floats as the dock does: inset as it, clear above it, round. */
function assertFloats(box, what) {
  assert.ok(Math.abs(box.left - box.dockLeft) <= 1 && Math.abs(box.right - box.dockRight) <= 1, `${what} is at ${box.left}..${box.right}, the dock at ${box.dockLeft}..${box.dockRight}`);
  assert.ok(box.gap >= 4, `${what} is ${box.gap} px above the dock`);
  assert.ok(box.radius > 20, `the corner of ${what} is ${box.radius} px`);
}

function helpers(h) {
  const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
  const tapAt = async (p) => {
    await touch('touchStart', p);
    await touch('touchEnd');
    await h.settle();
    await h.passTime(800);
    await h.settle();
  };
  const mid = (sel) => h.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const tap = async (sel) => tapAt(await mid(sel));
  const world = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const tool = () => h.evaluate(`${h.module('main.js')}.then((m) => m.interactionState().toolbar)`);
  const shown = (sel) => h.evaluate(`(() => { const el = document.querySelector('${sel}'); const r = el.getBoundingClientRect(); return !el.closest('[hidden]') && getComputedStyle(el).display !== 'none' && r.width > 0; })()`);
  return { tapAt, tap, mid, world, tool, shown };
}

test('the tools, Fit, and the menu button of the top bar have one ink, and the active tool has its own', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    for (const dark of [false, true]) {
      await h.evaluate(`document.documentElement.classList.toggle('dark', ${dark})`);
      await h.runTimers(500);
      const [insert, wire, fit, select] = await h.evaluate(`['#btn-mode-place', '#btn-mode-wire', '#btn-fit', '#btn-mode-select'].map((sel) => { const el = document.querySelector(sel); return el && getComputedStyle(el).color; })`);
      assert.ok(fit, 'Fit is there');
      assert.deepEqual([insert, wire], [fit, fit]);
      assert.notEqual(select, fit);
    }
  } finally {
    await h.stop();
  }
});

test('a phone gets the top bar, the dock at the bottom, and the tools strip', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, mid, tool, shown } = helpers(h);
    assert.equal(await h.evaluate(`document.documentElement.dataset.layout`), 'compact');
    // The top bar is one row, and the dock fills the bottom edge.
    const bars = await h.evaluate(`(() => {
      const top = document.querySelector('.toolbar').getBoundingClientRect();
      const dock = document.querySelector('.mode-group.mode-toolbar').getBoundingClientRect();
      return { top: top.height, dockBottom: dock.bottom, dockWidth: dock.width };
    })()`);
    assert.ok(bars.top < 70, `top bar is ${bars.top} px high`);
    // The dock floats: a capsule clear of the edges of the screen.
    assert.ok(bars.dockBottom < PHONE.height - 4 && bars.dockBottom > PHONE.height - 40, `dock ends at ${bars.dockBottom}`);
    assert.ok(bars.dockWidth > PHONE.width - 60 && bars.dockWidth < PHONE.width - 8, `dock is ${bars.dockWidth} px wide`);
    assert.ok(await h.evaluate(`parseFloat(getComputedStyle(document.querySelector('.mode-group.mode-toolbar')).borderTopLeftRadius) > 20`), 'the dock is round');
    for (const sel of ['#btn-mode-select', '#btn-rail-tools', '#btn-rail-annotate']) assert.ok(await shown(sel), sel);
    // The controls without a slot are in the tools strip.
    assert.equal(await h.evaluate(`document.getElementById('tools-flyout').contains(document.getElementById('btn-mode-align'))`), true);
    await tap('#btn-rail-tools');
    assert.equal(await h.evaluate(`document.getElementById('tools-flyout').hidden`), false);
    const strip = await mid('#tools-flyout');
    assert.ok(strip.y < (await mid('#btn-rail-tools')).y, 'the strip is above the dock');
    await tap('#btn-mode-align');
    assert.equal(await tool(), 'align');
    assert.equal(await h.evaluate(`document.getElementById('btn-rail-tools').getAttribute('aria-pressed')`), 'true');
    assert.equal(await h.evaluate(`document.getElementById('tools-flyout').hidden`), true);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the selection bar shows for a selection, and More opens its menu', async () => {
  const h = await start({ docs: { amp: amplifier(), 'A folded cascode amplifier with a long name, revision 3': amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    const { tapAt, tap, world, shown } = helpers(h);
    assert.equal(await shown('#touch-bar'), false, 'no selection, no bar');
    const b = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('M1').bboxWorld())`);
    await tapAt(await world(b.x + b.w / 2, b.y + b.h / 2));
    assert.deepEqual(await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.multi])`), ['M1']);
    assert.equal(await shown('#touch-bar'), true);
    for (const sel of ['#touch-rotate', '#touch-mirror', '#touch-copy', '#touch-delete', '#touch-menu']) assert.ok(await shown(sel), sel);
    // A long design name in the list of links does not make the menu scroll sideways.
    await tap('#touch-menu');
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith('Link to')).click()`);
    await h.settle();
    const over = await h.evaluate(`(() => { const list = document.querySelector('.context-submenu-scroll.open'); return list.scrollWidth - list.clientWidth; })()`);
    assert.ok(over <= 0, `the list of designs is ${over} px too wide`);
    await tapAt({ x: 40, y: 90 });
    // A tap on the dimmed drawing closes the menu, and keeps the selection.
    for (const [button, menu] of [['#touch-menu', 'component-context-menu'], ['#btn-document-menu', 'document-menu']]) {
      const open = () => h.evaluate(`!document.getElementById('${menu}').hidden`);
      await tap(button);
      assert.equal(await open(), true);
      await tapAt({ x: 40, y: 90 });
      assert.equal(await open(), false);
      assert.deepEqual(await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.multi])`), ['M1'], menu);
    }
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('the phone menu has the actions of the hidden top-bar buttons', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, shown } = helpers(h);
    assert.equal(await shown('#btn-settings'), false);
    await tap('#btn-document-menu');
    assert.equal(await shown('#document-menu [data-proxy-for="btn-settings"]'), true);
    const sheet = await h.evaluate(`(() => { const r = document.getElementById('document-menu').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; })()`);
    assert.ok(sheet.left >= 0 && sheet.right <= PHONE.width, `the menu is in the window: ${JSON.stringify(sheet)}`);
    await tap('#document-menu [data-proxy-for="btn-settings"]');
    assert.equal(await shown('#settings-menu'), true);
    assertFloats(await floatBox(h, '#settings-menu'), 'the settings menu');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a tablet has the layout of a phone, its cards and dock as wide as a phone\'s, in the middle', async () => {
  const h = await start({ docs: { amp: amplifier() }, width: 820, height: 1180 });
  try {
    await phone(h, { width: 820, height: 1180 });
    await h.open('amp');
    const { tap } = helpers(h);
    assert.equal(await h.evaluate(`document.documentElement.dataset.layout`), 'compact');
    const middle = (sel) => h.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { width: Math.round(r.width), left: Math.round(r.left), right: Math.round(innerWidth - r.right) }; })()`);
    const dock = await middle('.mode-group.mode-toolbar');
    assert.ok(dock.width <= 480 && Math.abs(dock.left - dock.right) <= 1, JSON.stringify(dock));
    await tap('#btn-document-menu');
    const menu = await middle('#document-menu');
    assert.ok(menu.width <= 600 && Math.abs(menu.left - menu.right) <= 1, JSON.stringify(menu));
    await tap('#btn-document-menu');
    // On its side too: the dock is a rail at the left, as on a phone.
    await phone(h, { width: 1180, height: 820 });
    assert.equal(await h.evaluate(`document.documentElement.dataset.orientation`), 'landscape');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a computer\'s wide window puts each moved control back in its own place', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const homes = `(() => ['btn-mode-align', 'btn-mode-net-label', 'touch-select-more'].map((id) => document.getElementById(id).parentElement.id || document.getElementById(id).parentElement.className))()`;
    await computer(h);
    const wide = await h.evaluate(homes);
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-layout')`), false);
    await phone(h);
    assert.equal(await h.evaluate(`document.documentElement.dataset.layout`), 'compact');
    await computer(h);
    assert.deepEqual(await h.evaluate(homes), wide);
    // A phone on its side uses the layout too.
    await phone(h, { width: 844, height: 390 });
    assert.equal(await h.evaluate(`document.documentElement.dataset.layout`), 'compact');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the parts list sits above the dock, and a tap outside or on Insert closes it', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap, tool } = helpers(h);
    const open = () => h.evaluate(`!!document.getElementById('insert-menu')`);
    await tap('#btn-mode-place');
    assert.equal(await open(), true);
    assertFloats(await floatBox(h, '#insert-menu'), 'the parts list');
    // The field does not take the keyboard.
    assert.equal(await h.evaluate(`document.activeElement?.tagName === 'INPUT'`), false);
    await tapAt({ x: 200, y: 140 });
    assert.equal(await open(), false);
    assert.equal(await tool(), 'normal');
    await tap('#btn-mode-place');
    assert.equal(await open(), true);
    await tap('#btn-mode-place');
    assert.equal(await open(), false);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('in a narrow window, a click on a category of the parts list leaves the keys on the filter', async () => {
  const h = await start({ docs: { amp: amplifier() }, width: 500, height: 800 });
  try {
    await h.open('amp');
    await h.key('i');
    await h.settle();
    const { mid } = helpers(h);
    const category = await mid('.insert-menu-categories button:nth-child(2)');
    await h.mouse('mousePressed', category.x, category.y);
    await h.mouse('mouseReleased', category.x, category.y);
    assert.ok(await h.evaluate(`document.querySelector('.insert-menu-body').scrollTop`) > 0, 'the list goes to the category');
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'r', text: 'r' });
    assert.equal(await h.evaluate(`document.querySelector('.insert-menu-search').value`), 'r');
    await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
    await h.settle();
    assert.equal(await h.evaluate(`!!document.querySelector('.insert-menu')`), false);
  } finally {
    await h.stop();
  }
});

test('on a phone a new design does not focus its name field', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap } = helpers(h);
    await tap('#btn-document-menu');
    await tap('#document-menu [data-proxy-for="btn-new-document"]');
    await h.until(`document.getElementById('circuit-name').value !== 'amp'`);
    assert.notEqual(await h.evaluate(`document.activeElement?.id`), 'circuit-name');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone a window is a sheet above the dock: a tap folds it, a drag sets its height, one shows at a time', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap } = helpers(h);
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
    const openFromMenu = async (id) => {
      await tap('#btn-document-menu');
      await tap('#document-menu [data-menu-group="windows"]');
      await h.evaluate(`document.querySelector('#document-menu [data-proxy-for="${id}"]').scrollIntoView({ block: 'center' })`);
      await tap(`#document-menu [data-proxy-for="${id}"]`);
    };
    const sheet = (sel) => h.evaluate(`(() => {
      const el = document.querySelector('${sel}');
      const r = el.getBoundingClientRect();
      const dock = document.querySelector('.mode-group.mode-toolbar').getBoundingClientRect();
      return { shown: !el.hidden && r.height > 0, front: el.hasAttribute('data-sheet-front'), detent: el.dataset.detent, h: Math.round(r.height), w: Math.round(r.width), gap: Math.round(dock.top - r.bottom) };
    })()`);
    await openFromMenu('btn-window-notes');
    const notesSel = await h.evaluate(`(() => { const el = [...document.querySelectorAll('.canvas-pane > .floating-window')].find((w) => !w.hidden); el.id ||= 'phone-test-notes'; return '#' + el.id; })()`);
    let s = await sheet(notesSel);
    assert.deepEqual([s.shown, s.front, s.detent], [true, true, 'half']);
    assertFloats(await floatBox(h, notesSel), 'the notes window');
    const half = s.h;
    const header = `${notesSel} .floating-window-header`;
    // A tap on the title bar folds the sheet to it, and a second tap opens it.
    await tapAt(await h.evaluate(`(() => { const r = document.querySelector('${header}').getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; })()`));
    s = await sheet(notesSel);
    assert.equal(s.detent, 'peek');
    assert.ok(s.h < 80, `folded, it is ${s.h} px high`);
    await tapAt(await h.evaluate(`(() => { const r = document.querySelector('${header}').getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; })()`));
    assert.equal((await sheet(notesSel)).h, half);
    // A drag up takes it to the full height.
    const from = await h.evaluate(`(() => { const r = document.querySelector('${header}').getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 }; })()`);
    await h.gesture(async () => {
      await touch('touchStart', from);
      for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: from.x, y: from.y - k * 50 });
      await touch('touchEnd');
    });
    await h.settle();
    await h.passTime(800);
    s = await sheet(notesSel);
    assert.equal(s.detent, 'full');
    assert.ok(s.h > half + 100, `full, it is ${s.h} px high`);
    // A second window takes the screen; closed, it shows the first again.
    await openFromMenu('btn-window-plots');
    assert.equal((await sheet(notesSel)).shown, false);
    const plotsSel = await h.evaluate(`(() => { const el = document.querySelector('.canvas-pane > .floating-window[data-sheet-front]'); el.id ||= 'phone-test-plots'; return '#' + el.id; })()`);
    assert.notEqual(plotsSel, notesSel);
    // Its text names no key: a finger has none.
    assert.doesNotMatch(await h.evaluate(`document.querySelector('${plotsSel} .bode-plots-empty').textContent`), /Shift/);
    // A tab for each open window brings it back.
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('#sheet-tabs [role="tab"]')].map((t) => [t.textContent, t.getAttribute('aria-selected')])`), [['Notes', 'false'], ['Plots', 'true']]);
    await tap(`#sheet-tabs [data-window="${notesSel.slice(1)}"]`);
    assert.equal((await sheet(notesSel)).front, true);
    assert.equal((await sheet(plotsSel)).shown, false);
    await tap(`#sheet-tabs [data-window="${plotsSel.slice(1)}"]`);
    assert.equal((await sheet(plotsSel)).front, true);
    await tap(`${plotsSel} .floating-window-close`);
    assert.equal(await h.evaluate(`document.getElementById('sheet-tabs').hidden`), true);
    s = await sheet(notesSel);
    assert.deepEqual([s.shown, s.front], [true, true]);
    // A wide window has floating windows again.
    await computer(h);
    s = await sheet(notesSel);
    assert.equal(s.detent, undefined);
    assert.ok(s.w < 1000, `floating, it is ${s.w} px wide`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the menu of an object floats above the dock', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap, world } = helpers(h);
    const b = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('M1').bboxWorld())`);
    await tapAt(await world(b.x + b.w / 2, b.y + b.h / 2));
    await tap('#touch-menu');
    assertFloats(await floatBox(h, '#component-context-menu'), 'the object menu');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the color swatches of the object menu and of Settings stay round', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap, world } = helpers(h);
    const sizes = (sel) => h.evaluate(`[...document.querySelectorAll('${sel}')].filter((s) => s.getClientRects().length).map((s) => { const r = s.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })`);
    const round = (list) => list.length > 0 && list.every((size) => { const [w, h] = size.split('x'); return w === h; });
    const b = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('M1').bboxWorld())`);
    await tapAt(await world(b.x + b.w / 2, b.y + b.h / 2));
    await tap('#touch-menu');
    const menu = await sizes('.component-context-menu .swatch');
    assert.ok(round(menu), `object menu: ${menu}`);
    await h.key('Escape');
    await tap('#btn-document-menu');
    await h.evaluate(`document.querySelector('#document-menu [data-proxy-for="btn-settings"]').scrollIntoView({ block: 'center' })`);
    await tap('#document-menu [data-proxy-for="btn-settings"]');
    await h.evaluate(`document.getElementById('settings-accent').scrollIntoView({ block: 'center' })`);
    const accent = await sizes('#settings-accent .swatch');
    assert.ok(round(accent), `Settings: ${accent}`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone a sheet sits above the keyboard on the screen', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    await h.settle();
    const bottom = () => h.evaluate(`Math.round(document.querySelector('.canvas-pane > .floating-window[data-sheet-front]').getBoundingClientRect().bottom)`);
    const free = await bottom();
    // A keyboard of 300 px: the browser shows the part above it.
    await h.evaluate(`(async () => {
      const fake = { scale: 1, offsetTop: 0, height: window.innerHeight - 300, addEventListener() {}, removeEventListener() {} };
      Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => fake });
      (await ${h.module('screen-keyboard.js')}).syncKeyboardCover();
    })()`);
    await h.settle();
    const gap = await h.evaluate(`parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--float-gap'))`);
    assert.equal(await bottom(), PHONE.height - 300 - gap);
    assert.ok(free > PHONE.height - 300);
    await h.evaluate(`(async () => {
      delete window.visualViewport;
      (await ${h.module('screen-keyboard.js')}).syncKeyboardCover();
    })()`);
    await h.settle();
    assert.equal(await bottom(), free);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the log opens from More as a card above the dock', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap } = helpers(h);
    // The status line is empty: the log opens all the same.
    await h.evaluate(`document.getElementById('status').textContent = ''`);
    await tap('#btn-document-menu');
    await tap('#document-menu [data-proxy-for="status-message"]');
    await h.passTime(300);
    const r = await h.evaluate(`(() => { const r = document.getElementById('log-drawer').getBoundingClientRect(); return { top: r.top, height: r.height }; })()`);
    assert.ok(r.height > 40 && r.top > 0, `the log is at ${JSON.stringify(r)}`);
    assertFloats(await floatBox(h, '#log-drawer'), 'the log');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone Parts and nets floats above the dock, and a tap on the drawing closes it', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap } = helpers(h);
    await tap('#btn-document-menu');
    await tap('#document-menu [data-proxy-for="btn-side-panel"]');
    await h.passTime(400);
    assert.equal(await h.evaluate(`document.body.classList.contains('side-panel-open')`), true);
    assertFloats(await floatBox(h, '#side-panel'), 'the side panel');
    await tapAt({ x: 200, y: 140 });
    assert.equal(await h.evaluate(`document.body.classList.contains('side-panel-open')`), false);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the design picker of a reference window keeps the keyboard down, and a drag from its title sets the height', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
    await h.evaluate(`document.getElementById('btn-window-reference').click()`);
    await h.settle();
    assert.equal(await h.evaluate(`!document.getElementById('component-context-menu').hidden`), true);
    assert.notEqual(await h.evaluate(`document.activeElement?.tagName`), 'INPUT');
    await h.key('Escape');
    const title = await h.evaluate(`(() => { const r = document.querySelector('.canvas-pane > .floating-window[data-sheet-front] .floating-window-title').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.gesture(async () => {
      await touch('touchStart', title);
      for (let k = 1; k <= 8; k += 1) await touch('touchMove', { x: title.x, y: title.y - k * 60 });
      await touch('touchEnd');
    });
    await h.settle();
    await h.passTime(800);
    assert.equal(await h.evaluate(`document.querySelector('.canvas-pane > .floating-window[data-sheet-front]').dataset.detent`), 'full');
    // The drag is not a press of the title: the picker stays closed.
    assert.equal(await h.evaluate(`document.getElementById('component-context-menu').hidden`), true);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a phone on its side gets the dock at the left edge and the windows at the right edge', async () => {
  const LAND = { width: 844, height: 390 };
  const h = await start({ docs: { amp: amplifier() }, ...LAND });
  try {
    await phone(h, LAND);
    await h.open('amp');
    const { tapAt, world } = helpers(h);
    assert.equal(await h.evaluate(`document.documentElement.dataset.orientation`), 'landscape');
    const box = (sel) => h.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
    const dock = await box('.mode-group.mode-toolbar');
    assert.ok(dock.left > 4 && dock.left < 40, `dock starts at ${dock.left}`);
    assert.ok(dock.height > dock.width, `dock is ${dock.width}×${dock.height}`);
    // Select a part, then open a window: the window is a panel at the right edge.
    const b = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('M1').bboxWorld())`);
    await tapAt(await world(b.x + b.w / 2, b.y + b.h / 2));
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    await h.settle();
    await h.passTime(400);
    const notes = await box('.floating-window[data-sheet-front]');
    assert.ok(Math.abs(notes.right - LAND.width) < 12, `panel ends at ${notes.right}`);
    assert.ok(notes.width <= LAND.width * 0.55 + 1, `panel is ${notes.width} px wide`);
    // The selection bar stays between the dock and the panel.
    const bar = await box('#touch-bar');
    assert.ok(bar.width > 0, 'the selection bar shows');
    assert.ok(bar.left >= dock.right - 1, `bar starts at ${bar.left}`);
    assert.ok(bar.right <= notes.left + 1, `bar ends at ${bar.right}`);
    // A change back to upright makes the window a sheet at the bottom.
    await phone(h);
    await h.passTime(400);
    await h.settle();
    assert.equal(await h.evaluate(`document.documentElement.dataset.orientation`), 'portrait');
    assertFloats(await floatBox(h, '.floating-window[data-sheet-front]'), 'the upright window');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the Atlas top bar fits the screen width and opens Settings', async () => {
  const h = await start({ docs: { amp: amplifier(), other: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`document.getElementById('btn-atlas').click()`);
    await h.settle();
    await h.passTime(800);
    await h.settle();
    const fit = await h.evaluate(`(() => {
      const bar = document.querySelector('.toolbar');
      const out = [...bar.querySelectorAll('button, input')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > innerWidth + 1 || r.left < -1);
      }).map((el) => el.id || el.className);
      const search = document.querySelector('.atlas-search').getBoundingClientRect();
      return { out, search: search.width, tops: [...bar.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => el.getBoundingClientRect().top) };
    })()`);
    assert.deepEqual(fit.out, []);
    assert.ok(fit.search > PHONE.width * 0.8, `search is ${fit.search} px wide`);
    assert.ok(Math.max(...fit.tops) - Math.min(...fit.tops) < 20, `the buttons are on one row: ${fit.tops}`);
    // Settings has its own button there, and its menu has the Atlas links.
    const { tap } = helpers(h);
    await tap('#btn-settings');
    assert.equal(await h.evaluate(`document.getElementById('settings-menu').hidden`), false);
    assert.equal(await h.evaluate(`document.getElementById('settings-menu').contains(document.getElementById('atlas-links'))`), true);
    await h.evaluate(`document.getElementById('atlas-links').scrollIntoView()`);
    await tap('#atlas-links');
    assert.equal(await h.evaluate(`localStorage.getItem('mosfeteer.atlas.links')`), 'off');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone a loupe above the finger shows a wire as it is drawn', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, world } = helpers(h);
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
    const [pin] = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('RD').worldTerminals())`);
    const p = await world(pin.x, pin.y);
    await h.evaluate(`document.getElementById('btn-mode-wire').click()`);
    await h.settle();
    await tapAt(p);
    const loupe = () => h.evaluate(`(() => { const l = document.querySelector('.loupe'); if (!l || l.hidden) return null; const r = l.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, parts: l.querySelectorAll('path, line, circle').length }; })()`);
    assert.equal(await loupe(), null, 'no loupe before the drag');
    await touch('touchStart', p);
    const end = { x: p.x - 60, y: p.y + 20 };
    for (let i = 1; i <= 6; i++) {
      await touch('touchMove', { x: p.x - i * 10, y: p.y + (i * 20) / 6 });
      await h.settle();
    }
    const shown = await loupe();
    assert.ok(shown, 'the loupe shows');
    assert.ok(shown.parts > 0, 'the loupe shows the drawing');
    assert.ok(Math.abs(shown.x - end.x) < 2, `the loupe is above the finger: ${shown.x} for ${end.x}`);
    assert.ok(end.y - shown.y > 80, `the loupe is above the finger: ${shown.y} for ${end.y}`);
    // The loupe has the colors of the drawing, also in the dark theme.
    const colors = (sel) => h.evaluate(`(() => { const svg = document.querySelector('${sel}'); const paper = svg.querySelector('rect'); return [getComputedStyle(svg).color, paper && getComputedStyle(paper).fill]; })()`);
    assert.deepEqual(await colors('.loupe svg'), await colors('.canvas > svg'));
    await h.evaluate(`document.documentElement.classList.add('dark')`);
    assert.deepEqual(await colors('.loupe svg'), await colors('.canvas > svg'));
    assert.notDeepEqual(await colors('.loupe svg'), ['rgb(17, 17, 17)', 'rgb(255, 255, 255)']);
    await touch('touchEnd');
    await h.settle();
    assert.equal(await loupe(), null, 'the loupe goes with the finger');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone a pinch in the middle of a wire takes the loupe and the glow of the net away', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, tapAt, world } = helpers(h);
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
    const shown = () => h.evaluate(`({ loupe: !!document.querySelector('.loupe:not([hidden])'), glow: document.querySelectorAll('.gesture-hover-net').length > 0 })`);
    await tap('#btn-mode-wire');
    await tapAt(await world(0, -80));
    const [from, over] = [await world(-300, -160), await world(0, -160)];
    await touch('touchStart', from);
    for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: from.x + ((over.x - from.x) * k) / 6, y: over.y });
    await h.settle();
    assert.deepEqual(await shown(), { loupe: true, glow: true });
    const second = { x: over.x + 80, y: over.y + 60 };
    await touch('touchStart', over, second);
    for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: over.x - 4 * k, y: over.y }, { x: second.x + 4 * k, y: second.y });
    await h.settle();
    assert.deepEqual(await shown(), { loupe: false, glow: false });
    await touch('touchEnd');
    await h.settle();
    assert.deepEqual(await shown(), { loupe: false, glow: false });
    const wire = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.wire?.source?.refdes)`);
    assert.equal(wire, 'M1', 'the wire goes on');
  } finally {
    await h.stop();
  }
});

test('on a phone a net or a part tapped in Parts and nets glows only as long as it is selected', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, tapAt } = helpers(h);
    const glow = () => h.evaluate(`document.querySelectorAll('.gesture-hover-net, .gesture-hover-comp').length`);
    for (const list of ['nets', 'components']) {
      await tap('#btn-document-menu');
      await tap('#document-menu [data-proxy-for="btn-side-panel"]');
      await h.passTime(400);
      await h.evaluate(`[...document.querySelectorAll('.side-panel button')].find((b) => b.textContent.startsWith('${list === 'nets' ? 'Nets' : 'Parts'}')).click()`);
      await h.settle();
      await tap(`#${list}-list .row`);
      const picked = await h.evaluate(`document.querySelectorAll('#${list}-list .row.selected').length`);
      assert.equal(picked, 1);
      await tapAt({ x: 60, y: 200 });
      assert.equal(await h.evaluate(`document.body.classList.contains('side-panel-open')`), false, 'the tap closes the panel');
      assert.equal(await glow(), 0, list);
    }
  } finally {
    await h.stop();
  }
});

test('on a phone a tap near a pin at a small zoom starts a wire from the pin', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, world } = helpers(h);
    // Zoom out: a grid cell is about 10 px on the screen.
    const pane = await h.evaluate(`document.querySelector('.canvas-pane').getBoundingClientRect().width`);
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const v = m.editor.view; const w = ${pane} * 4; Object.assign(v, { x: v.x + v.w / 2 - w / 2, y: v.y + v.h / 2 - (v.h * w / v.w) / 2, h: v.h * w / v.w, w }); })`);
    await h.evaluate(`${h.module('main.js')}.then((m) => m.render())`);
    await h.settle();
    const [pin] = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('RD').worldTerminals())`);
    const p = await world(pin.x, pin.y);
    await h.evaluate(`document.getElementById('btn-mode-wire').click()`);
    await h.settle();
    // 8 px is most of a cell here, and in the reach of a finger.
    await tapAt({ x: p.x + 8, y: p.y });
    const source = await h.evaluate(`${h.module('editor-state.js')}.then((m) => JSON.stringify(m.editor.wire?.source || null))`);
    assert.match(source, /"refdes":"RD"/);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('the status bar color follows the light or the dark theme, and a tap shows no gray box', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const colors = () => h.evaluate(`[document.querySelector('meta[name="theme-color"]')?.content, getComputedStyle(document.querySelector('.toolbar')).backgroundColor]`);
    const [light, bar] = await colors();
    assert.equal(light, bar);
    await h.evaluate(`document.getElementById('btn-theme').click()`);
    await h.settle();
    const [dark, darkBar] = await colors();
    assert.equal(dark, darkBar);
    assert.notEqual(dark, light);
    assert.equal(await h.evaluate(`getComputedStyle(document.getElementById('btn-mode-select')).webkitTapHighlightColor`), 'rgba(0, 0, 0, 0)');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

/** The elements of `root` that stick out of the screen at the side, or whose text is cut. */
const SPILLS = (root) => `(() => {
  const out = [];
  for (const el of document.querySelectorAll('${root} *')) {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (el.closest('[hidden]') || cs.display === 'none' || r.width < 2 || r.height < 2) continue;
    // A part of a list that scrolls sideways is in view by a scroll.
    if (el.parentElement.closest('${root} *') && [...function* () { for (let p = el.parentElement; p; p = p.parentElement) yield p; }()].some((p) => /auto|scroll/.test(getComputedStyle(p).overflowX))) continue;
    if (r.right > innerWidth + 1 || r.left < -1) out.push(el.className || el.tagName);
    const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (text && el.scrollWidth > el.clientWidth + 1 && !/auto|scroll/.test(cs.overflowX)) out.push('cut: ' + el.textContent.trim().slice(0, 30));
  }
  return out;
})()`;

test('on a phone the empty design and Learn fit the screen, and a guide takes the place of the list', async () => {
  const h = await start({ docs: { amp: amplifier() }, width: 360, height: 740 });
  try {
    await phone(h, { width: 360, height: 740 });
    await h.open('amp');
    const { tap, tapAt } = helpers(h);
    await tapAt({ x: 20, y: 300 });
    await tap('#btn-document-menu');
    await tap('[data-proxy-for="btn-new-document"]');
    await h.passTime(800);
    await h.settle();
    assert.deepEqual(await h.evaluate(SPILLS('#empty-state')), []);
    await tap('[data-empty-action="learn"]');
    await h.passTime(400);
    assert.deepEqual(await h.evaluate(SPILLS('.help-head')), []);
    // The keyboard stays down: no search field takes the focus.
    assert.notEqual(await h.evaluate(`document.activeElement.tagName`), 'INPUT');
    await tap('[data-help-tab="guides"]');
    assert.notEqual(await h.evaluate(`document.activeElement.tagName`), 'INPUT');
    assert.deepEqual(await h.evaluate(SPILLS('.help-guides')), []);
    const shown = (sel) => h.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`);
    assert.equal(await shown('#help-guide-list'), true);
    assert.equal(await shown('#help-guide'), false);
    await h.evaluate(`document.querySelectorAll('.help-guide-item')[1].scrollIntoView()`);
    await tap('.help-guide-item:nth-child(2)');
    assert.equal(await shown('#help-guide-list'), false);
    assert.equal(await shown('#help-guide'), true);
    assert.deepEqual(await h.evaluate(SPILLS('#help-guide')), []);
    await tap('.help-guide-back');
    assert.equal(await shown('#help-guide-list'), true);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the analysis modes keep their height, and dialog buttons stay on the screen', async () => {
  const h = await start({ docs: { amp: amplifier() }, width: 360, height: 740 });
  try {
    await phone(h, { width: 360, height: 740 });
    await h.open('amp');
    const { tapAt } = helpers(h);
    await tapAt({ x: 20, y: 300 });
    await h.evaluate(`document.querySelector('[data-proxy-for="btn-analysis"]').click()`);
    await h.settle();
    await h.passTime(600);
    const modes = await h.evaluate(`document.querySelector('#analysis-dialog .analysis-mode').getBoundingClientRect().height`);
    assert.ok(modes > 30, `the mode row is ${modes} px high`);
    await h.evaluate(`document.getElementById('btn-export').click()`);
    await h.settle();
    await h.passTime(600);
    const name = await h.evaluate(`document.getElementById('export-name').getBoundingClientRect().width`);
    assert.ok(name > 120, `the name field is ${name} px wide`);
    assert.deepEqual(await h.evaluate(SPILLS('.export-dialog')), []);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone on its side the notes buttons and the file dialog buttons stay in view', async () => {
  const LAND = { width: 844, height: 390 };
  const h = await start({ docs: { amp: amplifier() }, ...LAND });
  try {
    await phone(h, LAND);
    await h.open('amp');
    const { tapAt } = helpers(h);
    await tapAt({ x: 400, y: 300 });
    await h.evaluate(`document.getElementById('btn-open-file').click()`);
    await h.settle();
    await h.passTime(600);
    const open = await h.evaluate(`(() => { const d = document.querySelector('dialog[open]').getBoundingClientRect(); return [d.bottom, ...[...document.querySelectorAll('dialog[open] .dialog-actions button')].map((b) => b.getBoundingClientRect().bottom)]; })()`);
    for (const bottom of open.slice(1)) assert.ok(bottom <= open[0], `a button ends at ${bottom}, the dialog at ${open[0]}`);
    await h.evaluate(`document.querySelector('dialog[open]').close()`);
    await h.evaluate(`document.querySelector('[data-proxy-for="btn-window-notes"]').click()`);
    await h.settle();
    await h.passTime(600);
    // Empty notes open as text to write: else Edit opens it.
    await h.evaluate(`[...document.querySelectorAll('.floating-window button')].find((b) => b.textContent.trim() === 'Edit')?.click()`);
    await h.settle();
    const overlap = await h.evaluate(`(() => {
      const text = document.querySelector('.notes-source').getBoundingClientRect();
      const foot = document.querySelector('.notes-source').closest('.floating-window').querySelector('.window-footer').getBoundingClientRect();
      return [text.bottom, foot.top, foot.bottom];
    })()`);
    assert.ok(overlap[0] <= overlap[1] + 1, `the text field ends at ${overlap[0]}, the buttons start at ${overlap[1]}`);
    assert.ok(overlap[2] <= LAND.height + 1, `the buttons end at ${overlap[2]}`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a double-tap on a block or a part edits its text, as a double-click does', async () => {
  const h = await start({ docs: { mod: modulator(), amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('mod');
    const { world } = helpers(h);
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(({ x, y }, id) => ({ x, y, id })) });
    const doubleTap = async (refdes) => {
      const b = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('${refdes}').bboxWorld())`);
      const p = await world(b.x + b.w / 2, b.y + b.h / 2);
      for (let i = 0; i < 2; i++) {
        await touch('touchStart', p);
        await touch('touchEnd');
        await h.settle();
      }
      await h.passTime(400);
      await h.settle();
    };
    const editing = () => h.evaluate(`(() => { const el = document.activeElement; return /INPUT|TEXTAREA/.test(el.tagName) || el.isContentEditable ? el.value ?? el.textContent : null; })()`);
    await doubleTap('H1');
    assert.match(await editing() || '', /tf\(/, 'the block edits its transfer function');
    assert.equal(await h.evaluate(`document.getElementById('component-context-menu').hidden`), true);
    await h.key('Escape');
    await h.settle();
    await h.open('amp');
    await doubleTap('RD');
    assert.notEqual(await editing(), null, 'the resistor edits its text');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a window has one part that scrolls up and down, and it shows that there is more below', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`document.getElementById('btn-analysis').click()`);
    await h.settle();
    await h.click('#analysis-submit');
    await h.until(`!!document.querySelector('.analysis-equation-value')?.offsetHeight`);
    const scroll = `document.querySelector('.analysis-scroll')`;
    await h.until(`${scroll}.hasAttribute('data-more-below')`);
    for (const tab of ['equations', 'log', 'netlist', 'model']) {
      await h.evaluate(`document.querySelector('[data-analysis-tab="${tab}"]').click()`);
      await h.settle();
      assert.deepEqual(await h.evaluate(`[...${scroll}.querySelectorAll('*')].filter((e) => e.offsetHeight && e.tagName !== 'SELECT' && /auto|scroll/.test(getComputedStyle(e).overflowY)).map((e) => e.className)`), [], tab);
      assert.deepEqual(await h.evaluate(`[...${scroll}.querySelectorAll('.analysis-tab-panel')].filter((e) => e.scrollHeight > e.clientHeight + 1).map((e) => e.id)`), [], `${tab}: nothing is cut`);
    }
    await h.evaluate(`document.querySelector('[data-analysis-tab="equations"]').click(); ${scroll}.scrollTop = 1e5;`);
    await h.until(`!${scroll}.hasAttribute('data-more-below')`);
    // The tabs stay at the top of the part that scrolls.
    const gap = await h.evaluate(`document.querySelector('.analysis-tabs').getBoundingClientRect().top - ${scroll}.getBoundingClientRect().top`);
    assert.ok(Math.abs(gap) < 2, `${gap} px below the top`);
    // One finger on a plot there scrolls; on a plot that needs no scroll it moves the plot.
    const action = await h.evaluate(`(() => { const p = document.createElement('div'); p.className = 'plot-view'; ${scroll}.append(p); const inside = getComputedStyle(p).touchAction; document.body.append(p); const alone = getComputedStyle(p).touchAction; p.remove(); return [inside, alone]; })()`);
    assert.deepEqual(action, ['pan-y', 'none']);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('the icon of each button with no visible text is in the middle of the button', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    const off = () => h.evaluate(`[...document.querySelectorAll('button')].filter((b) => b.offsetWidth && !b.closest('[hidden]') && !b.dataset.dockLabel && b.querySelectorAll('svg').length === 1 && (parseFloat(getComputedStyle(b).fontSize) === 0 || !b.textContent.trim())).map((b) => {
      const r = b.getBoundingClientRect(); const s = b.querySelector('svg').getBoundingClientRect();
      return [b.id || b.className, (s.left + s.right - r.left - r.right) / 2, (s.top + s.bottom - r.top - r.bottom) / 2, s.width];
    }).filter(([, x, y, w]) => w && Math.max(Math.abs(x), Math.abs(y)) > 0.6).map(([name, x, y]) => name + ' ' + x + ' ' + y)`);
    const views = async (where) => {
      await h.open('amp');
      await h.settle();
      assert.deepEqual(await off(), [], `${where}: the editor`);
      await h.evaluate(`document.getElementById('btn-window-reference').click()`);
      await h.settle();
      assert.deepEqual(await off(), [], `${where}: a window`);
      assert.ok(await h.evaluate(`(() => { const t = document.querySelector('.reference-title'); return t.scrollWidth <= t.clientWidth; })()`), `${where}: the name in the title bar is whole`);
      await h.evaluate(`document.querySelector('.reference-window .floating-window-close').click()`);
      await h.evaluate(`document.getElementById('btn-atlas').click()`);
      await h.until(`document.body.classList.contains('atlas-mode')`);
      await h.passTime(1500);
      await h.settle();
      assert.deepEqual(await off(), [], `${where}: the Atlas`);
      await h.until(`!document.getElementById('atlas').classList.contains('chrome-away')`);
      assert.equal(await h.evaluate(`(() => { const r = document.getElementById('atlas-fit').getBoundingClientRect(); return r.width > 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`), true, `${where}: the button that shows all designs`);
      if (where === 'phone') assert.equal(await h.evaluate(`new Set([...document.querySelectorAll('.toolbar .file-cluster button, #atlas-close, #btn-settings')].filter((b) => b.offsetWidth).map((b) => b.querySelector('svg').getBoundingClientRect().width)).size`), 1, 'the icons have one size');
      await h.evaluate(`document.getElementById('atlas-close').click()`);
      await h.until(`!document.body.classList.contains('atlas-mode')`);
    };
    // A tap first: the page then has the sizes for a finger.
    await h.open('amp');
    await helpers(h).tapAt({ x: 60, y: 200 });
    await h.until(`document.documentElement.hasAttribute('data-touch')`);
    await views('phone');
    await computer(h);
    await views('computer');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on its side, the drawing goes to the edges of the screen, and the controls keep clear of the camera', async () => {
  const LAND = { width: 844, height: 390 };
  const SIDE = 59;
  const h = await start({ docs: { amp: wideAmplifier() }, ...LAND });
  try {
    await h.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: SIDE, right: SIDE, bottom: 21 } });
    await phone(h, LAND);
    await h.open('amp');
    const box = (sel) => h.evaluate(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
    for (const sel of ['.canvas-pane', '.toolbar']) assert.deepEqual(await box(sel), { left: 0, right: LAND.width }, sel);
    assert.ok((await box('#app-mark')).left >= SIDE - 4);
    assert.ok((await box('#btn-document-menu')).right <= LAND.width - SIDE + 1);
    // The dock is next to the camera, with no second safe area between them.
    const dock = await box('.mode-group.mode-toolbar');
    assert.ok(Math.abs(dock.left - SIDE) <= 1, `the dock starts at ${dock.left}`);
    const ink = await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('canvas-view.js')}]).then(([s, v]) => { v.fitView(); const b = s.editor.circuit.inkBounds(); return { left: v.worldToClient(b.x, b.y).x, right: v.worldToClient(b.x + b.w, b.y).x }; })`);
    assert.ok(ink.left >= SIDE - 1 && ink.right <= LAND.width - SIDE + 1, `the ink is at ${ink.left}..${ink.right}`);
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    await h.settle();
    await h.passTime(400);
    const notes = await box('.floating-window[data-sheet-front]');
    assert.ok(Math.abs(notes.right - (LAND.width - SIDE)) <= 1, `the window ends at ${notes.right}`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a turn of the phone keeps the middle of the view, and a fitted Atlas stays fitted', async () => {
  const LAND = { width: 844, height: 390 };
  const h = await start({ docs: { a: amplifier(), b: withBeats(), c: wideAmplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('a');
    const turn = async (size) => {
      await phone(h, size);
      await h.passTime(400);
      await h.settle();
    };
    const near = (a, b, tolerance, what) => {
      for (const key of Object.keys(a)) assert.ok(Math.abs(a[key] - b[key]) <= tolerance, `${what}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`);
    };
    // The editor: the drawing at the middle of the pane, and the scale.
    const editorMiddle = () => h.evaluate(`${h.module('editor-state.js')}.then(({ editor: { view } }) => { const r = document.querySelector('.canvas-pane').getBoundingClientRect(); return { x: view.x + view.w / 2, y: view.y + view.h / 2, scale: 100 * r.width / view.w }; })`);
    await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([s, m]) => { s.editor.view.x += 200; s.editor.view.y -= 80; m.render(); })`);
    const drawing = await editorMiddle();
    await turn(LAND);
    near(await editorMiddle(), drawing, 1, 'the editor on its side');
    await turn(PHONE);
    near(await editorMiddle(), drawing, 1, 'the editor upright again');

    // The Atlas: the desk at the middle of the part under the top bar.
    await h.evaluate(`document.getElementById('btn-atlas').click()`);
    const snapshot = `${h.module('atlas.js')}.then((m) => m.atlasSnapshot())`;
    await h.until(`${snapshot}.then((s) => !!s && !s.busy && s.tiles.length === 3)`, 15000);
    const fit = async () => {
      await h.evaluate(`document.getElementById('atlas-fit').click()`);
      await h.passTime(500);
      await h.settle();
    };
    const view = () => h.evaluate(`${snapshot}.then((s) => ({ x: s.view.x, y: s.view.y, w: s.view.w, h: s.view.h }))`);
    await fit();
    const whole = await view();
    await turn(LAND);
    const turned = await view();
    await fit();
    near(turned, await view(), 1, 'all designs stay in view');
    await turn(PHONE);
    near(await view(), whole, 1, 'all designs upright again');

    const deskMiddle = () => h.evaluate(`${snapshot}.then((s) => {
      const k = innerWidth / s.view.w;
      const top = document.querySelector('.toolbar').getBoundingClientRect().bottom + 8;
      const hint = document.getElementById('atlas-hint');
      const bottom = hint.offsetHeight ? hint.offsetTop - 8 : innerHeight;
      return { x: s.view.x + s.view.w / 2, y: s.view.y + (top + bottom) / 2 / k, scale: 100 * k };
    })`);
    const touch = (type, ...pts) => h.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    await touch('touchStart', [200, 600]);
    for (let k = 1; k <= 5; k += 1) await touch('touchMove', [200 - 12 * k, 600 - 16 * k]);
    await touch('touchEnd');
    await h.passTime(1500);
    await h.settle();
    const panned = await view();
    assert.ok(Math.abs(panned.x - whole.x) > 1, 'the desk moved');
    const middle = await deskMiddle();
    await turn(LAND);
    near(await deskMiddle(), middle, 2, 'the Atlas on its side');
    await turn(PHONE);
    near(await view(), panned, 2, 'the Atlas upright again');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on its side, a phone keeps room for the camera only at the side of the camera', async () => {
  const LAND = { width: 844, height: 390 };
  const SIDE = 59;
  const h = await start({ docs: { amp: wideAmplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    // An iPhone gives the two sides the same safe area.
    const turn = async (angle, type) => {
      await h.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: SIDE, right: SIDE, bottom: 21 } });
      await h.send('Emulation.setDeviceMetricsOverride', { ...LAND, deviceScaleFactor: 1, mobile: true, screenOrientation: { angle, type } });
      await h.settle();
      await h.passTime(400);
      await h.settle();
    };
    const frame = () => h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('canvas-view.js')}]).then(([s, v]) => {
      const box = (sel) => document.querySelector(sel).getBoundingClientRect();
      const b = s.editor.circuit.inkBounds();
      const rail = parseFloat(document.documentElement.style.getPropertyValue('--compact-rail'));
      return { mark: box('#app-mark').left, menu: innerWidth - box('#btn-document-menu').right, dock: box('.mode-group.mode-toolbar').left, dockEnd: box('.mode-group.mode-toolbar').right, rail, notes: innerWidth - box('.floating-window[data-sheet-front]').right, inkLeft: v.worldToClient(b.x, b.y).x, sides: v.safeSides() };
    })`);
    await turn(90, 'landscapePrimary');
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    await h.passTime(400);
    await h.settle();
    const left = await frame();
    assert.deepEqual(left.sides, { left: SIDE, right: 0 });
    assert.ok(left.mark >= SIDE - 4 && Math.abs(left.dock - SIDE) <= 1, JSON.stringify(left));
    assert.ok(left.notes < 12 && left.menu < 30, JSON.stringify(left));
    // The round corners of the screen (a radius of 62 px here) cut no outline.
    const edges = await h.evaluate(`(() => {
      const more = document.getElementById('btn-document-menu');
      const r = more.getBoundingClientRect();
      const R = 62;
      const reach = Math.hypot(r.x + r.width / 2 - (innerWidth - R), r.y + r.height / 2 - R) + r.width / 2;
      const sheet = getComputedStyle(document.querySelector('.canvas > svg'));
      return { reach, outline: getComputedStyle(more).borderTopColor, sides: [sheet.borderLeftColor, sheet.borderBottomColor, sheet.borderBottomLeftRadius], top: sheet.borderTopColor };
    })()`);
    const CLEAR = 'rgba(0, 0, 0, 0)';
    assert.ok(edges.reach <= 63, `More reaches ${edges.reach} px from the center of the corner`);
    assert.equal(edges.outline, CLEAR);
    assert.deepEqual(edges.sides, [CLEAR, CLEAR, '0px']);
    assert.notEqual(edges.top, CLEAR);
    // From one side to the other: the page keeps its size.
    await turn(270, 'landscapeSecondary');
    const right = await frame();
    assert.deepEqual(right.sides, { left: 0, right: SIDE });
    assert.ok(right.mark < 30 && right.dock < 12, JSON.stringify(right));
    assert.ok(Math.abs(right.notes - SIDE) <= 1 && right.menu >= SIDE - 1, JSON.stringify(right));
    assert.ok(Math.abs(right.rail - right.dockEnd) <= 1, JSON.stringify(right));
    // Upright there is no such side.
    await phone(h);
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-camera')`), false);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone, Help opens the guide of the gestures, the menus are short, and the parts are a grid', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tapAt, tap, world } = helpers(h);
    await tapAt({ x: 60, y: 200 });

    // The dock names its tools.
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.mode-group.mode-toolbar [data-dock-label]')].filter((b) => b.offsetWidth).map((b) => getComputedStyle(b, '::before').content)`), ['"Select"', '"Insert"', '"Wire"', '"Labels"', '"Tools"']);

    // The More menu fits the screen, and a group shows its items in place.
    await tap('#btn-document-menu');
    const menu = () => h.evaluate(`(() => { const el = document.getElementById('document-menu'); return { open: !el.hidden, whole: el.scrollHeight <= el.clientHeight + 1, history: document.getElementById('btn-history').offsetHeight > 0, notes: document.querySelector('#document-menu [data-proxy-for="btn-window-notes"]').offsetHeight > 0 }; })()`);
    assert.deepEqual(await menu(), { open: true, whole: true, history: false, notes: false });
    await tap('[data-menu-group="files"]');
    assert.deepEqual([(await menu()).open, (await menu()).history], [true, true]);
    await tap('[data-menu-group="windows"]');
    assert.deepEqual([(await menu()).history, (await menu()).notes], [false, true], 'one group is open at a time');
    await h.key('Escape');

    // Help.
    await h.evaluate(`document.getElementById('btn-help').click()`);
    await h.settle();
    assert.equal(await h.evaluate(`document.querySelector('[data-help-tab][aria-selected="true"]').dataset.helpTab`), 'guides');
    assert.match(await h.evaluate(`document.getElementById('help-panel-guides').textContent`), /Use a phone or a tablet[\s\S]*Move two fingers/);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('[data-help-tab]')].sort((a, b) => b.getBoundingClientRect().x - a.getBoundingClientRect().x)[0].dataset.helpTab`), 'keys', 'the keys are last');
    await h.evaluate(`document.querySelector('dialog[open]')?.close()`);

    // The menu of a part: its value is at the top, and what the bar has is not in it.
    const rd = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const b = m.editor.circuit.components.get('RD').bboxWorld(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })`);
    await tapAt(await world(rd.x, rd.y));
    await tap('#touch-menu');
    const items = await h.evaluate(`[...document.querySelectorAll('#component-context-menu > button, #component-context-menu > div:not(.context-style-strip):not(.context-submenu) > button')].filter((b) => b.offsetHeight).map((b) => [...b.childNodes].filter((n) => n.nodeName !== 'KBD').map((n) => n.textContent).join('').replace(/[›✓•]/g, '').trim())`);
    assert.deepEqual(items.slice(0, 2), ['Rename…', 'Value']);
    for (const gone of ['Rotate', 'Mirror horizontally', 'Copy']) assert.ok(!items.includes(gone), `${gone} is on the touch bar`);
    assert.equal(await h.evaluate(`new Set([...document.querySelectorAll('#component-context-menu .swatches .swatch')].map((s) => Math.round(s.getBoundingClientRect().y))).size`), 1, 'the colors are in one row');
    await h.key('Escape');
    await h.key('Escape');

    // The parts: a grid, a row of categories, and the last parts at the top.
    await tap('#btn-mode-place');
    await h.settle();
    const row = () => h.evaluate(`(() => { const all = [...document.querySelectorAll('.insert-menu-item')].map((el) => el.getBoundingClientRect()); return all.filter((r) => Math.abs(r.y - all[0].y) < 2).length; })()`);
    assert.ok(await row() >= 4, 'four parts or more in a row');
    const top = () => h.evaluate(`(() => { const body = document.querySelector('.insert-menu-body'); const head = [...body.querySelectorAll('.insert-menu-category')].find((el) => el.textContent === 'Switches'); return Math.round(head.getBoundingClientRect().y - body.getBoundingClientRect().y) || 0; })()`);
    assert.ok(await top() > 100);
    await h.evaluate(`[...document.querySelectorAll('.insert-menu-categories button')].find((b) => b.textContent === 'Switches').click()`);
    assert.ok(Math.abs(await top()) < 20, 'the category is at the top');
    await h.evaluate(`${h.module('insert-menu.js')}.then((m) => m.rememberInsertType('inductor'))`);
    assert.equal(await h.evaluate(`localStorage.getItem('mosfeteer.recentParts')`), '["inductor"]');
    await h.evaluate(`window.__beforeReload = true`);
    await h.send('Page.reload');
    await h.until(`!window.__beforeReload && typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`, 15000);
    await h.open('amp');
    await tap('#btn-mode-place');
    await h.settle();
    assert.match(await h.evaluate(`document.querySelector('.insert-menu-group').textContent`), /^Recent\s*Inductor/i);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the optimizer shows its menus in full, and its run window keeps the plot, the status, and Stop apart', async () => {
  const h = await start({ docs: { modulator: modulator() }, width: 390, height: 664 });
  try {
    await phone(h, { width: 390, height: 664 });
    await h.open('modulator');
    const { tapAt } = helpers(h);
    await tapAt({ x: 200, y: 100 });
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await h.evaluate(`document.querySelector('.signal-flow-derive').click()`);
    await h.until(`!document.querySelector('.signal-flow-derive').classList.contains('is-busy')`);
    await h.evaluate(`[...document.querySelectorAll('#sheet-tabs button')].find((b) => b.textContent.startsWith('Signal-flow')).click()`);
    await h.evaluate(`(() => { const bw = document.querySelector('.signal-flow-band-field[data-key="bw"]'); bw.value = '1/64'; bw.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.signal-flow-optimize').open = true; })()`);
    await h.settle();
    // The text of each short menu of a spec fits in it, clear of the arrow in its padding.
    const cut = await h.evaluate(`[...document.querySelectorAll('.signal-flow-optimize-spec :is(.spec-goal, .spec-measure, .spec-band) select')].filter((s) => {
      const cs = getComputedStyle(s);
      const pen = document.createElement('canvas').getContext('2d');
      pen.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      return pen.measureText(s.selectedOptions[0].textContent).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) > s.offsetWidth;
    }).map((s) => s.selectedOptions[0].textContent + ' in ' + s.offsetWidth)`);
    assert.deepEqual(cut, []);
    await h.evaluate(`document.querySelector('.signal-flow-optimize-run').click()`);
    await h.until(`/best: (all|still)/.test(document.querySelector('.run-window-status')?.textContent)`, 60000);
    for (const [width, height] of [[390, 664], [375, 548], [320, 568], [844, 390], [667, 375]]) {
      await phone(h, { width, height });
      const box = await h.evaluate(`(() => {
        const r = (sel) => { const b = document.querySelector('.run-window' + sel).getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom }; };
        return { win: r(''), body: r(' .run-window-body'), plot: r(' .plot-view'), status: r(' .run-window-status'), stop: r(' .run-window-stop') };
      })()`);
      const at = `${width}x${height}: ${JSON.stringify(box)}`;
      assert.ok(box.plot.bottom - box.plot.top >= 80 && box.plot.bottom <= box.body.bottom + 1, `the plot is in view, ${at}`);
      assert.ok(box.status.top >= box.body.bottom - 1 && box.status.bottom <= box.win.bottom, `the status is below the plot, ${at}`);
      assert.ok(box.stop.top >= box.body.bottom - 1 && box.stop.bottom <= box.win.bottom, `Stop is in the window, ${at}`);
      assert.ok(box.status.right <= box.stop.left, `the status is clear of Stop, ${at}`);
      // The plot keeps its size for each length of the text, and a long progress text fits.
      const sizes = await h.evaluate(`(() => {
        const status = document.querySelector('.run-window-status');
        const text = status.textContent;
        const long = '1500 of 2000 candidates on 8 threads, restart 2, 12 verified at length (verifies a new best) -- best: all limits met, goal -93.2 dB';
        const seen = ['Preparing...', long, long + long + long].map((t) => { status.textContent = t; return [document.querySelector('.run-window .plot-view').offsetHeight, status.scrollHeight - status.clientHeight]; });
        status.textContent = text;
        return { heights: [...new Set(seen.map(([height]) => height))].length, over: seen[1][1] };
      })()`);
      assert.equal(sizes.heights, 1, `the plot keeps its size, ${width}x${height}`);
      if (width >= 375) assert.ok(sizes.over <= 1, `the text is ${sizes.over} px too long, ${width}x${height}`);
    }
    await h.evaluate(`document.querySelector('.run-window-stop').click()`);
    await h.until(`document.querySelector('.run-window-stop')?.textContent === 'Close'`, 60000);
    await h.evaluate(`document.querySelector('.run-window-stop').click()`);
    await h.until(`document.querySelector('[data-sheet-front] .floating-window-title')?.textContent === 'Signal-flow analysis'`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone Parts and nets has one list for each tab, with one scroller, and a search shows all that it found', async () => {
  const h = await start({ docs: { modulator: modulator() }, ...PHONE });
  try {
    await phone(h);
    await h.open('modulator');
    const { tap } = helpers(h);
    const shown = () => h.evaluate(`[...document.querySelectorAll('.side-panel .panel-group')].filter((e) => e.offsetHeight).map((e) => e.dataset.panel)`);
    await tap('#btn-document-menu');
    await tap('#document-menu [data-proxy-for="btn-side-panel"]');
    await h.passTime(400);
    assert.deepEqual(await shown(), ['components']);
    // The list fills the panel, and nothing in it scrolls alone.
    const list = await h.evaluate(`(() => {
      const box = document.querySelector('.panel-sections');
      const rows = [...document.querySelectorAll('#components-list .row')];
      const r = box.getBoundingClientRect();
      return { height: r.height, panel: document.getElementById('side-panel').clientHeight, scrolls: box.scrollHeight > box.clientHeight,
        inner: [...box.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)).length,
        row: Math.min(...rows.map((e) => e.offsetHeight)), visible: rows.filter((e) => e.getBoundingClientRect().bottom <= r.bottom).length };
    })()`);
    assert.ok(list.height > list.panel * 0.65 && list.scrolls && list.inner === 0 && list.row >= 44 && list.visible >= 6, JSON.stringify(list));
    await tap('#components-list [data-refdes="S1"]');
    await tap('#panel-tabs [data-panel-tab="nets"]');
    assert.deepEqual(await shown(), ['nets']);
    await tap('#panel-tabs [data-panel-tab="terminals"]');
    assert.deepEqual(await shown(), ['terminals']);
    // The pins of a sum have their signs: an input with no wire has none to flip.
    const signs = () => h.evaluate(`[...document.querySelectorAll('#detail .pin-sign')].map((b) => b.getAttribute('aria-label') + (b.disabled ? ' off' : ''))`);
    assert.deepEqual((await signs()).sort(), ['Input n: positive off', 'Input s: negative', 'Input w: positive']);
    await tap('#detail .pin-sign[aria-label^="Input w"]');
    assert.deepEqual((await signs()).sort(), ['Input n: positive off', 'Input s: negative', 'Input w: negative']);
    const find = (text) => h.evaluate(`(() => { const f = document.getElementById('panel-filter'); f.value = '${text}'; f.dispatchEvent(new Event('input')); })()`);
    await find('V');
    await h.settle();
    assert.deepEqual((await shown()).filter((name) => name !== 'text-matches'), ['components', 'nets']);
    await find('');
    await h.settle();
    assert.deepEqual(await shown(), ['terminals']);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone a double tap on a sum opens its menu, with its input signs', async () => {
  const h = await start({ docs: { modulator: modulator() }, ...PHONE });
  try {
    await phone(h);
    await h.open('modulator');
    const { world } = helpers(h);
    const p = await world(-1200, 0);
    for (let i = 0; i < 2; i += 1) {
      await h.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...p, id: 0 }] });
      await h.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await h.settle();
    assert.ok(await h.evaluate(`!document.getElementById('component-context-menu').hidden && [...document.querySelectorAll('#component-context-menu button')].some((b) => b.textContent.startsWith('Input polarity'))`));
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('an edit in the analysis window keeps its place, and the press on Run after an edit starts the run', async () => {
  const h = await start({ docs: { modulator: modulator() }, width: 390, height: 700 });
  try {
    await phone(h, { width: 390, height: 700 });
    await h.open('modulator');
    const { tap, tapAt } = helpers(h);
    await tapAt({ x: 200, y: 100 });
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    // Safari lays out the page between the removal and the insertion of the new content.
    await h.evaluate(`(() => {
      const fill = Element.prototype.replaceChildren;
      Element.prototype.replaceChildren = function (...nodes) { fill.call(this); void document.body.offsetHeight; document.querySelector('.analysis-scroll').scrollTop; fill.call(this, ...nodes); };
      document.querySelector('.analysis-scroll').style.overflowAnchor = 'none';
      const bw = document.querySelector('.signal-flow-band-field[data-key="bw"]'); bw.value = '1/64'; bw.dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('.signal-flow-optimize').open = true;
    })()`);
    await h.settle();
    const top = () => h.evaluate(`document.querySelector('.analysis-scroll').scrollTop`);
    const edit = async (label, text) => {
      await h.evaluate(`document.querySelector('.signal-flow-optimize [aria-label="${label}"]').scrollIntoView({ block: 'center' })`);
      await h.settle();
      await tap(`.signal-flow-optimize [aria-label="${label}"]`);
      await h.evaluate(`document.activeElement.select()`);
      await h.send('Input.insertText', { text });
    };
    for (const label of ['k_1: Lowest value', 'Coefficient constraints', 'Amplitude, dBFS']) {
      await edit(label, label.startsWith('Coef') ? 'k_1 >= 0.1' : label.startsWith('Amp') ? '-7' : '0.1');
      const before = await top();
      assert.ok(before > 300, `${label} is at ${before}`);
      await tapAt({ x: 200, y: 100 });
      assert.ok(Math.abs(await top() - before) < 60, `${label}: from ${before} to ${await top()}`);
    }
    // A field that rebuilds the section when it applies: the press on Run counts.
    const limit = await h.evaluate(`document.querySelector('.signal-flow-optimize-limit input[type=text]').getAttribute('aria-label')`);
    await edit(limit.replaceAll('\\', '\\\\'), '-1');
    await h.evaluate(`document.querySelector('.signal-flow-optimize-run').scrollIntoView({ block: 'center' })`);
    await h.settle();
    const before = await top();
    await tap('.signal-flow-optimize-run');
    await h.until(`!!document.querySelector('.run-window')`, 5000);
    await h.until(`/best: (all|still)/.test(document.querySelector('.run-window-status')?.textContent)`, 60000);
    await h.evaluate(`document.querySelector('.run-window-stop').click()`);
    await h.until(`document.querySelector('.run-window-stop')?.textContent === 'Close'`, 60000);
    await h.evaluate(`document.querySelector('.run-window-stop').click()`);
    await h.settle();
    assert.ok(Math.abs(await top() - before) < 60, `after the run: from ${before} to ${await top()}`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the button of a window behind another brings it to the front, and closes it from there', async () => {
  const h = await start({ docs: { modulator: modulator() }, ...PHONE });
  try {
    await phone(h);
    await h.open('modulator');
    const { tapAt } = helpers(h);
    await tapAt({ x: 200, y: 100 });
    const press = async (id) => { await h.evaluate(`document.getElementById('${id}').click()`); await h.settle(); };
    const sheet = () => h.evaluate(`(() => { const el = document.querySelector('[data-sheet-front]'); return el && (el.querySelector('.floating-window-title')?.textContent.trim() || el.id); })()`);
    const open = () => h.evaluate(`[...document.querySelectorAll('.canvas-pane > .floating-window')].filter((el) => !el.hidden).length`);
    await press('btn-window-calculator');
    const calculator = await sheet();
    const buttons = await h.evaluate(`[...document.querySelectorAll('[id^="btn-window-"]')].map((b) => b.id).filter((id) => id !== 'btn-window-calculator')`);
    assert.ok(buttons.length >= 6, buttons.join(' '));
    for (const id of [...buttons, 'btn-analysis']) {
      await press(id);
      const name = await sheet();
      assert.notEqual(name, calculator, `${id} opens its window`);
      await press('btn-window-calculator');
      assert.equal(await sheet(), calculator, `the calculator comes from behind ${name}`);
      assert.equal(await open(), 2, id);
      await press(id);
      assert.equal(await sheet(), name, `${id} brings its window from behind`);
      await press(id);
      assert.equal(await sheet(), calculator, `${id} closes its window from the front`);
      assert.equal(await open(), 1, id);
    }
    // The command with `off` closes a window behind another.
    await press('btn-window-notes');
    await h.evaluate(`${h.module('command-line-ui.js')}.then((m) => { m.ACTIONS.calculator(false); })`);
    await h.settle();
    assert.equal(await open(), 1);
    assert.equal(await sheet(), 'Notes');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone with many open windows, the tab of the front window shows in full', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await helpers(h).tapAt({ x: 200, y: 100 });
    const windows = ['btn-window-calculator', 'btn-analysis', 'btn-window-plots', 'btn-window-sizing', 'btn-window-notes', 'btn-window-timing'];
    for (const id of [...windows, ...windows]) {
      await h.click(`#${id}`);
      await h.settle();
      const cut = await h.evaluate(`(() => { const row = document.getElementById('sheet-tabs')?.getBoundingClientRect(); const tab = document.querySelector('#sheet-tabs [aria-selected="true"]')?.getBoundingClientRect(); return tab ? Math.max(row.left - tab.left, tab.right - row.right) : 0; })()`);
      assert.ok(cut <= 1, `${cut} px of the tab of ${id} are out of view`);
    }
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone Plots in the analysis window brings the open Plots window to the front', async () => {
  const h = await start({ docs: { modulator: modulator() }, ...PHONE });
  try {
    await phone(h);
    await h.open('modulator');
    const { tap, tapAt } = helpers(h);
    await tapAt({ x: 200, y: 100 });
    const front = () => h.evaluate(`document.querySelector('[data-sheet-front] .floating-window-title')?.textContent`);
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await tap('#analysis-show-plots');
    assert.equal(await front(), 'Plots');
    await tap('#sheet-tabs [data-window="analysis-dialog"]');
    assert.equal(await front(), 'Signal-flow analysis');
    await tap('#analysis-show-plots');
    assert.equal(await front(), 'Plots');
    // The windows that a command shows come to the front in the same way.
    for (const [file, show, title] of [['notes-window.js', 'showNotes', 'Notes'], ['sizing-window.js', 'showSizing', null]]) {
      const run = () => h.evaluate(`${h.module(file)}.then((m) => { m.${show}(); })`);
      await run();
      await h.settle();
      const name = await front();
      if (title) assert.equal(name, title);
      await tap('#sheet-tabs [data-window="analysis-dialog"]');
      await run();
      await h.settle();
      assert.equal(await front(), name);
    }
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the mode bar of the analysis window shows the chosen mode in full', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    // The part of the chosen name that the bar cuts off, in pixels.
    const cut = () => h.evaluate(`(() => { const bar = document.querySelector('.analysis-mode').getBoundingClientRect(); const on = document.querySelector('.analysis-mode [aria-pressed="true"]').getBoundingClientRect(); return Math.max(0, bar.left - on.left, on.right - bar.right); })()`);
    for (const mode of ['synthesis', 'circuit']) {
      await h.evaluate(`document.querySelector('.analysis-mode [data-mode="${mode}"]').click()`);
      await h.settle();
      assert.ok(await cut() < 1, `${mode}: ${await cut()} px cut off`);
    }
    // Each analysis starts at its top, and its cards have one width.
    const mode = (name) => h.evaluate(`document.querySelector('.analysis-mode [data-mode="${name}"]').click()`);
    await h.evaluate(`document.querySelector('.analysis-scroll').scrollTop = 200`);
    await mode('switched-cap');
    await h.settle();
    assert.equal(await h.evaluate(`document.querySelector('.analysis-scroll').scrollTop`), 0);
    const widths = await h.evaluate(`[...document.querySelectorAll('.analysis-scroll fieldset')].filter((card) => card.offsetWidth && !card.parentElement.closest('fieldset')).map((card) => card.offsetWidth)`);
    assert.ok(widths.length > 1 && new Set(widths).size === 1, `widths ${widths}`);
    // The tab of the window has the name of the analysis.
    await h.evaluate(`document.getElementById('btn-window-notes').click()`);
    await h.settle();
    await h.evaluate(`document.querySelector('#sheet-tabs [data-window="analysis-dialog"]').click()`);
    await mode('synthesis');
    await h.settle();
    assert.equal(await h.evaluate(`document.querySelector('#sheet-tabs [data-window="analysis-dialog"]').textContent`), await h.evaluate(`document.getElementById('analysis-dialog-title').textContent`));
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('the phone dialogs keep their rows, their headings, and their width', async () => {
  const h = await start({ docs: { amp: amplifier(), beats: withBeats() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await helpers(h).tapAt({ x: 200, y: 100 });
    await h.evaluate(`document.getElementById('btn-export').click()`);
    await h.until(`!!document.querySelector('.export-dialog[open]')`);
    const [png, dpi] = await h.evaluate(`['.export-png', '.export-dpi'].map((q) => { const r = document.querySelector('.export-dialog ' + q).getBoundingClientRect(); return { mid: r.top + r.height / 2, left: r.left, right: r.right }; })`);
    assert.ok(Math.abs(png.mid - dpi.mid) <= 1 && dpi.left >= png.right, 'the resolution stands beside PNG');
    await h.evaluate(`document.querySelector('.export-dialog').close()`);

    await h.evaluate(`document.getElementById('btn-help').click()`);
    await h.evaluate(`[...document.querySelectorAll('#help-dialog [role=tab]')].find((tab) => tab.textContent.trim() === 'Math').click()`);
    await h.until(`!!document.querySelector('.help-math-table')?.offsetParent`);
    assert.ok(await h.evaluate(`(() => { const box = document.getElementById('help-math'); return box.scrollWidth <= box.clientWidth; })()`), 'the math tables fit');
    await h.evaluate(`document.getElementById('help-dialog').close()`);

    await h.evaluate(`document.getElementById('btn-atlas').click()`);
    await h.until(`!!document.getElementById('atlas-list').offsetParent`, 10000);
    await h.evaluate(`document.getElementById('atlas-list').click()`);
    await h.until(`!!document.querySelector('.atlas-list-sort')?.offsetParent`);
    assert.ok(await h.evaluate(`[...document.querySelectorAll('.atlas-list-sort')].every((b) => parseFloat(getComputedStyle(b).fontSize) >= 9)`), 'the list shows its sort headings');
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('Fit is at the bottom right, clear of the dock, the selection bar, and a window', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await helpers(h).tapAt({ x: 200, y: 100 });
    for (const size of [PHONE, { width: 320, height: 568 }, { width: 844, height: 390 }, { width: 820, height: 1180 }]) {
      await phone(h, size);
      await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['M1']); m.render(); })`);
      for (const windowOpen of [false, true]) {
        if (windowOpen) await h.evaluate(`document.getElementById('btn-window-calculator').click()`);
        await h.settle();
        const where = `${size.width} by ${size.height}, ${windowOpen ? 'a window' : 'no window'}`;
        const { fit, others, top } = await h.evaluate(`(() => {
          const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
          const fit = document.getElementById('btn-fit');
          const r = box(fit);
          return {
            fit: r,
            others: [...document.querySelectorAll('.canvas-pane > :is(.mode-toolbar, .floating-window)')].filter((el) => el.offsetWidth).map((el) => ({ name: el.id || el.className, ...box(el) })),
            top: document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2)?.closest('button') === fit,
          };
        })()`);
        assert.ok(top, `${where}: a tap gets to Fit`);
        assert.equal(others.length, windowOpen ? 3 : 2, where);
        for (const o of others) assert.ok(fit.right <= o.left || fit.left >= o.right || fit.bottom <= o.top || fit.top >= o.bottom, `${where}: clear of ${o.name}`);
        if (!windowOpen) assert.ok(size.width - fit.right <= 20 && size.height - fit.bottom <= 90, `${where}: in the corner`);
        if (windowOpen) await h.evaluate(`document.getElementById('btn-window-calculator').click()`);
      }
    }
  } finally {
    await h.stop();
  }
});

test('the phone top bar has one icon for the designs that link to this one, and Save shows and saves the changes', async () => {
  const parent = amplifier();
  parent.components.find((part) => part.refdes === 'M1').link = 'child';
  const h = await start({ docs: { child: amplifier(), 'a-parent-with-a-long-name': parent, second: parent }, ...PHONE });
  try {
    await phone(h);
    const { tap, shown } = helpers(h);
    const openName = () => h.evaluate(`document.getElementById('circuit-name').value`);
    const items = () => h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].filter((b) => b.offsetWidth).map((b) => b.textContent)`);
    const choose = async (name) => {
      await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`);
      await h.until(`document.getElementById('circuit-name').value === ${JSON.stringify(name)}`);
      await h.settle();
    };
    await h.open('child');
    await h.until(`!!document.querySelector('.hierarchy-button')`);
    await h.settle();
    assert.equal(await h.evaluate(`document.getElementById('hierarchy-trail').textContent`), '', 'an icon, no text');
    const fits = await h.evaluate(`(() => { const bar = document.querySelector('.toolbar'); const name = document.getElementById('circuit-name').getBoundingClientRect(); const undo = document.getElementById('btn-undo').getBoundingClientRect(); const more = document.getElementById('btn-document-menu').getBoundingClientRect(); return { over: bar.scrollWidth - bar.clientWidth, clear: undo.left - name.right, right: more.right }; })()`);
    assert.ok(fits.over <= 0 && fits.clear >= 0 && fits.right <= PHONE.width, JSON.stringify(fits));

    // On the smallest phones too, the picker of the designs does not go under Undo.
    await helpers(h).tapAt({ x: 200, y: 700 });
    for (const width of [390, 375, 360]) {
      await phone(h, { width, height: 740 });
      const under = await h.evaluate(`document.getElementById('circuit-select').getBoundingClientRect().right - document.getElementById('btn-undo').getBoundingClientRect().left`);
      assert.ok(under <= 0, `at ${width} px, ${under} px of the picker are under Undo`);
    }
    await phone(h);

    // Save is dim with nothing to save, and has the orange dot with a change.
    const save = () => h.evaluate(`(() => { const b = document.getElementById('btn-save'); return { on: !b.disabled, dot: getComputedStyle(b, '::after').content !== 'none' }; })()`);
    assert.equal(await shown('#btn-save'), true);
    assert.deepEqual(await save(), { on: false, dot: false });
    await h.evaluate(`window.__run('add resistor R9 --at 400 400')`);
    await h.settle();
    assert.deepEqual(await save(), { on: true, dot: true });
    assert.equal(await shown('#dirty-dot'), false, 'one dot, not two');
    await tap('#btn-save');
    await h.until(`document.getElementById('btn-save').disabled && document.getElementById('dirty-dot').hidden`);
    assert.deepEqual(await save(), { on: false, dot: false });

    // The icon opens the names; one opens that design, and the way back too.
    await tap('.hierarchy-button');
    assert.deepEqual(await items(), ['a-parent-with-a-long-name', 'second']);
    const place = await h.evaluate(`(() => { const m = document.querySelector('.component-context-menu').getBoundingClientRect(); const b = document.querySelector('.hierarchy-button').getBoundingClientRect(); return { below: m.top - b.bottom, side: m.left - b.left, right: m.right }; })()`);
    assert.ok(place.below >= 0 && place.below < 16 && Math.abs(place.side) < 12 && place.right <= PHONE.width, `the menu is at its icon: ${JSON.stringify(place)}`);
    await choose('second');
    assert.equal(await shown('#hierarchy-trail'), false, 'no design links to this one');
    await h.evaluate(`Promise.all([${h.module('hierarchy.js')}, ${h.module('editor-state.js')}]).then(([m, { editor }]) => m.enterLinkedDesign(editor.circuit.components.get('M1')))`);
    await h.until(`document.getElementById('circuit-name').value === 'child'`);
    await h.settle();
    await tap('.hierarchy-button');
    assert.deepEqual(await items(), ['second']);
    await choose('second');
    assert.equal(await openName(), 'second');

    // A computer has the same icon, its names in the tooltip and the menu.
    await computer(h);
    await h.open('child');
    await h.until(`!!document.querySelector('.hierarchy-button')`);
    assert.equal(await h.evaluate(`document.getElementById('hierarchy-trail').textContent`), '');
    assert.match(await h.evaluate(`document.querySelector('.hierarchy-button').title`), /a-parent-with-a-long-name, second/);
    await h.evaluate(`document.querySelector('.hierarchy-button').click()`);
    assert.deepEqual(await items(), ['a-parent-with-a-long-name', 'second']);
    const below = await h.evaluate(`document.querySelector('.component-context-menu').getBoundingClientRect().top - document.querySelector('.hierarchy-button').getBoundingClientRect().bottom`);
    assert.ok(below >= 0 && below < 12, `the menu is ${below} px below the icon`);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('on a phone the answers of the save question are in one row', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE, width: 360 });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`window.__run('add resistor R9 --at 400 400')`);
    await h.evaluate(`document.getElementById('btn-new-document').click()`);
    await h.until(`document.getElementById('switch-dialog').open`);
    const rows = await h.evaluate(`[...document.querySelectorAll('#switch-dialog button')].map((b) => Math.round(b.getBoundingClientRect().top))`);
    assert.equal(new Set(rows).size, 1, JSON.stringify(rows));
  } finally {
    await h.stop();
  }
});

test('taps on the pins of two gates draw the feedback of a latch as an X, from each end', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, tapAt, world } = helpers(h);
    const pin = async (x, y) => tapAt(await world(x, y));
    for (const second of [[[-120, 360], [120, 0]], [[120, 0], [-120, 360]]]) {
      await h.evaluate(`window.__run('clear'); window.__run('add nand2_gate U1 --at 0 0'); window.__run('add nand2_gate U2 --at 0 400 --mirrorY')`);
      await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
      await tap('#btn-mode-wire');
      await pin(-120, 40);
      await pin(120, 400);
      for (const [x, y] of second) await pin(x, y);
      const diagonals = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.nets.values()].map((net) => net.paths().flatMap((path) => path.slice(1).filter((q, i) => q.x !== path[i].x && q.y !== path[i].y)).length))`);
      assert.deepEqual(diagonals, [1, 1]);
      await tap('#btn-mode-select');
    }
  } finally {
    await h.stop();
  }
});

test('taps on a cross-coupled pair draw an X; one Undo gives the square wires, and the next wire leaves them', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const { tap, tapAt, world } = helpers(h);
    const pin = async (x, y) => tapAt(await world(x, y));
    const diagonals = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.nets.values()].map((net) => net.paths().flatMap((path) => path.slice(1).filter((q, i) => q.x !== path[i].x && q.y !== path[i].y)).length))`);
    await h.evaluate(`['clear', 'add nmos M1 --at 0 0 --mirrorX', 'add nmos M2 --at 480 0', 'add resistor R1 --at -240 -240'].forEach((line) => window.__run(line))`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await tap('#btn-mode-wire');
    for (const [x, y] of [[0, -80], [360, 0], [480, -80], [120, 0]]) await pin(x, y);
    assert.deepEqual(await diagonals(), [1, 1]);
    await tap('#btn-undo');
    assert.deepEqual(await diagonals(), [0, 0]);
    await pin(-160, -240);
    await pin(0, -80);
    assert.deepEqual(await diagonals(), [0, 0]);
  } finally {
    await h.stop();
  }
});

test('the glow of a net goes when the finger that draws a wire lifts', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    await h.evaluate(`(() => { for (const [ref, at] of [['R91', '0 2000'], ['R92', '400 2000'], ['R93', '0 2240']]) window.__run('add resistor ' + ref + ' --at ' + at); })()`);
    const { tap, world } = helpers(h);
    const glow = () => h.evaluate(`document.querySelectorAll('.gesture-hover-net').length`);
    const touch = (type, ...points) => h.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ ...p, id: 0 })) });
    const drag = async (from, to) => {
      await touch('touchStart', from);
      for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: from.x + ((to.x - from.x) * k) / 6, y: from.y + ((to.y - from.y) * k) / 6 });
      await touch('touchEnd');
      await h.settle();
    };
    await tap('#btn-fit');
    await tap('#btn-mode-wire');
    await drag(await world(80, 2000), await world(320, 2000));
    // The second wire ends on a pin that has a wire: that net glows below the finger.
    await drag(await world(80, 2240), await world(320, 2000));
    const pins = await h.evaluate(`window.__circuit().nets.find((net) => net.terminals.includes('R93.b'))?.terminals.length`);
    assert.equal(pins, 3, 'the two wires are drawn');
    assert.equal(await glow(), 0);
  } finally {
    await h.stop();
  }
});

test('on a phone, a More link keeps the lines of its hint together, and each field has text of one size', async () => {
  const h = await start({ docs: { mod: modulator() }, ...PHONE });
  try {
    await phone(h);
    await h.open('mod');
    await helpers(h).tap('#btn-mode-select');
    await h.key('S');
    await h.until(`document.querySelector('#analysis-dialog .hint-more')`);
    const seen = await h.evaluate(`(() => {
      const more = [...document.querySelectorAll('#analysis-dialog .hint-more')].find((el) => el.offsetParent);
      const names = [...document.querySelectorAll('#analysis-dialog .name-field.rich .name-field-text, #analysis-dialog select')].filter((el) => el.offsetParent);
      return { more: more.offsetHeight, line: parseFloat(getComputedStyle(more).fontSize), sizes: [...new Set(names.map((el) => getComputedStyle(el).fontSize))] };
    })()`);
    assert.ok(seen.more < 2 * seen.line, `More is ${seen.more} px high in a text of ${seen.line} px`);
    assert.deepEqual(seen.sizes, ['16px']);
  } finally {
    await h.stop();
  }
});
