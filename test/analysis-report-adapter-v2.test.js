import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { adaptCombinedReport } from '../src/core/analysis/report-adapter.js';
import { runCommand } from '../src/core/commands.js';

/** A low-pass: R1 from the input to the output, C1 from there to ground. */
function lowPass(options = {}) {
  const circuit = new Circuit();
  for (const line of ['add input VIN --at -240 0', 'add output VOUT --at 400 0', 'add resistor R1 --at 0 0', 'add capacitor C1 --at 240 160',
    'add ground GND --at 240 400', 'connect VIN.p R1.a', 'connect R1.b C1.a VOUT.p', 'connect C1.b GND.gnd']) runCommand(circuit, line);
  return analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', ...options });
}

test('maps the responses, their DC values, the zero-based roots, and the ports', () => {
  const v2 = lowPass();
  const report = adaptCombinedReport(v2);
  assert.equal(report.ok, true, report.error);
  assert.equal(report.complete, true);
  assert.equal(report.reports.transfer.equation, 'A_v(s) = \\frac{1}{s \\, C_{1} \\, R_{1} + 1}');
  assert.equal(report.dcGain.equation, 'A_v(0) = 1');
  assert.deepEqual(report.equationEntries.map(({ title }) => title), [
    'Ports', 'AC input impedance', 'DC input impedance', 'AC output impedance', 'DC output impedance',
    'AC voltage gain', 'DC voltage gain', 'Poles',
  ]);
  assert.equal(report.equationEntries.at(-1).result.equation, 'p_{0} = -\\frac{1}{C_{1} \\, R_{1}}');
  assert.deepEqual(report.input, v2.context.input);
  assert.deepEqual(report.outputPort, v2.context.output);
  assert.equal(report.smallSignalNetlist, v2.smallSignalNetlist);
});

test('a failed analysis is three explicit failures', () => {
  const report = adaptCombinedReport(lowPass({ input: 'NOPE' }));
  assert.equal(report.ok, false);
  assert.equal(report.complete, false);
  for (const quantity of ['input', 'output', 'transfer']) {
    assert.equal(report.reports[quantity].ok, false);
    assert.equal(report.reports[quantity].error, 'unknown input net "NOPE"');
  }
});

test('carries network-pre-reduction parallel notation through to the legacy shape the GUI actually renders', () => {
  // web/main.js calls exactly this combination — adaptCombinedReport() has
  // its own, separate equation-rendering path from engine.js's own report
  // fields, and previously threaded neither the single `equivalence` nor
  // the `equivalences` table into it, so `\|` never reached the app despite
  // being present on `analyzeSmallSignalV2`'s own return value.
  const circuit = new Circuit();
  circuit.addComponent('input', { refdes: 'VIN', x: -240, y: 0 });
  circuit.addComponent('output', { refdes: 'VOUT', x: 240, y: 0 });
  circuit.addComponent('nmos', { refdes: 'M1', x: 0, y: 0 });
  circuit.addComponent('resistor', { refdes: 'RD', x: 0, y: -160 });
  circuit.addComponent('ground', { refdes: 'GND', x: 160, y: 160 });
  circuit.connect('VIN.p', 'M1.g');
  circuit.connect('M1.d', 'RD.a', 'VOUT.p');
  circuit.connect('M1.s', 'RD.b', 'GND.gnd');

  const v2 = analyzeSmallSignalV2(circuit, { input: 'VIN.p', output: 'VOUT.p' });
  assert.equal(v2.ok, true, v2.error);
  const legacy = adaptCombinedReport(v2);
  assert.equal(legacy.dcOutputImpedance.equation, 'Z_{out}(0) = r_{o1} \\parallel R_{D}');
  const outputEntry = legacy.equationEntries.find(({ title }) => title === 'DC output impedance');
  assert.equal(outputEntry.result.equation, 'Z_{out}(0) = r_{o1} \\parallel R_{D}');
});

test('does not mutate the v2 report while producing the legacy shape', () => {
  const input = lowPass();
  const before = JSON.stringify(input, (_, value) => typeof value === 'bigint' ? `${value}n` : value);
  adaptCombinedReport(input);
  const after = JSON.stringify(input, (_, value) => typeof value === 'bigint' ? `${value}n` : value);
  assert.equal(after, before);
});
