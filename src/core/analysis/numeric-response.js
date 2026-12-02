/**
 * The small-signal port quantities in numbers, for the Bode tab: the same
 * model the equations come from, every parameter a number, only s free.
 *
 * The MNA matrix of an R, L, C, controlled-source, and opamp model is affine
 * in s, A(s) = A0 + s A1 (a capacitor stamps sC, an inductor sL, a one-pole
 * opamp s/omega_t), and its excitations do not depend on s. So the curve is a
 * complex solve of A0 + jω A1 at each frequency -- exact, at any size -- and
 * each quantity, a ratio of two unknowns, is by Cramer's rule a ratio of two
 * determinants of matrices affine in s, whose roots (eigen.js) are its zeros
 * and poles. Nothing symbolic is solved, so no circuit is too large to plot.
 */

import { pencilRoots } from './eigen.js';
import { c, cabs, cadd, cdiv, cmul, csub } from './complex.js';
import { solveComplex } from './linear.js';
import { EIGEN_ROOT_MATCH, ZERO_ROOT } from './tolerance.js';
import { cancelCommonRoots } from './bode.js';


/** X with (A0 + s A1) X = B at a complex s, every column; null if singular. */
export function solveAt(A0, A1, B, s) {
  return solveComplex(A0.map((row, i) => row.map((value, j) => cadd(c(value), cmul(s, c(A1[i][j]))))), B);
}

/** The pencil whose determinant is unknown `index`'s numerator in column
 *  `column` (Cramer): that unknown's column replaced by the excitation. */
function cramerPencil(A0, A1, B, index, column) {
  return {
    A0: A0.map((row, i) => row.map((value, j) => (j === index ? B[i][column] : value))),
    A1: A1.map((row) => row.map((value, j) => (j === index ? 0 : value))),
  };
}

/** Expand prod (s - r) into real coefficients, low power first. */
function polynomialOf(roots) {
  let p = [c(1)];
  for (const r of roots) {
    const next = Array.from({ length: p.length + 1 }, () => c(0));
    for (let i = 0; i < p.length; i++) {
      next[i + 1] = cadd(next[i + 1], p[i]);
      next[i] = csub(next[i], cmul(r, p[i]));
    }
    p = next;
  }
  return p.map((value) => value.re);
}

function evaluateRoots(roots, s) {
  return roots.reduce((product, root) => cmul(product, csub(s, root)), c(1));
}

/**
 * One quantity, `sign * x_num / x_den` of the solution's unknowns (`den`
 * null: divided by one, as Z_out's unit test current), as the Bode tab
 * plots it: `response(ω)` the exact complex value, `zeros` and `poles` its
 * roots, and dense real `numerator`/`denominator` coefficients built from
 * them with the gain that matches the response.
 */
/** A root a billion times smaller than the largest (or than 1, the plots'
 *  values being relative) is at the origin: the eigenvalue solve leaves
 *  s = 0 at about 1e-16. Exactly there, the curve rises from DC rather than
 *  bending at a corner far below. */
export function atOrigin(zeros, poles) {
  const scale = Math.max(1, ...[...zeros, ...poles].map(cabs));
  const snap = (root) => (cabs(root) < ZERO_ROOT * scale ? c(0) : root);
  return [zeros.map(snap), poles.map(snap)];
}

function quantityOf(system, { num, den = null, sign = 1 }) {
  const { A0, A1, B } = system;
  const pick = (solution, ref) => (ref.index === null ? c(0) : solution[ref.index][ref.column]);
  const value = (s) => {
    const solution = solveAt(A0, A1, B, s);
    if (!solution) return null;
    const top = pick(solution, num);
    const bottom = den ? pick(solution, den) : c(1);
    return cmul(c(sign), cdiv(top, bottom));
  };
  // det(A) itself when there is no denominator unknown: Cramer's x = det(A_k)/det(A).
  const rootsOf = (ref) => (ref ? (ref.index === null ? null : pencilRoots(...Object.values(cramerPencil(A0, A1, B, ref.index, ref.column))))
    : pencilRoots(A0, A1));
  if (num.index === null) return { zero: true };
  const found = [rootsOf(num), rootsOf(den)];
  if (!found[0] || !found[1]) return null;
  const [zeros, poles] = atOrigin(...found);
  // The gain: the exact value at a frequency clear of every root, divided
  // by the roots' product there.
  const corners = [...zeros, ...poles].map(cabs).filter((w) => w > 0);
  const probe = c(0, corners.length ? Math.sqrt(Math.min(...corners) * Math.max(...corners)) * 1.37 : 1);
  const at = value(probe);
  if (!at) return null;
  if (cabs(at) === 0) return { zero: true };
  const gain = cdiv(cmul(at, evaluateRoots(poles, probe)), evaluateRoots(zeros, probe));
  return {
    zeros,
    poles,
    numerator: polynomialOf(zeros).map((coefficient) => coefficient * gain.re),
    denominator: polynomialOf(poles),
    response: (omega) => value(c(0, omega)) || c(Number.NaN, Number.NaN),
  };
}

/**
 * The port quantities of an MNA system affine in s: `transfer` (A_v,
 * V(out)/V(in) under the input excitation, column 0), `input` (Z_in,
 * V(in) over the current into the input), and `output` (Z_out, V(out)
 * under the unit output test current, column 1). `unknowns` names the
 * system's columns; `aliases` maps a folded voltage to the unknown it
 * equals, or null for AC ground (an ideal opamp's nullor reduction).
 */
export function numericQuantities({ A0, A1, B, unknowns, aliases = new Map(), inputNode, outputNode, inputSource }) {
  const indexOf = (name) => {
    let current = name;
    for (let guard = 0; guard < 64; guard++) {
      const index = unknowns.indexOf(current);
      if (index >= 0) return index;
      if (!aliases.has(current)) return undefined;
      current = aliases.get(current);
      if (current === null) return null;
    }
    return undefined;
  };
  const ref = (name, column) => {
    const index = indexOf(name);
    return index === undefined ? undefined : { index, column };
  };
  const system = { A0, A1, B };
  const vin = ref(`V(${inputNode})`, 0);
  const vout = ref(`V(${outputNode})`, 0);
  const vtest = ref(`V(${outputNode})`, 1);
  const iin = ref(`I(${inputSource})`, 0);
  const out = {};
  if (vin && vout) out.transfer = quantityOf(system, { num: vout, den: vin });
  if (vin && iin) out.input = quantityOf(system, { num: vin, den: iin, sign: -1 });
  if (vtest) out.output = quantityOf(system, { num: vtest });
  // Z_m: V(out) per the current into the input, the output open.
  if (vout && iin) out.transimpedance = quantityOf(system, { num: vout, den: iin, sign: -1 });
  // G_m: the output current with the output shorted, per V(in): -A_v / Z_out.
  if (out.transfer?.zeros && out.output?.zeros) out.transconductance = quotientOf(out.transfer, out.output, -1);
  return out;
}

/**
 * `sign` a / b of two quantities: its zeros a's zeros and b's poles, its
 * poles a's poles and b's zeros, a pole on a zero canceled (they share the
 * system's determinant), its gain from the exact value away from them all.
 */
function quotientOf(a, b, sign = 1) {
  const { zeros, poles } = cancelCommonRoots([...a.zeros, ...b.poles], [...a.poles, ...b.zeros], EIGEN_ROOT_MATCH);
  const response = (omega) => cmul(c(sign), cdiv(a.response(omega), b.response(omega)));
  const corners = [...zeros, ...poles].map(cabs).filter((w) => w > 0);
  const probe = corners.length ? Math.sqrt(Math.min(...corners) * Math.max(...corners)) * 1.37 : 1;
  const value = response(probe);
  if (!Number.isFinite(value.re) || cabs(value) === 0) return { zero: true };
  const gain = cdiv(cmul(value, evaluateRoots(poles, c(0, probe))), evaluateRoots(zeros, c(0, probe)));
  return { zeros, poles, numerator: polynomialOf(zeros).map((coefficient) => coefficient * gain.re), denominator: polynomialOf(poles), response };
}
