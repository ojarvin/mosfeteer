/**
 * Cancel a common polynomial factor from a rational function's numerator and
 * denominator. `rationalFunction` removes only common monomial content, so a
 * factor such as `s (C_L + C_M) r_o5 r_o10 + r_o5 + r_o10` left behind by a
 * block-wise solve inflates the apparent order (and the reported poles).
 *
 * Both sides are expanded into sparse integer polynomials. A cheap modular
 * check (random values for each symbol except the frequency variable, then a
 * univariate GCD over GF(p)) screens out the common case of no shared
 * frequency-dependent factor. Only then does an exact multivariate GCD
 * (recursive primitive PRS) run, and the result is verified by exact
 * division. Each stage is bounded; on any limit the value is returned
 * unchanged, so this is purely an exact simplification.
 */
import { add, integer, isZero, multiply, polynomialCoefficients, power, rationalFunction, symbol } from './rational.js';

const MAX_TERMS = 3000;
const MAX_WORK = 3_000_000;
const PRIME = 2147483647n;

class WorkLimit extends Error {}

// A monomial's key is its exponents, one character code each: the key of a
// product is made in one call, and no text is split to read it.
const MAX_EXPONENT = 0xd7ff;

/** The key of an exponent vector. A larger exponent is past the work limit. */
function exponentKey(exponents) {
  for (const e of exponents) if (e > MAX_EXPONENT) throw new WorkLimit();
  return String.fromCharCode(...exponents);
}

/** The exponent vector of a key. */
function keyExponents(key) {
  const out = new Array(key.length);
  for (let i = 0; i < key.length; i++) out[i] = key.charCodeAt(i);
  return out;
}

function bigGcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) [x, y] = [y, x % y];
  return x;
}

function modInverse(value, prime) {
  let [a, m, x0, x1] = [((value % prime) + prime) % prime, prime, 0n, 1n];
  if (a === 0n) throw new RangeError('no inverse');
  let b = m;
  while (a > 1n) {
    const q = a / b;
    [a, b] = [b, a % b];
    [x0, x1] = [x1 - q * x0, x0];
  }
  return ((x1 % prime) + prime) % prime;
}

/* Sparse polynomial: Map<exponentKey, bigint>, exponents over `vars`. */

function makeContext(vars, work) {
  const n = vars.length;
  const zeroKey = '\0'.repeat(n);
  const limit = work.limit || MAX_WORK;
  const maxTerms = MAX_TERMS * 4 * Math.max(1, limit / MAX_WORK);
  // Keys recur throughout the arithmetic: parse each after. Callers that
  // change an exponent vector copy it first.
  const parsed = new Map();
  const parse = (key) => {
    let exponents = parsed.get(key);
    if (!exponents) {
      exponents = keyExponents(key);
      if (parsed.size < 200000) parsed.set(key, exponents);
    }
    return exponents;
  };
  const tick = (amount = 1) => {
    work.used += amount;
    if (work.used > limit) throw new WorkLimit();
  };
  const addTerm = (map, key, coefficient) => {
    const next = (map.get(key) || 0n) + coefficient;
    if (next === 0n) map.delete(key);
    else map.set(key, next);
  };
  const product = new Array(n);
  const mul = (a, b) => {
    tick(a.size * b.size);
    const out = new Map();
    for (const [ka, ca] of a) {
      const ea = parse(ka);
      for (const [kb, cb] of b) {
        const eb = parse(kb);
        for (let i = 0; i < n; i++) product[i] = ea[i] + eb[i];
        addTerm(out, exponentKey(product), ca * cb);
      }
    }
    if (out.size > maxTerms) throw new WorkLimit();
    return out;
  };
  /** `a` + scale * `b`, added into `a` in place: `a` is the caller's own. */
  const sumInto = (a, b, scale = 1n) => {
    tick(a.size + b.size);
    for (const [k, c] of b) addTerm(a, k, c * scale);
    return a;
  };
  const constant = (c) => (c === 0n ? new Map() : new Map([[zeroKey, c]]));
  const shiftVar = (a, index, amount) => {
    const out = new Map();
    for (const [k, c] of a) {
      const e = [...parse(k)];
      e[index] += amount;
      out.set(exponentKey(e), c);
    }
    return out;
  };
  // Lexicographic comparison of exponent vectors.
  const compare = (x, y) => {
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  };
  const leading = (a) => {
    let best = null;
    for (const [k, c] of a) {
      const e = parse(k);
      if (!best || compare(e, best.e) > 0) best = { e, c };
    }
    return best;
  };
  /** Exact multivariate division, or null when `b` does not divide `a`. */
  const divide = (a, b) => {
    if (!b.size) throw new RangeError('division by zero polynomial');
    const lb = leading(b);
    const rest = new Map(a);
    const quotient = new Map();
    while (rest.size) {
      tick(b.size);
      const la = leading(rest);
      if (la.e.some((e, i) => e < lb.e[i]) || la.c % lb.c !== 0n) return null;
      const term = new Map([[exponentKey(la.e.map((e, i) => e - lb.e[i])), la.c / lb.c]]);
      addTerm(quotient, [...term.keys()][0], [...term.values()][0]);
      sumInto(rest, mul(term, b), -1n);
    }
    return quotient;
  };
  const degreeIn = (a, index) => {
    let degree = -1;
    for (const k of a.keys()) degree = Math.max(degree, parse(k)[index]);
    return degree;
  };
  /** Coefficients of `a` as a univariate polynomial in variable `index`. */
  const coefficientsIn = (a, index) => {
    const out = new Map();
    for (const [k, c] of a) {
      const e = [...parse(k)];
      const d = e[index];
      e[index] = 0;
      if (!out.has(d)) out.set(d, new Map());
      out.get(d).set(exponentKey(e), c);
    }
    return out;
  };
  const integerContent = (a) => {
    let g = 0n;
    for (const c of a.values()) g = bigGcd(g, c);
    return g;
  };
  const normalizeSign = (a) => {
    const lead = leading(a);
    if (lead && lead.c < 0n) {
      const out = new Map();
      for (const [k, c] of a) out.set(k, -c);
      return out;
    }
    return a;
  };

  /** GCD of polynomials involving only variables index..n-1. */
  function gcd(a, b, index) {
    tick();
    if (!a.size) return normalizeSign(b);
    if (!b.size) return normalizeSign(a);
    if (index >= n) return constant(bigGcd(integerContent(a), integerContent(b)));
    const da = degreeIn(a, index);
    const db = degreeIn(b, index);
    if (da <= 0 && db <= 0) return gcd(a, b, index + 1);
    const contentA = contentIn(a, index);
    const contentB = contentIn(b, index);
    const content = gcd(contentA, contentB, index + 1);
    let p = divide(a, contentA);
    let q = divide(b, contentB);
    if (!p || !q) throw new WorkLimit();
    if (degreeIn(p, index) < degreeIn(q, index)) [p, q] = [q, p];
    while (q.size && degreeIn(q, index) > 0) {
      const r = pseudoRemainder(p, q, index);
      p = q;
      q = r.size ? primitivePart(r, index) : r;
    }
    // A nonzero constant (in this variable) remainder means coprime here.
    const g = q.size ? constant(1n) : primitivePart(p, index);
    const result = mul(content, g);
    return normalizeSign(result);
  }
  function contentIn(a, index) {
    let g = new Map();
    for (const coefficient of coefficientsIn(a, index).values()) {
      g = gcd(g, coefficient, index + 1);
      if (g.size === 1 && g.has(zeroKey) && (g.get(zeroKey) === 1n || g.get(zeroKey) === -1n)) break;
    }
    return g;
  }
  function primitivePart(a, index) {
    const content = contentIn(a, index);
    const out = divide(a, content);
    if (!out) throw new WorkLimit();
    return normalizeSign(out);
  }
  function pseudoRemainder(a, b, index) {
    const db = degreeIn(b, index);
    const lcB = coefficientsIn(b, index).get(db);
    let rest = a;
    let da = degreeIn(rest, index);
    while (rest.size && da >= db) {
      const lcA = coefficientsIn(rest, index).get(da);
      rest = sumInto(mul(lcB, rest), mul(shiftVar(lcA, index, da - db), b), -1n);
      da = degreeIn(rest, index);
    }
    return rest;
  }

  return { gcd, divide, degreeIn, parse, coefficientsIn, zeroKey, primitivePart, pseudoRemainder };
}

/** Expand an expression into sparse rational terms: Map<symbolPowers, [num, den]>. */
function expand(value, work) {
  const limit = work.limit || MAX_WORK;
  const tick = () => {
    work.used += 1;
    if (work.used > limit) throw new WorkLimit();
  };
  const monomialKey = (powers) => [...powers.entries()].filter(([, e]) => e).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([s, e]) => `${s}^${e}`).join('*');
  const one = () => new Map([['', { powers: new Map(), num: 1n, den: 1n }]]);
  const addInto = (out, term) => {
    const key = monomialKey(term.powers);
    const existing = out.get(key);
    if (!existing) { out.set(key, term); return; }
    const num = existing.num * term.den + term.num * existing.den;
    const den = existing.den * term.den;
    if (num === 0n) out.delete(key);
    else { const g = bigGcd(num, den); out.set(key, { powers: existing.powers, num: num / g, den: den / g }); }
  };
  const product = (a, b) => {
    const out = new Map();
    for (const ta of a.values()) for (const tb of b.values()) {
      tick();
      const powers = new Map(ta.powers);
      for (const [s, e] of tb.powers) powers.set(s, (powers.get(s) || 0) + e);
      const num = ta.num * tb.num;
      const den = ta.den * tb.den;
      const g = bigGcd(num, den) || 1n;
      addInto(out, { powers, num: num / g, den: den / g });
    }
    if (out.size > MAX_TERMS) throw new WorkLimit();
    return out;
  };
  function walk(node) {
    tick();
    if (node.kind === 'number') {
      return node.numerator === 0n ? new Map() : new Map([['', { powers: new Map(), num: node.numerator, den: node.denominator }]]);
    }
    if (node.kind === 'symbol') {
      return new Map([[`${node.name}^1`, { powers: new Map([[node.name, 1]]), num: 1n, den: 1n }]]);
    }
    if (node.kind === 'power') {
      if (!Number.isInteger(node.exponent) || node.exponent < 0) throw new WorkLimit();
      const base = walk(node.base);
      // A monomial (s^17) is one term at any power; a sum's power swells.
      if (base.size === 1) {
        const [term] = base.values();
        return new Map([[monomialKey(new Map([...term.powers].map(([name, e]) => [name, e * node.exponent]))), {
          powers: new Map([...term.powers].map(([name, e]) => [name, e * node.exponent])),
          num: term.num ** BigInt(node.exponent),
          den: term.den ** BigInt(node.exponent),
        }]]);
      }
      if (node.exponent > 12) throw new WorkLimit();
      let result = one();
      for (let i = 0; i < node.exponent; i++) result = product(result, base);
      return result;
    }
    if (node.kind === 'multiply') return node.factors.reduce((result, factor) => product(result, walk(factor)), one());
    if (node.kind === 'add') {
      const out = new Map();
      for (const term of node.terms) for (const t of walk(term).values()) addInto(out, t);
      if (out.size > MAX_TERMS) throw new WorkLimit();
      return out;
    }
    throw new WorkLimit();
  }
  return walk(value);
}

function symbolsOf(...expansions) {
  const names = new Set();
  for (const expansion of expansions) for (const term of expansion.values()) for (const name of term.powers.keys()) names.add(name);
  return [...names].sort();
}

/** Clear denominators: integer sparse polynomial over `vars` and its scale. */
function toInteger(expansion, vars) {
  let lcm = 1n;
  for (const term of expansion.values()) lcm = lcm / bigGcd(lcm, term.den) * term.den;
  const map = new Map();
  for (const term of expansion.values()) {
    map.set(exponentKey(vars.map((name) => term.powers.get(name) || 0)), term.num * (lcm / term.den));
  }
  return { map, scale: lcm };
}

function modularGcdDegree(a, b, vars, variableIndex) {
  // Deterministic pseudo-random evaluation points for reproducible results.
  let seed = 0x2545f491n;
  const next = () => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & 0xffffffffffffffffn;
    return (seed >> 17n) % (PRIME - 2n) + 2n;
  };
  const values = vars.map((_, i) => (i === variableIndex ? 0n : next()));
  const reduce = (map) => {
    const coefficients = [];
    for (const [key, c] of map) {
      const e = keyExponents(key);
      let term = ((c % PRIME) + PRIME) % PRIME;
      e.forEach((exponent, i) => {
        if (i !== variableIndex) for (let k = 0; k < exponent; k++) term = term * values[i] % PRIME;
      });
      const d = e[variableIndex];
      coefficients[d] = ((coefficients[d] || 0n) + term) % PRIME;
    }
    const out = Array.from({ length: coefficients.length }, (_, i) => coefficients[i] || 0n);
    while (out.length && out[out.length - 1] === 0n) out.pop();
    return out;
  };
  let p = reduce(a);
  let q = reduce(b);
  const rem = (x, y) => {
    x = x.slice();
    const inv = modInverse(y[y.length - 1], PRIME);
    while (x.length >= y.length) {
      const f = x[x.length - 1] * inv % PRIME;
      const shift = x.length - y.length;
      for (let i = 0; i < y.length; i++) x[i + shift] = ((x[i + shift] - f * y[i]) % PRIME + PRIME) % PRIME;
      while (x.length && x[x.length - 1] === 0n) x.pop();
    }
    return x;
  };
  if (!p.length || !q.length) return 0;
  while (q.length) [p, q] = [q, rem(p, q)];
  return p.length - 1;
}

function fromInteger(map, vars, scale) {
  const polynomial = map.size ? nestedSum([...map].map(([key, c]) => ({ c, e: keyExponents(key) })), vars) : integer(0);
  return scale === 1n ? polynomial : multiply(polynomial, { kind: 'number', numerator: 1n, denominator: scale });
}

/**
 * A sum of monomials ({c, e}: coefficient and exponents over `vars`) written
 * nested: the symbol in the most terms is taken out of them, and the same is
 * done inside and in the rest. The value is the same. Flat, a reduced
 * denominator of a three-node block is a hundred monomials.
 */
function nestedSum(terms, vars) {
  const monomial = ({ c, e }) => multiply([integer(c), ...e.flatMap((exponent, i) => (exponent ? [exponent === 1 ? symbol(vars[i]) : power(symbol(vars[i]), exponent)] : []))]);
  if (terms.length < 2) return terms.length ? monomial(terms[0]) : integer(0);
  let best = -1;
  let count = 1;
  for (let i = 0; i < vars.length; i++) {
    const n = terms.filter(({ e }) => e[i] > 0).length;
    if (n > count) { best = i; count = n; }
  }
  if (best < 0) return add(terms.map(monomial));
  const holding = terms.filter(({ e }) => e[best] > 0).map(({ c, e }) => ({ c, e: e.map((exponent, i) => (i === best ? exponent - 1 : exponent)) }));
  const rest = terms.filter(({ e }) => !(e[best] > 0));
  const taken = multiply(symbol(vars[best]), nestedSum(holding, vars));
  return rest.length ? add(taken, nestedSum(rest, vars)) : taken;
}

function mentions(node, name) {
  if (!node || typeof node !== 'object') return false;
  if (node.kind === 'symbol') return node.name === name;
  return [node.base, node.numerator, node.denominator, ...(node.terms || []), ...(node.factors || [])].some((child) => mentions(child, name));
}

/** A product's factors that do not mention `variable`, and the rest. Only
 *  the rest can share a factor in `variable`, and only it needs expanding:
 *  the free factors (symbols, a parallel pair's sum) can otherwise
 *  multiply each term of the expansion for nothing. */
function splitFree(node, variable) {
  const factors = node.kind === 'multiply' ? node.factors : [node];
  return {
    free: factors.filter((factor) => !mentions(factor, variable)),
    bound: factors.filter((factor) => mentions(factor, variable)),
  };
}

const productOf = (factors) => (factors.length === 0 ? integer(1) : factors.length === 1 ? factors[0] : multiply(factors));

/**
 * The common factor of `n` and `d` when the modular screen says it has
 * degree `k` in the variable: pseudo-remainders only down to degree `k` --
 * whatever remains there is that factor times something free of the
 * variable -- then its primitive part. Exact division confirms it. Far
 * cheaper than running the remainder sequence out, whose coefficients swell.
 * Null when it does not come out that way (the caller falls back).
 */
function targetedGcd(context, n, d, k) {
  let [a, b] = context.degreeIn(n, 0) >= context.degreeIn(d, 0) ? [n, d] : [d, n];
  while (b.size && context.degreeIn(b, 0) > k) {
    const r = context.pseudoRemainder(a, b, 0);
    [a, b] = [b, r];
  }
  if (!b.size) return context.degreeIn(a, 0) === k ? context.primitivePart(a, 0) : null;
  if (context.degreeIn(b, 0) !== k) return null;
  return context.primitivePart(b, 0);
}

// ----- small rational roots, exactly ------------------------------------------------

/** p(r), coefficients (expressions) low power first, r a whole number. */
function valueAt(coefficients, r) {
  let value = integer(0);
  for (let i = coefficients.length - 1; i >= 0; i--) value = add(multiply(value, integer(r)), coefficients[i]);
  return value;
}

/** p / (x - r), p(r) = 0: the quotient by synthetic division. */
function divideRoot(coefficients, r) {
  const n = coefficients.length - 1;
  const quotient = Array(n);
  quotient[n - 1] = coefficients[n];
  for (let i = n - 1; i > 0; i--) quotient[i - 1] = add(coefficients[i], multiply(integer(r), quotient[i]));
  return quotient;
}

/** A polynomial's coefficients in `variable`, low power first (zeros filled
 *  in), or null when it is not one. */
export function denseExpressions(expression, variable) {
  const list = polynomialCoefficients(expression, variable);
  if (!list || list.some((term) => term.power < 0)) return null;
  // Zero: no terms.
  if (!list.length) return [integer(0)];
  const out = Array(Math.max(...list.map((term) => term.power)) + 1).fill(integer(0));
  for (const { power: p, coefficient } of list) out[p] = coefficient;
  return out;
}

/**
 * A rational with each factor (x - r), r = 0, 1, -1, common to both sides
 * divided out, exactly -- for each value of its other symbols: the
 * structural factors a loop leaves (z - 1, z) that the full cancellation
 * finds only at the cost of a remainder sequence on long coefficients, or
 * not within its work limit. `value` itself when none is common.
 */
export function divideCommonSmallRoots(value) {
  if (value?.kind !== 'rational' || value.budgetExceeded || value.infinite) return value;
  const variable = value.variable || 's';
  let top = denseExpressions(value.numerator, variable);
  let bottom = denseExpressions(value.denominator, variable);
  if (!top || !bottom) return value;
  // Zero as a polynomial in the other symbols, expanded: a sum that cancels
  // only one time multiplied out is zero too.
  const work = { used: 0, limit: MAX_WORK };
  const vanishes = (coefficients, r) => {
    const at = valueAt(coefficients, r);
    try { return isZero(at) || expand(at, work).size === 0; } catch (error) { if (error instanceof WorkLimit) return false; throw error; }
  };
  let divided = false;
  for (const r of [0, 1, -1]) {
    while (top.length > 1 && bottom.length > 1 && vanishes(top, r) && vanishes(bottom, r)) {
      top = divideRoot(top, r);
      bottom = divideRoot(bottom, r);
      divided = true;
    }
  }
  if (!divided) return value;
  const x = symbol(variable);
  const expression = (coefficients) => add(...coefficients.map((coefficient, i) => multiply(coefficient, power(x, i))));
  return rationalFunction(expression(top), expression(bottom), { variable });
}

/**
 * Return `value` with any common factor that depends on `variable` canceled,
 * or `value` itself when there is none or a work limit is reached.
 * `maxWork` raises the work limit for a caller that can afford it (the
 * engine's one pass over each exact response).
 */
export function cancelCommonPolynomialFactor(value, options = {}) {
  if (value?.kind !== 'rational' || value.budgetExceeded || value.infinite) return value;
  const variable = options.variable || value.variable || 's';
  const work = { used: 0, limit: options.maxWork || MAX_WORK };
  try {
    const top = splitFree(value.numerator, variable);
    const bottom = splitFree(value.denominator, variable);
    if (!top.bound.length || !bottom.bound.length) return value;
    const numerator = expand(productOf(top.bound), work);
    const denominator = expand(productOf(bottom.bound), work);
    const vars = symbolsOf(numerator, denominator);
    const variableIndex = vars.indexOf(variable);
    if (variableIndex < 0 || !numerator.size || !denominator.size) return value;
    // Put the frequency variable first so content is taken in it last.
    const ordered = [variable, ...vars.filter((name) => name !== variable)];
    const n = toInteger(numerator, ordered);
    const d = toInteger(denominator, ordered);
    const degree = modularGcdDegree(n.map, d.map, ordered, 0);
    if (degree === 0) return value;
    const context = makeContext(ordered, work);
    let common = targetedGcd(context, n.map, d.map, degree);
    let reducedNumerator = common && context.divide(n.map, common);
    let reducedDenominator = common && context.divide(d.map, common);
    if (!reducedNumerator || !reducedDenominator) {
      common = context.gcd(n.map, d.map, 0);
      if (context.degreeIn(common, 0) <= 0) return value;
      reducedNumerator = context.divide(n.map, common);
      reducedDenominator = context.divide(d.map, common);
      if (!reducedNumerator || !reducedDenominator) return value;
    }
    // N/D = (N'/n.scale)/(D'/d.scale) = N' d.scale / (D' n.scale), with the
    // factors free of the variable put back as they were.
    return rationalFunction(
      productOf([...top.free, fromInteger(reducedNumerator, ordered, 1n)]),
      multiply(productOf([...bottom.free, fromInteger(reducedDenominator, ordered, 1n)]), { kind: 'number', numerator: n.scale, denominator: d.scale }),
      { variable: value.variable },
    );
  } catch (error) {
    if (error instanceof WorkLimit) return value;
    throw error;
  }
}

/**
 * Return `value` with each of the `factors` (polynomials) divided out of its
 * numerator and its denominator, where both divide exactly. A caller that
 * multiplied both sides by a known factor (a solve that clears the
 * denominators of its rows) uses this to take that factor out again: the
 * rational form removes only common monomials. `value` itself on a work limit.
 */
export function cancelKnownFactors(value, factors, options = {}) {
  if (value?.kind !== 'rational' || value.budgetExceeded || value.infinite || !factors.length) return value;
  const work = { used: 0, limit: options.maxWork || MAX_WORK };
  try {
    const numerator = expand(value.numerator, work);
    const denominator = expand(value.denominator, work);
    const expanded = factors.map((factor) => expand(factor, work));
    const vars = symbolsOf(numerator, denominator, ...expanded);
    const context = makeContext(vars, work);
    const n = toInteger(numerator, vars);
    const d = toInteger(denominator, vars);
    let [top, bottom] = [n.map, d.map];
    let divided = false;
    for (const factor of expanded) {
      const f = toInteger(factor, vars).map;
      if (f.size < 2) continue;
      // A factor can divide more than one time: a row factor shared by rows.
      for (;;) {
        const q = context.divide(top, f);
        const r = q && context.divide(bottom, f);
        if (!q || !r) break;
        [top, bottom] = [q, r];
        divided = true;
      }
    }
    if (!divided) return value;
    return rationalFunction(
      fromInteger(top, vars, 1n),
      multiply(fromInteger(bottom, vars, 1n), { kind: 'number', numerator: n.scale, denominator: d.scale }),
      { variable: value.variable },
    );
  } catch (error) {
    if (error instanceof WorkLimit) return value;
    throw error;
  }
}
