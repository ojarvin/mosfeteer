/** The timing editor in a browser: its edits the design's timing, drawn
 *  once annotated and redrawn with each edit from then on; its arrows, marks, spans and breaks --
 *  picking edges in the grid, the keys and buttons, a span's text, and
 *  edits to the slots carrying them along. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';

/** A long sequence, wider than the editor. */
function longSequence() {
  const circuit = new Circuit();
  for (const line of ['timing --add CLK,Q', `timing CLK=${'01'.repeat(40)} Q=${'0011'.repeat(20)}`]) runCommand(circuit, line);
  return circuit.toJSON();
}

function clockAndQ() {
  const circuit = new Circuit();
  for (const line of ['timing --add CLK,Q', 'timing CLK=0101 Q=0011']) runCommand(circuit, line);
  return circuit.toJSON();
}

/** Two switch phases never high together: what auto would keep apart. */
function twoPhases() {
  const circuit = new Circuit();
  for (const line of ['add switch_open S1 --at 0 0', 'value S1 P1', 'add switch_open S2 --at 400 0', 'value S2 P2', 'timing P1=10 P2=01']) runCommand(circuit, line);
  return circuit.toJSON();
}

/** Two switch phases and no diagram. */
function undrawn() {
  const circuit = new Circuit();
  for (const line of ['add switch_open S1 --at 0 0', 'value S1 P1', 'add switch_open S2 --at 400 0', 'value S2 P2']) runCommand(circuit, line);
  return circuit.toJSON();
}

/** Two phases with the beats made from their diagram. */
function beaten() {
  const circuit = Circuit.fromJSON(twoPhases());
  runCommand(circuit, 'beat phases');
  return circuit.toJSON();
}

/** Two phases kept apart, a signal kept apart from one, and a mark on each. */
function gappedAndMarked() {
  const circuit = new Circuit();
  for (const line of ['add switch_open S1 --at 0 0', 'value S1 P1', 'add switch_open S2 --at 400 0', 'value S2 P2', 'timing P1=1010 P2=0101 --add CLK CLK=0110 --gaps P1:P2,P1:CLK', 'timing --mark P2:2,CLK:2,P1:2']) runCommand(circuit, line);
  return circuit.toJSON();
}

describe('timing diagram arrows, marks and spans', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { stepped: clockAndQ(), clocked: clockAndQ(), phased: twoPhases(), undrawn: undrawn(), noted: clockAndQ(), beaten: beaten(), repeated: clockAndQ(), ramped: clockAndQ(), bused: clockAndQ(), broken: clockAndQ(), long: longSequence(), sparse: clockAndQ(), leadless: clockAndQ(), gapped: gappedAndMarked(), unphased: gappedAndMarked(), renamed: clockAndQ(), colored: clockAndQ(), markColored: gappedAndMarked() }, width: 1500, height: 950 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const parts = () => h.evaluate(`window.__circuit().labels.filter((l) => l.timing?.part).map((l) => ({ part: l.timing.part, text: l.text, item: l.timing.item, curve: !!l.curve }))`);
  // The design's timing (Circuit#timing), which the editor edits.
  const design = () => `${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing)`;
  const spec = () => h.evaluate(`${design()}.then((t) => JSON.parse(JSON.stringify(t)))`);
  const specIs = (test) => `${design()}.then((t) => !!t && (${test})(t))`;
  const notes = async () => { const t = await spec(); return { arrows: t.arrows || [], marks: t.marks || [], spans: t.spans || [] }; };
  // Annotate draws the design's timing on the drawing.
  const annotate = async () => {
    await h.until(`!document.querySelector('.timing-annotate')?.disabled`);
    const before = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.modelRevision)`);
    await h.click('.timing-annotate');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.modelRevision !== ${before})`);
  };
  const gridKey = (key, { shiftKey = false } = {}) => h.evaluate(`(() => { const g = document.querySelector('.timing-grid'); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, shiftKey: ${shiftKey}, bubbles: true, cancelable: true })); })()`);
  // A real click on the edge at the left of slot `slot` (0-based; the
  // empty cell after the last is the edge after it) in row `row`.
  const clickEdge = async (row, slot) => {
    const at = await h.evaluate(`(() => {
      const cell = document.querySelectorAll('.timing-grid-line')[${row}].querySelectorAll('.timing-cell')[${slot}];
      const edge = cell.querySelector('.timing-edge');
      if (!edge) return null;
      const r = edge.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    assert.ok(at, `an edge at row ${row}, slot ${slot}`);
    await h.mouse('mouseMoved', at.x, at.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', at.x, at.y);
    await h.mouse('mouseReleased', at.x, at.y);
  };

  test('non-overlap is a square of checkboxes: names along two sides, the diagonal blocked, none ticked at first', async () => {
    await h.open('phased');
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-pairs-matrix')`);
    const matrix = () => h.evaluate(`(() => {
      const m = document.querySelector('.timing-pairs-matrix');
      return {
        top: [...m.rows[0].querySelectorAll('th[scope=col]')].map((th) => th.textContent),
        left: [...m.querySelectorAll('th[scope=row]')].map((th) => th.textContent),
        blocked: m.querySelectorAll('td.blocked').length,
        ticked: [...m.querySelectorAll('input')].map((box) => box.checked),
      };
    })()`);
    assert.deepEqual(await matrix(), { top: ['P1', 'P2'], left: ['P1', 'P2'], blocked: 2, ticked: [false, false] });
    // Either half ticks the pair, which both halves show and the diagram keeps.
    await h.evaluate(`document.querySelector('.timing-pairs-matrix input').click()`);
    await h.until(specIs('(t) => Array.isArray(t.gaps)'));
    assert.deepEqual((await matrix()).ticked, [true, true]);
    assert.deepEqual((await spec()).gaps, [['P1', 'P2']]);
    await h.evaluate(`document.querySelectorAll('.timing-pairs-matrix input')[1].click()`);
    await h.until(specIs('(t) => t.gaps === false'));
    await h.evaluate(`${h.module('beats-ui.js')}.then((m) => m.toggleTimingDialog())`);
    await h.until(`!document.querySelector('.timing-dialog .timing-pairs-matrix')`);
  });

  test('the line under the grid moves the cursor, sets a level, and sets analog values; a name picks its row', async () => {
    await h.open('stepped');
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-grid')`);
    const press = (label) => h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => (b.getAttribute('aria-label') || b.textContent) === ${JSON.stringify(label)}).click()`);
    const foot = () => h.evaluate(`document.querySelector('.timing-grid-foot').textContent`);
    const bits = async () => (await spec())?.rows.map((r) => r.bits);
    const start = await bits();
    assert.equal(await foot(), 'Slot 1 of 4');
    await press('Slot after');
    await press('Slot after');
    assert.equal(await foot(), 'Slot 3 of 4');
    assert.deepEqual(await bits(), start, 'no slot flips');
    await h.evaluate(`document.querySelectorAll('.timing-grid-name')[1].click()`);
    await press('Low');
    await h.until(specIs(`(t) => t.rows[1].bits === '0001'`));
    await press('Analog');
    await h.until(`!document.querySelector('.timing-value').hidden`);
    const type = (text) => h.evaluate(`(() => { const i = document.querySelector('.timing-value'); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const cells = () => h.evaluate(`[...document.querySelectorAll('.timing-grid-line')[1].querySelectorAll('.timing-cell:not(.new)')].map((c) => c.title)`);
    await type('0.5');
    await h.evaluate(`document.querySelector('.timing-value').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`);
    assert.equal((await cells())[2], '0.5');
    assert.equal(await foot(), 'Slot 4 of 4', 'Enter goes on');
    assert.equal(await h.evaluate(`document.activeElement.className`), 'timing-value');
    // A press on a different slot sets the value where it was typed. The page
    // sends blur events only with the focus.
    await h.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await h.evaluate(`document.querySelector('.timing-value').focus()`);
    await type('-0.25');
    await h.evaluate(`document.querySelectorAll('.timing-grid-line')[1].querySelectorAll('.timing-cell')[0].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))`);
    assert.equal((await cells())[3], '-0.25');
    await h.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    assert.equal(await foot(), 'Slot 1 of 4');
    await press('Rename');
    assert.equal(await h.evaluate(`document.activeElement.className`), 'timing-grid-name-input');
    await h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    // The button of an arrow, pressed again, lets go of it.
    await h.evaluate(`document.querySelectorAll('.timing-grid-name')[0].click()`);
    await press('Slot after');
    await press('Arrow');
    assert.equal(await h.evaluate(`!!document.querySelector('.timing-edge.pending')`), true);
    await press('Arrow');
    assert.equal(await h.evaluate(`!!document.querySelector('.timing-edge.pending')`), false);
    await h.evaluate(`${h.module('beats-ui.js')}.then((m) => m.toggleTimingDialog())`);
  });

  test('an edit is the design\'s timing at once; Annotate draws it, and every edit after redraws it in place', async () => {
    await h.open('undrawn');
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-grid')`);
    const drawnBits = () => h.evaluate(`window.__circuit().labels.filter((l) => l.kind === 'label' && l.timing && !l.timing.part).map((l) => l.timing.bits || '')`);
    const button = () => h.evaluate(`(() => { const b = document.querySelector('.timing-annotate'); return { hidden: b.hidden, place: document.querySelector('.timing-place').disabled }; })()`);
    assert.deepEqual(await button(), { hidden: false, place: true });
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing)`), null, 'opening it sets nothing');
    await gridKey('1');
    await h.until(specIs(`(t) => t.rows[0].bits === '1'`));
    assert.deepEqual(await drawnBits(), [], 'nothing drawn');
    // The clock the analyses read is the design's.
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then(async (m) => (await import(new URL('../core/timing-diagram.js', document.querySelector('script[src="main.js"]').src).href)).timingStates(m.editor.circuit).length)`), 1);
    await annotate();
    await h.until(`window.__circuit().labels.some((l) => l.timing)`);
    assert.deepEqual(await drawnBits(), ['1', '0']);
    assert.deepEqual(await button(), { hidden: true, place: false });
    // Dragged elsewhere, it stays there through an update.
    await h.evaluate(`window.__run('timing --place')`);
    const at = await h.evaluate(`window.__circuit().labels.find((l) => l.kind === 'label' && l.timing).anchor`);
    await gridKey('0');
    await h.until(specIs(`(t) => t.rows[0].bits === '10'`));
    await h.until(`window.__circuit().labels.some((l) => l.kind === 'label' && l.timing?.bits === '10')`);
    assert.deepEqual(await h.evaluate(`window.__circuit().labels.find((l) => l.kind === 'label' && l.timing).anchor`), at);
    // Delete clears a slot to low and keeps it; Shift+Delete removes it.
    await gridKey('Home');
    await gridKey('Delete');
    await h.until(specIs(`(t) => t.rows[0].bits === '00'`));
    await gridKey('Delete', { shiftKey: true });
    await h.until(specIs(`(t) => t.rows[0].bits === '0'`));
    await h.key('K', { shiftKey: true });
  });

  test('an arrow\'s plain text stands still when the design is saved and opened again', async () => {
    await h.open('noted');
    await h.evaluate(`window.__run('timing --arrow "CLK:2>Q:3=propagation delay"')`);
    const note = `window.__circuit().labels.find((l) => l.timing?.part === 'arrow-note')`;
    // Measured, then saved.
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.timing?.part === 'arrow-note' && l.textMeasured()))`);
    const placed = await h.evaluate(`${note}.anchor`);
    for (let round = 0; round < 2; round += 1) {
      await h.evaluate(`${h.module('document-session.js')}.then((m) => m.saveCircuit())`);
      await h.open('phased');
      await h.open('noted');
      await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.timing?.part === 'arrow-note' && l.textMeasured()))`);
      assert.deepEqual(await h.evaluate(`${note}.anchor`), placed, `reopened ${round + 1}`);
    }
  });

  test('the beat on screen is shaded where the diagram shows it', async () => {
    await h.open('beaten');
    const bands = () => h.evaluate(`[...document.querySelectorAll('#canvas .timing-beat rect')].map((r) => Number(r.getAttribute('x')))`);
    assert.deepEqual(await bands(), [], 'no beat, no band');
    await h.key('ArrowRight', { altKey: true });
    await h.until(`document.querySelectorAll('#canvas .timing-beat rect').length > 0`);
    const first = await bands();
    await h.key('ArrowRight', { altKey: true });
    await h.until(`(() => { const x = [...document.querySelectorAll('#canvas .timing-beat rect')].map((r) => r.getAttribute('x')).join(); return x && x !== ${JSON.stringify(first.join())}; })()`);
    // Each state's slot, and the lead it repeats into at one end.
    assert.equal(first.length, 2);
    assert.equal((await bands()).length, 2);
  });

  test('an arrow from a clicked edge to another, a mark at the cursor, a span with its text; slot edits carry them', async () => {
    await h.open('clocked');
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-grid')`);
    // Only where a row changes level is there an edge: CLK 0101 rises at slot 2, Q 0011 at slot 3.
    assert.equal(await h.evaluate(`!!document.querySelectorAll('.timing-grid-line')[1].querySelectorAll('.timing-cell')[1].querySelector('.timing-edge')`), false);
    const wavesBefore = JSON.stringify((await spec()).rows.map((row) => row.bits));
    // Clicking an edge picks it without flipping a slot; a begins an arrow, a click on another edge ends it.
    await clickEdge(0, 3);
    assert.equal(JSON.stringify((await spec()).rows.map((row) => row.bits)), wavesBefore);
    await gridKey('a');
    await h.until(`!!document.querySelector('.timing-edge.pending')`);
    assert.match(await h.evaluate(`document.querySelector('.timing-note-hint').textContent`), /^Arrow from CLK ↑4/);
    await clickEdge(1, 2);
    await h.until(specIs('(t) => t.arrows?.length === 1'));
    assert.deepEqual((await notes()).arrows, [{ from: { row: 'CLK', at: 3 }, to: { row: 'Q', at: 2 } }]);
    // Its text from the list, drawn after the edge it points at.
    await h.evaluate(`(() => { const i = document.querySelector('.timing-note input[aria-label="Arrow text"]'); i.value = '$t_{d}$'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(specIs(`(t) => t.arrows[0].text === '$t_{d}$'`));
    await h.until(`window.__circuit().labels.some((l) => l.timing?.part === 'arrow-note' && l.text === '$t_{d}$')`);
    assert.equal((await parts()).find((p) => p.part === 'arrow').curve, true);
    // m marks the edge at the cursor, and again takes it away.
    await clickEdge(0, 1);
    await gridKey('m');
    assert.deepEqual((await notes()).marks, [{ row: 'CLK', at: 1 }]);
    await gridKey('m');
    assert.deepEqual((await notes()).marks, []);
    await gridKey('m');
    // A span by the button, its other end by the keys; its text from the field.
    await h.click('.timing-notes button[title="Span (s)"]');
    await gridKey('ArrowRight');
    await gridKey('ArrowRight');
    await gridKey('s');
    await h.until(`document.activeElement?.matches('.timing-note input')`);
    await h.evaluate(`(() => { const i = document.activeElement; i.value = '$T$'; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(specIs(`(t) => t.spans?.[0]?.text === '$T$'`));
    assert.deepEqual((await notes()).spans, [{ from: { row: 'CLK', at: 1 }, to: { row: 'CLK', at: 3 }, text: '$T$' }]);
    // A slot repeated before them moves them all a slot later.
    await clickEdge(0, 1);
    await gridKey('ArrowLeft');
    await gridKey('+');
    const moved = await notes();
    assert.deepEqual(moved.arrows, [{ from: { row: 'CLK', at: 4 }, to: { row: 'Q', at: 3 }, text: '$t_{d}$' }]);
    assert.deepEqual(moved.marks, [{ row: 'CLK', at: 2 }]);
    assert.deepEqual(moved.spans[0].to, { row: 'CLK', at: 4 });
    // Removed from the list, the arrow is gone from the drawing.
    await h.click('.timing-note button[aria-label="Remove the arrow"]');
    await h.until(specIs('(t) => !t.arrows?.length'));
    await h.until(`!window.__circuit().labels.some((l) => l.timing?.part === 'arrow')`);
    await h.until(`window.__circuit().labels.some((l) => l.timing?.part === 'note' && l.text === '$T$')`);
    // Esc cancels an arrow begun, and leaves the window open.
    await clickEdge(0, 2);
    await gridKey('a');
    await h.evaluate(`document.querySelector('.timing-grid').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    assert.equal(await h.evaluate(`!!document.querySelector('.timing-edge.pending')`), false);
    assert.equal(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`), true);
  });

  test('an undo under the open editor is what its next edit starts from, and that edit undoes too', async () => {
    await h.open('repeated');
    // Left open by the test before, it follows the design opened.
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line')[0]?.querySelectorAll('.timing-cell:not(.new)').length === 4`);
    const bits = async (phase) => (await spec()).rows.find((row) => row.phase === phase)?.bits;
    const clk = (wave) => specIs(`(t) => t.rows.find((row) => row.phase === 'CLK')?.bits === '${wave}'`);
    const undoKey = () => h.evaluate(`document.querySelector('.timing-grid').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await gridKey('*');
    await h.until(clk('01010101'));
    await undoKey();
    await h.until(clk('0101'));
    await h.until(`document.querySelectorAll('.timing-grid-line')[0].querySelectorAll('.timing-cell:not(.new)').length === 4`);
    // A slot added after the last: the four undone ones stay undone.
    await gridKey('End');
    await gridKey('1');
    await h.until(clk('01011'));
    assert.equal(await bits('Q'), '00111');
    await undoKey();
    await h.until(clk('0101'));
    assert.equal(await bits('Q'), '0011');
    await h.key('K', { shiftKey: true });
  });

  test('Bus turns a signal into a bus row: keys set its values, a field per value names them', async () => {
    await h.open('bused');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line')[1]?.querySelectorAll('.timing-cell:not(.new)').length === 4`);
    const q = (test) => specIs(`(t) => { const row = t.rows.find((r) => r.phase === 'Q'); return !!row && (${test})(row); }`);
    await gridKey('ArrowDown');
    await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent === 'Bus').click()`);
    await h.until(q(`(row) => row.bus === 'aabb'`));
    // Letters set the slots, the note keys among them.
    await gridKey('a');
    await gridKey('s');
    await gridKey('c');
    await h.until(q(`(row) => row.bus === 'ascb'`));
    assert.equal((await spec()).spans?.length ?? 0, 0, 's is a value in a bus row');
    await h.until(`document.querySelectorAll('.timing-words input').length === 4`);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('.timing-words input')].map((i) => i.placeholder)`), ['a', 's', 'c', 'b']);
    assert.equal(await h.evaluate(`document.querySelector('.timing-words-body').getBoundingClientRect().left === document.querySelector('.timing-signal-controls input').closest('.timing-section').querySelector(':scope > :nth-child(2)').getBoundingClientRect().left`), true, 'the values start in the sections\' control column');
    assert.equal(await h.evaluate(`!!(document.querySelector('.timing-keys').compareDocumentPosition(document.querySelector('.timing-words')) & Node.DOCUMENT_POSITION_FOLLOWING)`), true, 'the values come after the keyboard help');
    // A word, typed in the field; the field keeps the focus through the redraw.
    await h.evaluate(`(() => { const input = document.querySelector('.timing-words input'); input.focus(); input.value = 'IDLE'; input.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(q(`(row) => row.words?.a === 'IDLE'`));
    assert.equal(await h.evaluate(`document.activeElement === document.querySelector('.timing-words input')`), true);
    // Bus again: digital, the first value low.
    await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent === 'Bus').click()`);
    await h.until(q(`(row) => !row.bus && row.bits === '0111'`));
    await h.until(`document.querySelector('.timing-words').hidden`);
    await h.click('.timing-dialog .floating-window-close');
    await h.until(`!document.querySelector('.timing-dialog .timing-grid') || document.querySelector('.timing-dialog').hidden`);
  });

  test('typing .N makes a signal analog; F2 edits a value, Hold and Taller change the row, m marks a threshold', async () => {
    await h.open('ramped');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line')[1]?.querySelectorAll('.timing-cell:not(.new)').length === 4`);
    const name = async (phase, field) => (await spec())?.rows.find((row) => row.phase === phase)?.[field];
    const q = (test) => specIs(`(t) => { const row = t.rows.find((r) => r.phase === 'Q'); return !!row && (${test})(row); }`);
    const analogBox = () => h.evaluate(`window.__circuit().labels.find((l) => l.kind === 'box' && l.timing?.phase === 'Q')`);
    // Q's slots: 0 .5 then F2 on the third to 0.75; an arrow sets each.
    await gridKey('ArrowDown');
    await gridKey('ArrowRight');
    for (const key of ['.', '5', 'Enter']) await gridKey(key);
    await h.until(q('(row) => Array.isArray(row.values)'));
    assert.deepEqual(await name('Q', 'values'), [0, 0.5, 1, 1], 'the row analog, its 1s and 0s values');
    for (const key of ['F2', 'Backspace', '.', '7', '5', 'ArrowLeft']) await gridKey(key);
    await h.until(q('(row) => row.values?.[2] === 0.75'));
    assert.deepEqual(await name('Q', 'values'), [0, 0.5, 0.75, 1]);
    // Hold, then two cells taller.
    await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent === 'Hold').click()`);
    await h.until(q('(row) => row.hold === true'));
    await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent === 'Taller').click()`);
    await h.until(q('(row) => row.height === 4'));
    // m on the 0.5 point (the arrow that set 0.75 went back to it): a threshold.
    await gridKey('m');
    await h.until(specIs(`(t) => t.marks?.some((mark) => mark.row === 'Q' && mark.at === 1)`));
    // A switch-free signal's edge buttons do nothing on it: they are off.
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.getAttribute('aria-label') === 'Fall earlier').disabled`), true);
    await h.until(`window.__circuit().labels.find((l) => l.kind === 'box' && l.timing?.phase === 'Q')?.timing.analog.thresholds?.[0]?.[1] === 0.5`);
    const wave = await analogBox();
    assert.equal(wave.end.y - wave.anchor.y, 160);
    // The editor's session is one undo step: Q is digital again, drawn
    // and in the editor.
    await h.evaluate(`document.querySelector('.timing-grid').dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))`);
    await h.until(`!window.__circuit().labels.some((l) => l.kind === 'box' && l.timing?.phase === 'Q')`);
    await h.until(q(`(row) => row.bits === '0011'`));
    await h.until(`!document.querySelector('.timing-cell.analog')`);
    await h.key('K', { shiftKey: true });
  });

  test('the arrow keys scroll the grid to keep the cursor in view', async () => {
    await h.open('long');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line')[0]?.querySelectorAll('.timing-cell:not(.new)').length === 80`);
    const seen = () => h.evaluate(`(() => { const g = document.querySelector('.timing-grid').getBoundingClientRect(); const c = document.querySelector('.timing-cell.cursor').getBoundingClientRect(); return c.left >= g.left && c.right <= g.right; })()`);
    assert.ok(await h.evaluate(`document.querySelector('.timing-grid').scrollWidth > document.querySelector('.timing-grid').clientWidth`), 'the grid is wider than its window');
    for (let i = 0; i < 40; i++) await gridKey('ArrowRight');
    assert.equal(await seen(), true, 'stepping right');
    await gridKey('End');
    assert.equal(await seen(), true, 'at the end');
    await gridKey('Home');
    assert.equal(await seen(), true, 'back at the start');
    await h.key('K', { shiftKey: true });
  });

  test('a new analog signal starts with no values: those typed are joined straight, an erased one is unset', async () => {
    await h.open('sparse');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line').length === 2`);
    await h.evaluate(`(() => { const i = document.querySelector('.timing-dialog input[aria-label="New signal name"]'); i.value = 'V'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await h.until(`document.querySelectorAll('.timing-grid-line').length === 3`);
    const values = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing.rows.find((r) => r.phase === 'V')?.values ?? null)`);
    // The cursor is on V's first slot: step to the second, type .5.
    await gridKey('ArrowRight');
    for (const key of ['.', '5', 'Enter']) await gridKey(key);
    await h.until(`${h.module('editor-state.js')}.then((m) => Array.isArray(m.editor.circuit.timing.rows.find((r) => r.phase === 'V')?.values))`);
    assert.deepEqual(await values(), [null, 0.5, null, null]);
    assert.equal(await h.evaluate(`document.querySelectorAll('.timing-grid-line')[2].querySelectorAll('.timing-cell.analog.unset').length`), 3);
    for (const key of ['ArrowRight', '-', '.', '5', 'Enter']) await gridKey(key);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing.rows.find((r) => r.phase === 'V')?.values?.[3] === -0.5)`);
    assert.deepEqual(await values(), [null, 0.5, null, -0.5]);
    // F2, erased, Enter: unset again.
    for (const key of ['ArrowLeft', 'F2', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'Enter']) await gridKey(key);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing.rows.find((r) => r.phase === 'V')?.values?.[3] === null)`);
    assert.deepEqual(await values(), [null, 0.5, null, null]);
    // Delete clears a set slot; the slots stay.
    for (const key of ['Home', 'ArrowRight', 'Delete']) await gridKey(key);
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.timing.rows.find((r) => r.phase === 'V')?.values?.[1])`);
    assert.equal(await h.evaluate(`document.querySelectorAll('.timing-grid-line')[2].querySelectorAll('.timing-cell:not(.new)').length`), 4);
    await h.key('K', { shiftKey: true });
  });

  test('Lead-in leaves out the waves\' lead-in and lead-out, and brings them back', async () => {
    await h.open('leadless');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog button[aria-pressed]')`);
    const lead = `[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent === 'Lead-in')`;
    assert.equal(await h.evaluate(`${lead}.getAttribute('aria-pressed')`), 'true');
    await h.evaluate(`${lead}.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing?.lead === false)`);
    assert.equal(await h.evaluate(`${lead}.getAttribute('aria-pressed')`), 'false');
    await h.evaluate(`${lead}.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.timing?.lead === undefined)`);
    await h.key('K', { shiftKey: true });
  });

  test('b breaks the cursor\'s slot through every row, then each row, then not; slot edits carry it', async () => {
    await h.open('broken');
    if (!(await h.evaluate(`!!document.querySelector('.timing-dialog .timing-grid')`))) await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line')[0]?.querySelectorAll('.timing-cell:not(.new)').length === 4`);
    const breaks = async () => (await spec())?.breaks || [];
    const drawn = () => h.evaluate(`document.querySelectorAll('#canvas .timing-break').length`);
    await gridKey('Home');
    await gridKey('ArrowRight');
    await gridKey('b');
    assert.deepEqual(await breaks(), [{ at: 1 }]);
    await h.until(`document.querySelectorAll('#canvas .timing-break').length === 1`);
    assert.match(await h.evaluate(`document.querySelector('.timing-grid-foot').textContent`), /Slot 2 of 4, broken/);
    await gridKey('b');
    assert.deepEqual(await breaks(), [{ at: 1, rows: true }]);
    await h.until(`document.querySelectorAll('#canvas .timing-break').length === 2`);
    // Each row in the list switches it back.
    await h.evaluate(`[...document.querySelectorAll('.timing-note button')].find((b) => b.textContent === 'Each row').click()`);
    assert.deepEqual(await breaks(), [{ at: 1 }]);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.timing-note button')].find((b) => b.textContent === 'Each row').getAttribute('aria-pressed')`), 'false');
    // A slot repeated before it moves it on; its own slot removed takes it.
    await gridKey('ArrowLeft');
    await gridKey('+');
    assert.deepEqual(await breaks(), [{ at: 2 }]);
    await gridKey('ArrowRight');
    await gridKey('Delete', { shiftKey: true });
    assert.deepEqual(await breaks(), []);
    await h.until(`document.querySelectorAll('#canvas .timing-break').length === 0`);
    assert.equal(await drawn(), 0);
    // After the last slot there is nothing to break.
    await gridKey('End');
    await gridKey('b');
    assert.match(await h.evaluate(`document.querySelector('.timing-dialog-status').textContent`), /put the cursor on one/);
    await h.key('K', { shiftKey: true });
  });
  test('a row gone, with what was on it, leaves the rest editable: its annotations come off', async () => {
    const marks = async () => (await spec()).marks || [];
    // A signal removed in the editor takes its pairs and its marks with it.
    await h.open('gapped');
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-grid')`);
    await h.until(`document.querySelectorAll('.timing-grid-line').length === 3`);
    await gridKey('End');
    await gridKey('ArrowDown');
    await gridKey('ArrowDown');
    await h.evaluate(`document.querySelector('.timing-dialog button[title="Remove the cursor row"]').click()`);
    await h.until(specIs('(t) => t.rows.length === 2'));
    assert.deepEqual((await spec()).gaps, [['P1', 'P2']]);
    assert.deepEqual(await marks(), [{ row: 'P2', at: 1 }, { row: 'P1', at: 1 }]);
    await h.click('.timing-note button[aria-label="Remove the mark"]');
    await h.until(specIs('(t) => t.marks?.length === 1'));
    assert.equal(await h.evaluate(`document.querySelector('.timing-dialog-status').textContent`), '');
    await h.key('K', { shiftKey: true });
    // A switch phase gone from the drawing: its mark waits, and comes off.
    await h.open('unphased');
    await h.evaluate(`window.__run('rm S2')`);
    await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-dialog .timing-grid')`);
    await h.until(`document.querySelectorAll('.timing-note.missing').length === 1`);
    await h.click('.timing-note.missing button[aria-label="Remove the mark"]');
    await h.until(specIs('(t) => t.marks?.length === 2'));
    assert.equal(await h.evaluate(`document.querySelector('.timing-dialog-status').textContent`), '');
    assert.equal(await h.evaluate(`document.querySelectorAll('.timing-note.missing').length`), 0);
    // An edit to a slot goes through too.
    await gridKey('Home');
    await gridKey(' ');
    await h.until(specIs(`(t) => t.rows[0].bits === '0010'`));
    assert.equal(await h.evaluate(`document.querySelector('.timing-dialog-status').textContent`), '');
    await h.key('K', { shiftKey: true });
  });

  test('a double-click on a signal\'s name edits it: Enter sets it, a name in use or a switch phase is refused', async () => {
    await h.open('renamed');
    await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line').length === 2`);
    await h.evaluate(`window.__run('timing --arrow CLK:2>Q:3')`);
    await h.until(specIs('(t) => t.arrows?.length === 1'));
    await h.evaluate(`window.__run('timing --rename CLK=CLK_EN')`);
    await h.until(`[...document.querySelectorAll('.timing-grid-name')].map((n) => n.textContent).join() === 'CLK_EN,Q'`);
    // The annotation list keeps the underscore of a plain name.
    await h.until(`document.querySelector('.timing-note-edges')?.textContent.startsWith('CLK_EN ')`);
    const rename = (row, text, key = 'Enter') => h.evaluate(`(() => {
      document.querySelectorAll('.timing-grid-name')[${row}].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      const input = document.querySelector('.timing-grid-name-input');
      input.value = ${JSON.stringify(text)};
      input.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true }));
    })()`);
    await rename(0, 'EN_B');
    await h.until(specIs(`(t) => t.rows[0].source === 'EN_B'`));
    assert.deepEqual((await spec()).arrows, [{ from: { row: 'EN_B', at: 1 }, to: { row: 'Q', at: 2 } }]);
    await h.until(`!document.querySelector('.timing-grid-name-input') && document.querySelector('.timing-grid-name').textContent === 'EN_B'`);
    // One undo step takes the old name back.
    await h.evaluate(`(() => { const g = document.querySelector('.timing-grid'); g.focus(); g.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); })()`);
    await h.until(specIs(`(t) => t.rows[0].source === 'CLK_EN'`));
    await h.until(`document.querySelector('.timing-grid-name').textContent === 'CLK_EN'`);
    // A name in use: refused, with the reason.
    await rename(0, 'Q');
    await h.until(`document.querySelector('.timing-dialog-status').textContent === 'the diagram has Q already'`);
    assert.equal((await spec()).rows[0].source, 'CLK_EN');
    // Esc keeps the old name and the window open.
    await rename(1, 'X', 'Escape');
    await h.until(`!document.querySelector('.timing-grid-name-input')`);
    assert.ok(await h.evaluate(`!!document.querySelector('.timing-dialog')`));
    assert.equal((await spec()).rows[1].source, 'Q');
    await h.key('K', { shiftKey: true });
    // A switch phase: its name comes from its switches.
    await h.open('gapped');
    await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-line').length === 3`);
    await h.evaluate(`document.querySelector('.timing-grid-name').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    assert.equal(await h.evaluate(`!!document.querySelector('.timing-grid-name-input')`), false);
    assert.match(await h.evaluate(`document.querySelector('.timing-dialog-status').textContent`), /P1 is a switch phase/);
    await h.key('K', { shiftKey: true });
  });

  test('a row\'s swatch picks its color from the palette, the ink first; the keys show as key caps', async () => {
    await h.open('colored');
    await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-grid-swatch').length === 2`);
    assert.ok(await h.evaluate(`document.querySelector('.timing-grid-swatch').classList.contains('swatch-ink')`));
    await h.click('.timing-grid-swatch');
    await h.until(`!!document.querySelector('.data-plot-swatches:popover-open')`);
    assert.equal(await h.evaluate(`document.querySelector('.data-plot-swatches .swatch').dataset.value`), 'ink');
    await h.click('.data-plot-swatches .swatch[data-value="red"]');
    await h.until(specIs(`(t) => t.rows[0].color === 'red'`));
    await annotate();
    await h.until(`window.__circuit().labels.some((l) => l.kind === 'label' && l.timing?.phase === 'CLK' && l.style.color === 'red')`);
    await h.until(`!document.querySelector('.timing-grid-swatch').classList.contains('swatch-ink')`);
    // Back to the ink.
    await h.click('.timing-grid-swatch');
    await h.until(`!!document.querySelector('.data-plot-swatches:popover-open')`);
    await h.click('.data-plot-swatches .swatch[data-value="ink"]');
    await h.until(specIs(`(t) => t.rows[0].color === undefined`));
    // The Keyboard section: one row a key, its keys as caps.
    const keys = await h.evaluate(`[...document.querySelectorAll('.timing-key-list .help-row')].map((row) => [...row.querySelectorAll('.help-keys kbd, .help-keys code')].map((k) => k.textContent).join(' '))`);
    assert.ok(keys.includes('Shift Delete'), keys.join(' | '));
    assert.ok(keys.includes('Double-click a name'));
    await h.key('K', { shiftKey: true });
  });

  test('an annotation\'s swatch colors its lines on the drawing; the ink clears it', async () => {
    await h.open('markColored');
    await h.key('K', { shiftKey: true });
    await h.until(`document.querySelectorAll('.timing-note .timing-grid-swatch').length === 3`);
    await h.click('.timing-note .timing-grid-swatch');
    await h.until(`!!document.querySelector('.data-plot-swatches:popover-open')`);
    await h.click('.data-plot-swatches .swatch[data-value="blue"]');
    await h.until(specIs(`(t) => t.marks[0].color === 'blue' && !t.marks[1].color`));
    await annotate();
    await h.until(`window.__circuit().labels.some((l) => l.timing?.part === 'mark' && l.timing.item === 0 && l.style.color === 'blue')`);
    assert.equal(await h.evaluate(`window.__circuit().labels.some((l) => l.timing?.part === 'mark' && l.timing.item === 1 && l.style.color === 'blue')`), false);
    await h.until(`!document.querySelector('.timing-note .timing-grid-swatch').classList.contains('swatch-ink')`);
    await h.click('.timing-note .timing-grid-swatch');
    await h.until(`!!document.querySelector('.data-plot-swatches:popover-open')`);
    await h.click('.data-plot-swatches .swatch[data-value="ink"]');
    await h.until(specIs(`(t) => t.marks[0].color === undefined`));
    await h.key('K', { shiftKey: true });
  });

  test('the color of each annotation is in one column at the right, with a text field or without one', async () => {
    const circuit = Circuit.fromJSON(clockAndQ()).toJSON();
    const [CLK, Q] = [(at) => ({ row: 'CLK', at }), (at) => ({ row: 'Q', at })];
    Object.assign(circuit.timing, { arrows: [{ from: CLK(1), to: Q(2) }], marks: [CLK(1)], spans: [{ from: CLK(1), to: CLK(3) }] });
    await h.evaluate(`window.__load(${JSON.stringify(circuit)})`);
    await h.evaluate(`document.querySelector('.timing-grid')?.getClientRects().length || document.getElementById('btn-window-timing').click()`);
    await h.until(`document.querySelectorAll('.timing-note').length === 3`);
    const edges = await h.evaluate(`[...document.querySelectorAll('.timing-note')].map((note) => [...note.querySelectorAll(':scope > button')].map((b) => Math.round(b.getBoundingClientRect().right * 10) / 10))`);
    assert.equal(edges[0].length, 2, JSON.stringify(edges));
    assert.deepEqual(edges, edges.map(() => edges[0]));
  });

  test('Read beats follows the beats of the design; a browser key with Ctrl changes no slot', async () => {
    await h.open('phased');
    if (!await h.evaluate(`!!document.querySelector('.timing-dialog')`)) await h.key('K', { shiftKey: true });
    await h.until(`!!document.querySelector('.timing-grid')`);
    const disabled = () => h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent.trim() === 'Read beats' || b.getAttribute('aria-label') === 'Read beats').disabled`);
    assert.equal(await disabled(), true);
    await h.evaluate(`[...document.querySelectorAll('.timing-dialog button')].find((b) => b.textContent.trim() === 'Make beats').click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.beats.length > 0)`);
    await h.settle();
    assert.equal(await disabled(), false, 'beats made here can be read');
    const before = JSON.stringify(await spec());
    await h.evaluate(`(() => { const grid = document.querySelector('.timing-grid'); grid.focus(); for (const key of ['0', '1', 'l', '+', '[']) grid.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true })); })()`);
    assert.equal(JSON.stringify(await spec()), before);
    await h.key('Escape');
  });

  test('Space in a diagram with no rows does nothing', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(new Circuit().toJSON())})`);
    await h.evaluate(`document.querySelector('.timing-grid')?.getClientRects().length || document.getElementById('btn-window-timing').click()`);
    await h.until(`document.querySelector('.timing-grid')`);
    const before = h.exceptions().length;
    await h.evaluate(`document.querySelector('.timing-grid').dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))`);
    await h.settle();
    assert.deepEqual(h.exceptions().slice(before), []);
  });
});
