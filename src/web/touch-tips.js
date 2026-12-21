/**
 * The name of a button, shown by a hold: a finger has no hover, so it never
 * sees a tooltip. The hold does not press the button.
 */

import { HOLD_MS, TOUCH_SLOP } from './touch-input.js';
import { withoutShortcut } from './touch-text.js';

const SHOWN_AFTER_MS = 1500; // how long the name stays after the release
const GAP_PX = 8;

let tipEl = null;
let hideTimer = 0;

function hide() {
  window.clearTimeout(hideTimer);
  tipEl?.remove();
  tipEl = null;
}

function show(button) {
  hide();
  tipEl = document.createElement('div');
  tipEl.className = 'touch-tip glass';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.textContent = withoutShortcut(button.title || button.getAttribute('aria-label'));
  // Inside an open modal dialog, which covers the rest of the page.
  (button.closest('dialog') || document.body).append(tipEl);
  const at = button.getBoundingClientRect();
  const { width, height } = tipEl.getBoundingClientRect();
  const left = Math.max(GAP_PX, Math.min(window.innerWidth - width - GAP_PX, at.left + at.width / 2 - width / 2));
  // Above the finger, or below where the window ends.
  const top = at.top - height - GAP_PX >= GAP_PX ? at.top - height - GAP_PX : at.bottom + GAP_PX;
  tipEl.style.left = `${left}px`;
  tipEl.style.top = `${top}px`;
}

export function installTouchTips() {
  let press = null; // { button, x, y, timer, shown }
  const drop = () => {
    window.clearTimeout(press?.timer);
    press = null;
  };
  window.addEventListener('pointerdown', (ev) => {
    drop();
    hide();
    if (ev.pointerType === 'mouse') return;
    // A rail slot with more tools opens its strip at a hold.
    // A swatch has only its color's name (aria-label).
    const button = ev.target.closest?.('button[title]:not([title=""], .rail-flyout-proxy), button.swatch[aria-label]:not([aria-label=""])');
    if (!button) return;
    const held = { button, x: ev.clientX, y: ev.clientY, shown: false };
    held.timer = window.setTimeout(() => {
      held.shown = true;
      show(button);
    }, HOLD_MS);
    press = held;
  }, true);
  window.addEventListener('pointermove', (ev) => {
    if (press && !press.shown && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > TOUCH_SLOP) drop();
  }, true);
  window.addEventListener('pointercancel', drop, true);
  window.addEventListener('pointerup', () => {
    if (!press) return;
    const { button, shown } = press;
    drop();
    if (!shown) return;
    hideTimer = window.setTimeout(hide, SHOWN_AFTER_MS);
    const swallow = (ev) => {
      if (!button.contains(ev.target)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, true), HOLD_MS);
  }, true);
}
