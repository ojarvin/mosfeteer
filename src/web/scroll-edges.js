/**
 * What a window says of its scrolling. An iPhone and an iPad show a scroll
 * bar only during a scroll, and no style changes that. So the content fades
 * at the bottom edge when there is more below it (`data-more-below`), and
 * `data-scrolls` tells that there is something to scroll (style.css).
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

/** Keep the marks of each scroller in `windowEl`. Returns a function that
 *  stops it. */
export function watchScrollEdges(windowEl) {
  if (typeof ResizeObserver !== 'function') return () => {};
  const stops = [...windowEl.querySelectorAll(SCROLLERS)].map((el) => {
    const update = () => sync(el);
    const sizes = new ResizeObserver(update);
    const observe = () => {
      sizes.disconnect();
      sizes.observe(el);
      for (const child of el.children) sizes.observe(child);
    };
    const children = new MutationObserver(observe);
    children.observe(el, { childList: true });
    el.addEventListener('scroll', update, { passive: true });
    observe();
    return () => {
      sizes.disconnect();
      children.disconnect();
      el.removeEventListener('scroll', update);
    };
  });
  return () => stops.forEach((stop) => stop());
}
