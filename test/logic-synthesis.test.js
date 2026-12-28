/** Logic synthesis: a truth table of 0, 1, Z, and - as minimized gates,
 *  drawn with ports, and read back by the logic analysis as the same table. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { analyzeLogic, minimalCover } from '../src/core/analysis/logic.js';
import { compactNames, drawSynthesis, signalNames, synthesizeLogic } from '../src/core/analysis/logic-synthesis.js';
import { nameList } from '../src/core/bus.js';

const FULL_ADDER = { inputs: ['A', 'B', 'C'], outputs: [{ name: 'S', values: '01101001' }, { name: 'CO', values: '00010111' }] };
const DONT_CARE = { inputs: ['A', 'B', 'C', 'D'], outputs: [{ name: 'Y', values: '0001-1--0110----' }] };
const TRI_STATE = { inputs: ['A', 'B', 'EN'], outputs: [{ name: 'Y', values: 'Z0Z1Z1Z0' }] };
const WIDE = { inputs: ['A', 'B', 'C', 'D', 'E'], outputs: [{ name: 'Y', values: '00000000000000010000000000000011' }] };
const CONSTANTS = { inputs: ['A'], outputs: [{ name: 'H', values: '11' }, { name: 'L', values: '00' }, { name: 'F', values: 'ZZ' }, { name: 'P', values: '01' }, { name: 'N', values: '10' }] };

/** Draw `spec` into an empty drawing and read it back. */
function drawn(spec, options = {}) {
  const result = synthesizeLogic(spec, options);
  assert.ok(result.ok, result.error);
  const circuit = new Circuit();
  drawSynthesis(circuit, result);
  return { result, circuit };
}

/** The analysis of the drawing gives every value the table asks for. */
function assertMatches(circuit, spec) {
  const report = analyzeLogic(circuit);
  assert.ok(report.ok, report.error);
  assert.deepEqual(report.inputs.map((input) => input.name).sort(), [...spec.inputs].sort());
  // The analysis sorts its columns by name; the table counts in spec order.
  const order = report.inputs.map((input) => spec.inputs.indexOf(input.name));
  for (const output of spec.outputs) {
    const column = report.outputs.findIndex((o) => o.name === output.name);
    assert.ok(column >= 0, `${output.name} is an output`);
    for (const row of report.rows) {
      const index = order.reduce((sum, k, i) => sum + row.inputs[i] * 2 ** (spec.inputs.length - 1 - k), 0);
      const want = output.values[index];
      if (want !== '-') assert.equal(String(row.outputs[column]), want, `${output.name} in row ${index}`);
    }
  }
}

const errorsOf = (circuit) => runCommand(circuit, 'eval').json.issues.filter((issue) => issue.severity === 'error');

test('the minimizer takes don\'t-cares: free rows join the products', () => {
  // Ones at 1 and 3; 5 and 7 free: C alone.
  assert.deepEqual(minimalCover([1, 3], [5, 7], 3), [[[2, 1]]]);
  assert.deepEqual(minimalCover([1, 3], [], 3), [[[0, 0], [2, 1]]]);
  assert.deepEqual(minimalCover([], [1, 2], 2), []);
});

test('each style draws gates the analysis reads as the table, with no Design Check errors', () => {
  for (const spec of [FULL_ADDER, DONT_CARE, TRI_STATE, WIDE, CONSTANTS]) {
    for (const style of ['and-or', 'nand', 'or-and', 'nor']) {
      const { circuit } = drawn(spec, { style });
      assertMatches(circuit, spec);
      assert.deepEqual(errorsOf(circuit), [], `${spec.outputs[0].name} ${style}`);
    }
  }
});

test('the equations: a sum of products, or a product of sums; a tri-state output has its enable', () => {
  const sop = synthesizeLogic(FULL_ADDER, { style: 'and-or' });
  assert.equal(sop.outputs[1].tex, 'A \\cdot B + A \\cdot C + B \\cdot C');
  const pos = synthesizeLogic(FULL_ADDER, { style: 'or-and' });
  assert.equal(pos.outputs[1].tex, '(A + B) \\cdot (A + C) \\cdot (B + C)');
  const free = synthesizeLogic(DONT_CARE);
  assert.match(free.outputs[0].tex, /^B \+ /, 'the free rows make B a product of its own');
  const tri = synthesizeLogic(TRI_STATE);
  assert.equal(tri.outputs[0].enableTex, '\\mathrm{EN}');
  assert.ok(tri.nodes.some((node) => node.type === 'tristate_buffer'));
});

test('NAND–NAND and NOR–NOR use that gate alone, and inverters only where allowed', () => {
  const types = (result) => new Set(result.nodes.filter((node) => node.kind === 'gate').map((node) => node.type));
  assert.deepEqual([...types(synthesizeLogic(FULL_ADDER, { style: 'nand' }))].filter((type) => !/^nand\d_gate$|^inverter$/.test(type)), []);
  const pure = synthesizeLogic(FULL_ADDER, { style: 'nand', gates: ['nand'] });
  assert.ok([...types(pure)].every((type) => /^nand\d_gate$/.test(type)));
  const twos = synthesizeLogic(WIDE, { style: 'nor', gates: ['nor'], maxInputs: 2 });
  assert.deepEqual([...types(twos)], ['nor2_gate']);
  const circuit = new Circuit();
  drawSynthesis(circuit, twos);
  assertMatches(circuit, WIDE);
});

test('allowed gates and the fan-in shape the gates: wide products as trees, the fewest gates', () => {
  const result = synthesizeLogic({ inputs: ['A', 'B', 'C', 'D'], outputs: [{ name: 'Y', values: '0000000000000001' }] }, { maxInputs: 3 });
  // A four-input AND as AND3(AND2, C, D): two gates.
  assert.equal(result.gateCount, 2);
  const noAnd = synthesizeLogic(FULL_ADDER, { gates: ['inverter', 'or', 'nand'] });
  assert.ok(noAnd.ok);
  assert.ok(!noAnd.nodes.some((node) => /^and\d/.test(node.type)));
});

test('up to six inputs are wires; more join the gates by name', () => {
  const names = (circuit) => [...circuit.labels.values()].filter((label) => label.netId).map((label) => label.text);
  const mux = { inputs: ['S1', 'S0', 'D0', 'D1', 'D2', 'D3'], outputs: [{ name: 'Y', values: Array.from({ length: 64 }, (_, row) => String((row >> (3 - (row >> 4))) & 1)).join('') }] };
  assert.deepEqual(names(drawn(mux).circuit), []);
  const all = { inputs: ['A', 'B', 'C', 'D', 'E', 'F', 'G'], outputs: [{ name: 'Y', values: `${'0'.repeat(127)}1` }] };
  const { circuit } = drawn(all, { style: 'nand' });
  assertMatches(circuit, all);
  assert.ok(names(circuit).includes('B') && names(circuit).includes('D'), names(circuit).join(' '));
});

test('a port with an underscore in its name shows a subscript', () => {
  const { circuit } = drawn({ inputs: ['A', 'C_IN'], outputs: [{ name: 'C_OUT', values: '0001' }] });
  assert.deepEqual([...circuit.components.values()].filter((part) => /put$/.test(part.type)).map((part) => circuit.labelOf(part.refdes).text), ['A', 'C_{IN}', 'C_{OUT}']);
  assert.match(synthesizeLogic({ inputs: ['A', 'C_IN'], outputs: [{ name: 'Y', values: '0001' }] }).outputs[0].tex, /C_\{IN\}/);
});

test('a spec or option it cannot use is refused with a reason', () => {
  assert.match(synthesizeLogic({ inputs: [], outputs: [{ name: 'Y' }] }).error, /input/);
  assert.match(synthesizeLogic({ inputs: ['A', 'a'], outputs: [{ name: 'Y' }] }).error, /named twice/);
  assert.match(synthesizeLogic({ inputs: ['A'], outputs: [{ name: 'Y', values: '012' }] }).error, /0, 1, Z, or -/);
  assert.match(synthesizeLogic({ inputs: ['A'], outputs: [{ name: 'Y', values: '011' }] }).error, /3 values for 2 rows/);
  assert.match(synthesizeLogic(FULL_ADDER, { style: 'nand', gates: ['and', 'or'] }).error, /NAND gates allowed/);
  assert.match(synthesizeLogic(FULL_ADDER, { gates: ['and', 'or'] }).error, /inverts/);
  // Short values are padded with 0, and x reads as -.
  const padded = synthesizeLogic({ inputs: ['A', 'B'], outputs: [{ name: 'Y', values: '0x' }] });
  assert.equal(padded.outputs[0].values, '0-00');
});

test('a name the drawing already has leaves the drawing as it was', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  runCommand(circuit, 'add input B --at 400 400');
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => drawSynthesis(circuit, synthesizeLogic(FULL_ADDER)), /part named B/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('drawn right of what is there', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  const right = circuit.inkBounds(0);
  const { refs } = drawSynthesis(circuit, synthesizeLogic({ inputs: ['A', 'B'], outputs: [{ name: 'Y', values: '0110' }] }));
  for (const ref of refs) assert.ok(circuit.getComponent(ref).bboxWorld().x > right.x + right.w, ref);
});

test('synthesize logic: prints, draws, and refuses', () => {
  const circuit = new Circuit();
  const printed = runCommand(circuit, 'synthesize logic A,B Y=0110 --print');
  assert.equal(printed.mutated, false);
  assert.match(printed.text, /^Y = A ⊕ B$/m);
  assert.match(runCommand(circuit, 'synthesize logic A,B Y=0110 --gates inverter,and,or --print').text, /^Y = A · B̅ \+ A̅ · B$/m);
  assert.match(runCommand(circuit, 'synthesize logic A1 A0 B1 B0 EQ=1000010000100001 --print').text, /^EQ = NOT\(A1 ⊕ B1\) · NOT\(A0 ⊕ B0\)$/m);
  assert.equal(circuit.components.size, 0);
  const done = runCommand(circuit, 'synthesize logic A,B,EN Y=Z0Z1Z1Z0 --style nand --gates nand --max-inputs 2');
  assert.equal(done.mutated, true);
  assert.match(done.text, /driven when EN/);
  assertMatches(circuit, TRI_STATE);
  assert.ok([...circuit.components.values()].every((part) => !/_gate$/.test(part.type) || part.type === 'nand2_gate'));
  assert.throws(() => runCommand(circuit, 'synthesize logic A Y'), /NAME=VALUES/);
  assert.throws(() => runCommand(circuit, 'synthesize logic A Y=01 --style xor'), /--style is/);
  assert.throws(() => runCommand(new Circuit(), 'synthesize logic A Y=01 --gates majority'), /--gates/);
});

test('the synthesis table is saved with the design', () => {
  const circuit = new Circuit();
  circuit.analysisValues.synthesis = { inputs: ['A', 'B'], outputs: [{ name: 'Y', values: '01z-' }], style: 'nor', gates: ['nor'], maxInputs: 2 };
  const back = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.deepEqual(back.analysisValues.synthesis, { inputs: ['A', 'B'], outputs: [{ name: 'Y', values: '01Z-' }], style: 'nor', gates: ['nor'], maxInputs: 2 });
});

test('names are a list by spaces or commas; a bus range is its bits, shown as the range again', () => {
  assert.deepEqual(nameList('A B,C ,  D'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(nameList('V_{a, b} X'), ['V_{a, b}', 'X']);
  assert.deepEqual(signalNames('EN D[2:0] Q<0:1>'), ['EN', 'D[2]', 'D[1]', 'D[0]', 'Q<0>', 'Q<1>']);
  assert.equal(compactNames(['EN', 'D[2]', 'D[1]', 'D[0]', 'Q<0>', 'Q<1>', 'R[4]']), 'EN D[2:0] Q<0:1> R[4]');
  assert.equal(compactNames(['D[3]', 'D[1]']), 'D[3] D[1]');
  assert.deepEqual(signalNames('C_{IN} Q_{A}[1:0]'), ['C_IN', 'Q_A[1]', 'Q_A[0]'], 'a subscript in braces is the same name');
});

test('a bus in and out: a port per bit, read back by the analysis', () => {
  // Two bits of binary to three of thermometer code.
  const spec = { inputs: ['D[1:0]'], outputs: [{ name: 'T[2]', values: '0001' }, { name: 'T[1]', values: '0011' }, { name: 'T[0]', values: '0111' }] };
  const result = synthesizeLogic(spec);
  assert.deepEqual(result.inputs, ['D[1]', 'D[0]']);
  assert.equal(result.outputs[0].tex, '\\mathrm{D}[1] \\cdot \\mathrm{D}[0]', 'a bus bit upright, not leaning into its bracket');
  const circuit = new Circuit();
  drawSynthesis(circuit, result);
  assertMatches(circuit, { inputs: ['D[1]', 'D[0]'], outputs: spec.outputs });
  assert.match(synthesizeLogic({ inputs: ['D[1:0'], outputs: [{ name: 'Y' }] }).error, /not a signal name/);
});

test('synthesize logic takes the inputs by spaces, and a bus output as a value string per bit', () => {
  const circuit = new Circuit();
  const done = runCommand(circuit, 'synthesize logic D<1:0> T<2:0>=0001,0011,0111');
  assert.match(done.text, /^T<1> = D\[1\]$/m);
  assertMatches(circuit, { inputs: ['D<1>', 'D<0>'], outputs: [{ name: 'T<2>', values: '0001' }, { name: 'T<1>', values: '0011' }, { name: 'T<0>', values: '0111' }] });
  assert.match(runCommand(new Circuit(), 'synthesize logic D[1:0] Q[1:0]=0001,0010 --print').text, /D̅\[0\]/);
  assert.throws(() => runCommand(new Circuit(), 'synthesize logic A Q[1:0]=01'), /2 bits take 2 value strings/);
});

test('each gate output feeds one of its readers straight: pins given out to turn the fewest wires, rail-fed gates moved level', () => {
  // Three bits to one-hot: each first-column AND feeds two in the second.
  const spec = { inputs: ['B[2:0]'], outputs: [6, 5, 4, 3, 2, 1, 0].map((k) => ({ name: `O[${k}]`, values: Array.from({ length: 8 }, (_, v) => (v === k + 1 ? '1' : '0')).join('') })) };
  const result = synthesizeLogic(spec, { maxInputs: 2 });
  const circuit = new Circuit();
  drawSynthesis(circuit, result);
  assertMatches(circuit, { inputs: ['B[2]', 'B[1]', 'B[0]'], outputs: spec.outputs });
  const gates = [...circuit.components.values()].filter((part) => /_gate$/.test(part.type));
  for (const gate of gates) {
    const out = gate.terminalWorld('y');
    const net = circuit.netOfTerminal({ comp: gate.refdes, term: 'y' });
    const levels = net.terminals.filter((t) => t.comp !== gate.refdes).map((t) => circuit.getComponent(t.comp).terminalWorld(t.term).y);
    assert.ok(levels.includes(out.y), `${gate.refdes} runs straight into one of its readers`);
  }
  assert.deepEqual(errorsOf(circuit), []);
});

test('the products are the fewest, also where the largest product first is not', () => {
  const ones = (bits) => [...bits].flatMap((bit, row) => (bit === '1' ? [row] : []));
  for (const bits of ['1000101111100111', '0100101101011101']) {
    const rows = ones(bits);
    const cover = minimalCover(rows, [], 4);
    assert.equal(cover.length, 4, bits);
    for (let row = 0; row < 16; row++) {
      const value = cover.some((product) => product.every(([k, v]) => ((row >> (3 - k)) & 1) === v));
      assert.equal(value, rows.includes(row), `${bits} row ${row}`);
    }
  }
});

const gateTypes = (result) => result.nodes.filter((node) => node.kind === 'gate').map((node) => node.type).sort();

test('exclusive ORs: a sum, a parity, a comparison, and a part of a function', () => {
  const cases = [
    [FULL_ADDER, ['and2_gate', 'and2_gate', 'and2_gate', 'or3_gate', 'xor3_gate']],
    [{ inputs: ['A', 'B', 'C', 'D'], outputs: [{ name: 'P', values: '0110100110010110' }] }, ['xor2_gate', 'xor3_gate']],
    [{ inputs: ['A', 'B', 'C', 'D'], outputs: [{ name: 'EQ', values: '1000010000100001' }] }, ['and2_gate', 'xnor2_gate', 'xnor2_gate']],
    [{ inputs: ['A', 'B', 'C'], outputs: [{ name: 'Y', values: '01101010' }] }, ['or2_gate', 'xor2_gate']],
  ];
  for (const [spec, types] of cases) {
    const { result, circuit } = drawn(spec);
    assert.deepEqual(gateTypes(result), types);
    assertMatches(circuit, spec);
    // The styles of one gate, and a list without them, keep their gates.
    for (const options of [{ style: 'nand' }, { style: 'nor' }, { gates: ['inverter', 'and', 'or'] }]) {
      assert.ok(!gateTypes(synthesizeLogic(spec, options)).some((type) => /^xn?or/.test(type)), JSON.stringify(options));
    }
  }
  // A saved list of gates has no exclusive OR that the design did not allow.
  const saved = Circuit.fromJSON({ ...new Circuit().toJSON(), analysisValues: { synthesis: { inputs: ['A'], outputs: [{ name: 'Y', values: '01' }], gates: ['inverter', 'and', 'nand', 'or', 'nor'] } } });
  assert.deepEqual(saved.analysisValues.synthesis.gates, ['inverter', 'and', 'nand', 'or', 'nor']);
});

test('an output that is the complement of an input is one inverter', () => {
  const { result, circuit } = drawn({ inputs: ['A'], outputs: [{ name: 'Y', values: '10' }] });
  assert.deepEqual(gateTypes(result), ['inverter']);
  assertMatches(circuit, { inputs: ['A'], outputs: [{ name: 'Y', values: '10' }] });
});

test('an inverter that one gate reads is level with that gate, and a tri-state has a wire to its enable', () => {
  const mux = drawn({ inputs: ['S', 'A'], outputs: [{ name: 'Y', values: '0100' }] }).circuit;
  const inverter = [...mux.components.values()].find((part) => part.type === 'inverter');
  const net = mux.netOfTerminal({ comp: inverter.refdes, term: 'y' });
  assert.equal(net.paths().length, 1);
  assert.equal(net.paths()[0].length, 2, 'one straight wire');
  for (const spec of [{ inputs: ['EN', 'A'], outputs: [{ name: 'Y', values: 'ZZ01' }] }, { inputs: ['A', 'B'], outputs: [{ name: 'Y', values: '11Z1' }] }]) {
    const { circuit } = drawn(spec);
    assertMatches(circuit, spec);
    assert.deepEqual(runCommand(circuit, 'eval').json.issues.filter((issue) => issue.severity === 'error'), []);
    assert.equal([...circuit.labels.values()].filter((label) => label.netId).length, 0, 'wires, and no net names');
  }
});

test('an input with no inverter stands level with its gate, and the inputs are in order', () => {
  const at = (circuit, ref) => circuit.netOfTerminal(ref).paths();
  const names = ['S1', 'S0', 'D0', 'D1', 'D2', 'D3'];
  const values = Array.from({ length: 64 }, (_, row) => (row >> (3 - (row >> 4))) & 1).join('');
  const mux = drawn({ inputs: names, outputs: [{ name: 'Y', values }] }).circuit;
  for (const name of names.slice(2)) assert.equal(new Set(at(mux, `${name}.p`).flat().map((p) => p.y)).size, 1, `${name} has one straight wire`);
  const adder = drawn(FULL_ADDER).circuit;
  for (const [circuit, list] of [[mux, names], [adder, ['A', 'B', 'C']]]) {
    const rows = list.map((name) => circuit.getComponent(name).y);
    assert.deepEqual(rows, [...rows].sort((p, q) => p - q));
  }
});

test('only layouts that can differ are compared: with a complement of each input there is one', () => {
  const layouts = (outputs, inputs) => {
    let made = -1; // The drawing itself is no layout to compare.
    class Counted extends Circuit { constructor(...args) { super(...args); made += 1; } }
    const result = synthesizeLogic({ inputs, outputs }, { style: 'nand' });
    assert.ok(result.ok, result.error);
    drawSynthesis(new Counted(), result);
    return made;
  };
  // A full adder: each input and its complement are rails.
  assert.equal(layouts([{ name: 'S', values: '01101001' }, { name: 'CO', values: '00010111' }], ['A', 'B', 'CI']), 0);
  // No complement: the inputs stand in the three orders.
  assert.equal(layouts([{ name: 'Y', values: '1110' }], ['A', 'B']), 3);
});
