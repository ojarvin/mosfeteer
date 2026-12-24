import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

// The generated browser-only bundle, with its modules reachable but the DOM
// entry point left unrun.
async function bundleRequire() {
  const source = await readFile(new URL('../browser-only/browser-only.js', import.meta.url), 'utf8');
  const entry = '  __require(__entry);\n}';
  assert.ok(source.includes(entry), 'bundle entry point moved');
  const context = {};
  runInNewContext(source.replace(entry, '  globalThis.__require = __require;\n}').replace('__MOSFETEER_BUNDLE("src/web/main.js");', '__MOSFETEER_BUNDLE();'), context);
  return context.__require;
}

test('browser-only bundle keeps imports live across the beats/model cycle', async () => {
  const require = await bundleRequire();
  const { Circuit } = require('src/core/model.js');
  const { runCommand } = require('src/core/commands.js');
  const { phaseBeats } = require('src/core/beats.js');
  const circuit = new Circuit();
  runCommand(circuit, 'add switch_open S1 --at 0 0');
  runCommand(circuit, 'add switch_open S2 --at 400 0');
  circuit.components.get('S1').value = 'phi1';
  circuit.components.get('S2').value = 'phi2';
  assert.equal(phaseBeats(circuit), 2);
  assert.equal(circuit.beats.map((beat) => beat.name).join(), 'phi1,phi2');
});

test('browser-only bundle publishes every exported function, generators included', async () => {
  const require = await bundleRequire();
  const { readdir } = await import('node:fs/promises');
  const source = await readFile(new URL('../browser-only/browser-only.js', import.meta.url), 'utf8');
  const missing = [];
  for (const dir of ['src/core', 'src/core/analysis', 'src/core/components', 'src/web']) {
    for (const name of await readdir(new URL(`../${dir}/`, import.meta.url))) {
      if (!name.endsWith('.js')) continue;
      const id = `${dir}/${name}`;
      // Only modules the bundle carries (the entry point's import graph).
      if (!source.includes(`__modules[${JSON.stringify(id)}]`) || id === 'src/web/main.js') continue;
      const text = await readFile(new URL(`../${id}`, import.meta.url), 'utf8');
      const names = [...text.matchAll(/^export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
      if (!names.length) continue;
      let exports;
      try { exports = require(id); } catch { continue; } // a module that needs the DOM to load
      for (const fn of names) if (typeof exports[fn] !== 'function') missing.push(`${id} ${fn}`);
    }
  }
  assert.deepEqual(missing, []);
  // The rounding search, a generator, runs from the bundle.
  const { polishSearch } = require('src/core/analysis/rounding.js');
  assert.equal(typeof polishSearch({ free: [] }, { own: {}, snapped: { fractions: {}, groups: [] } }).next, 'function');
});

test('browser-only bundle runs the optimizer worker from its own source, which scores in a blob worker', async () => {
  const source = await readFile(new URL('../browser-only/browser-only.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../browser-only/index.html', import.meta.url), 'utf8');
  assert.match(html, /worker-src [^;]*blob:/);
  const context = {};
  runInNewContext(source.replace('__MOSFETEER_BUNDLE("src/web/main.js");', ''), context);
  const bundle = context.__MOSFETEER_BUNDLE;
  assert.equal(typeof bundle, 'function');
  // The source optimize-ui.js starts its workers from.
  const worker = `(${bundle})("src/web/optimize-worker.js");`;
  // Run it as a worker would: messages in, messages out.
  const sent = [];
  let listener = null;
  const self = { addEventListener: (type, fn) => { if (type === 'message') listener = fn; }, postMessage: (data) => sent.push(data) };
  runInNewContext(worker, { self });
  const { Circuit } = await import('../src/core/model.js');
  const { runCommand } = await import('../src/core/commands.js');
  const circuit = new Circuit();
  for (const line of ['add input U --at 0 0', 'add gain K1 --at 400 0 --value k', 'add output V --at 800 0', 'connect U.p K1.in', 'connect K1.out V.p']) runCommand(circuit, line);
  listener({ data: { type: 'init', circuit: circuit.toJSON(), problem: { output: 'V', sources: { U: 'input' }, band: { f0: 0, bw: 0.01 }, values: { k: 1 }, setup: { specs: [{ action: 'maximize', measure: 'average', input: 'U', band: 'signal' }] } } } });
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0])), { type: 'ready', ok: true, error: null });
  listener({ data: { type: 'evaluate', id: 7, batch: [{ k: 2 }] } });
  assert.equal(sent[1].id, 7);
  assert.ok(Math.abs(sent[1].scores[0].specs[0] - 20 * Math.log10(2)) < 1e-6);
});

test('browser-only build ships the math font and the report faces once, in a script of their own', async () => {
  const { access } = await import('node:fs/promises');
  const source = await readFile(new URL('../browser-only/fonts.js', import.meta.url), 'utf8');
  const bundle = await readFile(new URL('../browser-only/browser-only.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../browser-only/index.html', import.meta.url), 'utf8');
  const css = await readFile(new URL('../browser-only/style.css', import.meta.url), 'utf8');
  // The math face, and the report's four text faces (each once).
  assert.equal(source.match(/data:font\/woff2;base64,[A-Za-z0-9+/]{1000}/g).length, 5);
  assert.match(source, /new FontFace\('Latin Modern Math'/);
  assert.doesNotMatch(bundle, /data:font\/woff2;base64,[A-Za-z0-9+/]{1000}/);
  // The page loads the fonts before the program that reads them.
  assert.ok(html.indexOf('src="fonts.js') > 0 && html.indexOf('src="fonts.js') < html.indexOf('src="browser-only.js'));
  const reportFonts = JSON.parse(source.match(/globalThis\.__MOSFETEER_REPORT_FONTS = (\{.*\});/)[1]);
  assert.deepEqual(Object.keys(reportFonts), ['regular', 'italic', 'bold', 'bolditalic']);
  assert.doesNotMatch(css, /latinmodern-math\.woff2/);
  await assert.rejects(access(new URL('../browser-only/fonts/latinmodern-math.woff2', import.meta.url)));
});

test('the service worker stores the files that the page of its version loads', async () => {
  const read = (name) => readFile(new URL(`../browser-only/${name}`, import.meta.url), 'utf8');
  const html = await read('index.html');
  const files = JSON.parse((await read('service-worker.js')).match(/^const FILES = (.*);$/m)[1]);
  assert.match(files[0], /^index\.html\?v=/, 'the page is first');
  for (const name of ['browser-only.js', 'fonts.js', 'style.css']) {
    const address = html.match(new RegExp(`"(${name.replaceAll('.', '\\.')}\\?v=[0-9a-f]+)"`))?.[1];
    assert.ok(address && files.includes(address), `${name} has one address`);
  }
  const manifest = JSON.parse(await read('manifest.webmanifest'));
  assert.equal(manifest.display, 'standalone');
  for (const file of [...files, ...manifest.icons.map(({ src }) => src), html.match(/apple-touch-icon" href="([^"]+)"/)[1]]) {
    await access(new URL(`../browser-only/${file.split('?')[0]}`, import.meta.url));
  }
});

test('browser-only/ is the build of the present source (npm run browser-only)', async () => {
  const committed = fileURLToPath(new URL('../browser-only', import.meta.url));
  const built = await mkdtemp(join(tmpdir(), 'mosfeteer-build-'));
  try {
    await promisify(execFile)(process.execPath, [fileURLToPath(new URL('../scripts/build_browser_only.mjs', import.meta.url)), built]);
    const files = (await readdir(built, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath ?? entry.path, entry.name).slice(built.length + 1));
    assert.ok(files.length > 5);
    const stale = [];
    for (const file of files) if (!(await readFile(join(built, file))).equals(await readFile(join(committed, file)).catch(() => Buffer.alloc(0)))) stale.push(file);
    assert.deepEqual(stale, [], 'run npm run browser-only, and commit the result');
  } finally {
    await rm(built, { recursive: true, force: true });
  }
});
