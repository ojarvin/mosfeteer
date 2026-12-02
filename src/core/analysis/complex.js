/** Complex numbers as { re, im }: the one arithmetic every numeric response,
 *  root finder, and solver uses. */

export const c = (re, im = 0) => ({ re, im });
export const cadd = (a, b) => c(a.re + b.re, a.im + b.im);
export const csub = (a, b) => c(a.re - b.re, a.im - b.im);
export const cmul = (a, b) => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
export const cdiv = (a, b) => {
  const d = b.re * b.re + b.im * b.im;
  return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d);
};
export const cinv = (a) => {
  const d = a.re * a.re + a.im * a.im;
  return c(a.re / d, -a.im / d);
};
export const cabs = (a) => Math.hypot(a.re, a.im);
/** e^{jθ}. */
export const cexpi = (theta) => c(Math.cos(theta), Math.sin(theta));
export const cfinite = (a) => Number.isFinite(a.re) && Number.isFinite(a.im);
/** a^n, n a whole number (negative: the inverse). */
export function cpow(a, n) {
  let out = c(1);
  for (let i = 0; i < Math.abs(n); i++) out = cmul(out, a);
  return n < 0 ? cinv(out) : out;
}

/** p(z) and p'(z) by Horner, real coefficients low power first. */
export function horner(coefficients, z) {
  let value = c(0);
  let derivative = c(0);
  for (let i = coefficients.length - 1; i >= 0; i--) {
    derivative = cadd(cmul(derivative, z), value);
    value = cadd(cmul(value, z), c(coefficients[i]));
  }
  return { value, derivative };
}

/** p(z) by Horner, real coefficients low power first. */
export function polyAt(coefficients, z) {
  let re = 0;
  let im = 0;
  for (let i = coefficients.length - 1; i >= 0; i--) {
    const next = re * z.re - im * z.im + coefficients[i];
    im = re * z.im + im * z.re;
    re = next;
  }
  return c(re, im);
}
