/**
 * Frequency grids, decibels, and response points: how each analysis
 * samples and plots a response. One grid density, one floor for a silent
 * signal, one unwrapping of phase.
 */

import { cabs, cfinite } from './complex.js';

/** Points a decade on a response curve. */
export const POINTS_PER_DECADE = 40;
/** Points a decade where a response ripples (delays, mixed s and z). */
export const RIPPLE_POINTS_PER_DECADE = 120;
/** The lowest normalized frequency f/fs a curve starts at. */
export const LOWEST_NORMALIZED_F = 1e-4;
/** A magnitude plot's floor (dB): a level under it is drawn but does not
 *  stretch the axis. */
export const PLOT_FLOOR_DB = -400;
/** A dBFS plot's: a bin under it holds only the arithmetic's rounding. */
export const SPECTRUM_FLOOR_DB = -200;
/** A level of nothing, in dB, where nothing says otherwise: under each plot's floor. */
const ZERO_DB = -6000;
/** A peak of nothing, in dBFS: under any limit, still a number to plot. */
export const SILENT_DB = -300;

/**
 * Frequencies evenly spaced on a log axis, from 10^low to 10^high (both
 * exponents), `perDecade` a decade; the last one at 10^high.
 */
export function logFrequencies(low, high, perDecade = POINTS_PER_DECADE) {
  const count = Math.round((high - low) * perDecade);
  return Array.from({ length: count + 1 }, (_, i) => 10 ** Math.min(high, low + i / perDecade));
}

/** `count` frequencies at the middles of equal steps on a log axis, `low` to `high`. */
export function logBinCenters(low, high, count) {
  const a = Math.log10(low);
  const b = Math.log10(high);
  return Array.from({ length: count }, (_, i) => 10 ** (a + ((b - a) * (i + 0.5)) / count));
}

/** An amplitude ratio in dB; `silent` for none (zero, or not a positive number). */
export const amplitudeDb = (ratio, silent = ZERO_DB) => (ratio > 0 ? 20 * Math.log10(ratio) : silent);
/** A power ratio in dB; `silent` for none. */
export const powerDb = (ratio, silent = ZERO_DB) => (ratio > 0 ? 10 * Math.log10(ratio) : silent);
/** A peak against full scale, in dBFS; `silent` for none. */
export const dbfs = (peak, fullScale, silent = SILENT_DB) => (peak > 0 ? 20 * Math.log10(peak / fullScale) : silent);

/** A phase in degrees moved by whole turns to within half a turn of `reference`. */
export function unwrapDegrees(phase, reference) {
  if (reference === null || reference === undefined) return phase;
  let out = phase;
  while (out - reference > 180) out -= 360;
  while (out - reference < -180) out += 360;
  return out;
}

/** A complex response value's point on a curve: `{ f, db, phase }`, its
 *  phase unwrapped against `reference` (degrees). Null when not finite. */
export function responsePoint(f, h, reference = null) {
  if (!h || !cfinite(h)) return null;
  return { f, db: amplitudeDb(cabs(h)), phase: unwrapDegrees((Math.atan2(h.im, h.re) * 180) / Math.PI, reference) };
}

/**
 * A response's points over `frequencies`, `hAt(f)` its complex value
 * there: phase unwrapped along the curve, a non-finite value skipped.
 * Null when `hAt` gives null (a symbol with no number).
 */
export function responsePoints(frequencies, hAt) {
  const points = [];
  let previous = null;
  for (const f of frequencies) {
    const h = hAt(f);
    if (h === null) return null;
    const point = responsePoint(f, h, previous);
    if (!point) continue;
    previous = point.phase;
    points.push(point);
  }
  return points;
}
