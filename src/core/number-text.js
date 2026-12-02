/**
 * Numbers as the reader sees them: one count of significant figures, one
 * range shown plainly, one way to write a power of ten and an SI prefix.
 * The equations, the analysis windows' lists and tables, their messages,
 * and the numbers they put in fields all go through these.
 */

import { siParts } from './si.js';

/** Significant figures a number is shown to. */
export const SHOWN_DIGITS = 4;
/** Shown plainly from this ... */
const PLAIN_LOW = 1e-3;
/** ... to under this; outside, as a power of ten. */
const PLAIN_HIGH = 1e5;

/** A number rounded to `digits` significant figures (a number, -0 as 0). */
export const rounded = (x, digits = SHOWN_DIGITS) => Number(x.toPrecision(digits)) + 0;

/** A number as plain text, rounded: `1.234`, `2.5e-7` (as a field reads it back). */
export const numberText = (x, digits = SHOWN_DIGITS) => (Number.isFinite(x) ? String(rounded(x, digits)) : String(x));

/** A number as TeX, rounded: plain from 10^-3 to under 10^5, else as
 *  `2.5 \cdot 10^{-7}` (`10^{-7}` for a mantissa of 1). */
export function numberTex(x, digits = SHOWN_DIGITS) {
  if (!Number.isFinite(x)) return String(x);
  const magnitude = Math.abs(x);
  if (magnitude === 0) return '0';
  if (magnitude >= PLAIN_LOW && magnitude < PLAIN_HIGH && Math.abs(rounded(x, digits)) < PLAIN_HIGH) return numberText(x, digits);
  let exponent = Math.floor(Math.log10(magnitude));
  let mantissa = rounded(x / 10 ** exponent, digits);
  // 9.9996 rounds to 10: that is the next power.
  if (Math.abs(mantissa) >= 10) {
    mantissa = rounded(mantissa / 10, digits);
    exponent += 1;
  }
  return `${mantissa === 1 ? '' : mantissa === -1 ? '-' : `${mantissa} \\cdot `}10^{${exponent}}`;
}

/** A number with its unit and an SI prefix, rounded: `64.37 µV`; plain
 *  past the prefixes. `space` between the number and the unit. */
export function siText(x, unit = '', { digits = SHOWN_DIGITS, space = ' ' } = {}) {
  const parts = siParts(rounded(x, digits));
  return parts ? `${rounded(parts.number, digits)}${space}${parts.prefix}${unit}` : `${numberText(x, digits)}${space}${unit}`;
}
