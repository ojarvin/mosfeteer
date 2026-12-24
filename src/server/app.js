/**
 * Local HTTP server for the Mosfeteer editor. Uses only Node built-ins.
 *
 * Static files: the editor (`/src/web`) and the shared core (`/src/core`).
 * Document API: files addressed by absolute path, plus a workspace folder that
 * the document picker lists and new documents are saved into.
 * Command API: `/api/circuits/<name>` (read), `.../cmd`, and `/api/active` for the
 * CLI; `<name>` is `<workspace>/<name>.json`.
 */

import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand } from '../core/commands.js';
import { createDocument, documentKind, loadDocument } from '../core/document.js';
import { settledHistory } from '../core/save-history.js';
import { nextSavedNames } from '../core/model.js';
import {
  absolutePath, browseFolder, browseNearestFolder, deleteDocumentFile, describeDocument, documentNameFromPath, documentPathFor,
  fileRevision, isJsonFile, listDocuments, loadDocumentFile, readDocumentFile, readPreviousState, serializeDocument, validDocumentName, writeFileAtomic,
} from './documents.js';
import { findChromium, printReportToPdf, printSvgToPdf } from './browser.js';
import { svgPixelSize, svgString } from '../core/render.js';
import { DRAWING_EXPORT_OPTIONS } from '../core/selection-drawing.js';
import { symbolSheet } from '../core/symbol-sheet.js';
import { codeFingerprint } from './fingerprint.js';
import { pngsToPdf } from './pdf-raster.js';
import { allowedHosts, checkRequest } from './request-guard.js';
import { createSettingsStore, defaultWorkspace } from './settings.js';

export const APP_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const DEFAULT_PORT = 47280;

const STATIC_DIRS = [join(APP_ROOT, 'src', 'web') + sep, join(APP_ROOT, 'src', 'core') + sep];
// The editor loads only its own module script and same-origin assets, so it can
// run under a strict policy. Inline styles stay allowed: the page and the
// rendered SVG both position elements with `style` attributes. `data:` images
// are the PNG export's rasterization step.
const CONTENT_SECURITY_POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self' data:", "connect-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');
const MIME = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// A CLI circuit name maps to one workspace file, so keep it shell-friendly.
function commandCircuitName(value) {
  let name;
  try { name = decodeURIComponent(value); } catch { return null; }
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(name) ? name : null;
}

function httpError(message, status = 400, code) {
  return Object.assign(new Error(message), { status, ...(code ? { code } : {}) });
}

/** Exact analysis results carry BigInt numerators: written as digits. */
const bigintDigits = (key, value) => (typeof value === 'bigint' ? String(value) : value);

function json(res, status, value, headers = {}) {
  // Serialized before the head goes out, so a value that cannot be written
  // fails the request instead of leaving an empty 200.
  const body = JSON.stringify(value, bigintDigits);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store, max-age=0', ...headers });
  res.end(body);
}

function revisionHeaders(revision) {
  return revision ? { ETag: `"${revision}"`, 'X-Circuit-Revision': revision } : {};
}

function matchesEtag(req, revision) {
  const value = req.headers['if-none-match'];
  if (!revision || !value) return false;
  return value.split(',').some((tag) => ['*', revision, `"${revision}"`].includes(tag.trim()));
}

async function requestBody(req, limit = 10_000_000) {
  // Decode one time at the end: a multi-byte character split across two chunks
  // is mangled by concatenating each chunk's own string conversion.
  // An oversized body is read to its end all the same: answering before the
  // client has sent it all resets the connection, and the browser then sees
  // only "Failed to fetch" instead of the reason.
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= limit) chunks.push(chunk);
  }
  if (size > limit) throw httpError(`request body too large (${Math.round(size / 1e6)} MB; the limit is ${Math.round(limit / 1e6)} MB)`, 413);
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw httpError('request body is not valid JSON');
  }
  if (body === null || typeof body !== 'object') throw httpError('request body is not a JSON object');
  return body;
}

function openInFileManager(path) {
  const [command, args] = process.platform === 'darwin' ? ['open', ['-R', path]]
    : process.platform === 'win32' ? ['explorer.exe', [`/select,${path}`]]
      : ['xdg-open', [dirname(path)]];
  const child = spawn(command, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
}

// The API reads and writes any file the user can, so it is reachable from
// this machine only. There is deliberately no option to listen elsewhere.
const LISTEN_HOST = '127.0.0.1';

export async function startApp({
  port = DEFAULT_PORT,
  dataRoot = join(APP_ROOT, 'data'),
  workspace: workspaceOverride = null,
  pdfBrowser = findChromium(),
  exitWhenIdle = false,
  onIdle = () => process.exit(0),
  log = (line) => console.log(line),
  codeVersion = () => codeFingerprint(APP_ROOT),
} = {}) {
  const version = codeVersion();
  // Documents pass through this process's model on each write. After the code
  // on disk changes, the browser runs the new code but this process still
  // writes with the old model, which drops what it does not know (a format
  // marker, say) and corrupts the next load. Refuse instead; the editor keeps
  // the edit as its local draft until the app is relaunched.
  const assertCurrentCode = () => {
    if (codeVersion() !== version) {
      throw httpError('Mosfeteer was updated after this server started. Close all editor windows, start Mosfeteer again, and save again', 409, 'server-outdated');
    }
  };
  const settings = createSettingsStore(join(dataRoot, 'settings.json'));
  await settings.load();
  if (workspaceOverride) await settings.update({ workspace: resolve(workspaceOverride) });
  const workspace = () => settings.get().workspace || defaultWorkspace();
  try {
    await mkdir(workspace(), { recursive: true });
  } catch (error) {
    // The folder of the last time can be on a disk that is out now. The
    // editor starts, and a different folder can be chosen there.
    if (workspaceOverride) throw error;
    log(`Cannot open the workspace folder ${workspace()}: ${error.message}`);
  }

  const locks = new Map();
  const withLock = (key, action) => {
    const run = (locks.get(key) || Promise.resolve()).catch(() => {}).then(action);
    locks.set(key, run);
    return run.finally(() => { if (locks.get(key) === run) locks.delete(key); });
  };

  /** Send the document file at `path` as `body(state)` gives it, under its
   *  lock and with its revision; 304 when the client has that revision. */
  async function sendDocument(req, res, path, body) {
    await withLock(path, async () => {
      const revision = await fileRevision(path);
      if (matchesEtag(req, revision)) {
        res.writeHead(304, { 'Cache-Control': 'no-store, max-age=0', ...revisionHeaders(revision) });
        res.end();
        return;
      }
      json(res, 200, await body(await readDocumentFile(path)), revisionHeaders(revision));
    });
  }

  // ----- active circuit (CLI) ----------------------------------------------
  const activeFile = join(dataRoot, 'active.json');
  let activeName = '';
  try {
    const data = JSON.parse(await readFile(activeFile, 'utf8'));
    if (typeof data.active === 'string' && commandCircuitName(data.active)) activeName = data.active;
  } catch { /* no active circuit */ }
  const circuitPath = (name) => documentPathFor(workspace(), name);
  async function setActive(name) {
    if (name === activeName) return;
    activeName = name;
    try {
      await mkdir(dataRoot, { recursive: true });
      await writeFile(`${activeFile}.tmp`, JSON.stringify({ active: name, ts: Date.now() }));
      await rename(`${activeFile}.tmp`, activeFile);
    } catch (error) {
      log(`warning: cannot persist active circuit: ${error.message}`);
    }
  }

  // ----- sessions (auto-exit when the last editor tab closes) --------------
  const sessions = new Map();
  let everConnected = false;
  let idleSince = Date.now();
  const SESSION_TIMEOUT = 3 * 60_000; // background tabs can only tick one time each minute
  const CLOSE_GRACE = 15_000; // survive a reload
  const NEVER_CONNECTED_TIMEOUT = 5 * 60_000;
  let idleTimer = null;
  if (exitWhenIdle) {
    idleTimer = setInterval(() => {
      const now = Date.now();
      for (const [id, seen] of sessions) if (now - seen > SESSION_TIMEOUT) sessions.delete(id);
      if (sessions.size) { idleSince = now; return; }
      if (now - idleSince > (everConnected ? CLOSE_GRACE : NEVER_CONNECTED_TIMEOUT)) {
        log('No editor windows are open; stopping.');
        clearInterval(idleTimer);
        server.close();
        onIdle();
      }
    }, 2_000);
    idleTimer.unref?.();
  }

  async function workspaceInfo() {
    const documents = await listDocuments(workspace());
    const inWorkspace = new Set(documents.map((document) => document.path));
    const recent = [];
    for (const path of settings.get().recent) {
      if (inWorkspace.has(path)) continue;
      try {
        if ((await stat(path)).isFile()) {
          const document = await describeDocument(path);
          if (document.kind) recent.push(document);
        }
      } catch { /* moved or deleted; keep the entry in case it comes back */ }
    }
    return { workspace: workspace(), home: homedir(), sep, documents, recent };
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method;

    // Each symbol, as the live registry draws it: the reference sheet the
    // editor shows under Settings, for scripted visual checks.
    if (pathname === '/api/symbols.svg' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store, max-age=0' });
      res.end(svgString(symbolSheet(), DRAWING_EXPORT_OPTIONS));
      return;
    }

    if (pathname === '/api/health' && method === 'GET') {
      json(res, 200, { app: 'mosfeteer', root: APP_ROOT, pid: process.pid, version });
      return;
    }

    if (pathname === '/api/session' && method === 'POST') {
      const body = await requestBody(req);
      const id = String(body.id || '');
      if (id) {
        if (body.closing) sessions.delete(id);
        else { sessions.set(id, Date.now()); everConnected = true; }
      }
      idleSince = Date.now();
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (pathname === '/api/workspace') {
      if (method === 'GET') { json(res, 200, await workspaceInfo()); return; }
      if (method === 'PUT') {
        const body = await requestBody(req);
        const dir = absolutePath(body.path);
        await mkdir(dir, { recursive: true });
        if (!(await stat(dir)).isDirectory()) throw httpError(`"${dir}" is not a folder`);
        await settings.update({ workspace: dir });
        json(res, 200, await workspaceInfo());
        return;
      }
    }

    if (pathname === '/api/browse' && method === 'GET') {
      const dir = absolutePath(url.searchParams.get('dir') || workspace());
      // Opening the browser on a folder that is now gone shows its nearest parent.
      const listing = url.searchParams.get('nearest') === '1' ? await browseNearestFolder(dir) : await browseFolder(dir);
      json(res, 200, { ...listing, home: homedir(), workspace: workspace(), sep });
      return;
    }

    if (pathname === '/api/folders' && method === 'POST') {
      const body = await requestBody(req);
      const parent = absolutePath(body.dir);
      const name = validDocumentName(body.name);
      if (!name) throw httpError('invalid folder name');
      const dir = join(parent, name);
      await mkdir(dir);
      json(res, 201, { path: dir });
      return;
    }

    if (pathname === '/api/reveal' && method === 'POST') {
      const body = await requestBody(req);
      const path = absolutePath(body.path);
      await stat(path);
      openInFileManager(path);
      json(res, 200, { path });
      return;
    }

    if (pathname === '/api/export' && method === 'POST') {
      json(res, 200, await exportFiles(await requestBody(req, 150_000_000)));
      return;
    }

    if (pathname === '/api/document') {
      if (method === 'GET') {
        const path = absolutePath(url.searchParams.get('path'));
        await sendDocument(req, res, path, async (state) => {
          if (url.searchParams.get('open') === '1') await settings.addRecent(path);
          return { name: documentNameFromPath(path), path, dir: dirname(path), state };
        });
        return;
      }
      if (method === 'PUT') {
        const body = await requestBody(req);
        const path = body.path
          ? absolutePath(body.path)
          : documentPathFor(body.dir ? absolutePath(body.dir) : workspace(), body.name);
        if (!isJsonFile(path)) throw httpError('documents must be saved as .json files');
        assertCurrentCode();
        let document;
        try {
          // The document remembers the names it was saved under (a link to
          // a former name can find it: core/workspace-check.js).
          document = loadDocument({ ...body.state, names: nextSavedNames(body.state?.names, documentNameFromPath(path)) });
        } catch (error) {
          const hint = error.message.includes('unknown component type') ? '; restart the server after changing the symbol registry' : '';
          throw httpError(`cannot save document: ${error.message}${hint}`);
        }
        const revision = await withLock(path, async () => {
          // What the windows show does not bring a deleted file back.
          if (body.existing === true && !await fileRevision(path)) throw httpError(`"${documentNameFromPath(path)}" was not found`, 404);
          // A window saves over the version it last saw. A file changed after that
          // (by a command, another window, a program) is not overwritten
          // unasked: the editor asks, then saves again with `force`.
          if (typeof body.baseRevision === 'string' && body.force !== true) {
            const current = await fileRevision(path);
            if (current && current !== body.baseRevision) {
              throw httpError(`"${documentNameFromPath(path)}" changed on disk after this window last loaded it`, 409, 'changed');
            }
          }
          // The save history follows the drawing (core/save-history.js):
          // read against the file as it was, the editor's Save a save point.
          document.history = settledHistory(document.toJSON(), {
            previous: await readPreviousState(path),
            sent: body.state,
            baseText: typeof body.historyBase === 'string' ? body.historyBase : null,
            savePoint: body.savePoint === true,
          });
          await writeFileAtomic(path, serializeDocument(document), { overwrite: body.overwrite === true });
          return fileRevision(path);
        });
        await settings.addRecent(path);
        json(res, 200, { name: documentNameFromPath(path), path, dir: dirname(path), kind: documentKind(body.state), ...(document.history ? { history: document.history } : {}) }, revisionHeaders(revision));
        return;
      }
      if (method === 'DELETE') {
        const path = absolutePath(url.searchParams.get('path'));
        await withLock(path, () => deleteDocumentFile(path));
        await settings.removeRecent(path);
        if (activeName && circuitPath(activeName) === path) await setActive('');
        json(res, 200, { path, deleted: true });
        return;
      }
    }

    if (pathname === '/api/active') {
      if (method === 'GET') {
        const active = activeName;
        const path = active ? circuitPath(active) : '';
        const revision = active ? await withLock(path, () => fileRevision(path)) : null;
        json(res, 200, { active, path }, revision ? { 'X-Active-Revision': revision } : {});
        return;
      }
      if (method === 'PUT' || method === 'POST') {
        const body = await requestBody(req);
        const name = body && typeof body.active === 'string' ? commandCircuitName(body.active) : null;
        if (!name) throw httpError('invalid circuit name');
        await setActive(name);
        json(res, 200, { active: activeName, path: circuitPath(activeName) });
        return;
      }
      if (method === 'DELETE') {
        await setActive('');
        json(res, 200, { active: '' });
        return;
      }
    }

    const readMatch = pathname.match(/^\/api\/circuits\/([^/]+)$/);
    if (readMatch && method === 'GET') {
      const name = commandCircuitName(readMatch[1]);
      if (!name) throw httpError('invalid circuit name');
      const path = circuitPath(name);
      await sendDocument(req, res, path, (state) => ({ name, path, state }));
      return;
    }

    const commandMatch = pathname.match(/^\/api\/circuits\/([^/]+)\/cmd$/);
    if (commandMatch && method === 'POST') {
      const name = commandCircuitName(commandMatch[1]);
      if (!name) throw httpError('invalid circuit name');
      await runCircuitCommands(req, res, name, circuitPath(name));
      return;
    }

    json(res, 404, { error: 'unknown API endpoint' });
  }

  /**
   * Write rendered exports next to each other: `<dir>/<name>.svg|png|pdf`.
   * The editor renders SVG and PNG (the browser measures equation labels);
   * PDF is printed from the SVG by headless Chromium, or embeds the PNG when
   * no Chromium-family browser is installed.
   */
  async function exportFiles(body) {
    const dir = absolutePath(body.dir);
    const name = validDocumentName(body.name);
    if (!name) throw httpError('invalid export file name');
    if (typeof body.report === 'string') return exportReport(body, dir, name);
    const formats = exportFormats(body, ['svg', 'png', 'pdf']);
    if (!formats.length) throw httpError('choose at least one export format');
    const svg = typeof body.svg === 'string' ? body.svg : '';
    if (!/^\s*<svg\b/i.test(svg)) throw httpError('export is missing its SVG rendering');
    const pngData = (value) => {
      const match = typeof value === 'string' ? value.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/) : null;
      return match ? Buffer.from(match[1], 'base64') : null;
    };
    const png = pngData(body.png);
    // The PDF fallback raster can be finer than the PNG export's resolution.
    const pdfPng = pngData(body.pdfPng) || png;
    // A drawing's beats can go into one PDF, a page each (their SVGs, and a
    // raster of each for the fallback); the single SVG is then the first.
    const pdfPages = Array.isArray(body.pdfPages) ? body.pdfPages : null;
    if (pdfPages && (!pdfPages.length || !pdfPages.every((page) => typeof page === 'string' && /^\s*<svg\b/i.test(page)))) throw httpError('each PDF page must be an SVG rendering');
    const pdfPngPages = Array.isArray(body.pdfPngPages) ? body.pdfPngPages.map(pngData) : null;
    if (pdfPngPages && (pdfPngPages.length !== pdfPages?.length || pdfPngPages.some((page) => !page))) throw httpError('each PDF page needs its PNG rendering');
    if (formats.includes('png') && !png) throw httpError('export is missing its PNG rendering');

    const paths = await exportPaths(body, dir, name, formats);

    // Render everything before writing, so a failed PDF leaves no partial export.
    const contents = {};
    const notes = [];
    if (paths.svg) contents.svg = svg;
    if (paths.png) contents.png = png;
    if (paths.pdf) {
      try {
        contents.pdf = await printSvgToPdf(pdfPages || svg, { browser: pdfBrowser });
      } catch (error) {
        const rasters = pdfPages ? pdfPngPages : pdfPng && [pdfPng];
        if (!rasters) throw httpError(`cannot create PDF: ${error.message}`, 500);
        // Each page its own drawing's size, as the vector PDF has it.
        const sizes = (pdfPages || [svg]).map((page) => {
          const { width, height } = svgPixelSize(page);
          return { widthPt: width * 0.75, heightPt: height * 0.75 };
        });
        contents.pdf = pngsToPdf(rasters, sizes);
        notes.push(error.code === 'no-browser'
          ? 'PDF contains a high-resolution image because no Chrome, Chromium, Edge, or Brave browser was found for vector output.'
          : `PDF contains a high-resolution image because vector printing failed: ${error.message}`);
      }
    }
    return writeExport(dir, paths, contents, notes);
  }

  const exportFormats = (body, known) => [...new Set((Array.isArray(body.formats) ? body.formats : []).filter((format) => known.includes(format)))];

  /** The file of each format, { format: path }. A file that is there is
   *  refused, unless the request overwrites it. */
  async function exportPaths(body, dir, name, formats) {
    const paths = Object.fromEntries(formats.map((format) => [format, join(dir, `${name}.${format}`)]));
    if (body.overwrite === true) return paths;
    const existing = [];
    for (const path of Object.values(paths)) {
      try { await stat(path); existing.push(path); } catch { /* free */ }
    }
    if (existing.length) {
      throw Object.assign(httpError(`${existing.length === 1 ? 'a file' : 'files'} with this name already exist${existing.length === 1 ? 's' : ''}`, 409, 'exists'), { existing });
    }
    return paths;
  }

  async function writeExport(dir, paths, contents, notes = []) {
    for (const [format, path] of Object.entries(paths)) await writeFileAtomic(path, contents[format]);
    return { dir, paths: Object.values(paths), notes };
  }

  /** A report (core/report.js): its HTML, and a PDF printed from it by
   *  headless Chromium, its contents' page numbers put in from the print
   *  (both files then carry them). A report has no image to fall back on. */
  async function exportReport(body, dir, name) {
    const formats = exportFormats(body, ['html', 'pdf']);
    if (!formats.length) throw httpError('choose PDF or HTML for a report');
    if (!/^\s*<!doctype html>/i.test(body.report)) throw httpError('the report is not an HTML document');
    const paths = await exportPaths(body, dir, name, formats);
    const contents = { html: body.report };
    if (paths.pdf) {
      try {
        Object.assign(contents, await printReportToPdf(body.report, { browser: pdfBrowser }));
      } catch (error) {
        throw httpError(error.code === 'no-browser'
          ? 'a report\'s PDF needs Chrome, Chromium, Edge, or Brave; export it as HTML and print that from a browser'
          : `cannot create the report's PDF: ${error.message}`, 500);
      }
    }
    return writeExport(dir, paths, contents);
  }

  /** The workspace's other designs, newest first, for `arrange` to search
   *  and a report to include (only read when a command needs them). A file
   *  that does not load as a design is passed over. */
  async function otherDesigns(path) {
    const designs = [];
    for (const document of await listDocuments(workspace())) {
      if (document.path === path || document.kind !== 'circuit') continue;
      try {
        const { document: circuit } = await loadDocumentFile(document.path);
        designs.push({ circuit, name: document.name, path: document.path, time: (await stat(document.path)).mtimeMs });
      } catch { /* unreadable: not searched */ }
    }
    return designs.sort((a, b) => b.time - a.time);
  }

  async function runCircuitCommands(req, res, name, path) {
    const body = await requestBody(req);
    const rawCmd = body.cmd;
    if (rawCmd === undefined || rawCmd === null) throw httpError('missing "cmd" field (string or newline-separated string)');
    const lines = Array.isArray(rawCmd)
      ? rawCmd.map(String).filter((line) => line.trim() !== '')
      : String(rawCmd).split('\n').map((line) => line.trim()).filter(Boolean);
    const { revision, ...response } = await withLock(path, async () => {
      let circuit;
      let previous = null;
      try {
        ({ state: previous, document: circuit } = await loadDocumentFile(path));
      } catch (error) {
        if (error.status !== 404) throw error;
        circuit = createDocument();
      }
      const results = [];
      let mutated = false;
      // Read only for a command that needs them: arrange searches them, a report includes them, the notes link to them.
      const io = lines.some((line) => /^\s*(arrange|report|notes?\s+check)\b/i.test(line)) ? { designs: await otherDesigns(path), name } : {};
      // A data plot's file comes with the command (the CLI reads it): the
      // server never reads a path it is given.
      const files = body.files && typeof body.files === 'object' ? body.files : {};
      io.readDataFile = (file) => {
        if (typeof files[file] !== 'string') throw new Error(`the file ${file} did not come with the command (the CLI sends it)`);
        return files[file];
      };
      for (const line of lines) {
        try {
          const result = runCommand(circuit, line, io);
          results.push({ ok: true, text: result.text, json: result.json, mutated: !!result.mutated });
          if (result.mutated) mutated = true;
        } catch (error) {
          results.push({ ok: false, error: error.message, line });
          break; // stop on first error so state is consistent
        }
      }
      if (mutated) {
        assertCurrentCode();
        circuit.savedNames = nextSavedNames(circuit.savedNames, documentNameFromPath(path));
        // A scripted edit is no save point; the history follows it.
        circuit.history = settledHistory(circuit.toJSON(), { previous });
        await writeFileAtomic(path, serializeDocument(circuit));
      }
      await setActive(name);
      return { name, path, mutated, results, state: circuit.toJSON(), revision: await fileRevision(path) };
    });
    json(res, 200, response, revisionHeaders(revision));
  }

  async function serveStatic(req, res, url) {
    const headers = { 'Cache-Control': 'no-store, max-age=0' };
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); } catch { pathname = ''; }
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(302, { Location: `/src/web/index.html${url.search}`, ...headers });
      res.end();
      return;
    }
    if (pathname === '/favicon.ico') pathname = '/src/web/icon.svg';
    const filePath = normalize(join(APP_ROOT, pathname));
    const allowed = STATIC_DIRS.some((dir) => filePath.startsWith(dir));
    let data;
    try {
      if (!allowed) throw new Error('not served');
      data = await readFile(filePath);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
      res.end('Not Found');
      return;
    }
    const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
    // A charset only for text: a font or an image is bytes.
    const text = /^text\/|\/(?:json|svg\+xml)$/.test(type);
    res.writeHead(200, {
      'Content-Type': text ? `${type}; charset=utf-8` : type,
      'Content-Security-Policy': CONTENT_SECURITY_POLICY,
      'X-Content-Type-Options': 'nosniff',
      ...headers,
    });
    res.end(data);
  }

  let hosts = allowedHosts(port);
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const api = url.pathname.startsWith('/api/');
      const refused = checkRequest({ headers: req.headers, api }, hosts);
      if (refused) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end(`Forbidden: ${refused}`);
        return;
      }
      if (api) await handleApi(req, res, url);
      else await serveStatic(req, res, url);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      const status = Number.isInteger(error.status) ? error.status
        : error.code === 'ENOENT' ? 404
          : error.code === 'EEXIST' ? 409
            : error.code === 'EACCES' || error.code === 'EPERM' ? 403
              : 500;
      json(res, status, { error: error.message, ...(typeof error.code === 'string' ? { code: error.code } : {}), ...(error.existing ? { existing: error.existing } : {}) });
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, LISTEN_HOST, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });
  const actualPort = server.address().port;
  hosts = allowedHosts(actualPort);
  const url = `http://${LISTEN_HOST}:${actualPort}/`;
  return {
    server,
    url,
    port: actualPort,
    workspace,
    async close() {
      if (idleTimer) clearInterval(idleTimer);
      await new Promise((done) => server.close(() => done()));
      await settings.flush();
    },
  };
}
