/**
 * A table figure as a report sets it (`figureTable`, figures.js): an HTML
 * table in the report's own type, never a picture. A math table's cells
 * are its TeX, set as MathML; a parts table's are its parts' names, sizes,
 * and values. Ruled tables (`ruled`) take the report's rules -- above, under
 * the heading, below -- and a `\hline` a rule of its own; equations have
 * no heading, their long lines broken to the page (tex-break.js).
 */

import { parseLabelRuns } from './model.js';
import { partsTableBlocks } from './parts-table.js';
import { texToMathML } from './render.js';
import { parseTabular, tableHtml } from './tabular.js';
import { mathPieces } from './tex-markup.js';
import { breakTex, estimateTexWidth } from './tex-break.js';
import { escapeHtml } from './style.js';

const ALIGN = { l: 'left', c: 'center', r: 'right' };

/** A cell's TeX as inline MathML; an empty cell is empty. */
function mathCell(tex) {
  if (!String(tex).trim()) return '';
  try {
    return texToMathML(tex).replace('display="block"', 'display="inline"');
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

/** Label markup (`M_{1}`) as HTML: its scripts as such, and with `math`
 *  each letter italic, digits and signs upright, as TeX sets a name. */
export function markupHtml(text, math = false) {
  const letters = (part) => (math ? escapeHtml(part).replace(/[A-Za-z]+/g, (word) => `<i>${word}</i>`) : escapeHtml(part));
  return parseLabelRuns(text).map((run) => (run.sub ? `<sub>${letters(run.text)}</sub>` : run.super ? `<sup>${letters(run.text)}</sup>` : letters(run.text))).join('');
}

/** A cell's room on each side, in em of the report's 10.5 pt text (8 pt). */
const CELL_PAD_EM = 8 / 10.5;

/**
 * A math table label (`mathTableRows`) as an HTML table. Equations
 * (`style` 'equations') have no heading, a `\hline` a rule; a table of
 * them written as TeX before has its heading over its first rule. A cell
 * of the last column too wide for what the page leaves it (`widthEm`, as
 * `measure(tex)` measures, in em) is broken into lines (`breakTex`), each
 * a row of its own, the lines after the first under its right-hand side.
 */
function mathTableHtml(label, style, { widthEm = Infinity, measure = estimateTexWidth } = {}) {
  const lines = label.mathTableRows();
  const count = Math.max(1, ...lines.map((row) => row?.length || 0));
  // Without `columns`, TeX's align: right then left in turn.
  const columns = label.columns || 'rl'.repeat(count);
  const alignCss = (index) => `text-align:${ALIGN[columns[index]] || 'left'}`;
  const firstRule = lines.indexOf(null);
  const headed = style !== 'equations' && firstRule > 0 && lines.slice(firstRule + 1).some(Boolean);
  // The room the last column has: the page's, less the other columns' widest
  // cells and each cell's padding.
  const full = lines.filter((cells) => cells && cells.length === count);
  const others = Array.from({ length: count - 1 }, (_, k) => Math.max(0, ...full.map((cells) => measure(cells[k] || ''))));
  const room = widthEm - others.reduce((sum, w) => sum + w, 0) - 2 * CELL_PAD_EM * count;
  // A line's indent: under the right-hand side, or none for a new equation of the row.
  const indentOf = (broken, n) => broken.indents?.[n] ?? broken.lead;
  // A line too wide to break is set smaller, just enough to fit (tex-break.js scales).
  const sized = (scales, n) => (scales?.[n] < 1 ? `;font-size:${(scales[n] * 100).toFixed(1)}%` : '');
  const row = (cells, tag, ruled) => {
    const cls = ruled ? ' class="rule-above"' : '';
    const td = (k, tex, css = '') => `<${tag} style="${alignCss(k)}${css}">${mathCell(tex)}</${tag}>`;
    if (cells.length === 1 && count > 1) {
      const broken = tag === 'td' ? breakTex(cells[0], { width: widthEm - 2 * CELL_PAD_EM, measure }) : { lines: [cells[0]], lead: 0 };
      return broken.lines.map((tex, n) => `<tr${n ? '' : cls}><${tag} colspan="${count}" style="${alignCss(0)}${n ? `;padding-left:calc(8pt + ${indentOf(broken, n).toFixed(2)}em)` : ''}${sized(broken.scales, n)}">${mathCell(tex)}</${tag}></tr>`).join('');
    }
    const last = cells[count - 1] ?? '';
    const broken = tag === 'td' ? breakTex(last, { width: room, measure }) : { lines: [last], lead: 0 };
    const head = Array.from({ length: count - 1 }, (_, k) => td(k, cells[k] ?? '')).join('');
    const first = `<tr${cls}>${head}${td(count - 1, broken.lines[0], sized(broken.scales, 0))}</tr>`;
    // A broken line's rest: under its right-hand side, the other cells empty.
    const rest = broken.lines.slice(1).map((tex, n) => `<tr class="continued">${`<${tag}></${tag}>`.repeat(count - 1)}<${tag} style="text-align:left;padding-left:calc(8pt + ${indentOf(broken, n + 1).toFixed(2)}em)${sized(broken.scales, n + 1)}">${mathCell(tex)}</${tag}></tr>`).join('');
    return first + rest;
  };
  const rows = [];
  let pending = false;
  const head = [];
  lines.forEach((cells, index) => {
    if (!cells) {
      // The heading's own rule is the heading's border.
      if (!(headed && index === firstRule)) pending = true;
      return;
    }
    if (headed && index < firstRule) head.push(row(cells, 'th', false));
    else rows.push(row(cells, 'td', pending && rows.length > 0));
    pending = false;
  });
  return `<table class="report-table ruled${style === 'equations' ? ' equations' : ''}">${head.length ? `<thead>${head.join('')}</thead>` : ''}<tbody>${rows.join('')}</tbody></table>`;
}

/** A cell of a Markdown table: its `$...$` as MathML, the rest as text. */
function tabularCell(text) {
  return mathPieces(text).map((part) => (part.tex === undefined ? escapeHtml(part.text) : mathCell(part.tex))).join('');
}

/** A table on the drawing (`tabular`: a Markdown table) as an HTML table,
 *  ruled as the notes' tables are. */
function tabularTableHtml(label) {
  const table = parseTabular(label.text);
  if (!table) return `<p>${escapeHtml(label.text)}</p>`;
  return tableHtml(table, { cell: tabularCell, ruleClass: 'rule-above', tableAttrs: ' class="report-table ruled"' });
}

/** A parts table as an HTML table: each block under its own heading. */
function partsHtml(circuit, label) {
  const blocks = partsTableBlocks(circuit, label.table);
  if (!blocks.length) return '<table class="report-table ruled"><tbody><tr><td>No sized parts</td></tr></tbody></table>';
  const count = 1 + Math.max(...blocks.map((block) => block.columns.length));
  const body = blocks.map((block, index) => {
    const pad = (cells) => cells + '<td></td>'.repeat(count - 1 - block.columns.length);
    const head = `<tr class="parts-head${index ? ' rule-above' : ''}"><th></th>${block.columns.map(([name]) => `<th style="text-align:right">${escapeHtml(name)}</th>`).join('')}${'<th></th>'.repeat(count - 1 - block.columns.length)}</tr>`;
    const rows = block.rows.map(({ name, cells }) => `<tr><td>${markupHtml(name, true)}</td>${pad(block.columns.map(([, key]) => `<td style="text-align:right">${markupHtml(cells[key] || '', key === 'value' && cells.symbol)}</td>`).join(''))}</tr>`);
    return `<tbody>${head}${rows.join('')}</tbody>`;
  }).join('');
  return `<table class="report-table ruled parts">${body}</table>`;
}

/** A table figure (`figureTable`) of `circuit` as HTML; `sizing` (`{ widthEm,
 *  measure }`) breaks its long equations to the page. */
export function tableFigureHtml(circuit, { style, label }, sizing = {}) {
  if (label.table) return partsHtml(circuit, label);
  return label.tabular ? tabularTableHtml(label) : mathTableHtml(label, style, sizing);
}
