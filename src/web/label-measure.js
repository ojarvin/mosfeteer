/**
 * A label's text measured as a page draws it: the editor's canvas
 * (main.js), and a report's plots at the size the report prints them.
 * `paddedLineBounds` is plain geometry, checked without a page.
 */

/**
 * The union of a label's line rectangles (client pixels). It is made wider by the
 * label's padding (`{ left, top, right, bottom }` in world units, each
 * `scale.x`/`scale.y` pixels on screen). Each line is measured on its own:
 * a wrapper around several lines is as wide as the box it was given, which
 * can feed the last measurement back into the next. Null without lines.
 */
export function paddedLineBounds(rects, padding, scale) {
  const lines = rects.filter((rect) => rect.width > 0 && rect.height > 0);
  if (!lines.length) return null;
  const left = Math.min(...lines.map((rect) => rect.left)) - padding.left * scale.x;
  const top = Math.min(...lines.map((rect) => rect.top)) - padding.top * scale.y;
  const right = Math.max(...lines.map((rect) => rect.right)) + padding.right * scale.x;
  const bottom = Math.max(...lines.map((rect) => rect.bottom)) + padding.bottom * scale.y;
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function clientRectToSvgBounds(svg, rect) {
  if (!svg || !rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  const inverse = svg.getScreenCTM?.()?.inverse?.();
  const point = svg.createSVGPoint?.();
  if (!inverse || !point) return null;
  const map = (x, y) => {
    point.x = x;
    point.y = y;
    return point.matrixTransform(inverse);
  };
  const corners = [
    map(rect.left, rect.top),
    map(rect.right, rect.top),
    map(rect.left, rect.bottom),
    map(rect.right, rect.bottom),
  ];
  const x = Math.min(...corners.map((p) => p.x));
  const y = Math.min(...corners.map((p) => p.y));
  const x1 = Math.max(...corners.map((p) => p.x));
  const y1 = Math.max(...corners.map((p) => p.y));
  return { x, y, w: x1 - x, h: y1 - y };
}

/** Measure the tight glyph rectangle emitted by the live SVG. SVG <text>
 * exposes getBBox() directly; MathML lives in a foreignObject, so use a Range
 * around its rendered contents and map the screen rectangle back into the
 * SVG's world coordinates. `svg` is the drawing the group is in. */
export function renderedLabelTextBounds(group, svg) {
  if (!group || !svg) return null;
  const text = group.querySelector('text');
  if (text?.getBBox) {
    try {
      const box = text.getBBox();
      if (box.width > 0 && box.height > 0) return { x: box.x, y: box.y, w: box.width, h: box.height };
    } catch { /* an unfitted/hidden SVG text node can reject getBBox */ }
  }
  const math = group.querySelector('.schematic-math-label');
  if (!math) return null;
  try {
    // A table on the drawing is measured whole, its rules and cells' room
    // in it; math, by its formulas.
    const table = math.querySelector('.schematic-table');
    const mathNodes = table ? [table] : [...math.querySelectorAll('math')];
    const rects = mathNodes.map((node) => {
      const client = node.getBoundingClientRect?.();
      if (client?.width > 0 && client.height > 0) return client;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    });
    // The foreignObject reserves six CSS pixels of padding around the math,
    // in world units: converted at the zoom, so zooming never changes the box.
    const css = getComputedStyle(math);
    const matrix = svg.getScreenCTM();
    const padding = {
      left: Number.parseFloat(css.paddingLeft) || 0,
      top: Number.parseFloat(css.paddingTop) || 0,
      right: Number.parseFloat(css.paddingRight) || 0,
      bottom: Number.parseFloat(css.paddingBottom) || 0,
    };
    const expanded = paddedLineBounds(rects, padding, { x: Math.hypot(matrix.a, matrix.b), y: Math.hypot(matrix.c, matrix.d) });
    if (!expanded) return null;
    return clientRectToSvgBounds(svg, expanded);
  } catch { return null; }
}

/**
 * The text of each label in `svg` (a drawing's markup), measured drawn at
 * `ptPerUnit` points a world unit, the size a report prints it: id ->
 * `{ w, h }` in world units. Glyph widths do not scale exactly with the
 * text size, so a width measured at the canvas's zoom can fall short in
 * print.
 */
export function measureDrawnLabels(svg, ptPerUnit) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;';
  host.innerHTML = svg;
  document.body.append(host);
  try {
    const root = host.querySelector('svg');
    const [, , w, h] = (root?.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    if (!(w > 0) || !(h > 0)) return new Map();
    root.setAttribute('width', `${w * ptPerUnit}pt`);
    root.setAttribute('height', `${h * ptPerUnit}pt`);
    return new Map([...root.querySelectorAll('[data-label-id]')]
      .map((group) => [group.getAttribute('data-label-id'), renderedLabelTextBounds(group, root)])
      .filter(([, bounds]) => bounds));
  } finally {
    host.remove();
  }
}
