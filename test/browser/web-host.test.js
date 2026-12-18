/** The browser-only build on a plain web host, in a folder of the site, as
 *  GitHub Pages serves it: it starts with no server of its own, keeps
 *  designs in a folder, and asks the host for its own files only. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { start, browserSkip } from './harness.js';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

describe('browser-only, on a web host', { skip: browserSkip() }, () => {
  let h;
  let host;
  const asked = [];
  const ready = `typeof window.__circuit === 'function' && document.readyState === 'complete' && !document.getElementById('startup-cover')`;
  before(async () => {
    host = createServer(async (request, response) => {
      const { pathname } = new URL(request.url, 'http://host');
      asked.push(pathname);
      try {
        if (!pathname.startsWith('/mosfeteer/')) throw new Error('not on the site');
        const name = pathname.slice('/mosfeteer/'.length) || 'index.html';
        const body = await readFile(new URL(`../../browser-only/${name}`, import.meta.url));
        response.writeHead(200, { 'content-type': TYPES[extname(name)] || 'application/octet-stream' }).end(body);
      } catch {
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

  test('it asks the host for its own files only', () => {
    assert.deepEqual([...new Set(asked)].filter((path) => path !== '/favicon.ico').sort(), ['/mosfeteer/', '/mosfeteer/browser-only.js', '/mosfeteer/icon.svg', '/mosfeteer/style.css']);
  });
});
