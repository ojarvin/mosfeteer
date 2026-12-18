/**
 * The notes window: a design's notes (`Circuit#notes`, core/notes.js) shown
 * rendered (core/notes-markdown.js) and edited as Markdown source. Shift+N (or
 * the toolbar's Notes) shows or hides it; Edit, a double-click, or Enter
 * on the rendered notes opens the source, and Esc or Ctrl/Cmd+Enter
 * finishes; there Tab and Shift+Tab indent and unindent lines (lists nest
 * by indentation). The notes are document data that never go stale: typing marks
 * the design unsaved (`markSettingsChanged`), and each finished edit -- a
 * pause or leaving the field -- is one undo step.
 *
 * A mention (`@M1`, `@V_{out}`) glows its part or net on the canvas when
 * the pointer is over it and selects it on a click; a `[[design]]` link
 * opens that design, and its right-click menu also shows it in a
 * reference window. Copy puts them on the clipboard as plain Markdown
 * (`notesMarkdown`). A figure (`![[circuit]]`) shows as its number and what
 * it draws; Report… exports the notes with their figures (core/report.js).
 */

import { addFindScope } from './find-scope.js';
import { TABLE_KEYS } from '../core/tabular.js';
import { editNotesTable, markdownTable, normalizeNotes, noteFigures, notesTableAt, notesMarkdown, notesTable, pastedTableRows, resolveMention } from '../core/notes.js';
import { renderNotes } from '../core/notes-markdown.js';
import { mentionValue, partValues } from '../core/mention-values.js';
import { noteSourceOffset } from '../core/notes-place.js';
import { canvasEl } from './elements.js';
import { clientToWorld } from './canvas-view.js';
import { figureBounds } from '../core/figures.js';
import { editor } from './editor-state.js';
import { floatingWindow, windowToggle } from './floating-window.js';
import { setHoverTarget } from './hover-preview.js';
import { workspaceDesigns } from './hierarchy.js';
import { openDocumentPath } from './document-session.js';
import { logLine } from './status-bar-ui.js';
import { beginSettingsEdit, endSettingsEdit, markSettingsChanged, render, setSelection, targetAt } from './main.js';
import { element as el } from './dom.js';
import { attachNoteCompletion, caretPoint } from './notes-completion.js';
import { appendContextItem, appendContextSubmenu, appendTableItems, closeComponentContextMenu, openMenuAt } from './context-menu.js';
import { showDesignInReference } from './reference-window.js';
import { reportTargets, resolveReportTarget } from '../core/report.js';
import { addMissingNoteFigures, addNoteFigure, missingNoteFigures, noteFigureEntry, notesInsertChoices, notesOutline, notesShowFigure, placeNoteMention } from '../core/notes-outline.js';
import { exportCircuit } from './export-ui.js';
import { PASTED_IMAGE_TYPES, storedImage } from './copy-paste.js';
import { checkNotes, notesCheckCount } from '../core/notes-check.js';
import { openNotesAi } from './notes-ai.js';
import { bindResizer } from './resizer.js';

/** A pause this long ends one edit (one undo step). */
const EDIT_PAUSE_MS = 1000;

let win = null; // { el, view, source, edit, copy, empty, chrome }
let editing = false;
let pauseTimer = null;
let shownKey = null; // what the rendered view was drawn from

const notes = () => editor.circuit.notes || '';

function designNamed(name) {
  const key = String(name).trim().toLowerCase();
  return workspaceDesigns().find((doc) => doc.name.toLowerCase() === key) || null;
}

/** What the source completes: the other designs, the parts (not those an
 *  analysis drew), and the named nets. */
function completionNames() {
  const current = String(editor.currentCircuitName || '').toLowerCase();
  const components = [...editor.circuit.components.values()].filter((c) => c.type !== 'solder' && !c.figure);
  return {
    designs: workspaceDesigns().map((doc) => doc.name).filter((name) => name.toLowerCase() !== current),
    parts: components.map((c) => ({ name: c.refdes, type: c.type, values: partValues(c) })),
    nets: [...editor.circuit.nets.values()].map((net) => net.name).filter(Boolean),
    // After `![[`: a figure of this drawing, or another design's notes as a section.
    figures: [
      ...reportTargets(editor.circuit).map(({ name, detail }) => ({ name, detail })),
      // A named table of the notes, to refer to.
      ...noteFigures(editor.circuit.notes).filter((entry) => entry.captioned && entry.name).map((entry) => ({ name: entry.name, detail: `table: ${entry.caption}`, reference: true })),
      ...workspaceDesigns().map((doc) => doc.name).filter((name) => name.toLowerCase() !== current).map((name) => ({ name, detail: 'design, as a section', section: true })),
    ],
  };
}

/** The name of the figure, or of the named picture, drawn at a point of
 *  the page, or null. */
function figureAt(clientX, clientY) {
  const p = clientToWorld(clientX, clientY);
  const inside = (r) => r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  const target = reportTargets(editor.circuit).find((t) => (t.kind === 'figure' && inside(figureBounds(editor.circuit, t.figure)))
    || (t.kind === 'image' && inside(t.label.bbox())));
  return target?.name || null;
}

/** The name of the part or net at a point of the page, as a mention finds
 *  it, or null: a label stands for its part or net. */
function mentionAtPoint(clientX, clientY) {
  const target = targetAt(clientToWorld(clientX, clientY));
  const refdes = target?.refdes ?? target?.label?.owner;
  const part = editor.circuit.components.get(refdes);
  if (part && part.type !== 'solder') return part.refdes;
  const net = target?.hit?.net ?? editor.circuit.nets.get(target?.label?.netId);
  if (net && !net.name) logLine('This net has no name.', 'status');
  return net?.name || null;
}

function mentionTarget(name) {
  return resolveMention(editor.circuit, name);
}

/** Draw the rendered notes again when they, or what they mention, changed. */
function renderView() {
  if (!win) return;
  const key = { text: notes(), circuit: editor.circuit, revision: editor.modelRevision, designs: workspaceDesigns().length };
  win.copy.disabled = !key.text;
  win.outline.hidden = !!key.text;
  if (shownKey && Object.keys(key).every((field) => shownKey[field] === key[field])) return;
  shownKey = key;
  const html = renderNotes(key.text, {
    sourceLines: true,
    picture: (id) => editor.circuit.pictures?.[id] || null,
    mention: mentionTarget,
    value: (name, field) => mentionValue(editor.circuit, name, field),
    design: (name) => !!designNamed(name) || name.toLowerCase() === String(editor.currentCircuitName || '').toLowerCase(),
    figure: (name) => resolveReportTarget(editor.circuit, name),
    isDesign: (name) => !resolveReportTarget(editor.circuit, name) && !!designNamed(name),
  });
  win.view.innerHTML = html;
  win.empty.hidden = !!key.text;
  win.view.hidden = !key.text;
  runFind();
}

/** The window follows the document: undo, redo, another design, a script. */
export function renderNotesWindow() {
  // A drag changes no note, name, or figure: the view follows after it.
  if (!win || win.el.hidden || editor.drag) return;
  renderCheck();
  if (editing) {
    // Changed under the field (an undo, a rename's rewritten mention): take it.
    if (normalizeNotes(win.source.value) !== notes()) win.source.value = notes();
    return;
  }
  renderView();
}

// ----- editing --------------------------------------------------------------------

function finishEditStep() {
  clearTimeout(pauseTimer);
  pauseTimer = null;
  endSettingsEdit();
  renderCheck();
}

function onInput() {
  beginSettingsEdit();
  const next = normalizeNotes(win.source.value);
  if (next !== notes()) {
    editor.circuit.notes = next;
    markSettingsChanged();
  }
  win.copy.disabled = !next;
  win.outline.hidden = !!next;
  clearTimeout(pauseTimer);
  pauseTimer = setTimeout(finishEditStep, EDIT_PAUSE_MS);
}

/** A picture pasted into the source: kept in the design under the next
 *  number. It goes at the text cursor as `![](picture:N)`. Text that reads as a
 *  table (a spreadsheet's range, CSV lines: `pastedTableRows`) asks how it
 *  goes in: as a Markdown table, or as the text it is. */
function onSourcePaste(ev) {
  const file = [...(ev.clipboardData?.files || [])].find((item) => PASTED_IMAGE_TYPES.includes(item.type));
  if (!file) {
    const text = ev.clipboardData?.getData('text/plain') || '';
    const rows = pastedTableRows(text);
    if (!rows) return;
    ev.preventDefault();
    askPasteAsTable(text, rows);
    return;
  }
  ev.preventDefault();
  const field = win.source;
  const [start, end] = [field.selectionStart, field.selectionEnd];
  storedImage(file).then(({ src }) => {
    if (!win || field !== win.source) return;
    const pictures = (editor.circuit.pictures ||= {});
    const id = String(Math.max(0, ...Object.keys(pictures).map(Number)) + 1);
    pictures[id] = src;
    field.setSelectionRange(start, end);
    field.setRangeText(`![](picture:${id})`, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }).catch((err) => logLine(`Cannot paste the picture: ${err.message}`, 'error'));
}

/** The text position under a point of the page: `{ node, offset }`, or null. */
function textAt(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** The offset in the source of the place double-clicked in the notes as
 *  shown (`noteSourceOffset`), or null where no block is. */
function sourceOffsetAt(ev) {
  const block = ev.target?.closest?.('.notes-view [data-lines]');
  if (!block) return null;
  const [from, to] = block.dataset.lines.split('-').map(Number);
  // In a table, the cell's own text; elsewhere, the block's.
  const td = ev.target.closest('td, th');
  const scope = td && block.contains(td) ? td : block;
  const cell = scope === td ? { row: [...td.closest('table').querySelectorAll('tr')].indexOf(td.parentElement), column: [...td.parentElement.children].indexOf(td) } : null;
  const all = scope.textContent;
  const at = textAt(ev.clientX, ev.clientY);
  let before = '';
  if (at && scope.contains(at.node)) {
    const range = document.createRange();
    range.selectNodeContents(scope);
    range.setEnd(at.node, at.offset);
    before = range.toString();
  }
  return noteSourceOffset(notes(), { from, to, cell, before, after: all.slice(before.length) });
}

/** Open the source at the place double-clicked: the text cursor there, its
 *  line at the height of the click. */
function startEditingAt(ev) {
  const offset = sourceOffsetAt(ev);
  startEditing();
  if (offset === null) return;
  const { source } = win;
  source.setSelectionRange(offset, offset);
  source.scrollTop += source.getBoundingClientRect().top + caretPoint(source, offset).y - ev.clientY;
}

function startEditing({ focus = true } = {}) {
  if (!win) return;
  editing = true;
  win.el.classList.add('editing');
  win.source.hidden = false;
  win.view.hidden = true;
  win.empty.hidden = true;
  win.edit.textContent = 'Done';
  win.edit.title = 'Done (Esc)';
  win.table.hidden = false;
  win.insert.hidden = false;
  win.source.value = notes();
  if (focus) win.source.focus();
  runFind();
}

function stopEditing() {
  if (!win || !editing) return;
  finishEditStep();
  editing = false;
  win.el.classList.remove('editing');
  win.source.hidden = true;
  win.edit.textContent = 'Edit';
  win.edit.title = 'Edit (double-click)';
  win.table.hidden = true;
  win.insert.hidden = true;
  shownKey = null;
  renderView();
}

/** Tab indents the lines the text cursor or selection is on by two spaces (a
 *  list item becomes a sublist item); Shift+Tab takes up to two away. */
function indentLines(field, outdent) {
  const { value } = field;
  const start = value.lastIndexOf('\n', field.selectionStart - 1) + 1;
  let end = value.indexOf('\n', Math.max(field.selectionStart, field.selectionEnd - (field.selectionEnd > field.selectionStart ? 1 : 0)));
  if (end < 0) end = value.length;
  const lines = value.slice(start, end).split('\n');
  const changed = lines.map((line) => (outdent ? line.replace(/^ {1,2}|^\t/, '') : `  ${line}`));
  const text = changed.join('\n');
  if (text === value.slice(start, end)) return;
  const caret = field.selectionStart;
  const shift = changed[0].length - lines[0].length;
  const single = field.selectionStart === field.selectionEnd && lines.length === 1;
  field.focus();
  field.setSelectionRange(start, end);
  // insertText keeps the field's own undo (Ctrl+Z) working.
  if (!document.execCommand?.('insertText', false, text)) {
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (single) {
    const at = Math.max(start, caret + shift);
    field.setSelectionRange(at, at);
  } else field.setSelectionRange(start, start + text.length);
}


function onSourceKey(ev) {
  const tableKey = ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && TABLE_KEYS[ev.key.length === 1 ? ev.key.toUpperCase() : ev.key];
  if (tableKey && notesTableAt(win.source.value, win.source.selectionStart)) {
    ev.preventDefault();
    ev.stopPropagation();
    editTable(tableKey);
    return;
  }
  if (ev.key === 'Tab' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    ev.preventDefault();
    indentLines(win.source, ev.shiftKey);
    return;
  }
  if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) {
    ev.preventDefault();
    ev.stopPropagation();
    // The notes keep the keyboard, read now (the window itself when they
    // are empty): Esc again closes them.
    stopEditing();
    (win.view.hidden ? win.el : win.view).focus({ preventScroll: true });
  }
}

// ----- inserting a table ------------------------------------------------------------

/** The most columns and rows the Table grid offers. */
const TABLE_GRID = { columns: 8, rows: 8 };

/** Edit the table the text cursor is in (`editNotesTable`): the table's lines
 *  replaced as typing does, so the field's Ctrl+Z undoes it, the text cursor
 *  left in its cell. */
function editTable(action) {
  if (!win || !editing) return;
  const field = win.source;
  const result = editNotesTable(field.value, field.selectionStart, action);
  if (!result) return;
  if (result.block !== field.value.slice(result.from, result.to)) insertText(field, result.from, result.to, result.block);
  field.focus();
  field.setSelectionRange(result.caret, result.caret);
}

/** Table: with the text cursor in a table, what to do with it; else a grid to
 *  pick a new table's size from. */
function openTable() {
  if (!win || !editing) return;
  const table = notesTableAt(win.source.value, win.source.selectionStart);
  if (table) openTableMenu(table);
  else openTableGrid();
}

/** A submenu with more items than this scrolls. */
const INSERT_SCROLL_ITEMS = 10;

/** Open the Insert menu. It shows the figures, tables, and designs in
 *  groups (notesInsertChoices). A choice goes in at the text cursor. */
function openInsert() {
  if (!win || !editing) return;
  const field = win.source;
  const [start, end] = [field.selectionStart, field.selectionEnd];
  const box = win.insert.getBoundingClientRect();
  const menu = openMenuAt(box.left, box.bottom + 4, 'Insert', { above: box.top - 4 });
  if (!menu) return;
  const designs = otherDesigns();
  const choice = (parent, item) => {
    const button = appendContextItem(parent, item.name, () => insertEmbed(field, start, end, item));
    button.title = `${item.name}: ${item.detail}`;
    button.append(el('small', { class: 'notes-insert-detail', text: item.detail }));
    return button;
  };
  for (const group of notesInsertChoices(editor.circuit, { designs })) {
    // The circuit and the drawing are items in the menu. The other groups are submenus.
    if (group.title === 'Drawing') {
      const own = el('div', { class: 'context-menu-group' });
      group.items.forEach((item) => choice(own, item));
      // The figures that Outline places and the notes do not show.
      const missing = missingNoteFigures(editor.circuit).length;
      if (missing) appendContextItem(own, `${missing} missing figure${missing === 1 ? '' : 's'}`, addMissingFigures).title = 'Add the figures that the notes do not show';
      menu.append(own);
      continue;
    }
    appendContextSubmenu(menu, group.title, (list) => {
      if (group.items.length > INSERT_SCROLL_ITEMS) list.classList.add('context-submenu-scroll');
      group.items.forEach((item) => choice(list, item));
    });
  }
  menu.querySelector('button')?.focus();
}

/** Put an Insert choice in for the field's start..end, on a separate line.
 *  Then select the placeholder caption. If there is no caption, the text
 *  cursor goes after the line. */
function insertEmbed(field, start, end, item) {
  const at = insertBlock(field, start, end, item.insert, item.insert.length);
  if (at === null || !item.caption) return;
  const from = at + item.insert.lastIndexOf(item.caption);
  field.setSelectionRange(from, from + item.caption.length);
}

function openTableMenu(table) {
  const box = win.table.getBoundingClientRect();
  const menu = openMenuAt(box.left, box.bottom + 4, `Table ${table.rows[0].length} × ${table.rows.length}`, { above: box.top - 4 });
  if (!menu) return;
  const first = appendTableItems(menu, table, editTable);
  first.focus();
}

/** A grid to pick the columns and rows (the heading row among them)
 *  from; the table goes in at the text cursor, on lines of its own. */
function openTableGrid() {
  const field = win.source;
  const [start, end] = [field.selectionStart, field.selectionEnd];
  const box = win.table.getBoundingClientRect();
  const menu = openMenuAt(box.left, box.bottom + 4, 'Table', { above: box.top - 4 });
  if (!menu) return;
  const heading = menu.querySelector('.context-menu-heading');
  const cells = [];
  const mark = (columns, rows) => {
    heading.textContent = columns ? `Table ${columns} × ${rows}` : 'Table';
    for (const cell of cells) cell.classList.toggle('chosen', Number(cell.dataset.column) <= columns && Number(cell.dataset.row) <= rows);
  };
  const grid = el('div', { class: 'notes-table-grid', role: 'grid', 'aria-label': 'Columns and rows' });
  for (let row = 1; row <= TABLE_GRID.rows; row++) {
    for (let column = 1; column <= TABLE_GRID.columns; column++) {
      const cell = el('button', { type: 'button', class: 'notes-table-cell', 'data-column': String(column), 'data-row': String(row), 'aria-label': `${column} × ${row}` });
      cell.addEventListener('pointerenter', () => mark(column, row));
      cell.addEventListener('focus', () => mark(column, row));
      cell.addEventListener('click', () => {
        closeComponentContextMenu();
        insertTable(field, start, end, column, row);
      });
      cells.push(cell);
      grid.append(cell);
    }
  }
  grid.addEventListener('pointerleave', () => mark(0, 0));
  menu.append(grid);
  cells[0].focus();
}

/** Ask at the text cursor how pasted table text goes in: Table (the default,
 *  Enter) or Text; closing the menu any other way pastes the text. */
function askPasteAsTable(text, rows) {
  const field = win.source;
  const [start, end] = [field.selectionStart, field.selectionEnd];
  const box = field.getBoundingClientRect();
  const at = caretPoint(field, start);
  const menu = openMenuAt(box.left + at.x, box.top + at.y + 4, 'Paste');
  if (!menu) return;
  const put = (asTable) => {
    editor.contextMenuDismiss = null;
    if (asTable) insertBlock(field, start, end, markdownTable(rows), 2);
    else insertText(field, start, end, text);
  };
  const table = appendContextItem(menu, `Table (${rows[0].length} × ${rows.length})`, () => put(true));
  appendContextItem(menu, 'Text', () => put(false));
  editor.contextMenuDismiss = () => { editor.contextMenuDismiss = null; insertText(field, start, end, text); };
  table.focus();
}

/** Put `text` in for the field's start..end, as typing does. */
function insertText(field, start, end, text) {
  if (!win || field !== win.source) return;
  field.focus();
  field.setSelectionRange(start, end);
  if (!text && start === end) return;
  // insertText keeps the field's own undo (Ctrl+Z) working; with no text it is a delete.
  if (!(text ? document.execCommand?.('insertText', false, text) : document.execCommand?.('delete'))) {
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function insertTable(field, start, end, columns, rows) {
  insertBlock(field, start, end, notesTable(columns, rows), 2);
}

/** Put a block (a table) in for the field's start..end, on lines of its
 *  own, the text cursor `caret` characters into it. Returns where the
 *  block starts, or null if nothing went in. */
function insertBlock(field, start, end, block, caret) {
  if (!win || field !== win.source) return null;
  const { value } = field;
  // A blank line on each side: a table is a block of its own.
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = !before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  insertText(field, start, end, `${lead}${block}${trail}`);
  // The text cursor in the first heading cell.
  const first = start + lead.length + caret;
  field.setSelectionRange(first, first);
  return start + lead.length;
}

// ----- mentions and links -----------------------------------------------------------

function mentionAt(target) {
  return target?.closest?.('.note-mention');
}

function onViewOver(ev) {
  const mention = mentionAt(ev.target);
  if (!mention) return;
  const found = mentionTarget(mention.dataset.mention);
  if (found?.kind === 'component') setHoverTarget({ kind: 'component', refdes: found.refdes }, true);
  else if (found?.kind === 'net') setHoverTarget({ kind: 'net', ids: found.ids }, true);
}

function onViewOut(ev) {
  if (mentionAt(ev.target) && !mentionAt(ev.relatedTarget) && editor.hoverFromPanel) setHoverTarget(null);
}

function openLinkedDesign(name) {
  const doc = designNamed(name);
  if (!doc) logLine(`No design named "${name}" in the workspace.`, 'error');
  else if (doc.path !== editor.currentDocumentPath) void openDocumentPath(doc.path);
}

/** A design link's menu: open the design, or show it in a reference window. */
function onViewContextMenu(ev) {
  const link = ev.target?.closest?.('.note-design');
  if (!link) return;
  ev.preventDefault();
  ev.stopPropagation();
  const name = link.dataset.design;
  const doc = designNamed(name);
  const menu = openMenuAt(ev.clientX, ev.clientY, doc ? name : `${name} · no design of this name`);
  if (!menu) return;
  const group = el('div', { class: 'context-menu-group' });
  const own = doc?.path === editor.currentDocumentPath;
  appendContextItem(group, `Open ${name}`, () => openLinkedDesign(name), { disabled: !doc || own });
  appendContextItem(group, 'Show in a reference window', () => showDesignInReference(doc), { disabled: !doc });
  menu.appendChild(group);
  menu.querySelector('button:not(:disabled)')?.focus();
}

function onViewClick(ev) {
  // A figure's number, a citation, or a contents entry: to what it names.
  const reference = ev.target?.closest?.('.note-figure-ref, .note-cite, .note-toc a');
  if (reference) {
    ev.preventDefault();
    win.view.querySelector(reference.getAttribute('href'))?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const mention = mentionAt(ev.target);
  const design = ev.target?.closest?.('.note-design');
  if (!mention && !design) return;
  ev.preventDefault();
  if (design) {
    openLinkedDesign(design.dataset.design);
    return;
  }
  const found = mentionTarget(mention.dataset.mention);
  if (!found) {
    logLine(`Nothing named "${mention.dataset.mention}" in this design.`, 'error');
    return;
  }
  if (found.kind === 'component') {
    setSelection([found.refdes]);
    const part = editor.circuit.components.get(found.refdes);
    if (part) editor.cursor = { x: part.transform.x, y: part.transform.y };
  } else {
    setSelection([]);
    editor.selectedNets = new Set(found.ids);
  }
  render();
}

// ----- the window --------------------------------------------------------------------

function build() {
  const close = el('button', { type: 'button', class: 'floating-window-close', 'aria-label': 'Close the notes', title: 'Close (Shift+N)', text: '×' });
  const edit = el('button', { type: 'button', class: 'notes-edit window-action', title: 'Edit (double-click)', text: 'Edit' });
  const copy = el('button', { type: 'button', class: 'notes-copy window-action', title: 'Copy as Markdown', text: 'Copy' });
  const report = el('button', { type: 'button', class: 'notes-report window-action', title: 'Export the notes and their figures', text: 'Report…' });
  const outline = el('button', { type: 'button', class: 'notes-outline window-action', title: 'Start the notes with every figure of the drawing', text: 'Outline' });
  const check = el('button', { type: 'button', class: 'notes-check-run window-action', title: 'Check the notes', text: 'Check', 'aria-pressed': 'false' });
  const ai = el('button', { type: 'button', class: 'notes-ai window-action', title: 'Copy for AI', text: 'AI…', 'aria-haspopup': 'dialog' });
  const table = el('button', { type: 'button', class: 'notes-table window-action', title: 'Table', text: 'Table…', 'aria-haspopup': 'menu', hidden: true });
  const insert = el('button', { type: 'button', class: 'notes-insert window-action', title: 'Insert a figure or a design', text: 'Insert…', 'aria-haspopup': 'menu', hidden: true });
  const view = el('div', { class: 'notes-view', tabindex: '0', 'aria-label': 'Notes' });
  const empty = el('p', { class: 'field-hint notes-empty', text: 'Double-click to write. The notes use Markdown, with $math$. @M1 refers to a part or a net. [[amp]] is a link to a design. ![[circuit]] adds a figure.' });
  const sourceMarks = el('div', { class: 'notes-source-marks', 'aria-hidden': 'true', hidden: true });
  const source = el('textarea', { class: 'notes-source', 'aria-label': 'Notes (Markdown)', spellcheck: 'true', hidden: true, placeholder: 'Markdown. Use # for headings, $math$ for math, @M1 for a part or a net, and [[design]] for a link. You can paste pictures.' });
  const findInput = el('input', { type: 'search', class: 'notes-find-input', placeholder: 'Find in notes', 'aria-label': 'Find in notes', spellcheck: 'false' });
  const findCount = el('span', { class: 'notes-find-count', 'aria-live': 'polite' });
  const find = el('div', { class: 'notes-find', role: 'search', hidden: true }, [
    findInput, findCount,
    el('button', { type: 'button', class: 'notes-find-step', text: '↑', title: 'Previous (Shift+Enter)', 'aria-label': 'Previous match', onclick: () => stepFind(-1) }),
    el('button', { type: 'button', class: 'notes-find-step', text: '↓', title: 'Next (Enter)', 'aria-label': 'Next match', onclick: () => stepFind(1) }),
    el('button', { type: 'button', class: 'notes-find-close', text: '×', title: 'Close (Escape)', 'aria-label': 'Close find', onclick: () => closeNotesFind() }),
  ]);
  const checkPanel = el('div', { class: 'notes-check', role: 'group', 'aria-label': 'Check of the notes', hidden: true });
  const checkResizer = el('div', { class: 'notes-check-resizer', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': 'Resize the check list', tabindex: '0', title: 'Resize', hidden: true });
  const node = el('section', { class: 'floating-window notes-window', 'aria-labelledby': 'notes-title', hidden: true }, [
    el('header', { class: 'floating-window-header' }, [el('h2', { id: 'notes-title', class: 'floating-window-title', text: 'Notes' }), close]),
    el('div', { class: 'notes-body' }, [find, empty, view, sourceMarks, source]),
    checkResizer, checkPanel,
    el('footer', { class: 'window-footer' }, [outline, insert, table, check, ai, report, copy, edit]),
  ]);
  edit.addEventListener('click', () => (editing ? stopEditing() : startEditing()));
  copy.addEventListener('click', copyMarkdown);
  report.addEventListener('click', () => exportCircuit({ content: 'report' }));
  outline.addEventListener('click', writeOutline);
  check.addEventListener('click', () => showCheck(win.checkPanel.hidden));
  ai.addEventListener('click', () => { finishEditStep(); openNotesAi({ notes, apply: changeNotes }); });
  // Pressed, the field keeps its text cursor (and the editing its focus).
  table.addEventListener('pointerdown', (ev) => ev.preventDefault());
  table.addEventListener('click', openTable);
  insert.addEventListener('pointerdown', (ev) => ev.preventDefault());
  insert.addEventListener('click', openInsert);
  source.addEventListener('input', onInput);
  source.addEventListener('paste', onSourcePaste);
  // Before the field's own keys: an open list takes Tab and Esc.
  attachNoteCompletion(source, completionNames, { canvas: canvasEl, figureAt, mentionAt: mentionAtPoint });
  source.addEventListener('keydown', onSourceKey);
  source.addEventListener('blur', finishEditStep);
  view.addEventListener('mouseover', onViewOver);
  view.addEventListener('mouseout', onViewOut);
  view.addEventListener('click', onViewClick);
  view.addEventListener('contextmenu', onViewContextMenu);
  view.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target === view) { ev.preventDefault(); startEditing(); }
  });
  const body = node.querySelector('.notes-body');
  body.addEventListener('dblclick', (ev) => {
    if (!editing && !ev.target.closest('a')) startEditingAt(ev);
  });
  canvasEl.closest('.canvas-pane').append(node);
  const chrome = floatingWindow(node, { key: 'notes', onClose: hide, resizable: true, toggleKey: 'N', help: 'notes', typeInto: () => (editing ? win.source : null) });
  bindResizer(checkPanel, checkResizer, {
    key: CHECK_HEIGHT_KEY,
    cssVar: '--notes-check-height',
    axis: 'y',
    min: CHECK_LEAST,
    // The notes keep some room of their own.
    max: () => checkPanel.offsetHeight + body.offsetHeight - CHECK_LEAST,
    // A window as high as its text grows down when the list grows up: it keeps
    // its size, as when the user drags an edge of it.
    onStart: () => {
      if (node.classList.contains('docked') || node.style.height) return;
      const { width, height } = node.getBoundingClientRect();
      node.style.width = `${width}px`;
      node.style.height = `${height}px`;
    },
  });
  win = { el: node, check, checkPanel, checkResizer, view, source, sourceMarks, edit, copy, outline, table, insert, empty, chrome, find, findInput, findCount };
  // The marks behind the field scroll with it, and follow what is typed.
  source.addEventListener('scroll', () => { sourceMarks.scrollTop = source.scrollTop; });
  source.addEventListener('input', () => { if (!find.hidden) runFind({ move: false }); });
  new ResizeObserver(() => { if (!sourceMarks.hidden) runFind({ move: false }); }).observe(source);
  findInput.addEventListener('input', () => { findAt = 0; runFind(); });
  findInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); stepFind(ev.shiftKey ? -1 : 1); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeNotesFind(); }
  });
  // Ctrl+F in the notes: their find bar (find-scope.js).
  addFindScope(node, openNotesFind);
}

// ----- find ----------------------------------------------------------------------------

/** The match shown: its index among the matches of the find bar's text. */
let findAt = 0;
const HIGHLIGHT = 'notes-find';
const HIGHLIGHT_CURRENT = 'notes-find-current';

/** Where `query` is in `text`, ignoring case: start offsets. */
function findOffsets(text, query) {
  const out = [];
  if (!query) return out;
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) out.push(at);
  return out;
}

/** Ctrl+F in the notes: the find bar, its text selected to type over. */
function openNotesFind() {
  if (!win) return;
  win.find.hidden = false;
  win.findInput.focus();
  win.findInput.select();
  runFind();
}

/** The find bar closed (Escape): the focus back where the notes are --
 *  in the source with the match selected when editing. */
function closeNotesFind() {
  if (!win || win.find.hidden) return;
  win.find.hidden = true;
  clearFindMarks();
  (editing ? win.source : win.view).focus({ preventScroll: true });
}

function clearFindMarks() {
  globalThis.CSS?.highlights?.delete(HIGHLIGHT);
  globalThis.CSS?.highlights?.delete(HIGHLIGHT_CURRENT);
  markSource([], 0);
}

/**
 * The matches in the source when editing: a field draws no marks of its
 * own (nor its selection when the find bar has the focus), so a copy of
 * its text lies behind it -- the same box, font, and wrapping, scrolled
 * with it -- the matches marked in it, the field clear over it.
 */
function markSource(offsets, length) {
  const { source, sourceMarks: marks } = win;
  if (!offsets.length || source.hidden) {
    marks.hidden = true;
    marks.replaceChildren();
    source.classList.remove('finding');
    return;
  }
  const style = getComputedStyle(source);
  // The field's text box: inside its border, left of its scrollbar.
  Object.assign(marks.style, {
    left: `${source.offsetLeft + source.clientLeft}px`,
    top: `${source.offsetTop + source.clientTop}px`,
    width: `${source.clientWidth}px`,
    height: `${source.clientHeight}px`,
    background: style.backgroundColor,
  });
  // Each of what sets where the text wraps, as the field has it.
  for (const name of ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textTransform', 'textIndent']) marks.style[name] = style[name];
  const text = source.value;
  const parts = [];
  let at = 0;
  offsets.forEach((start, i) => {
    parts.push(text.slice(at, start), el('mark', { class: i === findAt ? 'current' : '', text: text.slice(start, start + length) }));
    at = start + length;
  });
  // A last line break keeps its line, as the field does.
  parts.push(`${text.slice(at)}\n`);
  marks.replaceChildren(...parts);
  marks.hidden = false;
  source.classList.add('finding');
  marks.scrollTop = source.scrollTop;
}

function stepFind(step) {
  findAt += step;
  runFind();
}

/** Mark each match of the find bar's text and show the current one: in
 *  the notes as shown, highlighted; when editing, marked behind the source
 *  (markSource) and selected. `move: false` marks them without moving to
 *  the current one (text typed in the source). */
function runFind({ move = true } = {}) {
  if (!win || win.find.hidden) return;
  clearFindMarks();
  const query = win.findInput.value;
  if (editing) {
    const offsets = findOffsets(win.source.value, query);
    showCount(offsets.length);
    markSource(offsets, query.length);
    // Typed in, or the field resized: the marks follow, the text cursor stays.
    if (!offsets.length || !move) return;
    const start = offsets[findAt];
    // Selected, for Escape to leave it so in the field.
    win.source.setSelectionRange(start, start + query.length);
    // Scrolled to a third down the field, where its mark is.
    const current = win.sourceMarks.querySelector('mark.current');
    if (current) win.source.scrollTop = Math.max(0, current.offsetTop - win.source.clientHeight / 3);
    win.sourceMarks.scrollTop = win.source.scrollTop;
    return;
  }
  // Each text node of the shown notes, its matches as ranges.
  const ranges = [];
  const walker = document.createTreeWalker(win.view, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const at of findOffsets(node.data, query)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + query.length);
      ranges.push(range);
    }
  }
  showCount(ranges.length);
  if (!ranges.length || !globalThis.Highlight || !globalThis.CSS?.highlights) return;
  const current = ranges[findAt];
  CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges.filter((r) => r !== current)));
  CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
  // Scrolled into view in the notes.
  const box = current.getBoundingClientRect();
  const view = win.view.getBoundingClientRect();
  if (box.top < view.top || box.bottom > view.bottom) win.view.scrollTop += box.top - view.top - view.height / 3;
}

/** "2 of 5", wrapping the current match around. */
function showCount(count) {
  findAt = count ? ((findAt % count) + count) % count : 0;
  win.findCount.textContent = !win.findInput.value ? '' : count ? `${findAt + 1} of ${count}` : 'No matches';
}

/** Empty notes started as a report (core/notes-outline.js `notesOutline`): one
 *  undo step, the source open to write in. */
function writeOutline() {
  if (notes()) return;
  beginSettingsEdit();
  editor.circuit.notes = normalizeNotes(notesOutline(editor.circuit, { name: editor.currentCircuitName || 'Design' }));
  markSettingsChanged();
  endSettingsEdit();
  if (!editing) startEditing();
  win.source.value = notes();
  win.source.setSelectionRange(0, 0);
  win.source.scrollTop = 0;
  win.copy.disabled = false;
  win.outline.hidden = true;
}

// ----- the check -------------------------------------------------------------------------

const CHECK_HEIGHT_KEY = 'mosfeteer.notesCheckHeight';

/** The least height of the check list, and of the notes over it (px;
 *  style.css has the same). */
const CHECK_LEAST = 80;

/** What the check list was made from. */
let checkedKey = null;

/** Show or hide the check of the notes. The user opens it, as Design
 *  Check: nothing says that there is something to look at before that. */
function showCheck(on) {
  win.checkPanel.hidden = !on;
  win.checkResizer.hidden = !on;
  win.check.setAttribute('aria-pressed', String(on));
  checkedKey = null;
  renderCheck();
}

/** Show the line `index` of the source, selected. */
function editLine(index) {
  if (!editing) startEditing();
  const field = win.source;
  const lines = field.value.split('\n');
  const start = lines.slice(0, index).reduce((sum, text) => sum + text.length + 1, 0);
  field.focus();
  field.setSelectionRange(start, start + (lines[index]?.length || 0));
  field.scrollTop += caretPoint(field, start).y - field.clientHeight / 3;
}

/** One kind of finding: its title, its count, and a row for each with what a
 *  click does, and a button that repairs it. */
function checkGroup(title, rows) {
  if (!rows.length) return null;
  return el('details', { class: 'check-group', open: true }, [
    el('summary', { class: 'check-category' }, [el('span', { text: title }), el('span', { class: 'check-group-count', text: String(rows.length) })]),
    ...rows.map(({ text, run, fix }) => {
      const row = el('button', { type: 'button', class: 'check-issue', title: text, text, onclick: run });
      if (!fix) return row;
      return el('div', { class: 'check-issue-row' }, [row, el('button', { type: 'button', class: 'check-fix', text: fix.text, 'aria-label': `${fix.text}: ${text}`, onclick: fix.run })]);
    }),
  ]);
}

/** Draw the check list of the notes as they are now, if it is open. */
function renderCheck() {
  if (!win || win.checkPanel.hidden) return;
  const key = { text: notes(), circuit: editor.circuit, revision: editor.modelRevision, designs: workspaceDesigns().length };
  if (checkedKey && Object.keys(key).every((field) => checkedKey[field] === key[field])) return;
  checkedKey = key;
  const check = checkNotes(editor.circuit, key.text, { designs: workspaceDesigns().map((doc) => doc.name) });
  const atLine = ({ line, message }) => ({ text: message, run: () => editLine(line) });
  const groups = [
    checkGroup('Not written', check.placeholders.map(atLine)),
    checkGroup('Problems', check.problems.map(atLine)),
    checkGroup('Figures not in the notes', check.missing.map((item) => {
      const add = () => noteFigureAction(item.name)?.run();
      return { text: `${item.name}: ${item.detail}`, run: add, fix: { text: 'Add', run: add } };
    })),
    checkGroup('Parts not mentioned', check.unmentioned.map((name) => ({
      text: name,
      run: () => { setSelection([name]); render(); },
      fix: { text: 'Add', run: () => writeNoteAbout(name) },
    }))),
  ].filter(Boolean);
  win.checkPanel.replaceChildren(...(notesCheckCount(check) ? groups : [el('div', { class: 'check-pass', text: notes() ? 'No issues found' : 'The notes are empty.' })]));
}

// ----- adding to the notes from the drawing ----------------------------------------------

/** The names of the workspace's designs, without the one open. */
function otherDesigns() {
  const current = String(editor.currentCircuitName || '').toLowerCase();
  return workspaceDesigns().map((doc) => doc.name).filter((name) => name.toLowerCase() !== current);
}

/** Change the notes to `text`, one undo step. The open source takes only
 *  the lines that differ, so its Ctrl+Z undoes them. */
function changeNotes(text) {
  const next = normalizeNotes(text);
  if (editing) {
    finishEditStep();
    const field = win.source;
    const old = field.value;
    let from = 0;
    while (from < old.length && old[from] === next[from]) from += 1;
    let tail = 0;
    while (tail < Math.min(old.length, next.length) - from && old.at(-1 - tail) === next.at(-1 - tail)) tail += 1;
    insertText(field, from, old.length - tail, next.slice(from, next.length - tail));
    finishEditStep();
    return;
  }
  beginSettingsEdit();
  editor.circuit.notes = next;
  markSettingsChanged();
  endSettingsEdit();
  renderNotesWindow();
}

/** Show the figure `name` in the open notes: in the source, its line with
 *  the caption selected; else its place in the notes as shown. */
function revealNoteFigure(name) {
  if (!notesShown()) return;
  const key = name.toLowerCase();
  if (!editing) {
    const shown = [...win.view.querySelectorAll('[data-figure], .note-section')].find((node) => (node.dataset.figure || node.dataset.design || '').toLowerCase() === key);
    shown?.scrollIntoView({ block: 'center' });
    return;
  }
  const field = win.source;
  const at = field.value.toLowerCase().indexOf(`![[${key}`);
  if (at < 0) return;
  const line = field.value.slice(at).match(/^!\[\[[^[\]|\n]*(\|?)([^\]\n]*)/);
  const from = at + line[0].length - line[2].length;
  field.focus();
  field.setSelectionRange(from, from + line[2].length);
  field.scrollTop += caretPoint(field, from).y - field.clientHeight / 2;
}

/** The right-click item that puts the figure `name` (`F1`, `beat 2`,
 *  `circuit`) in the notes, or shows the one there: `{ text, run }`. */
export function noteFigureAction(name) {
  const item = noteFigureEntry(editor.circuit, name);
  if (!item) return null;
  if (notesShowFigure(notes(), item.name)) {
    return { text: 'Show in notes', run: () => { showNotes(); revealNoteFigure(item.name); } };
  }
  return {
    text: 'Add to notes',
    run: () => {
      const placed = addNoteFigure(editor.circuit, item, { designs: otherDesigns() });
      changeNotes(placed.text);
      revealNoteFigure(item.name);
      logLine(`Added ${item.name} to the notes, ${placed.after ? `after ${placed.after}` : `in ${placed.section}`}.`, 'status');
    },
  };
}

/** Add a line about the part or net `name` to the notes, and open the
 *  source with the text cursor on it. */
export function writeNoteAbout(name) {
  // A part with a size or a value shows it: @M1.size, @R1.value.
  const part = editor.circuit.components.get(name);
  const placed = placeNoteMention(notes(), name, { field: part ? partValues(part)[0]?.field : null });
  showNotes();
  if (!editing) startEditing();
  changeNotes(placed.text);
  const field = win.source;
  field.focus();
  field.setSelectionRange(placed.caret, placed.caret);
  field.scrollTop += caretPoint(field, placed.caret).y - field.clientHeight / 2;
}

/** Insert's missing figures: each in its place, as Add to notes puts one. */
function addMissingFigures() {
  const { text, added } = addMissingNoteFigures(editor.circuit, { designs: otherDesigns() });
  if (!added.length) return;
  changeNotes(text);
  revealNoteFigure(added[0].name);
  logLine(`Added to the notes: ${added.map((item) => item.name).join(', ')}.`, 'status');
}

/** The notes on the clipboard as plain Markdown. */
async function copyMarkdown() {
  if (!notes()) return;
  try {
    await navigator.clipboard.writeText(notesMarkdown(notes(), editor.circuit.pictures, { value: (name, field) => mentionValue(editor.circuit, name, field) }));
    logLine('Notes copied as Markdown');
  } catch (err) {
    logLine(`Cannot copy the notes: ${err.message || err}`, 'error');
  }
}

const notesWindow = windowToggle({
  get: () => win,
  build,
  buttons: [['btn-window-notes']],
  onShow: () => {
    shownKey = null;
    renderView();
    win.chrome.place();
    // An empty design's notes open ready to write: what is typed goes in.
    if (!notes()) startEditing({ focus: false });
  },
  onHide: () => {
    stopEditing();
    if (editor.hoverFromPanel) setHoverTarget(null);
  },
});
export const notesShown = notesWindow.shown;
const { show, hide } = notesWindow;

/** Show the notes, if they are not shown already. */
export function showNotes() {
  if (!notesShown()) show();
}

/** Shift+N: show or hide the notes. */
export const toggleNotes = notesWindow.toggle;

export function installNotes() {
  document.getElementById('btn-window-notes')?.addEventListener('click', toggleNotes);
}

/** Another design shown: its own notes, not mid-edit in the last one's. */
export function notesDocumentShown() {
  if (!win) return;
  if (editing) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    editing = false;
    win.el.classList.remove('editing');
    win.source.hidden = true;
    win.edit.textContent = 'Edit';
    win.table.hidden = true;
    win.insert.hidden = true;
  }
  shownKey = null;
  renderNotesWindow();
}
