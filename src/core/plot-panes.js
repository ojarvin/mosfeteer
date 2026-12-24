/**
 * A plot's subplots (panes): a grid of axes in the one plot box, each
 * trace in one of them. One pane is the plot as it always was; a plot of
 * several keeps
 *
 *   plot.panes = [{ row, col }, { row, col, traces: [id], x?, y?, view? }, ...]
 *   plot.share = { x?: true, y?: true }
 *
 * in reading order (by row, then column). The first pane is the plot's own
 * axes (`plot.x`, `plot.y`, `plot.view`) and holds each trace no other
 * pane names; the others name their traces by id (plot-spec.js: the plot's
 * own traces from 0, then those added from files) and, on a data plot,
 * keep their own axes. A shared x is one x axis (the first pane's) for
 * each pane. Its number is under the lowest pane of each column; a shared y is
 * one y axis for each pane, numbered left of each row's first.
 *
 * Edits go through the working layout (`paneLayout`): each pane with its
 * traces, axes, and zoom. `compactLayout` drops panes without traces,
 * closes up empty rows and columns, and puts the panes in reading order;
 * `withPaneLayout` writes a layout back onto a plot. Markers (plot-cursors.js)
 * name a pane by its index; they follow it as the panes are renumbered.
 */

/** The most panes a plot has. */
const MAX_PLOT_PANES = 8;
/** Where a trace goes, dropped on a pane: into it, or a new pane beside it. */
export const PANE_SIDES = ['into', 'above', 'below', 'left', 'right'];

/** How many trace ids a plot has: its own traces (a root locus's one
 *  curve), then those added from files. */
export function traceIdCount(plot) {
  const own = plot?.kind === 'locus' ? 1 : Array.isArray(plot?.traces) ? plot.traces.length : 0;
  return own + (Array.isArray(plot?.extra) ? plot.extra.length : 0);
}

/** Whether a plot has more than one pane. */
export const hasPanes = (plot) => Array.isArray(plot?.panes) && plot.panes.length > 1;

/** The scale of an analysis plot's axis that has none of its own: a
 *  response's frequency is on a log axis. */
const usualScale = (plot, axis) => (plot?.kind === 'response' && axis === 'x' ? 'log' : 'linear');

const usualScales = (plot) => ({ xScale: usualScale(plot, 'x'), yScale: usualScale(plot, 'y') });

/** Whether the axes of a plot can be linear or log: not the complex plane
 *  of a root locus. */
export const takesScales = (plot) => !!plot && plot.kind !== 'locus';

/** The scale of each axis of a pane of paneLayout: `{ x, y }`. A data
 *  plot's axes have theirs with their names; an analysis plot keeps
 *  `xScale` and `yScale`, each only where it is not the usual one. */
export const paneScales = (pane) => ({ x: pane.x?.scale ?? pane.xScale ?? 'linear', y: pane.y?.scale ?? pane.yScale ?? 'linear' });

/** `pane` of paneLayout with the scale of its axis `axis` set. */
export const withPaneScale = (pane, axis, scale) => (pane[axis] ? { ...pane, [axis]: { ...pane[axis], scale } } : { ...pane, [`${axis}Scale`]: scale });

/** The scales of `pane` as an analysis plot keeps them: those that are not `usual`. */
const keptScales = (pane, usual) => Object.fromEntries(['xScale', 'yScale'].filter((key) => pane[key] && pane[key] !== usual[key]).map((key) => [key, pane[key]]));

/** An analysis plot's scales as it keeps them for its first pane:
 *  `{ xScale?, yScale? }`, a usual one left out. */
export const ownScales = (plot) => keptScales(paneLayout({ kind: plot.kind, xScale: plot.xScale, yScale: plot.yScale }).panes[0], usualScales(plot));

/** A plot's working layout: `{ panes: [{ row, col, traces: [id], x?, y?,
 *  xScale?, yScale?, view? }], share: { x, y } }`, the first pane's axes and
 *  zoom the plot's. An analysis plot's panes each name both scales
 *  (paneScales); a pane that keeps none has the first pane's. */
export function paneLayout(plot) {
  const count = traceIdCount(plot);
  const data = plot?.kind === 'data';
  const scale = (source, axis) => {
    const own = source?.[`${axis}Scale`] ?? plot?.[`${axis}Scale`];
    return takesScales(plot) && (own === 'log' || own === 'linear') ? own : usualScale(plot, axis);
  };
  const own = (source) => ({ ...(data ? { x: source.x, y: source.y } : { xScale: scale(source, 'x'), yScale: scale(source, 'y') }), ...(source.view ? { view: source.view } : {}) });
  if (!hasPanes(plot)) return { panes: [{ row: 0, col: 0, traces: Array.from({ length: count }, (_, i) => i), ...own(plot) }], share: { x: false, y: false } };
  const claimed = new Set(plot.panes.slice(1).flatMap((pane) => pane.traces || []));
  const panes = plot.panes.map((pane, k) => ({
    row: pane.row,
    col: pane.col,
    traces: k ? [...(pane.traces || [])] : Array.from({ length: count }, (_, i) => i).filter((id) => !claimed.has(id)),
    ...own(k ? { ...pane, x: pane.x || plot.x, y: pane.y || plot.y } : plot),
  }));
  return { panes, share: { x: !!plot.share?.x, y: !!plot.share?.y } };
}

/**
 * A layout closed up: panes without traces gone (one is always left),
 * empty rows and columns closed, the panes in reading order. Returns `{
 * layout, order }`, `order[k]` the new index of old pane k (-1 gone).
 */
export function compactLayout(layout) {
  const kept = layout.panes.map((pane, k) => ({ pane, k })).filter(({ pane }) => pane.traces.length);
  const live = kept.length ? kept : [{ pane: { ...layout.panes[0], row: 0, col: 0 }, k: 0 }];
  const rows = [...new Set(live.map(({ pane }) => pane.row))].sort((a, b) => a - b);
  const cols = [...new Set(live.map(({ pane }) => pane.col))].sort((a, b) => a - b);
  const placed = live.map(({ pane, k }) => ({ pane: { ...pane, row: rows.indexOf(pane.row), col: cols.indexOf(pane.col) }, k }))
    .sort((a, b) => a.pane.row - b.pane.row || a.pane.col - b.pane.col);
  const order = layout.panes.map(() => -1);
  placed.forEach(({ k }, i) => { order[k] = i; });
  return { layout: { panes: placed.map(({ pane }) => pane), share: { ...layout.share } }, order };
}

/** Markers that name a pane, renumbered by `order` (compactLayout): one
 *  in a pane that went goes to the first. */
export function remapCursorPanes(cursors, order) {
  if (!Array.isArray(cursors)) return cursors;
  return cursors.map((c) => {
    if (c.pane === undefined) return c;
    const { pane: _pane, ...rest } = c;
    const k = order[c.pane] ?? -1;
    return k > 0 ? { ...rest, pane: k } : rest;
  });
}

/**
 * `plot` with `layout` (compacted here): the first pane's axes and zoom
 * as the plot's, the others in `panes`, the markers renumbered. One pane
 * leaves no `panes` nor `share`. Not normalized.
 */
export function withPaneLayout(plot, layout) {
  const { layout: tidy, order } = compactLayout(layout);
  const { panes: _panes, share: _share, view: _view, xScale: _x, yScale: _y, ...rest } = plot;
  const data = plot.kind === 'data';
  const [first, ...others] = tidy.panes;
  const usual = usualScales(plot);
  const next = { ...rest, ...(data && first.x ? { x: first.x, y: first.y } : {}), ...(data ? {} : keptScales(first, usual)), ...(first.view ? { view: first.view } : {}) };
  if (plot.cursors) next.cursors = remapCursorPanes(plot.cursors, order);
  if (!others.length) {
    if (next.cursors) next.cursors = next.cursors.map(({ pane: _pane, ...c }) => c);
    return next;
  }
  next.panes = [{ row: first.row, col: first.col }, ...others.map((pane) => ({
    row: pane.row, col: pane.col, traces: [...pane.traces].sort((a, b) => a - b),
    ...(data && pane.x ? { x: pane.x, y: pane.y } : {}), ...(data ? {} : keptScales(pane, { ...usual, ...first })), ...(pane.view ? { view: pane.view } : {}),
  }))];
  const share = { ...(tidy.share.x ? { x: true } : {}), ...(tidy.share.y ? { y: true } : {}) };
  if (Object.keys(share).length) next.share = share;
  return next;
}

/** The index of the pane trace `id` is in (the first when none names it). */
export function paneOfTrace(layout, id) {
  const k = layout.panes.findIndex((pane) => pane.traces.includes(id));
  return k < 0 ? 0 : k;
}

/**
 * Trace `id` moved in `layout` into pane `target` (`side` 'into'), or into
 * a new pane above, below, left, or right of it: the cell there when it is
 * empty, else a new row or column. A new pane takes the target's axes (on
 * a data plot) with `axes` its y axis's name instead, and no zoom.
 * Returns the layout compacted (compactLayout), or throws.
 */
export function placeTrace(layout, id, target, side, { yLabel = null } = {}) {
  if (!PANE_SIDES.includes(side)) throw new Error(`a side is ${PANE_SIDES.join(', ')}`);
  const to = layout.panes[target];
  if (!to) throw new Error(`no pane ${target + 1} (the plot has ${layout.panes.length})`);
  const from = layout.panes.findIndex((pane) => pane.traces.includes(id));
  if (from < 0) throw new Error(`no trace ${id + 1}`);
  const panes = layout.panes.map((pane) => ({ ...pane, traces: pane.traces.filter((t) => t !== id) }));
  if (side === 'into') {
    panes[target].traces.push(id);
    return compactLayout({ ...layout, panes });
  }
  if (panes.filter((pane) => pane.traces.length).length >= MAX_PLOT_PANES) throw new Error(`a plot has at most ${MAX_PLOT_PANES} panes`);
  const vertical = side === 'above' || side === 'below';
  const step = side === 'below' || side === 'right' ? 1 : -1;
  const at = { row: to.row + (vertical ? step : 0), col: to.col + (vertical ? 0 : step) };
  // A pane of the target's own trace alone is gone after it moves: its cell is free.
  const taken = (cell) => panes.some((pane) => pane.traces.length && pane.row === cell.row && pane.col === cell.col);
  if (at.row < 0 || at.col < 0 || taken(at)) {
    // A new row (or column) at the drop: the panes from there on move along.
    const key = vertical ? 'row' : 'col';
    const line = step > 0 ? to[key] + 1 : to[key];
    for (const pane of panes) if (pane[key] >= line) pane[key] += 1;
    at[key] = line;
  }
  const axes = to.x ? { x: { ...to.x }, y: { ...to.y, ...(yLabel !== null ? { label: yLabel } : {}) } } : { xScale: to.xScale, yScale: to.yScale };
  panes.push({ row: at.row, col: at.col, traces: [id], ...axes });
  return compactLayout({ ...layout, panes });
}

/** Panes `a` and `b` of `layout` (from 0) trading places in the grid,
 *  each with its traces, axes, and zoom. Returns the layout compacted
 *  (compactLayout), or throws. */
export function swapPanes(layout, a, b) {
  for (const k of [a, b]) if (!Number.isInteger(k) || !layout.panes[k]) throw new Error(`no pane ${k + 1} (the plot has ${layout.panes.length})`);
  const panes = layout.panes.map((pane) => ({ ...pane }));
  [panes[a].row, panes[b].row] = [layout.panes[b].row, layout.panes[a].row];
  [panes[a].col, panes[b].col] = [layout.panes[b].col, layout.panes[a].col];
  return compactLayout({ ...layout, panes });
}

/** The pane of `layout` next to pane `k` on `side` ('above', 'below',
 *  'left', 'right'), or -1. */
export function paneBeside(layout, k, side) {
  const step = { above: [-1, 0], below: [1, 0], left: [0, -1], right: [0, 1] }[side];
  const { row, col } = layout.panes[k] || {};
  return step ? layout.panes.findIndex((p) => p.row === row + step[0] && p.col === col + step[1]) : -1;
}

/** The grid's size: `{ rows, cols }`. */
export function gridSize(layout) {
  return { rows: Math.max(...layout.panes.map((p) => p.row)) + 1, cols: Math.max(...layout.panes.map((p) => p.col)) + 1 };
}

/** Whether pane `k` is the lowest of its column (it numbers a shared x). */
export const lowestInColumn = (layout, k) => !layout.panes.some((p) => p.col === layout.panes[k].col && p.row > layout.panes[k].row);
/** Whether pane `k` is the highest of its column (it names a shared x's marks). */
export const highestInColumn = (layout, k) => !layout.panes.some((p) => p.col === layout.panes[k].col && p.row < layout.panes[k].row);
/** Whether pane `k` is the first of its row (it numbers a shared y). */
export const firstInRow = (layout, k) => !layout.panes.some((p) => p.row === layout.panes[k].row && p.col < layout.panes[k].col);

/** Trace ids moved as their traces move: `order` the old indices of the
 *  traces from id `base` on, in their new order (one left out is gone). */
export function remapPaneTraces(plot, base, order) {
  if (!hasPanes(plot)) return plot;
  const map = (id) => (id < base ? id : order.indexOf(id - base) < 0 ? -1 : base + order.indexOf(id - base));
  return { ...plot, panes: plot.panes.map((pane, k) => (k ? { ...pane, traces: (pane.traces || []).map(map).filter((id) => id >= 0) } : pane)) };
}

/**
 * A stored layout read back (a design file's `panes`, model.js): rows and
 * columns whole and small, each trace in one pane at most, the panes
 * after the first naming traces, compacted. `axis(a)` and `view(p, pane)`
 * check a data plot's pane axes and a pane's zoom (`{ view }` or `{}`). Returns `{ panes, share }`
 * to spread on the plot, with `x`, `y`, the scales, `view` of the first pane when
 * compacting gave it another; `{}` for one pane.
 */
export function readPanes(plot, count, { axis = null, view = () => ({}) } = {}) {
  if (!Array.isArray(plot?.panes) || plot.panes.length < 2) return {};
  const seen = new Set();
  const scalesAt = axis ? [] : paneLayout({ ...plot, panes: plot.panes.map((pane) => pane || {}) }).panes.map(({ xScale, yScale }) => ({ xScale, yScale }));
  const cell = (v) => (Number.isInteger(v) && v >= 0 && v < MAX_PLOT_PANES ? v : null);
  const raw = plot.panes.slice(0, MAX_PLOT_PANES).map((pane, k) => {
    const traces = k ? (Array.isArray(pane?.traces) ? pane.traces : []).filter((id) => Number.isInteger(id) && id >= 0 && id < count && !seen.has(id) && seen.add(id)) : [];
    const axes = axis ? { x: axis(k ? pane?.x || plot.x : plot.x), y: axis(k ? pane?.y || plot.y : plot.y) } : scalesAt[k];
    return { row: cell(pane?.row), col: cell(pane?.col), traces, ...axes, ...view(k ? pane : plot, axes) };
  });
  if (raw.some((pane) => pane.row === null || pane.col === null)) return {};
  raw[0].traces = Array.from({ length: count }, (_, i) => i).filter((id) => !seen.has(id));
  const cells = new Set(raw.map((pane) => `${pane.row},${pane.col}`));
  if (cells.size !== raw.length) return {};
  const stored = withPaneLayout({ kind: plot.kind, ...(plot.cursors ? { cursors: plot.cursors } : {}) }, { panes: raw, share: { x: plot.share?.x === true, y: plot.share?.y === true } });
  const { kind: _kind, ...rest } = stored;
  return rest;
}

/**
 * A Bode plot: the response plots `magnitude` and `phase` of the same
 * traces as one plot, the magnitude over the phase on one shared
 * frequency axis. Each phase is its trace's (`phaseOf`): named by its
 * legend entry. It is drawn in its color and dash. Its marked frequencies are
 * the magnitude's. Not normalized.
 */
export function magnitudeOverPhase(magnitude, phase) {
  if (!magnitude || !phase) return magnitude || phase;
  const n = magnitude.traces.length;
  const { quantity: _quantity, ...rest } = magnitude;
  return {
    ...rest,
    range: { low: Math.min(magnitude.range.low, phase.range.low), high: Math.max(magnitude.range.high, phase.range.high) },
    traces: [...magnitude.traces, ...phase.traces.slice(0, n).map((trace, i) => ({ ...trace, color: magnitude.traces[i].color, phaseOf: i }))],
    panes: [{ row: 0, col: 0 }, { row: 1, col: 0, traces: phase.traces.slice(0, n).map((_, i) => n + i) }],
    share: { x: true },
  };
}
