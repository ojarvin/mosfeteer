/**
 * Arrowheads that a command puts on a wire at a pin. They are the same
 * arrowheads that the style menu puts on a wire (`net.wireStyles`), so the
 * editor shows and changes them in the same way. A wire drawn into a block
 * gets one automatically, in the direction of the wiring (`wireDirection`).
 */

import { arrowheadEnds, polylineArrowheadStyles, polylineArrowheadValue } from './line-style.js';
import { roomyType } from './components/categories.js';
import { samePoint } from './geometry.js';
import { TRANSFER_FUNCTION_TYPES } from './transfer-function.js';

/** Signal-flow inputs whose wires carry an arrowhead into them without
 *  being asked: a sum's or multiplier's inputs and a transfer function's
 *  input, a quantizer's, or a rate changer's (a gain's triangle already
 *  points the way). By pin ("x,y"). */
export const AUTO_ARROW_TYPES = new Set(['signal_sum', 'signal_multiply', 'quantizer', 'downsample', 'upsample', ...Object.keys(TRANSFER_FUNCTION_TYPES)]);

/** Whether the wire into this pin has an arrowhead without being asked. */
export function drawsOwnArrowhead(component, name) {
  return AUTO_ARROW_TYPES.has(component.type)
    && component.terminalDefs.some((terminal) => terminal.name === name && terminal.signalRole === 'input');
}

/** The pin, its net, and each drawn path of the net that ends at the pin. */
function pinPaths(circuit, ref) {
  const pin = circuit.resolveTerm(ref);
  const net = circuit.netOfTerminal(pin);
  const point = circuit.getComponent(pin.comp).terminalWorld(pin.term);
  const ends = (net?.paths() || [])
    .map((path, branch) => ({ path, branch, start: samePoint(path[0], point), end: samePoint(path.at(-1), point) }))
    .filter(({ path, start, end }) => path.length > 1 && (start || end));
  return { pin, net, ends };
}

const headsOf = (net, { path, branch }) => arrowheadEnds(polylineArrowheadValue(net.wireStyles, branch, path, net.style?.arrowhead));

/** Whether a wire has an arrowhead of its style at the pin `ref`. */
export function hasPinArrowhead(circuit, ref) {
  const { net, ends } = pinPaths(circuit, ref);
  return ends.some((each) => {
    const heads = headsOf(net, each);
    return (each.start && heads.start) || (each.end && heads.end);
  });
}

/** Put an arrowhead into the pin `ref` on each wire that ends there, or
 *  remove it. An arrowhead at the other end of the wire stays. */
export function setPinArrowhead(circuit, ref, on = true) {
  const { pin, net, ends } = pinPaths(circuit, ref);
  const name = `${pin.comp}.${pin.term}`;
  if (!net) throw new Error(`${name} is not connected. Connect the pin first, then add the arrowhead.`);
  if (!ends.length) throw new Error(`No wire ends at ${name}.`);
  for (const each of ends) {
    const heads = headsOf(net, each);
    const start = each.start ? on : heads.start;
    const end = each.end ? on : heads.end;
    const value = start && end ? 'both' : start ? 'start' : end ? 'end' : 'none';
    net.wireStyles = polylineArrowheadStyles(net.wireStyles, each.branch, each.path, value);
  }
  return pin;
}

/** The parts of a block diagram. A net that has a different part is a node of
 *  a circuit: it carries no direction. */
const isDiagramPart = (type) => roomyType(type) || /^(input|output|inputoutput|port|adc|dac)$/.test(type);

/**
 * The direction of a wire that is about to be drawn from the pin `from` to
 * the pin `to` (null for a free point or a wire). Call the result after the
 * wire is drawn: it puts an arrowhead into the block where the wire ends. A
 * wire that ends on a wire, or on a pin that has one, is a branch of that
 * signal: the arrowhead goes into the pin where the branch starts. A pin
 * that had a wire keeps its arrowheads.
 */
export function wireDirection(circuit, from, to) {
  const free = (ref) => ref && !circuit.netOfTerminal(circuit.resolveTerm(ref));
  const head = free(to) ? to : free(from) ? from : null;
  const pin = head && circuit.resolveTerm(head);
  return () => {
    if (!pin || circuit.getComponent(pin.comp).type !== 'block') return;
    const parts = (circuit.netOfTerminal(pin)?.terminals || []).map(({ comp }) => comp);
    if (new Set(parts).size < 2 || !parts.every((comp) => isDiagramPart(circuit.getComponent(comp).type))) return;
    if (pinPaths(circuit, pin).ends.length) setPinArrowhead(circuit, pin);
  };
}
