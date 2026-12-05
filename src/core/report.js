/**
 * A design's report: its notes set as a printable document, with figures of
 * the drawing where the notes embed them (`![[circuit|caption]]`, notes.js).
 * Each figure is drawn at the page guide's width, centered: one narrower
 * than the guide is padded to it, so each figure's text is the guide's
 * size; one wider is fitted to it, its text smaller, and the report says so
 * when a guide is chosen. A caption that fits on one line is centered; a
 * longer one is a justified paragraph, as IEEE papers set them.
 * A plot is drawn again, its box four fifths of the guide's width (less
 * where its legend can reach past the guide), its own text at the
 * guide's size.
 * Without a guide the report uses the A4 one. The page is A4, its text as
 * wide as the guide where that fits on the sheet.
 *
 * What a figure can show (`reportTargets`): `circuit` (the drawing without
 * the figures the tools annotated), `drawing` (all of it), `beat N` (the
 * circuit as beat N shows it), or one
 * annotated figure by its id (`F2`, the `figures` command lists them). A
 * mention (`@M1`) links to the first figure that shows it, and `[[#F2]]`
 * reads `Fig. N`. A citation (`[^https://...|title]`) reads `[N]`, and links to
 * the References list the report ends with. A `[TOC]` line in the notes
 * lists the report's sections there, numbered, the included designs' too. Notes that embed nothing get
 * the whole drawing on top.
 *
 * The report is HTML; the server prints it to PDF (`printHtmlToPdf`).
 */

import { LABEL_FONT_SIZE, pictureName } from './model.js';
import { DEFAULT_INK, MATH_FONT_FAMILY, REPORT_FONT_FAMILY, REPORT_MONO_FAMILY, escapeHtml, labelFontSize } from './style.js';
import { tableFigureHtml } from './report-tables.js';
import { listFigures, targetTable } from './figures.js';
import { plotSpec } from './plot-spec.js';
import { hasPanes } from './plot-panes.js';
import { stackPlotLegend } from './data-plot.js';
import { plainTexText } from './tex-markup.js';
import { beatTitle, resolveBeat } from './beats.js';
import { timingBeatBands } from './timing-diagram.js';
import { DRAWING_EXPORT_OPTIONS, selectionDrawing } from './selection-drawing.js';
import { loadDocument, renderDocument } from './document.js';
import { normalizePageGuide } from './page-guide.js';
import { numberSections, referencesHtml, renderNotes } from './notes-markdown.js';
import { FIGURE_EMBED_LINE, authorNames, figureAnchor, figureKey, figureWord, noteAuthor, pictureTarget, noteCitations, noteFigures, normalizeNotes, resolveMention, sameAuthors } from './notes.js';

const MM = 72 / 25.4;
/** The sheet: A4, 25 mm margins; the side margins give way, down to 12 mm,
 *  for a guide wider than 16 cm. */
const PAGE = Object.freeze({ widthPt: 210 * MM, heightPt: 297 * MM, marginPt: 25 * MM, minSidePt: 12 * MM });
/** The tallest a figure is drawn: the text height less room for its caption. */
const FIGURE_HEIGHT_SHARE = 0.85;

/** The report's text size, in pt (reportCss). */
const REPORT_TEXT_PT = 10.5;

const pt = (value) => `${Math.round(value * 100) / 100}pt`;

/** What a figure of the report can show: `[{ name, kind, detail, ... }]`. */
export function reportTargets(circuit) {
  const targets = [
    { name: 'circuit', kind: 'circuit', detail: 'the drawing without its figures' },
    { name: 'drawing', kind: 'drawing', detail: 'the whole drawing' },
  ];
  (circuit.beats || []).forEach((_, index) => targets.push({ name: `beat ${index + 1}`, kind: 'beat', beat: index, detail: `the circuit at ${beatTitle(circuit, index)}` }));
  for (const figure of listFigures(circuit)) {
    targets.push({ name: figure.id, kind: 'figure', figure, detail: figureDescription(figure) });
  }
  // The pictures pasted into the notes (`![caption](picture:N)`).
  for (const id of Object.keys(circuit.pictures || {})) targets.push({ name: pictureTarget(id), kind: 'picture', id, detail: 'a picture pasted into the notes' });
  // The pictures on the drawing given a name.
  for (const label of namedPictures(circuit)) targets.push({ name: label.image.name, kind: 'image', label, detail: 'a picture on the drawing' });
  return targets;
}

const FIGURE_WORDS = { equations: 'equations', coefficients: 'coefficients', noise: 'noise table', model: 'small-signal model', timing: 'timing diagram', table: 'parts table' };

/** What a figure shows, in a few words, to tell it in a list: `data plot:
 *  v_out against t (run.csv)`, `magnitude responses plot`, `Bode plot of
 *  A_v`, `parts table`; the tool that made it after. */
export function figureDescription(figure) {
  const from = figure.source ? ` (${figure.source})` : '';
  const plot = figure.labels.find((label) => label.plot)?.plot;
  // A table of one's own is a table; the logic tools' are truth tables.
  if (figure.kind === 'table' && figure.source === 'user') return 'table';
  if (figure.kind === 'table' && figure.source !== 'sizing') return `truth table${from}`;
  if (!plot) return `${FIGURE_WORDS[figure.kind] || figure.kind}${from}`;
  if (plot.kind === 'data') {
    const names = plot.traces.map((trace) => plainTexText(trace.label)).filter(Boolean);
    const y = plainTexText(plot.y.label) || (names.length > 3 ? `${names.slice(0, 3).join(', ')}, …` : names.join(', '));
    return `data plot: ${y || 'data'} against ${plainTexText(plot.x.label) || 'row'}${plot.file ? ` (${plot.file})` : ''}`;
  }
  const spec = plotSpec(plot);
  if (spec) return `${spec.title.toLowerCase()} plot${from}`;
  return `${plot.phase ? 'phase' : 'Bode'} plot of ${plainTexText(plot.quantity)}${from}`;
}

/** The pictures on the drawing that have a name, which places them. */
function namedPictures(circuit) {
  return [...circuit.labels.values()].filter((label) => label.kind === 'box' && label.image?.name);
}

/**
 * Name the picture `id` on the drawing (an empty name takes it away), for
 * the notes to place it (`![[name]]`) and refer to it (`[[#name]]`). A name
 * another target has already is refused. Returns whether it changed.
 */
export function namePicture(circuit, id, value) {
  const label = circuit.labels.get(id);
  if (label?.kind !== 'box' || !label.image) throw new Error(`"${id}" is no picture on the drawing`);
  const name = pictureName(value);
  const taken = name ? resolveReportTarget(circuit, name) : null;
  if (taken && taken.label !== label) throw new Error(`the name "${name}" is taken`);
  if ((label.image.name || '') === name) return false;
  const { name: _old, ...image } = label.image;
  label.image = name ? { ...image, name } : image;
  return true;
}

/** The target `name` embeds, or null. */
export function resolveReportTarget(circuit, name, targets = reportTargets(circuit)) {
  const key = figureKey(name);
  return targets.find((target) => figureKey(target.name) === key) || null;
}

/** The selection that draws a target: null for the whole drawing. */
function targetSelection(circuit, target) {
  if (target.kind === 'figure') {
    const refs = new Set(target.figure.components.map((component) => component.refdes));
    const netIds = new Set([...circuit.nets.values()].filter((net) => net.terminals.length && net.terminals.every((t) => refs.has(t.comp))).map((net) => net.id));
    return { refs, labels: target.figure.labels, netIds, wireKeys: new Set() };
  }
  if (target.kind !== 'circuit') return null;
  // Everything in no figure (as figures.js coreBounds counts the circuit).
  const figures = listFigures(circuit);
  const theirLabels = new Set(figures.flatMap((figure) => figure.labels));
  const parts = [...circuit.components.values()].filter((c) => !c.figure && !c.drawingOnly && c.type !== 'solder');
  const refs = new Set(parts.map((c) => c.refdes));
  const netIds = new Set([...circuit.nets.values()].filter((net) => !net.terminals.length || net.terminals.some((t) => refs.has(t.comp))).map((net) => net.id));
  // A named picture is a figure of its own.
  const labels = [...circuit.labels.values()].filter((label) => !label.owner && !label.netId && !theirLabels.has(label) && !label.image?.name);
  return { refs, labels, netIds, wireKeys: new Set() };
}

/** Whether a figure of `target` shows what a mention found. */
function targetShows(circuit, target, found) {
  if (target.kind === 'drawing') return true;
  if (target.kind === 'picture' || target.kind === 'image') return false;
  const selection = target.kind === 'beat' ? beatSelection(circuit) : targetSelection(circuit, target);
  return found.kind === 'component' ? selection.refs.has(found.refdes) : found.ids.some((id) => selection.netIds.has(id));
}

/** What a beat figure draws: the circuit, and the timing diagram when one
 *  is drawn, where the beat's band shades its place in the period. */
function beatSelection(circuit) {
  const selection = targetSelection(circuit, { kind: 'circuit' });
  const timing = listFigures(circuit).find((figure) => figure.kind === 'timing');
  if (!timing) return selection;
  const diagram = targetSelection(circuit, { kind: 'figure', figure: timing });
  return {
    refs: new Set([...selection.refs, ...diagram.refs]),
    labels: [...selection.labels, ...diagram.labels],
    netIds: new Set([...selection.netIds, ...diagram.netIds]),
    wireKeys: new Set(),
  };
}

/** The target drawn with the guide, as SVG. A beat is the circuit as that
 *  beat shows it, with the timing diagram (beatSelection), without the
 *  other figures. */
function targetSvg(circuit, target, guide, measureLabels) {
  if (target.kind === 'beat') {
    const view = resolveBeat(circuit, target.beat);
    return { svg: selectionDrawing(circuit, beatSelection(circuit), { pageGuide: guide, beat: { view, timing: timingBeatBands(circuit, view.index) } }) };
  }
  if (target.kind === 'figure' && target.figure.kind === 'plot') {
    const plot = reportPlot(circuit, target.figure, guide, measureLabels);
    if (plot) return plot;
  }
  const selection = targetSelection(circuit, target);
  if (selection) return { svg: selectionDrawing(circuit, selection, { pageGuide: guide }) };
  return { svg: renderDocument(circuit, { ...DRAWING_EXPORT_OPTIONS, pageGuide: guide }) };
}

/** The share of the guide's width a plot's box fills in a report. */
const PLOT_SHARE = 0.8;

const viewBox = (svg) => {
  const [x, y, w, h] = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  return { x, y, w, h };
};

/**
 * A plot figure as a report draws it, `{ svg, widthPt, textUnits }`: drawn
 * again in a box of its own proportions, PLOT_SHARE of the guide's width
 * -- each plot's box one size, whatever its legend -- with its text --
 * ticks, axis names, the legend beside it -- at the guide's size; on the
 * canvas a plot's text is smaller than the labels', so the report draws
 * its ticks and axis names at the legend's size. The picture spans the
 * guide's width, the box centered in it: ticks and legend reach past the
 * box's share as far as the guide's edges, the picture moved off center
 * only as far as its legend needs. A legend wider than that narrows the
 * box instead. Labels keep the editor's measured text widths; with
 * `measureLabels(svg, ptPerUnit)` (id -> `{ w, h }`), the legend is
 * measured again as the report prints it, its left edge kept. The drawing
 * itself is left as it is (a copy is drawn). Null when the figure has no
 * plot box.
 */
function reportPlot(circuit, figure, guide, measureLabels = null) {
  const copy = loadDocument(circuit.toJSON());
  copy.adoptTextMetrics(circuit);
  const own = listFigures(copy).find((entry) => entry.id === figure.id);
  const box = own?.labels.find((label) => label.plot && label.anchor && label.end);
  if (!box) return null;
  const legend = own.labels.filter((label) => label.parent === box.id);
  // Ticks and axis names at the legend's size, as the guide's text.
  const textUnits = labelFontSize(legend[0]?.style?.width);
  box.textSize = textUnits;
  if (hasPanes(box.plot)) stackPlotLegend(copy, box);
  const ptPerUnit = guide.textPt / textUnits;
  const selection = targetSelection(copy, { kind: 'figure', figure: own });
  const draw = (options) => selectionDrawing(copy, selection, options);
  if (measureLabels) {
    const measured = measureLabels(draw(), ptPerUnit);
    for (const label of legend) {
      const bounds = measured.get(label.id);
      if (!bounds) continue;
      const left = label.bbox().x;
      label.setRenderedTextBounds(bounds.w, bounds.h);
      label.anchor = { x: label.anchor.x + left - label.bbox().x, y: label.anchor.y };
    }
    if (hasPanes(box.plot)) stackPlotLegend(copy, box);
  }
  let svg = draw();
  // The ticks and legend beside the box change as it grows: settle in a few steps.
  for (let step = 0; step < 4; step += 1) {
    const w = Math.abs(box.end.x - box.anchor.x);
    // Ticks and legend: what the figure holds beside the box.
    const beside = viewBox(svg).w - w;
    const grow = Math.min(PLOT_SHARE * guide.widthPt, guide.widthPt - beside * ptPerUnit) / ptPerUnit - w;
    if (Math.abs(grow) < 1 || w + grow <= 0) break;
    const k = (w + grow) / w;
    const left = Math.min(box.anchor.x, box.end.x);
    const top = Math.min(box.anchor.y, box.end.y);
    const right = Math.max(box.anchor.x, box.end.x);
    const resize = (point) => ({ x: left + (point.x - left) * k, y: top + (point.y - top) * k });
    box.anchor = resize(box.anchor);
    box.end = resize(box.end);
    // The legend stays beside the box, in its place from the top.
    const moved = Math.max(box.anchor.x, box.end.x) - right;
    for (const label of legend) label.anchor = { x: label.anchor.x + moved, y: label.anchor.y };
    // Rows of panes moved down as the box grew: each row's entries by it.
    if (hasPanes(box.plot)) stackPlotLegend(copy, box);
    svg = draw();
  }
  // The guide's width, the box as near its middle as what is drawn allows.
  const across = guide.widthPt / ptPerUnit;
  const ink = viewBox(svg);
  const middle = (box.anchor.x + box.end.x) / 2;
  const x = Math.min(ink.x, Math.max(ink.x + ink.w - across, middle - across / 2));
  svg = draw({ span: { x, w: Math.max(across, ink.w) } });
  return { svg, widthPt: ptPerUnit * viewBox(svg).w, textUnits };
}

/** The page for a guide: its text width, and the side margin that leaves. */
export function reportPage(guide) {
  const textWidthPt = Math.min(Math.max(PAGE.widthPt - 2 * PAGE.marginPt, guide.widthPt), PAGE.widthPt - 2 * PAGE.minSidePt);
  return {
    textWidthPt,
    textHeightPt: PAGE.heightPt - 2 * PAGE.marginPt,
    sidePt: (PAGE.widthPt - textWidthPt) / 2,
  };
}

/**
 * One figure, sized: an SVG `width` world units across set at the guide's
 * width (or `widthPt`), smaller when the page cannot hold it (too wide, or
 * too tall). `textPt` is what its text, `textUnits` tall (a label's by
 * default), measures on the page.
 */
export function reportFigureSize(guide, page, width, height, { widthPt = guide.widthPt, textUnits = LABEL_FONT_SIZE } = {}) {
  let heightPt = (widthPt * height) / width;
  const scale = Math.min(1, page.textWidthPt / widthPt, (page.textHeightPt * FIGURE_HEIGHT_SHARE) / heightPt);
  widthPt *= scale;
  heightPt *= scale;
  return { widthPt, heightPt, textPt: (textUnits * widthPt) / width };
}

/** The SVG set at a size on the page: its own width and height replaced. */
function sizedSvg(svg, { widthPt, heightPt }) {
  return svg.replace(/^<svg\b([^>]*)>/, (_, attrs) => `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, '')} width="${pt(widthPt)}" height="${pt(heightPt)}" role="img">`);
}

/**
 * The names a design's notes embed that are no figure of its own: the
 * designs whose notes are its sections, for a caller to load
 * (`buildReport`'s `design`).
 */
export function embeddedDesignNames(circuit) {
  const targets = reportTargets(circuit);
  return noteFigures(circuit.notes).filter((entry) => !resolveReportTarget(circuit, entry.name, targets)).map((entry) => entry.name);
}

/** The report's authors under its title, each name a column of the row. */
const authorsHtml = (author) => `<p class="report-authors">${authorNames(author).map((name) => `<span class="report-author">${escapeHtml(name)}</span>`).join('')}</p>`;

/** The HTML with `extra` after its first heading (its title). */
const afterFirstHeading = (html, extra) => {
  const end = html.match(/<\/h[1-6]>/);
  return end ? `${html.slice(0, end.index + end[0].length)}\n${extra}${html.slice(end.index + end[0].length)}` : `${extra}\n${html}`;
};

/** The anchor of a design's section. */
const sectionId = (name) => `design-${figureKey(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section'}`;

/**
 * The report of `circuit`: `{ html, figures, warnings }`. `name` titles it
 * (unless the notes start with a `#` heading of their own); `guide` sizes
 * its figures (A4 without one); `fontCss` is put in its style sheet (the math
 * face, which only the caller can read); `design(name)` gives another
 * design of the workspace, `{ name, circuit }` or null, for the sections
 * its notes embed (`![[amp]]`); `measureMath(tex)` measures TeX set as the
 * report sets it, in em, to break long equations to the page (an estimate
 * without it); `measureLabels(svg, ptPerUnit)` measures a drawing's labels
 * at the size the report prints it, id -> `{ w, h }` in world units, for
 * its plots' legends (the measures the designs hold without it).
 *
 * A section is the embedded design's notes, a level below the heading the
 * embed stands under (the title's, under none), with its
 * own figures, mentions and references; its figures continue the report's
 * numbering, and its citations join the one list at the end. Each design
 * is one section, where the report first embeds it: embedding it again,
 * or linking it (`[[amp]]`), links to that section. A design without
 * notes is its circuit. `figures` lists each figure, `{ number, name,
 * caption, kind, textPt, design }` (`kind` null: nothing to draw;
 * `design` the section's design, null at the top); `warnings` says what
 * to look at: a missing figure, small text (against a chosen guide), a
 * reference to no figure.
 */
export function buildReport(circuit, { name = 'Design', guide = null, fontCss = '', design = () => null, measureMath = null, measureLabels = null } = {}) {
  // Without a guide the A4 one sizes the figures, and their text size is
  // nothing to warn about.
  const chosenGuide = normalizePageGuide(guide);
  const pageGuide = chosenGuide || normalizePageGuide('a4');
  const page = reportPage(pageGuide);
  const warnings = [];
  const listed = [];
  let figureCount = 0;
  let tableCount = 0;

  // The sections, each design after in reading order, and the notes read in
  // that order, for the citations' numbers.
  const sections = new Map([[figureKey(name), { name, circuit, id: sectionId(name) }]]);
  const lookup = (embed) => {
    const found = design(embed);
    return found?.circuit ? { name: found.name || embed, circuit: found.circuit } : null;
  };
  const isDesignIn = (owner) => {
    const targets = reportTargets(owner);
    return (embed) => !resolveReportTarget(owner, embed, targets) && (sections.has(figureKey(embed)) || !!lookup(embed));
  };
  const readingOrder = (owner) => {
    const notes = normalizeNotes(owner.notes);
    const isDesign = isDesignIn(owner);
    return notes.split('\n').map((line) => {
      const embed = line.replace(/^(\s*>)+/, '').match(FIGURE_EMBED_LINE);
      if (!embed || !isDesign(embed[1].trim()) || sections.has(figureKey(embed[1]))) return line;
      const found = lookup(embed[1].trim());
      sections.set(figureKey(embed[1]), { ...found, id: sectionId(found.name) });
      return readingOrder(found.circuit);
    }).join('\n');
  };
  const citations = noteCitations(readingOrder(circuit));
  const rendered = new Set([figureKey(name)]);
  // The report's author, under its title; a section by someone else names
  // its own under its heading.
  const reportAuthor = noteAuthor(circuit.notes)?.author || null;

  /** One design's notes as HTML, `depth` sections down, its title an
   *  `h{level}`. */
  const section = (owner, ownerName, depth, level) => {
    // The author line is placed by the report, under the title or heading.
    const authored = noteAuthor(owner.notes);
    const notes = authored ? normalizeNotes(owner.notes).split('\n').filter((_, i) => i !== authored.line).join('\n') : normalizeNotes(owner.notes);
    const targets = reportTargets(owner);
    const isDesign = isDesignIn(owner);
    const embeds = noteFigures(notes, { isDesign });
    // The top with nothing placed shows its drawing, unnumbered; a section
    // with nothing placed, its circuit.
    const fallback = !embeds.length ? (depth ? '![[circuit]]' : '![[drawing]]') : null;
    // Under the notes' own title, when they start with one.
    const title = notes.match(/^#\s[^\n]*(\n|$)/)?.[0] || '';
    const source = fallback ? `${title}${title ? '\n' : ''}${fallback}\n\n${notes.slice(title.length)}` : notes;
    const where = depth ? ` (${ownerName})` : '';
    const isTable = (embed) => !!targetTable(resolveReportTarget(owner, embed, targets));
    const figures = noteFigures(source, { isDesign, isTable, first: figureCount + 1, firstTable: tableCount + 1 }).map((entry) => {
      if (entry.design) return entry;
      const numbered = !(fallback && !depth);
      if (numbered && entry.table) tableCount = entry.number;
      else if (numbered) figureCount = entry.number;
      const target = resolveReportTarget(owner, entry.name, targets);
      return { ...entry, number: numbered ? entry.number : null, id: numbered ? figureAnchor(entry) : 'fig-drawing', target };
    });
    const label = (figure) => (figure.number ? `${figureWord(figure)} ${figure.number}` : 'The drawing');
    const drawn = new Map();
    // A captioned table of the notes is drawn with them (renderNotes).
    for (const figure of figures.filter((entry) => !entry.design && !entry.captioned)) {
      listed.push(figure);
      figure.owner = depth ? ownerName : null;
      if (!figure.target) {
        warnings.push(`${label(figure)}${where}: nothing named "${figure.name}" to draw.`);
        continue;
      }
      // A picture as pasted, at most the text's width.
      if (figure.target.kind === 'picture') {
        drawn.set(figure, { svg: `<img class="note-picture" src="${escapeHtml(owner.pictures[figure.target.id])}" alt="${escapeHtml(figure.caption)}">` });
        continue;
      }
      if (figure.target.kind === 'image') {
        drawn.set(figure, { svg: `<img class="note-picture" src="${escapeHtml(figure.target.label.image.src)}" alt="${escapeHtml(figure.caption)}">` });
        continue;
      }
      // A table is set as one, in the report's type.
      const table = targetTable(figure.target);
      if (table) {
        drawn.set(figure, { svg: tableFigureHtml(owner, table, { widthEm: page.textWidthPt / REPORT_TEXT_PT, measure: measureMath || undefined }) });
        continue;
      }
      const { svg, ...sizing } = targetSvg(owner, figure.target, pageGuide, measureLabels);
      const [, , width, height] = svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
      const size = reportFigureSize(pageGuide, page, width, height, sizing);
      if (chosenGuide && size.textPt < pageGuide.textPt - 0.05) warnings.push(`${label(figure)} (${figure.name}${depth ? ` of ${ownerName}` : ''}): its text is ${size.textPt.toFixed(1)} pt, below the guide's ${pageGuide.textPt} pt.`);
      drawn.set(figure, { svg: sizedSvg(svg, size), ...size });
      figure.textPt = size.textPt;
    }
    for (const match of notes.matchAll(/\[\[#([^[\]\n|]+)\]\]/g)) {
      if (!figures.some((figure) => !figure.design && figureKey(figure.name) === figureKey(match[1]))) warnings.push(`[[#${match[1].trim()}]]${where}: no figure of the notes shows it.`);
    }

    // The first figure that shows a mentioned part or net, for its link.
    const mentionFigure = (found) => figures.find((figure) => figure.target && targetShows(owner, figure.target, found));
    let index = 0;
    const body = renderNotes(source, {
      headingLevel: level,
      author: 'drop',
      // One contents for the report, where its own notes place it.
      toc: depth ? 'drop' : 'place',
      isDesign,
      figures,
      citations,
      references: false,
      picture: (id) => owner.pictures?.[id] || null,
      mention: (mention) => resolveMention(owner, mention),
      mentionHtml: (mention, found, nameHtml) => {
        const figure = found ? mentionFigure(found) : null;
        return figure ? `<a class="mention" href="#${figure.id}">${nameHtml}</a>` : `<span class="mention">${nameHtml}</span>`;
      },
      designHtml: (linked) => {
        const known = sections.get(figureKey(linked));
        return known ? `<a class="design" href="#${known.id}">${escapeHtml(linked)}</a>` : `<span class="design">${escapeHtml(linked)}</span>`;
      },
      figure: (target) => resolveReportTarget(owner, target, targets),
      figureHtml: ({ captionHtml, under }) => {
        // Past the captioned tables of the notes, which draw themselves.
        while (figures[index]?.captioned) index += 1;
        const figure = figures[index++];
        if (figure.design) {
          const key = figureKey(figure.name);
          const known = sections.get(key);
          if (rendered.has(key)) return `<p class="see-section">See <a class="design" href="#${known.id}">${escapeHtml(known.name)}</a>.</p>`;
          rendered.add(key);
          const own = normalizeNotes(known.circuit.notes);
          // A level below the heading the embed stands under.
          const inner = Math.min((under ?? level) + 1, 6);
          const heading = /^#\s/.test(own) ? '' : `<h${inner}>${escapeHtml(known.name)}</h${inner}>\n`;
          const theirs = noteAuthor(known.circuit.notes)?.author;
          let body = `${heading}${section(known.circuit, known.name, depth + 1, inner)}`;
          if (theirs && !(reportAuthor && sameAuthors(theirs, reportAuthor))) body = afterFirstHeading(body, `<p class="section-author">${escapeHtml(authorNames(theirs).join(', '))}</p>`);
          return `<section id="${known.id}" class="design-section">\n${body}\n</section>`;
        }
        const caption = figure.number
          ? `<figcaption><span class="figure-number">${figureWord(figure)} ${figure.number}.</span>${captionHtml ? ` ${captionHtml}` : ''}</figcaption>`
          : (captionHtml ? `<figcaption>${captionHtml}</figcaption>` : '');
        const art = drawn.get(figure);
        if (!art) return `<figure id="${figure.id}" class="missing"><p>Nothing named “${escapeHtml(figure.name)}” to draw.</p>${caption}</figure>`;
        // A table's caption above it, a figure's under it.
        if (figure.table) return `<figure id="${figure.id}" class="table-figure">${caption}${art.svg}</figure>`;
        return `<figure id="${figure.id}">${art.svg}${caption}</figure>`;
      },
    });
    return body;
  };

  const notes = normalizeNotes(circuit.notes);
  const body = section(circuit, name, 0, 1);
  const references = citations.length ? referencesHtml(citations, 2) : '';
  const titled = /^#\s/.test(notes);
  const title = titled ? '' : `<h1>${escapeHtml(name)}</h1>\n${reportAuthor ? `${authorsHtml(reportAuthor)}\n` : ''}`;
  let content = numberSections(`${body}${references ? `\n${references}` : ''}`, { titleLevel: 1, pages: true });
  if (titled && reportAuthor) content = afterFirstHeading(content, authorsHtml(reportAuthor));
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<title>${escapeHtml(name)}</title>
<style>${fontCss}${reportCss(page)}</style>
</head>
<body>
${title}${content}
</body>
</html>
`;
  return {
    html,
    figures: listed.map((figure) => ({
      number: figure.number, name: figure.name, caption: figure.caption, kind: figure.target?.kind || null, ...(figure.table ? { table: true } : {}),
      ...(figure.textPt !== undefined ? { textPt: figure.textPt } : {}), design: figure.owner,
    })),
    warnings,
  };
}

const TOC_PAGE = /<span class="toc-page" data-toc-page="([^"]+)">[^<]*<\/span>/g;

/** The section ids whose pages a report's contents list. */
export function reportPageTargets(html) {
  return [...String(html).matchAll(TOC_PAGE)].map((match) => match[1]);
}

/**
 * The report with its contents' page numbers: `pageOf(id)` the page a
 * section starts on (from the PDF printed of it, server/pdf-pages.js), its
 * slot left empty where it gives none. The slots keep their width, so the
 * pages stay as they were printed.
 */
export function reportWithPages(html, pageOf) {
  return String(html).replace(TOC_PAGE, (_, id) => `<span class="toc-page" data-toc-page="${id}">${pageOf(id) ?? ''}</span>`);
}

function reportCss(page) {
  // A LaTeX article's look: Latin Modern Roman (embedded by the editor, see
  // fontCss), a centered title and authors, justified paragraphs indented
  // after the first, bold numbered sections. The page's own margin boxes
  // -- empty but the page number -- keep a print dialog's date, title, and
  // address out of the margins.
  const serif = REPORT_FONT_FAMILY;
  return `
@page {
  size: A4; margin: ${pt(PAGE.marginPt)} ${pt(page.sidePt)};
  @top-left { content: ''; } @top-center { content: ''; } @top-right { content: ''; }
  @bottom-left { content: ''; } @bottom-right { content: ''; }
  @bottom-center { content: counter(page); font: 10pt ${serif}; color: ${DEFAULT_INK}; }
}
html { color: ${DEFAULT_INK}; background: #fff; font: 10.5pt/1.3 ${serif}; }
body { max-width: ${pt(page.textWidthPt)}; margin: 0 auto; hyphens: auto; font-kerning: normal; }
@media screen { body { padding: 36pt 16pt; } }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; break-after: avoid; page-break-after: avoid; }
h1 { margin: 12pt 0 14pt; font-size: 17pt; font-weight: normal; text-align: center; }
.report-authors { display: flex; flex-wrap: wrap; justify-content: center; gap: 4pt 2.2em; margin: 0 0 24pt; font-size: 12pt; text-align: center; text-indent: 0; }
h2 { font-size: 14pt; margin: 18pt 0 8pt; }
h3 { font-size: 12pt; margin: 14pt 0 6pt; }
h4, h5, h6 { font-size: 10.5pt; margin: 12pt 0 4pt; }
.section-number { margin-right: 0.9em; }
/* LaTeX's number boxes: 1.5 em for a section, 2.3 em for a subsection,
   3.2 em below (the space after the number is part of them). */
.note-toc .section-number { display: inline-block; min-width: 2em; margin-right: 0; }
.note-toc .toc-level-0 .section-number { min-width: 1.2em; }
.note-toc :is(.toc-level-2, .toc-level-3, .toc-level-4) .section-number { min-width: 2.9em; }
.section-author { margin: -2pt 0 8pt; font-style: italic; text-indent: 0; }
p { margin: 0; text-align: justify; }
p + p { text-indent: 1.5em; }
/* A paragraph that leads into a table or an equation stays on its page. */
p:has(+ table), p:has(+ .note-display-math) { break-after: avoid; page-break-after: avoid; }
.report-authors + p, .section-author + p { text-indent: 0; }
ul, ol, blockquote, pre, table, .note-display-math { margin: 6pt 0; }
ul, ol { padding-left: 1.6em; text-align: justify; }
li > ul, li > ol { margin: 0; }
.note-task { list-style: none; margin-left: -1.2em; }
.note-check { display: inline-block; width: 0.7em; height: 0.7em; margin-right: 0.4em; border: 0.6pt solid #333; vertical-align: -0.05em; }
.note-task.done .note-check { background: #333; }
blockquote { margin-left: 2em; margin-right: 2em; padding: 0; }
code { font: 0.92em ${REPORT_MONO_FAMILY}; }
pre { padding: 0; white-space: pre-wrap; break-inside: avoid; }
table { border-collapse: collapse; break-inside: avoid; margin: 10pt auto; border-top: 0.8pt solid ${DEFAULT_INK}; border-bottom: 0.8pt solid ${DEFAULT_INK}; }
th, td { padding: 2pt 8pt; text-align: left; vertical-align: top; }
thead th { border-bottom: 0.5pt solid ${DEFAULT_INK}; }
hr { border: 0; border-top: 0.5pt solid ${DEFAULT_INK}; margin: 12pt 0; }
math { font-family: ${MATH_FONT_FAMILY}; }
.note-display-math { text-align: center; }
a { color: #1d4e89; text-decoration: none; }
@media print { a { color: inherit; } }
.mention { font-style: italic; }
.note-cite { white-space: nowrap; }
.note-toc { margin: 0 0 18pt; break-inside: avoid; }
.note-toc-title { margin: 0 0 8pt; font-size: 14pt; font-weight: bold; }
.note-toc ol { list-style: none; padding: 0; margin: 0; }
.note-toc li { display: flex; align-items: baseline; margin: 1pt 0; }
.note-toc li > a { flex: 0 1 auto; }
/* LaTeX's leaders: a period each 0.78 em (its own width, and 4.5 mu each
   side), set from the right, so the dots of each line stand in columns. */
.note-toc .toc-leader { flex: 1 1 0; min-width: 1em; margin: 0 0.25em 0 0.5em; overflow: hidden; white-space: nowrap; direction: rtl; }
.note-toc .toc-leader::after { content: "${'.'.repeat(240)}"; letter-spacing: 0.5em; }
.note-toc .toc-level-0 > .toc-leader::after { content: none; }
.note-toc .toc-page { flex: none; min-width: 1.6em; text-align: right; }
/* Unprinted (the browser's print dialog): no page to lead to. */
.note-toc li:has(> .toc-page:empty) > .toc-leader { visibility: hidden; }
.note-toc .toc-level-0 { margin-top: 6pt; font-weight: bold; }
.note-toc .toc-level-1 { padding-left: 1.5em; }
.note-toc .toc-level-2 { padding-left: 3.8em; }
.note-toc .toc-level-3, .note-toc .toc-level-4 { padding-left: 5.6em; }
.note-toc a { color: inherit; }
.note-references { break-before: avoid; }
.note-references ol { padding-left: 2em; font-size: 9.5pt; text-align: left; }
.note-references li { margin-bottom: 3pt; overflow-wrap: anywhere; }
.note-figure-ref.broken, .note-math-error { color: #b42318; }
.note-picture { max-width: 100%; height: auto; vertical-align: middle; }
.note-picture-missing { color: #b42318; text-decoration: line-through; }
figure { margin: 14pt 0; break-inside: avoid; page-break-inside: avoid; }
figure svg { display: block; margin: 0 auto; overflow: visible; }
figcaption { width: fit-content; max-width: 100%; margin: 6pt auto 0; font-size: 9pt; text-align: justify; hyphens: auto; }
/* A table figure: its caption above it, a ruled table's rules as the notes' tables have them.
   A table longer than the page breaks between its rows; its caption stays with the first ones. */
.table-figure { break-inside: auto; page-break-inside: auto; }
.table-figure figcaption { margin: 0 auto 4pt; break-after: avoid; page-break-after: avoid; }
.report-table tr { break-inside: avoid; page-break-inside: avoid; }
.report-table tr.continued { break-before: avoid; page-break-before: avoid; }
.table-figure table { margin: 0 auto; }
.report-table td, .report-table th { white-space: nowrap; vertical-align: baseline; }
/* Fractions full size, as TeX's align and array set them in a display. */
.report-table math { math-style: normal; }
tr.rule-above > * { border-top: 0.5pt solid ${DEFAULT_INK}; }
.report-table.equations td { padding: 3pt 8pt; }
.report-table.parts td:first-child { padding-right: 14pt; }
.report-table tr.parts-head > * { border-bottom: 0.5pt solid ${DEFAULT_INK}; }
.figure-number { font-weight: bold; }
figure.missing p { margin: 0 auto; padding: 18pt; border: 1pt dashed #b42318; color: #b42318; text-align: center; }
`;
}

// ----- outline -------------------------------------------------------------------

/** A plot's caption, by what it plots. */
const PLOT_CAPTIONS = {
  response: 'Frequency response.', locus: 'Root locus.', step: 'Step response.',
  swing: 'Signal swing.', wave: 'Waveforms.', noise: 'Noise spectrum.',
};
const SOURCE_NAMES = { 'small-signal': 'small-signal', 'signal-flow': 'signal-flow', 'switched-cap': 'switched-capacitor' };

/** An annotated figure's caption in an outline. */
function figureCaption(figure) {
  const of = SOURCE_NAMES[figure.source] ? ` (${SOURCE_NAMES[figure.source]} analysis)` : '';
  if (figure.kind === 'plot') {
    const plot = figure.labels.find((label) => label.plot)?.plot;
    if (plot?.kind === 'response' && plot.quantity === 'phase') return 'Phase response.';
    if (plot?.kind === 'data') return plot.file ? `Data from ${plot.file}.` : 'Data.';
    return PLOT_CAPTIONS[plot?.kind] || 'Plot.';
  }
  return {
    equations: `Equations${of}.`, coefficients: 'Coefficients.', noise: 'kT/C noise.', model: 'Small-signal model.',
    timing: 'Clock phases.', table: { sizing: 'Parts.', logic: 'Truth table.', synthesis: 'Truth table.', user: 'Table.' }[figure.source] || 'Table.',
  }[figure.kind] || 'Figure.';
}

// The Insert group of each kind of annotated figure. Other kinds go in Diagrams.
const INSERT_GROUPS = { plot: 'Plots', equations: 'Tables', coefficients: 'Tables', noise: 'Tables', table: 'Tables' };

/**
 * The choices of the notes window's Insert… menu, in groups:
 * `[{ title, items }]`. Each item is `{ name, detail, insert, caption }`.
 * `insert` is the embed line. `caption` is the placeholder caption. A
 * design is a section, so its caption is ''.
 *
 * The groups are Drawing (the circuit and the drawing), Beats, Plots,
 * Tables, Diagrams (the other annotated figures), Pictures (the named
 * pictures on the drawing), and Designs. `designs` are the other designs
 * of the workspace. The designs that parts link to come first. A group
 * with no items is left out.
 */
export function notesInsertChoices(circuit, { designs = [] } = {}) {
  const item = (name, detail, caption) => ({ name, detail, caption, insert: caption ? `![[${name}|${caption}]]` : `![[${name}]]` });
  const groups = new Map(['Drawing', 'Beats', 'Plots', 'Tables', 'Diagrams', 'Pictures', 'Designs'].map((title) => [title, []]));
  groups.get('Drawing').push(item('circuit', 'the drawing without its figures', 'The circuit.'), item('drawing', 'the whole drawing', 'The drawing.'));
  (circuit.beats || []).forEach((beat, index) => groups.get('Beats').push(item(`beat ${index + 1}`, `the circuit at ${beatTitle(circuit, index)}`, `Beat ${index + 1}${beat.name ? `: ${beat.name}` : ''}.`)));
  const figures = listFigures(circuit).sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
  for (const figure of figures) groups.get(INSERT_GROUPS[figure.kind] || 'Diagrams').push(item(figure.id, figureDescription(figure), figureCaption(figure)));
  for (const label of namedPictures(circuit)) groups.get('Pictures').push(item(label.image.name, 'a picture on the drawing', 'Picture.'));
  // Designs that parts link to come first. The other designs follow.
  const users = new Map();
  for (const part of circuit.components.values()) {
    if (!part.link || part.figure) continue;
    const key = part.link.toLowerCase();
    users.set(key, [...(users.get(key) || []), part.refdes]);
  }
  const named = (refdes) => refdes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).join(', ');
  const ordered = [...designs].sort((a, b) => Number(!users.has(a.toLowerCase())) - Number(!users.has(b.toLowerCase())) || a.localeCompare(b, undefined, { numeric: true }));
  for (const name of ordered) {
    const parts = users.get(name.toLowerCase());
    groups.get('Designs').push(item(name, parts ? `sub-design of ${named(parts)}` : 'design, as a section', ''));
  }
  return [...groups].filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
}

// Where each annotated figure goes in an outline, in this order within its
// section: by kind, and for a table by who made it (a parts table is
// sizing, a truth table analysis, one's own a table of its own section).
const OUTLINE_SECTIONS = [
  { title: 'Operation', kinds: ['timing'] },
  { title: 'Analysis', kinds: ['equations', 'model', 'plot', 'coefficients', 'noise', 'table:logic', 'table:synthesis'] },
  { title: 'Sizing', kinds: ['table:sizing'] },
  { title: 'Tables', kinds: ['table:user'] },
];

/** Whether `figure` is of an outline section's `kind` (`table:sizing`: a
 *  kind made by that tool). */
const outlineKind = (figure, kind) => {
  const [own, source] = kind.split(':');
  return figure.kind === own && (!source || figure.source === source);
};

/**
 * Notes to start a report from: a heading, its contents, then a section
 * for the circuit (Circuit), the beats and timing (Operation), the
 * annotated equations, models, plots, noise and truth tables (Analysis),
 * the parts tables (Sizing), one's own tables (Tables), and the designs its
 * parts link to, each embedded after as a section (Blocks) -- only what the
 * drawing has, each with a caption and a line to replace with text.
 * Nothing is computed: an analysis appears after it is annotated.
 */
export function notesOutline(circuit, { name = 'Design' } = {}) {
  const figures = listFigures(circuit);
  const blocks = [`# ${name}`, 'Author: Your name', '[TOC]', '## Circuit', 'Text about the circuit.', '![[circuit|The circuit.]]'];
  for (const section of OUTLINE_SECTIONS) {
    const embeds = [];
    for (const kind of section.kinds) {
      for (const figure of figures.filter((f) => outlineKind(f, kind))) embeds.push(`![[${figure.id}|${figureCaption(figure)}]]`);
    }
    if (section.title === 'Operation') {
      (circuit.beats || []).forEach((beat, index) => embeds.push(`![[beat ${index + 1}|Beat ${index + 1}${beat.name ? `: ${beat.name}` : ''}.]]`));
    }
    if (!embeds.length) continue;
    const lead = `Text about the ${section.title.toLowerCase()}.`;
    blocks.push(`## ${section.title}`, lead, ...embeds);
  }
  // The designs its parts link to, each after: their notes as sections.
  const linked = [...new Set([...circuit.components.values()].filter((part) => part.link && !part.figure)
    .sort((a, b) => a.refdes.localeCompare(b.refdes, undefined, { numeric: true })).map((part) => part.link))];
  if (linked.length) blocks.push('## Blocks', 'Text about the blocks.', ...linked.map((name) => `![[${name}]]`));
  return `${blocks.join('\n\n')}\n`;
}
