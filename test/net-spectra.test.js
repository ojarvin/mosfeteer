/** The Spectrum view's run: any nets' spectra from one simulation. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, normalizePlot } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { signalFlowGraph } from '../src/core/analysis/signal-flow.js';
import { simulatedSpectra, spectraPlot, spectrumScale, testSine } from '../src/core/analysis/spectrum-run.js';
import { sineOnBin } from '../src/core/analysis/spectrum.js';
import { responseSpec } from '../src/core/plot-spec.js';
import { specView } from '../src/core/plot-scale.js';

function build(lines) {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line, {});
  return circuit;
}

const quantizer = (source, pin) => build([`add ${source} --at -400 0`, 'add quantizer QZ1 --at 0 0 --value 256', 'add output V --at 400 0', `connect U1.${pin} QZ1.in`, 'connect QZ1.out V.p']);

const keyFrom = (circuit, refdes) => [...signalFlowGraph(circuit).signals.values()].find((s) => s.driver?.comp === refdes).key;

function spectra(circuit, nets, { frequency = 1 / 256, segment = 8192, input = 'U1', ...options } = {}) {
  return simulatedSpectra({ circuit: circuit.toJSON(), options: { input, frequency: testSine(circuit, frequency, segment), ...options }, amplitude: -6, segment, nets, edges: [] });
}

test('a test sine for a spectrum has an odd number of cycles a segment, but beside a tone source, at DC, or past fs/2', () => {
  assert.equal(sineOnBin(1 / 256, 8192), 33 / 8192);
  assert.equal(sineOnBin(33 / 8192, 8192), 33 / 8192);
  assert.equal(sineOnBin(31.8 / 8192, 8192), 31 / 8192);
  assert.equal(sineOnBin(1e-9, 8192), 1 / 8192);
  assert.equal(sineOnBin(0, 8192), 0);
  assert.equal(sineOnBin(1, 8192), 1);
  assert.equal(sineOnBin(1 / 256, 8192, { exact: true }), 1 / 256);
  assert.equal(testSine(quantizer('tone U1 --value "0.5 1/256"', 'out'), 1 / 256, 8192), 1 / 256);
});

test('a lone quantizer has a noise floor and the SNDR its levels give; its input has no noise', () => {
  const circuit = quantizer('input U1', 'p');
  const [input, output] = [keyFrom(circuit, 'U1'), keyFrom(circuit, 'QZ1')];
  const result = spectra(circuit, [input, output]);
  assert.equal(result.error, undefined);
  const [clean, noisy] = result.spectra;
  assert.equal(clean.noiseless, true);
  // Error power 1/3 against a full scale of 255, 6 dB down: 6.02 x 8 + 1.76 - 6.
  assert.ok(Math.abs(noisy.measured.sndr - 43.9) < 1, `${noisy.measured.sndr}`);
  assert.ok(Math.abs(noisy.measured.noiseDb + 49.9) < 1, `${noisy.measured.noiseDb}`);
  // A floor: most of the bins hold noise.
  const floor = noisy.points.map((p) => p.db).sort((a, b) => a - b)[Math.floor(noisy.points.length / 10)];
  assert.ok(floor > -130, `${floor}`);
  assert.ok(Math.abs(Math.max(...noisy.points.map((p) => p.db)) + 6) < 0.1);
});

test('with no sine there is nothing to measure against, and a tone source as the input gives its own', () => {
  const circuit = quantizer('tone U1 --value "0.5 33/8192"', 'out');
  const output = keyFrom(circuit, 'QZ1');
  assert.equal(spectra(circuit, [output], { input: '', sine: false }).spectra[0].measured, null);
  assert.ok(Math.abs(spectra(circuit, [output]).spectra[0].measured.sndr - 43.9) < 1);
});

test('nets of two rates are each read at their own samples', () => {
  const circuit = build(['add input U1 --at -400 0', 'add quantizer QZ1 --at 0 0 --value 256', 'add downsample DS1 --at 400 0 --value 3', 'add output V --at 800 0', 'connect U1.p QZ1.in', 'connect QZ1.out DS1.in', 'connect DS1.out V.p']);
  const result = spectra(circuit, [keyFrom(circuit, 'QZ1'), keyFrom(circuit, 'DS1')], { segment: 4096 });
  assert.equal(result.error, undefined);
  const [fast, slow] = result.spectra;
  assert.ok(Math.abs(fast.points.at(-1).f - 0.5) < 0.01);
  assert.ok(Math.abs(slow.points.at(-1).f - 0.5 / 3) < 0.01);
  for (const { measured } of [fast, slow]) assert.ok(Math.abs(measured.sndr - 43.9) < 1.5, `${measured.sndr}`);
});

test('spectra start on a linear axis, but over four decades or more on a log one; each has points across its own', () => {
  assert.deepEqual([4096, 8192, 16384, 32768, 65536].map(spectrumScale), ['linear', 'linear', 'linear', 'log', 'log']);
  const circuit = quantizer('input U1', 'p');
  const output = keyFrom(circuit, 'QZ1');
  const count = (scale) => simulatedSpectra({ circuit: circuit.toJSON(), options: { input: 'U1', frequency: 33 / 8192 }, amplitude: -6, segment: 8192, nets: [output], scale }).spectra[0].points.filter((p) => p.f < 0.01 && Math.abs(p.f - 33 / 8192) > 0.001).length;
  assert.ok(count('log') > 2 * count('linear'), `${count('log')} ${count('linear')}`);
});

test('spectra as a plot keep their role in the design, and bins of rounding do not stretch the axis', () => {
  const plot = spectraPlot([{ label: 'V', color: '#3b74e0', points: [{ f: 0.001, db: -300 }, { f: 0.01, db: -6 }, { f: 0.5, db: -95 }] }], [0.1]);
  const kept = normalizePlot(plot);
  assert.equal(kept.role, 'spectrum');
  assert.equal(kept.units, 'dBFS');
  assert.deepEqual(kept.band, [0.1]);
  assert.deepEqual(specView(responseSpec(kept), { w: 100, h: 100 }).y, [-120, 0]);
  assert.equal(spectraPlot([]), null);
  // On a linear axis from 0, which a zoom of it can show.
  const linear = normalizePlot({ ...spectraPlot(plot.traces, [], 'linear'), view: { x: [0, 0.1] } });
  assert.equal(linear.xScale, 'linear');
  assert.deepEqual(linear.view.x, [0, 0.1]);
  assert.deepEqual([responseSpec(linear).x.scale, responseSpec(linear).x.range], ['linear', [0, 0.5]]);
  assert.deepEqual([responseSpec(kept).x.scale, kept.xScale], ['log', undefined]);
});
