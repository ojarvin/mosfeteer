import { GRID } from '../grid.js';

/**
 * Symbol definition factory. Enforces the contract:
 *  - each terminal position is on the GRID (multiple of 40)
 *  - the bounding box corners/extents are on the GRID (unless the symbol has
 *    no terminals — pure annotations like solder can use a dot-sized bbox)
 *  - terminal names are unique
 * The terminal list can be empty for pure annotations (for example solder dots).
 * Symbol body graphics can use arbitrary coordinates.
 */
export function defineSymbol(def) {
  validateSymbol(def);
  return Object.freeze({
    ...def,
    terminals: Object.freeze(def.terminals.map(Object.freeze)),
    graphics: markTerminalLeads(def.graphics || [], def.terminals),
  });
}

/**
 * An open absolute path that starts or ends on a terminal is a pin lead. The
 * renderer draws leads in the same single ink path as wires, so a lead and
 * the wire meeting it at the terminal are rasterized one time, without a seam or
 * doubled anti-aliased edges.
 */
function markTerminalLeads(graphics, terminals) {
  const points = new Set(terminals.map((t) => `${t.x},${t.y}`));
  return graphics.map((g) => {
    if (g.kind !== 'path' || (g.style && g.style !== 'symbol') || g.terminalLead !== undefined) return g;
    const d = String(g.d || '').trim();
    // Only absolute move/line/cubic paths: their first and last numbers are points.
    if (!/^M[-\d\s.,eELC]*$/.test(d)) return g;
    const numbers = d.match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
    if (numbers.length < 4) return g;
    const ends = [`${numbers[0]},${numbers[1]}`, `${numbers[numbers.length - 2]},${numbers[numbers.length - 1]}`];
    return ends.some((key) => points.has(key)) ? { ...g, terminalLead: true } : g;
  });
}

export function validateSymbol(def) {
  const terms = def.terminals;
  if (!Array.isArray(terms)) {
    throw new Error(`symbol "${def.type}" must define a terminals array`);
  }
  const names = new Set();
  for (const t of terms) {
    if (!t.name || names.has(t.name)) {
      throw new Error(`symbol "${def.type}": terminal names must be unique, got "${t.name}"`);
    }
    names.add(t.name);
    if (!Number.isInteger(t.x / GRID) || !Number.isInteger(t.y / GRID)) {
      throw new Error(
        `symbol "${def.type}": terminal "${t.name}" at (${t.x},${t.y}) is NOT on the ${GRID}-unit grid`
      );
    }
  }
  // Pure annotations (no terminals, for example solder dots) are placed directly on a
  // grid point and never routed through, so their bbox can be the drawn size
  // rather than an aligned grid cell.
  if (terms.length > 0) {
    const r = def.bbox;
    for (const [k, v] of Object.entries(r)) {
      if (!Number.isInteger(v / GRID)) {
        throw new Error(`symbol "${def.type}": bounding box ${k}=${v} is NOT on the ${GRID}-unit grid`);
      }
    }
  }
}
