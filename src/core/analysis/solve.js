/**
 * Exact multi-RHS linear solver for the matrix produced by mna.js.
 *
 * The solver uses only the MNA algebra contract: `zero`, `one`, `add`, `sub`,
 * `mul`, `div`, `neg`, and `isZero`. Pivoting chooses the first nonzero row in
 * each column, making results deterministic for symbolic values. Bareiss
 * elimination keeps intermediate values fraction-free when the injected
 * algebra supports exact division.
 */

import { numberOps, validateMnaOps } from './mna.js';
import { analysisFailure } from './shared.js';
import { cancelKnownFactors } from './polynomial-gcd.js';

const DEFAULT_MAX_MATRIX_SIZE = 256;
const DEFAULT_MAX_WORK = 1_000_000;

function cloneMatrix(matrix) {
  return matrix.map((row) => [...row]);
}

/** Stops a solve from inside its loops, with the refusal it returns. */
class SolveStopped extends Error {
  constructor(result) {
    super(result.error);
    this.result = result;
  }
}

/** Counts the solver's work: `spend(amount, phase)` stops the solve when its
 *  own limit or the algebra's operation budget is exhausted. */
function workGuard(limit, { budget }) {
  let used = 0;
  return (amount, phase) => {
    used += amount;
    if (used > limit) {
      throw new SolveStopped(analysisFailure('solver-work-limit', `solver work limit exhausted after ${used} operations`, { work: used }));
    }
    if (budget?.exceeded) {
      throw new SolveStopped(analysisFailure('operation-budget', `symbolic operation budget exhausted during ${phase}`, {
        phase, budget: { used: budget.used, limit: budget.limit },
      }));
    }
  };
}

function singularResult(variables, pivotColumn, pivotRow, rhs, ops) {
  const variable = variables?.[pivotColumn] || `column ${pivotColumn}`;
  const inconsistent = rhs[pivotRow]?.some((value) => !ops.isZero(value)) || false;
  return analysisFailure(
    inconsistent ? 'inconsistent' : 'singular',
    inconsistent
      ? `inconsistent system: no pivot for ${variable} but a RHS is nonzero`
      : `singular system: no nonzero pivot for ${variable}`,
    { pivotColumn, pivotRow, variables: variables || undefined },
  );
}

/** Bring the first row at or below `column` with a nonzero entry in that
 *  column up to it (swapping its right-hand side too); false when there is
 *  none, and the system is singular there. */
function swapPivotRow(a, b, column, ops) {
  const offset = a.slice(column).findIndex((row) => !ops.isZero(row[column]));
  if (offset < 0) return false;
  const actual = column + offset;
  if (actual !== column) {
    [a[column], a[actual]] = [a[actual], a[column]];
    [b[column], b[actual]] = [b[actual], b[column]];
  }
  return true;
}

/** A symbolic entry's denominator, or null when it has none (a polynomial, a number). */
function denominatorOf(value) {
  if (value?.kind !== 'rational' || !value.denominator) return null;
  const d = value.denominator;
  return d.kind === 'number' && d.numerator === d.denominator ? null : d;
}

/**
 * Each row of a symbolic system times what clears its denominators, so each
 * entry is a polynomial. The solution is the same. The fraction-free
 * elimination then divides polynomials exactly: on fractions, their
 * denominators multiply up and never cancel, and a two-pole loop comes out
 * of degree ten. Numbers are left as they are.
 */
function clearedRows(a, b, ops) {
  const factors = [];
  if (![...a.flat(), ...b.flat()].some((value) => denominatorOf(value))) return [a, b, factors];
  for (let row = 0; row < a.length; row++) {
    let factor = ops.one;
    // Grow the factor until it clears each entry of the row: their least common multiple in practice.
    for (const value of [...a[row], ...b[row]]) {
      if (ops.isZero(value)) continue;
      const left = denominatorOf(ops.mul(value, factor));
      if (left) factor = ops.mul(factor, left);
    }
    if (factor === ops.one) continue;
    a[row] = a[row].map((value) => (ops.isZero(value) ? value : ops.mul(value, factor)));
    b[row] = b[row].map((value) => (ops.isZero(value) ? value : ops.mul(value, factor)));
    factors.push(...sumsIn(factor));
  }
  return [a, b, factors];
}

/** The sums in a product: the factors that can stay uncanceled. The rational
 *  form takes out a common monomial itself. */
function sumsIn(value) {
  const polynomial = value?.kind === 'rational' ? value.numerator : value;
  const parts = polynomial?.kind === 'multiply' ? polynomial.factors : [polynomial];
  return parts.flatMap((part) => (part?.kind === 'add' ? [part] : part?.kind === 'power' && part.base?.kind === 'add' ? Array(part.exponent).fill(part.base) : []));
}

// The largest symbolic system that Cramer's rule solves, each determinant by
// cofactors over column subsets: 2^n minors of each size.
const MINORS_LIMIT = 6;

/** Whether a system is symbolic and small enough to solve by minors. */
function symbolicMinors(a, b, ops) {
  if (typeof ops.s !== 'function' || a.length < 2 || a.length > MINORS_LIMIT) return false;
  return [...a.flat(), ...b.flat()].some((value) => value?.kind && value.kind !== 'number');
}

/**
 * The inverse as adj(A) / det(A), without a division until the end. Each
 * cofactor is a sum of products of the cleared polynomial rows, and each
 * unknown is a sum of cofactors times its right side, over the one
 * determinant. A fraction-free elimination divides symbolic entries, and
 * the algebra keeps such a quotient as a fraction whose common factors do
 * not cancel. Then each step multiplies the denominators up. Here the
 * order of each unknown is the order of the network.
 */
function solveByMinors(a, b, rowFactors, ops, variables, spend) {
  const n = a.length;
  const full = (1 << n) - 1;
  const step = () => spend(1, 'determinant');
  // The minors of the rows other than `skipped`, on each set of n-1 columns.
  const minorsWithout = (skipped) => {
    const rows = [...Array(n).keys()].filter((row) => row !== skipped);
    const minors = new Map([[0, ops.one]]);
    for (let size = 1; size <= rows.length; size++) {
      const row = rows[rows.length - size];
      for (let mask = 1; mask < full; mask++) {
        if (popCount(mask) !== size) continue;
        let sum = ops.zero;
        let sign = 1;
        for (let j = 0; j < n; j++) {
          if (!(mask & (1 << j))) continue;
          step();
          const minor = minors.get(mask & ~(1 << j));
          if (!ops.isZero(a[row][j]) && !ops.isZero(minor)) {
            const term = ops.mul(a[row][j], minor);
            sum = sign > 0 ? ops.add(sum, term) : ops.sub(sum, term);
          }
          sign = -sign;
        }
        minors.set(mask, sum);
      }
    }
    return minors;
  };
  // cofactors[row][column] = (-1)^(row + column) det(A without that row and column).
  const cofactors = [...Array(n).keys()].map((row) => {
    const minors = minorsWithout(row);
    return [...Array(n).keys()].map((column) => {
      const minor = minors.get(full & ~(1 << column));
      return (row + column) % 2 ? ops.neg(minor) : minor;
    });
  });
  let det = ops.zero;
  for (let column = 0; column < n; column++) {
    step();
    if (!ops.isZero(a[0][column])) det = ops.add(det, ops.mul(a[0][column], cofactors[0][column]));
  }
  if (ops.isZero(det)) return solveBareiss(a, b, ops, variables, spend);
  const rhsCount = b[0]?.length || 0;
  const solution = Array.from({ length: n }, () => Array(rhsCount).fill(ops.zero));
  for (let rhs = 0; rhs < rhsCount; rhs++) {
    for (let i = 0; i < n; i++) {
      let sum = ops.zero;
      for (let row = 0; row < n; row++) {
        step();
        if (!ops.isZero(b[row][rhs]) && !ops.isZero(cofactors[row][i])) sum = ops.add(sum, ops.mul(cofactors[row][i], b[row][rhs]));
      }
      // Each row factor multiplies det(A) and det(A_i) both: divide it out again.
      solution[i][rhs] = ops.isZero(sum) ? ops.zero : cancelKnownFactors(ops.div(sum, det), rowFactors);
    }
  }
  return solution;
}

function popCount(mask) {
  let count = 0;
  for (let rest = mask; rest; rest &= rest - 1) count++;
  return count;
}

function solveBareiss(a, b, ops, variables, spend) {
  const n = a.length;
  const rhsCount = b[0]?.length || 0;
  let previousPivot = ops.one;
  for (let column = 0; column < n - 1; column++) {
    const phase = 'fraction-free elimination';
    if (!swapPivotRow(a, b, column, ops)) return singularResult(variables, column, column, b, ops);
    const pivot = a[column][column];
    for (let row = column + 1; row < n; row++) {
      spend(1, phase);
      const left = a[row][column];
      if (ops.isZero(left)) continue;
      const eliminate = (values, pivotValues, from) => {
        for (let j = from; j < values.length; j++) {
          spend(5, phase);
          values[j] = ops.div(ops.sub(ops.mul(pivot, values[j]), ops.mul(left, pivotValues[j])), previousPivot);
        }
      };
      eliminate(a[row], a[column], column + 1);
      eliminate(b[row], b[column], 0);
      a[row][column] = ops.zero;
    }
    previousPivot = pivot;
  }
  if (n && ops.isZero(a[n - 1][n - 1])) return singularResult(variables, n - 1, n - 1, b, ops);

  const solution = Array.from({ length: n }, () => Array(rhsCount).fill(ops.zero));
  for (let row = n - 1; row >= 0; row--) {
    const phase = 'back substitution';
    for (let rhsColumn = 0; rhsColumn < rhsCount; rhsColumn++) {
      let remainder = b[row][rhsColumn];
      for (let j = row + 1; j < n; j++) {
        spend(2, phase);
        remainder = ops.sub(remainder, ops.mul(a[row][j], solution[j][rhsColumn]));
      }
      spend(1, phase);
      solution[row][rhsColumn] = ops.div(remainder, a[row][row]);
    }
  }
  // The last division can be the one that ends the budget.
  spend(0, 'back substitution');
  return solution;
}

/**
 * Solve `A * X = B`, returning values in the original variable order.
 * `B` is row-major (`B[row][rhsColumn]`).
 * Row swaps affect equations only, so no source-row metadata is used when
 * mapping the resulting rows back to variables.
 */
export function solveLinearSystem(A, B, options = {}) {
  const ops = validateMnaOps(options.ops || numberOps());
  const size = A.length;
  const { variables = null, maxMatrixSize = DEFAULT_MAX_MATRIX_SIZE, maxWork = DEFAULT_MAX_WORK } = options;
  if (A.some((row) => row.length !== size)) throw new RangeError('A must be square');
  if (B.length !== size) throw new RangeError(`B must have ${size} rows`);
  if (variables && variables.length !== size) throw new RangeError('variables must match A dimensions');
  if (size > maxMatrixSize) {
    return analysisFailure('matrix-size-limit', `solver matrix has ${size} unknowns; limit is ${maxMatrixSize}`, { size, limit: maxMatrixSize });
  }
  if (size === 0) return { ok: true, values: [], columns: [], variables: variables || [] };

  const spend = workGuard(maxWork, ops);
  let solved;
  try {
    solved = symbolicMinors(A, B, ops)
      ? solveByMinors(...clearedRows(cloneMatrix(A), cloneMatrix(B), ops), ops, variables, spend)
      : solveBareiss(cloneMatrix(A), cloneMatrix(B), ops, variables, spend);
  } catch (error) {
    if (error instanceof SolveStopped) return error.result;
    throw error;
  }
  if (!Array.isArray(solved)) return solved;
  const values = solved;
  const columns = Array.from({ length: values[0]?.length || 0 }, (_, column) => values.map((row) => row[column]));
  const result = { ok: true, values, columns, variables: variables || undefined };
  if (variables) {
    result.byVariable = columns.map((column) => new Map(variables.map((name, index) => [name, column[index]])));
  }
  return result;
}

/** Solve an object returned by `buildMNA`. */
export function solveMNA(system, options = {}) {
  const solved = solveLinearSystem(system.A, system.B, {
    ...options,
    ops: options.ops || system.ops,
    variables: system.unknowns,
  });
  return system.aliases?.size && solved.ok ? withAliases(solved, system) : solved;
}

/** A nullor-reduced system's folded voltages, back in its solution: each
 *  equal to the voltage it was folded into, or zero (AC ground). */
function withAliases(solved, system) {
  const ops = system.ops;
  const names = [...system.aliases.keys()];
  const variables = [...solved.variables, ...names];
  // With all unknowns folded (an opamp buffer alone), the columns are empty.
  const solvedColumns = solved.columns.length ? solved.columns : Array.from({ length: system.rhsCount }, () => []);
  const columns = solvedColumns.map((column) => [
    ...column,
    ...names.map((name) => {
      const target = system.aliases.get(name);
      return target === null ? ops.zero : column[solved.variables.indexOf(target)];
    }),
  ]);
  const values = variables.map((_, index) => columns.map((column) => column[index]));
  return {
    ...solved,
    variables,
    columns,
    values,
    byVariable: columns.map((column) => new Map(variables.map((name, index) => [name, column[index]]))),
  };
}
