/**
 * Fingers and pens on the drawing. A press waits until it is clear what it is:
 *
 *   tap                  the press and the release of a click
 *   double tap           the menu of the object, or the insert menu on paper
 *   hold                 the radial menu
 *   drag                 what `host.dragKind` tells: the view, an edit, a
 *                        selection box, or a tool that acts at the release
 *   two fingers          the view moves and zooms
 *
 * The editor hears of a press only when it is known, so a second finger has
 * no edit to take back. If a drag is already an edit, the second finger
 * cancels it. This module knows no page and no drawing: `host` (main.js)
 * does the work, and the tests give a host of their own.
 */

/** How far a press can move and still be a tap, in px. */
export const TOUCH_SLOP = 10;
export const PEN_SLOP = 4;
/** A press that stays this long is a hold. */
export const HOLD_MS = 450;
/** Two taps in this time and at this distance are a double tap. */
export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_REACH = 28;

export function createTouchInput(host) {
  const pointers = new Map(); // id -> { x, y }, in the order they came down
  let press = null; // { id, start, pen, phase, timer }
  let pinching = false;
  let lastTap = null; // { x, y, at }

  const at = (ev) => ({ x: ev.clientX, y: ev.clientY });
  const firstTwo = () => [...pointers.values()].slice(0, 2);

  /** End the press with no effect: an edit on its way is canceled. */
  function abandon() {
    if (!press) return;
    clearTimeout(press.timer);
    const { phase } = press;
    press = null;
    if (phase === 'drag' || phase === 'radial') host.cancel();
    else if (phase === 'pan') host.panEnd();
  }

  function startPinch() {
    abandon();
    lastTap = null;
    pinching = true;
    host.pinchStart(firstTwo());
  }

  function hold() {
    if (press?.phase !== 'wait') return;
    const phase = host.hold(press.start);
    if (phase) press.phase = phase;
  }

  /** The press moved out of a tap: what its drag does. */
  function startDrag() {
    clearTimeout(press.timer);
    lastTap = null;
    const { start } = press;
    const kind = host.dragKind(start);
    press.phase = { pan: 'pan', aim: 'aim', draw: 'aim' }[kind] || 'drag';
    if (kind === 'pan') host.panStart(start);
    else if (kind === 'draw') host.tap(start);
    else if (kind === 'box') host.box(start);
    else if (kind !== 'aim') host.press(start);
  }

  function tap(ev) {
    const now = Date.now();
    const idle = host.idle();
    if (idle && lastTap && now - lastTap.at < DOUBLE_TAP_MS && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < DOUBLE_TAP_REACH) {
      lastTap = null;
      host.doubleTap(ev);
      return;
    }
    lastTap = idle ? { ...at(ev), at: now } : null;
    host.tap(ev);
  }

  return {
    /** Whether this pointer's press is one of ours. */
    owns: (ev) => pointers.has(ev.pointerId),

    down(ev) {
      const pen = ev.pointerType === 'pen';
      // A hand that rests on the glass beside the pen does nothing.
      if (!pen && press?.pen) return;
      if (pen) {
        if (pinching) host.pinchEnd();
        pinching = false;
        abandon();
        pointers.clear();
      }
      pointers.set(ev.pointerId, at(ev));
      if (pointers.size > 1) {
        if (pointers.size === 2) startPinch();
        return;
      }
      press = { id: ev.pointerId, start: ev, pen, phase: 'wait', timer: 0 };
      if (host.down(ev)) press.phase = 'spent';
      else press.timer = setTimeout(hold, HOLD_MS);
    },

    move(ev) {
      if (!pointers.has(ev.pointerId)) return;
      pointers.set(ev.pointerId, at(ev));
      if (pinching) {
        host.pinch(firstTwo());
        return;
      }
      if (!press || press.id !== ev.pointerId) return;
      if (press.phase === 'wait') {
        const moved = Math.hypot(ev.clientX - press.start.clientX, ev.clientY - press.start.clientY);
        if (moved <= (press.pen ? PEN_SLOP : TOUCH_SLOP)) return;
        startDrag();
      }
      if (press.phase === 'pan') host.pan(ev);
      else if (press.phase === 'aim') host.aim(ev);
      else if (press.phase === 'drag' || press.phase === 'radial') host.move(ev);
    },

    up(ev) {
      if (!pointers.delete(ev.pointerId)) return;
      if (pinching) {
        if (pointers.size > 1) {
          host.pinchStart(firstTwo());
          return;
        }
        pinching = false;
        host.pinchEnd();
        const [rest] = pointers;
        if (!rest) return;
        // One finger of the two stays down: it moves the view.
        const start = { pointerId: rest[0], pointerType: 'touch', clientX: rest[1].x, clientY: rest[1].y };
        press = { id: rest[0], start, pen: false, phase: 'pan', timer: 0 };
        host.panStart(start);
        return;
      }
      if (!press || press.id !== ev.pointerId) return;
      clearTimeout(press.timer);
      const { phase } = press;
      press = null;
      if (phase === 'wait') tap(ev);
      else if (phase === 'drag') host.release(ev);
      else if (phase === 'aim') host.tap(ev);
      else if (phase === 'pan') host.panEnd();
      else if (phase === 'radial') host.radialEnd(ev);
    },

    /** The browser took the pointer: nothing that it did stays. */
    cancel(ev) {
      if (!pointers.delete(ev.pointerId)) return;
      if (pinching) {
        pinching = false;
        host.pinchEnd();
        pointers.clear();
        return;
      }
      if (press?.id === ev.pointerId) abandon();
    },
  };
}
