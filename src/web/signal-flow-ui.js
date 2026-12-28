/**
 * The analysis window's signal-flow mode (core/analysis/signal-flow.js): for a
 * block diagram rather than a circuit. A switch at the top of the window
 * chooses the mode -- a drawing of signal-flow parts and no devices opens in
 * it -- and this mode has its own fields, results, and actions, so the
 * small-signal form is untouched by it.
 *
 * The user picks the output signal and sets each source -- an input port or
 * any wire nothing drives -- to input, zero, or a constant. Derive shows each
 * input's transfer function to the output and its poles and zeros. The plots
 * are in a window of their own (plots-window.js), a view per tab: numeric
 * results go onto one graph of magnitude, phase, or step responses, a color
 * per trace. They stay across derives so responses can be compared; then the root
 * locus, the swing, the loop gain (offered only for a diagram with feedback),
 * and the nets in time (time-plot.js). Annotate graph puts a graph on the
 * drawing with its legend, Annotate equations the equations, and Annotate
 * coefficients the coefficients' numbers as a table.
 */

import { scrolled } from './scroll-edges.js';
import { showInRow, syncSheets } from './floating-window.js';
import { dbfs, powerDb } from '../core/analysis/frequency.js';
import { poleGrows } from '../core/analysis/tolerance.js';
import { MUTED_TRACE_COLOR, TRACE_COLORS, ditherSymbols, outputChoices, aliasRejection, analyzeSignalFlow, bandEdges, bandSqnr, complexText, defaultSineSource, diagramSymbols, hasSignalFlow, isSignalInput, isSineSource, loopBreakSignals, sineSourceMarkup, loopGain, loopMargins, responseCurve, transferTex, numericRootsOf, responsePlot, resultSymbols, noiseBandwidth, noiseGain, rootPairs, sampledEquation, signalFlowGraph, withCoefficients } from '../core/analysis/signal-flow.js';
import { symbolText } from '../core/analysis/present.js';
import { linkMakesCycle, parseCoefficientLink, parseCoefficientNumber, parseCoefficientVectors, resolveCoefficients } from '../core/analysis/coefficient-links.js';
import { PER_DECADE, indexE24 } from './e-series.js';
import { locusSpec, plotSpec, responseSpec, stepSpec, swingSpec } from '../core/plot-spec.js';
import { createPlotView, linkPlots } from './plot-view.js';
import { arriving } from './motion.js';
import { installTimePlot, runTime, timeChanged, spectraPlotUpdate, timePlotUpdate, timeSection } from './time-plot.js';
import { installPlotsWindow, offerPlots, plotsBusy, plotsShown, setPlotsMode, showPlots } from './plots-window.js';
import { stepPlot } from '../core/analysis/step.js';
import { locusPlot, locusSteps, rootLocus } from '../core/analysis/locus.js';
import { dbfsOffset, dbfsSpectrum, inBand, plotSpectrum } from '../core/analysis/spectrum.js';
import { limitableBlocks, prepareSimulation, sweepAmplitudes } from '../core/analysis/simulate.js';
import { parseLabelRuns } from '../core/model.js';
import { replaceDataPlotTraces, writePlot as writeCorePlot } from '../core/data-plot.js';
import { texToMathML } from '../core/render.js';
import { chooseFigure, plotKey } from '../core/figures.js';
import { signalFlowTable } from '../core/analysis/annotation-tables.js';
import { annotateMathFigure, writeMathFigure } from './figure-annotate.js';
import { registerAnnotations, setAnnotationMode } from './annotate-menu.js';
import { editor } from './editor-state.js';
import { analysisDialog } from './elements.js';
import { labelsCorner } from '../core/label-column.js';
import { alignLabelColumn, commit, markSettingsChanged, onDocumentShown, onSettingsChange, render, revisionCurrent, selectedLabels, setLabelSelection, setSelection } from './main.js';
import { logLine } from './status-bar-ui.js';
import { buttonIcon } from './icons.js';
import { optimizeSection, refreshOptimizeNumbers, renderOptimize, resetOptimize } from './optimize-ui.js';
import { blankFrequency, clockedSine, frequencyShown, frequencyUnit, typedFraction, wholeCycles } from '../core/analysis/test-frequency.js';
import { limitText, normalizeLimits } from '../core/analysis/circuit-limits.js';
import { refreshFrequencyFields } from './frequency-fields.js';
import { fractionText } from '../core/analysis/rounding.js';
import { normalizeBand } from '../core/analysis/optimize-setup.js';
import { controlPair, element as el, mathSpan, onFieldCommit } from './dom.js';
import { nameOption, nameSelect } from './name-field.js';
import { afterPress } from './press.js';
import { netPicker } from './net-picker.js';
import { analyzeInThread, deriving, readDrawing, readingCurrent, stopDerive } from './analysis-busy.js';
import { latestRunner } from './worker-thread.js';
import { differing, differingNames, freeTraceColor, heldName, heldNumber, heldTraces, holdButton, holdKey, liveName, traceLegendRow } from './trace-hold.js';
import { installSweepPlot, progressText, showSweep, sweepPlotPoints, sweepPlotProblem, sweepPlotUpdate, sweepSection } from './sweep-plot.js';
import { openRunWindow } from './optimize-window.js';
import { SPECTRUM_AVERAGES, SPECTRUM_SEGMENT, SPECTRUM_SEGMENTS, simulatedSpectrum, testSine } from '../core/analysis/spectrum-run.js';
import { numberText, siText } from '../core/number-text.js';
import { valueRow } from './value-row.js';
import { inputText } from './touch-bar.js';
import { compareNames } from '../core/compare-names.js';

// Devices the small-signal analysis models: a drawing with any opens in it.
const CIRCUIT_TYPES = /^(nmos|pmos|nmosb|pmosb|npn|pnp|resistor|capacitor|inductor|current_source|voltage_source|vccs|vcvs|impedance|opamp|opamp_diff|opamp_diff_cmfb|gm|gm_cmfb|diode)$/;

let mode = null; // 'circuit' | 'signal-flow' | a registered mode; chosen per opening unless switched
let chosenThisSession = false;
// The mode's settings. The document keeps them so it reopens as it was left:
// the output, each source's mode (source id -> 'input' | 'zero' |
// { constant }), and the swing's source and frequency.
// A design with none of its own keeps none until one of them is changed
// (joinDesign): the form's defaults are held aside, so a look at a design
// never makes it unsaved.
const noFlow = () => ({ output: '', sources: {}, swingInput: '', swingFrequency: '' });
let heldFlow = noFlow(); // the open design's settings, not yet its own
let formDefaults = JSON.stringify(heldFlow); // those, as the form filled them (fillForm)
const flow = () => editor.circuit.analysisValues.flow || heldFlow;
/** The settings held aside go into the design when one is not the default. */
function joinDesign() {
  if (editor.circuit.analysisValues.flow || JSON.stringify(heldFlow) === formDefaults) return;
  editor.circuit.analysisValues.flow = heldFlow;
  heldFlow = JSON.parse(formDefaults);
}
let latest = null;
// The graph's traces. They stay across derives: { id, label (TeX), color, value, variable, on }.
// A held one (`held: { values, base, key }`) is a copy worked out at the
// numbers it was held at; it stays when the sliders move the live one.
let traces = [];
// Held traces and spectra are saved with the design (trace-hold.js): a
// held spectrum is its record, { key, kind: 'spectrum', points, values,
// amplitude, color, on }; a held trace is made from its record as the trace
// it was held from comes back. The traces drawn, each held one named by
// the numbers it was held at.
const { holds, holdsChanged: saveHeld, label: traceLabel, shown: shownTraces, restore: restoreHolds } = heldTraces('signal-flow', {
  traces: () => traces, heldLabel, liveLabel, heldFrom, isOf: (record, trace) => [trace.id, trace.derivedId].includes(record.of), skip: (record) => record.kind === 'spectrum',
});
const heldSpectraList = () => holds().filter((record) => record.kind === 'spectrum');
/** The held records changed (a hold, a removal, a box ticked): saved. */
const holdsChanged = (records = holds()) => saveHeld(records);
// Whether the live simulated spectrum is drawn (its legend row's box): hidden, it still runs.
let liveSpectrumOn = true;
// Numbers for the symbols in the results (a_1, k), 1 until set: the graph and
// the numeric poles and zeros use them. Kept in the document, so a drawing
// opens with the numbers it was left at.
const coefficients = () => editor.circuit.analysisValues.coefficients;
// Linked coefficients (c_1 = b_1) and each coefficient's number through them.
const links = () => (editor.circuit.analysisValues.links ||= {});
// Each symbol the diagram reads has a number: one never set shows 1 on its
// slider, so it is 1 here too (a fresh diagram simulates and optimizes as shown).
let symbolDefaults = { circuit: null, revision: -1, limits: null, values: {} };
function defaultCoefficients() {
  const limits = editor.circuit.analysisValues.flow?.limits;
  if (symbolDefaults.circuit !== editor.circuit || symbolDefaults.revision !== editor.modelRevision || symbolDefaults.limits !== limits) {
    symbolDefaults = { circuit: editor.circuit, revision: editor.modelRevision, limits, values: Object.fromEntries(diagramSymbols(editor.circuit).map((name) => [name, 1])) };
  }
  return symbolDefaults.values;
}
const resolved = () => resolveCoefficients({ ...defaultCoefficients(), ...coefficients() }, links());
// Coefficients written as fractions m/n (rounded, or typed so): their text.
const fractions = () => (editor.circuit.analysisValues.fractions ||= {});
/** A coefficient as written: its fraction, else its number. */
const coefficientText = (name, value) => fractions()[name] || String(value);
let modeBar = null;
let section = null;
let plots = null; // the Plots window's content (plots-window.js)
let actions = null; // this mode's buttons, in the window's own footer
let derivedReading = null; // readDrawing's, for the result shown


// The window's plots (plot-view.js). They stay across redraws so a zoomed view
// stays zoomed when the numbers change.
const plotViews = {};
function plotView(name) {
  if (!plotViews[name]) {
    // Wider window, taller plot; the loop's phase a shorter band under its magnitude.
    plotViews[name] = createPlotView(name === 'loop-phase' ? { height: 150, aspect: 0.38 } : { aspect: 0.6 });
    if (name === 'loop-phase') linkPlots(plotView('loop-magnitude'), plotViews[name]);
  }
  return plotViews[name];
}

/** A graph's spec; a response redraws its curves for a zoomed range
 *  (`detailed(range)` returns the plot sampled there). */
function graphSpec(plot, detailed = null) {
  if (plot.kind === 'step') return stepSpec(plot);
  const spec = responseSpec(plot);
  if (detailed) spec.refine = (range) => { const close = detailed(range); return close ? responseSpec(close).series : null; };
  return spec;
}

function circuitParts() {
  return [...editor.circuit.components.values()].filter((component) => CIRCUIT_TYPES.test(component.type)).length;
}

// Modes of their own beside these two, each from its module
// (switched-cap-ui.js): { mode, label, hint, title, section, actions,
// suggested(circuit), shown(), restored() (an undo changed the settings) }.
const extraModes = [];

/** A mode's Derive: its footer button (`className`), and Enter in a field
 *  of its `section` (never submitting the circuit form). `refill()` runs
 *  when the pointer comes back to the section after the drawing changed. A
 *  change to the settings alone came from the section: it needs no refill. A
 *  touch comes back with a press, and the press ends first. */
export function modeDerive(section, { className, derive, refill }) {
  section.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter' || ev.target.tagName === 'BUTTON') return;
    ev.preventDefault();
    derive();
  });
  let filled = null;
  let filledCircuit = null;
  const update = () => {
    const current = filledCircuit === editor.circuit && revisionCurrent(filled);
    filled = editor.modelRevision;
    filledCircuit = editor.circuit;
    if (!current) refill();
  };
  section.addEventListener('pointerenter', () => afterPress(update));
  return el('button', { type: 'button', class: `primary-action ${className}`, 'data-icon': 'check', text: 'Derive', title: 'Derive (Enter)', onclick: derive });
}

/** Each button's icon (`data-icon`), before its text. */
function addButtonIcons(buttons) {
  for (const button of buttons) if (button.dataset.icon && !button.querySelector('.button-icon')) button.prepend(buttonIcon(button.dataset.icon));
}

/** Add a mode to the window: its button on the mode bar, its section after
 *  the others, its buttons in the footer. */
export function registerAnalysisMode(spec) {
  extraModes.push(spec);
  modeBar.append(el('button', { type: 'button', 'data-mode': spec.mode, text: spec.label, title: spec.hint, onclick: () => setMode(spec.mode, { user: true }) }));
  const after = extraModes.length > 1 ? extraModes.at(-2).section : section;
  after.after(spec.section);
  addButtonIcons(spec.actions);
  document.getElementById('analysis-submit')?.before(...spec.actions);
  setMode(mode || 'circuit');
}

/** The mode a drawing opens in: a registered mode's when it suits the
 *  drawing (an SC circuit), signal flow when it has signal-flow parts and no
 *  devices, else the circuit's. */
function suggestedMode() {
  const fitting = extraModes.find((spec) => spec.suggested?.(editor.circuit));
  if (fitting) return fitting.mode;
  return hasSignalFlow(editor.circuit) && !circuitParts() ? 'signal-flow' : 'circuit';
}

function circuitChildren() {
  const scroll = analysisDialog.querySelector('.analysis-scroll');
  const own = new Set([modeBar, section, ...extraModes.map((spec) => spec.section)]);
  return [...scroll.children].filter((child) => !own.has(child));
}

function setMode(next, { user = false } = {}) {
  const other = mode && mode !== next; // it starts at its top
  mode = next;
  if (user) chosenThisSession = true;
  const flow = mode === 'signal-flow';
  const extra = extraModes.find((spec) => spec.mode === mode) || null;
  const circuit = !flow && !extra;
  for (const child of circuitChildren()) child.classList.toggle('analysis-mode-hidden', !circuit);
  // One footer: Plots, each mode's, then the circuit's buttons there, or
  // this mode's.
  document.getElementById('analysis-submit')?.classList.toggle('analysis-mode-hidden', !circuit);
  for (const button of actions) button.classList.toggle('analysis-mode-hidden', !flow);
  section.hidden = !flow;
  for (const spec of extraModes) {
    spec.section.hidden = spec !== extra;
    for (const button of spec.actions) button.classList.toggle('analysis-mode-hidden', spec !== extra);
  }
  for (const button of modeBar.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  // On a phone, the bar is one row that is wider than the window.
  showInRow(modeBar, modeBar.querySelector('[aria-pressed="true"]'));
  const title = document.getElementById('analysis-dialog-title');
  if (title) title.textContent = extra ? extra.title : flow ? 'Signal-flow analysis' : 'Small-signal analysis';
  syncSheets(); // the tab of the window has its title
  setPlotsMode(extra ? extra.mode : flow ? 'signal-flow' : 'circuit');
  if (flow) {
    fillForm();
    renderPlots();
  }
  if (extra) extra.shown();
  if (other) {
    const scroll = analysisDialog.querySelector('.analysis-scroll');
    scroll.scrollTop = 0;
    scrolled(scroll);
  }
}

// ----- the form -------------------------------------------------------------------------

/**
 * Each way between continuous time (s) and sampled time (z) the diagram
 * offers. They fold under the intro: what the sampler is (no hold), what makes
 * a DAC (any H(s) block reading a sampled signal, its H(s) the pulse), the
 * presets, and that nothing is converted by a transform.
 */
function domainsGuide() {
  const line = (parts) => {
    const p = el('p', { class: 'field-hint' });
    for (const part of parts) {
      if (typeof part === 'string') p.append(part);
      else {
        // In the run of the text; a pulse (a fraction) on a line of its own.
        p.append(mathSpan(part.tex, 'signal-flow-guide-math', part.display));
      }
    }
    return p;
  };
  const tex = (value) => ({ tex: value });
  const shown = (value) => ({ tex: value, display: true });
  return el('details', { class: 'signal-flow-paste-box signal-flow-guide' }, [
    el('summary', { text: 'Filters in s, filters in z, and both' }),
    el('div', { class: 'signal-flow-guide-head', text: 'What you can draw' }),
    line(['Only H(s) blocks: a continuous filter. Its frequencies are in hertz, with coefficients in rad/s.']),
    line(['Only H(z) blocks: a sampled filter. Its frequencies are fractions of the sample rate, f/fₛ.']),
    line(['Both, for example a continuous-time delta-sigma modulator: connect them with a sampler and a DAC. The frequencies are f/fₛ.']),
    line(['Each view in the Plots window operates for all three. For s in units of 1/Tₛ without a sampler, click f/fs above the graph.']),
    el('div', { class: 'signal-flow-guide-head', text: 's to z: the sampler, only' }),
    line(['An ideal sampler reads the signal just before each ', tex('t = nT'), ' and passes on ', tex('x[n]'), '. It has no hold and no anti-aliasing (not a sample-and-hold or ZOH). Its value is the period ', tex('T'), '; put an H(s) block before it to filter.']),
    el('div', { class: 'signal-flow-guide-head', text: 'z to s: any H(s) block reading a sampled signal is a DAC' }),
    line(['Each sample enters as an impulse ', tex('x[n]\\,\\delta(t - nT)'), ', so the H(s) is the DAC pulse. Presets:']),
    line(['DAC (NRZ), which holds the value for one period:', shown('\\frac{1 - e^{-sT}}{s}')]),
    line(['DAC (RZ), which holds the value for half a period:', shown('\\frac{1 - e^{-sT/2}}{s}')]),
    line(['Type any other pulse into an H(s) block. With excess loop delay (or a delay block before the DAC):', shown('e^{-sT_d}\\,\\frac{1 - e^{-sT}}{s}')]),
    line(['A hold into an integrator, in one block:', shown('\\frac{1 - e^{-sT}}{s^2}')]),
    line(['A sample-and-hold is a sampler, then an NRZ DAC.']),
    el('div', { class: 'signal-flow-guide-head', text: 'No transform is applied' }),
    line(['A continuous path from a DAC to a sampler is sampled exactly (its pulse response at each ', tex('t = nT'), '), with no bilinear, matched-z, or other approximation. To design in z, draw ', tex('H(z)'), ' blocks; ', tex('z^{-1}'), ' is the Delay z^-1 preset.']),
  ]);
}

function fillForm() {
  const { sources, issues } = signalFlowGraph(editor.circuit);
  const output = section.querySelector('#signal-flow-output');
  // The likeliest output first (a port's, a sampled one with a sampler), an
  // unnamed wire shown with the pin driving it.
  const names = outputChoices(editor.circuit);
  output.replaceChildren(...names.map(({ key, label }) => nameOption(key, label)));
  if (names.some(({ key }) => key === flow().output)) output.value = flow().output;
  // A first default is no edit; replacing a saved output (its signal gone) is.
  if (flow().output !== output.value) {
    const had = flow().output;
    flow().output = output.value;
    if (had && editor.circuit.analysisValues.flow) markSettingsChanged();
  }

  const table = section.querySelector('.signal-flow-sources');
  table.replaceChildren();
  if (!sources.length) table.append(el('p', { class: 'field-hint', text: 'There are no sources. Put an input port or a tone source on the drawing.' }));
  // Each source starts as an input: each gets its own transfer function
  // (superposition holds the others at zero for it).
  for (const source of sources) {
    // A constant part holds its own value: there is nothing to set.
    if (source.constant !== undefined) continue;
    // A dither or tone source beside an input is an aggressor, not the
    // signal: zero unless set to input. The diagram's one tone source, with
    // no input port, is its input.
    const value = flow().sources[source.id] ?? (source.dither && defaultSineSource(sources) !== source ? 'zero' : 'input');
    flow().sources[source.id] = value;
    const kind = typeof value === 'object' ? 'constant' : value;
    const select = el('select', { 'aria-label': `${source.name}: input, zero, or constant` }, [
      el('option', { value: 'input', text: 'Input' }), el('option', { value: 'zero', text: 'Zero' }), el('option', { value: 'constant', text: 'Constant' }),
    ]);
    select.value = kind;
    const constant = el('input', { type: 'text', class: 'signal-flow-constant', placeholder: 'a or 0.5', 'aria-label': `${source.name} constant`, value: typeof value === 'object' ? value.constant : '' });
    constant.hidden = kind !== 'constant';
    const save = () => {
      constant.hidden = select.value !== 'constant';
      flow().sources[source.id] = select.value === 'constant' ? { constant: constant.value.trim() || '1' } : select.value;
      markSettingsChanged();
    };
    select.addEventListener('change', save);
    onFieldCommit(constant, save);
    const name = el('span', { class: 'signal-flow-source-name', text: source.name });
    // A quantizer's error source: E_{QZ1}, as math.
    if (source.quantizer) { name.innerHTML = texToMathML(source.name); name.title = `The quantization error of ${source.id}. Its linear model is a gain of 1 plus this error.`; }
    if (source.dither) { name.innerHTML = texToMathML(source.name); name.title = source.tone ? `${source.id}'s tone: as an input here; the simulations draw its sine` : `${source.id}'s dither: as an input here; the simulations draw its numbers`; }
    table.append(el('div', { class: 'signal-flow-source' }, [name, select, constant]));
  }
  if (!editor.circuit.analysisValues.flow) formDefaults = JSON.stringify(heldFlow);
  const problems = section.querySelector('.signal-flow-issues');
  problems.replaceChildren(...issues.map((issue) => el('p', { class: 'analysis-error', text: issue.message })));
  problems.hidden = !issues.length;
  section.querySelector('.signal-flow-stale').hidden = !latest || readingCurrent(derivedReading);
  section.querySelector('.signal-flow-band-host').replaceChildren(bandControls());
  fillSwingSources(sources);
  // The gains drawn after the last fill have their sliders too.
  renderCoefficients();
  renderLimits();
  renderOptimize();
  timeChanged();
}

/**
 * The results belong to the document they were derived in: another one
 * shown (onDocumentShown; not an undo, which keeps the windows' state)
 * starts with none -- no traces, results, locus, loop, spectrum, swing, or
 * optimizer results. Traces of two diagrams are often named alike
 * (OUT/E_QZ1), so another's kept is drawn at this one's numbers.
 */
function clearResults() {
  for (const view of Object.values(plotViews)) view.set(null);
  traces = [];
  liveSpectrumOn = true;
  latest = null;
  locus = null;
  loop = null;
  spectrum = null;
  swingRun++; // a sweep still running stops
  clearTimeout(swingTimer); // and one waiting for the sliders to settle
  locusRun++;
  spectrumRunner.drop(); // and a spectrum waiting to run
  spectrumSettled();
  for (const key of ['swing', 'spectrum']) plotsBusy.set(key, false);
  swing = null;
  swingOld = false;
  swingShown = null;
  swingProblem = null;
  for (const name of ['swing', 'locus']) {
    const status = plots.querySelector(`.signal-flow-${name}-status`);
    status.textContent = '';
    status.classList.remove('analysis-error');
  }
  resetOptimize();
  renderSwing();
  renderLocus();
  renderCoefficients({ force: true });
  renderResults();
  renderPlots();
}

// ----- root locus: the poles as one coefficient sweeps ----------------------------------

let locus = null; // { plot, entryIndex, name }
let locusRun = 0;

function locusSection() {
  return el('div', { class: 'signal-flow-locus', hidden: true }, [
    el('p', { class: 'field-hint signal-flow-locus-empty', text: 'Derive first. The locus shows the poles of a result as one coefficient changes.' }),
    el('div', { class: 'signal-flow-swing-controls' }, [
      controlPair('Poles of', nameSelect(el('select', { class: 'signal-flow-locus-entry', 'aria-label': 'Result' }))),
      controlPair('Coefficient', nameSelect(el('select', { class: 'signal-flow-locus-name', 'aria-label': 'Coefficient to sweep', onchange: () => fillLocusRange() }))),
      controlPair('From', el('input', { type: 'text', class: 'signal-flow-locus-range signal-flow-locus-from', 'aria-label': 'Sweep from' })),
      controlPair('To', el('input', { type: 'text', class: 'signal-flow-locus-range signal-flow-locus-to', 'aria-label': 'Sweep to' })),
      controlPair('', el('button', { type: 'button', text: 'Sweep', onclick: () => runLocus() })),
    ]),
    el('p', { class: 'field-hint signal-flow-locus-status', 'aria-live': 'polite' }),
    el('div', { class: 'signal-flow-locus-plot' }),
  ]);
}

/** The results and coefficients to choose from, after each derive. */
function fillLocus() {
  const host = plots.querySelector('.signal-flow-locus');
  const ready = latest?.ok && latest.entries.length && currentSymbols().length;
  host.querySelector('.signal-flow-locus-empty').hidden = !!ready;
  for (const part of host.querySelectorAll('.signal-flow-swing-controls, .signal-flow-locus-status, .signal-flow-locus-plot')) part.hidden = !ready;
  if (!ready) return;
  const entrySelect = host.querySelector('.signal-flow-locus-entry');
  const previous = entrySelect.value;
  entrySelect.replaceChildren(...latest.entries.map((entry, i) => nameOption(String(i), entry.inputName, { before: 'from ' })));
  if ([...entrySelect.options].some((o) => o.value === previous)) entrySelect.value = previous;
  const nameSelect = host.querySelector('.signal-flow-locus-name');
  const name = nameSelect.value;
  nameSelect.replaceChildren(...currentSymbols().map((symbol) => nameOption(symbol, symbolText(symbol))));
  if (currentSymbols().includes(name)) nameSelect.value = name;
  else fillLocusRange();
}

/** A decade either side of the coefficient's number. */
function fillLocusRange() {
  const host = plots.querySelector('.signal-flow-locus');
  const name = host.querySelector('.signal-flow-locus-name').value;
  const value = resolved()[name] ?? 1;
  const base = value || 1;
  host.querySelector('.signal-flow-locus-from').value = numberText(base / 10);
  host.querySelector('.signal-flow-locus-to').value = numberText(base * 10);
}

/** Sweep, a few steps a frame, then draw. */
function runLocus() {
  const host = plots.querySelector('.signal-flow-locus');
  const status = host.querySelector('.signal-flow-locus-status');
  const entry = latest?.entries?.[Number(host.querySelector('.signal-flow-locus-entry').value)];
  const name = host.querySelector('.signal-flow-locus-name').value;
  const from = typedFraction(host.querySelector('.signal-flow-locus-from').value);
  const to = typedFraction(host.querySelector('.signal-flow-locus-to').value);
  const ks = locusSteps(from, to);
  if (!entry || !name || !ks.length || Math.sign(from) !== Math.sign(to)) {
    status.textContent = 'Pick a result, a coefficient, and a range of one sign.';
    return;
  }
  const evaluate = locusEvaluator(entry, name);
  const run = ++locusRun;
  let index = 0;
  const step = () => {
    if (run !== locusRun) return;
    const started = performance.now();
    while (index < ks.length && performance.now() - started < 30) evaluate(ks[index++]);
    if (index < ks.length) {
      status.textContent = `Sweeping ${name}... ${index} of ${ks.length}`;
      requestAnimationFrame(step);
      return;
    }
    const current = resolved()[name] ?? 1;
    const result = rootLocus(evaluate, { ks, current });
    if (!result) {
      status.textContent = 'This result has no numeric poles. The cause is a delay, or a continuous input through a sampler.';
      locus = null;
    } else {
      locus = { plot: { ...locusPlot(result, { parameter: symbolText(name), label: entry.label, color: TRACE_COLORS[0] }), source: name } };
      status.textContent = result.crossings.length
        ? `${result.crossings.map((c, i) => `${i ? 'then ' : ''}${c.becomes} at ${name} = ${numberText(c.k)}`).join(', ').replace(/^./, (m) => m.toUpperCase())}.`
        : `${unstableNow(result) ? 'Unstable' : 'Stable'} across the whole sweep, ${from} to ${to}.`;
    }
    renderLocus();
  };
  step();
}

/** A result at each value k of one coefficient (the rest at their numbers,
 *  what links to it following), cached. */
function locusEvaluator(entry, name) {
  const valuesAt = (k) => {
    const own = { ...coefficients(), [name]: k };
    const numbers = resolveCoefficients(own, Object.fromEntries(Object.entries(links()).filter(([key]) => key !== name)));
    const values = {};
    for (const symbol of resultSymbols(entry.value, latest.variable)) values[symbol] = numbers[symbol] ?? 1;
    return values;
  };
  const cache = new Map();
  return (k) => {
    if (!cache.has(k)) cache.set(k, withCoefficients(entry.value, valuesAt(k)));
    return cache.get(k);
  };
}

/** The whole locus immediately (updating a plot on the drawing). */
function computeLocus(entry, name, from, to) {
  const ks = locusSteps(from, to);
  if (!ks.length) return null;
  return rootLocus(locusEvaluator(entry, name), { ks, current: resolved()[name] ?? 1 });
}

const unstableNow = (result) => result.steps[0].poles.some((p) => poleGrows(p, result.variable));

function renderLocus() {
  const host = plots.querySelector('.signal-flow-locus-plot');
  host.replaceChildren();
  if (!locus?.plot) return;
  const view = plotView('locus');
  host.append(view.el);
  view.set(locusSpec(locus.plot));
  host.append(el('div', { class: 'signal-flow-graph-actions' }, [
    el('button', { type: 'button', text: 'Annotate', title: 'Put the locus on the drawing', onclick: () => placePlot(locus.plot, [{ label: locus.plot.label, color: locus.plot.color }]) }),
  ]));
}

// ----- loop gain: T at a broken signal --------------------------------------------------

let loop = null; // { key, result }

function loopSection() {
  return el('div', { class: 'signal-flow-loop', hidden: true }, [
    el('div', { class: 'signal-flow-swing-controls' }, [
      controlPair('Break at', nameSelect(el('select', { class: 'signal-flow-loop-signal', 'aria-label': 'Signal to break the loop at', onchange: (ev) => { flow().loopAt = ev.target.value; markSettingsChanged(); loop = null; renderLoop(); } }))),
    ]),
    el('p', { class: 'field-hint', text: 'Put 1 into the break, with all sources at zero. T is minus the signal that comes back. The NTF of a quantizer is then 1/(1 + T).' }),
    el('div', { class: 'signal-flow-loop-body' }),
  ]);
}

/** The signals a loop can be broken at (signal-flow.js loopBreakSignals). */
const loopSignals = () => loopBreakSignals(editor.circuit);

function renderLoop() {
  const host = plots.querySelector('.signal-flow-loop');
  const select = host.querySelector('.signal-flow-loop-signal');
  const body = host.querySelector('.signal-flow-loop-body');
  const candidates = loopSignals();
  select.replaceChildren(...candidates.map((s) => nameOption(s.key, s.display)));
  if (candidates.some((s) => s.key === flow().loopAt)) select.value = flow().loopAt;
  body.replaceChildren();
  if (!candidates.length) { body.append(el('p', { class: 'field-hint', text: 'There is no loop to break. No signal comes from a part.' })); return; }
  const key = select.value;
  if (!loop || loop.key !== key || loop.circuit !== editor.circuit || loop.revision !== editor.modelRevision) {
    loop = { key, circuit: editor.circuit, revision: editor.modelRevision, result: loopGain(editor.circuit, { breakAt: key, values: diagramValues() }) };
  }
  const data = loopData(key, loop.result);
  const result = loop.result;
  if (!result.ok) { body.append(el('p', { class: 'analysis-error', text: result.error })); return; }
  body.append(mathRow(data.symbolic ? 'Loop gain' : 'Loop gain, at the coefficients above', data.equation));
  if (!data.t) { body.append(el('p', { class: 'field-hint', text: 'This loop gain has no numbers to plot.' })); return; }
  const { margins } = data;
  const unit = { normalized: 'f/fs', hz: 'f' }[data.curve?.axis] || 'ω';
  const number = (v) => (data.curve?.axis === 'hz' ? siText(v, 'Hz') : numberText(v));
  const summary = !margins?.crossover
    ? 'No crossover: |T| never passes 1 in this range.'
    : `Crossover at ${unit} = ${number(margins.crossover)}: phase margin ${margins.phaseMargin.toFixed(1)}°${margins.gainMargin !== null ? `, gain margin ${margins.gainMargin.toFixed(1)} dB` : ''}.`;
  body.append(el('p', { class: `field-hint${margins?.phaseMargin !== null && margins?.phaseMargin < 0 ? ' analysis-error' : ''}`, text: summary }));
  const detailed = (quantity, extra) => (range) => {
    const close = responsePlot([data.trace], data.result.variable, { sAxis: sAxisSetting(), quantity, detail: range });
    return close && { ...close, ...extra };
  };
  if (data.magnitude) {
    const view = plotView('loop-magnitude');
    body.append(view.el);
    view.set(graphSpec(data.annotated, detailed('magnitude', { markers: data.markers, role: 'loop' })));
  }
  if (data.phase) {
    const markers = data.markers.map((m) => ({ f: m.f, label: '' }));
    const view = plotView('loop-phase');
    body.append(view.el);
    view.set(graphSpec({ ...data.phase, role: 'loop', markers }, detailed('phase', { role: 'loop', markers })));
  }
  body.append(el('div', { class: 'signal-flow-graph-actions' }, [
    el('button', { type: 'button', text: 'Annotate', title: 'Put the magnitude of the loop gain on the drawing, with the crossover and the margin', disabled: !data.magnitude, onclick: () => placePlot(data.annotated, data.shown, { view: plotViews['loop-magnitude']?.zoom() }) }),
  ]));
}

/**
 * The loop gain at signal `key` at the coefficients' numbers: its equation,
 * T, its curve and margins, its magnitude and phase plots, and the plot to
 * annotate (remembering its signal). Null when the loop does not solve.
 */
function loopData(key, result) {
  if (!key) return null;
  result ||= loopGain(editor.circuit, { breakAt: key, values: diagramValues() });
  if (!result.ok) return null;
  const t = result.value?.kind === 'sampled' ? result.value.at(valuesFor(result.value, result.variable)) : numeric(result.value, result.variable);
  const symbolic = result.value?.kind !== 'sampled';
  const equation = `T(${result.variable}) = ${transferTex(symbolic ? result.value : t, result.variable, symbolic ? {} : { digits: 4 })}`;
  if (!t) return { result, symbolic, equation, t: null };
  const curve = responseCurve(t, result.variable, { sAxis: result.variable === 'z' ? 'normalized' : sAxisSetting() });
  const margins = loopMargins(curve);
  const markers = margins?.crossover ? [{ f: margins.crossover, label: `PM ${margins.phaseMargin.toFixed(0)}°` }] : [];
  const trace = { label: 'T', color: TRACE_COLORS[0], value: t, variable: result.variable };
  const magnitude = responsePlot([trace], result.variable, { sAxis: sAxisSetting() });
  const phase = responsePlot([trace], result.variable, { sAxis: sAxisSetting(), quantity: 'phase' });
  return {
    result, symbolic, equation, t, curve, margins, markers, magnitude, phase, trace,
    annotated: magnitude ? { ...magnitude, markers, role: 'loop', source: key } : null,
    shown: [{ label: `T_{${String(result.signal).replace(/[{}]/g, '')}}`, color: TRACE_COLORS[0] }],
  };
}

// ----- swing: each net's peak against the input amplitude ------------------------------

// The last sweep: { signals, output, fullScale, frequency, points: [{ a, peaks, tone, overloaded }] }.
let swing = null;
let swingRun = 0; // a sweep in progress stops when a newer one starts
let swingShown = null; // keys of the nets on the plot
let swingTimer = 0;
let swingOld = false; // the sliders moved after the sweep, when the view was not shown
const swingColors = new Map();
const SWING_TONE = '\u0000tone';

function swingSection() {
  const source = el('select', { class: 'signal-flow-swing-source', 'aria-label': 'The input signal', onchange: (ev) => { flow().swingInput = ev.target.value; markSettingsChanged(); fillSwingSources(signalFlowGraph(editor.circuit).sources); } });
  const frequency = el('input', { type: 'text', class: 'signal-flow-swing-frequency signal-flow-test-frequency', value: '', 'data-frequency': 'test', 'aria-label': 'Sine frequency, f/fs', title: 'The frequency of the sine wave: f/fs, for example 1/256, or hertz without a sampler, for example 1.5M. The run has a whole number of cycles. If empty, it is in the signal band above.' });
  onFieldCommit(frequency, (text) => { flow().swingFrequency = text.trim(); markSettingsChanged(); });
  return el('div', { class: 'signal-flow-swing', hidden: true }, [
    el('p', { class: 'field-hint', text: 'This simulates a sine wave into one source, with the coefficients above. It rounds at each quantizer (Schreier levels, full scale N - 1). It plots the peak of each net as the amplitude increases to overload.' }),
    el('div', { class: 'signal-flow-swing-controls' }, [
      controlPair('Input', nameSelect(source)),
      controlPair('Frequency', frequency, 'f/fs'),
      controlPair('', el('button', { type: 'button', class: 'signal-flow-swing-run', text: 'Simulate', onclick: () => runSwing() })),
    ]),
    el('p', { class: 'field-hint signal-flow-swing-status', 'aria-live': 'polite' }),
    el('div', { class: 'signal-flow-swing-plot' }),
  ]);
}

function fillSwingSources(sources) {
  const select = plots.querySelector('.signal-flow-swing-source');
  if (!select) return;
  const real = sources.filter(isSineSource);
  select.replaceChildren(...real.map((s) => nameOption(s.id, sineSourceMarkup(s))));
  // A tone source is the input only when it is set.
  select.value = (real.find((s) => s.id === flow().swingInput) || real.find((s) => !s.tone) || real[0])?.id || '';
  // The document's frequency; blank, the band's own (shown as the placeholder).
  // A tone source's own sine has its own f/fs, and the spectrum its amplitude too.
  const own = !!real.find((s) => s.id === select.value)?.tone;
  plots.querySelector('.signal-flow-swing-frequency').value = flow().swingFrequency || '';
  plots.querySelector('.signal-flow-swing-frequency').disabled = own;
  for (const field of document.querySelectorAll('.signal-flow-spectrum .signal-flow-band-field')) field.disabled = own;
  refreshTestFrequencies();
}

/** Each coefficient of the diagram with its number (1 until set). */
function diagramValues() {
  const numbers = resolved();
  return Object.fromEntries(diagramSymbols(editor.circuit).map((name) => [name, numbers[name] ?? 1]));
}

/** A test's sine frequency (f/fs, or hertz for a filter with no sampler):
 *  the one typed, else what a blank field means (blankFrequency). */
function testFrequency(text) {
  const typed = typedFraction(text);
  return typed > 0 && Number.isFinite(typed) ? typed : blankFrequency(editor.circuit, diagramValues());
}

/** The test frequencies' placeholders: what a blank field runs at, from the band. */
function refreshTestFrequencies() {
  for (const root of [section, plots]) refreshFrequencyFields(root, diagramValues());
}

function swingFrequency() {
  return testFrequency(plots.querySelector('.signal-flow-swing-frequency').value.trim());
}

/** Sweep the amplitude, one run a frame, drawing as it goes; resolves
 *  when it is done (or overtaken by a newer sweep). */
function runSwing() {
  plotsBusy.set('swing', true);
  return new Promise((resolve) => sweepSwing(resolve));
}

/** The samples in each run of the sweep. */
const SWING_WINDOW = 4096;

// Why the last swing has no values (its simulation's error), or null.
let swingProblem = null;

function sweepSwing(done) {
  const status = plots.querySelector('.signal-flow-swing-status');
  // Before a Derive the source list is not filled yet: the swing needs none.
  if (!plots.querySelector('.signal-flow-swing-source').value) fillSwingSources(signalFlowGraph(editor.circuit).sources);
  const values = diagramValues();
  const sine = clockedSine(editor.circuit, swingFrequency(), values, wholeCycles(SWING_WINDOW));
  const sim = prepareSimulation(editor.circuit, {
    values,
    sources: flow().sources,
    input: plots.querySelector('.signal-flow-swing-source').value,
    output: flow().output,
    ...sine,
    samples: SWING_WINDOW,
  });
  const run = ++swingRun;
  swingOld = false;
  swingProblem = sim.ok ? null : sim.error;
  if (!sim.ok) {
    swing = null;
    status.textContent = sim.error;
    status.classList.add('analysis-error');
    renderSwing();
    plotsBusy.set('swing', false);
    done(null);
    return;
  }
  status.classList.remove('analysis-error');
  const amplitudes = sweepAmplitudes();
  swing = { signals: sim.signals, output: flow().output, fullScale: sim.fullScale, frequency: sim.frequency, points: [] };
  if (!swingShown) swingShown = new Set([...sim.signals.filter((s) => ['state', 'quantizer-input', 'output'].includes(s.role)).map((s) => s.key), SWING_TONE]);
  // Its coefficients get sliders, derived or not.
  renderCoefficients();
  let index = 0;
  const step = () => {
    if (run !== swingRun) { done(null); return; }
    const started = performance.now();
    // As many runs as fit in a frame's worth of time.
    while (index < amplitudes.length && performance.now() - started < 30) {
      const a = amplitudes[index++];
      const result = sim.run(a);
      swing.points.push({ a, ...result });
      // Past three overloaded runs in a row there is nothing more to see.
      if (swing.points.slice(-3).length === 3 && swing.points.slice(-3).every((p) => p.overloaded)) index = amplitudes.length;
    }
    // A loop that runs away even at the smallest input is unstable, not overloaded.
    const unstable = swing.points.length && swing.points.every((p) => p.overloaded);
    status.classList.toggle('analysis-error', !!unstable && index >= amplitudes.length);
    status.textContent = index < amplitudes.length
      ? `Simulating... ${swing.points.length} of ${amplitudes.length} amplitudes`
      : unstable
      ? `The loop runs away even at ${swing.points[0].a} dBFS: it is unstable at these coefficients, so there is no swing to plot. Derive and check its poles (a sampled loop needs them inside |z| = 1; the quantizer cannot hold a loop that is unstable already).`
      : `Full scale ${sim.fullScale}; sine at ${frequencyShown(editor.circuit, sim.frequency / sine.clock)}, ${Math.round(sim.frequency * SWING_WINDOW)} cycles in ${SWING_WINDOW} samples.${swing.points.find((p) => p.overloaded) ? ` Overloads from ${swing.points.find((p) => p.overloaded).a} dBFS.` : ''}`;
    renderSwing();
    if (index < amplitudes.length) requestAnimationFrame(step);
    else {
      plotsBusy.set('swing', false);
      done(swing);
    }
  };
  step();
}

/** The sliders moved: run the sweep again after they settle. When the view
 *  is not on the screen, the sweep waits until it is (renderPlots). */
function swingCoefficientsChanged() {
  if (!swing) return;
  clearTimeout(swingTimer);
  if (plotsShown() && graphView() === 'swing') swingTimer = setTimeout(runSwing, 350);
  else swingOld = true;
}

function swingTraces() {
  if (!swing) return [];
  const db = (peak) => dbfs(peak, swing.fullScale);
  const entries = swing.signals.filter((s) => s.role !== 'source').map((s, i) => ({ key: s.key, label: s.name, index: swing.signals.indexOf(s), order: i, stepped: !!s.quantized }));
  const traces = entries.map((entry, i) => ({
    key: entry.key,
    label: entry.label,
    ...(entry.stepped ? { stepped: true } : {}),
    color: TRACE_COLORS[i % TRACE_COLORS.length],
    points: swing.points.map((p) => ({ a: p.a, db: p.overloaded ? null : db(p.peaks[entry.index]) })),
  }));
  if (swing.points.some((p) => p.tone !== null && p.tone !== undefined)) {
    const output = swing.signals.find((s) => s.key === swing.output);
    traces.push({ key: SWING_TONE, tone: true, label: `\\text{tone at } ${output?.name || 'out'}`, color: TRACE_COLORS[traces.length % TRACE_COLORS.length], points: swing.points.map((p) => ({ a: p.a, db: p.overloaded ? null : db(p.tone) })) });
  }
  return traces;
}

function swingPlotOf(traces) {
  const amplitudes = swing.points.map((p) => p.a);
  return { kind: 'swing', range: { low: Math.min(...amplitudes, -60), high: Math.max(...amplitudes, 3) }, traces };
}

function renderSwing() {
  const host = plots.querySelector('.signal-flow-swing-plot');
  host.replaceChildren();
  if (!swing || swing.points.length < 2) return;
  const traces = swingTraces();
  // Each shown net keeps a color no other shown net has.
  const used = new Set();
  for (const trace of traces.filter((t) => swingShown.has(t.key))) {
    let color = swingColors.get(trace.key);
    if (!color || used.has(color)) color = TRACE_COLORS.find((c) => !used.has(c)) || trace.color;
    swingColors.set(trace.key, color);
    used.add(color);
  }
  for (const trace of traces) trace.color = swingColors.get(trace.key) || trace.color;
  const shown = traces.filter((t) => swingShown.has(t.key));
  const plot = swingPlotOf(shown.map((t) => ({ ...t, points: t.points.map((p) => ({ a: p.a, db: p.db ?? Infinity })) })));
  if (shown.length) {
    const view = plotView('swing');
    host.append(view.el);
    view.set(swingSpec(plot));
  }
  else host.append(el('p', { class: 'field-hint', text: 'Check a net below to plot it.' }));
  host.append(netPicker(traces.map((trace) => {
    const last = trace.points.filter((p) => p.db !== null).at(-1);
    return {
      key: trace.key, label: trace.label, color: trace.color, checked: swingShown.has(trace.key),
      title: last ? `peak ${numberText(10 ** (last.db / 20) * swing.fullScale)} at ${last.a} dBFS in` : '',
    };
  }), (key, on) => { if (on) swingShown.add(key); else swingShown.delete(key); renderSwing(); }));
  host.append(el('div', { class: 'signal-flow-graph-actions' }, [
    el('button', { type: 'button', text: 'Annotate', title: 'Put the plot on the drawing', disabled: !shown.length, onclick: () => placePlot(swingPlotOf(shown), shown, { view: plotViews.swing?.zoom() }) }),
  ]));
}

// ----- results --------------------------------------------------------------------------

/** A result's label, a signal's subscript markup (E_{QZ1}) drawn as one. */
function equationLabel(text) {
  const label = el('div', { class: 'analysis-equation-label' });
  for (const run of parseLabelRuns(text)) label.append(run.sub || run.super ? el(run.sub ? 'sub' : 'sup', { text: run.text }) : run.text);
  return label;
}

function mathRow(label, tex) {
  const value = el('div', { class: 'analysis-equation-value', 'aria-label': tex });
  value.innerHTML = texToMathML(tex);
  return el('div', { class: 'analysis-equation-row' }, [equationLabel(label), value]);
}

// ----- coefficients ---------------------------------------------------------------------

/** Each coefficient the diagram names, and any a result or trace still
 *  holds: the sliders show them all from the start, derived or not. */
function currentSymbols() {
  const names = new Set(diagramSymbols(editor.circuit));
  for (const trace of traces) for (const name of resultSymbols(trace.value, trace.variable)) names.add(name);
  if (latest?.ok) for (const entry of latest.entries) for (const name of resultSymbols(entry.value, latest.variable)) names.add(name);
  return [...names].sort(compareNames);
}

/** Each symbol of a result with its number (1 until set). */
function valuesFor(value, variable) {
  const values = {};
  const numbers = resolved();
  for (const name of resultSymbols(value, variable)) values[name] = numbers[name] ?? 1;
  return values;
}

/** A result with each symbol given its number. */
function numeric(value, variable) {
  return withCoefficients(value, valuesFor(value, variable));
}

let redrawFrame = 0;
/** Redraw what the coefficients feed, one time a frame when a slider moves. */
/** The settings came back from undo or redo: the form, the sliders, and
 *  the plots show them again (what was derived still holds). */
export function signalFlowSettingsRestored() {
  extraModes.find((spec) => spec.mode === mode)?.restored?.();
  if (!section || mode !== 'signal-flow') return;
  fillForm();
  renderCoefficients({ force: true });
  renderPlots();
  coefficientsChanged();
  coefficientsSettled();
}

function coefficientsChanged() {
  if (redrawFrame) return;
  redrawFrame = requestAnimationFrame(() => {
    redrawFrame = 0;
    markSettingsChanged();
    renderGraph();
    renderResults();
    refreshOptimizeNumbers();
    swingCoefficientsChanged();
    timeChanged();
    if (graphView() === 'loop') renderLoop();
  });
}

let settleTimer = 0;
/** The numbers settled (a slider let go, a value typed, numbers pasted):
 *  what simulates long -- the spectrum -- runs again, not on each tick. */
function coefficientsSettled() {
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => { if (flow().spectrum?.on) runSpectrum(); });
}

let shownSymbols = '';
let shownCircuit = null;
/** The coefficient rows; kept (a slider mid-drag with them) unless the
 *  names change or `force` (new numbers from elsewhere, a paste). */
function renderCoefficients({ force = false } = {}) {
  const host = section.querySelector('.signal-flow-coefficients');
  const names = currentSymbols();
  host.hidden = !names.length;
  const rows = host.querySelector('.signal-flow-coefficient-rows');
  if (!force && names.join('\n') === shownSymbols && shownCircuit === editor.circuit && rows.children.length) { refreshLinkedRows(); return; }
  shownSymbols = names.join('\n');
  shownCircuit = editor.circuit;
  rows.replaceChildren();
  for (const name of names) {
    const linked = Object.hasOwn(links(), name);
    const value = coefficients()[name] ?? 1;
    rows.append(valueRow({
      name,
      tex: symbolText(name),
      value,
      min: -3 * PER_DECADE,
      max: 3 * PER_DECADE,
      // The slider sets the size; a value typed negative keeps its sign.
      onValue: (size) => {
        const sign = (coefficients()[name] ?? 1) < 0 ? -1 : 1;
        coefficients()[name] = sign * size;
        delete fractions()[name];
        refreshLinkedRows();
        coefficientsChanged();
        return String(coefficients()[name]);
      },
      onSlide: (sliding) => { if (!sliding) coefficientsSettled(); },
      field: {
        text: linked ? `= ${links()[name]}` : coefficientText(name, value),
        title: 'Value, m/n, or = coefficient',
        // `= b_1` follows b_1; a number is the coefficient's own again.
        commit: (typed) => {
          const text = typed.trim();
          let size = null;
          if (text.startsWith('=')) {
            const link = parseCoefficientLink(text);
            if (linkMakesCycle(name, link.text, links())) throw new Error(`${name} follows itself`);
            links()[name] = link.text;
          } else {
            const number = parseCoefficientNumber(text);
            delete links()[name];
            coefficients()[name] = number.value;
            // A ratio (5/32, 2^-5) stays written as typed.
            if (number.text) fractions()[name] = number.text;
            else delete fractions()[name];
            size = number.value;
          }
          refreshLinkedRows();
          coefficientsChanged();
          coefficientsSettled();
          return size;
        },
      },
    }));
  }
  refreshLinkedRows();
}

/** Paste coefficient vectors (the delta-sigma toolbox's a, b, c, g) into the sliders. */
function pasteCoefficients() {
  const area = el('textarea', { class: 'signal-flow-paste', rows: '4', spellcheck: 'false', placeholder: 'a = [0.0444 0.2843 0.7894 1.25]\nb = [0.0444 0.2843 0.7894 1.25 1]\nc = [1 1 1 1]\ng = [0.0039 0.0034]', 'aria-label': 'Coefficients to paste' });
  const apply = () => {
    const { values, vectors } = parseCoefficientVectors(area.value, currentSymbols());
    const names = Object.keys(values);
    if (!names.length) { logLine('The pasted text has no name = value lines, for example a = [0.1 0.2] or g = 0.004.', 'error'); return; }
    for (const name of names) {
      coefficients()[name] = values[name];
      delete links()[name];
      delete fractions()[name];
    }
    const summary = [...Object.entries(vectors).map(([v, n]) => `${v}_1..${v}_${n}`), ...names.filter((n) => !Object.keys(vectors).some((v) => n.startsWith(`${v}_`)))];
    logLine(`set ${summary.join(', ')}`);
    renderCoefficients({ force: true });
    coefficientsChanged();
    coefficientsSettled();
  };
  return el('details', { class: 'signal-flow-paste-box' }, [
    el('summary', { text: 'Paste coefficients (delta-sigma toolbox)' }),
    area,
    el('p', { class: 'field-hint', text: 'Write one name = numbers on each line. A vector sets a_1, a_2, and so on. You can paste MATLAB output as it is. Give the gains of the diagram the same names, for example a_1, b_1, c_1, g_1.' }),
    el('div', { class: 'signal-flow-graph-actions' }, [el('button', { type: 'button', text: 'Apply', onclick: apply })]),
  ]);
}

/** Linked rows show the number they follow: the slider at it, disabled,
 *  and the link with its number on hover. */
function refreshLinkedRows() {
  const numbers = resolved();
  for (const row of section.querySelectorAll('.signal-flow-coefficient')) {
    const name = row.dataset.name;
    const linked = Object.hasOwn(links(), name);
    const slider = row.querySelector('input[type=range]');
    row.classList.toggle('linked', linked);
    slider.disabled = linked;
    if (!linked) { slider.title = ''; continue; }
    const value = numbers[name] ?? 1;
    if (value) slider.value = String(indexE24(Math.abs(value)));
    slider.title = `${name} = ${links()[name]} = ${numberText(value)}`;
  }
}

// ----- the graph ------------------------------------------------------------------------

// The axis s results plot on: ω in the coefficients' units, or f/fs with s
// in units of 1/Ts (saved with the document). A z result puts each trace on f/fs.
const sAxisSetting = () => editor.circuit.analysisValues.sAxis || 'omega';
// What the graph shows (saved with the document): magnitude, phase, or the step response.
const graphView = () => flow().graphView || 'magnitude';
// Over a simulated spectrum a curve predicts it: solved with each
// quantizer at the gain the simulation measured (a two-level one's is set
// by the loop), where that solve has the same output and input.
const spectrumShown = () => !!spectrum?.points?.length;
const measuredValue = (trace) => (spectrumShown() && spectrum.linear?.ok && spectrum.linear.output.key === trace.output
  ? spectrum.linear.entries.find((entry) => entry.input === trace.input)?.value : null);
// With a simulated spectrum, one plot in its dBFS: the spectrum, each NTF
// as the noise it predicts (its error at the variance measured), each STF
// as where the tone can sit.
const dbfsOffsetOf = (trace) => {
  const fit = trace.noise && measuredValue(trace) ? spectrum.quantizers?.find((q) => q.refdes === trace.input) : null;
  const error = powerDb(fit?.errorVariance * 3, 0);
  return dbfsOffset(spectrum.raw, spectrum.fullScale, { noise: trace.noise, amplitude: spectrum.amplitude }) + error;
};

// A dither source's noise reaches the output by its own transfer function:
// over a spectrum, a quantizer's noise curve adds it, each term numbers
// already at the sliders and the gains measured.
const ditherNoise = (trace) => (trace.noise && measuredValue(trace) && spectrum.dither?.length
  ? spectrum.dither.map(({ value, variance, held }) => ({
    held,
    value: numeric(value, trace.variable),
    offset: dbfsOffset(spectrum.raw, spectrum.fullScale, { noise: true }) + powerDb(variance * 3),
  }))
  : []);

const graphPlot = (list, view = graphView(), detail = null) => {
  const shown = view === 'magnitude' && spectrumShown();
  // Held spectra behind the live one, when it is shown.
  const background = shown
    ? [...heldSpectraList().filter((held) => held.on !== false).map((held) => ({ label: heldLabel(held), color: held.color, points: held.points, hold: held.key })),
      ...(liveSpectrumOn ? [{ label: liveSpectrumLabel(), color: MUTED_TRACE_COLOR, points: spectrum.points }] : [])]
    : [];
  // A held trace is numbers already, and keeps the offset it was held at.
  const numbered = list.map((trace) => (trace.held
    ? { ...trace, label: heldLabel(trace) }
    : { ...trace, value: numeric(measuredValue(trace) ?? trace.value, trace.variable), addedNoise: ditherNoise(trace) }));
  if (view === 'step') return stepPlot(numbered);
  const dbfs = shown ? { offset: (trace) => (trace.held && Number.isFinite(trace.held.offset) ? trace.held.offset : dbfsOffsetOf(trace)) } : null;
  return responsePlot(numbered, 's', { sAxis: sAxisSetting(), band: editor.circuit.analysisValues.band, quantity: view, background, dbfs, detail, past: !!flow().past });
};

// ----- held traces ----------------------------------------------------------------------

/** A held trace's or spectrum's label: its own, then the numbers it was
 *  held at that differ from the sliders' now (`a_r = 0.01`), or "held"
 *  when none does. */
function heldLabel(held) {
  const numbers = resolved();
  const differ = differing(held.held?.values || held.values, (name) => numbers[name] ?? 1);
  const amplitude = held.amplitude !== undefined && spectrum && held.amplitude !== spectrum.amplitude ? [`${heldNumber(held.amplitude)}\\ \\text{dBFS}`] : [];
  return heldName(held.held?.base ?? '\\text{simulated output}', [...differ, ...amplitude]);
}

/** A live trace's name beside its held copies: its numbers now for the
 *  names theirs give. */
function liveLabel(trace) {
  const numbers = resolved();
  const current = (name) => numbers[name] ?? 1;
  return liveName(trace.label, traces.filter((t) => t.held?.of === trace.id).flatMap((t) => differingNames(t.held.values, current)), current);
}

/** The live spectrum's name beside the held ones, as a live trace's. */
function liveSpectrumLabel() {
  const numbers = resolved();
  const current = (name) => numbers[name] ?? 1;
  return liveName('\\text{simulated output}', heldSpectraList().filter((held) => held.on !== false).flatMap((held) => differingNames(held.values, current)), current);
}

const nextTraceColor = () => freeTraceColor(new Set([...traces, ...heldSpectraList()].map((item) => item.color)), traces.length + heldSpectraList().length);

/** Hold a trace: a copy at the numbers now, in a color of its own, that
 *  the sliders leave as it is. */
function holdTrace(trace) {
  const numbers = resolved();
  const values = Object.fromEntries(resultSymbols(trace.value, trace.variable).map((name) => [name, numbers[name] ?? 1]));
  const offset = spectrumShown() ? dbfsOffsetOf(trace) : undefined;
  const record = { key: holdKey(), of: trace.id, base: trace.label, color: nextTraceColor(), values, ...(offset !== undefined ? { offset } : {}) };
  holdsChanged([...holds(), record]);
  // Over a spectrum, at the gains it measured, as the live curve is drawn.
  traces.push({ ...heldFrom(record, trace, measuredValue(trace) ?? trace.value), addedNoise: ditherNoise(trace) });
  renderGraph();
}

/** A held trace from its record and the live trace it was held from, at
 *  the numbers held. */
function heldFrom(record, live, value = live.value) {
  return {
    ...live,
    id: `${live.id}\n${record.key}`,
    value: withCoefficients(value, record.values),
    color: record.color,
    on: record.on !== false,
    held: { values: record.values, base: record.base, key: record.key, of: live.id, ...(Number.isFinite(record.offset) ? { offset: record.offset } : {}) },
  };
}


/** Hold the simulated spectrum: a copy at the numbers now, drawn behind
 *  the live one. */
function holdSpectrum() {
  if (!spectrumShown()) return;
  holdsChanged([...holds(), { key: holdKey(), kind: 'spectrum', points: spectrum.points, values: diagramValues(), amplitude: spectrum.amplitude, color: nextTraceColor() }]);
  renderGraph();
}

// ----- the simulated output's spectrum, behind the curves --------------------------------

let spectrum = null; // { points (plotted), raw, frequency, amplitude } or { error }

const spectrumSegment = () => (SPECTRUM_SEGMENTS.includes(Number(flow().spectrum?.samples)) ? Number(flow().spectrum.samples) : SPECTRUM_SEGMENT);

/** The input's f/fs for the spectrum: as typed, 0 a constant input (DC);
 *  blank, inside the band. */
function spectrumFrequency(text) {
  return String(text ?? '').trim() && typedFraction(text) === 0 ? 0 : testFrequency(text);
}

/** The spectrum's simulation, a section of its own: on or off, its input,
 *  its length, and what it measured in band. */
function spectrumControls() {
  const settings = flow().spectrum || {};
  const check = el('input', { type: 'checkbox', 'aria-label': 'Simulated output spectrum' });
  check.checked = !!settings.on;
  const amplitude = el('input', { type: 'text', class: 'signal-flow-band-field', value: settings.amplitude ?? '-6', 'aria-label': 'Sine amplitude, dBFS' });
  const frequency = el('input', { type: 'text', class: 'signal-flow-band-field signal-flow-test-frequency signal-flow-spectrum-frequency', value: settings.frequency ?? '', 'data-frequency': 'test', 'aria-label': 'Sine frequency, f/fs', title: 'Input f/fs (1/256, 0.004; 0 for DC); blank: in the band' });
  const samples = el('select', { class: 'signal-flow-spectrum-samples', 'aria-label': 'Samples per segment', title: 'Samples per FFT segment; the run is four segments' },
    SPECTRUM_SEGMENTS.map((n) => el('option', { value: String(n), text: String(n) })));
  samples.value = String(spectrumSegment());
  const save = () => {
    flow().spectrum = {
      on: check.checked,
      amplitude: amplitude.value.trim() || '-6',
      ...(frequency.value.trim() ? { frequency: frequency.value.trim() } : {}),
      ...(Number(samples.value) !== SPECTRUM_SEGMENT ? { samples: Number(samples.value) } : {}),
    };
    markSettingsChanged();
    runSpectrum();
  };
  check.addEventListener('change', save);
  samples.addEventListener('change', save);
  onFieldCommit(amplitude, save);
  onFieldCommit(frequency, save);
  const fallback = testFrequency('');
  frequency.placeholder = `${numberText(fallback)}`;
  // The Swing view's source a tone: its own sine sets these.
  const input = plots?.querySelector('.signal-flow-swing-source')?.value || flow().swingInput;
  amplitude.disabled = frequency.disabled = !!signalFlowGraph(editor.circuit).sources.find((s) => s.id === input)?.tone;
  return el('fieldset', { class: 'analysis-approximations signal-flow-spectrum' }, [
    el('legend', { text: 'Simulation' }),
    el('div', { class: 'signal-flow-band' }, [
      el('label', { class: 'signal-flow-spectrum-toggle control-wide' }, [check, el('span', { text: 'Output spectrum' })]),
      controlPair('Amplitude', amplitude, 'dBFS'),
      controlPair('Frequency', frequency, 'f/fs'),
      controlPair('Samples', samples),
    ]),
    el('p', { class: 'field-hint signal-flow-spectrum-status', text: spectrumStatus() }),
  ]);
}

function spectrumStatus() {
  if (!spectrum) return '';
  if (spectrum.error) return spectrum.error;
  const measured = inBand(spectrum.raw, spectrum.frequency, bandEdges(editor.circuit.analysisValues.band), { fullScale: spectrum.fullScale });
  const decimation = spectrum.raw.decimation || 1;
  const averaged = `${spectrum.raw.averages} averages of ${spectrum.raw.n} samples${decimation > 1 ? ` at fₛ/${decimation}` : ''}`;
  const gains = (spectrum.quantizers || []).map((q) => `${q.refdes} gain ${numberText(q.gain)}`).join(', ');
  const curves = gains ? `; curves at ${gains}` : '';
  if (!measured) return `${averaged}; set a band for its SNDR${curves}`;
  const sndr = measured.sndr === null ? '' : `SNDR ${measured.sndr.toFixed(1)} dB (ENOB ${measured.enob.toFixed(1)}), `;
  return `In band: ${sndr}noise ${measured.noiseDb.toFixed(1)} dBFS; ${averaged}${curves}`;
}

const spectrumRunner = latestRunner('spectrum', simulatedSpectrum); // in a worker thread
let spectrumSettled = () => {}; // the end of the last runSpectrum

/** Simulate the spectrum in a worker thread, the windows free meanwhile;
 *  where none can start, in this one after the busy dots are on screen.
 *  The latest ask wins: a run still going for an older one is stopped.
 *  Resolves when the spectrum shown is that of the latest ask. */
function runSpectrum() {
  const settledBefore = spectrumSettled;
  const settled = new Promise((resolve) => { spectrumSettled = resolve; });
  settledBefore(settled);
  const settings = flow().spectrum || {};
  if (!settings.on || !hasQuantizer()) {
    spectrumRunner.drop();
    plotsBusy.set('spectrum', false);
    spectrum = null;
    renderGraph();
    spectrumSettled();
    return settled;
  }
  plotsBusy.set('spectrum', true);
  const request = spectrumRequest();
  const finish = (result) => {
    plotsBusy.set('spectrum', false);
    showSpectrum(request, result);
    spectrumSettled();
  };
  if (request.error) { spectrumRunner.drop(); finish(request); } else spectrumRunner.ask(request, finish);
  return settled;
}

/** What one spectrum run simulates, from the settings and the sliders:
 *  the diagram's JSON and prepareSimulation's options (spectrum-run.js
 *  `simulatedSpectrum`), or `{ error }`. */
function spectrumRequest() {
  const settings = flow().spectrum || {};
  const amplitude = Number(settings.amplitude ?? -6);
  if (!Number.isFinite(amplitude)) return { error: 'the amplitude is a number of dBFS' };
  const { sources } = signalFlowGraph(editor.circuit);
  const input = plots.querySelector('.signal-flow-swing-source')?.value || flow().swingInput || sources.find(isSignalInput)?.id || sources.find(isSineSource)?.id;
  // A whole number of cycles in each averaged segment, so the tone sits in its bins.
  const segment = spectrumSegment();
  const frequency = testSine(editor.circuit, spectrumFrequency(settings.frequency), segment);
  return {
    circuit: editor.circuit.toJSON(),
    options: { values: diagramValues(), sources: flow().sources, input, output: flow().output, frequency, samples: SPECTRUM_AVERAGES * segment, segment },
    amplitude,
    segment,
    numbers: resolved(),
  };
}

/** The gain that a run measured at each quantizer, by its name. */
const measuredGains = (quantizers) => Object.fromEntries(quantizers.map((q) => [q.refdes, Number(q.gain.toPrecision(6))]));

/** Each dither source's transfer function to the output at the gains a
 *  run measured, and the variance of its numbers: `[{ value, variance }]`.
 *  None when the linear model cannot take it as an input. */
function ditherResponses(request, { quantizers = [], dithers = [] }) {
  if (!quantizers.length || !dithers.length) return [];
  const solved = analyzeSignalFlow(editor.circuit, {
    output: flow().output,
    sources: { ...flow().sources, ...Object.fromEntries(dithers.map((source) => [source.id, 'input'])) },
    values: request.numbers,
    quantizerGains: measuredGains(quantizers),
  });
  if (!solved.ok) return [];
  return dithers.flatMap(({ id, variance, held }) => {
    const value = solved.entries.find((entry) => entry.input === id)?.value;
    return value && variance > 0 ? [{ value, variance, held }] : [];
  });
}

/** A run's spectrum on the graph, behind the curves solved again at each
 *  quantizer's measured gain. */
function showSpectrum(request, result) {
  const { raw, quantizers = [] } = result;
  if (result.error) spectrum = { error: result.error };
  else if (!raw) spectrum = { error: result.overloaded ? `the loop runs away at ${request.amplitude} dBFS` : 'no output to take the spectrum of' };
  else {
    // The linear model again, each quantizer at its measured gain.
    const linear = quantizers.length
      ? analyzeSignalFlow(editor.circuit, { output: flow().output, sources: flow().sources, values: request.numbers, quantizerGains: measuredGains(quantizers) })
      : null;
    spectrum = { raw, points: plotSpectrum({ ...raw, points: dbfsSpectrum(raw, result.fullScale) }, result.frequency), frequency: result.frequency, amplitude: request.amplitude, fullScale: result.fullScale, quantizers, linear, dither: ditherResponses(request, result) };
  }
  // Its legend row comes or goes with it; else the plot alone is redrawn.
  if (graphView() === 'magnitude' && !!plots.querySelector('.signal-flow-legend-spectrum') !== spectrumShown()) renderGraph();
  else redrawGraphPlot();
  const status = plots.querySelector('.signal-flow-spectrum-status');
  if (status) status.textContent = spectrumStatus();
}
const hasQuantizer = () => [...editor.circuit.components.values()].some((c) => c.type === 'quantizer');

/** Redraw the graph's plot alone, its controls left as they are (but a
 *  held trace's name, which names the numbers that differ from these). */
function redrawGraphPlot() {
  for (const math of plots.querySelectorAll('.signal-flow-legend-math[data-hold]')) {
    const held = traces.find((t) => t.held?.key === math.dataset.hold) || heldSpectraList().find((h) => h.key === math.dataset.hold);
    if (held) math.innerHTML = texToMathML(heldLabel(held));
  }
  // A live one names its numbers now beside its held copies.
  for (const math of plots.querySelectorAll('.signal-flow-legend-math[data-live]')) {
    const live = math.dataset.live === 'spectrum' ? null : traces.find((t) => t.id === math.dataset.live);
    if (live || math.dataset.live === 'spectrum') math.innerHTML = texToMathML(live ? liveLabel(live) : liveSpectrumLabel());
  }
  const host = plots.querySelector('.signal-flow-graph');
  const graph = plotViews.graph;
  const plot = graphPlot(shownTraces());
  const view = graphView();
  if (graph && host.contains(graph.el) && plot) graph.set(graphSpec(plot, view === 'step' ? null : (range) => graphPlot(shownTraces(), view, range)));
  else renderGraph();
}

/** The signal band, f0 and bw in f/fs: a line at bw, or two at f0 +- bw/2. */
function bandControls() {
  const band = editor.circuit.analysisValues.band;
  const field = (key, label, title) => {
    // A fraction shows as typed (1/256), a number as its digits.
    const input = el('input', { type: 'text', class: 'signal-flow-band-field', value: band?.text?.[key] ?? (band?.[key] ? String(Number(band[key].toPrecision(6))) : ''), placeholder: key === 'f0' ? '0' : '-', 'aria-label': label, title });
    onFieldCommit(input, () => {
      const f0 = typedFraction(row.querySelector('[data-key=f0]').value || '0');
      const bwText = row.querySelector('[data-key=bw]').value.trim();
      const bw = typedFraction(bwText);
      if (bwText && !(bw > 0 && f0 >= 0)) return;
      const f0Text = row.querySelector('[data-key=f0]').value;
      editor.circuit.analysisValues.band = bwText ? normalizeBand({ f0: f0 || 0, bw, text: { f0: f0Text, bw: bwText } }) || undefined : undefined;
      markSettingsChanged();
      redrawGraphPlot();
      renderResults();
      const status = plots.querySelector('.signal-flow-spectrum-status');
      if (status) status.textContent = spectrumStatus();
      refreshTestFrequencies();
      renderOptimize();
    });
    input.dataset.key = key;
    input.dataset.frequency = 'band';
    return input;
  };
  const unit = frequencyUnit(editor.circuit);
  const example = unit === 'Hz' ? 'in hertz (20k, 1.5M)' : 'as f/fs (1/128, 0.004)';
  const row = el('div', { class: 'signal-flow-band' }, [
    controlPair('Band center', field('f0', `Band center, ${unit}`, `The band's center ${example}; 0 for a baseband signal`), unit),
    controlPair('Bandwidth', field('bw', `Bandwidth, ${unit}`, `The bandwidth ${example}; empty for no band lines`), unit),
  ]);
  return row;
}

/**
 * What a result's trace is known by: its output, its input, and its function.
 * The sliders move a trace, so the function of a sampled result is its
 * equation at numbers that come from the names of its coefficients, not at
 * the sliders' numbers: a second Derive finds the trace again.
 */
function traceId(entry, output) {
  const numberOf = (name) => 1 + [...name].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 997, 7) / 997;
  const own = entry.sampled && entry.value.at(Object.fromEntries(entry.value.symbols.map((name) => [name, numberOf(name)])));
  const { equation } = own ? sampledEquation({ ...entry, value: { ...entry.value, at: () => own } }) : entry;
  return `${output.key}\n${entry.input}\n${equation}`;
}

/** Add an entry's response to the graph (a graph keeps one variable). */
function addTrace(entry, variable, output) {
  const id = entry.traceId;
  if (traces.some((trace) => trace.id === id)) return;
  const color = freeTraceColor(new Set(traces.map((trace) => trace.color)), traces.length);
  // A trace is named by its ratio (OUT/IN); the equation can be annotated on its own.
  traces.push({ id, derivedId: `${output.key}\n${entry.input}\n${entry.equation}`, label: entry.label, equation: entry.equation, color, value: entry.value, variable, on: true, noise: !!entry.quantizer, ...(entry.continuous ? { continuous: true } : {}), input: entry.input, output: output.key, ...(output.decimation > 1 ? { decimation: output.decimation } : {}) });
  // The design keeps its held copies, and they come back with it.
  restoreHolds();
}

const GRAPH_VIEWS = new Set(['magnitude', 'phase', 'step']);
// One section (time-plot.js) shows the nets in time and their spectra.
const TIME_VIEWS = new Set(['time', 'spectrum']);

/** The Plots window's views, each with its tab; the loop gain only for a
 *  diagram with feedback (its tab returns when one is drawn). */
function plotTabs() {
  return [
    ['magnitude', 'Magnitude', 'Magnitude (dBFS with a simulated spectrum)'],
    ['phase', 'Phase', 'Phase, in degrees'],
    ['step', 'Step', 'Step response (sampled results in samples)'],
    ['locus', 'Locus', 'Poles as one coefficient sweeps'],
    ['swing', 'Swing', 'Net peaks as a sine\'s amplitude sweeps'],
    ...(loopSignals().length ? [['loop', 'Loop', 'Loop gain T: crossover and margins']] : []),
    ['time', 'Time', 'Nets in time, in a simulation with a sine input'],
    ['spectrum', 'Spectrum', 'The spectra of nets: the tone, the noise floor, and the SNDR'],
    ['sweep', 'Sweep', 'A coefficient swept: what each simulation measures'],
  ];
}

/** The plots' view switch, and the view it shows. */
function renderPlots() {
  if (!plots) return;
  const views = plotTabs();
  const diagram = hasSignalFlow(editor.circuit);
  // A view the diagram no longer offers (its loop removed) falls back.
  const view = views.some(([value]) => value === graphView()) ? graphView() : 'magnitude';
  const head = plots.querySelector('.signal-flow-plots-head');
  const viewButton = ([value, text, title]) => el('button', { type: 'button', text, title, 'aria-pressed': String(view === value), onclick: () => { flow().graphView = value; markSettingsChanged(); renderPlots(); } });
  // The tabs are made again: the focus stays on the tab, so the window keeps it.
  const focused = head.contains(document.activeElement);
  head.replaceChildren(el('div', { class: 'segmented signal-flow-view', role: 'group', 'aria-label': 'Plot' }, views.map(viewButton)));
  if (focused) head.querySelector('button[aria-pressed="true"]')?.focus({ preventScroll: true });
  head.hidden = !diagram;
  plots.querySelector('.signal-flow-plots-empty').hidden = diagram;
  plots.querySelector('.signal-flow-graph').hidden = !diagram || !GRAPH_VIEWS.has(view);
  plots.querySelector('.signal-flow-locus').hidden = !diagram || view !== 'locus';
  plots.querySelector('.signal-flow-swing').hidden = !diagram || view !== 'swing';
  plots.querySelector('.signal-flow-loop').hidden = !diagram || view !== 'loop';
  plots.querySelector('.signal-flow-time').hidden = !diagram || !TIME_VIEWS.has(view);
  plots.querySelector('.signal-flow-sweep').hidden = !diagram || view !== 'sweep';
  if (!diagram) return;
  if (GRAPH_VIEWS.has(view)) renderGraph();
  if (view === 'locus') fillLocus();
  if (view === 'loop') renderLoop();
  if (view === 'swing' && swingOld && plotsShown()) runSwing();
  if (TIME_VIEWS.has(view)) runTime();
  if (view === 'sweep') showSweep();
}

/** The window opened: its sources and its view, as the diagram is now. */
function refreshPlots() {
  fillSwingSources(signalFlowGraph(editor.circuit).sources);
  renderPlots();
}

function renderGraph() {
  const host = plots.querySelector('.signal-flow-graph');
  host.replaceChildren();
  const view = graphView();
  if (!GRAPH_VIEWS.has(view)) return;
  if (!traces.length && !(view === 'magnitude' && spectrum?.points?.length)) {
    host.append(el('p', { class: 'field-hint', text: 'Derive, and each result joins this graph.' }));
    return;
  }
  const plot = graphPlot(shownTraces());
  const head = el('div', { class: 'signal-flow-graph-head' });
  // With an s result on it, the frequency axis is a choice: ω in the
  // coefficients' units, f = ω/2π in hertz, or f/fs reading s in units of 1/Ts
  // (as a continuous-time loop filter normalized to its sample rate is written).
  if (view !== 'step' && traces.some((trace) => trace.variable === 's')) {
    const forced = traces.some((trace) => trace.variable === 'z');
    const choose = (value) => {
      editor.circuit.analysisValues.sAxis = value === 'omega' ? undefined : value;
      markSettingsChanged();
      // The unit of each frequency goes with the axis.
      section.querySelector('.signal-flow-band-host').replaceChildren(bandControls());
      refreshTestFrequencies();
      renderOptimize();
      renderResults();
      renderGraph();
    };
    const button = (value, text, title) => {
      const pressed = forced ? value === 'normalized' : sAxisSetting() === value;
      return el('button', { type: 'button', text, title, 'aria-pressed': String(pressed), disabled: forced && value !== 'normalized', onclick: () => choose(value) });
    };
    head.append(el('div', { class: 'segmented signal-flow-axis', role: 'group', 'aria-label': 'Frequency axis' }, [
      button('omega', 'ω', 'ω, in the coefficients\' units'),
      button('hertz', 'Hz', 'f = ω/2π: hertz for coefficients in rad/s'),
      button('normalized', 'f/fs', forced ? 'f/fs: a z result is plotted (s in units of 1/Ts)' : 'f/fs (s in units of 1/Ts; f/fs = ω/2π, up to ½)'),
    ]));
  }
  // A continuous input through a sampler: what aliases into the band is past f_s/2.
  if (view !== 'step' && traces.some((trace) => trace.continuous)) {
    const past = el('button', {
      type: 'button', text: 'Past fₛ', title: 'Show the response of a continuous input to 4 fₛ, where it aliases', 'aria-pressed': String(!!flow().past),
      onclick: () => { flow().past = !flow().past || undefined; markSettingsChanged(); renderGraph(); },
    });
    head.append(el('div', { class: 'segmented signal-flow-past' }, [past]));
  }
  if (head.children.length) host.append(head);
  // A simulated output spectrum shows a quantizer's noise; a linear diagram has none.
  if (view === 'magnitude' && hasQuantizer()) host.append(spectrumControls());
  if (plot) {
    const graph = plotView('graph');
    host.append(graph.el);
    graph.set(graphSpec(plot, view === 'step' ? null : (range) => graphPlot(shownTraces(), view, range)));
  } else host.append(el('p', { class: 'field-hint', text: view === 'step' && shownTraces().length ? 'These results have no step response here (a loop holding a delay).' : 'Check a trace below to plot it.' }));
  const legend = el('div', { class: 'signal-flow-legend' });
  for (const trace of traces) {
    legend.append(traceLegendRow(trace, {
      label: traceLabel(trace), holds, holdsChanged,
      onHold: () => holdTrace(trace),
      onShow: renderGraph,
      onRemove: () => { traces = traces.filter((t) => t !== trace); renderCoefficients(); renderGraph(); },
    }));
  }
  // The simulated spectrum and those held, on the magnitude view.
  if (view === 'magnitude' && spectrumShown()) {
    const check = el('input', { type: 'checkbox', 'aria-label': 'Show the simulated output' });
    check.checked = liveSpectrumOn;
    check.addEventListener('change', () => { liveSpectrumOn = check.checked; renderGraph(); });
    const math = el('span', { class: 'signal-flow-legend-math' });
    math.innerHTML = texToMathML(liveSpectrumLabel());
    math.dataset.live = 'spectrum';
    math.style.color = MUTED_TRACE_COLOR;
    const hold = holdButton(holdSpectrum, 'Hold the simulated output');
    legend.append(el('div', { class: 'signal-flow-legend-row signal-flow-legend-spectrum' }, [check, el('span', { class: 'signal-flow-swatch', style: `background:${MUTED_TRACE_COLOR}` }), math, el('span', { class: 'signal-flow-legend-actions' }, [hold])]));
    for (const held of heldSpectraList()) {
      const check = el('input', { type: 'checkbox', 'aria-label': 'Show this spectrum' });
      check.checked = held.on !== false;
      check.addEventListener('change', () => { holdsChanged(holds().map((record) => (record.key === held.key ? { ...record, on: check.checked } : record))); renderGraph(); });
      const math = el('span', { class: 'signal-flow-legend-math' });
      math.innerHTML = texToMathML(heldLabel(held));
      math.dataset.hold = held.key;
      math.style.color = held.color;
      const remove = el('button', { type: 'button', class: 'signal-flow-legend-remove', 'aria-label': 'Remove this spectrum', title: 'Remove', text: '×', onclick: () => { holdsChanged(holds().filter((record) => record.key !== held.key)); renderGraph(); } });
      legend.append(el('div', { class: 'signal-flow-legend-row signal-flow-legend-held-spectrum' }, [check, el('span', { class: 'signal-flow-swatch', style: `background:${held.color}` }), math, el('span', { class: 'signal-flow-legend-actions' }, [remove])]));
    }
  }
  host.append(legend);
  host.append(el('div', { class: 'signal-flow-graph-actions' }, [
    el('button', { type: 'button', text: 'Clear graph', onclick: () => { traces = []; holdsChanged([]); renderCoefficients(); renderGraph(); renderResults(); } }),
    el('button', { type: 'button', text: 'Annotate', title: 'Put the graph on the drawing', disabled: !plot, onclick: annotateGraph }),
  ]));
}

/** The graph on the drawing: a plot annotation, each trace's equation a
 *  math label in its color beside it (children of the box, moving with it). */
function annotateGraph() {
  const shown = shownTraces();
  // Zoomed, at the window's limits, its curves dense across them.
  const view = plotViews.graph?.zoom() || null;
  const plot = graphPlot(shown, graphView(), view && graphView() !== 'step' ? view.x : null);
  if (!plot) return;
  // A simulated spectrum's SNDR stays in the window: the legend names curves.
  placePlot(plot, shown, { view });
}

/** A response plot (signal-flow.js `responsePlot`'s shape) on the drawing,
 *  as Annotate graph puts this graph there: `shown` names its traces
 *  ({ label, color }). The small-signal Bode graph's annotation. */
export function placeResponsePlot(plot, shown, { source = 'signal-flow', view = null } = {}) {
  placePlot(plot, shown, { source, view });
}

/**
 * A plot on the drawing. Annotating again replaces the data of the plot of
 * that kind already there -- the selected one (or the one whose legend is
 * selected), else the only one -- keeping its place, size, and style: its
 * plot and its legend (the traces named in their colors) are swapped, the
 * legend staying where it was. With none to update, a new plot goes under
 * the drawing at its left edge. The coefficients' numbers are a table of
 * their own (annotateCoefficients).
 */
function placePlot(plot, shown, { source = 'signal-flow', view = null } = {}) {
  const circuit = editor.circuit;
  // As the window shows it: zoomed, the plot keeps those limits (`view`)
  // through later updates; fitted, it shows all of its data.
  const { view: _old, ...rest } = plot;
  plot = view ? { ...rest, view } : rest;
  // The same tool's plot of the same kind (a response graph also of the
  // same quantity): figures.js chooseFigure.
  const identity = { kind: 'plot', source, key: plotKey(plot) };
  const target = chooseFigure(circuit, identity, selectedLabels().map((label) => label.id))?.labels.find((label) => label.plot) || null;
  let written = null;
  commit(() => { written = writePlot(target, plot, shown, { identity }); });
  if (!written?.box) return;
  // Their sizes are estimates until the browser measures them: stack them
  // then, edge to edge (each box is rounded to the grid already).
  alignLabelColumn(written.ids, { left: written.left, top: written.top });
  setSelection([]);
  setLabelSelection([written.box.id]);
  logLine(target ? 'Updated the plot on the drawing.' : 'Added the plot to the drawing. Drag it to move it. Drag its corners to change its size.');
  render();
}

/** A plot box's legend labels: ours by role (older plots' math children too). */
const legendOf = (box) => editor.circuit.plotLegend(box);

/** Write a plot into `target`, or a new box (core/data-plot.js); inside a commit. */
const writePlot = (target, plot, shown, options = {}) => writeCorePlot(editor.circuit, target, plot, shown, options);

/** Each coefficient a plot or simulation is drawn at, sorted by name
 *  (a_1, a_2, b_1, ...): the diagram's, its results', and the dither's
 *  gains (no transfer function shows them, yet they set what each
 *  simulation draws). */
const tableSymbols = () => [...new Set([...currentSymbols(), ...ditherSymbols(editor.circuit)])]
  .sort(compareNames);

/** The coefficients table's TeX, as the parts and noise tables are: a
 *  heading row and a rule, then a row per coefficient, its name then its
 *  number (a linked one's too: the number it follows). */
function coefficientRows() {
  const numbers = resolved();
  // A coefficient written as a fraction (rounded to m/n) shows as one.
  // A linked one too, after the coefficients are rounded: it follows
  // fractions, so its number is one (c_1 = b_1 = 7/32), never 0.2188.
  const rounded = Object.keys(fractions()).length > 0;
  const numberOf = (name, seen = new Set()) => {
    if (fractions()[name] && !Object.hasOwn(links(), name)) return fractions()[name];
    // A link to one coefficient (b_1 = c_1) is written as that one is.
    const link = links()[name]?.trim();
    if (link && Object.hasOwn(numbers, link) && !seen.has(link)) return numberOf(link, seen.add(name));
    const number = numbers[name] ?? 1;
    return (rounded && Object.hasOwn(links(), name) && fractionText(number)) || numberText(number);
  };
  const rows = tableSymbols().map((name) => `${symbolText(name)} & ${numberOf(name)}`);
  return rows.length ? ['\\text{Coefficient} & \\text{Value}', '\\hline', ...rows] : [];
}

const COEFFICIENTS = { kind: 'coefficients', source: 'signal-flow', columns: 'lr' };

/** The coefficients' numbers on the drawing as their own table
 *  (figure-annotate.js), right of the circuit. Annotating again rewrites
 *  the table there. */
function annotateCoefficients() {
  const rows = coefficientRows();
  if (!rows.length) return;
  const { updated } = annotateMathFigure({ ...COEFFICIENTS, text: rows.join('\n') });
  logLine(updated ? 'updated the coefficients table' : 'annotated the coefficients table');
}

/** The other analyses' plot updates, by their figures' source: each
 *  `(plot) => { plot, shown } | { error }`, at the numbers now. */
const plotUpdaters = new Map();

/** `update(plot)`: a plot of analysis `source` at the numbers now --
 *  `{ plot, shown }`, or `{ error }` (why not: "derive first"). */
export function registerPlotUpdater(source, update) {
  plotUpdaters.set(source, update);
}

/**
 * A response plot's curves among `current` (traces named as the graph
 * names them, `{ label, held?, ... }`): a held one by its key, the others by
 * name (past its comma, a name is its numbers then, which can have moved).
 * Each in the color it has on the plot; null when one is no longer there.
 */
export function matchPlotTraces(plot, current) {
  // A Bode plot's phases are their traces'.
  const stored = (plot.traces || []).filter((trace) => !trace.background && trace.phaseOf === undefined);
  const base = (label) => String(label).split(',\\ ')[0];
  const matched = stored.map((old) => {
    const found = old.hold ? current.find((t) => t.held?.key === old.hold)
      : current.find((t) => t.label === old.label) || current.find((t) => !t.held && base(t.label) === base(old.label));
    return found ? { ...found, color: old.color } : null;
  });
  return matched.length && matched.every(Boolean) ? matched : null;
}

/** Whether Update plot draws `label` again: an analysis's plot, or a
 *  sweep's; never a data plot of a file. */
export function updatablePlot(label) {
  return label?.kind === 'box' && !!label.plot && (label.plot.kind !== 'data' || !!label.plot.sweep);
}

/** A plot's update that needs no long simulation: `{ plot, shown }` or `{ error }`. */
function quickUpdate(box) {
  const source = box.figure?.source;
  const other = source && source !== 'signal-flow' ? plotUpdaters.get(source) : null;
  if (other) return other(box.plot);
  if (!latest?.ok && ['response', 'step', 'locus'].includes(box.plot.kind)) return { error: 'derive the diagram first (Shift+S)' };
  return plotUpdate(box.plot) || { error: box.plot.kind === 'swing' ? (swingProblem ? `the swing does not simulate: ${swingProblem}` : 'the swing gives no values') : box.plot.kind === 'wave' ? 'the diagram does not simulate' : 'its traces are no longer on the graph' };
}

/** The update running (`{ stop() }`), one at a time. */
let updating = null;

/** What Update all plots (and a plot's Update plot) calls each plot. */
const plotKind = (box) => (['loop', 'spectrum'].includes(box.plot.role) ? box.plot.role : box.plot.kind === 'response' ? (box.plot.traces.some((t) => t.phaseOf !== undefined) ? 'Bode' : box.plot.quantity === 'phase' ? 'phase' : 'magnitude') : box.plot.kind === 'data' ? 'sweep' : box.plot.kind);

/** Not a figure of its own: each plot on the drawing at the numbers now. */
const updateAllItem = () => ({ label: 'Update all plots', identity: null, available: [...editor.circuit.labels.values()].some(updatablePlot), run: () => updatePlots() });

/** One plot on the drawing at the numbers now (its right-click Update plot,
 *  its settings'): a sweep's run again, with its progress. `xScale` ('log',
 *  'linear') draws a spectrum on that axis. */
export function updatePlot(box, { xScale = null } = {}) {
  return updatePlots([box], { table: false, xScale });
}

/**
 * The plots `boxes` (by default each one Update plot draws again) at the
 * numbers now, as one edit, each keeping its place, size, colors, zoom,
 * and the traces added from files: a graph or step plot from the traces of
 * the same names, a loop plot at its signal, a root locus over its
 * coefficient and range, a swing plot from a fresh sweep of the nets it
 * shows, another analysis's plot by its updater (registerPlotUpdater), a
 * sweep plot from its sweeps run again in turn (sweep-plot.js
 * sweepPlotUpdate), their progress in a run window with Stop. A plot that
 * cannot be drawn again is left as it was, the log saying why (derive
 * first). With `table` the coefficients table follows too.
 */
async function updatePlots(boxes = null, { table = true, xScale = null } = {}) {
  const circuit = editor.circuit;
  boxes = (boxes || [...circuit.labels.values()]).filter(updatablePlot);
  if (!boxes.length) { logLine('No plots on the drawing to update.'); return; }
  if (updating) { logLine('The plots are updating. Click Stop first.', 'error'); return; }
  const job = { stopped: false, current: null, stop() { this.stopped = true; this.current?.stop(); } };
  updating = job;
  try {
    // A magnitude graph has the spectrum of these numbers behind its curves.
    const spectrumRun = flow().spectrum?.on ? runSpectrum() : null;
    if (boxes.some((box) => plotKind(box) === 'magnitude')) await spectrumRun;
    if (boxes.some((box) => box.plot.kind === 'swing')) {
      logLine('Updating the plots. The swing sweep is in progress...');
      await runSwing();
    }
    if (circuit !== editor.circuit) return;
    const results = new Map();
    const sweeps = boxes.filter((box) => box.plot.kind === 'data');
    if (sweeps.length) await runPlotSweeps(sweeps, results, job, circuit);
    if (circuit !== editor.circuit) return;
    for (const box of boxes) if (!results.has(box)) results.set(box, box.plot.role === 'spectrum' ? await spectraPlotUpdate({ ...box.plot, xScale: xScale || box.plot.xScale }) : quickUpdate(box));
    if (circuit !== editor.circuit) return;
    writeUpdates(boxes, results, { table });
  } finally {
    if (updating === job) updating = null;
  }
}

/** Each sweep plot of `sweeps` run again in turn, into `results` (by box:
 *  `{ traces, y?, count }`, `{ error }`, or `{ stopped }`): the run window
 *  shows each as its points come, the progress across all of them, and Stop. */
async function runPlotSweeps(sweeps, results, job, circuit) {
  const totals = sweeps.map((box) => (sweepPlotProblem(box.plot) ? 0 : sweepPlotPoints(box.plot)));
  const all = totals.reduce((a, b) => a + b, 0);
  let shown = null;
  const win = openRunWindow({
    title: sweeps.length > 1 ? 'Update plots' : 'Update plot',
    legend: '',
    plotAt: () => shown,
    onStop: () => job.stop(),
  });
  let before = 0;
  for (const [i, box] of sweeps.entries()) {
    if (job.stopped) { results.set(box, { stopped: true }); continue; }
    const head = sweeps.length > 1 ? `Plot ${i + 1} of ${sweeps.length}: ` : '';
    win.say(`${head}${progressText(box.plot.sweep.runs, 0)}`);
    shown = plotSpec(box.plot);
    win.best(null);
    const run = sweepPlotUpdate(box.plot, {
      onPoint: (progress) => {
        win.progress(all ? (before + progress.done) / all : 1);
        if (progress.done < progress.total) win.say(`${head}${progressText(box.plot.sweep.runs, progress.done)}`);
        if (progress.plot) { shown = plotSpec(progress.plot); win.best(null); }
      },
    });
    job.current = run;
    const outcome = await run.done;
    job.current = null;
    if (circuit !== editor.circuit) { win.done('The design changed: stopped.'); return; }
    results.set(box, outcome);
    before += totals[i];
  }
  const failed = sweeps.filter((box) => results.get(box)?.error);
  const done = sweeps.filter((box) => results.get(box)?.traces).length;
  win.done(job.stopped
    ? `Stopped: ${done} of ${sweeps.length} sweep plot${sweeps.length === 1 ? '' : 's'} updated.`
    : failed.length ? `Left ${failed.length === 1 ? 'one' : failed.length} as ${failed.length === 1 ? 'it was' : 'they were'}: ${results.get(failed[0]).error}.` : `Updated ${done === 1 ? 'the sweep plot' : `${done} sweep plots`}.`, !!failed.length && !done);
}

/** Write the plots' updates (`results`, by box) in one undo step, and say
 *  in the log what was updated and what was left, and why. */
function writeUpdates(boxes, results, { table }) {
  const circuit = editor.circuit;
  // A plot deleted during its sweep takes no update.
  for (const box of boxes) if (circuit.labels.get(box.id) !== box) results.set(box, { error: 'it is not on the drawing now' });
  const updates = boxes.filter((box) => { const r = results.get(box); return r && (r.traces || r.plot); });
  const skipped = boxes.filter((box) => !updates.includes(box));
  const written = [];
  let coefficients = null;
  if (updates.length || table) {
    commit(() => {
      // A plot from before the coefficients table had their numbers under
      // its legend (lines of "name = value"; a trace's name never is one):
      // they move to the table.
      const hadValues = updates.some((box) => legendOf(box).some((label) => /\s=\s/.test(String(label.text))));
      // Each keeps the limits it was annotated at.
      for (const box of updates) {
        const update = results.get(box);
        if (update.traces) {
          // A sweep plot keeps its axes too; its sweep's entries are TeX.
          const entries = replaceDataPlotTraces(circuit, box, { traces: update.traces, ...(update.y ? { y: update.y } : {}) }, { math: box.plot.sweep.count });
          const corner = labelsCorner(entries);
          if (corner) written.push({ ids: entries.map((label) => label.id), left: corner.x, top: corner.y });
          continue;
        }
        written.push(writePlot(box, box.plot.view ? { ...update.plot, view: box.plot.view } : update.plot, update.shown));
      }
      // The coefficients table, at the same numbers.
      const rows = table ? coefficientRows() : [];
      if (rows.length) coefficients = writeMathFigure({ ...COEFFICIENTS, text: rows.join('\n'), create: hadValues });
    });
  }
  for (const item of written) alignLabelColumn(item.ids, { left: item.left, top: item.top });
  coefficients?.settle();
  render();
  const reasons = [...new Set(skipped.map((box) => (results.get(box)?.stopped ? 'stopped' : results.get(box)?.error || 'nothing to draw it from')))];
  if (boxes.length === 1) {
    logLine(updates.length ? `updated the ${plotKind(boxes[0])} plot` : `left the ${plotKind(boxes[0])} plot as it was: ${reasons[0]}`, updates.length ? undefined : 'error');
    return;
  }
  const kinds = (list) => list.map(plotKind).join(', ');
  logLine(`updated ${updates.length} plot${updates.length === 1 ? '' : 's'}${updates.length ? ` (${kinds(updates)})` : ''}${skipped.length ? `; left ${skipped.length} as ${skipped.length === 1 ? 'it was' : 'they were'} (${kinds(skipped)}: ${reasons.join('; ')})` : ''}`, skipped.length && !updates.length ? 'error' : undefined);
}

/** A plot's new data at the numbers now: `{ plot, shown }`, or null. */
function plotUpdate(plot) {
  if (plot.kind === 'response' && plot.role === 'loop') {
    const data = loopData(plot.source || flow().loopAt || loopSignals()[0]?.key);
    return data?.magnitude ? { plot: data.annotated, shown: data.shown } : null;
  }
  if (plot.kind === 'response' || plot.kind === 'step') {
    // Each trace by its name, keeping its color.
    const stored = plot.traces.filter((trace) => !trace.background);
    // A held one by its key, its name naming the numbers it was held at.
    const matched = stored.map((trace) => {
      // A live one's name can carry its numbers then (`OUT/IN,\\ a = 1`).
      const current = trace.hold ? traces.find((t) => t.held?.key === trace.hold) : traces.find((t) => !t.held && (t.label === trace.label || trace.label.startsWith(`${t.label},`)));
      return current ? { ...current, label: traceLabel(current), color: trace.color } : null;
    });
    if (!matched.length || matched.some((t) => !t)) return null;
    const view = plot.kind === 'step' ? 'step' : plot.quantity === 'phase' ? 'phase' : 'magnitude';
    const next = graphPlot(matched, view);
    return next ? { plot: next, shown: matched } : null;
  }
  if (plot.kind === 'locus') {
    const entry = latest?.ok ? latest.entries.find((e) => e.label === plot.label) : null;
    const name = plot.source;
    if (!entry || !name) return null;
    const result = computeLocus(entry, name, plot.from, plot.to);
    if (!result) return null;
    const next = { ...locusPlot(result, { parameter: symbolText(name), label: entry.label, color: plot.color }), source: name };
    return { plot: next, shown: [{ label: next.label, color: next.color }] };
  }
  if (plot.kind === 'wave') return timePlotUpdate(plot);
  if (plot.kind === 'swing') {
    if (!swing || swing.points.length < 2) return null;
    const current = swingTraces();
    const matched = plot.traces.map((trace) => {
      const found = current.find((t) => t.label === trace.label);
      return found ? { ...found, color: trace.color } : null;
    });
    if (!matched.length || matched.some((t) => !t)) return null;
    return { plot: swingPlotOf(matched), shown: matched };
  }
  return null;
}

// ----- results --------------------------------------------------------------------------

function renderResults() {
  const host = section.querySelector('.signal-flow-results');
  host.replaceChildren();
  if (!latest) return;
  if (!latest.ok) {
    host.append(el('p', { class: 'analysis-error', text: latest.error }));
    return;
  }
  for (const entry of latest.entries) {
    const block = el('div', { class: 'analysis-equation signal-flow-entry' });
    if (entry.sampled) {
      // Through a sampler the result is numbers: worked out again at the
      // coefficients below, so it follows the sliders.
      const shown = sampledEquation(entry, valuesFor(entry.value, latest.variable));
      block.append(mathRow(`From ${entry.inputName}, at the coefficients below`, shown.equation));
      if (shown.mixed) block.append(el('p', { class: 'field-hint', text: `${entry.inputName} is continuous. Its path stays in s (s = jω, z = e^jωT). A tone at f comes out at f, except for the images.` }));
      if (shown.zeros?.length) block.append(...rootRows('Zeros', shown.zeros, 'z'));
      if (shown.poles?.length) block.append(...rootRows(shown.mixed ? 'Poles of the sampled loop' : 'Poles', shown.poles, 'z'));
      const value = entry.value.at(valuesFor(entry.value, latest.variable));
      if (value.kind !== 'mixed') appendNoise(block, value);
      appendSqnr(block, entry, value, shown.poles);
      appendAliasRejection(block, value);
      appendTraceButton(block, entry);
      host.append(block);
      continue;
    }
    block.append(mathRow(`From ${entry.inputName}`, entry.equation));
    // Symbolic results show their roots at the coefficients' numbers.
    if (entry.delayed) {
      block.append(el('div', { class: 'analysis-equation-row' }, [
        el('div', { class: 'analysis-equation-label', text: 'Poles and zeros' }),
        el('div', { class: 'signal-flow-roots', text: 'infinitely many, from the delay; the graph is exact' }),
      ]));
    }
    const symbolic = !entry.delayed && (entry.poles === null || entry.zeros === null);
    const roots = symbolic ? numericRootsOf(numeric(entry.value, latest.variable)) : entry;
    const at = symbolic ? ' at the coefficients below' : '';
    if (roots.zeros?.length) block.append(...rootRows('Zeros', roots.zeros, latest.variable, at));
    if (roots.poles?.length) block.append(...rootRows('Poles', roots.poles, latest.variable, at));
    appendNoise(block, numeric(entry.value, latest.variable));
    if (latest.variable === 'z') appendSqnr(block, entry, numeric(entry.value, latest.variable), roots.poles);
    appendTraceButton(block, entry);
    host.append(block);
  }
}

/** One result in words: its name and its value. */
function numberRow(label, text, title = '') {
  return el('div', { class: 'analysis-equation-row' }, [
    el('div', { class: 'analysis-equation-label', text: label }),
    el('div', { class: 'signal-flow-roots', text, title }),
  ]);
}

/** What white noise at the input is at the output: in s its bandwidth, in z
 *  its gain. None for a result that has neither. */
function appendNoise(block, value) {
  const hertz = sAxisSetting() !== 'normalized';
  const bandwidth = noiseBandwidth(value);
  if (bandwidth) block.append(numberRow('Noise bandwidth', hertz ? siText(bandwidth, 'Hz') : `${numberText(bandwidth)} fₛ`, 'The integral of |H|² over f. White noise at this input, times this bandwidth, is the noise power at the output.'));
  const gain = latest.output.decimation > 1 ? null : noiseGain(value);
  if (gain) block.append(numberRow('Noise gain', `${numberText(gain)} (${powerDb(gain).toFixed(1)} dB)`, 'The mean of |H|² to fₛ/2. White noise at this input, times this gain, is the noise power at the output.'));
}

/** A continuous input's result, with a band set: how much of what is near
 *  a multiple of the sample rate comes into the band. */
function appendAliasRejection(block, value) {
  const worst = aliasRejection(value, editor.circuit.analysisValues.band);
  if (!worst || !Number.isFinite(worst.db)) return;
  block.append(numberRow('Alias rejection in band', `${worst.db.toFixed(1)} dB`, `The worst is near ${worst.image > 1 ? worst.image : ''}fₛ. It compares the response in the band with the response that aliases onto it, to 3fₛ.`));
}

/** A quantizer's NTF, with a band set: the peak SQNR it predicts. A loop
 *  that is not stable has none. */
function appendSqnr(block, entry, ntf, poles) {
  if (!entry.quantizer) return;
  const band = editor.circuit.analysisValues.band;
  const component = editor.circuit.components.get(entry.quantizer);
  const levels = Number(component?.value) || 2;
  if (!bandEdges(band).length) {
    block.append(el('p', { class: 'field-hint', text: 'To see the peak SQNR, set the signal band above the plots: bw, and f0 for band-pass.' }));
    return;
  }
  const sqnr = bandSqnr(ntf, levels, band);
  if (sqnr === null) return;
  if (poles?.some((p) => poleGrows(p, 'z'))) {
    block.append(numberRow('Peak SQNR in band', 'none: the loop is unstable'));
    return;
  }
  const edges = bandEdges(band).map((f) => numberText(f));
  block.append(numberRow('Peak SQNR in band', `${Number.isFinite(sqnr) ? sqnr.toFixed(1) : '∞'} dB`, `Full-scale sine, ${levels} levels, f/fs ${edges.length === 2 ? `${edges[0]} to ${edges[1]}` : `0 to ${edges[0]}`} (linear model)`));
}

/** A result's switch: pressed when its response is on the graph, pressed
 *  again to take it off. */
function appendTraceButton(block, entry) {
  const id = entry.traceId;
  const plotted = traces.some((trace) => trace.id === id);
  block.append(el('div', { class: 'signal-flow-entry-actions' }, [
    el('button', {
      type: 'button',
      text: 'On the graph',
      'aria-pressed': String(plotted),
      title: plotted ? 'On the graph: press to take it off' : 'Put this response on the graph',
      onclick: () => {
        if (plotted) traces = traces.filter((trace) => trace.id !== id);
        else addTrace(entry, latest.variable, latest.output);
        renderCoefficients();
        renderResults();
        renderGraph();
        // Plots that are open stay where they are: more results can follow.
        if (!plotted && !plotsShown()) showPlots();
      },
    }),
  ]));
}

/** The roots, and under them each complex pair as a filter is designed: its
 *  natural frequency and its Q. Poles that grow say so. */
function rootRows(label, roots, variable, at = '') {
  const rows = [rootRow(label, roots, variable, at)];
  const pairs = rootPairs(roots, variable);
  const frequency = (w) => (variable === 's' && sAxisSetting() !== 'normalized' ? `f₀ = ${siText(w / (2 * Math.PI), 'Hz')} (ω₀ = ${numberText(w)})`
    : `f₀/fₛ = ${numberText(w / (2 * Math.PI))}`);
  const quality = (q) => (`Q = ${q === Infinity ? '∞' : numberText(q)}`);
  if (pairs.length) rows.push(numberRow(label === 'Zeros' ? 'Zero pairs' : 'Pole pairs', pairs.map(({ w, q }) => `${frequency(w)}, ${quality(q)}`).join(';  '), 'Each complex pair: its natural frequency and its Q. A z root is read as s = ln z.'));
  if (label !== 'Zeros' && roots.some((p) => poleGrows(p, variable))) rows.push(el('p', { class: 'analysis-error', text: `A pole is ${variable === 'z' ? 'outside the unit circle' : 'in the right half-plane'}. The diagram is unstable at these values, also if the magnitude looks correct.` }));
  return rows;
}

function rootRow(label, roots, variable, at = '') {
  const unit = label !== 'Poles' ? '' : variable === 'z' ? ' (stable inside |z| = 1)' : ' (stable at Re s < 0)';
  return el('div', { class: 'analysis-equation-row' }, [
    equationLabel(`${label}${at}${unit}`),
    el('div', { class: 'signal-flow-roots', text: roots.map(complexText).join(',  ') }),
  ]);
}

/** The limits of the real circuits (circuit-limits.js): the clock's jitter,
 *  with a sampler, and the level that each integrator clips at. */
function renderLimits() {
  const host = section.querySelector('.signal-flow-limits');
  const blocks = limitableBlocks(editor.circuit, diagramValues());
  const sampled = [...editor.circuit.components.values()].some((c) => c.type === 'sampler');
  const current = () => flow().limits || {};
  host.hidden = !blocks.length && !sampled;
  const field = (label, title, value, set) => {
    const input = el('input', { type: 'text', class: 'signal-flow-limit-field', value: value || '', placeholder: 'none', 'aria-label': label, title });
    onFieldCommit(input, () => {
      const text = input.value.trim();
      const bad = !!text && !limitText(text);
      input.classList.toggle('invalid', bad);
      if (bad) return;
      flow().limits = normalizeLimits(set(text)) || undefined;
      joinDesign();
      renderCoefficients({ force: true });
      renderOptimize();
      coefficientsChanged();
      coefficientsSettled();
    });
    return input;
  };
  host.querySelector('.signal-flow-limit-rows').replaceChildren(
    ...(sampled ? [controlPair('Clock jitter', field('Clock jitter, rms, of a period', 'The rms jitter of the clock edges as a fraction of the period, for example 0.001', current().jitter, (jitter) => ({ ...current(), jitter })), 'Tₛ rms')] : []),
    ...blocks.map((refdes) => controlPair(`${refdes} clips at`, field(`${refdes} output limit, full scales`, 'The largest output of the integrator, in full scales, for example 1', current().outputs?.[refdes], (text) => ({ ...current(), outputs: { ...current().outputs, [refdes]: text } })), 'FS')),
  );
  if (normalizeLimits(flow().limits)) host.open = true;
}

/** Derive in the worker thread (analysis-busy.js), with its Stop and
 *  progress. Where no worker starts, derive here. A run that goes on
 *  stops instead. */
async function derive() {
  if (stopDerive()) return;
  const reading = readDrawing();
  const options = { output: flow().output, sources: flow().sources, values: resolved() };
  const outcome = await analyzeInThread({ type: 'signal-flow', circuit: editor.circuit.toJSON(), options }, analysisDialog.querySelector('.signal-flow-derive'));
  if (outcome.stopped) return;
  if (outcome.here) {
    deriving(() => showDerived(analyzeSignalFlow(editor.circuit, options), readDrawing()));
    return;
  }
  showDerived(outcome.result || { ok: false, error: `analysis failed: ${outcome.error}` }, reading);
}

/** Show a derived `result`, of the drawing at `reading` (readDrawing). */
function showDerived(result, reading) {
  latest = result;
  if (latest.ok) for (const entry of latest.entries) entry.traceId = traceId(entry, latest.output);
  derivedReading = reading;
  section.querySelector('.signal-flow-stale').hidden = readingCurrent(reading);
  // Each new response joins the graph, beside those already there.
  if (latest.ok) for (const entry of latest.entries) addTrace(entry, latest.variable, latest.output);
  renderCoefficients();
  renderResults();
  arriving(section.querySelector('.signal-flow-results'));
  renderPlots();
  if (flow().spectrum?.on && latest.ok) runSpectrum();
  renderOptimize();
  if (latest.ok) offerPlots();
  else logLine(`Signal-flow analysis: ${latest.error}`, 'error');
}

/** The equations on the drawing as the signal-flow table
 *  (figure-annotate.js): a row per input, its transfer function, whose
 *  ratio names the input. Annotating again rewrites the table there. */
function annotate() {
  // A sampled result is written at the numbers it is shown with.
  const table = signalFlowTable(latest, (entry) => (entry.sampled ? sampledEquation(entry, valuesFor(entry.value, latest.variable)).equation : entry.equation));
  if (!table) return;
  const { updated } = annotateMathFigure(table);
  logLine(updated ? 'updated the equation table' : 'annotated the equation table');
}

// ----- install --------------------------------------------------------------------------

export function installSignalFlowUi() {
  const scroll = analysisDialog?.querySelector('.analysis-scroll');
  if (!scroll) return;
  modeBar = el('div', { class: 'segmented analysis-mode', role: 'group', 'aria-label': 'Analysis mode' }, [
    el('button', { type: 'button', 'data-mode': 'circuit', text: 'Circuit', title: 'Small-signal analysis', onclick: () => setMode('circuit', { user: true }) }),
    el('button', { type: 'button', 'data-mode': 'signal-flow', text: 'Signal flow', title: 'Signal-flow analysis', onclick: () => setMode('signal-flow', { user: true }) }),
  ]);
  const output = el('select', { id: 'signal-flow-output', onchange: (ev) => { flow().output = ev.target.value; markSettingsChanged(); } });
  section = el('div', { id: 'analysis-signal-flow', class: 'signal-flow-section', hidden: true }, [
    el('p', { class: 'analysis-intro', text: 'Select the output. Set each source to input, zero, or a constant. Derive gives the transfer function from each input to the output.' }),
    domainsGuide(),
    // One card for the signals: the output, then each source, row by row.
    el('fieldset', { class: 'analysis-approximations' }, [
      el('legend', { text: 'Signals' }),
      el('div', { class: 'signal-flow-source signal-flow-output-row' }, [el('label', { for: 'signal-flow-output', class: 'signal-flow-source-name', text: 'Output' }), nameSelect(output)]),
      el('div', { class: 'signal-flow-sources' }),
      el('p', { class: 'field-hint', text: 'These settings are for the transfer functions that Derive finds. The simulations in the Plots window have their own Input. A source is an input port, a tone source, or a named wire that nothing drives. A constant has an effect only where it multiplies a signal. In other positions, it is zero.' }),
    ]),
    el('div', { class: 'signal-flow-issues', hidden: true }),
    el('p', { class: 'analysis-stale signal-flow-stale', hidden: true, text: 'The diagram changed after the analysis derived these equations.' }),
    // The results first: what Derive found, then its plots.
    el('div', { class: 'signal-flow-results', 'aria-live': 'polite' }),
    // The signal band, one setting for each plot and spec: the response's
    // band lines and SQNR, the specs, and where each test's sine sits unless
    // it is set. The plots themselves are in their own window.
    el('div', { class: 'signal-flow-plots' }, [
      el('div', { class: 'card-heading', text: 'Plots' }),
      el('div', { class: 'signal-flow-band-host' }),
    ]),
    // The tuning comes after what it tunes: the coefficients' sliders, then
    // the optimizer (folded until opened).
    el('fieldset', { class: 'analysis-approximations signal-flow-coefficients', hidden: true }, [
      el('legend', { text: 'Coefficients' }),
      el('div', { class: 'signal-flow-coefficient-rows' }),
      el('p', { class: 'field-hint', text: 'The plots, the poles, and the zeros use these values. The equations stay symbolic. To make a value follow other values, type = b_1, = 2*b_1, or = T/2.' }),
      pasteCoefficients(),
    ]),
    el('details', { class: 'signal-flow-limits', hidden: true }, [
      el('summary', { text: 'Circuit limits' }),
      el('div', { class: 'signal-flow-limit-rows' }),
      el('p', { class: 'field-hint', text: 'Only the simulations use these limits. Each value is a number or a coefficient, which you can sweep. An empty field has no limit.' }),
    ]),
    optimizeSection({
      circuit: () => editor.circuit,
      flow,
      coefficients,
      links,
      resolved,
      band: () => editor.circuit.analysisValues.band,
      // A response plot as the graph shows it (the run window's).
      plotSpec: (plot, detailed) => graphSpec(plot, detailed),
      markSettingsChanged,
      // The numbers found, into the sliders.
      applyCoefficients(values, { fractions: texts = {} } = {}) {
        for (const [name, value] of Object.entries(values)) {
          coefficients()[name] = value;
          if (texts[name]) fractions()[name] = texts[name];
          else delete fractions()[name];
        }
        logLine(`set ${Object.entries(values).map(([name, value]) => `${name} = ${texts[name] || value}`).join(", ")}`);
        renderCoefficients({ force: true });
        coefficientsChanged();
        coefficientsSettled();
      },
      snapshotCoefficients: () => ({ coefficients: { ...coefficients() }, fractions: { ...fractions() } }),
      restoreCoefficients(saved) {
        editor.circuit.analysisValues.coefficients = { ...saved.coefficients };
        editor.circuit.analysisValues.fractions = { ...saved.fractions };
        renderCoefficients({ force: true });
        coefficientsChanged();
        coefficientsSettled();
      },
    }),
  ]);
  // The window's Annotate menu reads the mode; this mode's offers.
  setAnnotationMode(() => mode || 'circuit');
  registerAnnotations('signal-flow', () => [
    { label: 'Equations', identity: { kind: 'equations', source: 'signal-flow' }, available: !!latest?.ok, run: annotate },
    { label: 'Graph', identity: { kind: 'plot', source: 'signal-flow' }, available: !!graphPlot(shownTraces()), run: annotateGraph },
    { label: 'Coefficients', identity: { kind: 'coefficients', source: 'signal-flow' }, available: tableSymbols().length > 0, run: annotateCoefficients },
    updateAllItem(),
  ]);
  // Each analysis's plots, from whichever mode the window is in.
  for (const other of ['circuit', 'switched-cap']) registerAnnotations(other, () => [updateAllItem()]);
  // The diagram can have changed when the window was open: the signals
  // and sources are read again when the pointer comes back to it.
  actions = [modeDerive(section, { className: 'signal-flow-derive', derive, refill: fillForm })];
  addButtonIcons(actions);
  document.getElementById('analysis-submit')?.before(...actions);
  scroll.prepend(modeBar);
  modeBar.after(section);
  plots = el('div', { class: 'signal-flow-plots-view' }, [
    el('p', { class: 'field-hint signal-flow-plots-empty', text: inputText('Draw a signal-flow diagram with H(s), H(z), sums, gains, and quantizers. Then click Derive in the analysis window (Shift+S).') }),
    el('div', { class: 'signal-flow-graph-head signal-flow-plots-head' }),
    el('div', { class: 'signal-flow-graph' }),
    locusSection(),
    swingSection(),
    loopSection(),
    timeSection(),
    sweepSection(),
  ]);
  installPlotsWindow({ mode: 'signal-flow', view: plots, shown: refreshPlots });
  installTimePlot({ flow, resolved, diagramValues, placePlot: (plot, shown, options) => placePlot(plot, shown, options), visible: () => plotsShown() && TIME_VIEWS.has(graphView()), spectral: () => graphView() === 'spectrum' });
  // A sweep's values: the sliders', one of them (or more) set apart.
  installSweepPlot({ flow, links, resolvedWith: (values) => resolveCoefficients({ ...defaultCoefficients(), ...coefficients(), ...values }, links()), visible: () => plotsShown() && graphView() === 'sweep' });
  onSettingsChange(joinDesign);
  // Another document starts clean: its own mode, none of the last one's results.
  onDocumentShown(() => {
    chosenThisSession = false;
    heldFlow = noFlow();
    formDefaults = JSON.stringify(heldFlow);
    clearResults();
    if (!analysisDialog.hidden) setMode(suggestedMode());
    // The Plots window shows what this drawing is, the analysis window shut.
    else setPlotsMode(suggestedMode());
  });
  // Each opening picks the mode the drawing suggests, unless it was chosen.
  new MutationObserver(() => {
    if (analysisDialog.hidden) return;
    setMode(chosenThisSession && mode ? mode : suggestedMode());
  }).observe(analysisDialog, { attributes: true, attributeFilter: ['hidden'] });
  setMode('circuit');
}
