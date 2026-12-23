/**
 * The frequencies of a diagram's tests: how a typed one reads, what a blank
 * field means, and the unit. A diagram with a sampler, or one of H(z)
 * blocks, has a sample rate, and its frequencies are f/fs. A filter of H(s)
 * blocks alone has none: its frequencies are cycles per unit of time (Hz
 * with coefficients in rad/s), and a simulation gets a clock from the test
 * (`simulationClock`). With the graph's axis on f/fs, s is in units of
 * 1/Ts, and the clock is 1.
 */

import { bandEdges, blockTransferFunction, coefficientValue, denseCoefficients, withCoefficients } from './signal-flow.js';
import { evaluateExpression } from './bode.js';
import { frequencyNumber } from './optimize-setup.js';
import { isBlockIn, parseTone } from '../transfer-function.js';
import { analyzedCircuit } from '../model.js';
import { numberText, rounded, siText } from '../number-text.js';

/** The samples that a cycle of the fastest test frequency gets. A clipped
 *  sine shows its harmonics up to half of this. */
const SAMPLES_A_CYCLE = 32;
/** A blank test frequency is this far under the filter's own. */
const UNDER_NATURAL = 4;
/** The test's f/fs with no band to take it from. */
const DEFAULT_F = 1 / 256;

/** Whether a diagram is a filter of H(s) blocks with no sample rate. */
export function continuousOnly(circuit) {
  const parts = [...analyzedCircuit(circuit).components.values()];
  return parts.some((c) => isBlockIn(c, 's')) && !parts.some((c) => c.type === 'sampler' || isBlockIn(c, 'z'));
}

/** Whether the diagram's frequencies are in hertz (else f/fs). */
export const readsHertz = (circuit) => circuit.analysisValues?.sAxis !== 'normalized' && continuousOnly(circuit);

/** The unit beside a frequency field: `Hz` or `f/fs`. */
export const frequencyUnit = (circuit) => (readsHertz(circuit) ? 'Hz' : 'f/fs');

/** A frequency in a field, as text that reads back: `1.5M`, `0.0039`. */
export const frequencyFieldText = (circuit, f) => (readsHertz(circuit) ? siText(f, '', { space: '' }) : numberText(f));

/** A frequency in a message: `1.5 MHz`, `f/fs = 0.0039`. */
export const frequencyShown = (circuit, f) => (readsHertz(circuit) ? siText(f, 'Hz') : `f/fs = ${numberText(f)}`);

/** A frequency typed as a fraction, as digits, or with a prefix: 1/256,
 *  0.004, 1.5M. 0 for no text, NaN for other text. */
export const typedFraction = (text) => (String(text ?? '').trim() ? frequencyNumber(text) : 0);

/** The swing test's sine frequency: the one set, else the band's middle,
 *  else `fallback`. */
export function swingTestFrequency(swing, band, fallback = DEFAULT_F) {
  const set = typedFraction(swing.frequency || '');
  if (set > 0 && Number.isFinite(set)) return set;
  const edges = bandEdges(band);
  if (edges.length === 2) return (edges[0] + edges[1]) / 2;
  if (edges.length === 1) return edges[0] / 2;
  return fallback;
}

/** A block's own angular frequency: the mean size of its poles, or for
 *  an integrator where its gain is 1. Null when it has none. */
function cornerOf(component, values) {
  const value = withCoefficients(blockTransferFunction(component), values);
  const den = denseCoefficients(value.denominator, 's');
  const num = denseCoefficients(value.numerator, 's');
  if (!den || !num) return null;
  const n = den.length - 1;
  const low = den.findIndex((v) => v !== 0);
  const w = low < n
    ? Math.abs(den[low] / den[n]) ** (1 / (n - low))
    : n > num.length - 1 ? Math.abs(num.at(-1) / den[n]) ** (1 / (n - num.length + 1)) : 0;
  return w > 0 && Number.isFinite(w) ? w : null;
}

/** The frequency that the diagram's H(s) blocks are at: the geometric mean
 *  of their corners, in cycles per unit of time. */
export function naturalFrequency(circuit, values) {
  const corners = [];
  for (const component of analyzedCircuit(circuit).components.values()) {
    if (!isBlockIn(component, 's')) continue;
    try {
      const w = cornerOf(component, values);
      if (w) corners.push(Math.log(w));
    } catch { /* a block that does not read has no corner */ }
  }
  return corners.length ? Math.exp(corners.reduce((sum, v) => sum + v, 0) / corners.length) / (2 * Math.PI) : 1;
}

/** The frequency that a blank field means: the band's middle, else under
 *  the filter's own, else 1/256 of the sample rate. */
export function blankFrequency(circuit, values = {}) {
  const band = circuit.analysisValues?.band;
  const fallback = !bandEdges(band).length && readsHertz(circuit) ? rounded(naturalFrequency(circuit, values) / UNDER_NATURAL, 1) : DEFAULT_F;
  return swingTestFrequency({ frequency: '' }, band, fallback);
}

/** The largest frequency that the diagram's tone sources have, or 0. */
function toneFrequency(circuit, values) {
  let highest = 0;
  for (const component of circuit.components.values()) {
    if (component.type !== 'tone') continue;
    try {
      const { frequency } = parseTone(component.value);
      const f = typeof frequency === 'string' ? evaluateExpression(coefficientValue(frequency), values) : frequency;
      if (f > highest) highest = f;
    } catch { /* the simulation says what does not read */ }
  }
  return highest;
}

/** The period that a simulation of `circuit` steps at, for a sine at
 *  `frequency`: 1 where frequencies are f/fs, else a fraction of a cycle. */
export function simulationClock(circuit, frequency, values = {}) {
  if (!readsHertz(circuit)) return 1;
  const highest = Math.max(frequency || 0, toneFrequency(circuit, values), ...bandEdges(circuit.analysisValues?.band));
  return 1 / (SAMPLES_A_CYCLE * (highest || naturalFrequency(circuit, values)));
}

/**
 * A test sine at `frequency` as a simulation takes it: `{ frequency, clock }`,
 * the frequency in cycles a tick after `onGrid` moved it to a whole number
 * of cycles. In hertz the clock moves instead: the sine stays where it is set.
 */
export function clockedSine(circuit, frequency, values, onGrid) {
  const clock = simulationClock(circuit, frequency, values);
  if (!readsHertz(circuit)) return { frequency: onGrid(frequency), clock };
  const ticks = onGrid(frequency * clock);
  return { frequency: ticks, clock: frequency > 0 ? ticks / frequency : clock };
}

/** A frequency moved to a whole number of cycles in `samples` (0 stays). */
export const wholeCycles = (samples) => (f) => (f > 0 ? Math.max(1, Math.round(f * samples)) / samples : 0);
