/**
 * Signal-flow analysis: transfer functions of a block diagram drawn from
 * transfer-function blocks (`tf_s`, `tf_z`), sum and multiply junctions, and
 * ports. Each wire is one signal, driven by at most one output: a block's
 * `out` or a junction's `e`. A signal nothing drives -- a named wire, or an
 * input port's -- is a source. Each source is set to `input` (a transfer
 * function is derived from it), `zero`, or a `constant`; one exact symbolic
 * solve then gives each input's transfer function to the chosen output.
 *
 * The algebra is the small-signal engine's (rational.js, solve.js): exact,
 * with symbolic coefficients (`k`, `a_1`, `w_0`), so feedback loops need no
 * special handling. A multiply is linear only when all but one of its inputs
 * are constants (a source set to `constant` or `zero`, wired straight to it);
 * two signals meeting there have no transfer function and are refused, as
 * are a loop mixing s and z, a doubly driven signal, and any other part on a
 * signal wire. Nothing is guessed.
 */

import { limitSymbols } from './circuit-limits.js';
import { ONE, add, integer, keyOf, multiply, negate, polynomialCoefficients, power, rational, rationalAdd, rationalDivide, rationalFunction, rationalMultiply, substitute, substituteRational, symbol } from './rational.js';
import { createRationalOps } from './algebra-ops.js';
import { parseCoefficientLink, resolveCoefficients } from './coefficient-links.js';
import { cancelCommonPolynomialFactor, denseExpressions, divideCommonSmallRoots } from './polynomial-gcd.js';
import { renderExpression } from './present.js';
import { bodeSketch, evaluateExpression, expressionSymbols, polynomialRoots } from './bode.js';
import { TRANSFER_FUNCTION_TYPES, isBlockIn, isRateChanger, parseGain, parseRate, readTransferFunction, sourceNames } from '../transfer-function.js';
import { analyzedCircuit, canonicalNetName } from '../model.js';
import { plainNameText, texToLabelMarkup } from '../tex-markup.js';
import { COLOR_PALETTE } from '../style.js';
import { samplePath } from './sampling.js';
import { c, cadd, cdiv, cexpi, cmul, cpow, polyAt } from './complex.js';
import { LOWEST_NORMALIZED_F, POINTS_PER_DECADE, RIPPLE_POINTS_PER_DECADE, logBinCenters, logFrequencies, powerDb, responsePoint, responsePoints } from './frequency.js';
import { SINGULAR, sameFrequency, trimPolynomial } from './tolerance.js';
import { analysisFailure, chopperShortedNets, gcd, lcm } from './shared.js';
import { numberTex, numberText } from '../number-text.js';
import { compareNames } from '../compare-names.js';

const JUNCTIONS = new Set(['signal_sum', 'signal_multiply', 'gain']);
export const JUNCTION_INPUTS = ['n', 's', 'w'];
// Parts that drive a signal from outside the diagram: an input port, a dither or tone source, a constant.
const SOURCE_TYPES = new Set(['input', 'dither', 'tone', 'constant']);

/** A source the user sets to input, zero, or a constant: an input port or
 *  an undriven wire. A quantizer's error, a dither or tone source, and a
 *  constant part are not. */
export const isSignalInput = (source) => !source.quantizer && !source.dither && source.constant === undefined;

/** A source a simulation can take as its input sine: a signal input, which
 *  the sine drives, or a tone source, which is a sine of its own. */
export const isSineSource = (source) => isSignalInput(source) || !!source.tone;

/** How a picker names a sine source: a signal input gets the window's test
 *  sine, a tone source is a sine set on its part. A wire that nothing drives
 *  is an input too (`wire`). */
export const sineSourceText = (source) => plainNameText(sineSourceMarkup(source));

/** The same with the name's subscripts, as label markup. */
export const sineSourceMarkup = (source) => (source.tone ? `Tone source ${source.id}` : `Test sine into ${source.wire ? 'open wire ' : ''}${texToLabelMarkup(source.name)}`);

/** The sine source of `sources` a simulation starts with: the first signal
 *  input, else the diagram's one tone source, else null (several tone
 *  sources and no input: none of them is the input until it is set). */
export function defaultSineSource(sources) {
  const real = sources.filter(isSineSource);
  return real.find((s) => !s.tone) || (real.length === 1 ? real[0] : null);
}

/** The mode the analyses read for a source: a constant part's own value,
 *  else the setting given for it (`'input'`, `'zero'`, `{ constant }`). */
export const sourceSetting = (source, settings) => (source.constant !== undefined
  ? { constant: source.constant }
  : settings.get(canonicalNetName(source.id)) ?? settings.get(canonicalNetName(source.name)) ?? settings.get(source.key));
// Parts that can sit on a signal wire without taking part in it.
// A chopper is a short: the wires through it are one signal (signalFlowGraph).
const PASSIVE_TYPES = new Set(['solder', 'output', 'port', 'inputoutput', 'chopper']);

// Parts whose output is in their input's domain (s or z).
const PASS_THROUGH = new Set([...JUNCTIONS, 'quantizer']);

function isSignalPart(component) {
  return PASS_THROUGH.has(component.type) || Object.hasOwn(TRANSFER_FUNCTION_TYPES, component.type) || component.type === 'sampler' || isRateChanger(component);
}

/** A quantizer's error source: a gain of 1 plus this, in the linear model. */
const quantizerErrorKey = (refdes) => `quantizer:${refdes}`;

/** Whether a drawing has any signal-flow part (the analysis mode it opens in). */
export function hasSignalFlow(circuit) {
  return [...circuit.components.values()].some((component) => !component.drawingOnly && isSignalPart(component));
}

// ----- the signal graph ---------------------------------------------------------------

function signalKey(net) {
  const name = canonicalNetName(net.name || '');
  return name ? `name:${name}` : `net:${net.id}`;
}

/**
 * The drawing's signals: `{ signals, sources, issues }`. A signal is
 * `{ key, name, display, netIds, driver, readers }` (driver and readers are
 * `{ comp, term }`); sources are the signals nothing in the diagram drives,
 * `{ id, key, name }`: an input port's (`id` its refdes) or any other wire
 * that is read (`id` its name). Only wires touching a signal-flow part or an
 * input port count.
 */
export function signalFlowGraph(circuit) {
  circuit = analyzedCircuit(circuit);
  const signals = new Map();
  const issues = [];
  // Keys a chopper joins go by one of them.
  const joined = new Map();
  const joinedKey = (key) => (joined.has(key) ? joinedKey(joined.get(key)) : key);
  for (const [a, b] of chopperShortedNets(circuit)) {
    const [x, y] = [joinedKey(signalKey(a)), joinedKey(signalKey(b))];
    if (x !== y) joined.set(y, x);
  }
  const signalOf = (net) => {
    const key = joinedKey(signalKey(net));
    let signal = signals.get(key);
    if (!signal) {
      signal = { key, name: net.name || net.id, display: net.name || net.id, netIds: [], drivers: [], readers: [], others: [] };
      signals.set(key, signal);
    }
    signal.netIds.push(net.id);
    return signal;
  };
  const relevant = (net) => net.terminals.some(({ comp }) => {
    const component = circuit.components.get(comp);
    return component && (isSignalPart(component) || SOURCE_TYPES.has(component.type));
  });
  for (const net of circuit.nets.values()) {
    if (!relevant(net)) continue;
    const signal = signalOf(net);
    for (const terminal of net.terminals) {
      const component = circuit.components.get(terminal.comp);
      if (!component) continue;
      const def = component.terminalDefs.find((t) => t.name === terminal.term);
      if (SOURCE_TYPES.has(component.type)) signal.drivers.push({ ...terminal, source: true });
      else if (isSignalPart(component)) {
        if (def?.signalRole === 'output') signal.drivers.push({ ...terminal });
        else signal.readers.push({ ...terminal });
      } else if (!PASSIVE_TYPES.has(component.type)) signal.others.push(terminal.comp);
    }
  }
  const sources = [];
  for (const signal of signals.values()) {
    const others = [...new Set(signal.others)];
    if (others.length) issues.push({ code: 'not-a-signal-part', message: `${others.join(', ')} on signal ${signal.display} is not a signal-flow part (only transfer functions, sum and multiply junctions, and ports are)`, refs: others });
    if (signal.drivers.length > 1) issues.push({ code: 'two-drivers', message: `signal ${signal.display} is driven by ${signal.drivers.map((d) => `${d.comp}.${d.term}`).join(' and ')}: a signal has one driver`, refs: signal.drivers.map((d) => d.comp) });
    signal.driver = signal.drivers.length === 1 ? signal.drivers[0] : null;
    // A source: an input port, or a wire that is read but nothing drives.
    const port = signal.drivers.find((driver) => driver.source);
    const sourceType = port && circuit.components.get(port.comp)?.type;
    const ditherPart = sourceType === 'dither' || sourceType === 'tone';
    // A dither or tone source's unnamed wire goes by the source, as math:
    // DTH1 -> DTH_{1}. Both are `dither`: the simulations draw their values.
    if (ditherPart) sources.push({ id: port.comp, key: signal.key, name: signal.display === signal.netIds[0] ? refdesTex(port.comp) : signal.display, dither: true, ...(sourceType === 'tone' ? { tone: true } : {}) });
    else if (sourceType === 'constant') sources.push({ id: port.comp, key: signal.key, name: signal.display, constant: circuit.components.get(port.comp).value });
    else if (port) sources.push({ id: port.comp, key: signal.key, name: signal.display });
    else if (!signal.drivers.length && signal.readers.length) sources.push({ id: signal.display, key: signal.key, name: signal.display, wire: true });
    delete signal.drivers;
    delete signal.others;
  }
  // Each quantizer adds its error, E, as a source of its own.
  for (const component of circuit.components.values()) {
    if (component.type === 'quantizer') sources.push({ id: component.refdes, key: quantizerErrorKey(component.refdes), name: `E_{${component.refdes}}`, quantizer: true });
  }
  sources.sort((a, b) => compareNames(a.name, b.name));
  return { signals, sources, issues };
}

/** A refdes as math: H1 -> H_{1}. */
export const refdesTex = (refdes) => refdes.replace(/^([A-Za-z]+)_?(\d+)$/, '$1_{$2}');

/** The signal that a part reads at the terminal `term`, or null. */
export const signalRead = (signals, component, term) => [...signals.values()].find((signal) => signal.readers.some((reader) => reader.comp === component.refdes && reader.term === term)) || null;
/** Each signal that a part reads. */
const signalsRead = (signals, component) => [...signals.values()].filter((signal) => signal.readers.some((reader) => reader.comp === component.refdes));
/** The signal that a part drives, or undefined. */
const drivenBy = (signals, component) => [...signals.values()].find((signal) => signal.driver?.comp === component.refdes && !signal.driver.source);

const netName = (circuit, signal) => signal.netIds.map((id) => circuit.nets.get(id)).find((net) => net?.name)?.name;
/** The pin that drives a signal, `K1.out`; null for a source. */
const driverPin = ({ driver }) => (driver && !driver.source ? `${driver.comp}.${driver.term}` : null);
/** A signal as a message names it: its net's name, else the pin that drives it. */
const signalName = (circuit, signal) => netName(circuit, signal) || driverPin(signal) || signal.display;

// ----- coefficients -------------------------------------------------------------------

/** An exact number from a decimal: 0.5 -> 1/2, 3.5e-3 -> 7/2000. */
function exactDecimal(text) {
  const match = text.match(/^(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i);
  const digits = `${match[1] || ''}${match[2] || ''}` || '0';
  const exponent = Number(match[3] || 0) - (match[2] || '').length;
  return exponent >= 0 ? integer(BigInt(digits) * 10n ** BigInt(exponent)) : rational(BigInt(digits), 10n ** BigInt(-exponent));
}

function factor(text) {
  if (/^(\d|\.\d)/.test(text)) return exactDecimal(text);
  // K_{p} and K_p name the same symbol.
  return symbol(text.replace(/[{}]/g, ''));
}

/** A coefficient token as an exact expression: `-2*g_m/C`. */
export function coefficientValue(token) {
  const negative = token.startsWith('-');
  const body = token.replace(/^[-+]/, '');
  const [top, ...below] = body.split('/');
  let value = multiply(...top.split('*').map(factor));
  for (const part of below) value = multiply(value, power(multiply(...part.split('*').map(factor)), -1));
  return negative ? negate(value) : value;
}

/**
 * One rate is supported: each sampler must run at the same period, written
 * the same way (`T` and `T`, or `2*T` and `T*2`). Periods written
 * differently are refused whatever their values -- `T1` and `T2` are two
 * clocks even when both are 1, as each unset coefficient is. A failure
 * naming the samplers' periods, or null for one rate.
 */
export function mixedPeriods(samplers, periods) {
  const keys = periods.map((period) => keyOf(period));
  if (keys.every((key) => key === keys[0])) return null;
  const named = samplers.map((component) => `${component.refdes} at ${component.value || 'T'}`).join(', ');
  return failure('mixed-periods', `the samplers run at different periods (${named}): one rate is supported, so give all samplers the same period`);
}

// ----- delays -------------------------------------------------------------------------

// A delay e^{-sT} is a symbol of its own in the exact algebra. Its name comes from its
// TeX so equations draw it as written; this registry keeps each name's delay
// T (an exact expression free of s) for evaluating it numerically. A name
// always means the same delay, so the registry only grows.
const DELAYS = new Map();

/** The symbol standing for e^{-s delay}. */
function delaySymbol(delay) {
  const shown = renderExpression(delay);
  const name = shown === '1' ? '{e^{-s}}' : `{e^{-s\\,${shown}}}`;
  const known = DELAYS.get(name);
  if (known && keyOf(known) !== keyOf(delay)) throw new Error(`two delays draw as ${shown}`);
  DELAYS.set(name, delay);
  return symbol(name);
}

const isDelayName = (name) => DELAYS.has(name);

/** Whether a result has a delay e^{-sT} in it. */
export function hasDelays(value) {
  const names = new Set();
  expressionSymbols(value.numerator, value.variable, names);
  expressionSymbols(value.denominator, value.variable, names);
  return [...names].some(isDelayName);
}

/** An expression AST (transfer-function.js parseExpression) as an exact
 *  rational in s; `exp(-sT)` becomes T's delay symbol. */
function expressionValue(node, options) {
  switch (node.t) {
    case 'num': return rationalFunction(exactDecimal(node.v), ONE, options);
    case 'sym': return rationalFunction(symbol(node.name), ONE, options);
    case 'var': return rationalFunction(symbol('s'), ONE, options);
    case 'exp': return rationalFunction(delaySymbol(delayExpression(node.delay)), ONE, options);
    case 'add': return node.terms.reduce((sum, { sign, node: term }) => {
      const value = expressionValue(term, options);
      return rationalAdd(sum, sign < 0 ? rationalMultiply(value, rationalFunction(integer(-1), ONE, options), options) : value, options);
    }, rationalFunction(integer(0), ONE, options));
    case 'mul': return node.factors.reduce((product, f) => rationalMultiply(product, expressionValue(f, options), options), rationalFunction(ONE, ONE, options));
    case 'div': return rationalDivide(expressionValue(node.num, options), expressionValue(node.den, options), options);
    case 'pow': {
      const base = expressionValue(node.base, options);
      let out = rationalFunction(ONE, ONE, options);
      for (let i = 0; i < Math.abs(node.n); i++) out = rationalMultiply(out, base, options);
      return node.n < 0 ? rationalDivide(rationalFunction(ONE, ONE, options), out, options) : out;
    }
    default: throw new Error('unknown expression');
  }
}

/** A delay's AST (free of s) as an exact expression. */
function delayExpression(node) {
  switch (node.t) {
    case 'num': return exactDecimal(node.v);
    case 'sym': return symbol(node.name);
    case 'add': return add(...node.terms.map(({ sign, node: term }) => (sign < 0 ? negate(delayExpression(term)) : delayExpression(term))));
    case 'mul': return multiply(...node.factors.map(delayExpression));
    case 'div': return multiply(delayExpression(node.num), power(delayExpression(node.den), -1));
    case 'pow': return power(delayExpression(node.base), node.n);
    default: throw new Error('a delay is free of s');
  }
}

/** A block's transfer function as an exact rational in s, or in z (z^-1
 *  definitions are written over the same power of z). */
export function blockTransferFunction(component) {
  const variable = TRANSFER_FUNCTION_TYPES[component.type];
  const read = readTransferFunction(component.value, variable);
  if (read.kind === 'expression') return expressionValue(read.ast, { variable, maxOperations: 200000 });
  const { num, den, inverse, delay } = read;
  const v = symbol(variable);
  const polynomial = (tokens, degree) => add(...tokens.map((token, i) => multiply(coefficientValue(token), power(v, degree(i)))));
  if (inverse) {
    const m = Math.max(num.length, den.length) - 1;
    return rationalFunction(polynomial(num, (i) => m - i), polynomial(den, (i) => m - i), { variable });
  }
  const top = polynomial(num, (i) => num.length - 1 - i);
  return rationalFunction(delay ? multiply(delaySymbol(delayExpression(delay)), top) : top, polynomial(den, (i) => den.length - 1 - i), { variable });
}

// ----- solving ------------------------------------------------------------------------

/** A refusal with the issues that caused it. */
const failure = (code, error, issues = []) => analysisFailure(code, error, { issues });

/**
 * Analyze the drawing. `options`: `output` (a signal key, a net name or id,
 * or a port's refdes), `sources` (`{ [refdes]: 'input' | 'zero' |
 * { constant: value } }`; a source left out is zero), `values` (the
 * coefficients' numbers, which a sampled loop needs), and `quantizerGains`
 * (`{ [refdes]: k }`, a quantizer's gain in the linear model, 1 when left
 * out). Returns `{ ok,
 * variable, output, entries, issues }`, an entry per input:
 * `{ input, value (exact rational), tex, equation, poles, zeros }`. With a
 * sampler the result is in z and each `value` is a sampled result
 * (`sampledResult`). It is worked out again for each set of numbers.
 */
export function analyzeSignalFlow(circuit, options = {}, graph = signalFlowGraph(circuit)) {
  circuit = analyzedCircuit(circuit);
  const { signals, sources, issues } = graph;
  if (issues.length) return failure(issues[0].code, issues[0].message, issues);
  const parts = [...circuit.components.values()].filter(isSignalPart);

  const output = resolveSignal(circuit, signals, options.output);
  if (!output) return failure('no-output', options.output ? `no signal "${options.output}" to take the output from` : 'pick the output signal');
  // Settings name a source by its port, its wire's name, or its signal key.
  const settings = new Map(Object.entries(options.sources || {}).map(([name, value]) => [canonicalNetName(name), value]));
  const modeOf = (source) => {
    const value = sourceSetting(source, settings);
    if (value === 'input') return { kind: 'input' };
    if (value && typeof value === 'object' && 'constant' in value) return { kind: 'constant', value: String(value.constant) };
    return { kind: 'zero' };
  };
  const inputs = sources.filter((source) => modeOf(source).kind === 'input');
  if (!inputs.length) return failure('no-input', 'set at least one source to input');
  const sourceBySignal = new Map(sources.map((source) => [source.key, { ...source, mode: modeOf(source) }]));
  // A quantizer's gain in the linear model: 1, or as given (its effective
  // gain, which the simulation measures).
  const quantizerGains = options.quantizerGains || {};
  const context = { circuit, signals, sourceBySignal, quantizerGains };

  if (parts.some((component) => component.type === 'sampler')) return analyzeSampled(context, output, inputs, options.values || {});
  const domains = new Set(parts.map((component) => TRANSFER_FUNCTION_TYPES[component.type]).filter(Boolean));
  if (domains.size > 1) {
    const blocks = (variable) => parts.filter((component) => TRANSFER_FUNCTION_TYPES[component.type] === variable).map((component) => component.refdes);
    return failure('mixed-domains', `the diagram mixes H(s) blocks (${blocks('s').join(', ')}, continuous) and H(z) blocks (${blocks('z').join(', ')}, sampled) with no sampler: put one where the continuous signal is sampled (an H(s) block reading a sampled signal is the DAC)`);
  }
  const changers = parts.filter(isRateChanger);
  if (changers.length && domains.has('s')) {
    return failure('mixed-domains', `${changers[0].refdes} changes the rate of a sampled signal, but the diagram has H(s) blocks (${parts.filter((component) => isBlockIn(component, 's')).map((component) => component.refdes).join(', ')}, continuous) and no sampler: put one where the continuous signal is sampled`);
  }
  const variable = domains.has('z') || changers.length ? 'z' : 's';
  let decimation = 1;
  if (variable === 'z') {
    const rates = signalRates(context);
    if (!rates.ok) return rates;
    context.rates = rates.rate;
    decimation = rates.rate.get(output.key) || 1;
  }

  // Unknowns: each signal a block or junction drives.
  const unknowns = [...signals.values()].filter((signal) => signal.driver && !signal.driver.source);
  const system = linearSystem(context, unknowns, inputs.map((source) => source.key), variable);
  if (!system.ok) return system;

  const outputSource = sourceBySignal.get(output.key);
  let columns;
  if (system.index.has(output.key)) {
    const solved = eliminateSignals(system.A, system.B, system.index.get(output.key), system.ops, variable);
    if (!solved.ok) return failure(solved.code, solved.error);
    columns = solved.columns;
  } else if (outputSource) {
    columns = inputs.map((source) => (source.key === output.key ? system.ops.one : system.ops.zero));
  } else {
    return failure('no-output', `signal ${output.display} is not driven`);
  }

  const entries = inputs.map((source, column) => present(columns[column], variable, source, output));
  return { ok: true, variable, output: outputOf(output, decimation), entries, issues: [] };
}

/** A result's output: its signal, and (a downsampled one) how many ticks
 *  of the fastest rate it takes a sample, `decimation`. */
function outputOf(output, decimation = 1) {
  return { key: output.key, name: output.display, ...(decimation > 1 ? { decimation } : {}) };
}

/** The keys of the signals on a feedback loop: those from which a path
 *  through the diagram's parts leads back to themselves. */
export function feedbackSignals(circuit, graph = signalFlowGraph(circuit)) {
  const drives = new Map(); // a part -> the signals it drives
  for (const signal of graph.signals.values()) {
    if (!signal.driver || signal.driver.source) continue;
    if (!drives.has(signal.driver.comp)) drives.set(signal.driver.comp, []);
    drives.get(signal.driver.comp).push(signal.key);
  }
  const next = new Map([...graph.signals.values()].map((signal) => [signal.key, signal.readers.flatMap((reader) => drives.get(reader.comp) || [])]));
  const onLoop = new Set();
  for (const start of next.keys()) {
    const seen = new Set();
    const stack = [...next.get(start)];
    while (stack.length) {
      const key = stack.pop();
      if (key === start) { onLoop.add(start); break; }
      if (seen.has(key)) continue;
      seen.add(key);
      stack.push(...(next.get(key) || []));
    }
  }
  return onLoop;
}

/** The signals a loop can be broken at: driven ones on a feedback loop,
 *  sampled ones only in a diagram with a sampler; a quantizer's output first.
 *  None for a diagram without feedback. */
export function loopBreakSignals(circuit) {
  const graph = signalFlowGraph(circuit);
  const looped = feedbackSignals(circuit, graph);
  const domains = [...circuit.components.values()].some((c) => c.type === 'sampler') ? signalDomains({ circuit, signals: graph.signals }) : null;
  const driven = [...graph.signals.values()].filter((s) => looped.has(s.key) && s.driver && !s.driver.source && (!domains?.ok || domains.domain.get(s.key) === 'z'));
  const quantized = driven.filter((s) => circuit.components.get(s.driver.comp)?.type === 'quantizer');
  return [...quantized, ...driven.filter((s) => !quantized.includes(s))];
}

/**
 * The loop gain at a signal: the loop broken there, 1 injected into what
 * reads it (each source at zero), and T = -(what its driver returns), the
 * negative-feedback convention, so a quantizer's NTF is 1/(1 + T). `breakAt`
 * names the signal (a key, a net name, a port); `values` as for
 * analyzeSignalFlow. Returns `{ ok, variable, signal, value }` -- `value`
 * T, an exact rational, or for a sampled loop a sampled result -- or a
 * failure.
 */
export function loopGain(circuit, { breakAt, values = {} } = {}) {
  const graph = signalFlowGraph(circuit);
  if (graph.issues.length) return failure(graph.issues[0].code, graph.issues[0].message, graph.issues);
  const signal = resolveSignal(circuit, graph.signals, breakAt);
  if (!signal) return failure('no-signal', breakAt ? `no signal "${breakAt}" to break the loop at` : 'pick a signal to break the loop at');
  if (!signal.driver || signal.driver.source) return failure('not-in-loop', `${signal.display} is a source: break the loop at a signal a part drives`);
  // The signal cut in two: an injected one its readers read, a returned one
  // its driver drives; the injected one keeps the signal's domain.
  const hasSampler = [...circuit.components.values()].some((c) => c.type === 'sampler');
  const original = hasSampler ? signalDomains({ circuit, signals: graph.signals }) : null;
  if (original && !original.ok) return original;
  // A sampled loop is broken where it is sampled: a continuous signal in it
  // carries no single return to inject against.
  if (original && original.domain.get(signal.key) !== 'z') {
    return failure('continuous-break', `${signal.display} is continuous: break a sampled loop at a sampled signal (the sampler's or the quantizer's output)`);
  }
  const injected = { ...signal, key: `${signal.key}\u0000in`, driver: { source: true, comp: '\u0000loop' }, readers: signal.readers, ...(original ? { domain: original.domain.get(signal.key) } : {}) };
  const returned = { ...signal, key: `${signal.key}\u0000out`, readers: [] };
  const signals = new Map([...graph.signals].filter(([key]) => key !== signal.key));
  signals.set(injected.key, injected);
  signals.set(returned.key, returned);
  const source = { id: '\u0000loop', key: injected.key, name: signal.display };
  const report = analyzeSignalFlow(circuit, { output: returned.key, sources: { [injected.key]: 'input' }, values }, { signals, sources: [source, ...graph.sources.filter((s) => s.key !== signal.key)], issues: [] });
  if (!report.ok) return report;
  const [entry] = report.entries;
  const minusOne = rationalFunction(integer(-1), ONE, { variable: report.variable });
  const negate = (value) => (value ? (value.kind === 'mixed' ? null : rationalMultiply(value, minusOne, { variable: value.variable })) : null);
  const value = entry.value?.kind === 'sampled'
    ? Object.freeze({ ...entry.value, at: (v) => negate(entry.value.at(v)) })
    : negate(entry.value);
  return { ok: true, variable: report.variable, signal: signal.display, key: signal.key, value, sampled: !!entry.sampled };
}

/**
 * A loop gain's margins from its number-valued response: the crossover
 * (|T| = 1, the last one), the phase margin there (180 degrees plus its
 * phase, read in (-360, 0]), and the gain margin where the phase crosses
 * -180 degrees. Frequencies as the curve gives them (f/fs, or omega).
 */
export function loopMargins(curve) {
  if (!curve?.points?.length) return null;
  const pts = curve.points;
  const wrap = (phase) => { let p = phase % 360; if (p > 0) p -= 360; return p; };
  let crossover = null;
  for (let i = 1; i < pts.length; i++) {
    if ((pts[i - 1].db >= 0) !== (pts[i].db >= 0)) {
      const t = pts[i - 1].db / (pts[i - 1].db - pts[i].db);
      crossover = { f: pts[i - 1].f * (pts[i].f / pts[i - 1].f) ** t, phase: pts[i - 1].phase + t * (pts[i].phase - pts[i - 1].phase) };
    }
  }
  let phaseCross = null;
  for (let i = 1; i < pts.length; i++) {
    const a = wrap(pts[i - 1].phase) + 180;
    const b = wrap(pts[i].phase) + 180;
    if (Math.abs(a - b) < 180 && (a >= 0) !== (b >= 0)) {
      const t = a / (a - b);
      phaseCross = { f: pts[i - 1].f * (pts[i].f / pts[i - 1].f) ** t, db: pts[i - 1].db + t * (pts[i].db - pts[i - 1].db) };
      break;
    }
  }
  return {
    crossover: crossover && crossover.f,
    phaseMargin: crossover ? 180 + wrap(crossover.phase) : null,
    gainMargin: phaseCross ? -phaseCross.db : null,
    phaseCrossover: phaseCross && phaseCross.f,
  };
}

/** A rational in z with z^ticks in place of z. */
function atTicks(value, ticks) {
  const z = symbol('z');
  const replacements = new Map([['z', power(z, ticks)]]);
  const rational = value?.kind === 'rational' ? value : rationalFunction(value, integer(1), { variable: 'z' });
  return rationalFunction(substitute(rational.numerator, replacements), substitute(rational.denominator, replacements), { variable: 'z' });
}

/**
 * The equations `x - sum G x = sum S u` of `unknowns` (signals), in
 * `variable`: `A` over the unknowns, `B` over `inputKeys` (signals whose
 * values are given -- input sources, or a sampled loop's other side). A
 * signal neither unknown nor an input drops out (a zero or constant source:
 * superposition). `extra(signal, row, feed)` builds a row the usual parts
 * do not (a sampler's).
 */
function linearSystem({ circuit, signals, sourceBySignal, quantizerGains = {}, rates = null }, unknowns, inputKeys, variable, extra = null) {
  const index = new Map(unknowns.map((signal, i) => [signal.key, i]));
  // A big diagram's exact algebra is big: give it room, the elimination
  // keeps it as small as the diagram allows.
  const ops = createRationalOps({ variable, maxOperations: 20_000_000 });
  const n = unknowns.length;
  const A = Array.from({ length: n }, () => Array(n).fill(ops.zero));
  const B = Array.from({ length: n }, () => Array(inputKeys.length).fill(ops.zero));
  const inputColumn = new Map(inputKeys.map((key, column) => [key, column]));
  const toRational = (value) => (value?.kind === 'rational' ? value : rationalFunction(value, integer(1), { variable }));
  const signalAt = (component, term) => signalRead(signals, component, term);
  // y = sum of gain * x over its inputs: x unknown -> into A; x an input
  // -> into B; zero and constant sources drop out (superposition).
  const feed = (row, gain, signal) => {
    if (!signal) return;
    const g = toRational(gain);
    if (index.has(signal.key)) A[row][index.get(signal.key)] = ops.sub(A[row][index.get(signal.key)], g);
    else if (inputColumn.has(signal.key)) B[row][inputColumn.get(signal.key)] = ops.add(B[row][inputColumn.get(signal.key)], g);
  };

  for (const signal of unknowns) {
    const row = index.get(signal.key);
    A[row][row] = ops.one;
    const component = circuit.components.get(signal.driver.comp);
    if (Object.hasOwn(TRANSFER_FUNCTION_TYPES, component.type)) {
      let h;
      try {
        h = blockTransferFunction(component);
      } catch (err) {
        return failure('bad-transfer-function', `${component.refdes}: ${err.message}`);
      }
      // An H(z) running at M ticks a sample. Referred to the tick, it is H(z^M).
      const ticks = variable === 'z' ? rates?.get(signal.key) || 1 : 1;
      if (ticks > 1) h = atTicks(h, ticks);
      feed(row, h, signalAt(component, 'in'));
    } else if (isRateChanger(component)) {
      // Referred to the fastest rate, a rate change passes the samples on
      // (what a downsampler drops aliases; what an upsampler adds images).
      feed(row, ops.one, signalAt(component, 'in'));
    } else if (component.type === 'gain') {
      let k;
      try {
        k = coefficientValue(parseGain(component.value));
      } catch (err) {
        return failure('bad-gain', `${component.refdes}: ${err.message}`);
      }
      feed(row, k, signalAt(component, 'in'));
    } else if (component.type === 'quantizer') {
      // Linear model: v = k y + E, its error a source of its own.
      const k = quantizerGains[component.refdes];
      feed(row, Number.isFinite(k) && k !== 1 ? exactFloat(k) : ops.one, signalAt(component, 'in'));
      feed(row, ops.one, { key: quantizerErrorKey(component.refdes) });
    } else if (component.type === 'signal_sum') {
      for (const term of JUNCTION_INPUTS) {
        const sign = component.negativeInputs?.has(term) ? ops.neg(ops.one) : ops.one;
        feed(row, sign, signalAt(component, term));
      }
    } else if (component.type === 'signal_multiply') {
      const connected = JUNCTION_INPUTS.map((term) => signalAt(component, term)).filter(Boolean);
      const constants = [];
      const varying = [];
      for (const input of connected) {
        const source = sourceBySignal.get(input.key);
        if (source && source.mode.kind !== 'input') constants.push(source.mode.kind === 'zero' ? '0' : source.mode.value);
        else varying.push(input);
      }
      if (varying.length > 1) {
        return failure('nonlinear', `${component.refdes} multiplies ${varying.map((s) => s.display).join(' by ')}: two signals multiplied have no transfer function (set all but one of its inputs to a constant)`, [{ code: 'nonlinear', refs: [component.refdes] }]);
      }
      let gain;
      try {
        gain = constants.reduce((product, value) => multiply(product, coefficientValue(value.replace(/\s/g, ''))), integer(1));
      } catch {
        return failure('bad-constant', `${component.refdes}: a constant must be a number or a symbol`);
      }
      feed(row, gain, varying[0]);
    } else if (extra) {
      const built = extra(signal, row, feed, signalAt);
      if (built && !built.ok) return built;
    }
  }
  return { ok: true, A, B, ops, index, signalAt };
}

// ----- sampled loops ------------------------------------------------------------------

/**
 * Each signal's domain: 's' (continuous) or 'z' (sampled). A sampler's and
 * an H(z) block's outputs are sampled, an H(s) block's continuous (reading
 * a sampled signal, it is the DAC); a junction's output is its inputs'
 * domain, and a source takes the domain of what it meets. Returns `{ ok,
 * domain: Map }` or a failure naming the part that mixes them.
 */
export function signalDomains({ circuit, signals }) {
  const domain = new Map();
  // Why each signal has its domain: the part that set it (`{ comp, kind }`,
  // kind 'drives' or 'reads'). They go through junctions. They are for the message
  // when two domains meet.
  const origin = new Map();
  const readersOf = (signal) => signal.readers.map((reader) => ({ reader, component: circuit.components.get(reader.comp) }));
  const junctionInputs = (component) => signalsRead(signals, component);
  const outputOf = (component) => drivenBy(signals, component);
  // A signal that says its domain keeps it (a broken loop's injected copy).
  for (const signal of signals.values()) if (signal.domain) domain.set(signal.key, signal.domain);
  for (const signal of signals.values()) {
    if (!signal.driver || signal.driver.source || domain.has(signal.key)) continue;
    const type = circuit.components.get(signal.driver.comp)?.type;
    const at = { comp: signal.driver.comp, kind: 'drives' };
    if (type === 'sampler' || TRANSFER_FUNCTION_TYPES[type] === 'z' || isRateChanger({ type })) { domain.set(signal.key, 'z'); origin.set(signal.key, at); }
    else if (TRANSFER_FUNCTION_TYPES[type] === 's') { domain.set(signal.key, 's'); origin.set(signal.key, at); }
  }
  for (let changed = true; changed;) {
    changed = false;
    const set = (signal, value, why) => {
      if (signal && value && !domain.has(signal.key)) { domain.set(signal.key, value); if (why) origin.set(signal.key, why); changed = true; }
    };
    for (const component of circuit.components.values()) {
      if (!PASS_THROUGH.has(component.type)) continue;
      const out = outputOf(component);
      const ins = junctionInputs(component);
      const from = [out, ...ins].find((signal) => signal && domain.get(signal.key));
      if (!from) continue;
      const known = domain.get(from.key);
      set(out, known, origin.get(from.key));
      for (const signal of ins) set(signal, known, origin.get(from.key));
    }
    // Through junctions first: a reader decides only what no driver reaches.
    if (changed) continue;
    // A source read by a sampler or an H(s) block is continuous; by an H(z) block, sampled.
    for (const signal of signals.values()) {
      if (domain.has(signal.key)) continue;
      for (const { component } of readersOf(signal)) {
        if (component?.type === 'sampler' || isBlockIn(component, 's')) set(signal, 's', { comp: component.refdes, kind: 'reads' });
        else if (isBlockIn(component, 'z') || isRateChanger(component)) set(signal, 'z', { comp: component.refdes, kind: 'reads' });
      }
    }
  }
  for (const signal of signals.values()) if (!domain.has(signal.key)) domain.set(signal.key, 's');
  // A quantizer's error is in its output's domain.
  for (const component of circuit.components.values()) {
    if (component.type === 'quantizer') domain.set(quantizerErrorKey(component.refdes), domain.get(outputOf(component)?.key) || 's');
  }
  const partKind = (refdes) => {
    const type = circuit.components.get(refdes)?.type;
    return type === 'sampler' ? 'a sampler' : isRateChanger({ type }) ? 'a rate changer' : TRANSFER_FUNCTION_TYPES[type] === 'z' ? 'an H(z) block' : TRANSFER_FUNCTION_TYPES[type] === 's' ? 'an H(s) block' : 'a part';
  };
  const describe = (signal) => {
    const sampled = domain.get(signal.key) === 'z';
    const why = origin.get(signal.key);
    const reason = !why ? 'nothing makes it sampled'
      : why.kind === 'drives' ? `${why.comp}, ${partKind(why.comp)}, drives it${why.comp === signal.driver?.comp ? '' : ' through junctions'}`
      : `${why.comp}, ${partKind(why.comp)}, reads it`;
    return `${signalName(circuit, signal)} is ${sampled ? 'sampled' : 'continuous'} (${reason})`;
  };
  // Where the domains meet, only a sampler (s to z) or an H(s) block (z to s) can stand.
  for (const component of circuit.components.values()) {
    if (component.type === 'sampler' || isBlockIn(component, 'z') || isRateChanger(component)) {
      const [input] = junctionInputs(component);
      if (input && domain.get(input.key) !== (component.type === 'sampler' ? 's' : 'z')) {
        return failure('mixed-domains', component.type === 'sampler'
          ? `${component.refdes} samples a signal that is already sampled: ${describe(input)}`
          : isRateChanger(component)
            ? `${component.refdes} changes the rate of a continuous signal: ${describe(input)}; sample it first (a sampler)`
            : `${component.refdes} is an H(z) block reading a continuous signal: ${describe(input)}; sample it first (a sampler)`, [{ code: 'mixed-domains', refs: [component.refdes] }]);
      }
    } else if (PASS_THROUGH.has(component.type)) {
      // Inputs first: the signals the message names are then the ones that meet.
      const touching = [...junctionInputs(component), outputOf(component)].filter(Boolean);
      if (new Set(touching.map((signal) => domain.get(signal.key))).size > 1) {
        // One of each domain is enough to see the clash.
        const continuous = touching.find((signal) => domain.get(signal.key) === 's');
        const sampled = touching.find((signal) => domain.get(signal.key) === 'z');
        return failure('mixed-domains', `${component.refdes} joins a continuous and a sampled signal: ${describe(continuous)}, but ${describe(sampled)}. Put a sampler (s to z), or an H(s) block as the DAC (z to s), between them`, [{ code: 'mixed-domains', refs: [component.refdes, ...new Set([origin.get(continuous.key)?.comp, origin.get(sampled.key)?.comp].filter(Boolean))] }]);
      }
    }
  }
  return { ok: true, domain };
}

/**
 * Each sampled signal's period, in ticks of the fastest rate: 1 for a
 * diagram of one rate. A downsampler's output is M times its input's
 * period, an upsampler's 1/L of it; each other part's signals share one
 * rate. With a sampler, its outputs and the signals a DAC (an H(s) block)
 * reads run at its period, the tick, and nothing runs faster. A part
 * joining signals of two rates, a rate changer on a feedback loop, or an
 * upsampler after a downsampler is refused: a chain of rates is solved by
 * referring each block to the fastest rate (an H(z) at M ticks a sample
 * is H(z^M)), which holds only there. `domain` is signalDomains's (each
 * signal sampled when left out). Returns `{ ok, rate: Map key -> ticks,
 * multirate }` or a failure.
 */
export function signalRates({ circuit, signals }, domain = null) {
  const sampled = (signal) => signal && (!domain || domain.get(signal.key) === 'z');
  const rate = new Map();
  const changers = [...circuit.components.values()].filter(isRateChanger);
  const outputOf = (component) => drivenBy(signals, component);
  // A quantizer's error has the rate of its output.
  const setErrors = () => {
    for (const component of circuit.components.values()) {
      if (component.type === 'quantizer') rate.set(quantizerErrorKey(component.refdes), rate.get(outputOf(component)?.key) || 1);
    }
  };
  if (!changers.length) {
    for (const signal of signals.values()) if (sampled(signal)) rate.set(signal.key, 1);
    setErrors();
    return { ok: true, rate, multirate: false };
  }
  for (const component of changers) {
    try { parseRate(component.value); } catch (err) { return failure('bad-rate', `${component.refdes}: ${err.message}`); }
  }
  // A rate changer on a loop: its output is driven by it alone, so a loop
  // through that signal passes the rate changer.
  const looped = feedbackSignals(circuit, { signals });
  for (const component of changers) {
    const out = outputOf(component);
    if (out && looped.has(out.key)) return failure('rate-change-in-loop', `${component.refdes} changes the rate inside a feedback loop: a loop runs at one rate (put the rate change after the loop's output)`, [{ code: 'rate-change-in-loop', refs: [component.refdes] }]);
  }
  // An upsampler after a downsampler: zeros in place of the samples dropped.
  const drives = (component) => [outputOf(component)].filter(Boolean);
  for (const down of changers.filter((c) => c.type === 'downsample')) {
    const seen = new Set();
    const stack = drives(down);
    while (stack.length) {
      const signal = stack.pop();
      if (seen.has(signal.key)) continue;
      seen.add(signal.key);
      for (const reader of signal.readers) {
        const part = circuit.components.get(reader.comp);
        if (part?.type === 'upsample') return failure('upsample-after-downsample', `${part.refdes} upsamples what ${down.refdes} downsampled: an upsampler goes before a downsampler on a path (interpolate, then decimate)`, [{ code: 'upsample-after-downsample', refs: [part.refdes, down.refdes] }]);
        if (part) stack.push(...drives(part));
      }
    }
  }
  // Periods as fractions [n, d] of one signal's, along the parts: an edge
  // says b's period is a's times p/q.
  const edges = new Map();
  const link = (a, b, p, q, part) => {
    if (!sampled(a) || !sampled(b)) return;
    for (const [from, to, num, den] of [[a, b, p, q], [b, a, q, p]]) {
      if (!edges.has(from.key)) edges.set(from.key, []);
      edges.get(from.key).push({ to: to.key, num, den, part });
    }
  };
  const anchors = new Set();
  for (const component of circuit.components.values()) {
    const out = outputOf(component);
    const ins = signalsRead(signals, component);
    if (component.type === 'sampler') { if (sampled(out)) anchors.add(out.key); continue; }
    if (isBlockIn(component, 's')) { for (const input of ins) if (sampled(input)) anchors.add(input.key); continue; }
    if (isRateChanger(component)) {
      const factor = parseRate(component.value);
      for (const input of ins) if (out) link(input, out, component.type === 'downsample' ? factor : 1, component.type === 'downsample' ? 1 : factor, component);
      continue;
    }
    if (PASS_THROUGH.has(component.type) || isBlockIn(component, 'z')) {
      const touching = [out, ...ins].filter(Boolean);
      for (const other of touching.slice(1)) link(touching[0], other, 1, 1, component);
    }
  }
  const nameOf = (key) => signalName(circuit, signals.get(key));
  const fraction = new Map();
  for (const start of signals.keys()) {
    if (fraction.has(start) || !sampled(signals.get(start))) continue;
    const group = [start];
    fraction.set(start, [1, 1]);
    for (let i = 0; i < group.length; i++) {
      const [n, d] = fraction.get(group[i]);
      for (const edge of edges.get(group[i]) || []) {
        const g = gcd(n * edge.num, d * edge.den);
        const next = [(n * edge.num) / g, (d * edge.den) / g];
        const known = fraction.get(edge.to);
        if (!known) { fraction.set(edge.to, next); group.push(edge.to); continue; }
        if (known[0] !== next[0] || known[1] !== next[1]) {
          return failure('mixed-rates', `${edge.part.refdes} joins signals of two rates: ${nameOf(group[i])} and ${nameOf(edge.to)} reach it through different rate changes (a junction's signals share one rate)`, [{ code: 'mixed-rates', refs: [edge.part.refdes] }]);
        }
      }
    }
    // In whole ticks: of the sampler's period where one sets it, else of
    // the fastest signal's.
    const anchor = group.find((key) => anchors.has(key));
    const [an, ad] = anchor ? fraction.get(anchor) : [0, 0];
    const scale = group.reduce((l, key) => lcm(l, fraction.get(key)[1]), 1);
    const whole = group.map((key) => (fraction.get(key)[0] * scale) / fraction.get(key)[1]);
    const common = whole.reduce((g, v) => gcd(g, v), 0);
    for (const [k, key] of group.entries()) {
      if (anchor) {
        // ticks = period / sampler's period.
        const [n, d] = fraction.get(key);
        const ticks = (n * ad) / (d * an);
        if (!(Number.isInteger(Math.round(ticks * 1e9) / 1e9) && Math.round(ticks) >= 1)) {
          return failure('faster-than-sampler', `${nameOf(key)} runs faster than the sampler (or between its ticks): with a sampler, the sampled side runs at its rate or slower`, []);
        }
        if (anchors.has(key) && Math.round(ticks) !== 1) {
          return failure('dac-rate', `${nameOf(key)} meets the continuous side (a sampler or a DAC) at another rate than the sampler's: samplers and DACs run at one rate`, []);
        }
        rate.set(key, Math.round(ticks));
      } else rate.set(key, whole[k] / common);
    }
  }
  setErrors();
  return { ok: true, rate, multirate: new Set([...rate.values()]).size > 1 || changers.length > 0 };
}

/** An exact number from a float, to 12 significant figures. */
const exactFloat = (x) => coefficientValue(String(Number(x.toPrecision(12))));

/** A numeric rational in s with delays as `{ den, terms: [{ delay, num }] }`
 *  (samplePath's input), or a failure. */
export function delayTermsOf(value) {
  const den = denseCoefficients(value.denominator, 's');
  if (!den) return { ok: false, error: 'a delay inside a continuous-time loop cannot be sampled exactly' };
  const list = coefficientList(value.numerator, 's');
  if (!list) return { ok: false, error: 'the path to a sampler does not reduce to numbers' };
  const byDelay = new Map();
  for (const { power: p, coefficient } of list) {
    const split = delayMonomials(coefficient);
    if (!split) return { ok: false, error: 'the path to a sampler does not reduce to numbers' };
    for (const [delay, number] of split) {
      const key = delay.toPrecision(12);
      if (!byDelay.has(key)) byDelay.set(key, { delay, num: [] });
      const num = byDelay.get(key).num;
      while (num.length <= p) num.push(0);
      num[p] += number;
    }
  }
  return { ok: true, den, terms: [...byDelay.values()] };
}

/** A numeric coefficient with delays as a Map delay -> number. */
function delayMonomials(value) {
  switch (value?.kind) {
    case 'number': return new Map([[0, Number(value.numerator) / Number(value.denominator)]]);
    case 'symbol': {
      const delay = DELAYS.get(value.name);
      if (!delay) return null;
      try { return new Map([[evaluateExpression(delay, {}), 1]]); } catch { return null; }
    }
    case 'add': {
      const out = new Map();
      for (const term of value.terms) {
        const part = delayMonomials(term);
        if (!part) return null;
        for (const [d, v] of part) out.set(d, (out.get(d) || 0) + v);
      }
      return out;
    }
    case 'multiply': {
      let out = new Map([[0, 1]]);
      for (const factor of value.factors) {
        const part = delayMonomials(factor);
        if (!part) return null;
        out = convolveDelays(out, part);
      }
      return out;
    }
    case 'power': {
      const base = delayMonomials(value.base);
      if (!base || value.exponent < 0) return null;
      let out = new Map([[0, 1]]);
      for (let i = 0; i < value.exponent; i++) out = convolveDelays(out, base);
      return out;
    }
    default: return null;
  }
}

/** The product of two delay -> number maps. */
function convolveDelays(a, b) {
  const next = new Map();
  for (const [d1, v1] of a) for (const [d2, v2] of b) next.set(d1 + d2, (next.get(d1 + d2) || 0) + v1 * v2);
  return next;
}

/** A sampled path `{ num, den }` (z^-1 powers) as an exact rational in z. */
function sampledRational({ num, den }) {
  const z = symbol('z');
  const m = Math.max(num.length, den.length) - 1;
  const polynomial = (list) => add(...list.map((c, i) => multiply(exactFloat(c), power(z, m - i))));
  return cancelCommonPolynomialFactor(rationalFunction(polynomial(num), polynomial(den), { variable: 'z' }), { variable: 'z' });
}

/**
 * A diagram with samplers: a continuous-time loop sampled into a discrete
 * one (a CT sigma-delta modulator). The continuous side is solved exactly,
 * one time, for each sampler's input: a transfer function from each
 * continuous source and from each sampled signal an H(s) block reads (the
 * DAC's input). For a set of coefficient values those paths are sampled
 * (sampling.js) and the sampled side solved in z: a sampled source's result
 * is a rational in z; a continuous source's is the z part times its path
 * to the sampler, G(s) at s = j omega, a tone in giving the same tone out
 * (its images aside). The output must be a sampled signal.
 */
function analyzeSampled(context, output, inputs, initialValues) {
  const { circuit, signals } = context;
  const domains = signalDomains(context);
  if (!domains.ok) return domains;
  const { domain } = domains;
  if (domain.get(output.key) !== 'z') {
    const suggestion = outputChoices(circuit).find((choice) => choice.sampled);
    return failure('continuous-output', `The output picked, ${signalLabel(circuit, output)}, is continuous. With a sampler the diagram is solved in z, so the output must be a sampled signal (one after a sampler)${suggestion ? `: ${suggestion.label}, say` : ''}.`);
  }
  const samplers = [...circuit.components.values()].filter((component) => component.type === 'sampler');
  let periods;
  try {
    periods = samplers.map((component) => coefficientValue(parseGain(component.value || 'T')));
  } catch (err) {
    return failure('bad-gain', `sampler: ${err.message}`);
  }
  const mixed = mixedPeriods(samplers, periods);
  if (mixed) return mixed;
  // The sampled side's rates, the samplers' the fastest.
  const rates = signalRates(context, domain);
  if (!rates.ok) return rates;
  context.rates = rates.rate;

  // The continuous side: unknowns its driven signals, inputs its sources and
  // the sampled signals H(s) blocks read.
  const continuous = [...signals.values()].filter((signal) => domain.get(signal.key) === 's' && signal.driver && !signal.driver.source);
  const sInputs = inputs.filter((source) => domain.get(source.key) === 's');
  const dacInputs = [...signals.values()].filter((signal) => domain.get(signal.key) === 'z'
    && signal.readers.some((reader) => isBlockIn(circuit.components.get(reader.comp), 's')));
  const sSystem = linearSystem(context, continuous, [...sInputs.map((s) => s.key), ...dacInputs.map((s) => s.key)], 's');
  if (!sSystem.ok) return sSystem;
  // Per sampler: its input's paths, [continuous sources..., DAC inputs...].
  const paths = [];
  for (const component of samplers) {
    const input = sSystem.signalAt(component, 'in');
    let columns;
    if (input && sSystem.index.has(input.key)) {
      const solved = eliminateSignals(sSystem.A, sSystem.B, sSystem.index.get(input.key), sSystem.ops, 's');
      if (!solved.ok) return failure(solved.code, solved.error);
      columns = solved.columns;
    } else {
      // Sampling a source (or nothing) directly.
      const keys = [...sInputs.map((s) => s.key), ...dacInputs.map((s) => s.key)];
      columns = keys.map((key) => (input && key === input.key ? sSystem.ops.one : sSystem.ops.zero));
    }
    paths.push({ component, g: columns.slice(0, sInputs.length), f: columns.slice(sInputs.length) });
  }

  // The sampled side. It is built one time, with each sampler's row filled per values.
  const discrete = [...signals.values()].filter((signal) => domain.get(signal.key) === 'z' && signal.driver && !signal.driver.source);
  const zInputs = inputs.filter((source) => domain.get(source.key) === 'z');
  const pseudo = samplers.map((component) => `\u0000sampler:${component.refdes}`);
  const symbols = new Set();
  for (const path of paths) for (const value of [...path.g, ...path.f]) for (const name of resultSymbols(value, 's')) symbols.add(name);
  for (const period of periods) expressionSymbols(period, 's', symbols);
  const zProbe = linearSystem(context, discrete, [...zInputs.map((s) => s.key), ...pseudo], 'z', () => ({ ok: true }));
  if (!zProbe.ok) return zProbe;
  for (const row of [...zProbe.A, ...zProbe.B]) for (const value of row) for (const name of resultSymbols(value, 'z')) symbols.add(name);
  const symbolList = [...symbols].sort(compareNames);

  /** The sampled side's equations: `pathOf(i, k)` the path from the k-th DAC
   *  input to the i-th sampler as a rational in z, or null for none. */
  const sampledSystem = (pathOf) => linearSystem(context, discrete, [...zInputs.map((s) => s.key), ...pseudo], 'z', (signal, row, feed) => {
    const i = samplers.findIndex((component) => component.refdes === signal.driver.comp);
    if (i < 0) return { ok: true };
    dacInputs.forEach((input, k) => { const path = pathOf(i, k); if (path) feed(row, path, input); });
    feed(row, integer(1), { key: pseudo[i] });
    return { ok: true };
  });
  /** The number of each symbol, 1 for one with none. */
  const numbersOf = (values) => Object.fromEntries(symbolList.map((name) => [name, Number.isFinite(values?.[name]) ? values[name] : 1]));

  let memo = null;
  /** Each input's result at these numbers: `{ ok, columns }` or a failure. */
  const at = (values) => {
    const given = numbersOf(values);
    const key = JSON.stringify(given);
    if (memo?.key === key) return memo.result;
    const result = solveSampledAt(given);
    memo = { key, result };
    return result;
  };
  /** Each path to a sampler sampled at these numbers: its z^-1 coefficients
   *  `{ num, den }` (null for a path that is zero), and the periods. */
  const samplePaths = (given) => {
    const T = periods.map((period) => evaluateExpression(period, given));
    if (T.some((t) => !(t > 0))) return failure('bad-period', 'a sampler\'s period must be positive');
    const sampled = [];
    for (const [i, path] of paths.entries()) {
      const fd = [];
      for (const f of path.f) {
        const numericF = withCoefficients(f, given);
        if (isZeroRational(numericF)) { fd.push(null); continue; }
        const split = delayTermsOf(numericF);
        if (!split.ok) return failure('unsampleable', `${path.component.refdes}: ${split.error}`);
        try {
          fd.push(samplePath(split, T[i]));
        } catch (err) {
          return failure('unsampleable', `${path.component.refdes}: ${err.message}`);
        }
      }
      sampled.push(fd);
    }
    return { ok: true, T, sampled };
  };
  const solveSampledAt = (given) => {
    const sampling = samplePaths(given);
    if (!sampling.ok) return sampling;
    const { T } = sampling;
    const sampled = sampling.sampled.map((fd) => fd.map((part) => part && sampledRational(part)));
    const zSystem = sampledSystem((i, k) => sampled[i][k]);
    if (!zSystem.ok) return zSystem;
    const numericEntry = (value) => withCoefficients(value, given);
    const A = zSystem.A.map((row) => row.map(numericEntry));
    const B = zSystem.B.map((row) => row.map(numericEntry));
    let columns;
    if (zSystem.index.has(output.key)) {
      const solved = eliminateSignals(A, B, zSystem.index.get(output.key), zSystem.ops, 'z');
      if (!solved.ok) return failure(solved.code, solved.error);
      columns = solved.columns;
    } else {
      columns = [...zInputs.map((s) => s.key), ...pseudo].map((k) => (k === output.key ? zSystem.ops.one : zSystem.ops.zero));
    }
    const zColumn = new Map(zInputs.map((source, c) => [source.key, columns[c]]));
    const out = inputs.map((source) => {
      if (zColumn.has(source.key)) return zColumn.get(source.key);
      const j = sInputs.findIndex((s) => s.key === source.key);
      const terms = paths.map((path, i) => ({ z: columns[zInputs.length + i], s: withCoefficients(path.g[j], given), path: i }))
        .filter(({ z, s }) => !isZeroRational(z) && !isZeroRational(s));
      return { kind: 'mixed', terms, period: T[0] };
    });
    return { ok: true, columns: out };
  };

  const first = at(initialValues);
  if (!first.ok) return first;

  // For a search (the optimizer): the sampled side solved one time with each
  // sampled path's z^-1 coefficients as symbols, each column made into
  // numbers (numericTransferFunction); a candidate then samples its paths
  // and sums. Null where it cannot be (a path's shape changes, a delay in
  // a continuous source's path, the solve too large): the caller falls
  // back to `at`.
  const pathSymbol = (i, k, part, j) => `\u0001${i}:${k}:${part}${j}`;
  const pathNumbers = (sampled) => {
    const out = {};
    sampled.forEach((fd, i) => fd.forEach((part, k) => {
      if (!part) return;
      part.num.forEach((v, j) => { out[pathSymbol(i, k, 'n', j)] = v; });
      part.den.forEach((v, j) => { out[pathSymbol(i, k, 'd', j)] = v; });
    }));
    return out;
  };
  const shapeOf = (sampled) => sampled.map((fd) => fd.map((part) => (part ? `${part.num.length}/${part.den.length}` : '-')).join(',')).join(';');
  // The work a cancellation can take when the sampled side is compiled.
  const COMPILE_WORK = 20_000;
  const compiledFor = new Map();
  const compile = (links) => {
    const given = numbersOf(initialValues);
    const start = samplePaths(given);
    if (!start.ok) return null;
    const z = symbol('z');
    const template = start.sampled.map((fd, i) => fd.map((part, k) => {
      if (!part) return null;
      const m = Math.max(part.num.length, part.den.length) - 1;
      const polynomial = (list, kind) => add(...list.map((_, j) => multiply(symbol(pathSymbol(i, k, kind, j)), power(z, m - j))));
      return rationalFunction(polynomial(part.num, 'n'), polynomial(part.den, 'd'), { variable: 'z' });
    }));
    const zSystem = sampledSystem((i, k) => template[i][k]);
    if (!zSystem.ok || !zSystem.index.has(output.key)) return null;
    // Its cancellations kept short: a factor left in shows at the check
    // against the exact solve (numericTransferFunction), which then refuses.
    const solved = eliminateSignals(zSystem.A, zSystem.B, zSystem.index.get(output.key), zSystem.ops, 'z', { maxWork: COMPILE_WORK });
    if (!solved.ok) return null;
    const sample = { ...given, ...pathNumbers(start.sampled) };
    const columns = inputs.map((source) => {
      const c = zInputs.findIndex((s) => s.key === source.key);
      if (c >= 0) return { z: numericTransferFunction(solved.columns[c], sample, links) };
      const j = sInputs.findIndex((s) => s.key === source.key);
      return { terms: paths.map((path, i) => ({ z: numericTransferFunction(solved.columns[zInputs.length + i], sample, links), s: isZeroRational(path.g[j]) ? null : numericTransferFunction(path.g[j], given, links), zero: isZeroRational(path.g[j]) })) };
    });
    const ready = columns.every((column) => (column.terms ? column.terms.every((t) => t.zero || (t.z && t.s)) : column.z));
    return ready ? { shape: shapeOf(start.sampled), columns } : null;
  };
  /** Column `column` in numbers at `values`, or null (then `at`). */
  const numericColumn = (values, column, links = null) => {
    const key = JSON.stringify(links || {});
    if (!compiledFor.has(key)) compiledFor.set(key, compile(links));
    const compiled = compiledFor.get(key);
    if (!compiled) return null;
    const given = numbersOf(values);
    const now = samplePaths(given);
    if (!now.ok || shapeOf(now.sampled) !== compiled.shape) return null;
    const all = { ...given, ...pathNumbers(now.sampled) };
    const spec = compiled.columns[column];
    if (spec.z) return spec.z.at(all);
    const terms = [];
    for (const term of spec.terms) {
      if (term.zero) continue;
      const zPart = term.z.at(all);
      const sPart = term.s.at(given);
      if (!zPart || !sPart) return null;
      terms.push({ z: zPart, s: sPart });
    }
    return { mixed: true, terms, period: now.T[0], variable: 'z' };
  };

  const entries = inputs.map((source, column) => {
    const value = sampledResult({ at: (values) => { const r = at(values); return r.ok ? r.columns[column] : null; }, numeric: (values, links) => numericColumn(values, column, links), symbols: symbolList, continuous: domain.get(source.key) === 's', paths: paths.map((path) => path.g[sInputs.findIndex((s) => s.key === source.key)]) });
    return presentSampled(value, initialValues, source, output);
  });
  return { ok: true, variable: 'z', sampled: true, output: outputOf(output, rates.rate.get(output.key) || 1), entries, issues: [] };
}

const isZeroRational = (value) => !value || (value.numerator?.kind === 'number' && value.numerator.numerator === 0n);

/**
 * A sampled result: worked out for each set of coefficient numbers.
 * `withCoefficients` gives its number-valued form -- a rational in z for a
 * sampled source, or `{ kind: 'mixed', terms: [{ z, s, path }], period }` for a
 * continuous one (`path` the index in `paths` of the term's s part) -- and `resultSymbols` its symbols.
 */
function sampledResult(spec) {
  return Object.freeze({ kind: 'sampled', ...spec });
}

/** A sampled result as an entry, its equation at these numbers. */
function presentSampled(value, values, source, output) {
  const label = `\\frac{${texName(output.display)}}{${texName(source.name)}}`;
  const entry = { input: source.id, inputName: source.name, value, label, sampled: true, continuous: value.continuous, ...(source.quantizer ? { quantizer: source.id } : {}) };
  Object.assign(entry, sampledEquation(entry, values));
  return entry;
}

/** A sampled entry's equation, poles, and zeros at these numbers. */
export function sampledEquation(entry, values) {
  const numericValue = entry.value.at(values);
  if (!numericValue) return { equation: `${entry.label} = \\text{?}`, tex: '\\text{?}', zeros: null, poles: null, delayed: false };
  if (numericValue.kind !== 'mixed') {
    const tex = transferTex(numericValue, 'z', { digits: 4 });
    return { tex, equation: `${entry.label} = ${tex}`, ...numericRootsOf(numericValue) };
  }
  // A continuous input: the sampled loop's part, times its path to the sampler.
  const tex = numericValue.terms.map(({ z, path: at }) => {
    const path = entry.value.paths[at];
    const pathTex = path ? transferTex(path, 's') : '1';
    const zTex = transferTex(z, 'z', { digits: 4 });
    const wrap = (t) => (/^\\frac|^[^+-]*$/.test(t.replace(/^-/, '')) && !/ [+-] /.test(t) ? t : `\\left(${t}\\right)`);
    return pathTex === '1' ? zTex : `${wrap(zTex)} \\cdot ${wrap(pathTex)}`;
  }).join(' + ') || '0';
  // Each term shares the sampled loop's poles; the zeros are the z part's
  // when the path to the sampler is a plain number (a source added there).
  const [first] = numericValue.terms;
  const roots = first ? numericRootsOf(first.z) : { zeros: null, poles: null };
  const plainPath = numericValue.terms.length === 1 && isPlainNumber(first.s.numerator) && isPlainNumber(first.s.denominator);
  return { tex, equation: `${entry.label} = ${tex}`, zeros: plainPath ? roots.zeros : null, poles: roots.poles, delayed: false, mixed: true };
}

/**
 * Solve `A x = B` for one unknown by eliminating the others one at a time,
 * the way a signal-flow graph is reduced by hand: each signal is a weighted
 * sum of others (A's rows are `x_y - sum G x = sum S u`). A node's self-loop
 * folds into `1 / (1 - loop)`, then the node is substituted into each
 * equation that reads it. The next node to go is always the cheapest
 * (fewest inputs times readers), and each new coefficient has its common
 * factors canceled, so the expressions stay as small as the diagram allows
 * -- where a generic elimination order makes a large symbolic diagram's
 * algebra explode. Returns `{ ok, columns }`, a transfer function per column
 * of B, or `{ ok: false, code, error }`.
 */
function eliminateSignals(A, B, outputIndex, ops, variable, { maxWork = 400_000 } = {}) {
  const n = A.length;
  const width = B[0]?.length ?? 0;
  const cancel = (value) => cancelCommonPolynomialFactor(value, { variable, maxWork });
  // A row is x_y - sum G x: off the diagonal G = -a; on it, a signal feeding
  // itself (a block wired back to its own input, a sampler's loop) is 1 - a.
  const G = A.map((row, y) => new Map(row.flatMap((a, x) => {
    const g = x === y ? ops.sub(ops.one, a) : ops.neg(a);
    return ops.isZero(g) ? [] : [[x, g]];
  })));
  const S = B.map((row) => new Map(row.flatMap((b, c) => (!ops.isZero(b) ? [[c, b]] : []))));
  const readers = Array.from({ length: n }, () => new Set());
  G.forEach((row, y) => { for (const x of row.keys()) readers[x].add(y); });
  const alive = new Set(Array.from({ length: n }, (_, i) => i));
  const budgetOut = () => ({ ok: false, code: 'budget', error: 'the diagram is too large to solve symbolically within the work limit. Give numbers to some coefficients, or split the diagram.' });
  const singular = { ok: false, code: 'singular', error: 'the diagram has no unique solution, because a loop has a gain of exactly 1. Check the signs at the sums.' };
  const exhausted = (value) => value?.budgetExceeded === true;
  // v = (sum G x + S u) / (1 - loop).
  const fold = (v) => {
    const loop = G[v].get(v);
    if (loop === undefined) return true;
    const d = ops.sub(ops.one, loop);
    if (ops.isZero(d)) return false;
    G[v].delete(v);
    readers[v].delete(v);
    for (const [x, g] of G[v]) G[v].set(x, cancel(ops.div(g, d)));
    for (const [c, s] of S[v]) S[v].set(c, cancel(ops.div(s, d)));
    return true;
  };
  // A signal that feeds itself with a gain of 1 has no equation of its own:
  // 0 = sum G x + S u. It trades equations with a signal that reads it. False
  // when none does: the diagram has no unique solution.
  const exchange = (v) => {
    const y = [...readers[v]].find((r) => r !== v && alive.has(r));
    if (y === undefined) return false;
    // Row y as an equation for v, and row v as one for y: 1 added on the
    // diagonal where the signal of the row was not.
    const own = (row, from, to) => {
      const out = new Map(row);
      for (const [key, change] of [[from, ops.neg(ops.one)], [to, ops.one]]) {
        const sum = out.has(key) ? ops.add(out.get(key), change) : change;
        if (ops.isZero(sum)) out.delete(key);
        else out.set(key, sum);
      }
      return out;
    };
    const [rowV, rowY] = [own(G[y], y, v), own(G[v], v, y)];
    for (const x of [...G[v].keys(), ...G[y].keys()]) { readers[x].delete(v); readers[x].delete(y); }
    G[v] = rowV;
    G[y] = rowY;
    for (const x of rowV.keys()) readers[x].add(v);
    for (const x of rowY.keys()) readers[x].add(y);
    [S[v], S[y]] = [S[y], S[v]];
    return true;
  };
  const accumulate = (map, key, value) => {
    const sum = map.has(key) ? ops.add(map.get(key), value) : value;
    if (ops.isZero(sum)) map.delete(key);
    else map.set(key, cancel(sum));
    return map.has(key);
  };
  while (alive.size > 1) {
    let pick = -1;
    let cost = Infinity;
    for (const v of alive) {
      if (v === outputIndex) continue;
      const inputs = G[v].size - (G[v].has(v) ? 1 : 0);
      const reading = readers[v].size - (readers[v].has(v) ? 1 : 0);
      const c = inputs * reading;
      if (c < cost) { cost = c; pick = v; }
    }
    const v = pick;
    if (!fold(v) && !(exchange(v) && fold(v))) return singular;
    for (const y of [...readers[v]]) {
      if (y === v || !alive.has(y)) continue;
      const gyv = G[y].get(v);
      G[y].delete(v);
      for (const [x, g] of G[v]) {
        if (accumulate(G[y], x, ops.mul(gyv, g))) readers[x].add(y);
        else readers[x].delete(y);
      }
      for (const [c, s] of S[v]) accumulate(S[y], c, ops.mul(gyv, s));
      if ([...G[y].values(), ...S[y].values()].some(exhausted)) return budgetOut();
    }
    for (const x of G[v].keys()) readers[x].delete(v);
    alive.delete(v);
  }
  if (!fold(outputIndex)) return singular;
  if (G[outputIndex].size) return singular;
  const columns = Array.from({ length: width }, (_, c) => S[outputIndex].get(c) ?? ops.zero);
  if (columns.some(exhausted)) return budgetOut();
  return { ok: true, columns: columns.map(cancel) };
}

/** A signal by key, net name or id, or the refdes of a port on it. */
function resolveSignal(circuit, signals, target) {
  if (!target) return null;
  if (signals.has(target)) return signals.get(target);
  const name = canonicalNetName(target);
  for (const signal of signals.values()) {
    if (signal.netIds.includes(target) || canonicalNetName(signal.name) === name) return signal;
  }
  const port = circuit.components.get(target);
  if (port) {
    for (const signal of signals.values()) {
      if (signal.netIds.some((id) => circuit.nets.get(id)?.terminals.some((t) => t.comp === port.refdes))) return signal;
    }
  }
  return null;
}

// ----- presentation -------------------------------------------------------------------

function coefficientList(value, variable) {
  return polynomialCoefficients(value, variable) || null;
}

const isPlainNumber = (value) => value?.kind === 'number';

/** The symbol's delay e^{-s T} raised to n, as e^{-n s T}. */
function delayPowerTex(name, n) {
  const inner = name.slice(1, -1).replace(/^e\^\{-s/, '');
  if (n === 1) return `e^{-s${inner.slice(0, -1)}}`;
  return `e^{${n < 0 ? '' : '-'}${Math.abs(n)}s${inner.slice(0, -1)}}`;
}

const delayPart = (factor) => (factor.kind === 'symbol' && isDelayName(factor.name) ? [factor.name, 1]
  : factor.kind === 'power' && factor.base.kind === 'symbol' && isDelayName(factor.base.name) ? [factor.base.name, factor.exponent] : null);

/** An expression with delays: the delay-free part first and its delays
 *  after it (k e^{-sT}), delay-free terms leading a sum (1 - e^{-sT}). */
function coefficientTex(value) {
  const names = expressionSymbols(value, 's');
  if (![...names].some(isDelayName)) return renderExpression(value);
  if (value.kind === 'add') {
    const terms = value.terms.map((term) => coefficientTex(term));
    const order = value.terms.map((term, i) => ({ i, delayed: [...expressionSymbols(term, 's')].some(isDelayName), negative: terms[i].startsWith('-') }));
    order.sort((a, b) => (a.delayed - b.delayed) || (a.negative - b.negative) || (a.i - b.i));
    return order.map(({ i }, k) => {
      const tex = terms[i];
      if (k === 0) return tex;
      return tex.startsWith('-') ? ` - ${tex.slice(1).trim()}` : ` + ${tex}`;
    }).join('');
  }
  if (value.kind === 'symbol' || value.kind === 'power') {
    const part = delayPart(value);
    if (part) return delayPowerTex(...part);
  }
  if (value.kind === 'multiply') {
    const delays = [];
    const sums = [];
    const rest = [];
    for (const factor of value.factors) {
      const part = delayPart(factor);
      if (part) delays.push(delayPowerTex(...part));
      else if ([...expressionSymbols(factor, 's')].some(isDelayName)) sums.push(`\\left(${coefficientTex(factor)}\\right)`);
      else rest.push(factor);
    }
    let head = rest.length ? renderExpression(rest.length === 1 ? rest[0] : multiply(...rest)) : '';
    if (rest.some((f) => f.kind === 'add')) head = `\\left(${head}\\right)`;
    if (head === '1') head = '';
    if (head === '-1') head = '-';
    const tail = [...sums, ...delays].join('\\,');
    return `${head}${head && head !== '-' ? '\\,' : ''}${tail}`;
  }
  return renderExpression(value);
}

/** Coefficient times a power of the variable, as one signed term. */
function termTex(coefficient, powerText, digits = 0) {
  let tex = digits && isPlainNumber(coefficient) ? numberTex(Number(coefficient.numerator) / Number(coefficient.denominator), digits) : coefficientTex(coefficient);
  // A compound coefficient (a_1 - 1) keeps its own signs in its brackets: its
  // leading minus belongs to its first term, not to the whole term.
  if (coefficient.kind === 'add') return { negative: false, tex: powerText ? `\\left(${tex}\\right) ${powerText}` : tex };
  let negative = false;
  if (tex.startsWith('-')) {
    negative = true;
    tex = tex.slice(1).trim();
  }
  if (powerText) tex = tex === '1' ? powerText : `${tex} ${powerText}`;
  return { negative, tex };
}

function sumTex(terms) {
  if (!terms.length) return '0';
  return terms.map((t, i) => (i === 0 ? `${t.negative ? '-' : ''}${t.tex}` : ` ${t.negative ? '-' : '+'} ${t.tex}`)).join('');
}

/** One term: a number, a symbol, or a product (and powers) of those. */
function isMonomial(value) {
  if (!value) return false;
  if (value.kind === 'number' || value.kind === 'symbol') return true;
  if (value.kind === 'power') return isMonomial(value.base);
  if (value.kind === 'multiply') return value.factors.every(isMonomial);
  return false;
}

/**
 * A transfer function as textbook TeX: in s, descending powers with a monic
 * denominator; in z, ascending powers of z^-1 with the constant term of the
 * denominator 1 (when it is a number). `delays`: written in delays, as z is
 * (z^-1, z^-2; the default in z).
 */
export function transferTex(value, variable, { digits = 0, symbolicLead = false, delays = variable === 'z' } = {}) {
  const numerator = coefficientList(value.numerator, variable);
  const denominator = coefficientList(value.denominator, variable);
  if (!numerator || !denominator) return `\\frac{${renderExpression(value.numerator, { variable })}}{${renderExpression(value.denominator, { variable })}}`;
  if (!numerator.length) return '0';
  // Normalize by the denominator's leading coefficient when it is a number
  // -- or, asked (`symbolicLead`: an SC circuit's -C_F), a single term.
  const lead = denominator[0].coefficient;
  const scale = isPlainNumber(lead) || (symbolicLead && isMonomial(lead)) ? lead : null;
  // A term inverted factor by factor (-C_F: -1 and C_F apart), so it
  // cancels the same factors in the coefficients it divides.
  const inverse = scale && (scale.kind === 'multiply' ? multiply(...scale.factors.map((factor) => power(factor, -1))) : power(scale, -1));
  const norm = (list) => list.map(({ power: p, coefficient }) => ({ power: p, coefficient: scale ? multiply(coefficient, inverse) : coefficient }));
  const num = norm(numerator);
  const den = norm(denominator);
  // In z, each power is taken relative to the denominator's highest, so the
  // denominator runs 1, z^-1, z^-2 ... and the numerator keeps whatever
  // powers it has (a z^1 stays a z, rather than 1 over z^-1).
  const shift = delays ? (den[0]?.power ?? 0) : 0;
  const powerText = (p) => {
    const e = p - shift;
    return e === 0 ? '' : e === 1 ? variable : `${variable}^{${e}}`;
  };
  // In z: the constant first, then falling powers (z^-1, z^-2), then any
  // rising ones; in s: highest power first.
  const zOrder = (a, b) => {
    const ea = a.power - shift;
    const eb = b.power - shift;
    if ((ea <= 0) !== (eb <= 0)) return ea <= 0 ? -1 : 1;
    return ea <= 0 ? eb - ea : ea - eb;
  };
  const order = (list) => (delays ? [...list].sort(zOrder) : list);
  const render = (list) => sumTex(order(list).map(({ power: p, coefficient }) => termTex(coefficient, powerText(p), digits)));
  const denominatorIsOne = den.length === 1 && den[0].power === shift && isPlainNumber(den[0].coefficient)
    && den[0].coefficient.numerator === 1n && den[0].coefficient.denominator === 1n;
  if (denominatorIsOne) return render(num);
  return `\\frac{${render(num)}}{${render(den)}}`;
}

/** Numeric roots (low power first coefficients), or null when symbolic. */
function numericRoots(list) {
  const dense = list?.length ? denseFrom(list) : null;
  return dense ? polynomialRoots(dense) : null;
}

/** The coefficients of a sampled loop keep about 12 digits. */
const SAMPLED_ROUNDOFF = 1e-11;

/** The roots of a numerator in z. Those at z = 1, one for each integrator of
 *  a loop, are divided out first: beside a leaky integrator's root near 1,
 *  round-off splits two of them into a complex pair. */
function zerosInZ(list) {
  let rest = list?.length ? denseFrom(list) : null;
  if (!rest) return null;
  const ones = [];
  const size = Math.max(...rest.map(Math.abs));
  for (;;) {
    // By synthetic division: the partial sums from the top, the last the value at 1.
    let sum = 0;
    const sums = rest.map((_, i) => (sum += rest[rest.length - 1 - i])).reverse();
    if (rest.length < 2 || Math.abs(sums[0]) > SAMPLED_ROUNDOFF * size) break;
    ones.push({ re: 1, im: 0 });
    rest = sums.slice(1);
  }
  return [...ones, ...polynomialRoots(rest)];
}

/** A complex number the way a reader wants it (number-text.js). */
export function complexText(root) {
  const fmt = (x) => numberText(Math.abs(x) < 1e-12 ? 0 : x);
  // A repeated root comes back split by round-off (1 +- 1e-9j): it is real.
  if (Math.abs(root.im) < 1e-12 || Math.abs(root.im) < 1e-6 * Math.abs(root.re)) return fmt(root.re);
  const re = Math.abs(root.re) < 1e-12 ? '' : fmt(root.re);
  const im = `${fmt(Math.abs(root.im))}j`;
  return re ? `${re} ${root.im < 0 ? '-' : '+'} ${im}` : `${root.im < 0 ? '-' : ''}${im}`;
}

/**
 * The complex pairs among `roots`: `[{ w, q }]`, each one's natural angular
 * frequency and Q, lowest first. A z root is read as s = ln z, so its `w` is
 * per sample. Q is Infinity on the axis (a notch) and negative for a pair
 * that grows. A repeated real root that round-off split is no pair.
 */
export function rootPairs(roots, variable) {
  const z = variable === 'z';
  // Round-off splits a repeated real root by up to about SPLIT_ROOT.
  return roots.filter((p) => p.im >= SPLIT_ROOT * Math.hypot(p.re, p.im) && p.im > 0).map((p) => {
    const size = Math.hypot(p.re, p.im);
    const [sigma, omega] = z ? [Math.log(size), Math.atan2(p.im, p.re)] : [p.re, p.im];
    const w = Math.hypot(sigma, omega);
    return { w, q: Math.abs(sigma) < SPLIT_ROOT ** 2 * w ? Infinity : -w / (2 * sigma) };
  }).sort((a, b) => a.w - b.w);
}
/** A root split from the real axis by less than this fraction is real. */
const SPLIT_ROOT = 1e-3;

/**
 * 1/(2 pi) times the integral over w of |N(jw)/D(jw)|^2, for polynomials with
 * the low power first and N below D in degree; null when D is not stable, or
 * has a root on the axis (a row of the table is then only round-off). By the
 * recursion of Astrom, Jury, and Agniel on the Routh table, exact at any Q.
 */
function squareIntegral(num, den) {
  const n = den.length - 1;
  if (n < 1 || num.length > n || !den[0]) return null;
  // In units of the poles' own size, the powers of s stay near 1.
  const unit = Math.abs(den[0] / den[n]) ** (1 / n);
  let a = den.map((v, k) => (v * unit ** (k - n)) / den[n]).reverse();
  let b = Array.from({ length: n }, (_, k) => ((num[k] || 0) * unit ** (k - n)) / den[n]).reverse();
  let sum = 0;
  for (let k = n; k > 0; k--) {
    if (!(a[0] > SINGULAR && a[1] > SINGULAR)) return null;
    const alpha = a[0] / a[1];
    const beta = b[0] / a[1];
    sum += beta ** 2 / (2 * alpha);
    const [a0, b0] = [a, b];
    a = Array.from({ length: k }, (_, i) => a0[i + 1] - (i % 2 ? alpha * (a0[i + 2] || 0) : 0));
    b = Array.from({ length: k - 1 }, (_, i) => b0[i + 1] - (i % 2 ? beta * (a0[i + 2] || 0) : 0));
  }
  return sum * unit;
}

/** The numbers of a result in `variable`, low power first: `[num, den]`, or null. */
function denseRatio(value, variable) {
  if (value?.kind !== 'rational' || value.variable !== variable || hasDelays(value)) return null;
  const ratio = [denseCoefficients(value.numerator, variable), denseCoefficients(value.denominator, variable)];
  return ratio.every(Boolean) ? ratio : null;
}

/**
 * The noise bandwidth of an s result: the integral of |H|^2 over f from 0 up,
 * so white noise of a one-sided density S at the input gives S times it at
 * the output. Null for a result that is sampled, delayed, not stable, or
 * does not fall at high frequency.
 */
export function noiseBandwidth(value) {
  const ratio = denseRatio(value, 's');
  const integral = ratio && squareIntegral(...ratio);
  return integral === null ? null : integral / 2;
}

/**
 * The noise gain of a z result: the mean of |H|^2 to half the sample rate, the
 * sum of its squared impulse response, so white noise of variance v at
 * the input has v times it at the output. Null for one that is not stable.
 */
export function noiseGain(value) {
  const ratio = denseRatio(value, 'z');
  if (!ratio) return null;
  // On z = (1 + w)/(1 - w), dz/z is 2 dw/(1 - w^2): an integral over jw.
  const times = (p, [c, d]) => Array.from({ length: p.length + 1 }, (_, k) => c * (p[k] || 0) + d * (p[k - 1] || 0));
  const degree = Math.max(...ratio.map((p) => p.length)) - 1;
  const [num, den] = ratio.map((p) => p.reduce((sum, v, k) => {
    let term = [v];
    for (let i = 0; i < degree; i++) term = times(term, i < k ? [1, 1] : [1, -1]);
    return sum.map((x, i) => x + term[i]);
  }, new Array(degree + 1).fill(0)));
  return squareIntegral(num.map((v) => v * Math.SQRT2), times(den, [1, 1]));
}

function present(value, variable, source, output) {
  const tex = transferTex(value, variable);
  const label = `\\frac{${texName(output.display)}}{${texName(source.name)}}`;
  return {
    input: source.id,
    ...(source.quantizer ? { quantizer: source.id } : {}),
    inputName: source.name,
    value,
    tex,
    label,
    equation: `${label} = ${tex}`,
    ...numericRootsOf(value),
  };
}

/** A signal's name in TeX, as it was written (V_{OUT} keeps its markup). */
function texName(name) {
  return String(name);
}

// ----- frequency response -------------------------------------------------------------

/** A coefficient list (`coefficientList`'s) as dense numbers, low power
 *  first; null when a coefficient is symbolic. */
function denseFrom(list) {
  if (!list || !list.every(({ coefficient }) => isPlainNumber(coefficient))) return null;
  const dense = Array((list[0]?.power ?? 0) + 1).fill(0);
  for (const { power: p, coefficient } of list) dense[p] = Number(coefficient.numerator) / Number(coefficient.denominator);
  return dense;
}

export function denseCoefficients(value, variable) {
  return denseFrom(coefficientList(value, variable));
}

/**
 * The magnitude (dB) and phase (degrees) of a numeric transfer function:
 * in s over ω in the coefficients' own units, around its corners (bode.js),
 * or -- `sAxis: 'normalized'`, s taken in units of 1/Ts -- over f/fs like a
 * z result, s = j 2 pi f, or -- 'hertz' -- over f = ω/2π (Hz for ω in rad/s)
 * across the same range as ω; in z over normalized frequency f/fs from 10^-4 to
 * 1/2, z = e^{j 2 pi f}. Null when a coefficient is symbolic. `steps`: in z,
 * its steps a period of the axis's f_s (an SC circuit's input sampled each
 * slot: w, S a period): the curve then runs to S/2. `past`: a continuous
 * input's curve through a sampler runs past f_s/2, to PAST_F.
 */
export function responseCurve(value, variable, { pointsPerDecade = POINTS_PER_DECADE, sAxis = 'omega', at: extra = [], steps = 1, past = false } = {}) {
  if (!value) return null;
  if (sAxis === 'hertz' && variable === 's') {
    const curve = responseCurve(value, variable, { pointsPerDecade, at: extra.map((f) => 2 * Math.PI * f) });
    return curve && { ...curve, axis: 'hz', points: curve.points.map((point) => ({ ...point, f: point.f / (2 * Math.PI) })) };
  }
  // `at`: frequencies on the curve's own axis to land on exactly (a band's
  // edges and center), where a grid can step past a peak or a notch.
  if (value.kind === 'mixed') return withPointsAt(mixedCurve(value, { pointsPerDecade, highest: past ? PAST_F : 0.5 }), extra, (f) => mixedAt(value, f));
  if (variable === 's' && hasDelays(value)) {
    const normalized = sAxis === 'normalized';
    return withPointsAt(delayedCurve(value, { pointsPerDecade, sAxis }), extra, (f) => sAt(value, normalized ? 2 * Math.PI * f : f));
  }
  const num = denseCoefficients(value.numerator, variable);
  const den = denseCoefficients(value.denominator, variable);
  if (!num || !den) return null;
  const ratioAt = (point) => cdiv(polyAt(num, point), polyAt(den, point));
  if (variable === 's' && sAxis !== 'normalized') {
    const sketch = bodeSketch(num, den, { pointsPerDecade });
    const curve = { variable, axis: 'relative', points: sketch.points.map(({ w, db, phase }) => ({ f: w, db, phase })) };
    return withPointsAt(curve, extra, (w) => ratioAt(c(0, w)));
  }
  // Over f/fs: z on the unit circle (a step a 1/steps of a period), or s up
  // the imaginary axis.
  const at = (f) => (variable === 's' ? c(0, 2 * Math.PI * f) : cexpi((2 * Math.PI * f) / steps));
  const highest = variable === 's' ? 0.5 : steps / 2;
  const points = responsePoints(logFrequencies(Math.log10(LOWEST_NORMALIZED_F), Math.log10(highest), pointsPerDecade), (f) => ratioAt(at(f)));
  return withPointsAt({ variable, axis: 'normalized', points }, extra, (f) => ratioAt(at(f)));
}

/**
 * A curve with points added at `fs` (within its range, not already on it),
 * each from `hAt(f)` (complex, or null to skip), its phase unwrapped to
 * the point before it.
 */
function withPointsAt(curve, fs, hAt) {
  if (!curve || !fs?.length || curve.points.length < 2) return curve;
  const first = curve.points[0].f;
  const last = curve.points[curve.points.length - 1].f;
  const added = [...new Set(fs)].filter((f) => f >= first && f <= last).sort((a, b) => a - b);
  // One merge, in order: each new point's phase unwrapped against the point before it.
  const points = [];
  let k = 0;
  for (const point of curve.points) {
    while (k < added.length && added[k] < point.f) {
      const f = added[k++];
      const before = points[points.length - 1];
      if ((before && sameFrequency(before.f, f)) || sameFrequency(point.f, f)) continue;
      const landed = responsePoint(f, hAt(f), before ? before.phase : point.phase);
      if (landed) points.push(landed);
    }
    while (k < added.length && sameFrequency(added[k], point.f)) k++;
    points.push(point);
  }
  return { ...curve, points };
}

/** The numeric delays of a result (its symbols' values all given). */
function numericDelays(value) {
  const names = new Set();
  expressionSymbols(value.numerator, 's', names);
  expressionSymbols(value.denominator, 's', names);
  const delays = [];
  for (const name of names) {
    if (!isDelayName(name)) return null;
    try { delays.push(evaluateExpression(DELAYS.get(name), {})); } catch { return null; }
  }
  return delays;
}

/**
 * The response of a result with delays, evaluated directly at s = j w: on
 * ω, from a decade under its slowest corner or longest delay to two over
 * its fastest (a delay T notches at multiples of 2 pi/T); on f/fs, delays
 * counted in sample periods. Null when a symbol has no value.
 */
function delayedCurve(value, { pointsPerDecade, sAxis }) {
  const delays = numericDelays(value);
  if (!delays || !delays.length || delays.some((t) => !Number.isFinite(t))) return null;
  const normalized = sAxis === 'normalized';
  let low = Math.log10(LOWEST_NORMALIZED_F);
  let high = Math.log10(0.5);
  if (!normalized) {
    const spans = delays.map(Math.abs).filter((t) => t > 0);
    const tmin = spans.length ? Math.min(...spans) : 1;
    const tmax = spans.length ? Math.max(...spans) : 1;
    low = Math.log10(0.1 / tmax);
    high = Math.log10(100 / tmin);
    // Corners of the delay-free part (the delays set to 1) widen the range.
    const replacements = new Map([...expressionSymbols(value.numerator, 's'), ...expressionSymbols(value.denominator, 's')].filter(isDelayName).map((name) => [name, ONE]));
    try {
      const bare = substituteRational(value, replacements);
      const num = denseCoefficients(bare.numerator, 's');
      const den = denseCoefficients(bare.denominator, 's');
      if (num?.length && den) {
        const sketch = bodeSketch(num, den, { pointsPerDecade: 4 }).points.map((p) => p.w);
        if (sketch.length) {
          low = Math.min(low, Math.log10(Math.min(...sketch)));
          high = Math.max(high, Math.log10(Math.max(...sketch)));
        }
      }
    } catch { /* the delays' range alone */ }
    low = Math.floor(low);
    high = Math.ceil(high);
  }
  // Delays ripple: a finer grid than a rational's.
  const grid = logFrequencies(low, high, Math.max(pointsPerDecade, RIPPLE_POINTS_PER_DECADE));
  const points = responsePoints(grid, (f) => sAt(value, normalized ? 2 * Math.PI * f : f));
  return points && { variable: 's', axis: normalized ? 'normalized' : 'relative', points };
}

/** A rational in s with delays at s = j w; null when a symbol has no number. */
const sAt = (value, w) => rationalAt(value, c(0, w), 's', w);

/** A rational's value at a complex point (z, or s), its delays e^{-j w T}
 *  taken at the angular frequency `w`. */
function rationalAt(value, point, variable, w) {
  const top = complexAtPoint(value.numerator, point, variable, w);
  const bottom = top && complexAtPoint(value.denominator, point, variable, w);
  return top && bottom ? cdiv(top, bottom) : null;
}

/** An expression's complex value with `variable` at `point`, its delays at
 *  e^{-j w T}; null when another symbol is left. */
function complexAtPoint(value, point, variable, w) {
  switch (value?.kind) {
    case 'number': return c(Number(value.numerator) / Number(value.denominator));
    case 'symbol': {
      if (value.name === variable) return point;
      const delay = DELAYS.get(value.name);
      if (!delay || variable !== 's') return null;
      return cexpi(-w * evaluateExpression(delay, {}));
    }
    case 'add': {
      let sum = c(0);
      for (const term of value.terms) {
        const v = complexAtPoint(term, point, variable, w);
        if (!v) return null;
        sum = cadd(sum, v);
      }
      return sum;
    }
    case 'multiply': {
      let product = c(1);
      for (const factor of value.factors) {
        const v = complexAtPoint(factor, point, variable, w);
        if (!v) return null;
        product = cmul(product, v);
      }
      return product;
    }
    case 'power': {
      const base = complexAtPoint(value.base, point, variable, w);
      return base && cpow(base, value.exponent);
    }
    default: return null;
  }
}

/** A mixed result's value at f/fs `f` -- each term's z part at z = e^{j 2 pi f}
 *  times its s part at s = j 2 pi f / T -- or null where a part has no number. */
function mixedAt(value, f) {
  const theta = 2 * Math.PI * f;
  const w = theta / value.period;
  let h = c(0);
  for (const term of value.terms) {
    const zPart = rationalAt(term.z, cexpi(theta), 'z', 0);
    const sPart = rationalAt(term.s, c(0, w), 's', w);
    if (!zPart || !sPart) return null;
    h = cadd(h, cmul(zPart, sPart));
  }
  return h;
}

/** A continuous input's response through a sampled loop, over f/fs. */
function mixedCurve(value, { pointsPerDecade, highest = 0.5 }) {
  const low = Math.log10(LOWEST_NORMALIZED_F);
  const perDecade = Math.max(pointsPerDecade, RIPPLE_POINTS_PER_DECADE);
  const grid = logFrequencies(low, Math.log10(highest), perDecade);
  if (grid.at(-1) < highest) grid.push(highest);
  const points = responsePoints(grid, (f) => mixedAt(value, f));
  return points && { variable: 'z', axis: 'normalized', points };
}

/** How far past the sample rate a continuous input's curve can run, f/fs. */
const PAST_F = 4;
/** The multiples of the sample rate that the alias rejection reads. */
const ALIAS_IMAGES = 3;

/**
 * How well a sampled loop rejects what aliases into the band: the smallest
 * ratio, over the band and the first multiples k of the sample rate, of the
 * response at f to the one at k fs - f and k fs + f, which land on f.
 * `{ db, image }` (`image` the k of the worst), or null without a band or
 * for a result with no continuous path (its response repeats, or is zero).
 */
export function aliasRejection(value, band) {
  if (value?.kind !== 'mixed' || !value.terms.length) return null;
  const edges = bandEdges(band);
  const inBand = [...edges, ...bandGrid(band)].filter((f) => f > 0 && f < 0.5);
  let worst = null;
  for (const f of inBand) {
    const wanted = mixedAt(value, f);
    if (!wanted) return null;
    for (let image = 1; image <= ALIAS_IMAGES; image++) {
      for (const g of [image - f, image + f]) {
        const alias = mixedAt(value, g);
        if (!alias) return null;
        const db = powerDb((wanted.re ** 2 + wanted.im ** 2) / (alias.re ** 2 + alias.im ** 2));
        if (!worst || db < worst.db) worst = { db, image };
      }
    }
  }
  return worst;
}

// ----- plots of several responses -----------------------------------------------------

/** Trace colors: distinct hues that read on light and dark paper alike. */
// Plot traces take the drawing's highlight palette (style.js), in an order
// that keeps neighbors apart, so a trace and the net it follows can share
// a color; gray marks what is behind or before them.
export const TRACE_COLORS = Object.freeze(['cobalt', 'red', 'emerald', 'orange', 'purple', 'teal', 'pink', 'brown'].map((token) => COLOR_PALETTE[token]));
export const MUTED_TRACE_COLOR = COLOR_PALETTE.gray;

/** The axis that `traces` share: f/fs with a z trace or when asked, else hertz or ω. */
function plotAxis(traces, sAxis = 'omega') {
  return traces.some((trace) => trace.variable === 'z') || sAxis === 'normalized' ? 'normalized' : sAxis === 'hertz' ? 'hertz' : 'omega';
}

/** A signal as the editor names it: its net's name, or an unnamed net's id
 *  with the pin driving it (`N1 (K1.out)`). */
function signalLabel(circuit, signal) {
  const pin = driverPin(signal);
  return netName(circuit, signal) || `${signal.display}${pin ? ` (${pin})` : ''}`;
}

/**
 * The signals that can be the output, the likeliest first: with a sampler,
 * sampled signals before continuous ones; then an output port's signal,
 * any other port's, a quantizer's output, and the rest by name. Each is
 * `{ key, name, label, sampled }`.
 */
export function outputChoices(circuit) {
  const graph = signalFlowGraph(circuit);
  const { signals } = graph;
  const sampler = [...circuit.components.values()].some((c) => c.type === 'sampler');
  const found = sampler ? signalDomains({ circuit, signals }) : null;
  const domain = found?.ok ? found.domain : null;
  const touches = (signal, test) => signal.netIds.some((id) => circuit.nets.get(id)?.terminals.some((t) => test(circuit.components.get(t.comp))));
  const tier = (signal) => (touches(signal, (c) => c?.type === 'output') ? 0
    : touches(signal, (c) => c && PASSIVE_TYPES.has(c.type) && c.type !== 'solder') ? 1
      : circuit.components.get(signal.driver?.comp)?.type === 'quantizer' ? 2 : 3);
  return [...signals.values()].filter((signal) => signal.driver)
    .map((signal) => ({ key: signal.key, name: signal.display, label: signalLabel(circuit, signal), sampled: domain?.get(signal.key) === 'z', tier: tier(signal) }))
    .sort((a, b) => (domain ? Number(b.sampled) - Number(a.sampled) : 0) || a.tier - b.tier || compareNames(a.name, b.name))
    .map(({ tier, ...choice }) => choice);
}

/** A band's edges and its center, f/fs: where a response is sampled exactly. */
function bandFrequencies(band) {
  const f0 = Number(band?.f0) || 0;
  return [...bandEdges(band), ...(f0 > 0 && bandEdges(band).length ? [f0] : [])];
}

/** Frequencies (f/fs) across the signal band, to sample a response in it
 *  densely: evenly across a bandpass's band, on a log axis up a lowpass's. */
export function bandGrid(band, count = 96) {
  const edges = bandEdges(band);
  if (edges.length === 2) return Array.from({ length: count }, (_, i) => edges[0] + ((edges[1] - edges[0]) * (i + 0.5)) / count);
  if (edges.length === 1) return logBinCenters(edges[0] / 100, edges[0], count);
  return [];
}

/**
 * The signal band's edges in f/fs: `bw` from DC when `f0` is 0 (one line at
 * bw), else `f0 +- bw/2` (two). Empty when no bandwidth is set.
 */
export function bandEdges(band) {
  const f0 = Number(band?.f0) || 0;
  const bw = Number(band?.bw);
  if (!(bw > 0)) return [];
  return f0 > 0 ? [f0 - bw / 2, f0 + bw / 2].filter((f) => f > 0) : [bw];
}

/**
 * The peak SQNR (dB) of a quantizer of `levels` levels whose error reaches
 * the output through `ntf` (a number-valued rational in z), over the signal
 * band: a full-scale sine (amplitude N - 1, Schreier's levels) against the
 * error taken as white, of variance Delta^2/12 = 1/3 (levels 2 apart)
 * spread over f/fs in (-1/2, 1/2), shaped by |NTF(e^{j 2 pi f})|^2 in band.
 * Null without a band or a number-valued z result.
 */
export function bandSqnr(ntf, levels, band) {
  const edges = bandEdges(band);
  if (!edges.length || !ntf || ntf.kind === 'mixed' || ntf.variable !== 'z') return null;
  const [f1, f2] = edges.length === 2 ? edges : [0, edges[0]];
  if (!(f2 > f1) || f2 > 0.5) return null;
  // Simpson's rule over the band.
  const steps = 4096;
  const h = (f2 - f1) / steps;
  let sum = 0;
  for (let i = 0; i <= steps; i++) {
    const theta = 2 * Math.PI * (f1 + i * h);
    const v = rationalAt(ntf, cexpi(theta), 'z', 0);
    if (!v) return null;
    const power = v.re ** 2 + v.im ** 2;
    sum += power * (i === 0 || i === steps ? 1 : i % 2 ? 4 : 2);
  }
  const inBand = (sum * h) / 3;
  const noise = 2 * (1 / 3) * inBand;
  const signal = (levels - 1) ** 2 / 2;
  return noise > 0 ? powerDb(signal / noise) : Infinity;
}

/** What holding each number for a period does to it: 20 log|sinc f|. */
const holdDb = (f) => powerDb((Math.sin(Math.PI * f) / (Math.PI * f)) ** 2);

/** Levels in dB added as powers. */
const powerSumDb = (db, others) => powerDb(others.reduce((sum, level) => sum + 10 ** (level / 10), 10 ** (db / 10)));

/** A curve's dB at `f`, between its points in log frequency. */
function curveDbAt(points, f) {
  const hi = points.findIndex((point) => point.f >= f);
  if (hi < 0) return points.at(-1).db;
  if (hi === 0 || points[hi].f === f) return points[hi].db;
  const [a, b] = [points[hi - 1], points[hi]];
  return a.db + ((b.db - a.db) * Math.log(f / a.f)) / Math.log(b.f / a.f);
}

/**
 * What a downsampled output's response plot marks: its own Nyquist, f/fs
 * 1/(2M), labeled, and the edges of the first band that folds onto the
 * signal band (its image about 1/M), as the band's own lines are. `decimations` are the curves' (one M, when
 * all share it); `edges` the band's (bandEdges). On f/fs only.
 */
function rateMarkers(decimations, edges) {
  const q = decimations[0];
  if (!(q > 1) || decimations.some((d) => d !== q)) return [];
  const markers = [{ f: 0.5 / q, label: `fₛ/${2 * q}` }];
  const [low, high] = edges.length === 2 ? [1 / q - edges[1], 1 / q - edges[0]] : edges.length === 1 ? [1 / q - edges[0], 1 / q + edges[0]] : [];
  if (low > 0 && high <= 0.5 && high > low) markers.push({ f: low, label: '' }, { f: high, label: '' });
  return markers;
}

/** A noise curve's points folded at decimation `q`: each f the power sum
 *  of the q frequencies (of the ticks) that land on it, over q. `dbAt(f,
 *  db)` adds the curve's offset and the noise added to it. */
function foldedPoints(trace, points, q, dbAt) {
  return points.map(({ f }) => {
    let sum = 0;
    for (let k = 0; k < q; k++) {
      let g = (f + k / q) % 1;
      if (g > 0.5) g = 1 - g;
      const h = responseAt(trace.value, trace.variable, g);
      if (!h) continue;
      const db = dbAt(g, powerDb(h.re * h.re + h.im * h.im));
      if (Number.isFinite(db)) sum += 10 ** (db / 10);
    }
    return { f, db: powerDb(sum / q) };
  });
}

/**
 * A plot of several magnitude responses on one pair of axes, as a plot
 * annotation keeps it (model.js normalizePlot): `traces` are
 * `{ label (TeX), color, value (exact rational), variable? }` (`variable`
 * the default). On f/fs (`sAxis: 'normalized'`, or any z trace) s and z
 * results share the axis; on ω only s results plot. The frequency range
 * covers each trace. Null when none can be plotted.
 * `quantity` 'phase' plots each trace's phase (degrees) in place of its
 * magnitude (dB), on the same frequency axis. `dbfs`, with a simulated
 * spectrum: `{ offset(trace) }`, each trace's |H| moved into the spectrum's
 * dBFS (a noise level, or a tone's level). `detail`, a [low, high] frequency
 * range on the plot's axis (a zoomed view), samples each curve densely there
 * too. `past` runs a continuous input's curve to PAST_F.
 */
export function responsePlot(traces, variable, { sAxis = 'omega', band = null, quantity = 'magnitude', background = [], dbfs = null, detail = null, past = false } = {}) {
  const withVariable = traces.map((trace) => ({ ...trace, variable: trace.variable || variable }));
  const axis = plotAxis(withVariable, sAxis);
  // Each curve lands exactly on the band's edges and center, and is sampled
  // densely across the band (on its own axis): a bandpass's in-band ripple
  // shows however narrow the band is.
  const detailed = detail && detail[0] > 0 && detail[1] > detail[0] ? logBinCenters(detail[0], detail[1], 240) : [];
  // Past the sample rate, the frequencies that alias into the band too.
  const beyond = past && withVariable.some((trace) => trace.value?.kind === 'mixed');
  const images = beyond ? [1, 2, 3].flatMap((k) => bandGrid(band).flatMap((f) => [k - f, k + f])) : [];
  const bandPoints = (variable) => [...bandFrequencies(band), ...bandGrid(band), ...images].map((f) => (variable === 's' && axis === 'omega' ? 2 * Math.PI * f : f)).concat(detailed);
  const curves = withVariable
    .map((trace) => ({ trace, curve: responseCurve(trace.value, trace.variable, { sAxis: axis, at: bandPoints(trace.variable), steps: trace.steps || 1, past: beyond }) }))
    .filter(({ curve }) => curve && curve.points.length > 1);
  // A simulated spectrum plots alone too, on f/fs, its curves all off.
  const alone = !curves.length && quantity !== 'phase' && background.some((trace) => trace.points?.length) ? background : [];
  if (!curves.length && !alone.length) return null;
  const all = curves.length ? curves.flatMap(({ curve }) => curve.points.map((point) => point.f)) : alone.flatMap((trace) => trace.points.map((point) => point.f)).filter((f) => f > 0 && f <= 0.5);
  const curveAxis = curves.length ? curves[0].curve.axis : 'normalized';
  const low = Math.floor(Math.log10(Math.min(...all)) + 1e-9);
  // A sampled system's frequencies end at f_s/2, where its curves do (at
  // S/2 for one stepping S times a period).
  const high = curveAxis === 'normalized' ? Math.log10(Math.max(beyond ? PAST_F : 0.5, ...withVariable.map((trace) => (trace.steps || 1) / 2))) : Math.ceil(Math.log10(Math.max(...all)) - 1e-9);
  // The band's edges on this axis: f/fs as they are, or omega = 2 pi f with
  // s in units of 1/Ts.
  const edges = bandEdges(band).map((f) => (curveAxis === 'relative' ? 2 * Math.PI * f : f));
  const markers = curveAxis === 'normalized' ? rateMarkers(curves.map(({ trace }) => trace.decimation || 1), bandEdges(band)) : [];
  if (beyond) markers.push({ f: 1, label: 'fₛ' });
  return {
    kind: 'response',
    axis: curveAxis,
    range: { low, high: Math.max(high, low + 1) },
    ...(edges.length ? { band: edges } : {}),
    ...(markers.length ? { markers } : {}),
    ...(quantity === 'phase' ? { quantity: 'phase' } : {}),
    ...(dbfs && quantity !== 'phase' && curveAxis === 'normalized' ? { units: 'dBFS' } : {}),
    traces: [
      // Behind the curves: a simulated output's spectrum, on f/fs.
      ...(quantity !== 'phase' && curveAxis === 'normalized' ? background : []).map((trace) => ({ ...trace, background: true, points: trace.points.filter((p) => p.f <= 0.5) })),
      ...curves.map(({ trace, curve }) => {
        const inDbfs = dbfs && quantity !== 'phase' && curveAxis === 'normalized';
        const offset = inDbfs ? dbfs.offset(trace) : 0;
        // Noise of other sources. It adds to this one's as powers.
        const added = inDbfs ? (trace.addedNoise || []).flatMap(({ value, offset: level, held }) => {
          const other = responseCurve(value, trace.variable, { sAxis: axis, at: bandPoints(trace.variable) });
          return other?.points.length ? [{ points: held ? other.points.map((p) => ({ ...p, db: p.db + holdDb(p.f) })) : other.points, level }] : [];
        }) : [];
        const dbAt = (f, db) => (added.length ? powerSumDb(db + offset, added.map(({ points, level }) => curveDbAt(points, f) + level)) : db + offset);
        // A downsampled output's noise over its spectrum: what it has at
        // each frequency folding onto f, (1/M) times the sum of the M.
        const fold = inDbfs && trace.noise && trace.decimation > 1 ? trace.decimation : 1;
        const points = fold > 1
          ? foldedPoints(trace, curve.points.filter(({ f }) => f <= 0.5 / fold), fold, dbAt)
          : curve.points.map(({ f, db, phase }) => ({ f, db: quantity === 'phase' ? phase : dbAt(f, db) }));
        return {
          label: trace.label,
          color: trace.color,
          ...(trace.start ? { start: true } : {}),
          ...(trace.held?.key ? { hold: trace.held.key } : {}),
          points,
        };
      }),
    ],
  };
}

// ----- coefficients given values ------------------------------------------------------

/** The symbols a result depends on, besides its variable (`a_1`, `k`);
 *  a delay e^{-sT} contributes the symbols of its T. */
export function resultSymbols(value, variable) {
  if (value?.kind === 'sampled') return value.symbols;
  const found = new Set();
  expressionSymbols(value.numerator, variable, found);
  expressionSymbols(value.denominator, variable, found);
  const out = new Set();
  for (const name of found) {
    if (isDelayName(name)) expressionSymbols(DELAYS.get(name), variable, out);
    else out.add(name);
  }
  return [...out].sort(compareNames);
}

/**
 * The coefficients that set how much dither reaches the loop: those of the
 * gains a dither source's signal passes through (gain after gain) before
 * it meets anything else. They appear in no transfer function when the
 * dither is a zero source, yet they shape each simulation.
 */
export function ditherSymbols(circuit) {
  const { signals } = signalFlowGraph(circuit);
  const out = new Set();
  const list = [...signals.values()];
  let frontier = list.filter((signal) => signal.driver?.source && ['dither', 'tone'].includes(circuit.components.get(signal.driver.comp)?.type));
  const seen = new Set();
  while (frontier.length) {
    const next = [];
    for (const signal of frontier) {
      if (seen.has(signal.key)) continue;
      seen.add(signal.key);
      for (const reader of signal.readers) {
        const part = circuit.components.get(reader.comp);
        if (part?.type !== 'gain') continue;
        try { expressionSymbols(coefficientValue(parseGain(part.value)), 's', out); } catch { /* not a coefficient */ }
        next.push(...list.filter((s) => s.driver && !s.driver.source && s.driver.comp === part.refdes));
      }
    }
    frontier = next;
  }
  return [...out].sort(compareNames);
}

/** Each coefficient a diagram's parts name: its blocks' (a delay's T
 *  included), its gains', its samplers' periods, its dither and tone sources',
 *  and the simulations' limits' (circuit-limits.js). */
export function diagramSymbols(circuit) {
  const out = new Set();
  for (const component of circuit.components.values()) {
    try {
      if (Object.hasOwn(TRANSFER_FUNCTION_TYPES, component.type)) {
        for (const name of resultSymbols(blockTransferFunction(component), TRANSFER_FUNCTION_TYPES[component.type])) out.add(name);
      } else if (component.type === 'gain' || component.type === 'sampler' || component.type === 'constant') {
        expressionSymbols(coefficientValue(parseGain(component.value || 'T')), 's', out);
      } else if (component.type === 'dither' || component.type === 'tone') {
        for (const name of sourceNames(component)) expressionSymbols(coefficientValue(name), 's', out);
      }
    } catch { /* a part that does not read names nothing */ }
  }
  for (const name of limitSymbols(circuit)) out.add(name);
  return [...out].sort(compareNames);
}

/** A result with its symbols given numbers (`{ a_1: 0.5 }`), still exact;
 *  a delay e^{-sT} becomes the delay of T's number. */
export function withCoefficients(value, values) {
  if (value?.kind === 'sampled') return value.at(values || {});
  const replacements = new Map();
  for (const [name, number] of Object.entries(values || {})) {
    if (Number.isFinite(number)) replacements.set(name, exactFloat(number));
  }
  if (!replacements.size) return value;
  const found = new Set();
  expressionSymbols(value.numerator, value.variable, found);
  expressionSymbols(value.denominator, value.variable, found);
  for (const name of found) {
    if (!isDelayName(name)) continue;
    const delay = DELAYS.get(name);
    const given = substitute(delay, replacements);
    // No delay at all is e^0 = 1.
    if (given.kind === 'number' && given.numerator === 0n) replacements.set(name, ONE);
    else if (keyOf(given) !== keyOf(delay)) replacements.set(name, delaySymbol(given));
  }
  // A factor at z (or s) = 0, 1, -1 -- a structural one, as a loop's z - 1
  // -- divides out exactly and immediately; the full cancellation then finds
  // any other at its modular screen's cost.
  return cancelCommonPolynomialFactor(divideCommonSmallRoots(substituteRational(value, replacements)), { variable: value.variable });
}

/**
 * Coefficient links (`{ b_1: 'c_1', ... }`, coefficient-links.js) as exact
 * expressions to substitute, each through its chain: what a search that
 * keeps them holds true for each candidate, so a factor they make common
 * cancels one time, in symbols. A link that does not read is left out.
 */
function linkReplacements(links = {}) {
  const parsed = new Map();
  for (const [name, text] of Object.entries(links || {})) {
    try { parsed.set(name, parseCoefficientLink(text).ast); } catch { /* left out */ }
  }
  const out = new Map();
  const build = (node, seen) => {
    switch (node.t) {
      case 'num': return coefficientValue(String(node.v));
      case 'sym': return parsed.has(node.name) && !seen.has(node.name) ? resolve(node.name, seen) : symbol(node.name);
      case 'add': return add(...node.terms.map(({ sign, node: term }) => (sign < 0 ? negate(build(term, seen)) : build(term, seen))));
      case 'mul': return multiply(...node.factors.map((factor) => build(factor, seen)));
      case 'div': return multiply(build(node.num, seen), power(build(node.den, seen), -1));
      case 'pow': return power(build(node.base, seen), node.n);
      default: throw new Error('not a link');
    }
  };
  const resolve = (name, seen = new Set()) => {
    if (out.has(name)) return out.get(name);
    const value = build(parsed.get(name), new Set(seen).add(name));
    out.set(name, value);
    return value;
  };
  for (const name of parsed.keys()) {
    try { resolve(name); } catch { out.delete(name); }
  }
  return out;
}

/**
 * A rational made one time for a search that tries many values of its
 * coefficients (the optimizer): `at(values)` gives its numerator and
 * denominator as dense numbers, low power first -- each coefficient a
 * float sum of its terms, the values rounded as withCoefficients rounds
 * them -- with what withCoefficients can cancel already gone: the
 * factors at 0, 1, -1 common to both sides for each value. They are divided out
 * here exactly. Null where that is not all (checked against the exact
 * cancellation at sample values), and for a value with delays or of mixed
 * s and z: the caller then takes withCoefficients.
 */
export function numericTransferFunction(value, sample, links = null) {
  if (value?.kind === 'sampled') return value.numeric ? { variable: 'z', at: (values) => value.numeric(values, links) } : null;
  if (value?.kind !== 'rational' || hasDelays(value)) return null;
  const variable = value.variable;
  // The links in, and what they make common canceled, one time.
  const replacements = linkReplacements(links);
  // Short: a factor left in shows at the check below, which then refuses.
  const linked = replacements.size ? cancelCommonPolynomialFactor(substituteRational(value, replacements), { variable, maxWork: 20_000 }) : value;
  const reduced = divideCommonSmallRoots(linked);
  const top = denseExpressions(reduced.numerator, variable);
  const bottom = denseExpressions(reduced.denominator, variable);
  if (!top || !bottom) return null;
  const rounded = (values) => Object.fromEntries(Object.entries(values || {}).filter(([, v]) => Number.isFinite(v)).map(([k, v]) => [k, Number(v.toPrecision(12))]));
  const evaluate = (list, values) => {
    try { return list.map((coefficient) => evaluateExpression(coefficient, values)); } catch { return null; }
  };
  const at = (values) => {
    const given = rounded(values);
    let num = evaluate(top, given);
    let den = evaluate(bottom, given);
    if (!num || !den) return null;
    // Zero at these values (a MASH stage's cancellation): 0 / 1, as the exact
    // result is, with no poles to test.
    if (num.every((v) => v === 0)) return { num: [0], den: [1], variable };
    // A factor at the origin these values give both sides (a coefficient at 0).
    while (num.length > 1 && den.length > 1 && num[0] === 0 && den[0] === 0) { num = num.slice(1); den = den.slice(1); }
    return { num: trimPolynomial(num, { relative: false }), den: trimPolynomial(den, { relative: false }), variable };
  };
  // Nothing else in common: the exact cancellation at sample values leaves the same degrees.
  // Two samples, the second moved off the first, both keeping the links.
  const moved = Object.fromEntries(Object.keys(sample || {}).map((k, i) => [k, (sample[k] || 1) * (1 + 0.013 * (i + 1))]));
  for (const values of [sample, links ? resolveCoefficients(moved, links) : moved]) {
    const exact = withCoefficients(value, values);
    const fast = at(values);
    const degree = (expr) => (denseCoefficients(expr, variable)?.length ?? -1) - 1;
    if (!fast) return null;
    const zero = (expr) => expr?.kind === 'number' && expr.numerator === 0n;
    if (zero(exact.numerator) ? fast.num.some((v) => v !== 0) : degree(exact.numerator) !== fast.num.length - 1 || degree(exact.denominator) !== fast.den.length - 1) return null;
  }
  return { variable, at };
}

/** The value of numbers `num` / `den` (numericTransferFunction's) at f/fs
 *  `f`: z = e^{j 2 pi f}, or s = j 2 pi f. */
export function numericResponseAt(numbers, f) {
  const theta = 2 * Math.PI * f;
  // A continuous input through a sampled loop: each term's z part at
  // z = e^{j 2 pi f} times its s part at s = j 2 pi f / T.
  if (numbers.mixed) return numbers.terms.reduce((sum, { z, s }) => cadd(sum, cmul(ratioAt(z, cexpi(theta)), ratioAt(s, c(0, theta / numbers.period)))), c(0));
  return ratioAt(numbers, numbers.variable === 'z' ? cexpi(theta) : c(0, theta));
}

const ratioAt = ({ num, den }, point) => cdiv(polyAt(num, point), polyAt(den, point));

/** The zeros and poles of a result, numeric after its symbols have values;
 *  null with a delay, which has infinitely many. */
export function numericRootsOf(value) {
  if (!value || value.kind === 'mixed') return { zeros: null, poles: null, delayed: false };
  const variable = value.variable;
  if (hasDelays(value)) return { zeros: null, poles: null, delayed: true };
  return {
    delayed: false,
    zeros: variable === 'z' ? zerosInZ(coefficientList(value.numerator, variable)) : numericRoots(coefficientList(value.numerator, variable)),
    poles: numericRoots(coefficientList(value.denominator, variable)),
  };
}

/** The coefficients that set a diagram's timing rather than its gains: its
 *  samplers' periods and the T of each delay e^{-sT} (an optimizer keeps
 *  them as they are). */
export function timingSymbols(circuit) {
  const out = new Set();
  for (const component of circuit.components.values()) {
    try {
      if (component.type === 'sampler') expressionSymbols(coefficientValue(parseGain(component.value || 'T')), 's', out);
      else if (TRANSFER_FUNCTION_TYPES[component.type] === 's') {
        const value = blockTransferFunction(component);
        const found = new Set();
        expressionSymbols(value.numerator, 's', found);
        expressionSymbols(value.denominator, 's', found);
        for (const name of found) if (isDelayName(name)) expressionSymbols(DELAYS.get(name), 's', out);
      }
    } catch { /* a part that does not read names nothing */ }
  }
  return [...out].sort(compareNames);
}

/**
 * A number-valued result's value at f/fs, as { re, im }: z = e^{j 2 pi f}, s =
 * j 2 pi f (s in units of 1/Ts, its delays included), or a continuous input
 * through a sampled loop (its z part times its s part, s = j 2 pi f / T).
 * Null when a symbol has no number.
 */
export function responseAt(value, variable, f) {
  const theta = 2 * Math.PI * f;
  if (!value) return null;
  if (value.kind === 'mixed') return mixedAt(value, f);
  return variable === 'z' ? rationalAt(value, cexpi(theta), 'z', 0) : rationalAt(value, c(0, theta), 's', theta);
}

