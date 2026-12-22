/**
 * The parts in the rings that add one, by kind of drawing (`drawingDomain`).
 * An entry is a type, or a sector { label, types } whose first type a flick
 * places. The places of a palette do not change, so a flick learned one time
 * stays right. Sector 5 of each palette is More, which has the other palettes.
 */

export const MORE = 'more';

const PORTS = { label: 'Ports', types: ['input', 'output', 'inputoutput', 'port'] };

/** Short names, where the insert menu's name is too long for a tile. */
export const TILE_LABELS = {
  resistor: 'R', capacitor: 'C', inductor: 'L', transformer: 'T', impedance: 'Z', variable_resistor: 'Var. R', variable_capacitor: 'Var. C', variable_inductor: 'Var. L',
  switch_open: 'Open', switch_closed: 'Closed', current_source: 'I', voltage_source: 'V', supply: 'Supply', vcm: 'VCM',
  input: 'In', output: 'Out', inputoutput: 'In/out', port: 'Port',
  opamp_diff: 'Diff', opamp_diff_cmfb: 'CMFB', gm: 'Gm', gm_cmfb: 'Gm CMFB', comparator: 'Comp.', comparator_clocked: 'Clk. comp.', adc_diff: 'Diff. ADC', dac_diff: 'Diff. DAC',
  signal_sum: 'Sum', signal_multiply: 'Multiply', tf_z: 'H(z)', tf_s: 'H(s)', tf_zdelay: 'z⁻¹', tf_delay: 'Delay', tf_dac: 'DAC NRZ', tf_dac_rz: 'DAC RZ', downsample: 'Down', upsample: 'Up',
  filter_lpf: 'Low-pass', filter_hpf: 'High-pass', filter_bpf: 'Band-pass', filter_notch: 'Notch',
  tristate_inverter: 'Tri-st. inv.', tristate_buffer: 'Tri-st. buf.', mux: 'Mux',
};

const dffs = ['dff', 'dff_qb', 'dff_rst', 'dff_rstb', 'dff_clkb', 'dff_rst_qb', 'dff_rstb_qb', 'dff_clkb_qb', 'dff_clkb_rst', 'dff_clkb_rstb', 'dff_clkb_rst_qb', 'dff_clkb_rstb_qb'];
const latches = ['latch', 'latch_qb', 'latch_rst', 'latch_rstb', 'latch_enb', 'latch_rst_qb', 'latch_rstb_qb', 'latch_enb_qb', 'latch_enb_rst', 'latch_enb_rstb', 'latch_enb_rst_qb', 'latch_enb_rstb_qb'];

export const PALETTES = {
  circuit: { label: 'Circuit', symbol: 'nmos', sectors: [
    { label: 'NMOS', types: ['nmos', 'nmosb', 'npn'] },
    { label: 'Passives', types: ['resistor', 'capacitor', 'inductor', 'transformer', 'impedance', 'diode', 'variable_resistor', 'variable_capacitor', 'variable_inductor'] },
    { label: 'Switches', types: ['switch_open', 'switch_closed', 'chopper'] },
    { label: 'Sources', types: ['current_source', 'voltage_source', 'vccs', 'vcvs'] },
    { label: 'Rails, ports', types: ['ground', 'supply', 'vcm', ...PORTS.types] },
    MORE,
    { label: 'Macros', types: ['opamp', 'opamp_diff', 'opamp_diff_cmfb', 'gm', 'gm_cmfb', 'comparator', 'comparator_clocked', 'adc', 'dac', 'adc_diff', 'dac_diff'] },
    { label: 'PMOS', types: ['pmos', 'pmosb', 'pnp'] },
  ] },
  flow: { label: 'Signal flow', symbol: 'signal_sum', sectors: [
    { label: 'Sum', types: ['signal_sum', 'signal_multiply'] },
    'gain',
    { label: 'H(z)', types: ['tf_z', 'tf_s', 'tf_zdelay', 'tf_delay', 'tf_dac', 'tf_dac_rz'] },
    { label: 'Sampling', types: ['sampler', 'downsample', 'upsample'] },
    { label: 'Quantizer', types: ['quantizer', 'dither'] },
    MORE,
    { label: 'Sources', types: ['tone', 'constant', 'dither'] },
    PORTS,
  ] },
  logic: { label: 'Logic', symbol: 'nand2_gate', sectors: [
    { label: 'NAND', types: ['nand2_gate', 'nand3_gate', 'and2_gate', 'and3_gate'] },
    { label: 'NOR', types: ['nor2_gate', 'nor3_gate', 'or2_gate', 'or3_gate'] },
    { label: 'XOR', types: ['xor2_gate', 'xnor2_gate', 'xor3_gate', 'xnor3_gate'] },
    { label: 'Flip-flops', types: dffs },
    { label: 'Mux, latch', types: ['mux', ...latches] },
    MORE,
    PORTS,
    { label: 'Inverter', types: ['inverter', 'buffer', 'tristate_inverter', 'tristate_buffer'] },
  ] },
};

/** The drawn blocks that no analysis reads, one of More's sets. */
export const BLOCKS = { label: 'Blocks', types: ['block', 'filter_lpf', 'filter_hpf', 'filter_bpf', 'filter_notch', 'oscillator'] };

/** The parts of the ring at the end of a wire. Sectors 5 to 7 are the net
 *  label, the open end, and the search in all of them. */
export const WIRE_END = {
  circuit: ['supply', PALETTES.circuit.sectors[1], PORTS, { label: 'Devices', types: ['nmos', 'pmos', 'current_source', 'switch_open', 'npn', 'pnp', 'voltage_source', 'opamp'] }, { label: 'Ground', types: ['ground', 'vcm'] }],
  flow: [...PALETTES.flow.sectors.slice(0, 3), PALETTES.flow.sectors[4], { label: 'Ports', types: ['output', 'input', 'inputoutput', 'port'] }],
  logic: [...PALETTES.logic.sectors.slice(0, 2), PALETTES.logic.sectors[7], PALETTES.logic.sectors[3], { label: 'Ports', types: ['output', 'input', 'inputoutput', 'port'] }],
};
