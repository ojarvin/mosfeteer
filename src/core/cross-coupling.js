// The X of a symmetrical circuit: two nets that cross on its center line, each
// from a pin of one half to a pin or a wire of the other half.

import { GRID } from './grid.js';
import { samePoint, segmentsIntersect } from './geometry.js';
import { segThroughInterior } from './router.js';
import { pointOnPath } from './wiring.js';

/** The width and the height of X that `cross` prefers, in units. */
const FULL_SIZE = 4 * GRID;
/** An X that is wider or taller than this ratio is too flat. */
const FLAT = 2;
/** How many cells from its pin a leg can turn. */
const REACH = 12;

const segments = (path) => path.slice(1).map((p, i) => [path[i], p]);

/** The pins of `refs` as [A1, A2, B1, B2] in a frame where B is the mirror
 *  image of A about u = 0, with the pin nearer to that line first, or null. */
function mirroredFrame(circuit, refs, env) {
  const pins = refs.map((ref) => {
    const at = circuit.getComponent(ref.comp).terminalWorld(ref.term);
    return { ref, at, dir: env.pins.get(`${at.x},${at.y}`) ?? { x: 0, y: 0 } };
  });
  for (const [u, v] of [['x', 'y'], ['y', 'x']]) {
    const [a1, a2, b1, b2] = pins;
    const center = (a1.at[u] + b1.at[u]) / 2;
    const mirrored = (a, b) => a.at[v] === b.at[v] && a.at[u] + b.at[u] === 2 * center && a.dir[u] === -b.dir[u] && a.dir[v] === b.dir[v];
    if (center % GRID || !mirrored(a1, b1) || !mirrored(a2, b2)) continue;
    const frame = ({ ref, at, dir }) => ({ ref, u: at[u] - center, v: at[v], du: dir[u], dv: dir[v] });
    const [near, far] = [[a1, b1], [a2, b2]].map((pair) => pair.map(frame)).sort((p, q) => Math.abs(p[0].u) - Math.abs(q[0].u));
    // The two ends of one net are on the two sides of the center line.
    if (!near[0].u || Math.sign(near[0].u) === Math.sign(far[0].u)) continue;
    return { pairs: [[near[0], far[0]], [near[1], far[1]]], world: (pu, pv) => ({ [u]: pu + center, [v]: pv }) };
  }
  return null;
}

/** Each X that the frame permits: the path of one net, in the frame. */
function* candidates([near, far]) {
  const side = Math.sign(near.u);
  const s = Math.abs(near.u);
  const e = Math.abs(far.u);
  // The far end leaves its pin along the center line; the X is on that side.
  if (!far.dv) return;
  const inward = near.du === -side;
  if (!inward && !near.dv) return;
  const from = inward ? far.dv : near.dv;
  const widest = inward ? s - GRID : s;
  for (let w = GRID; w <= widest; w += GRID) {
    // At a gate, the X starts at the end of its wire, on the row of the gate.
    for (let i = inward ? 0 : 1; i <= REACH; i++) {
      const start = near.v + from * i * GRID;
      for (let j = 1; j <= REACH; j++) {
        const end = far.v + far.dv * j * GRID;
        const height = Math.abs(end - start);
        if (height < 2 * GRID) continue;
        const lead = inward ? [[side * w, near.v]] : [[near.u, start]];
        const path = [[near.u, near.v], ...lead, [side * w, start], [-side * w, end], [-side * e, end], [far.u, far.v]];
        const square = Math.max(height, 2 * w) / Math.min(height, 2 * w);
        yield { path, rank: [Math.max(FLAT, square), -Math.min(height, FULL_SIZE) - Math.min(2 * w, FULL_SIZE), square, i, j] };
      }
    }
  }
}

/**
 * Connect A1 to A2, and B1 to B2, with an X on the center line between them.
 * The pins of B are the mirror image of the pins of A. The X is a square of
 * four cells when one fits, and flatter when the rows are near each other. A net joins the wire that the far pin already has. `refs` are
 * terminals; the result is the two nets.
 */
export function drawMirroredCross(circuit, refs) {
  const env = circuit._netEnv();
  const frame = mirroredFrame(circuit, refs, env);
  if (!frame) throw new Error('the pins of the second pair must be the mirror image of the pins of the first pair, on the two sides of one center line');
  const nets = frame.pairs.map((pair) => pair.map(({ ref }) => circuit.netOfTerminal(ref)));
  const [[a1, a2], [b1, b2]] = nets;
  if ((a1 && a1 === a2) || (b1 && b1 === b2)) throw new Error('two of the pins are already connected. Disconnect the pin first, and then use cross');
  if ([a1, a2].some((net) => net && (net === b1 || net === b2))) throw new Error('the two pairs are on the same net');
  const wires = [...circuit.nets.values()].flatMap((net) => net.paths().flatMap((path) => segments(path).map((ends) => ({ net, ends }))));
  const pins = [...circuit.components.values()].flatMap((part) => part.terminalDefs.map((t) => ({ net: circuit.netOfTerminal({ comp: part.refdes, term: t.name }), ref: `${part.refdes}.${t.name}`, at: part.terminalWorld(t.name) })));

  /** The path of one net up to the wire or the pin that it joins, and its
   *  faults, or null when it is not permitted. */
  const examine = (path, own, ownRefs) => {
    const points = path.map(([u, v]) => frame.world(u, v)).filter((p, i, all) => !i || !samePoint(p, all[i - 1]));
    // It ends at the first point that is on the wire of its far pin.
    const far = own[1] && wires.filter((wire) => wire.net === own[1]);
    const joins = far ? points.findIndex((p, i) => i && far.some(({ ends }) => pointOnPath(p, ends))) : -1;
    const drawn = joins > 0 ? points.slice(0, joins + 1) : points;
    const target = drawn.at(-1);
    let crossings = 0;
    let names = 0;
    for (const [p, q] of segments(drawn)) {
      if (env.rects.some((rect) => segThroughInterior(p, q, rect))) return null;
      names += env.labelRects.filter((rect) => segThroughInterior(p, q, rect)).length;
      for (const pin of pins) if (!ownRefs.includes(pin.ref) && pointOnPath(pin.at, [p, q])) return null;
      for (const { net, ends } of wires) {
        const touches = pointOnPath(p, ends) || pointOnPath(q, ends) || ends.some((end) => pointOnPath(end, [p, q]));
        if (own.includes(net)) {
          if (touches && !samePoint(q, target) && !samePoint(p, drawn[0])) return null;
        } else if (touches) return null;
        else if (segmentsIntersect(p, q, ...ends)) crossings++;
      }
    }
    return { drawn, crossings, names };
  };

  let best = null;
  const flip = (path) => path.map(([u, v]) => [-u, v]);
  for (const { path, rank } of candidates(frame.pairs[0])) {
    const legs = [path, flip(path)].map((one, i) => examine(one, nets[i], frame.pairs[i].map(({ ref }) => `${ref.comp}.${ref.term}`)));
    if (legs.some((leg) => !leg)) continue;
    // The two nets meet at the center of the X, and at no other place.
    const meets = segments(legs[0].drawn).flatMap((p) => segments(legs[1].drawn).filter((q) => segmentsIntersect(...p, ...q)));
    if (meets.length !== 1) continue;
    const order = [legs[0].crossings + legs[1].crossings, legs[0].names + legs[1].names, ...rank];
    const first = best && order.findIndex((value, i) => value !== best.order[i]);
    if (!best || (first >= 0 && order[first] < best.order[first])) best = { order, legs };
  }
  if (!best) throw new Error('there is no room for the X. Put the rows farther apart, and then use cross');
  const topology = circuit._snapshotNetTopology();
  try {
    return best.legs.map(({ drawn }, i) => circuit.wireTo(frame.pairs[i][0].ref, drawn.at(-1), drawn.slice(1, -1), { allowDiagonal: true }));
  } catch (err) {
    // Both nets, or none.
    circuit._restoreNetTopology(topology);
    throw err;
  }
}
