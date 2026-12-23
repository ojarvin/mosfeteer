/**
 * The input signs of a sum or a multiply junction, as each control for them
 * reads and sets them: the `-` key, the menu, the radial menu, and the pin
 * table of the side panel. A sign shows beside a wired input only, so only
 * a wired input can change its sign.
 */

import { editor } from './editor-state.js';
import { commit } from './main.js';
import { logLine } from './status-bar-ui.js';

const JUNCTION_TYPES = new Set(['signal_sum', 'signal_multiply']);

/** Whether a part has input signs. */
export const isJunction = (component) => JUNCTION_TYPES.has(component?.type);

/** The side of a part that a pin is on in the drawing, turned as the part is. */
function sideOf(component, name) {
  const pin = component.terminalWorld(name);
  const dx = pin.x - component.transform.x;
  const dy = pin.y - component.transform.y;
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'Left' : 'Right';
  return dy < 0 ? 'Top' : 'Bottom';
}

/** The inputs of a junction: [{ name, side, wired, negative }]. No inputs for
 *  a different part. */
export function signedInputs(component) {
  if (!isJunction(component)) return [];
  return component.terminalDefs.filter((terminal) => terminal.signalRole === 'input').map(({ name }) => ({
    name,
    side: sideOf(component, name),
    wired: !!editor.circuit.netOfTerminal({ comp: component.refdes, term: name }),
    negative: !!component.negativeInputs?.has(name),
  }));
}

/** Flip the sign of one input, as one undo step. */
export function flipInputSign(refdes, name) {
  const input = signedInputs(editor.circuit.components.get(refdes)).find((one) => one.name === name);
  if (!input?.wired) return;
  const negative = !input.negative;
  commit(() => editor.circuit.setSignalInputNegative(refdes, name, negative));
  logLine(`${refdes}.${name}: ${negative ? 'negative' : 'positive'}`);
}
