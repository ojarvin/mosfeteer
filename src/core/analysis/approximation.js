import { cancelParameterFactors } from './compact.js';
import {
  add,
  equals,
  expressionSymbols,
  integer,
  multiply,
  polynomialCoefficients,
  power,
  rationalFunction,
  substituteRational,
} from './rational.js';

const ZERO = integer(0);

/** The transistors of `options.devices` in name order: each one's symbols
 *  (`gm`, `gmb`, `ro`) and the assumptions selected for it. */
function deviceRecords(options) {
  return Object.values(options.devices || {}).sort((left, right) => left.id.localeCompare(right.id));
}

function rationalEqual(left, right) {
  return left.variable === right.variable
    && equals(left.numerator, right.numerator)
    && equals(left.denominator, right.denominator);
}

function leadingExpression(value, scales) {
  if (value.kind === 'number') return { degree: 0, expression: value };
  if (value.kind === 'symbol') return {
    degree: scales.get(value.name) || 0,
    expression: value,
    supported: true,
  };
  if (value.kind === 'power') {
    const base = leadingExpression(value.base, scales);
    if (base.supported === false) return base;
    return {
      degree: base.degree * value.exponent,
      expression: power(base.expression, value.exponent),
      supported: true,
    };
  }
  if (value.kind === 'multiply') {
    const parts = value.factors.map((factor) => leadingExpression(factor, scales));
    if (parts.some((part) => part.supported === false)) return { supported: false };
    return {
      degree: parts.reduce((sum, part) => sum + part.degree, 0),
      expression: multiply(parts.map((part) => part.expression)),
      supported: true,
    };
  }
  if (value.kind === 'add') {
    const parts = value.terms.map((term) => leadingExpression(term, scales));
    if (parts.some((part) => part.supported === false)) return { supported: false };
    const degree = Math.max(...parts.map((part) => part.degree));
    const expression = add(parts.filter((part) => part.degree === degree).map((part) => part.expression));
    if (equals(expression, ZERO)) return { supported: false };
    return { degree, expression, supported: true };
  }
  return { supported: false };
}

function leadingRational(current, scales) {
  const numerator = leadingExpression(current.numerator, scales);
  const denominator = leadingExpression(current.denominator, scales);
  if (numerator.supported === false || denominator.supported === false) return null;
  return rationalFunction(numerator.expression, denominator.expression, { variable: current.variable });
}

function monomial(value) {
  const result = new Map();
  for (const factor of value.kind === 'multiply' ? value.factors : [value]) {
    if (factor.kind === 'number') {
      // A sign or a number changes no order of size: g_m2 r_o5 is negligible
      // beside a larger product also when it is subtracted.
      continue;
    }
    const base = factor.kind === 'power' ? factor.base : factor;
    const exponent = factor.kind === 'power' ? factor.exponent : 1;
    // Reciprocals count: an admittance sum is where `g_m r_o >> 1` says that
    // 1/r_o is negligible beside g_m, which is what makes a parallel
    // combination collapse onto its smallest impedance.
    if (base.kind !== 'symbol') return null;
    result.set(base.name, (result.get(base.name) || 0) + exponent);
  }
  return result;
}

function monomialTerms(value) {
  // A factored positive sum, for example ro2*(gm1+gm2), can dominate 1 just
  // like either summand. Inspect a bounded expansion for comparison only;
  // preserve the useful original factors in the resulting expression.
  function expand(node) {
    if (node.kind === 'add') return node.terms.flatMap(expand);
    if (node.kind !== 'multiply') return [node];
    let terms = [integer(1)];
    for (const factor of node.factors) {
      const choices = expand(factor);
      if (terms.length * choices.length > 64) throw new RangeError('intrinsic product comparison limit');
      terms = terms.flatMap((term) => choices.map((choice) => multiply(term, choice)));
    }
    return terms;
  }
  // A ratio over one product (1/g_m, r_o/1) compares as that product to the power -1.
  if (value?.kind === 'rational') {
    const bottom = value.denominator?.kind === 'multiply' ? value.denominator.factors : [value.denominator];
    if (!bottom.every((factor) => factor?.kind === 'symbol' || factor?.kind === 'number' || (factor?.kind === 'power' && factor.base?.kind === 'symbol'))) return null;
    value = multiply(value.numerator, ...bottom.map((factor) => power(factor, -1)));
  }
  try {
    const terms = expand(value);
    if (terms.length > 64) return null;
    const powers = terms.map(monomial);
    return powers.every(Boolean) ? powers : null;
  } catch { return null; }
}

/** The set of powers of the frequency variable a polynomial actually carries,
 * or null when it is not a polynomial in it. */
function frequencyPowers(value, variable) {
  const coefficients = polynomialCoefficients(value, variable);
  return coefficients ? new Set(coefficients.map((entry) => entry.power)) : null;
}

/** Dropping subleading terms inside a difference can annihilate one whole
 * coefficient of `s` — two products that differed only by the dropped terms
 * become equal and cancel. The reduced expression can then claim a pole or
 * zero at the origin the circuit does not have, so a reduction that loses a
 * power of `s` is not a valid approximation of this expression. */
function retainsFrequencyPowers(before, after, variable) {
  const original = frequencyPowers(before, variable);
  const reduced = frequencyPowers(after, variable);
  if (!original || !reduced) return true;
  return [...original].every((power) => reduced.has(power));
}

/** The devices whose `g_m r_o` the current selection licenses, and each
 * product of one device's `g_m` with another's `r_o` that follows from it. */
function intrinsicPairs(records) {
  const selected = records.filter((device) => device.highIntrinsicGain && !device.neglectChannelLengthModulation);
  // The textbook gm*ro assumption covers interactions between the selected
  // devices as well (for example a cascode's gm2*ro1). External resistances are not
  // output-resistance symbols, so gm*RS and gm*RD remain independent.
  return selected.flatMap(({ id, gm }) => selected.map(({ ro }) => ({ device: id, gm, ro })));
}

/**
 * Whether `large` exceeds `small` by a product of those pairs -- the one test
 * behind each `g_m r_o >> 1` simplification. It drops a subleading term from
 * a sum here, and in `topology.js` it drops the branch of a parallel
 * combination that the smallest branch swamps.
 */
function dominates(largeTerms, smallTerms, pairs) {
  if (!largeTerms || !smallTerms) return { dominated: false, devices: [] };
  const usedHere = new Set();
  const dominated = smallTerms.every((lower) => largeTerms.some((higher) => {
    const ratio = new Map(higher);
    for (const [name, exponent] of lower) {
      if ((ratio.get(name) || 0) < exponent) return false;
      // A reciprocal (exponent -1) is not in the larger term: its count starts at 0.
      ratio.set(name, (ratio.get(name) || 0) - exponent);
    }
    const devices = [];
    for (const pair of pairs) {
      const count = Math.min(ratio.get(pair.gm) || 0, ratio.get(pair.ro) || 0);
      if (!count) continue;
      ratio.set(pair.gm, ratio.get(pair.gm) - count);
      ratio.set(pair.ro, ratio.get(pair.ro) - count);
      devices.push(pair.device);
    }
    if (!devices.length || [...ratio.values()].some((exponent) => exponent !== 0)) return false;
    devices.forEach((id) => usedHere.add(id));
    return true;
  }));
  return { dominated, devices: dominated ? [...usedHere] : [] };
}

/**
 * Public form of that test for two whole expressions: is `small` negligible
 * beside `large` under the selected `g_m r_o >> 1`? Returns the devices whose
 * assumption was used, so the caller can list them.
 */
export function intrinsicallyDominates(large, small, options = {}) {
  const pairs = intrinsicPairs(deviceRecords(options));
  return dominates(monomialTerms(large), monomialTerms(small), pairs);
}

function intrinsicProductReduction(current, records) {
  const pairs = intrinsicPairs(records);
  if (!pairs.length) return { selected: current, assumptions: [] };
  const reduced = reduceIntrinsicProducts(current, pairs);
  if (tendsTo(reduced.selected, current, pairs)) return reduced;
  // The leading terms canceled each other in part: what was dropped counts.
  // That is an expression with a factor common to its two sides: a
  // difference of products. Without the factor it can reduce.
  const canceled = cancelParameterFactors(current);
  const second = reduceIntrinsicProducts(canceled, pairs);
  return tendsTo(second.selected, current, pairs) ? second : { selected: current, assumptions: [] };
}

/** How large a g_m r_o the check of an approximation takes, and how near the
 *  approximation must then be. A term dropped correctly is smaller than its
 *  neighbor by one g_m r_o or more, 1e12 here. */
const CHECK_SCALE = 10n ** 6n;
const CHECK_TOLERANCE = 1e-3;
/** A frequency below each pole and zero of the check's numbers. */
const CHECK_LOW_FREQUENCY = [1n, 10n ** 200n];

/** An expression as an exact fraction [n, d], each symbol one too. */
function fractionAt(value, numberOf) {
  const product = ([a, b], [c, d]) => [a * c, b * d];
  switch (value.kind) {
    case 'number': return [value.numerator, value.denominator];
    case 'symbol': return numberOf(value.name);
    case 'power': {
      const [n, d] = fractionAt(value.base, numberOf);
      const exponent = BigInt(Math.abs(value.exponent));
      return value.exponent < 0 ? [d ** exponent, n ** exponent] : [n ** exponent, d ** exponent];
    }
    case 'multiply': return value.factors.map((factor) => fractionAt(factor, numberOf)).reduce(product);
    case 'add': return value.terms.map((term) => fractionAt(term, numberOf))
      .reduce(([a, b], [c, d]) => (b === d ? [a + c, b] : [a * d + c * b, b * d]));
    case 'rational': {
      const [n, d] = fractionAt(value.denominator, numberOf);
      return product(fractionAt(value.numerator, numberOf), [d, n]);
    }
    default: throw new TypeError(`no value for ${value.kind}`);
  }
}

/** Whether `approximate` tends to `exact` as each g_m r_o of `pairs` grows:
 *  the two where they are large, at a frequency near DC and at a usual one. A
 *  load capacitance alone sets the value above the poles: an error in the
 *  resistances shows only near DC. */
function tendsTo(approximate, exact, pairs) {
  if (rationalEqual(approximate, exact)) return true;
  const large = new Set(pairs.flatMap(({ gm, ro }) => [gm, ro]));
  const names = [...expressionSymbols(exact, null)].sort();
  const numbers = new Map(names.map((name, i) => {
    const own = BigInt(101 + (i * 37) % 97);
    return [name, [large.has(name) ? own * CHECK_SCALE : own, 1n]];
  }));
  const scale = BigInt(1 / CHECK_TOLERANCE);
  const magnitude = (n) => (n < 0n ? -n : n);
  const near = (numberOf) => {
    const [an, ad] = fractionAt(approximate, numberOf);
    const [en, ed] = fractionAt(exact, numberOf);
    const [a, e] = [an * ed, en * ad];
    if (e === 0n || ad === 0n || ed === 0n) return a === e;
    return magnitude(a - e) * scale <= magnitude(e);
  };
  const variable = exact.variable || 's';
  return near((name) => numbers.get(name))
    && (!numbers.has(variable) || near((name) => (name === variable ? CHECK_LOW_FREQUENCY : numbers.get(name))));
}

function reduceIntrinsicProducts(current, pairs) {
  const used = new Set();
  function reduce(value) {
    if (value.kind === 'multiply') return multiply(value.factors.map(reduce));
    if (value.kind === 'power') return power(reduce(value.base), value.exponent);
    if (value.kind !== 'add') return value;
    const terms = value.terms.map(reduce);
    const powers = terms.map(monomialTerms);
    return add(terms.filter((_, i) => !powers.some((higherTerms, j) => {
      if (i === j) return false;
      const { dominated, devices } = dominates(higherTerms, powers[i], pairs);
      devices.forEach((id) => used.add(id));
      return dominated;
    })));
  }
  const numerator = reduce(current.numerator);
  const denominator = reduce(current.denominator);
  // Leading terms can cancel in an unreduced global expression. Keep the
  // exact value here; the topological path can still simplify its local Gm
  // and load branches without that cancellation.
  if (equals(denominator, ZERO)) return { selected: current, assumptions: [] };
  const variable = current.variable || 's';
  if (!retainsFrequencyPowers(current.numerator, numerator, variable)
      || !retainsFrequencyPowers(current.denominator, denominator, variable)) {
    return { selected: current, assumptions: [] };
  }
  const selected = rationalFunction(numerator, denominator, { variable: current.variable });
  return { selected, assumptions: [...used].map((id) => `g_m r_o >> 1 (${id})`) };
}

/**
 * Apply the selected post-solve assumptions to a canonical rational
 * expression. `options.devices` names each transistor's symbols and says
 * which assumptions hold for it.
 */
export function applyApproximations(input, options = {}) {
  const exact = input?.kind === 'rational'
    ? input
    : rationalFunction(input, integer(1), { variable: options.variable || 's', ...(options.rational || {}) });
  let selected = exact;
  const assumptions = [];
  const records = deviceRecords(options);

  for (const { id, gmb } of records.filter((device) => device.neglectBodyEffect)) {
    const next = substituteRational(selected, new Map([[gmb, ZERO]]));
    if (rationalEqual(next, selected)) continue;
    selected = next;
    assumptions.push(`g_mb = 0 (${id})`);
  }

  // `r_o -> infinity` (ignore channel-length modulation) keeps the leading
  // terms in the flagged devices' own `r_o`, the only growing symbols here.
  const infinite = records.filter((device) => device.neglectChannelLengthModulation);
  if (infinite.length) {
    const before = selected;
    const next = leadingRational(before, new Map(infinite.map(({ ro }) => [ro, 1])));
    if (next && !rationalEqual(next, before)) {
      selected = next;
      for (const { id, ro } of infinite) {
        const local = leadingRational(before, new Map([[ro, 1]]));
        if (local && !rationalEqual(local, before)) assumptions.push(`r_o -> infinity (${id})`);
      }
    }
  }

  const products = intrinsicProductReduction(selected, records);
  if (!rationalEqual(products.selected, selected)) {
    selected = products.selected;
    assumptions.push(...products.assumptions);
  }

  return Object.freeze({
    exact,
    selected,
    changed: !rationalEqual(exact, selected),
    assumptions: Object.freeze(assumptions),
  });
}
