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
const within = (edges, all) => !!edges && !!all && [...edges].every((edge) => all.has(edge));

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
    if (center % (GRID / 2) || !mirrored(a1, b1) || !mirrored(a2, b2)) continue;
    const frame = ({ ref, at, dir }) => ({ ref, u: at[u] - center, v: at[v], du: dir[u], dv: dir[v] });
    const [near, far] = [[a1, b1], [a2, b2]].map((pair) => pair.map(frame)).sort((p, q) => Math.abs(p[0].u) - Math.abs(q[0].u) || wired(p) - wired(q));
    // The two ends of one net are on the two sides of the center line.
    if (!near[0].u || Math.sign(near[0].u) === Math.sign(far[0].u)) continue;
    // The corners are on the grid, also where the center line is between two of its lines.
    return { offset: Math.abs(center % GRID), pairs: [[near[0], far[0]], [near[1], far[1]]], world: (pu, pv) => ({ [u]: pu + center, [v]: pv }) };
  }
  return null;
}

/** Each X that the frame permits: the path of one net, in the frame. The
 *  center line is `offset` from a line of the grid. */
function* candidates([near, far], offset, joined) {
  const side = Math.sign(near.u);
  const s = Math.abs(near.u);
  const e = Math.abs(far.u);
  // The far end leaves its pin along the center line; the X is on that side.
  if (!far.dv) return;
  const inward = near.du === -side;
  if (!inward && !near.dv) return;
  const from = inward ? far.dv : near.dv;
  // A step out of the gate comes first, if there is room for one.
  const widest = inward && s >= 2 * GRID ? s - GRID : s;
  for (let w = offset || GRID; w <= widest; w += GRID) {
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
        // At a gate, the X clears the far pin by one cell, and goes no farther.
        const past = inward && !joined ? j - 1 : 0;
        // An X that starts on the row behind its gate has a spike there.
        const spike = inward && i && Math.sign(end - start) !== from ? 1 : 0;
        // A wire that leaves its pin and goes back at an angle has a sharp
        // corner: a step along the center line comes first.
        const sharp = !inward && w === s && Math.sign(end - start) !== near.dv ? 1 : 0;
        yield { path, end, rank: [spike, Math.max(FLAT, square), past, -Math.min(height, FULL_SIZE) - Math.min(2 * w, FULL_SIZE), sharp, square, i, j] };
        if (height <= FLAT * 2 * w) continue;
        // The pins are far from each other: a square X in the middle, with a
        // straight wire to it from each end.
        const middle = snap((start + end) / 2 - offset) + offset;
        const half = Math.sign(end - start) * w;
        const long = [[near.u, near.v], ...lead, [side * w, start], [side * w, middle - half], [-side * w, middle + half], [-side * w, end], [-side * e, end], [far.u, far.v]];
        yield { path: long, end, rank: [spike, FLAT, past, -2 * Math.min(2 * w, FULL_SIZE), sharp, FLAT, i, j] };
      }
    }
  }
}

/**
 * The room that an X has when a different pair faces its far pins, as the
 * PMOS pair of a latch faces its NMOS pair: `over(end)` is how many cells too
 * far the row `end` of an X is, and `joined` tells that one net has the pins. Each X gets one half of the gap, so
 * the two have one size, whichever comes first. They share the row in the
 * middle only when the pins are on one net. When the other X is drawn, this
 * one gets the same distance from its pins.
 */
function facingRoom(frame, nets, wires, pins, env) {
  const far = frame.pairs[0][1];
  const at = frame.world(far.u, far.v);
  const [along, across] = frame.world(1, 0).x === frame.world(0, 0).x ? ['y', 'x'] : ['x', 'y'];
  const cells = (v) => ((v - far.v) * far.dv) / GRID;
  const [facing] = pins.filter((pin) => pin.at[along] === at[along] && cells(pin.at[across]) > 0).sort((p, q) => cells(p.at[across]) - cells(q.at[across]));
  if (!facing || env.pins.get(`${facing.at.x},${facing.at.y}`)?.[across] !== -far.dv) return { joined: false, over: () => 0 };
  const gap = cells(facing.at[across]);
  const joined = !!facing.net && facing.net === nets[0][1];
  // The rows where a wire of the facing pin leaves the column of the pins.
  const rows = new Set(!facing.net ? [] : wires.filter(({ net, ends: [p, q] }) => net === facing.net && p[across] === q[across] && [p, q].some((end) => end[along] === at[along]))
    .map(({ ends }) => cells(ends[0][across])).filter((row) => row > 0 && row < gap));
  if (rows.size === 1) {
    const same = gap - [...rows][0];
    if (joined || same < gap / 2) return { joined, over: (end) => Math.abs(cells(end) - same) };
  }
  const half = joined ? gap / 2 : Math.ceil(gap / 2) - 1;
  return { joined, over: (end) => Math.max(0, cells(end) - half) };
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

  const room = facingRoom(frame, nets, wires, pins, env);
  let best = null;
  const flip = (path) => path.map(([u, v]) => [-u, v]);
  for (const { path, end, rank } of candidates(frame.pairs[0], frame.offset, room.joined)) {
    const legs = [path, flip(path)].map((one, i) => examine(one, nets[i], frame.pairs[i].map(({ ref }) => `${ref.comp}.${ref.term}`)));
    if (legs.some((leg) => !leg)) continue;
    // The two nets meet at the center of the X, and at no other place.
    const meets = segments(legs[0].drawn).flatMap((p) => segments(legs[1].drawn).filter((q) => segmentsIntersect(...p, ...q)));
    if (meets.length !== 1) continue;
    const order = [legs[0].crossings + legs[1].crossings, legs[0].names + legs[1].names, legs[0].passed + legs[1].passed, room.over(end), ...rank];
    const first = best && order.findIndex((value, i) => value !== best.order[i]);
    if (!best || (first >= 0 && order[first] < best.order[first])) best = { order, legs };
  }
  if (!best) throw new Error('there is no room for the X. Put the rows farther apart, and then use cross');
  const topology = circuit._snapshotNetTopology();
  try {
    return best.legs.map(({ wire }, i) => circuit.wireTo(frame.pairs[i][0].ref, wire.at(-1), wire.slice(1, -1), { allowDiagonal: true, literal: true, cross: false }));
  } catch (err) {
    // Both nets, or none.
    circuit._restoreNetTopology(topology);
    throw err;
  }
}

/** The gates: one output y, and inputs that are equal. */
const GATE = /_gate$|^(?:inverter|buffer|tristate_)/;
/** The parts with two equal pins. */
const PASSIVE = /^(?:variable_)?(?:resistor|capacitor|inductor)$|^impedance$|^switch_/;
/** The parts of a transistor circuit. */
const ANALOG = /^(?:[np]mosb?|npn|pnp|diode|gm|opamp)$/;
const isAnalog = (part) => ANALOG.test(part.type) || PASSIVE.test(part.type);

/** Whether a wire from pin `from` to pin `to` ({ comp, term }) can be one of
 *  the two wires of an X with its center line along `along`: the feedback from the output of a gate to the input
 *  of a gate, or a wire between two parts of a transistor circuit. A wire
 *  that goes forward from gate to gate, and a block diagram, stay square. */
function canCross(circuit, from, to, along) {
  const [a, b] = [from, to].map(({ comp }) => circuit.components.get(comp));
  if (!a || !b || a === b) return false;
  if (isAnalog(a) && isAnalog(b)) return true;
  if (!GATE.test(a.type) || !GATE.test(b.type) || from.term !== 'y' || to.term === 'y' || to.term === 'en') return false;
  // The output points away from the input: the wire goes back.
  const [out, body, end] = [a.terminalWorld('y'), a.terminalWorld('a'), b.terminalWorld(to.term)].map((p) => p[along]);
  return out !== body && Math.sign(out - body) === Math.sign(out - end);
}

/** The mirror image of the pin `ref` about `axis` = `center`: the same pin of
 *  a different part of the same type whose pins are all mirror images. The
 *  inputs of a gate, and the pins of a passive part, are equal, so their names
 *  do not have to agree. */
function mirrorPin(circuit, ref, axis, center) {
  const part = circuit.components.get(ref.comp);
  const image = (name) => { const p = part.terminalWorld(name); return { ...p, [axis]: 2 * center - p[axis] }; };
  const equal = PASSIVE.test(part.type) ? () => true : GATE.test(part.type) ? (name) => name !== 'y' && name !== 'en' : () => false;
  const pinAt = (other, name) => other.terminalDefs.find((t) => (t.name === name || (equal(t.name) && equal(name))) && samePoint(other.terminalWorld(t.name), image(name)));
  for (const other of circuit.components.values()) {
    if (other === part || other.type !== part.type || !part.terminalDefs.every((t) => pinAt(other, t.name))) continue;
    return { comp: other.refdes, term: pinAt(other, ref.term).name };
  }
  return null;
}

/** The mirror image of the wire from `from` to `to` that a net already has,
 *  where the two wires change sides: `{ first, refs }`, with the pins
 *  [A1, A2, B1, B2] as `cross` takes them, or null. */
function mirroredWire(circuit, from, to) {
  const [p, q] = [from, to].map((ref) => circuit.components.get(ref.comp).terminalWorld(ref.term));
  const reader = circuit.components.get(to.comp);
  for (const [axis, along] of [['y', 'x'], ['x', 'y']]) {
    if (!canCross(circuit, from, to, along)) continue;
    // Each pin across from the end of the wire can show the center line.
    const centers = new Set([...circuit.components.values()].filter((other) => other !== reader && other.type === reader.type)
      .flatMap((other) => other.worldTerminals().filter((t) => t[along] === q[along]).map((t) => (t[axis] + q[axis]) / 2)));
    for (const center of centers) {
      if (Math.sign(p[axis] - center) !== -Math.sign(q[axis] - center)) continue;
      // The X starts at the pins that are nearer to the center line.
      if (isAnalog(reader) && Math.abs(q[axis] - center) > Math.abs(p[axis] - center)) continue;
      const refs = [mirrorPin(circuit, from, axis, center), mirrorPin(circuit, to, axis, center), from, to];
      const first = refs[0] && refs[1] && circuit.netOfTerminal(refs[0]);
      if (first && first === circuit.netOfTerminal(refs[1])) return { first, refs };
    }
  }
  return null;
}

/** The wire of `net` from its pin at `pin` to the first pin or junction on it:
 *  `{ path, rest }`, `rest` the other wires. Null when it is not one wire. */
function legOf(circuit, net, pin) {
  const branches = net.paths();
  const own = branches.filter((path) => pointOnPath(pin, path));
  const from = own.length === 1 && [own[0], [...own[0]].reverse()].find((path) => samePoint(path[0], pin));
  if (!from) return null;
  const stops = [...net.junctions, ...net.terminalWorlds().filter((p) => p && !samePoint(p, pin))];
  for (let i = 1; i < from.length; i++) {
    const [a, b] = [from[i - 1], from[i]];
    const [stop] = stops.filter((p) => pointOnPath(p, [a, b])).sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y));
    if (!stop) continue;
    const kept = [stop, ...from.slice(i)].filter((p, k) => !k || !samePoint(p, stop));
    const others = branches.filter((path) => path !== own[0]);
    // What goes on from there along a different wire is drawn already.
    const double = segments(kept).every(([p, q]) => others.some((path) => segments(path).some((ends) => pointOnPath(p, ends) && pointOnPath(q, ends))));
    return { path: [...from.slice(0, i), stop], rest: double ? others : [...others, kept] };
  }
  return null;
}

/**
 * Draw two wires that change sides (the feedback of a latch or of a clock
 * generator, a cross-coupled pair of transistors) as an X, when the wire
 * between `from` and `to` completes it and the two halves are mirror images.
 * The pins are on one net that has them, or not yet connected.
 * Only wires that the router made change: a wire that the user shaped stays.
 * With no room for the X, the wires stay too. Returns the net, or null.
 */
function crossWires(circuit, from, to) {
  const found = mirroredWire(circuit, from, to);
  if (!found) return null;
  const { first, refs } = found;
  const net = circuit.netOfTerminal(from);
  if (net === first || (circuit.netOfTerminal(to) ?? net) !== net) return null;
  const nets = net ? [first, net] : [first];
  if ([...circuit.labels.values()].some((label) => nets.some((one) => one.id === label.netId))) return null;
  const drawn = nets.map((one) => unitEdges(one.paths()));
  const legs = [];
  // The wire of the feedback is one that the router gives, with or without the wire that came after it.
  const routed = (one, i) => {
    const [output, input] = [refs[2 * i], refs[2 * i + 1]];
    if (Object.keys(one.wireStyles).length) return false;
    const ends = [output, input].map((ref) => circuit.getComponent(ref.comp).terminalWorld(ref.term));
    const wired = one.terminals.some((ref) => ref.comp === input.comp && ref.term === input.term);
    // A net that has an X keeps it: only the wire of this pin goes.
    if (one.allowDiagonal) {
      legs[i] = wired ? legOf(circuit, one, ends[1]) : { rest: one.paths() };
      if (!legs[i]?.path) return !!legs[i];
      const { path } = legs[i];
      const edges = unitEdges([path]);
      return [ends[0], path.at(-1)].some((end) => [[one.id], nets.map(({ id }) => id)].some((without) =>
        circuit._pairRoutes(end, path[0], circuit._netEnv(new Set(without))).some((route) => within(edges, unitEdges([route])))));
    }
    if (!drawn[i]?.size || !wired) return true;
    return [[one.id], nets.map(({ id }) => id)].some((without) => circuit._routerMade(one, without) ||
      circuit._pairRoutes(...ends, circuit._netEnv(new Set(without))).some((path) => within(unitEdges([path]), drawn[i])));
  };
  if (!nets.every(routed)) return null;
  const topology = circuit._snapshotNetTopology();
  try {
    for (const [i, one] of nets.entries()) {
      const input = refs[2 * i + 1];
      one.terminals = one.terminals.filter((ref) => ref.comp !== input.comp || ref.term !== input.term);
      if (legs[i]) circuit._installLiteralPaths(one, legs[i].rest);
      else Object.assign(one, { branches: null, route: null, junctions: [] });
      one.preserveEmpty = true;
    }
    circuit.invalidateRoutingCache();
    for (const [i, one] of nets.entries()) {
      if (legs[i] || one.terminals.length < 2) continue;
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

const keyOf = (ref) => `${ref.comp}.${ref.term}`;

/** The net of each pin, before an edit: crossNet's `before`. */
export function netsOfPins(circuit) {
  return new Map([...circuit.nets.values()].flatMap((net) => net.terminals.map((ref) => [keyOf(ref), net.id])));
}

/** The X that `net` completes (crossWires). Two pins that were on one net
 *  `before` the edit complete nothing: the user has seen their wire, and
 *  can have changed the X back. */
export function crossNet(circuit, net, before) {
  const joined = (from, to) => before.has(keyOf(from)) && before.get(keyOf(from)) === before.get(keyOf(to));
  for (const from of net.terminals) for (const to of net.terminals) {
    const drawn = to !== from && !joined(from, to) && crossWires(circuit, from, to);
    if (drawn) return drawn;
  }
  return null;
}

/** The X of two pins that no usual wire can join (crossWires): `ref`, and the
 *  pin at `point`. */
export function crossPins(circuit, ref, point) {
  const one = { comp: ref.comp, term: ref.term };
  for (const part of circuit.components.values()) {
    const pin = part.terminalDefs.find((t) => samePoint(part.terminalWorld(t.name), point));
    const other = pin && { comp: part.refdes, term: pin.name };
    const drawn = other && (crossWires(circuit, one, other) || crossWires(circuit, other, one));
    if (drawn) return drawn;
  }
  return null;
}
