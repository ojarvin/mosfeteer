import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { svgString } from '../src/core/render.js';

test('a circle is a box drawn as the ellipse it holds: saved, loaded, and its caption kept', () => {
  const circuit = new Circuit();
  const circle = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 400, y: 240 }, text: '$\\frac{1}{2}$', shape: 'circle' });
  assert.equal(circle.shape, 'circle');
  const svg = svgString(circuit);
  assert.match(svg, /<ellipse cx="200" cy="120" rx="200" ry="120"/);
  assert.doesNotMatch(svg.match(/data-label-id="[^"]*"[^>]*aria-label="box annotation[^"]*">[\s\S]*?<\/g>/)[0], /<rect/);
  // Its caption is a label as a box's, math and all.
  const caption = [...circuit.labels.values()].find((label) => label.parent === circle.id);
  assert.equal(caption.math, true);
  const loaded = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.equal(loaded.labels.get(circle.id).shape, 'circle');
  // A plain box has no shape, and saves none.
  const box = circuit.addAnnotation('box', { x: 0, y: 400, end: { x: 400, y: 640 } });
  assert.equal(box.shape, null);
  assert.equal('shape' in box.toJSON(), false);
});

test('annotation shape turns a box into a circle and back, its stack gone; box --shape circle circles parts', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const run = (line) => runCommand(circuit, line);
  const out = run('box R1 --text Load --shape circle');
  assert.match(out.text, /^circle /);
  const circle = circuit.labels.get(out.json.id);
  assert.equal(circle.shape, 'circle');
  // It holds what the box would: the box's corners lie inside the ellipse.
  const plain = circuit.labels.get(run('box R1').json.id);
  const [p0, p1] = [plain.anchor, plain.end];
  const [c0, c1] = [circle.anchor, circle.end];
  const inside = ({ x, y }) => (((x - (c0.x + c1.x) / 2) / ((c1.x - c0.x) / 2)) ** 2 + ((y - (c0.y + c1.y) / 2) / ((c1.y - c0.y) / 2)) ** 2) <= 1 + 1e-9;
  assert.ok([p0, p1, { x: p0.x, y: p1.y }, { x: p1.x, y: p0.y }].every(inside));
  // A stacked box made a circle: the stack goes.
  run(`annotation stack ${plain.id} 2`);
  assert.equal(run(`annotation shape ${plain.id} circle`).mutated, true);
  assert.equal(plain.shape, 'circle');
  assert.equal(plain.stack, null);
  assert.equal(run(`annotation shape ${plain.id} circle`).mutated, false);
  assert.throws(() => run(`annotation stack ${plain.id} 2`), /is a circle: only a box stacks/);
  assert.equal(run(`annotation shape ${plain.id} box`).mutated, true);
  assert.equal(plain.shape, null);
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run(`annotation shape ${plain.id} triangle`), /usage: annotation shape/);
  assert.throws(() => run('box R1 --shape triangle'), /--shape is box or circle/);
  const label = circuit.addLabel({ text: 'note', x: 800, y: 800 });
  assert.throws(() => run(`annotation shape ${label.id} circle`), /is not a plain box/);
  circuit.removeLabel(label.id);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('a block\'s caption with $math$ is set as math in its body; plain text stays text', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add block B1 --at 0 0 --value "$\\frac{1}{2}$"');
  runCommand(circuit, 'add block B2 --at 400 0 --value Filter');
  const svg = svgString(circuit);
  assert.match(svg, /<foreignObject x="-80" y="-80" width="160" height="160"[^>]*>.*<mfrac>/);
  assert.doesNotMatch(svg, />\$\\frac/);
  assert.match(svg, />Filter</);
  // The editor's math layer takes it, as it does the math labels.
  const sink = [];
  svgString(circuit, { mathSink: sink });
  assert.equal(sink.filter((part) => /mfrac/.test(part)).length, 1);
});
