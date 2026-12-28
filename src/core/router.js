import { GRID, snap } from './grid.js';
import { gridSteps, junctionPoints, normalizeBranches, pointKey, reduceBranches } from './wiring.js';
import { rectFromPoints, samePoint } from './geometry.js';

/**
 * Auto-routing helpers. All returned points are snapped to the 40-unit grid.
 */

function snapP(p) {
  return { x: snap(p.x), y: snap(p.y) };
}

/**
 * Collapse a polyline: drop consecutive duplicates and any point that is
 * collinear with its neighbors (so output is the minimal list of corners).
 */
function compressElbow(pts) {
  const out = [];
  for (const p of pts) {
    const q = { x: snap(p.x), y: snap(p.y) };
    const last = out[out.length - 1];
    if (last && last.x === q.x && last.y === q.y) continue;
    out.push(q);
  }
  for (let i = out.length - 2; i > 0; i--) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) {
      out.splice(i, 1);
    }
  }
  return out;
}

/** Simple auto-router: connects ordered points with orthogonal Manhattan
 *  segments; corners land on a grid-snapped midpoint. Used for the two-point
 *  previews and the degenerate fallbacks below. */
export function autoRoute(points) {
  if (points.length === 0) return [];
  if (points.length === 1) return [{ x: snap(points[0].x), y: snap(points[0].y) }];
  if (points.length === 2) return pruneRoute(simpleAutoRoute(points), points);
  // 3+ terminals: exact rectilinear Steiner minimum tree (see steiner.js section).
  return steinerRoute(points);
}

function simpleAutoRoute(points) {
  const out = [{ x: points[0].x, y: points[0].y }];
  for (let i = 1; i < points.length; i++) {
    const a = out[out.length - 1];
    const b = points[i];
    if (a.x === b.x && a.y === b.y) continue;
    if (a.x === b.x || a.y === b.y) {
      out.push({ x: b.x, y: b.y });
      continue;
    }
    // L-shaped bend. Prefer a corner on the horizontal span.
    const cx = snap((a.x + b.x) / 2);
    if (cx === a.x || cx === b.x) {
      // degenerate (adjacent columns) -> corner on the vertical span instead
      const cy = snap((a.y + b.y) / 2);
      if (cy === a.y || cy === b.y) {
        out.push({ x: b.x, y: b.y });
        continue;
      }
      out.push({ x: a.x, y: cy }, { x: b.x, y: cy }, { x: b.x, y: b.y });
      continue;
    }
    out.push({ x: cx, y: a.y }, { x: cx, y: b.y }, { x: b.x, y: b.y });
  }
  return out;
}

/** Remove non-terminal 180-degree stubs and closed loops from a route. */
function pruneRoute(points, protectedPoints = []) {
  const protectedSet = new Set(protectedPoints.map((p) => `${snap(p.x)},${snap(p.y)}`));
  const out = points.map(snapP);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 1; i < out.length - 1; i++) {
      if (!samePoint(out[i - 1], out[i + 1])) continue;
      const key = `${out[i].x},${out[i].y}`;
      if (protectedSet.has(key)) continue;
      out.splice(i, 2);
      changed = true;
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Multi-terminal net routing: rectilinear Steiner minimum tree (RSMT) over the
// coarse 40-grid with obstacle avoidance. This is the exact version of the
// "rat nest" router: Dreyfus–Wagner subset DP on a grid graph whose vertices
// are each cell of the terminals' padded bounding box; edge cost is one cell
// plus tiny tie-break penalties that prefer pin-conformity and label clearance.
// The DP minimizes total length; visible candidate routes prioritize fewer bends
// before comparing lengths. Nets too large for the exponential DP fall back to
// the classic MST-of-shortest-paths Steiner approximation, so any net is
// routable.
// ---------------------------------------------------------------------------

// Pin-conformity penalties for the first/last segment of a net. Leaving a pin
// sideways (perpendicular to its direction) is the worst offence — it sends the
// wire along the component's pin row (the "pin-row trunk" anti-pattern) — so it
// costs CONFORM_SIDE cells. Heading straight opposite the outward direction
// (into/through the body side) is less bad but still penalized. The exact DP
// minimizes total length, so a conforming route that is a few cells longer wins
// whenever the sideways shortcut is not worth the penalty.
const CONFORM_SIDE = 30; // first/last segment perpendicular to the pin direction
const CONFORM_OPP = 8; // first/last segment heading opposite the pin direction
const LABEL_EPS = 0.1; // soft: prefer channels one cell clear of label boxes
// Each cell of wire that runs beside a block-diagram or signal-flow body,
// within two cells of it, costs half a cell more. A tree then takes a short
// detour for two cells of room, as smartRoute's roomScore does: a bar six
// cells along a pair of blocks costs three cells, one segment's ROOM_COST.
const ROOM_EDGE_COST = 0.5;
// A wire through the text of a label costs four cells for each cell of it: a
// wire goes around a name when it can.
const THROUGH_LABEL_COST = 4;
// Four cells beside the wire of a different net cost more than the two cells
// that a loop needs to go one cell farther out.
const BESIDE_WIRE_COST = 0.75;
// The length, in cells, that a wire can get for each bend that it loses.
const CELLS_PER_BEND = 2;
// The length, in cells, that a wire can get for each wire of a different net
// that it then does not cross.
const CELLS_PER_CROSSING = 2;
// A corner on the corner of a different net looks like a connection: a wire
// goes this many cells farther for each of its two edges there.
const TOUCH_COST = 4;
// A wire along the one cell in front of the pin of a different net leaves no
// way out for that pin: it goes this many cells farther to stay clear.
const CLOSED_COST = 4;

/** Minimal binary heap for Dijkstra's relaxation loop: `push(priority, value)`,
 *  and `pop()` gives the `[priority, value]` of the least priority. */
export class MinHeap {
  constructor() {
    this.a = [];
  }
  get size() {
    return this.a.length;
  }
  push(prio, val) {
    const a = this.a;
    a.push([prio, val]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** Multi-source Dijkstra over the grid graph. `initDist[v]` seeds each source
 *  (single source = terminal escape; many sources = one per split vertex of the
 *  Steiner DP). Returns final distances and a predecessor pointer per vertex. */
function gridDijkstra(initDist, adj, V, canceled = () => false) {
  const dist = new Float64Array(V);
  const par = new Int32Array(V).fill(-1);
  const heap = new MinHeap();
  for (let v = 0; v < V; v++) {
    dist[v] = initDist[v];
    if (initDist[v] !== Infinity) heap.push(initDist[v], v);
  }
  let work = 0;
  while (heap.size) {
    if ((work++ & 255) === 0 && canceled()) return null;
    const [d, v] = heap.pop();
    if (d > dist[v]) continue;
    for (const e of adj[v]) {
      const nd = d + e.w;
      if (nd < dist[e.to]) {
        dist[e.to] = nd;
        par[e.to] = v;
        heap.push(nd, e.to);
      }
    }
  }
  return { dist, par };
}

/** Weight of a one-cell grid step, or null when the step is illegal: it can
 *  run through a body interior, pass within a grid cell of a body (unless it is
 *  the valid one-cell pin leg), or lie on top of an existing wire. Legal steps cost
 *  one cell, plus tiny penalties that break length-ties toward pin-conformity
 *  and label clearance. */
function gatePassageAt(point, env) {
  return (env.gatePassages || []).find((passage) =>
    passage.point.x === point.x && passage.point.y === point.y
  );
}

function pointOnSegment(point, a, b) {
  return point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x) &&
    point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y);
}

/** Whether the edge a-b runs in parallel to the segment c-d, less than two
 *  cells beside it. */
function besideWire(a, b, c, d) {
  const [side, along] = a.x === b.x && c.x === d.x ? ['x', 'y'] : a.y === b.y && c.y === d.y ? ['y', 'x'] : [];
  if (!side) return false;
  const apart = Math.abs(a[side] - c[side]);
  return apart > 0 && apart < 2 * STEP
    && Math.min(a[along], b[along]) < Math.max(c[along], d[along]) && Math.max(a[along], b[along]) > Math.min(c[along], d[along]);
}

/** A shared MOS gate bus can cross its own transistor bodies, but only along
 * the gate axis and only when the segment touches that component's gate pin. */
export function gateBodyCrossingAllowed(a, b, r, env = {}) {
  const passages = env.gatePassages || [];
  if (passages.length < 2) return false;
  return passages.some((passage) => {
    if (passage.rect.x !== r.x || passage.rect.y !== r.y ||
        passage.rect.w !== r.w || passage.rect.h !== r.h) return false;
    if (!pointOnSegment(passage.point, a, b)) return false;
    const horizontal = passage.dir.x !== 0;
    return horizontal ? a.y === passage.point.y && b.y === passage.point.y
      : a.x === passage.point.x && b.x === passage.point.x;
  });
}

function gatePinAllowsDirection(point, direction, env, source) {
  const passage = gatePassageAt(point, env);
  if (!passage) return false;
  return source
    ? direction.x === -passage.dir.x && direction.y === -passage.dir.y
    : direction.x === passage.dir.x && direction.y === passage.dir.y;
}

function terminalEdgeValid(a, b, env) {
  const pins = env.pins || new Map();
  const aPin = pins.get(`${a.x},${a.y}`);
  const bPin = pins.get(`${b.x},${b.y}`);
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  if (aPin && (dx !== aPin.x || dy !== aPin.y) &&
      !gatePinAllowsDirection(a, { x: dx, y: dy }, env, true)) return false;
  if (bPin && (dx !== -bPin.x || dy !== -bPin.y) &&
      !gatePinAllowsDirection(b, { x: dx, y: dy }, env, false)) return false;
  return true;
}

function edgeWeight(a, b, env) {
  const pins = env.pins || new Map();
  const aPin = pins.get(`${a.x},${a.y}`);
  const bPin = pins.get(`${b.x},${b.y}`);
  if (!terminalEdgeValid(a, b, env)) return null;
  for (const r of env.rects || []) {
    if (segThroughInterior(a, b, r) && !gateBodyCrossingAllowed(a, b, r, env)) return null;
  }
  for (const r of env.rects || []) {
    if (gateBodyCrossingAllowed(a, b, r, env)) continue;
    if (segRectDist(a, b, r) < STEP) {
      const aOk = aPin && onBodyBoundary(a, r);
      const bOk = bPin && onBodyBoundary(b, r);
      if (!aOk && !bOk) return null;
    }
  }
  for (const wire of env.wires || []) {
    for (let i = 1; i < wire.length; i++) {
      if (overlapSpan(a, b, wire[i - 1], wire[i])) return null;
    }
  }
  let w = 1;
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  // Valid edges leave a pin in its outward direction. Keep the conformance
  // scoring for the remaining non-terminal choices.
  if (aPin) {
    if (dx === -aPin.x && dy === -aPin.y) w += CONFORM_OPP;
    else if (dx !== aPin.x || dy !== aPin.y) w += CONFORM_SIDE;
  }
  // Valid edges enter a pin from its outward side. Keep the conformance scoring
  // for the remaining non-terminal choices.
  if (bPin) {
    if (dx === bPin.x && dy === bPin.y) w += CONFORM_OPP;
    else if (dx !== -bPin.x || dy !== -bPin.y) w += CONFORM_SIDE;
  }
  let label = 0;
  for (const lr of env.labelRects || []) {
    if (segRectDist(a, b, lr) >= STEP) continue;
    // Through the text is worse than beside it.
    label = Math.max(label, segRectDist(a, b, lr) === 0 ? THROUGH_LABEL_COST : LABEL_EPS);
  }
  w += label;
  // One cell beside the wire of a different net: two cells look better.
  if ((env.wires || []).some((wire) => wire.some((q, i) => i && besideWire(a, b, wire[i - 1], q)))) w += BESIDE_WIRE_COST;
  if (passesAlongside(a, b, env.roomRects)) w += ROOM_EDGE_COST;
  for (const p of [a, b]) {
    const kind = env.foreign?.get(pointKey(p));
    if (kind) w += kind === 'cross' ? CELLS_PER_CROSSING / 2 : TOUCH_COST;
    if (closesPin(p, env)) w += CLOSED_COST / 2;
  }
  return w;
}

/** Whether a wire at `p` is in the cell in front of the pin of a different
 *  net that has no wire there yet. */
function closesPin(p, env) {
  if (env.foreign?.has(pointKey(p))) return false;
  return env.exits?.get(`${p.x},${p.y}`)?.some((pin) => !env.own?.has(pin)) ?? false;
}

/** Whether the edge a-b runs beside one of `rects` within two cells: along
 *  its side, not aimed at it (a pin's leg is aimed at its body). */
function passesAlongside(a, b, rects = []) {
  for (const r of rects) {
    if (segRectDist(a, b, r) >= 2 * STEP) continue;
    const aimed = a.y === b.y ? a.y >= r.y && a.y <= r.y + r.h : a.x >= r.x && a.x <= r.x + r.w;
    if (!aimed) return true;
  }
  return false;
}

/** The side, in cells, of the tiles that buildGridGraph gives its obstacles. */
const TILE = 6;

/** Build the coarse-grid graph over cell rows y0..y1 × cols x0..x1 (inclusive).
 *  Terminals are grid points; the graph's vertices are each grid cell in the
 *  rectangle, edges are the legal one-cell steps. */
function buildGridGraph(x0, y0, x1, y1, terminals, env, canceled = () => false) {
  const W = x1 - x0 + 1;
  const H = y1 - y0 + 1;
  const V = W * H;
  const id = (x, y) => (y - y0) * W + (x - x0);
  const px = (v) => ({ x: (v % W + x0) * GRID, y: (Math.floor(v / W) + y0) * GRID });
  const adj = new Array(V);
  for (let i = 0; i < V; i++) adj[i] = [];
  // Each edge reads only the bodies and the wire segments near its tile.
  const segments = { ...env, wires: (env.wires || []).flatMap((wire) => wire.slice(1).map((p, i) => [wire[i], p])) };
  const tiles = new Map();
  const tileEnv = (cx, cy) => {
    const [tx, ty] = [Math.floor((cx - x0) / TILE), Math.floor((cy - y0) / TILE)];
    const key = ty * W + tx;
    if (!tiles.has(key)) tiles.set(key, envNear(segments, { x: (x0 + tx * TILE) * GRID, y: (y0 + ty * TILE) * GRID, w: TILE * GRID, h: TILE * GRID }));
    return tiles.get(key);
  };
  const tryEdge = (ax, ay, bx, by) => {
    const w = edgeWeight({ x: ax * GRID, y: ay * GRID }, { x: bx * GRID, y: by * GRID }, tileEnv(ax, ay));
    if (w === null) return;
    const ia = id(ax, ay);
    const ib = id(bx, by);
    adj[ia].push({ to: ib, w });
    adj[ib].push({ to: ia, w });
  };
  let work = 0;
  for (let cy = y0; cy <= y1; cy++) {
    for (let cx = x0; cx <= x1; cx++) {
      if ((work++ & 255) === 0 && canceled()) return null;
      if (cx < x1) tryEdge(cx, cy, cx + 1, cy);
      if (cy < y1) tryEdge(cx, cy, cx, cy + 1);
    }
  }
  return {
    V,
    adj,
    id,
    px,
    // The cost of the edge between two adjacent vertices, Infinity for none.
    cost: (a, b) => adj[a].find((edge) => edge.to === b)?.w ?? Infinity,
    terminalIds: terminals.map((p) => id(Math.round(p.x / GRID), Math.round(p.y / GRID))),
    cells: [x0, y0, x1, y1],
    box: { x: x0 * GRID, y: y0 * GRID, w: (x1 - x0) * GRID, h: (y1 - y0) * GRID },
  };
}

function graphConnected(adj, V, terminalIds, canceled = () => false) {
  const seen = new Array(V).fill(false);
  const stack = [terminalIds[0]];
  seen[terminalIds[0]] = true;
  let work = 0;
  while (stack.length) {
    if ((work++ & 255) === 0 && canceled()) return false;
    const v = stack.pop();
    for (const e of adj[v]) {
      if (!seen[e.to]) {
        seen[e.to] = true;
        stack.push(e.to);
      }
    }
  }
  return terminalIds.every((t) => seen[t]);
}

function bitIndex(mask) {
  return 31 - Math.clz32(mask);
}

function segKey(a, b) {
  return `${Math.min(a, b)}|${Math.max(a, b)}`;
}

/** Dreyfus–Wagner subset DP: g[mask][v] is the cost of the cheapest tree that
 *  connects the terminals of `mask` and passes through vertex v. Single-terminal
 *  masks seed with a plain Dijkstra; larger masks split into two subsets at a
 *  shared vertex, then relax with a multi-source Dijkstra. Parent/split records
 *  are kept so the optimal tree can be reconstructed edge by edge. */
function steinerDP(graph, terminals, canceled = () => false) {
  const { V, adj, terminalIds } = graph;
  const m = terminals.length;
  const FULL = (1 << m) - 1;
  const g = new Array(1 << m);
  const par = new Array(1 << m);
  for (let i = 0; i < m; i++) {
    if (canceled()) return null;
    const init = new Float64Array(V).fill(Infinity);
    init[terminalIds[i]] = 0;
    const r = gridDijkstra(init, adj, V, canceled);
    if (!r) return null;
    g[1 << i] = r.dist;
    par[1 << i] = r.par;
  }
  const splitA = new Array(1 << m);
  let work = 0;
  for (let mask = 1; mask < (1 << m); mask++) {
    if ((mask & (mask - 1)) === 0) continue; // single-bit masks are seeded above
    const h = new Float64Array(V).fill(Infinity);
    const sa = new Int32Array(V).fill(-1);
    const low = mask & -mask;
    // Each unordered pair of proper subsets {A, mask\A} is visited one time by only
    // iterating the submasks that contain the lowest set bit.
    for (let sub = (mask - 1) & mask; sub; sub = (sub - 1) & mask) {
      if (!(sub & low)) continue;
      const gA = g[sub];
      const gB = g[mask ^ sub];
      for (let v = 0; v < V; v++) {
        if ((work++ & 255) === 0 && canceled()) return null;
        const s = gA[v] + gB[v];
        if (s < h[v]) {
          h[v] = s;
          sa[v] = sub;
        }
      }
    }
    const r = gridDijkstra(h, adj, V, canceled);
    if (!r) return null;
    g[mask] = r.dist;
    par[mask] = r.par;
    splitA[mask] = sa;
  }
  let bestRoot = 0;
  let bestCost = Infinity;
  const gFull = g[FULL];
  for (let v = 0; v < V; v++) {
    if ((work++ & 255) === 0 && canceled()) return null;
    if (gFull[v] < bestCost) {
      bestCost = gFull[v];
      bestRoot = v;
    }
  }
  const segs = new Set();
  const rec = (mask, v) => {
    if ((mask & (mask - 1)) === 0) {
      const target = terminalIds[bitIndex(mask)];
      const pm = par[mask];
      let cur = v;
      let guard = 0;
      while (cur !== target && guard++ < V) {
        const p = pm[cur];
        if (p === -1) break;
        segs.add(segKey(cur, p));
        cur = p;
      }
      return;
    }
    const pm = par[mask];
    if (pm[v] === -1) {
      const A = splitA[mask][v];
      if (A === -1) return;
      rec(A, v);
      rec(mask ^ A, v);
    } else {
      segs.add(segKey(v, pm[v]));
      rec(mask, pm[v]);
    }
  };
  rec(FULL, bestRoot);
  return segs;
}

/** Turn a polyline's grid edges into a bend count. */
function bendCount(path) {
  let bends = 0;
  let previous = null;
  for (let i = 1; i < path.length; i++) {
    const current = path[i - 1].x === path[i].x ? 'v' : 'h';
    if (previous && current !== previous) bends++;
    previous = current;
  }
  return bends;
}

/** Replace a shortest staircase between two branch points with an equally
 * short route having fewer bends when the routing environment permits it. */
/** The cost of an orthogonal path in the grid graph: its length, and what its
 *  cells near labels, wires, and blocks add. */
function pathWeight(path, env) {
  return path.slice(1).reduce((sum, p, i) => sum + gridSteps(path[i], p).reduce((part, [a, b]) => part + (edgeWeight(a, b, env) ?? Infinity), 0), 0);
}

function simplifyBranch(path, env) {
  if (!path || path.length < 3) return path;
  let candidate = smartRoute(path[0], path[path.length - 1], env);
  if (!candidate || candidate.length < 2) return path;
  // With two bends, a row or a column of the path itself can have more room.
  if (bendCount(candidate) === 2 && bendCount(path) > 2) {
    const [from, to] = [path[0], path.at(-1)];
    const loops = path.slice(1, -1).flatMap(({ x, y }) => [
      [from, { x, y: from.y }, { x, y: to.y }, to],
      [from, { x: from.x, y }, { x: to.x, y }, to],
    ]).map(compressElbow).filter((loop) => bendCount(loop) === 2 && hardSafe(loop, env));
    for (const loop of loops) if (pathWeight(loop, env) < pathWeight(candidate, env)) candidate = loop;
  }
  const oldLength = routeLength(path);
  const newLength = routeLength(candidate);
  const oldBends = bendCount(path);
  const newBends = bendCount(candidate);
  if (newBends < oldBends || (newBends === oldBends && newLength < oldLength && pathWeight(candidate, env) <= pathWeight(path, env))) {
    return candidate;
  }
  return path;
}
/** Turn a Steiner tree's segment set into renderable branches. Branch points are
 *  the terminals plus each vertex whose degree differs from 2; each maximal
 *  chain between two branch points becomes one polyline (collinear cells
 *  compressed away). */
function branchesFromSegments(segs, graph, allTerminalPts, env) {
  const { id, px } = graph;
  if (segs.size === 0) return [];
  const adj = new Map();
  const add = (a, b) => {
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);
    adj.get(a).push(b);
    adj.get(b).push(a);
  };
  for (const key of segs) {
    const [a, b] = key.split('|').map(Number);
    add(a, b);
  }
  const branchPts = new Set();
  for (const p of allTerminalPts) branchPts.add(id(Math.round(p.x / GRID), Math.round(p.y / GRID)));
  for (const [v, nbrs] of adj) if (nbrs.length !== 2) branchPts.add(v);
  const visited = new Set();
  const branches = [];
  for (const v of branchPts) {
    for (const u of adj.get(v) || []) {
      const ek = segKey(v, u);
      if (visited.has(ek)) continue;
      visited.add(ek);
      const poly = [v, u];
      let prev = v;
      let cur = u;
      while (!branchPts.has(cur)) {
        const next = (adj.get(cur) || []).find((n) => n !== prev);
        if (next === undefined) break;
        visited.add(segKey(cur, next));
        poly.push(next);
        prev = cur;
        cur = next;
      }
      const points = compressElbow(poly.map(px));
      branches.push(simplifyBranch(points, env));
    }
  }
  return branches;
}

/**
 * Route a multi-terminal net as a rectilinear Steiner minimum tree (see above),
 * honoring the routing environment (component bodies are hard one-cell-clear
 * obstacles, labels steer softly, wires must not be collinearly overlapped).
 * Returns the renderable branch polylines. Nets too large for the exact DP fall
 * back to the MST-of-shortest-paths approximation, so any net is routable.
 */
export function steinerBranches(terminals, env = { rects: [], pins: new Map(), wires: [], labelRects: [] }) {
  env = { ...env, foreign: env.foreign ?? foreignPoints(env.wires), own: new Set(terminals.map((p) => `${snap(p.x)},${snap(p.y)}`)) };
  const pts = terminals.map(snapP);
  const unique = [];
  const toUnique = [];
  for (const p of pts) {
    let idx = unique.findIndex((q) => q.x === p.x && q.y === p.y);
    if (idx === -1) {
      idx = unique.length;
      unique.push({ x: p.x, y: p.y });
    }
    toUnique.push(idx);
  }
  const k = unique.length;
  if (k <= 1) return [];
  if (k === 2) {
    const path = pairRoute(unique[0], unique[1], env);
    return path && path.length >= 2 ? [path] : [];
  }
  const canceled = () => env?.signal?.aborted || env?.canceled?.() === true;
  const tree = steinerTree(unique, env);
  if (!tree) {
    // Cancellation skips the pairwise fallback and keeps a connected chain.
    if (canceled()) {
      const paths = [];
      for (let i = 1; i < k; i++) {
        const path = smartRoute(unique[i - 1], unique[i], env);
        if (path && path.length >= 2) paths.push(path);
      }
      return reduceBranches(paths, unique, false, { prune: true });
    }
    // Exact DP out of budget or the region never connected: 2-approximation
    // through the MST of all pairwise shortest paths (reduceBranches does Kruskal).
    const paths = [];
    for (let i = 0; i < k; i++) {
      for (let j = i + 1; j < k; j++) {
        const path = smartRoute(unique[i], unique[j], env);
        if (path && path.length >= 2) paths.push(path);
      }
    }
    return reduceBranches(paths, unique, false, { prune: true });
  }
  const { graph } = tree;
  const near = envNear(env, graph.box);
  // The shortest tree and the trees with one straight trunk get the same
  // finish, and the drawing with the least length and the fewest bends wins.
  let best = null;
  let bestScore = null;
  const seen = new Set();
  for (const segs of [tree.segs, ...trunkTrees(graph, near)]) {
    const straight = straightenBars(centreBars(segs, graph, near), graph);
    const finished = withoutStubs(centreRungs(centreBars(withoutStubs(straight, graph), graph, near), graph), graph);
    const key = [...finished].sort().join();
    if (seen.has(key)) continue;
    seen.add(key);
    const branches = centreJogs(branchesFromSegments(finished, graph, pts, env), env);
    const bends = branches.reduce((sum, path) => sum + bendCount(path), 0);
    // A bar in the middle can make the wire longer. That is no reason to use a different tree.
    const length = (edges) => [...edges].reduce((sum, key) => sum + graph.cost(...key.split('|').map(Number)), 0);
    const drawn = branches.reduce((sum, path) => sum + pathWeight(path, near), 0);
    const score = [Math.min(length(segs), length(withoutStubs(straight, graph)), drawn) + branches.reduce((sum, path) => sum + shortEnds(path, env), 0)
      + BACK_GATE_COST * backGates(branches, env) + TREE_CELLS_PER_BEND * bends, bends, drawn];
    if (!best || cmpScore(score.map((n) => Math.round(n * 1e4)), bestScore.map((n) => Math.round(n * 1e4))) < 0) [best, bestScore] = [branches, score];
  }
  return best;
}

/** A segment set without the ends that go to no pin. */
function withoutStubs(segs, graph) {
  const pins = new Set(graph.terminalIds);
  const ends = new Map();
  for (const key of segs) for (const v of key.split('|').map(Number)) ends.set(v, [...(ends.get(v) ?? []), key]);
  const out = new Set(segs);
  const loose = [...ends.keys()].filter((v) => ends.get(v).length === 1 && !pins.has(v));
  while (loose.length) {
    const v = loose.pop();
    const [key] = ends.get(v);
    if (!key || !out.delete(key)) continue;
    const other = key.split('|').map(Number).find((q) => q !== v);
    ends.set(other, ends.get(other).filter((k) => k !== key));
    if (ends.get(other).length === 1 && !pins.has(other)) loose.push(other);
  }
  return out;
}

/** What the ends of a wire cost that turn one cell from the pin of a block or
 *  a signal-flow part: an arrowhead needs two cells. */
function shortEnds(path, env) {
  const cells = (a, b) => (Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / GRID;
  const short = (pin, next) => (env.roomPins?.has(pointKey(pin)) && cells(pin, next) < 2 ? SHORT_END_COST : 0);
  return short(path[0], path[1]) + short(path.at(-1), path.at(-2));
}
const SHORT_END_COST = 2;

/** How many gates get their wire only from the back, through the transistor,
 *  where that wire does not go straight on to a different gate. */
function backGates(branches, env) {
  const segments = branches.flatMap((path) => path.slice(1).map((p, i) => [path[i], p]));
  const passages = env.gatePassages || [];
  return passages.filter(({ point, dir }) => {
    const reach = (sign) => {
      let end = point;
      const beyond = (p) => (p.x - end.x) * dir.x * sign + (p.y - end.y) * dir.y * sign;
      const inLine = (p) => (dir.x ? p.y === point.y : p.x === point.x);
      for (let next; ; end = next) {
        next = segments.filter(([a, b]) => inLine(a) && inLine(b) && pointOnSegment(end, a, b)).flat().find((p) => beyond(p) > 0);
        if (!next) return end;
      }
    };
    const back = reach(-1);
    return samePoint(reach(1), point) && !samePoint(back, point)
      && !passages.some((other) => !samePoint(other.point, point) && pointOnSegment(other.point, point, back));
  }).length;
}
const BACK_GATE_COST = 8;

/** The length, in cells, that a tree can get for each bend that it loses. */
const TREE_CELLS_PER_BEND = 4;
/** How far outside its pins a trunk can go, in cells, and how many trunks on
 *  each axis get the full finish. */
const TRUNK_OUTSIDE = 4;
const TRUNKS = 2;
/** How many columns in front of a pin its leg can turn in. */
const TRUNK_TURNS = 4;

/**
 * The trees with one straight trunk: a row or a column that each pin joins
 * with a straight leg, or with one bend from a pin that points along the
 * trunk. The shortest tree is one of many, and often has more bends than
 * these. Returns the segment sets of the best trunks on each axis.
 */
function trunkTrees(graph, env) {
  const { id, px, cost } = graph;
  const cells = graph.terminalIds.map((v) => { const p = px(v); return [p.x / GRID, p.y / GRID]; });
  const pins = cells.map(([x, y]) => env.pins?.get(`${x * GRID},${y * GRID}`));
  const out = [];
  for (const along of [0, 1]) {
    const across = 1 - along;
    const at = (u, w) => (along === 0 ? id(u, w) : id(w, u));
    const [lo, hi] = [graph.cells[across], graph.cells[across + 2]];
    const [low, high] = [Math.min(...cells.map((c) => c[across])), Math.max(...cells.map((c) => c[across]))];
    const price = (from, to, vertex) => {
      let total = 0;
      for (let k = from; k !== to; k += Math.sign(to - from)) total += cost(vertex(k), vertex(k + Math.sign(to - from)));
      return total;
    };
    // Where the leg of a pin that points along the trunk turns: the column
    // with the least cost, one to some cells from the pin.
    const turnAt = (u, from, w, side, first) => {
      let best = u + side * first;
      let least = Infinity;
      for (let n = first; n < first + TRUNK_TURNS; n++) {
        const join = u + side * n;
        if (join < graph.cells[along] || join > graph.cells[along + 2]) break;
        // The trunk gets longer too.
        const total = price(u, join, (k) => at(k, from)) + price(from, w, (k) => at(join, k)) + n;
        if (total < least) [best, least] = [join, total];
      }
      return best;
    };
    const found = [];
    for (let w = Math.max(lo, low - TRUNK_OUTSIDE); w <= Math.min(hi, high + TRUNK_OUTSIDE); w++) {
      const segs = new Set();
      let sum = 0;
      let bends = 0;
      const run = (from, to, vertex) => {
        for (let k = from; k !== to; k += Math.sign(to - from)) {
          const [a, b] = [vertex(k), vertex(k + Math.sign(to - from))];
          const key = segKey(a, b);
          if (!segs.has(key)) sum += cost(a, b);
          segs.add(key);
        }
      };
      const joins = [];
      cells.forEach((cell, i) => {
        const [u, from] = [cell[along], cell[across]];
        const dir = pins[i];
        const [sideways, straight] = dir ? (along === 0 ? [dir.x, dir.y] : [dir.y, dir.x]) : [0, 0];
        let join = u;
        if (sideways && from !== w) {
          join = turnAt(u, from, w, sideways, env.roomPins?.has(`${cell[0] * GRID},${cell[1] * GRID}`) ? 2 : 1);
          run(u, join, (k) => at(k, from));
          bends++;
        } else if (straight && from !== w && Math.sign(w - from) !== straight) sum = Infinity;
        if (sum < Infinity) run(from, w, (k) => at(join, k));
        joins.push(join);
      });
      if (!(sum < Infinity)) continue;
      const [first, last] = [Math.min(...joins), Math.max(...joins)];
      run(first, last, (k) => at(k, w));
      if (!(sum < Infinity) || !segs.size) continue;
      const near = new Set([...segs].flatMap((e) => e.split('|')));
      if (segs.size !== near.size - 1) continue;
      found.push({ segs, score: sum + TREE_CELLS_PER_BEND * bends, middle: Math.abs(w - (low + high) / 2) });
    }
    found.sort((a, b) => a.score - b.score || a.middle - b.middle);
    out.push(...found.slice(0, TRUNKS).map((tree) => tree.segs));
  }
  return out;
}

const centred = (path, env) => (path && path.length >= 2 ? centreJogs([path], env)[0] : path);

/** The best usual shape between two points, with its jogs in the middle. */
export const centredRoute = (from, to, env) => centred(smartRoute(from, to, env), env);

/**
 * The wire between two pins, as each tool draws it: the best usual shape, or
 * a wire around, or the way that a maze search finds, with its jogs in the
 * middle. Null for two pins that no wire can join.
 */
export const pairRoute = (from, to, env) => centredRoute(from, to, env)
  ?? centred(wireAround(from, to, env) ?? mazeRoute(from, to, env), env);

/** The cells around its two pins that a maze search looks at, and the cells
 *  that a wire can get longer for each bend that it loses. */
const MAZE_ROOM = 14;
const MAZE_BEND = 6;

/** The way between two points with the least length and the fewest bends, in
 *  the grid around them. It is slow, and it finds a way if there is one. */
function mazeRoute(from, to, env) {
  const cell = (p) => [Math.round(p.x / GRID), Math.round(p.y / GRID)];
  const [[ax, ay], [bx, by]] = [cell(from), cell(to)];
  const [x0, y0] = [Math.min(ax, bx) - MAZE_ROOM, Math.min(ay, by) - MAZE_ROOM];
  const [W, H] = [Math.abs(ax - bx) + 2 * MAZE_ROOM + 1, Math.abs(ay - by) + 2 * MAZE_ROOM + 1];
  if (W * H > MAX_EXACT_VERTICES) return null;
  const near = envNear(env, { x: x0 * GRID, y: y0 * GRID, w: (W - 1) * GRID, h: (H - 1) * GRID });
  near.foreign ??= foreignPoints(near.wires);
  near.own ??= new Set([from, to].map(pointKey));
  const steps = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  // One state for each cell and each direction of arrival.
  const dist = new Float64Array(W * H * 4).fill(Infinity);
  const parent = new Int32Array(W * H * 4).fill(-1);
  const heap = new MinHeap();
  const start = (ay - y0) * W + ax - x0;
  const goal = (by - y0) * W + bx - x0;
  for (let d = 0; d < 4; d++) { dist[start * 4 + d] = 0; heap.push(0, start * 4 + d); }
  const point = (v) => ({ x: (v % W + x0) * GRID, y: (Math.floor(v / W) + y0) * GRID });
  for (let top = heap.pop(); top; top = heap.pop()) {
    const [cost, state] = top;
    if (cost > dist[state]) continue;
    const [v, d] = [state >> 2, state & 3];
    if (v === goal) {
      const path = [];
      for (let at = state; at >= 0; at = parent[at]) path.push(point(at >> 2));
      return compressElbow(path.reverse());
    }
    const [x, y] = [v % W, Math.floor(v / W)];
    for (let turn = 0; turn < 4; turn++) {
      if (turn === (d + 2) % 4 && v !== start) continue;
      const [nx, ny] = [x + steps[turn][0], y + steps[turn][1]];
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const next = (ny * W + nx) * 4 + turn;
      if (dist[next] <= cost + 1) continue;
      const weight = edgeWeight(point(v), point(next >> 2), near);
      if (weight === null) continue;
      const total = cost + weight + (turn !== d && v !== start ? MAZE_BEND : 0);
      if (total >= dist[next]) continue;
      dist[next] = total;
      parent[next] = v === start ? start * 4 + turn : state;
      heap.push(total, next);
    }
  }
  return null;
}

/** How far from its pins, and from the box of the two, a wire around goes, in cells. */
const AROUND_PIN = 6;
const AROUND_ROOM = 12;

/**
 * The wire between two pins that no usual shape can join: out from one pin,
 * along a free row (or column), and back to the other pin, with four bends.
 * The two feedback wires between two rows of gates cross each other so.
 * Null for no safe way.
 */
export function wireAround(from, to, env) {
  env = envNear(env, rectFromPoints([from, to]), Math.max(AROUND_ROOM, AROUND_PIN) * GRID);
  let best = null;
  let bestScore = null;
  const axes = [['x', 'y'], ['y', 'x']];
  for (const [along, across] of axes) {
    const low = Math.min(from[across], to[across]) - AROUND_ROOM * GRID;
    const high = Math.max(from[across], to[across]) + AROUND_ROOM * GRID;
    const at = (a, c) => ({ [along]: a, [across]: c });
    for (let out = -AROUND_PIN; out <= AROUND_PIN; out++) {
      const a = from[along] + out * GRID;
      if (!out || !hardSafe([from, at(a, from[across])], env)) continue;
      for (let back = -AROUND_PIN; back <= AROUND_PIN; back++) {
        const b = to[along] + back * GRID;
        if (!back || !hardSafe([at(b, to[across]), to], env)) continue;
        for (let c = low; c <= high; c += GRID) {
          const path = [{ ...from }, at(a, from[across]), at(a, c), at(b, c), at(b, to[across]), { ...to }];
          if (c === from[across] || c === to[across] || a === b || !hardSafe(path, env)) continue;
          const score = scoreCandidate(path, env);
          if (!best || cmpScore(score, bestScore) < 0) [best, bestScore] = [path, score];
        }
      }
    }
  }
  return best;
}

/**
 * Slide each jog, a run between two parallel legs that go in the same
 * direction, to the middle of its two legs. All its places give the same length and
 * the same bends, and in the middle it is clear of the parts at both ends. A
 * jog goes as near to the middle as it can with no worse clearance, label
 * room, or crossings.
 */
function centreJogs(branches, env) {
  const out = branches.slice();
  const better = (path, was, others) => {
    if (!hardSafe(path, env)) return false;
    // All but the length and the preferences after it.
    const [now, before] = [scoreCandidate(path, env), scoreCandidate(was, env)];
    if (now.slice(0, 6).some((value, i) => value > before[i]) || now.at(-1) > before.at(-1) || closedPins(path, env) > closedPins(was, env)) return false;
    return !others.some((other) => other.some((q, j) => j && path.some((p, i) => i && overlapSpan(path[i - 1], p, other[j - 1], q))));
  };
  out.forEach((branch, index) => {
    const others = out.filter((_, i) => i !== index);
    let path = branch;
    for (let i = 1; i + 2 < path.length; i++) {
      const [a, b, c, d] = path.slice(i - 1, i + 3);
      const axis = b.x === c.x ? 'x' : 'y';
      const side = axis === 'x' ? 'y' : 'x';
      if (b[axis] !== c[axis] || a[side] !== b[side] || c[side] !== d[side]) continue;
      const step = Math.sign(b[axis] - a[axis]) * GRID;
      if (!step || Math.sign(d[axis] - c[axis]) !== Math.sign(step)) continue;
      const middle = snap((a[axis] + d[axis]) / 2);
      const toward = Math.sign(b[axis] - middle) * GRID;
      for (let at = middle; at !== b[axis]; at += toward) {
        const next = path.map((p, k) => (k === i || k === i + 1 ? { ...p, [axis]: at } : p));
        if (!better(next, path, others)) continue;
        path = next;
        break;
      }
    }
    out[index] = path;
  });
  return out;
}

/**
 * Slide each bar of a Steiner tree to halfway between its legs. A bar is a
 * straight run whose two ends turn into legs, with legs off both of its sides
 * and no terminal on it, each leg running straight to a terminal or a
 * corner; it moves to halfway between the nearest leg ends on either side, so a tail node under a pair is a centred tee rather than the
 * shortest tree's bar hugging the pair's pins. A bar moves only where each
 * new edge is routable and the tree stays a tree. Returns the segment set.
 */
function centreBars(segs, graph, env) {
  const cellOf = (v) => {
    const p = graph.px(v);
    return [p.x / GRID, p.y / GRID];
  };
  const key = (ax, ay, bx, by) => (ax < bx || (ax === bx && ay < by) ? `${ax},${ay}|${bx},${by}` : `${bx},${by}|${ax},${ay}`);
  let edges = new Set();
  for (const s of segs) {
    const [a, b] = s.split('|').map(Number);
    edges.add(key(...cellOf(a), ...cellOf(b)));
  }
  const terminals = new Set(graph.terminalIds.map((v) => cellOf(v).join(',')));

  // One bar move, `horizontal` or not, in (u along the bar, w across it).
  const moveOne = (horizontal) => {
    const xy = (u, w) => (horizontal ? [u, w] : [w, u]);
    const edge = (u1, w1, u2, w2) => key(...xy(u1, w1), ...xy(u2, w2));
    const has = (u1, w1, u2, w2) => edges.has(edge(u1, w1, u2, w2));
    const terminal = (u, w) => terminals.has(xy(u, w).join(','));
    const rows = new Map();
    for (const e of edges) {
      const [[ax, ay], [bx, by]] = e.split('|').map((p) => p.split(',').map(Number));
      const [au, aw] = horizontal ? [ax, ay] : [ay, ax];
      const [bu, bw] = horizontal ? [bx, by] : [by, bx];
      if (aw !== bw) continue;
      if (!rows.has(aw)) rows.set(aw, []);
      rows.get(aw).push(Math.min(au, bu));
    }
    for (const [w, starts] of rows) {
      starts.sort((a, b) => a - b);
      for (let i = 0; i < starts.length;) {
        let j = i;
        while (j + 1 < starts.length && starts[j + 1] === starts[j] + 1) j++;
        const next = tryBar(starts[i], starts[j] + 1, w, { edge, has, terminal, xy });
        if (next) {
          edges = next;
          return true;
        }
        i = j + 1;
      }
    }
    return false;
  };

  const tryBar = (u0, u1, w, { edge, has, terminal, xy }) => {
    const legs = [];
    for (let u = u0; u <= u1; u++) {
      if (terminal(u, w)) return null;
      const up = has(u, w - 1, u, w);
      const down = has(u, w, u, w + 1);
      if (up && down) return null;
      if ((u === u0 || u === u1) && !up && !down) return null;
      if (!up && !down) continue;
      const s = up ? -1 : 1;
      // A leg runs straight on until a terminal, a turn, or a branch.
      let end = w + s;
      while (!terminal(u, end) && has(u, end, u, end + s) && !has(u - 1, end, u, end) && !has(u, end, u + 1, end)) end += s;
      if (!terminal(u, end) && (has(u, end, u, end + s) || (has(u - 1, end, u, end) && has(u, end, u + 1, end)))) return null;
      legs.push({ u, s, end });
    }
    const ups = legs.filter((leg) => leg.s < 0).map((leg) => leg.end);
    const downs = legs.filter((leg) => leg.s > 0).map((leg) => leg.end);
    if (!ups.length || !downs.length) return null;
    const above = Math.max(...ups);
    const below = Math.min(...downs);
    if (below - above < 2) return null;
    // The middle, or the nearest free row to it.
    const middle = Math.round((above + below) / 2);
    for (let target = middle; target !== w; target += Math.sign(w - middle)) {
      const next = slide(u0, u1, w, target, legs, edge, xy);
      if (next) return next;
    }
    return null;
  };

  const slide = (u0, u1, w, target, legs, edge, xy) => {
    const removed = new Set();
    const added = [];
    for (let u = u0; u < u1; u++) {
      removed.add(edge(u, w, u + 1, w));
      added.push([u, target, u + 1, target]);
    }
    for (const { u, end } of legs) {
      for (let k = Math.min(w, end); k < Math.max(w, end); k++) removed.add(edge(u, k, u, k + 1));
      for (let k = Math.min(target, end); k < Math.max(target, end); k++) added.push([u, k, u, k + 1]);
    }
    const next = new Set([...edges].filter((e) => !removed.has(e)));
    for (const [ua, wa, ub, wb] of added) {
      const e = edge(ua, wa, ub, wb);
      if (next.has(e)) return null;
      const [ax, ay] = xy(ua, wa);
      const [bx, by] = xy(ub, wb);
      const from = { x: ax * GRID, y: ay * GRID };
      const to = { x: bx * GRID, y: by * GRID };
      if (edgeWeight(from, to, env) === null) return null;
      if ([from, to].some((p) => env.foreign?.get(pointKey(p)) === 'touch' || closesPin(p, env))) return null;
      if ((env.labelRects || []).some((rect) => segRectDist(from, to, rect) === 0)) return null;
      next.add(e);
    }
    // Still one tree over the same terminals: as many edges as vertices less one, all connected.
    const adj = new Map();
    for (const e of next) {
      const [a, b] = e.split('|');
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push(b);
      adj.get(b).push(a);
    }
    if (next.size !== adj.size - 1) return null;
    const start = adj.keys().next().value;
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) for (const n of adj.get(stack.pop())) if (!seen.has(n)) { seen.add(n); stack.push(n); }
    if (seen.size !== adj.size || [...terminals].some((t) => !seen.has(t))) return null;
    return next;
  };

  let moved = false;
  for (let pass = 0; pass < 8 && (moveOne(true) || moveOne(false)); pass++) moved = true;
  if (!moved) return segs;
  const out = new Set();
  for (const e of edges) {
    const [[ax, ay], [bx, by]] = e.split('|').map((p) => p.split(',').map(Number));
    out.add(segKey(graph.id(ax, ay), graph.id(bx, by)));
  }
  return out;
}

/**
 * Slide a straight run of a Steiner tree to the row or the column of a pin,
 * where that takes away a bend and adds no length. The shortest tree puts the
 * run on one of many equal rows, and a pin one cell away then has a small step
 * in its wire. Returns the segment set.
 */
function straightenBars(segs, graph) {
  const cells = new Map();
  const cell = (v) => {
    if (!cells.has(v)) { const p = graph.px(v); cells.set(v, [p.x / GRID, p.y / GRID]); }
    return cells.get(v);
  };
  const edgeOf = (a, b) => segKey(graph.id(...a), graph.id(...b));
  const pins = graph.terminalIds.map(cell);
  const pinKeys = new Set(pins.map(String));
  // Each vertex -> the vertices that a wire joins it to.
  const neighbors = (edges) => {
    const out = new Map();
    const join = (p, q) => { const ends = out.get(p); if (ends) ends.push(q); else out.set(p, [q]); };
    for (const e of edges) {
      const cut = e.indexOf('|');
      const [a, b] = [Number(e.slice(0, cut)), Number(e.slice(cut + 1))];
      join(a, b);
      join(b, a);
    }
    return out;
  };
  const isCorner = (ends) => {
    if (ends.length !== 2) return false;
    const [a, b] = ends.map(cell);
    return a[0] !== b[0] && a[1] !== b[1];
  };
  const bends = (near) => { let sum = 0; for (const ends of near.values()) if (isCorner(ends)) sum++; return sum; };
  const isTree = (edges, near) => {
    if (edges.size !== near.size - 1) return false;
    const seen = new Set([graph.terminalIds[0]]);
    const stack = [graph.terminalIds[0]];
    while (stack.length) for (const q of near.get(stack.pop()) ?? []) if (!seen.has(q)) { seen.add(q); stack.push(q); }
    return seen.size === near.size && graph.terminalIds.every((v) => seen.has(v));
  };
  const weight = (edges) => [...edges].reduce((sum, e) => {
    const [a, b] = e.split('|');
    return sum + graph.cost(Number(a), Number(b));
  }, 0);
  const improve = (edges) => {
    const near = neighbors(edges);
    const before = bends(near);
    if (!before) return null;
    let best = null;
    let bestGain = -Infinity;
    const now = weight(edges) - edges.size;
    // The rows of the pins, and then the rows of the corners: a wire that
    // joins at a corner continues a straight line.
    const targets = [...pins, ...[...near].filter(([, ends]) => isCorner(ends)).map(([v]) => cell(v))];
    // `along` is the axis of the run (0 is x), and `across` is the other one.
    for (const along of [0, 1]) {
      const across = 1 - along;
      const at = (u, w) => (along === 0 ? [u, w] : [w, u]);
      const has = (u, w) => edges.has(edgeOf(at(u, w), at(u + 1, w)));
      for (const start of near.keys()) {
        const p = cell(start);
        const w = p[across];
        const u0 = p[along];
        if (has(u0 - 1, w) || !has(u0, w)) continue;
        let u1 = u0 + 1;
        while (has(u1, w)) u1++;
        for (const target of new Set(targets.map((point) => point[across]))) {
          if (target === w) continue;
          const next = new Set(edges);
          const toggle = (a, b) => { const e = edgeOf(a, b); if (!next.delete(e)) next.add(e); };
          for (let u = u0; u < u1; u++) {
            next.delete(edgeOf(at(u, w), at(u + 1, w)));
            next.add(edgeOf(at(u, target), at(u + 1, target)));
          }
          const step = Math.sign(target - w);
          for (let u = u0; u <= u1; u++) {
            // A leg away from the new row, or a pin on the run, gets longer.
            // A leg toward the new row gets shorter.
            const behind = edges.has(edgeOf(at(u, w), at(u, w - step))) || pinKeys.has(String(at(u, w)));
            for (let k = w; k !== target; k += step) {
              const e = edgeOf(at(u, k), at(u, k + step));
              if (behind !== next.has(e)) toggle(at(u, k), at(u, k + step));
            }
          }
          const longer = next.size - edges.size;
          if (longer > CELLS_PER_BEND * before || (CELLS_PER_BEND + 1) * before - longer <= bestGain) continue;
          const around = neighbors(next);
          const fewer = before - bends(around);
          if (fewer <= 0 || longer > CELLS_PER_BEND * fewer || !isTree(next, around)) continue;
          // The new wire must be permitted, and not nearer to a label.
          if (weight(next) - next.size > now + 1e-9) continue;
          const gain = (CELLS_PER_BEND + 1) * fewer - longer;
          if (gain > bestGain) [best, bestGain] = [next, gain];
        }
      }
    }
    return best;
  };
  let edges = new Set(segs);
  for (let pass = 0; pass < 8; pass++) {
    const next = improve(edges);
    if (!next) break;
    edges = next;
  }
  return edges;
}

/**
 * Slide each rung to the middle of its rails. A rung is a straight run whose
 * two ends join the side of a straight wire, for example from the drains of
 * one inverter to the gates of the next one. All its places give the same
 * length. It stays where the middle costs more. Returns the segment set.
 */
function centreRungs(segs, graph) {
  const cell = (v) => { const p = graph.px(v); return [p.x / GRID, p.y / GRID]; };
  const pins = new Set(graph.terminalIds.map((v) => String(cell(v))));
  const edges = new Set(segs);
  const cost = (a, b) => graph.cost(graph.id(...a), graph.id(...b));
  for (const along of [0, 1]) {
    const at = (u, w) => (along === 0 ? [u, w] : [w, u]);
    const edge = (u, w, v, x) => segKey(graph.id(...at(u, w)), graph.id(...at(v, x)));
    const has = (u, w, v, x) => edges.has(edge(u, w, v, x));
    const starts = [...edges].map((e) => cell(Number(e.split('|')[0])));
    for (const [x, y] of starts) {
      const [u0, w] = along === 0 ? [x, y] : [y, x];
      const joins = (u) => !pins.has(String(at(u, w))) && has(u, w - 1, u, w) && has(u, w, u, w + 1);
      if (!has(u0, w, u0 + 1, w) || has(u0 - 1, w, u0, w) || !joins(u0)) continue;
      let u1 = u0 + 1;
      while (has(u1, w, u1 + 1, w) && !pins.has(String(at(u1, w))) && !has(u1, w - 1, u1, w) && !has(u1, w, u1, w + 1)) u1++;
      if (has(u1, w, u1 + 1, w) || !joins(u1)) continue;
      // How far each rail goes straight on: to a pin, a turn, or a branch.
      const reach = (u, step) => {
        let end = w + step;
        while (!pins.has(String(at(u, end))) && has(u, end, u, end + step) && !has(u - 1, end, u, end) && !has(u, end, u + 1, end)) end += step;
        return end;
      };
      const middle = Math.round((Math.max(reach(u0, -1), reach(u1, -1)) + Math.min(reach(u0, 1), reach(u1, 1))) / 2);
      const price = (row) => { let sum = 0; for (let u = u0; u < u1; u++) sum += cost(at(u, row), at(u + 1, row)); return sum; };
      if (middle === w || price(middle) > price(w) + 1e-9) continue;
      for (let u = u0; u < u1; u++) {
        edges.delete(edge(u, w, u + 1, w));
        edges.add(edge(u, middle, u + 1, middle));
      }
    }
  }
  // A step from a straight rail to a pin at the side starts at the middle of
  // the rail too, for example the wire from an inverter to one gate.
  for (const along of [0, 1]) {
    const at = (u, w) => (along === 0 ? [u, w] : [w, u]);
    const edge = (u, w, v, x) => segKey(graph.id(...at(u, w)), graph.id(...at(v, x)));
    const has = (u, w, v, x) => edges.has(edge(u, w, v, x));
    const pin = (u, w) => pins.has(String(at(u, w)));
    for (const [x, y] of [...edges].flatMap((e) => e.split('|').map((v) => cell(Number(v))))) {
      const [rail, w] = along === 0 ? [x, y] : [y, x];
      if (pin(rail, w) || !has(rail, w - 1, rail, w) || !has(rail, w, rail, w + 1)) continue;
      for (const side of [-1, 1]) {
        if (!has(rail, w, rail + side, w) || has(rail, w, rail - side, w)) continue;
        let corner = rail + side;
        while (has(corner, w, corner + side, w) && !pin(corner, w) && !has(corner, w - 1, corner, w) && !has(corner, w, corner, w + 1)) corner += side;
        if (pin(corner, w) || has(corner, w, corner + side, w) || has(corner, w - 1, corner, w) === has(corner, w, corner, w + 1)) continue;
        const down = has(corner, w, corner, w + 1) ? 1 : -1;
        let end = w + down;
        while (has(corner, end, corner, end + down) && !pin(corner, end) && !has(corner, end, corner + 1, end) && !has(corner, end, corner - 1, end)) end += down;
        // The step ends with a straight wire to a pin, away from the rail.
        if (pin(corner, end) || has(corner, end, corner, end + down) || has(corner, end, corner - side, end)) continue;
        let last = corner;
        while (has(last, end, last + side, end) && !pin(last, end) && (last === corner || (!has(last, end - 1, last, end) && !has(last, end, last, end + 1)))) last += side;
        if (!pin(last, end)) continue;
        const reach = (step) => {
          let to = w + step;
          while (!pin(rail, to) && has(rail, to, rail, to + step) && !has(rail - 1, to, rail, to) && !has(rail, to, rail + 1, to)) to += step;
          return to;
        };
        const middle = Math.round((reach(-1) + reach(1)) / 2);
        if (middle === w || (middle - end) * down >= 0) continue;
        const rung = (row) => { const list = []; for (let u = rail; u !== corner; u += side) list.push([at(u, row), at(u + side, row)]); return list; };
        const leg = (from) => { const list = []; for (let v = from; v !== end; v += down) list.push([at(corner, v), at(corner, v + down)]); return list; };
        const price = (list) => list.reduce((sum, [a, b]) => sum + cost(a, b), 0);
        const [before, after] = [[...rung(w), ...leg(w)], [...rung(middle), ...leg(middle)]];
        // The step can be longer by the distance that it moves, not dearer.
        if (price(after) > price(before) + Math.abs(middle - w) * 1.01) continue;
        for (const [a, b] of before) edges.delete(segKey(graph.id(...a), graph.id(...b)));
        for (const [a, b] of after) edges.add(segKey(graph.id(...a), graph.id(...b)));
      }
    }
  }
  return edges;
}


/** Compute the Steiner tree's segment set, growing the routing region until all
 *  terminals are connected (a big body next to the net can need several cells of
 *  padding to route around). Returns {segs, graph} or null for the fallback. */
const MAX_EXACT_VERTICES = 25_000;
const MAX_EXACT_WORK = 120e6;
// Bound allocated subset-state cells as well as the relaxation estimate. The
// latter alone can admit a low-work, high-memory DP at the graph limit.
const MAX_EXACT_STATE_CELLS = 2_000_000;

/** `env` with only the bodies, labels, and wires that can have an effect up to
 *  `margin` around `box`: nothing reads more than two cells from a wire. */
function envNear(env, box, margin = 0) {
  const reach = margin + 2 * STEP;
  const near = (r) => r.x <= box.x + box.w + reach && r.x + r.w >= box.x - reach &&
    r.y <= box.y + box.h + reach && r.y + r.h >= box.y - reach;
  return {
    ...env,
    rects: env.rects?.filter(near),
    labelRects: env.labelRects?.filter(near),
    roomRects: env.roomRects?.filter(near),
    wires: env.wires?.filter((wire) => wire.length && near(rectFromPoints(wire))),
  };
}

/** The grid points on the wires of other nets: 'cross' where such a wire goes
 *  straight on, and 'touch' at its corners and ends. */
export function foreignPoints(wires = []) {
  const out = new Map();
  for (const wire of wires) {
    for (let i = 1; i < wire.length; i++) for (const [p, q] of gridSteps(wire[i - 1], wire[i])) {
      for (const at of [p, q]) if (!out.has(pointKey(at))) out.set(pointKey(at), 'cross');
    }
    for (const p of wire) out.set(pointKey(p), 'touch');
  }
  return out;
}

function steinerTree(terminals, env) {
  const canceled = () => env?.signal?.aborted || env?.canceled?.() === true;
  const k = terminals.length;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of terminals) {
    minX = Math.min(minX, Math.round(p.x / GRID));
    maxX = Math.max(maxX, Math.round(p.x / GRID));
    minY = Math.min(minY, Math.round(p.y / GRID));
    maxY = Math.max(maxY, Math.round(p.y / GRID));
  }
  let margin = 10;
  for (let iter = 0; iter < 6; iter++) {
    if (canceled()) return null;
    const x0 = minX - margin;
    const y0 = minY - margin;
    const x1 = maxX + margin;
    const y1 = maxY + margin;
    const width = x1 - x0 + 1;
    const height = y1 - y0 + 1;
    const V = width * height;
    const splitCost = ((Math.pow(3, k) - Math.pow(2, k)) / 2) * V;
    const relaxCost = Math.pow(2, k) * V;
    // Reject before graph construction: a wide terminal span must not allocate
    // its padded grid merely to discover that exact DP is over budget.
    if (k > 10 || V > MAX_EXACT_VERTICES || splitCost + relaxCost > MAX_EXACT_WORK ||
        Math.pow(2, k) * V > MAX_EXACT_STATE_CELLS) return null;
    const graph = buildGridGraph(x0, y0, x1, y1, terminals,
      envNear(env, { x: x0 * GRID, y: y0 * GRID, w: (x1 - x0) * GRID, h: (y1 - y0) * GRID }), canceled);
    if (!graph) return null;
    if (graphConnected(graph.adj, graph.V, graph.terminalIds, canceled)) {
      if (canceled()) return null;
      const segs = steinerDP(graph, terminals, canceled);
      return segs ? { segs, graph } : null;
    }
    if (canceled()) return null;
    margin = Math.min(margin * 2, 40);
  }
  return null;
}

/** Single-polyline form of the Steiner tree: a depth-first walk of the branch
 *  tree from the first terminal, visiting each terminal (route reversals at
 *  junctions/terminals are preserved by pruneRoute). */
export function steinerRoute(terminals, env) {
  const branches = steinerBranches(terminals, env);
  if (branches.length <= 1) return branches[0] ? branches[0].slice() : [];
  const pts = terminals.map(snapP);
  const split = normalizeBranches(branches, pts);
  if (split.length === 0) return [];
  const adj = new Map();
  for (const path of split) {
    for (let i = 1; i < path.length; i++) {
      const ka = pointKey(path[i - 1]);
      const kb = pointKey(path[i]);
      if (!adj.has(ka)) adj.set(ka, []);
      if (!adj.has(kb)) adj.set(kb, []);
      adj.get(ka).push(kb);
      adj.get(kb).push(ka);
    }
  }
  const out = [];
  const visited = new Set();
  const byKey = new Map();
  for (const path of split) for (const p of path) byKey.set(pointKey(p), p);
  const walk = (p, parent) => {
    const k = pointKey(p);
    if (visited.has(k)) return;
    visited.add(k);
    out.push({ x: p.x, y: p.y });
    const kids = (adj.get(k) || []).filter((n) => n !== parent);
    for (let i = 0; i < kids.length; i++) {
      walk(byKey.get(kids[i]), k);
      if (i < kids.length - 1) out.push({ x: p.x, y: p.y });
    }
  };
  walk(pts[0], null);
  // The walk revisits junction points between terminal legs; a junction's
  // reversal is a real vertex (like a terminal's), so protect it from pruning.
  const protectedPoints = [...pts, ...junctionPoints(split, pts)];
  return pruneRoute(out, protectedPoints);
}

/**
 * Validate and preserve two matched diagonal paths for a mirrored feedback
 * pair. Each input is a two-point endpoint pair; the four endpoints must be
 * the four corners of one non-degenerate, grid-aligned rectangle and the pairs
 * must be its opposite diagonals. The returned value is `[pathA, pathB]`,
 * preserving each input pair's endpoint order. These are protected direct
 * paths: introducing elbows here can change the authored diagonal geometry
 * and can make a crossing look electrically ambiguous.
 */
export function balancedCrossCoupling(pairA, pairB) {
  const asPair = (pair) => {
    if (Array.isArray(pair) && pair.length === 2) return pair;
    if (pair && pair.start && pair.end) return [pair.start, pair.end];
    throw new Error('cross-coupling endpoints must be two-point pairs');
  };
  const a = asPair(pairA);
  const b = asPair(pairB);
  const all = [...a, ...b];
  if (all.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y) ||
      p.x % GRID !== 0 || p.y % GRID !== 0)) {
    throw new Error('cross-coupling endpoints must be grid-aligned');
  }
  const xs = [...new Set(all.map((p) => p.x))].sort((x, y) => x - y);
  const ys = [...new Set(all.map((p) => p.y))].sort((x, y) => x - y);
  if (xs.length !== 2 || ys.length !== 2 || xs[1] <= xs[0] || ys[1] <= ys[0]) {
    throw new Error('cross-coupling endpoints must form a rectangle');
  }
  const [x0, x1] = xs;
  const [y0, y1] = ys;
  const width = x1 - x0;
  const height = y1 - y0;
  if (width % (2 * GRID) !== 0 || height % (2 * GRID) !== 0 ||
      width <= 2 * GRID || height <= 2 * GRID) {
    throw new Error('cross-coupling rectangle is too small or has no grid center');
  }
  const corners = new Set([
    `${x0},${y0}`, `${x1},${y0}`, `${x1},${y1}`, `${x0},${y1}`,
  ]);
  if (new Set(all.map((p) => `${p.x},${p.y}`)).size !== 4 ||
      all.some((p) => !corners.has(`${p.x},${p.y}`))) {
    throw new Error('cross-coupling endpoints must be distinct rectangle corners');
  }
  const diagonal = (pair) => pair[0].x !== pair[1].x && pair[0].y !== pair[1].y;
  if (!diagonal(a) || !diagonal(b)) throw new Error('cross-coupling pairs must be diagonals');
  // The rectangle and diagonal checks above establish that these are exactly
  // the two opposite X legs. Return the original order; callers use it to
  // retain each path's terminal anchors.
  return [a, b].map((path) => path.map((p) => ({ ...p })));
}

/** True if segments (a->b) and (c->d) cross at an interior point (both x- and y-spans). */
export function segmentsCross(a, b, c, d) {
  const minOf = Math.min, maxOf = Math.max;
  if (a.x === b.x && c.y === d.y) {
    return a.x > minOf(c.x, d.x) && a.x < maxOf(c.x, d.x) && c.y > minOf(a.y, b.y) && c.y < maxOf(a.y, b.y);
  }
  if (a.y === b.y && c.x === d.x) {
    return c.x > minOf(a.x, b.x) && c.x < maxOf(a.x, b.x) && a.y > minOf(c.y, d.y) && a.y < maxOf(c.y, d.y);
  }
  return false;
}

/**
 * True if a segment a->b ENTERS the strict interior of rect r. Managed routes
 * are axis-aligned, but protected direct paths can be diagonal, so this uses
 * open-rectangle clipping rather than an axis-only span test. A segment that
 * merely touches an edge or corner remains legal; any positive-length portion
 * in the interior is a body drill.
 */
export function segThroughInterior(a, b, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let lo = 0;
  let hi = 1;
  const clipOpen = (start, delta, min, max) => {
    if (delta === 0) return start > min && start < max;
    let t0 = (min - start) / delta;
    let t1 = (max - start) / delta;
    if (t0 > t1) [t0, t1] = [t1, t0];
    lo = Math.max(lo, t0);
    hi = Math.min(hi, t1);
    return lo < hi;
  };
  if (!clipOpen(a.x, dx, r.x, r.x + r.w)) return false;
  if (!clipOpen(a.y, dy, r.y, r.y + r.h)) return false;
  return lo < hi;
}

// ---------------------------------------------------------------------------
// Obstacle-aware routing for the interactive editor.
//
// smartRoute(from, to, env) picks the "suggested" wire between two grid points
// (terminals/cursor). env: {
//   rects   [{x,y,w,h}]  component bboxes whose STRICT INTERIOR blocks wires
//   pins    Map "x,y" -> {x,y}  outward direction at each terminal pin
//   wires   [[{x,y},...]]          existing net polylines (avoid overlap)
// }
// Preference order (lexicographic): fewest bbox interiors crossed, fewest
// collinear overlaps, most clearance (>= 1 grid cell from each body, barring
// the pin legs), best straight-on pin access, fewest bends, shortest route
// (each segment within 2 grid cells of a block-diagram or signal-flow body
// counting 3 cells more, roomScore),
// optionally bends closest to the route midpoint, then fewest legal crossings
// of other wires. If no enumerated candidate is hard-safe the answer is null
// rather than an unsafe candidate.
// ---------------------------------------------------------------------------

const STEP = 40;

function bboxCrossings(pts, env) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const r of env.rects || []) {
      if (segThroughInterior(a, b, r) && !gateBodyCrossingAllowed(a, b, r, env)) n++;
    }
  }
  return n;
}

/** True if a new-route segment and an existing wire segment run collinearly on
 *  top of each other with a shared non-zero span (not just touching at a point).
 *  Only axis-aligned segments are considered (routes are always orthogonal). */
function overlapSpan(a, b, c, d) {
  if (a.x === b.x && c.x === d.x && a.x === c.x) {
    // both vertical on the same line x
    const lo = Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y));
    const hi = Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y));
    return hi - lo > 0;
  }
  if (a.y === b.y && c.y === d.y && a.y === c.y) {
    // both horizontal on the same line y
    const lo = Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x));
    const hi = Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x));
    return hi - lo > 0;
  }
  return false;
}

/** Whether the grid point `p` is on the horizontal or vertical segment a-b. */
function segmentHas(a, b, p) {
  return (a.x === b.x && p.x === a.x && p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y))
    || (a.y === b.y && p.y === a.y && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x));
}

function wireConflicts(pts, env) {
  let cross = 0;
  let overlap = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const wire of env.wires || []) {
      for (let j = 1; j < wire.length; j++) {
        const c = wire[j - 1];
        const d = wire[j];
        if (segmentsCross(a, b, c, d)) cross++;
        else if (overlapSpan(a, b, c, d)) overlap++;
        // A bend on the wire of a different net looks like a connection.
        else if ((i < pts.length - 1 && segmentHas(c, d, b)) || (j < wire.length - 1 && segmentHas(a, b, d))) overlap++;
      }
    }
  }
  return { cross, overlap };
}

function axisOf(seg) {
  return seg[0].x === seg[1].x
    ? { x: 0, y: Math.sign(seg[1].y - seg[0].y) }
    : { x: Math.sign(seg[1].x - seg[0].x), y: 0 };
}

/** Distance from an axis-aligned segment to a rect (0 when they intersect or
 *  touch). Used to keep wires at least one grid cell clear of component bodies. */
function segRectDist(a, b, r) {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  const dx = x0 > r.x + r.w ? x0 - (r.x + r.w) : x1 < r.x ? r.x - x1 : 0;
  const dy = y0 > r.y + r.h ? y0 - (r.y + r.h) : y1 < r.y ? r.y - y1 : 0;
  return dx && dy ? Math.hypot(dx, dy) : dx + dy;
}

/** Number of body segments that pass within a grid cell of a component bbox
 *  (excluding the two pin-connected segments, which must touch their pins). The
 *  router prefers routes with full clearance, even if they take a longer way
 *  around. */
function clearanceScore(pts, env) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) {
    if (i === 1 || i === pts.length - 1) continue;
    const a = pts[i - 1];
    const b = pts[i];
    for (const r of env.rects || []) {
      if (gateBodyCrossingAllowed(a, b, r, env)) continue;
      if (segRectDist(a, b, r) < STEP) {
        n++;
        break;
      }
    }
  }
  return n;
}
/** Segments passing within two grid cells of a block-diagram or
 *  signal-flow body (`env.roomRects`; the pin legs aside). A softer
 *  clearance than `clearanceScore`: each counts as ROOM_COST of extra
 *  length, so among routes with as few bends the router takes a short
 *  detour for two cells of room -- wires do not hug the blocks they pass --
 *  but not a long one. Schematic parts keep their one cell. */
const ROOM_COST = 3 * GRID;
function roomScore(pts, env) {
  let n = 0;
  for (let i = 2; i < pts.length - 1; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const r of env.roomRects || []) {
      if (segRectDist(a, b, r) < 2 * STEP) {
        n++;
        break;
      }
    }
  }
  return n;
}

/** Soft preference: segments passing within a grid cell of a label box. Unlike
 *  component bodies (hard clearance, see hardSafe), labels only steer the route
 *  toward a cleaner channel when one exists — they never block a connection. */
function labelScore(pts, env) {
  let n = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    let near = 0;
    for (const r of env.labelRects || []) {
      const distance = segRectDist(a, b, r);
      // Through the text counts more than beside it.
      if (distance < STEP) near = Math.max(near, distance === 0 ? 2 : 1);
    }
    n += near;
  }
  // A straight wire beside a text is clean: no detour is better.
  return pts.length === 2 && n === 1 ? 0 : n;
}

// Clearance is a hard invariant for committed routes. A segment can touch a
// component body only at a terminal pin on that body; otherwise it must stay at
// least one grid cell clear.
function onBodyBoundary(p, r) {
  return ((p.x === r.x || p.x === r.x + r.w) && p.y >= r.y && p.y <= r.y + r.h) ||
    ((p.y === r.y || p.y === r.y + r.h) && p.x >= r.x && p.x <= r.x + r.w);
}

function pointAt(a, b, distance) {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  return { x: a.x + dx * distance, y: a.y + dy * distance };
}

/**
 * Check body clearance when allowing only the first/last one-cell leg at a
 * valid terminal. A turned, interior obstacle-edge segment is also retained
 * for tightly packed multi-terminal layouts. Shared MOS gate passages are
 * handled before this generic clearance policy.
 */
export function bodyClearanceSafe(a, b, index, points, rect, env, options = {}) {
  const distance = segRectDist(a, b, rect);
  // Component moves use pin rectangles rather than pin direction: a retained
  // authored connector can be re-anchored on either axis, but still only at a
  // real terminal/body boundary.
  if (options.pinRects) {
    if (distance === 0 && index > 1 && index < points.length - 1) return true;
    if (distance >= STEP) return true;
    const sameBody = (body) => body && body.x === rect.x && body.y === rect.y &&
      body.w === rect.w && body.h === rect.h;
    const reachesPin = (point) => (options.pinRects.get(`${point.x},${point.y}`) || []).some(sameBody);
    return (index === 1 && reachesPin(points[0])) ||
      (index === points.length - 1 && reachesPin(points.at(-1))) ||
      (index === 1 && reachesPin(b)) ||
      (index === points.length - 1 && reachesPin(a));
  }
  // A route can follow an obstacle edge only after it has turned away from a
  // terminal leg. Keep this exception limited to edge-touching geometry;
  // clearance violations in open space are still rejected.
  if (distance === 0 && index > 1 && index < points.length - 1) return true;
  const length = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
  let clearFrom = 0;
  let clearTo = length;
  const pins = env.pins || new Map();
  const src = pins.get(`${points[0].x},${points[0].y}`);
  const dst = pins.get(`${points[points.length - 1].x},${points[points.length - 1].y}`);
  if (index === 1 && src && terminalEdgeValid(a, b, env)) clearFrom = Math.min(STEP, length);
  if (index === points.length - 1 && dst && terminalEdgeValid(a, b, env)) clearTo = Math.max(0, length - STEP);
  if (clearFrom >= clearTo) return true;
  return segRectDist(pointAt(a, b, clearFrom), pointAt(a, b, clearTo), rect) >= STEP;
}

function hardSafe(pts, env) {
  const pins = env.pins || new Map();
  if (pts.length >= 2) {
    if (pins.has(`${pts[0].x},${pts[0].y}`) && !terminalEdgeValid(pts[0], pts[1], env)) return false;
    const last = pts.length - 1;
    if (pins.has(`${pts[last].x},${pts[last].y}`) && !terminalEdgeValid(pts[last - 1], pts[last], env)) return false;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const r of env.rects || []) {
      if (gateBodyCrossingAllowed(a, b, r, env)) continue;
      if (segThroughInterior(a, b, r)) return false;
      if (segRectDist(a, b, r) < STEP && !bodyClearanceSafe(a, b, i, pts, r, env)) return false;
    }
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    for (const wire of env.wires || []) for (let j = 1; j < wire.length; j++) {
      if (overlapSpan(a, b, wire[j - 1], wire[j])) return false;
    }
  }
  return true;
}

/** 0 = aligned with the outward direction, 1 = perpendicular, 2 = inward. */
function dirScore(dx, dy, dir) {
  if (!dir) return 0;
  if (dx === dir.x && dy === dir.y) return 0;
  if (dx === -dir.x && dy === -dir.y) return 2;
  return 1;
}

/** Penalties for the first segment not leaving the source pin outward (and the
 *  last segment not entering the target pin straight-on). Inward (going up into
 *  the component) is the worst penalty; sideways is a lighter one. */
function conformScore(pts, env) {
  if (pts.length < 2) return 0;
  let s = 0;
  const pins = env.pins || new Map();
  const src = pins.get(`${pts[0].x},${pts[0].y}`);
  const dst = pins.get(`${pts[pts.length - 1].x},${pts[pts.length - 1].y}`);
  const gatePassageFor = (point) => gatePassageAt(point, env);
  if (src) {
    const a = axisOf([pts[0], pts[1]]);
    const passage = gatePassageFor(pts[0]);
    s += passage && gateBodyCrossingAllowed(pts[0], pts[1], passage.rect, env)
      ? 0
      : dirScore(a.x, a.y, src);
  }
  if (dst) {
    const b = axisOf([pts[pts.length - 2], pts[pts.length - 1]]);
    const passage = gatePassageFor(pts[pts.length - 1]);
    s += passage && gateBodyCrossingAllowed(pts[pts.length - 2], pts[pts.length - 1], passage.rect, env)
      ? 0
      : dirScore(b.x, b.y, { x: -dst.x, y: -dst.y });
  }
  return s;
}

function routeLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.abs(pts[i].x - pts[i - 1].x) + Math.abs(pts[i].y - pts[i - 1].y);
  return len;
}

/** Prefer an equally good elbow whose segment midpoint is nearest the route's
 * overall midpoint. This makes a displaced endpoint introduce a centered
 * dogleg instead of choosing the first equivalent grid channel. */
function midpointScore(pts) {
  if (pts.length < 2) return 0;
  const start = pts[0];
  const end = pts.at(-1);
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  return Math.min(...pts.slice(1).map((point, index) => {
    const previous = pts[index];
    return Math.abs((previous.x + point.x) / 2 - midX) +
      Math.abs((previous.y + point.y) / 2 - midY);
  }));
}

/** Compare candidates lexicographically by safety, then bends, then length. */
function cmpScore(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}

/** How many other pins the path closes in: it goes along the one cell in
 *  front of the pin, where the pin's own wire must leave (`env.exits`, that
 *  cell -> the pins). */
function closedPins(pts, env) {
  if (!env.exits?.size) return 0;
  const ends = new Set([pts[0], pts.at(-1)].map((p) => `${p.x},${p.y}`));
  const closed = new Set();
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const cells = Math.round((Math.abs(b.x - a.x) + Math.abs(b.y - a.y)) / STEP);
    const [dx, dy] = [Math.sign(b.x - a.x) * STEP, Math.sign(b.y - a.y) * STEP];
    for (let k = 0; k <= cells; k++) {
      if (env.foreign?.has(`${a.x + k * dx},${a.y + k * dy}`)) continue;
      for (const pin of env.exits.get(`${a.x + k * dx},${a.y + k * dy}`) || []) if (!ends.has(pin) && !env.own?.has(pin)) closed.add(pin);
    }
  }
  return closed.size;
}

function scoreCandidate(pts, env) {
  const { cross, overlap } = wireConflicts(pts, env);
  // Crossing is a legal visual operation; collinear overlap is not. Prefer a
  // compact, well-cleared route over a large detour merely to avoid crossing
  // an existing wire. Labels are soft: component clearance is hard, label
  // clearance steers. Crossing count is the final tie-break among otherwise
  // comparable routes.
  const midpoint = env.preferMidpoint ? midpointScore(pts) : 0;
  return [bboxCrossings(pts, env), overlap, clearanceScore(pts, env), labelScore(pts, env), conformScore(pts, env), bendCount(pts), routeLength(pts) + ROOM_COST * roomScore(pts, env) + CELLS_PER_CROSSING * STEP * cross + CLOSED_COST * STEP * closedPins(pts, env), midpoint, cross];
}

/** How far outside its two ends a route looks for a free row or column, in
 *  cells: the same on each side. */
const CHANNELS_OUTSIDE = 8;

/** Enumerate straight / L / Z candidates (Z through channel rows and columns). */
function routeCandidates(from, to) {
  const out = [];
  const add = (pts) => {
    const c = compressElbow(pts);
    if (c.length >= 2 && c.every((p, i) => i === 0 || p.x === c[i - 1].x || p.y === c[i - 1].y)) out.push(c);
  };
  add([{ ...from }, { ...to }]);
  add([{ ...from }, { x: to.x, y: from.y }, { ...to }]);
  add([{ ...from }, { x: from.x, y: to.y }, { ...to }]);
  const reach = CHANNELS_OUTSIDE * STEP;
  for (let y = Math.min(from.y, to.y) - reach; y <= Math.max(from.y, to.y) + reach; y += STEP) {
    add([{ ...from }, { x: from.x, y }, { x: to.x, y }, { ...to }]);
  }
  for (let x = Math.min(from.x, to.x) - reach; x <= Math.max(from.x, to.x) + reach; x += STEP) {
    add([{ ...from }, { x, y: from.y }, { x, y: to.y }, { ...to }]);
  }
  return out;
}

/**
 * Pick the best orthogonal route from -> to given the routing environment.
 * When an endpoint is a component pin, candidates that first extend one grid
 * cell (two from a block or signal-flow part) OUTWARD in the pin's direction
 * (a clean outside bend, never drilling
 * the body) are generated alongside the plain straight/L/Z ones; the conform
 * score prefers them, except when a constrained shared MOS gate passage makes
 * the direct gate bus intentional. When each candidate fails the hard-safety
 * checks the answer is null — no safe route — and the caller decides what to do.
 */
export function smartRoute(from, to, env = { rects: [], pins: new Map(), wires: [] }) {
  const f = snapP(from);
  const t = snapP(to);
  if (f.x === t.x && f.y === t.y) return [f];
  const pins = env.pins || new Map();
  const src = pins.get(`${f.x},${f.y}`);
  const dst = pins.get(`${t.x},${t.y}`);
  const cands = routeCandidates(f, t);
  // Escaped candidates: leave each pin one cell -- or, from a block or a
  // signal-flow part, two, for room to bend clear of it (roomScore) -- along
  // its outward direction before routing, so the bend happens clear of the
  // component body.
  const escapes = (point, dir) => {
    if (!dir) return [null];
    // A pin beside it needs the cell in front of it too: turn one cell later.
    const beside = dir.x ? [{ x: 0, y: 2 }, { x: 0, y: -2 }, { x: 0, y: 1 }, { x: 0, y: -1 }] : [{ x: 2, y: 0 }, { x: -2, y: 0 }, { x: 1, y: 0 }, { x: -1, y: 0 }];
    const cells = env.roomPins?.has(`${point.x},${point.y}`)
      || beside.some((d) => env.exits?.has(`${point.x + (dir.x + d.x) * STEP},${point.y + (dir.y + d.y) * STEP}`)) ? [1, 2] : [1];
    return cells.map((n) => ({ x: point.x + dir.x * n * STEP, y: point.y + dir.y * n * STEP }));
  };
  const wrap = (mid, f2, t2) => {
    const out = [{ ...f }];
    if (f2) out.push({ ...f2 });
    for (const p of mid) {
      const last = out[out.length - 1];
      if (p.x !== last.x || p.y !== last.y) out.push({ ...p });
    }
    if (t2) out.push({ ...t2 });
    const last = out[out.length - 1];
    if (last.x !== t.x || last.y !== t.y) out.push({ ...t });
    return compressElbow(out);
  };
  if (src || dst) {
    for (const f2 of escapes(f, src)) for (const t2 of escapes(t, dst)) {
      for (const c of routeCandidates(f2 || f, t2 || t)) cands.push(wrap(c, f2, t2));
    }
  }
  // No candidate goes farther out than its channels and its pin escapes.
  env = envNear(env, rectFromPoints([f, t]), (CHANNELS_OUTSIDE + 2) * STEP);
  const pool = cands.filter((candidate) => hardSafe(candidate, env));
  if (!pool.length) return null;
  let best = pool[0];
  let bestScore = scoreCandidate(best, env);
  for (let i = 1; i < pool.length; i++) {
    const s = scoreCandidate(pool[i], env);
    if (cmpScore(s, bestScore) < 0) {
      best = pool[i];
      bestScore = s;
    }
  }
  return best;
}
