/** The scale of each axis of any plot: what an analysis plot keeps, how its
 *  spec and its figure read it, and the command that sets it. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, normalizePlot } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { writePlot } from '../src/core/data-plot.js';
import { paneLayout, paneScales } from '../src/core/plot-panes.js';
import { paneSpecs, plotSpec } from '../src/core/plot-spec.js';
import { plotFigure } from '../src/core/plot-figure.js';
import { specView } from '../src/core/plot-scale.js';
import { svgString } from '../src/core/render.js';

const freq = (db) => [1e-4, 1e-3, 1e-2, 1e-1].map((f, i) => ({ f, db: db + 30 * i }));
const PLOTS = {
  response: { kind: 'response', axis: 'normalized', range: { low: -4, high: -1 }, traces: [
    { label: 'NTF', color: '#3b74e0', points: freq(-80) }, { label: 'STF', color: '#d03030', points: freq(1) }] },
  step: { kind: 'step', unit: 't', range: { low: 0, high: 4 }, traces: [{ label: 'y', color: '#3b74e0', points: [0, 1, 2, 3, 4].map((t) => ({ t, y: 1 - 2 ** -t })) }] },
  wave: { kind: 'wave', unit: 'n', range: { low: 0, high: 4 }, traces: [{ label: 'v', color: '#3b74e0', points: [0, 1, 2, 3, 4].map((t) => ({ t, y: t - 2 })) }] },
  swing: { kind: 'swing', range: { low: -40, high: 10 }, traces: [{ label: 'v1', color: '#3b74e0', points: [-40, -20, 0, 5, 10].map((a) => ({ a, db: a + 3 })) }] },
  locus: { kind: 'locus', variable: 'z', parameter: 'k', label: 'k', color: '#3b74e0', points: [{ re: 0.5, im: 0, t: 0 }, { re: 0.6, im: 0.2, t: 1 }], current: [] },
};
function placed(plot) {
  const circuit = new Circuit();
  const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 800, y: 480 }, plot });
  return { circuit, box, run: (line) => runCommand(circuit, line) };
}

test('the command sets each scale of each analysis plot, keeps only the unusual ones, and draws the plot', () => {
  for (const kind of ['response', 'step', 'wave', 'swing']) {
    const { circuit, box, run } = placed(PLOTS[kind]);
    const before = JSON.stringify(box.plot);
    const usual = paneScales(paneLayout(box.plot).panes[0]);
    assert.deepEqual(usual, { x: kind === 'response' ? 'log' : 'linear', y: 'linear' }, kind);
    for (const axis of ['x', 'y']) {
      const other = usual[axis] === 'log' ? 'linear' : 'log';
      const done = run(`annotation plotaxis ${box.id} ${axis} --scale ${other}`);
      assert.equal(done.mutated, true);
      assert.match(done.text, new RegExp(`${axis} axis ${other}$`));
      assert.equal(box.plot[`${axis}Scale`], other);
      assert.equal(plotSpec(box.plot)[axis].scale, other);
      assert.equal(run(`annotation plotaxis ${box.id} ${axis} --scale ${other}`).mutated, false);
    }
    assert.deepEqual(normalizePlot(JSON.parse(JSON.stringify(box.plot))), box.plot);
    const figure = plotFigure(box.plot, {});
    assert.ok(figure.items.some((item) => item.role === 'curve'), `${kind}: a curve`);
    assert.ok(figure.items.filter((item) => item.role === 'number').length > 3, `${kind}: numbers`);
    assert.doesNotMatch(svgString(circuit), /NaN|Infinity/);
    for (const axis of ['x', 'y']) run(`annotation plotaxis ${box.id} ${axis} --scale ${usual[axis]}`);
    assert.equal(JSON.stringify(box.plot), before, `${kind}: back as it was`);
  }
});

test('a root locus, a box, and the name of an analysis axis are refused, and nothing changes', () => {
  const { circuit, box, run } = placed(PLOTS.locus);
  const plain = circuit.addAnnotation('box', { x: 0, y: 800, end: { x: 400, y: 1000 } });
  const step = circuit.addAnnotation('box', { x: 0, y: 1200, end: { x: 800, y: 1600 }, plot: PLOTS.step });
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run(`annotation plotaxis ${box.id} x --scale log`), /root locus are always linear/);
  assert.throws(() => run(`annotation plotaxis ${plain.id} x --scale log`), /is not a plot with scales/);
  assert.throws(() => run(`annotation plotaxis ${step.id} x --label t`), /only the scale can change/);
  assert.throws(() => run(`annotation plotaxis ${step.id} x --scale ln`), /log or linear/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  assert.equal(normalizePlot({ ...PLOTS.locus, xScale: 'log' }).xScale, undefined);
});

test('a log axis starts at the least positive value and drops the lines and steps of a linear one; a linear frequency starts at 0', () => {
  const step = plotSpec({ ...PLOTS.step, xScale: 'log', yScale: 'log' });
  assert.deepEqual(step.x.range, [1, 4]);
  const view = specView(step, { w: 400, h: 200 });
  assert.ok(view.y[0] < Math.log10(0.5) && view.y[1] > Math.log10(0.9375) && view.y[1] < 0.2);
  const response = plotSpec({ ...PLOTS.response, xScale: 'linear', yScale: 'log' });
  assert.deepEqual(response.x.range, [0, 0.1]);
  assert.equal(response.y.step, undefined);
  assert.notEqual(response.key, plotSpec(PLOTS.response).key, 'the window fits the plot again');
  // Nothing above zero: an empty plot, not a broken one.
  const none = normalizePlot({ ...PLOTS.step, traces: [{ label: 'y', points: [0, 1, 2].map((t) => ({ t, y: -1 - t })) }], yScale: 'log' });
  assert.ok(plotFigure(none, {}).items.every((item) => item.role !== 'curve'));
});

test('a zoom that a log axis cannot show goes with the change to log', () => {
  const { box, run } = placed({ ...PLOTS.step, view: { x: [0, 2], y: [0.2, 0.8] } });
  run(`annotation plotaxis ${box.id} x --scale log`);
  assert.deepEqual(box.plot.view, { y: [0.2, 0.8] });
});

test('each subplot has its own scales, a shared axis has those of the first, and a file from before keeps one scale for all', () => {
  const { box, run } = placed(PLOTS.response);
  run(`annotation plotpane ${box.id} 2 below`);
  run(`annotation plotaxis ${box.id} y --scale log --pane 2`);
  const scales = () => paneSpecs(box.plot).panes.map(({ spec }) => [spec.x.scale, spec.y.scale]);
  assert.deepEqual(scales(), [['log', 'linear'], ['log', 'log']]);
  assert.deepEqual([box.plot.yScale, box.plot.panes[1].yScale], [undefined, 'log']);
  run(`annotation plotaxis ${box.id} x --scale linear`);
  assert.deepEqual(scales(), [['linear', 'linear'], ['log', 'log']], 'the other subplot keeps its own');
  run(`annotation plotshare ${box.id} x`);
  assert.deepEqual(scales(), [['linear', 'linear'], ['linear', 'log']]);
  run(`annotation plotswap ${box.id} 1 2`);
  assert.deepEqual([box.plot.xScale, box.plot.yScale], [undefined, 'log']);
  assert.deepEqual([box.plot.panes[1].xScale, box.plot.panes[1].yScale], ['linear', 'linear']);
  const old = normalizePlot({ ...PLOTS.response, xScale: 'linear', panes: [{ row: 0, col: 0 }, { row: 1, col: 0, traces: [1] }] });
  assert.deepEqual(paneSpecs(old).panes.map(({ spec }) => spec.x.scale), ['linear', 'linear']);
  assert.equal(old.panes[1].xScale, undefined);
});

test('an update from the analysis keeps the scales, but a spectrum has the frequency axis that it was run for', () => {
  const { circuit, box, run } = placed(PLOTS.step);
  run(`annotation plotaxis ${box.id} x --scale log`);
  run(`annotation plotaxis ${box.id} y --scale log`);
  writePlot(circuit, box, PLOTS.step, PLOTS.step.traces);
  assert.deepEqual([box.plot.xScale, box.plot.yScale], ['log', 'log']);
  const spectrum = { ...PLOTS.response, role: 'spectrum', units: 'dBFS' };
  const other = placed({ ...spectrum, xScale: 'linear', yScale: 'log' });
  writePlot(other.circuit, other.box, spectrum, spectrum.traces);
  assert.deepEqual([other.box.plot.xScale, other.box.plot.yScale], [undefined, 'log']);
});
