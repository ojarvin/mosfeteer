/**
 * The fingers that are on an element. A tablet can lose the `pointerup` of a
 * finger: the system takes the touch, or a repaint removes the element under
 * it. The page then counts a finger that is not there, and each later touch is
 * a pinch. The touch events name the fingers on the glass, so each pointer is
 * linked to its touch, and a pointer with no touch is let go.
 *
 * Browsers differ in the order of a finger's `pointerdown` and `touchstart`,
 * and two fingers can share one `touchstart`. The link is made by the place
 * where the finger landed, in each order.
 */

/** How far apart a finger's two events can be, in px. */
const SAME_PLACE = 40;

const watches = new Map(); // fingers -> lose(fingers that are gone)
const changes = new Set();

/** How many touches the last touch event of the page names, or null before
 *  the first one. A pen without touch events is not on this count. */
let glass = null;

/** A finger is on the glass. A pen without touch events counts by its own
 *  pointer. */
const present = (finger) => glass !== 0 || (finger.pen && finger.touch === null);

/** Whether a finger or a pen is on an element that is watched. */
export const fingerDown = () => [...watches.keys()].some((fingers) => [...fingers.values()].some(present));

/** Run `fn()` after a change of the fingers that are down. Returns a function
 *  that stops it. */
export function onFingersChange(fn) {
  changes.add(fn);
  return () => changes.delete(fn);
}
const changed = () => { for (const fn of changes) fn(); };

/** Let go of each finger that the touches on the glass do not name. With no
 *  touch on the glass, a finger with no touch goes too. (The end of a touch
 *  ends its own finger: watchFingers.) */
function sweep(touches) {
  const held = new Set([...touches].map((touch) => touch.identifier));
  for (const [fingers, lose] of watches) {
    const gone = [...fingers.values()].filter((finger) => (finger.touch === null ? !touches.length && !finger.pen : touches.length && !held.has(finger.touch)));
    if (gone.length) lose(gone);
  }
}

/** The touches of the page. A touch on a control, or on an element that a
 *  repaint removes, also counts. The page does not hear the end of a touch
 *  on a removed element, so its target tells it too. */
function count(ev) {
  glass = ev.touches.length;
  if (ev.type === 'touchstart') {
    sweep(ev.touches);
    for (const type of ['touchend', 'touchcancel']) ev.target.addEventListener(type, count);
  } else if (!glass) {
    // The pointer events of the lift have their turn first.
    setTimeout(() => { if (!glass) sweep([]); changed(); }, 0);
  }
}
if (globalThis.window) {
  for (const type of ['touchstart', 'touchend', 'touchcancel']) window.addEventListener(type, count, { capture: true, passive: true });
}

/**
 * Watch the fingers on `el` whose press `own(target)` takes.
 *   left(ids)          these pointers are gone, and the rest stay
 *   up(ev), cancel(ev) the end of a pointer whose own event was lost
 * Returns { down(ev), clear() }: the surface calls `down` for each
 * `pointerdown` that it takes.
 */
export function watchFingers(el, { own, left, up, cancel }) {
  const fingers = new Map(); // pointerId -> { id, pen, at, touch, starts }
  let landed = []; // the touches that have no pointer yet
  watches.set(fingers, (gone) => {
    for (const finger of gone) fingers.delete(finger.id);
    left(gone.map((finger) => finger.id));
  });

  /** Take the nearest of `items` to `at`, when it is the same place. */
  const nearest = (items, at, placeOf) => {
    let best = null;
    let reach = SAME_PLACE;
    for (const item of items) {
      const p = placeOf(item);
      const distance = Math.hypot(p.x - at.x, p.y - at.y);
      if (distance <= reach) [best, reach] = [item, distance];
    }
    return best;
  };
  const touchPlace = (touch) => ({ x: touch.clientX, y: touch.clientY });

  const gone = (ev) => { if (fingers.delete(ev.pointerId)) changed(); };
  window.addEventListener('pointerup', gone);
  window.addEventListener('pointercancel', gone);

  /** A touch ended: its pointer ends too, after its own event had its turn. */
  const ended = (ev) => {
    if (!ev.targetTouches.length) for (const type of ['touchend', 'touchcancel']) ev.currentTarget.removeEventListener(type, ended);
    const lifted = [...ev.changedTouches].map((touch) => ({ touch, finger: [...fingers.values()].find((f) => f.touch === touch.identifier) }));
    setTimeout(() => {
      for (const { touch, finger } of lifted) {
        if (!finger || fingers.get(finger.id) !== finger) continue;
        fingers.delete(finger.id);
        const end = { pointerId: finger.id, pointerType: finger.pen ? 'pen' : 'touch', target: el, clientX: touch.clientX, clientY: touch.clientY };
        if (ev.type === 'touchend') up(end);
        else cancel(end);
      }
      changed();
    }, 0);
  };

  el.addEventListener('touchstart', (ev) => {
    if (!own(ev.target)) return;
    // On the target: a removed element gets its touch events, but the page
    // does not hear them.
    for (const type of ['touchend', 'touchcancel']) ev.target.addEventListener(type, ended);
    const fresh = [...ev.changedTouches];
    const held = new Set([...ev.touches].map((touch) => touch.identifier));
    for (const touch of fresh) held.delete(touch.identifier);
    const waiting = [...fingers.values()].filter((finger) => finger.touch === null);
    const lost = [...fingers.values()].filter((finger) => finger.touch !== null && !held.has(finger.touch));
    landed = landed.filter((touch) => held.has(touch.identifier));
    for (const touch of fresh) {
      const finger = nearest(waiting, touchPlace(touch), (f) => f.at);
      if (!finger) {
        landed.push(touch);
        continue;
      }
      finger.touch = touch.identifier;
      waiting.splice(waiting.indexOf(finger), 1);
    }
    // A finger that has no touch at its second `touchstart` has none. A pen
    // has no touch events in some browsers.
    for (const finger of waiting) {
      finger.starts += 1;
      if (finger.starts > 1 && !finger.pen) lost.push(finger);
    }
    if (!lost.length) return;
    for (const finger of lost) fingers.delete(finger.id);
    left(lost.map((finger) => finger.id));
    changed();
  }, { passive: true });

  return {
    down(ev) {
      const at = { x: ev.clientX, y: ev.clientY };
      const touch = nearest(landed, at, touchPlace);
      if (touch) landed.splice(landed.indexOf(touch), 1);
      fingers.set(ev.pointerId, { id: ev.pointerId, pen: ev.pointerType === 'pen', at, touch: touch ? touch.identifier : null, starts: 0 });
    },
    clear() {
      fingers.clear();
      landed = [];
      changed();
    },
  };
}
