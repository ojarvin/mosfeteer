import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { adaptCombinedReport } from '../src/core/analysis/report-adapter.js';
import { rationalMultiply, substituteRational, integer } from '../src/core/analysis/rational.js';

/** Two common-source stages, R_M and C_M from the second gate to its drain, C_L at the output. */
function twoStage() {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add resistor R1 --at 0 -200 --rot 90', 'add nmos M2 --at 600 0', 'add resistor R2 --at 600 -200 --rot 90',
    'add resistor RM --at 280 -400', 'add capacitor CM --at 440 -400', 'add capacitor CL --at 800 160 --rot 90', 'add supply VDD --at 300 -480', 'add ground GND --at 300 320',
    'add input VIN --at -280 0', 'add output VOUT --at 960 -80',
    'connect VIN.p M1.g', 'connect M1.d R1.b M2.g RM.a --name V_{X}', 'connect RM.b CM.a', 'connect M2.d R2.b CM.b CL.a VOUT.p', 'connect M1.s M2.s CL.b GND.gnd', 'connect R1.a R2.a VDD.p']) runCommand(circuit, line);
  return circuit;
}

test('a cascade shows each stage: its gain, the impedance at its node as parallel branches, and the poles there', () => {
  const report = analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT', dominantPole: true });
  assert.equal(report.ok, true, report.error || '');
  assert.equal(report.stages.length, 2);
  const gui = adaptCombinedReport(report);
  const rows = Object.fromEntries(gui.equationEntries.filter((entry) => entry.group === 'stages').map((entry) => [entry.title, entry.result.equation]));
  assert.deepEqual(Object.keys(rows), [
    'Stage 1, VIN to V_{X}', 'Impedance at V_{X}', 'Poles at V_{X}',
    'Stage 2, V_{X} to VOUT', 'Impedance at VOUT', 'Poles at VOUT', 'Zeros of stage 2',
    'Voltage gain, from the stages',
  ]);
  assert.equal(rows['Stage 1, VIN to V_{X}'], 'A_{1}(s) = -g_{m1} \\, Z_{X}(s),\\quad A_{1}(0) = -g_{m1} \\, \\left(r_{o1} \\parallel R_{1}\\right)');
  assert.equal(rows['Stage 2, V_{X} to VOUT'], 'A_{2}(s) \\approx -g_{m2} \\, Z_{VOUT}(s),\\quad A_{2}(0) \\approx -g_{m2} \\, \\left(r_{o2} \\parallel R_{2}\\right)');
  // The node's branches: its own resistors, the load capacitor, and the Miller shunt.
  assert.match(rows['Impedance at VOUT'], /^Z_\{VOUT\}\(s\) \\approx r_\{o2\} \\parallel R_\{2\} \\parallel \\frac\{1\}\{s \\, C_\{L\}\} \\parallel /);
  // The Miller shunt at the gate node, and its pole, in textbook form.
  assert.equal(rows['Impedance at V_{X}'], 'Z_{X}(s) = r_{o1} \\parallel R_{1} \\parallel \\frac{s \\, C_{M} \\, R_{M} + 1}{s \\, C_{M} \\, \\left(1 + g_{m2} \\, \\left(r_{o2} \\parallel R_{2}\\right)\\right)}');
  assert.equal(rows['Poles at V_{X}'], 'p_{0} = -\\frac{1}{C_{M} \\, \\left(\\left(1 + g_{m2} \\, \\left(r_{o2} \\parallel R_{2}\\right)\\right) \\, \\left(r_{o1} \\parallel R_{1}\\right) + R_{M}\\right)}');
  // Two poles at the output, split, with their condition.
  // One zero, of the current through the R_M C_M bridge: g_m2 = 1/(R_M + 1/(s C_M)).
  // The Miller shunts' own zero -1/(C_M R_M) is in no node of the real circuit.
  assert.equal(rows['Zeros of stage 2'], 'z_{0} = \\frac{g_{m2}}{C_{M} \\, \\left(-g_{m2} \\, R_{M} + 1\\right)}');
  // Numbered on from the gate node's p_0.
  assert.match(rows['Poles at VOUT'], /^p_\{1\} \\approx .*,\\quad p_\{2\} \\approx .* \\quad \(\|p_\{1\}\| \\ll \|p_\{2\}\|\)$/);
  // The stage rows give the poles and zeros of A_v, each at its node: no overall rows.
  const titles = gui.equationEntries.map((entry) => entry.title);
  assert.equal(titles.includes('Poles'), false);
  assert.equal(titles.includes('Zeros'), false);
  assert.equal(rows['Voltage gain, from the stages'], 'A_v(s) = A_{1}(s) \\, A_{2}(s)');
  // The stage gains multiply to A_v(0).
  const [first, second] = report.stages.map((stage) => stage.gainDc);
  const product = rationalMultiply(first, second);
  const av0 = report.transfer.dc.value;
  const at = (value) => substituteRational(value, new Map([['gm1', integer(3)], ['gm2', integer(5)], ['ro1', integer(7)], ['ro2', integer(11)], ['R1', integer(13)], ['R2', integer(17)]]));
  assert.deepEqual(at(product), at(av0));
});

test('a single stage has no stage rows: the stage is A_v itself', () => {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add resistor RD --at 0 -200 --rot 90', 'add supply VDD --at 0 -400', 'add ground GND --at 0 200',
    'add input VIN --at -280 0', 'add output VOUT --at 280 -80', 'connect VIN.p M1.g', 'connect M1.d RD.b VOUT.p', 'connect M1.s GND.gnd', 'connect RD.a VDD.p']) runCommand(circuit, line);
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT' });
  assert.equal(report.stages, undefined);
  assert.equal(adaptCombinedReport(report).equationEntries.some((entry) => entry.group === 'stages'), false);
});

/** A 5T OTA and a common-source second stage; with `bridge`, R_M and C_M from V_O1 to the output. */
function twoStageOta({ bridge = false } = {}) {
  const circuit = new Circuit();
  for (const line of ['add pmos M8 --at 800 0', 'add pmos M10 --at 1600 0', 'add pmos M1 --at 400 400', 'add pmos M2 --at 1200 400',
    'add nmos M3 --at 400 1000', 'add nmos M4 --at 1200 1000', 'add nmos M5 --at 1600 1000',
    'add supply VDD --at 800 -400', 'add supply VB --at 1200 -400', 'add ground GND --at 800 1600',
    'add input VINN --at 0 400', 'add input VINP --at 2000 400', 'add output VOUT --at 3200 600',
    'connect M8.s M10.s VDD.p', 'connect M8.g M10.g VB.p', 'connect M8.d M1.s M2.s --name V_{T}', 'connect VINN.p M1.g', 'connect VINP.p M2.g',
    ...(bridge ? ['add resistor RM --at 2000 600', 'add capacitor CM --at 2400 600'] : []),
    'connect M1.d M3.d M3.g M4.g --name V_{M}',
    ...(bridge
      ? ['connect M2.d M4.d M5.g RM.a --name V_{O1}', 'connect RM.b CM.a', 'connect CM.b M10.d M5.d VOUT.p']
      : ['connect M2.d M4.d M5.g --name V_{O1}', 'connect M10.d M5.d VOUT.p']),
    'connect M3.s M4.s M5.s GND.gnd']) runCommand(circuit, line);
  return circuit;
}

// The tail, M1, and the diode with r_o -> infinity, as a textbook takes them for G_m.
const OTA_DEVICES = { M8: { neglectChannelLengthModulation: true }, M1: { neglectChannelLengthModulation: true }, M3: { neglectChannelLengthModulation: true } };

test('a differential pair with a mirror load is a stage: its transadmittance, and A_v(0) as the product of the stages', () => {
  const report = analyzeSmallSignalV2(twoStageOta(), { input: 'VINP', output: 'VOUT', devices: OTA_DEVICES });
  assert.equal(report.ok, true, report.error || '');
  const gui = adaptCombinedReport(report);
  const rows = Object.fromEntries(gui.equationEntries.map((entry) => [entry.title, entry.result.equation]));
  // The pair's G_m with mismatch: -g_m when the pair and the mirror match. No s in a DC circuit.
  assert.match(rows['Stage 1, VINP to V_{O1}'], /^A_\{1\} \\approx -\\frac\{g_\{m1\} \\, g_\{m2\} \\, \\left\(g_\{m3\} \+ g_\{m4\}\\right\)\}\{g_\{m3\} \\, \\left\(g_\{m1\} \+ g_\{m2\}\\right\)\} \\, Z_\{O1\} \\approx /);
  assert.equal(rows['Voltage gain, from the stages'], 'A_v = A_{1} \\, A_{2}');
  // V_O1 is coupled to the tail: its impedance is the block's, not r_o2 || r_o4 alone. With
  // g_m2 = 2 g_m1, a matched mirror, and each r_o 1000, the stage gain is -800, as a node solve gives.
  const at = (value, values) => substituteRational(value, new Map(Object.entries(values).map(([name, v]) => [name, integer(v)])));
  const mismatch = { gm1: 1, gm2: 2, gm3: 1, gm4: 1, ro2: 1000, ro4: 1000 };
  assert.deepEqual(at(report.stages[0].gainDc, mismatch), at(integer(-800), {}));
  // Matched, it is -g_m (r_o2 || r_o4).
  assert.deepEqual(at(report.stages[0].gainDc, { gm1: 1, gm2: 1, gm3: 1, gm4: 1, ro2: 1000, ro4: 3000 }), at(integer(-750), {}));
});

test('a broken loop shows its stages: each gain T_k, T = -T_1 T_2, and T(0) as minus the product of their DC gains', () => {
  const report = analyzeSmallSignalV2(twoStageOta(), { input: 'VINP', output: 'VOUT', devices: OTA_DEVICES, loopGain: { at: 'VOUT to VINN' } });
  assert.equal(report.ok, true, report.error || '');
  assert.equal(report.loop.stages.length, 2);
  const gui = adaptCombinedReport(report);
  const rows = Object.fromEntries(gui.equationEntries.map((entry) => [entry.title, entry.result.equation]));
  assert.match(rows['Loop stage 1, VINN to V_{O1}'], /^T_\{1\} \\approx \\frac\{g_\{m1\} \\, g_\{m2\}/);
  assert.equal(rows['Loop stage 2, V_{O1} to VOUT'], 'T_{2} = -g_{m5} \\, Z_{VOUT} = -g_{m5} \\, \\left(r_{o5} \\parallel r_{o10}\\right)');
  assert.equal(rows['Loop gain, from the stages'], 'T = -T_{1} \\, T_{2}');
  // The forward stages show these nodes already: no second impedance row.
  assert.equal(Object.keys(rows).some((title) => title.endsWith(', in the loop')), false);
  // From V_INN, the pair's gain has the same size as from V_INP: T(0) is A_v(0).
  const at = (value) => substituteRational(value, new Map(Object.entries({ gm1: 1, gm2: 2, gm3: 3, gm4: 1, gm5: 5, ro2: 7, ro4: 11, ro5: 13, ro10: 17 }).map(([name, v]) => [name, integer(v)])));
  const loopDc = report.loop.stages.reduce((value, stage) => rationalMultiply(value, stage.gainDc), integer(-1));
  const forwardDc = report.stages.reduce((value, stage) => rationalMultiply(value, stage.gainDc), integer(1));
  assert.deepEqual(at(loopDc), at(forwardDc));
});

test('without the Miller split, a stage coupled through C_M shows the poles and the one zero of the whole stage, at its nodes', () => {
  const circuit = twoStageOta({ bridge: true });
  // The tail at AC ground, as a half circuit: the mirror is a stage of its own.
  const report = analyzeSmallSignalV2(circuit, { input: 'VINP', output: 'VOUT', acGrounds: ['V_{T}'], devices: OTA_DEVICES, millerApproximation: false, loopGain: { at: 'VOUT to VINN' } });
  assert.equal(report.ok, true, report.error || '');
  const gui = adaptCombinedReport(report);
  const titles = gui.equationEntries.map((entry) => entry.title);
  const coupled = report.loop.stages.find((stage) => stage.coupledNames);
  assert.ok(coupled, 'a coupled loop stage');
  assert.equal(coupled.coupledNames.at(-1), 'VOUT', 'its output node last');
  const poles = titles.find((title) => title.startsWith('Poles of stage'));
  const zeros = titles.find((title) => title.startsWith('Zeros of stage'));
  assert.ok(poles && zeros, JSON.stringify(titles));
  // No pole is placed at one node of the coupled block alone.
  assert.equal(titles.some((title) => title === 'Poles at VOUT, in the loop'), false);
  // The one zero: the current through R_M and C_M against g_m5.
  assert.equal(gui.equationEntries.find((entry) => entry.title === zeros).result.equation, 'z_{0} = \\frac{g_{m5}}{C_{M} \\, \\left(-g_{m5} \\, R_{M} + 1\\right)}');
});

test('a node named with a bare _ keeps it as a character in its impedance symbol', () => {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add resistor R1 --at 0 -200 --rot 90', 'add nmos M2 --at 600 0', 'add resistor R2 --at 600 -200 --rot 90',
    'add supply VDD --at 300 -480', 'add ground GND --at 300 320', 'add input VIN --at -280 0', 'add output VOUT --at 960 -80',
    'connect VIN.p M1.g', 'connect M1.d R1.b M2.g --name MID_NODE', 'connect M2.d R2.b VOUT.p', 'connect M1.s M2.s GND.gnd', 'connect R1.a R2.a VDD.p']) runCommand(circuit, line);
  const gui = adaptCombinedReport(analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT' }));
  const row = gui.equationEntries.find((entry) => entry.title === 'Impedance at MID_NODE');
  assert.ok(row, gui.equationEntries.map((entry) => entry.title).join(' | '));
  assert.match(row.result.equation, /^Z_\{MID\\_NODE\} /);
});

test('a transfer function of two poles reads N(s)/D(s), its numerator and denominator rows by powers of s', () => {
  const report = analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT', millerApproximation: false });
  assert.equal(report.ok, true, report.error || '');
  const rows = Object.fromEntries(adaptCombinedReport(report).equationEntries.map((entry) => [entry.title, entry.result.equation]));
  assert.match(rows['AC voltage gain'], /^A_v\(s\) \\(approx|=) \\frac\{N_\{A_v\}\(s\)\}\{D_\{A_v\}\(s\)\}$/);
  // Highest power first, each coefficient in parentheses when it is a sum.
  assert.match(rows['Denominator of A_v'], /^D_\{A_v\}\(s\) = (.*\\left\()?s\^\{2\} \\, .* \+ s \\, .* \+ /);
  assert.match(rows['Numerator of A_v'], /^N_\{A_v\}\(s\) = .*s \\, C_\{M\}/);
});

/** A stage over three coupled nodes, as a class-AB output: M2 drives V_A, R_AB floats from V_A to
 *  V_B, M3 and M4 from V_A and V_B drive VOUT, C_C1 and C_C2 from V_A and V_B to VOUT. */
function coupledOutput() {
  const circuit = new Circuit();
  for (const line of [
    'add nmos M1 --at 0 0', 'add resistor R1 --at 0 -200 --rot 90',
    'add nmos M2 --at 400 0', 'add resistor RAB --at 600 -320', 'add resistor RA --at 400 -200 --rot 90', 'add resistor RB --at 800 -200 --rot 90',
    'add nmos M3 --at 1200 0', 'add nmos M4 --at 1200 400', 'add resistor R3 --at 1400 -200 --rot 90', 'add capacitor CL --at 1600 160 --rot 90',
    'add capacitor CC1 --at 900 -480', 'add capacitor CC2 --at 900 -640',
    'add supply VDD --at 600 -800', 'add ground GND --at 600 800', 'add input VIN --at -280 0', 'add output VOUT --at 1800 -80',
    'connect VIN.p M1.g', 'connect M1.d R1.b M2.g --name V_{X}', 'connect M2.d RA.b RAB.a M3.g CC1.a --name V_{A}', 'connect RAB.b RB.b M4.g CC2.a --name V_{B}',
    'connect M3.d M4.d R3.b CC1.b CC2.b CL.a VOUT.p', 'connect M1.s M2.s M3.s M4.s CL.b GND.gnd', 'connect R1.a RA.a RB.a R3.a VDD.p',
  ]) runCommand(circuit, line);
  return circuit;
}

test('a stage over three coupled nodes has the poles and zeros of its block: three capacitors, three poles', () => {
  const report = analyzeSmallSignalV2(coupledOutput(), { input: 'VIN', output: 'VOUT', neglectBodyEffect: true, millerApproximation: false });
  assert.equal(report.ok, true, report.error || '');
  const rows = Object.fromEntries(adaptCombinedReport(report).equationEntries.map((entry) => [entry.title, entry.result.equation]));
  const roots = (title) => [...new Set(rows[title].match(/[pz]_\{[\d,]+\}/g))];
  // Two feedforward paths through C_C1 and C_C2: two zeros, not the four of g_m Z multiplied out.
  // The pair of one quadratic formula is one equation with a plus-minus sign.
  assert.deepEqual(roots('Zeros of stage 2, at V_{A}, V_{B} and VOUT'), ['z_{0,1}']);
  assert.match(rows['Zeros of stage 2, at V_{A}, V_{B} and VOUT'], /^z_\{0,1\} = \\frac\{[^]*\\pm \\sqrt\{/);
  assert.doesNotMatch(rows['Zeros of stage 2, at V_{A}, V_{B} and VOUT'], /\\quad/);
  assert.deepEqual(roots('Poles of stage 2, at V_{A}, V_{B} and VOUT'), ['p_{0}', 'p_{1}', 'p_{2}']);
});

test('without the dominant-pole approximation a stage shows its exact poles: two at a node are one pair with plus-minus', () => {
  const gui = adaptCombinedReport(analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT', dominantPole: false }));
  const rows = Object.fromEntries(gui.equationEntries.map((entry) => [entry.title, entry.result.equation]));
  assert.match(rows['Poles at VOUT'], /^p_\{1,2\} = \\frac\{.*\\pm \\sqrt\{/);
  assert.ok(!gui.assumptions.includes('dominant-pole approximation'));
});


test('the rows of N(s) and D(s): a minus sign in front of a sum is of the whole sum', () => {
  // A lead network, R1 || C1 into R2: G_m = -(1 + s R1 C1) / (R1 + R2 + s C1 R1 R2).
  const circuit = new Circuit();
  for (const [type, refdes] of [['input', 'VIN'], ['output', 'VOUT'], ['resistor', 'R1'], ['resistor', 'R2'], ['capacitor', 'C1']]) circuit.addComponent(type, { refdes, x: circuit.components.size * 400, y: 0 });
  for (const [name, ...refs] of [['VIN', 'VIN.p', 'R1.a', 'C1.a'], ['A', 'R1.b', 'C1.b', 'R2.a'], ['VOUT', 'R2.b', 'VOUT.p']]) circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref));
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', transferFunctions: ['Gm'] });
  const rows = Object.fromEntries(adaptCombinedReport(report).equationEntries.map((entry) => [entry.title, entry.result.equation]));
  assert.equal(rows['Numerator of G_m'], 'N_{G_m}(s) = -\\left(s \\, C_{1} \\, R_{1} + 1\\right)');
  assert.equal(rows['DC transconductance'], 'G_m(0) = -\\frac{1}{R_{1} + R_{2}}');
});

test('the rows of N(s) and D(s): a constant numerator is one value, and a sum beside a power of s is in parentheses', () => {
  const circuit = new Circuit();
  for (const line of ['add nmos M1 --at 0 0', 'add resistor R1 --at -320 0', 'add resistor R2 --at 0 -200 --rot 90', 'add nmos M2 --at 600 0', 'add resistor R3 --at 600 -200 --rot 90',
    'add capacitor C1 --at -200 160 --rot 90', 'add capacitor C2 --at 280 160 --rot 90', 'add capacitor C3 --at 800 160 --rot 90', 'add supply VDD --at 300 -480', 'add ground GND --at 300 320',
    'add input VIN --at -600 0', 'add output VOUT --at 960 -80',
    'connect VIN.p R1.a', 'connect R1.b M1.g C1.a', 'connect M1.d R2.b M2.g C2.a', 'connect M2.d R3.b C3.a VOUT.p', 'connect M1.s M2.s C1.b C2.b C3.b GND.gnd', 'connect R2.a R3.a VDD.p']) runCommand(circuit, line);
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', highIntrinsicGain: false, dominantPole: false, millerApproximation: false });
  assert.equal(report.ok, true, report.error || '');
  const rows = Object.fromEntries(adaptCombinedReport(report, { nameSubexpressions: false }).equationEntries.map((entry) => [entry.title, entry.result.equation]));
  assert.equal(rows['Numerator of A_v'], 'N_{A_v}(s) = g_{m1} \\, r_{o1} \\, g_{m2} \\, r_{o2} \\, R_{2} \\, R_{3}');
  const denominator = rows['Denominator of A_v'];
  // Outside all parentheses, each + is before a power of s or the constant term.
  let depth = 0;
  const pieces = [''];
  for (const c of denominator.split(' = ')[1]) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (c === '+' && !depth) pieces.push('');
    else pieces[pieces.length - 1] += c;
  }
  assert.deepEqual(pieces.map((piece) => /^\s*(s(?:\^\{\d\})?) /.exec(piece)?.[1] ?? '1').slice(0, 3), ['s^{3}', 's^{2}', 's'], denominator);
});
