/**
 * One simulated spectrum run, as the Plots window's spectrum asks it, and
 * one point of its sweep: in a worker thread (web/optimize-worker.js) or,
 * where none can start, in the page. Everything it takes and gives is plain data, so it crosses to a
 * worker and back.
 */

import { Circuit } from '../model.js';
import { prepareSimulation } from './simulate.js';
import { dbfsSpectrum, inBand, lineAmplitude, outputSpectrum, plotSpectrum, sineOnBin } from './spectrum.js';
import { dbfs } from './frequency.js';
import { lcm } from './shared.js';

/** The samples a segment of a spectrum can have, and how many it has when
 *  nothing says; a run is `SPECTRUM_AVERAGES` segments long (seven
 *  averages, the segments overlapping by half). */
export const SPECTRUM_SEGMENTS = Object.freeze([4096, 8192, 16384, 32768, 65536]);
export const SPECTRUM_SEGMENT = 8192;
export const SPECTRUM_AVERAGES = 4;

/** `sineOnBin` for `circuit`: exact with a tone source in it, which can be
 *  at the sine's own f/fs (a demodulator's). */
export const testSine = (circuit, frequency, segment) => sineOnBin(frequency, segment, { exact: [...circuit.components.values()].some((c) => c.type === 'tone') });

/** An SNDR over this (dB) is the arithmetic's rounding: the net has no noise. */
const NOISELESS_DB = 200;

/**
 * The spectra of any nets, `nets` (signal keys), from one run of `options`
 * at `amplitude` dBFS: `{ spectra, fullScale, frequency }`. Each spectrum is
 * `{ key, points: [{ f, db }], measured }`, its points in dBFS, and `measured`
 * its SNDR, ENOB, and noise (dBFS) between `edges`, or up to half its rate
 * without them: null with no sine to measure against. `noiseless` is there
 * for a net with nothing but the sine. A slower net is read at its own samples,
 * a continuous one at the sampler's. The points are averaged for an axis of
 * `scale` 'linear' or 'log'. Else `{ error }` or `{ overloaded }`.
 */
export function simulatedSpectra({ circuit, options, amplitude, segment, nets, edges: band = [], scale = 'log' }) {
  const edges = band.map((f) => f * (options.clock || 1));
  try {
    const drawing = Circuit.fromJSON(circuit);
    // Each net in the ticks (no output: its rate does not set the window's).
    const all = { ...options, output: '', segment };
    const probe = prepareSimulation(drawing, all);
    if (!probe.ok) return { error: probe.error };
    const picked = nets.map((key) => probe.signals.findIndex((s) => s.key === key)).filter((i) => i >= 0);
    // The slowest net has its segments too, and each net's samples start with the window's.
    const slowest = picked.reduce((l, i) => lcm(l, probe.signals[i].ticks || 1), 1);
    const samples = SPECTRUM_AVERAGES * segment * slowest;
    const sim = prepareSimulation(drawing, { ...all, samples, warmup: samples / 4 });
    if (!sim.ok) return { error: sim.error };
    const run = sim.run(sim.toneInput?.amplitudeDb ?? amplitude, { nets: picked });
    if (run.overloaded) return { overloaded: true, fullScale: sim.fullScale, frequency: sim.frequency };
    const spectra = picked.map((i) => {
      const { key, ticks = 1 } = sim.signals[i];
      const own = ticks > 1 ? run.records[i].filter((_, n) => n % ticks === 0) : run.records[i];
      const raw = outputSpectrum(own, { segment, decimation: ticks });
      const points = plotSpectrum({ ...raw, points: dbfsSpectrum(raw, sim.fullScale) }, sim.frequency, { scale });
      if (options.sine === false) return { key, points, measured: null };
      const measured = inBand(raw, sim.frequency, edges.length ? edges : [0.5 / ticks], { fullScale: sim.fullScale });
      const noiseless = !measured || measured.noiseDb < -NOISELESS_DB || measured.sndr > NOISELESS_DB;
      return { key, points, measured: noiseless ? null : measured, ...(noiseless ? { noiseless: true } : {}) };
    });
    return { spectra, fullScale: sim.fullScale, frequency: sim.frequency };
  } catch (error) {
    return { error: error.message };
  }
}

/** A spectrum over at least this many decades starts on a log axis. */
const LOG_DECADES = 4;

/** The frequency axis spectra in segments of `segment` samples start on:
 *  'linear', but 'log' over a wide range. */
export const spectrumScale = (segment) => (Math.log10(segment / 2) >= LOG_DECADES ? 'log' : 'linear');

/** Spectra as one plot: `traces` `[{ label, color, points }]` on f/fs in
 *  dBFS, with the band's `edges`, on an axis of `scale`. `clock` gives the period
 *  of a tick to a filter in hertz: its axis is in Hz. Null with nothing to draw. */
export function spectraPlot(traces, edges = [], scale = 'log', clock = null) {
  const drawn = traces.filter((trace) => trace.points.length > 1)
    .map((trace) => (clock ? { ...trace, points: trace.points.map((p) => ({ ...p, f: p.f / clock })) } : trace));
  if (!drawn.length) return null;
  const low = Math.floor(Math.log10(Math.min(...drawn.map((trace) => trace.points[0].f))) + 1e-9);
  return { kind: 'response', role: 'spectrum', axis: clock ? 'hz' : 'normalized', units: 'dBFS', ...(scale === 'linear' ? { xScale: 'linear' } : {}), range: { low, high: Math.log10(0.5 / (clock || 1)) }, ...(edges.length ? { band: edges } : {}), traces: drawn };
}

/** One run of `options` (prepareSimulation's) at `amplitude` dBFS, and its
 *  output's spectrum in segments of `segment`: `{ raw, quantizers, dithers,
 *  fullScale, frequency }`, or `{ error }`, or `{ overloaded }`. */
export function simulatedSpectrum({ circuit, options, amplitude, segment }) {
  try {
    const sim = prepareSimulation(Circuit.fromJSON(circuit), options);
    if (!sim.ok) return { error: sim.error };
    // A tone source as the input runs at its own amplitude.
    const run = sim.run(sim.toneInput?.amplitudeDb ?? amplitude, { record: true });
    if (run.overloaded || !run.samples) return { overloaded: !!run.overloaded, fullScale: sim.fullScale, frequency: sim.frequency };
    return { raw: outputSpectrum(run.samples, { segment, variance: 1 / 3, decimation: sim.decimation || 1 }), quantizers: run.quantizers, dithers: sim.dithers, fullScale: sim.fullScale, frequency: sim.frequency };
  } catch (error) {
    return { error: error.message };
  }
}

/** The signals a sweep's runs measure the peaks of (`{ key, name, role }`),
 *  without running: `[]` when the diagram does not simulate. */
export function simulationSignals({ circuit, options }) {
  try {
    const sim = prepareSimulation(circuit instanceof Circuit ? circuit : Circuit.fromJSON(circuit), options);
    return sim.ok ? sim.signals.map(({ key, name, role }) => ({ key, name, role })) : [];
  } catch {
    return [];
  }
}

/**
 * What a sweep measures of a net. `spectrum` ones come from the net's
 * spectrum: the SNDR and the noise in the band, and the tone (its amplitude
 * at the input frequency). The others come from its values over the
 * window's ticks: the peak (dBFS), and the mean, peak to peak, RMS,
 * standard deviation (in full scales) and variance (in full scales squared).
 */
export const SWEEP_METRICS = [
  { key: 'sndr', text: 'SNDR in band', unit: 'dB', spectrum: true },
  { key: 'noise', text: 'noise in band', unit: 'dBFS', spectrum: true },
  { key: 'tone', text: 'tone', unit: 'dBFS', spectrum: true },
  { key: 'peak', text: 'peak', unit: 'dBFS' },
  { key: 'mean', text: 'mean', unit: 'FS' },
  { key: 'pp', text: 'peak to peak', unit: 'FS' },
  { key: 'rms', text: 'RMS', unit: 'FS' },
  { key: 'std', text: 'standard deviation', unit: 'FS' },
  { key: 'variance', text: 'variance', unit: 'FS²' },
];
const SPECTRUM_METRICS = new Set(SWEEP_METRICS.filter((m) => m.spectrum).map((m) => m.key));

/** A measure's key: `<metric>:<net key>`, but the output's spectrum
 *  measures are `sndr`, `noise`, and `tone` (as sweeps before kept them). */
export const measureKey = (metric, net, output) => (SPECTRUM_METRICS.has(metric) && net === output ? metric : `${metric}:${net}`);

/** A measure's `{ metric, net }`: a key without a net is the `output`'s. */
export function measureParts(key, output) {
  const at = key.indexOf(':');
  return at < 0 ? { metric: key, net: output } : { metric: key.slice(0, at), net: key.slice(at + 1) };
}

/** A net's band measures from its `samples` (`decimation` ticks each):
 *  `{ sndr, noise }`, each null without `edges`. */
function bandMeasures(samples, sim, segment, edges) {
  const raw = outputSpectrum(samples, { segment, variance: 1 / 3, decimation: sim.decimation || 1 });
  const band = edges.length ? inBand(raw, sim.frequency, edges, { fullScale: sim.fullScale }) : null;
  return { sndr: band?.sndr ?? null, noise: band?.noiseDb ?? null };
}

/** The amplitude of `samples` (`decimation` ticks each) at f/fs `frequency` (in the ticks). */
function toneOf(samples, frequency, decimation) {
  let re = 0;
  let im = 0;
  for (let k = 0; k < samples.length; k++) {
    const phase = 2 * Math.PI * frequency * k * decimation;
    re += samples[k] * Math.cos(phase);
    im -= samples[k] * Math.sin(phase);
  }
  return lineAmplitude(Math.hypot(re, im), samples.length, frequency * decimation);
}

/** A net's measures from its `tally` (the run's stats), in full scales. */
function tallyMeasures(tally, fullScale) {
  const mean = tally.sum / tally.count;
  const variance = Math.max(0, tally.sumSquares / tally.count - mean * mean);
  return {
    mean: mean / fullScale,
    pp: (tally.max - tally.min) / fullScale,
    rms: Math.sqrt(tally.sumSquares / tally.count) / fullScale,
    std: Math.sqrt(variance) / fullScale,
    variance: variance / fullScale ** 2,
  };
}

/**
 * One point of a sweep: a run of `options` at `amplitude` dBFS, measured.
 * Returns `{ signals, fullScale, measures }`, `measures` by key
 * (measureKey): each metric of SWEEP_METRICS of each net, a number or null.
 * The spectrum ones are there for the output, and for the other nets
 * that `measures` (keys) ask them of. `{ overloaded }` when the loop ran
 * away, or `{ error }`.
 */
export function simulatedMeasures({ circuit, options, amplitude, segment, edges: band = [], measures: asked = [] }) {
  const edges = band.map((f) => f * (options.clock || 1));
  try {
    const sim = prepareSimulation(Circuit.fromJSON(circuit), options);
    if (!sim.ok) return { error: sim.error };
    const signals = sim.signals.map(({ key, name, role }) => ({ key, name, role }));
    const output = options.output;
    // The nets but the output that a spectrum measure is asked of.
    const spectral = new Set(asked.map((key) => measureParts(key, output)).filter(({ metric, net }) => SPECTRUM_METRICS.has(metric) && net !== output).map(({ net }) => net));
    const nets = sim.signals.map((s, i) => (spectral.has(s.key) ? i : -1)).filter((i) => i >= 0);
    // A tone source as the input runs at its own amplitude.
    const run = sim.run(sim.toneInput?.amplitudeDb ?? amplitude, { record: true, stats: true, nets });
    if (run.overloaded || !run.samples) return { overloaded: true, signals, fullScale: sim.fullScale };
    const db = (value) => dbfs(value, sim.fullScale, null);
    const decimation = sim.decimation || 1;
    const measures = { ...bandMeasures(run.samples, sim, segment, edges), tone: db(run.tone) };
    sim.signals.forEach((signal, i) => {
      const own = { peak: db(run.peaks[i]), ...tallyMeasures(run.stats[i], sim.fullScale) };
      const samples = run.records?.[i];
      if (samples) Object.assign(own, bandMeasures(samples, sim, segment, edges), { tone: db(toneOf(samples, sim.frequency, decimation)) });
      for (const [metric, value] of Object.entries(own)) measures[`${metric}:${signal.key}`] = value;
    });
    return { signals, fullScale: sim.fullScale, measures };
  } catch (error) {
    return { error: error.message };
  }
}

/**
 * A sweep plot's y axis and trace names. `measures` `[{ name, unit }]`
 * (TeX, the unit plain), `runs` `[{ notes, held }]`: each run's notes (TeX,
 * what it ran at that names it) and whether it is a held one. Measures of
 * one unit put it on the axis, dB and dBFS together as dB; one measure puts
 * its name there too, and its traces are named by their notes. Returns `{ y, labels }` (TeX),
 * `labels` a row of names per run.
 */
export function sweepLabels(measures, runs) {
  const unit = new Set(measures.map((m) => m.unit)).size === 1 ? measures[0]?.unit : null;
  const full = (m) => `${m.name}\\text{ (${m.unit})}`;
  const y = !unit ? (measures.every((m) => m.unit.startsWith('dB')) ? 'dB' : 'value') : measures.length === 1 ? full(measures[0]) : unit;
  const labels = runs.map(({ notes = [], held = false }) => measures.map((m) => {
    const head = unit && measures.length === 1 && notes.length ? [] : [unit ? m.name : full(m)];
    const label = [...head, ...notes].join(',\\ ');
    return held && !notes.length ? `${label}\\ \\text{(held)}` : label;
  }));
  return { y, labels };
}

/** The values a sweep runs: `points` from `from` to `to`, evenly spaced, or
 *  on `log` evenly in ratio (from and to of one sign, not zero). */
export function sweepValues(from, to, points, log = false) {
  const n = Math.max(2, Math.round(points));
  if (log && !(from * to > 0)) return [];
  return Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    return log ? Math.sign(from) * Math.exp(Math.log(Math.abs(from)) + t * (Math.log(Math.abs(to)) - Math.log(Math.abs(from)))) : from + t * (to - from);
  });
}
