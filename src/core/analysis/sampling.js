/**
 * Sampling a continuous path: the z-domain transfer function a sampler sees
 * through an H(s) path driven by a sampled signal (a DAC and a loop filter,
 * say). Each sample x[k] enters the path as an impulse at t = kT -- the
 * path's H(s) includes the DAC's pulse, for example (1 - e^{-sT})/s -- and the
 * sampler reads the response just before each t = nT, so a pulse edge
 * landing on a sample counts from the next one (an NRZ DAC with no excess
 * delay gives its natural z^-1). This is exact, not a transform choice:
 *
 *   F(s) = sum over delays tau of e^{-s tau} R_tau(s),  R_tau = N_tau / D
 *   F_d(z) = sum_n f(nT^-) z^-n
 *
 * Each R_tau is put in controllable canonical form (A, B, C_tau); its
 * samples are C_tau e^{A delta} (e^{AT})^j B after the first sample past
 * tau, so the sum is a rational in z with the denominator det(zI - e^{AT})
 * shared by each delay -- repeated poles (integrators) need no special
 * case. Numbers only: the path's coefficients must have values.
 */

import { polynomialRoots } from './bode.js';
import { SAME_INSTANT, cleanPolynomial, trimPolynomial } from './tolerance.js';

/** Trimmed of exact zeros only. */
const EXACT = { relative: false };

/** n x n identity. */
const identity = (n) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

/** The product of two matrices, as arrays of rows. */
export function matMul(a, b) {
  const n = a.length;
  const m = b[0].length;
  const out = Array.from({ length: n }, () => Array(m).fill(0));
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < b.length; k++) {
      const v = a[i][k];
      if (!v) continue;
      for (let j = 0; j < m; j++) out[i][j] += v * b[k][j];
    }
  }
  return out;
}

/** e^{M}: scaling and squaring around a Taylor series. */
export function expm(m) {
  const n = m.length;
  if (!n) return [];
  const norm = Math.max(...m.map((row) => row.reduce((sum, v) => sum + Math.abs(v), 0)));
  const squarings = norm > 0.5 ? Math.ceil(Math.log2(norm / 0.5)) : 0;
  const scaled = m.map((row) => row.map((v) => v / 2 ** squarings));
  let term = identity(n);
  let sum = identity(n);
  for (let k = 1; k <= 24; k++) {
    term = matMul(term, scaled).map((row) => row.map((v) => v / k));
    sum = sum.map((row, i) => row.map((v, j) => v + term[i][j]));
  }
  for (let i = 0; i < squarings; i++) sum = matMul(sum, sum);
  return sum;
}

/**
 * Sample `{ den, terms }` with period `T`: `den` the path's denominator in
 * s, coefficients low power first; `terms` `[{ delay, num }]`, each
 * numerator low power first, strictly proper over `den`. Returns `{ num,
 * den }` in ascending powers of z^-1, `den[0] = 1`.
 */
export function samplePath({ den, terms }, T) {
  // In time units of T: with coefficients in rad/s and T in seconds, the
  // powers of s are many decades apart and the matrices lose their digits.
  const n = den.length - 1;
  const lead = den[n];
  const d = den.map((v, i) => (v / lead) * T ** (n - i));
  if (n < 1) throw new Error('Impulses reach the sampler. The path from the sampled signal needs a pulse, for example a DAC such as (1 - exp(-s*T))/s.');
  // Companion form of 1/D: x' = A x + B u, the state the derivatives of y.
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i < n - 1 ? (j === i + 1 ? 1 : 0) : -d[j])));
  const Bcol = Array.from({ length: n }, (_, i) => [i === n - 1 ? 1 : 0]);
  const phi = expm(A);
  // Faddeev-LeVerrier: det(zI - phi) and the adjugate's matrix coefficients.
  const p = [1];
  const Ms = [identity(n)];
  for (let k = 1; k <= n; k++) {
    const am = matMul(phi, Ms[k - 1]);
    const trace = am.reduce((sum, row, i) => sum + row[i], 0);
    p.push(-trace / k);
    if (k < n) Ms.push(am.map((row, i) => row.map((v, j) => v + (i === j ? p[k] : 0))));
  }
  const MB = Ms.map((M) => matMul(M, Bcol).map((row) => row[0]));
  // num in z^-1: each delay's samples start N0 periods in, offset delta.
  const num = [];
  const inPeriods = [];
  for (const { delay, num: c } of terms) {
    if (delay < -1e-12) throw new Error('a path runs ahead of its input (a negative delay) and cannot be sampled');
    if (c.length > n || (c.length === n + 1 && Math.abs(c[n]) > 0)) throw new Error('Impulses reach the sampler. The path from the sampled signal needs a pulse, for example a DAC such as (1 - exp(-s*T))/s.');
    const k = Math.floor(delay / T + SAME_INSTANT);
    const start = k + 1;
    const delta = Math.min(1, Math.max(0, start - delay / T));
    const ead = expm(A.map((row) => row.map((v) => v * delta)));
    const C = Array.from({ length: n }, (_, j) => ((c[j] || 0) / lead) * T ** (n - 1 - j));
    inPeriods.push({ delay: delay / T, num: C });
    const h = Array.from({ length: n }, (_, j) => C.reduce((sum, ci, i) => sum + ci * ead[i][j], 0));
    // G = z^-start * sum_k (h M_k B) z^-k / (1 + p1 z^-1 + ... + pn z^-n).
    for (let i = 0; i < n; i++) {
      const q = h.reduce((sum, hj, j) => sum + hj * MB[i][j], 0);
      const at = start + i;
      while (num.length <= at) num.push(0);
      num[at] += q;
    }
  }
  return cancelCommonRoots(cleanPolynomial(num), cleanPolynomial(p), sharedIntegrators(d, inPeriods));
}

/** How many roots at s = 0 (z = 1) the path's numerator, the sum of N_tau e^{-s tau}, has
 *  with a denominator `d` of its own there: the first terms of its series that
 *  cancel. `terms` are `{ delay, num }` in units of the period. */
function sharedIntegrators(d, terms) {
  let order = 0;
  for (; order < d.length - 1 && d[order] === 0; order++) {
    let sum = 0;
    let size = 0;
    for (const { delay, num } of terms) {
      let weight = 1; // (-delay)^k / k!
      for (let k = 0; k <= order; k++) {
        const v = (num[order - k] || 0) * weight;
        sum += v;
        size += Math.abs(v);
        weight *= -delay / (k + 1);
      }
    }
    if (Math.abs(sum) > SERIES_ZERO * size) break;
  }
  return order;
}
/** A term of that series this fraction of its parts is zero. */
const SERIES_ZERO = 1e-12;

/** `poly / factor` (both low power first), without the remainder. */
function quotientOf(poly, factor) {
  const rem = [...poly];
  const out = Array(poly.length - factor.length + 1).fill(0);
  const lead = factor[factor.length - 1];
  for (let i = poly.length - factor.length; i >= 0; i--) {
    const q = rem[i + factor.length - 1] / lead;
    out[i] = q;
    for (let j = 0; j < factor.length; j++) rem[i + j] -= q * factor[j];
  }
  return out;
}

/** Whether `poly` (low power first) is zero at `root`, but for round-off. It is
 *  read in powers of z - 1 and compared with its size there: a filter much
 *  slower than the clock has all its poles and zeros near z = 1. */
function hasRoot(poly, root) {
  const shifted = [...poly];
  for (let i = 0; i < shifted.length; i++) for (let j = shifted.length - 2; j >= i; j--) shifted[j] += shifted[j + 1];
  const [x, y] = [root.re - 1, root.im];
  const u = Math.hypot(x, y);
  let [re, im, size] = [0, 0, 0];
  for (let j = shifted.length - 1; j >= 0; j--) {
    [re, im] = [re * x - im * y + shifted[j], re * y + im * x];
    size = size * u + Math.abs(shifted[j]);
  }
  const margin = 1e-7 * size;
  return margin > 1e-15 * Math.max(...poly.map(Math.abs)) && Math.hypot(re, im) <= margin;
}

/**
 * Cancel the roots numerator and denominator share in floating point: a
 * DAC's 1/s against its (1 - e^{-sT}) leaves a pole and a zero at z = 1
 * (`integrators` of them) that round-off keeps from canceling exactly.
 */
function cancelCommonRoots(num, den, integrators) {
  let n = trimPolynomial(num, EXACT);
  let d = trimPolynomial(den, EXACT);
  const divideBoth = (factor) => {
    if (factor.length > Math.min(n.length, d.length)) return;
    n = trimPolynomial(quotientOf(n, factor), EXACT);
    d = trimPolynomial(quotientOf(d, factor), EXACT);
  };
  for (let i = 0; i < integrators; i++) divideBoth([-1, 1]);
  const shared = (root) => hasRoot(n, root) && hasRoot(d, root);
  for (const root of polynomialRoots(d)) {
    // A repeated real root comes back scattered round its value (by about
    // the m-th root of round-off): try it as real, and rounded, before as a
    // complex pair.
    const near = Math.abs(root.im) <= 1e-3 * Math.max(1, Math.hypot(root.re, root.im));
    if (near) {
      const candidates = [1e3, 1e4, 1e6].map((k) => Math.round(root.re * k) / k);
      const real = [...new Set([...candidates, root.re])].find((re) => shared({ re, im: 0 }));
      if (real !== undefined) { divideBoth([-real, 1]); continue; }
    }
    if (root.im <= 0) continue;
    if (shared(root)) divideBoth([root.re ** 2 + root.im ** 2, -2 * root.re, 1]);
  }
  // Keep den[0] = 1.
  const lead = d[0] || 1;
  return { num: cleanPolynomial(n.map((v) => v / lead)), den: cleanPolynomial(d.map((v) => v / lead)) };
}
