import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { DOUBLE_TAP_MS, HOLD_MS, createTouchInput } from '../src/web/touch-input.js';
import { pinchOf, pinchedView } from '../src/web/gestures.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

/** A recognizer and the log of what it told its host. */
function rig(answers = {}) {
  const log = [];
  const host = { idle: () => true, dragKind: () => 'press', hold: () => 'radial', down: () => false, ...answers };
  for (const name of ['tap', 'press', 'box', 'aim', 'move', 'release', 'cancel', 'doubleTap', 'radialEnd', 'panStart', 'pan', 'panEnd', 'pinchStart', 'pinch', 'pinchEnd']) {
    host[name] = () => { log.push(name); };
  }
  const input = createTouchInput(host);
  const ev = (id, x, y, pointerType = 'touch') => ({ pointerId: id, clientX: x, clientY: y, pointerType });
  return {
    log,
    down: (id, x, y, type) => input.down(ev(id, x, y, type)),
    move: (id, x, y, type) => input.move(ev(id, x, y, type)),
    up: (id, x, y, type) => input.up(ev(id, x, y, type)),
    cancel: (id) => input.cancel(ev(id, 0, 0)),
  };
}

test('a press is told to the editor only when it is known: a tap at its release', () => {
  const t = rig();
  t.down(1, 100, 100);
  t.move(1, 104, 103); // a finger is never quite still
  assert.deepEqual(t.log, []);
  t.up(1, 104, 103);
  assert.deepEqual(t.log, ['tap']);
});

test('two quick taps are a double tap; slow ones, far ones, and taps of a tool are not', () => {
  const t = rig();
  const tap = (x) => { t.down(1, x, 100); t.up(1, x, 100); };
  tap(100); tap(105);
  assert.deepEqual(t.log, ['tap', 'doubleTap']);
  mock.timers.tick(10);
  tap(100);
  assert.deepEqual(t.log, ['tap', 'doubleTap', 'tap'], 'a third tap starts again');
  mock.timers.tick(DOUBLE_TAP_MS);
  tap(100);
  tap(200);
  assert.deepEqual(t.log.slice(3), ['tap', 'tap']);
  const tool = rig({ idle: () => false });
  for (let i = 0; i < 2; i += 1) { tool.down(1, 100, 100); tool.up(1, 100, 100); }
  assert.deepEqual(tool.log, ['tap', 'tap']);
});

test('a drag is an edit, the view, a box, or an aim, as the editor answers', () => {
  const drag = (kind) => {
    const t = rig({ dragKind: () => kind });
    t.down(1, 100, 100); t.move(1, 130, 100); t.up(1, 140, 100);
    return t.log;
  };
  assert.deepEqual(drag('press'), ['press', 'move', 'release']);
  assert.deepEqual(drag('box'), ['box', 'move', 'release']);
  assert.deepEqual(drag('pan'), ['panStart', 'pan', 'panEnd']);
  assert.deepEqual(drag('aim'), ['aim', 'tap'], 'the tool acts at the release');
  assert.deepEqual(drag('draw'), ['tap', 'aim', 'tap'], 'the wire starts at the press');
});

test('a hold opens the radial menu; a drag before it, or nothing to open, does not', () => {
  const t = rig();
  t.down(1, 100, 100);
  mock.timers.tick(HOLD_MS);
  t.move(1, 150, 100); t.up(1, 150, 100);
  assert.deepEqual(t.log, ['move', 'radialEnd']);
  const dragged = rig({ dragKind: () => 'pan' });
  dragged.down(1, 100, 100); dragged.move(1, 150, 100);
  mock.timers.tick(HOLD_MS);
  dragged.up(1, 150, 100);
  assert.deepEqual(dragged.log, ['panStart', 'pan', 'panEnd']);
  const menu = rig({ hold: () => 'spent' });
  menu.down(1, 100, 100);
  mock.timers.tick(HOLD_MS);
  menu.move(1, 150, 100); menu.up(1, 150, 100);
  assert.deepEqual(menu.log, [], 'its menu is open: the release does nothing more');
});

test('a second finger pinches: no press is told, and a drag on its way is canceled', () => {
  const t = rig();
  t.down(1, 100, 100); t.down(2, 200, 100);
  t.move(1, 80, 100); t.move(2, 220, 100);
  mock.timers.tick(HOLD_MS);
  t.up(2, 220, 100);
  t.move(1, 70, 100);
  t.up(1, 70, 100);
  assert.deepEqual(t.log, ['pinchStart', 'pinch', 'pinch', 'pinchEnd', 'panStart', 'pan', 'panEnd'], 'the finger that stays moves the view');
  const dragging = rig();
  dragging.down(1, 100, 100); dragging.move(1, 150, 100); dragging.down(2, 200, 100);
  assert.deepEqual(dragging.log, ['press', 'move', 'cancel', 'pinchStart']);
});

test('a press that closes a text field does only that, and a canceled pointer leaves nothing', () => {
  const t = rig({ down: () => true });
  t.down(1, 100, 100); t.move(1, 150, 100); t.up(1, 150, 100);
  assert.deepEqual(t.log, []);
  const canceled = rig();
  canceled.down(1, 100, 100); canceled.move(1, 150, 100); canceled.cancel(1); canceled.up(1, 150, 100);
  assert.deepEqual(canceled.log, ['press', 'move', 'cancel']);
  const elsewhere = rig();
  elsewhere.cancel(7); elsewhere.up(7, 0, 0);
  assert.deepEqual(elsewhere.log, [], 'a pointer that pressed something else is not ours');
});

test('a palm beside the pen does nothing, and a pen takes over from a palm that came first', () => {
  const t = rig();
  t.down(1, 100, 100, 'pen');
  t.down(2, 300, 300); t.move(2, 350, 300); t.up(2, 350, 300);
  t.move(1, 110, 100, 'pen'); t.up(1, 110, 100, 'pen');
  assert.deepEqual(t.log, ['press', 'move', 'release']);
  const palm = rig();
  palm.down(2, 300, 300); palm.down(1, 100, 100, 'pen'); palm.up(1, 100, 100, 'pen'); palm.up(2, 300, 300);
  assert.deepEqual(palm.log, ['tap']);
});

test('a pinch keeps the point of the drawing between the fingers, and stops at the zoom limits', () => {
  const view = { x: 0, y: 0, w: 1000, h: 500 };
  const pane = { left: 100, top: 50, width: 500 };
  const world = (v, p) => ({ x: v.x + ((p.x - pane.left) * v.w) / pane.width, y: v.y + ((p.y - pane.top) * v.w) / pane.width });
  const pinch = pinchOf([{ x: 200, y: 150 }, { x: 300, y: 150 }], view);
  const apart = pinchedView(pinch, [{ x: 200, y: 200 }, { x: 400, y: 200 }], pane);
  assert.equal(apart.w, 500, 'twice as far apart: twice as large');
  assert.equal(apart.h, 250);
  assert.deepEqual(world(apart, { x: 300, y: 200 }), world(view, { x: 250, y: 150 }));
  const limited = pinchedView(pinch, [{ x: 200, y: 150 }, { x: 2200, y: 150 }], pane, { min: 400 });
  assert.equal(limited.w, 400);
  assert.deepEqual(world(limited, { x: 1200, y: 150 }), world(view, { x: 250, y: 150 }), 'still at its point');
});
