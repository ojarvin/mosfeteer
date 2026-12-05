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
  const report = analyzeSmallSignalV2(twoStage(), { input: 'VIN', output: 'VOUT' });
  assert.equal(report.ok, true, report.error || '');
  assert.equal(report.stages.length, 2);
  const gui = adaptCombinedReport(report);
  const rows = Object.fromEntries(gui.equationEntries.filter((entry) => entry.group === 'stages').map((entry) => [entry.title, entry.result.equation]));
  assert.deepEqual(Object.keys(rows), [
    'Stage 1, VIN to V_{X}', 'Impedance at V_{X}', 'Poles at V_{X}', 'Zeros at V_{X}',
    'Stage 2, V_{X} to VOUT', 'Impedance at VOUT', 'Poles at VOUT', 'Zeros at VOUT',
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
  assert.match(rows['Poles at VOUT'], /^p_\{0\} \\approx .*,\\quad p_\{1\} \\approx .* \\quad \(\|p_\{0\}\| \\ll \|p_\{1\}\|\)$/);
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
