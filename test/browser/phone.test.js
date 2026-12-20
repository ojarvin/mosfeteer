// The small-screen layout (compact-layout.js) on a phone-sized window.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start } from './harness.js';
import { amplifier } from './fixtures.js';

const PHONE = { width: 390, height: 844 };

async function phone(h, { width, height } = PHONE) {
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await h.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await h.settle();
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
    assert.ok(Math.abs(bars.dockBottom - PHONE.height) < 2, `dock ends at ${bars.dockBottom}`);
    assert.ok(bars.dockWidth > PHONE.width - 2, `dock is ${bars.dockWidth} px wide`);
    for (const sel of ['#btn-mode-select', '#btn-rail-tools', '#btn-rail-annotate']) assert.ok(await shown(sel), sel);
    // The controls without a slot are in the tools strip.
    assert.equal(await h.evaluate(`document.getElementById('tools-flyout').contains(document.getElementById('btn-mode-align'))`), true);
    assert.equal(await h.evaluate(`document.getElementById('compact-view-actions').contains(document.getElementById('touch-fit'))`), true);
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
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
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
    await tap('#touch-menu');
    assert.equal(await h.evaluate(`!document.getElementById('component-context-menu').hidden`), true);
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
    assert.equal(await h.evaluate(`Math.round(document.getElementById('settings-menu').getBoundingClientRect().width)`), PHONE.width);
    assert.deepEqual(h.exceptions(), []);
  } finally {
    await h.stop();
  }
});

test('a wider window puts each moved control back in its own place', async () => {
  const h = await start({ docs: { amp: amplifier() }, ...PHONE });
  try {
    await phone(h);
    await h.open('amp');
    const homes = `(() => ['btn-mode-align', 'btn-mode-net-label', 'touch-fit', 'touch-select-more'].map((id) => document.getElementById(id).parentElement.id || document.getElementById(id).parentElement.className))()`;
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await h.settle();
    const wide = await h.evaluate(homes);
    assert.equal(await h.evaluate(`document.documentElement.hasAttribute('data-layout')`), false);
    await phone(h);
    assert.equal(await h.evaluate(`document.documentElement.dataset.layout`), 'compact');
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await h.settle();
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
    const box = await h.evaluate(`(() => {
      const menu = document.getElementById('insert-menu').getBoundingClientRect();
      const dock = document.querySelector('.mode-group.mode-toolbar').getBoundingClientRect();
      return { bottom: menu.bottom, dockTop: dock.top, width: menu.width };
    })()`);
    assert.ok(box.bottom <= box.dockTop + 1, `the list ends at ${box.bottom}, the dock starts at ${box.dockTop}`);
    assert.ok(box.width > PHONE.width - 2, `the list is ${box.width} px wide`);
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
