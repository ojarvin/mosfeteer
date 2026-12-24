/**
 * Time-domain simulation of a signal-flow diagram (the swing analysis): a
 * sine of a given amplitude into one source, each net's peak recorded --
 * how far each integrator swings, and where the loop overloads, as the
 * amplitude is swept. Unlike the transfer functions it rounds: a quantizer
 * takes Schreier's levels (`quantize`), full scale N - 1.
 *
 * The diagram runs at the coefficients' numbers. Its sampled side steps as
 * state-space (H(z) blocks in controllable form, junctions and gains solved
 * as one linear map each step, quantizers in the order their inputs need
 * them). Its continuous side, between samples, is integrated exactly:
 * x' = F x over an augmented state -- the H(s) blocks, the DAC blocks'
 * pulse, a sine oscillator for the input and one for each tone source on
 * a continuous signal (at any f/fs: a sampler after it aliases it), a
 * constant -- so x(t + h) = e^{F h} x(t); each
 * DAC block takes each sample as impulses into one state of its own
 * (observable form, so the pulse's edges -- +1/s at its start, -1/s at its
 * end -- share it and it stays bounded), each edge at its delay (excess
 * loop delay included), the sampler reads just before
 * t = nT, and peaks are taken on a few sub-steps a period as well as at
 * each impulse. A multiply junction of two sampled signals (a reference's
 * ripple times the DAC's code, say) is no transfer function, so it is
 * worked out a sample at a time, as a quantizer is, in the order its
 * inputs need it.
 *
 * With rate changers it steps at the fastest rate's ticks (signalRates): a
 * slower signal holds its value between its samples, its H(z) blocks
 * stepping and its sources drawing only at its own, one linear map for
 * each pattern of rates with a sample at a tick; an upsampler gives its
 * input's sample, else zero.
 *
 * A filter of H(s) blocks with no sampler has no clock: `clock` gives the
 * period it steps at (test-frequency.js simulationClock). It is linear, so a
 * run starts settled, from the state that e^{F n} gives for a large n.
 *
 * The circuit's limits (circuit-limits.js) enter here alone. An integrator
 * clips: its state is held at the limit after each sub-step, so it leaves the
 * limit when its input turns, as an amplifier that saturates does. A
 * sampled block with a direct path is worked out in the order its input needs
 * it, as a quantizer is, and steps with the input that the clipped output
 * has. Clock jitter moves each clock edge by its own Gaussian time: an
 * impulse that comes e late is e^{-F e} B, a sampler that reads e late sees
 * e^{F e} X, both to the third order in e.
 */

import { compareNames } from '../compare-names.js';
import { JUNCTION_INPUTS, blockTransferFunction, coefficientValue, delayTermsOf, denseCoefficients, hasDelays, mixedPeriods, refdesTex, signalDomains, signalFlowGraph, signalRates, signalRead, sourceSetting, withCoefficients } from './signal-flow.js';
import { expm, matMul } from './sampling.js';
import { lineAmplitude } from './spectrum.js';
import { evaluateExpression } from './bode.js';
import { TRANSFER_FUNCTION_TYPES, ditherVariance, isBlockIn, isRateChanger, parseDither, parseGain, parseLevels, parseTone } from '../transfer-function.js';
import { analyzedCircuit, canonicalNetName } from '../model.js';
import { normalSampler, seededRandom } from './cmaes.js';
import { limitNumber, limitsOf } from './circuit-limits.js';
import { rationalMultiply } from './rational.js';
import { solveReal } from './linear.js';
import { SAME_INSTANT, trimPolynomial } from './tolerance.js';
import { analysisFailure, lcm } from './shared.js';
import { amplitudeDb } from './frequency.js';

/** Schreier's quantizer (ds_quantize): odd levels for even N, even levels
 *  (with 0) for odd N. The limit is +-(N - 1). */
export function quantize(y, levels) {
  const v = levels % 2 === 0 ? 2 * Math.floor(0.5 * y) + 1 : 2 * Math.floor(0.5 * (y + 1));
  const limit = levels - 1;
  return Math.max(-limit, Math.min(limit, v));
}

const failure = analysisFailure;

/** num/den (low power first) in controllable canonical form `{ A, C, D, n }`
 *  (B is the last unit vector); throws when not proper. In s, `unit` is the
 *  time that A's rates are counted in (a sample period), so each state is
 *  of the signal's size and keeps its digits whatever the units of s. */
export function realize(num, den, unit = 1) {
  const d0 = trimPolynomial(den, { relative: false });
  const n0 = trimPolynomial(num, { relative: false });
  const lead = d0[d0.length - 1];
  const n = d0.length - 1;
  const scaled = (list) => list.map((v, i) => (v / lead) * unit ** (n - i));
  const d = scaled(d0);
  const p = scaled(n0);
  if (p.length > n + 1) throw new Error('is not proper (more zeros than poles): it cannot be simulated');
  const D = p.length === n + 1 ? p[n] : 0;
  const C = Array.from({ length: n }, (_, j) => (p[j] || 0) - D * d[j]);
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i < n - 1 ? (j === i + 1 ? 1 : 0) : -d[j])));
  return { A, C, D, n };
}

/** X with (I - G) X = H: a loop's signals in terms of its inputs; null when singular. */
function solveLoop(G, H) {
  return solveReal(G.map((row, i) => row.map((g, j) => (i === j ? 1 : 0) - g)), H);
}

/** A filter's signals can have this gain more than a loop's before they
 *  count as run away. */
const FILTER_GAIN = 1e6;
/** The most that a filter's start jumps: 2^this ticks. */
const LONGEST_JUMP = 40;

/** The jump that settles a filter: `{ ticks, phi }`, phi = e^{F ticks} with its
 *  first `m` states, those of the blocks, decayed. Null when they do not
 *  decay (an integrator, or a loop that grows). */
function settledStep(F, m) {
  let phi = expm(F);
  let ticks = 1;
  for (let k = 0; k < LONGEST_JUMP; k++) {
    const left = Math.max(0, ...phi.slice(0, m).flatMap((row) => row.slice(0, m).map(Math.abs)));
    if (!(left < 1e12)) return null;
    if (left < 1e-12) return { ticks, phi };
    phi = matMul(phi, phi);
    ticks *= 2;
  }
  return null;
}

/** Whether a block's output can clip: its one state is the output, or, for a
 *  sampled block, a direct path gives the input that a clipped output has. */
const canClip = ({ C, D, n }, sampled) => (sampled && D !== 0) || (n === 1 && D === 0 && C[0] !== 0);

/** The refdes of each block that an output limit can be set on, at the
 *  coefficients' `values`: not a DAC, which reads samples. */
export function limitableBlocks(circuit, values = {}) {
  circuit = analyzedCircuit(circuit);
  const { signals } = signalFlowGraph(circuit);
  const found = signalDomains({ circuit, signals });
  const readsSamples = (component) => found.ok && found.domain.get(signalRead(signals, component, 'in')?.key) === 'z';
  return [...circuit.components.values()].filter((component) => {
    const variable = TRANSFER_FUNCTION_TYPES[component.type];
    if (!variable) return false;
    try {
      const value = withCoefficients(blockTransferFunction(component), values);
      if (hasDelays(value)) return false;
      const model = realize(denseCoefficients(value.numerator, variable), denseCoefficients(value.denominator, variable));
      return canClip(model, variable === 'z') && !(variable === 's' && readsSamples(component));
    } catch { return false; }
  }).map((component) => component.refdes).sort(compareNames);
}

/** The most clock jitter that the third-order edge holds for, rms of a period. */
const MOST_JITTER = 0.1;
/** The sub-steps a period where a continuous integrator clips. */
const CLIP_STEPS = 32;

const dot = (row, x) => {
  let sum = 0;
  for (let i = 0; i < row.length; i++) sum += row[i] * x[i];
  return sum;
};

function matVec(M, x, out) {
  for (let i = 0; i < M.length; i++) out[i] = dot(M[i], x);
  return out;
}

/** Whether a value times its scale is as large as `limit`, or is no number. The
 *  values after the last scale are not read. */
function beyond(list, limit, scale) {
  for (let i = 0; i < scale.length; i++) if (!(Math.abs(list[i] * scale[i]) < limit)) return true;
  return false;
}

/** The scales that read the states of `blocks` at the size of their signals. The
 *  state of a narrow filter is 1/den of its input: a million times its output. */
function stateScales(blocks, count) {
  const scales = new Float64Array(count).fill(1);
  for (const { model: { C, n }, offset } of blocks) {
    scales.fill(Math.min(1, C.reduce((sum, v) => sum + Math.abs(v), 0)), offset, offset + n);
  }
  return scales;
}

/** A matrix without its zeros, which are most of a diagram's: `starts` of
 *  each row in the columns `cols` and the numbers `vals`. */
function sparse(M) {
  const starts = new Int32Array(M.length + 1);
  const cols = [];
  const vals = [];
  M.forEach((row, i) => {
    row.forEach((v, j) => { if (v !== 0) { cols.push(j); vals.push(v); } });
    starts[i + 1] = cols.length;
  });
  return { starts, cols: Int32Array.from(cols), vals: Float64Array.from(vals) };
}

/** What an edge `late` periods late gives, from its vectors for each power of
 *  that time: a sampler's reading of x, and an impulse's entry j. */
const lateRead = (powers, late, x) => powers.reduceRight((sum, power) => sum * late + dot(power, x), 0);
const lateEntry = (powers, late, j) => powers.reduceRight((sum, power) => sum * late + power[j], 0);

/** One row of a sparse matrix times x. */
function sparseDot({ starts, cols, vals }, i, x) {
  let sum = 0;
  for (let k = starts[i]; k < starts[i + 1]; k++) sum += vals[k] * x[cols[k]];
  return sum;
}

/** A sparse matrix times x, into `out`. */
function sparseTimes({ starts, cols, vals }, x, out) {
  let k = 0;
  for (let i = 0; i < starts.length - 1; i++) {
    let sum = 0;
    for (const end = starts[i + 1]; k < end; k++) sum += vals[k] * x[cols[k]];
    out[i] = sum;
  }
  return out;
}

/**
 * Prepare a diagram for simulation. `options`: `values` (each coefficient's
 * number), `sources` (the analysis's source settings: a source set to a
 * constant holds it, the rest are zero), `input` (the source the sine
 * drives; a tone source gives its own A, f/fs, and phase, and the result's
 * `toneInput.amplitudeDb` is its A), `sine` (false: no sine, and no input
 * is needed), `output` (a signal key for the output tone), `frequency` (f/fs
 * of the sine in the ticks, made coherent with the window), `samples` (the
 * window, in the output's samples: a downsampled output's take
 * `decimation` ticks each),
 * `segment` (a whole number of cycles of each tone source in each run of
 * this many samples: the spectrum's segment; the window by default),
 * `warmup`, `subSteps`, `atSamples` (true: the signals only at the samples,
 * not between them, and no output tone, for a quick test), `clock` (the period of a tick, for a diagram with
 * no sampler; its `frequency` stays in cycles a tick), `limits` (null: no
 * clipping and no jitter, else the circuit's). Dither is a dither source in the diagram: each
 * draws its own sequence, the same each run.
 * Returns `{ ok, fullScale, frequency, period, decimation?, signals, run }`:
 * `signals` `[{ key, name, domain, role, ticks? }]` (`ticks` a slower
 * signal's period), `run(amplitude)` (dBFS) gives
 * `{ peaks (per signal, over the window), tone (the output's amplitude at
 * the input frequency), overloaded, quantizers }`, `quantizers` each
 * quantizer's `{ refdes, levels, gain, errorVariance }`: its output fitted
 * as `gain` times its input plus an error of that variance (least
 * squares) -- a two-level quantizer's gain is set by the loop, not by its
 * levels, so it is rarely 1.
 */
export function prepareSimulation(circuit, options = {}) {
  circuit = analyzedCircuit(circuit);
  const { signals, sources, issues } = signalFlowGraph(circuit);
  if (issues.length) return failure(issues[0].code, issues[0].message);
  const values = options.values || {};
  const parts = [...circuit.components.values()];
  const samplers = parts.filter((c) => c.type === 'sampler');
  const quantizers = parts.filter((c) => c.type === 'quantizer');
  let domain;
  const continuous = !samplers.length && parts.some((c) => isBlockIn(c, 's'));
  if (samplers.length || continuous) {
    const found = signalDomains({ circuit, signals });
    if (!found.ok) return failure(found.code, found.error);
    domain = found.domain;
    if (continuous && [...domain.values()].includes('z')) return failure('no-clock', 'a diagram with s and z needs a sampler to be simulated (it sets the clock)');
  } else {
    domain = new Map([...signals.keys()].map((key) => [key, 'z']));
  }
  // Each sampled signal's period in ticks (the fastest rate's, the
  // sampler's where there is one): 1 for a diagram of one rate.
  const rated = signalRates({ circuit, signals }, samplers.length || continuous ? domain : null);
  if (!rated.ok) return failure(rated.code, rated.error);
  const ticksOf = (key) => rated.rate.get(key) || 1;
  const multirate = rated.multirate;
  const num = (expression) => evaluateExpression(coefficientValue(String(expression).replace(/\s/g, '')), values);
  let T = continuous && options.clock > 0 ? options.clock : 1;
  try {
    const mixed = mixedPeriods(samplers, samplers.map((c) => coefficientValue(String(parseGain(c.value || 'T')).replace(/\s/g, ''))));
    if (mixed) return mixed;
    const periods = samplers.map((c) => num(parseGain(c.value || 'T')));
    if (periods.some((t) => !(t > 0))) return failure('bad-period', 'a sampler\'s period must be positive');
    if (periods.length) T = periods[0];
  } catch (err) {
    return failure('bad-value', err.message);
  }
  const levels = new Map();
  for (const q of quantizers) {
    try { levels.set(q.refdes, parseLevels(q.value)); } catch (err) { return failure('bad-levels', `${q.refdes}: ${err.message}`); }
  }
  const fullScale = quantizers.length ? Math.max(...[...levels.values()].map((n) => n - 1)) : 1;

  // Source settings, as the analysis reads them.
  const settings = new Map(Object.entries(options.sources || {}).map(([name, value]) => [canonicalNetName(name), value]));
  const modeOf = (source) => sourceSetting(source, settings);
  const realSources = sources.filter((source) => !source.quantizer && !source.dither);
  // A constant part holds its value: the sine drives a source of another kind.
  // With `sine: false`, no sine runs: the tone, dither, and constant sources
  // drive the diagram alone.
  const noSine = options.sine === false;
  // A tone source as the input is the sine itself: its A, f/fs, and phase.
  const driven = noSine ? null : sources.find((source) => source.id === options.input
    && (source.tone || (realSources.includes(source) && source.constant === undefined))) || null;
  let inputTone = null;
  if (!noSine && !driven) return failure('no-input', 'pick the source the sine drives');
  const sourceValue = new Map();
  for (const source of realSources) {
    const mode = modeOf(source);
    let constant = 0;
    if (mode && typeof mode === 'object' && 'constant' in mode) {
      try { constant = num(mode.constant); } catch { return failure('bad-constant', `${source.name}: a constant must be a number or a coefficient`); }
    }
    sourceValue.set(source.key, { driven: source === driven, constant });
  }
  // Dither and tone sources draw their values, whatever the analysis does
  // with them; a tone is a sine among the shapes.
  for (const source of sources.filter((s) => s.dither)) {
    try {
      // Its amplitude and f/fs at their numbers, when named.
      const part = circuit.components.get(source.id);
      const dither = part?.type === 'tone' ? { shape: 'sine', ...parseTone(part.value) } : parseDither(part?.value);
      const at = (value) => (typeof value === 'string' ? num(value) : value);
      const set = { ...dither, amplitude: at(dither.amplitude), ...(dither.shape === 'sine' ? { frequency: at(dither.frequency), phase: at(dither.phase) } : {}) };
      if (!(set.amplitude >= 0 && Number.isFinite(set.amplitude))) throw new Error(`its amplitude ${dither.amplitude} is ${set.amplitude}: it must be 0 or more`);
      if (set.shape === 'sine' && !(set.frequency >= 0 && Number.isFinite(set.frequency))) throw new Error(`its f/fs ${dither.frequency} is ${set.frequency}: it must be 0 or more`);
      // In cycles a tick.
      if (set.shape === 'sine' && continuous) set.frequency *= T;
      if (set.shape === 'sine' && !Number.isFinite(set.phase)) throw new Error(`its phase ${dither.phase} is ${set.phase}: it must be a number of degrees`);
      if (source === driven) {
        inputTone = set;
        sourceValue.set(source.key, { driven: true, constant: 0 });
        continue;
      }
      sourceValue.set(source.key, { driven: false, constant: 0, dither: set });
    } catch (err) {
      return failure('bad-dither', `${source.id}: ${err.message}`);
    }
  }

  const signalAt = (component, term) => signalRead(signals, component, term);
  const numeric = (component) => withCoefficients(blockTransferFunction(component), values);
  const gainOf = (component) => num(parseGain(component.value));
  // A multiply junction: a gain of its constant inputs on the signals it
  // multiplies (a dither source's numbers among them).
  const multiplyOf = (component) => {
    let gain = 1;
    const varying = [];
    for (const term of JUNCTION_INPUTS) {
      const signal = signalAt(component, term);
      if (!signal) continue;
      const source = sourceValue.get(signal.key);
      if (source && !source.driven && !source.dither) gain *= source.constant;
      else varying.push(signal);
    }
    return { gain, signal: varying[0] || null, signals: varying };
  };

  const list = [...signals.values()];
  const cont = list.filter((s) => domain.get(s.key) === 's');
  const disc = list.filter((s) => domain.get(s.key) === 'z');
  const ci = new Map(cont.map((s, i) => [s.key, i]));
  const di = new Map(disc.map((s, i) => [s.key, i]));

  // ----- the continuous side: blocks and DAC pulse terms as states.
  const blocks = [];
  const terms = [];
  const dacs = [];
  let m = 0;
  // An H(s) block reading a sampled signal is a DAC. One that passes the
  // samples on as impulses (a delay e^{-sT_d}, a gain) is no pulse yet: it
  // is folded with the H(s) block that alone reads it, so a delay before
  // the hold is the delayed hold e^{-sT_d}(1 - e^{-sT})/s. The wire between
  // carries impulses only and keeps no swing of its own.
  const readersOfSignal = (signal) => signal.readers.map((r) => ({ term: r.term, component: circuit.components.get(r.comp) }));
  const impulsive = (value) => {
    const split = delayTermsOf(value);
    if (!split.ok) return false;
    const base = realize([0], split.den);
    return !base.n || split.terms.some((term) => realize(term.num, split.den).D);
  };
  const folded = new Map(); // a chain's last output key -> { value, input, first }
  const passing = new Set(); // impulse wires inside a chain, and its later blocks' outputs before the last
  try {
    for (const signal of cont) {
      const component = signal.driver && !signal.driver.source ? circuit.components.get(signal.driver.comp) : null;
      if (!isBlockIn(component, 's')) continue;
      const input = signalAt(component, 'in');
      if (!input || domain.get(input.key) !== 'z') continue;
      let value = numeric(component);
      let out = signal;
      while (impulsive(value)) {
        const readers = readersOfSignal(out);
        const next = readers.length === 1 && readers[0].term === 'in' && isBlockIn(readers[0].component, 's') ? readers[0].component : null;
        const nextOut = next && cont.find((s) => s.driver && !s.driver.source && s.driver.comp === next.refdes);
        if (!nextOut || sourceValue.has(out.key) || out.key === options.output) break;
        passing.add(out.key);
        value = rationalMultiply(value, numeric(next), { variable: 's' });
        out = nextOut;
      }
      if (out !== signal) folded.set(out.key, { value, input, first: component });
    }
  } catch (err) {
    return failure('unsimulatable', err.message);
  }
  try {
    for (const signal of cont) {
      const driverPart = signal.driver && !signal.driver.source ? circuit.components.get(signal.driver.comp) : null;
      if (!isBlockIn(driverPart, 's') || passing.has(signal.key)) continue;
      const chain = folded.get(signal.key);
      const component = chain ? chain.first : driverPart;
      const input = chain ? chain.input : signalAt(component, 'in');
      const value = chain ? chain.value : numeric(component);
      if (input && domain.get(input.key) === 'z') {
        // A DAC: each sample an impulse at each of its pulse's edges, all
        // into one state in observable form (its numerators enter through
        // B, the output is the state's last entry).
        const split = delayTermsOf(value);
        if (!split.ok) throw new Error(`${component.refdes}: ${split.error}`);
        const base = realize([0], split.den, T);
        const dac = { component, out: signal.key, n: base.n, A: base.A.map((row, r) => row.map((_, c) => base.A[c][r])), offset: m };
        for (const term of split.terms) {
          // An impulse is over one period: 1/T of the block's answer in periods.
          const model = realize(term.num, split.den, T);
          if (model.D || !base.n) throw new Error(`${component.refdes}: impulses reach its output. A DAC block needs a pulse, for example (1 - exp(-s*T))/s.`);
          terms.push({ dac, input: input.key, delay: term.delay, B: model.C.map((v) => v / T) });
        }
        dacs.push(dac);
        m += base.n;
      } else {
        if (hasDelays(value)) throw new Error(`${component.refdes}: a delay on a continuous signal cannot be simulated (put it in the DAC block)`);
        const model = realize(denseCoefficients(value.numerator, 's'), denseCoefficients(value.denominator, 's'), T);
        blocks.push({ component, out: signal.key, input: input?.key || null, model, offset: m });
        m += model.n;
      }
    }
  } catch (err) {
    return failure('unsimulatable', err.message);
  }
  const OSC_C = m;
  const OSC_S = m + 1;
  const ONE = m + 2;
  // A tone source on a continuous signal is a sine in time, as the input's
  // is: an oscillator pair of its own.
  const tones = cont.filter((s) => sourceValue.get(s.key)?.dither?.shape === 'sine')
    .map((s, k) => ({ key: s.key, c: m + 3 + 2 * k, s: m + 4 + 2 * k, ...sourceValue.get(s.key).dither }));

  // A dither source on a continuous signal holds each of its numbers for a
  // period, in a state of its own.
  const holds = cont.filter((s) => { const d = sourceValue.get(s.key)?.dither; return d && d.shape !== 'sine'; })
    .map((s, k) => ({ key: s.key, at: m + 3 + 2 * tones.length + k }));
  if (holds.length && continuous) return failure('no-clock', `${sources.find((s) => s.key === holds[0].key).id} gives one value for each sample, and this diagram has no sample rate. Delete it, or put a sampler after the filter.`);
  const size = m + 3 + 2 * tones.length + holds.length;

  const zero = (rows, cols) => Array.from({ length: rows }, () => new Array(cols).fill(0));
  // Continuous signals: Y = G Y + H X.
  const Gc = zero(cont.length, cont.length);
  const Hc = zero(cont.length, size);
  try {
    for (const [i, signal] of cont.entries()) {
      const source = sourceValue.get(signal.key);
      if (source) {
        const tone = tones.find((t) => t.key === signal.key);
        if (tone) { Hc[i][tone.s] = 1; continue; }
        const hold = holds.find((h) => h.key === signal.key);
        if (hold) { Hc[i][hold.at] = 1; continue; }
        if (source.driven) Hc[i][OSC_S] = 1;
        else Hc[i][ONE] = source.constant;
        continue;
      }
      if (!signal.driver) continue;
      const component = circuit.components.get(signal.driver.comp);
      const feed = (gain, from) => { if (from && ci.has(from.key)) Gc[i][ci.get(from.key)] += gain; };
      if (isBlockIn(component, 's')) {
        const block = blocks.find((b) => b.out === signal.key);
        if (block) {
          block.model.C.forEach((c, j) => { Hc[i][block.offset + j] += c; });
          if (block.input) feed(block.model.D, { key: block.input });
        } else {
          const dac = dacs.find((d) => d.out === signal.key);
          if (dac) Hc[i][dac.offset + dac.n - 1] += 1;
        }
      } else if (component.type === 'gain') feed(gainOf(component), signalAt(component, 'in'));
      else if (component.type === 'signal_sum') {
        for (const term of JUNCTION_INPUTS) feed(component.negativeInputs?.has(term) ? -1 : 1, signalAt(component, term));
      } else if (component.type === 'signal_multiply') {
        const { gain, signal: from, signals: varying } = multiplyOf(component);
        if (varying.length > 1) throw new Error(`${component.refdes} multiplies two continuous signals: multiply them after the sampler`);
        feed(gain, from);
      } else if (component.type === 'quantizer') {
        throw new Error(`${component.refdes} rounds a continuous signal: put a sampler before it`);
      }
    }
  } catch (err) {
    return failure('unsimulatable', err.message);
  }
  const Mc = solveLoop(Gc, Hc);
  if (!Mc) return failure('algebraic-loop', 'a continuous loop with no integration has a gain of exactly 1');

  // ----- the sampled side: Y = G Y + Hx x + P p, p = [samplers, sources, quantizers].
  const zblocks = [];
  let md = 0;
  try {
    for (const signal of disc) {
      const component = signal.driver && !signal.driver.source ? circuit.components.get(signal.driver.comp) : null;
      if (!isBlockIn(component, 'z')) continue;
      const value = numeric(component);
      const model = realize(denseCoefficients(value.numerator, 'z'), denseCoefficients(value.denominator, 'z'));
      zblocks.push({ component, out: signal.key, input: signalAt(component, 'in')?.key || null, model, offset: md });
      md += model.n;
    }
  } catch (err) {
    return failure('unsimulatable', `${err.message.includes(':') ? '' : 'an H(z) block '}${err.message}`);
  }
  // ----- the circuit's limits.
  const limits = options.limits === null ? { jitter: null, outputs: [] } : limitsOf(circuit);
  const jitter = limits.jitter && samplers.length ? limitNumber(limits.jitter, values) : 0;
  if (!(jitter >= 0 && jitter <= MOST_JITTER)) return failure('bad-limit', `the clock jitter is ${jitter} of the period: it must be from 0 to ${MOST_JITTER}`);
  const clamps = []; // states held at a limit: `{ at, limit }` in X, or `{ at, limit, sampled }` in the sampled states
  const clipped = []; // sampled blocks with a direct path
  for (const [refdes, text] of limits.outputs) {
    const level = limitNumber(text, values);
    if (!(level > 0 && Number.isFinite(level))) return failure('bad-limit', `${refdes}: the output limit is ${level}: it must be more than 0`);
    const limit = level * fullScale;
    const block = [...blocks, ...zblocks].find((b) => b.component.refdes === refdes);
    if (!block) {
      const part = circuit.components.get(refdes);
      if (!isBlockIn(part, 's') && !isBlockIn(part, 'z')) continue;
      return failure('bad-limit', `${refdes} is a DAC here: its output has no limit to set`);
    }
    const sampled = zblocks.includes(block);
    const { C, D } = block.model;
    if (!canClip(block.model, sampled)) return failure('bad-limit', `${refdes} cannot clip: ${D ? 'it has a direct path from its input to its output. Draw that path as a gain into a sum' : 'only a first-order block can. Draw it as integrators'}`);
    if (sampled && D) clipped.push({ block, limit });
    else clamps.push({ at: block.offset, limit: limit / Math.abs(C[0]), sampled });
  }
  const scaleX = stateScales(blocks, m);
  const scaleXd = stateScales(zblocks, md);
  const scaleY = new Float64Array(cont.length).fill(1);
  const heldStates = clamps.filter((c) => !c.sampled);
  const heldSamples = clamps.filter((c) => c.sampled);
  const discreteSources = disc.filter((s) => sourceValue.has(s.key));
  // Sampled products of two or more signals, each worked out a sample at a time.
  const products = disc.map((signal) => {
    const component = signal.driver && !signal.driver.source ? circuit.components.get(signal.driver.comp) : null;
    if (component?.type !== 'signal_multiply') return null;
    const { gain, signals: inputs } = multiplyOf(component);
    return inputs.length > 1 ? { component, out: signal.key, gain, inputs: inputs.map((input) => input.key) } : null;
  }).filter(Boolean);
  const pSampler = new Map(samplers.map((c, k) => [c.refdes, k]));
  const pSource = new Map(discreteSources.map((s, k) => [s.key, samplers.length + k]));
  const pQuant = new Map(quantizers.map((c, k) => [c.refdes, samplers.length + discreteSources.length + k]));
  const pProduct = new Map(products.map((product, k) => [product.out, samplers.length + discreteSources.length + quantizers.length + k]));
  const pClip = new Map(clipped.map(({ block }, k) => [block, samplers.length + discreteSources.length + quantizers.length + products.length + k]));
  const pSize = samplers.length + discreteSources.length + quantizers.length + products.length + clipped.length;
  // A slower signal holds its value between its samples: the map takes its
  // last value (`held`, after the states and p) where it has none. Each
  // pattern of the rates that have a sample at a tick is its own map.
  const period = disc.map((signal) => ticksOf(signal.key));
  const held = multirate ? disc.length : 0;
  const width = md + pSize + held;
  const outputIndexOf = (component) => disc.findIndex((s) => s.driver && !s.driver.source && s.driver.comp === component.refdes);
  const buildMap = (active) => {
    const Gd = zero(disc.length, disc.length);
    const Hd = zero(disc.length, width);
    for (const [i, signal] of disc.entries()) {
      if (!active(i)) { Hd[i][md + pSize + i] = 1; continue; }
      if (sourceValue.has(signal.key)) { Hd[i][md + pSource.get(signal.key)] = 1; continue; }
      if (!signal.driver) continue;
      const component = circuit.components.get(signal.driver.comp);
      const feed = (gain, from) => { if (from && di.has(from.key)) Gd[i][di.get(from.key)] += gain; };
      if (isBlockIn(component, 'z')) {
        const block = zblocks.find((b) => b.out === signal.key);
        if (pClip.has(block)) { Hd[i][md + pClip.get(block)] = 1; continue; }
        block.model.C.forEach((c, j) => { Hd[i][block.offset + j] += c; });
        if (block.input) feed(block.model.D, { key: block.input });
      } else if (component.type === 'sampler') Hd[i][md + pSampler.get(component.refdes)] = 1;
      else if (component.type === 'quantizer') Hd[i][md + pQuant.get(component.refdes)] = 1;
      else if (component.type === 'gain') feed(gainOf(component), signalAt(component, 'in'));
      else if (component.type === 'signal_sum') {
        for (const term of JUNCTION_INPUTS) feed(component.negativeInputs?.has(term) ? -1 : 1, signalAt(component, term));
      } else if (component.type === 'signal_multiply') {
        if (pProduct.has(signal.key)) { Hd[i][md + pProduct.get(signal.key)] = 1; continue; }
        const { gain, signal: from } = multiplyOf(component);
        feed(gain, from);
      } else if (isRateChanger(component)) {
        // A downsampler passes on the sample it keeps; an upsampler its
        // input's sample, and a zero at a tick its input has none.
        const input = signalAt(component, 'in');
        if (input && di.has(input.key) && active(di.get(input.key))) feed(1, input);
      }
    }
    const Md = solveLoop(Gd, Hd);
    if (!Md) return failure('algebraic-loop', 'a sampled loop with no delay has a gain of exactly 1');
    // Quantizers and products in the order their inputs need them; one that
    // needs its own output (no delay round its loop) cannot be worked out.
    // One with no sample at this tick holds.
    const rowOf = (key) => (key && di.has(key) ? Md[di.get(key)] : null);
    const nodes = [
      ...quantizers.filter((q) => active(outputIndexOf(q))).map((q) => ({ refdes: q.refdes, levels: levels.get(q.refdes), rows: [rowOf(signalAt(q, 'in')?.key)], p: md + pQuant.get(q.refdes) })),
      ...products.filter((product) => active(di.get(product.out))).map((product) => ({ refdes: product.component.refdes, product: true, gain: product.gain, rows: product.inputs.map(rowOf), p: md + pProduct.get(product.out) })),
      ...clipped.filter(({ block }) => active(di.get(block.out))).map(({ block, limit }) => ({ refdes: block.component.refdes, block, limit, rows: [rowOf(block.input)], p: md + pClip.get(block) })),
    ];
    const order = [];
    const pending = new Set(nodes);
    while (pending.size) {
      const ready = [...pending].find((node) => node.rows.every((row) => !row || [...pending].every((other) => Math.abs(row[other.p]) < 1e-12)));
      if (!ready) {
        const stuck = [...pending][0];
        return failure('delay-free-loop', `${stuck.refdes} sits in a loop with no delay: ${stuck.product ? 'its inputs need' : 'its input needs'} its own output`);
      }
      order.push(ready);
      pending.delete(ready);
    }
    for (const node of order) node.reads = sparse(node.rows.map((row) => row || []));
    return { ok: true, Md: sparse(Md), order };
  };
  // Each pattern a run meets: one per tick of the rates' common period.
  const distinct = [...new Set(period)].sort((a, b) => a - b);
  const cycle = distinct.reduce(lcm, 1);
  if (cycle > 65536) return failure('unsimulatable', 'the rates repeat only after ' + cycle + ' ticks: too many to simulate');
  const maps = new Map();
  const patternAt = new Array(cycle);
  try {
    for (let n = 0; n < cycle; n++) {
      const key = multirate ? distinct.filter((p) => n % p === 0).join(',') : '';
      if (!maps.has(key)) {
        const built = buildMap(multirate ? (i) => i >= 0 && n % period[i] === 0 : () => true);
        if (!built.ok) return built;
        maps.set(key, built);
      }
      patternAt[n] = maps.get(key);
    }
  } catch (err) {
    return failure('unsimulatable', err.message);
  }
  const mapAt = (n) => patternAt[n % cycle];
  // At tick 0 each rate has a sample: each quantizer rounds.
  const rounding = mapAt(0).order.filter((node) => node.levels);
  for (const { order } of maps.values()) for (const node of order) node.fit = rounding.findIndex((q) => q.refdes === node.refdes);

  // ----- the continuous dynamics, F, and the period's segments.
  // The window and the warmup count the output's samples: a downsampled
  // output takes `decimation` ticks a sample.
  const decimation = di.has(options.output) ? ticksOf(options.output) : 1;
  const window = Math.max(64, Math.round(options.samples || 4096));
  const warmup = Math.max(0, Math.round(options.warmup ?? window / 4));
  const windowTicks = window * decimation;
  const warmupTicks = warmup * decimation;
  // A tone source's cycles are whole in each segment the spectrum averages.
  const coherent = Math.max(1, Math.round(options.segment || window)) * decimation;
  // f/fs 0 is a constant input (DC) of the amplitude; f/fs is of the ticks.
  // A tone source as the input keeps its own f/fs, made whole as a tone's.
  const cycles = inputTone
    ? (inputTone.frequency === 0 ? 0 : Math.max(1, Math.round(inputTone.frequency * coherent)) * (windowTicks / coherent))
    : options.frequency === 0 ? 0 : Math.max(1, Math.round((options.frequency || 1 / 256) * windowTicks));
  const frequency = cycles / windowTicks;
  const inputPhase = inputTone ? (inputTone.phase * Math.PI) / 180 : 0;
  // Time runs in sample periods, as the blocks' states do.
  const omega = 2 * Math.PI * frequency;
  const F = zero(size, size);
  for (const block of blocks) {
    const { A, n } = block.model;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) F[block.offset + r][block.offset + c] += A[r][c];
    if (block.input) {
      const row = Mc[ci.get(block.input)];
      for (let c = 0; c < size; c++) F[block.offset + n - 1][c] += row[c];
    }
  }
  for (const dac of dacs) {
    for (let r = 0; r < dac.n; r++) for (let c = 0; c < dac.n; c++) F[dac.offset + r][dac.offset + c] += dac.A[r][c];
  }
  F[OSC_C][OSC_S] = -omega;
  F[OSC_S][OSC_C] = omega;
  for (const tone of tones) {
    tone.f = tone.frequency === 0 ? 0 : Math.max(1, Math.round(tone.frequency * coherent)) / coherent;
    F[tone.c][tone.s] = -2 * Math.PI * tone.f;
    F[tone.s][tone.c] = 2 * Math.PI * tone.f;
  }
  // Eight sub-steps a cycle of the fastest continuous sine, at least eight a period.
  const fastest = Math.max(driven && domain.get(driven.key) === 's' ? frequency : 0, ...tones.map((tone) => tone.f));
  const atSamples = !!options.atSamples && !heldStates.length;
  const subSteps = atSamples ? 1 : Math.max(1, Math.round(options.subSteps || Math.min(256, Math.max(heldStates.length ? CLIP_STEPS : 8, Math.ceil(8 * fastest)))));
  const offsets = new Set(Array.from({ length: subSteps }, (_, k) => k / subSteps));
  for (const term of terms) {
    let shift = Math.floor(term.delay / T + SAME_INSTANT);
    let frac = term.delay / T - shift;
    if (frac > 1 - SAME_INSTANT) { shift += 1; frac = 0; }
    if (frac < SAME_INSTANT) frac = 0;
    term.shift = shift;
    term.frac = frac;
    offsets.add(frac);
  }
  const starts = [...offsets].sort((a, b) => a - b).filter((v, i, all) => i === 0 || v - all[i - 1] > SAME_INSTANT);
  // With no continuous signal there is nothing to step between the samples.
  const segments = !cont.length ? [] : starts.map((start, i) => ({
    start,
    phi: sparse(expm(F.map((row) => row.map((v) => v * ((starts[i + 1] ?? 1) - start))))),
    impulses: terms.filter((term) => Math.abs(term.frac - start) < SAME_INSTANT),
  }));
  // Jitter: what an edge or a sampler takes more of for each power of its time.
  const jittered = jitter > 0;
  const powers = (vector, step) => {
    const list = [vector];
    for (let k = 1; k <= 3; k++) list.push(step(list[k - 1]).map((v) => v / k));
    return list;
  };
  if (jittered) {
    for (const term of terms) {
      const full = new Array(size).fill(0);
      term.B.forEach((v, j) => { full[term.dac.offset + j] = v; });
      term.powers = powers(full, (v) => F.map((row) => -dot(row, v)));
    }
  }
  const settling = continuous ? settledStep(F, m) : null;
  const maxShift = Math.max(0, ...terms.map((t) => t.shift));
  const dacInputs = [...new Set(terms.map((t) => t.input))];
  const dacFrom = dacInputs.map((key) => di.get(key));
  for (const term of terms) term.from = dacInputs.indexOf(term.input);
  // A sampled block's step: its state shifts, and `last` gives the new entry.
  const steps = zblocks.map((block) => ({ block, offset: block.offset, order: block.model.n, last: Float64Array.from(block.model.A.at(-1) || []), from: di.get(block.input) ?? -1, ticks: ticksOf(block.out) }));

  const named = (signal) => {
    const net = signal.netIds.map((id) => circuit.nets.get(id)).find((n) => n?.name);
    if (net) return net.name;
    const driver = signal.driver && !signal.driver.source ? signal.driver.comp : null;
    // An unnamed net goes by the part driving it.
    return driver ? (circuit.labelOf(driver)?.text || refdesTex(driver)) : signal.display;
  };
  const roleOf = (signal) => {
    if (sourceValue.has(signal.key)) return 'source';
    const type = signal.driver ? circuit.components.get(signal.driver.comp)?.type : null;
    if (signal.key === options.output) return 'output';
    if (quantizers.some((q) => signalAt(q, 'in')?.key === signal.key)) return 'quantizer-input';
    if (TRANSFER_FUNCTION_TYPES[type] === 'z' || (TRANSFER_FUNCTION_TYPES[type] === 's' && blocks.some((b) => b.out === signal.key))) return 'state';
    return 'other';
  };
  // A quantizer's output steps between levels, its peak jumping by nature;
  // so does anything only scaled or summed from such signals (c_1 v).
  const steppedKeys = new Set();
  for (let changed = true; changed;) {
    changed = false;
    for (const signal of [...cont, ...disc]) {
      if (steppedKeys.has(signal.key) || !signal.driver || signal.driver.source) continue;
      const part = circuit.components.get(signal.driver.comp);
      const inputs = (part.type === 'signal_sum' ? JUNCTION_INPUTS : part.type === 'gain' ? ['in'] : []).map((term) => signalAt(part, term)).filter(Boolean);
      if (part.type === 'quantizer' || (inputs.length && inputs.every((input) => steppedKeys.has(input.key)))) {
        steppedKeys.add(signal.key);
        changed = true;
      }
    }
  }
  const quantized = (signal) => steppedKeys.has(signal.key);
  const signalList = [...cont, ...disc].map((signal) => ({ key: signal.key, name: named(signal), domain: domain.get(signal.key), role: roleOf(signal), ...(quantized(signal) ? { quantized: true } : {}), ...(domain.get(signal.key) === 'z' && ticksOf(signal.key) > 1 ? { ticks: ticksOf(signal.key) } : {}) }));
  const outputIndex = signalList.findIndex((s) => s.key === options.output);

  const samplerRows = samplers.map((c) => {
    const input = signalAt(c, 'in');
    return input && ci.has(input.key) ? Mc[ci.get(input.key)] : null;
  });
  const samplerPowers = jittered ? samplerRows.map((row) => row && powers(row, (v) => F[0].map((_, c) => F.reduce((sum, from, r) => sum + v[r] * from[c], 0)))) : null;

  const McSparse = sparse(Mc);
  const samplerReads = sparse(samplerRows.map((row) => row || []));

  /** One amplitude's run; `record` keeps the output's samples over the
   *  window, `levels` (true, or a list of signal indices) those nets'
   *  magnitudes at each sample (`magnitudes`, by index, for quantiles);
   *  `phase` (radians) where the sine starts; `waves` (signal indices)
   *  those nets' values over the window for the time-domain plot (`waves`, one
   *  `{ index, t, v }` each, t in sample periods from the window's start: a
   *  sampled net one time a sample, a continuous one at the sub-steps too);
   *  `stats` each net's `{ sum, sumSquares, min, max, count }` over the
   *  window's ticks (`stats`, by index); `nets` (signal indices) those
   *  nets' values at the output's samples (`records`, by index). */
  const run = (amplitudeDb, { record = false, levels = false, phase = 0, waves = [], stats = false, nets = [] } = {}) => {
    const traced = [];
    for (const index of waves) {
      if (index >= 0 && index < signalList.length) traced.push({ index, continuous: index < cont.length, ticks: index < cont.length ? 1 : period[index - cont.length], t: [], v: [] });
    }
    // A slower net one time a sample of its own.
    const traceSample = (n) => {
      for (const wave of traced) {
        if (n % wave.ticks) continue;
        wave.t.push(n);
        wave.v.push(wave.continuous ? Yc[wave.index] : Yd[wave.index - cont.length]);
      }
    };
    const traceBetween = (t) => {
      for (const wave of traced) {
        if (!wave.continuous) continue;
        wave.t.push(t);
        wave.v.push(Yc[wave.index]);
      }
    };
    const wavesOut = () => (traced.length ? { waves: traced } : {});
    const recorded = record && outputIndex >= 0 ? new Float64Array(window) : null;
    const tallies = stats ? signalList.map(() => ({ sum: 0, sumSquares: 0, min: Infinity, max: -Infinity, count: 0 })) : null;
    const netRecords = [...new Set(nets)].filter((i) => i >= 0 && i < signalList.length).map((index) => ({ index, samples: new Float64Array(window) }));
    const wanted = levels === true ? signalList.map((_, i) => i) : Array.isArray(levels) ? levels : [];
    const magnitudes = wanted.length ? signalList.map((_, i) => (wanted.includes(i) ? new Float64Array(windowTicks) : null)) : null;
    const leveled = magnitudes ? wanted.filter((i) => i >= 0 && i < signalList.length) : [];
    const amplitude = fullScale * 10 ** (amplitudeDb / 20);
    // A tone source as the input starts at its own phase. At DC the sine
    // holds its peak: the amplitude itself.
    phase += inputPhase;
    if (frequency === 0) phase = Math.PI / 2;
    let start = new Float64Array(size);
    // The oscillator's pair is (A cos, A sin) of the sine's phase.
    if (driven && domain.get(driven.key) === 's') { start[OSC_C] = amplitude * Math.cos(phase); start[OSC_S] = amplitude * Math.sin(phase); }
    start[ONE] = 1;
    // A continuous tone starts as a sampled one does, at the sine of its
    // phase (at f/fs 0 its amplitude). The pair is (A cos, A sin) of the phase.
    for (const tone of tones) {
      const a = tone.amplitude * fullScale;
      const turn = (tone.phase * Math.PI) / 180;
      if (tone.f === 0) start[tone.s] = a;
      else { start[tone.c] = a * Math.cos(turn); start[tone.s] = a * Math.sin(turn); }
    }
    // A filter starts settled: the sources start earlier by the jump, and the
    // jump brings them to their phases at the window's start.
    if (settling) {
      const back = (c, s, f) => {
        const turn = -2 * Math.PI * ((f * settling.ticks) % 1);
        const [re, im] = [start[c], start[s]];
        start[c] = re * Math.cos(turn) - im * Math.sin(turn);
        start[s] = re * Math.sin(turn) + im * Math.cos(turn);
        return () => { start[c] = re; start[s] = im; };
      };
      const sines = [back(OSC_C, OSC_S, frequency), ...tones.map((tone) => back(tone.c, tone.s, tone.f))];
      start = matVec(settling.phi, start, new Float64Array(size));
      for (const restore of sines) restore();
      start[ONE] = 1;
    }
    // No inner function reads X or xd: the loop is faster by half with them its own.
    let X = start;
    let next = new Float64Array(size);
    let xd = new Float64Array(md);
    let nextXd = new Float64Array(md);
    // What a map reads: the sampled states, then p, then the held values.
    const state = new Float64Array(width);
    const Yc = new Float64Array(cont.length);
    const Yd = new Float64Array(disc.length);
    const history = dacInputs.map(() => new Float64Array(maxShift + 1));
    const peaks = new Float64Array(signalList.length);
    // Each state's peak in each half of the window: a loop running away
    // grows from one half to the next, where a stable one repeats (the
    // sine fits each half a whole number of times).
    const halves = [new Float64Array(m + md), new Float64Array(m + md)];
    let re = 0;
    let im = 0;
    const total = warmupTicks + windowTicks;
    // Each dither source its own sequence, the same each run: amplitudes
    // compare like for like.
    const drawn = [...pSource.keys()].filter((key) => sourceValue.get(key).dither).concat(holds.map((hold) => hold.key));
    const sourceDither = new Map(drawn.map((key, i) => {
      // A in full scale: rect 1 is +-FS (N - 1 of the largest quantizer).
      const { shape } = sourceValue.get(key).dither;
      const a = sourceValue.get(key).dither.amplitude * fullScale;
      const draw = seededRandom(0xd17e + 7919 * i);
      // rect and tri continuous; bin a coin (+-A), tern two coins halved (-A, 0, +A);
      // a tone's sine at its f/fs. The f/fs changes to give a whole number of cycles in the window.
      const coin = () => (draw() < 0.5 ? -1 : 1);
      if (shape === 'sine') {
        // At f/fs 0 it holds its amplitude: a constant (an offset).
        const set = sourceValue.get(key).dither.frequency;
        if (set === 0) return [key, () => a];
        const f = Math.max(1, Math.round(set * coherent)) / coherent;
        const start = (sourceValue.get(key).dither.phase * Math.PI) / 180;
        return [key, (n) => a * Math.sin(2 * Math.PI * f * n + start)];
      }
      if (shape === 'gauss') { const normal = normalSampler(draw); return [key, () => a * normal()]; }
      return [key, shape === 'rect' ? () => a * (2 * draw() - 1)
        : shape === 'tri' ? () => a * (draw() - draw())
          : shape === 'bin' ? () => a * coin()
            : () => (a * (coin() + coin())) / 2];
    }));
    // The sources in p: a constant one is there for the whole run.
    for (const [key, k] of pSource) state[md + k] = sourceValue.get(key).constant;
    const draws = [...pSource].filter(([key]) => sourceDither.has(key)).map(([key, k]) => ({ at: md + k, ticks: ticksOf(key), draw: sourceDither.get(key) }));
    const sineAt = pSource.has(driven?.key) ? md + pSource.get(driven.key) : -1;
    const sineTicks = ticksOf(driven?.key);
    // Each quantizer's output v against its input y, for its effective gain:
    // the sums of v y, y^2, and v^2.
    const fits = new Float64Array(3 * rounding.length);
    const fitted = new Float64Array(rounding.length);
    // The clock's edges, each at its own time: the sampler's is that of a
    // DAC edge with no delay.
    const edgeTime = jittered ? normalSampler(seededRandom(0x3177e6)) : null;
    const clip = (state, held) => { for (const { at, limit } of held) state[at] = Math.max(-limit, Math.min(limit, state[at])); };
    // The input that each clipped block has with its output at the limit.
    const clippedInput = new Map();
    // A state at a thousand times full scale: the loop has run away.
    const limit = 1e3 * fullScale;
    // A filter's state is not of its signals' size: the signals are read.
    const track = (x) => {
      sparseTimes(McSparse, x, Yc);
      for (let i = 0; i < cont.length; i++) { const v = Math.abs(Yc[i]); if (v > peaks[i]) peaks[i] = v; }
    };
    for (let n = 0; n < total; n++) {
      const measuring = n >= warmupTicks;
      const map = mapAt(n);
      // The output has a sample at this tick.
      const sample = measuring && !(n % decimation);
      // Just before t = nT: the samplers read.
      const late = jittered ? jitter * edgeTime() : 0;
      for (let k = 0; k < samplerRows.length; k++) {
        state[md + k] = jittered && samplerRows[k] ? lateRead(samplerPowers[k], late, X) : sparseDot(samplerReads, k, X);
      }
      // A slower source draws only at its own samples.
      if (sineAt >= 0 && !(n % sineTicks)) state[sineAt] = amplitude * Math.sin(2 * Math.PI * frequency * n + phase);
      for (const { at, ticks, draw } of draws) if (!(n % ticks)) state[at] = draw(n);
      for (let i = 0; i < md; i++) state[i] = xd[i];
      if (held) state.set(Yd, md + pSize);
      for (const node of map.order) {
        if (node.product) {
          let v = node.gain;
          for (let k = 0; k < node.rows.length; k++) v *= sparseDot(node.reads, k, state);
          state[node.p] = v;
          continue;
        }
        const y = sparseDot(node.reads, 0, state);
        if (node.block) {
          const { model, offset } = node.block;
          const free = model.C.reduce((sum, c, j) => sum + c * xd[offset + j], 0);
          const out = Math.max(-node.limit, Math.min(node.limit, free + model.D * y));
          state[node.p] = out;
          clippedInput.set(node.block, (out - free) / model.D);
          continue;
        }
        state[node.p] = quantize(y, node.levels);
        if (measuring) {
          const at = 3 * node.fit;
          fits[at] += y * state[node.p]; fits[at + 1] += y * y; fits[at + 2] += state[node.p] ** 2; fitted[node.fit] += 1;
        }
      }
      sparseTimes(map.Md, state, Yd);
      // The continuous signals at nT^-, and the output, for the peaks and the tone.
      sparseTimes(McSparse, X, Yc);
      if (measuring) {
        for (let i = 0; i < cont.length; i++) { const v = Math.abs(Yc[i]); if (v > peaks[i]) peaks[i] = v; }
        for (let i = 0; i < disc.length; i++) { const v = Math.abs(Yd[i]); if (v > peaks[cont.length + i]) peaks[cont.length + i] = v; }
        for (const i of leveled) magnitudes[i][n - warmupTicks] = Math.abs(i < cont.length ? Yc[i] : Yd[i - cont.length]);
        if (tallies) {
          tallies.forEach((t, i) => {
            const v = i < cont.length ? Yc[i] : Yd[i - cont.length];
            t.sum += v; t.sumSquares += v * v; t.count += 1;
            if (v < t.min) t.min = v;
            if (v > t.max) t.max = v;
          });
        }
        if (sample) for (const r of netRecords) r.samples[(n - warmupTicks) / decimation] = r.index < cont.length ? Yc[r.index] : Yd[r.index - cont.length];
        if (traced.length) traceSample(n - warmupTicks);
        if (outputIndex >= 0 && sample && !atSamples) {
          const y = outputIndex < cont.length ? Yc[outputIndex] : Yd[outputIndex - cont.length];
          if (recorded) recorded[(n - warmupTicks) / decimation] = y;
          const phase = 2 * Math.PI * frequency * (n - warmupTicks);
          re += y * Math.cos(phase);
          im -= y * Math.sin(phase);
        }
      }
      // The sampled states step; the DACs take this sample.
      for (const { block, offset, order, last, from, ticks } of steps) {
        // A slower block steps only at its own samples.
        if (n % ticks) {
          for (let r = offset; r < offset + order; r++) nextXd[r] = xd[r];
          continue;
        }
        if (!order) continue;
        let v = 0;
        for (let c = 0; c < order; c++) v += last[c] * xd[offset + c];
        for (let r = offset; r < offset + order - 1; r++) nextXd[r] = xd[r + 1];
        nextXd[offset + order - 1] = v + (clippedInput.get(block) ?? (from < 0 ? 0 : Yd[from]));
      }
      const stepped = nextXd;
      nextXd = xd;
      xd = stepped;
      clip(xd, heldSamples);
      for (const hold of holds) X[hold.at] = sourceDither.get(hold.key)(n);
      for (let k = 0; k < history.length; k++) {
        const buffer = history[k];
        if (maxShift) buffer.copyWithin(1, 0, buffer.length - 1);
        buffer[0] = Yd[dacFrom[k]] ?? 0;
      }
      // Through the period: impulses at their offsets, e^{F h} between.
      for (const segment of segments) {
        // The edges at one instant are one clock edge.
        const edge = !jittered || !segment.impulses.length ? 0 : segment.start === 0 ? late : jitter * edgeTime();
        for (const term of segment.impulses) {
          const v = history[term.from][term.shift];
          if (jittered) {
            for (let j = 0; j < size; j++) X[j] += v * lateEntry(term.powers, edge, j);
            continue;
          }
          for (let j = 0; j < term.dac.n; j++) X[term.dac.offset + j] += term.B[j] * v;
        }
        if (segment.start > 0 || segment.impulses.length) {
          if (measuring && !atSamples) track(X);
          if (measuring && segment.start > 0 && traced.length) traceBetween(n - warmupTicks + segment.start);
        }
        sparseTimes(segment.phi, X, next);
        const moved = next;
        next = X;
        X = moved;
        clip(X, heldStates);
      }
      if (continuous ? beyond(Yc, limit * FILTER_GAIN, scaleY) : beyond(X, limit, scaleX) || beyond(xd, limit, scaleXd)) {
        return { peaks: peaks.map(() => Infinity), tone: Infinity, overloaded: true, ...wavesOut() };
      }
      if (measuring) {
        const half = halves[n - warmupTicks < windowTicks / 2 ? 0 : 1];
        for (let i = 0; i < m; i++) { const v = Math.abs(X[i]) * scaleX[i]; if (v > half[i]) half[i] = v; }
        for (let i = 0; i < md; i++) { const v = Math.abs(xd[i]) * scaleXd[i]; if (v > half[m + i]) half[m + i] = v; }
      }
    }
    for (let i = 0; i < m + md; i++) {
      if (halves[1][i] > 2 * fullScale && halves[1][i] > 2 * halves[0][i]) return { peaks: Array.from(peaks), tone: null, overloaded: true, ...wavesOut() };
    }
    const tone = outputIndex >= 0 && !atSamples ? lineAmplitude(Math.hypot(re, im), window, frequency * decimation) : null;
    // y = k v + e, k by least squares: e is then uncorrelated with v.
    const quantizerFits = rounding.map((q, i) => {
      const [vy, vv, yy] = fits.subarray(3 * i);
      const gain = vv > 0 ? vy / vv : 1;
      return { refdes: q.refdes, levels: q.levels, gain, errorVariance: Math.max(0, yy - gain * vy) / Math.max(1, fitted[i]) };
    });
    const result = { peaks: Array.from(peaks), tone, overloaded: false, quantizers: quantizerFits };
    if (recorded) result.samples = recorded;
    if (magnitudes) result.magnitudes = magnitudes;
    if (tallies) result.stats = tallies;
    if (netRecords.length) result.records = Object.fromEntries(netRecords.map((r) => [r.index, r.samples]));
    if (traced.length) result.waves = traced;
    return result;
  };

  // The random sources: what each adds to the output's noise floor.
  const dithers = sources.flatMap((source) => {
    const set = sourceValue.get(source.key)?.dither;
    return set && set.shape !== 'sine' ? [{ id: source.id, variance: ditherVariance(set.shape, set.amplitude * fullScale), ...(holds.some((hold) => hold.key === source.key) ? { held: true } : {}) }] : [];
  });
  // A tone source as the input gives its amplitude in dBFS: a run at it is the tone as drawn.
  const toneInput = inputTone ? { id: driven.id, amplitudeDb: amplitudeDb(inputTone.amplitude, -Infinity) } : null;
  return { ok: true, fullScale, frequency, period: T, ...(decimation > 1 ? { decimation } : {}), ...(toneInput ? { toneInput } : {}), signals: signalList, dithers, run };
}

/** The amplitudes a sweep runs, in dBFS: coarse far below full scale, a
 *  quarter dB from -6 dBFS up, where loops overload. */
export function sweepAmplitudes(low = -60, high = 3) {
  const out = [];
  for (let a = low; a < -20; a += 4) out.push(a);
  for (let a = Math.max(low, -20); a < -6; a += 1) out.push(a);
  for (let i = 0; Math.max(low, -6) + i * 0.25 <= high + 1e-9; i++) out.push(Math.max(low, -6) + i * 0.25);
  return out;
}
