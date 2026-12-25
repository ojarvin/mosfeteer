/**
 * Choosing a part to place: the insert menu (i) with its fuzzy search,
 * categories, and recent placements, and the quick-add menu a pin drag or a
 * double-click opens in empty space.
 */

import { compactLayout } from './compact-layout.js';
import { symmetryAxis } from './symmetry-axis.js';
import { Circuit } from '../core/model.js';
import { getSymbol, symbolTypeNames } from '../core/components/index.js';
import { symbolCategories } from '../core/components/categories.js';
import { svgString } from '../core/render.js';
import { swapCandidates, swapComponentType, swapTerminalMap } from '../core/swap.js';
import { stubLabelPlacement } from '../core/stubs.js';
import { INSERT_RECENT_LIMIT, PLACEMENT_LABELS, fuzzyScore, placementSearchScore, withRecentType } from './toolbar.js';
import { arrivalDirection, quickAddPlacement } from './gestures.js';
import { canvasEl } from './elements.js';
import { ICON_PATHS } from './icons.js';
import { hintLine, logLine } from './status-bar-ui.js';
import { worldToClient } from './canvas-view.js';
import { editor } from './editor-state.js';
import { onVisibleSpan, visibleSpan } from './screen-keyboard.js';
import { placeNetLabelAt } from './annotation-tools.js';
import { refuseStacked, activatePlace, activateSelect, applyJson, clearSymmetry, commit, setSelection, commitWireAtCursor, connectWireToTerminal, draftRoutePath, endGestureWire, markModelChanged, moveCursor, placePending, recordHistoryEntry, render, setSymmetry, snapshot, transformPendingComponent, redo, undo } from './main.js';
import { cyclePortKind, endPortSequence } from './port-tool.js';
import { usingTouch } from './touch-bar.js';

// Human-facing names keep the picker useful at a glance. Aliases stay out of
// the menu when the underlying type remains the stable placement value.
// The registry is the single source of truth for insertable components.
// Grouping is derived from the type name, so adding a symbol to symbolTypes
// automatically adds it to the appropriate menu section.
const INSERT_COMPONENT_TYPES = [...symbolTypeNames];

// Arrow-key highlight in the insert picker. It belongs to one query string, so
// typing or deleting a character returns the highlight to the best match.
let insertNav = { query: '', index: 0 };

function insertHighlightIndex(entries = insertMenuEntries()) {
  if (insertNav.query !== editor.insertQuery || !entries.length) return 0;
  return Math.min(insertNav.index, entries.length - 1);
}

/** Up/Down step through matches; Left/Right jump to the previous/next category. */
function moveInsertHighlight(key) {
  const groups = insertMenuGroups();
  const entries = groups.flatMap((group) => group.entries);
  if (!entries.length) return;
  let index = insertHighlightIndex(entries);
  if (key === 'ArrowDown') index = (index + 1) % entries.length;
  else if (key === 'ArrowUp') index = (index - 1 + entries.length) % entries.length;
  else {
    const starts = [];
    let offset = 0;
    for (const group of groups) { starts.push(offset); offset += group.entries.length; }
    const current = starts.findLastIndex((start) => start <= index);
    if (key === 'ArrowRight') index = starts[(current + 1) % starts.length];
    else if (index !== starts[current]) index = starts[current];
    else index = starts[(current - 1 + starts.length) % starts.length];
  }
  insertNav = { query: editor.insertQuery, index };
}

function selectInsertMatch() {
  const entries = insertMenuEntries();
  if (!entries.length) return false;
  return pickInsertType(entries[insertHighlightIndex(entries)]);
}

/** Arm the ghost for one picked entry.  Shared by Enter/Tab and menu clicks. */
function pickInsertType(type) {
  if (!type) return false;
  const startWorld = { ...editor.cursor };
  insertNav = { query: '', index: 0 };
  editor.pendingPlace = type === 'label'
    ? { kind: 'label', startWorld }
    : { kind: 'component', type, rotation: 0, mirrorX: null, mirrorY: null, startWorld };
  if (editor.altHeld && editor.pendingPlace.kind === 'component') setSymmetry(true);
  editor.insertQuery = '';
  return true;
}

/** Insert mode with `type` already picked: its ghost follows the cursor. The
 *  menu did not open for it, so Escape leaves insert mode and opens none. */
export function beginPlacing(type) {
  activatePlace();
  if (pickInsertType(type)) editor.pendingPlace.direct = true;
  render();
}

export function onInsertKey(key, shiftKey = false) {
  // With a ghost in hand, u and Shift+U undo and redo and keep placing it.
  if ((key === 'u' || key === 'U') && editor.pendingPlace) {
    if (key === 'u') undo();
    else redo();
    return;
  }
  // Arrow keys browse the picker; after a ghost exists they move the cursor and ghost.
  const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key];
  if (arrow && !editor.pendingPlace) {
    moveInsertHighlight(key);
    render();
    return;
  }
  if (arrow) {
    moveCursor(arrow[0], arrow[1]);
    render();
    return;
  }
  // With a ghost selected, r rotates CW and Shift+r mirrors horizontally.
  if (editor.pendingPlace && editor.pendingPlace.kind === 'component' && key === 'r' && !shiftKey) {
    transformPendingComponent('rotate');
    render();
    return;
  }
  if (editor.pendingPlace && editor.pendingPlace.kind === 'component' && (key === 'R' || shiftKey && key.toLowerCase() === 'r')) {
    transformPendingComponent('mirrorX');
    render();
    return;
  }

  // Escape peels one layer at a time: the mirror axis first, so a new one can
  // be started without losing the ghost, then the ghost, then insert mode. A
  // held symmetry axis (k) is not peeled: it stays until k releases it.
  if (editor.symmetry && key === 'Escape' && !symmetryAxis()) {
    clearSymmetry();
    logLine('symmetry axis cleared');
    render();
    return;
  }

  // p steps a port's kind when placing ports (port-tool.js).
  if (key === 'p' && cyclePortKind()) return;

  // A placement ghost is pending: Enter/click commits it; Esc drops it back to
  // the search picker so a different component can be typed, or ends insert
  // mode when the ghost did not come from the picker (beginPlacing).
  if (editor.pendingPlace) {
    if (key === 'Enter') {
      commit(() => placePending());
      render();
    } else if (key === 'Escape' || key === 'Backspace') {
      endPortSequence();
      if (key === 'Escape' && editor.pendingPlace.direct) {
        activateSelect();
        return;
      }
      editor.pendingPlace = null;
      clearSymmetry();
      editor.insertQuery = '';
      render();
    }
    return;
  }

  // Fuzzy search picker (no ghost): Enter or Tab selects the best match.
  if (key === 'Enter' || key === 'Tab') {
    if (selectInsertMatch()) render();
    return;
  }
  if (key === 'Escape') {
    editor.mode = 'normal';
    editor.insertQuery = '';
    insertNav = { query: '', index: 0 };
    render();
    return;
  }
  if (key === 'Backspace') {
    editor.insertQuery = editor.insertQuery.slice(0, -1);
    render();
    return;
  }
  if (key.length === 1) {
    editor.insertQuery += key;
    render();
  }
}

// A dropdown that lists each placable component. It shows in insert mode until a
// ghost is armed. It is anchored where insert mode opened rather than dragged
// along by the pointer, so the mouse can reach it: hovering highlights an
// entry and clicking arms it, exactly like the keyboard highlight and Enter.
let insertMenu = null;

let insertMenuAnchor = null; // world point the menu hangs from

let insertMenuShown = null; // what the list shows: { key, items, highlight }

let insertMenuParts = null; // { search, body }: the field and the list

let insertMenuTall = 0; // the menu's largest height: the filter does not move the field

// The types most recently placed, newest first. They are never part of a
// document, so reopening a file does not inherit someone else's shortcuts.
// The touch layout keeps them on the device: an app on a phone starts again
// often, and its list is long to scroll. Elsewhere they are session state.
const RECENT_KEY = 'mosfeteer.recentParts';
let insertRecentTypes = [];
let recentLoaded = false;

function recentTypes() {
  if (!recentLoaded && compactLayout()) {
    recentLoaded = true;
    try {
      const kept = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      if (Array.isArray(kept)) insertRecentTypes = [...new Set([...insertRecentTypes, ...kept])].slice(0, INSERT_RECENT_LIMIT);
    } catch { /* none kept */ }
  }
  return insertRecentTypes;
}

/** Record one committed placement at the head of the Recent group. */
export function rememberInsertType(type) {
  insertRecentTypes = withRecentType(recentTypes(), type, INSERT_RECENT_LIMIT);
  if (!compactLayout()) return;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(insertRecentTypes)); } catch { /* this session only */ }
}

// Each registered symbol type appears in the menu automatically; the list is
// fuzzy-filtered by the live `insertQuery` when typing.
function insertMenuEntries() {
  return insertMenuGroups().flatMap((group) => group.entries);
}

function insertMenuGroups() {
  const availableTypes = INSERT_COMPONENT_TYPES;
  const groups = symbolCategories(availableTypes).map(({ title, types }) => ({ title, entries: types }));
  groups.push({ title: 'Annotations', entries: ['solder', 'label'] });
  if (!editor.insertQuery) {
    const placeable = new Set(groups.flatMap((group) => group.entries));
    const recent = recentTypes().filter((type) => placeable.has(type));
    // The recents repeat their category entry rather than being moved out of
    // it, so the list below stays the complete, stable index it is browsed as.
    const listed = recent.length ? [{ title: 'Recent', entries: recent }, ...groups] : groups;
    return listed.filter((group) => group.entries.length);
  }
  for (const group of groups) {
    group.entries = group.entries
      .map((type) => [type, placementSearchScore(editor.insertQuery, type)])
      .filter(([, score]) => score >= 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([type]) => type);
  }
  const filtered = groups.filter((group) => group.entries.length);
  return filtered.sort((a, b) => (
    placementSearchScore(editor.insertQuery, b.entries[0]) - placementSearchScore(editor.insertQuery, a.entries[0])
  ));
}

const symbolPreviewCache = new Map();

/** Small cached drawing of a placeable type for the insert menu. */
export function symbolPreviewSvg(type) {
  if (symbolPreviewCache.has(type)) return symbolPreviewCache.get(type);
  let svg;
  if (type === 'label') {
    svg = '<svg viewBox="0 0 24 24"><path d="M5 5h14M12 5v14M8 19h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  } else if (type === 'block') {
    svg = '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="1" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  } else {
    try {
      const preview = new Circuit();
      preview.addComponent(type, { x: 0, y: 0, noLabel: true });
      const b = preview.bounds(6);
      svg = svgString(preview, { grid: false, terminals: false, junctions: false, background: false, themeInk: true })
        .replace(/viewBox="[^"]*"/, `viewBox="${b.x} ${b.y} ${b.w} ${b.h}" preserveAspectRatio="xMidYMid meet"`);
    } catch { svg = ''; }
  }
  symbolPreviewCache.set(type, svg);
  return svg;
}

export function updateInsertMenu() {
  // The picker only needs to be visible when insert mode has no ghost selected;
  // after a placement (component/label) is pending it can just be in the way.
  if (editor.mode !== 'insert' || editor.pendingPlace) {
    if (!insertMenu) return;
    const typing = insertMenu.contains(document.activeElement);
    insertMenu.remove();
    insertMenu = null;
    insertMenuShown = null;
    insertMenuParts = null;
    if (typing) canvasEl.focus({ preventScroll: true });
    return;
  }
  if (!insertMenu) {
    insertNav = { query: '', index: 0 };
    insertMenuAnchor = { ...editor.cursor };
    insertMenu = document.createElement('div');
    insertMenu.id = 'insert-menu';
    insertMenu.className = 'insert-menu';
    insertMenuParts = { search: insertSearchField(), body: document.createElement('div') };
    insertMenuParts.body.className = 'insert-menu-body';
    insertMenu.append(insertMenuParts.search, insertMenuParts.body);
    insertMenuTall = 0;
    document.body.appendChild(insertMenu);
  }
  const { search } = insertMenuParts;
  if (search.value !== editor.insertQuery) search.value = editor.insertQuery;
  // The list is built again only when its entries change. A repaint for a
  // different reason keeps the list and its scroll position.
  const groups = insertMenuGroups();
  const entries = groups.flatMap((group) => group.entries);
  const highlight = insertHighlightIndex(entries);
  const key = JSON.stringify([editor.insertQuery, groups.map((group) => [group.title, group.entries])]);
  if (insertMenuShown?.key !== key) buildInsertMenu(groups, entries, highlight, key);
  else if (insertMenuShown.highlight !== highlight) {
    highlightInsertItem(highlight);
    insertMenuShown.items[highlight]?.scrollIntoView({ block: 'nearest' });
  }
  placeInsertMenu();
}

/** Light one entry: the one that Enter picks. */
function highlightInsertItem(index) {
  insertMenuShown.highlight = index;
  for (const [i, el] of insertMenuShown.items.entries()) el.classList.toggle('active', i === index);
}

/** The field that filters the list. The drawing keeps the keyboard, and what
 *  is typed there shows here. A tap or a click in the field types into it,
 *  which is how a tablet shows its keyboard. */
function insertSearchField() {
  const input = document.createElement('input');
  input.name = 'insert-search';
  input.type = 'text';
  input.className = 'insert-menu-search';
  input.placeholder = 'Search parts…';
  input.setAttribute('aria-label', 'Filter parts');
  input.autocomplete = 'off';
  input.autocapitalize = 'off';
  input.spellcheck = false;
  input.enterKeyHint = 'done';
  input.addEventListener('input', () => {
    editor.insertQuery = input.value;
    render();
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing) return;
    const across = ev.key === 'ArrowLeft' || ev.key === 'ArrowRight';
    if (!['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(ev.key) && !(across && !input.value)) return;
    ev.preventDefault();
    ev.stopPropagation();
    onInsertKey(ev.key, ev.shiftKey);
  });
  return input;
}

function buildInsertMenu(groups, entries, highlight, key) {
  const { body } = insertMenuParts;
  body.textContent = '';
  if (!entries.length) {
    const none = document.createElement('div');
    none.className = 'insert-menu-none';
    none.textContent = 'no match';
    body.appendChild(none);
  }
  const items = [];
  const sections = [];
  insertMenuShown = { key, items, highlight };
  for (const group of groups) {
    const section = document.createElement('div');
    section.className = 'insert-menu-group';
    const heading = document.createElement('div');
    heading.className = 'insert-menu-category';
    heading.textContent = group.title;
    section.appendChild(heading);
    for (const type of group.entries) {
      const index = items.length;
      const item = document.createElement('div');
      item.className = `insert-menu-item${index === highlight ? ' active' : ''}`;
      const preview = document.createElement('span');
      preview.className = 'insert-menu-preview';
      preview.innerHTML = symbolPreviewSvg(type);
      const name = document.createElement('span');
      name.textContent = PLACEMENT_LABELS[type] || type;
      const hint = document.createElement('kbd');
      hint.textContent = 'Enter';
      item.append(preview, name, hint);
      // Hovering moves the same highlight the arrow keys move, in place: a
      // rebuild under the pointer can restart hover on each mouse move.
      item.addEventListener('mousemove', () => {
        // A tap sends a mouse move too: a finger does not move the highlight.
        if (usingTouch()) return;
        if (insertNav.query === editor.insertQuery && insertNav.index === index) return;
        insertNav = { query: editor.insertQuery, index };
        highlightInsertItem(index);
      });
      item.addEventListener('mousedown', (ev) => {
        ev.preventDefault(); // keep the canvas focused so keys still reach the editor
        if (!pickInsertType(type)) return;
        render();
      });
      items.push(item);
      section.appendChild(item);
    }
    body.appendChild(section);
    sections.push({ title: group.title, section });
  }
  buildCategoryRow(sections);
  insertMenu.style.display = 'block';
  // The body is one scrolling column, so most of the list is out of sight:
  // the highlight scrolls itself into view to stay reachable by keyboard.
  items[highlight]?.scrollIntoView({ block: 'nearest' });
}

/** The touch layout's row of categories: a tap goes to one in the list. The
 *  filter needs no categories. */
function buildCategoryRow(sections) {
  insertMenu.querySelector('.insert-menu-categories')?.remove();
  if (!compactLayout() || editor.insertQuery || sections.length < 2) return;
  const row = document.createElement('div');
  row.className = 'insert-menu-categories';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Categories');
  for (const { title, section } of sections) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = title;
    button.addEventListener('mousedown', (ev) => ev.preventDefault()); // the keys stay on the filter
    button.addEventListener('click', () => {
      // Offsets, not boxes on the screen: the card can still be on its way in.
      insertMenuParts.body.scrollTop = section.offsetTop - sections[0].section.offsetTop;
    });
    row.append(button);
  }
  insertMenuParts.search.after(row);
}

onVisibleSpan(() => {
  if (!insertMenu) return;
  insertMenuTall = 0;
  placeInsertMenu();
});

/** Put the menu at its anchor, inside the window. */
function placeInsertMenu() {
  const visible = visibleSpan();
  insertMenu.style.setProperty('--visible-h', `${visible.height}px`);
  // In the touch layout the menu is a sheet above the dock (style.css).
  if (compactLayout()) {
    insertMenu.style.left = '';
    insertMenu.style.top = '';
    return;
  }
  const p = worldToClient(insertMenuAnchor?.x ?? editor.cursor.x, insertMenuAnchor?.y ?? editor.cursor.y);
  const rect = insertMenu.getBoundingClientRect();
  let left = p.x + 14;
  insertMenuTall = Math.max(insertMenuTall, rect.height);
  let top = p.y - insertMenuTall / 2;
  if (left + rect.width > window.innerWidth - 8) left = p.x - rect.width - 14;
  left = Math.max(8, Math.min(left, window.innerWidth - rect.width - 8));
  top = Math.max(visible.top + 8, Math.min(visible.top + visible.height - insertMenuTall - 8, top));
  insertMenu.style.left = `${left}px`;
  insertMenu.style.top = `${top}px`;
}

// Dropping a pin-drag wire in empty space offers the parts that usually end a
// wire there. The chosen part is placed so one of its pins lands exactly on the
// drop point, turned so its body continues the wire, and wired in the same
// undo entry. Typing filters each placeable type.
const QUICK_ADD_DEFAULTS = ['ground', 'supply', 'input', 'output', 'port', 'resistor', 'capacitor', 'nmos', 'pmos', 'current_source'];

const QUICK_ADD_SPECIAL = {
  '@netlabel': { label: 'Net label', icon: 'tag', words: ['net', 'label', 'name'] },
  '@open': { label: 'Leave an open end', icon: 'wire', words: ['open', 'end', 'wire', 'leave'] },
  '@box': { label: 'Box', icon: 'rectangle', words: ['box', 'rectangle', 'square'], shape: null },
  '@circle': { label: 'Circle', icon: 'circle', words: ['circle', 'ellipse', 'round'], shape: 'circle' },
};

const specialScore = (query, key) => Math.max(...[QUICK_ADD_SPECIAL[key].label, ...QUICK_ADD_SPECIAL[key].words].map((word) => fuzzyScore(query, word)));

function quickAddEntries(query) {
  const swap = editor.quickAdd?.swap;
  if (swap) {
    if (!query) return swap.candidates;
    return swap.candidates
      .map((type, order) => [type, QUICK_ADD_SPECIAL[type] ? specialScore(query, type) : placementSearchScore(query, type), order])
      .filter(([, score]) => score >= 0)
      .sort((a, b) => b[1] - a[1] || a[2] - b[2])
      .map(([type]) => type);
  }
  const specials = editor.quickAdd?.fromWire ? Object.keys(QUICK_ADD_SPECIAL) : [];
  if (!query) return [...QUICK_ADD_DEFAULTS.filter((type) => symbolTypeNames.includes(type)), ...specials];
  const scored = INSERT_COMPONENT_TYPES
    .filter((type) => type !== 'solder')
    .map((type) => [type, placementSearchScore(query, type)])
    .filter(([, score]) => score >= 0);
  for (const key of specials) {
    const score = specialScore(query, key);
    if (score >= 0) scored.push([key, score]);
  }
  return scored.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10).map(([type]) => type);
}

export function openQuickAdd({ clientX, clientY, point, fromWire = false, swap = null, query = '' }) {
  closeQuickAdd({ cancel: false });
  const el = document.createElement('div');
  el.className = 'quick-add glass';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', swap?.shapes ? 'Change the shape' : swap ? 'Change the part type' : 'Add a part at the wire end');
  const input = document.createElement('input');
  input.name = 'quick-add';
  input.type = 'text';
  input.className = 'quick-add-input';
  input.value = query;
  input.placeholder = swap ? `${swap.refs.length > 1 ? `${swap.refs.length} ${swap.shapes ? 'shapes' : 'parts'}` : swap.refs[0]} becomes…` : 'Add part…';
  input.setAttribute('aria-label', 'Filter parts');
  input.autocomplete = 'off';
  input.spellcheck = false;
  const list = document.createElement('div');
  list.className = 'quick-add-list';
  list.setAttribute('role', 'listbox');
  el.append(input, list);
  document.body.appendChild(el);
  editor.quickAdd = { point, fromWire, swap, query, index: 0, el, input, list };
  renderQuickAdd();
  const rect = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(clientX + 12, window.innerWidth - rect.width - 8));
  const top = Math.max(8, Math.min(clientY - 18, window.innerHeight - rect.height - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  input.addEventListener('input', () => {
    editor.quickAdd.query = input.value.trim();
    editor.quickAdd.index = 0;
    renderQuickAdd();
  });
  input.addEventListener('keydown', (ev) => {
    const entries = quickAddEntries(editor.quickAdd.query);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const step = ev.key === 'ArrowDown' ? 1 : -1;
      editor.quickAdd.index = (editor.quickAdd.index + step + entries.length) % Math.max(1, entries.length);
      renderQuickAdd();
    } else if (ev.key === 'Enter' || ev.key === 'Tab') {
      ev.preventDefault();
      if (entries[editor.quickAdd.index]) pickQuickAdd(entries[editor.quickAdd.index]);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      closeQuickAdd();
    }
  });
  // A finger picks from the list; a tap in the field opens the keyboard.
  if (!usingTouch()) input.focus();
}

function renderQuickAdd() {
  if (!editor.quickAdd) return;
  const entries = quickAddEntries(editor.quickAdd.query);
  editor.quickAdd.index = Math.min(editor.quickAdd.index, Math.max(0, entries.length - 1));
  editor.quickAdd.list.replaceChildren();
  if (!entries.length) {
    const none = document.createElement('div');
    none.className = 'quick-add-none';
    none.textContent = 'no match';
    editor.quickAdd.list.appendChild(none);
  }
  entries.forEach((type, index) => {
    const item = document.createElement('div');
    item.className = `quick-add-item${index === editor.quickAdd.index ? ' active' : ''}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === editor.quickAdd.index));
    const preview = document.createElement('span');
    preview.className = 'quick-add-preview';
    const special = QUICK_ADD_SPECIAL[type];
    preview.innerHTML = special
      ? `<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[special.icon]}</svg>`
      : symbolPreviewSvg(type);
    const name = document.createElement('span');
    name.textContent = special ? special.label : (PLACEMENT_LABELS[type] || type);
    item.append(preview, name);
    item.addEventListener('mousemove', () => {
      if (usingTouch() || editor.quickAdd.index === index) return;
      editor.quickAdd.index = index;
      for (const [i, el] of [...editor.quickAdd.list.children].entries()) el.classList.toggle('active', i === index);
    });
    item.addEventListener('mousedown', (ev) => {
      ev.preventDefault();
      pickQuickAdd(type);
    });
    editor.quickAdd.list.appendChild(item);
  });
  editor.quickAdd.list.children[editor.quickAdd.index]?.scrollIntoView?.({ block: 'nearest' });
}

export function closeQuickAdd({ cancel = true } = {}) {
  if (!editor.quickAdd) return;
  editor.quickAdd.el.remove();
  editor.quickAdd = null;
  if (cancel) {
    endGestureWire();
    render();
  }
  canvasEl.focus({ preventScroll: true });
}

function pickQuickAdd(type) {
  if (!editor.quickAdd) return;
  const { point, fromWire, swap } = editor.quickAdd;
  closeQuickAdd({ cancel: false });
  if (swap?.shapes) {
    setBoxShapes(swap.refs, QUICK_ADD_SPECIAL[type].shape);
    return;
  }
  if (swap) {
    swapParts(swap.refs, type);
    return;
  }
  placeAtWireEnd(type, point, { fromWire });
}

/** Put a part, a net label ('@netlabel'), or an open end ('@open') at `point`,
 *  where the wire on its way ends. */
export function placeAtWireEnd(type, point, { fromWire = true } = {}) {
  editor.cursor = { ...point };
  if (type === '@open' || type === '@netlabel') {
    const pin = editor.wire?.source?.refdes ? { comp: editor.wire.source.refdes, term: editor.wire.source.term } : null;
    if (editor.wire?.source) commitWireAtCursor();
    endGestureWire();
    // A label on a pin's straight stub sits like a Space stub's, beside the pin.
    if (type === '@netlabel') placeNetLabelAt(point, pin ? stubLabelPlacement(editor.circuit, pin, point) : null);
    render();
    return;
  }
  const def = getSymbol(type);
  const direction = fromWire && editor.wire?.source ? arrivalDirection(draftRoutePath(editor.wire, point)) : null;
  const sourceComp = fromWire && editor.wire?.source?.refdes ? editor.circuit.components.get(editor.wire.source.refdes) : null;
  const source = sourceComp ? { ...sourceComp.transform, defaultMirrorX: !!sourceComp.def?.defaultMirrorX, defaultMirrorY: !!sourceComp.def?.defaultMirrorY } : null;
  const placement = quickAddPlacement(def, point, direction, source);
  const before = snapshot();
  try {
    if (!fromWire) refuseStacked(type, [placement]);
    const comp = editor.circuit.addComponent(type, {
      x: placement.x, y: placement.y, rotation: placement.rotation,
      mirrorX: placement.mirrorX, mirrorY: placement.mirrorY, noLabel: false,
    });
    markModelChanged();
    const wired = fromWire && editor.wire?.source && placement.terminal
      && connectWireToTerminal({ refdes: comp.refdes, term: placement.terminal, x: point.x, y: point.y }, before);
    if (!wired) {
      editor.circuit.connectCoincident(comp.refdes);
      recordHistoryEntry(before);
    }
    rememberInsertType(type);
    logLine(`placed ${comp.refdes} (${type}) at the wire end`);
  } catch (err) {
    applyJson(before);
    logLine(`Cannot add ${PLACEMENT_LABELS[type] || type}: ${err.message || err}`, 'error');
  }
  endGestureWire();
  render();
}

/**
 * Change the type of parts in place (z): a picker of the types each can
 * become, the complementary part first. Each listed part that shares a
 * terminal with the chosen type swaps, as one undo entry.
 */
export function openSwapPicker(components) {
  const primary = components[0];
  const candidates = primary ? swapCandidates(primary.type) : [];
  if (!candidates.length) {
    hintLine(primary ? `${primary.refdes} (${PLACEMENT_LABELS[primary.type] || primary.type}) has no other type to swap to` : 'z changes a part\'s type: select one, or point at it');
    return false;
  }
  const origin = { x: primary.transform.x, y: primary.transform.y };
  const p = worldToClient(origin.x, origin.y);
  openQuickAdd({ clientX: p.x, clientY: p.y, point: origin, swap: { refs: components.map((c) => c.refdes), candidates } });
  return true;
}

/**
 * Draw plain boxes as boxes or circles (z): a picker of the two shapes, the
 * other shape first. The change is one undo entry.
 */
export function openShapeSwapPicker(boxes) {
  const primary = boxes[0];
  const candidates = primary?.shape === 'circle' ? ['@box', '@circle'] : ['@circle', '@box'];
  const shown = boxes.length > 1 ? candidates : candidates.slice(0, 1);
  const origin = { x: Math.min(primary.anchor.x, primary.end.x), y: Math.min(primary.anchor.y, primary.end.y) };
  const p = worldToClient(origin.x, origin.y);
  openQuickAdd({ clientX: p.x, clientY: p.y, point: origin, swap: { refs: boxes.map((box) => box.id), candidates: shown, shapes: true } });
  return true;
}

/** Draw each box in `ids` as `shape` (null for a box, 'circle'). */
function setBoxShapes(ids, shape) {
  const boxes = ids.map((id) => editor.circuit.labels.get(id)).filter(Boolean);
  const changed = commit(() => boxes.reduce((any, box) => editor.circuit.setBoxShape(box, shape) || any, false));
  logLine(changed ? boxes.length > 1 ? `${boxes.length} shapes drawn as ${shape ? 'circles' : 'boxes'}` : `${boxes[0].id} drawn as ${shape ? 'a circle' : 'a box'}` : 'no change', 'status');
  render();
}

/** Swap each part in `refs` that can become `type`; returns the new refs. */
export function swapParts(refs, type) {
  const before = snapshot();
  const swapped = [];
  const skipped = [];
  try {
    for (const refdes of refs) {
      const component = editor.circuit.components.get(refdes);
      if (!component || component.type === type || !swapTerminalMap(component.type, type).size || !swapCandidates(component.type).includes(type)) {
        skipped.push(refdes);
        continue;
      }
      swapped.push([refdes, swapComponentType(editor.circuit, refdes, type).refdes]);
    }
  } catch (err) {
    applyJson(before);
    logLine(`Cannot swap to ${PLACEMENT_LABELS[type] || type}: ${err.message || err}`, 'error');
    render();
    return null;
  }
  if (!swapped.length) {
    logLine(`No selected part can change to ${PLACEMENT_LABELS[type] || type}.`, 'error');
    return null;
  }
  recordHistoryEntry(before);
  markModelChanged();
  const renamed = new Map(swapped);
  const selection = refs.map((refdes) => renamed.get(refdes) || refdes).filter((refdes) => editor.circuit.components.has(refdes));
  setSelection(selection);
  const names = swapped.map(([from, to]) => (from === to ? from : `${from} → ${to}`)).join(', ');
  logLine(`${names}: now ${PLACEMENT_LABELS[type] || type}${skipped.length ? ` (skipped ${skipped.join(', ')})` : ''}`);
  render();
  return swapped.map(([, to]) => to);
}
