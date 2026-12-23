/** Runs in a worker thread of their own, the latest ask winning
 *  (src/web/worker-thread.js): a run no longer wanted ends. */

import { test, after } from 'node:test';
import assert from 'node:assert/strict';

const made = [];
const before = globalThis.Worker;
globalThis.Worker = class {
  constructor() { this.asked = []; this.ended = false; made.push(this); }
  postMessage(message) { this.asked.push(message); }
  terminate() { this.ended = true; }
};
after(() => { globalThis.Worker = before; });

const { latestRunner } = await import('../src/web/worker-thread.js');

test('a run dropped ends its worker and gives nothing; a worker with no run stays for the next', () => {
  const runner = latestRunner('spectrum', () => { throw new Error('not in this thread'); });
  const got = [];
  runner.ask({ n: 1 }, (result) => got.push(result.n));
  made[0].onmessage({ data: { type: 'spectrum', id: made[0].asked[0].id, n: 1 } });
  assert.deepEqual(got, [1]);
  runner.drop();
  assert.equal(made[0].ended, false, 'no run goes on: the worker stays');
  runner.ask({ n: 2 }, (result) => got.push(result.n));
  assert.equal(made.length, 1);
  runner.drop();
  assert.equal(made[0].ended, true, 'the run goes on: it ends');
  runner.ask({ n: 3 }, (result) => got.push(result.n));
  made[1].onmessage({ data: { type: 'spectrum', id: made[1].asked[0].id, n: 3 } });
  assert.deepEqual(got, [1, 3]);
});
