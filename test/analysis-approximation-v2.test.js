import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  add,
  formatExpression,
  integer,
  multiply,
  power,
  rationalFunction,
  symbol,
} from '../src/core/analysis/rational.js';
import { applyApproximations } from '../src/core/analysis/approximation.js';
import { evaluateExpression } from '../src/core/analysis/bode.js';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { runCommand } from '../src/core/commands.js';
import { Circuit } from '../src/core/model.js';

const s = symbol('s');

function text(result) {
  return `${formatExpression(result.selected.numerator)} / ${formatExpression(result.selected.denominator)}`;
}

test('body-effect substitution is pure and reports only a changed assumption', () => {
  const exact = rationalFunction(add(symbol('g_m1'), multiply(symbol('g_mb1'), symbol('v_bs1'))));
  const result = applyApproximations(exact, {
    parameters: { M1: { gmb: 'g_mb1', gm: 'g_m1' } },
    global: { gmb0: true },
  });
  assert.equal(text(result), 'g_m1 / 1');
  assert.equal(formatExpression(exact.numerator), 'g_mb1*v_bs1 + g_m1');
  assert.deepEqual(result.assumptions, ['g_mb = 0 (M1)']);
  assert.equal(result.changed, true);
});

test('per-device ro infinity needs its own scaling proof, independent of high intrinsic gain', () => {
  const exact = rationalFunction(add(integer(1), multiply(symbol('g_m1'), symbol('r_o1'))));
  const result = applyApproximations(exact, {
    parameters: { M1: { gm: 'g_m1', ro: 'r_o1' } },
    devices: { M1: { roInfinity: true, highIntrinsicGain: true, scaling: { gm: 1, ro: 0 } } },
  });
  assert.equal(text(result), 'g_m1*r_o1 + 1 / 1');
  assert.deepEqual(result.assumptions, []);
  assert.equal(result.changed, false);
});

test('global ro infinity keeps only the growing r_o term and lists a per-device assumption', () => {
  const exact = rationalFunction(add(integer(1), symbol('r_o1'), symbol('r_o2')));
  const result = applyApproximations(exact, {
    parameters: { M1: { ro: 'r_o1' }, M2: { ro: 'r_o2' } },
    global: { roInfinity: true, highIntrinsicGain: true },
  });
  assert.equal(formatExpression(result.selected.numerator), 'r_o1 + r_o2');
  assert.deepEqual(result.assumptions, ['r_o -> infinity (M1)', 'r_o -> infinity (M2)']);
});

test('formal scaling reduces a cascode-like dominant product without topology names', () => {
  const exact = rationalFunction(add(
    multiply(symbol('g_m2'), symbol('r_o1'), symbol('r_o2')),
    symbol('r_o1'),
    symbol('r_o2'),
    integer(1),
  ));
  const result = applyApproximations(exact, {
    parameters: { M2: { gm: 'g_m2', ro: 'r_o2' } },
    devices: { M2: { highIntrinsicGain: true, scaling: { gm: 1 } } },
  });
  assert.equal(text(result), 'g_m2*r_o1*r_o2 / 1');
  assert.deepEqual(result.assumptions, ['g_m r_o >> 1 (M2)']);
});

test('high-gain assumption stays exact without explicit scaling proof', () => {
  const exact = rationalFunction(add(integer(1), multiply(symbol('g_m1'), symbol('r_o1'))));
  const result = applyApproximations(exact, {
    parameters: { M1: { gm: 'g_m1', ro: 'r_o1' } },
    global: { highIntrinsicGain: true },
  });
  assert.equal(result.changed, false);
  assert.deepEqual(result.assumptions, []);
});

test('high-gain attribution stays limited to devices that affect the result', () => {
  const exact = rationalFunction(add(integer(1), multiply(symbol('g_m2'), symbol('r_o2'))));
  const result = applyApproximations(exact, {
    parameters: { M1: { gm: 'g_m1', ro: 'r_o1', intrinsicProduct: true }, M2: { gm: 'g_m2', ro: 'r_o2', intrinsicProduct: true } },
    devices: {
      M1: { highIntrinsicGain: true, scaling: { gm: 1 } },
      M2: { highIntrinsicGain: true, scaling: { gm: 1 } },
    },
  });
  assert.deepEqual(result.assumptions, ['g_m r_o >> 1 (M2)']);
});

test('the dominant-pole approximation keeps the denominator whole: it is a form of the poles only', () => {
  const exact = rationalFunction(add(s, integer(3)), add(power(s, 2), multiply(integer(3), s), integer(2)));
  const result = applyApproximations(exact, { dominantPole: true });
  assert.equal(result.changed, false);
  assert.deepEqual(result.assumptions, []);
});

test('an r_o dominates the 1/g_m beside it: a reciprocal counts in the g_m r_o >> 1 comparison', async () => {
  const { intrinsicallyDominates } = await import('../src/core/analysis/approximation.js');
  const { power, symbol } = await import('../src/core/analysis/rational.js');
  const devices = { M3: { id: 'M3', gm: 'gm3', ro: 'ro3', highIntrinsicGain: true, intrinsicProduct: true } };
  const verdict = intrinsicallyDominates(symbol('ro3'), power(symbol('gm3'), -1), { devices, gmroLarge: true });
  assert.deepEqual(verdict, { dominated: true, devices: ['M3'] });
  // A resistor is not an r_o: g_m R_D >> 1 does not follow.
  assert.equal(intrinsicallyDominates(symbol('RD'), power(symbol('gm3'), -1), { devices, gmroLarge: true }).dominated, false);
});

test('g_m r_o >> 1 keeps a DC term that counts, also when a load sets the high frequencies', () => {
  // The two sides of a mirror: (1 + g_m1 r_o1)(1 + g_m2 r_o2) - g_m1 r_o1 g_m2 r_o2 is 1 + g_m1 r_o1 + g_m2 r_o2.
  // Above the poles s^2 C^2 r_o1 r_o2 hides an error in it.
  const [gm1, ro1, gm2, ro2] = ['g_m1', 'r_o1', 'g_m2', 'r_o2'].map(symbol);
  const one = integer(1);
  const difference = add(
    multiply(add(one, multiply(gm1, ro1)), add(one, multiply(gm2, ro2))),
    multiply(integer(-1), gm1, ro1, gm2, ro2),
  );
  const exact = rationalFunction(ro1, add(difference, multiply(symbol('g_m3'), symbol('R')), multiply(power(s, 2), power(symbol('C'), 2), ro1, ro2)));
  const result = applyApproximations(exact, {
    parameters: { M1: { gm: 'g_m1', ro: 'r_o1', intrinsicProduct: true }, M2: { gm: 'g_m2', ro: 'r_o2', intrinsicProduct: true } },
    global: { gmroLarge: true },
  });
  const values = { s: 0, 'g_m1': 1, 'g_m2': 2, 'g_m3': 1, 'r_o1': 1e5, 'r_o2': 1e5, R: 10, C: 1 };
  const [shown, want] = [result.selected, exact].map((value) => evaluateExpression(value, values));
  assert.ok(Math.abs(shown / want - 1) < 1e-3, `${text(result)}: ${shown} for ${want}`);
});

test('g_m r_o >> 1 keeps a term that counts when larger terms cancel each other', () => {
  // Two common-gate devices in a cascode, seen from the source of a third: the solve
  // gives the denominator as a difference of products with equal leading terms.
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add nmos M3 --at 400 0', 'add nmos M2 --at 800 0', 'add resistor R1 --at 0 400 --rot 90', 'add input IN --at 600 400', 'add output OUT --at 1200 0',
    'add ground GND --at 0 800', 'add supply VDD --at 400 -400',
    'connect M1.g GND.gnd', 'connect R1.b GND.gnd', 'connect M1.s R1.a', 'connect M1.d M3.s', 'connect M3.g VDD.p', 'connect M2.g VDD.p', 'connect M3.d M2.d', 'connect M2.d OUT.p', 'connect M2.s IN.p']) runCommand(circuit, line);
  const options = { input: 'IN', output: 'OUT', ignoreBodyEffect: true, millerApproximation: false };
  const { input } = analyzeSmallSignalV2(circuit, options);
  const values = { R1: 50, gm1: 1, gm2: 2, gm3: 3, ro1: 1e7, ro2: 2e7, ro3: 3e7 };
  const exact = evaluateExpression(input.exact.expression, values);
  const approximate = evaluateExpression(input.expression, values);
  assert.ok(Math.abs(approximate / exact - 1) < 1e-5, `${input.equations[0]}: ${approximate}, exact ${exact}`);
  assert.notEqual(input.equations[0], analyzeSmallSignalV2(circuit, { ...options, gmroLarge: false }).input.equations[0]);
});
