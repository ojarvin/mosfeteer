/**
 * The caption a figure gets when a tool puts it in the notes (the Outline,
 * Insert, Add to notes): what the figure shows, read from the figure itself.
 * A plot names its curves, equations the quantities they give, a truth
 * table its outputs. A name that a caption cannot hold (one with a
 * bracket) leaves the general words.
 */

import { figureTable } from './figures.js';
import { partKind, partsTableParts } from './parts-table.js';
import { axisName, traceName } from './plot-spec.js';
import { stripMathDelimiters, textWithMathTex } from './tex-markup.js';

/** The most names a caption lists; with more it has the general words. */
const MAX_NAMES = 4;

const SOURCE_NAMES = { 'small-signal': 'small-signal', 'signal-flow': 'signal-flow', 'switched-cap': 'switched-capacitor', logic: 'logic', synthesis: 'logic' };

/** Words as a list: `a`, `a and b`, `a, b, and c`. */
export const listText = (items) => (items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`);

/** TeX names as one list in a caption, or null: none, too many, or one
 *  that the syntax of an embed cannot hold. */
function nameList(texts) {
  const names = [...new Set(texts.map((tex) => String(tex ?? '').trim()).filter(Boolean))];
  if (!names.length || names.length > MAX_NAMES || names.some((name) => /[[\]\n$]/.test(name))) return null;
  return listText(names.map((name) => (/^\\text\{[^{}\\]*\}$/.test(name) ? name.slice(6, -1) : `$${name}$`)));
}

/** The curves a plot shows, as a list; those behind for comparison are not named. */
const curveNames = (plot) => nameList((plot.traces || [])
  .filter((trace) => !trace.hidden && !trace.background && !trace.start && trace.phaseOf === undefined)
  .map((trace) => axisName(traceName(trace))));

function plotCaption(plot) {
  if (!plot) return 'Plot.';
  const of = (words, names) => (names ? `${words} of ${names}.` : null);
  if (plot.kind === 'data') {
    const own = (label) => nameList([textWithMathTex(String(label ?? ''))]);
    const y = own(plot.y.label) || nameList(plot.traces.map((trace) => trace.label));
    const x = own(plot.x.label);
    const file = plot.file && !/[[\]\n]/.test(plot.file) ? plot.file : null;
    if (y && x) return `Data: ${y} against ${x}${file ? ` (${file})` : ''}.`;
    return file ? `Data from ${file}.` : 'Data.';
  }
  const names = curveNames(plot);
  switch (plot.kind) {
    case 'response': {
      if (plot.quantity === 'phase') return of('Phase', names) || 'Phase response.';
      if (plot.units === 'dBFS') return of('Spectrum', names) || 'Spectrum.';
      if (plot.traces.some((trace) => trace.phaseOf !== undefined)) return of('Magnitude and phase', names) || 'Frequency response.';
      return of('Magnitude', names) || 'Frequency response.';
    }
    case 'step': return of('Step response', names) || 'Step response.';
    case 'wave': return of('Waveforms', names) || 'Waveforms.';
    case 'swing': return of('Peak swing', names)?.replace(/\.$/, ' against the input amplitude.') || 'Signal swing.';
    case 'locus': {
      const parameter = nameList([plot.parameter]);
      const what = nameList([axisName(traceName(plot))]);
      return `Root locus${what ? ` of ${what}` : ''}${parameter ? ` as ${parameter} changes` : ''}.`;
    }
    default: {
      const quantity = nameList([plot.quantity]);
      return of(plot.phase ? 'Phase' : 'Bode plot', quantity) || 'Bode plot.';
    }
  }
}

/** The left sides of a table of equations, down to its first rule. The
 *  definitions (Where) are not named. A switched-capacitor table has its
 *  transfer function first, then how it was read. */
function equationNames(text, source) {
  if (source === 'switched-cap') return equationNames(String(text ?? '').split('\n')[0]);
  const lines = String(text ?? '').split('\n');
  const end = lines.findIndex((line) => line.trim() === '\\hline');
  return (end < 0 ? lines : lines.slice(0, end)).map((line) => {
    const cells = line.split(/(?<!\\)&/);
    // A row under a title of its own: not one that continues the row before.
    if (cells.length > 1 && (!cells[0].trim() || cells[0].includes('{Where}'))) return '';
    const equation = cells.at(-1);
    const at = equation.indexOf(' = ');
    return at > 0 ? axisName(equation.slice(0, at).trim()) : '';
  });
}

/** A truth table's outputs: its heading's names after the empty column. */
function outputNames(text) {
  const heading = String(text ?? '').split('\n')[0].split(/(?<!\\)&/).map((cell) => cell.trim());
  const gap = heading.indexOf('');
  return gap < 0 ? [] : heading.slice(gap + 1);
}

/** What a parts table lists: sizes, values, or both. */
function partsCaption(circuit, figure) {
  const table = figure.labels.find((label) => label.table)?.table;
  const kinds = new Set(partsTableParts(circuit, table).map(partKind));
  if (kinds.size === 2) return 'Transistor sizes and component values.';
  return kinds.has('size') ? 'Transistor sizes.' : kinds.has('value') ? 'Component values.' : 'Parts.';
}

/** The caption of an annotated figure of `circuit` (figures.js listFigures). */
export function figureCaption(circuit, figure) {
  const text = (figureTable(figure)?.label || figure.labels[0])?.text;
  const analysis = SOURCE_NAMES[figure.source];
  switch (figure.kind) {
    case 'plot': return plotCaption(figure.labels.find((label) => label.plot)?.plot);
    case 'equations': {
      const names = nameList(equationNames(text, figure.source));
      if (names) return analysis ? `${names} from the ${analysis} analysis.` : `${names}.`;
      return analysis ? `Equations (${analysis} analysis).` : 'Equations.';
    }
    case 'coefficients': return 'Coefficients.';
    case 'noise': return 'kT/C noise.';
    case 'model': return 'Small-signal model.';
    case 'timing': return 'Clock phases.';
    case 'table': {
      if (figure.source === 'sizing') return partsCaption(circuit, figure);
      if (figure.source === 'user') return 'Table.';
      const names = nameList(outputNames(text).map(stripMathDelimiters));
      return names ? `Truth table of ${names}.` : 'Truth table.';
    }
    default: return 'Figure.';
  }
}
