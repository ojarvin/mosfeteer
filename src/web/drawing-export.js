import { BEAT_DIM_INK, svgPixelSize, svgString } from '../core/render.js';
import { DRAWING_EXPORT_OPTIONS } from '../core/selection-drawing.js';
import { withPngDensity } from '../core/png-export.js';
import { DARK_EXPORT, DEFAULT_INK, GRID_INK, MATH_FONT_NAME, REPORT_FONT_NAME } from '../core/style.js';

/** Rasterize `svg` at `scale` pixels per SVG unit; `dpi`, when given, is
 *  recorded in the PNG so apps place it at its intended physical size. */
export async function svgToCanvas(svg, scale) {
  const { width, height } = svgPixelSize(svg);
  const image = new Image();
  // A Blob URL gives SVGs an opaque origin. Chromium then taints the canvas
  // when the SVG contains foreignObject/MathML equation labels. A data URL is
  // origin-clean for this self-contained SVG and remains exportable.
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error('cannot rasterize SVG for PNG export'));
    image.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('PNG export requires canvas support');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function svgToPngDataUrl(svg, scale = 4, { dpi = null } = {}) {
  const png = (await svgToCanvas(svg, scale)).toDataURL('image/png');
  // A canvas larger than the browser can make reads as an empty address.
  if (png === 'data:,') throw new Error('the drawing is too large for a PNG at this resolution');
  return dpi ? pngDataUrlWithDensity(png, dpi) : png;
}

function pngDataUrlWithDensity(url, dpi) {
  const prefix = 'data:image/png;base64,';
  if (!url.startsWith(prefix)) return url;
  const bytes = withPngDensity(Uint8Array.from(atob(url.slice(prefix.length)), (char) => char.charCodeAt(0)), dpi);
  return prefix + bytesToBase64(bytes);
}

/** Bytes as base64, in chunks small enough to spread into an argument list. */
function bytesToBase64(bytes) {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/** A woff2 font fetched from `url` as a data URL. */
async function fontDataUrl(url) {
  return `data:font/woff2;base64,${bytesToBase64(new Uint8Array(await (await fetch(url)).arrayBuffer()))}`;
}

/** An @font-face rule for `family` from `url`. */
const fontFace = (family, url, weight = 'normal', style = 'normal') => `@font-face{font-family:"${family}";src:url(${url}) format("woff2");font-weight:${weight};font-style:${style}}`;

export function applyExportDarkTheme(svg) {
  // The editor's dark theme normally recolors the inline SVG with CSS. An
  // exported SVG is standalone, so bake the same palette into its attributes
  // without touching the live document or its theme state.
  const hex = (color) => new RegExp(`${color}\\b`, 'gi');
  return String(svg)
    .replace(/var\(--paper,\s*#fff\)/gi, DARK_EXPORT.paper)
    .replace(/var\(--grid,\s*#ddd\)/gi, DARK_EXPORT.grid)
    .replace(new RegExp(`var\\(--(?:text|svg-ink),\\s*${DEFAULT_INK}\\)`, 'gi'), DARK_EXPORT.ink)
    .replace(hex(GRID_INK), DARK_EXPORT.grid)
    .replace(/#eee\b/gi, DARK_EXPORT.grid)
    .replace(/#fff\b/gi, DARK_EXPORT.paper)
    .replace(hex(DEFAULT_INK), DARK_EXPORT.ink)
    // A beat's dimmed gray, re-mixed over the dark paper.
    .replace(hex(BEAT_DIM_INK), DARK_EXPORT.dim);
}

// An exported drawing leaves this page: a standalone SVG, a PNG rasterized
// from it, and the server's PDF print all lose the stylesheet that loads the
// math font. Embedding the face makes exported equations, plots, and parts
// tables look like the ones on screen instead of falling back to a Times
// clone. Only drawings that set text in it pay the ~0.5 MB.
let mathFontFaceCss = null;

export async function embeddedMathFontFace() {
  if (mathFontFaceCss !== null) return mathFontFaceCss;
  try {
    mathFontFaceCss = fontFace(MATH_FONT_NAME, await fontDataUrl(globalThis.__MOSFETEER_FONT_URL || 'fonts/latinmodern-math.woff2'));
  } catch {
    mathFontFaceCss = ''; // an export without the face still renders, in the fallback face
  }
  return mathFontFaceCss;
}

/** The report's text faces: Latin Modern Roman, regular, italic, bold, and
 *  bold italic (fonts/lmroman10-*.woff2; the browser-only build carries them
 *  in its bundle, `__MOSFETEER_REPORT_FONTS`). */
const REPORT_FACES = [
  { file: 'regular', weight: 'normal', style: 'normal' },
  { file: 'italic', weight: 'normal', style: 'italic' },
  { file: 'bold', weight: 'bold', style: 'normal' },
  { file: 'bolditalic', weight: 'bold', style: 'italic' },
];
let reportFontFaceCss = null;

/** The report's text faces as @font-face rules with data URLs, for a report
 *  that reads the same on any machine; empty when they cannot be read (the
 *  report then falls back to the system's serif). */
export async function embeddedReportFontFaces() {
  if (reportFontFaceCss !== null) return reportFontFaceCss;
  try {
    const faces = await Promise.all(REPORT_FACES.map(async (face) => {
      const url = globalThis.__MOSFETEER_REPORT_FONTS?.[face.file] || await fontDataUrl(`fonts/lmroman10-${face.file}.woff2`);
      return fontFace(REPORT_FONT_NAME, url, face.weight, face.style);
    }));
    reportFontFaceCss = faces.join('');
  } catch {
    reportFontFaceCss = '';
  }
  return reportFontFaceCss;
}

/** Whether a drawing's SVG uses the math font. */
export const usesMathFont = (svg) => svg.includes('schematic-math-label') || svg.includes(MATH_FONT_NAME);

/** `svg` with the math font face `face` in it, when it uses the font. */
const embedMathFont = (svg, face) => (face && usesMathFont(svg) ? svg.replace(/(<svg\b[^>]*>)/, `$1<style>${face}</style>`) : svg);

export async function withEmbeddedMathFont(svg) {
  if (!usesMathFont(svg)) return svg;
  return embedMathFont(svg, await embeddedMathFontFace());
}

export const svgDataUrl = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** A whole design as its export draws it, in both themes (a link bubble's
 *  or the reference window's picture): `{ svg, box, href: { light, dark } }`,
 *  `svg` as drawn for an export to nest as vector drawing; null when empty. */
export async function designPicture(circuit) {
  if (!circuit.components.size && !circuit.labels.size) return null;
  const svg = svgString(circuit, { ...DRAWING_EXPORT_OPTIONS, background: false, emptyHint: false });
  const match = svg.match(/viewBox="([-\d.e]+)[ ,]+([-\d.e]+)[ ,]+([-\d.e]+)[ ,]+([-\d.e]+)"/);
  if (!match) return null;
  const face = usesMathFont(svg) ? await embeddedMathFontFace() : '';
  const [x, y, w, h] = match.slice(1).map(Number);
  // Each URL is made when it is first read: with the math font in it, each
  // is more than half a megabyte, and a window shows one theme.
  let light = null;
  let dark = null;
  const href = {
    get light() { return (light ??= svgDataUrl(embedMathFont(svg, face))); },
    get dark() { return (dark ??= svgDataUrl(embedMathFont(applyExportDarkTheme(svg), face))); },
  };
  return { svg, box: { x, y, w, h }, href };
}
