/** The view that a ghost near an edge moves: how fast, and when it stops. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEdgePan, edgeVelocity, EDGE_IDLE_REACH, EDGE_SPEED, EDGE_ZONE } from '../src/web/edge-pan.js';

const AREA = { left: 50, top: 100, right: 1050, bottom: 900 };

test('the pan is zero away from the edges, soft at the border of the zone, and has its full speed at the edge', () => {
  assert.deepEqual(edgeVelocity({ x: 500, y: 500 }, AREA), { x: 0, y: 0 });
  assert.deepEqual(edgeVelocity({ x: AREA.right - EDGE_ZONE, y: 500 }, AREA), { x: 0, y: 0 });
  const at = (inside) => edgeVelocity({ x: AREA.right - inside, y: 500 }, AREA).x;
  assert.ok(at(EDGE_ZONE * 0.75) > 0 && at(EDGE_ZONE * 0.75) < EDGE_SPEED / 10);
  assert.ok(at(EDGE_ZONE / 2) < at(EDGE_ZONE / 4));
  assert.equal(at(0), EDGE_SPEED);
  assert.equal(at(-20), EDGE_SPEED);
  assert.deepEqual(edgeVelocity({ x: AREA.left, y: AREA.top }, AREA), { x: -EDGE_SPEED, y: -EDGE_SPEED });
});

test('the lower edge is the finger\'s, not that of the ghost above it; a small canvas has a small zone', () => {
  assert.equal(edgeVelocity({ x: 500, y: 820, below: 900 }, AREA).y, EDGE_SPEED);
  assert.equal(edgeVelocity({ x: 60, y: 100 }, { left: 0, top: 0, right: 200, bottom: 200 }).x, 0);
  assert.deepEqual(edgeVelocity({ x: 0, y: 0 }, { left: 0, top: 0, right: 0, bottom: 0 }), { x: 0, y: 0 });
});

/** A pan with its frames run by hand. */
function driven(run) {
  const frames = [];
  const real = { raf: globalThis.requestAnimationFrame, caf: globalThis.cancelAnimationFrame };
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  globalThis.cancelAnimationFrame = () => { frames.length = 0; };
  try {
    const seen = { x: 0, held: true, steps: [] };
    const pan = createEdgePan({ active: () => seen.held, area: () => AREA, move: (dx) => { seen.x += dx; seen.steps.push(dx); } });
    let now = performance.now();
    run({ pan, seen, tick: (ms = 16) => { now += ms; frames.shift()?.(now); }, waiting: () => frames.length });
  } finally {
    globalThis.requestAnimationFrame = real.raf;
    globalThis.cancelAnimationFrame = real.caf;
  }
}

test('the pan eases in, goes on with no move of the pointer, and ends with the ghost or away from the edge', () => driven(({ pan, seen, tick, waiting }) => {
  const edge = { clientX: AREA.right, clientY: 500 };
  pan.follow(edge);
  for (let i = 0; i < 6; i++) tick();
  assert.ok(seen.x > 0 && seen.x < 3, `a short stay moves little: ${seen.x}`);
  for (let i = 0; i < 60; i++) tick();
  assert.ok(Math.max(...seen.steps) <= EDGE_SPEED * 0.05 + 1e-9);
  assert.ok(seen.steps.every((v, i) => i === 0 || v >= seen.steps[i - 1] - 0.1), 'no jump');
  // A frame that comes late does not make up for its time.
  const before = seen.x;
  tick(5000);
  assert.ok(seen.x - before <= EDGE_SPEED * 0.05 + 1e-9);
  pan.follow({ clientX: 500, clientY: 500 });
  assert.equal(pan.running(), false);
  assert.equal(waiting(), 0);
  pan.follow(edge);
  tick();
  seen.held = false;
  tick();
  assert.equal(pan.running(), false);
}));

test('a pointer that is left at an edge stops the pan after a set distance; a move of it starts the pan again', () => driven(({ pan, seen, tick }) => {
  const edge = { clientX: AREA.right, clientY: 500 };
  pan.follow(edge);
  for (let i = 0; i < 2000 && pan.running(); i++) tick();
  assert.equal(pan.running(), false);
  assert.ok(Math.abs(seen.x - EDGE_IDLE_REACH * 1000) < EDGE_SPEED / 20);
  pan.follow(edge);
  assert.equal(pan.running(), true);
}));
