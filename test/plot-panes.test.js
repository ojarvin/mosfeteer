import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { loadDocument } from '../src/core/document.js';
import { normalizePlot } from '../src/core/model.js';
import { compactLayout, magnitudeOverPhase, paneBeside, paneLayout, placeTrace, swapPanes, withPaneLayout } from '../src/core/plot-panes.js';
import { paneSpecs } from '../src/core/plot-spec.js';
import { paneRowTops, plotFigure } from '../src/core/plot-figure.js';
import { plotFontSize, svgString } from '../src/core/render.js';
import { snap } from '../src/core/grid.js';
import { plotCsv } from '../src/core/plot-export.js';

const CSV = 't,a,b,c\n0,0,10,-1\n1,1,20,-2\n2,0,30,-3\n';
const io = { readDataFile: () => CSV };

function plotted() {
  const circuit = new Circuit();
  const out = runCommand(circuit, 'annotation dataplot runs.csv', io);
  return { circuit, box: circuit.labels.get(out.json.id), run: (line) => runCommand(circuit, line) };
}

test('a trace moved beside a pane makes a new pane there, a row or column opened for it; empty panes close up', () => {
  const one = paneLayout(normalizePlot({ kind: 'data', x: { label: 't' }, y: { label: 'v' }, traces: [0, 1, 2].map((i) => ({ label: `T${i}`, points: [[0, i], [1, i]] })) }));
  assert.deepEqual(one.panes.map((p) => p.traces), [[0, 1, 2]]);
  const below = placeTrace(one, 1, 0, 'below', { yLabel: 'T1' }).layout;
  assert.deepEqual(below.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [0, 2]], [1, 0, [1]]]);
  assert.equal(below.panes[1].y.label, 'T1');
  assert.equal(below.panes[1].x.label, 't');
  // Above the top pane: a row opens there, and it is first in reading order.
  const above = placeTrace(below, 2, 0, 'above').layout;
  assert.deepEqual(above.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [2]], [1, 0, [0]], [2, 0, [1]]]);
  // Right of the middle pane: a column opens, the others keep theirs.
  const right = placeTrace(above, 1, 1, 'right').layout;
  assert.deepEqual(right.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [2]], [1, 0, [0]], [1, 1, [1]]]);
  // Into another pane: the emptied one goes, its row closed up.
  const into = placeTrace(right, 2, 1, 'into').layout;
  assert.deepEqual(into.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [0, 2]], [0, 1, [1]]]);
  assert.throws(() => placeTrace(into, 0, 5, 'below'), /no pane 6/);
  assert.throws(() => placeTrace(into, 0, 0, 'beside'), /a side is/);
  // An empty hole below a pane is filled rather than a row opened.
  const hole = compactLayout({ panes: [{ row: 0, col: 0, traces: [0] }, { row: 0, col: 1, traces: [1] }, { row: 1, col: 0, traces: [2] }], share: {} }).layout;
  assert.deepEqual(placeTrace(hole, 2, 1, 'below').layout.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [0]], [0, 1, [1]], [1, 1, [2]]]);
});

test('a layout is stored on its plot: the first pane\'s axes the plot\'s, the others naming their traces; read back as written', () => {
  const plot = normalizePlot({ kind: 'data', x: { label: 't' }, y: { label: 'v' }, traces: [0, 1].map((i) => ({ label: `T${i}`, points: [[0, i], [1, i]] })), cursors: [{ kind: 'horizontal', y: 0.5, pane: 1 }] });
  const layout = placeTrace(paneLayout(plot), 0, 0, 'above', { yLabel: 'top' }).layout;
  const stored = normalizePlot(withPaneLayout(plot, { ...layout, share: { x: true, y: false } }));
  assert.equal(stored.y.label, 'top');
  assert.deepEqual(stored.panes.map(({ row, col, traces }) => [row, col, traces]), [[0, 0, undefined], [1, 0, [1]]]);
  assert.equal(stored.panes[1].y.label, 'v');
  assert.deepEqual(stored.share, { x: true });
  assert.deepEqual(normalizePlot(JSON.parse(JSON.stringify(stored))), stored);
  // A hand-written file: unknown traces, a duplicate cell, a pane without traces.
  assert.equal(normalizePlot({ ...stored, panes: [{ row: 0, col: 0 }, { row: 0, col: 0, traces: [1] }] }).panes, undefined);
  const loose = normalizePlot({ ...stored, panes: [{ row: 3, col: 0 }, { row: 5, col: 2, traces: [1, 9] }, { row: 7, col: 0, traces: [] }] });
  assert.deepEqual(loose.panes.map(({ row, col, traces }) => [row, col, traces]), [[0, 0, undefined], [1, 1, [1]]]);
});

test('panes split the plot box; a shared axis is numbered only on the outside and fits every pane\'s data', () => {
  const { box, run } = plotted();
  run(`annotation plotpane ${box.id} 2 below`);
  run(`annotation plotpane ${box.id} 3 below 2`);
  assert.equal(box.plot.panes.length, 3);
  const loose = paneSpecs(box.plot);
  assert.deepEqual(loose.panes.map((p) => p.x.numbers), [true, true, true]);
  run(`annotation plotshare ${box.id} x`);
  const shared = paneSpecs(box.plot);
  assert.deepEqual(shared.panes.map((p) => p.x.numbers), [false, false, true]);
  assert.deepEqual(shared.panes.map((p) => p.spec.series.map((s) => s.trace)), [[0], [1], [2]]);
  const figure = plotFigure(box.plot, { width: 800, height: 720, fontSize: 30 });
  assert.equal(figure.panes.length, 3);
  // One above another, the same width, no overlap.
  const [a, b, c] = figure.panes.map((p) => p.pane);
  assert.ok(a.y + a.h < b.y && b.y + b.h < c.y);
  assert.equal(a.w, c.w);
  assert.equal(a.x, c.x);
  // The x title once, under the lowest pane.
  assert.equal(figure.items.filter((item) => item.type === 'text' && item.text === 't').length, 1);
  run(`annotation plotshare ${box.id} y`);
  const ys = paneSpecs(box.plot).panes.map((p) => p.spec.y.range);
  assert.deepEqual(ys[0], ys[1]);
  assert.ok(ys[0][0] <= -3 && ys[0][1] >= 30);
  assert.match(svgString(loadDocument(JSON.parse(JSON.stringify(box.circuit.toJSON())))), /class="plot-annotation"/);
});

test('plotpane, plotshare, and --pane edit a plot\'s panes by command, and refuse what they cannot do', () => {
  const { circuit, box, run } = plotted();
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run(`annotation plotshare ${box.id} x`), /the plot has one pane/);
  assert.throws(() => run(`annotation plotpane ${box.id} 9 below`), /no trace 9/);
  assert.throws(() => run(`annotation plotpane ${box.id} 1 beside`), /usage: annotation plotpane/);
  assert.throws(() => run(`annotation plotpane ${box.id} 1 below 4`), /no pane 4/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  const out = run(`annotation plotpane ${box.id} 3 right`);
  assert.equal(out.mutated, true);
  assert.match(out.text, /pane 1 \(row 1, column 1\): traces 1, 2; pane 2 \(row 1, column 2\): traces 3/);
  assert.equal(run(`annotation plotaxis ${box.id} y --scale log --pane 2`).mutated, true);
  assert.equal(box.plot.panes[1].y.scale, 'log');
  assert.equal(box.plot.y.scale, 'linear');
  run(`annotation plotview ${box.id} y 1 10 --pane 2`);
  assert.deepEqual(box.plot.panes[1].view, { y: [1, 10] });
  assert.throws(() => run(`annotation plotview ${box.id} y -1 10 --pane 2`), /only positive values/);
  assert.throws(() => run(`annotation plotaxis ${box.id} y --scale log --pane 0`), /usage: annotation plotaxis/);
  assert.equal(run(`annotation plotshare ${box.id} xy`).mutated, true);
  assert.deepEqual(box.plot.share, { x: true, y: true });
  // Taking a trace off renumbers the panes' traces; a pane left empty goes.
  run(`annotation plottrace ${box.id} 3 rm`);
  assert.equal(box.plot.panes, undefined);
  assert.equal(box.plot.share, undefined);
});

test('two panes swap places, each with its traces, axes, and zoom; plotswap does it by command and refuses what it cannot', () => {
  const { circuit, box, run } = plotted();
  assert.throws(() => run(`annotation plotswap ${box.id} 1 2`), /the plot has one pane/);
  run(`annotation plotpane ${box.id} 2 below`);
  run(`annotation plotpane ${box.id} 3 right`);
  run(`annotation plotaxis ${box.id} y --label Second --pane 3`);
  run(`annotation plotview ${box.id} y 5 40 --pane 3`);
  const layout = paneLayout(box.plot);
  assert.deepEqual(layout.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [0]], [0, 1, [2]], [1, 0, [1]]]);
  assert.equal(paneBeside(layout, 0, 'right'), 1);
  assert.equal(paneBeside(layout, 0, 'below'), 2);
  assert.equal(paneBeside(layout, 2, 'right'), -1);
  const swapped = swapPanes(layout, 0, 2);
  assert.deepEqual(swapped.order, [2, 1, 0]);
  assert.deepEqual(swapped.layout.panes.map((p) => [p.row, p.col, p.traces]), [[0, 0, [1]], [0, 1, [2]], [1, 0, [0]]]);
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run(`annotation plotswap ${box.id} 1 4`), /no pane 4/);
  assert.throws(() => run(`annotation plotswap ${box.id} 1`), /usage: annotation plotswap/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  const out = run(`annotation plotswap ${box.id} 3 1`);
  assert.equal(out.mutated, true);
  assert.match(out.text, /pane 1 \(row 1, column 1\): traces 2; pane 2 \(row 1, column 2\): traces 3; pane 3 \(row 2, column 1\): traces 1/);
  // The first pane is the plot's own axes now: trace 2's, named and zoomed as it was.
  assert.equal(box.plot.y.label, 'Second');
  assert.deepEqual(box.plot.view, { y: [5, 40] });
  assert.deepEqual(box.plot.panes[2].traces, [0]);
});

test('a Bode plot is the magnitude over its phase: one legend entry per trace, the phase in its trace\'s color and dash', () => {
  const response = (quantity, values) => ({ kind: 'response', axis: 'omega', range: { low: 0, high: 2 }, ...(quantity === 'phase' ? { quantity } : {}), traces: [{ label: 'A_{v}', color: '#123456', points: values.map((db, i) => ({ f: 10 ** i, db })) }] });
  const plot = normalizePlot(magnitudeOverPhase(response('magnitude', [20, 17, 0]), response('phase', [0, -45, -90])));
  assert.deepEqual(plot.traces.map((t) => t.phaseOf), [undefined, 0]);
  const panes = paneSpecs(plot).panes;
  assert.match(panes[0].spec.y.label, /dB/);
  assert.match(panes[1].spec.y.label, /°/);
  assert.equal(panes[0].x.numbers, false);
  // The magnitude leaves its lowest number to the phase right under it.
  const figure = plotFigure(plot, { width: 800, height: 720, fontSize: 30 });
  const top = figure.panes[0];
  const numbers = (pane) => figure.items.filter((item) => item.role === 'number' && item.anchor === 'end' && item.y > pane.pane.y - 30 && item.y < pane.pane.y + pane.pane.h + 30);
  assert.ok(numbers(top).every((item) => item.y < top.pane.y + top.pane.h - 0.5 * 30));
  assert.ok(numbers(top).length >= 2);
  const circuit = new Circuit();
  const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 800, y: 720 }, plot, style: { blackTraces: true } });
  assert.equal(circuit.plotLegendCurves(box).length, 1);
  const svg = svgString(circuit);
  // Exported, the phase is in degrees, named as its trace.
  assert.match(plotCsv(plot).split('\n')[0], /A_v \(dB\).*A_v \(phase \(°\)\)/);
  // Both curves solid (the first dash), none dashed.
  assert.doesNotMatch(svg.match(/class="plot-annotation"[\s\S]*?<\/g>/)[0], /stroke-dasharray="28 14"/);
});

test('a subplot of a spectrum alone fits its y axis to the spectrum', () => {
  const plot = normalizePlot({ kind: 'response', axis: 'normalized', range: { low: -4, high: -1 }, units: 'dBFS', traces: [
    { label: 'NTF', color: '#123456', points: [{ f: 1e-4, db: -80 }, { f: 1e-1, db: -40 }] },
    { label: 'simulated output', color: '#999999', background: true, points: [{ f: 1e-4, db: -120 }, { f: 1e-1, db: -20 }] },
  ], panes: [{ row: 0, col: 0 }, { row: 0, col: 1, traces: [1] }] });
  const [, right] = plotFigure(plot, { width: 900, height: 400, fontSize: 20 }).panes;
  assert.ok(right.ranges.y[0] <= -120 && right.ranges.y[1] >= -20, JSON.stringify(right.ranges.y));
});

test('a Bode plot of loop gains alone names its axes T; with another quantity, H', async () => {
  const { bodeResponsePlot } = await import('../src/core/analysis/bode-plot.js');
  const sketch = { range: { low: 0, high: 2 } };
  const entry = (key) => ({ trace: { label: key === 'loop' ? 'T' : 'A_{v}', color: '#123456', key }, sketch, corners: [], response: (f) => ({ re: 1 / (1 + f), im: -f / (1 + f) }) });
  const titles = (plot) => paneSpecs(normalizePlot(plot)).panes.map((p) => p.spec.y.title);
  const loop = magnitudeOverPhase(bodeResponsePlot([entry('loop')], 'magnitude', { asymptotes: false }), bodeResponsePlot([entry('loop')], 'phase', { asymptotes: false }));
  assert.deepEqual(titles(loop), ['Magnitude |T| (dB)', 'Phase ∠T (°)']);
  const mixed = bodeResponsePlot([entry('loop'), entry('transfer')], 'magnitude', { asymptotes: false });
  assert.deepEqual(titles(mixed), ['Magnitude |H| (dB)']);
  // Saved and read back, it keeps it.
  assert.equal(normalizePlot(JSON.parse(JSON.stringify(normalizePlot(loop)))).symbol, 'T');
});

test('a plot of rows of panes stacks each row\'s legend entries from that row\'s top; a long list pushes the next one down', () => {
  const { circuit, box, run } = plotted();
  const legend = () => circuit.plotLegend(box);
  const top = (name) => legend().find((label) => label.text === name).bbox().y;
  // One row: one column from the box's top.
  assert.deepEqual(legend().map((label) => label.bbox().y), [box.bbox().y, top('a') + legend()[0].bbox().h, top('b') + legend()[1].bbox().h]);
  run(`annotation plotpane ${box.id} 3 below`);
  const frame = box.bbox();
  const rows = paneRowTops(box.plot, { height: frame.h, fontSize: plotFontSize(box.plot, frame.h) });
  assert.equal(rows.length, 2);
  // Row 2's entry starts by its row (to the grid), not under b.
  assert.equal(top('a'), frame.y);
  assert.equal(top('c'), snap(frame.y + rows[1] - rows[0] + legend()[2].bbox().h / 2) - legend()[2].bbox().h / 2);
  assert.ok(top('c') > top('b') + legend()[1].bbox().h);
  // The legend's order stays the traces': c last.
  assert.deepEqual(legend().map((label) => label.text), ['a', 'b', 'c']);
  // A first row whose list runs past the next row's top: the next list starts under it.
  const tall = runCommand(circuit, 'annotation plotexpr "x" --label d --into ' + box.id);
  assert.equal(tall.mutated, true);
  for (const name of ['e', 'f', 'g', 'h']) run(`annotation plotexpr "x" --label ${name} --into ${box.id}`);
  const first = legend().filter((label) => label.text !== 'c');
  const bottom = Math.max(...first.map((label) => label.bbox().y + label.bbox().h));
  assert.ok(bottom > frame.y + rows[1] - rows[0]);
  assert.equal(top('c'), bottom);
  // Back to one row: one column again.
  run(`annotation plotpane ${box.id} 3 into 1`);
  const ys = legend().map((label) => label.bbox().y);
  assert.deepEqual(ys, [...ys].sort((p, q) => p - q));
  assert.equal(top('c'), top('b') + legend()[1].bbox().h);
});
