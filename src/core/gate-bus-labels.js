/**
 * The name labels beside a gate wire that runs straight through transistors.
 * Three or more gates on one row share one straight wire, which passes the
 * bodies between its ends. The name of a passed transistor is in the way of
 * that wire, so the router goes around: the name moves one cell first, to
 * the side of the source, where no diode connection is.
 */

import { GRID } from './grid.js';

const MOS = /^[np]mosb?$/;

/** The transistors of `refs` ({ comp, term }) with the gate on a row, as
 *  { part, gate, back }: `back` is the far edge of the body on that row. */
function rowGates(circuit, refs) {
  const found = new Map();
  for (const { comp, term } of refs) {
    const part = circuit.components.get(comp);
    if (term !== 'g' || !part || !MOS.test(part.type)) continue;
    const gate = part.terminalWorld('g');
    const back = { x: part.transform.x, y: part.transform.y };
    if (gate.y === back.y) found.set(comp, { part, gate, back });
  }
  return [...found.values()];
}

/** Move the name of `part` `cells` off the row of its gate, or do nothing when
 *  it is not on that row. Returns how to put it back, or null. */
function moveName(circuit, part, cells = 1) {
  const label = circuit.labelOf(part.refdes);
  const at = label?.anchorWorld();
  if (!at || at.y !== part.transform.y) return null;
  const side = Math.sign(part.terminalWorld('s').y - part.transform.y) || -1;
  label.moveTo(at.x, at.y + side * cells * GRID);
  return () => label.moveTo(at.x, at.y);
}

/** Whether a wire of `net` runs along the row from the gate through the body. */
function passes(net, { gate, back }) {
  const [from, to] = [Math.min(gate.x, back.x), Math.max(gate.x, back.x)];
  return net.paths().some((path) => path.some((p, i) => {
    const q = path[i - 1];
    return q && p.y === gate.y && q.y === gate.y && Math.min(p.x, q.x) <= from && Math.max(p.x, q.x) >= to;
  }));
}

/** Draw the wire that connects `refs` with `draw()`, which returns the net.
 *  A name that is in the way of a straight gate wire moves one cell. */
export function drawPastGateNames(circuit, refs, draw) {
  const pins = refs.flatMap((ref) => circuit.netOfTerminal(ref)?.terminals ?? [ref]);
  const gates = rowGates(circuit, pins);
  const moved = new Map();
  for (const at of gates) {
    const away = Math.sign(at.back.x - at.gate.x);
    // A gate on the same row beyond the body: the wire to it passes the body.
    if (!gates.some((other) => other !== at && other.gate.y === at.gate.y && (other.gate.x - at.back.x) * away > 0)) continue;
    // The router keeps clear of a name beside the row too: farther away for now.
    const undo = moveName(circuit, at.part, 2);
    if (undo) moved.set(at.part.refdes, undo);
  }
  let net;
  try {
    net = draw();
  } catch (error) {
    for (const undo of moved.values()) undo();
    throw error;
  }
  if (!net) return net;
  for (const at of rowGates(circuit, net.terminals)) {
    moved.get(at.part.refdes)?.();
    if (passes(net, at)) moveName(circuit, at.part);
  }
  return net;
}

/** Connect `refs` as Circuit#connect does. With three or more gates on one
 *  row, the straight gate wire comes first, from each gate to the next one,
 *  and the other pins join it. A net that has wires keeps them. */
export function connectPins(circuit, refs) {
  const rows = new Map();
  for (const at of rowGates(circuit, refs)) rows.set(at.gate.y, [...(rows.get(at.gate.y) ?? []), at]);
  const row = ([...rows.values()].sort((a, b) => b.length - a.length)[0] ?? []).sort((a, b) => a.gate.x - b.gate.x);
  const gates = row.map(({ part }) => ({ comp: part.refdes, term: 'g' }));
  const plain = () => drawPastGateNames(circuit, refs, () => circuit.connect(...refs));
  const twice = new Set(refs.map(({ comp, term }) => `${comp}.${term}`)).size < refs.length;
  // Two gates get this wire too when the net has other pins with wires: the
  // diode connection of a mirror that a second command completes.
  const wired = refs.filter((ref) => circuit.netOfTerminal(ref));
  const least = wired.length ? 2 : 3;
  if (row.length < least || twice || wired.some(({ term }) => term === 'g') || wired.length === refs.length) return plain();
  const others = refs.filter(({ comp, term }) => term !== 'g' || !gates.some((gate) => gate.comp === comp));
  const topology = circuit._snapshotNetTopology();
  try {
    const net = drawPastGateNames(circuit, gates, () => {
      let drawn = circuit.connect(gates[0], gates[1]);
      for (let i = 2; i < gates.length; i++) drawn = circuit.wireTo(`${gates[i].comp}.g`, row[i - 1].gate);
      return drawn;
    });
    if (!others.length) return net;
    // The other pins get their own wire first. One wire then joins the two: from
    // the drain of a transistor to its own gate, which is a diode connection,
    // or else between the two pins that are nearest to each other.
    if (others.length > 1) circuit.connect(...others);
    const place = ({ comp, term }) => circuit.getComponent(comp).terminalWorld(term);
    const away = (a, b) => Math.abs(place(a).x - place(b).x) + Math.abs(place(a).y - place(b).y);
    const [gate, other] = gates.flatMap((a) => others.map((b) => [a, b]))
      .sort(([a, b], [c, d]) => (c.comp === d.comp) - (a.comp === b.comp) || away(a, b) - away(c, d))[0];
    return drawPastGateNames(circuit, [gate, other], () => circuit.wireTo(`${other.comp}.${other.term}`, place(gate)));
  } catch {
    // No room for one of the wires: one layout for all the pins, or its refusal.
    circuit._restoreNetTopology(topology);
    return plain();
  }
}
