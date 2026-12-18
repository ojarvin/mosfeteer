/**
 * The names in the notes that tie them to the design and the workspace:
 * they follow a rename, and code, quotes, and names are read by one rule.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { addBeat, mergeBeats, moveBeat, phaseBeats, removeBeat } from '../src/core/beats.js';
import { runCommand } from '../src/core/commands.js';
import { designIndex } from '../src/core/design-index.js';
import { newFigureId } from '../src/core/figures.js';
import { Circuit, MAX_NOTE_PICTURES } from '../src/core/model.js';
import { noteCodeLines } from '../src/core/notes-code.js';
import { checkNotes } from '../src/core/notes-check.js';
import { renderNotes } from '../src/core/notes-markdown.js';
import { noteSourceOffset } from '../src/core/notes-place.js';
import { notesPrompt } from '../src/core/notes-prompt.js';
import { MAX_NOTES, noteDesignLinks, noteFigures, notePictureIds, notesTableAt, relinkNotes } from '../src/core/notes.js';
import { buildReport, namePicture, noteDesigns } from '../src/core/report.js';
import { tableFigureHtml } from '../src/core/report-tables.js';
import { brokenLinks } from '../src/core/workspace-check.js';

const PNG = 'data:image/png;base64,AAAA';
const beats = (count) => {
  const circuit = new Circuit();
  for (let i = 0; i < count; i++) addBeat(circuit, { name: `B${i + 1}` });
  return circuit;
};

test('a figure of a beat follows the beat when beats are added, moved, merged, or removed', () => {
  const circuit = beats(3);
  circuit.notes = '![[beat 1|One.]]\n\n> ![[Beat 3]]\n\nSee [[#beat 3]] and `[[#beat 3]]`.';
  moveBeat(circuit, 2, 0);
  assert.equal(circuit.notes, '![[beat 2|One.]]\n\n> ![[beat 1]]\n\nSee [[#beat 1]] and `[[#beat 3]]`.');
  addBeat(circuit, { index: 0 });
  assert.match(circuit.notes, /^!\[\[beat 3\|One\.\]\]\n\n> !\[\[beat 2\]\]/);
  mergeBeats(circuit, [1, 2]);
  assert.match(circuit.notes, /^!\[\[beat 2\|One\.\]\]\n\n> !\[\[beat 2\]\]/);
  // The figure of a removed beat does not show the beat that takes its place.
  removeBeat(circuit, 1);
  assert.match(circuit.notes, /^!\[\[removed beat 2\|One\.\]\]/);
  assert.equal(circuit.beats.length, 2);
  assert.ok(checkNotes(circuit).problems.some(({ message }) => message === 'No figure or design has the name removed beat 2.'));
  assert.deepEqual(noteDesigns(circuit), []);
});

test('beats made again from the phases keep the places that the notes name', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add switch_open S1 --at 120 120 --value phi_1');
  runCommand(circuit, 'add switch_open S2 --at 400 120 --value phi_2');
  phaseBeats(circuit);
  circuit.notes = '![[beat 2]]';
  phaseBeats(circuit, { replace: true });
  assert.equal(circuit.notes, '![[beat 2]]');
});

test('the notes follow a new name of a picture on the drawing; a name that a target can get is refused', () => {
  const circuit = new Circuit();
  const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 160, y: 120 }, image: { src: PNG, aspect: 4 / 3, name: 'bench' } });
  circuit.notes = '![[Bench|The bench.]]\n\nSee [[#bench]].';
  namePicture(circuit, box.id, 'setup');
  assert.equal(circuit.notes, '![[setup|The bench.]]\n\nSee [[#setup]].');
  for (const name of ['circuit', 'beat 4', 'Picture 2']) assert.throws(() => namePicture(circuit, box.id, name), /taken/);
  // A new figure does not take the name of a picture.
  namePicture(circuit, box.id, 'F1');
  assert.equal(newFigureId(circuit, 'plot'), 'F2');
});

test('a design renamed: the notes follow outside code, and the drawing keeps its own targets', () => {
  assert.deepEqual(relinkNotes('[[amp]] `[[amp]]`\n\n```\n[[amp]]\n```\n\n![[Amp|Its notes.]]', 'amp', 'ota'),
    { text: '[[ota]] `[[amp]]`\n\n```\n[[amp]]\n```\n\n![[ota|Its notes.]]', count: 2 });
  assert.equal(relinkNotes('[[my  amp]]', 'my amp', 'ota').text, '[[ota]]');
  assert.deepEqual(relinkNotes('![[circuit|The circuit.]] and [[circuit]]', 'circuit', 'ota'), { text: '![[circuit|The circuit.]] and [[ota]]', count: 1 });
});

test('the designs that the notes name are their links and their sections, not their own figures and tables', () => {
  const circuit = new Circuit();
  circuit.notes = '[[amp]] `[[no]]`\n\n![[bias]]\n\n![[F7]]\n\n![[circuit]]\n\nTable: The corners. {#corners}\n| a | b |\n| --- | --- |\n| 1 | 2 |';
  assert.deepEqual(noteDesignLinks(circuit.notes), ['amp']);
  assert.deepEqual(noteDesigns(circuit), ['amp', 'bias']);
  assert.deepEqual(designIndex(circuit).noteLinks, ['amp', 'bias']);
  assert.match(notesPrompt(circuit), /## Linked designs\n\n- amp\n- bias\n\n/);
  // A section of a design that was renamed outside the editor is a broken link.
  const [broken] = brokenLinks([{ id: 1, name: 'top', noteLinks: noteDesigns(circuit) }, { id: 2, name: 'amp' }, { id: 3, name: 'bias2', names: ['bias2', 'bias'] }]);
  assert.deepEqual([broken.link, broken.notes, broken.to], ['bias', true, 'bias2']);
});

test('code is one rule: in a quote, with an indented fence, and for pictures', () => {
  assert.deepEqual(noteCodeLines(['> ```', '> x', 'text', '```', '> ```', '```', 'end']), [true, true, false, true, true, true, false]);
  // The code in a quote is no figure, and the figure after it keeps its number and its name.
  const quoted = '> ```\n> ![[drawing]]\n> ```\n\n![[circuit|The circuit.]]';
  assert.deepEqual(noteFigures(quoted).map(({ name, number }) => [name, number]), [['circuit', 1]]);
  assert.match(renderNotes(quoted), /data-figure="circuit"[^>]*><span class="note-figure-number">Fig\. 1/);
  // An indented fence is text for the renderer, so the table after it is a table.
  const indented = '  ```\n| a | b |\n| --- | --- |';
  assert.match(renderNotes(indented), /<table>/);
  assert.ok(notesTableAt(indented, indented.length));
  assert.deepEqual(notePictureIds('`![a](picture:3)`\n![b](picture:1)'), ['1']);
  const circuit = new Circuit();
  circuit.notes = '![[circuit]]\n\n`[[#F9]]`';
  assert.deepEqual(buildReport(circuit).warnings.filter((warning) => warning.includes('F9')), []);
});

test('math in a text is one rule for the notes and for a table in the report', () => {
  const prices = 'between $5 and $6';
  assert.match(renderNotes(prices), /between \$5 and \$6/);
  assert.match(renderNotes('costs \\$5, and \\@M1'), /costs \$5, and @M1/);
  const table = (cell) => tableFigureHtml(new Circuit(), { label: { tabular: true, text: `| a |\n| --- |\n| ${cell} |` } });
  assert.match(table(prices), /between \$5 and \$6/);
  assert.match(table('gain $g_m$'), /gain <math/);
});

test('a double-click in a cell finds its place past a bar in math', () => {
  const table = '| $|H|$ in dB | b |\n| --- | --- |';
  assert.equal(noteSourceOffset(table, { from: 0, to: 1, cell: { row: 0, column: 0 }, before: 'H in d', after: 'B' }), table.indexOf('dB') + 1);
});

test('a name with a script and no braces shows the whole run as the script', () => {
  assert.match(renderNotes('@V_out'), /V<sub>out<\/sub>/);
});

test('notes longer than a design keeps are refused, not cut', () => {
  const circuit = new Circuit();
  circuit.notes = 'kept';
  assert.throws(() => runCommand(circuit, `notes set ${'x'.repeat(MAX_NOTES + 1)}`), /longer than/);
  assert.equal(circuit.notes, 'kept');
  assert.equal(MAX_NOTE_PICTURES, 64);
});
