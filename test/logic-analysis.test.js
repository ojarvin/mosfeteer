import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, Net } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { analyzeLogic, logicNameTex, sumOfProducts } from '../src/core/analysis/logic.js';

function build(lines) {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
}
const run = (circuit, ...lines) => lines.forEach((line) => runCommand(circuit, line));
const table = (result) => result.rows.map((row) => `${[...row.states, ...row.inputs].join('')}|${[...row.next, ...row.outputs].join('')}`);
const equations = (result) => Object.fromEntries(result.expressions.map((e) => [e.name, e.tex]));

function halfAdder() {
  return build([
    'add input A --at -400 -40', 'add input B --at -400 40', 'add xor2_gate U1 --at 0 -200', 'add and2_gate U2 --at 0 200',
    'add output S --at 400 -200', 'add output C --at 400 200',
    'connect A.p U1.a', 'connect B.p U1.b', 'connect A.p U2.a', 'connect B.p U2.b', 'connect U1.y S.p', 'connect U2.y C.p',
  ]);
}

test('a half adder: inputs and outputs from its ports, a row per combination, each output a sum of products', () => {
  const result = analyzeLogic(halfAdder());
  assert.equal(result.ok, true);
  assert.equal(result.sequential, false);
  assert.deepEqual(result.inputs.map((s) => s.name), ['A', 'B']);
  assert.deepEqual(result.outputs.map((s) => s.name), ['C', 'S']);
  assert.deepEqual(table(result), ['00|00', '01|01', '10|01', '11|10']);
  assert.deepEqual(equations(result), { C: 'A \\cdot B', S: 'A \\cdot \\overline{B} + \\overline{A} \\cdot B' });
});

test('a pin wired to nothing is a signal of its own: an unwired input an input, an unwired output an output', () => {
  const result = analyzeLogic(build(['add nand2_gate U1 --at 0 0']));
  assert.deepEqual(result.inputs.map((s) => s.name), ['U1.a', 'U1.b']);
  assert.deepEqual(result.outputs.map((s) => s.name), ['U1.y']);
  assert.deepEqual(table(result), ['00|1', '01|1', '10|1', '11|0']);
  assert.equal(result.expressions[0].tex, '\\overline{\\text{U1.a}} + \\overline{\\text{U1.b}}');
});

test('a multiplexer passes a at s = 0 and b at s = 1; ground and a supply are 0 and 1', () => {
  const mux = analyzeLogic(build(['add mux U1 --at 0 0', 'add input A --at -400 -40', 'add input B --at -400 40', 'add input S --at -400 300', 'add output Y --at 400 0',
    'connect A.p U1.a', 'connect B.p U1.b', 'connect S.p U1.s', 'connect U1.y Y.p']));
  assert.deepEqual(mux.inputs.map((s) => s.name), ['A', 'B', 'S']);
  assert.equal(equations(mux).Y, 'A \\cdot \\overline{S} + B \\cdot S');
  const tied = analyzeLogic(build(['add and2_gate U1 --at 0 0', 'add input A --at -400 -40', 'add supply VDD --at -200 -200', 'add output Y --at 400 0',
    'connect A.p U1.a', 'connect VDD.p U1.b', 'connect U1.y Y.p']));
  assert.deepEqual(tied.inputs.map((s) => s.name), ['A']);
  assert.equal(equations(tied).Y, 'A');
});

test('a multiplexer past two inputs reads its select from a bus, the first bit most significant', () => {
  const lines = ['add mux U1 --at 0 0 --inputs 4', 'add output Y --at 400 0', 'connect U1.y Y.p'];
  const inputs = ['A', 'B', 'C', 'D'].flatMap((name, i) => [`add input ${name} --at -400 ${(2 * i - 3) * 40}`, `connect ${name}.p U1.${'abcd'[i]}`]);
  const circuit = build([...lines, ...inputs, 'add input SEL --at -400 400', 'connect SEL.p U1.s']);
  // An unnamed select is one signal: a 4:1 mux needs two bits.
  assert.equal(analyzeLogic(circuit).error, 'U1 has 4 inputs: its select takes a bus of 2 bits, such as S[1:0].');
  circuit.renameNet(circuit.netOfTerminal({ comp: 'U1', term: 's' }), 'S[2:0]');
  assert.match(analyzeLogic(circuit).error, /bus of 2 bits/);
  circuit.renameNet(circuit.netOfTerminal({ comp: 'U1', term: 's' }), 'S[1:0]');
  const result = analyzeLogic(circuit);
  assert.equal(result.ok, true, result.error);
  // The input port on the bus stands on each bit.
  assert.deepEqual(result.inputs.map((s) => s.name), ['A', 'B', 'C', 'D', 'S[0]', 'S[1]']);
  const at = (values) => result.rows.find((row) => result.inputs.every((s, i) => row.inputs[i] === values[s.name])).outputs[0];
  for (let pick = 0; pick < 4; pick += 1) {
    const values = { A: 0, B: 0, C: 0, D: 0, 'S[1]': pick >> 1, 'S[0]': pick & 1 };
    values['ABCD'[pick]] = 1;
    assert.equal(at(values), 1, `S = ${pick}`);
  }
  // Each bit can come from logic of its own, joined by its name (S<1> and
  // S[1] alike).
  const driven = build([...lines, ...inputs, 'add input SEL --at -400 400', 'connect SEL.p U1.s',
    'add inverter U2 --at -400 800', 'add input P --at -800 800', 'connect P.p U2.a', 'add output O1 --at 0 800', 'connect U2.y O1.p',
    'add inverter U3 --at -400 1200', 'add input Q --at -800 1200', 'connect Q.p U3.a', 'add output O0 --at 0 1200', 'connect U3.y O0.p']);
  run(driven, 'rm SEL');
  driven.renameNet(driven.netOfTerminal({ comp: 'U1', term: 's' }), 'S[1:0]');
  driven.renameNet(driven.netOfTerminal({ comp: 'U2', term: 'y' }), 'S<1>');
  driven.renameNet(driven.netOfTerminal({ comp: 'U3', term: 'y' }), 'S[0]');
  const chained = analyzeLogic(driven);
  assert.equal(chained.ok, true, chained.error);
  assert.deepEqual(chained.inputs.map((s) => s.name), ['A', 'B', 'C', 'D', 'P', 'Q']);
  const pick = (values) => chained.rows.find((row) => chained.inputs.every((s, i) => row.inputs[i] === values[s.name])).outputs.at(-1);
  assert.equal(chained.outputs.at(-1).name, 'Y');
  // P = 0, Q = 1: S = 2, so Y is C.
  assert.equal(pick({ A: 0, B: 0, C: 1, D: 0, P: 0, Q: 1 }), 1);
  assert.equal(pick({ A: 1, B: 1, C: 0, D: 1, P: 0, Q: 1 }), 0);
});

test('a multiplexer picks X only where the inputs it could pick disagree, and nothing past its last input', () => {
  const circuit = build(['add mux U1 --at 0 0 --inputs 3', 'add output Y --at 400 0', 'connect U1.y Y.p',
    'add input A --at -400 -80', 'connect A.p U1.a', 'add supply VDD --at -400 0', 'connect VDD.p U1.b', 'add input C --at -400 80', 'connect C.p U1.c',
    'add input S --at -400 400', 'connect S.p U1.s']);
  circuit.renameNet(circuit.netOfTerminal({ comp: 'U1', term: 's' }), 'S[1:0]');
  const result = analyzeLogic(circuit);
  assert.equal(result.ok, true, result.error);
  const at = (a, c, s1, s0) => result.rows.find((row) => row.inputs.join('') === `${a}${c}${s0}${s1}`).outputs[0];
  assert.equal(at(1, 0, 0, 0), 1);
  assert.equal(at(0, 0, 0, 1), 1);
  assert.equal(at(0, 1, 1, 0), 1);
  assert.equal(at(1, 1, 1, 1), 'X');
});

test('a bus reaches the logic only at a multiplexer\'s select', () => {
  const circuit = build(['add and2_gate U1 --at 0 0', 'add input A --at -400 -40', 'connect A.p U1.a', 'add output Y --at 400 0', 'connect U1.y Y.p']);
  circuit.renameNet(circuit.netOfTerminal({ comp: 'U1', term: 'a' }), 'D[1:0]');
  assert.equal(analyzeLogic(circuit).error, 'U1.a is on the bus D[1:0]: only a multiplexer\'s select reads a bus.');
  const two = build(['add mux U1 --at 0 0', 'add input S --at -400 300', 'connect S.p U1.s']);
  two.renameNet(two.netOfTerminal({ comp: 'U1', term: 's' }), 'S[1:0]');
  assert.equal(analyzeLogic(two).error, 'U1 has 2 inputs: its select is one signal, not the bus S[1:0].');
});

test('tri-state buffers share a signal: Z with none driving, X when two disagree', () => {
  const result = analyzeLogic(build([
    'add tristate_buffer U1 --at 0 -200', 'add tristate_buffer U2 --at 0 200', 'add input A --at -400 -200', 'add input B --at -400 200',
    'add input E1 --at 0 -400', 'add input E2 --at 0 400', 'add output Y --at 400 0',
    'connect A.p U1.a', 'connect B.p U2.a', 'connect E1.p U1.en', 'connect E2.p U2.en', 'connect U1.y Y.p', 'connect U2.y Y.p',
  ]));
  assert.equal(result.ok, true, result.error);
  const at = (a, b, e1, e2) => result.rows.find((row) => row.inputs.join('') === `${a}${b}${e1}${e2}`).outputs[0];
  assert.equal(at(1, 0, 0, 0), 'Z');
  assert.equal(at(1, 0, 1, 0), 1);
  assert.equal(at(1, 0, 0, 1), 0);
  assert.equal(at(1, 0, 1, 1), 'X');
  assert.equal(at(1, 1, 1, 1), 1);
  assert.equal(result.expressions[0].tex, null, 'no sum of products where it can be Z');
});

test('a flip-flop makes a state table: the clock takes no column, the next state an equation', () => {
  const toggle = build(['add dff U1 --at 0 0', 'add xor2_gate U2 --at -600 -40', 'add input T --at -1000 -80', 'add input CLK --at -1000 200', 'add output Q --at 400 -40',
    'connect T.p U2.a', 'connect U2.y U1.D', 'connect U1.Q Q.p', 'connect U1.Q U2.b', 'connect CLK.p U1.CLK']);
  const result = analyzeLogic(toggle);
  assert.equal(result.sequential, true);
  assert.deepEqual(result.inputs.map((s) => s.name), ['T']);
  assert.deepEqual(result.states.map((s) => [s.name, s.next]), [['Q', 'Q^{+}']]);
  assert.deepEqual(result.clock, { name: 'CLK', edges: 'rising', ripple: false, gated: false, text: 'On each rising edge of CLK' });
  assert.deepEqual(result.outputs, [], 'Q is the state, not an output too');
  assert.deepEqual(table(result), ['00|0', '01|1', '10|1', '11|0']);
  assert.equal(equations(result)['Q^{+}'], 'Q \\cdot \\overline{T} + \\overline{Q} \\cdot T');
});

test('a latch holds while its enable is low; an active-low reset forces 0', () => {
  const latch = analyzeLogic(build(['add latch U1 --at 0 0', 'add input L --at -400 -40', 'add input EN --at -400 40', 'connect L.p U1.L', 'connect EN.p U1.EN']));
  assert.deepEqual(latch.inputs.map((s) => s.name), ['EN', 'L']);
  assert.equal(equations(latch)['\\text{U1.Q}^{+}'], '\\text{U1.Q} \\cdot \\overline{\\mathrm{EN}} + \\mathrm{EN} \\cdot L');
  const reset = analyzeLogic(build(['add dff_rstb U1 --at 0 0', 'add input D --at -400 -40', 'add input CLK --at -400 40', 'add input RSTB --at 0 400',
    'connect D.p U1.D', 'connect CLK.p U1.CLK', 'connect RSTB.p U1.RSTB']));
  assert.equal(equations(reset)['\\text{U1.Q}^{+}'], 'D \\cdot \\mathrm{RSTB}');
});

test('it refuses what it cannot read: a gate loop, two drivers, an analog part, two clock inputs, a clock into logic, flip-flops clocking each other', () => {
  const error = (lines) => analyzeLogic(build(lines)).error || '';
  assert.match(error(['add nand2_gate U1 --at 0 0', 'add nand2_gate U2 --at 600 400', 'connect U1.y U2.a', 'connect U2.y U1.b']), /loop runs through U1, U2|loop runs through U2, U1/);
  assert.match(error(['add inverter U1 --at 0 -200', 'add inverter U2 --at 0 200', 'add output Y --at 400 0', 'connect U1.y Y.p', 'connect U2.y Y.p']), /driven by U1\.y and U2\.y/);
  assert.match(error(['add inverter U1 --at 0 0', 'add resistor R1 --at 400 0', 'connect U1.y R1.a']), /R1 \(resistor\) is on the logic signal/);
  assert.match(error(['add dff U1 --at 0 0', 'add dff U2 --at 0 400', 'add input C1 --at -400 40', 'add input C2 --at -400 440', 'connect C1.p U1.CLK', 'connect C2.p U2.CLK']), /on 2 clock inputs/);
  assert.match(error(['add dff_qb U1 --at 0 0', 'connect U1.QB U1.CLK']), /No flip-flop gets its clock from an input/);
  assert.match(error(['add dff U1 --at 0 0', 'add inverter U2 --at -400 400', 'add input CLK --at -800 40', 'add output Y --at 0 600', 'connect CLK.p U1.CLK', 'connect CLK.p U2.a', 'connect U2.y Y.p']), /reaches the output Y/);
  assert.match(error(['add dff U1 --at 0 0', 'add input CLK --at -800 40', 'connect CLK.p U1.CLK', 'connect CLK.p U1.D']), /reaches U1\.D, not a clock pin/);
  assert.match(error(['add dff U1 --at 0 0', 'add dff_qb U2 --at 600 0', 'add dff_qb U3 --at 1200 0', 'add input CLK --at -400 40',
    'connect CLK.p U1.CLK', 'connect U2.Q U3.CLK', 'connect U3.Q U2.CLK']), /U\d, U\d clock each other/);
  assert.match(analyzeLogic(new Circuit()).error, /no logic/);
});

test('a ripple counter: each stage clocked by the one before, a row one period of the clock, settled', () => {
  const lines = ['add input CLK --at -400 40'];
  for (let i = 1; i <= 3; i++) lines.push(`add dff_qb U${i} --at ${(i - 1) * 600} 0`, `connect U${i}.QB U${i}.D`);
  lines.push('connect CLK.p U1.CLK', 'connect U1.Q U2.CLK', 'connect U2.Q U3.CLK');
  const result = analyzeLogic(build(lines));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.inputs, []);
  assert.equal(result.clock.ripple, true);
  assert.match(result.clock.text, /^After each period of CLK, .*change in sequence until they are stable/);
  // U1 is the least significant stage; each rising Q clocks the next: it counts down.
  const count = (row) => row[0] + 2 * row[1] + 4 * row[2];
  for (const row of result.rows) assert.equal(count(row.next), (count(row.states) + 7) % 8, JSON.stringify(row));
  assert.equal(equations(result)['\\text{U1.Q}^{+}'], '\\overline{\\text{U1.Q}}');
});

test('a gated clock clocks through its gate; flip-flops on both edges of one clock each take their edge', () => {
  const gatedDrawing = build(['add dff U1 --at 0 0', 'add and2_gate U2 --at -600 40', 'add input CLK --at -1000 0', 'add input EN --at -1000 80', 'add input D --at -400 -80',
    'connect CLK.p U2.a', 'connect EN.p U2.b', 'connect U2.y U1.CLK', 'connect D.p U1.D']);
  // Either input could be the clock: it asks rather than guesses.
  const open = analyzeLogic(gatedDrawing);
  assert.match(open.error, /clock can be CLK or EN: pick it/);
  assert.deepEqual(open.clockChoices, ['CLK', 'EN']);
  const gated = analyzeLogic(gatedDrawing, { clock: 'CLK' });
  assert.equal(gated.ok, true, gated.error);
  assert.deepEqual(gated.inputs.map((s) => s.name), ['D', 'EN']);
  assert.match(analyzeLogic(gatedDrawing, { clock: 'D' }).error, /D is not an input to clock from|reaches U1\.D/);
  assert.equal(equations(gated)['\\text{U1.Q}^{+}'], '\\text{U1.Q} \\cdot \\overline{\\mathrm{EN}} + D \\cdot \\mathrm{EN}');
  // A falling-edge stage after a rising-edge one shifts it on within the same period.
  const both = analyzeLogic(build(['add dff U1 --at 0 0', 'add dff_clkb U2 --at 600 0', 'add input CLK --at -400 40', 'add input D --at -400 -80',
    'connect CLK.p U1.CLK', 'connect CLK.p U2.CLKB', 'connect D.p U1.D', 'connect U1.Q U2.D']));
  assert.equal(both.ok, true, both.error);
  assert.equal(both.clock.edges, 'both');
  assert.equal(equations(both)['\\text{U2.Q}^{+}'], 'D');
});

test('a drawing-only part is not analyzed', () => {
  const circuit = halfAdder();
  runCommand(circuit, 'add resistor R9 --at 400 600');
  runCommand(circuit, 'connect R9.a U2.y');
  assert.equal(analyzeLogic(circuit).ok, false);
  circuit.components.get('R9').drawingOnly = true;
  assert.equal(analyzeLogic(circuit).ok, true);
});

test('sums of products are minimal: majority, three-input parity, constants', () => {
  const majority = Array.from({ length: 8 }, (_, i) => ((i >> 2) + ((i >> 1) & 1) + (i & 1) >= 2 ? 1 : 0));
  assert.equal(sumOfProducts(majority, ['A', 'B', 'C']).tex, 'A \\cdot B + A \\cdot C + B \\cdot C');
  const parity = Array.from({ length: 8 }, (_, i) => ((i >> 2) ^ ((i >> 1) & 1) ^ (i & 1)));
  assert.equal(sumOfProducts(parity, ['A', 'B', 'C']).sop.length, 4);
  assert.equal(sumOfProducts([0, 0], ['A']).tex, '0');
  assert.equal(sumOfProducts([1, 1], ['A']).tex, '1');
  assert.equal(sumOfProducts([0, 'Z'], ['A']).tex, null);
});

test('signal names as TeX: markup kept, digits subscripted, words upright, pins as text', () => {
  assert.equal(logicNameTex('A'), 'A');
  assert.equal(logicNameTex('Q0'), 'Q_{0}');
  assert.equal(logicNameTex('SEL'), '\\mathrm{SEL}');
  assert.equal(logicNameTex('D_{in}'), 'D_{in}');
  assert.equal(logicNameTex('$\\phi_1$'), '\\phi_1');
  assert.equal(logicNameTex('U1.a'), '\\text{U1.a}');
});

test('analyze logic prints the table and the equations; with no logic it says so', () => {
  const output = runCommand(halfAdder(), 'analyze logic');
  const text = output.output ?? output.text;
  assert.match(text, /^A B \| C S\n0 0 \| 0 0\n/);
  assert.match(text, /S = A \\cdot \\overline\{B\} \+ \\overline\{A\} \\cdot B/);
  assert.throws(() => runCommand(new Circuit(), 'analyze logic'), /no logic/);
  assert.throws(() => runCommand(halfAdder(), 'analyze logic extra'), /usage: analyze logic/);
  const gated = build(['add dff U1 --at 0 0', 'add and2_gate U2 --at -600 40', 'add input CLK --at -1000 0', 'add input EN --at -1000 80',
    'connect CLK.p U2.a', 'connect EN.p U2.b', 'connect U2.y U1.CLK']);
  assert.throws(() => runCommand(gated, 'analyze logic'), /pick it/);
  const clocked = runCommand(gated, 'analyze logic --clock CLK');
  assert.match(clocked.output ?? clocked.text, /After each period of CLK, first its rising edge and then its falling edge\. The analysis takes the clocks as glitch-free\./);
});

test('the chosen clock is saved with the design', () => {
  const circuit = halfAdder();
  circuit.analysisValues.logic = { clock: 'CLK' };
  const again = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
  assert.deepEqual(again.analysisValues.logic, { clock: 'CLK' });
  assert.equal(Circuit.fromJSON({ ...circuit.toJSON(), analysisValues: { logic: { clock: 7 } } }).analysisValues.logic, undefined);
});

/** Logic on nets with no drawn wires: `parts` are [type, refdes], `nets`
 *  the pins of each name. */
function logicOf(parts, nets) {
  const circuit = new Circuit();
  parts.forEach(([type, refdes], i) => circuit.addComponent(type, { refdes, x: 800 * i, y: 0 }));
  for (const [name, pins] of Object.entries(nets)) {
    const net = new Net(circuit, { name });
    net.terminals.push(...pins.split(' ').map((pin) => ({ comp: pin.split('.')[0], term: pin.split('.')[1] })));
    circuit.nets.set(net.id, net);
  }
  return analyzeLogic(circuit);
}

test('a reset from gates acts after the gates: the state is read until then, and what reads Q sees the 0', () => {
  for (const [type, pin, active] of [['dff_rstb', 'RSTB', 0], ['dff_rst', 'RST', 1]]) {
    const result = logicOf([[type, 'U1'], ['buffer', 'U2'], ['inverter', 'U3']],
      { R: 'U2.a', N: `U2.y U1.${pin}`, CLK: 'U1.CLK', D: 'U1.D', Q: 'U1.Q U3.a', Y: 'U3.y' });
    assert.equal(result.ok, true, result.error);
    for (const { states: [q], inputs: [d, r], next, outputs } of result.rows) {
      const reset = r === active;
      assert.deepEqual([next[0], outputs[0]], reset ? [0, 1] : [d, 1 - q], `${type} Q=${q} D=${d} R=${r}`);
    }
  }
});

test('a counter that resets itself: the state that asks for the reset is 0 at once, and the count goes on from there', () => {
  // Two ripple stages, cleared where both are 1: it counts 0, 1, 2.
  const result = logicOf([['dff_rst_qb', 'U0'], ['dff_rst_qb', 'U1'], ['and2_gate', 'U2']],
    { CLK: 'U0.CLK', A: 'U0.QB U0.D U1.CLK', B: 'U1.QB U1.D', Q0: 'U0.Q U2.a', Q1: 'U1.Q U2.b', R: 'U2.y U0.RST U1.RST' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.states.map((s) => s.name), ['Q0', 'Q1']);
  assert.deepEqual(table(result), ['00|10', '01|00', '10|01', '11|10']);
});
