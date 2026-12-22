/**
 * The touch bar, at the bottom of the drawing: the actions that a finger or
 * a pen has no keys for. It shows after touch or pen input, and goes after a
 * press with the mouse. Most of its buttons press the keys, so each action is
 * the key's own in each tool. Delete and Fit act directly (`run`): they work
 * in each tool. Select more has no key: it stands for a held Shift.
 * The controls are larger (`data-touch` on the page, style.css) when it shows.
 */

import { canvasEl } from './elements.js';
import { touchScreenOnly } from './interaction.js';
import { touchHint, touchMessage } from './touch-text.js';
import { appleTouchDevice } from './web-app.js';

const barEl = document.getElementById('touch-bar');
const selectMoreEl = document.getElementById('touch-select-more');
const ACTION_BUTTONS = [
  ['touch-rotate', 'transform', { key: 'r' }],
  ['touch-mirror', 'transform', { key: 'R', shiftKey: true }],
  ['touch-delete', 'remove', null, 'remove'],
  ['touch-copy', 'transform', { key: 'c' }],
  ['touch-menu', 'menu', null, 'menu'],
  ['touch-wire-corner', 'wireCorner', { key: '/' }],
  ['touch-wire-back', 'wireBack', { key: 'Backspace' }],
  ['touch-clear-highlights', 'clearHighlights', { key: '8' }],
  ['touch-fit', 'fit', null, 'fit'],
  ['touch-finish', 'finish', { key: 'Enter' }],
  ['touch-cancel', 'cancel', { key: 'Escape' }],
].map(([id, can, key, run]) => ({ el: document.getElementById(id), can, key, run }));

let selectMore = false;

// The sizes change this long after the press that tells the input: a tap acts
// on the control that it touched.
const RESIZE_AFTER_MS = 100;

/** Whether the last press was a finger's or a pen's. */
export const usingTouch = () => !!barEl && !barEl.hidden;

/** A hint of short parts, and a text of sentences, in the words of the input
 *  in use (touch-text.js). */
export const inputHint = (text) => (usingTouch() ? touchHint(text) : text);
export const inputText = (text) => (usingTouch() ? touchMessage(text) : text);

/** Larger controls for a finger, the normal ones for a mouse. */
function sizeControls() {
  const root = document.documentElement;
  if (root.hasAttribute('data-touch') === usingTouch()) return;
  root.toggleAttribute('data-touch', usingTouch());
  // The toolbar, the windows, and the menus fit themselves again.
  window.dispatchEvent(new Event('resize'));
}

/** Whether a tap adds to the selection and a drag selects with a box. */
export const selectingMore = () => selectMore;

/** Safari on an iPad or an iPhone zooms the page into a text field with small
 *  text, such as a label on the drawing. This limit stops that zoom, and two
 *  fingers can still zoom the page there. Other browsers apply the limit to
 *  the fingers too, so they do not get it. */
function keepPageScale() {
  if (!appleTouchDevice()) return;
  const viewport = document.querySelector('meta[name="viewport"]');
  if (viewport) viewport.content += ', maximum-scale=1';
}

function setSelectMore(on) {
  selectMore = on;
  selectMoreEl?.setAttribute('aria-pressed', String(on));
}

function showTouchBar(on) {
  if (!barEl || barEl.hidden === !on) return;
  barEl.hidden = !on;
  if (!on) setSelectMore(false);
  // The floating windows keep clear of the bar.
  document.dispatchEvent(new Event('touch-bar'));
}

/** Enable the buttons that can act now; render() calls it. */
export function syncTouchBar(can) {
  if (!barEl || barEl.hidden) return;
  let busy = false;
  for (const button of ACTION_BUTTONS) {
    const off = !can[button.can] && !(button.can === 'cancel' && selectMore);
    if (button.el.disabled !== off) button.el.disabled = off;
    if (!off && button.can !== 'fit') busy = true;
  }
  // The small-screen layout shows the bar only when it has an action for the
  // selection or for the tool in hand (style.css).
  barEl.toggleAttribute('data-idle', !busy);
}

/** `remove()` deletes the selection, `fit()` fits the view to the
 *  selection or to all of the drawing, `menu()` opens the menu of the
 *  selection, and `render()` draws the editor again. */
export function installTouchBar({ remove, fit, menu, render }) {
  const actions = { remove, fit, menu };
  if (!barEl) return;
  // A list lights the entry that Enter picks only after a key: a finger
  // picks with a tap (data-keys, style.css). The keys that the bar's buttons
  // send are not a key of the user.
  const root = document.documentElement;
  window.addEventListener('keydown', (ev) => { if (ev.isTrusted) root.setAttribute('data-keys', ''); }, true);
  window.addEventListener('pointerdown', (ev) => {
    root.removeAttribute('data-keys');
    const on = ev.pointerType === 'touch' || ev.pointerType === 'pen';
    if (barEl.hidden === !on) return;
    showTouchBar(on);
    render();
  }, true);
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, () => window.setTimeout(sizeControls, RESIZE_AFTER_MS), true);
  }
  showTouchBar(touchScreenOnly());
  sizeControls();
  keepPageScale();
  selectMoreEl.addEventListener('click', () => {
    setSelectMore(!selectMore);
    render();
  });
  for (const { el, key, run } of ACTION_BUTTONS) {
    el.addEventListener('click', () => {
      if (key?.key === 'Escape') setSelectMore(false);
      canvasEl.focus({ preventScroll: true });
      if (key) canvasEl.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true, cancelable: true }));
      else actions[run]();
      render();
    });
  }
}
