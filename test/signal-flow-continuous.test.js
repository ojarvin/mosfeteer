/**
 * Continuous-time filters and modulators: a filter of H(s) blocks simulated
 * with no sampler, its frequencies in hertz, its pole pairs, and what a
 * sampled loop does past the sample rate.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { aliasRejection, analyzeSignalFlow, diagramSymbols, noiseBandwidth, noiseGain, numericRootsOf, responseCurve, responsePlot, rootPairs, withCoefficients } from '../src/core/analysis/signal-flow.js';
import { limitableBlocks, prepareSimulation } from '../src/core/analysis/simulate.js';
import { optimizationParameters, runOptimization, specIntervals } from '../src/core/analysis/optimize.js';
import { frequencyNumber, normalizeBand } from '../src/core/analysis/optimize-setup.js';
import { blankFrequency, clockedSine, frequencyShown, frequencyUnit, readsHertz, wholeCycles } from '../src/core/analysis/test-frequency.js';
import { simulatedMeasures, simulatedSpectra, spectraPlot } from '../src/core/analysis/spectrum-run.js';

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

test('the noise bandwidth is the integral of |H|^2 over f, and none for a result with none', () => {
  const of = (h) => noiseBandwidth(analyzeSignalFlow(diagram(['add input U --at -400 0', `add tf_s H1 --at 0 0 --value "${h}"`, 'add output V --at 400 0', 'connect U.p H1.in', 'connect H1.out V.p']), { output: 'V', sources: { U: 'input' } }).entries[0].value);
  const filter = analyzeSignalFlow(biquad(), { output: 'V', sources: { U: 'input' } }).entries[0].value;
  assert.ok(Math.abs(noiseBandwidth(withCoefficients(filter, VALUES)) / (Math.PI / 2 * 2 * F0) - 1) < 1e-9, 'pi/2 Q f0');
  // Against the integral worked out numerically.
  assert.ok(Math.abs(of('(s^2+2*s+3)/(s^5+4*s^4+9*s^3+11*s^2+7*s+2)') - 0.23326032) < 1e-6);
  assert.ok(Math.abs(of('1/(s+1)') - 0.25) < 1e-12);
  for (const h of ['1/s', '1/(s-1)', 's/(s+1)']) assert.equal(of(h), null, h);
});

const BAND_EDGE = 1 / 64;
/** The band's SNDR of `modulator` with `limits`, a sine of -3 dBFS. */
function sndrWith(limits, circuit = modulator(), values = LOOP) {
  if (limits) circuit.analysisValues.flow = { output: 'name:V', sources: {}, limits };
  const result = simulatedMeasures({ circuit: circuit.toJSON(), options: { values, input: 'U', output: 'name:V', frequency: 21 / 8192, samples: 32768, segment: 8192 }, amplitude: -3, segment: 8192, edges: [BAND_EDGE] });
  assert.equal(result.error, undefined);
  return result.measures.sndr;
}

test('clock jitter moves the DAC\'s edges: its noise is the steps\' size times the time', () => {
  const quiet = sndrWith(null);
  assert.ok(quiet > 78, `${quiet}`);
  assert.equal(sndrWith({ jitter: '0' }), quiet, 'no jitter is the loop as it was');
  // NRZ: the error is the output's step times the edge's time, white, 1/OSR of it in band.
  const circuit = modulator();
  circuit.analysisValues.flow = { output: 'name:V', sources: {}, limits: { jitter: '0.01' } };
  const { samples } = prepareSimulation(circuit, { values: LOOP, input: 'U', output: 'name:V', frequency: 21 / 8192, samples: 32768 }).run(-3, { record: true });
  let steps = 0;
  for (let i = 1; i < samples.length; i++) steps += (samples[i] - samples[i - 1]) ** 2 / (samples.length - 1);
  const signal = (8 * 10 ** (-3 / 20)) ** 2 / 2;
  const theory = 10 * Math.log10(signal / (steps * 0.01 ** 2 * 2 * BAND_EDGE));
  assert.ok(Math.abs(sndrWith({ jitter: '0.01' }) - theory) < 1, `${theory}`);
  // A coefficient sets it, and has a slider as any other.
  assert.ok(diagramSymbols(circuit).includes('sigma_j') === false);
  circuit.analysisValues.flow.limits = { jitter: 'sigma_j' };
  assert.ok(diagramSymbols(circuit).includes('sigma_j'));
  assert.equal(sndrWith({ jitter: 'sigma_j' }, modulator(), { ...LOOP, sigma_j: 0.01 }), sndrWith({ jitter: '10m' }));
  assert.deepEqual(optimizationParameters(circuit).free.map((p) => p.name).includes('sigma_j'), false, 'the optimizer does not move it');
});

test('a sampler with jitter reads a fast sine wrong by its slope: -20 log(2 pi f sigma)', () => {
  const circuit = diagram(['add input U --at -400 0', 'add sampler SMP1 --at 0 0 --value T', 'add output V --at 400 0', 'connect U.p SMP1.in', 'connect SMP1.out V.p']);
  circuit.analysisValues.flow = { output: 'name:V', sources: {}, limits: { jitter: '1m' } };
  const frequency = 1601 / 8192;
  const { measures } = simulatedMeasures({ circuit: circuit.toJSON(), options: { values: { T: 1 }, input: 'U', output: 'name:V', frequency, samples: 32768, segment: 8192 }, amplitude: 0, segment: 8192, edges: [0.5] });
  assert.ok(Math.abs(measures.sndr + 20 * Math.log10(2 * Math.PI * frequency * 1e-3)) < 0.3, `${measures.sndr}`);
});

test('an integrator clips at its limit and leaves it at once; a limit above its swing changes nothing', () => {
  const peaksWith = (limit) => {
    const circuit = modulator();
    circuit.analysisValues.flow = { output: 'name:V', sources: {}, limits: { outputs: { H1: limit } } };
    const sim = prepareSimulation(circuit, { values: LOOP, input: 'U', output: 'name:V', frequency: 21 / 8192 });
    assert.equal(sim.ok, true, sim.error);
    return sim.run(-3).peaks[sim.signals.findIndex((s) => s.name === 'H_{1}')] / 8;
  };
  assert.ok(peaksWith('4') > 1.2 && peaksWith('4') < 1.4);
  assert.ok(Math.abs(peaksWith('0.7') - 0.7) < 1e-12);
  assert.ok(Math.abs(sndrWith({ outputs: { H1: '4', H2: '4' } }) - sndrWith(null)) < 0.01);
  assert.ok(sndrWith({ outputs: { H1: '1' } }) < 60, 'the noise shaping stops where it clips');
  // An integrator with no loop: a constant drives it to the limit, and it
  // comes back from there, not from where it would have been.
  const circuit = diagram(['add input U --at -400 0', 'add tf_z H1 --at 0 0 --value "tf([1 0], [1 -1])"', 'add output V --at 400 0', 'connect U.p H1.in', 'connect H1.out V.p']);
  circuit.analysisValues.flow = { output: 'name:V', sources: {}, limits: { outputs: { H1: '1' } } };
  const run = prepareSimulation(circuit, { input: 'U', output: 'name:V', frequency: 1 / 64, samples: 64, warmup: 64 }).run(0, { record: true });
  const input = Array.from({ length: 64 }, (_, n) => Math.sin(2 * Math.PI * n / 64));
  assert.equal(Math.max(...run.samples), 1);
  const turn = 33; // the first negative input
  assert.ok(Math.abs(run.samples[turn] - (1 + input[turn])) < 1e-9, `${run.samples[turn]}`);
});

test('a limit is only on what can clip, and says why not', () => {
  assert.deepEqual(limitableBlocks(modulator(), LOOP), ['H1', 'H2'], 'not the DAC');
  const circuit = modulator();
  const fails = (limits) => { circuit.analysisValues.flow = { limits }; return prepareSimulation(circuit, { values: LOOP, input: 'U' }).error; };
  assert.match(fails({ outputs: { D1: '1' } }), /D1 is a DAC/);
  assert.match(fails({ jitter: '0.5' }), /from 0 to 0\.1/);
  const second = diagram(['add input U --at -400 0', 'add tf_s H1 --at 0 0 --value "1/(s^2+s+1)"', 'add output V --at 400 0', 'connect U.p H1.in', 'connect H1.out V.p']);
  second.analysisValues.flow = { limits: { outputs: { H1: '1' } } };
  assert.match(prepareSimulation(second, { input: 'U' }).error, /first-order/);
  assert.deepEqual(limitableBlocks(second), []);
  // Kept with the design, checked, and with the block when it gets a name.
  circuit.analysisValues.flow = { limits: { jitter: '500u', outputs: { H1: '1/2', H2: 'fast car' } } };
  circuit.renameComponent('H1', 'H7');
  const loaded = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.deepEqual(loaded.analysisValues.flow.limits, { jitter: '500u', outputs: { H7: '1/2' } });
});

test('noise on a continuous signal holds each number for a period; a filter alone has no period', () => {
  const noisy = modulator(['add dither DTH1 --at -1200 -800 --value "noise 0.01"', 'connect DTH1.out S1.n']);
  noisy.setValue('DTH1', 'noise 0.01');
  assert.equal(noisy.components.get('DTH1').value, 'gauss 0.01');
  // Noise of rms A over 0 to fs/2, the band's share of it at the output.
  const theory = 10 * Math.log10((10 ** (-3 / 20)) ** 2 / 2 / (0.01 ** 2 * 2 * BAND_EDGE));
  assert.ok(Math.abs(sndrWith(null, noisy) - theory) < 1, `${theory}`);
  const filter = diagram(['add input U --at -800 0', 'add dither DTH1 --at -800 400', 'add signal_sum S1 --at -400 0', 'add tf_s H1 --at 0 0 --value "1/(s+1)"', 'add output V --at 400 0', 'connect U.p S1.w', 'connect DTH1.out S1.s', 'connect S1.e H1.in', 'connect H1.out V.p']);
  assert.match(prepareSimulation(filter, { input: 'U' }).error, /no sample rate/);
});

test('the noise gain is the sum of the squared impulse response', () => {
  const of = (h) => noiseGain(analyzeSignalFlow(diagram(['add input U --at -400 0', `add tf_z H1 --at 0 0 --value "${h}"`, 'add output V --at 400 0', 'connect U.p H1.in', 'connect H1.out V.p']), { output: 'V', sources: { U: 'input' } }).entries[0].value);
  for (const [h, gain] of [['tf([1 -2 1], [1])', 6], ['tf([0 1], [1])', 1], ['tf([1], [1 -0.5])', 4 / 3], ['tf([0 1], [1 0.9])', 1 / 0.19]]) assert.ok(Math.abs(of(h) / gain - 1) < 1e-9, `${h}: ${of(h)}`);
  assert.equal(of('tf([1], [1 -1])'), null, 'an integrator has none');
  // Poles on the unit circle leave only round-off in the table: no number of it.
  for (const c of [1, 0.3, 0.7, 1.1, 1.7]) assert.equal(of(`tf([1 -2 1], [1 -${c} 1])`), null, `a resonator with 2 cos w = ${c} has none`);
  assert.equal(noiseBandwidth(null), null);
});
