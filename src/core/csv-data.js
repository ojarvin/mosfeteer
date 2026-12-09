/**
 * Columns of numbers read from a CSV or similar text file, for a data plot
 * (docs/figures.md). The file itself is never kept: only the traces built
 * from it go into the design.
 *
 * `readTable(text, options)` guesses what it is not told: the separator
 * (tab, semicolon, comma, or runs of spaces), the decimal sign (a decimal
 * comma when the separator is not a comma), and the rows before the data
 * (a title, a header, a simulator's notes). The last of those rows names the
 * columns when it has a name for each. Lines starting with `#`, `%`, or `//`
 * are comments. A cell is a number as JavaScript reads it, or a value with an
 * SI suffix (`1.2k`, `3n`, part-value.js); anything else is a gap.
 */

import { valueNumber } from './part-value.js';

/** The most traces a data plot draws. */
export const MAX_DATA_TRACES = 16;

const SEPARATORS = ['\t', ';', ',', ' '];
const SAMPLE_LINES = 60;
const COMMENT = /^\s*(#|%|\/\/)/;

/** A cell as a number, or NaN: `decimal` ',' reads 1,5 as 1.5. */
export function cellNumber(cell, decimal = '.') {
  let text = String(cell ?? '').trim();
  if (text.startsWith('"') && text.endsWith('"') && text.length > 1) text = text.slice(1, -1).trim();
  if (!text) return NaN;
  if (decimal === ',') text = text.replace(',', '.');
  if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return Number(text);
  if (/^[+-]?(inf|infinity|nan)$/i.test(text)) return NaN;
  return valueNumber(text);
}

/** One line's cells, split at `separator` (' ' is any run of spaces or
 *  tabs); double quotes hold a separator, and "" is a quote. With `strict`,
 *  null when a quote is left open (a cell running over lines). */
export function splitLine(line, separator, strict = false) {
  if (separator === ' ') return line.trim().split(/\s+/).filter((cell) => cell !== '');
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && !cell.trim()) quoted = true;
    else if (ch === separator) { cells.push(cell.trim()); cell = ''; } else cell += ch;
  }
  if (quoted && strict) return null;
  cells.push(cell.trim());
  return cells;
}

/** The lines that carry anything: no blank lines, no comments. */
function contentLines(text) {
  return String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/).filter((line) => line.trim() && !COMMENT.test(line));
}

const mode = (values) => {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  let best = null;
  for (const [value, count] of counts) if (!best || count > best.count || (count === best.count && value > best.value)) best = { value, count };
  return best || { value: 0, count: 0 };
};

/** How well `separator` and `decimal` read the sample: the share of lines
 *  with the usual number of cells, times the share of their cells that are
 *  numbers; 0 for one cell a line. */
function separatorScore(lines, separator, decimal) {
  const rows = lines.map((line) => splitLine(line, separator));
  const usual = mode(rows.map((row) => row.length));
  if (usual.value < 2) return 0;
  const regular = rows.filter((row) => row.length === usual.value);
  const cells = regular.flat();
  const numeric = cells.filter((cell) => Number.isFinite(cellNumber(cell, decimal))).length;
  return (usual.count / rows.length) * (numeric / Math.max(1, cells.length));
}

/** The separator and decimal sign that read the most numbers in the file's
 *  last lines (its data, past any header). */
export function guessFormat(text) {
  const lines = contentLines(text);
  const sample = lines.slice(-SAMPLE_LINES);
  let best = { separator: ',', decimal: '.', score: 0 };
  for (const separator of SEPARATORS) {
    for (const decimal of separator === ',' ? ['.'] : ['.', ',']) {
      const score = separatorScore(sample, separator, decimal);
      if (score > best.score + 1e-9) best = { separator, decimal, score };
    }
  }
  if (best.score > 0) return { separator: best.separator, decimal: best.decimal };
  // One number a line: a single column.
  const decimal = sample.some((line) => /^\s*[+-]?\d+,\d+\s*$/.test(line)) ? ',' : '.';
  return { separator: ',', decimal };
}

/** Whether a row is data: at least half its cells (and one) are numbers. */
function isDataRow(row, decimal) {
  const numbers = row.filter((cell) => Number.isFinite(cellNumber(cell, decimal))).length;
  return numbers > 0 && numbers * 2 >= row.length;
}

/** The rows before the data: the first row from which this one and the
 *  next are data. */
function guessSkip(rows, decimal) {
  for (let i = 0; i < rows.length; i++) {
    if (isDataRow(rows[i], decimal) && (i + 1 >= rows.length || isDataRow(rows[i + 1], decimal))) return i;
  }
  return rows.length;
}

/** A column's suggested scale: log when it is all positive and spans more
 *  than three decades. */
export function suggestScale(values) {
  const finite = values.filter(Number.isFinite);
  if (!finite.length || finite.some((v) => v <= 0)) return 'linear';
  let low = Infinity;
  let high = -Infinity;
  for (const v of finite) { if (v < low) low = v; if (v > high) high = v; }
  return high / low > 1e3 ? 'log' : 'linear';
}

/**
 * The table a text file holds: `{ separator, decimal, skip, header, rows,
 * names, columns, numeric, x, xs, y, scale: { x, y } }`. `rows` are the
 * content lines' cells (comments and blank lines out), `skip` how many of
 * them come before the data, `header` whether the last of those names the
 * columns. The table is as wide as its widest data row: a column that ends
 * early (a shorter trace beside a longer one) is still there. `columns[c]`
 * are column c's numbers in the data rows (NaN for a gap), `numeric` the
 * columns with two numbers or more that are at least half their cells
 * with anything in them. `xs` suggests the x columns (columnX reads each y
 * against one): the first numeric column, and with it those named as it
 * is (`time,a,time,b`) or a simulator's x,y pairs' x columns (xyPairs);
 * `x` is the first of them. `y` suggests the other numeric columns, but
 * those that repeat an x column. Each guess can be given in `options`
 * instead.
 */
export function readTable(text, options = {}) {
  const guessed = guessFormat(text);
  const separator = SEPARATORS.includes(options.separator) ? options.separator : guessed.separator;
  const decimal = options.decimal === ',' || options.decimal === '.' ? options.decimal : guessed.decimal;
  const rows = contentLines(text).map((line) => splitLine(line, separator));
  const skip = Number.isInteger(options.skip) && options.skip >= 0 ? Math.min(options.skip, rows.length) : guessSkip(rows, decimal);
  const data = rows.slice(skip);
  const width = data.length ? data.reduce((most, row) => Math.max(most, row.length), 0) : (rows[skip - 1]?.length || 0);
  const columns = Array.from({ length: width }, (_, c) => data.map((row) => cellNumber(row[c], decimal)));
  const numeric = columns.map((values, c) => [values, c]).filter(([values, c]) => {
    const numbers = values.filter(Number.isFinite).length;
    const filled = data.filter((row) => String(row[c] ?? '').trim()).length;
    return numbers >= 2 && numbers * 2 >= filled;
  }).map(([, c]) => c);
  const last = rows[skip - 1];
  const usual = data.length ? mode(data.map((row) => row.length)).value : width;
  const named = !!last && last.length >= usual && last.slice(0, usual).every((cell) => cell && !Number.isFinite(cellNumber(cell, decimal)));
  const header = typeof options.header === 'boolean' ? options.header && !!last : named;
  const names = Array.from({ length: width }, (_, c) => (header && last?.[c] ? last[c].replace(/^"|"$/g, '') : `Column ${c + 1}`));
  const x = numeric.length > 1 ? numeric[0] : null;
  const pairs = header ? xyPairs(names) : null;
  const sameName = (c) => header && names[c].trim().toLowerCase() === names[x].trim().toLowerCase();
  const xs = x === null ? [] : pairs ? [...new Set(pairs.values())] : numeric.filter((c) => c === x || sameName(c));
  // The pairs' y columns; else not an x column, nor one of the same values as one.
  const y = numeric.filter((c) => (pairs ? pairs.has(c) : !xs.includes(c) && !xs.some((k) => sameValues(columns[c], columns[k])))).slice(0, MAX_DATA_TRACES);
  return {
    separator, decimal, skip, header, rows, names, columns, numeric, x, xs, y,
    scale: { x: x === null ? 'linear' : suggestScale(columns[x]), y: suggestScale(y.flatMap((c) => columns[c])) },
  };
}

/** The x column column `c` is read against, of the x columns `xs`: the
 *  nearest one before it, else the first; null (the row number) for none. */
export function columnX(xs, c) {
  const list = xs === null || xs === undefined ? [] : Array.isArray(xs) ? xs : [xs];
  if (!list.length) return null;
  const before = list.filter((k) => k < c);
  return before.length ? Math.max(...before) : Math.min(...list);
}

/** Whether two columns hold the same numbers, gaps in the same rows. */
function sameValues(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i] || (Number.isNaN(v) && Number.isNaN(b[i])));
}

/**
 * A simulator's export of x,y column pairs (Cadence ViVA: `/out X,/out Y,
 * /in X,/in Y`): each column named `... Y` after one named `... X`. A
 * map from each y column to its x column, or null.
 */
function xyPairs(names) {
  if (names.length < 4 || names.length % 2) return null;
  const pairs = new Map();
  for (let c = 0; c < names.length; c += 2) {
    if (!/(^|[\s_])x$/i.test(names[c].trim()) || !/(^|[\s_])y$/i.test(names[c + 1].trim())) return null;
    pairs.set(c + 1, c);
  }
  return pairs;
}

/** Past this many rows a file is offered each Nth row (suggestedEvery). */
export const SUGGESTED_POINTS = 2000;

/** The N whose each Nth row keeps a file of `rows` data rows near
 *  SUGGESTED_POINTS a trace: 1 (each row) for a file that small. */
export function suggestedEvery(rows, most = SUGGESTED_POINTS) {
  return rows > most ? Math.ceil(rows / most) : 1;
}

/** Traces of `table`'s columns `y` against the x columns `xs` (one, a
 *  list, or null for the row number; columnX picks each one's):
 *  `[{ label, points: [[x, y]] }]`, points in file order, the rows missing
 *  either number left out. `every` N reads the data's rows 1, N+1, 2N+1,
 *  ... only (the same rows for each trace); 1 reads them all. */
export function tableTraces(table, xs, y, { every = 1 } = {}) {
  const step = Number.isInteger(every) && every > 1 ? every : 1;
  return y.slice(0, MAX_DATA_TRACES).map((c) => {
    const column = columnX(xs, c);
    const at = column === null ? null : table.columns[column];
    const ys = table.columns[c] || [];
    const points = [];
    ys.forEach((value, i) => {
      if (i % step) return;
      const u = at ? at[i] : i;
      if (Number.isFinite(u) && Number.isFinite(value)) points.push([u, value]);
    });
    return { label: table.names[c] || `Column ${c + 1}`, points };
  }).filter((trace) => trace.points.length > 1);
}
