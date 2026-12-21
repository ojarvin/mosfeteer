/**
 * The keyboard on the screen of a tablet. A docked one covers the lower part
 * of the page, and the browser tells the part that shows; a floating one
 * covers no fixed part. A field that the editor places itself stays in the
 * part that shows.
 */

/** The part of the window that shows: { top, height }. */
export function visibleSpan() {
  const shown = window.visualViewport;
  if (!shown || shown.scale > 1.01) return { top: 0, height: window.innerHeight };
  return { top: shown.offsetTop, height: shown.height };
}

/** Call `run` when the visible part changes. Returns the function that stops it. */
export function onVisibleSpan(run) {
  const types = ['resize', 'scroll'];
  for (const type of types) window.visualViewport?.addEventListener(type, run);
  return () => { for (const type of types) window.visualViewport?.removeEventListener(type, run); };
}

/** The height of the page under the keyboard, in px: 0 with no keyboard. */
export function keyboardCover() {
  const { top, height } = visibleSpan();
  return Math.max(0, Math.round(window.innerHeight - top - height));
}

/** Put `keyboardCover()` in the root's `--keyboard-h`. In the touch layout the
 *  sheets sit above it (style.css). */
export function syncKeyboardCover() {
  const cover = keyboardCover();
  if (cover) document.documentElement.style.setProperty('--keyboard-h', `${cover}px`);
  else document.documentElement.style.removeProperty('--keyboard-h');
}

/** Safari moves the page up for the keyboard, and can leave it there: the
 *  toolbar is then partly above the screen. The page goes back when the
 *  keyboard is gone, or when no text field has the focus: the bar of a
 *  hardware keyboard stays on the screen. */
export function installScreenKeyboard() {
  const settle = () => {
    if (!window.scrollX && !window.scrollY && !window.visualViewport?.offsetTop) return;
    if (visibleSpan().height >= window.innerHeight - 1 || !document.activeElement?.matches('input, textarea, [contenteditable]')) window.scrollTo(0, 0);
  };
  onVisibleSpan(settle);
  onVisibleSpan(syncKeyboardCover);
  window.addEventListener('focusout', () => requestAnimationFrame(settle));
}
