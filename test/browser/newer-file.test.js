/** A design's file changed outside its window: whatever the window does in
 *  between (a rename, a tag, a checkpoint, a reload), it never writes over
 *  the newer file without asking, and it never drops its unsaved changes. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, sleep, stillDesk, browserSkip } from './harness.js';
import { twoResistors } from './fixtures.js';

const DESIGNS = ['switched', 'program', 'renamed', 'tagged', 'pinned', 'drafted', 'clean', 'system', 'part', 'slow', 'next', 'twice', 'typed', 'gone', 'ended'];

describe('a file newer than its window', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: Object.fromEntries(DESIGNS.map((name) => [name, twoResistors()])), width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const session = (body) => h.evaluate(`${h.module('document-session.js')}.then(async (m) => { ${body} })`);
  const design = (body) => h.evaluate(`${h.module('editor-state.js')}.then(({ editor }) => ${body})`);
  const synced = () => session('await m.syncActiveCircuit(); await m.syncActiveCircuit();');
  const pathOf = (name) => join(h.workspace, `${name}.json`);
  const file = (name) => JSON.parse(readFileSync(pathOf(name), 'utf8'));
  const outside = (name) => writeFileSync(pathOf(name), JSON.stringify({ ...file(name), notes: 'Written outside' }));
  const title = () => h.evaluate(`document.querySelector('dialog.confirm-dialog[open] h2')?.textContent || ''`);
  const answer = async (heading, button) => {
    await h.until(`${heading}.test(document.querySelector('dialog.confirm-dialog[open] h2')?.textContent || '')`);
    await h.evaluate(`[...document.querySelectorAll('dialog.confirm-dialog[open] button')].find((b) => ${button}.test(b.textContent)).click()`);
    await h.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  };
  /** The design open with an unsaved resistor, R9. */
  const edited = async (name) => {
    await h.open(name);
    await synced();
    await h.evaluate(`window.__run('add resistor R9 --at 2400 0')`);
  };
  /** Save asks before it writes over the file `name`, and Cancel keeps it. */
  const saveAsks = async (name) => {
    await session('m.saveCircuit();');
    await answer(/Overwrite the newer file/, /Cancel/);
    assert.equal(file(name).notes, 'Written outside');
    assert.equal(await design(`editor.circuit.components.has('R9')`), true);
  };
  /** Leave the page as a closed window does, its draft written; the function
   *  returned opens it again. */
  const reload = async (query = '') => {
    await session('m.flushDraft();');
    // Unsaved changes: the browser asks before it leaves, and is told to.
    let left = false;
    const leaving = h.send('Page.navigate', { url: 'about:blank' }).then(() => { left = true; });
    while (!left) {
      await h.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      await sleep(20);
    }
    await leaving;
    await h.until(`location.href === 'about:blank'`);
    return async () => {
      await h.send('Page.navigate', { url: `http://127.0.0.1:${h.port}/${query}` });
      await h.until(`typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`, 20000);
      await h.evaluate(`(() => { const a = document.getElementById('atlas'); if (a && !a.hidden) document.getElementById('atlas-close')?.click(); })()`);
    };
  };

  test('a command on a different design does not replace the design with unsaved changes', async () => {
    await edited('switched');
    const response = await fetch(`http://127.0.0.1:${h.port}/api/circuits/part/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'notes set hello' }) });
    assert.equal(response.status, 200);
    await synced();
    assert.deepEqual(await design(`[editor.currentCircuitName, editor.circuit.components.has('R9')]`), ['switched', true]);
    assert.match(await h.evaluate(`document.getElementById('log').textContent`), /A command changed part\./);
    // Saved, it follows the next one.
    await session('await m.saveCircuit();');
    await synced();
    assert.equal(await design('editor.currentCircuitName'), 'switched');
  });

  test('a file that a program changed stays newer over the next polls: Save asks', async () => {
    await edited('program');
    outside('program');
    await synced();
    await answer(/The file changed on disk/, /Decide later/);
    await synced();
    await saveAsks('program');
  });

  test('a rename does not take the newer version as this window\'s own', async () => {
    await edited('renamed');
    outside('renamed');
    await synced();
    await answer(/The file changed on disk/, /Decide later/);
    await session(`await m.renameDesign(${JSON.stringify(pathOf('renamed'))}, 'renamed2');`);
    await synced();
    assert.equal(await title(), '', 'offered already');
    await saveAsks('renamed2');
  });

  test('tags set in the Atlas do not take the newer version as this window\'s own', async () => {
    await edited('tagged');
    outside('tagged');
    await synced();
    await answer(/The file changed on disk/, /Decide later/);
    await h.click('#app-mark');
    await h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return !!s && !s.busy && s.tiles.length > 0; })`, 10000);
    const { screen } = (await stillDesk(h)).tiles.find((tile) => tile.name === 'tagged');
    await h.tap(screen.x + screen.w / 2, screen.y + screen.h / 2, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => /Tags/.test(b.textContent)).click()`);
    await h.until(`document.activeElement?.classList.contains('atlas-tags')`);
    await h.evaluate(`(() => { const input = document.activeElement; input.value = 'bias'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`/the file has the tags now/.test(document.getElementById('log').textContent)`);
    assert.deepEqual(file('tagged').tags, ['bias']);
    await saveAsks('tagged');
    await h.click('#atlas-close');
    await h.until(`document.getElementById('atlas').hidden`);
  });

  test('a history change does not write the version read earlier over a newer file', async () => {
    await edited('pinned');
    await session('await m.saveCircuit();');
    await h.key('Y');
    await h.until(`!!document.querySelector('.history-entry .history-remove')`);
    await h.evaluate(`window.__run('add resistor R10 --at 2400 400')`);
    outside('pinned');
    await synced();
    await answer(/The file changed on disk/, /Decide later/);
    const entries = file('pinned').history.entries.length;
    await h.click('.history-entry .history-remove');
    await h.until(`/Cannot change the history/.test(document.getElementById('log').textContent)`);
    assert.equal(file('pinned').notes, 'Written outside');
    assert.equal(file('pinned').history.entries.length, entries);
    // The list was read again: now the change goes in, and Save still asks.
    await h.until(`/changed outside/.test(document.querySelector('.history-message').textContent)`);
    await h.click('.history-entry .history-remove');
    await h.until(`/Removed the save point/.test(document.getElementById('log').textContent)`);
    assert.equal(file('pinned').notes, 'Written outside');
    await saveAsks('pinned');
    await h.key('Y');
  });

  test('what the windows show does not bring back a file that was deleted', async () => {
    // Deleted (or renamed) in another window or in a file manager.
    await h.open('gone');
    await synced();
    const calculate = async (line) => {
      await h.until(`!!document.querySelector('.calculator-window:not([hidden])')`);
      await h.evaluate(`(() => { const field = document.querySelector('.calculator-line'); field.value = '${line}'; field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    };
    await h.key('E');
    await calculate('6*7');
    rmSync(pathOf('gone'));
    await session('await m.saveWindowState();');
    assert.equal(existsSync(pathOf('gone')), false, 'not as the window is hidden');
    await h.evaluate(`window.__run('add resistor R9 --at 2400 0')`);
    await session(`m.requestDocumentAction('Opening "next"', () => { window.__discarded = true; });`);
    await h.evaluate(`document.querySelector('#switch-dialog button[value="discard"]').click()`);
    await h.until('window.__discarded === true');
    assert.equal(existsSync(pathOf('gone')), false, 'not as the changes are discarded');
    // Save is the way to write it again.
    await session('await m.saveCircuit();');
    assert.equal(existsSync(pathOf('gone')), true);
    await h.key('E');
  });

  test('a design renamed in the Atlas is relinked in the open design too, its other changes still unsaved', async () => {
    await h.open('system');
    await h.evaluate(`window.__run('link R1 part')`);
    await session('await m.saveCircuit();');
    await h.evaluate(`window.__run('add resistor R9 --at 2400 0')`);
    await session(`await m.renameDesign(${JSON.stringify(pathOf('part'))}, 'part2');`);
    await synced();
    assert.equal(await title(), '', 'no question about this window\'s own write');
    assert.equal(await design(`editor.circuit.components.get('R1').link`), 'part2');
    assert.equal(file('system').components.some((c) => c.refdes === 'R9'), false);
    assert.equal(await session('return m.hasUnsavedChanges();'), true);
    await session('await m.saveCircuit();');
    const written = file('system').components;
    assert.equal(written.find((c) => c.refdes === 'R1').link, 'part2');
    assert.ok(written.some((c) => c.refdes === 'R9'));
  });

  test('a rename follows the links to that design, not those to a design of the same name in a different folder', async () => {
    const linked = (state, link) => ({ ...state, components: state.components.map((c) => (c.refdes === 'R1' ? { ...c, link } : c)) });
    const linkIn = (path) => JSON.parse(readFileSync(path, 'utf8')).components.find((c) => c.refdes === 'R1').link;
    const copy = join(h.workspace, '..', 'copy');
    mkdirSync(copy);
    for (const [name, state] of [['chip', linked(twoResistors(), 'cell')], ['cell', twoResistors()]]) {
      for (const folder of [h.workspace, copy]) writeFileSync(join(folder, `${name}.json`), JSON.stringify(state));
    }
    // The design of the other folder was opened before: it is in the list.
    await session(`await m.openDocumentPath(${JSON.stringify(join(copy, 'chip.json'))});`);
    await h.open('cell');
    await session(`await m.renameDesign(${JSON.stringify(pathOf('cell'))}, 'cell2');`);
    assert.equal(linkIn(pathOf('chip')), 'cell2');
    assert.equal(linkIn(join(copy, 'chip.json')), 'cell', 'the cell beside it has its name still');
    // The cell of the other folder in the list too: the links here still follow.
    await session(`await m.openDocumentPath(${JSON.stringify(join(copy, 'cell.json'))});`);
    await session(`await m.renameDesign(${JSON.stringify(pathOf('cell2'))}, 'cell');`);
    await session(`await m.renameDesign(${JSON.stringify(pathOf('cell'))}, 'cell3');`);
    assert.equal(linkIn(pathOf('chip')), 'cell3');
    assert.equal(linkIn(join(copy, 'chip.json')), 'cell');
  });

  test('a save answered after a different design was opened leaves the one opened alone', async () => {
    for (const write of ['m.saveCircuit()', `m.renameDesign(${JSON.stringify(pathOf('slow'))}, 'slow2')`]) {
      await edited('slow');
      await session(`
        const { save } = m.persistence;
        const held = new Promise((resolve) => { window.__release = resolve; });
        m.persistence.save = async (...args) => { m.persistence.save = save; const answer = await save(...args); await held; return answer; };
        window.__writing = ${write};
      `);
      await h.open('next');
      await h.evaluate(`(async () => { window.__release(); await window.__writing; return true; })()`);
      assert.deepEqual(await design(`[editor.currentCircuitName, editor.currentDocumentPath, document.getElementById('circuit-name').value]`), ['next', pathOf('next'), 'next']);
      assert.equal(await session('return m.hasUnsavedChanges();'), false);
    }
    assert.ok(file('slow2').components.some((c) => c.refdes === 'R9'), 'the save went in');
  });

  test('two saves at once follow each other: Save does not ask about its own file', async () => {
    await edited('twice');
    const both = await session(`
      const saves = Promise.all([m.saveCircuit(), m.saveCircuit()]);
      return Promise.race([saves, new Promise((resolve) => setTimeout(resolve, 3000, 'no answer'))]);
    `);
    assert.equal(await title(), '');
    assert.deepEqual(both, [true, true]);
    assert.equal(await session('return m.hasUnsavedChanges();'), false);
  });

  test('Ctrl+S held down saves one time', async () => {
    await edited('twice');
    await session(`
      const { save } = m.persistence;
      window.__saves = 0;
      m.persistence.save = (...args) => { window.__saves += 1; return save(...args); };
    `);
    await h.key('s', { ctrlKey: true });
    for (let i = 0; i < 5; i++) await h.key('s', { ctrlKey: true, repeat: true });
    await session('await m.saveCircuit();');
    assert.equal(await h.evaluate('window.__saves'), 2);
  });

  test('a design that opens slowly does not replace the one asked for after it', async () => {
    for (const [then, path] of [[`m.openDocumentPath(${JSON.stringify(pathOf('next'))})`, pathOf('next')], ['m.startNewDocument()', null]]) {
      await h.open('clean');
      const opened = await session(`
        const { load } = m.persistence;
        let release;
        const held = new Promise((resolve) => { release = resolve; });
        m.persistence.load = async (...args) => { m.persistence.load = load; const answer = await load(...args); await held; return answer; };
        const slow = m.openDocumentPath(${JSON.stringify(pathOf('switched'))});
        await ${then};
        release();
        return slow;
      `);
      assert.equal(opened, false);
      assert.equal(await design('editor.currentDocumentPath'), path);
    }
  });

  test('a new design does not show the time of the active design\'s file', async () => {
    await h.open('clean');
    await fetch(`http://127.0.0.1:${h.port}/api/active`, { method: 'PUT', body: JSON.stringify({ active: 'clean' }) });
    await synced();
    await session('m.startNewDocument();');
    await synced();
    await session('m.renderSaveState();');
    assert.equal(await design('editor.lastSeenRevision'), null);
    assert.equal(await h.evaluate(`document.getElementById('status-modified').hidden`), true);
  });

  test('the unsaved-changes prompt closed without an answer keeps the design, after an earlier Discard', async () => {
    await edited('clean');
    await h.open('next');
    await edited('clean');
    await h.click('#btn-new-document');
    await h.evaluate(`document.getElementById('switch-dialog').close()`);
    await h.settle();
    assert.equal(await design(`editor.circuit.components.has('R9')`), true);
  });

  test('a file changed while the window was closed: the draft is kept, and the newer version is offered', async () => {
    await edited('drafted');
    let again = await reload();
    outside('drafted');
    await again();
    await synced();
    await answer(/The file changed on disk/, /Decide later/);
    await saveAsks('drafted');
    // With nothing unsaved, the window takes the newer file.
    await h.open('clean');
    await synced();
    again = await reload();
    outside('clean');
    await again();
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes === 'Written outside')`);
  });

  test('an app that a phone ended opens again at once with its unsaved changes', async () => {
    await edited('ended');
    await session('m.flushDraft();');
    // An ended app says nothing: its status reads as an open window. The app
    // that starts then is a new window.
    await h.evaluate(`(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) { if (!/"closed":true/.test(value)) set.call(this, key, value); };
      sessionStorage.clear();
    })()`);
    await (await reload())();
    assert.equal(await design(`editor.currentCircuitName`), 'ended');
    assert.equal(await design(`editor.circuit.components.has('R9')`), true);
    assert.equal(await h.evaluate(`document.getElementById('dirty-dot').hidden`), false);
  });

  test('Ctrl+S saves with the focus in a field too', async () => {
    await edited('typed');
    await h.evaluate(`(() => { const input = document.getElementById('circuit-name'); input.focus(); input.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true })); })()`);
    const saved = () => file('typed').components.some((c) => c.refdes === 'R9');
    for (let i = 0; i < 50 && !saved(); i++) await sleep(50);
    assert.ok(saved());
  });

  test('browser-only: a file changed while the page was closed is loaded, or Save asks', async () => {
    const folder = `(await (await navigator.storage.getDirectory()).getDirectoryHandle('designs', { create: true }))`;
    await h.send('Page.addScriptToEvaluateOnNewDocument', { source: `window.showDirectoryPicker = async () => ${folder};` });
    const put = (name, state) => h.evaluate(`(async () => { const writable = await (await ${folder}.getFileHandle('${name}.json', { create: true })).createWritable(); await writable.write(${JSON.stringify(JSON.stringify(state))}); await writable.close(); })()`);
    const notesOf = async (name) => JSON.parse(await h.evaluate(`(async () => (await (await ${folder}.getFileHandle('${name}.json')).getFile()).text())()`)).notes;
    const newer = { ...twoResistors(), notes: 'Written outside' };
    const openHere = async (name) => {
      await session(`m.openDocumentPath('browser://designs/${name}.json');`);
      await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => m.editor.currentCircuitName === '${name}')`);
    };
    await (await reload('?browser-only=1'))();
    await put('one', twoResistors());
    await put('two', twoResistors());
    await session('await m.chooseWorkspaceFolder();');
    await openHere('one');
    let again = await reload('?browser-only=1');
    // The private folder belongs to the origin: its page writes it.
    await h.send('Page.navigate', { url: `http://127.0.0.1:${h.port}/icon.svg` });
    await h.until(`location.pathname === '/icon.svg' && document.readyState === 'complete'`);
    await put('one', newer);
    await again();
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes === 'Written outside')`);
    await openHere('two');
    await h.evaluate(`window.__run('add resistor R9 --at 2400 0')`);
    await put('two', newer);
    again = await reload('?browser-only=1');
    await again();
    assert.equal(await design(`editor.circuit.components.has('R9')`), true);
    await session('m.saveCircuit();');
    await answer(/Overwrite the newer file/, /Cancel/);
    assert.equal(await notesOf('two'), 'Written outside');
  });
});
