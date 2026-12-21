/** The budget of a Derive: the default for a command, larger where the
 *  user can stop it, and the progress of its steps. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { deriveSmallSignal, smallSignalRequest } from '../src/core/analysis/derive.js';
import { DEFAULT_MAX_OPERATIONS, STOPPABLE_MAX_OPERATIONS, watchOperationSteps } from '../src/core/analysis/rational.js';
import { amplifier } from './browser/fixtures.js';

const net = (circuit, ref) => circuit.netOfTerminal(`${ref}.p`).id;
const form = (circuit, extra = {}) => ({ input: net(circuit, 'VIN'), output: net(circuit, 'VOUT'), ...extra });

test('a form passes its budget to the solve, and none leaves the default', () => {
  const circuit = Circuit.fromJSON(amplifier());
  assert.equal(smallSignalRequest(circuit, form(circuit)).request.maxOperations, undefined);
  assert.equal(smallSignalRequest(circuit, form(circuit, { maxOperations: STOPPABLE_MAX_OPERATIONS })).request.maxOperations, STOPPABLE_MAX_OPERATIONS);
  assert.ok(STOPPABLE_MAX_OPERATIONS > DEFAULT_MAX_OPERATIONS);
  // A budget too small stops the solve: the budget reaches it.
  const small = deriveSmallSignal(circuit, form(circuit, { maxOperations: 10 }));
  assert.equal(small.ok, false);
  assert.match(small.error, /budget/);
  assert.equal(deriveSmallSignal(circuit, form(circuit)).ok, true);
});

test('a watch hears the steps of a solve, counted from its start, and stops when it is cleared', () => {
  const circuit = Circuit.fromJSON(amplifier());
  const heard = [];
  watchOperationSteps((steps) => heard.push(steps), 50);
  try {
    assert.equal(deriveSmallSignal(circuit, form(circuit)).ok, true);
  } finally {
    watchOperationSteps(null);
  }
  assert.ok(heard.length > 2, `${heard.length} reports`);
  assert.ok(heard[0] >= 50 && heard[0] < 100, `the first at about 50 steps: ${heard[0]}`);
  assert.ok(heard.every((steps, i) => i === 0 || steps > heard[i - 1]), 'the count grows');
  const count = heard.length;
  deriveSmallSignal(circuit, form(circuit));
  assert.equal(heard.length, count, 'a cleared watch hears nothing');
});
