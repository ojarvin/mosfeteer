import { MOS_TYPES, asList, firstDefined } from './shared.js';
import { labelMarkupTex } from '../tex-markup.js';
import { analyzedCircuit, canonicalNetName } from '../model.js';
import { feedbackParts, outputParts, resolveLoopBreak, returnRatio } from './loop-gain.js';
import { poleTimeConstants } from './time-constants.js';
import { applyApproximations } from './approximation.js';
import { cancelCommonPolynomialFactor } from './polynomial-gcd.js';
import { createRationalOps } from './algebra-ops.js';
import { symbolProvenance } from './provenance.js';
import { evaluateExpression, expressionSymbols, sketchParameters, sketchValues } from './bode.js';
import { numericQuantities } from './numeric-response.js';
import { buildExactAnalysisPipeline, transferFunctionList } from './pipeline.js';
import { presentDiagnostics } from './diagnostics.js';
import { describeSmallSignalNetlist } from './netlist.js';
import { analyzeResponse, splitPoles } from './response.js';
import { approximateTopology, buildTopologyIdentities, carriesSum, stageDetails } from './topology.js';
import { compactRational } from './compact.js';
import { buildNoiseReport, noiseProvenancePrimitives, noiseRequest } from './noise.js';
import {
  DEFAULT_MAX_OPERATIONS,
  infinity,
  integer,
  multiply,
  rational,
  rationalFunction,
  substituteRational,
} from './rational.js';
import {
  equivalenceTable,
  provenParallel,
  provenProduct,
  provenQuotient,
  provenSum,
  renderEquation,
  renderExpression,
  renderQuantityEquation,
  renderRootEquation,
} from './present.js';

/** Report keys of the transfer functions derived beside `transfer` (A_v). */
const DERIVED_TRANSFERS = Object.freeze({ Zm: 'transimpedance', Gm: 'transconductance', Ai: 'currentGain' });

const DEFAULTS = Object.freeze({
  ignoreBodyEffect: true,
  gmroLarge: true,
  ignoreChannelLengthModulation: false,
  dominantPoleApproximation: true,
});

function lookup(values, key) {
  if (!values || key == null) return undefined;
  if (typeof values.get === 'function') return values.get(key);
  return Object.hasOwn(values, key) ? values[key] : undefined;
}

function decimalValue(value) {
  if (typeof value === 'bigint') return integer(value);
  if (typeof value === 'number' && Number.isSafeInteger(value)) return integer(value);
  const text = String(value).trim();
  if (/^[+-]?\d+$/.test(text)) return integer(BigInt(text));
  const match = text.match(/^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i);
  if (!match) return null;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = match[2];
  const fraction = match[3] || '';
  const exponent = Number(match[4] || 0);
  let numerator = BigInt(`${whole}${fraction}`) * sign;
  const scale = fraction.length - exponent;
  if (scale <= 0) return integer(numerator * 10n ** BigInt(-scale));
  return rational(numerator, 10n ** BigInt(scale));
}

function mapObject(values) {
  if (!values) return {};
  if (values instanceof Map) return Object.fromEntries(values);
  return { ...values };
}

function modelRegions(options) {
  if (options.deviceRegions !== undefined) return options.deviceRegions;
  const source = options.devices;
  if (!source || typeof source === 'string') return source;
  const entries = (source instanceof Map ? [...source.entries()] : Object.entries(source))
    .filter(([, value]) => typeof value === 'string'
      || (value && typeof value === 'object' && (value.model !== undefined || value.region !== undefined)));
  return entries.length ? Object.fromEntries(entries) : undefined;
}

function symbolicValue(value, primitive, options, ops) {
  if (value?.kind) return value;
  const supplied = lookup(options.values || options.parameters || options.params, primitive?.parameter || value);
  const resolved = supplied === undefined ? value : supplied;
  if (resolved === undefined || resolved === null || resolved === '') return ops.zero;
  if (typeof resolved === 'string') {
    const exact = decimalValue(resolved);
    return exact || ops.symbol(resolved);
  }
  const exact = decimalValue(resolved);
  if (exact) return exact;
  return ops.symbol(String(resolved));
}

function normalizeOptions(options, circuit, symbolic, ops) {
  const assumptions = options.assumptions && typeof options.assumptions === 'object'
    ? options.assumptions
    : {};
  const body = firstDefined(
    options.ignoreBodyEffect,
    options.neglectBodyEffect,
    options.gmb0,
    assumptions.ignoreBodyEffect,
    assumptions.neglectBodyEffect,
    assumptions.gmb0,
    DEFAULTS.ignoreBodyEffect,
  );
  const intrinsic = firstDefined(
    options.gmroLarge,
    options.highIntrinsicGain,
    assumptions.gmroLarge,
    assumptions.highIntrinsicGain,
    DEFAULTS.gmroLarge,
  );
  const output = firstDefined(
    options.ignoreChannelLengthModulation,
    options.neglectChannelLengthModulation,
    options.roInfinity,
    assumptions.ignoreChannelLengthModulation,
    assumptions.neglectChannelLengthModulation,
    assumptions.roInfinity,
    DEFAULTS.ignoreChannelLengthModulation,
  );
  const dominantPole = firstDefined(
    options.dominantPoleApproximation,
    options.dominantPole,
    assumptions.dominantPoleApproximation,
    assumptions.dominantPole,
    DEFAULTS.dominantPoleApproximation,
  );

  const devices = mapObject(options.devices);
  for (const component of circuit.components.values()) {
    if (!MOS_TYPES.has(component.type)) continue;
    const suffix = String(component.refdes).replace(/^M(?=[A-Za-z0-9_])/, '').replace(/[^A-Za-z0-9]/g, '_');
    // Per-device overrides can use the canonical request names
    // (neglectBodyEffect, highIntrinsicGain, neglectChannelLengthModulation);
    // resolve them here so the engine's own flags never shadow them.
    const override = devices[component.refdes] || {};
    devices[component.refdes] = {
      id: component.refdes,
      gm: `gm${suffix}`,
      gmb: `gmb${suffix}`,
      ro: `ro${suffix}`,
      highIntrinsicGain: Boolean(firstDefined(override.highIntrinsicGain, override.gmroLarge, intrinsic)),
      gmb0: Boolean(firstDefined(override.gmb0, override.ignoreBodyEffect, override.neglectBodyEffect, body)),
      roInfinity: Boolean(firstDefined(override.roInfinity, override.ignoreChannelLengthModulation, override.neglectChannelLengthModulation, output)),
      // A large gm*ro product does not license gm*RS >> 1 or an active
      // branch's impedance >> RD. Preserve those independent dependencies.
      intrinsicProduct: true,
      ...(devices[component.refdes] || {}),
    };
  }
  return {
    ...options,
    ...(!Object.hasOwn(options, 'ignoreBodyEffect') ? { ignoreBodyEffect: Boolean(body) } : {}),
    ...(!Object.hasOwn(options, 'gmroLarge') ? { gmroLarge: Boolean(intrinsic) } : {}),
    ...(!Object.hasOwn(options, 'ignoreChannelLengthModulation') ? { ignoreChannelLengthModulation: Boolean(output) } : {}),
    ...(!Object.hasOwn(options, 'dominantPoleApproximation') ? { dominantPoleApproximation: Boolean(dominantPole) } : {}),
    assumptions: { ...assumptions, gmb0: Boolean(body), gmroLarge: Boolean(intrinsic), dominantPole: Boolean(dominantPole) },
    devices,
    ...(symbolic ? { valueOf: (value, primitive) => symbolicValue(value, primitive, options, ops) } : {}),
  };
}

function makeEngineOps(options) {
  const base = options.ops || createRationalOps({
      variable: options.variable || 's',
      maxOperations: options.maxOperations,
    });
  const ops = {
    ...base,
    div: (left, right) => {
      try {
        return base.div(left, right);
      } catch (error) {
        if (base.isZero(right)) return infinity();
        throw error;
      }
    },
  };
  return { ops, symbolic: !options.ops };
}

function responseOptions(options) {
  return {
    variable: options.variable || 's',
    maxOperations: options.maxOperations,
    ...(options.budget ? { budget: options.budget } : {}),
  };
}

function renderRoot(root, kind, index, options) {
  if (!root.root?.kind) return `${kind}_{${index}}: roots of the reported polynomial`;
  return renderRootEquation(kind, index, root.root, options);
}

function combineParallel(values, ops) {
  return values.reduce((left, right) => (
    left === null ? right : ops.div(ops.mul(left, right), ops.add(left, right))
  ), null);
}

function dcLimitOf(value, variable) {
  try {
    const limit = substituteRational(value, new Map([[variable, integer(0)]]), { variable });
    return limit.kind === 'infinity' ? null : limit;
  } catch {
    return null;
  }
}

/**
 * Turn each `reduce.js` parallel-merge proof into `present.js` equivalences
 * for each form that can actually get displayed: the exact AC value (as
 * solved), the same branches reduced under whichever assumptions are
 * selected (for example `g_m r_o >> 1`) and recombined — the textbook default `A_v`/
 * `Z_in`/`Z_out` equation comes from one leading-term reduction of the
 * *whole* expression, which generally does not preserve this factored
 * structure, so without this the `\|` only ever showed up on the exact row
 * — and each of those at `s=0` for the DC-limit row, dropping any branch
 * that's an open circuit at DC (a capacitor) rather than trying to combine
 * an infinite impedance in parallel with the rest.
 */
function buildParallelEquivalenceProofs(networkReductionProofs, approximationOptions, ops) {
  const variable = ops.variable || 's';
  return (networkReductionProofs || []).flatMap(({ impedance, operands }) => {
    const proofs = [provenParallel(impedance, ...operands)];
    const dcOperands = operands.map((operand) => dcLimitOf(operand, variable)).filter(Boolean);
    if (dcOperands.length >= 2) {
      const dcCombined = combineParallel(dcOperands, ops);
      if (dcCombined) proofs.push(provenParallel(dcCombined, ...dcOperands));
    }
    try {
      const reducedOperands = operands.map((operand) => applyApproximations(operand, approximationOptions).selected);
      const combined = combineParallel(reducedOperands, ops);
      if (combined) proofs.push(provenParallel(combined, ...reducedOperands));
      const reducedDcOperands = reducedOperands.map((operand) => dcLimitOf(operand, variable)).filter(Boolean);
      if (reducedDcOperands.length >= 2) {
        const reducedDcCombined = combineParallel(reducedDcOperands, ops);
        if (reducedDcCombined) proofs.push(provenParallel(reducedDcCombined, ...reducedDcOperands));
      }
    } catch {
      // Leave whichever proofs already built if the reduced form fails.
    }
    return proofs;
  });
}

function buildTopologyProofs(topology, queries, approximations, approximationOptions) {
  const ops = createRationalOps({ variable: approximationOptions.variable || 's', maxOperations: 12000 });
  const proofs = [];
  const identities = [
    ...['inputImpedance', 'outputImpedance'].flatMap((key) => queries[key].equivalence ? [queries[key].equivalence] : []),
    ...topology.identities, ...(topology.selectedIdentities || []),
  ];
  const multiply = (operands) => operands.reduce((a, b) => ops.mul(a, b), ops.one);
  const addProof = (identity, equivalent, operands) => {
    if (!equivalent || operands.some((value) => !value || value.kind === 'infinity')) return;
    const product = identity.kind === 'product';
    if (product) operands = operands.filter((value) => !ops.isZero(ops.sub(value, ops.one)));
    if (operands.length < 2) return;
    // A product is worth showing factored only when the factors are the
    // shorter read: one time a load has collapsed to 1/g_m, `g_m (1/g_m)` says
    // less than the 1 it multiplies out to.
    if (product && !operands.some(carriesSum)) return;
    const combined = product ? multiply(operands) : combineParallel(operands, ops);
    if (!ops.isZero(compactRational(ops.sub(combined, equivalent), ops)) || ops.budget.exceeded) return;
    // A proof compares its DC value by subtraction: no costly cancellation first.
    const response = canonicalResponseValue(equivalent, { variable: ops.variable, cancelDc: false });
    const prove = product ? provenProduct : provenParallel;
    proofs.push(prove(response.expression, ...operands));
    const dcOperands = operands.map((value) => dcLimitOf(value, ops.variable));
    // An infinite branch drops out of a parallel DC limit. In a product,
    // zero times infinity needs a limit of the complete expression instead.
    const finite = product ? dcOperands : dcOperands.filter(Boolean);
    if (response.dc.kind === 'finite' && finite.length >= 2 && finite.every(Boolean)) {
      const dcCombined = product ? multiply(finite) : combineParallel(finite, ops);
      if (ops.isZero(ops.sub(dcCombined, response.dc.value))) proofs.push(prove(response.dc.value, ...finite));
    }
  };
  try {
    for (const identity of identities) {
      addProof(identity, identity.equivalent, identity.operands);
      const localOptions = { ...approximationOptions, budget: ops.budget, rational: { budget: ops.budget } };
      const selected = applyApproximations(identity.equivalent, localOptions).selected;
      const operands = identity.operands.map((value) => applyApproximations(value, localOptions).selected);
      addProof(identity, selected, operands);
    }
    // Bind the top-level proof to the actual selected query (including a
    // dominant-pole reduction), rather than assuming local reductions commute.
    if (topology.stages.length === 1 && !topology.selectedIdentities?.length) {
      const impedance = approximations.Zout.selected;
      if (!ops.isZero(impedance) && impedance.kind !== 'infinity') addProof(
        { kind: 'product' }, approximations.Av.selected,
        [compactRational(ops.div(approximations.Av.selected, impedance), ops), impedance],
      );
    }
  } catch {
    return [];
  }
  return ops.budget.exceeded ? [] : proofs;
}

function buildMillerEquivalenceProofs(pipeline, topology, approximations, approximationOptions) {
  const ops = createRationalOps({ variable: approximationOptions.variable || 's', maxOperations: 12000 });
  const options = { ...approximationOptions, budget: ops.budget, rational: { budget: ops.budget } };
  const proofs = [];
  const addProof = (proof, combined) => {
    if (!ops.isZero(compactRational(ops.sub(proof.equivalent, combined), ops))) return;
    proofs.push(proof);
    const response = canonicalResponseValue(compactRational(proof.equivalent, ops), { variable: ops.variable });
    proofs.push({ ...proof, equivalent: response.expression });
    const operands = proof.operands.map((value) => dcLimitOf(value, ops.variable));
    if (response.dc.value && operands.every(Boolean)) proofs.push({ ...proof, equivalent: response.dc.value, operands });
  };
  try {
    for (const stage of [...(pipeline.millerSubstitutions || []), ...(pipeline.retainedFeedbackNetworks || [])]) {
      const { gain, outputImpedance: load, transadmittance: gm, loadOperands, feedbackImpedance: feedback } = stage;
      if (loadOperands.length >= 2) addProof(provenParallel(load, ...loadOperands), combineParallel(loadOperands, ops));
      addProof(provenProduct(gain, gm, load), ops.mul(gm, load));
      const positiveGain = ops.neg(gain);
      addProof(provenProduct(positiveGain, ops.neg(gm), load), ops.mul(ops.neg(gm), load));
      const inverse = ops.div(ops.one, positiveGain);
      addProof(provenQuotient(inverse, ops.one, positiveGain), ops.div(ops.one, positiveGain));
      for (const term of [positiveGain, inverse]) {
        const factor = ops.add(ops.one, term);
        addProof(provenSum(factor, ops.one, term), ops.add(ops.one, term));
        const admittance = ops.div(factor, feedback);
        addProof(provenQuotient(admittance, factor, feedback), ops.div(factor, feedback));
        const impedance = ops.div(feedback, factor);
        addProof(provenQuotient(impedance, feedback, factor), ops.div(feedback, factor));
        const selected = applyApproximations(impedance, options).selected;
        const selectedFeedback = applyApproximations(feedback, options).selected;
        const selectedFactor = applyApproximations(factor, options).selected;
        if (!ops.isZero(ops.sub(selectedFactor, ops.one))) {
          addProof(provenQuotient(selected, selectedFeedback, selectedFactor), ops.div(selectedFeedback, selectedFactor));
        }
      }
      if (pipeline.retainedFeedbackNetworks?.includes(stage)
        && stage.gate === pipeline.context.input.node && stage.drain === pipeline.context.output.node) {
        // Resistive feedback: Zin = (Zfb + Ro)/(1 - Aopen), provided
        // the actual input query proves this identity (additional gate
        // loading or another feedback path can invalidate it).
        const numerator = ops.add(feedback, load);
        const denominator = ops.add(ops.one, positiveGain);
        const zin = pipeline.queries.inputImpedance.value;
        addProof(provenSum(numerator, feedback, load), ops.add(feedback, load));
        addProof(provenQuotient(zin, numerator, denominator), ops.div(numerator, denominator));
        const selectedZin = approximations.Zin.selected;
        const selectedNumerator = applyApproximations(numerator, options).selected;
        const selectedDenominator = applyApproximations(denominator, options).selected;
        addProof(provenQuotient(selectedZin, selectedNumerator, selectedDenominator), ops.div(selectedNumerator, selectedDenominator));
        const shortGm = topology.stages.length === 1 ? topology.stages[0].transadmittance : null;
        if (shortGm) addProof(provenSum(shortGm, gm, ops.div(ops.one, feedback)), ops.add(gm, ops.div(ops.one, feedback)));
      }
    }
  } catch { /* retain the exact identities already checked within budget */ }
  return proofs;
}

/**
 * A first-order root location with the selected post-solve assumptions
 * (for example `g_m r_o >> 1`) applied to it as a quantity of its own: the
 * root of an approximated response still carries each subdominant term.
 */
function approximatedRoot(root, approximationOptions) {
  if (!approximationOptions || root.kind !== 'root' || !root.root?.kind || root.root.kind === 'number') return root;
  try {
    const approximated = applyApproximations(root.root, approximationOptions);
    const { selected, changed } = approximated;
    if (!changed || selected.budgetExceeded) return root;
    const value = selected.denominator.kind === 'number' && selected.denominator.numerator === selected.denominator.denominator
      ? selected.numerator
      : { kind: 'rational', variable: selected.variable, numerator: selected.numerator, denominator: selected.denominator };
    return { ...root, root: value, exactRoot: root.root, assumptions: approximated.assumptions };
  } catch {
    return root;
  }
}

/** The exact responses get this much more room to cancel a common factor
 *  than the cheap checks elsewhere: it runs one time per response and saves the
 *  rest of the analysis from carrying the factor. */
const EXACT_CANCELLATION_WORK = 8_000_000;

/** Poles, zeros, and degrees from the response with common factors canceled. */
function withCanceledRoots(response, value, options, approximationOptions) {
  const canceled = value?.kind === 'rational'
    ? cancelCommonPolynomialFactor(value, { variable: options.variable || 's' })
    : value;
  const reduced = canceled === value ? response : analyzeResponse(canceled, options);
  return {
    ...response,
    numeratorDegree: reduced.numeratorDegree,
    denominatorDegree: reduced.denominatorDegree,
    degrees: reduced.degrees,
    poles: reduced.poles.map((root) => approximatedRoot(root, approximationOptions)),
    zeros: reduced.zeros.map((root) => approximatedRoot(root, approximationOptions)),
  };
}

/**
 * The loop gain asked for (`request`: `{ element }`, or `{ at }` where the
 * drawing says, loop-gain.js resolveLoopBreak). It is presented as the port
 * quantities are: T(s) and its DC value, or for an ideal opamp its feedback
 * factor beta (T = A beta, A infinite). Solved without Miller splitting,
 * which can remove the feedback being measured.
 */
function analyzeLoopGain(circuit, pipeline, pipelineOptions, request, mainOps, mainOptions, mainApproximationOptions, rawOptions = {}) {
  let target = { kind: 'element', element: request.element };
  if (request.at !== undefined) {
    const parasitics = pipelineOptions.parasitics === true || pipelineOptions.deviceCapacitances === true || pipelineOptions.includeParasitics === true;
    target = resolveLoopBreak(circuit, request.at, { parasitics });
    if (!target.ok) return { ok: false, at: String(request.at), error: target.error };
    // A rail is no part of a loop: naming it as a port can lift it off AC ground.
    const grounds = pipeline?.context?.acGroundIds;
    // (The open input of a loop not drawn closed is held there on purpose.)
    const rail = target.kind === 'break' && [target.ret, ...(target.openInput ? [] : [target.drive])].find((id) => grounds?.has(id));
    if (rail) return { ok: false, at: target.label, error: `${circuit.nets.get(rail)?.name || rail} is AC ground: nothing comes back around a loop through it` };
  }
  const element = target.kind === 'element' ? target.element : null;
  const where = element || target.label;
  // The circuit and ports a break is solved with: the lifted copy, driven at
  // the drive net and read at the return.
  const solved = target.kind === 'break' ? target.circuit : circuit;
  const ports = target.kind === 'break'
    ? { input: target.drive, output: target.ret, acGrounds: [...asList(pipelineOptions.acGrounds), ...(pipelineOptions.input ? [pipelineOptions.input] : [])] }
    : {};
  const loopGainReport = (opts, ops, options, approximation) => (target.kind === 'element'
    ? elementLoopReport(circuit, pipeline, opts, element, ops, options, approximation)
    : brokenLoopReport(target, { ...opts, ...ports }, ops, options, approximation));
  // A budget of its own: a loop gain too large to solve must not take the
  // port quantities down with it.
  const ops = createRationalOps({ variable: mainApproximationOptions.variable || 's', maxOperations: rawOptions.loopGainOperations || sideBudget(LOOP_GAIN_OPERATIONS, rawOptions) });
  const options = { ...mainOptions, budget: ops.budget };
  const approximationOptions = { ...mainApproximationOptions, budget: ops.budget, rational: { ...(mainApproximationOptions.rational || {}), budget: ops.budget } };
  let exact;
  try {
    // Its own algebra too: the model rebuilt with it, symbols and all.
    // No noise columns: the loop gain needs only its drive, and each noise source is one more column to solve.
    const loopPipelineOptions = { ...pipelineOptions, noise: null, ops, s: ops.s(), valueOf: (value, primitive) => symbolicValue(value, primitive, rawOptions, ops) };
    exact = loopGainReport(loopPipelineOptions, ops, options, approximationOptions);
  } catch (error) {
    exact = { ok: false, element, tooLarge: /budget/i.test(error.message), error: `the loop gain at ${where} did not solve: ${error.message}` };
  }
  // Nothing coming back with nets held at AC ground: they can be what cuts
  // the loop (a half-circuit's tail or mirror node), so name them.
  if (!exact.ok && /loop gain is zero/.test(exact.error || '')) {
    const own = new Set(target.kind === 'break' ? [target.drive, target.ret].map((id) => canonicalNetName(circuit.nets.get(id)?.name || id)) : []);
    const held = asList(pipelineOptions.acGrounds).filter((name) => !own.has(canonicalNetName(name)));
    if (held.length) exact.error += `; ${held.join(', ')} ${held.length === 1 ? 'is' : 'are'} at AC ground and can cut it`;
  }
  if (exact.ok || !exact.tooLarge) return exact;
  // Too large to keep each symbol: solve it again with numbers for them --
  // the Bode sketch's relative values (each g_m one unit, each r_o and
  // resistor g_m r_o units, each capacitor one, loads ten), at the ratios
  // the sketch was left at -- so only s is left: T(s) with numeric
  // coefficients, its poles, and a sketch with its phase margin.
  try {
    const numericOps = createRationalOps({ variable: mainApproximationOptions.variable || 's', maxOperations: sideBudget(LOOP_GAIN_OPERATIONS, rawOptions) });
    const symbolicOptions = { ...pipelineOptions, noise: null, ops: numericOps, s: numericOps.s(), valueOf: (value, primitive) => symbolicValue(value, primitive, rawOptions, numericOps) };
    const model = buildExactAnalysisPipeline(solved, { ...symbolicOptions, ...ports, millerApproximation: false, solve: false });
    if (!model.ok) return exact;
    const provenance = symbolProvenance(model.primitives, model.conversion?.primitives, []);
    const outputNode = model.context.output?.node;
    // A break is solved to its return net; its loads are the design's output's.
    const outputComponents = target.kind === 'break'
      ? outputParts(solved, pipelineOptions.output)
      : new Set([...solved.nets.values()].filter((net) => net.id === outputNode || model.context.nodeAliases.get(net.id) === outputNode).flatMap((net) => net.terminals.map((t) => t.comp)));
    const values = sketchValues(sketchParameters(new Set(Object.keys(provenance)), provenance, { outputComponents }), rawOptions.sketchRatios || {});
    const numericPipelineOptions = { ...symbolicOptions, valueOf: (value, primitive) => symbolicValue(value, primitive, { ...rawOptions, values }, numericOps) };
    // Only s is left: its coefficients read as decimals (present.js numericRationalTex).
    const numericOptions = { ...mainOptions, budget: numericOps.budget, numericDisplay: true };
    const numericApproximation = { ...mainApproximationOptions, budget: numericOps.budget, rational: { ...(mainApproximationOptions.rational || {}), budget: numericOps.budget } };
    const numeric = loopGainReport(numericPipelineOptions, numericOps, numericOptions, numericApproximation);
    // What it was solved at, so the Values sliders can set it again: the
    // symbols the model stamps (not those a simplification left out).
    // A merged branch (r_o9 || r_o10) carries its symbols in an expression.
    const stamped = new Set();
    for (const { value } of model.primitives) {
      if (typeof value === 'string') stamped.add(value);
      else expressionSymbols(value, mainApproximationOptions.variable || 's', stamped);
    }
    const parameters = Object.keys(values).filter((name) => stamped.has(name));
    return numeric.ok ? { ...numeric, numeric: true, values, parameters, provenance, outputComponents: [...outputComponents] } : exact;
  } catch {
    return exact;
  }
}

const LOOP_GAIN_OPERATIONS = 400000;

/** A side solve's budget (the loop gain, the time constants, the noise):
 *  `operations`, larger by the factor by which the caller's main budget
 *  (`options.maxOperations`) is larger than the default. The window's Derive
 *  gives a large budget, as it can stop; a command keeps the defaults. */
function sideBudget(operations, options) {
  const main = options?.maxOperations;
  return Number.isFinite(main) && main > DEFAULT_MAX_OPERATIONS ? Math.round(operations * (main / DEFAULT_MAX_OPERATIONS)) : operations;
}

/**
 * The poles' coefficients as time constants (time-constants.js): each
 * capacitor's tau = C R, b1 their sum, and with few enough capacitors b2
 * from the pairs; the dominant pole near -1/b1, the next near -b1/b2. In
 * the model without Miller splitting (it can hide the bridging C_gd that
 * sets a pole) or series/parallel merging (which folds capacitors into
 * other branches), with a budget of its own: rows to read, or why not.
 */
function analyzeTimeConstants(circuit, pipelineOptions, options, rawOptions = {}) {
  const ops = createRationalOps({ variable: 's', maxOperations: rawOptions.timeConstantOperations || sideBudget(TIME_CONSTANT_OPERATIONS, rawOptions) });
  const tooLarge = { ok: false, error: 'the time constants are too large to solve exactly. Simplify the model (r_o -> infinity on bias devices, fewer capacitances).' };
  try {
    const s = ops.s();
    const model = buildExactAnalysisPipeline(circuit, {
      ...pipelineOptions, ops, s, millerApproximation: false, networkReduction: false, solve: false,
      valueOf: (value, primitive) => symbolicValue(value, primitive, rawOptions, ops),
    });
    if (!model.ok) return { ok: false, error: model.error };
    const result = poleTimeConstants(model, ops, s);
    if (ops.budget.exceeded) return tooLarge;
    if (!result.ok) return result;
    const tidy = (value) => {
      const cleanupOps = createRationalOps({ variable: 's', maxOperations: 12000 });
      const compact = compactRational(value, cleanupOps);
      // A time constant has no s: a common factor is one in any of its symbols.
      let canceled = cleanupOps.budget.exceeded ? value : compact;
      for (const name of [...expressionSymbols(canceled, 's')].sort()) {
        canceled = cancelCommonPolynomialFactor(canceled, { variable: name, maxWork: EXACT_CANCELLATION_WORK });
      }
      return canonicalResponseValue(canceled, options).expression;
    };
    const name = (cap) => renderExpression(tidy(cap.capacitance), options);
    const tau = (cap) => `\\tau_{${name(cap)}}`;
    // A part with several capacitors (a transistor's C_gs and C_gd) names which.
    const which = (cap) => {
      const role = String(cap.id).split('.').pop();
      return role === 'capacitor' || role === cap.id ? cap.component : `${cap.component} C_${role.replace(/^c/, '')}`;
    };
    const rows = result.capacitors.map((cap) => ({ title: `Time constant of ${which(cap)}`, equation: renderEquation(tau(cap), tidy(ops.mul(cap.capacitance, cap.resistance)), options) }));
    if (result.dropped.length) rows.push({ title: 'Across a source', equation: `\\tau_{${result.dropped.map(name).join('}} = \\tau_{')}} = 0` });
    rows.push({ title: 'Sum of the time constants', equation: `b_{1} = ${result.capacitors.map(tau).join(' + ')}` });
    rows.push({ title: 'Dominant pole', equation: 'p_{0} \\approx -\\frac{1}{b_{1}}' });
    // Pairs that short each other (capacitors in parallel) add nothing to b2.
    const pairs = (result.pairs || []).filter((pair) => !ops.isZero(pair.resistance));
    if (result.pairs && pairs.length) {
      const [first, second] = [(pair) => result.capacitors[pair.i], (pair) => result.capacitors[pair.j]];
      const shortedTau = (pair) => `\\tau_{${name(second(pair))}}^{(${name(first(pair))})}`;
      for (const pair of pairs) {
        rows.push({
          title: `Time constant of ${which(second(pair))} with ${which(first(pair))} shorted`,
          equation: renderEquation(shortedTau(pair), tidy(ops.mul(second(pair).capacitance, pair.resistance)), options),
        });
      }
      rows.push({ title: 'Sum over the pairs', equation: `b_{2} = ${pairs.map((pair) => `${tau(first(pair))} \\, ${shortedTau(pair)}`).join(' + ')}` });
      rows.push({ title: 'Second pole', equation: 'p_{1} \\approx -\\frac{b_{1}}{b_{2}} \\quad (|p_{1}| \\gg |p_{0}|)' });
    }
    // The low end: each with the others shorted.
    if (result.shorted) {
      const shortTau = (cap) => `\\tau_{${name(cap)}}^{s}`;
      for (const { cap, resistance: r } of result.shorted) {
        rows.push({ title: `Short-circuit time constant of ${which(cap)}`, equation: renderEquation(shortTau(cap), tidy(ops.mul(cap.capacitance, r)), options) });
      }
      rows.push({ title: 'Sum of their inverses', equation: `\\frac{b_{n-1}}{b_{n}} = ${result.shorted.map(({ cap }) => `\\frac{1}{${shortTau(cap)}}`).join(' + ')}` });
      rows.push({ title: 'Low-frequency corner', equation: '\\omega_{L} \\approx \\frac{b_{n-1}}{b_{n}} \\quad (\\text{coupling and bypass capacitors})' });
    }
    if (ops.budget.exceeded) return tooLarge;
    return { ok: true, rows, ...(result.pairsOmitted ? { pairsOmitted: true } : {}) };
  } catch (error) {
    return /budget/i.test(error.message) ? tooLarge : { ok: false, error: error.message };
  }
}

const TIME_CONSTANT_OPERATIONS = 400000;

/** T solved from the loop broken where the drawing says: -v(return) /
 *  v(drive), the drive net driven and each input at zero. */
function brokenLoopReport(target, pipelineOptions, ops, options, approximationOptions) {
  const at = target.label;
  const tooLarge = () => ({ ok: false, at, tooLarge: true, error: `the loop gain at ${at} is too large to solve exactly. Simplify the model (r_o -> infinity on bias devices, fewer capacitances).` });
  const model = buildExactAnalysisPipeline(target.circuit, { ...pipelineOptions, millerApproximation: false });
  if (!model.ok) {
    if (/budget/i.test(model.error || '')) return tooLarge();
    return { ok: false, at, error: `the loop broken at ${at} does not solve: ${model.error}` };
  }
  const gain = model.queries?.transfer?.value;
  if (ops.budget?.exceeded) return tooLarge();
  if (!gain) return { ok: false, at, error: `the loop broken at ${at} does not solve` };
  if (ops.isZero(gain)) return { ok: false, at, error: `nothing comes back around a loop broken at ${at}: its loop gain is zero` };
  const tidy = (value) => {
    const cleanupOps = createRationalOps({ variable: approximationOptions.variable || 's', maxOperations: 12000 });
    const compact = compactRational(value, cleanupOps);
    return cancelCommonPolynomialFactor(cleanupOps.budget.exceeded ? value : compact, { variable: approximationOptions.variable || 's', maxWork: EXACT_CANCELLATION_WORK });
  };
  const exact = canonicalResponseValue(tidy(ops.neg(gain)), options);
  const approximation = applyApproximations(exact.expression, approximationOptions);
  const displayed = displayResponse('T', exact.expression, approximation, options, approximationOptions);
  if (ops.budget?.exceeded) return tooLarge();
  return {
    ok: true,
    at,
    element: null,
    kind: 'break',
    model: null,
    infinite: false,
    ...displayed,
    ...(target.loading.length ? { loading: target.loading } : {}),
    equations: displayed.equations,
  };
}

function elementLoopReport(circuit, pipeline, pipelineOptions, element, ops, options, approximationOptions) {
  // The model without Miller splitting (it removes the feedback being
  // measured), unsolved: only the broken loop is solved.
  let loopPipeline = pipeline;
  loopPipeline = buildExactAnalysisPipeline(circuit, { ...pipelineOptions, millerApproximation: false, solve: false });
  if (!loopPipeline.ok) return { ok: false, element, error: loopPipeline.error, tooLarge: /budget/i.test(loopPipeline.error || '') };
  const result = returnRatio(loopPipeline, element, ops);
  if (!result.ok) return { ok: false, element, error: result.error, tooLarge: /budget/i.test(result.error || '') };
  const tooLarge = () => ({ ok: false, element, tooLarge: true, error: `the loop gain at ${element} is too large to solve exactly. Simplify the model (r_o -> infinity on bias devices, fewer capacitances), or break the loop at a smaller part of it.` });
  if (ops.budget?.exceeded) return tooLarge();
  // No loop through it: its return ratio is exactly zero.
  if (ops.isZero(result.loop ?? result.beta)) return { ok: false, element, error: `${element} is in no feedback loop: its return ratio is zero` };
  const tidy = (value) => {
    const cleanupOps = createRationalOps({ variable: approximationOptions.variable || 's', maxOperations: 12000 });
    const compact = compactRational(value, cleanupOps);
    return cancelCommonPolynomialFactor(cleanupOps.budget.exceeded ? value : compact, { variable: approximationOptions.variable || 's', maxWork: EXACT_CANCELLATION_WORK });
  };
  const name = result.loop ? 'T' : 'beta';
  const exact = canonicalResponseValue(tidy(result.loop || result.beta), options);
  const approximation = applyApproximations(exact.expression, approximationOptions);
  const displayed = displayResponse(name, exact.expression, approximation, options, approximationOptions);
  let beta = null;
  if (result.kind === 'opamp' && result.loop) {
    const betaValue = canonicalResponseValue(tidy(result.beta), options);
    beta = { expression: betaValue.expression, equation: renderQuantityEquation('beta', betaValue.hasFrequency ? 's' : null, betaValue.expression, options) };
  }
  if (ops.budget?.exceeded) return tooLarge();
  const split = result.loop ? asymptoticGain(loopPipeline, element, ops, options, approximationOptions, tidy) : null;
  return {
    ok: true,
    element,
    kind: result.kind,
    model: result.model,
    infinite: !result.loop,
    ...displayed,
    ...(beta ? { beta } : {}),
    ...(split ? { split } : {}),
    equations: [...displayed.equations, ...(beta ? [beta.equation] : []), ...(split?.equations || [])],
  };
}

/**
 * The closed loop's A_v split at the loop's element (feedbackParts, the
 * asymptotic gain model): its ideal gain A_v_inf and direct feedthrough
 * A_v0, each presented as T is, and the identity they make with T. Null
 * when they do not solve within what is left of the loop's budget: they
 * add to T, never cost it.
 */
function asymptoticGain(loopPipeline, element, ops, options, approximationOptions, tidy) {
  try {
    const parts = feedbackParts(loopPipeline, element, ops);
    if (!parts.ok || ops.budget?.exceeded) return null;
    const part = (name, value) => {
      const exact = canonicalResponseValue(tidy(value), options);
      return displayResponse(name, exact.expression, applyApproximations(exact.expression, approximationOptions), options, approximationOptions);
    };
    const ideal = part('Avideal', parts.ideal);
    const direct = ops.isZero(parts.direct) ? null : part('Avdirect', parts.direct);
    if (ops.budget?.exceeded) return null;
    const rows = (shown) => [shown.ac?.equation, shown.dc?.equation].filter(Boolean);
    const identity = direct
      ? 'A_v = A_{v\\infty} \\frac{T}{1 + T} + \\frac{A_{v0}}{1 + T}'
      : 'A_v = A_{v\\infty} \\frac{T}{1 + T} \\quad (A_{v0} = 0)';
    return { ideal, direct, identity, equations: [identity, ...rows(ideal), ...(direct ? rows(direct) : [])] };
  } catch {
    return null;
  }
}

function displayResponse(name, exact, approximation, options, approximationOptions = null) {
  const selected = withCanceledRoots(canonicalResponseValue(approximation.selected, options), approximation.selected, options, approximationOptions);
  const exactResponse = canonicalResponseValue(exact, options);
  const argument = selected.hasFrequency ? 's' : null;
  const ac = selected.hasFrequency
    ? {
      expression: selected.expression,
      equation: renderQuantityEquation(name, argument, selected.expression, options),
      exactEquation: renderQuantityEquation(name, argument, exactResponse.expression, options),
    }
    : null;
  const dc = selected.dc.value
    ? {
      ...selected.dc,
      equation: renderQuantityEquation(name, 0, selected.dc.value, options),
    }
    : { ...selected.dc, equation: null };
  return {
    exact: exactResponse,
    approximation,
    response: selected,
    expression: selected.expression,
    ac,
    dc,
    dcLimit: selected.dc,
    poles: selected.poles,
    zeros: selected.zeros,
    equations: [ac?.equation, dc.equation].filter(Boolean),
    ...(options.equivalence ? { equivalence: options.equivalence } : {}),
    ...(options.equivalences ? { equivalences: options.equivalences } : {}),
  };
}

function canonicalResponseValue(value, options) {
  const canonical = value === Infinity || value === -Infinity
    ? infinity(value < 0 ? -1 : 1)
    : value?.kind ? value : decimalValue(value);
  if (canonical?.kind === 'infinity') {
    return {
      expression: canonical,
      numerator: canonical,
      denominator: null,
      numeratorCoefficients: null,
      denominatorCoefficients: null,
      numeratorDegree: null,
      denominatorDegree: null,
      numeratorValuation: null,
      denominatorValuation: null,
      degrees: { numerator: null, denominator: null },
      dc: { kind: 'infinite', value: canonical, order: null, coefficient: canonical },
      infinity: { kind: 'infinite', value: canonical, order: null, coefficient: canonical },
      hasFrequency: false,
      poles: [],
      zeros: [],
    };
  }
  const response = analyzeResponse(canonical ?? value, options);
  if (options.cancelDc === false) return response;
  if (response.dc.kind !== 'finite' || !response.numeratorCoefficients || !response.denominatorCoefficients) return response;
  const numerator = response.numeratorCoefficients.find(({ power }) => power === 0)?.coefficient;
  const denominator = response.denominatorCoefficients.find(({ power }) => power === 0)?.coefficient;
  if (numerator === undefined || denominator === undefined) return response;
  // A common factor in the parameters (a finite-gain opamp's loop leaves
  // R_1 (1 + A) + R_2 above and below) cancels here, as noise rows' do.
  const valueAtZero = cancelParameterFactors(rationalFunction(numerator, denominator, { variable: options.variable || 's' }));
  return {
    ...response,
    dc: { ...response.dc, value: valueAtZero, coefficient: valueAtZero },
  };
}

function rootRows(transfer, options) {
  return [
    ...transfer.poles.map((root) => ({ ...root, equation: renderRoot(root, 'p', root.index, options) })),
    ...transfer.zeros.map((root) => ({ ...root, equation: renderRoot(root, 'z', root.index, options) })),
  ];
}

const NOISE_OPERATIONS = 60000;

/**
 * Noise rows (`noise.js`) under the report's own presentation rules. They get
 * a budget of their own: a model too large to refer its noise to the input
 * still reports each port quantity, with the noise failure in its place.
 */
function analyzeNoise(queries, transfer, request, approximationOptions, rawOptions = {}) {
  if (!queries.noise || !request) return null;
  const variable = approximationOptions.variable || 's';
  const ops = createRationalOps({ variable, maxOperations: sideBudget(NOISE_OPERATIONS, rawOptions) });
  const options = { ...approximationOptions, budget: ops.budget, rational: { budget: ops.budget } };
  const compact = (value) => compactRational(value, ops);
  const dcLimit = (value) => {
    const response = canonicalResponseValue(compact(value), { variable });
    if (response.dc.kind === 'zero') return ops.zero;
    return response.dc.kind === 'finite' ? cancelParameterFactors(compact(response.dc.value)) : null;
  };
  try {
    const report = buildNoiseReport(queries.noise, transfer, request, {
      ops,
      dcLimit,
      compact,
      approximate: (value) => {
        const { selected, assumptions } = applyApproximations(value, options);
        return { selected, assumptions };
      },
    });
    if (ops.budget.exceeded) throw new Error('symbolic operation budget exhausted during the noise referral');
    return { ok: true, ...report };
  } catch (error) {
    return { ok: false, request, error: error?.message || String(error), rows: [], assumptions: [] };
  }
}

function symbolNamesOf(value, names = new Set()) {
  if (!value || typeof value !== 'object') return names;
  if (value.kind === 'symbol') names.add(value.name);
  for (const child of [value.numerator, value.denominator, value.base, ...(value.terms || []), ...(value.factors || [])]) {
    symbolNamesOf(child, names);
  }
  return names;
}

/**
 * Cancel common polynomial factors of a frequency-free ratio, such as the
 * `R_D + r_o` a degenerated stage's load noise and its gain share. The GCD
 * helper looks only for factors in one named variable, so try each symbol.
 */
function cancelParameterFactors(value) {
  if (value?.kind !== 'rational') return value;
  let current = value;
  for (const name of symbolNamesOf(value)) {
    const next = cancelCommonPolynomialFactor(current, { variable: name });
    if (next !== current) current = compactRational(next, createRationalOps({ variable: value.variable, maxOperations: 12000 }));
  }
  return current;
}

function noiseLog(noise) {
  if (!noise) return [];
  if (!noise.ok) return [`Noise: ${noise.error}`];
  return [
    ...noise.silent.map((component) => `Noise: ${component} does not reach the output.`),
    ...noise.unreferred.map(({ component, referral }) => (referral === 'input'
      ? `Noise: ${component} has no low-frequency input-referred value (the gain vanishes at DC).`
      : `Noise: ${component} has no finite low-frequency output value.`)),
  ];
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function nodeNames(circuit) {
  return new Map([...circuit.nets.values()].map((net) => [net.id, net.name || net.id]));
}

function solveFailureSource(pipeline) {
  const failure = pipeline?.solution || pipeline;
  const code = String(failure?.code || '').toLowerCase();
  const text = `${failure?.error || ''} ${pipeline?.error || ''}`.toLowerCase();
  const singular = code === 'singular'
    || code === 'inconsistent'
    || code === 'singular-system'
    || code === 'inconsistent-system'
    || text.includes('singular system')
    || text.includes('no pivot');
  if (!singular) return failure;
  return {
    code: 'singular-system',
    severity: 'error',
    stage: 'solve',
    error: failure?.error || pipeline?.error || 'small-signal solve has no unique solution',
    metadata: {
      cause: 'no-pivot',
      ...(failure?.pivotColumn === undefined ? {} : { pivotColumn: failure.pivotColumn }),
      ...(failure?.pivotRow === undefined ? {} : { pivotRow: failure.pivotRow }),
      ...(code && code !== 'singular-system' ? { originalCode: code } : {}),
    },
  };
}

function failureReport(pipeline, options, error = null) {
  const source = pipeline?.stage === 'solve'
    ? { solve: [solveFailureSource(pipeline)] }
    : pipeline
      ? { ...pipeline }
      : { error: error?.message || error || 'analysis failed' };
  const diagnostics = presentDiagnostics(source);
  return {
    ok: false,
    version: 2,
    stage: pipeline?.stage || 'analysis',
    error: pipeline?.error || error?.message || String(error || 'analysis failed'),
    context: pipeline?.context || null,
    exact: null,
    approximate: null,
    input: null,
    output: null,
    transfer: null,
    dc: null,
    poles: [],
    zeros: [],
    assumptions: [],
    details: pipeline || null,
    netlist: describeSmallSignalNetlist([], options),
    smallSignalNetlist: '',
    diagnostics,
    log: diagnostics.logText,
  };
}

/**
 * The budget is a real size limit, not a timeout: an exact symbolic solve of a
 * large reactive model grows faster than any budget worth waiting for. Say
 * what can be made smaller, because the form has no budget control.
 */
/**
 * What the three quantities are a ratio of, in the drawing's own node names.
 * The quantity symbols stay canonical -- `A_v`, `Z_{in}`, `Z_{out}` -- and this
 * says which nodes they were taken between, which is the whole answer for a
 * query like "what does the supply do to the output": nothing about a rail is
 * special, it is simply the node the input was taken at.
 */
function portSymbols(name) {
  const raw = String(name || '');
  const flat = raw.replace(/[_^]\{([^}]*)\}/g, '$1');
  // A node already named as a voltage lends its subscript to the current, so
  // the pair reads as one: V_{DD} with I_{DD}. A name written without markup
  // is given the same textbook spelling rather than one of each.
  // A bare _ is a plain character (tex-markup.js labelMarkupTex).
  if (/^V.+/.test(flat)) {
    const subscript = labelMarkupTex(flat.slice(1));
    return { voltage: /[_^]\{/.test(raw) ? labelMarkupTex(raw) : `V_{${subscript}}`, current: `I_{${subscript}}` };
  }
  return { voltage: `v_{${labelMarkupTex(flat)}}`, current: `i_{${labelMarkupTex(flat)}}` };
}

function portDefinitions(context, transferFunctions = ['Av']) {
  const input = context?.input;
  const output = context?.output;
  if (!input || !output) return [];
  const from = portSymbols(input.name || input.netId);
  const to = portSymbols(output.name || output.netId);
  // Each quantity states the condition it was measured under, the way a
  // textbook writes it: the output port carries no external current when the
  // input drives, the output is shorted for a current output, and the input is
  // zeroed when the output port is driven. Both port currents flow into the
  // circuit, so the output current is the one Z_out is measured with.
  const transfers = {
    Av: `A_v = \\frac{${to.voltage}}{${from.voltage}}`,
    Zm: `Z_m = \\frac{${to.voltage}}{${from.current}} \\Big\\vert_{${to.current} = 0}`,
    Gm: `G_m = \\frac{${to.current}}{${from.voltage}} \\Big\\vert_{${to.voltage} = 0}`,
    Ai: `A_i = \\frac{${to.current}}{${from.current}} \\Big\\vert_{${to.voltage} = 0}`,
  };
  return [
    ...transferFunctionList(transferFunctions).map((quantity) => ({ quantity, tex: transfers[quantity] })),
    { quantity: 'Zin', tex: `Z_{in} = \\frac{${from.voltage}}{${from.current}} \\Big\\vert_{${to.current} = 0}` },
    { quantity: 'Zout', tex: `Z_{out} = \\frac{${to.voltage}}{${to.current}} \\Big\\vert_{${from.voltage} = 0}` },
  ];
}

function budgetFailureReport(stage, budget, options) {
  return failureReport({
    ok: false,
    stage: 'budget',
    code: 'operation-budget',
    error: `symbolic operation budget exhausted during ${stage}: this model is too large to solve exactly. `
      + 'Simplify it — fewer device capacitances, r_o → ∞ on bias devices, or analyze one stage at a time.',
    budget: { used: budget.used, limit: budget.limit },
  }, options);
}

/**
 * Run the topology-independent symbolic small-signal analysis pipeline.
 * Exact canonical responses are retained beside any selected approximation.
 */
/** Plain floating-point arithmetic for the numeric model. */
const FLOAT_OPS = Object.freeze({
  zero: 0,
  one: 1,
  add: (a, b) => a + b,
  sub: (a, b) => a - b,
  mul: (a, b) => a * b,
  div: (a, b) => a / b,
  neg: (a) => -a,
  isZero: (value) => value === 0,
});

/** A primitive's value as a number: its parameter's value, a number as it
 *  is, an expression (an opamp's inverse gain, say) evaluated. */
function floatValue(value, primitive, values) {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (value?.kind === 'number') return Number(value.numerator) / Number(value.denominator);
  if (value?.kind) return evaluateExpression(value, values);
  const key = primitive?.parameter ?? value;
  const number = values[key];
  if (number === undefined) {
    const decimal = Number(key);
    if (key !== '' && Number.isFinite(decimal)) return decimal;
    throw new Error(`no value for ${key}`);
  }
  return number;
}

/**
 * The small-signal model in numbers, for the Bode tab (numeric-response.js):
 * the plot is the deliverable, so it never waits on, or fails with, the
 * symbolic solve. Built after from the same options as the analysis, exact
 * (no Miller splitting, no approximations). Returns `{ ok, provenance,
 * reached, outputComponents, at(values) }`: `provenance` names each
 * parameter, `reached` those of the part of the circuit the ports reach
 * (the ones worth a slider), and `at(values)`
 * gives `{ ok, quantities: { transfer, input, output } }` with each
 * parameter at its value in `values`, by name.
 */
export function numericSmallSignal(circuit, options = {}) {
  if (!circuit) throw new TypeError('circuit is required');
  circuit = analyzedCircuit(circuit);
  const { ops } = makeEngineOps({});
  const openInput = openLoopInput(circuit, options);
  const normalized = normalizeOptions(openInput ? { ...options, acGrounds: [...asList(options.acGrounds), openInput] } : options, circuit, true, ops);
  const regions = modelRegions(options);
  const base = {
    ...normalized,
    devices: regions,
    deviceRegions: regions,
    deviceAssumptions: normalized.devices,
    millerApproximation: false,
    noise: null,
    solve: false,
  };
  let structure;
  try {
    structure = buildExactAnalysisPipeline(circuit, { ...base, ops, s: ops.s() });
  } catch (error) {
    return { ok: false, error: error.message };
  }
  if (!structure.ok) return { ok: false, error: structure.error, stage: structure.stage };
  // Each parameter needs a value (the model stamps the whole circuit); the
  // ones the ports reach are the ones worth a slider.
  const provenance = symbolProvenance(structure.primitives);
  const reached = new Set(Object.keys(symbolProvenance(structure.coupled.primitiveIndices.map((index) => structure.primitives[index]))));
  const outputNode = structure.context.output?.node;
  const outputComponents = new Set([...circuit.nets.values()]
    .filter((net) => net.id === outputNode || structure.context.nodeAliases.get(net.id) === outputNode)
    .flatMap((net) => net.terminals.map((terminal) => terminal.comp)));
  const systemAt = (s, values) => {
    const model = buildExactAnalysisPipeline(circuit, {
      ...base,
      ops: FLOAT_OPS,
      s,
      valueOf: (value, primitive) => floatValue(value, primitive, values),
    });
    if (!model.ok) throw new Error(model.error);
    return model;
  };
  const at = (values) => {
    try {
      // Built away from s = 0, where a one-pole opamp's s/omega_t can make
      // it ideal and fold it out of the system.
      const [one, two, three] = [1, 2, 3].map((s) => systemAt(s, values));
      const size = one.system.A.length;
      if ([two, three].some((model) => model.system.A.length !== size)) return { ok: false, error: 'the model is not linear in s' };
      const A1 = two.system.A.map((row, i) => row.map((value, j) => value - one.system.A[i][j]));
      const A0 = one.system.A.map((row, i) => row.map((value, j) => value - A1[i][j]));
      // Affine in s, or the curve is wrong: A(3) must be A0 + 3 A1.
      const scale = Math.max(1e-300, ...three.system.A.flat().map(Math.abs));
      const affine = three.system.A.every((row, i) => row.every((value, j) => Math.abs(value - (A0[i][j] + 3 * A1[i][j])) <= 1e-9 * scale));
      if (!affine) return { ok: false, error: 'the model is not linear in s' };
      const quantities = numericQuantities({
        A0,
        A1,
        B: one.system.B,
        unknowns: one.system.unknowns,
        aliases: one.system.aliases || new Map(),
        inputNode: one.context.input.node,
        outputNode: one.context.output.node,
        inputSource: one.excitations.input.name,
      });
      return { ok: true, quantities };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  };
  return { ok: true, provenance, reached, outputComponents, at };
}

/**
 * A loop broken at a terminal or a net (`loopGain: { at }`, loop-gain.js) in
 * numbers, as numericSmallSignal: the lifted copy driven at the drive net
 * and read at the return, `at(values)` giving `quantities.loop`, T =
 * -v(return)/v(drive), at any size. So a loop gain too large to keep its
 * symbols still follows the Values sliders. An opamp's break is a return
 * ratio, not a transfer: `{ ok: false }`.
 */
export function numericLoopGain(circuit, options = {}) {
  circuit = analyzedCircuit(circuit);
  const parasitics = options.parasitics === true || options.deviceCapacitances === true || options.includeParasitics === true;
  const target = resolveLoopBreak(circuit, options.loopGain?.at, { parasitics });
  if (!target.ok) return { ok: false, error: target.error };
  if (target.kind !== 'break') return { ok: false, error: 'an opamp\'s loop gain is a return ratio' };
  const { loopGain, ...rest } = options;
  const acGrounds = [...asList(options.acGrounds), ...(options.input ? [options.input] : [])];
  const model = numericSmallSignal(target.circuit, { ...rest, input: target.drive, output: target.ret, acGrounds });
  if (!model.ok) return model;
  const negated = (quantity) => (!quantity || quantity.zero ? quantity : {
    ...quantity,
    numerator: quantity.numerator.map((coefficient) => -coefficient),
    response: (omega) => { const value = quantity.response(omega); return { re: -value.re, im: -value.im }; },
  });
  return {
    ...model,
    outputComponents: outputParts(target.circuit, options.output),
    at: (values) => {
      const result = model.at(values);
      return result.ok ? { ok: true, quantities: { loop: negated(result.quantities.transfer) } } : result;
    },
  };
}

/** The model's derived symbols: `{ name, value, component, device, side }`
 *  per Miller capacitance, in the order the model has them. */
function derivedSymbols(pipeline) {
  return (pipeline.exactPrimitives || []).filter((primitive) => primitive.metadata?.millerSymbol).map(({ id, metadata }) => ({
    name: metadata.millerSymbol,
    value: metadata.millerCapacitance,
    component: metadata.feedbackComponents?.[0] || metadata.component,
    device: metadata.component,
    side: metadata.millerSide,
    primitive: id,
  }));
}

/**
 * Each derived symbol's definition, as a textbook writes a Miller
 * capacitance: the feedback capacitance times (1 - A), or (1 - 1/A) at the
 * output, A the stage's gain with the bridge open -- `C_{GD}(1 + g_{m1}
 * (r_{o1} || R_D))`, not the expanded fraction. The form is proven equal to
 * the value the solve used before it is shown; `tex` is rendered with the
 * engine's identities, which the report adapter does not have.
 */
function derivedDefinitions(pipeline, equivalences, renderOptions, approximationOptions) {
  const ops = createRationalOps({ variable: renderOptions.variable || 's', maxOperations: 12000 });
  return derivedSymbols(pipeline).map((symbol) => {
    const table = new Map(equivalences);
    const prove = (proofs) => { for (const [key, proof] of equivalenceTable(proofs)) table.set(key, proof); };
    let value = symbol.value;
    let shown = value;
    let assumptions = [];
    const stage = (pipeline.millerSubstitutions || []).find((entry) => entry.device === symbol.device);
    try {
      if (stage) {
        const positiveGain = ops.neg(stage.gain);
        const term = symbol.side === 'output' ? ops.div(ops.one, positiveGain) : positiveGain;
        const factor = ops.add(ops.one, term);
        const feedback = compactRational(ops.div(ops.one, ops.mul(ops.s(), stage.feedbackImpedance)), ops);
        const product = ops.mul(feedback, factor);
        if (ops.isZero(compactRational(ops.sub(product, symbol.value), ops))) {
          value = product;
          prove([provenProduct(product, feedback, factor), provenSum(factor, ops.one, term)]);
          shown = product;
          // Shown under the equations' own approximations (g_m r_o >> 1
          // drops the same terms here as there). It applies to the gain term
          // so the form stays C_fb (1 + term); the exact value stays for
          // exact results.
          const approximated = applyApproximations(term, approximationOptions);
          if (approximated.changed) {
            const selectedFactor = ops.add(ops.one, approximated.selected);
            shown = ops.mul(feedback, selectedFactor);
            assumptions = approximated.assumptions;
            prove([provenProduct(shown, feedback, selectedFactor), provenSum(selectedFactor, ops.one, approximated.selected)]);
          }
        }
      }
    } catch { /* the plain value is shown */ }
    const options = { ...renderOptions, equivalences: table };
    return { ...symbol, value, selected: shown, assumptions, tex: renderExpression(shown, options), equivalences: table };
  });
}

/** A derived symbol comes from its feedback part: hovering it lights that. */
function withDerivedProvenance(table, derived) {
  for (const symbol of derived) {
    table[symbol.name] = { component: symbol.component, role: 'capacitor', kind: 'capacitor', primitives: [symbol.primitive], derived: true };
  }
  return table;
}

/** A loop not drawn closed (`V_fb to V_inn`) leaves its input open: held
 *  at AC ground for the open-loop analysis, as the loop's open input. */
/**
 * Each stage (topology.js stageDetails) with what the report shows of it:
 * the poles and zeros at its node, two or more poles split (p_k is about
 * -a_k/a_{k+1}, the textbook form when the poles are far apart), the DC
 * gain, and the names of its nodes.
 *
 * A stage whose node is coupled to others (`blockNodes`, C_M between V_O1
 * and V_OUT) has its poles and zeros from the whole stage gain: the node's
 * impedance alone does not hold them.
 *
 * With the Miller split (`millerSubstitutions`), each shunt has the zero of
 * its bridge Z_f, and that zero is in no real node. The zeros of the bridges
 * are left out, and the stage the bridge spans (from its gate to its drain)
 * gets the bridge's own zero: where the current through the bridge cancels
 * the stage's, 1/Z_f + G_m = 0.
 */
function describeStages(stages, portName, analysisOptions, millerSubstitutions = []) {
  const variable = analysisOptions.variable || 's';
  const options = responseOptions(analysisOptions);
  const ops = createRationalOps({ variable, maxOperations: 20000 });
  const same = (a, b) => {
    try { return ops.isZero(ops.sub(a, b)); } catch { return false; }
  };
  const bridgeZeros = millerSubstitutions.flatMap((entry) => {
    try { return analyzeResponse(entry.feedbackImpedance, options).zeros.map((root) => root.root).filter((value) => value?.kind); } catch { return []; }
  });
  return (stages || []).map((stage, index) => {
    const coupled = (stage.blockNodes || []).length > 1;
    const source = coupled ? stage.gain : stage.impedance;
    const response = withCanceledRoots(canonicalResponseValue(source, options), source, options, null);
    // The dominant-pole approximation: poles far apart, each a ratio of two coefficients.
    const split = analysisOptions.dominantPoleApproximation ? splitPoles(response, variable) : null;
    let zeros = response.zeros.filter((root) => !(root.root?.kind && bridgeZeros.some((zero) => same(root.root, zero))));
    let bridged = false;
    for (const entry of millerSubstitutions) {
      if (stage.from !== `V(${entry.gate})` || stage.to !== `V(${entry.drain})`) continue;
      try {
        const feedforward = ops.add(ops.div(ops.one, entry.feedbackImpedance), stage.transadmittance);
        zeros = [...zeros, ...withCanceledRoots(canonicalResponseValue(feedforward, options), feedforward, options, null).zeros];
        bridged = true;
      } catch { /* a bridge with no zero of its own adds none */ }
    }
    return {
      ...stage,
      index,
      ...(split ? { splitPoles: split } : {}),
      // The stage's output node last.
      ...(coupled ? { coupledNames: [...stage.blockNodes.filter((node) => node !== stage.to), stage.to].map(portName) } : {}),
      ...(bridged ? { bridgeZero: true } : {}),
      fromName: portName(stage.from),
      toName: portName(stage.to),
      impedanceDc: response.dc?.value ?? null,
      gainDc: dcLimitOf(stage.gain, variable),
      poles: response.poles,
      zeros,
    };
  });
}

/**
 * The stages around a loop broken between two nets: the lifted copy
 * (loop-gain.js) solved from its drive net to its return net with the main
 * model's options, the Miller split included. The loop gain rows stay
 * exact; these rows show where its gain and poles come from. Null when the
 * loop is no cascade or the solve is too large.
 */
function loopStageDetails(circuit, pipelineOptions, request, approximationOptions, analysisOptions, rawOptions) {
  const parasitics = pipelineOptions.parasitics === true || pipelineOptions.deviceCapacitances === true || pipelineOptions.includeParasitics === true;
  const target = resolveLoopBreak(circuit, request.at, { parasitics });
  if (!target.ok || target.kind !== 'break') return null;
  const ops = createRationalOps({ variable: analysisOptions.variable || 's', maxOperations: sideBudget(LOOP_GAIN_OPERATIONS, rawOptions) });
  try {
    const model = buildExactAnalysisPipeline(target.circuit, {
      ...pipelineOptions, noise: null, ops, s: ops.s(),
      valueOf: (value, primitive) => symbolicValue(value, primitive, rawOptions, ops),
      input: target.drive, output: target.ret,
      acGrounds: [...asList(pipelineOptions.acGrounds), ...(pipelineOptions.input ? [pipelineOptions.input] : [])],
    });
    if (!model.ok || ops.budget.exceeded) return null;
    const topology = buildTopologyIdentities(model, analysisOptions);
    const names = nodeNames(target.circuit);
    const portName = (variable) => {
      const node = variable.slice(2, -1);
      return names.get(node) || node;
    };
    return describeStages(stageDetails(model, topology, approximationOptions), portName, analysisOptions, model.millerSubstitutions || []);
  } catch {
    return null;
  }
}

function openLoopInput(circuit, options) {
  return options.loopGain?.at ? resolveLoopBreak(circuit, options.loopGain.at).openInput || null : null;
}

export function analyzeSmallSignalV2(circuit, options = {}) {
  if (!circuit) throw new TypeError('circuit is required');
  circuit = analyzedCircuit(circuit);
  const { ops, symbolic } = makeEngineOps(options);
  const normalized = normalizeOptions(options, circuit, symbolic, ops);
  const analysisOptions = { ...normalized, ...(ops.budget ? { budget: ops.budget } : {}) };
  const regions = modelRegions(options);
  const pipelineOptions = {
    ...normalized,
    ops,
    devices: regions,
    deviceRegions: regions,
    deviceAssumptions: normalized.devices,
    s: options.s === undefined
      ? (symbolic ? ops.s() : (typeof ops.s === 'function' ? ops.s() : ops.one))
      : (symbolic ? symbolicValue(options.s, {}, options, ops) : options.s),
  };
  const openInput = openLoopInput(circuit, options);
  if (openInput) pipelineOptions.acGrounds = [...asList(pipelineOptions.acGrounds), openInput];
  const openInputAssumptions = openInput ? [`${openInput} at AC ground: the loop's open input`] : [];
  let pipeline = buildExactAnalysisPipeline(circuit, pipelineOptions);
  let retainedOutputResistance = false;
  // Leaving r_o out can float a node driven only by current sources (an
  // inverter's output). Then fall back to the exact model and take the
  // post-solve r_o -> infinity limit, which shows how the result grows.
  if (!pipeline.ok && pipeline.stage === 'solve' && Object.values(normalized.devices || {}).some((device) => device.roInfinity)) {
    const retained = buildExactAnalysisPipeline(circuit, { ...pipelineOptions, deviceAssumptions: null });
    if (retained.ok) {
      pipeline = retained;
      retainedOutputResistance = true;
    }
  }
  // A loop gain asked for still gets its own solve when the port quantities
  // fail: the closed loop can be too large where the broken one is not.
  const withLoop = (report) => {
    // An element loop builds its own model with its own budget: a main model out of budget does not stop it.
    if (options.loopGain?.at || (options.loopGain?.element && (pipeline.selectedMna || pipeline.stage === 'budget'))) {
      const loopOptions = { ...analysisOptions, parameters: analysisOptions.parameters || {}, rational: { maxOperations: options.maxOperations } };
      report.loop = analyzeLoopGain(circuit, pipeline, pipelineOptions, options.loopGain, ops, responseOptions(loopOptions), loopOptions, options);
    }
    return report;
  };
  if (!pipeline.ok) return withLoop(failureReport(pipeline, normalized));
  if (ops.budget?.exceeded) return withLoop(budgetFailureReport('exact solve', ops.budget, analysisOptions));

  const queries = pipeline.queries;
  if (ops.budget?.exceeded) return withLoop(budgetFailureReport('query extraction', ops.budget, analysisOptions));
  const transferFunctions = transferFunctionList(options.transferFunctions);
  const values = {
    Av: queries?.transfer?.value,
    Zin: queries?.inputImpedance?.value,
    Zout: queries?.outputImpedance?.value,
  };
  for (const name of transferFunctions) {
    if (name !== 'Av') values[name] = queries?.[DERIVED_TRANSFERS[name]]?.value;
  }
  if (Object.values(values).some((value) => value === undefined)) return failureReport({
    ...pipeline,
    stage: 'queries',
    error: 'pipeline query results are incomplete',
    queries,
  }, normalized);

  const approximationOptions = {
    ...analysisOptions,
    parameters: analysisOptions.parameters || {},
    rational: {
      maxOperations: options.maxOperations,
      ...(ops.budget ? { budget: ops.budget } : {}),
    },
  };

  const equivalences = equivalenceTable(buildParallelEquivalenceProofs(pipeline.networkReductionProofs, approximationOptions, ops));
  const withEquivalences = (options) => ({ ...options, equivalences });

  const exact = {};
  for (const [name, value] of Object.entries(values)) {
    const cleanupOps = createRationalOps({ variable: analysisOptions.variable || 's', maxOperations: 12000 });
    const compact = compactRational(value, cleanupOps);
    // A block-wise solve can leave a frequency-dependent factor on both sides
    // (a two-stage OTA's comes out degree 4 over 5 with two capacitors).
    // Cancel it after here, so each later step -- approximations, displayed
    // equations, poles and zeros -- works on the reduced function.
    const reduced = cancelCommonPolynomialFactor(cleanupOps.budget.exceeded ? value : compact, {
      variable: analysisOptions.variable || 's',
      maxWork: EXACT_CANCELLATION_WORK,
    });
    exact[name] = canonicalResponseValue(reduced, withEquivalences(responseOptions(analysisOptions)));
    if (ops.budget?.exceeded) return withLoop(budgetFailureReport(`${name} response normalization`, ops.budget, analysisOptions));
  }
  if (ops.budget?.exceeded) return withLoop(budgetFailureReport('response normalization', ops.budget, analysisOptions));
  const approximations = {};
  for (const [name, response] of Object.entries(exact)) {
    approximations[name] = response.expression?.kind === 'infinity'
      ? { exact: response.expression, selected: response.expression, changed: false, assumptions: [] }
      : applyApproximations(response.expression, approximationOptions);
    if (ops.budget?.exceeded) return withLoop(budgetFailureReport(`${name} approximation`, ops.budget, analysisOptions));
  }
  const topology = buildTopologyIdentities(pipeline, analysisOptions);
  const topologicalApproximation = approximateTopology(topology, queries, approximationOptions);
  if (topologicalApproximation) {
    for (const [name, composed, stageAssumptions] of [
      ['Av', topologicalApproximation.selected, topologicalApproximation.assumptions],
      ['Zout', topologicalApproximation.output.selected, topologicalApproximation.output.assumptions],
    ]) {
      // The stages were reduced one at a time; run the selected assumptions
      // over what they compose to as well. Without this the topological form
      // silently replaced a stronger whole-expression reduction -- a diode
      // load stayed 1/g_m2 || r_o1 || r_o2 where g_m r_o >> 1 says 1/g_m2.
      const reduced = applyApproximations(composed, approximationOptions);
      const selected = reduced.selected;
      const assumptions = unique([...stageAssumptions, ...reduced.assumptions]);
      const comparisonOps = createRationalOps({ variable: analysisOptions.variable || 's', maxOperations: 12000 });
      const changed = !comparisonOps.isZero(compactRational(comparisonOps.sub(selected, exact[name].expression), comparisonOps));
      approximations[name] = { ...approximations[name], selected, changed, assumptions: changed ? assumptions : [] };
    }
    topology.selectedIdentities = topologicalApproximation.identities;
  }
  for (const [key, proof] of equivalenceTable(buildTopologyProofs(topology, queries, approximations, approximationOptions))) {
    equivalences.set(key, proof);
  }
  for (const [key, proof] of equivalenceTable(buildMillerEquivalenceProofs(pipeline, topology, approximations, approximationOptions))) {
    equivalences.set(key, proof);
  }
  const derived = derivedDefinitions(pipeline, equivalences, withEquivalences(responseOptions(analysisOptions)), approximationOptions);
  const displayed = {
    transfer: displayResponse('Av', exact.Av.expression, approximations.Av, withEquivalences(responseOptions(analysisOptions)), approximationOptions),
    input: displayResponse('Zin', exact.Zin.expression, approximations.Zin, withEquivalences({
      ...responseOptions(analysisOptions),
      ...(queries.inputImpedance.equivalence ? { equivalence: queries.inputImpedance.equivalence } : {}),
    }), approximationOptions),
    output: displayResponse('Zout', exact.Zout.expression, approximations.Zout, withEquivalences({
      ...responseOptions(analysisOptions),
      ...(queries.outputImpedance.equivalence ? { equivalence: queries.outputImpedance.equivalence } : {}),
    }), approximationOptions),
  };
  for (const name of transferFunctions) {
    if (name === 'Av') continue;
    displayed[DERIVED_TRANSFERS[name]] = displayResponse(name, exact[name].expression, approximations[name],
      withEquivalences(responseOptions(analysisOptions)), approximationOptions);
  }
  // Only what the report shows lends it assumptions: an unselected A_v is
  // still solved, but its reductions say nothing about the rows displayed.
  const shown = ['Zin', 'Zout', ...transferFunctions];
  if (ops.budget?.exceeded) return withLoop(budgetFailureReport('report formatting', ops.budget, analysisOptions));
  const millerAssumptions = (pipeline.millerSubstitutions || []).map(({ device }) => `Miller approximation${device ? ` (${device})` : ''}`);
  const outputResistanceAssumptions = (pipeline.omittedOutputResistances || []).map((device) => `r_o -> infinity (${device})`);
  // One global statement when the option is global: the model dropped each
  // device's body-effect branch, and four identical per-device lines say
  // nothing the single rule does not.
  const omittedBody = pipeline.omittedBodyEffect || [];
  const bodyEffectAssumptions = omittedBody.length
    ? (analysisOptions.assumptions?.gmb0 ? ['g_mb = 0'] : omittedBody.map((device) => `g_mb = 0 (${device})`))
    : [];
  const noise = analyzeNoise(queries, values.Av, noiseRequest(options.noise), approximationOptions, options);
  const loop = options.loopGain?.element || options.loopGain?.at
    ? analyzeLoopGain(circuit, pipeline, pipelineOptions, options.loopGain, ops, withEquivalences(responseOptions(analysisOptions)), approximationOptions, options)
    : null;
  const timeConstants = options.timeConstants
    ? analyzeTimeConstants(circuit, pipelineOptions, responseOptions(analysisOptions), options)
    : null;
  const assumptions = unique([
    ...openInputAssumptions,
    ...millerAssumptions,
    ...(noise?.assumptions || []),
    ...bodyEffectAssumptions,
    ...outputResistanceAssumptions,
    ...shown.flatMap((name) => approximations[name].assumptions),
    ...derived.flatMap((symbol) => symbol.assumptions),
    ...transferFunctions.map((name) => displayed[name === 'Av' ? 'transfer' : DERIVED_TRANSFERS[name]])
      .flatMap(({ poles = [], zeros = [] }) => [...poles, ...zeros])
      .flatMap((root) => root.assumptions || []),
  ]);
  const transfer = displayed.transfer.response;
  const roots = rootRows(transfer, responseOptions(analysisOptions));
  if (ops.budget?.exceeded) return withLoop(budgetFailureReport('pole and zero extraction', ops.budget, analysisOptions));
  const netlist = describeSmallSignalNetlist(pipeline.selected, {
    ...normalized,
    equivalences,
    acGroundIds: pipeline.context.acGroundIds,
    nodeAliases: pipeline.context.nodeAliases,
    nodeNames: nodeNames(circuit),
  });
  const diagnostics = presentDiagnostics({
    context: pipeline.context,
    conversion: pipeline.conversion,
    graph: pipeline.coupled,
    queries,
  });
  const names = nodeNames(circuit);
  const portName = (variable) => {
    const node = variable.slice(2, -1);
    return names.get(node) || node;
  };
  // The stages of a cascade: each one's gain, the impedance at its node, and
  // the poles and zeros there.
  const stages = describeStages(stageDetails(pipeline, topology, approximationOptions), portName, analysisOptions, pipeline.millerSubstitutions || []);
  // The loop's stages, from the broken loop solved with the same model.
  if (loop?.ok && options.loopGain?.at !== undefined) {
    const loopStages = loopStageDetails(circuit, pipelineOptions, options.loopGain, approximationOptions, analysisOptions, options);
    if (loopStages?.length) loop.stages = loopStages;
  }
  const topologyLog = topology.stages.map((stage, index) => (
    `Stage ${index + 1}: ${portName(stage.from)} -> ${portName(stage.to)}; gain = signed transadmittance times loaded output impedance.`
  ));
  return {
    ok: true,
    version: 2,
    context: pipeline.context,
    input: displayed.input,
    output: displayed.output,
    transfer: displayed.transfer,
    ...Object.fromEntries(transferFunctions.filter((name) => name !== 'Av')
      .map((name) => [DERIVED_TRANSFERS[name], displayed[DERIVED_TRANSFERS[name]]])),
    transferFunctions,
    ...(noise ? { noise } : {}),
    ...(loop ? { loop } : {}),
    ...(timeConstants ? { timeConstants } : {}),
    exact,
    approximate: approximations,
    dc: {
      input: displayed.input.dcLimit,
      output: displayed.output.dcLimit,
      transfer: displayed.transfer.dcLimit,
    },
    dcLimits: {
      input: displayed.input.dcLimit,
      output: displayed.output.dcLimit,
      transfer: displayed.transfer.dcLimit,
    },
    poles: transfer.poles,
    zeros: transfer.zeros,
    roots,
    ...(stages.length ? { stages } : {}),
    separatedPoles: Boolean(analysisOptions.dominantPoleApproximation),
    assumptions,
    portDefinitions: portDefinitions(pipeline.context, transferFunctions),
    equations: [
      ...displayed.input.equations,
      ...displayed.output.equations,
      ...transferFunctions.flatMap((name) => displayed[name === 'Av' ? 'transfer' : DERIVED_TRANSFERS[name]].equations),
      ...roots.map(({ equation }) => equation),
      ...(loop?.ok ? loop.equations : []),
    ],
    details: {
      topology,
      pipeline,
      queries,
      exact,
      approximations,
      system: pipeline.system,
      solution: pipeline.solution,
    },
    netlist,
    smallSignalNetlist: netlist.text,
    // Where each symbol in the equations above came from. The solved primitive
    // set describes the model that produced them, and the conversion set fills
    // in symbols whose own primitive left the model but whose name survived
    // into an equation — a Miller-absorbed feedback capacitor, or an r_o the
    // engine had to keep. See `provenance.js`.
    symbolProvenance: withDerivedProvenance(symbolProvenance(pipeline.exactPrimitives, pipeline.conversion?.primitives,
      noiseProvenancePrimitives(pipeline.noiseSources)), derivedSymbols(pipeline)),
    // Symbols the model stands in for an expression with: a Miller
    // capacitance, `C_{M1,in}`, as the model figure names it. Listed under
    // "Where"; a number for one is its value's at the others'.
    derivedSymbols: derived,
    diagnostics,
    log: [
      diagnostics.logText,
      ...(retainedOutputResistance
        ? ['r_o -> infinity: without r_o, a node has no conducting path (for example, an output driven only by current sources). The analysis kept r_o and applied only its large-r_o limit.']
        : []),
      ...topologyLog,
      ...noiseLog(noise),
    ].filter(Boolean).join('\n'),
  };
}
