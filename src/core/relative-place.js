/**
 * The place of a new part beside the parts that are there: `add gain B1
 * --right-of H1`. The gap is between the drawn edges, and the pins that face
 * each other are on one line, so that a straight wire joins them.
 */

import { ceilGrid, floorGrid, GRID, snap } from './grid.js';

/** The gap between two drawn edges, in cells. */
export const PLACE_GAP = 4;
/** The same between two logic parts: a clock or an input has its port there. */
export const LOGIC_GAP = 6;
const LOGIC = /_gate$|^(?:dff|latch|inverter|buffer|tristate|mux)/;
/** A tap: how far from its pin a branch leaves a wire. */
export const TAP_DISTANCE = 2 * GRID;
/** The lines of two symbols go over their edges by less than this. */
const LINE_WIDTHS = GRID / 4;

/** Each side: the direction from the old part to the new one. */
const SIDES = {
  'right-of': { x: 1, y: 0 },
  'left-of': { x: -1, y: 0 },
  below: { x: 0, y: 1 },
  above: { x: 0, y: -1 },
};

/** The options of `add` that name a place beside a part. */
export const PLACE_FLAGS = [...Object.keys(SIDES), 'row', 'column'];

/** The drawn box of `part`. Across a row it is the symbol; above and below,
 *  its texts too: they are in the gap there. */
function drawnBox(part, dir) {
  const box = part.inkRectWorld();
  let [top, bottom] = [box.y, box.y + box.h];
  if (dir.y) for (const label of part.circuit.labels.values()) {
    if (label.owner !== part.refdes) continue;
    const ink = label.inkRect();
    // A text at the side of the part takes no room above or below it.
    if (ink.x >= box.x + box.w || ink.x + ink.w <= box.x) continue;
    top = Math.min(top, ink.y);
    bottom = Math.max(bottom, ink.y + ink.h);
  }
  return { left: box.x, right: box.x + box.w, top, bottom };
}

const pinsToward = (part, dir) => part.terminalDefs
  .map((def) => ({ name: def.name, at: part.terminalWorld(def.name) }))
  .map((pin, i) => ({ ...pin, dir: part.circuit._pinDir(part, part.terminalDefs[i], pin.at.x, pin.at.y) }))
  .filter((pin) => pin.dir.x === dir.x && pin.dir.y === dir.y);

/** The line of `part` along `across`: its one pin toward `dir`, or its origin. */
function lineOf(part, dir, across) {
  const pins = pinsToward(part, dir);
  return pins.length === 1 ? pins[0].at[across] : part.transform[across];
}

function pinNamed(part, name) {
  const def = part.terminalDefs.find((pin) => pin.name.toLowerCase() === name.toLowerCase());
  if (!def) throw new Error(`${part.refdes} has no pin ${name}. Its pins are ${part.terminalDefs.map((pin) => pin.name).join(', ')}.`);
  const at = part.terminalWorld(def.name);
  return { at, dir: part.circuit._pinDir(part, def, at.x, at.y) };
}

/** The x or the y of the part `REF`, or halfway between the two parts `A,B`. */
function middleOf(circuit, refs, axis) {
  const places = refs.split(',').map((ref) => circuit.getComponent(ref).transform[axis]);
  return snap(places.reduce((sum, at) => sum + at, 0) / places.length);
}

/**
 * The place `{ x, y }` for a new part, or null if `flags` has none of
 * PLACE_FLAGS. `draft` is the new part, alone in a circuit, at (0,0).
 * `--right-of REF` puts it beside a part, and `--above REF.PIN` in the column
 * of a pin, or of a tap on the wire that leaves the pin to the side. `--pin`
 * names the pin of the new part for the line. `--row` and `--column` take the
 * y and the x of a part, or the middle of two parts.
 */
export function relativePlace(circuit, draft, flags) {
  const sides = Object.keys(SIDES).filter((side) => flags[side]);
  if (!sides.length && !flags.row && !flags.column) {
    if (flags.pin) throw new Error('--pin needs --right-of, --left-of, --above, or --below');
    return null;
  }
  if (flags.at) throw new Error('use --at, or a place beside a part, but not both');
  if (sides.length > 1) throw new Error(`use only one of ${sides.map((side) => `--${side}`).join(' and ')}. --row and --column take the y and the x of a different part.`);
  if (!sides.length && !(flags.row && flags.column)) throw new Error('--row and --column need each other, or --right-of, --left-of, --above, or --below');
  const place = {};
  if (sides.length) {
    const [side] = sides;
    const dir = SIDES[side];
    const [ref, pinName] = flags[side][0].split('.');
    const from = circuit.getComponent(ref);
    const cells = flags.gap ? Number(flags.gap[0]) : LOGIC.test(from.type) && LOGIC.test(draft.type) ? LOGIC_GAP : PLACE_GAP;
    if (!(cells >= 0 && Number.isInteger(cells))) throw new Error('--gap takes a number of cells: 4');
    const [along, across] = dir.x ? ['x', 'y'] : ['y', 'x'];
    const [old, box] = [drawnBox(from, dir), drawnBox(draft, dir)];
    const gap = cells * GRID;
    if (dir.x + dir.y > 0) place[along] = ceilGrid((dir.x ? old.right - box.left : old.bottom - box.top) + gap - LINE_WIDTHS);
    else place[along] = floorGrid((dir.x ? old.left - box.right : old.top - box.bottom) - gap + LINE_WIDTHS);
    let line;
    if (pinName) {
      const pin = pinNamed(from, pinName);
      line = pin.at[across] + pin.dir[across] * TAP_DISTANCE;
    } else line = lineOf(from, dir, across);
    const own = flags.pin ? pinNamed(draft, flags.pin[0]).at[across] : lineOf(draft, { x: -dir.x, y: -dir.y }, across);
    place[across] = snap(line - own);
  }
  if (flags.row) place.y = middleOf(circuit, flags.row[0], 'y');
  if (flags.column) place.x = middleOf(circuit, flags.column[0], 'x');
  return place;
}

const SIDE_NAMES = { x: ['left', 'right'], y: ['top', 'bottom'] };

/** The box of a block or of a pin, with the span on each axis where a wire
 *  can start: a corner has no pin. */
function endOf(circuit, ref) {
  const block = circuit.components.get(ref);
  if (!block) {
    const { comp, term } = circuit.resolveTerm(ref);
    const at = circuit.getComponent(comp).terminalWorld(term);
    return { ref, x: [at.x, at.x], y: [at.y, at.y], pins: { x: [at.x, at.x], y: [at.y, at.y] }, center: at };
  }
  const { x, y, w, h } = block.bboxWorld();
  return { ref, block, x: [x, x + w], y: [y, y + h], pins: { x: [x + GRID, x + w - GRID], y: [y + GRID, y + h - GRID] }, center: { x: x + w / 2, y: y + h / 2 } };
}

/** The pin of block end `end` on the side toward `other`, on `line`. */
function sidePin(end, other, axis, line) {
  if (!end.block) return end.ref;
  const across = axis === 'x' ? 'y' : 'x';
  const side = SIDE_NAMES[axis][+(other.center[axis] > end.center[axis])];
  const offset = line === null ? 0 : line - end.center[across];
  return `${end.ref}.${side}${offset ? `${offset > 0 ? '+' : '-'}${Math.abs(offset)}` : ''}`;
}

/**
 * The refs of a connection with each name of a block (`B1`) as a pin of it
 * (`B1.right+40`): the one that makes the wire to the first other end
 * straight, on a line that no other wire uses. The answer is a list of wires:
 * a source block with inputs on two sides of it has one wire on each side,
 * and not one that goes around it. `single` keeps one wire.
 */
export function facingWires(circuit, refs, { single = false } = {}) {
  const bare = (ref) => circuit.components.get(ref)?.type === 'block';
  if (!refs.some(bare)) return [refs];
  const taken = (ref) => !ref.includes('.') || !!circuit.netOfTerminal(circuit.resolveTerm(ref));
  const pair = (a, b) => {
    const apart = (axis) => a[axis][1] <= b[axis][0] || b[axis][1] <= a[axis][0];
    for (const [axis, across] of [['x', 'y'], ['y', 'x']]) {
      if (!apart(axis)) continue;
      const [from, to] = [Math.max(a.pins[across][0], b.pins[across][0]), Math.min(a.pins[across][1], b.pins[across][1])];
      if (from > to) continue;
      // The middle of the smaller end, if it is in front of the other end.
      const small = a.pins[across][1] - a.pins[across][0] <= b.pins[across][1] - b.pins[across][0] ? a : b;
      const middle = snap(Math.min(Math.max(small.center[across], from), to));
      const lines = [middle];
      // Two cells apart if there is room, and one cell on a small block.
      for (const start of [TAP_DISTANCE, GRID]) for (let step = start; step <= to - from; step += TAP_DISTANCE) lines.push(middle - step, middle + step);
      const pins = lines.filter((line) => line >= from && line <= to).map((line) => [sidePin(a, b, axis, line), sidePin(b, a, axis, line)]);
      const straight = pins.find((ends) => !ends.some((ref, i) => [a, b][i].block && taken(ref)));
      if (straight) return straight;
    }
    // No straight wire. A pin that has a wire is not used again: that joins
    // the two signals. So try the sides that face each other, the wire with
    // one bend, and then the other pins of the sides.
    const axis = apart('x') ? 'x' : 'y';
    const other = axis === 'x' ? 'y' : 'x';
    const near = ([i, j]) => (i === axis && j === axis) || apart(other);
    const all = [[axis, axis], [axis, other], [other, axis], [other, other]];
    // Two paths into one block, from above and from below: one goes into its
    // top, and the other into its bottom.
    const joins = a.block && b.block && apart('x') && apart('y') && [...circuit.components.values()].some((part) => {
      if (part.type !== 'block' || part === a.block || part === b.block) return false;
      const { center } = endOf(circuit, part.refdes);
      return center.x === a.center.x && center.y - b.center.y === b.center.y - a.center.y;
    });
    // The right side of a block has its output: an input is there only if no
    // other side is free.
    const rank = (pair) => 2 * !near(pair) + (pair[1] === 'x' && b.center.x < a.center.x) - (joins && pair[0] === 'x' && pair[1] === 'y');
    const sides = all.sort((one, two) => rank(one) - rank(two));
    const lines = (end, along) => {
      const across = along === 'x' ? 'y' : 'x';
      const [from, to] = end.pins[across];
      const middle = snap(end.center[across]);
      const found = [middle];
      if (end.block) for (let step = GRID; step <= to - from; step += GRID) found.push(middle - step, middle + step);
      return found.filter((line) => !end.block || (line >= from && line <= to));
    };
    const free = (end, to, along, middle) => (middle ? [null] : lines(end, along)).map((line) => sidePin(end, to, along, line)).find((ref) => !end.block || !taken(ref));
    for (const middle of [true, false]) for (const [i, j] of sides) {
      const ends = [free(a, b, i, middle), free(b, a, j, middle)];
      if (ends.every(Boolean)) return ends;
    }
    throw new Error(`${a.ref} and ${b.ref} have no free pins that face each other. Give the block a larger size, or name its pin: ${b.block ? b.ref : a.ref}.top`);
  };
  const [first, ...rest] = refs.map((ref) => endOf(circuit, ref));
  const ends = rest.map((end) => pair(first, end));
  const wires = new Map();
  for (const [from, to] of ends) {
    const side = single || !first.block ? '' : from.match(/\.(?:left|right|top|bottom)/)[0];
    if (!wires.has(side)) wires.set(side, [from]);
    wires.get(side).push(to);
  }
  return [...wires.values()];
}
