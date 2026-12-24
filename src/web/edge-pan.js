/**
 * The view that moves by itself when a ghost (a part to place, a move, a
 * copy, a wire on its way) is held near an edge of the canvas. It is slow:
 * the nearer to the edge, the faster, up to EDGE_SPEED, and each time it
 * starts, it takes EDGE_EASE_MS to get there. So a pointer that only
 * crosses the edge, for example from the tool rail, moves the view very little.
 *
 * `createEdgePan` gets what it needs from main.js, so that this module
 * holds only the motion.
 */

/** How near to an edge the pan starts, in px, at most this part of the canvas. */
export const EDGE_ZONE = 56;
const EDGE_ZONE_PART = 0.14;
/** The speed at the edge itself, in px of the screen per second. */
export const EDGE_SPEED = 300;
/** How long the pan takes to its speed, in ms. */
export const EDGE_EASE_MS = 500;
/** How far it goes with no move of the pointer, in lengths of the canvas: a
 *  pointer that is left at an edge does not lose the drawing. */
export const EDGE_IDLE_REACH = 1.5;
/** A frame after a pause counts as this long at most, in ms. */
const MAX_FRAME_MS = 50;

/** How fast a point `distance` px inside an edge pans, 0 to 1. It starts
 *  softly at the border of the zone; past the edge it is 1. */
function pull(distance, length) {
  const zone = Math.min(EDGE_ZONE, length * EDGE_ZONE_PART);
  const depth = Math.max(0, Math.min(1, 1 - distance / zone));
  return depth * depth;
}

/**
 * The velocity of the view, in px per second, for a pointer at `point` in
 * the clear part `area` ({ left, top, right, bottom }) of the canvas, in
 * client px. `below` is the y for the lower edge: a finger drags a ghost
 * that is above it.
 */
export function edgeVelocity({ x, y, below = y }, area) {
  const w = area.right - area.left;
  const h = area.bottom - area.top;
  if (!(w > 0 && h > 0)) return { x: 0, y: 0 };
  return {
    x: EDGE_SPEED * (pull(area.right - x, w) - pull(x - area.left, w)) + 0,
    y: EDGE_SPEED * (pull(area.bottom - below, h) - pull(y - area.top, h)) + 0,
  };
}

/**
 * The pan itself. `active(event)` tells if a ghost follows
 * the pointer of the last `event`; `area(event)` gives
 * the clear part of the canvas; `move(dx, dy, event)` moves the view by px and
 * puts the ghost under the pointer of `event` again.
 */
export function createEdgePan({ active, area, move }) {
  let last = null; // the last event of the pointer
  let frame = 0;
  let then = 0;
  let ease = 0; // 0 to 1: how far the pan is to its speed
  let left = null; // the px that it can still go with no move of the pointer

  function stop() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    ease = 0;
    last = null;
  }

  function velocity() {
    if (!last || !active(last)) return null;
    const v = edgeVelocity({ x: last.clientX, y: last.clientY, below: last.fingerY }, area(last));
    return v.x || v.y ? v : null;
  }

  function step(now) {
    frame = 0;
    const v = velocity();
    if (!v || left <= 0) { stop(); return; }
    const ms = Math.max(0, Math.min(MAX_FRAME_MS, now - then));
    then = now;
    ease = Math.min(1, ease + ms / EDGE_EASE_MS);
    const s = (ease * ease * ms) / 1000;
    left -= Math.hypot(v.x, v.y) * s;
    if (s > 0) move(v.x * s, v.y * s, last);
    // The move can end the ghost.
    if (last) frame = requestAnimationFrame(step);
  }

  return {
    /** The pointer moved: `ev` with `fingerY` when a ghost is above a finger. */
    follow(ev) {
      last = {
        type: ev.type, button: ev.button, buttons: ev.buttons, detail: ev.detail, clientX: ev.clientX, clientY: ev.clientY, fingerY: ev.fingerY,
        pointerId: ev.pointerId, pointerType: ev.pointerType, timeStamp: ev.timeStamp,
        shiftKey: ev.shiftKey, ctrlKey: ev.ctrlKey, metaKey: ev.metaKey, altKey: ev.altKey, target: ev.target, preventDefault() {},
      };
      if (!velocity()) { stop(); return; }
      const clear = area(last);
      left = EDGE_IDLE_REACH * Math.max(clear.right - clear.left, clear.bottom - clear.top);
      if (frame) return;
      then = performance.now();
      frame = requestAnimationFrame(step);
    },
    stop,
    running: () => !!frame,
  };
}
