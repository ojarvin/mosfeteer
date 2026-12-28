import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { adaptCombinedReport } from '../src/core/analysis/report-adapter.js';
import { smallSignalSchematic } from '../src/core/analysis/model-schematic.js';
import { buildMNA } from '../src/core/analysis/mna.js';
import { solveMNA } from '../src/core/analysis/solve.js';

function net(circuit, name, ...refs) {
  const result = circuit._createNet(name);
  result.terminals = refs.map((ref) => circuit.resolveTerm(ref));
  return result;
}

function build(parts, nets) {
  const circuit = new Circuit();
  parts.forEach(([type, refdes], i) => circuit.addComponent(type, { refdes, x: i * 400, y: 0 }));
  for (const [name, ...refs] of nets) net(circuit, name, ...refs);
  return circuit;
}

function inverting(model) {
  const circuit = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['resistor', 'R1'], ['resistor', 'R2'], ['opamp', 'U1'], ['ground', 'GND']],
    [['VIN', 'VIN.p', 'R1.a'], ['X', 'R1.b', 'R2.a', 'U1.im'], ['VOUT', 'R2.b', 'U1.o', 'VOUT.p'], ['VSS', 'U1.ip', 'GND.gnd']],
  );
  if (model) circuit.setComponentAnalysis('U1', { model });
  return circuit;
}

function analyze(circuit, output = 'VOUT') {
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output });
  assert.equal(report.ok, true, report.error || '');
  return report;
}

test('an ideal opamp holds its inputs equal: the inverting amplifier is -R2/R1', () => {
  const report = analyze(inverting());
  assert.deepEqual(report.transfer.equations, ['A_v(0) = -\\frac{R_{2}}{R_{1}}']);
  assert.deepEqual(report.input.equations, ['Z_{in}(0) = R_{1}']);
});

test('an ideal opamp with a load on its output: the buffer, the noninverting, and the inverting amplifier keep their gain', () => {
  const load = [['resistor', 'RL'], ['capacitor', 'CL']];
  const port = [['input', 'VIN'], ['output', 'VOUT'], ['opamp', 'U1'], ['ground', 'GND']];
  const pair = [['resistor', 'R1'], ['resistor', 'R2']];
  for (const [gain, parts, nets] of [
    ['1', [], [['VIN', 'VIN.p', 'U1.ip'], ['VOUT', 'U1.im'], ['VSS']]],
    ['\\frac{R_{1} + R_{2}}{R_{1}}', pair, [['VIN', 'VIN.p', 'U1.ip'], ['X', 'U1.im', 'R1.a', 'R2.a'], ['VOUT', 'R2.b'], ['VSS', 'R1.b']]],
    ['-\\frac{R_{2}}{R_{1}}', pair, [['VIN', 'VIN.p', 'R1.b'], ['X', 'U1.im', 'R1.a', 'R2.a'], ['VOUT', 'R2.b'], ['VSS', 'U1.ip']]],
  ]) {
    const common = { VOUT: ['U1.o', 'VOUT.p', 'RL.a', 'CL.a'], VSS: ['GND.gnd', 'RL.b', 'CL.b'] };
    const report = adaptCombinedReport(analyze(build([...port, ...parts, ...load], nets.map(([name, ...refs]) => [name, ...refs, ...(common[name] || [])]))));
    const equations = report.equationEntries.map((entry) => entry.result?.equation);
    assert.ok(equations.includes(`A_v(0) = ${gain}`), equations.join('\n'));
    assert.ok(equations.includes('Z_{out}(0) = 0'), equations.join('\n'));
  }
});

test('a finite gain A and a single pole omega_t/s, chosen per opamp', () => {
  const finite = analyze(inverting('finite-gain'));
  assert.deepEqual(finite.transfer.equations, ['A_v(0) = -\\frac{A_{1} \\, R_{2}}{R_{1} \\, \\left(1 + A_{1}\\right) + R_{2}}']);
  const pole = analyze(inverting('gbw'));
  assert.equal(pole.transfer.equations[0], 'A_v(s) = -\\frac{\\omega_{t1} \\, R_{2}}{s \\, \\left(R_{1} + R_{2}\\right) + \\omega_{t1} \\, R_{1}}');
  // Ideal at DC: infinite gain below the pole.
  assert.equal(pole.transfer.equations[1], 'A_v(0) = -\\frac{R_{2}}{R_{1}}');
  assert.throws(() => inverting().setComponentAnalysis('R1', { model: 'gbw' }), /only to opamps/);
});

test('opamp-RC integrators make a Tow-Thomas biquad, solved small as virtual grounds', () => {
  const circuit = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['ground', 'GND'],
      ...['R1', 'R2', 'R3', 'R4', 'R5', 'R6'].map((r) => ['resistor', r]), ['capacitor', 'C1'], ['capacitor', 'C2'],
      ['opamp', 'U1'], ['opamp', 'U2'], ['opamp', 'U3']],
    [['VIN', 'VIN.p', 'R1.a'],
      ['X1', 'R1.b', 'C1.a', 'R2.a', 'R3.b', 'U1.im'], ['BP', 'U1.o', 'C1.b', 'R2.b', 'R4.a'],
      ['X2', 'R4.b', 'C2.a', 'U2.im'], ['VOUT', 'U2.o', 'C2.b', 'R5.a', 'VOUT.p'],
      ['X3', 'R5.b', 'R6.a', 'U3.im'], ['LPN', 'U3.o', 'R6.b', 'R3.a'],
      ['VSS', 'U1.ip', 'U2.ip', 'U3.ip', 'GND.gnd']],
  );
  const report = analyze(circuit);
  assert.deepEqual(report.transfer.equations, [
    'A_v(s) = \\frac{R_{2} \\, R_{3} \\, R_{5}}{R_{1} \\, \\left(s^{2} \\, C_{1} \\, C_{2} \\, R_{2} \\, R_{3} \\, R_{4} \\, R_{5} + s \\, C_{2} \\, R_{3} \\, R_{4} \\, R_{5} + R_{2} \\, R_{6}\\right)}',
    'A_v(0) = \\frac{R_{3} \\, R_{5}}{R_{1} \\, R_{6}}',
  ]);
  // The audit netlist lists each opamp as a VCVS; the model drawing as a diamond.
  const lines = report.smallSignalNetlist.split('\n');
  assert.ok(lines.includes('E_U1 BP 0 0 X1 \\infty'), lines.join('\n'));
  const schematic = smallSignalSchematic(report, { circuit });
  assert.equal(schematic.ok, true);
  assert.equal([...schematic.circuit.components.values()].filter((c) => c.type === 'vcvs').length, 3);
});

test('a fully differential opamp holds its outputs\' common mode; a Gm cell is a VCCS', () => {
  const differential = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['resistor', 'R1'], ['resistor', 'R2'], ['resistor', 'R3'], ['resistor', 'R4'], ['opamp_diff', 'U1'], ['ground', 'GND']],
    [['VIN', 'VIN.p', 'R1.a'], ['X1', 'R1.b', 'R3.a', 'U1.im'], ['X2', 'R2.b', 'R4.a', 'U1.ip'],
      ['VOUT', 'U1.op', 'R3.b', 'VOUT.p'], ['OM', 'U1.om', 'R4.b'], ['VSS', 'R2.a', 'GND.gnd']],
  );
  // -R3 (R2 + R4) / (2 R1 R2 + R1 R4 + R2 R3), by hand.
  assert.equal(analyze(differential).transfer.equations[0], 'A_v(0) = -\\frac{2 \\, R_{3} \\, \\left(R_{2} + R_{4}\\right)}{2 \\, R_{1} \\, \\left(R_{2} + R_{4}\\right) + 2 \\, R_{2} \\, \\left(R_{1} + R_{3}\\right)}');
  const gmC = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['gm', 'G1'], ['capacitor', 'C1'], ['ground', 'GND']],
    [['VIN', 'VIN.p', 'G1.ip'], ['VOUT', 'G1.op', 'C1.a', 'VOUT.p'], ['VSS', 'G1.im', 'G1.om', 'C1.b', 'GND.gnd']],
  );
  assert.deepEqual(analyze(gmC).transfer.equations, ['A_v(s) = \\frac{G_{m1}}{s \\, C_{1}}']);
  // With a CMFB input, drawn only: the same answers, the pin open or tied.
  const withCmfb = (parts, nets) => build(parts.map(([type, ref]) => [type === 'opamp_diff' ? 'opamp_diff_cmfb' : type === 'gm' ? 'gm_cmfb' : type, ref]), nets);
  const cmfbDiff = withCmfb(
    [['input', 'VIN'], ['output', 'VOUT'], ['resistor', 'R1'], ['resistor', 'R2'], ['resistor', 'R3'], ['resistor', 'R4'], ['opamp_diff', 'U1'], ['ground', 'GND']],
    [['VIN', 'VIN.p', 'R1.a'], ['X1', 'R1.b', 'R3.a', 'U1.im'], ['X2', 'R2.b', 'R4.a', 'U1.ip'],
      ['VOUT', 'U1.op', 'R3.b', 'VOUT.p'], ['OM', 'U1.om', 'R4.b'], ['VSS', 'R2.a', 'GND.gnd']],
  );
  assert.equal(analyze(cmfbDiff).transfer.equations[0], analyze(differential).transfer.equations[0]);
  const cmfbGm = withCmfb(
    [['input', 'VIN'], ['output', 'VOUT'], ['gm', 'G1'], ['capacitor', 'C1'], ['ground', 'GND']],
    [['VIN', 'VIN.p', 'G1.ip'], ['VOUT', 'G1.op', 'C1.a', 'VOUT.p'], ['VSS', 'G1.im', 'G1.om', 'C1.b', 'G1.cmfb', 'GND.gnd']],
  );
  assert.deepEqual(analyze(cmfbGm).transfer.equations, ['A_v(s) = \\frac{G_{m1}}{s \\, C_{1}}']);
});

test('MNA folds an ideal opamp as a nullor and reports its input voltage as an alias', () => {
  // A unity buffer: v_out = v_in, the minus input on the output.
  const elements = [
    { kind: 'voltage-source', id: 'V1', terminals: { a: 'in', b: '0' }, value: 1 },
    { kind: 'opamp', id: 'U1', terminals: { a: 'out', b: '0' }, control: { a: 'in', b: 'out' }, value: 0 },
    { kind: 'resistor', id: 'RL', terminals: { a: 'out', b: '0' }, value: 2 },
  ];
  const system = buildMNA(elements);
  assert.equal(system.nullorReduced, true);
  const solution = solveMNA(system);
  assert.equal(solution.byVariable[0].get('V(out)'), 1);
  // Its inputs both on ground leave the output undetermined.
  assert.throws(() => buildMNA([{ kind: 'opamp', id: 'U2', terminals: { a: 'x', b: '0' }, control: { a: '0', b: '0' }, value: 0 }, { kind: 'resistor', id: 'R', terminals: { a: 'x', b: '0' }, value: 1 }]), /undetermined/);
});


test('loop gain as a return ratio: an opamp\'s T = A beta, a transistor\'s at its g_m', () => {
  const loopOf = (circuit, element, options = {}) => analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', loopGain: { element }, ...options });
  // Ideal: the feedback factor alone (T is infinite).
  const ideal = loopOf(inverting(), 'U1');
  assert.equal(ideal.loop.ok, true, ideal.loop.error);
  assert.equal(ideal.loop.infinite, true);
  assert.deepEqual(ideal.loop.equations, ['\\beta(0) = \\frac{R_{1}}{R_{1} + R_{2}}']);
  assert.deepEqual(loopOf(inverting('finite-gain'), 'U1').loop.equations.slice(0, 2), ['T(0) = \\frac{A_{1} \\, R_{1}}{R_{1} + R_{2}}', '\\beta = \\frac{R_{1}}{R_{1} + R_{2}}']);
  assert.equal(loopOf(inverting('gbw'), 'U1').loop.equations[0], 'T(s) = \\frac{\\omega_{t1} \\, R_{1}}{s \\, \\left(R_{1} + R_{2}\\right)}');
  // A source-degenerated common-source stage, broken at M1's g_m.
  const stage = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['nmos', 'M1'], ['resistor', 'RD'], ['resistor', 'RS'], ['ground', 'GND'], ['supply', 'VDD']],
    [['VIN', 'VIN.p', 'M1.g'], ['VOUT', 'M1.d', 'RD.a', 'VOUT.p'], ['S', 'M1.s', 'RS.a'], ['VSS', 'RS.b', 'GND.gnd'], ['VDD', 'RD.b', 'VDD.p']],
  );
  const degenerated = loopOf(stage, 'M1', { neglectBodyEffect: true });
  assert.deepEqual(degenerated.loop.equations.slice(0, 1), ['T(0) = \\frac{g_{m1} \\, r_{o1} \\, R_{S}}{R_{D} + r_{o1} + R_{S}}']);
  // The adapted report lists it under Loop gain and hands the Bode tab its coefficients.
  const adapted = adaptCombinedReport(loopOf(inverting('gbw'), 'U1'));
  assert.ok(adapted.equationEntries.some((entry) => entry.group === 'loop' && /T\(s\)/.test(entry.result.equation)));
  assert.ok(adapted.reports.loop.exact.numeratorCoefficients);
  // A part off the analyzed circuit says so.
  assert.equal(loopOf(inverting(), 'R1').loop.ok, false);
});

test('a loop gain that does not apply says why, and never fails the port quantities', () => {
  const stage = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['nmos', 'M1'], ['resistor', 'RD'], ['ground', 'GND'], ['supply', 'VDD']],
    [['VIN', 'VIN.p', 'M1.g'], ['VOUT', 'M1.d', 'RD.a', 'VOUT.p'], ['VSS', 'M1.s', 'GND.gnd'], ['VDD', 'RD.b', 'VDD.p']],
  );
  // A plain common-source stage has no feedback at M1: its return ratio is zero.
  const report = analyzeSmallSignalV2(stage, { input: 'VIN', output: 'VOUT', loopGain: { element: 'M1' }, neglectBodyEffect: true });
  assert.equal(report.ok, true, report.error);
  assert.match(report.transfer.equations[0], /A_v/);
  assert.equal(report.loop.ok, false);
  assert.match(report.loop.error, /no feedback loop/);
});

test('a loop gain too large to keep its symbols is solved at the Bode sketch\'s numbers', () => {
  const report = analyzeSmallSignalV2(inverting('gbw'), { input: 'VIN', output: 'VOUT', loopGain: { element: 'U1' }, loopGainOperations: 5 });
  assert.equal(report.loop.ok, true, report.loop.error);
  assert.equal(report.loop.numeric, true);
  // Only s is left: no component symbol in the equation.
  assert.doesNotMatch(report.loop.equations[0], /R_|omega/);
  assert.match(report.loop.equations[0], /T\(s\)/);
  const adapted = adaptCombinedReport(report);
  assert.equal(adapted.reports.loop.numeric, true);
  assert.ok(adapted.equationEntries.some((entry) => entry.group === 'loop' && /numeric/.test(entry.title || entry.label || JSON.stringify(entry))));
  // What it was solved at, for the Values sliders: every symbol, with where it comes from.
  assert.deepEqual([...adapted.reports.loop.parameters].sort(), ['R1', 'R2', '\\omega_{t1}'].sort());
  assert.equal(adapted.reports.loop.provenance.R1.component, 'R1');
});

test('the closed loop splits at the loop\'s element: A_v = A_v_inf T/(1+T) + A_v0/(1+T)', async () => {
  const { buildExactAnalysisPipeline } = await import('../src/core/analysis/pipeline.js');
  const { createRationalOps } = await import('../src/core/analysis/algebra-ops.js');
  const { feedbackParts, returnRatio } = await import('../src/core/analysis/loop-gain.js');
  const loopOf = (circuit, element) => analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', loopGain: { element }, neglectBodyEffect: true });
  // Series feedback: the ideal gain is -R_D/R_S, and nothing gets through with g_m gone.
  const degenerated = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['nmos', 'M1'], ['resistor', 'RD'], ['resistor', 'RS'], ['ground', 'GND'], ['supply', 'VDD']],
    [['VIN', 'VIN.p', 'M1.g'], ['VOUT', 'M1.d', 'RD.a', 'VOUT.p'], ['S', 'M1.s', 'RS.a'], ['VSS', 'RS.b', 'GND.gnd'], ['VDD', 'RD.b', 'VDD.p']],
  );
  const series = loopOf(degenerated, 'M1').loop;
  assert.ok(series.equations.includes('A_v = A_{v\\infty} \\frac{T}{1 + T} \\quad (A_{v0} = 0)'));
  assert.ok(series.equations.includes('A_{v\\infty}(0) = -\\frac{R_{D}}{R_{S}}'));
  // Shunt feedback: -R_F/R_I ideally, and R_F feeds the input straight through.
  const shunt = build(
    [['input', 'VIN'], ['output', 'VOUT'], ['nmos', 'M1'], ['resistor', 'RD'], ['resistor', 'RF'], ['resistor', 'RI'], ['ground', 'GND'], ['supply', 'VDD']],
    [['VIN', 'VIN.p', 'RI.a'], ['G', 'RI.b', 'M1.g', 'RF.a'], ['VOUT', 'M1.d', 'RD.a', 'RF.b', 'VOUT.p'], ['VSS', 'M1.s', 'GND.gnd'], ['VDD', 'RD.b', 'VDD.p']],
  );
  const parallel = loopOf(shunt, 'M1').loop;
  assert.ok(parallel.equations.includes('A_{v\\infty}(0) = -\\frac{R_{F}}{R_{I}}'));
  assert.ok(parallel.equations.some((line) => line.startsWith('A_{v0}(0) = ')));
  // The identity is exact: at any values, the parts rebuild the closed loop.
  const ops = createRationalOps({ variable: 's' });
  const number = (n) => Array.from({ length: n }).reduce((sum) => ops.add(sum, ops.one), ops.zero);
  const values = { gm1: 2, ro1: 7, RD: 3, RF: 5, RI: 11 };
  const pipeline = buildExactAnalysisPipeline(shunt, { input: 'VIN', output: 'VOUT', ops, s: ops.s(), valueOf: (value) => (value?.kind ? value : number(values[value] || 1)), millerApproximation: false, solve: false });
  const parts = feedbackParts(pipeline, 'M1', ops);
  const T = returnRatio(pipeline, 'M1', ops).loop;
  assert.ok(ops.isZero(ops.sub(parts.gain, ops.div(ops.add(ops.mul(parts.ideal, T), parts.direct), ops.add(ops.one, T)))));
  // A finite-gain opamp: its ideal gain is the inverting amplifier's -R_2/R_1; an ideal one has nothing to split.
  assert.ok(loopOf(inverting('finite-gain'), 'U1').loop.equations.includes('A_{v\\infty}(0) = -\\frac{R_{2}}{R_{1}}'));
  assert.equal(loopOf(inverting(), 'U1').loop.split, undefined);
  // The Equations tab lists the split under Loop gain.
  const titles = adaptCombinedReport(loopOf(shunt, 'M1')).equationEntries.filter((entry) => entry.group === 'loop').map((entry) => entry.title);
  assert.deepEqual(titles.slice(-3), ['Gain split at M1', 'DC ideal gain (M1\'s gain infinite)', 'DC direct feedthrough (M1\'s gain zero)']);
});
