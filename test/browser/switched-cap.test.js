/** The analysis window's switched-capacitor mode in a browser: suggested
 *  for an SC drawing, its phases from the timing diagram, Derive and the
 *  readout phase, its plots, and a drawing with no clock. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, sleep, browserSkip } from './harness.js';
import { scIntegrator } from './fixtures.js';

describe('switched-capacitor analysis', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { integrator: scIntegrator(), unclocked: scIntegrator({ timing: false }), typed: scIntegrator(), renamed: { ...scIntegrator(), analysisValues: { sc: { input: '', output: '', readout: 'sample', values: {} } } } } });
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });
  // The analysis window's Annotate menu: open it, choose `label`.
  const annotate = async (label) => {
    await h.click('#analysis-annotate');
    await h.until(`[...document.querySelectorAll('#component-context-menu button')].some((b) => b.textContent.startsWith(${JSON.stringify(label)}) && !b.disabled)`);
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)})).click()`);
  };

  const text = (selector) => h.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`);
  const openWindow = async () => {
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden && !document.getElementById('analysis-switched-cap').hidden`);
  };

  test('an SC drawing opens the window in its mode, the phases from its timing diagram', async () => {
    await h.open('integrator');
    await openWindow();
    assert.equal(await text('#analysis-dialog-title'), 'Switched-capacitor analysis');
    assert.equal(await h.evaluate(`document.querySelector('.analysis-mode [data-mode="switched-cap"]').getAttribute('aria-pressed')`), 'true');
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.sc-phase-closed')].map((td) => td.textContent)`), ['S1, S3 closed', 'S2, S4 closed']);
  });

  test('looking at a design in this mode leaves it as it was: the next design opened is not made unsaved', async () => {
    await openWindow();
    await h.open('unclocked');
    await h.settle();
    assert.equal(await h.evaluate(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`), false);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc ?? null)`), null);
    await h.open('integrator');
  });

  test('Derive gives the integrator, read at the end of the last phase or of the one picked, and plots it', async () => {
    await openWindow();
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`!!document.querySelector('.sc-equation')`);
    // (C_S/C_F) / (1 - z^-1): no delay read at the end of φ2.
    assert.equal(await text('.sc-equation'), 'VOUTVIN=CSCF1−z−1');
    // Read at the end of φ1: a delay more.
    await h.evaluate(`(() => { const s = document.getElementById('sc-readout'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`document.querySelector('.sc-equation')?.textContent === 'VOUTVIN=CSCFz−11−z−1'`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc.readout)`), '$\\varphi_1$', 'the choice is the design\'s');
    // Each Derive's result on the Plots window's graph, as the Bode graph's.
    await h.until(`!document.querySelector('.plots-window')?.hidden && document.querySelectorAll('.sc-plots-view .plot-view path').length > 0`);
    assert.equal(await h.evaluate(`document.querySelectorAll('.sc-legend .signal-flow-legend-row').length`), 2, 'both readouts on the graph');
    // Magnitude over phase, the phase numbering their one axis.
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.sc-graph .plot-view')].map((p) => [p.classList.contains('bode-magnitude') ? 'magnitude' : 'phase', /°/.test(p.textContent), /𝑓\\/𝑓/.test(p.textContent)])`), [['magnitude', false, false], ['phase', true, true]]);
    // A capacitance is a Values row: a slider and a field. Its number moves
    // the plots, not the equation, and is the design's.
    assert.equal(await h.evaluate(`document.querySelectorAll('.sc-values .signal-flow-coefficient input[type="range"]').length`), 2);
    await h.evaluate(`(() => { const i = document.querySelector('.sc-values .signal-flow-coefficient-value[aria-label="CS: value"]'); i.value = '4'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc.values.CS === 4)`);
    assert.equal(await text('.sc-equation'), 'VOUTVIN=CSCFz−11−z−1');
    // The Bode graph's own actions: Annotate puts the graph on the
    // drawing, with phase (the default) the magnitude over the phase in one
    // plot on one frequency axis.
    const plots = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.kind === 'box' && l.plot).map((l) => [l.plot.quantity || 'magnitude', l.plot.panes?.length || 1]))`);
    const before = (await plots()).length;
    assert.equal(await h.evaluate(`document.querySelector('.sc-plots-view .bode-phase-toggle input').checked`), true);
    await h.evaluate(`document.querySelector('.sc-plots-view .bode-annotate-graph').click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.kind === 'box' && l.plot).length === ${before + 1})`);
    assert.deepEqual(await plots(), [['magnitude', 2]]);
    await h.key('z', { ctrlKey: true });
  });

  test('a port of any kind, or any net, can be the input or the output', async () => {
    await openWindow();
    const options = (id) => h.evaluate(`[...document.querySelectorAll('#${id} optgroup')].map((g) => g.label + ': ' + [...g.querySelectorAll('option')].map((o) => o.textContent).join(', '))`);
    const output = await options('sc-output');
    assert.match(output[0], /^Ports: VOUT/);
    assert.match(output[1], /^Nets: /);
    // The virtual-ground net as the output: an integrator's input node stays
    // at ground, so H is 0 there.
    const net = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.netOfTerminal({ comp: 'U1', term: 'im' }).id)`);
    await h.evaluate(`(() => { const s = document.getElementById('sc-output'); s.value = ${JSON.stringify(net)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`/=0$/.test(document.querySelector('.sc-equation')?.textContent || '')`);
    await h.evaluate(`(() => { const s = document.getElementById('sc-output'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  });

  test('a finite-gain op-amp: its gain in the equation, a Values row from 1 to 10^6 starting at 60 dB', async () => {
    await h.open('integrator');
    await openWindow();
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.components.get('U1').analysis.model = 'finite-gain'; })`);
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`/A1/.test(document.querySelector('.sc-equation')?.textContent || '')`);
    const row = await h.evaluate(`(() => { const r = document.querySelector('.sc-values .signal-flow-coefficient[data-name="A1"]'); const s = r.querySelector('input[type="range"]'); return { value: r.querySelector('.signal-flow-coefficient-value').value, min: s.min, max: s.max }; })()`);
    assert.equal(row.value, '1000');
    assert.equal(Number(row.min), 0);
    assert.ok(Number(row.max) > 0, JSON.stringify(row));
    assert.equal(await h.evaluate(`document.querySelector('.sc-values legend').textContent`), 'Values');
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.components.get('U1').analysis.model = undefined; })`);
  });

  test('the graph\'s legend names each trace by its ratio, not its whole equation', async () => {
    await h.open('integrator');
    await openWindow();
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`document.querySelectorAll('.sc-legend .signal-flow-legend-row').length > 0`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.sc-legend .signal-flow-legend-math')].map((m) => m.textContent)`), ['VOUTVIN']);
    // Held, a copy stays at the values of then, named by what differs since.
    await h.evaluate(`document.querySelector('.sc-legend .signal-flow-legend-hold').click()`);
    await h.until(`document.querySelectorAll('.sc-legend .signal-flow-legend-row').length === 2`);
    const held = `document.querySelectorAll('.sc-legend .signal-flow-legend-math')[1].textContent`;
    assert.match(await h.evaluate(held), /held/);
    const name = await h.evaluate(`document.querySelector('.sc-values .signal-flow-coefficient').dataset.name`);
    await h.evaluate(`(() => { const f = document.querySelector('.sc-values .signal-flow-coefficient .signal-flow-coefficient-value'); f.value = '3'; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(`!/held/.test(${held})`);
    assert.match(await h.evaluate(held), new RegExp(name.replace(/_/g, '')));
    // The Values are relative: plain numbers, no farads.
    assert.match(await h.evaluate(held), /= ?[\d.e-]+$/);
    // The live one names its value now for the same name.
    const live = `document.querySelectorAll('.sc-legend .signal-flow-legend-math')[0].textContent`;
    assert.match(await h.evaluate(live), /= ?3$/);
    // Saved with the design: another design opened and this one again, Derive brings it back.
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.windows.holds['switched-cap'].length)`), 1);
    await h.open('unclocked');
    await h.open('integrator');
    await openWindow();
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`document.querySelectorAll('.sc-legend .signal-flow-legend-row').length === 2`);
    assert.match(await h.evaluate(held), /^VOUTVIN/);
    assert.equal(await h.evaluate(`document.querySelectorAll('.sc-legend .signal-flow-legend-row')[1].querySelector('.signal-flow-legend-hold')`), null);
    await h.evaluate(`document.querySelectorAll('.sc-legend .signal-flow-legend-remove')[1].click()`);
    await h.until(`document.querySelectorAll('.sc-legend .signal-flow-legend-row').length === 1`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.windows.holds?.['switched-cap'] ?? null)`), null);
  });

  test('the input sampled every slot gives H(w), one slot a step, and says so; once a period, H(z)', async () => {
    await h.open('integrator');
    await openWindow();
    const sampling = (value) => h.evaluate(`(() => { const s = document.getElementById('sc-sampling'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('.sc-derive').click(); })()`);
    await sampling('slot');
    await h.until(`/w/.test(document.querySelector('.sc-equation')?.textContent || '')`);
    assert.match(await h.evaluate(`document.querySelector('.sc-results .field-hint').textContent`), /sampled at each slot/);
    await sampling('');
    await h.until(`!/w/.test(document.querySelector('.sc-equation')?.textContent || '') && /z/.test(document.querySelector('.sc-equation')?.textContent || '')`);
    assert.match(await h.evaluate(`document.querySelector('.sc-results .field-hint').textContent`), /one time each period/);
  });

  test('kT/C noise: off until asked, then a row per sampling, and the calculator\'s numbers, saved with the design', async () => {
    await h.open('integrator');
    await openWindow();
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`!!document.querySelector('.sc-equation')`);
    assert.equal(await h.evaluate(`!!document.querySelector('.sc-noise-result table')`), false, 'no noise unless asked');
    assert.equal(await h.evaluate(`document.querySelector('.sc-calc').hidden`), true);
    // Checking it works the noise out at once, and with each Derive after.
    await h.evaluate(`document.getElementById('sc-noise-on').click()`);
    await h.until(`!!document.querySelector('.sc-noise-result table')`, 10000);
    const rows = await h.evaluate(`[...document.querySelectorAll('.sc-noise-result tbody tr')].map((tr) => [tr.dataset.components || '', tr.firstChild.textContent])`);
    assert.deepEqual(rows, [['S1 S3 CS', 'S1, S3'], ['S2 S4 CS', 'S2, S4'], ['', 'Total']]);
    // The capacitors as the drawing names them, in math: C_S.
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.sc-noise-result tbody tr[data-components] td:first-of-type')].map((td) => [td.querySelector('msub')?.textContent ?? null, td.textContent])`), [['CS', 'CS'], ['CS', 'CS']]);
    // The calculator: 1 pF at 27 °C samples sqrt(kT/C) = 64.37 µV; two such.
    await h.until(`!!document.querySelector('.sc-calc-result table')`, 10000);
    const cells = () => h.evaluate(`[...document.querySelectorAll('.sc-calc-result tbody tr')].map((tr) => [...tr.querySelectorAll('.sc-noise-value')].map((td) => td.textContent).join(' | '))`);
    assert.deepEqual(await cells(), ['64.37 µV | 91.04 nV/√Hz', '64.37 µV | 91.04 nV/√Hz', '91.04 µV | 128.7 nV/√Hz']);
    // A value typed in applies on Enter, not while it is typed; the field
    // keeps its focus. It moves the numbers, and is the design's.
    const field = `document.querySelectorAll('.sc-calc-field')[1]`;
    await h.evaluate(`(() => { const i = ${field}; i.focus(); i.value = '4p'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await h.settle();
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc.calc.values.CS ?? null)`), null, 'not while typing');
    await h.evaluate(`${field}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    await h.until(`document.querySelector('.sc-calc-result tbody tr .sc-noise-value')?.textContent === '32.19 µV'`, 10000);
    assert.equal(await h.evaluate(`document.activeElement === ${field}`), true);
    assert.equal(await h.evaluate(`!!document.querySelector('.sc-equation')`), true, 'Enter in a field applies it, no Derive');
    const saved = await h.evaluate(`${h.module('editor-state.js')}.then((m) => JSON.stringify({ noise: m.editor.circuit.analysisValues.sc.noise, calc: m.editor.circuit.analysisValues.sc.calc }))`);
    assert.deepEqual(JSON.parse(saved), { noise: true, calc: { values: { CS: '4p' } } });
  });

  test('the equation and the noise are tables on the drawing, each rewritten in place when annotated again', async () => {
    const figures = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure).map((l) => ({ kind: l.figure.kind, source: l.figure.source, text: l.text, x: l.bbox().x, y: l.bbox().y })))`);
    await annotate('Equations');
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.figure?.kind === 'equations'))`);
    await annotate('kT/C noise table');
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.figure?.kind === 'noise'))`);
    const [equations, noise] = await figures();
    assert.equal(equations.source, 'switched-cap');
    assert.match(equations.text, /\\text\{Transfer function\} & /);
    assert.match(equations.text, /\\text\{kT\/C noise\} & /);
    // A Markdown table, as the notes' tables are.
    assert.match(noise.text, /^\| Switches +\| Capacitors +\| Phase +\| +RMS \| +Density \|\n\| :-+ \| :-+ \| :-+ \| -+: \| -+: \|/);
    // The capacitors as the drawing names them: C_{S}, not CS.
    assert.match(noise.text, /^\| S1, S3 +\| \$C_\{S\}\$ +\| /m);
    assert.match(noise.text, /^\| Total +\| +\| +\| +45\.52 µV \|/m);
    // Packed with the rest: clear of the circuit and of each other.
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure).every((l) => l.textMeasured()))`);
    await h.settle();
    const rects = await h.evaluate(`import(new URL('../core/figures.js', document.querySelector('script[src="main.js"]').src).href).then(async (f) => { const m = await ${h.module('editor-state.js')}; const c = m.editor.circuit; return [f.coreBounds(c), ...f.listFigures(c).map((g) => f.figureBounds(c, g))]; })`);
    const apart = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
    rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => assert.ok(apart(a, b), JSON.stringify({ a, b }))));
    // A new number, annotated again: the same table, rewritten.
    await h.evaluate(`(() => { const i = document.querySelectorAll('.sc-calc-field')[2]; i.value = '127'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(`document.querySelector('.sc-calc-result tbody tr .sc-noise-value')?.textContent !== '32.19 µV'`, 10000);
    await annotate('kT/C noise table');
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.figure?.kind === 'noise' && l.text.includes('127 °C')))`);
    assert.equal((await figures()).length, 2);
  });

  test('the calculator\'s capacitances go to the sizing table and come back from it', async () => {
    const part = (refdes) => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get(${JSON.stringify(refdes)}).value ?? null)`);
    assert.equal(await h.evaluate(`document.querySelector('.sc-calc-sizing').hidden`), false);
    await h.evaluate(`document.querySelector('.sc-calc-write').click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('CS').value === '4p')`);
    assert.equal(await part('CF'), '1p', 'an empty field is its default');
    // Still each part's own symbol: the equation reads the same.
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`document.querySelector('.sc-equation')?.textContent === 'VOUTVIN=CSCF1−z−1'`);
    // A value set in the sizing table comes back into the field.
    await h.evaluate(`window.__run('value CF 2.2pF')`);
    await h.evaluate(`document.querySelector('.sc-calc-read').click()`);
    await h.until(`document.querySelectorAll('.sc-calc-field')[0].value === '2.2p'`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc.calc.values.CF)`), '2.2p');
  });

  test('without a timing diagram or beats it says what is missing', async () => {
    await h.open('unclocked');
    await openWindow();
    assert.match(await text('.sc-phases'), /timing diagram/);
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`!!document.querySelector('.sc-error')`);
    assert.match(await text('.sc-error'), /Draw a timing diagram/);
  });
  test('plate parasitics: off until asked, then each plate node, the stray-insensitive integrator\'s all unaffected, saved with the design', async () => {
    await h.open('integrator');
    await openWindow();
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`!!document.querySelector('.sc-equation')`);
    assert.equal(await h.evaluate(`!!document.querySelector('.sc-stray-result table')`), false, 'none unless asked');
    await h.evaluate(`document.getElementById('sc-stray-on').click()`);
    await h.until(`!!document.querySelector('.sc-stray-result table')`, 10000);
    const effects = await h.evaluate(`[...document.querySelectorAll('.sc-stray-result tbody tr')].map((tr) => tr.lastChild.textContent)`);
    assert.equal(effects.length, 4);
    assert.ok(effects.every((effect) => effect === 'none'), JSON.stringify(effects));
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.analysisValues.sc.strays)`), true);
    await h.evaluate(`document.getElementById('sc-stray-on').click()`);
    await h.until(`!document.querySelector('.sc-stray-result table')`);
  });


  test('each typed value is one undo step, undo shows the value again, and the result stays current', async () => {
    await h.open('typed');
    await openWindow();
    await h.click('.sc-derive');
    await h.until(`!!document.querySelector('.sc-equation')`);
    const field = `document.querySelector('.sc-values .signal-flow-coefficient-value[aria-label="CS: value"]')`;
    // A value typed: the press opens the adjustment, the change closes it.
    // The next frame comes late, as on a busy page.
    const typed = async (text) => {
      await h.evaluate(`(() => { const frame = window.requestAnimationFrame; window.requestAnimationFrame = (run) => setTimeout(() => frame(run), 60); setTimeout(() => { window.requestAnimationFrame = frame; }, 30); const f = ${field}; f.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); f.value = '${text}'; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await sleep(150);
      await h.settle();
    };
    await typed('4');
    await typed('7');
    await h.key('u');
    await h.settle();
    assert.equal(await h.evaluate(`${field}.value`), '4');
    await h.key('u');
    await h.settle();
    assert.equal(await h.evaluate(`${field}.value`), '1');
    const stale = async () => {
      await h.click('#analysis-cancel');
      await openWindow();
      return h.evaluate(`!document.querySelector('.sc-stale').hidden`);
    };
    assert.equal(await stale(), false, 'a value changes no equation');
    await annotate('Equations');
    await h.until(`window.__circuit().labels.some((l) => l.figure?.kind === 'equations')`);
    assert.equal(await stale(), false, 'a table changes no equation');
    // The phases are part of what the analysis reads.
    await h.evaluate(`window.__run('timing 1=100 2=010')`);
    assert.equal(await stale(), true, 'other phases can change it');
  });

  test('a phase renamed after it was picked: the form still shows the pick that Derive uses', async () => {
    await h.open('renamed');
    await openWindow();
    const readout = () => h.evaluate(`(() => { const s = document.getElementById('sc-readout'); return s.selectedOptions[0].textContent; })()`);
    await h.click('.sc-derive');
    await h.until(`!!document.querySelector('.sc-error')`);
    assert.match(await text('.sc-error'), /no state "sample"/);
    assert.equal(await readout(), 'end of sample');
    // The last phase is a change from it, so it can be picked again.
    await h.evaluate(`(() => { const s = document.getElementById('sc-readout'); s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.click('.sc-derive');
    await h.until(`!!document.querySelector('.sc-equation')`);
  });

  test('the noise numbers are of the result shown, not of a port picked after it', async () => {
    await h.open('typed');
    await openWindow();
    await h.click('#sc-noise-on');
    await h.click('.sc-derive');
    await h.until(`!!document.querySelector('.sc-calc-result .sc-noise-total')`);
    const total = await text('.sc-calc-result .sc-noise-total');
    await h.evaluate(`(() => { const s = document.getElementById('sc-output'); s.value = [...s.options].find((o) => /unnamed/.test(o.textContent)).value; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.evaluate(`(() => { const f = document.querySelector('.sc-calc-field[aria-label="T"]'); f.value = '27.0'; f.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.settle();
    assert.equal(await text('.sc-calc-result .sc-noise-total'), total);
  });
});
