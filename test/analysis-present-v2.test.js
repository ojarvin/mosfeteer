import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderEquation,
  equivalenceTable,
  provenParallel,
  provenQuotient,
  provenSum,
  quantityLabel,
  renderExpression,
  renderQuantityEquation,
  renderRootEquation,
} from '../src/core/analysis/present.js';
import { infinity } from '../src/core/analysis/rational.js';
import {
  add,
  integer,
  multiply,
  power,
  rationalFunction,
  symbol,
} from '../src/core/analysis/rational.js';

const s = symbol('s');
const gm1 = symbol('gm1');
const gm2 = symbol('gm2');
const rd = symbol('RD');

test('renders precedence with only required grouping', () => {
  assert.equal(renderExpression(multiply(s, add(gm1, gm2))), 's \\, \\left(g_{m1} + g_{m2}\\right)');
  assert.equal(renderExpression(power(add(gm1, gm2), 2)), '\\left(g_{m1} + g_{m2}\\right)^{2}');
  assert.equal(renderExpression(add(multiply(gm1, gm2), rd)), 'g_{m1} \\, g_{m2} + R_{D}');
});

test('keeps unary minus outside a grouped sum and combines powers', () => {
  assert.equal(renderExpression(add(multiply(integer(-1), gm1), multiply(integer(-1), gm2))), '-\\left(g_{m1} + g_{m2}\\right)');
  assert.equal(renderExpression(multiply(gm1, gm1)), 'g_{m1}^{2}');
});

test('flattens small resistive branches and places each transistor gm ro pair together', () => {
  const ro1 = symbol('ro1');
  const ro2 = symbol('ro2');
  const branch = multiply(ro2, add(multiply(gm2, ro1), integer(1)));
  assert.equal(renderExpression(branch), 'g_{m2} \\, r_{o2} \\, r_{o1} + r_{o2}');
  assert.equal(renderExpression(add(branch, rd)), 'g_{m2} \\, r_{o2} \\, r_{o1} + R_{D} + r_{o2}');
});

test('orders s powers before factors and sums by descending degree', () => {
  const expression = add(
    multiply(symbol('b'), s),
    multiply(symbol('a'), power(s, 2)),
    symbol('c'),
  );
  assert.equal(renderExpression(expression), 's^{2} \\, a + s \\, b + c');
});

test('renders concise fractions, exact zero, and infinity', () => {
  const transfer = rationalFunction(add(s, integer(1)), add(symbol('k'), integer(1)));
  assert.equal(renderExpression(transfer), '\\frac{s + 1}{1 + k}');
  assert.equal(renderExpression(integer(0)), '0');
  assert.equal(renderExpression(infinity()), '\\infty');
});

test('uses parallel notation for resistances (group.js) or proven equivalence metadata, never for conductances', () => {
  const r1 = symbol('R1');
  const r2 = symbol('R2');
  const equivalent = rationalFunction(multiply(r1, r2), add(r1, r2));
  assert.equal(renderExpression(equivalent), 'R_{1} \\parallel R_{2}');
  assert.notEqual(renderExpression(equivalent, { grouping: false }), 'R_{1} \\parallel R_{2}');
  assert.equal(renderExpression(equivalent, { grouping: false, equivalence: provenParallel(equivalent, r1, r2) }), 'R_{1} \\parallel R_{2}');
  // g_1 g_2 / (g_1 + g_2) is two conductances in series: no parallel bars.
  const [g1, g2] = [symbol('gm1'), symbol('gm2')];
  assert.match(renderExpression(rationalFunction(multiply(g1, g2), add(g1, g2))), /^\\frac/);
});

test('finds a nested proof in an equivalences table by structural key, not just a top-level match', () => {
  const r1 = symbol('R1');
  const r2 = symbol('R2');
  const r3 = symbol('R3');
  // R1 \| R2 written as one plain node (a valid factor within a larger sum,
  // unlike a full `rational`-kind fraction, which never nests inside a plain
  // expression tree in this codebase — every exact solve result is built
  // from plain add/multiply/power nodes with a `rational` wrapper only at
  // the very top).
  const parallelAsFactor = multiply(r1, r2, power(add(r1, r2), -1));
  const whole = add(r3, parallelAsFactor);
  assert.notEqual(renderExpression(parallelAsFactor, { grouping: false }), 'R_{1} \\parallel R_{2}');
  const equivalences = equivalenceTable([provenParallel(parallelAsFactor, r1, r2)]);
  assert.equal(renderExpression(whole, { equivalences, grouping: false }), '\\left(R_{1} \\parallel R_{2}\\right) + R_{3}');
  // The grouper finds the same parallel with no proof.
  assert.equal(renderExpression(whole), '\\left(R_{1} \\parallel R_{2}\\right) + R_{3}');
});

test('renders standard quantity and zero-based root labels', () => {
  assert.equal(quantityLabel('Zin', 's'), 'Z_{in}(s)');
  assert.equal(quantityLabel('Zout', 0), 'Z_{out}(0)');
  assert.equal(renderQuantityEquation('Av', 's', gm1), 'A_v(s) = g_{m1}');
  assert.equal(renderEquation('Z_{in}(0)', infinity()), 'Z_{in}(0) = \\infty');
  assert.equal(renderRootEquation('pole', 0, multiply(integer(-1), symbol('p1'))), 'p_{0} = -p_{1}');
  assert.equal(renderRootEquation('zero', 0, integer(0)), 'z_{0} = 0');
});

test('combines nested Miller quotient and reciprocal-sum identities into one fraction', () => {
  const c = symbol('CGD');
  const gain = multiply(gm1, rd);
  const feedback = rationalFunction(integer(1), multiply(s, c));
  const correction = rationalFunction(add(gain, integer(1)), gain);
  const impedance = rationalFunction(gain, multiply(s, c, add(gain, integer(1))));
  const equivalences = equivalenceTable([
    provenSum(correction, integer(1), rationalFunction(integer(1), gain)),
    provenQuotient(impedance, feedback, correction),
  ]);
  assert.equal(renderExpression(impedance, { equivalences }), '\\frac{g_{m1} \\, R_{D}}{s \\, C_{GD} \\, \\left(g_{m1} \\, R_{D} + 1\\right)}');
});

test('collects a pole reciprocal and all multiplying factors into its numerator', () => {
  const denominator = add(symbol('a'), symbol('b'));
  const pole = multiply(integer(-2), power(denominator, -1), gm1, add(rd, symbol('ro1')));
  assert.equal(renderRootEquation('pole', 0, pole), 'p_{0} = -\\frac{2 \\, g_{m1} \\, \\left(R_{D} + r_{o1}\\right)}{a + b}');
  assert.equal(renderExpression(multiply(integer(-2), gm1)), '-2 \\, g_{m1}');
  assert.equal(renderExpression(multiply(integer(-2), s, gm1)), '-s \\, 2 \\, g_{m1}');
});

import { numericRationalTex } from '../src/core/analysis/present.js';
import { rationalFunction as numericRational, integer as numericInteger, add as numericAdd, multiply as numericMultiply, power as numericPower, symbol as numericSymbol } from '../src/core/analysis/rational.js';

test('a rational of numbers in s reads as decimals: the denominator\'s constant term 1, four digits, a power of ten past 10^5', () => {
  const s = numericSymbol('s');
  const poly = (...terms) => numericAdd(...terms.map(([c, p]) => numericMultiply(numericInteger(c), numericPower(s, p))));
  const value = numericRational(poly([2233125, 1]), poly([66296250, 2], [735075, 1], [977, 0]), { variable: 's' });
  assert.equal(numericRationalTex(value), '\\frac{2286 \\, s}{67860 \\, s^{2} + 752.4 \\, s + 1}');
  const big = numericRational(poly([-3, 0]), poly([2000000, 1], [1, 0]), { variable: 's' });
  assert.equal(numericRationalTex(big), '\\frac{-3}{2 \\cdot 10^{6} \\, s + 1}');
  assert.equal(numericRationalTex(numericRational(numericSymbol('g_m'), numericInteger(1), { variable: 's' })), null);
});

test('a proven parallel spread over a fraction\'s factors is shown as one parallel factor', () => {
  const [ro2, ro4, gm5] = ['ro2', 'ro4', 'gm5'].map(symbol);
  const parallel = rationalFunction(multiply(ro2, ro4), add(ro2, ro4));
  const equivalences = equivalenceTable([provenParallel(parallel, ro2, ro4)]);
  // g_m2 r_o2 g_m5 r_o4 / (r_o2 + r_o4): the parallel's factors among the others.
  const gain = rationalFunction(multiply(gm2, ro2, gm5, ro4), add(ro2, ro4));
  assert.equal(renderExpression(gain, { equivalences }), 'g_{m2} \\, g_{m5} \\, \\left(r_{o2} \\parallel r_{o4}\\right)');
  // Without the proof and without the grouper it stays a fraction; with a sum that is not the parallel's, too.
  assert.match(renderExpression(gain, { grouping: false }), /^\\frac/);
  assert.match(renderExpression(rationalFunction(multiply(gm2, ro2, ro4), add(ro2, gm5)), { equivalences }), /^\\frac/);
});

test('a symbol that is in a product two times is written as a power', () => {
  const [c, r] = [symbol('CL'), symbol('ro10')];
  const twice = { kind: 'multiply', factors: [c, r, r] };
  assert.equal(renderExpression(twice), 'r_{o10}^{2} \\, C_{L}');
});

test('a quadratic formula with sign 0 is the root pair, written with plus-minus', async () => {
  const { renderExpression: render } = await import('../src/core/analysis/present.js');
  const [a, c, b] = ['C_1', 'g_m', 'B'].map((name) => numericSymbol(name));
  const formula = (sign, linear) => ({ kind: 'quadratic-formula', sign, numerator: { kind: 'quadratic-numerator', linear, discriminant: numericMultiply(a, c) }, denominator: numericMultiply(numericInteger(2), a), discriminant: numericMultiply(a, c) });
  assert.match(render(formula(0, b)), /^\\frac\{B \\pm \\sqrt\{/);
  assert.match(render(formula(0, numericInteger(0))), /^\\frac\{\\pm \\sqrt\{/);
  assert.match(render(formula(-1, numericInteger(0))), /^\\frac\{-\\sqrt\{/);
});

test('a product shown as a flat sum is bracketed in a parallel and after a minus sign', async () => {
  const { Circuit } = await import('../src/core/model.js');
  const { runCommand } = await import('../src/core/commands.js');
  const { analyzeSmallSignal } = await import('../src/core/analysis/index.js');
  const circuit = new Circuit();
  for (const line of ['add input VIN --at -400 0', 'add output VOUT --at 400 -200', 'add nmos M1 --at 0 0', 'add resistor RD --at 120 -400 --rot 90',
    'add resistor RS --at 120 280 --rot 90', 'add ground GND --at 120 560', 'add supply VDD --at 120 -720',
    'connect VIN.p M1.g', 'connect M1.d RD.b VOUT.p', 'connect M1.s RS.a', 'connect RS.b GND.gnd', 'connect RD.a VDD.p']) runCommand(circuit, line);
  const report = analyzeSmallSignal(circuit, { input: 'VIN', output: 'VOUT' });
  assert.equal(report.ok, true, report.error);
  // r_o (1 + g_m R_S) is shown as g_m r_o R_S + r_o: the looking-in
  // resistance of the drain, in parallel with R_D.
  assert.match(report.reports.transfer.equation, /\\left\(\\left\(g_\{m1\} \\, r_\{o1\} \\, R_\{S\} \+ r_\{o1\}\\right\) \\parallel R_\{D\}\\right\)/);
});

test('a product with its -1 after a symbol shows a minus sign, never -1', () => {
  const n = (value) => ({ kind: 'number', numerator: BigInt(value), denominator: 1n });
  const s = (name) => ({ kind: 'symbol', name });
  const negative = { kind: 'multiply', factors: [s('gm3'), n(-1), s('ro3'), s('gm5')] };
  assert.equal(renderExpression(negative), '-g_{m3} \\, r_{o3} \\, g_{m5}');
  const sum = { kind: 'add', terms: [{ kind: 'multiply', factors: [s('gm2'), s('gm4')] }, negative] };
  assert.equal(renderExpression(sum), 'g_{m2} \\, g_{m4} - g_{m3} \\, r_{o3} \\, g_{m5}');
  // Two whole numbers become one coefficient.
  assert.equal(renderExpression({ kind: 'multiply', factors: [s('gm3'), n(-1), s('ro3'), n(2)] }), '-2 \\, g_{m3} \\, r_{o3}');
});
