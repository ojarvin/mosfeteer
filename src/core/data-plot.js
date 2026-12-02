/**
 * Data plots on the drawing: a plot box (`plot.kind` 'data', model.js
 * normalizeDataPlot) built from a text file's columns (csv-data.js), its
 * legend a column of labels beside it as the analysis plots have. The file
 * is read once; the design keeps the traces, never the file. Its axes, its
 * zoom, and its traces are edited here, for the commands and the plot's
 * settings window alike.
 */

import { TRACE_COLORS } from './analysis/signal-flow.js';
import { chooseFigure, newFigureId, placeFigure, settlePlaced } from './figures.js';
import { GRID, snap } from './grid.js';
import { MAX_PLOT_EXTRA, MAX_PLOT_POINTS, PLOT_LEGEND_ROLE, PLOT_LEGEND_SAMPLE_ROOM, leastEvery, normalizePlot, plotLegendCurves } from './model.js';
import { COLOR_PALETTE, colorToken } from './style.js';
import { MAX_DATA_TRACES, columnX, readTable, tableTraces } from './csv-data.js';
import { remapCursorTraces } from './plot-cursors.js';
import { TRACE_DRAWS, expressionPoints, normalizeExpr } from './expression-trace.js';
import { ownTraceCount } from './plot-spec.js';
import { paneRowTops } from './plot-figure.js';
import { plotFontSize } from './render.js';
import { gridSize, hasPanes, paneLayout, paneOfTrace, placeTrace, remapPaneTraces, swapPanes, traceIdCount, withPaneLayout } from './plot-panes.js';

/** The colors a plot's traces take in turn: the analyses' eight, then
 *  eight more of the palette, one for each trace a plot draws. */
export const DATA_TRACE_COLORS = Object.freeze([...TRACE_COLORS, ...['crimson', 'indigo', 'cyan', 'magenta', 'green', 'blue', 'lime', 'slate'].map((token) => COLOR_PALETTE[token])]);

/** A new plot's box on the drawing, in cells. */
export const PLOT_BOX = { w: 20, h: 12 };

/** A new box for `plot`, in cells: each row of panes past the first
 *  (plot-panes.js) half a plot taller. */
export function plotBoxSize(plot) {
  const rows = hasPanes(plot) ? gridSize(paneLayout(plot)).rows : 1;
  return { w: PLOT_BOX.w, h: PLOT_BOX.h + (rows - 1) * (PLOT_BOX.h / 2) };
}

/** An expression's trace (expression-trace.js): `{ label, points, expr,
 *  draw? }`, its label the expression unless given one. Throws when the
 *  expression does not read. */
export function expressionTrace(expr, { label = null, draw = null } = {}) {
  const checked = normalizeExpr(expr);
  const points = expressionPoints(expr);
  if (draw !== null && !TRACE_DRAWS.includes(draw)) throw new Error(`a trace is drawn as ${TRACE_DRAWS.join(', ')}`);
  const shown = draw ?? (checked.every ? 'stems' : 'line');
  return { label: label ?? checked.text, points, expr: checked, ...(shown !== 'line' ? { draw: shown } : {}) };
}

/** A new plot of expressions' traces (`traces`, expressionTrace's), x named `x`. */
export function expressionPlot(traces, { x = 't', y = '' } = {}) {
  return normalizePlot({ kind: 'data', x: { label: x, scale: 'linear' }, y: { label: y, scale: 'linear' }, traces: traces.map((trace, i) => ({ color: DATA_TRACE_COLORS[i % DATA_TRACE_COLORS.length], ...trace })) });
}

/** The plot `table`'s columns `y` against the x columns `xs` make (null
 *  when they make no trace of two points; csv-data.js tableTraces), its
 *  axes named after the columns: x after the first x column, y after one
 *  trace's own name, or none for several, which the legend names. */
export function dataPlot(table, { xs = table.xs, y = table.y, file = '', scale = table.scale, every = 1 } = {}) {
  const traces = tableTraces(table, xs, y, { every }).map((trace, i) => ({ ...trace, color: DATA_TRACE_COLORS[i % DATA_TRACE_COLORS.length] }));
  const first = columnX(xs, Math.min(...y));
  return normalizePlot({
    kind: 'data',
    file,
    every,
    x: { label: first === null ? 'Row' : table.names[first], scale: scale?.x || 'linear' },
    y: { label: traces.length === 1 ? traces[0].label : '', scale: scale?.y || 'linear' },
    traces,
  });
}

/** A column named by its 1-based number or its name (any case), as an
 *  index; 'row' is the row number (null). */
export function columnIndex(table, name) {
  const text = String(name).trim();
  if (/^row$/i.test(text)) return null;
  if (/^\d+$/.test(text)) {
    const index = Number(text) - 1;
    if (index >= 0 && index < table.names.length) return index;
  }
  const index = table.names.findIndex((n) => n.toLowerCase() === text.toLowerCase());
  if (index >= 0) return index;
  throw new Error(`no column "${text}" (columns: ${table.names.map((n, i) => `${i + 1} ${n}`).join(', ')})`);
}

/** The least N whose every Nth row of a file of `rows` data rows (or of
 *  files of these, a list) keeps `traces` traces of each in a plot's
 *  points (model.js MAX_PLOT_POINTS), beside the `kept` points the plot
 *  has already. */
export function leastEveryFor(rows, traces, kept = 0) {
  const files = Array.isArray(rows) ? rows : [rows];
  return leastEvery(files.flatMap((n) => Array.from({ length: Math.max(1, traces) }, () => n)), Math.max(1, MAX_PLOT_POINTS - kept));
}

/** Read `text` as `options` say (csv-data.js readTable, columns by number
 *  or name: `x` one or several, comma-separated, each y read against the
 *  nearest before it) and make its plot. Throws when there is nothing to
 *  plot. */
export function dataPlotFromText(text, { file = '', x, y, xscale, yscale, every = 1, ...read } = {}) {
  const table = readTable(text, read);
  const rows = table.rows.length - table.skip;
  if (!(Number.isInteger(every) && every >= 1)) throw new Error('--every is a whole number of rows, 1 or more');
  const xs = x === undefined ? table.xs : String(x).split(',').map((name) => columnIndex(table, name)).filter((c) => c !== null);
  const yi = y === undefined ? table.y.filter((c) => !xs.includes(c)) : String(y).split(',').map((name) => columnIndex(table, name));
  if (!yi.length) throw new Error('no column of numbers to plot');
  if (yi.length > MAX_DATA_TRACES) throw new Error(`at most ${MAX_DATA_TRACES} traces`);
  const least = leastEveryFor(rows, yi.length);
  if (every < least) throw new Error(`the file has ${rows} rows and a plot keeps ${MAX_PLOT_POINTS} points in all: read one row in ${least} or fewer (--every ${least})`);
  const plot = dataPlot(table, { xs, y: yi, file, every, scale: { x: xscale || table.scale.x, y: yscale || table.scale.y } });
  if (!plot) throw new Error('the columns have no two rows of numbers to plot');
  return plot;
}

/**
 * Put `plot` on the drawing: a box packed clear of what is there
 * (figures.js) or at `at` (its top-left corner), its traces in their
 * colors as a new plot's are, its legend beside it (its labels TeX in the math font with
 * `math`). Returns `{ box, legend }`; the browser
 * stacks the legend again once it has measured it.
 */
export function placeDataPlot(circuit, plot, { at = null, math = false } = {}) {
  const figure = { kind: 'plot', source: 'data', key: 'data', id: newFigureId(circuit) };
  const size = plotBoxSize(plot);
  const spot = at || placeFigure(circuit, 'plot', { size: { w: (size.w + 6) * GRID, h: size.h * GRID } });
  const x = snap(spot.x);
  const y = snap(spot.y);
  const box = circuit.addAnnotation('box', { x, y, end: { x: x + size.w * GRID, y: y + size.h * GRID }, plot, style: { lineStyle: 'solid' }, figure });
  if (!at) settlePlaced(circuit, figure.id);
  const legend = writeLegend(circuit, box, box.plot.traces, null, { math });
  return { box, legend };
}

/**
 * Write a plot into `target` (its data and legend swapped, its place, size,
 * and style kept) or a new box under the drawing; inside a commit. Returns
 * `{ box, ids, left, top }` for the legend's column.
 */
export function writePlot(circuit, target, plot, shown, { identity = null } = {}) {
  let box = target;
  let left;
  let top;
  if (target) {
    // The column is where its curves' entries are (notes may sit apart).
    const entries = circuit.plotLegend(target);
    const named = entries.slice(0, circuit.plotLegendCurves(target).length);
    const old = (named.length ? named : entries).map((label) => label.bbox());
    const frame = target.bbox();
    left = old.length ? Math.min(...old.map((r) => r.x)) : frame.x + frame.w;
    top = old.length ? Math.min(...old.map((r) => r.y)) : frame.y;
    // A column beside the plot never starts inside it, nor in black over
    // its line samples' room: one that slid there goes back beside it.
    const room = target.style.blackTraces ? PLOT_LEGEND_SAMPLE_ROOM : 0;
    if (top < frame.y + frame.h && left > frame.x && left < frame.x + frame.w + room) left = frame.x + frame.w + room;
  } else {
    // Packed clear of what is there (figures.js): the box, and its legend
    // beside it about as wide as a third of the box.
    const size = plotBoxSize(plot);
    const spot = placeFigure(circuit, 'plot', { size: { w: (size.w + 6) * GRID, h: size.h * GRID } });
    // The legend beside the box (a new plot draws in its colors, without
    // line samples): its labels keep their own inset.
    left = spot.x + size.w * GRID;
    top = spot.y;
  }
  const ids = [];
  const figure = identity && { ...identity, id: target?.figure?.id || newFigureId(circuit) };
  if (target) {
    // A trace hidden in the plot's settings stays hidden through an update
    // (a held one by its key, the others by name).
    const before = target.plot?.traces || [];
    // A name past its comma is its numbers then, which may have moved since.
    const base = (label) => String(label).split(',\\ ')[0];
    const wasHidden = (trace) => before.some((old) => old.hidden && (old.hold ? old.hold === trace.hold : !trace.hold && base(old.label) === base(trace.label) && !!old.background === !!trace.background));
    if (Array.isArray(plot.traces) && before.some((old) => old.hidden)) plot = { ...plot, traces: plot.traces.map((trace) => (wasHidden(trace) ? { ...trace, hidden: true } : trace)) };
    // Traces added from files, the markers, and the panes stay through an
    // update (a plot drawn with panes of its own, a Bode plot's, keeps the
    // way it was split since).
    const { extra, cursors, panes, share } = target.plot || {};
    target.plot = normalizePlot({ ...plot, ...(extra ? { extra } : {}), ...(cursors ? { cursors } : {}), ...(panes && traceIdCount({ ...plot, extra }) === traceIdCount(target.plot) ? { panes, share } : {}) });
    // A plot from before figures is this tool's from now on.
    if (figure && !target.figure) target.figure = figure;
    for (const label of circuit.plotLegend(target)) circuit.removeLabel(label.id);
  } else {
    const size = plotBoxSize(plot);
    const x = left - size.w * GRID;
    box = circuit.addAnnotation('box', { x, y: top, end: { x: x + size.w * GRID, y: top + size.h * GRID }, plot, style: { lineStyle: 'solid' }, ...(figure ? { figure } : {}) });
    if (figure) settlePlaced(circuit, figure.id);
  }
  let y = top;
  const add = (text, style, math = true) => {
    const label = circuit.addLabel({ text, math, parent: box.id, role: PLOT_LEGEND_ROLE, align: 'left', x: 0, y: 0, ...(style ? { style } : {}) });
    const size = label.bbox();
    label.moveTo(snap(left + size.w / 2), snap(y + size.h / 2));
    y = label.bbox().y + label.bbox().h;
    ids.push(label.id);
  };
  // The analysis's curves, then a simulated spectrum behind them, then the
  // traces added from files.
  // A hidden trace has no entry: `shown` names the front traces in order.
  const front = (box.plot.traces || []).filter((trace) => !trace.background && trace.phaseOf === undefined);
  const behind = (box.plot.traces || []).filter((trace) => trace.background && !trace.hidden);
  shown.forEach((trace, i) => { if (!front[i]?.hidden) add(`$${trace.label}$`, { color: trace.color }); });
  behind.forEach((trace) => add(`$${trace.label}$`, { color: trace.color }));
  for (const trace of box.plot.extra || []) add(trace.label || ' ', { color: trace.color }, false);
  restackRows(circuit, box);
  return { box, ids, left, top };
}

/** A legend for `traces` beside `box`, one label under another, past the
 *  room the line samples take when it is in black. `math`: whether the labels are
 *  TeX, or how many of the first ones are. */
function writeLegend(circuit, box, traces, at = null, { math = false } = {}) {
  const frame = box.bbox();
  const left = at?.x ?? frame.x + frame.w + (box.style?.blackTraces ? PLOT_LEGEND_SAMPLE_ROOM : 0);
  let top = at?.y ?? frame.y;
  const labels = traces.map((trace, i) => {
    // A label of TeX (`math`: a sweep's) in the math font, as an analysis plot's.
    const tex = math === true || i < math;
    const label = circuit.addLabel({ text: tex ? `$${trace.label}$` : trace.label || ' ', ...(tex ? { math: true } : {}), parent: box.id, role: PLOT_LEGEND_ROLE, align: 'left', x: 0, y: 0, style: { color: trace.color } });
    const size = label.bbox();
    label.moveTo(snap(left + size.w / 2), snap(top + size.h / 2));
    top = label.bbox().y + label.bbox().h;
    return label;
  });
  return labels;
}

/** Stack a plot's legend again (stackPlotLegend) when it has rows of
 *  panes, or had them (`had`) before an edit. */
function restackRows(circuit, box, had) {
  if (circuit && (had || hasPanes(box.plot))) stackPlotLegend(circuit, box);
}

/**
 * The order a plot's legend entries (`labels`, its legend in order) stack
 * in, each with the least it starts below the legend's top: `[{ label,
 * offset }]`. An entry stands by the row of panes its trace is in
 * (plot-panes.js), a note by the first trace's; a row's entries start as
 * far below the first row's as the row's panes start below that row's.
 * One row: the legend's order, every offset 0.
 */
export function plotLegendStack(circuit, box, labels = circuit.plotLegend(box)) {
  const plot = box?.plot;
  if (!hasPanes(plot)) return labels.map((label) => ({ label, offset: 0 }));
  const layout = paneLayout(plot);
  const curves = circuit.plotLegendCurves(box);
  const rowOf = (n) => layout.panes[paneOfTrace(layout, curves[n]?.trace ?? 0)].row;
  const frame = box.bbox();
  const tops = paneRowTops(plot, { height: frame.h, fontSize: box.textSize || plotFontSize(plot, frame.h) });
  const entries = labels.map((label, n) => ({ label, row: rowOf(n), n }));
  const first = Math.min(...entries.map((entry) => entry.row));
  return entries.sort((a, b) => a.row - b.row || a.n - b.n).map(({ label, row }) => ({ label, offset: tops[row] - tops[first] }));
}

/**
 * Stack a plot's legend in a column beside it, its left edge and top at
 * `corner` (where the legend is now when not given): each row of panes'
 * entries from that row's top (plotLegendStack), under the row before's
 * when those reach lower. Returns whether an entry moved.
 */
export function stackPlotLegend(circuit, box, corner = null) {
  const legend = circuit.plotLegend(box);
  if (!legend.length) return false;
  const boxes = legend.map((label) => label.bbox());
  const left = corner?.x ?? Math.min(...boxes.map((r) => r.x));
  const top = corner?.y ?? Math.min(...boxes.map((r) => r.y));
  let y = top;
  let moved = false;
  for (const { label, offset } of plotLegendStack(circuit, box, legend)) {
    y = Math.max(y, top + offset);
    const size = label.bbox();
    const x = snap(left + size.w / 2);
    const cy = snap(y + size.h / 2);
    const anchor = label.anchorWorld();
    if (anchor.x !== x || anchor.y !== cy) {
      label.moveTo(x, cy);
      moved = true;
    }
    y = label.bbox().y + label.bbox().h;
  }
  return moved;
}

function dataPlotOf(box) {
  if (box?.plot?.kind !== 'data') throw new Error(`"${box?.id}" is not a data plot`);
  return box.plot;
}

/** Name an axis ('x' or 'y') of a data plot, or set its scale ('linear',
 *  'log'). A zoom the new scale cannot show (at or under zero on log) goes.
 *  Returns whether anything changed. */
export function setDataPlotAxis(box, axis, { label, scale, pane = 0 } = {}) {
  const plot = dataPlotOf(box);
  if (axis !== 'x' && axis !== 'y') throw new Error('the axis is x or y');
  if (scale !== undefined && scale !== 'log' && scale !== 'linear') throw new Error('the scale is log or linear');
  const layout = paneOf(plot, pane);
  const own = layout.panes[pane];
  own[axis] = { ...own[axis], ...(label !== undefined ? { label } : {}), ...(scale ? { scale } : {}) };
  const next = normalizePlot(withPaneLayout(plot, layout));
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  box.plot = next;
  return true;
}

/** Zoom a data plot's axis to [low, high] in its data's units, or with
 *  null fit it to the data. Returns whether it changed. */
export function setDataPlotView(box, axis, range, { pane = 0 } = {}) {
  const plot = dataPlotOf(box);
  if (axis !== 'x' && axis !== 'y') throw new Error('the axis is x or y');
  if (range && !(range.length === 2 && range.every(Number.isFinite) && range[0] < range[1])) throw new Error('a range is LOW HIGH, low under high');
  const layout = paneOf(plot, pane);
  // A shared axis is the first pane's.
  const own = layout.panes[layout.share[axis] ? 0 : pane];
  if (range && own[axis].scale === 'log' && range[0] <= 0) throw new Error('a log axis shows only positive values');
  const view = { ...(own.view || {}) };
  if (range) view[axis] = range;
  else delete view[axis];
  own.view = Object.keys(view).length ? view : undefined;
  const next = normalizePlot(withPaneLayout(plot, layout));
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  box.plot = next;
  return true;
}

/** `plot`'s working layout (plot-panes.js), checked to have pane `pane` (from 0). */
function paneOf(plot, pane) {
  const layout = paneLayout(plot);
  if (!Number.isInteger(pane) || !layout.panes[pane]) throw new Error(`no pane ${pane + 1} (the plot has ${layout.panes.length})`);
  return layout;
}

/**
 * Move trace `id` (plot-spec.js: the plot's own from 0, then those added
 * from files) of a plot into pane `target` (from 0), or with `side`
 * 'above', 'below', 'left', or 'right' into a new pane there
 * (plot-panes.js placeTrace). A data plot's new pane takes the target's
 * axes, its y named after the trace. Returns whether anything changed.
 */
export function placePlotTrace(box, id, target, side = 'into') {
  const plot = box?.plot;
  if (!takesFileTraces(box)) throw new Error(`"${box?.id}" has no panes`);
  const count = traceIdCount(plot);
  if (!Number.isInteger(id) || id < 0 || id >= count) throw new Error(`no trace ${id + 1} (the plot has ${count})`);
  if (plot.kind === 'response' && plot.traces[id]?.phaseOf !== undefined) throw new Error(`trace ${id + 1} is a phase: it stays in its pane`);
  const layout = paneOf(plot, target);
  const trace = id < ownTraceCount(plot) ? (plot.traces || [])[id] : plot.extra[id - ownTraceCount(plot)];
  const label = plot.kind === 'data' ? trace?.label || '' : null;
  const next = normalizePlot(withPaneLayout(plot, placeTrace(layout, id, target, side, { yLabel: label }).layout));
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  const had = hasPanes(box.plot);
  box.plot = next;
  restackRows(box.circuit, box, had);
  return true;
}

/** Swap panes `a` and `b` (from 0, in reading order) of a plot: each
 *  takes the other's place with its traces, axes, zoom, and markers.
 *  Returns whether anything changed. */
export function swapPlotPanes(box, a, b) {
  const plot = box?.plot;
  if (!takesFileTraces(box)) throw new Error(`"${box?.id}" has no panes`);
  const layout = paneLayout(plot);
  if (layout.panes.length < 2) throw new Error('the plot has one pane: move a trace to a pane of its own first');
  const next = normalizePlot(withPaneLayout(plot, swapPanes(layout, a, b).layout));
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  const had = hasPanes(box.plot);
  box.plot = next;
  restackRows(box.circuit, box, had);
  return true;
}

/** Share a plot's x and y axes among its panes (`{ x, y }`, each on or
 *  off; one left out stays). Returns whether anything changed. */
export function setPlotShare(box, { x, y } = {}) {
  const plot = box?.plot;
  if (!takesFileTraces(box)) throw new Error(`"${box?.id}" has no panes`);
  const layout = paneLayout(plot);
  if (layout.panes.length < 2) throw new Error('the plot has one pane: move a trace to a pane of its own first');
  layout.share = { x: x ?? layout.share.x, y: y ?? layout.share.y };
  const next = normalizePlot(withPaneLayout(plot, layout));
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  const had = hasPanes(box.plot);
  box.plot = next;
  restackRows(box.circuit, box, had);
  return true;
}

/** Set a plot's whole layout (plot-panes.js paneLayout's shape), as its
 *  settings window left it. Returns whether anything changed. */
export function setPlotLayout(box, layout) {
  const plot = box?.plot;
  if (!takesFileTraces(box)) throw new Error(`"${box?.id}" has no panes`);
  const next = normalizePlot(withPaneLayout(plot, layout));
  if (!next || JSON.stringify(next) === JSON.stringify(plot)) return false;
  const had = hasPanes(box.plot);
  box.plot = next;
  restackRows(box.circuit, box, had);
  return true;
}

/** Kinds of analysis plot a file's traces can be added to (`plot.extra`). */
const EXTRA_KINDS = new Set(['response', 'step', 'wave', 'swing', 'locus']);

/**
 * The traces a plot's editor changes: a data plot's own, or those added to
 * an analysis plot from files (`extra`, drawn over the analysis's), with
 * the index of the first one's legend entry and how many there may be.
 */
function editableTraces(box, circuit) {
  const plot = box?.plot;
  if (!plot) throw new Error(`"${box?.id}" is not a plot`);
  if (plot.kind === 'data') return { key: 'traces', traces: plot.traces, offset: 0, max: MAX_DATA_TRACES, min: 1 };
  if (!EXTRA_KINDS.has(plot.kind)) throw new Error(`"${box.id}" takes no traces from a file`);
  const traces = plot.extra || [];
  return { key: 'extra', traces, offset: circuit.plotLegendCurves(box).length - traces.length, max: MAX_PLOT_EXTRA, min: 0 };
}

/**
 * What a file's x and y mean on `plot`, for its traces to be read in the
 * plot's own units: `[{ key, text, scale }]` per axis, the first each one's
 * own. A response's x is an angular frequency (or f/fs), so a file in hertz
 * is scaled by 2π; its magnitude is in dB, so a plain ratio is taken
 * 20 log10.
 */
export function fileUnits(plot) {
  if (plot?.kind !== 'response' || plot.axis === 'normalized') return { x: [], y: [] };
  return {
    x: [{ key: 'rad/s', text: 'rad/s' }, { key: 'Hz', text: 'Hz (×2π)' }],
    y: plot.quantity === 'phase' ? [] : [{ key: 'dB', text: 'dB' }, { key: 'ratio', text: 'Ratio (20 log₁₀)' }],
  };
}

/** `traces`' points read as `units` say ({ x: 'Hz', y: 'ratio' }, fileUnits) in `plot`'s own units. */
export function inPlotUnits(plot, traces, units = {}) {
  const sx = units.x === 'Hz' ? 2 * Math.PI : 1;
  const ty = units.y === 'ratio' ? (v) => (v > 0 ? 20 * Math.log10(v) : NaN) : (v) => v;
  if (sx === 1 && units.y !== 'ratio') return traces;
  return traces.map((trace) => ({ ...trace, points: trace.points.map(([x, y]) => [x * sx, ty(y)]).filter(([, y]) => Number.isFinite(y)) }));
}

/** Whether `box` is a plot a file's traces can go on. */
export function takesFileTraces(box) {
  return box?.plot?.kind === 'data' || EXTRA_KINDS.has(box?.plot?.kind);
}

/** The legend entries a plot's editable traces have, after `offset`. */
const ownEntries = (circuit, box, { offset, traces }) => circuit.plotLegend(box).slice(offset, offset + traces.length);

/** Put `labels` last in the drawing's labels: the legend is read in their order. */
function putLast(circuit, labels) {
  for (const label of labels) {
    circuit.labels.delete(label.id);
    circuit.labels.set(label.id, label);
  }
}

/** Rename or recolor trace `index` (from 0) of a plot (a data plot's, or
 *  one added to an analysis plot), its legend entry with it; a color is one
 *  of the palette's (its name or value). `draw` (line, stairs, stems) sets
 *  how it is drawn; `expr` draws it again from an expression
 *  (expression-trace.js). Returns whether anything changed. */
export function setPlotTrace(circuit, box, index, { label, color, draw, expr } = {}) {
  const own = editableTraces(box, circuit);
  const trace = own.traces[index];
  if (!trace) throw new Error(`no trace ${index + 1} (the plot has ${own.traces.length})`);
  const token = color === undefined ? null : colorToken(color);
  if (color !== undefined && !token) throw new Error(`a color is one of ${Object.keys(COLOR_PALETTE).join(', ')}`);
  if (draw !== undefined && !TRACE_DRAWS.includes(draw)) throw new Error(`a trace is drawn as ${TRACE_DRAWS.join(', ')}`);
  const { draw: _draw, ...rest } = trace;
  const look = draw === undefined ? (trace.draw ? { draw: trace.draw } : {}) : draw === 'line' ? {} : { draw };
  // An expression's trace drawn again from it (expression-trace.js).
  const drawn = expr ? { expr: normalizeExpr(expr), points: expressionPoints(expr) } : {};
  const next = { ...rest, ...look, ...drawn, ...(label !== undefined ? { label: String(label).slice(0, 400) } : {}), ...(token ? { color: COLOR_PALETTE[token] } : {}) };
  if (JSON.stringify(next) === JSON.stringify(trace)) return false;
  box.plot = normalizePlot({ ...box.plot, [own.key]: own.traces.map((t, i) => (i === index ? next : t)) });
  const entry = ownEntries(circuit, box, own)[index];
  if (entry) {
    if (next.label !== trace.label) {
      // Its left edge stays beside the plot as its text grows or shrinks.
      const left = entry.bbox().x;
      entry.setText(next.label || ' ');
      const anchor = entry.anchorWorld();
      entry.moveTo(anchor.x + left - entry.bbox().x, anchor.y);
    }
    entry.style = { ...entry.style, color: next.color };
  }
  return true;
}

/** Move trace `from` (from 0) of a plot to position `to`: a later trace
 *  draws over an earlier one. Its legend entry moves with it, those
 *  entries stacked again in the new order from where they start. Returns
 *  whether it moved. */
export function movePlotTrace(circuit, box, from, to) {
  const own = editableTraces(box, circuit);
  const count = own.traces.length;
  for (const [n, i] of [['trace', from], ['position', to]]) if (!Number.isInteger(i) || i < 0 || i >= count) throw new Error(`no ${n} ${i + 1} (the plot has ${count})`);
  if (from === to) return false;
  const order = own.traces.map((_, i) => i);
  order.splice(to, 0, order.splice(from, 1)[0]);
  const legend = circuit.plotLegend(box);
  const entries = ownEntries(circuit, box, own);
  box.plot = normalizePlot({ ...remapPaneTraces(remapCursorTraces(box.plot, ownBase(box.plot, own), order), ownBase(box.plot, own), order), [own.key]: order.map((i) => own.traces[i]) });
  if (entries.length === count) {
    const left = Math.min(...entries.map((l) => l.bbox().x));
    let top = Math.min(...entries.map((l) => l.bbox().y));
    const moved = order.map((i) => entries[i]);
    putLast(circuit, [...moved, ...legend.slice(own.offset + count)]);
    for (const label of moved) {
      const size = label.bbox();
      label.moveTo(snap(left + size.w / 2), snap(top + size.h / 2));
      top = label.bbox().y + label.bbox().h;
    }
    restackRows(circuit, box);
  }
  return true;
}

/**
 * Show or hide a response plot's own traces (its curves and spectra),
 * `shown[i]` for trace i: a hidden one stays in the plot's data, drawn
 * again once shown, but is not drawn and has no legend entry. The entries
 * are written again in the legend's order where its column starts, the
 * traces added from files and the notes stacked after them. Returns
 * whether anything changed.
 */
export function setPlotTracesShown(circuit, box, shown) {
  const plot = box?.plot;
  if (plot?.kind !== 'response') throw new Error(`"${box?.id}" is not a response plot`);
  const next = plot.traces.map((trace, i) => {
    const { hidden: _hidden, ...rest } = trace;
    return shown[i] === false ? { ...rest, hidden: true } : shown[i] === true ? rest : trace;
  });
  if (next.every((trace, i) => !!trace.hidden === !!plot.traces[i].hidden)) return false;
  const legend = circuit.plotLegend(box);
  const own = circuit.plotLegendCurves(box).filter((curve) => curve.trace < plot.traces.length);
  const entries = legend.slice(0, own.length);
  const rest = legend.slice(own.length);
  const frame = box.bbox();
  const at = legend.length
    ? { x: Math.min(...legend.map((l) => l.bbox().x)), y: Math.min(...legend.map((l) => l.bbox().y)) }
    : { x: frame.x + frame.w + (box.style?.blackTraces ? PLOT_LEGEND_SAMPLE_ROOM : 0), y: frame.y };
  for (const label of entries) circuit.removeLabel(label.id);
  box.plot = normalizePlot({ ...plot, traces: next });
  // In the legend's order: the curves, then the spectra behind them.
  const order = plotLegendCurves(box.plot).filter((curve) => curve.trace < next.length).map((curve) => next[curve.trace]);
  let top = at.y;
  for (const trace of order) {
    const label = circuit.addLabel({ text: `$${trace.label}$`, math: true, parent: box.id, role: PLOT_LEGEND_ROLE, align: 'left', x: 0, y: 0, style: { color: trace.color } });
    const size = label.bbox();
    label.moveTo(snap(at.x + size.w / 2), snap(top + size.h / 2));
    top = label.bbox().y + label.bbox().h;
  }
  putLast(circuit, rest);
  for (const label of rest) {
    const size = label.bbox();
    label.moveTo(snap(at.x + size.w / 2), snap(top + size.h / 2));
    top = label.bbox().y + label.bbox().h;
  }
  restackRows(circuit, box);
  return true;
}

/** Recolor a response plot's own traces, `colors[i]` for trace i (a
 *  palette value), and their legend entries. Returns whether anything
 *  changed. */
export function setPlotCurveColors(circuit, box, colors) {
  const plot = box?.plot;
  if (plot?.kind !== 'response') throw new Error(`"${box?.id}" is not a response plot`);
  const next = plot.traces.map((trace, i) => (colors[i] && colors[i] !== trace.color ? { ...trace, color: colors[i] } : trace));
  if (next.every((trace, i) => trace === plot.traces[i])) return false;
  box.plot = normalizePlot({ ...plot, traces: next });
  const legend = circuit.plotLegend(box);
  circuit.plotLegendCurves(box).forEach((curve, n) => {
    if (curve.trace < next.length && legend[n]) legend[n].style = { ...legend[n].style, color: next[curve.trace].color };
  });
  return true;
}

/** Take trace `index` (from 0) off a plot, and its legend entry. A data
 *  plot keeps one. */
export function removePlotTrace(circuit, box, index) {
  const own = editableTraces(box, circuit);
  if (!Number.isInteger(index) || index < 0 || index >= own.traces.length) throw new Error(`no trace ${index + 1} (the plot has ${own.traces.length})`);
  if (own.traces.length <= own.min) throw new Error('a plot keeps one trace at least');
  const entry = ownEntries(circuit, box, own)[index];
  if (entry) circuit.removeLabel(entry.id);
  const order = own.traces.map((_, i) => i).filter((i) => i !== index);
  const had = hasPanes(box.plot);
  box.plot = normalizePlot({ ...remapPaneTraces(remapCursorTraces(box.plot, ownBase(box.plot, own), order), ownBase(box.plot, own), order), [own.key]: own.traces.filter((_, i) => i !== index) });
  restackRows(circuit, box, had);
}

/** The trace id (plot-spec.js) of a plot's first editable trace. */
const ownBase = (plot, own) => (own.key === 'extra' ? ownTraceCount(plot) : 0);

/** Set a plot's markers (plot-cursors.js), each with whether its numbers
 *  show. Returns whether anything changed. */
export function setPlotCursors(box, cursors) {
  const plot = box?.plot;
  if (!plot || !takesFileTraces(box)) throw new Error(`"${box?.id}" takes no markers`);
  const { cursors: _cursors, cursorValues: _values, ...rest } = plot;
  const next = normalizePlot({ ...rest, cursors });
  if (JSON.stringify(next) === JSON.stringify(plot)) return false;
  box.plot = next;
  return true;
}

/** The names of the files a plot's traces came from, each once. */
function joinFiles(...names) {
  const files = [...new Set(names.flatMap((name) => String(name || '').split(', ')).filter(Boolean))];
  return files.join(', ').slice(0, 200);
}

/** Add `traces` ({ label, points, color? }, in the plot's own units) to a
 *  data plot or an analysis plot, read from the file `file`, their legend
 *  entries under its others. A trace without a color takes one the plot
 *  does not use yet. Returns the new entries. */
export function appendPlotTraces(circuit, box, traces, { file = '' } = {}) {
  const own = editableTraces(box, circuit);
  const plot = box.plot;
  if (!traces.length) throw new Error('no trace to add');
  if (own.traces.length + traces.length > own.max) throw new Error(`a plot takes at most ${own.max} traces ${own.key === 'extra' ? 'from files ' : ''}(it has ${own.traces.length})`);
  const used = new Set([...(plot.traces || []), ...own.traces].map((t) => t.color).concat(plot.color || []));
  const added = traces.map((trace) => {
    const color = trace.color || DATA_TRACE_COLORS.find((c) => !used.has(c)) || DATA_TRACE_COLORS[0];
    used.add(color);
    return { label: trace.label, color, points: trace.points, ...(trace.expr ? { expr: trace.expr } : {}), ...(trace.draw ? { draw: trace.draw } : {}) };
  });
  // Never thinned to fit: the plot's points and the new ones together.
  const kept = own.traces.reduce((sum, t) => sum + t.points.length, 0);
  const adding = added.reduce((sum, t) => sum + t.points.length, 0);
  if (kept + adding > MAX_PLOT_POINTS) throw new Error(`a plot keeps ${MAX_PLOT_POINTS} points in all: it has ${kept}, and these add ${adding}`);
  const next = normalizePlot({ ...plot, ...(own.key === 'traces' ? { file: joinFiles(plot.file, file) } : {}), [own.key]: [...own.traces, ...added] });
  if (!next || (next[own.key] || []).length !== own.traces.length + added.length) throw new Error('a trace to add has no two points to plot');
  const legend = circuit.plotLegend(box);
  const below = legend.length ? { x: Math.min(...legend.map((l) => l.bbox().x)), y: Math.max(...legend.map((l) => l.bbox().y + l.bbox().h)) } : null;
  box.plot = next;
  const entries = writeLegend(circuit, box, next[own.key].slice(own.traces.length), below);
  // Notes (an analysis plot's SNDR) stay after the curves' entries.
  putLast(circuit, legend.slice(own.offset + own.traces.length));
  restackRows(circuit, box);
  return entries;
}

/** Replace a data plot's traces with `plot`'s (the file read again, or
 *  other columns, or a sweep run again), keeping its place, size, style,
 *  axes' names and scales (but a `plot.y` given), and zoom; its legend is
 *  written again where it was (`math`: as writeLegend's). */
export function replaceDataPlotTraces(circuit, box, plot, { math = false } = {}) {
  const old = dataPlotOf(box);
  const legend = circuit.plotLegend(box);
  const at = legend.length ? { x: Math.min(...legend.map((l) => l.bbox().x)), y: Math.min(...legend.map((l) => l.bbox().y)) } : null;
  for (const label of legend) circuit.removeLabel(label.id);
  const had = hasPanes(old);
  box.plot = normalizePlot({ ...old, file: plot.file || old.file, every: plot.every, ...(plot.y ? { y: plot.y } : {}), traces: plot.traces });
  const entries = writeLegend(circuit, box, box.plot.traces, at, { math });
  restackRows(circuit, box, had);
  return entries;
}

/**
 * An analysis's plot on the drawing as its figure `identity` ({ kind:
 * 'plot', source, key }): the one there rewritten in place (its place,
 * size, and style kept), else a new box packed clear of what is there.
 * `shown` names the traces ({ label, color }) for the legend. Returns
 * { box, updated }.
 */
export function writeAnalysisPlot(circuit, plot, shown, identity) {
  const target = chooseFigure(circuit, identity)?.labels.find((label) => label.plot) || null;
  const { box } = writePlot(circuit, target, plot, shown, { identity });
  return { box, updated: !!target };
}
