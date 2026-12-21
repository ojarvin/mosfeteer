/**
 * A PDF in the app on the Home Screen of an iPad or an iPhone: there,
 * `window.print()` opens no dialog. The app draws each page as a picture, puts
 * the pictures in a PDF (core/image-pdf.js), and gives the file to the share
 * sheet. The text in this PDF cannot be selected; a browser's print dialog
 * (print-pdf.js) writes vectors.
 */

import { imagePdf } from '../core/image-pdf.js';
import { pageBreaks } from '../core/page-breaks.js';
import { svgPixelSize } from '../core/render.js';
import { DEFAULT_INK, REPORT_FONT_FAMILY } from '../core/style.js';
import { svgToCanvas } from './drawing-export.js';

const PX_PER_PT = 4 / 3;
/** Pixels for each CSS pixel: 288 dpi on paper. */
const SCALE = 3;
/** The largest canvas of Safari on a tablet, in pixels. */
const MAX_PIXELS = 16_000_000;

/** The pixels of a canvas as RGB rows, compressed with zlib. */
async function compressedRgb(canvas) {
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let from = 0, to = 0; from < rgba.length; from += 4, to += 3) {
    rgb[to] = rgba[from];
    rgb[to + 1] = rgba[from + 1];
    rgb[to + 2] = rgba[from + 2];
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The PDF of `svgs`, a page each, at the size of its own drawing. */
export async function svgsToPdf(svgs) {
  const pages = [];
  for (const svg of svgs) {
    const { width, height } = svgPixelSize(svg);
    const canvas = await svgToCanvas(svg, Math.min(SCALE, Math.sqrt(MAX_PIXELS / (width * height))));
    pages.push({ width: canvas.width, height: canvas.height, data: await compressedRgb(canvas), widthPt: width / PX_PER_PT, heightPt: height / PX_PER_PT });
    // Safari keeps the memory of a canvas until its size is zero.
    canvas.width = 0;
    canvas.height = 0;
  }
  return imagePdf(pages);
}

/** What no page break goes through in `body`, from its top (page-breaks.js). */
function spansOf(body) {
  const { top: origin } = body.getBoundingClientRect();
  const view = body.ownerDocument.defaultView;
  const span = ({ top, bottom }) => ({ top: top - origin, bottom: bottom - origin });
  const lines = [];
  const groups = [];
  const range = body.ownerDocument.createRange();
  const texts = body.ownerDocument.createTreeWalker(body, view.NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    if (!texts.currentNode.data.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    for (const rect of range.getClientRects()) if (rect.height) lines.push(span(rect));
  }
  for (const el of body.querySelectorAll('*')) {
    if (el.parentElement.closest('svg, math')) continue;
    const rect = span(el.getBoundingClientRect());
    if (rect.bottom <= rect.top) continue;
    if (el.matches('svg, math, img, tr, hr')) lines.push(rect);
    const style = view.getComputedStyle(el);
    // A browser can give only the old names of these (page-break-*).
    const avoids = (css, name, legacy) => css[name] === 'avoid' || css[legacy] === 'avoid';
    if (avoids(style, 'breakInside', 'pageBreakInside')) groups.push(rect);
    const next = el.nextElementSibling;
    // The start of what comes after stays with it: two lines, or a figure. A
    // caption over a table stays with the table's first two rows, as its
    // style says, and as it must when the browser reads no such style.
    const captionOver = el.matches('figcaption') && next?.matches('table');
    if (next && (captionOver || avoids(style, 'breakAfter', 'pageBreakAfter') || avoids(view.getComputedStyle(next), 'breakBefore', 'pageBreakBefore'))) {
      const after = span(next.getBoundingClientRect());
      const rows = next.matches('table') ? [...next.rows] : [];
      const end = rows.length ? span(rows[Math.min(1, rows.length - 1)].getBoundingClientRect()).bottom : after.top + 2 * parseFloat(style.fontSize) * 1.3;
      groups.push({ top: rect.top, bottom: Math.min(after.bottom, end) });
    }
  }
  return { lines, groups };
}

/** What a cut never goes into: it goes before them or, when they are taller than a page, through their picture. */
const WHOLE = 'svg, math, img, hr, tr, br';
/** Pixels that a measured edge can be off. */
const EDGE = 0.5;

/**
 * Where the page that begins `y` pixels below the top of `body` begins in
 * the document: { node, offset } as a Range takes them, and `shift`, the
 * pixels of the first thing on the page that are on the page before.
 */
function placeAt(body, y) {
  const doc = body.ownerDocument;
  const view = doc.defaultView;
  const origin = body.getBoundingClientRect().top;
  const range = doc.createRange();
  const below = (rect) => rect.height > 0 && rect.bottom - origin > y + EDGE;
  const inWhole = (node) => node.parentElement !== body && node.parentElement.closest(WHOLE);
  const walker = doc.createTreeWalker(body, view.NodeFilter.SHOW_ELEMENT | view.NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (inWhole(node) ? view.NodeFilter.FILTER_REJECT : view.NodeFilter.FILTER_ACCEPT),
  });
  const charRect = (node, at) => {
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    return [...range.getClientRects()].find((rect) => rect.height > 0);
  };
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeType === 1) {
      if (!node.matches(WHOLE)) continue;
      const rect = node.getBoundingClientRect();
      if (below(rect)) return { ...before(body, node), shift: Math.max(0, y - (rect.top - origin)) };
      continue;
    }
    if (!node.data.trim()) continue;
    range.selectNodeContents(node);
    if (![...range.getClientRects()].some(below)) continue;
    // The first letter below the cut: the letters go down line by line.
    let low = 0;
    let high = node.data.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      const rect = charRect(node, middle);
      if (rect && below(rect)) high = middle;
      else low = middle + 1;
    }
    return { ...(low === 0 ? before(body, node) : { node, offset: low }), shift: 0 };
  }
  return { node: body, offset: body.childNodes.length, shift: 0 };
}

/** The place before `node`, moved out of each element that has nothing before it. */
function before(body, node) {
  let place = node;
  while (place.parentNode !== body && ![...place.parentNode.childNodes].slice(0, [...place.parentNode.childNodes].indexOf(place))
    .some((child) => child.nodeType === 1 || (child.nodeType === 3 && child.data.trim()))) place = place.parentNode;
  return { node: place.parentNode, offset: [...place.parentNode.childNodes].indexOf(place) };
}

/** The elements from `body` down to the place, the top first. */
function elementsTo(body, { node }) {
  const chain = [];
  for (let el = node.nodeType === 1 ? node : node.parentElement; el && el !== body; el = el.parentElement) chain.unshift(el);
  return chain;
}

/**
 * The body of one page: what is between the places `start` and `end`. An
 * element that the cut goes through continues as it is printed: no new
 * indent, space, or list mark above, and a justified last line.
 */
function pageBody(body, start, end) {
  const doc = body.ownerDocument;
  const view = doc.defaultView;
  const range = doc.createRange();
  range.setStart(start.node, start.offset);
  range.setEnd(end.node, end.offset);
  // A range copies no element that holds both of its ends: these come as shells.
  let part = range.cloneContents();
  for (let node = range.commonAncestorContainer; node !== body; node = node.parentNode) {
    if (node.nodeType !== 1) continue;
    const shell = node.cloneNode(false);
    shell.append(part);
    part = shell;
  }
  const page = body.cloneNode(false);
  page.append(part);
  let copy = page;
  for (const el of elementsTo(body, start)) {
    copy = copy.firstElementChild;
    if (!copy) break;
    Object.assign(copy.style, { textIndent: '0', marginTop: '0' });
    if (el.matches('li')) copy.style.listStyleType = 'none';
    if (el.matches('ol')) {
      const first = [...el.children].find((child) => child.matches('li') && range.intersectsNode(child));
      copy.start = el.start + [...el.children].filter((child) => child.matches('li')).indexOf(first);
    }
  }
  // A whole element at the top of the page keeps its indent and loses its space above.
  const top = start.node === body || start.node.nodeType === 1 ? start.node.childNodes[start.offset] : null;
  const topCopy = top?.nodeType === 1 ? copy.firstElementChild : null;
  if (topCopy) Object.assign(topCopy.style, { textIndent: view.getComputedStyle(top).textIndent, marginTop: '0' });
  const last = elementsTo(body, end);
  if (end.node.nodeType === 3 && last.length) {
    let tail = page;
    for (let i = 0; i < last.length && tail; i += 1) tail = tail.lastElementChild;
    if (tail && view.getComputedStyle(last.at(-1)).textAlign === 'justify') tail.style.textAlignLast = 'justify';
    // A word that the cut goes through gets a hyphen. The hyphen takes no
    // room in the line, as the hyphen of the measured line.
    const text = end.node.data;
    if (/[^\s\u2010-\u2014-]/.test(text[end.offset - 1] || '') && /\S/.test(text[end.offset] || '')) {
      const walker = doc.createTreeWalker(page, view.NodeFilter.SHOW_TEXT);
      let lastText = null;
      while (walker.nextNode()) lastText = walker.currentNode;
      const hyphen = doc.createElement('span');
      Object.assign(hyphen.style, { position: 'absolute', textIndent: '0' });
      hyphen.textContent = '\u2010';
      lastText?.after(hyphen);
    }
  }
  return page;
}

/** The SVGs of the pages of the report `html`; `page` is reportPage()'s. */
export async function reportPages(html, page) {
  const px = (pt) => pt * PX_PER_PT;
  const serialize = (node) => new XMLSerializer().serializeToString(node);
  const [width, height, textWidth] = [px(page.widthPt), px(page.heightPt), px(page.textWidthPt)];
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: `${textWidth}px`, height: '600px', border: '0' });
  try {
    await new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
      frame.srcdoc = html;
      document.body.append(frame);
    });
    const doc = frame.contentDocument;
    const style = doc.createElement('style');
    // As printed: the margins are the page's, and a link has the text's color.
    style.textContent = `body{display:flow-root;width:${textWidth}px;max-width:none!important;margin:0!important;padding:0!important}a{color:inherit!important}`;
    doc.head.append(style);
    // A font loads when the layout first uses it, and `fonts.ready` does not
    // wait for one that has not started. All the faces load before the measure.
    await Promise.all([...(doc.fonts || [])].map((face) => face.load().catch(() => {})));
    await doc.fonts?.ready;
    await Promise.all([...doc.images].map((image) => image.decode().catch(() => {})));
    const { body } = doc;
    const { lines, groups } = spansOf(body);
    const pages = pageBreaks({ end: body.getBoundingClientRect().height, height: px(page.textHeightPt), lines, groups });
    // The contents name the page of each heading.
    const origin = body.getBoundingClientRect().top;
    for (const entry of doc.querySelectorAll('[data-toc-page]')) {
      const heading = doc.getElementById(entry.dataset.tocPage);
      if (!heading) continue;
      const y = heading.getBoundingClientRect().top - origin;
      entry.textContent = String(Math.max(1, pages.filter(({ top }) => top <= y + 1).length));
    }
    const css = [...doc.querySelectorAll('style')].map((el) => el.textContent).join('\n');
    const styles = serialize(Object.assign(document.createElement('style'), { textContent: css }));
    // Each page holds only its own part of the report, from its own top. A
    // picture of the whole report, moved up, puts a cut through a line where
    // the picture's layout is not the same as the measured one. A quarter of
    // the margin below the text is room for a small difference, and a quarter
    // of the side is room for a hyphen.
    const places = [{ node: body, offset: 0, shift: 0 }, ...pages.slice(1).map(({ top }) => placeAt(body, top)), { node: body, offset: body.childNodes.length }];
    return pages.map((_, index) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${styles}`
      + `<foreignObject x="${px(page.sidePt)}" y="${px(page.marginPt)}" width="${textWidth + px(page.sidePt / 4)}" height="${px(page.textHeightPt + page.marginPt / 4)}" style="overflow:hidden">`
      + `<html xmlns="http://www.w3.org/1999/xhtml" lang="en" style="display:block;margin-top:${-places[index].shift}px">${serialize(pageBody(body, places[index], places[index + 1]))}</html></foreignObject>`
      + `<text x="${width / 2}" y="${height - px(page.marginPt) / 2}" text-anchor="middle" style="font:10pt ${REPORT_FONT_FAMILY.replace(/"/g, '\'')};fill:${DEFAULT_INK}">${index + 1}</text></svg>`);
  } finally {
    frame.remove();
  }
}

/** The PDF of the report `html`, cut into pages of `page` (reportPage()). */
export const reportToPdf = async (html, page) => svgsToPdf(await reportPages(html, page));
