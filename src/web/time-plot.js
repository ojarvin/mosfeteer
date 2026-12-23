/**
 * The time-domain plot: a signal-flow diagram's nets in time, one view of
 * the Plots window (plots-window.js) beside the responses, the locus, the
 * swing, and the loop gain. A sine of the amplitude (dBFS) and frequency
 * (f/fs) set here drives one source, the diagram runs at the coefficients'
 * numbers (core/analysis/simulate.js, the swing's simulation, dither
 * included), and the nets checked show as waveforms over the samples run --
 * a sampled net held through each period, a continuous one between samples
 * as well. The plot is the windows' one (plot-view.js), the plain wheel
 * zooming here: a flat right-drag zooms time alone, a tall one the values
 * alone.
 *
 * Annotate puts the waveforms on the drawing over the time in view (a
 * `wave` plot. It is drawn as step plots are; Update plots runs it again).
 *
 * The Spectrum view is this one with the same nets, stimulus, and colors,
 * in frequency: each net's spectrum in dBFS on f/fs, with its SNDR and its
 * noise in the band (core/analysis/spectrum-run.js `simulatedSpectra`, in a
 * worker thread).
 *
 * It runs again as the coefficients move and as its settings change, and
 * it is on screen. What it shows and how it drives the diagram are saved
 * with the design (`Circuit#windows.scope`).
 */

import { prepareSimulation } from '../core/analysis/simulate.js';
import { TRACE_COLORS, bandEdges, defaultSineSource, diagramSymbols, hasSignalFlow, isSineSource, signalFlowGraph, sineSourceText } from '../core/analysis/signal-flow.js';
import { SPECTRUM_SEGMENT, SPECTRUM_SEGMENTS, simulatedSpectra, spectraPlot, spectrumScale, testSine } from '../core/analysis/spectrum-run.js';
import { responseSpec } from '../core/plot-spec.js';
import { latestRunner } from './worker-thread.js';
import { blankFrequency, clockedSine, frequencyFieldText, frequencyShown, readsHertz, typedFraction, wholeCycles } from '../core/analysis/test-frequency.js';
import { refreshFrequencyFields } from './frequency-fields.js';
import { plotsBusy } from './plots-window.js';
import { thinSeries } from '../core/plot-scale.js';
import { texToMathML } from '../core/render.js';
import { controlPair, element as el } from './dom.js';
import { netPicker } from './net-picker.js';
import { editor } from './editor-state.js';
import { markSettingsChanged, onDocumentShown } from './main.js';
import { createPlotView } from './plot-view.js';
import { numberText } from '../core/number-text.js';

let api = null; // { flow(), resolved(), placePlot(), visible(), spectral() } from signal-flow-ui.js
let parts = null; // the section's elements
let timer = 0;
let last = null; // the last run shown: { sim, result, samples, amplitude, series }, or { spectra } (a plot)
const TIME_SAMPLES = [256, 1024, 4096, 16384];
const runner = latestRunner('spectra', simulatedSpectra); // the view's spectra
const updateRunner = latestRunner('spectra', simulatedSpectra); // those of Update plots
const colors = new Map(); // net key -> its color when shown

const state = () => editor.circuit.windows.scope || { nets: [] };

/** The source the sine drives, or '' for no sine: the one set (an empty
 *  setting is None), else the swing's input, else the diagram's own
 *  (defaultSineSource). */
function sineInput(settings, real) {
  if (settings.input === '') return '';
  return (real.find((s) => s.id === settings.input) || real.find((s) => s.id === api?.flow().swingInput) || defaultSineSource(real))?.id || '';
}

function save(change) {
  editor.circuit.windows.scope = { ...state(), ...change };
  markSettingsChanged();
  schedule();
}

/** The Input picker's tip, in each view that has one. */
export const SINE_INPUT_TITLE = 'Test sine into an input: set its amplitude and frequency here. Tone source: set them on the part.';

/** The sine's fields for the picked `input`: typed ones for a test sine;
 *  with a tone source its own numbers (`own`, when known), and with none
 *  nothing, both off. */
export function fillSineFields({ amplitude, frequency }, settings, input, own = null) {
  const tone = editor.circuit.components.get(input)?.type === 'tone';
  const off = tone || !input;
  amplitude.disabled = off;
  frequency.disabled = off;
  amplitude.value = tone && own ? numberText(own.amplitude, 4) : off ? '' : settings.amplitude || '';
  frequency.value = tone && own ? frequencyFieldText(editor.circuit, own.frequency) : off ? '' : settings.frequency || '';
  amplitude.title = tone ? `Set on ${input}: double-click it on the drawing` : 'The amplitude of the test sine in dB of full scale';
  frequency.title = tone ? `Set on ${input}: double-click it on the drawing` : 'The frequency of the test sine: f/fs, for example 1/256, or hertz without a sampler, for example 1.5M. 0 is for DC. If empty, it is in the signal band.';
}

/** The view's element: its stimulus, the plot, the nets, and Annotate. */
export function timeSection() {
  const plot = createPlotView({ fill: true, wheel: 'always', className: 'time-plot' });
  const input = el('select', { class: 'time-input', 'aria-label': 'The input signal', title: SINE_INPUT_TITLE, onchange: (ev) => save({ input: ev.target.value }) });
  const amplitude = el('input', { type: 'text', class: 'time-field', 'aria-label': 'Sine amplitude, dBFS', placeholder: '-6', title: 'The sine\'s amplitude in dB of full scale', onchange: (ev) => save({ amplitude: ev.target.value.trim() }) });
  const frequency = el('input', { type: 'text', class: 'time-field', 'data-frequency': 'test', 'aria-label': 'Sine frequency, f/fs', title: 'Test tone, f/fs', onchange: (ev) => save({ frequency: ev.target.value.trim() }) });
  const samples = el('select', { class: 'time-samples', 'aria-label': 'Samples to run', onchange: (ev) => save({ [api.spectral() ? 'segment' : 'samples']: Number(ev.target.value) }) });
  const scale = el('select', { class: 'time-scale', 'aria-label': 'Frequency axis', title: 'The scale of the frequency axis', onchange: (ev) => save({ scale: ev.target.value }) },
    [['linear', 'Linear'], ['log', 'Log']].map(([value, text]) => el('option', { value, text })));
  const scaleRow = controlPair('Scale', scale);
  const status = el('p', { class: 'field-hint time-status', 'aria-live': 'polite' });
  const nets = el('div', { class: 'time-nets' });
  const measures = el('div', { class: 'time-measures', 'aria-live': 'polite', hidden: true });
  const annotateButton = el('button', { type: 'button', class: 'time-annotate', text: 'Annotate', title: 'Put the plot on the drawing', disabled: true, onclick: () => annotate() });
  const node = el('div', { class: 'signal-flow-time', hidden: true }, [
    el('div', { class: 'signal-flow-swing-controls time-controls' }, [
      controlPair('Input', input),
      controlPair('Amplitude', amplitude, 'dBFS'),
      controlPair('Frequency', frequency, 'f/fs'),
      controlPair('Samples', samples),
      scaleRow,
    ]),
    plot.el,
    nets,
    measures,
    el('div', { class: 'time-actions' }, [status, annotateButton]),
  ]);
  parts = { el: node, plot, input, amplitude, frequency, samples, scale, scaleRow, status, nets, measures, annotate: annotateButton };
  return node;
}

/** The controls from the design's settings, and the diagram's sources and nets. */
function fill(sim, clock = 1) {
  const settings = state();
  const { sources } = signalFlowGraph(editor.circuit);
  const real = sources.filter(isSineSource);
  parts.input.replaceChildren(el('option', { value: '', text: 'None' }), ...real.map((s) => el('option', { value: s.id, text: sineSourceText(s) })));
  parts.input.value = sineInput(settings, real);
  fillSineFields(parts, settings, parts.input.value, sim?.toneInput ? { amplitude: sim.toneInput.amplitudeDb, frequency: sim.frequency / clock } : null);
  refreshFrequencyFields(parts.el, diagramValues());
  const spectral = api.spectral();
  const choices = spectral ? SPECTRUM_SEGMENTS : TIME_SAMPLES;
  parts.samples.replaceChildren(...choices.map((n) => el('option', { value: String(n), text: `${n}` })));
  parts.samples.value = String(spectral ? segmentOf(settings) : settings.samples || 1024);
  parts.scaleRow.hidden = !spectral;
  parts.scale.value = scaleOf(settings);
  parts.samples.title = spectral ? 'Samples per FFT segment; the run is four segments' : '';
  if (!sim) { parts.nets.replaceChildren(); return; }
  const shown = new Set(shownKeys(sim));
  const items = sim.signals.map((signal) => ({
    key: signal.key, label: signal.name, color: colors.get(signal.key), checked: shown.has(signal.key),
    title: signal.domain === 's' ? 'continuous' : 'sampled',
  }));
  parts.nets.replaceChildren(netPicker(items, (key, on) => {
    const keys = new Set(shownKeys(sim));
    if (on) keys.add(key);
    else keys.delete(key);
    save({ nets: sim.signals.map((s) => s.key).filter((k) => keys.has(k)), chosen: true });
  }));
}

/** The samples a segment of the spectra. */
const segmentOf = (settings) => (SPECTRUM_SEGMENTS.includes(settings.segment) ? settings.segment : SPECTRUM_SEGMENT);

/** The frequency axis of the spectra: the one picked, else by their range. */
const scaleOf = (settings) => settings.scale || spectrumScale(segmentOf(settings));

/** The frequency the sine is set to, 0 a constant input; blank or no number, in the band. */
function setFrequency(settings) {
  const typed = String(settings.frequency ?? '').trim() ? typedFraction(settings.frequency) : NaN;
  return typed >= 0 && Number.isFinite(typed) ? typed : blankFrequency(editor.circuit, diagramValues());
}

/** Each coefficient of the diagram with its number (1 until set). */
function diagramValues() {
  const numbers = api.resolved();
  return Object.fromEntries(diagramSymbols(editor.circuit).map((name) => [name, numbers[name] ?? 1]));
}

/** The amplitude set, dBFS (-6 when blank or no number). */
const setAmplitude = (settings) => (settings.amplitude && Number.isFinite(Number(settings.amplitude)) ? Number(settings.amplitude) : -6);

/** Each net of `keys` a color of its own, kept from the last run. */
function colorNets(keys) {
  const used = new Set();
  for (const key of keys) {
    let color = colors.get(key);
    if (!color || used.has(color)) color = TRACE_COLORS.find((c) => !used.has(c)) || TRACE_COLORS[0];
    colors.set(key, color);
    used.add(color);
  }
}

/** The nets to show: those picked (none, if all were unchecked), else the
 *  output and the quantizers' inputs. */
function shownKeys(sim) {
  const saved = state().nets.filter((key) => sim.signals.some((s) => s.key === key));
  if (state().chosen || saved.length) return saved;
  return sim.signals.filter((s) => s.role === 'output' || s.role === 'quantizer-input' || s.key === api?.flow().output).map((s) => s.key);
}

function schedule() {
  clearTimeout(timer);
  plotsBusy.set('time', !!api?.visible());
  if (!api?.visible()) return;
  timer = setTimeout(runTime, 60);
}

/**
 * The diagram run as the time-domain plot is set: `{ sim, result, samples,
 * amplitude, series }` for the nets `keys` (the ones it shows by default),
 * or `{ error }`. Needs no window: Update plots runs it for an annotated
 * waveform.
 */
function simulateTime(keys = null) {
  const settings = state();
  if (!hasSignalFlow(editor.circuit)) return { error: 'The time-domain plot shows a signal-flow diagram\'s nets: draw one (H(s), H(z), sums, gains, quantizers).', quiet: true };
  const values = diagramValues();
  const { sources } = signalFlowGraph(editor.circuit);
  const real = sources.filter(isSineSource);
  const input = sineInput(settings, real);
  const samples = settings.samples || 1024;
  const sine = clockedSine(editor.circuit, setFrequency(settings), values, wholeCycles(samples));
  const sim = prepareSimulation(editor.circuit, {
    values, sources: api.flow().sources, input, ...(input ? {} : { sine: false }), output: api.flow().output, ...sine, samples, warmup: Math.min(samples, 1024),
  });
  if (!sim.ok) return { error: sim.error };
  const shown = keys || shownKeys(sim);
  colorNets(shown);
  const indices = shown.map((key) => sim.signals.findIndex((s) => s.key === key)).filter((i) => i >= 0);
  // A tone source as the input runs at its own amplitude.
  const amplitude = sim.toneInput ? sim.toneInput.amplitudeDb : setAmplitude(settings);
  const result = sim.run(amplitude, { waves: indices });
  // A filter in hertz is drawn over seconds, the rest over samples.
  const tick = readsHertz(editor.circuit) ? sine.clock : null;
  const series = (result.waves || []).map((wave) => {
    const signal = sim.signals[wave.index];
    return {
      label: signal.name,
      color: colors.get(signal.key),
      role: 'curve',
      stairs: !wave.continuous,
      points: wave.t.map((t, i) => [t * (tick || 1), Number.isFinite(wave.v[i]) ? wave.v[i] : null]),
    };
  });
  return { sim, result, samples, amplitude, series, input, clock: sine.clock, tick };
}

/** Run the diagram and draw what it gives (the view on screen); the busy
 *  dots go after it has. */
export function runTime() {
  if (api?.visible() && api.spectral()) { drawSpectra(); return; }
  runner.drop();
  try { drawTime(); } finally { plotsBusy.set('time', false); }
}

const say = (text, error = false) => { parts.status.textContent = text; parts.status.classList.toggle('analysis-error', error); };

/** What drives the diagram, and where it is set: the picked `input`, and the
 *  tone sources that add their own sines beside it. */
function stimulus(input, amplitude, frequency) {
  const real = signalFlowGraph(editor.circuit).sources.filter(isSineSource);
  const source = real.find((s) => s.id === input);
  const tones = real.filter((s) => s.tone && s !== source).map((s) => s.id);
  const at = `${numberText(amplitude, 4)} dBFS at ${frequencyShown(editor.circuit, frequency)}`;
  const beside = tones.length ? ` ${tones.join(', ')} also ${tones.length > 1 ? 'add their' : 'adds its'} own sine.` : '';
  if (source?.tone) return `The tone source ${source.id} drives the diagram: ${at}. To change it, double-click ${source.id}.${beside}`;
  if (source) return `${sineSourceText(source)}: ${at}.${beside}`;
  if (tones.length) return `No input: ${tones.join(', ')} and the other sources of the diagram drive it.`;
  return real.length ? 'No input: only the dither and constant sources drive the diagram.' : 'Nothing drives the diagram. Put an input port or a tone source on the drawing.';
}

/** Nothing to draw, and why. */
function sayNone({ error, quiet = false }) {
  parts.plot.set(null);
  parts.measures.hidden = true;
  parts.annotate.disabled = true;
  last = null;
  say(error, !quiet);
}

/**
 * What the spectra of the nets `keys` (the ones it shows by default) are
 * simulated from: `{ sim, keys, request }`, `request` as
 * `simulatedSpectra` takes it, for an axis of `scale`, or `{ error }`.
 */
function spectraRequest(keys = null, scale = scaleOf(state())) {
  const settings = state();
  if (!hasSignalFlow(editor.circuit)) return { error: 'The spectrum shows the nets of a signal-flow diagram: draw one (H(s), H(z), sums, gains, quantizers).', quiet: true };
  const values = diagramValues();
  const real = signalFlowGraph(editor.circuit).sources.filter(isSineSource);
  const input = sineInput(settings, real);
  const segment = segmentOf(settings);
  const options = {
    values, sources: api.flow().sources, input, ...(input ? {} : { sine: false }), output: api.flow().output,
    ...clockedSine(editor.circuit, setFrequency(settings), values, (f) => testSine(editor.circuit, f, segment)), samples: segment, segment,
  };
  const sim = prepareSimulation(editor.circuit, options);
  if (!sim.ok) return { error: sim.error };
  const nets = keys || shownKeys(sim);
  colorNets(nets);
  return {
    sim, keys: nets,
    request: { circuit: editor.circuit.toJSON(), options, amplitude: sim.toneInput?.amplitudeDb ?? setAmplitude(settings), segment, nets, scale, edges: bandEdges(editor.circuit.analysisValues.band) },
  };
}

/** A run's spectra as a plot, each net in its color. */
function spectraPlotOf({ sim, request }, result) {
  const traces = result.spectra.map(({ key, points }) => ({ label: sim.signals.find((s) => s.key === key).name, color: colors.get(key), points }));
  return spectraPlot(traces, request.edges, request.scale, readsHertz(editor.circuit) ? request.options.clock : null);
}

/** The spectra of the nets shown: the controls now, the plot when its run
 *  ends, the one before it on screen until then. */
function drawSpectra() {
  const run = spectraRequest();
  if (run.error) {
    runner.drop();
    plotsBusy.set('time', false);
    fill(null);
    sayNone(run);
    return;
  }
  fill(run.sim, run.request.options.clock);
  if (!last?.spectra) { parts.plot.set(null); parts.measures.hidden = true; parts.annotate.disabled = true; say(''); }
  plotsBusy.set('time', true);
  runner.ask(run.request, (result) => {
    plotsBusy.set('time', false);
    if (!parts || !api.visible() || !api.spectral()) return;
    showSpectra(run, result);
  });
}

function showSpectra(run, result) {
  const { request, sim } = run;
  const sine = !!request.options.input;
  if (result.error) { sayNone(result); return; }
  if (result.overloaded) { sayNone({ error: `The loop ran away at ${numberText(request.amplitude, 4)} dBFS: it has no spectrum.` }); return; }
  const plot = spectraPlotOf(run, result);
  last = plot ? { spectra: plot } : null;
  parts.plot.set(plot ? responseSpec(plot) : null);
  parts.annotate.disabled = !plot;
  // Each net's numbers, by its color.
  const measures = sine ? result.spectra.map(({ key, measured, noiseless }) => {
    const sndr = measured && measured.sndr !== null ? `SNDR ${measured.sndr.toFixed(1)} dB (ENOB ${measured.enob.toFixed(1)}), ` : '';
    const text = noiseless ? 'no noise' : `${sndr}noise ${measured.noiseDb.toFixed(1)} dBFS`;
    const name = el('span');
    name.innerHTML = texToMathML(sim.signals.find((s) => s.key === key).name);
    return el('div', { class: 'time-measure' }, [
      el('span', { class: 'net-pick-swatch', style: `background:${colors.get(key)}` }),
      name,
      el('span', { text }),
    ]);
  }) : [];
  parts.measures.replaceChildren(...measures);
  parts.measures.hidden = !measures.length;
  const averaged = `averages of ${request.segment} samples`;
  const driven = stimulus(request.options.input, request.amplitude, result.frequency / request.options.clock);
  if (!sine) { say(`${driven} For the SNDR, pick an Input. The spectra are ${averaged}.`); return; }
  const over = request.edges.length ? 'in the signal band' : `up to ${readsHertz(editor.circuit) ? frequencyShown(editor.circuit, 0.5 / request.options.clock) : 'half the sample rate'}`;
  say(`${driven} SNDR and noise ${over}; ${averaged}.`);
}

function drawTime() {
  if (!parts || !api?.visible()) return;
  const run = simulateTime();
  if (run.error) {
    fill(null);
    sayNone(run);
    return;
  }
  const { sim, result, samples, amplitude, series, input, clock, tick } = run;
  fill(sim, clock);
  last = run;
  parts.measures.hidden = true;
  parts.plot.set({
    key: tick ? 'time:s' : 'time',
    title: 'Waveforms',
    x: { scale: 'linear', label: tick ? 't (s)' : 'n (t/T_{s})', range: [0, Math.max(1, samples - 1) * (tick || 1)] },
    y: { scale: 'linear', label: 'value', include: [0] },
    series,
    vlines: [],
    hlines: [{ y: 0, role: 'zero' }, ...(sim.fullScale ? [{ y: sim.fullScale, role: 'band' }, { y: -sim.fullScale, role: 'band' }] : [])],
  });
  parts.annotate.disabled = !series.length;
  const cycles = sim.frequency * samples;
  const settle = `after ${Math.min(samples, 1024)} to settle`;
  const length = `${input ? `${Math.round(cycles)} cycles in ` : ''}${samples} samples, ${settle}`;
  say(`${result.overloaded ? 'The loop ran away: shown up to there. ' : ''}${stimulus(input, amplitude, sim.frequency / clock)} ${length}; full scale ±${sim.fullScale}.`, result.overloaded);
}

/** Waveforms as a plot annotation keeps them: over `range` (in samples, or seconds with `unit` 't'),
 *  each thinned to what a drawing shows. */
function wavePlot(series, range, unit) {
  const [low, high] = range;
  const traces = series.map((s) => {
    const inside = s.points.filter(([t, v]) => t >= low && t <= high && v !== null);
    const thin = thinSeries(inside, low, high, 900);
    return { label: s.label, color: s.color, ...(s.stairs ? { stairs: true } : {}), points: thin.map(([t, y]) => ({ t, y })) };
  }).filter((trace) => trace.points.length > 1);
  return traces.length ? { kind: 'wave', unit, range: { low, high }, traces } : null;
}

/** The waveforms shown, over the time in view, or the spectra, onto the drawing. */
function annotate() {
  if (last?.spectra && api.placePlot) {
    const { spectra } = last;
    api.placePlot(spectra, spectra.traces.map((t) => ({ label: t.label, color: t.color })), { view: parts.plot.zoom() });
    return;
  }
  if (!last?.series?.length || !api.placePlot) return;
  const range = parts.plot.xRange() || [0, (last.samples - 1) * (last.tick || 1)];
  const plot = wavePlot(last.series, range, last.tick ? 't' : 'n');
  if (!plot) return;
  api.placePlot(plot, plot.traces.map((t) => ({ label: t.label, color: t.color })), { view: parts.plot.zoom() });
}

/** An annotated waveform at the numbers now (Update plots): its nets by
 *  name, its time span kept; null when a net is gone or it does not run. */
export function timePlotUpdate(plot) {
  if (!api) return null;
  const probe = simulateTime([]);
  if (probe.error) return null;
  const keys = plot.traces.map((trace) => probe.sim.signals.find((s) => s.name === trace.label)?.key);
  if (keys.some((key) => !key)) return null;
  plot.traces.forEach((trace, i) => colors.set(keys[i], trace.color));
  const run = simulateTime(keys);
  if (run.error) return null;
  const next = wavePlot(run.series, [plot.range.low, plot.range.high], run.tick ? 't' : 'n');
  return next ? { plot: next, shown: next.traces.map((t) => ({ label: t.label, color: t.color })) } : null;
}

/** Annotated spectra at the numbers now (Update plots), their nets by name:
 *  `{ plot, shown }`, or `{ error }`. */
export async function spectraPlotUpdate(plot) {
  if (!api) return { error: 'the diagram does not simulate' };
  const probe = spectraRequest([]);
  if (probe.error) return { error: probe.error };
  const keys = plot.traces.map((trace) => probe.sim.signals.find((s) => s.name === trace.label)?.key);
  if (keys.some((key) => !key)) return { error: 'its nets are no longer in the diagram' };
  plot.traces.forEach((trace, i) => colors.set(keys[i], trace.color));
  // On the axis it was annotated with.
  const run = spectraRequest(keys, plot.xScale || 'log');
  const result = await new Promise((resolve) => { updateRunner.ask(run.request, resolve); });
  if (result.error) return { error: result.error };
  if (result.overloaded) return { error: 'the loop runs away' };
  const next = spectraPlotOf(run, result);
  return next ? { plot: next, shown: next.traces.map((t) => ({ label: t.label, color: t.color })) } : { error: 'there is no spectrum to draw' };
}

/** The coefficients, the diagram, or its settings moved: run again. */
export function timeChanged() {
  schedule();
}

/** `deps`: signal-flow-ui.js's `{ flow(), resolved(), placePlot(plot,
 *  shown), visible(), spectral() }`. */
export function installTimePlot(deps) {
  api = deps;
  onDocumentShown(() => {
    colors.clear();
    runner.drop();
    parts?.plot.set(null);
    last = null;
    schedule();
  });
}
