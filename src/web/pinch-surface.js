/**
 * Two fingers, a tap, and a double tap on a surface with a view of its own
 * (a plot, a reference window). Its one-finger drag stays the surface's: the
 * second finger stops that drag, and the surface sees nothing of the pinch.
 */

import { watchFingers } from './finger-watch.js';
import { DOUBLE_TAP_MS, DOUBLE_TAP_REACH, TOUCH_SLOP } from './touch-input.js';

const clientPoint = (ev) => ({ x: ev.clientX, y: ev.clientY });
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** `begin(points)` at the second finger, where the surface drops its drag;
 *  then `move(points)` and `end()`. `points` are the two fingers on the page.
 *  `tap(point)` and `doubleTap(point)` are for one finger. */
export function installPinch(el, { begin, move, end, tap, doubleTap }) {
  const fingers = new Map();
  let pinching = false;
  let press = null; // the finger that can still be a tap
  let lastTap = null; // { x, y, at }

  const stopPinch = () => {
    if (pinching) end();
    pinching = false;
  };
  const watch = watchFingers(el, {
    own: () => true,
    left(ids) {
      for (const id of ids) fingers.delete(id);
      press = null;
      if (fingers.size < 2) stopPinch();
    },
    up: (ev) => lift(ev),
    cancel: (ev) => lift({ ...ev, type: 'pointercancel' }),
  });

  // In a window that scrolls, one finger can scroll it here (style.css
  // `data-scrolls`). Two fingers are always the surface's.
  for (const type of ['touchstart', 'touchmove']) {
    el.addEventListener(type, (ev) => { if (ev.touches.length > 1 && ev.cancelable) ev.preventDefault(); }, { passive: false });
  }

  el.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'touch') return;
    watch.down(ev);
    fingers.set(ev.pointerId, clientPoint(ev));
    press = fingers.size === 1 && !ev.target.closest?.('button') ? clientPoint(ev) : null;
    if (pinching || fingers.size === 2) ev.stopPropagation();
    if (pinching || fingers.size !== 2) return;
    ev.preventDefault();
    el.setPointerCapture(ev.pointerId);
    pinching = true;
    begin([...fingers.values()]);
  }, true);

  el.addEventListener('pointermove', (ev) => {
    if (!fingers.has(ev.pointerId)) return;
    fingers.set(ev.pointerId, clientPoint(ev));
    if (press && apart(press, clientPoint(ev)) > TOUCH_SLOP) press = null;
    if (!pinching) return;
    ev.stopPropagation();
    if (fingers.size === 2) move([...fingers.values()]);
  }, true);

  const lift = (ev) => {
    if (!fingers.delete(ev.pointerId)) return;
    if (pinching) {
      ev.stopPropagation?.();
      // The finger that stays does nothing more: the pinch ends with the last.
      if (fingers.size) return;
      stopPinch();
      return;
    }
    const at = clientPoint(ev);
    const tapped = press && ev.type !== 'pointercancel';
    press = null;
    if (!tapped) return;
    const now = Date.now();
    if (lastTap && now - lastTap.at < DOUBLE_TAP_MS && apart(lastTap, at) < DOUBLE_TAP_REACH) {
      lastTap = null;
      doubleTap?.(at);
      return;
    }
    lastTap = { ...at, at: now };
    tap?.(at);
  };
  el.addEventListener('pointerup', lift, true);
  el.addEventListener('pointercancel', lift, true);
}
