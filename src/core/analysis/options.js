/** Canonical small-signal form options and the form as saved with a design. */

import { nameList } from '../bus.js';

export const ANALYSIS_OPTION_DEFAULTS = Object.freeze({
  // Model simplifications: they change the small-signal model itself.
  neglectBodyEffect: true,
  neglectChannelLengthModulation: false,
  millerApproximation: true,
  parasitics: false,
  // Equation approximations: they change only the displayed expression.
  highIntrinsicGain: true,
  dominantPole: false,
  // The poles' coefficients as capacitor time constants: one more solve per
  // capacitor (and per pair, for b2), so off until asked for.
  timeConstants: false,
  // Show large or recurring sums as named symbols with a "where" block.
  nameSubexpressions: true,
  // Which transfer functions to derive, in report order; zero or more.
  transferFunctions: Object.freeze(['Av']),
  // Noise densities: each generator adds one solve column, so both are off
  // until asked for. `noiseSources` null means each noisy device.
  noiseThermal: false,
  noiseFlicker: false,
  // The input-referred densities are the ones compared against a signal;
  // the output-referred ones are extra rows. They show on request.
  noiseOutput: false,
  noiseSources: null,
});

/** A refdes list, null for "all", or undefined when `value` is neither. */
function noiseSourcesValue(value) {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  return [...new Set(value.map((name) => String(name).trim()).filter(Boolean))];
}

/**
 * The engine's `noise` request for normalized options, or undefined when no
 * noise kind is selected.
 */
export function analysisNoiseRequest(options = {}) {
  if (!options.noiseThermal && !options.noiseFlicker) return undefined;
  return {
    thermal: Boolean(options.noiseThermal),
    flicker: Boolean(options.noiseFlicker),
    output: Boolean(options.noiseOutput),
    sources: options.noiseSources ?? null,
  };
}

const TRANSFER_FUNCTIONS = Object.freeze(['Av', 'Zm', 'Gm', 'Ai']);

/** A known subset in report order, or undefined when `value` is not a list. */
function transferFunctionValue(value) {
  if (!Array.isArray(value)) return undefined;
  const names = new Set(value.map((name) => String(name).trim()));
  return TRANSFER_FUNCTIONS.filter((name) => names.has(name));
}

function has(object, key) {
  return object != null && Object.prototype.hasOwnProperty.call(object, key);
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && (value === 0 || value === 1)) return value === 1;
  if (typeof value !== 'string') return undefined;
  if (/^(?:true|yes|on|1)$/i.test(value.trim())) return true;
  if (/^(?:false|no|off|0)$/i.test(value.trim())) return false;
  return undefined;
}

function objectValue(value) {
  return value && typeof value === 'object' ? value : {};
}

function firstBoolean(source, key) {
  if (!has(source, key)) return undefined;
  return booleanValue(source[key]);
}

function canonicalOptions(value) {
  const root = objectValue(value);
  const nested = objectValue(root.options);
  const options = analysisOptionDefaults();
  for (const name of Object.keys(ANALYSIS_OPTION_DEFAULTS)) {
    if (typeof ANALYSIS_OPTION_DEFAULTS[name] !== 'boolean') continue;
    const selected = firstBoolean(root, name) ?? firstBoolean(nested, name);
    if (selected !== undefined) options[name] = selected;
  }
  const transferFunctions = transferFunctionValue(root.transferFunctions) ?? transferFunctionValue(nested.transferFunctions);
  if (transferFunctions) options.transferFunctions = transferFunctions;
  const noiseSources = has(root, 'noiseSources') ? noiseSourcesValue(root.noiseSources) : noiseSourcesValue(nested.noiseSources);
  if (noiseSources !== undefined) options.noiseSources = noiseSources;
  if (options.neglectChannelLengthModulation) options.highIntrinsicGain = false;
  return options;
}

function parseEntries(value) {
  if (value instanceof Map) return [...value.entries()];
  if (Array.isArray(value)) {
    return value.map((entry) => {
      if (Array.isArray(entry)) return entry;
      const match = String(entry).trim().match(/^([^:=\s]+)\s*[:=]\s*(\S+)$/);
      return match ? [match[1], match[2]] : null;
    }).filter(Boolean);
  }
  if (value && typeof value === 'object') return Object.entries(value);
  return nameList(String(value || '').replace(/\s*([:=])\s*/g, '$1')).map((entry) => {
    const match = String(entry).trim().match(/^([^:=\s]+)\s*[:=]\s*(\S+)$/);
    return match ? [match[1], match[2]] : null;
  }).filter(Boolean);
}

function regionName(value) {
  if (value && typeof value === 'object') {
    if (value.region !== undefined) return value.region;
    if (value.model !== undefined) return value.model;
    if (value.triode === true) return 'triode';
    return undefined;
  }
  return value;
}

/** Keep the only supported model override in its structured canonical form. */
function normalizeDeviceRegions(value) {
  const regions = {};
  for (const [rawRefdes, rawRegion] of parseEntries(value)) {
    const refdes = String(rawRefdes || '').trim();
    const region = String(regionName(rawRegion) || '').trim().toLowerCase();
    if (refdes && region === 'triode') regions[refdes] = { region: 'triode' };
  }
  return Object.fromEntries(Object.entries(regions).sort(([left], [right]) => (
    left < right ? -1 : left > right ? 1 : 0
  )));
}

function normalizedList(value) {
  const values = Array.isArray(value) || value instanceof Set ? [...value] : nameList(value);
  return [...new Set(values.map((item) => String(item).trim()).filter(Boolean))].join(' ');
}

/** Distinct non-empty strings from a stored list; anything else is empty. */
function stringList(value) {
  return Array.isArray(value) ? [...new Set(value.map((item) => String(item).trim()).filter(Boolean))] : [];
}

/** Return a fresh copy of the concise default presentation options. */
export function analysisOptionDefaults() {
  return { ...ANALYSIS_OPTION_DEFAULTS, transferFunctions: [...ANALYSIS_OPTION_DEFAULTS.transferFunctions] };
}

/** Normalize only the canonical request contract; legacy aliases are ignored. */
export function normalizeAnalysisOptions(value = {}) {
  const source = objectValue(value);
  const options = canonicalOptions(source);
  const regions = normalizeDeviceRegions(source.deviceRegions ?? source.options?.deviceRegions);
  if (Object.keys(regions).length) options.deviceRegions = regions;
  return options;
}

/** The small-signal form as saved with a design (`Circuit#windows.analysis`),
 *  its fields normalized. */
export function readAnalysisFormState(value = {}) {
  const source = objectValue(value);
  return {
    input: String(source.input || '').trim(),
    output: String(source.output || '').trim(),
    acGrounds: normalizedList(source.acGrounds),
    deviceRegions: normalizeDeviceRegions(source.deviceRegions ?? source.options?.deviceRegions),
    options: canonicalOptions(source),
    annotationExcluded: stringList(source.annotationExcluded),
    collapsedGroups: stringList(source.collapsedGroups),
  };
}

/** The assumptions an annotated analysis lists under its equations, as TeX:
 *  the approximations applied, and any Miller approximation made. */
export function annotationAssumptions(report) {
  const options = report?.analysisOptions || {};
  const lines = [];
  if (options.highIntrinsicGain) lines.push('g_{m}r_{o} \\gg 1');
  if (options.neglectChannelLengthModulation) lines.push('r_{o} = \\infty');
  if (options.neglectBodyEffect) lines.push('g_{mb} = 0');
  if (options.dominantPoleApplied) lines.push('\\text{Dominant-pole approximation}');
  for (const assumption of report?.assumptions || []) {
    if (assumption.startsWith('Miller approximation')) lines.push(`\\text{${assumption}}`);
  }
  return lines;
}

/**
 * What the equations were taken under, as plain lines in label markup for
 * the table's Conditions: the nets held at AC ground for the port
 * quantities, where the loop was broken, and that the loop gain is solved
 * without the Miller split. A net held at AC ground for A_v can be the
 * loop's drive net: the line says so.
 */
export function annotationConditions(report) {
  const { grounds = [], otherInputs = [], loopAt = null } = report?.analysisOptions?.conditions || {};
  const lines = [];
  const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
  const held = [...grounds, ...otherInputs];
  if (held.length) lines.push(`${list(held)} at AC ground for the gains and impedances`);
  if (loopAt && report?.loop?.ok) {
    const [from, to] = String(loopAt).split(/\s+(?:to|->)\s+/);
    if (to) {
      const drive = grounds.includes(to.trim()) ? `; ${to.trim()} is driven, not held` : '';
      lines.push(`Loop gain from ${to.trim()} around to ${from.trim()}${drive}`);
    } else {
      lines.push(`Loop gain broken at ${loopAt}`);
    }
    if ((report?.assumptions || []).some((entry) => entry.startsWith('Miller approximation'))) {
      lines.push('T(s) without the Miller split; the loop stages with it');
    }
  }
  return lines;
}

const ANALYZED_TRANSISTORS = new Set(['nmos', 'pmos', 'nmosb', 'pmosb']);

/** Per-transistor overrides of the form's approximations, from each part's
 *  own `analysis` settings (its context menu): `{ refdes: options }`. */
export function analysisDeviceOptions(circuit) {
  const devices = {};
  for (const component of circuit.components.values()) {
    if (!ANALYZED_TRANSISTORS.has(component.type)) continue;
    const source = component.analysis || {};
    const options = {};
    if (typeof source.ignoreBodyEffect === 'boolean') options.neglectBodyEffect = source.ignoreBodyEffect;
    if (typeof source.gmroLarge === 'boolean') options.highIntrinsicGain = source.gmroLarge;
    if (source.channelLengthModulation === 'ignore') options.neglectChannelLengthModulation = true;
    if (source.channelLengthModulation === 'finite') options.neglectChannelLengthModulation = false;
    if (Object.keys(options).length) devices[component.refdes] = options;
  }
  return devices;
}
