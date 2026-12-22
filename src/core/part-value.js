/**
 * A part's value -- a resistance, a capacitance, a source's level -- read
 * with its unit (`valueText`: 8p is 8 pF, 1M is 1 MΩ), and the label that
 * can show it on the drawing. The label is an owned math label
 * (`PART_VALUE_ROLE`), a projection of the value as a transistor's size
 * label is of its size (mos-size.js): `8 pF`, below the name (`beside`) or
 * in its place (`replace`). With neither
 * (`ComponentInstance#valueLabel` null, the default) the value draws
 * nothing; a parts table (parts-table.js) shows it.
 */

import { sizeReplacedNameLabels } from './mos-size.js';
import { prefixExponent, shownPrefix } from './si.js';
import { bracedScripts } from './tex-markup.js';

export const PART_VALUE_ROLE = 'part-value';
/** How a value label stands: below the name, or in its place. */
export const VALUE_LABEL_MODES = new Set(['beside', 'replace']);

/** Parts with a value read in a unit: passives and sources. */
export const VALUE_TYPES = new Set([
  'resistor', 'capacitor', 'inductor', 'impedance',
  'variable_resistor', 'variable_capacitor', 'variable_inductor',
  'current_source', 'voltage_source',
]);

/** Between a number and its unit, as TeX's \, sets it. */
export const THIN_SPACE = ' ';

/** The unit each valued part's value is in. */
const UNITS = {
  resistor: 'Ω', variable_resistor: 'Ω', impedance: 'Ω',
  capacitor: 'F', variable_capacitor: 'F',
  inductor: 'H', variable_inductor: 'H',
  current_source: 'A', voltage_source: 'V',
};

// A value's SI prefix as typed, read and shown as si.js has them (M and
// meg are mega, m milli, u micro). A capital F or A alone is the unit: 10F
// is 10 farads, 10f is 10 femtofarads.
const VALUE = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*([mM][eE][gG]|[afpnuµμmkPNUKMGT]|[FA](?=[fFhHaAvVΩ])|)\s*(?:Ω|[oO][hH][mM][sS]?|[fFhHaAvV])?$/;

/** A value as the table shows it: the number as typed, then its unit, 8p
 *  as 8 pF, 1.5n as 1.5 nF, 1M as 1 MΩ. Anything that is not a number
 *  (R_L, g_m) is shown as typed. */
export function valueText(value, type) {
  const text = String(value ?? '').trim();
  const unit = UNITS[type];
  const match = unit && text.match(VALUE);
  if (!match) return text;
  const prefix = shownPrefix(match[2]);
  if (prefix === undefined) return text;
  return `${match[1]}${THIN_SPACE}${prefix}${unit}`;
}

/** A value's number (8p is 8e-12, 1M and 1meg are 1e6), or NaN for one
 *  that is not a number (R_L). */
export function valueNumber(value) {
  const match = String(value ?? '').trim().match(VALUE);
  if (!match) return NaN;
  const exponent = prefixExponent(match[2]);
  const [digits, typed = '0'] = match[1].split(/e/i);
  return exponent === undefined ? NaN : Number(`${digits}e${Number(typed) + exponent}`);
}

/** The unit a part's value is in (Ω, F, H, A, V), or null. */
export function valueUnit(type) {
  return UNITS[type] || null;
}

/** Whether a value reads as a number with its unit (8p, 10k), not a
 *  symbol (R_L). */
export function isNumberValue(value, type) {
  return valueText(value, type).includes(THIN_SPACE);
}

/** A value that is not a number as label markup: math delimiters dropped,
 *  and a script without braces taking the whole run after it, as analysis
 *  reads a name (FSR_DPS is FSR_{DPS}, V_DD/2 is V_{DD}/2). A number is
 *  valueText. The window, the table, and the label all read it so. */
export function valueMarkup(value, type) {
  const text = valueText(value, type);
  if (text.includes(THIN_SPACE)) return text;
  const source = text.length >= 2 && text.startsWith('$') && text.endsWith('$') ? text.slice(1, -1) : text;
  return bracedScripts(source);
}

/** A value as TeX: a number and its unit upright, `\mathrm{8\,pF}`; a
 *  value that is not a number as valueMarkup reads it (R_{L}). */
export function valueTex(value, type) {
  const text = valueText(value, type);
  const [number, unit] = text.split(THIN_SPACE);
  return unit !== undefined ? `\\mathrm{${number}\\,${unit}}` : valueMarkup(value, type);
}

/** The value label's TeX: the value alone, below the name or in its
 *  place. */
export function valueLabelTex(component) {
  return `$${valueTex(component.value, component.type)}$`;
}

/** Name labels a size or value label stands in for, so nothing draws or
 *  picks them. */
export function replacedNameLabels(circuit) {
  const hidden = sizeReplacedNameLabels(circuit);
  for (const component of circuit.components.values()) {
    if (component.valueLabel !== 'replace' || !String(component.value ?? '').trim()) continue;
    const name = circuit.labelOf(component.refdes);
    if (name) hidden.add(name.id);
  }
  return hidden;
}
