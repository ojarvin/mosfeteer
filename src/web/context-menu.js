/**
 * The right-click context menu on parts, wires, labels, and nets: its
 * selection, style, switch, signal-flow, and small-signal submenus, and the
 * panel rows' renames it offers.
 */

import { platformKeys } from './key-text.js';
import { PLOT_LEGEND_ROLE, isReferenceMarker, isShapeKind } from '../core/model.js';
import { arrowheadEnds, defaultArrowhead } from '../core/line-style.js';
import { supplyBarRow } from '../core/supply-bars.js';
import { switchGroupKey, switchPhase, switchPhases, switchState, switchesOf } from '../core/beats.js';
import { editNotesTable, notesTableActions, notesTableAt, tableCellCaret } from '../core/tabular.js';
import { listFigures } from '../core/figures.js';
import { figureDescription } from '../core/report.js';
import { canvasEl, componentContextMenuEl, componentsListEl, netsListEl, panelFilterEl } from './elements.js';
import { logLine } from './status-bar-ui.js';
import { clientToWorld } from './canvas-view.js';
import { SMALL_SIGNAL_TRANSISTOR_TYPES, SMALL_SIGNAL_RESISTOR_TYPES, SMALL_SIGNAL_OPAMP_TYPES, SMALL_SIGNAL_PORT_TYPES, analysisComponentTargets, analysisNetTargets, applyComponentAnalysis, applyNetAnalysis } from './analysis-ui.js';
import { editor } from './editor-state.js';
import { editComponentSize, inlineEditLabel } from './label-editor.js';
import { MOS_SIZE_ROLE, MOS_SIZE_TYPES, formatMosSize } from '../core/mos-size.js';
import { PART_VALUE_ROLE, VALUE_TYPES, valueText, valueUnit } from '../core/part-value.js';
import { setPartValue } from '../core/part-moves.js';
import { editInSizing } from './sizing-window.js';
import { WAVEFORM_TYPES } from '../core/components/current.js';
import { MUX_MAX_INPUTS, MUX_MIN_INPUTS } from '../core/components/mux.js';
import { ditherValueText, parseDither } from '../core/transfer-function.js';
import { joinSelectedLines, selectedLines } from './annotation-tools.js';
import { appendLinkContextItems, linkBubbleAt, openLinkBubbleMenu } from './hierarchy.js';
import { appendBeatContextItems, plainMarkup } from './beats-ui.js';
import { copyAsImage } from './export-ui.js';
import { openSwapPicker } from './insert-menu.js';
import { openArrangePicker } from './arrange-ui.js';
import { shortPlacementLabel } from './toolbar.js';
import { swapCandidates } from '../core/swap.js';
import { appendMarkupText, componentDisplayName, setPanelCollapsed, startComponentRename, startNetRename } from './side-panel.js';
import { openPlotSettings } from './data-plot-ui.js';
import { openPictureOptions } from './picture-options.js';
import { updatablePlot, updatePlot } from './signal-flow-ui.js';
import { figureUpdate } from './annotate-menu.js';
import { noteFigureAction, writeNoteAbout } from './notes-window.js';
import { takesFileTraces } from '../core/data-plot.js';
import { openPlotExport } from './plot-export-ui.js';
import { busWidth, netNamesConnect } from '../core/bus.js';
import { STACK_DEFAULT, fanStacks } from '../core/box-stack.js';
import { handleStyleControlClick, pasteStyle, pasteStyleChoices, pasteStyleFields, selectionStyleState, styleDefaults, syncStyleControls, wireStyleValue } from './style-controls.js';
import { activateCopy, activateMove, commit, deleteSelection, namedGroupNets, render, restackSelected, selectedComps, selectedLabels, selectedTransform, setLabelSelection, setSelection, supplyBarGroup, syncSelectedWire, targetAt } from './main.js';
import { noteTip } from './onboarding.js';

function contextStyleValue(target, field) {
  if (target?.kind === 'wire') {
    const { net, branch, segment } = target.value;
    return wireStyleValue(net, `${branch}:${segment}`, field);
  }
  return target?.value?.style?.[field] || styleDefaults(field);
}

function contextTargetType(target) {
  return ['component', 'net'].includes(target.kind)
    ? target.kind
    : target.kind === 'wire' ? 'wire' : 'label';
}

function contextMatches(target, candidate, criterion) {
  if (criterion === 'type' && contextTargetType(target) !== contextTargetType(candidate)) return false;
  if (criterion === 'type') {
    if (target.kind === 'component') return candidate.value.type === target.value.type;
    if (target.kind === 'net') return candidate.value.name === target.value.name;
    if (target.kind === 'wire') return true;
    return candidate.value.kind === target.value.kind &&
      !!candidate.value.owner === !!target.value.owner &&
      !!candidate.value.netId === !!target.value.netId;
  }
  if (criterion === 'color') return contextStyleValue(candidate, 'color') === contextStyleValue(target, 'color');
  if (criterion === 'lineStyle') return takesLineStyle(candidate) && contextStyleValue(candidate, 'lineStyle') === contextStyleValue(target, 'lineStyle');
  if (criterion === 'arrowhead') return takesArrowheads(candidate) && headCount(candidate) === headCount(target);
  return false;
}

/** Whether a target draws a line with a dash of its own: a wire, or a
 *  line, arrow, or box. */
const takesLineStyle = (target) => target.kind === 'wire' || (target.kind === 'label' && isShapeKind(target.value.kind));

/** Whether a target can have arrowheads: a wire, a line, or an arrow. */
const takesArrowheads = (target) => target.kind === 'wire' || (target.kind === 'label' && ['arrow', 'line'].includes(target.value.kind));

/** How many arrowheads a target draws, whichever way it points: 0, 1, or 2. */
function headCount(target) {
  const value = target.kind === 'wire'
    ? wireStyleValue(target.value.net, `${target.value.branch}:${target.value.segment}`, 'arrowhead')
    : target.value.style?.arrowhead || defaultArrowhead(target.value.kind);
  const ends = arrowheadEnds(value);
  return Number(ends.start) + Number(ends.end);
}

let componentContextTarget = null;
let componentContextSubmenu = null;

export function closeComponentContextMenu() {
  // A menu that is a pending question (for example the solder net-name choice)
  // treats any close without a pick as a cancellation.
  const dismiss = editor.contextMenuDismiss;
  editor.contextMenuDismiss = null;
  if (dismiss) dismiss();
  componentContextTarget = null;
  componentContextSubmenu = null;
  if (componentContextMenuEl) {
    componentContextMenuEl.hidden = true;
    componentContextMenuEl.classList.remove('analysis-attribute-menu', 'opens-left');
    componentContextMenuEl.replaceChildren();
  }
}

function contextCandidates(target, criterion) {
  if (['color', 'lineStyle', 'arrowhead'].includes(criterion)) {
    return [
      ...[...editor.circuit.components.values()].map((value) => ({ kind: 'component', value })),
      ...[...editor.circuit.labels.values()]
        .filter((value) => value.selectable !== false)
        .map((value) => ({ kind: 'label', value })),
      ...wireCandidates(),
    ];
  }
  if (target.kind === 'component') {
    return [...editor.circuit.components.values()].map((value) => ({ kind: 'component', value }));
  }
  if (target.kind === 'label') {
    return [...editor.circuit.labels.values()]
      .filter((value) => value.selectable !== false)
      .map((value) => ({ kind: 'label', value }));
  }
  if (target.kind === 'net') {
    return [...editor.circuit.nets.values()].map((value) => ({ kind: 'net', value }));
  }
  return wireCandidates();
}

/** Each drawn wire segment as a context-menu candidate. */
function wireCandidates() {
  const candidates = [];
  for (const net of editor.circuit.nets.values()) {
    const paths = net.paths();
    for (let branch = 0; branch < paths.length; branch++) {
      for (let segment = 1; segment < paths[branch].length; segment++) {
        candidates.push({ kind: 'wire', value: { net, branch, segment } });
      }
    }
  }
  return candidates;
}

function selectSameTarget(criterion) {
  const target = componentContextTarget;
  if (!target) return;
  const candidates = contextCandidates(target, criterion).filter((candidate) => contextMatches(target, candidate, criterion));
  const refs = candidates.filter(({ kind }) => kind === 'component').map(({ value }) => value.refdes);
  const labels = candidates.filter(({ kind }) => kind === 'label').map(({ value }) => value.id);
  const nets = candidates.filter(({ kind }) => kind === 'net').map(({ value }) => value.id);
  const wires = candidates.filter(({ kind }) => kind === 'wire')
    .map(({ value }) => `${value.net.id}:${value.branch}:${value.segment}`);
  setSelection(refs, target.kind === 'component' ? target.value.refdes : refs[0], true);
  setLabelSelection(labels, target.kind === 'label' ? target.value.id : labels[0], true);
  if (target.kind === 'net') {
    editor.selectedNets = new Set(nets);
    editor.selectedWire = null;
  }
  editor.selectedWires = new Set(wires);
  syncSelectedWire();
  closeComponentContextMenu();
  render();
}

function contextNet(target) {
  return target?.kind === 'wire' ? target.value.net : target?.kind === 'net' ? target.value : null;
}

function selectContextNet(target, { namedGroup = false, segment = false } = {}) {
  const net = contextNet(target);
  if (!net) return;
  const candidates = namedGroup && net.name
    ? [...editor.circuit.nets.values()].filter((candidate) => netNamesConnect(candidate.name, net.name))
    : namedGroupNets(net);
  setSelection([], null, true);
  setLabelSelection([], null, true);
  editor.selectedNets = new Set(candidates.flatMap((candidate) => namedGroupNets(candidate).map((item) => item.id)));
  editor.selectedWire = null;
  editor.selectedWires.clear();
  if (segment && target.kind === 'wire') {
    const { branch, segment: segmentIndex } = target.value;
    const key = `${net.id}:${branch}:${segmentIndex}`;
    editor.selectedWires.add(key);
    editor.selectedWire = { netId: net.id, branch, segment: segmentIndex };
  }
  syncSelectedWire();
  closeComponentContextMenu();
  render();
}

export function appendContextItem(parent, label, action, { disabled = false, active = false, mixed = false, shortcut = '', danger = false } = {}) {
  const item = document.createElement('button');
  item.type = 'button';
  item.textContent = label;
  if (danger) item.classList.add('context-item-danger');
  if (shortcut) {
    const hint = document.createElement('kbd');
    hint.className = 'context-item-shortcut';
    hint.textContent = platformKeys(shortcut);
    item.appendChild(hint);
  }
  item.setAttribute('role', active || mixed ? 'menuitemradio' : 'menuitem');
  if (active || mixed) {
    item.classList.add(active ? 'context-item-active' : 'context-item-mixed');
    item.setAttribute('aria-checked', mixed ? 'mixed' : 'true');
    const state = document.createElement('span');
    state.className = 'context-item-state';
    state.textContent = active ? '✓' : '•';
    state.setAttribute('aria-hidden', 'true');
    item.appendChild(state);
  }
  item.disabled = disabled;
  item.addEventListener('click', () => {
    if (item.disabled) return;
    action();
    closeComponentContextMenu();
    render();
  });
  parent.appendChild(item);
  return item;
}

function analysisChoiceState(targets, read, expected) {
  const values = targets.map(read);
  const matches = values.filter((value) => value === expected).length;
  return {
    active: values.length > 0 && matches === values.length,
    mixed: matches > 0 && matches < values.length,
  };
}

/** Add one keyboard-accessible nested menu. The same helper is used for
 * selection, net roles, and device attributes so canvas and side-panel menus
 * have identical hierarchy and interaction semantics. */
export function appendContextSubmenu(parent, label, build) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.textContent = label;
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');
  const arrow = document.createElement('span');
  arrow.textContent = '›';
  arrow.setAttribute('aria-hidden', 'true');
  trigger.appendChild(arrow);
  const submenu = document.createElement('div');
  submenu.className = 'context-submenu';
  submenu.setAttribute('role', 'menu');
  submenu.setAttribute('aria-label', label);
  build(submenu);
  const closeSiblings = () => {
    for (const sibling of parent.querySelectorAll(':scope > .context-submenu.open')) sibling.classList.remove('open');
    for (const siblingTrigger of parent.querySelectorAll(':scope > button[aria-expanded="true"]')) {
      siblingTrigger.setAttribute('aria-expanded', 'false');
      siblingTrigger.classList.remove('context-item-open');
    }
  };
  const open = () => {
    closeSiblings();
    submenu.classList.add('open');
    // Beside the menu on the side with room: left when the right runs off the window.
    const menu = submenu.closest('.component-context-menu');
    if (menu && submenu.getBoundingClientRect().right > window.innerWidth - 8) {
      menu.classList.add('opens-left');
      if (submenu.getBoundingClientRect().left < 8) menu.classList.remove('opens-left');
    }
    // Open level with the trigger row, then shift up only as far as needed to stay on screen.
    submenu.style.top = `${trigger.offsetTop - 5}px`;
    const overflow = submenu.getBoundingClientRect().bottom - (window.innerHeight - 8);
    if (overflow > 0) submenu.style.top = `${trigger.offsetTop - 5 - overflow}px`;
    componentContextSubmenu = submenu;
    trigger.setAttribute('aria-expanded', 'true');
    trigger.classList.add('context-item-open');
  };
  trigger.addEventListener('mouseenter', () => {
    trigger.focus({ preventScroll: true });
    open();
  });
  trigger.addEventListener('focus', open);
  trigger.addEventListener('click', open);
  trigger.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowLeft' || ev.key === 'Escape') {
      ev.preventDefault();
      submenu.classList.remove('open');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.classList.remove('context-item-open');
      trigger.focus();
      return;
    }
    if (ev.key === 'ArrowRight' || ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      open();
      submenu.querySelector('button:not(:disabled)')?.focus();
    }
  });
  parent.append(trigger, submenu);
  return submenu;
}

function appendContextSelectionMenu(menu, target) {
  appendContextSubmenu(menu, 'Select', (submenu) => {
    if (target.kind === 'component') {
      appendContextItem(submenu, 'Select this component', () => {
        setSelection([target.value.refdes]);
        setLabelSelection([], null, true);
      });
    } else if (target.kind === 'net' || target.kind === 'wire') {
      appendContextItem(submenu, 'Select this net', () => selectContextNet(target));
      if (target.kind === 'wire') appendContextItem(submenu, 'Select wire segment', () => selectContextNet(target, { segment: true }));
      const net = contextNet(target);
      if (target.kind === 'wire') {
        appendContextItem(submenu, 'Select same named nets', () => selectContextNet(target, { namedGroup: true }), { disabled: !net?.name });
      }
    }
    const phase = target.kind === 'component' ? switchPhase(target.value) : '';
    if (phase) {
      appendContextItem(submenu, 'Same switch phase', () => {
        setSelection(switchesOf(editor.circuit, switchGroupKey(target.value)).map((c) => c.refdes));
        setLabelSelection([], null, true);
      });
    }
    const typeLabel = target.kind === 'component' ? 'Same component type'
      : target.kind === 'wire' ? 'Same wire type'
        : target.kind === 'net' ? 'Same net name' : 'Same label type';
    const criteria = target.kind === 'net'
      ? [['type', typeLabel]]
      : [
        ['type', typeLabel], ['color', 'Same color'],
        ...(takesLineStyle(target) ? [['lineStyle', 'Same line style']] : []),
        ...(takesArrowheads(target) ? [['arrowhead', 'Same arrowheads']] : []),
      ];
    for (const [criterion, label] of criteria) {
      if (target.kind === 'net' && !target.value.name) continue;
      appendContextItem(submenu, label, () => selectSameTarget(criterion));
    }
  });
}

/** Put the selected switches on a phase: one already in the drawing, none
 * (each switch its own), or a new one typed into the label. */
function appendSwitchPhaseMenu(menu, target) {
  if (target.kind !== 'component' || !switchState(target.value)) return;
  const switches = selectedComps().filter((c) => switchState(c));
  const scope = switches.length ? switches : [target.value];
  const all = (test) => scope.every(test);
  const setPhase = (source) => {
    noteTip('phase-menu');
    commit(() => { for (const c of scope) editor.circuit.setValue(c.refdes, source); });
    logLine(`${scope.map((c) => c.refdes).join(', ')} ${source ? `on phase ${plainMarkup(source)}` : 'on no phase'}`);
  };
  appendContextSubmenu(menu, 'Phase', (submenu) => {
    // Each phase is offered with its complement (its name with an overbar).
    for (const { key, source } of switchPhases(editor.circuit, { complements: true })) {
      appendContextItem(submenu, plainMarkup(source), () => setPhase(source), { active: all((c) => switchGroupKey(c) === key) });
    }
    appendContextItem(submenu, 'None', () => setPhase(''), { active: all((c) => !switchPhase(c)) });
    appendContextItem(submenu, 'New phase…', () => setTimeout(() => {
      const label = editor.circuit.labelOf(target.value.refdes);
      if (label) inlineEditLabel(label);
    }, 0), { shortcut: 'Double-click label' });
  });
}

/** A voltage source's waveform: what it shows inside its circle. */
function appendWaveformMenu(menu, target) {
  const component = target.kind === 'component' ? target.value : null;
  if (!component || !WAVEFORM_TYPES.has(component.type)) return;
  const sources = selectedComps().filter((c) => WAVEFORM_TYPES.has(c.type));
  const scope = sources.length ? sources : [component];
  appendContextSubmenu(menu, 'Waveform', (submenu) => {
    for (const [label, value] of [['None', null], ['Sine', 'sine'], ['Pulse', 'pulse'], ['Noise', 'noise']]) {
      appendContextItem(submenu, label, () => {
        commit(() => { for (const c of scope) editor.circuit.setWaveform(c.refdes, value); });
        logLine(`${scope.map((c) => c.refdes).join(', ')} ${value ? `shows ${value}` : 'shows no waveform'}`);
      }, { active: scope.every((c) => c.waveform === value) });
    }
  });
}

/** A multiplexer's data inputs, 2 to 8. */
function appendMuxInputsMenu(menu, target) {
  const component = target.kind === 'component' ? target.value : null;
  if (component?.type !== 'mux') return;
  appendContextSubmenu(menu, 'Inputs', (submenu) => {
    for (let count = MUX_MIN_INPUTS; count <= MUX_MAX_INPUTS; count += 1) {
      appendContextItem(submenu, String(count), () => {
        if (commit(() => editor.circuit.setMuxInputs(component.refdes, count)) !== false) logLine(`${component.refdes} has ${count} inputs`);
      }, { active: component.muxInputs === count });
    }
  });
}

/** Where a size or value label stands, for each part it applies to: the
 *  right-clicked part, or all of the selection's parts of its kind. */
function appendLabelPlacement(submenu, parts, read, write, disabled) {
  const modes = new Set(parts.map(read));
  for (const [mode, text] of [['hidden', 'Hidden'], ['below', 'Below the name'], ['name', 'Instead of the name']]) {
    appendContextItem(submenu, text, () => commit(() => parts.forEach((part) => write(part, mode))), {
      disabled,
      active: !disabled && modes.size === 1 && modes.has(mode),
      mixed: !disabled && modes.size > 1 && modes.has(mode),
    });
  }
}

/** The right-clicked part with the selection's other parts of its kind. */
function partsLike(component, kind) {
  const selected = selectedComps();
  const others = selected.some((c) => c.refdes === component.refdes) ? selected.filter(kind) : [];
  return others.length ? others : [component];
}

// A size or value copied from a part's menu, to paste onto others: the
// text goes on the clipboard too, for the sizing window or a spreadsheet.
let copiedSize = null; // { w, l, m, replacesName?, hidden? }
let copiedValue = null; // { value, type }

function copyText(text) {
  navigator.clipboard?.writeText(text).catch(() => {});
}

/** Names as a log line lists them: M1, M2, M3. */
const listNames = (parts) => parts.map((c) => c.refdes).join(', ');

/** A transistor's W/L label: add or edit it, copy it and paste it onto
 *  others, choose where it stands, or take it away. Offered on the part and
 *  on its size label. */
function appendSizingMenu(menu, target) {
  const component = target.kind === 'component' ? target.value
    : target.value?.role === MOS_SIZE_ROLE ? editor.circuit.components.get(target.value.owner) : null;
  if (!component || !MOS_SIZE_TYPES.has(component.type)) return;
  const { refdes, size } = component;
  const parts = partsLike(component, (c) => MOS_SIZE_TYPES.has(c.type) && c.size);
  appendContextSubmenu(menu, 'Sizing', (submenu) => {
    appendContextItem(submenu, size ? 'Edit W/L…' : 'Add W/L…', () => setTimeout(() => editComponentSize(editor.circuit.components.get(refdes)), 0));
    appendContextItem(submenu, 'Copy size', () => {
      copiedSize = { ...size };
      copyText(formatMosSize(size));
      logLine(`Copied ${refdes}'s size ${formatMosSize(size)}`);
    }, { disabled: !size });
    // Onto each selected transistor; one without a size takes the copied
    // one's label placement too.
    const targets = partsLike(component, (c) => MOS_SIZE_TYPES.has(c.type));
    const pasted = copiedSize;
    appendContextItem(submenu, pasted ? `Paste size ${formatMosSize(pasted)}` : 'Paste size', () => {
      commit(() => targets.forEach((c) => editor.circuit.setComponentSize(c.refdes, pasted, c.size ? {} : { replacesName: !!pasted.replacesName, hidden: !!pasted.hidden })));
      logLine(`Pasted the size ${formatMosSize(pasted)} onto ${listNames(targets)}`);
      render();
    }, { disabled: !pasted });
    appendLabelPlacement(submenu, parts.filter((c) => c.size),
      (c) => (c.size.hidden ? 'hidden' : c.size.replacesName ? 'name' : 'below'),
      (c, mode) => editor.circuit.setComponentSize(c.refdes, c.size, { replacesName: mode === 'name', hidden: mode === 'hidden' }),
      !size);
    appendContextItem(submenu, 'Remove W/L', () => commit(() => editor.circuit.setComponentSize(refdes, null)), { disabled: !size });
  });
}

/** A passive's or source's value: edit it (in the sizing window), and
 *  whether and where its label shows it. */
function appendValueMenu(menu, target) {
  const component = target.kind === 'component' ? target.value
    : target.value?.role === PART_VALUE_ROLE ? editor.circuit.components.get(target.value.owner) : null;
  if (!component || !VALUE_TYPES.has(component.type)) return;
  const valued = (c) => VALUE_TYPES.has(c.type) && !!String(c.value ?? '').trim();
  const parts = partsLike(component, valued);
  appendContextSubmenu(menu, 'Value', (submenu) => {
    appendContextItem(submenu, valued(component) ? 'Edit value…' : 'Add value…', () => setTimeout(() => editInSizing(component.refdes, 'value'), 0));
    appendContextItem(submenu, 'Copy value', () => {
      copiedValue = { value: String(component.value).trim(), type: component.type };
      copyText(copiedValue.value);
      logLine(`Copied ${component.refdes}'s value ${valueText(copiedValue.value, component.type)}`);
    }, { disabled: !valued(component) });
    // Onto each selected part whose value is in the same unit (Ω, F, ...).
    const pasted = copiedValue;
    const fits = (c) => VALUE_TYPES.has(c.type) && !!pasted && valueUnit(c.type) === valueUnit(pasted.type);
    const targets = partsLike(component, fits);
    appendContextItem(submenu, pasted ? `Paste value ${valueText(pasted.value, pasted.type)}` : 'Paste value', () => {
      commit(() => targets.forEach((c) => setPartValue(editor.circuit, c.refdes, pasted.value)));
      logLine(`Pasted the value ${valueText(pasted.value, pasted.type)} onto ${listNames(targets)}`);
      render();
    }, { disabled: !fits(component) });
    appendLabelPlacement(submenu, parts.filter(valued),
      (c) => (c.valueLabel === 'replace' ? 'name' : c.valueLabel === 'beside' ? 'below' : 'hidden'),
      (c, mode) => editor.circuit.setValueLabel(c.refdes, mode === 'name' ? 'replace' : mode === 'below' ? 'beside' : null),
      !valued(component));
  });
}

/** A sum's or a multiplier's input signs: each input positive or
 *  negative, a choice of its own. */
function appendSignalFlowPolarityMenu(menu, target) {
  const component = target.kind === 'component' ? target.value : null;
  if (component?.type !== 'signal_sum' && component?.type !== 'signal_multiply') return;
  const inputs = component.terminalDefs.filter((terminal) => terminal.signalRole === 'input');
  const appendSigns = (submenu, terminal) => {
    // A sign shows beside a wired input only.
    const routed = !!editor.circuit.netOfTerminal({ comp: component.refdes, term: terminal.name });
    const negative = component.negativeInputs?.has(terminal.name) || false;
    for (const [label, sign] of [['Positive', false], ['Negative', true]]) {
      appendContextItem(submenu, label, () => {
        if (sign !== negative) commit(() => editor.circuit.setSignalInputNegative(component.refdes, terminal.name, sign));
      }, { disabled: !routed, active: routed && sign === negative });
    }
  };
  appendContextSubmenu(menu, 'Input polarity', (submenu) => {
    for (const terminal of inputs) appendContextSubmenu(submenu, `${terminal.name} input`, (signs) => appendSigns(signs, terminal));
  });
}

/** A dither source's shape, for each selected dither; its amplitude stays. */
function appendDitherShapeMenu(menu, target) {
  const component = target.kind === 'component' ? target.value : null;
  if (component?.type !== 'dither') return;
  const dithers = selectedComps().filter((c) => c.type === 'dither');
  const scope = dithers.length ? dithers : [component];
  const read = (c) => { try { return parseDither(c.value); } catch { return { shape: null, amplitude: 1 }; } };
  appendContextSubmenu(menu, 'Dither shape', (submenu) => {
    for (const [label, shape] of [['Rectangular', 'rect'], ['Triangular', 'tri'], ['Binary', 'bin'], ['Ternary', 'tern']]) {
      appendContextItem(submenu, label, () => {
        commit(() => { for (const c of scope) editor.circuit.setValue(c.refdes, ditherValueText({ ...read(c), shape })); });
        logLine(`${scope.map((c) => c.refdes).join(', ')} ${label.toLowerCase()}`);
      }, { active: scope.every((c) => read(c).shape === shape) });
    }
  });
}

/** The part's own options, each a choice among a few: a group of its own
 *  after the actions. */
function appendComponentOptions(menu, target) {
  if (target.kind !== 'component') return;
  const group = document.createElement('div');
  group.className = 'context-menu-group';
  appendSignalFlowPolarityMenu(group, target);
  appendDitherShapeMenu(group, target);
  appendSwitchPhaseMenu(group, target);
  appendWaveformMenu(group, target);
  appendMuxInputsMenu(group, target);
  if (target.value.type === 'supply') appendSupplyBarItem(group, target.value);
  if (group.childElementCount) menu.appendChild(group);
}

function appendContextSmallSignalMenu(menu, target) {
  const component = target.kind === 'component' ? target.value : null;
  const net = contextNet(target);
  if (target.kind !== 'component' && !net) return;
  if (net) {
    appendContextSubmenu(menu, 'Small-signal attributes', (submenu) => {
      const targets = analysisNetTargets(net);
      appendContextItem(submenu, 'DC bias / AC ground', () => applyNetAnalysis(net, { role: 'dc-bias', acGround: true }), analysisChoiceState(targets, (candidate) => candidate.analysis?.role === 'dc-bias' || candidate.analysis?.acGround, true));
      appendContextItem(submenu, 'Input node', () => applyNetAnalysis(net, { role: 'input', acGround: false }), analysisChoiceState(targets, (candidate) => candidate.analysis?.role, 'input'));
      appendContextItem(submenu, 'Output node', () => applyNetAnalysis(net, { role: 'output', acGround: false }), analysisChoiceState(targets, (candidate) => candidate.analysis?.role, 'output'));
      appendContextItem(submenu, 'Clear net role', () => applyNetAnalysis(net, { role: null, acGround: false }), {
        disabled: !targets.some((candidate) => candidate.analysis?.role || candidate.analysis?.acGround),
      });
    });
    return;
  }
  if (!hasComponentAttributes(component)) return;
  appendContextSubmenu(menu, 'Small-signal attributes', (submenu) => appendComponentAttributes(submenu, component));
}

/** Whether a part has small-signal attributes to set. */
export function hasComponentAttributes(component) {
  return [SMALL_SIGNAL_TRANSISTOR_TYPES, SMALL_SIGNAL_RESISTOR_TYPES, SMALL_SIGNAL_PORT_TYPES, SMALL_SIGNAL_OPAMP_TYPES].some((types) => types.has(component.type)) || component.type === 'diode';
}

/** A part's small-signal attributes, as menu items in `submenu`: the
 *  context menu's, and the side panel's Attributes… opens them too. */
function appendComponentAttributes(submenu, component) {
  const transistor = SMALL_SIGNAL_TRANSISTOR_TYPES.has(component.type);
  const resistor = SMALL_SIGNAL_RESISTOR_TYPES.has(component.type);
  const port = SMALL_SIGNAL_PORT_TYPES.has(component.type);
  const opamp = SMALL_SIGNAL_OPAMP_TYPES.has(component.type);
  const diode = component.type === 'diode';
  if (transistor) {
    const transistorTargets = analysisComponentTargets(component, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type));
    appendContextSubmenu(submenu, 'Device model', (modelMenu) => {
      appendContextItem(modelMenu, 'Triode device (r_ds resistor)', () => applyComponentAnalysis(component, { model: 'triode' }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.model, 'triode'));
      appendContextItem(modelMenu, 'Clear device model', () => applyComponentAnalysis(component, { model: null }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), {
        disabled: !transistorTargets.some((candidate) => candidate.analysis?.model),
      });
    });
    appendContextSubmenu(submenu, 'Output resistance', (roMenu) => {
      appendContextItem(roMenu, 'Ignore channel-length modulation (r_o → ∞)', () => applyComponentAnalysis(component, { channelLengthModulation: 'ignore' }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.channelLengthModulation, 'ignore'));
      appendContextItem(roMenu, 'Retain finite r_o', () => applyComponentAnalysis(component, { channelLengthModulation: 'finite' }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.channelLengthModulation, 'finite'));
      appendContextItem(roMenu, 'Clear r_o override', () => applyComponentAnalysis(component, { channelLengthModulation: null }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), {
        disabled: !transistorTargets.some((candidate) => candidate.analysis?.channelLengthModulation),
      });
    });
    appendContextSubmenu(submenu, 'Intrinsic gain', (gmroMenu) => {
      appendContextItem(gmroMenu, 'Assume g_m r_o ≫ 1', () => applyComponentAnalysis(component, { gmroLarge: true }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.gmroLarge, true));
      appendContextItem(gmroMenu, 'Retain finite g_m r_o', () => applyComponentAnalysis(component, { gmroLarge: false }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.gmroLarge, false));
      appendContextItem(gmroMenu, 'Clear g_m r_o override', () => applyComponentAnalysis(component, { gmroLarge: null }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), {
        disabled: !transistorTargets.some((candidate) => candidate.analysis?.gmroLarge !== null && candidate.analysis?.gmroLarge !== undefined),
      });
    });
    appendContextSubmenu(submenu, 'Body effect', (bodyMenu) => {
      appendContextItem(bodyMenu, 'Ignore body effect (V_BS = 0)', () => applyComponentAnalysis(component, { ignoreBodyEffect: true }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.ignoreBodyEffect, true));
      appendContextItem(bodyMenu, 'Retain body effect', () => applyComponentAnalysis(component, { ignoreBodyEffect: false }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.ignoreBodyEffect, false));
      appendContextItem(bodyMenu, 'Clear body-effect override', () => applyComponentAnalysis(component, { ignoreBodyEffect: null }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), {
        disabled: !transistorTargets.some((candidate) => candidate.analysis?.ignoreBodyEffect !== null && candidate.analysis?.ignoreBodyEffect !== undefined),
      });
    });
    // The device's own capacitances, per device: the analysis form carries
    // the same choice for the whole circuit.
    appendContextSubmenu(submenu, 'Device capacitances', (capMenu) => {
      appendContextItem(capMenu, 'Include C_gs and C_gd', () => applyComponentAnalysis(component, { parasitics: 'include' }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.parasitics, 'include'));
      appendContextItem(capMenu, 'Omit device capacitances', () => applyComponentAnalysis(component, { parasitics: 'omit' }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), analysisChoiceState(transistorTargets, (candidate) => candidate.analysis?.parasitics, 'omit'));
      appendContextItem(capMenu, 'Use the analysis window setting', () => applyComponentAnalysis(component, { parasitics: null }, (candidate) => SMALL_SIGNAL_TRANSISTOR_TYPES.has(candidate.type)), {
        disabled: !transistorTargets.some((candidate) => candidate.analysis?.parasitics),
      });
    });
  }
  if (resistor) {
    const resistorTargets = analysisComponentTargets(component, (candidate) => SMALL_SIGNAL_RESISTOR_TYPES.has(candidate.type));
    appendContextSubmenu(submenu, 'Resistance', (resistanceMenu) => {
      appendContextItem(resistanceMenu, 'Treat as R = ∞', () => applyComponentAnalysis(component, { resistance: 'infinite' }, (candidate) => SMALL_SIGNAL_RESISTOR_TYPES.has(candidate.type)), analysisChoiceState(resistorTargets, (candidate) => candidate.analysis?.resistance, 'infinite'));
      appendContextItem(resistanceMenu, 'Retain finite R', () => applyComponentAnalysis(component, { resistance: 'finite' }, (candidate) => SMALL_SIGNAL_RESISTOR_TYPES.has(candidate.type)), analysisChoiceState(resistorTargets, (candidate) => candidate.analysis?.resistance, 'finite'));
      appendContextItem(resistanceMenu, 'Clear resistance override', () => applyComponentAnalysis(component, { resistance: null }, (candidate) => SMALL_SIGNAL_RESISTOR_TYPES.has(candidate.type)), {
        disabled: !resistorTargets.some((candidate) => candidate.analysis?.resistance !== null && candidate.analysis?.resistance !== undefined),
      });
    });
  }
  if (diode) {
    // Forward biased, a diode is r_d; reverse biased (a clamp), it is open.
    const isDiode = (candidate) => candidate.type === 'diode';
    const diodeTargets = analysisComponentTargets(component, isDiode);
    const off = (candidate) => (candidate.analysis?.resistance === 'infinite' ? 'off' : 'on');
    appendContextSubmenu(submenu, 'Diode bias', (biasMenu) => {
      appendContextItem(biasMenu, 'Forward biased (r_d)', () => applyComponentAnalysis(component, { resistance: null }, isDiode), analysisChoiceState(diodeTargets, off, 'on'));
      appendContextItem(biasMenu, 'Off (open)', () => applyComponentAnalysis(component, { resistance: 'infinite' }, isDiode), analysisChoiceState(diodeTargets, off, 'off'));
    });
  }
  if (opamp) {
    // Ideal (inputs held equal) unless a finite gain A or one pole, A = omega_t / s.
    const isOpamp = (candidate) => SMALL_SIGNAL_OPAMP_TYPES.has(candidate.type);
    const opampTargets = analysisComponentTargets(component, isOpamp);
    const modelOf = (candidate) => candidate.analysis?.model || 'ideal';
    appendContextSubmenu(submenu, 'Opamp model', (opampMenu) => {
      appendContextItem(opampMenu, 'Ideal (infinite gain)', () => applyComponentAnalysis(component, { model: null }, isOpamp), analysisChoiceState(opampTargets, modelOf, 'ideal'));
      appendContextItem(opampMenu, 'Finite gain A', () => applyComponentAnalysis(component, { model: 'finite-gain' }, isOpamp), analysisChoiceState(opampTargets, modelOf, 'finite-gain'));
      appendContextItem(opampMenu, 'Single pole (A = ω_t / s)', () => applyComponentAnalysis(component, { model: 'gbw' }, isOpamp), analysisChoiceState(opampTargets, modelOf, 'gbw'));
    });
  }
  if (port) {
    const portTargets = analysisComponentTargets(component, (candidate) => SMALL_SIGNAL_PORT_TYPES.has(candidate.type));
    appendContextSubmenu(submenu, 'Port role', (roleMenu) => {
      appendContextItem(roleMenu, 'DC bias / AC ground', () => applyComponentAnalysis(component, { role: 'dc-bias' }, (candidate) => SMALL_SIGNAL_PORT_TYPES.has(candidate.type)), analysisChoiceState(portTargets, (candidate) => candidate.analysis?.role, 'dc-bias'));
      appendContextItem(roleMenu, 'Input node', () => applyComponentAnalysis(component, { role: 'input' }, (candidate) => SMALL_SIGNAL_PORT_TYPES.has(candidate.type)), analysisChoiceState(portTargets, (candidate) => candidate.analysis?.role, 'input'));
      appendContextItem(roleMenu, 'Output node', () => applyComponentAnalysis(component, { role: 'output' }, (candidate) => SMALL_SIGNAL_PORT_TYPES.has(candidate.type)), analysisChoiceState(portTargets, (candidate) => candidate.analysis?.role, 'output'));
      appendContextItem(roleMenu, 'Clear port role', () => applyComponentAnalysis(component, { role: null }, (candidate) => SMALL_SIGNAL_PORT_TYPES.has(candidate.type)), {
        disabled: !portTargets.some((candidate) => candidate.analysis?.role),
      });
    });
  }
}

/** The part's small-signal attributes in a menu of their own at (x, y). */
export function openComponentAttributesMenu(component, x, y) {
  const menu = openMenuAt(x, y, 'Small-signal attributes');
  if (menu) appendComponentAttributes(menu, component);
}

/** The side panel's style controls, laid out inline at the top of the context
 * menu so a right-click restyles without a trip to the panel. The controls are
 * cloned from the panel, so both share labels, icons, and data attributes; a
 * click keeps the menu open for the next field. */
function appendContextStyleStrip(menu) {
  const state = selectionStyleState();
  const panel = document.getElementById('style-panel');
  if (!state || !panel) return;
  const strip = document.createElement('div');
  strip.className = 'context-style-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Style');
  const clone = (selector) => {
    const node = panel.querySelector(selector).cloneNode(true);
    for (const el of [node, ...node.querySelectorAll('[id]')]) el.removeAttribute('id');
    for (const el of node.querySelectorAll('[aria-controls]')) el.removeAttribute('aria-controls');
    return node;
  };
  const row = (name, ...children) => {
    const el = document.createElement('div');
    el.className = 'context-style-row';
    if (name) el.dataset.styleRow = name;
    el.append(...children);
    strip.appendChild(el);
    return el;
  };
  row('', clone('#style-color'));
  // The panel tucks the dash patterns into a popover; here they sit between
  // the two arrowhead toggles, one click each.
  const line = document.createElement('div');
  line.className = 'segmented';
  line.setAttribute('role', 'group');
  line.setAttribute('aria-label', 'Line style and arrowheads');
  const patterns = [...panel.querySelectorAll('#style-line-menu [data-line-style]')].map((button) => {
    const copy = button.cloneNode(true);
    copy.removeAttribute('role');
    copy.setAttribute('aria-pressed', 'false');
    return copy;
  });
  line.append(clone('#style-arrow-start'), ...patterns, clone('#style-arrow-end'));
  row('line', line);
  row('', clone('#style-width-row .segmented'));
  row('text', clone('#style-text-row .style-text-controls'));
  strip.addEventListener('click', (ev) => handleStyleControlClick(strip, ev));
  syncStyleControls(strip, state);
  menu.appendChild(strip);
}

/** What a label's menu is headed with: what it is -- a figure by what it
 *  shows and its id (`figureDescription`: "Bode plot of A_v (small-signal)
 *  · F2"), else its kind (an equation, a table, text, a box, a picture by
 *  its name, ...). */
export function labelHeading(label) {
  const figure = !label.parent && listFigures(editor.circuit).find((entry) => entry.labels.includes(label));
  if (figure) {
    const words = figureDescription(figure);
    return `${words.charAt(0).toUpperCase()}${words.slice(1)} · ${figure.id}`;
  }
  if (label.role === PLOT_LEGEND_ROLE) return 'Legend entry';
  if (label.netId) return 'Net label';
  if (label.owner) return 'Label';
  if (label.parent) return 'Caption';
  if (label.kind === 'box') return label.image ? `Picture${label.image.name ? ` · ${label.image.name}` : ''}` : label.shape === 'circle' ? 'Circle' : 'Box';
  if (label.kind === 'line') return 'Line';
  if (label.kind === 'arrow') return 'Arrow';
  if (label.tabular) return 'Table';
  return label.math ? 'Equation' : 'Text';
}

/** A table's menu items: [label, action, key] in groups (`editNotesTable`). */
const TABLE_MENU = [
  [['Format', 'format', 'Alt+Shift+F']],
  [['Insert column left', 'insert-column-left'], ['Insert column right', 'insert-column-right'], ['Move column left', 'move-column-left', 'Alt+Shift+←'], ['Move column right', 'move-column-right', 'Alt+Shift+→'], ['Delete column', 'delete-column']],
  [['Insert row above', 'insert-row-above'], ['Insert row below', 'insert-row-below'], ['Move row up', 'move-row-up', 'Alt+Shift+↑'], ['Move row down', 'move-row-down', 'Alt+Shift+↓'], ['Delete row', 'delete-row']],
];
const TABLE_ALIGN = [['Left', 'align-left', 'left'], ['Center', 'align-center', 'center'], ['Right', 'align-right', 'right'], ['None', 'align-none', null]];

/** What to do with a table (`notesTableAt`'s, at its cell): the notes'
 *  Table… menu and a drawn table's right-click Table, alike. `apply(action)`
 *  does it. Returns the first item. */
export function appendTableItems(parent, table, apply) {
  const applies = notesTableActions(table);
  let first = null;
  for (const items of TABLE_MENU) {
    const group = document.createElement('div');
    group.className = 'context-menu-group';
    for (const [label, action, shortcut = ''] of items) {
      const item = appendContextItem(group, label, () => apply(action), { disabled: !applies[action], shortcut });
      first ||= item;
    }
    parent.append(group);
  }
  appendContextSubmenu(parent, 'Align column', (submenu) => {
    for (const [label, action, align] of TABLE_ALIGN) appendContextItem(submenu, label, () => apply(action), { active: table.align[table.column] === align });
  });
  return first;
}

/** A drawn table's cell under the client point: `{ row, column }`, rows
 *  counted as the table draws them (the heading 0); the first cell when
 *  the point is on none. */
function drawnTableCell(label, point) {
  const group = point && document.querySelector(`#canvas [data-label-id="${CSS.escape(label.id)}"]`);
  const rows = group ? [...group.querySelectorAll('.schematic-table tr')] : [];
  for (const [row, tr] of rows.entries()) {
    for (const [column, cell] of [...tr.children].entries()) {
      const box = cell.getBoundingClientRect();
      if (point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom) return { row, column };
    }
  }
  return { row: 0, column: 0 };
}

/** A table on the drawing's right-click Table: the notes' table edits, at
 *  the cell right-clicked, one undo step each. */
function appendDrawnTableMenu(parent, label) {
  if (!label.tabular) return;
  const { row, column } = drawnTableCell(label, contextPoint);
  const caret = tableCellCaret(label.text, row, column) ?? 0;
  const table = notesTableAt(label.text, caret);
  if (!table) return;
  appendContextSubmenu(parent, 'Table', (submenu) => {
    appendTableItems(submenu, table, (action) => {
      const result = editNotesTable(label.text, caret, action);
      if (!result || result.text === label.text) return;
      commit(() => label.setText(result.text));
      logLine(`table ${label.figure?.id || label.id}: ${action.replace(/-/g, ' ')}`, 'status');
    });
  });
}

/** Where the menu was opened, in client coordinates. */
let contextPoint = null;

/** Where the open menu ends when it opens above its place instead
 *  (`openMenuAt`'s `above`), or null. */
let menuAbove = null;

/** Keep the shared menu on screen as it fills: one that can run past the
 *  window's bottom opens above its button (`menuAbove`) when that has room,
 *  else moves up; one past the right edge moves left. */
function fitContextMenu() {
  const menu = componentContextMenuEl;
  if (!menu || menu.hidden) return;
  const rect = menuLayoutRect(menu);
  if (rect.bottom > window.innerHeight - 4) {
    const top = menuAbove !== null && menuAbove - rect.height >= 4 ? menuAbove - rect.height : window.innerHeight - 4 - rect.height;
    menu.style.top = `${Math.max(4, top)}px`;
  }
  if (rect.right > window.innerWidth - 4) menu.style.left = `${Math.max(4, window.innerWidth - 4 - rect.width)}px`;
}

/** The menu's box without its opening animation: the scale-in makes the
 *  drawn box smaller than the box the menu fills at its end. */
function menuLayoutRect(menu) {
  const top = parseFloat(menu.style.top) || 0;
  const left = parseFloat(menu.style.left) || 0;
  const height = menu.offsetHeight;
  const width = menu.offsetWidth;
  return { top, left, height, width, bottom: top + height, right: left + width };
}

if (componentContextMenuEl && typeof ResizeObserver === 'function') new ResizeObserver(fitContextMenu).observe(componentContextMenuEl);

/** Open the shared context menu at (x, y), kept on screen as it fills,
 *  under `heading`; `above`, the top of the button it opens under, lets it
 *  open above the button when there is no room below. Returns the menu to
 *  fill, or null when the page has none. */
export function openMenuAt(x, y, heading, { above = null } = {}) {
  if (!componentContextMenuEl) return null;
  closeComponentContextMenu();
  const menu = componentContextMenuEl;
  menuAbove = above;
  menu.hidden = false;
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - 250))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - 120))}px`;
  const title = document.createElement('div');
  title.className = 'context-menu-heading';
  title.textContent = heading;
  menu.appendChild(title);
  return menu;
}

export function openComponentContextMenu(target, x, y) {
  if (!componentContextMenuEl || !target) return;
  closeComponentContextMenu();
  componentContextTarget = target;
  menuAbove = null;
  contextPoint = { x, y };
  const menu = componentContextMenuEl;
  menu.classList.remove('analysis-attribute-menu');
  menu.hidden = false;
  if (x > window.innerWidth - 420) menu.classList.add('opens-left');
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - 250))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - 120))}px`;
  const heading = document.createElement('div');
  heading.className = 'context-menu-heading';
  const contextComponent = target.kind === 'component' ? target.value : null;
  const contextNetwork = contextNet(target);
  const scopeCount = contextComponent
    ? analysisComponentTargets(contextComponent).length
    : contextNetwork
      ? analysisNetTargets(contextNetwork).length
      : 1;
  const scopeSuffix = scopeCount > 1 ? ` (${scopeCount} selected)` : '';
  if (contextComponent) appendMarkupText(heading, componentDisplayName(contextComponent));
  else if (contextNetwork) appendMarkupText(heading, contextNetwork.name || '(unnamed net)');
  else heading.textContent = target.kind === 'label' ? labelHeading(target.value) : 'Selection';
  const headingMeta = contextComponent ? shortPlacementLabel(contextComponent.type) : contextNetwork ? contextNetwork.id : '';
  const meta = [headingMeta, scopeSuffix.trim()].filter(Boolean).join(' ');
  if (meta) heading.append(` · ${meta}`);
  menu.appendChild(heading);
  appendContextStyleStrip(menu);
  appendContextActions(menu, target);
  appendComponentOptions(menu, target);
  appendContextSelectionMenu(menu, target);
  appendSizingMenu(menu, target);
  appendValueMenu(menu, target);
  appendContextSmallSignalMenu(menu, target);
  // No Close item: Escape or a click elsewhere closes the menu, as menus do.
  appendContextDelete(menu);
  fitContextMenu();
  menu.querySelector('button:not(:disabled)')?.focus();
}

/** Right-clicking an unselected object makes it the selection, so menu actions have one clear scope. */
export function selectContextTarget(target) {
  if (target.kind === 'component') {
    if (editor.multi.has(target.value.refdes)) return;
    setSelection(supplyBarGroup(target.value.refdes), target.value.refdes);
    setLabelSelection([], null, true);
    editor.selectedNets = new Set();
  } else if (target.kind === 'label') {
    if (editor.selLabels.has(target.value.id)) return;
    setSelection([]);
    setLabelSelection([target.value.id]);
  } else if (target.kind === 'wire' && editor.selectedWires?.has(`${target.value.net.id}:${target.value.branch}:${target.value.segment}`)) {
    // A segment of a wire selection keeps it: its menu acts on all of them
    // (arrowheads on each Shift-selected segment, say).
    return;
  } else if (target.kind === 'net' || target.kind === 'wire') {
    const net = contextNet(target);
    if (!net || editor.selectedNets.has(net.id)) return;
    setSelection([]);
    setLabelSelection([]);
    editor.selectedNets = new Set(namedGroupNets(net).map((member) => member.id));
  }
}

function renameFromPanel(listEl, selector, start) {
  const section = listEl.closest('.panel-group');
  if (section?.classList.contains('collapsed')) setPanelCollapsed(section.dataset.panel, false);
  let row = listEl.querySelector(selector);
  if (!row && panelFilterEl?.value) {
    panelFilterEl.value = '';
    panelFilterEl.dispatchEvent(new Event('input'));
    row = listEl.querySelector(selector);
  }
  const ref = row?.querySelector('.ref');
  if (!ref) return;
  row.scrollIntoView({ block: 'nearest' });
  start(ref);
}

/** Join a supply's bar with its aligned same-rail neighbors. A selection of
 *  several supplies is the scope; a single supply joins its whole row, because a
 *  bar needs two ends. The join is visual only (see core/supply-bars.js). */
function appendSupplyBarItem(group, comp) {
  const selectedSupplies = [...editor.multi].filter((ref) => editor.circuit.components.get(ref)?.type === 'supply');
  const scope = selectedSupplies.length > 1 ? selectedSupplies : supplyBarRow(editor.circuit, comp.refdes);
  // Joining pairs each supply only with same-named neighbors, so a selection
  // spanning VDD and VDD2 rows joins each rail's own bars. It splits only
  // when everything in scope is already joined.
  const joined = scope.length > 0 && scope.every((ref) => editor.circuit.components.get(ref)?.joinBar);
  const mixed = !joined && scope.some((ref) => editor.circuit.components.get(ref)?.joinBar);
  appendContextItem(group, scope.length > 1 ? 'Join supply bars' : 'Join supply bars (no aligned supply)', () => {
    commit(() => {
      for (const ref of scope) editor.circuit.setSupplyBarJoin(ref, !joined);
    });
    logLine(`${joined ? 'split' : 'joined'} supply bar: ${scope.join(', ')}`, 'status');
  }, { disabled: scope.length < 2 && !joined, active: joined, mixed });
}

function appendContextActions(menu, target) {
  const group = document.createElement('div');
  group.className = 'context-menu-group';
  const later = (fn) => () => setTimeout(fn, 0);
  if (target.kind === 'component') {
    const comp = target.value;
    const renamable = !isReferenceMarker(comp) && comp.type !== 'block' && comp.type !== 'solder';
    if (renamable) {
      appendContextItem(group, 'Rename…', later(() => renameFromPanel(componentsListEl, `[data-refdes="${CSS.escape(comp.refdes)}"]`, (ref) => startComponentRename(comp, ref))), { shortcut: 'Double-click' });
    }
    appendContextItem(group, 'Rotate', () => selectedTransform('rotate'), { shortcut: 'r' });
    appendContextItem(group, 'Mirror horizontally', () => selectedTransform('mirror-x'), { shortcut: 'Shift+R' });
    appendContextItem(group, 'Mirror vertically', () => selectedTransform('mirror-y'), { shortcut: 'Ctrl/Cmd+R' });
    if (swapCandidates(comp.type).length) {
      appendContextItem(group, 'Change type…', later(() => openSwapPicker(selectedComps().length ? selectedComps() : [comp])), { shortcut: 'z' });
    }
    if (selectedComps().length > 1 && selectedComps().includes(comp)) {
      appendContextItem(group, 'Arrange like…', later(() => void openArrangePicker()), { shortcut: 'Shift+Q' });
    }
    appendLinkContextItems(group, comp);
    appendDrawingOnlyItem(group, comp);
    appendFigureUpdateItem(group, comp);
    appendNotesItem(group, comp, comp.type === 'solder' ? null : comp.refdes);
    appendBeatContextItems(group, target);
  } else if (target.kind === 'label') {
    if (target.value.kind === 'label') appendContextItem(group, 'Edit text…', later(() => inlineEditLabel(target.value)), { shortcut: 't' });
    appendDrawnTableMenu(group, target.value);
    const lines = selectedLines();
    if (target.value.kind === 'line' && lines.length > 1) appendContextItem(group, `Join ${lines.length} lines`, joinSelectedLines);
    if (takesFileTraces(target.value)) appendContextItem(group, 'Plot settings…', later(() => openPlotSettings(target.value)));
    if (target.value.kind === 'box' && target.value.image) appendContextItem(group, 'Picture…', later(() => openPictureOptions(target.value)));
    if (updatablePlot(target.value)) appendContextItem(group, 'Update plot', later(() => void updatePlot(target.value)));
    else appendFigureUpdateItem(group, target.value);
    appendNotesItem(group, target.value);
    if (target.value.plot) appendContextItem(group, 'Export data…', later(() => openPlotExport(target.value)));
    if (target.value.plot) appendPlotColorsItem(group, target.value);
    appendBoxShapeItem(group, target.value);
    appendBoxStackMenu(group, target.value);
    appendBeatContextItems(group, target);
  } else if (target.kind === 'net' || target.kind === 'wire') {
    const net = contextNet(target);
    appendContextItem(group, 'Rename net…', later(() => renameFromPanel(netsListEl, `#net-option-${CSS.escape(net.id)}`, (ref) => startNetRename(net, ref))));
    if (net.name) appendContextItem(group, 'Add to notes', later(() => writeNoteAbout(net.name)));
    if (busWidth(net.name)) {
      const slash = !net.busSlashHidden;
      appendContextItem(group, 'Show bus slash', () => {
        commit(() => editor.circuit.setBusSlashShown(net, !slash));
        logLine(`${slash ? 'Hid' : 'Showed'} the bus slash of ${net.name}.`, 'status');
      }, { active: slash });
      const shown = !!net.busCount;
      appendContextItem(group, `Show bit count (${busWidth(net.name)})`, () => {
        commit(() => editor.circuit.setBusCountShown(net, !shown));
        logLine(`${shown ? 'Hid' : 'Showed'} the bit count of ${net.name}.`, 'status');
      }, { active: shown && slash, disabled: !slash });
    }
    appendFanItems(group, net);
  }
  if (target.kind !== 'net' && target.kind !== 'wire') {
    appendContextItem(group, 'Move', () => activateMove('connected'), { shortcut: 'm' });
    appendContextItem(group, 'Move without wires', () => activateMove('detached'), { shortcut: 'Shift+M' });
    appendContextItem(group, 'Copy', activateCopy, { shortcut: 'c' });
    appendContextItem(group, 'Copy as image', copyAsImage, { shortcut: 'Ctrl/Cmd+Shift+C' });
    appendContextItem(group, 'Bring to front', () => restackSelected('front'), { shortcut: 'Shift+↑' });
    appendContextItem(group, 'Send to back', () => restackSelected('back'), { shortcut: 'Shift+↓' });
  }
  if (target.kind === 'net' || target.kind === 'wire') appendContextItem(group, 'Copy as image', copyAsImage, { shortcut: 'Ctrl/Cmd+Shift+C' });
  menu.appendChild(group);
  appendPasteStyleMenu(menu);
}

/** Paste style: all of a copied object's style (Ctrl/Cmd+Shift+V), or one
 *  part of it at a time, as it applies to the selection. */
function appendPasteStyleMenu(menu) {
  const choices = pasteStyleChoices();
  if (!choices.length) return;
  appendContextSubmenu(menu, 'Paste style', (submenu) => {
    appendContextItem(submenu, 'All', () => pasteStyle(), { shortcut: 'Ctrl/Cmd+Shift+V' });
    for (const { field, name } of choices) appendContextItem(submenu, name, () => pasteStyleFields([field]));
  });
}

/** Drawing only: the selected parts stay drawn and checked, and no
 *  analysis reads them (a placed small-signal model). */
function appendDrawingOnlyItem(group, comp) {
  const parts = selectedComps().length ? selectedComps() : [comp];
  const on = parts.filter((part) => part.drawingOnly).length;
  appendContextItem(group, 'Drawing only', () => {
    const next = on < parts.length;
    commit(() => { for (const part of parts) part.drawingOnly = next; });
    const names = parts.length === 1 ? parts[0].refdes : `${parts.length} parts`;
    logLine(next ? `${names}: drawing only, no analysis reads ${parts.length === 1 ? 'it' : 'them'}` : `${names}: analyzed again`, 'status');
  }, { active: on === parts.length, mixed: on > 0 && on < parts.length });
}

/** Colored traces: the selected plots' traces in their colors, or in
 *  black told apart by dash (the plot right-clicked, outside the selection). */
function appendPlotColorsItem(group, box) {
  const selected = selectedLabels().filter((label) => label.plot);
  const plots = selected.includes(box) ? selected : [box];
  const on = plots.filter((plot) => !plot.style.blackTraces).length;
  appendContextItem(group, 'Colored traces', () => {
    const next = on < plots.length;
    commit(() => { for (const plot of plots) editor.circuit.setPlotTraceColors(plot, next); });
    const which = plots.length === 1 ? 'the plot\'s' : `${plots.length} plots'`;
    logLine(next ? `${which} traces in their colors` : `${which} traces in black, each with its own dash`, 'status');
  }, { active: on === plots.length, mixed: on > 0 && on < plots.length });
}

/** Circle: a plain box drawn as a circle, or back as a box. */
function appendBoxShapeItem(group, box) {
  if (box.kind !== 'box' || box.plot || box.image || box.table || box.timing) return;
  const circle = box.shape === 'circle';
  appendContextItem(group, 'Circle', () => {
    commit(() => editor.circuit.setBoxShape(box, circle ? null : 'circle'));
    logLine(circle ? 'drawn as a box' : 'drawn as a circle', 'status');
  }, { active: circle, shortcut: 'z' });
}

/** Stack: copies of a plain box's outline behind it (box-stack.js), and
 *  which way they go. */
function appendBoxStackMenu(group, box) {
  if (box.kind !== 'box' || box.plot || box.image || box.table || box.shape) return;
  const stack = box.stack;
  const set = (next, text) => {
    commit(() => editor.circuit.setBoxStack(box, next));
    logLine(text, 'status');
  };
  appendContextSubmenu(group, 'Stack', (submenu) => {
    appendContextItem(submenu, 'None', () => set(null, 'box not stacked'), { active: !stack });
    for (const copies of [1, 2, 3, 4]) {
      const step = stack || STACK_DEFAULT;
      appendContextItem(submenu, `${copies} ${copies === 1 ? 'copy' : 'copies'}`, () => set({ ...step, copies }, `box stacked, ${copies} ${copies === 1 ? 'copy' : 'copies'}`), { active: stack?.copies === copies });
    }
    const step = Math.abs(stack?.dx || STACK_DEFAULT.dx);
    for (const [label, dx, dy] of [['Up and right', step, -step], ['Down and right', step, step], ['Up and left', -step, -step], ['Down and left', -step, step]]) {
      appendContextItem(submenu, label, () => set({ ...stack, dx, dy }, `stack ${label.toLowerCase()}`), { disabled: !stack, active: stack?.dx === dx && stack?.dy === dy });
    }
  });
}

/** Fan in/out: for each stacked box the wire enters, a short wire into
 *  each copy. */
function appendFanItems(group, net) {
  const boxes = fanStacks(editor.circuit, net.paths());
  for (const box of boxes) {
    const on = net.fans.includes(box.id);
    const caption = [...editor.circuit.labels.values()].find((label) => label.parent === box.id)?.text;
    const label = boxes.length > 1 ? `Fan in/out (${caption || box.id})` : 'Fan in/out';
    appendContextItem(group, label, () => {
      commit(() => editor.circuit.setNetFan(net, box, !on));
      logLine(`${net.name || net.id} ${on ? 'no longer fans into' : 'fans into'} the stack`, 'status');
    }, { active: on });
  }
}

/** Delete, the destructive action, last and in a group of its own. */
function appendContextDelete(menu) {
  const group = document.createElement('div');
  group.className = 'context-menu-group context-menu-end';
  appendContextItem(group, 'Delete', deleteSelection, { shortcut: 'Del', danger: true });
  menu.appendChild(group);
}

/** Open the context menu for whatever is under a client point. */
/** The menu's target for the topmost object under the pointer (targetsAt):
 *  a net label opens its net's menu, an annotation its own. */
function menuTarget(top) {
  if (!top) return null;
  if (top.label) {
    const net = top.label.netId ? editor.circuit.nets.get(top.label.netId) : null;
    return net ? { kind: 'net', value: net } : { kind: 'label', value: top.label };
  }
  const component = top.refdes ? editor.circuit.components.get(top.refdes) : null;
  if (component) return { kind: 'component', value: component };
  if (top.kind === 'wire') return { kind: 'wire', value: { net: top.hit.net, branch: top.hit.branch, segment: top.hit.seg } };
  return null;
}

export function openContextMenuAt(clientX, clientY) {
  const world = clientToWorld(clientX, clientY);
  const target = menuTarget(targetAt(world));
  const bubble = target ? null : linkBubbleAt(world);
  if (target) {
    selectContextTarget(target);
    render();
    openComponentContextMenu(target, clientX, clientY);
  } else if (bubble) openLinkBubbleMenu(bubble.refdes, clientX, clientY);
  else closeComponentContextMenu();
}
// As in desktop menus, hovering another item closes submenus it is not part
// of. The short delay lets a diagonal move from a trigger reach its submenu
// across the rows in between.
let contextHoverButton = null;
let contextHoverTimer = 0;

function closeStrayContextSubmenus(button) {
  if (!componentContextMenuEl || componentContextMenuEl.hidden || !componentContextMenuEl.contains(button)) return;
  for (const submenu of componentContextMenuEl.querySelectorAll('.context-submenu.open')) {
    const trigger = submenu.previousElementSibling;
    if (submenu.contains(button) || trigger === button) continue;
    submenu.classList.remove('open');
    trigger?.setAttribute('aria-expanded', 'false');
    trigger?.classList.remove('context-item-open');
    // Hovering a trigger focuses it; hand focus on so neither the old row
    // stays highlighted nor :focus-within keeps the submenu showing.
    if (document.activeElement === trigger || submenu.contains(document.activeElement)) button.focus({ preventScroll: true });
  }
}

/** The highlight follows the pointer immediately, as in a native menu: only
 *  the hovered row and the triggers of the submenus it sits in stay lit,
 *  when a submenu being left stays open for the hover delay. */
function relightContextTriggers(button) {
  for (const trigger of componentContextMenuEl.querySelectorAll('button.context-item-open')) {
    if (trigger !== button && !trigger.nextElementSibling?.contains(button)) trigger.classList.remove('context-item-open');
  }
  for (let submenu = button.closest('.context-submenu'); submenu; submenu = submenu.parentElement?.closest('.context-submenu')) {
    if (submenu.classList.contains('open')) submenu.previousElementSibling?.classList.add('context-item-open');
  }
}

/** Off the rows, a plain row lets go of the highlight; the trigger of an
 *  open submenu keeps it. */
function releaseContextHover() {
  contextHoverButton = null;
  const active = document.activeElement;
  if (componentContextMenuEl.contains(active) && !active.classList.contains('context-item-open')) active.blur();
}

/** Up and down step through the menu's items (those of the open submenu
 *  when focus is in it), wrapping; Home and End jump to either end. */
function moveMenuFocus(key) {
  const menu = componentContextMenuEl;
  const active = menu.contains(document.activeElement) ? document.activeElement : null;
  const scope = active?.closest('.context-submenu') || menu;
  const items = [...scope.querySelectorAll('button')].filter((button) => !button.disabled
    && (button.closest('.context-submenu') || menu) === scope && button.getClientRects().length);
  if (!items.length) return;
  const index = items.indexOf(active);
  const next = key === 'Home' ? 0
    : key === 'End' ? items.length - 1
      : index < 0 ? (key === 'ArrowDown' ? 0 : items.length - 1)
        : (index + (key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next].focus({ preventScroll: true });
}

export function installContextMenu() {
  // A right press stops its own contextmenu event (right-press.js). The ones
  // that come here are from the keyboard: the menu key or Shift+F10.
  canvasEl.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    openContextMenuAt(ev.clientX, ev.clientY);
  });
  // The browser's own menu never opens over the editor's menus.
  window.addEventListener('contextmenu', (ev) => {
    if (componentContextMenuEl?.contains(ev.target) || editor.radialMenuEl?.contains(ev.target)) ev.preventDefault();
  }, true);
  // A pointer press, not a mouse one: the Atlas desk prevents the default of
  // its pointer presses, and with it the mouse events that follow them.
  window.addEventListener('pointerdown', (ev) => {
    if (componentContextMenuEl?.hidden || componentContextMenuEl.contains(ev.target)) return;
    closeComponentContextMenu();
  });
  componentContextMenuEl?.addEventListener('mouseover', (ev) => {
    const button = ev.target.closest?.('button');
    if (!button) { releaseContextHover(); return; }
    if (button === contextHoverButton) return;
    contextHoverButton = button;
    relightContextTriggers(button);
    // The keyboard's place follows the pointer, as in a native menu: an
    // item left focused by the arrows can stay lit beside the hovered one.
    if (!button.disabled && document.activeElement !== button && componentContextMenuEl.contains(document.activeElement)) {
      button.focus({ preventScroll: true });
    }
    window.clearTimeout(contextHoverTimer);
    contextHoverTimer = window.setTimeout(() => closeStrayContextSubmenus(button), 150);
  });
  componentContextMenuEl?.addEventListener('mouseleave', releaseContextHover);
  window.addEventListener('keydown', (ev) => {
    // A net name question is pending from the edit on, its menu a frame later.
    if (componentContextMenuEl?.hidden && !editor.pendingNetNameChoice) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      closeComponentContextMenu();
      return;
    }
    if (ev.key === 'ArrowLeft' && componentContextSubmenu?.contains(document.activeElement)) {
      ev.preventDefault();
      componentContextSubmenu.classList.remove('open');
      componentContextSubmenu.previousElementSibling?.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) {
      ev.preventDefault();
      moveMenuFocus(ev.key);
    }
  });
}

/** Add to notes: the figure or the named picture that `member` (a label or
 *  a part) is in; for a part of the circuit, a line about it (`name`). */
function appendNotesItem(group, member, name = null) {
  const figure = listFigures(editor.circuit).find((candidate) => candidate.labels.includes(member) || candidate.components.includes(member));
  const action = figure || member.image?.name ? noteFigureAction(figure ? figure.id : member.image.name)
    : name ? { text: 'Add to notes', run: () => writeNoteAbout(name) } : null;
  if (action) appendContextItem(group, action.text, () => setTimeout(action.run, 0));
}

/** A figure's Update (annotate-menu.js figureUpdate), when a tool draws it again. */
function appendFigureUpdateItem(group, member) {
  const update = figureUpdate(member);
  if (update) appendContextItem(group, update.text, () => setTimeout(update.run, 0));
}
