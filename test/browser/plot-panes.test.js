/** Subplots in a browser: a trace dragged by its handle to below the plot
 *  in Plot settings gets a pane of its own; Share x numbers the x axis
 *  only under the lowest pane; Apply puts the panes on the drawing, one
 *  undo step. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { start, browserSkip } from './harness.js';

const CSV = 't,clk,out\n0,0,0\n1,1,0.5\n2,0,0.9\n3,1,1.2\n4,0,1.3\n';

function design() {
  const circuit = new Circuit();
  runCommand(circuit, 'annotation dataplot runs.csv', { readDataFile: () => CSV });
  return circuit.toJSON();
}

/** An analysis plot of two curves and nothing from files. */
function responseDesign() {
  const circuit = new Circuit();
  const points = (db) => [1e-4, 1e-3, 1e-2, 1e-1].map((f, i) => ({ f, db: db + 10 * i }));
  circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 800, y: 480 }, style: { blackTraces: true }, plot: { kind: 'response', axis: 'normalized', range: { low: -4, high: -1 }, traces: [
    { label: 'NTF', color: '#3b74e0', points: points(-80) },
    { label: 'STF', color: '#d03030', points: points(0) },
  ] } });
  return circuit.toJSON();
}

describe('plot panes', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { panes: design(), response: responseDesign() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const plot = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const box = [...m.editor.circuit.labels.values()].find((l) => l.plot); return { panes: box.plot.panes || null, share: box.plot.share || null, legend: m.editor.circuit.plotLegend(box).map((l) => l.text) }; })`);
  const button = (scope, text) => `[...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;

  test('a trace dragged below the plot gets a pane of its own; Share x numbers x under the lowest; Apply is one undo step', async () => {
    await h.open('panes');
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    await h.until(`!!document.querySelector('.plot-settings-window .plot-view svg path')`);
    // The settings scroll: with larger fonts the grip and the plot do not both show.
    // Each one is scrolled into view before the pointer goes to it.
    const at = (selector) => h.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
    const grip = await at('.plot-settings-window .data-plot-traces .data-plot-trace:nth-child(2) .data-plot-trace-grip');
    // Drag the second trace's handle to the bottom edge of the plot.
    await h.mouse('mousePressed', grip.x + grip.w / 2, grip.y + grip.h / 2);
    const pane = await at('.plot-settings-window .plot-pane-grid .plot-view');
    await h.mouse('mouseMoved', pane.x + pane.w / 2, pane.y + pane.h / 2, { buttons: 1 });
    await h.mouse('mouseMoved', pane.x + pane.w / 2, pane.y + pane.h - 8, { buttons: 1 });
    assert.equal(await h.evaluate(`document.querySelector('.plot-pane-drop:not([hidden])')?.dataset.side`), 'below');
    await h.mouse('mouseReleased', pane.x + pane.w / 2, pane.y + pane.h - 8);
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    assert.equal(await h.evaluate(`document.querySelector('.plot-pane-drop').hidden`), true);
    // Two rows of axis fields, Share shown.
    assert.equal(await h.evaluate(`document.querySelectorAll('.plot-settings-window [data-axis-label="y"]').length`), 2);
    const numbers = () => h.evaluate(`[...document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view')].map((v) => v.querySelectorAll('.role-number').length)`);
    const loose = await numbers();
    await h.evaluate(`(() => { const box = document.querySelector('.plot-settings-window [data-share="x"]'); box.checked = true; box.dispatchEvent(new Event('change')); })()`);
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view')[0]?.querySelectorAll('.role-number').length < ${loose[0]}`);
    await h.evaluate(`${button('.plot-settings-window', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    const after = await plot();
    assert.deepEqual(after.panes.map(({ row, col, traces }) => [row, col, traces]), [[0, 0, undefined], [1, 0, [1]]]);
    assert.deepEqual(after.share, { x: true });
    assert.deepEqual(after.legend, ['clk', 'out']);
    // Measured, the second row's entry starts level with its row, not under clk.
    const rowTop = `Promise.all([${h.module('editor-state.js')}, ${h.module('../core/plot-figure.js')}, ${h.module('../core/render.js')}]).then(([s, f, r]) => {
      const box = [...s.editor.circuit.labels.values()].find((l) => l.plot);
      const frame = box.bbox();
      const tops = f.paneRowTops(box.plot, { height: frame.h, fontSize: r.plotFontSize(box.plot, frame.h) });
      const [clk, out] = s.editor.circuit.plotLegend(box).map((l) => l.bbox());
      return out.w > 0 && Math.abs(out.y - (clk.y + tops[1] - tops[0])) < 40 && out.y > clk.y + clk.h;
    })`;
    await h.until(rowTop);
    await h.key('z', { ctrlKey: true });
    assert.deepEqual(await plot(), { panes: null, share: null, legend: ['clk', 'out'] });
  });

  test('an analysis plot\'s curve, picked, moves by Alt+arrows again and again, the focus kept on its row', async () => {
    await h.open('response');
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    await h.until(`!!document.querySelector('.plot-settings-window .data-plot-curve')`);
    await h.evaluate(`(() => { const row = document.querySelectorAll('.plot-settings-window .data-plot-curve')[1]; row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); row.focus(); })()`);
    const alt = (key) => h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, altKey: true, bubbles: true, cancelable: true }))`);
    const focus = () => h.evaluate(`(() => { const a = document.activeElement; return [!!a.closest('.plot-settings-window'), [...document.querySelectorAll('.plot-settings-window .data-plot-curve')].findIndex((r) => r.contains(a))]; })()`);
    const panes = () => h.evaluate(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length`);
    await alt('ArrowRight');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    assert.deepEqual(await focus(), [true, 1]);
    await alt('ArrowLeft');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 1`);
    assert.deepEqual(await focus(), [true, 1]);
    await alt('ArrowDown');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    assert.deepEqual(await focus(), [true, 1]);
    assert.equal(await panes(), 2);
    await h.evaluate(`[...document.querySelectorAll('.plot-settings-window button')].find((b) => b.textContent.trim() === 'Cancel').click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    await h.open('panes');
  });

  test('an analysis plot has a scale for each axis in its settings, for each subplot too; Apply keeps them', async () => {
    await h.open('response');
    const settle = () => h.settle();
    const openIt = () => h.evaluate(`${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`);
    const scales = () => h.evaluate(`[...document.querySelectorAll('.plot-settings-window [data-axis-scale]')].map((s) => s.dataset.axisScale + ':' + s.value)`);
    const choose = (n, value) => h.evaluate(`(() => { const s = document.querySelectorAll('.plot-settings-window [data-axis-scale]')[${n}]; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    const leftOut = () => h.evaluate(`document.querySelector('.data-plot-left-out').checkVisibility()`);
    const kept = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const { plot } = [...m.editor.circuit.labels.values()].find((l) => l.plot); return [plot.xScale || null, plot.yScale || null, plot.panes?.[1]?.yScale || null]; })`);
    await openIt();
    await h.until(`!!document.querySelector('.plot-settings-window .plot-view svg path')`);
    assert.deepEqual(await scales(), ['x:log', 'y:linear']);
    assert.equal(await h.evaluate(`document.querySelectorAll('.plot-settings-window [data-axis-label]').length`), 0);
    assert.equal(await leftOut(), false);
    await choose(0, 'linear');
    await choose(1, 'log');
    await settle();
    assert.equal(await leftOut(), true, 'the values below 0 dB are not shown');
    await h.evaluate(`${button('.plot-settings-window', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    assert.deepEqual(await kept(), ['linear', 'log', null]);
    // A subplot has its own.
    await openIt();
    await h.until(`!!document.querySelector('.plot-settings-window .data-plot-curve')`);
    assert.deepEqual(await scales(), ['x:linear', 'y:log']);
    await h.evaluate(`(() => { const row = document.querySelectorAll('.plot-settings-window .data-plot-curve')[1]; row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true })); })()`);
    await h.until(`document.querySelectorAll('.plot-settings-window [data-axis-scale]').length === 4`);
    await choose(1, 'linear');
    assert.deepEqual(await scales(), ['x:linear', 'y:linear', 'x:linear', 'y:log']);
    await h.evaluate(`${button('.plot-settings-window', 'Apply')}.click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    assert.deepEqual(await kept(), ['linear', null, 'log']);
    await h.open('panes');
  });

  test('a legend not yet measured follows its plot when the plot moves first (Arrange), rather than going back', async () => {
    await h.open('panes');
    const id = await h.evaluate(`Promise.all([${h.module('main.js')}, ${h.module('editor-state.js')}, import(new URL('../core/data-plot.js', document.querySelector('script[src="main.js"]').src).href)]).then(([m, s, d]) => {
      const plot = [...s.editor.circuit.labels.values()].find((l) => l.plot).plot;
      let placed;
      m.commit(() => { placed = d.placeDataPlot(s.editor.circuit, plot, { at: { x: 0, y: 1600 } }); });
      const legend = s.editor.circuit.plotLegend(placed.box);
      // Waiting for the browser to measure them, as a new plot's legend does.
      m.alignLabelColumn(legend.map((l) => l.id), { left: Math.min(...legend.map((l) => l.bbox().x)), top: Math.min(...legend.map((l) => l.bbox().y)) });
      // Moved before they are measured.
      m.commit(() => placed.box.moveTo(placed.box.anchor.x - 1200, placed.box.anchor.y));
      m.render();
      return placed.box.id;
    })`);
    const where = `${h.module('editor-state.js')}.then((s) => { const box = s.editor.circuit.labels.get(${JSON.stringify(id)}); const legend = s.editor.circuit.plotLegend(box); return { measured: legend.every((l) => l.textMeasured()), right: box.bbox().x + box.bbox().w, left: Math.min(...legend.map((l) => l.bbox().x)) }; })`;
    await h.until(`${where}.then((w) => w.measured)`);
    await h.settle();
    const { right, left } = await h.evaluate(where);
    assert.ok(left >= right - 1 && left < right + 400, `legend at ${left}, the plot ends at ${right}`);
  });

  test('More → Waveform plot places an expression\'s plot; Add expression samples it as stems; a picked trace moves by Alt+arrows', async () => {
    const boxes = `${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.plot).length)`;
    const count = await h.evaluate(boxes);
    await h.evaluate(`document.getElementById('btn-waveform-plot').click()`);
    await h.until(`!!document.querySelector('.plot-settings-window .data-plot-expr-text')`);
    assert.equal(await h.evaluate(boxes), count + 1);
    assert.equal(await h.evaluate(`document.querySelector('.plot-settings-window .data-plot-expr-text').value`), 'sin(2pi x)');
    await h.evaluate(`[...document.querySelectorAll('.plot-settings-window button')].find((b) => b.textContent.trim() === 'Add expression').click()`);
    await h.until(`document.querySelectorAll('.plot-settings-window .data-plot-expr').length === 2`);
    // The new one sampled every 0.125: drawn as stems.
    await h.evaluate(`(() => {
      const group = document.querySelectorAll('.plot-settings-window .data-plot-trace-group')[1];
      const every = group.querySelector('[aria-label="Sample period"]');
      every.value = '0.125';
      every.dispatchEvent(new Event('change'));
      const draw = group.querySelector('.data-plot-trace-draw');
      draw.value = 'stems';
      draw.dispatchEvent(new Event('change'));
    })()`);
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-view .role-dot').length === 17`);
    // A typo says why, and draws nothing new.
    await h.evaluate(`(() => { const f = document.querySelectorAll('.plot-settings-window .data-plot-expr-text')[1]; f.value = 'sin(2pi y)'; f.dispatchEvent(new Event('change')); })()`);
    assert.match(await h.evaluate(`document.querySelectorAll('.plot-settings-window .data-plot-expr-status')[1].textContent`), /write it in x/);
    // Picked (its name field clicked), Alt+Down gives it a subplot below;
    // each row numbers its subplot, and the field keeps the focus for the next key.
    await h.evaluate(`(() => { const field = document.querySelectorAll('.plot-settings-window .data-plot-trace-group input[aria-label="Trace name"]')[1]; field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); field.focus(); })()`);
    const alt = (key) => h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, altKey: true, bubbles: true, cancelable: true }))`);
    const focused = () => h.evaluate(`(() => { const a = document.activeElement; const groups = [...document.querySelectorAll('.plot-settings-window .data-plot-trace-group')]; return [groups.findIndex((g) => g.contains(a)), a.getAttribute('aria-label')]; })()`);
    await alt('ArrowDown');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.plot-settings-window .data-plot-trace-pane')].map((b) => b.textContent)`), ['1', '2']);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.plot-settings-window .plot-pane-number')].map((b) => b.textContent)`), ['1', '2']);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view')].findIndex((v) => v.classList.contains('plot-pane-lit'))`), 1);
    assert.deepEqual(await focused(), [1, 'Trace name']);
    // Alt+Up: back into the subplot above, the one below gone; Alt+Right, a column.
    await alt('ArrowUp');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 1`);
    await alt('ArrowRight');
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    assert.deepEqual(await focused(), [1, 'Trace name']);
    // Escape lets go of the trace, and leaves the window open; a click away does too.
    const esc = () => h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await esc();
    assert.equal(await h.evaluate(`!!document.querySelector('.plot-settings-window') && !document.querySelector('.plot-settings-window .plot-pane-lit, .plot-settings-window .picked')`), true);
    await h.evaluate(`document.querySelectorAll('.plot-settings-window .data-plot-trace-group')[1].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    assert.equal(await h.evaluate(`!!document.querySelector('.plot-settings-window .plot-pane-lit')`), true);
    await h.evaluate(`document.querySelector('.plot-settings-window .data-plot-marker-bar').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    assert.equal(await h.evaluate(`!!document.querySelector('.plot-settings-window .plot-pane-lit')`), false);
    await h.evaluate(`[...document.querySelectorAll('.plot-settings-window button')].find((b) => b.textContent.trim() === 'Apply').click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    const placed = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const box = [...m.editor.circuit.labels.values()].filter((l) => l.plot).at(-1); return { traces: box.plot.traces.map((t) => [t.draw || 'line', t.expr.every || null, t.points.length]), panes: box.plot.panes.map(({ row, col }) => [row, col]) }; })`);
    assert.deepEqual(placed, { traces: [['line', null, 400], ['stems', 0.125, 17]], panes: [[0, 0], [0, 1]] });
  });

  test('a subplot\'s axis names stick; a trace taken off its own subplot takes its axis row along; a subplot\'s number dragged onto another swaps them', async () => {
    await h.open('panes');
    const settings = `${h.module('editor-state.js')}.then((s) => ${h.module('data-plot-ui.js')}.then((m) => m.openPlotSettings([...s.editor.circuit.labels.values()].find((l) => l.plot))))`;
    await h.evaluate(settings);
    await h.until(`!!document.querySelector('.plot-settings-window .plot-view svg path')`);
    // The second trace into a subplot below.
    await h.evaluate(`(() => { const row = document.querySelectorAll('.plot-settings-window .data-plot-traces .data-plot-trace')[1]; row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, bubbles: true, cancelable: true })); })()`);
    await h.until(`document.querySelectorAll('.plot-settings-window [data-axis-label="y"]').length === 2`);
    // Subplot 2's y named, twice (each edit draws the panes anew).
    for (const text of ['Out', 'Out (V)']) await h.evaluate(`(() => { const f = document.querySelector('.plot-settings-window [data-axis-label="y"][data-pane="1"]'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input')); })()`);
    // Pane 2's number dropped on pane 1: they swap, each with its traces and names.
    const at = (selector, k) => h.evaluate(`(() => { const r = document.querySelectorAll(${JSON.stringify(selector)})[${k}].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const number = await at('.plot-settings-window .plot-pane-number', 1);
    const first = await at('.plot-settings-window .plot-pane-grid .plot-view', 0);
    await h.mouse('mousePressed', number.x, number.y);
    await h.mouse('mouseMoved', first.x, first.y, { buttons: 1 });
    assert.equal(await h.evaluate(`!document.querySelector('.plot-settings-window .plot-pane-drop').hidden`), true);
    await h.mouse('mouseReleased', first.x, first.y);
    await h.until(`document.querySelector('.plot-settings-window [data-axis-label="y"][data-pane="0"]').value === 'Out (V)'`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.plot-settings-window .data-plot-trace-pane')].map((b) => b.textContent)`), ['2', '1']);
    // Alt+Shift+Down swaps them back, from the picked trace.
    await h.evaluate(`(() => { const row = document.querySelectorAll('.plot-settings-window .data-plot-traces .data-plot-trace')[1]; row.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); row.focus(); row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, shiftKey: true, bubbles: true, cancelable: true })); })()`);
    await h.until(`document.querySelector('.plot-settings-window [data-axis-label="y"][data-pane="1"]').value === 'Out (V)'`);
    await h.evaluate(`[...document.querySelectorAll('.plot-settings-window button')].find((b) => b.textContent.trim() === 'Apply').click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
    const after = await plot();
    assert.deepEqual(after.panes.map(({ row, col, traces, y }) => [row, col, traces, y?.label]), [[0, 0, undefined, undefined], [1, 0, [1], 'Out (V)']]);
    // The trace in subplot 2 taken off: one plot, one row of axis fields again.
    await h.evaluate(settings);
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 2`);
    await h.evaluate(`document.querySelectorAll('.plot-settings-window .data-plot-traces .data-plot-trace-remove')[1].click()`);
    await h.until(`document.querySelectorAll('.plot-settings-window .plot-pane-grid .plot-view').length === 1`);
    assert.equal(await h.evaluate(`document.querySelectorAll('.plot-settings-window [data-axis-label="y"]').length`), 1);
    assert.equal(await h.evaluate(`!!document.querySelector('.plot-settings-window .data-plot-pane-axes')`), false);
    await h.evaluate(`[...document.querySelectorAll('.plot-settings-window button')].find((b) => b.textContent.trim() === 'Cancel').click()`);
    await h.until(`!document.querySelector('.plot-settings-window')`);
  });
});
