/**
 * A finger that holds a control. The name of a button shows: a finger has no
 * hover, so it never sees a tooltip. An element with a menu of its own
 * (`data-hold-menu`) opens it, as the right mouse button does: Safari on an
 * iPhone and an iPad sends no `contextmenu` event. The hold does not press
 * the control. The drawing and the desk of the Atlas have holds of their own
 * (touch-input.js).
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
  let press = null; // { button, x, y, timer, shown, menu }
  let sent = false; // the hold opened the menu: the browser's own event goes
  let swallow = null; // stops the click of a hold
  const release = () => {
    if (swallow) window.removeEventListener('click', swallow, true);
    swallow = null;
  };
  const drop = () => {
    window.clearTimeout(press?.timer);
    press = null;
  };
  window.addEventListener('pointerdown', (ev) => {
    drop();
    hide();
    release();
    sent = false;
    if (ev.pointerType === 'mouse') return;
    // A rail slot with more tools opens its strip at a hold.
    // A swatch has only its color's name (aria-label).
    const menu = ev.target.closest?.('input, textarea') ? null : ev.target.closest?.('[data-hold-menu]');
    const named = ev.target.closest?.('button[title]:not([title=""], .rail-flyout-proxy), button.swatch[aria-label]:not([aria-label=""])');
    const button = named || menu;
    if (!button) return;
    // The nearer of the two: a button in a row shows its name.
    const opens = !!menu && (!named || named.contains(menu));
    const held = { button, x: ev.clientX, y: ev.clientY, shown: false, menu: opens };
    const { target } = ev;
    held.timer = window.setTimeout(() => {
      held.shown = true;
      if (opens) {
        // Where nothing takes the event, the hold is the browser's: it selects text.
        sent = !target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window, button: 2, clientX: held.x, clientY: held.y }));
        held.shown = sent;
        return;
      }
      show(button);
    }, HOLD_MS);
    press = held;
  }, true);
  // Chrome on Android sends its own event for the hold: one menu opens.
  window.addEventListener('contextmenu', (ev) => {
    if (!ev.isTrusted || !press?.menu) return;
    if (sent) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
    } else {
      window.clearTimeout(press.timer);
      press.shown = true;
    }
  }, true);
  window.addEventListener('pointermove', (ev) => {
    if (press && !press.shown && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > TOUCH_SLOP) drop();
  }, true);
  window.addEventListener('pointercancel', drop, true);
  window.addEventListener('pointerup', () => {
    if (!press) return;
    const { button, shown, menu } = press;
    drop();
    if (!shown) return;
    if (!menu) hideTimer = window.setTimeout(hide, SHOWN_AFTER_MS);
    swallow = (ev) => {
      // The menu can draw the held row again: its click is the next one.
      if (!menu && !button.contains(ev.target)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(release, HOLD_MS);
  }, true);
}
