/**
 * A plot on the drawing laid out from the spec its window shows
 * (plot-spec.js `plotSpec`): one layout for each kind -- responses,
 * steps and waveforms, swing, root locus, data -- as plain drawing items
 * (bode-figure.js's: lines, paths, dots, texts with `_{}`/`^{}` markup),
 * set as a journal figure: the axes left and below, numbered, their titles
 * outside the numbers, the curves cut to the pane. The view is the
 * window's (plot-scale.js `specView`), its y axis rounded out to its ticks,
 * or the one the plot was zoomed to (`plot.view`, in its data's units).
 *
 * Items carry their roles (render.js strokes them): axis, grid, minor,
 * tick, number, label, zero, band, marker, corner, curve, spectrum,
 * asymptote. A curve's path or dot also carries `color` and `trace`, the
 * index of its series' trace.
 */

import { axisTitles, clipToPane, frameAxes, framePane } from './bode-figure.js';
import { mathRuns } from './math-text.js';
import { gridSize, hasPanes, paneLayout } from './plot-panes.js';
import { paneSpecs } from './plot-spec.js';
import { cursorTitleRow } from './plot-cursors.js';
import { axisTicks, cornerPruned, logMinorGrid, niceStep, seriesPoints, siTicks, specView, tickText, toU, toUY } from './plot-scale.js';

/** Whole multiples a stepped axis (dB, degrees) ticks in, as it crowds:
 *  20 dB then 40, 50, 80, 100; 45° then 90, 180; 10 dB then 20, 40. */
const STEP_MULTIPLES = [1, 2, 2.5, 4, 5, 10, 20, 50, 100];

/** Whether `value` is 1, 2 or 5 times a power of ten. */
const round125 = (value) => [1, 2, 5].some((m) => Math.abs(value / 10 ** Math.floor(Math.log10(value) + 1e-9) - m) < 1e-9);

/** An axis's ticks over `range` (u), about `target` of them (three at
 *  least on a linear axis): a log axis
 *  as plot-scale.js ticks it, which numbers each decade it can; a linear
 *  one with a `step` in whole multiples of it that fall on both its ends,
 *  so its numbers reach them. */
function figureTicks(scale, [low, high], target, step) {
  if (!step || scale !== 'linear') {
    // A short pane of tall text still numbers a linear axis three times at least.
    let ticks = axisTicks(scale, low, high, { target });
    for (let more = target + 1; scale === 'linear' && ticks.length < 3 && more <= target + 4; more += 1) ticks = axisTicks(scale, low, high, { target: more });
    return ticks;
  }
  const onEnds = (s) => [low, high].every((v) => Math.abs(v / s - Math.round(v / s)) < 1e-9);
  const choices = STEP_MULTIPLES.map((m) => m * step).filter((s, i) => (STEP_MULTIPLES[i] !== 2.5 || round125(s)) && (!Number.isInteger(step) || Number.isInteger(s)) && onEnds(s) && (high - low) / s >= 2);
  const every = choices.find((s) => (high - low) / s < target + 1) ?? choices.at(-1) ?? niceStep((high - low) / target);
  const ticks = [];
  for (let v = Math.ceil(low / every - 1e-9) * every; v <= high + every * 1e-9; v += every) ticks.push({ u: v + 0, text: tickText(v + 0, every), major: true });
  return ticks;
}

/** A series' role as the drawing strokes it. */
const ITEM_ROLE = { background: 'spectrum', band: 'band', asymptote: 'asymptote' };

/** Room left of a pane and under it, in em (bode-figure.js framePane's):
 *  the axis numbers, then the axis title outside them; a shared axis's
 *  inner panes keep a gap. */
const LEFT_EM = 4.9;
const BOTTOM_EM = 3.4;
const GAP_EM = 0.9;
/** Room left of a pane besides its widest y number, in em: the gap to the
 *  axis, the axis title, and the gap between them. */
const LEFT_BESIDE_EM = 2.4;

/** About how wide a number is in the math font, in em: digits half an em,
 *  a point or a dot narrower, a minus wider, a superscript at its size. */
export function numberWidthEm(text) {
  const glyph = (ch) => (/[.,·]/.test(ch) ? 0.3 : /[−-]/.test(ch) ? 0.78 : 0.5);
  return mathRuns(text).reduce((sum, run) => sum + [...run.text].reduce((w, ch) => w + glyph(ch), 0) * (run.sub || run.super ? 0.68 : 1), 0);
}

/** The room left of a pane its y numbers need (`items` drawn), in px: at
 *  least LEFT_EM, more for numbers wider than it holds. */
function leftRoom(items, em) {
  const widest = Math.max(0, ...items.filter((item) => item.role === 'number' && item.anchor === 'end').map((item) => numberWidthEm(item.text)));
  return Math.max(LEFT_EM, widest + LEFT_BESIDE_EM) * em;
}

/**
 * Lay out `plot` (an analysis plot or a data plot, as a plot annotation
 * keeps it) in a `width` x `height` box, its text `fontSize` tall; `right`
 * is the room right of the pane. Its panes (plot-panes.js) share the box
 * in their grid. Returns { width, height, items, panes: [{ pane, spec,
 * ranges, toPx }], and the first pane's pane, ranges (u coordinates), and
 * toPx: { x(u), y(u) } }.
 */
export function plotFigure(plot, { width = 480, height = 260, fontSize = 11, right } = {}) {
  const em = fontSize;
  // Laid out one time with the usual room left of each pane, then again with
  // room for numbers wider than that (-40000), clear of the y title.
  const first = layOut(plot, { width, height, em, right });
  const wider = first.lefts.some((left, c) => left > first.used[c] + 1e-9);
  const { items, panes } = wider ? layOut(plot, { width, height, em, right, lefts: first.lefts }) : first;
  return { width, height, items, panes, pane: panes[0].pane, ranges: panes[0].ranges, toPx: panes[0].toPx };
}

/** The plot kinds plotFigure lays out; the others are Bode sketches (bode-figure.js). */
export const FIGURE_PLOT_KINDS = Object.freeze(new Set(['response', 'swing', 'step', 'wave', 'locus', 'data']));

const sum = (list, n = list.length) => list.slice(0, n).reduce((a, b) => a + b, 0);

/** The room over and under each of `rows` rows of panes in a box `height`
 *  tall, and each row's height. */
function rowRoom(plot, rows, share, height, em) {
  // A vertical marker's label takes a row above the top panes.
  const tops = Array.from({ length: rows }, (_, r) => (r === 0 ? (cursorTitleRow(plot.cursors) ? 2.1 : 0.9) : share.x ? 0 : GAP_EM) * em);
  const bottoms = Array.from({ length: rows }, (_, r) => (share.x && r < rows - 1 ? GAP_EM : BOTTOM_EM) * em);
  return { tops, bottoms, h: Math.max(10, (height - sum(tops) - sum(bottoms)) / rows) };
}

/** Where each row of a plot's panes (plot-panes.js) starts, down from the
 *  top of its box `height` tall, its text `fontSize` tall, as plotFigure
 *  lays it out. One row: [0]. */
export function paneRowTops(plot, { height, fontSize }) {
  if (!hasPanes(plot)) return [0];
  const layout = paneLayout(plot);
  const { rows } = gridSize(layout);
  const { tops, bottoms, h } = rowRoom(plot, rows, layout.share, height, fontSize);
  return Array.from({ length: rows }, (_, r) => sum(tops, r + 1) + sum(bottoms, r) + r * h);
}

/** `plot` laid out (plotFigure's), each column's room left of its panes
 *  `lefts` (px) or the usual. Returns `{ items, panes, used, lefts }`:
 *  the room each column had, and the room its y numbers need. */
function layOut(plot, { width, height, em, right, lefts: given = null }) {
  const grid = paneSpecs(plot);
  const items = [];
  const panes = [];
  if (grid.panes.length === 1) {
    const left = given ? given[0] : LEFT_EM * em;
    const pane = framePane(width, height, em, plot, right, left);
    const entry = grid.panes[0];
    panes.push({ ...drawPane(items, entry.spec, pane, em, plot.view || {}, { x: true, y: true, marks: true }), spec: entry.spec, cursors: entry.cursors });
    axisTitles(items, pane, em, { x: entry.spec.x.title ?? entry.spec.x.label ?? '', y: entry.spec.y.title ?? entry.spec.y.label ?? '' });
    return { items, panes, used: [left], lefts: [leftRoom(items, em)] };
  }
  const { rows, cols, share, layout } = grid;
  const edge = right ?? 0.9 * em;
  const lefts = Array.from({ length: cols }, (_, c) => (share.y && c > 0 ? GAP_EM * em : given ? given[c] : LEFT_EM * em));
  const rights = Array.from({ length: cols }, (_, c) => (c === cols - 1 ? edge : share.y ? 0 : GAP_EM * em));
  const { tops, bottoms, h } = rowRoom(plot, rows, share, height, em);
  const w = Math.max(10, (width - sum(lefts) - sum(rights)) / cols);
  const zoomOf = (k) => {
    const own = layout.panes[k].view || {};
    const firstView = layout.panes[0].view || {};
    return { ...(share.x ? (firstView.x ? { x: firstView.x } : {}) : own.x ? { x: own.x } : {}), ...(share.y ? (firstView.y ? { y: firstView.y } : {}) : own.y ? { y: own.y } : {}) };
  };
  // The room each column's y numbers need.
  const needs = lefts.map((left) => left);
  grid.panes.forEach((entry, k) => {
    const { row: r, col: c } = entry;
    const pane = { x: sum(lefts, c + 1) + sum(rights, c) + c * w, y: sum(tops, r + 1) + sum(bottoms, r) + r * h, w, h };
    const own = [];
    panes.push({ ...drawPane(own, entry.spec, pane, em, zoomOf(k), { x: entry.x.numbers, y: entry.y.numbers, marks: entry.marks, under: !entry.x.numbers }), spec: entry.spec, cursors: entry.cursors });
    if (entry.y.numbers) needs[c] = Math.max(c > 0 && share.y ? 0 : needs[c], leftRoom(own, em));
    items.push(...own);
    // Axis titles where the numbers are: under the pane, left of it.
    if (entry.x.numbers) items.push({ type: 'text', x: pane.x + pane.w / 2, y: pane.y + pane.h + 2.9 * em, text: entry.spec.x.title ?? entry.spec.x.label ?? '', anchor: 'middle', role: 'label' });
    if (entry.y.numbers) items.push({ type: 'text', x: pane.x - lefts[c] + 1.05 * em, y: pane.y + pane.h / 2, text: entry.spec.y.title ?? entry.spec.y.label ?? '', anchor: 'middle', role: 'label', rotate: -90 });
  });
  return { items, panes, used: lefts, lefts: needs.map((need, c) => (share.y && c > 0 ? lefts[c] : need)) };
}

/**
 * One pane's axes, grid, lines, and curves into `items`: `spec` in the box
 * `pane`. The pane is zoomed to `zoom` ({ x?, y? } in its data's units) or fitted; `show`
 * says whether its x and y numbers and its marked lines' names are drawn,
 * and `under` that a pane sits right under it (its lowest y number left out).
 * Returns { pane, ranges, toPx }.
 */
function drawPane(items, spec, pane, em, zoom, show) {
  const xs = spec.x.scale || 'linear';
  const ys = spec.y.scale || 'linear';
  // A zoomed plot keeps the limits it was annotated at; else it shows all
  // its data, a linear y axis without whole steps of its own (dB, degrees)
  // rounded out to its ticks.
  const fitted = specView(spec, pane);
  const xTarget = Math.max(2, Math.round(pane.w / ((xs === 'log' ? 3 : 6) * em)));
  const yTarget = Math.max(2, Math.round(pane.h / (3 * em)));
  const view = { x: zoom.x ? zoom.x.map((v) => toU(xs, v)) : fitted.x, y: zoom.y ? zoom.y.map((v) => toUY(ys, v)) : fitted.y };
  if (!zoom.y && !spec.equal && !spec.y.step && ys === 'linear') {
    const ticks = figureTicks(ys, view.y, yTarget, spec.y.step);
    const step = ticks.length > 1 ? ticks[1].u - ticks[0].u : 0;
    if (step > 0) view.y = [Math.floor(view.y[0] / step + 1e-9) * step + 0, Math.ceil(view.y[1] / step - 1e-9) * step + 0];
  }
  const X = (u) => pane.x + ((u - view.x[0]) / (view.x[1] - view.x[0] || 1)) * pane.w;
  const Y = (u) => pane.y + ((view.y[1] - u) / (view.y[1] - view.y[0] || 1)) * pane.h;
  const inX = (u) => u > view.x[0] + 1e-9 && u < view.x[1] - 1e-9;
  const inY = (u) => u > view.y[0] + 1e-9 && u < view.y[1] - 1e-9;
  const vertical = (u, role) => items.push({ type: 'line', x1: X(u), y1: pane.y, x2: X(u), y2: pane.y + pane.h, role });
  const horizontal = (u, role) => items.push({ type: 'line', x1: pane.x, y1: Y(u), x2: pane.x + pane.w, y2: Y(u), role });

  frameAxes(items, pane);
  // The grid: faint lines through each decade of a log axis, under the
  // numbered ones; numbers under the x axis and left of the y axis.
  // Zoomed in, an axis ticks what it shows rather than its whole steps.
  const xTicks = figureTicks(xs, view.x, xTarget, zoom.x ? null : spec.x.step);
  const yTicks = figureTicks(ys, view.y, yTarget, zoom.y ? null : spec.y.step);
  if (xs === 'log') for (const u of logMinorGrid(view.x[0], view.x[1], { ticks: xTicks.map((t) => t.u), length: pane.w, minDecade: 4 * em })) vertical(u, 'minor');
  if (ys === 'log') for (const u of logMinorGrid(view.y[0], view.y[1], { ticks: yTicks.map((t) => t.u), length: pane.h, minDecade: 3 * em })) horizontal(u, 'minor');
  // Numbers that can need powers of ten take an SI prefix (25µ).
  const xNumbers = siTicks(xTicks, xs);
  const yNumbers = siTicks(yTicks, ys);
  const xNumbered = show.x ? xNumbers.filter((tick) => tick.major || xTicks.length <= 12) : [];
  for (const tick of xTicks) {
    vertical(tick.u, tick.major ? 'grid' : 'minor');
    items.push({ type: 'line', x1: X(tick.u), y1: pane.y + pane.h, x2: X(tick.u), y2: pane.y + pane.h - 0.36 * em, role: 'tick' });
  }
  for (const tick of yTicks) horizontal(tick.u, 'grid');
  for (const tick of xNumbered) items.push({ type: 'text', x: X(tick.u), y: pane.y + pane.h + 1.3 * em, text: tick.text, anchor: 'middle', role: 'number' });
  // A pane right over another (a shared x) leaves its lowest number to the one below.
  const yNumbered = show.y ? cornerPruned(yNumbers, xNumbered, view).filter((tick) => !show.under || Math.abs(tick.u - view.y[0]) > 1e-9 * Math.max(1, Math.abs(view.y[1] - view.y[0]))) : [];
  for (const tick of yNumbered) items.push({ type: 'text', x: pane.x - 0.45 * em, y: Y(tick.u) + 0.36 * em, text: tick.text, anchor: 'end', role: 'number' });
  for (const line of spec.hlines || []) {
    const u = toUY(ys, line.y);
    if (Number.isFinite(u) && inY(u)) horizontal(u, line.role || 'zero');
  }
  // Marked lines. Their names are at the top inside the pane: left of the line in the
  // right half, else right of it; a name close to the one before a line lower.
  let previous = null;
  let row = 0;
  const marks = (spec.vlines || []).map((line) => ({ ...line, u: toU(xs, line.x) })).filter((line) => Number.isFinite(line.u) && inX(line.u)).sort((a, b) => a.u - b.u);
  for (const line of marks) {
    vertical(line.u, line.role || 'marker');
    if (!line.label || !show.marks) continue;
    const at = X(line.u);
    const right = at > pane.x + pane.w / 2;
    row = previous !== null && at - previous < 3 * em ? row + 1 : 0;
    previous = at;
    items.push({ type: 'text', x: at + (right ? -0.35 : 0.35) * em, y: pane.y + (1.2 + 1.2 * row) * em, text: line.label, anchor: right ? 'end' : 'start', role: line.role || 'marker' });
  }
  // The curves, cut to the pane; a value off the top (Infinity) runs up out
  // of it, and far values are pinned near it so their slope stays.
  const pin = (v, low, high) => Math.max(low - 4 * (high - low), Math.min(high + 4 * (high - low), v));
  const py = (u) => (u === Infinity ? pane.y - 4 * pane.h : pin(Y(u), pane.y, pane.y + pane.h));
  const curves = [];
  const dots = [];
  for (const series of spec.series) {
    const role = ITEM_ROLE[series.role] || 'curve';
    const own = series.trace !== undefined ? { color: series.color, trace: series.trace } : {};
    const points = seriesPoints(spec, series);
    // Stems: a line from zero (a log axis's bottom) to each value, a dot on it.
    if (series.stems) {
      const zero = Y(Math.min(Math.max(ys === 'log' ? view.y[0] : 0, view.y[0]), view.y[1]));
      for (const [u, v] of points) {
        if (!Number.isFinite(v)) continue;
        curves.push({ type: 'path', points: [{ x: X(u), y: zero }, { x: X(u), y: py(v) }], role, stem: true, ...own });
        dots.push({ type: 'dot', x: X(u), y: Y(v), r: 0.22 * em, role, ...own });
      }
      continue;
    }
    if (series.dots) {
      points.forEach(([u, v], i) => {
        if (!Number.isFinite(v)) return;
        dots.push({ type: 'dot', x: X(u), y: Y(v), r: 0.17 * em, opacity: 0.2 + 0.8 * (series.dots[i] ?? 1), role, ...own });
      });
      continue;
    }
    let current = [];
    const flush = () => {
      if (current.length > 1) curves.push({ type: 'path', points: current, role, ...own });
      current = [];
    };
    let last = null;
    for (const [u, v] of points) {
      if (v === null || Number.isNaN(v) || v === -Infinity) { flush(); last = null; continue; }
      const x = pin(X(u), pane.x, pane.x + pane.w);
      // A sampled series holds each value until the next sample.
      if (series.stairs && last !== null) current.push({ x, y: last });
      current.push({ x, y: py(v) });
      last = py(v);
    }
    flush();
  }
  items.push(...clipToPane(dots, pane));
  items.push(...clipToPane(curves, pane).filter((item) => item.type !== 'path' || item.points.length > 1));
  const arm = 0.4 * em;
  for (const cross of spec.crosses || []) {
    const cx = X(toU(xs, cross.x));
    const cy = Y(toUY(ys, cross.y));
    if (cx < pane.x || cx > pane.x + pane.w || cy < pane.y || cy > pane.y + pane.h) continue;
    items.push({ type: 'line', x1: cx - arm, y1: cy - arm, x2: cx + arm, y2: cy + arm, role: 'marker' });
    items.push({ type: 'line', x1: cx - arm, y1: cy + arm, x2: cx + arm, y2: cy - arm, role: 'marker' });
  }
  (spec.notes || []).forEach((note, i) => items.push({ type: 'text', x: pane.x + 0.4 * em, y: pane.y + (0.9 + 1.2 * i) * em, text: note.text, anchor: 'start', role: note.role || 'label' }));
  return { pane, ranges: { x: view.x, y: view.y }, toPx: { x: X, y: Y } };
}
