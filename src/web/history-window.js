/**
 * The history window: the open design's save points and checkpoints, kept
 * in its file (core/save-history.js). Each Save adds a save point (the
 * last ten are kept); a pinned one is a named checkpoint that is never
 * rotated out. Each can be viewed in a reference window, restored (the
 * drawing and its file both, one undo step), or started afresh as a new
 * design; save points and checkpoints are removed with their ×.
 *
 * The history is the file's, read from it whenever the window shows it,
 * and each change to it is written immediately -- pinning or removing never
 * makes the design unsaved, and leaves unsaved drawing edits as they are.
 * The toolbar's History, More → History, Shift+Y, or `:history` shows or
 * hides it.
 */

import {
  checkpointHistory, historyEntries, historyEntryState, historyText, pinHistoryEntry, removeHistoryEntry, settledHistory, textHash, unpinHistoryEntry,
} from '../core/save-history.js';
import { canvasEl } from './elements.js';
import { editor } from './editor-state.js';
import { floatingWindow, windowToggle } from './floating-window.js';
import { confirmChoice } from './file-dialog.js';
import { formatModifiedTime } from './modified-time.js';
import { appendContextItem, openMenuAt } from './context-menu.js';
import { followOwnWrite, hasUnsavedChanges, openStateAsNewDesign, persistence, saveCircuit, writeDrawingAsSaved } from './document-session.js';
import { showStateInReference } from './reference-window.js';
import { logLine } from './status-bar-ui.js';
import { applyJson, recordHistoryEntry, render, snapshot } from './main.js';
import { element as el } from './dom.js';

let win = null; // { el, list, message, checkpoint, chrome }
let file = null; // { path, state, base, entries } as last read
let readKey = null; // what the list was read for
let form = null; // the open pin form: { id | null (the file's drawing) }
let busy = false;

const label = (entry) => entry.name || 'Saved';
const when = (entry) => {
  const time = Date.parse(entry.time);
  return Number.isFinite(time) ? formatModifiedTime(time) : '';
};
const exactTime = (entry) => {
  const time = Date.parse(entry.time);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : '';
};

// ----- reading and writing the file's history ----------------------------------------------

/** Read the open design's file and list its history. */
async function refresh() {
  if (!win || win.el.hidden) return;
  const path = editor.currentDocumentPath;
  readKey = { path, revision: editor.lastSeenRevision };
  if (!path) {
    file = null;
    renderList();
    return;
  }
  try {
    const data = await persistence.load(path);
    if (path !== editor.currentDocumentPath) return;
    const base = historyText(data.state);
    file = { path, state: data.state, revision: data.revision || null, base, entries: historyEntries(data.state.history, base) };
  } catch (err) {
    file = { path, error: err.message };
  }
  renderList();
}

/** Write `history` into the file in place of the one there. A file changed
 *  after the list read it is not written over: the list reads it again. */
async function writeHistory(history, done) {
  if (!file?.state || busy) return false;
  const { path, state, base, revision } = file;
  busy = true;
  try {
    editor.syncGeneration += 1;
    editor.saveInFlight += 1;
    const data = await persistence.save({ path }, { ...state, history }, { overwrite: true, historyBase: base, baseRevision: revision });
    if (path === editor.currentDocumentPath) {
      // The open design carries the file's history from now on.
      editor.circuit.history = data.history ?? data.state?.history ?? history;
      followOwnWrite({ revision }, data);
    }
    if (done) logLine(done);
    return true;
  } catch (err) {
    logLine(`Cannot change the history: ${err.message}`, 'error');
    return false;
  } finally {
    busy = false;
    editor.saveInFlight -= 1;
    editor.syncGeneration += 1;
    await refresh();
  }
}

// ----- actions ---------------------------------------------------------------------

function titleOf(entry) {
  return `${editor.currentCircuitName || 'design'} @ ${entry.name || when(entry)}`;
}

function view(entry) {
  showStateInReference(titleOf(entry), historyEntryState(entry));
}

/** The drawing as it was at `entry`, and the file's from now on: it is
 *  saved as it is, with no save point of its own (the entry is one). One
 *  undo step takes it back. */
async function restore(entry) {
  if (busy || !file?.state) return;
  const state = historyEntryState(entry);
  const current = editor.circuit;
  const restored = {
    ...state,
    // Not the drawing: the design's own, as they are now.
    ...(current.tags.length ? { tags: [...current.tags] } : {}),
    ...(current.savedNames.length ? { names: [...current.savedNames] } : {}),
  };
  const before = snapshot();
  // An older version of the file loads as a file does.
  applyJson(JSON.stringify(restored), { settled: false });
  if (snapshot() !== before) recordHistoryEntry(before, 'none');
  render();
  // The drawing the file had stays in its history: a save point, when it
  // is none yet (written by a script after the last Save).
  const history = settledHistory(file.state, { previous: file.state, savePoint: true });
  busy = true;
  let written = false;
  try {
    written = await writeDrawingAsSaved({ history, base: file.base });
  } finally {
    busy = false;
  }
  logLine(written
    ? `Restored "${label(entry)}" from ${when(entry)}; the file has it now. Undo (u) takes it back.`
    : `Restored "${label(entry)}" from ${when(entry)}. Save keeps it.`);
  await refresh();
}

async function startNewDesign(entry) {
  const stem = editor.currentCircuitName || 'design';
  const tail = (entry.name || entry.time.slice(0, 10)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const name = `${stem}-${tail || 'copy'}`.slice(0, 100);
  await openStateAsNewDesign(historyEntryState(entry), name, `A new design from "${label(entry)}" of ${stem}. Save (Ctrl/Cmd+S) to keep it.`);
}

async function remove(entry) {
  if (entry.pinned && !await confirmChoice({
    title: 'Remove this checkpoint?',
    message: `"${label(entry)}" (${exactTime(entry)}) is permanently removed from the history of the design.`,
    confirmLabel: 'Remove',
    danger: true,
  })) return;
  const history = removeHistoryEntry(file.state.history, file.base, entry.id);
  if (history) await writeHistory(history, entry.pinned ? `Removed the checkpoint "${label(entry)}".` : 'Removed the save point.');
}

async function removeSavePoints() {
  const points = file?.entries?.filter((entry) => !entry.pinned) || [];
  if (!points.length) return;
  let history = file.state.history;
  for (const entry of points) history = removeHistoryEntry(history, file.base, entry.id);
  if (history) await writeHistory(history, `Removed ${points.length} save point${points.length === 1 ? '' : 's'}; the checkpoints stay.`);
}

/** An unreadable history out of the file, after asking: the next Save starts a new one. */
async function startAfresh() {
  if (!await confirmChoice({
    title: 'Remove the unreadable history?',
    message: 'Its save points and checkpoints cannot be read against this drawing. The next Save starts a new history.',
    confirmLabel: 'Remove',
    danger: true,
  })) return;
  await writeHistory({ base: textHash(file.base), entries: [] }, 'Removed the unreadable history.');
}

async function unpin(entry) {
  const history = unpinHistoryEntry(file.state.history, file.base, entry.id);
  if (history) await writeHistory(history, `"${label(entry)}" is a save point again.`);
}

/** Pin entry `id` (or, with null, the file's drawing) with the form's name. */
async function submitPin(id, name, comment) {
  form = null;
  if (id) {
    const history = pinHistoryEntry(file.state.history, file.base, id, { name, comment });
    if (history) await writeHistory(history, `Pinned "${name || 'checkpoint'}".`);
    return;
  }
  // The drawing as it is: saved first when it has unsaved changes.
  if (hasUnsavedChanges() && !await saveCircuit()) return;
  await refresh();
  if (!file?.state || !file.entries) return;
  const { history } = checkpointHistory(file.state.history, file.base, { name, comment });
  if (history) await writeHistory(history, `Checkpoint "${name || 'checkpoint'}" pinned.`);
}

function openMenu(entry, ev) {
  const rect = ev.currentTarget.getBoundingClientRect();
  const menu = openMenuAt(rect.left, rect.bottom + 4, label(entry), { above: rect.top - 4 });
  if (!menu) return;
  if (entry.pinned) {
    appendContextItem(menu, 'Rename checkpoint…', () => { form = { id: entry.id }; renderList(); });
    appendContextItem(menu, 'Unpin', () => void unpin(entry));
  } else {
    appendContextItem(menu, 'Pin as checkpoint…', () => { form = { id: entry.id }; renderList(); });
  }
  appendContextItem(menu, 'New design from this', () => void startNewDesign(entry));
  appendContextItem(menu, entry.pinned ? 'Remove checkpoint…' : 'Remove save point', () => void remove(entry), { danger: true });
}

// ----- the list ---------------------------------------------------------------------

function pinForm(entry) {
  const name = el('input', { type: 'text', class: 'history-name', 'aria-label': 'Checkpoint name', placeholder: 'Name, for example before cascoding', value: entry?.name || '' });
  const comment = el('input', { type: 'text', class: 'history-comment', 'aria-label': 'Comment', placeholder: 'Comment (optional)', value: entry?.comment || '' });
  const pin = el('button', { type: 'submit', class: 'primary-action', text: entry?.pinned ? 'Rename' : 'Pin' });
  const cancel = el('button', { type: 'button', text: 'Cancel', onclick: () => { form = null; renderList(); } });
  const node = el('form', { class: 'history-form' }, [name, comment, el('div', { class: 'history-form-actions' }, [cancel, pin])]);
  node.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void submitPin(entry?.id ?? null, name.value.trim(), comment.value.trim());
  });
  node.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape') { ev.preventDefault(); form = null; renderList(); }
  });
  queueMicrotask(() => name.focus());
  return node;
}

function row(entry) {
  const current = entry.text === file.base;
  const heading = el('div', { class: 'history-heading' }, [
    el('span', { class: `history-label${entry.pinned ? ' pinned' : ''}`, text: label(entry) }),
    el('span', { class: 'history-time', text: when(entry), title: exactTime(entry) }),
    ...(current ? [el('span', { class: 'history-current', text: 'current version', title: 'The file holds this drawing now' })] : []),
    ...(entry.outside ? [el('span', { class: 'history-current history-outside', text: 'before outside edit', title: 'The file contained this drawing before a different program changed it' })] : []),
  ]);
  const actions = el('div', { class: 'history-actions' }, [
    el('button', { type: 'button', text: 'View', title: 'Show it in a reference window', onclick: () => view(entry) }),
    el('button', { type: 'button', text: 'Restore', title: 'Restore', onclick: () => restore(entry) }),
    el('button', { type: 'button', class: 'history-more', text: '⋯', 'aria-label': 'More', title: 'More', onclick: (ev) => openMenu(entry, ev) }),
    el('button', { type: 'button', class: 'history-remove', text: '×', 'aria-label': entry.pinned ? 'Remove checkpoint' : 'Remove save point', title: entry.pinned ? 'Remove this checkpoint' : 'Remove this save point', onclick: () => void remove(entry) }),
  ]);
  const item = el('li', { class: `history-entry${entry.pinned ? ' pinned' : ''}` }, [
    heading,
    ...(entry.comment ? [el('p', { class: 'history-entry-comment', text: entry.comment })] : []),
    form?.id === entry.id ? pinForm(entry) : actions,
  ]);
  item.dataset.id = entry.id;
  return item;
}

function renderList() {
  if (!win) return;
  const message = (text) => {
    win.message.textContent = text;
    win.message.hidden = !text;
  };
  win.checkpoint.disabled = !file?.state || !file.entries;
  win.clear.hidden = !(file?.entries?.some((entry) => !entry.pinned));
  win.top.replaceChildren(...(form && form.id === null ? [pinForm(null)] : []));
  if (!file) {
    win.list.replaceChildren();
    message('Save the design to start its history. The last ten saves are kept; a checkpoint stays.');
    return;
  }
  if (file.error) {
    win.list.replaceChildren();
    message(`Cannot read the history: ${file.error}`);
    return;
  }
  if (!file.entries) {
    message('This file\'s history does not fit its drawing (did a different program change the file?). Mosfeteer cannot read it. It stays in the file until you remove it.');
    win.list.replaceChildren(el('li', {}, [el('button', { type: 'button', class: 'history-afresh window-action', text: 'Remove the unreadable history', onclick: () => void startAfresh() })]));
    return;
  }
  message(file.entries.some((entry) => entry.outside)
    ? 'The file was changed outside Mosfeteer. Restore the marked entry to undo that change.'
    : file.entries.length ? '' : 'No save points yet: the next Save is the first.');
  const pinned = file.entries.filter((entry) => entry.pinned);
  const points = file.entries.filter((entry) => !entry.pinned);
  win.list.replaceChildren(
    ...(pinned.length ? [el('li', { class: 'history-group', text: 'Checkpoints' }), ...pinned.map(row)] : []),
    ...(points.length ? [el('li', { class: 'history-group', text: 'Save points' }), ...points.map(row)] : []),
  );
}

/** The list follows the file: a save, another window's checkpoint. */
export function renderHistoryWindow() {
  if (!win || win.el.hidden || busy) return;
  if (readKey && readKey.path === editor.currentDocumentPath && readKey.revision === editor.lastSeenRevision) return;
  void refresh();
}

function build() {
  const close = el('button', { type: 'button', class: 'floating-window-close', 'aria-label': 'Close the history', title: 'Close', text: '×' });
  const checkpoint = el('button', { type: 'button', class: 'history-checkpoint window-action', title: 'New checkpoint', text: 'Checkpoint…' });
  const clear = el('button', { type: 'button', class: 'history-clear window-action', text: 'Remove save points', hidden: true });
  const top = el('div', { class: 'history-top' });
  const message = el('p', { class: 'field-hint history-message' });
  const list = el('ul', { class: 'history-list' });
  const node = el('section', { class: 'floating-window history-window', 'aria-labelledby': 'history-title', hidden: true }, [
    el('header', { class: 'floating-window-header' }, [el('h2', { id: 'history-title', class: 'floating-window-title', text: 'History' }), close]),
    el('div', { class: 'history-body' }, [top, message, list]),
    el('footer', { class: 'window-footer' }, [clear, el('span', { class: 'window-footer-spacer' }), checkpoint]),
  ]);
  checkpoint.addEventListener('click', () => { form = { id: null }; renderList(); });
  clear.addEventListener('click', () => void removeSavePoints());
  canvasEl.closest('.canvas-pane').append(node);
  // At the left, so a save point viewed (a reference window, at the right) sits beside it.
  const chrome = floatingWindow(node, { key: 'history', onClose: hide, resizable: true, place: () => ({ x: 64, y: 56 }), toggleKey: 'Y', help: 'history' });
  win = { el: node, list, message, checkpoint, clear, top, chrome };
}

const historyWindow = windowToggle({
  get: () => win,
  build,
  buttons: [['btn-history', 'aria-checked'], ['btn-window-history']],
  onShow: () => {
    form = null;
    renderList();
    win.chrome.place();
    void refresh();
  },
  onHide: () => { form = null; },
});
export const historyShown = historyWindow.shown;
const { hide } = historyWindow;

/** More → History: show or hide the design's history. */
export const toggleHistory = historyWindow.toggle;

export function installHistory() {
  document.getElementById('btn-history')?.addEventListener('click', toggleHistory);
  document.getElementById('btn-window-history')?.addEventListener('click', toggleHistory);
}

/** Another design shown: its own history. */
export function historyDocumentShown() {
  form = null;
  readKey = null;
  if (historyShown()) void refresh();
}

