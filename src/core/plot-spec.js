/**
 * The plots the analysis windows show, as one kind of interactive plot
 * (web/plot-view.js) describes them: the data in its own units, the axes'
 * scales and names, and the lines that mark things. The same data that a
 * plot annotation keeps (bode-figure.js lays that out for the drawing) is
 * turned into a spec here, so a window's plot and the drawing's agree.
 *
 * A spec: `{ key, title, x: { scale, label, title?, range?, step? }, y: { ... },
 * equal?, series: [{ points: [[x, y]], color, role, stairs?, stems?, dots?, label }],
 * vlines: [{ x, role, label? }], hlines: [{ y, role, label? }],
 * crosses: [{ x, y }], notes: [{ text, role }] }`. Roles: curve, background,
 * asymptote, start (a run's starting point), band, marker, zero. An axis's
 * `label` is its short name in a window; `title`, when it has one, the
 * name a figure on the drawing sets under or beside it (bode-figure.js's
 * plotFigure), the quantity and its unit.
 */

import { locusNotes, swingLimit, swingLimitText } from './bode-figure.js';
import { firstInRow, gridSize, hasPanes, highestInColumn, lowestInColumn, paneLayout, paneOfTrace, paneScales } from './plot-panes.js';
import { fromU, specView } from './plot-scale.js';
import { PLOT_FLOOR_DB, SPECTRUM_FLOOR_DB } from './analysis/frequency.js';
import { textWithMathTex } from './tex-markup.js';

/** The y axis of a spectrum with empty bins goes down to this, dBFS. */
const EMPTY_SPECTRUM_DB = -120;

/** 10^x, exact at whole powers (V8 before 12 gives 10 ** -4 as 0.00009999999999999999). */
const pow10 = (x) => (Number.isInteger(x) ? Number(`1e${x}`) : 10 ** x);

const finitePoints = (points) => points.filter(([x, y]) => Number.isFinite(x) && x > -Infinity && y !== undefined);

/** A trace's TeX label as a plot axis writes it: markup, not TeX (an axis
 *  sets sub- and superscripts only). \frac{V_{OUT}}{V_{IN}} reads
 *  V_{OUT}/V_{IN}; \beta reads β. */
export function axisName(tex) {
  const group = '((?:[^{}]|\\{[^{}]*\\})*)';
  return String(tex)
    .replace(new RegExp(`\\\\frac\\{${group}\\}\\{${group}\\}`, 'g'), '$1/$2')
    .replace(/\\beta/g, 'β');
}

/** A response trace's color: a phase's its trace's. */
const colorOf = (plot, trace) => (trace.phaseOf !== undefined ? plot.traces[trace.phaseOf]?.color || trace.color : trace.color);

/** The name a trace's curve goes by, as TeX: the name its settings gave it
 *  (`name`, text with $...$ math), else the analysis's own. */
export const traceName = (trace) => (trace.name ? textWithMathTex(trace.name) : trace.label);

/** A response's y axis: its magnitude's, or with `phase` its phase's. */
function responseY(plot, phase) {
  // A loop gain's (a signal-flow loop, or a Bode plot of loop gains alone) is T.
  const name = plot.role === 'loop' || plot.symbol === 'T' ? 'T' : 'H';
  return {
    scale: 'linear',
    label: phase ? `∠${name} (°)` : plot.units === 'dBFS' ? 'dBFS' : `|${name}| (dB)`,
    title: phase ? `Phase ∠${name} (°)` : plot.units === 'dBFS' ? 'Magnitude (dBFS)' : `Magnitude |${name}| (dB)`,
    step: phase ? 45 : 20,
    floor: phase ? null : plot.units === 'dBFS' ? SPECTRUM_FLOOR_DB : PLOT_FLOOR_DB,
    // A spectrum with empty bins: its lines stand over a range, not cut at their tips.
    ...(plot.role === 'spectrum' && plot.traces.some((trace) => trace.points.some((p) => p.db <= SPECTRUM_FLOOR_DB)) ? { include: [EMPTY_SPECTRUM_DB] } : {}),
  };
}

/**
 * `spec` with its axes on the scales `{ x, y }` ('log', 'linear'), which an
 * analysis plot's settings can change. A linear axis made log loses what
 * only a linear one has: whole steps, a floor, and the values at or under
 * zero that it includes. Its range starts at the least positive x of
 * `series`. A log axis of frequency made linear starts at 0.
 */
function onScales(spec, scales, series = spec.series) {
  const next = { ...spec };
  if (scales.x !== spec.x.scale) {
    const { range, step: _step, include, ...x } = spec.x;
    const xs = series.flatMap((s) => s.points.map(([v]) => v)).filter((v) => v > 0 && Number.isFinite(v));
    const low = range && xs.length ? Math.max(range[0], xs.reduce((a, b) => Math.min(a, b))) : null;
    next.x = { ...x, scale: scales.x, ...(scales.x === 'linear' ? { range: [0, range[1]], include } : low !== null && low < range[1] ? { range: [low, range[1]] } : {}) };
  }
  if (scales.y !== spec.y.scale) {
    const { step: _step, floor: _floor, ceiling, include, ...y } = spec.y;
    next.y = { ...y, scale: scales.y, include: (include || []).filter((v) => v > 0), ...(ceiling > 0 ? { ceiling: Math.log10(ceiling) } : {}) };
  }
  next.key = next.x === spec.x && next.y === spec.y ? spec.key : `${spec.key}:${scales.x}:${scales.y}`;
  return next;
}

/** A frequency response (signal-flow.js `responsePlot`); a Bode plot's
 *  phases (`phaseOf`) as curves of their own, `phase` (paneSpecs gives
 *  them their axis). */
export function responseSpec(plot) {
  return onScales(usualResponse(plot), paneScales(paneLayout(plot).panes[0]));
}

/** responseSpec on its usual scales. */
function usualResponse(plot) {
  const phase = plot.quantity === 'phase';
  return {
    key: `response:${plot.role || ''}:${phase ? 'phase' : plot.units || 'db'}:${plot.axis}`,
    title: phase ? 'Phase responses' : plot.role === 'spectrum' ? 'Spectra' : 'Magnitude responses',
    x: {
      scale: 'log',
      label: plot.axis === 'normalized' ? 'f/f_{s}' : plot.axis === 'hz' ? 'f' : 'ω',
      title: plot.axis === 'normalized' ? 'Frequency (f/f_{s})' : plot.axis === 'hz' ? 'Frequency (Hz)' : 'Angular frequency (rad/s)',
      range: [pow10(plot.range.low), pow10(plot.range.high)],
    },
    y: responseY(plot, phase),
    series: plot.traces.map((trace, index) => ({ trace, index })).filter(({ trace }) => !trace.hidden && !(trace.phaseOf !== undefined && plot.traces[trace.phaseOf]?.hidden)).flatMap(({ trace, index }) => [
      // Its straight-line asymptote, when it has one, under it in its color.
      ...(trace.asymptote?.length ? [{ trace: index, color: colorOf(plot, trace), role: 'asymptote', points: trace.asymptote.map((p) => [p.f, p.db]), ...(trace.phaseOf !== undefined ? { phase: true } : {}) }] : []),
      {
        trace: index,
        label: traceName(trace),
        color: colorOf(plot, trace),
        ...(trace.phaseOf !== undefined ? { phase: true } : {}),
        role: trace.background ? 'background' : trace.start ? 'start' : 'curve',
        points: finitePoints(trace.points.filter((p) => p.f > 0).map((p) => [p.f, Number.isFinite(p.db) ? p.db : null])),
      },
    ]),
    vlines: [
      ...(plot.band || []).map((f) => ({ x: f, role: 'band' })),
      ...(plot.markers || []).filter((m) => m.f > 0).map((m) => ({ x: m.f, role: 'marker', label: m.label || '' })),
    ],
    hlines: phase ? [] : [{ y: 0, role: 'zero' }],
  };
}

/** Step responses (step.js `stepPlot`), or waveforms in time (`kind: 'wave'`). */
export function stepSpec(plot) {
  return {
    key: `step:${plot.unit}`,
    title: 'Step responses',
    x: { scale: 'linear', label: plot.unit === 'n' ? 'n (t/T_{s})' : 't', title: plot.unit === 'n' ? 'Sample n (t/T_{s})' : 'Time (s)', range: [plot.range.low, plot.range.high] },
    y: { scale: 'linear', label: 'step response', title: plot.kind === 'wave' ? 'Value (arb. units)' : 'Step response (arb. units)', include: [0] },
    series: plot.traces.map((trace, index) => ({ trace, index })).filter(({ trace }) => !trace.hidden).map(({ trace, index }) => ({
      trace: index,
      label: traceName(trace),
      color: trace.color,
      role: 'curve',
      ...(trace.stairs ? { stairs: true } : {}),
      points: trace.points.filter((p) => Number.isFinite(p.y)).map((p) => [p.t, p.y]),
    })),
    vlines: [],
    hlines: [{ y: 0, role: 'zero' }],
  };
}

/** A spec's x range widened to hold a plot's added traces (`extra`): on
 *  a log axis in whole decades, as the plot's own range is. */
function withExtraRange(spec, plot) {
  if (!plot.extra || !spec.x.range) return spec;
  const log = spec.x.scale === 'log';
  const xs = plot.extra.flatMap((trace) => trace.points.map((p) => p[0])).filter((v) => Number.isFinite(v) && (!log || v > 0));
  if (!xs.length) return spec;
  const [low, high] = log ? [pow10(Math.floor(Math.log10(Math.min(...xs)) + 1e-9)), pow10(Math.ceil(Math.log10(Math.max(...xs)) - 1e-9))] : [Math.min(...xs), Math.max(...xs)];
  return { ...spec, x: { ...spec.x, range: [Math.min(spec.x.range[0], low), Math.max(spec.x.range[1], high)] } };
}

/** A file's or an expression's trace drawn as it says: held (`stairs`) or as stems from zero. */
const drawOf = (trace) => (trace.draw === 'stairs' ? { stairs: true } : trace.draw === 'stems' ? { stems: true } : {});

/** A data plot (columns read from a file, core/data-plot.js), each axis
 *  linear or log as it says. */
export function dataSpec(plot) {
  return {
    key: `data:${plot.x.scale}:${plot.y.scale}`,
    title: 'Data',
    x: { scale: plot.x.scale, label: plot.x.label },
    y: { scale: plot.y.scale, label: plot.y.label },
    series: plot.traces.map((trace, index) => ({ trace: index, label: trace.label, color: trace.color, role: 'curve', ...drawOf(trace), points: trace.points.map(([x, y]) => [x, y]) })),
    vlines: [],
    hlines: plot.y.scale === 'linear' ? [{ y: 0, role: 'zero' }] : [],
  };
}

/** Each net's peak against the input amplitude (the swing simulation). */
export function swingSpec(plot) {
  const limit = swingLimit(plot.traces);
  return {
    key: 'swing',
    title: 'Peak against input amplitude',
    x: { scale: 'linear', label: 'input (dBFS)', title: 'Input amplitude (dBFS)', range: [plot.range.low, plot.range.high], step: 10 },
    y: { scale: 'linear', label: 'peak (dBFS)', title: 'Peak swing (dBFS)', step: 10, include: [-10, 10], ceiling: 40, floor: -200 },
    // A run that blew up (no value) runs off the top.
    series: plot.traces.map((trace, index) => ({ trace, index })).filter(({ trace }) => !trace.hidden).map(({ trace, index }) => ({
      trace: index,
      label: traceName(trace),
      color: trace.color,
      role: 'curve',
      points: trace.points.map((p) => [p.a, Number.isFinite(p.db) ? p.db : Infinity]),
    })),
    vlines: [{ x: 0, role: 'zero' }, ...(limit ? [{ x: limit.a, role: 'marker', label: swingLimitText(limit) }] : [])],
    hlines: [{ y: 0, role: 'zero' }],
  };
}

/** A root locus (locus.js `locusPlot`): the complex plane at equal scales. */
export function locusSpec(plot) {
  const z = plot.variable === 'z';
  const near = (p) => !z || Math.hypot(p.re, p.im) <= 2.5;
  const notes = locusNotes(plot).map((text, i) => ({ text, role: i ? 'marker' : 'label' }));
  const shown = plot.points.filter(near);
  const reach = z ? [-1.1, 1.1] : [0];
  return {
    key: `locus:${plot.variable}`,
    title: 'Root locus',
    equal: true,
    x: { scale: 'linear', label: z ? 'Re z' : 'Re s', title: z ? 'Real part (Re z)' : 'Real part (Re s)', include: reach },
    y: { scale: 'linear', label: z ? 'Im z' : 'Im s', title: z ? 'Imaginary part (Im z)' : 'Imaginary part (Im s)', include: z ? [-1.1, 1.1] : [], symmetric: true },
    series: [
      ...(z ? [{ role: 'band', points: Array.from({ length: 97 }, (_, i) => [Math.cos((i * Math.PI) / 48), Math.sin((i * Math.PI) / 48)]), parametric: true }] : []),
      { trace: 0, label: traceName(plot), color: plot.color, role: 'curve', dots: shown.map((p) => p.t), points: shown.map((p) => [p.re, p.im]) },
    ],
    vlines: z ? [] : [{ x: 0, role: 'band' }],
    hlines: [{ y: 0, role: 'zero' }],
    crosses: plot.current.map((p) => ({ x: p.re, y: p.im })),
    notes,
  };
}

/**
 * A Bode sketch (bode.js `bodeSketch`) as two plots sharing their
 * frequency axis: the magnitude and the phase, with the marked corners and,
 * with `asymptotes`, each one's straight-line asymptote. `corners`:
 * `[{ w, text }]`; `xLabel` names the frequency axis (ω in g/C, or f in Hz
 * for a sketch read in hertz, bode-plot.js sketchInHz).
 */
export function bodeSpecs(sketch, { corners = [], quantity = 'A_{v}', unityText = 'ω_{u}', asymptotes = true, xLabel = 'ω (g/C)' } = {}) {
  const range = [pow10(sketch.range.low), pow10(sketch.range.high)];
  const marks = corners.filter((c) => c.w > 0).map((c) => ({ x: c.w, role: 'corner', label: c.text }));
  if (sketch.unityGain) marks.push({ x: sketch.unityGain.w, role: 'corner', label: unityText });
  return {
    magnitude: {
      key: 'bode:magnitude',
      title: 'Magnitude',
      x: { scale: 'log', label: xLabel, range },
      y: { scale: 'linear', label: `|${quantity}| (dB)`, step: 20, floor: PLOT_FLOOR_DB },
      series: [
        ...(asymptotes ? [{ role: 'asymptote', points: sketch.asymptote.map((p) => [p.w, p.db]) }] : []),
        { role: 'curve', label: quantity, points: sketch.points.map((p) => [p.w, p.db]) },
      ],
      vlines: marks,
      hlines: [{ y: 0, role: 'zero' }],
    },
    phase: {
      key: 'bode:phase',
      title: 'Phase',
      x: { scale: 'log', label: xLabel, range },
      y: { scale: 'linear', label: `∠${quantity} (°)`, step: 90 },
      series: [
        ...(asymptotes && sketch.phaseAsymptote?.length ? [{ role: 'asymptote', points: sketch.phaseAsymptote.map((p) => [p.w, p.phase]) }] : []),
        { role: 'curve', label: quantity, points: sketch.points.map((p) => [p.w, p.phase]) },
      ],
      vlines: marks.map((mark) => ({ ...mark, label: '' })),
      hlines: [-360, -180, 0, 180].map((y) => ({ y, role: 'zero' })),
    },
  };
}

/** How many of a plot's traces are its own, before those added from
 *  files: a series' `trace` id counts on from there. */
export const ownTraceCount = (plot) => (plot.kind === 'locus' ? 1 : plot.traces?.length || 0);

/** The spec of any plot on the drawing that a window shows: an analysis
 *  plot with the traces added to it from files over its own, or a data
 *  plot, and its markers (plot-cursors.js), on the scales of its axes.
 *  Null for a Bode sketch, which windows show as two plots. */
export function plotSpec(plot) {
  const spec = usualSpec(plot);
  return spec && scaledSpec(spec, plot, paneScales(paneLayout(plot).panes[0]));
}

/** `spec` of `plot` on `scales`, its x range over the traces from files too. */
const scaledSpec = (spec, plot, scales) => (plot.kind === 'data' || spec.equal ? spec : withExtraRange(onScales(spec, scales), plot));

/** plotSpec on the usual scales of its kind, before its x range is widened. */
function usualSpec(plot) {
  const own = plot.kind === 'data' ? dataSpec(plot)
    : plot.kind === 'response' ? usualResponse(plot)
    : plot.kind === 'step' || plot.kind === 'wave' ? stepSpec(plot)
    : plot.kind === 'swing' ? swingSpec(plot)
    : plot.kind === 'locus' ? locusSpec(plot)
    : null;
  if (!own) return own;
  const spec = { ...own, ...(plot.cursors ? { cursors: plot.cursors } : {}) };
  if (!plot.extra) return spec;
  const parametric = plot.kind === 'locus' ? { parametric: true } : {};
  const base = ownTraceCount(plot);
  return { ...spec, series: [...spec.series, ...plot.extra.map((trace, k) => ({ trace: base + k, label: trace.label, color: trace.color, role: 'curve', ...drawOf(trace), points: trace.points.map(([x, y]) => [x, y]), ...parametric }))] };
}

/**
 * A plot's panes (plot-panes.js) as the specs a window and the drawing
 * show: `{ rows, cols, share, layout, panes: [{ row, col, spec, cursors,
 * x: { numbers }, y: { numbers }, marks }] }`. Each pane's spec has its
 * traces' series (a series without a trace is the first trace's), the
 * plot's lines across it, and its markers: a point on its trace, a line
 * in it -- a vertical one on a shared x in each pane. `cursors[i]` is
 * the index in the plot's markers of the spec's marker i. A data plot's
 * pane has its own axes; a Bode plot's phase pane the phase's. A shared
 * axis is the first pane's. It fits the data of all panes together, and is
 * numbered and named only on the outside: x under each column's lowest
 * pane, y left of each row's first. A shared x names its marked lines in
 * each column's highest pane. One pane is the plot's own spec.
 */
export function paneSpecs(plot) {
  const base = usualSpec(plot);
  if (!base) return null;
  const layout = paneLayout(plot);
  const { rows, cols } = gridSize(layout);
  const share = layout.share;
  const all = (base.cursors || []).map((cursor, index) => ({ cursor, index }));
  if (!hasPanes(plot)) {
    return { rows: 1, cols: 1, share, layout, panes: [{ row: 0, col: 0, spec: plotSpec(plot), cursors: all.map(({ index }) => index), x: { numbers: true }, y: { numbers: true }, marks: true }] };
  }
  const paneOf = (series) => paneOfTrace(layout, series.trace ?? 0);
  const data = plot.kind === 'data';
  const zeroFor = (y) => (y.scale === 'linear' ? [{ y: 0, role: 'zero' }] : []);
  const specs = layout.panes.map((pane, k) => {
    const series = base.series.filter((s) => paneOf(s) === k);
    let spec = { ...base, key: `${base.key}:pane${k}:${rows}x${cols}`, series };
    if (data) {
      const own = (axis) => (share[axis] ? layout.panes[0][axis] : pane[axis]);
      spec = { ...spec, key: `data:${own('x').scale}:${own('y').scale}:pane${k}:${rows}x${cols}`, x: { scale: own('x').scale, label: own('x').label }, y: { scale: own('y').scale, label: own('y').label }, hlines: zeroFor(own('y')) };
    } else if (plot.kind === 'response') {
      // A pane of phases has the phase's axis, the first's on a shared y.
      const phaseOf = (k2) => base.series.some((s) => s.phase && s.role === 'curve' && paneOf(s) === k2) && !base.series.some((s) => !s.phase && s.role !== 'band' && s.trace !== undefined && paneOf(s) === k2);
      const phase = plot.quantity === 'phase' || phaseOf(share.y ? 0 : k);
      if (phase !== (plot.quantity === 'phase')) spec = { ...spec, y: responseY(plot, phase), hlines: phase ? [] : [{ y: 0, role: 'zero' }] };
    }
    if (!data) {
      const scales = (axis) => paneScales(share[axis] ? layout.panes[0] : pane)[axis];
      spec = scaledSpec(spec, plot, { x: scales('x'), y: scales('y') });
    }
    // Notes and crosses are the first trace's.
    if (paneOfTrace(layout, 0) !== k) spec = { ...spec, notes: [], crosses: [] };
    const mine = all.filter(({ cursor }) => (cursor.kind === 'point' ? paneOfTrace(layout, cursor.trace) === k : cursor.kind === 'vertical' && share.x ? true : (cursor.pane || 0) === k));
    return { spec: { ...spec, ...(mine.length ? { cursors: mine.map(({ cursor }) => cursor) } : { cursors: undefined }) }, cursors: mine.map(({ index }) => index) };
  });
  // Shared axes: fitted to each pane's data together.
  if (!base.equal && (share.x || share.y)) {
    const together = specView({ ...specs[0].spec, x: { ...specs[0].spec.x, range: specs[0].spec.x.range }, y: { ...specs[0].spec.y, range: undefined }, series: specs.flatMap(({ spec }) => spec.series) }, { w: 1, h: 1 });
    const xs = specs[0].spec.x.scale || 'linear';
    const ys = specs[0].spec.y.scale || 'linear';
    for (const entry of specs) {
      if (share.x) entry.spec = { ...entry.spec, x: { ...entry.spec.x, range: together.x.map((u) => fromU(xs, u)) } };
      if (share.y) entry.spec = { ...entry.spec, y: { ...entry.spec.y, range: together.y.map((u) => fromU(ys, u)) } };
    }
  }
  return {
    rows, cols, share, layout,
    panes: specs.map((entry, k) => {
      const { row, col } = layout.panes[k];
      const top = !share.x || highestInColumn(layout, k);
      const low = !share.x || lowestInColumn(layout, k);
      // A vertical marker on a shared x: named over the highest pane, its x read under the lowest.
      const line = (c) => (c.kind !== 'vertical' || !share.x ? c : (({ label, ...rest }) => ({ ...rest, ...(top && label ? { label } : {}), ...(low ? {} : { xValue: false }) }))(c));
      const spec = { ...entry.spec, ...(top ? {} : { vlines: (entry.spec.vlines || []).map((v) => ({ ...v, label: '' })) }), ...(entry.spec.cursors ? { cursors: entry.spec.cursors.map(line) } : {}) };
      return { row, col, spec, cursors: entry.cursors, x: { numbers: !share.x || lowestInColumn(layout, k) }, y: { numbers: !share.y || firstInRow(layout, k) }, marks: top };
    }),
  };
}
