/**
 * Fingers and pens on the drawing. A press waits until it is clear what it is:
 *
 *   tap                  the press and the release of a click
 *   double tap           the menu of the object, or the insert menu on paper
 *   hold                 the radial menu
 *   drag                 what `host.dragKind` tells: the view, an edit, a
 *                        selection box, or a tool that acts at the release
 *   tap, then drag       a selection box, where the drag alone moves the view
 *   two fingers          the view moves and zooms
 *   a tap of two fingers at one time      undo
 *   a tap of three fingers at one time    redo
 *
 * When a finger stays on an object, each tap of a second finger picks one more
 * object. If a finger moves first, the two fingers are a pinch.
 *
 * When a finger holds a ghost (a part on its way to its place, a copy, a
 * move), the ghost stays under that finger, and a second finger:
 *
 *   twists               turns the ghost, 90 degrees a step
 *   moves nearer, away   zooms
 *   taps                 flips the ghost: beside the first finger left to
 *                        right, above or below it top to bottom
 *
 * The editor hears of a press only when it is known, so a second finger has
 * no edit to take back. If a different drag is already an edit, the second
 * finger cancels it. This module knows no page and no drawing: `host` (main.js,
 * atlas.js) does the work, and the tests give a host of their own.
 * touch-surface.js gives it the events of an element.
 */

/** How far a press can move and still be a tap, in px. */
export const TOUCH_SLOP = 10;
const PEN_SLOP = 4;
/** A press that stays this long is a hold. */
export const HOLD_MS = 450;
/** Two taps in this time and at this distance are a double tap. */
export const DOUBLE_TAP_MS = 350;
export const DOUBLE_TAP_REACH = 28;
/** Fingers that come down in this time are one press of the hand, not a
 *  finger that holds and one that picks. */
export const TOGETHER_MS = 120;
/** A tap of two or three fingers: from the first one down to the last one up. */
export const FINGERS_TAP_MS = 350;
/** How far a finger of two moves before the view follows, in px: the fingers
 *  of a tap are never fully still. */
const PINCH_SLOP = 4;
/** How near a pin a finger lands to hit it, in px: a mouse hits it nearer (main.js). */
export const FINGER_PIN_REACH = 22;
/** How far a second finger moves beside a ghost before it is a twist or a
 *  zoom, in px. */
const GRIP_SLOP = 18;
/** The twist for each turn of the ghost, and how far past the middle of two
 *  turns the fingers go before the ghost follows: it does not flutter there. */
const TWIST_STEP = Math.PI / 3;
const TWIST_REACH = TWIST_STEP / 2 + Math.PI / 36;

export function createTouchInput(host) {
  const pointers = new Map(); // id -> { x, y }, in the order they came down
  const downs = new Map(); // id -> the event of its press
  let press = null; // { id, start, pen, phase, timer, last }
  // The second finger beside a held ghost: { id, at, from, moved, kind,
  // heading, angle, turns }, where kind is null, 'twist', or 'zoom'.
  let grip = null;
  let pinching = false;
  let pinchFrom = null; // where the two fingers were, until the view follows them
  // The second finger beside a held object, until it is a tap or a pinch:
  // { id, start }.
  let picker = null;
  let lastTap = null; // { x, y, at }
  // The fingers from the first one down to the last one up: { at, most }, or
  // null when they are no tap (one moved, or did a different thing).
  let hand = null;

  const at = (ev) => ({ x: ev.clientX, y: ev.clientY });
  const firstTwo = () => [...pointers.values()].slice(0, 2);

  const headingOf = ([a, b]) => Math.atan2(b.y - a.y, b.x - a.x);
  const spreadOf = ([a, b]) => Math.hypot(b.x - a.x, b.y - a.y);

  function startGrip(id) {
    const points = firstTwo();
    hand = null;
    grip = { id, at: Date.now(), from: points, moved: 0, kind: null, heading: headingOf(points), angle: 0, turns: 0 };
  }

  function endGrip() {
    if (grip?.kind === 'zoom') host.pinchEnd();
    grip = null;
  }

  /** The held finger's drag goes on: the ghost is under it. */
  function follow(ev) {
    if (press.phase === 'aim') host.aim(ev);
    else host.move(ev);
  }

  function moveGrip(ev) {
    if (ev.pointerId === press.id) press.last = ev;
    const points = firstTwo();
    if (ev.pointerId === grip.id) {
      grip.moved = Math.max(grip.moved, Math.hypot(points[1].x - grip.from[1].x, points[1].y - grip.from[1].y));
    }
    // The turn goes on past a half circle: each move adds its own part.
    const heading = headingOf(points);
    grip.angle += Math.atan2(Math.sin(heading - grip.heading), Math.cos(heading - grip.heading));
    grip.heading = heading;
    if (!grip.kind) {
      const spread = spreadOf(grip.from);
      const across = Math.abs(grip.angle) * spread;
      const along = Math.abs(spreadOf(points) - spread);
      if (Math.max(across, along) > GRIP_SLOP) {
        grip.kind = across > along ? 'twist' : 'zoom';
        if (grip.kind === 'zoom') host.pinchStart(points);
      }
    }
    if (grip.kind === 'zoom') host.pinch(points);
    // The view can move under a finger that does not.
    if (grip.kind === 'zoom' || ev.pointerId === press.id) follow(press.last);
    if (grip.kind !== 'twist') return;
    while (Math.abs(grip.angle - grip.turns * TWIST_STEP) > TWIST_REACH) {
      const direction = Math.sign(grip.angle - grip.turns * TWIST_STEP);
      grip.turns += direction;
      host.turn(direction);
    }
  }

  /** The second finger left the ghost: a tap flips it. */
  function releaseGrip() {
    const { kind, at: since, moved, from: [held, second] } = grip;
    endGrip();
    if (kind || moved > TOUCH_SLOP || Date.now() - since > HOLD_MS) return;
    host.flip(Math.abs(second.x - held.x) >= Math.abs(second.y - held.y) ? 'x' : 'y');
  }

  /** End the press with no effect: an edit on its way is canceled. */
  function abandon() {
    endGrip();
    picker = null;
    if (!press) return;
    clearTimeout(press.timer);
    const { phase } = press;
    press = null;
    if (phase === 'drag' || phase === 'radial') host.cancel();
    else if (phase === 'pan') host.panEnd();
    else if (phase === 'aim') host.aimEnd?.();
  }

  function startPinch(from = firstTwo()) {
    abandon();
    lastTap = null;
    pinching = true;
    pinchFrom = from;
    host.pinchStart(from);
  }

  /** A second finger beside one that stays on an object. */
  function startPick(ev) {
    clearTimeout(press.timer);
    if (press.phase === 'radial') host.cancel();
    press.phase = 'held';
    lastTap = null;
    hand = null;
    picker = { id: ev.pointerId, start: ev };
  }

  /** The start of a press soon after a tap at the same place. */
  const followsTap = (ev, when) => !!lastTap && when - lastTap.at < DOUBLE_TAP_MS && Math.hypot(ev.clientX - lastTap.x, ev.clientY - lastTap.y) < DOUBLE_TAP_REACH;

  function hold() {
    if (press?.phase !== 'wait') return;
    const phase = host.hold(press.start);
    if (phase) press.phase = phase;
  }

  /** The press moved out of a tap: what its drag does. */
  function startDrag() {
    clearTimeout(press.timer);
    const { start } = press;
    const again = followsTap(start, press.at);
    lastTap = null;
    let kind = host.dragKind(start);
    if (kind === 'pan' && again && host.box) kind = 'box';
    press.phase = { pan: 'pan', aim: 'aim', draw: 'aim' }[kind] || 'drag';
    if (kind === 'pan') host.panStart(start);
    else if (kind === 'draw') host.tap(start);
    else if (kind === 'box') host.box(start);
    else if (kind !== 'aim') host.press(start);
  }

  function tap(ev) {
    const now = Date.now();
    const idle = host.idle();
    if (idle && followsTap(ev, now)) {
      lastTap = null;
      host.doubleTap(ev);
      return;
    }
    lastTap = idle ? { ...at(ev), at: now } : null;
    host.tap(ev);
  }

  /** Let go of each finger: nothing that is in progress stays. */
  function reset() {
    if (pinching) host.pinchEnd();
    pinching = false;
    abandon();
    pointers.clear();
    downs.clear();
    lastTap = null;
    hand = null;
  }

  return {
    /** Whether this pointer's press is one of ours. */
    owns: (ev) => pointers.has(ev.pointerId),
    /** How many fingers are down. */
    count: () => pointers.size,
    reset,

    /** The pointers `ids` are gone with no event. What they began ends, and a
     *  finger that stays begins its press again. */
    lose(ids) {
      if (!ids.some((id) => pointers.has(id))) return;
      const stay = [...pointers.keys()].filter((id) => !ids.includes(id)).map((id) => downs.get(id));
      reset();
      for (const ev of stay) this.down(ev);
    },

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
      downs.set(ev.pointerId, ev);
      if (pointers.size === 1) hand = pen ? null : { at: Date.now(), most: 1 };
      else if (hand) hand.most = pointers.size;
      if (pointers.size > 1) {
        if (pointers.size > 2) return;
        const together = Date.now() - (press?.at ?? 0) < TOGETHER_MS;
        if ((press?.phase === 'aim' || press?.phase === 'drag') && host.ghost()) startGrip(ev.pointerId);
        else if (press?.phase === 'held' || (!together && ['wait', 'radial'].includes(press?.phase) && host.holds?.(press.start))) startPick(ev);
        else startPinch();
        return;
      }
      press = { id: ev.pointerId, start: ev, pen, phase: 'wait', timer: 0, last: ev, at: Date.now() };
      if (host.down(ev)) {
        press.phase = 'spent';
        hand = null;
      } else press.timer = setTimeout(hold, HOLD_MS);
    },

    move(ev) {
      if (!pointers.has(ev.pointerId)) return;
      pointers.set(ev.pointerId, at(ev));
      const down = downs.get(ev.pointerId);
      if (Math.hypot(ev.clientX - down.clientX, ev.clientY - down.clientY) > TOUCH_SLOP) hand = null;
      if (pinching) {
        if (pinchFrom && firstTwo().every((point, i) => Math.hypot(point.x - pinchFrom[i].x, point.y - pinchFrom[i].y) <= PINCH_SLOP)) return;
        pinchFrom = null;
        host.pinch(firstTwo());
        return;
      }
      if (grip) {
        if (ev.pointerId === press.id || ev.pointerId === grip.id) moveGrip(ev);
        return;
      }
      if (picker) {
        // The pinch counts from where the fingers came down.
        const from = [press.last, picker.start].map(at);
        const now = firstTwo();
        if (now.every((point, i) => Math.hypot(point.x - from[i].x, point.y - from[i].y) <= TOUCH_SLOP)) return;
        startPinch(from);
        host.pinch(now);
        return;
      }
      if (!press || press.id !== ev.pointerId) return;
      press.last = ev;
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
      if (!pointers.has(ev.pointerId)) return;
      const fingers = hand && pointers.size === 1 && hand.most > 1 && Date.now() - hand.at <= FINGERS_TAP_MS ? hand.most : 0;
      this.lift(ev);
      if (fingers) host.fingersTap?.(fingers);
    },

    lift(ev) {
      pointers.delete(ev.pointerId);
      downs.delete(ev.pointerId);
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
        press = { id: rest[0], start, pen: false, phase: 'pan', timer: 0, last: start };
        host.panStart(start);
        return;
      }
      if (grip?.id === ev.pointerId) {
        releaseGrip();
        return;
      }
      if (picker?.id === ev.pointerId) {
        picker = null;
        host.pick(press.start, ev);
        return;
      }
      if (press?.id === ev.pointerId) picker = null;
      // The finger that holds the ghost puts it down, also beside a second one.
      if (press?.id === ev.pointerId) endGrip();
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
      hand = null;
      downs.delete(ev.pointerId);
      if (pinching) {
        pinching = false;
        host.pinchEnd();
        pointers.clear();
        return;
      }
      if (grip?.id === ev.pointerId) endGrip();
      else if (picker?.id === ev.pointerId) picker = null;
      else if (press?.id === ev.pointerId) abandon();
    },
  };
}
