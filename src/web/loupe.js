/**
 * A loupe above the finger: in the touch layout, a wire drag shows the drawing
 * under the finger larger, with a cross at the point. The loupe holds a copy
 * of the drawing's layers, made again after the drawing changes.
 */

import { drawingLayers, clientToWorld } from './canvas-view.js';
import { editor } from './editor-state.js';

/** The diameter of the loupe (CSS pixels). */
export const LOUPE_SIZE = 120;
/** How much larger the loupe shows the drawing. */
export const LOUPE_ZOOM = 2;
/** How far above the finger the center of the loupe is (CSS pixels). */
export const LOUPE_LIFT = 100;

const SVG_NS = 'http://www.w3.org/2000/svg';
let el = null;
let svg = null;
let stale = true;
let watched = null;
const watcher = new MutationObserver(() => { stale = true; });

function build() {
  el = document.createElement('div');
  el.className = 'loupe';
  el.setAttribute('aria-hidden', 'true');
  el.hidden = true;
  svg = document.createElementNS(SVG_NS, 'svg');
  el.append(svg);
  document.querySelector('.canvas-pane')?.append(el);
}

/** A copy of each layer of the drawing, without the layer's own frame. */
function syncLayers() {
  const layers = drawingLayers();
  const canvas = layers[0]?.parentNode || null;
  if (canvas !== watched) {
    watcher.disconnect();
    if (canvas) watcher.observe(canvas, { subtree: true, childList: true, attributes: true, characterData: true });
    watched = canvas;
    stale = true;
  }
  if (!stale) return;
  stale = false;
  svg.replaceChildren(...layers.map((layer) => {
    const group = document.createElementNS(SVG_NS, 'g');
    for (const name of ['class', 'fill', 'stroke', 'font-family', 'font-size']) {
      const value = layer.getAttribute(name);
      if (value !== null) group.setAttribute(name, value);
    }
    group.append(...[...layer.childNodes].map((node) => node.cloneNode(true)));
    // The copy is a picture: the keyboard does not go into it.
    for (const focusable of group.querySelectorAll('[tabindex]')) focusable.removeAttribute('tabindex');
    return group;
  }));
}

/** Show the loupe for a finger at the client point. */
export function showLoupe(clientX, clientY) {
  if (!el?.isConnected) build();
  const pane = el.parentElement?.getBoundingClientRect();
  if (!pane) return;
  syncLayers();
  const world = clientToWorld(clientX, clientY);
  const span = (editor.view.w / pane.width) * LOUPE_SIZE / LOUPE_ZOOM;
  svg.setAttribute('viewBox', `${world.x - span / 2} ${world.y - span / 2} ${span} ${span}`);
  const half = LOUPE_SIZE / 2;
  const x = Math.min(Math.max(clientX - pane.left, half), pane.width - half);
  // Above the finger, or below it at the top edge.
  const above = clientY - pane.top - LOUPE_LIFT;
  const y = above >= half ? above : clientY - pane.top + LOUPE_LIFT;
  el.style.left = `${x - half}px`;
  el.style.top = `${y - half}px`;
  el.hidden = false;
}

export function hideLoupe() {
  if (el) el.hidden = true;
}

export const loupeShown = () => !!el && !el.hidden;
