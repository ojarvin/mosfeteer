import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { listFigures } from '../src/core/figures.js';
import { readAnalysisFormState } from '../src/core/analysis/options.js';

function build(lines) {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
}

/** A common-source stage with a resistor load. */
function commonSource() {
  return build([
    'add nmos M1 --at 0 0', 'add resistor RD --at 0 -200 --rot 90', 'add supply VDD --at 0 -320', 'add ground GND --at 0 160',
    'add input VIN --at -280 0', 'add output VOUT --at 240 -80',
    'connect VIN.p M1.g', 'connect M1.s GND.gnd', 'connect RD.a VDD.p', 'connect RD.b M1.d VOUT.p',
  ]);
}

const figures = (circuit) => listFigures(circuit).map((figure) => `${figure.kind}:${figure.source}`);
const table = (circuit, source) => [...circuit.labels.values()].find((label) => label.figure?.source === source && label.math);

test('analyze equations: every row the window derives, from its defaults', () => {
  const circuit = commonSource();
  const done = runCommand(circuit, 'analyze equations VOUT --input VIN');
  assert.equal(done.mutated, false);
  assert.match(done.text, /^DC voltage gain: A_v\(0\) = -g_\{m1\}/m);
  assert.match(done.text, /^DC output impedance: /m);
  assert.deepEqual(figures(circuit), []);
  // Noise rows on request; an unknown kind or option is refused.
  assert.match(runCommand(circuit, 'analyze equations VOUT --input VIN --noise thermal').text, /^Input-referred thermal noise: S_\{v,in,th\}/m);
  assert.throws(() => runCommand(circuit, 'analyze equations VOUT --input VIN --noise shot'), /--noise takes thermal, flicker, output/);
  assert.throws(() => runCommand(circuit, 'analyze equations VOUT --input VIN --set wobble=on'), /--set takes OPTION=on\|off/);
  assert.throws(() => runCommand(circuit, 'analyze equations VOUT'), /usage: analyze equations/);
});

test('analyze equations --annotate writes the table once, in place again, and keeps the form for the window', () => {
  const circuit = commonSource();
  const first = runCommand(circuit, 'analyze equations VOUT --input VIN --noise thermal --annotate --exclude Ports');
  assert.equal(first.mutated, true);
  assert.match(first.text, /annotated the small-signal equations table \(T\d+\)/);
  const label = table(circuit, 'small-signal');
  assert.match(label.text, /\\text\{DC voltage gain\} & A_\{v\}\(0\) = -g_\{m1\}/);
  assert.match(label.text, /\\text\{Input-referred thermal noise\}/);
  assert.doesNotMatch(label.text, /\\text\{Ports\}/);
  assert.match(label.text, /\\hline\n\\text\{Assumptions\} & g_\{m\}r_\{o\} \\gg 1,\\; g_\{mb\} = 0$/);
  // The form, as the window reads it: net ids, the options, the rows left out.
  const form = readAnalysisFormState(circuit.windows.analysis);
  assert.equal(form.input, circuit.netOfTerminal('VIN.p').id);
  assert.equal(form.output, circuit.netOfTerminal('VOUT.p').id);
  assert.equal(form.options.noiseThermal, true);
  assert.deepEqual(form.annotationExcluded, ['Ports']);
  // What the table was taken under is no window option.
  assert.equal('conditions' in circuit.windows.analysis.options, false);
  // Again: the same figure rewritten, never a second.
  const again = runCommand(circuit, 'analyze equations VOUT --input VIN --annotate');
  assert.match(again.text, /updated the small-signal equations table/);
  assert.deepEqual(figures(circuit), ['equations:small-signal']);
  assert.match(table(circuit, 'small-signal').text, /\\text\{Ports\}/);
});

test('analyze logic --annotate writes the truth table and the equations', () => {
  const circuit = build([
    'add input A --at -400 -40', 'add input B --at -400 40', 'add xor2_gate U1 --at 0 -200', 'add and2_gate U2 --at 0 200',
    'add output S --at 400 -200', 'add output C --at 400 200',
    'connect A.p U1.a', 'connect B.p U1.b', 'connect A.p U2.a', 'connect B.p U2.b', 'connect U1.y S.p', 'connect U2.y C.p',
  ]);
  assert.equal(runCommand(circuit, 'analyze logic').mutated, false);
  const done = runCommand(circuit, 'analyze logic --annotate');
  assert.equal(done.mutated, true);
  assert.deepEqual(figures(circuit).sort(), ['equations:logic', 'table:logic']);
  // A Markdown table, its names math, its bits as they are.
  assert.equal(table(circuit, 'logic').text, [
    '| $A$ | $B$ |     | $C$ | $S$ |',
    '| :-: | :-: | :-: | :-: | :-: |',
    '|  0  |  0  |     |  0  |  0  |',
    '|  0  |  1  |     |  0  |  1  |',
    '|  1  |  0  |     |  0  |  1  |',
    '|  1  |  1  |     |  1  |  0  |',
  ].join('\n'));
  assert.equal(table(circuit, 'logic').tabular, true);
  assert.throws(() => runCommand(circuit, 'analyze logic extra'), /usage: analyze logic/);
});

test('synthesize logic --annotate draws the gates and writes the truth table and the equations', () => {
  const circuit = new Circuit();
  const done = runCommand(circuit, 'synthesize logic A B Y=0110 --annotate');
  assert.equal(done.mutated, true);
  assert.deepEqual(figures(circuit).sort(), ['equations:synthesis', 'table:synthesis']);
  assert.throws(() => runCommand(new Circuit(), 'synthesize logic A B Y=0110 --print --annotate'), /--print draws nothing/);
});

test('analyze signal-flow --annotate writes the equation table', () => {
  const circuit = build([
    'add input U --at -720 0', 'add signal_sum SUM1 --at -400 0', 'add tf_z H1 --at 0 0 --value "tf([0 1], [1 -1])"',
    'add output V --at 400 0', 'connect U.p SUM1.w', 'connect SUM1.e H1.in', 'connect H1.out V.p', 'connect V.p SUM1.s',
  ]);
  circuit.setSignalInputNegative('SUM1', 's', true);
  const done = runCommand(circuit, 'analyze signal-flow --output V --input U --annotate');
  assert.equal(done.mutated, true);
  assert.equal(table(circuit, 'signal-flow').text, '\\frac{V}{U} = z^{-1}');
});

test('analyze switched-cap: H(z) read at a phase, the kT/C noise on request, the table on --annotate', () => {
  const p1 = '"$\\varphi_1$"';
  const p2 = '"$\\varphi_2$"';
  const circuit = build([
    'add input VIN --at -1400 0', 'add output VOUT --at 600 0',
    `add switch_open S1 --at -1200 0 --value ${p1}`, 'add capacitor CS --at -800 0',
    `add switch_open S2 --at -1000 400 --value ${p2}`, `add switch_open S3 --at -600 400 --value ${p1}`,
    `add switch_open S4 --at -400 0 --value ${p2}`, 'add opamp U1 --at 0 0', 'add capacitor CF --at 0 -400',
    'add ground G1 --at -1000 800', 'add ground G2 --at -600 800', 'add ground G3 --at -400 400',
    'connect VIN.p S1.a', 'connect S1.b CS.a', 'connect CS.a S2.a', 'connect S2.b G1.gnd',
    'connect CS.b S3.a', 'connect S3.b G2.gnd', 'connect CS.b S4.a', 'connect S4.b U1.im',
    'connect U1.ip G3.gnd', 'connect CF.a U1.im', 'connect CF.b U1.o', 'connect U1.o VOUT.p',
    'timing 1=10 2=01',
  ]);
  const done = runCommand(circuit, 'analyze switched-cap --input VIN --output VOUT --noise ktc');
  assert.equal(done.mutated, false);
  assert.match(done.text, /\\frac\{C_\{S\}\}\{C_\{F\}\}/);
  assert.match(done.text, /^kT\/C noise: /m);
  const annotated = runCommand(circuit, 'analyze switched-cap --input VIN --output VOUT --annotate');
  assert.equal(annotated.mutated, true);
  assert.match(table(circuit, 'switched-cap').text, /^\\text\{Transfer function\} & /);
  assert.throws(() => runCommand(circuit, 'analyze switched-cap --input VIN --output VOUT --sampling often'), /--sampling is period or slot/);
});

test('notes append keeps an empty line and the indentation; notes load takes a file sent with the command', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'notes set # Title');
  runCommand(circuit, 'notes append');
  runCommand(circuit, 'notes append - item');
  runCommand(circuit, 'notes append   - nested');
  runCommand(circuit, 'notes append ""');
  runCommand(circuit, 'notes append after');
  assert.equal(circuit.notes, '# Title\n\n- item\n  - nested\n\nafter');
  const io = { readDataFile: (file) => { assert.equal(file, 'notes.md'); return '# From a file\n\nText.\n'; } };
  const loaded = runCommand(circuit, 'notes load notes.md', io);
  assert.equal(loaded.mutated, true);
  assert.equal(circuit.notes, '# From a file\n\nText.\n');
  assert.throws(() => runCommand(circuit, 'notes load notes.md'), /notes load reads a file/);
  assert.throws(() => runCommand(circuit, 'notes load'), /usage: notes load FILE/);
});

test('analyze bode: the gain\'s corners at the Values; --annotate puts the magnitude over the phase on the drawing, in place again', () => {
  const circuit = commonSource();
  runCommand(circuit, 'add capacitor CL --at 240 80 --rot 90');
  runCommand(circuit, 'connect CL.a VOUT.p');
  runCommand(circuit, 'connect CL.b GND.gnd');
  const printed = runCommand(circuit, 'analyze bode VOUT --input VIN');
  assert.equal(printed.mutated, false);
  assert.match(printed.text, /^Voltage gain: \\frac\{VOUT\}\{VIN\}/);
  assert.match(printed.text, /pole at ω = /);
  assert.deepEqual(figures(circuit), []);
  const annotated = runCommand(circuit, 'analyze bode VOUT --input VIN --annotate');
  assert.match(annotated.text, /annotated the Bode plot/);
  assert.deepEqual(figures(circuit), ['plot:small-signal']);
  // One plot: the magnitude over its phase, a shared frequency axis; one legend entry.
  const [bode] = [...circuit.labels.values()].filter((label) => label.plot);
  assert.deepEqual(bode.plot.traces.map((trace) => trace.phaseOf), [undefined, 0]);
  assert.deepEqual(bode.plot.panes, [{ row: 0, col: 0 }, { row: 1, col: 0, traces: [1] }]);
  assert.deepEqual(bode.plot.share, { x: true });
  assert.equal(circuit.plotLegend(bode).length, 1);
  // Again: the same plot rewritten, none added; one quantity alone.
  assert.match(runCommand(circuit, 'analyze bode VOUT --input VIN --magnitude --annotate').text, /updated the magnitude plot/);
  assert.equal(figures(circuit).length, 1);
  assert.equal(bode.plot.panes, undefined);
  assert.match(runCommand(circuit, 'analyze bode VOUT --input VIN --phase --annotate').text, /annotated the phase plot/);
  assert.equal(figures(circuit).length, 2);
  assert.throws(() => runCommand(circuit, 'analyze bode VOUT --input VIN --quantity gain'), /--quantity is one of/);
  assert.throws(() => runCommand(circuit, 'analyze bode VOUT --input VIN --quantity loop'), /needs --loop AT/);
  // Values in the plot's units, kept as the sliders keep them.
  const valued = runCommand(circuit, 'analyze bode VOUT --input VIN --values gm1=2,CL=4');
  assert.match(valued.text, /^set 2 values/);
  assert.equal(valued.mutated, true);
  assert.equal(circuit.analysisValues.bode.multipliers.gm1, 2);
  assert.throws(() => runCommand(circuit, 'analyze bode VOUT --input VIN --values gm9=1'), /no parameter "gm9"; the parameters are/);
  assert.throws(() => runCommand(circuit, 'analyze bode VOUT --input VIN --values gm1=-1'), /each value positive/);
  // What a unit stands for: the corners and the plot in hertz.
  const hz = runCommand(circuit, 'analyze bode VOUT --input VIN --unit-g 100u --unit-c 1p --magnitude --annotate');
  assert.match(hz.text, /g = 100uS, C = 1pF/);
  assert.match(hz.text, /pole at f = [\d.]+[kMG]?Hz/);
  const magnitude = [...circuit.labels.values()].find((label) => label.plot && !label.plot.quantity);
  assert.ok(magnitude);
  assert.equal(magnitude.plot.axis, 'hz');
  // Its range is the curve's own span, not whole decades around it.
  const fs = magnitude.plot.traces[0].points.map((p) => p.f);
  assert.ok(Math.abs(magnitude.plot.range.low - Math.log10(fs[0])) < 1e-6 && Math.abs(magnitude.plot.range.high - Math.log10(fs.at(-1))) < 1e-6, JSON.stringify([magnitude.plot.range, fs[0], fs.at(-1)]));
  assert.throws(() => runCommand(circuit, 'analyze bode VOUT --input VIN --unit-g 100u'), /--unit-g and --unit-c go together/);
  // The units given are the design's (as the window's fields keep them), and used without the flags.
  assert.deepEqual(circuit.analysisValues.bode.units, { g: 1e-4, c: 1e-12 });
  assert.equal(circuit.analysisValues.bode.multipliers.gm1, 2, 'the values stay');
  const again = runCommand(circuit, 'analyze bode VOUT --input VIN');
  assert.equal(again.mutated, false);
  assert.match(again.text, /g = 100µS, C = 1pF/);
  assert.match(again.text, /pole at f = /);
  const saved = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.deepEqual(saved.analysisValues.bode.units, { g: 1e-4, c: 1e-12 });
  // Values set later keep them.
  runCommand(circuit, 'analyze bode VOUT --input VIN --values gm1=3');
  assert.deepEqual(circuit.analysisValues.bode.units, { g: 1e-4, c: 1e-12 });
});

test('the Bode units are kept only whole: both positive', () => {
  const read = (units) => Circuit.fromJSON({ ...new Circuit().toJSON(), analysisValues: { bode: { units } } }).analysisValues.bode?.units;
  assert.deepEqual(read({ g: 1e-4, c: 1e-12 }), { g: 1e-4, c: 1e-12 });
  assert.equal(read({ g: 1e-4 }), undefined);
  assert.equal(read({ g: -1, c: 1e-12 }), undefined);
});

test('a row title with a net name in label markup shows the name as math, not as raw markup', async () => {
  const { smallSignalTable } = await import('../src/core/analysis/annotation-tables.js');
  const report = { ok: true, equationEntries: [
    { title: 'DC loop gain at V_{OUT} to V_{INN}', group: 'loop', result: { ok: true, equation: 'T(0) = 1' } },
    { title: 'DC voltage gain', group: 'gain', result: { ok: true, equation: 'A_v(0) = 1' } },
  ] };
  assert.deepEqual(smallSignalTable(report).text.split('\n'), [
    '\\text{DC loop gain at }V_{OUT}\\text{ to }V_{INN} & T(0) = 1',
    '\\text{DC voltage gain} & A_{v}(0) = 1',
  ]);
});

test('a parallel bar in the equation table has no fixed size: it stretches to its row, as in the analysis window', async () => {
  const { equationForLabel } = await import('../src/core/analysis/annotation-tables.js');
  const row = equationForLabel('Z_{out}(s) = r_{o5} \\parallel \\frac{1}{s \\, C_{L}} \\parallel \\frac{1}{C \\, \\left(r_{o2} \\parallel r_{o4}\\right)}');
  assert.equal(row, 'Z_{out}(s) = r_{o5} \\Vert \\frac{1}{s \\, C_{L}} \\Vert \\frac{1}{C \\, \\left(r_{o2} \\Vert r_{o4}\\right)}');
  assert.doesNotMatch(row, /\\Big/);
});

test('in a row title only _{...} is a subscript: a bare _ in a net name stays a character', async () => {
  const { smallSignalTable } = await import('../src/core/analysis/annotation-tables.js');
  const report = { ok: true, equationEntries: [
    { title: 'Poles of stage 2, at MILLER_SERIES, V_{O1} and V_{OUT}', group: 'loop', result: { ok: true, equation: 'p_{0} = 1' } },
    { title: 'Poles at A_B_{C}', group: 'loop', result: { ok: true, equation: 'p_{1} = 1' } },
  ] };
  assert.deepEqual(smallSignalTable(report).text.split('\n'), [
    '\\text{Poles of stage 2, at MILLER_SERIES, }V_{O1}\\text{ and }V_{OUT} & p_{0} = 1',
    '\\text{Poles at }A\\_B_{C} & p_{1} = 1',
  ]);
});

test('the table states its conditions: the nets at AC ground, the loop\'s break, and the loop gain without the Miller split', async () => {
  const { smallSignalTable } = await import('../src/core/analysis/annotation-tables.js');
  const report = {
    ok: true,
    equationEntries: [{ title: 'DC voltage gain', group: 'gain', result: { ok: true, equation: 'A_v(0) = 1' } }],
    assumptions: ['Miller approximation (M5)'],
    loop: { ok: true },
    analysisOptions: { conditions: { grounds: ['V_{TAIL}', 'V_{INN}'], otherInputs: [], loopAt: 'V_{OUT} to V_{INN}' } },
  };
  const lines = smallSignalTable(report).text.split('\n');
  assert.deepEqual(lines.slice(-3), [
    '\\text{Conditions} & V_{TAIL}\\text{ and }V_{INN}\\text{ at AC ground for the gains and impedances}',
    ' & \\text{Loop gain from }V_{INN}\\text{ around to }V_{OUT}\\text{; }V_{INN}\\text{ is driven, not held}',
    ' & \\text{T(s) without the Miller split; the loop stages with it}',
  ]);
});

test('a row of roots goes on the drawing one root a line, cut only between roots', async () => {
  const { smallSignalTable } = await import('../src/core/analysis/annotation-tables.js');
  const report = { ok: true, equationEntries: [
    { group: 'roots', title: 'Poles', result: { ok: true, roots: true, equation: 'p_{0} = -a,\\quad p_{1} \\approx -\\frac{b}{c_{1,\\quad 2}}' } },
    { group: 'transfers', title: 'Gain', result: { ok: true, equation: 'A = x,\\quad y' } },
  ] };
  assert.deepEqual(smallSignalTable(report).text.split('\n'), [
    '\\text{Poles} & p_{0} = -a',
    ' & p_{1} \\approx -\\frac{b}{c_{1,\\quad 2}}',
    '\\text{Gain} & A = x,\\quad y',
  ]);
});
