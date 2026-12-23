/**
 * Continuous-time filters and modulators: a filter of H(s) blocks simulated
 * with no sampler, its frequencies in hertz, its pole pairs, and what a
 * sampled loop does past the sample rate.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { aliasRejection, analyzeSignalFlow, numericRootsOf, responseCurve, responsePlot, rootPairs, withCoefficients } from '../src/core/analysis/signal-flow.js';
import { prepareSimulation } from '../src/core/analysis/simulate.js';
import { runOptimization, specIntervals } from '../src/core/analysis/optimize.js';
import { frequencyNumber, normalizeBand } from '../src/core/analysis/optimize-setup.js';
import { blankFrequency, clockedSine, frequencyShown, frequencyUnit, readsHertz, wholeCycles } from '../src/core/analysis/test-frequency.js';
import { simulatedSpectra, spectraPlot } from '../src/core/analysis/spectrum-run.js';

function diagram(lines, negatives = []) {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  for (const [refdes, term] of negatives) circuit.setSignalInputNegative(refdes, term, true);
  return circuit;
}

/** A two-integrator biquad: V/U = w0^2 / (s^2 + s w0/Q + w0^2). */
const biquad = (extra = []) => diagram(['add input U --at -1600 0', 'add signal_sum S1 --at -1200 0', 'add tf_s H1 --at -800 0 --value "w_0/s"', 'add tf_s H2 --at 0 0 --value "w_0/s"', 'add output V --at 800 0', 'add gain K1 --at -800 400 --rot 180 --value 1/Q',
  'connect U.p S1.w', 'connect S1.e H1.in', 'connect H1.out H2.in', 'connect H2.out V.p', 'connect H1.out K1.in', 'connect K1.out S1.s', 'connect H2.out S1.n', ...extra], [['S1', 's'], ['S1', 'n']]);
const F0 = 1e6;
const VALUES = { w_0: 2 * Math.PI * F0, Q: 2 };
const gainAt = (f) => 1 / Math.hypot(1 - (f / F0) ** 2, f / F0 / VALUES.Q);

/** A second-order continuous-time modulator, NRZ feedback. */
const modulator = (extra = [], levels = 9) => diagram(['add input U --at -1600 0', 'add signal_sum S1 --at -1200 0', 'add tf_s H1 --at -800 0 --value "1/(s*T)"', 'add signal_sum S3 --at -400 0', 'add tf_s H2 --at 0 0 --value "1/(s*T)"', 'add output V --at 1800 0', 'add gain K1 --at -800 400 --rot 180 --value k_1', 'add gain K2 --at 0 400 --rot 180 --value k_2',
  'add sampler SMP1 --at 400 0 --value T', 'add tf_s D1 --at 400 640 --rot 180 --value "exp(-s*T_d)*(1 - exp(-s*T))/s"', `add quantizer QZ1 --at 1200 0 --value ${levels}`,
  'connect U.p S1.w', 'connect S1.e H1.in', 'connect H1.out S3.w', 'connect S3.e H2.in', 'connect K1.out S1.s', 'connect K2.out S3.s', 'connect H2.out SMP1.in', 'connect D1.out K1.in', 'connect D1.out K2.in', 'connect SMP1.out QZ1.in', 'connect QZ1.out V.p', 'connect V.p D1.in', ...extra], [['S1', 's'], ['S3', 's']]);
const LOOP = { T: 1, T_d: 0, k_1: 1, k_2: 1.5 };

test('a filter with no sampler simulates at the frequency set, in hertz, already settled', () => {
  const circuit = biquad();
  assert.equal(readsHertz(circuit), true);
  assert.equal(frequencyUnit(circuit), 'Hz');
  assert.equal(frequencyShown(circuit, 1.5e6), '1.5 MHz');
  // Under the filter's own frequency with no band, else in the band.
  assert.equal(blankFrequency(circuit, VALUES), 3e5);
  circuit.analysisValues.band = { f0: 0, bw: 8e5 };
  assert.equal(blankFrequency(circuit, VALUES), 4e5);
  circuit.analysisValues.band = undefined;
  // Four decades: the clock goes with the sine, and there is no transient.
  for (const f of [1e4, 3e5, 1e6, 1e8]) {
    const sine = clockedSine(circuit, f, VALUES, wholeCycles(4096));
    const sim = prepareSimulation(circuit, { values: VALUES, input: 'U', output: 'name:V', ...sine });
    assert.equal(sim.ok, true, sim.error);
    assert.ok(Math.abs(sim.frequency / sine.clock / f - 1) < 1e-12, 'the sine stays where it is set');
    const run = sim.run(0);
    assert.equal(run.overloaded, false);
    assert.ok(Math.abs(run.tone / gainAt(f) - 1) < 1e-6, `${f} Hz: ${run.tone} for ${gainAt(f)}`);
  }
  // A filter that grows is found to run away.
  circuit.setSignalInputNegative('S1', 's', false);
  assert.equal(prepareSimulation(circuit, { values: VALUES, input: 'U', output: 'name:V', ...clockedSine(circuit, 1e6, VALUES, wholeCycles(4096)) }).run(-60).overloaded, true);
});

test('on the f/fs axis, a filter keeps s in units of 1/Ts; a sampler gives f/fs always', () => {
  const circuit = biquad();
  circuit.analysisValues.sAxis = 'normalized';
  assert.equal(frequencyUnit(circuit), 'f/fs');
  assert.deepEqual(clockedSine(circuit, 1 / 64, { w_0: 0.5, Q: 1 }, wholeCycles(4096)), { frequency: 1 / 64, clock: 1 });
  assert.equal(frequencyUnit(modulator()), 'f/fs');
  circuit.analysisValues.sAxis = 'hertz';
  assert.equal(Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON()))).analysisValues.sAxis, 'hertz');
});

test('a tone source on a filter is in hertz too', () => {
  const circuit = biquad(['add tone TONE1 --at -1600 -800 --value "0.1 3e6"']);
  runCommand(circuit, 'disconnect U.p');
  runCommand(circuit, 'connect TONE1.out S1.w');
  const sine = clockedSine(circuit, 0, VALUES, wholeCycles(4096));
  const sim = prepareSimulation(circuit, { values: VALUES, input: 'TONE1', output: 'name:V', ...sine });
  assert.equal(sim.ok, true, sim.error);
  assert.ok(Math.abs(sim.frequency / sine.clock - 3e6) < 1e-3);
  assert.ok(Math.abs(sim.run(sim.toneInput.amplitudeDb).tone / (0.1 * gainAt(3e6)) - 1) < 1e-6);
});

test('a filter\'s spectrum is over hertz: the tone at its frequency, and nothing else', () => {
  const circuit = biquad();
  const sine = clockedSine(circuit, 5e5, VALUES, wholeCycles(4096));
  const result = simulatedSpectra({ circuit: circuit.toJSON(), options: { values: VALUES, input: 'U', ...sine, samples: 4096 }, amplitude: -6, segment: 4096, nets: ['name:V'], edges: [1e6] });
  assert.equal(result.error, undefined);
  assert.equal(result.spectra[0].noiseless, true);
  const plot = spectraPlot(result.spectra.map(({ points }) => ({ label: 'V', color: '#000', points })), [1e6], 'log', sine.clock);
  assert.equal(plot.axis, 'hz');
  const peak = plot.traces[0].points.reduce((a, b) => (b.db > a.db ? b : a));
  assert.ok(Math.abs(peak.f / 5e5 - 1) < 1e-9);
  assert.ok(Math.abs(peak.db - (-6 + 20 * Math.log10(gainAt(5e5)))) < 0.1);
});

test('the response over hertz is the one over ω at f = ω/2π, the band where it is set', () => {
  const report = analyzeSignalFlow(biquad(), { output: 'V', sources: { U: 'input' } });
  const value = withCoefficients(report.entries[0].value, VALUES);
  const curve = responseCurve(value, 's', { sAxis: 'hertz', at: [F0] });
  assert.equal(curve.axis, 'hz');
  assert.ok(Math.abs(curve.points.find((p) => Math.abs(p.f - F0) < 1).db - 20 * Math.log10(2)) < 1e-6);
  const plot = responsePlot([{ label: 'V/U', color: '#000', value }], 's', { sAxis: 'hertz', band: { f0: 0, bw: 1e6 } });
  assert.deepEqual([plot.axis, plot.band], ['hz', [1e6]]);
  assert.deepEqual(responsePlot([{ label: 'V/U', color: '#000', value }], 's', { band: { f0: 0, bw: 1e6 } }).band, [2 * Math.PI * 1e6]);
});

test('pole pairs read as f0 and Q; a z pair through ln z; a split real root is no pair', () => {
  const report = analyzeSignalFlow(biquad(), { output: 'V', sources: { U: 'input' } });
  const [pair, ...rest] = rootPairs(numericRootsOf(withCoefficients(report.entries[0].value, VALUES)).poles, 's');
  assert.equal(rest.length, 0);
  assert.ok(Math.abs(pair.w / VALUES.w_0 - 1) < 1e-6 && Math.abs(pair.q - 2) < 1e-6);
  const radius = Math.exp(-0.01);
  const [z] = rootPairs([{ re: radius * Math.cos(0.1), im: radius * Math.sin(0.1) }, { re: radius * Math.cos(0.1), im: -radius * Math.sin(0.1) }], 'z');
  assert.ok(Math.abs(z.w - Math.hypot(0.01, 0.1)) < 1e-9 && Math.abs(z.q - Math.hypot(0.01, 0.1) / 0.02) < 1e-9);
  assert.equal(rootPairs([{ re: Math.cos(0.05), im: Math.sin(0.05) }], 'z')[0].q, Infinity, 'a notch');
  assert.deepEqual(rootPairs([{ re: 1, im: 1e-6 }, { re: 1, im: -1e-6 }, { re: 0.5, im: 0 }], 'z'), []);
});

test('frequencies are typed with a prefix, and keep their text', () => {
  assert.deepEqual(['1.5M', '20 kHz', '1/256', '1e6', '3meg'].map(frequencyNumber), [1.5e6, 2e4, 1 / 256, 1e6, 3e6]);
  assert.ok(Number.isNaN(frequencyNumber('fast')) && Number.isNaN(frequencyNumber('')));
  assert.deepEqual(normalizeBand({ f0: 0, bw: 1.5e6, text: { bw: '1.5M' } }), { f0: 0, bw: 1.5e6, text: { bw: '1.5M' } });
  assert.equal(normalizeBand({ f0: 0, bw: 1e6, text: { bw: '1e6' } }).text, undefined);
});

test('the optimizer designs a filter in hertz: a mask, a pole Q, and the swing of its integrators', () => {
  const circuit = biquad();
  const band = { f0: 0, bw: F0 };
  circuit.analysisValues.band = band;
  // Outside the band is not cut at 1/2, which is half a hertz here.
  assert.deepEqual(specIntervals({ band: 'outside' }, band, 200 * F0), [[2e4, 0], [F0, 100 * F0]].filter(([a, b]) => b > a));
  const problem = { output: 'V', band, values: { w_0: 6e6, Q: 1 }, setup: {
    specs: [{ action: 'below', measure: 'peak', input: 'U', band: 'custom', f1: '4M', f2: '100M', value: -20 }, { action: 'above', measure: 'lowest', input: 'U', band: 'signal', value: -1 }, { action: 'below', measure: 'q', input: 'U', value: 0.8 }],
    swing: { on: true, input: 'U', amplitude: -3, limits: { 'name:V': 0 } },
  } };
  const result = runOptimization(circuit, problem, { evaluations: 600, seed: 3 });
  assert.equal(result.ok, true, result.error);
  assert.equal(result.feasible, true);
  assert.equal(result.best.score.swing.overloaded, false);
  assert.ok(result.best.values.w_0 > 1e6 && result.best.values.Q < 0.81);
});

test('a continuous input\'s response runs past the sample rate, with nulls at its multiples', () => {
  const report = analyzeSignalFlow(modulator(), { output: 'V', sources: { U: 'input', QZ1: 'input' }, values: LOOP });
  const stf = withCoefficients(report.entries.find((e) => e.input === 'U').value, LOOP);
  const ntf = withCoefficients(report.entries.find((e) => e.input === 'QZ1').value, LOOP);
  const traces = [{ label: 'V/U', color: '#000', value: stf, variable: 'z' }, { label: 'V/E', color: '#111', value: ntf, variable: 'z' }];
  const band = { f0: 0, bw: 1 / 64 };
  assert.equal(responsePlot(traces, 'z', { band }).traces[0].points.at(-1).f, 0.5);
  const plot = responsePlot(traces, 'z', { band, past: true });
  assert.ok(Math.abs(plot.traces[0].points.at(-1).f - 4) < 1e-9);
  assert.equal(plot.traces[1].points.at(-1).f, 0.5, 'a sampled signal has nothing past half its rate');
  assert.deepEqual(plot.markers.map((m) => m.label), ['fₛ']);
  // Here |STF| = sinc^2 of f: at fs - f it is (f / (1 - f))^2 of the one at f.
  const worst = aliasRejection(stf, band);
  assert.equal(worst.image, 1);
  assert.ok(Math.abs(worst.db - 40 * Math.log10((1 - 1 / 64) * 64)) < 0.01, `${worst.db}`);
  assert.equal(aliasRejection(ntf, band), null);
  assert.equal(aliasRejection(stf, null), null);
});
