/**
 * The numeric tolerances the analyses share, by what they decide. A test
 * that means one of these uses it; a tolerance of one routine's own
 * (a search's convergence, a range's edge) stays with its routine.
 */

/** A coefficient this fraction of the largest is round-off: zero. */
export const ROUNDOFF = 1e-12;
/** A pivot this fraction of the matrix's largest entry: singular. */
export const SINGULAR = 1e-14;
/** A root whose imaginary part is this fraction of its size (at least 1) is real. */
export const REAL_ROOT = 1e-9;
/** A root this fraction of the polynomial's scale is at the origin. */
export const ZERO_ROOT = 1e-9;
/** A zero and a pole this fraction of their size apart are one root:
 *  they cancel. */
export const ROOT_MATCH = 1e-7;
/** The same, for roots found as eigenvalues, which meet only to about a part in 10^6. */
export const EIGEN_ROOT_MATCH = 1e-6;
/** A pole this close to the stability boundary is on it. */
export const STABILITY_MARGIN = 1e-9;
/** Two instants this fraction of a sample period apart are one. */
export const SAME_INSTANT = 1e-9;
/** Two frequencies this fraction apart are one. */
export const SAME_FREQUENCY = 1e-12;

/** Whether a root (as { re, im }) is real, its imaginary part round-off. */
export const isRealRoot = (root) => Math.abs(root.im) <= REAL_ROOT * Math.max(1, Math.abs(root.re));

/** How far a pole is past the stability boundary: Re p in s, |p| - 1 in z. */
export const poleGrowth = (pole, variable) => (variable === 'z' ? Math.hypot(pole.re, pole.im) - 1 : pole.re);
/** Whether a pole grows: past the boundary by more than the margin. */
export const poleGrows = (pole, variable) => poleGrowth(pole, variable) > STABILITY_MARGIN;
/** Whether a pole settles: inside the boundary by more than the margin. */
export const poleSettles = (pole, variable) => poleGrowth(pole, variable) < -STABILITY_MARGIN;

/** Two frequencies the same, to SAME_FREQUENCY. */
export const sameFrequency = (a, b) => Math.abs(a - b) <= SAME_FREQUENCY * Math.max(Math.abs(a), Math.abs(b));

/** A real polynomial (low power first) with round-off at the top dropped
 *  (`relative`: against its largest coefficient; else only exact zeros). */
export function trimPolynomial(coefficients, { relative = true } = {}) {
  const scale = relative ? Math.max(...coefficients.map(Math.abs), 0) : 0;
  const out = [...coefficients];
  while (out.length > 1 && Math.abs(out.at(-1)) <= scale * ROUNDOFF) out.pop();
  return out;
}

/** Round-off coefficients set to zero: each ROUNDOFF of the largest or less. */
export function cleanPolynomial(coefficients) {
  const scale = Math.max(...coefficients.map(Math.abs), 0);
  return coefficients.map((v) => (Math.abs(v) <= scale * ROUNDOFF ? 0 : v));
}
