/**
 * Floating windows: the beats, the timing diagram editor, the small-signal
 * analysis, and reference windows float over the drawing, where the side
 * panel docks beside it. Each is a `.floating-window` in the canvas pane with
 * one title bar: the title to drag it by, then a dock button and a close ×
 * at the right. A window stays where it was put (per window, in this
 * browser), inside the pane and clear of the tool rail -- or, docked, in
 * the side panel as one of its sections.
 */

import { watchScrollEdges } from './scroll-edges.js';
import { reducedMotion } from './motion.js';
import { EASE_OUT, cssEase } from './easing.js';
import { compactLandscape, compactLayout, onCompactLayoutChange } from './compact-layout.js';

const PLACE_KEY = (key) => `mosfeteer.window.${key}`;
const MARGIN = 8;


/** Where a window of `size` ({ w, h }) goes in a pane of `pane` ({ w, h }):
 *  `stored` ({ x, y }) when there is one, else `place`'s default, clamped so
 *  the whole window stays in the pane (or its top-left, when it cannot) and
 *  off `avoid` ({ x, y, w, h }, the tool rail): beside it when the window
 *  is level with it -- or, with no room beside it, below it. */
export function floatingWindowPosition(pane, size, stored, place, avoid = null) {
  const at = stored && Number.isFinite(stored.x) && Number.isFinite(stored.y) ? stored : place(pane, size);
  const clampX = (x, left = MARGIN) => Math.min(Math.max(left, x), Math.max(left, pane.w - size.w - MARGIN));
  const clampY = (y, top = MARGIN) => Math.min(Math.max(top, y), Math.max(top, pane.h - size.h - MARGIN));
  let x = clampX(at.x);
  let y = clampY(at.y);
  if (avoid) {
    const right = avoid.x + avoid.w + MARGIN;
    const bottom = avoid.y + avoid.h + MARGIN;
    const level = y < bottom && y + size.h > avoid.y - MARGIN;
    if (level && x < right) {
      // Beside the rail when the window fits there, else under it.
      if (pane.w - right - MARGIN >= size.w || pane.h - bottom - MARGIN < size.h) x = clampX(x, right);
      else y = clampY(bottom, bottom);
    }
  }
  return { x: Math.round(x), y: Math.round(y) };
}

/** The area two rectangles ({ x, y, w, h }) share. */
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/** Where a window of `size` opening at `at` goes so that it covers none of
 *  the windows already open (`others`, rects): `at` when it is clear, else
 *  beside the window it can cover (left of it, then right of it), else a
 *  step down and left at a time; with no clear place, the least covered.
 *  Each candidate stays in `pane`. */
export function clearOfOthers(pane, size, at, others) {
  const fits = (p) => p.x >= MARGIN && p.y >= MARGIN && p.x + size.w <= pane.w - MARGIN && p.y + size.h <= pane.h - MARGIN;
  const covered = (p) => others.reduce((sum, other) => sum + overlap({ ...p, ...size }, other), 0);
  if (!covered(at)) return at;
  const candidates = [];
  for (const other of others) {
    if (!overlap({ ...at, ...size }, other)) continue;
    candidates.push({ x: other.x - size.w - MARGIN, y: at.y }, { x: other.x + other.w + MARGIN, y: at.y });
  }
  for (let step = 1; step <= 8; step += 1) candidates.push({ x: at.x - step * CASCADE, y: at.y + step * CASCADE });
  const inside = candidates.filter(fits);
  const clear = inside.find((p) => !covered(p));
  if (clear) return clear;
  return inside.reduce((best, p) => (covered(p) < covered(best) ? p : best), at);
}

/** In the touch layout a window is a sheet above the dock, at one of these
 *  heights: its title bar, half of the pane, or all of it. */
const SHEET_DETENTS = ['peek', 'half', 'full'];
/** A drag on a sheet's title bar shorter than this is a tap, in px. */
const SHEET_TAP = 6;
/** How long after a drag from a button its click is not a press, in ms. */
const SHEET_CLICK_MS = 400;

/** The room between floating cards in the touch layout (style.css
 *  `--float-gap`), in px. */
function floatGap() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--float-gap')) || 0;
}

/** The windows in the order that they came to the front, the last one front. */
const raisedOrder = [];

/** In the touch layout one sheet shows: the window at the front, else the
 *  last one raised that is still open. The root's `--compact-sheet` holds its
 *  height, and the selection bar sits above it. */
export function syncSheets() {
  const root = document.documentElement;
  const windows = [...document.querySelectorAll('.canvas-pane > .floating-window')];
  const open = windows.filter((el) => !el.hidden);
  const front = compactLayout()
    ? open.find((el) => el.classList.contains('front')) || raisedOrder.findLast((el) => open.includes(el)) || open.at(-1)
    : null;
  for (const el of windows) el.toggleAttribute('data-sheet-front', el === front);
  const tabs = syncSheetTabs(front ? open : [], front);
  // The tabs keep their room above a sheet of full height (style.css).
  if (tabs) root.style.setProperty('--sheet-tabs-room', `${tabs.offsetHeight}px`);
  else root.style.removeProperty('--sheet-tabs-room');
  // On its side the panel is beside the selection bar, not under it.
  // It holds the gap above the sheet too: the selection bar floats clear of it.
  if (front && !compactLandscape()) root.style.setProperty('--compact-sheet', `${front.offsetHeight + (tabs?.offsetHeight || 0) + floatGap()}px`);
  else root.style.removeProperty('--compact-sheet');
  if (front && compactLandscape()) root.style.setProperty('--compact-side', `${front.offsetWidth}px`);
  else root.style.removeProperty('--compact-side');
  const room = `${root.style.getPropertyValue('--compact-sheet')} ${root.style.getPropertyValue('--compact-side')}`;
  if (room !== sheetRoom) {
    sheetRoom = room;
    for (const listener of sheetRoomListeners) listener();
  }
}

// The room that the sheet takes, and what runs when it changes.
let sheetRoom = ' ';
const sheetRoomListeners = [];

/** Call `listener` when the sheet of the touch layout opens, closes, or
 *  changes its height. */
export const onSheetRoomChange = (listener) => { sheetRoomListeners.push(listener); };

/** The function that brings each window to the front. */
let windowSerial = 0;
const raisers = new WeakMap();

/** Bring an open window to the front of the others, as a tap on its tab does.
 *  A command that shows a window calls it when the window is open already. */
export const bringToFront = (el) => raisers.get(el)?.();

/** In the touch layout an open window can be behind the sheet that shows.
 *  Its button then brings it to the front, and closes it only from there.
 *  Returns whether it did. */
export function broughtFromBehind(el) {
  if (!compactLayout() || !el || el.hidden || el.hasAttribute('data-sheet-front')) return false;
  bringToFront(el);
  return true;
}

/** A window's name for its tab: its title, else its label. */
const windowName = (el) => el.querySelector('.floating-window-title')?.textContent.trim() || el.getAttribute('aria-label') || 'Window';

/** Scroll the row sideways as far as `tab` needs to show in full. */
export function showInRow(row, tab) {
  if (!tab) return;
  const view = row.getBoundingClientRect();
  const box = tab.getBoundingClientRect();
  row.scrollLeft += Math.min(0, box.left - view.left) + Math.max(0, box.right - view.right);
}

/** With more than one sheet open, a row of tabs above the sheet names each
 *  one: a tap on a tab brings its window to the front. Returns the row when
 *  it shows. */
function syncSheetTabs(open, front) {
  let row = document.getElementById('sheet-tabs');
  if (open.length < 2) {
    if (row) row.hidden = true;
    return null;
  }
  if (!row) {
    row = document.createElement('div');
    row.id = 'sheet-tabs';
    row.className = 'sheet-tabs';
    row.setAttribute('role', 'tablist');
    row.setAttribute('aria-label', 'Open windows');
    row.addEventListener('click', (ev) => {
      const tab = ev.target.closest('[data-window]');
      const el = tab && document.getElementById(tab.dataset.window);
      if (el) bringToFront(el);
    });
  }
  if (row.parentElement !== front.parentElement) front.parentElement.append(row);
  row.hidden = false;
  // A tab stays the same element until its window closes: a tap that
  // lands on it ends on it.
  const tabs = new Map([...row.children].map((tab) => [tab.dataset.window, tab]));
  const wanted = open.map((el) => {
    el.id ||= `floating-window-${++windowSerial}`;
    let tab = tabs.get(el.id);
    if (!tab) {
      tab = document.createElement('button');
      tab.type = 'button';
      tab.setAttribute('role', 'tab');
      tab.dataset.window = el.id;
    }
    tab.setAttribute('aria-selected', String(el === front));
    if (tab.textContent !== windowName(el)) tab.textContent = windowName(el);
    return tab;
  });
  if (wanted.some((tab, i) => row.children[i] !== tab) || row.children.length !== wanted.length) row.replaceChildren(...wanted);
  // Only for a new front window or width: the user can scroll the row too.
  const shown = `${front.id} ${row.clientWidth}`;
  if (row.dataset.shown !== shown) {
    row.dataset.shown = shown;
    showInRow(row, wanted[open.indexOf(front)]);
  }
  return row;
}

/** Each cascaded window steps this far down and left of the one before. */
const CASCADE = 32;

/** Default placements. */
export const PLACE = Object.freeze({
  topRight: (pane, size) => ({ x: pane.w - size.w - MARGIN, y: MARGIN }),
  topCenter: (pane, size) => ({ x: (pane.w - size.w) / 2, y: 56 }),
  bottomLeft: (pane, size) => ({ x: MARGIN, y: pane.h - size.h - 12 }),
  bottomCenter: (pane, size) => ({ x: (pane.w - size.w) / 2, y: pane.h - size.h - 12 }),
});

function readPlace(key) {
  try {
    const value = JSON.parse(localStorage.getItem(PLACE_KEY(key)) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch { return null; }
}

function writePlace(key, value) {
  try { localStorage.setItem(PLACE_KEY(key), JSON.stringify(value)); } catch { /* per-session only */ }
}

/** A docked window's title bar dragged this far pulls it out to float. */
const UNDOCK_DRAG = 8;

function iconSvg(paths) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('button-icon');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = paths;
  return svg;
}

// A window into the panel's column, or out of it.
const DOCK_ICON = '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M14.5 4.5v15"/><path d="M15 8h4M15 11h4" stroke-width="1.2"/>';

/**
 * Make `el` a floating window. `onClose` runs for its ×; `place` gives its
 * default position; `resizable` keeps the size the user drags an edge or a corner to.
 * Each window can also dock: its dock button puts it in the side panel as a section, full width and sharing
 * the column's height; the button again, or dragging its title bar out,
 * floats it where it was. A click on a docked window's title bar folds it
 * to that bar. Where a window is, docked or not, is kept per window in this
 * browser. `toggleKey` (with Shift: 'S' for Shift+S) is the key that opens
 * and closes it, which closes it from inside it too, where the drawing's
 * keys do not reach (not when typing in a field). `help` is the id of the
 * window's guide in Learn (guides.js), or a function giving it (a window
 * whose guide follows its mode): its ? button, before the dock button,
 * opens that guide. A `short` window is only as high as what it
 * holds, also as a sheet: the user sets its width alone. `sheetMin` is the least height of its half sheet, in px,
 * for a small screen where half of the pane is too low. Returns { place() }, to call after showing it (it also comes to
 * the front, popping into place), and dispose(), for a window that is removed rather than hidden.
 */
export function floatingWindow(el, { key, onClose, place = PLACE.topRight, resizable = true, toggleKey = null, help = null, typeInto = null, short = false, sheetMin = 0 }) {
  const pane = el.closest('.canvas-pane') || el.parentElement;
  const panel = document.getElementById('side-panel');
  const header = el.querySelector('.floating-window-header');
  const closeButton = el.querySelector('.floating-window-close');
  closeButton?.addEventListener('click', () => onClose?.());
  let stored = readPlace(key);
  const sizeFromStore = () => {
    if (resizable && stored?.w && stored?.h) {
      el.style.width = `${stored.w}px`;
      if (!short) el.style.height = `${stored.h}px`;
    }
  };
  sizeFromStore();

  const docked = () => el.classList.contains('docked');
  // The touch bar, when it shows, has the bottom of the pane to itself.
  const touchBar = document.getElementById('touch-bar');
  const paneSize = () => ({ w: pane.clientWidth, h: pane.clientHeight - (touchBar?.offsetHeight ? touchBar.offsetHeight + MARGIN : 0) });
  // Windows keep clear of the tool rail on the pane's left -- the rail
  // itself, not the paper under it: never placed or dragged over it.
  const rail = pane.querySelector('.mode-toolbar:not(.touch-bar)');
  const railRect = () => (rail && rail.offsetWidth
    ? { x: rail.offsetLeft, y: rail.offsetTop, w: rail.offsetWidth, h: rail.offsetHeight }
    : null);
  // Where it opened this time, clear of the windows already open, when it
  // has no place of its own (not remembered: it opens there again only if
  // the others are still there).
  let opened = null;
  const placed = () => Number.isFinite(stored?.x) && Number.isFinite(stored?.y);
  // In the touch layout: a sheet's height for each detent, from the pane.
  const sheetHeights = () => {
    // On its side a sheet is a panel at the right, as high as the pane.
    // A sheet floats above the dock, clear of it and of the top by a gap.
    const dockTop = compactLandscape() || !rail ? pane.getBoundingClientRect().bottom : rail.getBoundingClientRect().top;
    const room = dockTop - pane.getBoundingClientRect().top - 2 * floatGap();
    const peek = (header?.offsetHeight || 40) + 2;
    const full = Math.max(peek, room - MARGIN);
    return { peek, half: Math.min(full, Math.max(peek, sheetMin, Math.round(room / 2))), full };
  };
  const detent = () => (SHEET_DETENTS.includes(stored?.detent) ? stored.detent : 'half');
  const applySheet = () => {
    for (const prop of ['left', 'top', 'width', 'maxWidth', 'maxHeight']) el.style[prop] = '';
    el.dataset.detent = detent();
    const height = sheetHeights()[detent()];
    el.style.height = '';
    const natural = short && detent() !== 'peek' ? el.offsetHeight || height : height;
    el.style.height = `${Math.min(height, natural)}px`;
    syncSheets();
  };
  const apply = () => {
    if (el.hidden || docked()) return;
    if (compactLayout()) {
      // A drag on the title bar sets the height until it ends.
      if (!el.classList.contains('dragging')) applySheet();
      return;
    }
    const room = `${Math.max(0, paneSize().w - 2 * MARGIN)}px`;
    if (el.style.maxWidth !== room) el.style.maxWidth = room;
    // Above the touch bar, a window that is too tall gets shorter.
    if (el.style.maxHeight) el.style.maxHeight = '';
    const tallest = paneSize().h - 2 * MARGIN;
    if (touchBar?.offsetHeight && el.offsetHeight > tallest) el.style.maxHeight = `${Math.max(0, tallest)}px`;
    const size = { w: el.offsetWidth, h: el.offsetHeight };
    const at = floatingWindowPosition(paneSize(), size, placed() ? stored : opened, place, railRect());
    el.style.left = `${at.x}px`;
    el.style.top = `${at.y}px`;
  };

  // ----- docking -----
  const dockButton = document.createElement('button');
  dockButton.type = 'button';
  dockButton.className = 'floating-window-dock';
  dockButton.append(iconSvg(DOCK_ICON));
  if (closeButton) header?.insertBefore(dockButton, closeButton);
  else header?.append(dockButton);
  if (help && header) {
    const helpButton = document.createElement('button');
    helpButton.type = 'button';
    helpButton.className = 'floating-window-help';
    helpButton.textContent = '?';
    helpButton.title = 'Help';
    helpButton.setAttribute('aria-label', 'Help');
    helpButton.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = typeof help === 'function' ? help() : help;
      if (id) el.dispatchEvent(new CustomEvent('guide-request', { bubbles: true, detail: { id } }));
    });
    header.insertBefore(helpButton, dockButton);
  }
  const syncDockButton = () => {
    const on = docked();
    dockButton.setAttribute('aria-pressed', String(on));
    dockButton.setAttribute('aria-label', on ? 'Float over the drawing' : 'Dock in the side panel');
    dockButton.title = on ? 'Float this window over the drawing again (or drag its title bar out)' : 'Dock this window in the side panel';
    header?.setAttribute('aria-expanded', String(!el.classList.contains('folded')));
  };
  // A docked window's height, when its top edge was dragged: a fixed share
  // of the column, the rest of which the panel's sections share.
  const dockHeight = () => {
    const h = docked() && !el.classList.contains('folded') ? stored?.dockH : null;
    if (h) {
      el.style.setProperty('--dock-height', `${h}px`);
      el.dataset.dockSized = '';
    } else {
      el.style.removeProperty('--dock-height');
      delete el.dataset.dockSized;
    }
  };
  const resizer = document.createElement('div');
  resizer.className = 'floating-window-dock-resizer';
  resizer.setAttribute('role', 'separator');
  resizer.setAttribute('aria-orientation', 'horizontal');
  resizer.title = 'Resize';
  el.prepend(resizer);
  resizer.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || !docked()) return;
    ev.preventDefault();
    resizer.setPointerCapture(ev.pointerId);
    const start = { y: ev.clientY, h: el.offsetHeight };
    // It grows by what the column's other sections can still give up.
    const spare = [...panel.children].reduce((sum, child) => {
      if (child === el || !child.offsetHeight) return sum;
      const style = getComputedStyle(child);
      if (style.position === 'absolute' || Number(style.flexShrink) === 0) return sum;
      return sum + Math.max(0, child.offsetHeight - (parseFloat(style.minHeight) || 0));
    }, 0);
    const max = start.h + spare;
    panel.classList.add('resizing');
    let frame = 0;
    let lastY = start.y;
    const step = () => {
      frame = 0;
      stored = { ...stored, dockH: Math.round(Math.min(max, Math.max(96, start.h - (lastY - start.y)))) };
      dockHeight();
    };
    const move = (e) => {
      lastY = e.clientY;
      if (!frame) frame = requestAnimationFrame(step);
    };
    const end = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        step();
      }
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', end);
      resizer.removeEventListener('pointercancel', end);
      panel.classList.remove('resizing');
      writePlace(key, stored);
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', end);
    resizer.addEventListener('pointercancel', end);
  });
  resizer.addEventListener('dblclick', () => {
    stored = { ...stored, dockH: undefined };
    writePlace(key, stored);
    dockHeight();
  });

  // A window docks only by its dock button. `remember` is false when a
  // window goes back to the dock that it had.
  const setDocked = (on, { remember = true } = {}) => {
    if (!panel || on === docked()) return;
    if (on) {
      el.classList.add('docked');
      el.classList.toggle('folded', !!stored?.folded);
      for (const prop of ['left', 'top', 'width', 'height', 'maxWidth', 'maxHeight']) el.style[prop] = '';
      panel.appendChild(el);
    } else {
      el.classList.remove('docked', 'folded');
      pane.appendChild(el);
      sizeFromStore();
    }
    dockHeight();
    stored = { ...stored, docked: on || undefined };
    if (remember) writePlace(key, stored);
    syncDockButton();
    // The side panel shows what is docked in it (not when restoring a dock).
    if (remember) el.dispatchEvent(new CustomEvent('floating-window-dock', { bubbles: true, detail: { docked: on } }));
    apply();
  };
  dockButton.addEventListener('click', () => setDocked(!docked()));
  const setFolded = (on) => {
    el.classList.toggle('folded', on);
    stored = { ...stored, folded: on || undefined };
    dockHeight();
    writePlace(key, stored);
    syncDockButton();
  };

  // Pressed, a window takes the keyboard, and its title bar shows it: what
  // was pressed when that takes focus, else the window itself -- which
  // keeps keys from the drawing until the drawing is pressed. Escape with
  // the keyboard anywhere in it but a text field closes the window, unless
  // what has the focus took the key (a pick let go, a find bar closed);
  // Escape on the drawing never does.
  if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
  el.addEventListener('pointerdown', (ev) => {
    const own = ev.target.closest('button, input, select, textarea, a, [tabindex], [contenteditable]');
    if ((!own || own === el) && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, true);
  const typing = (target) => !!target.closest('textarea, select, [contenteditable="true"]')
    || (target.tagName === 'INPUT' && !['button', 'checkbox', 'radio', 'range', 'submit'].includes(target.type));
  el.addEventListener('keydown', (ev) => {
    // A window made for typing (`typeInto`: the calculator's line, empty
    // notes) holding the keyboard itself passes a typed character to its
    // field, which takes it.
    if (typeInto && ev.target === el && ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.defaultPrevented) {
      typeInto()?.focus({ preventScroll: true });
      return;
    }
    if (!closeButton || ev.defaultPrevented) return;
    const escape = ev.key === 'Escape' && !typing(ev.target);
    const toggle = toggleKey && ev.key === toggleKey && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !typing(ev.target);
    if (!escape && !toggle) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeButton.click();
    pane.querySelector('#canvas')?.focus({ preventScroll: true });
  });

  // The window last opened or pressed comes to the front of the others.
  const raise = () => {
    const at = raisedOrder.indexOf(el);
    if (at >= 0) raisedOrder.splice(at, 1);
    raisedOrder.push(el);
    if (el.classList.contains('front')) return;
    for (const other of document.querySelectorAll('.floating-window.front')) other.classList.remove('front');
    el.classList.add('front');
    syncSheets();
  };
  raisers.set(el, raise);
  el.addEventListener('pointerdown', raise, true);

  // In the touch layout the title bar sets the sheet's height: a drag takes
  // it to the nearest detent, and a tap folds it to its title bar or opens it.
  const setDetent = (next) => {
    stored = { ...stored, detent: next };
    writePlace(key, stored);
    applySheet();
  };
  // The touch is the sheet's alone. A fling from it eats the next tap.
  header?.addEventListener('touchstart', (ev) => {
    if (compactLayout() && !docked() && ev.cancelable && !ev.target.closest('button, input, select, textarea, a')) ev.preventDefault();
  }, { passive: false });
  header?.addEventListener('pointerdown', (ev) => {
    if (!compactLayout() || docked() || ev.button !== 0 || ev.target.closest('input, select, textarea')) return;
    // A button in the title bar (a picker, Close) keeps its tap; a drag
    // that starts on it sets the height.
    const button = ev.target.closest('button, a');
    if (!button) {
      ev.preventDefault();
      header.setPointerCapture(ev.pointerId);
    }
    ev.stopImmediatePropagation();
    const start = { y: ev.clientY, h: el.offsetHeight };
    const heights = sheetHeights();
    let moved = false;
    const swallow = (c) => {
      c.stopPropagation();
      c.preventDefault();
      window.removeEventListener('click', swallow, true);
    };
    const move = (e) => {
      // A panel at the right has no height to drag: a tap folds it.
      if (compactLandscape()) return;
      if (!moved && Math.abs(e.clientY - start.y) < SHEET_TAP) return;
      if (!moved && button) {
        header.setPointerCapture(e.pointerId);
        // The drag is not a press of the button.
        window.addEventListener('click', swallow, true);
      }
      moved = true;
      el.classList.add('dragging');
      el.style.height = `${Math.min(heights.full, Math.max(heights.peek, start.h - (e.clientY - start.y)))}px`;
    };
    const end = (e) => {
      header.removeEventListener('pointermove', move);
      header.removeEventListener('pointerup', end);
      header.removeEventListener('pointercancel', end);
      el.classList.remove('dragging');
      // The click of the drag comes soon after its pointerup, or not at all.
      if (moved && button) setTimeout(() => window.removeEventListener('click', swallow, true), SHEET_CLICK_MS);
      if (!moved) {
        if (e.type === 'pointerup' && !button) setDetent(detent() === 'peek' ? (stored?.opened || 'half') : 'peek');
        return;
      }
      const h = el.offsetHeight;
      const next = SHEET_DETENTS.reduce((best, name) => (Math.abs(heights[name] - h) < Math.abs(heights[best] - h) ? name : best), 'half');
      if (next !== 'peek') stored = { ...stored, opened: next };
      setDetent(next);
    };
    header.addEventListener('pointermove', move);
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  });
  header?.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || ev.target.closest('button, input, select, textarea, a')) return;
    ev.preventDefault();
    header.setPointerCapture(ev.pointerId);
    const press = { x: ev.clientX, y: ev.clientY };
    // Floating, the title bar drags the window; docked, a click folds it and
    // a drag pulls it out, under the pointer, to go on dragging.
    // A drag moves the window by a transform, at most one time a frame, from
    // geometry read one time: moving it by left/top can lay its content out
    // again on each pointer move. Its place is committed on release.
    const begin = (x, y) => ({
      x, y, left: el.offsetLeft, top: el.offsetTop,
      size: { w: el.offsetWidth, h: el.offsetHeight }, pane: paneSize(), rail: railRect(),
      right: pane.getBoundingClientRect().right,
    });
    let start = docked() ? null : begin(ev.clientX, ev.clientY);
    let moved = false;
    let frame = 0;
    let pending = null;
    let at = null;
    const follow = () => {
      frame = 0;
      const e = pending;
      stored = { ...stored, x: start.left + e.clientX - start.x, y: start.top + e.clientY - start.y };
      at = floatingWindowPosition(start.pane, start.size, stored, place, start.rail);
      el.style.transform = `translate(${at.x - start.left}px, ${at.y - start.top}px)`;
    };
    const settle = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (pending && start && moved) follow();
      el.style.transform = '';
      if (at) {
        el.style.left = `${at.x}px`;
        el.style.top = `${at.y}px`;
      }
    };
    const move = (e) => {
      if (!start) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < UNDOCK_DRAG) return;
        const grab = e.clientX - el.getBoundingClientRect().left;
        setDocked(false);
        // Moving the window between parents drops the pointer capture.
        header.setPointerCapture(e.pointerId);
        const paneRect = pane.getBoundingClientRect();
        const left = e.clientX - paneRect.left - Math.min(grab, el.offsetWidth / 2);
        const top = e.clientY - paneRect.top - header.offsetHeight / 2;
        stored = { ...stored, x: left, y: top };
        apply();
        start = begin(e.clientX, e.clientY);
      }
      moved = true;
      el.classList.add('dragging');
      pending = e;
      if (!frame) frame = requestAnimationFrame(follow);
    };
    const end = (e) => {
      header.removeEventListener('pointermove', move);
      header.removeEventListener('pointerup', end);
      header.removeEventListener('pointercancel', end);
      settle();
      el.classList.remove('dragging');
      if (!start) {
        // A click on a docked title bar folds the window to it, or unfolds it.
        if (e.type === 'pointerup') setFolded(!el.classList.contains('folded'));
        return;
      }
      if (at) stored = { ...stored, x: at.x, y: at.y };
      writePlace(key, stored);
    };
    header.addEventListener('pointermove', move);
    header.addEventListener('pointerup', end);
    header.addEventListener('pointercancel', end);
  });
  // ----- resizing from any edge or corner -----
  // A grip on each edge and in each corner: dragged, that edge or corner
  // follows the pointer and the opposite one stays put, within the
  // window's least size and the pane. An edge changes one size alone.
  if (resizable) {
    for (const side of short ? ['e', 'w'] : ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']) {
      const grip = document.createElement('div');
      grip.className = `floating-window-grip grip-${side}`;
      grip.setAttribute('aria-hidden', 'true');
      el.append(grip);
      grip.addEventListener('pointerdown', (ev) => {
        if (ev.button !== 0 || docked()) return;
        ev.preventDefault();
        ev.stopPropagation();
        grip.setPointerCapture(ev.pointerId);
        const style = getComputedStyle(el);
        const least = { w: parseFloat(style.minWidth) || 160, h: parseFloat(style.minHeight) || 100 };
        const start = { x: ev.clientX, y: ev.clientY, left: el.offsetLeft, top: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
        const room = paneSize();
        const west = side.includes('w');
        const north = side.includes('n');
        const across = west || side.includes('e');
        const down = north || side.includes('s');
        el.classList.add('resizing');
        const move = (e) => {
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          let w = across ? Math.max(least.w, start.w + (west ? -dx : dx)) : start.w;
          let h = down ? Math.max(least.h, start.h + (north ? -dy : dy)) : start.h;
          let left = west ? start.left + start.w - w : start.left;
          let top = north ? start.top + start.h - h : start.top;
          // Within the pane: a corner stops at its edge, and beside the tool
          // rail at the rail (the window is never placed over it: past it,
          // it is put back and its other side move instead).
          if (top < MARGIN) { h -= MARGIN - top; top = MARGIN; }
          const rail = railRect();
          const besideRail = rail && top < rail.y + rail.h + MARGIN && top + h > rail.y - MARGIN;
          const leftmost = besideRail ? rail.x + rail.w + MARGIN : MARGIN;
          if (left < leftmost) { w -= leftmost - left; left = leftmost; }
          w = Math.min(w, room.w - MARGIN - left);
          h = Math.min(h, room.h - MARGIN - top);
          if (across) {
            el.style.maxWidth = '';
            el.style.width = `${w}px`;
          }
          if (down) el.style.height = `${h}px`;
          el.style.left = `${left}px`;
          el.style.top = `${top}px`;
          // Its place too, immediately: the window's own resize observer places
          // it from there, and can put a west or north edge back.
          stored = { ...stored, x: left, y: top };
        };
        const end = () => {
          grip.removeEventListener('pointermove', move);
          grip.removeEventListener('pointerup', end);
          grip.removeEventListener('pointercancel', end);
          el.classList.remove('resizing');
          stored = { ...stored, x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight };
          writePlace(key, stored);
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', end);
        grip.addEventListener('pointercancel', end);
      });
    }
  }

  // Double-clicking the title bar puts a floating window back in its default place.
  header?.addEventListener('dblclick', (ev) => {
    if (docked() || compactLayout() || ev.target.closest('button, input, select, textarea, a')) return;
    stored = resizable && stored?.w ? { w: stored.w, h: stored.h } : null;
    opened = null;
    writePlace(key, stored);
    apply();
  });

  // A smaller pane (a docked side panel, a narrower window) pulls it back in;
  // its own new size (content, or a grip) can push it out too.
  // A size dragged from a grip is saved after it rests, not each frame.
  let saveTimer = 0;
  const observers = typeof ResizeObserver === 'function'
    ? [new ResizeObserver(apply), new ResizeObserver(() => {
      if (resizable && !el.hidden && !docked() && !compactLayout() && el.style.width && !el.style.maxHeight) {
        stored = { ...stored, w: el.offsetWidth, h: el.offsetHeight };
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => writePlace(key, stored), 250);
      }
      apply();
    })]
    : [];
  const stopScrollEdges = watchScrollEdges(el);
  document.addEventListener('touch-bar', apply);
  observers[0]?.observe(pane);
  observers[1]?.observe(el);
  // A sheet has a height of its own: what it holds tells of a change.
  if (short) for (const part of el.children) observers[0]?.observe(part);
  if (stored?.docked && !compactLayout()) setDocked(true, { remember: false });
  syncDockButton();
  // The touch layout has no side panel beside the drawing: a docked window is
  // a sheet there, and docks again when the window grows.
  // Shown or hidden by any path, the sheets choose the one that shows.
  // A window that shows comes to the front.
  const shownWatch = typeof MutationObserver === 'function'
    ? new MutationObserver(() => (el.hidden ? syncSheets() : raise()))
    : null;
  shownWatch?.observe(el, { attributes: true, attributeFilter: ['hidden'] });
  const stopCompact = onCompactLayoutChange((compact) => {
    if (compact && docked()) {
      setDocked(false, { remember: false });
      stored = { ...stored, docked: true };
    } else if (!compact) {
      el.removeAttribute('data-sheet-front');
      delete el.dataset.detent;
      el.style.height = '';
      sizeFromStore();
      if (stored?.docked && !docked()) setDocked(true, { remember: false });
    }
    apply();
  });
  // Shown, a floating window pops up into place: from a touch smaller and
  // lower, quick out and soft in, so it reads as arriving rather than
  // switched on. Docked, it simply appears in its column.
  let shownAt = 0;
  const arrive = () => {
    if (docked() || el.hidden || reducedMotion() || typeof el.animate !== 'function') return;
    if (performance.now() - shownAt < 400) return;
    shownAt = performance.now();
    el.animate([
      { opacity: 0, transform: 'translateY(8px) scale(0.96)' },
      { opacity: 1, transform: 'none' },
    ], { duration: 200, easing: cssEase(EASE_OUT) });
  };
  return {
    place: () => {
      raise();
      if (!placed() && !docked()) {
        const size = { w: el.offsetWidth, h: el.offsetHeight };
        const others = [...pane.querySelectorAll(':scope > .floating-window')]
          .filter((other) => other !== el && !other.hidden && other.offsetParent)
          .map((other) => ({ x: other.offsetLeft, y: other.offsetTop, w: other.offsetWidth, h: other.offsetHeight }));
        opened = null;
        opened = clearOfOthers(paneSize(), size, floatingWindowPosition(paneSize(), size, null, place, railRect()), others);
      }
      apply();
      arrive();
    },
    docked,
    dispose: () => {
      const at = raisedOrder.indexOf(el);
      if (at >= 0) raisedOrder.splice(at, 1);
      stopCompact();
      stopScrollEdges();
      shownWatch?.disconnect();
      document.removeEventListener('touch-bar', apply);
      observers.forEach((observer) => observer.disconnect());
      // The caller removes the window next. The sheet behind it then shows.
      queueMicrotask(syncSheets);
    },
  };
}

/** A window opened by hand takes the keyboard, as pressing it can: the
 *  window itself, unless what it opened with already has it (a field
 *  ready to type in). */
export function takeKeyboard(el) {
  if (el && !el.hidden && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
}

/**
 * A tool window shown and hidden by its toolbar button: `get()` its window
 * ({ el }, null until `build()` makes it on first show); `onShow()` runs
 * after it is unhidden (to draw it, place it, focus it), `onHide()` before
 * it is hidden. `buttons` are [id, attribute] pairs (the attribute
 * 'aria-pressed' unless given) that show whether it is open. Hiding it
 * gives the drawing the keys again. Returns { shown, show, hide, toggle }.
 */
export function windowToggle({ get, build, buttons, onShow = () => {}, onHide = () => {} }) {
  const shown = () => !!get() && !get().el.hidden;
  const sync = () => {
    for (const [id, attribute = 'aria-pressed'] of buttons) document.getElementById(id)?.setAttribute(attribute, String(shown()));
  };
  const show = () => {
    if (!get()) build();
    get().el.hidden = false;
    onShow();
    sync();
  };
  const hide = () => {
    if (!shown()) return;
    onHide();
    get().el.hidden = true;
    syncSheets();
    sync();
    document.getElementById('canvas')?.focus({ preventScroll: true });
  };
  // Its key or button opens it with the keyboard in it; shown otherwise (a
  // design's windows reopened), the drawing keeps the keyboard.
  const open = () => { show(); takeKeyboard(get().el); };
  const toggle = () => {
    if (!shown()) open();
    else if (!broughtFromBehind(get().el)) hide();
  };
  return { shown, show, hide, toggle };
}
