/**
 * The status bar and the log drawer: the mode chip, selection and cursor
 * readouts, the message chip, and the log it opens. The fields' wording is
 * in status-bar.js.
 */

import { printPxPerUnit } from '../core/page-guide.js';
import { contextKeyHints, labelSummary, logDrawerTransition, statusFields, zoomPercent } from './status-bar.js';
import { arrangeSuggestionHint } from './arrange-suggest.js';
import { symmetryAxisHint } from './symmetry-axis.js';
import { statusEl, statusKeysEl, accessibilityAnnouncementEl, logEl, cmdInput, consoleEl, statusModeEl, statusSelectionEl, statusCursorEl, statusZoomEl, statusMessageEl, logDrawerEl, logPinEl, logClearEl } from './elements.js';
import { editor } from './editor-state.js';
import { paneSize } from './canvas-view.js';
import { syncInteractionUI } from './toolbar-ui.js';
import { keyHintContext, selectedComp, selectedComps, selectedLabel, selectedLabels, symmetryAxisText, symmetryTwin } from './main.js';
import { setClassName, setHidden, setText } from './dom.js';
import { inputHint, inputText, usingTouch } from './touch-bar.js';

let logPeekTimer = 0;

let logHoverTimer = 0;

let pointerInConsole = false;

/** The message chip shows a hint (hintLine), not a log line. */
let hintShown = false;
/** The hint was on screen at an earlier status sync: it is older than a
 *  mode change found now. */
let hintSynced = false;
/** The mode at the last status sync: a new mode clears an older hint. */
let lastModeKey = '';
const MESSAGE_TITLE = statusMessageEl?.title || '';

function setStatusMessage(text, cls, full = text) {
  if (!statusMessageEl) return;
  hintShown = cls === 'hint';
  hintSynced = false;
  const lines = String(text).split('\n');
  statusMessageEl.textContent = lines.length > 1 ? `${lines[0]} …` : lines[0];
  statusMessageEl.dataset.kind = cls || 'info';
  statusMessageEl.title = full;
  // Restart the fade: a fresh message is bright, then settles to dim.
  statusMessageEl.classList.remove('fresh');
  void statusMessageEl.offsetWidth;
  statusMessageEl.classList.add('fresh');
}

// The log keeps this many lines: the oldest go.
const LOG_LINES = 1000;

/** `status`: what the status bar says instead, shorter (a design's name
 *  where the log has its path); its tooltip is the log's line. */
export function logLine(message, cls, { peek = true, status = null } = {}) {
  // A typed command stays as it was typed.
  const text = cls === 'cmd' ? message : inputText(String(message));
  const line = document.createElement('div');
  if (cls) line.className = cls;
  line.textContent = text;
  logEl.appendChild(line);
  while (logEl.childElementCount > LOG_LINES) logEl.firstElementChild.remove();
  logEl.scrollTop = logEl.scrollHeight;
  if (cls !== 'cmd') setStatusMessage(status ?? text, cls, text);
  if (cls === 'error' && peek) applyLogDrawerEvent({ type: 'error' });
  if (cls === 'error' || cls === 'status') announce(text);
}

/** Transient guidance: shown in the message chip, never appended to the log. */
export function hintLine(text) {
  const shown = inputHint(text);
  if (shown) setStatusMessage(shown, 'hint');
}

/** Escape or a new mode: the hint goes. A log line stays. */
export function clearHint() {
  if (!hintShown || !statusMessageEl) return;
  hintShown = false;
  statusMessageEl.textContent = '';
  statusMessageEl.title = MESSAGE_TITLE;
  statusMessageEl.dataset.kind = 'info';
  statusMessageEl.classList.remove('fresh');
}

export function applyLogDrawerEvent(event) {
  const before = editor.logDrawerState;
  editor.logDrawerState = logDrawerTransition(editor.logDrawerState, event);
  if (editor.logDrawerState === before) return;
  syncLogDrawer();
  window.clearTimeout(logPeekTimer);
  if (editor.logDrawerState.open && editor.logDrawerState.reason === 'peek') {
    logPeekTimer = window.setTimeout(() => applyLogDrawerEvent({ type: 'peek-timeout', inside: pointerInConsole }), 3500);
  }
}

function syncLogDrawer() {
  if (!logDrawerEl) return;
  const { open, pinned, reason } = editor.logDrawerState;
  logDrawerEl.hidden = !open;
  logDrawerEl.dataset.reason = reason || '';
  statusMessageEl?.setAttribute('aria-expanded', String(open));
  logPinEl?.setAttribute('aria-pressed', String(pinned));
  if (open) logEl.scrollTop = logEl.scrollHeight;
}

export function openCommandLine(prefill = '') {
  applyLogDrawerEvent({ type: 'command' });
  cmdInput.value = prefill;
  cmdInput.focus();
  cmdInput.setSelectionRange(prefill.length, prefill.length);
}

export function logCommand(line) {
  logLine(`> ${line}`, 'cmd');
}

export function announce(text) {
  if (!accessibilityAnnouncementEl) return;
  accessibilityAnnouncementEl.textContent = '';
  requestAnimationFrame(() => { accessibilityAnnouncementEl.textContent = text; });
}

export function noteActionPrevented(error) {
  const detail = error?.message || String(error || 'the requested change was rejected');
  logLine(`Cannot do this: ${detail}`, 'status');
}

/** What a second finger does to a ghost (touch-input.js). */
const GHOST_FINGERS = 'twist with a second finger to turn it · tap beside it to flip it';

export function renderStatus() {
  const interaction = syncInteractionUI();
  const comp = selectedComp();
  const label = selectedLabel();
  const sel = label
    ? labelSummary({ kind: label.isNetLabel?.() ? 'net' : label.owner ? 'instance' : label.tabular ? 'table' : 'annotation', text: label.tabular ? label.figure?.id || '' : label.text, more: editor.selLabels.size - 1 })
    : comp
      ? `${comp.refdes}${editor.multi.size > 1 ? ` +${editor.multi.size - 1}` : ''}`
      : '';
  const touch = usingTouch();
  const parts = [];
  if (editor.analysisPick) parts.push('click a wire or pin for the analysis node · Esc cancels');
  if (touch && editor.mode === 'insert' && editor.pendingPlace) {
    parts.push(`place ${editor.pendingPlace.kind === 'label' ? 'label' : editor.pendingPlace.type} · drag it, then let go${editor.pendingPlace.kind === 'component' ? ` · ${GHOST_FINGERS}` : ''}`);
  } else if (editor.mode === 'insert') {
    parts.push(editor.pendingPlace ? `place ${editor.pendingPlace.kind === 'label' ? 'label' : editor.pendingPlace.type} · click or Enter puts it · arrows move it · r turns it · Shift+R mirrors it · hold Alt for a mirrored pair · Esc cancels` : editor.insertQuery ? `parts like "${editor.insertQuery}" · Enter picks the marked one` : 'type the name of a part · Esc exits');
  }
  if (editor.symmetry) {
    const mirroring = editor.drag?.mode === 'copyghost' ? !!editor.drag.ghost?.mirror : !!symmetryTwin();
    parts.push(editor.symmetry.operation
      ? `SYMMETRY about ${symmetryAxisText()}${editor.symmetry.settled ? ' (held)' : ''}${editor.activeSymmetryCells ? ` · ${editor.activeSymmetryCells} ${editor.activeSymmetryCells === 1 ? 'cell' : 'cells'} each side, ${editor.activeSymmetryCells * 2} apart` : ''}${mirroring ? (editor.drag?.mode === 'copyghost' ? ' · commits both' : ' · Enter places both') : ' · on the axis'}`
      : `SYMMETRY armed at (${editor.symmetry.pin.x},${editor.symmetry.pin.y}) · move to mirror`);
  }
  if (editor.labelMode === 'net') parts.push('click a wire to label its net · where two nets cross, select one of them first · Esc ends');
  if (editor.labelMode === 'highlight') parts.push('click a wire, pin, net label, rail marker, or port to cycle its net color · 8 removes all · Esc exits');
  if (editor.labelMode === 'annotation') parts.push('click anywhere to put free text · Esc cancels');
  if (editor.labelMode === 'equation') parts.push('click anywhere to put a LaTeX equation · Enter keeps it · Esc cancels');
  if (editor.labelMode === 'table') parts.push('click to place a table, then pick its size · Esc exits');
  if (editor.wire) {
    parts.push(
      `${editor.terminalSnap ? 'TERMINAL SNAP · ' : ''}` + (editor.wire.source
        ? editor.wire.source.fixed
          ? `WIRE from (${editor.wire.source.fixed.point.x},${editor.wire.source.fixed.point.y}) · click points, then a target`
          : editor.wire.source.refdes
            ? `WIRE from ${editor.wire.source.refdes}.${editor.wire.source.term} · click a terminal to complete it · other clicks add corners · Enter ends it here`
            : `WIRE from (${editor.wire.source.x},${editor.wire.source.y}) · click a terminal to complete it · other clicks add corners · Enter ends it here`
        : `WIRE (${editor.wire.routeStyle || editor.routeMode}): click a terminal or point to start${editor.terminalSnap ? ' · drag to wire the pins passed' : ''}`),
    );
  }
  if (editor.selectedNets.size) parts.push(`nets ${editor.selectedNets.size}`);
  if (editor.lastCheckReport && (editor.diagnosticSelection.components.size || editor.diagnosticSelection.nets.size || editor.diagnosticSelection.labels.size)) {
    parts.push(`check focus ${editor.diagnosticSelection.components.size + editor.diagnosticSelection.nets.size + editor.diagnosticSelection.labels.size}`);
  }
  if (touch && editor.drag?.mode === 'copyghost') parts.push(`drag the copy, then let go · ${GHOST_FINGERS}`);
  else if (touch && editor.drag?.mode === 'move' && editor.drag.modal) parts.push(`drag it, then let go · ${GHOST_FINGERS}`);
  const axisHint = symmetryAxisHint();
  if (axisHint) parts.push(axisHint);
  const suggestion = arrangeSuggestionHint();
  if (suggestion) parts.push(suggestion);
  if (editor.netWarnings.length) parts.push('⚠ wire overlap with another net (highlighted)');
  if (editor.unroutedPins.length) parts.push(`⚠ ${editor.unroutedPins.map(({ ref }) => ref).join(', ')}: no room for the wire (circled) · move a part, then reroute`);
  if (editor.circuit.netNameWarnings?.length) parts.push('⚠ joined nets had different names · run Design Check (x)');
  if (editor.clipboardNotice) parts.unshift(editor.clipboardNotice);
  const fields = statusFields({
    mode: editor.analysisPick ? 'PICK NET' : interaction.label,
    selection: sel,
    cursor: editor.cursor,
    hints: parts.map(inputHint).filter(Boolean),
  });
  setText(statusEl, fields.hint);
  renderKeyHints(!fields.hint && !touch);
  const modeClass = `${interaction.key}${editor.wire ? ' wire' : editor.mode === 'insert' ? ' insert' : ''}`;
  if (modeClass !== lastModeKey && hintSynced) clearHint();
  lastModeKey = modeClass;
  hintSynced = hintShown;
  setClassName(statusEl, `status ${modeClass}`);
  setText(statusModeEl, fields.mode);
  setClassName(statusModeEl, `status-mode ${modeClass}`);
  setText(statusSelectionEl, fields.selection);
  setHidden(statusSelectionEl, !fields.selection);
  setText(statusCursorEl, fields.cursor);
  // render() measured the pane before writing the DOM; measuring again here
  // can force a synchronous layout on each frame.
  setText(statusZoomEl, `${zoomPercent(editor.view, (editor.viewPane || paneSize())?.w, printPxPerUnit(editor.pageGuide))}%`);
}

/** The footer's key strip: the few keys that matter now, when no mode hint
 *  has the space. Kept out of the live status region, which it can flood. */
function renderKeyHints(show) {
  if (!statusKeysEl) return;
  const busy = editor.mode !== 'normal' || editor.wire || editor.labelMode
    || editor.alignTool || editor.analysisPick || editor.symmetry || editor.inlineInput || editor.quickAdd
    || (editor.drag && !editor.movePending && !editor.copyPending);
  const hints = show && !busy ? contextKeyHints({
    tool: editor.moveMode ? 'move' : editor.copyMode ? 'copy' : editor.deleteMode ? 'delete' : null,
    selection: {
      parts: selectedComps().map((c) => c.type),
      labels: selectedLabels().length,
      nets: editor.selectedNets.size + editor.selectedWires.size + (editor.selectedWire ? 1 : 0),
    },
    empty: !editor.circuit.components.size && !editor.circuit.labels.size,
    ...keyHintContext(),
  }) : [];
  const key = JSON.stringify(hints);
  if (statusKeysEl.dataset.key === key) return;
  statusKeysEl.dataset.key = key;
  statusKeysEl.replaceChildren(...hints.map(([keys, action]) => {
    const item = document.createElement('span');
    item.className = 'status-key';
    const cap = document.createElement('kbd');
    cap.textContent = keys;
    item.append(cap, ` ${action}`);
    return item;
  }));
  statusKeysEl.hidden = !hints.length;
}

export function installStatusBar() {
  // The log drawer opens from the message chip (click, or a short hover), from
  // `:`, and briefly on errors. It overlays the canvas, so nothing reflows.
  if (consoleEl && logDrawerEl) {
    consoleEl.addEventListener('pointerenter', () => { pointerInConsole = true; });
    consoleEl.addEventListener('pointerleave', () => {
      pointerInConsole = false;
      window.clearTimeout(logHoverTimer);
      if (document.activeElement !== cmdInput) applyLogDrawerEvent({ type: 'leave' });
    });
    statusMessageEl?.addEventListener('click', () => applyLogDrawerEvent({ type: 'toggle' }));
    statusMessageEl?.addEventListener('pointerenter', () => {
      window.clearTimeout(logHoverTimer);
      logHoverTimer = window.setTimeout(() => applyLogDrawerEvent({ type: 'hover' }), 300);
    });
    statusMessageEl?.addEventListener('pointerleave', () => window.clearTimeout(logHoverTimer));
    logPinEl?.addEventListener('click', () => applyLogDrawerEvent({ type: 'pin' }));
    logClearEl?.addEventListener('click', () => { logEl.replaceChildren(); });
    window.addEventListener('pointerdown', (ev) => {
      if (editor.logDrawerState.open && !consoleEl.contains(ev.target)) applyLogDrawerEvent({ type: 'dismiss' });
    }, true);
    cmdInput.addEventListener('blur', () => {
      // Keep a hovered drawer open; it closes when the pointer leaves.
      if (!pointerInConsole) applyLogDrawerEvent({ type: 'command-done' });
    });
  }
}
