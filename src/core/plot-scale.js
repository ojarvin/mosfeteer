/**
 * The arithmetic of an interactive plot (web/plot-view.js), kept apart from
 * the DOM so it can be tested: axes in "u" coordinates (log10 of the value
 * on a log axis, the value itself on a linear one), the ticks for a view,
 * an automatic view that fits the data, which way a dragged box zooms, and
 * thinning a long series down to what the pixels can show.
 */

import { SI_SHOWN } from './si.js';

/** A value on an axis of `scale` ('log' | 'linear') in u coordinates. */
export const toU = (scale, value) => (scale === 'log' ? Math.log10(value) : value);
/** Back from u coordinates. */
export const fromU = (scale, u) => (scale === 'log' ? 10 ** u : u);

/** 1, 2, or 5 times a power of ten, near `rough`. */
export function niceStep(rough) {
  if (!(rough > 0) || !Number.isFinite(rough)) return 1;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = rough / power;
  return (unit < 1.5 ? 1 : unit < 3.5 ? 2 : unit < 7.5 ? 5 : 10) * power;
}

/** A number as a tick shows it: short, no float dust. */
export function tickText(value, step = 0) {
  if (value === 0 || Math.abs(value) < Math.abs(step) * 1e-9) return '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e5 || magnitude < 1e-3) {
    const exponent = Math.floor(Math.log10(magnitude) + 1e-12);
    // Three figures, or as many as the step needs.
    const figures = step > 0 ? Math.min(12, exponent + 1 - Math.floor(Math.log10(step) + 1e-9)) : 0;
    const mantissa = Number((value / 10 ** exponent).toPrecision(Math.max(3, figures)));
    return mantissa === 1 ? `10^{${exponent}}` : mantissa === -1 ? `-10^{${exponent}}` : `${mantissa}·10^{${exponent}}`;
  }
  // As many decimals as the step needs.
  const decimals = step > 0 ? Math.max(0, Math.min(10, -Math.floor(Math.log10(step) + 1e-9))) : 3;
  return String(Number(value.toFixed(decimals)));
}


/**
 * A linear axis's ticks whose numbers can need powers of ten (2.5·10^{-5}),
 * numbered with an SI prefix instead, as Plotly does (25µ): one prefix for
 * the axis, the largest tick's thousands. A log axis, or one whose numbers
 * are plain, is as it was; so is one past the prefixes.
 */
export function siTicks(ticks, scale) {
  if (scale === 'log' || ticks.length < 2 || !ticks.some((tick) => tick.text.includes('10^'))) return ticks;
  const largest = Math.max(...ticks.map((tick) => Math.abs(tick.u)));
  const power = 3 * Math.floor(Math.floor(Math.log10(largest) + 1e-9) / 3);
  const prefix = SI_SHOWN[power];
  if (!prefix) return ticks;
  const unit = power < 0 ? 1 / 10 ** -power : 10 ** power;
  const step = Math.abs(ticks[1].u - ticks[0].u) / unit;
  return ticks.map((tick) => {
    const text = tickText(tick.u / unit, step);
    return { ...tick, text: text === '0' ? text : `${text}${prefix}` };
  });
}

/**
 * Ticks for the range [u0, u1] of an axis: `[{ u, text, major }]`. A log
 * axis over several decades ticks whole decades (each second one, or
 * fifth, when there are many); over about a decade or two it adds 2 and 5;
 * zoomed in further it ticks plain numbers. A linear axis ticks 1-2-5 steps.
 * `step` forces a linear step (20 dB, 45 degrees); `target` is roughly how
 * many to aim for.
 */
export function axisTicks(scale, u0, u1, { target = 6, step = null } = {}) {
  const low = Math.min(u0, u1);
  const high = Math.max(u0, u1);
  if (!(high > low) || !Number.isFinite(low) || !Number.isFinite(high)) return [];
  const ticks = [];
  if (scale === 'log') {
    const span = high - low;
    if (span >= 2.5) {
      const every = Math.max(1, niceStep(span / target));
      for (let d = Math.ceil(low / every) * every; d <= high + 1e-9; d += every) {
        ticks.push({ u: d, text: `10^{${d}}`, major: true });
      }
      return ticks;
    }
    if (span >= 0.8) {
      for (let d = Math.floor(low); d <= high; d++) {
        for (const m of [1, 2, 5]) {
          const u = d + Math.log10(m);
          if (u < low - 1e-9 || u > high + 1e-9) continue;
          const value = m * 10 ** d;
          ticks.push({ u, text: tickText(value, value / 10), major: m === 1 });
        }
      }
      return ticks;
    }
    // Zoomed in: plain numbers in steps, on the log axis.
    const a = 10 ** low;
    const b = 10 ** high;
    const linearStep = niceStep((b - a) / target);
    for (let v = Math.ceil(a / linearStep) * linearStep; v <= b * (1 + 1e-12); v += linearStep) {
      if (v > 0) ticks.push({ u: Math.log10(v), text: tickText(v, linearStep), major: true });
    }
    return ticks;
  }
  const s = step && (high - low) / step <= 3 * target ? step : niceStep((high - low) / target);
  for (let v = Math.ceil(low / s - 1e-9) * s; v <= high + s * 1e-9; v += s) {
    const value = Math.abs(v) < s * 1e-9 ? 0 : v;
    ticks.push({ u: value, text: tickText(value, s), major: true });
  }
  return ticks;
}

/**
 * A log axis's faint grid between u0 and u1 (u = log10): 2 to 9 of each
 * decade, those not already ticked (`ticks`, u values), for lines without
 * numbers. None zoomed in under most of a decade, where the ticks are plain
 * numbers, nor where a decade is narrower than `minDecade` (in the units
 * of `length`, the axis's length) and the lines can crowd.
 */
export function logMinorGrid(u0, u1, { ticks = [], length = Infinity, minDecade = 0 } = {}) {
  const low = Math.min(u0, u1);
  const high = Math.max(u0, u1);
  if (!(high - low >= 0.8) || length / (high - low) < minDecade) return [];
  const lines = [];
  for (let d = Math.floor(low); d <= Math.ceil(high); d++) {
    for (let m = 2; m <= 9; m++) {
      const u = d + Math.log10(m);
      if (u <= low || u >= high || ticks.some((t) => Math.abs(t - u) < 1e-9)) continue;
      lines.push(u);
    }
  }
  return lines;
}

/** The least and the greatest of `values`, by a loop: a plot can have more
 *  points than a function takes arguments. */
export function extentOf(values) {
  let low = Infinity;
  let high = -Infinity;
  for (const v of values) {
    if (v < low) low = v;
    if (v > high) high = v;
  }
  return [low, high];
}

/**
 * The u range that fits `values` (already in u coordinates): rounded out to
 * `step` when given (whole 20 dB), else padded by `pad` of the span. A
 * single value, or none, gets a range around it.
 */
export function fitRange(values, { step = null, pad = 0.05, include = [] } = {}) {
  const finite = [...values, ...include].filter(Number.isFinite);
  if (!finite.length) return [-1, 1];
  const [low, high] = extentOf(finite);
  if (high - low < 1e-12) {
    const around = step || Math.max(Math.abs(low) * 0.1, 1);
    return [low - around, high + around];
  }
  // A value on a step keeps it as the bound.
  if (step) return [Math.floor(low / step + 1e-9) * step + 0, Math.ceil(high / step - 1e-9) * step + 0];
  const margin = (high - low) * pad;
  return [low - margin, high + margin];
}

/** A value on a spec's y axis in u coordinates: on a log axis a value at
 *  or under zero is a gap (null), as is null itself. */
export const toUY = (scale, y) => (y === null || scale !== 'log' ? y : y > 0 ? Math.log10(y) : null);

/** A spec series' points in u coordinates, those off the x axis left out. */
export function seriesPoints(spec, series) {
  const xs = spec.x.scale || 'linear';
  const ys = spec.y.scale || 'linear';
  return series.points.map(([x, y]) => [toU(xs, x), toUY(ys, y)]).filter(([u]) => Number.isFinite(u));
}

/** A view with equal units per pixel on both axes in a `pane` ({ w, h }),
 *  growing the tighter one. */
export function equalView(view, pane) {
  const per = Math.max((view.x[1] - view.x[0]) / pane.w, (view.y[1] - view.y[0]) / pane.h);
  const cx = (view.x[0] + view.x[1]) / 2;
  const cy = (view.y[0] + view.y[1]) / 2;
  return { x: [cx - (per * pane.w) / 2, cx + (per * pane.w) / 2], y: [cy - (per * pane.h) / 2, cy + (per * pane.h) / 2] };
}

/**
 * The view (u coordinates, { x, y }) that shows all of a spec's data in a
 * `pane` ({ w, h }): its x range, or the data's; y fitted to the curves in
 * that range -- not a background (a spectrum, but when there is nothing
 * else) nor a band, nothing at or under `y.floor` -- in whole `y.step`s,
 * else padded, and held under `y.ceiling`, or `y.range` when it has one;
 * at equal scales for `equal`. With `round` (the drawing's), a y axis
 * without a step is rounded out to its ticks.
 */
export function specView(spec, pane) {
  const xs = spec.x.scale || 'linear';
  const ys = spec.y.scale || 'linear';
  const x = spec.x.range ? spec.x.range.map((v) => toU(xs, v))
    : fitRange(spec.series.filter((s) => s.role !== 'band').flatMap((s) => seriesPoints(spec, s).map(([u]) => u)), { pad: spec.equal ? 0.08 : 0, include: (spec.x.include || []).map((v) => toU(xs, v)) });
  const inX = ([u]) => u >= Math.min(...x) - 1e-9 && u <= Math.max(...x) + 1e-9;
  const yValues = (keep) => spec.series.filter(keep)
    .flatMap((s) => seriesPoints(spec, s).filter(inX).map(([, y]) => y))
    .filter((y) => Number.isFinite(y) && (spec.y.floor === undefined || spec.y.floor === null || y > spec.y.floor));
  // A spectrum behind the curves fits the view only when there are no curves (a pane of its own).
  let values = yValues((s) => s.role !== 'background' && s.role !== 'band');
  if (!values.length) values = yValues((s) => s.role === 'background');
  if (spec.y.symmetric) values = values.flatMap((y) => [y, -y]);
  // A y range given (a shared y, plot-spec.js paneSpecs) is the view's.
  if (spec.y.range) return { x: [Math.min(...x), Math.max(...x)], y: spec.y.range.map((v) => toUY(ys, v)) };
  let y = fitRange(values, { step: spec.y.step, pad: 0.08, include: (spec.y.include || []).map((v) => toUY(ys, v)) });
  if (Number.isFinite(spec.y.ceiling)) y = [Math.min(y[0], spec.y.ceiling - (spec.y.step || 1)), Math.min(y[1], spec.y.ceiling)];
  const view = { x: [Math.min(...x), Math.max(...x)], y };
  return spec.equal ? equalView(view, pane) : view;
}

/** The y axis's numbered ticks (`ys`, lowest first) without the lowest
 *  when both axes have a number at the plot's corner: the y axis's at the
 *  bottom of `view` ({ x, y }, u) and the x axis's first (`xs`) at its left.
 *  The evenly stepped numbers above say what it was. */
export function cornerPruned(ys, xs, view) {
  const at = (u, [low, high]) => Math.abs(u - low) <= 1e-9 * Math.max(1, Math.abs(high - low));
  return ys.length && xs.length && at(ys[0].u, view.y) && at(xs[0].u, view.x) ? ys.slice(1) : ys;
}

/**
 * Which way a dragged box zooms: 'x' when it is a flat stroke (only the
 * horizontal axis), 'y' when it is a tall one, 'both' for a box, null when
 * it is too small to mean anything. In pixels.
 */
export function zoomAxes(dx, dy, { flat = 14, ratio = 3, least = 5 } = {}) {
  const w = Math.abs(dx);
  const h = Math.abs(dy);
  if (w < least && h < least) return null;
  if (h < flat && w >= ratio * h) return 'x';
  if (w < flat && h >= ratio * w) return 'y';
  if (w < least || h < least) return null;
  return 'both';
}

/** A view zoomed by `factor` (below 1 zooms in) about the u point `at`, on
 *  the axes named in `axes` ('x', 'y', or 'both'). */
export function zoomAbout(view, at, factor, axes = 'both') {
  const scaled = (range, center) => [center + (range[0] - center) * factor, center + (range[1] - center) * factor];
  return {
    x: axes === 'y' ? view.x : scaled(view.x, at.x),
    y: axes === 'x' ? view.y : scaled(view.y, at.y),
  };
}

/** The ranges of `view` after a pinch: the u point that was between the
 *  fingers at `from` (px) is at `to`, and the ranges of `axes` are `factor`
 *  times as long. An axis that is not in `axes` stays as it is. */
export function pinchedRanges(view, { pane, from, to, factor, axes = 'both' }) {
  // `before` and `after`: where the point is along the range, 0 to 1.
  const along = ([low, high], before, after) => {
    const length = (high - low) * factor;
    const start = low + before * (high - low) - after * length;
    return [start, start + length];
  };
  const across = (at) => (at.x - pane.x) / pane.w;
  const up = (at) => 1 - (at.y - pane.y) / pane.h;
  return {
    x: axes === 'y' ? view.x : along(view.x, across(from), across(to)),
    y: axes === 'x' ? view.y : along(view.y, up(from), up(to)),
  };
}

/** Index of the last point whose x (u) is at most `u`, by bisection;
 *  -1 before the first. `points` are [x, y] sorted by x. */
function bisect(points, u) {
  let lo = 0;
  let hi = points.length - 1;
  if (!points.length || u < points[0][0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid][0] <= u) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A series' y at x = u, straight between its points (held, for stairs);
 *  null outside it. */
export function valueAt(points, u, { stairs = false } = {}) {
  const i = bisect(points, u);
  if (i < 0) return null;
  const a = points[i];
  const b = points[i + 1];
  if (!b) return u === a[0] ? a[1] : null;
  if (stairs || b[0] === a[0]) return a[1];
  return a[1] + ((u - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
}

/**
 * A long series cut to what `columns` pixel columns over [u0, u1] can
 * show: per column its first, lowest, highest, and last point, in order,
 * so peaks survive; a short one comes back as it is (with a point either
 * side of the view, so lines run to the edges). `points` are [x, y] in u,
 * sorted by x.
 */
export function thinSeries(points, u0, u1, columns) {
  const start = Math.max(0, bisect(points, u0));
  let end = bisect(points, u1) + 1;
  end = Math.min(points.length - 1, end);
  const visible = end - start + 1;
  if (visible <= Math.max(4 * columns, 64)) return points.slice(start, end + 1);
  const out = [points[start]];
  const width = (u1 - u0) / columns;
  let column = null;
  let bucket = [];
  const flush = () => {
    if (!bucket.length) return;
    let lowest = bucket[0];
    let highest = bucket[0];
    for (const p of bucket) {
      if (p[1] < lowest[1]) lowest = p;
      if (p[1] > highest[1]) highest = p;
    }
    const kept = [bucket[0], lowest, highest, bucket[bucket.length - 1]].filter((p, i, all) => all.indexOf(p) === i).sort((p, q) => p[0] - q[0]);
    out.push(...kept);
    bucket = [];
  };
  for (let i = start + 1; i < end; i++) {
    const p = points[i];
    if (!Number.isFinite(p[1])) { flush(); out.push(p); continue; }
    const c = Math.floor((p[0] - u0) / width);
    if (c !== column) { flush(); column = c; }
    bucket.push(p);
  }
  flush();
  out.push(points[end]);
  return out;
}
