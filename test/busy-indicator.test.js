/** The path of the busy dots (busy-indicator.js): it loops with no jump and
 *  stays in its box. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { busyDot } from '../src/web/busy-indicator.js';

const DOTS = Array.from({ length: 14 }, (_, index) => index);

test('the busy dots end their loop where they start, and stay in their box', () => {
  for (const index of DOTS) {
    const [first, last] = [busyDot(index, 0), busyDot(index, 1)];
    for (const key of ['x', 'y', 'scale', 'opacity']) assert.ok(Math.abs(first[key] - last[key]) < 1e-9, `${key} of dot ${index}`);
    for (let t = 0; t <= 1; t += 1 / 200) {
      const { x, y } = busyDot(index, t);
      assert.ok(x >= -0.01 && x <= 37 && Math.abs(y) <= 5.51, `dot ${index} at ${t}: ${x}, ${y}`);
    }
  }
});

test('the busy dots are a circle at the start of the loop, and two opposite waves in its middle', () => {
  for (const index of DOTS) {
    const { x, y } = busyDot(index, 0);
    assert.ok(Math.abs(Math.hypot(x - 5.5, y) - 5.5) < 1e-9, `dot ${index} is on the circle`);
  }
  for (const index of DOTS.slice(0, 7)) {
    const [a, b] = [busyDot(index, 0.5), busyDot(index + 7, 0.5)];
    assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y + b.y) < 1e-9, `column ${index}`);
  }
});
