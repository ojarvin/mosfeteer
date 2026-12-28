import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSmallSignalV2 } from '../src/core/analysis/engine.js';
import { adaptCombinedReport } from '../src/core/analysis/report-adapter.js';
import { stripProvenanceMarkers, renderExpression } from '../src/core/analysis/present.js';
import { noiseCandidates, noiseRequest } from '../src/core/analysis/noise.js';
import { Circuit } from '../src/core/model.js';
import { smallSignalGoldenCorpus } from './fixtures/small-signal-golden.js';

function fixture(id) {
  return smallSignalGoldenCorpus.find((entry) => entry.id === id);
}

function analyze(id, noise = true, options = {}) {
  const entry = fixture(id);
  return analyzeSmallSignalV2(entry.build(), { ...entry.ports, noise, ...options });
}

function terms(report, key) {
  const row = report.noise.rows.find((entry) => entry.key === key);
  return row ? Object.fromEntries(row.terms.map(({ component, expression }) => [component, renderExpression(expression)])) : null;
}

test('noise requests normalize to thermal and flicker over all or named sources', () => {
  assert.equal(noiseRequest(undefined), null);
  assert.equal(noiseRequest({ thermal: false, flicker: false }), null);
  assert.deepEqual(noiseRequest(true), { sources: null, thermal: true, flicker: true, output: true });
  assert.deepEqual(noiseRequest({ sources: ['M1', 'M1', 'RD'], flicker: false }), { sources: ['M1', 'RD'], thermal: true, flicker: false, output: true });
  assert.equal(noiseRequest({ output: false }).output, false);
  assert.deepEqual(noiseCandidates(fixture('nmos-common-source').build()), ['M1', 'RD']);
});

test('output-referred rows appear only when asked for', () => {
  const inputOnly = analyze('nmos-common-source', { output: false });
  assert.ok(inputOnly.ok && inputOnly.noise.ok);
  assert.deepEqual(inputOnly.noise.rows.map((row) => row.key), ['input-thermal', 'input-flicker']);
  assert.deepEqual(analyze('nmos-common-source').noise.rows.map((row) => row.key),
    ['input-thermal', 'input-flicker', 'output-thermal', 'output-flicker']);
});

test('a common-source stage refers its channel and load noise to the gate', () => {
  const report = analyze('nmos-common-source');
  assert.ok(report.ok && report.noise.ok);
  assert.deepEqual(terms(report, 'input-thermal'), {
    M1: '\\frac{\\gamma}{g_{m1}}',
    RD: '\\frac{1}{g_{m1}^{2} \\, R_{D}}',
  });
  assert.deepEqual(terms(report, 'input-flicker'), { M1: '\\frac{K_{f,n}}{C_{ox} \\, L_{1} \\, W_{1}}' });
  assert.deepEqual(terms(report, 'output-thermal'), {
    M1: '\\gamma \\, g_{m1} \\, \\left(r_{o1} \\parallel R_{D}\\right)^{2}',
    RD: '\\frac{\\left(r_{o1} \\parallel R_{D}\\right)^{2}}{R_{D}}',
  });
  // The flicker weight's own symbols trace back to the device.
  assert.equal(report.symbolProvenance['W_{1}'].component, 'M1');
});

test('degeneration refers its resistor noise as 4kT R_S and cancels common load factors', () => {
  const report = analyze('source-degeneration', { flicker: false });
  assert.deepEqual(terms(report, 'input-thermal'), {
    M1: '\\frac{\\gamma}{g_{m1}}',
    RD: '\\frac{\\left(g_{m1} \\, R_{S} + 1\\right)^{2}}{g_{m1}^{2} \\, R_{D}}',
    RS: 'R_{S}',
  });
  assert.equal(terms(report, 'input-flicker'), null);
});

test('an integrator, infinite gain at DC, still refers its input resistor: 4kT R_1', () => {
  const circuit = new Circuit();
  const nets = { VIN: ['VIN.p', 'R1.a'], X: ['R1.b', 'U1.im', 'C1.a'], VOUT: ['C1.b', 'U1.o', 'VOUT.p'], VSS: ['U1.ip', 'G1.gnd'] };
  [['input', 'VIN'], ['resistor', 'R1'], ['opamp', 'U1'], ['capacitor', 'C1'], ['output', 'VOUT'], ['ground', 'G1']]
    .forEach(([type, refdes], i) => circuit.addComponent(type, { refdes, x: i * 800, y: 0 }));
  for (const [name, refs] of Object.entries(nets)) circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref));
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', noise: { flicker: false } });
  assert.ok(report.ok && report.noise.ok);
  assert.deepEqual(terms(report, 'input-thermal'), { R1: 'R_{1}' });
  assert.deepEqual(report.noise.unreferred, [{ component: 'R1', referral: 'output' }]);
});

test('a cascode device is suppressed by the input device intrinsic gain squared', () => {
  const report = analyze('nmos-cascode', { flicker: false });
  assert.equal(terms(report, 'input-thermal').M2, '\\frac{\\gamma}{g_{m1}^{2} \\, r_{o1}^{2} \\, g_{m2}}');
});

test('a resistive divider refers each resistor exactly', () => {
  const report = analyze('passive-divider');
  assert.deepEqual(terms(report, 'input-thermal'), { R1: 'R_{1}', R2: '\\frac{R_{1}^{2}}{R_{2}}' });
  // Resistors have no flicker noise, so no flicker row appears.
  assert.equal(report.noise.rows.some((row) => row.kind === 'flicker'), false);
});

test('only the selected sources get a noise column', () => {
  const report = analyze('nmos-common-source', { sources: ['RD'] });
  assert.deepEqual(report.noise.sources, ['RD']);
  assert.deepEqual(Object.keys(terms(report, 'input-thermal')), ['RD']);
  assert.equal(report.details.system.rhsCount, 3);
});

test('without a noise request the solve keeps its two port columns', () => {
  const report = analyze('nmos-common-source', false);
  assert.equal(report.noise, undefined);
  assert.equal(report.details.system.rhsCount, 2);
});

test('a generator that cannot reach the ports is reported, not solved', () => {
  const circuit = fixture('passive-divider').build();
  circuit.addComponent('resistor', { refdes: 'RX', x: 800, y: 800 });
  circuit.addComponent('ground', { refdes: 'GX', x: 960, y: 880 });
  circuit.addComponent('supply', { refdes: 'SX', x: 640, y: 720 });
  circuit.connect('RX.a', 'SX.p');
  circuit.connect('RX.b', 'GX.gnd');
  const report = analyzeSmallSignalV2(circuit, { ...fixture('passive-divider').ports, noise: true });
  assert.deepEqual(report.noise.silent, ['RX']);
  assert.match(report.log, /Noise: RX does not reach the output\./);
});

test('the report adapter renders one prefixed row per referral and kind', () => {
  const adapted = adaptCombinedReport(analyze('nmos-common-source', { flicker: false }));
  const titles = adapted.equationEntries.map(({ title }) => title);
  assert.deepEqual(titles.slice(-3), ['Input-referred thermal noise', 'Output thermal noise', 'Noise by device']);
  const row = adapted.equationEntries.find(({ title }) => title === 'Input-referred thermal noise').result;
  assert.equal(row.equation, 'S_{v,in,th} = 4kT\\left(\\frac{\\gamma}{g_{m1}} + \\frac{1}{g_{m1}^{2} \\, R_{D}}\\right)');
  assert.equal(stripProvenanceMarkers(row.equationProvenance.tex), row.equation);
});

test('a single flicker term follows its 1/f prefix with a dot, not parentheses', () => {
  const adapted = adaptCombinedReport(analyze('nmos-common-source', { thermal: false }));
  const row = adapted.equationEntries.find(({ title }) => title === 'Input-referred flicker noise').result;
  assert.equal(row.equation, 'S_{v,in,1/f} = \\frac{1}{f} \\cdot \\frac{K_{f,n}}{C_{ox} \\, L_{1} \\, W_{1}}');
});

test('a triode device contributes the thermal noise of its r_ds', () => {
  const entry = fixture('nmos-common-source');
  const report = analyzeSmallSignalV2(entry.build(), { ...entry.ports, noise: { flicker: false }, deviceRegions: { M1: { region: 'triode' } } });
  assert.ok(report.ok);
  // A triode M1 has no gain, so nothing refers to its gate; the output row stays.
  assert.equal(terms(report, 'input-thermal'), null);
  assert.ok(terms(report, 'output-thermal').M1);
});

test('factors every term shares move in front of the sum, with 1/f in a flicker row', () => {
  const entry = smallSignalGoldenCorpus.find(({ id }) => id === 'current-mirror-load');
  const adapted = adaptCombinedReport(analyzeSmallSignalV2(entry.build(), { ...entry.ports, noise: true }));
  const equation = (title) => adapted.equationEntries.find((candidate) => candidate.title === title).result;
  assert.equal(equation('Input-referred thermal noise').equation,
    'S_{v,in,th} \\approx 4kT \\frac{\\gamma}{g_{m1}}\\left(1 + \\frac{g_{m2}}{g_{m1}} + \\frac{g_{m2}^{2}}{g_{m1} \\, g_{m3}}\\right)');
  assert.match(equation('Output flicker noise').equation, /^S_\{v,out,1\/f\} \\approx \\frac\{g_\{m3\}\^\{2\} \\, r_\{o3\}\^\{2\}\}\{C_\{ox\} \\, f\}\\left\(/);
  for (const title of ['Input-referred thermal noise', 'Output flicker noise']) {
    const row = equation(title);
    assert.equal(stripProvenanceMarkers(row.equationProvenance.tex), row.equation);
  }
  // The exact equation keeps one unfactored term per generator.
  assert.match(equation('Input-referred thermal noise').exactEquation, /^S_\{v,in,th\} = 4kT\\left\(/);
});

test('the per-device table sets each generator term beside the others, for the panel only', () => {
  const entry = smallSignalGoldenCorpus.find(({ id }) => id === 'source-degeneration');
  const adapted = adaptCombinedReport(analyzeSmallSignalV2(entry.build(), { ...entry.ports, noise: true }));
  const table = adapted.equationEntries.find(({ title }) => title === 'Noise by device');
  assert.equal(table.group, 'noise');
  assert.equal(table.result.equation, undefined);
  const { referrals, kinds, headers, rows } = table.result.table;
  assert.deepEqual(referrals, ['input', 'output']);
  assert.deepEqual(kinds, ['thermal', 'flicker']);
  assert.equal(headers['input-thermal'], '\\frac{S_{v,in,th}}{4kT}');
  assert.equal(headers['output-flicker'], 'f \\cdot S_{v,out,1/f}');
  assert.deepEqual(rows.map(({ component }) => component), ['M1', 'RD', 'RS']);
  const rs = rows.find(({ component }) => component === 'RS');
  assert.equal(rs.cells['input-thermal'].tex, 'R_{S}');
  assert.equal(rs.cells['input-flicker'], undefined);
  assert.equal(stripProvenanceMarkers(rs.cells['input-thermal'].provenance.tex), 'R_{S}');
});

test('a capacitor changes no noise density: the input referral is the ratio of the two low-frequency limits', async () => {
  const { Circuit } = await import('../src/core/model.js');
  const { runCommand } = await import('../src/core/commands.js');
  const build = (drawingOnly) => {
    const circuit = new Circuit();
    [['nmos', 'M1'], ['pmos', 'M2'], ['capacitor', 'CL'], ['capacitor', 'CC'], ['supply', 'VDD'], ['ground', 'GND'], ['input', 'VIN'], ['input', 'VB'], ['output', 'VOUT']]
      .forEach(([type, refdes], i) => circuit.addComponent(type, { refdes, x: i * 400, y: 0 }));
    const net = (name, ...refs) => { circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref)); };
    net('VIN', 'VIN.p', 'M1.g', 'CC.a');
    net('VB', 'VB.p', 'M2.g');
    net('VOUT', 'M1.d', 'M2.d', 'CL.a', 'CC.b', 'VOUT.p');
    net('GND', 'M1.s', 'CL.b', 'GND.gnd');
    net('VDD', 'M2.s', 'VDD.p');
    if (drawingOnly) runCommand(circuit, 'drawing-only CL,CC on');
    return circuit;
  };
  const rows = (circuit) => {
    const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', acGrounds: ['VB'], noise: true, neglectBodyEffect: true });
    assert.equal(report.noise.ok, true, report.noise.error);
    return report.noise.rows.map((row) => [row.key, row.terms.map(({ component, exactExpression }) => [component, renderExpression(exactExpression)])]);
  };
  // C_C feeds the input through to the output: the gain has a zero, and the referral divides by it only at s = 0.
  assert.deepEqual(rows(build(false)), rows(build(true)));
});

test('a five-transistor OTA refers its noise to the input as in a textbook: no r_o, no common factor', () => {
  const circuit = new Circuit();
  const nets = {
    VIN: ['VIN.p', 'M1.g'], VB: ['VB.p', 'M2.g'], VT: ['VT.p', 'M5.g'], T: ['M1.s', 'M2.s', 'M5.d'], X: ['M1.d', 'M3.d', 'M3.g', 'M4.g'],
    VOUT: ['VOUT.p', 'M2.d', 'M4.d', 'CL.a'], VSS: ['GND.gnd', 'M5.s', 'CL.b'], VDD: ['VDD.p', 'M3.s', 'M4.s'],
  };
  [['input', 'VIN'], ['output', 'VOUT'], ['ground', 'GND'], ['supply', 'VDD'], ['supply', 'VB'], ['supply', 'VT'], ['nmos', 'M1'], ['nmos', 'M2'],
    ['pmos', 'M3'], ['pmos', 'M4'], ['nmos', 'M5'], ['capacitor', 'CL']]
    .forEach(([type, refdes], i) => circuit.addComponent(type, { refdes, x: i * 800, y: 0 }));
  for (const [name, refs] of Object.entries(nets)) circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref));
  const report = analyzeSmallSignalV2(circuit, { input: 'VIN', output: 'VOUT', neglectBodyEffect: true, highIntrinsicGain: true, noise: { flicker: false, output: false } });
  assert.ok(report.ok && report.noise.ok);
  const shared = 'g_{m1}^{2} \\, g_{m2}^{2} \\, \\left(g_{m3} + g_{m4}\\right)^{2}';
  const pair = '\\left(g_{m1} + g_{m2}\\right)^{2}';
  assert.deepEqual(terms(report, 'input-thermal'), {
    M1: '\\frac{\\gamma}{g_{m1}}',
    M2: '\\frac{\\gamma}{g_{m2}}',
    M3: `\\frac{g_{m4}^{2} \\, \\gamma \\, g_{m3} \\, ${pair}}{${shared}}`,
    M4: `\\frac{g_{m3}^{2} \\, \\gamma \\, g_{m4} \\, ${pair}}{${shared}}`,
    // The tail's noise is common to the two sides: a matched pair and mirror cancel it.
    M5: `\\frac{\\gamma \\, g_{m5} \\, \\left(-g_{m2} \\, g_{m3} + g_{m1} \\, g_{m4}\\right)^{2}}{${shared}}`,
  });
});
