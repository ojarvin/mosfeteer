/**
 * The grouper: the final expression of a row, written in the forms a
 * textbook uses. It reads only the expression, so the same quantity reads
 * the same way whichever path made it. Each rewrite keeps the value.
 *
 * The rules:
 * - Parallel: x_1 x_2 / (x_1 + x_2), with resistances, is x_1 || x_2. The
 *   same holds for three or four: x_1 x_2 x_3 / (x_1 x_2 + x_1 x_3 + x_2 x_3).
 *   A sum (x_1 + x_2) over x_1 x_2 is 1/(x_1 || x_2).
 * - Factor: a sum with no factors, such as s C R (r_1 + r_2) + r_1 + r_2,
 *   is divided by a candidate sum (r_1 + r_2). The candidate must make a
 *   parallel with the other side, and the division must be exact.
 * - Distribute: a sum over a product of such pair sums is the sum of its
 *   terms over that product. The rule applies when each term over the
 *   product becomes a product with parallels: (g_m r_1 r_2 + R (r_1 + r_2))
 *   / (r_1 + r_2) is g_m (r_1 || r_2) + R.
 * - Collect: terms that share a parallel are one term.
 *
 * `groupForDisplay(value)` returns `{ value, proofs }`: the value as a
 * display tree, and a proof (`parallel-resistance`) for each parallel it
 * shows, for the renderer's `equivalences`. It returns the value unchanged
 * when no rule applies.
 */

import { add, bigGcd, multiply, power, rational, rationalFunction, symbol, isNumber, keyOf } from './rational.js';
import { dimensionOf } from './definitions.js';

/** Expansions larger than this are left alone. */
const MAX_TERMS = 400;
/** Sums with more terms than this are never a parallel pattern. */
const MAX_PARALLEL = 4;

const cache = new WeakMap();

// ----- sparse polynomials ----------------------------------------------------------

function fraction(n, d = 1n) {
  if (d < 0n) [n, d] = [-n, -d];
  const g = bigGcd(n, d) || 1n;
  return [n / g, d / g];
}

const fracAdd = ([a, b], [c, d]) => fraction(a * d + c * b, b * d);
const fracMul = ([a, b], [c, d]) => fraction(a * c, b * d);
const fracDiv = ([a, b], [c, d]) => fraction(a * d, b * c);

/** A monomial's key: its variables in name order with their exponents. */
function monomialKey(vars) {
  return [...vars.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, e]) => `${name}^${e}`).join('*');
}

/** Add the term (coefficient `c`, variables `vars`) into `out`, in place. */
function addTerm(out, key, c, vars) {
  const before = out.get(key);
  const next = before ? fracAdd(before.c, c) : c;
  if (next[0] === 0n) out.delete(key);
  else out.set(key, { c: next, vars });
}

/** Add `q` (times `sign`) into `out`, in place. */
function polyAddInto(out, q, sign = 1n) {
  for (const [key, term] of q) addTerm(out, key, [sign * term.c[0], term.c[1]], term.vars);
  return out;
}

const polyAdd = (p, q, sign = 1n) => polyAddInto(new Map(p), q, sign);

function polyMul(p, q) {
  const out = new Map();
  for (const a of p.values()) {
    for (const b of q.values()) {
      const vars = new Map(a.vars);
      for (const [name, e] of b.vars) vars.set(name, (vars.get(name) || 0) + e);
      addTerm(out, monomialKey(vars), fracMul(a.c, b.c), vars);
      if (out.size > MAX_TERMS) return null;
    }
  }
  return out;
}

const constant = (c) => new Map([['', { c, vars: new Map() }]]);

/** An expression as a sparse polynomial, or null (a division, too large). */
function expand(node) {
  switch (node?.kind) {
    case 'number': return node.numerator === 0n ? new Map() : constant(fraction(node.numerator, node.denominator));
    case 'symbol': return new Map([[`${node.name}^1`, { c: [1n, 1n], vars: new Map([[node.name, 1]]) }]]);
    case 'add': {
      const out = new Map();
      for (const term of node.terms) {
        const p = expand(term);
        if (!p) return null;
        polyAddInto(out, p);
        if (out.size > MAX_TERMS) return null;
      }
      return out;
    }
    case 'multiply': {
      let out = constant([1n, 1n]);
      for (const factor of node.factors) {
        const p = expand(factor);
        out = p && polyMul(out, p);
        if (!out) return null;
      }
      return out;
    }
    case 'power': {
      if (!Number.isInteger(node.exponent) || node.exponent < 0) return null;
      let out = constant([1n, 1n]);
      const base = expand(node.base);
      for (let i = 0; i < node.exponent && out; i++) out = base && polyMul(out, base);
      return out;
    }
    default: return null;
  }
}

/** The leading term in lexicographic order of the variable names. */
function leading(p, names) {
  let best = null;
  for (const term of p.values()) {
    if (!best) { best = term; continue; }
    for (const name of names) {
      const a = term.vars.get(name) || 0;
      const b = best.vars.get(name) || 0;
      if (a !== b) { if (a > b) best = term; break; }
    }
  }
  return best;
}

/** p / q when q divides p exactly, else null. */
function divideExactly(p, q) {
  const names = [...new Set([...p.values(), ...q.values()].flatMap((term) => [...term.vars.keys()]))].sort();
  const lq = leading(q, names);
  // Both are this function's own: changed in place.
  const rest = new Map(p);
  const quotient = new Map();
  for (let guard = 0; rest.size; guard++) {
    if (guard > MAX_TERMS) return null;
    const lr = leading(rest, names);
    const vars = new Map();
    for (const [name, e] of lr.vars) vars.set(name, e);
    for (const [name, e] of lq.vars) {
      const left = (vars.get(name) || 0) - e;
      if (left < 0) return null;
      if (left) vars.set(name, left); else vars.delete(name);
    }
    const term = new Map([[monomialKey(vars), { c: fracDiv(lr.c, lq.c), vars }]]);
    polyAddInto(quotient, term);
    const product = polyMul(term, q);
    if (!product) return null;
    polyAddInto(rest, product, -1n);
  }
  return quotient;
}

/** A polynomial back as an expression. */
function collapse(p) {
  if (!p.size) return rational(0n);
  return add(...[...p.values()].map(({ c, vars }) => multiply(rational(c[0], c[1]),
    ...[...vars].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, e]) => power(symbol(name), e)))));
}

// ----- factors and patterns --------------------------------------------------------

/** The symbol names in a value. */
function symbolNames(node, out = new Set()) {
  if (node?.kind === 'symbol') out.add(node.name);
  for (const child of [...(node?.terms || []), ...(node?.factors || []), node?.base, node?.numerator, node?.denominator]) if (child && typeof child === 'object') symbolNames(child, out);
  return out;
}

const keyOfNode = (node) => {
  try {
    return keyOf(node);
  } catch {
    return JSON.stringify(node, (_, v) => (typeof v === 'bigint' ? String(v) : v));
  }
};

/** The factors of a product (a positive power repeated), or the value as one factor. */
function factorsOf(node) {
  if (node?.kind === 'multiply') return node.factors.flatMap(factorsOf);
  if (node?.kind === 'power' && Number.isInteger(node.exponent) && node.exponent > 1 && node.exponent <= 4) {
    return Array.from({ length: node.exponent }, () => node.base);
  }
  if (node?.kind === 'number' && node.numerator === node.denominator) return [];
  return [node];
}

/** Symbols in textbook order: a device's r_o before a resistor R, r_{o2} before r_{o10}. */
const byName = (a, b) => {
  const lower = (node) => (/^[a-z]/.test(node.name) ? 0 : 1);
  return lower(a) - lower(b) || a.name.localeCompare(b.name, undefined, { numeric: true });
};

const isResistance = (node) => {
  const dimension = node?.kind === 'symbol' ? dimensionOf(node) : null;
  return !!dimension && dimension[0] === 1 && dimension[1] === 0;
};

/** The symbols of a monomial, or null when a symbol is in it two times. */
function monomialSymbols(term) {
  const factors = term?.kind === 'multiply' ? term.factors : [term];
  if (!factors.every((factor) => factor?.kind === 'symbol')) return null;
  const names = factors.map((factor) => factor.name);
  return new Set(names).size === names.length ? factors : null;
}

/**
 * The resistances x_1 ... x_k of a parallel pattern sum (each term the
 * product of all but one of them), or null.
 */
function parallelPattern(sum) {
  if (sum?.kind !== 'add') return null;
  if (patternCache.has(sum)) return patternCache.get(sum);
  let found = monomialPattern(sum.terms);
  if (!found) {
    // A partly factored sum: R (r_1 + r_2) + r_1 r_2 is the pattern expanded.
    const poly = sum.terms.length <= MAX_PARALLEL ? expand(sum) : null;
    const plain = poly && [...poly.values()].every(({ c, vars }) => c[0] === 1n && c[1] === 1n && [...vars.values()].every((e) => e === 1));
    if (plain) found = monomialPattern([...poly.values()].map(({ vars }) => product([...vars.keys()].map((name) => symbol(name)))));
  }
  patternCache.set(sum, found);
  return found;
}

const patternCache = new WeakMap();

function monomialPattern(list) {
  if (list.length < 2 || list.length > MAX_PARALLEL) return null;
  const k = list.length;
  const terms = list.map(monomialSymbols);
  if (terms.some((term) => !term || term.length !== k - 1)) return null;
  const all = new Map();
  for (const term of terms) for (const factor of term) all.set(factor.name, factor);
  if (all.size !== k || ![...all.values()].every(isResistance)) return null;
  const missing = terms.map((term) => [...all.keys()].find((name) => !term.some((factor) => factor.name === name)));
  return new Set(missing).size === k ? [...all.values()].sort(byName) : null;
}

/** `pool` without one of each of `wanted` (by key), or null when one is missing. */
function without(pool, wanted) {
  const rest = [...pool];
  for (const item of wanted) {
    const key = keyOfNode(item);
    const at = rest.findIndex((candidate) => keyOfNode(candidate) === key);
    if (at < 0) return null;
    rest.splice(at, 1);
  }
  return rest;
}

/** A product of display factors. A factor that is in it two or more times is a power. */
function product(factors) {
  const counts = new Map();
  for (const factor of factors) {
    const key = keyOfNode(factor);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { factor, count: 1 });
  }
  const merged = [...counts.values()].map(({ factor, count }) => (count === 1 ? factor : { kind: 'power', base: factor, exponent: count }));
  return merged.length === 0 ? rational(1n) : merged.length === 1 ? merged[0] : { kind: 'multiply', factors: merged };
}
const sumOf = (terms) => (terms.length === 1 ? terms[0] : { kind: 'add', terms });

/**
 * A sum with the terms that share a parallel collected: C_L (r_1 || r_2) +
 * C_M (r_1 || r_2) + C_M R_M is (C_L + C_M) (r_1 || r_2) + C_M R_M.
 */
function collect(terms) {
  const shared = new Map();
  terms.forEach((term, index) => {
    for (const factor of new Set(factorsOf(term).filter((f) => f?.kind === 'rational' && f.denominator?.kind === 'add').map(keyOfNode))) {
      shared.set(factor, [...(shared.get(factor) || []), index]);
    }
  });
  const best = [...shared.entries()].filter(([, at]) => at.length > 1).sort((a, b) => b[1].length - a[1].length)[0];
  if (!best) return sumOf(terms);
  const [key, at] = best;
  const common = factorsOf(terms[at[0]]).find((f) => keyOfNode(f) === key);
  const rests = at.map((index) => product(without(factorsOf(terms[index]), [common])));
  const others = terms.filter((_, index) => !at.includes(index));
  const grouped = product([sumOf(rests), common]);
  return others.length ? sumOf([grouped, ...others]) : grouped;
}

// ----- the rules -------------------------------------------------------------------

/**
 * The branches of an impedance x_1 ... x_k / sum, when the sum over x_1 ...
 * x_k is a sum of branch admittances: 1/x_i for each x_i, and monomials such
 * as s C or g_m. Returns `{ resistances, branches }` (two or more), or null.
 */
function admittanceBranches(sum, candidates, variable) {
  if (sum?.kind !== 'add' || candidates.length < 1) return null;
  const poly = expand(sum);
  if (!poly) return null;
  let resistances = [...candidates];
  for (let round = 0; round < 4 && resistances.length; round++) {
    const names = resistances.map((x) => x.name);
    const counts = new Map();
    for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
    if ([...counts.values()].some((count) => count > 1)) return null;
    const branches = [];
    const seen = new Set();
    let ok = true;
    for (const { c, vars } of poly.values()) {
      // The term over x_1 ... x_k: the x_i it lacks have exponent -1.
      const lacking = names.filter((name) => !vars.has(name));
      const extra = [...vars.entries()].filter(([name, e]) => !names.includes(name) || e > 1);
      if (lacking.length === 1 && [...vars.keys()].length === names.length - 1 && c[0] === 1n && c[1] === 1n) {
        branches.push(resistances.find((x) => x.name === lacking[0]));
        seen.add(lacking[0]);
      } else if (!lacking.length && c[0] > 0n) {
        // A monomial admittance: its own factors beyond the x_i.
        const own = [...vars.entries()].map(([name, e]) => [name, e - (names.includes(name) ? 1 : 0)]).filter(([, e]) => e > 0);
        if (!own.length || extra.length !== own.length) { ok = false; break; }
        const admittance = multiply(rational(c[0], c[1]), ...own.map(([name, e]) => power(symbol(name), e)));
        branches.push(rationalFunction(rational(1n), admittance, { variable }));
      } else {
        ok = false;
        break;
      }
    }
    if (!ok) return null;
    const missing = names.filter((name) => !seen.has(name));
    // Resistances first, in textbook order; then the other branches.
    const ordered = [...branches.filter((b) => b?.kind === 'symbol').sort(byName), ...branches.filter((b) => b?.kind !== 'symbol')];
    if (!missing.length) return ordered.length >= 2 ? { resistances, branches: ordered } : null;
    // A resistance with no branch of its own is no branch: try without it.
    resistances = resistances.filter((x) => !missing.includes(x.name));
  }
  return null;
}

/** The resistance pairs of a sum's symbols, in textbook order (at most 15). */
function pairsIn(sum) {
  const names = [...symbolNames(sum)].map((name) => symbol(name)).filter(isResistance).sort(byName).slice(0, 6);
  const pairs = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push([names[i], names[j]]);
  return pairs;
}

/**
 * A sum T = x_1 + x_2 + U, each term of U holding x_1 x_2, over x_1 + x_2:
 * `{ value: 1 + U' P, parallel: P }` with U' = U / (x_1 x_2) and P the given
 * parallel x_1 || x_2. Null when T is no such sum.
 */
function onePlusOf(sum, operands, parallel) {
  const tPoly = expand(sum);
  const sPoly = expand(add(...operands));
  const rest = sPoly && tPoly && polyAdd(tPoly, sPoly, -1n);
  if (!rest?.size || rest.size >= tPoly.size) return null;
  if (![...rest.values()].every(({ vars }) => operands.every((x) => (vars.get(x.name) || 0) >= 1))) return null;
  const terms = [...rest.values()].map(({ c, vars }) => {
    const left = new Map(vars);
    for (const x of operands) { const e = left.get(x.name) - 1; if (e) left.set(x.name, e); else left.delete(x.name); }
    return product([...factorsOf(collapse(new Map([[monomialKey(left), { c, vars: left }]]))), parallel]);
  });
  // 1 first, then the rest with their shared parallel collected.
  const collected = collect(terms);
  const others = collected?.kind === 'add' ? collected.terms : [collected];
  return { value: { kind: 'add', terms: [rational(1n), ...others], ordered: true }, parallel };
}

/** The symbols an expression shows, counted each time: its length to read.
 *  A parallel (a node in `parallels`) shows only its operands. */
function leafCount(node, parallels = new Map()) {
  if (node?.kind === 'symbol') return 1;
  const operands = parallels.get(node);
  const children = operands || [node?.base, node?.numerator, node?.denominator, ...(node?.terms || []), ...(node?.factors || [])];
  return children.reduce((sum, child) => sum + (child ? leafCount(child, parallels) : 0), 0);
}

function groupFraction(top, bottom, variable, proofs) {
  let changed = false;
  const parallelOf = (operands, sum) => {
    const node = { kind: 'rational', numerator: product(operands), denominator: sum, variable };
    proofs.push({ kind: 'parallel-resistance', proven: true, equivalent: node, operands });
    return node;
  };
  const symbolsIn = (factors) => factors.filter((factor) => factor?.kind === 'symbol');

  // Factor: a sum on one side divided by a pair sum whose product is on the other side.
  const factorSums = (side, other) => {
    const deep = new Set(other.flatMap((factor) => [...symbolNames(factor)]));
    const names = [...deep].map((name) => symbol(name)).filter(isResistance).sort(byName);
    const pairs = [];
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        if (names[i].name !== names[j].name) pairs.push([names[i], names[j]].sort(byName));
      }
    }
    if (!pairs.length) return side;
    const out = [];
    for (const factor of side) {
      if (factor?.kind !== 'add' || parallelPattern(factor)) { out.push(factor); continue; }
      let poly = expand(factor);
      const found = [];
      for (const pair of pairs) {
        if (!poly) break;
        const divisor = expand(add(...pair));
        const quotient = divideExactly(poly, divisor);
        if (quotient) { found.push(add(...pair)); poly = quotient; }
      }
      if (found.length && poly) {
        changed = true;
        out.push(...found, ...factorsOf(collapse(poly)));
      } else {
        out.push(factor);
      }
    }
    return out;
  };
  top = factorSums(top, bottom);
  bottom = factorSums(bottom, top);

  // Parallel: a pattern sum on one side and the product of its resistances on the other.
  const pair = (sumSide, productSide) => {
    for (let i = 0; i < sumSide.length; i++) {
      const operands = parallelPattern(sumSide[i]);
      const rest = operands && without(productSide, operands);
      if (!rest) continue;
      const sum = sumSide[i];
      sumSide = [...sumSide.slice(0, i), ...sumSide.slice(i + 1)];
      productSide = [...rest, parallelOf(operands, sum)];
      changed = true;
      i = -1;
    }
    return [sumSide, productSide];
  };
  [bottom, top] = pair(bottom, top);
  [top, bottom] = pair(top, bottom);

  // One plus: (x_1 + x_2) over (x_1 + x_2 + U), each term of U holding x_1 x_2,
  // is 1 / (1 + U' (x_1 || x_2)) with U' = U / (x_1 x_2): (r + R) / (r + R + g_m r R)
  // is 1 / (1 + g_m (r || R)). The product x_1 x_2 over that sum is
  // (x_1 || x_2) / (1 + U' (x_1 || x_2)).
  const onePlus = (sSide, tSide) => {
    for (let j = 0; j < tSide.length; j++) {
      if (tSide[j]?.kind !== 'add') continue;
      for (const operands of pairsIn(tSide[j])) {
        const sum = add(...operands);
        const at = sSide.findIndex((factor) => keyOfNode(factor) === keyOfNode(sum) || (parallelPattern(factor) && keyOfNode(add(...parallelPattern(factor))) === keyOfNode(sum)));
        const restOfProduct = at < 0 ? without(sSide, operands) : null;
        if (at < 0 && !restOfProduct) continue;
        const sumNode = at >= 0 ? sSide[at] : sum;
        const opened = onePlusOf(tSide[j], operands, parallelOf(operands, sumNode));
        if (!opened) continue;
        changed = true;
        const newS = at >= 0 ? [...sSide.slice(0, at), ...sSide.slice(at + 1)] : [...restOfProduct, opened.parallel];
        return [newS, [...tSide.slice(0, j), opened.value, ...tSide.slice(j + 1)]];
      }
    }
    return null;
  };

  // Branches: x_1 ... x_k over a sum that is x_1 ... x_k times a sum of
  // admittances (1/x_i, s C, g_m) is those branches in parallel:
  // R r / (s C R r + R + r) is r || R || 1/(s C).
  for (let i = 0; i < bottom.length; i++) {
    const inSum = symbolNames(bottom[i]);
    const found = admittanceBranches(bottom[i], symbolsIn(top).filter((x) => isResistance(x) && inSum.has(x.name)), variable);
    if (!found) continue;
    const rest = without(top, found.resistances);
    if (!rest) continue;
    // g_m (1/g_m || R) says less than g_m R / (1 + g_m R): a branch made of a
    // factor outside the parallel keeps the fraction.
    const outside = new Set(rest.filter((f) => f?.kind === 'symbol').map((f) => f.name));
    if (found.branches.some((branch) => branch?.kind === 'rational' && [...symbolNames(branch.denominator)].some((name) => outside.has(name)))) continue;
    const node = { kind: 'rational', numerator: product(found.resistances), denominator: bottom[i], variable };
    proofs.push({ kind: 'parallel-resistance', proven: true, equivalent: node, operands: found.branches });
    top = [...rest, node];
    bottom = [...bottom.slice(0, i), ...bottom.slice(i + 1)];
    changed = true;
    i = -1;
  }

  for (let guard = 0; guard < 4; guard++) {
    const down = onePlus(top, bottom);
    if (down) { [top, bottom] = down; continue; }
    const up = onePlus(bottom, top);
    if (up) { [bottom, top] = up; continue; }
    break;
  }

  // Divider: x_1 / (x_1 + x_2) beside the parallel x_1 || x_2 is (x_1 || x_2) / x_2,
  // so the two parallels read as one power.
  const shown = new Set(top.filter((f) => f?.kind === 'rational').map((f) => keyOfNode(f.denominator)));
  for (let i = 0; i < bottom.length; i++) {
    const operands = parallelPattern(bottom[i]);
    if (!operands || operands.length !== 2 || !shown.has(keyOfNode(bottom[i]))) continue;
    const kept = operands.find((x) => without(top, [x]));
    if (!kept) continue;
    const other = operands.find((x) => x !== kept);
    top = [...without(top, [kept]), parallelOf(operands, bottom[i])];
    bottom = [...bottom.slice(0, i), ...bottom.slice(i + 1), other];
    changed = true;
    i = -1;
  }

  // Distribute: one plain sum over (or under) pattern sums.
  const distribute = (patternSide, sumSide) => {
    const patterns = patternSide.filter((factor) => parallelPattern(factor));
    const sums = sumSide.filter((factor) => factor?.kind === 'add' && !parallelPattern(factor));
    if (!patterns.length || sums.length !== 1) return null;
    const terms = termwise(patterns, sums[0]) || expanded(patterns, sums[0]);
    if (!terms) return null;
    changed = true;
    return [without(patternSide, patterns), [...without(sumSide, sums), collect(terms)]];
  };
  // Each term of the sum over the pattern sums, as it is written.
  const termwise = (patterns, sum) => {
    const terms = [];
    for (const term of sum.terms) {
      let factors = factorsOf(term);
      for (const pattern of patterns) {
        const cancelled = without(factors, [pattern]);
        if (cancelled) { factors = cancelled; continue; }
        const operands = parallelPattern(pattern);
        const rest = without(factors, operands);
        if (rest) { factors = [...rest, parallelOf(operands, pattern)]; continue; }
        // A sum in the term that is the pattern plus more: one plus a product.
        const at = operands.length === 2 ? factors.findIndex((f) => f?.kind === 'add' && onePlusOf(f, operands, null)) : -1;
        if (at < 0) return null;
        const opened = onePlusOf(factors[at], operands, parallelOf(operands, pattern));
        factors = [...factors.slice(0, at), opened.value, ...factors.slice(at + 1)];
      }
      terms.push(product(factors));
    }
    return terms;
  };
  // The sum expanded, over pair sums (x_1 + x_2): a term with x_1 x_2 is a
  // product with x_1 || x_2, and a term with x_1 pairs with the same term with
  // x_2, the two being that term over x_1 times (x_1 + x_2).
  // C r_1 r_5 + C r_2 r_5 over (r_1 + r_2) is C r_5.
  const expanded = (patterns, sum) => {
    const pairs = patterns.map(parallelPattern);
    if (pairs.some((operands) => operands.length !== 2)) return null;
    let poly = expand(sum);
    if (!poly) return null;
    const marks = pairs.map((_, j) => `\u0001P${j}`);
    for (const [j, [a, b]] of pairs.entries()) {
      const next = new Map();
      const used = new Set();
      for (const [key, term] of poly) {
        if (used.has(key)) continue;
        const ea = term.vars.get(a.name) || 0;
        const eb = term.vars.get(b.name) || 0;
        const vars = new Map(term.vars);
        if (ea && eb) {
          // x_1 x_2 / (x_1 + x_2) is the parallel.
          if (ea > 1) vars.set(a.name, ea - 1); else vars.delete(a.name);
          if (eb > 1) vars.set(b.name, eb - 1); else vars.delete(b.name);
          vars.set(marks[j], (vars.get(marks[j]) || 0) + 1);
        } else if (ea || eb) {
          // The term with x_1 and its partner with x_2 in its place (or the other way).
          const [own, other, e] = ea ? [a, b, ea] : [b, a, eb];
          const partner = new Map(term.vars);
          if (e > 1) partner.set(own.name, e - 1); else partner.delete(own.name);
          partner.set(other.name, 1);
          const partnerKey = monomialKey(partner);
          const found = poly.get(partnerKey);
          if (!found || used.has(partnerKey) || found.c[0] !== term.c[0] || found.c[1] !== term.c[1]) return null;
          used.add(partnerKey);
          if (e > 1) vars.set(own.name, e - 1); else vars.delete(own.name);
        } else {
          return null;
        }
        used.add(key);
        next.set(monomialKey(vars), { c: term.c, vars });
      }
      poly = next;
    }
    const nodes = pairs.map((operands, j) => parallelOf(operands, patterns[j]));
    return [...poly.values()].map(({ c, vars }) => product([
      ...(c[0] === c[1] ? [] : [rational(c[0], c[1])]),
      ...[...vars].sort(([x], [y]) => (x < y ? -1 : 1)).flatMap(([name, e]) => {
        const j = marks.indexOf(name);
        return Array.from({ length: e }, () => (j >= 0 ? nodes[j] : symbol(name)));
      }),
    ]));
  };
  const fromBottom = distribute(top, bottom);
  if (fromBottom) [top, bottom] = fromBottom;
  else {
    const fromTop = distribute(bottom, top);
    if (fromTop) [bottom, top] = fromTop;
  }

  if (!changed) return null;
  return bottom.length ? { kind: 'rational', numerator: product(top), denominator: product(bottom), variable } : product(top);
}

/**
 * The grouped fraction, or null when it reads longer than `node` as written:
 * a quotient multiplied out (eighty monomials beside a parallel) says less
 * than the nested sum it came from. The proofs it added are taken back.
 */
function notLonger(node, proofs, group) {
  const before = proofs.length;
  const grouped = group();
  const parallels = new Map(proofs.slice(before).map((proof) => [proof.equivalent, proof.operands]));
  if (grouped && leafCount(grouped, parallels) <= leafCount(node)) return grouped;
  proofs.length = before;
  return null;
}

function groupNode(node, proofs) {
  if (!node || typeof node !== 'object') return node;
  if (node.kind === 'rational') {
    const grouped = notLonger(node, proofs, () => groupFraction(factorsOf(node.numerator), factorsOf(node.denominator), node.variable, proofs));
    if (grouped) return grouped;
    const numerator = groupNode(node.numerator, proofs);
    return numerator === node.numerator ? node : { ...node, numerator };
  }
  if (node.kind === 'add') {
    const terms = node.terms.map((term) => groupNode(term, proofs));
    return terms.some((term, i) => term !== node.terms[i]) ? { ...node, terms } : node;
  }
  if (node.kind === 'multiply' && node.factors.some((factor) => factor?.kind === 'rational' || (factor?.kind === 'power' && factor.exponent < 0))) {
    // A product with divisions is a fraction: its factors over its divisors.
    const top = [];
    const bottom = [];
    let variable = 's';
    for (const factor of node.factors) {
      if (factor?.kind === 'rational') {
        variable = factor.variable || variable;
        top.push(...factorsOf(factor.numerator));
        bottom.push(...factorsOf(factor.denominator));
      } else if (factor?.kind === 'power' && factor.exponent < 0) {
        bottom.push(...factorsOf(factor.exponent === -1 ? factor.base : power(factor.base, -factor.exponent)));
      } else {
        top.push(...factorsOf(factor));
      }
    }
    const grouped = notLonger(node, proofs, () => groupFraction(top, bottom, variable, proofs));
    if (grouped) return grouped;
  }
  if (node.kind === 'multiply') {
    const factors = node.factors.map((factor) => groupNode(factor, proofs));
    return factors.some((factor, i) => factor !== node.factors[i]) ? { ...node, factors } : node;
  }
  return node;
}

/** The value as a display tree with its parallels, and their proofs. */
export function groupForDisplay(value) {
  if (!value || typeof value !== 'object' || isNumber(value)) return { value, proofs: [] };
  if (cache.has(value)) return cache.get(value);
  const proofs = [];
  let result;
  try {
    const grouped = groupNode(value, proofs);
    result = { value: grouped, proofs: grouped === value ? [] : proofs };
  } catch {
    result = { value, proofs: [] };
  }
  cache.set(value, result);
  return result;
}

/**
 * A sum with the monomial factor that all its terms share taken out:
 * C_M g_m5 R_M - C_M is C_M (g_m5 R_M - 1). Any other value, or a sum with
 * no shared factor, is returned as it is.
 */
export function withCommonFactor(value) {
  if (value?.kind !== 'add') return value;
  const poly = expand(value);
  if (!poly || poly.size < 2) return value;
  const terms = [...poly.values()];
  const shared = new Map();
  for (const [name, e] of terms[0].vars) {
    const least = Math.min(...terms.map(({ vars }) => vars.get(name) || 0));
    if (least > 0) shared.set(name, least);
  }
  let rest = new Map(terms.map(({ c, vars }) => {
    const left = new Map(vars);
    for (const [name, e] of shared) { const k = left.get(name) - e; if (k) left.set(name, k); else left.delete(name); }
    return [monomialKey(left), { c, vars: left }];
  }));
  // Then each pair sum of resistances that divides what is left: (r_2 + r_4) (r_5 + r_10).
  const sums = [];
  for (const pair of pairsIn(value)) {
    if (rest.size < 2) break;
    const quotient = divideExactly(rest, expand(add(...pair)));
    if (quotient) { sums.push(add(...pair)); rest = quotient; }
  }
  if (!shared.size && !sums.length) return value;
  const factor = [...shared].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([name, e]) => power(symbol(name), e));
  if (sums.length) return multiply(...factor, ...sums, collapse(rest));
  // Only a monomial in common: divide it out of each term as written, so the
  // sum keeps its nesting. Expanded, a coefficient of a three-node block
  // (r_o10 r_o9 times four short terms) is eighty monomials. When a term holds
  // the monomial only multiplied out, the sum stays as written.
  const kept = withoutMonomial(value, shared);
  return kept ? multiply(...factor, kept) : value;
}

/** `node` over the monomial `shared` (name -> exponent), divided through its
 *  own factors and terms, or null where a term does not carry it as a factor. */
function withoutMonomial(node, shared) {
  if (!shared.size) return node;
  if (node?.kind === 'add') {
    const terms = node.terms.map((term) => withoutMonomial(term, shared));
    return terms.every(Boolean) ? add(...terms) : null;
  }
  const factors = node?.kind === 'multiply' ? [...node.factors] : [node];
  const left = new Map(shared);
  for (let i = 0; i < factors.length && left.size; i++) {
    const factor = factors[i];
    const base = factor?.kind === 'power' ? factor.base : factor;
    const exponent = factor?.kind === 'power' ? factor.exponent : 1;
    if (base?.kind === 'symbol' && left.has(base.name)) {
      const take = Math.min(exponent, left.get(base.name));
      const rest = exponent - take;
      factors[i] = rest ? power(base, rest) : null;
      if (left.get(base.name) === take) left.delete(base.name); else left.set(base.name, left.get(base.name) - take);
    } else if (base?.kind === 'add' && exponent === 1) {
      // A sum factor that carries the rest of the monomial in each of its terms.
      const divided = withoutMonomial(base, left);
      if (divided) { factors[i] = divided; left.clear(); }
    }
  }
  if (left.size) return null;
  const remaining = factors.filter((factor) => factor !== null);
  return remaining.length ? multiply(...remaining) : rational(1n);
}
