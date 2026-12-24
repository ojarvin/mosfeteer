/**
 * Exact multi-RHS linear solver for the matrix produced by mna.js.
 *
 * The solver uses only the MNA algebra contract: `zero`, `one`, `add`, `sub`,
 * `mul`, `div`, `neg`, and `isZero`. Pivoting chooses the first nonzero row in
 * each column, making results deterministic for symbolic values. Bareiss
 * elimination keeps intermediate values fraction-free when the injected
 * algebra supports exact division; set `fractionFree: false` for a plain
 * normalized elimination pass.
 */

import { numberOps, validateMnaOps } from './mna.js';
import { analysisFailure } from './shared.js';
import { cancelKnownFactors } from './polynomial-gcd.js';

const DEFAULT_MAX_MATRIX_SIZE = 256;
const DEFAULT_MAX_WORK = 1_000_000;

function isMatrix(value) {
  return Array.isArray(value) && (value.length === 0 || Array.isArray(value[0]));
}

function cloneMatrix(matrix) {
  return matrix.map((row) => [...row]);
}

function assertMatrix(matrix, name, rows = null, columns = null) {
  if (!isMatrix(matrix)) throw new TypeError(`${name} must be a matrix`);
  const width = matrix.length ? matrix[0].length : columns ?? 0;
  if (matrix.some((row) => !Array.isArray(row) || row.length !== width)) {
    throw new RangeError(`${name} rows must have equal length`);
  }
  if (rows !== null && matrix.length !== rows) throw new RangeError(`${name} must have ${rows} rows`);
  if (columns !== null && width !== columns) throw new RangeError(`${name} must have ${columns} columns`);
  return { rows: matrix.length, columns: width };
}

function normalizeRhs(rhs, rowCount, ops) {
  if (rhs === undefined) return Array.from({ length: rowCount }, () => [ops.zero]);
  if (rowCount === 0 && Array.isArray(rhs) && rhs.length === 0) return [];
  if (!isMatrix(rhs)) {
    if (!Array.isArray(rhs) || rhs.length !== rowCount) throw new RangeError(`B must have ${rowCount} rows`);
    return rhs.map((value) => [value]);
  }
  const shape = assertMatrix(rhs, 'B', rowCount);
  if (shape.columns < 1) throw new RangeError('B must have at least one RHS column');
  return cloneMatrix(rhs);
}

const failure = analysisFailure;

function finiteLimit(value, fallback, name) {
  const limit = value ?? fallback;
  if (!Number.isSafeInteger(limit) || limit < 0) throw new RangeError(`${name} must be a finite non-negative integer`);
  return limit;
}

function budgetFailure(ops, phase) {
  const budget = ops.budget;
  if (!budget?.exceeded) return null;
  return failure('operation-budget', `symbolic operation budget exhausted during ${phase}`, {
    phase,
    budget: { used: budget.used, limit: budget.limit },
  });
}

function workGuard(limit) {
  let used = 0;
  return {
    step(amount = 1) {
      used += amount;
      return used <= limit;
    },
    get used() { return used; },
  };
}

function workFailure(guard) {
  return failure('solver-work-limit', `solver work limit exhausted after ${guard.used} operations`, {
    work: guard.used,
  });
}

function singularResult(variables, pivotColumn, pivotRow, rhs, ops) {
  const variable = variables?.[pivotColumn] || `column ${pivotColumn}`;
  const inconsistent = rhs[pivotRow]?.some((value) => !ops.isZero(value)) || false;
  return failure(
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

function solveNormalized(a, b, ops, variables, guard) {
  const n = a.length;
  const rhsCount = b[0]?.length || 0;
  for (let column = 0; column < n; column++) {
    const budgetError = budgetFailure(ops, 'normalized elimination');
    if (budgetError) return budgetError;
    if (!swapPivotRow(a, b, column, ops)) return singularResult(variables, column, column, b, ops);
    const pivot = a[column][column];
    if (ops.isZero(pivot)) return singularResult(variables, column, column, b, ops);
    for (let j = column; j < n; j++) {
      if (!guard.step()) return workFailure(guard);
      a[column][j] = ops.div(a[column][j], pivot);
      const budgetError = budgetFailure(ops, 'normalized elimination');
      if (budgetError) return budgetError;
    }
    for (let rhsColumn = 0; rhsColumn < rhsCount; rhsColumn++) {
      if (!guard.step()) return workFailure(guard);
      b[column][rhsColumn] = ops.div(b[column][rhsColumn], pivot);
      const budgetError = budgetFailure(ops, 'normalized elimination');
      if (budgetError) return budgetError;
    }
    for (let row = 0; row < n; row++) {
      if (row === column) continue;
      if (!guard.step()) return workFailure(guard);
      const factor = a[row][column];
      if (ops.isZero(factor)) continue;
      for (let j = column; j < n; j++) {
        if (!guard.step(2)) return workFailure(guard);
        a[row][j] = ops.sub(a[row][j], ops.mul(factor, a[column][j]));
        const budgetError = budgetFailure(ops, 'normalized elimination');
        if (budgetError) return budgetError;
      }
      for (let rhsColumn = 0; rhsColumn < rhsCount; rhsColumn++) {
        if (!guard.step(2)) return workFailure(guard);
        b[row][rhsColumn] = ops.sub(b[row][rhsColumn], ops.mul(factor, b[column][rhsColumn]));
        const budgetError = budgetFailure(ops, 'normalized elimination');
        if (budgetError) return budgetError;
      }
      a[row][column] = ops.zero;
    }
  }
  return b;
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
function solveByMinors(a, b, rowFactors, ops, variables, guard) {
  const n = a.length;
  const full = (1 << n) - 1;
  const step = () => {
    if (!guard.step()) throw new MinorsLimit(workFailure(guard));
    const budgetError = budgetFailure(ops, 'determinant');
    if (budgetError) throw new MinorsLimit(budgetError);
  };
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
  try {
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
    if (ops.isZero(det)) return solveBareiss(a, b, ops, variables, guard);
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
  } catch (error) {
    if (error instanceof MinorsLimit) return error.result;
    throw error;
  }
}

class MinorsLimit extends Error {
  constructor(result) {
    super(result.error);
    this.result = result;
  }
}

function popCount(mask) {
  let count = 0;
  for (let rest = mask; rest; rest &= rest - 1) count++;
  return count;
}

function solveBareiss(a, b, ops, variables, guard) {
  const n = a.length;
  const rhsCount = b[0]?.length || 0;
  let previousPivot = ops.one;
  for (let column = 0; column < n - 1; column++) {
    const budgetError = budgetFailure(ops, 'fraction-free elimination');
    if (budgetError) return budgetError;
    if (!swapPivotRow(a, b, column, ops)) return singularResult(variables, column, column, b, ops);
    const pivot = a[column][column];
    if (ops.isZero(pivot)) return singularResult(variables, column, column, b, ops);
    if (ops.isZero(previousPivot)) {
      return failure('singular', `cannot divide by zero Bareiss pivot before ${variables?.[column] || `column ${column}`}`, {
        pivotColumn: column,
        pivotRow: column,
        variables,
      });
    }
    for (let row = column + 1; row < n; row++) {
      if (!guard.step()) return workFailure(guard);
      const left = a[row][column];
      if (ops.isZero(left)) continue;
      for (let j = column + 1; j < n; j++) {
        if (!guard.step(5)) return workFailure(guard);
        const numerator = ops.sub(ops.mul(pivot, a[row][j]), ops.mul(left, a[column][j]));
        a[row][j] = ops.div(numerator, previousPivot);
        const budgetError = budgetFailure(ops, 'fraction-free elimination');
        if (budgetError) return budgetError;
      }
      for (let rhsColumn = 0; rhsColumn < rhsCount; rhsColumn++) {
        if (!guard.step(5)) return workFailure(guard);
        const numerator = ops.sub(ops.mul(pivot, b[row][rhsColumn]), ops.mul(left, b[column][rhsColumn]));
        b[row][rhsColumn] = ops.div(numerator, previousPivot);
        const budgetError = budgetFailure(ops, 'fraction-free elimination');
        if (budgetError) return budgetError;
      }
      a[row][column] = ops.zero;
    }
    previousPivot = pivot;
  }
  if (n && ops.isZero(a[n - 1][n - 1])) return singularResult(variables, n - 1, n - 1, b, ops);

  const solution = Array.from({ length: n }, () => Array(rhsCount).fill(ops.zero));
  for (let row = n - 1; row >= 0; row--) {
    const budgetError = budgetFailure(ops, 'back substitution');
    if (budgetError) return budgetError;
    const pivot = a[row][row];
    if (ops.isZero(pivot)) return singularResult(variables, row, row, b, ops);
    for (let rhsColumn = 0; rhsColumn < rhsCount; rhsColumn++) {
      let remainder = b[row][rhsColumn];
      for (let j = row + 1; j < n; j++) {
        if (!guard.step(2)) return workFailure(guard);
        remainder = ops.sub(remainder, ops.mul(a[row][j], solution[j][rhsColumn]));
        const budgetError = budgetFailure(ops, 'back substitution');
        if (budgetError) return budgetError;
      }
      if (!guard.step()) return workFailure(guard);
      solution[row][rhsColumn] = ops.div(remainder, pivot);
      const budgetError = budgetFailure(ops, 'back substitution');
      if (budgetError) return budgetError;
    }
  }
  return solution;
}

/**
 * Solve `A * X = B`, returning values in the original variable order.
 * `B` is row-major (`B[row][rhsColumn]`); a single RHS can also be a vector.
 * Row swaps affect equations only, so no source-row metadata is used when
 * mapping the resulting rows back to variables.
 */
export function solveLinearSystem(A, B, options = {}) {
  const ops = validateMnaOps(options.ops || numberOps());
  const aShape = assertMatrix(A, 'A');
  if (aShape.rows !== aShape.columns) throw new RangeError('A must be square');
  const maxMatrixSize = finiteLimit(options.maxMatrixSize, DEFAULT_MAX_MATRIX_SIZE, 'maxMatrixSize');
  if (aShape.rows > maxMatrixSize) {
    return failure('matrix-size-limit', `solver matrix has ${aShape.rows} unknowns; limit is ${maxMatrixSize}`, {
      size: aShape.rows,
      limit: maxMatrixSize,
    });
  }
  const maxWork = finiteLimit(options.maxWork, DEFAULT_MAX_WORK, 'maxWork');
  const guard = workGuard(maxWork);
  const b = normalizeRhs(B, aShape.rows, ops);
  const variables = options.variables || options.unknowns || null;
  if (variables && variables.length !== aShape.rows) throw new RangeError('variables must match A dimensions');
  if (aShape.rows === 0) {
    const values = [];
    return { ok: true, values, solution: values, columns: [], variables: variables || [] };
  }

  const solved = options.fractionFree === false
    ? solveNormalized(cloneMatrix(A), b, ops, variables, guard)
    : (symbolicMinors(A, b, ops) ? solveByMinors(...clearedRows(cloneMatrix(A), cloneMatrix(b), ops), ops, variables, guard) : solveBareiss(cloneMatrix(A), b, ops, variables, guard));
  if (!Array.isArray(solved)) return solved;
  const values = cloneMatrix(solved);
  const columns = Array.from({ length: values[0]?.length || 0 }, (_, column) => values.map((row) => row[column]));
  const result = { ok: true, values, solution: values, columns, variables: variables || undefined };
  if (variables) {
    result.byVariable = columns.map((column) => new Map(variables.map((name, index) => [name, column[index]])));
  }
  return result;
}

/** Solve an object returned by `buildMNA`. */
export function solveMNA(system, options = {}) {
  if (!system || !Array.isArray(system.A) || !Array.isArray(system.B)) {
    throw new TypeError('solveMNA requires a system returned by buildMNA');
  }
  const solved = solveLinearSystem(system.A, system.B, {
    ...options,
    ops: options.ops || system.ops,
    variables: options.variables || system.unknowns,
  });
  return system.aliases?.size && solved.ok ? withAliases(solved, system) : solved;
}

/** A nullor-reduced system's folded voltages, back in its solution: each
 *  equal to the voltage it was folded into, or zero (AC ground). */
function withAliases(solved, system) {
  const ops = system.ops;
  const names = [...system.aliases.keys()];
  const variables = [...solved.variables, ...names];
  // With every unknown folded (an opamp buffer alone), the columns are empty.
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
    solution: values,
    byVariable: columns.map((column) => new Map(variables.map((name, index) => [name, column[index]]))),
  };
}
