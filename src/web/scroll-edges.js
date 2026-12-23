/**
 * What a window says of its scrolling. An iPhone and an iPad show a scroll
 * bar only during a scroll, and no style changes that. So the content fades
 * at the bottom edge when there is more below it (`data-more-below`), and
 * `data-scrolls` tells that there is something to scroll (style.css).
 *
 * A window also keeps its place. An edit can rebuild a part of the content:
 * the content is short for a moment, and the browser then moves it to the
 * top. The scroller goes back to its place before the next frame.
 */

/** The part of each window that scrolls up and down. */
const SCROLLERS = '.analysis-scroll, .timing-dialog-body, .plots-body, .sizing-grid, .calculator-list, .notes-view, .history-list, .run-window-body, .panel-sections';
/** Part of a pixel is no more content. */
const REST_PX = 2;

function sync(el) {
  const rest = el.scrollHeight - el.clientHeight;
  el.toggleAttribute('data-scrolls', rest > REST_PX);
  el.toggleAttribute('data-more-below', rest - el.scrollTop > REST_PX);
}

/** The program moved the content of `el`, or of the scroller around it: this
 *  is its place now. */
export function scrolled(el) {
  el?.closest(SCROLLERS)?.dispatchEvent(new Event('scroll'));
}

/** Keep the marks and the place of each scroller in `windowEl`. Returns a function that
 *  stops it. */
export function watchScrollEdges(windowEl) {
  if (typeof ResizeObserver !== 'function') return () => {};
  const stops = [...windowEl.querySelectorAll(SCROLLERS)].map((el) => {
    let place = el.scrollTop;
    // A hidden window has no place to scroll to: it keeps the one it had.
    const hold = () => { if (el.clientHeight && el.scrollTop < place) el.scrollTop = place; };
    const moved = () => { if (el.clientHeight) place = el.scrollTop; sync(el); };
    let shown = el.clientHeight > 0;
    const update = () => {
      const visible = el.clientHeight > 0;
      if (visible && !shown) hold();
      shown = visible;
      sync(el);
    };
    const sizes = new ResizeObserver(update);
    const observe = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const child of el.children) sizes.observe(child);
    };
    const children = new MutationObserver(observe);
    children.observe(el, { childList: true });
    const rebuilt = new MutationObserver(hold);
    rebuilt.observe(el, { childList: true, subtree: true });
    el.addEventListener('scroll', moved, { passive: true });
    observe();
    return () => {
      sizes.disconnect();
      children.disconnect();
      rebuilt.disconnect();
      el.removeEventListener('scroll', moved);
    };
  });
  return () => stops.forEach((stop) => stop());
}
