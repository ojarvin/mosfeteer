/**
 * The design an undo snapshot holds, read from its text one time for each
 * reader of it after an edit: the commit flash, the symmetry mirror, and
 * the checks of a drop and of a rail joined. These read the copy and never
 * change it. A copy that becomes the live design is made with its own
 * loadDocument.
 */

import { loadDocument } from '../core/document.js';

let last = { text: null, circuit: null };

/** A read-only copy of the design in snapshot `text`. */
export function snapshotCircuit(text) {
  if (last.text !== text) last = { text, circuit: loadDocument(JSON.parse(text)) };
  return last.circuit;
}
