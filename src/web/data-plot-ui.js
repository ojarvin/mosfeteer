/**
 * Data plot (More menu): a text file's columns plotted on the drawing
 * (core/data-plot.js). A file is chosen, then a dialog shows how it reads --
 * the separator, decimal sign, and rows before the data, all guessed
 * (core/csv-data.js) and each changeable -- with the first rows as a table
 * and the columns to plot. Under that is the plot editor that a data plot's
 * settings (its right-click menu, or a double-click) show too: the plot to
 * look into -- drag pans, right-drag zooms to a box, the wheel zooms
 * (web/plot-view.js) -- each axis's name and scale, and each trace's name
 * and color or its removal. The plot keeps the zoom shown. The file is read
 * once: the design keeps the traces, never the file. Given a data plot, the
 * dialog adds a file's traces to that plot (Add file…), the plot's own shown
 * with them, or replaces them (Replace file…).
 */

import { element as el } from './dom.js';
import { MAX_DATA_TRACES, SUGGESTED_POINTS, columnX, readTable, suggestedEvery, tableTraces } from '../core/csv-data.js';
import { DATA_TRACE_COLORS, appendPlotTraces, expressionPlot, expressionTrace, fileUnits, inPlotUnits, movePlotTrace, placeDataPlot, removePlotTrace, replaceDataPlotTraces, setDataPlotAxis, setPlotCurveColors, setPlotCursors, setPlotLayout, setPlotTrace, setPlotTracesShown, setDataPlotView, takesFileTraces, leastEveryFor } from '../core/data-plot.js';
import { texToMathML } from '../core/render.js';
import { MAX_PLOT_EXTRA, MAX_PLOT_POINTS, normalizePlot } from '../core/model.js';
import { COLOR_PALETTE } from '../core/style.js';
import { ownTraceCount, paneSpecs, plotSpec } from '../core/plot-spec.js';
import { MAX_CURSOR_LABEL, MAX_PLOT_CURSORS, cursorCurves, cursorNumber, cursorReadings, cursorValue } from '../core/plot-cursors.js';
import { plainTex } from '../core/bode-figure.js';
import { createPaneGrid } from './plot-pane-grid.js';
import { expressionPoints, normalizeExpr } from '../core/expression-trace.js';
import { calculate } from '../core/calculator.js';
import { compactLayout, paneBeside, paneLayout, paneOfTrace, placeTrace, remapCursorPanes, swapPanes, withPaneLayout } from '../core/plot-panes.js';
import { editor } from './editor-state.js';
import { logLine } from './status-bar-ui.js';
import { canvasEl } from './elements.js';
import { clientToWorld } from './canvas-view.js';
import { afterRender, alignLabelColumn, commit, onDocumentShown, render, setLabelSelection, setSelection } from './main.js';
import { PLACE, floatingWindow } from './floating-window.js';
import { sweepPlotEditor } from './sweep-plot.js';
import { updatablePlot, updatePlot } from './signal-flow-ui.js';

/** Past this a file is refused rather than read into the page. */
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const PREVIEW_ROWS = 8;
const SEPARATORS = [[',', 'Comma'], [';', 'Semicolon'], ['\t', 'Tab'], [' ', 'Spaces']];

/** The files a data plot reads, by name. */
const DATA_FILE = /\.(csv|tsv|txt|dat|prn)$/i;

/** Open the dialog on `files` (the first, the others read with it or
 *  after it): `target` a data plot to read them into, `mode` 'add' to add
 *  their traces there rather than replace them. */
async function readDataFiles(files, target = null, mode = 'replace') {
  const big = files.find((file) => file.size > MAX_FILE_BYTES);
  if (big) {
    logLine(`${big.name} is ${Math.round(big.size / 1e6)} MB. A data plot can read a maximum of ${MAX_FILE_BYTES / 1e6} MB.`, 'error');
    return;
  }
  const read = await Promise.all(files.map(async (file) => ({ name: file.name, text: await file.text() })));
  openDataPlotDialog(read[0].text, read[0].name, target, { mode, more: read.slice(1) });
}

/** Ask for files, then open the dialog on them (readDataFiles' `target` and `mode`). */
export function chooseDataFile(target = null, mode = 'replace') {
  const input = el('input', { type: 'file', accept: '.csv,.tsv,.txt,.dat,.prn,text/csv,text/plain', multiple: true, hidden: true });
  input.addEventListener('change', () => {
    const files = [...(input.files || [])];
    input.remove();
    if (files.length) void readDataFiles(files, target, mode);
  }, { once: true });
  document.body.append(input);
  input.click();
}

/** A data file dropped on the drawing: a new plot's dialog, or dropped on
 *  a plot that takes traces from files, its traces added to that plot. */
function dropDataFile(ev) {
  const files = [...(ev.dataTransfer?.files || [])].filter((file) => DATA_FILE.test(file.name));
  if (!files.length || document.querySelector('dialog[open]')) return;
  ev.preventDefault();
  ev.stopPropagation();
  const at = clientToWorld(ev.clientX, ev.clientY);
  const onto = [...editor.circuit.labels.values()].find((label) => {
    if (!takesFileTraces(label)) return false;
    const box = label.bbox();
    return at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h;
  }) || null;
  settingsOpen?.close();
  void readDataFiles(files, onto, 'add');
}

const SCALES = [['linear', 'Linear'], ['log', 'Log']];
/** How a trace is drawn (expression-trace.js TRACE_DRAWS). */
const DRAWS = [['line', 'Line'], ['stairs', 'Stairs'], ['stems', 'Stems']];
/** The markers' kinds: their button text and key. */
const MARKERS = [['point', 'Point', 'm'], ['vertical', 'Vertical', 'v'], ['horizontal', 'Horizontal', 'h']];
const MARKER_NAMES = { point: 'Point', vertical: 'Vertical', horizontal: 'Horizontal' };
const capitalized = (name) => name[0].toUpperCase() + name.slice(1);

/** Swatches a row in the palette over a trace's color. */
const PALETTE_COLUMNS = 6;

/**
 * The palette's swatches (the style panel's) over `button`, the current
 * `color` right on top of it: a popover above the dialog that a click
 * outside or Escape closes. `pick(value)` hears the one chosen.
 */
function openPalette(button, color, pick) {
  const entries = Object.entries(COLOR_PALETTE);
  const palette = el('div', { class: 'swatches data-plot-swatches', popover: 'auto', role: 'radiogroup', 'aria-label': 'Color' }, entries.map(([name, value]) => el('button', {
    type: 'button', class: 'swatch', role: 'radio', 'data-value': name, 'aria-label': capitalized(name), title: capitalized(name),
    'aria-checked': String(value.toLowerCase() === String(color).toLowerCase()), style: `--swatch:${value}`,
    onclick: () => { palette.hidePopover(); pick(value); },
  })));
  palette.style.setProperty('--palette-columns', String(PALETTE_COLUMNS));
  // Escape closes the palette, not the dialog or window under it.
  const dialog = button.closest('dialog, .floating-window');
  const keepDialog = (ev) => { ev.preventDefault(); palette.hidePopover(); };
  palette.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') keepDialog(ev); });
  dialog.addEventListener('cancel', keepDialog);
  palette.addEventListener('toggle', (ev) => {
    if (ev.newState !== 'closed') return;
    dialog.removeEventListener('cancel', keepDialog);
    palette.remove();
    button.setAttribute('aria-expanded', 'false');
    button.focus({ preventScroll: true });
  });
  dialog.append(palette);
  palette.showPopover();
  button.setAttribute('aria-expanded', 'true');
  // The current swatch over the button, the whole palette kept on screen.
  const current = palette.querySelector('[aria-checked="true"]') || palette.querySelector('.swatch');
  const at = button.getBoundingClientRect();
  const own = current.getBoundingClientRect();
  const box = palette.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - box.width - 8, at.left + at.width / 2 - (own.left - box.left) - own.width / 2));
  const top = Math.max(8, Math.min(window.innerHeight - box.height - 8, at.top + at.height / 2 - (own.top - box.top) - own.height / 2));
  palette.style.left = `${left}px`;
  palette.style.top = `${top}px`;
  current.focus({ preventScroll: true });
}

/** A labeled select: `choices` [value, text]. */
function select(label, id, choices, value, onchange) {
  return el('label', { class: 'data-plot-field', for: id }, [
    el('span', { text: label }),
    el('select', { id, onchange: (ev) => onchange(ev.target.value) }, choices.map(([v, t]) => el('option', { value: v, text: t, selected: v === value }))),
  ]);
}

/**
 * The plot editor both dialogs show. `draft` is `{ x: { label, scale }, y:
 * { label, scale }, traces: [{ label, color, points, removed? }] }`, edited
 * in place, with `panes` and `share` (core/plot-panes.js: each pane's
 * axes and zoom; `x` and `y` are the first pane's) and each trace's
 * `pane`. `onRemove(trace)` takes a trace off (by default it is marked
 * removed); `onAxis(axis)` hears an axis edited by hand; `onMove()` hears
 * the traces reordered (by default only the draft is). A later trace draws
 * over an earlier one. `base`, an analysis plot, makes the draft's traces
 * those added to it from files: its axes are its own then, and it may keep
 * none; its own traces are `draft.curves` (`{ id, label, color, on, pane }`),
 * and the traces it does not list `draft.fixed` (`{ id, pane, phase }`, a
 * Bode plot's phase with `phase`), which stay in their panes. A trace's handle
 * drags it into a pane, or to a side of one for a pane of its own.
 * Returns its `parts`, `show()` to draw the draft again (after it changed
 * from outside: also `refresh()` for the fields), `plot()` the plot it
 * shows with its zoom, `layout()` its panes as shown, and `dispose()`.
 */
function plotEditor(draft, { onRemove = null, onAxis = () => {}, onMove = null, base = null } = {}) {
  draft.cursors ||= [];
  draft.panes ||= [{ row: 0, col: 0, ...(base ? {} : { x: draft.x, y: draft.y }) }];
  draft.share ||= { x: false, y: false };
  draft.fixed ||= [];
  const grid = createPaneGrid({ height: 260, className: 'data-plot-view', onCursors: (next) => { draft.cursors = next; show(); refreshCursors(); }, onSwap: (a, b) => swap(a, b) });
  const shown = () => draft.traces.filter((t) => !t.removed);
  const traces = () => shown().map(({ label, color, points, draw, expr }) => ({ label, color, points, ...(draw && draw !== 'line' ? { draw } : {}), ...(expr ? { expr } : {}) }));
  // The trace picked in the list (click it): Alt+arrows move it between subplots.
  let picked = null;
  // A point marker names its trace by id (plot-spec.js): the plot's own
  // traces first, then these. Moved or removed, the markers follow.
  const firstId = () => (base ? ownTraceCount(base) : 0);
  const traceKey = (t) => (t.index !== undefined ? `o${t.index}` : `c${t.column}`);
  const traceIds = () => new Map(shown().map((t, i) => [traceKey(t), firstId() + i]));
  // Every trace with its id now: the plot's own, a Bode plot's phases, the draft's.
  const members = () => [...(draft.curves || []).map((c) => [c, c.id]), ...draft.fixed.map((t) => [t, t.id]), ...shown().map((t, i) => [t, firstId() + i])];
  // The panes as the draft has them, each with its traces' ids.
  const layoutNow = () => ({ panes: draft.panes.map((pane, k) => ({ ...pane, traces: members().filter(([t]) => (t.pane || 0) === k).map(([, id]) => id) })), share: { ...draft.share } });
  /** The draft's panes as `layout` (compacted) has them. */
  const relayout = (layout) => {
    const { layout: tidy, order } = compactLayout(layout);
    for (const [t, id] of members()) t.pane = paneOfTrace(tidy, id);
    draft.panes = tidy.panes.map(({ traces: _traces, ...pane }) => pane);
    draft.share = { ...tidy.share };
    draft.cursors = remapCursorPanes(draft.cursors, order);
    if (!base) { draft.x = draft.panes[0].x; draft.y = draft.panes[0].y; }
  };
  const keepCursors = (change) => {
    const before = traceIds();
    change();
    const after = traceIds();
    const keyOf = new Map([...before].map(([key, id]) => [id, key]));
    draft.cursors = draft.cursors.flatMap((c) => {
      if (c.kind !== 'point' || c.trace < firstId()) return [c];
      const id = after.get(keyOf.get(c.trace));
      return id === undefined ? [] : [{ ...c, trace: id }];
    });
    show();
    refreshCursors();
  };
  // A response plot's own curves as the draft shows or hides them.
  const responseCurves = () => base?.kind === 'response' && draft.curves;
  const withShown = (plot) => (responseCurves() ? { ...plot, traces: plot.traces.map(({ hidden: _hidden, ...trace }, i) => {
    const curve = draft.curves.find((c) => c.id === i);
    return { ...trace, color: curve?.color || trace.color, ...(curve?.on === false ? { hidden: true } : {}) };
  }) } : plot);
  const marked = () => ({ cursors: draft.cursors });
  const raw = () => (base ? { ...withShown(base), extra: traces(), ...marked() } : { kind: 'data', x: draft.x, y: draft.y, traces: traces(), ...marked() });
  const bare = () => normalizePlot(withPaneLayout(raw(), layoutNow()));
  const show = ({ keepZoom = true } = {}) => {
    relayout(layoutNow());
    // Panes gone (a trace taken off) or come: their axis fields with them.
    if (axesDrawn !== draft.panes.length) drawAxes();
    const zooms = keepZoom ? grid.zooms() : [];
    const plot = bare();
    const panes = plot ? paneSpecs(plot) : null;
    grid.set(panes, plot?.cursors || []);
    if (keepZoom && zooms.some(Boolean) && plot) grid.zoomTo(zooms);
    shareRow.hidden = !panes || panes.panes.length < 2;
    grid.highlight(picked && !picked.removed ? picked.pane || 0 : -1);
    badges();
    for (const axis of ['x', 'y']) shareRow.querySelector(`[data-share="${axis}"]`).checked = !!draft.share[axis];
  };
  const axes = el('div', { class: 'data-plot-columns' });
  // How many panes the axis fields were drawn for.
  let axesDrawn = 0;
  const drawAxes = () => {
    axesDrawn = draft.panes.length;
    axes.replaceChildren(...(base ? [] : draft.panes.length > 1 ? [paneAxes()] : [axisFields('x'), axisFields('y')]));
  };
  // A trace's handle: dragged to a pane, or to a side of one.
  const grip = (trace, name) => el('button', { type: 'button', class: 'data-plot-trace-grip', text: '⠿', title: 'Drag to a subplot (Alt+arrows)', 'aria-label': `Drag ${name} to a subplot`,
    onpointerdown: (ev) => dragTrace(ev, trace, name) });
  // Each row says its subplot, when there are several.
  const badges = () => { for (const [item] of members()) item.badge?.replaceChildren(draft.panes.length > 1 ? String((item.pane || 0) + 1) : ''); };
  // The subplot a row's trace is in, by number.
  const badge = (trace) => (trace.badge = el('span', { class: 'data-plot-trace-pane', title: 'Subplot', 'aria-label': 'Subplot' }));
  /** A row that picks its trace when clicked or focused. */
  const rowOf = new Map();
  const pickable = (trace, row) => {
    const pick = () => {
      if (picked === trace) return;
      picked = trace;
      for (const other of rowOf.values()) other.classList.remove('picked');
      row.classList.add('picked');
      grid.highlight(trace.pane || 0);
    };
    row.tabIndex = -1;
    row.addEventListener('pointerdown', pick);
    row.addEventListener('focusin', pick);
    if (picked === trace) row.classList.add('picked');
    rowOf.set(trace, row);
    return row;
  };
  /** No trace picked (Escape, or a click away from the list and the plot). */
  const unpick = () => {
    if (!picked) return false;
    picked = null;
    for (const row of rowOf.values()) row.classList.remove('picked');
    grid.highlight(-1);
    return true;
  };
  const away = (ev) => {
    if (picked && ![...rowOf.values(), grid.el].some((part) => part.contains(ev.target)) && !ev.target.closest?.('.data-plot-swatches')) unpick();
  };
  document.addEventListener('pointerdown', away, true);
  // The control focused in a row, found again once the rows are drawn anew
  // (a move, a reorder): the same one of the same trace, or its row.
  const controlsOf = (row) => [...row.querySelectorAll('button, input, select')];
  const keepFocus = () => {
    const active = document.activeElement;
    const trace = [...rowOf].find(([, row]) => row.contains(active))?.[0];
    const at = trace ? controlsOf(rowOf.get(trace)).indexOf(active) : -1;
    return () => {
      const row = trace && rowOf.get(trace);
      if (!row?.isConnected) return;
      const control = controlsOf(row)[at];
      (control && !control.disabled ? control : row).focus();
    };
  };
  const curveList = draft.curves ? el('div', { class: 'data-plot-traces data-plot-curves', role: 'group', 'aria-label': 'Curves' }) : null;
  const drawCurves = () => {
    if (!curveList) return;
    const respond = !!responseCurves();
    curveList.replaceChildren(...draft.curves.map((curve) => {
      const name = el('span', { class: 'data-plot-curve-name' });
      name.innerHTML = texToMathML(curve.label);
      name.style.color = curve.color;
      if (!respond) return pickable(curve, el('div', { class: 'data-plot-trace data-plot-curve', tabindex: '-1' }, [grip(curve, plainTex(curve.label)), badge(curve), name]));
      // The box shows or hides; the swatch picks the color, as a file trace's does.
      const check = el('input', { type: 'checkbox', 'aria-label': 'Show this curve', onchange: (ev) => { curve.on = ev.target.checked; show(); } });
      check.checked = curve.on;
      const swatch = el('button', { type: 'button', class: 'swatch', style: `--swatch:${curve.color}`, title: 'Color', 'aria-label': 'Curve color', 'aria-haspopup': 'true', 'aria-expanded': 'false',
        onclick: () => openPalette(swatch, curve.color, (value) => { curve.color = value; name.style.color = value; swatch.style.setProperty('--swatch', value); show(); }) });
      return pickable(curve, el('div', { class: 'data-plot-trace data-plot-curve', tabindex: '-1' }, [grip(curve, plainTex(curve.label)), badge(curve), check, swatch, name]));
    }));
  };
  const traceList = el('div', { class: 'data-plot-traces', role: 'group', 'aria-label': 'Traces' });
  const axisFields = (axis) => el('fieldset', { class: 'data-plot-axis' }, [
    el('legend', { text: axis === 'x' ? 'X axis' : 'Y axis' }),
    el('label', { class: 'data-plot-field' }, [el('span', { text: 'Name' }),
      el('input', { type: 'text', value: draft[axis].label, 'data-axis-label': axis, spellcheck: 'false', oninput: (ev) => { draft[axis].label = ev.target.value; onAxis(axis); show(); } })]),
    el('label', { class: 'data-plot-field' }, [el('span', { text: 'Scale' }),
      el('select', { 'data-axis-scale': axis, onchange: (ev) => { draft[axis].scale = ev.target.value; onAxis(axis); show({ keepZoom: false }); } },
        SCALES.map(([v, t]) => el('option', { value: v, text: t, selected: draft[axis].scale === v })))]),
  ]);
  /** Pane k's axis edited: the pane the draft has now (each show makes
   *  them anew), the first pane's the plot's own. */
  const setPaneAxis = (k, axis, change, options) => {
    const pane = draft.panes[k];
    pane[axis] = { ...pane[axis], ...change };
    if (k === 0) { draft[axis] = pane[axis]; onAxis(axis); }
    show(options);
  };
  // Several panes: a row of axes each, a shared axis's on the first only.
  const paneAxes = () => el('div', { class: 'data-plot-pane-axes', role: 'group', 'aria-label': 'Subplot axes' }, [
    el('span'), el('span', { class: 'data-plot-pane-head', text: 'X name' }), el('span', { class: 'data-plot-pane-head', text: 'X scale' }), el('span', { class: 'data-plot-pane-head', text: 'Y name' }), el('span', { class: 'data-plot-pane-head', text: 'Y scale' }),
    ...draft.panes.flatMap((pane, k) => [
      el('span', { class: 'data-plot-pane-name', text: `Subplot ${k + 1}` }),
      ...['x', 'y'].flatMap((axis) => (draft.share[axis] && k > 0 ? [el('span', { class: 'field-hint', text: 'shared' }), el('span')] : [
        el('input', { type: 'text', value: pane[axis].label, 'data-axis-label': axis, 'data-pane': String(k), 'aria-label': `Subplot ${k + 1} ${axis} axis name`, spellcheck: 'false',
          oninput: (ev) => setPaneAxis(k, axis, { label: ev.target.value }) }),
        el('select', { 'data-axis-scale': axis, 'data-pane': String(k), 'aria-label': `Subplot ${k + 1} ${axis} axis scale`,
          onchange: (ev) => setPaneAxis(k, axis, { scale: ev.target.value }, { keepZoom: false }) },
        SCALES.map(([v, t]) => el('option', { value: v, text: t, selected: pane[axis].scale === v }))),
      ])),
    ]),
  ]);
  const shareRow = el('div', { class: 'data-plot-share', hidden: true }, [['x', 'Share x'], ['y', 'Share y']].map(([axis, text]) => el('label', { class: 'data-plot-check' }, [
    el('input', { type: 'checkbox', 'data-share': axis, onchange: (ev) => { draft.share[axis] = ev.target.checked; refresh(); show({ keepZoom: false }); } }),
    ` ${text}`,
  ])));
  const refresh = () => {
    const refocus = keepFocus();
    rowOf.clear();
    relayout(layoutNow());
    drawAxes();
    drawCurves();
    const left = shown().length + (base ? 1 : 0);
    const visible = shown();
    // Swap with the next visible trace up or down the list.
    const move = (trace, step) => {
      const other = visible[visible.indexOf(trace) + step];
      const a = draft.traces.indexOf(trace);
      const b = draft.traces.indexOf(other);
      keepCursors(() => {
        [draft.traces[a], draft.traces[b]] = [draft.traces[b], draft.traces[a]];
        if (onMove) onMove();
        else { refresh(); show(); }
      });
    };
    if (base && !visible.length) {
      traceList.replaceChildren(el('p', { class: 'field-hint', text: 'No traces from files. Add file… adds them.' }));
      badges();
      refocus();
      return;
    }
    traceList.replaceChildren(...visible.map((trace, i) => {
      const row = el('div', { class: 'data-plot-trace' }, [
        grip(trace, trace.label),
        badge(trace),
        el('button', { type: 'button', class: 'data-plot-trace-move', text: '↑', title: 'Move up', 'aria-label': `Move ${trace.label} up`, disabled: i === 0, onclick: () => move(trace, -1) }),
        el('button', { type: 'button', class: 'data-plot-trace-move', text: '↓', title: 'Move down', 'aria-label': `Move ${trace.label} down`, disabled: i === visible.length - 1, onclick: () => move(trace, 1) }),
        el('button', { type: 'button', class: 'swatch', style: `--swatch:${trace.color}`, title: 'Color', 'aria-label': `${trace.label}: color`, 'aria-haspopup': 'true', 'aria-expanded': 'false',
          onclick: (ev) => openPalette(ev.currentTarget, trace.color, (value) => { trace.color = value; refresh(); show(); }) }),
        el('input', { type: 'text', value: trace.label, 'aria-label': 'Trace name', spellcheck: 'false', oninput: (ev) => { trace.label = ev.target.value; show(); } }),
        el('select', { class: 'data-plot-trace-draw', 'aria-label': `${trace.label}: draw as`, title: 'Draw as', onchange: (ev) => { trace.draw = ev.target.value; show(); } },
          DRAWS.map(([v, t]) => el('option', { value: v, text: t, selected: (trace.draw || 'line') === v }))),
        el('button', { type: 'button', class: 'data-plot-trace-remove', text: '×', title: 'Remove', 'aria-label': `Remove ${trace.label}`, disabled: left < 2,
          onclick: () => keepCursors(() => { if (onRemove) onRemove(trace); else { trace.removed = true; refresh(); show(); } }) }),
      ]);
      return pickable(trace, trace.expr ? el('div', { class: 'data-plot-trace-group' }, [row, expressionFields(trace)]) : row);
    }));
    badges();
    refocus();
  };
  /** An expression's fields under its trace's row: y = EXPR from A to B,
   *  every TS when sampled; each change draws it again (or says why not). */
  function expressionFields(trace) {
    const status = el('span', { class: 'data-plot-expr-status', 'aria-live': 'polite' });
    const redraw = (change) => {
      const next = { ...trace.expr, ...change };
      try {
        trace.points = expressionPoints(next);
        trace.expr = normalizeExpr(next);
        status.textContent = '';
        status.removeAttribute('role');
        show();
      } catch (error) {
        status.textContent = error.message;
      }
    };
    const number = (text) => (String(text).trim() === '' ? NaN : calculate(text).value);
    const numberField = (key, label, size = '6') => el('input', { type: 'text', class: 'data-plot-expr-number', size, value: trace.expr[key] === undefined ? '' : cursorNumber(trace.expr[key]), 'aria-label': label, spellcheck: 'false',
      onchange: (ev) => {
        let value;
        try { value = number(ev.target.value); } catch (error) { status.textContent = error.message; return; }
        if (key === 'every') { const { every: _every, ...rest } = trace.expr; trace.expr = rest; if (Number.isFinite(value)) redraw({ every: value }); else redraw({}); return; }
        redraw({ [key]: value });
      } });
    return el('div', { class: 'data-plot-expr' }, [
      el('span', { class: 'data-plot-expr-label', text: 'y =' }),
      el('input', { type: 'text', class: 'data-plot-expr-text', value: trace.expr.text, 'aria-label': `${trace.label}: expression`, spellcheck: 'false', onchange: (ev) => redraw({ text: ev.target.value }) }),
      el('span', { text: 'x from' }), numberField('from', 'From'),
      el('span', { text: 'to' }), numberField('to', 'To'),
      el('span', { text: 'every' }), numberField('every', 'Sample every', '5'),
      status,
    ]);
  }
  /** The picked trace moved toward `side` (Alt+arrows): into the subplot
   *  there, or a new one on that side. Returns whether a trace was picked. */
  function movePicked(side) {
    if (!picked || picked.removed || !members().some(([t]) => t === picked)) return false;
    const layout = layoutNow();
    const k = picked.pane || 0;
    const { row, col } = layout.panes[k];
    const step = { above: [-1, 0], below: [1, 0], left: [0, -1], right: [0, 1] }[side];
    const there = layout.panes.findIndex((p) => p.row === row + step[0] && p.col === col + step[1]);
    const id = members().find(([t]) => t === picked)[1];
    if (there >= 0 && draft.fixed.some((t) => t.phase && (t.pane || 0) === there)) { logLine('A phase subplot cannot contain other traces.', 'error'); return true; }
    try {
      relayout(there >= 0 ? placeTrace(layout, id, there, 'into').layout : placeTrace(layout, id, k, side, { yLabel: base ? null : plainTex(picked.label) }).layout);
    } catch (error) {
      logLine(error.message, 'error');
      return true;
    }
    refresh();
    show({ keepZoom: false });
    return true;
  }
  /** Panes `a` and `b` trade places, each with its traces, axes, and zoom. */
  function swap(a, b) {
    const zooms = grid.zooms();
    let order;
    try {
      const swapped = swapPanes(layoutNow(), a, b);
      order = swapped.order;
      relayout(swapped.layout);
    } catch (error) {
      logLine(error.message, 'error');
      return;
    }
    refresh();
    show({ keepZoom: false });
    const moved = [];
    zooms.forEach((zoom, k) => { if (order[k] >= 0) moved[order[k]] = zoom; });
    if (moved.some(Boolean)) grid.zoomTo(moved);
  }
  /** The picked trace's pane swapped with the one beside it on `side`
   *  (Alt+Shift+arrows). Returns whether a trace was picked. */
  function swapPicked(side) {
    if (!picked || picked.removed || !members().some(([t]) => t === picked)) return false;
    const k = picked.pane || 0;
    const there = paneBeside(layoutNow(), k, side);
    if (there < 0) logLine(`no subplot ${side === 'left' || side === 'right' ? `to the ${side}` : side}`, 'error');
    else swap(k, there);
    return true;
  }
  /** A trace dragged by its handle: shaded where it would go, moved there when let go. */
  function dragTrace(ev, trace, name) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    const handle = ev.currentTarget;
    handle.setPointerCapture(ev.pointerId);
    const ghost = el('div', { class: 'plot-pane-ghost', text: plainTex(name) || 'Trace' });
    document.body.append(ghost);
    // A Bode plot's phase pane takes no magnitude into it.
    const phasePanes = new Set(draft.fixed.filter((t) => t.phase).map((t) => t.pane || 0));
    const accept = (index, side) => side !== 'into' || ((trace.pane || 0) !== index && !phasePanes.has(index));
    let drop = null;
    const moveTo = (e) => {
      Object.assign(ghost.style, { left: `${e.clientX + 12}px`, top: `${e.clientY + 8}px` });
      drop = grid.dropAt(e.clientX, e.clientY, accept);
      grid.showDrop(drop);
    };
    moveTo(ev);
    const end = (e) => {
      handle.removeEventListener('pointermove', moveTo);
      handle.removeEventListener('pointerup', end);
      handle.removeEventListener('pointercancel', end);
      ghost.remove();
      grid.showDrop(null);
      if (e.type !== 'pointerup' || !drop) return;
      const id = members().find(([t]) => t === trace)?.[1];
      try {
        relayout(placeTrace(layoutNow(), id, drop.index, drop.side, { yLabel: base ? null : plainTex(trace.label) }).layout);
      } catch (error) {
        logLine(error.message, 'error');
        return;
      }
      refresh();
      show({ keepZoom: false });
    };
    handle.addEventListener('pointermove', moveTo);
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
  // The markers: added by their buttons or keys, dragged on the plot, a
  // line's place typed.
  const cursorList = el('div', { class: 'data-plot-traces data-plot-markers', role: 'group', 'aria-label': 'Markers' });
  const addButtons = MARKERS.map(([kind, text, key]) => el('button', { type: 'button', class: 'data-plot-marker-add', 'data-kind': kind, text, title: `${text} marker (${key.toUpperCase()})`, onclick: () => add(kind) }));
  const markerBar = el('div', { class: 'data-plot-marker-bar' }, [
    el('span', { class: 'data-plot-marker-heading', text: 'Markers' }), ...addButtons,
  ]);
  const add = (kind) => {
    if (draft.cursors.length >= MAX_PLOT_CURSORS) return;
    if (!grid.addCursor(kind)) logLine('no trace to put a point marker on', 'error');
  };
  const setCursor = (i, next) => { draft.cursors = draft.cursors.map((c, k) => (k === i ? next : c)); show(); };
  function refreshCursors() {
    for (const button of addButtons) button.disabled = draft.cursors.length >= MAX_PLOT_CURSORS;
    const plot = bare();
    const spec = plot ? plotSpec(plot) : null;
    const curves = spec ? cursorCurves(spec) : [];
    // Each marker read in its own pane.
    const readings = new Map((plot ? paneSpecs(plot).panes : []).flatMap((pane) => cursorReadings(pane.spec).map((r) => [pane.cursors[r.index], r])));
    cursorList.replaceChildren(...draft.cursors.map((cursor, i) => {
      const axis = cursor.kind === 'horizontal' ? 'y' : 'x';
      const field = el('input', { type: 'text', class: 'data-plot-marker-value', value: cursorNumber(cursor[axis]), 'aria-label': `${MARKER_NAMES[cursor.kind]} marker ${axis}`, spellcheck: 'false',
        onchange: (ev) => { const v = cursorValue(ev.target.value); if (v === null) { ev.target.setAttribute('aria-invalid', 'true'); return; } ev.target.removeAttribute('aria-invalid'); setCursor(i, { ...draft.cursors[i], [axis]: v }); refreshCursors(); } });
      const trace = cursor.kind === 'point' ? el('select', { class: 'data-plot-marker-trace', 'aria-label': 'Point marker trace', onchange: (ev) => { setCursor(i, { ...draft.cursors[i], trace: Number(ev.target.value) }); refreshCursors(); } },
        curves.map((c) => el('option', { value: String(c.trace), text: plainTex(c.label) || `Trace ${c.trace + 1}`, selected: c.trace === cursor.trace }))) : null;
      const name = el('input', { type: 'text', class: 'data-plot-marker-label', value: cursor.label || '', placeholder: 'Label', maxlength: String(MAX_CURSOR_LABEL), 'aria-label': `${MARKER_NAMES[cursor.kind]} marker label`, spellcheck: 'false',
        onchange: (ev) => { const { label: _label, ...rest } = draft.cursors[i]; const text = ev.target.value.trim(); setCursor(i, text ? { ...rest, label: text } : rest); refreshCursors(); } });
      const values = el('input', { type: 'checkbox', class: 'data-plot-marker-values', 'aria-label': `${MARKER_NAMES[cursor.kind]} marker values`,
        onchange: (ev) => { const { values: _values, ...rest } = draft.cursors[i]; setCursor(i, ev.target.checked ? rest : { ...rest, values: false }); } });
      values.checked = cursor.values !== false;
      const read = readings.get(i);
      const reads = cursor.kind === 'point' ? (read ? read.hits[0].text : 'off its trace') : read ? read.hits.map((h) => h.text).join(', ') : '';
      return el('div', { class: 'data-plot-trace data-plot-marker' }, [
        el('span', { class: 'data-plot-marker-kind', text: MARKER_NAMES[cursor.kind] }),
        ...(trace ? [trace] : []),
        el('span', { class: 'data-plot-marker-axis', text: `${axis} =` }), field, name,
        el('span', { class: 'data-plot-marker-reads', text: reads }),
        el('label', { class: 'data-plot-check' }, [values, ' Values']),
        el('button', { type: 'button', class: 'data-plot-trace-remove', text: '×', title: 'Remove', 'aria-label': `Remove ${MARKER_NAMES[cursor.kind].toLowerCase()} marker`,
          onclick: () => { draft.cursors = draft.cursors.filter((_, k) => k !== i); show(); refreshCursors(); } }),
      ]);
    }));
  }
  /** M, V, and H add a marker, unless a field is being typed in. */
  const key = (ev) => {
    // Escape lets go of the picked trace first (as on the drawing a selection).
    if (ev.key === 'Escape' && !ev.defaultPrevented && unpick()) {
      ev.preventDefault();
      return;
    }
    // Alt+arrows move the picked trace, from a field too.
    const side = ev.altKey && !ev.ctrlKey && !ev.metaKey && { ArrowUp: 'above', ArrowDown: 'below', ArrowLeft: 'left', ArrowRight: 'right' }[ev.key];
    if (side) {
      ev.preventDefault();
      if (!(ev.shiftKey ? swapPicked(side) : movePicked(side))) logLine('Click a trace in the list first.', 'error');
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest?.('input[type=text], input[type=number], textarea, select')) return;
    const marker = MARKERS.find(([, , k]) => k === ev.key.toLowerCase());
    if (!marker) return;
    ev.preventDefault();
    add(marker[0]);
  };
  /** The panes as shown, each with its zoom. */
  const layout = () => {
    const zooms = grid.zooms();
    const now = layoutNow();
    return { ...now, panes: now.panes.map(({ view: _view, ...pane }, k) => ({ ...pane, ...(zooms[k] ? { view: zooms[k] } : {}) })) };
  };
  refresh();
  return {
    parts: [grid.el, shareRow, el('p', { class: 'field-hint', text: 'Drag to move the view. Right-drag to zoom to a box. Use the wheel to zoom. Double-click to see the full plot. The plot on the drawing keeps this zoom. A trace lower in the list is drawn on top. To give a trace its own subplot, drag its handle ⠿ to a side of a subplot. To move a trace into a subplot, drop it on the subplot. You can also click a trace and press Alt+arrows. To swap two subplots, drag the number of a subplot onto the other subplot (Alt+Shift+arrows).' }), axes, ...(curveList ? [curveList] : []), traceList, markerBar, cursorList],
    show: (options) => { show(options); refreshCursors(); },
    refresh,
    key,
    /** The markers as edited. */
    cursors: () => draft.cursors,
    /** Zoom to `range` ({ x?, y? }), or each pane as the plot `plot` keeps it. */
    zoomTo: (range) => grid.zoomTo([range]),
    zoomPanes: (plot) => grid.zoomTo(paneLayout(plot).panes.map((pane) => pane.view || null)),
    zoom: () => grid.zooms()[0] || null,
    layout,
    /** A new expression's trace, last in the list (its fields under it). */
    addExpression() {
      const xs = shown().flatMap((t) => t.points.map((p) => p[0]));
      const range = xs.length ? [Math.min(...xs), Math.max(...xs)] : [0, 1];
      const expr = normalizeExpr({ text: 'sin(2pi x)', from: range[0], to: range[1] }) || normalizeExpr({ text: 'sin(2pi x)', from: 0, to: 1 });
      const taken = new Set([...shown(), ...(draft.curves || [])].map((t) => t.color));
      const trace = { label: 'sin(2pi x)', color: DATA_TRACE_COLORS.find((c) => !taken.has(c)) || DATA_TRACE_COLORS[0], points: expressionPoints(expr), expr, removed: false, column: `expr${Date.now()}` };
      draft.traces.push(trace);
      picked = trace;
      refresh();
      show();
      return trace;
    },
    /** The plot as shown, zoomed as shown (a zoom a log axis cannot show left out). */
    plot(extra = {}) {
      return normalizePlot({ ...withPaneLayout(raw(), layout()), ...extra });
    },
    dispose: () => { document.removeEventListener('pointerdown', away, true); grid.dispose(); },
  };
}

/** The draft of `plot`'s panes: `draft.panes` and `draft.share`, each of
 *  `members` ([item, id]) given its `pane`, the plot's own traces not
 *  among them `draft.fixed` (a Bode plot's phase with `phase`). */
function draftPanes(draft, plot, members) {
  const layout = paneLayout(plot);
  // Copies: the draft is edited in place, the plot only by Apply.
  draft.panes = layout.panes.map(({ traces: _traces, ...pane }) => structuredClone(pane));
  draft.share = { ...layout.share };
  if (plot.kind === 'data') { draft.x = draft.panes[0].x; draft.y = draft.panes[0].y; }
  const listed = new Set(members.map(([, id]) => id));
  draft.fixed = Array.from({ length: plot.kind === 'data' ? 0 : ownTraceCount(plot) }, (_, id) => id).filter((id) => !listed.has(id))
    .map((id) => ({ id, ...(plot.traces?.[id]?.phaseOf !== undefined ? { phase: true } : {}) }));
  for (const [item, id] of [...members, ...draft.fixed.map((t) => [t, t.id])]) item.pane = paneOfTrace(layout, id);
}

/** The analysis plot's own traces the editor lists, to move between
 *  panes (a response's also shown or hidden and colored): all but a Bode
 *  plot's phases and a root locus's curve. */
const ownCurves = (plot) => (plot.kind === 'data' || plot.kind === 'locus' ? null
  : plot.traces.map((trace, id) => ({ id, label: trace.label, color: trace.color, on: !trace.hidden, phase: trace.phaseOf !== undefined })).filter((c) => !c.phase).map(({ phase: _phase, ...c }) => c));

/** The edits the plot editor made to `box`'s own traces (`draft.traces`
 *  with an `index`) and axes, inside a commit. */
function applyDraft(circuit, box, draft) {
  // An analysis plot's axes are its own.
  if (box.plot.kind === 'data') for (const axis of ['x', 'y']) setDataPlotAxis(box, axis, { label: draft[axis].label, scale: draft[axis].scale });
  const own = draft.traces.filter((trace) => trace.index !== undefined);
  for (const trace of own) if (!trace.removed) setPlotTrace(circuit, box, trace.index, { label: trace.label, color: trace.color, draw: trace.draw || 'line', ...(trace.expr ? { expr: trace.expr } : {}) });
  // Last first, so the indices still hold.
  for (const trace of [...own].sort((a, b) => b.index - a.index)) if (trace.removed) removePlotTrace(circuit, box, trace.index);
}

/** Put `box`'s traces in the draft's order. `current` is the draft traces
 *  in the plot's order now: its own (by index), then those just added. */
function applyOrder(circuit, box, draft, current) {
  const now = [...current];
  draft.traces.filter((t) => !t.removed).forEach((trace, place) => {
    const at = now.indexOf(trace);
    if (at === place) return;
    movePlotTrace(circuit, box, at, place);
    now.splice(place, 0, now.splice(at, 1)[0]);
  });
}

/** The draft's own traces left, in the plot's order. */
const ownLeft = (draft) => draft.traces.filter((t) => t.index !== undefined && !t.removed).sort((a, b) => a.index - b.index);

/** The zoom shown on `box`'s axes, those it can show. */
function applyZoom(box, zoom) {
  if (box.plot.kind !== 'data') {
    const { view: _view, ...rest } = box.plot;
    box.plot = normalizePlot(zoom ? { ...rest, view: zoom } : rest);
    return;
  }
  for (const axis of ['x', 'y']) setDataPlotView(box, axis, zoom?.[axis] && !(box.plot[axis].scale === 'log' && zoom[axis][0] <= 0) ? zoom[axis] : null);
}

/** The markers the plot editor set, on `box`. */
function applyCursors(box, plotEdit) {
  setPlotCursors(box, plotEdit.cursors());
}

/** An analysis plot as the plot editor draws under its added traces. */
const analysisBase = ({ extra: _extra, view: _view, ...rest }) => rest;

/** The traces a plot's editor edits: a data plot's, or an analysis plot's added ones. */
const editedTraces = (plot) => (plot.kind === 'data' ? plot.traces : plot.extra || [])
  .map((trace, index) => ({ index, label: trace.label, color: trace.color, points: trace.points, removed: false, ...(trace.draw ? { draw: trace.draw } : {}), ...(trace.expr ? { expr: trace.expr } : {}) }));

/**
 * The dialog on `text` (the file `name`): Place puts its plot on the
 * drawing, or into `target` -- its traces replaced, or with `mode` 'add'
 * the file's added to them (the plot's own shown with them, to edit too).
 * `more` are other files ({ name, text }): read the same way as this one
 * (its separator, rows, and columns by name), each trace named after its
 * file; or, that box unticked, each in a dialog of its own after this
 * one, adding to the plot (`count` files in all, this the `at`th).
 */
export function openDataPlotDialog(text, name, target = null, { mode = 'replace', more = [], count = more.length + 1, at = 1 } = {}) {
  const adding = mode === 'add' && takesFileTraces(target);
  // An analysis plot takes the file's traces in its own units.
  const analysis = adding && target.plot.kind !== 'data';
  const unitChoices = analysis ? fileUnits(target.plot) : { x: [], y: [] };
  const units = { x: unitChoices.x[0]?.key || null, y: unitChoices.y[0]?.key || null };
  // The plot's own traces, when adding to it.
  const own = adding ? editedTraces(target.plot) : [];
  const most = analysis ? MAX_PLOT_EXTRA : MAX_DATA_TRACES;
  const room = () => most - own.filter((t) => !t.removed).length;
  // The other files read the same way, while there is room for a trace of each.
  let together = more.length > 0 && more.length + 1 <= room();
  const files = () => (together ? more.length + 1 : 1);
  // The traces one file may have.
  const perFile = () => Math.floor(room() / files());
  let options = {};
  let table = readTable(text);
  // The x columns (none: the row number), each y read against the nearest before it.
  let xs = [...table.xs];
  let y = table.y.slice(0, perFile());
  const dataRows = () => table.rows.length - table.skip;
  // The other files, read as this one is now.
  let othersRead = { key: null, files: [] };
  const others = () => {
    if (!together) return [];
    const reading = { separator: table.separator, decimal: table.decimal, skip: table.skip, header: table.header };
    const key = JSON.stringify(reading);
    if (othersRead.key !== key) othersRead = { key, files: more.map((file) => ({ ...file, table: readTable(file.text, reading) })) };
    return othersRead.files;
  };
  /** This file's column c in `other` (a table): the same name (its same
   *  occurrence: the second `time` the second), or without names the same
   *  place; -1 when it has none. */
  const sameColumn = (other, c) => {
    if (!table.header) return c < other.names.length ? c : -1;
    const nth = table.names.slice(0, c).filter((n) => n === table.names[c]).length;
    return other.names.map((n, k) => (n === table.names[c] ? k : -1)).filter((k) => k >= 0)[nth] ?? -1;
  };
  const stem = (file) => file.replace(/\.[^.]+$/, '');
  // Read together, a trace is named after its file (and its column, for several).
  const traceName = (file, c) => (!together ? table.names[c] : y.length === 1 ? stem(file) : `${stem(file)}: ${table.names[c]}`);
  // The other files' traces taken off in the list, and their columns missing.
  const dropped = new Set();
  let missing = [];
  // The plot's own points, kept beside the file's.
  const keptPoints = () => own.filter((t) => !t.removed).reduce((sum, t) => sum + t.points.length, 0);
  const leastEvery = () => leastEveryFor([dataRows(), ...others().map((file) => file.table.rows.length - file.table.skip)], y.length, keptPoints());
  // One row in `asked`: every row unless asked (read again, as the plot
  // was read), but at least the N that keeps the points a plot keeps.
  let asked = target?.plot?.kind === 'data' && !adding ? target.plot.every || 1 : 1;
  const every = () => Math.max(asked, leastEvery());
  // What was edited by hand stays when the columns change.
  const edited = { x: false, y: false };
  const draft = { x: { label: '', scale: table.scale.x }, y: { label: '', scale: table.scale.y }, traces: [] };
  const form = el('div', { class: 'data-plot-form' });
  const preview = el('div', { class: 'data-plot-table', role: 'region', 'aria-label': 'The first rows', tabindex: '0' });
  const columns = el('div', { class: 'data-plot-pick' });
  const everyBox = el('div', { class: 'data-plot-every' });
  const status = el('p', { class: 'field-hint', 'aria-live': 'polite' });
  const place = el('button', { type: 'button', class: 'primary-action', text: adding ? 'Add to plot' : target ? 'Read into plot' : 'Place' });
  const heading = el('h2');
  // The next file's dialog, opened once this one has closed.
  let next = null;
  // Read into a plot, it starts from that plot's axes, panes, and zoom.
  if (target?.plot?.kind === 'data') {
    draft.x = { ...target.plot.x };
    draft.y = { ...target.plot.y };
    edited.x = true;
    edited.y = true;
  }
  // Added to, its own traces keep their panes; the file's go in the first.
  if (adding) draftPanes(draft, target.plot, own.map((t) => [t, (analysis ? ownTraceCount(target.plot) : 0) + t.index]));
  const plotEdit = plotEditor(draft, {
    base: analysis ? analysisBase(target.plot) : null,
    onAxis: (axis) => { edited[axis] = true; },
    onRemove: (trace) => {
      if (trace.index !== undefined) trace.removed = true;
      else if (typeof trace.column === 'string') dropped.add(trace.column);
      else y = y.filter((c) => c !== trace.column);
      update();
    },
    onMove: () => update(),
  });

  /** The traces of the columns picked, each keeping a name or color given it. */
  function update() {
    const before = new Map(draft.traces.filter((t) => t.index === undefined).map((t) => [t.column, t]));
    /** Column c of `source` (a table) against its x columns `columns`, as
     *  the trace `key` named `auto` unless renamed. */
    const read = (source, columns, c, key, auto) => {
      let [trace] = tableTraces(source, columns, [c], { every: every() });
      if (trace && analysis) [trace] = inPlotUnits(target.plot, [trace], units);
      if (!trace || trace.points.length < 2) return null;
      // A trace read again keeps its name (if given it), color, look, and subplot.
      const old = before.get(key);
      return { column: key, auto, points: trace.points, label: old && old.label !== old.auto ? old.label : auto, color: old ? old.color : null, ...(old?.draw ? { draw: old.draw } : {}), ...(old?.pane !== undefined ? { pane: old.pane } : {}) };
    };
    missing = [];
    const added = [
      ...y.map((column) => read(table, xs, column, column, traceName(name, column))),
      // The other files' (keyed `file:column`), their columns found by name.
      ...others().flatMap((file, i) => {
        const columns = xs.map((c) => sameColumn(file.table, c)).filter((k) => k >= 0);
        return y.map((c) => {
          const k = sameColumn(file.table, c);
          if (k < 0) { missing.push(`${file.name} has no column ${table.names[c]}`); return null; }
          const key = `${i + 1}:${c}`;
          return dropped.has(key) ? null : read(file.table, columns, k, key, traceName(file.name, c));
        });
      }),
    ].filter(Boolean);
    // Clear of the colors the plot uses: an analysis plot's own curves' too.
    const theirs = analysis ? [...(target.plot.traces || []).map((t) => t.color), target.plot.color] : [];
    const taken = new Set([...theirs, ...[...own, ...added].filter((t) => !t.removed).map((t) => t.color)].filter(Boolean));
    for (const trace of added) {
      if (trace.color) continue;
      trace.color = DATA_TRACE_COLORS.find((c) => !taken.has(c)) || DATA_TRACE_COLORS[0];
      taken.add(trace.color);
    }
    // In the order the list was left in; a new column's trace goes last.
    const key = (t) => (t.index !== undefined ? `o${t.index}` : `c${t.column}`);
    const rank = new Map(draft.traces.map((t, i) => [key(t), i]));
    draft.traces = [...own, ...added].map((t, i) => [t, rank.has(key(t)) ? rank.get(key(t)) : Infinity, i])
      .sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([t]) => t);
    if (!edited.x) {
      const first = columnX(xs, y.length ? Math.min(...y) : Infinity);
      draft.x.label = first === null ? 'Row' : table.names[first];
    }
    if (!edited.y) draft.y.label = added.length === 1 ? added[0].label : '';
    drawColumns();
    everyBox.replaceChildren(...everyField());
    plotEdit.refresh();
    plotEdit.show();
    const plot = plotEdit.plot();
    place.disabled = !plot;
    if (!plot) {
      status.textContent = !table.numeric.length ? 'No column of numbers: check the separator and the rows before the data.' : y.length ? 'No trace of two points or more: check the X columns.' : 'Tick a Y column to plot.';
      return;
    }
    // The file's own traces: a plot added to has its others already.
    const points = added.reduce((sum, trace) => sum + trace.points.length, 0);
    const rows = dataRows() + others().reduce((sum, file) => sum + file.table.rows.length - file.table.skip, 0);
    status.textContent = `${added.length} trace${added.length === 1 ? '' : 's'} from ${together ? `${files()} files` : name}, ${points} points from ${rows} rows${every() > 1 ? `, one row in ${every()}` : ''}.`;
  }

  /** The dialog's title: the file, its place among several, or the others with it. */
  function drawHeading() {
    const what = together ? `${name} and ${more.length} more file${more.length === 1 ? '' : 's'}` : name;
    const of = count > 1 && !together ? ` (${at} of ${count})` : '';
    heading.textContent = `${adding ? `Add ${what} to the plot` : target ? `Read ${what} into the plot` : `Data plot from ${what}`}${of}`;
  }

  /** The other files read with this one (`on`), or each in a dialog after it. */
  function setTogether(on) {
    together = on;
    y = y.slice(0, perFile());
    // Their traces go or come, and names follow.
    draft.traces = draft.traces.filter((t) => typeof t.column !== 'string');
    drawHeading();
    update();
  }

  const reread = (change) => {
    options = { ...options, ...change };
    const before = table;
    table = readTable(text, options);
    // A new reading of the columns starts their choice over.
    if (before.names.length !== table.names.length || before.skip !== table.skip) {
      xs = [...table.xs];
      y = table.y.slice(0, perFile());
      draft.traces = own;
      if (!edited.x) draft.x.scale = table.scale.x;
      if (!edited.y) draft.y.scale = table.scale.y;
    }
    drawReading();
    update();
  };

  function drawReading() {
    form.replaceChildren(
      select('Separator', 'data-plot-separator', SEPARATORS, table.separator, (v) => reread({ separator: v })),
      select('Decimal sign', 'data-plot-decimal', [['.', 'Point'], [',', 'Comma']], table.decimal, (v) => reread({ decimal: v })),
      el('label', { class: 'data-plot-field', for: 'data-plot-skip' }, [
        el('span', { text: 'Rows before the data' }),
        el('input', { id: 'data-plot-skip', type: 'number', min: '0', max: String(table.rows.length), value: String(table.skip), onchange: (ev) => reread({ skip: Math.max(0, Math.floor(Number(ev.target.value) || 0)) }) }),
      ]),
      el('label', { class: 'data-plot-check' }, [
        el('input', { type: 'checkbox', checked: table.header, disabled: !table.skip, onchange: (ev) => reread({ header: ev.target.checked }) }),
        ' The last of them names the columns',
      ]),
      everyBox,
    );
    const first = Math.max(0, table.skip - 3);
    const rows = table.rows.slice(first, table.skip + PREVIEW_ROWS);
    const width = Math.max(table.names.length, ...rows.map((row) => row.length));
    preview.replaceChildren(el('table', {}, [
      el('thead', {}, [el('tr', {}, Array.from({ length: width }, (_, c) => el('th', { text: table.names[c] || `Column ${c + 1}` })))]),
      el('tbody', {}, rows.map((row, i) => el('tr', { class: first + i < table.skip ? 'data-plot-skipped' : '' },
        Array.from({ length: width }, (_, c) => el('td', { text: row[c] ?? '' }))))),
    ]));
  }

  /** Every Nth row: 1 reads them all. A file past the points a plot
   *  keeps takes one N at least; a large one is offered the N that keeps
   *  about SUGGESTED_POINTS. */
  function everyField() {
    const least = leastEvery();
    const now = every();
    const suggested = Math.max(least, suggestedEvery(dataRows()));
    const setEvery = (n) => {
      asked = Math.max(1, Math.floor(Number(n) || 1));
      update();
    };
    const hint = least > 1
      ? `${dataRows()} rows: a plot keeps ${MAX_PLOT_POINTS} points in all.`
      : dataRows() > SUGGESTED_POINTS ? `${dataRows()} rows.` : '';
    return [
      el('label', { class: 'data-plot-field', for: 'data-plot-every' }, [
        el('span', { text: 'Every Nth row' }),
        el('input', { id: 'data-plot-every', type: 'number', min: String(least), step: '1', value: String(now), onchange: (ev) => setEvery(ev.target.value) }),
      ]),
      ...(hint ? [el('p', { class: 'field-hint data-plot-every-hint' }, [
        `${hint} `,
        ...(suggested !== now ? [el('button', { type: 'button', class: 'window-action', text: `Read one row in ${suggested}`, onclick: () => setEvery(suggested) })] : []),
        ...(now > 1 && least === 1 ? [el('button', { type: 'button', class: 'window-action', text: 'Read every row', onclick: () => setEvery(1) })] : []),
      ])] : []),
    ];
  }

  /** The columns to plot: a row each with its X and Y boxes; a box that
   *  cannot be ticked says why. */
  function drawColumns() {
    const numeric = new Set(table.numeric);
    const full = y.length >= perFile();
    const fullText = together ? `A plot draws ${most} traces at most: ${perFile()} of each of the ${files()} files.`
      : adding && own.length ? `The plot has ${own.filter((t) => !t.removed).length} traces and draws ${most} at most.` : `A plot draws ${most} traces at most.`;
    const yAll = () => table.numeric.filter((c) => !xs.includes(c)).slice(0, perFile());
    const setX = (c, on) => {
      xs = on ? [...xs, c].sort((a, b) => a - b) : xs.filter((k) => k !== c);
      if (on) y = y.filter((k) => k !== c);
      update();
    };
    const setY = (c, on) => {
      y = on ? [...y, c].sort((a, b) => a - b) : y.filter((k) => k !== c);
      update();
    };
    const rows = table.names.flatMap((name, c) => {
      const text = !numeric.has(c);
      const xBox = el('input', { type: 'checkbox', 'data-x-column': String(c), 'aria-label': `${name} as x`, checked: xs.includes(c), disabled: text,
        title: text ? 'Not a column of numbers' : '', onchange: (ev) => setX(c, ev.target.checked) });
      const yWhy = text ? 'Not a column of numbers' : xs.includes(c) ? 'An X column' : full && !y.includes(c) ? fullText : '';
      const yBox = el('input', { type: 'checkbox', 'data-column': String(c), 'aria-label': `${name} as y`, checked: y.includes(c), disabled: !!yWhy && !y.includes(c),
        title: yWhy, onchange: (ev) => setY(c, ev.target.checked) });
      return [
        el('span', { class: 'data-plot-column-box' }, [xBox]),
        el('span', { class: 'data-plot-column-box' }, [yBox]),
        el('span', { class: `data-plot-column-name${text ? ' data-plot-column-text' : ''}`, title: name }, [name, ...(text ? [el('span', { class: 'data-plot-column-note', text: ' (text)' })] : [])]),
      ];
    });
    const hints = [
      ...(xs.length > 1 ? ['Each Y column is plotted against the nearest X column to its left, or the first X column when none is.'] : []),
      ...(!xs.length ? ['With no X column, each Y column is plotted against the row number.'] : []),
      // Columns left that cannot be ticked.
      ...(full && table.numeric.some((c) => !xs.includes(c) && !y.includes(c)) ? [fullText] : []),
      ...missing,
    ];
    // Several files: read with this one, or each after it.
    const others = more.length + 1 > room() ? `A plot draws ${most} traces at most: the files are read one after another.` : more.map((file) => file.name).join(', ');
    const togetherBox = more.length ? [el('label', { class: 'data-plot-check data-plot-together', title: others }, [
      el('input', { type: 'checkbox', checked: together, disabled: more.length + 1 > room(), onchange: (ev) => setTogether(ev.target.checked) }),
      ` Read the other ${more.length === 1 ? 'file' : `${more.length} files`} the same way`,
    ])] : [];
    columns.replaceChildren(
      el('div', { class: 'data-plot-pick-bar' }, [
        el('span', { class: 'data-plot-pick-heading', text: 'Columns' }),
        el('button', { type: 'button', class: 'window-action data-plot-y-all', text: 'All', onclick: () => { y = yAll(); update(); } }),
        el('button', { type: 'button', class: 'window-action data-plot-y-none', text: 'None', disabled: !y.length, onclick: () => { y = []; update(); } }),
      ]),
      el('div', { class: 'data-plot-column-grid', role: 'group', 'aria-label': 'Columns' }, [
        el('span', { class: 'data-plot-column-head', text: 'X' }),
        el('span', { class: 'data-plot-column-head', text: 'Y' }),
        el('span', { class: 'data-plot-column-head', text: 'Name' }),
        ...rows,
      ]),
      ...hints.map((text) => el('p', { class: 'field-hint data-plot-pick-hint', text })),
      ...togetherBox,
      // A response plot's units: the file's are read into them.
      ...(unitChoices.x.length || unitChoices.y.length ? [el('div', { class: 'data-plot-columns' }, [
        ...(unitChoices.x.length ? [select('X is in', 'data-plot-xunit', unitChoices.x.map((u) => [u.key, u.text]), units.x, (v) => { units.x = v; update(); })] : []),
        ...(unitChoices.y.length ? [select('Y is in', 'data-plot-yunit', unitChoices.y.map((u) => [u.key, u.text]), units.y, (v) => { units.y = v; update(); })] : []),
      ])] : []),
    );
  }

  place.addEventListener('click', () => {
    const file = together ? [name, ...more.map((f) => f.name)].join(', ') : name;
    const plot = plotEdit.plot({ file, every: every() });
    if (!plot) return;
    const zoom = plotEdit.zoom();
    const layout = plotEdit.layout();
    const old = target ? editor.circuit.plotLegend(target).map((label) => label.bbox()) : [];
    dialog.close();
    let placed = null;
    commit(() => {
      if (adding) {
        // The plot's own traces as edited here, then the file's under them.
        applyDraft(editor.circuit, target, draft);
        const fresh = draft.traces.filter((t) => t.index === undefined);
        if (fresh.length) appendPlotTraces(editor.circuit, target, fresh.map(({ label, color, points }) => ({ label, color, points })), { file });
        applyOrder(editor.circuit, target, draft, [...ownLeft(draft), ...fresh]);
        applyZoom(target, zoom);
        applyCursors(target, plotEdit);
        setPlotLayout(target, layout);
        placed = { box: target, legend: editor.circuit.plotLegend(target) };
      } else if (target) {
        // Its axes, as edited here, and the zoom shown.
        const legend = replaceDataPlotTraces(editor.circuit, target, plot);
        for (const axis of ['x', 'y']) setDataPlotAxis(target, axis, plot[axis]);
        for (const axis of ['x', 'y']) setDataPlotView(target, axis, plot.view?.[axis] || null);
        applyCursors(target, plotEdit);
        setPlotLayout(target, layout);
        placed = { box: target, legend };
      } else placed = placeDataPlot(editor.circuit, plot);
    });
    // The legend's sizes are estimates until the browser measures them;
    // a plot's own column keeps its place.
    const legend = placed.legend;
    const column = old.length ? old : legend.map((l) => l.bbox());
    if (legend.length) alignLabelColumn(legend.map((label) => label.id), { left: Math.min(...column.map((r) => r.x)), top: Math.min(...column.map((r) => r.y)), gap: 0 });
    setSelection([]);
    setLabelSelection([placed.box.id]);
    const fresh = draft.traces.filter((t) => t.index === undefined).length;
    const from = together ? `${files()} files` : name;
    logLine(adding ? `added ${fresh} trace${fresh === 1 ? '' : 's'} from ${from} to the plot` : target ? `read ${from} into the plot` : `plotted ${plot.traces.length} trace${plot.traces.length === 1 ? '' : 's'} from ${from}. Drag it to move it. Drag its corners to change its size.`);
    render();
    // The next file, added to this plot.
    if (!together && more.length) next = () => openDataPlotDialog(more[0].text, more[0].name, placed.box, { mode: 'add', more: more.slice(1), count, at: at + 1 });
  });

  const dialog = el('dialog', { class: 'confirm-dialog data-plot-dialog', 'aria-label': 'Data plot' });
  if (target?.plot) Object.assign(draft, { cursors: [...(target.plot.cursors || [])] });
  dialog.append(
    heading,
    el('h3', { class: 'data-plot-heading', text: 'File' }),
    form, preview, columns,
    el('h3', { class: 'data-plot-heading', text: 'Plot' }),
    ...plotEdit.parts, status,
    el('div', { class: 'dialog-actions' }, [el('button', { type: 'button', value: 'cancel', text: 'Cancel', onclick: () => dialog.close() }), place]),
  );
  dialog.addEventListener('keydown', (event) => { event.stopPropagation(); plotEdit.key(event); });
  dialog.addEventListener('close', () => {
    plotEdit.dispose();
    dialog.remove();
    canvasEl.focus({ preventScroll: true });
    if (next) next();
    else if (!together && more.length) logLine(`left ${more.map((f) => f.name).join(', ')} unread`);
  }, { once: true });
  drawHeading();
  drawReading();
  document.body.append(dialog);
  dialog.showModal();
  update();
  if (target?.plot && (target.plot.kind === 'data' || adding)) plotEdit.zoomPanes(target.plot);
  place.focus();
}

/** The settings of the plot `box`: a data plot's, or an analysis plot's
 *  (the traces added to it from files, and its zoom). */
// The plot settings window open: { box, close() }; one at a time.
let settingsOpen = null;

/**
 * A plot's settings, in a floating window over the drawing (one at a
 * time: another plot's replaces it): a sweep plot's sweep, then the plot
 * editor, Add file… (and a data plot's Replace file…, an analysis plot's
 * Update plot), Cancel, and Apply -- one undo step. The drawing stays in
 * reach while it is open; the window closes when its plot goes (deleted,
 * undone, another design), and follows the plot when undo or redo gives
 * it back.
 */
export function openPlotSettings(box) {
  if (!takesFileTraces(box)) return;
  if (settingsOpen?.box === box) { settingsOpen.front(); return; }
  settingsOpen?.close();
  const id = box.id;
  const data = box.plot.kind === 'data';
  const draft = { x: { ...box.plot.x }, y: { ...box.plot.y }, traces: editedTraces(box.plot), curves: ownCurves(box.plot),
    cursors: [...(box.plot.cursors || [])] };
  const first = data ? 0 : ownTraceCount(box.plot);
  draftPanes(draft, box.plot, [...(draft.curves || []).map((c) => [c, c.id]), ...draft.traces.map((t, i) => [t, first + i])]);
  const plotEdit = plotEditor(draft, { base: data ? null : analysisBase(box.plot) });
  // A sweep's own editor over the plot's: Sweep runs it again into the draft.
  const sweep = box.plot.sweep ? sweepSettings(() => box, draft, plotEdit) : null;
  const applyButton = el('button', { type: 'button', class: 'primary-action', text: 'Apply', onclick: () => apply() });
  // The edits onto the plot, one undo step; the window closes but with `keepOpen`.
  const apply = ({ keepOpen = false } = {}) => {
    if (sweep?.running()) return;
    // Changed sweep fields sweep first; Apply follows once it is done.
    if (sweep?.editor.changed()) { sweep.applyAfter(apply); return; }
    const zoom = plotEdit.zoom();
    const layout = plotEdit.layout();
    const old = editor.circuit.plotLegend(box).map((label) => label.bbox());
    const fresh = sweep?.fresh();
    if (!keepOpen) close();
    commit(() => {
      if (draft.curves && box.plot.kind === 'response') {
        const byId = (fn) => box.plot.traces.map((_, id) => { const curve = draft.curves.find((c) => c.id === id); return curve ? fn(curve) : undefined; });
        setPlotCurveColors(editor.circuit, box, byId((curve) => curve.color));
        setPlotTracesShown(editor.circuit, box, byId((curve) => curve.on));
      }
      if (fresh) sweep.write(editor.circuit);
      else {
        applyDraft(editor.circuit, box, draft);
        // Expressions added here go on after the plot's own traces.
        const added = draft.traces.filter((t) => t.index === undefined && !t.removed && t.expr);
        if (added.length) appendPlotTraces(editor.circuit, box, added.map(({ label, color, points, draw, expr }) => ({ label, color, points, expr, ...(draw && draw !== 'line' ? { draw } : {}) })));
        applyOrder(editor.circuit, box, draft, [...ownLeft(draft), ...added]);
      }
      applyZoom(box, zoom);
      applyCursors(box, plotEdit);
      setPlotLayout(box, layout);
    });
    // Renamed entries are measured again: the column keeps its left edge and top.
    const legend = editor.circuit.plotLegend(box);
    if (legend.length && old.length) alignLabelColumn(legend.map((label) => label.id), { left: Math.min(...old.map((r) => r.x)), top: Math.min(...old.map((r) => r.y)), gap: 0 });
    logLine(fresh ? 'swept the plot again' : 'updated the plot');
    render();
  };
  const most = data ? MAX_DATA_TRACES : MAX_PLOT_EXTRA;
  const full = draft.traces.length >= most;
  // Full, the buttons that add say so.
  const fullTitle = `${data ? 'A plot draws' : 'A plot takes'} ${most} traces ${data ? '' : 'from files '}at most`;
  const expressionButton = el('button', { type: 'button', class: 'data-plot-add-expression', text: 'Add expression', title: full ? fullTitle : 'Add a trace drawn from an expression in x', disabled: full || !!box.plot.sweep,
    onclick: () => {
      plotEdit.addExpression();
      const now = draft.traces.filter((t) => !t.removed).length >= most;
      expressionButton.disabled = now;
      if (now) expressionButton.title = fullTitle;
      node.querySelector('.data-plot-trace-group:last-of-type .data-plot-expr-text')?.focus();
    } });
  // An analysis's plot draws again at the numbers now, these edits applied first.
  // The window stays, showing the plot as updated (or as it was, the log
  // saying why: derive first).
  const update = !data && updatablePlot(box) ? el('button', { type: 'button', class: 'data-plot-update', text: 'Update plot', title: 'Apply, then draw the plot again at the numbers now', onclick: async (ev) => {
    ev.currentTarget.disabled = true;
    apply({ keepOpen: true });
    await updatePlot(box);
    const now = editor.circuit.labels.get(id);
    if (!node.isConnected || !now?.plot) return;
    // Drawn again from the plot now, where the window was put.
    close();
    openPlotSettings(now);
  } }) : null;
  const title = data ? (box.plot.sweep ? 'Sweep plot' : box.plot.file ? `Data plot from ${box.plot.file}${box.plot.every ? `, one row in ${box.plot.every}` : ''}` : 'Data plot') : 'Plot settings';
  const node = el('section', { class: 'floating-window data-plot-dialog plot-settings-window', role: 'dialog', 'aria-label': 'Plot settings', 'aria-labelledby': 'plot-settings-title' }, [
    el('header', { class: 'floating-window-header' }, [
      el('h2', { id: 'plot-settings-title', class: 'floating-window-title', text: title }),
      el('button', { type: 'button', class: 'floating-window-close', 'aria-label': 'Close the plot settings', title: 'Close (Escape)', text: '×' }),
    ]),
    el('div', { class: 'plot-settings-body' }, [...(sweep ? [sweep.editor.el] : []), ...plotEdit.parts]),
    el('div', { class: 'dialog-actions plot-settings-actions' }, [
      el('button', { type: 'button', class: 'data-plot-add', text: 'Add file…', title: full ? fullTitle : 'Add traces from a file', disabled: full, onclick: () => { close(); chooseDataFile(box, 'add'); } }),
      expressionButton,
      ...(data && !box.plot.sweep ? [el('button', { type: 'button', class: 'data-plot-reread', text: 'Replace file…', title: 'Replace the traces with the traces of a different file. The plot keeps its position, axes, and zoom.', onclick: () => { close(); chooseDataFile(box); } })] : []),
      ...(update ? [update] : []),
      el('span', { class: 'dialog-actions-gap' }),
      el('button', { type: 'button', text: 'Cancel', onclick: () => close() }),
      applyButton,
    ]),
  ]);
  let chrome = null;
  let stopWatching = () => {};
  function close() {
    if (!node.isConnected) return;
    stopWatching();
    sweep?.dispose();
    plotEdit.dispose();
    chrome?.dispose();
    node.remove();
    if (settingsOpen?.node === node) settingsOpen = null;
    canvasEl.focus({ preventScroll: true });
  }
  // Keys typed in it are its own; Escape closes it, but from a field or the palette.
  node.addEventListener('keydown', (event) => {
    event.stopPropagation();
    plotEdit.key(event);
    if (event.key === 'Escape' && !event.defaultPrevented && !['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName)) { event.preventDefault(); close(); }
  });
  canvasEl.closest('.canvas-pane').append(node);
  chrome = floatingWindow(node, { key: 'plot-settings', onClose: close, place: PLACE.topCenter, resizable: true, help: 'data-plot' });
  chrome.place();
  sweep?.bind(applyButton);
  // Its plot gone (deleted, undone, another design), it goes; given back
  // by undo or redo as a new object, it follows that one.
  stopWatching = afterRender(() => {
    const now = editor.circuit.labels.get(id);
    if (!now?.plot) {
      close();
      logLine('Closed the plot settings, because the plot was removed.');
      return;
    }
    if (now !== box) {
      box = now;
      if (settingsOpen) settingsOpen.box = now;
    }
  });
  settingsOpen = { box, node, close, front: () => chrome.place() };
  plotEdit.show({ keepZoom: false });
  plotEdit.zoomPanes(box.plot);
  node.querySelector('input, select, button:not(.floating-window-close)')?.focus({ preventScroll: true });
}

/**
 * A sweep plot's settings (`target()` the plot's box): the sweep's editor
 * (sweep-plot.js) on what the plot ran, its traces in `draft` (the first of them, marked `sweep`)
 * replaced as a sweep runs -- colored as they were, while as many -- and put
 * back when one is stopped. Returns `{ editor, running(), fresh(),
 * applyAfter(fn), bind(applyButton), write(circuit), dispose() }`: `fresh()` whether
 * the draft's sweep traces are a new sweep's, `write` puts them on the plot
 * (inside a commit), `applyAfter(fn)` sweeps, then calls `fn` once it is done.
 */
function sweepSettings(target, draft, plotEdit) {
  const box = target();
  const count = box.plot.sweep.count;
  draft.traces.forEach((trace, i) => { if (i < count) trace.sweep = true; });
  let original = draft.traces.filter((trace) => trace.sweep);
  let colors = original.map((trace) => trace.color);
  let yLabel = box.plot.y.label;
  let fresh = false;
  let then = null;
  let applyButton = null;
  let gone = false;
  const put = (entries) => {
    const before = draft.traces.filter((trace) => trace.sweep && !trace.removed).length;
    draft.traces = [...entries, ...draft.traces.filter((trace) => !trace.sweep)];
    // Point markers on a sweep's traces that are gone go too.
    const after = draft.traces.filter((trace) => !trace.removed).length;
    if (entries.length !== before) draft.cursors = draft.cursors.filter((c) => c.kind !== 'point' || c.trace < after);
    plotEdit.refresh();
    plotEdit.show();
  };
  const sweepEdit = sweepPlotEditor(box.plot, {
    onPlot: (next, { partial = false } = {}) => {
      if (gone) return;
      if (!next) { put(original); fresh = false; return; }
      const same = next.count === colors.length;
      put(next.traces.map((trace, i) => ({ column: `sweep${i}`, label: trace.label, color: same ? colors[i] : trace.color, points: trace.points, removed: false, sweep: true })));
      // The y axis names the unit its traces leave it, unless named by hand.
      if (next.y && draft.y.label === yLabel) { draft.y.label = next.y.label; plotEdit.refresh(); }
      if (!partial) {
        fresh = true;
        original = draft.traces.filter((trace) => trace.sweep);
        colors = original.map((trace) => trace.color);
        yLabel = draft.y.label;
      }
    },
    onDone: (outcome) => {
      if (gone) return;
      if (applyButton) applyButton.disabled = false;
      const fn = then;
      then = null;
      if (fn && !outcome.stopped && !outcome.error && !sweepEdit.changed()) fn();
    },
  });
  return {
    editor: sweepEdit,
    running: () => sweepEdit.running(),
    fresh: () => fresh,
    bind(button) {
      applyButton = button;
      // While a sweep runs, Apply waits for it.
      new MutationObserver(() => { button.disabled = sweepEdit.running(); }).observe(sweepEdit.el, { subtree: true, attributes: true, attributeFilter: ['data-running'] });
    },
    /** The dialog closed: a sweep running stops, unheard. */
    dispose() {
      gone = true;
      sweepEdit.stop();
    },
    applyAfter(fn) {
      then = fn;
      sweepEdit.run();
      if (!sweepEdit.running()) then = null;
    },
    write(circuit) {
      const shown = draft.traces.filter((trace) => !trace.removed);
      const own = shown.filter((trace) => trace.sweep);
      const traces = [...own, ...shown.filter((trace) => !trace.sweep)].map(({ label, color, points }) => ({ label, color, points }));
      const plotBox = target();
      replaceDataPlotTraces(circuit, plotBox, { traces }, { math: own.length });
      plotBox.plot = normalizePlot({ ...plotBox.plot, sweep: { ...sweepEdit.spec(), count: own.length } });
      for (const axis of ['x', 'y']) setDataPlotAxis(plotBox, axis, { label: draft[axis].label, scale: draft[axis].scale });
    },
  };
}

export function installDataPlotUi() {
  // Another design: the plot settings of this one close.
  onDocumentShown(() => settingsOpen?.close());
  document.getElementById('btn-data-plot')?.addEventListener('click', () => chooseDataFile());
  // Before the window's own drop (a design file opens): a data file plots.
  canvasEl.closest('.canvas-pane')?.addEventListener('drop', dropDataFile);
  document.getElementById('btn-waveform-plot')?.addEventListener('click', () => placeWaveformPlot());
}

/** More → Waveform plot: a plot of one expression, sin(2pi x) over two
 *  periods, placed and its settings opened to write the others. */
export function placeWaveformPlot() {
  let placed = null;
  commit(() => { placed = placeDataPlot(editor.circuit, expressionPlot([expressionTrace({ text: 'sin(2pi x)', from: 0, to: 2 })])); });
  alignLabelColumn(placed.legend.map((label) => label.id), { left: Math.min(...placed.legend.map((l) => l.bbox().x)), top: Math.min(...placed.legend.map((l) => l.bbox().y)), gap: 0 });
  setSelection([]);
  setLabelSelection([placed.box.id]);
  render();
  logLine('Added a waveform plot. To add more traces, click Add expression in its settings.');
  openPlotSettings(placed.box);
}
