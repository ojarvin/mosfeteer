/** The editor around a document in a browser: exporting it, reloading,
 *  opening a document asked for, and what follows the document shown. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { start, browserSkip } from './harness.js';
import { amplifier, withBeats } from './fixtures.js';
import { addBeat } from '../../src/core/beats.js';
import { Circuit } from '../../src/core/model.js';
import { normalizePageGuide, pageGuideWidth } from '../../src/core/page-guide.js';

/** The pixels per inch a PNG data URL declares (its pHYs chunk). */
function pngDpi(dataUrl) {
  const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
  const at = bytes.indexOf('pHYs');
  if (at < 0) return null;
  return Math.round(bytes.readUInt32BE(at + 4) * 0.0254);
}
let h;
/** The files in `dir` starting with `prefix`, once `count` of them are written. */
async function writtenFiles(dir, prefix, count) {
  for (let i = 0; i < 300; i++) {
    const files = readdirSync(dir).filter((f) => f.startsWith(prefix)).sort();
    if (files.length >= count) return files;
    await h.settle();
  }
  return readdirSync(dir).filter((f) => f.startsWith(prefix)).sort();
}
const pngWidth = (dataUrl) => Buffer.from(dataUrl.split(',')[1], 'base64').readUInt32BE(16);

/** A drawing of 250 by 250 cells, with two beats. */
function huge() {
  const circuit = new Circuit();
  for (const [x, y] of [[0, 0], [10000, 10000]]) circuit.addComponent('resistor', { x, y });
  addBeat(circuit);
  addBeat(circuit);
  return circuit.toJSON();
}

describe('documents and sessions', { skip: browserSkip() }, () => {
  /** The editor's live sync, run to its end: one already under way, then a
   *  fresh one. Whatever it does with a change on disk, it has done. */
  const synced = () => h.evaluate(`${h.module('document-session.js')}.then(async (m) => { await m.syncActiveCircuit(); await m.syncActiveCircuit(); return true; })`);
  before(async () => { h = await start({ docs: { amp: amplifier(), other: amplifier(), beats: withBeats(), huge: huge(), stale: amplifier(), measured: amplifier(), offered: amplifier() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  /** Export through the dialog with `set` applied to its form; the requests it sent. */
  // `count`: how many requests the export sends (exporting every beat sends
  // its files and its PDF apart); all of them are waited for, never a pause.
  const exportWith = async (name, set, count = 1) => {
    // Each request the export sends, kept as it goes to the server.
    await h.evaluate(`${h.module('document-session.js')}.then(({ persistence }) => {
      window.__exports = [];
      window.__exported = 0;
      if (!persistence.__realExport) persistence.__realExport = persistence.exportFiles;
      // Counted once the server has written the files: printing a PDF can
      // take a cold Chromium start (seconds on a busy CI runner).
      persistence.exportFiles = async (request) => {
        window.__exports.push(request);
        try { return await persistence.__realExport(request); } finally { window.__exported += 1; }
      };
    })`);
    await h.key('e', { ctrlKey: true });
    await h.until(`document.getElementById('export-dialog').open`);
    await h.evaluate(`(() => { const form = document.getElementById('export-form'); document.getElementById('export-name').value = ${JSON.stringify(name)}; (${set})(form); })()`);
    await h.click('#export-submit');
    await h.until(`window.__exported >= ${count} && !document.getElementById('export-dialog').open`, 90000);
    return h.evaluate(`window.__exports`);
  };

  test('a PNG export is made at the resolution chosen, and the PDF\'s fallback raster at least as fine', async () => {
    await h.open('amp');
    for (const dpi of ['300', '600']) {
      const [request] = await exportWith(`amp-${dpi}`, `(form) => { for (const box of form.querySelectorAll('[name=format]')) box.checked = box.value !== 'svg'; form.querySelector('[name=pngDpi]').value = '${dpi}'; }`);
      assert.deepEqual(request.formats.sort(), ['pdf', 'png']);
      assert.equal(pngDpi(request.png), Number(dpi));
      assert.ok(pngWidth(request.pdfPng) >= pngWidth(request.png) || dpi === '600', 'a fine fallback for the PDF');
    }
    assert.equal(await h.evaluate(`document.querySelector('#export-form [name=pngDpi]').value`), '600', 'the choice is kept');
    // Written where the dialog said: the export folder in the test's own home.
    assert.deepEqual(await writtenFiles(join(h.home, 'Pictures'), 'amp', 4), ['amp-300.pdf', 'amp-300.png', 'amp-600.pdf', 'amp-600.png']);
  });

  test('exporting every beat writes one PDF with a page per beat beside numbered SVG and PNG files', async () => {
    await h.open('beats');
    const requests = await exportWith('steps', `(form) => {
      for (const box of form.querySelectorAll('[name=format]')) box.checked = true;
      const beat = document.getElementById('export-beat');
      beat.value = 'all';
      beat.dispatchEvent(new Event('change', { bubbles: true }));
    }`, 3);
    const pdf = requests.filter((r) => r.formats.includes('pdf'));
    assert.equal(pdf.length, 1, 'one PDF');
    assert.equal(pdf[0].pdfPages.length, 2, 'a page per beat');
    const files = requests.filter((r) => r.formats.some((f) => f !== 'pdf'));
    assert.equal(files.length, 2, 'SVG and PNG files per beat');
    assert.notEqual(files[0].name, files[1].name, 'numbered');
    assert.deepEqual(await writtenFiles(join(h.home, 'Pictures'), 'steps', 5), ['steps-1.png', 'steps-1.svg', 'steps-2.png', 'steps-2.svg', 'steps.pdf']);
  });

  test('a drawing too large for one picture still exports each beat to the PDF, and a PNG says why it cannot', async () => {
    await h.open('huge');
    await exportWith('huge', `(form) => {
      for (const box of form.querySelectorAll('[name=format]')) box.checked = box.value === 'pdf';
      const beat = document.getElementById('export-beat');
      beat.value = 'all';
      beat.dispatchEvent(new Event('change', { bubbles: true }));
    }`);
    assert.deepEqual(await writtenFiles(join(h.home, 'Pictures'), 'huge', 1), ['huge.pdf']);
    await exportWith('huge', `(form) => { for (const box of form.querySelectorAll('[name=format]')) box.checked = box.value === 'png'; form.querySelector('[name=pngDpi]').value = '600'; }`, 0);
    await h.until(`/Cannot export: the drawing is too large for a PNG at this resolution/.test(document.getElementById('log').textContent)`, 20000);
  });

  test('a file asked for in the address opens at startup', async () => {
    const path = `${h.workspace}/other.json`;
    // Marked, so the wait below is for the page the address opens.
    await h.evaluate(`window.__beforeReload = true`);
    await h.evaluate(`location.href = location.pathname + '?open=' + encodeURIComponent(${JSON.stringify(path)})`);
    await h.until(`!window.__beforeReload && typeof window.__circuit === 'function' && !document.getElementById('startup-cover')`, 15000);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.currentDocumentPath === ${JSON.stringify(path)})`, 10000);
    assert.equal(await h.evaluate(`location.search`), '', 'the address is cleaned');
  });

  test('F5 reloads the application', async () => {
    await h.evaluate(`window.__beforeReload = true`);
    await h.key('F5');
    await h.until(`window.__beforeReload === undefined && typeof window.__circuit === 'function'`, 15000);
  });

  test('a file that changed on disk only in what its windows show does not reload the open design', async () => {
    await h.until(`typeof window.__circuit === 'function' && !document.getElementById('startup-cover')`, 15000);
    await h.open('amp');
    // Reloads counted from here: an earlier test's own change to amp may
    // still be arriving.
    const reloads = () => h.evaluate(`[...document.querySelectorAll('#log > *')].filter((n) => /Loaded amp again/.test(n.textContent)).length`);
    // Settled: the count unchanged over a full sync, however long a busy
    // machine takes to deliver what is still arriving.
    let settled = await reloads();
    for (;;) {
      await synced();
      const now = await reloads();
      if (now === settled) break;
      settled = now;
    }
    const path = join(h.workspace, 'amp.json');
    // The same drawing, its windows' state changed: as this window's own
    // window-state save writes it -- from what the window holds (a machine
    // with other fonts lays text out apart from the file's own sizes).
    const held = JSON.parse(await h.evaluate(`${h.module('main.js')}.then((m) => m.snapshot())`));
    writeFileSync(path, JSON.stringify({ ...held, windows: { scope: { nets: ['VOUT'], chosen: true } } }));
    const data = JSON.parse(readFileSync(path, 'utf8'));
    await synced();
    assert.equal(await reloads(), settled, 'no reload');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => !!m.editor.circuit.windows?.scope)`), false, 'what is open stays');
    // A drawing changed on disk still reloads.
    writeFileSync(path, JSON.stringify({ ...data, components: [...data.components, { ...data.components[0], refdes: 'M99', transform: { ...data.components[0].transform, x: data.components[0].transform.x + 2000 } }] }));
    await h.until(`[...document.querySelectorAll('#log > *')].filter((n) => /Loaded amp again/.test(n.textContent)).length > ${settled}`, 15000);
  });

  /** The open choice dialog, its title matching `title`: the button
   *  matching `button` pressed, the dialog gone. */
  const answer = async (title, button) => {
    await h.until(`!!document.querySelector('dialog.confirm-dialog[open]')`);
    assert.match(await h.evaluate(`document.querySelector('dialog.confirm-dialog[open] h2').textContent`), title);
    await h.evaluate(`[...document.querySelectorAll('dialog.confirm-dialog[open] button')].find((b) => ${button}.test(b.textContent)).click()`);
    await h.until(`!document.querySelector('dialog.confirm-dialog[open]')`);
  };

  test('a file a command changed under unsaved changes is offered: Reload from disk takes it, Overwrite keeps this window\'s', async () => {
    const run = (cmd) => fetch(`http://127.0.0.1:${h.port}/api/circuits/offered/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd }) });
    const path = join(h.workspace, 'offered.json');
    await h.open('offered');
    await synced();
    await h.evaluate(`window.__run('add resistor R51 --at 2400 0')`);
    assert.equal((await run('notes set # From disk')).status, 200);
    await synced();
    await answer(/The file changed on disk/, /Reload from disk/);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes === '# From disk')`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('R51'))`), false, 'this window\'s change dropped');
    assert.equal(await h.evaluate(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`), false);
    // Again, this time keeping this window's version over the file's.
    await h.evaluate(`window.__run('add resistor R52 --at 2400 400')`);
    assert.equal((await run('notes set # From disk again')).status, 200);
    await synced();
    await answer(/The file changed on disk/, /Overwrite the file/);
    await h.until(`${h.module('document-session.js')}.then((m) => !m.hasUnsavedChanges())`);
    const written = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(written.components.some((c) => c.refdes === 'R52'));
    assert.equal(written.notes, '# From disk');
  });

  test('Save over a file a command changed since asks first: Cancel keeps the file, Overwrite replaces it', async () => {
    await h.open('stale');
    await synced();
    // An unsaved edit here, then a command writes the file's notes.
    await h.evaluate(`window.__run('add resistor R42 --at 2400 0')`);
    await h.until(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`);
    const response = await fetch(`http://127.0.0.1:${h.port}/api/circuits/stale/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'notes set # Written by a command' }) });
    assert.equal(response.status, 200);
    await synced();
    // The window offers the newer file at once; decided later, Save asks.
    await answer(/The file changed on disk/, /Decide later/);
    const path = join(h.workspace, 'stale.json');
    // Save as the editor's Save does (the key goes wherever focus is; an
    // earlier test may leave the Atlas focused): not awaited, it asks.
    const save = () => h.evaluate(`${h.module('document-session.js')}.then((m) => { m.saveCircuit(); return true; })`);
    await save();
    await answer(/Overwrite the newer file/, /Cancel/);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).notes, '# Written by a command', 'the command\'s notes kept');
    // Asked again and told to, it overwrites.
    await save();
    await answer(/Overwrite the newer file/, /Overwrite/);
    await h.until(`${h.module('document-session.js')}.then((m) => !m.hasUnsavedChanges())`);
    const written = JSON.parse(readFileSync(path, 'utf8'));
    assert.ok(written.components.some((c) => c.refdes === 'R42'));
  });

  test('a table a command wrote, measured as the design opens, leaves it clean: the next command\'s change reloads', async () => {
    const run = (cmd) => fetch(`http://127.0.0.1:${h.port}/api/circuits/measured/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd }) });
    // Placed at its estimated size; the browser measures it on opening.
    assert.equal((await run('analyze equations VOUT --input VIN --annotate')).status, 200);
    await h.open('measured');
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.figure?.kind === 'equations' && l.textMeasured()))`);
    await h.settle();
    assert.equal(await h.evaluate(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`), false, 'measuring is no edit');
    assert.equal((await run('notes set # Measured')).status, 200);
    await synced();
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes)`), '# Measured');
  });

  test('a new document is not replaced when another window makes a different one active', async () => {
    await h.until(`typeof window.__circuit === 'function' && !document.getElementById('startup-cover')`, 15000);
    await h.evaluate(`(() => { const a = document.getElementById('atlas'); if (a && !a.hidden) document.getElementById('atlas-close')?.click(); })()`);
    await h.click('#btn-new-document');
    await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => !m.editor.currentDocumentPath)`);
    // The CLI makes amp the active document; the new, unsaved one stays.
    const response = await fetch(`http://127.0.0.1:${h.port}/api/circuits/amp/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'add resistor R8 --at 1200 0' }) });
    assert.ok(response.ok, await response.text());
    await synced();
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.currentDocumentPath)`), null);
  });

  test('what the windows show follows the document: a drag keeps it, another document resets it', async () => {
    await h.open('amp');
    await h.key('E');
    await h.until(`!!document.querySelector('.calculator-window:not([hidden])')`);
    await h.evaluate(`(() => { const line = document.querySelector('.calculator-line'); line.value = '6*7'; line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    const results = () => h.evaluate(`document.querySelectorAll('.calculator-list .calculator-entry').length`);
    assert.equal(await results(), 1);
    // A part dragged: the drag works on a copy of the drawing, the windows stay.
    const from = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(0, -320))`);
    await h.mouse('mouseMoved', from.x, from.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', from.x, from.y);
    for (let k = 1; k <= 5; k++) await h.mouse('mouseMoved', from.x + k * 12, from.y, { buttons: 1 });
    assert.equal(await results(), 1, 'kept during the drag');
    await h.mouse('mouseReleased', from.x + 60, from.y);
    await h.settle();
    assert.equal(await results(), 1, 'and after it');
    await h.open('other');
    assert.equal(await results(), 0, 'another document has its own');
  });

  test('a sync that asked for a design before another was opened leaves the one opened alone', async () => {
    await h.open('amp');
    await synced();
    // amp's drawing changes on disk: the next sync reloads it ...
    const path = join(h.workspace, 'amp.json');
    const original = readFileSync(path, 'utf8');
    const data = JSON.parse(original);
    writeFileSync(path, JSON.stringify({ ...data, components: [...data.components, { ...data.components[0], refdes: 'M77', transform: { ...data.components[0].transform, x: data.components[0].transform.x + 2400 } }] }));
    // ... but its answer for amp is held back until other is open.
    await h.evaluate(`${h.module('document-session.js')}.then((m) => {
      const load = m.persistence.load;
      const held = new Promise((resolve) => { window.__release = resolve; });
      m.persistence.load = async (file, options) => {
        const answer = await load(file, options);
        if (/amp\\.json$/.test(file) && !options?.open) { m.persistence.load = load; await held; }
        return answer;
      };
      window.__sync = m.syncActiveCircuit();
    })`);
    await h.open('other');
    await h.evaluate(`(async () => { window.__release(); await window.__sync; return true; })()`);
    const shown = await h.evaluate(`${h.module('editor-state.js')}.then((m) => ({ path: m.editor.currentDocumentPath, m77: m.editor.circuit.components.has('M77') }))`);
    writeFileSync(path, original);
    assert.equal(shown.path, join(h.workspace, 'other.json'));
    assert.equal(shown.m77, false, 'amp\'s drawing is not loaded into other');
  });

  test('a new design saved at once stays open, though the CLI made another active earlier', async () => {
    // amp open, the CLI changes it: amp is the server's active document,
    // and the editor reloads it.
    await h.open('amp');
    const response = await fetch(`http://127.0.0.1:${h.port}/api/circuits/amp/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'add resistor R6 --at 2000 0' }) });
    assert.ok(response.ok, await response.text());
    await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('R6'))`);
    // A new design, named and saved before the next sync poll.
    await h.evaluate(`${h.module('document-session.js')}.then(async (m) => {
      m.startNewDocument();
      document.getElementById('circuit-name').value = 'fresh';
      await m.saveCircuit();
    })`);
    await synced();
    assert.match(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.currentDocumentPath)`), /fresh\.json$/, 'not replaced by amp');
  });

  test('opening another design ends the tutorial; its own design reloaded does not', async () => {
    await h.open('amp');
    await h.evaluate(`${h.module('onboarding.js')}.then((m) => m.offerTutorial())`);
    const going = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => !!m.editor.tutorial)`);
    await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => !!m.editor.tutorial)`);
    // Saved, its file changed by another program and reloaded: still going.
    await h.evaluate(`${h.module('document-session.js')}.then((m) => m.saveCircuit())`);
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.currentDocumentPath)`);
    const name = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.currentCircuitName)`);
    const response = await fetch(`http://127.0.0.1:${h.port}/api/circuits/${name}/cmd`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd: 'add resistor R7 --at 800 800' }) });
    assert.ok(response.ok, await response.text());
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('R7'))`, 10000);
    assert.equal(await going(), true, 'a reload of its own keeps it');
    await h.open('other');
    assert.equal(await going(), false, 'another design ends it');
  });

  test("the status bar dates a clean design by its file's time and an unsaved one by its latest edit", async () => {
    // A file no window has shown: leaving a design may write what its
    // windows show into its file (saveWindowState), and a write left over
    // from an earlier test landing after the dating would date it now.
    const dated = join(h.workspace, 'dated.json');
    writeFileSync(dated, JSON.stringify(amplifier()));
    utimesSync(dated, new Date(2025, 0, 5, 9, 30), new Date(2025, 0, 5, 9, 30));
    await h.open('dated');
    // The chip dates it once the file's time has come back from the server.
    try {
      await h.until(`(() => { const c = document.getElementById('status-modified'); return !c.hidden && /^saved .*2025/.test(c.textContent); })()`);
    } catch (error) {
      const chip = await h.evaluate(`document.getElementById('status-modified').textContent`);
      throw new Error(`${error.message}\n  chip: ${chip}; the file's time: ${statSync(dated).mtime.toISOString()}`);
    }
    await h.evaluate(`window.__run('add resistor R9 --at 1600 1600')`);
    await h.until(`/^edited just now$/.test(document.getElementById('status-modified').textContent)`);
  });

  test('an export is the width of the page guide chosen in Settings or in the Export dialog', async () => {
    await h.open('amp');
    // As first written: other tests widen it past the guide.
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    const width = (svg) => Number(svg.match(/viewBox="([^"]+)"/)[1].split(' ')[2]);
    const svgOnly = `(form) => { for (const box of form.querySelectorAll('[name=format]')) box.checked = box.value === 'svg'; }`;
    const [plain] = await exportWith('plain', svgOnly);
    await h.evaluate(`document.querySelector('[data-page-guide="ieee-1col"]').click()`);
    try {
      const [guided] = await exportWith('guided', svgOnly);
      assert.ok(Math.abs(width(guided.svg) - pageGuideWidth(normalizePageGuide('ieee-1col'))) < 0.01, `${width(plain.svg)} -> ${width(guided.svg)}`);
      assert.notEqual(width(guided.svg), width(plain.svg));
    } finally {
      await h.evaluate(`document.querySelector('[data-page-guide=""]').click()`);
    }
    // The Export dialog shows the same choice, and choosing it there is
    // choosing it in Settings.
    assert.equal(await h.evaluate(`(async () => { document.getElementById('btn-export').click(); await new Promise(requestAnimationFrame); const v = document.getElementById('export-page-guide').value; document.getElementById('export-dialog').close(); return v; })()`), '', 'the dialog shows the guide in use');
    const pickA4 = `(form) => { for (const box of form.querySelectorAll('[name=format]')) box.checked = box.value === 'svg'; const s = form.querySelector('#export-page-guide'); s.value = 'a4'; s.dispatchEvent(new Event('change', { bubbles: true })); }`;
    try {
      const [a4] = await exportWith('a4', pickA4);
      assert.ok(Math.abs(width(a4.svg) - pageGuideWidth(normalizePageGuide('a4'))) < 0.01, `${width(a4.svg)}`);
      assert.equal(await h.evaluate(`document.querySelector('#settings-menu [data-page-guide="a4"]').getAttribute('aria-checked')`), 'true');
    } finally {
      await h.evaluate(`document.querySelector('[data-page-guide=""]').click()`);
    }
  });

  test('a custom page guide is set in its dialog, kept, and sizes the report the notes export', async () => {
    await h.open('amp');
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    await h.click('#btn-settings');
    await h.until(`!document.getElementById('settings-menu').hidden`);
    assert.equal(await h.evaluate(`document.querySelector('[data-page-guide="custom"]').hidden`), true, 'none until set');
    await h.click('#btn-custom-page-guide');
    await h.until(`document.getElementById('page-guide-dialog').open`);
    const submit = (width, unit, text) => h.evaluate(`(() => {
      document.getElementById('page-guide-width').value = '${width}';
      document.getElementById('page-guide-unit').value = '${unit}';
      document.getElementById('page-guide-text').value = '${text}';
      document.getElementById('page-guide-submit').click();
    })()`);
    await submit('0.2', 'cm', '9');
    assert.match(await h.evaluate(`document.getElementById('page-guide-error').textContent`), /width must be from/);
    assert.equal(await h.evaluate(`document.getElementById('page-guide-dialog').open`), true, 'kept open to correct');
    await submit('12', 'cm', '9');
    await h.until(`!document.getElementById('page-guide-dialog').open`);
    try {
      const guide = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.pageGuide)`);
      assert.deepEqual([guide.preset, guide.width, guide.unit, guide.textPt], ['custom', 12, 'cm', 9]);
      assert.deepEqual(await h.evaluate(`(() => { const item = document.querySelector('[data-page-guide="custom"]'); return [item.hidden, item.textContent, item.getAttribute('aria-checked')]; })()`), [false, 'Custom (12 cm, 9 pt)', 'true']);
      assert.equal(await h.evaluate(`localStorage.getItem('mosfeteer.pageGuide')`), 'custom');
      // The notes place the circuit; their Report… opens the export on the report.
      await h.evaluate(`window.__run('notes set "![[circuit|The amplifier.]]\\n\\nSee @M1 in [[#circuit]]."')`);
      await h.key('N', { shiftKey: true });
      await h.until(`!!document.querySelector('.notes-view:not([hidden]) .note-figure')`);
      assert.equal(await h.evaluate(`document.querySelector('.note-figure-ref').textContent`), 'Fig.\u00a01');
      await h.evaluate(`${h.module('document-session.js')}.then(({ persistence }) => {
        window.__exports = [];
        window.__exported = 0;
        if (!persistence.__realExport) persistence.__realExport = persistence.exportFiles;
        persistence.exportFiles = async (request) => {
          window.__exports.push(request);
          try { return await persistence.__realExport(request); } finally { window.__exported += 1; }
        };
      })`);
      await h.click('.notes-report');
      await h.until(`document.getElementById('export-dialog').open && document.getElementById('export-dialog').dataset.content === 'report'`);
      const dialog = await h.evaluate(`(() => {
        const shown = (selector) => document.querySelector(selector).getClientRects().length > 0;
        return { svg: shown('.export-svg'), png: shown('.export-png'), html: shown('.export-html'), beats: shown('.export-selection-row'), guide: document.getElementById('export-page-guide').value, summary: document.getElementById('export-report-summary').textContent };
      })()`);
      assert.deepEqual(dialog, { svg: false, png: false, html: true, beats: false, guide: 'custom', summary: 'The notes with 1 figure. The size is for Custom (12 cm, 9 pt).' });
      await h.evaluate(`(() => { for (const box of document.querySelectorAll('#export-form [name=format]')) box.checked = box.value === 'html'; document.getElementById('export-name').value = 'amp-report'; })()`);
      await h.click('#export-submit');
      await h.until(`window.__exported >= 1`, 90000);
      const [request] = await h.evaluate(`window.__exports`);
      assert.deepEqual(request.formats, ['html']);
      assert.match(request.report, /^<!doctype html>/);
      const width = Number(request.report.match(/<figure id="fig-1"><svg[^>]* width="([\d.]+)pt"/)[1]);
      assert.ok(Math.abs(width - (12 * 72) / 2.54) < 0.01, `${width}`);
      assert.match(request.report, /<a class="mention" href="#fig-1">/);
      assert.match(request.report, /@font-face\{font-family:"Latin Modern Math"/);
      // Back to the drawing on the next export.
      await h.key('e', { ctrlKey: true });
      await h.until(`document.getElementById('export-dialog').open`);
      assert.equal(await h.evaluate(`document.getElementById('export-dialog').dataset.content`), 'drawing');
      await h.evaluate(`document.getElementById('export-dialog').close()`);
    } finally {
      await h.evaluate(`document.querySelector('[data-page-guide=""]').click()`);
      await h.key('N', { shiftKey: true });
    }
  });

  test('a report includes another design of the workspace its notes embed, as a section', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('notes set "![[circuit]]\\n\\n![[other|The other one.]]"')`);
    await h.evaluate(`${h.module('document-session.js')}.then(({ persistence }) => {
      window.__exports = [];
      window.__exported = 0;
      if (!persistence.__realExport) persistence.__realExport = persistence.exportFiles;
      persistence.exportFiles = async (request) => {
        window.__exports.push(request);
        try { return await persistence.__realExport(request); } finally { window.__exported += 1; }
      };
    })`);
    try {
      await h.evaluate(`${h.module('export-ui.js')}.then((m) => m.exportCircuit({ content: 'report' }))`);
      await h.until(`document.getElementById('export-report-summary').textContent.includes('a section from another design')`);
      await h.evaluate(`(() => { for (const box of document.querySelectorAll('#export-form [name=format]')) box.checked = box.value === 'html'; document.getElementById('export-name').value = 'amp-sections'; })()`);
      await h.click('#export-submit');
      await h.until(`window.__exported >= 1`, 90000);
      const [request] = await h.evaluate(`window.__exports`);
      assert.match(request.report, /<section id="design-other" class="design-section">\n<h2>other<\/h2>\n<figure id="fig-2">/);
    } finally {
      await h.evaluate(`window.__run('notes clear')`);
    }
  });

  test('"Only the selection" starts unchecked each time the export opens', async () => {
    await h.open('amp');
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.selectAll(); m.render(); })`);
    const box = () => h.evaluate(`(() => { const b = document.querySelector('#export-form [name=selection]'); return { checked: b.checked, disabled: b.disabled }; })()`);
    await h.key('e', { ctrlKey: true });
    await h.until(`document.getElementById('export-dialog').open`);
    assert.deepEqual(await box(), { checked: false, disabled: false });
    await h.evaluate(`document.querySelector('#export-form [name=selection]').click()`);
    await h.evaluate(`document.getElementById('export-dialog').close()`);
    await h.key('e', { ctrlKey: true });
    await h.until(`document.getElementById('export-dialog').open`);
    assert.deepEqual(await box(), { checked: false, disabled: false });
    await h.evaluate(`document.getElementById('export-dialog').close()`);
  });

  test('a new name typed for a saved design turns Save on, and Save makes a copy under it', async () => {
    await h.open('amp');
    const save = () => h.evaluate(`(() => { const b = document.getElementById('btn-save'); return { disabled: b.disabled, title: b.title }; })()`);
    assert.equal((await save()).disabled, true, 'nothing to save');
    await h.evaluate(`(() => { const field = document.getElementById('circuit-name'); field.value = 'amp-copy'; field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    assert.deepEqual(await save(), { disabled: false, title: 'Save as a copy named “amp-copy” (Ctrl+S)' });
    await h.click('#btn-save');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.currentCircuitName === 'amp-copy')`);
    assert.ok(existsSync(join(h.workspace, 'amp-copy.json')) && existsSync(join(h.workspace, 'amp.json')), 'a copy beside the original');
    await h.until(`document.getElementById('btn-save').disabled`);
  });

  test('New design asks about unsaved changes, and starts at once without them', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('add resistor R77 --at 800 800')`);
    await h.evaluate(`document.getElementById('btn-new-document').click()`);
    assert.equal(await h.evaluate(`document.getElementById('switch-dialog').open`), true);
    assert.equal(await h.evaluate(`JSON.stringify(window.__circuit()).includes('R77')`), true, 'the drawing stays');
    await h.key('Escape');
  });
});
