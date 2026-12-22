/**
 * The wire at a pin: the segments from the pin to the next junction, pin, or
 * free end. To disconnect the pin, delete them.
 */

import { samePoint } from './geometry.js';
import { pointOnPath } from './wiring.js';

/** The segments `[{ branch, segment }]` of the one wire that leaves pin `ref`
 *  ({ comp, term }), or null: the pin has no wire, touches a different pin
 *  directly, or has more than one wire. */
export function pinRun(circuit, ref) {
  const net = circuit.netOfTerminal(ref);
  const pin = circuit.components.get(ref.comp)?.terminalWorld(ref.term);
  if (!net || !pin) return null;
  const paths = net.paths();
  const at = paths.flatMap((path, branch) => (path.length > 1 && pointOnPath(pin, path) ? [branch] : []));
  if (at.length !== 1) return null;
  const branch = at[0];
  const path = paths[branch];
  const forward = samePoint(path[0], pin);
  if (!forward && !samePoint(path.at(-1), pin)) return null;
  const pins = net.terminalWorlds().filter((point) => !samePoint(point, pin));
  const stops = (point) => pins.some((other) => samePoint(other, point))
    || paths.some((other, index) => index !== branch && pointOnPath(point, other));
  const run = [];
  for (let step = 1; step < path.length; step += 1) {
    const segment = forward ? step : path.length - step;
    run.push({ branch, segment });
    if (stops(path[forward ? segment : segment - 1])) break;
  }
  return run;
}
