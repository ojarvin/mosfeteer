import { RAIL_NAMES, railNameKey } from './rail-names.js';
import { GREEK_LOWER, GREEK_UPPER, stripMathDelimiters } from './tex-markup.js';
import { normalizeWindows, windowsJSON } from './window-state.js';
import { normalizeSketch, sketchJSON } from './sketch.js';
import { normalizeNotes, notePictureIds, renameMentions, resolveMention } from './notes.js';
import { normalizeHistory } from './save-history.js';
import { normalizeBand, normalizeOptimizeSetup } from './analysis/optimize-setup.js';
import { normalizeLimits } from './analysis/circuit-limits.js';
import { applyTransform, applyDir, inverseTransform, rectFromPoints, rectsOverlap, rectUnion, transformRect, samePoint } from './geometry.js';
import { snap, snapPoint, GRID, floorGrid } from './grid.js';
import { getSymbol, seriesTerminalNames } from './components/index.js';
import { chopperSymbol } from './components/chopper.js';
import { MUX_MAX_INPUTS, MUX_MIN_INPUTS, muxSymbol } from './components/mux.js';
import { roomyType } from './components/categories.js';
import { SOURCE_WAVEFORMS, WAVEFORM_TYPES } from './components/current.js';
import { netUnroutedPins } from './unrouted-pins.js';
import { balancedCrossCoupling, steinerBranches, bodyClearanceSafe, gateBodyCrossingAllowed, segThroughInterior, smartRoute, wireAround, centredRoute, foreignPoints, pairRoute } from './router.js';
import { crossNet, crossPins, netsOfPins } from './cross-coupling.js';
import { collapseCollinear } from './wireedit.js';
import { busGroupName, busGroupsWithin, busWidth, isBusName, netNameParts, netNameSpelling, netNamesConnect } from './bus.js';
import { DEFAULT_INK, LABEL_FONT_SIZES, TABLE_RULE_ROOM_EM, colorToken, labelFontSize, strokeWidth } from './style.js';
import { cloneLiteralPath, clonePath, crossNetOverlaps, hasPositiveBranchOverlap, joinBranchEnds, junctionPoints, normalizePath, pathLength, pointOnPath, reduceBranches, samePolylineSet, splitBranchAt, splitByComponent, sameEdges, unitEdges, validateWiring, wireSegments, withoutLoop } from './wiring.js';
import { arrowheadEnds, arrowheadOf, bentPolyline, curvedArrowGeometry, defaultArrowhead, normalizeArrowhead, polylineArrowheadStyles, polylineArrowheadValue, timingBreakGeometry } from './line-style.js';
import { SWITCH_TYPES, beatsFromJSON, beatsToJSON, renameBeatHighlightKey, renameBeatObject, carryBeatSwitchKey, isTexSource, samePhase, switchGroupKey, switchKeyFor, switchState, switchesOf, complementSwitches, invertBeatSwitchKey } from './beats.js';
import { TRANSFER_FUNCTION_ROLE, TRANSFER_FUNCTION_TYPES, ditherValueText, gainDisplay, gainFitsInside, isCoefficientBlock, isRateChanger, parseDither, parseGain, parseLevels, parseRate, parseTone, readTransferFunction, toneValueText, transferFunctionDisplay, transferFunctionLines } from './transfer-function.js';
import { normalizePartsTable, partsTableKey, partsTableLayout } from './parts-table.js';
import { normalizeFigure } from './figures.js';
import { cellText, parseTabular } from './tabular.js';
import { fanStacks, normalizeStack, segmentEnters, stackRects, stackedBoxes, wireEchoes } from './box-stack.js';
import { PART_VALUE_ROLE, VALUE_LABEL_MODES, VALUE_TYPES, valueLabelTex } from './part-value.js';
import { MOS_SIZE_OFFSET, MOS_SIZE_ROLE, MOS_TYPES, mosSizeTex, normalizeMosSize, parseMosSize } from './mos-size.js';
import { cursorsOf } from './plot-cursors.js';
import { ownScales, paneLayout, paneScales, readPanes, traceIdCount } from './plot-panes.js';
import { MAX_DATA_TRACES } from './csv-data.js';
import { normalizeExpr } from './expression-trace.js';
import { numberText } from './number-text.js';

/** Canonical physical net-name form. Names are case-sensitive; only outer
 * whitespace is non-semantic, and the spaces around a list's commas
 * (`A, B` -> `A,B`, bus.js). Empty names mean that a net is unnamed. */
export function canonicalNetName(name) {
  const text = String(name ?? '').trim();
  return text.includes(',') ? netNameSpelling(text) : text;
}

/** Shared reference markers.  Unnamed markers are global AC references;
 * entering a marker value (or child label) makes that instance local. */
export const REFERENCE_MARKER_TYPES = Object.freeze(['ground', 'supply', 'vcm']);
const REFERENCE_MARKER_INFO = Object.freeze({
  ground: Object.freeze({ terminal: 'gnd', globalName: RAIL_NAMES.ground, labelOffset: { x: 0, y: 120 } }),
  supply: Object.freeze({ terminal: 'p', globalName: RAIL_NAMES.supply, labelOffset: { x: 0, y: -120 } }),
  vcm: Object.freeze({ terminal: 'vcm', globalName: RAIL_NAMES.vcm, labelOffset: { x: 0, y: 120 } }),
});

// Keep `GND` as a compatibility alias; new unnamed ground markers use
// `V_{SS}` (which `VSS` also spells, rail-names.js).
const REFERENCE_MARKER_LEGACY_GLOBAL_NAMES = Object.freeze({ ground: Object.freeze(['GND']) });

// A schematic block's origin is its center. An even number of cells per side
// keeps that center, and so each perimeter terminal after a snapped move or
// rotation, on the grid.
export function blockSpan(value) {
  return Math.max(2 * GRID, Math.ceil(snap(Number(value)) / (2 * GRID)) * 2 * GRID);
}

/** A multiplexer's input count, checked: a whole number from 2 to 8. */
export function muxInputCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < MUX_MIN_INPUTS || count > MUX_MAX_INPUTS) {
    throw new Error(`a multiplexer has ${MUX_MIN_INPUTS} to ${MUX_MAX_INPUTS} inputs, not "${value}"`);
  }
  return count;
}

// A chopper is at least four cells wide, so its cross keeps a cell clear of
// each edge and its pins stay apart.
function chopperSpan(value) {
  return Math.max(4 * GRID, blockSpan(value));
}

const SIGNAL_FLOW_TYPES = new Set(['signal_sum', 'signal_multiply']);
const SIGNAL_INPUT_SIGN_ROLE = 'signal-input-sign';

/** Whether a part is a sum or a multiply junction, with input signs. */
export function isSignalFlowComponent(component) {
  return !!component && SIGNAL_FLOW_TYPES.has(component.type);
}

function signalInputSignOffset(terminal) {
  // Coordinates use y-down. Put the sign one cell farther out along the pin
  // entry direction, then one cell on the clockwise side of that direction.
  // This gives north=(+40,-80), south=(-40,+80), west=(-80,-40) locally.
  const dir = terminal.dir || { x: 0, y: 0 };
  return {
    x: terminal.x + dir.x * GRID - dir.y * GRID,
    y: terminal.y + dir.y * GRID + dir.x * GRID,
  };
}

/** A design link as stored: the linked design's name, or null. A `.json`
 *  file name reads as its design name. */
export function normalizeDesignLink(value) {
  const name = String(value ?? '').trim().replace(/\.json$/i, '');
  return name || null;
}

/** How many names a document remembers being saved under. */
const SAVED_NAMES_KEPT = 8;

/** A document's saved names, normalized: its name now first, then the names
 *  it was saved under before (most recent first), each one time. */
export function normalizeSavedNames(names) {
  const out = [];
  for (const raw of Array.isArray(names) ? names : []) {
    const name = normalizeDesignLink(raw);
    if (name && name.length <= 120 && !out.includes(name)) out.push(name);
  }
  return out.slice(0, SAVED_NAMES_KEPT);
}

/** The saved names after saving under `name`: it first, the rest after. A
 *  file renamed outside the editor keeps them, so a link to a former name
 *  can still find it (core/workspace-check.js). */
export function nextSavedNames(names, name) {
  return normalizeSavedNames([name, ...(Array.isArray(names) ? names : [])]);
}

/** A document's tags, normalized: trimmed, no leading `#`, unique, in order. */
export function normalizeTags(tags) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = String(raw ?? '').trim().replace(/^#+/, '').replace(/\s+/g, '-');
    if (!tag || seen.has(tag.toLowerCase())) continue;
    seen.add(tag.toLowerCase());
    out.push(tag);
  }
  return out;
}

export function referenceMarkerInfo(type) {
  return REFERENCE_MARKER_INFO[type] || null;
}

function referenceMarkerGlobalNames(typeOrInfo) {
  const info = typeof typeOrInfo === 'string' ? referenceMarkerInfo(typeOrInfo) : typeOrInfo;
  if (!info) return [];
  const type = Object.entries(REFERENCE_MARKER_INFO).find(([, value]) => value === info)?.[0];
  return [info.globalName, ...(REFERENCE_MARKER_LEGACY_GLOBAL_NAMES[type] || [])];
}

// Each marker type's rail names, as railNameKey compares them.
const globalNameKeys = new Map();

export function isReferenceMarkerGlobalName(typeOrInfo, name) {
  const info = typeof typeOrInfo === 'string' ? referenceMarkerInfo(typeOrInfo) : typeOrInfo;
  if (!globalNameKeys.has(info)) globalNameKeys.set(info, new Set(referenceMarkerGlobalNames(info).map(railNameKey)));
  return globalNameKeys.get(info).has(railNameKey(name));
}

export function isReferenceMarker(component) {
  return !!component && REFERENCE_MARKER_TYPES.includes(component.type);
}

export function referenceMarkerName(component) {
  if (!isReferenceMarker(component)) return '';
  const label = component.circuit?.labelOf?.(component.refdes);
  return canonicalNetName(label?._text || '');
}

/** A net's color in `colors` (netGroupKey -> color, in probe order): its
 * group's own, or for a bus, bit, or listed name the latest probe on a name
 * it connects to (bus.js netNamesConnect): a bus shows the bit probed last,
 * a bit shows a bus probed after it, and one bit never reaches another. */
export function busNetHighlight(circuit, colors, net) {
  const key = circuit.netGroupKey(net);
  if (!net?.name || !key.startsWith('name:')) return colors.get(key) || null;
  const nameOf = (group) => group.replace(/^name:/, '');
  // A plain name takes a bus's color only from a list that names it.
  if (!isBusName(net.name) && ![...colors.keys()].some((group) => isBusName(nameOf(group)))) return colors.get(key) || null;
  let latest = null;
  for (const [group, color] of colors) if (color && (group === key || netNamesConnect(net.name, nameOf(group)))) latest = color;
  return latest;
}

/** Record a probe: `key` takes `color` (null clears it) as the latest probe,
 * and a probe on a bus hands its color down to the bits, part ranges, and
 * listed names inside it by clearing theirs. */
export function applyNetProbe(colors, key, color) {
  colors.delete(key);
  if (!color) return;
  colors.set(key, color);
  const name = key.replace(/^name:/, '');
  for (const inner of busGroupsWithin(name, [...colors.keys()].map((group) => group.replace(/^name:/, '')))) colors.delete(`name:${inner}`);
}

/** Whether segment a-b meets the closed rectangle `r` at all, its edges
 * and corners included. */
function segmentMeetsRect(a, b, r) {
  let lo = 0;
  let hi = 1;
  const clip = (start, delta, min, max) => {
    if (delta === 0) return start >= min && start <= max;
    let t0 = (min - start) / delta;
    let t1 = (max - start) / delta;
    if (t0 > t1) [t0, t1] = [t1, t0];
    lo = Math.max(lo, t0);
    hi = Math.min(hi, t1);
    return lo <= hi;
  };
  return clip(a.x, b.x - a.x, r.x, r.x + r.w) && clip(a.y, b.y - a.y, r.y, r.y + r.h) && lo <= hi;
}

/** A net label's place is valid when its box touches the net's wire -- an
 * edge along it, or only a corner at a wire end -- and the wire does not run
 * through the text. */
function netLabelBoxTouches(paths, box) {
  let touches = false;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      if (segThroughInterior(path[i - 1], path[i], box)) return false;
      if (!touches && segmentMeetsRect(path[i - 1], path[i], box)) touches = true;
    }
  }
  return touches;
}

/** A saved bus-count option, or null: offsets are grid-snapped to half cells
 * and keyed by slash (bus.js busTerminalMarks). */
function normalizeBusCount(value) {
  if (!value || typeof value !== 'object') return null;
  const offsets = {};
  for (const [key, offset] of Object.entries(value.offsets || {})) {
    if (Number.isFinite(offset?.x) && Number.isFinite(offset?.y)) offsets[key] = { x: offset.x, y: offset.y };
  }
  return { offsets };
}

/** Persistent net highlight colors, in cycling order. Palette tokens, so a
 * highlight follows the palette like any other colored object. The order
 * alternates warm and cool hues, each far round the color wheel from the one
 * before, so neighboring nets highlighted in turn are easy to tell apart. */
export const NET_HIGHLIGHT_COLORS = Object.freeze([
  'red', 'teal', 'yellow', 'indigo', 'orange', 'green', 'magenta', 'blue',
  'lime', 'purple', 'brown', 'emerald', 'pink', 'cyan', 'crimson', 'cobalt',
]);

/** Unnamed (global) reference markers attached to a net that carries a
 * different given name, for example a ground on `OUT`. The net keeps its name, but
 * the marker still ties it into the shared rail, so the join shorts two names.
 * Each entry is { netId, refdes, name, railName }. */
export function referenceMarkerNameConflicts(circuit) {
  const conflicts = [];
  for (const net of circuit.nets.values()) {
    if (!net.name) continue;
    for (const terminal of net.terminals) {
      const component = circuit.components.get(terminal.comp);
      if (!isReferenceMarker(component) || referenceMarkerName(component)) continue;
      const info = referenceMarkerInfo(component.type);
      if (terminal.term !== info.terminal || isReferenceMarkerGlobalName(info, net.name)) continue;
      conflicts.push({ netId: net.id, refdes: component.refdes, name: net.name, railName: info.globalName });
    }
  }
  return conflicts;
}

/** Whether a marker's owned label is an intentional local-rail label. Labels
 * synthesized only to preserve legacy net renames opt out of this flag until
 * the user edits/commits the marker label explicitly. */
export function referenceMarkerIsLocal(component) {
  if (!isReferenceMarker(component)) return false;
  const label = component.circuit?.labelOf?.(component.refdes);
  return !!label && label.referenceLocal !== false;
}

// Component moves are automatic edits: unlike an explicit authored waypoint
// path, each candidate produced when re-anchoring or translating a moved net
// must satisfy the router's one-cell body-clearance policy. Endpoint re-anchors
// intentionally use the move-specific pin-rectangle exception.
/**
 * The wire from a moved pin keeps its shape: `path` starts at the pin's old
 * point and `cur` is where the pin is now. The leg at the pin slides along
 * itself, and moves sideways only by stretching the segment after it; no
 * segment can flip or vanish. Returns the new path, or null when the move
 * cannot be taken up that way.
 */
function stretchedLeg(path, cur) {
  const [p0, p1, p2] = path;
  if (!p1) return null;
  const horizontal = p0.y === p1.y && p0.x !== p1.x;
  const vertical = p0.x === p1.x && p0.y !== p1.y;
  if (!horizontal && !vertical) return null;
  const across = horizontal ? cur.y - p0.y : cur.x - p0.x;
  const q1 = horizontal ? { x: p1.x, y: p1.y + across } : { x: p1.x + across, y: p1.y };
  const axisSign = (a, b) => (horizontal ? Math.sign(b.x - a.x) : Math.sign(b.y - a.y));
  if (axisSign(p0, p1) !== axisSign(cur, q1)) return null;
  if (across) {
    if (!p2 || (horizontal ? p1.x !== p2.x : p1.y !== p2.y)) return null;
    const crossSign = (a) => (horizontal ? Math.sign(p2.y - a.y) : Math.sign(p2.x - a.x));
    if (!crossSign(p1) || crossSign(p1) !== crossSign(q1)) return null;
  }
  return [{ x: cur.x, y: cur.y }, q1, ...path.slice(2).map((p) => ({ x: p.x, y: p.y }))];
}

function automaticMovePathSafe(path, env) {
  if (!path || path.length < 2) return true;
  const moveOptions = { pinRects: env.pinRects || new Map() };
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    for (const rect of env.rects || []) {
      if (gateBodyCrossingAllowed(a, b, rect, env)) continue;
      if (segThroughInterior(a, b, rect) ||
          !bodyClearanceSafe(a, b, i, path, rect, env, moveOptions)) return false;
    }
  }
  return true;
}


/** Nominal world units of text width per character (font-size 12 sans-serif).
 *  Raised for the bold+italic label font (INSTANCE_FONT / LABEL_FONT are both
 *  bold italic) — bold/italic glyphs are measurably wider than the regular
 *  face. */
const LABEL_CHAR_W = 8;

/** Font-size (world units) of a normal-weight label (style.js LABEL_FONT_SIZES). */
export const LABEL_FONT_SIZE = LABEL_FONT_SIZES.normal;

// Per-glyph width model for a label line (no DOM in the core model, so we use
// narrow / default / wide buckets scaled to the label font size) to give a
// "tight" text bounding box.
const _UNIT = LABEL_FONT_SIZE * (LABEL_CHAR_W / 12); // ~30.7 per default char
const _NARROW = new Set(`i l I t f r j 1 2 3 . , : ; ' " ! | ( ) [ ] - / * ~ ^ \` _ space-empty`);
const _WIDE = new Set(`m w M W @ # $ % & 0 6 8 9`);

const _NARROW_SET = new Set(_NARROW);
const _WIDE_SET = new Set(_WIDE);
function charWidth(c) {
  if (c === ' ') return _UNIT * 0.5;
  if (_NARROW_SET.has(c)) return _UNIT * 0.5;
  if (_WIDE_SET.has(c) || (c >= 'A' && c <= 'Z')) return _UNIT * 1.1;
  return _UNIT;
}

/** The style of a wire segment `a`-`b` on the piece of it from `start` to
 *  `end`, in the same or the opposite direction. An arrowhead stays at its
 *  end of the segment. */
function styleOfPiece(style, { a, b }, start, end) {
  if (style.arrowhead === undefined) return { ...style };
  const heads = arrowheadEnds(style.arrowhead);
  const headAt = (point) => (heads.start && samePoint(point, a)) || (heads.end && samePoint(point, b));
  return { ...style, arrowhead: arrowheadOf(headAt(start), headAt(end)) };
}

/** The length that two segments on one straight line have in common. */
function sharedLength(a, b, c, d) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const length = Math.hypot(dx, dy);
  const off = (p) => dx * (p.y - a.y) - dy * (p.x - a.x);
  if (!length || off(c) || off(d)) return 0;
  const along = (p) => (dx * (p.x - a.x) + dy * (p.y - a.y)) / length;
  return Math.min(length, Math.max(along(c), along(d))) - Math.max(0, Math.min(along(c), along(d)));
}

/** Styles by `branch:segment` for `paths`. Each segment takes the style of the
 *  segment in `styled` (`{ a, b, style }`) that it covers the most, and the
 *  arrowheads at its own ends. */
export function segmentStyles(paths, styled) {
  const styles = {};
  for (const [branch, path] of paths.entries()) {
    for (let i = 1; i < path.length; i++) {
      const [start, end] = [path[i - 1], path[i]];
      const covered = styled
        .map((segment) => ({ segment, shared: sharedLength(start, end, segment.a, segment.b) }))
        .filter(({ shared }) => shared > 0)
        .sort((p, q) => q.shared - p.shared);
      if (!covered.length) continue;
      const looks = covered.map(({ segment }) => styleOfPiece(segment.style, segment, start, end));
      const heads = looks.filter(({ arrowhead }) => arrowhead !== undefined).map(({ arrowhead }) => arrowheadEnds(arrowhead));
      const style = { ...looks[0] };
      if (heads.length) style.arrowhead = arrowheadOf(heads.some((head) => head.start), heads.some((head) => head.end));
      styles[`${branch}:${i}`] = style;
    }
  }
  return styles;
}

/** Whether a block's caption goes past its body: `{ w, h }` of the text, by the
 *  model's own estimate, or null where it fits. Math has no estimate here. */
export function captionOverflow(component) {
  const text = String(component.value ?? '');
  if (component.type !== 'block' || !text.trim() || text.includes('$')) return null;
  const lines = text.split('\n');
  const w = Math.max(...lines.map((line) => [...line].reduce((sum, c) => sum + charWidth(c), 0)));
  const h = lines.length * LABEL_FONT_SIZE;
  const body = component.bboxWorld();
  return w > body.w || h > body.h ? { w: Math.ceil(w), h } : null;
}

/** Parse label source into rich-text runs for subscript and superscript markup. */
export function parseLabelRuns(text) {
  const str = String(text);
  const runs = [];
  let normal = '';
  let i = 0;
  const flush = () => {
    if (!normal) return;
    runs.push({ text: normal });
    normal = '';
  };
  while (i < str.length) {
    const c = str[i];
    if ((c === '_' || c === '^') && str[i + 1] === '{') {
      const end = str.indexOf('}', i + 2);
      if (end !== -1) {
        flush();
        const run = { text: str.slice(i + 2, end) };
        if (c === '_') run.sub = true;
        else run.super = true;
        runs.push(run);
        i = end + 1;
        continue;
      }
    }
    normal += c;
    i++;
  }
  flush();
  if (runs.length === 0) runs.push({ text: str });
  return runs;
}

/** Split rich-text runs into visual lines without losing sub/superscript
 * metadata. Newlines remain part of the persisted label text. */
function labelRunLines(text) {
  const lines = [[]];
  for (const run of parseLabelRuns(text)) {
    const parts = String(run.text).split('\n');
    parts.forEach((part, index) => {
      if (part) lines.at(-1).push({ ...run, text: part });
      if (index < parts.length - 1) lines.push([]);
    });
  }
  return lines;
}

/** Tight height (world units) of a rendered label line (cap height). */
const LABEL_CAP_H = Math.round(LABEL_FONT_SIZE * 0.7);

/** The distance from one baseline to the next in a label of more than one line. */
export const LABEL_LINE_ADVANCE = Math.round(LABEL_FONT_SIZE * 1.25);

/** Gap between left/right aligned text and its box edge: half a grid cell. */
export const LABEL_ALIGN_INSET = GRID / 2;

/** Padding a math label keeps on the sides its alignment does not set. */
export const MATH_LABEL_PAD = 6;

/** The annotation kinds drawn as shapes (with `end`), each under the labels. */
export const SHAPE_KINDS = Object.freeze(['arrow', 'box', 'line']);
/** Whether a label kind is a shape (SHAPE_KINDS). */
export const isShapeKind = (kind) => SHAPE_KINDS.includes(kind);

/** A plot's legend labels: children of its box by this role. */
export const PLOT_LEGEND_ROLE = 'plot-legend';
/** Room left of a black-and-white plot's legend for each trace's line
 *  sample (render.js draws them there). */
export const PLOT_LEGEND_SAMPLE_ROOM = 3 * GRID;

/** How many curves a plot draws, each named by a legend entry in order
 *  (plotLegendCurves). Entries past them are notes (a simulated SNDR). */
export function plotCurveCount(plot) {
  return plotLegendCurves(plot).length;
}

/**
 * A plot's legend entries' curves, in the legend's order: its traces in
 * front (or its one curve), then a simulated spectrum behind them, then
 * the traces added from files (`extra`). Each is `{ trace, rank }`, `trace`
 * its index among the plot's traces then its added ones and `rank` its
 * dash in black, or `{ trace, spectrum: true }` -- a held spectrum (one
 * with a `hold`) also with `held`, its dash among the held ones. A hidden
 * trace has none.
 */
export function plotLegendCurves(plot) {
  const traces = Array.isArray(plot?.traces) ? plot.traces : null;
  // A hidden trace draws nothing and has no entry.
  // A Bode plot's phase (`phaseOf`) is named by its trace's entry.
  const indices = (background) => (traces || []).map((trace, index) => (!!trace.background === background && !trace.hidden && trace.phaseOf === undefined ? index : -1)).filter((index) => index >= 0);
  const front = traces ? indices(false) : [0];
  const base = traces ? traces.length : 1;
  return [
    ...front.map((trace, rank) => ({ trace, rank })),
    ...indices(true).map((trace, n, all) => {
      const held = all.slice(0, n + 1).filter((i) => traces[i].hold).length - 1;
      return traces[trace].hold ? { trace, spectrum: true, held } : { trace, spectrum: true };
    }),
    ...(plot?.extra || []).map((_, k) => ({ trace: base + k, rank: front.length + k })),
  ];
}
/** How much wider than the metric estimate the browser draws math text
 *  (measured in Chromium): an unmeasured label's ink is taken so. */
export const MATH_WIDTH_DRAWN = 1.25;

const symbolInk = new WeakMap();
const symbolInkPieces = new WeakMap();

/** The local rectangles a symbol's strokes and shapes cover, one per path
 * segment (a curve by its control points), polygon, circle, and rect, each
 * reaching half its stroke past its points. Finer than symbolInkRect, for
 * telling whether text touches the drawing or only sits in an empty corner
 * of it. Cached per definition. */
function symbolInkParts(def) {
  if (!def?.graphics?.length) return [];
  if (symbolInkPieces.has(def)) return symbolInkPieces.get(def);
  const parts = [];
  const add = (g, pts) => {
    const half = g.style ? strokeWidth({}, g.style) / 2 : 0;
    const r = rectFromPoints(pts);
    parts.push({ x: r.x - half, y: r.y - half, w: r.w + 2 * half, h: r.h + 2 * half });
  };
  for (const g of def.graphics) {
    if (g.kind === 'path') {
      // Absolute M/L/C/Z: a segment runs from the previous end point through
      // the command's points (for C, its two control points and end point).
      const commands = String(g.d).match(/[MLCZ][^MLCZ]*/gi) || [];
      let start = null;
      let last = null;
      for (const command of commands) {
        const type = command[0].toUpperCase();
        const numbers = command.slice(1).match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
        const pts = [];
        for (let i = 0; i + 1 < numbers.length; i += 2) pts.push({ x: numbers[i], y: numbers[i + 1] });
        if (type === 'M') {
          start = last = pts[0] || last;
          for (const p of pts.slice(1)) { add(g, [last, p]); last = p; }
        } else if (type === 'Z') {
          if (last && start) add(g, [last, start]);
          last = start;
        } else if (last) {
          if (type === 'C') {
            for (let i = 0; i + 2 < pts.length; i += 3) { add(g, [last, pts[i], pts[i + 1], pts[i + 2]]); last = pts[i + 2]; }
          } else {
            for (const p of pts) { add(g, [last, p]); last = p; }
          }
        }
      }
    } else if (g.kind === 'polygon') {
      add(g, g.points);
    } else if (g.kind === 'circle' || g.kind === 'dot') {
      add(g, [{ x: g.cx - g.r, y: g.cy - g.r }, { x: g.cx + g.r, y: g.cy + g.r }]);
    } else if (g.kind === 'rect') {
      add(g, [{ x: g.x, y: g.y }, { x: g.x + g.w, y: g.y + g.h }]);
    }
  }
  symbolInkPieces.set(def, parts);
  return parts;
}

/** The local rectangle a symbol's graphics cover: path points (absolute
 * M/L/C, curve control points included), polygons, circles, rects, and text
 * anchors. Null when it draws nothing. Cached per definition. */
function symbolInkRect(def) {
  if (!def?.graphics?.length) return null;
  if (symbolInk.has(def)) return symbolInk.get(def);
  const points = [];
  // A stroked outline reaches half its stroke past its points.
  const stroked = (g, pts) => {
    const half = g.style ? strokeWidth({}, g.style) / 2 : 0;
    for (const p of pts) points.push({ x: p.x - half, y: p.y - half }, { x: p.x + half, y: p.y + half });
  };
  for (const g of def.graphics) {
    if (g.kind === 'path') {
      const numbers = String(g.d).match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
      const pts = [];
      for (let i = 0; i + 1 < numbers.length; i += 2) pts.push({ x: numbers[i], y: numbers[i + 1] });
      stroked(g, pts);
    } else if (g.kind === 'polygon') {
      stroked(g, g.points);
    } else if (g.kind === 'circle' || g.kind === 'dot') {
      stroked(g, [{ x: g.cx - g.r, y: g.cy - g.r }, { x: g.cx + g.r, y: g.cy + g.r }]);
    } else if (g.kind === 'rect') {
      stroked(g, [{ x: g.x, y: g.y }, { x: g.x + g.w, y: g.y + g.h }]);
    } else if (g.kind === 'text') {
      points.push({ x: g.x, y: g.y });
    }
  }
  const rect = points.length ? rectFromPoints(points) : null;
  symbolInk.set(def, rect);
  return rect;
}

/** Label alignments. 'parent' is the default for owned and net labels: text
 * beside its part aligns toward it, and the box keeps the edge facing the
 * part fixed however wide the text grows; a net label at the side of a wire
 * aligns toward the wire. Above or below, the text is centered. */
const LABEL_ALIGNS = Object.freeze(['center', 'left', 'right', 'parent']);

/** Spaces one Tab indents free text by. */
const INDENT = '    ';

/**
 * Tab in a text field: indent (or with `outdent`, unindent) by INDENT. A
 * text cursor alone indents where it is, by spaces up to the next tab stop; a
 * selection indents each line it touches. Returns { text, selStart, selEnd }.
 */
export function indentText(text, s, e, outdent = false) {
  const lineStart = text.lastIndexOf('\n', s - 1) + 1;
  if (!outdent && s === e) {
    const pad = ' '.repeat(INDENT.length - ((s - lineStart) % INDENT.length));
    return { text: text.slice(0, s) + pad + text.slice(e), selStart: s + pad.length, selEnd: s + pad.length };
  }
  // The whole lines from the selection's first to its last.
  const last = e > s && text[e - 1] === '\n' ? e - 1 : e;
  const lineEnd = text.indexOf('\n', last) === -1 ? text.length : text.indexOf('\n', last);
  const lines = text.slice(lineStart, lineEnd).split('\n');
  let first = 0;
  let total = 0;
  const changed = lines.map((line, index) => {
    const delta = outdent ? -Math.min(INDENT.length, line.match(/^ */)[0].length) : INDENT.length;
    if (index === 0) first = delta;
    total += delta;
    return delta < 0 ? line.slice(-delta) : INDENT + line;
  });
  return {
    text: text.slice(0, lineStart) + changed.join('\n') + text.slice(lineEnd),
    selStart: Math.max(lineStart, s + first),
    selEnd: Math.max(lineStart, e + total),
  };
}

/**
 * Toggle subscript ('_') or superscript ('^') markup on the selected range of a
 * raw label string (used by the inline label editor's Ctrl+, / Ctrl+. ).
 * Returns {text, selStart, selEnd}.
 *  - With no selection, a text cursor inside a group of that mark steps out past
 *    its `}` (an empty group is removed); elsewhere an empty group opens at
 *    the text cursor, which goes inside it: type `V`, Ctrl+, `OUT` for `V_{OUT}`.
 *  - A selection fully inside one `_{...}`/`^{...}` group unwraps that group
 *    (pressing the hotkey again reverts the subscript).
 *  - A selection that overlaps any markup unwraps each group it touches
 *    (mixed sub/super + plain text reverts to plain).
 *  - Otherwise (plain text) the selection is wrapped in the markup.
 */
export function applyMarkup(text, s, e, mark) {
  if (s > e) return null;
  if (s === e) {
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== mark || text[i + 1] !== '{') continue;
      const j = text.indexOf('}', i + 2);
      if (j === -1 || s < i + 2 || s > j) continue;
      if (j === i + 2) return { text: text.slice(0, i) + text.slice(j + 1), selStart: i, selEnd: i };
      return { text, selStart: j + 1, selEnd: j + 1 };
    }
    return { text: `${text.slice(0, s)}${mark}{}${text.slice(s)}`, selStart: s + 2, selEnd: s + 2 };
  }
  const groups = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === mark && text[i + 1] === '{') {
      const j = text.indexOf('}', i + 2);
      if (j !== -1 && j > i + 2) {
        groups.push({ open: i, contentStart: i + 2, contentEnd: j, close: j });
        i = j;
      }
    }
  }
  const inside = groups.find((g) => g.contentStart <= s && e <= g.contentEnd);
  if (inside) {
    // Selecting the subscripted text: undo the markup (remove that group's braces).
    const len = inside.contentEnd - inside.contentStart;
    return {
      text: text.slice(0, inside.open) + text.slice(inside.contentStart, inside.contentEnd) + text.slice(inside.close + 1),
      selStart: inside.open,
      selEnd: inside.open + len,
    };
  }
  const overlapping = groups.filter((g) => g.open < e && g.close >= s);
  if (overlapping.length) {
    // Mixed selection: revert each touched group to plain text.
    let t = text;
    for (const g of [...overlapping].sort((a, b) => b.open - a.open)) {
      t = t.slice(0, g.open) + t.slice(g.contentStart, g.contentEnd) + t.slice(g.close + 1);
    }
    return { text: t, selStart: Math.min(s, t.length), selEnd: Math.min(e, t.length) };
  }
  // Plain text: wrap the selection.
  const open = mark + '{';
  return {
    text: text.slice(0, s) + open + text.slice(s, e) + '}' + text.slice(e),
    selStart: s + open.length,
    selEnd: e + open.length,
  };
}

/** Return the independently selectable segments whose two endpoints are in a
 * contained box.  Segment indices use the same convention as Net.wireSegments
 * (segment 1 joins points 0 and 1).  Kept in the model so marquee and clipboard
 * code cannot accidentally disagree about containment. */
export function containedWireSegments(paths = [], box) {
  if (!box) return [];
  const inside = (p) => p && p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1;
  const out = [];
  for (let branch = 0; branch < paths.length; branch++) {
    const path = paths[branch] || [];
    for (let segment = 1; segment < path.length; segment++) {
      if ((path[segment - 1].x === path[segment].x && path[segment - 1].y === path[segment].y)) continue;
      if (inside(path[segment - 1]) && inside(path[segment])) out.push({ branch, segment });
    }
  }
  return out;
}

/** Extract selected runs when retaining explicitly declared common junctions.
 * Each returned island is suitable for one terminal-less net.  Runs only join
 * when they meet at a supplied junction; ordinary disconnected runs remain
 * independent islands even if their bboxes happen to touch. */
export function extractWireFragments(paths = [], selected = [], junctions = []) {
  const wanted = new Set(selected.map((s) => typeof s === 'string' ? s : `${s.branch}:${s.segment}`));
  const junctionKeys = new Set((junctions || []).map((p) => `${p.x},${p.y}`));
  const runs = [];
  for (let branch = 0; branch < paths.length; branch++) {
    const path = paths[branch] || [];
    let start = null;
    for (let segment = 1; segment <= path.length; segment++) {
      const hit = segment < path.length && wanted.has(`${branch}:${segment}`) &&
        (path[segment - 1].x !== path[segment].x || path[segment - 1].y !== path[segment].y);
      if (hit && start === null) start = segment;
      if ((!hit || segment === path.length) && start !== null) {
        const end = hit && segment === path.length ? segment : segment - 1;
        const raw = path.slice(start - 1, end + 1).map((p) => ({ x: p.x, y: p.y }));
        const cuts = (junctions || []).filter((j) => pointOnPath(j, raw) &&
          !(j.x === raw[0].x && j.y === raw[0].y) && !(j.x === raw.at(-1).x && j.y === raw.at(-1).y));
        const ordered = [];
        for (let i = 0; i < raw.length - 1; i++) {
          const a = raw[i]; const b = raw[i + 1];
          ordered.push(a);
          const middle = cuts.filter((j) => pointOnPath(j, [a, b]) &&
            !(j.x === a.x && j.y === a.y) && !(j.x === b.x && j.y === b.y));
          middle.sort((u, v) => Math.abs(u.x - a.x) + Math.abs(u.y - a.y) - Math.abs(v.x - a.x) - Math.abs(v.y - a.y));
          for (const cut of middle) if (!ordered.some((p) => p.x === cut.x && p.y === cut.y)) ordered.push({ x: cut.x, y: cut.y });
        }
        ordered.push(raw.at(-1));
        const pieces = [];
        let piece = [ordered[0]];
        for (let i = 1; i < ordered.length; i++) {
          piece.push(ordered[i]);
          if (junctionKeys.has(`${ordered[i].x},${ordered[i].y}`) && i < ordered.length - 1) {
            if (piece.length > 1) pieces.push(piece); piece = [ordered[i]];
          }
        }
        if (piece.length > 1) pieces.push(piece);
        for (const run of pieces) runs.push({ path: run, junctions: run.filter((p) => junctionKeys.has(`${p.x},${p.y}`)) });
        start = null;
      }
    }
  }
  const groups = runs.map((run) => [run]);
  const joins = (a, b) => a.path.some((p) => junctionKeys.has(`${p.x},${p.y}`) &&
    b.path.some((q) => q.x === p.x && q.y === p.y));
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (!groups[i] || !groups[j] || !groups[i].some((a) => groups[j].some((b) => joins(a, b)))) continue;
      groups[i].push(...groups[j]); groups[j] = null;
    }
  }
  return groups.filter(Boolean).map((group) => ({
    paths: group.map((run) => run.path),
    junctions: [...new Map(group.flatMap((run) => run.junctions).map((p) => [`${p.x},${p.y}`, p])).values()],
  }));
}

/** Apply a world-space quarter-turn or axis reflection to points. */
export function transformWorldPoints(points = [], center, operation = 'rotate') {
  const c = center || { x: 0, y: 0 };
  const map = (p) => {
    let x = p.x - c.x;
    let y = p.y - c.y;
    if (operation === 'rotate' || operation === 'rotateCCW' || operation === 'rotate180' || operation === 'rotate270') {
      const turns = operation === 'rotateCCW' || operation === 'rotate270' ? 3 : operation === 'rotate180' ? 2 : 1;
      for (let i = 0; i < turns; i++) [x, y] = [-y, x];
    } else if (operation === 'mirrorX') x = -x;
    else if (operation === 'mirrorY') y = -y;
    return { x: snap(x + c.x), y: snap(y + c.y) };
  };
  return points.map(map);
}

/** How many times a polyline turns. */
function pathBends(path) {
  let bends = 0;
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1]; const b = path[i]; const c = path[i + 1];
    if ((b.x - a.x) * (c.y - b.y) !== (b.y - a.y) * (c.x - b.x)) bends++;
  }
  return bends;
}

const SIDE_VECTORS = { above: { x: 0, y: -1 }, below: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

function turnVector(v, operation) {
  let { x, y } = v;
  if (operation === 'rotate' || operation === 'rotateCCW' || operation === 'rotate180' || operation === 'rotate270') {
    const turns = operation === 'rotateCCW' || operation === 'rotate270' ? 3 : operation === 'rotate180' ? 2 : 1;
    for (let i = 0; i < turns; i++) [x, y] = [-y, x];
  } else if (operation === 'mirrorX') x = -x;
  else if (operation === 'mirrorY') y = -y;
  return Object.entries(SIDE_VECTORS).find(([, s]) => s.x === x && s.y === y)[0];
}

/** A net label's side of its wire and its alignment after the world-space
 *  operation that carries its anchor and wire: `{ netSide, align }`. The side
 *  turns with the drawing, and a left or right alignment -- the edge kept
 *  toward a stub's terminal (core/stubs.js) -- follows that edge, so a
 *  mirrored stub's label still reaches back to its terminal. Turned upright,
 *  where the text cannot face that edge, the label aligns to its wire. */
export function transformNetLabelPlacement({ netSide = null, align = 'parent' } = {}, operation) {
  const side = turnVector(SIDE_VECTORS[netSide || 'above'], operation);
  if (align !== 'left' && align !== 'right') return { netSide: side, align };
  const edge = turnVector(SIDE_VECTORS[align], operation);
  return { netSide: side, align: edge === 'left' || edge === 'right' ? edge : 'parent' };
}

/** Compose a component's local transform with a world-space D4 operation.
 * Brute-force matching keeps mirror ordering identical to geometry.js and is
 * easier to audit than a collection of reflection parity cases. */
export function transformComponentWorld(transform, center, operation = 'rotate') {
  const origin = transformWorldPoints([{ x: transform.x, y: transform.y }], center, operation)[0];
  const basis = (x, y) => applyTransform(transform, x, y);
  // Do not use transformWorldPoints for the unit basis: its grid snap is
  // correct for wire points but can collapse a one-unit orientation probe.
  const worldOp = (p) => {
    let x = p.x - center.x; let y = p.y - center.y;
    if (operation === 'rotate' || operation === 'rotateCCW' || operation === 'rotate180' || operation === 'rotate270') {
      const turns = operation === 'rotateCCW' || operation === 'rotate270' ? 3 : operation === 'rotate180' ? 2 : 1;
      for (let i = 0; i < turns; i++) [x, y] = [-y, x];
    }
    else if (operation === 'mirrorX') x = -x;
    else if (operation === 'mirrorY') y = -y;
    return { x: x + center.x, y: y + center.y };
  };
  const p0 = worldOp({ x: transform.x, y: transform.y });
  const p1 = worldOp(basis(1, 0));
  const p2 = worldOp(basis(0, 1));
  let best = null;
  let bestScore = Infinity;
  for (const rotation of [0, 90, 180, 270]) for (const mirrorX of [false, true]) for (const mirrorY of [false, true]) {
    const t = { x: origin.x, y: origin.y, rotation, mirrorX, mirrorY };
    const q0 = applyTransform(t, 0, 0);
    const q1 = applyTransform(t, 1, 0);
    const q2 = applyTransform(t, 0, 1);
    const score = (q1.x - q0.x - (p1.x - p0.x)) ** 2 + (q1.y - q0.y - (p1.y - p0.y)) ** 2 +
      (q2.x - q0.x - (p2.x - p0.x)) ** 2 + (q2.y - q0.y - (p2.y - p0.y)) ** 2;
    if (score < bestScore) {
      best = t;
      bestScore = score;
      if (score === 0) break;
    }
  }
  return best || { ...transform, x: origin.x, y: origin.y };
}

/** Stable snapshot of the world positions that anchor a physical net. A
 * component transform can change its body or an unrelated terminal without
 * moving any terminal on a particular net; that net's authored geometry must
 * then remain untouched. */
export function netTerminalPositionKey(circuit, net) {
  return net.terminals.map((terminal) => {
    const component = circuit.components.get(terminal.comp);
    const point = component?.terminalWorld(terminal.term);
    return `${terminal.comp}.${terminal.term}:${point?.x},${point?.y}`;
  }).sort().join('|');
}

/** `rotation` as 0, 90, 180, or 270: a symbol has no other angle. */
function quarterTurns(rotation) {
  return ((Math.round((Number(rotation) || 0) / 90) % 4) + 4) % 4 * 90;
}

let _uid = 0;
function uid() {
  return `x${(_uid++).toString(36)}${Date.now().toString(36).slice(-4)}`;
}

/** Parse a terminal reference string like "R1.a" -> {comp, term}. */
export function parseTermRef(s) {
  const idx = s.lastIndexOf('.');
  if (idx <= 0 || idx === s.length - 1) throw new Error(`invalid terminal ref "${s}" (expected "REFDES.TERM")`);
  return { comp: s.slice(0, idx), term: s.slice(idx + 1) };
}

export { stripMathDelimiters };

// A `$` that is not escaped (`\$` is a dollar sign).
const DOLLAR = /(?<!\\)\$/g;

/**
 * Whether a text mixes plain words and inline TeX (`Edge after $f_s/2$
 * delay`): two unescaped `$` on one line, and not one formula wholly in
 * `$...$` or `$$...$$`.
 */
export function hasInlineMath(value) {
  const source = String(value ?? '').trim();
  const whole = source.startsWith('$$') && source.endsWith('$$') && source.length >= 4 ? source.slice(2, -2)
    : source.startsWith('$') && source.endsWith('$') && source.length >= 2 ? source.slice(1, -1) : null;
  if (whole !== null && !whole.match(DOLLAR)) return false;
  return source.split(/\r?\n/).some((line) => (line.match(DOLLAR) || []).length >= 2);
}

/**
 * One line of mixed text as TeX: its `$...$` parts as they are, the words
 * around them as `\text{}` (spaces kept, `\$` a dollar sign). A lone `$`
 * left over stays text.
 */
export function inlineMathTex(line) {
  const parts = String(line).split(DOLLAR);
  if (parts.length % 2 === 0) parts.splice(-2, 2, `${parts.at(-2)}$${parts.at(-1)}`);
  return parts.map((part, i) => {
    if (i % 2) return part;
    if (!part) return '';
    // Braces can end the \text early: kept as their escaped forms' glyphs.
    const words = part.replace(/\\\$/g, '$').replace(/[{}]/g, (brace) => (brace === '{' ? '\u2774' : '\u2775')).replace(/ /g, '\u00a0');
    return `\\text{${words}}`;
  }).join('');
}

/** A compact source approximation used for grid-snapped math label bounds.
 * TeX command names must not make an equation's box wider than the glyphs
 * they produce in MathML. This is deliberately a metric helper, not a TeX
 * evaluator; rendering remains the authoritative MathML representation. */
function mathTextForMetrics(value) {
  let source = stripMathDelimiters(value);
  const symbols = {
    parallel: '||', vert: '|', Vert: '||', cdot: '·', times: '×', pm: '±', mp: '∓',
    infty: '∞', approx: '≈', le: '≤', ge: '≥', neq: '≠', to: '→', gg: '≫',
    // A LaTeX quad is approximately one em. The metric uses half-width
    // spaces, so two spaces reserve the right amount of label width.
    quad: '  ', qquad: '    ',
  };
  let previous;
  do {
    previous = source;
    source = source
      .replace(/\\frac\{((?:[^{}]|\{[^{}]*\})*)\}\{((?:[^{}]|\{[^{}]*\})*)\}/g, '($1/$2)')
      .replace(/\\sqrt\{((?:[^{}]|\{[^{}]*\})*)\}/g, '√($1)')
      // A bar is above its letters and takes no width.
      .replace(/\\(?:mathrm|text|operatorname|overline|bar)\{((?:[^{}]|\{[^{}]*\})*)\}/g, '$1');
  } while (source !== previous);
  source = source
    .replace(/\\(?:left|right|middle)\s*/g, '')
    .replace(/\\[,;!]\s*/g, '')
    .replace(/\\([|])/g, '$1')
    .replace(/\\([A-Za-z]+)/g, (_, name) => symbols[name] || GREEK_LOWER[name] || GREEK_UPPER[name] || name);
  return source;
}

/** Keep parallel-resistance bars unambiguous in persisted math-label source.
 * A bare `||` is convenient to type, but TeX parses it as two independent
 * delimiters (and browsers can add operator spacing).  Store the escaped
 * spelling so editing, JSON, and SVG export all agree on `\|\|`. */
function normalizeMathSource(value) {
  return String(value ?? '')
    .replace(/\\parallel/g, '\\|\\|')
    .replace(/(^|[^\\])\|\|/g, '$1\\|\\|');
}

/**
 * Component identifiers remain compact and unambiguous in connectivity refs
 * (`M1.g`), but the editor also accepts textbook-style numeric subscripts in
 * rename fields (`M_{1}`). Keep the identifier canonical when letting the
 * label renderer provide the subscript typography.
 */
/** Interface pins: an owned name label that also names the pin's net. */
export const INTERFACE_PIN_TYPES = new Set(['input', 'output', 'inputoutput', 'port']);

export function normalizeComponentRefdes(value, { signs = true } = {}) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  // Component identity is stored without TeX punctuation. Flattening the
  // explicit script runs means `M_{2}` and `M2` address the same connectivity
  // id, but still allows a label such as `R_{D}` to be used as the
  // presentation source for the canonical id `RD`.
  const runs = parseLabelRuns(raw);
  // Superscript is presentation-only and must not silently become part of a
  // component identity. A raised sign (`V_{IN}^{+}`) reads as a plain one. Explicit subscript markup is the supported textbook
  // spelling for names.
  if (runs.some((run) => run.super && !(signs && /^[+\-\u2212\u2013]$/.test(run.text.trim())))) return raw;
  const text = runs.map((run) => run.text).join('');
  // A bus pin's bit range (`D[3:0]`, `D<3:0>`) folds into the identity as
  // `D_3_0`; the label and the net it names keep the range as written.
  return (signs ? signWords(text) : text).replace(BUS_RANGE_SUFFIX, '_$1_$2');
}

/** The sign that ends a name or a word of it, as letters: the ports of a
 *  differential pair, `VIN+` and `VIN-`, are the parts `VIN_p` and `VIN_n`.
 *  A hyphen between two words is no sign. */
const signWords = (text) => text.replace(/([A-Za-z0-9])([+\-\u2212\u2013])(?![A-Za-z0-9])/g, (_, before, sign) => `${before}_${sign === '+' ? 'p' : 'n'}`);

const BUS_RANGE_SUFFIX = /\s*[[<]\s*(\d+)\s*:\s*(\d+)\s*[\]>]$/;

const IDENTITY = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The identity a typed component name gives its part. A descriptive name
 *  (`2-stage opamp`) keeps its text as the label; its identity joins the
 *  words with `_`, and one led by a digit takes the SPICE subcircuit prefix:
 *  `X2_stage_opamp`. Stored refdes and net-side renames stay strict
 *  (normalizeComponentRefdes): only a name typed for a part is loosened. */
export function componentNameIdentity(value) {
  const strict = normalizeComponentRefdes(value);
  return joinedIdentity(strict);
}

function joinedIdentity(strict) {
  if (!strict || IDENTITY.test(strict) || parseLabelRuns(strict).some((run) => run.super)) return strict;
  const joined = strict.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  if (!joined) return strict;
  return /^[A-Za-z]/.test(joined) ? joined : `X${joined}`;
}

/** Whether the name `text` is the name of the part `refdes`. A design from
 *  before the signs counted can hold `VIN+` as the part `VIN`: it keeps it. */
export function namesComponent(text, refdes) {
  const id = String(refdes);
  return componentNameIdentity(text) === id || joinedIdentity(normalizeComponentRefdes(text, { signs: false })) === id;
}

/** Return the persisted display source for a component name. Numeric default
 * names use textbook subscript notation (`M_{1}`), when an explicitly
 * formatted source such as `R_{D}` is preserved when it denotes the same
 * canonical component id. */
export function componentLabelText(refdes, source = null) {
  const canonical = normalizeComponentRefdes(refdes);
  const supplied = source === null || source === undefined ? '' : String(source).trim();
  if (supplied && normalizeComponentRefdes(supplied) === canonical && (/[_^]\{/.test(supplied) || BUS_RANGE_SUFFIX.test(supplied))) return supplied;
  // A descriptive name is its own display source.
  if (supplied && supplied !== canonical && namesComponent(supplied, canonical)) return supplied;
  // Interface voltage ports use a two-part textbook name: the voltage
  // marker stays on the baseline when the direction/index is subscripted
  // (VI1 -> V_{I1}, VO2 -> V_{O2}, VIO3 -> V_{IO3}).
  const voltagePort = canonical.match(/^V(IO|I|O)(\d+)$/);
  if (voltagePort) return `V_{${voltagePort[1]}${voltagePort[2]}}`;
  const numeric = canonical.match(/^([A-Za-z]+)(\d+)$/);
  return numeric ? `${numeric[1]}_{${numeric[2]}}` : canonical;
}

/** Compare a label's source text with a raw component refdes.  This treats
 * `M1` and `M_{1}` as the same instance label, but does not mistake a
 * superscript or a custom marker label for the refdes. */
function labelMatchesRefdes(text, refdes) {
  return namesComponent(text, normalizeComponentRefdes(refdes));
}

/**
 * A free-floating or component-owned text label. The label's ANCHOR is always
 * a grid point. The rendered box is derived from the tight text bounds, then
 * expanded so BOTH dimensions are even multiples of a grid square (2, 4, 6
 * ... cells). Free and owned labels are centered on the anchor; net labels use
 * the anchor as their electrical attachment point and place one box edge on it.
 * Changing text resizes the box when retaining that attachment relationship.
 * Owned labels ("instance labels", for example M1 on a transistor) live in local
 * component space through `offset` and follow the owner's transform.
 */
const finite = (value) => Number.isFinite(value);
const round = (value, digits = 4) => Number(value.toPrecision(digits));

/** The largest picture a document keeps, as data URL text. */
export const MAX_IMAGE_DATA = 4 * 1024 * 1024;
/** The most pictures the notes keep (`Circuit#pictures`). */
export const MAX_NOTE_PICTURES = 64;

/** Whether `src` is a picture that a document keeps: a PNG, JPEG, or WebP
 *  data URL (raster only: an SVG can carry script), not too long. */
const isImageData = (src) => typeof src === 'string' && src.length <= MAX_IMAGE_DATA && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(src);

/** A pasted picture as saved: its data (`isImageData`) and its width over
 *  height; null otherwise. */
export function normalizeImage(image) {
  const src = image?.src;
  const aspect = Number(image?.aspect);
  if (!isImageData(src)) return null;
  if (!(aspect > 0) || !Number.isFinite(aspect)) return null;
  const name = pictureName(image?.name);
  return { src, aspect, ...(name ? { name } : {}) };
}

/** A picture's name on the drawing, as the notes place it (`![[name]]`):
 *  one line of at most 60 characters, without the brackets and bar an
 *  embed is written with. */
export function pictureName(value) {
  return typeof value === 'string' ? value.replace(/[[\]|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim() : '';
}

/** The pictures the notes place, as saved: one no longer placed is left out. */
function picturesJSON(notes, pictures) {
  const kept = Object.fromEntries(notePictureIds(notes).filter((id) => pictures?.[id]).map((id) => [id, pictures[id]]));
  return Object.keys(kept).length ? { pictures: kept } : {};
}

/** The notes' pictures as saved (`Circuit#pictures`): their data
 *  (`isImageData`) by number, at most MAX_NOTE_PICTURES. */
function normalizePictures(value) {
  const out = {};
  for (const [id, src] of Object.entries(value && typeof value === 'object' ? value : {}).slice(0, MAX_NOTE_PICTURES)) {
    if (/^\d{1,6}$/.test(id) && isImageData(src)) out[id] = src;
  }
  return out;
}

/**
 * The timing diagram as the design keeps it (`Circuit#timing`,
 * timing-diagram.js): the settings a drawn diagram's labels carry (slot,
 * gaps, arrows, marks, spans, breaks), one time, and its rows in order, each a
 * drawn name label's `timing` with its name (`source`). No rows: the design
 * has none. Null when it is not kept (a design from before: the drawn
 * diagram is read instead).
 */
export function normalizeTimingSpec(spec) {
  if (!spec || typeof spec !== 'object' || !Array.isArray(spec.rows)) return null;
  const { phase, bits, values, hold, height, analog, shift, signal, color, part, item, ...settings } = normalizeTiming({ ...spec, phase: '-' });
  const rows = spec.rows.slice(0, 64).flatMap((row) => {
    const timing = normalizeTiming(row);
    if (!timing || typeof row.source !== 'string' || !row.source.trim()) return [];
    const { slot, gaps, lead, arrows, marks, spans, breaks, analog: curve, busWave: bar, part: kind, item: index, ...own } = timing;
    return [{ source: row.source.slice(0, 200), ...own }];
  });
  return { ...settings, rows };
}

/** A kept timing diagram (normalizeTimingSpec) whose row `from` has the name
 *  `source` and its key `to`. The arrows, marks, spans, and non-overlap pairs
 *  on the row go with it. */
export function renamedTimingRow(spec, from, to, source) {
  const row = (key) => (samePhase(key, from) ? to : key);
  const edge = (ref) => ({ ...ref, row: row(ref.row) });
  const ends = (item) => ({ ...item, from: edge(item.from), to: edge(item.to) });
  return normalizeTimingSpec({
    ...spec,
    rows: spec.rows.map((item) => (samePhase(item.phase, from) ? { ...item, source, phase: to } : item)),
    ...(Array.isArray(spec.gaps) ? { gaps: spec.gaps.map((pair) => pair.map(row)) } : {}),
    ...(spec.arrows ? { arrows: spec.arrows.map(ends) } : {}),
    ...(spec.spans ? { spans: spec.spans.map(ends) } : {}),
    ...(spec.marks ? { marks: spec.marks.map(edge) } : {}),
  });
}

/** A timing diagram row's data, as saved: its phase, its own wave (1s and
 * 0s), the slot width in cells, which phases are kept from overlapping
 * (`gaps`), its edge shift, and whether it is a signal of the diagram's own
 * rather than a switch phase (`signal`); null when unusable. */
function normalizeTiming(timing) {
  if (!timing || typeof timing !== 'object' || typeof timing.phase !== 'string' || !timing.phase) return null;
  const bits = typeof timing.bits === 'string' && /^[01]*$/.test(timing.bits) ? timing.bits.slice(0, 512) : '';
  const slot = Math.max(1, Math.min(64, Math.round(Number(timing.slot)) || 4));
  // Non-overlap: absent for the default pairs, false for none, or the pairs
  // of phases kept apart.
  const gaps = timing.gaps === false ? false
    : Array.isArray(timing.gaps) ? timing.gaps.filter((pair) => Array.isArray(pair) && pair.length === 2 && pair.every((key) => typeof key === 'string')).map(([a, b]) => [a.slice(0, 200), b.slice(0, 200)])
      : undefined;
  // Edge shifts in whole cells, earlier negative (timing-diagram.js).
  const cells = (value) => Math.max(-8, Math.min(8, Math.round(Number(value)) || 0));
  const shift = timing.shift && typeof timing.shift === 'object' ? { fall: cells(timing.shift.fall), rise: cells(timing.shift.rise) } : null;
  // Arrows, marks and spans on the diagram's edges: an edge is a row (its
  // phase key) and the slot boundary it changes at.
  const edge = (ref) => (ref && typeof ref === 'object' && typeof ref.row === 'string' && ref.row && Number.isInteger(ref.at) && ref.at >= 0 && ref.at <= 1024
    ? { row: ref.row.slice(0, 200), at: ref.at } : null);
  const list = (value, item) => (Array.isArray(value) ? value.slice(0, 64).map(item).filter(Boolean) : []);
  const pair = (value) => {
    const [from, to] = [edge(value?.from), edge(value?.to)];
    return from && to ? { from, to } : null;
  };
  // Arrows, marks and spans can carry a color, a palette token.
  const tint = (value) => (colorToken(value?.color) ? { color: colorToken(value.color) } : {});
  // Arrows and spans can carry text.
  const withText = (value) => {
    const ends = pair(value);
    return ends ? { ...ends, text: typeof value.text === 'string' ? value.text.slice(0, 200) : '', ...tint(value) } : null;
  };
  const arrows = list(timing.arrows, withText).map(({ text, ...arrow }) => (text ? { ...arrow, text } : arrow));
  const marks = list(timing.marks, (value) => { const at = edge(value); return at && { ...at, ...tint(value) }; });
  const spans = list(timing.spans, withText);
  // Breaks: the slot each leaves time out of, through each row immediately or
  // through each row (`rows`).
  const breaks = list(timing.breaks, (value) => (Number.isInteger(value?.at) && value.at >= 0 && value.at <= 1024
    ? { at: value.at, ...(value.rows === true ? { rows: true } : {}) } : null));
  // A drawn arrow, mark, span or break (or a span's or an arrow's text) says which it is.
  const part = ['arrow', 'mark', 'span', 'break', 'note', 'arrow-note', 'legend'].includes(timing.part) && Number.isInteger(timing.item) && timing.item >= 0 ? timing.part : null;
  // An analog row: its values (-1..1) at the slots' starts, null where
  // unset, whether they hold through the slot; any row's height in cells
  // (even, from 2).
  const level = (value) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Math.max(-1, Math.min(1, Math.round(Number(value) * 1e4) / 1e4)) : null);
  const values = Array.isArray(timing.values) ? timing.values.slice(0, 512).map(level) : null;
  const height = Math.round(Number(timing.height));
  // The drawn analog curve (timing-diagram.js): [x, value] points from the
  // box's left edge, and the threshold marks' points.
  const pointList = (list) => (Array.isArray(list) ? list.slice(0, 2048)
    .filter((point) => Array.isArray(point) && point.length === 2 && Number.isFinite(Number(point[0])) && level(point[1]) !== null)
    .map(([x, v]) => [Number(x), level(v)]) : []);
  const analog = timing.analog && typeof timing.analog === 'object' ? {
    trace: pointList(timing.analog.trace),
    ...(timing.analog.bipolar === true ? { bipolar: true } : {}),
    ...(pointList(timing.analog.thresholds).length ? { thresholds: pointList(timing.analog.thresholds) } : {}),
  } : null;
  // A bus row: a letter or digit a slot, and the words those stand for.
  const bus = typeof timing.bus === 'string' && /^[A-Za-z0-9]+$/.test(timing.bus) ? timing.bus.slice(0, 512) : '';
  const words = bus && timing.words && typeof timing.words === 'object'
    ? Object.fromEntries(Object.entries(timing.words).filter(([symbol, word]) => /^[A-Za-z0-9]$/.test(symbol) && typeof word === 'string' && word.trim()).map(([symbol, word]) => [symbol, word.trim().slice(0, 200)]))
    : {};
  // The drawn bar (timing-diagram.js): where its value changes and its
  // texts, [center, text], from the box's left edge.
  const numbers = (list) => (Array.isArray(list) ? list.slice(0, 1024).map(Number).filter(Number.isFinite) : []);
  const busWave = timing.busWave && typeof timing.busWave === 'object' ? {
    changes: numbers(timing.busWave.changes),
    texts: (Array.isArray(timing.busWave.texts) ? timing.busWave.texts.slice(0, 1024) : [])
      .filter((item) => Array.isArray(item) && Number.isFinite(Number(item[0])) && typeof item[1] === 'string')
      .map(([x, text]) => [Number(x), text.slice(0, 200)]),
  } : null;
  return {
    phase: timing.phase.slice(0, 200),
    ...(bits ? { bits } : {}),
    ...(bus ? { bus } : {}),
    ...(Object.keys(words).length ? { words } : {}),
    ...(busWave ? { busWave } : {}),
    ...(values ? { values } : {}),
    ...(values && timing.hold === true ? { hold: true } : {}),
    ...(Number.isInteger(height) && height > 2 && height % 2 === 0 && height <= 16 ? { height } : {}),
    ...(analog ? { analog } : {}),
    slot,
    ...(gaps !== undefined ? { gaps } : {}),
    ...(timing.lead === false ? { lead: false } : {}),
    ...(shift && (shift.fall || shift.rise) ? { shift } : {}),
    ...(timing.signal === true ? { signal: true } : {}),
    // A row's color: a palette token, the name and the wave drawn in it.
    ...(colorToken(timing.color) ? { color: colorToken(timing.color) } : {}),
    ...(arrows.length ? { arrows } : {}),
    ...(marks.length ? { marks } : {}),
    ...(spans.length ? { spans } : {}),
    ...(breaks.length ? { breaks } : {}),
    ...(part ? { part, item: timing.item } : {}),
  };
}

/**
 * A plot annotation's data, as saved: the sketch's frequency range, its
 * magnitude and phase samples, the straight-line asymptote, the marked
 * frequencies and the quantity's name. Plain numbers only; a malformed
 * plot is dropped rather than drawn wrong.
 */
const MAX_PLOT_DECADES = 60;

export function normalizePlot(plot) {
  if (!plot || typeof plot !== 'object') return null;
  if (plot.kind === 'response') return normalizeResponsePlot(plot);
  if (plot.kind === 'swing') return normalizeSwingPlot(plot);
  if (plot.kind === 'step' || plot.kind === 'wave') return normalizeStepPlot(plot);
  if (plot.kind === 'locus') return normalizeLocusPlot(plot);
  if (plot.kind === 'data') return normalizeDataPlot(plot);
  const low = Number(plot.range?.low);
  const high = Number(plot.range?.high);
  const points = (Array.isArray(plot.points) ? plot.points : [])
    .filter((p) => finite(p?.w) && p.w > 0 && finite(p?.db) && finite(p?.phase))
    .map((p) => ({ w: round(p.w, 6), db: round(p.db), phase: round(p.phase) }));
  // The range is in decades (log10 ω), with a tick per decade: a span far
  // past any circuit's (a corrupt document) can draw without end.
  if (!finite(low) || !finite(high) || high <= low || high - low > MAX_PLOT_DECADES || points.length < 2) return null;
  const asymptote = (Array.isArray(plot.asymptote) ? plot.asymptote : [])
    .filter((p) => finite(p?.w) && p.w > 0 && finite(p?.db))
    .map((p) => ({ w: round(p.w, 6), db: round(p.db) }));
  const corners = (Array.isArray(plot.corners) ? plot.corners : [])
    .filter((corner) => finite(corner?.w) && corner.w > 0 && typeof corner.text === 'string')
    .map((corner) => ({ w: round(corner.w, 6), text: corner.text.slice(0, 40) }));
  const unity = plot.unityGain && finite(plot.unityGain.w) && finite(plot.unityGain.phase)
    ? { w: round(plot.unityGain.w, 6), phase: round(plot.unityGain.phase) } : null;
  return {
    range: { low, high },
    points,
    asymptote,
    corners,
    unityGain: unity,
    quantity: typeof plot.quantity === 'string' ? plot.quantity.slice(0, 40) : 'A_{v}',
    phase: plot.phase === true,
  };
}

/** The analysis's saved numbers, checked: finite coefficients by symbol
 *  name, and the Bode sketch's positive ratios. */
function normalizeAnalysisValues(value) {
  const coefficients = {};
  for (const [name, number] of Object.entries(value?.coefficients || {})) {
    if (/^[A-Za-z][\w]{0,40}$/.test(name) && Number.isFinite(number)) coefficients[name] = number;
  }
  const raw = value?.bode;
  const positive = (n) => (Number.isFinite(n) && n > 0 ? n : null);
  let bode = null;
  if (raw && typeof raw === 'object') {
    const multipliers = {};
    for (const [name, number] of Object.entries(raw.multipliers || {})) if (typeof name === 'string' && name.length <= 60 && positive(number)) multipliers[name] = number;
    // What one unit of g and of C stand for (S, F): the plots then read in hertz.
    const units = raw.units && positive(raw.units.g) && positive(raw.units.c) ? { g: raw.units.g, c: raw.units.c } : null;
    bode = { intrinsicGain: positive(raw.intrinsicGain), parasiticRatio: positive(raw.parasiticRatio), multipliers, ...(units ? { units } : {}) };
  }
  // The graph's frequency axis for s results: ω, f = ω/2π in hertz, or f/fs with s in units of 1/Ts.
  const sAxis = S_AXES.includes(value?.sAxis) ? value.sAxis : null;
  // Linked coefficients: a name following an expression of others (c_1 = b_1).
  const links = {};
  for (const [name, text] of Object.entries(value?.links || {})) {
    if (/^[A-Za-z][\w]{0,40}$/.test(name) && typeof text === 'string' && text.trim() && text.length <= 120) links[name] = text.trim();
  }
  // Coefficients written as fractions (rounded to m/n units): the text, kept
  // only when it is still the coefficient's number.
  const fractions = {};
  for (const [name, text] of Object.entries(value?.fractions || {})) {
    const match = typeof text === 'string' && text.match(/^(-?\d{1,7})\/(\d{1,7})$/);
    if (match && Number(match[2]) > 0 && Number.isFinite(coefficients[name]) && Math.abs(Number(match[1]) / Number(match[2]) - coefficients[name]) <= 1e-9 * Math.max(1, Math.abs(coefficients[name]))) fractions[name] = text;
  }
  // The signal band on the response graph: f0 and bw in f/fs.
  const rawBand = value?.band;
  const band = normalizeBand(rawBand);
  // The signal-flow mode's settings: output, sources' modes, the swing's source and frequency.
  const rawFlow = value?.flow;
  const text = (v) => (typeof v === 'string' ? v.slice(0, 200) : '');
  const limits = normalizeLimits(rawFlow?.limits);
  const flow = rawFlow && typeof rawFlow === 'object' ? {
    output: text(rawFlow.output),
    sources: Object.fromEntries(Object.entries(rawFlow.sources || {}).filter(([k, v]) => k.length <= 200 && (['input', 'zero'].includes(v) || (v && typeof v === 'object' && typeof v.constant === 'string'))).map(([k, v]) => [k, typeof v === 'object' ? { constant: v.constant.slice(0, 100) } : v])),
    swingInput: text(rawFlow.swingInput),
    swingFrequency: text(rawFlow.swingFrequency),
    ...(['phase', 'step', 'locus', 'swing', 'loop', 'time', 'spectrum', 'sweep'].includes(rawFlow.graphView) ? { graphView: rawFlow.graphView } : {}),
    // The graph runs past the sample rate.
    ...(rawFlow.past === true ? { past: true } : {}),
    // The simulations' jitter and clipping (analysis/circuit-limits.js).
    ...(limits ? { limits } : {}),
    ...(typeof rawFlow.loopAt === 'string' && rawFlow.loopAt ? { loopAt: rawFlow.loopAt.slice(0, 200) } : {}),
    ...(rawFlow.spectrum && typeof rawFlow.spectrum === 'object' ? { spectrum: { on: !!rawFlow.spectrum.on, amplitude: text(String(rawFlow.spectrum.amplitude ?? '-6')), ...(rawFlow.spectrum.frequency ? { frequency: text(String(rawFlow.spectrum.frequency)) } : {}) } } : {}),
    // The coefficient optimizer's setup (analysis/optimize-setup.js).
    ...(rawFlow.optimize && typeof rawFlow.optimize === 'object' ? { optimize: normalizeOptimizeSetup(rawFlow.optimize) } : {}),
  } : null;
  // The switched-capacitor mode's settings: its ports, the phase the
  // output is read at, and the capacitances' numbers for its plots.
  const rawSc = value?.sc;
  let sc = null;
  if (rawSc && typeof rawSc === 'object') {
    const values = {};
    for (const [name, number] of Object.entries(rawSc.values || {})) {
      if (/^[A-Za-z][\w]{0,40}$/.test(name) && Number.isFinite(number) && number > 0) values[name] = number;
    }
    sc = { input: text(rawSc.input), output: text(rawSc.output), readout: text(rawSc.readout), values };
    // Its kT/C noise: worked out with each Derive when on; the calculator's
    // fields as typed (a value per symbol, the temperature in Celsius, f_s).
    if (rawSc.noise === true) sc.noise = true;
    // The plates' strays: worked out with each Derive when on.
    if (rawSc.strays === true) sc.strays = true;
    const rawCalc = rawSc.calc;
    if (rawCalc && typeof rawCalc === 'object') {
      const field = (raw) => (typeof raw === 'string' ? raw.trim().slice(0, 60) : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : '');
      const calcValues = {};
      for (const [name, raw] of Object.entries(rawCalc.values || {})) {
        if (/^[A-Za-z][\w]{0,40}$/.test(name) && field(raw)) calcValues[name] = field(raw);
      }
      const calc = { values: calcValues, ...(field(rawCalc.celsius) ? { celsius: field(rawCalc.celsius) } : {}), ...(field(rawCalc.fs) ? { fs: field(rawCalc.fs) } : {}) };
      if (Object.keys(calcValues).length || calc.celsius || calc.fs) sc.calc = calc;
    }
  }
  // The logic mode's settings: the clock input, where the drawing leaves it open.
  const logic = value?.logic && typeof value.logic === 'object' && text(value.logic.clock) ? { clock: text(value.logic.clock) } : null;
  const synthesis = normalizeSynthesisValues(value?.synthesis);
  return { coefficients, bode, links, ...(Object.keys(fractions).length ? { fractions } : {}), ...(sAxis ? { sAxis } : {}), ...(band ? { band } : {}), ...(flow ? { flow } : {}), ...(sc ? { sc } : {}), ...(logic ? { logic } : {}), ...(synthesis ? { synthesis } : {}) };
}

/** The synthesis mode's table (logic-synthesis.js): input and output
 *  names, each output's values (0, 1, Z, -, one per row), the style, the
 *  allowed gates, and the most inputs a gate has. */
function normalizeSynthesisValues(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = (v) => (typeof v === 'string' && v.trim() && v.length <= 32 ? v.trim() : null);
  const inputs = (Array.isArray(raw.inputs) ? raw.inputs : []).map(name).filter(Boolean).slice(0, 8);
  const outputs = (Array.isArray(raw.outputs) ? raw.outputs : []).slice(0, 8).flatMap((output) => {
    const named = name(output?.name);
    if (!named) return [];
    const values = typeof output.values === 'string' ? output.values.toUpperCase().replace(/[^01Z-]/g, '').slice(0, 256) : '';
    return [{ name: named, values }];
  });
  if (!inputs.length && !outputs.length) return null;
  const styles = ['and-or', 'nand', 'or-and', 'nor'];
  const gates = ['inverter', 'and', 'nand', 'or', 'nor', 'xor', 'xnor'];
  return {
    inputs,
    outputs,
    style: styles.includes(raw.style) ? raw.style : 'and-or',
    gates: Array.isArray(raw.gates) ? gates.filter((gate) => raw.gates.includes(gate)) : gates,
    maxInputs: raw.maxInputs === 2 ? 2 : 3,
  };
}

/** The frequency axes of an s result besides ω, which is not saved. */
const S_AXES = ['normalized', 'hertz'];

function analysisValuesJSON(values) {
  const coefficients = values?.coefficients || {};
  const bode = values?.bode;
  const hasBode = bode && (bode.intrinsicGain || bode.parasiticRatio || Object.keys(bode.multipliers || {}).length || bode.units);
  const sAxis = S_AXES.includes(values?.sAxis);
  const links = values?.links || {};
  const fractions = values?.fractions || {};
  const band = normalizeBand(values?.band);
  const flow = values?.flow && (values.flow.output || Object.keys(values.flow.sources || {}).length || values.flow.swingInput || values.flow.swingFrequency || values.flow.graphView || values.flow.past || normalizeLimits(values.flow.limits) || values.flow.spectrum || values.flow.optimize) ? values.flow : null;
  const sc = values?.sc && (values.sc.input || values.sc.output || values.sc.readout || Object.keys(values.sc.values || {}).length || values.sc.noise || values.sc.calc) ? values.sc : null;
  const logic = values?.logic?.clock ? { clock: values.logic.clock } : null;
  const synthesis = normalizeSynthesisValues(values?.synthesis);
  if (!Object.keys(coefficients).length && !hasBode && !sAxis && !Object.keys(links).length && !band && !flow && !sc && !logic && !synthesis) return {};
  const fractionList = Object.entries(fractions).filter(([name, text]) => Number.isFinite(coefficients[name]) && typeof text === 'string');
  return { analysisValues: {
    ...(Object.keys(coefficients).length ? { coefficients: { ...coefficients } } : {}),
    ...(Object.keys(links).length ? { links: { ...links } } : {}),
    ...(fractionList.length ? { fractions: Object.fromEntries(fractionList) } : {}),
    ...(band ? { band } : {}),
    ...(flow ? { flow: { ...flow, sources: { ...flow.sources } } } : {}),
    ...(sc ? { sc: { ...sc, values: { ...sc.values }, ...(sc.calc ? { calc: { ...sc.calc, values: { ...sc.calc.values } } } : {}) } } : {}),
    ...(hasBode ? { bode: { ...bode, multipliers: { ...bode.multipliers }, ...(bode.units ? { units: { ...bode.units } } : {}) } } : {}),
    ...(sAxis ? { sAxis: values.sAxis } : {}),
    ...(logic ? { logic } : {}),
    ...(synthesis ? { synthesis } : {}),
  } };
}

/** A response trace's straight-line asymptote, `[{ f, db }]` (the phase in
 *  `db` on a phase plot, as its points keep it): its corners only, so a
 *  few dozen at most. */
function asymptoteOf(trace) {
  const points = (Array.isArray(trace?.asymptote) ? trace.asymptote : [])
    .filter((p) => finite(p?.f) && p.f > 0 && finite(p?.db)).slice(0, 200)
    .map((p) => ({ f: round(p.f, 6), db: round(p.db) }));
  return points.length > 1 ? { asymptote: points } : {};
}

/** A plot of several magnitude responses (signal-flow analysis): colored
 *  traces of dB against log frequency, each named by its TeX equation. */
function normalizeResponsePlot(plot) {
  const low = Number(plot.range?.low);
  const high = Number(plot.range?.high);
  if (!finite(low) || !finite(high) || high <= low || high - low > MAX_PLOT_DECADES) return null;
  const raw = (Array.isArray(plot.traces) ? plot.traces : []).slice(0, 18);
  const read = raw.map((trace, index) => ({
    index,
    label: typeof trace?.label === 'string' ? trace.label.slice(0, 400) : '',
    color: /^#[0-9a-f]{6}$/i.test(trace?.color || '') ? trace.color : '#3b74e0',
    // A Bode plot's phase of trace `phaseOf` (its points' `db` in degrees),
    // in a pane of its own: no legend entry, its trace's dash.
    ...(Number.isInteger(trace?.phaseOf) && trace.phaseOf >= 0 && trace.phaseOf < raw.length && trace.phaseOf !== index && !Number.isInteger(raw[trace.phaseOf]?.phaseOf) ? { phaseOf: trace.phaseOf } : {}),
    // A simulated spectrum drawn behind the curves.
    ...(trace?.background ? { background: true } : {}),
    // A held curve or spectrum, by its key: an update finds it again.
    ...(typeof trace?.hold === 'string' && trace.hold ? { hold: trace.hold.slice(0, 40) } : {}),
    ...traceEdits(trace),
    points: (Array.isArray(trace?.points) ? trace.points : [])
      .filter((p) => finite(p?.f) && p.f > 0 && finite(p?.db))
      .map((p) => ({ f: round(p.f, 6), db: round(p.db) })),
    // Its straight-line asymptote (a Bode plot's). It is drawn under it.
    ...asymptoteOf(trace),
  })).filter((trace) => trace.points.length > 1);
  // A phase whose trace went goes too; the rest renumbered.
  const kept = new Set(read.filter((t) => t.phaseOf === undefined).map((t) => t.index));
  const live = read.filter((t) => t.phaseOf === undefined || kept.has(t.phaseOf));
  const at = new Map(live.map((t, i) => [t.index, i]));
  const traces = live.map(({ index: _index, ...t }) => (t.phaseOf === undefined ? t : { ...t, phaseOf: at.get(t.phaseOf) }));
  if (!traces.length || traces.every((t) => t.phaseOf !== undefined)) return null;
  const band = (Array.isArray(plot.band) ? plot.band : []).filter((f) => finite(f) && f > 0).slice(0, 2).map((f) => round(f, 6));
  return panedPlot({ kind: 'response', axis: plot.axis === 'normalized' || plot.axis === 'hz' ? plot.axis : 'relative', range: { low, high }, ...ownScales(plot), traces, ...(band.length ? { band } : {}), ...(plot.quantity === 'phase' ? { quantity: 'phase' } : {}), ...(plot.units === 'dBFS' ? { units: 'dBFS' } : {}), ...markersOf(plot), ...(['loop', 'spectrum'].includes(plot.role) ? { role: plot.role } : {}), ...(plot.symbol === 'T' ? { symbol: 'T' } : {}), ...sourceOf(plot), ...scaledView(plot), ...extraOf(plot, { positiveX: plot.xScale !== 'linear' }), ...cursorsOf(plot) }, plot);
}

/**
 * What the plot settings changed on a trace an analysis draws, kept through
 * an update (data-plot.js writePlot): the name the legend shows instead of
 * the analysis's (`name`, plain text, $...$ math in it), a color chosen
 * (`keepColor`), and `hidden` (kept, but neither drawn nor in the legend).
 */
function traceEdits(trace) {
  const name = typeof trace?.name === 'string' ? trace.name.trim().slice(0, 400) : '';
  return {
    ...(name ? { name } : {}),
    ...(trace?.keepColor ? { keepColor: true } : {}),
    ...(trace?.hidden ? { hidden: true } : {}),
  };
}

/** What a plot was drawn from, so it can be drawn again at new numbers:
 *  a loop plot's signal, a root locus's coefficient. */
function sourceOf(plot) {
  return typeof plot.source === 'string' && plot.source ? { source: plot.source.slice(0, 200) } : {};
}

/** A plot's own axis limits, `view: { x: [low, high], y: [low, high] }` in
 *  its data's units (an x range of frequencies is positive): the zoom it
 *  was annotated at. It stays through updates. Either axis can be left out. */
function viewOf(plot, { positiveX = false, positiveY = false } = {}) {
  const pair = (v, positive) => (Array.isArray(v) && v.length === 2 && v.every(finite) && v[0] < v[1] && (!positive || v[0] > 0) ? [round(v[0], 9), round(v[1], 9)] : null);
  const x = pair(plot.view?.x, positiveX);
  const y = pair(plot.view?.y, positiveY);
  return x || y ? { view: { ...(x ? { x } : {}), ...(y ? { y } : {}) } } : {};
}

/** An analysis plot's zoom, as its axes can show it: a log axis is positive. */
function scaledView(plot) {
  const { x, y } = paneScales(paneLayout({ ...plot, panes: undefined }).panes[0]);
  return viewOf(plot, { positiveX: x === 'log', positiveY: y === 'log' });
}

/** `normal` (a plot normalized but for its panes) with the subplots
 *  `plot` names (plot-panes.js): a data plot's panes with axes of their
 *  own, `axis` checking them; an analysis plot's with their scales. */
function panedPlot(normal, plot, { axis = null } = {}) {
  const view = (source, pane) => {
    const scales = paneScales(pane);
    return viewOf(source || {}, { positiveX: scales.x === 'log', positiveY: scales.y === 'log' });
  };
  const panes = readPanes({ ...plot, kind: normal.kind, cursors: normal.cursors }, traceIdCount(normal), { axis, view });
  // The first pane after compacting can have other scales, or the usual ones.
  const { xScale: _x, yScale: _y, ...bare } = normal;
  return { ...(panes.panes ? bare : normal), ...panes };
}

/** The most traces added to an analysis plot from files (`plot.extra`),
 *  as many as a data plot draws. */
export const MAX_PLOT_EXTRA = MAX_DATA_TRACES;

/** Traces added to an analysis plot from files: `extra: [{ label, color,
 *  points: [[x, y]] }]` in the plot's own units (on a response's log axis x is
 *  a positive frequency), to six digits, as many as a data plot's. Updating the
 *  plot from its analysis keeps them. */
function extraOf(plot, { positiveX = false } = {}) {
  const read = (Array.isArray(plot.extra) ? plot.extra : []).slice(0, MAX_PLOT_EXTRA).map((trace) => ({
    label: typeof trace?.label === 'string' ? trace.label.slice(0, 400) : '',
    color: /^#[0-9a-f]{6}$/i.test(trace?.color || '') ? trace.color : '#3b74e0',
    ...traceLook(trace),
    points: (Array.isArray(trace?.points) ? trace.points : [])
      .filter((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]) && (!positiveX || p[0] > 0)).map((p) => [round(p[0], 6), round(p[1], 6)]),
  }));
  const fitted = fitPoints(read.map((trace) => trace.points));
  const extra = read.map((trace, i) => ({ ...trace, points: fitted[i] })).filter((trace) => trace.points.length > 1);
  return extra.length ? { extra } : {};
}

/** A plot's marked frequencies: `{ f, label }`, a few. */
function markersOf(plot) {
  const markers = (Array.isArray(plot.markers) ? plot.markers : []).filter((m) => finite(m?.f) && m.f > 0).slice(0, 4)
    .map((m) => ({ f: round(m.f, 6), label: typeof m.label === 'string' ? m.label.slice(0, 80) : '' }));
  return markers.length ? { markers } : {};
}

/** A root-locus plot (signal-flow analysis): the swept poles, the current ones. */
function normalizeLocusPlot(plot) {
  const point = (p) => finite(p?.re) && finite(p?.im);
  const points = (Array.isArray(plot.points) ? plot.points : []).filter(point).slice(0, 6000)
    .map((p) => ({ re: round(p.re, 5), im: round(p.im, 5), t: finite(p.t) ? Math.max(0, Math.min(1, round(p.t, 3))) : 1 }));
  if (!points.length) return null;
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  return panedPlot({
    kind: 'locus',
    variable: plot.variable === 'z' ? 'z' : 's',
    parameter: text(plot.parameter, 60) || 'k',
    label: text(plot.label, 400),
    color: /^#[0-9a-f]{6}$/i.test(plot.color || '') ? plot.color : '#3b74e0',
    // Its one curve's edits (traceEdits): a locus is never hidden.
    ...(({ hidden: _hidden, ...edits }) => edits)(traceEdits(plot)),
    from: finite(plot.from) ? plot.from : 1,
    to: finite(plot.to) ? plot.to : 1,
    points,
    current: (Array.isArray(plot.current) ? plot.current : []).filter(point).slice(0, 64).map((p) => ({ re: round(p.re, 5), im: round(p.im, 5) })),
    crossings: (Array.isArray(plot.crossings) ? plot.crossings : []).filter((c) => finite(c?.k) && ['stable', 'unstable'].includes(c.becomes)).slice(0, 8).map((c) => ({ k: round(c.k, 5), becomes: c.becomes })),
    ...sourceOf(plot),
    ...extraOf(plot),
    ...cursorsOf(plot),
  }, plot);
}

/** A step-response plot (signal-flow analysis): colored traces of output
 *  against time (samples, or the coefficients' time), sampled ones as stairs. */
function normalizeStepPlot(plot) {
  const low = Number(plot.range?.low);
  const high = Number(plot.range?.high);
  if (!finite(low) || !finite(high) || high <= low) return null;
  const traces = (Array.isArray(plot.traces) ? plot.traces : []).slice(0, 8).map((trace) => ({
    label: typeof trace?.label === 'string' ? trace.label.slice(0, 400) : '',
    color: /^#[0-9a-f]{6}$/i.test(trace?.color || '') ? trace.color : '#3b74e0',
    ...(trace?.stairs ? { stairs: true } : {}),
    ...traceEdits(trace),
    points: (Array.isArray(trace?.points) ? trace.points : []).filter((p) => finite(p?.t) && finite(p?.y)).slice(0, 4000).map((p) => ({ t: round(p.t, 6), y: round(p.y, 6) })),
  })).filter((trace) => trace.points.length > 1);
  if (!traces.length) return null;
  // A waveform (the time-domain plot's) is drawn as a step response is, in time.
  return panedPlot({ kind: plot.kind === 'wave' ? 'wave' : 'step', unit: plot.unit === 'n' ? 'n' : 't', range: { low, high }, ...ownScales(plot), traces, ...scaledView(plot), ...extraOf(plot), ...cursorsOf(plot) }, plot);
}

/** The most points a plot keeps of its traces from files, all of them
 *  together: one trace can have them all, or many share them. A file with
 *  more rows is read each Nth row (`plot.every`), as its reader chooses. */
export const MAX_PLOT_POINTS = 160000;

/** The least N whose each Nth point of each of traces `lengths` long
 *  keeps `max` points in all; 1 when they fit. */
export function leastEvery(lengths, max = MAX_PLOT_POINTS) {
  let every = Math.max(1, Math.ceil(lengths.reduce((sum, n) => sum + n, 0) / max));
  while (lengths.reduce((sum, n) => sum + Math.ceil(n / every), 0) > max) every += 1;
  return every;
}

/**
 * Each of `lists` (a trace's points) as it is, but past `max` points in
 * all (a design file written by hand): each Nth point of each, N the
 * least that fits (leastEvery), so traces of the same length keep the
 * same rows. Nothing is otherwise thinned or smoothed.
 */
function fitPoints(lists, max = MAX_PLOT_POINTS) {
  const every = leastEvery(lists.map((points) => points.length), max);
  return every === 1 ? lists : lists.map((points) => points.filter((_, i) => i % every === 0));
}

/** How a file's or an expression's trace is drawn (`draw`, expression-trace.js
 *  TRACE_DRAWS: line when left out), and the expression it came from. */
function traceLook(trace) {
  const expr = normalizeExpr(trace?.expr);
  return { ...(trace?.draw === 'stairs' || trace?.draw === 'stems' ? { draw: trace.draw } : {}), ...(expr ? { expr } : {}) };
}

/** A data plot (columns read from a file, csv-data.js): its traces as
 *  [x, y] points to six digits, its axes' names and scales, the file's name
 *  to read it again from, and `every`: the file read each Nth row. */
function normalizeDataPlot(plot) {
  const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const axis = (a) => ({ label: text(a?.label, 200), scale: a?.scale === 'log' ? 'log' : 'linear' });
  const read = (Array.isArray(plot.traces) ? plot.traces : []).slice(0, MAX_DATA_TRACES).map((trace) => ({
    label: text(trace?.label, 400),
    color: /^#[0-9a-f]{6}$/i.test(trace?.color || '') ? trace.color : '#3b74e0',
    ...traceLook(trace),
    points: (Array.isArray(trace?.points) ? trace.points : [])
      .filter((p) => Array.isArray(p) && finite(p[0]) && finite(p[1])).map((p) => [round(p[0], 6), round(p[1], 6)]),
  }));
  const fitted = fitPoints(read.map((trace) => trace.points));
  const traces = read.map((trace, i) => ({ ...trace, points: fitted[i] })).filter((trace) => trace.points.length > 1);
  if (!traces.length) return null;
  const x = axis(plot.x);
  const y = axis(plot.y);
  const file = text(plot.file, 200);
  const every = Number.isInteger(plot.every) && plot.every > 1 && plot.every <= 1e6 ? plot.every : null;
  return panedPlot({ kind: 'data', ...(file ? { file } : {}), ...(every ? { every } : {}), x, y, traces, ...viewOf(plot, { positiveX: x.scale === 'log', positiveY: y.scale === 'log' }), ...cursorsOf(plot), ...sweepOf(plot.sweep, traces) }, plot, { axis });
}

/** The most sweeps a sweep plot names (the held ones and the live one). */
const MAX_SWEEP_RUNS = 8;

/**
 * A data plot annotated from the signal-flow Sweep (sweep-plot.js): what
 * Update plot runs again and its settings edit. `{ name, measures: [key], count, runs: [{
 * from, to, points, log, input, amplitude, frequency, samples, values? }] }`
 * -- the coefficient swept, the measures shown, how many of the plot's
 * traces are the sweep's (the first ones), and each sweep drawn, the held
 * ones with the coefficients they differ from the last in (`values`), the
 * last the live one, at the coefficients now. `traces` are the plot's
 * (heldDifferences).
 */
function sweepOf(sweep, traces = []) {
  if (!sweep || typeof sweep !== 'object' || typeof sweep.name !== 'string' || !/^[A-Za-z][\w]{0,40}$/.test(sweep.name)) return {};
  const runs = (Array.isArray(sweep.runs) ? sweep.runs : []).slice(-MAX_SWEEP_RUNS).map((run) => {
    const values = {};
    for (const [name, number] of Object.entries(run?.values || {})) if (/^[A-Za-z][\w]{0,40}$/.test(name) && finite(number)) values[name] = number;
    const points = Math.round(Number(run?.points));
    if (!finite(run?.from) || !finite(run?.to) || run.from === run.to || !(points >= 2 && points <= 201)) return null;
    if (!finite(run.amplitude) || !finite(run.frequency) || run.frequency < 0 || !(Number.isInteger(run.samples) && run.samples >= 256 && run.samples <= 65536)) return null;
    return {
      from: run.from, to: run.to, points, log: run.log === true,
      input: typeof run.input === 'string' ? run.input.slice(0, 200) : '',
      amplitude: run.amplitude, frequency: run.frequency, samples: run.samples,
      ...(run.values ? { values } : {}),
    };
  });
  if (!runs.length || runs.some((run) => !run)) return {};
  const measures = (Array.isArray(sweep.measures) ? sweep.measures : []).filter((key) => typeof key === 'string' && key.length <= 200).slice(0, 40);
  const count = Math.round(Number(sweep.count));
  if (!measures.length || !(count >= 1 && count <= 8)) return {};
  return { sweep: { name: sweep.name, measures, count, runs: heldDifferences(sweep.name, runs, measures.length, traces.slice(0, count)) } };
}

/**
 * The held runs of a sweep plot annotated before a held run kept only the
 * coefficients it differs in: those kept each coefficient, the swept one
 * too. Each keeps the ones its traces' names give as `name = number` at
 * its number (`k_2 = 2`, sweep-plot.js heldNotes). The traces are the
 * runs' in turn, `perRun` each, where there are as many; else any trace
 * naming the number counts.
 */
function heldDifferences(name, runs, perRun, traces) {
  const notes = (trace) => String(trace.label).split(',\\ ');
  const whole = traces.length === runs.length * perRun;
  return runs.map((run, r) => {
    if (!run.values || !Object.hasOwn(run.values, name) || r === runs.length - 1) return run;
    const named = new Set((whole ? traces.slice(r * perRun, (r + 1) * perRun) : traces).flatMap(notes));
    const values = Object.fromEntries(Object.entries(run.values).filter(([key, number]) => key !== name && named.has(`${key} = ${numberText(number)}`)));
    return { ...run, values };
  });
}

/** A swing plot (signal-flow simulation): colored traces of each net's
 *  peak (dBFS) against the input amplitude (dBFS); an overloaded run is null. */
function normalizeSwingPlot(plot) {
  const low = Number(plot.range?.low);
  const high = Number(plot.range?.high);
  if (!finite(low) || !finite(high) || high <= low || high - low > 200) return null;
  const traces = (Array.isArray(plot.traces) ? plot.traces : []).slice(0, 12).map((trace) => ({
    label: typeof trace?.label === 'string' ? trace.label.slice(0, 400) : '',
    color: /^#[0-9a-f]{6}$/i.test(trace?.color || '') ? trace.color : '#3b74e0',
    points: (Array.isArray(trace?.points) ? trace.points : [])
      .filter((p) => finite(p?.a) && (p.db === null || finite(p.db)))
      .map((p) => ({ a: round(p.a), db: p.db === null ? null : round(p.db) })),
    ...(trace?.stepped ? { stepped: true } : {}),
    ...(trace?.tone ? { tone: true } : {}),
    ...traceEdits(trace),
  })).filter((trace) => trace.points.length > 1);
  if (!traces.length) return null;
  return panedPlot({ kind: 'swing', range: { low, high }, ...ownScales(plot), traces, ...scaledView(plot), ...extraOf(plot), ...cursorsOf(plot) }, plot);
}

export class LabelInstance {
  constructor(circuit, opts = {}) {
    this.circuit = circuit;
    this.id = opts.id || uid();
    this.kind = isShapeKind(opts.kind) ? opts.kind : 'label';
    this.netId = opts.netId !== undefined && opts.netId !== null && opts.netId !== '' ? String(opts.netId) : null;
    this.connectorId = opts.connectorId !== undefined && opts.connectorId !== null && opts.connectorId !== '' ? String(opts.connectorId) : null;
    this.connectorT = Number.isFinite(opts.connectorT) ? opts.connectorT : null;
    this.parent = opts.parent || null;
    // Owned labels can carry a symbol-specific role. Signal input signs use
    // this subtype so they remain ordinary component children for transforms,
    // copying, styling, and deletion without masquerading as the refdes label.
    this.role = opts.role || null;
    this.signalTerminal = opts.signalTerminal || null;
    this.selectable = opts.selectable !== false;
    this.roleError = null;
    if (this.netId && opts.owner) this.roleError = 'label cannot have both netId and owner';
    if (this.kind !== 'label' && (this.netId || opts.owner || this.parent || this.connectorId)) throw new Error('annotations cannot have owners, nets, or connectors');
    if (this.parent && (this.netId || opts.owner || this.connectorId)) throw new Error('child labels cannot have owners, nets, or connectors');
    if (this.connectorId && this.netId) throw new Error('label cannot have both connectorId and netId');
    // Math as made (an equation); a free label whose text mixes words and
    // `$...$` is math too when it does (`math`).
    // A table on the drawing (tabular.js): its text a Markdown table, drawn
    // and measured as math is, its cells' `$...$` math.
    this.tabular = this.kind === 'label' && !this.netId && !opts.owner && opts.tabular === true;
    this._math = !!opts.math || this.tabular;
    // Browser-rendered text metrics are runtime-only. The deterministic
    // character-width estimate remains the fallback for headless/CLI use,
    // when the web renderer can replace it with actual SVG/MathML bounds.
    this._renderedTextBounds = null;
    // Persist the grid-sized measured footprint (`mathBox`, with its name for the
    // math labels it began with), rather than browser glyph metrics, so
    // loading does not temporarily move aligned text when the live renderer
    // prepares its fresh measurement. Plain text keeps one too where its
    // place hangs on its width (keepsMeasuredBox): measured again against
    // the estimate instead, it can step a cell on each reopen.
    const mathBox = opts.mathBox;
    this._mathBox = mathBox
      && [mathBox.w, mathBox.h].every((size) => Number.isFinite(size) && size >= 2 * GRID && size % (2 * GRID) === 0)
      ? { w: mathBox.w, h: mathBox.h } : null;
    this._text = opts.text !== undefined
      ? (this._math && !this.tabular ? normalizeMathSource(opts.text) : String(opts.text))
      : 'label';
    // Net labels and a part's own label face what they name; other text centers.
    this.align = LABEL_ALIGNS.includes(opts.align) ? opts.align
      : this.netId || (opts.owner && !opts.role) ? 'parent' : 'center';
    this.style = {
      color: opts.style?.color || DEFAULT_INK,
      lineStyle: opts.style?.lineStyle || 'solid',
      width: opts.style?.width || 'normal',
      bold: opts.style?.bold !== false,
      italic: opts.style?.italic !== false,
      // Monospace text is the exception, saved only when on.
      ...(opts.style?.mono ? { mono: true } : {}),
      // A plot drawn in black, its traces told apart by dash, as a new
      // plot is; one without it (from before) draws them in their colors.
      ...(opts.style?.blackTraces ? { blackTraces: true } : {}),
      ...(['arrow', 'line'].includes(this.kind)
        ? { arrowhead: normalizeArrowhead(opts.style?.arrowhead, defaultArrowhead(this.kind)) }
        : {}),
    };
    this.drawOrder = Number.isFinite(opts.drawOrder) ? opts.drawOrder : 0;
    this.owner = this.netId ? null : (opts.owner || null);
    const ownerComponent = this.owner ? circuit.components.get(this.owner) : null;
    this.referenceLocal = isReferenceMarker(ownerComponent)
      ? opts.referenceLocal !== false
      : null;
    this.offset = this.owner && opts.offset ? { x: snap(opts.offset.x), y: snap(opts.offset.y) } : null;
    const rawPoints = ['arrow', 'line'].includes(this.kind) && Array.isArray(opts.points) ? opts.points : null;
    const points = rawPoints?.map((point) => snapPoint(point?.x || 0, point?.y || 0)) || [];
    const p = points[0] || snapPoint(opts.x || 0, opts.y || 0);
    this.anchor = { x: p.x, y: p.y };
    const e = points.at(-1) || (opts.end ? snapPoint(opts.end.x, opts.end.y) : p);
    this.end = { x: e.x, y: e.y };
    this.points = ['arrow', 'line'].includes(this.kind) ? (points.length ? points : [{ ...p }, { ...e }]) : null;
    // A two-point arrow can be drawn as a curve between its ends
    // (curvedArrowGeometry), as a timing diagram's arrows are.
    this.curve = this.kind === 'arrow' && opts.curve === true && this.points.length === 2;
    // A bent arrow or line (bendTo): three points. It is drawn as one smooth bow
    // from the first to the last through the middle one (bentCurve).
    this.bent = ['arrow', 'line'].includes(this.kind) && opts.bent === true && this.points.length === 3 && !this.curve;
    const textPoint = opts.textAnchor ? snapPoint(opts.textAnchor.x, opts.textAnchor.y) : { x: snap((p.x + e.x) / 2), y: snap((p.y + e.y) / 2) };
    this.textAnchor = { x: textPoint.x, y: textPoint.y };
    // A box can carry a Bode sketch (bode-figure.js) drawn in its place.
    this.plot = this.kind === 'box' && opts.plot ? normalizePlot(opts.plot) : null;
    // A box can carry a pasted picture drawn in its place, at its own aspect.
    this.image = this.kind === 'box' && opts.image ? normalizeImage(opts.image) : null;
    // A box can carry a parts table (parts-table.js). The table is drawn from the parts
    // it lists; its box is then the table's size (syncTableBox).
    this.table = this.kind === 'box' && opts.table ? normalizePartsTable(opts.table) : null;
    // A plain box can be drawn as a circle (an ellipse in its box, a circle
    // when it is square); it is a box in each other way.
    this.shape = this.kind === 'box' && !this.plot && !this.image && !this.table && opts.shape === 'circle' ? 'circle' : null;
    // A plain box can be stacked (box-stack.js): copies of its outline behind it.
    this.stack = this.kind === 'box' && !this.plot && !this.image && !this.table && !this.shape ? normalizeStack(opts.stack) : null;
    // A timing diagram's name or wave (timing-diagram.js) remembers its row.
    this.timing = normalizeTiming(opts.timing);
    // What a tool annotated is a figure (figures.js): its identity.
    this.figure = normalizeFigure(opts.figure);
    // A math table's column alignment (render.js mathTableHtml): l, c, r each.
    this.columns = this._math && typeof opts.columns === 'string' && /^[lcr]{1,16}$/.test(opts.columns) ? opts.columns : null;
    const net = this.netId ? circuit.nets.get(this.netId) : null;
    this.netSide = this.netId && ['above', 'below', 'left', 'right'].includes(opts.netSide)
      ? opts.netSide
      : net ? circuit._defaultNetLabelSide(net, this.anchor) : this.netId ? 'above' : null;
  }

  /** Drawn as math: made so (an equation), or a free label's text (a box's
   *  caption too) wholly in `$...$`, or mixing words and inline `$...$`. */
  get math() {
    // A net's name can be math as any label's text: wholly in TeX
    // ($V_{\mathrm{out}}$), or words and inline TeX mixed.
    if (this.netId) return isTexSource(this.text) || hasInlineMath(this.text);
    // The name of a part is math when all of it is, for example $\overline{UP}$.
    return this._math || (this.kind === 'label' && (isTexSource(this._text) || (!this.owner && hasInlineMath(this._text))));
  }

  set math(value) {
    this._math = !!value;
  }

  /** The TeX a math label draws, without its delimiters: a mixed text's
   *  lines each as inlineMathTex makes them. */
  mathSource() {
    if (hasInlineMath(this.text)) return this.text.split(/\r?\n/).map(inlineMathTex).join('\n');
    return stripMathDelimiters(this.text);
  }

  get text() {
    if (this.netId) return this.circuit.nets.get(this.netId)?.name || '';
    return this._text;
  }

  set text(value) {
    if (this.netId && this.circuit?.nets.has(this.netId)) {
      const net = this.circuit.renameNet(this.netId, value);
      this.circuit._markReferenceLabelsLocal?.(net);
    }
    else {
      const next = this._math ? normalizeMathSource(value) : String(value);
      // A switch's label is its phase, math or not.
      if (this.owner && !this.role && this.circuit._syncSwitchLabel(this.owner, next)) return;
      if (this.owner && !this.role && !this.math && this.circuit._syncComponentLabel(this.owner, next)) return;
      if (this.owner && !this.role && this.circuit._syncReferenceMarkerLabel(this.owner, next)) return;
      this._text = next;
      this.circuit.invalidateRoutingCache();
    }
  }

  isNetLabel() {
    return !!this.netId;
  }

  setNetId(netId) {
    this.circuit.invalidateRoutingCache();
    this.netId = netId === null || netId === undefined || netId === '' ? null : String(netId);
    if (this.netId) {
      this.owner = null;
      this.offset = null;
      const net = this.circuit.nets.get(this.netId);
      if (!this.netSide && net) this.netSide = this.circuit._defaultNetLabelSide(net, this.anchor);
    } else {
      this.netSide = null;
    }
    return this;
  }
  anchorWorld() {
    if (this.parent && this.circuit.labels.has(this.parent)) {
      return { x: this.anchor.x, y: this.anchor.y };
    }
    if (this.owner) {
      const c = this.circuit.components.get(this.owner);
      if (c) return applyTransform(c.transform, this.offset?.x || 0, this.offset?.y || 0);
    }
    return { x: this.anchor.x, y: this.anchor.y };
  }

  /** Tight width (world units) of the rendered text line. Sub/superscript runs
   *  render smaller (0.62 em) so they contribute less width to the box. */
  textWidth() {
    if (this._renderedTextBounds?.w > 0) return this._renderedTextBounds.w;
    // A monospace glyph is 0.6 em, whatever the character.
    const glyph = this.style?.mono ? () => 0.6 * labelFontSize(this.style.width) : charWidth;
    const widths = (source) => labelRunLines(source).map((line) => line.reduce((width, r) => {
      const scale = r.sub || r.super ? 0.62 : 1;
      return width + [...r.text].reduce((sum, ch) => sum + glyph(ch) * scale, 0);
    }, 0));
    const rows = this.mathTableRows();
    if (rows) {
      // A table (render.js mathTableHtml): its columns side by side, each as
      // wide as its widest cell, apart as the table sets them.
      const columns = [];
      let across = 0;
      for (const cells of rows) {
        if (!cells) continue;
        const each = cells.map((cell) => Math.max(0, ...widths(mathTextForMetrics(cell))));
        if (each.length === 1) across = Math.max(across, each[0]);
        else each.forEach((width, index) => { columns[index] = Math.max(columns[index] || 0, width); });
      }
      const gap = (this.columns || this.tabular ? 1.2 : 0) * labelFontSize(this.style?.width);
      return Math.max(across, columns.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, columns.length - 1));
    }
    return Math.max(...widths(this.math ? mathTextForMetrics(this.mathSource()) : this.text), 0);
  }

  /** A math table's rows (render.js mathTableHtml): each its cells, a rule
   *  null; null when the label is no table (no `columns`, and no line with
   *  two cells or a rule). */
  mathTableRows() {
    // A Markdown table: its heading, a rule, its rows; a cell's math as its TeX.
    if (this.tabular) {
      const table = parseTabular(this._text);
      if (!table) return null;
      const [head, ...body] = table.rows;
      const cells = (row) => row && row.map((cell) => cellText(cell).replace(/\$/g, ''));
      return [cells(head), null, ...body.map(cells)];
    }
    if (!this._math || hasInlineMath(this.text)) return null;
    const lines = stripMathDelimiters(this.text).split(/\r?\n/);
    const cells = (line) => line.split(/(?<!\\)&/);
    if (!this.columns && !lines.some((line) => line.trim() === '\\hline' || cells(line).length > 1)) return null;
    return lines.map((line) => (line.trim() === '\\hline' ? null : cells(line)));
  }

  /** Rich-text runs of this label's explicit source text. */
  runs() {
    return parseLabelRuns(this.text);
  }

  /** Tight height (world units) of the rendered text line. */
  textHeight() {
    if (this._renderedTextBounds?.h > 0) return this._renderedTextBounds.h;
    if (this.math) {
      const source = this.mathSource();
      // MathML scripts and fractions need more ascent/descent than ordinary
      // label tspans. The renderer adds a small internal inset as well.
      // A simple fraction needs a four-cell content box before the outer
      // two-cell math margin. Nodal-analysis equations can contain several
      // nested fractions; reserve additional rows based on the fraction count
      // so the foreignObject never clips a denominator. Math labels can also
      // contain explicit newlines (used by the compact assumptions annotation).
      const lineHeight = (line) => {
        const fractions = (line.match(/\\frac/g) || []).length;
        if (fractions >= 9) return LABEL_CAP_H * 9.2;
        if (fractions >= 4) return LABEL_CAP_H * 6.2;
        if (fractions > 0) return LABEL_CAP_H * 3.2;
        if (/\\(?:sqrt|sum|int)|[_^]/.test(line)) return LABEL_CAP_H * 2.2;
        return LABEL_CAP_H * 1.7;
      };
      const rows = this.mathTableRows();
      // A table's rows are bands 1.75 em tall at least, its rules on their
      // edges (render.js mathTableHtml); an aligned equation's lines are
      // apart, its rules thin.
      if (rows && (this.columns || this.tabular)) {
        const em = labelFontSize(this.style?.width);
        // A table on the drawing also has a rule above it and below it. A
        // table with columns adds these rules as rows, if its text has no rule there.
        const edges = this.tabular ? 2 * TABLE_RULE_ROOM_EM * em
          : ((rows[0] === null ? 0 : 1) + (rows.at(-1) === null ? 0 : 1)) * TABLE_RULE_ROOM_EM * em;
        return edges + rows.reduce((height, cells) => height + (cells ? Math.max(1.75 * em, lineHeight(cells.join(' '))) : TABLE_RULE_ROOM_EM * em), 0);
      }
      if (rows) return rows.reduce((height, cells) => height + (cells ? lineHeight(cells.join(' ')) : LABEL_CAP_H * 0.6), 0)
        + (rows.length - 1) * 0.3 * labelFontSize(this.style?.width);
      return source.split(/\r?\n/).reduce((height, line) => height + lineHeight(line), 0);
    }
    return LABEL_CAP_H + (Math.max(1, this.text.split('\n').length) - 1) * LABEL_LINE_ADVANCE;
  }

  /** Even number of grid cells >= 2 needed to hold the text horizontally. */
  colWidth() {
    if (!this._renderedTextBounds && this._mathBox) return this._mathBox.w / GRID;
    // Screen-to-world transforms can return 320.00001 for a 320-unit box.
    // Avoid adding two whole cells for sub-pixel measurement noise.
    const tolerance = this._renderedTextBounds ? 0.001 : 0;
    // Aligned text keeps its full inset from the aligned edge: the box grows
    // rather than squeezing the gap, so the gap looks the same on each label.
    // Measured math also keeps its padding on the far side; unmeasured math
    // reserves whole cells below instead.
    // A table is centered in its box, the box's rounding shared by both
    // sides; it keeps no inset.
    const aligned = this.textAlign() !== 'center' && !this.tabular;
    const inset = !aligned ? 0
      : !this.math ? LABEL_ALIGN_INSET
        : this._renderedTextBounds ? LABEL_ALIGN_INSET + MATH_LABEL_PAD : 0;
    let n = Math.ceil((this.textWidth() + inset - tolerance) / GRID);
    // MathML font metrics are not available in the model layer.  Reserve one
    // grid cell on each side of math labels so wide glyphs, stretchy
    // delimiters, and browser-specific font shaping do not hit the box edge.
    if (this.math && !this._renderedTextBounds) n += 2;
    // Round outward to the nearest even number of grid cells. This keeps the
    // anchor centered when allowing measured browser glyphs to define the
    // tight content size instead of relying on a font heuristic.
    return Math.max(2, Math.ceil(n / 2) * 2);
  }

  /** Even number of grid cells >= 2 needed to hold the text vertically. */
  rowHeight() {
    if (!this._renderedTextBounds && this._mathBox) return this._mathBox.h / GRID;
    const tolerance = this._renderedTextBounds ? 0.001 : 0;
    let n = Math.ceil((this.textHeight() - tolerance) / GRID);
    if (this.math && !this._renderedTextBounds) n += 2;
    return Math.max(2, Math.ceil(n / 2) * 2);
  }

  /** Whether the measured box is saved with the label: each math label,
   *  and plain text the editor keeps an edge of when it is measured (a free
   *  annotation aligned left or right, or captioning an arrow or box). */
  keepsMeasuredBox() {
    if (this.math) return true;
    return this.kind === 'label' && !this.owner && !this.netId && (!!this.parent || this.textAlign() !== 'center');
  }

  /** Whether a browser has measured the text (setRenderedTextBounds): a
   *  math label's width is then exact, else only estimated from its TeX. */
  textMeasured() {
    return !!this._renderedTextBounds;
  }

  /** Install a tight browser-measured text rectangle in world units. */
  setRenderedTextBounds(width, height) {
    const w = Number(width);
    const h = Number(height);
    if (!(w > 0) || !(h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) return false;
    const previous = this._renderedTextBounds;
    if (previous && Math.abs(previous.w - w) < 0.01 && Math.abs(previous.h - h) < 0.01) return false;
    this._renderedTextBounds = { w, h };
    this.circuit.invalidateRoutingCache();
    return true;
  }

  /** What a text measurement depends on: the same text in the same face
   *  measures the same. */
  textMetricsKey() {
    const { width, bold, italic, mono } = this.style;
    return `${this.kind}|${this.math ? 'math' : 'text'}|${width}|${bold}|${italic}|${!!mono}|${this.text}`;
  }

  /** Drop only the runtime browser measurement and keep the persisted math
   * footprint. A label that must measure again (the math font has just
   * arrived, say) still reports the saved box until it does, so the position
   * it was aligned to stays the reference. */
  clearMeasuredTextBounds() {
    if (!this._renderedTextBounds) return false;
    this._renderedTextBounds = null;
    this.circuit.invalidateRoutingCache();
    return true;
  }

  /** Drop each measurement, for new text or a new face. `restyle` (the
   *  same text in another face) makes the last measured box, not the
   *  placement estimate, the one whose aligned edge the new measurement
   *  keeps: the estimate differs from it, so the label can creep a step
   *  each time the face is toggled. */
  clearRenderedTextBounds({ restyle = false } = {}) {
    if (!this._renderedTextBounds && !this._mathBox) return false;
    // The last measured box, so the editor can keep an edge that was flush
    // against a parent arrow or box when the new text is measured.
    this._boxBeforeEdit = this.bbox();
    this._restyled = restyle;
    this._renderedTextBounds = null;
    this._mathBox = null;
    this.circuit.invalidateRoutingCache();
    return true;
  }

  /** A timing diagram's break drawn by this box (timingBreakGeometry):
   *  down its middle, a cell past the waves when it runs through each
   *  row, a little past its row when through each. */
  timingBreak() {
    const box = rectFromPoints([this.anchor, this.end]);
    const each = this.timing?.breaks?.[this.timing.item]?.rows;
    return timingBreakGeometry(box.x + box.w / 2, box.y, box.y + box.h, each ? {} : { reach: GRID });
  }

  /** The points a shape's geometry stays within: a curve's control points
   *  too, which hold it. */
  shapePoints() {
    const points = this.points?.length ? this.points : [this.anchor, this.end];
    if (this.isBent()) return bentPolyline(points);
    if (!this.curve) return points;
    const curve = curvedArrowGeometry(points[0], points[1]);
    return curve ? [curve.start, curve.c1, curve.c2, curve.end] : points;
  }

  /** A parts table's layout, its box made to fit it: the table is drawn
   *  from the parts, so its size follows theirs, from its top-left corner. */
  syncTableBox() {
    if (!this.table) return null;
    // bbox() asks on each hit test: laid out again only when what it shows changed.
    const key = partsTableKey(this.circuit, this.table, this.style?.width);
    if (this._tableLayout?.key !== key) this._tableLayout = { key, layout: partsTableLayout(this.circuit, this.table, { width: this.style?.width }) };
    const { layout } = this._tableLayout;
    const x = Math.min(this.anchor.x, this.end.x);
    const y = Math.min(this.anchor.y, this.end.y);
    this.anchor = { x, y };
    this.end = { x: x + layout.w, y: y + layout.h };
    return layout;
  }

  bbox() {
    if (this.table) this.syncTableBox();
    if (this.kind === 'arrow') {
      const points = this.shapePoints();
      const x = Math.min(...points.map((point) => point.x));
      const y = Math.min(...points.map((point) => point.y));
      const x1 = Math.max(...points.map((point) => point.x));
      const y1 = Math.max(...points.map((point) => point.y));
      return { x, y, w: Math.max(GRID, x1 - x), h: Math.max(GRID, y1 - y) };
    }
    if (this.kind === 'box') {
      const x = Math.min(this.anchor.x, this.end.x);
      const y = Math.min(this.anchor.y, this.end.y);
      return { x, y, w: Math.max(GRID, Math.abs(this.end.x - this.anchor.x)), h: Math.max(GRID, Math.abs(this.end.y - this.anchor.y)) };
    }
    if (this.kind === 'line') {
      const points = this.shapePoints();
      const x0 = Math.min(...points.map((point) => point.x));
      const y0 = Math.min(...points.map((point) => point.y));
      const x1 = Math.max(...points.map((point) => point.x));
      const y1 = Math.max(...points.map((point) => point.y));
      return { x: x0, y: y0, w: Math.max(GRID, x1 - x0), h: Math.max(GRID, y1 - y0) };
    }
    const a = this.anchorWorld();
    const w = this.colWidth() * GRID;
    const h = this.rowHeight() * GRID;
    if (this.netId) {
      if (this.netSide === 'below' || this.netSide === 'above' || !this.netSide) {
        // Along a wire, left- or right-aligned text keeps the edge a two-cell
        // box can have and grows away from it: a stub's label edge stays on
        // its terminal (core/stubs.js).
        const y = this.netSide === 'below' ? a.y : a.y - h;
        if (this.align === 'right') return { x: a.x + GRID - w, y, w, h };
        if (this.align === 'left') return { x: a.x - GRID, y, w, h };
      }
      if (this.netSide === 'below') return { x: a.x - w / 2, y: a.y, w, h };
      if (this.netSide === 'left') return { x: a.x - w, y: a.y - h / 2, w, h };
      if (this.netSide === 'right') return { x: a.x, y: a.y - h / 2, w, h };
      return { x: a.x - w / 2, y: a.y - h, w, h };
    }
    // Beside its part, a 'parent' label keeps the edge a two-cell box can
    // have against the part, and grows away from it.
    const side = this.align === 'parent' ? this.besideOwner() : null;
    if (side === 'left') return { x: a.x + GRID - w, y: a.y - h / 2, w, h };
    if (side === 'right') return { x: a.x - GRID, y: a.y - h / 2, w, h };
    return { x: a.x - w / 2, y: a.y - h / 2, w, h };
  }

  /** 'left' or 'right' when this owned label sits beside its part: its anchor
   * is past that side of the part's box and within its height. Else null. */
  besideOwner() {
    const component = this.owner ? this.circuit.components.get(this.owner) : null;
    if (!component) return null;
    const a = this.anchorWorld();
    const b = component.bboxWorld();
    // A size label sits under the name label, below the part's height, and
    // still grows away from the part.
    if (this.role !== MOS_SIZE_ROLE && this.role !== PART_VALUE_ROLE && !(a.y > b.y && a.y < b.y + b.h)) return null;
    if (a.x < b.x) return 'left';
    if (a.x > b.x + b.w) return 'right';
    return null;
  }

  /** The alignment the text is drawn with: 'parent' resolved toward the part
   * or, for a net label at the side of a wire, toward the wire. */
  textAlign() {
    if (this.align !== 'parent') return this.align;
    const side = this.netId ? this.netSide : this.besideOwner();
    return side === 'left' ? 'right' : side === 'right' ? 'left' : 'center';
  }

  /**
   * The rectangle the label visibly covers, for framing a drawing: the text
   * itself rather than its grid-rounded box, and a shape's own geometry.
   * A math label not yet measured by a browser falls back to its box.
   */
  inkRect() {
    if (this.kind === 'arrow' || this.kind === 'line') return rectFromPoints(this.shapePoints());
    if (this.kind === 'box') {
      if (this.table) this.syncTableBox();
      // A timing diagram's break reaches past what it cuts.
      if (this.timing?.part === 'break') return rectUnion([rectFromPoints([this.anchor, this.end]), this.timingBreak().rect]);
      if (this.stack) return rectUnion(stackRects(rectFromPoints([this.anchor, this.end]), this.stack));
      return rectFromPoints([this.anchor, this.end]);
    }
    const b = this.bbox();
    const align = this.textAlign();
    if (this.math) {
      const measured = this._renderedTextBounds;
      // Unmeasured, the text is about as wide as the browser draws its
      // estimate (a quarter over it), against the aligned side's inset, which
      // mathLabelSvg always keeps.
      if (!measured) {
        const h = Math.min(b.h, this.textHeight());
        if (align !== 'left' && align !== 'right') {
          const w = Math.min(b.w, this.textWidth() * MATH_WIDTH_DRAWN + 2 * MATH_LABEL_PAD);
          return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
        }
        const w = Math.min(b.w - LABEL_ALIGN_INSET, this.textWidth() * MATH_WIDTH_DRAWN + 2 * MATH_LABEL_PAD);
        return { x: align === 'left' ? b.x + LABEL_ALIGN_INSET : b.x + b.w - LABEL_ALIGN_INSET - w, y: b.y + (b.h - h) / 2, w, h };
      }
      // Where mathLabelSvg's padded flex box puts the content.
      const side = Math.max(MATH_LABEL_PAD, Math.min(LABEL_ALIGN_INSET, b.w - measured.w - MATH_LABEL_PAD));
      const x = align === 'left' ? b.x + side
        : align === 'right' ? b.x + b.w - side - measured.w
          : b.x + (b.w - measured.w) / 2;
      return { x, y: b.y + (b.h - measured.h) / 2, w: measured.w, h: measured.h };
    }
    const { x, y, anchor } = this.textPos();
    const w = this.textWidth();
    const size = labelFontSize(this.style.width);
    const lines = Math.max(1, this.text.split('\n').length);
    // Capitals and superscripts above the baseline; descenders and the
    // shifted subscripts below it.
    const top = y - 0.75 * size;
    const bottom = y + (lines - 1) * LABEL_LINE_ADVANCE + 0.3 * size;
    const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    return { x: left, y: top, w, h: bottom - top };
  }

  /**
   * Where to draw the text and its text-anchor so the text is horizontally
   * aligned within the box (left/center/right) and vertically centered in it.
   * Returns {x, y, anchor} for an SVG <text> element.
   */
  textPos() {
    const b = this.bbox();
    const centerX = b.x + b.w / 2;
    const centerY = b.y + b.h / 2;
    const inset = this.alignInset();
    const align = this.textAlign();
    let x, anchor;
    if (align === 'left') {
      x = b.x + inset;
      anchor = 'start';
    } else if (align === 'right') {
      x = b.x + b.w - inset;
      anchor = 'end';
    } else {
      x = centerX;
      anchor = 'middle';
    }
    // Baseline sits below the box center so the cap height is vertically
    // centered on the label box, including side-attached net labels.
    const lineCount = Math.max(1, this.text.split('\n').length);
    const y = centerY - ((lineCount - 1) * LABEL_LINE_ADVANCE) / 2 + LABEL_CAP_H / 2;
    return { x, y, anchor };
  }

  setText(text) {
    if (this.netId) {
      const net = this.circuit.renameNet(this.netId, text);
      this.circuit._markReferenceLabelsLocal?.(net);
    } else {
      const next = this._math && !this.tabular ? normalizeMathSource(text) : String(text);
      if (this.owner && !this.role && this.circuit._syncSwitchLabel(this.owner, next)) return;
      if (this.owner && !this.role && !this.math && this.circuit._syncComponentLabel(this.owner, next)) return;
      if (this.owner && !this.role && this.circuit._syncReferenceMarkerLabel(this.owner, next)) return;
      this._text = next;
      if (this.role === PLOT_LEGEND_ROLE) this.circuit._syncPlotLegendText(this);
      this.clearRenderedTextBounds();
      this.circuit.invalidateRoutingCache();
    }
  }
  setColor(color) {
    const previous = this.style.color;
    this.style.color = color;
    for (const child of this.circuit.labels.values()) {
      if (child.parent === this.id && child.style.color === previous) child.style.color = color;
    }
    return this;
  }


  /** Side gap for left/right text: half a cell, never pushing text past the far box edge. */
  alignInset() {
    if (this.textAlign() === 'center') return 0;
    return Math.max(0, Math.min(LABEL_ALIGN_INSET, this.bbox().w - this.textWidth()));
  }

  setAlign(a) {
    if (a === 'parent' && !this.owner && !this.netId) return;
    if (LABEL_ALIGNS.includes(a)) this.align = a;
  }

  /** The alignment a label starts with, and returns to when cycled. */
  defaultAlign() {
    return this.netId || (this.owner && !this.role) ? 'parent' : 'center';
  }

  moveTo(wx, wy) {
    wx = snap(wx);
    wy = snap(wy);
    if (isShapeKind(this.kind)) {
      const dx = wx - this.anchor.x;
      const dy = wy - this.anchor.y;
      this.anchor = { x: wx, y: wy };
      this.end = { x: this.end.x + dx, y: this.end.y + dy };
      if (this.points) this.points = this.points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
      this.textAnchor = { x: this.textAnchor.x + dx, y: this.textAnchor.y + dy };
      for (const label of this.circuit.labels.values()) {
        if (label.parent === this.id) label.anchor = { x: label.anchor.x + dx, y: label.anchor.y + dy };
      }
      this.circuit.invalidateRoutingCache();
      return;
    }
    if (this.netId && !this.circuit.netLabelFits(this, { x: wx, y: wy })) {
      throw new Error('a net label must touch its net\'s wire');
    }
    if (this.connectorId && typeof this.circuit.moveConnectorLabel === 'function') {
      this.circuit.moveConnectorLabel(this, wx, wy);
      return;
    }
    if (this.owner) {
      const c = this.circuit.components.get(this.owner);
      if (c) {
        const lo = inverseTransform(c.transform, wx, wy);
        this.offset = { x: snap(lo.x), y: snap(lo.y) };
        this.circuit.invalidateRoutingCache();
        return;
      }
    }
    this.anchor = { x: wx, y: wy };
    this.circuit.invalidateRoutingCache();
  }

  /** Resize a box annotation to a world rectangle. Its text and child labels
   * keep their place relative to the box: on each axis a point stays at its
   * distance from whichever of the near edge, center, or far edge it was
   * closest to, so a title above the box, a caption in a corner, and centered
   * text all read the same after the resize. Labels outside the box on one
   * side (a graph's legend) move together, one shift for the group, so they
   * keep their spacing instead of each following its own reference. */
  resizeBox(rect) {
    // A parts table is the size of what it lists; an analog wave the size
    // of its row.
    if (this.kind !== 'box' || this.table || this.timing?.analog || this.timing?.busWave || this.timing?.part === 'break') return false;
    const next = { x0: snap(rect.x), y0: snap(rect.y), x1: snap(rect.x + rect.w), y1: snap(rect.y + rect.h) };
    if (next.x1 <= next.x0 || next.y1 <= next.y0) return false;
    const prev = {
      x0: Math.min(this.anchor.x, this.end.x), x1: Math.max(this.anchor.x, this.end.x),
      y0: Math.min(this.anchor.y, this.end.y), y1: Math.max(this.anchor.y, this.end.y),
    };
    // A picture keeps its proportions: the side dragged sets the size, the
    // other follows (to the nearest cell), from the edges that stayed put.
    if (this.image) {
      const aspect = this.image.aspect;
      const widthLed = (next.x1 - next.x0) !== (prev.x1 - prev.x0) || (next.y1 - next.y0) === (prev.y1 - prev.y0);
      let w = next.x1 - next.x0;
      let h = next.y1 - next.y0;
      if (widthLed) h = Math.max(GRID, snap(w / aspect));
      else w = Math.max(GRID, snap(h * aspect));
      if (next.x0 !== prev.x0 && next.x1 === prev.x1) next.x0 = next.x1 - w; else next.x1 = next.x0 + w;
      if (next.y0 !== prev.y0 && next.y1 === prev.y1) next.y0 = next.y1 - h; else next.y1 = next.y0 + h;
    }
    const follow = (v, a0, a1, b0, b1) => {
      const refs = [[a0, b0], [(a0 + a1) / 2, (b0 + b1) / 2], [a1, b1]];
      const [from, to] = refs.reduce((best, ref) => (Math.abs(v - ref[0]) < Math.abs(v - best[0]) ? ref : best));
      const out = snap(to + v - from);
      return v >= a0 && v <= a1 ? Math.min(b1, Math.max(b0, out)) : out;
    };
    const place = (p) => ({ x: follow(p.x, prev.x0, prev.x1, next.x0, next.x1), y: follow(p.y, prev.y0, prev.y1, next.y0, next.y1) });
    this.textAnchor = place(this.textAnchor);
    const children = [...this.circuit.labels.values()].filter((label) => label.parent === this.id);
    const sideOf = (p) => (p.x > prev.x1 ? 'right' : p.x < prev.x0 ? 'left' : p.y < prev.y0 ? 'above' : p.y > prev.y1 ? 'below' : null);
    const groups = new Map();
    for (const label of children) {
      const side = sideOf(label.anchor);
      if (!side) {
        label.anchor = place(label.anchor);
        continue;
      }
      if (!groups.has(side)) groups.set(side, []);
      groups.get(side).push(label);
    }
    // A group beside the box follows that side's edge across, and along the
    // edge one reference chosen by the group's first member (its top or left).
    for (const [side, labels] of groups) {
      const vertical = side === 'left' || side === 'right';
      const lead = labels.reduce((first, label) => ((vertical ? label.anchor.y < first.anchor.y : label.anchor.x < first.anchor.x) ? label : first));
      const moved = place(lead.anchor);
      const dx = side === 'right' ? next.x1 - prev.x1 : side === 'left' ? next.x0 - prev.x0 : moved.x - lead.anchor.x;
      const dy = side === 'below' ? next.y1 - prev.y1 : side === 'above' ? next.y0 - prev.y0 : moved.y - lead.anchor.y;
      for (const label of labels) label.anchor = { x: label.anchor.x + dx, y: label.anchor.y + dy };
    }
    this.anchor = { x: next.x0, y: next.y0 };
    this.end = { x: next.x1, y: next.y1 };
    this.circuit.invalidateRoutingCache();
    return true;
  }

  /** Bent: three points drawn as one bow through the middle one. Any edit
   *  that leaves it other than three points leaves it a polyline. */
  isBent() {
    return !!this.bent && this.points?.length === 3;
  }

  /** A straight two-point arrow or line, or a bent one, can be bent. */
  canBend() {
    return ['arrow', 'line'].includes(this.kind) && !this.curve && !this.timing && (this.points?.length === 2 || this.isBent());
  }

  /** Where its bend handle sits: on the bow's middle, or the straight
   *  one's midpoint (off the grid when its length is an odd count of cells). */
  bendHandle() {
    if (!this.canBend()) return null;
    if (this.isBent()) return { ...this.points[1] };
    const [a, b] = this.points;
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  }

  /** Bend it to pass through the grid point nearest (wx, wy) at its middle;
   *  a point on the straight line between its ends straightens it. */
  bendTo(wx, wy) {
    if (!this.canBend()) return false;
    const a = this.points[0];
    const b = this.points.at(-1);
    const p = snapPoint(wx, wy);
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const within = (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y) >= 0;
    if (cross === 0 && within) {
      this.points = [{ ...a }, { ...b }];
      this.bent = false;
    } else {
      this.points = [{ ...a }, p, { ...b }];
      this.bent = true;
    }
    this.circuit.invalidateRoutingCache();
    return true;
  }

  moveSegment(index, dx, dy) {
    if (!['arrow', 'line'].includes(this.kind) || !Number.isInteger(index) || index < 1 || index >= this.points.length) return false;
    for (const point of [this.points[index - 1], this.points[index]]) {
      point.x += dx;
      point.y += dy;
    }
    this.anchor = { ...this.points[0] };
    this.end = { ...this.points.at(-1) };
    return true;
  }

  moveVertex(index, wx, wy) {
    if (!['arrow', 'line'].includes(this.kind) || !Number.isInteger(index) || index < 0 || index >= this.points.length) return false;
    this.points[index] = snapPoint(wx, wy);
    this.anchor = { ...this.points[0] };
    this.end = { ...this.points.at(-1) };
    return true;
  }

  /** Move vertices (indices) together by dx, dy. */
  moveVertices(indices, dx, dy) {
    if (!['arrow', 'line'].includes(this.kind)) return false;
    const picked = new Set(indices);
    this.points = this.points.map((point, i) => (picked.has(i) ? snapPoint(point.x + dx, point.y + dy) : point));
    this.anchor = { ...this.points[0] };
    this.end = { ...this.points.at(-1) };
    return true;
  }

  /** True when vertices (indices) can go together, as for one. */
  canRemoveVertices(indices) {
    if (!['arrow', 'line'].includes(this.kind)) return false;
    const picked = new Set(indices);
    if (![...picked].every((i) => Number.isInteger(i) && i >= 0 && i < this.points.length)) return false;
    const rest = this.points.filter((_, i) => !picked.has(i));
    if (rest.length < 2 || rest.every((p) => p.x === rest[0].x && p.y === rest[0].y)) return false;
    if (this.kind !== 'arrow') return true;
    return rest.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - rest[i - 1].x, p.y - rest[i - 1].y) : 0), 0) >= GRID * 2;
  }

  /** Drop vertices (indices); the ones left join with straight segments. */
  removeVertices(indices) {
    if (!this.canRemoveVertices(indices)) return false;
    const picked = new Set(indices);
    this.points = this.points.filter((_, i) => !picked.has(i))
      .filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
    this.anchor = { ...this.points[0] };
    this.end = { ...this.points.at(-1) };
    this.circuit.invalidateRoutingCache();
    return true;
  }

  /** True when vertex `index` can go: the path keeps two distinct points,
   * and an arrow keeps its two-cell minimum length. */
  canRemoveVertex(index) {
    if (!['arrow', 'line'].includes(this.kind) || !Number.isInteger(index) || index < 0 || index >= this.points.length) return false;
    const rest = this.points.filter((_, i) => i !== index);
    if (rest.length < 2 || rest.every((p) => p.x === rest[0].x && p.y === rest[0].y)) return false;
    if (this.kind !== 'arrow') return true;
    return rest.reduce((sum, p, i) => (i ? sum + Math.hypot(p.x - rest[i - 1].x, p.y - rest[i - 1].y) : 0), 0) >= GRID * 2;
  }

  /** Drop vertex `index`; its neighbors join with one straight segment. */
  removeVertex(index) {
    if (!this.canRemoveVertex(index)) return false;
    this.points = this.points.filter((_, i) => i !== index)
      .filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
    this.anchor = { ...this.points[0] };
    this.end = { ...this.points.at(-1) };
    this.circuit.invalidateRoutingCache();
    return true;
  }

  toJSON() {
    if (this.table) this.syncTableBox();
    return {
      id: this.id,
      kind: this.kind,
      text: this.netId ? this.text : this._text,
      ...(this._math ? { math: true } : {}),
      ...(this.tabular ? { tabular: true } : {}),
      ...(this.keepsMeasuredBox() && (this._renderedTextBounds || this._mathBox)
        ? { mathBox: { w: this.colWidth() * GRID, h: this.rowHeight() * GRID } } : {}),
      align: this.align,
      owner: this.owner,
      ...(this.role ? { role: this.role } : {}),
      ...(this.signalTerminal ? { signalTerminal: this.signalTerminal } : {}),
      ...(this.selectable === false ? { selectable: false } : {}),
      ...(this.referenceLocal === false ? { referenceLocal: false } : {}),
      parent: this.parent,
      netId: this.netId,
      netSide: this.netSide,
      ...(this.connectorId ? { connectorId: this.connectorId, connectorT: this.connectorT } : {}),
      offset: this.offset ? { ...this.offset } : null,
      anchor: this.owner ? null : { ...this.anchor },
      end: this.kind === 'label' ? null : { ...this.end },
      points: ['arrow', 'line'].includes(this.kind) ? this.points.map((point) => ({ ...point })) : null,
      ...(this.curve ? { curve: true } : {}),
      ...(this.isBent() ? { bent: true } : {}),
      textAnchor: this.kind === 'label' ? null : { ...this.textAnchor },
      ...(this.plot ? { plot: normalizePlot(this.plot) } : {}),
      ...(this.image ? { image: { ...this.image } } : {}),
      ...(this.table ? { table: normalizePartsTable(this.table) } : {}),
      ...(this.stack ? { stack: { ...this.stack } } : {}),
      ...(this.shape ? { shape: this.shape } : {}),
      ...(this.timing ? { timing: { ...this.timing } } : {}),
      ...(this.figure ? { figure: { ...this.figure } } : {}),
      ...(this.columns ? { columns: this.columns } : {}),
      style: { ...this.style },
      drawOrder: this.drawOrder,
    };
  }
}

// A MOS device's model ('triode', 'ro'), or an opamp's: 'ideal' (the default), 'finite-gain' A, 'gbw' omega_t / s.
const SMALL_SIGNAL_DEVICE_MODELS = new Set(['triode', 'ro', 'ideal', 'finite-gain', 'gbw']);

function normalizeSmallSignalDeviceModel(value) {
  if (value === undefined || value === null || value === '') return null;
  const model = String(value);
  if (model.trim().toLowerCase() === 'current-source') {
    throw new Error('small-signal current-source model override is no longer supported');
  }
  if (!SMALL_SIGNAL_DEVICE_MODELS.has(model)) {
    throw new Error(`unknown small-signal device model "${model}"`);
  }
  return model;
}

/** A transfer-function box around its equation: whole pairs of grid cells
 *  (so the mid-side terminals stay on the grid), at least 4x4 cells. Sized
 *  from the model's own math estimate, never a browser measurement, so a
 *  drawing reads the same everywhere and its wires never shift on load. */
function transferFunctionBodySize(circuit, lines) {
  const probes = lines.map((line) => new LabelInstance(circuit, { text: `$${line}$`, math: true, align: 'center' }));
  // A fraction is as wide as its wider line; a cell clear on each side
  // (half a cell above and below).
  const width = Math.max(...probes.map((probe) => probe.textWidth())) + 2 * GRID;
  const height = probes.reduce((sum, probe) => sum + probe.textHeight(), 0) + GRID;
  const span = (n) => Math.max(4 * GRID, Math.ceil(n / (2 * GRID)) * 2 * GRID);
  return { w: span(width), h: span(height) };
}

export class ComponentInstance {
  constructor(circuit, type, opts = {}) {
    this.circuit = circuit;
    this.type = type;
    this.def = getSymbol(type);
    const suppliedRefdes = opts.refdes !== undefined && opts.refdes !== null
      ? normalizeComponentRefdes(opts.refdes)
      : '';
    this.refdes = suppliedRefdes || circuit.nextRefdes(this.def.refPrefix || type.toUpperCase(), {
      reserveLabels: !!this.def.labelOffset,
    });
    this.value = opts.value !== undefined ? String(opts.value) : this.def.defaultValue;
    const signalInputNames = new Set((this.def.terminals || [])
      .filter((terminal) => terminal.signalRole === 'input')
      .map((terminal) => terminal.name));
    this.negativeInputs = new Set(
      (Array.isArray(opts.negativeInputs) ? opts.negativeInputs : [])
        .map((name) => String(name))
        .filter((name) => signalInputNames.has(name)),
    );
    // A loose hierarchy link: the name of another design in the workspace
    // that shows what this part is (an amplifier's transistors, say). It
    // carries no connectivity; a missing design is simply a broken link.
    this.link = normalizeDesignLink(opts.link);
    // A transistor's optional W/L and multiplier (mos-size.js). They are drawn as an
    // owned math label.
    this.size = MOS_TYPES.has(type) ? normalizeMosSize(opts.size) : null;
    // Whether a passive's or source's value draws a label (part-value.js):
    // 'beside' (below the name), 'replace' (in its place), or null (none).
    this.valueLabel = VALUE_TYPES.has(type) && VALUE_LABEL_MODES.has(opts.valueLabel) ? opts.valueLabel : null;
    // A voltage source's drawn waveform (sine, pulse, noise), or none.
    this.waveform = WAVEFORM_TYPES.has(type) && Object.hasOwn(SOURCE_WAVEFORMS, opts.waveform) ? opts.waveform : null;
    // Schematic blocks are the one resizable symbol. Keep their geometry and
    // perimeter terminal slots on the instance rather than mutating the shared
    // symbol definition (which can resize each block in the document).
    // A saved size is kept as authored: widening a legacy odd-sized block on
    // load can move its edges off the grid. Its next resize evens it.
    const span = opts.blockTerminals ? (v) => Math.max(2 * GRID, snap(v)) : blockSpan;
    this.blockSize = this.type === 'block'
      ? {
          w: span(opts.blockSize?.w ?? opts.width ?? 160),
          h: span(opts.blockSize?.h ?? opts.height ?? 160),
        }
      : null;
    this.blockTerminals = this.type === 'block'
      ? (opts.blockTerminals || this.def.terminals.map((t) => {
          const side = Math.abs(t.x) >= 80 ? (t.x > 0 ? 'right' : 'left') : (t.y < 0 ? 'top' : 'bottom');
          return { name: t.name, side, offset: side === 'top' || side === 'bottom' ? t.x + 80 : t.y + 80 };
        })).map((t) => ({ name: String(t.name), side: String(t.side), offset: snap(Number(t.offset)) }))
      : null;
    // A chopper's symbol is rebuilt for its size (chopperSymbol), so its
    // pins, outline, and cross follow a resize.
    if (this.type === 'chopper') this.setChopperSize(opts.blockSize ?? this.def.bbox);
    // A multiplexer's symbol is rebuilt for its input count (muxSymbol).
    if (this.type === 'mux' && opts.inputs !== undefined && opts.inputs !== null) this.def = muxSymbol(muxInputCount(opts.inputs));
    this.analysis = {
      model: normalizeSmallSignalDeviceModel(opts.analysis?.model ?? opts.analysis?.smallSignalModel),
      role: opts.analysis?.role || null,
      channelLengthModulation: opts.analysis?.channelLengthModulation
        || opts.analysis?.clm
        || null,
      resistance: opts.analysis?.resistance
        || opts.analysis?.resistancePolicy
        || null,
      gmroLarge: opts.analysis?.gmroLarge ?? opts.analysis?.gmro ?? null,
      ignoreBodyEffect: opts.analysis?.ignoreBodyEffect
        ?? (String(opts.analysis?.bodyEffect || '').toLowerCase() === 'ignore' ? true : null),
      parasitics: opts.analysis?.parasitics || null,
    };
    this.transform = {
      x: snapPoint(opts.x || 0, opts.y || 0).x,
      y: snapPoint(opts.x || 0, opts.y || 0).y,
      rotation: quarterTurns(opts.rotation),
      mirrorX: opts.mirrorX !== undefined ? !!opts.mirrorX : !!(this.def && this.def.defaultMirrorX),
      mirrorY: opts.mirrorY !== undefined ? !!opts.mirrorY : !!(this.def && this.def.defaultMirrorY),
    };
    this.style = { color: opts.style?.color || DEFAULT_INK, lineStyle: opts.style?.lineStyle || 'solid', width: opts.style?.width || 'normal' };
    this.drawOrder = Number.isFinite(opts.drawOrder) ? opts.drawOrder : 0;
    // A drawing-only part is drawn and checked like any other, but no
    // analysis reads it: a small-signal model placed beside its schematic.
    this.drawingOnly = opts.drawingOnly === true;
    // A part of a figure a tool drew (figures.js): a placed model's.
    this.figure = normalizeFigure(opts.figure);
    // A supply can draw its bar joined to aligned same-rail neighbors
    // (see supply-bars.js). Visual only: it never adds connectivity.
    this.joinBar = this.type === 'supply' && opts.joinBar === true;
  }

  /** The body of a part sized per instance: a schematic block's set size,
   *  or a transfer-function box fitted to its equation. Null for the rest.
   *  The equation stays level when the part is turned upright: its box is
   *  then fitted turned, the same box on the drawing. */
  get bodySize() {
    if (this.type === 'block') return this.blockSize;
    const variable = TRANSFER_FUNCTION_TYPES[this.type];
    if (!variable) return null;
    const upright = Math.abs(this.transform?.rotation || 0) % 180 === 90;
    const key = `${this.type}\n${this.value}\n${upright}`;
    if (this._tfSize?.key !== key) {
      const { w, h } = transferFunctionBodySize(this.circuit, transferFunctionLines(this.value, variable));
      this._tfSize = { key, size: upright ? { w: h, h: w } : { w, h } };
    }
    return this._tfSize.size;
  }

  /** Dynamic terminal definitions for a resizable schematic block, or a
   *  transfer-function box (input mid-left, output mid-right). */
  get terminalDefs() {
    if (TRANSFER_FUNCTION_TYPES[this.type]) {
      const { w } = this.bodySize;
      return this.def.terminals.map((terminal) => ({ ...terminal, x: Math.sign(terminal.x) * w / 2, dir: { ...terminal.dir } }));
    }
    if (this.type !== 'block') return this.def.terminals;
    const { w, h } = this.blockSize;
    return this.blockTerminals.map((item) => {
      const x = item.side === 'left' ? -w / 2 : item.side === 'right' ? w / 2 : -w / 2 + item.offset;
      const y = item.side === 'top' ? -h / 2 : item.side === 'bottom' ? h / 2 : -h / 2 + item.offset;
      const dir = item.side === 'top' ? { x: 0, y: -1 } : item.side === 'right' ? { x: 1, y: 0 } : item.side === 'bottom' ? { x: 0, y: 1 } : { x: -1, y: 0 };
      return { name: item.name, x, y, direction: 'passive', dir };
    });
  }

  /** Whether the part draws under the wires: a chopper sent to the back, so
   *  a wire can run across its box. */
  get behindWires() {
    return this.type === 'chopper' && this.drawOrder < 0;
  }

  setChopperSize({ w, h }) {
    if (this.type !== 'chopper') throw new Error(`component ${this.refdes} is not a chopper`);
    const size = { w: chopperSpan(w), h: blockSpan(h) };
    if (![size.w, size.h].every(Number.isFinite)) throw new Error('chopper size must be finite');
    this.blockSize = size;
    this.def = chopperSymbol(size.w, size.h);
    return this;
  }

  /** A multiplexer's data inputs; null for any other part. */
  get muxInputs() {
    return this.type === 'mux' ? this.def.terminals.filter((t) => t.direction === 'input' && t.name !== 's').length : null;
  }

  setBlockSize(size = {}, options = {}) {
    if (this.type !== 'block') throw new Error(`component ${this.refdes} is not a schematic block`);
    const old = { ...this.blockSize };
    const next = {
      w: blockSpan(size.w ?? old.w),
      h: blockSpan(size.h ?? old.h),
    };
    if (![next.w, next.h].every(Number.isFinite)) throw new Error('block size must be finite');
    const connected = new Set();
    for (const net of this.circuit.nets.values()) {
      for (const terminal of net.terminals || []) if (terminal.comp === this.refdes) connected.add(terminal.term);
    }
    const sideMax = (side) => side === 'top' || side === 'bottom' ? next.w : next.h;
    const preserveSlots = options.preserveSlots instanceof Map ? options.preserveSlots : new Map();
    const slots = [];
    // Keep perimeter behavior consistent: each grid slot one cell away
    // from a corner is a valid attachment, including the exact edge midpoint.
    for (let offset = GRID; offset <= next.w - GRID; offset += GRID) slots.push({ side: 'top', offset });
    for (let offset = GRID; offset <= next.h - GRID; offset += GRID) slots.push({ side: 'right', offset });
    for (let offset = next.w - GRID; offset >= GRID; offset -= GRID) slots.push({ side: 'bottom', offset });
    for (let offset = next.h - GRID; offset >= GRID; offset -= GRID) slots.push({ side: 'left', offset });
    const used = new Set();
    const valid = new Set(slots.map((slot) => `${slot.side}:${slot.offset}`));
    const keep = [];
    const addExplicit = (item) => {
      const requested = preserveSlots.get(item.name);
      const side = requested?.side || item.side;
      const nextLength = sideMax(side);
      const offset = Math.max(0, Math.min(nextLength, snap(requested?.offset ?? item.offset)));
      const saved = { ...item, side, offset };
      keep.push(saved);
      const key = `${saved.side}:${saved.offset}`;
      if (valid.has(key)) used.add(key);
    };
    // Explicit terminals and connected generated terminals are persistent.
    // Unconnected generated terminals are disposable perimeter affordances,
    // exactly like perimeter terminals during a resize.
    for (const item of this.blockTerminals.filter((candidate) => !/^T\d+$/.test(candidate.name))) addExplicit(item);
    for (const item of this.blockTerminals.filter((candidate) => /^T\d+$/.test(candidate.name) && connected.has(candidate.name))) {
      const requested = preserveSlots.get(item.name);
      const side = requested?.side || item.side;
      const nextLength = sideMax(side);
      const offset = Math.max(0, Math.min(nextLength, snap(requested?.offset ?? item.offset)));
      const key = `${side}:${offset}`;
      if (!valid.has(key) || used.has(key)) {
        const replacement = slots.find((candidate) => !used.has(`${candidate.side}:${candidate.offset}`));
        if (!replacement) throw new Error(`${this.refdes} has too many connected pins for this size. Make it larger, or disconnect a pin.`);
        used.add(`${replacement.side}:${replacement.offset}`);
        keep.push({ ...item, side: replacement.side, offset: replacement.offset });
      } else {
        used.add(key);
        keep.push({ ...item, side, offset });
      }
    }
    let nextGenerated = 1;
    // Each remaining non-corner grid slot receives a generated terminal.
    // Growing a block therefore creates new wireable T<n> terminals, and
    // shrinking removes only the unconnected generated affordances.
    for (const slot of slots) {
      const key = `${slot.side}:${slot.offset}`;
      if (used.has(key)) continue;
      while (keep.some((item) => item.name === `T${nextGenerated}`)) nextGenerated++;
      used.add(key);
      keep.push({ name: `T${nextGenerated++}`, side: slot.side, offset: slot.offset });
    }
    this.blockSize = next;
    this.blockTerminals = keep;
    return this;
  }

  /** The pin of a block by its place: `left`, `right`, `top`, or `bottom` is
   * the middle of that drawn side, and `left-40` or `top+80` the pin that far
   * from the middle (up and left are negative). Null for a different name, or
   * where a pin has that name. */
  sideTerminal(name) {
    const match = /^(left|right|top|bottom)([+-]\d+)?$/.exec(name);
    if (!match || this.terminalDefs.some((t) => t.name === name)) return null;
    const { x, y, w, h } = this.bboxWorld();
    const along = Number(match[2] || 0);
    const upright = match[1] === 'left' || match[1] === 'right';
    const at = upright
      ? { x: match[1] === 'left' ? x : x + w, y: y + h / 2 + along }
      : { x: x + w / 2 + along, y: match[1] === 'top' ? y : y + h };
    const pin = this.worldTerminals().find((t) => samePoint(t, at));
    if (!pin) {
      const reach = (upright ? h : w) / 2 - GRID;
      throw new Error(`${this.refdes} has no pin at "${name}". The offset is a multiple of ${GRID}, from ${-reach} to ${reach}.`);
    }
    return pin.name;
  }

  localTerminal(name) {
    const t = this.terminalDefs.find((t) => t.name === name);
    if (!t) throw new Error(`component ${this.refdes} has no terminal "${name}"`);
    return t;
  }

  /** World (absolute, grid-snapped) position of a terminal. */
  terminalWorld(name) {
    const t = this.localTerminal(name);
    return applyTransform(this.transform, t.x, t.y);
  }

  worldTerminals() {
    return this.terminalDefs.map((t) => ({ name: t.name, ...this.terminalWorld(t.name) }));
  }

  /** Whether `rect` (world) touches the drawn symbol: one of its strokes or
   * shapes (symbolInkParts), not just the empty corners of its outline. */
  inkTouches(rect) {
    if (!rectsOverlap(rect, this.inkRectWorld())) return false;
    if (this.type === 'block') return true;
    // A transfer-function box is its outline: its equation sits inside.
    if (TRANSFER_FUNCTION_TYPES[this.type]) {
      const b = this.bboxWorld();
      const t = 4;
      return [{ x: b.x - t, y: b.y - t, w: b.w + 2 * t, h: 2 * t }, { x: b.x - t, y: b.y + b.h - t, w: b.w + 2 * t, h: 2 * t },
        { x: b.x - t, y: b.y - t, w: 2 * t, h: b.h + 2 * t }, { x: b.x + b.w - t, y: b.y - t, w: 2 * t, h: b.h + 2 * t }]
        .some((edge) => rectsOverlap(rect, edge));
    }
    return symbolInkParts(this.def).some((part) => rectsOverlap(rect, transformRect(this.transform, part)));
  }

  /** The rectangle the symbol is drawn in (symbolInkRect), in world space. */
  inkRectWorld() {
    if (this.bodySize) return this.bboxWorld();
    return transformRect(this.transform, symbolInkRect(this.def) || this.def.bbox);
  }

  bboxWorld() {
    const body = this.bodySize;
    const bbox = body ? { x: -body.w / 2, y: -body.h / 2, w: body.w, h: body.h } : this.def.bbox;
    return transformRect(this.transform, bbox);
  }
  setColor(color) {
    const previous = this.style.color;
    this.style.color = color;
    for (const label of this.circuit.labels.values()) {
      if (label.owner === this.refdes && label.style.color === previous) label.style.color = color;
    }
    return this;
  }

  toJSON() {
    return {
      refdes: this.refdes,
      type: this.type,
      value: this.value,
      ...(this.analysis.model || this.analysis.role || this.analysis.channelLengthModulation
        || this.analysis.resistance || this.analysis.parasitics
        || this.analysis.gmroLarge !== null || this.analysis.ignoreBodyEffect !== null
        ? { analysis: { ...this.analysis } }
        : {}),
      transform: { ...this.transform },
      ...(this.type === 'block' ? { blockSize: { ...this.blockSize }, blockTerminals: this.blockTerminals.map((t) => ({ ...t })) } : {}),
      ...(this.type === 'chopper' ? { blockSize: { ...this.blockSize } } : {}),
      ...(this.type === 'mux' && this.muxInputs !== MUX_MIN_INPUTS ? { inputs: this.muxInputs } : {}),
      ...(this.negativeInputs.size ? { negativeInputs: [...this.negativeInputs] } : {}),
      ...(this.joinBar ? { joinBar: true } : {}),
      ...(this.link ? { link: this.link } : {}),
      ...(this.size ? { size: { ...this.size } } : {}),
      ...(this.valueLabel ? { valueLabel: this.valueLabel } : {}),
      ...(this.waveform ? { waveform: this.waveform } : {}),
      ...(this.drawingOnly ? { drawingOnly: true } : {}),
      ...(this.figure ? { figure: { ...this.figure } } : {}),
      style: { ...this.style },
      drawOrder: this.drawOrder,
    };
  }
}

export class Net {
  constructor(circuit, opts = {}) {
    this.circuit = circuit;
    this.id = opts.id || uid();
    this.name = canonicalNetName(opts.name);
    // Preserve public wire islands; ordinary connect() nets can be pruned when
    // they no longer have an electrical anchor.
    this.style = {
      color: opts.style?.color || DEFAULT_INK,
      lineStyle: opts.style?.lineStyle || 'solid',
      width: opts.style?.width || 'normal',
      ...(opts.style?.arrowhead !== undefined ? { arrowhead: normalizeArrowhead(opts.style.arrowhead) } : {}),
    };
    this.drawOrder = Number.isFinite(opts.drawOrder) ? opts.drawOrder : 0;
    this.wireStyles = { ...(opts.wireStyles || {}) };
    this.preserveEmpty = !!opts.preserveEmpty;
    this.analysis = {
      role: opts.analysis?.role || null,
      acGround: !!opts.analysis?.acGround,
    };
    /** A bus net's bit-count labels: { offsets: { slashKey: {x,y} } } beside
     *  its slashes (bus.js), or null when they are not shown. */
    this.busCount = normalizeBusCount(opts.busCount);
    /** Whether a bus net's slashes (and so its bit counts) are hidden. */
    this.busSlashHidden = !!opts.busSlashHidden;
    /** The stacked boxes (their ids) this net fans into (box-stack.js). */
    this.fans = Array.isArray(opts.fans) ? [...new Set(opts.fans.filter((id) => typeof id === 'string' && id))] : [];
    /** Ordered list of {comp, term} terminal references. */
    this.terminals = [];
    /** Explicit authorization for authored diagonal segments. */
    this.allowDiagonal = opts.allowDiagonal === true;
    /** Optional explicit grid-snapped wire path points. null => auto-route. */
    this.route = opts.route ? clonePath(opts.route, this.allowDiagonal) : null;
    /** Grid points where other wires join this net (mid-wire junctions). */
    this.junctions = opts.junctions ? opts.junctions.map((p) => ({ x: snap(p.x), y: snap(p.y) })) : [];
    /** Optional list of wire branches (each a polyline) for multi-way joined
     *  nets; when present the renderer draws each branch. */
    this.branches = opts.branches ? opts.branches.map((p) => clonePath(p, this.allowDiagonal)) : null;
  }

  terminalCount() {
    return this.terminals.length;
  }

  /** World points of the terminals in connection order. */
  terminalWorlds() {
    return this.terminals.map(({ comp, term }) => this.circuit.components.get(comp)?.terminalWorld(term));
  }

  /** All connection anchors: component terminals plus wire junctions. */
  anchorWorlds() {
    return [...this.terminalWorlds().filter(Boolean), ...this.junctions];
  }

  /** Resulting wire polyline (grid points). Auto-laid-out unless a route was set.
 *  For multi-branch joined nets the primary (first) branch is returned. */
  points() {
    // Floating pasted/drawn islands have no electrical anchors, but their
    // explicit geometry remains a real drawable net.
    if (this.route && this.route.length >= 2) return this.route.slice();
    if (this.branches && this.branches.length) return this.branches[0].slice();
    const anchors = this.anchorWorlds();
    if (anchors.length === 0) return [];
    // A marker standing on its pin: the anchors coincide and there is no wire
    // to draw. Say so before building a routing environment (rebuilt after
    // each edit, and paths() is asked for many times a frame).
    if (anchors.every((point) => point.x === anchors[0].x && point.y === anchors[0].y)) return [];
    const env = this.circuit._netEnv(this.id);
    if (anchors.length === 2) {
      // Match the editor preview: two-terminal nets escape each pin one cell
      // outward before bending, so a committed wire never drills a body.
      return smartRoute(anchors[0], anchors[1], env) || [];
    }
    // Multi-terminal managed geometry must be materialized by a successful
    // balanced layout.  Do not silently synthesize an obstacle-free fallback
    // here: that can make an unrouted net appear connected through bodies.
    return [];
  }

  /** Canonical editable paths. Automatic nets are deliberately not materialized. */
  paths() {
    if (this.branches && this.branches.length) return this.branches.map((p) => clonePath(p, this.allowDiagonal));
    if (this.route && this.route.length >= 2) return [clonePath(this.route, this.allowDiagonal)];
    const pts = this.points();
    return pts.length >= 2 ? [pts] : [];
  }

  wireSegments() {
    return this.paths().flatMap((path, branch) => {
      return wireSegments(path, this.allowDiagonal).map((s) => ({ branch, ...s }));
    });
  }

  /** Each drawn polyline of the net (all branches), for bounds and evaluation. */
  pathPoints() {
    return this.paths().flatMap((b) => b);
  }

  /** Total drawn length; diagonal segments count their Euclidean length. */
  length() {
    return this.paths().reduce((sum, pts) => sum + pathLength(pts), 0);
  }

  wiringErrors() { return validateWiring(this); }
  setColor(color) {
    const previous = this.style.color;
    this.style.color = color;
    for (const style of Object.values(this.wireStyles)) {
      if (style.color === previous) style.color = color;
    }
    for (const label of this.circuit.labels.values()) {
      if (label.netId === this.id && label.style.color === previous) label.style.color = color;
    }
    return this;
  }
  toJSON() {
    return {
      id: this.id,

      name: this.name,
      style: { ...this.style },
      drawOrder: this.drawOrder,
      wireStyles: Object.fromEntries(Object.entries(this.wireStyles).map(([key, style]) => [key, { ...style }])),
      preserveEmpty: this.preserveEmpty,
      ...(this.analysis.role || this.analysis.acGround ? { analysis: { ...this.analysis } } : {}),
      ...(this.busCount ? { busCount: normalizeBusCount(this.busCount) } : {}),
      ...(this.busSlashHidden ? { busSlashHidden: true } : {}),
      ...(this.fans.length ? { fans: [...this.fans] } : {}),
      terminals: this.terminals.map((t) => ({ ...t })),
      allowDiagonal: this.allowDiagonal,
      route: this.route ? this.route.map((p) => ({ ...p })) : null,
      junctions: this.junctions.map((p) => ({ ...p })),
      branches: this.branches ? this.branches.map((b) => b.map((p) => ({ ...p }))) : null,
    };
  }
}

const isDiagonalSegment = (a, b) => a.x !== b.x && a.y !== b.y;

/** True when a polyline contains an authored diagonal segment. */
function pathHasDiagonal(path = []) {
  for (let i = 1; i < path.length; i++) if (isDiagonalSegment(path[i - 1], path[i])) return true;
  return false;
}

/**
 * The geometry of a diagonal-mode wire draft through `endpoints` (source,
 * clicked points, target). Legs between clicked points are literal and can be
 * diagonal; a leg that starts or ends on a component pin is auto-routed so it
 * leaves and enters the pin like any managed wire. Returns null when a pin leg
 * cannot be routed safely. `literal`: the legs at a pin are literal too.
 */
export function diagonalDraftPath(circuit, endpoints, env, literal = false) {
  const points = endpoints.map((p) => snapPoint(p.x, p.y));
  const pinAt = (p) => [...circuit.components.values()].some((c) => c.type !== 'solder' &&
    c.terminalDefs.some((t) => {
      const q = c.terminalWorld(t.name);
      return q.x === p.x && q.y === p.y;
    }));
  const path = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.x === b.x && a.y === b.y) continue;
    const pinLeg = !literal && ((i === 1 && pinAt(a)) || (i === points.length - 1 && pinAt(b)));
    const leg = pinLeg ? smartRoute(a, b, { ...env, allowDiagonal: false }) : [a, b];
    if (!leg) return null;
    for (const point of leg.slice(1)) path.push({ x: point.x, y: point.y });
  }
  return clonePath(path, true);
}

function diagonalRouteRequested(options) {
  if (options === 'diagonal') return true;
  if (!options || typeof options !== 'object') return false;
  return options.allowDiagonal === true || options.routeStyle === 'diagonal' ||
    options.route === 'diagonal' || options.style === 'diagonal';
}

function wireTargetIdentity(options) {
  const target = options?.targetIdentity || options?.target;
  if (target && typeof target === 'object') return target;
  if (options && typeof options === 'object' && options.netId !== undefined &&
      options.pathIndex !== undefined && options.segmentIndex !== undefined && options.point) return options;
  return null;
}

function validateWireTarget(circuit, P, identity) {
  if (!identity || typeof identity.netId !== 'string' || !Number.isInteger(identity.pathIndex) ||
      !Number.isInteger(identity.segmentIndex) || !identity.point ||
      !Number.isFinite(identity.point.x) || !Number.isFinite(identity.point.y) ||
      identity.point.x !== snap(identity.point.x) || identity.point.y !== snap(identity.point.y)) {
    throw new Error('the wire that you selected as the target is not there now. Select it again.');
  }
  const targetNet = circuit.nets.get(identity.netId);
  const paths = targetNet?.paths() || [];
  const path = paths[identity.pathIndex];
  if (!path || identity.segmentIndex <= 0 || identity.segmentIndex >= path.length) {
    throw new Error('the wire that you selected as the target is not there now. Select it again.');
  }
  const targetPoint = { x: identity.point.x, y: identity.point.y };
  if (targetPoint.x !== P.x || targetPoint.y !== P.y ||
      !pointOnPath(targetPoint, [path[identity.segmentIndex - 1], path[identity.segmentIndex]])) {
    throw new Error('the point is not on the wire that you selected as the target');
  }
  const first = path[0];
  const last = path[path.length - 1];
  return {
    targetNet,
    targetPoint,
    targetIsInterior: targetPoint.x !== first.x || targetPoint.y !== first.y ?
      (targetPoint.x !== last.x || targetPoint.y !== last.y) : false,
  };
}

function inferWireTarget(circuit, P) {
  const hits = new Map();
  for (const net of circuit.nets.values()) {
    const paths = circuit._explicitBranches(net);
    for (let pathIndex = 0; pathIndex < paths.length; pathIndex++) {
      const path = paths[pathIndex];
      for (let segmentIndex = 1; segmentIndex < path.length; segmentIndex++) {
        if (pointOnPath(P, [path[segmentIndex - 1], path[segmentIndex]])) {
          hits.set(net.id, { targetNet: net, targetPoint: P, targetIsInterior: true });
          break;
        }
      }
    }
  }
  if (hits.size > 1) throw new Error('the wire can end at more than one point. Select one target.');
  return hits.values().next().value || null;
}

function resolveWireTarget(circuit, point, identity = null) {
  if (identity) return validateWireTarget(circuit, point, identity).targetNet;
  for (const net of circuit.nets.values()) {
    for (const terminal of net.terminals) {
      const position = circuit.getComponent(terminal.comp).terminalWorld(terminal.term);
      if (position.x === point.x && position.y === point.y) return net;
    }
  }
  return inferWireTarget(circuit, point)?.targetNet || null;
}

/** Return whether two points are already connected by explicit net topology.
 * Geometric crossings between branches do not count unless the net records a
 * junction there; otherwise a same-net wirePointTo can accidentally add a
 * redundant branch or turn a crossing into an implicit join. */
function wirePointsConnected(net, from, to, circuit, targetPathIndex = null) {
  const paths = circuit._explicitBranches(net);
  const fromPaths = [];
  const toPaths = [];
  for (let i = 0; i < paths.length; i++) {
    if (pointOnPath(from, paths[i])) fromPaths.push(i);
    if (pointOnPath(to, paths[i]) && (targetPathIndex == null || i === targetPathIndex)) toPaths.push(i);
  }
  if (!fromPaths.length || !toPaths.length) return false;

  const links = paths.map(() => new Set());
  const explicitJunctions = net.junctions || [];
  for (let i = 0; i < paths.length; i++) {
    for (let j = i + 1; j < paths.length; j++) {
      const sharedEndpoint = [paths[i][0], paths[i].at(-1)].some((a) =>
        [paths[j][0], paths[j].at(-1)].some((b) => samePoint(a, b)));
      const sharedJunction = explicitJunctions.some((p) => pointOnPath(p, paths[i]) && pointOnPath(p, paths[j]));
      if (sharedEndpoint || sharedJunction) {
        links[i].add(j);
        links[j].add(i);
      }
    }
  }

  const seen = new Set(fromPaths);
  const queue = [...fromPaths];
  while (queue.length) {
    const pathIndex = queue.shift();
    if (toPaths.includes(pathIndex)) return true;
    for (const next of links[pathIndex]) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return false;
}

/** The circuit's labels: a Map that counts its changes, so an index over
 *  it (Circuit#labelOf) knows when to rebuild. */
class LabelMap extends Map {
  constructor(entries = []) {
    super();
    this.version = 0;
    for (const [key, value] of entries) super.set(key, value);
  }

  set(key, value) {
    this.version += 1;
    return super.set(key, value);
  }

  delete(key) {
    const removed = super.delete(key);
    if (removed) this.version += 1;
    return removed;
  }

  clear() {
    this.version += 1;
    super.clear();
  }
}

export class Circuit {
  /** Any Map assigned (a selection's subset, a reloaded set) is kept as a
   *  LabelMap. */
  get labels() {
    return this._labels;
  }

  set labels(map) {
    this._labels = map instanceof LabelMap ? map : new LabelMap(map);
    this._ownerIndex = null;
  }

  constructor() {
    this.components = new Map();
    this.nets = new Map();
    this.labels = new Map();
    this._netId = 0;
    /** Junction annotations explicitly removed by the user stay removed. */
    this.suppressedJunctions = new Set();
    /** Pending warnings from merging separately named physical nets. */
    this.netNameWarnings = [];
    /** Persistent highlight color per electrical group (see netGroupKey). */
    this.netHighlights = new Map();
    /** Presentation steps over this drawing (see beats.js). */
    this.beats = [];
    // Document tags, for finding a design in a workspace (the Atlas search).
    this.tags = [];
    // The names the document was saved under, its own first (set where it
    // is written: the server, or the browser's persistence).
    this.savedNames = [];
    // Numbers the analysis plots with. The drawing keeps them: the
    // signal-flow coefficients (a_1 -> 0.5) and the Bode sketch's ratios.
    this.analysisValues = { coefficients: {}, bode: null, links: {} };
    // What the editor's windows show for this design (window-state.js).
    this.windows = {};
    // Marker strokes over the design (sketch.js): saved, never a drawing edit.
    this.sketch = { strokes: [] };
    // The design's notes: Markdown, never drawn (notes.js), and the
    // pictures pasted into them, by number (`![...](picture:1)`).
    this.notes = '';
    this.pictures = {};
    // Its save points and checkpoints, as stored (save-history.js): not
    // drawing, written and read by whoever writes the file.
    this.history = null;
    // Its timing diagram (normalizeTimingSpec): the clock the analyses and
    // beats read, drawn only when annotated.
    this.timing = null;
    this._routingEnvCache = new Map();
  }

  invalidateRoutingCache() {
    this._routingEnvCache.clear();
  }

  // ----- components -------------------------------------------------

  /** Smallest unused refdes index for a prefix ("R" -> R1, R2, R4 if R3
   * exists...).  Owned instance labels use the refdes as their id, so label
   * ids reserve the same namespace when choosing an automatic name. */
  nextRefdes(prefix, { reserveLabels = true } = {}) {
    const used = new Set();
    for (const c of this.components.values()) {
      if (c.refdes.startsWith(prefix)) {
        const n = Number(c.refdes.slice(prefix.length));
        if (Number.isInteger(n) && n > 0) used.add(n);
      }
    }
    if (reserveLabels) {
      for (const id of this.labels.keys()) {
        if (!String(id).startsWith(prefix)) continue;
        const n = Number(String(id).slice(prefix.length));
        if (Number.isInteger(n) && n > 0) used.add(n);
      }
    }
    let n = 1;
    while (used.has(n)) n++;
    return `${prefix}${n}`;
  }

  addComponent(type, opts = {}) {
    this.invalidateRoutingCache();
    const inst = new ComponentInstance(this, type, opts);
    if (this.components.has(inst.refdes)) throw new Error(`reference designator ${inst.refdes} already in use`);
    // Do this before inserting the component.  Otherwise an explicit
    // refdes can leave a half-added component behind when its owned label id
    // collides with an existing free/annotation label.  Automatically chosen
    // refdes values already avoid this through nextRefdes().
    if (!opts.noLabel && inst.def?.labelOffset && this.labels.has(inst.refdes)) {
      throw new Error(`label id "${inst.refdes}" already in use`);
    }
    this.components.set(inst.refdes, inst);
    // Each symbol with a label offset carries its instance label from the
    // start, but one that waits to be named (a chopper). Default numeric names persist explicit textbook markup (M_{1}),
    // when the connectivity id remains compact (M1).
    if (!opts.noLabel && inst.def.labelByDefault !== false) this._ensureComponentInstanceLabel(inst);
    // A normal insertion can materialize its optional signal signs now. A
    // JSON load defers this until its authored labels have been read, but a
    // paste keeps the option in the component payload and reaches this path
    // with noLabel omitted.
    if (!this._loading || !opts.noLabel) {
      this._syncSignalInputLabels(inst);
      this._syncSizeLabel(inst);
      this._syncValueLabel(inst);
      this._syncTransferFunctionLabel(inst);
    }
    // Touching pins connect: a newly placed component whose terminal lands on
    // another component's terminal joins that net immediately. Skipped when a
    // state is being loaded (fromJSON) so explicit nets are not pre-empted.
    if (!this._loading) this.connectCoincident(inst.refdes);
    return inst;
  }

  /** Draw a switch -- and each switch on its phase -- open or closed.
   * Takes a refdes or a phase. Both symbols share one footprint and
   * terminals, so connectivity and routing are untouched. Returns the
   * switches drawn. */
  setSwitchState(refOrPhase, state) {
    if (!SWITCH_TYPES[state]) throw new Error('a switch is open or closed');
    const key = switchKeyFor(this, refOrPhase);
    const group = switchesOf(this, key);
    for (const component of group) {
      component.type = SWITCH_TYPES[state];
      component.def = getSymbol(component.type);
    }
    return group;
  }

  /** A switch's label names the signal (clock phase) that controls it, as a
   * rail marker's names its rail; the refdes stays its unique identity. The
   * phase is kept as the switch's value. Text naming the switch itself
   * clears the phase. A switch joining a phase takes the phase's position;
   * one starting a new phase brings its old phase's beats. */
  _syncSwitchLabel(refdes, text) {
    const component = this.components.get(refdes);
    if (!switchState(component)) return false;
    const before = switchGroupKey(component);
    const source = String(text ?? '').trim();
    const phase = !source || labelMatchesRefdes(source, refdes) ? '' : source;
    component.value = phase;
    const label = this.labelOf(refdes);
    const display = phase || componentLabelText(refdes, source || undefined);
    // A phase in $...$ is TeX and draws as math, like an equation.
    const math = isTexSource(phase);
    if (label && (label._text !== display || label.math !== math)) {
      label._text = display;
      label.math = math;
      label.clearRenderedTextBounds();
    }
    const after = switchGroupKey(component);
    if (after !== before) {
      // The last switch that leaves a phase takes the row of the timing diagram along.
      const rows = phase && !switchesOf(this, before).length ? this.timing?.rows || [] : [];
      if (rows.some((row) => !row.signal && samePhase(row.phase, before)) && !rows.some((row) => samePhase(row.phase, after))) {
        this.timing = renamedTimingRow(this.timing, before, after, phase);
      }
      const peers = switchesOf(this, after).filter((other) => other !== component);
      // The drawing keeps the switch as drawn; in beats a new complement
      // stands opposite its phase.
      const inverse = peers.length || !component.value ? [] : complementSwitches(this, after).filter((other) => other !== component);
      if (peers.length) {
        component.type = peers[0].type;
        component.def = peers[0].def;
      } else if (inverse.length) {
        invertBeatSwitchKey(this, switchGroupKey(inverse[0]), after);
      } else {
        carryBeatSwitchKey(this, before, after, { move: !switchesOf(this, before).length });
      }
    }
    this.invalidateRoutingCache();
    return true;
  }

  /** The one part with the letters and digits of `refdes`: `CC` finds `C_C`. */
  _componentLike(refdes) {
    const plain = (name) => String(name).replace(/[_{}]/g, '');
    const found = [...this.components.values()].filter((c) => plain(c.refdes) === plain(refdes));
    return found.length === 1 ? found[0] : undefined;
  }

  /** The part `refdes` names, as its id or as its markup (`I_{BIAS}`,
   *  `M_{2}`: the same id flattened). */
  getComponent(refdes) {
    const c = this.components.get(refdes) ?? this.components.get(componentNameIdentity(refdes)) ?? this._componentLike(refdes);
    if (!c) throw new Error(`unknown component "${refdes}"`);
    return c;
  }
  /**
   * Rename a component when preserving its identity throughout the circuit.
   * Refdes values are intentionally conservative: they must begin with a
   * letter and contain only letters, digits, or underscores so terminal refs
   * (`REFDES.TERM`) remain unambiguous.
   */
  renameComponent(refdes, newRefdes, { displayLabel = null } = {}) {
    this.invalidateRoutingCache();
    const current = normalizeComponentRefdes(refdes);
    const component = this.getComponent(current);
    const next = componentNameIdentity(newRefdes);
    if (!IDENTITY.test(next)) {
      throw new Error(`"${next}" is not a component name. Use a letter first, and then letters, digits, or _.`);
    }
    const interfacePin = INTERFACE_PIN_TYPES.has(component.type);
    const interfaceNet = interfacePin ? this.netOfTerminal({ comp: current, term: 'p' }) : null;
    const interfacePinCount = interfaceNet
      ? interfaceNet.terminals.filter(({ comp }) => INTERFACE_PIN_TYPES.has(this.components.get(comp)?.type)).length
      : 0;
    const referenceMarker = isReferenceMarker(component);
    if (next === current) {
      if (interfaceNet && interfacePinCount <= 1) {
        const interfaceLabel = this.labelOf(current);
        const interfaceName = canonicalNetName(displayLabel ?? interfaceLabel?._text ?? next);
        if (interfaceName && interfaceNet.name !== interfaceName) this.renameNet(interfaceNet, interfaceName);
      }
      if (!isReferenceMarker(component)) {
        const label = this.labelOf(current);
        if (label && (displayLabel !== null || labelMatchesRefdes(label._text, current))) {
          label._text = componentLabelText(next, displayLabel ?? label._text);
          label.clearRenderedTextBounds();
        }
      }
      this._syncSizeLabel(component);
      this._syncValueLabel(component);
      return component;
    }
    if (this.components.has(next)) throw new Error(`component name "${next}" is already in use`);

    const ownedLabels = [...this.labels.values()].filter((label) => label.owner === current);
    this.components.delete(current);
    component.refdes = next;
    this.components.set(next, component);
    for (const net of this.nets.values()) {
      for (const terminal of net.terminals) {
        if (terminal.comp === current) terminal.comp = next;
      }
    }
    renameBeatObject(this, current, next);
    const clipped = this.analysisValues?.flow?.limits?.outputs;
    if (clipped?.[current]) { clipped[next] = clipped[current]; delete clipped[current]; }
    // The owner index cannot see owners change hands.
    this._ownerIndex = null;
    for (const label of ownedLabels) {
      label.owner = next;
      // A size, a value, or a coefficient keeps its text, also when it is
      // spelled as the old name (a gain K1 with the coefficient K1).
      if (label.role) continue;
      // Reference-marker labels can be local rail names, so preserve those
      // custom values. Interface pins participate in the same component
      // name/label contract as all the other symbols; their connected net is
      // renamed below when it has a single interface owner.
      const isRefdesLabel = labelMatchesRefdes(label._text, current);
      if (referenceMarker) {
        if (isRefdesLabel) {
          label._text = next;
          label.clearRenderedTextBounds();
        }
      } else {
        // Normal component-owned labels are instance labels by default. Keep
        // the refdes-derived occurrences synchronized, including explicit
        // `_{...}` source text, but keeps a deliberately customized
        // child label (owned-label edits are otherwise independent).
        if (isRefdesLabel || interfacePin) {
          label._text = componentLabelText(next, displayLabel ?? label._text);
          label.clearRenderedTextBounds();
        }
      }
    }
    if (interfacePin && interfaceNet && interfacePinCount <= 1) {
      const renamedNet = this.netOfTerminal({ comp: next, term: 'p' });
      const label = this.labelOf(next);
      if (label) {
        label._text = componentLabelText(next, displayLabel ?? label._text);
        label.clearRenderedTextBounds();
      }
      const interfaceName = canonicalNetName(label?._text || next);
      if (renamedNet && interfaceName && renamedNet.name !== interfaceName) this.renameNet(renamedNet, interfaceName);
    }
    this._ensureComponentInstanceLabel(component);
    this._syncSizeLabel(component);
    this._syncValueLabel(component);
    // The notes' mentions follow the part.
    this.notes = renameMentions(this.notes, current, next);
    for (const label of this.labels.values()) {
      if (label.table?.parts) label.table = { parts: label.table.parts.map((refdes) => (refdes === current ? next : refdes)) };
    }
    return component;
  }

  /** Ensure a component that supports instance labels has one.  This also
   * repairs legacy documents whose labels predate the owned-label model. */
  _ensureComponentInstanceLabel(component) {
    if (!component?.def?.labelOffset) return null;
    const existing = this.labelOf(component.refdes);
    if (existing) {
      const isSpecial = isReferenceMarker(component);
      if (!isSpecial && labelMatchesRefdes(existing._text, component.refdes)) {
        existing._text = componentLabelText(component.refdes, existing._text);
        existing.clearRenderedTextBounds();
      }
      return existing;
    }
    return this.addLabel({
      text: switchState(component) && component.value ? component.value : componentLabelText(component.refdes),
      math: switchState(component) && isTexSource(component.value),
      owner: component.refdes,
      offset: component.def.labelOffset,
      align: 'parent',
      style: { color: component.style.color },
    });
  }

  /** Keep optional signal-flow input signs as owned labels. The option is
   * authoritative; this method makes the persisted/rendered child labels an
   * idempotent projection of it. */
  _syncSignalInputLabels(component) {
    if (!isSignalFlowComponent(component)) return;
    const inputs = component.terminalDefs.filter((terminal) => terminal.signalRole === 'input');
    const inputNames = new Set(inputs.map((terminal) => terminal.name));
    component.negativeInputs = new Set([...component.negativeInputs].filter((name) => inputNames.has(name)));
    const existing = new Map();
    for (const label of [...this.labels.values()]) {
      if (label.owner !== component.refdes || label.role !== SIGNAL_INPUT_SIGN_ROLE) continue;
      if (!inputNames.has(label.signalTerminal) || existing.has(label.signalTerminal) || !component.negativeInputs.has(label.signalTerminal)) {
        this.labels.delete(label.id);
        continue;
      }
      existing.set(label.signalTerminal, label);
    }
    for (const terminal of inputs) {
      if (!component.negativeInputs.has(terminal.name)) continue;
      const offset = signalInputSignOffset(terminal);
      const label = existing.get(terminal.name) || this.addLabel({
        text: '−',
        owner: component.refdes,
        role: SIGNAL_INPUT_SIGN_ROLE,
        signalTerminal: terminal.name,
        offset,
        align: 'center',
        selectable: false,
        style: { color: component.style.color, width: 'thick' },
      });
      label._text = '−';
      label.offset = { ...offset };
      label.align = 'center';
      label.selectable = false;
      label.style.color = component.style.color;
      label.style.width = 'thick';
      label.clearRenderedTextBounds();
    }
    this.invalidateRoutingCache();
    return component;
  }

  /** Clear generated input signs whose terminals are no longer routed. */
  _syncSignalInputConnections() {
    for (const component of this.components.values()) {
      if (!isSignalFlowComponent(component)) continue;
      for (const terminal of component.terminalDefs) {
        if (terminal.signalRole !== 'input' || !component.negativeInputs.has(terminal.name)) continue;
        if (!this.netOfTerminal({ comp: component.refdes, term: terminal.name })) {
          component.negativeInputs.delete(terminal.name);
        }
      }
      this._syncSignalInputLabels(component);
    }
  }

  /** Join (or stop joining) a supply's bar to its aligned same-rail neighbors. */
  setSupplyBarJoin(refdes, join = true) {
    const component = this.getComponent(refdes);
    if (component.type !== 'supply') throw new Error(`component ${component.refdes} is not a supply. Only supply bars can join.`);
    component.joinBar = !!join;
    return component;
  }

  /** Name each supply of a joined bar immediately, so the bar stays one rail.
   *  Each supply keeps the name in its own owned label (a bar shows only
   *  one); an empty name clears them all back to the global supply rail.
   *  `offsets` optionally places a supply's new label. Its key is the refdes. */
  nameSupplyBar(refs, text, offsets = {}) {
    const supplies = refs.map((ref) => this.getComponent(ref));
    const other = supplies.find((component) => component.type !== 'supply');
    if (other) throw new Error(`component ${other.refdes} is not a supply`);
    const info = referenceMarkerInfo('supply');
    for (const component of supplies) {
      let label = this.labelOf(component.refdes);
      if (!text) {
        if (label) {
          label.setText('');
          this.removeLabel(label.id);
        }
        continue;
      }
      if (!label) {
        label = this.addLabel({
          text: '',
          owner: component.refdes,
          offset: offsets[component.refdes] || info.labelOffset,
          align: 'parent',
          style: { color: component.style.color },
        });
      }
      label.setText(text);
    }
    return supplies;
  }

  /** Toggle the polarity marker for one of the three signal-flow inputs. */
  setSignalInputNegative(refdes, terminalName, negative = true) {
    const component = this.getComponent(refdes);
    if (!isSignalFlowComponent(component)) throw new Error(`component ${component.refdes} has no signal-flow input polarity`);
    const terminal = component.terminalDefs.find((candidate) =>
      candidate.name === terminalName && candidate.signalRole === 'input');
    if (!terminal) throw new Error(`component ${component.refdes} has no signal-flow input "${terminalName}"`);
    if (negative) component.negativeInputs.add(terminal.name);
    else component.negativeInputs.delete(terminal.name);
    this._syncSignalInputLabels(component);
    return component;
  }

  /** Draw a voltage source with a waveform inside (sine, pulse, noise), or
   *  none; only a drawing, nothing the analysis reads. */
  setWaveform(refdes, waveform) {
    const component = this.getComponent(refdes);
    if (!WAVEFORM_TYPES.has(component.type)) throw new Error(`${component.refdes} is not a voltage source. Only voltage sources can show a waveform.`);
    const value = waveform === 'none' || !waveform ? null : String(waveform).toLowerCase();
    if (value !== null && !Object.hasOwn(SOURCE_WAVEFORMS, value)) throw new Error(`a waveform is ${Object.keys(SOURCE_WAVEFORMS).join(', ')} or none, not "${waveform}"`);
    component.waveform = value;
    return component;
  }

  /** Set (or with null clear) a transistor's size: a compact string such as
   * `2u/400n x4` or a `{ w, l, m }` object. `replacesName` makes the size
   * label stand in for the name label; `hidden` draws no size label at all
   * (a parts table shows the size instead). Both are kept when omitted. */
  setComponentSize(refdes, size, { replacesName, hidden } = {}) {
    const component = this.getComponent(refdes);
    if (!MOS_TYPES.has(component.type)) throw new Error(`${component.refdes} is not a transistor. Only MOS parts have a size.`);
    const previous = component.size;
    if (size === null || size === undefined || size === '') {
      component.size = null;
    } else {
      const parsed = typeof size === 'string' ? parseMosSize(size) : normalizeMosSize(size);
      if (!parsed) throw new Error('bad size');
      const replace = replacesName ?? !!previous?.replacesName;
      const hide = hidden ?? !!previous?.hidden;
      component.size = { w: parsed.w, l: parsed.l, m: parsed.m, ...(replace ? { replacesName: true } : {}), ...(hide ? { hidden: true } : {}) };
    }
    const sizeLabel = this.sizeLabelOf(component.refdes);
    // Taking the name's place puts the size label where the name is drawn,
    // and giving it back puts it under the name again.
    if (sizeLabel && !!previous?.replacesName !== !!component.size?.replacesName) {
      sizeLabel.offset = this._defaultSizeOffset(component);
    }
    this._syncSizeLabel(component);
    return component;
  }

  /** A transistor's size label, or null. */
  sizeLabelOf(refdes) {
    for (const label of this.labels.values()) if (label.owner === refdes && label.role === MOS_SIZE_ROLE) return label;
    return null;
  }

  /** Show a passive's or source's value on the drawing: 'beside' (below
   *  its name), 'replace' (in the name's place), or null (not at all). */
  setValueLabel(refdes, mode) {
    const component = this.getComponent(refdes);
    if (!VALUE_TYPES.has(component.type)) throw new Error(`${component.refdes} is a ${component.type}. Only passive parts and sources can show a value label.`);
    const next = mode === 'hidden' || mode === 'hide' || !mode ? null : mode;
    if (next !== null && !VALUE_LABEL_MODES.has(next)) throw new Error('a value label is beside (below the name), replace (in its place), or hide');
    if (component.valueLabel !== next) {
      for (const label of [...this.labels.values()]) {
        if (label.owner === component.refdes && label.role === PART_VALUE_ROLE) this.labels.delete(label.id);
      }
    }
    component.valueLabel = next;
    this._syncValueLabel(component);
    return component;
  }

  /** A part's value label, or null. */
  valueLabelOf(refdes) {
    for (const label of this.labels.values()) if (label.owner === refdes && label.role === PART_VALUE_ROLE) return label;
    return null;
  }

  /** The one label of `component` with `role`, which shows a value of the
   *  part. More of them, and each of them when it is not `shown`, go. */
  _derivedLabel(component, role, shown) {
    let label = null;
    for (const candidate of [...this.labels.values()]) {
      if (candidate.owner !== component.refdes || candidate.role !== role) continue;
      if (label || !shown) this.labels.delete(candidate.id);
      else label = candidate;
    }
    return label;
  }

  _setDerivedText(label, text) {
    if (label._text === text) return;
    label._text = text;
    label._mathBox = null;
    label.clearRenderedTextBounds();
  }

  /** Keep a value label an idempotent projection of the value: one label
   *  when the part shows its value and has one, its TeX from the value. A new one stands in the name's place, or a step past
   *  the name, away from the part. */
  _syncValueLabel(component) {
    if (!component || !VALUE_TYPES.has(component.type)) return null;
    const shown = !!component.valueLabel && !!String(component.value ?? '').trim();
    let label = this._derivedLabel(component, PART_VALUE_ROLE, shown);
    if (!shown) return null;
    const name = this.labelOf(component.refdes);
    const text = valueLabelTex(component);
    if (!label) {
      label = this.addLabel({
        text,
        math: true,
        owner: component.refdes,
        role: PART_VALUE_ROLE,
        offset: { ...(name?.offset || component.def.labelOffset || { x: 0, y: 0 }) },
        align: 'parent',
        style: { color: component.style.color },
      });
      if (component.valueLabel === 'beside' && name) {
        const at = name.anchorWorld();
        const center = component.transform;
        // Above a name that is above the part, else below the name.
        const up = at.y < center.y && Math.abs(at.y - center.y) >= Math.abs(at.x - center.x);
        label.moveTo(at.x, at.y + (up ? -2 : 2) * GRID);
      }
    } else this._setDerivedText(label, text);
    this.invalidateRoutingCache();
    return label;
  }

  _defaultSizeOffset(component) {
    const name = this.labelOf(component.refdes);
    return component.size?.replacesName
      ? { ...(name?.offset || component.def.labelOffset) }
      : { x: (name?.offset || component.def.labelOffset).x, y: (name?.offset || component.def.labelOffset).y + MOS_SIZE_OFFSET.y };
  }

  /** A transfer-function block's equation, drawn as an owned math label in
   *  the middle of its box; any other part has none. */
  _syncTransferFunctionLabel(component) {
    if (!component) return null;
    const gain = isCoefficientBlock(component);
    const variable = TRANSFER_FUNCTION_TYPES[component.type] || (gain ? 'gain' : null);
    let label = this._derivedLabel(component, TRANSFER_FUNCTION_ROLE, !!variable);
    if (!variable) return null;
    const quantizer = component.type === 'quantizer';
    const dither = component.type === 'dither';
    const tone = component.type === 'tone';
    // A number to six digits, a coefficient as written; the spaces in text,
    // which keeps them, so a name (amp) stays apart from FS.
    const sourceTex = (v) => (typeof v === 'string' ? v : Number(v.toPrecision(6)));
    const ditherTex = () => { const { shape, amplitude } = parseDither(component.value); return shape === 'gauss' ? `\\text{gauss } ${sourceTex(amplitude)}\\text{ FS rms}` : `\\text{${shape}} \\pm ${sourceTex(amplitude)}\\text{ FS}`; };
    const toneTex = () => {
      const { amplitude, frequency, phase } = parseTone(component.value);
      // A phase of 0 is not shown; a number has its degree sign, a coefficient has none.
      const phaseTex = phase === 0 ? '' : `\\text{, }\\varphi = ${sourceTex(phase)}${typeof phase === 'string' ? '' : '\\degree'}`;
      return `\\pm ${sourceTex(amplitude)}\\text{ FS, }f = ${sourceTex(frequency)}\\text{ }f_s${phaseTex}`;
    };
    const rateTex = () => `${component.type === 'downsample' ? '\\downarrow' : '\\uparrow'} ${component.value}`;
    const text = `$${isRateChanger(component) ? rateTex() : quantizer ? `N = ${component.value}` : dither ? ditherTex() : tone ? toneTex() : gain ? gainDisplay(component.value) : transferFunctionDisplay(component.value, variable)}$`;
    // A gain's short coefficient sits inside its triangle (centered on its
    // centroid, the part's origin); a longer one beside it, by one rule in
    // world terms: above a triangle the signal crosses horizontally, to the
    // right of one it runs up or down through. Re-placed on each transform.
    let offset = { x: 0, y: 0 };
    let align = 'center';
    // Inside a triangle, each coefficient is set a size smaller, so a signed
    // name (-g_1) clears the edges as a plain one (b_1) does.
    // A sampler's period and a quantizer's levels always go beside it.
    const sampler = component.type === 'sampler' || quantizer || dither || tone || component.type === 'constant';
    // A rate changer's factor is drawn inside its box, at the label's size.
    const rate = isRateChanger(component);
    const inside = rate || (gain && !sampler && gainFitsInside(component.value));
    const width = inside && !rate ? 'thin' : 'normal';
    if (gain && !inside) {
      const flow = applyDir(component.transform, 1, 0);
      const world = Math.abs(flow.x) > 0 ? { x: 0, y: -3 * GRID } : { x: 3 * GRID, y: 0 };
      const local = inverseTransform(component.transform, component.transform.x + world.x, component.transform.y + world.y);
      offset = { x: snap(local.x), y: snap(local.y) };
      align = world.x ? 'parent' : 'center';
    }
    if (!label) {
      label = this.addLabel({
        text, math: true, owner: component.refdes, role: TRANSFER_FUNCTION_ROLE,
        offset, align, selectable: false,
        style: { color: component.style.color, width },
      });
    } else this._setDerivedText(label, text);
    label.offset = offset;
    label.align = align;
    if (label.style.width !== width) {
      label.style.width = width;
      label.clearRenderedTextBounds();
    }
    this.invalidateRoutingCache();
    return label;
  }

  /** Keep a transistor's size label an idempotent projection of its size:
   * one label, its TeX derived from the size. */
  _syncSizeLabel(component) {
    if (!component) return null;
    const shown = !!component.size && !component.size.hidden;
    let label = this._derivedLabel(component, MOS_SIZE_ROLE, shown);
    if (!shown) return null;
    const text = mosSizeTex(component.size);
    if (!label) {
      label = this.addLabel({
        text,
        math: true,
        owner: component.refdes,
        role: MOS_SIZE_ROLE,
        offset: this._defaultSizeOffset(component),
        align: 'parent',
        style: { color: component.style.color },
      });
    } else this._setDerivedText(label, text);
    this.invalidateRoutingCache();
    return label;
  }


  _beginComponentEdit(refdes, previous) {
    const current = this._componentEdit;
    if (!current) {
      const topology = this._snapshotNetTopology();
      const pending = new Set();
      for (const saved of topology.nets) {
        if (saved.terminals.some((t) => t.comp === refdes)) pending.add(saved.id);
      }
      this._componentEdit = { topology, previous: new Map([[refdes, previous]]), pending };
      return;
    }
    if (!current.previous.has(refdes)) current.previous.set(refdes, previous);
    for (const saved of current.topology.nets) {
      if (saved.terminals.some((t) => t.comp === refdes)) current.pending.add(saved.id);
    }
  }

  _completeComponentEdit(netId) {
    const edit = this._componentEdit;
    if (!edit) return;
    edit.pending.delete(netId);
    if (edit.pending.size === 0 && !this._componentEditApplying) this._componentEdit = null;
  }

  _rollbackComponentEdit() {
    const edit = this._componentEdit;
    if (!edit) return false;
    for (const [refdes, transform] of edit.previous) {
      const c = this.components.get(refdes);
      if (c) c.transform = { ...transform };
    }
    this._restoreNetTopology(edit.topology);
    this.invalidateRoutingCache();
    this._componentEdit = null;
    return true;
  }

  moveComponent(refdes, x, y) {
    this.invalidateRoutingCache();
    const c = this.getComponent(refdes);
    const p = snapPoint(x, y);
    this._beginComponentEdit(refdes, { ...c.transform });
    c.transform.x = p.x;
    c.transform.y = p.y;
    if (this._componentEdit?.pending.size === 0) this._componentEdit = null;
    return c;
  }

  /** Resize a schematic block (or a chopper) from a world-space rectangle. The block's
   * origin follows the rectangle center, and occupied perimeter positions
   * stay fixed whenever the new rectangle can contain them. */
  resizeBlock(refdes, rect = {}) {
    const component = this.getComponent(refdes);
    if (component.type === 'chopper') return this._resizeChopper(component, rect);
    if (component.type !== 'block') throw new Error(`component ${refdes} is not a schematic block`);
    if (component.transform.rotation % 360 !== 0 || component.transform.mirrorX || component.transform.mirrorY) {
      throw new Error('resizing a rotated or mirrored schematic block is not supported');
    }
    const beforeTransform = { ...component.transform };
    const beforeSize = { ...component.blockSize };
    const beforeTerminals = component.blockTerminals.map((terminal) => ({ ...terminal }));
    const oldRect = {
      x: beforeTransform.x - beforeSize.w / 2,
      y: beforeTransform.y - beforeSize.h / 2,
      w: beforeSize.w,
      h: beforeSize.h,
    };
    const topology = this._snapshotNetTopology();
    const touched = new Set([...this.nets.values()].filter((net) => net.terminals.some((t) => t.comp === refdes)).map((net) => net.id));
    const connectedNames = new Set([...this.nets.values()].flatMap((net) =>
      (net.terminals || []).filter((terminal) => terminal.comp === refdes).map((terminal) => terminal.term)));
    const beforePoints = new Map(component.blockTerminals
      .filter((terminal) => connectedNames.has(terminal.name))
      .map((terminal) => [terminal.name, component.terminalWorld(terminal.name)]));
    let x = snap(Number(rect.x)); let y = snap(Number(rect.y));
    let w = Math.max(2 * GRID, snap(Number(rect.w)));
    let h = Math.max(2 * GRID, snap(Number(rect.h)));
    if (![x, y, w, h].every(Number.isFinite)) throw new Error('block rectangle must contain finite coordinates');

    // A shrinking edge possibly does not pass an occupied terminal. Top/bottom
    // terminals constrain horizontal edges with one-cell corner clearance;
    // left/right terminals constrain the corresponding side directly. This
    // lets growing a block preserve connected terminals when preventing a
    // shrink from silently relocating a wire endpoint.
    const limits = {
      left: Infinity,
      right: -Infinity,
      top: Infinity,
      bottom: -Infinity,
    };
    for (const terminal of beforeTerminals) {
      if (!beforePoints.has(terminal.name)) continue;
      const point = beforePoints.get(terminal.name);
      if (terminal.side === 'left') limits.left = Math.min(limits.left, point.x);
      if (terminal.side === 'right') limits.right = Math.max(limits.right, point.x);
      if (terminal.side === 'top' || terminal.side === 'bottom') {
        limits.left = Math.min(limits.left, point.x - GRID);
        limits.right = Math.max(limits.right, point.x + GRID);
      }
      if (terminal.side === 'top') limits.top = Math.min(limits.top, point.y);
      if (terminal.side === 'bottom') limits.bottom = Math.max(limits.bottom, point.y);
      if (terminal.side === 'left' || terminal.side === 'right') {
        limits.top = Math.min(limits.top, point.y - GRID);
        limits.bottom = Math.max(limits.bottom, point.y + GRID);
      }
    }
    let right = x + w;
    let bottom = y + h;
    if (x > oldRect.x && Number.isFinite(limits.left)) x = Math.min(x, limits.left);
    if (right < oldRect.x + oldRect.w && Number.isFinite(limits.right)) right = Math.max(right, limits.right);
    if (y > oldRect.y && Number.isFinite(limits.top)) y = Math.min(y, limits.top);
    if (bottom < oldRect.y + oldRect.h && Number.isFinite(limits.bottom)) bottom = Math.max(bottom, limits.bottom);
    if (right - x < 2 * GRID) {
      if (x > oldRect.x && right >= oldRect.x + oldRect.w) x = right - 2 * GRID;
      else if (right < oldRect.x + oldRect.w && x <= oldRect.x) right = x + 2 * GRID;
      else { x = oldRect.x; right = oldRect.x + oldRect.w; }
    }
    if (bottom - y < 2 * GRID) {
      if (y > oldRect.y && bottom >= oldRect.y + oldRect.h) y = bottom - 2 * GRID;
      else if (bottom < oldRect.y + oldRect.h && y <= oldRect.y) bottom = y + 2 * GRID;
      else { y = oldRect.y; bottom = oldRect.y + oldRect.h; }
    }
    // Round an odd span up by one cell on the side that moved; growing never
    // crosses an occupied terminal.
    if ((right - x) % (2 * GRID)) {
      if (x !== oldRect.x) x -= GRID;
      else right += GRID;
    }
    if ((bottom - y) % (2 * GRID)) {
      if (y !== oldRect.y) y -= GRID;
      else bottom += GRID;
    }
    w = right - x;
    h = bottom - y;
    const preserveSlots = new Map();
    for (const terminal of beforeTerminals) {
      const point = beforePoints.get(terminal.name);
      if (!point) continue;
      const offset = terminal.side === 'top' || terminal.side === 'bottom'
        ? point.x - x
        : point.y - y;
      preserveSlots.set(terminal.name, { side: terminal.side, offset });
    }
    try {
      component.setBlockSize({ w, h }, { preserveSlots });
      component.transform.x = x + w / 2;
      component.transform.y = y + h / 2;
      this._rerouteResized(component, beforePoints, touched);
      return component;
    } catch (error) {
      component.transform = beforeTransform;
      component.blockSize = beforeSize;
      component.blockTerminals = beforeTerminals;
      this._restoreNetTopology(topology);
      throw error;
    }
  }

  /** Give a multiplexer `count` inputs (2 to 8). The output stays put and
   * the inputs spread two cells apart around it; the select moves with the
   * body's bottom. An input that can go away when wired refuses the
   * change, which then leaves the part as it was. */
  setMuxInputs(refdes, count) {
    const component = this.getComponent(refdes);
    if (component.type !== 'mux') throw new Error(`${component.refdes} is not a multiplexer. Only multiplexers have an input count.`);
    const next = muxSymbol(muxInputCount(count));
    if (next === component.def) return component;
    const kept = new Set(next.terminals.map((t) => t.name));
    const touched = new Set();
    for (const net of this.nets.values()) {
      for (const t of net.terminals) {
        if (t.comp !== component.refdes) continue;
        if (!kept.has(t.term)) throw new Error(`${component.refdes}.${t.term} is wired: disconnect it before leaving ${next.terminals.length - 2} inputs`);
        touched.add(net.id);
      }
    }
    const before = component.def;
    const topology = this._snapshotNetTopology();
    const beforePoints = new Map(component.terminalDefs.filter((t) => kept.has(t.name)).map((t) => [t.name, component.terminalWorld(t.name)]));
    const label = this.labelOf(component.refdes);
    const labelOffset = label?.offset ? { ...label.offset } : null;
    try {
      component.def = next;
      // The name stays above the body unless it was moved.
      if (label && labelOffset && before.labelOffset && labelOffset.x === before.labelOffset.x && labelOffset.y === before.labelOffset.y) {
        label.offset = { ...next.labelOffset };
        label.clearRenderedTextBounds();
      }
      this._rerouteResized(component, beforePoints, touched);
      return component;
    } catch (error) {
      component.def = before;
      if (label && labelOffset) { label.offset = labelOffset; label.clearRenderedTextBounds(); }
      this._restoreNetTopology(topology);
      this.invalidateRoutingCache();
      throw error;
    }
  }

  /** Resize a chopper from a world-space rectangle, turned or mirrored as it
   * can be. On each axis the edge that did not move holds; its pins move with
   * the edges. */
  _resizeChopper(component, rect) {
    const refdes = component.refdes;
    const old = component.bboxWorld();
    const turned = component.transform.rotation % 180 !== 0;
    // Even cell counts keep the center, and so the pins, on the grid.
    const fit = (axis, span, min) => {
      let lo = snap(Number(rect[axis]));
      let hi = snap(Number(rect[axis]) + Number(rect[span]));
      if (![lo, hi].every(Number.isFinite)) throw new Error('chopper rectangle must contain finite coordinates');
      const length = min(hi - lo);
      if (lo !== old[axis]) lo = hi - length;
      else hi = lo + length;
      return { length, center: (lo + hi) / 2 };
    };
    const across = fit('x', 'w', turned ? blockSpan : chopperSpan);
    const down = fit('y', 'h', turned ? chopperSpan : blockSpan);
    const beforeTransform = { ...component.transform };
    const beforeSize = { ...component.blockSize };
    const topology = this._snapshotNetTopology();
    const touched = new Set([...this.nets.values()].filter((net) => net.terminals.some((t) => t.comp === refdes)).map((net) => net.id));
    const beforePoints = new Map(component.terminalDefs.map((t) => [t.name, component.terminalWorld(t.name)]));
    try {
      component.setChopperSize(turned ? { w: down.length, h: across.length } : { w: across.length, h: down.length });
      component.transform.x = across.center;
      component.transform.y = down.center;
      this._rerouteResized(component, beforePoints, touched);
      return component;
    } catch (error) {
      component.transform = beforeTransform;
      component.setChopperSize(beforeSize);
      this._restoreNetTopology(topology);
      throw error;
    }
  }

  /** Reroute the nets `touched` of a part just resized, its pins having been
   * at `beforePoints` (name -> world point). */
  _rerouteResized(component, beforePoints, touched) {
    const refdes = component.refdes;
    this.invalidateRoutingCache();
    // Each pin on a moved edge slides on its own, so only the legs at those
    // pins change; a net whose pins stay put keeps its drawing unless the
    // grown body now covers it.
    const terminals = new Map([...beforePoints].map(([name, before]) => [name, { before, after: component.terminalWorld(name) }]));
    const moved = new Map([[refdes, { dx: 0, dy: 0, slide: true, terminals }]]);
    const body = component.bboxWorld();
    for (const id of touched) {
      const net = this.nets.get(id);
      if (!net) continue;
      const slid = net.terminals.some((t) => {
        const move = t.comp === refdes && terminals.get(t.term);
        return move && (move.before.x !== move.after.x || move.before.y !== move.after.y);
      });
      const covered = () => net.paths().some((path) => path.some((p, i) => i > 0 && segThroughInterior(path[i - 1], p, body)));
      if (slid ? this.rerouteNet(net, moved) && !covered() : !covered()) continue;
      if (this.rerouteNet(net, 'refresh')) continue;
      throw new Error(`there is no clear route for net ${id} at this size of ${component.refdes}. Move a part to make room.`);
    }
    this.connectCoincident(refdes);
  }

  /** Re-place what a part's turn or mirror places: a coefficient keeps its
   *  label above or right of it in world terms. A caller that sets
   *  `transform` directly calls this after it. */
  componentTurned(refdes) {
    const c = this.components.get(refdes);
    if (c && isCoefficientBlock(c)) this._syncTransferFunctionLabel(c);
  }

  setTransform(refdes, { rotation, mirrorX, mirrorY } = {}) {
    this.invalidateRoutingCache();
    const c = this.getComponent(refdes);
    this._beginComponentEdit(refdes, { ...c.transform });
    this._componentEditApplying = true;
    try {
      if (rotation !== undefined) c.transform.rotation = quarterTurns(rotation);
      if (mirrorX !== undefined) c.transform.mirrorX = !!mirrorX;
      if (mirrorY !== undefined) c.transform.mirrorY = !!mirrorY;
      this.componentTurned(refdes);
      this.connectCoincident(refdes);
    } catch (err) {
      this._rollbackComponentEdit();
      throw err;
    } finally {
      this._componentEditApplying = false;
    }
    if (this._componentEdit?.pending.size === 0) this._componentEdit = null;
    return c;
  }

  /**
   * Connect any terminal of `refdes` (or of each component when omitted) that
   * sits EXACTLY on another component's terminal — touching pins connect, like
   * dropping a ground symbol onto a transistor source. After connected the two
   * terminals share a net, so dragging either component apart simply routes a
   * wire that keeps them joined. Returns the number of connections made.
   */
  connectCoincident(refdes) {
    let comps;
    if (Array.isArray(refdes)) {
      comps = refdes.map((r) => this.components.get(r)).filter(Boolean);
    } else {
      comps = refdes ? [this.components.get(refdes)].filter(Boolean) : [...this.components.values()];
    }
    if (comps.length === 0) return 0;
    // Position -> each component terminal sitting there (a point can be shared
    // by more than two pins).
    const at = new Map();
    for (const other of this.components.values()) {
      for (const t of other.worldTerminals()) {
        const key = `${t.x},${t.y}`;
        if (!at.has(key)) at.set(key, []);
        at.get(key).push({ comp: other.refdes, term: t.name });
      }
    }
    let made = 0;
    for (const c of comps) {
      for (const t of c.worldTerminals()) {
        for (const hit of at.get(`${t.x},${t.y}`) || []) {
          if (hit.comp === c.refdes) continue;
          const mine = this.netOfTerminal({ comp: c.refdes, term: t.name });
          const theirs = this.netOfTerminal(hit);
          if (mine && theirs && mine.id === theirs.id) continue;
          try {
            this.connect(`${c.refdes}.${t.name}`, `${hit.comp}.${hit.term}`);
          } catch (error) {
            // A design opens, also with a contact that cannot be a net.
            if (!this._loading) throw error;
            continue;
          }
          made++;
        }
      }
    }
    return made;
  }

  /** Link a part to another design by name (null or '' unlinks). */
  setLink(refdes, name) {
    const component = this.getComponent(refdes);
    if (component.type === 'solder') throw new Error('a solder dot cannot link to a design');
    component.link = normalizeDesignLink(name);
    return component;
  }

  setValue(refdes, value) {
    const c = this.getComponent(refdes);
    if (this._syncSwitchLabel(refdes, value)) return c;
    // A transfer function (or a gain) must read; its box (and pins) follow
    // the equation.
    if (TRANSFER_FUNCTION_TYPES[c.type] || isCoefficientBlock(c)) {
      if (c.type === 'quantizer') value = String(parseLevels(value));
      else if (c.type === 'dither') value = ditherValueText(parseDither(value));
      else if (c.type === 'tone') value = toneValueText(parseTone(value));
      else if (isRateChanger(c)) value = String(parseRate(value));
      else if (isCoefficientBlock(c)) parseGain(value);
      else readTransferFunction(value, TRANSFER_FUNCTION_TYPES[c.type]);
      c.value = String(value).trim();
      this._syncTransferFunctionLabel(c);
      this.invalidateRoutingCache();
      return c;
    }
    c.value = String(value);
    if (isReferenceMarker(c) && this.labelOf(refdes)) this._syncReferenceMarkerLabel(refdes, c.value);
    this._syncValueLabel(c);
    return c;
  }

  /** Persist optional textbook small-signal metadata on a device.  These
   * attributes are descriptive model hints, not electrical connectivity. */
  setComponentAnalysis(refdes, attrs = {}) {
    const component = this.getComponent(refdes);
    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(attrs, key);
    const model = hasOwn('model') ? attrs.model : attrs.smallSignalModel;
    const role = attrs.role;
    const clmValue = hasOwn('channelLengthModulation')
      ? attrs.channelLengthModulation
      : hasOwn('clm')
        ? attrs.clm
        : (attrs.ignoreChannelLengthModulation === undefined
          ? undefined
          : (attrs.ignoreChannelLengthModulation ? 'ignore' : 'finite'));
    const gmroValue = hasOwn('gmroLarge')
      ? attrs.gmroLarge
      : hasOwn('gmro')
        ? attrs.gmro
        : undefined;
    const bodyEffectValue = hasOwn('ignoreBodyEffect')
      ? attrs.ignoreBodyEffect
      : hasOwn('bodyEffect')
        ? (attrs.bodyEffect === null || attrs.bodyEffect === undefined || attrs.bodyEffect === ''
          ? attrs.bodyEffect
          : String(attrs.bodyEffect).toLowerCase() === 'ignore')
        : undefined;
    const resistanceValue = hasOwn('resistance')
      ? attrs.resistance
      : hasOwn('resistancePolicy')
        ? attrs.resistancePolicy
        : hasOwn('infiniteResistance')
          ? (attrs.infiniteResistance ? 'infinite' : 'finite')
          : undefined;
    const normalizeOptionalBoolean = (value, label) => {
      if (value === undefined || value === null || value === '') return value;
      if (value === true || value === false) return value;
      const normalized = String(value).trim().toLowerCase();
      if (['true', 'yes', 'large', 'ignore', 'ignored'].includes(normalized)) return true;
      if (['false', 'no', 'exact', 'finite', 'include', 'included', 'retain'].includes(normalized)) return false;
      throw new Error(`unknown ${label} override "${value}"`);
    };
    const normalizedGmro = normalizeOptionalBoolean(gmroValue, 'g_m r_o');
    const normalizedBodyEffect = normalizeOptionalBoolean(bodyEffectValue, 'body-effect');
    const normalizeResistance = (value) => {
      if (value === undefined || value === null || value === '') return value;
      if (value === true) return 'infinite';
      if (value === false) return 'finite';
      const normalized = String(value).trim().toLowerCase().replace(/_/g, '-');
      if (['infinite', 'inf', 'ignore', 'open', 'large'].includes(normalized)) return 'infinite';
      if (['finite', 'exact', 'retain', 'include'].includes(normalized)) return 'finite';
      throw new Error(`unknown resistance override "${value}"`);
    };
    const normalizedResistance = normalizeResistance(resistanceValue);
    // A device's own capacitances: 'include' or 'omit' override the request's
    // global choice, null follows it.
    const parasiticsValue = hasOwn('parasitics')
      ? attrs.parasitics
      : hasOwn('deviceCapacitances') ? attrs.deviceCapacitances : undefined;
    const normalizeParasitics = (value) => {
      if (value === undefined || value === null || value === '') return value;
      if (value === true) return 'include';
      if (value === false) return 'omit';
      const normalized = String(value).trim().toLowerCase();
      if (['include', 'included', 'on', 'yes'].includes(normalized)) return 'include';
      if (['omit', 'omitted', 'off', 'no', 'ignore'].includes(normalized)) return 'omit';
      throw new Error(`unknown parasitics override "${value}"`);
    };
    const normalizedParasitics = normalizeParasitics(parasiticsValue);
    if (normalizedParasitics !== undefined && normalizedParasitics !== null
      && !MOS_TYPES.has(component.type)) {
      throw new Error(`parasitics overrides apply only to MOS components, not ${component.type}`);
    }
    const normalizedModel = model === undefined ? undefined : normalizeSmallSignalDeviceModel(model);
    const opampModel = ['ideal', 'finite-gain', 'gbw'].includes(normalizedModel);
    if (normalizedModel && opampModel !== ['opamp', 'opamp_diff', 'opamp_diff_cmfb'].includes(component.type)) {
      throw new Error(opampModel ? `opamp models apply only to opamps, not ${component.type}` : `the ${normalizedModel} model does not apply to an opamp`);
    }
    if (role !== undefined && role !== null && role !== '' && !['dc-bias', 'input', 'output'].includes(String(role))) {
      throw new Error(`unknown small-signal device role "${role}"`);
    }
    if (normalizedResistance !== undefined && normalizedResistance !== null
      && !['resistor', 'variable_resistor', 'diode'].includes(component.type)) {
      throw new Error(`resistance overrides apply only to resistors and diodes, not ${component.type}`);
    }
    if (clmValue !== undefined && clmValue !== null && clmValue !== ''
      && !['ignore', 'finite'].includes(String(clmValue).toLowerCase())) {
      throw new Error(`unknown channel-length modulation policy "${clmValue}"`);
    }
    component.analysis = {
      model: normalizedModel === undefined ? component.analysis?.model || null : normalizedModel,
      role: role === undefined ? component.analysis?.role || null : (role ? String(role) : null),
      channelLengthModulation: clmValue === undefined
        ? component.analysis?.channelLengthModulation || null
        : (clmValue ? String(clmValue).toLowerCase() : null),
      resistance: normalizedResistance === undefined
        ? component.analysis?.resistance || null
        : (normalizedResistance ? String(normalizedResistance).toLowerCase() : null),
      gmroLarge: normalizedGmro === undefined
        ? component.analysis?.gmroLarge ?? null
        : normalizedGmro,
      ignoreBodyEffect: normalizedBodyEffect === undefined
        ? component.analysis?.ignoreBodyEffect ?? null
        : normalizedBodyEffect,
      parasitics: normalizedParasitics === undefined
        ? component.analysis?.parasitics ?? null
        : (normalizedParasitics || null),
    };
    // Interface-port roles describe the electrical net, so keep the two
    // representations synchronized regardless of which context menu changed
    // them. Clearing a port role also clears the role on its attached net;
    // `setNetAnalysis` below propagates that clear to any sibling ports.
    if (hasOwn('role') && INTERFACE_PIN_TYPES.has(component.type)) {
      for (const terminal of component.terminalDefs) {
        const net = this.netOfTerminal({ comp: component.refdes, term: terminal.name });
        if (net) this.setNetAnalysis(net, {
          role: component.analysis.role,
          acGround: component.analysis.role === 'dc-bias',
        });
      }
    }
    return component;
  }

  /** Persist optional analysis metadata on a physical net. */
  setNetAnalysis(netOrId, attrs = {}) {
    const net = this._resolveNet(netOrId);
    const role = attrs.role;
    if (role !== undefined && role !== null && role !== '' && !['dc-bias', 'input', 'output'].includes(String(role))) {
      throw new Error(`unknown small-signal net role "${role}"`);
    }
    const nextRole = role === undefined ? net.analysis?.role || null : (role ? String(role) : null);
    const nextAcGround = attrs.acGround === undefined
      ? role === undefined ? !!net.analysis?.acGround : nextRole === 'dc-bias'
      : !!attrs.acGround;
    net.analysis = { role: nextRole, acGround: nextAcGround };
    if (net.analysis.role === 'dc-bias') net.analysis.acGround = true;
    if (role !== undefined || attrs.acGround !== undefined) {
      const syncedRole = net.analysis.role || (net.analysis.acGround ? 'dc-bias' : null);
      for (const terminal of net.terminals) {
        const component = this.components.get(terminal.comp);
        if (!component || !INTERFACE_PIN_TYPES.has(component.type)) continue;
        component.analysis = { ...component.analysis, role: syncedRole };
      }
    }
    return net;
  }

  removeComponent(refdes) {
    this.invalidateRoutingCache();
    const c = this.getComponent(refdes);
    if (c.type === 'solder') this.suppressedJunctions.add(`${c.transform.x},${c.transform.y}`);
    const touched = [];
    for (const net of this.nets.values()) {
      const wasMember = net.terminals.some((t) => t.comp === refdes);
      net.terminals = net.terminals.filter((t) => t.comp !== refdes);
      if (net.terminals.length === 0 && (!net.preserveEmpty || !this._netHasGeometry(net))) {
        this.removeNet(net);
      } else if (wasMember) touched.push(net);
    }
    for (const [id, l] of [...this.labels]) if (l.owner === refdes) this.labels.delete(id);
    this.components.delete(refdes);
    // Removing one of several ports can leave a sole port behind, and a sole
    // port names its net. Settle that here so the identity is never stale.
    if (INTERFACE_PIN_TYPES.has(c.type)) {
      for (const net of touched) this._syncInterfacePinLabels(net, { enforceName: true });
    }
    this.syncJunctionSolders();
    return true;
  }
  addAnnotation(kind, opts = {}) {
    if (!isShapeKind(kind)) throw new Error(`unknown annotation kind "${kind}"`);
    const points = ['arrow', 'line'].includes(kind) && Array.isArray(opts.points)
      ? opts.points.map((point) => ({ x: snap(point.x), y: snap(point.y) }))
      : null;
    const a = points?.[0] || { x: snap(opts.x || 0), y: snap(opts.y || 0) };
    const b = points?.at(-1) || (opts.end ? { x: snap(opts.end.x), y: snap(opts.end.y) } : a);
    const pathLength = points?.reduce((sum, point, index) => index ? sum + Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) : 0, 0)
      ?? Math.hypot(a.x - b.x, a.y - b.y);
    if (kind === 'arrow' && ((points && points.length < 2) || pathLength < GRID * 2)) throw new Error('arrow must have non-zero length and minimum length of two grid cells');
    if (kind === 'box' && (a.x === b.x || a.y === b.y)) throw new Error('box must have non-zero width and height');
    if (kind === 'line' && (!points || points.length < 2 || points.every((point) => point.x === a.x && point.y === a.y))) throw new Error('line must have at least two distinct points');
    const shape = this.addLabel({
      ...opts,
      kind,
      text: '',
      style: { ...(opts.style || {}), lineStyle: opts.style?.lineStyle || (kind === 'box' ? 'dashed' : 'solid') },
      x: a.x,
      y: a.y,
      end: b,
      ...(points ? { points } : {}),
    });
    if (opts.text) {
      const child = this.addLabel({
        text: opts.text,
        align: opts.align,
        parent: shape.id,
        x: opts.textAnchor?.x ?? a.x,
        y: opts.textAnchor?.y ?? a.y,
        style: { color: shape.style.color },
      });
      if (!opts.textAnchor) {
        const w = child.colWidth() * GRID;
        const h = child.rowHeight() * GRID;
        if (kind === 'box') {
          const top = Math.min(a.y, b.y);
          child.anchor = { x: snap((a.x + b.x) / 2), y: snap(top - h / 2) };
        } else {
          // Place an arrow caption against the first authored segment. For an
          // orthogonal route this keeps the caption aligned with the shaft,
          // instead of hanging diagonally from the first corner. Preserve the
          // Preserve quadrant placement for diagonal arrows.
          const first = points?.[1] || b;
          const dx = Math.sign(first.x - a.x);
          const dy = Math.sign(first.y - a.y);
          const orthogonal = (dx === 0) !== (dy === 0);
          child.anchor = {
            x: snap(orthogonal && dx !== 0 ? (dx > 0 ? a.x - w / 2 : a.x + w / 2) : (dx > 0 ? a.x - w / 2 : dx < 0 ? a.x + w / 2 : a.x)),
            y: snap(orthogonal && dy !== 0 ? (dy > 0 ? a.y - h / 2 : a.y + h / 2) : (dy > 0 ? a.y - h / 2 : dy < 0 ? a.y + h / 2 : a.y)),
          };
        }
      }
    }
    return shape;
  }

  // ----- labels -------------------------------------------------

  addLabel(opts = {}) {
    this.invalidateRoutingCache();
    if (opts.owner && opts.netId) throw new Error('label cannot have both owner and netId');
    const inst = new LabelInstance(this, opts);
    if (this.labels.has(inst.id)) throw new Error(`label id "${inst.id}" already in use`);
    this.labels.set(inst.id, inst);
    return inst;
  }

  _resolveNet(netOrId) {
    const net = typeof netOrId === 'string' ? this.nets.get(netOrId) : netOrId;
    if (!net || !this.nets.has(net.id)) throw new Error(`unknown net "${netOrId?.id || netOrId}"`);
    return net;
  }

  renameNet(netOrId, name, { markerLabels = true } = {}) {
    this.invalidateRoutingCache();
    const net = this._resolveNet(netOrId);
    const previousGroup = this.netGroupKey(net);
    const previousName = net.name;
    const canonical = canonicalNetName(name);
    if (!canonical && this.netLabels(net).length > 0) throw new Error(`cannot clear the name of net ${net.id} when net labels are attached`);
    // A comma only separates the nets a name lists (bus.js).
    if (netNameParts(canonical).some((part) => !part)) throw new Error(`net name "${canonical}" lists an empty name: a comma separates parallel nets`);
    net.name = canonical;
    // Renaming an unnamed reference-attached net away from its global rail
    // name makes that marker local.  Persist the same child label used by the
    // inline reference editor so analysis and the net list agree about the
    // new rail scope. A batch rename (`markerLabels: false`) renames the rail
    // itself instead: its markers stay unlabeled.
    if (canonical && markerLabels) {
      for (const terminal of net.terminals) {
        const component = this.components.get(terminal.comp);
        if (!isReferenceMarker(component)) continue;
        const info = referenceMarkerInfo(component.type);
        if (terminal.term !== info?.terminal || referenceMarkerName(component) || isReferenceMarkerGlobalName(info, canonical)) continue;
        this.addLabel({
          text: canonical,
          owner: component.refdes,
          referenceLocal: false,
          offset: info.labelOffset,
          align: 'parent',
          style: { color: component.style.color },
        });
      }
    }
    for (const label of this.labels.values()) {
      if (label.netId === net.id) label.clearRenderedTextBounds();
    }
    this._syncInterfacePinLabels(net);
    this._syncReferenceMarkerLabels(net);
    // A label of a different width can lose its wire.
    this._repairNetLabels(net);
    this.netNameWarnings = this.netNameWarnings.filter((warning) => warning.netId !== net.id);
    this._carryNetHighlight(previousGroup, this.netGroupKey(net));
    this._renameNetMentions(previousName, canonical);
    return net;
  }

  /** The notes' mentions of a net renamed from `from` follow it to `to`,
   *  after nothing else answers to the old name: a net of an equally named
   *  group renamed alone leaves it to the others, and a part of the name
   *  keeps it (mentions find parts first). */
  _renameNetMentions(from, to) {
    if (!this.notes || !from || !to || from === to) return;
    if (resolveMention(this, from)) return;
    this.notes = renameMentions(this.notes, from, to);
  }

  /** Rename a net together with each net in its electrical group (equally
   *  named nets, or each net on one unnamed rail), so a virtual connection
   *  survives the rename. A bus keeps its bit nets' names: only nets in the
   *  same group follow. A batch rename never gives rail markers child labels;
   *  only renaming a marker itself detaches it from its rail. Returns the
   *  renamed nets, `net` first. */
  renameNetGroup(netOrId, name) {
    const net = this._resolveNet(netOrId);
    const key = this.netGroupKey(net);
    const group = [net, ...[...this.nets.values()].filter((candidate) => candidate !== net && this.netGroupKey(candidate) === key)];
    for (const member of group) this.renameNet(member, name, { markerLabels: false });
    return group;
  }

  // ----- persistent net highlights -------------------------------------

  /** Unnamed global reference marker (ground, supply, VCM) that names this
   * net with its rail name, or null. */
  unnamedReferenceInfo(net) {
    for (const terminal of net?.terminals || []) {
      const component = this.components.get(terminal.comp);
      if (!isReferenceMarker(component) || referenceMarkerIsLocal(component)) continue;
      const info = referenceMarkerInfo(component.type);
      if (info?.terminal === terminal.term && isReferenceMarkerGlobalName(info, net.name)) return info;
    }
    return null;
  }

  /** The electrical group a physical net belongs to: nets on one unnamed
   * rail share the rail name, equally named nets are virtually connected,
   * and any other net stands alone under its id. A bus, bit, or list name
   * is one group however it is spelled: either brackets, or its bits listed
   * (`D<1>,D<0>` is `D<1:0>`, bus.js busGroupName). */
  netGroupKey(net) {
    if (!net?.id) return '';
    const rail = this.unnamedReferenceInfo(net)?.globalName;
    return `name:${rail || busGroupName(net.name) || railNameKey(net.name) || net.id}`;
  }

  /** Show or hide a bus net's bit counts beside its slashes. Returns
   *  whether they are shown; a net that is not a multi-bit bus shows none. */
  setBusCountShown(netOrId, show) {
    const net = this._resolveNet(netOrId);
    if (!busWidth(net.name) && show) throw new Error(`net ${net.name || net.id} is not a multi-bit bus`);
    net.busCount = show ? (net.busCount || { offsets: {} }) : null;
    return !!net.busCount;
  }

  /** Show or hide a bus net's slashes; its bit counts go with them.
   *  Returns whether they are shown. */
  setBusSlashShown(netOrId, show) {
    const net = this._resolveNet(netOrId);
    if (!busWidth(net.name)) throw new Error(`net ${net.name || net.id} is not a multi-bit bus`);
    net.busSlashHidden = !show;
    return !net.busSlashHidden;
  }

  /** Place one bit-count label at `offset` from its slash (`key`). */
  moveBusCountLabel(netOrId, key, offset) {
    const net = this._resolveNet(netOrId);
    if (!net.busCount) throw new Error(`net ${net.name || net.id} shows no bit count`);
    net.busCount.offsets[key] = { x: Math.round(offset.x / (GRID / 2)) * (GRID / 2), y: Math.round(offset.y / (GRID / 2)) * (GRID / 2) };
  }

  /** Highlight color token of a net's electrical group, or null. A bus or
   * bit net shows the latest probe on any name it connects to. */
  netHighlight(net) {
    return busNetHighlight(this, this.netHighlights, net);
  }

  /** Advance a group's highlight to the next color no other highlighted
   * group uses; past the last color it clears. Returns the new color. */
  cycleNetHighlight(netOrId) {
    const key = this.netGroupKey(this._resolveNet(netOrId));
    const live = this._liveNetGroups();
    const taken = new Set([...this.netHighlights]
      .filter(([other]) => other !== key && live.has(other))
      .map(([, color]) => color));
    const current = this.netHighlights.get(key);
    const from = current ? NET_HIGHLIGHT_COLORS.indexOf(current) + 1 : 0;
    const next = NET_HIGHLIGHT_COLORS.slice(from).find((color) => !taken.has(color)) || null;
    if (!current && !next) throw new Error('all highlight colors are in use');
    applyNetProbe(this.netHighlights, key, next);
    return next;
  }

  /** Give a net's group the highlight `color` (a NET_HIGHLIGHT_COLORS token),
   * or clear it with null. */
  setNetHighlight(netOrId, color) {
    if (color !== null && !NET_HIGHLIGHT_COLORS.includes(color)) throw new Error(`unknown highlight color "${color}"`);
    applyNetProbe(this.netHighlights, this.netGroupKey(this._resolveNet(netOrId)), color);
    return color;
  }

  /** Remove each net highlight. Returns how many groups were highlighted. */
  clearNetHighlights() {
    const live = this._liveNetGroups();
    const count = [...this.netHighlights.keys()].filter((key) => live.has(key)).length;
    this.netHighlights.clear();
    return count;
  }

  _liveNetGroups() {
    return new Set([...this.nets.values()].map((net) => this.netGroupKey(net)));
  }

  /** A rename that moves a whole group to a new key keeps its highlight. A
   * net leaving a group that still has other members leaves it uncolored. */
  _carryNetHighlight(from, to) {
    if (from && from !== to && !this._liveNetGroups().has(from)) renameBeatHighlightKey(this, from, to);
    if (!from || from === to || !this.netHighlights.has(from) || this.netHighlights.has(to)) return;
    if (this._liveNetGroups().has(from)) return;
    this.netHighlights.set(to, this.netHighlights.get(from));
    this.netHighlights.delete(from);
  }

  /** A port's owned label is its identity, exactly like each other
   * component's, so two ports can never carry one name.  A port additionally
   * NAMES its physical net: when it is the only interface pin on that net,
   * the net name and the port identity are one thing and renaming either
   * renames both.  Several ports on one net keep their own identities and the
   * net keeps a single name, and a net name that cannot be a component
   * identity (not a valid refdes, or already taken) likewise leaves the port
   * alone -- that port simply does not name this net.  Authored textbook
   * markup (`V_{IN}`) remains the display source of both. */
  _syncInterfacePinLabels(netOrId, { enforceName = false, preserveSource = false } = {}) {
    const net = this._resolveNet(netOrId);
    const pins = net.terminals
      .map(({ comp }) => this.components.get(comp))
      .filter((component) => component && INTERFACE_PIN_TYPES.has(component.type));
    if (!pins.length) return net;
    if (pins.length > 1) {
      // Several ports share one physical net.  Each keeps its own identity;
      // the net keeps one name and takes the first port's only when it has
      // none of its own, the same first-wins rule net merges use.
      if (!net.name) {
        const firstLabel = this.labelOf(pins[0].refdes);
        net.name = canonicalNetName(firstLabel?._text || pins[0].refdes);
      }
      return net;
    }
    const pin = pins[0];
    const label = this.labelOf(pin.refdes);
    if (preserveSource && !enforceName && net.name) {
      const raw = label?._text || '';
      // Older documents stored a compact net name alongside a formatted
      // interface label. Promote that authored source during load so the
      // label does not lose its subscript on the next synchronization.
      if (raw && /[_^]\{/.test(raw)
          && normalizeComponentRefdes(raw) === normalizeComponentRefdes(pin.refdes)
          && normalizeComponentRefdes(net.name) === normalizeComponentRefdes(pin.refdes)) {
        net.name = canonicalNetName(raw);
      }
    }
    if (enforceName || !net.name) {
      // Keep authored subscript markup on the physical name. Connectivity
      // still uses the component's compact refdes; net names are display
      // sources and can carry the same textbook markup as their pin label.
      const preferred = canonicalNetName(label?._text || pin.refdes);
      if (preferred && net.name !== preferred) net.name = preferred;
    } else if (!this._portNetName(net, pin)
        && this._adoptNetNameAsPortIdentity(net, pin)) {
      // The net was renamed from the net side; that renames its sole port so
      // one identity remains.  When the name cannot be an identity the label
      // below falls back to the port's own, so it never shows another
      // component's name.
      return net;
    }
    const source = this._portNetName(net, pin)
      ? net.name
      : label?._text;
    const display = componentLabelText(pin.refdes, source);
    if (label && label._text !== display) {
      label._text = display;
      label.clearRenderedTextBounds();
    }
    return net;
  }

  /** Whether the name of `net` is that of its port `pin`: the same identity,
   *  or the text of the port's own label. */
  _portNetName(net, pin) {
    return normalizeComponentRefdes(net.name) === pin.refdes
      || canonicalNetName(net.name) === canonicalNetName(this.labelOf(pin.refdes)?._text || '');
  }

  /** Renaming a net renames the port that names it.  A name that cannot be a
   * component identity is kept by the net alone: the rename is never lost and
   * never silently duplicates another component's name. */
  _adoptNetNameAsPortIdentity(net, pin) {
    const source = canonicalNetName(net.name);
    const next = normalizeComponentRefdes(source);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(next) || this.components.has(next)) return false;
    this.renameComponent(pin.refdes, next, { displayLabel: source });
    return true;
  }

  /** Ordinary component instance labels are the presentation of the
 * component's canonical name, not independent child annotations. Editing
 * one therefore validates and renames the component atomically. Interface
 * pins take the same path: their label is their identity, and renaming the
 * component renames the net it names. */
  _syncComponentLabel(refdes, text) {
    const component = this.components.get(refdes);
    if (!component || isReferenceMarker(component)) return false;
    if (this._syncSwitchLabel(refdes, text)) return true;
    const next = componentNameIdentity(text);
    if (!IDENTITY.test(next)) throw new Error(`invalid component name "${String(text).trim()}"`);
    this.renameComponent(refdes, next, { displayLabel: text });
    return true;
  }

  _syncReferenceMarkerLabel(refdes, text) {
    const component = this.components.get(refdes);
    if (!isReferenceMarker(component)) return false;
    const previous = referenceMarkerName(component);
    const next = canonicalNetName(text);
    const owned = this.labelOf(refdes);
    if (owned) owned.referenceLocal = true;
    component.value = next;
    for (const label of this.labels.values()) {
      if (label.owner === refdes && label._text !== next) {
        label._text = next;
        label.clearRenderedTextBounds();
      }
    }
    const info = referenceMarkerInfo(component.type);
    const net = this.netOfTerminal({ comp: refdes, term: info.terminal });
    if (net && next && net.name !== next) this.renameNet(net, next);
    else if (net && !next && previous && net.name === previous) this.renameNet(net, info.globalName);
    this.invalidateRoutingCache();
    return true;
  }

  _markReferenceLabelsLocal(netOrId) {
    const net = this._resolveNet(netOrId);
    for (const terminal of net.terminals) {
      const component = this.components.get(terminal.comp);
      if (!isReferenceMarker(component)) continue;
      const label = this.labelOf(component.refdes);
      if (label) label.referenceLocal = true;
    }
    return net;
  }

  _syncReferenceMarkerLabels(netOrId) {
    const net = this._resolveNet(netOrId);
    for (const terminal of net.terminals) {
      const component = this.components.get(terminal.comp);
      if (!isReferenceMarker(component) || !referenceMarkerName(component)) continue;
      const info = referenceMarkerInfo(component.type);
      if (terminal.term !== info.terminal) continue;
      component.value = net.name;
      for (const label of this.labels.values()) {
        if (label.owner === component.refdes) label._text = net.name;
      }
    }
    return net;
  }

  /** Name a marker-attached net only when it is currently unnamed.  The
   * marker's value is intentionally not used as a global reference when it is
   * non-empty: that is the explicit local-label escape hatch. */
  _syncReferenceMarkerNetName(netOrId) {
    const net = this._resolveNet(netOrId);
    if (net.name) return net;
    for (const terminal of net.terminals) {
      const component = this.components.get(terminal.comp);
      if (!isReferenceMarker(component)) continue;
      const info = referenceMarkerInfo(component.type);
      if (terminal.term !== info.terminal) continue;
      const name = referenceMarkerName(component) || info.globalName;
      if (name) {
        net.name = name;
        break;
      }
    }
    return net;
  }

  _isAutoReferenceName(net, name) {
    if (!net || !name) return false;
    return net.terminals.some((terminal) => {
      const component = this.components.get(terminal.comp);
      if (!isReferenceMarker(component) || referenceMarkerName(component)) return false;
      const info = referenceMarkerInfo(component.type);
      return terminal.term === info.terminal && isReferenceMarkerGlobalName(info, name);
    });
  }

  _defaultNetLabelSide(net, anchor) {
    const p = snapPoint(anchor?.x, anchor?.y);
    for (const path of net.paths()) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1];
        const b = path[i];
        if (!pointOnPath(p, [a, b])) continue;
        if (a.y === b.y) return 'above';
        if (a.x === b.x) return 'left';
      }
    }
    return 'above';
  }

  addNetLabel(netOrId, nameOrOpts = {}, maybeOpts = {}) {
    const net = this._resolveNet(netOrId);
    const opts = typeof nameOrOpts === 'string'
      ? { ...maybeOpts, text: nameOrOpts }
      : { ...(nameOrOpts || {}) };
    if (opts.id && this.labels.has(String(opts.id))) throw new Error(`label id "${opts.id}" already in use`);
    const requestedName = opts.name !== undefined ? opts.name : opts.text;
    const anchor = opts.anchor || { x: opts.x || 0, y: opts.y || 0 };
    const targetName = canonicalNetName(requestedName !== undefined ? requestedName : net.name);
    if (!targetName) throw new Error('net label requires a non-empty net name');
    const onPath = this._netLabelAnchorOnPath(net, anchor);
    const explicitSide = ['above', 'below', 'left', 'right'].includes(opts.netSide);
    // Off the wire, a label needs a side that puts its box against it.
    if (!onPath && !explicitSide) throw new Error('net label anchor must lie on a drawable net path');
    if (opts.text !== undefined || opts.name !== undefined) {
      this.renameNet(net, targetName);
    }
    const netSide = explicitSide ? opts.netSide : this._defaultNetLabelSide(net, anchor);
    const label = this.addLabel({ ...opts, text: net.name, name: undefined, owner: null, netId: net.id, netSide, offset: null, x: anchor.x, y: anchor.y, style: opts.style || { color: net.style.color } });
    if (!onPath && !this.netLabelFits(label)) {
      this.labels.delete(label.id);
      throw new Error('a net label must touch its net\'s wire');
    }
    // A side that puts the wire through the text gives way.
    this._repairNetLabels(net);
    return label;
  }

  /** Whether `label` can sit validly on `net` (its own by default) with
   *  its anchor at `anchor` on side `side` (netLabelBoxTouches). */
  netLabelFits(label, anchor = label.anchorWorld(), side = label.netSide, net = this.nets.get(label.netId)) {
    if (!net) return false;
    const saved = { anchor: label.anchor, netSide: label.netSide };
    label.anchor = snapPoint(anchor.x, anchor.y);
    label.netSide = side;
    try {
      return netLabelBoxTouches(net.paths().filter((path) => path.length >= 2), label.bbox());
    } finally {
      label.anchor = saved.anchor;
      label.netSide = saved.netSide;
    }
  }

  /**
   * Where a net label dragged to anchor `point` goes: { anchor, side }. It
   * keeps its side and goes where it is put when its box still touches the
   * wire (a corner at a wire end is enough); pulled out past a wire end, it
   * sits beyond that end on the far side -- beside a horizontal wire's end,
   * vertically centered on it and aligned toward it; otherwise it lands on the
   * nearest point of the wire, on the side the point is on.
   */
  netLabelDragPlacement(label, point) {
    const net = this._resolveNet(label.netId);
    const p = snapPoint(point.x, point.y);
    if (label.netSide && this.netLabelFits(label, p, label.netSide, net)) return { anchor: p, side: label.netSide };
    const attachment = this._nearestNetPathAttachment(net, p, label.netSide);
    if (!attachment) return null;
    for (const path of net.paths()) {
      if (path.length < 2) continue;
      for (const [end, before] of [[path[0], path[1]], [path.at(-1), path.at(-2)]]) {
        if (end.x !== attachment.point.x || end.y !== attachment.point.y) continue;
        if (before.x !== end.x && before.y !== end.y) continue;
        const out = { x: Math.sign(end.x - before.x), y: Math.sign(end.y - before.y) };
        if ((p.x - end.x) * out.x + (p.y - end.y) * out.y <= 0) continue;
        const side = out.x > 0 ? 'right' : out.x < 0 ? 'left' : out.y > 0 ? 'below' : 'above';
        if (this.netLabelFits(label, end, side, net)) return { anchor: { ...end }, side };
      }
    }
    return { anchor: attachment.point, side: attachment.side };
  }

  _netLabelAnchorOnPath(netOrId, point) {
    const net = this._resolveNet(netOrId);
    const p = snapPoint(point?.x, point?.y);
    return net.paths().some((path) => path.length >= 2 && pointOnPath(p, path));
  }

  _resolveNetLabel(labelOrId) {
    const label = typeof labelOrId === 'string' ? this.labels.get(labelOrId) : labelOrId;
    if (!label || !this.labels.has(label.id) || !label.netId) throw new Error(`unknown net label "${labelOrId?.id || labelOrId}"`);
    this._resolveNet(label.netId);
    return label;
  }

  renameNetLabel(labelOrId, name) {
    const label = this._resolveNetLabel(labelOrId);
    return this.renameNet(label.netId, name);
  }

  convertLabelToNet(labelOrId, netOrId) {
    this.invalidateRoutingCache();
    const label = typeof labelOrId === 'string' ? this.labels.get(labelOrId) : labelOrId;
    if (!label || !this.labels.has(label.id)) throw new Error(`unknown label "${labelOrId?.id || labelOrId}"`);
    const net = this._resolveNet(netOrId);
    if (!net.name) throw new Error('net label requires a non-empty net name');
    const world = label.anchorWorld();
    if (!this._netLabelAnchorOnPath(net, world)) throw new Error('net label anchor must lie on a drawable net path');
    label.owner = null;
    label.offset = null;
    label.anchor = snapPoint(world.x, world.y);
    label.setNetId(net.id);
    label._text = net.name;
    return label;
  }

  convertNetLabelToAnnotation(labelOrId, text = null) {
    this.invalidateRoutingCache();
    const label = this._resolveNetLabel(labelOrId);
    const value = text === null || text === undefined ? label.text : String(text);
    label.setNetId(null);
    label.owner = null;
    label.offset = null;
    label._text = value;
    return label;
  }

  retargetNetLabel(labelOrId, netOrId) {
    return this.convertLabelToNet(labelOrId, netOrId);
  }

  netLabels(netOrId) {
    const net = this._resolveNet(netOrId);
    return [...this.labels.values()].filter((label) => label.netId === net.id);
  }

  _retargetNetLabels(fromNetId, toNetId) {
    for (const label of this.labels.values()) if (label.netId === fromNetId) label.setNetId(toNetId);
  }

  logicalNetGroup(name) {
    const wanted = canonicalNetName(name);
    if (!wanted) return { name: '', netIds: [], nets: [], terminals: [], labels: [] };
    const nets = [...this.nets.values()].filter((net) => canonicalNetName(net.name) === wanted);
    return {
      name: wanted,
      netIds: nets.map((net) => net.id),
      nets,
      terminals: nets.flatMap((net) => net.terminals.map((t) => ({ ...t, netId: net.id }))),
      labels: [...this.labels.values()].filter((label) => label.netId && nets.some((net) => net.id === label.netId)),
    };
  }

  logicalNetGroups() {
    const names = [...new Set([...this.nets.values()].map((net) => canonicalNetName(net.name)).filter(Boolean))];
    return names.map((name) => this.logicalNetGroup(name));
  }

  logicallyConnected(a, b) {
    const resolve = (value) => {
      if (typeof value === 'string' && this.nets.has(value)) return this.nets.get(value);
      if (value?.id && this.nets.has(value.id)) return this.nets.get(value.id);
      if (typeof value === 'string' && value.includes('.')) return this.netOfTerminal(value);
      return null;
    };
    const left = resolve(a);
    const right = resolve(b);
    if (!left || !right) return false;
    return left === right || netNamesConnect(canonicalNetName(left.name), canonicalNetName(right.name));
  }

  removeLabel(id) {
    this.invalidateRoutingCache();
    const key = typeof id === 'string' ? id : id?.id;
    const removedLabel = this.labels.get(key);
    const owner = removedLabel?.owner;
    const removed = this.labels.delete(key);
    if (removed) {
      for (const [childId, label] of this.labels) if (label.parent === key) this.labels.delete(childId);
      const marker = owner ? this.components.get(owner) : null;
      if (isReferenceMarker(marker) && !this.labelOf(marker.refdes)) this._clearReferenceMarkerName(marker);
      const signalComponent = owner ? this.components.get(owner) : null;
      if (removedLabel.role === SIGNAL_INPUT_SIGN_ROLE && isSignalFlowComponent(signalComponent)) {
        signalComponent.negativeInputs.delete(removedLabel.signalTerminal);
      }
      // The size label is the size: deleting it unsizes the part.
      if (removedLabel.role === MOS_SIZE_ROLE && signalComponent) signalComponent.size = null;
      // A value label only shows the value: deleting it hides it.
      if (removedLabel.role === PART_VALUE_ROLE && signalComponent) signalComponent.valueLabel = null;
    }
    return removed;
  }

  /** A plot's trace takes the name its legend entry is given: a file's
   *  trace as its label, a trace an analysis draws as its `name`
   *  (traceEdits; its own TeX again gives the analysis's back). */
  _syncPlotLegendText(entry) {
    const box = this.labels.get(entry.parent);
    const plot = box?.plot;
    const curve = plot ? this.plotLegendCurves(box)[this.plotLegend(box).indexOf(entry)] : null;
    if (!curve) return;
    const base = plot.kind === 'data' ? 0 : plot.kind === 'locus' ? 1 : plot.traces?.length || 0;
    if (curve.trace < base) {
      const trace = plot.kind === 'locus' ? plot : plot.traces[curve.trace];
      const text = String(entry.text).trim().slice(0, 400);
      const { name: _name, ...rest } = trace;
      const next = text && text !== `$${trace.label}$` ? { ...rest, name: text } : rest;
      if ((trace.name || '') === (next.name || '')) return;
      box.plot = plot.kind === 'locus' ? next : { ...plot, traces: plot.traces.map((t, i) => (i === curve.trace ? next : t)) };
      return;
    }
    // A data plot's traces, or those added to an analysis plot from files.
    const key = plot.kind === 'data' ? 'traces' : 'extra';
    const index = curve.trace - base;
    const trace = plot[key]?.[index];
    if (!trace || trace.label === entry.text) return;
    box.plot = { ...plot, [key]: plot[key].map((t, i) => (i === index ? { ...t, label: entry.text.slice(0, 400) } : t)) };
  }

  /** A plot box's legend curves (plotLegendCurves) as its legend has them:
   *  a spectrum no entry names -- a plot annotated before a spectrum had
   *  one -- has none, so the entries after it keep their curves (and a
   *  note stays a note). */
  plotLegendCurves(box) {
    const curves = plotLegendCurves(box?.plot);
    if (!curves.some((curve) => curve.spectrum)) return curves;
    const names = new Set(this.plotLegend(box).map((entry) => String(entry.text).replace(/\$/g, '').trim()));
    return curves.filter((curve) => !curve.spectrum || names.has(String(box.plot.traces[curve.trace].label).trim()));
  }

  /** A plot box's legend labels, in trace order: ours by role (older
   *  plots' unroled math children too). */
  plotLegend(box) {
    return [...this.labels.values()].filter((label) => label.parent === box.id && (label.role === PLOT_LEGEND_ROLE || (label.math && !label.role)));
  }

  /** Stack a plain box annotation (box-stack.js), or with null unstack it.
   *  Returns whether it changed. */
  setBoxStack(box, stack) {
    if (box?.kind !== 'box' || box.plot || box.image || box.table) throw new Error(`"${box?.id}" is not a plain box`);
    if (box.shape && stack) throw new Error(`"${box.id}" is a circle: only a box stacks`);
    const next = stack ? normalizeStack(stack) : null;
    if (stack && !next) throw new Error(`not a stack: ${JSON.stringify(stack)}`);
    const same = (a, b) => (!a && !b) || (a && b && a.copies === b.copies && a.dx === b.dx && a.dy === b.dy);
    if (same(box.stack, next)) return false;
    // A stack reads as one solid; a dashed box turns solid when stacked.
    if (next && !box.stack && box.style.lineStyle === 'dashed') box.style.lineStyle = 'solid';
    const captions = this._stackCaptions(box);
    box.stack = next;
    this._placeStackCaptions(box, captions);
    return true;
  }

  /** Draw a plain box as a box (`null`) or a circle ('circle'): its place,
   *  size, text, and captions stay; a stack goes. Returns whether it changed. */
  setBoxShape(box, shape) {
    if (box?.kind !== 'box' || box.plot || box.image || box.table) throw new Error(`"${box?.id}" is not a plain box`);
    if (shape !== null && shape !== 'circle') throw new Error('a shape is box or circle');
    if ((box.shape || null) === shape) return false;
    if (shape && box.stack) this.setBoxStack(box, null);
    box.shape = shape;
    return true;
  }

  /** The captions above a box (or its stack): its child labels whose box
   *  ends at its top. */
  _stackCaptions(box) {
    const top = rectUnion(stackRects(box.bbox(), box.stack)).y;
    return [...this.labels.values()].filter((child) => child.parent === box.id && child.bbox().y + child.bbox().h <= top + GRID / 2);
  }

  /** Put `captions` above the box's stack: centered over it, or slid along
   *  it, a cell at a time, clear of the wires and fans there. */
  _placeStackCaptions(box, captions) {
    if (!captions.length) return;
    const reach = rectUnion(stackRects(box.bbox(), box.stack));
    const stacks = stackedBoxes(this);
    const lines = [];
    for (const net of this.nets.values()) {
      const paths = net.paths();
      lines.push(...paths, ...wireEchoes(this, paths, stacks, net.fans).map((echo) => echo.points));
    }
    const clear = (r) => lines.every((line) => line.every((p, i) => !i || !segmentEnters(line[i - 1], p, r)));
    for (const child of captions) {
      const h = child.rowHeight() * GRID;
      // Its box's foot on or above the stack's top.
      const y = floorGrid((reach.y - h / 2));
      const center = snap(reach.x + reach.w / 2);
      const tries = [0];
      for (let d = GRID; d <= reach.w / 2 + GRID * 4; d += GRID) tries.push(d, -d);
      const x = tries.map((d) => center + d).find((cx) => {
        child.moveTo(cx, y);
        return clear(child.inkRect());
      }) ?? center;
      child.moveTo(x, y);
    }
  }

  /** Fan `net` into the stacked box `box` (box-stack.js), or stop. Returns
   *  whether it changed; a net that does not enter that stack cannot fan
   *  into it. */
  setNetFan(netOrId, box, on) {
    const net = this._resolveNet(netOrId);
    if (!box?.stack) throw new Error(`"${box?.id}" is not a stacked box`);
    const has = net.fans.includes(box.id);
    if (has === !!on) return false;
    if (on && !fanStacks(this, net.paths()).includes(box)) throw new Error(`net ${net.name || net.id} does not enter ${box.id}`);
    const captions = this._stackCaptions(box);
    net.fans = on ? [...net.fans, box.id] : net.fans.filter((id) => id !== box.id);
    this._placeStackCaptions(box, captions);
    return true;
  }

  /** Draw a plot's traces in their colors (`on`) or in black, told apart by
   *  dash. Its legend moves aside by the room its line samples take in
   *  black, and back; its notes stay. Returns whether anything changed. */
  setPlotTraceColors(box, on) {
    if (!box?.plot) throw new Error(`"${box?.id}" is not a plot`);
    if (!box.style.blackTraces === !!on) return false;
    if (on) delete box.style.blackTraces;
    else box.style.blackTraces = true;
    const shift = on ? -PLOT_LEGEND_SAMPLE_ROOM : PLOT_LEGEND_SAMPLE_ROOM;
    for (const label of this.plotLegend(box).slice(0, this.plotLegendCurves(box).length)) label.moveTo(label.anchor.x + shift, label.anchor.y);
    this.invalidateRoutingCache();
    return true;
  }

  /** Deleting a marker's owned label drops its local-rail identity: the value
   * must go with it (an orphaned value renders as legacy marker text), and the
   * net returns to the global rail name the label had taken it away from. */
  _clearReferenceMarkerName(component) {
    const previous = canonicalNetName(component.value);
    component.value = '';
    if (!previous) return;
    const info = referenceMarkerInfo(component.type);
    const net = this.netOfTerminal({ comp: component.refdes, term: info.terminal });
    if (!net || net.name !== previous) return;
    // Another local marker or an explicit net label still owns this name.
    if (this.netLabels(net).length) return;
    if (net.terminals.some(({ comp, term }) => {
      const other = this.components.get(comp);
      return other !== component && isReferenceMarker(other) &&
        term === referenceMarkerInfo(other.type).terminal && referenceMarkerName(other);
    })) return;
    this.renameNet(net, info.globalName);
  }

  /** Make this circuit the one that `state` (a toJSON) describes, in place:
   *  whoever holds the circuit keeps it. `settled` as for fromJSON. */
  become(state, options) {
    const next = Circuit.fromJSON(state, options);
    next.adoptTextMetrics(this);
    for (const key of Object.keys(this)) if (!(key in next)) delete this[key];
    Object.assign(this, next);
    for (const label of this.labels.values()) label.circuit = this;
    this.invalidateRoutingCache();
  }

  /** Take over the browser's text measurements from `previous` (the
   *  circuit this one replaces: an undo, a redo, a reload) for each label
   *  with the same id whose text and face are unchanged, so they need not
   *  all be measured again. Returns how many were kept. */
  adoptTextMetrics(previous) {
    let kept = 0;
    for (const label of this.labels.values()) {
      const before = previous?.labels.get(label.id);
      if (!before?._renderedTextBounds || before.textMetricsKey() !== label.textMetricsKey()) continue;
      label._renderedTextBounds = { ...before._renderedTextBounds };
      kept += 1;
    }
    if (kept) this.invalidateRoutingCache();
    return kept;
  }

  /** The instance label owned by a component, if any. Looked up in an index
   *  of owners, rebuilt when the labels change; a hit whose label
   *  changed hands after that rebuilds it too. Scanning each label here made grouping
   *  the nets quadratic in the labels. */
  labelOf(refdes) {
    let index = this._ownerIndex;
    if (index?.labels !== this._labels || index.version !== this._labels.version) index = this._indexLabelOwners();
    let label = index.owners.get(refdes);
    if (label && (label.owner !== refdes || label.role || this._labels.get(label.id) !== label)) label = this._indexLabelOwners().owners.get(refdes);
    return label || null;
  }

  /** Index the labels by owner (the first one, as a scan can find it). */
  _indexLabelOwners() {
    const owners = new Map();
    for (const label of this._labels.values()) if (label.owner && !label.role && !owners.has(label.owner)) owners.set(label.owner, label);
    this._ownerIndex = { labels: this._labels, version: this._labels.version, owners };
    return this._ownerIndex;
  }

  // ----- connectivity -------------------------------------------------

  /** Outward pin direction honoring the terminal's explicit `dir` (through the
   *  transform), falling back to the bbox-center heuristic — matches the editor. */
  _pinDir(c, t, wx, wy) {
    if (t.dir) {
      const d = applyDir(c.transform, t.dir.x, t.dir.y);
      if (d.x !== 0 || d.y !== 0) return d;
    }
    const r = c.bboxWorld();
    const cx = r.x + r.w / 2;
    const cy = r.y + r.h / 2;
    const ndx = r.w === 0 ? 0 : (wx - cx) / (r.w / 2);
    const ndy = r.h === 0 ? 0 : (wy - cy) / (r.h / 2);
    if (Math.abs(ndx) >= Math.abs(ndy)) return { x: Math.sign(ndx), y: 0 };
    return { x: 0, y: Math.sign(ndy) };
  }

  /** Routing environment for a net's default route: component bboxes + pins
   *  (labels are soft obstacles: they steer the route but never block it).
   *  `gatePassages` contains only same-net MOS gate axes when at least two
   *  gates participate, allowing the intentional shared-gate body crossing.
   *  `excludeNetId` (or a Set of ids being re-laid-out) is NOT included in
   *  `wires` — its old branches are about to be replaced and must not act as
   *  obstacles — but each OTHER net's explicit wire geometry is, so a fresh
   *  layout never lies collinearly on top of another net's wire (crossing
   *  stays legal). */
  _netEnv(excludeNetId = null) {
    const key = excludeNetId instanceof Set ? [...excludeNetId].sort().join(',') : excludeNetId || '';
    const cached = this._routingEnvCache.get(key);
    if (cached) return cached;
    const excluded = excludeNetId instanceof Set
      ? excludeNetId
      : excludeNetId == null ? new Set() : new Set([excludeNetId]);
    const rects = [];
    const pins = new Map();
    const pinRects = new Map();
    // Block-diagram and signal-flow parts, which wires keep two cells from.
    const roomRects = [];
    const roomPins = new Set();
    // The cell in front of each pin -> the pins. A block has many pins that
    // never get a wire: only its connected pins count.
    const exits = new Map();
    const gateCandidates = [];
    const gateCounts = new Map();
    const netOfPin = this.netsByPin();
    for (const c of this.components.values()) {
      if (c.type === 'solder') continue;
      const body = c.bboxWorld();
      rects.push(body);
      const roomy = roomyType(c.type);
      if (roomy) roomRects.push(body);
      for (const t of c.terminalDefs) {
        const w = c.terminalWorld(t.name);
        const dir = this._pinDir(c, t, w.x, w.y);
        pins.set(`${w.x},${w.y}`, dir);
        if (dir && (!roomy || netOfPin.has(`${c.refdes}.${t.name}`))) {
          const exit = `${w.x + dir.x * GRID},${w.y + dir.y * GRID}`;
          exits.set(exit, [...(exits.get(exit) || []), `${w.x},${w.y}`]);
        }
        if (roomy) roomPins.add(`${w.x},${w.y}`);
        const key = `${w.x},${w.y}`;
        if (!pinRects.has(key)) pinRects.set(key, []);
        pinRects.get(key).push(body);
      }
      const gate = c.terminalDefs.find((t) => t.direction === 'gate');
      if (gate) {
        const point = c.terminalWorld(gate.name);
        const gateNet = netOfPin.get(`${c.refdes}.${gate.name}`);
        const netId = gateNet?.id || null;
        if (netId) gateCounts.set(netId, (gateCounts.get(netId) || 0) + 1);
        gateCandidates.push({ netId, rect: body, point, dir: this._pinDir(c, gate, point.x, point.y) });
      }
    }
    const gatePassages = gateCandidates.filter((candidate) =>
      candidate.netId && excluded.has(candidate.netId) && gateCounts.get(candidate.netId) >= 2
    );
    const wires = [];
    for (const n of this.nets.values()) {
      if (excluded.has(n.id)) continue;
      wires.push(...this._explicitBranches(n));
    }
    // Labels steer by their visible text, not their grid-rounded boxes.
    const labelRects = [];
    for (const l of this.labels.values()) {
      // Shape annotations are visual-only and must not influence routing.
      if (isShapeKind(l.kind)) continue;
      // The net being re-laid-out can pass through its own label. Other net
      // labels remain soft obstacles just like free annotations.
      if (l.isNetLabel() && excluded.has(l.netId)) continue;
      labelRects.push(l.inkRect());
    }
    const env = { rects, pins, pinRects, gatePassages, wires, foreign: foreignPoints(wires), labelRects, roomRects, roomPins, exits };
    this._routingEnvCache.set(key, env);
    return env;
  }

  /** Routing environment that also treats each existing wire as an obstacle
   *  (collinear overlap is forbidden, crossing is allowed). Used when routing a
   *  new branch so it never runs along an existing wire. */
  _routingEnv(excludeNetId = null) {
    const env = this._netEnv(excludeNetId);
    const excluded = excludeNetId instanceof Set
      ? excludeNetId
      : excludeNetId == null ? new Set() : new Set([excludeNetId]);
    const wires = [];
    for (const n of this.nets.values()) {
      if (excluded.has(n.id)) continue;
      wires.push(...this._explicitBranches(n));
    }
    return { ...env, wires, foreign: foreignPoints(wires) };
  }

  /** Re-route a net, preserving hand-drawn wire shapes. `moved` (optional) is a
   *  Map of refdes -> {dx,dy} for components that just moved. Transform-aware
   *  callers can also supply `terminals: Map<name, {before,after}>` for a
   *  component whose pins changed by rotation or mirroring. Polylines whose
   *  endpoint terminals share one move delta slide with it (manual loops are
   *  kept), one-end-moved legs get re-anchored at the new pin with their drawn
   *  body intact, and untouched polylines stay byte-identical. Routes that were
   *  never hand-drawn are laid out fresh. This is the general-purpose router —
   *  no symbol- or net-type special cases. Returns false when no safe route can
   *  be installed; failed component edits are rolled back by the model. */
  rerouteNet(net, moved = null) {
    this.invalidateRoutingCache();
    const env = this._netEnv(net.id);
    const anchors = net.anchorWorlds();
    let previousPaths = net.paths();
    // A non-translation transform (rotate/mirror) relocates terminals in a way
    // the drawn body cannot follow; lay the net out fresh from its terminals.
    if (moved === 'refresh') {
      // A refresh can fail, but it never erases a route that was valid
      // merely because the new layout is unroutable.
      return this._layoutNetFresh(net, env, previousPaths, moved, { resync: false }) || this._rerouteFailure(net, moved);
    }
    // A complete same-delta set move is a rigid translation, including
    // junction-ending branches whose second endpoint cannot be classified as
    // a component terminal. Its clearance from each moved component is
    // invariant, so validate only against stationary component bodies before
    // installing; failures retain the existing component-edit rollback.
    if (moved instanceof Map && moved.size > 0 && net.terminals.length > 0) {
      let delta = null;
      let rigid = true;
      for (const terminal of net.terminals) {
        const terminalDelta = moved.get(terminal.comp);
        if (!terminalDelta) {
          rigid = false;
          break;
        }
        if (!delta) delta = terminalDelta;
        else if (delta.dx !== terminalDelta.dx || delta.dy !== terminalDelta.dy) {
          rigid = false;
          break;
        }
        const terminalMove = terminalDelta.terminals?.get(terminal.term);
        if (terminalMove &&
            (terminalMove.before.x !== terminalMove.after.x || terminalMove.before.y !== terminalMove.after.y) &&
            (terminalMove.before.x !== terminalMove.after.x - delta.dx ||
             terminalMove.before.y !== terminalMove.after.y - delta.dy)) {
          rigid = false;
          break;
        }
      }
      const hasGeometry = !!(net.branches?.length || net.route?.length || net.junctions.length);
      if (rigid && delta && hasGeometry) {
        const translatePath = (path) => path?.map((p) => ({
          x: p.x + delta.dx,
          y: p.y + delta.dy,
        })) || null;
        const branches = net.branches?.map(translatePath) || null;
        const route = translatePath(net.route);
        const translatedPaths = [...(branches || []), ...(route ? [route] : [])];
        const rigidEnv = {
          ...env,
          rects: [...this.components.values()]
            .filter((component) => component.type !== 'solder' && !moved.has(component.refdes))
            .map((component) => component.bboxWorld()),
        };
        if (translatedPaths.some((path) => !automaticMovePathSafe(path, rigidEnv))) {
          return this._layoutStuck(net, env, previousPaths, moved) || this._rerouteFailure(net, moved);
        }
        net.branches = branches;
        net.route = route;
        net.junctions = net.junctions.map((p) => ({
          x: p.x + delta.dx,
          y: p.y + delta.dy,
        }));
        return this._rerouted(net, previousPaths, moved);
      }
    }
    // A pin can be on the middle of a branch. The branch ends there
    // first, because only the end of a branch can follow a move.
    const pinsBefore = moved instanceof Map && moved.size > 0
      ? net.terminals.map((terminal) => this._pinBefore(terminal, moved)?.before).filter(Boolean)
      : [];
    if (this._splitBranchesAt(net, pinsBefore)) previousPaths = net.paths();
    const drawn = pinsBefore.length && this._pathsConnect(this._explicitBranches(net), pinsBefore)
      ? { branches: this._explicitBranches(net), junctions: net.junctions, wireStyles: { ...net.wireStyles } }
      : null;
    // Partial set moves preserve unselected-side wire bodies and re-anchor
    // only their boundary legs. Branches wholly inside the moved set translate
    // in _reroutePolyline when both endpoint terminals share one delta.
    // A junction whose moved arms cannot take the move up in their own legs
    // (a diode loop, a bulk tie beside the pins) travels with them, and only
    // its stationary arms re-anchor; one whose arms just lengthen or shorten
    // (a tail node above a pair moved along its legs) stays where it is.
    const following = moved && moved !== 'refresh' && moved.size > 0
      ? this._followingJunctions(net, moved)
      : new Map();
    const parted = this._partedPins(net, moved);
    // A single route becomes a branch, because the net gets one more.
    if (parted.size && !net.branches?.length && net.route?.length >= 2) net.branches = [clonePath(net.route, net.allowDiagonal)];
    if (net.branches && net.branches.length) {
      // A junction is where the arms happen to meet, not a place the net is
      // pinned to. Carrying the pre-move coordinates through a re-anchor makes
      // each branch bend back to the old meeting point -- which is what
      // strands a solder dot and the wire reaching it at the device's old
      // position. Drop them and let the reroute find where the arms meet now;
      // `_resyncJunctions` records that below. A branch whose endpoints both
      // ride the moved component can then translate with it, as it must.
      const drawnJunctions = net.junctions;
      if (moved && moved !== 'refresh' && moved.size > 0) net.junctions = [];
      const rerouted = net.branches.map((b) => this._reroutePolyline(net, b, moved, env, following, parted));
      for (const { from, to } of parted.values()) {
        for (const pin of to) rerouted.push(smartRoute(from, pin, { ...env, preferMidpoint: true }));
      }
      // Carrying the old bodies across can still double an arm back along a
      // row another arm has just moved onto (a same-net overlap); only then
      // lay the net out again from the terminals it now has.
      if (following.size && (rerouted.some((b) => !b) || hasPositiveBranchOverlap(rerouted, net.allowDiagonal)) &&
          this._layoutNetFresh(net, env, previousPaths, moved)) return true;
      if (rerouted.some((b) => !b)) {
        return this._layoutStuck(net, env, previousPaths, moved, drawnJunctions) || this._rerouteFailure(net, moved);
      }
      net.branches = rerouted.map((p) => clonePath(p, net.allowDiagonal));
      net.route = net.branches[0] ? clonePath(net.branches[0], net.allowDiagonal) : null;
      if (moved && moved.size > 0) previousPaths = this._pruneDanglingBranches(net, previousPaths);
      // The new wire can start along the wire that stays.
      if (parted.size && hasPositiveBranchOverlap(net.branches || [], net.allowDiagonal)) this._reduceNet(net);
      this._resyncJunctions(net);
      // A branch can end on the middle of a branch that took a new shape.
      // Then the drawn branches end at the junctions first, and move again.
      if (drawn && !this._pathsConnectedToTerminals(net)) {
        net.branches = drawn.branches;
        net.route = clonePath(drawn.branches[0], net.allowDiagonal);
        net.junctions = drawn.junctions;
        net.wireStyles = drawn.wireStyles;
        if (this._splitBranchesAt(net, drawn.junctions)) return this.rerouteNet(net, moved);
        return this._layoutNetFresh(net, env, previousPaths, moved) || this._rerouteFailure(net, moved);
      }
      return this._rerouted(net, previousPaths, moved);
    }
    if (net.route && net.route.length >= 2) {
      const rerouted = this._reroutePolyline(net, net.route, moved, env);
      if (!rerouted) {
        return this._layoutStuck(net, env, previousPaths, moved) || this._rerouteFailure(net, moved);
      }
      net.route = clonePath(rerouted, net.allowDiagonal);
      if (moved && moved.size > 0) previousPaths = this._pruneDanglingBranches(net, previousPaths);
      this._resyncJunctions(net);
      return this._rerouted(net, previousPaths, moved);
    }
    // A one-terminal net can own a deliberate wire stub. Never erase that
    // geometry merely because it has no second electrical endpoint yet.
    if (anchors.length < 2) {
      this._repairNetLabels(net);
      this._completeComponentEdit(net.id);
      return true;
    }
    // No drawn shape to preserve: lay out fresh from the anchors.
    const laidOut = this._layoutFresh(net, anchors, env);
    if (!laidOut) return this._rerouteFailure(net, moved);
    return this._rerouted(net, previousPaths, moved);
  }

  /** A net rerouted: its arrowheads on the paths it now has, its labels on
   *  its wire, and its part of the component edit done. */
  _rerouted(net, previousPaths, moved) {
    this._reanchorWireArrowheads(net, previousPaths, net.paths(), null, moved);
    this._repairNetLabels(net);
    this._completeComponentEdit(net.id);
    return true;
  }

  /** Keep segment-local arrowheads attached to a branch's logical endpoints
   * when component movement inserts, removes, or reroutes bend segments. */
  _reanchorWireArrowheads(net, previousPaths = [], nextPaths = [], savedStyles = null, moved = null) {
    const sourceStyles = savedStyles || net.wireStyles || {};
    const rebuilt = { ...sourceStyles };
    const pins = net.terminals.map((terminal) => this._pinBefore(terminal, moved instanceof Map ? moved : new Map())).filter(Boolean);
    const pinOf = (point, time) => pins.findIndex((pin) => samePoint(pin[time], point));
    // A new layout can have its branches in a different order. An arrowhead
    // at a pin then goes to the branches that now end at this pin.
    const headedPins = new Set();
    for (const [branch, previous] of previousPaths.entries()) {
      const current = nextPaths[branch];
      if (!previous || previous.length < 2) continue;
      const pinsBefore = [previous[0], previous.at(-1)].map((point) => pinOf(point, 'before'));
      const pinsNow = current?.length >= 2 ? [current[0], current.at(-1)].map((point) => pinOf(point, 'now')) : [];
      if (pinsBefore.some((pin, end) => pin >= 0 && pin !== pinsNow[end])) {
        const heads = arrowheadEnds(polylineArrowheadValue(sourceStyles, branch, previous));
        if (heads.start) headedPins.add(pinsBefore[0]);
        if (heads.end) headedPins.add(pinsBefore[1]);
        for (const key of Object.keys(rebuilt)) {
          if (!key.startsWith(`${branch}:`) || rebuilt[key].arrowhead === undefined) continue;
          const { arrowhead: _, ...look } = rebuilt[key];
          if (Object.keys(look).length) rebuilt[key] = look;
          else delete rebuilt[key];
        }
        continue;
      }
      if (!current || current.length < 2) continue;
      const hasArrowheadStyle = Array.from({ length: previous.length - 1 }, (_, index) =>
        sourceStyles[`${branch}:${index + 1}`]?.arrowhead !== undefined).some(Boolean);
      if (!hasArrowheadStyle) continue;

      for (const key of Object.keys(rebuilt)) {
        if (key.startsWith(`${branch}:`)) delete rebuilt[key];
      }
      const branchStyles = {};
      for (let index = 1; index < current.length; index++) {
        const key = `${branch}:${index}`;
        if (sourceStyles[key]) branchStyles[key] = { ...sourceStyles[key] };
      }
      const value = polylineArrowheadValue(sourceStyles, branch, previous, net.style?.arrowhead);
      Object.assign(rebuilt, polylineArrowheadStyles(branchStyles, branch, current, value));
    }
    headedPins.delete(-1);
    net.wireStyles = rebuilt;
    this._addArrowheads(net, [...headedPins].map((pin) => pins[pin].now));
  }

  /** Put an arrowhead at each of `points` on the branches that end there. */
  _addArrowheads(net, points) {
    if (!points.length) return;
    const isHeaded = (end) => points.some((point) => samePoint(point, end));
    for (const [branch, path] of net.paths().entries()) {
      const heads = arrowheadEnds(polylineArrowheadValue(net.wireStyles, branch, path));
      const [start, end] = [isHeaded(path[0]), isHeaded(path.at(-1))];
      if (start || end) net.wireStyles = polylineArrowheadStyles(net.wireStyles, branch, path, arrowheadOf(heads.start || start, heads.end || end));
    }
  }

  /** The ends of the net's branches that have an arrowhead of their style. */
  _arrowheadPoints(net) {
    return net.paths().flatMap((path, branch) => {
      const { start, end } = arrowheadEnds(polylineArrowheadValue(net.wireStyles, branch, path));
      return [...(start ? [path[0]] : []), ...(end ? [path.at(-1)] : [])];
    });
  }

  /** Lay a net out from its terminals without consulting any existing route. */
  _layoutFresh(net, anchors, env) {
    // Coincident terminals are electrically connected at the shared point;
    // they need no drawn branch (and cannot be routed through overlapping
    // bodies). Keep the membership when recording the degenerate anchor.
    if (anchors.length > 1 && anchors.every((p) => p.x === anchors[0].x && p.y === anchors[0].y)) {
      net.route = [{ ...anchors[0] }];
      net.branches = null;
      return true;
    }
    if (net.junctions.length) {
      const path = [{ ...anchors[0] }];
      for (let i = 1; i < anchors.length; i++) {
        const seg = smartRoute(path[path.length - 1], anchors[i], env);
        if (!seg || seg.length < 2) return false;
        for (let k = 1; k < seg.length; k++) path.push({ ...seg[k] });
      }
      collapseCollinear(path);
      net.route = path.slice();
      net.branches = [net.route.slice()];
      return true;
    } else if (anchors.length === 2) {
      const route = steinerBranches(anchors, env)[0] ?? smartRoute(anchors[0], anchors[1], env);
      if (!route || (route.length < 2 &&
          (anchors[0].x !== anchors[1].x || anchors[0].y !== anchors[1].y))) return false;
      net.route = route;
      net.branches = null;
      return true;
    } else {
      // 3+ terminal net with no explicit junction: store the balanced T-junction
      // as multiple branches (external → junction → each pair terminal) so the
      // renderer draws a clean centered T and the junction solder lands at the
      // shared point. One polyline instead can wind through all three arms.
      const paths = steinerBranches(anchors, env);
      if (!paths || paths.length === 0) return false;
      net.branches = paths.map((p) => clonePath(p, net.allowDiagonal));
      net.route = paths[0] ? clonePath(paths[0], net.allowDiagonal) : null;
      net.junctions = this._netJunctions(net, paths);
      return true;
    }
  }

  /** Undo a committed translation when rerouting its attached wire fails. */
  _rollbackMovedComponents(moved) {
    if (!(moved instanceof Map)) return;
    for (const [refdes, delta] of moved) {
      const c = this.components.get(refdes);
      if (!c || !delta) continue;
      c.transform.x -= delta.dx;
      c.transform.y -= delta.dy;
    }
    this.invalidateRoutingCache();
  }

  /** Tidy a managed net that carries authored diagonal wire: each branch
   *  with a diagonal segment keeps its drawing, and each purely orthogonal
   *  branch is laid out fresh between its own ends, so the topology and the
   *  diagonals stay as drawn. Returns null for a net with no diagonal (lay it
   *  out fresh instead), else whether any branch changed. */
  rerouteOrthogonalBranches(net) {
    const paths = this._explicitBranches(net);
    if (!net.allowDiagonal || !paths.some(pathHasDiagonal)) return null;
    this.invalidateRoutingCache();
    const env = { ...this._netEnv(net.id), allowDiagonal: false };
    const same = (a, b) => a.length === b.length && a.every((p, i) => p.x === b[i].x && p.y === b[i].y);
    let changed = false;
    const next = paths.map((path) => {
      if (path.length < 2 || pathHasDiagonal(path)) return path;
      const route = smartRoute(path[0], path[path.length - 1], env);
      if (!route || route.length < 2 || same(route, path)) return path;
      changed = true;
      return route.map((p) => ({ ...p }));
    });
    if (!changed) return false;
    const previousPaths = net.paths();
    this._installRestyledBranches(net, next, this._styledSegments(net, paths));
    net.junctions = this._netJunctions(net, net.branches);
    this._reanchorWireArrowheads(net, previousPaths, net.paths());
    this._repairNetLabels(net);
    return true;
  }

  /** A drawn branch cannot always follow a part that moves or turns. The net
   *  then gets a new layout, whether or not its branches end at the
   *  junctions, as they do in a reopened design. Authored diagonal wire keeps
   *  its shape, and the edit is refused. */
  _layoutStuck(net, env, previousPaths, moved, junctions = net.junctions) {
    if (net.allowDiagonal || !(moved instanceof Map)) return false;
    net.junctions = junctions;
    return this._layoutNetFresh(net, env, previousPaths, moved);
  }

  /** The nets of `ids` whose wire is on the wire of a different net after a
   *  move get a new layout, if that takes the wire away from there. Call it
   *  when all the nets of the move are at their new places. */
  separateMovedNets(ids) {
    const covers = (net) => crossNetOverlaps([net, ...[...this.nets.values()].filter((other) => other !== net)]
      .map((one) => ({ id: one.id, paths: this._explicitBranches(one) })))
      .filter(({ key, otherKey }) => [key, otherKey].some((name) => name.startsWith(`${net.id}:`))).length;
    for (const id of ids) {
      const net = this.nets.get(id);
      if (!net || net.allowDiagonal || !covers(net)) continue;
      const topology = this._snapshotNetTopology();
      if (this.rerouteNet(net, 'refresh') === false || covers(net)) {
        this._restoreNetTopology(topology);
        this.invalidateRoutingCache();
      }
    }
  }

  _rerouteFailure(net, moved) {
    if (this._componentEdit?.pending.has(net.id)) this._rollbackComponentEdit();
    else this._rollbackMovedComponents(moved);
    return false;
  }

  /** Where a pin was before the move, and where it is now. */
  _pinBefore({ comp, term }, moved) {
    const now = this.components.get(comp)?.terminalWorld(term);
    if (!now) return null;
    const delta = moved.get(comp);
    const before = delta?.terminals?.get(term)?.before
      || (delta ? { x: now.x - delta.dx, y: now.y - delta.dy } : now);
    return { before, now };
  }

  /** The points where a moved pin of the net left a pin that did not move:
   *  "x,y" -> { from, to }, with the point and the new places of the pins.
   *  The wire at such a point stays with the pin that is still there, and
   *  each pin that left gets its own wire back to it. */
  _partedPins(net, moved) {
    const parted = new Map();
    if (!(moved instanceof Map) || !moved.size) return parted;
    const stayed = new Set();
    for (const terminal of net.terminals) {
      const pin = this._pinBefore(terminal, moved);
      if (!pin) continue;
      const { before, now } = pin;
      const key = `${before.x},${before.y}`;
      if (samePoint(before, now)) {
        stayed.add(key);
        continue;
      }
      if (!parted.has(key)) parted.set(key, { from: { x: before.x, y: before.y }, to: [] });
      parted.get(key).to.push({ x: now.x, y: now.y });
    }
    for (const key of [...parted.keys()]) if (!stayed.has(key)) parted.delete(key);
    return parted;
  }

  /** Re-anchor one drawn polyline after a component move (see rerouteNet). */
  _reroutePolyline(net, poly, moved, env, following = new Map(), parted = new Map()) {
    if (!poly || poly.length < 2) return poly;
    // A one-endpoint move creates a new connector between the stationary wire
    // body and the moved pin. Among equally safe routes, prefer its elbow near
    // the middle so the wire does not bunch the bend against the old endpoint.
    const routeEnv = { ...env, preferMidpoint: true };
    const n = poly.length;
    const classify = (p) => {
      if (!moved || parted.has(`${p.x},${p.y}`)) return null;
      const junctionDelta = following.get(`${p.x},${p.y}`);
      if (junctionDelta) {
        return { refdes: null, cur: { x: p.x + junctionDelta.dx, y: p.y + junctionDelta.dy }, delta: junctionDelta, freshLeg: false };
      }
      for (const [refdes, delta] of moved) {
        const c = this.components.get(refdes);
        if (!c) continue;
        for (const t of c.terminalDefs) {
          const terminalMove = delta.terminals?.get(t.name);
          const current = terminalMove?.after || c.terminalWorld(t.name);
          const old = terminalMove?.before || {
            x: current.x - delta.dx,
            y: current.y - delta.dy,
          };
          if (Math.abs(p.x - old.x) <= 1 && Math.abs(p.y - old.y) <= 1) {
            // A sliding pin (a resized block's edge) moves on its own; its leg
            // stretches after it like any moved pin's.
            if (delta.slide) {
              if (current.x === old.x && current.y === old.y) return null;
              return { refdes, cur: current, delta: { dx: current.x - old.x, dy: current.y - old.y }, freshLeg: false };
            }
            const translated = !terminalMove ||
              (old.x === current.x - delta.dx && old.y === current.y - delta.dy);
            return { refdes, cur: current, delta, freshLeg: !translated };
          }
        }
      }
      return null;
    };
    const a0 = classify(poly[0]);
    const a1 = classify(poly[n - 1]);
    // Re-anchoring one end of an explicitly authored path can retain its
    // pre-existing clearance choices.  Keep the long-standing body-drill
    // guard for that case; complete one-cell validation is reserved for paths
    // translated as an automatic set-move candidate below.
    const safeCandidate = (candidate) => candidate && candidate.every((p, i) => i === 0 ||
      !env.rects.some((rect) =>
        segThroughInterior(candidate[i - 1], p, rect) &&
        !gateBodyCrossingAllowed(candidate[i - 1], p, rect, env))) ? candidate : null;
    // A turned part keeps its origin, so its pins have a zero delta although
    // they moved. A branch between two of its pins routes again below.
    if (a0 && a1 && !a0.freshLeg && !a1.freshLeg && a0.delta.dx === a1.delta.dx && a0.delta.dy === a1.delta.dy) {
      // Both endpoint terminals share one move delta: slide the whole drawn
      // body even when the terminals belong to different components.
      const translated = poly.map((p) => ({ x: p.x + a0.delta.dx, y: p.y + a0.delta.dy }));
      return automaticMovePathSafe(translated, env) ? translated : null;
    }
    // Diagonal segments are authored geometry and protected one by one: the
    // autorouter never replaces them. When a moved pin's own leg is diagonal,
    // its end follows the pin (stretching the segment) if that stays clear of
    // component bodies; otherwise the segment stays put and an orthogonal
    // connector joins the pin to its old end. Orthogonal legs below are
    // re-anchored like any managed wire.
    const endpointLeg = (oldEnd, bodyEnd, currentEnd, atStart) => {
      const movedEndpoint = atStart ? a0 : a1;
      if (movedEndpoint?.freshLeg) {
        return atStart
          ? smartRoute(currentEnd, bodyEnd, routeEnv)
          : smartRoute(bodyEnd, currentEnd, routeEnv);
      }
      if (isDiagonalSegment(oldEnd, bodyEnd)) {
        const stretched = atStart ? [{ ...currentEnd }, { ...bodyEnd }] : [{ ...bodyEnd }, { ...currentEnd }];
        if (safeCandidate(stretched)) return stretched;
        const connector = atStart ? smartRoute(currentEnd, oldEnd, routeEnv) : smartRoute(oldEnd, currentEnd, routeEnv);
        if (!connector) return null;
        return atStart ? [...connector, { ...bodyEnd }] : [{ ...bodyEnd }, ...connector];
      }
      const staysVertical = oldEnd.x === bodyEnd.x && currentEnd.x === bodyEnd.x;
      const staysHorizontal = oldEnd.y === bodyEnd.y && currentEnd.y === bodyEnd.y;
      if (staysVertical || staysHorizontal) {
        const direct = atStart
          ? [{ ...currentEnd }, { ...bodyEnd }]
          : [{ ...bodyEnd }, { ...currentEnd }];
        return automaticMovePathSafe(direct, env) ? direct : null;
      }
      return atStart
        ? smartRoute(currentEnd, bodyEnd, routeEnv)
        : smartRoute(bodyEnd, currentEnd, routeEnv);
    };
    if (a0?.freshLeg || a1?.freshLeg) {
      // A transform that changes a terminal anchor invalidates the complete
      // branch leading to that terminal.  Routing only to the old first
      // body point can preserve a stale detour when the terminal is moved
      // back, producing a loop or an extra junction.  Re-route to the
      // branch's other endpoint instead; smartRoute then minimizes the
      // bends for the current geometry when leaving sibling branches alone.
      if (a0 && a1) return centredRoute(a0.cur, a1.cur, routeEnv);
      if (a0) return smartRoute(a0.cur, poly[n - 1], routeEnv);
      return smartRoute(poly[0], a1.cur, routeEnv);
    }
    if (a0 && a1) {
      // The endpoint terminals moved by different deltas. Re-anchor only the
      // two terminal legs, retaining the authored body between them.
      if (poly.length > 2) {
        const start = endpointLeg(poly[0], poly[1], a0.cur, true);
        const end = endpointLeg(poly[n - 1], poly[n - 2], a1.cur, false);
        if (!start || !end) return null;
        return [...start.slice(0, -1), ...poly.slice(1, -1), ...end];
      }
      if (isDiagonalSegment(poly[0], poly[1])) {
        const stretched = safeCandidate([{ ...a0.cur }, { ...a1.cur }]);
        if (stretched) return stretched;
        const start = smartRoute(a0.cur, poly[0], routeEnv);
        const end = smartRoute(poly[1], a1.cur, routeEnv);
        return start && end ? [...start, ...end] : null;
      }
      const leg = smartRoute({ x: a0.cur.x, y: a0.cur.y }, { x: a1.cur.x, y: a1.cur.y }, routeEnv);
      // A failed route must not be replaced with a straight segment: that
      // segment can pass through a component body. Signal failure without
      // changing the caller's copy of the last valid wire shape.
      return leg && leg.length >= 1 ? leg : null;
    }
    // A connector joined to the old body can fold back over that body -- a
    // part dragged back where it came from can retrace the detour its
    // first move made. A fresh route between the same two ends replaces it
    // when that fails, or when the fresh one is no longer and bends no more:
    // the move has just straightened the wire.
    // Only a branch with diagonal segments is authored diagonal wire; the
    // orthogonal branches of the same net reroute like any other.
    const authoredDiagonal = poly.some((p, i) => i > 0 && isDiagonalSegment(poly[i - 1], p));
    const straightened = (joined, fresh) => {
      if (authoredDiagonal) return joined;
      const route = fresh();
      if (!joined) return route && route.length >= 2 ? route : null;
      if (!route || route.length < 2) return joined;
      return pathBends(route) <= pathBends(joined) && pathLength(route) <= pathLength(joined) ? route : joined;
    };
    if (a0) {
      // Keep the wire's shape when its legs can take the move up; otherwise
      // route a minimum safe connector to the body.
      const stretched = safeCandidate(stretchedLeg(poly, a0.cur));
      if (stretched) return stretched;
      const leg = endpointLeg(poly[0], poly[1], a0.cur, true);
      let out = null;
      if (leg && leg.length >= 1) {
        out = [...leg, ...poly.slice(1)];
        collapseCollinear(out);
        out = safeCandidate(out);
      }
      return straightened(out, () => smartRoute(a0.cur, poly[n - 1], routeEnv));
    }
    if (a1) {
      // The path is stored in start-to-end order. Keep the wire's shape when
      // its legs can take the move up; otherwise route forward from its old
      // body endpoint.
      const stretched = safeCandidate(stretchedLeg([...poly].reverse(), a1.cur)?.reverse());
      if (stretched) return stretched;
      const leg = endpointLeg(poly[n - 1], poly[n - 2], a1.cur, false);
      let out = null;
      if (leg && leg.length >= 1) {
        out = [...poly.slice(0, n - 2), ...leg];
        collapseCollinear(out);
        out = safeCandidate(out);
      }
      return straightened(out, () => smartRoute(poly[0], a1.cur, routeEnv));
    }
    return poly.map((p) => ({ ...p }));
  }

  /** Defensive prune of wire geometry that floats free at one end. After a set
   *  drag / partial re-anchor a branch can end at a stale grid point that is
   *  neither a terminal, a mid-wire junction anchor, nor a shared vertex; such
   *  a stub leads nowhere and must be dropped. A branch endpoint is "attached"
   *  when it is a terminal world point, a net junction anchor, or a point
   *  shared by >= 2 branches. Only called after an actual component move (a
   *  non-empty `moved` map); wire-run drags never invoke it. Nets with fewer
   *  than 2 terminals are left alone (the deliberate one-terminal wire stub
   *  keeps its geometry), and for valid nets this is a no-op. The styles of
   *  the other branches, and their entries of `previousPaths` (returned), stay
   *  with them. */
  _pruneDanglingBranches(net, previousPaths) {
    if (net.terminals.length < 2) return previousPaths;
    const paths = net.branches && net.branches.length
      ? net.branches
      : net.route && net.route.length >= 2 ? [net.route] : [];
    if (paths.length === 0) return previousPaths;
    const terminalKeys = new Set(
      net.terminals
        .map((t) => this.components.get(t.comp)?.terminalWorld(t.term))
        .filter(Boolean)
        .map((p) => `${p.x},${p.y}`)
    );
    const junctionKeys = new Set(net.junctions.map((p) => `${p.x},${p.y}`));
    // Occurrences of a point across branches: an endpoint shared by >= 2
    // branches is a junction vertex even when it is not a terminal.
    const countAt = (p) => {
      let n = 0;
      for (const b of paths) if (b.some((q) => q.x === p.x && q.y === p.y)) n++;
      return n;
    };
    const attached = (p) => terminalKeys.has(`${p.x},${p.y}`) || junctionKeys.has(`${p.x},${p.y}`) || countAt(p) >= 2;
    const kept = paths.filter((b) => attached(b[0]) && attached(b[b.length - 1]));
    if (kept.length === paths.length) return previousPaths;
    const indexes = kept.map((path) => paths.indexOf(path));
    net.wireStyles = Object.fromEntries(Object.entries(net.wireStyles).flatMap(([key, style]) => {
      const [branch, segment] = key.split(':').map(Number);
      return indexes.includes(branch) ? [[`${indexes.indexOf(branch)}:${segment}`, style]] : [];
    }));
    if (kept.length === 0) {
      net.branches = null;
      net.route = null;
      net.junctions = [];
      return [];
    }
    net.branches = kept.map((p) => clonePath(p, net.allowDiagonal));
    net.route = clonePath(kept[0], net.allowDiagonal);
    net.junctions = this._netJunctions(net, kept);
    return indexes.map((index) => previousPaths[index]);
  }

  /** A junction is where the drawn arms actually meet. Re-anchoring a net's
   *  branches after a move can move that point, so derive the anchors from the
   *  geometry again instead of carrying the pre-move coordinates.
   *
   *  A stale anchor is not cosmetic: `anchorWorlds` feeds it back into routing,
   *  so the next edit routes to a point nothing occupies and leaves a solder
   *  dot and the wire reaching it behind at the old position. The dots
   *  themselves were already derived this way by `syncJunctionSolders`, so
   *  this is what makes the model agree with the picture. `_pruneDanglingBranches`
   *  does the same, but only on the paths it actually prunes. */
  _resyncJunctions(net) {
    const paths = net.branches && net.branches.length
      ? net.branches
      : net.route && net.route.length >= 2 ? [net.route] : [];
    if (!paths.length) return;
    net.junctions = this._netJunctions(net, paths);
  }

  /** The junctions a move carries along, as "x,y" -> delta. Each branch
   * meeting a junction is one arm; follow it to its far end and ask which
   * terminal stood there *before* the move, because the components have already
   * been relocated by the time a net is rerouted. A junction follows when more
   * than half of its arms lead to terminals that moved by one delta and at
   * least one of those arms cannot take the move up in its own legs
   * (stretchedLeg). */
  _followingJunctions(net, moved) {
    const following = new Map();
    const paths = net.branches && net.branches.length ? net.branches : [];
    if (!paths.length || !net.junctions.length) return following;
    const moveAt = new Map();
    for (const terminal of net.terminals) {
      const component = this.components.get(terminal.comp);
      if (!component) continue;
      const now = component.terminalWorld(terminal.term);
      const delta = moved.get(terminal.comp) || null;
      const terminalMove = delta?.terminals?.get(terminal.term);
      const before = terminalMove?.before || (delta ? { x: now.x - delta.dx, y: now.y - delta.dy } : now);
      if (delta?.slide) {
        const after = terminalMove?.after || now;
        if (after.x !== before.x || after.y !== before.y) {
          moveAt.set(`${before.x},${before.y}`, { delta: { dx: after.x - before.x, dy: after.y - before.y }, fresh: false });
        }
        continue;
      }
      const fresh = !!terminalMove && (terminalMove.after.x - before.x !== delta.dx || terminalMove.after.y - before.y !== delta.dy);
      moveAt.set(`${before.x},${before.y}`, delta && { delta, fresh });
    }
    for (const junction of net.junctions) {
      let arms = 0;
      let movedArms = 0;
      let delta = null;
      let consistent = true;
      let rigid = true;
      for (const path of paths) {
        const atHead = path[0].x === junction.x && path[0].y === junction.y;
        const atTail = path.at(-1).x === junction.x && path.at(-1).y === junction.y;
        if (!atHead && !atTail) continue;
        const far = atHead ? path.at(-1) : path[0];
        arms += 1;
        const move = moveAt.get(`${far.x},${far.y}`);
        if (!move) continue;
        movedArms += 1;
        if (!delta) delta = move.delta;
        else if (delta.dx !== move.delta.dx || delta.dy !== move.delta.dy) consistent = false;
        const fromTerminal = atHead ? [...path].reverse() : path;
        const after = { x: far.x + move.delta.dx, y: far.y + move.delta.dy };
        if (move.fresh || !stretchedLeg(fromTerminal, after)) rigid = false;
      }
      // A junction on wire selected with the moved parts goes with them, even
      // where its arms can have stretched (`moved.carry`: "x,y" keys).
      const carried = moved.carry?.has(`${junction.x},${junction.y}`);
      if (arms >= 2 && consistent && delta && (carried ? movedArms > 0 : movedArms * 2 > arms && !rigid)) {
        following.set(`${junction.x},${junction.y}`, { dx: delta.dx, dy: delta.dy });
      }
    }
    return following;
  }

  /** Lay a net out again from its terminals: after a rotate or mirror, or
   * when carrying its junctions along a move cannot keep its drawn shape
   * (then, `resync`, its junctions are read again from the new paths).
   * Returns false, the net as it was, when that is unroutable too. */
  _layoutNetFresh(net, env, previousPaths, moved, { resync = true } = {}) {
    const previous = {
      branches: net.branches?.map((p) => clonePath(p, net.allowDiagonal)) || null,
      route: net.route?.length >= 2 ? clonePath(net.route, net.allowDiagonal) : null,
      junctions: net.junctions.map((p) => ({ ...p })),
    };
    const drawn = net.branches?.length || net.route?.length >= 2;
    const unrouted = drawn ? netUnroutedPins(this, net).length : Infinity;
    net.branches = null;
    net.route = null;
    net.junctions = [];
    const laidOut = this._layoutFresh(net, net.anchorWorlds(), env);
    // A layout that gives fewer pins a wire does not replace the drawing.
    const worse = laidOut && netUnroutedPins(this, net).length > unrouted;
    if (laidOut && !worse) {
      if (resync) this._resyncJunctions(net);
      return this._rerouted(net, previousPaths, moved);
    }
    net.branches = previous.branches;
    net.route = previous.route;
    net.junctions = previous.junctions;
    return worse ? this._rerouted(net, previousPaths, moved) : false;
  }

  resolveTerm(ref) {
    const { comp, term } = typeof ref === 'string' ? parseTermRef(ref) : ref;
    const c = this.getComponent(comp);
    const side = c.type === 'block' && c.sideTerminal(term);
    if (side) return { comp: c.refdes, term: side };
    c.localTerminal(term);
    return { comp: c.refdes, term };
  }

  /** The first part that a body `rect` lies on, or null. Bodies that only
   *  touch are apart, and a solder dot has no body, as in the Design Check.
   *  The parts in `except` do not count. */
  partUnder(rect, except = new Set()) {
    for (const c of this.components.values()) {
      if (c.type !== 'solder' && !except.has(c.refdes) && rectsOverlap(c.bboxWorld(), rect)) return c;
    }
    return null;
  }

  /** Net whose terminal list contains the given terminal, if any. */
  netOfTerminal(ref) {
    const { comp, term } = typeof ref === 'string' ? parseTermRef(ref) : ref;
    for (const net of this.nets.values()) {
      if (net.terminals.some((t) => t.comp === comp && t.term === term)) return net;
    }
    return null;
  }

  /** Each connected pin, `COMP.TERM`, with its net: netOfTerminal for many pins. */
  netsByPin() {
    const nets = new Map();
    for (const net of this.nets.values()) {
      for (const { comp, term } of net.terminals) if (!nets.has(`${comp}.${term}`)) nets.set(`${comp}.${term}`, net);
    }
    return nets;
  }

  _createNet(name) {
    this.invalidateRoutingCache();
    const net = new Net(this, { name });
    this._netId += 1;
    net.id = `N${this._netId}`;
    this.nets.set(net.id, net);
    return net;
  }

  /** Public factory for editor-created geometric wire islands.  In particular,
   * this is the supported way for the UI to create a zero-terminal net; callers
   * must not assign Net internals and thereby bypass serialization invariants. */
  createWireNet(opts = {}) {
    this.invalidateRoutingCache();
    const net = new Net(this, {
      id: opts.id,
      name: opts.name,
      style: opts.style,
      drawOrder: opts.drawOrder,
      wireStyles: opts.wireStyles,
      allowDiagonal: opts.allowDiagonal,
      route: opts.route,
      branches: opts.branches,
      junctions: opts.junctions,
      preserveEmpty: opts.preserveEmpty !== false,
    });
    this._netId += 1;
    if (!opts.id) net.id = `N${this._netId}`;
    else {
      const num = parseInt(String(net.id).replace(/\D/g, ''), 10) || 0;
      if (num > this._netId) this._netId = num;
    }
    if (this.nets.has(net.id)) throw new Error(`net id "${net.id}" already in use`);
    this.nets.set(net.id, net);
    return net;
  }

  /** Collapse accidental duplicate terminal memberships without routing any
   * geometry. Used after batched imports where coincidence must be resolved
   * only after all copied nets have been installed. */
  ensureUniqueTerminals(refs = null) {
    const wanted = refs ? new Set(refs) : null;
    const owners = new Map();
    const memberships = new Map();
    for (const net of this.nets.values()) for (const t of net.terminals) {
      if (wanted && !wanted.has(t.comp)) continue;
      const key = `${t.comp}.${t.term}`;
      if (!memberships.has(key)) memberships.set(key, []);
      if (!memberships.get(key).includes(net)) memberships.get(key).push(net);
    }
    for (const nets of memberships.values()) if (nets.length > 1) this._mergeNameConflict(nets);
    for (const net of [...this.nets.values()]) {
      for (const t of [...net.terminals]) {
        if (wanted && !wanted.has(t.comp)) continue;
        const key = `${t.comp}.${t.term}`;
        const prior = owners.get(key);
        if (!prior || prior === net) { owners.set(key, net); continue; }
        prior.allowDiagonal = prior.allowDiagonal || net.allowDiagonal;
        const members = [...prior.terminals, ...net.terminals];
        this._mergeNets(prior, [net], members);
        const paths = [...prior.paths(), ...net.paths()];
        prior.branches = paths.length ? paths.map((p) => clonePath(p, prior.allowDiagonal)) : null;
        prior.route = prior.branches?.[0] ? clonePath(prior.branches[0], prior.allowDiagonal) : null;
        prior.junctions = this._netJunctions(prior, paths);
        owners.set(key, prior);
      }
    }
    this.syncJunctionSolders();
    return this;
  }

  /** Attach exactly one endpoint of a geometric net.  A wire target must carry
   * its net/path/segment identity and an exact point on that segment; a crossing
   * elsewhere is not an attachment. */
  attachWireEndpoint(netOrId, pathIndex, endpointIndex, target) {
    const net = typeof netOrId === 'string' ? this.nets.get(netOrId) : netOrId;
    if (!net) throw new Error('unknown wire net');
    net.preserveEmpty = true;
    const paths = net.paths();
    const path = paths[pathIndex];
    if (!path || ![0, path.length - 1].includes(endpointIndex)) throw new Error('wire endpoint must be a path endpoint');
    let targetNet = null;
    let targetPoint = null;
    let terminal = null;
    let targetIsInterior = false;
    if (typeof target === 'string' || (target && target.comp && target.term)) {
      terminal = this.resolveTerm(target);
      targetPoint = this.getComponent(terminal.comp).terminalWorld(terminal.term);
      targetNet = this.netOfTerminal(terminal);
    } else if (target && target.netId !== undefined && target.pathIndex !== undefined && target.segmentIndex !== undefined && target.point) {
      targetNet = this.nets.get(target.netId);
      if (!targetNet) throw new Error(`unknown wire target net "${target.netId}"`);
      const targetPaths = targetNet.paths();
      const targetPath = targetPaths[target.pathIndex];
      const targetPointRaw = target.point;
      if (!targetPath || !Number.isInteger(target.segmentIndex) || target.segmentIndex <= 0 || target.segmentIndex >= targetPath.length ||
          !Number.isFinite(targetPointRaw.x) || !Number.isFinite(targetPointRaw.y) ||
          targetPointRaw.x !== snap(targetPointRaw.x) || targetPointRaw.y !== snap(targetPointRaw.y)) {
        throw new Error('wire attachment target identity is invalid');
      }
      targetPoint = { x: targetPointRaw.x, y: targetPointRaw.y };
      const a = targetPath[target.segmentIndex - 1];
      const b = targetPath[target.segmentIndex];
      if (!pointOnPath(targetPoint, [a, b])) throw new Error('wire attachment target is not on the selected segment');
      // Extending this same path can make a preselected interior target its
      // new endpoint before attachment. Preserve that pre-mutation intent.
      targetIsInterior = target.interior === true || !((targetPoint.x === targetPath[0].x && targetPoint.y === targetPath[0].y) ||
        (targetPoint.x === targetPath.at(-1).x && targetPoint.y === targetPath.at(-1).y));
    } else throw new Error('wire attachment must target an existing wire with explicit identity or a terminal');

    const landed = path[endpointIndex];
    if (!landed || landed.x !== targetPoint.x || landed.y !== targetPoint.y) {
      throw new Error('wire endpoint is not exactly landed on the attachment target');
    }

    if (targetNet === net) {
      if (terminal && !net.terminals.some((t) => t.comp === terminal.comp && t.term === terminal.term)) net.terminals.push(terminal);
      targetPoint = targetPoint || path[endpointIndex];
      this._replaceWireEndpoint(net, pathIndex, endpointIndex, targetPoint, terminal);
      if (!terminal && targetIsInterior && !net.junctions.some((p) => p.x === targetPoint.x && p.y === targetPoint.y)) {
        net.junctions.push({ ...targetPoint });
      }
      this._syncInterfacePinLabels(net, { enforceName: true });
      this.syncJunctionSolders();
      return net;
    }
    // Attaching a floating managed island to an otherwise unconnected terminal
    // does not require promotion; retain its explicit orthogonal geometry.
    if (!targetNet && terminal) {
      if (!net.terminals.some((t) => t.comp === terminal.comp && t.term === terminal.term)) net.terminals.push({ ...terminal });
      this._replaceWireEndpoint(net, pathIndex, endpointIndex, targetPoint, terminal);
      this._syncInterfacePinLabels(net, { enforceName: true });
      return net;
    }
    const sourceEntries = this._pathEntries(net);
    const targetEntries = targetNet ? this._pathEntries(targetNet) : [];
    if (targetNet && targetNet !== net) this._mergeNameConflict([net, targetNet], { allowConflict: true });
    const allEntries = [...targetEntries, ...sourceEntries];
    const members = [...(targetNet?.terminals || []), ...(net.terminals || [])];
    if (terminal) members.push(terminal);
    const unique = [];
    for (const t of members) if (!unique.some((q) => q.comp === t.comp && q.term === t.term)) unique.push({ ...t });
    const sourceEntry = allEntries[targetEntries.length + pathIndex];
    if (sourceEntry) {
      sourceEntry.points[endpointIndex === 0 ? 0 : sourceEntry.points.length - 1] = { ...targetPoint };
      if (endpointIndex === 0) sourceEntry.start = terminal || null;
      else sourceEntry.end = terminal || null;
    }
    const keep = targetNet || net;
    keep.allowDiagonal = keep.allowDiagonal || net.allowDiagonal || !!targetNet?.allowDiagonal;
    if (targetNet && targetNet !== net) this._mergeNets(keep, [net], unique, { allowNameConflict: true });
    else keep.terminals = unique;
    const merged = this._splitBranchesPreservingStyles(keep, allEntries.map((entry) => clonePath(entry.points, keep.allowDiagonal)), terminal ? [] : [targetPoint]);
    keep.branches = merged;
    keep.route = merged[0] ? clonePath(merged[0], keep.allowDiagonal) : null;
    keep.junctions = this._netJunctions(keep, merged);
    if (!terminal && !keep.junctions.some((p) => p.x === targetPoint.x && p.y === targetPoint.y)) {
      keep.junctions.push({ ...targetPoint });
    }
    this._syncInterfacePinLabels(keep, { enforceName: true });
    this.syncJunctionSolders();
    return keep;
  }

  _replaceWireEndpoint(net, pathIndex, endpointIndex, point, terminal = null) {
    this.invalidateRoutingCache();
    const source = net.branches && net.branches.length ? net.branches : net.route ? [net.route] : [];
    if (!source[pathIndex]) return;
    source[pathIndex][endpointIndex === 0 ? 0 : source[pathIndex].length - 1] = { ...point };
    net.branches = source.map((p) => clonePath(p, net.allowDiagonal));
    net.route = clonePath(net.branches[0], net.allowDiagonal);
    if (terminal && !net.terminals.some((t) => t.comp === terminal.comp && t.term === terminal.term)) net.terminals.push({ ...terminal });
    net.junctions = this._netJunctions(net, net.branches);
    this._reduceNet(net);
    this.syncJunctionSolders();
  }

  /** Snapshot net topology before a compound operation.  Net
   * objects are retained so callers holding a net reference see the rollback,
   * when the map snapshot also restores deleted/created nets. */
  _snapshotNetTopology() {
    return {
      netId: this._netId,
      nets: [...this.nets].map(([id, net]) => ({
        id,
        net,
        name: net.name,
        analysis: { ...(net.analysis || {}) },
        preserveEmpty: net.preserveEmpty,
        allowDiagonal: net.allowDiagonal,
        terminals: net.terminals.map((t) => ({ ...t })),
        route: net.route ? clonePath(net.route, net.allowDiagonal) : null,
        branches: net.branches ? net.branches.map((p) => clonePath(p, net.allowDiagonal)) : null,
        junctions: net.junctions.map((p) => ({ ...p })),
        wireStyles: { ...net.wireStyles },
      })),
      labels: [...this.labels].map(([id, label]) => ({
        id,
        label,
        netId: label.netId,
        owner: label.owner,
        offset: label.offset ? { ...label.offset } : null,
        anchor: label.anchor ? { ...label.anchor } : null,
        text: label._text,
      })),
    };
  }

  _restoreNetTopology(snapshot) {
    this._netId = snapshot.netId;
    this.nets.clear();
    for (const saved of snapshot.nets) {
      const net = saved.net;
      net.name = saved.name;
      net.analysis = { ...(saved.analysis || {}) };
      net.preserveEmpty = saved.preserveEmpty;
      net.allowDiagonal = saved.allowDiagonal === true;
      net.terminals = saved.terminals.map((t) => ({ ...t }));
      net.route = saved.route ? clonePath(saved.route, net.allowDiagonal) : null;
      net.branches = saved.branches ? saved.branches.map((p) => clonePath(p, net.allowDiagonal)) : null;
      net.junctions = saved.junctions.map((p) => ({ ...p }));
      net.wireStyles = { ...saved.wireStyles };
      this.nets.set(saved.id, net);
    }
    this.labels.clear();
    for (const saved of snapshot.labels || []) {
      const label = saved.label;
      label.netId = saved.netId;
      label.owner = saved.owner;
      label.offset = saved.offset ? { ...saved.offset } : null;
      label.anchor = saved.anchor ? { ...saved.anchor } : label.anchor;
      label._text = saved.text;
      this.labels.set(saved.id, label);
    }
  }


  _pathsConnectedToTerminals(net) {
    return this._pathsConnect(this._explicitBranches(net), net.terminals
      .map((t) => this.components.get(t.comp)?.terminalWorld(t.term))
      .filter(Boolean));
  }

  /** Whether `paths` are one piece of wire that reaches each of the points. */
  _pathsConnect(paths, terminals) {
    if (terminals.length > 1 && terminals.every((p) => p.x === terminals[0].x && p.y === terminals[0].y)) return true;
    const onPath = (p, path) => path.some((q) => q.x === p.x && q.y === p.y) || pointOnPath(p, path);
    if (!paths.length || terminals.some((p) => !paths.some((path) => onPath(p, path)))) return false;
    const parent = paths.map((_, i) => i);
    const find = (i) => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const join = (a, b) => {
      a = find(a); b = find(b);
      if (a !== b) parent[b] = a;
    };
    for (let i = 0; i < paths.length; i++) {
      for (let j = i + 1; j < paths.length; j++) {
        if (paths[i].some((p) => onPath(p, paths[j])) || paths[j].some((p) => onPath(p, paths[i]))) join(i, j);
      }
    }
    const root = find(0);
    return paths.every((_, i) => find(i) === root);
  }
  _namedNetNames(nets) {
    return [...new Set(nets.map((net) => canonicalNetName(net.name)).filter(Boolean))];
  }

  /** A net just joined or made: its name as its reference markers give it,
   *  its analysis attributes, its interface pins' labels; then (with the nets
   *  of the pins `before`) the X that it completes and the solder dots. */
  _syncJoinedNet(net, before = null) {
    this._syncReferenceMarkerNetName(net);
    this._syncAnalysisAttributes(net);
    this._syncInterfacePinLabels(net, { enforceName: true });
    if (!before) return;
    this.drawCrossings(net, before);
    this.syncJunctionSolders();
  }

  _syncAnalysisAttributes(net) {
    if (!net) return net;
    const portTypes = INTERFACE_PIN_TYPES;
    const ports = net.terminals
      .map((terminal) => this.components.get(terminal.comp))
      .filter((component) => component && portTypes.has(component.type));
    const portRole = ports.map((component) => component.analysis?.role).find(Boolean) || null;
    const netRole = net.analysis?.role || (net.analysis?.acGround ? 'dc-bias' : null);
    const role = netRole || portRole;
    if (role) {
      net.analysis = { ...(net.analysis || {}), role, acGround: role === 'dc-bias' || !!net.analysis?.acGround };
      for (const component of ports) component.analysis = { ...component.analysis, role };
    }
    return net;
  }

  _recordNetNameWarning(primary, sources) {
    const sourceIds = new Set(sources.map((net) => net.id));
    const names = new Set(this._namedNetNames(sources));
    for (const warning of this.netNameWarnings) {
      if (sourceIds.has(warning.netId)) for (const name of warning.names) names.add(name);
    }
    const ordered = [...names];
    if (ordered.length < 2) return;
    const warning = {
      netId: primary.id,
      names: ordered,
      message: `merged nets retain "${primary.name}" but also contained ${ordered.filter((name) => name !== primary.name).join(', ')}`,
    };
    const key = `${warning.netId}:${warning.names.join('|')}`;
    this.netNameWarnings = this.netNameWarnings.filter((entry) => entry.netId !== primary.id);
    if (!this.netNameWarnings.some((entry) => `${entry.netId}:${entry.names.join('|')}` === key)) {
      this.netNameWarnings.push(warning);
    }
  }

  _mergeNameConflict(nets, { allowConflict = false } = {}) {
    const names = this._namedNetNames(nets);
    if (names.length > 1 && !allowConflict) throw new Error(`conflicting net names: ${names.join(', ')}`);
    return names[0] || '';
  }

  /** Merge physical net identity and metadata without touching geometry. All
   * topology editors call this before deleting a source net so names and labels
   * cannot silently diverge from the surviving physical net. */
  _mergeNets(primary, others = [], terminals = null, options = {}) {
    const sources = [primary, ...others].filter(Boolean).filter((net, i, all) => all.indexOf(net) === i);
    if (!sources.length) throw new Error('cannot merge empty net set');
    let name = this._mergeNameConflict(sources, { allowConflict: options.allowNameConflict });
    if (options.allowNameConflict) {
      const explicit = sources
        .map((source) => source.name)
        .filter((candidate) => candidate && !sources.some((source) => this._isAutoReferenceName(source, candidate)));
      if (explicit.length) name = explicit[0];
    }
    if (options.allowNameConflict) this._recordNetNameWarning(primary, sources);
    primary.name = name;
    // Each caller puts the branches of the sources one after the other.
    let offset = 0;
    const wireStyles = {};
    for (const source of sources) {
      for (const [key, style] of Object.entries(source.wireStyles)) {
        const [branch, segment] = key.split(':').map(Number);
        wireStyles[`${offset + branch}:${segment}`] = { ...style };
      }
      offset += this._explicitBranches(source).length;
    }
    primary.wireStyles = wireStyles;
    if (sources.some((source) => source.analysis?.acGround || source.analysis?.role === 'dc-bias')) {
      primary.analysis = { ...(primary.analysis || {}), role: 'dc-bias', acGround: true };
    }
    const members = terminals || sources.flatMap((net) => net.terminals);
    primary.terminals = [];
    for (const t of members) {
      if (!primary.terminals.some((q) => q.comp === t.comp && q.term === t.term)) primary.terminals.push({ ...t });
    }
    for (const other of sources.slice(1)) {
      this._retargetNetLabels(other.id, primary.id);
      this.nets.delete(other.id);
      this.netNameWarnings = this.netNameWarnings.filter((warning) => warning.netId !== other.id);
    }
    return primary;
  }

  /**
   * Connect terminals. Accepts many refs ("R1.a", "C2.b", ...) as the same
   * net; nets are created/merged as needed. Returns the resulting net.
   */
  connect(...refs) {
    this.invalidateRoutingCache();
    const before = netsOfPins(this);
    const okRefs = refs.map((r) => this.resolveTerm(r));
    for (let i = 0; i < okRefs.length; i++) {
      for (let j = i + 1; j < okRefs.length; j++) {
        if (okRefs[i].comp === okRefs[j].comp && okRefs[i].term === okRefs[j].term) {
          throw new Error(`cannot connect a terminal to itself: ${refs[i]}`);
        }
      }
    }
    const involved = new Map(); // terminal -> existing net
    for (const r of okRefs) {
      const net = this.netOfTerminal(r);
      if (net) involved.set(`${r.comp}.${r.term}`, net);
    }
    const involvedNets = [...new Set(involved.values())];
    this._mergeNameConflict(involvedNets, { allowConflict: true });
    if (involvedNets.length === 1 &&
        okRefs.every((r) => involved.has(`${r.comp}.${r.term}`))) {
      this._syncJoinedNet(involvedNets[0]);
      return involvedNets[0];
    }
    const topology = this._snapshotNetTopology();
    // Copying a complete set onto its source can make many pins coincide.
    // Merge those physical nets directly; routing a zero-length bridge for
    // each pin is both redundant and needlessly expensive.
    const coincident = involvedNets.length > 1 && okRefs.length >= 2 && (() => {
      const points = okRefs.map((r) => this.getComponent(r.comp).terminalWorld(r.term));
      return points.every((p) => p.x === points[0].x && p.y === points[0].y);
    })();
    if (coincident) {
      const primary = involvedNets[0];
      const paths = involvedNets.flatMap((candidate) => this._explicitBranches(candidate));
      const junctions = involvedNets.flatMap((candidate) => candidate.junctions);
      primary.allowDiagonal = involvedNets.some((candidate) => candidate.allowDiagonal);
      this._mergeNets(primary, involvedNets.slice(1), null, { allowNameConflict: true });
      for (const ref of okRefs) {
        if (!primary.terminals.some((t) => t.comp === ref.comp && t.term === ref.term)) {
          primary.terminals.push({ ...ref });
        }
      }
      primary.branches = paths.length
        ? paths.map((path) => clonePath(path, primary.allowDiagonal))
        : null;
      primary.route = primary.branches?.[0] ? clonePath(primary.branches[0], primary.allowDiagonal) : null;
      primary.junctions = [...junctions, ...primary.junctions].filter((point, index, all) =>
        all.findIndex((other) => other.x === point.x && other.y === point.y) === index);
      this._reduceNet(primary);
      this._syncJoinedNet(primary, before);
      return primary;
    }
    let net;
    if (involvedNets.length > 1 || (involvedNets.length === 1 &&
        okRefs.some((r) => !involved.has(`${r.comp}.${r.term}`)))) {
      net = involvedNets[0] || null;
      try {
        // The wires go between the pins of the call, not from an other pin of a net.
        const pinOn = (candidate) => okRefs.find((r) => involved.get(`${r.comp}.${r.term}`) === candidate);
        const sourceRef = pinOn(net);
        const routeOptions = () => ({ allowDiagonal: net.allowDiagonal });
        for (const other of involvedNets.slice(1)) {
          const target = pinOn(other);
          this.wireTo(`${sourceRef.comp}.${sourceRef.term}`, this.getComponent(target.comp).terminalWorld(target.term), [], routeOptions());
        }
        for (const r of okRefs) {
          if (involved.has(`${r.comp}.${r.term}`)) continue;
          // A pin that touches a pin of the net needs no wire.
          const at = this.getComponent(r.comp).terminalWorld(r.term);
          if (net.terminals.some((t) => { const p = this.components.get(t.comp)?.terminalWorld(t.term); return p?.x === at.x && p.y === at.y; })) {
            net.terminals.push({ ...r });
            continue;
          }
          const connected = this.wireTo(`${sourceRef.comp}.${sourceRef.term}`, this.getComponent(r.comp).terminalWorld(r.term), [], routeOptions());
          if (!connected.terminals.some((entry) => entry.comp === r.comp && entry.term === r.term)) {
            connected.terminals.push({ ...r });
          }
        }
        if (net) {
          this._syncJoinedNet(net);
          return net;
        }
      } catch (err) {
        this._restoreNetTopology(topology);
        throw err;
      }
    }
    if (involved.size === 0) {
      net = this._createNet();
    } else {
      const first = [...involved.values()][0];
      net = first;
      for (const other of new Set(involved.values())) {
        if (other === net) continue;
        // merge other into net
        net.allowDiagonal = net.allowDiagonal || other.allowDiagonal;
        const otherPaths = other.paths();
        const otherJunctions = other.junctions.map((p) => ({ ...p }));
        this._mergeNets(net, [other], null, { allowNameConflict: true });
        if (otherPaths.length) {
          const own = net.branches && net.branches.length ? net.branches : net.route ? [net.route] : [];
          net.branches = [...own, ...otherPaths].map((p) => clonePath(p, net.allowDiagonal));
          net.route = net.branches[0] ? clonePath(net.branches[0], net.allowDiagonal) : null;
        }
        for (const p of otherJunctions) if (!net.junctions.some((q) => q.x === p.x && q.y === p.y)) net.junctions.push(p);
      }
    }
    for (const r of okRefs) {
      const key = `${r.comp}.${r.term}`;
      if (!involved.has(key)) net.terminals.push(r);
    }
    // A fresh connect call still optimizes a net made entirely from new
    // terminals. Existing managed geometry is grown through wireTo above:
    // that path appends one branch and leaves committed routes untouched.
    const addedNew = okRefs.some((r) => !involved.has(`${r.comp}.${r.term}`));
    if (addedNew && net.terminals.length >= 2) {
      try {
        if (this.rerouteNet(net, 'refresh') === false && !crossNet(this, net, before)) throw new Error('there is no clear route for the wire. Move a part to make room.');
      } catch (err) {
        this._restoreNetTopology(topology);
        throw err;
      }
    }
    this._reduceNet(net);
    this._syncJoinedNet(net, before);
    return net;
  }

  /** A net's drawn paths, each with the terminals at its ends ({comp, term},
   *  or null where it ends on no terminal). */
  _pathEntries(net) {
    const terminalAt = (p) => {
      for (const t of net.terminals) {
        const c = this.components.get(t.comp);
        if (!c) continue;
        const q = c.terminalWorld(t.term);
        if (q.x === p.x && q.y === p.y) return { comp: t.comp, term: t.term };
      }
      return null;
    };
    return net.paths().map((points) => ({
      points: cloneLiteralPath(points),
      start: points.length ? terminalAt(points[0]) : null,
      end: points.length ? terminalAt(points[points.length - 1]) : null,
    }));
  }

  /**
   * Install literal paths as ordinary managed geometry. Diagonal segments in
   * them are authored and protected individually; orthogonal parts behave
   * like any managed wire. The net's diagonal flag follows the geometry.
   */
  _installLiteralPaths(net, paths, junctions = []) {
    this.invalidateRoutingCache();
    const kept = paths.map((path) => cloneLiteralPath(path || [])).filter((path) => path.length >= 2);
    net.allowDiagonal = kept.some(pathHasDiagonal);
    net.branches = kept.length ? kept.map((path) => clonePath(path, net.allowDiagonal)) : null;
    net.route = net.branches?.[0] ? clonePath(net.branches[0], net.allowDiagonal) : null;
    const branches = net.branches || [];
    net.junctions = [...this._netJunctions(net, branches), ...junctions.map((p) => snapPoint(p.x, p.y))]
      .filter((p, index, all) => all.findIndex((q) => q.x === p.x && q.y === p.y) === index)
      .filter((p) => branches.some((path) => pointOnPath(p, path)));
  }

  /** Lay `paths` as a net's wires when they go through no body, run along
   *  no other net's wire, and join all its pins; otherwise change nothing
   *  and return false. */
  installNetPaths(net, paths) {
    const env = this._netEnv(net.id);
    const drills = (a, b) => (env.rects || []).some((rect) => !gateBodyCrossingAllowed(a, b, rect, env) && segThroughInterior(a, b, rect));
    if (!paths.length || paths.some((path) => path.slice(1).some((b, i) => drills(path[i], b)))) return false;
    const others = [...this.nets.values()].filter((other) => other !== net).map((other) => ({ id: other.id, paths: other.paths() }));
    if (crossNetOverlaps([{ id: net.id, paths }, ...others]).some((overlap) => overlap.key.startsWith(`${net.id}:`))) return false;
    const previousPaths = net.paths();
    const saved = {
      allowDiagonal: net.allowDiagonal,
      route: net.route,
      branches: net.branches,
      junctions: net.junctions,
    };
    this._installLiteralPaths(net, paths);
    if (!this._pathsConnectedToTerminals(net)) {
      Object.assign(net, saved);
      this.invalidateRoutingCache();
      return false;
    }
    this._reanchorWireArrowheads(net, previousPaths, net.paths());
    this._repairNetLabels(net);
    return true;
  }

  /**
   * Move one diagonal segment rigidly by `delta` (angle and length kept).
   * The orthogonal wire on each side reroutes: from the nearest fixed point
   * (a pin, a junction, another branch's end, or another diagonal segment's
   * end) to the moved segment end. A free wire end simply moves with it.
   * Atomic: returns false and changes nothing when a route is unsafe.
   */
  moveDiagonalSegment(netOrId, branch, segment, delta) {
    const net = this._resolveNet(netOrId);
    const paths = this._explicitBranches(net);
    const path = paths[branch];
    if (!path || segment < 1 || segment >= path.length) return false;
    const A = path[segment - 1];
    const B = path[segment];
    if (!isDiagonalSegment(A, B)) return false;
    const dx = snap(delta.dx);
    const dy = snap(delta.dy);
    if (!dx && !dy) return true;
    const key = (p) => `${p.x},${p.y}`;
    const anchors = new Set();
    for (const p of net.terminalWorlds()) anchors.add(key(p));
    for (const p of net.junctions) anchors.add(key(p));
    paths.forEach((other, index) => {
      if (index === branch) return;
      for (const p of [other[0], other.at(-1)]) anchors.add(key(p));
    });
    const env = this._netEnv(net.id);
    const moved = (p) => ({ x: p.x + dx, y: p.y + dy });
    const clear = (a, b) => !env.rects.some((rect) => segThroughInterior(a, b, rect) && !gateBodyCrossingAllowed(a, b, rect, env));
    // Reconnect a fixed point to a moved end: a still-aligned straight leg
    // just stretches (existing pin legs keep their direction); otherwise the
    // router finds an orthogonal connection.
    const connect = (from, to) => ((from.x === to.x || from.y === to.y) && clear(from, to)
      ? [{ ...from }, { ...to }]
      : smartRoute(from, to, env));
    const A2 = moved(A);
    const B2 = moved(B);
    // Walk from a segment end toward a path end until a fixed point.
    const fixedIndex = (from, step) => {
      let j = from;
      while (j + step >= 0 && j + step < path.length && !anchors.has(key(path[j])) && !isDiagonalSegment(path[j], path[j + step])) j += step;
      return j;
    };
    const left = (() => {
      const j = fixedIndex(segment - 1, -1);
      const freeEnd = j === 0 && !anchors.has(key(path[0])) && j === segment - 1;
      if (freeEnd) return [A2];
      const route = connect(path[j], A2);
      return route ? [...path.slice(0, j), ...route] : null;
    })();
    const right = (() => {
      const j = fixedIndex(segment, 1);
      const freeEnd = j === path.length - 1 && !anchors.has(key(path[j])) && j === segment;
      if (freeEnd) return [B2];
      const route = connect(B2, path[j]);
      return route ? [...route, ...path.slice(j + 1)] : null;
    })();
    if (!left || !right) return false;
    if (!clear(A2, B2)) return false;
    const next = clonePath([...left, ...right], true);
    const branches = paths.map((other, index) => (index === branch ? next : other));
    this.invalidateRoutingCache();
    net.branches = branches;
    net.route = clonePath(branches[0], true);
    net.junctions = net.junctions.filter((p) => branches.some((other) => pointOnPath(p, other)));
    for (const p of this._netJunctions(net, branches)) {
      if (!net.junctions.some((q) => q.x === p.x && q.y === p.y)) net.junctions.push(p);
    }
    this.syncJunctionSolders();
    return true;
  }

  /** The free ends of managed wires: path ends that meet no terminal, no
   * other path of their net, and no junction -- where a floating wire or a
   * stub stops. [{ netId, pathIndex, endpointIndex, point }] */
  openWireEnds() {
    const terminalPoints = new Set();
    for (const component of this.components.values()) {
      for (const t of component.worldTerminals()) terminalPoints.add(`${t.x},${t.y}`);
    }
    const ends = [];
    for (const net of this.nets.values()) {
      const paths = net.paths();
      paths.forEach((path, pathIndex) => {
        if (path.length < 2) return;
        for (const endpointIndex of [0, path.length - 1]) {
          const point = path[endpointIndex];
          if (terminalPoints.has(`${point.x},${point.y}`)) continue;
          if (net.junctions.some((p) => p.x === point.x && p.y === point.y)) continue;
          if (paths.some((other, i) => i !== pathIndex && pointOnPath(point, other))) continue;
          ends.push({ netId: net.id, pathIndex, endpointIndex, point: { x: point.x, y: point.y } });
        }
      });
    }
    return ends;
  }

  /** Shorten a wire from its free end (an `openWireEnds` entry's net, path,
   *  and endpoint) back to `point` on that path: the stretch beyond it goes.
   *  Changes nothing and returns false when `point` is not on the path short
   *  of its other end, or a pin, a junction, or another wire meets the
   *  stretch that can go. */
  trimWireEnd(netId, pathIndex, endpointIndex, point) {
    const net = this.nets.get(netId);
    const paths = net?.paths() || [];
    const path = paths[pathIndex];
    if (!path || path.length < 2) return false;
    const walk = endpointIndex === 0 ? path : [...path].reverse();
    if (samePoint(walk[0], point)) return false;
    const cut = walk.findIndex((p, i) => i > 0 && pointOnPath(point, [walk[i - 1], p]));
    if (cut < 0) return false;
    const kept = normalizePath([{ x: point.x, y: point.y }, ...walk.slice(cut)]);
    if (kept.length < 2) return false;
    const removed = [...walk.slice(0, cut), point];
    const meets = (p) => !samePoint(p, point) && pointOnPath(p, removed);
    const pins = net.terminals.map((t) => this.components.get(t.comp)?.worldTerminals().find((w) => w.name === t.term)).filter(Boolean);
    if (pins.some(meets) || net.junctions.some(meets)) return false;
    if (paths.some((other, i) => i !== pathIndex && (meets(other[0]) || meets(other[other.length - 1])))) return false;
    const next = paths.map((p, i) => (i === pathIndex ? (endpointIndex === 0 ? kept : [...kept].reverse()) : p));
    return this.installNetPaths(net, next);
  }

  _explicitBranches(net) {
    if (net.branches && net.branches.length) return net.branches.map((p) => clonePath(p, net.allowDiagonal));
    if (net.route && net.route.length >= 2) return [clonePath(net.route, net.allowDiagonal)];
    return [];
  }

  /** Reduce a fresh or explicitly edited managed geometry to a deterministic
   *  minimum spanning tree. Topology growth does not call this: committed
   *  branches remain user-owned until a wire edit, explicit reroute, load
   *  normalization, or another operation that intentionally repairs geometry.
   *  See reduceBranches for the connectivity graph and tie-breaking rules. */
  _reduceNet(net) {
    // A zero-terminal net is a geometric island, not a connectivity graph.
    // Never run the MST reducer over it or its selected shape can disappear.
    if (net.terminals.length === 0) return;
    const paths = this._explicitBranches(net);
    if (!paths.length) return;
    const terminals = net.terminals
      .map((t) => this.getComponent(t.comp)?.terminalWorld(t.term))
      .filter(Boolean);
    const styledSegments = this._styledSegments(net, paths);
    // Arrowheads describe logical endpoints of a whole route, not electrical
    // topology.  Do not let their segment endpoints turn an ordinary corner
    // into a branch.  Keep the older style-boundary anchors for non-arrow
    // segment appearance so existing per-segment color/dash partitions remain
    // stable; arrowhead-bearing styles are redistributed geometrically below.
    const styleAnchors = styledSegments
      .filter(({ style }) => style.arrowhead === undefined)
      .flatMap(({ a, b }) => [a, b]);
    const reduced = reduceBranches(paths, [...terminals, ...styleAnchors], net.allowDiagonal);
    if (!reduced.length || samePolylineSet(paths, reduced)) return;
    const headedPins = this._arrowheadPoints(net).filter((point) => terminals.some((pin) => samePoint(pin, point)));
    this._installRestyledBranches(net, reduced, styledSegments);
    // The wire to a pin that had an arrowhead can be a different one now.
    const headed = this._arrowheadPoints(net);
    this._addArrowheads(net, headedPins.filter((pin) => !headed.some((point) => samePoint(point, pin))));
    net.junctions = this._netJunctions(net, net.branches);
  }

  /** Styled segments of `paths`, keyed by their endpoints so styles survive
   *  a change in how the same geometry is split into branches. */
  _styledSegments(net, paths) {
    return Object.entries(net.wireStyles || {})
      .map(([key, style], order) => {
        const match = key.match(/^(\d+):(\d+)$/);
        if (!match) return null;
        const branch = Number(match[1]);
        const segment = Number(match[2]);
        const a = paths[branch]?.[segment - 1];
        const b = paths[branch]?.[segment];
        return a && b ? { branch, segment, a, b, style: { ...style }, order } : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.branch - b.branch || a.segment - b.segment || a.order - b.order);
  }

  /** Put `paths` on the net, with the styles of the old segments (`segmentStyles`). */
  _installRestyledBranches(net, paths, styledSegments) {
    const branches = paths.map((p) => clonePath(p, net.allowDiagonal));
    net.branches = branches.length ? branches : null;
    net.route = branches.length ? clonePath(branches[0], net.allowDiagonal) : null;
    net.wireStyles = segmentStyles(branches, styledSegments);
  }

  /** Topology growth keeps authored branches, but a new branch that merely
   *  continues an old one at a plain end point joins it, so piecewise wiring
   *  does not leave short split stubs. */
  _joinGrownBranches(net) {
    const paths = this._explicitBranches(net);
    if (paths.length < 2) return;
    const styledSegments = this._styledSegments(net, paths);
    const anchors = [
      ...net.terminals.map((t) => this.getComponent(t.comp)?.terminalWorld(t.term)).filter(Boolean),
      ...(net.junctions || []),
      ...styledSegments.flatMap(({ a, b }) => [a, b]),
    ];
    const joined = joinBranchEnds(paths, anchors, net.allowDiagonal);
    if (samePolylineSet(paths, joined)) return;
    this._installRestyledBranches(net, joined, styledSegments);
    net.junctions = this._netJunctions(net, net.branches);
  }

  /** Split managed branches without letting segment-indexed styles follow the
   * new branch numbers.  A style belongs to its original geometric segment;
   * when that segment is cut, ordinary paint is copied to both pieces when
   * an arrowhead stays on the corresponding original endpoint. */
  _splitBranchesPreservingStyles(net, paths, splitPoints = []) {
    const sourceStyles = { ...(net.wireStyles || {}) };
    const same = (a, b) => a?.x === b?.x && a?.y === b?.y;
    const onSegment = (p, a, b) =>
      (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) &&
      p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
      p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y);
    const entries = [];
    for (const [branch, path] of paths.entries()) {
      const split = splitPoints
        .map((point) => ({ point, pieces: splitBranchAt(path, point, net.allowDiagonal) }))
        .find((candidate) => candidate.pieces);
      const pieces = split?.pieces || [clonePath(path, net.allowDiagonal)];
      const splitSegment = split
        ? path.findIndex((point, index) => index > 0 && onSegment(split.point, path[index - 1], point) &&
            !same(split.point, path[index - 1]) && !same(split.point, point))
        : -1;
      for (const points of pieces) {
        const styles = {};
        for (let segment = 1; segment < points.length; segment++) {
          const a = points[segment - 1];
          const b = points[segment];
          const sourceSegment = path.findIndex((point, index) => index > 0 &&
            onSegment(a, path[index - 1], point) && onSegment(b, path[index - 1], point));
          const source = sourceStyles[`${branch}:${sourceSegment}`];
          if (!source) continue;
          styles[segment] = splitSegment === sourceSegment
            ? styleOfPiece(source, { a: path[sourceSegment - 1], b: path[sourceSegment] }, a, b)
            : { ...source };
        }
        entries.push({ points, styles });
      }
    }
    net.wireStyles = Object.fromEntries(entries.flatMap((entry, branch) =>
      Object.entries(entry.styles).map(([segment, style]) => [`${branch}:${segment}`, style])));
    return entries.map((entry) => entry.points);
  }

  /** End the branches of a net at each of `points` that is on the middle of
   *  one, at a bend also. The wire, its styles, and its arrowheads stay as
   *  they are drawn. Returns whether a branch was split. */
  _splitBranchesAt(net, points) {
    let paths = this._explicitBranches(net);
    let changed = false;
    for (const point of points) {
      while (paths.some((path) => splitBranchAt(path, point, net.allowDiagonal))) {
        paths = this._splitBranchesPreservingStyles(net, paths, [point]);
        changed = true;
      }
      for (let branch = 0; branch < paths.length; branch++) {
        const path = paths[branch];
        const bend = path.findIndex((p, i) => i > 0 && i < path.length - 1 && samePoint(p, point));
        if (bend < 0) continue;
        paths = [...paths.slice(0, branch), path.slice(0, bend + 1), path.slice(bend), ...paths.slice(branch + 1)];
        net.wireStyles = Object.fromEntries(Object.entries(net.wireStyles || {}).map(([key, style]) => {
          const [b, s] = key.split(':').map(Number);
          if (b < branch || (b === branch && s <= bend)) return [key, style];
          return [b === branch ? `${b + 1}:${s - bend}` : `${b + 1}:${s}`, style];
        }));
        changed = true;
      }
    }
    if (!changed) return false;
    net.branches = paths.map((path) => clonePath(path, net.allowDiagonal));
    net.route = clonePath(net.branches[0], net.allowDiagonal);
    return true;
  }

  /**
   * Short the nets (managed or fixed) whose drawn wires pass through `point` (a crossing
   * or a wire end resting on another wire) into one physical net, with a
   * junction there. This is what placing a solder dot on a crossing means.
   *
   * Name choice: nets with only automatic names keep the first net's
   * identity; a single given name wins. With several given names and no
   * `options.name`, nothing changes and an error with
   * `code === 'net-name-choice'` and `names` is thrown so the caller can ask.
   * Returns the surviving net, or null when fewer than three wire arms meet at
   * the point (nothing to short, for example a dot on a plain straight wire).
   */
  shortNetsAt(point, options = {}) {
    const p = snapPoint(point.x, point.y);
    const onInterior = (a, b) => (b.x - a.x) * (p.y - a.y) === (b.y - a.y) * (p.x - a.x) &&
      p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) &&
      p.y >= Math.min(a.y, b.y) && p.y <= Math.max(a.y, b.y) && !samePoint(a, p) && !samePoint(b, p);
    // Arms meeting at p per net: a wire passing through adds two, a wire end
    // or a terminal adds one.
    const nets = [];
    let arms = 0;
    for (const net of this.nets.values()) {
      let netArms = 0;
      for (const path of this._explicitBranches(net)) {
        path.forEach((q, i) => { if (samePoint(q, p)) netArms += (i > 0 ? 1 : 0) + (i < path.length - 1 ? 1 : 0); });
        for (let i = 1; i < path.length; i++) if (onInterior(path[i - 1], path[i])) netArms += 2;
      }
      if (!netArms) continue;
      nets.push(net);
      arms += netArms;
    }
    if (!nets.length || arms < 3) return null;
    if (nets.length === 1 && this._netJunctions(nets[0], this._explicitBranches(nets[0])).some((q) => samePoint(q, p))) return nets[0];

    const names = this._namedNetNames(nets);
    let name = names[0] || '';
    if (options.name !== undefined) {
      name = canonicalNetName(options.name);
      if (names.length && !names.includes(name)) throw new Error(`"${options.name}" is not one of the shorted net names: ${names.join(', ')}`);
    } else if (names.length > 1) {
      const error = new Error(`choose a net name: ${names.join(', ')}`);
      error.code = 'net-name-choice';
      error.names = names;
      throw error;
    }
    this.invalidateRoutingCache();
    const before = netsOfPins(this);
    const primary = nets.find((net) => name && canonicalNetName(net.name) === name) || nets[0];
    const others = nets.filter((net) => net !== primary);
    const allowDiagonal = nets.some((net) => net.allowDiagonal);
    const junctions = nets.flatMap((net) => net.junctions);
    const uniquePoints = (points) => points.filter((q, index, all) => all.findIndex((other) => samePoint(other, q)) === index);
    const branches = [primary, ...others].flatMap((net) => this._explicitBranches(net));
    this._mergeNets(primary, others, null, { allowNameConflict: true });
    primary.name = name;
    primary.allowDiagonal = allowDiagonal;
    primary.branches = branches;
    this._splitBranchesAt(primary, [p]);
    primary.route = clonePath(primary.branches[0], allowDiagonal);
    primary.junctions = uniquePoints([...this._netJunctions(primary, primary.branches), ...junctions, p]);
    this._syncJoinedNet(primary, before);
    return primary;
  }

  /** Junction points of a net's branches, counting each terminal as an arm. */
  /** The MOS gates a net's wire runs straight through along the gate's own
   *  axis, with no other wire leaving them: a gate bus. */
  _gateBusPassThroughs(net) {
    const paths = net.branches?.length ? net.branches : net.route?.length >= 2 ? [net.route] : [];
    const out = [];
    for (const t of net.terminals) {
      const c = this.components.get(t.comp);
      if (t.term !== 'g' || !/^[np]mos/.test(c?.type || '')) continue;
      const def = c.terminalDefs.find((d) => d.name === 'g');
      const p = c.terminalWorld('g');
      const axis = this._pinDir(c, def, p.x, p.y);
      const arms = new Set();
      for (const path of paths) {
        for (let i = 1; i < path.length; i += 1) {
          const [a, b] = [path[i - 1], path[i]];
          const towards = (q) => `${Math.sign(q.x - p.x)},${Math.sign(q.y - p.y)}`;
          if (a.x === p.x && a.y === p.y) arms.add(towards(b));
          else if (b.x === p.x && b.y === p.y) arms.add(towards(a));
          else if (pointOnPath(p, [a, b])) { arms.add(towards(a)); arms.add(towards(b)); }
        }
      }
      const along = new Set([`${axis.x},${axis.y}`, `${-axis.x},${-axis.y}`]);
      if (arms.size === 2 && [...arms].every((arm) => along.has(arm))) out.push(p);
    }
    return out;
  }

  /** The source pins a bulk MOS's own bulk is wired straight to: followed
   *  from the bulk pin, its wire meets no junction (`stops`, point keys) or
   *  other pin before the source pin. A tee where the tie meets the
   *  source's wire away from the pin is a real junction and keeps its dot. */
  _bulkSourceTies(net, paths, stops) {
    // The bulk MOS parts with their bulk and source both on this net: only
    // they can tie. Without one, the wire graph is not needed.
    const pinsOf = new Map();
    for (const t of net.terminals) {
      if (!pinsOf.has(t.comp)) pinsOf.set(t.comp, new Set());
      pinsOf.get(t.comp).add(t.term);
    }
    const tied = [...pinsOf].filter(([ref, terms]) => terms.has('b') && terms.has('s') && /^[np]mosb$/.test(this.components.get(ref)?.type || ''));
    if (!tied.length) return [];
    const key = (p) => `${p.x},${p.y}`;
    const pins = new Set(net.terminals.map((t) => this.components.get(t.comp)?.terminalWorld(t.term)).filter(Boolean).map(key));
    // The wire as a graph of points, split wherever a pin or junction sits.
    const marks = [...pins, ...stops].map((k) => { const [x, y] = k.split(',').map(Number); return { x, y }; });
    const next = new Map();
    const link = (a, b) => {
      if (!next.has(key(a))) next.set(key(a), new Map());
      next.get(key(a)).set(key(b), b);
    };
    for (const path of paths) {
      for (let i = 1; i < path.length; i += 1) {
        const [a, b] = [path[i - 1], path[i]];
        const along = [a, ...marks.filter((m) => pointOnPath(m, [a, b]) && key(m) !== key(a) && key(m) !== key(b)), b]
          .sort((m, n) => Math.hypot(m.x - a.x, m.y - a.y) - Math.hypot(n.x - a.x, n.y - a.y));
        for (let j = 1; j < along.length; j += 1) {
          if (key(along[j - 1]) === key(along[j])) continue;
          link(along[j - 1], along[j]);
          link(along[j], along[j - 1]);
        }
      }
    }
    // From a pin along its one wire to the first point where anything else is.
    const follow = (start) => {
      let [previous, at] = [null, start];
      for (let guard = 0; guard < 10000; guard += 1) {
        const onward = [...(next.get(key(at))?.values() || [])].filter((p) => !previous || key(p) !== key(previous));
        if (at !== start && (stops.has(key(at)) || pins.has(key(at)) || onward.length !== 1)) return at;
        if (onward.length !== 1) return null;
        [previous, at] = [at, onward[0]];
      }
      return null;
    };
    const out = [];
    for (const [ref] of tied) {
      const c = this.components.get(ref);
      const source = c.terminalWorld('s');
      const tie = follow(c.terminalWorld('b'));
      if (!tie) continue;
      if (key(tie) === key(source)) out.push(tie);
    }
    return out;
  }

  _netJunctions(net, paths) {
    const terminals = net.terminals.map((t) => this.getComponent(t.comp)?.terminalWorld(t.term)).filter(Boolean);
    return junctionPoints(paths, terminals, net.allowDiagonal);
  }

  /**
   * A narrowly-scoped inference for the conventional two-device cross-coupled
   * pair.  The geometry test deliberately compares the complete component
   * transforms, rather than just their positions or terminal coordinates: a
   * same-orientation pair can have a superficially rectangular pin layout but
   * is not a mirrored pair.
   */
  _inferCrossCoupling(touched = null) {
    const nets = [...this.nets.values()];
    const candidates = [];
    const samePoint = (a, b) => a && b && a.x === b.x && a.y === b.y;
    const reflectedTransforms = (left, right) => {
      if (left.type !== right.type) return null;
      const la = left.bboxWorld();
      const rb = right.bboxWorld();
      if (la.w !== rb.w || la.h !== rb.h) return null;
      const axes = [];
      const transforms = [
        {
          axis: 'x',
          center: (la.x + la.w / 2 + rb.x + rb.w / 2) / 2,
          matchesBox: la.y === rb.y,
          reflect: (p, center) => ({ x: 2 * center - p.x, y: p.y }),
        },
        {
          axis: 'y',
          center: (la.y + la.h / 2 + rb.y + rb.h / 2) / 2,
          matchesBox: la.x === rb.x,
          reflect: (p, center) => ({ x: p.x, y: 2 * center - p.y }),
        },
      ];
      for (const candidate of transforms) {
        const { axis, center, reflect } = candidate;
        const boxMatches = axis === 'x'
          ? rb.x === 2 * center - la.x - la.w
          : rb.y === 2 * center - la.y - la.h;
        if (!candidate.matchesBox || !boxMatches) continue;
        // Three basis points make this an affine-transform comparison. It also
        // rejects point-symmetric or merely co-located, unmirrored transforms.
        let matches = true;
        for (const p of [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }]) {
          if (!samePoint(applyTransform(right.transform, p.x, p.y), reflect(applyTransform(left.transform, p.x, p.y), center))) {
            matches = false;
            break;
          }
        }
        if (!matches) continue;
        for (const t of left.terminalDefs) {
          if (!samePoint(right.terminalWorld(t.name), reflect(left.terminalWorld(t.name), center))) {
            matches = false;
            break;
          }
        }
        if (matches) axes.push({ axis, center });
      }
      return axes;
    };
    const candidateFor = (a, b) => {
      if (a.allowDiagonal || b.allowDiagonal) return null;
      if (a.terminals.length !== 2 || b.terminals.length !== 2) return null;
      if (a.junctions.length || b.junctions.length) return null;
      const refsA = a.terminals.map((t) => t.comp);
      const refsB = b.terminals.map((t) => t.comp);
      if (new Set(refsA).size !== 2 || new Set(refsB).size !== 2 ||
          refsA.some((ref) => !refsB.includes(ref))) return null;
      const left = this.components.get(refsA[0]);
      const right = this.components.get(refsA[1]);
      if (!left || !right) return null;
      const axes = reflectedTransforms(left, right);
      if (!axes || axes.length !== 1) return null;
      // The endpoint order is significant: balancedCrossCoupling preserves it
      // so each generated path remains anchored to its original net ends.
      const pairA = a.terminals.map((t) => this.components.get(t.comp).terminalWorld(t.term));
      const pairB = b.terminals.map((t) => this.components.get(t.comp).terminalWorld(t.term));
      let paths;
      try {
        paths = balancedCrossCoupling(pairA, pairB);
      } catch {
        return null;
      }
      // A protected diagonal possibly does not drill any component body. The pin map is
      // deliberately supplied as well: it keeps this safety check aligned with
      // the same outward-pin environment used by managed routing, but still
      // allowing a diagonal to leave a corner pin through its clear side.
      const env = this._netEnv();
      for (const path of paths) {
        for (let k = 1; k < path.length; k++) {
          if (env.rects.some((rect) => segThroughInterior(path[k - 1], path[k], rect))) return null;
        }
      }
      return { a, b, paths };
    };

    for (let i = 0; i < nets.length; i++) {
      for (let j = i + 1; j < nets.length; j++) {
        const candidate = candidateFor(nets[i], nets[j]);
        if (candidate) candidates.push(candidate);
      }
    }
    // A sibling net can make an otherwise plausible pair ambiguous. Do not
    // guess which two routes the author intended in that case.
    if (candidates.length !== 1 || (touched && !candidates.some(({ a, b }) => touched.has(a) || touched.has(b)))) return false;
    const { a, b, paths } = candidates[0];
    const entry = (net, path) => ({
      points: path,
      start: { ...net.terminals[0] },
      end: { ...net.terminals[1] },
    });
    this._installLiteralPaths(a, [entry(a, paths[0]).points]);
    this._installLiteralPaths(b, [entry(b, paths[1]).points]);
    return true;
  }

  /** The X that `net` completes: of a cross-coupled pair, or of the feedback
   *  of two gates. `before`: the net of each pin before the edit (netsOfPins).
   *  True when it changed the wires. */
  drawCrossings(net, before) {
    return this._inferCrossCoupling(new Set([net])) || !!crossNet(this, net, before);
  }

  /**
   * Commit one literal direct wire. `startRef` and `endRef` are terminal refs
   * (or `{x,y}` free points); `points` are intermediate points. Each point is
   * snapped and only consecutive duplicates are dropped. The path is installed
   * as managed geometry whose diagonal segments are protected; existing paths
   * of either joined net are kept as drawn.
   */
  wireDirectTo(startRef, endRef, points = []) {
    this.invalidateRoutingCache();
    const endpoint = (value) => {
      if (typeof value === 'string' || (value && value.comp && value.term)) {
        const term = this.resolveTerm(value);
        return { term, point: this.getComponent(term.comp).terminalWorld(term.term) };
      }
      if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) {
        return { term: null, point: snapPoint(value.x, value.y) };
      }
      throw new Error('direct wire endpoints must be terminal refs or points');
    };
    const start = endpoint(startRef);
    const end = endpoint(endRef);
    if (start.term && end.term && start.term.comp === end.term.comp && start.term.term === end.term.term) {
      throw new Error(`cannot connect a terminal to itself: ${startRef}`);
    }
    const netAt = (p) => {
      for (const candidate of this.nets.values()) {
        if (candidate.paths().some((path) => pointOnPath(p, path))) return candidate;
      }
      return null;
    };
    const sourceNet = start.term ? this.netOfTerminal(start.term) : netAt(start.point);
    const targetNet = end.term ? this.netOfTerminal(end.term) : netAt(end.point);
    const involved = [...new Set([sourceNet, targetNet].filter(Boolean))];
    this._mergeNameConflict(involved, { allowConflict: true });
    const net = sourceNet || targetNet || this._createNet();
    net.preserveEmpty = true;
    const entries = involved.flatMap((n) => this._pathEntries(n));
    const junctions = involved.flatMap((n) => n.junctions || []);

    // A free endpoint on existing geometry is a splice; record it as a
    // junction when preserving the existing path.
    const pathAt = (p, candidate) => candidate && this._explicitBranches(candidate)
      .some((path) => pointOnPath(p, path));
    for (const endpointInfo of [start, end]) {
      if (!endpointInfo.term && involved.some((candidate) => pathAt(endpointInfo.point, candidate))) {
        if (!junctions.some((p) => p.x === endpointInfo.point.x && p.y === endpointInfo.point.y)) {
          junctions.push({ ...endpointInfo.point });
        }
      }
    }

    if (involved.length > 1) this._mergeNets(net, involved.filter((other) => other !== net), null, { allowNameConflict: true });
    for (const endpointInfo of [start, end]) {
      const t = endpointInfo.term;
      if (t && !net.terminals.some((q) => q.comp === t.comp && q.term === t.term)) net.terminals.push({ ...t });
    }
    const direct = [start.point, ...(points || []), end.point].map((p) => snapPoint(p.x, p.y));
    this._installLiteralPaths(net, [...entries.map((entry) => entry.points), direct], junctions);
    this._syncReferenceMarkerNetName(net);
    this._syncInterfacePinLabels(net, { enforceName: true });
    this.syncJunctionSolders();
    return net;
  }

  /**
   * Wire a terminal to a grid point `meet` by routing a new orthogonal branch
   * and attaching it to the net `meet` belongs to (an existing terminal or an
   * existing wire). `points` are optional hand-drawn waypoints between the
   * terminal and `meet`. If `meet` lies in the interior of an existing branch,
   * that branch is split at `meet`. Terminal membership and cross-net merging
   * are handled here, and junction solder dots are recomputed from the geometry
   * (never placed by hand). Returns the resulting net. An X that the wire
   * completes (drawCrossings) is drawn too: not for a wire with waypoints,
   * unless `options.cross` says so.
   */
  wireTo(termRef, meet, points = [], options = null) {
    this.invalidateRoutingCache();
    const before = netsOfPins(this);
    if (!Array.isArray(points)) { options = points; points = []; }
    const allowDiagonal = diagonalRouteRequested(options);
    const term = this.resolveTerm(termRef);
    const srcPos = this.getComponent(term.comp).terminalWorld(term.term);
    const P = snapPoint(meet.x, meet.y);

    // Terminal targets have priority. An explicitly
    // selected wire target is otherwise authoritative and must be validated;
    // inferred interior targets reject ambiguous cross-net hits instead of
    // depending on Map iteration order.
    const identity = wireTargetIdentity(options);
    const targetNet = resolveWireTarget(this, P, identity);

    const srcNet = this.netOfTerminal(term);
    const preserveExistingGeometry = [srcNet, targetNet].some((net) =>
      net && this._explicitBranches(net).length > 0);
    if (srcNet && targetNet && srcNet !== targetNet) {
      this._mergeNameConflict([srcNet, targetNet], { allowConflict: true });
    }
    // Repeating an attachment that is already present is a no-op.  Besides
    // avoiding needless reducer work, this prevents the existing branch from
    // being treated as an obstacle and turning a harmless duplicate request
    // into an apparent routing failure.
    if (points.length === 0 && srcNet && srcNet === targetNet &&
        wirePointsConnected(srcNet, srcPos, P, this, identity?.pathIndex)) {
      if (!srcNet.terminals.some((entry) => entry.comp === term.comp && entry.term === term.term)) {
        srcNet.terminals.push({ comp: term.comp, term: term.term });
      }
      this._syncReferenceMarkerNetName(srcNet);
      this._syncInterfacePinLabels(srcNet, { enforceName: true });
      return srcNet;
    }

    const waypoints = points.map((p) => ({ x: snap(p.x), y: snap(p.y) }));

    // Compute an automatic branch before changing any net membership or
    // geometry.  `smartRoute` returns null when each candidate is unsafe;
    // falling back to [srcPos, P] can let that branch drill a body and can
    // also leave a partially merged net behind if the operation failed later.
    const mergingExisting = srcNet && targetNet && srcNet !== targetNet;
    let env = mergingExisting
      ? this._netEnv(new Set([srcNet.id, targetNet.id]))
      : this._routingEnv(srcNet?.id || null);
    let routed = allowDiagonal ? null : waypoints.length ? null : centredRoute(srcPos, P, env);
    if (!routed && targetNet && !mergingExisting && !waypoints.length && !allowDiagonal) {
      // Prefer a branch that clears each committed wire. If no safe corridor
      // exists, fall back to the target-net-excluded environment so the new
      // branch can still reach its requested attachment without rewriting the
      // existing net.
      env = this._netEnv(targetNet.id);
      routed = centredRoute(srcPos, P, env);
    }
    // Reciprocal MOS routes are the one intentional exception: their diagonal
    // geometry is promoted to protected cross-coupling below.  Do not make a
    // generic direct fallback available to managed wires.
    let direct = null;
    if (!waypoints.length && !routed && srcPos.x !== P.x && srcPos.y !== P.y) {
      for (const existing of this.nets.values()) {
        if (existing.terminals.length !== 2 || existing.junctions.length) continue;
        const pair = existing.terminals.map((t) => this.components.get(t.comp)?.terminalWorld(t.term));
        if (pair.some((p) => !p)) continue;
        let paths;
        try { paths = balancedCrossCoupling(pair, [srcPos, P]); } catch { continue; }
        const candidate = paths.find((path) => path.length === 2 && samePoint(path[0], srcPos) && samePoint(path[1], P));
        if (candidate && !env.rects.some((rect) =>
          segThroughInterior(candidate[0], candidate[1], rect) &&
          !gateBodyCrossingAllowed(candidate[0], candidate[1], rect, env))) {
          direct = candidate;
          break;
        }
      }
    }
    let newPath = allowDiagonal
      ? diagonalDraftPath(this, [srcPos, ...waypoints, P], env, options.literal) ??
        // The last leg can go along a wire of the net that it joins.
        (targetNet && !mergingExisting ? diagonalDraftPath(this, [srcPos, ...waypoints, P], this._netEnv(targetNet.id), options.literal) : null)
      : waypoints.length
      ? clonePath([srcPos, ...waypoints, P])
      : routed || direct;
    if (!newPath) {
      const crossed = crossPins(this, term, P);
      if (crossed) return crossed;
      // No usual shape is free: look for each other way.
      if (!allowDiagonal && !waypoints.length) newPath = pairRoute(srcPos, P, env);
      if (!newPath) throw new Error('there is no clear route for the wire. Move a part to make room.');
    }

    // With `freshJoin` (the editor's clicks and strokes), a pin wired to a
    // pin of a small net that is still the router's own drawing, by a leg
    // the router chose, lays the grown net out fresh: the drawing is then
    // the same whichever pin was wired first (a tail node is one centred
    // tee). Hand-shaped geometry is kept and the leg appended.
    const joined = [...new Set([srcNet, targetNet].filter(Boolean))];
    const grown = new Set([...joined.flatMap((n) => n.terminals.map((t) => `${t.comp}.${t.term}`)), `${term.comp}.${term.term}`]);
    let atPin = false;
    for (const c of this.components.values()) {
      for (const t of c.terminalDefs) {
        const p = c.terminalWorld(t.name);
        if (p.x === P.x && p.y === P.y) {
          grown.add(`${c.refdes}.${t.name}`);
          atPin = true;
        }
      }
    }
    const terminalCount = grown.size;
    const relay = options?.freshJoin === true && atPin && joined.length > 0 && !allowDiagonal && terminalCount >= 3 && terminalCount <= 5 &&
      this._legRouterMade(srcPos, P, waypoints, joined) && joined.every((n) => this._routerMade(n));

    // The router does not see the wires of these nets: its route can leave one and come back to it.
    if (!allowDiagonal && !waypoints.length && srcNet !== targetNet) {
      newPath = withoutLoop(newPath, srcNet ? this._explicitBranches(srcNet) : [], targetNet ? this._explicitBranches(targetNet) : []);
    }

    const topology = this._snapshotNetTopology();
    let net;
    if (srcNet && targetNet && srcNet !== targetNet) {
      net = srcNet;
      const mergedBranches = [...this._explicitBranches(net), ...this._explicitBranches(targetNet)];
      this._mergeNets(net, [targetNet], null, { allowNameConflict: true });
      net.branches = mergedBranches;
    } else {
      net = srcNet || targetNet || this._createNet();
    }
    net.preserveEmpty = true;
    net.allowDiagonal = net.allowDiagonal || (srcNet?.allowDiagonal === true) ||
      (targetNet?.allowDiagonal === true) || allowDiagonal;

    // The wired terminal and any terminal exactly at `meet` become members.
    // The target interior split below is the only permitted edit to old wire
    // geometry during this topology operation.
    if (!net.terminals.some((t) => t.comp === term.comp && t.term === term.term)) {
      net.terminals.push({ comp: term.comp, term: term.term });
    }
    for (const c of this.components.values()) {
      for (const t of c.terminalDefs) {
        const p = c.terminalWorld(t.name);
        if (p.x === P.x && p.y === P.y && !net.terminals.some((q) => q.comp === c.refdes && q.term === t.name)) {
          net.terminals.push({ comp: c.refdes, term: t.name });
        }
      }
    }

    // Existing paths are committed geometry. Adding a terminal appends only
    // the newly routed branch; only a `relay` join (above) lays it out fresh.

    // Split any branch whose interior contains the meet point, preserving
    // segment styles and keeping arrowheads on the original endpoints.
    const branches = this._splitBranchesPreservingStyles(net, this._explicitBranches(net), [P, newPath[0], newPath.at(-1)]);
    // Route the new branch from the terminal to the meet point.
    if (newPath) branches.push(clonePath(newPath, net.allowDiagonal));

    net.branches = branches;
    net.route = branches.length ? clonePath(branches[0], net.allowDiagonal) : null;
    net.junctions = this._netJunctions(net, branches);
    if (!preserveExistingGeometry) this._reduceNet(net);
    else this._joinGrownBranches(net);
    if (mergingExisting && !this._pathsConnectedToTerminals(net)) {
      this._restoreNetTopology(topology);
      throw new Error('there is no clear route for the wire. Move a part to make room.');
    }
    if (relay) this.rerouteNet(net, 'refresh');
    this._syncReferenceMarkerNetName(net);
    this._syncInterfacePinLabels(net, { enforceName: true });
    if (options?.cross ?? !points.length) this.drawCrossings(net, before);
    this.syncJunctionSolders();
    return net;
  }

  /** Whether a net's drawing is the router's own: plain orthogonal wire
   *  that a fresh layout of its pins draws (for two pins, also the editor's
   *  centred route between them, either way round). */
  _routerMade(net, without = [net.id]) {
    // An arrowhead goes with its pin to a new layout.
    const styled = Object.values(net.wireStyles).some((style) => Object.keys(style).some((key) => key !== 'arrowhead'));
    if (net.allowDiagonal || styled || net.terminals.length < 2) return false;
    const anchors = net.terminalWorlds().filter(Boolean);
    if (anchors.length !== net.terminals.length) return false;
    const drawn = unitEdges(net.paths());
    const env = this._netEnv(new Set(without));
    const candidates = anchors.length === 2 ? this._pairRoutes(...anchors, env).map((path) => [path]) : [steinerBranches(anchors, env)];
    return candidates.some((paths) => sameEdges(unitEdges(paths), drawn));
  }

  /** Each wire that the router or the editor's draft gives between two pins. */
  _pairRoutes(from, to, env) {
    return [pairRoute(from, to, env), smartRoute(from, to, env), smartRoute(from, to, { ...env, preferMidpoint: true }),
      smartRoute(to, from, { ...env, preferMidpoint: true }), wireAround(from, to, env), ...steinerBranches([from, to], env)].filter(Boolean);
  }

  /** Whether a leg from `from` to `to` through `waypoints` is the route the
   *  editor's draft suggests between them (no waypoints, or its centred route). */
  _legRouterMade(from, to, waypoints, nets) {
    if (!waypoints.length) return true;
    const env = { ...this._netEnv(new Set(nets.map((n) => n.id))), allowDiagonal: false };
    const route = pairRoute(from, to, env);
    return !!route && sameEdges(unitEdges([[from, ...waypoints, to]]), unitEdges([route]));
  }

  /**
   * Route a wire from a free grid point (or a point on an existing wire through
   * `netId`) to `meet`, splicing into the target net. `meet` and the origin
   * point can each touch a component terminal; those terminals are retained
   * as net members. `points` are optional hand-drawn waypoints between the
   * terminal and `meet`. Junction solder dots are derived from the resulting
   * geometry.
   */
  wirePointTo(point, meet, points = [], netId = null, options = null) {
    this.invalidateRoutingCache();
    const before = netsOfPins(this);
    if (!Array.isArray(points)) { options = points; points = []; }
    if (netId && typeof netId === 'object' && options == null) { options = netId; netId = null; }
    const allowDiagonal = diagonalRouteRequested(options);
    const P0 = snapPoint(point.x, point.y);
    const P = snapPoint(meet.x, meet.y);

    const identity = wireTargetIdentity(options);
    const targetNet = resolveWireTarget(this, P, identity);

    const originNet = netId ? this.nets.get(netId) : null;
    const preserveExistingGeometry = [originNet, targetNet].some((net) =>
      net && this._explicitBranches(net).length > 0);
    if (originNet && originNet === targetNet && !points.length &&
        wirePointsConnected(originNet, P0, P, this, identity?.pathIndex)) {
      this._syncReferenceMarkerNetName(originNet);
      this._syncInterfacePinLabels(originNet, { enforceName: true });
      return originNet;
    }
    if (P0.x === P.x && originNet && targetNet && originNet !== targetNet) {
      // Re-attaching a detached island at an existing terminal is a topology
      // operation, not a routing request. Preserve both drawn geometries and
      // only merge membership/junction state.
      const branches = [...this._explicitBranches(originNet), ...this._explicitBranches(targetNet)];
      const junctions = [...originNet.junctions, ...targetNet.junctions];
      this._mergeNameConflict([originNet, targetNet], { allowConflict: true });
      this._mergeNets(originNet, [targetNet], null, { allowNameConflict: true });
      originNet.allowDiagonal = originNet.allowDiagonal || targetNet.allowDiagonal;
      originNet.branches = branches;
      originNet.route = branches[0] ? clonePath(branches[0], originNet.allowDiagonal) : null;
      originNet.junctions = this._netJunctions(originNet, branches);
      for (const point of junctions) {
        if (!originNet.junctions.some((p) => p.x === point.x && p.y === point.y)) originNet.junctions.push({ ...point });
      }
      this._syncInterfacePinLabels(originNet, { enforceName: true });
      this.syncJunctionSolders();
      return originNet;
    }


    // Do not mutate the source/target nets until the automatic branch has a
    // valid route.  A straight fallback here can cross a component body.
    const waypoints = points.map((p) => ({ x: snap(p.x), y: snap(p.y) }));
    const newPath = allowDiagonal
      ? diagonalDraftPath(this, [P0, ...waypoints, P], this._routingEnv(new Set([originNet?.id, targetNet?.id].filter(Boolean))))
      : waypoints.length
      ? clonePath([P0, ...waypoints, P])
      : smartRoute(P0, P, this._routingEnv(new Set([originNet?.id, targetNet?.id].filter(Boolean))));
    if (!newPath) throw new Error('there is no clear route for the wire. Move a part to make room.');

    const net = originNet || targetNet || this._createNet();
    net.preserveEmpty = true;
    if (originNet && targetNet && originNet !== targetNet) {
      const mergedBranches = [...this._explicitBranches(net), ...this._explicitBranches(targetNet)];
      this._mergeNets(net, [targetNet], null, { allowNameConflict: true });
      net.branches = mergedBranches;
    }
    net.allowDiagonal = net.allowDiagonal || originNet?.allowDiagonal === true ||
      targetNet?.allowDiagonal === true || allowDiagonal;
    // A free-point draft can begin exactly on a component terminal (for
    // example, when an authored diagonal X is drawn first and output stubs
    // are connected afterward). Preserve that touched terminal just like the
    // target terminal at P; otherwise the wire is drawable but eval reports a
    // dangling pin.
    for (const endpoint of [P0, P]) {
      for (const c of this.components.values()) {
      for (const t of c.terminalDefs) {
          const p = c.terminalWorld(t.name);
          if (p.x === endpoint.x && p.y === endpoint.y &&
              !net.terminals.some((q) => q.comp === c.refdes && q.term === t.name)) {
            net.terminals.push({ comp: c.refdes, term: t.name });
          }
        }
      }
    }

    const branches = this._splitBranchesPreservingStyles(net, this._explicitBranches(net), [P0, P]);
    branches.push(clonePath(newPath, net.allowDiagonal));

    net.branches = branches;
    net.route = branches.length ? clonePath(branches[0], net.allowDiagonal) : null;
    net.junctions = this._netJunctions(net, branches);
    if (!preserveExistingGeometry) this._reduceNet(net);
    else this._joinGrownBranches(net);
    this._syncReferenceMarkerNetName(net);
    this._syncInterfacePinLabels(net, { enforceName: true });
    if (options?.cross ?? !points.length) this.drawCrossings(net, before);
    this.syncJunctionSolders();
    return net;
  }

  /** Delete one visual segment and update the owning net's topology. */
  deleteWireSegment(netId, branch, segment) {
    return this.deleteWireSegments(netId, [{ branch, segment }]);
  }

  /** Delete several visual segments immediately (shift-selected across branches
   *  and/or nets). Segments are cut from their branch polylines simultaneously,
   *  so indices never shift under one another; the affected nets are then split
   *  into the connected components of the remaining geometry. */
  deleteWireSegments(netId, segments) {
    this.invalidateRoutingCache();
    const net = this.nets.get(netId);
    if (!net) throw new Error(`unknown net "${netId}"`);
    const paths = net.paths();
    const byBranch = new Map();
    for (const { branch, segment } of segments) {
      const path = paths[branch];
      if (!path || segment <= 0 || segment >= path.length) continue;
      if (!byBranch.has(branch)) byBranch.set(branch, new Set());
      byBranch.get(branch).add(segment);
    }
    if (byBranch.size === 0) return net;
    const next = [];
    for (let bi = 0; bi < paths.length; bi++) {
      const path = paths[bi];
      const cuts = [...(byBranch.get(bi) || [])].sort((a, b) => a - b);
      if (!cuts.length) {
        next.push(clonePath(path, net.allowDiagonal));
        continue;
      }
      // Cutting segment `s` removes the span path[s-1]..path[s]: the pieces
      // between consecutive cuts stay connected as separate polylines.
      let prev = 0;
      for (const s of cuts) {
        const piece = normalizePath(path.slice(prev, s));
        if (piece.length > 1) next.push(piece);
        prev = s;
      }
      const last = normalizePath(path.slice(prev));
      if (last.length > 1) next.push(last);
    }
    if (next.length === 0) return this.removeNet(net);
    this._installRestyledBranches(net, next, this._styledSegments(net, paths));
    net.junctions = this._netJunctions(net, next);
    // Cut apart, the pieces are separate signals: the name stays with the
    // piece its label, port, or rail gives it to, and the rest are unnamed
    // (as a part spliced in leaves them). A name does not join them.
    this._keepSplitNameAtSource(this._splitDisconnectedNet(net));
    this.syncJunctionSolders();
    return net;
  }

  /** Splice a two-terminal part into one straight managed wire segment.
   *  Both terminals of `refdes` must lie on segment `segment` of `branch`; the
   *  span between them is cut, the remaining pieces become separate nets, and
   *  each terminal joins the piece ending at it. Returns the resulting nets. */
  spliceIntoSegment(refdes, netId, branch, segment) {
    this.invalidateRoutingCache();
    const comp = this.getComponent(refdes);
    const net = this.nets.get(netId);
    if (!net) throw new Error(`unknown net "${netId}"`);
    const series = seriesTerminalNames(comp.def);
    if (!series) throw new Error(`${refdes} does not have two series terminals`);
    const terminals = comp.worldTerminals().filter((t) => series.includes(t.name));
    if (terminals.some((t) => this.netOfTerminal({ comp: refdes, term: t.name }))) {
      throw new Error(`${refdes} is already connected`);
    }
    const paths = net.paths();
    const path = paths[branch];
    if (!path || segment <= 0 || segment >= path.length) throw new Error('unknown wire segment');
    const a = path[segment - 1];
    const b = path[segment];
    const along = (point) => Math.abs(point.x - a.x) + Math.abs(point.y - a.y);
    const onSegment = (point) => (a.x === b.x
      ? point.x === a.x && point.y >= Math.min(a.y, b.y) && point.y <= Math.max(a.y, b.y)
      : a.y === b.y && point.y === a.y && point.x >= Math.min(a.x, b.x) && point.x <= Math.max(a.x, b.x));
    if (!terminals.every(onSegment)) throw new Error(`${refdes} does not lie on that wire segment`);
    const [near, far] = [...terminals].sort((p, q) => along(p) - along(q));
    const next = [];
    for (let bi = 0; bi < paths.length; bi++) {
      if (bi !== branch) {
        next.push(clonePath(paths[bi], net.allowDiagonal));
        continue;
      }
      const head = normalizePath([...path.slice(0, segment), { x: near.x, y: near.y }]);
      const tail = normalizePath([{ x: far.x, y: far.y }, ...path.slice(segment)]);
      if (head.length > 1) next.push(head);
      if (tail.length > 1) next.push(tail);
    }
    if (next.length === 0) {
      this.removeNet(net);
    } else {
      this._installRestyledBranches(net, next, this._styledSegments(net, paths));
      net.junctions = this._netJunctions(net, next);
      this._keepSplitNameAtSource(this._splitDisconnectedNet(net));
    }
    // Each now-free terminal joins the wire piece that ends on it.
    this.reconnectCoincidentNets();
    this.connectCoincident(refdes);
    this.syncJunctionSolders();
    return terminals.map((t) => this.netOfTerminal({ comp: refdes, term: t.name })).filter(Boolean);
  }

  _redistributeNetLabels(source, candidates) {
    if (candidates.length > 1) {
      // A split removes the merge conflict; do not keep warning about names
      // that now belong to different physical nets.
      this.netNameWarnings = this.netNameWarnings.filter((warning) => warning.netId !== source.id);
    }
    for (const label of [...this.labels.values()]) {
      if (label.netId !== source.id) continue;
      const point = label.anchorWorld();
      // The piece its anchor is on, or else the one its box still touches.
      const onPath = candidates.filter((net) => net && this._netLabelAnchorOnPath(net, point));
      const matches = onPath.length ? onPath : candidates.filter((net) => net && this.netLabelFits(label, point, label.netSide, net));
      if (matches.length === 1) label.setNetId(matches[0].id);
      else if (matches.length === 0) this.removeLabel(label);
    }
  }

  /** The nearest point on `net`'s wire to `point` and the side of it the
   *  point is on. A point on the wire itself has no side of its own: it keeps
   *  `keepSide` (a label's current side) when that fits the segment, so a
   *  label carried along with its wire stays on the side it was put. */
  _nearestNetPathAttachment(net, point, keepSide = null) {
    let best = null;
    let bestDistance = Infinity;
    for (const path of net.paths()) {
      if (path.length < 2) continue;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1];
        const b = path[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length2 = dx * dx + dy * dy;
        const t = length2 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length2)) : 0;
        const projected = snapPoint(a.x + dx * t, a.y + dy * t);
        const candidate = pointOnPath(projected, [a, b]) ? projected :
          (Math.abs(point.x - a.x) + Math.abs(point.y - a.y) <= Math.abs(point.x - b.x) + Math.abs(point.y - b.y) ? a : b);
        const distance = Math.abs(point.x - candidate.x) + Math.abs(point.y - candidate.y);
        if (distance >= bestDistance) continue;
        const horizontal = Math.abs(dx) >= Math.abs(dy);
        const fits = horizontal ? keepSide === 'above' || keepSide === 'below' : keepSide === 'left' || keepSide === 'right';
        const side = distance === 0 && fits ? keepSide
          : horizontal ? (point.y <= candidate.y ? 'above' : 'below')
          : (point.x <= candidate.x ? 'left' : 'right');
        bestDistance = distance;
        best = { point: { ...candidate }, side };
      }
    }
    return best;
  }

  _repairNetLabels(net, labels = [...this.labels.values()].filter((label) => label.netId === net.id)) {
    if (!labels.length) return;
    const paths = net.paths().filter((path) => path.length >= 2);
    for (const label of labels) {
      const anchor = label.anchorWorld();
      if (paths.length && this.netLabelFits(label, anchor, label.netSide, net)) continue;
      const replacement = this._nearestNetPathAttachment(net, anchor, label.netSide);
      if (replacement) {
        label.anchor = replacement.point;
        label.netSide = replacement.side;
      } else this.removeLabel(label);
    }
  }

  /** Rebuild terminal membership after geometry deletion. A deleted wire is
   * allowed to split a net into the connected components of the remaining
   * geometry, each preserving its remaining branches. Returns the pieces,
   * the net itself first. */
  _splitDisconnectedNet(net) {
    // A pin or a wire end on the middle of a wire is on that wire.
    this._splitBranchesAt(net, [
      ...net.terminals.map((t) => this.components.get(t.comp)?.terminalWorld(t.term)).filter(Boolean),
      ...(net.branches || []).flatMap((path) => [path[0], path.at(-1)]),
    ]);
    const paths = net.branches && net.branches.length ? net.branches : [];
    if (!paths.length || !net.terminals.length) return [net];
    const terminals = net.terminals.map((t) => ({ ...t, point: this.components.get(t.comp)?.terminalWorld(t.term) }));
    // A terminal left with no wire at all is unconnected again, not a
    // one-terminal net of its own.
    const components = splitByComponent(paths, terminals.filter((t) => t.point))
      .filter((piece) => piece.paths.length);
    if (!components.length) {
      // Only wire no terminal reaches is left: each piece stays a bare wire island.
      const ends = paths.map((path, i) => ({ comp: '', term: String(i), point: path[0] }));
      components.push(...splitByComponent(paths, ends).map((piece) => ({ terminals: [], paths: piece.paths })));
    }
    if (components.length < 2 && components[0].terminals.length === net.terminals.length) {
      // Each piece of wire that no terminal reaches is an island: a bare net.
      const rest = paths.filter((path) => !components[0].paths.includes(path));
      if (!rest.length) return [net];
      const ends = rest.map((path, i) => ({ comp: '', term: String(i), point: path[0] }));
      components.push(...splitByComponent(rest, ends).map((piece) => ({ terminals: [], paths: piece.paths })));
    }
    // The net's terminals are regrouped, so a name clash from merging them is gone.
    this.netNameWarnings = this.netNameWarnings.filter((warning) => warning.netId !== net.id);
    const styledSegments = this._styledSegments(net, paths);
    const apply = (n, comp) => {
      n.terminals = comp.terminals.map(({ comp, term }) => ({ comp, term }));
      this._installRestyledBranches(n, comp.paths, styledSegments);
      n.junctions = this._netJunctions(n, comp.paths);
      // Wire that no pin reaches stays until it is deleted.
      if (!n.terminals.length) n.preserveEmpty = true;
    };
    apply(net, components[0]);
    const children = [net];
    for (let i = 1; i < components.length; i++) {
      const child = this._createNet(net.name);
      child.allowDiagonal = net.allowDiagonal;
      child.style = { ...net.style };
      child.drawOrder = net.drawOrder;
      apply(child, components[i]);
      children.push(child);
    }
    this._redistributeNetLabels(net, children);
    return children;
  }

  /**
   * A net cut in series (a part spliced into it, a segment deleted) is two signals now, not one
   * name in two places: the name stays with the pieces that give it -- an
   * interface port, a rail marker, a net label -- and the rest are unnamed.
   * With no such piece, the first (the original net) keeps it.
   */
  _keepSplitNameAtSource(pieces) {
    const named = pieces.filter((piece) => piece.name);
    if (named.length < 2) return;
    // What gives a piece its name: a port called that, a rail marker of that
    // rail (its own value, or the rail's global name), or a net label.
    const givesName = (piece) => piece.terminals.some(({ comp }) => {
      const component = this.components.get(comp);
      if (!component) return false;
      if (INTERFACE_PIN_TYPES.has(component.type)) return canonicalNetName(this.labelOf(component.refdes)?._text || component.refdes) === canonicalNetName(piece.name);
      if (!isReferenceMarker(component)) return false;
      const own = referenceMarkerName(component);
      return own ? own === canonicalNetName(piece.name) : isReferenceMarkerGlobalName(component.type, piece.name);
    }) || [...this.labels.values()].some((label) => label.netId === piece.id);
    const holders = named.filter(givesName);
    const keep = new Set(holders.length ? holders : [named[0]]);
    for (const piece of named) {
      if (keep.has(piece)) continue;
      piece.name = '';
      // A port of its own names it again.
      this._syncInterfacePinLabels(piece);
    }
  }

  /** Merge managed net pieces whose explicit wire endpoints now coincide.
   * Component moves can temporarily split a net; landing the pieces back on
   * the same grid endpoint restores the electrical junction without routing a
   * new branch. */
  reconnectCoincidentNets(netIds = null) {
    const allowed = netIds ? new Set(netIds) : null;
    let mergedCount = 0;
    const reducedCandidates = new Set();
    const landed = [];
    while (true) {
      const endpointNets = new Map();
      for (const net of this.nets.values()) {
        if (allowed && !allowed.has(net.id)) continue;
        for (const path of this._explicitBranches(net)) {
          if (path.length < 2) continue;
          for (const point of [path[0], path.at(-1)]) {
            const key = `${point.x},${point.y}`;
            if (!endpointNets.has(key)) endpointNets.set(key, []);
            endpointNets.get(key).push(net);
          }
        }
      }
      // A detached move can leave a wire endpoint floating without a terminal
      // in its net. Landing that terminal back on the endpoint restores the
      // endpoint membership before distinct net pieces are merged.
      const connected = this.netsByPin();
      for (const component of this.components.values()) {
        for (const terminal of component.worldTerminals()) {
          if (connected.has(`${component.refdes}.${terminal.name}`)) continue;
          const candidates = endpointNets.get(`${terminal.x},${terminal.y}`) || [];
          const target = candidates.find((net) => this.nets.get(net.id) === net);
          if (!target) continue;
          target.terminals.push(this.resolveTerm(`${component.refdes}.${terminal.name}`));
          landed.push([target, component]);
        }
      }
      for (const [net, component] of landed.splice(0)) this._nameDroppedOnNet(net, component);
      let merged = false;
      for (const candidates of endpointNets.values()) {
        const nets = [...new Set(candidates)].filter((net) => this.nets.get(net.id) === net);
        if (nets.length < 2) continue;
        const primary = nets[0];
        const sourcePaths = nets.map((net) => this._explicitBranches(net));
        const paths = sourcePaths.flat();
        const mergedWireStyles = {};
        let branchOffset = 0;
        for (let ni = 0; ni < nets.length; ni++) {
          const source = nets[ni];
          const sourceBranches = sourcePaths[ni];
          for (let branch = 0; branch < sourceBranches.length; branch++) {
            const segmentStyles = source.wireStyles || {};
            for (let segment = 1; segment < sourceBranches[branch].length; segment++) {
              const key = `${branchOffset + branch}:${segment}`;
              const sourceKey = `${branch}:${segment}`;
              mergedWireStyles[key] = { ...(segmentStyles[sourceKey] || source.style) };
            }
          }
          branchOffset += sourceBranches.length;
        }
        const junctions = nets.flatMap((net) => net.junctions);
        const endpointArms = new Map();
        for (const path of paths) {
          for (const point of [path[0], path.at(-1)]) {
            const key = `${point.x},${point.y}`;
            endpointArms.set(key, (endpointArms.get(key) || 0) + 1);
          }
        }
        for (const [key, arms] of endpointArms) {
          if (arms < 3) continue;
          const [x, y] = key.split(',').map(Number);
          junctions.push({ x, y });
        }
        primary.allowDiagonal = nets.some((net) => net.allowDiagonal);
        reducedCandidates.add(primary);
        this._mergeNets(primary, nets.slice(1), null, { allowNameConflict: true });
        primary.wireStyles = mergedWireStyles;
        primary.branches = paths.length
          ? paths.map((path) => clonePath(path, primary.allowDiagonal))
          : null;
        primary.route = primary.branches?.[0]
          ? clonePath(primary.branches[0], primary.allowDiagonal)
          : null;
        primary.junctions = [
          ...junctions,
          ...primary.junctions,
          ...this._netJunctions(primary, primary.branches || []),
        ].filter((point, index, all) =>
          all.findIndex((other) => other.x === point.x && other.y === point.y) === index);
        const port = primary.terminals.map(({ comp }) => this.components.get(comp)).find((component) => INTERFACE_PIN_TYPES.has(component?.type));
        if (port) this._nameDroppedOnNet(primary, port);
        mergedCount += nets.length - 1;
        merged = true;
        break;
      }
      if (!merged) break;
    }
    for (const candidate of reducedCandidates) {
      if (this.nets.get(candidate.id) !== candidate || candidate.terminals.length === 0) continue;
      const paths = this._explicitBranches(candidate);
      if (hasPositiveBranchOverlap(paths, candidate.allowDiagonal)) this._reduceNet(candidate);
    }
    this.syncJunctionSolders();
    return mergedCount;

  }

  /** Settle the names after a pin of `component` landed on the wire of `net`.
   *  A port that has its automatic name takes the name of the net. A port
   *  that has its own name gives it to the net. */
  _nameDroppedOnNet(net, component) {
    this._syncReferenceMarkerNetName(net);
    const prefix = component.def.refPrefix || component.type.toUpperCase();
    const automatic = INTERFACE_PIN_TYPES.has(component.type) && new RegExp(`^${prefix}\\d+$`).test(component.refdes);
    this._syncInterfacePinLabels(net, { enforceName: !(automatic && net.name) });
  }

  /**
   * Tee the unconnected pins of `refs` into the managed wire they rest on:
   * a pin dropped on the interior of one net's wire (a port on a rail, a gate
   * on a bias line) joins that net there, with a junction. Pins already on a
   * net never join another this way (that can short two nets from a drop),
   * and a point where two nets' wires meet is ambiguous and left alone. Wire
   * ends are reconnectCoincidentNets' business. Returns the pins joined.
   */
  teeTerminalsOntoWires(refs) {
    const joined = [];
    for (const refdes of refs) {
      const component = this.components.get(refdes);
      if (!component || component.type === 'solder') continue;
      for (const terminal of component.worldTerminals()) {
        const ref = { comp: refdes, term: terminal.name };
        if (this.netOfTerminal(ref)) continue;
        const point = { x: terminal.x, y: terminal.y };
        const hits = [...this.nets.values()].filter((net) => this._explicitBranches(net).some((path) => pointOnPath(point, path)));
        if (hits.length !== 1) continue;
        const [net] = hits;
        const paths = this._explicitBranches(net);
        const interior = paths.some((path) => pointOnPath(point, path)
          && !(path[0].x === point.x && path[0].y === point.y)
          && !(path.at(-1).x === point.x && path.at(-1).y === point.y));
        if (!interior) continue;
        this.invalidateRoutingCache();
        const pieces = this._splitBranchesPreservingStyles(net, paths, [point]);
        net.branches = pieces;
        net.route = pieces[0] ? clonePath(pieces[0], net.allowDiagonal) : null;
        if (!net.junctions.some((p) => p.x === point.x && p.y === point.y)) net.junctions.push(point);
        net.terminals.push(ref);
        this._nameDroppedOnNet(net, component);
        joined.push(ref);
      }
    }
    if (joined.length) this.syncJunctionSolders();
    return joined;
  }

  /**
   * Tee the free wire ends of `netIds` into the managed wire they rest on: a
   * moved or pasted wire whose open end lands on the middle of another net's
   * wire joins that net there, with a junction, as a drawn wire ending there
   * does. A free end is on no pin and on no other wire of its own net. A
   * point where two other nets' wires meet is ambiguous and left alone, and
   * so is a wire of `netIds` itself: the set lands as it was drawn. Ends
   * meeting ends are reconnectCoincidentNets' business. Returns the points
   * joined.
   */
  teeWireEndsOntoWires(netIds) {
    const carried = new Set(netIds);
    const pins = new Set();
    for (const component of this.components.values()) {
      for (const t of component.worldTerminals()) pins.add(`${t.x},${t.y}`);
    }
    const isEnd = (point, path) => path.length >= 2 && (samePoint(path[0], point) || samePoint(path.at(-1), point));
    // Each end is found against the drawing as it landed, before any joins.
    const ends = [];
    for (const id of carried) {
      const net = this.nets.get(id);
      if (!net) continue;
      const paths = this._explicitBranches(net);
      for (const [index, path] of paths.entries()) {
        if (path.length < 2) continue;
        for (const end of [path[0], path.at(-1)]) {
          if (pins.has(`${end.x},${end.y}`)) continue;
          if (net.junctions.some((p) => samePoint(p, end))) continue;
          if (paths.some((other, i) => i !== index && pointOnPath(end, other))) continue;
          const hits = [...this.nets.values()].filter((other) => other !== net
            && this._explicitBranches(other).some((p) => pointOnPath(end, p)));
          if (hits.length !== 1 || carried.has(hits[0].id)) continue;
          if (this._explicitBranches(hits[0]).some((p) => isEnd(end, p))) continue;
          if (!ends.some((p) => samePoint(p, end))) ends.push({ x: end.x, y: end.y });
        }
      }
    }
    for (const end of ends) {
      // The nets there now: an earlier join can have merged either.
      const nets = [...this.nets.values()];
      const target = nets.find((net) => this._explicitBranches(net).some((p) => pointOnPath(end, p) && !isEnd(end, p)));
      const source = nets.find((net) => this._explicitBranches(net).some((p) => isEnd(end, p)));
      if (!target || !source) continue;
      this.invalidateRoutingCache();
      const pieces = this._splitBranchesPreservingStyles(target, this._explicitBranches(target), [end]);
      target.branches = pieces;
      target.route = pieces[0] ? clonePath(pieces[0], target.allowDiagonal) : null;
      if (!target.junctions.some((p) => samePoint(p, end))) target.junctions.push({ ...end });
      // Both nets now end at the point: merging them there keeps the three
      // arms and their junction.
      if (source !== target) this.reconnectCoincidentNets([source.id, target.id]);
    }
    if (ends.length) this.syncJunctionSolders();
    return ends;
  }

  /** Add one terminal to an existing net. */
  connectTo(netId, ref) {
    this.invalidateRoutingCache();
    const net = this.nets.get(netId);
    if (!net) throw new Error(`unknown net "${netId}"`);
    const r = this.resolveTerm(ref);
    if (net.terminals.some((t) => t.comp === r.comp && t.term === r.term)) return net;
    const other = this.netOfTerminal(r);
    if (other) throw new Error(`${r.comp}.${r.term} is on net ${other.id}. Connect it to a pin of ${net.id} to join the two nets, or disconnect it first.`);
    const before = netsOfPins(this);
    net.terminals.push(r);
    this._syncReferenceMarkerNetName(net);
    this._syncInterfacePinLabels(net, { enforceName: true });
    this.drawCrossings(net, before);
    this.syncJunctionSolders();
    return net;
  }

  /** Remove a single terminal from its net. Empty nets are dropped (returns null). */
  disconnect(ref) {
    this.invalidateRoutingCache();
    const r = this.resolveTerm(ref);
    let removed = null;
    for (const net of [...this.nets.values()]) {
      const before = net.terminals.length;
      net.terminals = net.terminals.filter((t) => !(t.comp === r.comp && t.term === r.term));
      if (net.terminals.length === before) continue;
      if (net.terminals.length === 0 && (!net.preserveEmpty || !this._netHasGeometry(net))) {
        this.removeNet(net);
      }
      // Of several ports, one can stay: it names the net, as after a removal.
      else if (INTERFACE_PIN_TYPES.has(this.components.get(r.comp).type)) this._syncInterfacePinLabels(net, { enforceName: true });
      removed = net;
      break;
    }
    if (!removed) throw new Error(`terminal ${ref} is not connected to any net`);
    this.syncJunctionSolders();
    return removed;
  }

  removeNet(netOrId) {
    this.invalidateRoutingCache();
    const net = this._resolveNet(netOrId);
    this.nets.delete(net.id);
    this.netNameWarnings = this.netNameWarnings.filter((warning) => warning.netId !== net.id);
    for (const [id, label] of [...this.labels]) {
      if (label.netId === net.id) this.labels.delete(id);
    }
    this.syncJunctionSolders();
    return net;
  }

  _netHasGeometry(net) {
    return !!net && net.paths().some((path) => path && path.length >= 2);
  }

  /**
   * The routing algorithm places an ACTUAL `solder` component at each junction
   * where >=3 branches of a net meet (the shared point of the balanced path
   * layout). Idempotent: a point already carrying a solder (manual or prior) is
   * left alone. Auto-placed solders are tagged with value "junction" so a later
   * pass can drop the ones whose junction no longer exists (for example after moving
   * or deleting a device); manually placed dots (empty value) are preserved.
   * Returns the newly added solders.
   */
  syncJunctionSolders() {
    const labelsOf = new Map();
    for (const label of this.labels.values()) {
      if (!label.netId) continue;
      if (!labelsOf.has(label.netId)) labelsOf.set(label.netId, []);
      labelsOf.get(label.netId).push(label);
    }
    for (const net of this.nets.values()) {
      this._repairNetLabels(net, labelsOf.get(net.id) || []);
      // Diagonal permission is a property of the drawn segments, not a sticky
      // net-wide mode: joins or edits that leave no diagonal clear it.
      net.allowDiagonal = this._explicitBranches(net).some(pathHasDiagonal);
    }
    const at = (c) => `${c.transform.x},${c.transform.y}`;
    const solders = new Map();
    for (const c of this.components.values()) {
      if (c.type === 'solder') solders.set(at(c), c);
    }
    const junctions = new Map();
    const mark = (key, net) => {
      if (!junctions.has(key)) junctions.set(key, new Set());
      junctions.get(key).add(net.id);
    };
    for (const net of this.nets.values()) {
      const paths = net.branches && net.branches.length ? net.branches : net.terminals.length >= 3 ? steinerBranches(net.terminalWorlds(), this._netEnv(net.id)) : [];
      for (const p of this._netJunctions(net, paths)) mark(`${p.x},${p.y}`, net);
      // A terminal landing on the interior of an existing branch is also a
      // visible electrical junction, even when the net has only two terminals.
      for (const t of net.terminals) {
        const c = this.components.get(t.comp);
        if (!c) continue;
        const p = c.terminalWorld(t.term);
        for (const path of paths) for (let i = 1; i < path.length; i++) {
          const a = path[i - 1]; const b = path[i];
          // A terminal at the end of its only branch is not a junction. Only
          // terminals landing in the interior of another wire need a dot.
          if ((a.x === b.x && p.x === a.x && p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y)) ||
              (a.y === b.y && p.y === a.y && p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x))) mark(`${p.x},${p.y}`, net);
        }
      }
    }
    // A MOS gate bus drawn straight through the gates (the documented gate
    // crossing) joins each gate it passes without a tee: no dot there.
    for (const net of this.nets.values()) {
      for (const p of this._gateBusPassThroughs(net)) {
        const key = `${p.x},${p.y}`;
        junctions.get(key)?.delete(net.id);
        if (junctions.get(key)?.size === 0) junctions.delete(key);
      }
    }
    // A MOS bulk tied straight to its own source pin is part of the symbol,
    // as a body arrow is: no dot on that pin.
    for (const net of this.nets.values()) {
      const paths = net.branches?.length ? net.branches : net.route?.length >= 2 ? [net.route] : [];
      const stops = new Set([...junctions].filter(([, ids]) => ids.has(net.id)).map(([key]) => key));
      for (const p of this._bulkSourceTies(net, paths, stops)) {
        const key = `${p.x},${p.y}`;
        if (junctions.get(key)?.size !== 1) continue;
        junctions.delete(key);
      }
    }
    const added = [];
    for (const [key, netIds] of junctions) {
      if (this.suppressedJunctions.has(key)) continue;
      const existing = solders.get(key);
      if (existing) {
        if (existing.value === 'junction' || existing.value?.startsWith('junction:')) {
          existing.value = netIds.size === 1 ? 'junction' : `junction:${[...netIds].sort().join('|')}`;
        }
        continue;
      }
      const [x, y] = key.split(',').map(Number);
      added.push(this.addComponent('solder', { x, y, value: netIds.size === 1 ? 'junction' : `junction:${[...netIds].sort().join('|')}` }));
    }
    // Prune each dot that is not on a current same-net junction. This keeps
    // both auto and manually inserted solder annotations from floating.
    for (const [key, comp] of solders) {
      if (!junctions.has(key)) {
        this.components.delete(comp.refdes);
      }
    }
    this._syncSignalInputConnections();
    return added;
  }

  countTerminals() {
    let n = 0;
    for (const c of this.components.values()) n += c.terminalDefs.length;
    return n;
  }

  // ----- queries used by renderer / agent ----------------------------

  /** The drawing's visible extent: parts by their drawn symbols, wires, and
   * labels by their text rather than their grid-rounded boxes
   * (symbolInkRect, LabelInstance#inkRect). Used
   * to frame exports and fit the view, so a label at the edge adds no
   * empty cells. `labels` picks the labels that count (all by default). */
  inkBounds(margin = 0, { labels = null } = {}) {
    const rects = this.inkRects({ labels });
    if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const r = rectUnion(rects);
    return { x: r.x - margin, y: r.y - margin, w: r.w + 2 * margin, h: r.h + 2 * margin };
  }

  /** The drawing's ink piece by piece: each part's drawn symbol, each
   *  label's text, each wire segment. Their union is `inkBounds`; apart, they
   *  say where the drawing is empty (fitting the view lets the tool rail
   *  float over an empty corner). `labels` as for `inkBounds`. */
  inkRects({ labels = null } = {}) {
    const rects = [];
    for (const c of this.components.values()) rects.push(c.inkRectWorld());
    for (const label of this.labels.values()) if (!labels || labels(label)) rects.push(label.inkRect());
    const stacks = stackedBoxes(this);
    for (const net of this.nets.values()) {
      const paths = net.paths();
      for (const path of paths) {
        if (path.length === 1) rects.push(rectFromPoints(path));
        for (let i = 1; i < path.length; i++) rects.push(rectFromPoints([path[i - 1], path[i]]));
      }
      // A wire repeated behind stacked boxes (box-stack.js).
      for (const echo of wireEchoes(this, paths, stacks, net.fans)) rects.push(rectFromPoints(echo.points));
    }
    return rects;
  }

  /** Bounds of everything drawable (components + nets + labels), with margin. */
  bounds(margin = 0) {
    const rects = [];
    for (const c of this.components.values()) rects.push(c.bboxWorld());
    for (const label of this.labels.values()) rects.push(label.bbox());
    for (const net of this.nets.values()) {
      const pts = net.pathPoints();
      if (pts.length) rects.push(rectFromPoints(pts));
    }
    if (rects.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
    const r = rectUnion(rects);
    return { x: r.x - margin, y: r.y - margin, w: r.w + 2 * margin, h: r.h + 2 * margin };
  }

  // ----- serialization -------------------------------------------------

  toJSON() {
    return {
      version: 2,
      // Read by Mosfeteer before 0.7, which converts documents without them.
      sequentialVariantVersion: 2,
      opampPolarityVersion: 2,
      labelAlignVersion: 3,
      grid: GRID,
      components: [...this.components.values()].map((c) => c.toJSON()),
      nets: [...this.nets.values()].map((n) => n.toJSON()),
      labels: [...this.labels.values()].map((l) => l.toJSON()),
      netNameWarnings: this.netNameWarnings.map((warning) => ({
        netId: warning.netId,
        names: warning.names.slice(),
        message: warning.message,
      })),
      suppressedJunctions: [...this.suppressedJunctions],
      ...this._netHighlightsJSON(),
      ...(this.beats.length ? { beats: beatsToJSON(this) } : {}),
      ...(this.timing ? { timing: JSON.parse(JSON.stringify(this.timing)) } : {}),
      ...(this.tags.length ? { tags: [...this.tags] } : {}),
      ...(this.savedNames?.length ? { names: [...this.savedNames] } : {}),
      ...analysisValuesJSON(this.analysisValues),
      ...(this.notes ? { notes: this.notes } : {}),
      ...picturesJSON(this.notes, this.pictures),
      ...windowsJSON(this.windows),
      ...sketchJSON(this.sketch),
      ...(this.history ? { history: this.history } : {}),
    };
  }

  _netHighlightsJSON() {
    const live = this._liveNetGroups();
    const entries = [...this.netHighlights].filter(([key]) => live.has(key));
    return entries.length ? { netHighlights: Object.fromEntries(entries) } : {};
  }

  /** The circuit that `data` (a toJSON) describes. A load settles the drawing:
   *  it drops loops, joins the pins that touch, and names the nets. With
   *  `settled`, the drawing is exactly the one that toJSON read. */
  static fromJSON(data, { settled = false } = {}) {
    if (!data || ![1, 2].includes(data.version)) throw new Error('unsupported state version');
    const circuit = new Circuit();
    circuit.suppressedJunctions = new Set(data.suppressedJunctions || []);
    circuit.beats = beatsFromJSON(data.beats);
    circuit.timing = normalizeTimingSpec(data.timing);
    circuit.tags = normalizeTags(data.tags);
    circuit.savedNames = normalizeSavedNames(data.names);
    circuit.analysisValues = normalizeAnalysisValues(data.analysisValues);
    circuit.windows = normalizeWindows(data.windows);
    circuit.sketch = normalizeSketch(data.sketch);
    circuit.notes = normalizeNotes(data.notes);
    circuit.pictures = normalizePictures(data.pictures);
    circuit.history = normalizeHistory(data.history);
    for (const [key, color] of Object.entries(data.netHighlights || {})) {
      if (NET_HIGHLIGHT_COLORS.includes(color)) circuit.netHighlights.set(key, color);
    }
    circuit._loading = true;
    for (const c of data.components) {
      // A dither source drawn as a sine (`sine a_r f_r`) is a tone source. The
      // word alone is the name of the dither's amplitude.
      const sineDither = c.type === 'dither' && /^\s*(sine|sin|tone)\s+\S/i.test(String(c.value ?? ''));
      // The multiplexer was `mux2` before it took an input count.
      circuit.addComponent(sineDither ? 'tone' : c.type === 'mux2' ? 'mux' : c.type, {
        refdes: c.refdes,
        value: sineDither ? String(c.value).trim().replace(/^(sine|sin|tone)\s*/i, '') : c.value,
        x: c.transform.x,
        y: c.transform.y,
        rotation: c.transform.rotation,
        mirrorX: c.transform.mirrorX,
        mirrorY: c.transform.mirrorY,
        blockSize: c.blockSize,
        blockTerminals: c.blockTerminals,
        inputs: c.inputs,
        negativeInputs: c.negativeInputs,
        joinBar: c.joinBar,
        link: c.link,
        size: c.size,
        valueLabel: c.valueLabel,
        waveform: c.waveform,
        style: c.style,
        analysis: c.analysis,
        drawOrder: c.drawOrder,
        drawingOnly: c.drawingOnly,
        figure: c.figure,
        noLabel: true,
      });
    }
    let maxNetId = 0;
    for (const n of data.nets) {
      const net = new Net(circuit, {
        name: n.name,
        style: n.style,
        analysis: n.analysis,
        drawOrder: n.drawOrder,
        wireStyles: n.wireStyles,
        busCount: n.busCount,
        busSlashHidden: n.busSlashHidden,
        fans: n.fans,
        allowDiagonal: n.allowDiagonal === true,
        preserveEmpty: !!n.preserveEmpty || !n.terminals?.length,
      });
      net.id = n.id;
      for (const t of n.terminals) {
        net.terminals.push({ ...t });
      }
      const drawnPath = (path) => (settled ? path.map((p) => ({ ...p })) : clonePath(path, net.allowDiagonal));
      net.route = n.route ? drawnPath(n.route) : null;
      if (Array.isArray(n.junctions)) net.junctions = n.junctions.map((p) => ({ x: p.x, y: p.y }));
      if (Array.isArray(n.branches)) net.branches = n.branches.map(drawnPath);
      circuit.nets.set(net.id, net);
      const num = parseInt(String(n.id).replace(/\D/g, ''), 10) || 0;
      if (num > maxNetId) maxNetId = num;
    }
    // Keep the id counter ahead of each loaded net so new nets never collide
    // with (and silently overwrite) a loaded one.
    circuit._netId = maxNetId;
    circuit.netNameWarnings = (data.netNameWarnings || [])
      .filter((warning) => circuit.nets.has(warning.netId) && Array.isArray(warning.names) && warning.names.length > 1)
      .map((warning) => ({
        netId: warning.netId,
        names: [...new Set(warning.names.filter(Boolean))],
        message: warning.message || `merged nets with names ${warning.names.join(', ')}`,
      }))
      .filter((warning) => warning.names.length > 1);
    // A secondary name on a separate current net is a stale warning from a
    // merge that was later split.
    if (!settled) circuit.netNameWarnings = circuit.netNameWarnings.filter((warning) => !warning.names.slice(1).some((name) =>
      [...circuit.nets].some(([id, net]) => id !== warning.netId && canonicalNetName(net.name) === canonicalNetName(name))));
    const loadedLabelIds = new Set();
    for (const l of data.labels || []) {
      if (l.id && loadedLabelIds.has(l.id)) throw new Error(`label id "${l.id}" already in use`);
      if (l.id) loadedLabelIds.add(l.id);
      if (l.netId && !circuit.nets.has(l.netId)) {
        continue;
      }
      let label;
      try {
        label = circuit.addLabel({
          id: l.id,
          kind: l.kind,
          text: l.text,
          align: l.align,
          owner: l.owner || null,
          role: l.role || null,
          signalTerminal: l.signalTerminal || null,
          selectable: l.selectable,
          referenceLocal: l.referenceLocal,
          parent: l.parent || null,
          netId: l.netId || null,
          math: !!l.math,
          tabular: l.tabular === true,
          mathBox: l.mathBox,
          netSide: l.netSide,
          offset: l.offset || null,
          x: l.anchor ? l.anchor.x : 0,
          y: l.anchor ? l.anchor.y : 0,
          end: l.end || null,
          points: l.points || null,
          curve: l.curve === true,
          bent: l.bent === true,
          textAnchor: l.textAnchor || null,
          plot: l.plot || null,
          image: l.image || null,
          table: l.table || null,
          stack: l.stack || null,
          shape: l.shape || null,
          timing: l.timing || null,
          figure: l.figure || null,
          columns: l.columns || null,
          style: l.style || null,
          drawOrder: l.drawOrder,
        });
      } catch (err) {
        continue;
      }
      if (label.owner && !circuit.components.has(label.owner)) circuit.labels.delete(label.id);
      if (!settled && label.netId && !circuit._netLabelAnchorOnPath(label.netId, label.anchorWorld()) && !circuit.netLabelFits(label)) circuit.labels.delete(label.id);
    }
    if (settled) {
      circuit._loading = false;
      return circuit;
    }
    for (const component of circuit.components.values()) {
      circuit._syncSignalInputLabels(component);
      circuit._syncSizeLabel(component);
      circuit._syncValueLabel(component);
      circuit._syncTransferFunctionLabel(component);
    }
    // A switch's value is its phase. Its label shows the phase.
    for (const component of circuit.components.values()) {
      if (switchState(component) && component.value) circuit._syncSwitchLabel(component.refdes, component.value);
    }
    // Restore direct pin contacts that are not represented by wire geometry.
    if (!data.topologyOnly) circuit.connectCoincident();
    for (const net of circuit.nets.values()) {
      // An older document's unnamed marker named its net VSS, VDD, or VCM;
      // the rails are spelled V_{SS}, V_{DD}, V_{CM} now.
      const rail = circuit.unnamedReferenceInfo(net);
      if (rail && net.name !== rail.globalName && railNameKey(net.name) === rail.globalName) net.name = rail.globalName;
      circuit._syncReferenceMarkerNetName(net);
      circuit._syncAnalysisAttributes(net);
      circuit._syncInterfacePinLabels(net, { enforceName: !net.name, preserveSource: true });
    }
    // Each junction is a real vertex: drop duplicate branches, and reduce each
    // net to a minimal connected structure (no parallel wires, no loops).
    for (const net of circuit.nets.values()) circuit._reduceNet(net);
    circuit.syncJunctionSolders();
    circuit._loading = false;
    return circuit;
  }
}

// What of a part or a net no analysis reads: where and how it is drawn.
const DRAWN_COMPONENT_KEYS = new Set(['transform', 'style', 'drawOrder', 'behindWires', 'link', 'figure']);
const DRAWN_NET_KEYS = new Set(['style', 'drawOrder', 'wireStyles', 'preserveEmpty', 'allowDiagonal', 'route', 'junctions', 'branches', 'bitcount', 'busslash', 'fan']);

/**
 * What the analyses read of the circuit, as one string: its parts (not the
 * drawing-only ones) and nets without their geometry. Two drawings with the
 * same signature give the same equations, so an edit that leaves it (a
 * label, a table, a move, a drawing-only part) leaves an analysis current.
 */
export function analysisSignature(circuit) {
  const data = analyzedCircuit(circuit).toJSON();
  const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.has(key)));
  const components = data.components.map((component) => without(component, DRAWN_COMPONENT_KEYS))
    .sort((a, b) => (a.refdes < b.refdes ? -1 : a.refdes > b.refdes ? 1 : 0));
  const nets = data.nets.map((net) => ({
    ...without(net, DRAWN_NET_KEYS),
    terminals: net.terminals.map((terminal) => `${terminal.comp}.${terminal.term}`).sort(),
  })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify({ components, nets });
}

/**
 * The circuit each analysis reads: this one, or, when it has drawing-only
 * parts, a copy without them and without the wires and labels that only
 * they had. Physical net ids and refdes are kept, so a report still names
 * the drawing's own nets and parts.
 */
export function analyzedCircuit(circuit) {
  const skipped = new Set();
  for (const component of circuit.components.values()) if (component.drawingOnly) skipped.add(component.refdes);
  if (!skipped.size) return circuit;
  const data = circuit.toJSON();
  const nets = data.nets
    .map((net) => ({ ...net, terminals: net.terminals.filter((terminal) => !skipped.has(terminal.comp)) }))
    .filter((net, index) => net.terminals.length || !data.nets[index].terminals.length);
  const kept = new Set(nets.map((net) => net.id));
  return Circuit.fromJSON({
    ...data,
    components: data.components.filter((component) => !skipped.has(component.refdes)),
    nets,
    labels: data.labels.filter((label) => !skipped.has(label.owner) && (!label.netId || kept.has(label.netId))),
  });
}
