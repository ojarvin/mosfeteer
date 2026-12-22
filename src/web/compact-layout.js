/**
 * The touch layout: a phone or a tablet in each orientation, and a narrow
 * window on a computer. The page's root carries `data-layout="compact"`, and
 * style.css keys the layout's rules on it. A device whose main pointer is a
 * finger uses it at each size, so a phone and a tablet look and work the
 * same. A computer uses it only in a small window.
 *
 * In this layout the tool rail is a dock at the bottom of the drawing: Select,
 * Insert, Wire, Labels, and Tools. A control that has no slot of its own goes
 * into a strip (`COMPACT_PLACES`), and comes back to its own place when the
 * layout goes. Its listeners and its state stay with it.
 */

/** A window at most this wide uses the small-screen layout, in px. */
export const COMPACT_MAX_WIDTH = 600;
/** A window at most this tall, and at most `COMPACT_SHORT_MAX_WIDTH` wide,
 *  uses it too: a phone held on its side. */
export const COMPACT_MAX_HEIGHT = 500;
export const COMPACT_SHORT_MAX_WIDTH = 1000;
/** The main pointer is a finger: a phone or a tablet. A computer with a touch
 *  screen has a mouse or a trackpad as its main pointer. */
export const TOUCH_DEVICE_QUERY = '(pointer: coarse)';
export const COMPACT_QUERY = `(max-width: ${COMPACT_MAX_WIDTH}px), (max-height: ${COMPACT_MAX_HEIGHT}px) and (max-width: ${COMPACT_SHORT_MAX_WIDTH}px), ${TOUCH_DEVICE_QUERY}`;

/** Each control that moves in the small-screen layout: its id, the id of the
 *  element that holds it there, and whether it goes first in it. */
export const COMPACT_PLACES = [
  ['btn-mode-move', 'tools-flyout'],
  ['btn-mode-detach-move', 'tools-flyout'],
  ['btn-mode-copy', 'tools-flyout'],
  ['btn-mode-align', 'tools-flyout'],
  ['btn-mode-delete', 'tools-flyout'],
  ['btn-mode-highlight', 'tools-flyout'],
  ['btn-mode-sketch', 'tools-flyout'],
  ['touch-select-more', 'tools-flyout'],
  ['btn-mode-net-label', 'rail-flyout', true],
  ['touch-fit', 'compact-view-actions'],
];

const query = globalThis.matchMedia?.(COMPACT_QUERY) || null;
// Wider than high. The query changes with the layout of the page: on a turn
// of a tablet, Safari can send the resize event before that layout.
const landscapeQuery = globalThis.matchMedia?.('(orientation: landscape)') || null;
const listeners = new Set();

/** Whether the window uses the small-screen layout. */
export const compactLayout = () => !!query?.matches;

/** Whether the small-screen layout is on its side: wider than high. The dock
 *  is then a rail at the left, and the sheets are panels at the right. */
export const compactLandscape = () => compactLayout() && (landscapeQuery ? landscapeQuery.matches : window.innerWidth > window.innerHeight);

/** Run `fn(compact)` after each change of the layout. Returns a function that
 *  stops it. */
export function onCompactLayoutChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// Where each moved control goes back to: { parent, next }.
const homes = new Map();

/** Put each control of `COMPACT_PLACES` in its small-screen place, or back in
 *  its own place. */
function placeControls(compact) {
  if (compact) {
    for (const [id, holderId, first] of COMPACT_PLACES) {
      const el = document.getElementById(id);
      const holder = document.getElementById(holderId);
      if (!el || !holder || holder.contains(el)) continue;
      homes.set(id, { parent: el.parentElement, next: el.nextSibling });
      if (first) holder.prepend(el);
      else holder.append(el);
    }
    return;
  }
  // In the reverse order: a control goes back before a neighbor that is home again.
  for (const [id] of [...COMPACT_PLACES].reverse()) {
    const el = document.getElementById(id);
    const home = homes.get(id);
    if (!el || !home) continue;
    home.parent.insertBefore(el, home.next?.parentElement === home.parent ? home.next : null);
    homes.delete(id);
  }
}

function apply() {
  const compact = compactLayout();
  const root = document.documentElement;
  root.toggleAttribute('data-layout', compact);
  if (compact) root.dataset.layout = 'compact';
  syncOrientation();
  placeControls(compact);
  for (const fn of listeners) fn(compact);
}

/** The side of the camera on a phone on its side: 'left' or 'right', else null.
 *  The camera is at the top of the phone, which is at the left after a turn
 *  to the left (90 degrees). iOS always has `window.orientation`. */
function cameraSide() {
  if (!compactLandscape()) return null;
  const angle = window.orientation ?? globalThis.screen?.orientation?.angle;
  if (angle === 90) return 'left';
  if (angle === -90 || angle === 270) return 'right';
  return null;
}

/** Put `data-orientation` and `data-camera` on the root in the small-screen
 *  layout. Returns whether one of them changed. */
function syncOrientation() {
  const root = document.documentElement;
  const want = compactLayout() ? (compactLandscape() ? 'landscape' : 'portrait') : null;
  let changed = false;
  for (const [key, value] of [['orientation', want], ['camera', cameraSide()]]) {
    if ((root.dataset[key] || null) === value) continue;
    if (value) root.dataset[key] = value;
    else delete root.dataset[key];
    changed = true;
  }
  return changed;
}

/** Keep the heights of the top bar and of the dock in `--compact-top` and
 *  `--compact-dock` on the root: the hint, the selection bar, and the strips
 *  sit next to them. */
function measureBars() {
  const root = document.documentElement;
  const top = document.querySelector('.toolbar');
  const dock = document.querySelector('.mode-group.mode-toolbar');
  // On its side the dock is a rail at the left: it takes width, not height.
  const measure = () => {
    const side = compactLandscape();
    if (top) root.style.setProperty('--compact-top', `${top.offsetHeight}px`);
    if (!dock) return;
    // The dock floats: the room that it takes is from its far edge to the pane's edge.
    const pane = dock.offsetParent?.getBoundingClientRect();
    const box = dock.getBoundingClientRect();
    const tall = pane ? pane.bottom - box.top : dock.offsetHeight;
    const wide = pane ? box.right - pane.left : dock.offsetWidth;
    root.style.setProperty('--compact-dock', side ? '0px' : `${Math.round(tall)}px`);
    root.style.setProperty('--compact-rail', side ? `${Math.round(wide)}px` : '0px');
  };
  const observer = new ResizeObserver(measure);
  for (const el of [top, dock]) if (el) observer.observe(el);
  window.addEventListener('resize', measure);
  landscapeQuery?.addEventListener('change', measure);
  // From one side to the other, the page keeps its size: no resize event.
  listeners.add(measure);
}

/** Set the layout now, and again at each change of the window's size. */
export function installCompactLayout() {
  apply();
  query?.addEventListener('change', apply);
  // A turn of the phone changes the orientation within the layout.
  const turned = () => {
    if (syncOrientation()) for (const fn of listeners) fn(compactLayout());
  };
  window.addEventListener('resize', turned);
  landscapeQuery?.addEventListener('change', turned);
  window.addEventListener('orientationchange', turned);
  globalThis.screen?.orientation?.addEventListener?.('change', turned);
  measureBars();
}
