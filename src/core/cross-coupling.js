// The X of a symmetrical circuit: two nets that cross on its center line, each
// from a pin of one half to a pin or a wire of the other half.

import { GRID, snap } from './grid.js';
import { samePoint, segmentsIntersect } from './geometry.js';
import { segThroughInterior } from './router.js';
import { pointOnPath, unitEdges } from './wiring.js';

/** The width and the height of X that `cross` prefers, in units. */
const FULL_SIZE = 4 * GRID;
/** An X that is wider or taller than this ratio is too flat. */
const FLAT = 2;
/** How many cells from its pin a leg can turn. */
const REACH = 12;

/** Whether each edge of `edges` is in `all`. */
const within = (edges, all) => [...edges].every((edge) => all.has(edge));

const segments = (path) => path.slice(1).map((p, i) => [path[i], p]);

/** The pins of `refs` as [A1, A2, B1, B2] in a frame where B is the mirror
 *  image of A about u = 0, with the pin nearer to that line first, or null. */
function mirroredFrame(circuit, refs, env) {
  const pins = refs.map((ref) => {
    const at = circuit.getComponent(ref.comp).terminalWorld(ref.term);
    return { ref, at, dir: env.pins.get(`${at.x},${at.y}`) ?? { x: 0, y: 0 } };
  });
  // A pin that has a wire is the far one of two: the X joins that wire.
  const wired = (pair) => +pair.some(({ ref }) => circuit.netOfTerminal(ref));
  for (const [u, v] of [['x', 'y'], ['y', 'x']]) {
    const [a1, a2, b1, b2] = pins;
    const center = (a1.at[u] + b1.at[u]) / 2;
    const mirrored = (a, b) => a.at[v] === b.at[v] && a.at[u] + b.at[u] === 2 * center && a.dir[u] === -b.dir[u] && a.dir[v] === b.dir[v];
    if (center % GRID || !mirrored(a1, b1) || !mirrored(a2, b2)) continue;
    const frame = ({ ref, at, dir }) => ({ ref, u: at[u] - center, v: at[v], du: dir[u], dv: dir[v] });
    const [near, far] = [[a1, b1], [a2, b2]].map((pair) => pair.map(frame)).sort((p, q) => Math.abs(p[0].u) - Math.abs(q[0].u) || wired(p) - wired(q));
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
        // A wire that leaves its pin and goes back at an angle has a sharp
        // corner: a step along the center line comes first.
        const sharp = !inward && w === s && Math.sign(end - start) !== near.dv ? 1 : 0;
        yield { path, rank: [Math.max(FLAT, square), -Math.min(height, FULL_SIZE) - Math.min(2 * w, FULL_SIZE), sharp, square, i, j] };
        if (height <= FLAT * 2 * w) continue;
        // The pins are far from each other: a square X in the middle, with a
        // straight wire to it from each end.
        const middle = snap((start + end) / 2);
        const half = Math.sign(end - start) * w;
        const long = [[near.u, near.v], ...lead, [side * w, start], [side * w, middle - half], [-side * w, middle + half], [-side * w, end], [-side * e, end], [far.u, far.v]];
        yield { path: long, rank: [FLAT, -2 * Math.min(2 * w, FULL_SIZE), sharp, FLAT, i, j] };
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
    // The pins of its own net that it touches: a path with none comes first.
    let passed = 0;
    for (const [p, q] of segments(drawn)) {
      if (env.rects.some((rect) => segThroughInterior(p, q, rect))) return null;
      names += env.labelRects.filter((rect) => segThroughInterior(p, q, rect)).length;
      for (const pin of pins) {
        if (ownRefs.includes(pin.ref) || !pointOnPath(pin.at, [p, q])) continue;
        if (!pin.net || !own.includes(pin.net)) return null;
        passed++;
      }
      for (const { net, ends } of wires) {
        const touches = pointOnPath(p, ends) || pointOnPath(q, ends) || ends.some((end) => pointOnPath(end, [p, q]));
        if (own.includes(net)) {
          if (touches && !samePoint(q, target) && !samePoint(p, drawn[0])) return null;
        } else if (touches) return null;
        else if (segmentsIntersect(p, q, ...ends)) crossings++;
      }
    }
    // At the pin of a port, a wire cannot join from the side: it goes on to its far pin.
    const wire = drawn !== points && pins.some((pin) => samePoint(pin.at, target)) ? points : drawn;
    return { drawn, wire, crossings, names, passed };
  };

  let best = null;
  const flip = (path) => path.map(([u, v]) => [-u, v]);
  for (const { path, rank } of candidates(frame.pairs[0])) {
    const legs = [path, flip(path)].map((one, i) => examine(one, nets[i], frame.pairs[i].map(({ ref }) => `${ref.comp}.${ref.term}`)));
    if (legs.some((leg) => !leg)) continue;
    // The two nets meet at the center of the X, and at no other place.
    const meets = segments(legs[0].drawn).flatMap((p) => segments(legs[1].drawn).filter((q) => segmentsIntersect(...p, ...q)));
    if (meets.length !== 1) continue;
    const order = [legs[0].crossings + legs[1].crossings, legs[0].names + legs[1].names, legs[0].passed + legs[1].passed, ...rank];
    const first = best && order.findIndex((value, i) => value !== best.order[i]);
    if (!best || (first >= 0 && order[first] < best.order[first])) best = { order, legs };
  }
  if (!best) throw new Error('there is no room for the X. Put the rows farther apart, and then use cross');
  const topology = circuit._snapshotNetTopology();
  try {
    return best.legs.map(({ wire }, i) => circuit.wireTo(frame.pairs[i][0].ref, wire.at(-1), wire.slice(1, -1), { allowDiagonal: true }));
  } catch (err) {
    // Both nets, or none.
    circuit._restoreNetTopology(topology);
    throw err;
  }
}

/** The parts whose feedback can be an X: one output y, and inputs. */
const GATE = /_gate$|^(?:inverter|buffer|tristate_)/;

/** The gate that is the mirror image of `part` about y = `center` (or x, by
 *  `axis`): the same type, the output and each input on the other side. The
 *  inputs of a gate are equal, so their names do not have to agree. */
function mirrorGate(circuit, part, axis, center) {
  const image = (p) => ({ ...p, [axis]: 2 * center - p[axis] });
  const pins = part.terminalDefs.map((t) => [t.name, image(part.terminalWorld(t.name))]);
  const input = (name) => name !== 'y' && name !== 'en';
  return [...circuit.components.values()].find((other) => other !== part && other.type === part.type && pins.every(([name, at]) =>
    other.terminalDefs.some((t) => (t.name === name || (input(t.name) && input(name))) && samePoint(other.terminalWorld(t.name), at))));
}

/** The feedback from the output `from` to the input `to` ({ comp, term }), and
 *  its mirror image that a net already has: `{ first, refs }`, with the pins
 *  [A1, A2, B1, B2] as `cross` takes them, or null. */
function reciprocalFeedback(circuit, from, to) {
  const [gate, reader] = [from, to].map(({ comp }) => circuit.components.get(comp));
  if (![gate, reader].every((part) => part && GATE.test(part.type)) || from.term !== 'y' || to.term === 'y' || to.term === 'en') return null;
  const p = gate.terminalWorld('y');
  const q = reader.terminalWorld(to.term);
  for (const [axis, along] of [['y', 'x'], ['x', 'y']]) {
    // The output points away from the input: the wire goes back.
    const body = gate.terminalWorld('a')[along];
    if (p[along] === body || Math.sign(p[along] - body) !== Math.sign(p[along] - q[along])) continue;
    // The gate at the other side with the same input shows the center line.
    for (const other of circuit.components.values()) {
      if (other === reader || other.type !== reader.type) continue;
      const center = (other.terminalWorld('y')[axis] + reader.terminalWorld('y')[axis]) / 2;
      if (Math.sign(p[axis] - center) !== -Math.sign(q[axis] - center) || mirrorGate(circuit, reader, axis, center) !== other) continue;
      const pin = other.terminalDefs.find((t) => samePoint(other.terminalWorld(t.name), { ...q, [axis]: 2 * center - q[axis] }));
      const source = mirrorGate(circuit, gate, axis, center);
      const refs = source && [{ comp: source.refdes, term: 'y' }, { comp: other.refdes, term: pin.name }, from, to];
      const first = refs && circuit.netOfTerminal(refs[0]);
      if (first && first === circuit.netOfTerminal(refs[1])) return { first, refs };
    }
  }
  return null;
}

/**
 * Draw the feedback of two gates to each other (a latch, a clock generator)
 * as an X, when the wire between `pins` completes it and the two halves are
 * mirror images. The pins are on one net that has them, or not yet connected.
 * Only wires that the router made change: a wire that the user shaped stays.
 * With no room for the X, the wires stay too. Returns the net, or null.
 */
function crossFeedback(circuit, pins) {
  const [from, to] = pins[0].term === 'y' ? pins : [...pins].reverse();
  const found = reciprocalFeedback(circuit, from, to);
  if (!found) return null;
  const { first, refs } = found;
  const net = circuit.netOfTerminal(from);
  if (net === first || (circuit.netOfTerminal(to) ?? net) !== net) return null;
  const nets = net ? [first, net] : [first];
  if ([...circuit.labels.values()].some((label) => nets.some((one) => one.id === label.netId))) return null;
  const drawn = nets.map((one) => unitEdges(one.paths()));
  // The wire of the feedback is one that the router gives, with or without the wire that came after it.
  const routed = (one, i) => {
    const [output, input] = [refs[2 * i], refs[2 * i + 1]];
    if (one.allowDiagonal || Object.keys(one.wireStyles).length) return false;
    if (!drawn[i].size || !one.terminals.some((ref) => ref.comp === input.comp && ref.term === input.term)) return true;
    const ends = [output, input].map((ref) => circuit.getComponent(ref.comp).terminalWorld(ref.term));
    return [[one.id], nets.map(({ id }) => id)].some((without) => circuit._routerMade(one, without) ||
      circuit._pairRoutes(...ends, circuit._netEnv(new Set(without))).some((path) => within(unitEdges([path]), drawn[i])));
  };
  if (!nets.every(routed)) return null;
  const topology = circuit._snapshotNetTopology();
  try {
    for (const [i, one] of nets.entries()) {
      const input = refs[2 * i + 1];
      one.terminals = one.terminals.filter((ref) => ref.comp !== input.comp || ref.term !== input.term);
      Object.assign(one, { branches: null, route: null, junctions: [], preserveEmpty: true });
    }
    circuit.invalidateRoutingCache();
    for (const [i, one] of nets.entries()) {
      if (one.terminals.length < 2) continue;
      // The other pins of the net keep their wires.
      if (circuit.rerouteNet(one, 'refresh') === false || !within(unitEdges(one.paths()), drawn[i])) throw new Error('the other wires change');
    }
    drawMirroredCross(circuit, refs);
    return circuit.netOfTerminal(from);
  } catch {
    circuit._restoreNetTopology(topology);
    circuit.syncJunctionSolders();
    return null;
  }
}

/** The X of a feedback that `net` completes (crossFeedback). */
export function crossNetFeedback(circuit, net) {
  if (net.allowDiagonal) return null;
  for (const from of net.terminals.filter((ref) => ref.term === 'y')) {
    for (const to of net.terminals) {
      const drawn = to !== from && crossFeedback(circuit, [from, to]);
      if (drawn) return drawn;
    }
  }
  return null;
}

/** The X of a feedback between two pins that no usual wire can join
 *  (crossFeedback): from `ref` to the pin at `point`. */
export function crossPinFeedback(circuit, ref, point) {
  for (const part of circuit.components.values()) {
    const pin = GATE.test(part.type) && part.terminalDefs.find((t) => samePoint(part.terminalWorld(t.name), point));
    if (pin) return crossFeedback(circuit, [{ comp: ref.comp, term: ref.term }, { comp: part.refdes, term: pin.name }]);
  }
  return null;
}
