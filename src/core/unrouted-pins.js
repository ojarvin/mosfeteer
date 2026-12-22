/**
 * The pins of a net that its wire does not reach. The router gives a pin no
 * wire when parts close it in. The pin stays on its net, so the drawing must
 * say what it does not show: a warning, a mark at the pin, and a Design Check
 * error all read this one list.
 */

import { samePoint } from './geometry.js';
import { pointOnPath } from './wiring.js';

/** The pins of `net` that are apart from its largest wired piece:
 *  `[{ comp, term, point }]`. Pins that touch are one piece with no wire. */
export function netUnroutedPins(circuit, net) {
  if (net.terminals.length < 2) return [];
  const pins = net.terminals.flatMap(({ comp, term }) => {
    const point = circuit.components.get(comp)?.terminalWorld(term);
    return point ? [{ comp, term, point: { x: point.x, y: point.y } }] : [];
  });
  const paths = net.paths().filter((path) => path.length > 1);
  // Pieces of the net: the paths and then the pins, joined where they touch.
  const parent = [...paths, ...pins].map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i];
    return i;
  };
  const join = (a, b) => { parent[find(b)] = find(a); };
  paths.forEach((path, i) => {
    for (let j = i + 1; j < paths.length; j += 1) {
      if (path.some((p) => pointOnPath(p, paths[j])) || paths[j].some((p) => pointOnPath(p, path))) join(i, j);
    }
  });
  pins.forEach(({ point }, k) => {
    paths.forEach((path, i) => { if (pointOnPath(point, path)) join(i, paths.length + k); });
    for (let j = 0; j < k; j += 1) if (samePoint(point, pins[j].point)) join(paths.length + j, paths.length + k);
  });
  const pieces = new Map();
  pins.forEach((pin, k) => {
    const root = find(paths.length + k);
    if (!pieces.has(root)) pieces.set(root, { pins: [], wired: paths.some((_, i) => find(i) === root) });
    pieces.get(root).pins.push(pin);
  });
  const main = [...pieces.values()].reduce((best, piece) => (piece.pins.length - best.pins.length || piece.wired - best.wired) > 0 ? piece : best);
  return [...pieces.values()].filter((piece) => piece !== main).flatMap((piece) => piece.pins);
}

/** Each unrouted pin of the drawing, with its net: `[{ netId, name, ref, point }]`. */
export function unroutedPins(circuit) {
  return [...circuit.nets.values()].flatMap((net) =>
    netUnroutedPins(circuit, net).map(({ comp, term, point }) => ({ netId: net.id, name: net.name, ref: `${comp}.${term}`, point })));
}

/** The warning for `pins`: they are connected, but no wire shows it. */
export function unroutedText(pins) {
  const refs = pins.map((pin) => pin.ref).join(', ');
  const nets = [...new Set(pins.map((pin) => pin.netId))].join(', ');
  return pins.length === 1
    ? `${refs} is on net ${nets}, but there is no room for its wire. Move a part, then reroute the net.`
    : `${refs} are on net ${nets}, but there is no room for their wires. Move a part, then reroute the net.`;
}
