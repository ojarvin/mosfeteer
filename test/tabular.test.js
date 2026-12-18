import test from 'node:test';
import assert from 'node:assert/strict';
import { editNotesTable, formatTabular, parseTabular, tableHtml, texTableMarkdown } from '../src/core/tabular.js';
import { renderNotes } from '../src/core/notes-markdown.js';

test('a math table is written as a Markdown table: heading over its rule, text as text, math in $...$, a later rule a rule line, a line alone a spanning row', () => {
  const tex = String.raw`\text{Switches} & \text{RMS}
\hline
\text{S1} & \text{140 µV}
\hline
\text{Total} & 2.5
\text{At } T = 85 \text{°C}`;
  assert.equal(texTableMarkdown(tex, 'lr'), [
    '| Switches |    RMS |',
    '| :------- | -----: |',
    '| S1       | 140 µV |',
    '| -------- | ------ |',
    '| Total    |    2.5 |',
    '| $\\text{At } T = 85 \\text{°C}$ |',
  ].join('\n'));
  // Without a rule, the heading is empty; a bar in a cell is escaped.
  const escaped = texTableMarkdown('a \\| b & c', 'll');
  assert.equal(escaped, '|           |     |\n| :-------- | :-- |\n| $a \\\\| b$ | $c$ |');
  assert.deepEqual(parseTabular(escaped).rows[1], ['$a \\\\| b$', '$c$']);
});

test('a table\'s rule line and spanning row survive lining up and column edits', () => {
  const text = '| a | b |\n|---|---|\n| 1 | 2 |\n|---|---|\n| note across |';
  assert.equal(formatTabular(text), '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| --- | --- |\n| note across |');
  const moved = editNotesTable(text, text.indexOf('1'), 'move-column-right');
  assert.equal(moved.text, '| b   | a   |\n| --- | --- |\n| 2   | 1   |\n| --- | --- |\n| note across |');
  const inserted = editNotesTable(text, text.indexOf('2'), 'insert-column-right');
  assert.equal(inserted.text.split('\n')[3], '| --- | --- | --- |');
  assert.equal(inserted.text.split('\n')[4], '| note across |');
  // A spanning row has no column to move.
  assert.equal(editNotesTable(text, text.indexOf('note'), 'move-column-right'), null);
  assert.ok(editNotesTable(text, text.indexOf('note'), 'move-row-up'));
});

test('a table is one HTML table wherever it is drawn: aligned cells, a rule line a rule above the next row, a spanning row across', () => {
  const table = parseTabular('| a | b |\n| :-: | --: |\n| 1 | 2 |\n| --- | --- |\n| across |');
  assert.equal(tableHtml(table, { cell: (text) => text, ruleClass: 'rule-above' }),
    '<table><thead><tr><th style="text-align:center">a</th><th style="text-align:right">b</th></tr></thead><tbody><tr><td style="text-align:center">1</td><td style="text-align:right">2</td></tr><tr class="rule-above"><td colspan="2">across</td></tr></tbody></table>');
  assert.equal(parseTabular('no table'), null);
  assert.match(renderNotes('| a | b |\n|---|---|\n| 1 | 2 |\n|---|---|\n| across |'), /<tr class="rule-above"><td colspan="2">across<\/td><\/tr>/);
});

test('a table on the drawing loads as a table: its text as written, never read as TeX', async () => {
  const { Circuit } = await import('../src/core/model.js');
  const { loadDocument } = await import('../src/core/document.js');
  const { addTable } = await import('../src/core/math-figure.js');
  const circuit = new Circuit();
  const label = addTable(circuit, { text: '| a || b | c |\n| --- | --- |\n| 1 | 2 |' });
  const loaded = loadDocument(JSON.parse(JSON.stringify(circuit.toJSON()))).labels.get(label.id);
  assert.equal(loaded.tabular, true);
  assert.equal(loaded.text, label.text);
  assert.doesNotMatch(loaded.text, /\\/, "no || read as TeX's \\|\\|");
});

test('a table cell\'s math keeps the math font: one style, display-size fractions in it', async () => {
  const { Circuit } = await import('../src/core/model.js');
  const { addTable } = await import('../src/core/math-figure.js');
  const { svgString } = await import('../src/core/render.js');
  const circuit = new Circuit();
  addTable(circuit, { text: '| Coefficient | Value |\n| --- | --: |\n| $a_1$ | 14/16 |' });
  const math = svgString(circuit).match(/<td[^>]*><math [^>]*>/)[0];
  assert.equal((math.match(/ style="/g) || []).length, 2, 'the cell\'s and the math\'s own');
  assert.match(math, /<math [^>]*style="math-style:normal;font-family:'Latin Modern Math'/);
});

test('a drawn table\'s cell is found in its text: rows with cells counted, rule lines skipped', async () => {
  const { tableCellCaret } = await import('../src/core/tabular.js');
  const text = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| --- | --- |\n| 3 | 4 |';
  const cellAt = (row, column) => { const caret = tableCellCaret(text, row, column); return text.slice(caret, caret + 2).trim(); };
  assert.deepEqual([cellAt(0, 0), cellAt(0, 1), cellAt(1, 1), cellAt(2, 0), cellAt(2, 1)], ['a', 'b', '2', '3', '4']);
  // Up past the rule line over it.
  assert.deepEqual(editNotesTable(text, tableCellCaret(text, 2, 0), 'move-row-up').text.split('\n').slice(2), ['| 1   | 2   |', '| 3   | 4   |', '| --- | --- |']);
  assert.equal(tableCellCaret(text, 5, 0), null);
});

test('pasted text as a table for the drawing: cells, or a Markdown table with its alignment; pasted in a table, they are its rows', async () => {
  const { pastedTable } = await import('../src/core/notes.js');
  const { formatNotesTable } = await import('../src/core/tabular.js');
  const { notesTable, pasteTableCells } = await import('../src/core/notes.js');
  assert.equal(formatNotesTable(pastedTable('W\tL\n2u\t400n')), '| W   | L    |\n| --- | ---- |\n| 2u  | 400n |');
  const markdown = '| a   |   b |\n| --- | --: |\n| 1   |   2 |';
  assert.equal(formatNotesTable(pastedTable(markdown)), markdown);
  assert.equal(pastedTable('one line, of text'), null);
  assert.equal(pastedTable('Some text.\nMore text.'), null);
  const more = pasteTableCells(`Text.\n\n${markdown}\n`, 10, 10, '3,4,5\n6,7,8');
  assert.deepEqual([more.from, more.to], [7, 7 + markdown.length]);
  assert.equal(more.block, '| a   |   b |     |\n| --- | --: | --- |\n| 3   |   4 | 5   |\n| 6   |   7 | 8   |\n| 1   |   2 |     |');
  // All of it selected, or a table of empty cells: the cells are the table.
  assert.equal(pasteTableCells(markdown, 0, markdown.length, '3,4\n6,7').block, '| 3   | 4   |\n| --- | --- |\n| 6   | 7   |');
  assert.equal(pasteTableCells(notesTable(3, 3), 2, 2, '3,4\n6,7').block, '| 3   | 4   |\n| --- | --- |\n| 6   | 7   |');
  assert.equal(pasteTableCells('no table', 3, 3, '3,4\n6,7'), null);
  assert.equal(pasteTableCells(markdown, 2, 2, 'some text'), null);
});
