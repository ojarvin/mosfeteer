/**
 * The check of a design's notes, run when the user asks for it (the notes
 * window's Check, `notes check`) and on an AI's answer (notes-prompt.js):
 * the outline's lines not yet written, what the notes name that is not
 * there, captions, table rows, and math that do not show correctly, the
 * figures they do not show, and the parts they do not mention.
 * It changes nothing.
 */

import { mentionValue } from './mention-values.js';
import { INTERFACE_PIN_TYPES, isReferenceMarker } from './model.js';
import { DESIGN_LINK, FIGURE_EMBED_LINE, FIGURE_REFERENCE, PICTURE, TABLE_CAPTION, figureKey, findMentions, mentionToken, normalizeNotes, noteFigures, notesTableCaptions, resolveMention, withoutCode } from './notes.js';
import { unknownTexCommands } from './render.js';
import { isTableStart, tableLineCells, isRuleLine } from './tabular.js';
import { OUTLINE_PLACEHOLDERS, missingNoteFigures } from './notes-outline.js';
import { reportTargets } from './report.js';

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/** The parts a reader can expect text about: no ports, supplies, or
 *  grounds, and nothing a tool drew. */
function describedParts(circuit) {
  return [...circuit.components.values()]
    .filter((part) => part.type !== 'solder' && !part.figure && !part.drawingOnly && !isReferenceMarker(part) && !INTERFACE_PIN_TYPES.has(part.type))
    .map((part) => part.refdes).sort(natural);
}

/** The math of the notes: `$...$` in a line, `$$...$$` over lines too. */
const NOTE_MATH = /\$\$([^$]+)\$\$|(?<![\\$])\$([^$\n]+)\$/g;

/** Captions with no table, rows with more cells than their table has
 *  columns, and TeX that the math does not know: `[{ line, message }]`. */
function formatProblems(text, lines) {
  const found = [];
  const captions = notesTableCaptions(lines).lines;
  let columns = 0;
  lines.forEach((source, line) => {
    const caption = source.match(TABLE_CAPTION);
    if (caption && !captions.has(line)) found.push({ line, message: 'This caption has no table. Put it on the line directly above its table, with no empty line between them.' });
    if (!/^\s*\|/.test(source)) columns = 0;
    else if (!columns && isTableStart(lines, line)) columns = tableLineCells(lines[line]).length;
    else if (columns && !isRuleLine(source)) {
      const cells = tableLineCells(source).length;
      if (cells > columns) found.push({ line, message: `This table row has ${cells} cells, and its table has ${columns} columns. Write \\| for a bar in a cell.` });
    }
  });
  for (const match of text.matchAll(NOTE_MATH)) {
    const line = text.slice(0, match.index).split('\n').length - 1;
    for (const name of unknownTexCommands(match[1] ?? match[2])) found.push({ line, message: `The math does not know the command \\${name}.` });
  }
  return found;
}

/**
 * What to look at in `notes`: `{ placeholders, problems, missing,
 * unmentioned }`. The first two are `[{ line, message }]`, `line` from 0;
 * `missing` the figures' entries (notes-outline.js); `unmentioned` the
 * parts' names. `designs` are the names of the workspace's designs;
 * without them (null) the links to designs are not checked.
 */
export function checkNotes(circuit, notes = circuit.notes, { designs = null } = {}) {
  const text = normalizeNotes(notes);
  const plain = withoutCode(text);
  const lines = plain.split('\n');
  const known = new Set((designs || []).map((name) => name.trim().toLowerCase()));
  const targets = new Set(reportTargets(circuit).map((target) => figureKey(target.name)));
  const shown = new Set(noteFigures(text).map((figure) => figureKey(figure.name)));
  const placeholders = [];
  const problems = [];
  const mentioned = new Set();
  lines.forEach((source, line) => {
    const problem = (message) => problems.push({ line, message });
    if (OUTLINE_PLACEHOLDERS.includes(source.trim())) placeholders.push({ line, message: source.trim() });
    const embed = source.replace(/^(\s*>)+/, '').match(FIGURE_EMBED_LINE);
    if (embed) {
      const name = embed[1].trim();
      if (!targets.has(figureKey(name)) && (designs ? !known.has(name.toLowerCase()) : /^([FT]\d+|beat\s+\d+)$/i.test(name))) problem(`No figure or design has the name ${name}.`);
    }
    for (const [, name] of source.matchAll(FIGURE_REFERENCE)) if (!shown.has(figureKey(name))) problem(`The notes do not show ${name.trim()}, and [[#${name.trim()}]] refers to it.`);
    if (designs) for (const [, name] of source.matchAll(DESIGN_LINK)) if (!known.has(name.trim().toLowerCase())) problem(`No design has the name ${name.trim()}.`);
    for (const [, , id] of source.matchAll(PICTURE)) if (!circuit.pictures?.[id]) problem(`The design has no picture ${id}.`);
    for (const { name, field } of findMentions(source)) {
      const found = resolveMention(circuit, name);
      if (!found) problem(`No part or net has the name ${name}.`);
      else if (found.kind === 'component') mentioned.add(found.refdes);
      const value = found && field ? mentionValue(circuit, name, field) : null;
      if (value?.missing) problem(`${value.missing}.`);
    }
  });
  problems.push(...formatProblems(plain, lines));
  problems.sort((a, b) => a.line - b.line);
  return {
    placeholders,
    problems,
    missing: text ? missingNoteFigures(circuit, text) : [],
    unmentioned: text ? describedParts(circuit).filter((name) => !mentioned.has(name)) : [],
  };
}

/** How many things a check found. */
export const notesCheckCount = (check) => check.placeholders.length + check.problems.length + check.missing.length + check.unmentioned.length;

/** A check as lines of text, for the command. */
export function notesCheckText(check) {
  const lines = [
    ...check.placeholders.map(({ line, message }) => `line ${line + 1}: not written yet: ${message}`),
    ...check.problems.map(({ line, message }) => `line ${line + 1}: ${message}`),
    ...check.missing.map((item) => `not in the notes: ${item.name} (${item.detail})`),
    ...(check.unmentioned.length ? [`not mentioned: ${check.unmentioned.map(mentionToken).join(', ')}`] : []),
  ];
  return lines.length ? lines.join('\n') : 'no issues found';
}
