/**
 * The small-screen layout: a phone in each orientation, or a narrow window of
 * a tablet. The page's root carries `data-layout="compact"`, and style.css
 * keys the layout's rules on it. The layout follows the size of the window,
 * never the device.
 *
 * In this layout the tool rail is a dock at the bottom of the drawing: Select,
 * Insert, Wire, Labels, and Tools. A control that has no slot of its own goes
 * into a strip (`COMPACT_PLACES`), and comes back to its own place when the
 * window grows. Its listeners and its state stay with it.
 */

/** A window at most this wide uses the small-screen layout, in px. */
export const COMPACT_MAX_WIDTH = 600;
/** A window at most this tall, and at most `COMPACT_SHORT_MAX_WIDTH` wide,
 *  uses it too: a phone held on its side. */
export const COMPACT_MAX_HEIGHT = 500;
export const COMPACT_SHORT_MAX_WIDTH = 1000;
export const COMPACT_QUERY = `(max-width: ${COMPACT_MAX_WIDTH}px), (max-height: ${COMPACT_MAX_HEIGHT}px) and (max-width: ${COMPACT_SHORT_MAX_WIDTH}px)`;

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
const listeners = new Set();

/** Whether the window uses the small-screen layout. */
export const compactLayout = () => !!query?.matches;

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
  document.documentElement.toggleAttribute('data-layout', compact);
  if (compact) document.documentElement.dataset.layout = 'compact';
  placeControls(compact);
  for (const fn of listeners) fn(compact);
}

/** Keep the heights of the top bar and of the dock in `--compact-top` and
 *  `--compact-dock` on the root: the hint, the selection bar, and the strips
 *  sit next to them. */
function measureBars() {
  const root = document.documentElement;
  const bars = [
    ['--compact-top', document.querySelector('.toolbar')],
    ['--compact-dock', document.querySelector('.mode-group.mode-toolbar')],
  ];
  const observer = new ResizeObserver(() => {
    for (const [name, el] of bars) if (el) root.style.setProperty(name, `${el.offsetHeight}px`);
  });
  for (const [, el] of bars) if (el) observer.observe(el);
}

/** Set the layout now, and again at each change of the window's size. */
export function installCompactLayout() {
  apply();
  query?.addEventListener('change', apply);
  measureBars();
}
