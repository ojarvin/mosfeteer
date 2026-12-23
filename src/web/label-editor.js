/**
 * The inline editors that open over the canvas: label and annotation text,
 * a part's name and child labels, a supply bar's rail name, a reference
 * marker's value, and a schematic block's caption.
 */

import { formatNotesTable, formatTabular } from '../core/tabular.js';
import { pastedTable } from '../core/notes.js';
import { INTERFACE_PIN_TYPES, isReferenceMarker, componentNameIdentity, referenceMarkerInfo, stripMathDelimiters, applyMarkup, indentText } from '../core/model.js';
import { supplyBars } from '../core/supply-bars.js';
import { switchState } from '../core/beats.js';
import { setSharedLabel, sharedLabelPeers } from '../core/shared-labels.js';
import { MOS_SIZE_ROLE, formatMosSize, parseMosSize } from '../core/mos-size.js';
import { PART_VALUE_ROLE } from '../core/part-value.js';
import { TRANSFER_FUNCTION_TYPES, isCoefficientBlock, isRateChanger, isSignalBlock, parseDither, parseGain, parseLevels, parseRate, parseTone, readTransferFunction } from '../core/transfer-function.js';
import { setPartValue } from '../core/part-moves.js';
import { labelFontSize } from '../core/style.js';
import { snap } from '../core/grid.js';
import { element as el, replaceFieldText } from './dom.js';
import { logLine } from './status-bar-ui.js';
import { editor } from './editor-state.js';
import { confirmNamedConnection, interfacePortNet, namedConnectionConflicts, portNameConflict, renameLabelThroughModel, reportPortNameConflict, restoreProvisionalLabel } from './net-names.js';
import { commit, cycleLabelSelection, markModelChanged, recordHistoryEntry, render, selectedComps, snapshot, supplyBarGroup } from './main.js';
import { noteTip } from './onboarding.js';
import { drawnTableOffset, keepTableCorner, openTableMenu, tableKeyDown, tablePaste } from './table-editing.js';
import { componentContextMenuEl } from './elements.js';
import { keyboardCover, onVisibleSpan, visibleSpan } from './screen-keyboard.js';
import { animateViewTo } from './canvas-view.js';

/** Standard inline-editor keys: Enter or blur commits, Escape cancels, and
 *  Shift+Enter inserts a line break where the field accepts one. Extra keys
 *  are handled first and can claim the event by returning true. `holds()`
 *  keeps the editor open when the focus goes to a menu of its own. */
export function bindInlineEditorKeys(input, done, { multiline = true, extraKeys = null, holds = null } = {}) {
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (extraKeys?.(ev)) return;
    if (multiline && ev.key === 'Enter' && ev.shiftKey) return;
    if (ev.key === 'Enter') { ev.preventDefault(); done(true); }
    else if (ev.key === 'Escape') { ev.preventDefault(); done(false); }
  });
  input.addEventListener('blur', () => { if (!holds?.()) done(true); });
}

/** A box annotation's geometry and its child labels' anchors, to restore. */
export function boxState(label) {
  const children = new Map();
  for (const child of editor.circuit.labels.values()) if (child.parent === label.id) children.set(child.id, { ...child.anchor });
  return { anchor: { ...label.anchor }, end: { ...label.end }, textAnchor: { ...label.textAnchor }, children };
}

export function restoreBoxState(label, state) {
  label.anchor = { ...state.anchor };
  label.end = { ...state.end };
  label.textAnchor = { ...state.textAnchor };
  for (const [id, anchor] of state.children) {
    const child = editor.circuit.labels.get(id);
    if (child) child.anchor = { ...anchor };
  }
}

export function inlineEditSchematicBlock(component) {
  if (!component || (component.type !== 'block' && !isSignalBlock(component)) || editor.inlineInput) return;
  const transfer = isSignalBlock(component);
  const pane = document.querySelector('.canvas-pane');
  const input = document.createElement('textarea');
  input.name = 'label-text';
  input.autocomplete = 'off';
  input.value = component.value || '';
  input.spellcheck = false;
  input.className = `label-inline-editor block-inline-editor${transfer ? ' tf-inline-editor' : ''}`;
  if (transfer) input.title = component.type === 'quantizer'
    ? 'The number of levels N (2 is single-bit; levels at the odd or even integers up to N - 1). Enter applies, Esc cancels.'
    : component.type === 'dither'
    ? 'The shape and the amplitude A in full scale: rect 1 (uniform over +-FS), tri 0.5 (triangular over +-FS/2), bin 1 (two levels, +-FS: an LFSR bit), tern 1 (three levels, -FS, 0, +FS), or gauss 0.01 (Gaussian noise, A is its rms); A can be a coefficient (tri a_d). Scale it into the loop with a gain after it. Enter applies, Esc cancels.'
    : component.type === 'tone'
    ? 'The amplitude A in full scale, the f/fs, and a phase in degrees (optional): 0.01 0.37, or 0.5 0.25 90 for a cosine. f/fs 0 is an offset. Each value is a number or a coefficient (a_r f_r p_r). Enter applies, Esc cancels.'
    : isRateChanger(component)
    ? 'The factor, a whole number of at least 2 (8: the editor keeps one sample in 8, or adds 7 zeros after each). Enter applies, Esc cancels.'
    : component.type === 'sampler'
    ? 'The sampling period: a number or a symbol (T, T_s, 1). Enter applies, Esc cancels.'
    : component.type === 'gain'
    ? 'One coefficient: a number or a symbol (k, 0.5, a_1, 2*g_m). Enter applies, Esc cancels.'
    : component.type === 'constant'
    ? 'The value: a number or a symbol (0.5, c_r, -v_{ref}). Enter applies, Esc cancels.'
    : TRANSFER_FUNCTION_TYPES[component.type] === 'z'
    ? "tf([num], [den]) or a gain, in ascending powers of z^-1 ('Variable', 'z' for descending powers of z). Enter applies, Esc cancels."
    : 'tf([num], [den]) or a gain, coefficients highest power of s first. Enter applies, Esc cancels.';
  input.style.position = 'fixed';
  input.style.zIndex = '30';
  // Covers the block at the current zoom and pan. It moves again on each
  // repaint. A one-line value (a gain's, a source's) is never narrower than
  // its text: the box grows about the part's center as it is typed.
  const oneLine = isCoefficientBlock(component);
  const measure = oneLine ? document.createElement('canvas').getContext('2d') : null;
  input.relayout = () => {
    const paneRect = pane.getBoundingClientRect();
    const box = component.bboxWorld();
    let width = (box.w / editor.view.w) * paneRect.width;
    let height = (box.h / editor.view.h) * paneRect.height;
    if (measure && input.isConnected) {
      const style = getComputedStyle(input);
      measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      width = Math.max(width, measure.measureText(`${input.value}MM`).width + 12);
      height = Math.max(height, parseFloat(style.fontSize) * 2);
    }
    const centerX = paneRect.left + ((box.x + box.w / 2 - editor.view.x) / editor.view.w) * paneRect.width;
    const centerY = paneRect.top + ((box.y + box.h / 2 - editor.view.y) / editor.view.h) * paneRect.height;
    input.anchorY = centerY;
    input.style.left = `${centerX - width / 2}px`;
    input.style.top = `${centerY - height / 2}px`;
    input.style.width = `${width}px`;
    input.style.height = `${height}px`;
    // A box taller than its line holds the line in its middle.
    if (measure) input.style.paddingTop = input.isConnected ? `${Math.max(0, (height - parseFloat(getComputedStyle(input).lineHeight || 0)) / 2 - 2)}px` : '';
  };
  input.relayout();
  input.style.textAlign = 'center';
  input.style.resize = 'none';
  input.style.whiteSpace = oneLine ? 'nowrap' : 'pre-wrap';
  if (oneLine) input.style.fontSize = '15px';
  input.style.overflow = 'hidden';
  document.body.appendChild(input);
  if (oneLine) {
    input.relayout();
    input.addEventListener('input', () => input.relayout());
  }
  editor.inlineInput = input;
  input.focus({ preventScroll: true });
  input.select();
  revealInlineEdit();
  let closed = false;
  const done = (apply) => {
    if (closed) return;
    closed = true;
    editor.inlineInput = null;
    const text = input.value.trim();
    input.remove();
    if (apply && text && text !== component.value) {
      if (transfer) {
        // The box fits the new equation, and its wires follow its pins.
        try {
          if (component.type === 'quantizer') parseLevels(text);
          else if (component.type === 'dither') parseDither(text);
          else if (component.type === 'tone') parseTone(text);
          else if (isRateChanger(component)) parseRate(text);
          else if (isCoefficientBlock(component)) parseGain(text);
          else readTransferFunction(text, TRANSFER_FUNCTION_TYPES[component.type]);
        } catch (err) {
          logLine(`${component.refdes}: ${err.message}`, 'error');
          render();
          return;
        }
        // setPartValue leaves the drawing as it was when a wire cannot follow.
        commit(() => setPartValue(editor.circuit, component.refdes, text));
      } else commit(() => editor.circuit.setValue(component.refdes, text));
    }
    render();
  };
  bindInlineEditorKeys(input, done);
}

export function openComponentChildLabelEditor(component) {
  if (!component || editor.inlineInput) return;
  if (isReferenceMarker(component)) {
    openReferenceMarkerEditor(component);
    return;
  }
  if (component.type === 'block' || isSignalBlock(component)) {
    inlineEditSchematicBlock(component);
    return;
  }
  let label = editor.circuit.labelOf(component.refdes);
  if (label) {
    inlineEditLabel(label);
    return;
  }
  // Legacy/imported symbols can lack the owned label that current inserts get
  // automatically. Create it at the symbol's declared label offset, then use
  // a draft edit so Escape/blank restores the pre-edit circuit unchanged.
  if (!component.def?.labelOffset || !editor.circuit._ensureComponentInstanceLabel) return;
  const before = snapshot();
  label = editor.circuit._ensureComponentInstanceLabel(component);
  if (label) inlineEditLabel(label, { ownedLabelDraft: true, initialSnapshot: before });
}

/** Edit a transistor's size in its compact spelling (2u/400n x4). A part
 *  without one gets a draft label that Escape or a blank edit takes away. */
export function editComponentSize(component) {
  if (!component || editor.inlineInput) return;
  const existing = editor.circuit.sizeLabelOf(component.refdes);
  if (existing) {
    inlineEditLabel(existing);
    return;
  }
  const before = snapshot();
  editor.circuit.setComponentSize(component.refdes, '1/1');
  inlineEditLabel(editor.circuit.sizeLabelOf(component.refdes), { sizeDraft: true, initialSnapshot: before });
}

/** A joined supply bar has one label, shown over its first supply and
 *  centered on the bar; its name goes to each supply on the bar. */
function openSupplyBarLabelEditor(refs) {
  const lead = editor.circuit.components.get(refs[0]);
  const existing = editor.circuit.labelOf(lead.refdes);
  if (existing) {
    inlineEditLabel(existing, { removeOnEmpty: true });
    return;
  }
  const bar = supplyBars(editor.circuit).find((candidate) => candidate.refs[0] === lead.refdes);
  const info = referenceMarkerInfo('supply');
  const center = bar ? bar.rect.x + bar.rect.w / 2 : lead.transform.x;
  const before = snapshot();
  const label = editor.circuit.addLabel({
    text: '',
    owner: lead.refdes,
    // Local offsets rotate with the supply; a bar is only ever centered for an
    // upright one, which is also the only way a row of them reads as a bar.
    offset: lead.transform.rotation ? info.labelOffset : { x: snap(center - lead.transform.x), y: info.labelOffset.y },
    align: 'center',
    style: { color: lead.style.color },
  });
  inlineEditLabel(label, { markerDraft: true, initialSnapshot: before, removeOnEmpty: true });
}

export function openReferenceMarkerEditor(component) {
  if (!component || editor.inlineInput) return;
  const bar = component.type === 'supply' ? supplyBarGroup(component.refdes) : [];
  if (bar.length > 1) {
    openSupplyBarLabelEditor(bar);
    return;
  }
  const existing = editor.circuit.labelOf(component.refdes);
  if (existing) {
    inlineEditLabel(existing, { removeOnEmpty: true });
    return;
  }
  const info = referenceMarkerInfo(component.type);
  if (!info) return;
  const before = snapshot();
  const label = editor.circuit.addLabel({
    text: component.value || '',
    owner: component.refdes,
    offset: info.labelOffset,
    align: 'parent',
    style: { color: component.style.color },
  });
  inlineEditLabel(label, { markerDraft: true, initialSnapshot: before, removeOnEmpty: true });
}

// The field of a label follows the part of the page that the keyboard leaves,
// and the drawing moves to show the label above the keyboard.
onVisibleSpan(() => {
  editor.inlineInput?.relayout?.();
  revealInlineEdit();
});

/** Move the drawing so that the text in edit (its `anchorY`, a client y) is
 *  in the part of the pane that the keyboard leaves. With no keyboard on the
 *  screen, the view does not move. */
function revealInlineEdit() {
  const input = editor.inlineInput;
  const pane = document.querySelector('.canvas-pane');
  if (!input || !pane || !Number.isFinite(input.anchorY) || !keyboardCover()) return;
  const r = pane.getBoundingClientRect();
  const shown = visibleSpan();
  const top = Math.max(r.top, shown.top);
  const bottom = Math.min(r.bottom, shown.top + shown.height);
  const half = input.offsetHeight / 2 + 8;
  const target = bottom - top < 2 * half ? (top + bottom) / 2 : Math.min(Math.max(input.anchorY, top + half), bottom - half);
  if (Math.abs(target - input.anchorY) < 1 || !r.height) return;
  const dy = ((input.anchorY - target) / r.height) * editor.view.h;
  animateViewTo({ ...editor.view, y: editor.view.y + dy });
}

export function inlineEditLabel(label, options = {}) {
  if (!label || label.role === 'signal-input-sign' || editor.inlineInput) return;
  const provisional = !!options.provisional;
  const equationDraft = !!options.equationDraft;
  // A table opens with the text cursor in the cell at `options.at` (client
  // coordinates), as the notes open at the place double-clicked.
  const tableCaret = label.tabular ? drawnTableOffset(label, options.at) : null;
  const initialSnapshot = options.initialSnapshot || null;
  const initialName = options.initialName || '';
  // A joined supply bar is one rail: whatever this edit names, each supply on
  // the bar takes. Captured now, because the edit itself can break the bar.
  const barRefs = label.owner ? supplyBarGroup(label.owner) : [];
  const nameBar = (text) => {
    if (barRefs.length > 1) editor.circuit.nameSupplyBar(barRefs, text);
  };
  // Editing one of several selected switches (or rail markers of one type)
  // sets the phase (rail name) on all of them, in the same undo entry.
  const selectedRefs = selectedComps().map((c) => c.refdes);
  const labelOwner = label.owner && !label.role ? editor.circuit.components.get(label.owner) : null;
  const peers = labelOwner && selectedRefs.includes(labelOwner.refdes)
    ? sharedLabelPeers(editor.circuit, labelOwner, selectedRefs).map((c) => c.refdes)
    : [];
  const namePeers = (text) => {
    const live = peers.filter((refdes) => editor.circuit.components.has(refdes));
    for (const refdes of live) setSharedLabel(editor.circuit, refdes, text);
    if (live.length) logLine(`${text ? `"${text}"` : 'cleared'} on ${[labelOwner.refdes, ...live].join(', ')}`);
  };
  editor.lastLabelClick = null; // starting an edit clears any pending double-click state
  const pane = document.querySelector('.canvas-pane');
  const align = label.textAlign();
  const editorPad = 4;
  // Ordinary Enter commits (in a table it starts a line, as in the notes).
  // Shift+Enter is reserved for inserting a newline
  // and is shared by each LabelInstance editor, including connector labels.
  const input = document.createElement('textarea');
  input.name = 'label-text';
  input.autocomplete = 'off';
  input.value = label.text;
  input.spellcheck = false;
  input.className = 'label-inline-editor';
  input.dataset.labelId = label.id;
  // Fixed, in viewport coordinates, and focused without scrolling: a long
  // label's editor can run past the window, and an absolute element there
  // can widen the page and scroll the whole editor sideways on focus.
  input.style.position = 'fixed';
  input.style.zIndex = '30';
  input.style.textAlign = align;
  input.style.resize = 'none';
  input.style.whiteSpace = 'pre-wrap';
  input.style.overflowWrap = 'anywhere';
  input.style.overflow = 'hidden';
  // Free text is prose, a table, a pin list: Tab indents it, and its
  // indentation and blank lines are kept (other labels name something, and
  // Tab moves on to the next label).
  const freeText = !label.owner && !label.netId && !label.math;
  // A size label shows TeX made from the size; it is edited as the size.
  const sizeOwner = label.role === MOS_SIZE_ROLE ? editor.circuit.components.get(label.owner) : null;
  if (sizeOwner) input.value = options.sizeDraft ? '' : formatMosSize(sizeOwner.size);
  // A value label shows TeX made from the value; it is edited as the value.
  const valueOwner = label.role === PART_VALUE_ROLE ? editor.circuit.components.get(label.owner) : null;
  if (valueOwner) input.value = valueOwner.value;
  // Measure the live editor text in the same face as the rendered label. The
  // The box grows from the actual text anchor when keeping alignment stable.
  const measure = document.createElement('span');
  measure.className = 'label-inline-editor-measure';
  input.classList.toggle('mono', !!label.style?.mono);
  measure.classList.toggle('mono', !!label.style?.mono);
  // A table is edited as the notes are: the source in the notes' type at its
  // own size, with Table… and Done.
  input.classList.toggle('table-source', label.tabular);
  measure.classList.toggle('table-source', label.tabular);
  const tableButton = label.tabular ? el('button', { type: 'button', class: 'window-action', title: 'Table', text: 'Table…', 'aria-haspopup': 'menu' }) : null;
  const doneButton = label.tabular ? el('button', { type: 'button', class: 'window-action', title: 'Done (Esc)', text: 'Done' }) : null;
  const tableBar = label.tabular ? el('div', { class: 'label-table-bar' }, [tableButton, doneButton]) : null;
  document.body.appendChild(measure);
  // The editor covers the text, not the label's grid box: the label's own
  // font at the current zoom, one line tall per line, centered where the text
  // is drawn, and growing from the text's aligned edge (or its center) just
  // as the drawn text does. Laid out again on each repaint, so it follows
  // zooming and panning like the drawing.
  const resize = () => {
    const b = label.bbox();
    const r = pane.getBoundingClientRect();
    const scale = r.width / editor.view.w;
    const screenX = (x) => r.left + (x - editor.view.x) * scale;
    const inset = label.math ? 0 : label.alignInset();
    const alignedEdge = align === 'left' ? screenX(b.x + inset) - editorPad
      : align === 'right' ? screenX(b.x + b.w - inset) + editorPad
        : screenX(b.x + b.w / 2);
    const fontPx = label.tabular ? parseFloat(getComputedStyle(input).fontSize) : Math.max(6, labelFontSize(label.style?.width) * scale);
    if (!label.tabular) input.style.fontSize = `${fontPx}px`;
    measure.textContent = input.value || ' ';
    measure.style.fontSize = input.style.fontSize;
    // Long text wraps inside the visible canvas instead of running off it,
    // and scrolls within the editor after even that is taller than the pane.
    const margin = 8;
    // Above the keyboard on the screen, too.
    const shown = visibleSpan();
    const paneTop = Math.max(r.top, shown.top);
    const paneBottom = Math.min(r.bottom, shown.top + shown.height);
    const width = Math.min(r.width - 2 * margin, Math.max(2 * fontPx, measure.getBoundingClientRect().width + 4));
    const wanted = align === 'left' ? alignedEdge : align === 'right' ? alignedEdge - width : alignedEdge - width / 2;
    const left = Math.min(Math.max(wanted, r.left + margin), r.right - margin - width);
    input.style.width = `${width}px`;
    input.style.left = `${left}px`;
    input.style.height = '0px';
    const lines = input.value.split('\n').length * fontPx * 1.2 + 4;
    const height = Math.min(paneBottom - paneTop - 2 * margin, Math.max(lines, input.scrollHeight + 2));
    input.style.height = `${height}px`;
    input.style.overflowY = input.scrollHeight > height + 1 ? 'auto' : 'hidden';
    const center = r.top + (b.y + b.h / 2 - editor.view.y) * scale;
    input.anchorY = center;
    const top = Math.min(Math.max(center - height / 2, paneTop + margin), paneBottom - margin - height);
    input.style.top = `${top}px`;
    if (tableBar) {
      // Below the source, or above it where the canvas ends.
      const bar = tableBar.getBoundingClientRect();
      const below = top + height + 4;
      tableBar.style.left = `${Math.max(r.left + margin, Math.min(left, r.right - margin - bar.width))}px`;
      tableBar.style.top = `${below + bar.height <= paneBottom ? below : Math.max(paneTop, top - bar.height - 4)}px`;
    }
  };
  input.relayout = resize;
  document.body.appendChild(input);
  if (tableBar) document.body.appendChild(tableBar);
  resize();
  input.addEventListener('input', resize);
  // Cells pasted in the table are its rows, or all of it (`tablePaste`).
  if (label.tabular) input.addEventListener('paste', (ev) => {
    if (tablePaste(ev, input)) return;
    const table = input.value.trim() ? null : pastedTable(ev.clipboardData?.getData('text/plain') || '');
    if (!table) return;
    ev.preventDefault();
    replaceFieldText(input, 0, input.value.length, formatNotesTable(table));
  });
  editor.inlineInput = input;
  render();
  input.focus({ preventScroll: true });
  revealInlineEdit();
  if (equationDraft) input.setSelectionRange(Math.min(1, input.value.length), Math.min(1, input.value.length));
  else if (label.tabular) input.setSelectionRange(tableCaret, tableCaret);
  else input.select();
  let closed = false;
  let prompting = false;
  const done = async (applyText) => {
    if (closed || prompting) return;
    // Free text keeps its first line's indent; only blank lines and trailing
    // space around it go.
    // A table is lined up as it is committed (tabular.js).
    const v = label.tabular ? formatTabular(input.value.trim())
      : freeText ? input.value.replace(/^(?:[ \t]*\n)+/, '').trimEnd() : input.value.trim();
    if (sizeOwner && applyText && v) {
      try {
        parseMosSize(v);
      } catch (err) {
        logLine(err.message, 'error');
        input.focus({ preventScroll: true });
        input.select();
        return false;
      }
    }
    const owner = label.owner ? editor.circuit.components.get(label.owner) : null;
    const namesNet = !!label.netId || !!(owner && INTERFACE_PIN_TYPES.has(owner.type));
    if (applyText && v && v !== label.text && namesNet) {
      const targetNet = label.netId ? editor.circuit.nets.get(label.netId) : interfacePortNet(owner);
      const conflicts = namedConnectionConflicts(v, {
        netId: targetNet?.id || null,
        ownerRefdes: owner?.refdes || null,
      });
      const portConflict = portNameConflict(conflicts, owner?.refdes);
      if (portConflict) {
        reportPortNameConflict(portConflict, v);
        input.focus({ preventScroll: true });
        input.select();
        return false;
      }
      if (conflicts.length) {
        prompting = true;
        const connect = await confirmNamedConnection(v, conflicts);
        prompting = false;
        if (!connect) {
          input.focus({ preventScroll: true });
          input.select();
          return false;
        }
      }
    }
    closed = true;
    editor.inlineInput = null;
    measure.remove();
    input.remove();
    tableBar?.remove();
    if (valueOwner) {
      // An emptied value hides the label with it (setValue's sync).
      if (applyText && v !== valueOwner.value) commit(() => setPartValue(editor.circuit, valueOwner.refdes, v));
    } else if (sizeOwner) {
      const refdes = sizeOwner.refdes;
      if (options.sizeDraft) {
        if (applyText && v) {
          editor.circuit.setComponentSize(refdes, v);
          recordHistoryEntry(initialSnapshot || snapshot());
        } else {
          editor.circuit.setComponentSize(refdes, null);
        }
        markModelChanged(false);
      } else if (applyText && !v) {
        commit(() => editor.circuit.setComponentSize(refdes, null));
      } else if (applyText && v !== formatMosSize(sizeOwner.size)) {
        commit(() => editor.circuit.setComponentSize(refdes, v));
      }
    } else if (provisional) {
      if (applyText && v) {
        try {
          renameLabelThroughModel(label, v);
          recordHistoryEntry(initialSnapshot || snapshot());
        } catch (err) {
          logLine(`net label edit canceled: ${err.message}`, 'error');
          restoreProvisionalLabel(label, initialName);
        }
      } else {
        restoreProvisionalLabel(label, initialName);
      }
      markModelChanged(false);
    } else if (options.markerDraft) {
      if (applyText) {
        try {
          label.setText(v);
          if (!v) editor.circuit.removeLabel(label.id);
          nameBar(v);
          namePeers(v);
          recordHistoryEntry(initialSnapshot || snapshot());
        } catch (err) {
          logLine(`reference marker label edit canceled: ${err.message}`, 'error');
          editor.circuit.removeLabel(label.id);
        }
      } else {
        editor.circuit.removeLabel(label.id);
      }
      markModelChanged(false);
    } else if (options.ownedLabelDraft) {
      if (applyText && v) {
        try {
          if (v !== label.text) renameLabelThroughModel(label, v);
          recordHistoryEntry(initialSnapshot || snapshot());
        } catch (err) {
          logLine(`component label edit canceled: ${err.message}`, 'error');
          editor.circuit.removeLabel(label.id);
        }
      } else if (editor.circuit.labels.has(label.id)) {
        editor.circuit.removeLabel(label.id);
      }
      markModelChanged(false);
    } else if (equationDraft) {
      // A fresh equation starts as `$$`; Escape, blur without content, or an
      // untouched draft must not leave a literal delimiter label behind.
      if (applyText && stripMathDelimiters(v)) {
        if (v !== label.text) commit(() => renameLabelThroughModel(label, v));
      } else if (editor.circuit.labels.has(label.id)) commit(() => editor.circuit.removeLabel(label.id));
    } else if (applyText && v && (v !== label.text || peers.length)) {
      const owner = label.owner ? editor.circuit.components.get(label.owner) : null;
      // Interface pins validate exactly like each other instance label: the
      // label is the component's identity, and a port additionally names its
      // net through the same rename. A switch's label is its phase instead.
      const ordinaryOwner = owner && !isReferenceMarker(owner) && !switchState(owner) && !label.math;
      if (ordinaryOwner) {
        const canonical = componentNameIdentity(v);
        if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(canonical)) {
          logLine(`Invalid component name "${v}".`, 'error');
        } else if (canonical !== owner.refdes && editor.circuit.components.has(canonical)) {
          logLine(`Component name "${canonical}" is already in use.`, 'error');
        } else {
          commit(() => renameLabelThroughModel(label, v));
        }
      } else {
        const corner = label.bbox();
        commit(() => {
          renameLabelThroughModel(label, v);
          nameBar(v);
          namePeers(v);
        });
        if (label.tabular) keepTableCorner(label, corner);
        if (switchState(owner)) noteTip('switch-phase-set');
      }
    }
    else if (options.removeOnEmpty && !v) commit(() => {
      if (label.owner && isReferenceMarker(editor.circuit.components.get(label.owner))) label.setText('');
      editor.circuit.removeLabel(label.id);
      nameBar('');
      namePeers('');
    });
    render();
    return true;
  };
  // Ctrl+, (comma) / Ctrl+. (period) wrap the selected text in subscript /
  // superscript markup `_{...}` / `^{...}`. Toggle off (un-wrap) by pressing
  // again on the same selection; a selection that mixes plain and sub/super
  // text reverts everything in it to normal. The canvas re-renders the markup
  // live so the effect is visible when editing.
  // Ctrl+, / Ctrl+. are handled here, live (side-panel.js installMarkupShortcuts).
  input.dataset.markupKeys = sizeOwner || valueOwner ? 'off' : 'own';
  const toggleMarkup = (mark) => {
    if (sizeOwner || valueOwner) return;
    const res = applyMarkup(input.value, input.selectionStart, input.selectionEnd, mark);
    if (!res) return;
    input.value = res.text;
    input.setSelectionRange(res.selStart, res.selEnd);
    if (provisional) {
      renameLabelThroughModel(label, res.text);
      markModelChanged(false);
    } else commit(() => renameLabelThroughModel(label, res.text));
    render();
  };
  // Its Table… menu is open: the menu returns the keyboard as it closes.
  let menuOpen = false;
  tableButton?.addEventListener('pointerdown', (ev) => ev.preventDefault());
  tableButton?.addEventListener('click', () => {
    menuOpen = true;
    if (!openTableMenu(tableButton, input)) input.focus({ preventScroll: true });
  });
  doneButton?.addEventListener('pointerdown', (ev) => ev.preventDefault());
  doneButton?.addEventListener('click', () => done(true));
  input.addEventListener('focus', () => { menuOpen = false; });
  bindInlineEditorKeys(input, done, {
    holds: () => menuOpen && !componentContextMenuEl.hidden,
    extraKeys: (ev) => {
      // A table takes the notes' keys: those of a table, Enter for the next
      // line, and Esc or Ctrl+Enter when it is done.
      if (label.tabular) {
        if (tableKeyDown(ev, input)) return true;
        if (ev.key === 'Enter' && !ev.ctrlKey && !ev.metaKey) return true;
        if (ev.key === 'Escape') { ev.preventDefault(); done(true); return true; }
      }
      if (ev.key === 'Tab' && freeText && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        const res = indentText(input.value, input.selectionStart, input.selectionEnd, ev.shiftKey);
        input.value = res.text;
        input.setSelectionRange(res.selStart, res.selEnd);
        input.dispatchEvent(new Event('input'));
        return true;
      }
      if (ev.key === 'Tab') {
        ev.preventDefault();
        done(true).then((committed) => {
          if (committed) cycleLabelSelection(ev.shiftKey ? -1 : 1, label.id);
        });
        return true;
      }
      if ((ev.ctrlKey || ev.metaKey) && (ev.key === ',' || ev.key === '.')) {
        ev.preventDefault();
        toggleMarkup(ev.key === ',' ? '_' : '^');
        return true;
      }
      return false;
    },
  });
}
