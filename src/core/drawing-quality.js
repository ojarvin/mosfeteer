/**
 * What makes a correct drawing hard to read: a wire through a text, two parts
 * that are almost in line, a pair that is not a mirror image, a wire with too
 * many bends, two nets that cross more than one time, and an empty band. The Design Check
 * (commands.js) finds errors. These are hints for the one who drew it, and
 * the trial of an AI's answer sends them back (circuit-prompt.js).
 */

import { rectsOverlap, segmentsIntersect } from './geometry.js';
import { GRID, snap } from './grid.js';
import { isShapeKind } from './model.js';
import { replacedNameLabels } from './part-value.js';
import { hiddenSupplyBarLabels } from './supply-bars.js';
import { TRANSFER_FUNCTION_ROLE } from './transfer-function.js';

/** Two parts closer than this to one line are meant to be on it. */
const NEARLY = 2 * GRID;
/** How far apart two parts of a pair can be, in the other direction. */
const NEIGHBOURS = 14 * GRID;
/** The most bends of a wire between two pins. A feedback wire around the
 *  circuit has four. */
const MAX_BENDS = 4;
/** The most cells of a band that has only wires, and the cells that are
 *  enough. Columns need more: a gate, a port, and a name are between them. */
const EMPTY_BAND = { y: { most: 4, enough: 2 }, x: { most: 6, enough: 4 } };
/** How far a wire goes into the box of a text before it touches a letter. */
const TEXT_MARGIN = 0.15 * GRID;

const pointKey = (p) => `${p.x},${p.y}`;
const plain = (name) => String(name).replace(/\\[A-Za-z]+|[{}$\\]/g, '');
/** Parts whose place follows from the pin that they are on. */
const FOLLOWS = /^(?:supply|ground|vcm|input|output|inout|solder|junction)/;

/** The segments of a net, and each run between two pins as its bends. */
function wiresOf(net) {
  const paths = net.paths().filter((path) => path.length > 1);
  return { net, paths, segments: paths.flatMap((path) => path.slice(1).map((p, i) => [path[i], p])) };
}

const nameOf = (net) => (net.name ? plain(net.name) : net.terminals.map(({ comp, term }) => `${comp}.${term}`).slice(0, 2).join(' to '));

function wiresThroughText(circuit, wires) {
  const hidden = hiddenSupplyBarLabels(circuit);
  for (const id of replacedNameLabels(circuit)) hidden.add(id);
  const found = [];
  for (const label of circuit.labels.values()) {
    if (isShapeKind(label.kind) || hidden.has(label.id) || label.role === TRANSFER_FUNCTION_ROLE || !label.text?.trim()) continue;
    const ink = label.inkRect();
    const box = { x: ink.x + TEXT_MARGIN, y: ink.y + TEXT_MARGIN, w: ink.w - 2 * TEXT_MARGIN, h: ink.h - 2 * TEXT_MARGIN };
    if (box.w <= 0 || box.h <= 0) continue;
    const hit = wires.find(({ segments }) => segments.some(([a, b]) => (a.x === b.x || a.y === b.y)
      && rectsOverlap(box, { x: Math.min(a.x, b.x) - 0.5, y: Math.min(a.y, b.y) - 0.5, w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 })));
    if (hit) found.push({ key: `text ${label.owner ?? label.text} ${hit.net.id}`, message: `The wire of the net ${nameOf(hit.net)} goes through the text "${label.text}". Move the part of that text, or the parts of the wire, by some cells.` });
  }
  return found;
}

/** Two parts of one kind that are side by side, or one above the other, but
 *  one or two cells out of line. */
function almostInLine(circuit) {
  const found = [];
  const parts = [...circuit.components.values()].filter((part) => !FOLLOWS.test(part.type) && !part.figure);
  const netOf = circuit.netsByPin();
  const kind = (part) => (/mos/.test(part.type) ? 'mos' : part.type);
  for (let i = 0; i < parts.length; i += 1) for (let j = i + 1; j < parts.length; j += 1) {
    const [a, b] = [parts[i], parts[j]];
    if (kind(a) !== kind(b) || a.transform.rotation % 180 !== b.transform.rotation % 180) continue;
    for (const [axis, across, line] of [['x', 'y', 'row'], ['y', 'x', 'column']]) {
      const off = Math.abs(a.transform[across] - b.transform[across]);
      const apart = Math.abs(a.transform[axis] - b.transform[axis]);
      if (!off || off > NEARLY || apart <= NEARLY || apart > NEIGHBOURS || straightWire(a, b, across, netOf)) continue;
      found.push({ key: `line ${across} ${a.refdes} ${b.refdes}`, message: `${a.refdes} and ${b.refdes} are almost on one ${line}: ${across} is ${a.transform[across]} and ${b.transform[across]}. Put the two parts on the same ${across}.` });
    }
  }
  return found;
}

/** Two transistors on one row with one gate net, or with one source net and
 *  the same type, that are not mirror images. */
function notMirrored(circuit) {
  const found = [];
  const netOf = circuit.netsByPin();
  const gates = new Map();
  for (const part of circuit.components.values()) {
    if (!part.terminalDefs.some((t) => t.direction === 'gate')) continue;
    const net = netOf.get(`${part.refdes}.g`);
    if (!net) continue;
    if (!gates.has(net)) gates.set(net, []);
    gates.get(net).push(part);
  }
  for (const [net, parts] of gates) {
    const [a, b] = parts;
    // Three or more gates are on one straight wire, and an op-amp can drive two from the left.
    if (parts.length !== 2 || a.type !== b.type || a.transform.y !== b.transform.y) continue;
    if (net.terminals.some(({ comp, term }) => term === 'o' || /^i[pm]$/.test(term) || /opamp/.test(circuit.getComponent(comp).type))) continue;
    if (a.transform.mirrorX !== b.transform.mirrorX) continue;
    const left = a.transform.x < b.transform.x ? a : b;
    if (left.transform.mirrorX) continue;
    found.push({ key: `mirror ${a.refdes} ${b.refdes}`, message: `${a.refdes} and ${b.refdes} have one gate net, but their gates do not face each other. Add the left one, ${left.refdes}, with --mirrorX.` });
  }
  return found;
}

/** The wires with a step of one cell: a part is one cell out of line. */
function smallSteps(circuit, wires) {
  const found = [];
  for (const { net, paths } of wires) {
    const pinAt = new Map(net.terminals.map((ref) => [pointKey(circuit.getComponent(ref.comp).terminalWorld(ref.term)), ref]));
    for (const path of paths) for (let i = 3; i < path.length; i += 1) {
      const [a, b, c, d] = path.slice(i - 3, i + 1);
      const axis = a.x === b.x ? 'x' : 'y';
      if (a[axis] !== b[axis] || c[axis] !== d[axis] || Math.abs(b[axis] - c[axis]) !== GRID || b.x + b.y - c.x - c.y !== b[axis] - c[axis]) continue;
      const along = axis === 'x' ? 'y' : 'x';
      if (Math.sign(b[along] - a[along]) !== Math.sign(d[along] - c[along])) continue;
      const [end, from, to] = pinAt.has(pointKey(d)) ? [d, c, b] : [a, b, c];
      const ref = pinAt.get(pointKey(end));
      if (!ref || FOLLOWS.test(circuit.getComponent(ref.comp).type)) continue;
      const name = `${ref.comp}.${ref.term}`;
      found.push({ key: `step ${name}`, message: `The wire to ${name} has a small step. ${name} is at ${axis} ${from[axis]}, and the wire comes from ${axis} ${to[axis]}. Move ${ref.comp} by one cell to make the wire straight.` });
    }
  }
  return found;
}

/** Whether the pins of two parts have a straight wire between them, for
 *  example an output on the line of an input that is not in the middle. */
function straightWire(a, b, axis, netOf) {
  return a.worldTerminals().some((p) => b.worldTerminals().some((q) => p[axis] === q[axis]
    && netOf.has(`${a.refdes}.${p.name}`) && netOf.get(`${a.refdes}.${p.name}`) === netOf.get(`${b.refdes}.${q.name}`)));
}

function manyBends(wires) {
  return wires.filter(({ net, paths }) => net.terminals.length === 2 && paths.length === 1 && paths[0].length - 2 > MAX_BENDS)
    .map(({ net, paths }) => ({ key: `bends ${net.id}`, message: `The wire of the net ${nameOf(net)} has ${paths[0].length - 2} bends. Move a part to make room for a wire with two bends.` }));
}

/** The points where the wires of two nets cross. An X on a center line is
 *  one crossing of two slanted wires. */
function crossingsOf(a, b) {
  const points = new Set();
  for (const [p, q] of a.segments) for (const [r, s] of b.segments) {
    if (!segmentsIntersect(p, q, r, s)) continue;
    const upright = p.x === q.x ? [p, r] : r.x === s.x ? [r, p] : null;
    points.add(upright ? `${upright[0].x},${upright[1].y}` : 'X');
  }
  return points.size;
}

/** Whether each net goes from a drain to the gate of the part that drives the
 *  other one: a latch of two inverters has two crossings. */
function crossCoupled(a, b) {
  const parts = (net, term) => net.terminals.filter((pin) => pin.term === term).map(({ comp }) => comp);
  const drives = (from, to) => parts(from, 'd').some((comp) => parts(to, 'g').includes(comp));
  return drives(a, b) && drives(b, a);
}

/** Whether a net goes to two or more logic gates: the inputs of a sum of
 *  products cross each other at each gate. */
const isLogicBus = (circuit, net) => net.terminals.filter(({ comp }) => /_gate$|^(?:inverter|buffer|mux)/.test(circuit.getComponent(comp).type)).length > 1;

/** The op-amp or the comparator that has one net on each of its two inputs. */
const ampBetween = (a, b) => a.terminals.find(({ comp, term }) => /^i[pm]$/.test(term)
  && b.terminals.some((pin) => pin.comp === comp && pin.term !== term && /^i[pm]$/.test(pin.term)))?.comp;

function repeatedCrossings(circuit, wires) {
  const found = [];
  for (let i = 0; i < wires.length; i += 1) for (let j = i + 1; j < wires.length; j += 1) {
    const count = crossingsOf(wires[i], wires[j]);
    if (count < 2) continue;
    const [a, b] = [wires[i].net, wires[j].net];
    if (isLogicBus(circuit, a) && isLogicBus(circuit, b)) continue;
    if (count === 2 && crossCoupled(a, b)) continue;
    const amp = ampBetween(a, b);
    found.push({ key: `cross ${a.id} ${b.id}`, count, message: `The nets ${nameOf(a)} and ${nameOf(b)} cross ${count} times. ${amp ? `Turn ${amp} over so that its + and - inputs change places: add --mirrorY to its add command, or remove it. Keep each net on its pin, because a swap changes the circuit.` : 'Change the order of the parts so that they cross one time or not at all.'}` });
  }
  return found;
}

/** Two nets with a bend or a dot at one point: they look connected, or the
 *  reader follows the wrong wire. */
function sharedBends(circuit, wires) {
  const bends = new Map();
  const found = [];
  for (const { net, paths } of wires) {
    const pins = new Set(net.terminals.map(({ comp, term }) => pointKey(circuit.getComponent(comp).terminalWorld(term))));
    for (const p of paths.flat()) {
      const key = pointKey(p);
      if (pins.has(key)) continue;
      const other = bends.get(key);
      if (other && other !== net) found.push({ key: `bend ${other.id} ${net.id}`, message: `The wires of the nets ${nameOf(other)} and ${nameOf(net)} touch at (${p.x},${p.y}), so they look connected. Give the parts there more room, for example one or two cells.` });
      else bends.set(key, net);
    }
  }
  return found;
}

/** A band across the drawing with nothing but straight wires through it: the
 *  parts at its two sides can come nearer. The next cell is for the wire that
 *  leaves a pin. */
function emptyBands(circuit, wires) {
  const boxes = [];
  for (const part of circuit.components.values()) boxes.push(part.inkRectWorld());
  for (const label of circuit.labels.values()) if (label.text?.trim() || isShapeKind(label.kind)) boxes.push(label.inkRect());
  const found = [];
  for (const [axis, size, line, words] of [['y', 'h', 'x', ['above', 'below', 'up', 'high']], ['x', 'w', 'y', ['to the left of', 'to the right of', 'to the left', 'wide']]]) {
    const spans = boxes.map((box) => [box[axis], box[axis] + box[size]]);
    // A wire along the band, or a slanted wire, is something in the band.
    for (const { segments } of wires) for (const [a, b] of segments) if (a[line] !== b[line]) spans.push([Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])]);
    spans.sort((a, b) => a[0] - b[0]);
    let end = Infinity;
    for (const [from, to] of spans) {
      const cells = Math.round((from - end) / GRID);
      if (cells > EMPTY_BAND[axis].most) {
        const [first, second, move, extent] = words;
        found.push({ key: `band ${axis} ${snap(end)}`, message: `Between ${axis} ${snap(end)} and ${axis} ${snap(from)} there is nothing, or only wires: the band is ${cells} cells ${extent}. Move all that is ${second} it ${move} by ${(cells - EMPTY_BAND[axis].enough) * GRID} units, nearer to what is ${first} it.` });
      }
      end = end === Infinity ? to : Math.max(end, to);
    }
  }
  return found;
}

/** The hints for `circuit`: `[{ key, message }]`. A key stays the same when a
 *  part moves. */
export function drawingHints(circuit) {
  const wires = [...circuit.nets.values()].map(wiresOf).filter(({ segments }) => segments.length);
  return [...sharedBends(circuit, wires), ...wiresThroughText(circuit, wires), ...almostInLine(circuit), ...notMirrored(circuit), ...smallSteps(circuit, wires), ...manyBends(wires), ...repeatedCrossings(circuit, wires), ...emptyBands(circuit, wires)];
}

/** A line of the list of connections: `# M1: g=V_INP d=X1 s=TAIL`. */
const LISTED = /^#+\s*([\w{}]+)\s*:?\s+((?:\w+=[^\s,]+[\s,]*)+)$/;
const LISTED_PIN = /(\w+)=([^\s,]+)/g;

/** The list of connections in the comments of a script: `[{ ref, pin, net }]`. */
export function listedConnections(lines) {
  return lines.flatMap((line) => {
    const match = LISTED.exec(line.trim());
    return match ? [...match[2].matchAll(LISTED_PIN)].map(([, pin, net]) => ({ ref: plain(match[1]), pin, net: plain(net).toUpperCase() })) : [];
  });
}

/** Where the drawing does not have the connections of `listed`: one hint for
 *  each net of the list that is in two pieces, and for each two nets that
 *  are one in the drawing. */
export function connectionHints(circuit, listed) {
  const netOf = circuit.netsByPin();
  const groupOf = new Map();
  for (const group of circuit.logicalNetGroups()) for (const id of group.netIds) groupOf.set(id, `name ${group.name}`);
  // Each ground symbol, and each supply symbol, is one net with the others of its kind.
  const railOf = (net) => net.terminals.map(({ comp }) => circuit.getComponent(comp).type).find((type) => /^(?:supply|ground)$/.test(type));
  const drawn = (ref, pin) => {
    const net = netOf.get(`${ref}.${pin}`);
    return net ? railOf(net) ?? groupOf.get(net.id) ?? net.id : `open ${ref}.${pin}`;
  };
  const [byName, byDrawn] = [new Map(), new Map()];
  for (const { ref, pin, net } of listed) {
    if (!circuit.components.get(ref)?.terminalDefs.some((def) => def.name === pin)) continue;
    const entry = { name: `${ref}.${pin}`, net, drawn: drawn(ref, pin) };
    if (!byName.has(net)) byName.set(net, []);
    byName.get(net).push(entry);
    if (!byDrawn.has(entry.drawn)) byDrawn.set(entry.drawn, []);
    byDrawn.get(entry.drawn).push(entry);
  }
  const found = [];
  for (const [net, [first, ...rest]] of byName) {
    const other = rest.find((entry) => entry.drawn !== first.drawn);
    if (other) found.push({ key: `open ${net}`, message: `In your list, ${first.name} and ${other.name} are on the net ${net}. The drawing does not connect them. Correct the list or the script.` });
  }
  for (const [drawnNet, [first, ...rest]] of byDrawn) {
    // The rails of two supplies can have two names.
    if (/^(?:supply|ground)$/.test(drawnNet)) continue;
    const other = rest.find((entry) => entry.net !== first.net);
    if (other) found.push({ key: `short ${first.net} ${other.net}`, message: `The drawing connects ${first.name} and ${other.name}. In your list, they are on two nets, ${first.net} and ${other.net}. Correct the list or the script.` });
  }
  return found;
}
