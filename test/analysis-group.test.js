import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderExpression } from '../src/core/analysis/present.js';
import { add, integer, multiply, power, rationalFunction, symbol } from '../src/core/analysis/rational.js';
import { groupForDisplay } from '../src/core/analysis/group.js';

const [s, gm, gm5, ro2, ro4, ro5, ro10, R, RM, CM, CL] = ['s', 'gm1', 'gm5', 'ro2', 'ro4', 'ro5', 'ro10', 'RD', 'RM', 'CM', 'CL'].map(symbol);
const frac = (n, d) => rationalFunction(n, d, { variable: 's' });

test('a resistance product over its sum is a parallel; two or three of them, in textbook order', () => {
  assert.equal(renderExpression(frac(multiply(gm, ro2, R), add(ro2, R))), 'g_{m1} \\, \\left(r_{o2} \\parallel R_{D}\\right)');
  const three = frac(multiply(ro2, ro4, R), add(multiply(ro2, ro4), multiply(ro2, R), multiply(ro4, R)));
  assert.equal(renderExpression(three), 'r_{o2} \\parallel r_{o4} \\parallel R_{D}');
  // r_{o5} before r_{o10}.
  assert.equal(renderExpression(frac(multiply(ro5, ro10), add(ro5, ro10))), 'r_{o5} \\parallel r_{o10}');
});

test('a sum over a resistance product is one over a parallel; a factor is found by exact division', () => {
  // (s C_M R_M (r_o5 + r_o10) + r_o5 + r_o10) / (s C_M g_m5 r_o5 r_o10)
  const value = frac(add(multiply(s, CM, RM, add(ro5, ro10)), ro5, ro10), multiply(s, CM, gm5, ro5, ro10));
  assert.equal(renderExpression(value), '\\frac{s \\, C_{M} \\, R_{M} + 1}{s \\, C_{M} \\, g_{m5} \\, \\left(r_{o5} \\parallel r_{o10}\\right)}');
});

test('a sum over pair sums is distributed: each term a product with parallels', () => {
  // -(r_o5 + r_o10)(r_o2 + r_o4) / (C_M (g_m5 r_o2 r_o4 r_o5 r_o10 + R_M (r_o5 + r_o10)(r_o2 + r_o4)))
  const pole = frac(multiply(integer(-1), add(ro5, ro10), add(ro2, ro4)),
    multiply(CM, add(multiply(gm5, ro2, ro4, ro5, ro10), multiply(RM, add(ro5, ro10), add(ro2, ro4)))));
  assert.equal(renderExpression(pole), '-\\frac{1}{C_{M} \\, \\left(g_{m5} \\, \\left(r_{o2} \\parallel r_{o4}\\right) \\, \\left(r_{o5} \\parallel r_{o10}\\right) + R_{M}\\right)}');
  // Terms that share a parallel are collected.
  const output = frac(multiply(integer(-1), add(ro5, ro10)),
    add(multiply(CL, ro5, ro10), multiply(CM, ro5, ro10), multiply(CM, RM, add(ro5, ro10))));
  assert.equal(renderExpression(output), '-\\frac{1}{\\left(C_{L} + C_{M}\\right) \\, \\left(r_{o5} \\parallel r_{o10}\\right) + C_{M} \\, R_{M}}');
});

test('a parallel squared reads as a power; a divider beside it joins it', () => {
  const squared = frac(multiply(R, power(ro2, 2)), power(add(ro2, R), 2));
  assert.equal(renderExpression(squared), '\\frac{\\left(r_{o2} \\parallel R_{D}\\right)^{2}}{R_{D}}');
});

test('the grouper keeps a value it cannot improve, and never groups conductances', () => {
  const plain = frac(add(s, integer(1)), add(ro2, integer(1)));
  assert.equal(groupForDisplay(plain).value, plain);
  const conductances = frac(multiply(gm, gm5), add(gm, gm5));
  assert.equal(groupForDisplay(conductances).value, conductances);
});

test('a pair sum over itself plus more is one plus a product with the parallel', () => {
  const [r2, R2, gm2] = ['ro2', 'R2', 'gm2'].map(symbol);
  // (1 + s C_M R_M)(R_2 + r_o2) / (s C_M (R_2 + r_o2 + g_m2 r_o2 R_2))
  const value = frac(multiply(add(multiply(s, CM, RM), integer(1)), add(R2, r2)), multiply(s, CM, add(R2, r2, multiply(gm2, r2, R2))));
  assert.equal(renderExpression(value), '\\frac{s \\, C_{M} \\, R_{M} + 1}{s \\, C_{M} \\, \\left(1 + g_{m2} \\, \\left(r_{o2} \\parallel R_{2}\\right)\\right)}');
});
