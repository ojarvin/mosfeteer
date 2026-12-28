/** The loop gain in the analysis window: typed where the loop breaks (a
 *  terminal, the net that closes it), with the drawing's points offered,
 *  derived into rows; a transistor alone says what to write. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { unityOta } from './fixtures.js';

describe('loop gain where the drawing says', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { ota: unityOta() }, width: 1500, height: 950 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const select = (id, text) => h.evaluate(`(() => { const s = document.getElementById(${JSON.stringify(id)}); const o = [...s.options].find((o) => o.textContent.startsWith(${JSON.stringify(text)})); s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const breakAt = (text) => h.evaluate(`(() => { const f = document.getElementById('analysis-loop-element'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const rows = () => h.evaluate(`document.getElementById('analysis-equation').textContent`);
  // The button itself: the rows above it re-render as each result lands.
  // Derive runs in a worker thread: the form is busy until it is done.
  const derive = async () => {
    await h.evaluate(`document.getElementById('analysis-submit').click()`);
    await h.until(`document.getElementById('analysis-form').getAttribute('aria-busy') !== 'true'`, 60000);
    await h.settle();
  };

  test('the field offers the opamps, gates, and named nets, and a terminal gives T', async () => {
    await h.open('ota');
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.click('#btn-analysis');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await select('analysis-input', 'VIN');
    await select('analysis-target', 'VOUT');
    const offered = await h.evaluate(`[...document.querySelectorAll('#analysis-loop-points option')].map((o) => o.value)`);
    for (const point of ['M1.g', 'M2.g', 'M3.g', 'M4.g', 'VIN', 'VOUT']) assert.ok(offered.includes(point), `${point} in ${offered}`);
    await breakAt('M2.g');
    await derive();
    await h.until(`/loop gain at M2\\.g/i.test(document.getElementById('analysis-equation').textContent)`, 60000);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.windows?.analysis?.loopElement)`), 'M2.g', 'kept with the design');
  });

  test('with a loop break, T alone goes on the graph; 1 g and 1 C under Values put the plots and corners in hertz', async () => {
    const snapshot = () => h.evaluate(`${h.module('bode-ui.js')}.then((m) => m.bodeSnapshot())`);
    assert.deepEqual((await snapshot()).traces.map((t) => t.key), ['loop']);
    // The voltage gain is a button away.
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.plots-window .bode-add button')].find((b) => b.textContent.trim() === 'Voltage gain')?.getAttribute('aria-pressed')`), 'false');
    const text = () => h.evaluate(`[...document.querySelectorAll('.plots-window .bode-plots-graph, .plots-window .bode-corners')].map((n) => n.textContent.replace(/\s+/g, ' ')).join(' | ')`);
    assert.match(await text(), /g\/C/);
    // The window's x view in g/C, to compare once in hertz.
    const before = (await snapshot()).xRanges[0];
    const unit = (key, value) => h.evaluate(`(() => { const f = document.querySelector('#analysis-values [data-unit="${key}"]'); f.value = ${JSON.stringify(value)}; f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    // One alone is not enough: marked, nothing changes.
    await unit('g', '100u');
    assert.equal(await h.evaluate(`document.querySelector('#analysis-values [data-unit="c"]').hasAttribute('aria-invalid')`), true);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.bode?.units || null)`), null);
    await unit('c', '1pF');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.bode?.units?.c === 1e-12)`);
    assert.deepEqual(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.bode.units)`), { g: 1e-4, c: 1e-12 });
    await h.until(`/\\(Hz\\)/.test([...document.querySelectorAll('.plots-window .bode-plots-graph')].map((n) => n.textContent).join(' '))`);
    assert.match(await text(), /fc≈[\d.]+[kMG]?Hz/);
    // Fitted as before, only read in hertz: the same span, × g/C / 2π (no empty decades at the ends).
    const k = 1e-4 / 1e-12 / (2 * Math.PI);
    const after = (await snapshot()).xRanges[0];
    assert.ok(after.every((f, i) => Math.abs(Math.log10(f) - Math.log10(before[i] * k)) < 1e-6), JSON.stringify({ before, after }));
    assert.doesNotMatch(await text(), /g\/C|ext/);
    // Emptied, back to g/C.
    await unit('g', '');
    await unit('c', '');
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.analysisValues.bode?.units)`);
    assert.match(await text(), /g\/C/);
  });

  test('a loop gain solved at numbers keeps the sliders of the values it was solved at', async () => {
    // Too large to keep its symbols (a budget of five operations): T solved
    // at the sliders' values, so they must still be there to set.
    const names = await h.evaluate(`(async () => {
      const base = document.querySelector('script[src="main.js"]').src;
      const [engine, adapter, bode, state] = await Promise.all(['../core/analysis/engine.js', '../core/analysis/report-adapter.js', 'bode-ui.js', 'editor-state.js'].map((path) => import(new URL(path, base).href)));
      const request = { input: 'VIN', output: 'VOUT', neglectBodyEffect: true, loopGain: { at: 'M2.g' }, loopGainOperations: 5 };
      const report = adapter.adaptCombinedReport(engine.analyzeSmallSignalV2(state.editor.circuit, request));
      if (!report.reports.loop?.numeric) return 'not numeric';
      // As Derive does: the loop in numbers too, for the curve to follow.
      report.loopNumericModel = engine.numericLoopGain(state.editor.circuit, request);
      bode.renderBode(report);
      return [...document.querySelectorAll('#analysis-values .bode-value')].map((row) => row.textContent.replace(/\\s+/g, ''));
    })()`);
    assert.notEqual(names, 'not numeric');
    for (const name of ['gm1', 'gm2', 'gm3', 'gm4', 'ro1', 'ro2', 'ro3', 'ro4']) assert.ok(names.some((row) => row.startsWith(name)), `${name} in ${names}`);
    assert.ok(!names.some((row) => row.startsWith('gmb')), 'the body effect left out has no slider');
    // The curve follows a slider: the crossover moves with g_m1.
    const notes = () => h.evaluate(`[...document.querySelectorAll('.plots-window li')].map((li) => li.textContent.replace(/\\s+/g, ' ')).join(' | ')`);
    const before = await notes();
    assert.match(before, /the curve follows the values/);
    assert.match(before, /phase margin/);
    await h.evaluate(`(() => { const row = [...document.querySelectorAll('#analysis-values .bode-value')].find((r) => r.textContent.replace(/\\s+/g, '').startsWith('gm1')); const input = row.querySelector('input[type=range]'); input.value = input.max; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(`[...document.querySelectorAll('.plots-window li')].map((li) => li.textContent.replace(/\\s+/g, ' ')).join(' | ') !== ${JSON.stringify(before)}`, 10000);
  });

  test('the net that closes the loop gives the same loop; a transistor alone says to name a terminal', async () => {
    const loopRows = (text) => text.slice(text.indexOf('Loop gain')).replace(/at \S+/g, '');
    const atTerminal = loopRows(await rows());
    await breakAt('VOUT');
    await derive();
    await h.until(`/loop gain at VOUT/i.test(document.getElementById('analysis-equation').textContent)`, 60000);
    assert.equal(loopRows(await rows()), atTerminal);
    await breakAt('M2');
    await derive();
    // The row is TeX text: its spaces are non-breaking.
    await h.until(`/M2 is a transistor: break the loop at one of its terminals, such as M2\\.g/.test(document.getElementById('analysis-equation').textContent.replace(/\\s+/g, ' '))`, 60000);
  });
});
