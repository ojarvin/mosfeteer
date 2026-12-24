/**
 * The signal-flow windows on continuous-time diagrams, in a browser: a
 * filter with no sampler in hertz, and a modulator past its sample rate.
 */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { biquad, continuousModulator } from './fixtures.js';

describe('signal-flow analysis of continuous-time diagrams', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { biquad: biquad(), modulator: continuousModulator() }, width: 1500, height: 950 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const press = (group, name) => h.evaluate(`[...document.querySelectorAll('.plots-window ${group} button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`);
  const tab = (name) => press('.signal-flow-view', name);
  const type = (selector, text) => h.evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const results = () => h.evaluate(`document.querySelector('.signal-flow-results').textContent`);
  const derive = async (name) => {
    if (name) await h.open(name);
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await h.click('.signal-flow-derive');
    await h.until(`!document.querySelector('.signal-flow-derive').classList.contains('is-busy')`);
    await h.settle();
  };

  test('a filter reads in hertz: its pole pair, its axis, its band, and its simulations', async () => {
    await derive('biquad');
    assert.match(await results(), /stable at Re s < 0.*Pole pairs\s*f₀ = 1 MHz \(ω₀ = 6283000\), Q = 2.*Noise bandwidth\s*3\.142 MHz/s);
    await press('.signal-flow-axis', 'Hz');
    await h.settle();
    assert.match(await results(), /Pole pairs\s*f₀ = 1 MHz \(ω₀ = 6283000\), Q = 2/);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((s) => s.editor.circuit.analysisValues.sAxis)`), 'hertz');
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.signal-flow-band .control-unit')].map((u) => u.textContent)`), ['Hz', 'Hz']);
    await type('.signal-flow-band-field[data-key="bw"]', '2M');
    assert.equal(await h.evaluate(`document.querySelector('.signal-flow-band-field[data-key="bw"]').value`), '2M');
    assert.match(await results(), /Noise bandwidth\s*3\.142 MHz/);
    await tab('Time');
    // A blank frequency is the band's middle: 1 MHz, where the gain is Q.
    await h.until(`/1 MHz/.test(document.querySelector('.time-status')?.textContent || '')`, 10000);
    assert.equal(await h.evaluate(`document.querySelector('.plots-window .signal-flow-time .control-pair [data-frequency]').closest('.control-pair').querySelector('.control-unit').textContent`), 'Hz');
    assert.match(await h.evaluate(`document.querySelector('.plots-window .signal-flow-time').textContent`), /𝑡 \(𝑠/u);
    await tab('Spectrum');
    await h.until(`/1 MHz/.test(document.querySelector('.time-status')?.textContent || '') && /dBFS/.test(document.querySelector('.plots-window .signal-flow-time').textContent)`, 10000);
    // A negative Q grows, and the result says so as in z.
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => { s.editor.circuit.analysisValues.coefficients.Q = -2; })`);
    await h.click('.signal-flow-derive');
    await h.until(`/in the right half-plane/.test(document.querySelector('.signal-flow-results').textContent)`, 10000);
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => { s.editor.circuit.analysisValues.coefficients.Q = 2; })`);
    await tab('Swing');
    await h.click('.plots-window .signal-flow-swing-run');
    await h.until(`/1 MHz/.test(document.querySelector('.plots-window .signal-flow-swing').textContent)`, 15000);
  });

  test('the circuit limits clip an integrator and move the clock\'s edges, and one can be a coefficient', async () => {
    await derive('modulator');
    const labels = () => h.evaluate(`[...document.querySelectorAll('.signal-flow-limits .control-pair label')].map((l) => l.textContent)`);
    assert.deepEqual(await labels(), ['Clock jitter', 'H1 clips at', 'H2 clips at']);
    const limits = () => h.evaluate(`${h.module('editor-state.js')}.then((s) => s.editor.circuit.analysisValues.flow.limits)`);
    const field = (n) => `.signal-flow-limits .control-pair:nth-child(${n}) input`;
    await type(field(2), 'fast car');
    assert.equal(await h.evaluate(`document.querySelector(${JSON.stringify(field(2))}).classList.contains('invalid')`), true);
    await type(field(2), '0.5');
    await type(field(1), 'sigma_j');
    assert.deepEqual(await limits(), { jitter: 'sigma_j', outputs: { H1: '0.5' } });
    // The name has a slider, set as any other.
    await h.until(`[...document.querySelectorAll('.signal-flow-coefficient-rows input')].some((i) => /sigma_j/.test(i.getAttribute('aria-label') || i.title || ''))`);
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => { s.editor.circuit.analysisValues.coefficients.sigma_j = 0.001; })`);
    await tab('Swing');
    await h.click('.plots-window .signal-flow-swing-run');
    await h.until(`!!document.querySelector('.plots-window .signal-flow-swing .net-picker')`, 20000);
    // Empty again: no limits are saved.
    await type(field(1), '');
    await type(field(2), '');
    assert.equal(await limits(), undefined);
  });

  test('a modulator shows its alias rejection, its response past the sample rate, and no peak SQNR when it is unstable', async () => {
    await derive('modulator');
    assert.match(await results(), /Noise gain\s*6 \(7\.8 dB\)/);
    assert.match(await results(), /Alias rejection in band\s*7\d\.\d dB/);
    assert.match(await results(), /Peak SQNR in band\s*\d+\.\d dB/);
    await tab('Magnitude');
    const decades = () => h.evaluate(`[...document.querySelectorAll('.plots-window .signal-flow-graph svg')].map((s) => s.textContent).join(' ')`);
    assert.doesNotMatch(await decades(), /10−1100/, 'the axis stops under 1');
    await press('.signal-flow-past', 'Past fₛ');
    await h.settle();
    assert.match(await decades(), /10−1100/, 'the axis goes past 1');
    assert.equal(await h.evaluate(`document.querySelector('.plots-window .signal-flow-past button').getAttribute('aria-pressed')`), 'true');
    // Half a period more delay: the loop is not stable.
    await h.evaluate(`${h.module('editor-state.js')}.then((s) => { s.editor.circuit.analysisValues.coefficients.T_d = 0.5; })`);
    await h.click('.signal-flow-derive');
    await h.until(`/none: the loop is unstable/.test(document.querySelector('.signal-flow-results').textContent)`, 10000);
  });

  test('a modulator derived again at other numbers keeps one trace for each result, and its held trace comes back after a reload', async () => {
    await derive('modulator');
    await tab('Magnitude');
    const legend = () => h.evaluate(`[...document.querySelectorAll('.plots-window .signal-flow-legend-row .signal-flow-legend-math')].map((m) => m.textContent.replace(/\\s+/g, ' ').trim())`);
    const again = async (name, value) => {
      await type(`.signal-flow-coefficient[data-name="${name}"] .signal-flow-coefficient-value`, value);
      await derive();
    };
    const first = await legend();
    await again('k_2', '1.6');
    assert.deepEqual(await legend(), first, 'the sliders move the traces: a second Derive adds none');
    await h.evaluate(`document.querySelector('.plots-window .signal-flow-legend-hold').click()`);
    await again('k_2', '1.4');
    assert.equal((await legend()).length, first.length + 1);
    // The same design read from its file: the held copy joins its live one.
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => window.__load(m.editor.circuit.toJSON()))`);
    await h.settle();
    await derive();
    const back = await legend();
    assert.equal(back.length, first.length + 1, JSON.stringify(back));
    assert.match(back.join(' | '), /k_?2 ?= ?1\.6/);
    // Another coefficient with the same number is another function.
    await h.evaluate(`window.__run('value K1 k_3')`);
    await derive();
    assert.equal((await legend()).length, 2 * first.length + 1);
  });

  test('a sweep and a swing keep the name of the output they ran at when another output is picked', async () => {
    await derive('modulator');
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.windows.sweep = { name: 'k_1', points: 2, samples: 4096, measures: [] }; })`);
    await tab('Swing');
    await h.click('.plots-window .signal-flow-swing-run');
    await h.until(`/^Full scale/.test(document.querySelector('.plots-window .signal-flow-swing-status').textContent)`, 20000);
    const tone = () => h.evaluate(`[...document.querySelectorAll('.plots-window .signal-flow-swing .net-pick')].map((p) => p.textContent).filter((t) => /tone/.test(t))`);
    const named = await tone();
    await tab('Sweep');
    await h.click('.plots-window .sweep-run');
    await h.until(`/^2 points/.test(document.querySelector('.plots-window .sweep-status').textContent)`, 30000);
    const drawn = () => h.evaluate(`document.querySelector('.plots-window .sweep-plot').textContent`);
    assert.match(await drawn(), /SNDR/);
    await h.evaluate(`(() => { const s = document.getElementById('signal-flow-output'); s.value = [...s.options].find((o) => o.value !== s.value).value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await derive();
    // The output picked now was not measured: its name is on no old curve.
    assert.doesNotMatch(await drawn(), /SNDR/);
    assert.match(await h.evaluate(`document.querySelector('.plots-window .sweep-status').textContent`), /Sweep again/);
    await tab('Swing');
    await h.evaluate(`document.querySelector('.plots-window .signal-flow-swing .net-pick input').click()`);
    assert.deepEqual(await tone(), named);
  });

  test('Update plot waits for the spectrum of the numbers now', async () => {
    await derive('modulator');
    await tab('Magnitude');
    await h.evaluate(`(() => { const c = document.querySelector('.plots-window .signal-flow-spectrum-toggle input'); if (!c.checked) c.click(); })()`);
    await h.until(`!!document.querySelector('.plots-window .signal-flow-legend-spectrum')`, 20000);
    await h.evaluate(`[...document.querySelectorAll('.plots-window .signal-flow-graph .signal-flow-graph-actions button')].find((b) => b.textContent === 'Annotate').click()`);
    const spectrum = () => h.evaluate(`JSON.stringify(window.__circuit().labels.find((l) => l.plot?.kind === 'response').plot.traces.find((t) => t.background).points)`);
    const old = await spectrum();
    await type('.signal-flow-coefficient[data-name="k_2"] .signal-flow-coefficient-value', '1.4');
    await h.evaluate(`Promise.all([${h.module('signal-flow-ui.js')}, ${h.module('editor-state.js')}]).then(([m, s]) => m.updatePlot([...s.editor.circuit.labels.values()].find((l) => l.plot)))`);
    const updated = await spectrum();
    assert.notEqual(updated, old);
    await h.evaluate(`Promise.all([${h.module('signal-flow-ui.js')}, ${h.module('editor-state.js')}]).then(([m, s]) => m.updatePlot([...s.editor.circuit.labels.values()].find((l) => l.plot)))`);
    assert.equal(await spectrum(), updated);
  });
});
