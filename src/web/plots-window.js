/**
 * The Plots window: the analysis's plots in a floating window of their own,
 * beside the analysis window that sets them up. It shows the view of the
 * analysis window's mode: a signal-flow diagram's (magnitude, phase, step,
 * root locus, swing, loop gain, and the time domain: signal-flow-ui.js's,
 * the time domain time-plot.js's) or a circuit's Bode plots (bode-ui.js's);
 * this module is the window around them. It belongs to the analysis window:
 * its footer's Plots opens it, and Derive does unless it was closed after that;
 * `Shift+W` shows or hides it.
 */

import { canvasEl } from './elements.js';
import { element as el } from './dom.js';
import { bringToFront, floatingWindow, takeKeyboard, broughtFromBehind } from './floating-window.js';
import { busyIndicator } from './busy-indicator.js';

let win = null; // { el, body, chrome }
// The dots beside the title when a view simulates: `plotsBusy.set(key, on)`.
export const plotsBusy = busyIndicator();
// The views, by analysis mode ('signal-flow', 'circuit'), and the mode shown.
const views = new Map();
let mode = 'signal-flow';
const current = () => views.get(mode) || views.values().next().value || { view: null, shown: () => {} };
// Derive opens the window; closing it says not to, until it is opened again.
let wanted = true;

function build() {
  const close = el('button', { type: 'button', class: 'floating-window-close', 'aria-label': 'Close the plots', title: 'Close (Shift+W)', text: '×' });
  const body = el('div', { class: 'plots-body' }, current().view ? [current().view] : []);
  const node = el('section', { class: 'floating-window plots-window', 'aria-labelledby': 'plots-title', hidden: true }, [
    el('header', { class: 'floating-window-header' }, [el('h2', { id: 'plots-title', class: 'floating-window-title', text: 'Plots' }), plotsBusy.el, close]),
    body,
  ]);
  node.addEventListener('keydown', (ev) => {
    // Its fields are the window's own: keys typed there never reach the drawing.
    ev.stopPropagation();
    if (ev.key === 'Escape' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName)) hidePlots();
  });
  canvasEl.closest('.canvas-pane').append(node);
  const chrome = floatingWindow(node, { key: 'plots', onClose: hidePlots, resizable: true, toggleKey: 'W', help: 'plots' });
  win = { el: node, body, chrome };
}

/** The toolbar's Plots button shows whether the window is open. */
function syncButton() {
  document.getElementById('btn-window-plots')?.setAttribute('aria-pressed', String(plotsShown()));
}

export function plotsShown() {
  return !!win && !win.el.hidden;
}

/** Show the window (built on first use) in front, and draw its view. */
export function showPlots() {
  if (!win) build();
  wanted = true;
  if (current().view && win.body.firstChild !== current().view) win.body.replaceChildren(current().view);
  if (win.el.hidden) {
    win.el.hidden = false;
    win.chrome.place();
  } else bringToFront(win.el);
  current().shown();
  syncButton();
}

function hidePlots() {
  if (!win || win.el.hidden) return;
  win.el.hidden = true;
  wanted = false;
  syncButton();
  canvasEl.focus({ preventScroll: true });
}

/** Shift+W: show or hide the plots. */
export function togglePlots() {
  if (plotsShown()) {
    if (!broughtFromBehind(win.el)) hidePlots();
  } else {
    showPlots();
    takeKeyboard(win.el);
  }
}

/** Derive's: show the plots, unless they were closed after they were last shown. */
export function offerPlots() {
  if (wanted && !plotsShown()) showPlots();
}

/** `view`: the element the window shows in analysis mode `mode`; `shown`:
 *  called whenever it opens on that view. */
export function installPlotsWindow({ mode: key = 'signal-flow', view, shown }) {
  if (!views.size) document.getElementById('btn-window-plots')?.addEventListener('click', togglePlots);
  views.set(key, { view, shown });
}

/** The analysis window's mode changed: the window shows that mode's view. */
export function setPlotsMode(next) {
  if (mode === next) return;
  mode = next;
  if (!win || !current().view) return;
  win.body.replaceChildren(current().view);
  if (plotsShown()) current().shown();
}
