/**
 * The analysis window's logic mode: a drawing of gates, multiplexers,
 * tri-states, flip-flops, and latches as its truth table -- a state
 * transition table with flip-flops or latches -- and each output and next
 * state as a minimized sum of products (core/analysis/logic.js). The
 * inputs and outputs are found in the drawing. The window lists them before Derive; only
 * a clock the drawing leaves open (a gated clock) is chosen here, and
 * saved with the design. Annotate puts the table, or the equations, on the
 * drawing.
 */

import { analyzeLogic, logicNameTex } from '../core/analysis/logic.js';
import { modeDerive, registerAnalysisMode } from './signal-flow-ui.js';
import { editor } from './editor-state.js';
import { markSettingsChanged, onDocumentShown } from './main.js';
import { logLine } from './status-bar-ui.js';
import { element as el, mathSpan } from './dom.js';
import { annotateMathFigure } from './figure-annotate.js';
import { logicEquations, logicTable, logicTableFits } from '../core/analysis/annotation-tables.js';
import { registerAnnotations } from './annotate-menu.js';
import { deriving } from './analysis-busy.js';

const LOGIC_TYPES = /^(inverter|buffer|tristate_inverter|tristate_buffer|mux|(and|nand|or|nor|xor|xnor)[23]_gate|dff.*|latch.*)$/;
const ANALOG_TYPES = /^(nmos|pmos|nmosb|pmosb|npn|pnp|resistor|capacitor|inductor|transformer|current_source|voltage_source|vccs|vcvs|opamp.*|gm.*|diode|switch_.*|tf_.*|gain|signal_.*)$/;

let section = null;
let latest = null; // { revision, result }

// The clock input, where the drawing leaves it open: saved with the design
// (analysisValues.logic) after chosen.
const chosenClock = () => editor.circuit.analysisValues.logic?.clock || undefined;
function chooseClock(name) {
  editor.circuit.analysisValues.logic = name ? { clock: name } : undefined;
  if (!name) delete editor.circuit.analysisValues.logic;
  markSettingsChanged();
  renderSignals();
  if (latest) derive();
}
const analyzed = () => analyzeLogic(editor.circuit, { clock: chosenClock() });

/** A drawing the mode suits: logic parts and nothing analog. */
function suggested(circuit) {
  const parts = [...circuit.components.values()];
  return parts.some((c) => LOGIC_TYPES.test(c.type)) && !parts.some((c) => ANALOG_TYPES.test(c.type));
}

const math = (tex, display = false) => mathSpan(tex, 'logic-math', display);

/** The table's columns: the state then the inputs, the next state then the outputs. */
function columnsOf(result) {
  return {
    left: [...result.states.map((state) => logicNameTex(state.name)), ...result.inputs.map((input) => logicNameTex(input.name))],
    right: [...result.states.map((state) => state.next), ...result.outputs.map((output) => logicNameTex(output.name))],
  };
}

/** What the drawing gives: its inputs, outputs, state, and clock. */
function renderSignals() {
  const host = section.querySelector('.logic-signals');
  const result = analyzed();
  // Where the drawing leaves the clock open (a gated clock): a choice.
  const choices = result.clockChoices || [];
  const picker = choices.length > 1 || chosenClock() ? [el('div', { class: 'signal-flow-source' }, [
    el('label', { for: 'logic-clock', class: 'signal-flow-source-name', text: 'Clock' }),
    el('select', { id: 'logic-clock', onchange: (ev) => chooseClock(ev.target.value) }, [
      el('option', { value: '', text: choices.length > 1 ? 'pick the clock' : 'found in the drawing' }),
      ...[...new Set([...choices, ...(chosenClock() ? [chosenClock()] : [])])].map((name) => el('option', { value: name, text: name, selected: name === chosenClock() })),
    ]),
  ])] : [];
  if (!result.ok) {
    host.replaceChildren(...picker, el('p', { class: 'field-hint', text: result.error }));
    return;
  }
  const list = (label, names) => el('div', { class: 'logic-signal-row' }, [
    el('span', { class: 'signal-flow-source-name', text: label }),
    el('span', { class: 'logic-signal-names' }, names.length ? names.flatMap((name, i) => [...(i ? [', '] : []), math(logicNameTex(name))]) : ['none']),
  ]);
  host.replaceChildren(
    list('Inputs', result.inputs.map((input) => input.name)),
    list('Outputs', result.outputs.map((output) => output.name)),
    ...(result.states.length ? [list('State', result.states.map((state) => state.name))] : []),
    ...(picker.length ? picker : result.clock ? [list('Clock', [`${result.clock.name}`])] : []),
    el('p', { class: 'field-hint', text: 'The input and output ports, and the pins that are not connected. A pin input that is not connected is an input. A pin output that is not connected is an output.' }),
  );
}

/** Derive, with the analysis window's busy dots up when it runs. */
function derive() {
  deriving(deriveNow);
}

function deriveNow() {
  const result = analyzed();
  latest = { revision: editor.modelRevision, result };
  renderResult();
  if (!result.ok) logLine(`Logic analysis: ${result.error}`, 'error');
}

function renderResult() {
  if (!section) return;
  const host = section.querySelector('.logic-results');
  section.querySelector('.logic-stale').hidden = !latest || latest.revision === editor.modelRevision;
  if (!latest) { host.replaceChildren(); return; }
  const { result } = latest;
  if (!result.ok) {
    host.replaceChildren(el('div', { class: 'analysis-error', role: 'status', text: result.error }));
    return;
  }
  const { left, right } = columnsOf(result);
  const head = el('tr', {}, [
    ...left.map((tex) => el('th', { scope: 'col' }, [math(tex)])),
    ...right.map((tex, i) => el('th', { scope: 'col', class: i === 0 ? 'logic-first-out' : undefined }, [math(tex)])),
  ]);
  const body = result.rows.map((row) => el('tr', {}, [
    ...[...row.states, ...row.inputs].map((v) => el('td', { text: String(v) })),
    ...[...row.next, ...row.outputs].map((v, i) => el('td', { class: `${i === 0 ? 'logic-first-out' : ''} ${v === 1 ? 'logic-high' : ''}`.trim() || undefined, text: String(v) })),
  ]));
  const title = result.sequential ? 'State transition table' : 'Truth table';
  const clock = result.clock ? `Each row is one step: ${result.clock.text[0].toLowerCase()}${result.clock.text.slice(1)}.${result.clock.gated ? ' The analysis takes the clocks as glitch-free.' : ''} ` : '';
  const latches = result.states.some((state) => state.latch) ? 'The next state of a latch is the value that it holds after its enable goes off. ' : '';
  host.replaceChildren(
    el('h3', { class: 'logic-title', text: title }),
    el('div', { class: 'analysis-noise-table logic-table' }, [el('div', { class: 'analysis-noise-table-scroll' }, [el('table', {}, [el('thead', {}, [head]), el('tbody', {}, body)])])]),
    ...(result.sequential ? [el('p', { class: 'field-hint', text: `${clock}${latches}The state is on the left. The next state (+) is on the right.` })] : []),
    el('h3', { class: 'logic-title', text: result.sequential ? 'Next state and outputs' : 'Outputs' }),
    el('div', { class: 'logic-expressions' }, result.expressions.map((expression) => el('div', { class: 'logic-expression' }, expression.tex
      ? [math(`${expression.name} = ${expression.tex}`, true)]
      : [math(expression.name), el('span', { class: 'field-hint', text: ' is Z or X in places: no expression.' })]))),
  );
}

/** Whether the table fits a table on the drawing. */
/** The table on the drawing: names over a rule, a row per combination,
 *  a gap between what goes in and what comes out. */
function annotateTable() {
  const result = latest?.result;
  const table = logicTable(result);
  if (!table) return;
  const { updated } = annotateMathFigure(table);
  logLine(updated ? `updated the ${result.sequential ? 'state' : 'truth'} table` : `annotated the ${result.sequential ? 'state' : 'truth'} table`);
}

/** The equations on the drawing, each name then its sum of products. */
function annotateEquations() {
  const table = logicEquations(latest?.result);
  if (!table) return;
  const { updated } = annotateMathFigure(table);
  logLine(updated ? 'updated the logic equations' : 'annotated the logic equations');
}

export function installLogicUi() {
  section = el('div', { id: 'analysis-logic', class: 'signal-flow-section logic-section', hidden: true }, [
    el('p', { class: 'analysis-intro', text: 'Derive gives the truth table and each output as a minimized sum of products. With flip-flops or latches, it gives a state table.' }),
    el('fieldset', { class: 'analysis-approximations' }, [el('legend', { text: 'Signals' }), el('div', { class: 'logic-signals' })]),
    el('p', { class: 'analysis-stale logic-stale', hidden: true, text: 'The circuit changed after the analysis derived this result.' }),
    el('div', { class: 'logic-results', 'aria-live': 'polite' }),
  ]);
  registerAnnotations('logic', () => [
    { label: 'Table', identity: { kind: 'table', source: 'logic' }, available: !!latest?.result.ok && logicTableFits(latest.result), run: annotateTable },
    { label: 'Equations', identity: { kind: 'equations', source: 'logic' }, available: !!latest?.result.ok && latest.result.expressions.some((expression) => expression.tex), run: annotateEquations },
  ]);
  // The drawing can have changed when the window was open.
  const actions = [modeDerive(section, { className: 'logic-derive', derive, refill: () => {
    renderSignals();
    if (latest) section.querySelector('.logic-stale').hidden = latest.revision === editor.modelRevision;
  } })];
  registerAnalysisMode({
    mode: 'logic',
    label: 'Logic',
    hint: 'Logic analysis',
    title: 'Logic analysis',
    section,
    actions,
    suggested,
    shown: () => { renderSignals(); renderResult(); },
  });
  // Another design starts with none of this one's results.
  onDocumentShown(() => {
    latest = null;
    if (!section.hidden) { renderSignals(); renderResult(); }
  });
}
