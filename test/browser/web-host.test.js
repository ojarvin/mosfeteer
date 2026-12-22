/** The browser-only build on a plain web host, in a folder of the site, as
 *  GitHub Pages serves it: it starts with no server of its own, keeps
 *  designs in a folder, and asks the host for its own files only. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

const TYPES = { '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

describe('browser-only, on a web host', { skip: browserSkip() }, () => {
  let h;
  let host;
  const asked = [];
  const missing = []; // the files that the page asks for and the site does not have
  let offline = false;
  let edit = (name, body) => body; // the host's next version of a file
  const ready = `typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`;
  before(async () => {
    host = createServer(async (request, response) => {
      const { pathname } = new URL(request.url, 'http://host');
      asked.push(pathname);
      if (offline) {
        request.socket.destroy();
        return;
      }
      try {
        if (!pathname.startsWith('/mosfeteer/')) throw new Error('not on the site');
        const name = pathname.slice('/mosfeteer/'.length) || 'index.html';
        const body = edit(name, await readFile(new URL(`../../browser-only/${name}`, import.meta.url)));
        response.writeHead(200, { 'content-type': TYPES[extname(name)] || 'application/octet-stream' }).end(body);
      } catch {
        missing.push(pathname);
        response.writeHead(404).end();
      }
    });
    await new Promise((resolve) => { host.listen(0, '127.0.0.1', resolve); });
    h = await start({ width: 1400, height: 900 });
    await h.send('Page.navigate', { url: `http://127.0.0.1:${host.address().port}/mosfeteer/` });
    await h.until(`location.pathname === '/mosfeteer/' && ${ready}`, 15000);
  });
  after(async () => {
    const errors = h.exceptions();
    await h.stop();
    host.closeAllConnections();
    await new Promise((resolve) => { host.close(resolve); });
    assert.deepEqual(errors, []);
    assert.deepEqual(missing.filter((path) => path !== '/favicon.ico'), []);
  });

  // A real folder handle (the browser's private one) in place of the picker,
  // which a test cannot answer.
  const designs = `(await (await navigator.storage.getDirectory()).getDirectoryHandle('designs', { create: true }))`;

  test('it starts on the empty desk', async () => {
    await h.until(`!document.getElementById('atlas').hidden && !!document.querySelector('.atlas-empty')`, 10000);
    assert.equal(await h.evaluate(`document.getElementById('atlas-title').textContent`), 'No folder yet');
  });

  test('a design is saved in the folder, and opens from it after a reload', async () => {
    await h.evaluate(`(async () => { const folder = ${designs}; window.showDirectoryPicker = async () => folder; })()`);
    const press = (label) => h.evaluate(`[...document.querySelectorAll('.atlas-empty button')].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
    await press('Open folder…');
    await h.until(`document.getElementById('atlas-title').textContent === 'designs'`, 10000);
    await h.until(`!!document.querySelector('.atlas-empty')`);
    await press('New design');
    await h.until(`document.getElementById('atlas').hidden && document.activeElement?.id === 'circuit-name'`, 10000);
    await h.evaluate(`window.__run('add resistor R1 --at 0 0')`);
    await h.evaluate(`(() => { const input = document.getElementById('circuit-name'); input.value = 'amp'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await h.until(`(async () => { try { return (await (await ${designs}.getFileHandle('amp.json')).getFile()).text().then((text) => text.includes('"R1"')); } catch { return false; } })()`, 10000);
    await h.evaluate(`window.__beforeReload = true`);
    await h.send('Page.reload');
    await h.until(`!window.__beforeReload && ${ready}`, 15000);
    await h.until(`JSON.stringify(window.__circuit()).includes('"R1"')`, 10000);
  });

  test('it asks the host for its own files only', async () => {
    await h.evaluate(`navigator.serviceWorker.ready.then(() => true)`);
    const own = ['', 'browser-only.js', 'fonts.js', 'icon-180.png', 'icon-512.png', 'icon.svg', 'index.html', 'manifest.webmanifest', 'service-worker.js', 'style.css'];
    assert.deepEqual([...new Set(asked)].filter((path) => path !== '/favicon.ico').sort(), own.map((name) => `/mosfeteer/${name}`));
  });

  const reload = async () => {
    await h.evaluate(`window.__beforeReload = true`);
    await h.send('Page.reload');
    await h.until(`!window.__beforeReload && ${ready}`, 15000);
  };

  test('without a folder picker, designs are saved in the browser, and the app opens without the host', async () => {
    // An iPad has no pickers. The page finds that out as it starts.
    const { identifier } = await h.send('Page.addScriptToEvaluateOnNewDocument', { source: `for (const name of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker']) delete window[name];` });
    await reload();
    await h.until(`!document.getElementById('atlas').hidden && !!document.querySelector('.atlas-empty')`, 10000);
    assert.match(await h.evaluate(`document.querySelector('.atlas-empty').textContent`), /stay in this browser/);
    assert.equal(await h.evaluate(`document.getElementById('atlas-open-folder').hidden`), true);
    await h.evaluate(`[...document.querySelectorAll('.atlas-empty button')].find((b) => b.textContent === 'New design').click()`);
    await h.until(`document.getElementById('atlas').hidden && document.activeElement?.id === 'circuit-name'`, 10000);
    await h.evaluate(`window.__run('add resistor R7 --at 0 0')`);
    await h.evaluate(`(() => { const input = document.getElementById('circuit-name'); input.value = 'bias'; input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await h.until(`document.getElementById('circuit-select').value.endsWith('My designs/bias.json')`, 10000);
    const menu = `['btn-workspace', 'btn-share-design', 'btn-share-all'].map((id) => document.getElementById(id).hidden)`;
    assert.deepEqual(await h.evaluate(menu), [true, false, false]);
    // The typed command opens no folder in its place.
    await h.evaluate(`document.getElementById('btn-workspace').click()`);
    await h.until(`/cannot open a folder/.test(document.getElementById('status-message').textContent)`);

    // Save as: a name, as there is no file dialog.
    await h.evaluate(`document.getElementById('btn-save-as').click()`);
    await h.until(`document.activeElement?.closest('.label-prompt')`);
    await h.evaluate(`(() => { const input = document.activeElement; input.value = 'bias copy'; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await h.until(`document.getElementById('circuit-select').value.endsWith('My designs/bias copy.json')`, 10000);

    await h.until(`!!navigator.serviceWorker.controller`, 10000);
    const before = asked.length;
    offline = true;
    await reload();
    await h.until(`JSON.stringify(window.__circuit()).includes('"R7"')`, 10000);
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('#circuit-select option')].map((o) => o.textContent).filter((t) => t.startsWith('bias'))`), ['bias', 'bias copy']);
    assert.deepEqual([...new Set(asked.slice(before))].filter((path) => !['/mosfeteer/', '/mosfeteer/service-worker.js'].includes(path)), [], 'the files came from the store');
    offline = false;
    await h.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  });

  /** The design `name` as the browser's own storage has it. */
  const stored = (name) => h.evaluate(`new Promise((resolve, reject) => {
    const open = indexedDB.open('mosfeteer-designs');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const read = open.result.transaction('texts').objectStore('texts').get(${JSON.stringify(name)});
      read.onsuccess = () => { open.result.close(); resolve(read.result || null); };
    };
  })`).then((text) => (text ? JSON.parse(text) : null));

  test('on a phone a design saves itself, and its history keeps only the saves of the user', async () => {
    const { identifier } = await h.send('Page.addScriptToEvaluateOnNewDocument', { source: `for (const name of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker']) delete window[name];` });
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await reload();
    await h.until(`document.getElementById('circuit-select').value.endsWith('.json')`, 10000);
    const name = await h.evaluate(`document.getElementById('circuit-select').value.split('/').at(-1)`);
    const { historyEntries, historyText } = await import('../../src/core/save-history.js');
    const points = (design) => historyEntries(design.history, historyText(design)).map((entry) => entry.id);
    const before = await stored(name);
    await h.evaluate(`window.__run('add capacitor C41 --at 400 400')`);
    assert.equal(await h.evaluate(`document.getElementById('dirty-dot').hidden`), false);
    // An edit stays unsaved until the user leaves the app.
    await h.passTime(5000);
    assert.equal(await h.evaluate(`document.getElementById('dirty-dot').hidden`), false, 'no write after each edit');
    await h.evaluate(`(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
      delete document.hidden;
    })()`);
    await h.until(`document.getElementById('dirty-dot').hidden`, 8000);
    const after = await stored(name);
    assert.match(JSON.stringify(after.components), /C41/);
    assert.deepEqual(points(after), points(before), 'no save point of its own');
    // A Save adds a save point, also with no edit after the last autosave.
    assert.equal(await h.evaluate(`document.getElementById('btn-save').disabled`), false);
    await h.evaluate(`document.getElementById('btn-save').click()`);
    let saved = after;
    for (let i = 0; i < 50 && points(saved).length === points(after).length; i += 1) {
      await h.settle();
      saved = await stored(name);
    }
    assert.equal(points(saved).length, points(after).length + 1);
    // To leave the design asks no question.
    await h.evaluate(`window.__run('add capacitor C42 --at 480 400')`);
    await h.evaluate(`document.getElementById('btn-new-document').click()`);
    await h.until(`!JSON.stringify(window.__circuit()).includes('C42')`, 8000);
    assert.equal(await h.evaluate(`document.getElementById('switch-dialog')?.open || false`), false);
    assert.match(JSON.stringify((await stored(name)).components), /C42/);
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    await h.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  });

  test('the page opens from the store, and a new version is offered when it is ready', async () => {
    await h.until(`!!navigator.serviceWorker.controller`, 10000);
    edit = (name, body) => {
      if (name === 'index.html') return String(body).replace('<head>', '<head><meta name="new-version">');
      if (name === 'service-worker.js') return String(body).replace(/^const STORE = .*$/m, `const STORE = \`\${PREFIX}new\`;`).replace(/index\.html\?v=[0-9a-f]+/, 'index.html?v=1234');
      return body;
    };
    const asks = asked.length;
    await reload();
    assert.equal(await h.evaluate(`!!document.querySelector('meta[name="new-version"]')`), false, 'the stored page comes first');
    await h.evaluate(`navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => true)`);
    await h.until(`!!document.querySelector('.update-card')`, 10000);
    assert.ok(!asked.slice(asks).includes('/mosfeteer/fonts.js'), 'the fonts did not change: no second download');
    await h.evaluate(`window.__beforeReload = true; document.querySelector('.update-reload').click()`);
    await h.until(`!window.__beforeReload && ${ready}`, 15000);
    assert.equal(await h.evaluate(`!!document.querySelector('meta[name="new-version"]')`), true);
    assert.equal(await h.evaluate(`!!document.querySelector('.update-card')`), false);
  });

  test('Derive works each time, also after a worker thread that cannot start', async () => {
    await h.evaluate(`window.__load(${JSON.stringify(amplifier())})`);
    await h.evaluate(`document.getElementById('analysis-dialog').hidden && document.getElementById('btn-analysis').click()`);
    // Each Derive logs its result; the count of them tells that one is done.
    const derive = async (what) => {
      const count = `[...document.querySelectorAll('#log > *')].filter((line) => line.textContent.startsWith('derived the selected')).length`;
      const before = await h.evaluate(count);
      await h.evaluate(`document.getElementById('analysis-submit').click()`);
      await h.until(`${count} > ${before} && document.getElementById('analysis-submit').textContent.trim() === 'Derive'`, 10000).catch((error) => { throw new Error(`${what}: ${error.message}`); });
    };
    await h.evaluate(`window.__workers = []; window.__Worker = window.Worker; window.Worker = class extends window.__Worker { constructor(...args) { super(...(window.__workers.length ? args : ['data:text/javascript,throw 1'])); window.__workers.push(args[0]); } }`);
    await derive('the thread fails');
    await derive('a new thread');
    await derive('the same thread again');
    assert.equal(await h.evaluate('window.__workers.length'), 2);
    await h.evaluate(`window.Worker = window.__Worker; document.querySelector('#analysis-dialog .floating-window-close').click()`);
  });

  test('an app on the Home Screen makes the PDF of the notes itself, and shares it', async () => {
    const circuit = amplifier();
    const text = 'The load sets the bandwidth of the stage, and the transistor sets its gain. '.repeat(6);
    circuit.notes = `# Stage\n\n[TOC]\n\n${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `## Part ${n}\n\n${text}\n\n$$ A = g_m r_o $$\n\n${text}`).join('\n\n')}`;
    await h.evaluate(`window.__load(${JSON.stringify(circuit)})`);
    await h.evaluate(`(() => {
      for (const [name, value] of [['standalone', true], ['platform', 'MacIntel'], ['maxTouchPoints', 5], ['canShare', () => true], ['share', async ({ files }) => { window.__shared = files; }]]) Object.defineProperty(navigator, name, { value, configurable: true });
      window.__picker = window.showSaveFilePicker;
      window.showSaveFilePicker = undefined;
      window.__shared = null;
    })()`);
    await h.evaluate(`document.getElementById('btn-export').click()`);
    await h.until(`document.getElementById('export-dialog').open`);
    await h.evaluate(`document.querySelector('[data-export-content="report"]').click()`);
    await h.evaluate(`(() => { document.getElementById('export-name').value = 'stage'; for (const box of document.querySelectorAll('#export-form [name=format]')) box.checked = box.value === 'pdf'; document.getElementById('export-submit').click(); })()`);
    await h.until(`!!document.querySelector('dialog.confirm-dialog[open] .confirm-action')`, 30000);
    assert.equal(await h.evaluate('window.__shared'), null, 'the share sheet waits for a tap');
    await h.evaluate(`document.querySelector('dialog.confirm-dialog[open] .confirm-action').click()`);
    await h.until('!!window.__shared', 10000);
    const pdf = await h.evaluate(`window.__shared[0].arrayBuffer().then((buffer) => { const head = new TextDecoder('latin1').decode(buffer); return { name: window.__shared[0].name, start: head.slice(0, 8), pages: Number(head.match(/\\/Count (\\d+)/)[1]), size: head.match(/MediaBox \\[([^\\]]+)/)[1], frames: document.querySelectorAll('iframe').length }; })`);
    assert.equal(pdf.name, 'stage.pdf');
    assert.equal(pdf.start, '%PDF-1.4');
    assert.ok(pdf.pages >= 2 && pdf.pages <= 4, `${pdf.pages} pages`);
    assert.equal(pdf.size, '0 0 595.276 841.89');
    assert.equal(pdf.frames, 0);
    await h.evaluate(`(() => { for (const name of ['standalone', 'platform', 'maxTouchPoints', 'canShare', 'share']) delete navigator[name]; window.showSaveFilePicker = window.__picker; })()`);
  });
});
