/**
 * Copy and paste: the copied set, the copy ghost that follows the pointer
 * (and its mirrored twin), pasting, and the system clipboard exchange that
 * carries objects between editor windows. Which objects a copy takes is
 * core/selection.js; the clipboard format is core/object-clipboard.js.
 */

import { noteTip } from './onboarding.js';
import { INTERFACE_PIN_TYPES, MAX_IMAGE_DATA, canonicalNetName, isShapeKind, normalizeComponentRefdes, segmentStyles, transformWorldPoints } from '../core/model.js';
import { GRID, snap } from '../core/grid.js';
import { newFigureId } from '../core/figures.js';
import { addTable } from '../core/math-figure.js';
import { pastedTable } from '../core/notes.js';
import { formatNotesTable } from '../core/tabular.js';
import { keepTableCorner } from './table-editing.js';
import { resolveCopySelection } from '../core/selection.js';
import { encodeObjectClipboard, decodeObjectClipboard } from '../core/object-clipboard.js';
import { copyableLabelPayload, wireKeyOf } from './selection.js';
import { logLine, noteActionPrevented } from './status-bar-ui.js';
import { selectedStyleSource, pasteStyle } from './style-controls.js';
import { beginNetLabelPaste } from './annotation-tools.js';
import { editor } from './editor-state.js';
import { reloadedCircuit, applyJson, commit, keyToWire, markModelChanged, recordHistoryEntry, render, selectedComps, selectedLabel, selectedLabels, setLabelSelection, setSelection, setSymmetry, snapshot, spliceIfOnWire, syncSelectedWire, syncSymmetryOperation, transformMixedSelection, validateSelectedWires } from './main.js';
import { joinBranchEnds, junctionPoints } from '../core/wiring.js';
import { captureNetGeometry, captureRouteGeometry, translateNetGeometry } from './net-geometry.js';

export function copySelectionSource() {
  const wireKeys = new Set(editor.selectedWires);
  if (editor.selectedWire) wireKeys.add(wireKeyOf(editor.selectedWire));
  return {
    refs: editor.multi, labels: selectedLabels(), netIds: editor.selectedNets, wireKeys,
  };
}

function mirroredCopyGhostOperation(operation) {
  if (operation === 'rotate') return 'rotateCCW';
  if (operation === 'rotateCCW') return 'rotate';
  return operation;
}

/** Keep the secondary copy as the exact symmetric image of a transformed
 * primary copy. Keyboard transforms do not pass through moveCopyGhost(), so
 * the mirror must be transformed in the same event instead of waiting for a
 * later pointer move to rebuild it. */
function refreshCopyGhostMirror({ operation = null, pivot = null, translation = null } = {}) {
  const ghost = editor.drag?.ghost;
  const mirror = ghost?.mirror;
  if (!ghost || !mirror || !editor.symmetry?.operation) return true;
  if (translation) {
    const dx = editor.symmetry.operation === 'mirrorX' ? -translation.dx : translation.dx;
    const dy = editor.symmetry.operation === 'mirrorY' ? -translation.dy : translation.dy;
    translateCopyGhost(mirror, dx, dy);
  } else if (operation && pivot) {
    const mirrorPivot = transformWorldPoints([pivot], editor.symmetry.pin, editor.symmetry.operation)[0];
    restoreCopyGhostSelection(mirror);
    const changed = transformMixedSelection(mirroredCopyGhostOperation(operation), {
      recordHistory: false,
      center: mirrorPivot,
    });
    restoreCopyGhostSelection(ghost);
    if (!changed) return false;
  }
  mirror.baseGeometry = captureCopyGhostGeometry(mirror);
  return true;
}

export function refreshCopyGhostBase(transform = {}) {
  if (editor.drag?.mode === 'copyghost' && editor.drag.ghost) {
    refreshCopyGhostMirror(transform);
    editor.drag.ghost.baseSnapshot = snapshot();
    editor.drag.ghost.baseGeometry = captureCopyGhostGeometry(editor.drag.ghost);
    // The base snapshot now already contains the ghost at the current cursor.
    // Reset the translation origin so the next mousemove applies only its
    // incremental delta instead of translating from the old copy start.
    editor.drag.startWorld = { x: snap(editor.cursor.x), y: snap(editor.cursor.y) };
    editor.drag.ghost.startWorld = { ...editor.drag.startWorld };
  }
}

function captureCopyGhostGeometry(ghost) {
  const comps = new Map();
  for (const ref of ghost.refs) {
    const comp = editor.circuit.components.get(ref);
    if (comp) comps.set(ref, { x: comp.transform.x, y: comp.transform.y });
  }
  const labels = new Map();
  for (const id of ghost.labels) {
    const label = editor.circuit.labels.get(id);
    if (!label || label.owner) continue;
    labels.set(id, {
      anchor: { ...label.anchor },
      end: label.end ? { ...label.end } : null,
      points: label.points ? label.points.map((point) => ({ ...point })) : null,
      textAnchor: label.textAnchor ? { ...label.textAnchor } : null,
    });
  }
  const nets = new Map();
  for (const id of ghost.netIds) {
    const net = editor.circuit.nets.get(id);
    if (net) nets.set(id, captureNetGeometry(net));
  }
  return { comps, labels, nets };
}

function restoreCopyGhostGeometry(ghost) {
  for (const [ref, origin] of ghost.baseGeometry?.comps || []) {
    const comp = editor.circuit.components.get(ref);
    if (comp) {
      comp.transform.x = origin.x;
      comp.transform.y = origin.y;
    }
  }
  for (const [id, origin] of ghost.baseGeometry?.labels || []) {
    const label = editor.circuit.labels.get(id);
    if (!label || label.owner) continue;
    label.anchor = { ...origin.anchor };
    if (origin.end) label.end = { ...origin.end };
    if (origin.points) label.points = origin.points.map((point) => ({ ...point }));
    if (origin.textAnchor) label.textAnchor = { ...origin.textAnchor };
  }
  for (const [id, origin] of ghost.baseGeometry?.nets || []) {
    const net = editor.circuit.nets.get(id);
    if (net) translateNetGeometry(net, origin, 0, 0);
  }
  editor.circuit.invalidateRoutingCache();
}

/** How a net's wires look, for its copy: the net's own style, and each segment
 *  with a style of its own by its two ends. A copied piece has other branches,
 *  so the ends tell which segments these are. */
function copiedWireLook(net) {
  const styledRuns = net.circuit._styledSegments(net, net.paths()).map(({ a, b, style }) => ({ from: a, to: b, style }));
  return { style: { ...net.style }, ...(styledRuns.length ? { styledRuns } : {}) };
}

/** Give a pasted net's segments the styles of the copied ones, moved by (dx, dy). */
function pasteStyledRuns(net, copied, dx, dy) {
  const moved = (p) => ({ x: p.x + dx, y: p.y + dy });
  const runs = (copied.styledRuns || []).map(({ from, to, style }) => ({ a: moved(from), b: moved(to), style }));
  if (runs.length) net.wireStyles = segmentStyles(net.paths(), runs);
}

/** `alone`: the parts without the nets they hold whole (a transistor's
 *  gate-drain wire) -- what the copy tool picks with a click. */
export function copySelection({ quiet = false, alone = false } = {}) {
  const parts = resolveCopySelection(editor.circuit, copySelectionSource());
  if (alone) {
    parts.nets = [];
    parts.fragments = [];
  }
  const { comps, freeLabels } = parts;
  if (!comps.length && !freeLabels.length && !parts.nets.length && !parts.fragments.length) {
    if (!parts.netLabels.length) {
      logLine('nothing selected to copy');
      return false;
    }
    // A net label on its own carries its net's name, which a paste attaches
    // to another wire. With several, the primary one's.
    const source = parts.netLabels.find((label) => label === selectedLabel()) || parts.netLabels[0];
    editor.clipboard = {
      comps: [], labels: [], nets: [], fragments: [],
      anchor: { ...source.anchorWorld() },
      netLabel: { text: source.text },
      style: null,
    };
    if (!quiet) logLine(`Copied the net label "${source.text}". Paste it on a wire to give that name to the net.`);
    return true;
  }
  if (parts.netLabels.length && !quiet) {
    logLine(`Did not copy ${parts.netLabels.length} net label${parts.netLabels.length === 1 ? '' : 's'}, because ${parts.netLabels.length === 1 ? 'its wire is' : 'their wires are'} not in the selection.`);
  }
  const netLabelPayload = (label) => ({
    netId: label.netId,
    text: label.text,
    align: label.align,
    netSide: label.netSide,
    x: label.anchorWorld().x,
    y: label.anchorWorld().y,
  });
  const nets = parts.nets.map((net) => ({
    id: net.id,
    name: net.name,
    // A net drawn with diagonal legs keeps them: without the flag its copy
    // can read them as broken orthogonal wire.
    allowDiagonal: net.allowDiagonal,
    drawOrder: net.drawOrder,
    ...copiedWireLook(net),
    ...(net.busCount ? { busCount: true } : {}),
    ...(net.busSlashHidden ? { busSlashHidden: true } : {}),
    terminals: net.terminals.map((t) => ({ comp: t.comp, term: t.term })),
    ...captureRouteGeometry(net),
    netLabels: editor.circuit.netLabels(net).map(netLabelPayload),
  }));
  const fragments = parts.fragments.map(({ net, paths, junctions, netLabels = [] }) => ({
    name: net.name, allowDiagonal: net.allowDiagonal, ...copiedWireLook(net),
    drawOrder: net.drawOrder, paths, junctions, netLabels: netLabels.map(netLabelPayload),
  }));
  // Grid-snapped anchor = bbox center of the selection, so paste re-centers it
  // at the cursor without drifting off the grid.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const addRect = (r) => {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  };
  for (const c of comps) addRect(c.bboxWorld());
  for (const l of freeLabels) addRect(l.bbox());
  for (const net of [...nets, ...fragments]) {
    const paths = net.paths || (net.path ? [net.path] : (net.branches || (net.route ? [net.route] : [])));
    for (const path of paths) for (const p of path) addRect({ x: p.x, y: p.y, w: 0, h: 0 });
  }
  if (!Number.isFinite(x0)) x0 = y0 = x1 = y1 = 0;
  const anchor = { x: snap((x0 + x1) / 2), y: snap((y0 + y1) / 2) };
  const styleSource = selectedStyleSource();
  editor.clipboard = {
    comps: comps.map((c) => ({
      origRef: c.refdes,
      type: c.type,
      x: c.transform.x,
      y: c.transform.y,
      rotation: c.transform.rotation,
      mirrorX: c.transform.mirrorX,
      mirrorY: c.transform.mirrorY,
      negativeInputs: c.negativeInputs ? [...c.negativeInputs] : [],
      joinBar: !!c.joinBar,
      ...(c.link ? { link: c.link } : {}),
      ...(c.size ? { size: { ...c.size } } : {}),
      // A block's (or a chopper's) own size and a block's perimeter terminals: without them it pastes
      // at the default size, and its wires end on terminals it lacks.
      ...(c.type === 'block' ? { blockSize: { ...c.blockSize }, blockTerminals: c.blockTerminals.map((t) => ({ ...t })) } : {}),
      ...(c.type === 'chopper' ? { blockSize: { ...c.blockSize } } : {}),
      ...(c.type === 'mux' ? { inputs: c.muxInputs } : {}),
      ...(c.waveform ? { waveform: c.waveform } : {}),
      ...(c.drawingOnly ? { drawingOnly: true } : {}),
      // How the small-signal analysis treats the device, but not its role as
      // the input or the output: a design has one of each.
      analysis: { ...c.analysis, role: null },
      style: { ...(c.style || {}) },
      // The value: a resistance, a switch's phase.
      value: c.value,
      ...(c.valueLabel ? { valueLabel: c.valueLabel } : {}),
    })),
    labels: freeLabels.map(copyableLabelPayload),
    nets,
    fragments,
    anchor,
    style: styleSource?.style || null,
  };

  if (!quiet) {
    const counts = [[comps.length, 'component'], [freeLabels.length, 'label'], [nets.length, 'net'], [fragments.length, 'separate wire']];
    logLine(`Copied ${counts.filter(([n]) => n).map(([n, what]) => `${n} ${what}${n === 1 ? '' : 's'}`).join(', ')}.`);
  }
  return true;
}

function copyGhostSelection() {
  return {
    refs: selectedComps().map((c) => c.refdes),
    labels: selectedLabels().map((l) => l.id),
    netIds: [...new Set([...editor.circuit.nets.keys()])],
    wireKeys: [...editor.selectedWires],
  };
}

function restoreCopyGhostSelection(ghost) {
  setSelection(ghost.refs, ghost.refs[0], true);
  setLabelSelection(ghost.labels, ghost.labels[0], true);
  editor.selectedNets = new Set(ghost.netIds.filter((id) => editor.circuit.nets.has(id)));
  editor.selectedWires = new Set(ghost.wireKeys);
  editor.selectedWire = editor.selectedWires.size ? keyToWire(editor.selectedWires.values().next().value) : null;
  validateSelectedWires();
}

function translateCopyGhost(ghost, dx, dy) {
  for (const ref of ghost.refs) {
    const comp = editor.circuit.components.get(ref);
    if (comp) {
      comp.transform.x += dx;
      comp.transform.y += dy;
    }
  }
  for (const id of ghost.labels) {
    const label = editor.circuit.labels.get(id);
    if (!label || label.owner) continue;
    label.anchor.x += dx;
    label.anchor.y += dy;
    if (isShapeKind(label.kind)) {
      label.end.x += dx;
      label.end.y += dy;
      if (label.points) label.points = label.points.map((point) => ({ x: point.x + dx, y: point.y + dy }));
      label.textAnchor.x += dx;
      label.textAnchor.y += dy;
    }
  }
  for (const id of ghost.netIds) {
    const net = editor.circuit.nets.get(id);
    if (!net) continue;
    const move = (p) => ({ x: p.x + dx, y: p.y + dy });
    if (net.route) net.route = net.route.map(move);
    if (net.branches) net.branches = net.branches.map((path) => path.map(move));
    net.junctions = net.junctions.map(move);
  }
  editor.circuit.invalidateRoutingCache();
  editor.circuit.syncJunctionSolders();
}

export function startCopyGhost(startWorld, startClient, anchorShift = null) {
  if (!editor.clipboard) return false;
  if (editor.clipboard.netLabel) return beginNetLabelPaste(editor.clipboard.netLabel.text);
  const beforeSnapshot = snapshot();
  const existingNetIds = new Set(editor.circuit.nets.keys());
  const start = { x: snap(startWorld.x), y: snap(startWorld.y) };
  editor.cursor = start;
  if (!pasteClipboard({ recordHistory: false, connect: false })) return false;
  const ghost = copyGhostSelection();
  ghost.netIds = ghost.netIds.filter((id) => !existingNetIds.has(id));
  // The source click is the placement anchor, not the clipboard set center.
  // Translate the freshly pasted set back by the same offset so the clicked
  // source point remains under the cursor when all relative geometry stays
  // unchanged.
  const shift = anchorShift || {
    x: editor.clipboard.anchor.x - start.x,
    y: editor.clipboard.anchor.y - start.y,
  };
  translateCopyGhost(ghost, shift.x, shift.y);
  ghost.anchorShift = { ...shift };
  markModelChanged();
  ghost.beforeSnapshot = beforeSnapshot;
  ghost.baseSnapshot = snapshot();
  ghost.baseGeometry = captureCopyGhostGeometry(ghost);
  ghost.startWorld = start;
  editor.drag = {
    mode: 'copyghost',
    startWorld: start,
    startClient,
    ghost,
    moved: false,
    rubber: null,
  };
  editor.copyPending = true;
  if (editor.altHeld) setSymmetry(true);
  render();
  return true;
}

export function moveCopyGhost(w) {
  if (!editor.drag?.ghost) return;
  const ghost = editor.drag.ghost;
  if (ghost.baseGeometry) {
    restoreCopyGhostGeometry(ghost);
  } else {
    editor.circuit = reloadedCircuit(ghost.baseSnapshot);
  }
  // Aim the axis from the new cursor and, the first time it has a direction,
  // arm the mirror when the primary is still sitting at its base.
  if (editor.symmetry && !editor.symmetry.settled) {
    editor.cursor = { x: snap(w.x), y: snap(w.y) };
    if (editor.symmetry.waitingForMotion) {
      const armed = editor.symmetry.armedCursor || editor.symmetry.pin;
      if (editor.cursor.x !== armed.x || editor.cursor.y !== armed.y) editor.symmetry.waitingForMotion = false;
    }
    syncSymmetryOperation();
  }
  if (editor.symmetry?.operation && !ghost.mirror) armCopyGhostMirror();
  const dx = snap(w.x) - snap(editor.drag.startWorld.x);
  const dy = snap(w.y) - snap(editor.drag.startWorld.y);
  translateCopyGhost(ghost, dx, dy);
  if (ghost.mirror) {
    restoreCopyGhostGeometry(ghost.mirror);
    // Reflecting a translated set is the same as translating the reflected
    // one by the reflected delta, so the mirror never has to be rebuilt.
    translateCopyGhost(ghost.mirror,
      editor.symmetry?.operation === 'mirrorY' ? dx : -dx,
      editor.symmetry?.operation === 'mirrorY' ? -dy : dy);
  }
  restoreCopyGhostSelection(ghost);
  editor.cursor = { x: snap(w.x), y: snap(w.y) };
  markModelChanged();
}

/** Arm the mirrored half of a copy ghost. Duplicate the primary ghost's
 *  current state first, so an explicit rotate/mirror performed before Alt is
 *  preserved, then reflect that duplicate about the drag-selected axis.
 *  Keeping its own base geometry means each later pointer move is only a
 *  translation, because reflecting a translated set is the same as translating
 *  the reflected one by the reflected delta. */
function armCopyGhostMirror() {
  const ghost = editor.drag?.ghost;
  if (!ghost || !editor.symmetry?.operation || ghost.mirror || !editor.clipboard) return false;
  const beforeSnapshot = snapshot();
  const existingNets = new Set(editor.circuit.nets.keys());
  const existingComps = new Set(editor.circuit.components.keys());
  const existingLabels = new Set(editor.circuit.labels.keys());
  const savedCursor = { ...editor.cursor };
  const savedClipboard = editor.clipboard;
  // Re-copy the live primary ghost instead of using the original clipboard.
  // This carries its current component transforms, labels, and internal nets
  // into the new half before the symmetry transform is applied.
  restoreCopyGhostSelection(ghost);
  if (!copySelection()) {
    editor.clipboard = savedClipboard;
    editor.cursor = savedCursor;
    return false;
  }
  editor.cursor = { ...editor.clipboard.anchor };
  try {
    pasteClipboard({ recordHistory: false, connect: false });
  } finally {
    editor.clipboard = savedClipboard;
    editor.cursor = savedCursor;
  }
  const mirror = {
    refs: [...editor.circuit.components.keys()].filter((ref) => !existingComps.has(ref)),
    labels: [...editor.circuit.labels.keys()].filter((id) => !existingLabels.has(id)),
    netIds: [...editor.circuit.nets.keys()].filter((id) => !existingNets.has(id)),
    wireKeys: [],
    beforeSnapshot,
  };
  if (!mirror.refs.length && !mirror.labels.length) {
    editor.circuit = reloadedCircuit(beforeSnapshot);
    editor.cursor = savedCursor;
    return false;
  }
  restoreCopyGhostSelection(mirror);
  const moved = transformMixedSelection(editor.symmetry.operation, { recordHistory: false, center: editor.symmetry.pin });
  editor.cursor = savedCursor;
  if (moved === false) {
    editor.circuit = reloadedCircuit(beforeSnapshot);
    restoreCopyGhostSelection(ghost);
    logLine('Cannot make a mirrored copy of this selection.', 'error');
    return false;
  }
  mirror.baseGeometry = captureCopyGhostGeometry(mirror);
  ghost.mirror = mirror;
  restoreCopyGhostSelection(ghost);
  markModelChanged();
  return true;
}

/** Drop the mirrored half when preserving the primary ghost's current offset. */
export function dropCopyGhostMirror() {
  const ghost = editor.drag?.ghost;
  if (!ghost?.mirror) return;
  const dx = snap(editor.cursor.x) - snap(editor.drag.startWorld.x);
  const dy = snap(editor.cursor.y) - snap(editor.drag.startWorld.y);
  // Restore the pre-mirror topology without repairing the transient overlap;
  // translate the primary ghost before normal coincidence repair resumes.
  const beforeMirror = JSON.parse(ghost.mirror.beforeSnapshot);
  beforeMirror.topologyOnly = true;
  editor.circuit = reloadedCircuit(beforeMirror);
  ghost.mirror = null;
  translateCopyGhost(ghost, dx, dy);
  restoreCopyGhostSelection(ghost);
  markModelChanged();
}

/** Drop the copy ghost; `again` starts the next copy of the same set, as the
 *  copy tool does (a Ctrl-drag copy is one). */
export function commitCopyGhost({ again = true } = {}) {
  if (!editor.drag?.ghost) return false;
  const ghost = editor.drag.ghost;
  // The mirror was pasted after `beforeSnapshot`, so both halves already sit
  // inside the one history entry recorded below.
  const refs = [...ghost.refs, ...(ghost.mirror?.refs || [])];
  // A second click at one place does not stack a copy on the first. A copy
  // that is dragged and let go lands as a move does.
  if (again) {
    const own = new Set(refs);
    for (const ref of refs) {
      const comp = editor.circuit.components.get(ref);
      const under = comp && comp.type !== 'solder' && editor.circuit.partUnder(comp.bboxWorld(), own);
      if (under) {
        noteActionPrevented(`the copy is on ${under.refdes}. Move it to a free place`);
        return false;
      }
    }
  }
  // A lone part copied onto a wire is spliced into it, as a placed or moved one is.
  if (refs.length === 1) spliceIfOnWire(editor.circuit.components.get(refs[0]));
  editor.circuit.connectCoincident(refs);
  editor.circuit.reconnectCoincidentNets();
  editor.circuit.teeTerminalsOntoWires(refs);
  editor.circuit.teeWireEndsOntoWires([...ghost.netIds, ...(ghost.mirror?.netIds || [])]);
  editor.circuit.ensureUniqueTerminals(refs);
  editor.circuit.syncJunctionSolders();
  recordHistoryEntry(ghost.beforeSnapshot);
  const anchorShift = ghost.anchorShift;
  const mirrored = !!ghost.mirror;
  // Mirrored pairs drawn one at a time: the symmetry axis draws a whole side.
  if (mirrored) noteTip('mirrored-pair');
  editor.drag = null;
  editor.copyPending = false;
  if (!again) return true;
  startCopyGhost({ x: editor.cursor.x, y: editor.cursor.y }, { x: 0, y: 0 }, anchorShift);
  if (mirrored && editor.symmetry?.operation) armCopyGhostMirror();
  return true;
}

// ----- pasted pictures -------------------------------------------------------------

// Raster pictures only: an SVG can carry script into the document.
export const PASTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
// A picture larger than this, on its longer side, is scaled down as pasted.
const MAX_IMAGE_PX = 1600;
// The width a pasted picture starts at on the drawing, at most.
const START_WIDTH = 20 * GRID;

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('cannot read the picture'));
    reader.readAsDataURL(file);
  });
}

function decodedImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('the clipboard picture cannot be read'));
    image.src = src;
  });
}

function canvasOf(image, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, width, height);
  return canvas;
}

function samePixels(a, b) {
  const pixels = (canvas) => canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
  const x = pixels(a);
  const y = pixels(b);
  if (x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** `png` as lossless WebP when that is smaller and draws the same pixels,
 *  else `png` itself. Screenshots mostly shrink by a quarter; flat ones with
 *  few colors can grow, and a browser that encodes WebP lossily (or not at
 *  all) fails the pixel check. */
async function smallerLossless(png, image) {
  try {
    const canvas = canvasOf(image, image.naturalWidth, image.naturalHeight);
    const webp = canvas.toDataURL('image/webp', 1);
    if (!webp.startsWith('data:image/webp') || webp.length >= png.length) return png;
    const decoded = await decodedImage(webp);
    return samePixels(canvas, canvasOf(decoded, canvas.width, canvas.height)) ? webp : png;
  } catch {
    return png;
  }
}

/** A pasted picture as the document keeps it: a PNG, JPEG, or WebP data URL
 *  no larger than MAX_IMAGE_PX on its longer side (re-encoded when it was
 *  larger, or of another type; a PNG as lossless WebP when that is smaller),
 *  and its aspect. */
export async function storedImage(file) {
  const original = await readDataUrl(file);
  const image = await decodedImage(original);
  const aspect = image.naturalWidth / image.naturalHeight;
  const fits = Math.max(image.naturalWidth, image.naturalHeight) <= MAX_IMAGE_PX;
  const kept = /^data:image\/(png|jpeg|webp);/.test(original);
  if (fits && kept && original.length <= MAX_IMAGE_DATA / 2) {
    const src = original.startsWith('data:image/png;') ? await smallerLossless(original, image) : original;
    return { src, aspect, width: image.naturalWidth };
  }
  const k = Math.min(1, MAX_IMAGE_PX / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = canvasOf(image, Math.max(1, Math.round(image.naturalWidth * k)), Math.max(1, Math.round(image.naturalHeight * k)));
  let src = canvas.toDataURL('image/webp', 0.9);
  if (!src.startsWith('data:image/webp')) src = canvas.toDataURL('image/png');
  if (src.length > MAX_IMAGE_DATA) src = canvas.toDataURL('image/jpeg', 0.85);
  return { src, aspect, width: canvas.width };
}

// Surfaces over the drawing that can take a pasted picture first: a
// reference window under the pointer shows it instead.
const pictureTakers = [];

/** Offer pasted pictures to `take(file)` before the drawing; it returns
 *  true when it took the picture. */
export function takePastedPictures(take) {
  pictureTakers.push(take);
}

/** Put a pasted picture on the drawing at the cursor, selected, its box at
 *  most START_WIDTH wide and keeping the picture's proportions. */
async function pasteImage(file) {
  let image;
  try {
    image = await storedImage(file);
  } catch (err) {
    logLine(`Cannot paste the picture: ${err.message}`, 'error');
    return;
  }
  if (image.src.length > MAX_IMAGE_DATA) {
    logLine('The picture is too large to keep in the design, even scaled down.', 'error');
    return;
  }
  const w = Math.max(2 * GRID, snap(Math.min(START_WIDTH, image.width)));
  const h = Math.max(GRID, snap(w / image.aspect));
  const x = snap(editor.cursor.x);
  const y = snap(editor.cursor.y);
  let box = null;
  commit(() => {
    box = editor.circuit.addAnnotation('box', { x, y, end: { x: x + w, y: y + h }, image: { src: image.src, aspect: image.aspect } });
  });
  if (!box) return;
  setSelection([]);
  setLabelSelection([box.id]);
  logLine(`Pasted a picture (${Math.round(image.src.length / 1024)} kB). Drag a corner to change its size. The proportions stay the same.`);
  render();
}

/** Put pasted table text (`pastedTable`) on the drawing as a table of one's
 *  own, its top-left corner at the cursor, selected. */
function pasteTable(table) {
  const at = { x: snap(editor.cursor.x), y: snap(editor.cursor.y) };
  let label = null;
  commit(() => { label = addTable(editor.circuit, { text: formatNotesTable(table), at }); });
  if (!label) return;
  keepTableCorner(label, at);
  setSelection([]);
  setLabelSelection([label.id]);
  logLine(`Pasted table ${label.figure.id}. To show it in the notes, write ![[${label.figure.id}]].`);
  render();
}

// The copy buffer also goes on the system clipboard as tagged JSON text, so
// objects copied in one editor paste into another (another tab, window, or
// workspace). Ctrl/Cmd+V reads it from the browser's paste event, which needs
// no clipboard permission; without one it pastes this editor's own buffer.
let objectClipboardText = null;

let objectPaste = null;

export function publishObjectClipboard() {
  if (!editor.clipboard) return;
  const text = encodeObjectClipboard(editor.clipboard);
  objectClipboardText = text;
  let copied = false;
  try { copied = document.execCommand('copy') && objectClipboardText === null; } catch { /* use the async API */ }
  objectClipboardText = null;
  if (!copied) globalThis.navigator?.clipboard?.writeText?.(text).catch(() => {});
}

/** Paste on the paste event that follows this Ctrl/Cmd+V, or from the editor's
 *  own buffer if the browser sends none. `kind` is 'objects' or 'style'. */
export function armObjectPaste(kind) {
  const armed = { kind };
  objectPaste = armed;
  setTimeout(() => {
    if (objectPaste !== armed) return;
    objectPaste = null;
    finishObjectPaste(kind);
  }, 100);
}

function finishObjectPaste(kind) {
  if (kind === 'style') pasteStyle();
  else pasteClipboard();
}

/** The name a copied net takes when pasted. A sole port names its net, and
 *  the pasted port has a new identity, so a net named after the copied port
 *  follows the copy's name rather than virtually joining the original. */
function pastedNetName(copied, refMap) {
  const ports = copied.terminals.filter((terminal) => {
    const comp = editor.clipboard.comps.find((c) => c.origRef === terminal.comp);
    return comp && INTERFACE_PIN_TYPES.has(comp.type) && refMap.has(terminal.comp);
  });
  if (ports.length !== 1 || !copied.name) return copied.name;
  if (normalizeComponentRefdes(copied.name) !== normalizeComponentRefdes(ports[0].comp)) return copied.name;
  const refdes = refMap.get(ports[0].comp);
  return canonicalNetName(editor.circuit.labelOf(refdes)?._text || refdes);
}

/** Paste the clipboard at the cursor (re-centered on the selection anchor). */
export function pasteClipboard({ recordHistory = true, connect = true } = {}) {
  if (!editor.clipboard) {
    logLine('There is nothing to paste. Copy some objects first.');
    return;
  }
  // A copied net label has no place of its own: the user picks its wire. Only
  // an interactive paste starts that; a paste inside another gesture skips it.
  if (editor.clipboard.netLabel) {
    if (recordHistory) beginNetLabelPaste(editor.clipboard.netLabel.text);
    return;
  }
  const dx = snap(editor.cursor.x) - editor.clipboard.anchor.x;
  const dy = snap(editor.cursor.y) - editor.clipboard.anchor.y;
  const addedComps = [];
  const addedLabels = [];
  const addedNetLabels = [];
  const addedNets = [];
  const apply = () => {
    const refMap = new Map();
    const wasLoading = editor.circuit._loading;
    // Do not let addComponent's coincidence hook create memberships before
    // the copied net records exist.  Otherwise a paste at an existing pin can
    // leave that terminal in both the old and the copied net.
    editor.circuit._loading = true;
    try {
      for (const c of editor.clipboard.comps) {
        const comp = editor.circuit.addComponent(c.type, {
          x: c.x + dx,
          y: c.y + dy,
          rotation: c.rotation,
          mirrorX: c.mirrorX,
          mirrorY: c.mirrorY,
          negativeInputs: c.negativeInputs,
          joinBar: c.joinBar,
          link: c.link,
          size: c.size,
          blockSize: c.blockSize,
          blockTerminals: c.blockTerminals,
          inputs: c.inputs,
          waveform: c.waveform,
          drawingOnly: c.drawingOnly,
          analysis: c.analysis,
          style: c.style,
          value: c.value,
        });
        if (c.valueLabel) editor.circuit.setValueLabel(comp.refdes, c.valueLabel);
        refMap.set(c.origRef, comp.refdes);
        addedComps.push(comp.refdes);
      }
      const labelMap = new Map();
      for (const l of editor.clipboard.labels.filter((label) => isShapeKind(label.kind))) {
        const shape = editor.circuit.addAnnotation(l.kind, {
          x: l.x + dx, y: l.y + dy, end: l.end && { x: l.end.x + dx, y: l.end.y + dy },
          points: l.points?.map((point) => ({ x: point.x + dx, y: point.y + dy })), style: l.style,
          ...(l.plot ? { plot: l.plot } : {}),
          // A copy has no name: the name places the picture it was given to.
          ...(l.image ? { image: { src: l.image.src, aspect: l.image.aspect } } : {}),
          ...(l.table ? { table: { parts: l.table.parts && l.table.parts.map((refdes) => refMap.get(refdes) || refdes) } } : {}),
          ...(l.stack ? { stack: l.stack } : {}),
          ...(l.shape ? { shape: l.shape } : {}),
          ...(l.curve ? { curve: true } : {}),
          ...(l.bent ? { bent: true } : {}),
        });
        labelMap.set(l.id, shape.id);
        addedLabels.push(shape.id);
      }
      for (const l of editor.clipboard.labels.filter((label) => label.kind === 'label')) {
        const parent = l.parent ? labelMap.get(l.parent) : null;
        const nl = editor.circuit.addLabel({
          text: l.text, align: l.align, parent, ...(parent && l.role ? { role: l.role } : {}), x: l.x + dx, y: l.y + dy, style: l.style, math: l.math, mathBox: l.mathBox || undefined,
          ...(l.columns ? { columns: l.columns } : {}),
          ...(l.tabular ? { tabular: true } : {}),
          ...(l.userTable ? { figure: { id: newFigureId(editor.circuit, 'table'), kind: 'table', source: 'user' } } : {}),
        });
        addedLabels.push(nl.id);
      }
      const netMap = new Map();
      for (const n of editor.clipboard.nets) {
      const net = editor.circuit.createWireNet({ name: pastedNetName(n, refMap), allowDiagonal: n.allowDiagonal, drawOrder: n.drawOrder, style: n.style });
      if (n.busCount) net.busCount = { offsets: {} };
      net.busSlashHidden = !!n.busSlashHidden;
      netMap.set(n.id, net);
      addedNets.push(net.id);
      for (const t of n.terminals) {
        const newRef = refMap.get(t.comp);
        if (newRef) net.terminals.push({ comp: newRef, term: t.term });
      }
        net.route = n.route ? n.route.map((p) => ({ x: p.x + dx, y: p.y + dy })) : null;
        net.junctions = n.junctions.map((p) => ({ x: p.x + dx, y: p.y + dy }));
        net.branches = n.branches ? n.branches.map((b) => b.map((p) => ({ x: p.x + dx, y: p.y + dy }))) : null;
        pasteStyledRuns(net, n, dx, dy);
        for (const label of n.netLabels || []) {
          const anchor = { x: label.x + dx, y: label.y + dy };
          const targetNet = netMap.get(label.netId) || net;
          const pasted = targetNet.name
            ? editor.circuit.addNetLabel(targetNet.id, { anchor, align: label.align, netSide: label.netSide })
            : editor.circuit.addLabel({ text: '', netId: targetNet.id, netSide: label.netSide, x: anchor.x, y: anchor.y, align: label.align });
          addedNetLabels.push(pasted.id);
        }
      }
      const pastedWireKeys = [];
      for (const fragment of editor.clipboard.fragments || []) {
      // A piece of a larger net: where a branch left out of the copy met it
      // is a plain corner now. Its two wires join into one there, and only
      // the junctions it still makes stay; else a drag of that corner can
      // leave a stub behind.
      const pins = addedComps.flatMap((ref) => editor.circuit.components.get(ref)?.worldTerminals() || []);
      const moved = fragment.paths.map((path) => path.map((p) => ({ x: p.x + dx, y: p.y + dy })));
      const real = new Set(junctionPoints(moved, pins, fragment.allowDiagonal).map((p) => `${p.x},${p.y}`));
      const paths = joinBranchEnds(moved, [...pins, ...[...real].map((key) => { const [x, y] = key.split(',').map(Number); return { x, y }; })], fragment.allowDiagonal);
      const junctions = fragment.junctions.map((p) => ({ x: p.x + dx, y: p.y + dy })).filter((p) => real.has(`${p.x},${p.y}`));
      const net = editor.circuit.createWireNet({ name: fragment.name, allowDiagonal: fragment.allowDiagonal, drawOrder: fragment.drawOrder, style: fragment.style, branches: paths, route: paths[0], junctions });
        pasteStyledRuns(net, fragment, dx, dy);
        addedNets.push(net.id);
        for (let branch = 0; branch < paths.length; branch++) {
          for (let segment = 1; segment < paths[branch].length; segment++) {
            if (paths[branch][segment - 1].x === paths[branch][segment].x && paths[branch][segment - 1].y === paths[branch][segment].y) continue;
            pastedWireKeys.push(`${net.id}:${branch}:${segment}`);
          }
        }
        for (const label of fragment.netLabels || []) {
          const anchor = { x: label.x + dx, y: label.y + dy };
          const pasted = net.name
            ? editor.circuit.addNetLabel(net.id, { anchor, align: label.align, netSide: label.netSide })
            : editor.circuit.addLabel({ text: '', netId: net.id, netSide: label.netSide, x: anchor.x, y: anchor.y, align: label.align });
          addedNetLabels.push(pasted.id);
        }
      }
      editor.circuit._loading = wasLoading;
      // Coincidence is resolved one time, against the complete copied topology.
      if (connect) {
        // A lone part pasted onto a wire is spliced into it.
        if (addedComps.length === 1) spliceIfOnWire(editor.circuit.components.get(addedComps[0]));
        // A wire copied without the rest of its net pastes bare: its ends
        // land on the pasted pins, which join it there. Left apart, it only
        // looked connected, and a drag pulled it off them.
        editor.circuit.reconnectCoincidentNets(addedNets);
        editor.circuit.connectCoincident(addedComps);
        editor.circuit.teeTerminalsOntoWires(addedComps);
        editor.circuit.teeWireEndsOntoWires(addedNets);
      }
      editor.circuit.ensureUniqueTerminals(addedComps);
      editor.circuit.syncJunctionSolders();
      setSelection(addedComps, undefined, true);
      setLabelSelection([...addedLabels, ...addedNetLabels], undefined, true);
      editor.selectedWires = new Set(pastedWireKeys);
      syncSelectedWire();
    } finally {
      editor.circuit._loading = wasLoading;
    }
  };
  // A paste is all or nothing: one that fails part way leaves the document
  // as it was, never half a copy in it.
  // The failure is caught here, inside the commit, which can otherwise
  // swallow it and keep the half: restored, the commit records nothing.
  const before = snapshot();
  let failure = null;
  const attempt = () => {
    try {
      apply();
    } catch (err) {
      failure = err;
      applyJson(before);
    }
  };
  if (recordHistory) commit(attempt);
  else attempt();
  if (failure) {
    addedComps.length = 0;
    addedLabels.length = 0;
    addedNetLabels.length = 0;
    logLine(`Cannot paste: ${failure.message}`, 'error');
    render();
    return false;
  }
  render();
  return true;
}

export function installCopyPaste() {
  document.addEventListener('copy', (ev) => {
    if (objectClipboardText === null || !ev.clipboardData) return;
    ev.clipboardData.setData('text/plain', objectClipboardText);
    ev.preventDefault();
    objectClipboardText = null;
  });

  document.addEventListener('paste', (ev) => {
    // A table or a picture on the clipboard is pasted onto the drawing, unless
    // a text field is being typed into. A spreadsheet copies its cells as text
    // and also as a picture: the table comes first.
    const target = ev.target;
    const typing = target?.tagName === 'TEXTAREA' || target?.tagName === 'INPUT' || target?.isContentEditable;
    const table = typing || objectPaste?.kind === 'style' ? null : pastedTable(ev.clipboardData?.getData('text/plain') || '');
    if (table) {
      objectPaste = null;
      ev.preventDefault();
      pasteTable(table);
      return;
    }
    const picture = typing ? null : [...(ev.clipboardData?.files || [])].find((file) => PASTED_IMAGE_TYPES.includes(file.type));
    if (picture) {
      objectPaste = null;
      ev.preventDefault();
      if (pictureTakers.some((take) => take(picture))) return;
      void pasteImage(picture);
      return;
    }
    const armed = objectPaste;
    if (!armed) return;
    objectPaste = null;
    ev.preventDefault();
    try {
      const buffer = decodeObjectClipboard(ev.clipboardData?.getData('text/plain') || '');
      if (buffer) editor.clipboard = buffer;
    } catch (err) {
      logLine(err.message, 'error');
      return;
    }
    finishObjectPaste(armed.kind);
  });
}
