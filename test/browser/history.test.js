/** The history window in a browser: save points from each Save, viewing
 *  and restoring one (the file's, saved, one undo step), pinning checkpoints, removing
 *  entries, and starting a new design from one -- all kept in the file. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';
import { historyEntries, historyText } from '../../src/core/save-history.js';

describe('save history', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier(), other: amplifier() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const session = (expression) => h.evaluate(`${h.module('document-session.js')}.then((m) => ${expression})`);
  const m1x = () => h.evaluate(`window.__circuit().comps.find((c) => c.refdes === 'M1').x`);
  const onDisk = async () => {
    const state = JSON.parse(await readFile(join(h.workspace, 'amp.json'), 'utf8'));
    return historyEntries(state.history, historyText(state));
  };
  const save = async () => {
    await h.key('s', { ctrlKey: true });
    await h.until(`${h.module('document-session.js')}.then((m) => !m.hasUnsavedChanges())`);
  };
  const rows = () => h.evaluate(`[...document.querySelectorAll('.history-entry')].map((row) => ({
    label: row.querySelector('.history-label').textContent, pinned: row.classList.contains('pinned'), file: !!row.querySelector('.history-current'),
  }))`);
  const rowButton = (index, text) => h.evaluate(`[...document.querySelectorAll('.history-entry')[${index}].querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)}).click()`);
  const menuItem = (text) => h.evaluate(`[...document.querySelectorAll('.component-context-menu button, #component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)})).click()`);

  test('each Save is a save point; the window lists them, newest (the file) first', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('move M1 40 0')`);
    await save();
    await h.evaluate(`window.__run('move M1 80 0')`);
    await save();
    assert.equal((await onDisk()).length, 2);
    await h.click('#btn-history');
    await h.until(`document.querySelectorAll('.history-entry').length === 2`);
    assert.deepEqual(await rows(), [{ label: 'Saved', pinned: false, file: true }, { label: 'Saved', pinned: false, file: false }]);
  });

  test('View shows a save point beside the drawing; Restore makes it the file\'s, saved, one undo step', async () => {
    await rowButton(1, 'View');
    await h.until(`[...document.querySelectorAll('.reference-window:not([hidden]) .reference-title')].some((t) => t.textContent.includes('amp @'))`);
    await h.until(`!!document.querySelector('.reference-window:not([hidden]) .reference-picture:not([hidden])')`);
    await rowButton(1, 'Restore');
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 40`);
    // The file holds it now, and nothing is left to save.
    await h.until(`(() => { const rows = document.querySelectorAll('.history-entry'); return rows.length === 2 && !!rows[1].querySelector('.history-current'); })()`);
    assert.equal(await session('m.hasUnsavedChanges()'), false);
    const list = await onDisk();
    assert.equal(list.length, 2, 'no save point of its own');
    assert.equal(historyText(JSON.parse(await readFile(join(h.workspace, 'amp.json'), 'utf8'))), list[1].text);
    // A Save of it adds none either: the history has it.
    await h.key('s', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.saveInFlight)`);
    assert.equal((await onDisk()).length, 2);
    await h.key('u');
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 80`);
    assert.equal(await session('m.hasUnsavedChanges()'), true);
    await h.key('U', { shiftKey: true });
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 40`);
    assert.equal(await session('m.hasUnsavedChanges()'), false);
  });

  test('a save point pinned from its menu is a named checkpoint, written at once', async () => {
    await rowButton(1, '⋯');
    await menuItem('Pin as checkpoint');
    await h.until(`!!document.querySelector('.history-form .history-name')`);
    await h.evaluate(`(() => {
      document.querySelector('.history-form .history-name').value = 'first move';
      document.querySelector('.history-form .history-comment').value = 'M1 one cell right';
      document.querySelector('.history-form').requestSubmit();
    })()`);
    await h.until(`[...document.querySelectorAll('.history-entry.pinned .history-label')].some((l) => l.textContent === 'first move')`);
    const pinned = (await onDisk()).find((entry) => entry.pinned);
    assert.equal(pinned.name, 'first move');
    assert.equal(pinned.comment, 'M1 one cell right');
    assert.equal(await session('m.hasUnsavedChanges()'), false, 'pinning is no edit');
  });

  test('Checkpoint saves unsaved edits first, then pins them', async () => {
    await h.evaluate(`window.__run('move M1 120 0')`);
    await h.click('.history-checkpoint');
    await h.until(`!!document.querySelector('.history-top .history-name')`);
    await h.evaluate(`(() => { document.querySelector('.history-top .history-name').value = 'works'; document.querySelector('.history-top .history-form').requestSubmit(); })()`);
    await h.until(`[...document.querySelectorAll('.history-entry.pinned .history-label')].some((l) => l.textContent === 'works')`);
    assert.equal(await session('m.hasUnsavedChanges()'), false);
    const list = await onDisk();
    assert.equal(list[0].name, 'works');
    assert.ok(list[0].text.includes('"x": 120'));
    assert.equal(await m1x(), 120);
  });

  test('× removes a save point at once and asks before a checkpoint; Remove save points keeps checkpoints', async () => {
    const before = (await onDisk()).length;
    await h.evaluate(`document.querySelector('.history-entry:not(.pinned) .history-remove').click()`);
    await h.until(`document.querySelectorAll('.history-entry').length === ${before - 1}`);
    assert.equal((await onDisk()).length, before - 1);
    await h.evaluate(`document.querySelector('.history-entry.pinned .history-remove').click()`);
    await h.until(`!!document.querySelector('dialog.confirm-dialog[open]')`);
    await h.evaluate(`[...document.querySelectorAll('dialog.confirm-dialog[open] button')].find((b) => b.value === 'choice:0').click()`);
    await h.until(`document.querySelectorAll('.history-entry').length === ${before - 2}`);
    await h.evaluate(`window.__run('move M1 160 0')`);
    await save();
    await h.until(`!document.querySelector('.history-clear').hidden`);
    await h.click('.history-clear');
    await h.until(`document.querySelectorAll('.history-entry:not(.pinned)').length === 0 && document.querySelectorAll('.history-entry.pinned').length === 1`);
    assert.deepEqual((await onDisk()).map((entry) => entry.pinned === true), [true]);
  });

  test('a history command in the editor points to the window and changes nothing', async () => {
    const before = JSON.stringify(await onDisk());
    await h.evaluate(`window.__run('history checkpoint late')`);
    await h.until(`(document.querySelector('#log')?.textContent || '').includes('the History window (:history)')`);
    assert.equal(await session('m.hasUnsavedChanges()'), false);
    assert.equal(JSON.stringify(await onDisk()), before);
  });

  test('a checkpoint starts a new design, unsaved, with no history of its own', async () => {
    await rowButton(0, '⋯');
    await menuItem('New design from this');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.currentDocumentPath === null)`);
    // The checkpoint left is the first move's.
    assert.equal(await h.evaluate(`document.getElementById('circuit-name').value`), 'amp-first-move');
    assert.equal(await m1x(), 40);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.history)`), null);
    await h.until(`!!document.querySelector('.history-message:not([hidden])')`);
  });

  test('a file edited outside the editor keeps its history: the drawing before the edit is marked, and Restore brings it back', async () => {
    const path = join(h.workspace, 'other.json');
    await h.open('other');
    await h.evaluate(`window.__run('move M1 40 0')`);
    await save();
    // Another program rewrites the file: a part moved, the notes written.
    const state = JSON.parse(await readFile(path, 'utf8'));
    state.components.find((part) => part.refdes === 'M1').transform.x = 400;
    state.notes = 'Written by an agent.';
    await writeFile(path, JSON.stringify(state, null, 2));
    await h.open('other');
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 400`);
    if (!await h.evaluate(`!!document.querySelector('.history-window:not([hidden])')`)) await h.click('#btn-history');
    await h.until(`!!document.querySelector('.history-entry .history-outside')`);
    assert.match(await h.evaluate(`document.querySelector('.history-message').textContent`), /changed outside Mosfeteer/);
    assert.equal(await h.evaluate(`document.querySelectorAll('.history-entry .history-current:not(.history-outside)').length`), 0, 'no entry is the file\'s');
    await rowButton(0, 'Restore');
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 40`);
    // The window shows the restore before its save reaches the file.
    let restored;
    for (const deadline = Date.now() + 15000; ;) {
      restored = JSON.parse(await readFile(path, 'utf8'));
      if (restored.components.find((part) => part.refdes === 'M1').transform.x === 40 || Date.now() > deadline) break;
      await h.settle();
    }
    assert.equal(restored.notes, undefined);
    // The outside edit is a save point of its own now; the file is the restored drawing.
    const list = historyEntries(restored.history, historyText(restored));
    assert.equal(list.length, 2);
    assert.ok(list.some((entry) => entry.text.includes('Written by an agent.')));
    assert.ok(list.every((entry) => !entry.outside));
    await h.until(`!document.querySelector('.history-entry .history-outside')`);
  });

  test('undo leaves the save history out of its steps and keeps the design\'s history', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('move M1 120 0')`);
    await save();
    const history = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => JSON.stringify(m.editor.circuit.history))`);
    const kept = await history();
    assert.notEqual(kept, 'null');
    assert.equal(await h.evaluate(`${h.module('main.js')}.then((m) => m.snapshot().includes('"history"'))`), false);
    await h.evaluate(`window.__run('move M1 160 0')`);
    await h.key('z', { ctrlKey: true });
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 120`);
    assert.equal(await history(), kept);
    await h.key('z', { ctrlKey: true, shiftKey: true });
    await h.until(`window.__circuit().comps.find((c) => c.refdes === 'M1').x === 160`);
    assert.equal(await history(), kept);
  });
});
