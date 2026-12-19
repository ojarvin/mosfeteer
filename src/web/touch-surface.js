/**
 * Fingers and pens on an element of the page (the drawing, the desk of the
 * Atlas): its pointer events go to a recognizer (touch-input.js).
 *
 * A tablet can lose the `pointerup` of a finger: the system takes the touch,
 * or a repaint removes the element under it. The recognizer then counts a
 * finger that is not there, and each later touch is a pinch. The touch events
 * tell how many fingers are on the glass, so the recognizer lets go of a
 * finger that they do not have.
 */

import { isPrimaryPointerEvent } from './interaction.js';
import { usingTouch } from './touch-bar.js';
import { DOUBLE_TAP_MS, DOUBLE_TAP_REACH, createTouchInput } from './touch-input.js';

const CONTROLS = 'button, input, select, textarea, a';

/** Give the touches on `el` to `host` (touch-input.js). Controls in it, and
 *  what `skip(target)` tells, keep their own. Returns the recognizer. */
export function touchSurface(el, host, { skip = () => false } = {}) {
  const input = createTouchInput(host);
  const own = (target) => !target?.closest?.(CONTROLS) && !skip(target);
  let lastDown = null;
  let downs = 0;
  // Browsers differ in the order of a finger's `pointerdown` and `touchstart`:
  // the second of the two compares the counts. No timer does, because the
  // next finger can land before it.
  let pointerFirst = false;
  let onGlass = null; // the fingers of a `touchstart` that has no pointer yet
  const letGo = (fingers) => { if (input.count() > fingers) input.restart(lastDown); };

  el.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' || !isPrimaryPointerEvent(ev) || !own(ev.target)) return;
    // A repaint replaces the element under the finger: `el` keeps the pointer.
    try { el.setPointerCapture?.(ev.pointerId); } catch { /* the pointer is gone */ }
    lastDown = ev;
    downs += 1;
    input.down(ev);
    pointerFirst = onGlass === null;
    if (!pointerFirst) letGo(onGlass);
    onGlass = null;
  });
  window.addEventListener('pointermove', (ev) => input.move(ev));
  window.addEventListener('pointerup', (ev) => input.up(ev));
  window.addEventListener('pointercancel', (ev) => input.cancel(ev));

  /** The last finger left the glass: one that the recognizer still has lost
   *  its `pointerup`. */
  const left = (ev) => {
    if (ev.touches.length) return;
    for (const type of ['touchend', 'touchcancel']) ev.currentTarget.removeEventListener(type, left);
    const at = ev.type === 'touchend' ? ev.changedTouches[0] : null;
    const then = downs;
    setTimeout(() => { if (downs === then) input.allUp(at); }, 0);
  };
  el.addEventListener('touchstart', (ev) => {
    if (!own(ev.target)) return;
    // No mouse events, page zoom, text selection, or callout from this press.
    if (ev.cancelable) ev.preventDefault();
    // On the target: a removed element gets its touch events, but the page
    // does not hear them.
    for (const type of ['touchend', 'touchcancel']) ev.target.addEventListener(type, left);
    if (pointerFirst) letGo(ev.touches.length);
    else onGlass = ev.touches.length;
    pointerFirst = false;
  }, { passive: false });
  // An app that goes to the background keeps no finger.
  document.addEventListener('visibilitychange', () => { if (document.hidden) input.reset(); });
  return input;
}

/**
 * A double tap as a `dblclick` for the lists and the windows: Safari does not
 * always send one. The event goes out in the second tap itself, so a text
 * field that it opens gets the keyboard. The browser's own `dblclick` after
 * it is stopped.
 */
export function installDoubleTaps() {
  let last = null; // { x, y, at }
  let sentAt = -Infinity;
  window.addEventListener('click', (ev) => {
    if (!usingTouch() || !ev.isTrusted) return;
    const now = Date.now();
    const again = last && now - last.at < DOUBLE_TAP_MS && Math.hypot(ev.clientX - last.x, ev.clientY - last.y) < DOUBLE_TAP_REACH;
    last = again ? null : { x: ev.clientX, y: ev.clientY, at: now };
    if (!again || ev.target.closest?.('input, select, textarea')) return;
    sentAt = now;
    ev.target.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: ev.clientX, clientY: ev.clientY, detail: 2, view: window }));
  });
  window.addEventListener('dblclick', (ev) => {
    if (ev.isTrusted && Date.now() - sentAt < DOUBLE_TAP_MS) ev.stopImmediatePropagation();
  }, true);
}
