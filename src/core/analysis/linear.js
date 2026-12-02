/**
 * Dense linear systems in floating point: one LU with partial pivoting
 * over real or complex numbers. Exact systems go through solve.js.
 */

import { c, cabs, cdiv, cmul, csub } from './complex.js';
import { SINGULAR } from './tolerance.js';

const REAL = { from: (v) => v, abs: Math.abs, sub: (a, b) => a - b, mul: (a, b) => a * b, div: (a, b) => a / b, zero: (v) => v === 0 };
const COMPLEX = { from: (v) => (typeof v === 'number' ? c(v) : v), abs: cabs, sub: csub, mul: cmul, div: cdiv, zero: (v) => v.re === 0 && v.im === 0 };

function solveIn(field, A, B) {
  const n = A.length;
  const a = A.map((row) => row.map(field.from));
  const b = B.map((row) => row.map(field.from));
  const m = b[0]?.length || 0;
  const scale = Math.max(0, ...a.flat().map(field.abs)) || 1;
  for (let k = 0; k < n; k++) {
    let pivot = k;
    for (let i = k + 1; i < n; i++) if (field.abs(a[i][k]) > field.abs(a[pivot][k])) pivot = i;
    if (field.abs(a[pivot][k]) <= scale * SINGULAR) return null;
    [a[k], a[pivot]] = [a[pivot], a[k]];
    [b[k], b[pivot]] = [b[pivot], b[k]];
    for (let i = k + 1; i < n; i++) {
      const f = field.div(a[i][k], a[k][k]);
      if (field.zero(f)) continue;
      for (let j = k; j < n; j++) a[i][j] = field.sub(a[i][j], field.mul(f, a[k][j]));
      for (let j = 0; j < m; j++) b[i][j] = field.sub(b[i][j], field.mul(f, b[k][j]));
    }
  }
  for (let k = n - 1; k >= 0; k--) {
    for (let j = 0; j < m; j++) {
      let sum = b[k][j];
      for (let i = k + 1; i < n; i++) sum = field.sub(sum, field.mul(a[k][i], b[i][j]));
      b[k][j] = field.div(sum, a[k][k]);
    }
  }
  return b;
}

/** X with A X = B (A n x n, B n x m), real; null when A is singular to
 *  working precision (a pivot SINGULAR of A's largest entry). */
export const solveReal = (A, B) => solveIn(REAL, A, B);

/** X with A X = B, complex (entries { re, im } or real numbers); null when singular. */
export const solveComplex = (A, B) => solveIn(COMPLEX, A, B);
