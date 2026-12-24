/**
 * What the radial menu offers on the canvas, by what is under the press:
 *
 *   paper   the parts of this kind of drawing (radial-palettes.js)
 *   pin     connect it, or name, highlight, and disconnect its net
 *   part    turn, mirror, copy, move, and delete it, its value, its type
 *   wire    its net: name, label, highlight, tidy, delete the run
 *   label   a text, a net label, a box, a line, or a plot: its look and its place
 *   ghost   the part on its way to its place: turn it, or change its type
 *   drop    the end of a wire dropped in space: the part to put there
 *
 * A part or a label in a selection of several acts on all of them. Copy,
 * Delete, and Move are in the same places in each ring that has them.
 */

import { drawingDomain } from '../core/components/categories.js';
import { getSymbol } from '../core/components/index.js';
import { snap, GRID } from '../core/grid.js';
import { INTERFACE_PIN_TYPES, NET_HIGHLIGHT_COLORS, isReferenceMarker, isShapeKind } from '../core/model.js';
import { addPinRail } from '../core/pin-rails.js';
import { pinRun } from '../core/pin-run.js';
import { addTerminalStubs } from '../core/stubs.js';
import { swapCandidates } from '../core/swap.js';
import { setHighlightFrom, switchGroupKey, switchPhases, switchState } from '../core/beats.js';
import { COLOR_PALETTE, DEFAULT_INK, resolveColor } from '../core/style.js';
import { STACK_DEFAULT } from '../core/box-stack.js';
import { partKind } from '../core/parts-table.js';
import { setPlotAxis, takesFileTraces } from '../core/data-plot.js';
import { paneLayout, paneScales, takesScales } from '../core/plot-panes.js';
import { isSignalBlock } from '../core/transfer-function.js';
import { quickAddPlacement } from './gestures.js';
import { noteTip } from './onboarding.js';
import { editor } from './editor-state.js';
import { clientToWorld } from './canvas-view.js';
import { flipInputSign, isJunction, signedInputs } from './signal-inputs.js';
import { openComponentContextMenu, selectContextTarget, setSwitchPhase } from './context-menu.js';
import { PLACEMENT_LABELS, shortPlacementLabel } from './toolbar.js';
import { beginPlacing, openQuickAdd, placeAtWireEnd, swapParts } from './insert-menu.js';
import { placeNetLabelAt } from './annotation-tools.js';
import { activeBeatIndex, flipSelectedSwitches, plainMarkup, selectedSwitchesClosed } from './beats-ui.js';
import { inlineEditLabel } from './label-editor.js';
import { applySelectedStyle, toggleSelectedLabelFont } from './style-controls.js';
import { openPlotSettings } from './data-plot-ui.js';
import { openPlotExport } from './plot-export-ui.js';
import { openPictureOptions } from './picture-options.js';
import { figureUpdate } from './annotate-menu.js';
import { updatablePlot, updatePlot } from './signal-flow-ui.js';
import { openArrangePicker } from './arrange-ui.js';
import { editValues } from './value-edit.js';
import { logLine } from './status-bar-ui.js';
import { keepRadialMenu, openRadialMenu } from './radial-menu.js';
import { BLOCKS, MORE, PALETTES, TILE_LABELS, WIRE_END } from './radial-palettes.js';
import {
  activateAlign, activateCopy, activatePlace, activateSelect, applyEditorSelection, applyJson, beginCopySource, commit, deleteSelection,
  editSelectionText, endGestureWire, moveSelection, render, restackSelected, selectedComps, selectedLabels, selectedTransform, setSelection, snapshot, startWireFromPoint,
  stubSelection, tidyNow, transformPendingComponent,
} from './main.js';

/** One undoable edit; a failed one leaves the drawing as it was. */
function edit(fn) {
  const before = snapshot();
  const result = commit(fn);
  if (result === false) applyJson(before);
  return result || null;
}

// ----- parts to add --------------------------------------------------------------

const tileLabel = (type) => TILE_LABELS[type] || shortPlacementLabel(type);

/** A type's tile: `place(type, radial)` puts it down. */
const partItem = (type, place, label = tileLabel(type)) => ({
  label, title: PLACEMENT_LABELS[type] || label, symbol: type, run: (radial) => place(type, radial),
});

/** A palette's sector: a type, or a set whose first type a flick places. */
function sectorItem(sector, place) {
  if (typeof sector === 'string') return partItem(sector, place);
  const { label, types } = sector;
  return { ...partItem(types[0], place, label), ...(types.length > 1 ? { children: types.map((type) => partItem(type, place)) } : {}) };
}

// A pick arms the part as a placement ghost under the pointer, to be put
// down with a click (r and the mirrors turn it first), as from the insert menu.
const paletteItems = (domain) => PALETTES[domain].sectors.map((sector) => (sector === MORE
  ? { label: 'More', icon: 'more', children: () => moreItems(domain) }
  : sectorItem(sector, beginPlacing)));

/** The sets that are not in the palette of `domain`, and the search in all parts. */
const moreItems = (domain) => [
  ...Object.keys(PALETTES).filter((other) => other !== domain).map((other) => ({ label: PALETTES[other].label, symbol: PALETTES[other].symbol, children: () => paletteItems(other) })),
  sectorItem(BLOCKS, beginPlacing),
  { label: 'Text', icon: 'text', run: () => beginPlacing('label') },
  { label: 'Search…', icon: 'add', run: () => activatePlace() },
];

// ----- the end of a wire -----------------------------------------------------------

const searchAtWireEnd = (radial, query = '') => openQuickAdd({ clientX: radial.startClient.x, clientY: radial.startClient.y, point: radial.point, fromWire: true, query });

function wireEndItems(radial) {
  const place = (type) => placeAtWireEnd(type, radial.point);
  return [
    ...WIRE_END[drawingDomain(editor.circuit)].map((sector) => sectorItem(sector, place)),
    { label: 'Net label', icon: 'tag', run: () => place('@netlabel') },
    { label: 'End here', icon: 'wire', run: () => place('@open') },
    { label: 'Search…', icon: 'add', run: () => searchAtWireEnd(radial) },
  ];
}

// ----- a pin -------------------------------------------------------------------------

const unconnected = (radial) => !radial.netId;

const pinRail = (type) => ({
  label: tileLabel(type),
  symbol: type,
  enabled: unconnected,
  run: (radial) => {
    const marker = edit(() => addPinRail(editor.circuit, radial.ref, type));
    if (marker) logLine(`${marker.refdes} (${type}) on ${radial.refdes}.${radial.term}`);
  },
});

/** A port two cells out along the pin, facing away from it, wired to it. */
function addPinPort(circuit, radial, type) {
  const component = circuit.getComponent(radial.refdes);
  const def = component.terminalDefs.find((terminal) => terminal.name === radial.term);
  const pin = component.terminalWorld(radial.term);
  const dir = circuit._pinDir(component, def, pin.x, pin.y);
  const point = { x: pin.x + dir.x * GRID * 2, y: pin.y + dir.y * GRID * 2 };
  const placement = quickAddPlacement(getSymbol(type), point, dir);
  const port = circuit.addComponent(type, { x: placement.x, y: placement.y, rotation: placement.rotation, mirrorX: placement.mirrorX, mirrorY: placement.mirrorY });
  circuit.connect(`${radial.refdes}.${radial.term}`, `${port.refdes}.${placement.terminal}`);
  return port;
}

const pinPort = (type, label = tileLabel(type)) => ({
  label,
  symbol: type,
  enabled: unconnected,
  run: (radial) => {
    const port = edit(() => addPinPort(editor.circuit, radial, type));
    if (port) logLine(`${port.refdes} on ${radial.refdes}.${radial.term}`);
  },
});

const WIRE_FROM = { label: 'Wire', icon: 'wire', run: (radial) => startWireFromPoint(radial.point) };

const PIN_RING = [
  pinRail('supply'),
  { label: 'Stub + label', icon: 'stub', run: (radial) => {
    const out = edit(() => addTerminalStubs(editor.circuit, [radial.refdes], { terms: [`${radial.refdes}.${radial.term}`] }));
    if (out?.stubs.length) logLine(`${out.stubs[0].ref}: stub labeled ${out.stubs[0].name}`);
    else if (out) logLine(`Cannot add a stub at ${radial.refdes}.${radial.term}, because it makes a short circuit.`, 'error');
  } },
  { ...pinPort('output', 'Port'), children: [pinPort('output'), pinPort('input'), pinPort('inputoutput'), pinPort('port')] },
  // Ground is at the bottom of the ring, as in a drawing, and Supply at the top.
  pinRail('ground'),
  pinRail('vcm'),
  WIRE_FROM,
];

/** Name the net of the press: edit its label, or give it one. */
function nameNet(radial) {
  const label = editor.circuit.netLabels(radial.netId)[0];
  if (label) inlineEditLabel(label);
  else placeNetLabelAt(radial.point);
  render();
}

function selectNet(radial) {
  setSelection([]);
  editor.selectedNets = new Set([radial.netId]);
  render();
}

/** Delete the wire at the pin, up to the next junction or pin. */
function disconnectPin(radial) {
  const run = pinRun(editor.circuit, radial.ref);
  if (!run) return;
  run.forEach(({ branch, segment }, index) => applyEditorSelection({ kind: 'wire', id: `${radial.netId}:${branch}:${segment}` }, index > 0));
  deleteSelection();
  logLine(`disconnected ${radial.refdes}.${radial.term}`);
}

/** Set the highlight of the press's net (on the beat on screen, that beat's). */
function setHighlight(circuit, netId, color) {
  const net = circuit.nets.get(netId);
  if (!net) return;
  const beat = activeBeatIndex();
  if (beat === null) circuit.setNetHighlight(net, color);
  else setHighlightFrom(circuit, beat, circuit.netGroupKey(net), color);
}

const highlightItem = (color) => ({
  label: color || 'None',
  swatch: color ? resolveColor(color) : null,
  icon: color ? null : 'x-circle',
  run: (radial) => edit(() => setHighlight(editor.circuit, radial.netId, color)),
});

const NAME_NET = { label: 'Name net', icon: 'text', run: nameNet };
const NET_LABEL = { label: 'Net label', icon: 'tag', run: (radial) => { placeNetLabelAt(radial.point); render(); } };
const HIGHLIGHT = { label: 'Highlight', icon: 'highlight', children: [...NET_HIGHLIGHT_COLORS.slice(0, 7).map(highlightItem), highlightItem(null)] };
const SELECT_NET = { label: 'Select net', icon: 'box-select', run: selectNet };

const CONNECTED_PIN_RING = [
  NAME_NET, NET_LABEL, HIGHLIGHT,
  { label: 'Disconnect', icon: 'detach', danger: true, enabled: (radial) => !!pinRun(editor.circuit, radial.ref), run: disconnectPin },
  SELECT_NET, WIRE_FROM,
];

/** The ring of a wired pin. An input of a sum or a multiply junction also
 *  has its sign, after the others. */
function connectedPinRing(radial) {
  const input = signedInputs(editor.circuit.components.get(radial.refdes)).find((one) => one.name === radial.term);
  if (!input) return CONNECTED_PIN_RING;
  return [...CONNECTED_PIN_RING, { ...signItem(radial.refdes, input), label: input.negative ? 'Positive' : 'Negative' }];
}

const WIRE_RING = [
  NAME_NET, NET_LABEL, HIGHLIGHT,
  { label: 'Tidy', icon: 'route-orthogonal', run: (radial) => {
    applyEditorSelection({ kind: 'wire', id: radial.wireKey });
    tidyNow();
  } },
  { label: 'Delete run', icon: 'trash', danger: true, run: (radial) => {
    applyEditorSelection({ kind: 'wire', id: radial.wireKey });
    deleteSelection();
  } },
  { ...WIRE_FROM, label: 'Wire from' },
  SELECT_NET,
];

// ----- what a part and a label share ----------------------------------------------------

const TURN = { label: 'Rotate', icon: 'rotate', run: () => selectedTransform('rotate') };
const MIRROR_X = { label: 'Left–right', icon: 'mirror-x', run: () => selectedTransform('mirror-x') };
const MIRROR_Y = { label: 'Top–bottom', icon: 'mirror-y', run: () => selectedTransform('mirror-y') };
const MIRROR = { ...MIRROR_X, label: 'Mirror', children: [MIRROR_X, MIRROR_Y] };
const COPY = { label: 'Copy', icon: 'copy', run: (radial, at) => {
  activateCopy();
  if (editor.copyMode) beginCopySource(clientToWorld(at.client.x, at.client.y), at.client);
} };
const DELETE = { label: 'Delete', icon: 'trash', danger: true, run: () => deleteSelection() };
const MOVE = { label: 'Move', icon: 'move', run: (radial, at) => moveSelection(clientToWorld(at.client.x, at.client.y), at.client) };
const FRONT = { label: 'To front', icon: 'front', run: () => restackSelected('front') };
const BACK = { label: 'To back', icon: 'back', run: () => restackSelected('back') };
const ORDER = { label: 'Order', icon: 'front', children: [FRONT, BACK] };

// ----- a part ------------------------------------------------------------------------------

const several = () => selectedComps().length + selectedLabels().length > 1;

/** Change type: each type that the part can become, the usual one first. */
const typeItem = (part, change) => {
  const types = swapCandidates(part.type);
  return { label: 'Change type', icon: 'replace', enabled: () => types.length > 0, children: types.map((type) => partItem(type, change)) };
};

/** What q edits on a part, by the name of what that is. */
function valueItem(part) {
  const kind = partKind(part);
  const named = INTERFACE_PIN_TYPES.has(part.type) || isReferenceMarker(part);
  const direct = kind === 'size' || kind === 'value' || isSignalBlock(part) || part.type === 'block' || named;
  return {
    label: kind === 'size' ? 'W/L' : direct && !named ? 'Value' : 'Name', icon: 'text', enabled: () => part.type !== 'solder',
    run: () => { if (direct) void editValues(); else editSelectionText(); },
  };
}

/** The phases of the drawing's switches, none, and a new one. */
function phaseItem(part) {
  const switches = selectedComps().filter((c) => switchState(c));
  return { label: 'Phase', icon: 'timing', children: [
    { label: 'New…', icon: 'plus', run: () => {
      const label = editor.circuit.labelOf(part.refdes);
      if (label) inlineEditLabel(label);
    } },
    ...switchPhases(editor.circuit, { complements: true }).filter(({ key }) => !switches.every((c) => switchGroupKey(c) === key))
      .map(({ source }) => ({ label: plainMarkup(source), icon: 'timing', run: () => setSwitchPhase(switches, source) })),
    { label: 'None', icon: 'x-circle', run: () => setSwitchPhase(switches, '') },
  ] };
}

/** Flip the sign of one input: the item shows the sign that it gives. */
const signItem = (refdes, { name, side, wired, negative }) => ({
  label: `${side} to ${negative ? '+' : '−'}`,
  title: `Make the ${side.toLowerCase()} input (${name}) ${negative ? 'positive' : 'negative'}`,
  glyph: negative ? '+' : '−',
  enabled: () => wired,
  run: () => { flipInputSign(refdes, name); render(); },
});

/** The sides in the order of the ring that opens to the left: each input is
 *  then on its own side in the ring. */
const RING_SIDES = ['Left', 'Top', 'Right', 'Bottom'];

/** The input signs of a sum or a multiply junction. */
const signsItem = (part) => ({
  label: 'Signs', title: 'Input signs', glyph: '±', enabled: () => signedInputs(part).some(({ wired }) => wired),
  children: signedInputs(part).sort((a, b) => RING_SIDES.indexOf(a.side) - RING_SIDES.indexOf(b.side)).map((input) => signItem(part.refdes, input)),
});

function partRing(radial) {
  const part = editor.circuit.components.get(radial.refdes);
  const type = typeItem(part, (next) => swapParts(selectedComps().map((c) => c.refdes), next));
  const isSwitch = !!switchState(part);
  return [
    TURN, MIRROR,
    isSwitch ? { label: selectedSwitchesClosed() ? 'Open' : 'Close', symbol: selectedSwitchesClosed() ? 'switch_open' : 'switch_closed', run: () => flipSelectedSwitches() } : type,
    COPY, DELETE, MOVE,
    isSwitch ? phaseItem(part) : isJunction(part) ? signsItem(part) : valueItem(part),
    { label: 'More', icon: 'more', children: [
      ...(isSwitch ? [type] : isJunction(part) ? [valueItem(part)] : []),
      { label: 'Wire stubs', icon: 'stub', run: () => stubSelection() },
      { label: 'Align', icon: 'align', run: () => activateAlign() },
      { label: 'Arrange like', icon: 'sparkle', enabled: () => selectedComps().length > 1, run: () => void openArrangePicker() },
      FRONT, BACK,
      { label: 'Menu…', title: 'Open the menu of the part', icon: 'more', run: ({ startClient }) => openComponentContextMenu({ kind: 'component', value: part }, startClient.x, startClient.y) },
    ] },
  ];
}

// ----- a label or an annotation -----------------------------------------------------------------

const COLOR = { label: 'Color', wheel: true, children: [
  { label: 'Ink', swatch: 'currentColor', run: () => applySelectedStyle('color', DEFAULT_INK) },
  ...Object.keys(COLOR_PALETTE).map((name) => ({ label: name, swatch: resolveColor(name), run: () => applySelectedStyle('color', name) })),
] };
const styles = (field, entries) => entries.map(([label, icon, value]) => ({ label, icon, run: () => applySelectedStyle(field, value) }));
const SIZE = { label: 'Size', icon: 'text', children: styles('width', [['Large', 'width-thick', 'thick'], ['Normal', 'width-normal', 'normal'], ['Small', 'width-thin', 'thin']]) };
const WIDTH = { label: 'Width', icon: 'width-normal', children: styles('width', [['Thick', 'width-thick', 'thick'], ['Normal', 'width-normal', 'normal'], ['Thin', 'width-thin', 'thin']]) };
const DASH = { label: 'Line', icon: 'line-dashed', children: styles('lineStyle', [['Dashed', 'line-dashed', 'dashed'], ['Dotted', 'line-dotted', 'dotted'], ['Dash-dot', 'line-dash-dot', 'dash-dot'], ['Solid', 'line-solid', 'solid']]) };
const HEADS = { label: 'Arrowheads', icon: 'arrow-end', children: styles('arrowhead', [['End', 'arrow-end', 'end'], ['Both', 'arrow', 'both'], ['Start', 'arrow-start', 'start'], ['None', 'line', 'none']]) };

function textRing(label) {
  const net = label.netId;
  return [
    { label: 'Edit', icon: 'text', run: () => inlineEditLabel(label) },
    net ? HIGHLIGHT : { label: 'Bold', glyph: 'B', run: () => toggleSelectedLabelFont('bold') },
    COLOR,
    // A part has one name: to copy it, copy the part.
    { ...COPY, enabled: () => !label.owner || several() },
    DELETE, MOVE, SIZE,
    net ? SELECT_NET : { label: 'Italic', glyph: 'I', run: () => toggleSelectedLabelFont('italic') },
  ];
}

/** A box, a circle, a line, or an arrow with no plot, picture, table, or figure in it. */
const isPlainShape = (label) => isShapeKind(label.kind) && !label.plot && !label.image && !label.table && !label.timing && !label.figure;

/** Plain boxes: circles or boxes, and the copies behind them. All selected
 *  ones take the shape that the pressed one takes. */
function boxShapeItem(box) {
  const boxes = () => selectedLabels().filter((label) => label.kind === 'box' && isPlainShape(label));
  const stack = (copies) => edit(() => {
    for (const one of boxes()) if (one.shape !== 'circle') editor.circuit.setBoxStack(one, copies ? { ...(one.stack || STACK_DEFAULT), copies } : null);
    return true;
  });
  const circle = box.shape === 'circle';
  return { label: 'Shape', icon: 'rectangle', children: [
    { label: circle ? 'Box' : 'Circle', icon: circle ? 'rectangle' : 'circle', run: () => edit(() => { for (const one of boxes()) editor.circuit.setBoxShape(one, circle ? null : 'circle'); return true; }) },
    ...(circle ? [] : [
      ...[1, 2, 3, 4].map((copies) => ({ label: `Stack ${copies}`, icon: 'copy', run: () => stack(copies) })),
      { label: 'No stack', icon: 'x-circle', enabled: () => boxes().some((one) => one.stack), run: () => stack(0) },
    ]),
  ] };
}

const shapeRing = (label) => [COLOR, DASH, WIDTH, COPY, DELETE, MOVE, label.kind === 'box' ? boxShapeItem(label) : HEADS, ORDER];

/** The other scale of a plot's horizontal axis. */
function scaleItem(box) {
  const { plot } = box;
  const linear = paneScales(paneLayout(plot).panes[0]).x === 'linear';
  return { label: linear ? 'Log axis' : 'Linear axis', title: `Make the horizontal axis ${linear ? 'logarithmic' : 'linear'}`, icon: 'plots', enabled: () => takesFileTraces(box) && takesScales(plot), run: () => {
    const scale = linear ? 'log' : 'linear';
    // A spectrum is run again: its points are as close as its axis can show.
    if (plot.role === 'spectrum') void updatePlot(box, { xScale: scale });
    else edit(() => setPlotAxis(box, 'x', { scale }));
  } };
}

const plotRing = (box) => [
  { label: 'Update', icon: 'repeat', enabled: () => updatablePlot(box), run: () => void updatePlot(box) },
  { label: 'Settings', icon: 'sliders', enabled: () => takesFileTraces(box), run: () => openPlotSettings(box) },
  scaleItem(box), COPY, DELETE, MOVE,
  { label: 'Export data', icon: 'download', run: () => openPlotExport(box) },
  ORDER,
];

/** A picture, a table, or a different figure. */
function figureRing(label) {
  const update = figureUpdate(label);
  return [
    label.image ? { label: 'Picture', icon: 'picture', run: () => openPictureOptions(label) }
      : { label: 'Update', icon: 'repeat', enabled: () => !!update, run: () => update.run() },
    TURN, COLOR, COPY, DELETE, MOVE, FRONT, BACK,
  ];
}

function labelRing(label) {
  if (label.plot) return plotRing(label);
  if (label.kind === 'label') return textRing(label);
  if (isPlainShape(label)) return shapeRing(label);
  return figureRing(label);
}

const LABEL_NAMES = { label: 'Text', box: 'Box', line: 'Line', arrow: 'Arrow' };

// ----- a part on its way to its place -------------------------------------------------------------

function turnGhost(operation) {
  transformPendingComponent(operation);
  render();
}

function ghostRing() {
  const ghost = editor.pendingPlace;
  return [
    { ...TURN, run: () => turnGhost('rotate') },
    { ...MIRROR_X, run: () => turnGhost('mirrorX') },
    typeItem(ghost, (type) => { editor.pendingPlace = { ...ghost, type }; render(); }),
    { label: 'Stop', icon: 'x-circle', danger: true, run: () => activateSelect() },
    { label: 'Other part', icon: 'add', children: () => paletteItems(drawingDomain(editor.circuit)) },
    { ...MIRROR_Y, run: () => turnGhost('mirrorY') },
  ];
}

// ----- opening --------------------------------------------------------------------------------------

/** The ring for a press (radial.kind), and the hub's caption. */
function ringFor(radial) {
  const { circuit } = editor;
  if (radial.kind === 'paper') return { items: paletteItems(drawingDomain(circuit)), hub: 'Insert' };
  if (radial.kind === 'ghost') return { items: ghostRing(), hub: shortPlacementLabel(editor.pendingPlace.type) };
  if (radial.kind === 'drop') return { items: wireEndItems(radial), hub: 'Wire to' };
  if (radial.kind === 'pin') return { items: radial.netId ? connectedPinRing(radial) : PIN_RING, hub: `${radial.refdes}.${radial.term}` };
  if (radial.kind === 'wire') return { items: WIRE_RING, hub: plainMarkup(circuit.nets.get(radial.netId)?.name || 'net') };
  const count = selectedComps().length + selectedLabels().length;
  if (radial.kind === 'label') {
    const label = circuit.labels.get(radial.labelId);
    return { items: labelRing(label), hub: count > 1 ? `${count} objects` : label.plot ? 'Plot' : label.netId ? 'Net label' : LABEL_NAMES[label.kind] || 'Figure' };
  }
  return { items: partRing(radial), hub: count > 1 ? `${count} objects` : radial.refdes };
}

/** Open the ring for the press `radial` ({ kind, startClient, startWorld, and
 *  what is under it }). */
export function openCanvasRing(radial) {
  noteTip('radial');
  const { circuit } = editor;
  radial.point ||= { x: snap(radial.startWorld.x), y: snap(radial.startWorld.y) };
  const part = radial.refdes ? circuit.components.get(radial.refdes) : null;
  if (part) selectContextTarget({ kind: 'component', value: part });
  if (radial.kind === 'label') {
    const label = circuit.labels.get(radial.labelId);
    radial.netId = label.netId || null;
    selectContextTarget({ kind: 'label', value: label });
  }
  if (radial.kind === 'pin') {
    radial.ref = { comp: radial.refdes, term: radial.term };
    radial.netId = circuit.netOfTerminal(radial.ref)?.id || null;
    radial.point = part?.terminalWorld(radial.term) || radial.point;
  }
  render();
  openRadialMenu(radial, ringFor(radial));
}

/** A wire dropped in space at `point`: the ring stays for a click or a tap. A
 *  typed letter opens the search in all parts with that letter. */
export function openWireEndRing(radial) {
  radial.dismiss = () => { endGestureWire(); render(); };
  radial.key = (ev) => {
    if (ev.key.length !== 1 || ev.ctrlKey || ev.metaKey || ev.altKey) return false;
    radial.dismiss = () => {};
    window.setTimeout(() => searchAtWireEnd(radial, ev.key), 0);
    return 'close';
  };
  openCanvasRing(radial);
  keepRadialMenu(radial);
}
