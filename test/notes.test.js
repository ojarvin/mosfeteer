import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { loadDocument, relinkDocumentState } from '../src/core/document.js';
import { designIndex, searchDesign } from '../src/core/design-index.js';
import { editNotesTable, findMentions, formatNotesTable, markdownTable, notesTableActions, notesTableAt, mentionToken, noteDesignLinks, normalizeNotes, noteCompletion, notesMarkdown, notesTable, pastedTableRows, relinkNotes, renameMentions, resolveMention } from '../src/core/notes.js';
import { renderNotes } from '../src/core/notes-markdown.js';
import { noteSourceOffset } from '../src/core/notes-place.js';
import { mentionValue, partValues } from '../src/core/mention-values.js';

const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line));

function amp() {
  const circuit = new Circuit();
  run(circuit, 'add nmos M1 --at 0 240', 'add pmos M2 --at 0 0', 'connect M1.d M2.d --name V_{out}');
  return circuit;
}

test('mentions read bare, subscripted, and braced names, but not addresses', () => {
  const found = findMentions('@V_{out} and @X2_stage_opamp, mail a@b.c, @M1. @{tail bias} @V_out^{2}');
  assert.deepEqual(found.map((m) => m.name), ['V_{out}', 'X2_stage_opamp', 'M1', 'tail bias', 'V_out^{2}']);
  assert.equal(mentionToken('M1'), '@M1');
  assert.equal(mentionToken('tail bias'), '@{tail bias}');
});

test('a mention finds a part first, then nets by name through markup', () => {
  const circuit = amp();
  assert.deepEqual(resolveMention(circuit, 'M1'), { kind: 'component', refdes: 'M1', label: 'M_{1}' });
  const net = resolveMention(circuit, 'vout');
  assert.equal(net.kind, 'net');
  assert.equal(net.name, 'V_{out}');
  assert.equal(net.ids.length, 1);
  assert.equal(resolveMention(circuit, 'M9'), null);
});

test('renaming a part rewrites its mentions, not mentions in code or of other parts', () => {
  assert.equal(renameMentions('@M1 sets @M10, `@M1` stays, @M_{1} too', 'M1', 'M7'), '@M7 sets @M10, `@M1` stays, @M7 too');
  assert.equal(renameMentions('```\n@M1\n```\n@M1', 'M1', 'M2'), '```\n@M1\n```\n@M2');
  const circuit = amp();
  circuit.notes = 'Size @M1 for gm; mirror @M2.';
  runCommand(circuit, 'rename M1 Min');
  assert.equal(circuit.notes, 'Size @Min for gm; mirror @M2.');
});

test('renaming a net rewrites its mentions once no other net keeps the name', () => {
  const circuit = amp();
  circuit.notes = 'Swing at @V_{out}.';
  const net = [...circuit.nets.values()].find((candidate) => candidate.name === 'V_{out}');
  circuit.renameNet(net, 'V_{o}');
  assert.equal(circuit.notes, 'Swing at @V_{o}.');

  // Two nets of one name: renaming one alone leaves the mention to the other.
  const twin = new Circuit();
  run(twin, 'add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'connect R1.a R1.b --name X', 'connect R2.a R2.b --name X');
  twin.notes = '@X';
  const [first] = [...twin.nets.values()].filter((candidate) => candidate.name === 'X');
  twin.renameNet(first, 'Y');
  assert.equal(twin.notes, '@X');
  twin.renameNetGroup([...twin.nets.values()].find((candidate) => candidate.name === 'X'), 'Y');
  assert.equal(twin.notes, '@Y');
});

test('notes are saved with the design, normalized, and left out when empty', () => {
  const circuit = amp();
  assert.equal('notes' in circuit.toJSON(), false);
  circuit.notes = normalizeNotes('line one\r\nline two');
  const loaded = loadDocument(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.equal(loaded.notes, 'line one\nline two');
  assert.equal(normalizeNotes('   \n '), '');
  assert.equal(normalizeNotes(42), '');
});

test('design links in notes are listed and follow a renamed design', () => {
  assert.deepEqual(noteDesignLinks('see [[amp]], [[bias]] and [[amp]]'), ['amp', 'bias']);
  assert.deepEqual(relinkNotes('[[amp]] [[AMP]] [[ampx]]', 'amp', 'ota'), { text: '[[ota]] [[ota]] [[ampx]]', count: 2 });
  const state = { ...amp().toJSON(), notes: 'from [[amp]]' };
  assert.equal(relinkDocumentState(state, 'amp', 'ota'), 1);
  assert.equal(state.notes, 'from [[ota]]');
});

test('the Atlas search finds a design by its notes', () => {
  const circuit = amp();
  circuit.notes = 'Chosen for low flicker noise';
  const index = designIndex(circuit);
  assert.ok(searchDesign(index, 'amp', 'flicker'));
  assert.ok(searchDesign(index, 'amp', 'flicker M1'));
  assert.equal(searchDesign(index, 'amp', 'thermal'), null);
});

test('the design index lists the designs the notes link to', () => {
  const circuit = amp();
  assert.equal('noteLinks' in designIndex(circuit), false);
  circuit.notes = 'Biased by [[bias-gen]], see [[bias-gen]] and [[ota]]';
  assert.deepEqual(designIndex(circuit).noteLinks, ['bias-gen', 'ota']);
});

test('rendered notes escape HTML and keep only safe links', () => {
  const html = renderNotes('<img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](https://example.com) **b** *i*');
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(html.includes('<a href="https://example.com" target="_blank" rel="noopener noreferrer">ok</a>'));
  assert.ok(html.includes('<strong>b</strong>') && html.includes('<em>i</em>'));
});

test('rendered notes keep a number on the line of what names it', () => {
  const html = renderNotes('See Fig. 2 and Eq. (3), as shown [^https://a.example].');
  assert.match(html, /Fig\.\u00a02 and Eq\.\u00a0\(3\)/);
  assert.match(html, /shown\u00a0<a href="#ref-1" class="note-cite"/);
  // A sentence's end is left as it is.
  assert.match(renderNotes('It ends. 3 more'), /ends\. 3 more/);
});

test('rendered notes: blocks, math, mentions, and design links', () => {
  const context = { mention: (name) => (name === 'M1' ? { kind: 'component' } : null), design: (name) => name === 'amp' };
  const html = renderNotes([
    '# Bias',
    'Gain $g_m r_o$ from @M1, not @M9; see [[amp]] and [[gone]].',
    '',
    '- [ ] check @M1',
    '- [x] done',
    '',
    '1. one',
    '2. two',
    '',
    '| a | b |',
    '|---|---|',
    '| 1 | 2 |',
    '',
    '```',
    '@M1 <b>',
    '```',
    '$$',
    '\\frac{1}{2}',
    '$$',
    '> quoted',
    '---',
  ].join('\n'), context);
  assert.match(html, /<h3>Bias<\/h3>/);
  assert.match(html, /<math [^>]*display="inline"/);
  assert.match(html, /class="note-mention note-mention-component" data-mention="M1"/);
  assert.match(html, /class="note-mention note-mention-missing" data-mention="M9"/);
  assert.match(html, /class="note-design" data-design="amp"/);
  assert.match(html, /class="note-design broken" data-design="gone"/);
  assert.match(html, /<li class="note-task">/);
  assert.match(html, /<li class="note-task done">/);
  assert.match(html, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(html, /<table><thead><tr><th style="text-align:left">a<\/th><th style="text-align:left">b<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<pre><code>@M1 &lt;b&gt;<\/code><\/pre>/);
  assert.match(html, /<div class="note-display-math"><math [^>]*display="block"/);
  assert.match(html, /<blockquote><p>quoted<\/p><\/blockquote>/);
  assert.match(html, /<hr>/);
});

test('notes command: print, set, append, clear, and a usage error', () => {
  const circuit = amp();
  assert.equal(runCommand(circuit, 'notes').text, '(no notes)');
  const set = runCommand(circuit, 'notes set Bias: $V_{ov} \\neq 0$ -- "keep" @M1');
  assert.equal(set.mutated, true);
  assert.equal(circuit.notes, 'Bias: $V_{ov} \\neq 0$ -- "keep" @M1');
  runCommand(circuit, 'notes append "- second line"');
  assert.equal(circuit.notes, 'Bias: $V_{ov} \\neq 0$ -- "keep" @M1\n- second line');
  assert.equal(runCommand(circuit, 'notes').text, circuit.notes);
  assert.equal(runCommand(circuit, 'notes clear').mutated, true);
  assert.equal(circuit.notes, '');
  assert.throws(() => runCommand(circuit, 'notes bogus'), /usage: notes/);
});

test('the notes as plain Markdown: mentions and design links as their names, code untouched', () => {
  const text = 'Gain from @M1 into @V_{out} and @{tail mirror}; see [[bias-gen]], a@b.c\n`@M2 [[x]]` then @M3\n```\n@M4 [[y]]\n```\n[[z]]';
  assert.equal(notesMarkdown(text), 'Gain from M1 into $V_{out}$ and tail mirror; see bias-gen, a@b.c\n`@M2 [[x]]` then M3\n```\n@M4 [[y]]\n```\nz');
  const circuit = amp();
  assert.equal(runCommand(circuit, 'notes markdown').text, '(no notes)');
  circuit.notes = 'See @V_{out} in [[amp]]';
  const result = runCommand(circuit, 'notes markdown');
  assert.equal(result.text, 'See $V_{out}$ in amp');
  assert.deepEqual(result.json, { markdown: 'See $V_{out}$ in amp' });
  assert.equal(result.mutated, false);
  assert.equal(circuit.notes, 'See @V_{out} in [[amp]]');
});

test('lists nest by indentation, and indented lines continue their item', () => {
  const html = renderNotes(['- bias', '  - tail', '    1. size', '    2. check', '  - [x] mirror', '    ratio 1:4', '- output', '', 'after'].join('\n'));
  assert.equal(html, '<ul><li>bias<ul><li>tail<ol><li>size</li><li>check</li></ol></li><li class="note-task done"><span class="note-check" aria-hidden="true"></span>mirror<br>ratio 1:4</li></ul></li><li>output</li></ul>\n<p>after</p>');
  // A tab counts as two spaces.
  assert.equal(renderNotes('- a\n\t- b'), '<ul><li>a<ul><li>b</li></ul></li></ul>');
});

test('pasted text reads as a table only when every line has the same cells, two or more', () => {
  assert.deepEqual(pastedTableRows('Part\tW\r\nM1\t2u\r\n'), [['Part', 'W'], ['M1', '2u']], 'a spreadsheet range, its last line ending');
  assert.deepEqual(pastedTableRows('x,y\n1,"2,5"\n'), [['x', 'y'], ['1', '2,5']], 'CSV with a quoted comma');
  assert.deepEqual(pastedTableRows('a;b\n1;2'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(pastedTableRows('a\t\tc\n1\t2\t'), [['a', '', 'c'], ['1', '2', '']], 'empty cells kept');
  for (const text of ['one line, with a comma', 'Hello, world.\nNo comma here', 'a,b\n1,2,3', 'a\tb\n\n1\t2', '"a\nb",c\n1,2', 'single\ncolumn']) {
    assert.equal(pastedTableRows(text), null, JSON.stringify(text));
  }
  assert.equal(markdownTable([['Part', 'W'], ['M|1', '2u']]), '| Part | W   |\n| ---- | --- |\n| M\\|1 | 2u  |');
});

test('completion offers designs after [[ and parts and nets after @, best matches first', () => {
  const names = {
    designs: ['amp', 'bias-gen', 'Opamp 2'],
    parts: [{ name: 'M12', type: 'nmos' }, { name: 'M1', type: 'nmos' }, { name: 'VDD', type: 'vdd' }],
    nets: ['V_{out}', 'V_{DD}', 'tail node', 'V_{out}'],
  };
  const at = (text, caret = text.length) => noteCompletion(text, caret, names);
  const shown = (found) => found?.items.map((item) => item.insert);

  // Designs: a match at the start first, then anywhere; [[ alone lists all.
  assert.deepEqual(shown(at('see [[amp')), ['[[amp]]', '[[Opamp 2]]']);
  assert.deepEqual({ ...at('see [[b'), items: undefined }, { kind: 'design', start: 4, end: 7, items: undefined });
  assert.deepEqual(shown(at('see [[')), ['[[amp]]', '[[bias-gen]]', '[[Opamp 2]]']);
  // A link closed after the caret is replaced to its close.
  assert.equal(at('see [[b]] then', 7).end, 9);

  // Mentions: parts and nets compared as mentions are; a net a part's name
  // would win over (V_{DD}, VDD) is not offered; spaces get braces.
  assert.deepEqual(shown(at('gain @M')), ['@M1', '@M12']);
  assert.deepEqual(shown(at('gain @vo')), ['@V_{out}']);
  assert.deepEqual(shown(at('gain @vd')), ['@VDD']);
  assert.deepEqual(shown(at('gain @{tai')), ['@{tail node}']);
  assert.deepEqual(at('gain @M1 x', 7), { kind: 'mention', start: 5, end: 8, items: at('gain @M1 x', 7).items });
  assert.equal(at('gain @').items.length, 5);
  assert.deepEqual(at('gain @M')?.items[0], { name: 'M1', kind: 'part', detail: 'nmos', insert: '@M1' });

  // Nothing: an address, code, no match, or only what is written there.
  assert.equal(at('mail a@b'), null);
  assert.equal(at('`@M`', 3), null);
  assert.equal(at('```\n[[a'), null);
  assert.equal(at('@zz'), null);
  assert.equal(at('[[bias-gen]]', 10), null);
  assert.equal(at('@M12'), null);
});

test('citations are numbered by first use, one number a source, and listed at the end', async () => {
  const { noteCitations } = await import('../src/core/notes.js');
  const text = 'CLS [^https://doi.org/10.1000/xyz123|Gregoire and Moon] and a book [^Razavi, Analog CMOS].\n\nAgain [^HTTPS://doi.org/10.1000/xyz123], [^doi:10.1/x] and `[^not cited]`.';
  assert.deepEqual(noteCitations(text).map((c) => [c.number, c.url, c.title || c.key]), [
    [1, 'https://doi.org/10.1000/xyz123', 'Gregoire and Moon'],
    [2, null, 'Razavi, Analog CMOS'],
    [3, 'https://doi.org/10.1/x', 'doi:10.1/x'],
  ]);
  const html = renderNotes(text);
  assert.equal(html.match(/<a href="#ref-1" class="note-cite"[^>]*>\[1\]<\/a>/g).length, 2);
  assert.match(html, /<code>\[\^not cited\]<\/code>/);
  assert.match(html, /<section class="note-references"><h4>References<\/h4><ol><li id="ref-1">Gregoire and Moon\. <a href="https:\/\/doi\.org\/10\.1000\/xyz123" target="_blank"/);
  assert.match(html, /<li id="ref-2">Razavi, Analog CMOS<\/li>/);
  // A source that is no address, a javascript: one too, is never a link.
  assert.doesNotMatch(renderNotes('[^javascript:alert(1)]'), /href="javascript/);
  assert.doesNotMatch(renderNotes('no citations'), /References/);
  assert.match(notesMarkdown(text), /^CLS \[1\] and a book \[2\]\.\n\nAgain \[1\], \[3\] and `\[\^not cited\]`\.\n\n## References\n\n1\. Gregoire and Moon, https:\/\/doi\.org\/10\.1000\/xyz123\n2\. Razavi, Analog CMOS\n3\. https:\/\/doi\.org\/10\.1/);
});

import { notePictureIds } from '../src/core/notes.js';
import { buildReport, resolveReportTarget } from '../src/core/report.js';

test('a pasted picture is kept in the design beside the notes and placed by ![caption](picture:N)', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const circuit = new Circuit();
  circuit.notes = 'Measured:\n\n![Output spectrum](picture:2)\n\nand ![](picture:7) inline.';
  circuit.pictures = { 2: png, 5: png, 7: 'data:image/svg+xml;base64,PHN2Zz4=' };
  assert.deepEqual(notePictureIds(circuit.notes), ['2', '7']);
  // Saved: only what the notes place, and only raster data.
  const saved = circuit.toJSON();
  assert.deepEqual(Object.keys(saved.pictures), ['2', '7']);
  const loaded = Circuit.fromJSON(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(loaded.pictures, { 2: png });
  // Drawn: on a line of its own a numbered figure, its caption under it;
  // inside a line, the picture itself; missing, the caption struck through.
  const html = renderNotes(loaded.notes, { picture: (id) => loaded.pictures[id] || null, figure: (name) => resolveReportTarget(loaded, name) });
  assert.match(html, /<figure id="fig-1" class="note-picture-figure" data-figure="picture 2"><img class="note-picture" src="data:image\/png;base64,iVBORw0KGgo=" alt="Output spectrum"><figcaption><span class="note-figure-number">Fig. 1<\/span> <span class="note-figure-caption">Output spectrum<\/span><\/figcaption><\/figure>/);
  assert.match(html, /<span class="note-picture-missing"[^>]*>picture 7<\/span>/);
  // Copied as Markdown, the picture travels as its data.
  assert.match(notesMarkdown(loaded.notes, loaded.pictures), /!\[Output spectrum\]\(data:image\/png;base64,iVBORw0KGgo=\)/);
  // A design with no pictures placed saves none.
  circuit.notes = 'no pictures';
  assert.equal(circuit.toJSON().pictures, undefined);
});

test('a picture on a line of its own is numbered with the drawing\'s figures, referred to, and drawn in the report', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const circuit = new Circuit();
  circuit.notes = '# Amp\n\n![[circuit|The stage]]\n\nMeasured in [[#picture 1]]:\n\n![Bench capture](picture:1)\n\nSee [[#circuit]].';
  circuit.pictures = { 1: png };
  const window = renderNotes(circuit.notes, { picture: (id) => circuit.pictures[id], figure: (name) => resolveReportTarget(circuit, name) });
  assert.match(window, /href="#fig-2"[^>]*>Fig\.\u00a02<\/a>:/);
  assert.match(window, /<figure id="fig-2" class="note-picture-figure"/);
  const report = buildReport(circuit, { name: 'amp' });
  assert.match(report.html, /<figure id="fig-2"><img class="note-picture" src="data:image\/png;base64,iVBORw0KGgo=" alt="Bench capture"><figcaption><span class="figure-number">Fig\. 2\.<\/span> Bench capture<\/figcaption><\/figure>/);
  assert.match(report.html, /Measured in <a[^>]*href="#fig-2"[^>]*>Fig\.\u00a02<\/a>/);
  assert.deepEqual(report.warnings, []);
});

test('an author line under the title names who wrote the notes, and the notes show it as a byline', async () => {
  const { noteAuthor, authorNames, sameAuthors } = await import('../src/core/notes.js');
  const { renderNotes: render } = await import('../src/core/notes-markdown.js');
  assert.deepEqual(noteAuthor('# Amp\n\nAuthor: Ada Lovelace\n\nText'), { author: 'Ada Lovelace', line: 2 });
  assert.deepEqual(noteAuthor('\nAuthors:  A, B  \nText'), { author: 'A, B', line: 1 });
  assert.equal(noteAuthor('# Amp\n\nText\n\nAuthor: late'), null, 'only right under the title');
  assert.equal(noteAuthor('Author:'), null);
  assert.deepEqual(authorNames('Ada Lovelace, Alan Turing and Grace Hopper'), ['Ada Lovelace', 'Alan Turing', 'Grace Hopper']);
  assert.deepEqual(authorNames('A, B, and C'), ['A', 'B', 'C']);
  assert.ok(sameAuthors('Ada Lovelace and Alan Turing', 'alan turing, Ada  Lovelace'));
  assert.ok(!sameAuthors('Ada Lovelace', 'Ada Lovelace, Alan Turing'));
  assert.equal(render('# Amp\nAuthor: Ada <b>\n\nText'), '<h3>Amp</h3>\n<p class="note-author">Ada &lt;b&gt;</p>\n<p>Text</p>');
  assert.equal(render('# Amp\nAuthor: Ada\n\nText', { author: 'drop' }), '<h3>Amp</h3>\n<p>Text</p>');
});

test('the notes window\'s Table writes an empty table of the columns and rows picked', () => {
  const table = notesTable(3, 2);
  assert.equal(table, '|     |     |     |\n| --- | --- | --- |\n|     |     |     |');
  assert.match(renderNotes(table), /^<table><thead><tr>(<th style="text-align:left"><\/th>){3}<\/tr><\/thead><tbody><tr>(<td><\/td>){3}<\/tr><\/tbody><\/table>/);
  assert.equal(notesTable(1, 1).split('\n').length, 2, 'a heading row alone');
});

test('a table in the source is read at the caret: its cells, alignment, and the caret\'s row and column; never in code', () => {
  const text = 'Before\n\n| Part | W |\n|:-|--:|\n| M1 | 2u | extra |\n| M\\|2 |\n\nAfter';
  const at = (needle, k = 0) => text.indexOf(needle) + k;
  const table = notesTableAt(text, at('2u'));
  // A row of one cell spans the table.
  assert.deepEqual(table.rows, [['Part', 'W', ''], ['M1', '2u', 'extra'], ['M\\|2']]);
  assert.deepEqual(table.align, ['left', 'right', null]);
  assert.deepEqual([table.row, table.column], [1, 1]);
  assert.equal(text.slice(table.from, table.to), '| Part | W |\n|:-|--:|\n| M1 | 2u | extra |\n| M\\|2 |');
  // The rule is the heading's row; an escaped bar is no cell's edge.
  assert.deepEqual([notesTableAt(text, at('--:')).row, notesTableAt(text, at('--:')).column], [0, 1]);
  assert.equal(notesTableAt(text, at('2 |', 1)).column, 0);
  assert.equal(notesTableAt(text, at('Before')), null);
  assert.equal(notesTableAt('```\n| a | b |\n| - | - |\n```', 4), null);
  assert.equal(notesTableAt('| a | b |\nno rule', 2), null);
});

test('a table is lined up by its alignment, its rule as wide, its colons kept', () => {
  assert.equal(formatNotesTable({ rows: [['Part', 'W', 'L'], ['M1', '2u', '100n']], align: ['left', 'right', 'center'] }),
    '| Part |   W |  L   |\n| :--- | --: | :--: |\n| M1   |  2u | 100n |');
});

test('table edits at the caret\'s cell move, insert, and delete columns and rows, line the table up, and keep the caret in its cell', () => {
  const text = 'x\n\n| a | b | c |\n| - | - | - |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n\ny';
  const caret = text.indexOf('2');
  const edit = (action, at = caret) => editNotesTable(text, at, action);
  const table = (result) => result.text.split('\n').filter((line) => line.startsWith('|')).join('\n');
  const cellAt = (result) => notesTableAt(result.text, result.caret);
  let result = edit('move-column-right');
  assert.equal(table(result), '| a   | c   | b   |\n| --- | --- | --- |\n| 1   | 3   | 2   |\n| 4   | 6   | 5   |');
  assert.equal(result.text.slice(result.caret, result.caret + 1), '2');
  assert.ok(result.text.startsWith('x\n\n|') && result.text.endsWith('|\n\ny'));
  result = edit('move-column-left');
  assert.equal(table(result).split('\n')[2], '| 2   | 1   | 3   |');
  result = edit('delete-column');
  assert.equal(table(result).split('\n')[0], '| a   | c   |');
  assert.deepEqual([cellAt(result).row, cellAt(result).column], [1, 1]);
  result = edit('insert-column-right');
  assert.equal(table(result).split('\n')[2], '| 1   | 2   |     | 3   |');
  assert.deepEqual([cellAt(result).row, cellAt(result).column], [1, 2]);
  result = edit('insert-row-above');
  assert.equal(table(result).split('\n').length, 5);
  assert.deepEqual([cellAt(result).row, cellAt(result).column], [1, 1]);
  result = edit('move-row-down');
  assert.equal(table(result).split('\n')[3], '| 1   | 2   | 3   |');
  result = edit('delete-row');
  assert.equal(table(result), '| a   | b   | c   |\n| --- | --- | --- |\n| 4   | 5   | 6   |');
  result = edit('align-right');
  assert.equal(table(result).split('\n')[1], '| --- | --: | --- |');
  assert.equal(table(edit('format')), '| a   | b   | c   |\n| --- | --- | --- |\n| 1   | 2   | 3   |\n| 4   | 5   | 6   |');
  // What does not apply there is refused: the heading row stays, the last column too.
  const heading = text.indexOf('b');
  assert.equal(notesTableActions(notesTableAt(text, heading))['delete-row'], false);
  assert.equal(edit('delete-row', heading), null);
  assert.equal(edit('move-row-up'), null);
  assert.equal(editNotesTable('| a |\n| - |', 2, 'delete-column'), null);
  assert.equal(edit('format', 0), null);
});

test('a table cell keeps an escaped bar, and a column its alignment', () => {
  const html = renderNotes('| Part | W |\n| :-: | --: |\n| M\\|1 | 2u |');
  assert.match(html, /<th style="text-align:center">Part<\/th><th style="text-align:right">W<\/th>/);
  assert.match(html, /<td style="text-align:center">M\|1<\/td>/);
});

test('[[# offers a named table of the notes to refer to; ![[ does not, as it is no figure to place', () => {
  const figures = [{ name: 'F1', detail: 'equations' }, { name: 'corners', detail: 'table: Gain at the corners.', reference: true }];
  assert.deepEqual(noteCompletion('see [[#cor', 10, { figures }).items.map((item) => item.insert), ['[[#corners]]']);
  assert.equal(noteCompletion('![[cor', 6, { figures }), null);
});

test('a place in the shown notes is found again in the source: the same word of the block, past the markup', () => {
  const notes = '# Bias\n\nThe **gain** of @{M 1} is $g_m$ [gain](https://x.org/gain) high.\n\n| a | b |\n| --- | --- |\n| 1 | 1 |';
  const html = renderNotes(notes, { sourceLines: true });
  assert.match(html, /<h3 data-lines="0-0">Bias/);
  assert.match(html, /<p data-lines="2-2">/);
  assert.match(html, /<table data-lines="4-6">/);
  assert.doesNotMatch(renderNotes(notes), /data-lines/, 'only when asked');
  // Nested and quoted blocks name their own lines.
  assert.match(renderNotes('a\n\n> q\n>\n> - x\n>   more', { sourceLines: true }), /<blockquote data-lines="2-5"><p data-lines="2-2">q<\/p>\n<ul><li data-lines="4-5">/);
  // The numbered headings of notes with a [TOC] too.
  assert.match(renderNotes('# T\n\n[TOC]\n\n## A', { sourceLines: true }), /<h4 data-lines="4-4" id="sec-1">/);
  const place = (before, after) => noteSourceOffset(notes, { from: 2, to: 2, before, after });
  assert.equal(place('The ga', 'in of @M 1 is gm gain high.'), notes.indexOf('gain') + 2);
  assert.equal(place('The gain of @M 1 is gm gai', 'n high.'), notes.indexOf('[gain]') + 4);
  assert.equal(place('The gain of @M 1 is gm gain high.', ''), notes.indexOf('high') + 4);
  // The second cell of two that read the same.
  const cell = noteSourceOffset(notes, { from: 4, to: 6, before: '', after: '1', cell: { row: 1, column: 1 } });
  assert.equal(notes.slice(cell), '1 |');
});

test('@M1.W shows the size of a part as it is now, in the notes, the report, and the copied Markdown; a rename keeps it', () => {
  const circuit = amp();
  run(circuit, 'size M1 2u/400n x4', 'add resistor R1 --at 400 0', 'value R1 10k', 'add resistor R2 --at 800 0', 'value R2 R_L');
  const render = (text) => renderNotes(text, { mention: (name) => resolveMention(circuit, name), value: (name, field) => mentionValue(circuit, name, field) });
  const shown = (text) => render(text).match(/<a [^>]*note-value[^>]*>(.*?)<\/a>/)?.[1];
  assert.equal(shown('@M1.W'), '2\u2009µm');
  assert.equal(shown('Use @M1.l.'), '400\u2009nm');
  assert.equal(shown('@M1.m'), '4');
  assert.match(shown('@M1.size'), /<mfrac>/);
  assert.equal(shown('@R1.value'), '10\u2009kΩ');
  assert.match(shown('@R2.value'), /<math/);
  run(circuit, 'size M1 3u/400n');
  assert.equal(shown('@M1.W'), '3\u2009µm');
  // No size yet, or a field the part cannot have: struck, with the reason.
  assert.match(render('@M2.W'), /note-mention-missing"[^>]*title="M2 has no size">M2\.W</);
  assert.match(render('@R1.W'), /title="R1 has no W"/);
  // A net, the end of a sentence, and a longer word are ordinary text after a mention.
  for (const text of ['@V_{out}.W', 'See @M1. When', '@M1.Wide', '@M1.W2']) assert.equal(shown(text), undefined, text);
  circuit.notes = '@M1.W and @M2.W';
  assert.equal(run(circuit, 'notes markdown')[0].text, '3\u2009µm and M2.W');
  const report = buildReport(circuit);
  assert.match(report.html, /3\u2009µm and <span class="missing-value">M2\.W<\/span>/);
  assert.ok(report.warnings.includes('@M2.W: M2 has no size'));
  run(circuit, 'rename M1 Min');
  assert.equal(circuit.notes, '@Min.W and @M2.W');
});

test('a letter after the dot of a mention offers the values of the part; the dot alone does not, as it can end a sentence', () => {
  const circuit = amp();
  run(circuit, 'size M1 2u/400n');
  const names = { parts: [...circuit.components.values()].map((c) => ({ name: c.refdes, type: c.type, values: partValues(c) })) };
  const offered = (text) => noteCompletion(text, text.length, names);
  assert.equal(offered('See @M1.'), null);
  assert.deepEqual(offered('See @M1.w').items.map(({ insert, detail }) => [insert, detail]), [['@M1.W', '2\u2009µm']]);
  const size = offered('See @M1.s');
  assert.equal('See @M1.s'.slice(size.start, size.end), '@M1.s');
  assert.equal(size.items[0].insert, '@M1.size');
  assert.equal(offered('See @M2.w'), null, 'no size to show');
});
