/** Circles and math captions in a browser: b twice draws circles, a box's
 *  right-click Circle turns it into one and back, z swaps the two, a caption or a block's
 *  value wholly in $...$ is set as math. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { start, browserSkip } from './harness.js';

function design() {
  const circuit = new Circuit();
  runCommand(circuit, 'add block B1 --at 0 0 --value "$\\frac{1}{2}$"');
  // Far enough out that the view, fitted, holds where the test draws.
  runCommand(circuit, 'add resistor R1 --at 1200 1200');
  return circuit.toJSON();
}

describe('annotation shapes', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { shapes: design() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const boxes = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.kind === 'box').map((l) => ({ id: l.id, shape: l.shape, a: l.anchor, b: l.end })))`);

  test('a block\'s value in $...$ is drawn as math in its body', async () => {
    await h.open('shapes');
    await h.until(`!!document.querySelector('#canvas .math-layer mfrac')`);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('#canvas text')].some((t) => t.textContent.includes('$'))`), false);
  });

  test('b twice draws circles (the Circle tool lit), b again boxes; its caption in $...$ is math', async () => {
    await h.evaluate(`document.getElementById('canvas').focus()`);
    await h.key('b');
    await h.key('b');
    await h.until(`document.getElementById('btn-mode-circle').getAttribute('aria-pressed') === 'true'`);
    const p = await at(400, 400);
    const q = await at(800, 640);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', p.x, p.y);
    await h.mouse('mouseMoved', q.x, q.y, { buttons: 1 });
    await h.mouse('mouseReleased', q.x, q.y);
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.kind === 'box'))`);
    const [circle] = await boxes();
    assert.deepEqual(circle, { id: circle.id, shape: 'circle', a: { x: 400, y: 400 }, b: { x: 800, y: 640 } });
    assert.ok(await h.evaluate(`!!document.querySelector('#canvas ellipse')`));
    // Its caption, wholly in $...$, is math (the caption editor opens on it).
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const c = [...m.editor.circuit.labels.values()].find((l) => l.parent === ${JSON.stringify(circle.id)}); c.setText('$\\\\omega_{0}$'); })`);
    await h.evaluate(`${h.module('main.js')}.then((m) => m.render())`);
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].find((l) => l.parent === ${JSON.stringify(circle.id)})?.math === true)`);
    // b again: boxes.
    await h.key('Escape');
    await h.key('b');
    await h.key('b');
    await h.key('b');
    await h.until(`document.getElementById('btn-mode-box').getAttribute('aria-pressed') === 'true'`);
    await h.key('Escape');
  });

  test('a box\'s right-click Circle turns it into a circle and back, one undo step each', async () => {
    const [circle] = await boxes();
    const edge = await at(400, 520);
    await h.mouse('mouseMoved', edge.x, edge.y, { button: 'none', buttons: 0 });
    await h.tap(edge.x, edge.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    const item = `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith('Circle'))`;
    assert.ok(await h.evaluate(`!!${item}`), 'the box\'s menu has Circle');
    await h.evaluate(`${item}.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.labels.get(${JSON.stringify(circle.id)}).shape)`);
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(circle.id)}).shape === 'circle')`);
  });
  test('z on a circle offers Box; the pick draws it as a box, one undo step', async () => {
    const [circle] = await boxes();
    await h.key('Escape');
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection([]); m.setLabelSelection([]); m.render(); })`);
    const edge = await at(400, 520);
    await h.mouse('mouseMoved', edge.x, edge.y, { button: 'none', buttons: 0 });
    await h.evaluate(`document.getElementById('canvas').focus()`);
    await h.key('z');
    await h.until(`!!document.querySelector('.quick-add')`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.quick-add-item')].map((i) => i.textContent.trim())`), ['Box']);
    await h.evaluate(`document.querySelector('.quick-add-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(circle.id)}).shape === null)`);
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(circle.id)}).shape === 'circle')`);
  });
  test('More → Table…: a click, then the notes\' size grid, places an empty table, open to write in as the notes are; it is T1, and a pasted copy is T2', async () => {
    const input = `document.querySelector('textarea.label-inline-editor')`;
    await h.key('Escape');
    await h.click('#btn-document-menu');
    await h.click('#btn-table');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.labelMode === 'table')`);
    assert.equal(await h.evaluate(`document.getElementById('document-menu').hidden`), true);
    const p = await at(200, 960);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', p.x, p.y);
    await h.mouse('mouseReleased', p.x, p.y);
    await h.until(`!!document.querySelector('.table-size-grid')`);
    await h.click('.table-size-cell[data-column="2"][data-row="2"]');
    await h.until(`!!${input}`);
    assert.equal(await h.evaluate(`${input}.value`), '|     |     |\n| --- | --- |\n|     |     |');
    assert.equal(await h.evaluate(`${input}.selectionStart`), 2, 'the text cursor in the first cell');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.labelMode)`), null, 'one table, then the tool is left');
    await h.settle();
    const corner = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const b = [...m.editor.circuit.labels.values()].find((l) => l.figure?.id === 'T1').bbox(); return { x: b.x, y: b.y }; })`);
    assert.ok(Math.abs(corner.x - 200) <= 20 && Math.abs(corner.y - 960) <= 20, `empty, its corner is at the click: ${JSON.stringify(corner)}`);
    // Typed loosely; Alt+Shift+→ on the first column moves it right.
    await h.evaluate(`(() => { const input = ${input}; input.value = '| f | Gain |\\n|---|--:|\\n| $f_T$ | 2 |'; input.dispatchEvent(new Event('input', { bubbles: true })); input.setSelectionRange(2, 2); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true, bubbles: true, cancelable: true })); })()`);
    assert.equal(await h.evaluate(`${input}.value`), '| Gain | f     |\n| ---: | ----- |\n|    2 | $f_T$ |');
    // Table… has the notes' menu. Its edits leave the table open.
    await h.click('.label-table-bar button');
    const item = (label) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))`;
    await h.until(`!!${item('Insert row below')}`);
    assert.ok(await h.evaluate(`!!${input}`), 'the menu does not close the table');
    await h.evaluate(`${item('Insert row below')}.click()`);
    assert.equal(await h.evaluate(`${input}.value.split('\\n').length`), 4);
    assert.ok(await h.evaluate(`document.activeElement === ${input}`), 'the table has the keyboard again');
    await h.click('.label-table-bar button');
    await h.until(`!!${item('Delete row')}`);
    await h.evaluate(`${item('Delete row')}.click()`);
    assert.equal(await h.evaluate(`${input}.value`), '| Gain | f     |\n| ---: | ----- |\n|    2 | $f_T$ |');
    // Enter is for the next line; Esc is Done, and keeps what is written.
    await h.evaluate(`${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    assert.ok(await h.evaluate(`!!${input}`));
    await h.evaluate(`${input}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await h.until(`!${input} && !document.querySelector('.label-table-bar')`);
    const tables = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure?.source === 'user').map((l) => ({ id: l.id, figure: l.figure.id, text: l.text, tabular: l.tabular, corner: { x: l.bbox().x, y: l.bbox().y } })))`);
    const [table] = await tables();
    assert.equal(table.figure, 'T1');
    assert.equal(table.tabular, true);
    assert.equal(table.text, '| Gain | f     |\n| ---: | ----- |\n|    2 | $f_T$ |');
    // At the click; typing resizes it about its anchor, as a label does.
    assert.ok(Math.abs(table.corner.x - 200) <= 80 && Math.abs(table.corner.y - 960) <= 80, JSON.stringify(table.corner));
    assert.ok(await h.evaluate(`!!document.querySelector('#canvas table.schematic-table th') && !!document.querySelector('#canvas table.schematic-table td math')`), 'drawn as a table, its math as math');
    // Copied and pasted: a new table.
    await h.key('Escape');
    await h.evaluate(`${h.module('main.js')}.then(async (m) => { m.setSelection([]); m.setLabelSelection([${JSON.stringify(table.id)}]); const c = await import('./copy-paste.js'); c.copySelection({ quiet: true }); c.pasteClipboard(); m.render(); })`);
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure?.source === 'user').length === 2)`);
    const both = await tables();
    assert.deepEqual(both.map((t) => [t.figure, t.tabular]).sort(), [['T1', true], ['T2', true]]);
  });
  test('a double-click on a table opens it with the text cursor in the cell double-clicked; a click outside keeps the text', async () => {
    await h.key('Escape');
    await h.key('Escape');
    const input = `document.querySelector('textarea.label-inline-editor')`;
    const id = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].find((l) => l.figure?.id === 'T1').id)`);
    const cell = await h.evaluate(`(() => { const b = document.querySelectorAll('#canvas [data-label-id="${id}"] .schematic-table td')[0].getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await h.mouse('mouseMoved', cell.x, cell.y, { button: 'none', buttons: 0 });
    await h.tap(cell.x, cell.y);
    await h.mouse('mousePressed', cell.x, cell.y, { clickCount: 2 });
    await h.mouse('mouseReleased', cell.x, cell.y, { clickCount: 2 });
    await h.until(`!!${input}`);
    const [value, caret] = await h.evaluate(`[${input}.value, ${input}.selectionStart]`);
    assert.equal(value, '| Gain | f     |\n| ---: | ----- |\n|    2 | $f_T$ |');
    assert.ok(Math.abs(caret - value.lastIndexOf('2 |')) <= 1, `the cursor at ${caret}`);
    await h.evaluate(`(() => { const i = ${input}; i.value = i.value.replace('2 |', '3 |'); i.blur(); })()`);
    await h.until(`!${input}`);
    const text = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(id)}).text)`);
    assert.match(await text(), /\| {4}3 \|/);
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(id)}).text === ${JSON.stringify(value)})`);
  });
  test('a double-click opens one edit of a table: closed at once, it stays closed', async () => {
    await h.key('Escape');
    await h.key('Escape');
    const input = `document.querySelector('textarea.label-inline-editor')`;
    const id = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].find((l) => l.figure?.id === 'T1').id)`);
    const cell = await h.evaluate(`(() => { const b = document.querySelectorAll('#canvas [data-label-id="${id}"] .schematic-table td')[0].getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await h.mouse('mouseMoved', cell.x, cell.y, { button: 'none', buttons: 0 });
    await h.tap(cell.x, cell.y);
    // The timers wait: the edit that the second press schedules comes due after the edit closes.
    await h.gesture(async () => {
      await h.mouse('mousePressed', cell.x, cell.y, { clickCount: 2 });
      await h.mouse('mouseReleased', cell.x, cell.y, { clickCount: 2 });
      assert.equal(await h.evaluate(`!!${input}`), true, 'the dblclick opens the edit');
      await h.evaluate(`${input}.blur()`);
      assert.equal(await h.evaluate(`!!${input}`), false);
    });
    await h.passTime(50);
    assert.equal(await h.evaluate(`!!${input}`), false, 'no second edit opens');
  });
  test('cells pasted on the drawing are a table at the cursor, before a picture of them; in an open table they are its rows', async () => {
    await h.key('Escape');
    const tables = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure?.source === 'user').map((l) => ({ id: l.id, figure: l.figure.id, text: l.text })))`);
    const before = (await tables()).length;
    const paste = (target, text) => h.evaluate(`(() => {
      const data = new DataTransfer();
      data.setData('text/plain', ${JSON.stringify(text)});
      data.items.add(new File([new Uint8Array(4)], 'cells.png', { type: 'image/png' }));
      ${target}.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await paste('document.body', 'Corner\tGain\nTT\t$|A_v|$\nSS\t38');
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.figure?.source === 'user').length === ${before + 1})`);
    const table = (await tables()).at(-1);
    assert.equal(table.text, '| Corner | Gain      |\n| ------ | --------- |\n| TT     | $\\|A_v\\|$ |\n| SS     | 38        |');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.image))`), false);
    // Selected, it reads as a table by its name, not as its source.
    await h.until(`document.querySelector('#detail .detail-name')?.textContent === 'Table · ${table.figure}'`);
    assert.doesNotMatch(await h.evaluate(`document.body.innerText`), /\| Corner/);
    // The notes take it by its name.
    assert.match(await h.evaluate(`${h.module('editor-state.js')}.then(async (m) => { const r = await import('../core/report.js'); return r.buildReport(Object.assign(m.editor.circuit, { notes: '![[${table.figure}]]' })).html; })`), /<td>TT<\/td><td><math/);
    await h.evaluate(`window.__run('notes clear')`);
    // In the open table: after the row of the text cursor, then the whole of it.
    const open = `document.querySelector('textarea.label-inline-editor')`;
    await h.evaluate(`Promise.all([${h.module('label-editor.js')}, ${h.module('editor-state.js')}]).then(([l, { editor }]) => l.inlineEditLabel(editor.circuit.labels.get(${JSON.stringify(table.id)})))`);
    await h.evaluate(`${open}.setSelectionRange(60, 60)`);
    await paste(open, 'FF,41\nFS,40');
    assert.deepEqual((await h.evaluate(`${open}.value`)).split('\n').map((line) => line.slice(2, 4)), ['Co', '--', 'TT', 'FF', 'FS', 'SS']);
    await h.evaluate(`${open}.select()`);
    await paste(open, '| a | b |\n| :-: | - |\n| 1 | 2 |');
    assert.equal(await h.evaluate(`${open}.value`), '|  a  | b   |\n| :-: | --- |\n|  1  | 2   |');
    await h.evaluate(`${open}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await h.until(`!${open}`);
    assert.equal((await tables()).at(-1).text, '|  a  | b   |\n| :-: | --- |\n|  1  | 2   |');
    await h.evaluate(`Promise.all([${h.module('main.js')}, ${h.module('editor-state.js')}]).then(([m, { editor }]) => { m.commit(() => editor.circuit.removeLabel(${JSON.stringify(table.id)})); m.render(); })`);
  });
  test('a table\'s right-click Table edits it at the cell right-clicked, one undo step each', async () => {
    await h.key('Escape');
    const id = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].find((l) => l.figure?.id === 'T1').id)`);
    const text = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(id)}).text)`);
    const before = await text();
    await h.until(`!!document.querySelector('#canvas [data-label-id="${id}"] .schematic-table td')`);
    // The cell "2" (Gain, the first column of the first row).
    const cell = await h.evaluate(`(() => { const b = [...document.querySelectorAll('#canvas [data-label-id="${id}"] .schematic-table td')][0].getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    await h.mouse('mouseMoved', cell.x, cell.y, { button: 'none', buttons: 0 });
    await h.tap(cell.x, cell.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    const item = (label) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(label)}))`;
    assert.ok(await h.evaluate(`!!${item('Table')}`), 'the table\'s menu has Table');
    await h.evaluate(`${item('Table')}.click()`);
    assert.equal(await h.evaluate(`${item('Move column left')}.disabled`), true, 'its first column');
    await h.evaluate(`${item('Move column right')}.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(id)}).text.startsWith('| f '))`);
    assert.equal(await text(), '| f     | Gain |\n| ----- | ---: |\n| $f_T$ |    2 |');
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(id)}).text === ${JSON.stringify(before)})`);
  });
});
