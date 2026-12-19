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
    if (style.breakInside === 'avoid') groups.push(rect);
    const next = el.nextElementSibling;
    // The start of what comes after stays with it: two lines, or a figure.
    if (next && (style.breakAfter === 'avoid' || view.getComputedStyle(next).breakBefore === 'avoid')) {
      const after = span(next.getBoundingClientRect());
      groups.push({ top: rect.top, bottom: Math.min(after.bottom, after.top + 2 * parseFloat(style.fontSize) * 1.3) });
    }
  }
  return { lines, groups };
}

/** The SVGs of the pages of the report `html`; `page` is reportPage()'s. */
async function reportPages(html, page) {
  const px = (pt) => pt * PX_PER_PT;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: `${px(page.textWidthPt)}px`, height: '600px', border: '0' });
  try {
    await new Promise((resolve) => {
      frame.addEventListener('load', resolve, { once: true });
      frame.srcdoc = html;
      document.body.append(frame);
    });
    const doc = frame.contentDocument;
    const style = doc.createElement('style');
    // As printed: the margins are the page's, and a link has the text's color.
    style.textContent = `body{display:flow-root;width:${px(page.textWidthPt)}px;max-width:none!important;margin:0!important;padding:0!important}a{color:inherit!important}`;
    doc.head.append(style);
    await doc.fonts?.ready;
    await Promise.all([...doc.images].map((image) => image.decode().catch(() => {})));
    const { lines, groups } = spansOf(doc.body);
    const pages = pageBreaks({ end: doc.body.getBoundingClientRect().height, height: px(page.textHeightPt), lines, groups });
    // The contents name the page of each heading.
    const origin = doc.body.getBoundingClientRect().top;
    for (const entry of doc.querySelectorAll('[data-toc-page]')) {
      const heading = doc.getElementById(entry.dataset.tocPage);
      if (!heading) continue;
      const y = heading.getBoundingClientRect().top - origin;
      entry.textContent = String(Math.max(1, pages.filter(({ top }) => top <= y + 1).length));
    }
    const css = [...doc.querySelectorAll('style')].map((el) => el.textContent).join('\n');
    const styles = new XMLSerializer().serializeToString(Object.assign(document.createElement('style'), { textContent: css }));
    const body = new XMLSerializer().serializeToString(doc.body);
    const [width, height] = [px(page.widthPt), px(page.heightPt)];
    return pages.map(({ top, bottom }, index) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${styles}`
      + `<foreignObject x="${px(page.sidePt)}" y="${px(page.marginPt)}" width="${px(page.textWidthPt)}" height="${bottom - top}" style="overflow:hidden">`
      + `<html xmlns="http://www.w3.org/1999/xhtml" lang="en" style="display:block;margin-top:${-top}px">${body}</html></foreignObject>`
      + `<text x="${width / 2}" y="${height - px(page.marginPt) / 2}" text-anchor="middle" style="font:10pt ${REPORT_FONT_FAMILY.replace(/"/g, '\'')};fill:${DEFAULT_INK}">${index + 1}</text></svg>`);
  } finally {
    frame.remove();
  }
}

/** The PDF of the report `html`, cut into pages of `page` (reportPage()). */
export const reportToPdf = async (html, page) => svgsToPdf(await reportPages(html, page));
