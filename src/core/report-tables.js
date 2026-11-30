/**
 * A table figure as a report sets it (`figureTable`, figures.js): an HTML
 * table in the report's own type, never a picture. A math table's cells
 * are its TeX, set as MathML; a parts table's are its parts' names, sizes,
 * and values. Ruled tables (`ruled`) take the report's rules -- above, under
 * the heading, below -- and a `\hline` a rule of its own; equations
 * (`plain`) are set unruled, a `\hline` a little room.
 */

import { parseLabelRuns } from './model.js';
import { partsTableBlocks } from './parts-table.js';
import { texToMathML } from './render.js';
import { parseTabular, tableHtml } from './tabular.js';

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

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
function markupHtml(text, math = false) {
  const letters = (part) => (math ? escapeHtml(part).replace(/[A-Za-z]+/g, (word) => `<i>${word}</i>`) : escapeHtml(part));
  return parseLabelRuns(text).map((run) => (run.sub ? `<sub>${letters(run.text)}</sub>` : run.super ? `<sup>${letters(run.text)}</sup>` : letters(run.text))).join('');
}

/** A math table label (`mathTableRows`) as an HTML table. */
function mathTableHtml(label, style) {
  const lines = label.mathTableRows();
  const count = Math.max(1, ...lines.map((row) => row?.length || 0));
  // Without `columns`, TeX's align: right then left in turn.
  const columns = label.columns || 'rl'.repeat(count);
  const alignAttr = (index) => ` style="text-align:${ALIGN[columns[index]] || 'left'}"`;
  // Ruled: the rows above a first rule (under the first row or more) are the heading.
  const firstRule = lines.indexOf(null);
  const headed = style === 'ruled' && firstRule > 0 && lines.slice(firstRule + 1).some(Boolean);
  const row = (cells, tag, ruled) => {
    const cls = ruled ? ` class="${style === 'ruled' ? 'rule-above' : 'gap-above'}"` : '';
    const body = cells.length === 1 && count > 1
      ? `<${tag} colspan="${count}"${alignAttr(0)}>${mathCell(cells[0])}</${tag}>`
      : Array.from({ length: count }, (_, index) => `<${tag}${alignAttr(index)}>${mathCell(cells[index] ?? '')}</${tag}>`).join('');
    return `<tr${cls}>${body}</tr>`;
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
  return `<table class="report-table ${style}">${head.length ? `<thead>${head.join('')}</thead>` : ''}<tbody>${rows.join('')}</tbody></table>`;
}

/** A cell of a Markdown table: its `$...$` as MathML, the rest as text. */
function tabularCell(text) {
  return String(text).split(/(\$[^$]+\$)/).map((part) => (/^\$[^$]+\$$/.test(part) ? mathCell(part.slice(1, -1)) : escapeHtml(part))).join('');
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

/** A table figure (`figureTable`) of `circuit` as HTML. */
export function tableFigureHtml(circuit, { style, label }) {
  if (label.table) return partsHtml(circuit, label);
  return label.tabular ? tabularTableHtml(label) : mathTableHtml(label, style);
}
