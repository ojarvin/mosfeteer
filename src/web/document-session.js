/**
 * The open document's life in the editor: new, open, save, save as, and
 * delete; the unsaved-changes prompt; this window's local draft; following
 * the CLI's active document and reloading files changed on disk; and dropped
 * files. Storage itself is behind persistence.js.
 */

import { compactLayout } from './compact-layout.js';
import { nextSavedNames } from '../core/model.js';
import { createDocument, loadDocument, relinkDocumentState } from '../core/document.js';
import { historyText, textHash } from '../core/save-history.js';
import { createPersistenceAdapter, validDocumentName } from './persistence.js';
import { createWindowSession, DRAFT_DELAY_MS, draftWaits, unpackDraft } from './window-session.js';
import { chooseAction, confirmChoice, showFileDialog } from './file-dialog.js';
import { analysisFormStorageKey } from './analysis-state.js';
import { opensOnAtlas } from './startup.js';
import { canvasEl, circuitSelectEl, circuitNameEl, newDocumentButton, deleteCircuitBtn, revealDocumentBtn, deleteDialog, deleteDialogMessage, switchDialog, switchDialogMessage, exportForm } from './elements.js';
import { dropTutorial } from './onboarding.js';
import { isExamplePath, loadDesign, namedExamples } from './example-designs.js';
import { formatModifiedTime, modifiedRefreshMs, revisionTime } from './modified-time.js';
import { hintLine, logLine } from './status-bar-ui.js';
import { carryDeskPlace } from './atlas-layout.js';
import { viewFromCenter, fitView } from './canvas-view.js';
import { clearLatestAnalysisResult, migrateAnalysisFormStorage, analysisFormScope } from './analysis-ui.js';
import { editor } from './editor-state.js';
import { closeToolbarMenu, scheduleToolbarFit, toolbarMenus } from './toolbar-ui.js';
import { committedCircuit, putBackGhost, applyJson, markModelChanged, render, setSelection } from './main.js';
import { setAttr } from './dom.js';
import { promptText } from './annotation-tools.js';
import { HOME_SCREEN_ADVICE, wantsHomeScreen, writesPicturePdf } from './web-app.js';

/** The open design's whole text, its save history with it: what a save
 *  writes and what the saved version is compared with. */
const documentText = () => JSON.stringify(editor.circuit.toJSON());

export const persistence = createPersistenceAdapter();

/** Replace a button's label, keeping its icon. */
function setButtonText(button, text) {
  for (const node of [...button.childNodes]) if (node.nodeType === Node.TEXT_NODE) node.remove();
  button.append(text);
}

let deleteWording = null;

/** Browser-only mode deletes a workspace-folder document's file, but only
 *  takes a file opened from elsewhere off the list. */
function renderDeleteWording() {
  const forget = persistence.browserOnly && !persistence.deletesFile(editor.currentDocumentPath);
  if (forget === deleteWording) return;
  deleteWording = forget;
  if (deleteCircuitBtn) {
    setButtonText(deleteCircuitBtn, forget ? 'Remove from list…' : 'Delete design…');
    deleteCircuitBtn.title = forget ? 'The file stays on disk' : '';
  }
}

function configureBrowserOnlyUi() {
  if (!persistence.browserOnly) return;
  // A browser cannot reveal a file in the file manager. The workspace
  // folder comes from the browser's own folder picker.
  document.getElementById('btn-reveal-document')?.setAttribute('hidden', '');
  const workspaceButton = document.getElementById('btn-workspace');
  if (workspaceButton) {
    setButtonText(workspaceButton, 'Open folder…');
    workspaceButton.title = 'Workspace folder';
  }
  // A PDF comes from the browser's print dialog (print-pdf.js).
  exportForm?.querySelector('input[name="format"][value="pdf"]')?.closest('label')?.setAttribute('title', writesPicturePdf() ? 'Each page is a picture' : 'Opens the print dialog: choose Save as PDF');
}

// Each window keeps its own draft and says which document it shows, so two
// windows edit two documents side by side (see window-session.js).
const windowSession = (() => {
  let local = null;
  let session = null;
  try { local = window.localStorage; } catch { /* storage unavailable */ }
  try { session = window.sessionStorage; } catch { /* storage unavailable */ }
  return createWindowSession({ local, session, locks: window.navigator.locks });
})();

// When the last change asked for a draft.
let draftAskedAt = 0;

export function persistDraft() {
  if (!editor.draftReady || editor.previewTransaction) return;
  draftAskedAt = Date.now();
  if (editor.draftTimer) return;
  const asked = draftAskedAt;
  const due = () => {
    editor.draftTimer = null;
    if (draftWaits({ now: Date.now(), asked, last: draftAskedAt, dragging: !!editor.drag })) {
      editor.draftTimer = setTimeout(due, DRAFT_DELAY_MS);
      return;
    }
    flushDraft();
  };
  editor.draftTimer = setTimeout(due, DRAFT_DELAY_MS);
}

// A failed draft write is reported one time, until a write succeeds again.
let draftFailureShown = false;

export function flushDraft() {
  if (editor.draftTimer) { clearTimeout(editor.draftTimer); editor.draftTimer = null; }
  if (!editor.draftReady) return;
  try {
    // A tab can close during a pointer gesture. Persist only the committed
    // document, never the disposable preview clone.
    const state = committedCircuit().toJSON();
    // A draft that matches its saved file stores the drawing one time.
    const clean = JSON.stringify(state) === editor.lastSavedSnapshot;
    windowSession.writeDraft({
      name: editor.currentCircuitName,
      path: editor.currentDocumentPath,
      dir: editor.currentDocumentDir,
      pendingName: circuitNameEl.value,
      state,
      ...(clean ? { clean: true } : { savedSnapshot: editor.lastSavedSnapshot }),
      view: { x: editor.view.x, y: editor.view.y, w: editor.view.w, h: editor.view.h },
      // The version of the file that the drawing is based on.
      revision: editor.lastSeenRevision,
    });
    draftFailureShown = false;
  } catch (err) {
    if (draftFailureShown) return;
    draftFailureShown = true;
    logLine(`This browser cannot keep the unsaved changes: ${err.message}. Save the design.`, 'error');
  }
}

export function restoreDraft(text = windowSession.draft) {
  try {
    const draft = unpackDraft(text);
    if (!draft || !draft.state) {
      editor.lastSavedSnapshot = documentText();
      return;
    }
    applyJson(JSON.stringify(draft.state), { document: true });
    editor.draftRestored = true;
    editor.currentCircuitName = draft.name || '';
    editor.currentDocumentPath = typeof draft.path === 'string' && draft.path ? draft.path : null;
    editor.currentDocumentDir = typeof draft.dir === 'string' && draft.dir ? draft.dir : null;
    circuitNameEl.value = typeof draft.pendingName === 'string' ? draft.pendingName : editor.currentCircuitName;
    const savedView = draft.view;
    if (savedView && [savedView.x, savedView.y, savedView.w, savedView.h].every(Number.isFinite) && savedView.w > 0 && savedView.h > 0) {
      editor.view = { x: savedView.x, y: savedView.y, w: savedView.w, h: savedView.h };
    }
    editor.lastSavedSnapshot = (!draft.clean && draft.savedSnapshot) || documentText();
    // The file can be newer than the draft: the live sync compares the two,
    // and a save sends this revision.
    editor.lastSeenRevision = editor.currentDocumentPath && typeof draft.revision === 'string' ? draft.revision : null;
    editor.restoredDraftPath = editor.currentDocumentPath;
    editor.activeSyncSuspended = !editor.currentDocumentPath;
  } catch (err) {
    logLine(`Cannot restore local draft: ${err.message}`, 'error');
    editor.lastSavedSnapshot = documentText();
  }
}

/** A path as the reader sees it: `~` for the home folder, and the folder and
 *  the file alone for a design that has no path on a disk (persistence.js). */
export function displayPath(path) {
  if (persistence.browserOnly) return String(path || '').replace(/^browser:\/\//, '');
  const home = editor.workspaceState?.home;
  return home && path && (path === home || path.startsWith(home + (editor.workspaceState.sep || '/')))
    ? `~${path.slice(home.length)}`
    : path || '';
}

function documentNameForPath(path) {
  const known = [...(editor.workspaceState?.documents || []), ...(editor.workspaceState?.recent || [])].find((document) => document.path === path);
  if (known) return known.name;
  return String(path).split(/[\\/]/).pop().replace(/\.json$/i, '');
}

let documentListHandler = null;

/** Let the Atlas follow a changed document list. The handler resolves true
 *  when it shows the new list itself, so a drop need not open a design. */
export function onDocumentListChange(handler) {
  documentListHandler = handler;
}

async function documentListChanged() {
  return documentListHandler ? !!await documentListHandler() : false;
}

const PICKER_OPEN_FILE = '__open-file__';

const PICKER_WORKSPACE = '__workspace__';

const PICKER_ACCESS = '__access__';

const PICKER_CLEAR = '__clear__';

/** Browser-only group names: a folder workspace, and files opened on their own. */
function documentGroupNames() {
  if (!persistence.browserOnly) return [`Workspace · ${displayPath(editor.workspaceState.workspace)}`, 'Recent elsewhere'];
  const folder = editor.workspaceState?.folder;
  return folder ? [`Folder · ${folder.name}`, 'Other opened files'] : ['Opened files', 'Other opened files'];
}

/** The designs are in the folder that the browser keeps (app-folder.js). */
const keptInBrowser = () => !!editor.workspaceState?.folder?.inBrowser;

/** Such a folder has no other one to change to, and gives copies out. */
function syncFolderActions() {
  const kept = keptInBrowser();
  for (const [id, hidden] of [['btn-workspace', kept], ['btn-share-design', !kept], ['btn-share-all', !kept]]) {
    const button = document.getElementById(id);
    if (button) button.hidden = hidden;
  }
}

async function refreshCircuitList() {
  try {
    editor.workspaceState = await persistence.workspace();
  } catch (err) {
    logLine(`Cannot list designs: ${err.message}`, 'error');
    return;
  }
  syncFolderActions();
  const { documents = [], recent = [], folder = null } = editor.workspaceState;
  // A file the browser needs permission for again is still listed; opening
  // it asks for that permission.
  const label = (document) => (document.locked ? `${document.name} (allow access)` : document.name);
  const known = new Set([...documents, ...recent].map((document) => document.path));
  const recentEntries = editor.currentDocumentPath && !known.has(editor.currentDocumentPath)
    ? [{ name: editor.currentCircuitName || documentNameForPath(editor.currentDocumentPath), path: editor.currentDocumentPath, kind: 'circuit' }, ...recent]
    : recent;
  const [workspaceGroup, elsewhereGroup] = documentGroupNames();
  const groups = [[workspaceGroup, documents], [elsewhereGroup, recentEntries]];
  const lockedFolder = folder?.locked ? folder.name : '';
  // Browser-only: files opened on their own (not the open one) can all be
  // taken off the list immediately.
  const clearable = persistence.browserOnly ? (folder ? recent : documents).filter((doc) => doc.path !== editor.currentDocumentPath).length : 0;
  const signature = JSON.stringify([groups.map(([name, items]) => [name, items.map((item) => [label(item), item.path])]), lockedFolder, clearable]);
  if (circuitSelectEl.dataset.signature !== signature) {
    const children = [new Option(documents.length || recentEntries.length ? 'Open design…' : 'No designs yet', '')];
    for (const [name, items] of groups) {
      if (!items.length) continue;
      const group = document.createElement('optgroup');
      group.label = name;
      for (const item of items) {
        const option = new Option(label(item), item.path);
        option.title = displayPath(item.path);
        group.append(option);
      }
      children.push(group);
    }
    const actions = document.createElement('optgroup');
    actions.label = 'More';
    if (lockedFolder) actions.append(new Option(`Allow access to folder “${lockedFolder}”…`, PICKER_ACCESS));
    actions.append(new Option('Browse for a file… (Ctrl/Cmd+O)', PICKER_OPEN_FILE));
    if (!folder?.inBrowser) actions.append(new Option(persistence.browserOnly ? 'Open folder…' : 'Workspace folder…', PICKER_WORKSPACE));
    if (clearable) actions.append(new Option(`Clear ${folder ? 'other ' : ''}opened files from the list…`, PICKER_CLEAR));
    children.push(actions);
    circuitSelectEl.replaceChildren(...children);
    circuitSelectEl.dataset.signature = signature;
    // Links to other designs resolve against this list (hierarchy.js): the
    // side panel's link dots and any broken bubble look again.
    render();
  }
  circuitSelectEl.value = editor.currentDocumentPath || '';
  circuitSelectEl.title = editor.currentDocumentPath
    ? displayPath(editor.currentDocumentPath)
    : persistence.browserOnly ? 'Open a design file or a folder of designs' : `Open a design from ${editor.workspaceState.workspace}`;
}

/**
 * Run a browser-only file operation, and when the browser needs permission
 * for the file or folder again (after a reload), explain and ask for it one time.
 * The explanation's button click is what lets the browser show its prompt.
 */
async function withFileAccess(action) {
  try {
    return await action();
  } catch (err) {
    if (err.code !== 'needs-access') throw err;
    const allow = await confirmChoice({
      title: 'Allow file access?',
      message: `The browser needs your permission again to ${err.mode === 'read' ? 'open' : 'save to'} “${err.target}”. In the next browser prompt, choose Allow. If you choose “Allow on every visit”, the browser does not ask again.`,
      confirmLabel: 'Continue',
    });
    if (!allow || !await persistence.requestAccess(err.path, err.mode)) {
      throw Object.assign(new Error(`the browser did not allow access to “${err.target}”`), { code: 'canceled' });
    }
    return action();
  }
}

/** Take each file opened on its own off the document list, but the open one. */
async function clearOpenedFiles() {
  const { documents = [], recent = [], folder = null } = editor.workspaceState || {};
  const count = (folder ? recent : documents).filter((doc) => doc.path !== editor.currentDocumentPath).length;
  if (!count) return;
  const keepsOpen = (folder ? recent : documents).some((doc) => doc.path === editor.currentDocumentPath);
  const clear = await confirmChoice({
    title: 'Clear opened files from the list?',
    message: `This removes ${count} opened file${count === 1 ? '' : 's'} from the design list${keepsOpen ? ', but not the file that you edit' : ''}. The files stay on disk${folder ? `, and folder “${folder.name}” stays open` : ''}.`,
    confirmLabel: 'Clear list',
  });
  if (!clear) return;
  try {
    const removed = await persistence.forgetOpened({ keep: editor.currentDocumentPath });
    circuitSelectEl.dataset.signature = '';
    await refreshCircuitList();
    await documentListChanged();
    logLine(`Removed ${removed} file${removed === 1 ? '' : 's'} from the design list. The files stay on disk.`);
  } catch (err) {
    logLine(`Cannot clear the design list: ${err.message}`, 'error');
  }
}

export async function allowFolderAccess() {
  const name = editor.workspaceState?.folder?.name || 'the folder';
  if (!await persistence.requestAccess('')) {
    const allow = await confirmChoice({
      title: 'Allow folder access?',
      message: `The browser needs your permission again to use “${name}”. In the next browser prompt, choose Allow. If you choose “Allow on every visit”, the browser does not ask again.`,
      confirmLabel: 'Continue',
    });
    if (!allow || !await persistence.requestAccess('')) {
      logLine(`The browser did not allow access to “${name}”.`, 'error');
      return;
    }
  }
  circuitSelectEl.dataset.signature = '';
  await refreshCircuitList();
  await documentListChanged();
  logLine(`Opened folder “${name}”.`);
}

/** Restore the unsaved changes of a window that ended without a word: a
 *  phone ends the app when it is swiped away. */
async function restoreEndedWindow() {
  const text = await windowSession.adoptEnded().catch(() => null);
  if (!text) return;
  // A sync that started before this answers for the blank design.
  editor.syncGeneration += 1;
  restoreDraft(text);
  fitView();
  render();
}

export async function restoreStartup() {
  await restoreEndedWindow();
  const listPromise = refreshCircuitList();
  const params = new URLSearchParams(window.location.search);
  const openPath = params.get('open');
  if (openPath) window.history.replaceState(null, '', window.location.pathname);
  await listPromise;
  const folder = editor.workspaceState?.folder;
  if (folder?.locked) logLine(`The browser needs permission to open folder “${folder.name}” again: choose “Allow access to folder” in the design list.`);
  if (openPath && openPath !== editor.currentDocumentPath) await openDocumentPath(openPath);
  else void checkOpenFileChanged();
  return opensOnAtlas({ openPath, documents: editor.workspaceState?.documents, browserOnly: persistence.browserOnly });
}

const FOLDER_TIP_KEY = 'mosfeteer:folder-tip';

/** One time per browser, after a design is saved to a file of its own rather
 *  than into a folder: a folder keeps the designs together, and saves
 *  into it ask nothing. */
function folderTipOnce() {
  if (!persistence.browserOnly || editor.workspaceState?.folder) return;
  try {
    if (localStorage.getItem(FOLDER_TIP_KEY)) return;
    localStorage.setItem(FOLDER_TIP_KEY, '1');
  } catch { return; }
  logLine('Tip: open a folder for your designs (Atlas → Open folder…). Then new designs save into this folder, and the Atlas shows all of them.');
}

const HOME_SCREEN_TIP_KEY = 'mosfeteer:home-screen-tip';

/** After the first save in a browser's page on an iPad: that page and the
 *  app of the Home Screen do not share their designs (web-app.js). */
function homeScreenTipOnce() {
  if (!keptInBrowser() || !wantsHomeScreen()) return;
  try {
    if (localStorage.getItem(HOME_SCREEN_TIP_KEY)) return;
    localStorage.setItem(HOME_SCREEN_TIP_KEY, '1');
  } catch { return; }
  logLine(`The design is in this browser. ${HOME_SCREEN_ADVICE}`);
}

/** Point at the name field: a new design is named before its first save. */
function askForName() {
  hintLine(`Name the design, then press Enter to save it ${newDocumentDestination()}`);
  circuitNameEl.classList.remove('needs-name');
  void circuitNameEl.offsetWidth; // restart the pulse
  circuitNameEl.classList.add('needs-name');
  circuitNameEl.focus();
}

// The text the open design's save history was read against: its file's
// drawing as last read or written (core/save-history.js). A save sends it,
// so a design saved under a new name, or first saved from a dropped file,
// keeps its history. Null when unknown: the writer reads the file instead.
let historyBase = null;
// A newer file the live sync left alone because this window has unsaved
// changes: not fetched again when it stays the newest.
let skippedRevision = null;
// Its ETag: that file unchanged at the next poll is no new base for this window.
let skippedTag = null;

// Counts the designs opened in this window. A write that ends after the next
// one opened says nothing about the design now open.
let openedCount = 0;

// Counts the designs asked for. A design that arrives after the next one was
// asked for does not replace it.
let askedCount = 0;

/** Show a design in place of the open one. What belongs to the design before
 *  it goes: the undo steps, the selection, the analysis, the newer file seen.
 *  Without a `path` the design has no file, and the live sync leaves it alone. */
function showDesign(state, { name = '', path = null, dir = null, typedName = name, revision = null, etag = null } = {}) {
  // A design that does not load throws here, and the open one stays whole.
  applyJson(JSON.stringify(state), { document: true });
  askedCount += 1;
  openedCount += 1;
  // A sync that started before this answers for what was shown then.
  editor.syncGeneration += 1;
  // A document owns its undo history. Navigation must not make Undo
  // restore a different document.
  editor.history = [];
  editor.future = [];
  historyBase = historyText(state);
  clearLatestAnalysisResult();
  setSelection([]);
  editor.cursor = { x: 0, y: 0 };
  editor.currentCircuitName = name;
  editor.currentDocumentPath = path;
  editor.currentDocumentDir = dir;
  editor.activeSyncSuspended = !path;
  editor.remoteConflictLogged = false;
  circuitNameEl.value = typedName;
  circuitSelectEl.value = path || '';
  editor.lastSavedSnapshot = documentText();
  // The server's active document is what it was, and so is what the sync last
  // saw of it (lastSeenActive): a design without a file that is saved before
  // the next poll must not lose its place to the active one.
  editor.lastSeenRevision = revision;
  editor.lastCircuitTag = etag;
  skippedRevision = null;
  skippedTag = null;
}

/** A blank design has no file and no history for its first save to continue. */
function showBlankDesign() {
  showDesign(createDocument().toJSON());
  historyBase = null;
}

/** Show another version of the open design's file (`data` as read), which is
 *  now the version that this window is based on. */
function showFileVersion(state, data, { revision = data.revision, etag = data.etag } = {}) {
  applyJson(JSON.stringify(state), { document: true });
  historyBase = historyText(data.state);
  editor.lastSavedSnapshot = documentText();
  editor.lastSeenRevision = revision || null;
  editor.lastCircuitTag = etag || null;
  editor.remoteConflictLogged = false;
  skippedTag = null;
}

// The writes of this window go one after the other. Each one sends the
// revision that the one before it wrote, so the file is never newer than
// this window by its own hand.
let lastWrite = Promise.resolve();

/** Run `write` after the writes asked for before it. */
function inTurn(write) {
  const done = lastWrite.then(write);
  lastWrite = done.catch(() => {});
  return done;
}

/** Write what the windows show, but not behind a save: the design that opens
 *  next does not wait for a slow save. */
const windowStateInTurn = (write) => (editor.saveInFlight ? Promise.resolve() : inTurn(write));

/** The history a write stored, and the drawing it is now read against. */
function adoptWrittenHistory(sent, data) {
  const history = data.history ?? data.state?.history ?? null;
  if (history) editor.circuit.history = history;
  const text = historyText(sent);
  historyBase = !history || history.base === textHash(text) ? text : null;
}

/**
 * This window wrote the open design's file again from its contents (`read`),
 * with only its history, its tags, or its name changed. The base revision
 * moves on to the version written, but not when `read` was newer than the
 * version this window is based on: Save must still ask then.
 */
export function followOwnWrite(read, written) {
  if (editor.lastSeenRevision && read?.revision && read.revision !== editor.lastSeenRevision) {
    // A version already offered is not offered again.
    if (skippedRevision === read.revision) skippedRevision = written?.revision || null;
    return;
  }
  editor.lastSeenRevision = written?.revision || null;
  editor.lastCircuitTag = written?.etag || null;
}

/** Give copies of designs out of the browser: the open one, or `all`. The
 *  open design goes as it was last saved, so it is saved first. */
async function shareDesigns({ all = false } = {}) {
  for (const [button, menu] of toolbarMenus) closeToolbarMenu(button, menu);
  if (!all && (hasUnsavedChanges() || !editor.currentDocumentPath)) {
    logLine('Save the design first. Then copy it.', 'error');
    return;
  }
  try {
    const { count, way } = await persistence.shareCopies(all ? null : [editor.currentDocumentPath]);
    if (!count) logLine('There are no saved designs yet.');
    else logLine(`${way === 'shared' ? 'Copied' : 'Downloaded'} ${all ? `${count} design${count === 1 ? '' : 's'}` : `${editor.currentCircuitName}.json`}. The copies do not change when you save again.`);
  } catch (err) {
    if (err.code !== 'canceled') logLine(`Cannot copy the designs: ${err.message}`, 'error');
  }
}

/** The name and folder that the user picks in Save as, or null. */
async function chooseSaveTarget() {
  const name = validDocumentName(circuitNameEl.value.trim()) || editor.currentCircuitName || '';
  if (keptInBrowser()) {
    // The browser has no file dialog for its own folder: only a name.
    const typed = await promptText({ title: 'Save as', placeholder: 'New name', value: name });
    return typed ? { dir: editor.workspaceState.folder.name, name: typed } : null;
  }
  try {
    return await showFileDialog(persistence, {
      mode: 'save',
      dir: editor.currentDocumentDir || editor.workspaceState?.workspace || '',
      name,
    });
  } catch (err) {
    logLine(`Cannot choose a save file: ${err.message}`, 'error');
    return null;
  }
}

/** Save the open design. `overwriteNewer`: over a file changed on disk
 *  after that, without asking again (the user chose to). */
export async function saveCircuit({ saveAs = false, overwriteNewer = false } = {}) {
  putBackGhost();
  const chosen = saveAs ? await chooseSaveTarget() : null;
  if (saveAs && !chosen) return false;
  return inTurn(() => writeCircuit(chosen, overwriteNewer));
}

async function writeCircuit(chosen, overwriteNewer) {
  let name = chosen ? chosen.name : circuitNameEl.value.trim();
  let target = chosen;
  if (!target && editor.currentDocumentPath && name === editor.currentCircuitName) target = { path: editor.currentDocumentPath };
  target ||= { ...(editor.currentDocumentDir ? { dir: editor.currentDocumentDir } : {}), name };
  if (!name && !target.path) {
    // A new design not named yet. Where Save picks a file anyway, its picker
    // asks for the name; elsewhere the name field asks, gently.
    if (persistence.browserOnly && !editor.workspaceState?.folder?.writable && typeof window.showSaveFilePicker === 'function') {
      name = 'untitled';
      target = { name };
    } else {
      askForName();
      return false;
    }
  }
  if (!validDocumentName(name)) {
    logLine('Enter a design name. Names cannot start with "." or contain / \\ : * ? " < > |.', 'error');
    circuitNameEl.focus();
    return false;
  }
  editor.syncGeneration += 1;
  editor.saveInFlight += 1;
  renderSaveState();
  const previousScope = analysisFormScope();
  const opened = openedCount;
  try {
    const state = editor.circuit.toJSON();
    const written = JSON.stringify(state);
    // Saving over the open file sends the revision this window last saw: a
    // file changed after that is refused (code `changed`) and asked about below.
    const baseRevision = !overwriteNewer && target.path && target.path === editor.currentDocumentPath ? editor.lastSeenRevision : null;
    const saveWith = (options) => withFileAccess(() => persistence.save(target, state, { ...options, savePoint: true, historyBase, baseRevision }));
    let data;
    try {
      data = await saveWith({ overwrite: !!target.path, ...(overwriteNewer ? { force: true } : {}) });
    } catch (err) {
      if (err.code !== 'exists' && err.code !== 'changed') throw err;
      const replace = await confirmChoice(err.code === 'exists' ? {
        title: 'Replace existing design?',
        message: `A design named "${name}" already exists in ${displayPath(target.dir || (!persistence.browserOnly && editor.currentDocumentDir) || editor.workspaceState?.workspace)}. Replacing it overwrites its contents.`,
        confirmLabel: 'Replace',
        danger: true,
      } : {
        title: 'Overwrite the newer file?',
        message: `"${name}" changed on disk after this window opened it. A different window or program changed it. If you save, this version replaces that version.`,
        confirmLabel: 'Overwrite',
        danger: true,
      });
      if (!replace) {
        logLine('Save canceled.');
        return false;
      }
      data = await saveWith({ overwrite: true, force: true });
    }
    if (opened !== openedCount) {
      await refreshCircuitList();
      logLine(`Saved ${displayPath(data.path)}.`);
      return true;
    }
    editor.currentCircuitName = data.name;
    editor.currentDocumentPath = data.path;
    editor.currentDocumentDir = data.dir;
    // The file remembers the names it was saved under; so does the design.
    editor.circuit.savedNames = nextSavedNames(editor.circuit.savedNames, data.name);
    adoptWrittenHistory(state, data);
    editor.activeSyncSuspended = false;
    migrateAnalysisFormStorage(previousScope, analysisFormScope());
    circuitNameEl.value = data.name;
    editor.lastSeenRevision = data.revision || null;
    editor.lastCircuitTag = data.etag || null;
    // What the file has: an edit made during the save is still unsaved.
    editor.lastSavedSnapshot = JSON.stringify({ ...JSON.parse(written), names: editor.circuit.savedNames, history: editor.circuit.history });
    persistDraft();
    await refreshCircuitList();
    logLine(data.downloaded
      ? `Downloaded ${data.name}.json. This browser cannot write to files in place, so the download is the saved version; open it from there next time.`
      : `Saved ${displayPath(data.path)}.`, undefined, data.downloaded ? {} : { status: `Saved ${data.name}.` });
    if (!data.downloaded) {
      folderTipOnce();
      homeScreenTipOnce();
    }
    await saveNamedExamples(data.dir);
    // What follows the file (the history window's save points) reads it again.
    render();
    return true;
  } catch (err) {
    if (err.code === 'canceled') logLine(`Save canceled${err.message === 'save canceled' ? '' : `: ${err.message}`}.`);
    else logLine(`Cannot save design: ${err.message}`, 'error');
    return false;
  } finally {
    editor.saveInFlight -= 1;
    editor.syncGeneration += 1;
    renderSaveState();
  }
}

async function loadCircuit(path, quiet = false, options = {}) {
  if (!path) return false;
  const { syncGeneration: expectedGeneration, gate, ...loadOptions } = options;
  if (loadOptions.open) askedCount += 1;
  const asked = askedCount;
  try {
    // Only an interactive open can ask the browser for file access again.
    const data = await (loadOptions.open ? withFileAccess(() => persistence.load(path, loadOptions)) : persistence.load(path, loadOptions));
    // The Atlas fetches when it flies, and lets the document in after it
    // lands -- or not at all, when the flight turns back (the gate gives false).
    if (gate && (await gate) === false) return false;
    if (asked !== askedCount) return false;
    // The live sync never replaces an edit made after it asked.
    if (expectedGeneration !== undefined && (editor.saveInFlight || expectedGeneration !== editor.syncGeneration || documentChanged())) return false;
    if (data.notModified) {
      if (data.revision) editor.lastSeenRevision = data.revision;
      if (data.etag) editor.lastCircuitTag = data.etag;
      return true;
    }
    // Sync re-applies the same document after outside edits; only a
    // different one ends the tutorial.
    if (data.path !== editor.currentDocumentPath) dropTutorial();
    showDesign(data.state, { name: data.name, path: data.path, dir: data.dir, revision: data.revision || null, etag: data.etag || null });
    fitView();
    renderSaveState();
    void refreshCircuitList();
    logLine(`Opened ${displayPath(data.path)}.`, undefined, { status: `Opened ${data.name}.` });
    return true;
  } catch (err) {
    // A transient load failure (active circuit whose file does not exist yet)
    // is retried by syncActiveCircuit on the next poll — log only the first.
    if (err.code === 'canceled') logLine(`Open canceled: ${err.message}.`);
    else if (!quiet) logLine(`Cannot open design: ${err.message}`, 'error');
    return false;
  }
}

/** Open a design's state as a new design not saved yet, after the
 *  unsaved-changes check: a save point started afresh (history-window.js). */
export function openStateAsNewDesign(state, name, message) {
  return new Promise((resolve) => {
    requestDocumentAction('Starting a new design', () => { openUnsavedDocument(state, name, message); resolve(true); }, () => resolve(false));
  });
}

/** Open document contents that have no file path (a dropped file). Saving puts it in the workspace. */
function openUnsavedDocument(state, name, message = null) {
  dropTutorial();
  showDesign(state, { typedName: validDocumentName(name) || '' });
  fitView();
  renderSaveState();
  persistDraft();
  logLine(message || `Imported "${name}". Save (Ctrl/Cmd+S) to keep it in your workspace, or Save as to choose a folder.`);
}

/** The parts of a document that are no edit. Neither what the windows
 *  show, nor the names the file was saved under, nor the save history (the
 *  file's, written as it changes: history-window.js), nor the sketch over it
 *  (sketch-ui.js) ever make the design unsaved. A math label's measured size
 *  (`mathBox`) is also no edit: a file saves it to read its size back. */
const NO_EDIT_KEYS = ['windows', 'sketch', 'names', 'history'];

/** A document's data as text, without the parts that are no edit. */
function drawingTextOf(data) {
  if (!data || typeof data !== 'object') return JSON.stringify(data);
  const kept = { ...data };
  for (const key of NO_EDIT_KEYS) delete kept[key];
  if (Array.isArray(kept.labels)) kept.labels = kept.labels.map((label) => (label && 'mathBox' in label ? (({ mathBox, ...rest }) => rest)(label) : label));
  return JSON.stringify(kept);
}

/** A document's text without the parts that are no edit (drawingTextOf). */
function drawingText(text) {
  if (!text || !['"windows"', '"sketch"', '"names"', '"mathBox"', '"history"'].some((key) => text.includes(key))) return text;
  try { return drawingTextOf(JSON.parse(text)); } catch { return text; }
}

/** drawingText of the saved snapshot, kept until it changes: each change
 *  of the design compares against it. */
let savedDrawing = { text: null, value: null };
function savedDrawingText() {
  const text = editor.lastSavedSnapshot;
  if (savedDrawing.text !== text) savedDrawing = { text, value: drawingText(text) };
  return savedDrawing.value;
}

/** Whether the document differs from its file in its windows' state or its
 *  sketch alone. */
function windowsChanged() {
  if (!editor.lastSavedSnapshot || documentChanged()) return false;
  // The windows and the sketch themselves: what else is left out of
  // documentChanged (the saved names, a math label's measured size) is no
  // reason to write.
  const windowsOf = (text) => {
    try { const data = JSON.parse(text); return JSON.stringify([data.windows ?? null, data.sketch ?? null]); } catch { return null; }
  };
  return windowsOf(documentText()) !== windowsOf(editor.lastSavedSnapshot);
}

/**
 * Write the open design's window state into its file when that is all that
 * changed: the windows follow the design without ever making it unsaved.
 * Done as the design is left or the window hidden. Resolves when written.
 */
export const saveWindowState = () => windowStateInTurn(writeWindowState);

async function writeWindowState() {
  const path = editor.currentDocumentPath;
  if (!path || !windowsChanged()) return;
  const text = documentText();
  try {
    editor.syncGeneration += 1;
    const sent = JSON.parse(text);
    // Never over a file changed after that, and never in place of a deleted
    // one: the windows' state waits for the reload or the next save (a refusal
    // lands in the catch below).
    const data = await persistence.save({ path }, sent, { overwrite: true, existing: true, historyBase, baseRevision: editor.lastSeenRevision });
    if (path !== editor.currentDocumentPath) return;
    adoptWrittenHistory(sent, data);
    editor.lastSavedSnapshot = text;
    editor.lastSeenRevision = data.revision || null;
    editor.lastCircuitTag = data.etag || null;
  } catch { /* the windows' state waits for the next save */ } finally {
    editor.syncGeneration += 1;
  }
}

/**
 * The design's changes discarded, what its windows show is kept: the file's
 * own drawing (as last saved) written again with the windows as they are
 * now. Window state is no edit, so it is never discarded with the edits.
 */
const keepWindowStateOnDiscard = () => windowStateInTurn(writeDiscardedWindowState);

async function writeDiscardedWindowState() {
  const path = editor.currentDocumentPath;
  if (!path || !editor.lastSavedSnapshot) return;
  let saved;
  let now;
  try {
    saved = JSON.parse(editor.lastSavedSnapshot);
    now = JSON.parse(documentText());
  } catch { return; }
  if (JSON.stringify([saved.windows ?? null, saved.sketch ?? null]) === JSON.stringify([now.windows ?? null, now.sketch ?? null])) return;
  for (const key of ['windows', 'sketch']) {
    if (now[key]) saved[key] = now[key];
    else delete saved[key];
  }
  try {
    editor.syncGeneration += 1;
    await persistence.save({ path }, saved, { overwrite: true, existing: true, historyBase, baseRevision: editor.lastSeenRevision });
  } catch { /* the windows' state is lost with the edits, or the file changed since */ } finally {
    editor.syncGeneration += 1;
  }
}

/**
 * Write the drawing as it is into its file as the saved version, with no
 * save point of its own: a restored save point is in the history already.
 * `history`, stored against `base` (the file's drawing as read), goes in
 * place of the design's. Resolves to whether it was written.
 */
export const writeDrawingAsSaved = (options) => inTurn(() => writeSavedDrawing(options));

async function writeSavedDrawing({ history = null, base = historyBase } = {}) {
  const path = editor.currentDocumentPath;
  if (!path) return false;
  const text = documentText();
  editor.syncGeneration += 1;
  editor.saveInFlight += 1;
  try {
    const sent = { ...JSON.parse(text), ...(history ? { history } : {}) };
    const data = await persistence.save({ path }, sent, { overwrite: true, historyBase: base, baseRevision: editor.lastSeenRevision });
    if (path !== editor.currentDocumentPath) return false;
    adoptWrittenHistory(sent, data);
    editor.lastSavedSnapshot = text;
    editor.lastSeenRevision = data.revision || null;
    editor.lastCircuitTag = data.etag || null;
    persistDraft();
    return true;
  } catch (err) {
    logLine(`Cannot write ${displayPath(path)}: ${err.message}`, 'error');
    return false;
  } finally {
    editor.saveInFlight -= 1;
    editor.syncGeneration += 1;
    renderSaveState();
  }
}

// The toolbar's dirty dot asks on each frame; serializing the document each
// time cost most of a frame on a large drawing. The answer only changes with
// the model (its revision, or a preview's), the document, or a save.
let changedCache = null;

/** Whether the open design matches its file (nothing unsaved). */
export const documentIsClean = () => !!editor.lastSavedSnapshot && !documentChanged({ cached: true });

/** The design as it is now is the saved version: a measurement of its
 *  labels in this browser settled their boxes, which is no edit. */
export function adoptMeasuredBaseline() {
  editor.lastSavedSnapshot = documentText();
  changedCache = null;
  renderSaveState();
}

/** Whether the document differs from what was last saved. `cached` reuses
 *  the answer when nothing it depends on changed: for the per-frame dirty
 *  dot, not for deciding whether work is lost. */
function documentChanged({ cached = false } = {}) {
  // The dirty dot (cached) shows the committed design: a drag's preview
  // copy changes at each step, and it is committed or dropped at the end.
  const committed = cached && editor.previewTransaction?.baseCircuit;
  const circuit = committed || editor.circuit;
  const key = { revision: editor.modelRevision, preview: committed ? null : editor.previewRevision, circuit, saved: editor.lastSavedSnapshot };
  if (cached && changedCache && Object.keys(key).every((field) => changedCache.key[field] === key[field])) return changedCache.changed;
  // The design's data straight to text, with no round trip through a snapshot.
  changedCache = { key, changed: !editor.lastSavedSnapshot || drawingTextOf(circuit.toJSON()) !== savedDrawingText() };
  return changedCache.changed;
}

export function hasUnsavedChanges({ cached = false } = {}) {
  return documentChanged({ cached }) ||
    (!editor.currentDocumentPath && !!validDocumentName(circuitNameEl.value));
}

let pendingDocumentAction = null;

/** Open a dialog with no answer yet: Escape can close it with the answer that
 *  it gave the last time. */
function askWithDialog(dialog) {
  dialog.returnValue = '';
  if (!dialog.open) dialog.showModal();
}

/** The bundled examples the design just saved names (example-designs.js),
 *  saved beside it where the workspace has none of their name, so its links
 *  and report sections keep finding them. One already there is left. */
async function saveNamedExamples(dir) {
  const known = [...(editor.workspaceState?.documents || []), ...(editor.workspaceState?.recent || [])];
  const saved = [];
  for (const doc of namedExamples(editor.circuit, known)) {
    try {
      await persistence.save({ ...(dir ? { dir } : {}), name: doc.name }, (await loadDesign(doc)).state, { overwrite: false });
      saved.push(doc.name);
    } catch (err) {
      if (err.code !== 'exists') logLine(`Cannot save ${doc.name} beside it: ${err.message}`, 'error');
    }
  }
  if (!saved.length) return;
  await refreshCircuitList();
  logLine(`Saved ${saved.join(' and ')} in the same folder, because the design links to ${saved.length === 1 ? 'it' : 'them'}.`);
}

/** A bundled example opened as a new, unsaved design. */
async function openExampleDesign(path) {
  const { state } = await loadDesign({ path });
  const name = path.slice('example:'.length);
  return openStateAsNewDesign(state, name, `Opened the example ${name}, unsaved. Save (Ctrl/Cmd+S) to keep it in your workspace.`);
}

/** Run an action that replaces the open document, asking first when that can discard unsaved changes. */
export function requestDocumentAction(description, run, cancel = null) {
  putBackGhost();
  if (!hasUnsavedChanges()) {
    // Nothing to lose but what the windows show: that goes to the file first.
    if (windowsChanged()) void saveWindowState().then(run);
    else run();
    return;
  }
  // The dialog asks about one action: an earlier one that waits is canceled.
  pendingDocumentAction?.cancel?.();
  pendingDocumentAction = { run, cancel };
  if (switchDialogMessage) {
    switchDialogMessage.textContent = `"${editor.currentCircuitName || circuitNameEl.value.trim() || 'This design'}" has unsaved changes. Save them before ${description.charAt(0).toLowerCase()}${description.slice(1)}, or discard them?`;
  }
  circuitSelectEl.value = editor.currentDocumentPath || '';
  if (switchDialog) askWithDialog(switchDialog);
}

function requestCircuitLoad(path) {
  if (!path) return;
  requestDocumentAction(`Opening "${documentNameForPath(path)}"`, () => loadCircuit(path, false, { open: true }));
}

/** Open a document by path, after the unsaved-changes check. Resolves true
 *  after it is open, false when the load fails or the user keeps editing.
 *  With `gate`, the file is read immediately but applied only after it settles
 *  -- not at all when it settles false (resolving false). */
export function openDocumentPath(path, { gate = null } = {}) {
  if (isExamplePath(path)) return openExampleDesign(path);
  return new Promise((resolve) => {
    requestDocumentAction(`Opening "${documentNameForPath(path)}"`,
      async () => resolve(await loadCircuit(path, false, { open: true, gate })),
      () => resolve(false));
  });
}

export async function openDocumentDialog() {
  try {
    const choice = await showFileDialog(persistence, { mode: 'open', dir: editor.currentDocumentDir || editor.workspaceState?.workspace || '' });
    if (!choice) return;
    if (choice.paths?.length > 1) {
      circuitSelectEl.dataset.signature = '';
      await refreshCircuitList();
      logLine(`Added ${choice.paths.length} designs to the design list. Press Shift+Backspace to see them in the Atlas.`);
    }
    requestCircuitLoad(choice.path);
  } catch (err) {
    logLine(`Cannot choose an open file: ${err.message}`, 'error');
  }
}

/** Pick another workspace folder; resolves true after it is the workspace. */
export async function chooseWorkspaceFolder() {
  if (keptInBrowser()) {
    logLine('Your designs stay in this browser, which cannot open a folder. To add designs, use Open….', 'error');
    return false;
  }
  let choice;
  try {
    choice = await showFileDialog(persistence, { mode: 'folder', dir: editor.workspaceState?.workspace || '' });
  } catch (err) {
    logLine(`Cannot choose a folder: ${err.message}`, 'error');
    return false;
  }
  if (!choice) return false;
  try {
    editor.workspaceState = await persistence.setWorkspace(choice.path);
    circuitSelectEl.dataset.signature = '';
    await refreshCircuitList();
    logLine(workspaceFolderMessage());
  } catch (err) {
    logLine(`Cannot change the workspace folder: ${err.message}`, 'error');
    return false;
  }
  await documentListChanged();
  return true;
}

/** Browser-only: add picked files to the document list without opening
 *  one; resolves true when any were added. */
export async function addDocumentFiles() {
  let choice;
  try {
    choice = await showFileDialog(persistence, { mode: 'open' });
  } catch (err) {
    logLine(`Cannot choose files: ${err.message}`, 'error');
    return false;
  }
  if (!choice) return false;
  circuitSelectEl.dataset.signature = '';
  await refreshCircuitList();
  const count = choice.paths?.length || 1;
  logLine(`Added ${count} design${count === 1 ? '' : 's'} to the design list.`);
  await documentListChanged();
  return true;
}

function workspaceFolderMessage() {
  const workspace = editor.workspaceState;
  if (!persistence.browserOnly) return `Workspace folder is now ${displayPath(workspace.workspace)}. New designs are saved there.`;
  const count = (workspace.documents || []).length;
  const found = `${count} document${count === 1 ? '' : 's'}`;
  return workspace.folder?.writable
    ? `Opened folder “${workspace.folder.name}” (${found}). Saving writes its files in place, and new designs are saved there.`
    : `Read folder “${workspace.folder?.name}” (${found}). This browser cannot write to the folder, so saving downloads a copy.`;
}

async function revealCurrentDocument() {
  if (!editor.currentDocumentPath) return;
  if (persistence.browserOnly) {
    logLine('Browser-only mode cannot reveal files in the operating-system file manager.');
    return;
  }
  try {
    await persistence.reveal(editor.currentDocumentPath);
  } catch (err) {
    logLine(`Cannot show the design folder: ${err.message}`, 'error');
  }
}

/** What a new design says first: name it, press Enter, and where it goes. */
function newDesignMessage() {
  const folder = editor.workspaceState?.folder;
  if (!persistence.browserOnly) return 'New design: name it and press Enter to save it in the workspace folder.';
  if (folder?.writable) return `New design: name it and press Enter to save it in “${folder.name}”.`;
  if (typeof window.showSaveFilePicker !== 'function') return 'New design: name it and press Enter to download it (this browser cannot save in place).';
  return 'New design: name it and press Enter, then choose where it goes. A folder opened in the Atlas keeps designs together and saves without asking.';
}

/** Where Save puts a document that has no file yet. */
function newDocumentDestination() {
  if (!persistence.browserOnly) return 'to the workspace folder';
  const folder = editor.workspaceState?.folder;
  if (folder?.writable) return `to folder “${folder.name}”`;
  return typeof window.showSaveFilePicker === 'function' ? 'to a file you choose' : 'as a browser download';
}

/** The name a save can copy the open design to: the name field's, when
 *  it differs from the design's own (not when renaming), else null. */
function savesAsCopy() {
  const typed = circuitNameEl.value.trim();
  return editor.currentDocumentPath && !renaming && typed && typed !== editor.currentCircuitName ? typed : null;
}

export function renderSaveState() {
  const dirty = hasUnsavedChanges({ cached: true });
  // Fitting measures the toolbar at each compaction stage (a forced layout
  // apiece), so refit only when the title or dirty dot can change its width;
  // the toolbar's ResizeObserver covers everything else.
  const fitKey = `${circuitNameEl.value}|${circuitNameEl.placeholder}|${dirty}`;
  if (fitKey !== editor.toolbarFitKey) {
    editor.toolbarFitKey = fitKey;
    scheduleToolbarFit();
  }
  const dirtyDot = document.getElementById('dirty-dot');
  if (dirtyDot) dirtyDot.hidden = !dirty;
  renderModifiedTime(dirty);
  if (deleteCircuitBtn) deleteCircuitBtn.disabled = !editor.currentDocumentPath || editor.deleteInFlight;
  if (revealDocumentBtn) revealDocumentBtn.disabled = persistence.browserOnly || !editor.currentDocumentPath;
  const renameButton = document.getElementById('btn-rename-document');
  if (renameButton) renameButton.disabled = !canRenameDocument() || editor.saveInFlight > 0;
  setAttr(circuitNameEl, 'title', editor.currentDocumentPath ? `Design name · ${displayPath(editor.currentDocumentPath)}` : 'Design name');
  renderDeleteWording();
  const saveButton = document.getElementById('btn-save');
  if (saveButton) {
    // A new name typed for a saved design: Save (as Ctrl+S) makes a copy under it.
    const copyName = savesAsCopy();
    saveButton.disabled = !(dirty || copyName) || editor.saveInFlight > 0;
    setAttr(saveButton, 'title', copyName ? `Save as a copy named “${copyName}” (Ctrl/Cmd+S)`
      : dirty ? `Save (Ctrl/Cmd+S) · unsaved changes${editor.currentDocumentPath ? ` to ${displayPath(editor.currentDocumentPath)}` : ''}`
        : editor.currentDocumentPath ? `Saved · ${displayPath(editor.currentDocumentPath)}` : 'Save (Ctrl/Cmd+S)');
  }
}

// ----- last modified ---------------------------------------------------------------

// The model revision the last edit was seen at, and when.
let editedRevision = null;
let editedAt = null;
let modifiedTimer = 0;

/** When the document last changed: the latest edit when there are unsaved
 *  ones, else the file's own time (the last save, from here or elsewhere). */
function documentModifiedAt(dirty) {
  if (!dirty) {
    editedRevision = null;
    editedAt = null;
  } else if (editor.modelRevision !== editedRevision) {
    editedRevision = editor.modelRevision;
    editedAt = Date.now();
  }
  return dirty && editedAt !== null ? editedAt : revisionTime(editor.lastSeenRevision);
}

/** The status bar's quiet "modified … ago" chip, kept current by a timer. */
function renderModifiedTime(dirty = hasUnsavedChanges({ cached: true })) {
  const chip = document.getElementById('status-modified');
  if (!chip) return;
  const at = documentModifiedAt(dirty);
  const text = at === null ? '' : `${dirty ? 'edited' : 'saved'} ${formatModifiedTime(at)}`;
  if (chip.textContent !== text) {
    chip.textContent = text;
    chip.hidden = !text;
    chip.title = at === null ? '' : `${dirty ? 'Last edit (not saved yet)' : 'Last saved'}: ${new Date(at).toLocaleString()}`;
  }
  if (at !== null && !modifiedTimer) {
    modifiedTimer = setTimeout(() => {
      modifiedTimer = 0;
      renderModifiedTime();
    }, modifiedRefreshMs(at));
  }
}

// ----- rename --------------------------------------------------------------------

/** Whether the open document's file can be renamed: it has one, and this
 *  storage can remove the old file (browser-only mode needs a writable
 *  folder). */
function canRenameDocument() {
  const path = editor.currentDocumentPath;
  return !!path && (!persistence.browserOnly || persistence.deletesFile(path));
}

let renaming = false;

/** Rename…: the name field takes the new name; Enter renames the
 *  file, Escape (or leaving the field) keeps the old one. */
function beginDocumentRename() {
  for (const [button, menu] of toolbarMenus) closeToolbarMenu(button, menu);
  if (!canRenameDocument()) {
    logLine(editor.currentDocumentPath ? 'This design\'s file cannot be renamed here: open its folder as the workspace first.' : 'Save the design first; then it can be renamed.', 'error');
    return;
  }
  renaming = true;
  circuitNameEl.classList.add('renaming');
  circuitNameEl.value = editor.currentCircuitName || circuitNameEl.value;
  circuitNameEl.focus();
  circuitNameEl.select();
  hintLine('RENAME: type the new name · Enter renames the file · Esc keeps the old name');
}

function endDocumentRename() {
  renaming = false;
  circuitNameEl.classList.remove('renaming');
  circuitNameEl.value = editor.currentCircuitName || '';
  renderSaveState();
}

/** The editor's rename (the name field, More → Rename…): the
 *  open design's file, in its folder. */
async function renameDocument(name) {
  return !!await renameDesign(editor.currentDocumentPath, name, { dir: editor.currentDocumentDir });
}

/**
 * Rename a design's file: saved under `name` beside it (in `dir`), the old
 * file removed, its place on the Atlas carried over, and each other design
 * linking to it relinked (relinkWorkspace). The open design's own state
 * follows when it is the one renamed; its unsaved changes stay unsaved.
 * The editor's rename and the Atlas's listing both rename this way.
 * Resolves the saved document ({ name, path, dir }), or null.
 */
export const renameDesign = (oldPath, name, options) => inTurn(() => writeRenamedDesign(oldPath, name, options));

async function writeRenamedDesign(oldPath, name, { dir = null } = {}) {
  const current = !!oldPath && oldPath === editor.currentDocumentPath;
  const oldName = current ? editor.currentCircuitName : documentNameForPath(oldPath);
  if (!oldPath || name === oldName) return null;
  if (!validDocumentName(name)) {
    logLine('Enter a design name. Names cannot start with "." or contain / \\ : * ? " < > |.', 'error');
    return null;
  }
  editor.syncGeneration += 1;
  editor.saveInFlight += 1;
  renderSaveState();
  const previousScope = current ? analysisFormScope() : null;
  const opened = openedCount;
  try {
    const saved = await withFileAccess(() => persistence.load(oldPath));
    let data;
    try {
      data = await withFileAccess(() => persistence.save({ ...(dir ? { dir } : {}), name }, saved.state, { overwrite: false }));
    } catch (err) {
      if (err.code !== 'exists') throw err;
      logLine(`A design named "${name}" already exists there. Use a different name.`, 'error');
      return null;
    }
    await withFileAccess(() => persistence.delete(oldPath));
    if (current && opened === openedCount) {
      editor.circuit.savedNames = nextSavedNames(editor.circuit.savedNames, data.name);
      editor.currentCircuitName = data.name;
      editor.currentDocumentPath = data.path;
      editor.currentDocumentDir = data.dir;
      editor.activeSyncSuspended = false;
      migrateAnalysisFormStorage(previousScope, analysisFormScope());
      followOwnWrite(saved, data);
      circuitNameEl.value = data.name;
      persistDraft();
    }
    carryDeskPlace(oldPath, data.path);
    await refreshCircuitList();
    logLine(`Renamed ${displayPath(oldPath)} to ${displayPath(data.path)}.`);
    await relinkWorkspace(oldName, data.name, data.path, data.dir);
    return data;
  } catch (err) {
    if (err.code === 'canceled') logLine('Rename canceled.');
    else logLine(`Cannot rename the design: ${err.message}`, 'error');
    return null;
  } finally {
    editor.saveInFlight -= 1;
    editor.syncGeneration += 1;
    renderSaveState();
  }
}

/** The open design's file was written with its links to `from` going to
 *  `to` (`loaded` as written, `data` the answer): the design here and its saved
 *  version follow, so its other changes stay the only unsaved ones. */
function relinkOpenDesign(from, to, loaded, data) {
  const links = { components: [...editor.circuit.components.values()].map(({ refdes, link }) => ({ refdes, link })), notes: editor.circuit.notes };
  if (relinkDocumentState(links, from, to)) {
    for (const { refdes, link } of links.components) if (editor.circuit.components.get(refdes).link !== link) editor.circuit.setLink(refdes, link);
    editor.circuit.notes = links.notes;
  }
  const saved = JSON.parse(editor.lastSavedSnapshot);
  relinkDocumentState(saved, from, to);
  editor.lastSavedSnapshot = JSON.stringify(saved);
  adoptWrittenHistory(loaded.state, data);
  followOwnWrite(loaded, data);
  markModelChanged(false);
  render();
}

/** A design in folder `dir` renamed from `from` to `to`: each other known
 *  document whose parts link to `from` is saved linking to `to`. A link goes
 *  to the design beside its document first (hierarchy.js linkedDocument), so
 *  a document keeps its links when its own folder has a `from`. */
async function relinkWorkspace(from, to, renamedPath, dir) {
  const known = [...(editor.workspaceState?.documents || []), ...(editor.workspaceState?.recent || [])]
    .filter((doc) => (doc.kind === 'circuit' || !doc.kind) && !doc.missing && !doc.locked);
  const beside = async (doc) => known.some((other) => other.name === from && other.path !== renamedPath && other.dir === doc.dir)
    || (!!doc.dir && doc.dir !== dir && (await persistence.browse(doc.dir)).entries.some((entry) => entry.type === 'document' && entry.name === from));
  const relinked = [];
  for (const doc of known) {
    if (doc.path === renamedPath) continue;
    try {
      const loaded = await persistence.load(doc.path);
      if (!relinkDocumentState(loaded.state, from, to) || await beside(doc)) continue;
      const data = await persistence.save({ path: doc.path }, loaded.state, { overwrite: true, force: true });
      if (doc.path === editor.currentDocumentPath) relinkOpenDesign(from, to, loaded, data);
      relinked.push(doc.name);
    } catch (err) {
      logLine(`Cannot update the links in ${doc.name}: ${err.message}`, 'error');
    }
  }
  if (relinked.length) {
    logLine(`In ${relinked.join(', ')}, the links to ${from} now go to ${to}.`);
    await refreshCircuitList();
  }
}

/** The open design's file is gone: the editor starts a blank one. */
function clearDeletedCurrent() {
  dropTutorial();
  showBlankDesign();
  editor.view = viewFromCenter(0, 0);
  editor.restoredDraftPath = null;
  lastFailedActive = null;
  windowSession.clearDraft();
  render();
}

let pendingDelete = null; // { paths, resolve }: what the delete dialog asks about

/** Delete designs (by path) after the delete dialog confirms: their files
 *  go (or, browser-only without a folder, they leave the list), and the
 *  open one among them leaves the editor blank. Resolves true when any
 *  went, false when canceled. */
export function deleteDocuments(paths) {
  const list = [...new Set(paths)].filter(Boolean);
  if (!list.length || !deleteDialog || editor.deleteInFlight || pendingDelete) return Promise.resolve(false);
  const forget = persistence.browserOnly && list.some((path) => !persistence.deletesFile(path));
  const what = list.length === 1 ? displayPath(list[0]) : `${list.length} designs: ${list.map(documentNameForPath).join(', ')}`;
  const unsaved = list.includes(editor.currentDocumentPath) && hasUnsavedChanges()
    ? ' and discards the open design\'s unsaved changes' : '';
  deleteDialogMessage.textContent = forget
    ? `This takes ${what} off the design list${unsaved}. The files stay on disk.`
    : `This permanently deletes ${what}${unsaved}. This cannot be undone.`;
  const title = document.getElementById('delete-dialog-title');
  if (title) title.textContent = forget ? 'Remove from the list?' : list.length === 1 ? 'Delete design file?' : `Delete ${list.length} design files?`;
  const confirm = document.getElementById('confirm-delete');
  if (confirm) setButtonText(confirm, forget ? 'Remove from list' : list.length === 1 ? 'Delete file' : 'Delete files');
  askWithDialog(deleteDialog);
  return new Promise((resolve) => { pendingDelete = { paths: list, resolve, forget }; });
}

async function runDelete(paths, forget) {
  editor.deleteInFlight = true;
  renderSaveState();
  const done = [];
  try {
    for (const path of paths) {
      try {
        await withFileAccess(() => persistence.delete(path));
        done.push(path);
        if (path === editor.currentDocumentPath) clearDeletedCurrent();
      } catch (err) {
        logLine(`Cannot delete ${documentNameForPath(path)}: ${err.message}`, 'error');
      }
    }
    await refreshCircuitList();
    const names = done.map((path) => `"${documentNameForPath(path)}"`).join(', ');
    if (done.length) logLine(forget ? `Removed ${names} from the design list; the files stay on disk.` : `Deleted ${names}.`);
  } finally {
    editor.deleteInFlight = false;
    renderSaveState();
  }
  return done.length > 0;
}

function askDeleteCircuit() {
  if (editor.currentDocumentPath) void deleteDocuments([editor.currentDocumentPath]);
}

let lastSeenActive = null;

let lastFailedActive = null; // active circuit path whose load failed (retry silently)

async function syncActiveCircuitOnce() {
  if (!persistence.liveSync) return;
  windowSession.touch({ path: editor.currentDocumentPath, hidden: document.hidden });
  const generation = editor.syncGeneration;
  // First, follow the server's "active circuit" — the CLI drives it, the
  // browser mirrors it. Only auto-load on a CHANGE of the server's active
  // circuit (lastSeenActive), not on each poll where it merely differs from
  // the open document — otherwise a manual open gets clobbered by the next tick.
  let active = null;
  let activeRevision = null;
  let activeResponseSucceeded = false;
  try {
    const data = await persistence.active();
    if (typeof data.active === 'string') {
      active = data.active ? data.path : '';
      activeRevision = data.revision || null;
      activeResponseSucceeded = true;
    }
  } catch {
    // server restart — keep going with the content sync below
  }

  if (editor.saveInFlight || generation !== editor.syncGeneration) return;

  if (editor.activeSyncSuspended) {
    // Consume the current active identity when the explicit blank/dropped
    // document owns the editor. This prevents the next poll from treating an
    // already-active file as a change and replacing the unsaved document.
    if (activeResponseSucceeded) {
      lastSeenActive = active;
      lastFailedActive = null;
    }
    return;
  }

  // The active document does not replace the restored local draft. The draft
  // keeps its own base revision: the next poll finds a file that is newer.
  if (activeResponseSucceeded && editor.restoredDraftPath && editor.currentDocumentPath === editor.restoredDraftPath) {
    lastSeenActive = active;
    editor.restoredDraftPath = null;
    return;
  }
  if (activeResponseSucceeded && editor.restoredDraftPath && editor.currentDocumentPath !== editor.restoredDraftPath) {
    editor.restoredDraftPath = null;
  }

  // With several windows open, the CLI's new active document goes to one of
  // them: none when a window already shows it, else the most recently
  // focused. The others keep their documents.
  if (active !== lastSeenActive && active && active !== editor.currentDocumentPath
    && (windowSession.otherWindowShows(active) || !windowSession.leadsActiveSync())) {
    lastSeenActive = active;
    lastFailedActive = null;
  }
  // Unsaved changes stay: this window does not follow then.
  if (active !== lastSeenActive && active && active !== editor.currentDocumentPath && activeRevision && documentChanged()) {
    lastSeenActive = active;
    lastFailedActive = null;
    logLine(`A command changed ${documentNameForPath(active)}. This window does not open it, because the design here has unsaved changes.`);
  }
  if (active !== lastSeenActive) {
    // The server only sends a revision for an active circuit whose file exists.
    // Wait silently for a missing one (not yet written, or deleted) instead of
    // requesting it and reporting a load error on each poll.
    if (active && active !== editor.currentDocumentPath && activeResponseSucceeded && !activeRevision) return;
    if (active && active !== editor.currentDocumentPath) {
      // A failed load must NOT advance lastSeenActive — otherwise the poll
      // can never retry after the file appears.
      const quietRetry = active === lastFailedActive;
      await loadCircuit(active, quietRetry, { syncGeneration: generation });
      if (editor.currentDocumentPath === active) {
        lastSeenActive = active;
        lastFailedActive = null;
      } else {
        lastFailedActive = active;
      }
      return; // loadCircuit already re-rendered + fit (or logged the failure)
    }
    lastSeenActive = active;
  }
  if (!editor.currentDocumentPath) return;
  // Avoid a document GET and model parse when the active revision is unchanged.
  if (active === editor.currentDocumentPath && activeRevision && (activeRevision === editor.lastSeenRevision || activeRevision === skippedRevision)) return;
  try {
    // The answer is for the design asked about: dropped when another was
    // opened when it came (applying it can put that drawing under the
    // other's path, for its next save to write there).
    const asked = editor.currentDocumentPath;
    const data = await persistence.load(asked, { ifNoneMatch: editor.lastCircuitTag });
    if (editor.saveInFlight || generation !== editor.syncGeneration || editor.currentDocumentPath !== asked) return;
    if (data.notModified) {
      if (skippedTag && editor.lastCircuitTag === skippedTag) return;
      if (data.revision) editor.lastSeenRevision = data.revision;
      if (data.etag) editor.lastCircuitTag = data.etag;
      return;
    }
    // The model normalizes loaded state (notably reducible net geometry), so
    // compare and record the canonical representation rather than the raw
    // JSON on disk. Otherwise a clean design can become permanently dirty
    // after the first poll of a normalized save.
    const remoteState = loadDocument(data.state).toJSON();
    const remoteSnapshot = JSON.stringify(remoteState);
    const remoteRevision = data.revision || activeRevision;
    const remoteTag = data.etag || editor.lastCircuitTag;
    const currentSnapshot = documentText();
    // The version this window's design is based on, kept when the newer one
    // is not taken: a save then sends it, and the server asks before
    // overwriting what changed after it (Save's 'changed').
    const basedOn = editor.lastSeenRevision;
    editor.lastSeenRevision = remoteRevision || null;
    editor.lastCircuitTag = remoteTag || null;
    if (remoteSnapshot === currentSnapshot) return;
    // Only what the windows show differs -- this window's own window-state
    // save coming back, as often as not: the drawing is the same, so keep
    // what is open rather than reload it under the user.
    if (drawingText(remoteSnapshot) === drawingText(currentSnapshot)) {
      // Another window's checkpoint, say: the file's history is the one to keep.
      const remoteHistory = JSON.parse(remoteSnapshot).history ?? null;
      editor.circuit.history = remoteHistory;
      historyBase = historyText(data.state);
      return;
    }
    const dirty = drawingText(currentSnapshot) !== drawingText(editor.lastSavedSnapshot);
    // The file's drawing is still the one this window's edits are based on
    // (its own window-state write coming back): nothing new on disk.
    if (dirty && drawingText(remoteSnapshot) === drawingText(editor.lastSavedSnapshot)) {
      editor.circuit.history = JSON.parse(remoteSnapshot).history ?? null;
      historyBase = historyText(data.state);
      return;
    }
    if (dirty) {
      editor.lastSeenRevision = basedOn;
      const fresh = skippedRevision !== remoteRevision;
      skippedRevision = remoteRevision || null;
      skippedTag = remoteTag || null;
      if (!editor.remoteConflictLogged) {
        logLine(`${editor.currentCircuitName} changed on disk, but this window has unsaved changes.`, 'error');
        editor.remoteConflictLogged = true;
      }
      // Each newer version is offered one time: take it, or keep this one.
      if (fresh) void offerDiskVersion(asked, remoteState, data, { revision: remoteRevision, etag: remoteTag });
      return;
    }
    showFileVersion(remoteState, data, { revision: remoteRevision, etag: remoteTag });
    fitView();
    logLine(`Loaded ${editor.currentCircuitName} again, because the file changed on disk.`);
  } catch {
    // A missing file or a server restart must not interrupt editing.
  }
}

export async function syncActiveCircuit() {
  if (!persistence.liveSync || document.hidden) return;
  if (editor.syncInFlight) return editor.syncInFlight;
  editor.syncInFlight = syncActiveCircuitOnce().finally(() => { editor.syncInFlight = null; });
  return editor.syncInFlight;
}

export function startNewDocument() {
  // A blank document is a new analysis session. Do not reuse free-text
  // references from an earlier unnamed schematic; named documents keep their
  // own scoped preferences and are restored when reopened.
  try { localStorage.removeItem(analysisFormStorageKey('new')); } catch { /* storage unavailable */ }
  // Starting the tutorial restarts it right after this.
  dropTutorial();
  showBlankDesign();
  editor.view = viewFromCenter(0, 0);
  render();
  // In the touch layout a focused field opens the keyboard over the drawing.
  if (!compactLayout()) circuitNameEl.focus();
  renderSaveState();
  logLine(newDesignMessage());
}

/**
 * Browser-only drop: a dropped folder becomes the workspace, and dropped
 * files join the document list linked to their files where the browser
 * allows it, just as if they were opened with Open file.
 */
async function openDroppedDocuments(dropped) {
  let result;
  try {
    result = await dropped;
  } catch (err) {
    logLine(`Cannot open the dropped files: ${err.message}`, 'error');
    return;
  }
  circuitSelectEl.dataset.signature = '';
  await refreshCircuitList();
  if (result.folder) {
    logLine(workspaceFolderMessage());
    await documentListChanged();
    return;
  }
  if (!result.paths.length) {
    logLine('Drop .json files, or a folder with .json files, to open them.', 'error');
    return;
  }
  // Over the Atlas, dropped designs join the desk instead of opening.
  if (await documentListChanged()) return;
  if (result.paths.length > 1) logLine(`Added ${result.paths.length} designs to the design list. Press Shift+Backspace to see them in the Atlas.`);
  requestCircuitLoad(result.paths[0]);
}

let diskOfferOpen = false;

/**
 * The open design changed on disk when this window has unsaved changes:
 * offer to reload the file (dropping this window's changes) or to
 * overwrite it with this window's version. Deciding later leaves both as
 * they are; Save then asks again.
 */
async function offerDiskVersion(path, state, data, version) {
  if (diskOfferOpen) return;
  diskOfferOpen = true;
  try {
    const choice = await chooseAction({
      title: 'The file changed on disk',
      message: `"${editor.currentCircuitName}" changed outside this window, by a command or a different window. This window also has changes that are not saved. Load the file again and discard these changes, or overwrite the file with this version?`,
      cancelLabel: 'Decide later',
      choices: [
        { value: 'overwrite', label: 'Overwrite the file', danger: true },
        { value: 'reload', label: 'Reload from disk' },
      ],
    });
    if (path !== editor.currentDocumentPath) return;
    if (choice === 'reload') {
      showFileVersion(state, data, version);
      fitView();
      render();
      renderSaveState();
      logLine(`Loaded ${editor.currentCircuitName} again from disk. The changes in this window are discarded.`);
    } else if (choice === 'overwrite') {
      await saveCircuit({ overwriteNewer: true });
    } else {
      logLine('Kept the changes in this window. When you save, the editor asks before it overwrites the file.');
    }
  } finally {
    diskOfferOpen = false;
  }
}

/**
 * Browser-only mode has no server to watch files, so check the open
 * document's file whenever the window comes back into view: a clean
 * document follows a newer file, an edited one is warned about.
 */
async function checkOpenFileChanged() {
  const path = editor.currentDocumentPath;
  if (!persistence.browserOnly || !path || editor.saveInFlight || !editor.lastSeenRevision) return;
  const revision = await persistence.revision(path);
  if (!revision || revision === editor.lastSeenRevision || path !== editor.currentDocumentPath || editor.saveInFlight) return;
  let data;
  let state;
  try {
    data = await persistence.load(path);
    state = loadDocument(data.state).toJSON();
  } catch { return; } // The file is gone, or it is no design now.
  if (path !== editor.currentDocumentPath || editor.saveInFlight) return;
  // The drawing is the one that this window has: no newer version.
  if (drawingTextOf(state) === savedDrawingText()) {
    editor.circuit.history = state.history ?? null;
    historyBase = historyText(data.state);
    editor.lastSeenRevision = data.revision || null;
    return;
  }
  if (documentChanged()) {
    if (!editor.remoteConflictLogged) {
      logLine(`${editor.currentCircuitName} changed on disk, but this window has unsaved changes. When you save, the editor asks before it overwrites the other version.`, 'error');
      editor.remoteConflictLogged = true;
    }
    return;
  }
  showFileVersion(state, data);
  render();
  renderSaveState();
  logLine(`Loaded ${editor.currentCircuitName} again, because the file changed on disk.`);
}

// Dropping a document file (for example, one received by email) opens a copy.
function droppedFiles(ev) {
  return [...(ev.dataTransfer?.types || [])].includes('Files');
}

/** Tell the local server this window is open; the launcher stops the server after the last one closes. */
export function startSessionHeartbeat() {
  const id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  const beat = () => {
    persistence.heartbeat(id);
    windowSession.touch({ path: editor.currentDocumentPath, hidden: document.hidden });
  };
  beat();
  // Runs when hidden too; browsers throttle background timers to about one time a minute.
  window.setInterval(beat, 20_000);
  window.addEventListener('pageshow', (ev) => {
    if (!ev.persisted) return;
    windowSession.reopen();
    beat();
  });
  window.addEventListener('focus', () => {
    windowSession.touch({ path: editor.currentDocumentPath, hidden: document.hidden, focused: true });
    void checkOpenFileChanged();
  });
  document.addEventListener('visibilitychange', () => {
    windowSession.touch({ path: editor.currentDocumentPath, hidden: document.hidden });
    if (!document.hidden) void checkOpenFileChanged();
  });
  window.addEventListener('pagehide', () => {
    windowSession.close();
    if (persistence.liveSync) {
      navigator.sendBeacon?.('/api/session', new Blob([JSON.stringify({ id, closing: true })], { type: 'application/json' }));
    }
  });
}

export function installDocumentSession() {
  configureBrowserOnlyUi();

  if (deleteDialog) {
    deleteDialog.addEventListener('close', async () => {
      const pending = pendingDelete;
      pendingDelete = null;
      if (!pending) return;
      pending.resolve(deleteDialog.returnValue === 'confirm' ? await runDelete(pending.paths, pending.forget) : false);
    });
  }

  if (switchDialog) {
    switchDialog.addEventListener('close', () => {
      const action = pendingDocumentAction;
      pendingDocumentAction = null;
      if (switchDialog.returnValue === 'discard' && action) void keepWindowStateOnDiscard().then(() => action.run());
      else if (switchDialog.returnValue === 'save' && action) {
        // Saved first; a save that fails or is canceled keeps the design open.
        void saveCircuit().then((saved) => {
          if (saved) action.run();
          else {
            action.cancel?.();
            circuitSelectEl.value = editor.currentDocumentPath || '';
          }
        });
      } else {
        action?.cancel?.();
        circuitSelectEl.value = editor.currentDocumentPath || '';
      }
    });
  }

  newDocumentButton?.addEventListener('click', () => {
    for (const [button, menu] of toolbarMenus) closeToolbarMenu(button, menu);
    requestDocumentAction('Starting a new design', startNewDocument);
  });

  deleteCircuitBtn?.addEventListener('click', askDeleteCircuit);

  revealDocumentBtn?.addEventListener('click', revealCurrentDocument);

  document.getElementById('btn-open-file')?.addEventListener('click', openDocumentDialog);

  document.getElementById('btn-save-as')?.addEventListener('click', () => saveCircuit({ saveAs: true }));

  document.getElementById('btn-workspace')?.addEventListener('click', chooseWorkspaceFolder);

  document.getElementById('btn-share-design')?.addEventListener('click', () => shareDesigns());

  document.getElementById('btn-share-all')?.addEventListener('click', () => shareDesigns({ all: true }));

  circuitNameEl.addEventListener('input', () => { circuitNameEl.classList.remove('needs-name'); renderSaveState(); });

  document.getElementById('btn-rename-document')?.addEventListener('click', beginDocumentRename);
  circuitNameEl.addEventListener('keydown', (ev) => {
    // Naming a design never saved, or a saved one anew: Enter saves it (a copy).
    if (!renaming && ev.key === 'Enter' && circuitNameEl.value.trim() && (!editor.currentDocumentPath || savesAsCopy())) {
      ev.preventDefault();
      ev.stopPropagation();
      circuitNameEl.classList.remove('needs-name');
      // The name is done: the next keys go to the drawing.
      void saveCircuit().then((saved) => { if (saved && document.activeElement === circuitNameEl) canvasEl.focus({ preventScroll: true }); });
      return;
    }
    if (!renaming) return;
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      const name = circuitNameEl.value.trim();
      renaming = false;
      circuitNameEl.classList.remove('renaming');
      circuitNameEl.blur();
      void renameDocument(name).then(() => { circuitNameEl.value = editor.currentCircuitName || ''; renderSaveState(); });
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      endDocumentRename();
      circuitNameEl.blur();
    }
  });
  circuitNameEl.addEventListener('blur', () => { if (renaming) endDocumentRename(); });

  circuitSelectEl.addEventListener('change', () => {
    const value = circuitSelectEl.value;
    circuitSelectEl.value = editor.currentDocumentPath || '';
    if (value === PICKER_OPEN_FILE) openDocumentDialog();
    else if (value === PICKER_WORKSPACE) chooseWorkspaceFolder();
    else if (value === PICKER_ACCESS) void allowFolderAccess();
    else if (value === PICKER_CLEAR) void clearOpenedFiles();
    else requestCircuitLoad(value);
  });

  window.addEventListener('dragover', (ev) => {
    if (!droppedFiles(ev)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('drop', async (ev) => {
    if (!droppedFiles(ev)) return;
    ev.preventDefault();
    if (persistence.browserOnly) {
      openDroppedDocuments(persistence.openDropped(ev.dataTransfer));
      return;
    }
    const file = [...ev.dataTransfer.files].find((candidate) => /\.json$/i.test(candidate.name));
    if (!file) {
      logLine('Drop a .json design file to open it.', 'error');
      return;
    }
    let state;
    try {
      state = JSON.parse(await file.text());
      loadDocument(state);
    } catch (err) {
      logLine(`Cannot open ${file.name}: ${err.message}`, 'error');
      return;
    }
    const name = file.name.replace(/\.json$/i, '');
    requestDocumentAction(`Opening "${file.name}"`, () => openUnsavedDocument(state, name));
  });

  // Documents created by the CLI, another window, or a file manager appear without a manual reload.
  circuitSelectEl.addEventListener('focus', () => { void refreshCircuitList(); });

  // The windows' state goes to the file as the editor is put away. Unsaved
  // edits go to the draft at once: a phone can end a hidden app.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    flushDraft();
    void saveWindowState();
  });

  window.addEventListener('beforeunload', (ev) => {
    flushDraft();
    if (!documentChanged()) return;
    ev.preventDefault();
    ev.returnValue = 'You have unsaved schematic changes.';
  });
}
