/**
 * Beats in the editor: the beat strip, stepping and editing beats, hiding
 * or dimming the selection from a beat on, switch flips, and the full-screen
 * presenter. The beat model is core/beats.js.
 */

import { element, setText } from './dom.js';
import { DEFAULT_SLOT_CELLS, MAX_EDGE_SHIFT, MAX_ROW_CELLS, annotateTimingDiagram, parseTimingValue, timingStates, beatTimingBits, defaultTimingPairs, drawnTimingDiagram, existingTimingDiagram, removeTimingDiagram, renameTimingSignal, sameEdge, setTimingDiagram, timingBeatBands, timingMissing, timingPhases, timingRowSources } from '../core/timing-diagram.js';
import { addBeat, beatTargetId, beatTitle, frameAt, introduceAt, setFrameFrom, mergeBeats, moveBeat, removeBeat, renameBeat, resolveBeat, setPresenceAt, setPresenceFrom, setSwitchFrom, switchGroupKey, switchPhase, switchState, switchStateAt, phaseBeats, sameFrame, samePhase, complementKey, phaseKey, switchPhases } from '../core/beats.js';
import { svgString, texToLabelMarkup } from '../core/render.js';
import { DRAWING_EXPORT_OPTIONS, hasDrawableSelection, selectionSubset } from '../core/selection-drawing.js';
import { GRID } from '../core/grid.js';
import { copySelectionSource } from './copy-paste.js';
import { canvasEl, beatStripEl, beatListEl, beatHintEl, beatLookEl, presenterBarEl, presenterEl, presenterStageEl, presenterCountEl } from './elements.js';
import { logLine, hintLine } from './status-bar-ui.js';
import { animateViewTo, fitView, fittedView } from './canvas-view.js';
import { afterMenu, closeComponentContextMenu, appendContextItem, openMenuAt } from './context-menu.js';
import { noteFigureAction } from './notes-window.js';
import { editor } from './editor-state.js';
import { appendMarkupText } from './side-panel.js';
import { commit, markModelChanged, recordHistoryEntry, redo, render, selectedComps, selectedLabels, snapshot, undo } from './main.js';
import { noteTip } from './onboarding.js';
import { chooseAction } from './file-dialog.js';
import { PLACE, floatingWindow, takeKeyboard, broughtFromBehind } from './floating-window.js';
import { buttonIcon } from './icons.js';
import { reducedMotion } from './motion.js';
import { easeInOut } from './easing.js';
import { SKETCH_OPACITY, SKETCH_WIDTH, strokePath } from '../core/sketch.js';
import { liveSketchPoints, sketchColor, sketchDown, sketchMove, sketchUp, undoSketch } from './sketch-ui.js';
import { COLOR_PALETTE, colorToken, resolveColor } from '../core/style.js';
import { plainNameText } from '../core/tex-markup.js';
import { openPalette } from './color-palette.js';
import { helpKeyNodes, platformKeys } from './key-text.js';
import { inputHint, selectingMore, usingTouch } from './touch-bar.js';
import { TOUCH_SLOP } from './touch-input.js';

export function activeBeatIndex() {
  if (!editor.activeBeatId) return null;
  const index = editor.circuit.beats.findIndex((beat) => beat.id === editor.activeBeatId);
  return index === -1 ? null : index;
}

export function activeBeatView(modelKey) {
  const index = activeBeatIndex();
  if (index === null) return null;
  const key = `${modelKey}|${index}`;
  if (editor.beatViewCache?.circuit !== editor.circuit || editor.beatViewCache.key !== key) {
    editor.beatViewCache = { circuit: editor.circuit, key, view: resolveBeat(editor.circuit, index) };
  }
  return editor.beatViewCache.view;
}

function allBeatViews() {
  const key = `${editor.modelRevision}|${editor.circuit.beats.length}`;
  if (editor.beatViewsCache?.circuit !== editor.circuit || editor.beatViewsCache.key !== key) {
    editor.beatViewsCache = { circuit: editor.circuit, key, views: editor.circuit.beats.map((_, index) => resolveBeat(editor.circuit, index)) };
  }
  return editor.beatViewsCache.views;
}

export function rememberBeatObjects() {
  const objects = new WeakSet();
  const ids = new Set();
  for (const component of editor.circuit.components.values()) { objects.add(component); ids.add(component.refdes); }
  for (const label of editor.circuit.labels.values()) { objects.add(label); ids.add(label.id); }
  editor.beatKnown = { circuit: editor.circuit, objects, ids };
}

/** Parts and labels drawn when a beat is shown appear from that beat on.
 * An object is new when both its id and its instance are: a rename keeps
 * the instance, and a document reload (undo, sync) keeps the ids. */
export function introduceNewBeatObjects() {
  const index = activeBeatIndex();
  if (index !== null) {
    const { circuit: knownCircuit, objects, ids } = editor.beatKnown;
    const isNew = (object, id) => !ids.has(id) && (knownCircuit !== editor.circuit || !objects.has(object));
    const fresh = [
      ...[...editor.circuit.components.values()].filter((c) => isNew(c, c.refdes)).map((c) => c.refdes),
      ...[...editor.circuit.labels.values()].filter((label) => isNew(label, label.id)).map((label) => label.id),
    ];
    if (fresh.length) introduceAt(editor.circuit, index, fresh);
  }
  rememberBeatObjects();
}

function beatStripVisible() {
  return editor.beatStripOpen;
}


/** A frame padded as an export pads it: what the beat's figure shows. */
function paddedBeatFrame(frame) {
  return { x: frame.x - GRID, y: frame.y - GRID, w: frame.w + 2 * GRID, h: frame.h + 2 * GRID };
}

/** The camera follows the beats' frames: onto a framed beat's frame, and
 *  back to the whole drawing from one; between unframed beats it stays. */
function followBeatFrame(from, to) {
  if (sameFrame(from, to)) return;
  if (to) animateViewTo({ ...editor.view, ...fittedView(paddedBeatFrame(to)) }, 240);
  else fitView({ animate: true });
}

/** Show one beat (an index), or the whole drawing (null). */
function setActiveBeat(index, { keepSelection = false } = {}) {
  const before = activeBeatIndex();
  const fromFrame = before === null ? null : frameAt(editor.circuit, before);
  const beat = index === null ? null : editor.circuit.beats[index];
  editor.activeBeatId = beat?.id || null;
  if (!keepSelection) {
    editor.selectedBeatIds = new Set(beat ? [beat.id] : []);
    editor.beatAnchorId = beat?.id || null;
  }
  if (beat) editor.beatStripOpen = true;
  rememberBeatObjects();
  render();
  followBeatFrame(fromFrame, beat ? frameAt(editor.circuit, index) : null);
}

/** Frame beat `index` on to the selection's ink, and show it. */
function frameBeatToSelection(index) {
  const source = copySelectionSource();
  const bounds = hasDrawableSelection(source) ? selectionSubset(editor.circuit, source).inkBounds() : null;
  if (!bounds || bounds.w <= 0 || bounds.h <= 0) {
    hintLine('BEATS: first select what the beat must frame');
    return;
  }
  const before = activeBeatIndex();
  const fromFrame = before === null ? null : frameAt(editor.circuit, before);
  commit(() => setFrameFrom(editor.circuit, index, bounds));
  logLine(`${beatLabel(index)} on frames the selection`);
  if (before !== index) setActiveBeat(index, { keepSelection: true });
  else {
    render();
    followBeatFrame(fromFrame, frameAt(editor.circuit, index));
  }
}

/** Beat `index` on shows the whole drawing again. */
function unframeBeat(index) {
  const fromFrame = activeBeatIndex() === index ? frameAt(editor.circuit, index) : null;
  commit(() => setFrameFrom(editor.circuit, index, null));
  logLine(`${beatLabel(index)} on shows the whole drawing`);
  render();
  if (fromFrame) followBeatFrame(fromFrame, null);
}

/** Step through All, beat 1, ..., the last beat, stopping at both ends. */
export function stepBeat(delta) {
  if (!editor.circuit.beats.length) {
    hintLine('BEATS: there are no beats yet; + adds one');
    return;
  }
  const index = activeBeatIndex() ?? -1;
  const next = Math.max(-1, Math.min(index + delta, editor.circuit.beats.length - 1));
  if (next !== index) setActiveBeat(next < 0 ? null : next);
}

/** Shift+B: open or close the beat strip. Closing it shows the whole drawing. */
export function toggleBeatStrip() {
  const open = !beatStripVisible();
  if (!open && broughtFromBehind(beatStripEl)) return;
  editor.beatStripOpen = open;
  if (!open) setActiveBeat(null);
  else {
    render();
    takeKeyboard(beatStripEl);
  }
}

/** Close the beat strip and show the whole drawing. */
export function closeBeatStrip() {
  editor.beatStripOpen = false;
  setActiveBeat(null);
}

/** Add a beat after the one on screen (or at the end) and show it. It starts
 * out looking like the beat before it. */
export function addBeatHere() {
  const current = activeBeatIndex();
  const index = current === null ? editor.circuit.beats.length : current + 1;
  commit(() => addBeat(editor.circuit, { index }));
  logLine(`added beat ${index + 1}${editor.circuit.beats.length === 1 ? '. To hide parts from this beat on, select them and click Hide in the beats window (h).' : ''}`);
  setActiveBeat(index);
}

/** Remove beats (indices) as one edit; the others keep their look. */
export function deleteBeats(indices) {
  const doomed = [...new Set(indices)].filter((i) => editor.circuit.beats[i]).sort((a, b) => b - a);
  if (!doomed.length) return;
  const title = doomed.length === 1 ? beatLabel(doomed[0]) : `${doomed.length} beats`;
  const active = activeBeatIndex();
  const keep = active !== null && !doomed.includes(active) ? editor.circuit.beats[active].id : null;
  commit(() => { for (const i of doomed) removeBeat(editor.circuit, i); });
  logLine(`Removed ${title}. The other beats did not change.`);
  editor.beatStripActive = false;
  const next = keep ? editor.circuit.beats.findIndex((beat) => beat.id === keep) : Math.min(doomed.at(-1), editor.circuit.beats.length - 1);
  setActiveBeat(editor.circuit.beats.length && next >= 0 ? next : null);
}

function deleteBeat(index) {
  deleteBeats(editor.selectedBeatIds.has(editor.circuit.beats[index]?.id) ? selectedBeatIndices() : [index]);
}

export function selectedBeatIndices() {
  return editor.circuit.beats.flatMap((beat, i) => (editor.selectedBeatIds.has(beat.id) ? [i] : []));
}

/** A click on a beat chip: plain shows it (and picks it alone); Ctrl/Cmd
 * (or the touch bar's Select more) toggles it in the picked set and Shift picks the range from the anchor,
 * leaving the beat on screen as it was. */
function clickBeatChip(i, ev) {
  const beat = editor.circuit.beats[i];
  if (!beat) return;
  editor.beatStripActive = true;
  if (ev.shiftKey) {
    const anchor = editor.circuit.beats.findIndex((b) => b.id === editor.beatAnchorId);
    const from = anchor === -1 ? (activeBeatIndex() ?? i) : anchor;
    editor.selectedBeatIds = new Set(editor.circuit.beats.slice(Math.min(from, i), Math.max(from, i) + 1).map((b) => b.id));
  } else if (ev.ctrlKey || ev.metaKey || selectingMore()) {
    if (editor.selectedBeatIds.has(beat.id)) editor.selectedBeatIds.delete(beat.id);
    else editor.selectedBeatIds.add(beat.id);
    editor.beatAnchorId = beat.id;
  } else {
    setActiveBeat(i);
    return;
  }
  render();
}

/** Merge the beats `indices` (the picked ones) into one, at the first of
 *  them (core/beats.js mergeBeats): most visible look, switches closed in
 *  any, first highlight. */
function mergePickedBeats(indices = selectedBeatIndices()) {
  if (indices.length < 2) {
    hintLine('BEATS: Ctrl- or Shift-click two or more beats to merge them');
    return;
  }
  let index = null;
  commit(() => { index = mergeBeats(editor.circuit, indices); });
  if (index === null) return;
  logLine(`merged beats ${indices.map((i) => i + 1).join(', ')} into ${beatLabel(index)}. The other beats did not change.`);
  editor.selectedBeatIds = new Set();
  editor.beatStripKey = '';
  setActiveBeat(index);
}

let chipDragged = false;

/** Drag a chip along the strip to move its beat. A press that never leaves
 *  the chip stays a click. */
function beginBeatChipDrag(index, chip, ev) {
  // A finger scrolls the strip: the beat's menu moves the beat.
  if (ev.button !== 0 || ev.pointerType === 'touch') return;
  const start = { x: ev.clientX, y: ev.clientY };
  let target = null;
  let dragging = false;
  const clear = () => {
    for (const other of beatListEl.querySelectorAll('.beat-chip-group')) other.classList.remove('drop-before', 'drop-after', 'dragging');
  };
  const move = (moveEv) => {
    if (!dragging && Math.hypot(moveEv.clientX - start.x, moveEv.clientY - start.y) < 6) return;
    dragging = true;
    clear();
    chip.classList.add('dragging');
    const groups = [...beatListEl.querySelectorAll('.beat-chip-group')];
    // The slot the pointer is over: before the first chip whose middle it has
    // not passed, else after the last.
    // Docked in the side panel, the beats run down instead of across.
    const down = beatStripEl.classList.contains('docked');
    const before = groups.findIndex((group) => {
      const rect = group.getBoundingClientRect();
      return down ? moveEv.clientY < rect.top + rect.height / 2 : moveEv.clientX < rect.left + rect.width / 2;
    });
    const slot = before === -1 ? groups.length : before;
    target = slot > index ? slot - 1 : slot;
    if (target === index) return;
    if (before === -1) groups.at(-1)?.classList.add('drop-after');
    else groups[before].classList.add('drop-before');
  };
  const up = (upEv) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    clear();
    if (!dragging) return;
    // The click that ends a drag is not a click on the chip.
    chipDragged = true;
    setTimeout(() => { chipDragged = false; }, 0);
    if (upEv.type === 'pointercancel' || target === null || target === index) return;
    commit(() => moveBeat(editor.circuit, index, target));
    logLine(`Moved beat ${index + 1} to position ${target + 1}. Each beat looks the same as before.`);
    editor.beatStripKey = '';
    render();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

function moveBeatBy(index, delta) {
  const to = index + delta;
  if (to < 0 || to >= editor.circuit.beats.length) return;
  commit(() => moveBeat(editor.circuit, index, to));
  render();
}

/** Beat-listable ids of the selection: parts and labels (an owned label
 * stands for its part). Wires follow what they join. */
function beatSelectionIds() {
  const ids = [...selectedComps().map((c) => c.refdes), ...selectedLabels().map((label) => label.id)]
    .map((id) => beatTargetId(editor.circuit, id))
    .filter(Boolean);
  return [...new Set(ids)];
}

function beatPresence(view, id) {
  if (view.hiddenRefs.has(id) || view.hiddenLabels.has(id)) return 'hide';
  return view.dimRefs.has(id) || view.dimLabels.has(id) ? 'dim' : 'show';
}

const PRESENCE_DONE = { show: 'shown', dim: 'dimmed', hide: 'hidden' };

/** h hides the selection from this beat on, or shows it when all of it is
 * hidden; Shift+H dims it, or shows it when all of it is dimmed. */
export function toggleSelectionInBeat(target = 'hide') {
  const index = activeBeatIndex();
  if (index === null) {
    hintLine(editor.circuit.beats.length ? 'BEATS: pick a beat first — Alt+→ steps into them' : 'BEATS: + adds a beat; then h hides or Shift+H dims the selection in it');
    return;
  }
  const ids = beatSelectionIds();
  if (!ids.length) {
    hintLine('BEATS: select parts or labels to show, dim, or hide');
    return;
  }
  setSelectionPresence(index, ids, looksLike(index, ids, target) ? 'show' : target);
}

/** Does all of `ids` have the look `presence` in beat `index`? */
function looksLike(index, ids, presence) {
  const view = allBeatViews()[index];
  return ids.every((id) => beatPresence(view, id) === presence);
}

/** Show, dim, or hide `ids` from beat `index` on. */
function setSelectionPresence(index, ids, presence) {
  commit(() => setPresenceFrom(editor.circuit, index, ids, presence));
  logLine(`${PRESENCE_DONE[presence]} from beat ${index + 1}: ${ids.join(', ')}`);
  render();
}

/** The selected switches' groups: each phase one time, or a lone switch. */
function selectedSwitchGroups({ onBeat = false } = {}) {
  const groups = [...new Map(selectedComps().filter((c) => switchState(c)).map((c) => [switchGroupKey(c), c])).values()];
  if (!onBeat) return groups;
  // On a beat a phase and its complement flip together already, the other
  // way round.
  return groups.filter((c, i) => !switchPhase(c) || !groups.slice(0, i).some((other) => switchPhase(other) && samePhase(switchGroupKey(other), complementKey(switchGroupKey(c)))));
}

// Plain text for messages: φ_{1} reads φ1, $\phi_1$ reads ϕ1, CLK_EN stays.
export const plainMarkup = plainNameText;
export const beatLabel = (index) => plainMarkup(beatTitle(editor.circuit, index));
const switchGroupName = (c) => (switchPhase(c) ? `${plainMarkup(switchPhase(c))} switches` : c.refdes);

/** Are all of these switches closed, in the drawing or in beat `index`? */
const allClosed = (groups, index) => groups.every((c) => (index === null ? switchState(c) : switchStateAt(editor.circuit, c.refdes, index)) === 'closed');

/** Are all of the selected switches closed, as s sees them? */
export const selectedSwitchesClosed = () => allClosed(selectedSwitchGroups(), activeBeatIndex());

/** s: open or close the selected switches, with the rest of their phases --
 * in the drawing, or from the beat on screen on. */
export function flipSelectedSwitches() {
  const index = activeBeatIndex();
  const groups = selectedSwitchGroups({ onBeat: index !== null });
  if (!groups.length) {
    hintLine('SWITCH: select a switch to open or close its phase');
    return;
  }
  const next = allClosed(groups, index) ? 'open' : 'closed';
  commit(() => {
    for (const c of groups) {
      if (index === null) editor.circuit.setSwitchState(c.refdes, next);
      else setSwitchFrom(editor.circuit, index, c.refdes, next);
    }
  });
  logLine(`${groups.map(switchGroupName).join(', ')} ${next}${index === null ? '' : ` from beat ${index + 1}`}`);
  render();
}

function beatHintText(index, ids) {
  if (!editor.circuit.beats.length) return 'Add a beat (+) to start.';
  if (index === null) return inputHint('Whole drawing · click a beat to edit it (Alt+→)');
  if (!ids.length) return 'Select parts or labels to show, dim, or hide.';
  const what = ids.length > 1 ? `${ids.length} objects` : editor.circuit.components.has(ids[0]) ? ids[0] : 'the label';
  return `Show, dim, or hide ${what} from beat ${index + 1} on.`;
}

/** The buttons under the beats, as the selection looks in the beat on the
 *  screen: show, dim, hide, and its switches. */
function syncBeatLook(index, ids) {
  if (!beatLookEl) return;
  beatLookEl.hidden = !editor.circuit.beats.length;
  for (const button of beatLookEl.querySelectorAll('[data-beat-look]')) {
    button.disabled = index === null || !ids.length;
    button.setAttribute('aria-pressed', String(!button.disabled && looksLike(index, ids, button.dataset.beatLook)));
  }
  const flip = beatLookEl.querySelector('#beat-flip');
  const switches = selectedSwitchGroups({ onBeat: index !== null });
  flip.disabled = !switches.length;
  setText(flip, !switches.length ? 'Flip switch' : allClosed(switches, index) ? 'Open switch' : 'Close switch');
  beatLookEl.querySelector('#beat-menu').disabled = index === null && !editor.selectedBeatIds.size;
}

/** The strip's dot for one beat: how does the selection look in it? */
function beatDotState(view, ids) {
  const looks = new Set(ids.map((id) => beatPresence(view, id)));
  if (looks.size > 1) return 'mixed';
  return { show: 'shown', dim: 'dimmed', hide: 'hidden' }[[...looks][0]];
}

export function renderBeatStrip() {
  if (!beatStripEl || !beatListEl) return;
  const visible = beatStripVisible();
  const index = activeBeatIndex();
  if (editor.activeBeatId && index === null) editor.activeBeatId = null;
  const ids = visible ? beatSelectionIds() : [];
  // Stepping between beats only moves the pressed chip: rebuilding the chips
  // under a click can swallow a double-click on the same chip.
  for (const id of [...editor.selectedBeatIds]) if (!editor.circuit.beats.some((beat) => beat.id === id)) editor.selectedBeatIds.delete(id);
  const syncPressed = () => {
    beatListEl.querySelector('.beat-chip-all')?.setAttribute('aria-pressed', String(index === null));
    for (const chip of beatListEl.querySelectorAll('[data-beat-index]')) {
      const i = Number(chip.dataset.beatIndex);
      chip.setAttribute('aria-pressed', String(i === index));
      chip.classList.toggle('picked', editor.selectedBeatIds.size > 1 && editor.selectedBeatIds.has(editor.circuit.beats[i]?.id));
    }
    setText(beatHintEl, editor.selectedBeatIds.size > 1
      ? inputHint(`${editor.selectedBeatIds.size} beats picked · click ⋯ to merge or delete them · Esc lets go`)
      : beatHintText(index, ids));
    syncBeatLook(index, ids);
  };
  const key = `${visible}|${editor.modelRevision}|${editor.circuit.beats.length}|${ids.join(',')}|${editor.circuit.beats.map((beat) => beat.name).join('|')}`;
  if (key === editor.beatStripKey && beatStripEl.hidden === !visible) {
    syncPressed();
    return;
  }
  editor.beatStripKey = key;
  const opening = visible && beatStripEl.hidden;
  beatStripEl.hidden = !visible;
  document.getElementById('btn-beats')?.setAttribute('aria-checked', String(visible));
  document.getElementById('btn-window-beats')?.setAttribute('aria-pressed', String(visible));
  if (!visible) return;
  if (opening) beatWindow?.place();
  const views = ids.length ? allBeatViews() : [];
  const chips = [];
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'beat-chip beat-chip-all';
  all.textContent = 'All';
  all.title = 'Show and edit the whole drawing';
  all.setAttribute('aria-pressed', String(index === null));
  all.addEventListener('click', () => setActiveBeat(null));
  chips.push(all);
  editor.circuit.beats.forEach((beat, i) => {
    const chip = document.createElement('span');
    chip.className = 'beat-chip-group';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'beat-chip';
    button.dataset.beatIndex = String(i);
    button.setAttribute('aria-pressed', String(i === index));
    button.title = beatLabel(i);
    button.toggleAttribute('data-hold-menu', true);
    const number = document.createElement('span');
    number.className = 'beat-chip-number';
    number.textContent = String(i + 1);
    button.appendChild(number);
    if (beat.name) {
      const name = document.createElement('span');
      name.className = 'beat-chip-name';
      appendMarkupText(name, texToLabelMarkup(beat.name));
      button.appendChild(name);
    }
    // The canvas keeps the keyboard, so h, s, and friends still work.
    button.addEventListener('mousedown', (ev) => ev.preventDefault());
    button.addEventListener('pointerdown', (ev) => beginBeatChipDrag(i, chip, ev));
    button.addEventListener('click', (ev) => {
      if (!chipDragged) clickBeatChip(i, ev);
    });
    button.addEventListener('dblclick', () => startBeatRename(i, button));
    button.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      openBeatMenu(i, ev.clientX, ev.clientY);
    });
    chip.appendChild(button);
    if (ids.length) {
      const state = beatDotState(views[i], ids);
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'beat-dot';
      dot.dataset.state = state;
      const what = ids.length === 1 ? ids[0] : 'the selection';
      const show = state === 'hidden';
      dot.title = `${{ shown: 'Shown', dimmed: 'Dimmed', hidden: 'Hidden', mixed: 'Mixed' }[state]} in beat ${i + 1}. Click to ${show ? 'show' : 'hide'} ${what} in this beat only.`;
      dot.setAttribute('aria-label', dot.title);
      dot.addEventListener('click', () => {
        commit(() => setPresenceAt(editor.circuit, i, ids, show ? 'show' : 'hide'));
        logLine(`${show ? 'shown' : 'hidden'} in beat ${i + 1} only: ${ids.join(', ')}`);
        render();
      });
      chip.appendChild(dot);
    }
    chips.push(chip);
  });
  beatListEl.replaceChildren(...chips);
  syncPressed();
}

function startBeatRename(index, button) {
  const input = document.createElement('input');
  input.name = 'beat-name';
  input.autocomplete = 'off';
  input.type = 'text';
  input.className = 'beat-rename';
  input.value = editor.circuit.beats[index]?.name || '';
  input.placeholder = `Beat ${index + 1}`;
  input.setAttribute('aria-label', `Name of beat ${index + 1}`);
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = true;
    if (save && editor.circuit.beats[index] && input.value.trim() !== editor.circuit.beats[index].name) {
      commit(() => renameBeat(editor.circuit, index, input.value));
    }
    editor.beatStripKey = '';
    render();
    canvasEl.focus({ preventScroll: true });
  };
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Enter') finish(true);
    else if (ev.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  button.replaceWith(input);
  input.focus();
  input.select();
}

function openBeatMenu(index, x, y) {
  const menu = openMenuAt(x, y, beatLabel(index));
  if (!menu) return;
  const group = document.createElement('div');
  group.className = 'context-menu-group';
  const chip = () => beatListEl.querySelector(`[data-beat-index="${index}"]`);
  appendContextItem(group, 'Rename…', afterMenu(() => { if (chip()) startBeatRename(index, chip()); }), { shortcut: 'Double-click' });
  appendContextItem(group, 'Add beat after', () => { setActiveBeat(index); addBeatHere(); }, { shortcut: '+' });
  appendContextItem(group, 'Move earlier', () => moveBeatBy(index, -1), { disabled: index === 0 });
  appendContextItem(group, 'Move later', () => moveBeatBy(index, 1), { disabled: index === editor.circuit.beats.length - 1 });
  appendContextItem(group, 'Present from here', () => openPresenter(index), { shortcut: 'Shift+F5' });
  appendContextItem(group, 'Frame to selection', () => frameBeatToSelection(index), { disabled: !hasDrawableSelection(copySelectionSource()) });
  if (frameAt(editor.circuit, index)) appendContextItem(group, 'Show the whole drawing', () => unframeBeat(index));
  const note = noteFigureAction(`beat ${index + 1}`);
  if (note) appendContextItem(group, note.text, note.run);
  const picked = editor.selectedBeatIds.has(editor.circuit.beats[index]?.id) ? editor.selectedBeatIds.size : 1;
  if (picked > 1) appendContextItem(group, `Merge ${picked} beats`, () => mergePickedBeats());
  else appendContextItem(group, 'Merge with the next beat', () => mergePickedBeats([index, index + 1]), { disabled: index === editor.circuit.beats.length - 1 });
  appendContextItem(group, picked > 1 ? `Delete ${picked} beats` : 'Delete beat', () => deleteBeat(index), { danger: true, shortcut: 'Del' });
  menu.appendChild(group);
  const rect = menu.getBoundingClientRect();
  if (rect.bottom > window.innerHeight - 4) menu.style.top = `${Math.max(4, window.innerHeight - 4 - rect.height)}px`;
  menu.querySelector('button:not(:disabled)')?.focus();
}

/** One beat per state of the timing diagram, or without one per switch
 * phase: what still works shown, the rest dimmed (core/beats.js
 * phaseBeats). With beats already there, asks whether the new ones replace
 * them or follow the beat on screen. */
async function addPhaseBeats() {
  const existing = editor.circuit.beats.length;
  let replace = false;
  // Without phases there is nothing to ask about: phaseBeats says so.
  if (existing && switchPhases(editor.circuit).length) {
    const after = activeBeatIndex() === null ? 'at the end' : 'after the beat on screen';
    const choice = await chooseAction({
      title: 'Beats already exist',
      message: `The drawing has ${existing} beat${existing === 1 ? '' : 's'}. Replace ${existing === 1 ? 'it' : 'them'} with the new beats, or add the new ones ${after}?`,
      choices: [{ value: 'replace', label: 'Replace', danger: true }, { value: 'append', label: 'Append' }],
    });
    if (!choice) return;
    replace = choice === 'replace';
  }
  const current = activeBeatIndex();
  const index = replace ? 0 : current === null ? editor.circuit.beats.length : current + 1;
  let count = 0;
  // A drawn timing diagram says which phases close together: one beat per
  // state it steps through. Without one, a beat per phase.
  const states = timingStates(editor.circuit);
  commit(() => { count = phaseBeats(editor.circuit, { index, states, replace }); });
  if (!count) return;
  noteTip('phase-beats');
  const what = replace ? `replaced the beats with ${count}` : `added ${count}`;
  logLine(states
    ? `${what} beats, one per state of the timing diagram: phases high together close together, and what they cut off is dimmed`
    : `${what} phase beats: each dims its open switches and whatever they cut off (draw a timing diagram to close phases together)`);
  setActiveBeat(index);
}

/** The timing diagram editor: a grid of slots, one row per phase, beside
 * the drawing. A cursor moves over it: 1, 0 and x set a slot, Space flips
 * one, + repeats the cursor's slot in each row (a state held one slot
 * longer), * the whole sequence, Delete removes it. Each change is the
 * design's timing immediately, the whole session one undo entry
 * (core/timing-diagram.js). Annotate diagram draws it on the drawing, as a
 * plot is annotated; after drawn, each change redraws it in place. */
let timingEditor = null;
// The editor's keys, as its Keyboard section shows them: [keys, what they do].
const TIMING_KEYS = [
  ['Arrow keys', 'Move the cursor.'],
  ['1 / 0', 'Set the slot high or low, and move to the next slot.'],
  ['Space', 'Change the slot between high and low.'],
  ['+', 'Repeat the slot at the cursor in all rows. The state stays one slot longer.'],
  ['*', 'Repeat the full sequence.'],
  ['Shift+Delete', 'Remove the slot.'],
  ['Delete', 'Clear the cell. An analog value becomes unset, and a slot becomes low.'],
  ['Ctrl/Cmd+Z', 'Undo the last change.'],
  ['a–z / 0–9', 'In a bus row, set the value of the slot.'],
  ['. / -', 'In a signal row, start an analog value, for example .35 or -.5. The next key completes it.'],
  ['F2', 'Edit the value of the slot. An empty value is unset. The line goes straight across unset slots.'],
  ['[ / ]', 'Move the falling edges of the cursor row one cell earlier or later.'],
  ['{ / }', 'Move the rising edges of the cursor row one cell earlier or later.'],
  ['Alt+↑ / Alt+↓', 'Move the row up or down.'],
  ['a', 'Start an arrow at the edge on the left side of the slot. Press a again at a different edge to complete it.'],
  ['s', 'Start a span in the same way.'],
  ['m', 'Mark the edge, or remove the mark.'],
  ['Esc', 'Cancel the arrow or the span.'],
  ['b', 'Break the slot through all rows. Press b again to break each row. Press b a third time to remove the break.'],
  ['Double-click a name', 'Give a signal a new name.'],
];
// Slots a first signal starts with, in a diagram with no rows yet.
const EMPTY_SIGNAL_SLOTS = 4;

function syncTimingToggle() {
  document.getElementById('btn-timing-diagram')?.setAttribute('aria-checked', String(!!timingEditor));
  document.getElementById('btn-window-timing')?.setAttribute('aria-pressed', String(!!timingEditor));
}

// The beats float over the drawing, at the bottom until moved.
let beatWindow = null;

/** A timing row's or annotation's color button: the ink, or a palette
 *  color (`color`, a token). `pick(token)` hears the one chosen, '' for the
 *  ink. */
function colorSwatch(color, label, pick) {
  const ink = COLOR_PALETTE[color] || '';
  const swatch = element('button', {
    type: 'button', class: `swatch timing-grid-swatch${ink ? '' : ' swatch-ink'}`, title: 'Color', 'aria-label': label, 'aria-haspopup': 'true', 'aria-expanded': 'false',
    ...(ink ? { style: `--swatch:${ink}` } : {}),
  });
  swatch.addEventListener('click', () => openPalette(swatch, ink, (value) => pick(colorToken(value) || ''), { ink: true }));
  return swatch;
}

/** The editor follows the drawing: an undo or a script under it. */
export function syncTimingEditor() {
  timingEditor?.follow();
}

/** Shift+K and the menu item open the editor, or close it when it is open,
 * as the other panels' keys do. */
export function toggleTimingDialog() {
  if (broughtFromBehind(timingEditor?.dialog)) return;
  if (timingEditor) timingEditor.close();
  else openTimingDialog();
}

function openTimingDialog() {
  noteTip('timing-open');
  if (timingEditor) {
    timingEditor.grid.focus();
    return;
  }
  let sources;
  try {
    sources = timingRowSources(editor.circuit);
  } catch (err) {
    logLine(err.message, 'error');
    return;
  }
  // With no switch phases it opens empty: signals are added by name.
  const rows = [];
  const state = {
    cursor: { row: 0, slot: 0 },
    slot: DEFAULT_SLOT_CELLS,
    gaps: 'none',
    session: null,
    // Arrows, marks and spans on the edges (edge: { row: phase key, at:
    // slot boundary }), breaks in slots ({ at, rows }), and an arrow or span
    // begun at an edge, waiting for its other end.
    notes: { arrows: [], marks: [], spans: [], breaks: [] },
    pending: null,
    // A number being typed into the cursor's slot (.35, -0.5), or null.
    entry: null,
    // The model revision the editor's rows were read at or last wrote.
    seen: null,
  };
  // The rows and settings as the design has them: when the editor opens,
  // and again whenever the design changed under it (an undo, a redo, a
  // script), so its next edit starts from the design's timing, not from
  // what the editor held before.
  const readDesign = (found = timingRowSources(editor.circuit)) => {
    const drawn = existingTimingDiagram(editor.circuit);
    // The rows' own waves; a complement with none follows its phase inverted.
    // An older diagram's don't-care slots read as low.
    rows.splice(0, rows.length, ...found.map((row) => ({
      key: row.key,
      source: row.source,
      // The row a complement follows, by its phase (rows can be reordered).
      baseKey: row.complementOf !== undefined ? found[row.complementOf].key : undefined,
      follows: row.from === 'complement',
      signal: !!row.signal,
      // An analog row's values, as text (0.35); a digital row's 1s and 0s.
      analog: !!row.values,
      hold: !!row.hold,
      // A bus row's letter per slot and the words those stand for.
      bus: !!row.bus,
      words: { ...(row.words || {}) },
      height: row.height || 2,
      // A palette token, or '' for the ink.
      color: row.color || '',
      // An analog slot left unset is ''.
      wave: row.bus ? [...row.bus] : row.values ? row.values.map((value) => (value === null ? '' : String(value))) : row.from === 'complement' ? [] : [...row.bits].map((level) => (level === '1' ? '1' : '0')),
      shift: drawn?.shifts.get(row.key) || { fall: 0, rise: 0 },
    })));
    state.slot = drawn?.slot || DEFAULT_SLOT_CELLS;
    state.gaps = rowPairs(drawn?.gaps ?? 'none');
    state.lead = drawn?.lead ?? true;
    state.notes = { arrows: [...(drawn?.arrows || [])], marks: [...(drawn?.marks || [])], spans: (drawn?.spans || []).map((span) => ({ ...span })), breaks: (drawn?.breaks || []).map((item) => ({ ...item })) };
    state.pending = null;
    state.session = null;
    state.cursor.row = Math.max(0, Math.min(state.cursor.row, rows.length - 1));
    state.seen = { circuit: editor.circuit, revision: editor.modelRevision };
  };
  // The pairs kept apart whose rows are both still there.
  const rowPairs = (gaps) => (Array.isArray(gaps) ? gaps.filter((pair) => pair.every((key) => rows.some((row) => samePhase(row.key, key)))) : gaps);
  readDesign(sources);
  const length = () => Math.max(1, ...rows.map((row) => row.wave.length));
  const at = (row, slot) => (row.wave.length ? row.wave[Math.min(slot, row.wave.length - 1)] : '0');
  const baseOf = (row) => rows.find((other) => other.key === row.baseKey);
  const shown = (row, slot) => (row.follows ? { 0: '1', 1: '0' }[at(baseOf(row), slot)] : at(row, slot));
  // Give each row a full-length wave before an edit, so columns line up.
  const settle = () => {
    const n = length();
    for (const row of rows) if (!row.follows) row.wave = Array.from({ length: n }, (_, i) => at(row, i));
  };
  const detach = (row) => {
    if (!row.follows) return;
    row.wave = Array.from({ length: length() }, (_, i) => shown(row, i));
    row.follows = false;
  };

  // The edge at the cursor: its row's change of level at the left of the
  // cursor's slot (the empty cell after the last: the edge after it). The
  // waves repeat, so the first slot's edge comes from the last.
  const edgeRef = (r, slot) => ({ row: rows[r].key, at: slot });
  const levelAround = (row, at) => {
    const n = length();
    return [shown(row, (at + n - 1) % n), shown(row, at % n)];
  };
  // An analog row's each slot start from its first value set to its last
  // (the end of the last slot too, when that is set) is a point arrows,
  // marks and spans take. Without the lead-in and lead-out, a digital row
  // has no edge at the start or the end.
  const hasEdge = (r, at) => {
    if (rows[r].analog) {
      const set = rows[r].wave.flatMap((value, slot) => (value === '' ? [] : [slot]));
      if (!set.length) return false;
      const last = set.at(-1) === length() - 1 || rows[r].wave.length < length() ? length() : set.at(-1);
      return set.length > 1 || set[0] === 0 || set[0] === length() - 1 ? at >= set[0] && at <= last : false;
    }
    if (!state.lead && (at <= 0 || at >= length())) return false;
    const [a, b] = levelAround(rows[r], at);
    return a !== b;
  };
  const usesEdge = (ref) => state.notes.marks.some((mark) => sameEdge(mark, ref))
    || [...state.notes.arrows, ...state.notes.spans].some((item) => sameEdge(item.from, ref) || sameEdge(item.to, ref));
  const edgeName = (ref) => {
    const r = rows.findIndex((row) => samePhase(row.key, ref.row));
    if (r < 0) return `${plainMarkup(ref.row)} ${ref.at + 1}`;
    if (rows[r].analog) return `${plainMarkup(rows[r].source)} ${at(rows[r], ref.at) || '·'} @${ref.at + 1}`;
    const [a, b] = levelAround(rows[r], ref.at);
    if (rows[r].bus) return `${plainMarkup(rows[r].source)} ${a === b ? '·' : `${a}→${b}`} @${ref.at + 1}`;
    return `${plainMarkup(rows[r].source)} ${a === b ? '·' : b === '1' ? '↑' : '↓'}${ref.at + 1}`;
  };

  const grid = element('div', { class: 'timing-grid', tabindex: '0', role: 'grid', 'aria-label': 'Timing slots. Arrow keys move the cursor. 1 and 0 set a slot. Space changes a slot. + repeats a slot. Delete clears it. Shift+Delete removes it.' });
  const pairsBox = element('div', { class: 'timing-section timing-pairs' });
  const status = element('p', { class: 'timing-dialog-status', role: 'status' });

  // The design's timing as the editor has it: set at each change, and
  // redrawn when it is on the drawing (Annotate puts it there).
  const timingOptions = () => {
    const bits = {};
    const hold = {};
    const heights = {};
    for (const row of rows) {
      if (!row.follows) bits[row.key] = row.bus ? { bus: row.wave.join(''), words: row.words } : row.analog ? row.wave.map((value) => (value === '' ? null : Number(value))) : row.wave.join('');
      if (row.analog) hold[row.key] = row.hold;
      heights[row.key] = row.height || 2;
    }
    const shifts = Object.fromEntries(rows.map((row) => [row.key, row.shift]));
    const colors = Object.fromEntries(rows.map((row) => [row.key, row.color || '']));
    const order = rows.map((row) => row.key);
    // Signals added or removed here after the design's rows were read.
    const known = timingPhases(editor.circuit);
    const add = rows.filter((row) => row.signal && !known.some((phase) => samePhase(phase.key, row.key))).map((row) => row.source);
    const remove = known.filter((phase) => phase.signal && !rows.some((row) => samePhase(row.key, phase.key))).map((phase) => phase.source);
    return { bits, hold, heights, colors, slot: state.slot, gaps: rowPairs(state.gaps), lead: state.lead, shifts, order, fromBeats: true, add, remove, ...state.notes };
  };
  const redraw = () => {
    const start = snapshot();
    const drawn = !!drawnTimingDiagram(editor.circuit);
    try {
      if (rows.length) setTimingDiagram(editor.circuit, timingOptions());
      else removeTimingDiagram(editor.circuit, { drawing: drawn });
      if (drawn && rows.length) annotateTimingDiagram(editor.circuit);
    } catch (err) {
      status.textContent = err.message;
      return;
    }
    status.textContent = '';
    renderNotes();
    syncAnnotate();
    if (snapshot() === start) return;
    // One undo entry for the session, unless something else was edited after that.
    if (!state.session || state.session.revision !== editor.modelRevision) recordHistoryEntry(start, true, 'none');
    markModelChanged();
    if (!state.session) noteTip('timing-drawn');
    state.session = { revision: editor.modelRevision };
    state.seen = { circuit: editor.circuit, revision: editor.modelRevision };
    render();
  };
  // The diagram on the drawing: drawn as the editor has it, or (`place`)
  // redrawn under the drawing again. One undo step of its own.
  const annotate = (place = false) => {
    const first = !drawnTimingDiagram(editor.circuit);
    const start = snapshot();
    try {
      if (rows.length) setTimingDiagram(editor.circuit, timingOptions());
      annotateTimingDiagram(editor.circuit, { place });
    } catch (err) {
      status.textContent = err.message;
      return;
    }
    status.textContent = '';
    renderNotes();
    syncAnnotate();
    if (snapshot() === start) return;
    recordHistoryEntry(start, true, 'none');
    markModelChanged();
    state.session = null;
    state.seen = { circuit: editor.circuit, revision: editor.modelRevision };
    if (first && drawnTimingDiagram(editor.circuit)) fitView({ animate: true });
    render();
    logLine(first ? 'drew the timing diagram on the drawing; it now follows the timing editor' : 'moved the timing diagram under the drawing');
  };

  // Which pairs (of phase keys) are kept apart now: the explicit list, or
  // what 'auto' picks.
  const samePair = ([a, b], [x, y]) => (a === x && b === y) || (a === y && b === x);
  const activePairs = () => {
    if (state.gaps === 'none') return [];
    if (Array.isArray(state.gaps)) return state.gaps;
    const waves = rows.map((row) => (row.follows ? '' : row.wave.join('')));
    return defaultTimingPairs(waves, new Set(rows.flatMap((row, index) => (row.baseKey !== undefined || row.signal ? [index] : []))))
      .map(([a, b]) => [rows[a].key, rows[b].key]);
  };
  // A row's name as the grid shows it: TeX drawn as markup, a bar spelled out.
  const nameText = (target, source) => {
    if (/\\(?:overline|bar)\{/.test(source)) target.textContent = plainMarkup(source);
    else appendMarkupText(target, texToLabelMarkup(source));
    return target;
  };
  // The pairs as a square of checkboxes, the rows' names along the top and
  // the left; both halves are the same pair, and the diagonal is blocked, as
  // a row cannot overlap itself.
  const renderPairs = () => {
    pairsBox.replaceChildren();
    // An analog or bus row has no edges to keep apart.
    const own = rows.filter((row) => row.baseKey === undefined && !row.analog && !row.bus);
    const active = activePairs();
    const head = element('div', { class: 'timing-dialog-options' });
    const body = element('div', { class: 'timing-pairs-body' }, [head]);
    pairsBox.append(element('span', { class: 'timing-pairs-title', text: 'Non-overlap', title: 'Non-overlap pairs' }), body);
    const auto = element('button', { type: 'button', class: 'timing-chip', text: 'Auto', 'aria-pressed': String(state.gaps === 'auto'), title: 'Auto non-overlap' });
    auto.addEventListener('click', () => { state.gaps = state.gaps === 'auto' ? activePairs() : 'auto'; renderPairs(); redraw(); });
    head.append(auto);
    if (own.length < 2) {
      head.append(element('span', { class: 'timing-pairs-none', text: 'two rows needed' }));
      return;
    }
    const matrix = element('table', { class: 'timing-pairs-matrix' });
    matrix.append(element('tr', {}, [element('th', {}), ...own.map((row) => nameText(element('th', { scope: 'col' }), row.source))]));
    for (const a of own) {
      const cells = own.map((b) => {
        if (a === b) return element('td', { class: 'blocked', 'aria-hidden': 'true' });
        const pair = [a.key, b.key];
        const on = active.some((other) => samePair(other, pair));
        const box = element('input', { type: 'checkbox', 'aria-label': `${plainMarkup(a.source)} and ${plainMarkup(b.source)} never overlap` });
        box.checked = on;
        box.addEventListener('change', () => {
          const next = activePairs().filter((other) => !samePair(other, pair));
          if (box.checked) next.push(pair);
          state.gaps = next.length ? next : 'none';
          renderPairs();
          redraw();
        });
        return element('td', {}, [box]);
      });
      matrix.append(element('tr', {}, [nameText(element('th', { scope: 'row' }), a.source), ...cells]));
    }
    body.append(matrix);
  };

  const renderGrid = () => {
    grid.replaceChildren();
    // Analog values need wider slots; each row's, so the columns line up.
    grid.classList.toggle('has-analog', rows.some((row) => row.analog));
    const n = length();
    state.cursor.slot = Math.min(state.cursor.slot, n);
    rows.forEach((row, r) => {
      const name = nameText(element('span', { class: 'timing-grid-name' }), row.source);
      if (row.follows) name.title = `${plainMarkup(baseOf(row).source)} inverted`;
      else if (row.signal) name.title = 'Rename (double-click)';
      name.addEventListener('click', () => pickRow(r));
      name.addEventListener('dblclick', () => editName(r, name));
      const swatch = colorSwatch(row.color, `${plainMarkup(row.source)}: color`, (token) => {
        row.color = token;
        change();
      });
      const cells = element('span', { class: `timing-grid-row${row.follows ? ' follows' : ''}` });
      for (let slot = 0; slot < n; slot += 1) {
        const level = shown(row, slot);
        const here = state.cursor.row === r && state.cursor.slot === slot;
        // An analog slot shows its value as a fill from the bottom (or,
        // below zero, down from the middle) and as a number.
        const cell = row.bus
          ? element('span', { class: `timing-cell bus${slot > 0 && level !== shown(row, slot - 1) ? ' changes' : ''}${here ? ' cursor' : ''}`, role: 'gridcell', title: row.words[level] || level, text: level })
          : row.analog
          ? element('span', {
            class: `timing-cell analog${level === '' ? ' unset' : ''}${Number(level) < 0 ? ' negative' : ''}${here ? ' cursor' : ''}`, role: 'gridcell', title: level === '' ? 'not set' : level,
            style: `--v: ${Math.abs(Number(level))}`,
            text: here && state.entry !== null ? `${state.entry}▏` : String(level).replace(/^(-?)0\./, '$1.'),
          })
          : element('span', { class: `timing-cell level-${level}${here ? ' cursor' : ''}`, role: 'gridcell' });
        cell.addEventListener('mousedown', (event) => {
          event.preventDefault();
          state.cursor = { row: r, slot };
          grid.focus();
          // A click flips a digital slot; an analog or bus one it picks.
          if (row.analog || row.bus) renderGrid();
          else setCell(level === '1' ? '0' : '1');
        });
        edgeHandle(cell, r, slot);
        cells.append(cell);
      }
      // After the last slot, an empty cell to type a new one into.
      const typingHere = state.cursor.row === r && state.cursor.slot === n;
      const add = element('span', {
        class: `timing-cell new${row.analog ? ' analog' : ''}${typingHere ? ' cursor' : ''}`, title: 'Add a slot',
        ...(typingHere && state.entry !== null ? { text: `${state.entry}▏` } : {}),
      });
      add.addEventListener('mousedown', (event) => {
        event.preventDefault();
        state.cursor = { row: r, slot: n };
        grid.focus();
        renderGrid();
      });
      edgeHandle(add, r, n);
      cells.append(add);
      const edge = (arrow, cells) => (cells ? `${arrow}${cells > 0 ? '+' : '−'}${Math.abs(cells)}` : '');
      const shift = element('span', {
        class: 'timing-shift',
        text: [edge('↓', row.shift.fall), edge('↑', row.shift.rise)].filter(Boolean).join(' '),
        title: row.shift.fall || row.shift.rise
          ? `Falls ${Math.abs(row.shift.fall)} cell${Math.abs(row.shift.fall) === 1 ? '' : 's'} ${row.shift.fall < 0 ? 'early' : 'late'}, rises ${Math.abs(row.shift.rise)} ${row.shift.rise < 0 ? 'early' : 'late'} ([ ] and { } move them)`
          : 'Edges on the slot boundaries ([ ] move the falls, { } the rises)',
      });
      grid.append(element('div', { class: 'timing-grid-line' }, [element('span', { class: 'timing-grid-label' }, [swatch, name]), cells, shift]));
    });
    syncCursor();
  };

  // The controls that follow the cursor: its slot, the value there, and the
  // actions of its row.
  function syncCursor() {
    const n = length();
    const { slot } = state.cursor;
    const cursorRow = rows[state.cursor.row];
    setText(slotText, !rows.length ? 'No rows yet: add a signal below'
      : slot < n ? `Slot ${slot + 1} of ${n}${state.notes.breaks.some((item) => item.at === slot) ? ', broken' : ''}` : `New slot ${n + 1}`);
    slotBack.disabled = !rows.length || slot === 0;
    slotNext.disabled = !rows.length || slot >= n;
    const typed = !!(cursorRow?.analog || cursorRow?.bus);
    const level = cursorRow && slot < n ? shown(cursorRow, slot) : '';
    levelButtons.hidden = !cursorRow || typed;
    lowButton.setAttribute('aria-pressed', String(level === '0'));
    highButton.setAttribute('aria-pressed', String(level === '1'));
    valueInput.hidden = !typed;
    valueInput.placeholder = cursorRow?.bus ? 'a' : 'not set';
    if (!valueFor) valueInput.value = level;
    removeRow.disabled = !cursorRow?.signal;
    renameButton.disabled = !cursorRow?.signal;
    analogButton.disabled = !cursorRow?.signal;
    analogButton.setAttribute('aria-pressed', String(!!cursorRow?.analog));
    busButton.disabled = !cursorRow?.signal;
    busButton.setAttribute('aria-pressed', String(!!cursorRow?.bus));
    leadButton.setAttribute('aria-pressed', String(state.lead));
    holdButton.disabled = !cursorRow?.analog;
    holdButton.setAttribute('aria-pressed', String(!!cursorRow?.hold));
    tallerButton.disabled = !cursorRow || (cursorRow.height || 2) >= MAX_ROW_CELLS;
    shorterButton.disabled = !cursorRow || (cursorRow.height || 2) <= 2;
    for (const button of edgeButtons) button.disabled = !cursorRow || !!cursorRow.analog || !!cursorRow.bus;
    renderWords();
  }

  /** Put the cursor on a row and change no slot. The row stays in place, so
   *  the second click of a double-click lands on the same name. */
  const pickRow = (r) => {
    if (state.entry !== null) {
      state.entry = null;
      renderGrid();
    }
    state.cursor.row = r;
    grid.querySelector('.timing-cell.cursor')?.classList.remove('cursor');
    grid.querySelectorAll('.timing-grid-row')[r]?.children[state.cursor.slot]?.classList.add('cursor');
    syncCursor();
  };

  // A double-click on a signal's name edits it in place. Enter or a click
  // elsewhere sets the new name, and Esc keeps the old one. A switch
  // phase takes its name from its switches.
  function editName(r, name) {
    const row = rows[r];
    if (!row) return;
    if (!row.signal) {
      status.textContent = `${plainMarkup(row.source)} is a switch phase. Its name comes from its switches. Change the phase of the switches.`;
      return;
    }
    const input = element('input', { type: 'text', class: 'timing-grid-name-input', value: row.source, spellcheck: 'false', 'aria-label': 'Signal name', size: String(Math.max(4, row.source.length + 1)) });
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      if (keep || !renameRow(r, input.value)) renderGrid();
      grid.focus();
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') { event.preventDefault(); finish(false); }
      if (event.key === 'Escape') { event.preventDefault(); finish(true); }
    });
    input.addEventListener('blur', () => finish(false));
    name.replaceWith(input);
    input.focus();
    input.select();
  }
  // A new name for a signal row (renameTimingSignal): its wave, its color,
  // and the arrows, marks and spans on it go with it. One undo step.
  // Returns whether the editor read the design again.
  const renameRow = (r, text) => {
    const row = rows[r];
    const source = text.trim();
    if (!row || source === row.source) return false;
    const start = snapshot();
    try {
      renameTimingSignal(editor.circuit, row.source, source);
    } catch (err) {
      status.textContent = err.message;
      return false;
    }
    status.textContent = '';
    if (snapshot() === start) return false;
    recordHistoryEntry(start, true, 'none');
    markModelChanged();
    state.session = null;
    reread();
    render();
    return true;
  };

  // Each bus row's values, a field per letter for what it stands for. The
  // fields stay in place when the letters do, so typing in one survives a
  // redraw and Tab reaches the next.
  const wordsBox = element('div', { class: 'timing-section timing-words' });
  let wordsShown = null;
  function renderWords() {
    const buses = rows.filter((row) => row.bus).map((row) => ({ row, symbols: [...new Set(row.wave)] }));
    wordsBox.hidden = !buses.length;
    const shape = JSON.stringify(buses.map(({ row, symbols }) => [row.key, symbols]));
    if (shape === wordsShown) {
      for (const input of wordsBox.querySelectorAll('input')) if (input !== document.activeElement) input.value = input.wordOf.row.words[input.wordOf.symbol] || '';
      return;
    }
    wordsShown = shape;
    wordsBox.replaceChildren(element('span', { class: 'timing-pairs-title', text: 'Bus values' }), element('div', { class: 'timing-words-body' }, buses.flatMap(({ row, symbols }) => [
      nameText(element('span', { class: 'timing-words-name' }), row.source),
      element('div', { class: 'timing-words-row' }, symbols.map((symbol) => {
        const input = element('input', { type: 'text', value: row.words[symbol] || '', placeholder: symbol, spellcheck: 'false', 'aria-label': `${plainMarkup(row.source)} value ${symbol}` });
        input.wordOf = { row, symbol };
        input.addEventListener('change', () => {
          const word = input.value.trim();
          if (word) row.words[symbol] = word;
          else delete row.words[symbol];
          redraw();
        });
        input.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          input.blur();
          grid.focus();
        });
        return element('label', {}, [element('span', { text: symbol }), input]);
      })),
    ])));
  }

  // An edge between two slots, where the row changes level: a click puts
  // the cursor on it (without flipping the slot), or ends the arrow or span
  // begun at another.
  function edgeHandle(cell, r, at) {
    if (!hasEdge(r, at)) return;
    const ref = edgeRef(r, at);
    const pending = state.pending && sameEdge(state.pending.from, ref);
    const handle = element('span', {
      class: `timing-edge${usesEdge(ref) ? ' used' : ''}${pending ? ' pending' : ''}`,
      title: state.pending ? `${edgeName(ref)}: click to end the ${state.pending.kind} here` : `${edgeName(ref)}: click to pick this edge (a arrow, m mark, s span)`,
    });
    handle.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      state.cursor = { row: r, slot: at };
      grid.focus();
      if (state.pending) noteAt(state.pending.kind);
      else renderGrid();
    });
    cell.append(handle);
  }

  const change = () => { renderGrid(); renderPairs(); redraw(); };

  // Arrows, marks and spans: `kind` at the edge under the cursor. A mark
  // goes on (or comes off) immediately; an arrow or a span begins there and
  // ends at the next edge picked the same way.
  const noteAt = (kind) => {
    const { row: r, slot } = state.cursor;
    if (!rows[r]) return;
    if (kind === 'break') {
      breakAt(slot);
      return;
    }
    const ref = edgeRef(r, slot);
    if (!hasEdge(r, slot)) {
      status.textContent = `${plainMarkup(rows[r].source)} has no edge at the start of slot ${slot + 1}. Put the cursor on a slot where the row changes level at the start.`;
      return;
    }
    status.textContent = '';
    if (kind === 'mark') {
      const at = state.notes.marks.findIndex((mark) => sameEdge(mark, ref));
      if (at >= 0) state.notes.marks.splice(at, 1);
      else state.notes.marks.push(ref);
      state.pending = null;
    } else if (!state.pending || state.pending.kind !== kind) {
      state.pending = { kind, from: ref };
      renderGrid();
      renderNotes();
      return;
    } else {
      const { from } = state.pending;
      state.pending = null;
      if (sameEdge(from, ref)) {
        status.textContent = `${kind === 'arrow' ? 'An arrow' : 'A span'} must go between two different edges. Select a different edge.`;
        renderGrid();
        renderNotes();
        return;
      }
      const list = kind === 'arrow' ? state.notes.arrows : state.notes.spans;
      if (!list.some((item) => sameEdge(item.from, from) && sameEdge(item.to, ref))) list.push(kind === 'arrow' ? { from, to: ref } : { from, to: ref, text: '' });
    }
    change();
    // A new span asks for its text.
    if (kind === 'span') notesBox.querySelector('.timing-note:last-of-type input')?.focus();
  };
  // A break in the cursor's slot: through each row, then through each row,
  // then none.
  const breakAt = (slot) => {
    if (slot >= length()) {
      status.textContent = 'A break goes in a slot: put the cursor on one';
      return;
    }
    status.textContent = '';
    state.pending = null;
    const index = state.notes.breaks.findIndex((item) => item.at === slot);
    const cut = state.notes.breaks[index];
    if (!cut) state.notes.breaks.push({ at: slot });
    else if (!cut.rows) state.notes.breaks[index] = { at: slot, rows: true };
    else state.notes.breaks.splice(index, 1);
    change();
  };
  const cancelPending = () => {
    if (!state.pending) return false;
    state.pending = null;
    renderGrid();
    renderNotes();
    return true;
  };
  // Slots inserted or removed move the edges after them along.
  const moveEdges = (from, by) => {
    const move = (ref) => (ref.at > from ? { ...ref, at: ref.at + by } : ref);
    state.notes.marks = state.notes.marks.map(move);
    state.notes.arrows = state.notes.arrows.map((item) => ({ ...item, from: move(item.from), to: move(item.to) }));
    state.notes.spans = state.notes.spans.map((item) => ({ ...item, from: move(item.from), to: move(item.to) }));
    // A break goes with its slot.
    state.notes.breaks = state.notes.breaks.filter((item) => by > 0 || item.at !== from).map((item) => (item.at > from ? { ...item, at: item.at + by } : item));
    if (state.pending) state.pending = { ...state.pending, from: move(state.pending.from) };
  };
  const notesBox = element('div', { class: 'timing-section timing-notes' });
  function renderNotes() {
    notesBox.replaceChildren();
    let missing = [];
    try { missing = timingMissing(editor.circuit); } catch { /* the status says why */ }
    const list = element('div', { class: 'timing-note-list' });
    const item = (kind, index, text, extra = []) => {
      const gone = missing.some((m) => m.kind === kind && m.index === index);
      const remove = element('button', { type: 'button', class: 'icon-button', 'aria-label': `Remove the ${kind}`, title: `Remove the ${kind}` }, [buttonIcon('trash')]);
      remove.addEventListener('click', () => {
        state.notes[`${kind}s`].splice(index, 1);
        change();
        grid.focus();
      });
      list.append(element('div', { class: `timing-note${gone ? ' missing' : ''}`, title: gone ? 'Its edge has gone; it is drawn again when the edge comes back' : '' }, [
        element('span', { class: 'timing-note-kind', text: kind }),
        element('span', { class: 'timing-note-edges', text }),
        ...extra,
        remove,
      ]));
    };
    // An arrow's, a mark's or a span's color, as a row's.
    const swatchFor = (note, label) => colorSwatch(note.color, label, (token) => {
      if (token) note.color = token; else delete note.color;
      change();
    });
    // The text of an arrow or a span. The user types it in place.
    const textField = (note, placeholder, label) => {
      const input = element('input', { type: 'text', value: note.text || '', placeholder, 'aria-label': label, spellcheck: 'false' });
      input.addEventListener('change', () => { note.text = input.value.trim(); redraw(); });
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        input.blur();
        grid.focus();
      });
      return input;
    };
    state.notes.arrows.forEach((arrow, index) => item('arrow', index, `${edgeName(arrow.from)} → ${edgeName(arrow.to)}`, [textField(arrow, 'text (optional)', 'Arrow text'), swatchFor(arrow, `Arrow ${index + 1}: color`)]));
    state.notes.marks.forEach((mark, index) => item('mark', index, edgeName(mark), [swatchFor(mark, `Mark ${index + 1}: color`)]));
    state.notes.spans.forEach((span, index) => item('span', index, `${edgeName(span.from)} ↔ ${edgeName(span.to)}`, [textField(span, 'text, for example $t_{su}$', 'Span text'), swatchFor(span, `Span ${index + 1}: color`)]));
    state.notes.breaks.forEach((cut, index) => {
      const each = element('button', { type: 'button', text: 'Each row', 'aria-pressed': String(!!cut.rows) });
      each.addEventListener('click', () => {
        state.notes.breaks[index] = cut.rows ? { at: cut.at } : { at: cut.at, rows: true };
        change();
        grid.focus();
      });
      item('break', index, `slot ${cut.at + 1}`, [element('div', { class: 'segmented' }, [each])]);
    });
    const hint = state.pending
      ? `${state.pending.kind === 'arrow' ? 'Arrow' : 'Span'} from ${edgeName(state.pending.from)}: pick the other edge (${state.pending.kind === 'arrow' ? 'a' : 's'} at the cursor, or click it) · click ${state.pending.kind === 'arrow' ? 'Arrow' : 'Span'} again to cancel (Esc)`
      : !state.notes.arrows.length && !state.notes.marks.length && !state.notes.spans.length && !state.notes.breaks.length ? 'Click an edge to annotate it' : '';
    notesBox.append(
      element('span', { class: 'timing-pairs-title', text: 'Annotations' }),
      element('div', { class: 'timing-dialog-options' }, [
        element('div', { class: 'segmented', role: 'group', 'aria-label': 'Annotations' }, [
          noteButton('Arrow', 'Arrow (a)', 'arrow'),
          noteButton('Mark', 'Mark (m)', 'mark'),
          noteButton('Span', 'Span (s)', 'span'),
          noteButton('Break', 'Break (b)', 'break'),
        ]),
      ]),
      ...(hint ? [element('p', { class: 'timing-note-hint', text: inputHint(hint) })] : []),
      list,
    );
  }
  function noteButton(text, title, kind) {
    const node = element('button', { type: 'button', text, title, 'aria-pressed': String(state.pending?.kind === kind) });
    node.addEventListener('click', () => {
      grid.focus();
      // Pressed again at the edge where it began, the button lets go of it.
      const { row, slot } = state.cursor;
      if (state.pending?.kind === kind && rows[row] && sameEdge(state.pending.from, edgeRef(row, slot))) cancelPending();
      else noteAt(kind);
    });
    return node;
  }
  const setCell = (level, { advance = false } = {}) => {
    const row = rows[state.cursor.row];
    if (!row) return;
    // A value between the levels makes a signal analog; a switch phase
    // stays 1 or 0, as its switches are.
    if (!['0', '1'].includes(level) && !row.analog && !row.bus) {
      if (!row.signal) {
        status.textContent = `${plainMarkup(row.source)} is a switch phase. Its slots can only be 1 or 0. For an analog row, add a signal.`;
        return;
      }
      if (level === '') return;
      makeAnalog(row);
    }
    detach(row);
    settle();
    // The empty cell after the last slot adds a slot: each other row holds
    // its last level into it, an analog row leaves it unset.
    if (state.cursor.slot >= length()) for (const r of rows) if (!r.follows) r.wave.push(r.analog ? '' : r.wave.at(-1) ?? '0');
    row.wave[state.cursor.slot] = level;
    if (advance) state.cursor.slot = Math.min(state.cursor.slot + 1, length());
    change();
  };
  // A row made analog keeps its levels as values, unless it is low
  // throughout (a new signal): then no slot is set.
  const makeAnalog = (row) => {
    settle();
    row.analog = true;
    if (row.wave.every((value) => value === '0')) row.wave = row.wave.map(() => '');
  };
  // A signal of the diagram's own, with no switch: low throughout to
  // start with, as long as the other rows.
  const addSignal = (name) => {
    const source = name.trim();
    if (!source) return false;
    const key = phaseKey(source);
    if (rows.some((row) => samePhase(row.key, key))) {
      status.textContent = `the diagram has ${source} already`;
      return false;
    }
    settle();
    rows.push({ key, source, signal: true, follows: false, wave: Array.from({ length: rows.length ? length() : EMPTY_SIGNAL_SLOTS }, () => '0'), shift: { fall: 0, rise: 0 } });
    state.cursor = { row: rows.length - 1, slot: 0 };
    change();
    return true;
  };
  const removeSignal = () => {
    const row = rows[state.cursor.row];
    if (!row?.signal) return;
    rows.splice(state.cursor.row, 1);
    // What sat on its edges goes with it.
    const on = (ref) => samePhase(ref.row, row.key);
    state.notes.marks = state.notes.marks.filter((mark) => !on(mark));
    state.notes.arrows = state.notes.arrows.filter((item) => !on(item.from) && !on(item.to));
    state.notes.spans = state.notes.spans.filter((item) => !on(item.from) && !on(item.to));
    state.gaps = rowPairs(state.gaps);
    if (state.pending && on(state.pending.from)) state.pending = null;
    // A complement that followed it keeps the wave it showed.
    for (const other of rows) {
      if (other.baseKey !== undefined && samePhase(other.baseKey, row.key)) {
        if (other.follows) other.wave = Array.from({ length: length() }, (_, i) => ({ 0: '1', 1: '0' })[at(row, i)]);
        other.follows = false;
        other.baseKey = undefined;
      }
    }
    state.cursor.row = Math.max(0, Math.min(state.cursor.row, rows.length - 1));
    change();
  };
  // Move the cursor row up (-1) or down a row; the order is the diagram's.
  const moveRow = (by) => {
    const from = state.cursor.row;
    const to = from + by;
    if (to < 0 || to >= rows.length) return;
    [rows[from], rows[to]] = [rows[to], rows[from]];
    state.cursor.row = to;
    change();
  };
  // Move the cursor row's falling or rising edges a cell earlier (-1) or later.
  const shiftEdge = (edge, by) => {
    const row = rows[state.cursor.row];
    if (!row || row.analog || row.bus) return;
    row.shift = { ...row.shift, [edge]: Math.max(-MAX_EDGE_SHIFT, Math.min(MAX_EDGE_SHIFT, row.shift[edge] + by)) };
    change();
  };
  // At the empty cell after the end, these act on the last slot.
  const cursorSlot = () => Math.min(state.cursor.slot, length() - 1);
  const repeatSlot = () => {
    settle();
    const slot = cursorSlot();
    for (const row of rows) if (!row.follows) row.wave.splice(slot + 1, 0, row.wave[slot]);
    moveEdges(slot, 1);
    state.cursor.slot = slot + 1;
    change();
  };
  // Repeat the whole sequence one time, each row's wave copied after itself,
  // for a second period to edit afterwards.
  const repeatSequence = () => {
    settle();
    const n = length();
    for (const row of rows) if (!row.follows) row.wave = [...row.wave, ...row.wave];
    state.cursor.slot = Math.min(state.cursor.slot + n, length());
    change();
  };
  const removeSlot = () => {
    settle();
    if (length() <= 1) return;
    const slot = cursorSlot();
    for (const row of rows) if (!row.follows) row.wave.splice(slot, 1);
    moveEdges(slot, -1);
    state.cursor.slot = Math.min(slot, length() - 1);
    change();
  };
  // A number typed into a slot: `.` or `-` begins it (F2 with the slot's
  // own value), digits go on, and the next key sets it -- Enter, Tab or
  // Space and moving on, an arrow and going that way; Esc drops it.
  const commitEntry = ({ advance }) => {
    const text = state.entry;
    state.entry = null;
    // Nothing typed (F2, then erased) unsets an analog slot.
    if (text === '' && rows[state.cursor.row]?.analog) {
      setCell('', { advance });
      return;
    }
    let value;
    try {
      value = parseTimingValue(text);
    } catch (err) {
      status.textContent = err.message;
      renderGrid();
      return;
    }
    setCell(String(value), { advance });
  };
  const onEntryKey = (event) => {
    const key = event.key;
    if (/^[0-9]$/.test(key) || (key === '.' && !state.entry.includes('.')) || (key === '-' && state.entry === '')) state.entry += key;
    else if (key === 'Backspace') state.entry = state.entry.slice(0, -1);
    else if (key === 'Escape') state.entry = null;
    else if (['Enter', 'Tab', ' '].includes(key)) commitEntry({ advance: true });
    else if (key.startsWith('Arrow') || key === 'Home' || key === 'End') {
      commitEntry({ advance: false });
      return false;
    } else return true;
    event.preventDefault();
    event.stopPropagation();
    renderGrid();
    return true;
  };
  grid.addEventListener('keydown', (event) => {
    // A character with Ctrl or Cmd is a key of the browser or the editor
    // (with Alt too, it is a character of the keyboard's layout).
    if (event.key.length === 1 && (event.ctrlKey || event.metaKey) && !event.altKey) return;
    // A number being typed takes its keys; one it does not take (an arrow)
    // sets it and goes on to do what it does.
    if (state.entry !== null && onEntryKey(event)) return;
    if ((event.key === '.' || event.key === '-' || event.key === 'F2') && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const current = rows[state.cursor.row];
      if (!current || current.bus) return;
      event.preventDefault();
      state.entry = event.key === 'F2' ? (current.analog && state.cursor.slot < length() ? at(current, state.cursor.slot) : '') : event.key;
      renderGrid();
      return;
    }
    const { row, slot } = state.cursor;
    // In a bus row a letter or digit is that slot's value.
    if (rows[row]?.bus && /^[A-Za-z0-9]$/.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      setCell(event.key, { advance: true });
      return;
    }
    const move = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
    if (move && event.altKey && move[0]) {
      moveRow(move[0]);
    } else if (move) {
      state.cursor = { row: Math.max(0, Math.min(rows.length - 1, row + move[0])), slot: Math.max(0, Math.min(length(), slot + move[1])) };
      renderGrid();
    } else if (event.key === 'Home' || event.key === 'End') {
      state.cursor.slot = event.key === 'Home' ? 0 : length();
      renderGrid();
    } else if (['0', '1', 'h', 'H', 'l', 'L'].includes(event.key)) {
      setCell({ h: '1', H: '1', l: '0', L: '0' }[event.key] || event.key, { advance: true });
    } else if (event.key === ' ' && rows[row] && !rows[row].analog && !rows[row].bus) {
      setCell(shown(rows[row], Math.min(slot, length() - 1)) === '1' ? '0' : '1');
    } else if (['[', ']', '{', '}'].includes(event.key)) {
      shiftEdge(event.key === '[' || event.key === ']' ? 'fall' : 'rise', event.key === '[' || event.key === '{' ? -1 : 1);
    } else if (event.key === '+' || event.key === 'Insert') {
      repeatSlot();
    } else if (event.key === '*') {
      repeatSequence();
    } else if (['a', 'm', 's', 'b'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
      noteAt({ a: 'arrow', m: 'mark', s: 'span', b: 'break' }[event.key]);
    } else if (event.key === 'Delete' && event.shiftKey) {
      removeSlot();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      // Clears the cell: an analog value unset, a slot low, a bus slot the
      // value before it.
      if (slot < length()) setCell(rows[row]?.bus ? (slot > 0 ? at(rows[row], slot - 1) : 'a') : rows[row]?.analog ? '' : '0');
    } else return;
    event.preventDefault();
  });

  // A key that moved the cursor (or typed past the edge) scrolls it into view.
  grid.addEventListener('keydown', () => {
    grid.querySelector('.timing-cell.cursor')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  // Under the grid, the cursor for a finger: it goes along the slots with no
  // change to them, and sets a slot's level or value.
  const moveSlot = (by) => {
    state.cursor.slot = Math.max(0, Math.min(length(), state.cursor.slot + by));
    renderGrid();
    grid.querySelector('.timing-cell.cursor')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  const slotText = element('span', { class: 'segmented-label timing-grid-foot', 'aria-live': 'polite' });
  const slotBack = button('Slot before', 'The slot before (←)', () => moveSlot(-1), { icon: 'chevron-left' });
  const slotNext = button('Slot after', 'The slot after (→)', () => moveSlot(1), { icon: 'chevron-right' });
  const lowButton = button('Low', 'Low (0)', () => setCell('0'));
  const highButton = button('High', 'High (1)', () => setCell('1'));
  const levelButtons = segmented('Level of the slot', [lowButton, highButton]);
  const valueInput = element('input', { type: 'text', class: 'timing-value', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Value of the slot', title: 'Value of the slot (Enter goes to the next slot)' });
  // The slot that the text in the field is for: a click elsewhere in the
  // grid moves the cursor before the field gives up its text.
  let valueFor = null;
  const commitValue = ({ advance }) => {
    if (!valueFor) return;
    const back = state.cursor;
    const text = valueInput.value.trim();
    state.cursor = valueFor;
    valueFor = null;
    const bus = !!rows[state.cursor.row]?.bus;
    if (!bus) {
      state.entry = text;
      commitEntry({ advance });
    } else if (/^[A-Za-z0-9]$/.test(text)) setCell(text, { advance });
    else status.textContent = 'A bus value is one letter or digit. Its text goes under Bus values.';
    if (!advance) state.cursor = back;
    renderGrid();
  };
  valueInput.addEventListener('input', () => { valueFor ||= { ...state.cursor }; });
  valueInput.addEventListener('blur', () => commitValue({ advance: false }));
  valueInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && valueFor) {
      event.preventDefault();
      event.stopPropagation();
      valueFor = null;
      renderGrid();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (valueFor) commitValue({ advance: true });
    else moveSlot(1);
    valueInput.select();
  });

  const slotInput = element('input', { type: 'number', min: '1', max: '64', step: '1', value: String(state.slot), 'aria-label': 'Slot width in cells' });
  slotInput.addEventListener('change', () => { state.slot = Math.max(1, Math.round(Number(slotInput.value)) || DEFAULT_SLOT_CELLS); redraw(); });
  // A button; with `icon` an icon-only one (its text the accessible name).
  function button(text, title, action, { icon = null, className = '' } = {}) {
    const node = element('button', { type: 'button', title, class: `${icon ? 'icon-button' : ''} ${className}`.trim() || undefined, ...(icon ? { 'aria-label': text } : { text }) });
    if (icon) node.prepend(buttonIcon(icon));
    node.addEventListener('click', () => { action(); grid.focus(); });
    return node;
  }
  // A segmented group of icon buttons, as the style panel's.
  function segmented(label, buttons) {
    return element('div', { class: 'segmented', role: 'group', 'aria-label': label }, buttons);
  }
  const fromBeats = button('Read beats', 'Read the waves from the beats', () => {
    rows.forEach((row) => {
      // A signal of the diagram's own has no switches to read.
      if (row.signal) return;
      if (row.baseKey !== undefined) { row.follows = true; row.wave = []; } else row.wave = [...beatTimingBits(editor.circuit, row.key)];
    });
    change();
  });
  // Annotate draws the diagram; after drawn it follows each change where it
  // stands, and Move under drawing puts it where the drawing has room again
  // (after the drawing grew into it, say).
  const annotateButton = button('Annotate', 'Put the timing diagram on the drawing', () => annotate(), { className: 'timing-annotate' });
  const replace = button('Move under drawing', 'Move under the drawing', () => annotate(true), { className: 'timing-place' });
  const syncAnnotate = () => {
    const drawn = !!drawnTimingDiagram(editor.circuit);
    annotateButton.hidden = drawn;
    annotateButton.disabled = !rows.length;
    replace.disabled = !drawn;
    fromBeats.disabled = !editor.circuit.beats.length;
  };
  // The timing is where the beats come from: one beat per state.
  const makeBeats = button('Make beats', 'Make beats from the timing', () => {
    // The beats follow the timing as the editor shows it.
    if (!editor.circuit.timing && rows.length) redraw();
    addPhaseBeats();
  }, { icon: null, className: 'confirm-action' });
  const signalInput = element('input', { type: 'text', placeholder: 'CLK, EN, φs …', 'aria-label': 'New signal name', spellcheck: 'false' });
  const addButton = button('Add signal', 'Add a signal', () => {
    if (addSignal(signalInput.value)) signalInput.value = '';
  }, { icon: 'add' });
  signalInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (addSignal(signalInput.value)) signalInput.value = '';
    grid.focus();
  });
  // One titled group of controls.
  const section = (title, children, className = '') => element('div', { class: `timing-section ${className}`.trim() }, [
    element('span', { class: 'timing-pairs-title', text: title }),
    element('div', { class: 'timing-dialog-options' }, children),
  ]);
  const removeRow = button('Remove row', 'Remove the cursor row', removeSignal, { icon: 'trash' });
  // Its press leaves the focus with the field that it opens.
  const renameButton = element('button', { type: 'button', text: 'Rename', title: 'Rename the cursor row (double-click its name)' });
  renameButton.addEventListener('click', () => editName(state.cursor.row, grid.querySelectorAll('.timing-grid-name')[state.cursor.row]));
  // The cursor row's kind and size: analog (a signal's values from -1 to 1),
  // held through each slot rather than joined straight, and its height.
  const toggleAnalog = () => {
    const row = rows[state.cursor.row];
    if (!row?.signal) return;
    settle();
    if (row.bus) busToDigital(row);
    // Back to digital: each value rounds to the nearer level, one unset low.
    if (row.analog) {
      row.analog = false;
      row.wave = row.wave.map((value) => (value !== '' && Number(value) >= 0.5 ? '1' : '0'));
      row.hold = false;
    } else makeAnalog(row);
    change();
  };
  const analogButton = button('Analog', 'Analog values (.N, F2)', toggleAnalog);
  // A bus row back to digital: its first value low, the others high.
  const busToDigital = (row) => {
    row.bus = false;
    row.wave = row.wave.map((value) => (value === row.wave[0] ? '0' : '1'));
  };
  // A signal to a bus row: its levels become the values a and b.
  const toggleBus = () => {
    const row = rows[state.cursor.row];
    if (!row?.signal) return;
    detach(row);
    settle();
    if (row.bus) busToDigital(row);
    else {
      row.wave = row.wave.map((value) => ((row.analog ? value !== '' && Number(value) >= 0.5 : value === '1') ? 'b' : 'a'));
      Object.assign(row, { bus: true, analog: false, hold: false, words: row.words || {}, shift: { fall: 0, rise: 0 } });
    }
    change();
  };
  const busButton = button('Bus', 'Bus values (a, b, c ...)', toggleBus);
  // The lead-in and lead-out: the waves repeated a little past both ends.
  const leadButton = button('Lead-in', 'Lead-in and lead-out', () => {
    state.lead = !state.lead;
    leadButton.setAttribute('aria-pressed', String(state.lead));
    change();
  });
  leadButton.setAttribute('aria-pressed', String(state.lead));
  const holdButton = button('Hold', 'Hold each value through its slot', () => {
    const row = rows[state.cursor.row];
    if (!row?.analog) return;
    row.hold = !row.hold;
    change();
  });
  const resize = (by) => {
    const row = rows[state.cursor.row];
    if (!row) return;
    row.height = Math.max(2, Math.min(MAX_ROW_CELLS, (row.height || 2) + by));
    change();
  };
  const tallerButton = button('Taller', 'Taller row', () => resize(2));
  const shorterButton = button('Shorter', 'Shorter row', () => resize(-2));
  // Edge shifts move a digital row's edges; an analog row has none.
  const edgeButtons = [];
  const edgeButton = (...args) => {
    const node = button(...args);
    edgeButtons.push(node);
    return node;
  };
  const close = () => {
    const focused = dialog.contains(document.activeElement);
    timingEditor?.window.dispose();
    timingEditor?.dialog.remove();
    timingEditor = null;
    syncTimingToggle();
    if (focused) canvasEl.focus({ preventScroll: true });
  };
  // A floating window over the drawing (floating-window.js), not a modal:
  // the diagram stays in view as it is edited.
  const dialog = element('section', { class: 'floating-window timing-dialog', 'data-editor-edge': 'right', 'aria-labelledby': 'timing-window-title' }, [
    element('header', { class: 'floating-window-header' }, [
      element('h2', { id: 'timing-window-title', class: 'floating-window-title', text: 'Timing diagram' }),
      element('button', { type: 'button', class: 'floating-window-close', 'aria-label': 'Close the timing diagram', title: 'Close (Shift+K)', text: '×' }),
    ]),
    element('div', { class: 'timing-dialog-body' }, [
      element('p', { class: 'timing-dialog-legend', text: 'Each row is a phase or a signal. Each column is a slot. Click a slot to change it.' }),
      grid,
      element('div', { class: 'timing-dialog-options timing-cursor' }, [segmented('Cursor', [slotBack, slotText, slotNext]), levelButtons, valueInput]),
      element('details', { class: 'timing-keys' }, [
        element('summary', { text: 'Keyboard' }),
        element('div', { class: 'timing-key-list' }, TIMING_KEYS.map(([keys, text]) => element('div', { class: 'help-row' }, [
          helpKeyNodes(platformKeys(keys)),
          element('span', { class: 'help-description', text }),
        ]))),
      ]),
      section('Slots', [
        segmented('Slots', [
          button('Add a slot', 'Add a slot (+)', repeatSlot, { icon: 'add' }),
          button('Remove the slot', 'Remove the slot (Shift+Delete)', removeSlot, { icon: 'minus' }),
          button('Repeat the sequence', 'Repeat the sequence (*)', repeatSequence, { icon: 'repeat' }),
        ]),
        element('label', { class: 'timing-width', title: 'Slot width in grid cells' }, [slotInput, element('span', { text: 'cells each' })]),
        leadButton,
      ]),
      section('Cursor row', [
        segmented('Falling edges', [
          edgeButton('Fall earlier', 'Falling edges a cell earlier ([)', () => shiftEdge('fall', -1), { icon: 'chevron-left' }),
          element('span', { class: 'segmented-label', 'aria-hidden': 'true' }, [buttonIcon('edge-fall')]),
          edgeButton('Fall later', 'Falling edges a cell later (])', () => shiftEdge('fall', 1), { icon: 'chevron-right' }),
        ]),
        segmented('Rising edges', [
          edgeButton('Rise earlier', 'Rising edges a cell earlier ({)', () => shiftEdge('rise', -1), { icon: 'chevron-left' }),
          element('span', { class: 'segmented-label', 'aria-hidden': 'true' }, [buttonIcon('edge-rise')]),
          edgeButton('Rise later', 'Rising edges a cell later (})', () => shiftEdge('rise', 1), { icon: 'chevron-right' }),
        ]),
        segmented('Row order', [
          button('Move up', 'Move the row up (Alt+↑)', () => moveRow(-1), { icon: 'chevron-up' }),
          button('Move down', 'Move the row down (Alt+↓)', () => moveRow(1), { icon: 'chevron-down' }),
        ]),
        segmented('Row height', [tallerButton, shorterButton]),
        segmented('Analog', [analogButton, holdButton]),
        busButton,
      ]),
      section('Signals', [element('div', { class: 'timing-signal-field' }, [signalInput, addButton]), renameButton, removeRow], 'timing-signal-controls'),
      wordsBox,
      pairsBox,
      notesBox,
      status,
      // The diagram on the drawing, then the two ways between the timing
      // and the beats, each said one time.
      element('div', { class: 'timing-beats' }, [
        element('div', { class: 'timing-beats-actions timing-draw-actions' }, [annotateButton, replace]),
        element('p', { class: 'timing-beats-note', text: 'Each beat closes the switches whose phase is high.' }),
        element('div', { class: 'timing-beats-actions' }, [element('span', { class: 'timing-beats-spacer' }), fromBeats, makeBeats]),
      ]),
    ]),
  ]);
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    // Undo and redo work here as on the drawing (a field keeps its own).
    const mod = (event.ctrlKey || event.metaKey) && !event.altKey;
    if (mod && event.target.tagName !== 'INPUT' && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.key.toLowerCase() === 'y' || event.shiftKey) redo();
      else undo();
      return;
    }
    // Shift+K closes it again, except when typing a number.
    if (event.key === 'Escape' && cancelPending()) {
      event.preventDefault();
    } else if (event.key === 'Escape' || (event.key === 'K' && !event.ctrlKey && !event.metaKey && !event.altKey && event.target.tagName !== 'INPUT')) {
      event.preventDefault();
      close();
    }
  });
  renderGrid();
  renderPairs();
  renderNotes();
  canvasEl.closest('.canvas-pane').append(dialog);
  /** The drawing changed, not by this editor: read it again. */
  const follow = () => {
    if (state.seen?.circuit === editor.circuit && state.seen.revision === editor.modelRevision) return;
    reread();
  };
  /** Read the design's timing again, and show it. */
  function reread() {
    try {
      readDesign();
    } catch (err) {
      status.textContent = err.message;
      state.seen = { circuit: editor.circuit, revision: editor.modelRevision };
      return;
    }
    slotInput.value = String(state.slot);
    renderGrid();
    renderPairs();
    renderNotes();
    syncAnnotate();
  }
  timingEditor = { dialog, grid, close, follow, window: floatingWindow(dialog, { key: 'timing', onClose: close, help: 'timing' }) };
  timingEditor.window.place();
  syncTimingToggle();
  syncAnnotate();
  grid.focus();
}

/** Context-menu items for beats: show/hide, switch position. */
export function appendBeatContextItems(group, target) {
  if (target.kind === 'component' && switchState(target.value)) {
    const index = activeBeatIndex();
    const state = index === null ? switchState(target.value) : switchStateAt(editor.circuit, target.value.refdes, index);
    const where = index === null ? '' : ' from this beat';
    appendContextItem(group, `${state === 'closed' ? 'Open' : 'Close'} ${switchPhase(target.value) ? switchGroupName(target.value) : 'switch'}${where}`, flipSelectedSwitches, { shortcut: 's' });
  }
  const index = activeBeatIndex();
  if (index === null || (target.kind !== 'component' && target.kind !== 'label')) return;
  const ids = beatSelectionIds();
  if (!ids.length) return;
  const view = resolveBeat(editor.circuit, index);
  const all = (presence) => ids.every((id) => beatPresence(view, id) === presence);
  appendContextItem(group, all('hide') ? 'Show from this beat' : 'Hide from this beat', () => toggleSelectionInBeat('hide'), { shortcut: 'h' });
  appendContextItem(group, all('dim') ? 'Undim from this beat' : 'Dim from this beat', () => toggleSelectionInBeat('dim'), { shortcut: 'Shift+H' });
}

// ----- presenting --------------------------------------------------------------

export function openPresenter(start = activeBeatIndex() ?? 0) {
  if (!presenterEl) return;
  if (!editor.circuit.beats.length) {
    logLine('There are no beats to present. Press + to add a beat.', 'status');
    return;
  }
  closeComponentContextMenu();
  editor.presenter = { index: Math.max(0, Math.min(start, editor.circuit.beats.length - 1)), blank: false, fullscreen: false };
  presenterEl.hidden = false;
  presenterEl.focus({ preventScroll: true });
  const request = presenterEl.requestFullscreen?.();
  request?.then(() => { if (editor.presenter) editor.presenter.fullscreen = true; }).catch(() => {});
  showPresenterFrame(false);
  showPresenterBar();
}

function closePresenter() {
  if (!editor.presenter) return;
  clearTimeout(presenterBarTimer);
  presenterEl.classList.remove('sketching', 'erasing', 'bar-shown');
  const { index } = editor.presenter;
  editor.presenter = null;
  presenterEl.hidden = true;
  presenterStageEl.replaceChildren();
  if (document.fullscreenElement === presenterEl) document.exitFullscreen?.().catch(() => {});
  // Come back to the beat the talk stopped at.
  setActiveBeat(index < editor.circuit.beats.length ? index : null);
  canvasEl.focus({ preventScroll: true });
}

// The presenter's bar goes this long after the last move or tap.
const PRESENTER_BAR_MS = 2500;
let presenterBarTimer = 0;

/** Show the presenter's bar for a moment; when sketching, it stays. */
function showPresenterBar() {
  if (!editor.presenter || !presenterBarEl) return;
  const { blank, sketch, erasing, index } = editor.presenter;
  const button = (name) => presenterBarEl.querySelector(`[data-present="${name}"]`);
  button('back').disabled = index === 0 && !blank;
  button('next').disabled = index === editor.circuit.beats.length - 1 && !blank;
  button('blank').setAttribute('aria-pressed', String(!!blank));
  button('sketch').setAttribute('aria-pressed', String(!!sketch));
  button('eraser').setAttribute('aria-pressed', String(!!erasing));
  for (const name of ['eraser', 'undo']) button(name).hidden = !sketch;
  presenterEl.classList.add('bar-shown');
  clearTimeout(presenterBarTimer);
  if (!sketch) presenterBarTimer = setTimeout(() => presenterEl.classList.remove('bar-shown'), PRESENTER_BAR_MS);
}

const PRESENTER_ACTIONS = {
  back: () => presenterStep(-1),
  next: () => presenterStep(1),
  blank: () => blankPresenter(),
  sketch: () => setPresenterSketch(!editor.presenter.sketch),
  eraser: () => {
    editor.presenter.erasing = !editor.presenter.erasing;
    presenterEl.classList.toggle('erasing', editor.presenter.erasing);
  },
  undo: () => undoPresenterStroke(),
  close: () => closePresenter(),
};

function blankPresenter() {
  editor.presenter.blank = !editor.presenter.blank;
  showPresenterFrame(false);
}

function undoPresenterStroke() {
  undoSketch();
  showPresenterFrame(false);
}

const PRESENTER_MOVE_MS = 520;
let presenterMove = 0;

const viewBoxOf = (svg) => {
  const box = svg?.getAttribute('viewBox')?.split(/[\s,]+/).map(Number);
  return box?.length === 4 && box.every(Number.isFinite) ? { x: box[0], y: box[1], w: box[2], h: box[3] } : null;
};
const setViewBox = (svg, box) => svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.w} ${box.h}`);

/** The view `t` (0..1) of the way between two frames: the middle moves
 *  evenly and the size changes by a constant ratio, with ease in and out, so a
 *  zoom reads as one camera move. */
function presenterFrameAt(from, to, t) {
  const k = easeInOut(t);
  const w = from.w * (to.w / from.w) ** k;
  const h = from.h * (to.h / from.h) ** k;
  const cx = from.x + from.w / 2 + ((to.x + to.w / 2) - (from.x + from.w / 2)) * k;
  const cy = from.y + from.h / 2 + ((to.y + to.h / 2) - (from.y + from.h / 2)) * k;
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

/** Move the presenter's camera: each drawing on the stage shows the view
 *  going from `from` to `to`; `landed` runs after it is there. */
function movePresenterFrame(svgs, from, to, landed) {
  const start = performance.now();
  const move = ++presenterMove;
  const step = (now) => {
    if (move !== presenterMove) return;
    const t = Math.min(1, (now - start) / PRESENTER_MOVE_MS);
    const box = presenterFrameAt(from, to, t);
    for (const svg of svgs) if (svg.isConnected) setViewBox(svg, box);
    if (t < 1) requestAnimationFrame(step);
    else landed();
  };
  for (const svg of svgs) setViewBox(svg, from);
  requestAnimationFrame(step);
}

function showPresenterFrame(animate = true) {
  if (!editor.presenter) return;
  const frame = document.createElement('div');
  frame.className = 'presenter-frame';
  if (!editor.presenter.blank) {
    // Theme ink, like the canvas: the presentation follows light or dark mode.
    frame.innerHTML = svgString(editor.circuit, {
      ...DRAWING_EXPORT_OPTIONS,
      themeInk: true,
      beat: { view: resolveBeat(editor.circuit, editor.presenter.index), timing: timingBeatBands(editor.circuit, editor.presenter.index) },
      // Sketching (j), the sketch over the beat, in the beat's own frame.
      ...(editor.presenter.sketch ? { sketch: true, sketchFrame: false } : {}),
    });
    const svg = frame.querySelector('svg');
    svg?.removeAttribute('width');
    svg?.removeAttribute('height');
    svg?.setAttribute('role', 'img');
    svg?.setAttribute('aria-label', beatLabel(editor.presenter.index));
  }
  // The new frame fades in over the old one, which then goes; unframed beats
  // share the drawing's frame, so only what changed appears to move. Between
  // beats framed differently the camera first moves, showing the old beat,
  // and the new one fades in after it is there: what it adds appears in the
  // new frame rather than seeming to have been outside the old one.
  const previous = [...presenterStageEl.children];
  const still = !animate || reducedMotion();
  // Where the camera is now: the newest drawing's view, mid-move or not.
  const shown = [...previous].reverse().map((el) => el.querySelector('svg')).find(Boolean);
  const from = viewBoxOf(shown);
  const to = viewBoxOf(frame.querySelector('svg'));
  presenterMove += 1;
  const moves = !still && from && to && ['x', 'y', 'w', 'h'].some((key) => Math.abs(from[key] - to[key]) > 1e-6);
  if (still) previous.forEach((el) => el.remove());
  else {
    frame.addEventListener('animationend', () => previous.forEach((el) => el.remove()), { once: true });
    if (!moves) frame.classList.add('entering');
    else {
      frame.classList.add('waiting');
      movePresenterFrame([...previous.map((el) => el.querySelector('svg')).filter(Boolean), frame.querySelector('svg')], from, to, () => {
        frame.classList.remove('waiting');
        frame.classList.add('entering');
      });
    }
  }
  presenterStageEl.appendChild(frame);
  const beat = editor.circuit.beats[editor.presenter.index];
  if (presenterCountEl) {
    presenterCountEl.replaceChildren(editor.presenter.blank ? '' : `${editor.presenter.index + 1} / ${editor.circuit.beats.length}${beat?.name ? ' · ' : ''}`);
    if (!editor.presenter.blank && beat?.name) appendMarkupText(presenterCountEl, texToLabelMarkup(beat.name));
  }
}

function presenterStep(delta) {
  if (!editor.presenter) return;
  const next = Math.max(0, Math.min(editor.presenter.index + delta, editor.circuit.beats.length - 1));
  if (next === editor.presenter.index && !editor.presenter.blank) return;
  editor.presenter.index = next;
  editor.presenter.blank = false;
  showPresenterFrame();
}

/** A swipe steps as a page turns: to the left goes on, to the right back. */
function swipePresenter(ev) {
  if (ev.pointerType === 'mouse' || editor.presenter?.sketch || !ev.isPrimary) return;
  const start = { x: ev.clientX, y: ev.clientY };
  const end = (upEv) => {
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    const across = upEv.clientX - start.x;
    if (upEv.type === 'pointercancel' || Math.abs(across) < SWIPE_PX || Math.abs(across) < Math.abs(upEv.clientY - start.y)) return;
    presenterSwipedAt = performance.now();
    presenterStep(across < 0 ? 1 : -1);
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);
}
const SWIPE_PX = 4 * TOUCH_SLOP;
// A click this soon after a swipe is a part of the swipe.
const SWIPE_CLICK_MS = 100;
let presenterSwipedAt = -Infinity;

// ----- sketching when presenting ---------------------------------------------
// j shows the sketch over the beat and draws on it as the Sketch tool does
// (sketch-ui.js): a drag draws, Shift-drag erases, Ctrl/Cmd+Z steps back. A
// click then draws instead of stepping; the keys still step. Esc, or j
// again, hides the sketch.

const ERASER_PX = 12;
let presenterStroke = null;

function presenterDrawing() {
  const all = presenterStageEl.querySelectorAll('.presenter-frame svg');
  return all[all.length - 1] || null;
}

/** The world point under the pointer, on the beat shown. */
function presenterWorld(ev) {
  const svg = presenterDrawing();
  const m = svg?.getScreenCTM();
  if (!m) return null;
  const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m.inverse());
  return { x: p.x, y: p.y, scale: m.a };
}

function setPresenterSketch(on) {
  if (!editor.presenter) return;
  editor.presenter.sketch = on;
  editor.presenter.erasing = false;
  presenterEl.classList.toggle('sketching', on);
  presenterEl.classList.remove('erasing');
  presenterStroke = null;
  showPresenterFrame(false);
  showPresenterBar();
}

function presenterSketchDown(ev) {
  if (!editor.presenter?.sketch || ev.button !== 0 || !ev.isPrimary || presenterBarEl?.contains(ev.target)) return;
  const world = presenterWorld(ev);
  if (!world) return;
  ev.preventDefault();
  presenterEl.setPointerCapture?.(ev.pointerId);
  sketchDown(world, { shiftKey: ev.shiftKey || editor.presenter.erasing, radius: ERASER_PX / world.scale });
  presenterStroke = { path: null };
  // Erasing draws nothing of its own.
  if (!liveSketchPoints()) return;
  const svg = presenterDrawing();
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  group.setAttribute('opacity', String(SKETCH_OPACITY));
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [name, value] of Object.entries({ fill: 'none', stroke: resolveColor(sketchColor()), 'stroke-width': SKETCH_WIDTH, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) path.setAttribute(name, value);
  group.append(path);
  svg.append(group);
  presenterStroke = { path };
  drawPresenterStroke();
}

function drawPresenterStroke() {
  const points = liveSketchPoints();
  if (presenterStroke?.path && points) presenterStroke.path.setAttribute('d', strokePath(points));
}

function presenterSketchMove(ev) {
  if (!presenterStroke) return;
  const world = presenterWorld(ev);
  if (!world) return;
  // Something erased: the beat drawn again without it.
  if (sketchMove(world)) showPresenterFrame(false);
  drawPresenterStroke();
}

function presenterSketchUp(ev) {
  if (!presenterStroke) return;
  const world = presenterWorld(ev);
  if (world) sketchMove(world);
  sketchUp();
  presenterStroke = null;
  showPresenterFrame(false);
}

export function onPresenterKey(ev) {
  const key = ev.key;
  if (key === 'j' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    setPresenterSketch(!editor.presenter.sketch);
    ev.preventDefault();
    return;
  }
  if (editor.presenter.sketch && key === 'Escape') {
    setPresenterSketch(false);
    ev.preventDefault();
    return;
  }
  if (editor.presenter.sketch && (ev.ctrlKey || ev.metaKey) && key.toLowerCase() === 'z') {
    undoPresenterStroke();
    ev.preventDefault();
    return;
  }
  const forward = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n'];
  const back = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p'];
  if (forward.includes(key)) presenterStep(1);
  else if (back.includes(key)) presenterStep(-1);
  else if (key === 'Home') presenterStep(-editor.circuit.beats.length);
  else if (key === 'End') presenterStep(editor.circuit.beats.length);
  else if (key === '.' || key === 'b') blankPresenter();
  else if (key === 'Escape') closePresenter();
  else return;
  ev.preventDefault();
}

export function installBeatsUi() {
  // Sketching, a click draws; otherwise it steps on (and a right click back).
  presenterEl?.addEventListener('click', () => {
    if (editor.presenter?.sketch || performance.now() - presenterSwipedAt < SWIPE_CLICK_MS) return;
    presenterStep(1);
    if (usingTouch()) showPresenterBar();
  });
  presenterEl?.toggleAttribute('data-hold-menu', true);
  presenterEl?.addEventListener('pointerdown', swipePresenter);
  presenterEl?.addEventListener('pointermove', (ev) => { if (ev.pointerType === 'mouse' && !presenterStroke) showPresenterBar(); });
  // A button leaves the keys with the presenter, and its click is no step.
  presenterBarEl?.addEventListener('mousedown', (ev) => ev.preventDefault());
  presenterBarEl?.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
  presenterBarEl?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const action = ev.target.closest('[data-present]')?.dataset.present;
    if (!action || !editor.presenter) return;
    PRESENTER_ACTIONS[action]();
    showPresenterBar();
  });
  presenterEl?.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    if (!editor.presenter?.sketch) presenterStep(-1);
  });
  presenterEl?.addEventListener('pointerdown', presenterSketchDown);
  presenterEl?.addEventListener('pointermove', presenterSketchMove);
  presenterEl?.addEventListener('pointerup', presenterSketchUp);
  presenterEl?.addEventListener('pointercancel', presenterSketchUp);
  // Leaving full screen (the browser owns Escape there) ends the presentation.
  document.addEventListener('fullscreenchange', () => {
    if (editor.presenter?.fullscreen && document.fullscreenElement !== presenterEl) closePresenter();
  });
  document.getElementById('beat-add')?.addEventListener('click', addBeatHere);
  // The canvas keeps the keyboard, as with the beats.
  beatLookEl?.addEventListener('mousedown', (ev) => ev.preventDefault());
  beatLookEl?.addEventListener('click', (ev) => {
    const look = ev.target.closest('[data-beat-look]')?.dataset.beatLook;
    const index = activeBeatIndex();
    if (look && index !== null) setSelectionPresence(index, beatSelectionIds(), look);
    else if (ev.target.closest('#beat-flip')) flipSelectedSwitches();
    else if (ev.target.closest('#beat-menu')) {
      const at = ev.target.closest('#beat-menu').getBoundingClientRect();
      openBeatMenu(editor.selectedBeatIds.size > 1 ? selectedBeatIndices()[0] : index, at.left, at.bottom);
    }
  });
  document.getElementById('beat-present')?.addEventListener('click', () => openPresenter());
  document.getElementById('btn-present')?.addEventListener('click', () => openPresenter());
  document.getElementById('btn-phase-beats')?.addEventListener('click', addPhaseBeats);
  document.getElementById('btn-timing-diagram')?.addEventListener('click', toggleTimingDialog);
  document.getElementById('beat-strip-close')?.addEventListener('click', closeBeatStrip);
  // Escape in the window closes it, as in the other windows -- after it has
  // let go of beats picked there, and not when a beat's name is typed.
  beatStripEl?.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || ev.defaultPrevented || ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) return;
    if (editor.selectedBeatIds.size > 1) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeBeatStrip();
    canvasEl.focus({ preventScroll: true });
  });
  document.getElementById('btn-beats')?.addEventListener('click', toggleBeatStrip);
  document.getElementById('btn-window-beats')?.addEventListener('click', toggleBeatStrip);
  document.getElementById('btn-window-timing')?.addEventListener('click', toggleTimingDialog);
  if (beatStripEl) beatWindow = floatingWindow(beatStripEl, { key: 'beats', place: PLACE.bottomCenter, toggleKey: 'B', help: 'beats', short: true });
}
