/**
 * The numeric tolerances the analyses share, by what they decide. A test
 * that means one of these uses it; a tolerance of one routine's own
 * (a search's convergence, a range's edge) stays with its routine.
 */

/** A coefficient this fraction of the largest is round-off: zero. */
const ROUNDOFF = 1e-12;
/** A pivot this fraction of the matrix's largest entry: singular. */
export const SINGULAR = 1e-14;
/** A root whose imaginary part is this fraction of its size (at least 1) is real. */
const REAL_ROOT = 1e-9;
/** A root this fraction of the polynomial's scale is at the origin. */
export const ZERO_ROOT = 1e-9;
/** A zero and a pole this fraction of their size apart are one root:
 *  they cancel. */
export const ROOT_MATCH = 1e-7;
/** The same, for roots found as eigenvalues, which meet only to about a part in 10^6. */
export const EIGEN_ROOT_MATCH = 1e-6;
/** A pole this close to the stability boundary is on it. */
const STABILITY_MARGIN = 1e-9;
/** Two instants this fraction of a sample period apart are one. */
export const SAME_INSTANT = 1e-9;
/** Two frequencies this fraction apart are one. */
const SAME_FREQUENCY = 1e-12;

/** Whether a root (as { re, im }) is real, its imaginary part round-off. */
export const isRealRoot = (root) => Math.abs(root.im) <= REAL_ROOT * Math.max(1, Math.abs(root.re));

/** How far a pole is past the stability boundary: Re p in s, |p| - 1 in z. */
export const poleGrowth = (pole, variable) => (variable === 'z' ? Math.hypot(pole.re, pole.im) - 1 : pole.re);
/** The margin at a pole: in s of the size of the pole, as its round-off is. */
const marginAt = (pole, variable) => STABILITY_MARGIN * (variable === 'z' ? 1 : Math.max(1, Math.hypot(pole.re, pole.im)));
/** Whether a pole grows: past the boundary by more than the margin. */
export const poleGrows = (pole, variable) => poleGrowth(pole, variable) > marginAt(pole, variable);
/** Whether a pole settles: inside the boundary by more than the margin. */
export const poleSettles = (pole, variable) => poleGrowth(pole, variable) < -marginAt(pole, variable);

/** Two frequencies the same, to SAME_FREQUENCY. */
export const sameFrequency = (a, b) => Math.abs(a - b) <= SAME_FREQUENCY * Math.max(Math.abs(a), Math.abs(b));

/** A real polynomial (low power first) with round-off at the top dropped
 *  (`relative`: against its largest coefficient; else only exact zeros). A
 *  small coefficient is round-off only where it is also small at the largest
 *  root of the rest. In real units (roots at 1e9 rad/s) the top one is 1
 *  beside 1e18, and is not. */
export function trimPolynomial(coefficients, { relative = true } = {}) {
  const scale = relative ? Math.max(...coefficients.map(Math.abs), 0) : 0;
  const out = [...coefficients];
  while (out.length > 1 && Math.abs(out.at(-1)) <= scale * ROUNDOFF && !setsRoot(out)) out.pop();
  return out;
}

/** Whether the top coefficient is more than round-off at the size of the
 *  largest root that the rest of the polynomial has. */
function setsRoot(coefficients) {
  const n = coefficients.length - 1;
  const top = Math.abs(coefficients[n]);
  let m = n - 1;
  while (m > 0 && !coefficients[m]) m -= 1;
  const next = Math.abs(coefficients[m]);
  if (!top || !next) return false;
  // With m = 0 the rest has no root to compare with. A power skipped (s^2 + 1e18)
  // is as written, not round-off.
  if (!m) return n > 1;
  const root = Math.max(...coefficients.slice(0, m).map((v, i) => Math.abs(v / coefficients[m]) ** (1 / (m - i))));
  return root > 0 && top * root ** (n - m) > next * ROUNDOFF;
}

/** Round-off coefficients set to zero: each ROUNDOFF of the largest or less. */
export function cleanPolynomial(coefficients) {
  const scale = Math.max(...coefficients.map(Math.abs), 0);
  return coefficients.map((v) => (Math.abs(v) <= scale * ROUNDOFF ? 0 : v));
}
