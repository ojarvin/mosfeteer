import { firstDefined } from './shared.js';
import { analyzedCircuit } from '../model.js';
import { AC_GROUND, resolveAnalysisContext } from './context.js';
import { convertCircuitToPrimitives } from './devices.js';
import { coupledSubgraph, splitAtNode } from './graph.js';
import { buildMNA, numberOps, validateMnaOps } from './mna.js';
import {
  add as addExpression,
  keyOf,
  multiply as multiplyExpression,
  negate as negateExpression,
  power as powerExpression,
  rationalFunction,
} from './rational.js';
import { applyMillerApproximation } from './miller.js';
import { provenParallel } from './present.js';
import { reduceNetwork } from './reduce.js';
import { solveMNA } from './solve.js';
import { createRationalOps } from './algebra-ops.js';
import { compactRational } from './compact.js';
import { solveByTopology } from './topological-solve.js';
import { buildNoiseSources, noiseRequest } from './noise.js';

const INPUT_SOURCE = '@analysis-input';
const OUTPUT_SOURCE = '@analysis-output';
const NOISE_SOURCE = '@analysis-noise:';

function lookupValue(values, key) {
  if (!values || key == null) return undefined;
  if (typeof values.get === 'function') return values.get(key);
  return typeof values === 'object' && Object.hasOwn(values, key) ? values[key] : undefined;
}

function scalar(value, ops) {
  if (value === 0) return ops.zero;
  if (value === 1) return ops.one;
  return value;
}

export function resolveValue(value, primitive, options, ops) {
  const resolver = Object.hasOwn(options, 'valueOf') ? options.valueOf : options.resolveValue;
  if (typeof resolver === 'function') {
    return scalar(resolver(value, primitive), ops);
  }
  const values = options.values || options.parameters || options.params;
  const key = primitive.parameter || value;
  const resolved = lookupValue(values, key);
  return scalar(resolved === undefined ? value : resolved, ops);
}

function primitiveTerminals(primitive) {
  const terminals = primitive.terminals || {};
  const control = primitive.control || {};
  return {
    a: terminals.a,
    b: terminals.b,
    controlPlus: control.a,
    controlMinus: control.b,
  };
}

function expressionFactors(value) {
  if (value?.kind === 'multiply') return value.factors.flatMap(expressionFactors);
  if (value?.kind === 'power' && value.exponent !== 0) return [[value.base, value.exponent]];
  return [[value, 1]];
}

function commonMonomialFactors(value) {
  const terms = value?.kind === 'add' ? value.terms : [value];
  if (!terms.length) return new Map();
  let common = null;
  for (const term of terms) {
    const factors = new Map();
    for (const [base, exponent] of expressionFactors(term)) {
      if (base?.kind === 'number') continue;
      const key = keyOf(base);
      factors.set(key, { base, exponent: (factors.get(key)?.exponent || 0) + exponent });
    }
    if (common === null) {
      common = factors;
      continue;
    }
    for (const [key, entry] of common) {
      const exponent = factors.get(key)?.exponent || 0;
      if (exponent <= 0) common.delete(key);
      else entry.exponent = Math.min(entry.exponent, exponent);
    }
  }
  return common || new Map();
}

function removeMonomialFactors(value, removed) {
  const terms = value?.kind === 'add' ? value.terms : [value];
  const rebuilt = terms.map((term) => {
    const factors = [];
    for (const [base, exponent] of expressionFactors(term)) {
      const remaining = base?.kind === 'number' ? exponent : exponent - (removed.get(keyOf(base))?.exponent || 0);
      if (remaining) factors.push(base?.kind === 'number' ? base : powerExpression(base, remaining));
    }
    return multiplyExpression(factors);
  });
  return rebuilt.length === 1 ? rebuilt[0] : addExpression(rebuilt);
}

function allNegative(value) {
  const terms = value?.kind === 'add' ? value.terms : [value];
  return terms.length > 0 && terms.every((term) => {
    if (term?.kind === 'number') return term.numerator < 0n;
    return term?.kind === 'multiply' && term.factors[0]?.kind === 'number' && term.factors[0].numerator < 0n;
  });
}

function normalizeSymbolicQuery(value, ops) {
  if (value?.kind !== 'rational' || value.budgetExceeded === true) return value;
  const numeratorFactors = commonMonomialFactors(value.numerator);
  const denominatorFactors = commonMonomialFactors(value.denominator);
  const common = new Map();
  for (const [key, entry] of numeratorFactors) {
    const denominator = denominatorFactors.get(key);
    if (denominator) common.set(key, { base: entry.base, exponent: Math.min(entry.exponent, denominator.exponent) });
  }
  let numerator = common.size ? removeMonomialFactors(value.numerator, common) : value.numerator;
  let denominator = common.size ? removeMonomialFactors(value.denominator, common) : value.denominator;
  const constant = (denominator.kind === 'add' ? denominator.terms : [denominator]).find((term) => term.kind === 'number');
  if (allNegative(denominator) || constant?.numerator < 0n) {
    numerator = negateExpression(numerator);
    denominator = denominator.kind === 'add' ? addExpression(denominator.terms.map(negateExpression)) : negateExpression(denominator);
  }
  if (!common.size && numerator === value.numerator && denominator === value.denominator) return value;
  return rationalFunction(numerator, denominator, { variable: value.variable, budget: ops.budget });
}

function queryDivide(numerator, denominator, ops) {
  if (ops.isZero(denominator)) {
    return typeof ops.symbol === 'function' ? ops.symbol('\\infty') : ops.div(numerator, denominator);
  }
  return normalizeSymbolicQuery(ops.div(numerator, denominator), ops);
}

function budgetFailure(ops, stage) {
  const budget = ops.budget;
  if (!budget?.exceeded) return null;
  return {
    ok: false,
    code: 'operation-budget',
    phase: stage,
    error: `symbolic operation budget exhausted during ${stage}`,
    budget: { used: budget.used, limit: budget.limit },
  };
}

/**
 * Expose canonical descriptors in the flat shape used by legacy report and
 * numeric-oracle boundaries.
 */
function adaptPrimitiveDescriptor(primitive, options = {}) {
  if (!primitive || typeof primitive !== 'object') throw new TypeError('primitive is required');
  const ops = validateMnaOps(options.ops || numberOps());
  const terminals = primitiveTerminals(primitive);
  const value = resolveValue(primitive.value, primitive, options, ops);
  const s = scalar(firstDefined(options.s, options.sValue, options.frequency, ops.one), ops);
  const base = { ...primitive };
  if (!base.component && primitive.metadata?.component) base.component = primitive.metadata.component;
  if (!base.parameter && typeof primitive.value === 'string') base.parameter = primitive.value;
  if (!base.controlExpression && primitive.metadata?.controlExpression) {
    base.controlExpression = primitive.metadata.controlExpression;
  }
  delete base.terminals;
  if (primitive.kind === 'vccs') {
    return {
      ...base,
      kind: 'vccs',
      outPlus: terminals.a,
      outMinus: terminals.b,
      controlPlus: terminals.controlPlus,
      controlMinus: terminals.controlMinus,
      gm: value,
      value,
    };
  }
  if (primitive.kind === 'opamp') {
    return {
      ...base,
      kind: 'opamp',
      outPlus: terminals.a,
      outMinus: terminals.b,
      controlPlus: terminals.controlPlus,
      controlMinus: terminals.controlMinus,
      gain: primitive.metadata?.opampModel === 'ideal' ? Infinity : value,
      value,
    };
  }
  if (primitive.kind === 'voltage-source') {
    return {
      ...base,
      kind: 'voltage-source',
      a: terminals.a,
      b: terminals.b,
      voltage: value,
      value,
    };
  }
  if (primitive.kind === 'current-source') {
    return {
      ...base,
      kind: 'current-source',
      a: terminals.a,
      b: terminals.b,
      current: value,
      value,
    };
  }
  if (primitive.kind === 'inductor') {
    const inductance = value;
    return {
      ...base,
      kind: 'inductor',
      a: terminals.a,
      b: terminals.b,
      inductance,
      impedance: ops.mul(s, inductance),
      value: inductance,
    };
  }
  if (primitive.kind === 'capacitor') {
    const capacitance = value;
    return {
      ...base,
      kind: 'capacitor',
      a: terminals.a,
      b: terminals.b,
      capacitance,
      admittance: ops.mul(s, capacitance),
      value: capacitance,
    };
  }
  if (primitive.kind === 'resistor' || primitive.kind === 'conductance'
      || primitive.kind === 'admittance' || primitive.kind === 'impedance') {
    return {
      ...base,
      kind: primitive.kind,
      a: terminals.a,
      b: terminals.b,
      value,
      ...(primitive.kind === 'resistor' ? { resistance: value } : { admittance: value }),
    };
  }
  return { ...base, a: terminals.a, b: terminals.b, value };
}

function adaptPrimitiveDescriptors(primitives = [], options = {}) {
  return primitives.map((primitive) => adaptPrimitiveDescriptor(primitive, options));
}

function graphDescriptor(primitive) {
  if (primitive.kind !== 'voltage-source') return primitive;
  // A zero-valued independent voltage source is an AC short. graph.js keeps
  // voltage-source elements as boundaries, so expose the short only to the
  // relevance walk; the original descriptor remains in the MNA system.
  return { ...primitive, kind: 'resistor' };
}

/** Build the strict MNA view from the strict device primitive schema. */
function toMnaPrimitive(primitive, options, ops) {
  const value = resolveValue(primitive.value, primitive, options, ops);
  const terminals = primitive.terminals;
  if (terminals?.a === undefined || terminals?.b === undefined) {
    throw new TypeError(`${primitive.id} must have terminals.a and terminals.b`);
  }
  const s = options.s ?? ops.one;
  if (primitive.kind === 'capacitor') {
    return { ...primitive, kind: 'capacitor', id: primitive.id, terminals, value: ops.mul(s, value) };
  }
  if (primitive.kind === 'inductor') {
    return { ...primitive, kind: 'inductor', id: primitive.id, terminals, value: ops.mul(s, value) };
  }
  if (primitive.kind === 'vccs') {
    if (primitive.control?.a === undefined || primitive.control?.b === undefined) {
      throw new TypeError(`${primitive.id} must have control.a and control.b`);
    }
    return { ...primitive, kind: 'vccs', id: primitive.id, terminals, value, control: primitive.control };
  }
  if (primitive.kind === 'opamp') {
    // MNA stamps the inverse gain: 0 ideal, 1/A, or s/omega_t (one pole; ideal at DC).
    const model = primitive.metadata?.opampModel;
    const inverse = model === 'finite-gain' ? ops.div(ops.one, value)
      : model === 'gbw' ? ops.div(s, value)
      : ops.zero;
    return { ...primitive, kind: 'opamp', id: primitive.id, terminals, value: inverse, control: primitive.control };
  }
  return { ...primitive, kind: primitive.kind, id: primitive.id, terminals, value };
}

function toMnaPrimitives(primitives, options, ops) {
  return primitives.map((primitive) => toMnaPrimitive(primitive, options, ops));
}

export { toMnaPrimitive, toMnaPrimitives };

function uniqueName(base, primitives) {
  const used = new Set(primitives.map((primitive) => String(
    primitive.name || primitive.branch || primitive.refdes || primitive.id || '',
  )));
  if (!used.has(base)) return base;
  for (let index = 2; ; index++) {
    const candidate = `${base}-${index}`;
    if (!used.has(candidate)) return candidate;
  }
}

/**
 * Create the two compatible RHS excitations used by each port query, plus
 * one column per noise generator (`noise.js`). A noise column zeroes both
 * port sources: the input is shorted to AC ground and the output left open.
 */
function createTestExcitations(context, primitives = [], options = {}) {
  if (!context?.input?.node || !context?.output?.node) {
    throw new TypeError('analysis context must contain input and output nodes');
  }
  const ops = validateMnaOps(options.ops || numberOps());
  const inputName = uniqueName(INPUT_SOURCE, primitives);
  const outputName = uniqueName(OUTPUT_SOURCE, primitives);
  const noiseSources = options.noiseSources || [];
  const rhsCount = 2 + noiseSources.length;
  const column = (index) => Array.from({ length: rhsCount }, (_, rhs) => (rhs === index ? ops.one : ops.zero));
  return {
    rhsCount,
    input: {
      kind: 'voltage-source',
      name: inputName,
      id: inputName,
      terminals: { a: context.input.node, b: AC_GROUND },
      value: column(0),
    },
    output: {
      kind: 'current-source',
      name: outputName,
      id: outputName,
      // Positive current is injected into the output node for Zout.
      terminals: { a: AC_GROUND, b: context.output.node },
      value: column(1),
    },
    noise: noiseSources.map((source, index) => ({
      kind: 'current-source',
      name: `${NOISE_SOURCE}${source.id}`,
      id: `${NOISE_SOURCE}${source.id}`,
      terminals: source.terminals,
      value: column(2 + index),
      source,
      column: 2 + index,
    })),
  };
}

function solutionValue(solution, variable, column) {
  const index = solution.variables.indexOf(variable);
  return index < 0 ? undefined : solution.columns[column][index];
}

/**
 * The transfer functions a request can ask for, in report order. `Av` is
 * always solved (stage factoring and its proofs build on it); the other three
 * follow from the same two columns, which are the port's hybrid (g) parameters
 * with both port currents flowing into the circuit:
 *
 *   I_in  = V_in / Z_in  + g12 I_out      (g12 = I_in per I_out at V_in = 0)
 *   V_out = A_v V_in     + Z_out I_out
 *
 * so Z_m = V_out/I_in with I_out = 0, and with the output shorted (V_out = 0)
 * G_m = I_out/V_in = -A_v/Z_out and A_i = I_out/I_in = G_m/(1/Z_in + g12 G_m).
 */
export const TRANSFER_FUNCTIONS = Object.freeze(['Av', 'Zm', 'Gm', 'Ai']);

export function transferFunctionList(value) {
  if (value === undefined || value === null) return ['Av'];
  const requested = new Set((Array.isArray(value) || value instanceof Set ? [...value] : String(value).split(','))
    .map((name) => String(name).trim()));
  return TRANSFER_FUNCTIONS.filter((name) => requested.has(name));
}

function derivedTransferQueries(requested, values, ops) {
  const { inputVoltage, outputVoltage, inputCurrent, outputTestVoltage, zeroedInputCurrent } = values;
  const queries = {};
  if (requested.includes('Zm')) {
    queries.transimpedance = { value: queryDivide(outputVoltage, inputCurrent, ops), outputVoltage, inputCurrent, column: 0 };
  }
  if (requested.includes('Gm')) {
    queries.transconductance = {
      value: queryDivide(ops.neg(outputVoltage), ops.mul(inputVoltage, outputTestVoltage), ops),
      outputVoltage, outputImpedance: outputTestVoltage, columns: [0, 1],
    };
  }
  if (requested.includes('Ai')) {
    // A_i = -V_out / (I_in Z_out - g12 V_out) with V_in = 1; the source
    // current is the negative of the current into the circuit, so -g12 is
    // the zeroed input source's own current.
    queries.currentGain = {
      value: queryDivide(
        ops.neg(outputVoltage),
        ops.add(ops.mul(inputCurrent, outputTestVoltage), ops.mul(zeroedInputCurrent, outputVoltage)),
        ops,
      ),
      columns: [0, 1],
    };
  }
  return queries;
}

function queryValues(solution, system, context, excitations, ops, requested = ['Av']) {
  const inputVoltage = solutionValue(solution, `V(${context.input.node})`, 0);
  const outputVoltage = solutionValue(solution, `V(${context.output.node})`, 0);
  const outputTestVoltage = solutionValue(solution, `V(${context.output.node})`, 1);
  const inputSourceCurrent = solutionValue(solution, `I(${excitations.input.name})`, 0);
  const zeroedInputCurrent = solutionValue(solution, `I(${excitations.input.name})`, 1);
  const inputCurrent = ops.neg(inputSourceCurrent);
  const testCurrent = ops.one;
  return {
    transfer: {
      value: queryDivide(outputVoltage, inputVoltage, ops),
      inputVoltage,
      outputVoltage,
      column: 0,
    },
    inputImpedance: {
      value: queryDivide(inputVoltage, inputCurrent, ops),
      voltage: inputVoltage,
      current: inputCurrent,
      sourceCurrent: inputSourceCurrent,
      column: 0,
    },
    outputImpedance: {
      value: queryDivide(outputTestVoltage, testCurrent, ops),
      voltage: outputTestVoltage,
      current: testCurrent,
      inputSourceCurrent: zeroedInputCurrent,
      column: 1,
    },
    ...derivedTransferQueries(requested, {
      inputVoltage, outputVoltage, inputCurrent, outputTestVoltage, zeroedInputCurrent,
    }, ops),
    unknowns: new Map(solution.variables.map((name, index) => [name, solution.columns.map((column) => column[index])])),
    systemUnknowns: [...system.unknowns],
  };
}

/**
 * The requested noise generators, split by whether they can reach the ports
 * at all. One outside the coupled subgraph contributes nothing, and adding its
 * column can only leave its own node floating.
 */
function coupledNoiseSources(primitives, coupled, context, options, ops) {
  const request = noiseRequest(options.noise);
  const sources = buildNoiseSources(primitives, request, (primitive) => resolveValue(primitive.value, primitive, options, ops), ops);
  const nodes = new Set(coupled.nodeOrder);
  const inside = (node) => node === AC_GROUND || context.acGroundIds.has(node) || nodes.has(node);
  const result = { request, coupled: [], uncoupled: [] };
  for (const source of sources) {
    const { a, b } = source.terminals;
    result[inside(a) && inside(b) && a !== b ? 'coupled' : 'uncoupled'].push(source);
  }
  return result;
}

function noiseQueries(solution, context, excitations, uncoupled) {
  return [
    ...excitations.noise.map(({ source, column }) => ({
      source,
      column,
      outputVoltage: solutionValue(solution, `V(${context.output.node})`, column),
    })),
    ...uncoupled.map((source) => ({ source, column: null, outputVoltage: null })),
  ];
}

/**
 * When `node` is an articulation point of the coupled small-signal graph
 * (see `splitAtNode`), the impedance looking into it is provably the
 * parallel combination of each independent branch's own impedance, solved
 * on a much smaller system. `zeroedVoltageSourceNode` treats the other
 * port's zeroed *voltage* source as an AC-ground boundary in each branch;
 * a zeroed *current* source needs no replica because an absent branch already
 * behaves as the open circuit it represents. Returns `null` (never throws)
 * whenever the graph isn't separable or any sub-solve fails. Direct shunts
 * are solved alongside the branches; raw exact query values stay unchanged.
 */
function trySplitImpedance(node, { selectedMna, context, ops, zeroedVoltageSourceNode }) {
  // The imposed input voltage is ground for an output-impedance query.
  // Treat it as a boundary in the topology too; otherwise a shared gate
  // incorrectly glues independent output branches together.
  const grounds = new Set([AC_GROUND, ...context.acGroundIds, ...(zeroedVoltageSourceNode ? [zeroedVoltageSourceNode] : [])]);
  const canonical = (node) => grounds.has(node) ? AC_GROUND : context.nodeAliases.get(node) || node;
  selectedMna = selectedMna.filter((primitive) => primitive.kind !== 'vccs'
    || canonical(primitive.control.a) !== canonical(primitive.control.b));
  let split;
  try {
    split = splitAtNode(selectedMna, node, {
      acGroundIds: grounds,
      nodeAliases: context.nodeAliases,
      includeShunts: true,
    });
  } catch {
    return null;
  }
  if (!split) return null;

  const pieces = [];
  for (const component of [...split.components, ...split.shunts.map((index) => ({ primitiveIndices: [index] }))]) {
    const elements = component.primitiveIndices.map((index) => selectedMna[index]);
    const testId = uniqueName('@analysis-split-test', elements);
    const branchElements = [...elements, {
      kind: 'current-source', id: testId, name: testId,
      terminals: { a: AC_GROUND, b: node }, value: ops.one,
    }];
    let system;
    let solution;
    try {
      system = buildMNA(branchElements, { ops, ground: AC_GROUND, grounds: [...grounds] });
      solution = solveMNA(system, { ops });
    } catch {
      return null;
    }
    if (!solution.ok) return null;
    const voltage = solutionValue(solution, `V(${node})`, 0);
    // A branch that holds the node (an opamp output) is all of the impedance.
    if (voltage === undefined || ops.isZero(voltage)) return null;
    pieces.push(compactRational(queryDivide(voltage, ops.one, ops), ops));
  }
  if (pieces.length < 2) return null;

  let combined;
  try {
    combined = pieces.reduce((left, right) => (
      left === null ? right : queryDivide(ops.mul(left, right), ops.add(left, right), ops)
    ), null);
  } catch {
    return null;
  }
  if (!combined || combined.kind !== 'rational' || combined.budgetExceeded) return null;
  return { value: combined, equivalence: provenParallel(combined, ...pieces) };
}

/**
 * General series/parallel pre-reduction of the coupled network (`reduce.js`),
 * never eliminating the input/output query nodes. A human reduces a load or
 * feedback network to `Z1 \| Z2`/`Z1+Z2` by hand before writing KCL for
 * whatever remains; this is that same step. Numeric-only callers (no `ops.s`)
 * and `networkReduction: false` skip it; a network that doesn't reduce is
 * returned unchanged, never an error.
 */
function reduceSelectedNetwork(primitives, context, options, ops) {
  if (options.networkReduction === false || typeof ops.s !== 'function') {
    return { primitives, proofs: [] };
  }
  const resolved = primitives.map((primitive) => ({ ...primitive, value: resolveValue(primitive.value, primitive, options, ops) }));
  try {
    return reduceNetwork(resolved, [context.input.node, context.output.node], ops);
  } catch {
    return { primitives, proofs: [] };
  }
}

function failure(stage, error, details = {}) {
  return {
    ok: false,
    stage,
    error: error?.message || String(error),
    diagnostics: details.diagnostics || [],
    ...details,
  };
}

function deviceOption(devices, refdes, name) {
  const device = devices instanceof Map ? devices.get(refdes) : devices?.[refdes];
  return device?.[name] === true;
}

/**
 * Run the exact numeric/symbolic v2 pipeline. The returned values are raw
 * solved query values; reduction, assumptions, and presentation belong later.
 */
export function buildExactAnalysisPipeline(circuit, options = {}) {
  if (!circuit) throw new TypeError('circuit is required');
  circuit = analyzedCircuit(circuit);
  const ops = validateMnaOps(options.ops || numberOps());
  const context = resolveAnalysisContext(circuit, options);
  if (!context.ok) return failure('context', context.error, { context, diagnostics: context.diagnostics.errors });

  const converted = convertCircuitToPrimitives(circuit, context);
  if (!converted.ok) return failure('devices', converted.diagnostics.map(({ message }) => message).join('; '), {
    context,
    conversion: converted,
    diagnostics: converted.diagnostics,
  });

  // Both of these are model simplifications, not presentation ones, so they
  // act here rather than on the solved expression. Ignoring channel-length
  // modulation (r_o -> infinity) is an open circuit; ignoring the body effect
  // (g_mb = 0) is a source that carries no current. Leaving them out saves the
  // solver a symbol and a branch per device instead of canceling them
  // afterwards, and the netlist and the drawn model then show the circuit that
  // was actually solved.
  const omittedOutputResistances = [];
  const omittedBodyEffect = [];
  const primitives = converted.primitives.filter((primitive) => {
    const id = String(primitive.id);
    const output = primitive.kind === 'resistor' && primitive.metadata?.device === 'mos'
      && /^(.*)\.ro$/.exec(id);
    if (output && deviceOption(options.deviceAssumptions, output[1], 'roInfinity')) {
      omittedOutputResistances.push(output[1]);
      return false;
    }
    const body = primitive.kind === 'vccs' && /^(.*)\.gmb$/.exec(id);
    if (body && deviceOption(options.deviceAssumptions, body[1], 'gmb0')) {
      // A device whose bulk and source are the same node has no body-effect
      // branch to drop, so dropping it is not an assumption worth listing.
      const plus = primitive.control?.a ?? primitive.controlPlus;
      const minus = primitive.control?.b ?? primitive.controlMinus;
      if (plus !== minus) omittedBodyEffect.push(body[1]);
      return false;
    }
    return true;
  });

  const miller = options.millerApproximation === false
    ? { primitives, applied: [] }
    : applyMillerApproximation(primitives, context, options, ops);
  const exactPrimitives = miller.primitives;
  let mnaPrimitives;
  try {
    mnaPrimitives = toMnaPrimitives(exactPrimitives, { ...options, s: options.s ?? ops.one }, ops);
  } catch (error) {
    return failure('mna', error, { context, conversion: converted, primitives: exactPrimitives });
  }
  const primitiveBudget = budgetFailure(ops, 'primitive conversion');
  if (primitiveBudget) return failure('budget', primitiveBudget.error, primitiveBudget);
  const graphInput = mnaPrimitives.map(graphDescriptor);
  const coupled = coupledSubgraph(graphInput, [context.input.node, context.output.node], {
    acGroundIds: context.acGroundIds,
    nodeAliases: context.nodeAliases,
  });
  if (coupled.diagnostics.length) return failure('graph', coupled.diagnostics.map(({ message }) => message).join('; '), {
    context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, diagnostics: coupled.diagnostics,
  });

  // A part with no small-signal model on a node of the solved circuit can
  // be an open circuit there by omission: refuse rather than guess. One on
  // circuitry the ports never reach (logic, a separate block) changes nothing.
  const solvedNodes = new Set(coupled.nodeOrder);
  const unmodeled = (converted.diagnostics || []).filter((item) => item.code === 'unsupported-component'
    && (item.nodes || []).some((node) => node !== AC_GROUND && solvedNodes.has(node)));
  if (unmodeled.length) {
    const parts = unmodeled.map((item) => item.component || item.type).join(', ');
    return failure('unsupported', `${parts} ${unmodeled.length === 1 ? 'has' : 'have'} no small-signal model but ${unmodeled.length === 1 ? 'is' : 'are'} part of the circuit analyzed`, {
      context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled,
      diagnostics: unmodeled.map((item) => ({ ...item, severity: 'error' })),
    });
  }

  const selectedExactUnreduced = coupled.primitiveIndices.map((index) => exactPrimitives[index]);
  const reduction = reduceSelectedNetwork(selectedExactUnreduced, context, options, ops);
  const selectedExact = reduction.primitives;
  let selectedMna;
  try {
    selectedMna = toMnaPrimitives(selectedExact, { ...options, s: options.s ?? ops.one }, ops);
  } catch (error) {
    return failure('mna', error, { context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled });
  }
  // `selected` feeds the read-only audit netlist, which must stay the full,
  // unreduced device-level model (AGENTS.md) — reduction is an internal
  // solve-path optimization only, invisible here.
  const selected = adaptPrimitiveDescriptors(selectedExactUnreduced, { ...options, ops });
  const descriptorBudget = budgetFailure(ops, 'descriptor adaptation');
  if (descriptorBudget) return failure('budget', descriptorBudget.error, descriptorBudget);
  const noise = coupledNoiseSources(exactPrimitives, coupled, context, options, ops);
  const excitations = createTestExcitations(context, selected, { ops, noiseSources: noise.coupled });
  const elements = [...selectedMna, excitations.input, excitations.output, ...excitations.noise];
  const nodeOrder = coupled.nodeOrder.filter((node) => elements.some((element) => (
    element.terminals?.a === node || element.terminals?.b === node
    || element.control?.a === node || element.control?.b === node
  )));
  let system;
  try {
    system = buildMNA(elements, {
      ops,
      rhsCount: excitations.rhsCount,
      nodes: nodeOrder,
      ground: AC_GROUND,
      grounds: [...context.acGroundIds],
    });
  } catch (error) {
    return failure('mna', error, {
      context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, selected, selectedExact, selectedMna, excitations,
    });
  }
  const mnaBudget = budgetFailure(ops, 'MNA construction');
  if (mnaBudget) return failure('budget', mnaBudget.error, mnaBudget);

  // The model alone, unsolved (a loop gain needs its primitives, not the closed loop's solution).
  if (options.solve === false) {
    return { ok: true, stage: 'model', context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, selected, selectedExact, selectedMna, excitations, system };
  }
  // A nullor-reduced system's rows do not pair with its unknowns: no structural solve.
  const solution = (options.topologicalSolve === false || system.nullorReduced ? null : solveByTopology(system, excitations, context, ops, {
    splitBranches: selectedMna.some((primitive) => ['vccs', 'opamp', 'opamp-cm'].includes(primitive.kind)),
  }))
    || solveMNA(system, { ops });
  if (solution.code === 'operation-budget' || solution.code === 'solver-work-limit' || solution.code === 'matrix-size-limit') {
    return failure('budget', solution.error, {
      ...solution,
      context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, selected, selectedExact, selectedMna, excitations, system, solution,
    });
  }
  if (!solution.ok) return failure('solve', solution.error, {
    context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, selected, selectedExact, selectedMna, excitations, system, solution,
  });
  const solveBudget = budgetFailure(ops, 'exact solve');
  if (solveBudget) return failure('budget', solveBudget.error, {
    context, conversion: converted, primitives: exactPrimitives, mnaPrimitives, coupled, selected, selectedExact, selectedMna, excitations, system, solution,
    ...solveBudget,
  });
  return {
    ok: true,
    context,
    conversion: converted,
    primitives: adaptPrimitiveDescriptors(exactPrimitives, { ...options, ops }),
    exactPrimitives,
    mnaPrimitives,
    millerSubstitutions: miller.applied,
    omittedOutputResistances,
    omittedBodyEffect,
    retainedFeedbackNetworks: miller.retained || [],
    networkReductionProofs: reduction.proofs,
    coupled,
    selected,
    selectedExact,
    selectedMna,
    excitations,
    system,
    solution,
    noiseSources: [...noise.coupled, ...noise.uncoupled],
    queries: refineSeparableQueries(
      {
        ...queryValues(solution, system, context, excitations, ops, transferFunctionList(options.transferFunctions)),
        ...(noise.request ? { noise: noiseQueries(solution, context, excitations, noise.uncoupled) } : {}),
      },
      { selectedMna, context, ops },
    ),
  };
}

/**
 * Try the articulation-point split (see `trySplitImpedance`) for Zin and
 * Zout independently. Each records a proven parallel display and a compact
 * branch value without replacing the original exact query. A failed or
 * inapplicable split leaves that query alone.
 */
function refineSeparableQueries(queries, solveContext) {
  const { context } = solveContext;
  if (typeof solveContext.ops.s === 'function') solveContext = {
    ...solveContext,
    ops: createRationalOps({ variable: solveContext.ops.variable || 's', maxOperations: 12000 }),
  };
  const outputSplit = trySplitImpedance(context.output.node, {
    ...solveContext,
    zeroedVoltageSourceNode: context.input.node,
  });
  if (outputSplit) queries.outputImpedance = { ...queries.outputImpedance, branchValue: outputSplit.value,
    equivalence: provenParallel(queries.outputImpedance.value, ...outputSplit.equivalence.operands) };
  const inputSplit = trySplitImpedance(context.input.node, solveContext);
  if (inputSplit) queries.inputImpedance = { ...queries.inputImpedance, branchValue: inputSplit.value,
    equivalence: provenParallel(queries.inputImpedance.value, ...inputSplit.equivalence.operands) };
  return queries;
}
