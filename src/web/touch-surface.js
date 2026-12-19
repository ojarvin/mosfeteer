/**
 * Fingers and pens on an element of the page (the drawing, the desk of the
 * Atlas): its pointer events go to a recognizer (touch-input.js), which lets
 * go of a finger that the tablet lost (finger-watch.js).
 */

import { watchFingers } from './finger-watch.js';
import { isPrimaryPointerEvent } from './interaction.js';
import { usingTouch } from './touch-bar.js';
import { DOUBLE_TAP_MS, DOUBLE_TAP_REACH, createTouchInput } from './touch-input.js';

const CONTROLS = 'button, input, select, textarea, a';

/** Give the touches on `el` to `host` (touch-input.js). Controls in it, and
 *  what `skip(target)` tells, keep their own. Returns the recognizer. */
export function touchSurface(el, host, { skip = () => false } = {}) {
  const input = createTouchInput(host);
  const own = (target) => !target?.closest?.(CONTROLS) && !skip(target);
  const watch = watchFingers(el, { own, left: (ids) => input.lose(ids), up: (ev) => input.up(ev), cancel: (ev) => input.cancel(ev) });

  el.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType === 'mouse' || !isPrimaryPointerEvent(ev) || !own(ev.target)) return;
    // A repaint replaces the element under the finger: `el` keeps the pointer.
    try { el.setPointerCapture?.(ev.pointerId); } catch { /* the pointer is gone */ }
    watch.down(ev);
    input.down(ev);
  });
  window.addEventListener('pointermove', (ev) => input.move(ev));
  window.addEventListener('pointerup', (ev) => input.up(ev));
  window.addEventListener('pointercancel', (ev) => input.cancel(ev));
  el.addEventListener('touchstart', (ev) => {
    // No mouse events, page zoom, text selection, or callout from this press.
    if (own(ev.target) && ev.cancelable) ev.preventDefault();
  }, { passive: false });
  // An app that goes to the background keeps no finger.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    watch.clear();
    input.reset();
  });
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
