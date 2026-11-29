/** The editor keys (windows, panels, view) answer anywhere in the editor
 *  but a text field. A window opened by its key takes the keyboard, the
 *  next key opens the next one, and Escape closes it, giving the keyboard
 *  back to the drawing. Real key events: the focus is where a person's keys
 *  would go. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

const WINDOWS = [
  ['S', '.analysis-dock'], ['E', '.calculator-window'], ['B', '.beat-strip'], ['Y', '.history-window'],
  ['Z', '.sizing-window'], ['N', '.notes-window'], ['W', '.plots-window'],
];

describe('window keys', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const press = async (key, modifiers = 0) => {
    const code = key === 'Escape' ? 'Escape' : `Key${key.toUpperCase()}`;
    const text = key.length === 1 ? key : undefined;
    await h.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, text, windowsVirtualKeyCode: key === 'Escape' ? 27 : key.toUpperCase().charCodeAt(0), modifiers });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key === 'Escape' ? 27 : key.toUpperCase().charCodeAt(0), modifiers });
    await h.settle();
  };
  const shown = (selector) => h.evaluate(`!!document.querySelector('${selector}:not([hidden])')`);
  const closeAll = () => h.evaluate(`[...document.querySelectorAll('.floating-window:not([hidden]) .floating-window-close')].forEach((b) => b.click())`);

  test('Shift+key opens each window with the keyboard in it; Escape closes it', async () => {
    await h.open('amp');
    // Notes with text open to read, not to write: the window takes the keyboard.
    await h.evaluate(`${h.module('editor-state.js')}.then((m) => { m.editor.circuit.notes = 'Some notes.'; })`);
    for (const [key, selector] of WINDOWS) {
      await h.evaluate(`document.getElementById('canvas').focus()`);
      await press(key, 8);
      await h.until(`!!document.querySelector('${selector}:not([hidden])')`);
      assert.ok(await h.evaluate(`document.querySelector('${selector}').contains(document.activeElement)`), `Shift+${key}: the keyboard in the window`);
      await press('Escape');
      await h.until(`document.querySelector('${selector}').hidden`);
      assert.equal(await h.evaluate(`document.activeElement.id`), 'canvas', `Shift+${key}: Escape gives the drawing the keyboard`);
    }
  });

  test('Shift held, E K S N opens four windows, each key from the window the last one opened', async () => {
    await closeAll();
    await h.evaluate(`document.getElementById('canvas').focus()`);
    for (const key of ['E', 'K', 'S', 'N']) await press(key, 8);
    for (const selector of ['.calculator-window', '.timing-dialog', '.analysis-dock', '.notes-window']) {
      assert.ok(await h.evaluate(`[...document.querySelectorAll('${selector}')].some((e) => !e.hidden)`), `${selector} open`);
    }
    await closeAll();
  });

  test('in a text field an editor key is text; in the calculator what is typed goes to its line', async () => {
    await closeAll();
    await h.evaluate(`document.getElementById('canvas').focus()`);
    await press('E', 8);
    await h.until(`document.activeElement === document.querySelector('.calculator-window')`);
    await press('2');
    await h.until(`document.activeElement === document.querySelector('.calculator-line') && document.querySelector('.calculator-line').value === '2'`);
    await press('N', 8);
    assert.equal(await h.evaluate(`document.querySelector('.calculator-line').value`), '2N');
    assert.equal(await shown('.notes-window'), false, 'Shift+N typed into the line');
    await closeAll();
  });

  test('a toolbar button holding the keyboard: the editor keys still answer', async () => {
    await closeAll();
    await h.evaluate(`document.getElementById('btn-window-history').focus()`);
    await press('Y', 8);
    await h.until(`!!document.querySelector('.history-window:not([hidden])')`);
    await closeAll();
  });
});
