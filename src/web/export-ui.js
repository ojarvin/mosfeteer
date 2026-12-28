/**
 * Exporting the drawing: the export dialog (formats, folder, beat, selection,
 * page guide), writing the files, and copying the drawing as an image. The
 * drawing itself comes from core/document.js and drawing-export.js. The
 * dialog also exports the report, the notes with their figures
 * (core/report.js), as HTML and PDF.
 */

import { printPagesHtml } from '../core/print-pages.js';
import { printHtml } from './print-pdf.js';
import { resolveBeat } from '../core/beats.js';
import { timingBeatBands } from '../core/timing-diagram.js';
import { circuitPageGuideFrame, normalizePageGuide, pageGuideCaption, pageGuideTitle } from '../core/page-guide.js';
import { DEFAULT_EXPORT_TEXT_PT, normalizePngDpi, pngRasterScale } from '../core/png-export.js';
import { renderDocument } from '../core/document.js';
import { DRAWING_EXPORT_OPTIONS, hasDrawableSelection, selectionDrawing, selectionSubset } from '../core/selection-drawing.js';
import { svgPixelSize, texToMathML } from '../core/render.js';
import { svgToPngDataUrl, applyExportDarkTheme, embeddedMathFontFace, embeddedReportFontFaces, withEmbeddedMathFont } from './drawing-export.js';
import { figureKey } from '../core/notes.js';
import { buildReport, embeddedDesignNames, reportPage } from '../core/report.js';
import { giveFiles } from './share-files.js';
import { reportToPdf, svgsToPdf } from './picture-pdf.js';
import { writesPicturePdf } from './web-app.js';
import { estimateTexWidth } from '../core/tex-break.js';
import { loadDesign } from './example-designs.js';
import { loadDocument } from '../core/document.js';
import { writeDrawingToClipboard } from './clipboard.js';
import { defaultExportDirectory, validDocumentName } from './persistence.js';
import { confirmChoice, showFileDialog } from './file-dialog.js';
import { circuitNameEl, exportCircuitBtn, exportDialog, exportForm, exportCancel } from './elements.js';
import { logLine, renderStatus } from './status-bar-ui.js';
import { activeBeatIndex, beatLabel } from './beats-ui.js';
import { persistence, displayPath } from './document-session.js';
import { editor } from './editor-state.js';
import { copySelectionSource } from './copy-paste.js';
import { linkBubbleExtras, workspaceDesigns } from './hierarchy.js';
import { render, syncRenderedLabelMetrics } from './main.js';
import { element } from './dom.js';
import { MATH_FONT_NAME } from '../core/style.js';
import { measureDrawnLabels } from './label-measure.js';

const exportGridInput = exportForm.querySelector('input[name="grid"]');
// The sketch (sketch-ui.js) goes in only when asked for, and is offered
// only when the design has one.
const exportSketchInput = exportForm.querySelector('input[name="sketch"]');
const exportDarkInput = exportForm.querySelector('input[name="dark"]');
const exportSelectionInput = exportForm.querySelector('input[name="selection"]');
const exportDpiSelect = exportForm.querySelector('select[name="pngDpi"]');
const exportFormatInputs = [...exportForm.querySelectorAll('input[name="format"]')];
const exportNameInput = document.getElementById('export-name');
const exportBeatSelect = document.getElementById('export-beat');

// The selection as it stood when the export dialog opened.
let exportSelection = null;

let clipboardNoticeTimer = null;

let imageCopyInFlight = false;

// A PDF that falls back to an image keeps this fine raster whatever the PNG DPI.
const PDF_FALLBACK_PNG_SCALE = 3;
// ...but no side longer than this, which a whole Atlas sheet can pass.
const PDF_FALLBACK_MAX_PX = 4096;
// A browser makes no canvas much larger than this on each side.
const CANVAS_MAX_PX = 16000;

/** The image a PDF of `svg` falls back to, no side longer than `maxPx`. */
function pdfFallbackPng(svg, maxPx = CANVAS_MAX_PX) {
  const { width, height } = svgPixelSize(svg);
  return svgToPngDataUrl(svg, Math.min(PDF_FALLBACK_PNG_SCALE, maxPx / Math.max(width, height)));
}

// What the document's export writes: the drawing, or the report.
let exportContent = 'drawing';
/** The guide the dialog's ? opens, by what it exports (guides.js). */
const EXPORT_GUIDES = { drawing: 'export', report: 'report' };

// What the open dialog exports: null for the document, or the Atlas sheet
// ({ name, key, summary, build({ grid }) -> { svg, scale, count } }).
let exportTarget = null;

/** The export dialog's settings as this browser remembers them ({} with none). */
function savedExportSettings() {
  try { return JSON.parse(localStorage.getItem(EXPORT_SETTINGS_KEY) || 'null') || {}; } catch { return {}; }
}

/** Where exports go when no other folder was chosen. */
const defaultFolder = () => defaultExportDirectory(editor.workspaceState, { browserOnly: persistence.browserOnly });

/** Remember `changes` over the saved settings, and for `key` (a document's
 *  path, or the Atlas's key) the folder of the dialog: forgotten when it is
 *  one of the `usual` folders. */
function rememberExportSettings(changes, key = null, usual = []) {
  const saved = savedExportSettings();
  const folders = { ...saved.folders };
  if (usual.includes(exportFolder)) delete folders[key];
  else if (key !== null) folders[key] = exportFolder;
  try { localStorage.setItem(EXPORT_SETTINGS_KEY, JSON.stringify({ ...saved, ...changes, folders })); } catch { /* storage unavailable */ }
}

/** Written files by name, for the log. */
const fileNames = (paths) => paths.map((path) => path.split(/[\\/]/).pop()).join(', ');

/** The remembered PNG resolution (export dialog), also used by copied images. */
export function exportPngDpi() {
  return normalizePngDpi(savedExportSettings().pngDpi);
}

/** PNG pixels per unit: label text at the page guide's size, else 10 pt, at `dpi`. */
export function exportPngScale(dpi) {
  return pngRasterScale(dpi, editor.pageGuide?.textPt ?? DEFAULT_EXPORT_TEXT_PT);
}

function reportImageCopy(text, error = false) {
  editor.clipboardNotice = text;
  clearTimeout(clipboardNoticeTimer);
  logLine(text, error ? 'error' : 'status');
  renderStatus();
  clipboardNoticeTimer = setTimeout(() => { editor.clipboardNotice = ''; renderStatus(); }, 8000);
}

export async function copyAsImage() {
  if (imageCopyInFlight) return;
  imageCopyInFlight = true;
  try {
    // Capture the selected model synchronously; ClipboardItem's promised
    // payloads let the write start within this same user gesture.
    const source = copySelectionSource();
    const extras = linkBubbleExtras(selectionSubset(editor.circuit, source));
    const svg = selectionDrawing(editor.circuit, source, { pageGuide: editor.pageGuide, ...(extras ? { extras } : {}) });
    const dpi = exportPngDpi();
    const write = writeDrawingToClipboard(svg, { dpi, scale: exportPngScale(dpi) });
    reportImageCopy('Copying image…');
    await write;
    reportImageCopy(`Copied image at ${dpi} dpi`);
  } catch (err) {
    reportImageCopy(`Cannot copy image: ${err.message}`, true);
  } finally {
    imageCopyInFlight = false;
  }
}

/** `svg` as an exported file has it: in the dark theme when asked, with its math font. */
const finishedSvg = (svg, dark) => withEmbeddedMathFont(dark ? applyExportDarkTheme(svg) : svg);

/**
 * One export from the dialog, written by `make({ fileFormats, printing, write })`:
 * `write(request)` writes files, asking one time before it replaces any (with
 * the text `others`), and is false when the user keeps them; `make` then
 * returns nothing. Else it returns what to say (`done(files, folder)`), what
 * to do last (`after`), and the pages or the report to print: browser-only,
 * the PDF is not one of the `fileFormats` but printed after them
 * (print-pdf.js). `files` names more than one file for each format; `say`
 * tells how it goes.
 */
async function runExport({ dir, name, formats, files = null, others = '', say = logLine }, make) {
  const printing = !!persistence.printsPdf && formats.includes('pdf');
  const fileFormats = printing ? formats.filter((format) => format !== 'pdf') : formats;
  const paths = [];
  const notes = new Set();
  let folder = dir;
  let overwrite = false;
  try {
    say(`Exporting ${(files || formats.map((format) => `${name}.${format}`)).join(', ')}…`);
    // Reserve a native PNG save target when the submit event still carries
    // user activation. Rasterization below is asynchronous and can otherwise
    // make a later download click get blocked by the browser. A set of beat
    // files is downloaded instead of asking for each one.
    const prepared = await persistence.prepareExport?.({ name, formats: files ? [] : fileFormats, dir });
    const write = async (request) => {
      const send = () => persistence.exportFiles({ dir, name, ...request, ...(overwrite ? { overwrite: true } : {}) }, { prepared });
      let result;
      try {
        result = await send();
      } catch (err) {
        if (err.code === 'canceled') return false;
        if (err.code !== 'exists') throw err;
        const existing = fileNames(err.existing || []);
        const one = err.existing?.length === 1;
        overwrite = await confirmChoice({
          title: one ? 'Replace existing file?' : 'Replace existing files?',
          message: `${existing} already ${one ? 'exists' : 'exist'} in ${displayPath(dir)}.${others || ` Replacing overwrites ${one ? 'it' : 'them'}.`}`,
          confirmLabel: 'Replace',
          danger: true,
        });
        if (!overwrite) return false;
        result = await send();
      }
      paths.push(...result.paths);
      folder = result.dir;
      for (const note of result.notes || []) notes.add(note);
      return true;
    };
    const made = await make({ fileFormats, printing, write });
    if (!made) {
      say(paths.length ? `Export stopped after ${paths.length} file${paths.length === 1 ? '' : 's'}.` : 'Export canceled.');
      return;
    }
    if (paths.length) say(made.done(fileNames(paths), displayPath(folder)));
    for (const note of notes) logLine(note);
    made.after?.();
    if (printing) await printPdf(made, name);
  } catch (err) {
    say(`Cannot export: ${err.message}`, 'error');
  }
}

/**
 * `beat` is null for the whole drawing, a beat index for that beat, or 'all'
 * for each beat: numbered SVG and PNG files (`name-1`, `name-2`, ...) and
 * one PDF (`name.pdf`) with a page per beat. Beats share the whole drawing's
 * frame, so the files and pages line up when stepped through.
 */
function exportDrawing({ dir, name, formats, grid, dark, sketch, pngDpi, selection, beat }) {
  const allBeats = beat === 'all';
  const beats = allBeats ? editor.circuit.beats.map((_, index) => index) : [beat];
  const single = formats.filter((format) => format !== 'pdf');
  return runExport({
    dir, name, formats,
    files: allBeats ? [...beats.flatMap((index) => single.map((format) => `${name}-${index + 1}.${format}`)), ...(formats.includes('pdf') ? [`${name}.pdf`] : [])] : null,
    others: allBeats ? ' Replacing overwrites them, and any other beat files with this name.' : '',
  }, async ({ fileFormats, write }) => {
    // A MathML label can acquire its final browser-sized box after the last
    // canvas paint. Sync it before taking bounds for the exported viewBox.
    settleLabelMetrics();
    // Only the selection: the same export, of the selected subset alone.
    const drawing = selection ? selectionSubset(editor.circuit, selection) : editor.circuit;
    if (editor.pageGuide) {
      const frame = circuitPageGuideFrame(drawing, editor.pageGuide, DRAWING_EXPORT_OPTIONS.padding);
      logLine(frame.fits
        ? `Padded to the page guide: ${pageGuideCaption(editor.pageGuide)}.`
        : `The drawing is wider than the page guide; at full width its text is ${frame.textPt.toFixed(1)} pt.`);
    }
    // Open linked-design bubbles export with the drawing, as vector drawing.
    const extras = linkBubbleExtras(drawing);
    const svgs = [];
    for (const index of beats) {
      const view = index === null ? null : resolveBeat(editor.circuit, index);
      const svg = await finishedSvg(renderDocument(drawing, {
        ...DRAWING_EXPORT_OPTIONS,
        grid,
        // Only the whole drawing carries the sketch; a selection is its parts.
        sketch: sketch && !selection,
        pageGuide: editor.pageGuide,
        ...(extras ? { extras } : {}),
        ...(view ? { beat: { view, timing: timingBeatBands(editor.circuit, view.index) } } : {}),
      }), dark);
      svgs.push(svg);
      const request = { name: allBeats ? `${name}-${index + 1}` : name, formats: allBeats ? single : fileFormats, svg };
      if (!request.formats.length) continue;
      if (request.formats.includes('png')) request.png = await svgToPngDataUrl(svg, exportPngScale(pngDpi), { dpi: pngDpi });
      if (request.formats.includes('pdf')) request.pdfPng = await pdfFallbackPng(svg);
      if (!await write(request)) return null;
    }
    // Each beat: one PDF, a page per beat, for presenting or handing out.
    if (allBeats && fileFormats.includes('pdf')) {
      const pdfPngPages = [];
      for (const page of svgs) pdfPngPages.push(await pdfFallbackPng(page));
      if (!await write({ formats: ['pdf'], svg: svgs[0], pdfPages: svgs, pdfPngPages })) return null;
    }
    return { svgs, done: (names, folder) => `Exported ${names} to ${folder}.` };
  });
}

/** Browser-only: the PDF of `svgs`, a page each, or of the `report` (HTML),
 *  from the browser's print dialog, where Save as PDF writes it (print-pdf.js).
 *  An app on the Home Screen has no print dialog and makes the file itself
 *  (picture-pdf.js). */
async function printPdf({ svgs = null, report = '' }, name) {
  if (writesPicturePdf()) {
    const pdf = svgs ? await svgsToPdf(svgs) : await reportToPdf(report, reportPage(normalizePageGuide(editor.pageGuide) || normalizePageGuide('a4')));
    // The share sheet opens only right after a tap, and the pages took time.
    if (!await confirmChoice({ title: 'The PDF is ready', message: `${name}.pdf`, confirmLabel: 'Save…' })) return;
    await giveFiles([{ name: `${name}.pdf`, contents: pdf, type: 'application/pdf' }]);
    logLine(`Exported ${name}.pdf.`);
    return;
  }
  const html = svgs ? printPagesHtml(svgs, { title: name }) : report;
  logLine(`To make ${name}.pdf, choose Save as PDF in the print dialog.`);
  try {
    await printHtml(html, { name });
  } catch (err) {
    logLine(`Cannot open the print dialog: ${err.message}`, 'error');
  }
}

/** Sync measured labels, so figures are framed as the canvas draws them. */
function settleLabelMetrics() {
  for (let attempt = 0; attempt < 3 && syncRenderedLabelMetrics(); attempt += 1) {
    editor.committedCanvasKey = '';
    render();
  }
}

/** The designs the report's notes embed as sections, and those theirs
 *  embed, read from the workspace: name (`figureKey`) -> { name, circuit }.
 *  The design on screen is its own drawing, unsaved edits and all. */
async function reportDesigns() {
  const own = editor.currentCircuitName;
  const found = new Map(own ? [[figureKey(own), { name: editor.currentCircuitName, circuit: editor.circuit }]] : []);
  const queue = embeddedDesignNames(editor.circuit);
  while (queue.length) {
    const name = queue.shift();
    if (found.has(figureKey(name))) continue;
    const doc = workspaceDesigns().find((entry) => figureKey(entry.name) === figureKey(name));
    if (!doc) continue;
    try {
      const circuit = loadDocument((await loadDesign(doc)).state);
      found.set(figureKey(name), { name: doc.name, circuit });
      queue.push(...embeddedDesignNames(circuit));
    } catch (err) {
      logLine(`Cannot read ${doc.name} for the report: ${err.message}`, 'error');
    }
  }
  return found;
}

/** TeX's width as a report sets it (MathML in the math face, fractions full
 *  size), in em: measured in the page, one time a formula, after the math face
 *  has loaded (measured in a fallback face, the lines come out too long). */
export async function reportMathMeasure() {
  await document.fonts?.load(`100px "${MATH_FONT_NAME}"`).catch(() => {});
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;font-size:100px;white-space:nowrap;';
  document.body.append(host);
  const widths = new Map();
  const measure = (tex) => {
    if (!widths.has(tex)) {
      try {
        host.innerHTML = texToMathML(tex).replace('display="block"', 'display="inline"').replace(' style="', ' style="math-style:normal;');
        widths.set(tex, host.getBoundingClientRect().width / 100);
      } catch {
        widths.set(tex, estimateTexWidth(tex));
      }
    }
    return widths.get(tex);
  };
  return { measure, done: () => host.remove() };
}

/** The report of the design on screen (core/report.js), with the math face
 *  when `fontCss` is given; long equations broken and plot legends framed
 *  as measured here. */
async function currentReport(fontCss = '') {
  const designs = await reportDesigns();
  const math = await reportMathMeasure();
  try {
    return buildReport(editor.circuit, {
      name: editor.currentCircuitName || 'Design', guide: editor.pageGuide, fontCss, measureMath: math.measure, measureLabels: measureDrawnLabels,
      design: (name) => designs.get(figureKey(name)) || null,
    });
  } finally {
    math.done();
  }
}

/** The report: one HTML document, and the PDF the server prints from it. */
function exportReport({ dir, name, formats }) {
  return runExport({ dir, name, formats }, async ({ fileFormats, write }) => {
    settleLabelMetrics();
    const report = await currentReport(`${await embeddedMathFontFace()}${await embeddedReportFontFaces()}`);
    if (fileFormats.length && !await write({ formats: fileFormats, report: report.html })) return null;
    return {
      report: report.html,
      done: (names, folder) => `Exported the report (${figureCount(report)}) to ${names} in ${folder}.`,
      after: () => { for (const warning of report.warnings) logLine(warning, 'error'); },
    };
  });
}

/** The figures of `report`, counted. */
function figureCount(report) {
  const count = report.figures.filter((figure) => figure.kind).length;
  return `${count} figure${count === 1 ? '' : 's'}`;
}

/** The Atlas sheet `target`: each design on the desk on one vector page. */
function exportSheet({ dir, name, formats, grid, dark, target }) {
  const say = (text, kind) => {
    logLine(text, kind);
    target.onStatus(text);
  };
  return runExport({ dir, name, formats, say }, async ({ fileFormats, printing, write }) => {
    const { svg: sheet, scale, count } = target.build({ grid });
    const svg = await finishedSvg(sheet, dark);
    const request = { formats: fileFormats, svg };
    if (fileFormats.includes('pdf')) request.pdfPng = await pdfFallbackPng(svg, PDF_FALLBACK_MAX_PX);
    if (fileFormats.length && !await write(request)) return null;
    return {
      svgs: [svg],
      done: (names, folder) => `Exported ${count} design${count === 1 ? '' : 's'} to ${names} in ${folder}.`,
      after: () => { if (scale < 1 && !printing) say(`The sheet is larger than a PDF page can be, so its page is ${Math.round(scale * 100)}% of real size.`); },
    };
  });
}

/** The export dialog offers beats only when the document has them, starting
 * from the beat on screen. A beat is exported whole, never as a selection. */
function syncExportBeatChoice() {
  const { beats } = editor.circuit;
  document.getElementById('export-beat-row').hidden = !beats.length;
  const option = (value, text) => element('option', { value, text });
  exportBeatSelect.replaceChildren(
    option('', 'Whole drawing'),
    ...beats.map((_, index) => option(String(index), beatLabel(index))),
    ...(beats.length ? [option('all', `All beats (a ${beats.length}-page PDF; numbered SVG and PNG files)`)] : []),
  );
  exportBeatSelect.value = String(activeBeatIndex() ?? '');
  syncExportSelectionForBeat();
}

function syncExportSelectionForBeat() {
  const disabled = !exportSelection || !!exportBeatSelect.value;
  if (disabled) exportSelectionInput.checked = false;
  exportSelectionInput.disabled = disabled;
  exportSelectionInput.closest('label').classList.toggle('disabled', disabled);
}

function chosenExportBeat() {
  const { value } = exportBeatSelect;
  return value === '' ? null : value === 'all' ? 'all' : Number(value);
}

const EXPORT_SETTINGS_KEY = 'mosfeteer:export';

/** The formats ticked that the dialog's content can be written as. */
function chosenFormats() {
  const allowed = exportTarget ? ['svg', 'pdf'] : exportContent === 'report' ? ['pdf', 'html'] : ['svg', 'pdf', 'png'];
  return exportFormatInputs.filter((input) => input.checked && allowed.includes(input.value)).map((input) => input.value);
}

/** Show the drawing's choices or the report's. */
function setExportContent(content) {
  exportContent = content;
  exportDialog.dataset.content = content;
  for (const button of document.querySelectorAll('[data-export-content]')) button.setAttribute('aria-pressed', String(button.dataset.exportContent === content));
  if (content === 'report') {
    const { reportFormats: wanted } = savedExportSettings();
    for (const input of exportFormatInputs) {
      if (['pdf', 'html'].includes(input.value)) input.checked = (Array.isArray(wanted) ? wanted : ['pdf']).includes(input.value);
    }
    renderReportSummary();
  }
  renderExportLocation();
}

/** What the report holds: its figures and the guide that sizes them, and
 *  anything to look at first. */
async function renderReportSummary() {
  settleLabelMetrics();
  const report = await currentReport();
  const guide = pageGuideTitle(editor.pageGuide || normalizePageGuide('a4'));
  const sections = new Set(report.figures.map((figure) => figure.design).filter(Boolean)).size;
  const what = !editor.circuit.notes ? 'The drawing alone: the design has no notes yet'
    : `The notes with ${figureCount(report)}${sections ? ` and ${sections === 1 ? 'a section from another design' : `${sections} sections from other designs`}` : ''}`;
  document.getElementById('export-report-summary').replaceChildren(`${what}. The size is for ${guide}.`, ...report.warnings.map((warning) => element('span', { class: 'export-report-warning', text: warning })));
}

let exportFolder = '';

function renderExportLocation() {
  const folderEl = document.getElementById('export-folder');
  folderEl.textContent = displayPath(exportFolder) || 'Choose a folder';
  folderEl.title = exportFolder;
  const formats = chosenFormats();
  document.getElementById('export-extensions').textContent = formats.map((format) => `.${format}`).join(' ');
  exportDpiSelect.disabled = !formats.includes('png');
  if (persistence.browserOnly) document.getElementById('export-choose-folder').hidden = !persistence.canChooseExportFolder;
  document.getElementById('export-submit').disabled = !formats.length || !exportFolder || !validDocumentName(exportNameInput.value);
}

/** Show the dialog for the document, or (`target`) for the Atlas's sheet, with
 *  its remembered choices: `formats` ticked (as the page has them without
 *  any), the folder kept for `key`, and `name`. */
function openExportDialog({ target = null, formats, key, name, content = 'drawing' }) {
  exportTarget = target;
  exportDialog.dataset.target = target ? 'atlas' : 'document';
  document.getElementById('export-dialog-title').textContent = target ? 'Export atlas' : 'Export design';
  const summary = document.getElementById('export-atlas-content');
  summary.hidden = !target;
  summary.textContent = target?.summary || '';
  const saved = savedExportSettings();
  exportGridInput.checked = saved.grid === true;
  exportDarkInput.checked = saved.dark === true;
  exportSketchInput.checked = saved.sketch === true;
  // The Atlas's sheet has no sketch of its own.
  exportSketchInput.closest('label').hidden = !!target || !editor.circuit.sketch?.strokes.length;
  for (const input of exportFormatInputs) input.checked = Array.isArray(formats) ? formats.includes(input.value) : input.defaultChecked;
  exportFolder = saved.folders?.[key] || defaultFolder();
  exportNameInput.value = name;
  setExportContent(content);
  exportDialog.showModal();
}

/**
 * Exports default to print-ready output (light, no grid) in the OS Pictures
 * folder in Node mode, or the browser download location in browser-only mode.
 * Formats, appearance, and a folder chosen for this document are remembered.
 */
export function exportCircuit({ content = 'drawing' } = {}) {
  const saved = savedExportSettings();
  exportDpiSelect.value = String(normalizePngDpi(saved.pngDpi));
  // Selection-only is offered per export, never remembered: a later export
  // with nothing selected must not silently shrink to a stale choice.
  const source = copySelectionSource();
  exportSelection = hasDrawableSelection(source)
    ? { refs: new Set(source.refs), labels: [...source.labels], netIds: new Set(source.netIds), wireKeys: new Set(source.wireKeys) }
    : null;
  exportSelectionInput.checked = false;
  document.getElementById('export-selection-count').textContent = exportSelection
    ? `${exportSelection.refs.size + exportSelection.labels.length + exportSelection.netIds.size + exportSelection.wireKeys.size} selected` : 'nothing selected';
  syncExportBeatChoice();
  // The page guide is the Settings one: shown here, where it pads the export.
  document.getElementById('export-page-guide').value = editor.pageGuide?.preset || '';
  openExportDialog({
    formats: saved.formats, key: editor.currentDocumentPath || '', content,
    name: validDocumentName(circuitNameEl.value) || editor.currentCircuitName || 'circuit',
  });
}

/**
 * The Atlas's Export: the same dialog, for one sheet of each design on the
 * desk. SVG and PDF only; the grid and dark choices are the document
 * export's, the formats and folder its own.
 */
export function exportAtlasSheet(target) {
  const saved = savedExportSettings().atlasFormats;
  const formats = Array.isArray(saved) ? saved : ['pdf'];
  // With no format chosen, the sheet is an SVG.
  openExportDialog({ target, formats: formats.length ? formats : ['svg'], key: target.key, name: validDocumentName(target.name) || 'atlas' });
}

export function installExportUi() {
  const help = document.getElementById('export-help');
  help.addEventListener('click', () => help.dispatchEvent(new CustomEvent('guide-request', { bubbles: true, detail: { id: EXPORT_GUIDES[exportContent] } })));
  exportCircuitBtn.addEventListener('click', exportCircuit);
  exportCancel.addEventListener('click', () => exportDialog.close());
  exportForm.addEventListener('input', renderExportLocation);
  exportForm.addEventListener('change', renderExportLocation);
  exportBeatSelect.addEventListener('change', syncExportSelectionForBeat);
  document.getElementById('export-choose-folder').addEventListener('click', async () => {
    // Browser-only mode picks an export folder of its own, never the workspace.
    let choice;
    try {
      choice = persistence.browserOnly
        ? await persistence.pickFile({ mode: 'export-folder', dir: exportFolder })
        : await showFileDialog(persistence, { mode: 'folder', dir: exportFolder, title: 'Choose export folder' });
    } catch (err) {
      logLine(`Cannot choose the export folder: ${err.message}`, 'error');
      return;
    }
    if (!choice) return;
    exportFolder = choice.path;
    renderExportLocation();
  });

  // Choosing a page guide here chooses it in Settings: one preference.
  document.getElementById('export-page-guide').addEventListener('change', (event) => {
    document.querySelector(`#settings-menu [data-page-guide="${event.target.value}"]`)?.click();
    if (exportContent === 'report') renderReportSummary();
  });
  for (const button of document.querySelectorAll('[data-export-content]')) {
    button.addEventListener('click', () => setExportContent(button.dataset.exportContent));
  }
  exportForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const formats = chosenFormats();
    const name = validDocumentName(exportNameInput.value);
    if (!formats.length || !name || !exportFolder) return;
    exportDialog.close();
    const job = { dir: exportFolder, name, formats };
    const settings = { grid: exportGridInput.checked, dark: exportDarkInput.checked };
    if (exportTarget) {
      rememberExportSettings({ ...settings, atlasFormats: formats }, exportTarget.key, [defaultFolder()]);
      exportSheet({ ...job, ...settings, target: exportTarget });
      return;
    }
    if (exportContent === 'report') {
      rememberExportSettings({ reportFormats: formats });
      exportReport(job);
      return;
    }
    settings.sketch = exportSketchInput.checked;
    settings.pngDpi = normalizePngDpi(exportDpiSelect.value);
    // A folder is remembered only when it differs from the document's own folder.
    rememberExportSettings({ ...settings, formats }, editor.currentDocumentPath || '', [defaultFolder(), editor.currentDocumentDir]);
    exportDrawing({ ...job, ...settings, selection: exportSelectionInput.checked ? exportSelection : null, beat: chosenExportBeat() });
  });
}
