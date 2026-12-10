/**
 * The one- and two-transistor circuits of B. Razavi, "Analog Design
 * Experiments With AI--Part 1" (IEEE Solid-State Circuits Magazine, Fall
 * 2025), with the textbook stages around them, each analyzed and checked
 * two ways:
 *
 * - its exact A_v(s), Z_in(s), Z_out(s) (or Z_m, G_m, A_i for a current
 *   drive) against an independent numeric MNA solve of the same circuit
 *   (helpers/numeric-mna-oracle.js), at several frequencies, with the
 *   body effect and without. The oracle's MOS is g_m v_gs + g_mb v_bs from
 *   drain to source beside r_o; a three-pin NMOS has its body at ground, a
 *   PMOS at V_DD, both AC ground. Rails, bias lines, and the ground are AC
 *   ground; a current source is open.
 * - where the article (or the textbook) gives a hand result under stated
 *   assumptions (lambda = 0, the body effect neglected), the analysis
 *   under the same assumptions gives it.
 *
 * A figure's devices are as the article draws them; where its small
 * drawing leaves a connection open to reading, the circuit here is named
 * after the topology it builds.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { analyzeSmallSignal } from '../src/core/analysis/index.js';
import { branchCurrent, createSeededRandom, nodeVoltage, solveNumericMna } from './helpers/numeric-mna-oracle.js';

const MOS = new Set(['nmos', 'pmos']);
const isAcGround = (net) => net === 'VSS' || net === 'VDD' || /^VB/.test(net);

/** `parts`: [type, refdes, { pin: net }]; the input and output ports are
 *  the nets VIN and VOUT. */
function drawing(parts) {
  const circuit = new Circuit();
  const nets = new Map();
  const all = [['input', 'PIN', { p: 'VIN' }], ['output', 'POUT', { p: 'VOUT' }], ['ground', 'GND', { gnd: 'VSS' }], ['supply', 'VDD', { p: 'VDD' }], ...parts];
  for (const net of new Set(parts.flatMap(([, , pins]) => Object.values(pins)))) {
    if (/^VB/.test(net)) all.push(['supply', net, { p: net }]);
  }
  all.forEach(([type, refdes, pins], i) => {
    circuit.addComponent(type, { refdes, x: (i % 8) * 400, y: Math.floor(i / 8) * 400 });
    for (const [pin, name] of Object.entries(pins)) {
      if (!nets.has(name)) nets.set(name, []);
      nets.get(name).push(`${refdes}.${pin}`);
    }
  });
  for (const [name, refs] of nets) circuit._createNet(name).terminals = refs.map((ref) => circuit.resolveTerm(ref));
  return circuit;
}

/** Each symbol's value: a fixed draw per circuit, in a range typical of it. */
function valuesFor(parts, seed) {
  const random = createSeededRandom(seed);
  const between = (low, high) => low + (high - low) * random();
  const values = {};
  for (const [type, refdes] of parts) {
    if (MOS.has(type)) {
      const n = refdes.replace(/^\D+/, '');
      values[`gm${n}`] = between(0.5, 3);
      values[`gmb${n}`] = values[`gm${n}`] * between(0.1, 0.3);
      values[`ro${n}`] = between(20, 200);
    } else if (type === 'resistor') values[refdes] = between(1, 50);
    else if (type === 'capacitor') values[refdes] = between(0.2, 5);
  }
  return values;
}

/** The oracle's netlist of `parts` at `values`. */
function oracleElements(parts, values, { bodyEffect }) {
  const node = (net) => (isAcGround(net) ? '0' : net);
  const elements = [];
  for (const [type, refdes, pins] of parts) {
    if (MOS.has(type)) {
      const n = refdes.replace(/^\D+/, '');
      const [g, d, s] = [node(pins.g), node(pins.d), node(pins.s)];
      elements.push({ type: 'vccs', positive: d, negative: s, controlPositive: g, controlNegative: s, transconductance: values[`gm${n}`] });
      // The body is at AC ground: v_bs = -v_s.
      if (bodyEffect) elements.push({ type: 'vccs', positive: d, negative: s, controlPositive: '0', controlNegative: s, transconductance: values[`gmb${n}`] });
      elements.push({ type: 'resistor', positive: d, negative: s, resistance: values[`ro${n}`] });
    } else if (type === 'resistor') elements.push({ type: 'resistor', positive: node(pins.a), negative: node(pins.b), resistance: values[refdes] });
    else if (type === 'capacitor') elements.push({ type: 'capacitor', positive: node(pins.a), negative: node(pins.b), capacitance: values[refdes] });
  }
  return elements.filter((element) => element.type === 'vccs' || element.positive !== element.negative);
}

const ratio = (a, b) => {
  const d = b.re * b.re + b.im * b.im;
  if (d === 0) return { re: Math.hypot(a.re, a.im) === 0 ? NaN : Infinity, im: 0 };
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const neg = (a) => ({ re: -a.re, im: -a.im });

/** The oracle's quantities at ω. A voltage drive: A_v, Z_in (the output
 *  open), Z_out (the input shorted), G_m (the output shorted). A current
 *  drive: Z_m, Z_in, A_i (the output shorted). An output current flows
 *  into the output node, as Z_out's test current. */
function oracle(parts, values, omega, { drive, ...options }) {
  const elements = oracleElements(parts, values, options);
  const solve = (excitation) => solveNumericMna([...elements, ...excitation], omega);
  const short = { type: 'voltage-source', id: 'VSHORT', positive: 'VOUT', negative: '0', value: 0 };
  const into = (result) => neg(branchCurrent(result, 'VSHORT'));
  if (drive === 'current') {
    const iin = { type: 'current-source', positive: '0', negative: 'VIN', value: 1 };
    const driven = solve([iin]);
    return { transimpedance: nodeVoltage(driven, 'VOUT'), input: nodeVoltage(driven, 'VIN'), currentGain: into(solve([iin, short])) };
  }
  const vin = { type: 'voltage-source', id: 'VS', positive: 'VIN', negative: '0', value: 1 };
  const driven = solve([vin]);
  return {
    transfer: nodeVoltage(driven, 'VOUT'),
    input: ratio({ re: 1, im: 0 }, neg(branchCurrent(driven, 'VS'))),
    output: nodeVoltage(solve([{ ...vin, value: 0 }, { type: 'current-source', positive: '0', negative: 'VOUT', value: 1 }]), 'VOUT'),
    transconductance: into(solve([vin, short])),
  };
}

/** An expression's value at s, each symbol given a number. */
function evaluate(value, values, s) {
  const mul = (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
  switch (value?.kind) {
    case 'number': return { re: Number(value.numerator) / Number(value.denominator), im: 0 };
    case 'symbol': {
      if (value.name === 's') return s;
      const number = values[value.name];
      if (typeof number === 'object') return number;
      if (!Number.isFinite(number)) throw new Error(`no value for ${value.name}`);
      return { re: number, im: 0 };
    }
    case 'add': return value.terms.reduce((sum, term) => { const t = evaluate(term, values, s); return { re: sum.re + t.re, im: sum.im + t.im }; }, { re: 0, im: 0 });
    case 'multiply': return value.factors.reduce((product, factor) => mul(product, evaluate(factor, values, s)), { re: 1, im: 0 });
    case 'power': {
      const base = evaluate(value.base, values, s);
      const exponent = Number(value.exponent);
      assert.ok(Number.isInteger(exponent), `a power ${exponent}`);
      let result = { re: 1, im: 0 };
      for (let i = 0; i < Math.abs(exponent); i++) result = mul(result, base);
      return exponent < 0 ? ratio({ re: 1, im: 0 }, result) : result;
    }
    case 'rational': return ratio(evaluate(value.numerator, values, s), evaluate(value.denominator, values, s));
    case 'infinity': return { re: (value.sign ?? 1) * Infinity, im: 0 };
    default: throw new Error(`cannot evaluate an expression of kind ${value?.kind}`);
  }
}

/** `values` with the report's derived symbols (a Miller capacitance, say)
 *  given their values at s, in their order. */
function withDerived(values, report, s) {
  const out = { ...values };
  for (const { name, value } of report.derivedSymbols || []) out[name] = evaluate(value, out, s);
  return out;
}

const OMEGAS = [0, 0.01, 0.3, 1, 7];

function agrees(actual, expected, tolerance = 1e-8) {
  const infinite = (v) => !Number.isFinite(v.re) || !Number.isFinite(v.im);
  if (infinite(expected) || infinite(actual)) return infinite(expected) && infinite(actual);
  const error = Math.hypot(actual.re - expected.re, actual.im - expected.im);
  return error <= tolerance * Math.max(1e-9, Math.hypot(expected.re, expected.im));
}

const QUANTITIES = {
  voltage: ['transfer', 'input', 'output', 'transconductance'],
  current: ['transimpedance', 'input', 'currentGain'],
};

/** The analysis of `parts` against the oracle, with and without the body
 *  effect. `drive` is 'voltage' or 'current'. Returns the reports. */
function checkAgainstOracle(name, parts, { drive = 'voltage', seed = 1, options = {} } = {}) {
  const values = valuesFor(parts, seed);
  const reports = {};
  for (const bodyEffect of [false, true]) {
    const report = analyzeSmallSignal(drawing(parts), {
      input: 'VIN', output: 'VOUT', neglectBodyEffect: !bodyEffect,
      transferFunctions: drive === 'voltage' ? ['Av', 'Gm'] : ['Zm', 'Ai'], ...options,
    });
    assert.equal(report.ok, true, `${name}: ${report.error}`);
    reports[bodyEffect ? 'body' : 'plain'] = report;
    for (const omega of OMEGAS) {
      const expected = oracle(parts, values, omega, { bodyEffect, drive });
      for (const quantity of QUANTITIES[drive]) {
        const entry = report.reports[quantity];
        assert.ok(entry?.exactExpression, `${name}: no ${quantity}`);
        const s = { re: 0, im: omega };
        const actual = evaluate(entry.exactExpression, withDerived(values, report, s), s);
        assert.ok(agrees(actual, expected[quantity]),
          `${name} (${bodyEffect ? 'body effect' : 'no body effect'}): ${quantity} at ω = ${omega} is ${JSON.stringify(actual)}, the oracle ${JSON.stringify(expected[quantity])}\n  ${entry.exactEquation}`);
      }
    }
  }
  return reports;
}

/** The analysis under Razavi's assumptions (`options`), its `quantity` at
 *  DC (or at ω) against the hand result `expected(values)`. */
function checkHandResult(name, parts, quantity, expected, { options = {}, omega = 0, seed = 2, drive = 'voltage' } = {}) {
  const values = valuesFor(parts, seed);
  const report = analyzeSmallSignal(drawing(parts), {
    input: 'VIN', output: 'VOUT', transferFunctions: drive === 'voltage' ? ['Av', 'Gm'] : ['Zm', 'Ai'], ...options,
  });
  assert.equal(report.ok, true, `${name}: ${report.error}`);
  const entry = report.reports[quantity];
  const s = { re: 0, im: omega };
  const actual = evaluate(entry.exactExpression, withDerived(values, report, s), s);
  const hand = expected(values, { re: 0, im: omega });
  const want = typeof hand === 'number' ? { re: hand, im: 0 } : hand;
  assert.ok(agrees(actual, want, 1e-9), `${name}: ${quantity} is ${JSON.stringify(actual)}, the hand result ${JSON.stringify(want)}\n  ${entry.exactEquation}`);
  return entry;
}

const NO_LAMBDA = { neglectChannelLengthModulation: true, neglectBodyEffect: true };
const NO_LAMBDA_BODY = { neglectChannelLengthModulation: true, neglectBodyEffect: false };
const par = (...rs) => 1 / rs.reduce((sum, r) => sum + 1 / r, 0);

// ----- one transistor ----------------------------------------------------------

const ONE = {
  // Fig. 1: a diode-connected NMOS, the input at its gate and drain.
  'fig1-diode-nmos': [['nmos', 'M1', { g: 'VIN', d: 'VIN', s: 'VSS' }], ['resistor', 'RL', { a: 'VIN', b: 'VOUT' }], ['resistor', 'RO', { a: 'VOUT', b: 'VSS' }]],
  // Fig. 2: I_X against V_X at the gate, the drain held at 1 V: G_m.
  'fig2-transconductance': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }]],
  // Fig. 3: a diode-connected PMOS.
  'fig3-diode-pmos': [['pmos', 'M1', { g: 'VIN', d: 'VIN', s: 'VDD' }], ['resistor', 'RL', { a: 'VIN', b: 'VOUT' }], ['resistor', 'RO', { a: 'VOUT', b: 'VSS' }]],
  // Fig. 4: a PMOS common-source stage, R_S to V_DD, R_D to ground.
  'fig4-pmos-degenerated-cs': [['pmos', 'M1', { g: 'VIN', s: 'S', d: 'VOUT' }], ['resistor', 'RS', { a: 'VDD', b: 'S' }], ['resistor', 'RD', { a: 'VOUT', b: 'VSS' }]],
  // Fig. 5: a source follower with R_S.
  'fig5-source-follower': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['resistor', 'RS', { a: 'VOUT', b: 'VSS' }]],
  // Fig. 6: a common-gate stage, the gate at V_DD, the input at the source.
  'fig6-common-gate': [['nmos', 'M1', { g: 'VDD', d: 'VOUT', s: 'VIN' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }]],
  // Fig. 8: a common-source stage with R_S at the gate and its capacitances.
  'fig8-cs-capacitances': [['resistor', 'RS', { a: 'VIN', b: 'G' }], ['nmos', 'M1', { g: 'G', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }],
    ['capacitor', 'CGS', { a: 'G', b: 'VSS' }], ['capacitor', 'CGD', { a: 'G', b: 'VOUT' }], ['capacitor', 'CDB', { a: 'VOUT', b: 'VSS' }]],
  // Fig. 9: series-shunt feedback, the source at the R_1-R_2 divider of the output.
  'fig9-divider-feedback': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VF' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }],
    ['resistor', 'R1', { a: 'VOUT', b: 'VF' }], ['resistor', 'R2', { a: 'VF', b: 'VSS' }]],
  'cs-resistive-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }]],
  'cs-ideal-current-source-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['current_source', 'I1', { a: 'VDD', b: 'VOUT' }]],
  'cs-degenerated-resistive-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'S' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }], ['resistor', 'RS', { a: 'S', b: 'VSS' }]],
  'cg-source-resistance': [['resistor', 'RS', { a: 'VIN', b: 'S' }], ['nmos', 'M1', { g: 'VB', d: 'VOUT', s: 'S' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }]],
  'cs-miller-capacitance-load': [['resistor', 'RS', { a: 'VIN', b: 'G' }], ['nmos', 'M1', { g: 'G', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }],
    ['capacitor', 'CGD', { a: 'G', b: 'VOUT' }], ['capacitor', 'CL', { a: 'VOUT', b: 'VSS' }]],
  'follower-load-capacitance': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['current_source', 'I1', { a: 'VOUT', b: 'VSS' }],
    ['capacitor', 'CGS', { a: 'VIN', b: 'VOUT' }], ['capacitor', 'CL', { a: 'VOUT', b: 'VSS' }]],
};

// ----- two transistors ---------------------------------------------------------

const TWO = {
  // Fig. 10: a source follower with a current-source load.
  'fig10-follower-current-source-load': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'VSS' }]],
  // Fig. 11(a): the CMOS inverter.
  'fig11a-inverter': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['pmos', 'M2', { g: 'VIN', d: 'VOUT', s: 'VDD' }]],
  // Fig. 11(b): the gates tied as in an inverter, but each a follower.
  'fig11b-complementary-follower': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['pmos', 'M2', { g: 'VIN', d: 'VSS', s: 'VOUT' }]],
  // Fig. 12: a common-source stage with a diode-connected PMOS load.
  'fig12-cs-pmos-diode-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['pmos', 'M2', { g: 'VOUT', d: 'VOUT', s: 'VDD' }]],
  'cs-nmos-diode-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['nmos', 'M2', { g: 'VDD', d: 'VDD', s: 'VOUT' }]],
  // Fig. 13: a follower loaded by a PMOS whose gate is at ground.
  'fig13-follower-pmos-load': [['nmos', 'M2', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['pmos', 'M1', { g: 'VSS', d: 'VSS', s: 'VOUT' }]],
  // Fig. 14: a PMOS cascode current source: R_out at M1's drain.
  'fig14-pmos-cascode': [['pmos', 'M2', { g: 'VIN', s: 'VDD', d: 'X' }], ['pmos', 'M1', { g: 'VB1', s: 'X', d: 'VOUT' }]],
  // Fig. 15: an NMOS cascode with an ideal current-source load.
  'fig15-cascode-ideal-load': [['current_source', 'I1', { a: 'VDD', b: 'VOUT' }], ['nmos', 'M2', { g: 'VB1', d: 'VOUT', s: 'X' }], ['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }]],
  // Fig. 16: a PMOS follower driving a common-gate NMOS, R_D its load.
  'fig16-pmos-follower-into-cg': [['resistor', 'RD', { a: 'VDD', b: 'VOUT' }], ['nmos', 'M2', { g: 'VB1', d: 'VOUT', s: 'X' }], ['pmos', 'M1', { g: 'VIN', s: 'X', d: 'VSS' }]],
  // Fig. 17: a common-gate stage with a PMOS current-source load.
  'fig17-cg-pmos-load': [['pmos', 'M1', { g: 'VB2', s: 'VDD', d: 'VOUT' }], ['nmos', 'M2', { g: 'VB1', d: 'VOUT', s: 'VIN' }]],
  // Fig. 18: a common-source stage, a PMOS current-source load, and their capacitances.
  'fig18-cs-pmos-load-capacitances': [['resistor', 'RS', { a: 'VIN', b: 'G' }], ['nmos', 'M1', { g: 'G', d: 'VOUT', s: 'VSS' }], ['pmos', 'M2', { g: 'VB', s: 'VDD', d: 'VOUT' }],
    ['capacitor', 'CGS', { a: 'G', b: 'VSS' }], ['capacitor', 'CGD', { a: 'G', b: 'VOUT' }], ['capacitor', 'CDB', { a: 'VOUT', b: 'VSS' }],
    ['capacitor', 'CGD2', { a: 'VB', b: 'VOUT' }], ['capacitor', 'CDB2', { a: 'VOUT', b: 'VDD' }]],
  // Fig. 19: two stacked NMOS sharing the input gate: one device of twice the length.
  'fig19-stacked-shared-gate': [['resistor', 'RD', { a: 'VDD', b: 'VOUT' }], ['nmos', 'M2', { g: 'VIN', d: 'VOUT', s: 'X' }], ['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }]],
  // Fig. 20: a follower driving a common-gate stage, I_1 at their sources.
  'fig20-follower-into-cg': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'X' }], ['current_source', 'I1', { a: 'X', b: 'VSS' }],
    ['nmos', 'M2', { g: 'VB', s: 'X', d: 'VOUT' }], ['resistor', 'RD', { a: 'VDD', b: 'VOUT' }]],
  // Fig. 21: a follower with R_S at its gate: an inductive Z_out.
  'fig21-follower-gate-resistance': [['resistor', 'RS', { a: 'VIN', b: 'G' }], ['nmos', 'M1', { g: 'G', d: 'VDD', s: 'VOUT' }],
    ['capacitor', 'CGS1', { a: 'G', b: 'VOUT' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'VSS' }]],
  'cascode-resistive-load': [['resistor', 'RD', { a: 'VDD', b: 'VOUT' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'X' }], ['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }]],
  'cs-pmos-current-source-load': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['pmos', 'M2', { g: 'VB', s: 'VDD', d: 'VOUT' }]],
  'folded-cascode': [['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }], ['current_source', 'I1', { a: 'VDD', b: 'X' }],
    ['pmos', 'M2', { g: 'VB', s: 'X', d: 'VOUT' }], ['resistor', 'RD', { a: 'VOUT', b: 'VSS' }]],
  'differential-pair-ideal-tail': [['nmos', 'M1', { g: 'VIN', d: 'X', s: 'T' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'T' }],
    ['resistor', 'RD1', { a: 'VDD', b: 'X' }], ['resistor', 'RD2', { a: 'VDD', b: 'VOUT' }], ['current_source', 'I1', { a: 'T', b: 'VSS' }]],
  'differential-pair-resistive-tail': [['nmos', 'M1', { g: 'VIN', d: 'X', s: 'T' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'T' }],
    ['resistor', 'RD1', { a: 'VDD', b: 'X' }], ['resistor', 'RD2', { a: 'VDD', b: 'VOUT' }], ['resistor', 'RT', { a: 'T', b: 'VSS' }]],
  'cs-then-cs': [['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }], ['resistor', 'RD1', { a: 'VDD', b: 'X' }],
    ['nmos', 'M2', { g: 'X', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD2', { a: 'VDD', b: 'VOUT' }]],
  'cs-then-follower': [['nmos', 'M1', { g: 'VIN', d: 'X', s: 'VSS' }], ['resistor', 'RD1', { a: 'VDD', b: 'X' }],
    ['nmos', 'M2', { g: 'X', d: 'VDD', s: 'VOUT' }], ['resistor', 'RS2', { a: 'VOUT', b: 'VSS' }]],
  'follower-then-cs': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'X' }], ['resistor', 'RS1', { a: 'X', b: 'VSS' }],
    ['nmos', 'M2', { g: 'X', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD2', { a: 'VDD', b: 'VOUT' }]],
  'follower-then-follower': [['nmos', 'M1', { g: 'VIN', d: 'VDD', s: 'X' }], ['resistor', 'RS1', { a: 'X', b: 'VSS' }],
    ['nmos', 'M2', { g: 'X', d: 'VDD', s: 'VOUT' }], ['resistor', 'RS2', { a: 'VOUT', b: 'VSS' }]],
  'cg-then-follower': [['nmos', 'M1', { g: 'VB', d: 'X', s: 'VIN' }], ['resistor', 'RD1', { a: 'VDD', b: 'X' }],
    ['nmos', 'M2', { g: 'X', d: 'VDD', s: 'VOUT' }], ['resistor', 'RS2', { a: 'VOUT', b: 'VSS' }]],
  'cs-diode-degeneration': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'S' }], ['nmos', 'M2', { g: 'S', d: 'S', s: 'VSS' }], ['resistor', 'RD', { a: 'VDD', b: 'VOUT' }]],
  'cross-coupled-pair': [['nmos', 'M1', { g: 'VOUT', d: 'VIN', s: 'VSS' }], ['nmos', 'M2', { g: 'VIN', d: 'VOUT', s: 'VSS' }],
    ['resistor', 'R1', { a: 'VDD', b: 'VIN' }], ['resistor', 'R2', { a: 'VDD', b: 'VOUT' }]],
  'super-source-follower': [['pmos', 'M1', { g: 'VIN', s: 'VOUT', d: 'X' }], ['nmos', 'M2', { g: 'X', d: 'VOUT', s: 'VSS' }],
    ['current_source', 'I1', { a: 'VDD', b: 'VOUT' }], ['current_source', 'I2', { a: 'X', b: 'VSS' }]],
  'flipped-voltage-follower': [['nmos', 'M1', { g: 'VIN', s: 'VOUT', d: 'X' }], ['nmos', 'M2', { g: 'X', d: 'VOUT', s: 'VSS' }],
    ['current_source', 'I1', { a: 'VDD', b: 'X' }]],
  'cascode-capacitances': [['resistor', 'RS', { a: 'VIN', b: 'G' }], ['nmos', 'M1', { g: 'G', d: 'X', s: 'VSS' }], ['nmos', 'M2', { g: 'VB', d: 'VOUT', s: 'X' }],
    ['resistor', 'RD', { a: 'VDD', b: 'VOUT' }], ['capacitor', 'CGD1', { a: 'G', b: 'X' }], ['capacitor', 'CX', { a: 'X', b: 'VSS' }], ['capacitor', 'CL', { a: 'VOUT', b: 'VSS' }]],
};

// Driven by a current: the transimpedance amplifiers of Figs. 22-24 and the mirror.
const CURRENT = {
  // Fig. 22: a common-gate input whose source is pulled by M2, gated from the output.
  'fig22-cg-with-m2-feedback': [['resistor', 'RD1', { a: 'VDD', b: 'VOUT' }], ['nmos', 'M1', { g: 'VB', d: 'VOUT', s: 'VIN' }], ['nmos', 'M2', { g: 'VOUT', d: 'VIN', s: 'VSS' }]],
  // Fig. 23: a common-gate input, a common-source second stage, R_F back to the input.
  'fig23-cg-cs-shunt-feedback': [['resistor', 'RD1', { a: 'VDD', b: 'X' }], ['nmos', 'M1', { g: 'VB', d: 'X', s: 'VIN' }],
    ['nmos', 'M2', { g: 'X', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD2', { a: 'VDD', b: 'VOUT' }], ['resistor', 'RF', { a: 'VOUT', b: 'VIN' }]],
  // Fig. 24: a PMOS common-gate input in a loop with a follower.
  'fig24-cg-in-a-loop': [['current_source', 'I1', { a: 'VDD', b: 'VOUT' }], ['pmos', 'M1', { g: 'VB', s: 'VOUT', d: 'VIN' }],
    ['nmos', 'M2', { g: 'VIN', d: 'VDD', s: 'VOUT' }], ['current_source', 'I2', { a: 'VIN', b: 'VSS' }]],
  'current-mirror': [['nmos', 'M1', { g: 'VIN', d: 'VIN', s: 'VSS' }], ['nmos', 'M2', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['resistor', 'RL', { a: 'VDD', b: 'VOUT' }]],
  'shunt-feedback-cs-tia': [['nmos', 'M1', { g: 'VIN', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD', { a: 'VDD', b: 'VOUT' }], ['resistor', 'RF', { a: 'VOUT', b: 'VIN' }]],
  'cg-tia-cascode-load': [['nmos', 'M1', { g: 'VB', d: 'X', s: 'VIN' }], ['current_source', 'I2', { a: 'VIN', b: 'VSS' }],
    ['nmos', 'M2', { g: 'VB2', d: 'VOUT', s: 'X' }], ['resistor', 'RD', { a: 'VDD', b: 'VOUT' }]],
};

// A capacitor from gate to drain is split by the Miller approximation, a
// model simplification on by default (`millerApproximation`); the exact
// solve is the one compared.
const EXACT = { millerApproximation: false };
for (const [name, parts] of Object.entries({ ...ONE, ...TWO })) {
  test(`${name}: A_v, Z_in, Z_out, and G_m as the numeric oracle`, () => checkAgainstOracle(name, parts, { options: EXACT }));
}
for (const [name, parts] of Object.entries(CURRENT)) {
  test(`${name}: Z_m, Z_in, and A_i as the numeric oracle`, () => checkAgainstOracle(name, parts, { drive: 'current', options: EXACT }));
}

test('each shown approximation tends to the exact result as g_m r_o grows', () => {
  const sets = [[{ ...ONE, ...TWO }, ['Av'], ['transfer', 'input', 'output']], [CURRENT, ['Zm', 'Ai'], ['transimpedance', 'input', 'currentGain']]];
  const s = { re: 0, im: 1e-4 };
  for (const [set, transferFunctions, quantities] of sets) {
    for (const [name, parts] of Object.entries(set)) {
      const report = analyzeSmallSignal(drawing(parts), { input: 'VIN', output: 'VOUT', transferFunctions, ...EXACT });
      const values = valuesFor(parts, 7);
      for (const key of Object.keys(values)) if (/^ro/.test(key)) values[key] *= 1e7;
      const at = withDerived(values, report, s);
      for (const quantity of quantities) {
        const entry = report.reports[quantity];
        if (!entry?.expression) continue;
        const exact = evaluate(entry.exactExpression, at, s);
        const shown = evaluate(entry.expression, at, s);
        assert.ok(agrees(shown, exact, 1e-3), `${name}: ${quantity} ${entry.equation} is ${JSON.stringify(shown)}, exactly ${JSON.stringify(exact)}`);
      }
    }
  }
});

test('the Miller approximation, on by default, is named, and keeps the DC gain and the pole count', () => {
  for (const name of ['fig8-cs-capacitances', 'cs-miller-capacitance-load', 'cascode-capacitances']) {
    const parts = { ...ONE, ...TWO }[name];
    const values = valuesFor(parts, 4);
    const miller = analyzeSmallSignal(drawing(parts), { input: 'VIN', output: 'VOUT' });
    const exact = analyzeSmallSignal(drawing(parts), { input: 'VIN', output: 'VOUT', ...EXACT });
    assert.ok(miller.assumptions.some((line) => /^Miller approximation/.test(line)), name);
    assert.ok(!exact.assumptions.some((line) => /Miller/.test(line)), name);
    const at = (report) => evaluate(report.reports.transfer.exactExpression, withDerived(values, report, { re: 0, im: 0 }), { re: 0, im: 0 });
    assert.ok(agrees(at(miller), at(exact)), name);
    assert.equal(miller.reports.transfer.frequencyResponse.poles.length, exact.reports.transfer.frequencyResponse.poles.length, name);
  }
});

// ----- the hand results ---------------------------------------------------------

test('Figs. 1 and 3: a diode-connected device is 1/g_m || r_o, not a current source', () => {
  for (const name of ['fig1-diode-nmos', 'fig3-diode-pmos']) {
    // Looking into the diode: the output side (R_L + R_O) is beside it.
    checkHandResult(name, ONE[name], 'input', (v) => par(1 / v.gm1, v.ro1, v.RL + v.RO));
  }
});

test('Fig. 2: I_X/V_X is g_m', () => {
  checkHandResult('fig2', ONE['fig2-transconductance'], 'transconductance', (v) => v.gm1);
});

test('Fig. 4: the degenerated PMOS stage is -g_m R_D/(1 + g_m R_S)', () => {
  checkHandResult('fig4', ONE['fig4-pmos-degenerated-cs'], 'transfer', (v) => -v.gm1 * v.RD / (1 + v.gm1 * v.RS), { options: NO_LAMBDA });
  checkHandResult('fig4 body', ONE['fig4-pmos-degenerated-cs'], 'transfer', (v) => -v.gm1 * v.RD / (1 + (v.gm1 + v.gmb1) * v.RS), { options: NO_LAMBDA_BODY });
});

test('Fig. 5: the follower is g_m R_S/(1 + g_m R_S), with the body effect g_m R_S/(1 + (g_m + g_mb) R_S)', () => {
  checkHandResult('fig5', ONE['fig5-source-follower'], 'transfer', (v) => v.gm1 * v.RS / (1 + v.gm1 * v.RS), { options: NO_LAMBDA });
  checkHandResult('fig5 body', ONE['fig5-source-follower'], 'transfer', (v) => v.gm1 * v.RS / (1 + (v.gm1 + v.gmb1) * v.RS), { options: NO_LAMBDA_BODY });
});

test('Fig. 6: the common-gate stage is (g_m + g_mb) R_D, and with r_o (1 + (g_m + g_mb) r_o) R_D/(r_o + R_D)', () => {
  checkHandResult('fig6', ONE['fig6-common-gate'], 'transfer', (v) => (v.gm1 + v.gmb1) * v.RD, { options: NO_LAMBDA_BODY });
  checkHandResult('fig6 ro', ONE['fig6-common-gate'], 'transfer', (v) => (1 + (v.gm1 + v.gmb1) * v.ro1) * v.RD / (v.ro1 + v.RD), { options: { neglectBodyEffect: false } });
});

test('Fig. 7: the source of M1 is shorted to ground, so the input reaches no output: A_v = 0', () => {
  const parts = [['nmos', 'M1', { g: 'VB', d: 'VOUT', s: 'VSS' }], ['resistor', 'RD', { a: 'VOUT', b: 'VDD' }], ['capacitor', 'C1', { a: 'VIN', b: 'VSS' }]];
  const report = analyzeSmallSignal(drawing(parts), { input: 'VIN', output: 'VOUT' });
  assert.equal(report.ok, true, report.error);
  for (const omega of OMEGAS) assert.deepEqual(evaluate(report.reports.transfer.exactExpression, valuesFor(parts, 3), { re: 0, im: omega }), { re: 0, im: 0 });
});

test('Figs. 8 and 18: two poles each; C_GS2 is at an AC ground, not at the output', () => {
  for (const [name, parts] of [['fig8', ONE['fig8-cs-capacitances']], ['fig18', TWO['fig18-cs-pmos-load-capacitances']]]) {
    const report = analyzeSmallSignal(drawing(parts), { input: 'VIN', output: 'VOUT' });
    assert.equal(report.ok, true, report.error);
    assert.equal(report.reports.transfer.frequencyResponse.poles.length, 2, `${name}: ${report.reports.transfer.exactEquation}`);
  }
});

test('Fig. 9: series-shunt feedback, as the hand result with lambda = 0', () => {
  // Source at V_F: i = g_m (v_in - v_F); v_out = -i R_D || (R_1 + R_2) path... solved by nodes:
  // at V_OUT: (v_out)/R_D + (v_out - v_F)/R_1 + g_m (v_in - v_F) = 0
  // at V_F:   (v_F - v_out)/R_1 + v_F/R_2 - g_m (v_in - v_F) = 0
  checkHandResult('fig9', ONE['fig9-divider-feedback'], 'transfer', (v) => {
    const { gm1: g, RD, R1, R2 } = v;
    // Solve the two node equations for v_out with v_in = 1.
    const a11 = 1 / RD + 1 / R1; const a12 = -1 / R1 - g; const b1 = -g;
    const a21 = -1 / R1; const a22 = 1 / R1 + 1 / R2 + g; const b2 = g;
    return (b1 * a22 - a12 * b2) / (a11 * a22 - a12 * a21);
  }, { options: NO_LAMBDA });
});

test('Fig. 10: the follower with a current-source load is g_m1 (r_o1 || r_o2 || 1/g_mb1)/(1 + g_m1 (r_o1 || r_o2 || 1/g_mb1))', () => {
  checkHandResult('fig10', TWO['fig10-follower-current-source-load'], 'transfer', (v) => {
    const r = par(v.ro1, v.ro2, 1 / v.gmb1);
    return v.gm1 * r / (1 + v.gm1 * r);
  }, { options: { neglectBodyEffect: false } });
});

test('Fig. 11(a): the inverter is -(g_m1 + g_m2)(r_o1 || r_o2)', () => {
  checkHandResult('fig11a', TWO['fig11a-inverter'], 'transfer', (v) => -(v.gm1 + v.gm2) * par(v.ro1, v.ro2));
});

test('Fig. 11(b): the complementary follower is (g_m1 + g_m2)/(g_m1 + g_m2 + g_mb1 + g_mb2 + 1/r_o1 + 1/r_o2)', () => {
  checkHandResult('fig11b', TWO['fig11b-complementary-follower'], 'transfer',
    (v) => (v.gm1 + v.gm2) / (v.gm1 + v.gm2 + v.gmb1 + v.gmb2 + 1 / v.ro1 + 1 / v.ro2), { options: { neglectBodyEffect: false } });
});

test('Fig. 12: the diode-loaded stage is -g_m1 (1/g_m2 || r_o1 || r_o2)', () => {
  checkHandResult('fig12', TWO['fig12-cs-pmos-diode-load'], 'transfer', (v) => -v.gm1 * par(1 / v.gm2, v.ro1, v.ro2));
  checkHandResult('nmos diode load', TWO['cs-nmos-diode-load'], 'transfer', (v) => -v.gm1 * par(1 / (v.gm2 + v.gmb2), v.ro1, v.ro2), { options: { neglectBodyEffect: false } });
});

test('Fig. 14: the PMOS cascode current source is R_out = r_o1 + r_o2 + (g_m1 + g_mb1) r_o1 r_o2', () => {
  checkHandResult('fig14', TWO['fig14-pmos-cascode'], 'output', (v) => v.ro1 + v.ro2 + (v.gm1 + v.gmb1) * v.ro1 * v.ro2, { options: { neglectBodyEffect: false } });
});

test('Fig. 15: the cascode with an ideal load is -g_m1 r_o1 (1 + (g_m2 + g_mb2) r_o2)', () => {
  checkHandResult('fig15', TWO['fig15-cascode-ideal-load'], 'transfer', (v) => -v.gm1 * v.ro1 * (1 + (v.gm2 + v.gmb2) * v.ro2), { options: { neglectBodyEffect: false } });
});

test('Fig. 16: M1 is a follower, so R_out = R_D || ((1 + g_m2 r_o2)(1/g_m1 || r_o1) + r_o2)', () => {
  checkHandResult('fig16 ro1', TWO['fig16-pmos-follower-into-cg'], 'output', (v) => par(v.RD, (1 + v.gm2 * v.ro2) * par(1 / v.gm1, v.ro1) + v.ro2));
});

test('Fig. 17: the common-gate stage with load r_o1 is (1 + (g_m2 + g_mb2) r_o2) r_o1/(r_o1 + r_o2)', () => {
  checkHandResult('fig17', TWO['fig17-cg-pmos-load'], 'transfer', (v) => (1 + (v.gm2 + v.gmb2) * v.ro2) * v.ro1 / (v.ro1 + v.ro2), { options: { neglectBodyEffect: false } });
});

test('Fig. 19: with g_m r_o >> 1 dropped, the stacked pair is a single device: -g_m1 R_D at lambda = 0', () => {
  checkHandResult('fig19', TWO['fig19-stacked-shared-gate'], 'transfer', (v) => -v.gm1 * v.RD, { options: NO_LAMBDA });
});

test('Fig. 20: the follower into a common-gate stage is g_m1 g_m2 R_D/(g_m1 + g_m2)', () => {
  checkHandResult('fig20', TWO['fig20-follower-into-cg'], 'transfer', (v) => v.gm1 * v.gm2 * v.RD / (v.gm1 + v.gm2), { options: NO_LAMBDA });
});

test('Fig. 21: Z_out is (1 + s R_S C_GS)/(g_m + s C_GS): 1/g_m at DC, R_S at high frequency', () => {
  for (const omega of [0, 0.05, 0.5, 5, 50]) {
    checkHandResult('fig21', TWO['fig21-follower-gate-resistance'], 'output', (v, s) => {
      const top = { re: 1 + s.re * v.RS * v.CGS1, im: s.im * v.RS * v.CGS1 };
      const bottom = { re: v.gm1 + s.re * v.CGS1, im: s.im * v.CGS1 };
      return ratio(top, bottom);
    }, { options: NO_LAMBDA, omega });
  }
});

test('The differential pair, single-ended, is g_m1 g_m2 R_D2/(g_m1 + g_m2) with an ideal tail', () => {
  checkHandResult('diff pair', TWO['differential-pair-ideal-tail'], 'transfer', (v) => v.gm1 * v.gm2 * v.RD2 / (v.gm1 + v.gm2), { options: NO_LAMBDA });
});

test('The super source follower has Z_out = 1/(g_m1 g_m2 r_o1) to first order', () => {
  const values = valuesFor(TWO['super-source-follower'], 5);
  const report = analyzeSmallSignal(drawing(TWO['super-source-follower']), { input: 'VIN', output: 'VOUT' });
  const zout = evaluate(report.reports.output.exactExpression, { ...values, ro2: 1e12 }, { re: 0, im: 0 }).re;
  const hand = 1 / (values.gm1 * values.gm2 * values.ro1);
  assert.ok(Math.abs(zout - hand) / hand < 0.1, `${zout} vs ${hand}`);
});

test('The current mirror copies g_m2/g_m1 of its input, less r_o1 (A_i = g_m2/(g_m1 + 1/r_o1))', () => {
  checkHandResult('mirror', CURRENT['current-mirror'], 'currentGain', (v) => v.gm2 / (v.gm1 + 1 / v.ro1), { drive: 'current' });
});

test('Fig. 23: with lambda = 0, the TIA is as its node equations', () => {
  checkHandResult('fig23', CURRENT['fig23-cg-cs-shunt-feedback'], 'transimpedance', (v) => {
    // Nodes IN (the source of M1), X, OUT; i_in = 1 into IN; M1's channel
    // carries g_m1 (0 - v_IN) from X to IN, M2's g_m2 v_X from OUT to ground.
    const { gm1, gm2, RD1, RD2, RF } = v;
    const A = [
      [gm1 + 1 / RF, 0, -1 / RF],
      [-gm1, 1 / RD1, 0],
      [-1 / RF, gm2, 1 / RD2 + 1 / RF],
    ];
    const b = [1, 0, 0];
    const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const withB = A.map((row, i) => [row[0], row[1], b[i]]);
    return det(withB) / det(A);
  }, { options: NO_LAMBDA, drive: 'current' });
});
