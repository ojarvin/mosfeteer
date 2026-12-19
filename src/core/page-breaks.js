/**
 * Where a long page is cut into pages of one height, for a PDF whose pages
 * are pictures (web/picture-pdf.js). The browser's own print does this with
 * the CSS break rules; here the rules come as spans that no cut goes through.
 */

/** Spans that overlap, joined: [{ top, bottom }] from top to bottom. */
function joined(spans) {
  const blocks = [];
  for (const { top, bottom } of [...spans].sort((a, b) => a.top - b.top)) {
    const last = blocks.at(-1);
    if (last && top < last.bottom - 0.01) last.bottom = Math.max(last.bottom, bottom);
    else blocks.push({ top, bottom });
  }
  return blocks;
}

/**
 * The pages, [{ top, bottom }], of a flow that ends at `end`, each `height`
 * tall at most. `lines` are the spans of what cannot be cut (a text line, a
 * picture, a table row), and `groups` those that stay on one page where they
 * can (a figure with its caption, a heading with the text after it). A page
 * begins at the top of a span, so the space above it is not at its top.
 */
export function pageBreaks({ end, height, lines, groups = [] }) {
  const levels = [joined([...lines, ...groups.filter(({ top, bottom }) => bottom - top <= height)]), joined(lines)];
  const pages = [];
  let top = 0;
  while (end - top > height) {
    const limit = top + height;
    // What does not fit begins the next page, when it begins below this one's
    // top. A picture taller than a page is cut at the page's end.
    const next = levels.map((blocks) => blocks.find((block) => block.bottom > limit + 0.01))
      .find((block) => block && block.top > top + 0.01)?.top ?? limit;
    pages.push({ top, bottom: Math.min(next, limit) });
    top = next;
  }
  pages.push({ top, bottom: Math.max(top, end) });
  return pages;
}
