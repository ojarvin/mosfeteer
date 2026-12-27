/**
 * An input or an output port on a pin in one step. On a pin with no wire, the
 * port is one cell out, in the direction of the pin. On a pin that has a wire,
 * the port joins the wire of the net at the place that looks best: in line
 * with a wire that goes there, or at the middle of a straight run, with room
 * for the port and its name.
 */

import { GRID } from './grid.js';
import { rectsOverlap } from './geometry.js';
import { getSymbol } from './components/index.js';

/** The port types that `port` adds, with the turn for each side. The symbol
 *  of an input is at the left of its pin, and that of an output at the right. */
const TURNS = {
  input: { left: {}, right: { mirror: true }, up: { rotation: 90 }, down: { rotation: 270 } },
  output: { left: { mirror: true }, right: {}, up: { rotation: 270 }, down: { rotation: 90 } },
};
export const PIN_PORT_TYPES = Object.freeze(Object.keys(TURNS));

const SIDES = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };
export const PIN_PORT_SIDES = Object.freeze(Object.keys(SIDES));

/** The farthest place of a port from its wire, in cells. */
const REACH = 16;
/** The length of a port symbol, and half of its width, with some space. */
const BODY = 2 * GRID;
const HALF = 0.75 * GRID;

const sideOf = (dir) => PIN_PORT_SIDES.find((side) => SIDES[side].x === Math.sign(dir.x) && SIDES[side].y === Math.sign(dir.y));

/** The rectangle from `from` to `to`, wider by `pad` on each side. */
const strip = (from, to, pad = 0) => ({
  x: Math.min(from.x, to.x) - pad, y: Math.min(from.y, to.y) - pad,
  w: Math.abs(to.x - from.x) + 2 * pad, h: Math.abs(to.y - from.y) + 2 * pad,
});

const out = (from, d, length) => ({ x: from.x + d.x * length, y: from.y + d.y * length });

/** The places of the port symbol and of its name, for a pin at `at`. */
function portBoxes(at, side, name) {
  const d = SIDES[side];
  const end = out(at, d, BODY);
  const width = 0.5 * GRID * (name.replace(/\\[A-Za-z]+|[_{}$\\]/g, '').length + 1);
  const text = d.y
    ? { x: at.x - width / 2, y: d.y < 0 ? end.y - 1.25 * GRID : end.y, w: width, h: 1.25 * GRID }
    : { x: d.x < 0 ? end.x - width : end.x, y: at.y - HALF, w: width, h: 2 * HALF };
  return [strip(out(at, d, GRID / 4), end, HALF * 0.9), text];
}

/** What a new port must stay away from. */
function obstacles(circuit) {
  const segments = [];
  for (const net of circuit.nets.values()) {
    for (const path of net.paths()) for (let i = 1; i < path.length; i++) segments.push({ net, rect: strip(path[i - 1], path[i]) });
  }
  const bodies = [...circuit.components.values()].filter((part) => part.type !== 'solder').map((part) => ({ ...part.bboxWorld(), of: part.refdes }));
  const texts = [...circuit.labels.values()].filter((label) => label.text?.trim() && !label.hidden).map((label) => ({ ...label.inkRect(), of: `the text ${label.text}` }));
  return { segments, blocks: [...bodies, ...texts] };
}

/** Each place on the wires of `net` where a port can join, best first. */
function placesOnNet(circuit, net, type, name, wanted) {
  const { segments, blocks } = obstacles(circuit);
  const key = (p) => `${p.x},${p.y}`;
  const arms = new Map();
  for (const path of net.paths()) {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const d = { x: Math.sign(b.x - a.x), y: Math.sign(b.y - a.y) };
      if (d.x && d.y) continue;
      for (let p = a; key(p) !== key(b); p = out(p, d, GRID)) {
        const next = out(p, d, GRID);
        for (const [q, side] of [[p, sideOf(d)], [next, sideOf({ x: -d.x, y: -d.y })]]) {
          if (!arms.has(key(q))) arms.set(key(q), { at: q, sides: new Set() });
          arms.get(key(q)).sides.add(side);
        }
      }
    }
  }
  const pins = circuit._netEnv(null).pins;
  const gates = new Set(net.terminals.map(({ comp }) => circuit.getComponent(comp)).flatMap((part) => part.terminalDefs.filter((t) => t.direction === 'gate').map((t) => key(part.terminalWorld(t.name)))));
  const usual = type === 'output' ? 'right' : 'left';
  const cost = (side) => (wanted ? (side === wanted ? 0 : Infinity) : side === usual ? 0 : SIDES[side].y ? 3 : 6);
  const rowsOfOthers = new Set([...circuit.nets.values()].filter((other) => other !== net).flatMap((other) => other.junctions.map(({ y }) => y)));
  // How far the wire goes straight on from a place, to a pin, a turn, or a branch.
  const run = (from, side) => {
    let cells = 0;
    for (let p = from; arms.get(key(p))?.sides.has(side); cells++) {
      p = out(p, SIDES[side], GRID);
      if (arms.get(key(p)).sides.size !== 2 || pins.has(key(p))) return cells + 1;
    }
    return cells;
  };
  const places = [];
  for (const { at, sides } of arms.values()) {
    for (const side of PIN_PORT_SIDES) {
      if (sides.has(side) || cost(side) === Infinity) continue;
      const d = SIDES[side];
      const pin = pins.get(key(at));
      if (pin && sideOf(pin) !== side) continue;
      const [before, after] = d.y ? [run(at, 'left'), run(at, 'right')] : [run(at, 'up'), run(at, 'down')];
      const back = sideOf({ x: -d.x, y: -d.y });
      // The corner at a gate, for example the upper gate of an inverter, is
      // not the place: the middle of the run between the two gates is.
      const inLine = sides.has(back);
      const atLead = sides.size === 2 && inLine && [1, 2].some((cells) => gates.has(key(out(at, SIDES[back], cells * GRID)))) && Math.max(before, after) > 2;
      // In line with a wire, or at the middle of a run. A row where the wire
      // of a different net branches too makes the two halves look the same.
      const shape = atLead ? 4 : inLine ? 0 : 2 + Math.abs(before - after) / 4 - (!d.y && rowsOfOthers.has(at.y) ? 1 : 0);
      const near = d.y ? 1 : 2;
      for (let cells = near; cells <= REACH; cells++) {
        const place = out(at, d, cells * GRID);
        const lead = strip(out(at, d, GRID / 4), place, GRID / 4);
        const boxes = portBoxes(place, side, name);
        if (blocks.some((rect) => rectsOverlap(lead, rect))) break;
        if (segments.some(({ net: other, rect }) => other === net && rectsOverlap(lead, rect))) break;
        if (boxes.some((box) => blocks.some((rect) => rectsOverlap(box, rect)) || segments.some(({ rect }) => rectsOverlap(box, rect)))) continue;
        const crossed = segments.filter(({ rect }) => rectsOverlap(lead, rect)).length;
        places.push({ at, place, side, score: cost(side) + shape + (cells - near) / 2 + 4 * crossed });
        break;
      }
    }
  }
  return places.sort((a, b) => a.score - b.score);
}

/** The place of a port on a pin that has no wire: one cell out, or the first
 *  place farther out where the port and its name are clear. With no such place,
 *  `blocker` is what is in the way. */
function placeAtPin(circuit, ref, name, wanted) {
  const { segments, blocks } = obstacles(circuit);
  const at = circuit.getComponent(ref.comp).terminalWorld(ref.term);
  const pins = circuit._netEnv(null).pins;
  const dir = pins.get(`${at.x},${at.y}`);
  const side = (dir && sideOf(dir)) || wanted || 'right';
  const d = SIDES[side];
  let blocker = null;
  for (let cells = 1; cells <= REACH; cells++) {
    const lead = out(at, d, cells * GRID);
    // A lead that goes over a part or a pin has no clear place after it.
    const over = blocks.find((rect) => rectsOverlap(strip(out(at, d, GRID / 4), lead, GRID / 4), rect));
    if (over || pins.has(`${lead.x},${lead.y}`)) return { blocker: blocker ?? over?.of ?? null };
    const turned = wanted ?? side;
    const place = turned === side ? lead : out(lead, SIDES[turned], 2 * GRID);
    const boxes = portBoxes(place, turned, name);
    const under = blocks.find((rect) => boxes.some((box) => rectsOverlap(box, rect)));
    if (!under && !segments.some(({ rect }) => boxes.some((box) => rectsOverlap(box, rect)))) return { at, place, side: turned };
    blocker ??= under?.of ?? null;
  }
  return { blocker };
}

/** Add an input or an output port with the name `name` to the pin `ref`,
 *  at `side` if given. `displayLabel` is the name with markup. Returns the
 *  port. A failure changes nothing. */
export function addPinPort(circuit, ref, type, name, { side = null, displayLabel = null } = {}) {
  const net = circuit.netOfTerminal(ref);
  const pin = `${ref.comp}.${ref.term}`;
  const free = net ? null : placeAtPin(circuit, ref, name, side);
  const places = net ? placesOnNet(circuit, net, type, name, side).slice(0, 8) : free.place ? [free] : [];
  let failure = null;
  for (const { at, place, side: turned } of places) {
    const { rotation = 0, mirror = false } = TURNS[type][turned];
    const usual = !!getSymbol(type).defaultMirrorX;
    const topology = circuit._snapshotNetTopology();
    const port = circuit.addComponent(type, { refdes: name, ...place, rotation, mirrorX: mirror ? !usual : undefined });
    try {
      if (displayLabel) circuit.renameComponent(port.refdes, port.refdes, { displayLabel });
      if (net) circuit.wireTo(`${port.refdes}.p`, at);
      else circuit.connect(pin, `${port.refdes}.p`);
      return port;
    } catch (error) {
      failure = error;
      circuit.removeComponent(port.refdes);
      circuit._restoreNetTopology(topology);
    }
  }
  throw failure ?? new Error(`there is no room for a port at ${pin}${side ? ` at the side ${side}` : ''}. ${free?.blocker ? `Move ${free.blocker} away from the pin.` : 'Move a part to make room.'}`);
}
