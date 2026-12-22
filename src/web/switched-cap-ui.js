/**
 * The analysis window's switched-capacitor mode: a drawn SC circuit's exact
 * H(z) (core/analysis/switched-cap.js), beside the circuit and signal-flow
 * modes. The clock is the timing diagram's (or the beats'); the form picks
 * the input and output (a port of any kind, or any net) and the phase whose
 * end the output is read at, shows each phase's closed switches, and Derive
 * gives the equation. It works as the other modes do: the capacitances are
 * Values rows (value-row.js; the design keeps them as `analysisValues.sc`),
 * and each Derive adds its result to the Plots window's graph -- magnitude
 * or phase over f/f_s, a legend to show or take off each, Annotate graph to
 * put it on the drawing.
 */

import { magnitudeOverPhase } from '../core/plot-panes.js';
import { STRAY, analyzeSwitchedCap, switchedCapNoiseFigures, switchedCapPhases, switchedCapStrays } from '../core/analysis/switched-cap.js';
import { calculate, siResult } from '../core/calculator.js';
import { complexText, transferTex, numericRootsOf, responsePlot, resultSymbols, withCoefficients } from '../core/analysis/signal-flow.js';
import { symbolText } from '../core/analysis/present.js';
import { responseSpec } from '../core/plot-spec.js';
import { plainTexText } from '../core/render.js';
import { switchState } from '../core/beats.js';
import { canonicalNetName } from '../core/model.js';
import { setPartValue } from '../core/part-moves.js';
import { installPlotsWindow, offerPlots } from './plots-window.js';
import { matchPlotTraces, modeDerive, placeResponsePlot, registerAnalysisMode, registerPlotUpdater } from './signal-flow-ui.js';
import { valueRow } from './value-row.js';
import { PER_DECADE } from './e-series.js';
import { editor } from './editor-state.js';
import { analysisDialog } from './elements.js';
import { commit, markSettingsChanged, onDocumentShown, render } from './main.js';
import { logLine } from './status-bar-ui.js';
import { element as el, mathSpan, onFieldCommit } from './dom.js';
import { annotateMathFigure } from './figure-annotate.js';
import { switchedCapTable } from '../core/analysis/annotation-tables.js';
import { registerAnnotations } from './annotate-menu.js';
import { bodeGraphFooter, bodeGraphPair, showBodeGraphs } from './bode-actions.js';
import { analyzeInThread, deriving, readDrawing, readingCurrent, stopDerive } from './analysis-busy.js';
import { differing, differingNames, freeTraceColor, heldName, heldTraces, holdKey, liveName } from './trace-hold.js';
import { siText } from '../core/number-text.js';
import { numberText } from '../core/number-text.js';
import { inputText } from './touch-bar.js';
import { compareNames } from '../core/compare-names.js';

// A design this window never changed keeps no settings of its own: its
// defaults are held aside, and join the design with its first change
// (changed()), so looking at a design never makes it unsaved.
const unsaved = new WeakMap(); // circuit -> its defaults, not yet the design's
const settings = () => {
  const circuit = editor.circuit;
  if (circuit.analysisValues.sc) return circuit.analysisValues.sc;
  if (!unsaved.has(circuit)) unsaved.set(circuit, { input: '', output: '', readout: '', values: {} });
  return unsaved.get(circuit);
};
/** A setting changed: the settings are the design's from now on. */
function changed() {
  joinDesign();
  markSettingsChanged();
}
/** The settings held aside go into the design. */
function joinDesign() {
  const circuit = editor.circuit;
  if (!circuit.analysisValues.sc && unsaved.has(circuit)) circuit.analysisValues.sc = unsaved.get(circuit);
  unsaved.delete(circuit);
}

let section = null;
let latest = null; // { reading, result, strays }
// The graph's traces, as the Bode graph keeps them: each Derive's result,
// { id, label, color, value, on }.
let traces = [];
let plotsEl = null;
// Magnitude over phase on one frequency axis, as the Bode graph's.
let graphs = null;
let saveFrame = 0;

/** A drawing the mode suits: switches and capacitors, and nothing an SC
 *  circuit is not made of. */
function suggested(circuit) {
  const parts = [...circuit.components.values()];
  return parts.some((c) => switchState(c)) && parts.some((c) => c.type === 'capacitor')
    && !parts.some((c) => /^(nmos|pmos|nmosb|pmosb|npn|pnp|resistor|inductor|transformer|current_source|voltage_source|vccs|vcvs|gm|gm_cmfb|diode)$/.test(c.type));
}

/** TeX as MathML, inline or on a line of its own. */
const math = (tex, display = false) => mathSpan(tex, 'sc-math', display);

/** A phase's name as written: TeX drawn as math, plain text as it is. */
const phaseName = (name) => (/^\$.*\$$/.test(name) ? math(name.replace(/^\$+|\$+$/g, '')) : el('span', { text: name }));

// The port kinds a select offers first for each role.
const PORT_TYPES = { input: ['input', 'inputoutput', 'port'], output: ['output', 'inputoutput', 'port'] };

/** What a select offers: the drawing's ports of that role (input, output,
 *  in/out, or plain ports), then each other net -- named ones by name,
 *  the rest by id. Each as { value, text }. */
function netChoices(role) {
  const circuit = editor.circuit;
  const valueOf = (net) => canonicalNetName(net.name) || net.id;
  const ports = [];
  const seen = new Set();
  for (const component of circuit.components.values()) {
    if (!PORT_TYPES[role].includes(component.type)) continue;
    const net = circuit.netOfTerminal({ comp: component.refdes, term: 'p' });
    if (!net || seen.has(valueOf(net))) continue;
    seen.add(valueOf(net));
    ports.push({ value: valueOf(net), text: plainTexText(valueOf(net)) });
  }
  const nets = [];
  for (const net of circuit.nets.values()) {
    const value = valueOf(net);
    if (seen.has(value)) continue;
    seen.add(value);
    nets.push({ value, text: net.name ? plainTexText(value) : `${net.id} (unnamed)` });
  }
  nets.sort((a, b) => compareNames(a.text, b.text));
  return { ports, nets };
}

function fillPortSelect(select, role, chosen) {
  const { ports, nets } = netChoices(role);
  const option = ({ value, text }) => el('option', { value, text });
  select.replaceChildren(
    el('option', { value: '', text: `the ${role} port` }),
    ...(ports.length ? [el('optgroup', { label: 'Ports' }, ports.map(option))] : []),
    ...(nets.length ? [el('optgroup', { label: 'Nets' }, nets.map(option))] : []),
  );
  // A net chosen before keeps its place even if nothing offers it now.
  if (chosen && ![...ports, ...nets].some((choice) => choice.value === chosen)) select.append(option({ value: chosen, text: plainTexText(chosen) }));
  select.value = chosen || '';
}

/** The form from the drawing as it is now: ports, phases, and the clock. */
function fillForm() {
  if (!section) return;
  const s = settings();
  fillPortSelect(section.querySelector('#sc-input'), 'input', s.input);
  fillPortSelect(section.querySelector('#sc-output'), 'output', s.output);
  const phases = switchedCapPhases(editor.circuit);
  const readout = section.querySelector('#sc-readout');
  const states = phases.ok ? phases.states : [];
  readout.replaceChildren(
    el('option', { value: '', text: 'end of the last phase' }),
    ...states.map((state) => el('option', { value: state.name, text: `end of ${plainTexText(state.name)}` })),
  );
  readout.value = states.some((state) => state.name === s.readout) ? s.readout : '';
  section.querySelector('#sc-sampling').value = s.sampling === 'slot' ? 'slot' : '';
  const card = section.querySelector('.sc-phases');
  if (!phases.ok) {
    card.replaceChildren(el('p', { class: 'field-hint', text: phases.error }));
    return;
  }
  card.replaceChildren(el('table', { class: 'sc-phase-table' }, [
    el('tbody', {}, states.map((state, index) => el('tr', {}, [
      el('td', { class: 'sc-phase-index', text: String(index + 1) }),
      el('td', { class: 'sc-phase-name' }, [phaseName(state.name)]),
      el('td', { class: 'sc-phase-closed', text: state.closed.size ? `${[...state.closed].sort(compareNames).join(', ')} closed` : 'all open' }),
    ]))),
  ]), el('p', { class: 'field-hint', text: `From the ${phases.source === 'timing' ? 'timing diagram' : 'beats'}. This is one period, with the phases in sequence.` }));
}

// ----- the capacitances ------------------------------------------------------------------

// A finite-gain op-amp's gain (A1) starts at 60 dB; a capacitance at 1.
const DEFAULT_GAIN = 1000;
/** The gains' symbols the latest result and the graph's traces hold. */
function gainSymbols() {
  return new Set([...(latest?.result.gains || []), ...traces.flatMap((trace) => trace.gains || [])]);
}
/** A value's number: as set, else its kind's default. */
const capacitance = (name) => settings().values[name] ?? (gainSymbols().has(name) ? DEFAULT_GAIN : 1);

/** Each capacitance the latest result and the graph's traces reach. */
function shownSymbols() {
  const names = new Set();
  const add = (value) => { for (const name of resultSymbols(value, value?.variable || 'z')) names.add(name); };
  if (latest?.result.ok) add(latest.result.value);
  for (const trace of traces) add(trace.value);
  return [...names].sort(compareNames);
}

/** A result at the capacitances' numbers. */
function numbered(value) {
  return withCoefficients(value, Object.fromEntries(resultSymbols(value, value?.variable || 'z').map((name) => [name, capacitance(name)])));
}

/** Marked one time a frame when a slider moves: one undo step a finished
 *  adjustment (changed), as the Bode graph's Values. The values join the
 *  design immediately: that undo step closes before the next frame. */
function saveValues() {
  joinDesign();
  if (saveFrame) return;
  saveFrame = requestAnimationFrame(() => {
    saveFrame = 0;
    changed();
  });
}

let shownRows = '';
/** The Capacitances rows: rebuilt only when the symbols change, so a
 *  slider being dragged is never replaced under the pointer. */
function renderValues({ force = false } = {}) {
  const host = section.querySelector('.sc-values');
  const names = shownSymbols();
  host.hidden = !names.length;
  const rows = host.querySelector('.sc-value-rows');
  const key = names.join('\n');
  if (!force && key === shownRows && rows.children.length) return;
  shownRows = key;
  const gains = gainSymbols();
  rows.replaceChildren(...names.map((name) => valueRow({
    name,
    tex: symbolText(name),
    value: capacitance(name),
    // A gain from 1 to 10^6; a capacitance three decades either way of 1.
    min: gains.has(name) ? 0 : -3 * PER_DECADE,
    max: gains.has(name) ? 6 * PER_DECADE : 3 * PER_DECADE,
    onValue: (number) => {
      settings().values[name] = number;
      saveValues();
      renderRoots();
      renderPlots();
    },
  })));
}

// ----- deriving --------------------------------------------------------------------------

/** Derive in the worker thread (analysis-busy.js), with its Stop and
 *  progress. Where no worker starts, derive here. A run that goes on
 *  stops instead. */
async function derive() {
  if (stopDerive()) return;
  const s = settings();
  const ports = { input: s.input || undefined, output: s.output || undefined, readout: s.readout || undefined, sampling: s.sampling === 'slot' ? 'slot' : undefined };
  const options = { ...ports, noise: !!s.noise };
  const circuit = editor.circuit;
  const reading = readDrawing(phaseSignature);
  const outcome = await analyzeInThread({ type: 'switched-cap', circuit: circuit.toJSON(), options, strays: !!s.strays }, analysisDialog.querySelector('.sc-derive'));
  if (outcome.stopped || editor.circuit !== circuit) return;
  if (outcome.here) {
    deriving(() => {
      const result = analyzeSwitchedCap(editor.circuit, options);
      // The plates' strays, when asked for: H(z) again per plate node.
      showDerived(result, result.ok && s.strays ? switchedCapStrays(editor.circuit, ports) : null, readDrawing(phaseSignature));
    });
    return;
  }
  if (outcome.error) showDerived({ ok: false, error: `analysis failed: ${outcome.error}` }, null, reading);
  else showDerived(outcome.result.result, outcome.result.strays, reading);
}

/** The phases as one string: the analysis reads them too, beside what
 *  analysisSignature holds. */
function phaseSignature(circuit) {
  const phases = switchedCapPhases(circuit);
  return JSON.stringify(phases.ok ? [phases.slots, phases.states.map((state) => [state.name, state.end, [...state.closed].sort()])] : phases.error);
}

/** Show a derived `result` and its `strays`, of the drawing at `reading`
 *  (readDrawing). */
function showDerived(result, strays, reading) {
  latest = { reading, result, strays };
  if (result.ok) addTrace(result);
  renderResult();
  runCalculator();
  renderPlots();
  if (result.ok) offerPlots();
}

/** A result onto the graph, as a Derive adds its gain to the Bode graph:
 *  the same equation again replaces its trace. A trace is named by its ratio
 *  (V_OUT/V_IN), as the signal-flow graph's; the equation is its identity. */
function addTrace(result) {
  const existing = traces.find((trace) => !trace.held && trace.equation === result.equation);
  // In w (sampled each slot) a step is a slot: S a period on the graph's axis.
  const stepping = { variable: result.variable, steps: result.sampling === 'slot' ? result.slots : 1 };
  if (existing) {
    Object.assign(existing, { value: result.value, gains: result.gains, on: true }, stepping);
    return;
  }
  const color = freeTraceColor(new Set(traces.map((trace) => trace.color)), traces.length);
  traces.push({ id: `sc-${traces.length}-${result.equation}`, label: result.label, equation: result.equation, color, value: result.value, gains: result.gains, on: true, ...stepping });
  // The design keeps its held copies, and they come back with it.
  restoreHolds();
}

/** What Derive found: the equation (or why there is none), and its poles
 *  and zeros at the capacitances' numbers. */
function renderResult() {
  const host = section.querySelector('.sc-results');
  section.querySelector('.sc-stale').hidden = !latest || readingCurrent(latest.reading, phaseSignature);
  renderNoise();
  renderStrays();
  if (!latest) { host.replaceChildren(); renderValues(); return; }
  const { result } = latest;
  if (!result.ok) {
    host.replaceChildren(el('div', { class: 'analysis-error sc-error', role: 'status', text: result.error }));
    renderValues();
    return;
  }
  host.replaceChildren(
    el('div', { class: 'sc-equation' }, [math(result.equation, true)]),
    el('p', { class: 'field-hint' }, result.sampling === 'slot'
      ? ['Read at the end of ', phaseName(result.states[result.readout].name), '. The input is sampled at each slot, as it is at each phase\'s end: ', math(`w = z^{1/${result.slots}}`), ', one slot of the timing diagram.']
      : ['Read at the end of ', phaseName(result.states[result.readout].name), '. The input is sampled one time each period and held through all phases: ', math('z'), ', one period.']),
    el('div', { class: 'sc-roots' }),
  );
  renderRoots();
  renderValues();
}

function renderRoots() {
  const host = section?.querySelector('.sc-roots');
  if (!host || !latest?.result.ok) return;
  const roots = numericRootsOf(numbered(latest.result.value));
  const variable = latest.result.variable || 'z';
  const line = (label, items) => (items?.length ? el('p', { class: 'sc-root-line' }, [`${label}: `, items.map((root) => `${variable} = ${complexText(root)}`).join(', ')]) : null);
  host.replaceChildren(...[line('Poles', roots.poles), line('Zeros', roots.zeros)].filter(Boolean));
}

// ----- noise -----------------------------------------------------------------------------

/** A contributor's parts, for the canvas to light up (as the small-signal
 *  noise table's devices do). */
const partsOf = (row) => [...row.switches, ...row.capacitors];

/** Light up `parts` on the drawing when a row is pointed at. */
function emphasize(parts) {
  const next = parts || [];
  if (next.length === editor.equationEmphasis.length && next.every((ref, i) => ref === editor.equationEmphasis[i])) return;
  editor.equationEmphasis = next;
  render();
}

/** A table in the small-signal noise table's style: a row per contributor
 *  (the switches it samples through, the capacitors, the phase), then the
 *  total; `cells(row)` gives each row's value cells. */
function noiseTable(headers, rows, total, cells) {
  const th = (content, attrs = {}) => el('th', attrs, [content]);
  const value = (cell) => el('td', { class: 'sc-noise-value' }, [cell]);
  const head = el('tr', {}, [th('Switches', { scope: 'col' }), th('Capacitors', { scope: 'col' }), th('Phase', { scope: 'col' }), ...headers.map((header) => th(header, { scope: 'col', class: 'sc-noise-value' }))]);
  const body = rows.map((row) => el('tr', { 'data-components': partsOf(row).join(' ') }, [
    th(row.switches.join(', '), { scope: 'row' }),
    el('td', {}, [math(row.capacitors.map(symbolText).join(',\\ '))]),
    el('td', {}, [phaseName(row.phaseName)]),
    ...cells(row).map(value),
  ]));
  const totalRow = el('tr', { class: 'sc-noise-total' }, [th('Total', { scope: 'row', colspan: '3' }), ...cells(total).map(value)]);
  const table = el('table', {}, [el('thead', {}, [head]), el('tbody', {}, [...body, totalRow])]);
  table.addEventListener('pointerover', (ev) => {
    const row = ev.target.closest?.('tr[data-components]');
    emphasize(row ? row.dataset.components.split(' ') : []);
  });
  table.addEventListener('pointerleave', () => emphasize([]));
  return el('div', { class: 'analysis-noise-table sc-noise-table' }, [el('div', { class: 'analysis-noise-table-scroll' }, [table])]);
}

/** The noise section: off, a hint; on, each contributor in symbols. */
function renderNoise() {
  const host = section?.querySelector('.sc-noise-result');
  if (!host) return;
  const on = !!settings().noise;
  section.querySelector('#sc-noise-on').checked = on;
  section.querySelector('.sc-calc').hidden = !on;
  const result = latest?.result;
  if (!on || !result?.ok) { host.replaceChildren(); return; }
  const noise = result.noise;
  if (!noise) { host.replaceChildren(el('p', { class: 'field-hint', text: 'Derive to work it out.' })); return; }
  if (!noise.ok) { host.replaceChildren(el('p', { class: 'field-hint', role: 'status', text: noise.error })); return; }
  host.replaceChildren(noiseTable(
    [math('\\frac{\\overline{v^2_{n,in}}}{kT}')],
    noise.contributors,
    noise.total,
    (row) => [math(transferTex(row.input, 'z', { symbolicLead: true }))],
  ));
}

/** The plate parasitics: each node a capacitor plate sits on, the plates
 *  and parts there, and H(z) with a stray C_p there -- or none, the node
 *  always held. */
function renderStrays() {
  const host = section?.querySelector('.sc-stray-result');
  if (!host) return;
  const on = !!settings().strays;
  section.querySelector('#sc-stray-on').checked = on;
  const result = latest?.result;
  if (!on || !result?.ok) { host.replaceChildren(); return; }
  const strays = latest.strays;
  if (!strays) { host.replaceChildren(el('p', { class: 'field-hint', text: 'Derive to work it out.' })); return; }
  if (!strays.ok) { host.replaceChildren(el('p', { class: 'field-hint', role: 'status', text: strays.error })); return; }
  const th = (content, attrs = {}) => el('th', attrs, [content]);
  const plates = (row) => [...new Set(row.plates.map((plate) => plate.slice(0, plate.lastIndexOf('.'))))];
  const body = [...strays.nodes].sort((a, b) => Number(!!b.sensitive) - Number(!!a.sensitive)).map((row) => el('tr', { 'data-components': row.parts.join(' ') }, [
    th(row.name ? math(row.name) : row.parts.join(', '), { scope: 'row' }),
    el('td', {}, [math(plates(row).map(symbolText).join(',\\ '))]),
    el('td', {}, [row.error ? row.error : row.sensitive ? math(row.tex, true) : 'none']),
  ]));
  const table = el('table', {}, [
    el('thead', {}, [el('tr', {}, [th('Node', { scope: 'col' }), th('Plates', { scope: 'col' }), th(el('span', {}, [math('H(z)'), ' with ', math(STRAY), ' there']), { scope: 'col' })])]),
    el('tbody', {}, body),
  ]);
  table.addEventListener('pointerover', (ev) => {
    const row = ev.target.closest?.('tr[data-components]');
    emphasize(row ? row.dataset.components.split(' ') : []);
  });
  table.addEventListener('pointerleave', () => emphasize([]));
  host.replaceChildren(el('div', { class: 'analysis-noise-table sc-stray-table' }, [el('div', { class: 'analysis-noise-table-scroll' }, [table])]));
}

// The calculator's defaults: a capacitance 1 pF, a gain 60 dB, 27 °C, 1 MHz.
const CALC_DEFAULTS = { capacitance: '1p', gain: '1000', celsius: '27', fs: '1M' };

const calc = () => (settings().calc ||= { values: {} });

/** A field's number (SI suffixes and arithmetic, as the calculator takes
 *  them), or NaN. */
function fieldNumber(text) {
  try { return Number(calculate(String(text)).value); } catch { return NaN; }
}

/** The calculator's fields: a value for each symbol, the temperature, f_s. */
function renderCalculatorFields() {
  const host = section?.querySelector('.sc-calc-fields');
  if (!host) return;
  const result = latest?.result;
  const symbols = result?.ok ? result.symbols : [];
  const gains = new Set(result?.gains || []);
  const field = (label, value, placeholder, onInput, unit) => {
    const input = el('input', { type: 'text', class: 'sc-calc-field', value: value ?? '', placeholder, 'aria-label': plainTexText(label) });
    // Applied after entered; the fields stay as they are, focus too.
    onFieldCommit(input, (text) => { onInput(text.trim()); changed(); calculatorResult(); });
    return el('div', { class: 'sc-calc-row' }, [el('span', { class: 'signal-flow-source-name' }, [math(label)]), input, el('span', { class: 'sc-calc-unit', text: unit })]);
  };
  host.replaceChildren(
    ...symbols.map((name) => field(symbolText(name), calc().values[name], gains.has(name) ? CALC_DEFAULTS.gain : CALC_DEFAULTS.capacitance, (text) => { if (text) calc().values[name] = text; else delete calc().values[name]; }, gains.has(name) ? '' : 'F')),
    field('T', calc().celsius, CALC_DEFAULTS.celsius, (text) => { calc().celsius = text; }, '°C'),
    field('f_s', calc().fs, CALC_DEFAULTS.fs, (text) => { calc().fs = text; }, 'Hz'),
  );
  const linked = sizedCapacitors();
  section.querySelector('.sc-calc-sizing').hidden = !linked.length;
}

// ----- the sizing table ------------------------------------------------------------------

/** The calculator's symbols that are a capacitor's own (its refdes, its
 *  value a number or none), each with its part: what the sizing table's
 *  Value column holds. A shared symbol (C_S) is no one part's value. */
function sizedCapacitors() {
  const result = latest?.result;
  if (!result?.ok) return [];
  const gains = new Set(result.gains || []);
  return result.symbols.flatMap((name) => {
    const part = editor.circuit.components.get(name);
    return !gains.has(name) && result.capacitors.includes(name) && part ? [{ name, part }] : [];
  });
}

/** A part's value as the calculator takes it (1 pF as 1p), or null when it
 *  is not a number. */
function calculatorText(value) {
  const text = String(value ?? '').replace(/\s+/g, '').replace(/F$/, '');
  return text && fieldNumber(text) > 0 ? text : null;
}

/** Each capacitor's value from the sizing table into its field. */
function readSizing() {
  const read = [];
  for (const { name, part } of sizedCapacitors()) {
    const text = calculatorText(part.value);
    if (!text) continue;
    calc().values[name] = text;
    read.push(name);
  }
  if (!read.length) { logLine('The sizing table has no values for these capacitors.', 'error'); return; }
  changed();
  runCalculator();
  logLine(`read ${read.join(', ')} from the sizing table`);
}

/** Each capacitor's field into the sizing table: one undo step. */
function writeSizing() {
  const values = sizedCapacitors().map(({ name }) => ({ name, farads: fieldNumber(calc().values[name] || CALC_DEFAULTS.capacitance) }));
  const bad = values.find(({ farads }) => !(farads > 0));
  if (bad) { logLine(`${bad.name}: ${calc().values[bad.name]} is not a capacitance`, 'error'); return; }
  if (!values.length) return;
  // A bare number can read as a coefficient; a unit keeps it a value.
  const done = commit(() => {
    for (const { name, farads } of values) setPartValue(editor.circuit, name, siResult(farads) || `${farads}F`);
    return true;
  });
  if (done) logLine(`wrote ${values.map(({ name }) => name).join(', ')} to the sizing table`);
}

/** A value with its unit, prefixed: 64.37 µV, 91.04 nV/√Hz. */
const volts = (value, unit) => siText(value, unit);

/** The numbers: each contributor's input-referred RMS and density, and
 *  their total, at the calculator's values. */
function runCalculator() {
  if (!section) return;
  renderCalculatorFields();
  calculatorResult();
}

/** The calculator's table, its fields left as they are. */
function calculatorResult() {
  const host = section?.querySelector('.sc-calc-result');
  if (!host) return;
  const numbers = calculatorNumbers();
  if (!numbers) { host.replaceChildren(); return; }
  const { figures } = numbers;
  if (!figures.ok) { host.replaceChildren(el('p', { class: 'field-hint', role: 'status', text: figures.error })); return; }
  host.replaceChildren(noiseTable(['RMS', 'Density'], figures.contributors, figures.total, (row) => [volts(row.rms, 'V'), volts(row.density, 'V/√Hz')]));
}

/** The calculator's figures at its numbers: { figures, values, celsius,
 *  fs }, or null with the noise off or nothing derived. */
function calculatorNumbers() {
  const result = latest?.result;
  if (!settings().noise || !result?.ok) return null;
  const gains = new Set(result.gains || []);
  const values = Object.fromEntries(result.symbols.map((name) => [name, fieldNumber(calc().values[name] || (gains.has(name) ? CALC_DEFAULTS.gain : CALC_DEFAULTS.capacitance))]));
  const s = settings();
  const celsius = fieldNumber(calc().celsius || CALC_DEFAULTS.celsius);
  const fs = fieldNumber(calc().fs || CALC_DEFAULTS.fs);
  const figures = switchedCapNoiseFigures(editor.circuit, {
    input: s.input || undefined, output: s.output || undefined, readout: s.readout || undefined,
    symbols: result.symbols, gains: result.gains, values, celsius, fs,
  });
  return { figures, values, gains, celsius, fs };
}

/**
 * The calculator's numbers on the drawing as the kT/C noise table
 * (figure-annotate.js): a row per contributor -- its switches, capacitors,
 * phase, RMS and density -- the total under a rule, and the numbers they
 * were worked out at. Annotating again rewrites the table there.
 */
function annotateNoise() {
  const numbers = calculatorNumbers();
  if (!numbers?.figures.ok) return;
  const { figures, values, gains, celsius, fs } = numbers;
  const words = (text) => `\\text{${text}}`;
  const phase = (name) => (/^\$.*\$$/.test(name) ? name.replace(/^\$+|\$+$/g, '') : words(name));
  const cells = (row) => [words(volts(row.rms, 'V')), `${words(volts(row.density, 'V'))}/\\sqrt{\\mathrm{Hz}}`];
  const rows = [
    [words('Switches'), words('Capacitors'), words('Phase'), words('RMS'), words('Density')].join(' & '),
    '\\hline',
    ...figures.contributors.map((row) => [words(row.switches.join(', ')), row.capacitors.map(symbolText).join(',\\ '), phase(row.phaseName), ...cells(row)].join(' & ')),
    '\\hline',
    [words('Total'), '', '', ...cells(figures.total)].join(' & '),
  ];
  const at = Object.entries(values).map(([name, value]) => `${symbolText(name)} = ${gains.has(name) ? numberText(value) : words(volts(value, 'F'))}`);
  rows.push(`${words('At ')} T = ${words(`${numberText(celsius)} °C`)},\\ f_{s} = ${words(volts(fs, 'Hz'))}${at.length ? `,\\ ${at.join(',\\ ')}` : ''}`);
  const { updated } = annotateMathFigure({ kind: 'noise', source: 'switched-cap', text: rows.join('\n'), columns: 'lllrr' });
  logLine(updated ? 'updated the kT/C noise table' : 'annotated the kT/C noise table');
}

// ----- the graph -------------------------------------------------------------------------

/** A live trace's name beside its held copies: its Values now for the
 *  names theirs give. */
function liveLabel(trace) {
  return liveName(trace.label, traces.filter((t) => t.held?.of === trace.equation).flatMap((t) => differingNames(t.held.values, capacitance)), capacitance, { tex: symbolText });
}

/** A held trace's name: the Values it was held at that differ from now
 *  (plain numbers: the capacitances are relative, as their sliders are). */
function heldLabel(trace) {
  return heldName(trace.held.base, differing(trace.held.values, capacitance, { tex: symbolText }));
}

// Held traces are saved with the design (trace-hold.js): a record each, by
// the equation it was held from. It becomes a trace as that one comes back;
// the traces drawn, each held one named by the values it was held at.
const { holds, holdsChanged, label: traceLabel, shown: shownTraces, restore: restoreHolds } = heldTraces('switched-cap', {
  traces: () => traces, heldLabel, liveLabel, heldFrom, liveOf: (trace) => trace.equation,
});

/** Hold a trace: a copy at the values now, in a color of its own. */
function holdTrace(trace) {
  const values = Object.fromEntries(resultSymbols(trace.value, trace.variable || 'z').map((name) => [name, capacitance(name)]));
  const color = freeTraceColor(new Set(traces.map((t) => t.color)), traces.length);
  const record = { key: holdKey(), of: trace.equation, base: trace.label, color, values };
  holdsChanged([...holds(), record]);
  traces.push(heldFrom(record, trace));
  renderPlots();
}

/** A held trace from its record and the live trace it was held from. */
function heldFrom(record, live) {
  return { ...live, id: `${live.id}\n${record.key}`, value: withCoefficients(live.value, record.values), gains: [], color: record.color, on: record.on !== false, held: { values: record.values, base: record.base, key: record.key, of: record.of } };
}


/** The graph's plot: the shown traces at the numbers, magnitude or phase. */
function graphPlot(quantity = 'magnitude') {
  const shown = shownTraces();
  if (!shown.length) return null;
  return responsePlot(shown.map((trace) => ({ ...trace, value: numbered(trace.value), variable: trace.variable || 'z' })), 'z', { quantity });
}

const stackedGraphs = () => (graphs ||= bodeGraphPair());

/** The Plots window's view of this mode: as the Bode graph -- magnitude
 *  over phase, a legend to show or take off each trace, then Clear and
 *  Annotate graph. */
function renderPlots() {
  if (!plotsEl) return;
  const head = plotsEl.querySelector('.sc-plots-head');
  const host = plotsEl.querySelector('.sc-graph');
  plotsEl.querySelector('.sc-plots-empty').hidden = traces.length > 0;
  head.hidden = true;
  const plot = graphPlot();
  showBodeGraphs(host, stackedGraphs(), plot ? { magnitude: responseSpec(plot), phase: responseSpec(graphPlot('phase')) } : null, traces.length > 0);
  bodeGraphFooter({
    legend: plotsEl.querySelector('.sc-legend'),
    actions: plotsEl.querySelector('.sc-plots-actions'),
    traces,
    label: traceLabel,
    holds,
    holdsChanged,
    hold: holdTrace,
    redraw: renderPlots,
    setTraces: (next) => { traces = next; renderValues(); renderPlots(); },
    annotate: annotateGraph,
    ready: !!plot,
    state: graphChoice,
  });
}

// Annotate puts the phase under the magnitude, one frequency axis for both
// (with phase, the default).
const graphChoice = { phase: true };

/** The graph on the drawing, as the Bode graph's: its magnitude, with
 *  `phase` over its phase in one plot (plot-panes.js magnitudeOverPhase). */
function annotateGraph({ phase = graphChoice.phase } = {}) {
  const plot = phase ? magnitudeOverPhase(graphPlot('magnitude'), graphPlot('phase')) : graphPlot('magnitude');
  if (plot) placeResponsePlot(plot, shownTraces(), { source: 'switched-cap', view: graphs?.magnitude?.zoom() });
}

/** A switched-cap plot on the drawing at the capacitances now (Update
 *  plot): its curves by name, or why not. */
function scPlotUpdate(plot) {
  if (!latest) return { error: 'derive the circuit first (Shift+S)' };
  const matched = plot.kind === 'response' ? matchPlotTraces(plot, traces.map((trace) => ({ ...trace, label: trace.held ? heldLabel(trace) : liveLabel(trace) }))) : null;
  if (!matched) return { error: 'its traces are no longer on the graph' };
  const of = (quantity) => responsePlot(matched.map((trace) => ({ ...trace, value: numbered(trace.value), variable: trace.variable || 'z' })), 'z', { quantity });
  const next = plot.traces.some((trace) => trace.phaseOf !== undefined) ? magnitudeOverPhase(of('magnitude'), of('phase')) : of(plot.quantity === 'phase' ? 'phase' : 'magnitude');
  return next ? { plot: next, shown: matched } : { error: 'its traces are no longer on the graph' };
}

// ----- the drawing -----------------------------------------------------------------------

/** The equation on the drawing as the switched-cap table
 *  (figure-annotate.js): the transfer function and the phase it is read
 *  at, and with the noise worked out, the input-referred kT/C noise.
 *  Annotating again rewrites the table there. */
function annotate() {
  const table = switchedCapTable(latest?.result);
  if (!table) return;
  const { updated } = annotateMathFigure(table);
  logLine(updated ? 'updated the equation table' : 'annotated the equation table');
}

// ----- install ---------------------------------------------------------------------------

/** The settings came back from undo or redo: the form, the values, the
 *  plots, and the calculator show them again. */
export function switchedCapSettingsRestored() {
  if (!section) return;
  if (!section.hidden) {
    fillForm();
    renderResult();
    renderValues({ force: true });
    runCalculator();
  }
  renderPlots();
}

export function installSwitchedCapUi() {
  const select = (id, key) => el('select', { id, onchange: (ev) => { settings()[key] = ev.target.value; changed(); } });
  const row = (label, id, control) => el('div', { class: 'signal-flow-source' }, [el('label', { for: id, class: 'signal-flow-source-name', text: label }), control]);
  section = el('div', { id: 'analysis-switched-cap', class: 'signal-flow-section sc-section', hidden: true }, [
    el('p', { class: 'analysis-intro', text: 'Derive gives the exact H(z) from the phases of the timing diagram. It also gives the kT/C noise if you tick it.' }),
    el('fieldset', { class: 'analysis-approximations' }, [
      el('legend', { text: 'Signals' }),
      row('Input', 'sc-input', select('sc-input', 'input')),
      row('Output', 'sc-output', select('sc-output', 'output')),
      row('Read at', 'sc-readout', select('sc-readout', 'readout')),
      el('p', { class: 'field-hint', text: 'A port of any kind, or any net.' }),
      row('Input sampled', 'sc-sampling', el('select', { id: 'sc-sampling', onchange: (ev) => { settings().sampling = ev.target.value; changed(); } }, [
        el('option', { value: '', text: 'one time each period' }),
        el('option', { value: 'slot', text: 'at each slot' }),
      ])),
      el('p', { class: 'field-hint', text: 'One time each period: one sample in each clock period, held during all phases. This is the same as a sample-and-hold at the input. The result is H(z), with z one period.' }),
      el('p', { class: 'field-hint', text: 'At each slot: the input at the end of each phase, which can change during the period. The result is H(w), with w one slot of the timing diagram. If the circuit samples at several phases, the result is an average, with notches at multiples of the clock.' }),
    ]),
    el('fieldset', { class: 'analysis-approximations' }, [el('legend', { text: 'Phases' }), el('div', { class: 'sc-phases' })]),
    el('p', { class: 'analysis-stale sc-stale', hidden: true, text: 'The circuit changed after the analysis derived this result.' }),
    el('div', { class: 'sc-results', 'aria-live': 'polite' }),
    el('fieldset', { class: 'analysis-approximations sc-noise' }, [
      el('legend', { text: 'Noise' }),
      el('label', { class: 'sc-noise-toggle' }, [
        el('input', { type: 'checkbox', id: 'sc-noise-on', onchange: (ev) => { settings().noise = ev.target.checked; changed(); if (ev.target.checked && latest?.result.ok && !latest.result.noise) derive(); else { renderNoise(); runCalculator(); } } }),
        ' kT/C noise with each Derive',
      ]),
      el('div', { class: 'sc-noise-result' }),
      el('p', { class: 'field-hint', text: 'The switch noise is kT/C for each phase. The table refers it to the input. The table does not include the op-amp noise.' }),
    ]),
    el('fieldset', { class: 'analysis-approximations sc-strays' }, [
      el('legend', { text: 'Plate parasitics' }),
      el('label', { class: 'sc-noise-toggle' }, [
        el('input', { type: 'checkbox', id: 'sc-stray-on', onchange: (ev) => { settings().strays = ev.target.checked; changed(); if (ev.target.checked && latest?.result.ok && !latest.strays) derive(); else renderStrays(); } }),
        ' Stray capacitance at each plate\'s node with each Derive',
      ]),
      el('div', { class: 'sc-stray-result' }),
      el('p', { class: 'field-hint', text: 'A capacitance from the node to ground. It has no effect on a node that the input, ground, a virtual ground, or an output always sets.' }),
    ]),
    el('fieldset', { class: 'analysis-approximations sc-calc', hidden: true }, [
      el('legend', { text: 'Noise calculator' }),
      el('div', { class: 'sc-calc-fields' }),
      el('div', { class: 'signal-flow-graph-actions sc-calc-sizing', hidden: true }, [
        el('button', { type: 'button', class: 'sc-calc-read', text: 'From sizing', title: 'Read the capacitances from the sizing table', onclick: readSizing }),
        el('button', { type: 'button', class: 'sc-calc-write', text: 'To sizing', title: 'Write the capacitances to the sizing table', onclick: writeSizing }),
      ]),
      el('div', { class: 'sc-calc-result', 'aria-live': 'polite' }),
      el('p', { class: 'field-hint', text: 'The input-referred RMS noise in the band up to f_s/2, and its white-noise density.' }),
    ]),
    el('fieldset', { class: 'analysis-approximations signal-flow-coefficients sc-values', hidden: true }, [
      el('legend', { text: 'Values' }),
      el('div', { class: 'signal-flow-coefficient-rows sc-value-rows' }),
      el('p', { class: 'field-hint', text: 'The plots, the poles, and the zeros use these numbers. The equation stays symbolic.' }),
    ]),
  ]);
  // What this mode puts on the drawing, in the window's Annotate menu.
  registerPlotUpdater('switched-cap', scPlotUpdate);
  registerAnnotations('switched-cap', () => [
    { label: 'Equations', identity: { kind: 'equations', source: 'switched-cap' }, available: !!latest?.result.ok, run: annotate },
    { label: 'kT/C noise table', identity: { kind: 'noise', source: 'switched-cap' }, available: !!calculatorNumbers()?.figures.ok, run: annotateNoise },
    { label: 'Bode plot', identity: { kind: 'plot', source: 'switched-cap', key: /^response::/ }, available: !!graphPlot(), run: () => annotateGraph({ phase: true }) },
  ]);
  // The drawing can have changed when the window was open.
  const actions = [modeDerive(section, { className: 'sc-derive', derive, refill: () => {
    fillForm();
    if (latest) section.querySelector('.sc-stale').hidden = readingCurrent(latest.reading, phaseSignature);
  } })];
  registerAnalysisMode({
    mode: 'switched-cap',
    label: 'Switched-cap',
    hint: 'Switched-capacitor analysis',
    title: 'Switched-capacitor analysis',
    section,
    actions,
    suggested,
    shown: () => { fillForm(); renderResult(); runCalculator(); },
  });
  // Its view in the Plots window, laid out as the Bode graph's.
  plotsEl = el('div', { class: 'sc-plots-view' }, [
    el('p', { class: 'field-hint sc-plots-empty', text: inputText('To plot the response, derive a switched-capacitor circuit (Shift+S, Switched-cap).') }),
    el('div', { class: 'signal-flow-graph-head sc-plots-head', hidden: true }),
    el('div', { class: 'sc-graph' }),
    el('div', { class: 'signal-flow-legend sc-legend' }),
    el('div', { class: 'signal-flow-graph-actions sc-plots-actions', hidden: true }),
  ]);
  installPlotsWindow({ mode: 'switched-cap', view: plotsEl, shown: () => renderPlots() });
  // Another design starts with none of this one's results.
  onDocumentShown(() => {
    latest = null;
    traces = [];
    if (!section.hidden) { fillForm(); renderResult(); runCalculator(); }
    renderPlots();
  });
}
