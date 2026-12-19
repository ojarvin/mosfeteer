/**
 * x₂ and x² for a finger: two buttons beside the text field, in place of
 * Ctrl+, and Ctrl+. They show when a field that takes the markup has the
 * focus after touch input. Each button presses its keys in the field, so it
 * does what they do: it changes the selected text, or it starts a subscript
 * or a superscript at the text cursor, and a second tap ends it.
 */

import { element as el } from './dom.js';
import { afterRender } from './main.js';
import { usingTouch } from './touch-bar.js';

/** The fields whose text is drawn with subscripts and superscripts. */
const MARKUP_FIELDS = ['.label-inline-editor', '.label-prompt input', '.rename-input', '.detail-field', '.sizing-input',
  '.timing-grid-name-input', '[data-axis-label]', '.data-plot-marker-label', '.data-plot-trace [aria-label="Trace name"]', '.notes-source', '#panel-replace-input'].join(', ');
const GAP_PX = 8;

let barEl = null;
let field = null;
const buttons = [];

/** Whether a press is on the bar: it keeps the text field open. */
export const inMarkupBar = (target) => !!barEl?.contains(target);

/** Which markup the text cursor is in: `_`, `^`, or null. */
function markupAt(text, position) {
  const open = text.lastIndexOf('{', position - 1);
  if (open < 1 || !'_^'.includes(text[open - 1])) return null;
  const close = text.indexOf('}', open);
  return close === -1 || close < position ? null : text[open - 1];
}

function place() {
  if (!field) return;
  if (!field.isConnected || !usingTouch()) {
    hide();
    return;
  }
  const at = field.getBoundingClientRect();
  const { width, height } = barEl.getBoundingClientRect();
  // The part of the page above the keyboard on the screen.
  const page = window.visualViewport;
  const top = page?.offsetTop || 0;
  const bottom = top + (page?.height || window.innerHeight);
  const above = at.top - height - GAP_PX;
  const below = at.bottom + GAP_PX;
  // The buttons of a table are above its text.
  const y = above >= top + GAP_PX && !field.matches('.table-source') ? above : Math.min(below, bottom - height - GAP_PX);
  barEl.style.left = `${Math.max(GAP_PX, Math.min(at.left, window.innerWidth - width - GAP_PX))}px`;
  barEl.style.top = `${y}px`;
  const inside = markupAt(field.value, field.selectionStart ?? 0);
  for (const { button, mark } of buttons) button.setAttribute('aria-pressed', String(inside === mark));
}

function hide() {
  field = null;
  if (barEl) barEl.hidden = true;
}

function show(target) {
  // Inside an open dialog, which covers the rest of the page.
  const host = target.closest('dialog') || document.body;
  if (barEl.parentElement !== host) host.append(barEl);
  field = target;
  barEl.hidden = false;
  place();
}

function press(key) {
  if (!field) return;
  field.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }));
  place();
}

export function installMarkupBar() {
  for (const { mark, key, name, sign, tag } of [
    { mark: '_', key: ',', name: 'Subscript', sign: '2', tag: 'sub' },
    { mark: '^', key: '.', name: 'Superscript', sign: '2', tag: 'sup' },
  ]) {
    const button = el('button', { type: 'button', title: `${name} (Ctrl/Cmd+${key})`, 'aria-label': name, 'aria-pressed': 'false' }, ['x', el(tag, { text: sign })]);
    button.addEventListener('pointerdown', () => press(key));
    buttons.push({ button, mark });
  }
  barEl = el('div', { class: 'markup-bar glass', role: 'toolbar', 'aria-label': 'Subscript and superscript' }, buttons.map(({ button }) => button));
  barEl.hidden = true;
  // The field keeps the focus, the text cursor, and the keyboard on the screen.
  for (const type of ['pointerdown', 'mousedown', 'touchstart']) barEl.addEventListener(type, (ev) => ev.preventDefault(), { passive: false });
  document.addEventListener('focusin', (ev) => {
    const target = ev.target;
    if (usingTouch() && target.matches?.(MARKUP_FIELDS) && !target.readOnly && target.dataset.markupKeys !== 'off') show(target);
    else hide();
  });
  document.addEventListener('focusout', (ev) => { if (ev.target === field) hide(); });
  document.addEventListener('selectionchange', place);
  document.addEventListener('input', place);
  window.addEventListener('resize', place);
  for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, place);
  afterRender(place);
}
