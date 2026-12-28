/**
 * The signal-flow analysis against independent sums: transfer functions, noise
 * gains, and step responses of random diagrams, each worked out a second way.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, Net } from '../src/core/model.js';
import { seededRandom } from '../src/core/analysis/cmaes.js';
import { aliasRejection, analyzeSignalFlow, diagramSymbols, noiseGain, numericRootsOf, responseAt, rootPairs, sampledEquation, withCoefficients } from '../src/core/analysis/signal-flow.js';
import { parseExpression } from '../src/core/transfer-function.js';
import { resolveCoefficients } from '../src/core/analysis/coefficient-links.js';
import { constraintMiss, parseConstraints } from '../src/core/analysis/optimize.js';
import { prepareSimulation } from '../src/core/analysis/simulate.js';
import { stepResponse } from '../src/core/analysis/step.js';
import { inBand, outputSpectrum } from '../src/core/analysis/spectrum.js';
import { polishSearch } from '../src/core/analysis/rounding.js';

/** A diagram without wires drawn: `[type, refdes, value, { terminal: net }, negatives]`
 *  each. The analysis reads its nets alone. */
function network(parts) {
  const circuit = new Circuit();
  const nets = new Map();
  parts.forEach(([type, refdes, value, pins, negatives = []], i) => {
    circuit.addComponent(type, { refdes, x: 20000 * i, y: 0, negativeInputs: negatives, ...(value ? { value } : {}) });
    for (const [term, name] of Object.entries(pins)) {
      if (!nets.has(name)) {
        nets.set(name, new Net(circuit, { name }));
        circuit.nets.set(nets.get(name).id, nets.get(name));
      }
      nets.get(name).terminals.push({ comp: refdes, term });
    }
  });
  return circuit;
}
const block = (type, value) => network([['input', 'U', null, { p: 'u' }], [type, 'H1', value, { in: 'u', out: 'v' }], ['output', 'V', null, { p: 'v' }]]);
const resultOf = (circuit, values = {}, sources = { U: 'input' }) => {
  const report = analyzeSignalFlow(circuit, { output: 'name:v', sources, values });
  assert.equal(report.ok, true, report.error);
  return report.entries;
};

test('a loop simulates as its transfer function says: sampled, continuous, and mixed', () => {
  let checked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const draw = seededRandom(seed);
    const n = (low, high) => (low + (high - low) * draw()).toFixed(3);
    const s = () => (draw() < 0.5 ? `tf([${n(0.1, 1)}], [1 ${n(0.1, 2)}])` : `tf([${n(0.1, 1)} ${n(0, 1)}], [1 ${n(0.2, 1.2)} ${n(0.1, 4)}])`);
    const z = () => `tf([0 ${n(-1, 1)} ${n(-1, 1)}], [1 ${n(-1, 0)} ${n(0, 0.6)}])`;
    const values = { T: Number(n(0.3, 1.3)) };
    const pulse = [`exp(-s*${n(0, 1.7)})*(1 - exp(-s*T))/s`, '(1 - exp(-s*T/2))/s', '(1 - exp(-s*T))/(s*(s + 1))'][seed % 3];
    const loop = [['input', 'U', null, { p: 'u' }], ['signal_sum', 'S1', null, { w: 'u', s: 'fb', e: 'e' }, ['s']]];
    const circuit = network([...loop, ...[
      [['tf_z', 'H1', z(), { in: 'e', out: 'v' }], ['gain', 'K1', n(-0.5, 0.5), { in: 'v', out: 'fb' }]],
      [['tf_s', 'H1', s(), { in: 'e', out: 'v' }], ['gain', 'K1', n(0, 0.5), { in: 'v', out: 'fb' }]],
      [['tf_s', 'H1', s(), { in: 'e', out: 'x' }], ['sampler', 'SMP1', 'T', { in: 'x', out: 'xs' }], ['tf_z', 'H2', z(), { in: 'xs', out: 'v' }], ['tf_s', 'D1', pulse, { in: 'v', out: 'd' }], ['gain', 'K1', n(0, 0.5), { in: 'd', out: 'fb' }]],
    ][seed % 3 === 0 ? 2 : seed % 2], ['output', 'V', null, { p: 'v' }]]);
    const report = analyzeSignalFlow(circuit, { output: 'name:v', sources: { U: 'input' }, values });
    assert.equal(report.ok, true, report.error);
    const value = withCoefficients(report.entries[0].value, values);
    const { poles } = numericRootsOf(value.kind === 'mixed' ? value.terms[0].z : value);
    if (poles.some((p) => (report.variable === 'z' ? Math.hypot(p.re, p.im) > 0.98 : p.re > -0.02))) continue;
    const sim = prepareSimulation(circuit, { input: 'U', output: 'name:v', values, frequency: 0.05 + 0.4 * draw(), samples: 1024, warmup: 2048 });
    assert.equal(sim.ok, true, sim.error);
    const h = responseAt(value, report.variable, sim.frequency);
    assert.ok(Math.abs(sim.run(0).tone - Math.hypot(h.re, h.im)) < 1e-6, `seed ${seed}`);
    checked += 1;
  }
  assert.ok(checked > 30, `${checked} stable loops`);
});

test('the noise gain is the sum of the squared impulse response', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const draw = seededRandom(seed);
    const [r, q] = [0.3 + 0.68 * draw(), Math.PI * draw()];
    const den = [1, -2 * r * Math.cos(q), r * r];
    const num = [draw(), -draw(), draw()];
    const y = [];
    for (let i = 0; i < 4000; i++) y.push((num[i] || 0) - den[1] * (y[i - 1] || 0) - den[2] * (y[i - 2] || 0));
    const [entry] = resultOf(block('tf_z', `tf([${num.join(' ')}], [${den.join(' ')}])`));
    const sum = y.reduce((total, v) => total + v * v, 0);
    assert.ok(Math.abs(noiseGain(entry.value) / sum - 1) < 1e-9);
  }
});

test('a narrow sampled filter does not count as run away: its states are read at the size of its output', () => {
  // Two poles at 0.9999: the state is 10^8 times the output.
  const sim = prepareSimulation(block('tf_z', 'tf([1e-8], [1 -1.9998 0.99980001])'), { input: 'U', output: 'name:v', frequency: 0, warmup: 200000 });
  const run = sim.run(0);
  assert.equal(run.overloaded, false);
  assert.ok(Math.abs(run.tone - 1) < 1e-3, `${run.tone}`);
  // A loop that grows still counts.
  assert.equal(prepareSimulation(block('tf_z', 'tf([1e-8], [1 -1.01])'), { input: 'U', output: 'name:v' }).run(0).overloaded, true);
});

test('each path of a continuous input through several samplers keeps its own equation', () => {
  const circuit = network([['input', 'U', null, { p: 'u' }],
    ['tf_s', 'H1', 'tf([1], [1 1])', { in: 'u', out: 'a' }], ['sampler', 'SMP1', 'T', { in: 'a', out: 'x' }], ['tf_z', 'H3', 'tf([1], [1 -0.2])', { in: 'x', out: 'w' }],
    ['tf_s', 'H2', 'tf([5], [1 5])', { in: 'u', out: 'b' }], ['sampler', 'SMP2', 'T', { in: 'b', out: 'v' }],
    ['input', 'W', null, { p: 'q' }], ['gain', 'K1', '2', { in: 'q', out: 'r' }], ['sampler', 'SMP3', 'T', { in: 'r', out: 'rs' }]]);
  // The output reads the second sampler alone.
  const [w, u] = resultOf(circuit, { T: 1 }, { U: 'input', W: 'input' });
  assert.match(sampledEquation(u, { T: 1 }).tex, /\\frac\{5\}\{s \+ 5\}/);
  // With no path at all there is no alias rejection.
  assert.equal(aliasRejection(withCoefficients(w.value, { T: 1 }), { f0: 0, bw: 0.1 }), null);
  assert.ok(aliasRejection(withCoefficients(u.value, { T: 1 }), { f0: 0, bw: 0.1 }).db > 0);
});

test('a repeated root at z = -1 is no complex pair, whatever round-off makes of it', () => {
  const [entry] = resultOf(block('tf_z', 'tf([1 4 6 4 1], [1 -0.5])'));
  assert.deepEqual(rootPairs(entry.zeros, 'z'), []);
  assert.equal(rootPairs([{ re: -0.9, im: 0.1 }, { re: -0.9, im: -0.1 }], 'z').length, 1);
});

test('a tone at half the sample rate reads its own amplitude', () => {
  const sim = prepareSimulation(block('tf_z', 'tf([1], [1])'), { input: 'U', output: 'name:v', frequency: 0.5 });
  assert.ok(Math.abs(sim.run(0, { phase: Math.PI / 2 }).tone - 1) < 1e-9);
  const draw = seededRandom(4);
  const sndr = (line) => inBand(outputSpectrum(Float64Array.from({ length: 16384 }, (_, n) => line(n) + 1e-3 * (draw() - 0.5)), { segment: 4096 }), line(1) < 0 ? 0.5 : 0, [0.5]).sndr;
  assert.ok(Math.abs(sndr((n) => (n % 2 ? -1 : 1)) - sndr(() => 1)) < 0.5);
});

test('a step response lasts as long as a FIR filter, and starts each delayed term at its delay', () => {
  const taps = 64;
  const { points } = stepResponse(resultOf(block('tf_z', `tf([${Array(taps).fill(`1/${taps}`).join(' ')}], [1])`))[0].value);
  assert.ok(points.length > taps);
  assert.ok(Math.abs(points.at(-1).y - 1) < 1e-9);
  // A hold of T at any T: it ramps to T, and the end is exact.
  const [hold] = resultOf(block('tf_dac', '(1 - exp(-s*T))/s'));
  for (const T of [1e-6, 0.3, 1]) {
    const step = stepResponse(withCoefficients(hold.value, { T }));
    assert.ok(Math.abs(step.points.at(-1).y / T - 1) < 1e-9, `T = ${T}`);
  }
});

test('polishing keeps the start where the long test says that the steps lost', () => {
  const parameters = { free: [{ name: 'k', min: null, max: null }] };
  const own = { k: 0.5 };
  const search = polishSearch(parameters, { own, snapped: { fractions: { k: { m: 4, n: 8 } }, groups: [{ into: null, names: ['k'], n: 8 }], multiple: 1 } });
  // The quick test likes a larger k. The long one says that the loop runs away.
  const score = (request) => (request.verify ? { violation: request.verify.k > 0.5 ? 70 : 0, goal: -request.verify.k } : { violation: 0, goal: -request.k });
  let step = search.next();
  while (!step.done) step = search.next(step.value.batch.map(score));
  assert.deepEqual(step.value.own, own);
  assert.deepEqual(step.value.fractions, { k: { m: 4, n: 8 } });
  assert.equal(step.value.fitness, -0.5);
});

test('a coefficient has one name in a gain, an H(s) expression, a link, and a constraint', () => {
  // A digit is part of the name: p2 is not p times 2. A backslash is too.
  for (const name of ['k1', 'p2', 'gm1_a', '\\omega_1']) {
    const circuit = network([['input', 'U', null, { p: 'u' }], ['gain', 'K1', name, { in: 'u', out: 'x' }],
      ['tf_s', 'H1', `2/(s + ${name})`, { in: 'x', out: 'v' }], ['output', 'V', null, { p: 'v' }]]);
    assert.deepEqual(diagramSymbols(circuit), [name]);
    const h = responseAt(withCoefficients(resultOf(circuit)[0].value, { [name]: 5 }), 's', 0);
    assert.ok(Math.abs(h.re - 2) < 1e-9, `${name}: ${h.re}`);
    assert.equal(resolveCoefficients({ [name]: 5 }, { c: name }).c, 5);
    assert.equal(constraintMiss(parseConstraints(`${name} >= 4`)[0], { [name]: 5 }), 0);
  }
  // A number before a name still multiplies it, and s is s.
  assert.deepEqual(parseExpression('2s'), { t: 'mul', factors: [{ t: 'num', v: '2' }, { t: 'var' }] });
  assert.equal(parseExpression('\\exp(-s*T1)').delay.name, 'T1');
});

test('a sampled path keeps the poles and zeros of a filter much slower than the clock', () => {
  // A 50 Hz notch sampled at 5 MHz: its poles and zeros are all within 1e-4 of z = 1.
  const w = 6.2832e-5;
  const circuit = network([['input', 'U', null, { p: 'u' }], ['tf_zdelay', 'H2', null, { in: 'u', out: 'uz' }], ['tf_dac', 'D1', null, { in: 'uz', out: 'd' }],
    ['tf_s', 'H1', `tf([1 0 ${w * w}], [1 ${w} ${w * w}])`, { in: 'd', out: 'x' }], ['sampler', 'SMP1', 'T', { in: 'x', out: 'v' }], ['output', 'V', null, { p: 'v' }]]);
  const [entry] = resultOf(circuit, { T: 1 });
  const value = withCoefficients(entry.value, { T: 1 });
  assert.equal(numericRootsOf(value).poles.filter((p) => Math.hypot(p.re, p.im) > 0.5).length, 2);
  const size = (f) => { const h = responseAt(value, 'z', f); return Math.hypot(h.re, h.im); };
  assert.ok(size(w / (2 * Math.PI)) < 1e-3, `at the notch: ${size(w / (2 * Math.PI))}`);
  assert.ok(Math.abs(size(w / (4 * Math.PI)) - 0.75 / Math.hypot(0.75, 0.5)) < 1e-3, `an octave below: ${size(w / (4 * Math.PI))}`);
});

test('the zeros of a third-order loop with one leaky integrator are real: two at z = 1, one beside them', () => {
  const circuit = network([
    ['input', 'U', null, { p: 'u' }], ['signal_sum', 'S1', null, { w: 'u', s: 'f1', e: 'e1' }, ['s']], ['tf_s', 'H1', '0.2/(s + 0.001)', { in: 'e1', out: 'x1' }],
    ['signal_sum', 'S2', null, { w: 'x1', s: 'f2', e: 'e2' }, ['s']], ['tf_s', 'H2', '0.5/s', { in: 'e2', out: 'x2' }],
    ['signal_sum', 'S3', null, { w: 'x2', s: 'f3', e: 'e3' }, ['s']], ['tf_s', 'H3', '1/s', { in: 'e3', out: 'x3' }],
    ['sampler', 'SMP1', 'T', { in: 'x3', out: 'y' }], ['quantizer', 'QZ1', '17', { in: 'y', out: 'v' }], ['output', 'V', null, { p: 'v' }], ['tf_dac', 'D1', null, { in: 'v', out: 'd' }],
    ['gain', 'K1', '1', { in: 'd', out: 'f1' }], ['gain', 'K2', '1', { in: 'd', out: 'f2' }], ['gain', 'K3', '1.2', { in: 'd', out: 'f3' }],
  ]);
  const [ntf] = resultOf(circuit, { T: 1 }, { U: 'zero', QZ1: 'input' });
  assert.deepEqual(ntf.zeros.slice(0, 2), [{ re: 1, im: 0 }, { re: 1, im: 0 }]);
  assert.equal(ntf.zeros.length, 3);
  assert.ok(ntf.zeros[2].im === 0 && Math.abs(ntf.zeros[2].re - Math.exp(-0.001)) < 1e-8, JSON.stringify(ntf.zeros));
});
