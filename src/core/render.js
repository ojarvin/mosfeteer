import { AUTO_ARROW_TYPES } from './pin-arrowheads.js';
import { applyTransform, fmt, rectUnion, transformRect, transformToSvg } from './geometry.js';
import { sketchBounds, sketchSvg } from './sketch.js';
import { weightedGraphics } from './stroke-weight.js';
import { ceilGrid, floorGrid, GRID } from './grid.js';
import { autoRoute } from './router.js';
import { DEFAULT_INK, GRID_INK, MATH_FONT_FAMILY, MONO_FONT_FAMILY, TABLE_RULE_ROOM_EM, TEXT_FONT_FAMILY, UI_FONT_FAMILY, escapeSvg, fontAttrs, labelFontSize, resolveColor, roleWidth, strokeAttrs, strokeWidth, styleAttrs, themeInkSvg } from './style.js';
import { GREEK_LOWER, GREEK_UPPER, TEX_SPACE_WIDTHS, TEX_SYMBOLS, mathPieces, plainTexText, texToLabelMarkup } from './tex-markup.js';
import { INTERFACE_PIN_TYPES, LABEL_ALIGN_INSET, LABEL_FONT_SIZE, LABEL_LINE_ADVANCE, MATH_LABEL_PAD, PLOT_LEGEND_ROLE, PLOT_LEGEND_SAMPLE_ROOM, LabelInstance, hasInlineMath, inlineMathTex, isReferenceMarker, isShapeKind, parseLabelRuns, plotLegendCurves, referenceMarkerInfo, stripMathDelimiters } from './model.js';
import { TIMING_ARROWHEAD, arrowheadEnds, bentArrowheads, curvedArrowGeometry, defaultArrowhead, polylineArrowheads } from './line-style.js';
import { hiddenSupplyBarLabels, supplyBars } from './supply-bars.js';
import { VALUE_TYPES, replacedNameLabels } from './part-value.js';
import { SOURCE_WAVEFORMS } from './components/current.js';
import { beatEchoPieces, closedSwitchHighlight, drawnNetPaths, isTexSource, switchState } from './beats.js';
import { BUS_COUNT_SIZE, busCountLabels, busMarkD, busTerminalMarks, busWidth } from './bus.js';
import { TRANSFER_FUNCTION_TYPES } from './transfer-function.js';
import { normalizePageGuide, pageGuideFrame } from './page-guide.js';
import { bodeFigure } from './bode-figure.js';
import { FIGURE_PLOT_KINDS, plotFigure } from './plot-figure.js';
import { gridSize, hasPanes, paneLayout } from './plot-panes.js';
import { cursorLayout } from './plot-cursors.js';
import { mathItalic, mathRuns } from './math-text.js';
import { joinInkPaths } from './ink-join.js';
import { parseTabular, tableHtml } from './tabular.js';
import { hopPath, wireHops } from './wire-hops.js';
import { joinSegments, stackOutline, stackedBoxes, wireEchoes } from './box-stack.js';

function pt(x, y) {
  return `${fmt(x)} ${fmt(y)}`;
}

/**
 * Map an absolute M/L/C path's coordinates through a component transform.
 * `trim` pulls a straight first/last segment's ends in by that distance, so a
 * butt-ended lead keeps its exact look inside a square-capped ink path.
 */
function transformPathD(d, t, trim = 0) {
  const tokens = String(d).match(/[MLC]|-?\d*\.?\d+(?:e-?\d+)?/gi) || [];
  const commands = [];
  for (const token of tokens) {
    if (/^[MLC]$/.test(token)) commands.push({ command: token, values: [] });
    else commands.at(-1)?.values.push(Number(token));
  }
  const pull = (point, toward) => {
    const dx = toward[0] - point[0];
    const dy = toward[1] - point[1];
    const length = Math.hypot(dx, dy);
    if (!length || length <= 2 * trim) return point;
    return [point[0] + dx / length * trim, point[1] + dy / length * trim];
  };
  if (trim > 0 && commands.length >= 2 && commands[0].command === 'M' && commands[1].command === 'L') {
    const [x, y] = pull(commands[0].values.slice(0, 2), commands[1].values.slice(0, 2));
    commands[0].values.splice(0, 2, x, y);
  }
  const last = commands.at(-1);
  if (trim > 0 && commands.length >= 2 && last.command === 'L' && last.values.length === 2) {
    const prev = commands.at(-2).values.slice(-2);
    const [x, y] = pull(last.values, prev);
    last.values.splice(0, 2, x, y);
  }
  const format = (n) => Number(n.toFixed(3));
  return commands.map(({ command, values }) => {
    const points = [];
    for (let i = 0; i + 1 < values.length; i += 2) {
      const p = applyTransform(t, values[i], values[i + 1]);
      points.push(`${format(p.x)} ${format(p.y)}`);
    }
    return `${command} ${points.join(' ')}`;
  }).join(' ');
}

/** Solid strokes merged into one path render without doubled anti-aliased edges. */
function solidStyle(style) {
  return !style?.lineStyle || style.lineStyle === 'solid';
}

function strokeWidthOf(style, base = 'symbol') {
  return strokeWidth(style, base);
}

/** These terminals land on the centerline of a stroked body outline. Pull a
 * filled arrowhead out by half that outline so its tip meets the visible edge
 * rather than disappearing into the body. The insets by pin ("x,y"), built
 * one time per drawing, and only for a wire that has an arrowhead at all. */
const BODY_EDGE_PIN_TYPES = new Set(['block', 'signal_sum', 'signal_multiply', 'quantizer', 'downsample', 'upsample', ...Object.keys(TRANSFER_FUNCTION_TYPES)]);

/** The pins ("x,y") that draw their own arrowhead (AUTO_ARROW_TYPES). */
function signalInputPins(circuit) {
  const pins = new Set();
  for (const component of circuit.components.values()) {
    if (!AUTO_ARROW_TYPES.has(component.type)) continue;
    for (const terminal of component.terminalDefs) {
      if (terminal.signalRole !== 'input') continue;
      const world = component.terminalWorld(terminal.name);
      pins.add(`${world.x},${world.y}`);
    }
  }
  return pins;
}

/** A wire's arrowhead with heads added where it ends on a signal input. */
function withSignalArrows(value, pins, first, last) {
  if (!pins.size) return value;
  const ends = arrowheadEnds(value);
  const start = ends.start || (first && pins.has(`${first.x},${first.y}`));
  const end = ends.end || (last && pins.has(`${last.x},${last.y}`));
  return start && end ? 'both' : start ? 'start' : end ? 'end' : value;
}

function bodyEdgePinInsets(circuit) {
  const insets = new Map();
  for (const component of circuit.components.values()) {
    if (!BODY_EDGE_PIN_TYPES.has(component.type)) continue;
    // A ring keeps its outer edge at any line width (stroke-weight.js);
    // a box's edge moves with its stroke.
    const ring = component.type === 'signal_sum' || component.type === 'signal_multiply';
    const inset = (ring ? roleWidth('emph') : strokeWidthOf(component.style, 'emph')) / 2;
    for (const terminal of component.terminalDefs) {
      const world = component.terminalWorld(terminal.name);
      const key = `${world.x},${world.y}`;
      if (!insets.has(key)) insets.set(key, inset);
    }
  }
  return insets;
}

function wireArrowheadOptions(insets, points, arrowhead) {
  if (!arrowhead || arrowhead === 'none') return {};
  const at = (point) => insets().get(`${point.x},${point.y}`) || 0;
  return { startInset: at(points[0]), endInset: at(points.at(-1)) };
}

// One shared miter limit keeps merged wires and sharp resistor leads in one
// group, and each ink subpath uses the wires' projecting square cap.
const INK_MITER_LIMIT = 5;
function inkAttrs(style) {
  return styleAttrs(style, 'wire', INK_MITER_LIMIT);
}

function polygonPoints(g) {
  if (typeof g.points === 'string') return g.points;
  return (g.points || []).map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join(' ');
}

function graphicsToSvg(g, textTransform = '', objectStyle = null) {
  const stroke = objectStyle ? styleAttrs(objectStyle, g.style, g.miterLimit) : strokeAttrs(g.style, g.miterLimit);
  switch (g.kind) {
    case 'path':
      return `<path d="${g.d}" fill="none" ${stroke}/>`;
    case 'circle':
      return `<circle cx="${fmt(g.cx)}" cy="${fmt(g.cy)}" r="${fmt(g.r)}" fill="#fff" ${stroke}/>`;
    case 'rect':
      return `<rect x="${fmt(g.x)}" y="${fmt(g.y)}" width="${fmt(g.w)}" height="${fmt(g.h)}" fill="#fff" ${stroke}/>`;
    case 'polygon':
      if (g.fill === 'foreground') {
        return `<polygon points="${polygonPoints(g)}" fill="${escapeSvg(resolveColor(objectStyle?.color || DEFAULT_INK))}" stroke="none"/>`;
      }
      return `<polygon points="${polygonPoints(g)}" fill="${escapeSvg(resolveColor(g.fill || 'none'))}" ${stroke}/>`;
    case 'text':
      return `<text x="${fmt(g.x)}" y="${fmt(g.y)}" text-anchor="${g.anchor || 'middle'}" font-family="${TEXT_FONT_FAMILY}" ${fontAttrs(g.font || 'label')} stroke="none"${g.keepUpright ? ` transform="${textTransform}"` : ''}>${escapeSvg(g.text)}</text>`;
    case 'dot':
      return `<circle cx="${fmt(g.cx)}" cy="${fmt(g.cy)}" r="${fmt(g.r)}" fill="${escapeSvg(resolveColor(objectStyle?.color || g.fill || DEFAULT_INK))}" stroke="none"/>`;
    default:
      return '';
  }
}

/** A bus net's slashes (bus.js busTerminalMarks), clear of its net labels. */
function netBusMarks(circuit, net, paths = drawnNetPaths(net)) {
  const anchors = [...circuit.labels.values()].filter((label) => label.netId === net.id).map((label) => label.anchorWorld());
  return busTerminalMarks(circuit, net, paths, anchors);
}

/** Each bit count the drawing shows, as the editor picks and drags them:
 *  [{ netId, key, text, x, y, slash, box }]. */
export function drawnBusCounts(circuit) {
  const out = [];
  for (const net of circuit.nets.values()) {
    if (!net.busCount || net.busSlashHidden || !busWidth(net.name)) continue;
    for (const count of busCountLabels(net, netBusMarks(circuit, net))) out.push({ netId: net.id, ...count });
  }
  return out;
}

function symbolTextSvg(g, t, color = DEFAULT_INK) {
  const p = applyTransform(t, g.x, g.y);
  const font = fontAttrs(g.font || 'label').replace(/fill="[^"]+"/, `fill="${escapeSvg(resolveColor(color))}"`);
  const attrs = `x="${fmt(p.x)}" y="${fmt(p.y)}" dominant-baseline="middle" text-anchor="${g.anchor || 'middle'}" font-family="${TEXT_FONT_FAMILY}" ${font} stroke="none"`;
  const lines = String(g.text ?? '').split('\n');
  if (lines.length === 1) return `<text ${attrs}>${escapeSvg(lines[0])}</text>`;
  const lineHeight = g.font === 'label' ? LABEL_FONT_SIZE : 16;
  const firstDy = -((lines.length - 1) * lineHeight) / 2;
  const tspans = lines.map((line, index) => `<tspan x="${fmt(p.x)}" dy="${fmt(index ? lineHeight : firstDy)}">${escapeSvg(line)}</tspan>`).join('');
  return `<text ${attrs}>${tspans}</text>`;
}

function textEl(x, y, text, anchor, size, fill) {
  return `<text x="${fmt(x)}" y="${fmt(y)}" text-anchor="${anchor || 'middle'}" font-family="${TEXT_FONT_FAMILY}" font-size="${size || 12}" fill="${escapeSvg(resolveColor(fill || DEFAULT_INK))}" stroke="none">${escapeSvg(text)}</text>`;
}

// Label-object text with one of the style.js font kinds ("instance" | "label").
// Runs with `sub`/`super` render as tspans (baseline-shift + smaller size) so
// instance labels like M1 render as M with a subscript 1, keeping the text's
// alignment/anchor untouched (alignment is handled by the parent <text>).
function labelTextEl(x, y, runs, anchor, kind, color = DEFAULT_INK, width = 'normal', textStyle = {}) {
  let font = fontAttrs(kind)
    .replace(/fill="[^"]+"/, `fill="${escapeSvg(resolveColor(color))}"`)
    .replace(/font-size="[^"]+"/, `font-size="${labelFontSize(width)}"`)
    .replace(/font-weight="[^"]+"/, `font-weight="${textStyle.bold === false ? 'normal' : 'bold'}"`);
  if (textStyle.italic === false) font = font.replace(/ font-style="italic"/, '');
  // Spaces that line text up (an indent, a truth table's columns) are kept,
  // as the editor shows them; SVG can otherwise fold each run into one.
  const spaced = runs.some((run) => /^ | {2}|\t|\n /.test(run.text));
  const attrs = `x="${fmt(x)}" y="${fmt(y)}" text-anchor="${anchor}" font-family="${textStyle.mono ? MONO_FONT_FAMILY : TEXT_FONT_FAMILY}" ${font} stroke="none"${spaced ? ' xml:space="preserve" style="white-space:pre"' : ''}`;
  if (runs.length === 1 && !runs[0].sub && !runs[0].super && !runs[0].text.includes('\n')) {
    return `<text ${attrs}>${escapeSvg(runs[0].text)}</text>`;
  }
  const lineRuns = [[]];
  for (const run of runs) {
    const parts = String(run.text).split('\n');
    parts.forEach((part, index) => {
      if (part) lineRuns.at(-1).push({ ...run, text: part });
      if (index < parts.length - 1) lineRuns.push([]);
    });
  }
  // Script offsets follow the label's size: a subscript hangs just below
  // the baseline, a superscript's top clears the capitals a little.
  const size = labelFontSize(width);
  const renderRuns = (line) => line.map((r) => {
      if (!r.sub && !r.super) return escapeSvg(r.text);
      const shift = fmt(size * (r.sub ? -LABEL_SUB_DROP_EM : LABEL_SUPER_RISE_EM));
      return `<tspan baseline-shift="${shift}" font-size="${LABEL_SCRIPT_EM}em">${escapeSvg(r.text)}</tspan>`;
    }).join('');
  // An empty line draws nothing, and SVG drops the offset of a tspan with
  // no text: its height goes to the next line instead, so a blank line
  // keeps its place and the block stays centered where textPos put it.
  let drawn = 0; // the line the text position is on: y is line 0's baseline
  const body = lineRuns.length === 1
    ? renderRuns(lineRuns[0])
    : lineRuns.map((line, lineIndex) => {
      if (!line.length) return '';
      const dy = (lineIndex - drawn) * LABEL_LINE_ADVANCE;
      drawn = lineIndex;
      return `<tspan x="${fmt(x)}" dy="${dy}">${renderRuns(line)}</tspan>`;
    }).join('');
  return `<text ${attrs}>${body}</text>`;
}

/** A label's sub- and superscripts: their size, and how far they drop or
 *  rise, in em of the label's text. */
const LABEL_SCRIPT_EM = 0.62;
const LABEL_SUB_DROP_EM = 0.15;
const LABEL_SUPER_RISE_EM = 0.38;

/** A label's monospace face (style.mono): columns line up, for truth
 *  tables and pin lists. */

/** The solid grays a beat draws with: what it dims, and (in the editor) what
 * it hides -- ink at about 30% and 12% over white paper. The editor and the
 * presenter use the theme's --svg-dim / --svg-faded instead. */
export const BEAT_DIM_INK = '#b8b8b8';
export const BEAT_FADE_INK = '#e2e2e2';
/** The tint a beat's band in the timing diagram takes (the editor's accent). */
const TIMING_BEAT_FILL = '#0e7c7b';

/** Outline that gives drawing math the weight of the other labels. */
const MATH_LABEL_STROKE = '0.02em';

/** A table rule's thickness, in em: the math tables' and the parts table's. */
const MATH_RULE_EM = 0.09;
/** A table row's band, in em: two grid cells at the normal label size, the
 *  parts table's row pitch. Text is centered in it (its caps' middle at the
 *  band's); a rule lies between two bands, in the middle of its own room
 *  (style.js TABLE_RULE_ROOM_EM). */
const TABLE_BAND_EM = 1.75;

function mathMlAtom(value, kind = 'mi', attrs = '') {
  return `<${kind}${attrs ? ` ${attrs}` : ''}>${escapeSvg(value)}</${kind}>`;
}

function mathMlDelimiter(value, stretchy = true) {
  // Fences stretch to their own <mrow> (see parseFenced), so no minimum size
  // is imposed: a short group keeps LaTeX's text-size parenthesis. TeX sets
  // no space between a fence and its content, so neither do we.
  return mathMlAtom(value, 'mo', `fence="true" stretchy="${stretchy}" lspace="0em" rspace="0em"`);
}

// TeX typesets a leading sign as a prefix: `-g_m` is tight, but the `-` of
// `a - b` keeps binary spacing. It also draws U+2212, which is wider and sits
// higher than the ASCII hyphen.
const MATH_SIGNS = { '-': '\u2212', '+': '+' };

// TeX adds a math-italic letter's italic correction after it, so its lean
// clears an upright neighbor: the P of `C_{P0}` does not overhang the 0.
// MathML renderers leave it out between atoms, so it is added here, in em,
// from Computer Modern's math italic (cmmi10); letters that barely lean
// have none.
const ITALIC_CORRECTION = {
  B: 0.05, C: 0.072, D: 0.028, E: 0.058, F: 0.139, H: 0.081, I: 0.078, J: 0.096, K: 0.072,
  M: 0.109, N: 0.109, O: 0.028, P: 0.139, S: 0.058, T: 0.139, U: 0.109, V: 0.222, W: 0.139,
  X: 0.078, Y: 0.222, Z: 0.072,
  f: 0.108, j: 0.057, q: 0.036, r: 0.028, v: 0.036, w: 0.027, y: 0.036, z: 0.044,
};

/** The gap after an italic letter atom `before` when `after` stands
 *  upright (a digit, an upright letter, text), else 0. */
function italicCorrection(before, after) {
  const letter = /^<mi>([A-Za-z])<\/mi>$/.exec(before || '')?.[1];
  if (!letter || !/^<(?:mn|mtext|mi mathvariant="normal")\b/.test(after || '')) return 0;
  return ITALIC_CORRECTION[letter] || 0;
}

// TeX Appendix G rule 18a: when the nucleus is a single character, the script
// shift ignores that character's own height and depth, so `g_m` and `r_o` set
// their subscripts on one line. MathML instead drops a subscript clear of a
// descender (the MATH table's SubscriptBaselineDropMin) and lifts a
// superscript clear of a tall base, which parts those subscripts by 0.17 em.
// Zeroing the metric each shift is measured from restores TeX's rule; mpadded
// changes only the reported box, so the glyph itself is untouched.
const SINGLE_CHARACTER = /^<m[in](?: [^>]*)?>(?:[^<&]|&[a-z]+;|&#\d+;)<\/m[in]>$/;

export { plainTexText, texToLabelMarkup };

// A provenance wrapper (see the `\pv` branch below) must not hide the nucleus
// it groups: the padding belongs on the character, the `data-node` attribute
// outside it, so a provenance render lays out exactly like an ordinary one.
const PROVENANCE_ROW = /^(<mrow data-node="\d+">)([\s\S]*)(<\/mrow>)$/;

function mathMlNucleus(base, metric) {
  const wrapped = PROVENANCE_ROW.exec(base);
  if (wrapped) return `${wrapped[1]}${mathMlNucleus(wrapped[2], metric)}${wrapped[3]}`;
  return SINGLE_CHARACTER.test(base) ? `<mpadded ${metric}="0">${base}</mpadded>` : base;
}

function mathMlSign(value, prefix) {
  const glyph = MATH_SIGNS[value];
  return prefix
    ? mathMlAtom(glyph, 'mo', 'form="prefix" lspace="0em" rspace="0em"')
    : mathMlAtom(glyph, 'mo', 'form="infix"');
}

/** Size table shared by the parallel operator and the evaluation bar. */
function fenceSize(tall, requestedSize) {
  if (requestedSize === 'Bigg') return 'minsize="2.8em" maxsize="3.4em"';
  if (requestedSize === 'bigg') return 'minsize="2.4em" maxsize="3.0em"';
  if (requestedSize === 'Big') return 'minsize="2.0em" maxsize="2.5em"';
  if (requestedSize === 'big') return 'minsize="1.6em" maxsize="2.0em"';
  return tall ? 'minsize="2.2em" maxsize="2.8em"' : 'minsize="1.2em"';
}

/**
 * A single tall bar, as in `Z_{out} = v/i \Big\vert_{v_{in}=0}`: the
 * condition a quantity was evaluated under. It takes the same sizing as the
 * parallel operator, and hugs its own subscript on the right.
 */
function mathMlEvaluationBar(tall = false, requestedSize = null) {
  const attrs = `fence="true" stretchy="true" ${fenceSize(tall, requestedSize)} lspace="0.15em" rspace="0em"`;
  return mathMlAtom('|', 'mo', attrs);
}

// The sized bars (evaluation bar and parallel) are the only operators with a
// minimum size; the depth drops their subscript to the bar's foot.
const STRETCHY_BAR = /^<mo [^>]*\bstretchy="true"[^>]*\bminsize=/;
const BAR_SCRIPT_DEPTH = '0.6em';

function mathMlParallel(requestedSize = null) {
  // Use the same single double-bar operator as LaTeX `\Vert`, rather than
  // two independent bars whose MathML operator spacing creates a large gap.
  // Explicit Big/Bigg commands win. Otherwise the bar stretches to its own
  // row: tall beside a fraction, the height of the text in a denominator,
  // whatever else the equation holds.
  const attrs = `fence="false" stretchy="true" ${fenceSize(false, requestedSize)} lspace="0.15em" rspace="0.15em"`;
  return mathMlAtom('∥', 'mo', attrs);
}

/** Pixel size declared on an SVG root, with a sensible fallback. Shared by the
 *  editor's PNG rasterization and the server's PDF page sizing. */
export function svgPixelSize(svg) {
  const root = String(svg).match(/<svg\b[^>]*>/i)?.[0] || '';
  const width = Number(root.match(/\bwidth="([\d.]+)"/i)?.[1]);
  const height = Number(root.match(/\bheight="([\d.]+)"/i)?.[1]);
  return {
    width: Number.isFinite(width) && width > 0 ? width : 1000,
    height: Number.isFinite(height) && height > 0 ? height : 800,
  };
}

/** How many converted TeX sources texToMathML keeps. A drawing repaints
 *  its equations on each change, and most of them stay the same. */
const MATHML_CACHE_SIZE = 2000;
const mathMlCache = new Map();

/** Convert the small TeX subset emitted by symbolic analysis into MathML.
 * MathML is rendered by the browser inside the live SVG through a
 * foreignObject; keeping this parser local avoids a runtime CDN dependency.
 * The result depends on `source` alone, so it is kept (mathMlCache). */
export function texToMathML(source) {
  const key = String(source ?? '');
  let markup = mathMlCache.get(key);
  if (markup === undefined) {
    if (mathMlCache.size >= MATHML_CACHE_SIZE) mathMlCache.clear();
    markup = texToMathMLNow(key);
    mathMlCache.set(key, markup);
  }
  return markup;
}

/** The functions that TeX sets upright by name. */
const TEX_FUNCTIONS = new Set(['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh', 'coth', 'log', 'ln', 'lg', 'exp', 'min', 'max', 'lim', 'sup', 'inf', 'arg', 'det', 'dim', 'gcd', 'deg', 'Pr']);
const TEX_ACCENTS = { hat: '^', tilde: '~', vec: '→', dot: '˙', ddot: '¨' };
const TEX_BRACES = { underbrace: ['munder', '⏟'], overbrace: ['mover', '⏞'] };
/** The bars TeX names by side, as fences that do not stretch. */
const TEX_SIDE_BARS = { lvert: '|', rvert: '|', lVert: '‖', rVert: '‖' };

/** The commands in `source` that the math does not know, each one time: it
 *  shows their names as text. */
export function unknownTexCommands(source) {
  const unknown = new Set();
  texToMathMLNow(String(source ?? ''), unknown);
  return [...unknown];
}

function texToMathMLNow(source, unknown = null) {
  const text = stripMathDelimiters(source).replace(/\s+/g, ' ').trim();
  const hasFraction = /\\[dt]?frac\b/.test(text);
  let index = 0;
  let requestedParallelSize = null;
  const skipSpaces = () => { while (text[index] === ' ') index += 1; };
  const parseSequence = (stop = null) => {
    const atoms = [];
    while (index < text.length) {
      if (stop && text[index] === stop) { index += 1; break; }
      // `\right.` closes the group it is in with no delimiter (a broken line's end).
      const unseen = /^\s*\\right\s*\./.exec(text.slice(index, index + 10));
      if (unseen) { index += unseen[0].length; if (stop) break; continue; }
      const token = text[index];
      if (token === '_' || token === '^') {
        index += 1;
        const script = parseArgument();
        const base = atoms.pop() || mathMlAtom('', 'mi');
        // The text of a brace is centered on it, at its side.
        const brace = /^<(munder|mover) class="tex-brace">/.exec(base)?.[1];
        if (brace === (token === '_' ? 'munder' : 'mover')) {
          atoms.push(`<${brace}>${base}${script}</${brace}>`);
          continue;
        }
        if (token === '_' && STRETCHY_BAR.test(base)) {
          // A sized bar does not stretch as a script base, so it stays in the
          // row at its full height and the script hangs from an empty base at
          // its foot, as TeX sets `\Big\vert_{v=0}`.
          atoms.push(base, `<msub><mspace depth="${BAR_SCRIPT_DEPTH}"></mspace>${script}</msub>`);
          continue;
        }
        atoms.push(token === '_'
          ? `<msub>${mathMlNucleus(base, 'depth')}${script}</msub>`
          : `<msup>${mathMlNucleus(base, 'height')}${script}</msup>`);
        continue;
      }
      const atom = parseAtom(atoms[atoms.length - 1]);
      const gap = italicCorrection(atoms[atoms.length - 1], atom);
      if (gap) atoms.push(`<mspace width="${gap}em"/>`);
      atoms.push(atom);
    }
    return atoms.join('');
  };
  // A fenced group is its own <mrow>, so its delimiters stretch to that group
  // and nothing else — what LaTeX's \left…\right does. Without the wrapper
  // each parenthesis stretches to the tallest thing on the line, so `A_v(s)`
  // next to a fraction grows parentheses several lines tall.
  const parseFenced = (open, close) => {
    const body = parseSequence(close);
    const closed = text[index - 1] === close;
    // Only a group that is genuinely taller than one line gets stretched
    // fences, the way a TeX author reaches for \left…\right there and plain
    // parentheses everywhere else: a stretched glyph is also padded away from
    // its content, which reads as a gap around short groups like `(s)`.
    const tall = /<mfrac|<msqrt/.test(body);
    return `<mrow>${mathMlDelimiter(open, tall)}${body}${closed ? mathMlDelimiter(close, tall) : ''}</mrow>`;
  };
  const parseArgument = () => {
    skipSpaces();
    if (text[index] === '{') {
      index += 1;
      return `<mrow>${parseSequence('}')}</mrow>`;
    }
    return parseAtom();
  };
  // A marker argument is read literally: `present.js` writes only digits here
  // and its contents are an AST node id, not math to typeset.
  const parseRawArgument = () => {
    skipSpaces();
    if (text[index] !== '{') return '';
    index += 1;
    let raw = '';
    while (index < text.length && text[index] !== '}') raw += text[index++];
    if (text[index] === '}') index += 1;
    return raw;
  };
  const parseTextArgument = () => {
    skipSpaces();
    if (text[index] !== '{') return parseArgument();
    index += 1;
    let depth = 1;
    let raw = '';
    while (index < text.length && depth > 0) {
      const ch = text[index++];
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
      if (depth > 0) raw += ch;
    }
    // TeX/editor spacing commands have no literal glyph to emit. Preserve
    // them as visible word spaces in <mtext> so prose such as "Miller
    // approximation used for" does not collapse together.
    const prose = raw
      // Accept the editor's escaped colon when converting other spacing
      // commands to ordinary word spaces.
      .replace(/\\:/g, ':')
      .replace(/\\qquad/g, '  ')
      .replace(/\\quad/g, ' ')
      .replace(/\\[;,!]/g, ' ')
      .replace(/\\ /g, ' ')
      .replace(/\s+/g, ' ');
    return `<mtext>${escapeSvg(prose).replace(/ /g, '&#160;')}</mtext>`;
  };
  const parseCommand = () => {
    index += 1; // backslash
    const match = text.slice(index).match(/^[A-Za-z]+|^./);
    if (!match) return mathMlAtom('\\', 'mo');
    const name = match[0];
    index += name.length;
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
      const numerator = parseArgument();
      const denominator = parseArgument();
      return `<mfrac>${numerator}${denominator}</mfrac>`;
    }
    if (name === 'sqrt') return `<msqrt>${parseArgument()}</msqrt>`;
    // A mean-square bar, as in the noise density `\overline{v_n^2}`. Browsers
    // do not stretch an accent glyph across a group, so the bar is a border.
    if (name === 'overline' || name === 'bar') return `<mrow style="border-top:0.05em solid currentColor;padding-top:0.15em">${parseArgument()}</mrow>`;
    if (Object.hasOwn(TEX_BRACES, name)) {
      const [tag, glyph] = TEX_BRACES[name];
      return `<${tag} class="tex-brace">${parseArgument()}<mo stretchy="true">${glyph}</mo></${tag}>`;
    }
    if (name === 'underset' || name === 'overset') {
      const small = parseArgument();
      const tag = name === 'underset' ? 'munder' : 'mover';
      return `<${tag}>${parseArgument()}${small}</${tag}>`;
    }
    if (Object.hasOwn(TEX_ACCENTS, name)) return `<mover accent="true">${parseArgument()}<mo stretchy="false">${TEX_ACCENTS[name]}</mo></mover>`;
    if (Object.hasOwn(TEX_SIDE_BARS, name)) return mathMlDelimiter(TEX_SIDE_BARS[name], false);
    // The style is the label's own.
    if (name === 'displaystyle' || name === 'textstyle' || name === 'limits' || name === 'nolimits') return '';
    if (name === 'pv') {
      // Provenance marker from `present.js`: the first group is the AST node
      // id, the second is the sub-expression rendered from it. The wrapper is
      // an <mrow>, MathML's own grouping element, so it carries the attribute
      // without changing layout. Ordinary renders emit no markers, so nothing
      // persisted, exported, or edited as a label ever reaches this branch.
      const id = parseRawArgument().replace(/[^0-9]/g, '');
      skipSpaces();
      if (text[index] !== '{') return `<mrow data-node="${id}">${parseAtom()}</mrow>`;
      index += 1;
      return `<mrow data-node="${id}">${parseSequence('}')}</mrow>`;
    }
    // \left is transparent: the delimiter after it starts a fenced group like
    // any other. \right and \middle are dropped without consuming their
    // delimiter, so the enclosing group closes on it exactly one time.
    if (name === 'left') {
      skipSpaces();
      if (text[index] !== '.') return parseAtom();
      // `\left.`: no delimiter, but a group as a fence's. The group is closed by the
      // delimiter of its own \right (a broken line's continuation,
      // `\left. + c \right)`); a `\right.` closes with none.
      index += 1;
      let depth = 0;
      let close = null;
      for (let at = index; at < text.length; at++) {
        if (text.startsWith('\\left', at)) depth += 1;
        else if (text.startsWith('\\right', at)) {
          if (depth === 0) { close = text[at + 6] === ' ' ? text[at + 7] : text[at + 6]; break; }
          depth -= 1;
        }
      }
      if (!close || close === '.') {
        const body = parseSequence(null);
        return `<mrow>${body}</mrow>`;
      }
      const body = parseSequence(close);
      const closed = text[index - 1] === close;
      const tall = /<mfrac|<msqrt/.test(body);
      return `<mrow>${body}${closed ? mathMlDelimiter(close, tall) : ''}</mrow>`;
    }
    if (name === 'right' || name === 'middle') return '';
    if (name === '|') {
      // The analysis engine emits the TeX-safe parallel spelling `\|\|`.
      // Consume both escaped bars as one compact operator so the second bar
      // is not parsed as an independent stretchy delimiter.
      if (text[index] === '\\' && text[index + 1] === '|') index += 2;
      const parallel = mathMlParallel(requestedParallelSize);
      requestedParallelSize = null;
      return parallel;
    }
    if (name === 'vert') {
      const bar = mathMlEvaluationBar(hasFraction, requestedParallelSize);
      requestedParallelSize = null;
      return bar;
    }
    if (name === 'Vert') {
      const parallel = mathMlParallel(requestedParallelSize);
      requestedParallelSize = null;
      return parallel;
    }
    if (name === 'mathrm' || name === 'text' || name === 'operatorname') return parseTextArgument();
    if (name === 'parallel') {
      const parallel = mathMlParallel(requestedParallelSize);
      requestedParallelSize = null;
      return parallel;
    }
    if (['big', 'Big', 'bigg', 'Bigg'].includes(name)) {
      requestedParallelSize = name;
      return '';
    }
    if (name === 'quad') return '<mspace width="1em"/>';
    if (name === 'qquad') return '<mspace width="2em"/>';
    if (name === '>') return mathMlAtom('>', 'mo');
    if (GREEK_LOWER[name]) return mathMlAtom(GREEK_LOWER[name], 'mi');
    if (GREEK_UPPER[name]) return mathMlAtom(GREEK_UPPER[name], 'mi', 'mathvariant="normal"');
    // The symbols the plots' markup draws too (tex-markup.js): one table.
    if (Object.hasOwn(TEX_SYMBOLS, name)) return mathMlAtom(TEX_SYMBOLS[name], 'mo');
    // TeX's spaces (TEX_SPACES): thin, medium, thick, and a word space
    // between a number and its unit (`2\ \text{dBFS}`).
    if (Object.hasOwn(TEX_SPACE_WIDTHS, name)) return `<mspace width="${TEX_SPACE_WIDTHS[name]}"/>`;
    if (name === '!') return '';
    if (/^[A-Za-z]/.test(name) && !TEX_FUNCTIONS.has(name)) unknown?.add(name);
    return mathMlAtom(name, 'mi');
  };
  // An atom that follows nothing, or follows an operator, starts an
  // expression: a sign there is TeX's prefix form.
  const parseAtom = (previous = null) => {
    skipSpaces();
    if (index >= text.length) return '';
    // Be forgiving for hand-authored labels that use plain `||` rather than
    // the TeX-safe `\|\|` spelling.  Both forms render identically, and
    // the stored label source remains untouched for editing.
    if (text[index] === '|' && text[index + 1] === '|') {
      index += 2;
      const parallel = mathMlParallel(requestedParallelSize);
      requestedParallelSize = null;
      return parallel;
    }
    if (text[index] === '\\') return parseCommand();
    if (text[index] === '{') {
      index += 1;
      return `<mrow>${parseSequence('}')}</mrow>`;
    }
    const char = text[index++];
    if (/[A-Za-z]/.test(char)) return mathMlAtom(char, 'mi');
    // A number is one atom, its decimal point an ordinary symbol, as TeX
    // sets 0.5 -- not digits spaced around an operator.
    if (/[0-9]/.test(char)) {
      const number = text.slice(index - 1).match(/^\d+(?:\.\d+)?/)[0];
      index += number.length - 1;
      return mathMlAtom(number, 'mn');
    }
    if (char === '(' || char === '[') return parseFenced(char, char === '(' ? ')' : ']');
    if ('()[]|'.includes(char)) return mathMlDelimiter(char);
    if (MATH_SIGNS[char]) return mathMlSign(char, !previous || /^<mo\b/.test(previous));
    // TeX sets `/` as an ordinary symbol, without operator spacing: `1/f`.
    if (char === '/') return mathMlAtom(char, 'mo', 'lspace="0em" rspace="0em"');
    if (char === ' ' && text[index] === ' ') return '<mspace width="0.25em"/>';
    return mathMlAtom(char, 'mo');
  };
  return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block" style="font-family:${MATH_FONT_FAMILY};color:inherit"><mrow>${parseSequence()}</mrow></math>`;
}

/** A math label's line split into its columns at TeX's `&` (not `\&`). */
const mathCells = (line) => line.split(/(?<!\\)&/);

/** Whether a math label's lines are a table: a line with columns, or a rule. */
const isMathTable = (rows) => rows.some((line) => line.trim() === '\\hline' || mathCells(line).length > 1);

/**
 * A math label's lines as a table, as TeX's align and array set them: each
 * line's cells (split at `&`) in columns as wide as their widest cell,
 * aligned as `columns` says (l, c, r each; without it right then left in
 * turn, so `A_v &= ...` lines up at its equals signs), `\hline` a rule,
 * and a line without `&` across each column. Spaced columns (`columns`
 * given) are a table's, apart, its rows half an em apart so tall fractions
 * never touch; aligned ones touch. The cells of a row share a baseline, as
 * in TeX: centered, a heading with a descender can sit higher than one
 * without.
 */
function mathTableHtml(rows, columns, justify) {
  const lines = rows.map((line) => (line.trim() === '\\hline' ? null : mathCells(line)));
  // A table has a rule above it and a rule below it, like a table in the
  // report. An aligned equation has no rules there.
  if (columns) {
    if (lines[0] !== null) lines.unshift(null);
    if (lines.at(-1) !== null) lines.push(null);
  }
  const count = Math.max(1, ...lines.map((row) => row?.length || 0));
  const alignOf = (index) => ({ l: 'flex-start', c: 'center', r: 'flex-end' }[(columns || 'rl'.repeat(count))[index]] || 'flex-start');
  // A table's rows are bands (TABLE_BAND_EM), a rule between two of them in
  // the middle of a little room of its own (TABLE_RULE_ROOM_EM); an aligned
  // equation's lines are a line high and a little apart, a rule in the gap.
  const gap = columns ? '0em' : '0.3em';
  // A table's cells share their row's baseline, as TeX's do. A strut in
  // each row (as TeX's, 1 em above the baseline and 0.3 below, with the
  // band's room shared above and below it) puts a row of plain text's caps
  // in the middle of its band; each cell keeps that room above and below
  // it, so a taller row (a fraction) grows with as much air.
  const air = columns ? (TABLE_BAND_EM - 1.3) / 2 : 0;
  const strut = (row) => (columns
    ? `<div class="schematic-math-strut" style="grid-row:${row};grid-column:1;display:flex;align-items:baseline;width:0;padding:${air}em 0;"><math xmlns="http://www.w3.org/1998/Math/MathML"><mspace width="0" height="1em" depth="0.3em"/></math></div>`
    : '');
  const cell = (style, tex) => `<div class="schematic-math-line" style="display:flex;align-items:baseline;padding:${air}em 0;${style}">${tex.trim() ? texToMathML(tex) : ''}</div>`;
  // No `position` here, nor in anything in a foreignObject: Safari draws a
  // positioned element there at a wrong place and size. A margin moves the rule.
  const rule = (style) => `<div class="schematic-math-rule" style="grid-column:1 / -1;${style}border-top:${MATH_RULE_EM}em solid currentColor;"></div>`;
  // Each line's grid row, and each row's height.
  const tracks = [];
  const textRows = lines.filter(Boolean).length;
  let texts = 0;
  const body = lines.map((line) => {
    if (!line) {
      if (columns) {
        tracks.push(`${TABLE_RULE_ROOM_EM}em`);
        return rule(`grid-row:${tracks.length};align-self:center;`);
      }
      // In an aligned equation a rule takes no room: it lies in the middle
      // of the gap above the next line (under the last one, at the end).
      const after = texts < textRows;
      const shift = `calc((${gap} + ${MATH_RULE_EM}em) / 2)`;
      return rule(after
        ? `grid-row:${tracks.length + 1};align-self:start;margin-top:calc(-1 * ${shift});`
        : `grid-row:${Math.max(1, tracks.length)};align-self:end;margin-bottom:calc(-1 * ${shift});`);
    }
    texts += 1;
    tracks.push(`minmax(${columns ? `${TABLE_BAND_EM}em` : '1.2em'},auto)`);
    const row = tracks.length;
    const cells = line.length === 1
      ? cell(`grid-row:${row};grid-column:1 / -1;justify-content:${justify};`, line[0])
      : Array.from({ length: count }, (_, index) => cell(`grid-row:${row};grid-column:${index + 1};justify-content:${alignOf(index)};`, line[index] ?? '')).join('');
    return strut(row) + cells;
  }).join('');
  return `<div class="schematic-math-table" style="display:grid;grid-template-columns:repeat(${count},max-content);grid-template-rows:${tracks.join(' ') || 'auto'};column-gap:${columns ? '1.2em' : '0'};row-gap:${gap};align-items:baseline;justify-content:${justify};">${body}</div>`;
}

/** A cell of a table on the drawing: its `$...$` as MathML (fractions full
 *  size, as an array's), the rest as text in the math font. */
function tabularCell(text) {
  return mathPieces(text).map((part) => {
    if (part.tex !== undefined) {
      try {
        // Into its own style: a second style attribute is dropped, and
        // the math font with it.
        return texToMathML(part.tex).replace('display="block"', 'display="inline"').replace(' style="', ' style="math-style:normal;');
      } catch {
        return escapeSvg(`$${part.tex}$`);
      }
    }
    return `<span class="schematic-table-text">${escapeSvg(part.text)}</span>`;
  }).join('');
}

/**
 * A table on the drawing (`LabelInstance#tabular`, its text a Markdown
 * table: tabular.js) as the report sets one: a rule above it, under its
 * heading, and below it, a rule line among its rows a rule there, its
 * columns 1.2 em apart and its rows bands as a math table's. Text that is
 * no table is shown as its lines.
 */
function tabularHtml(label) {
  const table = parseTabular(label.text);
  if (!table) return label.text.split(/\r?\n/).map((line) => `<div class="schematic-math-line">${escapeSvg(line) || '&#8203;'}</div>`).join('');
  const rule = `${MATH_RULE_EM}em solid currentColor`;
  // Rows are bands as a math table's; each rule lies in the middle of a
  // little room of its own (TABLE_RULE_ROOM_EM), half on each side of it.
  const air = (TABLE_BAND_EM - 1.3) / 2;
  const room = `${air + TABLE_RULE_ROOM_EM / 2}em`;
  const cell = `padding:${air}em 0.6em;white-space:nowrap;vertical-align:baseline;font-weight:normal;line-height:1.3`;
  return tableHtml(table, {
    // An empty cell keeps the height of its line.
    cell: (text) => tabularCell(text) || '&#8203;',
    tableAttrs: ' class="schematic-table"',
    css: {
      // Its own width, never the box's: the box is measured from it.
      table: `border-collapse:collapse;border-top:${rule};border-bottom:${rule};margin:0;width:max-content;align-self:center;flex:none`,
      th: `${cell};padding-top:${room};padding-bottom:${room};border-bottom:${rule}`,
      td: cell,
      ruleAbove: `border-top:${rule}`,
      belowRule: `padding-top:${room}`,
      aboveRule: `padding-bottom:${room}`,
    },
  });
}

function mathLabelSvg(label, opacity = '', ink = null) {
  const box = label.bbox();
  const color = ink || resolveColor(label.style?.color || DEFAULT_INK);
  // Keep the default ink theme-aware.  Math labels live in an XHTML
  // foreignObject, so the SVG attribute recoloring rules used by ordinary
  // <text> labels do not reach their inline `color` declaration.  Explicit
  // user colors remain literal and therefore are not changed by dark mode.
  const colorCss = color.toLowerCase() === DEFAULT_INK ? `var(--svg-ink, ${DEFAULT_INK})` : color;
  const fontSize = labelFontSize(label.style?.width);
  // A table sits in the middle of its box (its edges' rounding shared).
  const align = label.tabular ? 'center' : label.textAlign();
  const justify = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  const aria = escapeSvg(`Math label ${label.text}`);
  const pad = MATH_LABEL_PAD;
  // The aligned side keeps its inset. Measured, the content's width says
  // how much room is left for it; unmeasured (drawn from a file, as the
  // Atlas does), the TeX estimate of the width can be far off, but the box
  // was made to hold the content with its inset (sized at the last save, or
  // with a cell to spare each side): each label keeps the whole inset, as
  // the editor shows it after measured.
  const content = label.textMeasured() ? label.textWidth() : 0;
  const sidePadding = Math.max(pad, Math.min(LABEL_ALIGN_INSET, box.w - content - pad));
  const padding = `${pad}px ${align === 'right' ? sidePadding : pad}px ${pad}px ${align === 'left' ? sidePadding : pad}px`;
  // Latin Modern Math has one weight, too light beside the drawing's strokes
  // and bold labels; a thin outline in the text color thickens each glyph.
  const style = `width:100%;height:100%;display:flex;flex-direction:column;align-items:stretch;justify-content:center;box-sizing:border-box;padding:${padding};overflow:visible;white-space:nowrap;color:${escapeSvg(colorCss)};font-family:${MATH_FONT_FAMILY};font-size:${fontSize}px;line-height:1.2;font-weight:normal;-webkit-text-stroke:${MATH_LABEL_STROKE} currentColor;pointer-events:none;`;
  const lineStyle = `display:flex;flex-shrink:0;align-items:center;justify-content:${justify};width:100%;min-height:1.2em;`;
  const rows = label.mathSource().split(/\r?\n/);
  // A table: lines with cells or a rule, or any lines given `columns`.
  const lines = label.tabular ? tabularHtml(label)
    : !hasInlineMath(label.text) && (label.columns || isMathTable(rows)) ? mathTableHtml(rows, label.columns, justify)
    : rows.map((line) => `<div class="schematic-math-line" style="${lineStyle}">${texToMathML(line)}</div>`).join('');
  return `<foreignObject x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" overflow="visible" pointer-events="none"${opacity}><div xmlns="http://www.w3.org/1999/xhtml" class="schematic-math-label" style="${style}" aria-label="${aria}">${lines}</div></foreignObject>`;
}

/** Text with $math$ set as a math label sets it (mathLabelSvg), centered
 *  in `box` ({ x, y, w, h }) on the math axis: a block's caption. */
function captionMathSvg(text, box, color = DEFAULT_INK, width = 'normal') {
  const ink = resolveColor(color);
  const colorCss = [DEFAULT_INK, '#333'].includes(ink.toLowerCase()) ? `var(--svg-ink, ${DEFAULT_INK})` : ink;
  const rows = String(text).split(/\r?\n/);
  const look = `color:${escapeSvg(colorCss)};font-family:${MATH_FONT_FAMILY};font-size:${labelFontSize(width)}px;line-height:1.2;font-weight:normal;-webkit-text-stroke:${MATH_LABEL_STROKE} currentColor;pointer-events:none;box-sizing:border-box;overflow:visible;white-space:nowrap;`;
  // One line sits on the math axis (the middle of + and = and of a fraction's
  // bar, a quarter em over the baseline): its baseline a quarter em under the
  // middle, where a spacer's foot sets it. Centered by its line box instead,
  // a formula rides high: the math font's line box reaches far over the digits.
  const style = rows.length === 1
    ? `width:100%;height:100%;display:flex;flex-direction:row;align-items:baseline;justify-content:center;${look}`
    : `width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;${look}`;
  const lines = rows.length === 1
    ? `<span style="display:block;flex:none;width:0;height:calc(50% + 0.25em);"></span><div class="schematic-math-line" style="display:block;">${texToMathML(inlineMathTex(rows[0]))}</div>`
    : rows.map((line) => `<div class="schematic-math-line" style="display:flex;justify-content:center;min-height:1.2em;">${texToMathML(inlineMathTex(line))}</div>`).join('');
  return `<foreignObject x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.w)}" height="${fmt(box.h)}" overflow="visible" pointer-events="none"><div xmlns="http://www.w3.org/1999/xhtml" class="schematic-math-label" style="${style}" aria-label="${escapeSvg(`Math ${text}`)}">${lines}</div></foreignObject>`;
}

function polylineD(points) {
  return points.map((point, i) => `${i ? 'L' : 'M'} ${pt(point.x, point.y)}`).join(' ');
}

function arrowheadsSvg(heads, color, opacity = '') {
  return heads.map((head) => `<polygon points="${pt(head.tip.x, head.tip.y)} ${pt(head.left.x, head.left.y)} ${pt(head.right.x, head.right.y)}" fill="${escapeSvg(resolveColor(color || DEFAULT_INK))}" stroke="none"${opacity}/>`).join('');
}

function styledPolylineSvg(points, style, base, fallback = 'none', opacity = '', head = {}) {
  const geometry = polylineArrowheads(points, style?.arrowhead, { fallback, ...head });
  if (geometry.shaftPoints.length < 2) return '';
  const attrs = styleAttrs(style, base);
  return `<path d="${polylineD(geometry.shaftPoints)}" fill="none"${opacity} ${attrs}/>${arrowheadsSvg(geometry.heads, style?.color, opacity)}`;
}

/** A curved arrow (curvedArrowGeometry): its shaft and, unless turned
 *  off, its head at the end. */
function curvedArrowSvg(points, style, opacity = '') {
  const curve = curvedArrowGeometry(points[0], points[1]);
  if (!curve) return '';
  const head = arrowheadEnds(style?.arrowhead, 'end').end && curve.head;
  const { c1, c2, end } = curve.shaft;
  // Without a head the shaft runs on, level, to the point.
  const d = `M ${pt(curve.start.x, curve.start.y)} C ${pt(c1.x, c1.y)} ${pt(c2.x, c2.y)} ${pt(end.x, end.y)}${head ? '' : ` L ${pt(curve.end.x, curve.end.y)}`}`;
  return `<path d="${d}" fill="none"${opacity} ${styleAttrs(style, 'annotation')}/>${head ? arrowheadsSvg([head], style?.color, opacity) : ''}`;
}

/** A bent arrow or line (bentArrowheads): one quadratic, cut back for its heads. */
function bentShapeSvg(label, opacity = '') {
  const { shaft, heads } = bentArrowheads(label.points, label.style?.arrowhead, { fallback: defaultArrowhead(label.kind) });
  const d = `M ${pt(shaft.start.x, shaft.start.y)} Q ${pt(shaft.c.x, shaft.c.y)} ${pt(shaft.end.x, shaft.end.y)}`;
  return `<path d="${d}" fill="none"${opacity} ${styleAttrs(label.style, 'annotation')}/>${arrowheadsSvg(heads, label.style?.color, opacity)}`;
}

function shapeAnnotationSvg(label, opacity = '') {
  const a = label.anchor; const b = label.end;
  if (label.kind === 'arrow' && label.curve) return curvedArrowSvg(label.points, label.style, opacity);
  if (label.isBent?.()) return bentShapeSvg(label, opacity);
  if (label.kind === 'line' || label.kind === 'arrow') {
    const points = label.points?.length ? label.points : [a, b];
    // A timing diagram's lines take its arrows' heads: one size in one figure.
    return styledPolylineSvg(points, label.style, 'annotation', defaultArrowhead(label.kind), opacity, label.timing ? TIMING_ARROWHEAD : {});
  }
  const attrs = styleAttrs(label.style);
  if (label.kind === 'box' && label.plot) return plotAnnotationSvg(label, opacity);
  if (label.kind === 'box' && label.table) return partsTableSvg(label, opacity);
  if (label.kind === 'box' && label.timing?.analog) return analogWaveSvg(label, opacity);
  if (label.kind === 'box' && label.timing?.busWave) return busWaveSvg(label, opacity);
  if (label.kind === 'box' && label.timing?.part === 'break') return timingBreakSvg(label, opacity);
  if (label.kind === 'box' && label.image) {
    // A pasted picture, whole and undistorted in its box.
    const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
    return `<image class="image-annotation" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(Math.abs(b.x - a.x))}" height="${fmt(Math.abs(b.y - a.y))}" preserveAspectRatio="xMidYMid meet" href="${label.image.src}"${opacity}/>`;
  }
  if (label.kind === 'box') {
    const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
    const w = Math.abs(b.x - a.x); const h = Math.abs(b.y - a.y);
    // A circle: the ellipse its box holds.
    if (label.shape === 'circle') return `<ellipse cx="${fmt(x + w / 2)}" cy="${fmt(y + h / 2)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" fill="none"${opacity} ${attrs}/>`;
    const rect = `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="none"${opacity} ${attrs}/>`;
    if (!label.stack) return rect;
    // A stack's copies behind it, each where the nearer ones leave it showing.
    const d = joinSegments(stackOutline({ x, y, w, h }, label.stack)).map(polylineD).join(' ');
    return `${rect}<path class="box-stack" d="${d}" fill="none"${opacity} ${attrs}/>`;
  }
}
/** Stroke widths, dashes, and opacities of a plot's parts, in drawing units. */
const PLOT_STROKES = {
  axis: { width: 3 },
  tick: { width: 3 },
  zero: { width: 2, dash: '4 10' },
  curve: { width: 6 },
  asymptote: { width: 3, dash: '16 12' },
  corner: { width: 2, dash: '4 10' },
  grid: { width: 1 },
  minor: { width: 1, opacity: 0.3 },
  band: { width: 3, dash: '18 9' },
  spectrum: { width: 6 },
  marker: { width: 3, dash: '18 9' },
  cursor: { width: 3, dash: '20 8' },
};

/** A plot's trace by its id (plot-spec.js): its own, then those added from files. */
function traceAt(plot, id) {
  const own = plot.kind === 'locus' ? 1 : plot.traces?.length || 0;
  return id < own ? plot.traces?.[id] : plot.extra?.[id - own];
}

/** A simulated spectrum in a black plot: an opaque gray, so the grid
 *  stays under it rather than showing through. */
const SPECTRUM_GRAY = '#a6a6a6';

/** A black-and-white plot's traces, told apart as a journal figure's are:
 *  solid, dashed, dash-dot, dotted, then around again. */
const PLOT_TRACE_DASHES = ['', '28 14', '28 12 5 12', '5 12'];

/** Whether a plot draws its traces in black, told apart by dash (as a new
 *  plot does), rather than in their colors. */
const plotInBlack = (box) => !!box?.plot && !!box.style?.blackTraces;

/** Whether `label` is a legend entry of a plot drawn in black: it is drawn
 *  in the plot's ink, whatever its own color. */
function legendInBlack(label, circuit) {
  if (!label?.parent) return false;
  if (label.role !== PLOT_LEGEND_ROLE && !(label.math && !label.role)) return false;
  return plotInBlack(circuit?.labels.get(label.parent));
}

/** A plot's text size (world units) in a box `height` tall: it scales with
 *  the box, within label sizes. */
export function plotFontSize(plot, height) {
  const response = FIGURE_PLOT_KINDS.has(plot.kind);
  // Rows of panes (plot-panes.js) share the height.
  const rows = hasPanes(plot) ? gridSize(paneLayout(plot)).rows : 1;
  return Math.max(18, Math.min(38, height / rows / (response ? 10 : plot.phase ? 11 : 8)));
}

// Each plot's drawn figure, with the inputs it was drawn from. A changed
// plot is a new object (model.js), so a drag or a redraw that leaves the
// plot as it was does not lay it out again.
const plotFigureSvgs = new WeakMap();

/**
 * A plot's figure in a box `w` by `h`: its panes' lines, curves, dots, and
 * text, and its markers. `curves` is its legend's curves (their dashes in
 * black); `color` its ink.
 */
function plotFigureSvg(plot, { w, h, fontSize, color, black, curves }) {
  const stroke = (role, ink = color) => {
    const part = PLOT_STROKES[role] || PLOT_STROKES.axis;
    return `stroke="${ink}" stroke-width="${part.width}" fill="none"${part.dash ? ` stroke-dasharray="${part.dash}"` : ''}${part.opacity ? ` stroke-opacity="${part.opacity}"` : ''}`;
  };
  // Its text is math (math-text.js), in the math font with math labels'
  // outline to give the light face their weight.
  const text = (item) => {
    const size = item.size || fontSize;
    const runs = mathRuns(item.text).map((run) => (run.sub || run.super
      ? `<tspan baseline-shift="${run.sub ? '-' : ''}${fmt(size * 0.25)}" font-size="${fmt(size * 0.68)}">${escapeSvg(run.text)}</tspan>`
      : escapeSvg(run.text))).join('');
    const turn = item.rotate ? ` transform="rotate(${item.rotate} ${fmt(item.x)} ${fmt(item.y)})"` : '';
    return `<text x="${fmt(item.x)}" y="${fmt(item.y)}"${turn} text-anchor="${item.anchor}" font-family="${escapeSvg(MATH_FONT_FAMILY)}" font-size="${fmt(size)}" fill="${color}" stroke="${color}" stroke-width="${fmt(size * 0.02)}">${runs}</text>`;
  };
  // Its pane ends half a cell inside the box: a legend beside the box has
  // its text (in colors) or its line samples (in black) a cell past it.
  const right = LABEL_ALIGN_INSET;
  // A response plot (signal-flow analysis) draws each trace in its color;
  // its traces' names are math labels beside it, children of the box.
  // An overloaded run (null) runs off the top.
  const figure = FIGURE_PLOT_KINDS.has(plot.kind)
    ? plotFigure(plot, { width: w, height: h, fontSize, right })
    : bodeFigure(plot, { width: w, height: h, phase: plot.phase, numbers: false, corners: plot.corners, quantity: plot.quantity, fontSize });
  // In black (the default), each curve takes the next dash; a simulated
  // spectrum behind them goes gray, and a held one is dashed too, so it
  // reads apart from the live one.
  const rank = new Map();
  const heldDash = new Map();
  for (const curve of curves) {
    if (!curve.spectrum) rank.set(curve.trace, curve.rank);
    else if (curve.held !== undefined) heldDash.set(curve.trace, curve.held + 1);
  }
  // A Bode plot's phase dashes as its trace does.
  (plot.traces || []).forEach((trace, i) => { if (trace.phaseOf !== undefined && rank.has(trace.phaseOf)) rank.set(i, rank.get(trace.phaseOf)); });
  const curve = (item) => {
    if (!black) return stroke(item.role, item.color ? escapeSvg(item.color) : color);
    const attrs = stroke(item.role);
    if (item.role === 'spectrum') return `${stroke(item.role, SPECTRUM_GRAY)}${heldDash.has(item.trace) ? ` stroke-dasharray="${plotDash(heldDash.get(item.trace))}"` : ''}`;
    // A stem stays solid: its dot tells it apart.
    const dash = item.role === 'curve' && !item.stem && rank.has(item.trace) ? plotDash(rank.get(item.trace)) : '';
    return dash ? `${attrs} stroke-dasharray="${dash}"` : attrs;
  };
  const parts = figure.items.map((item) => {
    if (item.type === 'line') return `<line x1="${fmt(item.x1)}" y1="${fmt(item.y1)}" x2="${fmt(item.x2)}" y2="${fmt(item.y2)}" ${stroke(item.role)} stroke-linecap="butt"/>`;
    if (item.type === 'path') return item.points.length > 1 ? `<path d="${polylineD(item.points)}" ${curve(item)} stroke-linejoin="round"/>` : '';
    if (item.type === 'dot') return `<circle cx="${fmt(item.x)}" cy="${fmt(item.y)}" r="${fmt(item.r || 6)}" fill="${item.color && !black ? escapeSvg(item.color) : color}"${item.opacity !== undefined ? ` fill-opacity="${fmt(item.opacity)}"` : ''} stroke="none"/>`;
    if (item.type === 'text') return text(item);
    return '';
  }).join('');
  // Its markers (plot-cursors.js): dashed lines, a dot at each value they
  // read, the numbers small beside them.
  // Each pane's own (plot-spec.js paneSpecs).
  const markers = plot.cursors && figure.panes ? figure.panes.filter((entry) => entry.spec.cursors?.length).map((entry) => {
    const layout = cursorLayout(entry.spec, { toPx: entry.toPx, pane: entry.pane, size: 0.8 * fontSize, gap: 0.35 * fontSize });
    return [
      ...layout.lines.map((l) => `<line class="plot-cursor" x1="${fmt(l.x1)}" y1="${fmt(l.y1)}" x2="${fmt(l.x2)}" y2="${fmt(l.y2)}" ${stroke('cursor')} stroke-linecap="butt"/>`),
      ...layout.dots.map((d) => `<circle class="plot-cursor-dot" cx="${fmt(d.x)}" cy="${fmt(d.y)}" r="${fmt((d.point ? 0.24 : 0.17) * fontSize)}" fill="${d.color && !black ? escapeSvg(d.color) : color}" stroke="#fff" stroke-width="${fmt(0.05 * fontSize)}"/>`),
      ...layout.texts.filter((t) => t.leader).map(({ leader: l }) => `<line class="plot-cursor-leader" x1="${fmt(l.x1)}" y1="${fmt(l.y1)}" x2="${fmt(l.x2)}" y2="${fmt(l.y2)}" stroke="${color}" stroke-width="${fmt(0.06 * fontSize)}"/>`),
      ...layout.texts.map((t) => text({ ...t, size: 0.8 * fontSize })),
    ].join('');
  }).join('') : '';
  return { parts: parts + markers, stroke };
}

/** The dash of a curve `n` places down a plot's legend, in black. */
const plotDash = (n) => PLOT_TRACE_DASHES[n % PLOT_TRACE_DASHES.length];

/**
 * A plot annotation: the Bode sketch it carries (bode-figure.js), laid out
 * to fill its box in the drawing's ink -- axes, the straight-line sketch
 * dashed under the exact curve, and the marked frequencies by name. Its text
 * scales with the box, within label sizes.
 */
function plotAnnotationSvg(label, opacity = '') {
  const a = label.anchor; const b = label.end;
  const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
  const w = Math.abs(b.x - a.x); const h = Math.abs(b.y - a.y);
  const plot = label.plot;
  // A report draws a plot's text at its legend's size (`textSize`, never saved).
  const fontSize = label.textSize || plotFontSize(plot, h);
  const color = escapeSvg(resolveColor(label.style?.color || DEFAULT_INK));
  const black = plotInBlack(label);
  // Added traces dash on after the plot's own curves (a root locus's is one).
  const legendCurves = label.circuit ? label.circuit.plotLegendCurves(label) : plotLegendCurves(plot);
  const key = `${w},${h},${fontSize},${color},${black},${JSON.stringify(legendCurves)}`;
  let drawn = plotFigureSvgs.get(plot);
  if (drawn?.key !== key) {
    drawn = { key, ...plotFigureSvg(plot, { w, h, fontSize, color, black, curves: legendCurves }) };
    plotFigureSvgs.set(plot, drawn);
  }
  const { parts, stroke } = drawn;
  // In black, each curve's legend entry has its line before it, in the
  // room left for it there (a lone curve's too); notes after them none.
  // Beside the box, a line starts a cell past the pane, and ends half a
  // cell before its text.
  const samples = black && label.circuit
    ? label.circuit.plotLegend(label).slice(0, legendCurves.length).map((entry, n) => {
      const b = entry.bbox();
      const cy = b.y + b.h / 2 - y;
      const x1 = b.x - PLOT_LEGEND_SAMPLE_ROOM + LABEL_ALIGN_INSET - x;
      const x2 = b.x - x;
      // A spectrum's sample is gray, as its curve is.
      const curve = legendCurves[n];
      // Stems: a solid sample with a dot, as they are drawn.
      const stems = !curve.spectrum && traceAt(plot, curve.trace)?.draw === 'stems';
      if (stems) return `<line class="plot-legend-sample" x1="${fmt(x1)}" y1="${fmt(cy)}" x2="${fmt(x2 - LABEL_ALIGN_INSET)}" y2="${fmt(cy)}" ${stroke('curve')} stroke-linecap="butt"/><circle class="plot-legend-sample" cx="${fmt(x2 - LABEL_ALIGN_INSET)}" cy="${fmt(cy)}" r="${fmt(0.22 * fontSize)}" fill="${color}" stroke="none"/>`;
      const look = curve.spectrum ? `${stroke('curve', SPECTRUM_GRAY)}${curve.held !== undefined ? ` stroke-dasharray="${plotDash(curve.held + 1)}"` : ''}` : `${stroke('curve')}${plotDash(curve.rank) ? ` stroke-dasharray="${plotDash(curve.rank)}"` : ''}`;
      return `<line class="plot-legend-sample" x1="${fmt(x1)}" y1="${fmt(cy)}" x2="${fmt(x2)}" y2="${fmt(cy)}" ${look} stroke-linecap="butt"/>`;
    }).join('')
    : '';
  // On its own paper (#fff takes the theme's paper), so the canvas grid
  // does not run through the plot's own.
  const paper = `<rect class="plot-paper" x="0" y="0" width="${fmt(w)}" height="${fmt(h)}" fill="#fff" stroke="none"/>`;
  return `<g class="plot-annotation" transform="translate(${fmt(x)} ${fmt(y)})"${opacity}>${paper}${parts}${samples}</g>`;
}

/**
 * A parts table (parts-table.js), set as the math tables are (the
 * equations, the kT/C noise): all in the math font with math labels'
 * outline, headers upright as text, names and symbolic values as math
 * (letters in the font's math italic, as MathML sets them; the font has no
 * italic face to slant), sizes and numbers upright, each block under its
 * header and a rule as thick as theirs. No border: a table reads by its
 * columns.
 */
function partsTableSvg(label, opacity = '') {
  const layout = label.syncTableBox();
  const { x, y } = label.anchor;
  const fontSize = labelFontSize(label.style?.width);
  const color = escapeSvg(resolveColor(label.style?.color || DEFAULT_INK));
  // Each letter italic, digits and signs upright, as TeX sets M_{1}.
  const letters = (text, math) => escapeSvg(math ? [...text].map(mathItalic).join('') : text);
  const runsSvg = (runs, math) => runs.map((run) => (run.sub || run.super
    ? `<tspan baseline-shift="${run.sub ? '-' : ''}${fmt(fontSize * 0.25)}" font-size="${fmt(fontSize * 0.62)}">${letters(run.text, math)}</tspan>`
    : letters(run.text, math))).join('');
  const parts = layout.items.map((item) => {
    if (item.type === 'rule') return `<line x1="${fmt(item.x1)}" y1="${fmt(item.y)}" x2="${fmt(item.x2)}" y2="${fmt(item.y)}" stroke="${color}" stroke-width="${fmt(fontSize * MATH_RULE_EM)}" stroke-linecap="butt"/>`;
    const math = item.role === 'name' || !!item.math;
    return `<text x="${fmt(item.x)}" y="${fmt(item.y)}" text-anchor="${item.anchor}" font-size="${fmt(fontSize)}" font-family="${escapeSvg(MATH_FONT_FAMILY)}" stroke="${color}" stroke-width="${fmt(fontSize * 0.02)}" fill="${color}">${runsSvg(item.runs, math)}</text>`;
  }).join('');
  return `<g class="parts-table" transform="translate(${fmt(x)} ${fmt(y)})"${opacity}>${parts}</g>`;
}

/**
 * A timing diagram's analog row (timing-diagram.js): its curve in its box,
 * 0 at the bottom and 1 at the top -- or, for a row reaching below zero,
 * about a dashed zero line through the middle -- and each threshold mark's
 * dashed line at its level, from the row's start to its point. No border.
 */
function analogWaveSvg(label, opacity = '') {
  const { trace, bipolar, thresholds = [] } = label.timing.analog;
  const x0 = Math.min(label.anchor.x, label.end.x);
  const top = Math.min(label.anchor.y, label.end.y);
  const h = Math.abs(label.end.y - label.anchor.y);
  const y = (v) => (bipolar ? top + h / 2 - (v * h) / 2 : top + h - v * h);
  const d = (points) => points.map(([x, v], i) => `${i ? 'L' : 'M'} ${fmt(x0 + x)} ${fmt(y(v))}`).join(' ');
  const dashed = styleAttrs({ ...label.style, lineStyle: 'dashed', width: 'thin' }, 'annotation');
  const parts = [];
  if (bipolar && trace.length) parts.push(`<path d="M ${fmt(x0)} ${fmt(top + h / 2)} H ${fmt(x0 + trace.at(-1)[0])}" fill="none" ${dashed}/>`);
  for (const [x, v] of thresholds) parts.push(`<path d="M ${fmt(x0)} ${fmt(y(v))} H ${fmt(x0 + x)}" fill="none" ${dashed}/>`);
  // Round joins at the curve's corners, in place of the annotation's own.
  const curve = styleAttrs({ ...label.style, lineStyle: 'solid' }, 'annotation').replace(/stroke-linejoin="[^"]*"/, 'stroke-linejoin="round"');
  // Fewer than two values set: nothing to join yet.
  if (trace.length >= 2) parts.push(`<path d="${d(trace)}" fill="none" ${curve}/>`);
  return `<g class="timing-analog"${opacity}>${parts.join('')}</g>`;
}

/** How far a bus row's X reaches either side of its change of value. */
const BUS_X_REACH = GRID / 4;

/**
 * A timing diagram's bus row (timing-diagram.js): a bar, its top and
 * bottom lines crossing in an X at each change of value, each value's text
 * in the middle of its stretch.
 */
function busWaveSvg(label, opacity = '') {
  const { changes, texts } = label.timing.busWave;
  const x0 = Math.min(label.anchor.x, label.end.x);
  const width = Math.abs(label.end.x - label.anchor.x);
  const top = Math.min(label.anchor.y, label.end.y);
  const bottom = Math.max(label.anchor.y, label.end.y);
  // Two lines: each runs along one side and crosses to the other at a change.
  const line = (start) => {
    let y = start;
    let d = `M ${fmt(x0)} ${fmt(y)}`;
    for (const x of changes) {
      const next = y === top ? bottom : top;
      d += ` L ${fmt(x0 + x - BUS_X_REACH)} ${fmt(y)} L ${fmt(x0 + x + BUS_X_REACH)} ${fmt(next)}`;
      y = next;
    }
    return `${d} L ${fmt(x0 + width)} ${fmt(y)}`;
  };
  const stroke = styleAttrs({ ...label.style, lineStyle: 'solid' }, 'annotation').replace(/stroke-linejoin="[^"]*"/, 'stroke-linejoin="round"');
  const baseline = (top + bottom) / 2 + 0.35 * labelFontSize(label.style?.width);
  const words = texts.map(([x, text]) => labelTextEl(x0 + x, baseline, parseLabelRuns(texToLabelMarkup(text)), 'middle', 'label', label.style?.color || DEFAULT_INK, label.style?.width || 'normal', { bold: false, italic: false }));
  return `<g class="timing-bus"${opacity}><path d="${line(top)} ${line(bottom)}" fill="none" ${stroke}/>${words.join('')}</g>`;
}

/**
 * A timing diagram's break (timing-diagram.js): two S curves down the
 * middle of its box, top to bottom, on paper that hides what they cut.
 */
function timingBreakSvg(label, opacity = '') {
  const { left, right } = label.timingBreak();
  const pieces = (line) => line.map(({ c1, c2, to }) => `C ${pt(c1.x, c1.y)} ${pt(c2.x, c2.y)} ${pt(to.x, to.y)}`).join(' ');
  const down = (line) => `M ${pt(line[0].from.x, line[0].from.y)} ${pieces(line)}`;
  const up = [...right].reverse().map(({ from, c1, c2, to }) => ({ from: to, c1: c2, c2: c1, to: from }));
  const paper = `${down(left)} L ${pt(up[0].from.x, up[0].from.y)} ${pieces(up)} Z`;
  const stroke = styleAttrs({ ...label.style, lineStyle: 'solid' }, 'annotation');
  return `<g class="timing-break"${opacity}><path d="${paper}" fill="#fff" stroke="none"/><path d="${down(left)} ${down(right)}" fill="none" ${stroke}/></g>`;
}

/** The waveform a voltage source shows inside its circle, if any. */
function waveformGraphics(c) {
  return (c.waveform && SOURCE_WAVEFORMS[c.waveform]) || [];
}

/**
 * Bare drawable geometry of one component (body graphics plus symbol text),
 * without ids, labels, or accessibility wrappers. Editor effects restyle it
 * with CSS, for example the commit-feedback glow that traces the symbol itself.
 */
/** `def` draws another symbol in the part's place, such as a switch in the
 * position a beat gives it. */
export function componentShapeSvg(c, def = c.def) {
  const t = c.transform;
  const size = c.bodySize;
  const body = size
    ? `<rect x="${fmt(-size.w / 2)}" y="${fmt(-size.h / 2)}" width="${fmt(size.w)}" height="${fmt(size.h)}" fill="#fff" ${styleAttrs(c.style, 'emph')}/>`
    : [...weightedGraphics(def.graphics, c.style?.width).filter((g) => g.kind !== 'text'), ...waveformGraphics(c)].map((g) => graphicsToSvg(g, '', c.style)).join('');
  // A sized body's text is its own (a block's caption, a transfer function's math label).
  const text = size ? '' : def.graphics.filter((g) => g.kind === 'text').map((g) => symbolTextSvg(g, t, c.style?.color || DEFAULT_INK)).join('');
  return `<g transform="${transformToSvg(t)}">${body}</g>${text}`;
}

/**
 * Bare drawable geometry of one label: its text, or the line/arrow/box of a
 * visual annotation. Math labels are HTML (foreignObject) and return null.
 */
export function labelShapeSvg(label) {
  if (['box', 'arrow', 'line'].includes(label.kind)) return shapeAnnotationSvg(label);
  if (label.math) return null;
  const t = label.textPos();
  return labelTextEl(t.x, t.y, label.runs(), t.anchor, label.owner ? 'instance' : 'label', resolveColor(label.style?.color || DEFAULT_INK), label.style?.width, label.style);
}

/**
 * The view-dependent parts of a viewport render: the root sizing attributes,
 * the background rectangle, and the grid lines. Everything else in the drawing
 * is in world coordinates, so the editor re-applies only this frame on pan and
 * zoom instead of re-rendering the whole schematic.
 */
export function viewportFrame(vp) {
  const x1 = vp.x + vp.w;
  const y1 = vp.y + vp.h;
  const W = x1 - vp.x;
  const H = y1 - vp.y;
  return {
    width: `${W}`,
    height: `${H}`,
    viewBox: `${fmt(vp.x)} ${fmt(vp.y)} ${fmt(W)} ${fmt(H)}`,
    background: { x: fmt(vp.x), y: fmt(vp.y), width: fmt(W), height: fmt(H) },
  };
}

/** Grid lines covering a viewport, as one path: panning then rewrites a
 * single attribute instead of replacing hundreds of elements. */
export function viewportGridPath(vp) {
  const x1 = vp.x + vp.w;
  const y1 = vp.y + vp.h;
  const d = [];
  for (let x = ceilGrid(vp.x); x <= ceilGrid(x1); x += GRID) d.push(`M ${fmt(x)} ${fmt(vp.y)} V ${fmt(y1)}`);
  for (let y = ceilGrid(vp.y); y <= ceilGrid(y1); y += GRID) d.push(`M ${fmt(vp.x)} ${fmt(y)} H ${fmt(x1)}`);
  return d.join(' ');
}

function viewportGridSvg(vp) {
  return `<path class="grid-line" d="${viewportGridPath(vp)}" fill="none" stroke="${GRID_INK}" stroke-width="1"/>`;
}

/** What each drawing has, unless its own options say another thing: the
 *  editor puts the reader's preferences here. `wireHops`: a horizontal wire
 *  hops over the wires that it crosses (wire-hops.js). */
const drawingPreferences = { wireHops: false };
export function setDrawingPreferences(preferences) {
  Object.assign(drawingPreferences, preferences);
}
/** Whether the drawings have wire hops now. */
export const wireHopsOn = () => drawingPreferences.wireHops;

/** The path of drawn wire through `points`, with the `hops` on it. */
const wireD = (points, hops) => hopPath(points, hops, pt);

/** The hops of the whole drawing, as its wires are drawn. */
const drawingHops = (circuit) => wireHops([...circuit.nets.values()].map((net) => drawnNetPaths(net)));

/**
 * Render a Circuit to an SVG string.
 * opts.grid: draw the coarse 40-unit grid. opts.terminals / opts.junctions:
 * draw terminal dots / net junction dots. opts.background: white rect.
 * opts.netNames: label nets by name. opts.includeBBox: draw component bboxes.
 * opts.emptyHint: draw the 'empty schematic' placeholder (default true).
 * opts.themeInk: emit default ink as currentColor for theme-aware editor views.
 * opts.underlay: emit an empty editor-underlay group above the grid for effects.
 * opts.viewport {x,y,w,h}: fixed world window to render (infinite canvas). When
 * absent, the view auto-fits the circuit contents (used for exports / PNG).
 * opts.extras {bounds, svg}: drawing beside the circuit -- rects that widen
 * the frame, and markup drawn above everything (linked-design bubbles).
 * opts.wireHops: a horizontal wire hops over the wires that it crosses
 *   (else as setDrawingPreferences says).
 * opts.sketch: draw the sketch (sketch.js) above everything, its ink in the frame
 *   (`sketchFrame: false`: drawn over the frame the drawing has without it).
 * opts.beat {view, fade, timing}: draw one beat (beats.js resolveBeat). What it dims
 * is drawn faint; what it hides is left out, or with `fade` drawn fainter
 * still so the editor can reach it. `timing` (timing-diagram.js
 * timingBeatBands) shades where the timing diagram shows the beat.
 * The frame stays the whole drawing's, so each beat lines up, unless the
 * beat has a frame of its own (beats.js frameAt): then that is framed.
 */
export function svgString(circuit, opts = {}) {
  const o = { ...drawingPreferences, grid: false, terminals: true, junctions: true, background: true, netNames: false, includeBBox: false, emptyHint: true, ...opts };
  const ghostRefs = o.ghostRefs instanceof Set ? o.ghostRefs : new Set(o.ghostRefs || []);
  const ghostLabels = o.ghostLabels instanceof Set ? o.ghostLabels : new Set(o.ghostLabels || []);
  const ghostNets = o.ghostNets instanceof Set ? o.ghostNets : new Set(o.ghostNets || []);
  const beat = o.beat?.view || null;
  const beatFade = !!beat && o.beat.fade === true;
  const beatHiddenRef = (ref) => !!beat?.hiddenRefs.has(ref);
  const beatHiddenLabel = (id) => !!beat?.hiddenLabels.has(id);
  const defOf = (c) => (beat ? beat.defOf(c) : c.def);
  // A closed switch shorts its nets, so a highlight carries across it.
  const netHighlightOf = beat ? beat.netHighlight
    : closedSwitchHighlight(circuit, (net) => circuit.netHighlight?.(net) || null);
  const GHOST = ' opacity="0.34"';
  const DIMMED = ' opacity="0.3"';
  const FADED = ' opacity="0.12"';
  // A beat draws what it dims -- and, in the editor, what it hides -- in a
  // solid gray between ink and paper. Opacity can paint each place two
  // faint strokes overlap (a lead under a wire, a dot on a joint) twice.
  const DIM_INK = o.themeInk ? `var(--svg-dim, ${BEAT_DIM_INK})` : BEAT_DIM_INK;
  const FADE_INK = o.themeInk ? `var(--svg-faded, ${BEAT_FADE_INK})` : BEAT_FADE_INK;
  const refInk = (ref) => (beatFade && beatHiddenRef(ref) ? FADE_INK : beat?.dimRefs.has(ref) ? DIM_INK : null);
  const labelInk = (id) => (beatFade && beatHiddenLabel(id) ? FADE_INK : beat?.dimLabels.has(id) ? DIM_INK : null);
  const refOpacity = (ref) => (ghostRefs.has(ref) ? GHOST : '');
  const labelOpacity = (id) => (ghostLabels.has(id) ? GHOST : '');
  // Shape annotations and a few legacy texts keep a faint opacity instead.
  const shapeOpacity = (id) => labelOpacity(id) || (beatHiddenLabel(id) ? FADED : beat?.dimLabels.has(id) ? DIMMED : '');
  const refTextOpacity = (ref) => refOpacity(ref) || (beatHiddenRef(ref) ? FADED : beat?.dimRefs.has(ref) ? DIMMED : '');
  // A drawn grid frames on whole cells; otherwise the frame hugs what is
  // visible, so a label at the edge does not add its box's empty cells.
  let b = o.grid ? circuit.bounds(0) : circuit.inkBounds(o.background ? 0 : 20);
  // Extra drawing beside the circuit (an export's linked-design bubbles)
  // widens the frame like any other ink.
  const widen = (r) => { b = b.w <= 0 && b.h <= 0 ? { ...r } : rectUnion([b, r]); };
  (o.extras?.bounds || []).forEach(widen);
  // A sketch drawn with it widens the frame like any other ink.
  const sketchBox = o.sketch && o.sketchFrame !== false ? sketchBounds(circuit.sketch) : null;
  if (sketchBox) widen(sketchBox);
  // A framed beat shows its frame alone: the export or presenter frames it
  // as the whole drawing is framed otherwise (beats.js frameAt).
  if (beat?.frame) b = { ...beat.frame };
  const vp = o.viewport;
  const empty = b.w <= 0 && b.h <= 0;
  if (empty && !vp) {
    const w = 400;
    const h = 200;
    const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`];
    parts.push(`<rect width="${w}" height="${h}" fill="#fff"/>`);
    if (o.grid) {
      for (let x = 0; x <= w; x += GRID) parts.push(`<line class="grid-line" x1="${x}" y1="0" x2="${x}" y2="${h}" stroke="#eee" stroke-width="1"/>`);
      for (let y = 0; y <= h; y += GRID) parts.push(`<line class="grid-line" x1="0" y1="${y}" x2="${w}" y2="${y}" stroke="#eee" stroke-width="1"/>`);
    }
    parts.push(textEl(w / 2, h / 2, 'empty schematic', 'middle', 16, '#999'));
    parts.push('</svg>');
    return parts.join('\n');
  }

  // Extents to draw (in world units). With a viewport the window is the exact
  // view (so free panning never rescales the drawing); without one, the view
  // auto-fits the circuit contents (exports / PNG).
  const pad = o.padding ?? (o.grid && !vp ? 0 : GRID);
  const lo = o.grid ? floorGrid : Math.floor;
  const hi = o.grid ? ceilGrid : Math.ceil;
  let x0 = vp ? vp.x : lo(b.x) - pad;
  const y0 = vp ? vp.y : lo(b.y) - pad;
  let x1 = vp ? vp.x + vp.w : hi(b.x + b.w) + pad;
  const y1 = vp ? vp.y + vp.h : hi(b.y + b.h) + pad;
  // A page guide fixes the exported width, so the figure set at 100% column
  // width gets the guide's text size (see page-guide.js).
  const pageGuide = vp ? null : normalizePageGuide(o.pageGuide);
  if (pageGuide) {
    const frame = pageGuideFrame(pageGuide, x0, x1);
    x0 = frame.x;
    x1 = frame.x + frame.width;
  }
  const W = x1 - x0;
  const H = y1 - y0;

  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(W)}" height="${fmt(H)}" viewBox="${fmt(x0)} ${fmt(y0)} ${fmt(W)} ${fmt(H)}">`,
  ];

  if (o.background) parts.push(`<rect x="${fmt(x0)}" y="${fmt(y0)}" width="${fmt(W)}" height="${fmt(H)}" fill="#fff"/>`);

  if (empty && o.emptyHint) parts.push(textEl(x0 + W / 2, y0 + H / 2, 'empty schematic', 'middle', 16, '#999'));

  if (o.grid) {
    if (vp) {
      parts.push(viewportGridSvg(vp));
    } else {
      for (let x = ceilGrid(x0); x <= x1; x += GRID) {
        parts.push(`<line class="grid-line" x1="${fmt(x)}" y1="${fmt(y0)}" x2="${fmt(x)}" y2="${fmt(y1)}" stroke="${GRID_INK}" stroke-width="1"/>`);
      }
      for (let y = y0; y <= y1; y += GRID) {
        parts.push(`<line class="grid-line" x1="${fmt(x0)}" y1="${fmt(y)}" x2="${fmt(x1)}" y2="${fmt(y)}" stroke="${GRID_INK}" stroke-width="1"/>`);
      }
    }
  }
  // Editor-only slot for transient effects that must glow behind the drawing.
  if (o.underlay) parts.push('<g class="editor-underlay"></g>');
  // The crosshair is a navigation aid, not an object highlight. Render it
  // before components, wires, and labels so those objects remain readable.
  if (o.cursor && o.cursorCrosshair) {
    const { x, y } = o.cursor;
    const { x: vx, y: vy, w: vw, h: vh } = o.cursorCrosshair;
    parts.push(`<path class="editor-cursor-crosshair" d="M ${fmt(vx)} ${fmt(y)} L ${fmt(vx + vw)} ${fmt(y)} M ${fmt(x)} ${fmt(vy)} L ${fmt(x)} ${fmt(vy + vh)}" fill="none"/>`);
  }
  // The beat's place in the timing diagram, a pale band under its waves.
  if (beat && o.beat.timing?.length) {
    const fill = o.themeInk ? `var(--accent, ${TIMING_BEAT_FILL})` : TIMING_BEAT_FILL;
    parts.push(`<g class="timing-beat" pointer-events="none">${o.beat.timing.map((r) => `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${fill}" fill-opacity="0.14"/>`).join('')}</g>`);
  }
  const drawOrder = (item) => Number.isFinite(item?.drawOrder) ? item.drawOrder : 0;
  const byDrawOrder = (a, b, tie) => drawOrder(a) - drawOrder(b) || tie(a, b);
  const labels = [...circuit.labels.values()].filter((label) => beatFade || !beatHiddenLabel(label.id));
  const comps = [...circuit.components.values()].filter((c) => beatFade || !beatHiddenRef(c.refdes)).sort((a, b) => byDrawOrder(a, b, (x, y) => x.refdes.localeCompare(y.refdes)));

  // Persistent net highlights recolor a highlighted group's wires, its net
  // labels, its junction dots, and the parts that stand for the net itself --
  // ground/supply/VCM markers and interface ports, with their labels -- over
  // their own styles. The same parts glow with a hovered net in the editor.
  const withHighlight = (style, color) => (color ? { ...(style || {}), color } : style);
  const markerHighlights = new Map();
  const solderAt = new Map([...circuit.components.values()]
    .filter((c) => c.type === 'solder')
    .map((c) => [`${c.transform.x},${c.transform.y}`, c.refdes]));
  for (const net of circuit.nets.values()) {
    const color = netHighlightOf(net);
    if (!color) continue;
    for (const { comp } of net.terminals) {
      const component = circuit.components.get(comp);
      if (isReferenceMarker(component) || INTERFACE_PIN_TYPES.has(component?.type)) markerHighlights.set(comp, color);
    }
    // Solder dots on the net's wires belong to it too: each dot sits on a
    // junction or a branch vertex of the net it joins.
    for (const point of [...(net.junctions || []), ...net.paths().flat()]) {
      const solder = solderAt.get(`${point.x},${point.y}`);
      if (solder) markerHighlights.set(solder, color);
    }
  }
  // A closed switch conducts its net's color; its phase label keeps its own ink.
  const compStyle = (c) => withHighlight(c.style, refInk(c.refdes) || markerHighlights.get(c.refdes)
    || netHighlightOf.switchColor?.(c));
  const labelHighlight = (label) => labelInk(label.id)
    || (label.netId && circuit.nets.has(label.netId) ? netHighlightOf(circuit.nets.get(label.netId)) : null)
    || (label.owner ? markerHighlights.get(label.owner) : null) || null;

  // Bottom layer: visual shape annotations and their child labels. Keeping
  // these together prevents annotation text from floating above the other
  // default layers when a box or arrow has a caption.
  const annotationShapes = labels
    .filter((label) => isShapeKind(label.kind))
    .sort((a, b) => byDrawOrder(a, b, (x, y) => x.id.localeCompare(y.id)));
  // Each shape's labels, in drawing order. They are grouped one time.
  const childrenOf = new Map();
  for (const label of labels) {
    if (!label.parent) continue;
    if (!childrenOf.has(label.parent)) childrenOf.set(label.parent, []);
    childrenOf.get(label.parent).push(label);
  }
  for (const label of annotationShapes) {
    if (label.id === o.editingLabel) continue;
    const opacity = shapeOpacity(label.id);
    parts.push(`<g${opacity} data-label-id="${escapeSvg(label.id)}" role="button" tabindex="0" aria-label="${escapeSvg(`${label.kind} annotation ${label.text || label.id}`)}">${shapeAnnotationSvg(label, '')}</g>`);
    if (label.kind !== 'line') {
      const mid = label.textAnchor || { x: (label.anchor.x + label.end.x) / 2, y: (label.anchor.y + label.end.y) / 2 };
      parts.push(`<g${opacity}>${labelTextEl(mid.x, mid.y, label.runs(), 'middle', 'label', resolveColor(label.style?.color || DEFAULT_INK), label.style?.width)}</g>`);
    }
    for (const child of childrenOf.get(label.id) || []) {
      if (child.id === o.editingLabel) continue;
      const childOpacity = ghostLabels.has(label.id) ? GHOST : shapeOpacity(child.id);
      const t = child.textPos();
      // A black-and-white plot's legend takes the plot's ink.
      const ink = legendInBlack(child, circuit) ? resolveColor(label.style?.color || DEFAULT_INK) : null;
      const childVisual = child.math
        ? mathLabelSvg(child, '', ink)
        : labelTextEl(t.x, t.y, child.runs(), t.anchor, 'label', ink || resolveColor(child.style?.color || DEFAULT_INK), child.style?.width, child.style);
      parts.push(`<g${childOpacity} data-label-id="${escapeSvg(child.id)}" role="button" tabindex="0" aria-label="${escapeSvg(`Annotation label ${child.text}`)}">${childVisual}</g>`);
    }
  }

  // A chopper sent to the back draws under the wires, so a wire can run
  // across its box (a diode connection through a cascode's chopper).
  const underWiresAt = parts.length;
  const underWires = [];

  // Middle layer: wires deliberately sit behind components and labels. Their
  // rounded caps still overlap terminal leads at the exact electrical point.
  const nets = [...circuit.nets.values()].sort((a, b) => byDrawOrder(a, b, (x, y) => x.id.localeCompare(y.id)));
  // Where a wire meets a pin lead (or another wire), two separately drawn
  // strokes overlap and their anti-aliased edges add up into a visibly
  // thicker joint. Solid wires and terminal leads of one stroke style are
  // therefore drawn together as a single path ("ink"), which is rasterized one time.
  // Per-segment wire elements stay in place, unpainted, for hit targets and
  // keyboard access; ghosts and dashed strokes keep their own elements.
  // A beat draws only the wires that it shows, and they hop only over those.
  const shownPaths = (net) => {
    const shown = beat?.wires.get(net.id) ?? 'all';
    if (beatFade || shown === 'all') return drawnNetPaths(net);
    return shown === 'none' ? [] : [...shown.shown, ...shown.dimmed].map(({ a, b }) => [a, b]);
  };
  const hops = o.wireHops ? wireHops(nets.map(shownPaths)) : null;
  const ink = new Map();
  const addInk = (attrs, d) => {
    if (!ink.has(attrs)) ink.set(attrs, []);
    ink.get(attrs).push(d);
  };
  const inkLeads = (c) => c.type !== 'block' && !refOpacity(c.refdes) && solidStyle(compStyle(c));
  for (const c of comps) {
    if (!inkLeads(c)) continue;
    for (const g of defOf(c).graphics) {
      if (g.terminalLead) addInk(inkAttrs(compStyle(c)), transformPathD(g.d, c.transform, strokeWidthOf(c.style) / 2));
    }
  }
  const UNPAINTED = ' stroke-opacity="0"';
  const stacks = stackedBoxes(circuit);
  let pinInsetMap = null;
  const pinInsets = () => (pinInsetMap ||= bodyEdgePinInsets(circuit));
  const signalPins = signalInputPins(circuit);
  const echoSvg = (echo, style, opacity) => {
    const ends = arrowheadEnds(style?.arrowhead);
    const arrowhead = ends.start && echo.start ? (ends.end && echo.end ? 'both' : 'start') : ends.end && echo.end ? 'end' : 'none';
    let svg = styledPolylineSvg(echo.points, { ...(style || {}), arrowhead }, 'wire', 'none', opacity);
    // A fan's lines end on other lines: flush ends, a cut corner, nothing
    // poking past them.
    if (echo.fan) svg = svg.replace(/stroke-linecap="[^"]*"/, 'stroke-linecap="butt"').replace(/stroke-linejoin="[^"]*"/, 'stroke-linejoin="bevel"');
    parts.push(`<g class="wire-echo" pointer-events="none">${svg}</g>`);
  };
  for (const net of nets) {
    // A beat draws only the wire that joins what it shows (see beats.js).
    const shown = beat?.wires.get(net.id) ?? 'all';
    if (shown === 'none' && !beatFade) continue;
    const highlight = netHighlightOf(net);
    let netStyle = withHighlight(net.style, highlight);
    if (typeof shown === 'object') {
      // Faint pieces of one style share a path, so their joints are not
      // painted twice.
      const faint = new Map();
      const piece = ({ a, b, branch, segment }, opacity, ink = null) => {
        const style = withHighlight({ ...(net.style || {}), ...(net.wireStyles?.[`${branch}:${segment}`] || {}) }, ink || highlight);
        const solid = !opacity && solidStyle(style);
        const d = wireD([a, b], solid ? null : hops);
        if (solid) addInk(inkAttrs(style), d);
        else {
          const attrs = `fill="none"${opacity} ${styleAttrs(style, 'wire')}`;
          faint.set(attrs, [...(faint.get(attrs) || []), d]);
        }
      };
      const ghost = ghostNets.has(net.id) ? GHOST : '';
      for (const p of shown.shown) piece(p, ghost);
      for (const p of shown.dimmed) piece(p, ghost, DIM_INK);
      for (const [attrs, ds] of faint) parts.push(`<path class="wire-beat" d="${ds.join(' ')}" ${attrs} pointer-events="none"/>`);
      // Its repeats and fans look as the wire they repeat.
      const inks = { show: highlight, dim: DIM_INK, hide: beatFade ? FADE_INK : null };
      for (const echo of wireEchoes(circuit, drawnNetPaths(net), stacks, net.fans)) {
        for (const piece of beatEchoPieces(echo, shown)) {
          if (piece.look === 'show' || inks[piece.look]) echoSvg({ ...echo, ...piece }, withHighlight(net.style, inks[piece.look]), ghost);
        }
      }
      // The editor keeps the whole net, faded, as the thing to click.
      if (!beatFade) continue;
    }
    const paths = drawnNetPaths(net);
    const opacity = ghostNets.has(net.id) ? GHOST : '';
    // What the beat keeps is drawn over this, so the whole net is the faint
    // layer underneath (and what the editor clicks).
    if (shown !== 'all') netStyle = withHighlight(netStyle, FADE_INK);
    for (const [branch, pts] of paths.entries()) {
      if (!pts || pts.length < 2) continue;
      const wireHelp = 'Managed wire — drag orthogonal segments';
      const segmentStyles = net.wireStyles && Object.keys(net.wireStyles).some((key) => key.startsWith(`${branch}:`));
      if (!segmentStyles) {
        const inked = !opacity && solidStyle(netStyle);
        const d = wireD(pts, inked ? null : hops);
        const arrowhead = withSignalArrows(netStyle?.arrowhead, signalPins, pts[0], pts.at(-1));
        const geometry = polylineArrowheads(pts, arrowhead, wireArrowheadOptions(pinInsets, pts, arrowhead));
        if (inked) addInk(inkAttrs(netStyle), polylineD(geometry.shaftPoints));
        parts.push(`<path class="wire-managed" d="${d}" fill="none"${opacity} data-net-id="${escapeSvg(net.id)}" data-wire-branch="${branch}" data-wire-segment="1" role="button" tabindex="0" aria-label="${escapeSvg(`${wireHelp} on ${net.name || net.id}`)}" ${styleAttrs(netStyle, 'wire')}${inked ? UNPAINTED : ''}><title>${escapeSvg(wireHelp)}</title></path>`);
        parts.push(arrowheadsSvg(geometry.heads, netStyle?.color, opacity));
        continue;
      }
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1]; const b = pts[i];
        const d = `M ${pt(a.x, a.y)} L ${pt(b.x, b.y)}`;
        const segmentStyle = withHighlight({ ...(net.style || {}), ...(net.wireStyles[`${branch}:${i}`] || {}) }, shown !== 'all' ? FADE_INK : highlight);
        const inked = !opacity && solidStyle(segmentStyle);
        const arrowhead = withSignalArrows(segmentStyle.arrowhead, signalPins, i === 1 ? a : null, i === pts.length - 1 ? b : null);
        const geometry = polylineArrowheads([a, b], arrowhead, wireArrowheadOptions(pinInsets, [a, b], arrowhead));
        // Solid wires are painted by the shared ink path below, but dashed
        // and ghosted wires paint their own element. Use the same shortened
        // shaft for those visible strokes so a dash cannot run underneath an
        // endpoint arrowhead.
        const paintedD = inked ? d : wireD(geometry.shaftPoints, hops);
        if (inked) addInk(inkAttrs(segmentStyle), polylineD(geometry.shaftPoints));
        parts.push(`<path class="wire-managed" d="${paintedD}" fill="none"${opacity} data-net-id="${escapeSvg(net.id)}" data-wire-branch="${branch}" data-wire-segment="${i}" role="button" tabindex="0" aria-label="${escapeSvg(`${wireHelp} on ${net.name || net.id}, segment ${i}`)}" ${styleAttrs(segmentStyle, 'wire')}${inked ? UNPAINTED : ''}><title>${escapeSvg(wireHelp)}</title></path>`);
        parts.push(arrowheadsSvg(geometry.heads, segmentStyle.color, opacity));
      }
    }
    // Between stacked boxes the wire is repeated, one time per copy, or fans
    // into a stack (box-stack.js).
    if (typeof shown !== 'object') for (const echo of wireEchoes(circuit, paths, stacks, net.fans)) echoSvg(echo, netStyle, opacity);
    // A bus (D[7:0], D<7:0>) carries a slash at each pin on it (bus.js), solid
    // and in the wire's own color, unless hidden.
    if (busWidth(net.name) && !net.busSlashHidden) {
      const marks = netBusMarks(circuit, net, paths);
      const slash = { ...(netStyle || {}), lineStyle: 'solid' };
      for (const mark of marks) {
        parts.push(`<path class="bus-mark" d="${busMarkD(mark)}" fill="none"${opacity} ${styleAttrs(slash, 'symbol')} pointer-events="none"/>`);
      }
      // Its bit count beside each slash, when shown, as small label text.
      const font = fontAttrs('label')
        .replace(/fill="[^"]+"/, `fill="${escapeSvg(resolveColor(netStyle?.color || DEFAULT_INK))}"`)
        .replace(/font-size="[^"]+"/, `font-size="${BUS_COUNT_SIZE}"`);
      for (const count of busCountLabels(net, marks)) {
        parts.push(`<text class="bus-count" x="${fmt(count.x)}" y="${fmt(count.y)}" text-anchor="middle" dominant-baseline="central" font-family="${TEXT_FONT_FAMILY}" ${font} stroke="none"${opacity} data-bus-count="${escapeSvg(`${net.id}|${count.key}`)}">${escapeSvg(count.text)}</text>`);
      }
    }
  }
  // The faint layers go under the ink they sit beneath.
  const inkLayer = (attrs) => (attrs.includes(FADE_INK) ? 0 : attrs.includes(DIM_INK) ? 1 : 2);
  for (const [attrs, ds] of [...ink].sort(([a], [b]) => inkLayer(a) - inkLayer(b))) {
    // One line where a lead runs on into its wire (ink-join.js): no overlap
    // for a viewer to paint twice.
    const width = Number(attrs.match(/stroke-width="([\d.]+)"/)?.[1]);
    const joinable = attrs.includes('stroke-linecap="square"') && attrs.includes('stroke-linejoin="miter"');
    parts.push(`<path class="wire-ink" d="${joinable ? joinInkPaths(ds, width, hops?.size ? (line) => wireD(line, hops) : undefined) : ds.join(' ')}" fill="none" ${attrs} pointer-events="none"/>`);
  }

  // A joined supply bar is drawn as one shape (below), so the slabs it covers
  // are left out: two coincident fills can double their anti-aliased edges.
  const bars = supplyBars(circuit).filter((bar) => !bar.refs.some(beatHiddenRef));
  const barred = new Set(bars.flatMap((bar) => bar.refs));
  // Top layer: components and their body/value graphics sit above wires.
  for (const c of comps) {
    const out = c.behindWires ? underWires : parts;
    const t = c.transform;
    const opacity = refOpacity(c.refdes);
    // A sized body (a block, a transfer function) draws its own outline and text.
    const sizedBody = c.bodySize;
    const textGraphics = sizedBody ? [] : defOf(c).graphics.filter((g) => g.kind === 'text');
    const bodyGraphics = [...weightedGraphics(defOf(c).graphics, compStyle(c)?.width).filter((g) => g.kind !== 'text'), ...waveformGraphics(c)];
    out.push(`<g transform="${transformToSvg(t)}"${opacity} data-ref="${escapeSvg(c.refdes)}" role="button" tabindex="0" aria-label="${escapeSvg(`Component ${c.refdes}, ${c.type}`)}"><g class="sym" data-ref="${escapeSvg(c.refdes)}">`);
    if (sizedBody) {
      const r = sizedBody;
      out.push(`<rect x="${fmt(-r.w / 2)}" y="${fmt(-r.h / 2)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="#fff" ${styleAttrs(compStyle(c), 'emph')}/>`);
    } else {
      const leadsInked = inkLeads(c);
      for (const g of bodyGraphics) {
        if (leadsInked && g.terminalLead) continue;
        if (barred.has(c.refdes) && g.fill === 'foreground') continue;
        out.push(graphicsToSvg(g, '', compStyle(c)));
      }
    }
    out.push('</g></g>');
    for (const g of textGraphics) out.push(opacity ? `<g${opacity}>${symbolTextSvg(g, t, compStyle(c)?.color || DEFAULT_INK)}</g>` : symbolTextSvg(g, t, compStyle(c)?.color || DEFAULT_INK));
    if (o.includeBBox) {
      const r = c.bboxWorld();
      out.push(`<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="none" stroke="#0a8" stroke-dasharray="4 4" stroke-width="1"/>`);
    }
  }
  parts.splice(underWiresAt, 0, ...underWires);

  // Joined supply bars: one continuous bar over each run of aligned same-rail
  // supplies, in the slab's own ink, so the row reads as one bar. It covers
  // the slabs themselves too, so no seam shows where they meet. Visual only.
  for (const bar of bars) {
    const from = circuit.components.get(bar.refs[0]);
    const ghost = bar.refs.some((ref) => ghostRefs.has(ref)) ? GHOST : '';
    const r = bar.rect;
    parts.push(`<rect class="supply-bar-join" x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${escapeSvg(resolveColor(compStyle(from)?.color || DEFAULT_INK))}" stroke="none" pointer-events="none"${ghost}/>`);
  }

  // Junction dots are placed by the routing algorithm as actual `solder`
  // components (Circuit#syncJunctionSolders); the renderer draws no lookalike
  // circle at net junctions.

  // Junction dots at multi-terminal net connection points (above the wires).
  if (o.junctions) {
    for (const net of circuit.nets.values()) {
      if (net.terminals.length < 3) continue;
      for (const { comp, term } of net.terminals) {
        const c = circuit.components.get(comp);
        if (!c || beatHiddenRef(comp)) continue;
        const p = c.terminalWorld(term);
        parts.push(`<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="3.5" fill="#292929"/>`);
      }
    }
  }

  // Terminal dots.
  if (o.terminals) {
    for (const c of comps) {
      for (const { x, y } of c.worldTerminals()) {
        parts.push(`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="3" fill="${DEFAULT_INK}"/>`);
      }
    }
  }

  const labelOwners = new Set(labels.map((label) => label.owner).filter(Boolean));
  // Top layer: components, instance labels, free labels, and net labels draw
  // above the middle wires. Component drawOrder only changes stacking within
  // this layer, so a pushed-back component remains above each wire.
  // Labels (drawn upright, never mirrored). Symbols with a dedicated instance
  for (const c of comps) {
    const def = c.def;
    const opacity = refTextOpacity(c.refdes);
    if (def.refPrefix && def.refPos && !def.labelOffset) {
      const p = applyTransform(c.transform, def.refPos.x, def.refPos.y);
      // Uniform component-id font (bold+italic, INSTANCE_FONT) across all symbols,
      // matching the dedicated instance labels used by transistors (for example nmos).
      parts.push(
        `<text x="${fmt(p.x)}" y="${fmt(p.y)}" text-anchor="${def.refPos.anchor || 'middle'}" font-family="${TEXT_FONT_FAMILY}" ${fontAttrs('instance')} stroke="none"${opacity}>${escapeSvg(c.refdes)}</text>`,
      );
    }
    const hasOwnedMarkerLabel = isReferenceMarker(c) && labelOwners.has(c.refdes);
    // A switch's value is its phase, which its owned label already shows; a
    // passive's or source's shows only as its value label (part-value.js).
    // A block's caption with $math$ is set as math, as a label is, in its body.
    if (c.type === 'block' && (isTexSource(String(c.value ?? '')) || hasInlineMath(String(c.value ?? '')))) {
      const math = `<g${opacity} pointer-events="none">${captionMathSvg(String(c.value), c.bboxWorld(), c.style?.color || DEFAULT_INK)}</g>`;
      if (Array.isArray(o.mathSink)) o.mathSink.push(math);
      else parts.push(math);
    } else if (def.textPos && c.value !== undefined && c.value !== '' && !hasOwnedMarkerLabel && !switchState(c) && !VALUE_TYPES.has(c.type)) {
      const p = applyTransform(c.transform, def.textPos.x, def.textPos.y);
      const valueText = def.textPos.font
        ? symbolTextSvg({ ...def.textPos, text: c.value }, c.transform, c.style?.color || '#333')
        : textEl(p.x, p.y, c.value, def.textPos.anchor, 12, '#333');
      parts.push(`<g${opacity}>${valueText}</g>`);
    }
    if (isReferenceMarker(c) && !def.textPos && c.value !== undefined && c.value !== '' && !hasOwnedMarkerLabel) {
      const marker = referenceMarkerInfo(c.type);
      const p = applyTransform(c.transform, marker.labelOffset.x, marker.labelOffset.y);
      parts.push(`<g${opacity}>${textEl(p.x, p.y, c.value, 'middle', 12, '#333')}</g>`);
    }
  }

  // Dedicated / instance label objects (instance identifiers are bold+italic and
  // larger than free-standing annotation labels). Text is aligned inside the
  // label's rendered box (left/center/right) and vertically centered.
  const barHidden = beat
    ? new Set(bars.flatMap((bar) => bar.refs.map((ref) => circuit.labelOf(ref)).filter(Boolean).slice(1).map((label) => label.id)))
    : hiddenSupplyBarLabels(circuit);
  for (const id of replacedNameLabels(circuit)) barHidden.add(id);
  for (const label of labels
    .filter((candidate) => !['box', 'arrow', 'line'].includes(candidate.kind) && !candidate.parent && !barHidden.has(candidate.id))
    .sort((a, b) => byDrawOrder(a, b, (x, y) => x.id.localeCompare(y.id)))) {
    if (label.id === o.editingLabel) continue;
    const opacity = ghostLabels.has(label.id) || (label.owner && ghostRefs.has(label.owner)) ? GHOST : labelOpacity(label.id);
    const t = label.textPos();
    const roleName = label.owner ? `Instance label ${label.text}` : label.netId ? `Net label ${label.text}` : `Annotation ${label.text}`;
    const labelVisual = label.math
      ? mathLabelSvg(label, '', labelInk(label.id))
      : labelTextEl(t.x, t.y, label.runs(), t.anchor, label.owner ? 'instance' : 'label', resolveColor(labelHighlight(label) || label.style?.color || DEFAULT_INK), label.style?.width, label.style);
    // A label that cannot be selected still carries its id, apart from the
    // one that selects, so the editor can measure its text.
    const group = label.selectable === false
      ? `<g${opacity} pointer-events="none" data-measure-label-id="${escapeSvg(label.id)}">${labelVisual}</g>`
      : `<g${opacity} data-label-id="${escapeSvg(label.id)}" role="button" tabindex="0" aria-label="${escapeSvg(roleName)}">${labelVisual}</g>`;
    // The editor keeps math labels in a layer of their own (o.mathSink), so a
    // redraw of everything else does not lay their MathML out again.
    if (label.math && Array.isArray(o.mathSink)) o.mathSink.push(group);
    else parts.push(group);
  }

  if (o.extras?.svg) parts.push(o.extras.svg);
  // The sketch (sketch.js), when asked for: above everything else.
  if (o.sketch) parts.push(sketchSvg(circuit.sketch));
  parts.push('</svg>');
  return o.themeInk ? themeInkSvg(parts.join('\n')) : parts.join('\n');
}

/**
 * Editor-only overlays rendered on top of svgString output.
 * opts.beatView: the beat on screen (beats.js resolveBeat), so glows trace the
 * switch positions it draws. opts.cursor {x,y}: grid cursor (small gray circle). opts.selection [refdes]:
 * halos around each selected component's bbox. opts.nets [net]: highlight
 * (select) net routes. opts.netMarkers [refdes]: reference markers and ports on
 * those nets, glowing like their wires. opts.netSolder [{x,y}]: solder halos
 * on those nets. (The marquee and zoom box are the editor's own: drawRubber.)
 * opts.centerGuides {x,y,w,h}: sky-blue dashed centerlines for the combined
 * selection bounds, with small edge ticks and a center marker.
 * opts.wireMode: show all component terminals. Each terminal has the color of its net.
 * opts.terminalSnapTarget {x,y}: Alt-held terminal snap target, emphasized
 * with an accent halo and ring.
 * opts.unroutedPins [{point}]: pins that the wire of their net does not reach.
 * opts.wirePreview {from:{x,y},to:{x,y}}: dashed routed preview line.
 */
// Editor overlay colors are semantic and theme-aware (style.css tokens):
// SELECT (the accent teal) = selection, focus, and previews of pending edits;
// WARN (amber) = needs attention, for example an unconnected pin when wiring;
// DANGER (red) = errors such as cross-net overlaps and focused check issues.
// Sky-blue center guides are measurement aids and deliberately separate from
// the accent teal used for selection and pending edits.
const SELECT = 'var(--accent, #0e7c7b)';

/** A part's signal directions (editor overlay): beside each pin with a
 *  signal role, outside the body, an arrowhead along the pin -- pointing
 *  out of an output, into an input. Empty for a part without signal roles. */
export function signalDirectionSvg(c) {
  return signalDirectionArrows(c.terminalDefs, c.transform);
}

/** The same for pins `terminals` under `transform` (a placement ghost's). */
function signalDirectionArrows(terminals, transform) {
  const heads = [];
  for (const terminal of terminals) {
    if (!terminal.signalRole || !terminal.dir) continue;
    const pin = applyTransform(transform, terminal.x, terminal.y);
    const ahead = applyTransform(transform, terminal.x + terminal.dir.x, terminal.y + terminal.dir.y);
    const d = { x: ahead.x - pin.x, y: ahead.y - pin.y };
    const out = terminal.signalRole === 'output';
    const [near, far] = [10, 34];
    const tip = out ? far : near;
    const base = out ? near : far;
    const at = (along, across) => ({ x: pin.x + d.x * along - d.y * across, y: pin.y + d.y * along + d.x * across });
    const points = [at(tip, 0), at(base, 10), at(base, -10)].map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' ');
    heads.push(`<polygon class="signal-direction signal-direction-${out ? 'output' : 'input'}" points="${points}" fill="${SELECT}" fill-opacity="${out ? 0.9 : 0.55}" stroke="none"/>`);
  }
  return heads.length ? `<g class="signal-directions" pointer-events="none">${heads.join('')}</g>` : '';
}
const WARN = 'var(--warn, #b45309)';
const DANGER = 'var(--danger, #c53030)';
const NEUTRAL = 'var(--svg-faint, #7a7d85)';
// Align to has its own ink and shapes (diamonds, edge bars) so its picks never
// read as a resize handle, an annotation vertex, or a terminal.
const ALIGN = 'var(--align, #c026d3)';

/** Align to: the selection's outline with its pickable points, the matching
 * features of the object under the pointer, and where the set can land. */
function alignToolSvg({ outline, source, hover, features, focus, preview, target }, unit) {
  const same = (a, b) => !!a && !!b && a.kind === b.kind && a.name === b.name && a.owner === b.owner;
  const rect = (r, attrs) => `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" ${attrs} vector-effect="non-scaling-stroke"/>`;
  const diamond = (p, solid) => {
    const r = 6 * unit;
    return `<path class="align-point${solid ? ' active' : ''}" d="M ${fmt(p.x)} ${fmt(p.y - r)} L ${fmt(p.x + r)} ${fmt(p.y)} L ${fmt(p.x)} ${fmt(p.y + r)} L ${fmt(p.x - r)} ${fmt(p.y)} Z" fill="${solid ? ALIGN : 'var(--paper, #fff)'}" stroke="${solid ? 'var(--paper, #fff)' : ALIGN}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  };
  const bar = (edge, width, opacity) => `<path class="align-edge" d="M ${fmt(edge.ends[0].x)} ${fmt(edge.ends[0].y)} L ${fmt(edge.ends[1].x)} ${fmt(edge.ends[1].y)}" stroke="${ALIGN}" stroke-width="${width}" stroke-opacity="${opacity}" stroke-linecap="square" vector-effect="non-scaling-stroke"/>`;
  const out = [`<g class="align-tool" pointer-events="none" fill="none">`];
  out.push(rect(outline, `class="align-outline" stroke="${ALIGN}" stroke-width="1.5" stroke-dasharray="2 4"`));
  if (focus) out.push(rect(focus, `class="align-focus" stroke="${ALIGN}" stroke-width="1" stroke-opacity="0.5" stroke-dasharray="2 4"`));
  if (preview) out.push(rect(preview, `class="align-preview" fill="${ALIGN}" fill-opacity="0.06" stroke="${ALIGN}" stroke-width="2" stroke-dasharray="7 5"`));
  if (source && target) {
    const from = source.kind === 'point' ? source : { x: (source.ends[0].x + source.ends[1].x) / 2, y: (source.ends[0].y + source.ends[1].y) / 2 };
    const to = target.kind === 'point' ? target : { x: (target.ends[0].x + target.ends[1].x) / 2, y: (target.ends[0].y + target.ends[1].y) / 2 };
    out.push(`<path class="align-link" d="M ${fmt(from.x)} ${fmt(from.y)} L ${fmt(to.x)} ${fmt(to.y)}" stroke="${ALIGN}" stroke-width="1.5" stroke-dasharray="7 5" vector-effect="non-scaling-stroke"/>`);
  }
  for (const edge of [source, hover].filter((feature) => feature?.kind === 'edge')) out.push(bar(edge, 6, 0.55));
  for (const feature of features.filter((feature) => feature.kind === 'edge' && !same(feature, hover))) out.push(bar(feature, 3, 0.35));
  for (const feature of features.filter((feature) => feature.kind === 'point')) {
    out.push(diamond(feature, same(feature, source) || same(feature, hover)));
  }
  for (const feature of [source, hover].filter((feature) => feature?.kind === 'point' && !features.some((f) => same(f, feature)))) out.push(diamond(feature, true));
  out.push('</g>');
  return out.join('');
}

export function editorOverlay(circuit, opts = {}) {
  // What lights a wire follows its hops. They are found when a wire is lit.
  let hopsFound = null;
  const litD = (points) => wireD(points, (opts.wireHops ?? drawingPreferences.wireHops) ? (hopsFound ||= drawingHops(circuit)) : null);
  const parts = [];
  // A framed beat: what its figure shows. The padding is that of an export.
  const beatFrame = opts.beatView?.frame;
  if (beatFrame) {
    parts.push(`<rect class="beat-frame" x="${fmt(beatFrame.x - GRID)}" y="${fmt(beatFrame.y - GRID)}" width="${fmt(beatFrame.w + 2 * GRID)}" height="${fmt(beatFrame.h + 2 * GRID)}" fill="none" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
  }
  if (opts.cursor && opts.cursorCrosshair) {
    const { x, y } = opts.cursor;
    const { x: vx, y: vy, w, h } = opts.cursorCrosshair;
    parts.push(`<path class="editor-cursor-crosshair" d="M ${fmt(vx)} ${fmt(y)} L ${fmt(vx + w)} ${fmt(y)} M ${fmt(x)} ${fmt(vy)} L ${fmt(x)} ${fmt(vy + h)}" fill="none"/>`);
  }
  const dangerHalo = (r) =>
    `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="${DANGER}" fill-opacity="0.1" stroke="${DANGER}" stroke-width="2" vector-effect="non-scaling-stroke" rx="3"/>`;

  // A selected part glows along its own linework (styled by the editor as a
  // wide translucent accent stroke) inside a light, unfilled outline, so the
  // symbol itself stays legible instead of sitting under a tinted box.
  for (const ref of opts.selection || []) {
    const c = circuit.components.get(ref);
    if (!c) continue;
    // The outline is the part's grid box itself, so abutting parts' outlines
    // share an edge instead of overlapping.
    const r = c.bboxWorld();
    parts.push(`<g class="selection-glow" pointer-events="none">${componentShapeSvg(c, opts.beatView?.defOf(c))}</g>`);
    parts.push(`<rect class="selection-outline" x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="none" stroke="${SELECT}" stroke-width="1.5" stroke-opacity="0.6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
  }

  // Which way a signal-flow part's signals go, when it is hovered or
  // selected: an arrow out of each output pin and into each input pin.
  for (const ref of opts.signalDirections || []) {
    const c = circuit.components.get(ref);
    if (c) parts.push(signalDirectionSvg(c));
  }

  // A copied net label on its way to a wire: its name, just above the point
  // it can attach to, faint until the cursor is on a wire it can name.
  if (opts.netLabelPaste) {
    const { text, x, y, onWire } = opts.netLabelPaste;
    parts.push(`<g class="net-label-paste-preview" opacity="${onWire ? 0.8 : 0.35}" pointer-events="none">${labelTextEl(x, y - 16, parseLabelRuns(text), 'middle', 'label', 'var(--accent)')}</g>`);
  }

  for (const r of opts.layoutPreviewRects || []) {
    parts.push(`<rect class="layout-preview" x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="var(--accent)" fill-opacity="0.06" stroke="var(--accent)" stroke-width="2" stroke-dasharray="7 5" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
  }

  // Equation to schematic highlight: the devices one hovered or locked
  // sub-expression of a derived equation was built from. Their own geometry is
  // retraced and restyled by CSS, the way commit feedback traces a committed
  // shape. Interaction only — the overlay never reaches an export.
  for (const ref of opts.emphasis || []) {
    const c = circuit.components.get(ref);
    if (c) parts.push(`<g class="equation-emphasis">${componentShapeSvg(c)}</g>`);
  }

  // Resizable schematic blocks and box annotations share one eight-handle
  // affordance: the handles resize, the rest of the outline moves. Handles
  // live in the interaction overlay, so they never become selectable circuit
  // geometry or affect bounds/routing. They are appended last so no later
  // overlay (a selection outline, a net glow) can cover and steal a press.
  const handleParts = [];
  // Handles keep a constant on-screen size (`handleScale` is world units per
  // screen pixel): a 14 px mark inside a 28 px grab area. Zoomed out, a box
  // can be smaller on screen than its handles; they then shrink with it (to
  // a quarter of its shorter side), and below 80 px only the corners remain,
  // so a press on the body still selects and moves it.
  const unit = Number.isFinite(opts.handleScale) && opts.handleScale > 0 ? opts.handleScale : 1;
  const resizeHandles = (kind, id, name, r) => {
    const side = Math.min(r.w, r.h) / unit;
    const fit = Math.min(1, side / (4 * 28));
    const corners = [['nw', r.x, r.y], ['ne', r.x + r.w, r.y], ['se', r.x + r.w, r.y + r.h], ['sw', r.x, r.y + r.h]];
    const edges = [['n', r.x + r.w / 2, r.y], ['e', r.x + r.w, r.y + r.h / 2], ['s', r.x + r.w / 2, r.y + r.h], ['w', r.x, r.y + r.h / 2]];
    const handles = side < 80 ? corners : [...corners, ...edges];
    const square = (x, y, px) => `x="${fmt(x - px * fit * unit / 2)}" y="${fmt(y - px * fit * unit / 2)}" width="${fmt(px * fit * unit)}" height="${fmt(px * fit * unit)}"`;
    return `<g class="resize-handles" data-resize-kind="${kind}" data-resize-id="${escapeSvg(id)}">${handles.map(([handle, x, y]) => `<g data-resize-handle="${handle}" role="button" tabindex="0" aria-label="Resize ${escapeSvg(name)} ${handle}"><rect ${square(x, y, 28)} fill="transparent"/><rect ${square(x, y, 14)} rx="${fmt(2 * unit)}" fill="var(--accent, #4f9cf9)" stroke="var(--paper, #fff)" stroke-width="2" vector-effect="non-scaling-stroke"/></g>`).join('')}</g>`;
  };
  for (const ref of opts.resizeBlocks || []) {
    const c = circuit.components.get(ref);
    if (c?.type === 'block' || c?.type === 'chopper') handleParts.push(resizeHandles('component', c.refdes, c.refdes, c.bboxWorld()));
  }
  for (const id of opts.resizeBoxes || []) {
    const label = circuit.labels.get(id);
    if (label?.kind === 'box') handleParts.push(resizeHandles('annotation', label.id, 'box', label.bbox()));
  }

  // Selection centerlines are deliberately sky blue and dashed so they read
  // as measurement guides rather than cursor crosshairs or circuit geometry.
  // Keep each guide outside the selected bounds: one grid cell of guide at
  // each edge is enough to expose the center without crossing the artwork.
  if (opts.centerGuides) {
    const r = opts.centerGuides;
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const pad = GRID;
    const tick = 10;
    const color = '#0ea5e9';
    parts.push(`<g class="selection-center-guides" pointer-events="none" opacity="0.9">` +
      `<path d="M ${fmt(cx)} ${fmt(r.y - pad)} L ${fmt(cx)} ${fmt(r.y)} M ${fmt(cx)} ${fmt(r.y + r.h)} L ${fmt(cx)} ${fmt(r.y + r.h + pad)} M ${fmt(r.x - pad)} ${fmt(cy)} L ${fmt(r.x)} ${fmt(cy)} M ${fmt(r.x + r.w)} ${fmt(cy)} L ${fmt(r.x + r.w + pad)} ${fmt(cy)}" fill="none" stroke="${color}" stroke-width="2" stroke-dasharray="9 6"/>` +
      `<path d="M ${fmt(r.x)} ${fmt(cy - tick)} L ${fmt(r.x)} ${fmt(cy + tick)} M ${fmt(r.x + r.w)} ${fmt(cy - tick)} L ${fmt(r.x + r.w)} ${fmt(cy + tick)} M ${fmt(cx - tick)} ${fmt(r.y)} L ${fmt(cx + tick)} ${fmt(r.y)} M ${fmt(cx - tick)} ${fmt(r.y + r.h)} L ${fmt(cx + tick)} ${fmt(r.y + r.h)}" fill="none" stroke="${color}" stroke-width="3"/>` +
      `<rect x="${fmt(cx - 4)}" y="${fmt(cy - 4)}" width="8" height="8" fill="#fff" stroke="${color}" stroke-width="2" transform="rotate(45 ${fmt(cx)} ${fmt(cy)})"/>` +
      `</g>`);
  }

  // Tutorial targets: where the current step suggests placing a part. A
  // dashed outline of the symbol's box with its name, never a real object.
  for (const target of opts.tutorialTargets || []) {
    const r = target.rect;
    parts.push(`<g class="tutorial-target" pointer-events="none">`
      + `<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" rx="8" fill="#16a34a" fill-opacity="0.06" stroke="#16a34a" stroke-width="2" stroke-dasharray="8 6" vector-effect="non-scaling-stroke"/>`
      + `<text x="${fmt(r.x + r.w / 2)}" y="${fmt(r.y - 12)}" text-anchor="middle" fill="#16a34a" font-size="22" font-family="${UI_FONT_FAMILY}">${escapeSvg(target.caption)}</text>`
      + '</g>');
  }

  // Page guide: the two column edges an export will be padded to, so the
  // figure's text lands at the template's size at 100% width. Drawn across the
  // whole view, quietly; it turns red when the drawing is already wider.
  if (opts.pageGuide?.frame && opts.pageGuide.view) {
    const { frame, view: v, caption } = opts.pageGuide;
    const ink = frame.fits ? '#6b7a90' : '#dc2626';
    const left = frame.x;
    const right = frame.x + frame.width;
    const top = v.y;
    const bottom = v.y + v.h;
    const trim = frame.trimCells !== undefined ? Math.round(frame.trimCells * 10) / 10 : 0;
    const note = frame.fits ? caption : `${caption} · ${trim} cells too wide on each side: the text is then ${frame.textPt.toFixed(1)} pt`;
    const size = Math.max(10, v.w / 110);
    // Too wide: shade what falls outside the column and draw the column's own
    // edges above and below the figure, so the trim is visible at a glance.
    if (!frame.fits && frame.target) {
      const inner = [frame.target.x, frame.target.x + frame.target.width];
      const strips = [[left, inner[0]], [inner[1], right]];
      const above = Number.isFinite(frame.top) ? frame.top : top;
      const below = Number.isFinite(frame.bottom) ? frame.bottom : bottom;
      const edges = inner.map((x) => (above > top ? `M ${fmt(x)} ${fmt(top)} V ${fmt(above)} ` : '')
        + (below < bottom ? `M ${fmt(x)} ${fmt(below)} V ${fmt(bottom)}` : '')).join(' ').trim();
      parts.push(`<g class="page-guide-overflow" pointer-events="none">`
        + strips.map(([a, b]) => `<rect x="${fmt(a)}" y="${fmt(top)}" width="${fmt(b - a)}" height="${fmt(bottom - top)}" fill="#dc2626" fill-opacity="0.07"/>`).join('')
        + (edges ? `<path class="page-guide-target" d="${edges}" fill="none" stroke="#6b7a90" stroke-width="1.5" stroke-dasharray="10 6" stroke-opacity="0.9" vector-effect="non-scaling-stroke"/>` : '')
        + strips.map(([a, b]) => `<text x="${fmt((a + b) / 2)}" y="${fmt(Math.max(top + size * 3.4, above - size * 0.8))}" text-anchor="middle" fill="#dc2626" font-size="${fmt(size)}" font-family="${UI_FONT_FAMILY}">−${trim} cells</text>`).join('')
        + '</g>');
    }
    parts.push(`<g class="page-guide" pointer-events="none">`
      + `<path d="M ${fmt(left)} ${fmt(top)} V ${fmt(bottom)} M ${fmt(right)} ${fmt(top)} V ${fmt(bottom)}" fill="none" stroke="${ink}" stroke-width="1.5" stroke-dasharray="10 6" stroke-opacity="0.75" vector-effect="non-scaling-stroke"/>`
      + `<text x="${fmt(Math.max(left, v.x) + size * 0.6)}" y="${fmt(top + size * 1.8)}" fill="${ink}" fill-opacity="0.85" font-size="${fmt(size)}" font-family="${UI_FONT_FAMILY}">${escapeSvg(note)}</text>`
      + '</g>');
  }

  // Placement guides: the spacing and alignment relationships the object being
  // placed or moved already stands in. Sky blue, like the selection
  // centerlines, because both are measurement aids rather than circuit or
  // selection state. Each measurement is drawn between the two anchors it
  // measures, with a leader from each anchor to the dimension line, so what
  // is being compared is never in doubt; two equal intervals carry the same
  // number side by side. Only the blue anchor/alignment family is rendered.
  // A guide's `weight` fades a suggestion that is still far from its target,
  // so the relationship about to be reached is the one that reads.
  if (opts.placementGuide?.guides?.length) {
    const { moving, guides } = opts.placementGuide;
    const ANCHOR_INK = '#0ea5e9';
    const FAR_ALIGN = 16 * GRID;
    const tick = 9;
    const dot = (p, solid, ink) => `<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="4.5" fill="${p.moving && !p.synthetic && solid ? ink : 'var(--paper, #fff)'}" stroke="${ink}" stroke-width="2"/>`;
    parts.push(`<g class="placement-guides" pointer-events="none" fill="none" stroke-width="2" vector-effect="non-scaling-stroke">`);
    for (const guide of guides) {
      const weight = guide.weight ?? 1;
      if (weight < 1) parts.push(`<g class="placement-guide-faded" opacity="${weight}">`);
      const close = () => { if (weight < 1) parts.push('</g>'); };
      const color = ANCHOR_INK;
      const axis = guide.axis;
      const along = axis === 'x' ? 'y' : 'x';
      const pt = (p, a) => (a === 'x' ? p.x : p.y);
      // One shared dash rhythm for each "not yet real" stroke (a suggestion,
      // an alignment reference, a target crossing) keeps the state signal to a
      // single visual cue instead of several competing rhythms.
      const SUGGESTION_DASH = '7 5';
      if (guide.kind === 'align') {
        const stops = guide.points.map((p) => pt(p, along)).sort((a, b) => a - b);
        const line = (a, b) => axis === 'y'
          ? `M ${fmt(a)} ${fmt(guide.value)} H ${fmt(b)}`
          : `M ${fmt(guide.value)} ${fmt(a)} V ${fmt(b)}`;
        // A far alignment keeps its full line, but only the stretch beside each
        // anchor is at strength; the long middle crosses unrelated parts and
        // stays a hairline.
        const near = [];
        const far = [];
        for (let i = 0; i + 1 < stops.length; i += 1) {
          const [a, b] = [stops[i], stops[i + 1]];
          if (b - a > FAR_ALIGN) {
            near.push(line(a, a + 2 * GRID), line(b - 2 * GRID, b));
            far.push(line(a + 2 * GRID, b - 2 * GRID));
          } else near.push(line(a, b));
        }
        near.push(line(stops[0] - GRID / 2, stops[0]), line(stops.at(-1), stops.at(-1) + GRID / 2));
        parts.push(`<path d="${near.join(' ')}" stroke="${color}" stroke-dasharray="${SUGGESTION_DASH}" stroke-opacity="0.85"/>`);
        if (far.length) parts.push(`<path class="placement-align-far" d="${far.join(' ')}" stroke="${color}" stroke-dasharray="${SUGGESTION_DASH}" stroke-opacity="0.3" stroke-width="1.25"/>`);
        parts.push(guide.points.map((p) => dot(p, true, color)).join(''));
        close();
        continue;
      }
      // One dimension line clear of each anchor and of the moving symbol. A
      // guide still being offered is drawn dashed, and its own point stands on
      // the target rather than on the object, so the two intervals stay the
      // ones being labeled. Direct one-peer distances use the opposite lane
      // from target/even-spacing rulers, keeping both useful readings legible.
      // Everything that only connects an anchor back to that line (leaders,
      // the halfway reference) stays a quiet solid hairline, so dashing reads
      // as one thing: not landed yet.
      const pending = !guide.exact;
      const dash = pending ? ` stroke-dasharray="${SUGGESTION_DASH}"` : '';
      const bboxEdge = axis === 'x' ? moving.bbox.y : moving.bbox.x;
      const bboxFarEdge = axis === 'x' ? moving.bbox.y + moving.bbox.h : moving.bbox.x + moving.bbox.w;
      const pointEdges = guide.points.map((p) => pt(p, along));
      const base = guide.direct
        ? Math.max(bboxFarEdge, ...pointEdges) + GRID
        : Math.min(bboxEdge, ...pointEdges) - GRID;
      if (pending) {
        // Where to land: the target column or row, across the moving symbol.
        const lo = Math.min(bboxEdge, ...guide.points.map((p) => pt(p, along)));
        const hi = Math.max(axis === 'x' ? moving.bbox.y + moving.bbox.h : moving.bbox.x + moving.bbox.w,
          ...guide.points.map((p) => pt(p, along)));
        parts.push(`<path d="${axis === 'x'
          ? `M ${fmt(guide.target)} ${fmt(lo - GRID / 2)} V ${fmt(hi + GRID / 2)}`
          : `M ${fmt(lo - GRID / 2)} ${fmt(guide.target)} H ${fmt(hi + GRID / 2)}`}" stroke="${color}" stroke-dasharray="${SUGGESTION_DASH}" stroke-opacity="0.55"/>`);
      }
      const leader = (p) => (axis === 'x'
        ? `M ${fmt(p.x)} ${fmt(p.y)} V ${fmt(base)}`
        : `M ${fmt(p.x)} ${fmt(p.y)} H ${fmt(base)}`);
      parts.push(`<path d="${guide.points.map(leader).join(' ')}" stroke="${color}" stroke-opacity="0.3" stroke-width="1.25"/>`);
      const span = (a, b) => (axis === 'x'
        ? `M ${fmt(a.x)} ${fmt(base)} H ${fmt(b.x)} M ${fmt(a.x)} ${fmt(base - tick)} V ${fmt(base + tick)} M ${fmt(b.x)} ${fmt(base - tick)} V ${fmt(base + tick)}`
        : `M ${fmt(base)} ${fmt(a.y)} V ${fmt(b.y)} M ${fmt(base - tick)} ${fmt(a.y)} H ${fmt(base + tick)} M ${fmt(base - tick)} ${fmt(b.y)} H ${fmt(base + tick)}`);
      const label = (a, b) => (axis === 'x'
        ? `<text x="${fmt((a.x + b.x) / 2)}" y="${fmt(base - GRID / 3)}" fill="${color}" stroke="none" text-anchor="middle" font-size="24" font-family="${UI_FONT_FAMILY}">${guide.cells} cells</text>`
        : `<text x="${fmt(base - GRID / 3)}" y="${fmt((a.y + b.y) / 2 + 8)}" fill="${color}" stroke="none" text-anchor="end" font-size="24" font-family="${UI_FONT_FAMILY}">${guide.cells} cells</text>`);
      for (let i = 0; i + 1 < guide.points.length; i += 1) {
        const a = guide.points[i];
        const b = guide.points[i + 1];
        parts.push(`<path d="${span(a, b)}" stroke="${color}"${dash}/>`);
        parts.push(label(a, b));
      }
      if (guide.halfway) {
        const { from, at, cells } = guide.halfway;
        const halfBase = base + tick + 8;
        const reference = axis === 'x'
          ? `M ${fmt(at.x)} ${fmt(at.y)} V ${fmt(base)} M ${fmt(from.x)} ${fmt(halfBase)} H ${fmt(at.x)}`
          : `M ${fmt(at.x)} ${fmt(at.y)} H ${fmt(base)} M ${fmt(halfBase)} ${fmt(from.y)} V ${fmt(at.y)}`;
        const text = axis === 'x'
          ? `<text x="${fmt((from.x + at.x) / 2)}" y="${fmt(halfBase + 20)}" fill="${color}" stroke="none" text-anchor="middle" font-size="20" font-family="${UI_FONT_FAMILY}">${cells} cells</text>`
          : `<text x="${fmt(halfBase + 20)}" y="${fmt((from.y + at.y) / 2 + 7)}" fill="${color}" stroke="none" text-anchor="start" font-size="20" font-family="${UI_FONT_FAMILY}">${cells} cells</text>`;
        parts.push(`<g class="placement-halfway-reference" stroke="${color}" stroke-opacity="0.4" stroke-width="1.25"><path d="${reference}"/></g>${text}`);
      }
      parts.push(guide.points.map((p) => dot(p, guide.exact, color)).join(''));
      close();
    }
    parts.push('</g>');
  }

  // A marquee/visual selection is only a preview until its gesture commits.
  // Keep it visually distinct and never touch the editor's real selection.
  if (opts.previewSelection) {
    for (const ref of opts.previewSelection.refs || []) {
      const c = circuit.components.get(ref);
      if (c) {
        const r = c.bboxWorld();
        parts.push(`<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="none" stroke="${SELECT}" stroke-width="2" stroke-dasharray="5 3" rx="3" opacity="0.9"/>`);
      }
    }
    for (const id of opts.previewSelection.labels || []) {
      const label = circuit.labels.get(id);
      if (!label) continue;
      const r = label.bbox();
      parts.push(`<rect x="${fmt(r.x)}" y="${fmt(r.y)}" width="${fmt(r.w)}" height="${fmt(r.h)}" fill="none" stroke="${SELECT}" stroke-width="2" stroke-dasharray="5 3" rx="2" opacity="0.9"/>`);
    }
    for (const id of opts.previewSelection.nets || []) {
      const net = circuit.nets.get(id);
      if (!net) continue;
      for (const pts of net.paths()) {
        if (!pts || pts.length < 2) continue;
        const d = litD(pts);
        parts.push(`<path d="${d}" fill="none" stroke="${SELECT}" stroke-width="7" opacity="0.32" stroke-dasharray="8 5" stroke-linecap="round"/>`);
      }
    }
    for (const { a, b } of opts.previewWireSegments || []) {
      parts.push(`<path d="${litD([a, b])}" fill="none" stroke="${SELECT}" stroke-width="8" opacity="0.55" stroke-dasharray="8 5" stroke-linecap="round"/>`);
    }
  }

  // Solder dots on a highlighted net get a halo so wire junctions stand out.
  if (opts.netSolder && opts.netSolder.length) {
    for (const p of opts.netSolder) {
      parts.push(`<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="13" fill="none" stroke="${SELECT}" stroke-width="2" opacity="0.7"/>`);
      parts.push(`<circle cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="3.5" fill="${SELECT}"/>`);
    }
  }

  // Arrow and line vertices are drag points: solid when the annotation is
  // selected, hollow when the pointer rests on an unselected one.
  // A bent one's middle point is its bend. It is drawn as the bend handle.
  const vertexHandles = (label, solid) => label.points.map((p, i) => (label.isBent?.() && i === 1 ? '' : `<circle class="annotation-vertex-handle" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${fmt(5 * unit)}" fill="${solid ? SELECT : 'var(--paper, #fff)'}" stroke="${solid ? 'var(--paper, #fff)' : SELECT}" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`)).join('');
  // A selected straight two-point arrow or line, or a bent one, has a
  // square bend handle at its middle: hollow when straight, solid bent.
  const bendHandle = (label) => {
    const p = label.bendHandle?.();
    if (!p) return '';
    const s = 5 * unit;
    const bent = label.isBent();
    return `<rect class="annotation-bend-handle" x="${fmt(p.x - s)}" y="${fmt(p.y - s)}" width="${fmt(2 * s)}" height="${fmt(2 * s)}" fill="${bent ? SELECT : 'var(--paper, #fff)'}" stroke="${bent ? 'var(--paper, #fff)' : SELECT}" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
  };
  const hoverAnnotation = opts.hoverAnnotation && !(opts.selLabels || []).includes(opts.hoverAnnotation)
    ? circuit.labels.get(opts.hoverAnnotation) : null;
  if (hoverAnnotation?.points) parts.push(vertexHandles(hoverAnnotation, false));

  if (opts.selLabels && opts.selLabels.length) {
    for (const id of opts.selLabels) {
      const label = circuit.labels.get(id);
      if (!label) continue;
      const b = label.bbox();
      const a = label.anchorWorld();
      parts.push(`<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.w)}" height="${fmt(b.h)}" fill="none" stroke="${SELECT}" stroke-width="2" rx="2"/>`);
      // Align to draws its own picks; vertex drag points can compete.
      if (label.points && !opts.alignTool) {
        parts.push(vertexHandles(label, true));
        parts.push(bendHandle(label));
        // Picked vertices (for a group drag or Delete) wear a ring.
        const picked = opts.selectedVertices?.[label.id] || [];
        for (const index of picked) {
          const p = label.points[index];
          if (p) parts.push(`<circle class="annotation-vertex-picked" cx="${fmt(p.x)}" cy="${fmt(p.y)}" r="${fmt(10 * unit)}" fill="none" stroke="${SELECT}" stroke-width="2" vector-effect="non-scaling-stroke" pointer-events="none"/>`);
        }
      }
      else if (label.kind !== 'box') parts.push(`<circle cx="${fmt(a.x)}" cy="${fmt(a.y)}" r="3.5" fill="${SELECT}"/>`);
    }
  } else if (opts.selLabel) {
    const label = circuit.labels.get(opts.selLabel);
    if (label) {
      const b = label.bbox();
      const a = label.anchorWorld();
      parts.push(`<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.w)}" height="${fmt(b.h)}" fill="none" stroke="${SELECT}" stroke-width="2" rx="2"/>`);
      parts.push(`<circle cx="${fmt(a.x)}" cy="${fmt(a.y)}" r="3.5" fill="${SELECT}"/>`);
    }
  }

  // Reference markers and ports on a highlighted net glow along their own
  // linework, in the net highlight's color.
  for (const ref of new Set(opts.netMarkers || [])) {
    const c = circuit.components.get(ref);
    if (c) parts.push(`<g class="selection-glow net-marker-glow" pointer-events="none">${componentShapeSvg(c, opts.beatView?.defOf(c))}</g>`);
  }

  for (const net of opts.nets || []) {
    const paths = net && typeof net.paths === 'function' ? net.paths() : [net];
    for (const pts of paths) {
      if (!pts || pts.length < 2) continue;
      const d = litD(pts);
      parts.push(`<path d="${d}" fill="none" stroke="${SELECT}" stroke-width="16" opacity="0.5" stroke-linecap="round" stroke-linejoin="round"/>`);
      parts.push(`<path d="${d}" fill="none" stroke="${SELECT}" stroke-width="2.4"/>`);
    }
  }

  // Design-check focus: the objects behind the selected issue, in the error color.
  if (opts.diagnostic) {
    for (const ref of opts.diagnostic.components || []) {
      const c = circuit.components.get(ref);
      if (c) parts.push(dangerHalo(c.bboxWorld()));
    }
    for (const id of opts.diagnostic.labels || []) {
      const label = circuit.labels.get(id);
      if (label) parts.push(dangerHalo(label.bbox()));
    }
    for (const id of opts.diagnostic.nets || []) {
      const net = circuit.nets.get(id);
      for (const pts of net?.paths?.() || []) {
        if (!pts || pts.length < 2) continue;
        const d = litD(pts);
        parts.push(`<path d="${d}" fill="none" stroke="${DANGER}" stroke-width="12" opacity="0.3" stroke-linecap="round" stroke-linejoin="round"/>`);
        parts.push(`<path d="${d}" fill="none" stroke="${DANGER}" stroke-width="2.4"/>`);
      }
    }
  }

  // Cross-net collinear overlaps (a wire dragged on top of another net's wire).
  if (opts.warnOverlaps && opts.warnOverlaps.length) {
    for (const o of opts.warnOverlaps) {
      parts.push(`<line x1="${fmt(o.x0)}" y1="${fmt(o.y0)}" x2="${fmt(o.x1)}" y2="${fmt(o.y1)}" stroke="${DANGER}" stroke-width="9" opacity="0.55" stroke-linecap="round"/>`);
    }
  }

  // A pin on a net whose wire does not reach it.
  for (const { point } of opts.unroutedPins || []) {
    parts.push(`<circle class="unrouted-pin" cx="${fmt(point.x)}" cy="${fmt(point.y)}" r="16" fill="${DANGER}" fill-opacity="0.12" stroke="${DANGER}" stroke-width="3" stroke-dasharray="6 4"/>`);
  }

  if (opts.wireSegments && opts.wireSegments.length) {
    for (const { a, b } of opts.wireSegments) {
      parts.push(`<path d="${litD([a, b])}" fill="none" stroke="${SELECT}" stroke-width="9" opacity="0.6" stroke-linecap="round"/>`);
    }
  }

  if (opts.fixedDrag) {
    const { x, y, junction } = opts.fixedDrag;
    parts.push(`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${junction ? 14 : 10}" fill="none" stroke="${SELECT}" stroke-width="2.5" stroke-dasharray="4 3"/>`);
  }

  if (opts.wireMode) {
    const src = opts.wireSource;
    const snapTarget = opts.terminalSnapTarget;
    const terminalRadius = 8;
    const sourceRadius = 8.5;
    if (snapTarget && Number.isFinite(snapTarget.x) && Number.isFinite(snapTarget.y)) {
      parts.push(`<circle class="wire-snap-target" cx="${fmt(snapTarget.x)}" cy="${fmt(snapTarget.y)}" r="15" fill="${SELECT}" fill-opacity="0.16"/>`);
      parts.push(`<circle class="wire-snap-target" cx="${fmt(snapTarget.x)}" cy="${fmt(snapTarget.y)}" r="12" fill="none" stroke="${SELECT}" stroke-width="3" stroke-dasharray="5 3"/>`);
    }
    for (const comp of circuit.components.values()) {
      for (const terminal of comp.worldTerminals()) {
        const connected = circuit.netOfTerminal({ comp: comp.refdes, term: terminal.name });
        const isSource = src && src.refdes === comp.refdes && src.term === terminal.name;
        // Connected pins are quiet; open pins still need a wire (attention).
        const color = connected ? NEUTRAL : WARN;
        if (isSource) {
          parts.push(`<circle cx="${fmt(terminal.x)}" cy="${fmt(terminal.y)}" r="12.5" fill="${SELECT}" opacity="0.18"/>`);
          parts.push(`<circle cx="${fmt(terminal.x)}" cy="${fmt(terminal.y)}" r="${sourceRadius}" fill="${SELECT}" stroke="var(--paper, #fff)" stroke-width="2"/>`);
        } else {
          parts.push(`<circle cx="${fmt(terminal.x)}" cy="${fmt(terminal.y)}" r="${terminalRadius}" fill="var(--paper, #fff)" stroke="${color}" stroke-width="2.5"/>`);
        }
      }
    }
  }

  // The draft wire follows the cursor until it is committed.
  for (const preview of [opts.wirePreview].filter(Boolean)) {
    const from = preview.from;
    const pts = preview.pts || autoRoute([{ x: from.x, y: from.y }, { x: preview.to.x, y: preview.to.y }]);
    if (pts && pts.length >= 2) {
      const d = pts.map((p, i) => (i === 0 ? `M ${pt(p.x, p.y)}` : `L ${pt(p.x, p.y)}`)).join(' ');
      // Drawn as the wire it will become: full wire weight in the accent,
      // translucent until the commit flash settles it into ink.
      parts.push(`<path class="wire-draft" d="${d}" fill="none" stroke="${SELECT}" stroke-width="6" stroke-opacity="0.55" stroke-linecap="square" stroke-linejoin="miter"/>`);
    }
    parts.push(`<circle cx="${fmt(from.x)}" cy="${fmt(from.y)}" r="5.5" fill="${SELECT}"/>`);
  }
  if (opts.annotationPreview) {
    const { kind, a, b, points } = opts.annotationPreview;
    const attrs = `stroke="${SELECT}" stroke-width="6" stroke-dasharray="10 7" fill="none" stroke-linecap="round" stroke-linejoin="round"`;
    if (kind === 'line') {
      const d = points.map((point, i) => `${i ? 'L' : 'M'} ${pt(point.x, point.y)}`).join(' ');
      parts.push(`<path d="${d}" ${attrs}/>`);
    } else if (kind === 'box') {
      const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
      const w = Math.abs(b.x - a.x); const h = Math.abs(b.y - a.y);
      parts.push(opts.annotationPreview.shape === 'circle'
        ? `<ellipse cx="${fmt(x + w / 2)}" cy="${fmt(y + h / 2)}" rx="${fmt(w / 2)}" ry="${fmt(h / 2)}" ${attrs}/>`
        : `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" ${attrs}/>`);
    } else {
      const route = points?.length ? points : [a, b];
      const geometry = polylineArrowheads(route, 'end');
      parts.push(`<path d="${polylineD(geometry.shaftPoints)}" ${attrs}/>${arrowheadsSvg(geometry.heads, SELECT, ' opacity=".8"')}`);
    }
  }

  if (opts.cursor) {
    const { x, y } = opts.cursor;
    const color = opts.wireMode ? SELECT : '#7a7d85';
    const radius = opts.wireMode ? 8 : 4;
    parts.push(`<circle cx="${fmt(x)}" cy="${fmt(y)}" r="${radius}" fill="none" stroke="${color}" stroke-width="${opts.wireMode ? 2 : 1.5}"/>`);
    if (opts.wireMode && !opts.wirePreview) {
      parts.push(`<path d="M ${fmt(x - 14)} ${fmt(y)} L ${fmt(x + 14)} ${fmt(y)} M ${fmt(x)} ${fmt(y - 14)} L ${fmt(x)} ${fmt(y + 14)}" fill="none" stroke="${color}" stroke-width="1.5" stroke-dasharray="3 2"/>`);
    }
  }

  // Symmetric placement: the axis a mirrored pair is being placed about. A
  // construction line. It is drawn in the measurement sky blue and is never geometry.
  if (opts.symmetryAxis?.operation && opts.ghost?.def) {
    const { operation, pin } = opts.symmetryAxis;
    const g = opts.ghost;
    // Long enough to read as an axis through whatever is being mirrored.
    const b = transformRect({ x: g.x, y: g.y, rotation: g.rotation, mirrorX: g.mirrorX, mirrorY: g.mirrorY }, g.def.bbox);
    const reach = operation === 'mirrorX'
      ? Math.max(Math.abs(b.y - pin.y), Math.abs(b.y + b.h - pin.y)) + GRID
      : Math.max(Math.abs(b.x - pin.x), Math.abs(b.x + b.w - pin.x)) + GRID;
    const d = operation === 'mirrorX'
      ? `M ${fmt(pin.x)} ${fmt(pin.y - reach)} V ${fmt(pin.y + reach)}`
      : `M ${fmt(pin.x - reach)} ${fmt(pin.y)} H ${fmt(pin.x + reach)}`;
    parts.push(`<g class="symmetry-axis" pointer-events="none" fill="none" stroke="#0ea5e9" stroke-width="2" vector-effect="non-scaling-stroke">` +
      `<path d="${d}" stroke-dasharray="14 5 3 5"/>` +
      `<circle cx="${fmt(pin.x)}" cy="${fmt(pin.y)}" r="4.5" fill="var(--paper, #fff)" stroke="#0ea5e9" stroke-width="2"/>` +
      `</g>`);
    // How far apart the pair is being pulled. Two equal intervals either side
    // of the axis. It has dimensions like a spacing guide, because the number that
    // decides a differential pair's pitch is the one the gesture is setting.
    // It sits on the far side of the symbol from the placement guides, which
    // measure off the top/left edge, so the two readouts never collide.
    const from = opts.symmetryAxis.from;
    const axis = operation === 'mirrorX' ? 'x' : 'y';
    const offset = from ? Math.abs(from[axis] - pin[axis]) : 0;
    if (offset > 1e-6) {
      const twin = { x: from.x, y: from.y, [axis]: 2 * pin[axis] - from[axis] };
      const cells = Math.round((offset / GRID) * 100) / 100;
      const text = `${cells} ${cells === 1 ? 'cell' : 'cells'}`;
      const tick = 9;
      const base = axis === 'x'
        ? Math.max(b.y + b.h, pin.y, from.y) + GRID
        : Math.max(b.x + b.w, pin.x, from.x) + GRID;
      const leader = (p) => (axis === 'x'
        ? `M ${fmt(p.x)} ${fmt(p.y)} V ${fmt(base)}`
        : `M ${fmt(p.x)} ${fmt(p.y)} H ${fmt(base)}`);
      const span = (a, c) => (axis === 'x'
        ? `M ${fmt(a.x)} ${fmt(base)} H ${fmt(c.x)} M ${fmt(a.x)} ${fmt(base - tick)} V ${fmt(base + tick)} M ${fmt(c.x)} ${fmt(base - tick)} V ${fmt(base + tick)}`
        : `M ${fmt(base)} ${fmt(a.y)} V ${fmt(c.y)} M ${fmt(base - tick)} ${fmt(a.y)} H ${fmt(base + tick)} M ${fmt(base - tick)} ${fmt(c.y)} H ${fmt(base + tick)}`);
      const label = (a, c) => (axis === 'x'
        ? `<text x="${fmt((a.x + c.x) / 2)}" y="${fmt(base + GRID * 0.8)}" fill="#0ea5e9" stroke="none" text-anchor="middle" font-size="24" font-family="${UI_FONT_FAMILY}">${text}</text>`
        : `<text x="${fmt(base + GRID / 3)}" y="${fmt((a.y + c.y) / 2 + 8)}" fill="#0ea5e9" stroke="none" text-anchor="start" font-size="24" font-family="${UI_FONT_FAMILY}">${text}</text>`);
      const at = (p) => ({ x: axis === 'x' ? p.x : base, y: axis === 'x' ? base : p.y });
      parts.push(`<g class="symmetry-offset" pointer-events="none" fill="none" stroke="#0ea5e9" stroke-width="2" vector-effect="non-scaling-stroke">` +
        `<path d="${[twin, pin, from].map(leader).join(' ')}" stroke-opacity="0.4" stroke-dasharray="4 4"/>` +
        `<path d="${span(twin, pin)}"/><path d="${span(pin, from)}"/>` +
        label(twin, pin) + label(pin, from) +
        [twin, from].map((p) => `<circle cx="${fmt(at(p).x)}" cy="${fmt(at(p).y)}" r="4.5" fill="#0ea5e9" stroke="#0ea5e9" stroke-width="2"/>`).join('') +
        `</g>`);
    }
  }

  // Placement ghost: a faded preview of the component (or label) that will be
  // placed at the snapped cursor after the user clicks or presses Enter. A
  // symmetric placement previews its mirrored twin the same way.
  for (const g of [opts.ghost, opts.ghostTwin].filter(Boolean)) {
    if (g.label) {
      // Use the same label model and renderer as the committed annotation so
      // markup, alignment, and the grid-sized footprint are previewed honestly.
      const preview = new LabelInstance(circuit, {
        text: g.text || 'label', x: g.x, y: g.y, align: g.align || 'center',
      });
      const b = preview.bbox();
      const t = preview.textPos();
      parts.push(`<g class="label-placement-ghost" opacity="0.58">`);
      parts.push(`<rect x="${fmt(b.x)}" y="${fmt(b.y)}" width="${fmt(b.w)}" height="${fmt(b.h)}" fill="none" stroke="#9aa0ab" stroke-width="1.5" stroke-dasharray="4 3"/>`);
      parts.push(labelTextEl(t.x, t.y, preview.runs(), t.anchor, 'label'));
      parts.push('</g>');
    } else if (g.def) {
      const t = transformToSvg({ x: g.x, y: g.y, rotation: g.rotation, mirrorX: g.mirrorX, mirrorY: g.mirrorY });
      const body = g.def.graphics.filter((gg) => gg.kind !== 'text').map((gg) => graphicsToSvg(gg)).join('');
      const text = g.def.graphics.filter((gg) => gg.kind === 'text').map((gg) => symbolTextSvg(gg, { x: g.x, y: g.y, rotation: g.rotation, mirrorX: g.mirrorX, mirrorY: g.mirrorY })).join('');
      parts.push(`<g transform="${t}" opacity="0.45">${body}</g>${text}`);
      // A signal-flow ghost shows which way it will pass the signal.
      parts.push(signalDirectionArrows(g.def.terminals || [], { x: g.x, y: g.y, rotation: g.rotation, mirrorX: g.mirrorX, mirrorY: g.mirrorY }));
    }
  }

  if (opts.alignTool) parts.push(alignToolSvg(opts.alignTool, unit));
  parts.push(...handleParts);
  return parts.join('\n');
}
