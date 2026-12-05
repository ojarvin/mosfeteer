/** Tables on the drawing in a browser: a math table's cells share their
 *  row's baseline, so headings with and without descenders line up. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { partsTableLayout } from '../../src/core/parts-table.js';
import { texTableMarkdown } from '../../src/core/tabular.js';

/** A kT/C noise table as the calculator annotates it. */
/** A parts table and an equations figure beside two parts. */
function annotated() {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'size M1 2u/180n', 'add resistor R1 --at 400 0', 'value R1 10k', 'partstable']) runCommand(circuit, line);
  circuit.addLabel({ text: '\\text{Gain} & A_v = 1/2', math: true, columns: 'll', x: 1600, y: 1200, figure: { id: 'T9', kind: 'equations', source: 'small-signal' } });
  circuit.addLabel({ text: '$\\omega_0$', math: true, x: 400, y: 1200 });
  return circuit.toJSON();
}

/** Small-signal equations too long for a line of the page. */
function longEquations() {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const terms = (n, f) => Array.from({ length: n }, (_, k) => f(k + 1)).join(' + ');
  const thermal = `S_{v,in,th} \\approx 4kT \\frac{\\gamma}{g_{m2}} \\left( ${terms(9, (k) => `\\frac{{g_{m${k}}}^{2} g_{m1}}{{g_{m3}}^{2} g_{m2}}`)} \\right)`;
  const flicker = `S_{v,in,1/f} \\approx \\frac{1}{C_{ox} f} \\left( ${terms(9, (k) => `\\frac{{g_{m${k}}}^{2} K_{f,p}}{{g_{m2}}^{2} L_${k} W_${k}}`)} \\right)`;
  circuit.addLabel({ text: [`\\text{Input-referred thermal noise} & ${thermal}`, `\\text{Input-referred flicker noise} & ${flicker}`].join('\n'), math: true, columns: 'll', x: 600, y: 0, figure: { id: 'T1', kind: 'equations', source: 'small-signal' } });
  circuit.notes = '![[T1|Noise.]]';
  return circuit.toJSON();
}

function noiseTable() {
  const circuit = new Circuit();
  const words = (text) => `\\text{${text}}`;
  const rows = [
    [words('Switches'), words('Capacitors'), words('Phase'), words('RMS'), words('Density')].join(' & '),
    '\\hline',
    [words('S1, S3'), 'C_{S}', '\\varphi_{1}', words('140.6 µV'), `${words('132.9 nV')}/\\sqrt{\\mathrm{Hz}}`].join(' & '),
    '\\hline',
    [words('Total'), '', '', words('191.3'), words('180.8')].join(' & '),
  ];
  circuit.addLabel({ text: `$${rows.join('\n')}$`, math: true, columns: 'lllrr', x: 0, y: 0 });
  // The same as the tools write it now: a Markdown table, more rows.
  circuit.addLabel({ text: texTableMarkdown([...rows.slice(0, 3), rows[2], ...rows.slice(3)].join('\n'), 'lllrr'), math: true, tabular: true, align: 'left', x: 0, y: 800 });
  return circuit.toJSON();
}

describe('tables on the drawing', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { noise: noiseTable(), long: longEquations(), annotated: annotated() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  test('a math table spaces its rows and rules as the parts table does', async () => {
    await h.open('noise');
    await h.until(`document.querySelectorAll('#canvas .schematic-math-table mtext').length >= 5`);
    await h.settle();
    // Positions in drawing units, from the label's box: the RMS heading's
    // and the total's baselines (no descenders: their boxes end there) and
    // the rule between them.
    const measured = JSON.parse(await h.evaluate(`(() => {
      const fo = document.querySelector('#canvas foreignObject:has(.schematic-math-table)');
      const box = fo.getBoundingClientRect();
      const k = box.width / Number(fo.getAttribute('width'));
      const y = (v) => (v - box.top) / k;
      const text = (t) => [...fo.querySelectorAll('mtext')].find((m) => m.textContent === t).getBoundingClientRect();
      const rules = [...fo.querySelectorAll('.schematic-math-rule')].map((r) => { const b = r.getBoundingClientRect(); return y((b.top + b.bottom) / 2); });
      return JSON.stringify({ head: y(text('RMS').bottom), rules, total: y(text('Total').bottom) });
    })()`));
    // The parts table's: a header's baseline, its rule, the next baseline.
    const parts = new Circuit();
    for (const line of ['add capacitor C1 --value 1p']) runCommand(parts, line);
    const layout = partsTableLayout(parts, { parts: null });
    const head = layout.items.find((item) => item.role === 'head').y;
    // The rule under the heading (the first is the one above the table).
    const rule = layout.items.find((item) => item.type === 'rule' && item.y > head).y;
    const next = layout.items.find((item) => item.role === 'name').y;
    const close = (a, b, what) => assert.ok(Math.abs(a - b) < 2, `${what}: ${a} against the parts table's ${b}`);
    // The first rule is the rule above the table.
    assert.equal(measured.rules[0] < measured.head, true, 'a rule above the table');
    close(measured.rules[1] - measured.head, rule - head, 'heading to rule');
    close(measured.total - measured.rules[2], next - rule, 'rule to the row under it');
    close((measured.total - measured.head) / 2, next - head, 'row pitch');
  });

  test('a math table\'s headings share a baseline, descenders or not', async () => {
    await h.open('noise');
    await h.until(`document.querySelectorAll('#canvas .schematic-math-table mtext').length >= 5`);
    await h.settle();
    // The same font and size: on one baseline, their boxes share a top.
    const tops = await h.evaluate(`[...document.querySelectorAll('#canvas .schematic-math-table mtext')].slice(0, 5).map((m) => m.getBoundingClientRect().top)`);
    assert.ok(Math.max(...tops) - Math.min(...tops) < 1, JSON.stringify(tops));
  });
  test('a Markdown table is ruled as the report sets it, its rows bands and each rule in a room of its own, as the math table\'s', async () => {
    await h.until(`!!document.querySelector('#canvas table.schematic-table')`);
    await h.settle();
    // Row heights in em of the label's text (46 units).
    const rows = JSON.parse(await h.evaluate(`(() => {
      const fo = document.querySelector('#canvas foreignObject:has(.schematic-table)');
      const k = fo.getBoundingClientRect().width / Number(fo.getAttribute('width'));
      return JSON.stringify([...fo.querySelectorAll('tr')].map((tr) => tr.getBoundingClientRect().height / k / 46));
    })()`));
    // Heading (a rule above and under it), a row under the rule, a row
    // between rows, a row over a rule line, the total over the table's own.
    const close = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what}: ${a} em, not ${b}`);
    // Each rule's width (0.09 em) is shared by the rows on its two sides.
    const half = 0.045;
    close(rows[0], 1.75 + 0.4 + 2 * half, 'heading');
    close(rows[1], 1.75 + 0.2 + half, 'first row');
    close(rows[2], 1.75 + 0.2 + half, 'row over the rule line');
    close(rows[3], 1.75 + 0.4 + 2 * half, 'total, under a rule and over the bottom one');
    assert.equal(await h.evaluate(`document.querySelectorAll('#canvas table.schematic-table tr')[3].firstElementChild.style.borderTop.includes('solid')`), true, 'the rule line is a rule');
    // In the middle of its box: what rounding the box to an even number of
    // cells adds is shared by both sides, under a cell each past its padding.
    const gaps = await h.evaluate(`(() => {
      const fo = document.querySelector('#canvas foreignObject:has(.schematic-table)');
      const k = fo.getBoundingClientRect().width / Number(fo.getAttribute('width'));
      const box = fo.getBoundingClientRect();
      const table = fo.querySelector('.schematic-table').getBoundingClientRect();
      return { left: (table.left - box.left) / k, right: (box.right - table.right) / k, top: (table.top - box.top) / k, bottom: (box.bottom - table.bottom) / k };
    })()`);
    assert.ok(Math.abs(gaps.left - gaps.right) < 1 && Math.abs(gaps.top - gaps.bottom) < 1, JSON.stringify(gaps));
    assert.ok(gaps.left < 40 + 6 && gaps.top < 40 + 6, JSON.stringify(gaps));
  });
  test('a report breaks long equations to its page, as measured in the editor', async () => {
    await h.open('long');
    await h.until(`!!document.querySelector('#canvas .schematic-math-table')`);
    // The report as the editor builds it, laid out in a frame. A srcdoc
    // frame keeps the editor's policy (fonts from its own folder only), so
    // the frame takes the math face from there, as the report's embedded
    // face is the same font.
    const widths = await h.evaluate(`(async () => {
      const ui = await ${h.module('export-ui.js')};
      const { buildReport } = await import(new URL('../core/report.js', document.querySelector('script[src="main.js"]').src).href);
      const { editor } = await ${h.module('editor-state.js')};
      const font = new URL('fonts/latinmodern-math.woff2', document.querySelector('script[src="main.js"]').src).href;
      const math = await ui.reportMathMeasure();
      const { html } = buildReport(editor.circuit, { name: 'long', fontCss: '@font-face{font-family:"Latin Modern Math";src:url("' + font + '") format("woff2");}', measureMath: math.measure });
      math.done();
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:900px;visibility:hidden';
      document.body.append(frame);
      await new Promise((done) => { frame.onload = done; frame.srcdoc = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, ''); });
      await frame.contentDocument.fonts.load('10.5pt "Latin Modern Math"');
      const body = frame.contentDocument.body;
      const text = body.getBoundingClientRect();
      const table = frame.contentDocument.querySelector('.report-table.equations');
      const right = Math.max(...[...table.querySelectorAll('math')].map((m) => m.getBoundingClientRect().right));
      const result = { lines: table.querySelectorAll('tr').length, right, edge: text.right - parseFloat(getComputedStyle(body).paddingRight), face: frame.contentDocument.fonts.check('10.5pt "Latin Modern Math"') };
      frame.remove();
      return result;
    })()`);
    assert.equal(widths.face, true, 'the report is laid out in its math face');
    assert.ok(widths.lines > 2, `broken into ${widths.lines} rows`);
    assert.ok(widths.right <= widths.edge + 1, `the math ends at ${widths.right}, the text at ${widths.edge}`);
  });
  test('a figure\'s menu is headed with what it is; a parts table\'s double-click opens the sizing window on the row\'s part', async () => {
    await h.open('annotated');
    await h.until(`!!document.querySelector('#canvas .parts-table')`);
    await h.settle();
    const labels = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].map((l) => ({ id: l.id, table: !!l.table, math: l.math, figure: l.figure?.id || null, text: l.text, owner: l.owner })))`);
    const heading = (id) => h.evaluate(`${h.module('context-menu.js')}.then(async (m) => { const { editor } = await ${h.module('editor-state.js')}; return m.labelHeading(editor.circuit.labels.get(${JSON.stringify(id)})); })`);
    const table = labels.find((l) => l.table);
    assert.match(await heading(table.id), /^Parts table \(sizing\) · T\d+$/);
    assert.equal(await heading(labels.find((l) => l.figure === 'T9').id), 'Equations (small-signal) · T9');
    assert.equal(await heading(labels.find((l) => l.text.includes('omega')).id), 'Equation');
    assert.equal(await heading(labels.find((l) => l.owner === 'R1').id), 'Label', 'a part\'s own label');
    // Double-click on R1's row: the sizing window, R1 picked.
    const point = await h.evaluate(`(async () => {
      const { editor } = await ${h.module('editor-state.js')};
      const { partsTableLayout } = await import(new URL('../core/parts-table.js', document.querySelector('script[src="main.js"]').src).href);
      const { worldToClient } = await ${h.module('canvas-view.js')};
      const box = editor.circuit.labels.get(${JSON.stringify(table.id)});
      box.syncTableBox();
      const row = partsTableLayout(editor.circuit, box.table).items.find((item) => item.refdes === 'R1');
      return worldToClient(box.anchor.x + 20, box.anchor.y + row.y - 15);
    })()`);
    await h.mouse('mouseMoved', point.x, point.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', point.x, point.y, { clickCount: 1 });
    await h.mouse('mouseReleased', point.x, point.y, { clickCount: 1 });
    await h.mouse('mousePressed', point.x, point.y, { clickCount: 2 });
    await h.mouse('mouseReleased', point.x, point.y, { clickCount: 2 });
    await h.until(`!!document.querySelector('.sizing-window') && !document.querySelector('.sizing-window').hidden`);
    const selected = await h.evaluate(`${h.module('main.js')}.then((m) => m.selectedComps().map((c) => c.refdes))`);
    assert.deepEqual(selected, ['R1']);
  });
});
