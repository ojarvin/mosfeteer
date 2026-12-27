/**
 * The wires' shared ink path (render.js `wire-ink`) with its pieces joined
 * where one runs on into another: a part's lead into the wire at its pin,
 * a wire into the next. Two pieces whose square caps overlap there draw the
 * same ink as one line through the point, but a viewer that smooths each
 * piece's edges on its own (some PDF viewers) paints the overlap's edge
 * twice, a bump at each pin. Joined, there is no overlap.
 *
 * Pieces join only where the ink is unchanged: end to end at one point, or
 * a lead stopped half a stroke short of the point the other starts at (its
 * cap reaching it), the two running straight on or turning a right angle
 * (a mitre there covers what the two caps did); and only where exactly two
 * ends meet -- three or more are a junction, and stay as they are.
 */

const round = (v) => Math.round(v * 100) / 100;
const key = (p) => `${round(p.x)},${round(p.y)}`;

/** The polylines of SVG path data made of M and L commands; null for any
 *  other command (that path is left as it is). */
function polylines(d) {
  const tokens = String(d).trim().split(/[\s,]+/).filter(Boolean);
  const lines = [];
  for (let i = 0; i < tokens.length;) {
    const command = tokens[i];
    if (command !== 'M' && command !== 'L') return null;
    const p = { x: Number(tokens[i + 1]), y: Number(tokens[i + 2]) };
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (command === 'M') lines.push([p]);
    else if (lines.length) lines.at(-1).push(p);
    else return null;
    i += 3;
  }
  return lines.filter((line) => line.length >= 2);
}

/** An end of a line: its point, the way it points out, and where its
 *  square cap reaches. */
function lineEnd(line, index, atStart, half) {
  const p = atStart ? line[0] : line.at(-1);
  const q = atStart ? line[1] : line.at(-2);
  const length = Math.hypot(p.x - q.x, p.y - q.y) || 1;
  const out = { x: (p.x - q.x) / length, y: (p.y - q.y) / length };
  const reach = { x: p.x + out.x * half, y: p.y + out.y * half };
  // The keys of its point and its reach, made one time.
  return { index, atStart, p, out, reach, pKey: key(p), reachKey: key(reach) };
}

/** Whether ends `a` and `b` meet as one line can pass through: where
 *  they meet, and that their directions are straight on or a right angle. */
function meeting(a, b) {
  const dot = a.out.x * b.out.x + a.out.y * b.out.y;
  // Straight on: the outward directions are opposite. A right angle: square.
  const straight = Math.abs(dot + 1) < 1e-6;
  const square = Math.abs(dot) < 1e-6;
  if (!straight && !square) return false;
  // At one point, or one stops half a stroke short of the other's point,
  // its cap reaching it.
  return a.pKey === b.pKey || a.reachKey === b.pKey || b.reachKey === a.pKey;
}

/**
 * Join the pieces of `ds` (path data strings of one ink path, square caps,
 * stroke `width`) into as few lines as the ink allows. Returns path data,
 * each line written by `toPath`.
 */
export function joinInkPaths(ds, width, toPath = lineD) {
  const half = width / 2;
  const kept = [];
  const lines = [];
  for (const d of ds) {
    const parsed = polylines(d);
    if (parsed) lines.push(...parsed);
    else kept.push(d);
  }
  if (!(half > 0)) return [...kept, ...lines.map((line) => toPath(line))].join(' ');
  // Each end. Its point and the reach of its cap find it.
  const ends = lines.flatMap((line, index) => [lineEnd(line, index, true, half), lineEnd(line, index, false, half)]);
  const byPoint = new Map();
  const at = (k) => {
    let list = byPoint.get(k);
    if (!list) byPoint.set(k, (list = []));
    return list;
  };
  for (const end of ends) {
    at(end.pKey).push(end);
    if (end.reachKey !== end.pKey) at(end.reachKey).push(end);
  }
  // The one other end an end can join, if there is exactly one. Any other
  // end at the same point makes it a junction.
  const partners = new Map();
  const partner = (end) => {
    if (partners.has(end)) return partners.get(end);
    const near = new Set([...(byPoint.get(end.pKey) || []), ...(byPoint.get(end.reachKey) || [])]);
    near.delete(end);
    const [only] = near;
    const found = near.size === 1 && meeting(end, only) ? only : null;
    partners.set(end, found);
    return found;
  };
  const links = new Map();
  for (const end of ends) {
    const other = partner(end);
    if (other && other.index !== end.index && partner(other) === end) links.set(end, other);
  }
  // Walk each chain from an end with no link (or any end of a loop).
  const endOf = (index, atStart) => ends[index * 2 + (atStart ? 0 : 1)];
  const used = new Set();
  const out = [];
  const walk = (index, fromStart) => {
    const points = [];
    let current = index;
    let enterAtStart = fromStart;
    while (current !== null && !used.has(current)) {
      used.add(current);
      const line = enterAtStart ? lines[current] : [...lines[current]].reverse();
      points.push(...line);
      const exit = endOf(current, !enterAtStart);
      const next = links.get(exit);
      // From one end's point straight on to the other's: the short one's
      // cap reached it, so the ink is the same.
      if (!next || used.has(next.index)) break;
      current = next.index;
      enterAtStart = next.atStart;
    }
    return points;
  };
  for (let index = 0; index < lines.length; index++) {
    if (used.has(index)) continue;
    const startFree = !links.has(endOf(index, true));
    const endFree = !links.has(endOf(index, false));
    if (!startFree && !endFree) continue; // in a loop or mid-chain; later
    out.push(walk(index, startFree));
  }
  // Loops left: walked from anywhere, left open (the caps close them).
  for (let index = 0; index < lines.length; index++) if (!used.has(index)) out.push(walk(index, true));
  return [...kept, ...out.map((points) => toPath(dropRepeats(points)))].join(' ');
}

function dropRepeats(points) {
  return points.filter((p, i) => i === 0 || key(p) !== key(points[i - 1]));
}

const fmt = (v) => String(round(v));
function lineD(points) {
  return points.map((p, i) => `${i ? 'L' : 'M'} ${fmt(p.x)} ${fmt(p.y)}`).join(' ');
}
