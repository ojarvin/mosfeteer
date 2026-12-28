import test, { afterEach, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { DOUBLE_TAP_MS, FINGERS_TAP_MS, HOLD_MS, TOGETHER_MS, createTouchInput } from '../src/web/touch-input.js';
import { pinchOf, pinchedView } from '../src/web/gestures.js';

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'] }));
afterEach(() => mock.timers.reset());

/** A recognizer and the log of what it told its host. */
function rig(answers = {}) {
  const log = [];
  const host = { idle: () => true, dragKind: () => 'press', hold: () => 'radial', down: () => false, ghost: () => false, ...answers };
  for (const name of ['tap', 'press', 'box', 'pick', 'aim', 'aimEnd', 'move', 'release', 'cancel', 'doubleTap', 'radialEnd', 'panStart', 'pan', 'panEnd', 'pinchStart', 'pinch', 'pinchEnd']) {
    host[name] = () => { log.push(name); };
  }
  host.fingersTap = (count) => { log.push(`fingers ${count}`); };
  host.turn = (direction) => { log.push(direction > 0 ? 'clockwise' : 'counterclockwise'); };
  host.flip = (axis) => { log.push(`flip ${axis}`); };
  const input = createTouchInput(host);
  const ev = (id, x, y, pointerType = 'touch') => ({ pointerId: id, clientX: x, clientY: y, pointerType });
  return {
    log,
    down: (id, x, y, type) => input.down(ev(id, x, y, type)),
    move: (id, x, y, type) => input.move(ev(id, x, y, type)),
    up: (id, x, y, type) => input.up(ev(id, x, y, type)),
    cancel: (id) => input.cancel(ev(id, 0, 0)),
    lose: (...ids) => input.lose(ids),
    reset: () => input.reset(),
    count: () => input.count(),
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

test('an aim that a pinch or the browser stops is told to the editor, and acts nowhere', () => {
  for (const stop of [(t) => t.down(2, 200, 100), (t) => t.cancel(1)]) {
    const t = rig({ dragKind: () => 'aim' });
    t.down(1, 100, 100); t.move(1, 130, 100);
    mock.timers.tick(TOGETHER_MS + 10);
    stop(t);
    assert.deepEqual(t.log.slice(0, 2), ['aim', 'aimEnd']);
    assert.ok(!t.log.includes('tap'));
  }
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

test('a drag soon after a tap boxes where the drag alone moves the view', () => {
  const t = rig({ dragKind: () => 'pan' });
  t.down(1, 100, 100); t.up(1, 100, 100);
  t.down(1, 104, 100); t.move(1, 160, 160); t.up(1, 160, 160);
  assert.deepEqual(t.log, ['tap', 'box', 'move', 'release']);
  mock.timers.tick(1000);
  t.down(1, 100, 100); t.move(1, 160, 160); t.up(1, 160, 160);
  assert.deepEqual(t.log.slice(4), ['panStart', 'pan', 'panEnd']);
  const object = rig({ dragKind: () => 'press' });
  object.down(1, 100, 100); object.up(1, 100, 100);
  object.down(1, 100, 100); object.move(1, 160, 160); object.up(1, 160, 160);
  assert.deepEqual(object.log, ['tap', 'press', 'move', 'release'], 'an object that a drag edits is still dragged');
});

test('beside a finger on an object, each tap of a second finger picks; a move of either pinches', () => {
  const t = rig({ holds: () => true });
  t.down(1, 100, 100);
  mock.timers.tick(TOGETHER_MS);
  t.down(2, 300, 100); t.up(2, 302, 100);
  t.down(3, 300, 200); t.up(3, 300, 200);
  mock.timers.tick(HOLD_MS);
  t.up(1, 100, 100);
  assert.deepEqual(t.log, ['pick', 'pick']);
  const late = rig({ holds: () => true });
  late.down(1, 100, 100);
  mock.timers.tick(HOLD_MS);
  late.down(2, 300, 100); late.up(2, 300, 100); late.up(1, 100, 100);
  assert.deepEqual(late.log, ['cancel', 'pick'], 'the ring closes');
  const pinch = rig({ holds: () => true });
  pinch.down(1, 100, 100); pinch.down(2, 300, 100);
  pinch.move(2, 340, 100); pinch.move(1, 60, 100);
  assert.deepEqual(pinch.log, ['pinchStart', 'pinch', 'pinch']);
  const lifted = rig({ holds: () => true });
  lifted.down(1, 100, 100); mock.timers.tick(FINGERS_TAP_MS); lifted.down(2, 300, 100); lifted.up(1, 100, 100); lifted.up(2, 300, 100);
  assert.deepEqual(lifted.log, []);
});

test('a tap of two fingers at one time is told, and one of three, also on an object', () => {
  for (const holds of [false, true]) {
    const t = rig({ holds: () => holds });
    t.down(1, 100, 100); t.down(2, 200, 100); t.move(2, 203, 101); t.up(2, 203, 101); t.up(1, 100, 100);
    assert.deepEqual(t.log.filter((name) => !/^pinch|^pan/.test(name)), ['fingers 2']);
    assert.ok(!t.log.includes('pinch'), 'the view stays');
    t.log.length = 0;
    t.down(1, 100, 100); t.down(2, 200, 100); t.down(3, 300, 100); t.up(1, 100, 100); t.up(3, 300, 100); t.up(2, 200, 100);
    assert.deepEqual(t.log.filter((name) => !/^pinch|^pan/.test(name)), ['fingers 3']);
  }
  const moved = rig();
  moved.down(1, 100, 100); moved.down(2, 200, 100); moved.move(2, 240, 100); moved.up(2, 240, 100); moved.up(1, 100, 100);
  const slow = rig();
  slow.down(1, 100, 100); slow.down(2, 200, 100); mock.timers.tick(FINGERS_TAP_MS + 1); slow.up(2, 200, 100); slow.up(1, 100, 100);
  const closes = rig({ down: () => true });
  closes.down(1, 100, 100); closes.down(2, 200, 100); closes.up(2, 200, 100); closes.up(1, 100, 100);
  for (const t of [moved, slow, closes]) assert.ok(!t.log.some((name) => name.startsWith('fingers')), t.log.join());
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

/** A ghost that finger 1 holds at (300, 300), with the log empty. */
function held(answers = {}) {
  const t = rig({ dragKind: () => 'aim', ghost: () => true, ...answers });
  t.down(1, 280, 300);
  t.move(1, 300, 300);
  t.log.length = 0;
  return t;
}

/** Finger 2 goes around (300, 300) from one angle to another, in degrees. */
function twist(t, from, to, radius = 150) {
  const at = (deg) => [300 + radius * Math.cos((deg * Math.PI) / 180), 300 + radius * Math.sin((deg * Math.PI) / 180)];
  t.down(2, ...at(from));
  const step = Math.sign(to - from) * 5;
  for (let deg = from; deg !== to; deg += step) t.move(2, ...at(deg + step));
  return () => t.up(2, ...at(to));
}

test('a twist beside a held ghost turns it a step at a time, in the direction of the fingers', () => {
  const t = held();
  let up = twist(t, 0, 45);
  assert.deepEqual(t.log, ['clockwise'], 'one comfortable twist is one turn');
  up();
  up = twist(t, 10, -100);
  assert.deepEqual(t.log, ['clockwise', 'counterclockwise', 'counterclockwise']);
  up();
  t.log.length = 0;
  twist(t, 170, 230)();
  assert.deepEqual(t.log, ['clockwise'], 'also across the half circle');
  t.log.length = 0;
  t.down(2, 450, 300);
  for (const deg of [40, 25, 40, 25, 40]) t.move(2, 300 + 150 * Math.cos((deg * Math.PI) / 180), 300 + 150 * Math.sin((deg * Math.PI) / 180));
  assert.deepEqual(t.log, ['clockwise'], 'fingers that tremble at the limit do not flutter the ghost');
  t.up(2, 400, 400);
  t.log.length = 0;
  t.move(1, 320, 300);
  t.up(1, 320, 300);
  assert.deepEqual(t.log, ['aim', 'tap'], 'the first finger goes on and puts it down');
});

test('a tap beside a held ghost flips it left to right, above or below it top to bottom', () => {
  for (const [x, y, axis] of [[420, 320, 'x'], [180, 290, 'x'], [310, 420, 'y'], [280, 180, 'y']]) {
    const t = held();
    t.down(2, x, y); t.up(2, x, y);
    assert.deepEqual(t.log, [`flip ${axis}`]);
  }
  const t = held();
  t.down(2, 420, 300);
  mock.timers.tick(HOLD_MS + 1);
  t.up(2, 420, 300);
  assert.deepEqual(t.log, [], 'a finger that rests is not a tap');
});

test('two fingers nearer or farther zoom with the ghost still under the first one', () => {
  const t = held();
  t.down(2, 400, 300);
  t.move(2, 410, 300);
  assert.deepEqual(t.log, [], 'not yet known');
  t.move(2, 440, 300);
  t.move(1, 290, 300);
  assert.deepEqual(t.log, ['pinchStart', 'pinch', 'aim', 'pinch', 'aim']);
  t.up(2, 440, 300);
  t.up(1, 290, 300);
  assert.deepEqual(t.log.slice(5), ['pinchEnd', 'tap'], 'no turn, no flip, and no pan');
  const moving = held({ dragKind: () => 'press' });
  moving.down(2, 400, 300); moving.move(2, 460, 300); moving.up(1, 300, 300);
  assert.deepEqual(moving.log, ['pinchStart', 'pinch', 'move', 'pinchEnd', 'release'], 'a move, put down beside the second finger');
  moving.move(2, 500, 300); moving.up(2, 500, 300);
  assert.equal(moving.log.length, 5, 'the finger that is left does nothing');
});

test('a hold takes the ghost for a second finger', () => {
  const t = rig({ hold: () => 'aim', dragKind: () => 'aim', ghost: () => true });
  t.down(1, 300, 300);
  mock.timers.tick(HOLD_MS);
  t.down(2, 420, 300); t.up(2, 420, 300);
  t.up(1, 300, 300);
  assert.deepEqual(t.log, ['flip x', 'tap']);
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

test('a finger whose release is lost does not stay: the next press is a press again', () => {
  const t = rig({ dragKind: () => 'pan' });
  t.down(1, 100, 100); // its release never comes
  t.down(2, 300, 300);
  assert.equal(t.count(), 2);
  t.lose(1); // the glass has one finger
  t.up(2, 300, 300);
  assert.deepEqual(t.log, ['pinchStart', 'pinchEnd', 'tap']);
  assert.equal(t.count(), 0);
});

test('a reset, or a finger that is gone, ends what is in progress with no tap', () => {
  const t = rig({ dragKind: () => 'pan' });
  t.lose(1); // nothing is down
  t.down(2, 100, 100);
  t.move(2, 160, 100);
  t.lose(2);
  assert.deepEqual(t.log, ['panStart', 'pan', 'panEnd']);
  t.down(3, 100, 100);
  t.reset();
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(t.log, ['panStart', 'pan', 'panEnd'], 'no hold after the app goes away');
  assert.equal(t.count(), 0);
});
