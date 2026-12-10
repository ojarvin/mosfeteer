import { analyzeSmallSignalV2 } from './engine.js';
import { adaptCombinedReport } from './report-adapter.js';

const PASSTHROUGH_OPTIONS = Object.freeze([
  'input', 'output', 'ports', 'reference', 'acGrounds', 'deviceRegions',
  'values', 'parameters', 'params', 's', 'variable', 'ops', 'maxOperations',
  'budget', 'valueOf', 'resolveValue',
  'topologicalSolve', 'topologicalPresentation', 'transferFunctions', 'loopGain',
  'millerApproximation',
]);

function engineOptions(options) {
  const supported = {};
  for (const key of PASSTHROUGH_OPTIONS) {
    if (options[key] !== undefined) supported[key] = options[key];
  }
  return {
    ...supported,
    ...(options.neglectBodyEffect === undefined ? {} : { ignoreBodyEffect: options.neglectBodyEffect }),
    ...(options.highIntrinsicGain === undefined ? {} : { gmroLarge: options.highIntrinsicGain }),
    ...(options.neglectChannelLengthModulation === undefined
      ? {}
      : { ignoreChannelLengthModulation: options.neglectChannelLengthModulation }),
    ...(options.dominantPole === undefined ? {} : { dominantPoleApproximation: options.dominantPole }),
  };
}

/** Run one exact symbolic solve and expose the stable combined report shape. */
export function analyzeSmallSignal(circuit, options = {}) {
  return adaptCombinedReport(analyzeSmallSignalV2(circuit, engineOptions(options)));
}

/** Return true when an expression retains the Laplace variable. */
export function expressionHasFrequency(value, seen = new Set()) {
  if (value == null || typeof value !== 'object') {
    return typeof value === 'string' && /(?:^|[^A-Za-z])s(?:[^A-Za-z]|$)/.test(value);
  }
  if (seen.has(value)) return false;
  seen.add(value);
  if (value.kind === 'symbol') return value.name === 's';
  return [
    value.expression,
    value.numerator,
    value.denominator,
    value.base,
    ...(value.terms || []),
    ...(value.factors || []),
  ].some((child) => expressionHasFrequency(child, seen));
}
