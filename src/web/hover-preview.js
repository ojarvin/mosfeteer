/**
 * What the pointer is over: the part, net, pin, or annotation a hover (on the
 * canvas or a side panel row) previews, which the renderer then glows.
 */

import { INTERFACE_PIN_TYPES, isReferenceMarker } from '../core/model.js';
import { isPinDragCandidate } from './gestures.js';
import { componentsListEl, netsListEl } from './elements.js';
import { updateAlignHover } from './align-tool.js';
import { editor } from './editor-state.js';
import { syncNetBeams } from './net-beams.js';
import { usingTouch } from './touch-bar.js';
import { isAnnotationTarget, namedGroupNets, nearestTerminal, pickAt, pickLabel, pickWire, removableVertexAt, scheduleInteractionRender, targetAt } from './main.js';

let hoverMove = false; // pointer rests where a press moves a block or box

/** Whether a press where the pointer rests moves a block or box: the overlay shows it by the cursor. */
export const hoverMoves = () => hoverMove;

/** Parts that stand for a net itself: the reference markers (ground, supply,
 * VCM) and interface ports on it. A net highlight, selected or hovered, glows
 * them along with its wires. */
export function netMarkerRefs(nets) {
  const refs = new Set();
  for (const net of nets) {
    for (const terminal of net?.terminals || []) {
      const component = editor.circuit.components.get(terminal.comp);
      if (component && (isReferenceMarker(component) || INTERFACE_PIN_TYPES.has(component.type))) refs.add(component.refdes);
    }
  }
  return [...refs];
}

function sameHover(a, b) {
  if (!a || !b) return a === b;
  return a.kind === b.kind && (a.kind === 'net' ? a.ids.join(' ') === b.ids.join(' ') && a.source === b.source && a.anchor?.x === b.anchor?.x && a.anchor?.y === b.anchor?.y : a.refdes === b.refdes);
}

export function setHoverTarget(next, fromPanel = false) {
  if (sameHover(editor.hoverTarget, next)) return;
  editor.hoverTarget = next;
  editor.hoverFromPanel = !!next && fromPanel;
  const ids = new Set(next?.kind === 'net' ? next.ids : []);
  for (const row of netsListEl?.querySelectorAll('[data-net-ids]') || []) {
    row.classList.toggle('hover', row.dataset.netIds.split(' ').some((id) => ids.has(id)));
  }
  for (const row of componentsListEl?.querySelectorAll('[data-refdes]') || []) {
    row.classList.toggle('hover', next?.kind === 'component' && row.dataset.refdes === next.refdes);
  }
  scheduleInteractionRender();
}

export function bindHoverPreview(row, target) {
  // A tap also sends a mouse that enters, but none that leaves.
  row.addEventListener('mouseenter', () => { if (!usingTouch()) setHoverTarget(target(), true); });
  row.addEventListener('mouseleave', () => { if (editor.hoverFromPanel) setHoverTarget(null); });
}

/** A finger that lifts, and a mouse that leaves the drawing, point at
 *  nothing: what shows under a pointer goes. */
export function endCanvasHover() {
  if (editor.hoverFromPanel) return;
  if (editor.hoverPinsRef || editor.hoverAnnotationId || hoverMove) {
    editor.hoverPinsRef = null;
    editor.hoverAnnotationId = null;
    hoverMove = false;
    scheduleInteractionRender();
  }
  setHoverTarget(null);
  syncNetBeams();
}

export function updateCanvasHover(w) {
  if (editor.hoverFromPanel) return;
  if (editor.alignTool) {
    updateAlignHover(w);
    return;
  }
  const quiet = editor.mode === 'insert' || (editor.labelMode && editor.labelMode !== 'highlight') || editor.quickAdd;
  const selecting = !quiet && !editor.wire && !editor.moveMode && !editor.copyMode && !editor.deleteMode;
  const hit = selecting ? pickAt(w) : null;
  const hitComponent = hit?.refdes ? editor.circuit.components.get(hit.refdes) : null;
  // A selected block or chopper shows resize handles on its outline; pin
  // handles there can sit on top of them.
  const pinsRef = hitComponent && isPinDragCandidate(hitComponent.def) &&
    !(['block', 'chopper'].includes(hitComponent.type) && editor.multi.has(hitComponent.refdes)) ? hitComponent.refdes : null;
  // The press's own order (targetsAt): an annotation on top is what a press takes.
  const top = selecting ? targetAt(w) : null;
  const annotation = isAnnotationTarget(top) ? top.label : null;
  // Delete shows a line's vertices when the pointer rests on one it can
  // remove alone.
  const deleteVertex = editor.deleteMode && !quiet ? removableVertexAt(w)?.label : null;
  const annotationId = deleteVertex?.id || (annotation && ['arrow', 'line'].includes(annotation.kind) ? annotation.id : null);
  if (pinsRef !== editor.hoverPinsRef || annotationId !== editor.hoverAnnotationId) {
    editor.hoverPinsRef = pinsRef;
    editor.hoverAnnotationId = annotationId;
    scheduleInteractionRender();
  }
  const move = annotation
    ? annotation.kind === 'box' && top.kind === 'annotation'
    : !!(hitComponent?.type === 'block' && !hit.term && !pickLabel(w));
  if (move !== hoverMove) {
    hoverMove = move;
    scheduleInteractionRender();
  }
  let net = null;
  if (!quiet) {
    const terminal = nearestTerminal(w);
    net = terminal ? editor.circuit.netOfTerminal({ comp: terminal.refdes, term: terminal.term }) : pickWire(w)?.net || null;
  }
  // A pin or wire previews its net; so does the body of a part that stands
  // for its net (a port, supply, ground, or VCM). Any other part body
  // previews the part's own row.
  let body = !net && hit?.refdes && !hit.term ? editor.circuit.components.get(hit.refdes) : null;
  // A supply, ground, or VCM's beams leave from its terminal.
  let anchor = null;
  if (body && (isReferenceMarker(body) || INTERFACE_PIN_TYPES.has(body.type))) {
    const terminal = body.worldTerminals().find((t) => editor.circuit.netOfTerminal({ comp: body.refdes, term: t.name }));
    net = terminal ? editor.circuit.netOfTerminal({ comp: body.refdes, term: terminal.name }) : null;
    if (net && isReferenceMarker(body)) anchor = { x: terminal.x, y: terminal.y };
    if (net) body = null;
  }
  setHoverTarget(net
    ? { kind: 'net', ids: namedGroupNets(net).map((member) => member.id), source: net.id, anchor }
    : body && body.type !== 'solder' ? { kind: 'component', refdes: body.refdes } : null);
  syncNetBeams();
}
