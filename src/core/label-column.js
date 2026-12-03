/**
 * Text labels set by their top-left corner, and stacked one under another
 * in a column: a plot's legend, a tool's table, a column the editor lines
 * up after it has measured the text (main.js alignLabelColumn). The one
 * place a label is set so; on the grid, as `moveTo` puts its anchor.
 */

/** Move a text label so its box's top-left corner is at `corner`. Returns
 *  whether it moved. */
export function placeTopLeft(label, corner) {
  const box = label.bbox();
  const before = label.anchorWorld();
  label.moveTo(corner.x + box.w / 2, corner.y + box.h / 2);
  const after = label.anchorWorld();
  return after.x !== before.x || after.y !== before.y;
}

/**
 * Stack `entries` in a column from `corner`, each a label or `{ label,
 * offset, shift }`: `offset` the least it starts below the corner (a plot's
 * row of panes), `shift` how far right of the column's edge it stands.
 * `gap` between them. Returns `{ moved, bottom }`.
 */
export function stackLabels(entries, corner, { gap = 0 } = {}) {
  let y = corner.y;
  let moved = false;
  for (const entry of entries) {
    const { label, offset = 0, shift = 0 } = entry.label ? entry : { label: entry };
    y = Math.max(y, corner.y + offset);
    if (placeTopLeft(label, { x: corner.x + shift, y })) moved = true;
    const box = label.bbox();
    y = box.y + box.h + gap;
  }
  return { moved, bottom: y - gap };
}

/** The top-left corner of what `labels` (or rects) cover; null for none. */
export function labelsCorner(labels) {
  if (!labels.length) return null;
  const boxes = labels.map((label) => (label.bbox ? label.bbox() : label));
  return { x: Math.min(...boxes.map((r) => r.x)), y: Math.min(...boxes.map((r) => r.y)) };
}
