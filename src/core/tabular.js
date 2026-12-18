/**
 * Markdown tables, one syntax wherever a table is written: the notes, a
 * table on the drawing (`LabelInstance#tabular`), and the report. Pure,
 * so the model, the renderer, and the notes all read it.
 *
 * A table is a heading line, its rule (`| --- | :-: | --: |`: a colon sets
 * the column's alignment), and its rows, each `| a | b |`, a `\|` a bar in
 * a cell, as is a bar inside math (`$|H|$`). Two additions to GitHub's
 * tables, for the tools' tables: a rule line among the rows is a rule across
 * the table there, and a row of one cell in a table of more columns spans
 * them all (a note under a table).
 */

import { noteCodeLines } from './notes-code.js';

/** Math in a line of a table, from its `$`: no space inside its dollar signs,
 *  and no digit after it, so `| $5 | $6 |` is two prices. */
const CELL_MATH = /\$\$[^$]+\$\$|\$(?![\s$])(?:[^$]*[^\s$\\])?\$(?!\d)/y;

/** Where a table line's columns meet: the index of each `|` that is not
 *  escaped as `\|` and not inside math. */
function cellBars(line) {
  const bars = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && /[|$]/.test(line[i + 1] || '')) { i += 1; continue; }
    if (line[i] === '|') { bars.push(i); continue; }
    if (line[i] !== '$') continue;
    CELL_MATH.lastIndex = i;
    const math = CELL_MATH.exec(line);
    if (math) i += math[0].length - 1;
  }
  return bars;
}

/** A table line's cells: split at its bars (`cellBars`), the outer ones
 *  left off, each trimmed (an escaped bar kept as written). */
export function tableLineCells(line) {
  const text = line.trim();
  const bars = cellBars(text);
  const start = bars[0] === 0 ? bars.shift() + 1 : 0;
  const end = bars.length && bars.at(-1) === text.length - 1 ? bars.pop() : text.length;
  const edges = [start - 1, ...bars, end];
  return edges.slice(1).map((edge, k) => text.slice(edges[k] + 1, edge).trim());
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TABLE_LINE = /^\s*\|/;

/** Whether a line can be a row of a table. */
export const isTableLine = (line) => TABLE_LINE.test(line);

/** Whether `lines[i]` and the rule after it start a table. */
export function isTableStart(lines, i) {
  return /^\s*\|.*\|\s*$/.test(lines[i] || '') && TABLE_RULE.test(lines[i + 1] || '');
}

/** Whether a line among a table's rows is a rule across it. */
export const isRuleLine = (line) => TABLE_LINE.test(line) && TABLE_RULE.test(line);

/** A rule cell's alignment: left `:--`, right `--:`, center `:-:`, or null. */
function ruleAlign(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : left ? 'left' : right ? 'right' : null;
}

/**
 * A table's lines read: `{ columns, align, rows }`, `rows` the heading
 * first, then each row's cells (as many as the table has columns; a row
 * of one cell that spans them stays one), a rule `null`. `lines` start at
 * the heading; the rows run when lines start with `|`.
 */
function readTable(lines) {
  const rule = tableLineCells(lines[1]);
  const raw = [lines[0], ...lines.slice(2)].map((line, index) => (index > 0 && isRuleLine(line) ? null : tableLineCells(line)));
  const columns = Math.max(rule.length, raw[0].length, ...raw.slice(1).filter((cells) => cells && cells.length > 1).map((cells) => cells.length));
  const rows = raw.map((cells, index) => {
    if (!cells) return null;
    if (index > 0 && cells.length === 1 && columns > 1) return cells;
    return Array.from({ length: columns }, (_, k) => cells[k] ?? '');
  });
  const align = Array.from({ length: columns }, (_, k) => (rule[k] ? ruleAlign(rule[k]) : null));
  return { columns, align, rows };
}

/** A whole text as one table (a table on the drawing): `readTable`'s, or
 *  null when the text is no table (a heading and its rule first, each
 *  line after a row). */
export function parseTabular(text) {
  const lines = String(text ?? '').split(/\r?\n/).filter((line) => line.trim());
  if (!isTableStart(lines, 0) || lines.slice(2).some((line) => !TABLE_LINE.test(line))) return null;
  return readTable(lines);
}

/** A cell as written, its escaped bars as bars. */
export const cellText = (cell) => cell.replace(/\\\|/g, '|');

/**
 * A table (`readTable`'s) as HTML: `cell(text, { header })` writes a cell's
 * content; `css` styles the parts -- `table`, `th`, `td`; `ruleAbove` the
 * cells of a row under a rule line, `belowRule` those of a row under any
 * rule (the heading's too), `aboveRule` those of a row over one (the last
 * row's, over the table's own) -- and `ruleClass` names a row under a rule
 * line instead.
 */
export function tableHtml({ columns, align, rows }, { cell, css = {}, ruleClass = null, tableAttrs = '' }) {
  const style = (...parts) => {
    const text = parts.filter(Boolean).join(';');
    return text ? ` style="${text}"` : '';
  };
  const alignCss = (k) => (align[k] ? `text-align:${align[k]}` : '');
  const [head, ...body] = rows;
  // A browser centers a heading: without an alignment it is on the left, as its column.
  const heading = `<thead><tr>${head.map((text, k) => `<th${style(alignCss(k) || 'text-align:left', css.th)}>${cell(cellText(text), { header: true })}</th>`).join('')}</tr></thead>`;
  const out = [];
  body.forEach((cells, index) => {
    if (!cells) return;
    // A rule line before it (not first: the heading's rule is the heading's).
    const ruled = index > 0 && body[index - 1] === null && body.slice(0, index - 1).some(Boolean);
    const below = index === 0 || body[index - 1] === null;
    const above = index === body.length - 1 || body[index + 1] === null;
    const rowAttr = ruled && ruleClass ? ` class="${ruleClass}"` : '';
    const extra = [ruled ? css.ruleAbove : '', below ? css.belowRule : '', above ? css.aboveRule : ''];
    const tds = cells.length === 1 && columns > 1
      ? `<td colspan="${columns}"${style(css.td, ...extra)}>${cell(cellText(cells[0]), { header: false })}</td>`
      : cells.map((text, k) => `<td${style(alignCss(k), css.td, ...extra)}>${cell(cellText(text), { header: false })}</td>`).join('');
    out.push(`<tr${rowAttr}>${tds}</tr>`);
  });
  return `<table${tableAttrs}${style(css.table)}>${heading}<tbody>${out.join('')}</tbody></table>`;
}

/** Text's width as the source shows it: a character a column. */
const sourceWidth = (text) => [...text].length;

/** A table's source with its columns lined up: each cell padded to its
 *  column's widest (to the right, centered, or to the left by its
 *  alignment), the rule's dashes as wide, its colons kept; a rule among
 *  the rows as wide, and a row of one spanning cell as it is. */
export function formatNotesTable({ rows, align = [], indent = '' }) {
  const columns = Math.max(1, ...rows.filter(Boolean).map((row) => row.length));
  const spans = (row) => row.length === 1 && columns > 1;
  const sized = rows.filter((row, index) => row && (index === 0 || !spans(row)));
  const widths = Array.from({ length: columns }, (_, k) => Math.max(3, ...sized.map((row) => sourceWidth(row[k] ?? ''))));
  const pad = (cell, k) => {
    const room = widths[k] - sourceWidth(cell);
    if (align[k] === 'right') return ' '.repeat(room) + cell;
    if (align[k] === 'center') return ' '.repeat(Math.floor(room / 2)) + cell + ' '.repeat(Math.ceil(room / 2));
    return cell + ' '.repeat(room);
  };
  const line = (row) => `${indent}| ${widths.map((_, k) => pad(row[k] ?? '', k)).join(' | ')} |`;
  const rule = (aligned) => `${indent}| ${widths.map((w, k) => {
    const a = aligned ? align[k] : null;
    return `${a === 'left' || a === 'center' ? ':' : '-'}${'-'.repeat(w - 2)}${a === 'right' || a === 'center' ? ':' : '-'}`;
  }).join(' | ')} |`;
  const body = rows.slice(1).map((row) => (!row ? rule(false) : spans(row) ? `${indent}| ${row[0]} |` : line(row)));
  return [line(rows[0] || []), rule(true), ...body].join('\n');
}

/**
 * The Markdown table the source's `caret` stands in (never inside fenced
 * code): `{ from, to, indent, rows, align, row, column }` -- `from`..`to`
 * its lines' span, `rows` its cells (`readTable`'s), `align` each column's
 * alignment, and the text cursor's row (the rule under the heading counts as the
 * heading's) and column. Null when the text cursor is in no table.
 */
export function notesTableAt(text, caret) {
  const lines = String(text ?? '').split('\n');
  const starts = [];
  let at = 0;
  for (const line of lines) { starts.push(at); at += line.length + 1; }
  const line = starts.findLastIndex((start) => start <= caret);
  if (line < 0 || !TABLE_LINE.test(lines[line])) return null;
  const code = noteCodeLines(lines);
  let first = -1;
  for (let i = 0; i <= line; i++) {
    if (code[i]) { first = -1; continue; }
    if (first >= 0 && TABLE_LINE.test(lines[i])) continue;
    first = isTableStart(lines, i) ? i : -1;
  }
  if (first < 0) return null;
  let last = first + 1;
  while (last + 1 < lines.length && TABLE_LINE.test(lines[last + 1])) last += 1;
  const { align, rows } = readTable(lines.slice(first, last + 1));
  const row = line <= first + 1 ? 0 : line - first - 1;
  // The text cursor's cell: the bars before it on its line.
  const before = lines[line].slice(0, caret - starts[line]);
  const bars = cellBars(lines[line]).filter((bar) => bar < before.length).length;
  const cells = rows[row] ? rows[row].length : align.length;
  const column = Math.max(0, Math.min(cells - 1, bars - (/^\s*\|/.test(before) ? 1 : 0)));
  return { from: starts[first], to: starts[last] + lines[last].length, indent: lines[first].match(/^\s*/)[0], rows, align, row, column };
}

/** Alt+Shift keys on a table being written, in the notes and on the
 *  drawing: what each does (`editNotesTable`). */
export const TABLE_KEYS = Object.freeze({ F: 'format', ArrowLeft: 'move-column-left', ArrowRight: 'move-column-right', ArrowUp: 'move-row-up', ArrowDown: 'move-row-down' });

/** What a table edit can do (`editNotesTable`), with whether it applies to
 *  `table` at its text cursor's cell. */
export function notesTableActions(table) {
  const columns = table.rows[0].length;
  const rows = table.rows.length;
  // A rule or a spanning row has no column of its own.
  const own = !!table.rows[table.row] && (table.row === 0 || table.rows[table.row].length === columns);
  return {
    format: true,
    'insert-column-left': own,
    'insert-column-right': own,
    'move-column-left': own && table.column > 0,
    'move-column-right': own && table.column < columns - 1,
    'delete-column': own && columns > 1,
    'insert-row-above': table.row > 0,
    'insert-row-below': true,
    'move-row-up': table.row > 1,
    'move-row-down': table.row > 0 && table.row < rows - 1,
    'delete-row': table.row > 0,
    'align-left': own,
    'align-center': own,
    'align-right': own,
    'align-none': own,
  };
}

/** The index of the next bar (`cellBars`) from `start`, or the line's end. */
const nextBar = (line, start) => cellBars(line).find((bar) => bar >= start) ?? line.length;

/**
 * The source after a table edit at the text cursor's cell: `action` one of
 * `notesTableActions`' (`format` lines the columns up; each edit does).
 * `{ text, caret, from, to, block }`, the text cursor at the start of the cell it
 * was in, as the edit moved it; null when the text cursor is in no table or the
 * action does not apply there.
 */
export function editNotesTable(text, caret, action) {
  const table = notesTableAt(text, caret);
  if (!table || !notesTableActions(table)[action]) return null;
  let { row, column } = table;
  const columns = table.rows[0].length;
  const rows = table.rows.map((cells) => (cells ? [...cells] : null));
  const align = [...table.align];
  // The rows with a cell in each column: a rule or a spanning row has none.
  const full = rows.filter((cells) => cells && cells.length === columns);
  const swap = (list, a, b) => { [list[a], list[b]] = [list[b], list[a]]; };
  switch (action) {
    case 'insert-column-left':
    case 'insert-column-right': {
      const at = column + (action === 'insert-column-right' ? 1 : 0);
      for (const cells of full) cells.splice(at, 0, '');
      align.splice(at, 0, null);
      column = at;
      break;
    }
    case 'move-column-left':
    case 'move-column-right': {
      const to = column + (action === 'move-column-left' ? -1 : 1);
      for (const cells of full) swap(cells, column, to);
      swap(align, column, to);
      column = to;
      break;
    }
    case 'delete-column':
      for (const cells of full) cells.splice(column, 1);
      align.splice(column, 1);
      column = Math.min(column, columns - 2);
      break;
    case 'insert-row-above':
    case 'insert-row-below': {
      const at = row + (action === 'insert-row-below' ? 1 : 0);
      rows.splice(at, 0, Array.from({ length: full[0].length }, () => ''));
      row = at;
      column = Math.min(column, full[0].length - 1);
      break;
    }
    case 'move-row-up':
    case 'move-row-down': {
      const to = row + (action === 'move-row-up' ? -1 : 1);
      swap(rows, row, to);
      row = to;
      break;
    }
    case 'delete-row':
      rows.splice(row, 1);
      row = Math.min(row, rows.length - 1);
      break;
    case 'align-left': case 'align-center': case 'align-right': case 'align-none':
      align[column] = action === 'align-none' ? null : action.slice(6);
      break;
    default:
  }
  const block = formatNotesTable({ rows, align, indent: table.indent });
  // The text cursor's cell: its line (the rule after the heading), past its bar.
  const lines = block.split('\n');
  const lineIndex = row === 0 ? 0 : row + 1;
  const offset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
  const line = lines[lineIndex];
  const cellColumn = rows[row] && rows[row].length > 1 ? column : 0;
  let bar = table.indent.length;
  for (let k = 0; k < cellColumn; k++) bar = nextBar(line, bar + 1);
  // At the cell's text, or just past its bar's space when it is empty.
  const end = nextBar(line, bar + 1);
  const lead = cellTextStart(line.slice(bar + 1, end));
  return {
    text: text.slice(0, table.from) + block + text.slice(table.to),
    caret: table.from + offset + bar + 1 + lead,
    from: table.from, to: table.to, block,
  };
}

/** A whole table's text lined up (`formatNotesTable`); text that is no
 *  table as it is. */
export function formatTabular(text) {
  const lines = String(text ?? '').split(/\r?\n/).filter((line) => line.trim());
  if (!parseTabular(text)) return String(text ?? '');
  const { align, rows } = readTable(lines);
  return formatNotesTable({ rows, align });
}

const TEX_ALIGN = { l: 'left', c: 'center', r: 'right' };

/**
 * A math table (TeX: cells split at `&`, `\hline` a rule; the analysis
 * tools write them) as a Markdown table: the lines above its first rule
 * the heading (an empty heading without one), a later rule a rule line, a
 * line without `&` a spanning row; a cell wholly `\text{...}` its text, a
 * number as it is, any other its TeX in `$...$`. `columns` (l, c, r each) aligns the columns.
 */
export function texTableMarkdown(text, columns = '') {
  const lines = String(text).split(/\r?\n/).map((line) => (line.trim() === '\\hline' ? null : line.split(/(?<!\\)&/)));
  const count = Math.max(1, ...lines.map((cells) => cells?.length || 0));
  const cell = (tex) => {
    const source = tex.trim();
    if (!source) return '';
    const plain = source.match(/^\\text\{([^{}]*)\}$/);
    // A number reads the same as text: 0, 1, 2.5.
    const number = /^[-+]?\d+(?:\.\d+)?$/.test(source);
    return (plain ? plain[1] : number ? source : `$${source}$`).replace(/\|/g, '\\|');
  };
  const firstRule = lines.indexOf(null);
  const headed = firstRule > 0;
  const head = headed ? lines.slice(0, firstRule) : [];
  // One heading line; more lines above the rule become rows.
  const heading = head.length ? head[0].map(cell) : Array.from({ length: count }, () => '');
  const rest = headed ? [...head.slice(1), ...lines.slice(firstRule + 1)] : lines;
  const rows = [Array.from({ length: count }, (_, k) => heading[k] ?? '')];
  for (const cells of rest) {
    if (!cells) { if (rows.length > 1) rows.push(null); continue; }
    rows.push(cells.length === 1 && count > 1 ? [cell(cells[0])] : Array.from({ length: count }, (_, k) => cell(cells[k] ?? '')));
  }
  while (rows.length > 1 && rows.at(-1) === null) rows.pop();
  const align = Array.from({ length: count }, (_, k) => TEX_ALIGN[columns?.[k]] || null);
  return formatNotesTable({ rows, align });
}

/** Where to write in a cell's source: at its text, or after the space that
 *  follows the bar of an empty cell. */
export const cellTextStart = (source) => (source.trim() ? source.search(/\S/) : Math.min(1, source.length));

/** Where a cell's text starts (`tableCellSpan`), for the text cursor of an edit. */
export function tableCellCaret(text, row, column) {
  const span = tableCellSpan(text, row, column);
  return span && span.start + cellTextStart(text.slice(span.start, span.end));
}

/** Where a cell is in a table's text, `{ start, end }`: `row` counts the
 *  rows with cells (the heading 0, rule lines skipped, as a drawn table's
 *  rows are), `column` the cells in it. An edit at that cell
 *  (`editNotesTable`) takes its start. Null past the table. */
export function tableCellSpan(text, row, column) {
  const lines = String(text ?? '').split('\n');
  let at = 0;
  let count = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const cells = i === 1 || (i > 1 && isRuleLine(line)) ? null : line;
    if (cells !== null && TABLE_LINE.test(line) && ++count === row) {
      let bar = line.indexOf('|');
      for (let k = 0; k < column; k++) {
        const next = nextBar(line, bar + 1);
        if (next >= line.length - 1) break;
        bar = next;
      }
      return { start: at + bar + 1, end: at + nextBar(line, bar + 1) };
    }
    at += line.length + 1;
  }
  return null;
}
