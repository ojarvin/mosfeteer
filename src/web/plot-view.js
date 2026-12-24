/**
 * The one interactive plot each analysis view uses (responses, steps,
 * swing, root locus, loop gain, Bode, the optimizer's run, the
 * time view). It draws a spec (core/plot-spec.js) as SVG at its own
 * size and lets it be looked into:
 *
 * - drag pans;
 * - right-drag zooms to a box -- a flat stroke only along x, a tall one
 *   only along y (core/plot-scale.js `zoomAxes`); a right-click steps back
 *   out, one zoom at a time;
 * - Ctrl+wheel (or a pinch) zooms about the pointer, Shift only along x,
 *   Alt only along y; with `wheel: 'always'` the plain wheel does too;
 * - double-click, or the Fit button that shows after zoomed, fits it all;
 * - hovering reads each curve at the pointer;
 * - two fingers move and zoom, a tap reads each curve there, and a double
 *   tap fits it all (pinch-surface.js).
 *
 * A spec's markers (core/plot-cursors.js) are drawn with their numbers;
 * given `onCursors`, a marker drags (a point along the trace nearest the
 * pointer) and `addCursor` places one where the pointer is.
 *
 * A spec with `refine(xRange)` draws its curves again for the frequencies
 * in view as it is zoomed, so a close look has its own points. New data
 * keeps a zoomed view (the plot follows the data only until it is
 * zoomed); a spec with another `key` starts afresh.
 */

import { mathRuns } from '../core/math-text.js';
import { axisTicks, cornerPruned, equalView, fromU, logMinorGrid, pinchedRanges, seriesPoints, siTicks, specView, thinSeries, toU, toUY, valueAt, zoomAbout, zoomAxes } from '../core/plot-scale.js';
import { pinchOf } from './gestures.js';
import { installPinch } from './pinch-surface.js';
import { cursorCurves, cursorLayout, cursorNumber, cursorTitleRow, nearestCurve } from '../core/plot-cursors.js';

const NS = 'http://www.w3.org/2000/svg';
const MARGIN = { left: 46, right: 12, top: 10, bottom: 24 };
/** The plot pane's corner radius: a card's (--radius-md). */
const PANE_RADIUS = 8;
/** How near a marker a finger takes hold of it. */
const FINGER_REACH_PX = 22;
let clipCount = 0;

function svg(name, attrs = {}) {
  const node = document.createElementNS(NS, name);
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== null) node.setAttribute(key, value);
  return node;
}

/** Text with _{} and ^{} markup, as tspans, set as math (math-text.js). */
function markupText(text, attrs) {
  const node = svg('text', attrs);
  for (const run of mathRuns(text)) {
    const span = svg('tspan', run.sub || run.super ? { 'baseline-shift': run.sub ? '-25%' : '35%', 'font-size': '72%' } : {});
    span.textContent = run.text;
    node.append(span);
  }
  return node;
}

/** A number as the readout shows it: five figures. */
const readoutNumber = (value) => cursorNumber(value, 5);

const plain = (tex) => String(tex || '').replace(/\\text\{([^{}]*)\}/g, '$1').replace(/\\/g, '').replace(/[{}$]/g, '');

/**
 * A plot. `height` is its height in pixels (`fill: true` takes its box's
 * height instead); `wheel` is 'modifier' (Ctrl/pinch zooms, the plain
 * wheel scrolls the page) or 'always'. `onView(view)` hears each change of
 * view (u coordinates), to link plots. `xAxis: false` leaves out the x
 * axis's numbers and name: the top plot of a stack whose bottom one shows
 * them for both (linkPlots); `yAxis: false` its y axis's numbers and
 * name, a pane right of one numbering a shared y. `onCursors(cursors)` hears the markers
 * moved or added. Returns `{ el, set(spec), fit(), setXView(range),
 * addCursor(kind), dispose() }`.
 */
export function createPlotView({ height = 230, fill = false, aspect = null, maxHeight = 520, wheel = 'modifier', onView = null, className = '', xAxis = true, yAxis = true, onCursors = null } = {}) {
  const margin = { ...MARGIN, ...(xAxis ? {} : { bottom: 6 }), ...(yAxis ? {} : { left: 8 }) };
  const el = document.createElement('div');
  el.className = `plot-view${className ? ` ${className}` : ''}`;
  if (!fill) el.style.height = `${height}px`;
  // Its size now: its box's height when it fills one; with `aspect`, a
  // height that follows its width (a wider window, a taller plot).
  const measure = () => {
    const w = el.clientWidth || 400;
    if (fill) return { w, h: el.clientHeight || height };
    if (aspect) {
      const h = Math.round(Math.min(maxHeight, Math.max(height, w * aspect)));
      if (el.style.height !== `${h}px`) el.style.height = `${h}px`;
      return { w, h };
    }
    return { w, h: height };
  };
  const root = svg('svg', { class: 'plot-view-svg', role: 'img' });
  const fitButton = document.createElement('button');
  fitButton.type = 'button';
  fitButton.className = 'plot-view-fit';
  fitButton.textContent = 'Fit';
  fitButton.title = 'Fit (double-click)';
  fitButton.hidden = true;
  const readout = document.createElement('div');
  readout.className = 'plot-view-readout';
  readout.hidden = true;
  el.append(root, fitButton, readout);
  el.title = 'Plot';
  const clipId = `plot-clip-${++clipCount}`;

  let spec = null;
  let base = null; // the series as set, before any refinement
  let view = null; // { x: [u0, u1], y: [u0, u1] }
  let following = true; // the view follows the data until zoomed
  let history = [];
  let hover = null; // { px, py }
  let box = null; // a right-drag: { from, to, axes }
  let frame = 0;
  let refineTimer = 0;
  let size = { w: 0, h: 0 };
  let viewListener = onView;
  // The axes zoomed or panned here (not followed from a linked plot).
  let own = { x: false, y: false };

  const scaleX = () => spec?.x.scale || 'linear';
  const scaleY = () => spec?.y.scale || 'linear';
  // A vertical marker's label takes a row above the plot.
  const top = () => margin.top + (cursorTitleRow(spec?.cursors) ? 15 : 0);
  const pane = () => ({ x: margin.left, y: top(), w: Math.max(10, size.w - margin.left - margin.right), h: Math.max(10, size.h - top() - margin.bottom) });
  // On a log y axis a value at or under zero is a gap.
  const uY = (y) => toUY(scaleY(), y);
  // Kept for as long as the series: a pointer over the plot draws it again,
  // and a long run has hundreds of thousands of points.
  const pointsInU = new WeakMap();
  const uPoints = (series) => {
    if (!pointsInU.has(series)) pointsInU.set(series, seriesPoints(spec, series));
    return pointsInU.get(series);
  };
  /** The view that shows all the data. */
  const autoView = () => specView(spec, pane());

  const X = (u) => { const p = pane(); return p.x + ((u - view.x[0]) / (view.x[1] - view.x[0])) * p.w; };
  const Y = (u) => { const p = pane(); return p.y + ((view.y[1] - u) / (view.y[1] - view.y[0])) * p.h; };
  const atX = (px) => { const p = pane(); return view.x[0] + ((px - p.x) / p.w) * (view.x[1] - view.x[0]); };
  const atY = (py) => { const p = pane(); return view.y[1] - ((py - p.y) / p.h) * (view.y[1] - view.y[0]); };
  // Far off-screen values are pinned near the pane, so a curve that runs
  // off it still leaves at the right slope without enormous coordinates.
  const clampPx = (v, lo, hi) => Math.max(lo - 4 * (hi - lo), Math.min(hi + 4 * (hi - lo), v));

  function seriesPath(series, p) {
    let points = uPoints(series);
    if (!series.parametric && !series.dots) points = thinSeries(points, view.x[0], view.x[1], Math.round(p.w));
    let d = '';
    let pen = false;
    let last = null;
    for (const [u, y] of points) {
      if (y === null || !Number.isFinite(y)) { pen = false; last = null; continue; }
      const px = clampPx(X(u), p.x, p.x + p.w).toFixed(1);
      const py = clampPx(Y(y), p.y, p.y + p.h).toFixed(1);
      if (series.stairs && pen && last) d += ` L ${px} ${last}`;
      d += `${pen ? ' L' : ' M'} ${px} ${py}`;
      pen = true;
      last = py;
    }
    return d.trim();
  }

  function render() {
    frame = 0;
    root.replaceChildren();
    if (!spec || !view) return;
    size = measure();
    root.setAttribute('viewBox', `0 0 ${size.w} ${size.h}`);
    root.setAttribute('width', size.w);
    root.setAttribute('height', size.h);
    root.setAttribute('aria-label', spec.title || 'Plot');
    const p = pane();
    const clip = svg('clipPath', { id: clipId });
    clip.append(svg('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: PANE_RADIUS }));
    const defs = svg('defs');
    defs.append(clip);
    root.append(defs);
    // The pane is a card on the window: a faint fill under the grid.
    root.append(svg('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: PANE_RADIUS, class: 'plot-paper' }));

    const grid = svg('g', { class: 'plot-grid' });
    const xTicks = axisTicks(scaleX(), view.x[0], view.x[1], { target: Math.max(2, Math.round(p.w / 80)) });
    const yTicks = axisTicks(scaleY(), view.y[0], view.y[1], { target: Math.max(2, Math.round(p.h / 38)), step: spec.y.step });
    // On a log axis, faint lines through each decade, without numbers.
    if (scaleX() === 'log') {
      for (const u of logMinorGrid(view.x[0], view.x[1], { ticks: xTicks.map((tick) => tick.u), length: p.w, minDecade: 40 })) {
        grid.append(svg('line', { x1: X(u), y1: p.y, x2: X(u), y2: p.y + p.h, class: 'role-grid faint' }));
      }
    }
    if (scaleY() === 'log') {
      for (const u of logMinorGrid(view.y[0], view.y[1], { ticks: yTicks.map((tick) => tick.u), length: p.h, minDecade: 30 })) {
        grid.append(svg('line', { x1: p.x, y1: Y(u), x2: p.x + p.w, y2: Y(u), class: 'role-grid faint' }));
      }
    }
    for (const tick of xTicks) grid.append(svg('line', { x1: X(tick.u), y1: p.y, x2: X(tick.u), y2: p.y + p.h, class: tick.major ? 'role-grid' : 'role-grid minor' }));
    for (const tick of yTicks) grid.append(svg('line', { x1: p.x, y1: Y(tick.u), x2: p.x + p.w, y2: Y(tick.u), class: 'role-grid' }));
    // The numbers; the lowest y one left out when both axes number the corner.
    // Numbers that can need powers of ten take an SI prefix (25µ).
    const xNumbers = siTicks(xTicks, scaleX());
    const yNumbers = siTicks(yTicks, scaleY());
    const xNumbered = xAxis ? xNumbers.filter((tick) => tick.major || xTicks.length <= 12) : [];
    for (const tick of xNumbered) grid.append(markupText(tick.text, { x: X(tick.u), y: p.y + p.h + 15, 'text-anchor': 'middle', class: 'role-number' }));
    if (yAxis) for (const tick of cornerPruned(yNumbers, xNumbered, view)) grid.append(markupText(tick.text, { x: p.x - 5, y: Y(tick.u) + 3.5, 'text-anchor': 'end', class: 'role-number' }));
    root.append(grid);

    const body = svg('g', { 'clip-path': `url(#${clipId})` });
    for (const line of spec.hlines || []) {
      const u = uY(line.y);
      if (!Number.isFinite(u) || u < view.y[0] || u > view.y[1]) continue;
      body.append(svg('line', { x1: p.x, y1: Y(u), x2: p.x + p.w, y2: Y(u), class: `role-${line.role || 'zero'}` }));
    }
    const marks = [];
    for (const line of spec.vlines || []) {
      const u = toU(scaleX(), line.x);
      if (!Number.isFinite(u) || u < view.x[0] || u > view.x[1]) continue;
      body.append(svg('line', { x1: X(u), y1: p.y, x2: X(u), y2: p.y + p.h, class: `role-${line.role || 'marker'}` }));
      if (line.label) marks.push({ at: X(u), text: line.label, role: line.role || 'marker' });
    }
    for (const series of spec.series) {
      // Stems: a line from zero (a log axis's bottom) to each value, a dot on it.
      if (series.stems) {
        const zero = Y(Math.min(Math.max(scaleY() === 'log' ? view.y[0] : 0, view.y[0]), view.y[1]));
        let d = '';
        for (const [u, y] of uPoints(series)) {
          if (y === null || !Number.isFinite(y) || u < view.x[0] || u > view.x[1]) continue;
          d += ` M ${X(u).toFixed(1)} ${zero.toFixed(1)} V ${clampPx(Y(y), p.y, p.y + p.h).toFixed(1)}`;
          const dot = svg('circle', { cx: X(u), cy: Y(y), r: 2.5, class: 'role-dot' });
          dot.style.fill = series.color || '';
          body.append(dot);
        }
        const path = svg('path', { d: d.trim(), class: `role-${series.role || 'curve'}` });
        if (series.color) path.style.stroke = series.color;
        body.prepend(path);
        continue;
      }
      if (series.dots) {
        uPoints(series).forEach(([u, y], i) => {
          if (u < view.x[0] || u > view.x[1] || y < view.y[0] || y > view.y[1]) return;
          const dot = svg('circle', { cx: X(u), cy: Y(y), r: 2, class: 'role-dot' });
          dot.style.fill = series.color || '';
          dot.style.fillOpacity = String(0.2 + 0.8 * (series.dots[i] ?? 1));
          body.append(dot);
        });
        continue;
      }
      const d = seriesPath(series, p);
      if (!d) continue;
      const path = svg('path', { d, class: `role-${series.role || 'curve'}` });
      if (series.color) path.style.stroke = series.color;
      body.append(path);
    }
    for (const cross of spec.crosses || []) {
      const cx = X(cross.x);
      const cy = Y(cross.y);
      body.append(svg('path', { d: `M ${cx - 4} ${cy - 4} L ${cx + 4} ${cy + 4} M ${cx - 4} ${cy + 4} L ${cx + 4} ${cy - 4}`, class: 'role-marker cross' }));
    }
    root.append(body);
    root.append(svg('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: PANE_RADIUS, class: 'plot-frame' }));
    if (spec.cursors?.length) {
      const layout = cursorLayout(spec, { toPx: { x: X, y: Y }, pane: p, size: 11, gap: 4 });
      const marks = svg('g', { class: 'plot-markers' });
      for (const line of layout.lines) marks.append(svg('line', { ...line, index: undefined, class: 'plot-marker-line' }));
      for (const dot of layout.dots) {
        const node = svg('circle', { cx: dot.x, cy: dot.y, r: dot.point ? 4 : 2.5, class: 'plot-marker-dot' });
        if (dot.color) node.style.fill = dot.color;
        marks.append(node);
      }
      for (const { leader } of layout.texts) if (leader) marks.append(svg('line', { ...leader, class: 'plot-marker-leader' }));
      for (const text of layout.texts) marks.append(markupText(text.text, { x: text.x, y: text.y, 'text-anchor': text.anchor, class: 'plot-marker-value' }));
      root.append(marks);
    }
    // Marked lines' names at the top, inside, clear of the edge.
    for (const mark of marks) {
      const right = mark.at > p.x + p.w / 2;
      root.append(markupText(mark.text, { x: mark.at + (right ? -4 : 4), y: p.y + 24, 'text-anchor': right ? 'end' : 'start', class: `role-${mark.role} role-mark-label` }));
    }
    if (yAxis) root.append(markupText(spec.y.label, { x: p.x + 5, y: p.y + 11, class: 'role-label' }));
    (spec.notes || []).forEach((note, i) => root.append(markupText(note.text, { x: p.x + 5, y: p.y + 24 + 13 * i, class: `role-${note.role || 'label'}` })));
    if (xAxis) root.append(markupText(spec.x.label, { x: p.x + p.w - 4, y: p.y + p.h - 5, 'text-anchor': 'end', class: 'role-label' }));

    if (box) {
      const x0 = box.axes === 'y' ? p.x : Math.min(box.from.x, box.to.x);
      const x1 = box.axes === 'y' ? p.x + p.w : Math.max(box.from.x, box.to.x);
      const y0 = box.axes === 'x' ? p.y : Math.min(box.from.y, box.to.y);
      const y1 = box.axes === 'x' ? p.y + p.h : Math.max(box.from.y, box.to.y);
      if (box.axes) root.append(svg('rect', { x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0), class: 'plot-zoom-box' }));
    } else if (hover && hover.px >= p.x && hover.px <= p.x + p.w && hover.py >= p.y && hover.py <= p.y + p.h) {
      root.append(svg('line', { x1: hover.px, y1: p.y, x2: hover.px, y2: p.y + p.h, class: 'plot-cursor' }));
      showReadout();
    }
    if (!hover || box) readout.hidden = true;
    fitButton.hidden = following;
  }

  function showReadout() {
    const u = atX(hover.px);
    const rows = [`${plain(spec.x.label) || 'x'} = ${readoutNumber(fromU(scaleX(), u))}`];
    const colors = [null];
    if (spec.equal) rows.push(`${plain(spec.y.label) || 'y'} = ${readoutNumber(fromU(scaleY(), atY(hover.py)))}`);
    else {
      for (const series of spec.series) {
        if (series.dots || series.parametric || series.role === 'band' || series.role === 'asymptote') continue;
        const y = valueAt(uPoints(series), u, { stairs: !!series.stairs });
        if (y === null || !Number.isFinite(y)) continue;
        rows.push(`${plain(series.label) || plain(spec.y.label)}: ${readoutNumber(fromU(scaleY(), y))}`);
        colors.push(series.color || null);
        if (rows.length > 7) break;
      }
      if (rows.length === 1) { rows.push(`${plain(spec.y.label) || 'y'} = ${readoutNumber(fromU(scaleY(), atY(hover.py)))}`); colors.push(null); }
    }
    readout.replaceChildren(...rows.map((text, i) => {
      const line = document.createElement('div');
      line.textContent = text;
      if (colors[i]) line.style.color = colors[i];
      return line;
    }));
    readout.hidden = false;
    const p = pane();
    readout.classList.toggle('left', hover.px > p.x + p.w / 2);
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };

  // ----- markers -----
  const toPx = { x: (u) => X(u), y: (v) => Y(v) };
  /** The marker under a pane point (px): its index, or -1; points first. */
  function cursorAt(at, reach = 0) {
    if (!onCursors || !spec?.cursors?.length || !view) return -1;
    size = measure();
    const layout = cursorLayout(spec, { toPx, pane: pane(), values: false });
    const dot = layout.dots.find((d) => d.point && Math.hypot(d.x - at.x, d.y - at.y) <= Math.max(7, reach));
    if (dot) return dot.index;
    const line = layout.lines.find((l) => (l.x1 === l.x2 ? Math.abs(l.x1 - at.x) <= Math.max(5, reach) && at.y >= l.y1 && at.y <= l.y2 : Math.abs(l.y1 - at.y) <= Math.max(5, reach) && at.x >= l.x1 && at.x <= l.x2));
    return line ? line.index : -1;
  }
  /** Marker `index` moved to a pane point (px). */
  function moveCursor(index, at) {
    const cursor = spec.cursors[index];
    const p = pane();
    const px = Math.max(p.x, Math.min(p.x + p.w, at.x));
    const py = Math.max(p.y, Math.min(p.y + p.h, at.y));
    let next = cursor;
    if (cursor.kind === 'vertical') next = { kind: 'vertical', x: fromU(scaleX(), atX(px)) };
    else if (cursor.kind === 'horizontal') next = { kind: 'horizontal', y: fromU(scaleY(), atY(py)) };
    else {
      const near = nearestCurve(cursorCurves(spec), atX(px), py, toPx);
      if (near) next = { kind: 'point', trace: near.trace, x: fromU(scaleX(), atX(px)) };
    }
    if (next !== cursor) onCursors(spec.cursors.map((c, i) => (i === index ? next : c)));
  }
  /** A marker of `kind` where the pointer is (else the middle of the
   *  view): a point on the trace nearest it. Returns whether one was added. */
  function addCursor(kind) {
    if (!onCursors || !spec || !view) return false;
    size = measure();
    const p = pane();
    const inside = hover && hover.px >= p.x && hover.px <= p.x + p.w && hover.py >= p.y && hover.py <= p.y + p.h;
    const at = inside ? { x: hover.px, y: hover.py } : { x: p.x + p.w / 2, y: p.y + p.h / 2 };
    let cursor;
    if (kind === 'vertical') cursor = { kind, x: fromU(scaleX(), atX(at.x)) };
    else if (kind === 'horizontal') cursor = { kind, y: fromU(scaleY(), atY(at.y)) };
    else {
      const curves = cursorCurves(spec);
      let near = nearestCurve(curves, atX(at.x), at.y, toPx);
      let u = atX(at.x);
      // Off each trace there: the middle of the first trace in view.
      if (!near && curves.length) {
        const shown = curves[0].points.filter(([pu, pv]) => pv !== null && pu >= view.x[0] && pu <= view.x[1]);
        const pick = (shown.length ? shown : curves[0].points)[Math.floor((shown.length || curves[0].points.length) / 2)];
        u = pick[0];
        near = { trace: curves[0].trace };
      }
      if (!near) return false;
      cursor = { kind: 'point', trace: near.trace, x: fromU(scaleX(), u) };
    }
    onCursors([...(spec.cursors || []), cursor]);
    return true;
  }

  function refine() {
    clearTimeout(refineTimer);
    if (!spec?.refine) return;
    const series = following ? null : spec.refine(view.x.map((u) => fromU(scaleX(), u)));
    spec = { ...spec, series: series || base };
    schedule();
  }

  function setView(next, { record = true, quiet = false } = {}) {
    if (record && view) {
      history.push(view);
      if (history.length > 50) history.shift();
    }
    view = next;
    following = false;
    schedule();
    clearTimeout(refineTimer);
    refineTimer = setTimeout(refine, 120);
    if (!quiet) viewListener?.(view);
  }

  function fit({ quiet = false } = {}) {
    if (!spec) return;
    following = true;
    own = { x: false, y: false };
    history = [];
    spec = { ...spec, series: base };
    size = measure();
    view = autoView();
    schedule();
    if (!quiet) viewListener?.(null);
  }

  // ----- pointer -----
  const local = (ev) => {
    const rect = root.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  };
  el.addEventListener('contextmenu', (ev) => ev.preventDefault());
  // Two fingers zoom as a right-drag does: side by side the x axis, one above
  // the other the y axis, else both. A tap reads the traces there.
  let stopDrag = null;
  let pinch = null;
  installPinch(el, {
    begin(points) {
      stopDrag?.();
      if (!spec || !view) return;
      size = measure();
      const [a, b] = points.map(({ x, y }) => local({ clientX: x, clientY: y }));
      pinch = { ...pinchOf([a, b], view), axes: spec.equal ? 'both' : zoomAxes(a.x - b.x, a.y - b.y, { flat: Infinity, least: 0 }) };
      hover = null;
    },
    move(points) {
      if (!pinch || !spec) return;
      const now = pinchOf(points.map(({ x, y }) => local({ clientX: x, clientY: y })), view);
      const { axes, view: from } = pinch;
      view = pinchedRanges(from, { pane: pane(), from: pinch.mid, to: now.mid, factor: pinch.distance / now.distance, axes });
      own = { x: own.x || axes !== 'y', y: own.y || axes !== 'x' };
      following = false;
      pinch.from = from;
      schedule();
      viewListener?.(view);
    },
    end() {
      if (pinch?.from) {
        history.push(pinch.from);
        setView(view, { record: false });
      }
      pinch = null;
    },
    tap(point) {
      const at = local({ clientX: point.x, clientY: point.y });
      const p = pane();
      const inside = at.x >= p.x && at.x <= p.x + p.w && at.y >= p.y && at.y <= p.y + p.h;
      hover = inside ? { px: at.x, py: at.y } : null;
      schedule();
    },
    doubleTap: () => { hover = null; fit(); },
  });
  el.addEventListener('pointerdown', (ev) => {
    if (!spec || !view || ev.target === fitButton) return;
    if (ev.button !== 0 && ev.button !== 2) return;
    ev.preventDefault();
    el.setPointerCapture(ev.pointerId);
    const start = local(ev);
    const startView = view;
    const startOwn = [own, following];
    let moved = false;
    const finger = ev.pointerType === 'touch';
    const grabbed = ev.button === 0 ? cursorAt(start, finger ? FINGER_REACH_PX : 0) : -1;
    if (grabbed >= 0) {
      el.classList.add('dragging-marker');
      const drag = (e) => { const at = local(e); hover = null; moveCursor(grabbed, at); };
      const drop = () => {
        stopDrag = null;
        el.removeEventListener('pointermove', drag);
        el.removeEventListener('pointerup', drop);
        el.removeEventListener('pointercancel', drop);
        el.classList.remove('dragging-marker');
      };
      stopDrag = drop;
      el.addEventListener('pointermove', drag);
      el.addEventListener('pointerup', drop);
      el.addEventListener('pointercancel', drop);
      return;
    }
    if (ev.button === 2) box = { from: start, to: start, axes: null };
    else el.classList.add('panning');
    const move = (e) => {
      const at = local(e);
      if (Math.hypot(at.x - start.x, at.y - start.y) > 3) moved = true;
      if (box) {
        box.to = at;
        box.axes = spec.equal ? (zoomAxes(at.x - start.x, at.y - start.y) && 'both') : zoomAxes(at.x - start.x, at.y - start.y);
        schedule();
        return;
      }
      const p = pane();
      const dx = ((at.x - start.x) / p.w) * (startView.x[1] - startView.x[0]);
      const dy = ((at.y - start.y) / p.h) * (startView.y[1] - startView.y[0]);
      view = { x: [startView.x[0] - dx, startView.x[1] - dx], y: [startView.y[0] + dy, startView.y[1] + dy] };
      own = { x: true, y: true };
      following = false;
      schedule();
      viewListener?.(view);
    };
    const end = (e) => {
      stopDrag = null;
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.classList.remove('panning');
      if (box) {
        const { from, to, axes } = box;
        box = null;
        if (e?.type === 'pointerup' && !moved) {
          // A right-click: back out of the last zoom.
          if (history.length) { view = history.pop(); following = false; schedule(); refine(); viewListener?.(view); } else fit();
          return;
        }
        if (!axes) { schedule(); return; }
        const xs = [atX(from.x), atX(to.x)].sort((a, b) => a - b);
        const ys = [atY(from.y), atY(to.y)].sort((a, b) => a - b);
        let next = { x: axes === 'y' ? view.x : xs, y: axes === 'x' ? view.y : ys };
        if (spec.equal) next = equalView(next, pane());
        own = { x: own.x || axes !== 'y', y: own.y || axes !== 'x' };
        setView(next);
        return;
      }
      // The finger scrolls the window: the plot goes back to where it was.
      if (e?.type === 'pointercancel') {
        view = startView;
        [own, following] = startOwn;
        schedule();
        viewListener?.(view);
        return;
      }
      if (moved) {
        if (finger) hover = null;
        history.push(startView);
        setView(view, { record: false });
      }
    };
    stopDrag = end;
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  });
  el.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch' || box || el.classList.contains('panning') || el.classList.contains('dragging-marker')) return;
    const at = local(ev);
    hover = { px: at.x, py: at.y };
    schedule();
  });
  el.addEventListener('pointerleave', (ev) => {
    if (ev.pointerType === 'touch') return; // what a tap reads stays
    hover = null;
    schedule();
  });
  el.addEventListener('dblclick', (ev) => { if (ev.target !== fitButton) fit(); });
  fitButton.addEventListener('click', () => fit());
  el.addEventListener('wheel', (ev) => {
    if (!spec || !view || (wheel !== 'always' && !ev.ctrlKey && !ev.metaKey)) return;
    ev.preventDefault();
    const at = local(ev);
    const delta = ev.deltaY || ev.deltaX;
    const factor = Math.exp(Math.max(-1, Math.min(1, delta * (ev.deltaMode === 1 ? 0.05 : 0.002))));
    const axes = spec.equal ? 'both' : ev.shiftKey ? 'x' : ev.altKey ? 'y' : 'both';
    own = { x: own.x || axes !== 'y', y: own.y || axes !== 'x' };
    setView(zoomAbout(view, { x: atX(at.x), y: atY(at.y) }, factor, axes), { record: false });
  }, { passive: false });

  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const next = measure();
    if (next.w === size.w && next.h === size.h) return;
    if (following && spec) { size = next; view = autoView(); }
    schedule();
  }) : null;
  observer?.observe(el);

  return {
    el,
    /** Show `spec`; a zoomed view stays unless the spec's key changed. */
    set(next) {
      if (!next) { spec = null; base = null; root.replaceChildren(); return; }
      const fresh = !spec || spec.key !== next.key;
      spec = next;
      base = next.series;
      size = measure();
      if (fresh || following || !view) { following = true; history = []; view = autoView(); } else if (spec.refine) {
        const series = spec.refine(view.x.map((u) => fromU(scaleX(), u)));
        if (series) spec = { ...spec, series };
      }
      render();
    },
    fit,
    /** Follow another plot's y view (plots sharing a y axis). */
    setYView(range) {
      if (!spec || !range || !view) return;
      view = { x: view.x, y: [...range.y] };
      following = false;
      schedule();
    },
    /** The zoom of the axes zoomed or panned on this plot itself, `{ x?,
     *  y? }` in the data's units; null when neither was. */
    ownZoom() {
      if (!spec || !view || following || (!own.x && !own.y)) return null;
      return { ...(own.x ? { x: view.x.map((u) => fromU(scaleX(), u)) } : {}), ...(own.y ? { y: view.y.map((u) => fromU(scaleY(), u)) } : {}) };
    },
    /** Follow another plot's x view (linked plots); null fits. */
    setXView(range) {
      if (!spec) return;
      if (!range) { fit({ quiet: true }); return; }
      view = { x: [...range.x], y: view.y };
      following = false;
      schedule();
      clearTimeout(refineTimer);
      refineTimer = setTimeout(refine, 120);
    },
    addCursor,
    /** The spec shown. */
    spec: () => spec,
    zoomed: () => !following,
    /** The zoomed view's limits in the data's units, `{ x, y }`; null when it shows it all. */
    zoom: () => (spec && view && !following ? { x: view.x.map((u) => fromU(scaleX(), u)), y: view.y.map((u) => fromU(scaleY(), u)) } : null),
    /** Zoom to `range` ({ x?, y? } in the data's units), the rest fitted; null fits it all. */
    zoomTo(range) {
      if (!spec) return;
      if (!range || (!range.x && !range.y)) { fit({ quiet: true }); return; }
      size = measure();
      const auto = autoView();
      own = { x: !!range.x, y: !!range.y };
      setView({ x: range.x ? range.x.map((v) => toU(scaleX(), v)) : auto.x, y: range.y ? range.y.map((v) => toU(scaleY(), v)) : auto.y }, { record: false, quiet: true });
    },
    /** The x range in view, in the data's units; null before anything is shown. */
    xRange: () => (spec && view ? view.x.map((u) => fromU(scaleX(), u)) : null),
    /** Hear each change of view made on this plot (not one set from outside). */
    listen(fn) { viewListener = fn; },
    dispose() { observer?.disconnect(); clearTimeout(refineTimer); if (frame) cancelAnimationFrame(frame); },
  };
}

/** Plots that share their x view: zooming or panning one moves the others. */
export function linkPlots(...plots) {
  for (const plot of plots) plot.listen((view) => { for (const other of plots) if (other !== plot) other.setXView(view); });
}
