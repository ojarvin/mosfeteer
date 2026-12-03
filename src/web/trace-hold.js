/**
 * Held traces, as each analysis graph keeps them (the signal-flow, the
 * switched-cap, and the small-signal Bode graphs): a legend row's Hold puts
 * a copy of its trace on the graph at the numbers now, which the sliders
 * leave as it is. Each graph keeps its own copies, and the design keeps them;
 * this is where they are kept, their name, and their button.
 */

import { TRACE_COLORS } from '../core/analysis/signal-flow.js';
import { texToMathML } from '../core/render.js';
import { element as el } from './dom.js';
import { editor } from './editor-state.js';
import { markSettingsChanged } from './main.js';
import { numberText } from '../core/number-text.js';

/** An analysis's held traces as the design keeps them (`Circuit#windows.holds`,
 *  window-state.js): records, remade into traces as a Derive brings back
 *  the trace each was held from. */
function savedHolds(mode) {
  return editor.circuit.windows.holds?.[mode] || [];
}

/** Keep `records` as an analysis's held traces. */
function saveHolds(mode, records) {
  const holds = { ...(editor.circuit.windows.holds || {}) };
  if (records.length) holds[mode] = records;
  else delete holds[mode];
  editor.circuit.windows.holds = holds;
  markSettingsChanged();
}

/**
 * A graph's held traces for analysis `mode`: `traces()` the graph's list;
 * `heldLabel(trace)` and `liveLabel(trace)` name a held and a live one;
 * `liveOf(trace)` is what a record's `of` names a live trace by;
 * `heldFrom(record, live)` makes a held trace; `skip(record)` a record that
 * is not a trace of this list. Returns { holds, holdsChanged, label(trace),
 * shown(), restore() }: `shown()` the traces checked, each named, and
 * `restore()` the held traces whose live one is on the graph again (a
 * Derive brought it back). They are made from their records.
 */
export function heldTraces(mode, { traces, heldLabel, liveLabel, liveOf, heldFrom, skip = () => false }) {
  const holds = () => savedHolds(mode);
  const label = (trace) => (trace.held ? heldLabel(trace) : liveLabel(trace));
  return {
    holds,
    holdsChanged: (records) => saveHolds(mode, records),
    label,
    shown: () => traces().filter((trace) => trace.on).map((trace) => ({ ...trace, label: label(trace) })),
    restore() {
      const list = traces();
      for (const record of holds()) {
        if (skip(record) || list.some((trace) => trace.held?.key === record.key)) continue;
        const live = list.find((trace) => !trace.held && liveOf(trace) === record.of);
        if (live) list.push(heldFrom(record, live));
      }
    },
  };
}

/** A trace color none of `used` (a Set) has, else the next round the palette after `count` traces. */
export function freeTraceColor(used, count) {
  return TRACE_COLORS.find((candidate) => !used.has(candidate)) || TRACE_COLORS[count % TRACE_COLORS.length];
}

/** A new held trace's key, unlike any saved before. */
export const holdKey = () => `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A number as a held trace's name gives it: four digits. */
export const heldNumber = (value) => numberText(Number(value));

/** The numbers a trace was held at (`held`, by name) that differ from the
 *  sliders' now (`current(name)`), each as `tex(name) = format(value)`. */
export function differing(held, current, { tex = (name) => name, format = (_, value) => heldNumber(value) } = {}) {
  return Object.entries(held || {})
    .filter(([name, value]) => Math.abs(value - current(name)) > 1e-12 * Math.max(1, Math.abs(value)))
    .map(([name, value]) => `${tex(name)} = ${format(name, value)}`);
}

/** The names among a held trace's numbers (`held`) that differ from the
 *  sliders' now. */
export function differingNames(held, current) {
  return Object.entries(held || {}).filter(([name, value]) => Math.abs(value - current(name)) > 1e-12 * Math.max(1, Math.abs(value))).map(([name]) => name);
}

/** A live trace's name beside its held copies: its own, then its numbers
 *  now for the names its copies give (`names`), so each curve reads at
 *  what it was drawn. */
export function liveName(base, names, current, { tex = (name) => name, format = (_, value) => heldNumber(value) } = {}) {
  const notes = [...new Set(names)].map((name) => `${tex(name)} = ${format(name, current(name))}`);
  return notes.length ? `${base},\\ ${notes.join(',\\ ')}` : base;
}

/** A held trace's name: its own (TeX), then what differs (`a_r = 0.01`),
 *  or "held" when nothing does. */
export function heldName(base, notes) {
  return notes.length ? `${base},\\ ${notes.join(',\\ ')}` : `${base}\\ \\text{(held)}`;
}

/** A legend row's Hold button. */
export function holdButton(onHold, label = 'Hold this trace') {
  return el('button', { type: 'button', class: 'signal-flow-legend-hold', 'aria-label': label, title: 'Hold', text: 'Hold', onclick: onHold });
}

/** A legend row's Hold (for a live trace) and ×, at the row's end. */
export function legendActions(hold, remove) {
  return el('span', { class: 'signal-flow-legend-actions' }, [...(hold ? [hold] : []), remove]);
}

/**
 * A trace's legend row: a box that shows or hides it (a held one's choice
 * saved with it), its swatch, its TeX `label` in its color, Hold for a
 * live one, and ×. `holds()` and `holdsChanged(records)` are the graph's
 * held records; `onShow()` redraws after the box changes, `onRemove()`
 * takes the trace off (its held record already gone).
 */
export function traceLegendRow(trace, { label, holds, holdsChanged, onHold, onShow, onRemove }) {
  const check = el('input', { type: 'checkbox', 'aria-label': 'Show this trace' });
  check.checked = trace.on;
  check.addEventListener('change', () => {
    trace.on = check.checked;
    if (trace.held) holdsChanged(holds().map((record) => (record.key === trace.held.key ? { ...record, on: trace.on } : record)));
    onShow();
  });
  const name = el('span', { class: 'signal-flow-legend-math' });
  name.innerHTML = texToMathML(label);
  name.style.color = trace.color;
  // Found again to rename when the numbers move (signal-flow-ui.js).
  if (trace.held) name.dataset.hold = trace.held.key;
  else if (trace.id !== undefined) name.dataset.live = trace.id;
  const remove = el('button', { type: 'button', class: 'signal-flow-legend-remove', 'aria-label': 'Remove this trace', title: 'Remove', text: '×', onclick: () => {
    if (trace.held) holdsChanged(holds().filter((record) => record.key !== trace.held.key));
    onRemove();
  } });
  return el('div', { class: 'signal-flow-legend-row' }, [check, el('span', { class: 'signal-flow-swatch', style: `background:${trace.color}` }), name, legendActions(trace.held ? null : holdButton(onHold), remove)]);
}
