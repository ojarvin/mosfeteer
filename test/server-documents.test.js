import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { evaluate } from '../src/core/commands.js';
import { findChromium } from '../src/server/browser.js';
import { startApp } from '../src/server/app.js';
import { serverTest, startServer } from './helpers/server.js';

async function command(app, name, cmd) {
  const response = await app.request(`/api/circuits/${name}/cmd`, { method: 'POST', body: { cmd } });
  assert.equal(response.status, 200);
  return response.json();
}

// A state as saved under `name`: it remembers the name (Circuit#savedNames).
const named = (state, name) => ({ ...state, names: [name] });

serverTest('documents save by name into the workspace and reopen by path', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  const circuit = new Circuit();
  circuit.addComponent('nmosb', { refdes: 'M1', x: 240, y: 240 });
  const state = circuit.toJSON();
  const saved = await app.request('/api/document', { method: 'PUT', body: { name: 'bulk mos', state } });
  assert.equal(saved.status, 200);
  const savedData = await saved.json();
  assert.deepEqual(savedData, { name: 'bulk mos', path: app.file('bulk mos'), dir: app.workspace, kind: 'circuit' });
  assert.ok(saved.headers.get('x-circuit-revision'));
  assert.deepEqual(JSON.parse(await readFile(app.file('bulk mos'), 'utf8')), named(state, 'bulk mos'));

  const workspace = await (await app.request('/api/workspace')).json();
  assert.equal(workspace.workspace, app.workspace);
  assert.deepEqual(workspace.documents.map(({ revision, ...doc }) => doc), [{ name: 'bulk mos', path: app.file('bulk mos'), dir: app.workspace, kind: 'circuit', names: ['bulk mos'] }]);
  assert.match(workspace.documents[0].revision, /^[0-9a-z]+-[0-9a-z]+$/);

  const loaded = await (await app.request(`/api/document?path=${encodeURIComponent(app.file('bulk mos'))}`)).json();
  assert.deepEqual(loaded.state, named(state, 'bulk mos'));
  assert.equal(loaded.name, 'bulk mos');
  assert.equal((await readdir(app.workspace)).some((file) => file.endsWith('.tmp')), false);
});

serverTest('a request body split mid-character keeps its multi-byte label text', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  // Labels carry subscripts, \u221e and \u00b7. The body must be decoded as one
  // UTF-8 stream: here the socket delivers a character's bytes in two reads.
  const circuit = new Circuit();
  circuit.addComponent('resistor', { refdes: 'R1', x: 200, y: 200 });
  circuit.addLabel({ text: 'R_{1} \u2225 \u221e \u00b7', anchor: { x: 200, y: 280 } });
  const state = circuit.toJSON();
  const payload = Buffer.from(JSON.stringify({ name: 'split text', state }), 'utf8');
  const marker = payload.indexOf(Buffer.from('\u2225', 'utf8'));
  assert.ok(marker > 0, 'payload should contain the multi-byte label');

  const { request } = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1', port: app.port, path: '/api/document', method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Content-Length': payload.length },
    }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    // Split inside the character, then let the first half land on its own.
    req.write(payload.subarray(0, marker + 1));
    setTimeout(() => req.end(payload.subarray(marker + 1)), 50);
  });
  assert.equal(status, 200);

  const roundTripped = JSON.parse(await readFile(app.file('split text'), 'utf8'));
  assert.deepEqual(roundTripped, named(state, 'split text'));
});

serverTest('saving refuses to replace another file unless asked, and saves anywhere', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const empty = new Circuit().toJSON();
  const changed = new Circuit();
  changed.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });

  assert.equal((await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: empty } })).status, 200);
  const conflict = await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: changed.toJSON() } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, 'exists');
  assert.deepEqual(JSON.parse(await readFile(app.file('amp'), 'utf8')), named(empty, 'amp'));
  const replaced = await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: changed.toJSON(), overwrite: true } });
  assert.equal(replaced.status, 200);

  const elsewhere = join(app.root, 'shared', 'project');
  const outside = await app.request('/api/document', { method: 'PUT', body: { dir: elsewhere, name: 'from coworker', state: empty } });
  assert.equal(outside.status, 200);
  assert.equal((await outside.json()).path, join(elsewhere, 'from coworker.json'));
  const recent = (await (await app.request('/api/workspace')).json()).recent;
  assert.deepEqual(recent.map((document) => document.name), ['from coworker']);

  for (const name of ['../escape', 'a/b', '.hidden', '']) {
    const invalid = await app.request('/api/document', { method: 'PUT', body: { name, state: empty } });
    assert.equal(invalid.status, 400, name);
  }
  const relative = await app.request('/api/document?path=relative.json');
  assert.equal(relative.status, 400);
});

serverTest('any JSON document file opens from any folder', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const otherDir = join(app.root, 'circuits', 'old-amp');
  await mkdir(otherDir, { recursive: true });
  const state = new Circuit().toJSON();
  await writeFile(join(otherDir, 'amp.json'), JSON.stringify(state));
  const loaded = await app.request(`/api/document?path=${encodeURIComponent(join(otherDir, 'amp.json'))}&open=1`);
  assert.equal(loaded.status, 200);
  assert.equal((await loaded.json()).name, 'amp');

  await writeFile(join(app.root, 'not-a-document.json'), '{"hello": 1}');
  const rejected = await app.request(`/api/document?path=${encodeURIComponent(join(app.root, 'not-a-document.json'))}`);
  assert.equal(rejected.status, 422);

  const listing = await (await app.request(`/api/browse?dir=${encodeURIComponent(app.root)}`)).json();
  assert.equal(listing.dir, app.root);
  assert.deepEqual(listing.entries.map(({ name, type }) => [name, type]), [
    ['circuits', 'folder'],
    ['data', 'folder'],
    ['workspace', 'folder'],
    ['not-a-document.json', 'json'],
  ]);
});

serverTest('saves a circuit with check issues and explains an outdated symbol registry', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  const circuit = new Circuit();
  circuit.addComponent('resistor', { refdes: 'R1', x: 240, y: 240 });
  const state = circuit.toJSON();
  assert.equal(evaluate(circuit).ok, false);
  assert.equal((await app.request('/api/document', { method: 'PUT', body: { name: 'unfinished', state } })).status, 200);
  assert.deepEqual((await (await app.request('/api/circuits/unfinished')).json()).state, named(state, 'unfinished'));

  state.components[0].type = 'future_mos';
  const rejected = await app.request('/api/document', { method: 'PUT', body: { name: 'future-symbol', state } });
  assert.equal(rejected.status, 400);
  const { error } = await rejected.json();
  assert.match(error, /unknown component type "future_mos"/);
  assert.match(error, /restart the server after changing the symbol registry/);
});

serverTest('conditional GETs and active revisions skip unchanged documents', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  await command(app, 'revisioned', 'add resistor R1');
  const first = await app.request('/api/circuits/revisioned');
  assert.equal(first.status, 200);
  const revision = first.headers.get('x-circuit-revision');
  assert.ok(revision);
  assert.equal(first.headers.get('etag'), `"${revision}"`);
  const active = await app.request('/api/active');
  assert.equal(active.headers.get('x-active-revision'), revision);
  assert.deepEqual(await active.json(), { active: 'revisioned', path: app.file('revisioned') });

  const path = encodeURIComponent(app.file('revisioned'));
  const cached = await app.request(`/api/document?path=${path}`, { headers: { 'If-None-Match': first.headers.get('etag') } });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), '');

  const changed = await app.request('/api/circuits/revisioned/cmd', { method: 'POST', body: { cmd: 'add capacitor C1' } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get('x-circuit-revision'), revision);
  const refreshed = await app.request(`/api/document?path=${path}`, { headers: { 'If-None-Match': `"${revision}"` } });
  assert.equal(refreshed.status, 200);
  assert.equal((await refreshed.json()).state.components.length, 2);
});

serverTest('DELETE removes only the document file and clears a matching active circuit', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  await command(app, 'active-one', 'add resistor');
  const deleted = await app.request(`/api/document?path=${encodeURIComponent(app.file('active-one'))}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  await assert.rejects(readFile(app.file('active-one')));
  assert.deepEqual(await (await app.request('/api/active')).json(), { active: '', path: '' });

  await command(app, 'kept', 'add resistor');
  await command(app, 'other', 'add resistor');
  const nonActive = await app.request(`/api/document?path=${encodeURIComponent(app.file('kept'))}`, { method: 'DELETE' });
  assert.equal(nonActive.status, 200);
  assert.equal((await (await app.request('/api/active')).json()).active, 'other');
  assert.ok(await readFile(app.file('other')));

  const missing = await app.request(`/api/document?path=${encodeURIComponent(app.file('kept'))}`, { method: 'DELETE' });
  assert.equal(missing.status, 404);
  const notJson = await app.request(`/api/document?path=${encodeURIComponent(app.workspace)}`, { method: 'DELETE' });
  assert.equal(notJson.status, 400);
  for (const name of ['../escape', 'foo bar', 'a.b', '%']) {
    const invalid = await app.request(`/api/circuits/${encodeURIComponent(name)}/cmd`, { method: 'POST', body: { cmd: 'eval' } });
    assert.equal(invalid.status, 400, name);
  }
});

serverTest('the server refuses cross-site and rebinding requests but serves the editor', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());

  const page = await app.request('/');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>Mosfeteer<\/title>/);
  // The API can read and write any file the user can, so a script injected
  // through document content must never run in the editor's origin.
  const policy = page.headers.get('content-security-policy');
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /script-src 'self'/);
  assert.doesNotMatch(policy, /unsafe-eval|script-src[^;]*unsafe-inline/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await app.request('/src/core/model.js')).status, 200);
  assert.equal((await app.request('/package.json')).status, 404);
  assert.equal((await app.request('/src/server/app.js')).status, 404);
  assert.equal((await app.request('/src/web/../../package.json')).status, 404);

  const crossOrigin = await app.request('/api/workspace', { headers: { Origin: 'https://evil.example' } });
  assert.equal(crossOrigin.status, 403);
  const crossSite = await app.request('/api/document', { method: 'PUT', headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { name: 'x', state: new Circuit().toJSON() } });
  assert.equal(crossSite.status, 403);
  const sameOrigin = await app.request('/api/workspace', { headers: { Origin: app.base, 'Sec-Fetch-Site': 'same-origin' } });
  assert.equal(sameOrigin.status, 200);

  // Node's fetch does not let callers override Host; use a raw request.
  const { request } = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: app.port, path: '/api/workspace', headers: { Host: `attacker.example:${app.port}` } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

// A 1×1 white PNG, standing in for the editor's 4× rendering.
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
const EXPORT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#fff"/><text x="20" y="60">R1</text></svg>';

serverTest('export writes the chosen formats into a folder and asks before replacing', async (t) => {
  const app = await startServer({ env: { MOSFETEER_BROWSER: '/nonexistent/chromium' } });
  t.after(() => app.stop());
  const dir = join(app.root, 'exports', 'figures');
  const body = { dir, name: 'amp', formats: ['svg', 'png', 'pdf'], svg: EXPORT_SVG, png: TINY_PNG };

  const exported = await app.request('/api/export', { method: 'POST', body });
  assert.equal(exported.status, 200);
  const result = await exported.json();
  assert.deepEqual(result.paths, ['svg', 'png', 'pdf'].map((format) => join(dir, `amp.${format}`)));
  assert.equal(await readFile(join(dir, 'amp.svg'), 'utf8'), EXPORT_SVG);
  assert.deepEqual((await readFile(join(dir, 'amp.png'))).subarray(1, 4).toString(), 'PNG');
  const pdf = (await readFile(join(dir, 'amp.pdf'))).toString('latin1');
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /\/MediaBox \[0 0 150 75\]/, 'page is the drawing size in points');
  assert.match(result.notes[0], /high-resolution image/);

  const conflict = await app.request('/api/export', { method: 'POST', body: { ...body, formats: ['svg', 'pdf'] } });
  assert.equal(conflict.status, 409);
  const conflictData = await conflict.json();
  assert.equal(conflictData.code, 'exists');
  assert.deepEqual(conflictData.existing, [join(dir, 'amp.svg'), join(dir, 'amp.pdf')]);
  const replaced = await app.request('/api/export', { method: 'POST', body: { ...body, formats: ['svg'], svg: EXPORT_SVG.replace('R1', 'R2'), overwrite: true } });
  assert.equal(replaced.status, 200);
  assert.match(await readFile(join(dir, 'amp.svg'), 'utf8'), /R2/);

  // An image PDF uses its own fallback raster when given one.
  const fallback = await app.request('/api/export', { method: 'POST', body: { dir, name: 'fallback', formats: ['pdf'], svg: EXPORT_SVG, pdfPng: TINY_PNG } });
  assert.equal(fallback.status, 200);
  assert.match((await readFile(join(dir, 'fallback.pdf'))).toString('latin1'), /\/Subtype\s*\/Image/);

  // A set of beats: one PDF, a page per beat; without a browser, a page per raster.
  const pages = [EXPORT_SVG, EXPORT_SVG.replace('R1', 'R2'), EXPORT_SVG.replace('R1', 'R3')];
  const beats = await app.request('/api/export', { method: 'POST', body: { dir, name: 'beats', formats: ['pdf'], svg: pages[0], pdfPages: pages, pdfPngPages: pages.map(() => TINY_PNG) } });
  assert.equal(beats.status, 200);
  const beatsPdf = (await readFile(join(dir, 'beats.pdf'))).toString('latin1');
  assert.match(beatsPdf, /\/Count 3/);
  assert.equal(beatsPdf.match(/\/MediaBox \[0 0 150 75\]/g).length, 3);

  for (const invalid of [{ ...body, name: '../x' }, { ...body, formats: [] }, { ...body, dir: 'relative' }, { ...body, formats: ['png'], png: 'data:text/plain;base64,AA==' },
    { ...body, name: 'bad', formats: ['pdf'], pdfPages: [] }, { ...body, name: 'bad', formats: ['pdf'], pdfPages: ['<p>'] },
    { ...body, name: 'bad', formats: ['pdf'], pdfPages: pages, pdfPngPages: [TINY_PNG] }]) {
    assert.equal((await app.request('/api/export', { method: 'POST', body: invalid })).status, 400);
  }
});

serverTest('PDF export is vector output when a Chromium-family browser is installed', async (t) => {
  if (!findChromium()) {
    t.skip('no Chromium-family browser installed');
    return;
  }
  const app = await startServer();
  t.after(() => app.stop());
  const response = await app.request('/api/export', {
    method: 'POST',
    body: { dir: join(app.root, 'exports'), name: 'vector', formats: ['pdf'], svg: EXPORT_SVG, png: TINY_PNG },
  });
  assert.equal(response.status, 200, await response.clone().text());
  assert.deepEqual((await response.json()).notes, []);
  const pdf = (await readFile(join(app.root, 'exports', 'vector.pdf'))).toString('latin1');
  assert.match(pdf, /^%PDF-/);
  assert.doesNotMatch(pdf, /\/Subtype\s*\/Image/, 'vector PDF does not embed the PNG');

  // Every beat: one vector PDF with a page each.
  const pages = [EXPORT_SVG, EXPORT_SVG.replace('R1', 'R2'), EXPORT_SVG.replace('R1', 'R3')];
  const beats = await app.request('/api/export', {
    method: 'POST',
    body: { dir: join(app.root, 'exports'), name: 'beats', formats: ['pdf'], svg: pages[0], pdfPages: pages, pdfPngPages: pages.map(() => TINY_PNG) },
  });
  assert.equal(beats.status, 200, await beats.clone().text());
  const beatsPdf = (await readFile(join(app.root, 'exports', 'beats.pdf'))).toString('latin1');
  assert.match(beatsPdf, /\/Count 3\b/);
  assert.doesNotMatch(beatsPdf, /\/Subtype\s*\/Image/);

  // Beats framed apart: each page the size of its own drawing.
  const sized = (w, h) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fff"/><path d="M0 0L${w} ${h}" stroke="#000"/></svg>`;
  const framed = [sized(400, 300), sized(800, 200)];
  const apart = await app.request('/api/export', {
    method: 'POST',
    body: { dir: join(app.root, 'exports'), name: 'framed', formats: ['pdf'], svg: framed[0], pdfPages: framed, pdfPngPages: framed.map(() => TINY_PNG) },
  });
  assert.equal(apart.status, 200, await apart.clone().text());
  const boxes = (await readFile(join(app.root, 'exports', 'framed.pdf'))).toString('latin1').match(/MediaBox\s*\[[^\]]+\]/g)
    .map((box) => box.match(/[\d.]+/g).map(Number).slice(2).map(Math.round));
  assert.deepEqual(boxes, [[300, 225], [600, 150]]);
});

const REPORT_HTML = '<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4}</style></head><body><h1>Amp</h1><p>One</p><p style="break-before:page">Two</p></body></html>';

serverTest('a report exports as its HTML, and as a PDF only with a browser to print it', async (t) => {
  const app = await startServer({ env: { MOSFETEER_BROWSER: '/nonexistent/chromium' } });
  t.after(() => app.stop());
  const dir = join(app.root, 'exports');
  const html = await app.request('/api/export', { method: 'POST', body: { dir, name: 'amp', formats: ['html'], report: REPORT_HTML } });
  assert.equal(html.status, 200);
  assert.equal(await readFile(join(dir, 'amp.html'), 'utf8'), REPORT_HTML);
  const again = await app.request('/api/export', { method: 'POST', body: { dir, name: 'amp', formats: ['html'], report: REPORT_HTML } });
  assert.equal(again.status, 409);
  const pdf = await app.request('/api/export', { method: 'POST', body: { dir, name: 'nopdf', formats: ['pdf', 'html'], report: REPORT_HTML } });
  assert.equal(pdf.status, 500);
  assert.match((await pdf.json()).error, /report's PDF/);
  await assert.rejects(readFile(join(dir, 'nopdf.html')), 'a failed PDF writes nothing');
  for (const invalid of [{ formats: ['svg'], report: REPORT_HTML }, { formats: ['html'], report: '<p>no document</p>' }]) {
    assert.equal((await app.request('/api/export', { method: 'POST', body: { dir, name: 'bad', ...invalid } })).status, 400);
  }
});

serverTest('a report prints to a PDF of its own pages', async (t) => {
  if (!findChromium()) {
    t.skip('no Chromium-family browser installed');
    return;
  }
  const app = await startServer();
  t.after(() => app.stop());
  const response = await app.request('/api/export', { method: 'POST', body: { dir: join(app.root, 'exports'), name: 'report', formats: ['pdf'], report: REPORT_HTML } });
  assert.equal(response.status, 200, await response.clone().text());
  const pdf = (await readFile(join(app.root, 'exports', 'report.pdf'))).toString('latin1');
  assert.match(pdf, /\/Count 2\b/);
  assert.match(pdf, /\/MediaBox \[0 0 59[45]\.\d+ 84[12]\.\d+\]/, 'A4');
});

serverTest('a report\'s contents get the pages its sections were printed on, in the PDF and the HTML', async (t) => {
  if (!findChromium()) {
    t.skip('no Chromium-family browser installed');
    return;
  }
  const { buildReport } = await import('../src/core/report.js');
  const { pdfDestinationPages } = await import('../src/server/pdf-pages.js');
  const circuit = new Circuit();
  // Enough text that the second section starts on page 2 and the third on page 3.
  const filler = Array.from({ length: 14 }, () => 'A paragraph of filler text that takes a few lines on the page, so that the sections fall on later pages. '.repeat(3)).join('\n\n');
  circuit.notes = `# Report\n\n[TOC]\n\n## First\n\n${filler}\n\n## Second\n\n${filler}\n\n### Inside\n\nShort.\n\n## Third\n\nEnd.`;
  const { html } = buildReport(circuit, { name: 'report' });
  const app = await startServer();
  t.after(() => app.stop());
  const response = await app.request('/api/export', { method: 'POST', body: { dir: join(app.root, 'exports'), name: 'paged', formats: ['pdf', 'html'], report: html } });
  assert.equal(response.status, 200, await response.clone().text());
  const pdf = await readFile(join(app.root, 'exports', 'paged.pdf'));
  const written = await readFile(join(app.root, 'exports', 'paged.html'), 'utf8');
  const printed = pdfDestinationPages(pdf);
  const listed = Object.fromEntries([...written.matchAll(/data-toc-page="([^"]+)">(\d*)<\/span>/g)].map(([, id, page]) => [id, Number(page)]));
  assert.deepEqual(Object.keys(listed), ['sec-1', 'sec-2', 'sec-2-1', 'sec-3']);
  for (const [id, page] of Object.entries(listed)) assert.equal(page, printed.get(id), `${id} is listed on the page it was printed on`);
  assert.equal(listed['sec-1'], 1);
  assert.ok(listed['sec-2'] > listed['sec-1'] && listed['sec-3'] > listed['sec-2'], JSON.stringify(listed));
});

serverTest('the server listens on loopback only, whatever HOST says', async (t) => {
  // 192.0.2.1 is a documentation address no machine owns: listening there
  // would fail, and listening on a real interface would expose the file API.
  const app = await startServer({ env: { HOST: '192.0.2.1' } });
  t.after(() => app.stop());
  const response = await app.request('/api/health');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');

  const root = await mkdtemp(join(tmpdir(), 'mosfeteer-listen-'));
  const direct = await startApp({ port: 0, dataRoot: join(root, 'data'), workspace: join(root, 'workspace'), log: () => {} });
  t.after(async () => { await direct.close(); await rm(root, { recursive: true, force: true }); });
  assert.equal(direct.server.address().address, '127.0.0.1');
  assert.ok(direct.url.startsWith('http://127.0.0.1:'));
});

serverTest('a server whose code changed on disk refuses to write documents', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mosfeteer-stale-'));
  let code = 'v1';
  const app = await startApp({ port: 0, dataRoot: join(root, 'data'), workspace: join(root, 'workspace'), log: () => {}, codeVersion: () => code });
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  const put = (name) => fetch(`${app.url}api/document`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, state: new Circuit().toJSON() }),
  });
  assert.equal((await put('fresh')).status, 200);

  // The checkout was updated: this process's model is now older than the editor's.
  code = 'v2';
  const refused = await put('stale');
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error, /start Mosfeteer again/);
  const cmd = await fetch(`${app.url}api/circuits/stale/cmd`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cmd: 'add resistor R1' }),
  });
  assert.equal(cmd.status, 409);
  assert.deepEqual((await readdir(join(root, 'workspace'))).sort(), ['fresh.json']);
});

serverTest('the symbol sheet is served live from the registry', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const response = await app.request('/api/symbols.svg');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^image\/svg\+xml/);
  const svg = await response.text();
  assert.match(svg, /^<svg\b/);
  assert.match(svg, /Sequential/);
  // Nothing is written: the sheet is never a document.
  assert.deepEqual((await readdir(app.workspace).catch(() => [])).filter((file) => file.endsWith('.json')), []);
});

serverTest('an oversized document is refused with a reason, not a dropped connection', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const response = await fetch(`${app.base}/api/document`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Origin: app.base },
    body: JSON.stringify({ name: 'huge', state: { pad: 'x'.repeat(11_000_000) } }),
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /too large/);
});

serverTest('the editor\'s Save adds a save point, a scripted edit carries the history over', async (t) => {
  const { historyEntries, historyText } = await import('../src/core/save-history.js');
  const app = await startServer();
  t.after(() => app.stop());
  const path = app.file('amp');
  const onDisk = async () => JSON.parse(await readFile(path, 'utf8'));
  const entriesOf = (state) => historyEntries(state.history, historyText(state));

  const circuit = new Circuit();
  circuit.addComponent('nmos', { refdes: 'M1', x: 240, y: 240 });
  const first = await (await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: circuit.toJSON(), savePoint: true } })).json();
  assert.equal(first.history.entries.length, 1, 'the response carries the history written');
  circuit.history = first.history;
  circuit.addComponent('resistor', { refdes: 'R1', x: 600, y: 240 });
  const second = await app.request('/api/document', { method: 'PUT', body: { path, state: circuit.toJSON(), overwrite: true, savePoint: true } });
  assert.equal(second.status, 200);
  let state = await onDisk();
  assert.equal(entriesOf(state).length, 2);
  assert.equal(entriesOf(state)[1].text.includes('"R1"'), false, 'the older save point is before R1');

  // A write that is not a Save (what the windows show, a tag) adds none.
  await app.request('/api/document', { method: 'PUT', body: { path, state: { ...state, tags: ['ota'] }, overwrite: true } });
  assert.equal(entriesOf(await onDisk()).length, 2);

  // A script edits the file: the history is read against the new drawing.
  await command(app, 'amp', 'move R1 640 240');
  state = await onDisk();
  const list = entriesOf(state);
  assert.equal(list.length, 2);
  assert.notEqual(list[0].text, historyText(state));
});

serverTest('history commands read and change the file\'s history, and a restore writes the drawing', async (t) => {
  const { historyEntries, historyText } = await import('../src/core/save-history.js');
  const app = await startServer();
  t.after(() => app.stop());
  const path = app.file('amp');
  const onDisk = async () => JSON.parse(await readFile(path, 'utf8'));
  const entriesOf = (state) => historyEntries(state.history, historyText(state));

  const circuit = new Circuit();
  circuit.addComponent('nmos', { refdes: 'M1', x: 240, y: 240 });
  await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: circuit.toJSON(), savePoint: true } });
  const saved = historyText(await onDisk());
  await command(app, 'amp', 'add resistor R1 --at 600 240');

  const listed = await command(app, 'amp', 'history list');
  assert.equal(listed.mutated, false);
  assert.equal(listed.results[0].json.length, 1);
  const { id } = listed.results[0].json[0];

  const pinned = await command(app, 'amp', 'history checkpoint "with R1" --comment "load added"');
  assert.equal(pinned.mutated, true);
  let state = await onDisk();
  assert.deepEqual(entriesOf(state).map((entry) => [entry.name ?? null, entry.comment ?? null]), [['with R1', 'load added'], [null, null]]);

  const restored = await command(app, 'amp', `history restore ${id}`);
  assert.equal(restored.results[0].ok, true);
  state = await onDisk();
  assert.equal(historyText(state), saved, 'the file has the save point\'s drawing');
  assert.deepEqual(entriesOf(state).map((entry) => entry.name ?? null), ['with R1', null], 'the checkpoint is kept');

  const missing = await command(app, 'amp', 'history restore nope');
  assert.equal(missing.results[0].ok, false);
  assert.match(missing.results[0].error, /no history entry/);
});

serverTest('arrange over HTTP searches the workspace\'s other designs', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  // An upright mirror in another design: drawn unlike the built-in one.
  await command(app, 'bias', ['add nmos M1 --at 0 0', 'add nmos M2 --at 0 400', 'connect M1.g M2.g', 'connect M1.d M1.g'].join('\n'));
  await command(app, 'amp', ['add nmos MA --at 0 0', 'add nmos MB --at 480 -160', 'connect MA.g MB.g', 'connect MA.d MA.g'].join('\n'));
  const listed = await command(app, 'amp', 'arrange MA MB --list');
  assert.deepEqual(listed.results[0].json.map((c) => c.source), ['bias', 'NMOS current mirror']);
  const done = await command(app, 'amp', 'arrange MA MB');
  assert.equal(done.mutated, true);
  const parts = new Map(done.state.components.map((c) => [c.refdes, c]));
  assert.equal(parts.get('MB').transform.x - parts.get('MA').transform.x, 0);
  assert.equal(parts.get('MB').transform.y - parts.get('MA').transform.y, 400);
});

serverTest('report over HTTP includes the workspace designs its notes embed as sections', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  await command(app, 'ota', ['add resistor R1 --at 0 0', 'notes set "# OTA"', 'notes append ""', 'notes append The amplifier.'].join('\n'));
  await command(app, 'system', ['add resistor R9 --at 0 0', 'notes set "# System"', 'notes append ![[circuit]]', 'notes append ""', 'notes append ![[ota]]'].join('\n'));
  const done = await command(app, 'system', 'report --name system');
  assert.equal(done.results[0].ok, true, done.results[0].error);
  assert.equal(done.results[0].text, 'Fig. 1 circuit (circuit, 8.0 pt text)\nFig. 2 ota: circuit (circuit, 8.0 pt text)');
  assert.match(done.results[0].json.html, /<section id="design-ota" class="design-section">\n<h2>OTA<\/h2>/);
});

serverTest('a data plot\'s file comes with the command, and the server reads no path it is given', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const sent = await app.request('/api/circuits/data-plot/cmd', { method: 'POST', body: { cmd: 'annotation dataplot scope.csv', files: { 'scope.csv': 't,v\n0,1\n1,2\n' } } });
  const result = (await sent.json()).results[0];
  assert.equal(result.ok, true, result.error);
  assert.equal(result.json.plot.kind, 'data');
  const missing = await command(app, 'data-plot', 'annotation dataplot /etc/hostname');
  assert.equal(missing.results[0].ok, false);
  assert.match(missing.results[0].error, /did not come with the command/);
});

serverTest('an analysis over HTTP comes back as JSON, its exact numbers as digits', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const done = await command(app, 'cs', [
    'add nmos M1 --at 0 0', 'add resistor RD --at 0 -200 --rot 90', 'add supply VDD --at 0 -320', 'add ground GND --at 0 160',
    'add input VIN --at -280 0', 'add output VOUT --at 240 -80',
    'connect VIN.p M1.g', 'connect M1.s GND.gnd', 'connect RD.a VDD.p', 'connect RD.b M1.d VOUT.p',
    'analyze transfer-function VOUT --input VIN',
  ].join('\n'));
  const last = done.results.at(-1);
  assert.equal(last.ok, true, last.error);
  assert.match(last.text, /A_v = -g_\{m1\}/);
});

serverTest('a save over a file changed since the window last saw it is refused, unless forced', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const empty = new Circuit().toJSON();
  const first = await app.request('/api/document', { method: 'PUT', body: { name: 'amp', state: empty } });
  const seen = first.headers.get('x-circuit-revision');
  // A command changes the file: the notes, as an agent writes them.
  await command(app, 'amp', 'notes set # Amp');
  const path = app.file('amp');
  const stale = await app.request('/api/document', { method: 'PUT', body: { path, state: empty, overwrite: true, baseRevision: seen } });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).code, 'changed');
  assert.equal(JSON.parse(await readFile(path, 'utf8')).notes, '# Amp');
  // Saved over the version it last saw, or forced after asking, it writes.
  const current = (await (await app.request(`/api/document?path=${encodeURIComponent(path)}`)).headers.get('x-circuit-revision'));
  assert.equal((await app.request('/api/document', { method: 'PUT', body: { path, state: { ...empty, notes: '# Amp\nmore' }, overwrite: true, baseRevision: current } })).status, 200);
  assert.equal((await app.request('/api/document', { method: 'PUT', body: { path, state: empty, overwrite: true, baseRevision: seen, force: true } })).status, 200);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).notes, undefined);
});

serverTest('a listing reads a file again after it changes: its kind follows the file', async () => {
  const { describeDocument } = await import('../src/server/documents.js');
  const dir = await mkdtemp(join(tmpdir(), 'mosfeteer-kind-'));
  try {
    const path = join(dir, 'a.json');
    await writeFile(path, '{"not":"a design"');
    assert.equal((await describeDocument(path)).kind, null);
    await writeFile(path, JSON.stringify(new Circuit().toJSON()));
    assert.equal((await describeDocument(path)).kind, 'circuit');
    // Read again when unchanged: the same answer.
    assert.equal((await describeDocument(path)).kind, 'circuit');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

serverTest('a save through a link writes the file that the link points to', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const target = join(app.root, 'target.json');
  await writeFile(target, JSON.stringify(new Circuit().toJSON()));
  try {
    await symlink(target, app.file('linked'));
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    t.skip('this system does not let the test make a link');
    return;
  }
  await command(app, 'linked', 'add nmos M1 --at 0 0');
  assert.ok((await lstat(app.file('linked'))).isSymbolicLink());
  assert.deepEqual(JSON.parse(await readFile(target, 'utf8')).components.map((part) => part.refdes), ['M1']);
});

serverTest('a request body that is not an object is refused as a bad request', async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  for (const [method, path] of [['PUT', '/api/document'], ['PUT', '/api/workspace'], ['POST', '/api/circuits/a/cmd'], ['POST', '/api/session']]) {
    for (const body of ['null', '7']) {
      const response = await fetch(`${app.base}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body });
      assert.equal(response.status, 400, `${method} ${path} ${body}`);
    }
  }
});

serverTest('a link that goes round in a circle does not hide the other designs, and a save keeps the permissions', { skip: process.platform === 'win32' }, async (t) => {
  const app = await startServer();
  t.after(() => app.stop());
  const state = new Circuit().toJSON();
  assert.equal((await app.request('/api/document', { method: 'PUT', body: { name: 'private', state } })).status, 200);
  await chmod(app.file('private'), 0o600);
  await symlink(app.file('loop'), app.file('loop'));
  const workspace = await app.request('/api/workspace');
  assert.equal(workspace.status, 200);
  assert.deepEqual((await workspace.json()).documents.map((doc) => doc.name), ['private']);
  assert.equal((await app.request('/api/document', { method: 'PUT', body: { path: app.file('private'), state, overwrite: true } })).status, 200);
  assert.equal((await stat(app.file('private'))).mode & 0o777, 0o600);
});

serverTest('a workspace folder that cannot be reached does not stop the start: its disk can be out', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'mosfeteer-away-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // A folder in a file cannot be made, as one on a removed disk cannot be.
  await writeFile(join(root, 'disk'), '');
  await mkdir(join(root, 'data'));
  const away = join(root, 'disk', 'Schematics');
  await writeFile(join(root, 'data', 'settings.json'), JSON.stringify({ workspace: away, recent: [] }));
  const lines = [];
  const app = await startApp({ port: 0, dataRoot: join(root, 'data'), log: (line) => lines.push(line) });
  t.after(() => app.close());
  assert.match(lines.join('\n'), /cannot open the workspace folder/i);
  const info = await (await fetch(`${app.url}api/workspace`)).json();
  assert.equal(info.workspace, away);
  assert.deepEqual(info.documents, []);
  // A folder asked for by name must be there.
  await assert.rejects(startApp({ port: 0, dataRoot: join(root, 'other'), workspace: away }), { code: 'ENOTDIR' });
});
