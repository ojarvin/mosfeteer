/**
 * How the symbols group for people: the insert menu's sections and the
 * symbol reference sheet's rows. Grouping is derived from the type name, so
 * a symbol added to the registry lands in its section without a list to
 * update; one that fits no rule still appears, under "Other".
 *
 * Browse order is analog first, digital second, with the interface ports
 * kept above both macros and the digital cells.
 */

import { symbolTypeNames } from './index.js';

export const SYMBOL_CATEGORY_RULES = [
  ['Passives', /^(variable_)?(resistor|capacitor|inductor)$|^(impedance|transformer|diode)$/],
  ['Semiconductors / actives', /^(nmos|pmos|nmosb|pmosb|npn|pnp)$/],
  ['Switches', /^switch_|^chopper$/],
  ['Sources & power', /^(current_source|voltage_source|vccs|vcvs|supply|ground|vcm)$/],
  ['Interfaces / ports', /^(input|output|inputoutput|port)$/],
  ['Macros', /^(opamp|opamp_diff|opamp_diff_cmfb|gm|gm_cmfb|comparator|comparator_clocked|adc|dac|adc_diff|dac_diff)$/],
  ['Logic', /^(inverter|buffer|tristate_(inverter|buffer)|mux|.*_gate)$/],
  ['Sequential', /^(?:dff|latch)(?:_|$)/],
  // Block-diagram drawing parts; the signal-flow analysis reads only the
  // next group's.
  ['Block diagram', /^(block|filter_(lpf|hpf|bpf|notch)|oscillator)$/],
  ['Signal flow', /^(signal_(sum|multiply)|tf_(s|z|dac|dac_rz|delay|zdelay)|gain|sampler|downsample|upsample|quantizer|dither|tone|constant)$/],
];

/** Block-diagram and signal-flow parts: the router keeps two cells of room
 *  around them where it can (router.js roomScore), not one as around
 *  schematic parts. */
const ROOMY = new RegExp(SYMBOL_CATEGORY_RULES.filter(([title]) => title === 'Block diagram' || title === 'Signal flow').map(([, rule]) => rule.source).join('|'));
export const roomyType = (type) => ROOMY.test(type);

/** Where a category's families start a new row on the symbol sheet: each
 *  rule takes its types into one row (wrapping if long), in rule order; the
 *  rest share a final row. */
export const SYMBOL_SHEET_ROWS = {
  Logic: [/^(inverter|buffer|tristate_|mux)/, /2_gate$/, /3_gate$/],
  Sequential: [/^dff(?!.*rstb)/, /^dff.*rstb/, /^latch(?!.*rstb)/, /^latch.*rstb/],
};

/** Each placeable symbol (not the solder annotation), by category:
 *  [{ title, types }] in browse order, registry order within each. */
export function symbolCategories(types = symbolTypeNames) {
  const placeable = types.filter((type) => type !== 'solder');
  const groups = SYMBOL_CATEGORY_RULES.map(([title, rule]) => ({ title, types: placeable.filter((type) => rule.test(type)) }));
  const grouped = new Set(groups.flatMap((group) => group.types));
  groups.push({ title: 'Other', types: placeable.filter((type) => !grouped.has(type)) });
  return groups.filter((group) => group.types.length);
}

const DOMAIN_OF = { 'Signal flow': 'flow', 'Block diagram': 'flow', Logic: 'logic', Sequential: 'logic', 'Interfaces / ports': null, Other: null };
const RAILS = new Set(['supply', 'ground', 'vcm']);

/** What a drawing is mostly made of: 'flow' (a block diagram), 'logic' (gates
 *  and flip-flops), or 'circuit', which an empty drawing is too. Ports, rails,
 *  and junction dots are in all of them and do not count. */
export function drawingDomain(circuit) {
  const counts = { circuit: 0, flow: 0, logic: 0 };
  for (const { type } of circuit.components.values()) {
    if (RAILS.has(type) || type === 'solder') continue;
    const category = SYMBOL_CATEGORY_RULES.find(([, rule]) => rule.test(type))?.[0] || 'Other';
    const domain = category in DOMAIN_OF ? DOMAIN_OF[category] : 'circuit';
    if (domain) counts[domain] += 1;
  }
  return Object.keys(counts).reduce((best, domain) => (counts[domain] > counts[best] ? domain : best), 'circuit');
}
