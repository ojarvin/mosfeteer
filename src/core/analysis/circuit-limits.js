/**
 * The limits of real circuits in a simulation (`analysisValues.flow.limits`):
 * `{ jitter, outputs: { H1: '1' } }`. `jitter` is the clock's rms jitter as a
 * fraction of its period, and `outputs` the full scales that each integrator's
 * output clips at. Each is text: a number (0.001, 1/1000, 500u) or
 * a coefficient's name, which gets a slider and can be swept. No analysis
 * imports, so the model can read it.
 */

import { frequencyNumber } from './optimize-setup.js';

const NAME = /^[A-Za-z]\w{0,40}$/;

/** A limit's text as it is kept, or null for one that does not read. */
export function limitText(text) {
  const raw = String(text ?? '').trim();
  if (NAME.test(raw)) return raw;
  return raw.length <= 40 && frequencyNumber(raw) >= 0 ? raw : null;
}

/** The limits as saved, checked; null for none. */
export function normalizeLimits(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const jitter = limitText(raw.jitter);
  const outputs = Object.fromEntries(Object.entries(raw.outputs || {})
    .map(([refdes, text]) => [refdes, limitText(text)]).filter(([refdes, text]) => refdes.length <= 80 && text));
  if (!jitter && !Object.keys(outputs).length) return null;
  return { ...(jitter ? { jitter } : {}), ...(Object.keys(outputs).length ? { outputs } : {}) };
}

/** A circuit's limits, those of blocks that it still has. */
export function limitsOf(circuit) {
  const { jitter, outputs = {} } = circuit.analysisValues?.flow?.limits || {};
  return { jitter: jitter || null, outputs: Object.entries(outputs).filter(([refdes]) => circuit.components.has(refdes)) };
}

/** A limit's number at the coefficients' `values`. */
export const limitNumber = (text, values = {}) => (NAME.test(text) ? values[text] ?? 1 : frequencyNumber(text));

/** The coefficients that the limits name. */
export function limitSymbols(circuit) {
  const { jitter, outputs } = limitsOf(circuit);
  return [jitter, ...outputs.map(([, text]) => text)].filter((text) => text && NAME.test(text));
}
