
/**
 * Component/wire transforming. A transform is:
 *   translate(x, y) . rotate(rotation deg, multiples of 90) . scale(mirrorX, mirrorY)
 *
 * Order of application to a local point (matches SVG group transform string):
 *   1. mirror  (flip x if mirrorX, flip y if mirrorY)
 *   2. rotate  (about origin; +deg rotates +x toward +y = visually clockwise,
 *               y pointing down — matches SVG rotate())
 *   3. translate by (x, y)
 */

function turned(t, x, y) {
  const px = t.mirrorX ? -x : x;
  const py = t.mirrorY ? -y : y;
  switch (((t.rotation % 360) + 360) % 360) {
    case 90: return { x: -py, y: px };
    case 180: return { x: -px, y: -py };
    case 270: return { x: py, y: -px };
    default: return { x: px, y: py };
  }
}

export function applyTransform(t, x, y) {
  const p = turned(t, x, y);
  return { x: t.x + p.x, y: t.y + p.y };
}

/** A transform's linear part as text: the images of the unit vectors. Two
 *  transforms that turn a symbol the same way give the same text. */
export function transformTurn(t) {
  const at = { ...t, x: 0, y: 0 };
  const o = applyTransform(at, 0, 0);
  const a = applyTransform(at, 1, 0);
  const b = applyTransform(at, 0, 1);
  return `${a.x - o.x},${a.y - o.y},${b.x - o.x},${b.y - o.y}`;
}

/** Transform a unit DIRECTION vector (not a point) under a component transform:
 *  mirror (flip the affected axis) then rotate, same order as applyTransform.
 *  Translations do not affect a direction. */
export function applyDir(t, dx, dy) {
  return turned(t, dx, dy);
}

/** SVG transform attribute for a group wrapping symbol-local geometry. */
export function transformToSvg(t) {
  const s = `${t.mirrorX ? -1 : 1} ${t.mirrorY ? -1 : 1}`;
  const r = ((t.rotation % 360) + 360) % 360;
  return `translate(${t.x} ${t.y}) rotate(${r}) scale(${s})`;
}

/** Transform a local rect {x,y,w,h} into an axis-aligned world rect. */
export function transformRect(t, r) {
  const pts = [
    [r.x, r.y],
    [r.x + r.w, r.y],
    [r.x, r.y + r.h],
    [r.x + r.w, r.y + r.h],
  ].map(([x, y]) => applyTransform(t, x, y));
  return rectFromPoints(pts);
}

/** Inverse of applyTransform: the local point for a world point under t. */
export function inverseTransform(t, x, y) {
  let px = x - t.x;
  let py = y - t.y;
  const r = ((t.rotation % 360) + 360) % 360;
  if (r === 90) {
    [px, py] = [py, -px];
  } else if (r === 180) {
    [px, py] = [-px, -py];
  } else if (r === 270) {
    [px, py] = [-py, px];
  }
  if (t.mirrorX) px = -px;
  if (t.mirrorY) py = -py;
  return { x: px, y: py };
}

/** Bounding rect of a list of {x,y} points. */
export function rectFromPoints(pts) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of pts) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Union of several {x,y,w,h} rects. */
export function rectUnion(rects) {
  const pts = [];
  for (const r of rects) {
    pts.push({ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x, y: r.y + r.h }, { x: r.x + r.w, y: r.y + r.h });
  }
  return rectFromPoints(pts);
}

/** True if two rects share strictly-positive area (touching edges are NOT an overlap). */
export function rectsOverlap(a, b) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

/**
 * True if the axis-aligned segment a->b passes through the STRICT INTERIOR of
 * rect r (crossing a boundary line or ending on the boundary does not count).
 * Used to detect wires that visually run through a component's footprint.
 */
export function segmentCrossesRect(a, b, r) {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  if (a.x === b.x) {
    return x0 > r.x && x0 < r.x + r.w && y0 < r.y + r.h && y1 > r.y;
  }
  if (a.y === b.y) {
    return y0 > r.y && y0 < r.y + r.h && x0 < r.x + r.w && x1 > r.x;
  }
  return false; // route is always orthogonal
}

/** Shortest distance from point `p` to segment a-b (clamped to the segment). */
export function distanceToSegment(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Segment intersection including touching endpoints; collinear overlap
 * counts as a crossing. */
export function segmentsIntersect(a, b, c, d) {
  const orient = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const onSegment = (p, q, r) => Math.min(p.x, r.x) <= q.x && q.x <= Math.max(p.x, r.x)
    && Math.min(p.y, r.y) <= q.y && q.y <= Math.max(p.y, r.y);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSegment(a, c, b)) || (o2 === 0 && onSegment(a, d, b))
    || (o3 === 0 && onSegment(c, a, d)) || (o4 === 0 && onSegment(c, b, d));
}

/** Format a coordinate for SVG: integers stay exact, others get two decimals. */
export function fmt(n) {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

/** Point-free helper: format a point for SVG. */
export function pt(p) {
  return `${p.x} ${p.y}`;
}

/** Whether two points are the same place. */
export const samePoint = (a, b) => a.x === b.x && a.y === b.y;

/** Whether two rects {x,y,w,h} overlap or stand nearer than `gap`. */
export const rectsNearer = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
