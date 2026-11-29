/** Ctrl/Cmd+F goes where the keyboard is: the notes' find bar in the notes
 *  window, Learn's search in Learn, the parts filter in the sizing window,
 *  the drawing's Find from the drawing and from a window with no search
 *  of its own. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('find scopes', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  /** Ctrl+F where the focus is, as a real key. */
  const ctrlF = async () => {
    await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 2 });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 2 });
  };
  const focused = () => h.evaluate(`(() => { const a = document.activeElement; return a.id || a.getAttribute('aria-label') || a.className; })()`);

  test('from the drawing, Ctrl+F is the drawing\'s Find', async () => {
    await h.open('amp');
    await h.evaluate(`document.getElementById('canvas').focus()`);
    await ctrlF();
    await h.until(`document.activeElement?.id === 'panel-filter'`);
  });

  test('in the notes, Ctrl+F opens their find bar: matches counted and stepped, the rendered notes marked, Esc gives the focus back', async () => {
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.notes = 'Gain of the stage.\\n\\nThe gain is set by the load. GAIN once more.'; })`);
    await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden]) .notes-view p')`);
    await h.evaluate(`document.querySelector('.notes-view').focus()`);
    await ctrlF();
    await h.until(`document.activeElement === document.querySelector('.notes-find-input')`);
    await h.evaluate(`(() => { const f = document.querySelector('.notes-find-input'); f.value = 'gain'; f.dispatchEvent(new Event('input')); })()`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-find-count').textContent`), '1 of 3');
    assert.equal(await h.evaluate(`CSS.highlights.get('notes-find').size + CSS.highlights.get('notes-find-current').size`), 3);
    const key = (k, init = {}) => h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(init)} }))`);
    await key('Enter');
    assert.equal(await h.evaluate(`document.querySelector('.notes-find-count').textContent`), '2 of 3');
    await key('Enter', { shiftKey: true });
    await key('Enter', { shiftKey: true });
    assert.equal(await h.evaluate(`document.querySelector('.notes-find-count').textContent`), '3 of 3');
    // Escape closes the bar, not the window, and leaves no marks.
    await key('Escape');
    assert.equal(await h.evaluate(`document.querySelector('.notes-find').hidden && !document.querySelector('.notes-window').hidden`), true);
    assert.equal(await h.evaluate(`CSS.highlights.has('notes-find')`), false);
    assert.equal(await focused(), 'Notes');
    await h.key('N', { shiftKey: true });
  });

  test('while editing the notes, the matches are marked behind the source, wrapped as it is, the current one scrolled to', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `Line ${i}: a long sentence about the amplifier that wraps across the width of the notes window${i % 20 === 7 ? ' with the gain named here' : ''}.`).join('\n');
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.notes = ${JSON.stringify(long)}; })`);
    await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden]) .notes-view p')`);
    await h.evaluate(`document.querySelector('.notes-edit').click()`);
    await h.until(`!document.querySelector('.notes-source').hidden`);
    await ctrlF();
    await h.until(`document.activeElement === document.querySelector('.notes-find-input')`);
    await h.evaluate(`(() => { const f = document.querySelector('.notes-find-input'); f.value = 'gain'; f.dispatchEvent(new Event('input')); })()`);
    const state = () => h.evaluate(`(() => {
      const source = document.querySelector('.notes-source');
      const marks = document.querySelector('.notes-source-marks');
      const current = marks.querySelector('mark.current');
      return { count: document.querySelector('.notes-find-count').textContent, marks: marks.querySelectorAll('mark').length, shown: !marks.hidden,
        heights: [marks.scrollHeight, source.scrollHeight], scrolled: [marks.scrollTop, source.scrollTop],
        inView: current.offsetTop - source.scrollTop >= 0 && current.offsetTop - source.scrollTop < source.clientHeight,
        selected: source.value.slice(source.selectionStart, source.selectionEnd) };
    })()`);
    let now = await state();
    assert.equal(now.count, '1 of 3');
    assert.equal(now.marks, 3);
    assert.equal(now.shown, true);
    // Wrapped line for line as the field: the same height of text.
    assert.ok(Math.abs(now.heights[0] - now.heights[1]) <= 2, JSON.stringify(now.heights));
    assert.equal(now.selected, 'gain');
    const key = (k, init = {}) => h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true, ...${JSON.stringify(init)} }))`);
    await key('Enter');
    await key('Enter');
    now = await state();
    assert.equal(now.count, '3 of 3');
    assert.equal(now.inView, true);
    assert.equal(now.scrolled[0], now.scrolled[1]);
    // Typed in the source, the marks follow and the caret stays where it is.
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(0, 0); f.setRangeText('gain ', 0, 0, 'end'); f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    now = await state();
    assert.equal(now.marks, 4);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').selectionStart`), 5);
    // Closed, no marks; Done, and the window put away.
    await h.evaluate(`document.querySelector('.notes-find-close').click()`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source-marks').hidden && !document.querySelector('.notes-source').classList.contains('finding')`), true);
    await h.evaluate(`document.querySelector('.notes-edit').click()`);
    await h.key('N', { shiftKey: true });
  });

  test('in a window with no search of its own, Ctrl+F is the drawing\'s Find', async () => {
    await h.key('E', { shiftKey: true });
    await h.until(`!!document.querySelector('.calculator-window:not([hidden])') || !!document.querySelector('.floating-window:not([hidden]) input')`);
    await h.evaluate(`document.querySelector('.floating-window:not([hidden]) input')?.focus()`);
    assert.ok(await h.evaluate(`!!document.activeElement.closest('.floating-window')`));
    await ctrlF();
    await h.until(`document.activeElement?.id === 'panel-filter'`);
    await h.key('E', { shiftKey: true });
  });

  test('in the sizing window, Ctrl+F is its parts filter; in Learn, its search', async () => {
    await h.key('Z', { shiftKey: true });
    await h.until(`!!document.querySelector('.sizing-window:not([hidden])')`);
    await h.evaluate(`document.querySelector('.sizing-window').focus()`);
    await ctrlF();
    await h.until(`document.activeElement === document.querySelector('.sizing-filter')`);
    await h.key('Z', { shiftKey: true });
    await h.evaluate(`${h.module('help.js')}.then((m) => m.showGuide('notes'))`);
    await h.until(`document.getElementById('help-dialog').open`);
    await h.evaluate(`document.querySelector('#help-dialog [data-help-tab="guides"]').focus()`);
    await ctrlF();
    await h.until(`document.activeElement?.id === 'help-guide-search'`);
    await h.evaluate(`document.getElementById('help-dialog').close()`);
  });
});
