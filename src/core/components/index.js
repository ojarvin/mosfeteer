import { resistor } from './resistor.js';
import { capacitor } from './capacitor.js';
import { inductor } from './inductor.js';
import { transformer } from './transformer.js';
import { diode } from './diode.js';
import { nmos } from './nmos.js';
import { pmos } from './pmos.js';
import { nmosb } from './nmosb.js';
import { pmosb } from './pmosb.js';
import { npn } from './npn.js';
import { pnp } from './pnp.js';
import { ground } from './ground.js';
import { vcm } from './vcm.js';
import { supply } from './supply.js';
import { portInput, portOutput, portInputOutput, port } from './port.js';
import { current_source, voltage_source } from './current.js';
import { vccs, vcvs } from './vccs.js';
import { impedance } from './impedance.js';
import { opamp, opampDiff, opampDiffCmfb, gm, gmCmfb, comparator, comparatorClocked, inverter, buffer, tristateInverter, tristateBuffer, and2_gate, nand2_gate, or2_gate, nor2_gate, xor2_gate, xnor2_gate, and3_gate, nand3_gate, or3_gate, nor3_gate, xor3_gate, xnor3_gate } from './logic.js';
import { adc, dac, adcDiff, dacDiff } from './converter.js';
import { dff, dff_qb, dff_clkb, dff_clkb_qb, dff_rst, dff_rst_qb, dff_clkb_rst, dff_clkb_rst_qb, dff_rstb, dff_rstb_qb, dff_clkb_rstb, dff_clkb_rstb_qb, latch, latch_qb, latch_enb, latch_enb_qb, latch_rst, latch_rst_qb, latch_enb_rst, latch_enb_rst_qb, latch_rstb, latch_rstb_qb, latch_enb_rstb, latch_enb_rstb_qb } from './flipflop.js';
import { variable_resistor, variable_capacitor, variable_inductor } from './variable.js';
import { solder } from './solder.js';
import { switch_open, switch_closed } from './switch.js';
import { block } from './block.js';
import { chopper } from './chopper.js';
import { mux } from './mux.js';
import { signal_sum, signal_multiply, oscillator, filter_lpf, filter_hpf, filter_bpf, filter_notch, tf_s, tf_z, tf_dac, tf_dac_rz, tf_delay, tf_zdelay, gain, sampler, quantizer, dither, tone, constant, downsample, upsample } from './signal-flow.js';

/** All registered symbol definitions, keyed by type name. */
export const symbolTypes = {
  resistor,
  capacitor,
  inductor,
  transformer,
  impedance,
  diode,
  nmos,
  pmos,
  nmosb,
  pmosb,
  npn,
  pnp,
  ground,
  vcm,
  supply,
  input: portInput,
  output: portOutput,
  inputoutput: portInputOutput,
  port,
  current_source,
  voltage_source,
  vccs,
  vcvs,
  opamp,
  opamp_diff: opampDiff,
  opamp_diff_cmfb: opampDiffCmfb,
  gm,
  gm_cmfb: gmCmfb,
  comparator,
  comparator_clocked: comparatorClocked,
  inverter,
  buffer,
  tristate_inverter: tristateInverter,
  tristate_buffer: tristateBuffer,
  mux,
  and2_gate,
  nand2_gate,
  or2_gate,
  nor2_gate,
  xor2_gate,
  xnor2_gate,
  and3_gate,
  nand3_gate,
  or3_gate,
  nor3_gate,
  xor3_gate,
  xnor3_gate,
  adc,
  dac,
  adc_diff: adcDiff,
  dac_diff: dacDiff,
  dff,
  dff_qb,
  dff_clkb,
  dff_clkb_qb,
  dff_rst,
  dff_rst_qb,
  dff_clkb_rst,
  dff_clkb_rst_qb,
  dff_rstb,
  dff_rstb_qb,
  dff_clkb_rstb,
  dff_clkb_rstb_qb,
  latch,
  latch_qb,
  latch_enb,
  latch_enb_qb,
  latch_rst,
  latch_rst_qb,
  latch_enb_rst,
  latch_enb_rst_qb,
  latch_rstb,
  latch_rstb_qb,
  latch_enb_rstb,
  latch_enb_rstb_qb,
  variable_resistor,
  variable_capacitor,
  variable_inductor,
  solder,
  switch_open,
  switch_closed,
  chopper,
  block,
  signal_sum,
  signal_multiply,
  filter_lpf,
  filter_hpf,
  filter_bpf,
  filter_notch,
  oscillator,
  tf_s,
  tf_z,
  tf_dac,
  tf_dac_rz,
  tf_delay,
  tf_zdelay,
  gain,
  sampler,
  downsample,
  upsample,
  quantizer,
  dither,
  tone,
  constant,
};

/** Ordered list of type names (for palettes / docs). */
export const symbolTypeNames = Object.keys(symbolTypes);

/** Look up a symbol definition by type; throws on unknown type. */
export function getSymbol(type) {
  const def = Object.hasOwn(symbolTypes, type) ? symbolTypes[type] : undefined;
  if (!def) {
    throw new Error(`unknown component type "${type}"; known: ${symbolTypeNames.join(', ')}`);
  }
  return def;
}

/** Terminal names a part joins in series when dropped along a straight wire:
 * the declared `seriesTerminals` pair -- the pins in line across the body
 * (MOS drain/source, BJT collector/emitter, a sum's or multiplier's w/e, a
 * flip-flop's or latch's data/Q, a tri-state gate's a/y, a three-input
 * gate's middle input/y, a block's left/right midpoints) -- or both pins of
 * any two-terminal part. Returns null for other parts. */
export function seriesTerminalNames(def) {
  if (Array.isArray(def?.seriesTerminals) && def.seriesTerminals.length === 2) return [...def.seriesTerminals];
  const terminals = def?.terminals || [];
  return terminals.length === 2 ? terminals.map((terminal) => terminal.name) : null;
}
