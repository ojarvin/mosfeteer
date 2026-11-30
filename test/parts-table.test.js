import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { GRID } from '../src/core/grid.js';
import { svgString } from '../src/core/render.js';
import { groupPartRows, lengthText, partLabelMode, sortPartRows, valueText, partsTableLayout, partsTableParts, tableParts } from '../src/core/parts-table.js';
import { lengthMeters } from '../src/core/mos-size.js';
import { valueNumber } from '../src/core/part-value.js';

function circuitWith(lines) {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
}

const parts = () => circuitWith([
  'add nmos M1 --at 0 0', 'add nmos M2 --at 400 0', 'add nmos M10 --at 800 0', 'add pmos M3 --at 0 -600',
  'add resistor R1 --at 400 -600', 'add capacitor C1 --at 800 -600', 'add ground G1 --at 0 400',
]);

const tableOf = (circuit) => [...circuit.labels.values()].find((label) => label.table);
const texts = (layout) => layout.items.filter((item) => item.type === 'text').map((item) => item.runs.map((run) => run.text).join(''));

test('the table lists transistors first, then passives and sources, each by name', () => {
  assert.deepEqual(tableParts(parts()).map((c) => c.refdes), ['M1', 'M2', 'M3', 'M10', 'C1', 'R1']);
});

test('lengths read with their unit, a thin space between: 2u is 2 µm, 400n is 400 nm', () => {
  assert.equal(lengthText('2u'), '2\u2009µm');
  assert.equal(lengthText('400n'), '400\u2009nm');
  assert.equal(lengthText('0.18u'), '0.18\u2009µm');
});

test('values read with their unit, the number as typed', () => {
  const read = (value, type) => valueText(value, type).replace(/\u2009/g, ' ');
  assert.equal(read('8p', 'capacitor'), '8 pF');
  assert.equal(read('1.5n', 'capacitor'), '1.5 nF');
  assert.equal(read('10 pF', 'capacitor'), '10 pF', 'a unit typed is kept, not doubled');
  assert.equal(read('1M', 'resistor'), '1 MΩ', 'M is mega, as in the calculator');
  assert.equal(read('1meg', 'resistor'), '1 MΩ');
  assert.equal(read('4.7k', 'resistor'), '4.7 kΩ');
  assert.equal(read('3.3', 'resistor'), '3.3 Ω');
  assert.equal(read('10u', 'inductor'), '10 µH');
  assert.equal(read('R_L', 'resistor'), 'R_L', 'a name, as typed');
});

test('size takes a comma list in one command, and checks every part before changing any', () => {
  const circuit = parts();
  const done = runCommand(circuit, 'size M1,M2,M3 2u/400n x4');
  assert.equal(done.mutated, true);
  assert.deepEqual(done.json.map((entry) => entry.refdes), ['M1', 'M2', 'M3']);
  for (const refdes of ['M1', 'M2', 'M3']) assert.deepEqual(circuit.components.get(refdes).size, { w: '2u', l: '400n', m: 4 });
  assert.throws(() => runCommand(circuit, 'size M10,R1 1u/1u'), /R1 is not a transistor/);
  assert.equal(circuit.components.get('M10').size, null, 'a rejected list changes nothing');
  assert.throws(() => runCommand(circuit, 'size M10 2q/1u'), /bad W/);
});

test('size ... hide keeps the size but draws no label; beside draws it again', () => {
  const circuit = parts();
  runCommand(circuit, 'size M1 2u/400n replace');
  runCommand(circuit, 'size M1 hide');
  assert.deepEqual(circuit.components.get('M1').size, { w: '2u', l: '400n', m: 1, replacesName: true, hidden: true });
  assert.equal(circuit.sizeLabelOf('M1'), null);
  assert.ok(!svgString(circuit).includes('W_{1}'), 'nothing drawn');
  // The name it stood in for comes back while the size is hidden.
  assert.equal(runCommand(circuit, 'size M1').text, 'M1 size 2u/400n (no label)');
  const reloaded = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.equal(reloaded.components.get('M1').size.hidden, true, 'saved');
  assert.equal(reloaded.sizeLabelOf('M1'), null);
  runCommand(circuit, 'size M1 beside');
  assert.ok(circuit.sizeLabelOf('M1'));
  assert.equal(circuit.components.get('M1').size.hidden, undefined);
  assert.throws(() => runCommand(circuit, 'size M2 hide'), /M2 has no size to place/);
});

test('partstable puts a table right of the drawing, sized to what it lists', () => {
  const circuit = parts();
  runCommand(circuit, 'size M1,M2 2u/400n x4');
  runCommand(circuit, 'size M3 10u/1u');
  runCommand(circuit, 'value R1 10k');
  const done = runCommand(circuit, 'partstable');
  assert.equal(done.mutated, true);
  assert.deepEqual(done.json.parts, ['M1', 'M2', 'M3', 'R1'], 'every sized or valued part');
  const table = tableOf(circuit);
  const drawn = circuit.inkBounds(0, { labels: (label) => !label.table });
  const box = table.bbox();
  assert.ok(box.x >= drawn.x + drawn.w + 2 * GRID, 'right of the drawing, clear of it');
  assert.ok(box.y <= drawn.y && box.y > drawn.y - GRID, 'level with its top');
  for (const side of [box.x, box.y, box.w, box.h]) assert.ok(Number.isInteger(side / GRID), 'on the grid');
  const layout = partsTableLayout(circuit, table.table);
  assert.deepEqual(texts(layout), ['W', 'L', 'm', 'M1', '2\u2009µm', '400\u2009nm', '4', 'M2', '2\u2009µm', '400\u2009nm', '4', 'M3', '10\u2009µm', '1\u2009µm', '1', 'Value', 'R1', '10\u2009kΩ']);
  // Names keep their markup: M_{1} draws M with a subscript 1.
  assert.deepEqual(layout.items.find((item) => item.role === 'name').runs, [{ text: 'M' }, { text: '1', sub: true }]);
  assert.match(svgString(circuit), /class="parts-table"/);
});

test('a table follows the sizes: it grows, and its box with it, when a part is sized', () => {
  const circuit = parts();
  runCommand(circuit, 'size M1 2u/400n');
  runCommand(circuit, 'partstable --at 0 2000');
  const table = tableOf(circuit);
  const before = table.bbox();
  assert.deepEqual({ x: before.x, y: before.y }, { x: 0, y: 2000 });
  runCommand(circuit, 'size M2 20u/400n x8');
  const after = table.bbox();
  assert.ok(after.h > before.h, 'a row more');
  assert.ok(after.w > before.w, 'a wider W column and an m column');
  assert.equal(table.resizeBox({ x: 0, y: 2000, w: 4000, h: 4000 }), false, 'never resized by hand');
});

test('a table of chosen parts lists them even unsized, follows renames, and drops deleted parts', () => {
  const circuit = parts();
  runCommand(circuit, 'partstable M2 M1,R1');
  const table = tableOf(circuit);
  assert.deepEqual(partsTableParts(circuit, table.table).map((c) => c.refdes), ['M1', 'M2', 'R1']);
  assert.ok(texts(partsTableLayout(circuit, table.table)).includes('–'), 'a dash for an empty cell');
  runCommand(circuit, 'rename M2 M7');
  assert.deepEqual(table.table.parts, ['M7', 'M1', 'R1']);
  runCommand(circuit, 'rm R1');
  assert.deepEqual(partsTableParts(circuit, table.table).map((c) => c.refdes), ['M1', 'M7']);
  const reloaded = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.deepEqual(tableOf(reloaded).table, { parts: ['M7', 'M1', 'R1'] });
});

test('partstable refuses a part a table cannot show, and an empty design gets a placeholder', () => {
  const circuit = parts();
  assert.throws(() => runCommand(circuit, 'partstable G1'), /G1 is a ground/);
  assert.equal(tableOf(circuit), undefined, 'nothing added');
  const empty = new Circuit();
  runCommand(empty, 'partstable');
  assert.deepEqual(texts(partsTableLayout(empty, tableOf(empty).table)), ['No sized parts']);
});

test('a parts table is set as the math tables are: the math font throughout, names in math italic letters with upright digits, their rule', () => {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'size M1 2u/180n', 'add capacitor CS --at 400 0 --value 250f', 'add capacitor CLS1P --at 400 200 --value C_L', 'partstable --at 800 0']) runCommand(circuit, line);
  circuit.labelOf('CLS1P').text = 'C_{CLS1P}';
  const svg = svgString(circuit);
  const table = svg.slice(svg.indexOf('class="parts-table"'), svg.indexOf('</g>', svg.indexOf('class="parts-table"')));
  assert.ok(!/sans-serif|font-weight="bold"/.test(table), 'no label face in the table');
  const texts = [...table.matchAll(/<text [^>]*>.*?<\/text>/g)].map(([t]) => t);
  assert.ok(texts.every((t) => t.includes('Latin Modern Math')), 'every text in the math font');
  assert.ok(!table.includes('font-style'), 'no slanted face: the font has none');
  assert.ok(texts.some((t) => t.includes('>Value<')), 'headers upright, as \\text is');
  const name = texts.find((t) => t.includes('>𝑀<'));
  assert.ok(name && name.includes('>1</tspan>'), 'M_1 in math italic, its 1 upright');
  assert.ok(texts.some((t) => t.includes('>𝐶<') && t.includes('>𝐶𝐿𝑆1𝑃</tspan>')), 'C_{CLS1P}: every letter math italic, the 1 upright');
  assert.ok(texts.some((t) => t.includes('>𝐶<') && t.includes('>𝐿</tspan>')), 'a symbolic value set as math, C_L');
  assert.ok(texts.some((t) => t.includes('>250\u2009fF<')), 'a number upright');
  // The rule as thick as a math table's \hline: 0.09 em.
  const width = Number(table.match(/<line [^>]*stroke-width="([\d.]+)"/)[1]);
  const fontSize = Number(texts[0].match(/font-size="([\d.]+)"/)[1]);
  assert.ok(Math.abs(width - fontSize * 0.09) < 0.01, `rule ${width} for ${fontSize}`);
});

test('lengths and values read as numbers', () => {
  assert.equal(lengthMeters('400n'), 4e-7);
  assert.equal(lengthMeters('2u'), 2e-6);
  assert.ok(Number.isNaN(lengthMeters('')));
  assert.equal(valueNumber('10k'), 1e4);
  assert.equal(valueNumber('1meg'), 1e6);
  assert.equal(valueNumber('8 pF'), 8e-12);
  assert.ok(Number.isNaN(valueNumber('R_L')));
});

test('the sizing window sorts by a column\'s numbers, empty cells last either way, values one unit at a time', () => {
  const circuit = circuitWith([
    'add nmos M1 --at 0 0', 'add nmos M2 --at 400 0', 'add nmos M10 --at 800 0', 'add pmos M3 --at 0 -600',
    'add resistor R1 --at 400 -600', 'add resistor R2 --at 800 -600', 'add capacitor C1 --at 1200 -600', 'add capacitor C2 --at 1600 -600',
    'size M1 2u/400n', 'size M2 400n/1u x4', 'size M10 10u/180n',
    'value R1 10k', 'value R2 R_L', 'value C1 1p', 'value C2 500f',
  ]);
  const names = (rows) => rows.map((c) => c.refdes);
  const sorted = (key, reverse = false) => names(sortPartRows(circuit, tableParts(circuit), key, { reverse }));
  assert.deepEqual(sorted('w'), ['M2', 'M1', 'M10', 'M3', 'C1', 'C2', 'R1', 'R2'], '400n before 2u; the rest as they were');
  assert.deepEqual(sorted('w', true), ['M10', 'M1', 'M2', 'M3', 'C1', 'C2', 'R1', 'R2']);
  assert.deepEqual(sorted('m', true).slice(0, 3), ['M2', 'M1', 'M10']);
  assert.deepEqual(sorted('name', true), ['R2', 'R1', 'M10', 'M3', 'M2', 'M1', 'C2', 'C1']);
  // F before Ω; within each, by number, a text after the numbers.
  assert.deepEqual(sorted('value').slice(0, 4), ['C2', 'C1', 'R1', 'R2']);
  assert.deepEqual(sorted('value', true).slice(0, 4), ['C1', 'C2', 'R2', 'R1']);
  assert.equal(partLabelMode(circuit.components.get('M1')), 'below');
  assert.equal(partLabelMode(circuit.components.get('M3')), null);
});

test('By type groups the rows by their part type, in a fixed order', () => {
  const circuit = parts();
  const groups = groupPartRows(tableParts(circuit));
  assert.deepEqual(groups.map((group) => [group.title, group.parts.map((c) => c.refdes)]),
    [['NMOS', ['M1', 'M2', 'M10']], ['PMOS', ['M3']], ['Resistors', ['R1']], ['Capacitors', ['C1']]]);
});

test('a point on a table annotation\'s row names the part on it; off its rows, none', async () => {
  const { Circuit } = await import('../src/core/model.js');
  const { runCommand } = await import('../src/core/commands.js');
  const { addPartsTable, partsTableLayout, partsTableRowAt } = await import('../src/core/parts-table.js');
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'size M1 2u/180n', 'add resistor R1 --at 400 0', 'value R1 10k']) runCommand(circuit, line);
  const box = addPartsTable(circuit, { at: { x: 1000, y: 0 } });
  box.syncTableBox();
  const layout = partsTableLayout(circuit, box.table);
  const row = (refdes) => layout.items.find((item) => item.refdes === refdes).y;
  assert.equal(partsTableRowAt(circuit, box, { x: 1100, y: box.anchor.y + row('M1') - 10 }), 'M1');
  assert.equal(partsTableRowAt(circuit, box, { x: 1100, y: box.anchor.y + row('R1') - 10 }), 'R1');
  assert.equal(partsTableRowAt(circuit, box, { x: 1100, y: box.anchor.y + 2 }), null, 'the rule above the heading');
});
