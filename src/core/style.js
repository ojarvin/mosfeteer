/**
 * Centralized schematic line styles.
 *
 * Symbols and wires select a stroke role through `style`. Roles differ only in
 * width, cap, and join; filled body shapes use polygon fill instead.
 *
 *   line       legacy/default fallback (flat caps, miter joins)
 *   thick      heavier legacy linework (~1.5x default)
 *   symbol     normal textbook linework
 *   wire       projecting square caps, so the half-width extension at a
 *              terminal overlaps the pin lead inside the shared ink path and a
 *              wire meeting a lead at a right angle fills the corner square
 *   annotation visual lines/arrows (round ends)
 *   emph       emphasis (MOSFET gate bar, BJT base bar)
 *   ground     ground bars
 *   supply     power slabs
 */
const STROKES = {
  line: { width: 6, cap: 'flat', join: 'miter' },
  thick: { width: 9, cap: 'flat', join: 'flat' },
  symbol: { width: 6, cap: 'butt', join: 'miter' },
  wire: { width: 6, cap: 'square', join: 'miter' },
  annotation: { width: 6, cap: 'round', join: 'miter' },
  emph: { width: 9.6, cap: 'butt', join: 'miter' },
  ground: { width: 11.6, cap: 'butt', join: 'miter' },
  supply: { width: 7.2, cap: 'butt', join: 'miter' },
};

/** The drawing's ink: each stroke and text without a color of its own,
 *  the report's text and rules (style.css --svg-ink, test/single-source.test.js). */
export const DEFAULT_INK = '#111';
/** The drawing's grid lines (style.css --grid). */
export const GRID_INK = '#e9e9e9';
/** The colors of an exported dark drawing, as style.css html.dark sets the
 *  editor's (--paper, --svg-ink, --grid, --svg-dim). */
export const DARK_EXPORT = Object.freeze({ paper: '#161618', ink: '#e8e8ec', grid: '#2b2b30', dim: '#55555a' });

/** Named semantic colors. Values are intentionally mutable so a theme can
 * update a token and already-loaded drawings immediately pick it up. */
export const COLOR_PALETTE = {
  red: '#df4d59',
  orange: '#e98f54',
  yellow: '#e8bb52',
  green: '#83d269',
  teal: '#3dc1aa',
  blue: '#509ce1',
  indigo: '#726bd7',
  purple: '#a969ce',
  pink: '#dd6baa',
  cyan: '#2cb6de',
  lime: '#b2d731',
  magenta: '#c654d6',
  emerald: '#32c174',
  crimson: '#cd2a46',
  cobalt: '#346dd8',
  brown: '#bd7134',
  slate: '#9aa7b8',
  gray: '#7a7d85',
};

/** Earlier values of the palette tokens. A document stores a picked color as
 * its literal value when it predates tokens, so the old values still resolve to
 * their token and pick up its current value. */
const PREVIOUS_PALETTE_VALUES = {
  '#d96c75': 'red',
  '#e59f71': 'orange',
  '#e4c16f': 'yellow',
  '#9acb8a': 'green',
  '#62b5a7': 'teal',
  '#6fa8dc': 'blue',
  '#8f8bd1': 'indigo',
  '#b08ac6': 'purple',
  '#d889b5': 'pink',
  '#4cb8d8': 'cyan',
  '#b3cf52': 'lime',
  '#c475cf': 'magenta',
  '#4fbd82': 'emerald',
  '#c9485e': 'crimson',
  '#5580d0': 'cobalt',
  '#b98052': 'brown',
};

const VALUE_TOKENS = new Map([
  ...Object.entries(PREVIOUS_PALETTE_VALUES),
  ...Object.entries(COLOR_PALETTE).map(([name, value]) => [value, name]),
]);

/** The palette token a stored color names -- a token, `$token`, or a current
 * or earlier palette value -- or null for any other color. */
export function colorToken(value) {
  if (typeof value !== 'string' || !value) return null;
  const token = value.startsWith('$') ? value.slice(1) : value;
  if (Object.prototype.hasOwnProperty.call(COLOR_PALETTE, token)) return token;
  return VALUE_TOKENS.get(value.toLowerCase()) || null;
}

export function resolveColor(value) {
  if (typeof value !== 'string' || !value) return DEFAULT_INK;
  const token = colorToken(value);
  return token ? COLOR_PALETTE[token] : value;
}

/** Editor rendering: default ink follows the page theme through CSS `color`.
 * Standalone exports keep literal colors and never use this. */
export function themeInkSvg(svg) {
  return String(svg).replace(/\b(stroke|fill)="(?:#111|#111111|#292929|#333)"/gi, '$1="currentColor"');
}

export function setColorToken(token, value) {
  if (!Object.prototype.hasOwnProperty.call(COLOR_PALETTE, token)) throw new Error(`unknown color token "${token}"`);
  if (typeof value !== 'string' || !value) throw new Error('color token value must be a CSS color');
  COLOR_PALETTE[token] = value;
  return value;
}

// ----- fonts: each face and stack the drawing, the report, and the exports name -----

/** The math font's name (fonts/latinmodern-math.woff2). */
export const MATH_FONT_NAME = 'Latin Modern Math';
/** Math text: the math font, then its look-alikes. */
export const MATH_FONT_FAMILY = `'${MATH_FONT_NAME}','Computer Modern','CMU Serif','STIX Two Math','Cambria Math','DejaVu Serif',serif`;
/** A label's text. */
export const TEXT_FONT_FAMILY = 'sans-serif';
/** A label in a monospace face. */
export const MONO_FONT_FAMILY = "'DejaVu Sans Mono','Menlo','Consolas','Liberation Mono',monospace";
/** The editor's own marks on the drawing (hints, measures, captions): the system's face. */
export const UI_FONT_FAMILY = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
/** The report's text font's name (fonts/lmroman10-*.woff2). */
export const REPORT_FONT_NAME = 'Latin Modern Roman';
/** The report's code. */
export const REPORT_MONO_FAMILY = '"Latin Modern Mono", ui-monospace, Menlo, Consolas, monospace';
/** The report's text: its font, then LaTeX's look-alikes. */
export const REPORT_FONT_FAMILY = `"${REPORT_FONT_NAME}", "LM Roman 10", "CMU Serif", "Computer Modern Serif", Georgia, "Times New Roman", serif`;

const SVG_SPECIAL = /[&<>"']/;
const SVG_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

/** Escape a value for use in SVG text or a quoted attribute. Most values
 *  have nothing to escape, and pass through without a copy. */
export function escapeSvg(value) {
  const text = String(value);
  return SVG_SPECIAL.test(text) ? text.replace(/[&<>"']/g, (ch) => SVG_ESCAPES[ch]) : text;
}

/** The same escape for HTML text and attributes (the notes, a report). */
export const escapeHtml = escapeSvg;

function strokeParts(styleName, miterLimit, color = DEFAULT_INK, width) {
  const s = STROKES[styleName] || STROKES.line;
  const limit = Number.isFinite(miterLimit) && miterLimit > 0 ? ` stroke-miterlimit="${miterLimit}"` : '';
  return `stroke="${escapeSvg(color)}" stroke-width="${width ?? s.width}" stroke-linecap="${s.cap}" stroke-linejoin="${s.join}"${limit}`;
}

export function strokeAttrs(styleName, miterLimit) {
  return strokeParts(styleName, miterLimit);
}

/** A stroke role's width at normal line width. */
export const roleWidth = (base) => STROKES[base]?.width ?? STROKES.line.width;

/** How a line width scales a role's stroke: thin halves it, thick takes
 *  half as much again, so a part keeps its proportions (a gate's heavier
 *  bar stays heavier); a plain line or wire is 3 thin and 9 thick. */
export function widthFactor(width) {
  return width === 'thin' ? 0.5 : width === 'thick' ? 1.5 : 1;
}

/** Resolve the painted stroke width for a style role, including explicit
 * thin/thick overrides. Consumers that position filled geometry next to a
 * stroked body must use this instead of duplicating the role table. */
export function strokeWidth(style = {}, base = 'line') {
  return (STROKES[base]?.width ?? STROKES.line.width) * widthFactor(style.width);
}

/** Label text size (world units) by label `style.width`. A capital with a
 * subscript (V_{IN}) sits comfortably in the two-cell minimum label box. */
export const LABEL_FONT_SIZES = Object.freeze({ thin: 40, normal: 46, thick: 52 });
export const labelFontSize = (width) => LABEL_FONT_SIZES[width] || LABEL_FONT_SIZES.normal;

/** Text styles for schematic labels, keyed by `fontAttrs` kind. */
const FONTS = {
  instance: { size: LABEL_FONT_SIZES.normal, fill: DEFAULT_INK, weight: 'bold', italic: true },
  label: { size: LABEL_FONT_SIZES.normal, fill: DEFAULT_INK, weight: 'bold', italic: true },
};

export function fontAttrs(kind) {
  const f = FONTS[kind];
  if (!f) return '';
  const parts = [`font-size="${f.size}"`, `fill="${escapeSvg(resolveColor(f.fill))}"`];
  if (f.weight) parts.push(`font-weight="${f.weight}"`);
  if (f.italic) parts.push(`font-style="italic"`);
  return parts.join(' ');
}

export function styleAttrs(style = {}, base = 'symbol', miterLimit) {
  const factor = widthFactor(style.width);
  const width = factor === 1 ? undefined : Math.round((STROKES[base]?.width ?? STROKES.line.width) * factor * 100) / 100;
  const attrs = strokeParts(base, miterLimit, resolveColor(style.color || DEFAULT_INK), width);
  const dash = style.lineStyle && style.lineStyle !== 'solid'
    ? { dashed: '12 12', 'dash-dot': '14 10 3 10', dotted: '2 10' }[style.lineStyle]
    : null;
  return dash ? `${attrs} stroke-dasharray="${dash}"` : attrs;
}

/** The room a table's rule takes between two rows, in em of the table's
 *  text, shared above and below it: the parts table's (parts-table.js) and
 *  the math tables' (render.js mathTableHtml). */
export const TABLE_RULE_ROOM_EM = 0.4;
