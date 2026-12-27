/**
 * Wire hops: where the wires of two nets cross, the horizontal one goes over
 * the other in a half circle. Only the drawing has them (render.js): the
 * wires and their points do not change. It is a preference of the reader
 * (Settings → Wire hops), not a part of the design.
 */

import { GRID } from './grid.js';

/** The radius of a hop: two hops on neighbouring grid lines stay apart. */
export const HOP_RADIUS = 0.35 * GRID;

/** The runs `[key, from, to]` with the ones that touch on one line joined:
 *  key -> [[from, to]]. A wire's path can be cut at any point along it. */
function joinRuns(runs) {
  const lines = new Map();
  for (const [key, from, to] of runs) {
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push([Math.min(from, to), Math.max(from, to)]);
  }
  for (const [key, list] of lines) {
    const joined = [];
    for (const run of list.sort((a, b) => a[0] - b[0])) {
      const last = joined.at(-1);
      if (last && run[0] <= last[1]) last[1] = Math.max(last[1], run[1]);
      else joined.push([...run]);
    }
    lines.set(key, joined);
  }
  return lines;
}

/**
 * The hops of the drawn wires `nets` (a list of paths for each net): a map
 * from the level of a horizontal wire to the places on it, left to right. A
 * wire hops over the vertical and the slanted wires of the other nets that
 * go through it. Two slanted wires, as in an X, have no hop.
 */
export function wireHops(nets) {
  const flat = [];
  const others = [];
  nets.forEach((paths, net) => {
    const [across, down] = [[], []];
    for (const path of paths) for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      if (a.y === b.y) across.push([a.y, a.x, b.x]);
      else if (a.x === b.x) down.push([a.x, a.y, b.y]);
      else others.push({ net, a, b, left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) });
    }
    for (const [y, runs] of joinRuns(across)) for (const [from, to] of runs) flat.push({ net, y, from, to });
    for (const [x, runs] of joinRuns(down)) for (const [top, bottom] of runs) others.push({ net, a: { x, y: top }, b: { x, y: bottom }, left: x, right: x, top, bottom });
  });
  const hops = new Map();
  for (const { net, y, from, to } of flat) {
    for (const { net: other, a, b, left, right, top, bottom } of others) {
      if (other === net || y <= top || y >= bottom || right <= from || left >= to) continue;
      const x = a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
      if (x <= from || x >= to) continue;
      if (!hops.has(y)) hops.set(y, new Set());
      hops.get(y).add(x);
    }
  }
  return new Map([...hops].map(([y, xs]) => [y, [...xs].sort((p, q) => p - q)]));
}

/** SVG path data of the line through `points`, with the `hops` (wireHops)
 *  that have room on it. `at(x, y)` writes a point. */
export function hopPath(points, hops, at) {
  const straight = hops?.size ? points.filter((p, i) => {
    const [before, after] = [points[i - 1], points[i + 1]];
    return !before || !after || p.y !== before.y || p.y !== after.y || (p.x - before.x) * (after.x - p.x) < 0;
  }) : points;
  return straight.map((p, i) => {
    if (!i) return `M ${at(p.x, p.y)}`;
    const from = straight[i - 1];
    const way = Math.sign(p.x - from.x);
    let last = from.x;
    const arcs = (from.y === p.y && hops?.get(p.y) || [])
      .slice().sort((a, b) => way * (a - b))
      .filter((x) => {
        const room = way * (x - last) >= HOP_RADIUS && way * (p.x - x) >= HOP_RADIUS;
        if (room) last = x + way * HOP_RADIUS;
        return room;
      })
      .map((x) => `L ${at(x - way * HOP_RADIUS, p.y)} A ${at(HOP_RADIUS, HOP_RADIUS)} 0 0 ${way > 0 ? 1 : 0} ${at(x + way * HOP_RADIUS, p.y)} `);
    return `${arcs.join('')}L ${at(p.x, p.y)}`;
  }).join(' ');
}
