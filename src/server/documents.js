/**
 * Document files on disk. A document is one self-contained JSON file that can
 * live anywhere: the workspace folder, a project repository, a shared drive.
 * Files use the plain `.json` extension.
 */

import { randomUUID } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { documentKind, loadDocument, validDocumentName } from '../core/document.js';
export { validDocumentName } from '../core/document.js';

export const DOCUMENT_EXTENSION = '.json';

/** Display name of a document file: its base name without the document extension. */
export function documentNameFromPath(path) {
  return basename(path).replace(/\.json$/i, '');
}

export function documentPathFor(dir, name) {
  const safe = validDocumentName(name);
  if (!safe) throw Object.assign(new Error('invalid document name'), { status: 400 });
  return join(dir, `${safe}${DOCUMENT_EXTENSION}`);
}

/** Resolve a client-supplied path. Only absolute paths are accepted: the server has no meaningful cwd for users. */
export function absolutePath(value) {
  const path = String(value ?? '');
  if (!path || !isAbsolute(path) || path.includes('\0')) {
    throw Object.assign(new Error('expected an absolute path'), { status: 400 });
  }
  return resolve(path);
}

export function isJsonFile(path) {
  return /\.json$/i.test(path);
}

/** A file's revision: its mtime in nanoseconds and its size, in base 36. The
 *  editor reads the time back for its "saved … ago" chip (modified-time.js). */
export async function fileRevision(path) {
  try {
    const info = await stat(path, { bigint: true });
    return `${info.mtimeNs.toString(36)}-${info.size.toString(36)}`;
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** A document file's parsed state, checked to load as a document. */
export async function readDocumentFile(path) {
  return (await loadDocumentFile(path)).state;
}

/** A document file's parsed state and the document it loads as: one load
 *  for a caller that needs both. */
export async function loadDocumentFile(path) {
  let text;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error(`"${basename(path)}" was not found`), { status: 404 });
    if (error.code === 'EISDIR') throw Object.assign(new Error(`"${basename(path)}" is a folder`), { status: 400 });
    throw error;
  }
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    throw Object.assign(new Error(`"${basename(path)}" is not valid JSON`), { status: 422 });
  }
  let document;
  try {
    document = loadDocument(state);
  } catch (error) {
    throw Object.assign(new Error(`"${basename(path)}" is not a Mosfeteer document: ${error.message}`), { status: 422 });
  }
  return { state, document };
}

/** What a file holds before it is written over: its parsed state, or null
 *  when there is no file or it is no JSON (the save history reads its
 *  drawing, core/save-history.js). */
export async function readPreviousState(path) {
  try {
    const value = JSON.parse(await readFile(path, 'utf8'));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

export function serializeDocument(document) {
  return `${JSON.stringify(document.toJSON(), null, 2)}\n`;
}

/**
 * Replace (or create) a file atomically: write a sibling temp file and rename
 * it over the target, so a crash never leaves a half-written document.
 */
export async function writeFileAtomic(path, content, { overwrite = true } = {}) {
  await mkdir(dirname(path), { recursive: true });
  if (!overwrite) {
    try {
      await lstat(path);
      throw Object.assign(new Error(`"${basename(path)}" already exists`), { status: 409, code: 'exists' });
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  // A link stays a link: the new contents go to the file that it points to.
  const target = await realpath(path).catch(() => path);
  // A file keeps its permissions: a private one stays private.
  const mode = await stat(target).then((info) => info.mode & 0o777, () => null);
  const temp = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temp, content, { flag: 'wx' });
    if (mode !== null) await chmod(temp, mode).catch(() => {});
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

export async function deleteDocumentFile(path) {
  if (!isJsonFile(path)) throw Object.assign(new Error('only .json document files can be deleted'), { status: 400 });
  let entry;
  try {
    entry = await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error('document not found'), { status: 404 });
    throw error;
  }
  if (!entry.isFile()) throw Object.assign(new Error('document not found'), { status: 404 });
  await rm(path);
}

/** A file's kind (null when it is no document) and the names it was saved
 *  under (Circuit#savedNames). */
async function documentKindOf(path) {
  try {
    const data = JSON.parse(await readFile(path, 'utf8'));
    const kind = documentKind(data);
    const circuit = loadDocument(data);
    return { kind, names: circuit.savedNames };
  } catch {
    return { kind: null, names: [] };
  }
}

/** How many files' kinds and names describeDocument keeps. */
const KIND_CACHE_SIZE = 2000;
/** path -> { revision, kind, names }: a file is read again only after it changes. */
const kindCache = new Map();

/** A document's listing entry. `revision` (the ETag of its content) lets a
 *  client keep derived data, such as the Atlas view's renderings, until the file
 *  changes; `names`, the names it was saved under, let a link to a former
 *  name find it (core/workspace-check.js). A file's kind and names are kept
 *  until its revision changes: a listing loads only the files that changed. */
export async function describeDocument(path) {
  // A file that cannot be read (a link that goes round in a circle) is no document.
  const revision = await fileRevision(path).catch(() => null);
  let known = kindCache.get(path);
  if (!known || known.revision !== revision) {
    known = { revision, ...(await documentKindOf(path)) };
    if (kindCache.size >= KIND_CACHE_SIZE) kindCache.clear();
    if (revision) kindCache.set(path, known);
  }
  const { kind, names } = known;
  return { name: documentNameFromPath(path), path, dir: dirname(path), kind, revision, ...(names.length ? { names } : {}) };
}

/** Documents saved directly in a folder (not recursive). */
export async function listDocuments(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return [];
    throw error;
  }
  const files = entries
    .filter((entry) => !entry.name.startsWith('.') && (entry.isFile() || entry.isSymbolicLink()) && entry.name.toLowerCase().endsWith(DOCUMENT_EXTENSION))
    .map((entry) => join(dir, entry.name));
  const documents = (await Promise.all(files.map(describeDocument))).filter((document) => document.kind);
  return documents.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Browse `dir`, or when it is gone (a renamed or deleted workspace), the
 *  nearest folder above it that still exists, naming the missing one. */
export async function browseNearestFolder(dir) {
  let target = dir;
  for (;;) {
    try {
      const listing = await browseFolder(target);
      return target === dir ? listing : { ...listing, missing: dir };
    } catch (error) {
      const parent = dirname(target);
      if (error.status !== 404 || parent === target) throw error;
      target = parent;
    }
  }
}

/** One folder level for the in-app file browser. Hidden entries are omitted. */
export async function browseFolder(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') throw Object.assign(new Error(`folder "${dir}" does not exist`), { status: 404 });
    if (error.code === 'ENOTDIR') throw Object.assign(new Error(`"${dir}" is not a folder`), { status: 400 });
    if (error.code === 'EACCES' || error.code === 'EPERM') throw Object.assign(new Error(`no permission to read "${dir}"`), { status: 403 });
    throw error;
  }
  // Each entry read at the same time; a broken link is left out.
  const items = (await Promise.all(entries.filter((entry) => !entry.name.startsWith('.')).map(async (entry) => {
    const path = join(dir, entry.name);
    let isDirectory = entry.isDirectory();
    let isFile = entry.isFile();
    if (entry.isSymbolicLink()) {
      try {
        const info = await stat(path);
        isDirectory = info.isDirectory();
        isFile = info.isFile();
      } catch { return null; }
    }
    if (isDirectory) return { name: entry.name, path, type: 'folder' };
    if (!isFile || !isJsonFile(entry.name)) return null;
    const document = await describeDocument(path);
    return document.kind
      ? { ...document, type: 'document' }
      : { name: entry.name, file: entry.name, path, type: 'json' };
  }))).filter(Boolean);
  const order = { folder: 0, document: 1, json: 2 };
  items.sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const parent = dirname(dir);
  return { dir, parent: parent === dir ? null : parent, root: parse(dir).root, entries: items };
}
