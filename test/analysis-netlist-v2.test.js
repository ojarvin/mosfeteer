import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeSmallSignalNetlist } from '../src/core/analysis/netlist.js';

const names = { VIN: 'VIN', VOUT: 'VOUT', N5: 'VS', N6: 'VB' };
const describe = (primitives) => describeSmallSignalNetlist(primitives, {
  acGroundIds: new Set(['N8', 'N9']),
  nodeNames: new Map([...Object.entries(names), ['N8', 'VSS'], ['N9', 'VDD']]),
});
const branch = (id, kind, a, b, value, metadata = {}) => ({ kind, id, terminals: { a, b }, value, metadata: { component: id.split('.')[0], ...metadata } });
const source = (id, a, b, controlA, controlB, value, metadata) => ({ ...branch(id, 'vccs', a, b, value, metadata), control: { a: controlA, b: controlB } });

test('each element kind has its own line, with the actual net names', () => {
  const { text } = describe([
    branch('R1.resistor', 'resistor', 'VIN', 'N1', 'R1'),
    branch('C1.capacitor', 'capacitor', 'N1', '@AC_GROUND', 'C1'),
    branch('L1.inductor', 'inductor', 'VIN', 'N1', 'L1'),
    branch('V1.voltage-source', 'voltage-source', 'VIN', 'N8', 0),
    branch('I1.current-source', 'current-source', 'N1', 'N8', 0),
    branch('M1.ro', 'resistor', 'VOUT', 'N8', 'ro1', { device: 'mos' }),
    branch('M2.rds', 'resistor', 'VOUT', 'N8', 'rds2', { device: 'mos', model: 'triode' }),
    branch('D1.rd', 'resistor', 'VOUT', 'N8', 'rd1', { device: 'diode' }),
    source('M1.gm', 'VOUT', 'N8', 'VIN', 'N8', 'gm1'),
    source('M2.gm', 'VOUT', 'N9', 'VIN', 'N9', 'gm2'),
  ]);
  for (const line of ['R_R1 V_{IN} N1 R_{1}', 'C_C1 N1 0 C_{1}', 'L_L1 V_{IN} N1 L_{1}', 'V_V1 V_{IN} 0 0', 'I_I1 N1 0 0',
    'RO_M1 V_{OUT} 0 r_{o1}', 'RDS_M2 V_{OUT} 0 r_{ds2}', 'RD_D1 V_{OUT} 0 r_{d1}', '* G_M1 current: g_{m1}(V_{IN}-0)',
    'G_M1 V_{OUT} 0 V_{IN} 0 g_{m1}', 'G_M2 V_{OUT} 0 V_{IN} 0 g_{m2}']) assert.ok(text.split('\n').includes(line), `${line} in\n${text}`);
});

test('an implicit bulk on a moving source has a note, an explicit one has none', () => {
  const implicit = describe([source('M1.gmb', 'VOUT', 'N5', '@AC_GROUND', 'N5', 'gmb1', { bulk: { node: '@AC_GROUND', implicit: true, reference: 'VSS' } })]).text;
  assert.match(implicit, /G_M1 V_\{OUT\} V_\{S\} 0 V_\{S\} g_\{mb1\}/);
  assert.match(implicit, /M1 bulk: implicit V_\{SS\} is AC ground; v_\{bs\} = 0-V_\{S\}/);
  const explicit = describe([source('M1.gmb', 'VOUT', 'N5', 'N6', 'N5', 'gmb1', { bulk: { node: 'N6', implicit: false } })]).text;
  assert.match(explicit, /G_M1 V_\{OUT\} V_\{S\} V_\{B\} V_\{S\} g_\{mb1\}/);
  assert.doesNotMatch(explicit, /implicit/);
});

test('the entries have one order, whatever the order of the primitives', () => {
  const input = [
    source('M2.gm', 'O', '0', 'I', '0', 'gm2'), branch('C1.capacitor', 'capacitor', 'O', '0', 'C1'),
    branch('R1.resistor', 'resistor', 'I', 'O', 'R1'), source('M1.gm', 'O', '0', 'I', '0', 'gm1'),
  ];
  const order = ['R1.resistor', 'C1.capacitor', 'M1.gm', 'M2.gm'];
  assert.deepEqual(describe(input).entries.map(({ id }) => id), order);
  assert.deepEqual(describe([...input].reverse()).entries.map(({ id }) => id), order);
});
