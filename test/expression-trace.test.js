import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { calculate } from '../src/core/calculator.js';
import { expressionPoints } from '../src/core/expression-trace.js';
import { plotFigure } from '../src/core/plot-figure.js';
import { GUIDES, guideRuns } from '../src/web/guides.js';

test('the waveforms repeat as sin does: square, triangle, sawtooth; step and ramp from zero', () => {
  const at = (line) => calculate(line).value;
  assert.equal(at('square(pi/2)'), 1);
  assert.equal(at('square(3pi/2)'), -1);
  assert.ok(Math.abs(at('tri(pi/2)') - 1) < 1e-12 && Math.abs(at('tri(pi)')) < 1e-12);
  assert.ok(Math.abs(at('saw(pi/2)') - 0.5) < 1e-12);
  assert.deepEqual([at('step(-1)'), at('step(0)'), at('ramp(-2)'), at('ramp(3)')], [0, 1, 0, 3]);
});

test('an expression gives points over its range, or only at its samples, and says what is wrong', () => {
  assert.equal(expressionPoints({ text: 'sin(2pi x)', from: 0, to: 1, points: 11 }).length, 11);
  const samples = expressionPoints({ text: 'sin(2pi t)', from: 0, to: 1, every: 0.25 });
  assert.deepEqual(samples.map(([x, y]) => [x, Math.round(y) + 0]), [[0, 0], [0.25, 1], [0.5, 0], [0.75, -1], [1, 0]]);
  assert.throws(() => expressionPoints({ text: 'sin(2pi y)', from: 0, to: 1 }), /"y" has no value: write it in x \(or t\)/);
  assert.throws(() => expressionPoints({ text: 'sin(x)', from: 1, to: 0 }), /from under to/);
  assert.throws(() => expressionPoints({ text: '1/0', from: 0, to: 1 }), /gives no two numbers/);
});

test('plotexpr plots an expression, samples it into a plot as stems or stairs, and refuses what it cannot', () => {
  const circuit = new Circuit();
  const run = (line) => runCommand(circuit, line);
  const out = run('annotation plotexpr "sin(2pi x)" --range 0 2 --label input');
  assert.equal(out.mutated, true);
  const box = circuit.labels.get(out.json.id);
  assert.equal(box.plot.traces[0].points.length, 400);
  assert.deepEqual(box.plot.traces[0].expr, { text: 'sin(2pi x)', from: 0, to: 2, points: 400 });
  run(`annotation plotexpr "sin(2pi x)" --every 0.125 --label samples --into ${box.id}`);
  run(`annotation plotexpr "sin(2pi x)" --every 0.125 --draw stairs --label held --into ${box.id}`);
  assert.deepEqual(box.plot.traces.map((t) => [t.label, t.draw, t.points.length]), [['input', undefined, 400], ['samples', 'stems', 17], ['held', 'stairs', 17]]);
  assert.deepEqual(circuit.plotLegend(box).map((l) => l.text), ['input', 'samples', 'held']);
  // Stems are a line from zero and a dot each.
  const figure = plotFigure(box.plot, { width: 800, height: 480, fontSize: 30 });
  assert.equal(figure.items.filter((item) => item.type === 'dot' && item.trace === 1).length, 17);
  run(`annotation plottrace ${box.id} 2 --draw line`);
  assert.equal(box.plot.traces[1].draw, undefined);
  // Saved and loaded, the expression stays with its trace.
  assert.deepEqual(Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON()))).labels.get(box.id).plot, box.plot);
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run('annotation plotexpr "sin(2pi y)"'), /write it in x/);
  assert.throws(() => run('annotation plotexpr "x" --every 0'), /a sample period above zero/);
  assert.throws(() => run('annotation plotexpr "x" --draw dots'), /drawn as line, stairs, stems/);
  assert.throws(() => run(`annotation plottrace ${box.id} 1 --draw dots`), /drawn as line, stairs, stems/);
  assert.throws(() => run('annotation plotexpr'), /usage: annotation plotexpr/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('the waveform guide\'s expressions draw', () => {
  const guide = GUIDES.find((g) => g.id === 'waveform-plot');
  const typed = [guide.intro, ...guide.steps, ...guide.sections.flatMap((s) => s.items)].flatMap(guideRuns).filter((run) => run.kind === 'typed' && /[(x]/.test(run.text) && /\(/.test(run.text));
  assert.ok(typed.length >= 4);
  for (const { text } of typed) assert.ok(expressionPoints({ text, from: 0, to: 2 }).length > 1, text);
});
