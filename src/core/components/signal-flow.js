import { defineSymbol } from './defineSymbol.js';
import { defaultTransferFunction } from '../transfer-function.js';

const SIGNAL_TERMINALS = [
  { name: 'n', x: 0, y: -40, direction: 'passive', signalRole: 'input', dir: { x: 0, y: -1 } },
  { name: 'e', x: 40, y: 0, direction: 'passive', signalRole: 'output', dir: { x: 1, y: 0 } },
  { name: 's', x: 0, y: 40, direction: 'passive', signalRole: 'input', dir: { x: 0, y: 1 } },
  { name: 'w', x: -40, y: 0, direction: 'passive', signalRole: 'input', dir: { x: -1, y: 0 } },
];

const SIGNAL_COMMON = {
  terminals: SIGNAL_TERMINALS,
  // Dropped on a wire, w and e go in series; n and s stay free.
  seriesTerminals: ['w', 'e'],
  bbox: { x: -40, y: -40, w: 80, h: 80 },
  textPos: null,
  refPos: null,
  labelOffset: null,
  defaultValue: '',
  // Signal-flow operators are useful when a drawing is being composed. An
  // unconnected arm is intentional until the surrounding signal path exists.
  allowFloatingTerminals: true,
};

/** A signal block's footprint: a box four cells across, its input on the
 *  left and its output on the right. */
const SIGNAL_BLOCK = {
  terminals: [
    { name: 'in', x: -80, y: 0, direction: 'input', signalRole: 'input', dir: { x: -1, y: 0 } },
    { name: 'out', x: 80, y: 0, direction: 'output', signalRole: 'output', dir: { x: 1, y: 0 } },
  ],
  bbox: { x: -80, y: -80, w: 160, h: 160 },
  textPos: null,
  refPos: null,
  labelOffset: null,
  allowFloatingTerminals: true,
};

/** A signal source's footprint: a circle two cells across, its output on the right. */
const SIGNAL_SOURCE = {
  terminals: [
    { name: 'out', x: 40, y: 0, direction: 'output', signalRole: 'output', dir: { x: 1, y: 0 } },
  ],
  bbox: { x: -40, y: -40, w: 80, h: 80 },
  textPos: null,
  refPos: null,
  labelOffset: null,
  allowFloatingTerminals: true,
};

function signalOperator(type, description, refPrefix, mark) {
  return defineSymbol({
    ...SIGNAL_COMMON,
    type,
    description,
    refPrefix,
    graphics: [
      { kind: 'circle', cx: 0, cy: 0, r: 40, style: 'emph' },
      ...mark,
    ],
  });
}

export const signal_sum = signalOperator('signal_sum', 'Signal-flow sum', 'SUM', [
  { kind: 'path', d: 'M -20 0 L 20 0', style: 'symbol' },
  { kind: 'path', d: 'M 0 -20 L 0 20', style: 'symbol' },
]);

export const signal_multiply = signalOperator('signal_multiply', 'Signal-flow multiply', 'MUL', [
  { kind: 'path', d: 'M -20 -20 L 20 20', style: 'symbol' },
  { kind: 'path', d: 'M -20 20 L 20 -20', style: 'symbol' },
]);

/**
 * Filter blocks: a block diagram's box with the filter's magnitude response
 * sketched inside in straight lines -- flat where it passes, a slope where
 * it rolls off -- for the input on the left and the output on the right.
 */
const FILTER_SHAPES = {
  lpf: ['Low-pass filter', 'M -48 -24 L 4 -24 L 48 28'],
  hpf: ['High-pass filter', 'M -48 28 L -4 -24 L 48 -24'],
  bpf: ['Band-pass filter', 'M -48 28 L -16 -24 L 16 -24 L 48 28'],
  notch: ['Notch (band-stop) filter', 'M -48 -24 L -20 -24 L 0 28 L 20 -24 L 48 -24'],
};

function filterBlock(kind) {
  const [description, shape] = FILTER_SHAPES[kind];
  return defineSymbol({
    type: `filter_${kind}`,
    description,
    refPrefix: 'F',
    terminals: [
      { name: 'in', x: -80, y: 0, direction: 'input', dir: { x: -1, y: 0 } },
      { name: 'out', x: 80, y: 0, direction: 'output', dir: { x: 1, y: 0 } },
    ],
    bbox: { x: -80, y: -80, w: 160, h: 160 },
    graphics: [
      { kind: 'rect', x: -80, y: -80, w: 160, h: 160, style: 'emph' },
      { kind: 'path', d: shape, style: 'symbol' },
    ],
    textPos: null,
    refPos: null,
    labelOffset: { x: 0, y: -120 },
    defaultValue: '',
  });
}

export const filter_lpf = filterBlock('lpf');

/** An oscillator: a block diagram's circle, four cells across, holding one
 *  period of a sine; its output on the right. */
export const oscillator = defineSymbol({
  type: 'oscillator',
  description: 'Oscillator',
  refPrefix: 'OSC',
  terminals: [
    { name: 'out', x: 80, y: 0, direction: 'output', dir: { x: 1, y: 0 } },
  ],
  bbox: { x: -80, y: -80, w: 160, h: 160 },
  graphics: [
    { kind: 'circle', cx: 0, cy: 0, r: 80, style: 'emph' },
    { kind: 'path', d: 'M -48 0 C -32 -38 -16 -38 0 0 C 16 38 32 38 48 0', style: 'symbol' },
  ],
  textPos: null,
  refPos: null,
  labelOffset: { x: 0, y: -120 },
  defaultValue: '',
});
export const filter_hpf = filterBlock('hpf');
export const filter_bpf = filterBlock('bpf');
export const filter_notch = filterBlock('notch');

/**
 * Transfer-function blocks: a box holding H(s) or H(z) as math, input on the
 * left and output on the right. The value is the MATLAB-style definition
 * (transfer-function.js); each instance sizes its box to the equation
 * (ComponentInstance#bodySize), so this footprint is only the smallest one.
 */
function transferFunctionBlock(type, variable, description = `Transfer function H(${variable})`, refPrefix = 'H') {
  return defineSymbol({
    ...SIGNAL_BLOCK,
    type,
    description,
    refPrefix,
        graphics: [
      { kind: 'rect', x: -80, y: -80, w: 160, h: 160, style: 'emph' },
      { kind: 'text', x: 0, y: 14, text: `H(${variable})`, anchor: 'middle', font: 'label' },
    ],
    defaultValue: defaultTransferFunction(type),
  });
}

export const tf_s = transferFunctionBlock('tf_s', 's');
export const tf_z = transferFunctionBlock('tf_z', 'z');
// Presets: a DAC (its NRZ or RZ pulse, the way back from z to s), and delays.
export const tf_dac = transferFunctionBlock('tf_dac', 's', 'DAC, z to s: NRZ pulse (zero-order hold) (1 - e^{-sT})/s', 'DAC');
export const tf_dac_rz = transferFunctionBlock('tf_dac_rz', 's', 'DAC, z to s: RZ pulse (half-period hold) (1 - e^{-sT/2})/s', 'DAC');
export const tf_delay = transferFunctionBlock('tf_delay', 's', 'Delay e^{-sT_d}', 'DL');
export const tf_zdelay = transferFunctionBlock('tf_zdelay', 'z', 'Delay z^{-1}', 'DL');

/**
 * A gain: the block-diagram triangle, pointing the way the signal goes, its
 * tip on the output pin and its centroid on the origin, so a coefficient
 * centered on the part sits in the middle of the triangle at any rotation.
 * A short coefficient (`k`, `b_1`, `0.5`) is drawn inside it, a longer one
 * (`-c_1`, `2*g_m`) beside it (Circuit#_syncTransferFunctionLabel). Its shape
 * already shows the direction, so its input wire takes no automatic arrowhead.
 */
export const gain = defineSymbol({
  ...SIGNAL_BLOCK,
  type: 'gain',
  description: 'Gain',
  refPrefix: 'K',
  graphics: [
    { kind: 'path', d: 'M -80 0 L -40 0', style: 'symbol', terminalLead: true },
    { kind: 'path', d: 'M 80 0 L -40 -60 L -40 60 Z', style: 'emph' },
  ],
  defaultValue: 'k',
});

/**
 * A sampler: the switch that reads a continuous signal at t = nT, turning
 * an s-domain signal into a z-domain one (a quantizer's sampling in a
 * continuous-time modulator). Ideal: it passes on the numbers x(nT), with
 * no hold (the hold is a DAC's pulse, on the way back). Its value is the
 * period T, drawn beside it.
 * The way back, z to s, needs no part: an H(s) block reading a sampled
 * signal is the DAC, its H(s) the pulse each sample makes.
 */
export const sampler = defineSymbol({
  ...SIGNAL_BLOCK,
  type: 'sampler',
  description: 'Sampler, s to z (ideal: no hold)',
  refPrefix: 'SMP',
  graphics: [
    // The lead and the arm are one stroke in the wire's ink, so the pivot is
    // one mitred corner of the wire's width.
    { kind: 'path', d: 'M -80 0 L -40 0 L 21.3 -51.4', style: 'symbol', terminalLead: true },
    { kind: 'path', d: 'M 40 0 L 80 0', style: 'symbol', terminalLead: true },
    // The arrow round the pivot, across the arm: it closes one time a period.
    { kind: 'path', d: 'M -30.3 -55.1 A 56 56 0 0 1 9.9 -25.4', style: 'symbol', fill: 'none' },
    { kind: 'polygon', points: [{ x: 0.4, y: -24.4 }, { x: 15.7, y: -5.9 }, { x: 17.6, y: -29.9 }], fill: 'foreground' },
  ],
  defaultValue: 'T',
});

/**
 * Rate changers on the sampled side: a downsampler keeps each M-th sample
 * (a decimator's rate change, `↓M`), an upsampler puts L - 1 zeros after
 * each sample (an interpolator's, `↑L`). The factor is the value, drawn
 * inside the box as math. Neither filters: draw the decimation or
 * interpolation filter as H(z) blocks beside it.
 */
function rateChanger(type, description, refPrefix) {
  return defineSymbol({
    ...SIGNAL_BLOCK,
    type,
    description,
    refPrefix,
        graphics: [
      { kind: 'rect', x: -80, y: -80, w: 160, h: 160, style: 'emph' },
    ],
    defaultValue: '2',
  });
}

export const downsample = rateChanger('downsample', 'Downsampler (keeps one sample in M)', 'DEC');
export const upsample = rateChanger('upsample', 'Upsampler (L - 1 zeros after each sample)', 'INT');

/**
 * A dither source: random numbers into a signal, one a sample --
 * rectangular (uniform over +-A) or triangular (two uniforms added, over
 * +-A, peaking at 0), two or three levels, or Gaussian of rms A (a circuit's
 * noise). On a continuous signal it holds each number for a period. Its value is the shape and A in full scale (`rect 1`
 * is +-FS, the largest quantizer's N - 1), drawn beside it; how much
 * reaches the loop is a gain after it, a
 * coefficient like any other. The transfer functions take it as a source
 * (its own transfer function to the output, as an input port's); the
 * simulations draw its numbers.
 */
export const dither = defineSymbol({
  ...SIGNAL_SOURCE,
  type: 'dither',
  description: 'Dither or noise source (rectangular, triangular, or Gaussian)',
  refPrefix: 'DTH',
  graphics: [
    { kind: 'circle', cx: 0, cy: 0, r: 40, style: 'emph' },
    { kind: 'path', d: 'M -24 4 L -16 -14 L -8 12 L 0 -18 L 8 10 L 16 -8 L 24 6', style: 'symbol', fill: 'none' },
  ],
  defaultValue: 'rect 1',
});

/**
 * A tone source: a sine into a sampled signal, one value a sample -- an
 * aggressor such as a reference's ripple, or the oscillator of a mixer. Its
 * value is the amplitude A in full scale, the f/fs, and optionally the phase
 * in degrees (`0.01 0.37`, `0.5 0.25 90`), each a number or a coefficient,
 * drawn beside it. As a dither source, the transfer functions take it as a
 * source and the simulations draw its values.
 */
export const tone = defineSymbol({
  ...SIGNAL_SOURCE,
  type: 'tone',
  description: 'Tone source (a sine)',
  refPrefix: 'TONE',
  graphics: [
    { kind: 'circle', cx: 0, cy: 0, r: 40, style: 'emph' },
    { kind: 'path', d: 'M -24 0 C -16 -24 -8 -24 0 0 C 8 24 16 24 24 0', style: 'symbol', fill: 'none' },
  ],
  defaultValue: '0.01 0.1',
});

/**
 * A constant: a signal that holds its value, a number or a coefficient
 * (`0.5`, `c_r`, `-v_{ref}`), drawn beside it. On a sum it adds an offset;
 * on a multiply junction it is a gain, in the transfer functions too. The
 * analyses take it as a source that is always set to its value.
 */
export const constant = defineSymbol({
  ...SIGNAL_SOURCE,
  type: 'constant',
  description: 'Constant',
  refPrefix: 'CONST',
  graphics: [
    { kind: 'circle', cx: 0, cy: 0, r: 40, style: 'emph' },
    // The DC mark: a solid line over a dashed one.
    { kind: 'path', d: 'M -22 -8 L 22 -8', style: 'symbol', fill: 'none' },
    { kind: 'path', d: 'M -22 8 L -12 8 M -5 8 L 5 8 M 12 8 L 22 8', style: 'symbol', fill: 'none' },
  ],
  defaultValue: '1',
});

/**
 * A quantizer: rounds a sampled signal to N levels, Schreier's convention
 * (the delta-sigma toolbox): the odd integers +-1, +-3, ... +-(N-1) for even
 * N, the even ones 0, +-2, ... for odd N, saturating beyond; full scale is
 * N - 1. Its value is N, drawn beside it. The transfer-function analysis
 * takes it as a gain of 1 plus its own error source; the swing simulation
 * rounds.
 */
export const quantizer = defineSymbol({
  ...SIGNAL_BLOCK,
  type: 'quantizer',
  description: 'Quantizer (N levels)',
  refPrefix: 'QZ',
  graphics: [
    { kind: 'rect', x: -80, y: -80, w: 160, h: 160, style: 'emph' },
    { kind: 'path', d: 'M -52 40 L -28 40 L -28 14 L -4 14 L -4 -12 L 20 -12 L 20 -38 L 44 -38', style: 'symbol', fill: 'none' },
  ],
  defaultValue: '2',
});
