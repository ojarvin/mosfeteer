/** What the browser tests of the phone layout share. */
import assert from 'node:assert/strict';

export const PHONE = { width: 390, height: 844 };

export async function phone(h, { width, height } = PHONE) {
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await h.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });
  await h.settle();
}

/** A computer's wide window: a mouse is its main pointer. */
export async function computer(h) {
  await h.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await h.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await h.settle();
}

/** Where a surface floats on a phone, beside the dock: the dock's edges,
 *  the room down to the dock, and the surface's corner radius. */
export const floatBox = (h, sel) => h.evaluate(`(() => {
  const el = document.querySelector('${sel}');
  const r = el.getBoundingClientRect();
  const dock = document.querySelector('.mode-group.mode-toolbar').getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(r.right), dockLeft: Math.round(dock.left), dockRight: Math.round(dock.right), gap: Math.round(dock.top - r.bottom), radius: parseFloat(getComputedStyle(el).borderBottomLeftRadius) };
})()`);

/** A surface floats as the dock does: inset as it, clear above it, round. */
export function assertFloats(box, what) {
  assert.ok(Math.abs(box.left - box.dockLeft) <= 1 && Math.abs(box.right - box.dockRight) <= 1, `${what} is at ${box.left}..${box.right}, the dock at ${box.dockLeft}..${box.dockRight}`);
  assert.ok(box.gap >= 4, `${what} is ${box.gap} px above the dock`);
  assert.ok(box.radius > 20, `the corner of ${what} is ${box.radius} px`);
}

export function helpers(h) {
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
