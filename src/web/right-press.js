/**
 * One right press on the drawing: a tap opens the context menu on release,
 * a hold opens the radial menu, and a drag zooms to a box (main.js). The
 * editor opens its menus itself, at the release.
 *
 * The browser also sends a `contextmenu` event for the press. Linux sends it
 * before the release, Windows after it. That event belongs to the press, and
 * this module stops it. A `contextmenu` event with no right press (the menu
 * key, Shift+F10) opens the menu as before.
 */

/** A right press that stays this long with no drag opens the radial menu. */
export const RIGHT_HOLD_MS = 320;

let pressEvent = false; // a right press whose own contextmenu event has not come yet

/** Note a right press on the drawing: its contextmenu event comes next. */
export function noteRightPress() {
  pressEvent = true;
}

/**
 * Stop the browser's contextmenu event of a right press, wherever it lands
 * (after the release, on the menu that the release opened). Other presses
 * and keys clear the note, so a press with no event leaves nothing behind.
 */
export function installRightPress() {
  window.addEventListener('contextmenu', (ev) => {
    if (!pressEvent) return;
    pressEvent = false;
    ev.preventDefault();
    ev.stopPropagation();
  }, true);
  window.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 2) pressEvent = false;
  }, true);
  window.addEventListener('keydown', () => {
    pressEvent = false;
  }, true);
}
