/** A data plot in a browser: More → Data plot… reads a chosen file, its
 *  guesses shown, an axis named and a trace colored from the palette, and
 *  the plot placed with its legend; its right-click Plot settings… sets an
 *  axis's scale and name, takes a trace off, and keeps the zoom, as one
 *  undo step. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { appendPlotTraces, dataPlotFromText, placeDataPlot, writePlot } from '../../src/core/data-plot.js';
import { listFigures } from '../../src/core/figures.js';
import { start, browserSkip } from './harness.js';

const FILE = 'Messung 3\nf;Ua;Ub\n1;0,5;2\n10;0,25;20\n100;0,125;200\n1000;0,0625;2000\n10000;0,03125;20000\n';

function parts() {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  return circuit.toJSON();
}

/** A step plot of two traces its analysis drew, and one added from a file. */
function stepPlot() {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const points = (k) => [{ t: 0, y: 0 }, { t: 0.5, y: k / 2 }, { t: 1, y: k }];
  const plot = { kind: 'step', unit: 't', range: { low: 0, high: 1 }, traces: [
    { label: 'y_{1}', color: '#3b74e0', points: points(1) },
    { label: 'y_{2}', color: '#df4d59', points: points(2) },
  ] };
  const { box } = writePlot(circuit, null, plot, plot.traces.map(({ label, color }) => ({ label, color })));
  appendPlotTraces(circuit, box, [{ label: 'measured', points: [[0, 0], [1, 0.9]] }], { file: 'scope.csv' });
  return circuit.toJSON();
}

describe('data plot', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { data: parts(), step: stepPlot() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const editor = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const editor = m.editor; return ${expression}; })`);
  const plot = () => editor(`(() => { const box = [...editor.circuit.labels.values()].find((l) => l.plot); return box ? { id: box.id, plot: box.plot, legend: editor.circuit.plotLegend(box).map((l) => l.text), box: box.bbox() } : null; })()`);
  const button = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;

  test('More → Data plot… reads the chosen file as it guesses, and places the plot with its legend', async () => {
    await h.open('data');
    // The file picker hands over this file.
    await h.evaluate(`(() => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return click.call(this);
        HTMLInputElement.prototype.click = click;
        const files = new DataTransfer();
        files.items.add(new File([${JSON.stringify(FILE)}], 'messung.csv', { type: 'text/csv' }));
        this.files = files.files;
        this.dispatchEvent(new Event('change'));
      };
    })()`);
    await h.evaluate(`document.getElementById('btn-data-plot').click()`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    const read = await h.evaluate(`({
      separator: document.getElementById('data-plot-separator').value,
      decimal: document.getElementById('data-plot-decimal').value,
      skip: document.getElementById('data-plot-skip').value,
      xscale: document.querySelector('[data-axis-scale="x"]').value,
      heads: [...document.querySelectorAll('.data-plot-table th')].map((th) => th.textContent),
    })`);
    assert.deepEqual(read, { separator: ';', decimal: ',', skip: '2', xscale: 'log', heads: ['f', 'Ua', 'Ub'] });
    // Named and colored there, from the palette.
    await h.evaluate(`(() => {
      const name = document.querySelector('[data-axis-label="x"]');
      name.value = 'f (Hz)';
      name.dispatchEvent(new Event('input'));
      document.querySelector('.data-plot-trace > .swatch').click();
    })()`);
    // The palette opens over the swatch, its current color right on it, and adds no row.
    const over = await h.evaluate(`(() => {
      const at = document.querySelector('.data-plot-trace > .swatch').getBoundingClientRect();
      const current = document.querySelector('.data-plot-swatches [aria-checked="true"]').getBoundingClientRect();
      return { dx: Math.round(current.x - at.x), dy: Math.round(current.y - at.y), rows: document.querySelectorAll('.data-plot-trace').length };
    })()`);
    assert.deepEqual(over, { dx: 0, dy: 0, rows: 2 });
    await h.evaluate(`document.querySelector('.data-plot-swatches [data-value="crimson"]').click()`);
    assert.equal(await h.evaluate(`document.querySelectorAll('.data-plot-swatches').length`), 0);
    assert.equal(await h.evaluate(`document.querySelectorAll('.data-plot-dialog input[type="color"]').length`), 0);
    await h.evaluate(`${button('.data-plot-dialog', 'Place')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const placed = await plot();
    assert.equal(placed.plot.kind, 'data');
    assert.equal(placed.plot.file, 'messung.csv');
    assert.deepEqual(placed.plot.traces[0].points, [[1, 0.5], [10, 0.25], [100, 0.125], [1000, 0.0625], [10000, 0.03125]]);
    assert.deepEqual(placed.legend, ['Ua', 'Ub']);
    assert.equal(placed.plot.x.label, 'f (Hz)');
    assert.equal(placed.plot.traces[0].color, '#cd2a46');
    assert.ok(await h.evaluate(`document.querySelectorAll('#canvas .plot-annotation').length > 0`), 'drawn');
  });

  test('Plot settings… sets an axis, takes a trace off, and keeps the zoom, as one undo step', async () => {
    const before = await plot();
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${before.box.x + before.box.w / 2}, ${before.box.y + before.box.h / 2}))`);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.evaluate(`${button('.component-context-menu', 'Plot settings')}.click()`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    await h.evaluate(`(() => {
      const scale = document.querySelector('[data-axis-scale="y"]');
      scale.value = 'log';
      scale.dispatchEvent(new Event('change'));
      const name = document.querySelector('[data-axis-label="y"]');
      name.value = 'U (V)';
      name.dispatchEvent(new Event('input'));
      document.querySelectorAll('.data-plot-trace-remove')[1].click();
    })()`);
    // The wheel zooms along x only with Shift.
    const svg = await h.evaluate(`(() => { const r = document.querySelector('.data-plot-dialog .plot-view svg').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.evaluate(`document.querySelector('.data-plot-dialog .plot-view svg').dispatchEvent(new WheelEvent('wheel', { deltaY: -400, clientX: ${svg.x}, clientY: ${svg.y}, shiftKey: true, bubbles: true, cancelable: true }))`);
    await h.evaluate(`${button('.data-plot-dialog', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const after = await plot();
    assert.deepEqual(after.plot.y, { label: 'U (V)', scale: 'log' });
    assert.deepEqual(after.legend, ['Ua']);
    assert.equal(after.plot.traces.length, 1);
    const [low, high] = after.plot.view.x;
    assert.ok(low > 1 && high < 10000 && low < high, `${low} ${high}`);
    await h.key('z', { ctrlKey: true });
    const undone = await plot();
    assert.deepEqual(undone.plot, before.plot);
    assert.deepEqual(undone.legend, ['Ua', 'Ub']);
  });

  test('Plot settings… places markers by key or button, drags them, takes a typed place, and the drawing shows them', async () => {
    const before = await plot();
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${before.box.x + before.box.w / 2}, ${before.box.y + before.box.h / 2}))`);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.evaluate(`${button('.component-context-menu', 'Plot settings')}.click()`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    const pane = await h.evaluate(`(() => { const r = document.querySelector('.data-plot-dialog .plot-view svg .plot-paper').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const key = (k) => h.evaluate(`document.querySelector('.data-plot-dialog').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`);
    // V over the plot: a vertical line where the pointer is; M a point on the trace nearest it.
    await h.mouse('mouseMoved', pane.x + pane.w / 2, pane.y + pane.h / 2, { button: 'none', buttons: 0 });
    await key('v');
    await key('m');
    await h.evaluate(`${button('.data-plot-marker-bar', 'Horizontal')}.click()`);
    await h.settle();
    const kinds = await h.evaluate(`[...document.querySelectorAll('.data-plot-marker-kind')].map((k) => k.textContent)`);
    assert.deepEqual(kinds, ['Vertical', 'Point', 'Horizontal']);
    assert.equal(await h.evaluate(`document.querySelectorAll('.data-plot-dialog .plot-marker-line').length`), 2);
    assert.ok(await h.evaluate(`document.querySelectorAll('.data-plot-dialog .plot-marker-value').length`) >= 4);
    // The vertical line at a typed x, an expression.
    await h.evaluate(`(() => { const f = document.querySelectorAll('.data-plot-marker-value')[0]; f.value = '2.24M/22.4k'; f.dispatchEvent(new Event('change')); })()`);
    // The horizontal line dragged down: its y falls.
    const line = await h.evaluate(`(() => { const l = [...document.querySelectorAll('.data-plot-dialog .plot-marker-line')].find((l) => l.getAttribute('y1') === l.getAttribute('y2')); const r = document.querySelector('.data-plot-dialog .plot-view svg').getBoundingClientRect(); return { x: r.x + Number(l.getAttribute('x1')) + 30, y: r.y + Number(l.getAttribute('y1')) }; })()`);
    const yBefore = await h.evaluate(`document.querySelectorAll('.data-plot-marker-value')[2].value`);
    await h.mouse('mouseMoved', line.x, line.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', line.x, line.y);
    await h.mouse('mouseMoved', line.x, line.y + 30, { button: 'left', buttons: 1 });
    await h.mouse('mouseReleased', line.x, line.y + 30);
    await h.settle();
    assert.ok(Number(await h.evaluate(`document.querySelectorAll('.data-plot-marker-value')[2].value`)) < Number(yBefore));
    // Each marker's Values: the point's off takes its numbers away.
    const values = () => h.evaluate(`document.querySelectorAll('.data-plot-dialog .plot-marker-value').length`);
    const shown = await values();
    assert.equal(await h.evaluate(`document.querySelectorAll('.data-plot-marker-values').length`), 3);
    await h.evaluate(`document.querySelectorAll('.data-plot-marker-values')[1].click()`);
    await h.settle();
    assert.ok(await values() < shown);
    // A label typed for the vertical line shows over the plot.
    await h.evaluate(`(() => { const f = document.querySelectorAll('.data-plot-marker-label')[0]; f.value = 'f_{c}'; f.dispatchEvent(new Event('change')); })()`);
    await h.settle();
    assert.ok(await h.evaluate(`[...document.querySelectorAll('.data-plot-dialog .plot-marker-value')].some((t) => t.textContent.normalize('NFKC') === 'fc')`));
    // Typing M in a field types it.
    assert.equal(await h.evaluate(`(() => { const f = document.querySelector('.data-plot-marker-value'); const e = new KeyboardEvent('keydown', { key: 'm', bubbles: true, cancelable: true }); f.dispatchEvent(e); return e.defaultPrevented; })()`), false);
    await h.evaluate(`${button('.data-plot-dialog', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const after = await plot();
    assert.deepEqual(after.plot.cursors.map((c) => c.kind), ['vertical', 'point', 'horizontal']);
    assert.equal(after.plot.cursors[0].x, 100);
    assert.deepEqual(after.plot.cursors.map((c) => c.values), [undefined, false, undefined]);
    assert.deepEqual(after.plot.cursors.map((c) => c.label), ['f_{c}', undefined, undefined]);
    assert.ok(await h.evaluate(`document.querySelectorAll('#canvas .plot-annotation .plot-cursor').length`) >= 1);
    await h.key('z', { ctrlKey: true });
    assert.equal((await plot()).plot.cursors, undefined);
  });

  test('a legend entry renamed on the drawing keeps its left edge beside the plot, and names its trace', async () => {
    const id = (await editor(`editor.circuit.plotLegend([...editor.circuit.labels.values()].find((l) => l.plot))[0].id`));
    const left = () => editor(`editor.circuit.labels.get(${JSON.stringify(id)}).bbox().x`);
    for (const text of ['A much longer name', 'Ua']) {
      const before = await left();
      await h.evaluate(`window.__run(${JSON.stringify(`annotation rename ${id} "${text}"`)})`);
      await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.circuit.labels.get(${JSON.stringify(id)})._renderedTextBounds)`);
      assert.equal(await left(), before, text);
    }
    assert.equal((await plot()).plot.traces[0].label, 'Ua');
  });

  test('a large file is read every row unless one row in N is chosen; past what a plot keeps, it starts there', async () => {
    const rows = (n, wide = false) => [wide ? 't,v,w' : 't,v', ...Array.from({ length: n }, (_, i) => `${i},${i % 7}${wide ? `,${-i}` : ''}`)].join('\n');
    const open = (n) => h.evaluate(`${h.module('data-plot-ui.js')}.then((m) => m.openDataPlotDialog(${JSON.stringify(rows(n))}, 'big.csv'))`);
    const read = () => h.evaluate(`({ every: document.getElementById('data-plot-every').value, status: document.querySelector('.data-plot-dialog .field-hint[aria-live]').textContent,
      offer: [...document.querySelectorAll('.data-plot-every-hint button')].map((b) => b.textContent) })`);
    await open(5000);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    assert.deepEqual(await read(), { every: '1', status: '1 trace from big.csv, 5000 points from 5000 rows.', offer: ['Read one row in 3'] });
    await h.evaluate(`${button('.data-plot-every-hint', 'Read one row in 3')}.click()`);
    assert.deepEqual(await read(), { every: '3', status: '1 trace from big.csv, 1667 points from 5000 rows, one row in 3.', offer: ['Read every row'] });
    await h.evaluate(`${button('.data-plot-dialog', 'Cancel')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    // Two traces of 90000 rows: past the 160000 points a plot keeps in all.
    await h.evaluate(`${h.module('data-plot-ui.js')}.then((m) => m.openDataPlotDialog(${JSON.stringify(rows(90000, true))}, 'big.csv'))`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    const big = await read();
    assert.equal(big.every, '2');
    assert.equal(await h.evaluate(`document.getElementById('data-plot-every').min`), '2');
    assert.deepEqual(big.offer, ['Read one row in 45']);
    // One trace keeps them all: every row again.
    await h.evaluate(`(() => { const c = document.querySelector('.data-plot-dialog [data-column="2"]'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
    assert.equal((await read()).every, '1');
    await h.evaluate(`${button('.data-plot-dialog', 'Cancel')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
  });

  test('a double-click on a data plot opens its settings, not its text', async () => {
    const { box } = await plot();
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${box.x + box.w / 2}, ${box.y + box.h / 2}))`);
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 1 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 1 });
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 2 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 2 });
    await h.until(`!!document.querySelector('.plot-settings-window')`);
    assert.equal(await h.evaluate(`!!document.querySelector('.label-inline-editor')`), false);
    await h.evaluate(`${button('.data-plot-dialog', 'Cancel')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
  });

  test('Add file… adds another file\'s traces to the plot, under its legend, as one undo step', async () => {
    const before = await plot();
    await h.evaluate(`(() => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return click.call(this);
        HTMLInputElement.prototype.click = click;
        const files = new DataTransfer();
        files.items.add(new File(['f,Sim\\n1,0.4\\n10000,0.04\\n'], 'sim.csv', { type: 'text/csv' }));
        this.files = files.files;
        this.dispatchEvent(new Event('change'));
      };
    })()`);
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    await h.until(`!!document.querySelector('.plot-settings-window')`);
    // The settings dialog is gone before the file's opens.
    assert.equal(await h.evaluate(`(${button('.data-plot-dialog', 'Add file')}.click(), document.querySelectorAll('.data-plot-dialog').length)`), 0);
    await h.until(`!!document.querySelector('.data-plot-dialog[open] .plot-view svg path') && ${button('.data-plot-dialog', 'Add to plot')}`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.data-plot-trace input[type="text"]')].map((i) => i.value)`), [...before.legend, 'Sim']);
    await h.evaluate(`${button('.data-plot-dialog', 'Add to plot')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const after = await plot();
    assert.deepEqual(after.legend, [...before.legend, 'Sim']);
    assert.equal(after.plot.file, 'messung.csv, sim.csv');
    assert.deepEqual(after.plot.traces.at(-1).points, [[1, 0.4], [10000, 0.04]]);
    await h.key('z', { ctrlKey: true });
    assert.deepEqual((await plot()).legend, before.legend);
  });

  test('Plot settings… moves a trace down the list, to draw over the others, its legend entry with it', async () => {
    const before = await plot();
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    await h.until(`!!document.querySelector('.plot-settings-window .data-plot-trace')`);
    await h.evaluate(`document.querySelector('.data-plot-trace-move[aria-label^="Move"][aria-label$="down"]').click()`);
    await h.evaluate(`${button('.data-plot-dialog', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const after = await plot();
    const expected = [before.legend[1], before.legend[0], ...before.legend.slice(2)];
    assert.deepEqual(after.plot.traces.map((t) => t.label), expected);
    assert.deepEqual(after.legend, expected);
    await h.key('z', { ctrlKey: true });
    assert.deepEqual((await plot()).legend, before.legend);
  });
  test('Plot settings float over the drawing, one at a time: they follow their plot through undo and redo, close when it goes, and Escape closes them', async () => {
    const open = () => h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    await open();
    await h.until(`!!document.querySelector('.plot-settings-window .data-plot-trace')`);
    // A floating window, with a title bar to move it by; no modal dialog.
    assert.equal(await h.evaluate(`document.querySelector('.plot-settings-window').classList.contains('floating-window') && !!document.querySelector('.plot-settings-window .floating-window-header')`), true);
    assert.equal(await h.evaluate(`!!document.querySelector('dialog[open]')`), false);
    await open();
    assert.equal(await h.evaluate(`document.querySelectorAll('.plot-settings-window').length`), 1);
    // An edit undone and redone gives the plot back as a new object: the window follows it.
    const main = h.module('main.js');
    await h.evaluate(`Promise.all([${main}, ${h.module('editor-state.js')}]).then(([m, s]) => { m.commit(() => { s.editor.circuit.addLabel({ text: 'note', x: 4000, y: 4000 }); }); m.undo(); m.redo(); m.render(); })`);
    assert.equal(await h.evaluate(`!!document.querySelector('.plot-settings-window')`), true);
    await h.evaluate(`(() => { const f = document.querySelector('.plot-settings-window [data-axis-label="x"]'); f.value = 'Followed'; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await h.evaluate(`${button('.plot-settings-window', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    assert.equal((await plot()).plot.x.label, 'Followed');
    await h.key('z', { ctrlKey: true });
    // Its plot deleted, it closes.
    await open();
    await h.until(`!!document.querySelector('.plot-settings-window')`);
    const id = (await plot()).id;
    await h.evaluate(`Promise.all([${main}, ${h.module('editor-state.js')}]).then(([m, s]) => { m.commit(() => { s.editor.circuit.removeLabel(${JSON.stringify(id)}); }); m.render(); })`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    assert.match(await h.evaluate(`document.getElementById('status-message').textContent`), /because the plot was removed/);
    await h.evaluate(`${main}.then((m) => { m.undo(); m.render(); })`);
    // Escape closes it.
    await open();
    await h.until(`!!document.querySelector('.plot-settings-window')`);
    await h.evaluate(`document.querySelector('.plot-settings-window .data-plot-marker-add').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
  });
  test('a report measures each plot\'s legend as it prints it: an embedded design never drawn here keeps its legend inside the picture', async () => {
    // The embedded design is not on the canvas: no label of it was measured.
    const other = new Circuit();
    placeDataPlot(other, dataPlotFromText('f,PSR before sampling of the second stage input,PSR after sampling of the second stage input\n1,1,2\n10,2,3\n100,3,4', { file: 'psr.csv', y: '2,3' }));
    other.notes = `# PSR\n\n![[${listFigures(other).find((figure) => figure.kind === 'plot').id}]]\n`;
    const circuit = new Circuit();
    runCommand(circuit, 'add resistor R1 --at 0 0');
    circuit.notes = '# Report\n\n![[psr]]\n';
    await h.evaluate(`window.__load(${JSON.stringify(JSON.stringify(circuit.toJSON()))})`);
    const overflow = (measured) => h.evaluate(`Promise.all([import('./editor-state.js'), import('../core/report.js'), import('../core/document.js'), import('./label-measure.js')]).then(([{ editor }, { buildReport }, { loadDocument }, { measureDrawnLabels }]) => {
      const psr = loadDocument(${JSON.stringify(other.toJSON())});
      const { html } = buildReport(editor.circuit, { name: 'Report', design: (name) => (name === 'psr' ? { name, circuit: psr } : null), ${measured ? 'measureLabels: measureDrawnLabels' : ''} });
      const host = document.createElement('div');
      document.body.append(host);
      host.innerHTML = html.match(/<figure id="fig-\\d+">(<svg[\\s\\S]*?<\\/svg>)/)[1];
      const root = host.querySelector('svg');
      const right = Math.max(...[...root.querySelectorAll('text')].map((text) => text.getBoundingClientRect().right));
      const over = right - root.getBoundingClientRect().right;
      host.remove();
      return over;
    })`);
    // The estimate alone runs short of the text.
    assert.ok(await overflow(false) > 0, 'the estimated legend reaches past the picture');
    const over = await overflow(true);
    assert.ok(over <= 0, `the measured legend ends ${over} px past the picture`);
  });

  test('a report frames each plot as its text measures: a long legend inside the picture, a short one\'s box centered on the page', async () => {
    const circuit = new Circuit();
    runCommand(circuit, 'add resistor R1 --at 0 0');
    placeDataPlot(circuit, dataPlotFromText('t,output voltage of the first stage,input common mode voltage after the filter\n0,1,2\n1,2,3\n2,3,4', { file: 'long.csv', y: '2,3' }));
    placeDataPlot(circuit, dataPlotFromText('t,a,b\n0,1,2\n1,2,3\n2,3,4', { file: 'short.csv', y: '2,3' }));
    const [long, short] = listFigures(circuit).filter((figure) => figure.kind === 'plot').map((figure) => figure.id);
    circuit.notes = `# Plots\n\n![[${long}]]\n\n![[${short}]]\n`;
    await h.evaluate(`window.__load(${JSON.stringify(JSON.stringify(circuit.toJSON()))})`);
    const pictures = await h.evaluate(`${h.module('main.js')}.then(async (m) => {
      const { editor } = await import('./editor-state.js');
      for (let i = 0; i < 4 && m.syncRenderedLabelMetrics(); i++) { editor.committedCanvasKey = ''; m.render(); }
      const { buildReport } = await import('../core/report.js');
      const html = buildReport(editor.circuit, { name: 'Plots' }).html;
      const host = document.createElement('div');
      document.body.append(host);
      const pictures = [...html.matchAll(/<figure id="fig-\\d+">(<svg[\\s\\S]*?<\\/svg>)/g)].map(([, svg]) => {
        host.innerHTML = svg;
        const root = host.querySelector('svg');
        const frame = root.getBoundingClientRect();
        const paper = root.querySelector('.plot-paper').getBoundingClientRect();
        const right = Math.max(...[...root.querySelectorAll('text')].map((text) => text.getBoundingClientRect().right));
        return { width: parseFloat(root.getAttribute('width')), middle: frame.left + frame.width / 2, right: frame.right, paper: paper.left + paper.width / 2, text: right };
      });
      host.remove();
      return pictures;
    })`);
    assert.equal(pictures.length, 2);
    for (const picture of pictures) {
      assert.ok(Math.abs(picture.width - 453.54) < 0.5, `the picture spans the guide: ${picture.width} pt`);
      assert.ok(picture.text <= picture.right, `the text ends at ${picture.text}, inside ${picture.right}`);
    }
    const [, centered] = pictures;
    assert.ok(Math.abs(centered.paper - centered.middle) < 1, `the short legend's box is centered: ${centered.paper}, ${centered.middle}`);
  });

  test('the columns: an X box for each, a Y column against the nearest X before it, All and None, and a box that cannot be ticked says why', async () => {
    // Two transients on times of their own, the second one shorter; a column of words.
    const file = ['time,v(out),time,v(in),run', '0,0,0,1,a', '1,1,2.5,-1,a', '2,4,,,a', '3,9,,,b'].join('\n');
    await h.evaluate(`${h.module('data-plot-ui.js')}.then((m) => m.openDataPlotDialog(${JSON.stringify(file)}, 'two.csv'))`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    const boxes = (kind) => h.evaluate(`[...document.querySelectorAll('.data-plot-dialog [data-${kind}]')].map((b) => [b.checked, b.disabled, b.title])`);
    assert.deepEqual(await boxes('x-column'), [[true, false, ''], [false, false, ''], [true, false, ''], [false, false, ''], [false, true, 'Not a column of numbers']]);
    assert.deepEqual(await boxes('column'), [[false, true, 'An X column'], [true, false, ''], [false, true, 'An X column'], [true, false, ''], [false, true, 'Not a column of numbers']]);
    assert.match(await h.evaluate(`document.querySelector('.data-plot-pick-hint').textContent`), /nearest X column to its left/);
    const status = () => h.evaluate(`document.querySelector('.data-plot-dialog .field-hint[aria-live]').textContent`);
    assert.equal(await status(), '2 traces from two.csv, 6 points from 4 rows.');
    // None: nothing to place, and it says what to do.
    await h.evaluate(`document.querySelector('.data-plot-y-none').click()`);
    assert.equal(await status(), 'Tick a Y column to plot.');
    assert.equal(await h.evaluate(`${button('.data-plot-dialog', 'Place')}.disabled`), true);
    await h.evaluate(`document.querySelector('.data-plot-y-all').click()`);
    await h.evaluate(`${button('.data-plot-dialog', 'Place')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const placed = await editor(`(() => { const box = [...editor.circuit.labels.values()].filter((l) => l.plot).at(-1); return box.plot.traces.map((t) => t.points); })()`);
    assert.deepEqual(placed, [[[0, 0], [1, 1], [2, 4], [3, 9]], [[0, 1], [2.5, -1]]]);
    await h.key('z', { ctrlKey: true });
  });

  test('a data file dropped on the drawing opens a new plot\'s dialog; dropped on a plot, adds to it', async () => {
    const drop = (x, y) => h.evaluate(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(['t,w\\n0,1\\n1,3\\n'], 'more.csv', { type: 'text/csv' }));
      document.getElementById('canvas').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: ${x}, clientY: ${y}, dataTransfer: files }));
    })()`);
    const { box } = await plot();
    const on = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${box.x + box.w / 2}, ${box.y + box.h / 2}))`);
    await drop(on.x, on.y);
    await h.until(`!!document.querySelector('.data-plot-dialog')`);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-dialog h2').textContent`), 'Add more.csv to the plot');
    await h.evaluate(`${button('.data-plot-dialog', 'Cancel')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const off = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${box.x - 2000}, ${box.y - 2000}))`);
    await drop(off.x, off.y);
    await h.until(`!!document.querySelector('.data-plot-dialog')`);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-dialog h2').textContent`), 'Data plot from more.csv');
    await h.evaluate(`${button('.data-plot-dialog', 'Cancel')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
  });

  test('several files: read the same way as the first, each trace named after its file; or one dialog each, added to the plot', async () => {
    const corner = (k) => ['time,v(out),v(in)', ...[0, 1, 2, 3].map((i) => `${i},${k * i * i},${-i}`)].join('\n');
    const pick = (names) => h.evaluate(`(() => {
      const click = HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click = function () {
        if (this.type !== 'file') return click.call(this);
        HTMLInputElement.prototype.click = click;
        if (!this.multiple) throw new Error('one file only');
        const files = new DataTransfer();
        for (const [name, text] of ${JSON.stringify(names.map((n, i) => [n, corner(i + 1)]))}) files.items.add(new File([text], name, { type: 'text/csv' }));
        this.files = files.files;
        this.dispatchEvent(new Event('change'));
      };
    })()`);
    const boxes = `${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.plot).length)`;
    const count = await h.evaluate(boxes);
    await pick(['tt.csv', 'ff.csv', 'ss.csv']);
    await h.evaluate(`document.getElementById('btn-data-plot').click()`);
    await h.until(`!!document.querySelector('.data-plot-dialog .plot-view svg path')`);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-dialog h2').textContent`), 'Data plot from tt.csv and 2 more files');
    const names = () => h.evaluate(`[...document.querySelectorAll('.data-plot-dialog .data-plot-traces input[aria-label="Trace name"]')].map((f) => f.value)`);
    // Two Y columns of each: named file: column.
    assert.deepEqual(await names(), ['tt: v(out)', 'tt: v(in)', 'ff: v(out)', 'ff: v(in)', 'ss: v(out)', 'ss: v(in)']);
    // One: named after the file.
    await h.evaluate(`(() => { const c = document.querySelector('.data-plot-dialog [data-column="2"]'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
    assert.deepEqual(await names(), ['tt', 'ff', 'ss']);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-dialog .field-hint[aria-live]').textContent`), '3 traces from 3 files, 12 points from 12 rows.');
    await h.evaluate(`${button('.data-plot-dialog', 'Place')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const placed = await editor(`(() => { const box = [...editor.circuit.labels.values()].filter((l) => l.plot).at(-1); return { file: box.plot.file, traces: box.plot.traces.map((t) => [t.label, t.points[2][1]]) }; })()`);
    assert.deepEqual(placed, { file: 'tt.csv, ff.csv, ss.csv', traces: [['tt', 4], ['ff', 8], ['ss', 12]] });
    assert.equal(await h.evaluate(boxes), count + 1);
    // Unticked: a dialog each, the second and third added to the plot the first placed.
    await pick(['tt.csv', 'ff.csv']);
    await h.evaluate(`document.getElementById('btn-data-plot').click()`);
    await h.until(`!!document.querySelector('.data-plot-dialog .data-plot-together input')`);
    await h.evaluate(`(() => { const box = document.querySelector('.data-plot-dialog .data-plot-together input'); box.checked = false; box.dispatchEvent(new Event('change')); })()`);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-dialog h2').textContent`), 'Data plot from tt.csv (1 of 2)');
    assert.deepEqual(await names(), ['v(out)', 'v(in)']);
    await h.evaluate(`${button('.data-plot-dialog', 'Place')}.click()`);
    await h.until(`document.querySelector('.data-plot-dialog h2')?.textContent === 'Add ff.csv to the plot (2 of 2)'`);
    await h.evaluate(`${button('.data-plot-dialog', 'Add to plot')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const second = await editor(`(() => { const box = [...editor.circuit.labels.values()].filter((l) => l.plot).at(-1); return { file: box.plot.file, traces: box.plot.traces.map((t) => t.label) }; })()`);
    assert.deepEqual(second, { file: 'tt.csv, ff.csv', traces: ['v(out)', 'v(in)', 'v(out)', 'v(in)'] });
    assert.equal(await h.evaluate(boxes), count + 2);
  });

  test('Plot settings… names, colors, and hides the traces an analysis draws in the rows the file\'s traces have, as one undo step', async () => {
    await h.open('step');
    await editor(`import('./data-plot-ui.js').then((ui) => ui.openPlotSettings([...editor.circuit.labels.values()].find((l) => l.plot)))`);
    await h.until(`document.querySelectorAll('.data-plot-dialog .data-plot-trace-row').length === 3`);
    // The same columns: the name field of each row starts at the same x.
    const lefts = await h.evaluate(`[...document.querySelectorAll('.data-plot-dialog .data-plot-trace-row input[type=text]')].map((i) => Math.round(i.getBoundingClientRect().left))`);
    assert.equal(new Set(lefts).size, 1, `${lefts}`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.data-plot-dialog .data-plot-trace-row input[type=text]')].map((i) => i.value)`), ['$y_{1}$', '$y_{2}$', 'measured']);
    await h.evaluate(`(() => {
      const rows = document.querySelectorAll('.data-plot-dialog .data-plot-trace-row');
      const name = rows[0].querySelector('input[type=text]');
      name.value = 'Out $v_o$';
      name.dispatchEvent(new Event('input'));
      rows[1].querySelector('.data-plot-trace-shown').click();
      rows[1].querySelector('.swatch').click();
    })()`);
    await h.until(`!!document.querySelector('.data-plot-swatches')`);
    await h.evaluate(`document.querySelector('.data-plot-swatches .swatch[data-value="purple"]').click()`);
    await h.evaluate(`${button('.data-plot-dialog', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.data-plot-dialog')`);
    const after = await plot();
    const purple = await h.evaluate(`import('/src/core/style.js').then((m) => m.COLOR_PALETTE.purple)`);
    assert.deepEqual(after.plot.traces.map((t) => [t.name, t.hidden, t.keepColor]), [['Out $v_o$', undefined, undefined], [undefined, true, true]]);
    assert.equal(after.plot.traces[1].color, purple);
    assert.deepEqual(after.legend, ['Out $v_o$', 'measured']);
    await h.key('z', { ctrlKey: true });
    const undone = await plot();
    assert.deepEqual(undone.plot.traces.map((t) => [t.name, t.hidden]), [[undefined, undefined], [undefined, undefined]]);
    assert.deepEqual(undone.legend, ['$y_{1}$', '$y_{2}$', 'measured']);
  });
});
