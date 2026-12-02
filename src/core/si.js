/**
 * SI prefixes: what each typed one means, and how each is shown. One table
 * for the calculator, part values, MOS sizes, the parts table, and plot
 * ticks. Micro is shown as the micro sign µ (U+00B5); the Greek μ (U+03BC)
 * and `u` are read as micro too.
 */

/** The micro sign, as every prefix shows it. */
export const MICRO = 'µ';

/** Each typed prefix's power of ten (SPICE letters: m milli, M and meg mega). */
export const SI_INPUT = Object.freeze({
  a: -18, f: -15, p: -12, n: -9, u: -6, [MICRO]: -6, 'μ': -6, m: -3, '': 0,
  k: 3, K: 3, meg: 6, Meg: 6, MEG: 6, M: 6, G: 9, T: 12,
});

/** Each power of ten under one, its prefix as typed in plain letters (u for micro). */
export const SI_LETTER = Object.freeze({ '-18': 'a', '-15': 'f', '-12': 'p', '-9': 'n', '-6': 'u', '-3': 'm' });

/** Each power of ten (a multiple of 3), its prefix as shown. */
export const SI_SHOWN = Object.freeze({
  '-18': 'a', '-15': 'f', '-12': 'p', '-9': 'n', '-6': MICRO, '-3': 'm', 0: '',
  3: 'k', 6: 'M', 9: 'G', 12: 'T', 15: 'P', 18: 'E',
});

/** A typed prefix's power of ten (case kept, then lower case), or undefined. */
export const prefixExponent = (typed) => SI_INPUT[typed] ?? SI_INPUT[String(typed).toLowerCase()];

/** A typed prefix as shown (u as µ, K as k, meg as M), or undefined. */
export const shownPrefix = (typed) => {
  const exponent = prefixExponent(typed);
  return exponent === undefined ? undefined : SI_SHOWN[exponent];
};

/**
 * `value` as a number with an SI prefix, `{ number, prefix }`: the prefix
 * of its thousands, from 10^`low` to 10^`high`; null for zero, a value
 * outside those, or one that is not finite.
 */
export function siParts(value, { low = -15, high = 12 } = {}) {
  const magnitude = Math.abs(value);
  if (!Number.isFinite(value) || value === 0 || magnitude < 10 ** low * (1 - 1e-12) || magnitude >= 10 ** (high + 3)) return null;
  // To the prefix below 1e-12 under the value's own thousands: 999.9999999999 is 1k.
  const power = Math.max(low, Math.min(high, 3 * Math.floor(Math.log10(magnitude * (1 + 1e-12)) / 3)));
  return { number: value / 10 ** power, prefix: SI_SHOWN[power] };
}
