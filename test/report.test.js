import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, LABEL_FONT_SIZE } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { listFigures, newFigureId } from '../src/core/figures.js';
import { dataPlotFromText, placeDataPlot } from '../src/core/data-plot.js';
import { addBeat } from '../src/core/beats.js';
import { normalizePageGuide, parsePageGuide, pageGuideWidth } from '../src/core/page-guide.js';
import { addMissingNoteFigures, addNoteFigure, missingNoteFigures, noteFigureEntry, notesInsertChoices, notesOutline, placeNoteMention } from '../src/core/notes-outline.js';
import { figureCaption } from '../src/core/figure-captions.js';
import { buildReport, reportFigureSize, reportPage, reportPageTargets, reportTargets, reportWithPages, resolveReportTarget } from '../src/core/report.js';
import { pdfDestinationPages, withoutStrokeAdjustment } from '../src/server/pdf-pages.js';
import { DESIGN_LINK, noteAuthor, noteCompletion, noteDesignLinks, noteFigures, notesTableCaptions } from '../src/core/notes.js';
import { renderNotes } from '../src/core/notes-markdown.js';
import { svgString } from '../src/core/render.js';

const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line));

/** A resistor divider and a table the analysis put beside it (figure F1). */
function divider() {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0 --rot 90', 'add resistor R2 --at 0 240 --rot 90', 'connect R1.b R2.a --name V_{out}');
  circuit.addLabel({ text: '\\text{Gain} & A_v = 1/2', math: true, x: 600, y: 0, figure: { id: newFigureId(circuit), kind: 'equations', source: 'small-signal' } });
  return circuit;
}

const svgs = (html) => [...html.matchAll(/<figure id="(fig-\d+)"[^>]*>(<svg[^>]*>)?/g)].map((m) => ({ id: m[1], svg: m[2] || null }));
const svgWidthPt = (tag) => Number(tag.match(/ width="([\d.]+)pt"/)[1]);

test('a report can show the circuit, the whole drawing, a beat, or one annotated figure', () => {
  const circuit = divider();
  addBeat(circuit, { name: 'first' });
  assert.deepEqual(reportTargets(circuit).map((target) => target.name), ['circuit', 'drawing', 'beat 1', 'F1']);
  assert.equal(resolveReportTarget(circuit, ' Beat  1 ').kind, 'beat');
  assert.equal(resolveReportTarget(circuit, 'f1').figure.id, 'F1');
  assert.equal(resolveReportTarget(circuit, 'beat 2'), null);
});

test('the notes place numbered figures and tables, refer to them, and link a mention to the first figure that shows it', () => {
  const circuit = divider();
  circuit.notes = [
    '# Divider',
    '',
    'Its gain is in [[#F1]]; @R1 is in [[#circuit]]. The table is [[#nothing]].',
    '',
    '![[circuit|The divider, $V_{out}$ at the middle.]]',
    '',
    '> ![[F1|The gain.]]',
    '',
    'Inline ![[F1]] stays text.',
    '',
    '```',
    '![[drawing]]',
    '```',
  ].join('\n');
  const report = buildReport(circuit, { name: 'divider' });
  // The analysis's equations are a table, numbered as tables are.
  assert.deepEqual(report.figures.map((f) => [f.number, f.name, f.kind, !!f.table]), [[1, 'circuit', 'circuit', false], [1, 'F1', 'figure', true]]);
  const { html } = report;
  // The notes' own heading titles it.
  assert.match(html, /<h1>Divider<\/h1>/);
  assert.doesNotMatch(html, /<h1>divider<\/h1>/);
  assert.match(html, /<a href="#table-1" class="note-figure-ref" data-figure="F1">Table\u00a01<\/a>/);
  assert.match(html, /<a href="#fig-1" class="note-figure-ref" data-figure="circuit">Fig\.\u00a01<\/a>/);
  assert.match(html, /<a class="mention" href="#fig-1">R<sub>1<\/sub><\/a>|<a class="mention" href="#fig-1">R1<\/a>/);
  assert.match(html, /<figcaption><span class="figure-number">Fig\. 1\.<\/span> The divider, <math/);
  assert.match(html, /Inline !\[\[F1\]\] stays text\./);
  assert.match(html, /<pre><code>!\[\[drawing\]\]<\/code><\/pre>/);
  assert.deepEqual(report.warnings, ['[[#nothing]]: no figure of the notes shows it.']);
  // The circuit figure leaves the analysis's table out; the table is set as
  // one, ruled, equations with no heading, its caption above it, no picture.
  const circuitFigure = html.slice(html.indexOf('id="fig-1"'), html.indexOf('id="table-1"'));
  assert.doesNotMatch(circuitFigure, /Gain/);
  assert.match(circuitFigure, /data-ref="R1"/);
  const tableFigure = html.slice(html.indexOf('<figure id="table-1"'));
  const table = tableFigure.slice(0, tableFigure.indexOf('</figure>'));
  assert.match(table, /^<figure id="table-1" class="table-figure"><figcaption><span class="figure-number">Table 1\.<\/span> The gain\.<\/figcaption><table class="report-table ruled equations">/);
  assert.match(table, /<td style="text-align:right"><math[^>]*display="inline"[\s\S]*Gain[\s\S]*<\/td><td style="text-align:left"><math/);
  assert.doesNotMatch(table, /<svg|data-ref/);
  // A printable, self-contained page.
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /@page \{\n  size: A4; margin: 70\.87pt/);
  assert.match(html, /Content-Security-Policy/);
  assert.doesNotMatch(html, /<script/i);
});

test('every figure is set at the guide width, so narrow figures keep its text size and wide ones are fitted, with a warning', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0', 'add resistor R2 --at 4000 0');
  circuit.notes = '![[circuit]]';
  const guide = normalizePageGuide('ieee-1col');
  const report = buildReport(circuit, { guide });
  const [figure] = svgs(report.html);
  assert.equal(svgWidthPt(figure.svg), 252, 'the column width');
  assert.ok(report.figures[0].textPt < 8);
  assert.match(report.warnings[0], /^Fig\. 1 \(circuit\): its text is \d\.\d pt, below the guide's 8 pt\.$/);
  // One resistor is narrower than the column: padded, at 8 pt.
  run(circuit, 'rm R2');
  const narrow = buildReport(circuit, { guide });
  assert.ok(Math.abs(narrow.figures[0].textPt - 8) < 1e-3);
  assert.deepEqual(narrow.warnings, []);
  assert.equal(svgWidthPt(svgs(narrow.html)[0].svg), 252);
});

test('without a page guide the figures are sized for A4 and their text size is no warning', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0', 'add resistor R2 --at 4000 0');
  circuit.notes = '![[circuit]]';
  const report = buildReport(circuit);
  assert.ok(report.figures[0].textPt < 8, 'fitted to the A4 width');
  assert.deepEqual(report.warnings, []);
});

test('a caption that fits on one line is centered; a longer one is a justified paragraph', () => {
  const circuit = divider();
  circuit.notes = '![[circuit|The divider.]]';
  const { html } = buildReport(circuit);
  const rule = html.match(/figcaption \{([^}]*)\}/)[1];
  assert.match(rule, /width: fit-content;/);
  assert.match(rule, /margin: 6pt auto 0;/);
  assert.match(rule, /text-align: justify;/);
  assert.doesNotMatch(rule, /text-align: center/);
});

test('the page holds the guide: A4 text by default, wider for a wider guide, and a figure never taller than the page', () => {
  const a4 = reportPage(normalizePageGuide('a4'));
  assert.ok(Math.abs(a4.textWidthPt - 453.54) < 0.01);
  const wide = reportPage(normalizePageGuide('ieee-2col'));
  assert.equal(wide.textWidthPt, 516);
  const poster = parsePageGuide('40cm@24');
  const capped = reportPage(poster);
  assert.ok(capped.textWidthPt < poster.widthPt, 'the sheet keeps 12 mm margins');
  // Wider than the page: scaled to it, the text with it.
  const guide = normalizePageGuide('a4');
  const width = pageGuideWidth(guide);
  const fits = reportFigureSize(guide, a4, width, width / 2);
  assert.ok(Math.abs(fits.textPt - 8) < 1e-9);
  const big = reportFigureSize(poster, capped, pageGuideWidth(poster), 100);
  assert.ok(Math.abs(big.widthPt - capped.textWidthPt) < 1e-9);
  assert.ok(big.textPt < 24);
  const tall = reportFigureSize(guide, a4, width, width * 4);
  assert.ok(tall.heightPt <= a4.textHeightPt);
  assert.ok(Math.abs(tall.textPt - (LABEL_FONT_SIZE * tall.widthPt) / width) < 1e-9);
});

test('notes that embed nothing get the drawing on top, under the design name; a missing figure is marked', () => {
  const circuit = divider();
  const plain = buildReport(circuit, { name: 'divider' });
  assert.match(plain.html, /<h1>divider<\/h1>\n<figure id="fig-drawing"><svg/);
  assert.deepEqual(plain.figures.map((f) => [f.number, f.name]), [[null, 'drawing']]);
  assert.doesNotMatch(plain.html, /<figcaption>/);
  circuit.notes = '## Notes\n\n![[F7|Gone]]';
  const missing = buildReport(circuit, { name: 'divider' });
  assert.match(missing.html, /<h2>Notes<\/h2>/, 'a ## heading under the title');
  assert.match(missing.html, /<figure id="fig-1" class="missing"><p>Nothing named “F7” to draw\.<\/p><figcaption><span class="figure-number">Fig\. 1\.<\/span> Gone<\/figcaption>/);
  assert.deepEqual(missing.warnings, ['Fig. 1: nothing named "F7" to draw.']);
});

test('a beat figure draws the circuit as that beat shows it, without the figures', () => {
  const circuit = divider();
  addBeat(circuit);
  run(circuit, 'beat hide 1 R2');
  circuit.notes = '![[beat 1]]\n\n![[drawing]]';
  const { html } = buildReport(circuit);
  const [beat, drawing] = html.split('<figure').slice(1);
  assert.match(drawing, /data-ref="R2"/);
  assert.match(drawing, /Gain/);
  assert.doesNotMatch(beat, /data-ref="R2"/);
  assert.match(beat, /data-ref="R1"/);
  assert.doesNotMatch(beat, /Gain/);
});

test('a beat figure draws the timing diagram with the circuit, its band inside the frame', () => {
  const circuit = new Circuit();
  run(circuit, 'add switch_open S1 --at 0 0', 'value S1 P1', 'add switch_open S2 --at 400 0', 'value S2 P2', 'timing P1=10 P2=01', 'beat phases');
  circuit.addLabel({ text: '\\text{Gain} & A_v = 1/2', math: true, x: 1200, y: 0, figure: { id: newFigureId(circuit), kind: 'equations', source: 'small-signal' } });
  circuit.notes = '![[beat 1]]\n\n![[circuit]]';
  const { html, warnings } = buildReport(circuit);
  assert.deepEqual(warnings, []);
  const [beat, plain] = html.split('<figure').slice(1);
  const viewBox = (svg) => svg.match(/viewBox="([^"]+)"/)[1].split(/\s+/).map(Number);
  const [, y, , h] = viewBox(beat);
  const bands = [...beat.matchAll(/<g class="timing-beat"[^>]*>(.*?)<\/g>/g)].flatMap((m) => [...m[1].matchAll(/y="([-\d.]+)" width="[-\d.]+" height="([-\d.]+)"/g)]);
  assert.ok(bands.length > 0, 'the beat shades its place in the diagram');
  for (const [, top, height] of bands) assert.ok(Number(top) >= y && Number(top) + Number(height) <= y + h, 'every band inside the frame');
  assert.ok(viewBox(beat)[3] > viewBox(plain)[3], 'taller than the circuit alone: the diagram is in it');
  assert.doesNotMatch(beat, /Gain/, 'no other figure');
  assert.doesNotMatch(plain, /timing-beat/);
});

test('the authors stand under the title; a section by other people names its own under its heading', () => {
  const top = divider();
  top.notes = '# Divider\n\nAuthor: Ada Lovelace and Alan Turing\n\nThe divider.\n\n![[amp]]\n\n![[buffer]]';
  const amp = divider();
  amp.notes = '# Amplifier\nAuthors: Grace Hopper\n\nIts text.';
  const buffer = divider();
  buffer.notes = '# Buffer\nAuthor: alan turing, Ada Lovelace\n\nIts text.';
  const designs = { amp, buffer };
  const { html } = buildReport(top, { name: 'divider', design: (name) => (designs[name] ? { name, circuit: designs[name] } : null) });
  assert.match(html, /<h1>Divider<\/h1>\n<p class="report-authors"><span class="report-author">Ada Lovelace<\/span><span class="report-author">Alan Turing<\/span><\/p>/);
  assert.match(html, /<h2>Amplifier<\/h2>\n<p class="section-author">Grace Hopper<\/p>/);
  assert.doesNotMatch(html, /<h2>Buffer<\/h2>\n<p class="section-author">/, 'the same people, in another order and case: no byline');
  assert.doesNotMatch(html, /Author:|Authors:/, 'the author lines are placed, not printed as text');
  // A section with no figure of its own gets its circuit and still its byline.
  assert.match(html, /<h2>Amplifier<\/h2>\n<p class="section-author">Grace Hopper<\/p>\n<figure/);
  // Notes without a title: the design's name titles the report, the authors under it.
  top.notes = 'Author: Ada Lovelace\n\nText.';
  assert.match(buildReport(top, { name: 'divider' }).html, /<h1>divider<\/h1>\n<p class="report-authors"><span class="report-author">Ada Lovelace<\/span><\/p>/);
});

test('the page keeps a print dialog\'s headers and footers off its margins: its own boxes are empty but the number', () => {
  const circuit = divider();
  circuit.notes = 'Text.';
  const page = buildReport(circuit).html.match(/@page \{([\s\S]*?)\n\}/)[1];
  for (const box of ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-right']) assert.match(page, new RegExp(`@${box} \\{ content: ''; \\}`), box);
  assert.match(page, /@bottom-center \{ content: counter\(page\)/);
});

test('a table\'s cells stand at their top left, a wrapped cell beside one-line ones', () => {
  const circuit = divider();
  circuit.notes = '| A | B |\n| --- | --- |\n| one | two |';
  assert.match(buildReport(circuit).html, /th, td \{[^}]*text-align: left;[^}]*vertical-align: top;/);
});

test('the report command lists the figures and warnings, and writes the HTML', () => {
  const circuit = divider();
  circuit.notes = '![[circuit|The divider.]]\n\n![[F9]]';
  const [out] = run(circuit, 'report --guide 12cm@9');
  assert.equal(out.text, 'Fig. 1 circuit (circuit, 9.0 pt text): The divider.\nFig. 2 F9 (nothing to draw)\nwarning: Fig. 2: nothing named "F9" to draw.');
  assert.match(out.json.html, /^<!doctype html>/);
  const files = {};
  runCommand(circuit, 'report --file out.html --name Divider', { writeTextFile: (file, text) => { files[file] = text; } });
  assert.match(files['out.html'], /<title>Divider<\/title>/);
  assert.throws(() => run(circuit, 'report --guide letter'), /a page guide is ieee-1col, ieee-2col, a4, or a width and text size/);
  assert.equal(out.mutated, false);
});

test('embeds and figure references are neither design links nor broken in the notes window', () => {
  assert.deepEqual(noteDesignLinks('![[circuit]] [[#F1]] [[amp]]'), ['amp']);
  assert.equal([...'![[x]]'.matchAll(DESIGN_LINK)].length, 0);
  assert.deepEqual(noteFigures('![[circuit|A]]\n\n```\n![[drawing]]\n```\n> ![[F1]]').map((f) => [f.number, f.name, f.caption]), [[1, 'circuit', 'A'], [2, 'F1', '']]);
  const circuit = divider();
  const html = renderNotes('See [[#F1]].\n\n![[F1|The gain.]]\n\n![[F5]]', { figure: (name) => resolveReportTarget(circuit, name) });
  // The equations are a table, numbered apart from the figures.
  assert.match(html, /<a href="#table-1" class="note-figure-ref" data-figure="F1">Table\u00a01<\/a>/);
  assert.match(html, /<div id="table-1" class="note-figure" data-figure="F1"><span class="note-figure-number">Table 1<\/span> <span class="note-figure-name">F1<\/span><span class="note-figure-caption">The gain\.<\/span><\/div>/);
  assert.match(html, /<div id="fig-1" class="note-figure broken" data-figure="F5"[^>]*><span class="note-figure-number">Fig\. 1<\/span>/);
  assert.deepEqual(noteFigures('![[T1]]\n\n![[circuit]]\n\n![[T2]]', { isTable: (name) => name.startsWith('T') }).map((f) => [f.number, f.name, !!f.table]), [[1, 'T1', true], [1, 'circuit', false], [2, 'T2', true]]);
});

test('completion offers what a figure can show after ![[ and [[#', () => {
  const figures = [{ name: 'circuit', detail: 'the drawing without its figures' }, { name: 'drawing', detail: 'the whole drawing' }, { name: 'F1', detail: 'equations (small-signal)' }];
  const embed = noteCompletion('Text\n![[ci', 9, { figures, designs: ['circle'] });
  assert.equal(embed.kind, 'figure');
  assert.deepEqual(embed.items.map((item) => item.insert), ['![[circuit]]']);
  assert.equal(embed.start, 5);
  const reference = noteCompletion('see [[#', 7, { figures });
  assert.deepEqual(reference.items.map((item) => item.insert), ['[[#circuit]]', '[[#drawing]]', '[[#F1]]']);
  assert.equal(noteCompletion('see [[ci', 8, { figures, designs: ['circle'] }).kind, 'design');
  const withDesigns = [...figures, { name: 'amp', detail: 'design, as a section', section: true }];
  assert.deepEqual(noteCompletion('![[am', 5, { figures: withDesigns }).items.map((item) => item.insert), ['![[amp]]']);
  assert.equal(noteCompletion('[[#am', 5, { figures: withDesigns }), null, 'a reference is to a figure');
  // [[ offers the designs, then the figures to refer to; a figure is found
  // by the words of its detail too.
  assert.deepEqual(noteCompletion('see [[', 6, { figures: withDesigns, designs: ['amp'] }).items.map((item) => item.insert), ['[[amp]]', '[[#circuit]]', '[[#drawing]]', '[[#F1]]']);
  assert.deepEqual(noteCompletion('see [[#small', 12, { figures }).items.map((item) => item.insert), ['[[#F1]]']);
});

test('a figure is told by what it shows: a data plot by its columns and file, a tool\'s by its kind', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const { box } = placeDataPlot(circuit, dataPlotFromText('t,v_out,v_in\n0,1,2\n1,2,3\n2,3,4', { file: 'run.csv', y: '2,3' }));
  runCommand(circuit, 'value R1 1k');
  runCommand(circuit, 'partstable');
  const details = Object.fromEntries(reportTargets(circuit).map((target) => [target.name, target.detail]));
  const plot = listFigures(circuit).find((figure) => figure.labels.includes(box));
  assert.equal(details[plot.id], 'data plot: vout, vin against t (run.csv)');
  assert.ok(Object.values(details).includes('parts table (sizing)'));
});

test('a report ends with the sources its notes cite, each citation linked to its entry', () => {
  const circuit = divider();
  circuit.notes = '# Divider\n\nAs in [^https://example.com/divider|A divider note].\n\n![[circuit]]';
  const { html } = buildReport(circuit);
  assert.match(html, /<a href="#ref-1" class="note-cite"[^>]*>\[1\]<\/a>/);
  assert.match(html, /<section class="note-references"><h2>References<\/h2><ol><li id="ref-1">A divider note\. <a href="https:\/\/example\.com\/divider"/);
  assert.ok(html.indexOf('<section class="note-references"') > html.indexOf('<figure'), 'after the figures');
});

test('an outline places the circuit, the beats and timing, and every annotated figure, in sections', () => {
  const circuit = divider();
  addBeat(circuit, { name: '$\\varphi_1$' });
  addBeat(circuit);
  circuit.addLabel({ text: 'Parts', x: 1200, y: 0, table: { parts: ['R1', 'R2'] }, figure: { id: newFigureId(circuit, 'table'), kind: 'table', source: 'sizing' } });
  // A truth table is analysis, one's own table a section of its own.
  circuit.addLabel({ text: '| $A$ | $Y$ |\n| --- | --- |\n| 0 | 1 |', math: true, tabular: true, x: 1200, y: 800, figure: { id: newFigureId(circuit, 'table'), kind: 'table', source: 'logic' } });
  runCommand(circuit, 'table 1200 1600 | Corner | Gain | \\\\ | --- | --- | \\\\ | TT | 0.5 |');
  const outline = notesOutline(circuit, { name: 'divider' });
  assert.equal(outline, [
    '# divider', 'Author: Your name', '[TOC]', '## Circuit', 'Text about the circuit.', '![[circuit|The circuit.]]',
    '## Operation', 'Text about the operation.', '![[beat 1|Beat 1: $\\varphi_1$.]]', '![[beat 2|Beat 2.]]',
    '## Analysis', 'Text about the analysis.', '![[F1|$A_v$ from the small-signal analysis.]]', '![[T2|Truth table.]]',
    '## Sizing', 'Text about the sizing.', '![[T1|Parts.]]',
    '## Tables', 'Text about the tables.', '![[T3|Table.]]',
  ].join('\n\n') + '\n');
  // Every figure it places draws, and its author line is read as one.
  circuit.notes = outline;
  assert.equal(noteAuthor(outline).author, 'Your name');
  assert.deepEqual(buildReport(circuit).warnings, []);
  // A bare circuit: its heading, text, and figure only.
  const bare = new Circuit();
  run(bare, 'add resistor R1 --at 0 0');
  assert.equal(notesOutline(bare), '# Design\n\nAuthor: Your name\n\n[TOC]\n\n## Circuit\n\nText about the circuit.\n\n![[circuit|The circuit.]]\n');
});

test('notes outline starts empty notes and never replaces written ones', () => {
  const circuit = divider();
  const [out] = run(circuit, 'notes outline --name divider');
  assert.equal(out.mutated, true);
  assert.match(circuit.notes, /^# divider\n/);
  assert.throws(() => run(circuit, 'notes outline'), /has notes already/);
});

test('a design embedded by name is a section: its notes a level down, figures numbered on, once however often embedded', () => {
  const system = divider();
  const amp = divider();
  const sub = new Circuit();
  run(sub, 'add capacitor C1 --at 0 0');
  system.notes = '# System\n\nUses [[amp]].\n\n![[circuit|The system.]]\n\n![[amp|The amplifier.]]\n\n![[amp]]\n\nCites [^https://a.example|A].';
  amp.notes = '# Amplifier\n\n@R1 is in [[#circuit]] [^https://b.example|B] [^https://a.example].\n\n![[circuit|Its circuit.]]\n\n![[sub]]\n\n![[system]]';
  sub.notes = '';
  const designs = { amp: { name: 'amp', circuit: amp }, sub: { name: 'sub', circuit: sub }, system: { name: 'system', circuit: system } };
  const report = buildReport(system, { name: 'system', design: (n) => designs[n.toLowerCase()] || null });
  assert.deepEqual(report.figures.map((f) => [f.number, f.name, f.design]), [[1, 'circuit', null], [2, 'circuit', 'amp'], [3, 'circuit', 'sub']]);
  assert.deepEqual(report.warnings, []);
  const { html } = report;
  assert.match(html, /Uses <a class="design" href="#design-amp">amp<\/a>\./);
  assert.match(html, /<section id="design-amp" class="design-section">\n<h2>Amplifier<\/h2>/);
  assert.match(html, /<section id="design-sub" class="design-section">\n<h3>sub<\/h3>\n<figure id="fig-3">/);
  // In the section, its own figures and parts.
  assert.match(html, /<a class="mention" href="#fig-2">R<sub>1<\/sub><\/a> is in <a href="#fig-2" class="note-figure-ref" data-figure="circuit">Fig\.\u00a02<\/a>/);
  // Embedded again, or embedding the report's own design: a link to its section.
  assert.equal(html.match(/<section id="design-amp"/g).length, 1);
  assert.match(html, /<p class="see-section">See <a class="design" href="#design-amp">amp<\/a>\.<\/p>/);
  assert.match(html, /<p class="see-section">See <a class="design" href="#design-system">system<\/a>\.<\/p>/);
  // Citations numbered in reading order, one list at the end.
  assert.match(html, /<a href="#ref-1" class="note-cite" title="B · https:\/\/b\.example">\[1\]<\/a>\u00a0<a href="#ref-2" class="note-cite"/);
  assert.match(html, /Cites\u00a0<a href="#ref-2" class="note-cite"/);
  assert.equal(html.match(/<section class="note-references">/g).length, 1);
  assert.match(html, /<section class="note-references"><h2>References<\/h2><ol><li id="ref-1">B\./);
  // Without the design, the embed is a missing figure.
  const alone = buildReport(system, { name: 'system' });
  assert.match(alone.warnings.join('\n'), /Fig\. 2: nothing named "amp" to draw\./);
});

test('a link goes to its own section when two names differ only in signs or are in other letters', () => {
  for (const names of [['ota-1', 'ota_1'], ['усилитель', 'фильтр']]) {
    const circuit = divider();
    circuit.notes = `# Top\n\n![[${names[0]}]]\n\n![[${names[1]}]]\n\nSee [[${names[1]}]].`;
    const { html } = buildReport(circuit, { name: 'top', design: (name) => ({ name, circuit: divider() }) });
    const ids = [...html.matchAll(/<section id="([^"]+)"/g)].map((match) => match[1]);
    assert.equal(new Set(ids).size, 2);
    assert.equal(html.match(new RegExp(`href="#([^"]+)">${names[1]}<`))[1], ids[1]);
  }
});

test('renaming a design follows into the notes that embed it as a section', async () => {
  const { relinkNotes } = await import('../src/core/notes.js');
  assert.deepEqual(relinkNotes('![[amp|The amplifier.]]\n\n![[amp]] [[amp]] ![[circuit]]', 'amp', 'ota'), { text: '![[ota|The amplifier.]]\n\n![[ota]] [[ota]] ![[circuit]]', count: 3 });
});

test('the drawing put on top of notes without figures goes under their title', () => {
  const circuit = divider();
  circuit.notes = '# Divider\n\nSome text.';
  assert.match(buildReport(circuit).html, /<h1>Divider<\/h1>\n<figure id="fig-drawing">[\s\S]*<\/figure>\n<p>Some text\.<\/p>/);
});

test('an outline of a block diagram embeds each linked design once, as a section', () => {
  const circuit = new Circuit();
  run(circuit, 'add block U2 --at 0 0', 'add block U1 --at 800 0', 'add block U3 --at 1600 0');
  circuit.components.get('U1').link = 'ota';
  circuit.components.get('U2').link = 'filter';
  circuit.components.get('U3').link = 'ota';
  assert.match(notesOutline(circuit), /\n\n## Blocks\n\nText about the blocks\.\n\n!\[\[ota\]\]\n\n!\[\[filter\]\]\n$/);
});

test('[TOC] lists the numbered sections where it stands, the references one of them, the title not', () => {
  const html = renderNotes('# Title\n\n[TOC]\n\n## Intro\n\n### Detail\n\n## Next [^https://a.example]\n\n[TOC]\n\n```\n[TOC]\n```');
  assert.match(html, /^<h3>Title<\/h3>\n<nav class="note-toc"><h4 class="note-toc-title">Contents<\/h4><ol>/);
  assert.match(html, /<li class="toc-level-0"><a href="#sec-1"><span class="section-number">1<\/span> Intro<\/a><\/li><li class="toc-level-1"><a href="#sec-1-1"><span class="section-number">1\.1<\/span> Detail<\/a><\/li><li class="toc-level-0"><a href="#sec-2"><span class="section-number">2<\/span> Next/);
  assert.match(html, /<li class="toc-level-0"><a href="#sec-3"><span class="section-number">3<\/span> References<\/a><\/li><\/ol><\/nav>/);
  assert.match(html, /<h4 id="sec-1"><span class="section-number">1<\/span> Intro<\/h4>/);
  assert.match(html, /<h4 id="sec-3"><span class="section-number">3<\/span> References<\/h4>/);
  assert.equal(html.match(/<nav class="note-toc">/g).length, 1, 'one contents');
  assert.match(html, /<pre><code>\[TOC\]<\/code><\/pre>/);
  // Without [TOC], nothing is numbered.
  assert.doesNotMatch(renderNotes('# Title\n\n## Intro'), /section-number/);
});

test('a report\'s [TOC] numbers its sections across the designs it includes, theirs dropped', () => {
  const system = divider();
  const amp = divider();
  system.notes = '# System\n\n[TOC]\n\n## Overview\n\n![[circuit]]\n\n![[amp]]';
  amp.notes = '# Amplifier\n\n[TOC]\n\n## Gain\n\n![[circuit]]';
  const { html } = buildReport(system, { name: 'system', design: (n) => (n === 'amp' ? { name: 'amp', circuit: amp } : null) });
  assert.equal(html.match(/<nav class="note-toc">/g).length, 1);
  const toc = html.slice(html.indexOf('<nav class="note-toc">'), html.indexOf('</nav>'));
  assert.deepEqual([...toc.matchAll(/<span class="section-number">([\d.]+)<\/span> ([^<]+)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`), ['1 Overview', '1.1 Amplifier', '1.1.1 Gain']);
  assert.match(html, /<h1>System<\/h1>/, 'the title is not numbered');
  assert.match(html, /<h3 id="sec-1-1"><span class="section-number">1\.1<\/span> Amplifier<\/h3>/);
});

test('an included design is a section under the heading its embed stands under', () => {
  const system = divider();
  const amp = divider();
  const sub = new Circuit();
  run(sub, 'add capacitor C1 --at 0 0');
  system.notes = '# System\n\n[TOC]\n\n## Circuit\n\n![[circuit]]\n\n## Blocks\n\n![[amp]]\n\n## Results';
  amp.notes = '# Amplifier\n\n## Gain\n\n![[circuit]]\n\n### Load\n\n![[sub]]';
  const designs = { amp: { name: 'amp', circuit: amp }, sub: { name: 'sub', circuit: sub } };
  const { html } = buildReport(system, { name: 'system', design: (n) => designs[n] || null });
  const toc = html.slice(html.indexOf('<nav class="note-toc">'), html.indexOf('</nav>'));
  assert.deepEqual([...toc.matchAll(/<span class="section-number">([\d.]+)<\/span> ([^<]+)<\/a>/g)].map((m) => `${m[1]} ${m[2]}`),
    ['1 Circuit', '2 Blocks', '2.1 Amplifier', '2.1.1 Gain', '2.1.1.1 Load', '2.1.1.1.1 sub', '3 Results']);
  assert.match(html, /<h3 id="sec-2-1"><span class="section-number">2\.1<\/span> Amplifier<\/h3>/);
  assert.match(html, /<section id="design-sub" class="design-section">\n<h6 id="sec-2-1-1-1-1">/);
});

test('a report\'s contents keep a page slot per section, filled from the print without changing its width', () => {
  const circuit = divider();
  circuit.notes = '# Divider\n\n[TOC]\n\n## One\n\nText.\n\n### Inner\n\nText.\n\n## Two\n\nText.';
  const { html } = buildReport(circuit, { name: 'divider' });
  assert.deepEqual(reportPageTargets(html), ['sec-1', 'sec-1-1', 'sec-2']);
  assert.match(html, /<li class="toc-level-0"><a href="#sec-1"><span class="section-number">1<\/span> One<\/a><span class="toc-leader"><\/span><span class="toc-page" data-toc-page="sec-1"><\/span><\/li>/);
  const pages = { 'sec-1': 1, 'sec-1-1': 2 };
  const filled = reportWithPages(html, (id) => pages[id]);
  assert.match(filled, /data-toc-page="sec-1">1<\/span>/);
  assert.match(filled, /data-toc-page="sec-1-1">2<\/span>/);
  assert.match(filled, /data-toc-page="sec-2"><\/span>/, 'a section the print did not place stays empty');
  assert.equal(reportWithPages(filled, (id) => pages[id]), filled, 'filling again changes nothing');
  assert.deepEqual(reportPageTargets(filled), ['sec-1', 'sec-1-1', 'sec-2']);
  // The notes window's contents have no page slots.
  assert.doesNotMatch(renderNotes(circuit.notes), /toc-page/);
});

test('a PDF\'s named destinations read as pages, through a nested page tree', () => {
  const pdf = [
    '%PDF-1.4',
    '1 0 obj\n<</Type /Catalog\n/Pages 2 0 R\n/Dests 9 0 R>>\nendobj',
    '2 0 obj\n<</Type /Pages\n/Count 3\n/Kids [3 0 R 4 0 R]>>\nendobj',
    '3 0 obj\n<</Type /Page /Parent 2 0 R>>\nendobj',
    '4 0 obj\n<</Type /Pages\n/Count 2\n/Kids [5 0 R 6 0 R]>>\nendobj',
    '5 0 obj\n<</Type /Page /Parent 4 0 R>>\nendobj',
    '6 0 obj\n<</Type /Page /Parent 4 0 R>>\nendobj',
    '9 0 obj\n<</sec-1 [3 0 R /XYZ 0 450 0]\n/sec-2 [6 0 R /XYZ 0 265 0]\n/fig#2D1 [5 0 R /XYZ 0 841 0]\n/gone [7 0 R /XYZ 0 1 0]>>\nendobj',
  ].join('\n');
  assert.deepEqual([...pdfDestinationPages(Buffer.from(pdf, 'latin1'))], [['sec-1', 1], ['sec-2', 3], ['fig-1', 2]]);
  assert.deepEqual([...pdfDestinationPages('%PDF-1.4 nothing here')], []);
});

test('a picture on the drawing given a name is a figure the notes place and refer to', () => {
  const circuit = divider();
  const src = 'data:image/png;base64,iVBORw0KGgo=';
  const picture = circuit.addAnnotation('box', { x: 400, y: 0, end: { x: 560, y: 120 }, image: { src, aspect: 4 / 3 } });
  assert.match(run(circuit, 'pictures')[0].text, new RegExp(`^${picture.id} at `));
  const [named] = run(circuit, `picture ${picture.id} Bench capture`);
  assert.equal(named.mutated, true);
  assert.equal(picture.image.name, 'Bench capture');
  assert.match(run(circuit, 'pictures')[0].text, /"Bench capture"/);
  // Kept with the design; a name another target has is refused.
  const again = Circuit.fromJSON(circuit.toJSON());
  assert.equal(again.labels.get(picture.id).image.name, 'Bench capture');
  assert.throws(() => run(circuit, `picture ${picture.id} circuit`), /the name "circuit" is taken/);
  const other = circuit.addAnnotation('box', { x: 600, y: 0, end: { x: 760, y: 120 }, image: { src, aspect: 4 / 3 } });
  assert.throws(() => run(circuit, `picture ${other.id} bench capture`), /is taken/);
  assert.throws(() => run(circuit, 'picture R1 x'), /no picture on the drawing/);
  // Brackets and bars, which write an embed, are left out of a name.
  assert.equal(run(circuit, `picture ${other.id} a[b]|c`)[0].json.name, 'a b c');
  run(circuit, `picture ${other.id} --unnamed`);

  circuit.notes = 'The output, measured in [[#bench capture]].\n\n![[circuit|The divider.]]\n\n![[Bench capture|On the bench.]]';
  const { html, warnings, figures } = buildReport(circuit);
  assert.deepEqual(warnings, []);
  assert.match(html, /<a href="#fig-2" class="note-figure-ref" data-figure="Bench capture">Fig\. 2<\/a>/);
  assert.match(html, new RegExp(`<figure id="fig-2"><img class="note-picture" src="${src.replace(/[+/]/g, '\\$&')}" alt="On the bench\\.">`));
  // The circuit's figure leaves the named picture out, and the unnamed one in.
  const circuitFigure = html.match(/<figure id="fig-1">[\s\S]*?<\/figure>/)[0];
  assert.equal((circuitFigure.match(/<image /g) || []).length, 1);
  assert.equal(figures[1].name, 'Bench capture');
  // Unnamed, it is no figure again.
  assert.equal(run(circuit, `picture ${picture.id} --unnamed`)[0].text, `${picture.id} has no name`);
  assert.equal(picture.image.name, undefined);
  assert.match(buildReport(circuit).warnings[0], /nothing named "Bench capture"/);
});

test('a printed PDF has its stroke adjustment off, every byte else where it was', () => {
  const pdf = '%PDF-1.4\n4 0 obj\n<</CA 1\n/LW 6\n/SA true\n/BM /Normal>>\nendobj\n5 0 obj\n<</Length 9>> stream\n/SA true\nendstream\nendobj\nxref\n';
  const out = withoutStrokeAdjustment(Buffer.from(pdf, 'latin1')).toString('latin1');
  assert.equal(out.length, pdf.length, 'offsets hold');
  assert.ok(out.includes('/LW 6\n        \n/BM'), 'the graphics state has none');
  assert.ok(out.includes('stream\n/SA true\nendstream'), 'a stream is left as it is');
});

test('a table of one\'s own: placed by the table command as a Markdown table, a T figure the report sets as Table N, ruled', () => {
  const circuit = divider();
  const placed = runCommand(circuit, String.raw`table 1200 400 | Corner | Gain | $f_T$ | \\ | --- | --: | --: | \\ | TT | 0.5 | $21\,\text{MHz}$ | \\ | --- | --- | --- | \\ | At 85 °C |`);
  assert.match(placed.text, /^added table T1 /);
  const label = [...circuit.labels.values()].find((l) => l.figure?.id === 'T1');
  // Lined up as written, its rule among the rows and its spanning row kept.
  assert.equal(label.text, [
    '| Corner | Gain |            $f_T$ |',
    '| ------ | ---: | ---------------: |',
    '| TT     |  0.5 | $21\\,\\text{MHz}$ |',
    '| ------ | ---- | ---------------- |',
    '| At 85 °C |',
  ].join('\n'));
  assert.equal(label.tabular, true);
  assert.deepEqual(label.figure, { id: 'T1', kind: 'table', source: 'user' });
  assert.equal(label.toJSON().tabular, true);
  assert.equal(reportTargets(circuit).find((target) => target.name === 'T1').detail, 'table');
  circuit.notes = 'See [[#T1]].\n\n![[T1|Corners.]]';
  const { html, figures } = buildReport(circuit, { name: 'divider' });
  assert.deepEqual(figures.map((f) => [f.number, f.name, !!f.table]), [[1, 'T1', true]]);
  assert.match(html, /<a href="#table-1" class="note-figure-ref" data-figure="T1">Table 1<\/a>/);
  const table = html.slice(html.indexOf('<figure id="table-1"'), html.indexOf('</figure>', html.indexOf('<figure id="table-1"')));
  assert.match(table, /<figcaption><span class="figure-number">Table 1\.<\/span> Corners\.<\/figcaption><table class="report-table ruled"><thead><tr><th style="text-align:left">Corner<\/th><th style="text-align:right">Gain<\/th><th style="text-align:right"><math/);
  assert.match(table, /<tr class="rule-above"><td colspan="3">At 85 °C<\/td><\/tr><\/tbody><\/table>$/);
  // Drawn on the drawing as the report sets it: rules above, under the heading, below.
  const svg = svgString(circuit);
  assert.match(svg, /<table class="schematic-table" style="border-collapse:collapse;border-top:0\.09em solid currentColor;border-bottom:0\.09em solid currentColor/);
  assert.throws(() => runCommand(circuit, 'table 0 0'), /usage: table X Y/);
  assert.throws(() => runCommand(circuit, 'table 0 0 a & b'), /a table is a heading row/);
});

test('a long equation in a report is broken to the page at its terms, the lines after the first under its right-hand side', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0');
  const terms = Array.from({ length: 14 }, (_, k) => `\\frac{g_{m${k + 1}}}{g_{m2} g_{m3}}`).join(' + ');
  const long = `\\text{Thermal noise} & S_{v} \\approx 4kT \\left( ${terms} \\right)`;
  circuit.addLabel({ text: [long, '\\text{Gain} & A_v = 1/2', '\\hline', '\\text{Assumptions} & g_m r_o \\gg 1'].join('\n'), math: true, columns: 'll', x: 600, y: 0, figure: { id: newFigureId(circuit, 'equations'), kind: 'equations', source: 'small-signal' } });
  circuit.notes = '![[T1|Equations.]]';
  const { html } = buildReport(circuit, { name: 'amp' });
  const table = html.slice(html.indexOf('<table class="report-table ruled equations">'), html.indexOf('</table>', html.indexOf('report-table ruled equations')));
  const rows = [...table.matchAll(/<tr( class="[^"]+")?>/g)].map((m) => m[1] || '');
  // The long equation's rows: its first, then its continued lines; then the
  // gain, and the assumptions under a rule. No heading.
  assert.doesNotMatch(table, /<thead>/);
  const continued = rows.filter((cls) => cls.includes('continued')).length;
  assert.ok(continued >= 1, `continued lines: ${continued}`);
  assert.deepEqual(rows.slice(continued + 1), ['', ' class="rule-above"']);
  // A continued line starts with its sign under the right-hand side.
  assert.match(table, /<tr class="continued"><td><\/td><td style="text-align:left;padding-left:calc\(8pt \+ [\d.]+em\)"><math[^>]*><mrow><mrow><mrow><\/mrow><mo form="infix">\+<\/mo>/);
  // A measure that finds it narrow leaves it one line.
  const one = buildReport(circuit, { name: 'amp', measureMath: () => 1 }).html;
  assert.doesNotMatch(one, /class="continued"/);
});

test('a TeX line breaks only between terms: never in a fraction, a script, or a group; a broken fence reopens with \\left.', async () => {
  const { breakTex, estimateTexWidth } = await import('../src/core/tex-break.js');
  const measure = (tex) => estimateTexWidth(tex);
  const { lines } = breakTex(String.raw`y = \frac{a + b}{c} + x^{-1} + \left( d + e \right)`, { width: 6, measure });
  assert.equal(lines[0].startsWith(String.raw`y = \frac{a + b}{c}`), true, lines[0]);
  for (const line of lines.slice(1)) assert.match(line, /^(\\left\. )*\{\} [+=]/, line);
  // Outside the parenthesis first; inside it only when it alone is too wide.
  assert.ok(!lines.some((line) => line.startsWith('\\left. {}')), JSON.stringify(lines));
  const inside = breakTex(String.raw`y = \left( a + b + c + d + e + f + g \right)`, { width: 6, measure }).lines;
  assert.ok(inside.some((line) => line.startsWith('\\left. {}')), JSON.stringify(inside));
  assert.ok(!lines.some((line) => /\^\{?$/.test(line)), 'no break after a script');
  assert.deepEqual(breakTex('a + b', { width: 100 }).lines, ['a + b']);
});

test('a table in the notes with a caption is a numbered table, with the table figures, its caption over it, and [[#name]] refers to it', () => {
  const circuit = divider();
  circuit.notes = [
    'Corners in [[#corners]]; the gain in [[#F1]].',
    '',
    '| Corner | Gain |',
    '| --- | --: |',
    '| TT | 0.5 |',
    'Table: Gain at the corners. {#corners}',
    '',
    '![[F1|The gain.]]',
    '',
    'Table: Over its table, no name.',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '| no | caption |',
    '| --- | --- |',
    '',
    '```',
    'Table: in code',
    '```',
  ].join('\n');
  // In the notes window: drawn, numbered, captioned; F1 (equations) between.
  const notesHtml = renderNotes(circuit.notes, { figure: (name) => resolveReportTarget(circuit, name) });
  assert.match(notesHtml, /<a href="#table-1" class="note-figure-ref" data-figure="corners">Table 1<\/a>/);
  assert.match(notesHtml, /<a href="#table-2" class="note-figure-ref" data-figure="F1">Table 2<\/a>/);
  assert.match(notesHtml, /<figure id="table-1" class="note-table-figure" data-figure="corners"><figcaption><span class="note-figure-number">Table 1<\/span> Gain at the corners\.<\/figcaption><table>/);
  assert.match(notesHtml, /<figure id="table-3" class="note-table-figure"><figcaption><span class="note-figure-number">Table 3<\/span> Over its table, no name\.<\/figcaption><table>/);
  assert.doesNotMatch(notesHtml, /<p>Table:/);
  assert.match(notesHtml, /<pre><code>Table: in code<\/code><\/pre>/);
  // In the report: the same numbers, set as its table figures are.
  const { html, figures, warnings } = buildReport(circuit, { name: 'divider' });
  assert.deepEqual(warnings, []);
  assert.deepEqual(figures.map((f) => [f.number, f.name]), [[2, 'F1']]);
  assert.match(html, /<figure id="table-1" class="table-figure" data-figure="corners"><figcaption><span class="figure-number">Table 1\.<\/span> Gain at the corners\.<\/figcaption><table>/);
  assert.match(html, /<figure id="table-2" class="table-figure"><figcaption><span class="figure-number">Table 2\.<\/span> The gain\.<\/figcaption>/);
  assert.match(html, /<figure id="table-3" class="table-figure"><figcaption><span class="figure-number">Table 3\.<\/span> Over its table, no name\./);
  assert.match(html, /<a href="#table-1" class="note-figure-ref" data-figure="corners">Table 1<\/a>/);
});

test('a table caption is the line right under or over the table; a blank line separates them', () => {
  const lines = [
    'Table: First, over it.',
    '| a | b |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    'Table: Second, over it.',
    '| c | d |',
    '| --- | --- |',
    '',
    '| e | f |',
    '| --- | --- |',
    '',
    'Table: Apart from any table.',
  ];
  const { tables, lines: used } = notesTableCaptions(lines);
  assert.deepEqual([...tables].map(([start, caption]) => [start, caption.text]), [[1, 'First, over it.'], [6, 'Second, over it.']]);
  assert.deepEqual([...used].sort((a, b) => a - b), [0, 5]);
});

test('the notes\' Insert list shows groups of figures with placeholder captions, then the designs', () => {
  const circuit = divider();
  addBeat(circuit, { name: 'reset' });
  runCommand(circuit, 'table 1200 1600 | Corner | Gain | \\\\ | --- | --- | \\\\ | TT | 0.5 |');
  run(circuit, 'add block U2 --at 0 800', 'add block U1 --at 800 800');
  circuit.components.get('U1').link = 'ota';
  circuit.components.get('U2').link = 'ota';
  runCommand(circuit, 'annotation dataplot runs.csv', { readDataFile: () => 't,out\n0,0\n1,0.5\n2,0.9\n' });
  const groups = notesInsertChoices(circuit, { designs: ['bias', 'ota'] });
  const shown = Object.fromEntries(groups.map(({ title, items }) => [title, items.map((item) => item.insert)]));
  const id = (kind) => listFigures(circuit).find((figure) => figure.kind === kind).id;
  assert.deepEqual(Object.keys(shown), ['Drawing', 'Beats', 'Plots', 'Tables', 'Designs']);
  assert.deepEqual(shown.Drawing, ['![[circuit|The circuit.]]', '![[drawing|The drawing.]]']);
  assert.deepEqual(shown.Beats, ['![[beat 1|Beat 1: reset.]]']);
  assert.deepEqual(shown.Plots, [`![[${id('plot')}|Data: out against t (runs.csv).]]`]);
  // The equations are in Tables. The report sets them as a table.
  assert.deepEqual(shown.Tables, [`![[${id('equations')}|$A_v$ from the small-signal analysis.]]`, `![[${id('table')}|Table.]]`]);
  // The sub-design comes first. Its detail names the parts that link to it. A section has no caption.
  const designs = groups.find((group) => group.title === 'Designs').items;
  assert.deepEqual(designs.map(({ insert, detail, caption }) => [insert, detail, caption]), [['![[ota]]', 'sub-design of U1, U2', ''], ['![[bias]]', 'design, as a section', '']]);
  // A bare drawing offers the circuit and the drawing only.
  assert.deepEqual(notesInsertChoices(new Circuit()).map((group) => group.title), ['Drawing']);
});

test('a row of two equations breaks between them first; text breaks between words; a line that cannot break is set smaller to fit', async () => {
  const { breakTex, estimateTexWidth } = await import('../src/core/tex-break.js');
  const measure = (tex) => estimateTexWidth(tex);
  const two = breakTex(String.raw`A_{1}(s) = g \, \left(a + b\right),\quad A_{1}(0) = g \, c`, { width: 9, measure });
  assert.deepEqual(two.lines, [String.raw`A_{1}(s) = g \, \left(a + b\right),`, String.raw`A_{1}(0) = g \, c`]);
  // The second equation starts at the left: it has the whole width.
  assert.deepEqual(two.indents, [0, 0]);
  const words = breakTex(String.raw`\text{the nets at AC ground for the gains and impedances}`, { width: 10, measure });
  assert.ok(words.lines.length > 2 && words.lines.every((line) => /^\\text\{/.test(line) || /\{\} /.test(line) || line.startsWith('\\text')), JSON.stringify(words.lines));
  assert.ok(words.scales.every((scale) => scale === 1));
  const wide = breakTex(String.raw`Z = \frac{a b c d e f g h i j k l m n o p}{q}`, { width: 5, measure });
  assert.equal(wide.lines.length, 1);
  assert.ok(wide.scales[0] < 1 && wide.scales[0] >= 0.55, String(wide.scales[0]));
});

test('a fraction too wide whose denominator is a sum is written to the power -1, so it breaks inside its parenthesis', async () => {
  const { breakTex, estimateTexWidth } = await import('../src/core/tex-break.js');
  const { lines, scales } = breakTex(String.raw`p_{0} = -\frac{1}{a \, b + c \, d + e \, f + g \, h + i \, j + k \, l}`, { width: 9, measure: estimateTexWidth });
  assert.ok(lines.length > 1 && lines[0].startsWith(String.raw`p_{0} = -\left(`), JSON.stringify(lines));
  assert.ok(lines.at(-1).endsWith(String.raw`\right)^{-1}`), JSON.stringify(lines));
  assert.ok(scales.every((scale) => scale === 1));
  // A short one stays a fraction.
  assert.deepEqual(breakTex(String.raw`p_{0} = -\frac{1}{a + b}`, { width: 30, measure: estimateTexWidth }).lines, [String.raw`p_{0} = -\frac{1}{a + b}`]);
});

test('a figure\'s caption names what it shows: curves, equations, outputs, sizes; a name it cannot hold leaves the general words', () => {
  const circuit = divider();
  const caption = (figure) => figureCaption(circuit, { source: 'signal-flow', components: [], ...figure });
  const plot = (data) => caption({ kind: 'plot', labels: [{ plot: data }] });
  const trace = (label, more = {}) => ({ label, points: [], ...more });
  assert.equal(plot({ kind: 'response', traces: [trace('\\frac{V}{U}'), trace('NTF'), trace('old', { background: true }), trace('off', { hidden: true })] }), 'Magnitude of $V/U$ and $NTF$.');
  assert.equal(plot({ kind: 'response', traces: [trace('A_{v}'), trace('A_{v}', { phaseOf: 0 })] }), 'Magnitude and phase of $A_{v}$.');
  assert.equal(plot({ kind: 'response', units: 'dBFS', traces: [trace('V', { name: 'ideal' })] }), 'Spectrum of ideal.');
  assert.equal(plot({ kind: 'response', traces: ['a', 'b', 'c', 'd', 'e'].map((name) => trace(name)) }), 'Frequency response.', 'too many to name');
  assert.equal(plot({ kind: 'step', traces: [trace('D[1]')] }), 'Step response.', 'a bracket ends an embed');
  assert.equal(plot({ kind: 'swing', traces: [trace('x_{1}'), trace('x_{2}'), trace('x_{3}')] }), 'Peak swing of $x_{1}$, $x_{2}$, and $x_{3}$ against the input amplitude.');
  assert.equal(plot({ kind: 'locus', label: '\\frac{V}{U}', parameter: 'a' }), 'Root locus of $V/U$ as $a$ changes.');
  assert.equal(plot({ quantity: 'A_{v}' }), 'Bode plot of $A_{v}$.');
  const math = (source, kind, text) => caption({ kind, source, labels: [{ text }] });
  assert.equal(math('small-signal', 'equations', '\\text{Gain} & A_{v} = -g_m R\n\\text{Poles} & p_{1} = 1\n & p_{2} = 2\n\\text{Where} & R = 1\n\\hline\n\\text{Assumptions} & x = y'), '$A_{v}$ and $p_{1}$ from the small-signal analysis.');
  assert.equal(math('logic', 'table', 'A & B &  & Y\n\\hline\n0 & 0 &  & 1'), 'Truth table of $Y$.');
  run(circuit, 'add nmos M1 --at 800 0', 'size M1 2u/400n', 'partstable');
  const sizes = () => figureCaption(circuit, listFigures(circuit).find((figure) => figure.source === 'sizing'));
  assert.equal(sizes(), 'Transistor sizes.');
  run(circuit, 'value R1 10k');
  assert.equal(sizes(), 'Transistor sizes and component values.');
});

test('a figure goes in written notes after the last one of its kind, else in its section, else under a new heading; the rest stays as written', () => {
  const circuit = divider();
  addBeat(circuit);
  addBeat(circuit);
  const item = (name) => noteFigureEntry(circuit, name);
  const place = (notes, name) => addNoteFigure(circuit, item(name), { notes });
  // After the last figure of its kind, wherever the user put that one.
  const own = '# Amp\n\n## My beats\n\n![[beat 1|Reset.]]\nMore text.\n\n## Operation\n\nWords.';
  const after = place(own, 'beat 2');
  assert.equal(after.text, '# Amp\n\n## My beats\n\n![[beat 1|Reset.]]\n\n![[beat 2|Beat 2.]]\n\nMore text.\n\n## Operation\n\nWords.');
  assert.deepEqual([after.after, after.section, after.text.split('\n')[after.line]], ['beat 1', null, '![[beat 2|Beat 2.]]']);
  // In its section, before a heading inside it. The heading's case is no matter; one in code is none.
  const section = place('```\n## Analysis\n```\n\n## analysis\n\nText.\n\n### Poles\n\nMore.', 'F1');
  assert.equal(section.text, '```\n## Analysis\n```\n\n## analysis\n\nText.\n\n![[F1|$A_v$ from the small-signal analysis.]]\n\n### Poles\n\nMore.');
  // No section: a new heading at the end.
  assert.equal(place('Text.\n', 'F1').text, 'Text.\n\n## Analysis\n\n![[F1|$A_v$ from the small-signal analysis.]]\n');
  assert.equal(place('', 'circuit').text, '## Circuit\n\n![[circuit|The circuit.]]\n');
  assert.equal(item('F9'), null);
});

test('the missing figures are those an outline places and the notes do not show; adding them leaves nothing missing', () => {
  const circuit = divider();
  addBeat(circuit);
  const names = (notes) => missingNoteFigures(circuit, notes).map((entry) => entry.name);
  assert.deepEqual(names(notesOutline(circuit)), []);
  // The whole drawing shows the circuit too; a quoted figure counts; one in a line of text does not.
  assert.deepEqual(names('![[drawing]]\n\n> ![[beat 1]]\n\nSee ![[F1]] here.'), ['F1']);
  const written = '# Amp\n\nMy text.\n\n![[circuit|Mine.]]\n';
  const { text, added } = addMissingNoteFigures(circuit, { notes: written });
  assert.deepEqual(added.map((entry) => entry.name), ['beat 1', 'F1']);
  assert.ok(text.startsWith(written.trimEnd()), 'the text is as written');
  assert.deepEqual(names(text), []);
});

test('notes add and notes outline --missing put figures in the notes, and say what they cannot do', () => {
  const circuit = divider();
  addBeat(circuit);
  run(circuit, 'notes set # Amp');
  const [out] = run(circuit, 'notes add beat 1 --caption "Reset phase."');
  assert.match(out.text, /added beat 1 to the notes, in Operation/);
  assert.equal(circuit.notes, '# Amp\n\n## Operation\n\n![[beat 1|Reset phase.]]\n');
  assert.throws(() => run(circuit, 'notes add beat 1'), /show beat 1 already/);
  assert.throws(() => run(circuit, 'notes add F7'), /no figure "F7": the figures are circuit/);
  assert.throws(() => run(circuit, 'notes add'), /usage: notes add/);
  const [missing] = run(circuit, 'notes outline --missing');
  assert.deepEqual(missing.json.added, ['circuit', 'F1']);
  const [none] = run(circuit, 'notes outline --missing');
  assert.equal(none.mutated, false);
});

test('a line about a part goes after the last such line, else in the Circuit section', () => {
  const placed = placeNoteMention('# Amp\n\n## Circuit\n\nText.\n\n## Analysis\n\nMore.', 'M1');
  assert.equal(placed.text, '# Amp\n\n## Circuit\n\nText.\n\n- @M1: \n\n## Analysis\n\nMore.');
  assert.equal(placed.text.slice(0, placed.caret).split('\n').at(-1), '- @M1: ');
  const next = placeNoteMention(placed.text, 'V_{out}');
  assert.match(next.text, /- @M1: \n- @V_\{out\}: \n\n## Analysis/);
  assert.equal(placeNoteMention('', 'M1').text, '- @M1: \n');
});
