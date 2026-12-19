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

/** Safari moves the page up for the keyboard, and can leave it there. */
export function installScreenKeyboard() {
  onVisibleSpan(() => {
    const { height } = visibleSpan();
    if ((window.scrollX || window.scrollY) && height >= window.innerHeight - 1) window.scrollTo(0, 0);
  });
}
