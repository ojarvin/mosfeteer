#!/usr/bin/env node
/**
 * Build the no-server browser entry point.
 *
 * The source editor is intentionally kept as ordinary ES modules for normal
 * development. Browsers commonly block file:// module imports, though, so the
 * browser-only release gets one generated classic script plus the existing
 * stylesheet and font assets.
 */

import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripScript, stripStyles } from './strip_source.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = join(ROOT, 'src', 'web', 'main.js');
// The optimizer's worker thread, in the same bundle: a page opened from a
// file cannot load a worker script, but it can start one from the bundle's
// source.
const WORKER_ENTRY = join(ROOT, 'src', 'web', 'optimize-worker.js');
// A folder as an argument: the test builds there and compares (test/browser-only-build.test.js).
const OUTPUT_DIR = process.argv[2] || join(ROOT, 'browser-only');
let modules = new Map();

function moduleId(file) {
  return relative(ROOT, file).split(sep).join('/');
}

function resolveImport(from, specifier) {
  if (!specifier.startsWith('.')) throw new Error(`browser bundle cannot resolve external import "${specifier}"`);
  const file = resolve(dirname(from), specifier);
  return extname(file) ? file : `${file}.js`;
}

function exportList(raw) {
  return raw.split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [local, as, publicName] = part.split(/\s+/);
    return { local, publicName: as === 'as' ? publicName : local };
  });
}

function importBindings(specifier, dependency) {
  const source = specifier.trim();
  if (source.startsWith('{')) {
    const bindings = source.slice(1, source.lastIndexOf('}')).split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
      const [imported, as, local] = part.split(/\s+/);
      return as === 'as' ? `${imported}: ${local}` : imported;
    });
    // Named imports are re-read one time each module finishes loading, like ESM's
    // live bindings: a module in an import cycle (beats <-> model) otherwise
    // keeps the other's still-empty exports.
    const names = bindings.map((binding) => binding.split(':').pop().trim());
    return `let ${names.join(', ')}; __bind(() => { ({ ${bindings.join(', ')} } = __require(${JSON.stringify(dependency)})); });`;
  }
  if (source.startsWith('* as ')) return `const ${source.slice(5).trim()} = __require(${JSON.stringify(dependency)});`;
  throw new Error(`browser bundle encountered an unsupported import: ${specifier}`);
}

async function loadModule(file) {
  const id = moduleId(file);
  if (modules.has(id)) return id;
  let source = await readFile(file, 'utf8');
  const dependencies = [];

  source = source.replace(/(^|\n)import\s+([\s\S]*?)\s+from\s+(['"])([^'"]+)\3\s*;?/g, (whole, prefix, specifier, quote, rawDependency) => {
    const dependencyFile = resolveImport(file, rawDependency);
    loadModuleLater(dependencyFile);
    dependencies.push(importBindings(specifier, moduleId(dependencyFile)));
    return prefix;
  });

  const exports = [];
  source = source.replace(/^export\s*{\s*([^}]+)\s*}\s*from\s*(['"])([^'"]+)\2\s*;?/gm, (_whole, raw, _quote, rawDependency) => {
    const dependencyFile = resolveImport(file, rawDependency);
    loadModuleLater(dependencyFile);
    for (const { local, publicName } of exportList(raw)) exports.push(`__exports.${publicName} = __require(${JSON.stringify(moduleId(dependencyFile))}).${local};`);
    return '';
  });
  source = source.replace(/^export\s*{\s*([^}]+)\s*};?/gm, (_whole, raw) => {
    for (const { local, publicName } of exportList(raw)) exports.push(`__exports.${publicName} = ${local};`);
    return '';
  });
  // Function declarations are hoisted, so their exports are published before
  // the module's imports run, as native ESM does: a module in a cycle with
  // this one can call them when this one is still loading (main.js and the
  // editor modules split out of it).
  const hoisted = [];
  // Generators too (`export function* name`).
  for (const match of source.matchAll(/^export\s+(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/gm)) hoisted.push(`__exports.${match[1]} = ${match[1]};`);
  for (const match of source.matchAll(/^export\s+(?:const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) exports.push(`__exports.${match[1]} = ${match[1]};`);
  source = source.replace(/^export\s+(?=(?:async\s+)?(?:function|const|let|var|class)\b)/gm, '');

  // Reserve the module before walking its imports so the runtime can handle
  // the same benign cycles as native ESM (notably model/router helpers).
  modules.set(id, { source, dependencies, exports, hoisted });
  return id;
}

// Loading is synchronous from the transformer's point of view; this helper
// records a promise and the caller awaits all source reads after discovery.
let pending = new Map();
function loadModuleLater(file) {
  const id = moduleId(file);
  if (!pending.has(id)) pending.set(id, loadModule(file));
  return file;
}

/** The modules of `entries` as one function: it registers each module by
 *  id, runs on first require, and requires the id it is called with. */
async function bundleModules(entries) {
  modules = new Map();
  pending = new Map();
  for (const entry of entries) await loadModule(entry);
  while (pending.size) {
    const jobs = [...pending.values()];
    pending.clear();
    await Promise.all(jobs);
  }
  // Source reads finish in any order, so emit modules sorted by id: the bundle
  // only registers them (each runs on first __require), and a stable order keeps
  // rebuilds of unchanged sources byte-identical.
  const moduleSource = [...modules.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, module]) => [
    `__modules[${JSON.stringify(id)}] = function (__require, __exports) {`,
    ...module.hoisted,
    ...module.dependencies,
    stripScript(module.source),
    ...module.exports,
    '};',
  ].join('\n')).join('\n\n');
  return `function (__entry) {
  const __modules = Object.create(null);
  const __cache = Object.create(null);
  const __bindings = [];
  function __bind(read) {
    __bindings.push(read);
    read();
  }
  function __require(id) {
    if (__cache[id]) return __cache[id];
    const __exports = {};
    __cache[id] = __exports;
    if (!__modules[id]) throw new Error('browser bundle module not found: ' + id);
    __modules[id](__require, __exports);
    for (const read of __bindings) read();
    return __exports;
  }
${moduleSource}
  __require(__entry);
}`;
}

const bundleFunction = await bundleModules([ENTRY, WORKER_ENTRY]);

const fontBytes = await readFile(join(ROOT, 'src', 'web', 'fonts', 'latinmodern-math.woff2'));
const embeddedFontUrl = `data:font/woff2;base64,${fontBytes.toString('base64')}`;
// The report's text faces (web/drawing-export.js embeddedReportFontFaces).
const reportFonts = {};
for (const face of ['regular', 'italic', 'bold', 'bolditalic']) {
  reportFonts[face] = `data:font/woff2;base64,${(await readFile(join(ROOT, 'src', 'web', 'fonts', `lmroman10-${face}.woff2`))).toString('base64')}`;
}

// The fonts ride in a script of their own, as data URLs: a page opened from a
// file cannot read a font file to put it in an export, and no font has to be
// installed. The script changes only with the fonts, so a new version of the
// editor does not download them again. The page's face is made from it too
// (the stylesheet's @font-face is dropped below).
const fonts = `/* Generated by scripts/build_browser_only.mjs. Do not edit. */
globalThis.__MOSFETEER_FONT_URL = ${JSON.stringify(embeddedFontUrl)};
globalThis.__MOSFETEER_REPORT_FONTS = ${JSON.stringify(reportFonts)};
document.fonts.add(new FontFace('Latin Modern Math', \`url(\${globalThis.__MOSFETEER_FONT_URL}) format("woff2")\`, { display: 'block' }));
`;

const bundle = `/* Generated by scripts/build_browser_only.mjs. Do not edit. */
// This build has no server, on a disk or on a web host (persistence.js).
globalThis.__MOSFETEER_BROWSER_ONLY = true;
// Each module, as one function: the editor runs main.js from it, and the
// optimizer's worker threads run optimize-worker.js from its source
// (optimize-ui.js).
globalThis.__MOSFETEER_BUNDLE = ${bundleFunction};
__MOSFETEER_BUNDLE(${JSON.stringify(moduleId(ENTRY))});
`;

// The page opens from a web host (GitHub Pages) or from file://, where browsers disagree on what 'self' covers,
// so local files are allowed by scheme. Everything else the editor loads is a
// data: URL (the embedded font, cursors, PNG rasterization); downloads are
// blob: links, which navigate rather than load. Injected markup gets no script.
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'", "script-src 'self' file:", "style-src 'self' file: 'unsafe-inline'",
  "img-src 'self' file: data:", "font-src 'self' file: data:", "connect-src data:", "worker-src 'self' blob:", "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'",
].join('; ');

// Each address has a hash of the contents: the page and the files that it
// loads are always of one version, whatever the browser or the host stored.
const hashOf = (contents) => createHash('sha256').update(contents).digest('hex').slice(0, 12);

const sourceHtml = await readFile(join(ROOT, 'src', 'web', 'index.html'), 'utf8');
const sourceCss = await readFile(join(ROOT, 'src', 'web', 'style.css'), 'utf8');
// The face and the comment on it; the bundle registers the face.
const webCss = sourceCss.replace(/(?:\/\*(?:(?!\*\/)[\s\S])*\*\/\s*)?@font-face\s*{[^}]*latinmodern-math\.woff2[^}]*}\s*/, '');
if (webCss === sourceCss) throw new Error('browser-only build: src/web/style.css no longer matches (@font-face)');
const css = stripStyles(webCss);
const fontsUrl = `fonts.js?v=${hashOf(fonts)}`;
const scriptUrl = `browser-only.js?v=${hashOf(bundle)}`;
const styleUrl = `style.css?v=${hashOf(css)}`;
// An iPad's Home Screen takes the icon, the name, and the full screen from
// these, and not from the manifest.
const APP_TAGS = `<link rel="apple-touch-icon" href="icon-180.png" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Mosfeteer" />`;
const html = sourceHtml
  .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n  <meta http-equiv="Content-Security-Policy" content="${CONTENT_SECURITY_POLICY}" />`)
  .replace('<link rel="stylesheet" href="style.css" />', `${APP_TAGS}\n  <link rel="stylesheet" href="${styleUrl}" />`)
  .replace('<script type="module" src="main.js"></script>', `<script src="${fontsUrl}"></script>\n  <script src="${scriptUrl}"></script>`);
for (const marker of ['http-equiv="Content-Security-Policy"', `src="${fontsUrl}"`, `src="${scriptUrl}"`, `href="${styleUrl}"`]) {
  if (!html.includes(marker)) throw new Error(`browser-only build: src/web/index.html no longer matches (${marker})`);
}

const releaseHtml = html;

// The app on a device (src/web/web-app.js): its manifest, its icons, and the
// service worker with the files that it stores, the page first.
const ICONS = ['icon-180.png', 'icon-512.png'];
const MANIFEST = {
  name: 'Mosfeteer',
  short_name: 'Mosfeteer',
  description: 'Schematic editor',
  start_url: './',
  scope: './',
  display: 'standalone',
  icons: [
    { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
  ],
};
const serviceWorkerSource = await readFile(join(ROOT, 'src', 'web', 'service-worker.js'), 'utf8');
const version = hashOf(releaseHtml + serviceWorkerSource);
const STORED_FILES = [`index.html?v=${version}`, fontsUrl, scriptUrl, styleUrl, 'icon.svg', ...ICONS, 'manifest.webmanifest'];
const serviceWorker = `/* Generated by scripts/build_browser_only.mjs. Do not edit. */
const VERSION = ${JSON.stringify(version)};
const FILES = ${JSON.stringify(STORED_FILES)};
${serviceWorkerSource}`;
await mkdir(join(OUTPUT_DIR, 'fonts'), { recursive: true });
await copyFile(join(ROOT, 'src', 'web', 'icon.svg'), join(OUTPUT_DIR, 'icon.svg'));
const fontReadme = await readFile(join(ROOT, 'src', 'web', 'fonts', 'README.md'), 'utf8');
await writeFile(join(OUTPUT_DIR, 'fonts', 'README.md'), fontReadme.replace(/\n\n/, '\n\nIn this build the fonts ship inside `fonts.js`, as data URLs.\n\n'));
await copyFile(join(ROOT, 'src', 'web', 'fonts', 'GUST-FONT-LICENSE.txt'), join(OUTPUT_DIR, 'fonts', 'GUST-FONT-LICENSE.txt'));
await writeFile(join(OUTPUT_DIR, 'style.css'), css);
await writeFile(join(OUTPUT_DIR, 'fonts.js'), fonts);
await writeFile(join(OUTPUT_DIR, 'browser-only.js'), bundle);
await writeFile(join(OUTPUT_DIR, 'index.html'), releaseHtml);
for (const icon of ICONS) await copyFile(join(ROOT, 'src', 'web', icon), join(OUTPUT_DIR, icon));
await writeFile(join(OUTPUT_DIR, 'manifest.webmanifest'), `${JSON.stringify(MANIFEST, null, 2)}\n`);
await writeFile(join(OUTPUT_DIR, 'service-worker.js'), serviceWorker);
console.log(`Wrote browser-only/index.html and browser-only/browser-only.js (${modules.size} modules)`);
