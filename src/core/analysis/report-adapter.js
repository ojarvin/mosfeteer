import { OWN, firstDefined } from './shared.js';
import { labelMarkupTex } from '../tex-markup.js';
import { withCommonFactor } from './group.js';
import { analyzeResponse, splitPoles } from './response.js';
import {
  joinProvenanceRenders,
  renderEquation,
  renderEquationWithProvenance,
  renderExpression,
  renderExpressionWithProvenance,
  renderRootEquation,
  renderRootEquationWithProvenance,
  stripProvenanceMarkers,
  structuralKey,
} from './present.js';
import { add, infinity, integer, multiply, polynomialCoefficients, power, rationalFunction, rationalMultiply, symbol } from './rational.js';
import { chooseDefinitions, nameDefinitions, symbolsIn } from './definitions.js';

const QUANTITIES = Object.freeze([
  ['input', 'Zin', 'input-impedance', 'Z_{in}'],
  ['output', 'Zout', 'output-impedance', 'Z_{out}'],
  ['transfer', 'Av', 'voltage-transfer', 'A_v'],
  ['transimpedance', 'Zm', 'transimpedance', 'Z_m'],
  ['transconductance', 'Gm', 'transconductance', 'G_m'],
  ['currentGain', 'Ai', 'current-gain', 'A_i'],
]);

/** Each transfer function's report key and the name its rows go by. */
const TRANSFERS = Object.freeze([
  ['Av', 'transfer', 'voltage gain'],
  ['Zm', 'transimpedance', 'transimpedance'],
  ['Gm', 'transconductance', 'transconductance'],
  ['Ai', 'currentGain', 'current gain'],
]);

const SOURCE_NAMES = Object.freeze({
  Av: ['Av', 'av', 'transfer', 'voltageTransfer', 'voltage-transfer'],
  Zin: ['Zin', 'zin', 'inputImpedance', 'input-impedance'],
  Zout: ['Zout', 'zout', 'outputImpedance', 'output-impedance'],
  Zm: ['transimpedance'],
  Gm: ['transconductance'],
  Ai: ['currentGain'],
});

/** The transfer functions a report shows; one without the list shows A_v. */
function selectedTransfers(report) {
  const names = Array.isArray(report?.transferFunctions) ? report.transferFunctions : ['Av'];
  return TRANSFERS.filter(([name]) => names.includes(name));
}

function asArray(value) {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function unique(values) {
  return [...new Set(values.flatMap(asArray).filter((value) => value !== undefined && value !== null && value !== ''))];
}

function lookup(source, names) {
  if (!source || typeof source !== 'object') return undefined;
  for (const name of names) {
    if (OWN.call(source, name) && source[name] !== undefined && source[name] !== null) return source[name];
  }
  return undefined;
}

function isExpression(value) {
  return value && typeof value === 'object' && typeof value.kind === 'string';
}

function expressionOf(value) {
  if (value === undefined || value === null) return undefined;
  if (value.kind === 'rational') return value;
  if (isExpression(value)) return value;
  if (typeof value === 'object' && OWN.call(value, 'expression')) return value.expression;
  return value;
}

function hasFrequency(value) {
  if (value?.kind === 'rational') return hasFrequency(value.numerator) || hasFrequency(value.denominator);
  if (value?.kind === 'symbol') return value.name === 's' || /(?:^|[^A-Za-z])s(?:[^A-Za-z]|$)/.test(String(value.name || ''));
  if (value?.kind === 'power') return hasFrequency(value.base);
  if (value?.kind === 'add' || value?.kind === 'multiply') {
    const values = value.kind === 'add' ? value.terms : value.factors;
    return values.some(hasFrequency);
  }
  return typeof value === 'string' && /(?:^|[^A-Za-z])s(?:[^A-Za-z]|$)/.test(value);
}

function responseRecord(value) {
  if (value === undefined || value === null) return null;
  if (value.response && typeof value.response === 'object') return responseRecord(value.response);
  if (value.expression && typeof value === 'object' && (value.hasFrequency !== undefined || value.dc || value.poles || value.zeros)) {
    return value;
  }
  const expression = expressionOf(value);
  if (expression === undefined || expression === null) return null;
  if (expression?.kind === 'rational' || isExpression(expression)) return analyzeResponse(expression);
  return { expression, hasFrequency: hasFrequency(expression), poles: [], zeros: [] };
}

function pairFor(source) {
  if (!source) return { selected: null, exact: null, source: null };
  const selectedRaw = firstDefined(
    source.selectedResponse,
    source.selectedResult,
    source.selected,
    source.display,
    source.approximate,
    source.expression !== undefined ? source : undefined,
    isExpression(source) ? source : undefined,
  );
  const exactRaw = firstDefined(
    source.exactResponse,
    source.exactResult,
    source.exact,
    source.exactExpression !== undefined ? { expression: source.exactExpression } : undefined,
    selectedRaw,
  );
  return {
    selected: responseRecord(selectedRaw),
    exact: responseRecord(exactRaw),
    source,
  };
}

function valueKey(value) {
  if (value?.kind === 'rational') return `${value.variable}:${valueKey(value.numerator)}/${valueKey(value.denominator)}`;
  if (value?.kind === 'number') return `n:${value.numerator}/${value.denominator}`;
  if (value?.kind === 'symbol') return `s:${value.name}`;
  if (value?.kind === 'power') return `p:${valueKey(value.base)}^${value.exponent}`;
  if (value?.kind === 'add') return `a:${value.terms.map(valueKey).join(',')}`;
  if (value?.kind === 'multiply') return `m:${value.factors.map(valueKey).join(',')}`;
  return JSON.stringify(value);
}

function sameValue(left, right) {
  if (left === right) return true;
  if (left === undefined || right === undefined || left === null || right === null) return false;
  try {
    return valueKey(left) === valueKey(right);
  } catch {
    return false;
  }
}

function render(value, options) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (value.kind === 'infinity') return renderExpression(value, options);
  if (value.kind === 'rational' || isExpression(value)) return renderExpression(value, options);
  return String(value);
}

function responseExpression(response) {
  return expressionOf(response);
}

function equation(label, expression, approximate = false, options) {
  const body = render(expression, options);
  return body === null ? null : `${label} ${approximate ? '\\approx' : '='} ${body}`;
}

/**
 * The same equation rendered with provenance markers, so the GUI can map a
 * clicked sub-expression back to the devices it came from.
 *
 * This is built here, beside the string it mirrors, for the reason AGENTS.md
 * gives about `equivalenceOptions`: a row rendered anywhere else can have to
 * reproduce this function's label, approximation flag, and equivalence options,
 * and getting any of them wrong fails silently on that row alone.
 */
function equationProvenance(label, expression, approximate = false, options) {
  if (expression === undefined || expression === null || typeof expression === 'string') return undefined;
  if (!(expression.kind === 'infinity' || expression.kind === 'rational' || isExpression(expression))) return undefined;
  // Mirrors `equation()` above exactly, including its relation symbol.
  const { tex, nodes } = renderExpressionWithProvenance(expression, options);
  return { tex: `${label} ${approximate ? '\\approx' : '='} ${tex}`, nodes };
}

function dcValue(limit) {
  if (!limit) return undefined;
  if (limit.value !== undefined && limit.value !== null) return limit.value;
  if (limit.kind === 'zero') return { kind: 'number', numerator: 0n, denominator: 1n };
  if (limit.kind === 'pole' || limit.kind === 'infinite' || limit.kind === 'infinity') {
    const sign = limit.sign ?? limit.coefficient?.sign ?? 1;
    return infinity(sign);
  }
  return undefined;
}

function equivalenceOptions(source, presentation = {}) {
  return {
    ...presentation,
    ...(source?.equivalence ? { equivalence: source.equivalence } : {}),
    ...(source?.equivalences ? { equivalences: source.equivalences } : {}),
  };
}

function dcResult(label, selected, exact, source, presentation = {}) {
  const selectedLimit = selected?.dc || source?.dc;
  const exactLimit = exact?.dc || selectedLimit;
  const selectedValue = dcValue(selectedLimit);
  const exactValue = dcValue(exactLimit);
  if (selectedValue === undefined) {
    return {
      ok: false,
      error: selectedLimit?.kind === 'unknown' ? 'DC limit is unavailable' : 'DC analysis cannot be solved',
    };
  }
  const changed = !sameValue(selectedValue, exactValue);
  const options = equivalenceOptions(source, presentation);
  return {
    ok: true,
    equation: equation(label, selectedValue, changed, options),
    exactEquation: equation(label, exactValue, false, equivalenceOptions(source)),
    equationProvenance: equationProvenance(label, selectedValue, changed, options),
    expression: selectedValue,
    exactExpression: exactValue,
  };
}

function rootValue(root) {
  return firstDefined(root?.root, root?.value, root?.expression, root?.location);
}

/**
 * The provenance render of one pole or zero. It must mirror the
 * `renderRootEquation` call beside it exactly, options included — a pole row
 * rendered under different options can highlight terms the displayed row
 * does not contain.
 */
function rootProvenance(kind, index, value, presentation = {}) {
  if (value === undefined || value === null || typeof value === 'string') return undefined;
  if (!(value.kind === 'infinity' || value.kind === 'rational' || isExpression(value))) return undefined;
  return renderRootEquationWithProvenance(kind === 'poles' ? 'pole' : 'zero', index, value, presentation);
}

function rootsOf(response, kind, presentation = {}, first = 0) {
  const roots = response?.[kind] || [];
  const letter = kind === 'poles' ? 'p' : 'z';
  // A root group with no closed form (a cubic or higher) takes one index per root.
  let next = first;
  const listed = roots.map((root) => {
    const value = rootValue(root);
    const index = next;
    next += value === undefined && root.polynomial?.kind ? Math.max(1, root.order || 1) : 1;
    if (value !== undefined) {
      return {
        ...root,
        index,
        root: value,
        equation: renderRootEquation(kind === 'poles' ? 'pole' : 'zero', index, value, presentation),
        equationProvenance: rootProvenance(kind, index, value, presentation),
      };
    }
    // The roots of a polynomial in s: shown as the equation that they solve.
    if (root.polynomial?.kind) {
      const last = next - 1;
      // The roots of the polynomial, each named: p_0, p_1, p_2 are the roots of ... = 0.
      const names = Array.from({ length: last - index + 1 }, (_, n) => `${letter}_{${index + n}}`).join(', ');
      const are = last > index ? '\\text{ are the roots of }' : '\\text{ is the root of }';
      return { ...root, index, equation: `${names}${are}${renderExpression(root.polynomial, presentation)} = 0`, expression: root.polynomial };
    }
    return { ...root, index, ...(root.equation ? { equation: root.equation.replace(/([pz])_\{?\d+\}?/i, `$1_{${index}}`) } : {}) };
  });
  return withQuadraticPairs(listed, letter, presentation);
}

/**
 * The two roots of one quadratic formula, - then +, get one equation with a
 * plus-minus sign: p_{0,1} = (-B +- sqrt(D)) / (2 A). Each root keeps its
 * own record; the row shows the pair equation one time.
 */
function withQuadraticPairs(roots, letter, presentation) {
  const out = [...roots];
  for (let i = 0; i + 1 < out.length; i++) {
    const [low, high] = [out[i], out[i + 1]];
    if (low.root?.kind !== 'quadratic-formula' || high.root?.kind !== 'quadratic-formula') continue;
    if (low.root.sign >= 0 || high.root.sign <= 0) continue;
    const { sign: _low, ...lowRest } = low.root;
    const { sign: _high, ...highRest } = high.root;
    if (structuralKey(lowRest.numerator?.linear) !== structuralKey(highRest.numerator?.linear)
      || structuralKey(lowRest.discriminant) !== structuralKey(highRest.discriminant)
      || structuralKey(lowRest.denominator) !== structuralKey(highRest.denominator)) continue;
    const both = { ...low.root, sign: 0 };
    const label = `${letter}_{${low.index},${high.index}}`;
    const pair = {
      equation: renderEquation(label, both, presentation),
      equationProvenance: renderEquationWithProvenance(label, both, presentation),
    };
    out[i] = { ...low, pair };
    out[i + 1] = { ...high, pairedWithPrevious: true };
    i++;
  }
  return out;
}

function frequencyResponse(selected, exact, source, presentation = {}) {
  const has = Boolean(firstDefined(
    selected?.hasFrequency,
    exact?.hasFrequency,
    hasFrequency(responseExpression(selected)) || hasFrequency(responseExpression(exact)),
  ));
  if (!has) return null;
  const base = source?.frequencyResponse && typeof source.frequencyResponse === 'object' ? source.frequencyResponse : {};
  return {
    ...base,
    hasFrequency: true,
    expression: responseExpression(selected),
    exactExpression: responseExpression(exact),
    numerator: selected?.numerator,
    denominator: selected?.denominator,
    poles: rootsOf(selected || exact, 'poles', presentation),
    zeros: rootsOf(selected || exact, 'zeros', presentation),
  };
}

function detailsFor(combined, source) {
  const details = [combined?.details, source?.details].filter((value) => value && typeof value === 'object');
  const get = (...names) => firstDefined(...details.map((item) => lookup(item, names)), ...names.map((name) => lookup(source, [name])), ...names.map((name) => lookup(combined, [name])));
  const equations = firstDefined(get('nodeEquations', 'equations'), source?.nodeEquations, combined?.nodeEquations, combined?.equations);
  const solution = get('solution');
  const log = get('log', 'logDetails');
  return {
    ...(equations !== undefined ? { equations, nodeEquations: equations } : {}),
    ...(solution !== undefined ? { solution } : {}),
    ...(log !== undefined ? { log } : {}),
    ...(get('equationCount') !== undefined ? { equationCount: get('equationCount') } : {}),
    ...(get('unknowns', 'nodeUnknowns') !== undefined ? { unknowns: get('unknowns', 'nodeUnknowns'), nodeUnknowns: get('unknowns', 'nodeUnknowns') } : {}),
    ...(get('unknownCount') !== undefined ? { unknownCount: get('unknownCount') } : {}),
  };
}

function childSource(combined, key, quantity) {
  const containers = [combined?.results, combined?.responses, combined?.quantities, combined?.reports, combined];
  const names = SOURCE_NAMES[quantity];
  for (const container of containers) {
    const found = lookup(container, [key, ...names]);
    if (found !== undefined) return found;
  }
  return null;
}

function childMetadata(combined, source, key) {
  const context = combined?.context || {};
  const metadata = {
    target: firstDefined(source?.target, key === 'input' ? context.input : context.output, combined?.target),
    input: firstDefined(source?.input, context.input, combined?.input),
    reference: firstDefined(source?.reference, context.reference, combined?.reference),
  };
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) => value !== undefined && value !== null));
}

function childPairs(combined) {
  return Object.fromEntries(QUANTITIES.filter(([key]) => childKeys(combined).includes(key)).map(([key, quantity]) => {
    const source = childSource(combined, key, quantity);
    return [key, pairFor(source)];
  }));
}

function adaptChild(combined, key, quantity, presentation = {}) {
  const [, , query, labelBase] = QUANTITIES.find(([role]) => role === key);
  const raw = childSource(combined, key, quantity);
  const pair = pairFor(raw);
  const source = pair.source || {};
  const selectedExpression = firstDefined(responseExpression(pair.selected), source.expression);
  const exactExpression = firstDefined(responseExpression(pair.exact), source.exactExpression, selectedExpression);
  const selected = pair.selected || responseRecord(selectedExpression);
  const exact = pair.exact || responseRecord(exactExpression);
  const details = detailsFor(combined, source);
  const failed = source?.ok === false || (!selectedExpression && source?.error);
  const reactive = Boolean(frequencyResponse(selected, exact, source));
  const label = reactive ? `${labelBase}(s)` : labelBase;
  const changed = !sameValue(selectedExpression, exactExpression);
  const renderOptions = equivalenceOptions(source, presentation);
  const result = {
    ...source,
    ok: failed ? false : Boolean(selectedExpression || source?.ok === true),
    query,
    ...childMetadata(combined, source, key),
    ...(selectedExpression !== undefined ? { expression: selectedExpression } : {}),
    ...(exactExpression !== undefined ? { exactExpression } : {}),
    ...(selectedExpression !== undefined ? { equation: equation(label, selectedExpression, changed, renderOptions) } : {}),
    ...(exactExpression !== undefined ? { exactEquation: equation(label, exactExpression, false, equivalenceOptions(source)) } : {}),
    ...(selectedExpression !== undefined
      ? { equationProvenance: equationProvenance(label, selectedExpression, changed, renderOptions) }
      : {}),
    ...details,
    assumptions: unique([combined?.assumptions, source?.assumptions]),
    approximations: unique([combined?.approximations, source?.approximations]),
    dependencies: unique([combined?.dependencies, source?.dependencies]),
    ...(reactive ? { frequencyResponse: frequencyResponse(selected, exact, source, presentation) } : {}),
  };
  if (reactive && key !== 'transfer') delete result.acTransfer;
  if (!reactive) {
    delete result.frequencyResponse;
    delete result.acTransfer;
  }
  if (result.smallSignalNetlist === undefined && combined?.smallSignalNetlist !== undefined) {
    result.smallSignalNetlist = combined.smallSignalNetlist;
  }
  if (key === 'transfer' && reactive && result.expression !== undefined) {
    result.acTransfer = {
      ok: result.ok,
      equation: result.equation,
      exactEquation: result.exactEquation,
      equationProvenance: result.equationProvenance,
      expression: result.expression,
      exactExpression: result.exactExpression,
    };
  }
  if (!result.ok) {
    if (!result.error) result.error = source?.error || combined?.error || `${query} is unavailable`;
    if (result.stage === undefined && combined?.stage !== undefined) result.stage = combined.stage;
    if (result.diagnostics === undefined && combined?.diagnostics !== undefined) result.diagnostics = combined.diagnostics;
  }
  return result;
}

function transferCompanions(combined, children, presentation = {}) {
  const transfer = children.transfer;
  const input = children.input;
  const output = children.output;
  let dcGain = dcResult('A_v(0)', transfer._selected, transfer._exact, transfer._source, presentation);
  // With stages, A_v(0) is the product of their DC gains, so it reads as the stage rows do.
  const stages = combined.stages || [];
  if (dcGain.ok && stages.length >= 2 && stages.every((stage) => stage.gainDc)) {
    const product = stages.map((stage) => stage.gainDc).reduce((a, b) => rationalMultiply(a, b));
    const changed = !sameValue(product, dcGain.exactExpression);
    const options = equivalenceOptions(transfer._source, presentation);
    dcGain = { ...dcGain, equation: equation('A_v(0)', product, changed, options), equationProvenance: equationProvenance('A_v(0)', product, changed, options), expression: product };
  }
  const dcInput = dcResult('Z_{in}(0)', input._selected, input._exact, input._source, presentation);
  const dcOutput = dcResult('Z_{out}(0)', output._selected, output._exact, output._source, presentation);
  for (const [child, value] of [[input, dcInput], [output, dcOutput]]) {
    child[`dc${child === input ? 'Input' : 'Output'}Impedance`] = value;
  }
  for (const [key, , , label] of QUANTITIES.slice(3)) {
    const child = children[key];
    if (child) child.dcValue = dcResult(`${label}(0)`, child._selected, child._exact, child._source, presentation);
  }
  transfer.dcValue = dcGain;
  transfer.dcGain = dcGain;
  transfer.dcInputImpedance = dcInput;
  transfer.dcOutputImpedance = dcOutput;
  return { dcGain, dcInputImpedance: dcInput, dcOutputImpedance: dcOutput };
}

function cleanChild(child) {
  const result = { ...child };
  delete result._selected;
  delete result._exact;
  delete result._source;
  return result;
}

/** Between the roots of one Poles or Zeros row. */
export const ROOT_SEPARATOR = ',\\quad ';

/**
 * One Poles or Zeros row: the roots' own equations shown together. The joined
 * provenance render is kept only when each root has one, so the row's markers
 * can never describe a different string than the one displayed.
 */
function rootRow(roots) {
  // A quadratic pair shows its one plus-minus equation.
  const shown = roots.filter((root) => !root.pairedWithPrevious).map((root) => root.pair || root);
  const equation = shown.map((root) => root.equation).join(ROOT_SEPARATOR);
  const parts = shown.map((root) => root.equationProvenance);
  return {
    ok: true,
    equation,
    roots: true,
    expressions: roots.map((root) => root.root || root.expression).filter((value) => value?.kind),
    ...(parts.every(Boolean) ? { equationProvenance: joinProvenanceRenders(parts, ROOT_SEPARATOR) } : {}),
  };
}

const NOISE_SEPARATOR = ' + ';
const PROVENANCE_SPLIT = '\u0000';

/** A term whose own top level is a sum needs parentheses after a prefix. */
function topLevelSum(value) {
  if (value?.kind === 'add') return true;
  return value?.kind === 'rational' && value.denominator?.kind === 'number'
    && value.denominator.numerator === value.denominator.denominator && value.numerator?.kind === 'add';
}

/**
 * One noise density row: the row's prefix (`4kT` or `1/f`) times one term
 * per generator, kept apart so each device's share stays readable. The
 * provenance render joins the terms' own renders, so it always describes the
 * displayed string.
 */
/** `[base, exponent]` pairs of a product or quotient; numbers stay out. */
function factorPairs(value, sign = 1) {
  if (value?.kind === 'rational') return [...factorPairs(value.numerator, sign), ...factorPairs(value.denominator, -sign)];
  if (value?.kind === 'multiply') return value.factors.flatMap((factor) => factorPairs(factor, sign));
  if (value?.kind === 'power' && Number.isInteger(value.exponent)) return [[value.base, sign * value.exponent]];
  if (value?.kind === 'number') return [];
  return [[value, sign]];
}

function numberFactors(value, sign = 1) {
  if (value?.kind === 'rational') return [...numberFactors(value.numerator, sign), ...numberFactors(value.denominator, -sign)];
  if (value?.kind === 'multiply') return value.factors.flatMap((factor) => numberFactors(factor, sign));
  return value?.kind === 'number' ? [[value, sign]] : [];
}

function quotient(pairs, variable) {
  const side = (wanted) => multiply(pairs.filter(([, exponent]) => Math.sign(exponent) === wanted)
    .map(([base, exponent]) => (Math.abs(exponent) === 1 ? base : power(base, Math.abs(exponent)))));
  return rationalFunction(side(1), side(-1), { variable });
}

/**
 * Split what each term of a noise row shares -- the same load in each
 * denominator, the same gain in each numerator -- out in front of the sum.
 * A sum shown under one name (`definitions.js`) is one factor however each
 * term happens to spell it. Returns null when nothing is shared.
 */
function commonNoiseFactor(terms, presentation) {
  if (terms.length < 2) return null;
  const keyOf = (base) => {
    const key = structuralKey(base);
    const name = base?.kind === 'add' && presentation.definitions?.get?.(key);
    return name ? `name:${name}` : key;
  };
  const exponents = terms.map((term) => {
    const map = new Map();
    for (const [base, exponent] of factorPairs(term)) {
      const key = keyOf(base);
      map.set(key, { base, exponent: (map.get(key)?.exponent || 0) + exponent });
    }
    return map;
  });
  const shared = [];
  for (const [key, { base }] of exponents[0]) {
    const values = exponents.map((map) => map.get(key)?.exponent || 0);
    const exponent = values.every((value) => value > 0) ? Math.min(...values)
      : values.every((value) => value < 0) ? Math.max(...values) : 0;
    if (exponent) shared.push([key, base, exponent]);
  }
  if (!shared.length) return null;
  const variable = terms[0]?.variable || 's';
  const common = quotient(shared.map(([, base, exponent]) => [base, exponent]), variable);
  const rest = exponents.map((map, index) => {
    const pairs = [];
    for (const [key, { base, exponent }] of map) {
      const left = exponent - (shared.find(([sharedKey]) => sharedKey === key)?.[2] || 0);
      if (left) pairs.push([base, left]);
    }
    const coefficient = numberFactors(terms[index]).map(([number, sign]) => (sign > 0 ? number : power(number, -1)));
    const remainder = quotient(pairs, variable);
    return coefficient.length ? rationalFunction(multiply([...coefficient, remainder.numerator]), remainder.denominator, { variable }) : remainder;
  });
  return { common, rest };
}

function carriesAddition(value) {
  switch (value?.kind) {
    case 'add': return true;
    case 'rational': return carriesAddition(value.numerator) || carriesAddition(value.denominator);
    case 'power': return carriesAddition(value.base);
    case 'multiply': return value.factors.some(carriesAddition);
    default: return false;
  }
}

/**
 * A bare reciprocal such as `1/g_{m1}` in front of the sum reads worse than
 * the textbook's one fraction per term. Factor out a shared load or gain
 * (anything carrying a sum), a factor with a numerator of its own, or any
 * shared factor of a flicker row, where it absorbs the 1/f.
 */
function worthFactoring(factored, row) {
  if (!factored) return null;
  const { numerator } = factored.common;
  const unitNumerator = numerator?.kind === 'number' && numerator.numerator === numerator.denominator;
  return row.kind === 'flicker' || carriesAddition(factored.common) || !unitNumerator ? factored : null;
}

function noiseRow(row, presentation = {}) {
  const approximate = row.terms.some(({ expression, exactExpression }) => !sameValue(expression, exactExpression));
  const relation = approximate ? '\\approx' : '=';
  const factored = worthFactoring(commonNoiseFactor(row.terms.map(({ expression }) => expression), presentation), row);
  const shown = factored ? factored.rest : row.terms.map(({ expression }) => expression);
  // A shared factor takes the flicker row's 1/f into its own denominator.
  const merged = factored && row.kind === 'flicker';
  if (merged) {
    factored.common = rationalFunction(factored.common.numerator,
      multiply([factored.common.denominator, symbol('f')]), { variable: factored.common.variable });
  }
  // A lone term after the fractional 1/f prefix can read as one fraction.
  const joiner = row.kind === 'flicker' ? ' \\cdot ' : ' ';
  const prefix = (common) => {
    if (common === null) return row.prefix;
    return merged ? common : `${row.prefix}${joiner}${common}`;
  };
  const wrap = (body, common = null) => (shown.length > 1 || topLevelSum(shown[0])
    ? `${prefix(common)}\\left(${body}\\right)`
    : `${row.prefix}${joiner}${body}`);
  const body = shown.map((expression) => render(expression, presentation)).join(NOISE_SEPARATOR);
  const exactBody = row.terms.map(({ exactExpression }) => render(exactExpression)).join(NOISE_SEPARATOR);
  const commonRender = factored ? renderExpressionWithProvenance(factored.common, presentation) : null;
  // One join keeps node ids unique across the shared factor and the terms.
  const joined = joinProvenanceRenders([
    ...(commonRender ? [commonRender] : []),
    ...shown.map((expression) => renderExpressionWithProvenance(expression, presentation)),
  ], PROVENANCE_SPLIT);
  const pieces = joined.tex.split(PROVENANCE_SPLIT);
  const commonTex = commonRender ? pieces.shift() : null;
  const commonText = factored ? render(factored.common, presentation) : null;
  return {
    ok: true,
    query: `noise-${row.key}`,
    equation: `${row.label} ${relation} ${wrap(body, commonText)}`,
    exactEquation: `${row.label} = ${row.terms.length > 1 ? `${row.prefix}\\left(${exactBody}\\right)` : `${row.prefix}${joiner}${exactBody}`}`,
    equationProvenance: { tex: `${row.label} ${relation} ${wrap(pieces.join(NOISE_SEPARATOR), commonTex)}`, nodes: joined.nodes },
    terms: row.terms,
  };
}

const NOISE_KINDS_ORDER = Object.freeze(['thermal', 'flicker']);

/** A column heading: the density with its row prefix divided out. */
const NOISE_TABLE_HEADERS = Object.freeze({
  thermal: (label) => `\\frac{${label}}{4kT}`,
  flicker: (label) => `f \\cdot ${label}`,
});

/**
 * Each generator's share, one row per device: the terms the summed rows add,
 * set side by side. It lives in the panel only; a drawing takes equations.
 */
function noiseTable(rows, presentation) {
  if (!rows.length) return null;
  const referrals = ['input', 'output'].filter((referral) => rows.some((row) => row.referral === referral));
  const kinds = NOISE_KINDS_ORDER.filter((kind) => rows.some((row) => row.kind === kind));
  const components = [...new Set(rows.flatMap((row) => row.terms.map(({ component }) => component)))];
  const cell = ({ expression }) => ({
    tex: render(expression, presentation),
    provenance: renderExpressionWithProvenance(expression, presentation),
  });
  return {
    title: 'Noise by device',
    group: 'noise',
    result: {
      ok: true,
      table: {
        referrals,
        kinds,
        headers: Object.fromEntries(rows.map((row) => [`${row.referral}-${row.kind}`, NOISE_TABLE_HEADERS[row.kind](row.label)])),
        rows: components.map((component) => ({
          component,
          cells: Object.fromEntries(rows.flatMap((row) => {
            const term = row.terms.find((candidate) => candidate.component === component);
            return term ? [[`${row.referral}-${row.kind}`, cell(term)]] : [];
          })),
        })),
      },
    },
  };
}

function noiseEntries(report, presentation) {
  const rows = report?.noise?.ok ? report.noise.rows : [];
  const table = noiseTable(rows, presentation);
  return [
    ...rows.map((row) => ({ title: row.title, result: noiseRow(row, presentation) })),
    ...(table ? [table] : []),
  ];
}

/** What the quantities are ratios of, named by the nodes they were taken at. */
function portEntry(report) {
  const definitions = Array.isArray(report?.portDefinitions) ? report.portDefinitions : [];
  if (!definitions.length) return null;
  // A definition, not a derived expression: it names nodes rather than device
  // parameters, so there is nothing to trace back to the canvas.
  const lines = definitions.map(({ tex }) => tex);
  return {
    title: 'Ports',
    group: 'ports',
    result: { ok: true, definition: true, lines, equation: lines.join(' \\quad ') },
  };
}

/** Report sections, in order; the panel shows each as one collapsible group. */
export const EQUATION_GROUPS = Object.freeze([
  ['ports', 'Ports'],
  ['impedances', 'Impedances'],
  ['transfers', 'Transfer functions'],
  ['stages', 'Stages'],
  ['loop', 'Loop gain'],
  ['roots', 'Poles and zeros'],
  ['timeConstants', 'Time constants'],
  ['noise', 'Noise'],
  ['definitions', 'Where'],
]);

function equationEntries(reports, report, presentation = {}) {
  const entries = [];
  const ports = portEntry(report);
  if (ports) entries.push(ports);
  const add = (title, result, group) => {
    if (result?.ok && result.equation) entries.push({ title, group, result });
  };
  if (reports.input.frequencyResponse?.hasFrequency) add('AC input impedance', reports.input, 'impedances');
  add('DC input impedance', reports.transfer.dcInputImpedance || reports.input.dcInputImpedance, 'impedances');
  if (reports.output.frequencyResponse?.hasFrequency) add('AC output impedance', reports.output, 'impedances');
  add('DC output impedance', reports.transfer.dcOutputImpedance || reports.output.dcOutputImpedance, 'impedances');
  const transfers = selectedTransfers(report);
  for (const [, key, name] of transfers) {
    const child = reports[key];
    if (!child) continue;
    if (child.frequencyResponse?.hasFrequency) {
      const label = QUANTITIES.find(([role]) => role === key)?.[3] || 'H';
      const rows = fractionRows(label, `AC ${name}`, responseExpression(child._selected) || child.expression, /\\approx/.test(child.equation || ''), presentation);
      if (rows) for (const row of rows) add(row.title, row.result, 'transfers');
      else add(`AC ${name}`, child, 'transfers');
    }
    add(`DC ${name}`, child.dcValue, 'transfers');
  }
  // Each transfer function has its own poles and zeros: a current input or a
  // shorted output terminates the circuit differently. Name whose they are
  // after there is more than one.
  for (const [, key, name] of transfers) {
    const frequency = reports[key]?.frequencyResponse;
    const suffix = transfers.length > 1 ? ` (${name})` : '';
    // With stages, the poles and zeros of A_v are those of the stage rows, each at its node.
    if (key === 'transfer' && (report.stages || []).length >= 2) continue;
    // Two or more poles under the dominant-pole approximation: split, with their condition, as in the stage rows.
    const split = report.separatedPoles && frequency?.expression ? splitPoles(analyzeResponse(frequency.expression), frequency.expression.variable || 's') : null;
    if (split) add(`Poles${suffix}`, splitPoleRow(split, presentation), 'roots');
    else if (frequency?.poles?.length) add(`Poles${suffix}`, rootRow(frequency.poles), 'roots');
    if (frequency?.zeros?.length) add(`Zeros${suffix}`, rootRow(frequency.zeros), 'roots');
  }
  for (const entry of stageEntries(report, presentation)) add(entry.title, entry.result, 'stages');
  // The loop gain where it was broken (loop-gain.js): T, its DC value, an
  // opamp's feedback factor, what the break leaves out; or why the loop
  // does not break there.
  const loop = report.loop;
  if (loop?.ok) {
    // Too large for each symbol: at the Bode sketch's relative values.
    const at = ` at ${loop.element || loop.at}${loop.numeric ? ' (numeric, at the Bode sketch\'s ratios)' : ''}`;
    if (loop.ac?.equation) {
      const name = `${loop.infinite ? 'feedback factor' : 'loop gain'}${at}`;
      const rows = !loop.numeric && !loop.infinite ? fractionRows('T', `AC ${name}`, loop.ac.expression, /\\approx/.test(loop.ac.equation), presentation) : null;
      if (rows) for (const row of rows) add(row.title, row.result, 'loop');
      else add(`AC ${name}`, { ok: true, equation: loop.ac.equation }, 'loop');
    }
    // With loop stages, T(0) is minus the product of their DC gains, so it reads as the stage rows do.
    const loopStages = loop.stages || [];
    if (loop.dc?.equation && !loop.infinite && loopStages.length >= 2 && loopStages.every((stage) => stage.gainDc)) {
      const product = loopStages.map((stage) => stage.gainDc).reduce((a, b) => rationalMultiply(a, b), rationalFunction(integer(-1)));
      const relation = loopStages.some((stage) => stage.assumptions?.length) ? '\\approx' : '=';
      add(`DC loop gain${at}`, pieceRow([`T(0) ${relation} `, { value: product, options: presentation }], [product]), 'loop');
    } else if (loop.dc?.equation) add(`DC ${loop.infinite ? 'feedback factor' : 'loop gain'}${at}`, { ok: true, equation: loop.dc.equation }, 'loop');
    if (loop.infinite) add('Loop gain', { ok: true, equation: 'T = A \\beta \\to \\infty' }, 'loop');
    if (loop.beta) add(`Feedback factor${at}`, { ok: true, equation: loop.beta.equation }, 'loop');
    for (const entry of loopStageEntries(report, presentation)) add(entry.title, entry.result, 'loop');
    if (loop.loading?.length) add('Left out of T', { ok: true, equation: `\\text{the loading of ${loop.loading.join(', ')}: ${loop.loading.length === 1 ? 'it draws' : 'they draw'} current}` }, 'loop');
    // The closed loop split at the same element (the asymptotic gain model):
    // its ideal gain, with the element's control nulled, and what gets
    // through with its gain at zero.
    const split = loop.split;
    if (split) {
      add(`Gain split${at}`, { ok: true, equation: split.identity }, 'loop');
      for (const [part, title] of [[split.ideal, `ideal gain (${loop.element}'s gain infinite)`], [split.direct, `direct feedthrough (${loop.element}'s gain zero)`]]) {
        if (!part) continue;
        if (part.ac?.equation) add(`AC ${title}`, { ok: true, equation: part.ac.equation }, 'loop');
        if (part.dc?.equation) add(`DC ${title}`, { ok: true, equation: part.dc.equation }, 'loop');
      }
    }
  } else if (loop) {
    add('Loop gain', { ok: true, equation: `\\text{${String(loop.error).replace(/[{}\\]/g, '')}}` }, 'loop');
  }
  // The poles' coefficients as time constants (time-constants.js), or why
  // they cannot be had.
  const constants = report.timeConstants;
  if (constants?.ok) {
    for (const row of constants.rows) add(row.title, { ok: true, equation: row.equation }, 'timeConstants');
    if (constants.pairsOmitted) add('Sum over the pairs', { ok: true, equation: '\\text{left out: one solve per pair, so only up to six capacitors}' }, 'timeConstants');
  } else if (constants) {
    add('Time constants', { ok: true, equation: `\\text{${String(constants.error).replace(/[{}\\]/g, '')}}` }, 'timeConstants');
  }
  for (const { title, result } of noiseEntries(report, presentation)) {
    if (result.table) entries.push({ title, group: 'noise', result });
    else add(title, result, 'noise');
  }
  const where = definitionEntry(presentation, report);
  if (where) entries.push(where);
  return entries;
}

/**
 * The "where" block: the model's derived symbols (a Miller capacitance,
 * `C_{M1,in}`, as the model figure draws it), then each named sub-expression
 * one time. It is rendered with the other names (never its own), so a definition can
 * use a smaller one.
 */
function definitionEntry(presentation, report = {}) {
  const named = presentation.named || [];
  const derived = report.derivedSymbols || [];
  if (!named.length && !derived.length) return null;
  const rendered = [...derived.map(({ name, value, selected, tex: shown, equivalences }) => {
    // The engine's identities write it as a textbook does; the provenance
    // render takes them too, so its nodes are the shown line's.
    const options = equivalences ? { ...presentation, equivalences } : presentation;
    const { tex, nodes } = renderExpressionWithProvenance(selected || value, options);
    return { line: `${name} = ${shown || render(selected || value, options)}`, provenance: { tex: `${name} = ${tex}`, nodes } };
  }), ...named.map(({ keys, value, name }) => {
    const definitions = new Map(presentation.definitions);
    for (const key of keys) definitions.delete(key);
    const { tex, nodes } = renderExpressionWithProvenance(value, { ...presentation, definitions });
    return { line: `${name} = ${render(value, { ...presentation, definitions })}`, provenance: { tex: `${name} = ${tex}`, nodes } };
  })];
  const lines = rendered.map(({ line }) => line);
  return {
    title: 'Where',
    group: 'definitions',
    result: {
      ok: true,
      definition: true,
      lines,
      lineProvenance: rendered.map(({ provenance }) => provenance),
      equation: lines.join(' \\quad '),
      // A single definition is shown as an ordinary equation row.
      ...(rendered.length === 1 ? { equationProvenance: rendered[0].provenance } : {}),
    },
  };
}

/** The expressions a displayed row renders. */
/** Whether an expression reads with a minus in front. */
function readsNegative(value) {
  if (value?.kind === 'number') return value.numerator < 0n;
  if (value?.kind === 'multiply') return readsNegative(value.factors[0]);
  return false;
}

/** The factors of a product, or the value as one factor. */
const factorList = (value) => (value?.kind === 'multiply' ? value.factors : [value]);

/** A rational over one as its numerator. */
function plainValue(value) {
  return value?.kind === 'rational' && value.denominator?.kind === 'number' && value.denominator.numerator === value.denominator.denominator ? value.numerator : value;
}

/**
 * A polynomial in s as one row: K (s^n (a_n) + s^{n-1} (a_{n-1}) + ... + (a_0)),
 * highest power first. K holds the factors with no s. The factors with s
 * are multiplied out by powers of s only, so each coefficient a_k keeps its
 * products, with its shared factor taken out (group.js withCommonFactor).
 * The pieces of `pieceRow`.
 */
function powerPieces(polynomial, variable = 's') {
  const factors = factorList(plainValue(polynomial));
  const constant = factors.filter((factor) => !carriesVariable(factor, variable));
  let byPower = new Map([[0, integer(1)]]);
  for (const factor of factors.filter((f) => carriesVariable(f, variable))) {
    const coefficients = polynomialCoefficients(factor, variable);
    if (!coefficients?.length) return null;
    const next = new Map();
    for (const [p, a] of byPower) {
      for (const { power: q, coefficient } of coefficients) {
        const term = multiply(a, coefficient);
        next.set(p + q, next.has(p + q) ? add(next.get(p + q), term) : term);
      }
    }
    byPower = next;
  }
  const powers = [...byPower].filter(([, c]) => !(c?.kind === 'number' && c.numerator === 0n)).sort((a, b) => b[0] - a[0]);
  if (!powers.length) return null;
  const pieces = [];
  const values = [];
  // K factor by factor, each sum in parentheses: never multiplied out.
  const k = constant.filter((factor) => !(factor?.kind === 'number' && factor.numerator === factor.denominator));
  const wrap = k.length > 0 && powers.length > 1;
  for (const factor of k) { pieces.push({ value: factor, paren: true }, ' \\, '); values.push(factor); }
  if (wrap) pieces.push('\\left(');
  powers.forEach(([exponent, raw], index) => {
    const coefficient = withCommonFactor(plainValue(raw));
    const negative = readsNegative(coefficient);
    let value = negative ? multiply(integer(-1), coefficient) : coefficient;
    pieces.push(index ? (negative ? ' - ' : ' + ') : (negative ? '-' : ''));
    // A number goes before the s: 2 s C_M R_M.
    const lead = value?.kind === 'multiply' && value.factors[0]?.kind === 'number' && value.factors[0].denominator === 1n ? value.factors[0] : null;
    if (lead && exponent > 0) {
      pieces.push(`${lead.numerator} \\, `);
      value = value.factors.length === 2 ? value.factors[1] : { ...value, factors: value.factors.slice(1) };
    }
    if (exponent > 0) pieces.push(exponent === 1 ? `${variable} \\, ` : `${variable}^{${exponent}} \\, `);
    const one = value?.kind === 'number' && value.numerator === value.denominator;
    if (!(one && exponent > 0)) pieces.push({ value, paren: exponent > 0 });
    else pieces.push(''); // s alone
    values.push(value);
  });
  if (wrap) pieces.push('\\right)');
  // An s with coefficient 1 leaves its thin space hanging: drop it.
  return { pieces: pieces.map((piece, i) => (typeof piece === 'string' && pieces[i + 1] === '' ? piece.replace(/ \\, $/, '') : piece)), values, count: powers.length };
}

/** The powers of s, numerator and denominator together, from which a transfer function shows as N(s)/D(s). */
const FRACTION_ROW_POWERS = 4;

/**
 * A transfer function as N(s)/D(s), then its numerator and its denominator as
 * rows of their own, each by powers of s (powerPieces): `label`(s) =
 * N_label(s)/D_label(s). Null when the value is no ratio of polynomials in s.
 */
function fractionRows(label, title, value, approximate, presentation = {}) {
  if (value?.kind !== 'rational' || !value.denominator) return null;
  const variable = value.variable || 's';
  const top = powerPieces(value.numerator, variable);
  const bottom = powerPieces(value.denominator, variable);
  if (!top || !bottom || !carriesVariable(value, variable)) return null;
  // A short one (1/(s C), g_m R/(1 + s R C)) reads best as it is: N and D
  // only from two poles, or a pole and a zero, on (four powers of s in all).
  if (top.count + bottom.count < FRACTION_ROW_POWERS) return null;
  const withOptions = (pieces) => pieces.map((piece) => (typeof piece === 'string' ? piece : { ...piece, options: presentation }));
  const n = `N_{${label}}(${variable})`;
  const d = `D_{${label}}(${variable})`;
  return [
    { title, result: { ok: true, definition: true, equation: `${label}(${variable}) ${approximate ? '\\approx' : '='} \\frac{${n}}{${d}}` } },
    { title: `Numerator of ${label}`, result: pieceRow([`${n} = `, ...withOptions(top.pieces)], top.values) },
    { title: `Denominator of ${label}`, result: pieceRow([`${d} = `, ...withOptions(bottom.pieces)], bottom.values) },
  ];
}

/** Split poles (response.js splitPoles) as one row: p_k approximately each value, then the condition. */
function splitPoleRow(values, presentation, first = 0) {
  const pieces = values.flatMap((value, n) => [`${n ? ROOT_SEPARATOR : ''}p_{${first + n}} \\approx `, { value, options: presentation }]);
  pieces.push(` \\quad (${values.map((_, n) => `|p_{${first + n}}|`).join(' \\ll ')})`);
  return { ...pieceRow(pieces, values), roots: true, separated: true };
}

/** Whether a value depends on the frequency variable. */
function carriesVariable(value, variable = 's') {
  if (!value || typeof value !== 'object') return false;
  if (value.kind === 'symbol') return value.name === variable;
  return [...(value.terms || []), ...(value.factors || []), value.base, value.numerator, value.denominator].some((child) => carriesVariable(child, variable));
}

/** The symbol of the impedance at a node: Z_{O1} at V_{O1}, Z_{N13} at N13. */
function nodeImpedanceSymbol(name) {
  const inner = /^V_\{(.+)\}$/.exec(name)?.[1] ?? name;
  return `Z_{${labelMarkupTex(String(inner).replace(/[{}]/g, ''))}}`;
}

/** Whether TeX has a + or - outside its braces and parentheses: a sum, not one named symbol. */
function sumAtTop(tex) {
  let depth = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '{' || c === '(') depth += 1;
    else if (c === '}' || c === ')') depth -= 1;
    else if (depth === 0 && i > 0 && (c === '+' || c === '-')) return true;
  }
  return false;
}

/**
 * A row built from pieces: TeX text, or `{ value, options, paren }` for a
 * value. Each value is rendered with provenance, so the shown equation and
 * its provenance render are one string.
 */
function pieceRow(pieces, expressions) {
  const parts = pieces.map((piece) => {
    if (typeof piece === 'string') return { tex: piece, nodes: [] };
    const rendered = renderExpressionWithProvenance(piece.value, piece.options);
    const paren = piece.paren && piece.value?.kind === 'add' && sumAtTop(stripProvenanceMarkers(rendered.tex));
    return paren ? { tex: `\\left(${rendered.tex}\\right)`, nodes: rendered.nodes } : rendered;
  });
  const joined = joinProvenanceRenders(parts, '');
  return { ok: true, equation: stripProvenanceMarkers(joined.tex), equationProvenance: joined, expressions };
}

/**
 * The rows of a cascade's stages (`report.stages`, topology.js): each
 * stage's gain as its transadmittance times the impedance at its node, the
 * impedance as the branches at the node in parallel, and the poles and
 * zeros at that node; then A_v as the product of the stage gains.
 */
function stageEntries(report, presentation = {}) {
  return cascadeEntries(report.stages || [], presentation, {
    gain: 'A',
    stageTitle: (k, stage) => `Stage ${k}, ${stage.fromName} to ${stage.toName}`,
    total: (at, gains) => ({ title: 'Voltage gain, from the stages', equation: `A_v${at} = ${gains.join(' \\, ')}` }),
  });
}

/**
 * The rows of a loop's stages (`report.loop.stages`): each stage's gain T_k
 * and T = -T_1 T_2 .... The minus sign is there because T = -v_return /
 * v_drive. A node the forward stages show with the same impedance gets no
 * second impedance row.
 */
function loopStageEntries(report, presentation = {}) {
  const shown = new Map((report.stages || []).map((stage) => [stage.toName, stage.impedance]));
  return cascadeEntries(report.loop?.stages || [], presentation, {
    gain: 'T',
    stageTitle: (k, stage) => `Loop stage ${k}, ${stage.fromName} to ${stage.toName}`,
    nodeSuffix: ', in the loop',
    shown,
    total: (at, gains) => ({ title: 'Loop gain, from the stages', equation: `T${at} = -${gains.join(' \\, ')}` }),
  });
}

/**
 * The rows of a cascade: each stage's gain (`gain`_k) as its
 * transadmittance times the impedance at its node, the impedance as the
 * branches at the node in parallel, the poles and zeros at that node, and
 * the total from `total`. A node in `shown` with the same impedance has
 * its rows already.
 */
function cascadeEntries(stages, presentation, { gain: letter, stageTitle, nodeSuffix = '', shown = new Map(), total }) {
  if (stages.length < 2) return [];
  const entries = [];
  const dynamicAll = stages.some((stage) => carriesVariable(stage.impedance) || carriesVariable(stage.transadmittance));
  // Poles and zeros are numbered on from stage to stage: p_0 at the first node, p_1 at the next.
  let pole = 0;
  let zero = 0;
  const count = (roots) => roots.reduce((sum, root) => sum + (root.root === undefined && root.polynomial?.kind ? Math.max(1, root.order || 1) : 1), 0);
  stages.forEach((stage, index) => {
    const k = index + 1;
    const z = nodeImpedanceSymbol(stage.toName);
    const relation = stage.assumptions?.length ? '\\approx' : '=';
    // A stage with no s (a DC circuit) is one equation, with no (s) and (0).
    const dynamic = carriesVariable(stage.impedance) || carriesVariable(stage.transadmittance);
    const at = dynamic ? '(s)' : '';
    const gain = [`${letter}_{${k}}${at} ${relation} `, { value: stage.transadmittance, options: presentation, paren: true }, ` \\, ${z}${at}`];
    if (stage.gainDc) gain.push(dynamic ? `,\\quad ${letter}_{${k}}(0) ${relation} ` : ` ${relation} `, { value: stage.gainDc, options: presentation });
    entries.push({ title: stageTitle(k, stage), result: pieceRow(gain, [stage.transadmittance, ...(stage.gainDc ? [stage.gainDc] : [])]) });
    if (shown.has(stage.toName) && sameValue(shown.get(stage.toName), stage.impedance)) return;
    const node = `${stage.toName}${nodeSuffix}`;
    // A coupled stage's poles and zeros belong to its nodes together, not to its output node.
    const place = stage.coupledNames?.length > 1
      ? `of stage ${k}, at ${stage.coupledNames.slice(0, -1).join(', ')} and ${stage.coupledNames.at(-1)}${nodeSuffix}`
      : `at ${node}`;
    const options = stage.branches?.length > 1
      ? { ...presentation, equivalences: new Map([[structuralKey(stage.impedance), { kind: 'parallel-resistance', proven: true, equivalent: stage.impedance, operands: stage.branches }]]) }
      : presentation;
    // An impedance with no branches to show (a coupled block's) and two poles or more: N(s)/D(s).
    const fraction = !(stage.branches?.length > 1) && dynamic ? fractionRows(z, `Impedance at ${node}`, stage.impedance, relation !== '=', presentation) : null;
    if (fraction) entries.push(...fraction);
    else entries.push({ title: `Impedance at ${node}`,
      result: pieceRow([`${z}${at} ${relation} `, { value: stage.impedance, options }], stage.branches || [stage.impedance]) });
    if (stage.splitPoles?.length) {
      // When the poles are far apart, each pole is a ratio of two coefficients. The row shows this condition.
      entries.push({ title: `Poles ${place}`, result: splitPoleRow(stage.splitPoles, presentation, pole) });
      pole += stage.splitPoles.length;
    } else if (stage.poles?.length) {
      entries.push({ title: `Poles ${place}`, result: rootRow(rootsOf({ poles: stage.poles }, 'poles', presentation, pole)) });
      pole += count(stage.poles);
    }
    if (stage.zeros?.length) {
      // A zero of the current through a Miller bridge belongs to the stage, at no node.
      entries.push({ title: stage.bridgeZero ? `Zeros of stage ${k}${nodeSuffix}` : `Zeros ${place}`, result: rootRow(rootsOf({ zeros: stage.zeros }, 'zeros', presentation, zero)) });
      zero += count(stage.zeros);
    }
  });
  const at = dynamicAll ? '(s)' : '';
  const row = total(at, stages.map((stage, index) => `${letter}_{${index + 1}}${carriesVariable(stage.impedance) || carriesVariable(stage.transadmittance) ? '(s)' : ''}`));
  entries.push({ title: row.title, result: { ok: true, definition: true, equation: row.equation } });
  return entries;
}

function displayedExpressions(result) {
  if (result?.definition) return [];
  if (Array.isArray(result?.terms)) return result.terms.map(({ expression }) => expression);
  if (Array.isArray(result?.expressions)) return result.expressions;
  return result?.expression?.kind ? [result.expression] : [];
}

function renderedText(adapted) {
  return (adapted.equationEntries || []).flatMap(({ result }) => [
    result.equation || '',
    ...(result.table?.rows || []).flatMap(({ cells }) => Object.values(cells).map(({ tex }) => tex)),
  ]).join('\n');
}

/**
 * Name large or recurring sub-expressions (`definitions.js`). A first pass
 * with placeholder names finds which candidates actually render -- a proven
 * product or parallel form can show different operands than the solved
 * expression holds -- then the survivors are numbered in reading order.
 */
function presentationWithDefinitions(report, plain) {
  const rows = plain.equationEntries.map(({ result }) => displayedExpressions(result)).filter((row) => row.length);
  const variable = report?.details?.pipeline?.context?.variable || 's';
  const chosen = chooseDefinitions(rows, { variable });
  if (!chosen.length) return null;
  const trial = chosen.map((entry, index) => ({ ...entry, placeholder: `\\mathrm{def${index}}` }));
  const trialMap = new Map(trial.flatMap(({ keys, placeholder }) => keys.map((key) => [key, placeholder])));
  const trialText = renderedText(buildAdapted(report, { definitions: trialMap }));
  // A definition shown only inside another shown one still counts.
  let used = trial.filter(({ placeholder }) => trialText.includes(placeholder));
  for (let changed = true; changed;) {
    changed = false;
    for (const candidate of trial) {
      if (used.includes(candidate)) continue;
      const inside = used.some(({ value, keys }) => {
        const definitions = new Map(trialMap);
        for (const key of keys) definitions.delete(key);
        return render(value, { definitions }).includes(candidate.placeholder);
      });
      if (inside) { used.push(candidate); changed = true; }
    }
  }
  if (!used.length) return null;
  used = used.sort((left, right) => {
    const at = (entry) => {
      const index = trialText.indexOf(entry.placeholder);
      return index < 0 ? Infinity : index;
    };
    return at(left) - at(right);
  });
  const named = nameDefinitions(used, { variable, takenSymbols: symbolsIn(rows.flat()) });
  return { definitions: new Map(named.flatMap(({ keys, name }) => keys.map((key) => [key, name]))), named };
}

/** Report keys to adapt: the three always solved, and each derived transfer requested. */
function childKeys(report) {
  const derived = selectedTransfers(report).map(([, key]) => key).filter((key) => key !== 'transfer');
  return ['input', 'output', 'transfer', ...derived];
}

/**
 * Convert one exact/selected v2 response set into the legacy child reports.
 * `options.nameSubexpressions` shows large or recurring sums as named symbols
 * with a "where" block (`definitions.js`); exact equations stay whole.
 */
export function adaptCombinedReport(report, options = {}) {
  if (!report || typeof report !== 'object') {
    return { query: 'combined', ok: false, complete: false, error: 'analysis report is required', reports: {} };
  }
  const plain = buildAdapted(report);
  if (!options.nameSubexpressions || !plain.ok) return plain;
  const presentation = presentationWithDefinitions(report, plain);
  return presentation ? buildAdapted(report, presentation) : plain;
}

function buildAdapted(report, presentation = {}) {
  const pairs = childPairs(report);
  const children = {};
  for (const [key, quantity] of QUANTITIES) {
    if (!childKeys(report).includes(key)) continue;
    const child = adaptChild(report, key, quantity, presentation);
    children[key] = child;
  }
  for (const key of Object.keys(children)) {
    children[key]._selected = pairs[key].selected;
    children[key]._exact = pairs[key].exact;
    children[key]._source = pairs[key].source;
  }
  const companions = transferCompanions(report, children, presentation);
  const cleaned = Object.fromEntries(Object.entries(children).map(([key, child]) => [key, cleanChild(child)]));
  const details = detailsFor(report, report);
  const reports = { ...cleaned };
  // The loop gain, for the Bode tab: its exact coefficients and roots.
  if (report.loop?.ok) {
    reports.loop = { ok: true, query: 'loop-gain', exact: report.loop.exact, poles: report.loop.poles || [], zeros: report.loop.zeros || [], element: report.loop.element, at: report.loop.at, infinite: report.loop.infinite, numeric: !!report.loop.numeric,
      ...(report.loop.numeric ? { parameters: report.loop.parameters || Object.keys(report.loop.values || {}), provenance: report.loop.provenance || {}, outputComponents: report.loop.outputComponents || [] } : {}) };
  }
  const entries = equationEntries(reports, report, presentation);
  const successful = Object.values(reports).filter((child) => child.ok);
  const context = report.context || {};
  const inputPort = firstDefined(context.input);
  const outputPort = firstDefined(context.output);
  const referencePort = firstDefined(context.reference);
  const base = {
    ...report,
    query: 'combined',
    ok: successful.length > 0,
    complete: successful.length === Object.keys(reports).length,
    reports,
    // Port metadata is distinct from the solved impedance and transfer rows.
    input: inputPort,
    output: outputPort,
    reference: referencePort,
    inputPort,
    outputPort,
    referencePort,
    inputImpedance: reports.input,
    outputImpedance: reports.output,
    voltageTransfer: reports.transfer,
    target: firstDefined(report.target, outputPort, reports.output.target, reports.transfer.target),
    ...companions,
    assumptions: unique([report.assumptions, ...Object.values(reports).map((child) => child.assumptions),
      // A row of separated poles is the dominant-pole approximation.
      entries.some((entry) => entry.result?.separated) ? ['dominant-pole approximation'] : []]),
    approximations: unique([report.approximations, ...Object.values(reports).map((child) => child.approximations)]),
    dependencies: unique([report.dependencies, ...Object.values(reports).map((child) => child.dependencies)]),
    ...details,
    equationEntries: entries,
    equationOrder: entries.map(({ title }) => title),
    ...(report.loop && !report.loop.ok ? { loopError: report.loop.error } : {}),
    smallSignalNetlist: firstDefined(report.smallSignalNetlist, reports.transfer.smallSignalNetlist, reports.output.smallSignalNetlist, reports.input.smallSignalNetlist),
  };
  if (reports.transfer.frequencyResponse) base.frequencyResponse = reports.transfer.frequencyResponse;
  else delete base.frequencyResponse;
  if (reports.transfer.frequencyResponse?.hasFrequency && reports.transfer.expression) {
    base.acTransfer = {
      ok: reports.transfer.ok,
      equation: reports.transfer.equation,
      exactEquation: reports.transfer.exactEquation,
      expression: reports.transfer.expression,
      exactExpression: reports.transfer.exactExpression,
    };
  } else delete base.acTransfer;
  return base;
}
