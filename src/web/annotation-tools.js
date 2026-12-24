/**
 * Placing things with the label tools: net labels on wires and pins, free
 * text and equation annotations, lines, arrows, boxes, and net highlights.
 */

import { compactLandscape, compactLayout } from './compact-layout.js';
import { INTERFACE_PIN_TYPES, NET_HIGHLIGHT_COLORS, isReferenceMarker, referenceMarkerInfo } from '../core/model.js';
import { cycleBeatHighlight, highlightsAt, setHighlightFrom } from '../core/beats.js';
import { snap } from '../core/grid.js';
import { pointOnPath } from '../core/wiring.js';
import { joinLineAnnotations } from '../core/line-join.js';
import { netLabelPasteKind } from '../core/selection.js';
import { expandLabelNames } from '../core/bus.js';
import { addTable } from '../core/math-figure.js';
import { notesTable } from '../core/notes.js';
import { keepTableCorner, openTableSizesAt } from './table-editing.js';
import { worldToClient } from './canvas-view.js';
import { confirmChoice } from './file-dialog.js';
import { constrainAxis } from './interaction.js';
import { noteTip } from './onboarding.js';
import { logLine, hintLine } from './status-bar-ui.js';
import { inlineEditLabel } from './label-editor.js';
import { confirmNamedConnection, namedConnectionConflicts, shortedPartsWarning } from './net-names.js';
import { activeBeatIndex } from './beats-ui.js';
import { inMarkupBar } from './markup-bar.js';
import { onVisibleSpan, visibleSpan } from './screen-keyboard.js';
import { inputHint, usingTouch } from './touch-bar.js';
import { editor } from './editor-state.js';
import { enterNetLabelMode, activateSelect, commit, markModelChanged, nearestTerminal, pickAt, pickLabel, pickWire, render, selectedLabels, setLabelSelection, setSelection, snappedWorld, snapshot } from './main.js';

/** Return the drawable wire candidates under a label-placement click.  A
 * snapped crossing can belong to several physical nets; keep those identities
 * separate so the selected/highlighted-net rule below can resolve it without
 * relying on render order. */
function netLabelCandidatesAt(world) {
  const point = { x: snap(world.x), y: snap(world.y) };
  const candidates = new Map();
  const onSegment = (a, b) => pointOnPath(point, [a, b]);
  for (const net of editor.circuit.nets.values()) {
    for (const path of net.paths()) {
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1];
        const b = path[i];
        if ((a.x === b.x && a.y === b.y) || !onSegment(a, b)) continue;
        candidates.set(net.id, { net, point });
        break;
      }
      if (candidates.has(net.id)) break;
    }
  }
  return [...candidates.values()];
}

function netLabelTargetAt(world) {
  const candidates = netLabelCandidatesAt(world);
  if (candidates.length <= 1) return candidates[0] || null;
  const highlighted = new Set([...editor.selectedNets, ...editor.diagnosticSelection.nets]);
  const selected = candidates.filter(({ net }) => highlighted.has(net.id));
  if (selected.length === 1) return selected[0];
  return { ambiguous: true, candidates };
}

export function moveLabelSafely(label, x, y) {
  try {
    if (label?.isNetLabel?.()) {
      const placement = editor.circuit.nets.has(label.netId) ? editor.circuit.netLabelDragPlacement(label, { x, y }) : null;
      if (!placement) throw new Error('this net has no wire to put the label on');
      x = placement.anchor.x;
      y = placement.anchor.y;
      label.netSide = placement.side;
    }
    label.moveTo(x, y);
    label._moveErrorShown = false;
    return true;
  } catch (err) {
    if (!label._moveErrorShown) {
      logLine(`cannot move label: ${err.message}`, 'error');
      label._moveErrorShown = true;
    }
    return false;
  }
}

// Free text typed before it is placed (n), or null to type it after.
let pendingAnnotationText = null;

/** Place a label through the persistent Virtuoso label tools: the text typed
 *  first, or a label to type into. */
export function placeAnnotationAt(world) {
  let label;
  const point = { x: snap(world.x), y: snap(world.y) };
  const text = pendingAnnotationText;
  pendingAnnotationText = null;
  const math = !!text && text.length >= 2 && text.startsWith('$') && text.endsWith('$');
  commit(() => { label = editor.circuit.addLabel({ text: text || 'label', x: point.x, y: point.y, align: 'center', ...(math ? { math } : {}) }); });
  setSelection([]);
  setLabelSelection([label.id]);
  logLine(`placed annotation${text ? ` "${text}"` : ''} @ (${point.x},${point.y})`);
  render();
  // The tool stays armed: text typed first asks for the next text; a label
  // typed into after placing leaves the next click placing another.
  if (text) askAnnotationText();
  else inlineEditLabel(label);
}

/** A small box over the drawing, with a title, for one text field: at `at`
 *  (client coordinates), in the part of the page that shows. Returns the box
 *  and the function that takes it away. */
export function promptBox(title, at) {
  document.querySelector('.label-prompt')?.remove(); // one at a time
  const box = document.createElement('div');
  box.className = 'label-prompt glass';
  const heading = document.createElement('div');
  heading.className = 'label-prompt-title';
  heading.textContent = title;
  box.append(heading);
  const place = () => {
    const { top, height } = visibleSpan();
    // In the touch layout the box is above the dock, whose tools stay in reach.
    const dock = compactLayout() && !compactLandscape() ? document.querySelector('.mode-group.mode-toolbar')?.getBoundingClientRect() : null;
    const bottom = Math.min(top + height, dock?.height ? dock.top : Infinity);
    box.style.top = `${Math.max(top + 8, Math.min(bottom - 90, at.y + 12))}px`;
  };
  box.style.left = `${Math.max(8, Math.min(window.innerWidth - 300, at.x + 12))}px`;
  place();
  const stopPlacing = onVisibleSpan(place);
  document.body.append(box);
  return { box, close: () => { stopPlacing(); box.remove(); } };
}

/**
 * Ask for a text in a small field by the cursor, `value` in it to start
 * (a label's text before it is placed; a value q sets). Resolves the text
 * typed (Enter), '' for none (Enter on an empty field, or a press
 * elsewhere: type it after placing), or null on Esc.
 */
export function promptText({ title, placeholder = '', value = '' }) {
  const input = document.createElement('input');
  input.name = 'annotation-text';
  input.type = 'text';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.placeholder = inputHint(placeholder);
  input.value = value;
  input.setAttribute('aria-label', title);
  const { box, close } = promptBox(title, worldToClient(editor.cursor.x, editor.cursor.y));
  box.append(input);
  // Focus after the key that opened it is done: the editor puts focus back on
  // the canvas as it handles that key.
  const focus = () => { input.focus(); input.select(); };
  // A tablet shows its keyboard only for a field focused inside the tap.
  if (usingTouch()) focus();
  else setTimeout(focus, 0);
  return new Promise((resolve) => {
    const finish = (value) => {
      if (!box.isConnected) return;
      close();
      window.removeEventListener('pointerdown', outside, true);
      resolve(value);
    };
    // A press anywhere else closes it as Enter on an empty field does: the
    // tool stays armed, to type after placing. Only Esc leaves the tool.
    // A finger that goes on to the drawing keeps the text that it typed.
    const outside = (event) => { if (!box.contains(event.target) && !inMarkupBar(event.target)) finish(event.pointerType === 'mouse' ? '' : input.value.trim()); };
    window.addEventListener('pointerdown', outside, true);
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); finish(input.value.trim()); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(null); }
    });
  });
}

/** n: the text first, then a click places it. Esc leaves the tool;
 *  Enter on an empty field places a label to type into. */
export function askAnnotationText() {
  pendingAnnotationText = null;
  promptText({ title: 'Free text', placeholder: 'text, or $TeX$; Enter alone: type it after placing' }).then((text) => {
    if (editor.labelMode !== 'annotation') return;
    if (text === null) {
      activateSelect();
      render();
      return;
    }
    pendingAnnotationText = text || null;
    hintLine(text ? `ANNOTATION: click to place "${text}"; Esc cancels` : 'ANNOTATION: click anywhere to place free text; Esc cancels');
    render();
  });
}

/** l: the names first -- several, separated by spaces, a bus range spelled
 *  out bit by bit (`DOUT[3:0]`), a list (`A,B`) one label for its nets --
 *  then each click on a wire places the next. Esc leaves the tool; Enter on an empty field names each
 *  wire after it is clicked, as before. */
export function askNetLabelNames() {
  promptText({ title: 'Net label', placeholder: 'Names, for example CLK DOUT[3:0] A,B. Or press Enter to name each label later.' }).then((text) => {
    if (editor.labelMode !== 'net') return;
    if (text === null) {
      activateSelect();
      render();
      return;
    }
    const names = expandLabelNames(text);
    if (names.length) beginNetLabelSequence(names);
  });
}

/** Place a math-capable ordinary label and open its editor with the text cursor
 * between the two dollar delimiters. The persisted object remains a normal
 * LabelInstance, with only `math:true` changing its renderer. */
export function placeEquationAt(world) {
  const point = { x: snap(world.x), y: snap(world.y) };
  let label;
  commit(() => { label = editor.circuit.addLabel({ text: '$$', x: point.x, y: point.y, align: 'center', math: true }); });
  setSelection([]);
  setLabelSelection([label.id]);
  logLine(`placed equation @ (${point.x},${point.y})`);
  render();
  inlineEditLabel(label, { equationDraft: true });
}

/** A table of one's own (`addTable`), its top-left corner at the click: the
 *  notes' grid picks its size, then it is empty, and open to write in. One
 *  click places one table, as the menu's plots do. */
export function placeTableAt(world) {
  const point = { x: snap(world.x), y: snap(world.y) };
  openTableSizesAt(worldToClient(point.x, point.y), (columns, rows) => {
    let label;
    commit(() => { label = addTable(editor.circuit, { text: notesTable(columns, rows), at: point }); });
    keepTableCorner(label, point);
    activateSelect();
    setSelection([]);
    setLabelSelection([label.id]);
    logLine(`Added table ${label.figure.id}.`);
    render();
    inlineEditLabel(label);
  });
}

/** The next point of a line or arrow draft under `world`. Shift locks the
 * leg from the previous point to horizontal or vertical, as it locks a move. */
export function draftPointAt(world, shiftKey) {
  const point = snappedWorld(world);
  const previous = editor.annotationPoints.at(-1) || editor.annotationStart;
  return shiftKey && previous && (editor.labelMode === 'line' || editor.labelMode === 'arrow') ? constrainAxis(previous, point) : point;
}

/** A drafted line or arrow's points. Enter commits at the cursor, as it does
 * for wires, so the cursor is the final point unless it repeats the last
 * click (a double-click has already added it). */
function draftAnnotationPoints(includeCursor) {
  const points = editor.annotationPoints.map((point) => ({ ...point }));
  const tail = points.at(-1);
  if (includeCursor && tail && (tail.x !== editor.cursor.x || tail.y !== editor.cursor.y)) points.push({ ...editor.cursor });
  return points;
}

export function commitLineAnnotation(includeCursor = true) {
  const points = draftAnnotationPoints(includeCursor);
  if (points.length < 2) return false;
  let annotation;
  commit(() => { annotation = editor.circuit.addAnnotation('line', { points }); });
  if (!annotation) return false; // rejected (too short); keep drafting
  setSelection([]);
  setLabelSelection([annotation.id]);
  logLine(`Added a line with ${points.length} points.`);
  editor.annotationPoints = [];
  editor.lastLineClick = null;
  // Like each tool, the line tool stays armed until Esc.
  render();
  return true;
}

export function commitArrowAnnotation(includeCursor = true) {
  const points = draftAnnotationPoints(includeCursor);
  if (points.length < 2) return false;
  let annotation;
  commit(() => { annotation = editor.circuit.addAnnotation('arrow', { points, text: 'label' }); });
  if (!annotation) return false; // rejected (too short); keep drafting
  setSelection([]);
  setLabelSelection([annotation.id]);
  logLine(`placed arrow with ${points.length} points`);
  editor.annotationPoints = [];
  editor.annotationStart = null;
  render();
  const annotationLabel = [...editor.circuit.labels.values()].find((label) => label.parent === annotation.id);
  inlineEditLabel(annotationLabel, { removeOnEmpty: true });
  return true;
}

export function placeShapeAnnotation(world, endOverride = null) {
  const point = { x: snap(world.x), y: snap(world.y) };
  let annotation;
  let annotationLabel;
  if (editor.labelMode === 'arrow') {
    if (!editor.annotationStart) {
      editor.annotationStart = point;
      editor.annotationPoints = [point];
      hintLine('ARROW: click intermediate points; Enter ends at the cursor');
      render();
      return false;
    }
    if (!editor.annotationPoints.length) editor.annotationPoints = [editor.annotationStart];
    const next = endOverride || point;
    const previous = editor.annotationPoints.at(-1);
    if (!previous || previous.x !== next.x || previous.y !== next.y) editor.annotationPoints.push(next);
    hintLine(`ARROW: point ${editor.annotationPoints.length} · Enter ends · Backspace removes a point`);
    render();
    return false;
  }
  if (!editor.annotationStart) {
    editor.annotationStart = point;
    hintLine(`${editor.labelMode.toUpperCase()}: choose the end point`);
    render();
    return;
  }
  const end = endOverride || point;
  commit(() => {
    annotation = editor.circuit.addAnnotation(editor.labelMode, {
      x: editor.annotationStart.x,
      y: editor.annotationStart.y,
      end,
      text: 'label',
      // The circle tool is the box tool drawing circles.
      ...(editor.labelMode === 'box' && editor.boxShape ? { shape: editor.boxShape } : {}),
    });
    annotationLabel = [...editor.circuit.labels.values()].find((label) => label.parent === annotation.id);
  });
  if (!annotation) { // rejected (no area): the next click starts again
    editor.annotationStart = null;
    render();
    return false;
  }
  setSelection([]);
  // The box tool picks what to box by selection: a box placed leaves none,
  // so the next one starts afresh.
  setLabelSelection(editor.labelMode === 'box' ? [] : [annotation.id]);
  logLine(`Added a ${editor.labelMode === 'box' && editor.boxShape ? editor.boxShape : editor.labelMode}.`);
  editor.annotationStart = null;
  render();
  inlineEditLabel(annotationLabel, { removeOnEmpty: true });
  return true;
}

/** The net under a highlight click: a pin, a wire, a net label, or a part
 * that stands for a net (ground/supply/VCM marker or interface port). */
function highlightTargetAt(world) {
  const terminal = nearestTerminal(world);
  if (terminal) {
    const net = editor.circuit.netOfTerminal({ comp: terminal.refdes, term: terminal.term });
    if (net) return net;
  }
  const wireNet = pickWire(world)?.net;
  if (wireNet) return wireNet;
  const label = pickLabel(world);
  if (label?.netId) return editor.circuit.nets.get(label.netId) || null;
  const hit = pickAt(world);
  const component = hit?.refdes ? editor.circuit.components.get(hit.refdes) : null;
  if (isReferenceMarker(component)) {
    const info = referenceMarkerInfo(component.type);
    return editor.circuit.netOfTerminal({ comp: component.refdes, term: info.terminal });
  }
  if (INTERFACE_PIN_TYPES.has(component?.type)) {
    return editor.circuit.netOfTerminal({ comp: component.refdes, term: component.terminalDefs[0]?.name });
  }
  return null;
}

/** Cycle the clicked net's electrical group to its next free highlight color. */
export function highlightNetAt(world) {
  const net = highlightTargetAt(world);
  if (!net) {
    hintLine('HIGHLIGHT: click a wire, pin, net label, rail marker, or port');
    return false;
  }
  let color = null;
  // On a beat, the highlight belongs to that beat and the ones after it.
  const beatIndex = activeBeatIndex();
  try {
    commit(() => {
      color = beatIndex === null ? editor.circuit.cycleNetHighlight(net) : cycleBeatHighlight(editor.circuit, beatIndex, net, NET_HIGHLIGHT_COLORS);
    });
    noteTip('net-highlight');
  } catch (err) {
    logLine(`Cannot highlight the net: ${err.message}`, 'error');
    return false;
  }
  const name = net.name || net.id;
  const where = beatIndex === null ? '' : ` from beat ${beatIndex + 1}`;
  logLine(color ? `net ${name} highlighted ${color}${where}` : `net ${name} highlight removed${where}`);
  render();
  return true;
}

export function removeAllNetHighlights() {
  let count = 0;
  const beatIndex = activeBeatIndex();
  commit(() => {
    if (beatIndex === null) {
      count = editor.circuit.clearNetHighlights();
      return;
    }
    for (const key of highlightsAt(editor.circuit, beatIndex).keys()) {
      setHighlightFrom(editor.circuit, beatIndex, key, null);
      count += 1;
    }
  });
  logLine(count ? `removed ${count} net highlight${count === 1 ? '' : 's'}` : 'no net highlights to remove');
  render();
}

// The name a pasted net label carries when the net label tool places it.
// Cleared whenever a tool is picked, so a plain l never inherits it.
// The names the net label tool carries: `{ names, index, once, repeat }`. A
// pasted label repeats its one name until Esc; typed names are placed one
// after another, the tool ending with the last.
let pastedNetName = null;

/** Paste a copied net label: the net label tool, carrying `name`, places it
 * on the wires clicked until Esc. `once` ends after one placement (a drag). */
export function beginNetLabelPaste(name, { once = false } = {}) {
  enterNetLabelMode();
  pastedNetName = { names: [name], index: 0, once, repeat: true };
  hintLine(`NET LABEL: click a wire to name its net ${name}; Esc ends`);
  render();
  return true;
}

/** Place `names` on the wires clicked next, one each, in order. */
function beginNetLabelSequence(names) {
  enterNetLabelMode();
  pastedNetName = { names, index: 0, once: false, repeat: false };
  sequenceHint();
  render();
}

function sequenceHint() {
  const { names, index } = pastedNetName;
  const rest = names.length - index - 1;
  hintLine(`NET LABEL: click a wire for ${names[index]}${rest ? ` (then ${names[index + 1]}${rest > 1 ? ` and ${rest - 1} more` : ''})` : ''}; Esc ends`);
}

export function clearNetLabelPaste() {
  pastedNetName = null;
  pendingAnnotationText = null;
}

function pastingNetName() {
  return editor.labelMode === 'net' && pastedNetName ? pastedNetName.names[pastedNetName.index] || null : null;
}

/** Where the pasted name can land under `world`, for the overlay preview;
 *  free text typed first follows the cursor too. */
export function netLabelPastePreview(world) {
  if (editor.labelMode === 'annotation' && pendingAnnotationText) {
    return { text: pendingAnnotationText.replace(/^\$+|\$+$/g, ''), x: snap(world.x), y: snap(world.y) + 16, onWire: true };
  }
  const name = pastingNetName();
  if (!name) return null;
  const target = netLabelTargetAt(world);
  const onWire = !!target && !target.ambiguous;
  return { text: name, x: onWire ? target.point.x : snap(world.x), y: onWire ? target.point.y : snap(world.y), onWire };
}

/** Attach the pasted name to the wire at `world`: an unnamed net takes it, a
 * net of that name gains another label, and a differently named net is
 * renamed only after the user confirms. */
async function pasteNetLabelAt(world, name) {
  const target = netLabelTargetAt(world);
  if (!target) {
    hintLine('NET LABEL: place a net label on a wire');
    return false;
  }
  if (target.ambiguous) {
    logLine('Two nets cross here. Select or highlight one net first, then add the net label.');
    return false;
  }
  const { net, point } = target;
  const kind = netLabelPasteKind(net, name);
  // An unnamed net asks only when the name joins it to another; a named one always does.
  const conflicts = kind === 'same' ? [] : namedConnectionConflicts(name, { netId: net.id });
  if (kind === 'name' && conflicts.length && !await confirmNamedConnection(name, conflicts)) return false;
  if (kind === 'rename' && !await confirmChoice({
    title: 'Rename net?',
    message: `This wire is on net ${net.name}. Rename it to ${name}? Any net already named ${name} then connects to it.${shortedPartsWarning(conflicts)}`,
    confirmLabel: 'Rename',
  })) return false;
  let label = null;
  commit(() => { label = editor.circuit.addNetLabel(net.id, { text: name, anchor: point }); });
  if (!label) return false;
  setSelection([]);
  setLabelSelection([label.id]);
  editor.selectedNets = new Set([net.id]);
  logLine(kind === 'rename' ? `renamed net to "${name}" and placed its label`
    : kind === 'name' ? `named ${net.id} "${name}" and placed its label` : `placed net label "${name}"`);
  render();
  return true;
}

/** Place a net label on the wire at `world`. `placement` ({ anchor, netSide,
 *  align }), when given and on that same net's wire, sets where it goes. */
export function placeNetLabelAt(world, placement = null) {
  const name = pastingNetName();
  if (name) {
    // A dragged label places one time, hit or miss, then hands back to Select;
    // typed names step on to the next, and the last hands back too.
    const queue = pastedNetName;
    pasteNetLabelAt(world, name).then((placed) => {
      if (queue.once) {
        activateSelect();
      } else if (placed && !queue.repeat && pastedNetName === queue) {
        queue.index += 1;
        if (queue.index >= queue.names.length) {
          logLine(`placed ${queue.names.length} net label${queue.names.length === 1 ? '' : 's'}`);
          // The tool stays armed: the next names, or Esc to leave it.
          pastedNetName = null;
          askNetLabelNames();
        } else sequenceHint();
      }
      render();
    });
    return true;
  }
  const target = netLabelTargetAt(world);
  if (!target) {
    hintLine('NET LABEL: click a physical wire');
    return false;
  }
  if (target.ambiguous) {
    logLine('Two nets cross here. Select or highlight one net first, then add the net label.');
    return false;
  }
  const net = target.net;
  const placed = placement && editor.circuit._netLabelAnchorOnPath(net.id, placement.anchor) ? placement : null;
  const point = placed?.anchor || target.point;
  const look = placed ? { netSide: placed.netSide, align: placed.align } : {};
  let label;
  const provisional = !net.name;
  try {
    if (provisional) {
      // Keep the provisional editor state out of undo history.  The original
      // snapshot is recorded here and becomes the one atomic history entry if
      // the user eventually supplies a name.
      const initialSnapshot = snapshot();
      label = editor.circuit.addLabel({ text: '', netId: net.id, x: point.x, y: point.y, ...look });
      label._provisionalInitialName = net.name || '';
      label._provisionalInitialSnapshot = initialSnapshot;
      markModelChanged(false);
    } else {
      commit(() => { label = editor.circuit.addNetLabel(net.id, { anchor: point, ...look }); });
    }
  } catch (err) {
    logLine(`Cannot add the net label: ${err.message}`, 'error');
    return false;
  }
  setSelection([]);
  setLabelSelection([label.id]);
  editor.selectedNets = new Set([net.id]);
  logLine(`${provisional ? 'placed a net label to name' : `placed net label "${net.name}"`} on ${net.id} @ (${point.x},${point.y})`);
  render();
  if (provisional) inlineEditLabel(label, { provisional: true, initialSnapshot: label._provisionalInitialSnapshot, initialName: label._provisionalInitialName });
  return true;
}

/** The selected line annotations. */
export function selectedLines() {
  return selectedLabels().filter((label) => label.kind === 'line');
}

/** Join the selected line annotations into one continuous line
 *  (core/line-join.js): copied clock cycles into one waveform. */
export function joinSelectedLines() {
  const lines = selectedLines();
  if (lines.length < 2) {
    hintLine('JOIN: select two or more lines that meet end to end');
    return;
  }
  let joined = null;
  commit(() => { joined = joinLineAnnotations(editor.circuit, lines.map((line) => line.id)); });
  if (!joined) return;
  setSelection([]);
  setLabelSelection([joined.id]);
  logLine(`joined ${lines.length} lines into one with ${joined.points.length} points`);
  render();
}
