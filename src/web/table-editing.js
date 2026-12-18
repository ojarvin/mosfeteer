/**
 * The tools of a table's text, the same for a table in the notes
 * (notes-window.js) and a table on the drawing (label-editor.js): the grid
 * to pick a new table's size from, the Table… menu, the Alt+Shift keys, and
 * a paste of cells. The edits are core/tabular.js's `editNotesTable`.
 */

import { TABLE_KEYS, editNotesTable, notesTableActions, notesTableAt, tableCellCaret } from '../core/tabular.js';
import { pasteTableCells } from '../core/notes.js';
import { noteSourceOffset } from '../core/notes-place.js';
import { element as el, replaceFieldText } from './dom.js';
import { editor } from './editor-state.js';
import { logLine } from './status-bar-ui.js';
import { appendContextItem, appendContextSubmenu, closeComponentContextMenu, openMenuAt } from './context-menu.js';
import { alignLabelColumn, commit } from './main.js';

/** The most columns and rows the size grid offers. */
const TABLE_GRID = { columns: 8, rows: 8 };

/** A table's menu items: [label, action, key] in groups (`editNotesTable`). */
const TABLE_MENU = [
  [['Format', 'format', 'Alt+Shift+F']],
  [['Insert column left', 'insert-column-left'], ['Insert column right', 'insert-column-right'], ['Move column left', 'move-column-left', 'Alt+Shift+←'], ['Move column right', 'move-column-right', 'Alt+Shift+→'], ['Delete column', 'delete-column']],
  [['Insert row above', 'insert-row-above'], ['Insert row below', 'insert-row-below'], ['Move row up', 'move-row-up', 'Alt+Shift+↑'], ['Move row down', 'move-row-down', 'Alt+Shift+↓'], ['Delete row', 'delete-row']],
];
const TABLE_ALIGN = [['Left', 'align-left', 'left'], ['Center', 'align-center', 'center'], ['Right', 'align-right', 'right'], ['None', 'align-none', null]];

/** What to do with a table (`notesTableAt`'s, at its cell). `apply(action)`
 *  does it. Returns the first item. */
function appendTableItems(parent, table, apply) {
  const applies = notesTableActions(table);
  let first = null;
  for (const items of TABLE_MENU) {
    const group = el('div', { class: 'context-menu-group' });
    for (const [label, action, shortcut = ''] of items) {
      const item = appendContextItem(group, label, () => apply(action), { disabled: !applies[action], shortcut });
      first ||= item;
    }
    parent.append(group);
  }
  appendContextSubmenu(parent, 'Align column', (submenu) => {
    for (const [label, action, align] of TABLE_ALIGN) appendContextItem(submenu, label, () => apply(action), { active: table.align[table.column] === align });
  });
  return first;
}

/** Open the shared menu at a button, above it when that has the room. */
function menuAtButton(button, heading) {
  const box = button.getBoundingClientRect();
  return openMenuAt(box.left, box.bottom + 4, heading, { above: box.top - 4 });
}

/** A grid to pick the columns and rows (the heading row among them) of a
 *  new table from, in the menu `open(heading)` opens: `pick(columns, rows)`. */
function tableSizeMenu(open, pick) {
  const menu = open('Table');
  if (!menu) return;
  const heading = menu.querySelector('.context-menu-heading');
  const cells = [];
  const mark = (columns, rows) => {
    heading.textContent = columns ? `Table ${columns} × ${rows}` : 'Table';
    for (const cell of cells) cell.classList.toggle('chosen', Number(cell.dataset.column) <= columns && Number(cell.dataset.row) <= rows);
  };
  const grid = el('div', { class: 'table-size-grid', role: 'grid', 'aria-label': 'Columns and rows' });
  for (let row = 1; row <= TABLE_GRID.rows; row++) {
    for (let column = 1; column <= TABLE_GRID.columns; column++) {
      const cell = el('button', { type: 'button', class: 'table-size-cell', 'data-column': String(column), 'data-row': String(row), 'aria-label': `${column} × ${row}` });
      cell.addEventListener('pointerenter', () => mark(column, row));
      cell.addEventListener('focus', () => mark(column, row));
      cell.addEventListener('click', () => {
        closeComponentContextMenu();
        pick(column, row);
      });
      cells.push(cell);
      grid.append(cell);
    }
  }
  grid.addEventListener('pointerleave', () => mark(0, 0));
  menu.append(grid);
  cells[0].focus();
}

/** The size grid at a button, or at a point of the page. */
export const openTableSizesAtButton = (button, pick) => tableSizeMenu((heading) => menuAtButton(button, heading), pick);
export const openTableSizesAt = ({ x, y }, pick) => tableSizeMenu((heading) => openMenuAt(x, y, heading), pick);

/** Edit the table the text cursor of `field` is in: the table's lines are
 *  replaced as typing does, so the field's Ctrl+Z undoes it, and the text
 *  cursor stays in its cell. */
function editTable(field, action) {
  const result = editNotesTable(field.value, field.selectionStart, action);
  if (result) replaceTable(field, result);
}

function replaceTable(field, { from, to, block, caret }) {
  if (block !== field.value.slice(from, to)) replaceFieldText(field, from, to, block);
  field.focus();
  field.setSelectionRange(caret, caret);
}

/** Table… with the text cursor of `field` in a table: what to do with it,
 *  in a menu at the button. False when it is in none. */
export function openTableMenu(button, field) {
  const table = notesTableAt(field.value, field.selectionStart);
  if (!table) return false;
  const menu = menuAtButton(button, `Table ${table.rows[0].length} × ${table.rows.length}`);
  if (!menu) return true;
  const first = appendTableItems(menu, table, (action) => editTable(field, action));
  // The field keeps the keyboard when the menu closes.
  editor.contextMenuDismiss = () => field.focus({ preventScroll: true });
  first.focus({ preventScroll: true });
  return true;
}

/** The Alt+Shift keys of a table; true when the key was one of them and the
 *  text cursor is in a table. */
export function tableKeyDown(ev, field) {
  const action = ev.altKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && TABLE_KEYS[ev.key.length === 1 ? ev.key.toUpperCase() : ev.key];
  if (!action || !notesTableAt(field.value, field.selectionStart)) return false;
  ev.preventDefault();
  ev.stopPropagation();
  editTable(field, action);
  return true;
}

/** Cells pasted with the text cursor in a table (`pasteTableCells`) go in
 *  it; true when they did. */
export function tablePaste(ev, field) {
  const result = pasteTableCells(field.value, field.selectionStart, field.selectionEnd, ev.clipboardData?.getData('text/plain') || '');
  if (!result) return false;
  ev.preventDefault();
  replaceTable(field, result);
  return true;
}

// ----- a place in a table as shown --------------------------------------------------

/** The text position under a point of the page: `{ node, offset }`, or null. */
function textAt(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  if (position) return { node: position.offsetNode, offset: position.offset };
  const range = document.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** What an element's text is on each side of a point of the page. */
export function textAround(scope, { x, y }) {
  const all = scope.textContent;
  const at = textAt(x, y);
  if (!at || !scope.contains(at.node)) return { before: '', after: all };
  const range = document.createRange();
  range.selectNodeContents(scope);
  range.setEnd(at.node, at.offset);
  const before = range.toString();
  return { before, after: all.slice(before.length) };
}

/** The place of a shown table's cell element, as `tableCellSpan` takes it. */
export const cellPlace = (td) => ({
  row: [...td.closest('table').querySelectorAll('tr')].indexOf(td.parentElement),
  column: [...td.parentElement.children].indexOf(td),
});

/** The cell element of a table on the drawing under a point of the page. */
function drawnTableCell(label, point) {
  const group = point && document.querySelector(`#canvas [data-label-id="${CSS.escape(label.id)}"]`);
  const cells = group ? [...group.querySelectorAll('.schematic-table :is(th, td)')] : [];
  return cells.find((cell) => {
    const box = cell.getBoundingClientRect();
    return point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom;
  }) || null;
}

/** The offset in a drawn table's text of the point double-clicked, as the
 *  notes find theirs; its first cell when the point is on none. */
export function drawnTableOffset(label, point = null) {
  const td = drawnTableCell(label, point);
  if (!td) return tableCellCaret(label.text, 0, 0) ?? 0;
  return noteSourceOffset(label.text, { from: 0, to: label.text.split('\n').length - 1, cell: cellPlace(td), ...textAround(td, point) });
}

/** Keep a drawn table's top-left corner where it is (`at`) after the page
 *  has measured its new text. */
export function keepTableCorner(label, at) {
  alignLabelColumn([label.id], { left: at.x, top: at.y });
}

/** A table on the drawing's right-click Table: the same edits, at the cell
 *  right-clicked, one undo step each. */
export function appendDrawnTableMenu(parent, label, point) {
  if (!label.tabular) return;
  const td = drawnTableCell(label, point);
  const { row, column } = td ? cellPlace(td) : { row: 0, column: 0 };
  const caret = tableCellCaret(label.text, row, column) ?? 0;
  const table = notesTableAt(label.text, caret);
  if (!table) return;
  appendContextSubmenu(parent, 'Table', (submenu) => {
    appendTableItems(submenu, table, (action) => {
      const result = editNotesTable(label.text, caret, action);
      if (!result || result.text === label.text) return;
      const corner = label.bbox();
      commit(() => label.setText(result.text));
      keepTableCorner(label, corner);
      logLine(`table ${label.figure?.id || label.id}: ${action.replace(/-/g, ' ')}`, 'status');
    });
  });
}
