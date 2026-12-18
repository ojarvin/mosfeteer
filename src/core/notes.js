/**
 * A design's notes (`Circuit#notes`): Markdown text with `$math$`, saved
 * with the design and never drawn. Two kinds of reference tie the text to
 * the workspace:
 *
 * - a mention, `@M1` or `@V_{out}` (`@{any name}` for one with spaces),
 *   names a part or a net of the design. Part names win over net names;
 *   both compare the way the Atlas search does (`@vout` finds `V_{out}`).
 *   Renaming the part or net rewrites its mentions in the same step
 *   (`Circuit#renameComponent`, `#renameNet`). A field after it,
 *   `@M1.W` or `@R1.value`, shows that part's size or value
 *   (mention-values.js).
 * - a design link, `[[amp]]`, names another design of the workspace;
 *   renaming that design relinks it like a part's link
 *   (`relinkDocumentState`).
 *
 * Two more make the notes a report (report.js): `![[circuit]]` or
 * `![[circuit|caption]]` on a line of its own embeds a figure of the
 * drawing there. Their numbers follow the order the notes embed them in, and
 * `[[#circuit]]` refers to that figure by its number. `![[amp]]`, naming
 * another design, embeds that design's notes as a section.
 *
 * A citation, `[^https://doi.org/...]` or `[^https://...|Author, Title]`,
 * reads `[N]`. Its number follows the order the notes first cite each source in,
 * and the notes end with the list of them (`noteCitations`).
 *
 * A picture pasted into the notes is kept in the design beside them
 * (`Circuit#pictures`, by number) and placed by `![caption](picture:1)`.
 *
 * notes-markdown.js draws them.
 */

import { splitLine } from './csv-data.js';
import { codeRanges, matchesOutsideCode, noteCodeLines, replaceOutsideCode, withoutQuote } from './notes-code.js';
import { formatNotesTable, isTableLine, isTableStart, notesTableAt, parseTabular, tableCellCaret } from './tabular.js';

/** Text as it is searched and as mentions compare names: lower case,
 *  markup and spacing gone. The one rule for the notes, the model, and the
 *  design index. */
export const searchKey = (text) => String(text ?? '').toLowerCase().replace(/[\s$\\_^{}]/g, '');

/** Names in order, M2 before M10. */
export const compareNames = (a, b) => a.localeCompare(b, undefined, { numeric: true });

/** A picture placed in the notes: `![caption](picture:N)`. */
export const PICTURE = /!\[([^\]\n]*)\]\(picture:(\d+)\)/g;
/** A line that is one picture, and nothing else: a numbered figure. */
export const PICTURE_LINE = /^\s*!\[([^\]\n]*)\]\(picture:(\d+)\)\s*$/;
/** The figure target a picture is: `picture 2`. */
export const pictureTarget = (id) => `picture ${id}`;

/** The pictures the notes place, by number, each after, in order. */
export function notePictureIds(text) {
  return [...new Set(matchesOutsideCode(text, PICTURE).map((match) => match[2]))];
}

/** The longest notes kept (characters). */
export const MAX_NOTES = 200_000;

/** Notes as stored: a string, line endings unified, bounded. */
export function normalizeNotes(value) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\r\n?/g, '\n').slice(0, MAX_NOTES);
  return text.trim() ? text : '';
}

// ----- author ------------------------------------------------------------------

const AUTHOR_LINE = /^\s*authors?:\s*(\S.*?)\s*$/i;

/** A Markdown table of `columns` by `rows` (its heading row among them),
 *  its cells empty and lined up: the notes window's Table. */
export function notesTable(columns, rows) {
  const row = () => Array.from({ length: columns }, () => '');
  return formatNotesTable({ rows: Array.from({ length: Math.max(1, rows) }, row) });
}

/**
 * Pasted text as table rows, when it reads as one without guessing: two
 * lines or more (a spreadsheet's range, a CSV file's lines), each split
 * into the same number of cells, two or more, at tabs (what a spreadsheet
 * copies), else at commas, else at semicolons. Blank lines around it are
 * left out; a blank line inside, or a cell running over lines, makes it
 * text. Returns `[[cell]]`, the first row the heading, or null.
 */
export function pastedTableRows(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  while (lines.length && !lines[0].trim()) lines.shift();
  while (lines.length && !lines.at(-1).trim()) lines.pop();
  if (lines.length < 2 || lines.some((line) => !line.trim())) return null;
  for (const separator of ['\t', ',', ';']) {
    if (!lines.every((line) => line.includes(separator))) continue;
    // A quote left open (a cell running over lines) cannot be read as a table.
    const rows = lines.map((line) => splitLine(line, separator, true));
    if (rows.some((row) => !row) || rows.some((row) => row.length !== rows[0].length)) continue;
    return rows;
  }
  return null;
}

/** Cells as a Markdown table has them, a `|` escaped. */
const markdownCells = (rows) => rows.map((row) => row.map((cell) => cell.replace(/\|/g, '\\|')));

/** Table rows as a Markdown table, its columns lined up in the source. */
export const markdownTable = (rows) => formatNotesTable({ rows: markdownCells(rows) });

/** Pasted text as a table for the drawing, `{ rows, align }` as
 *  `formatNotesTable` takes it: a Markdown table, or what `pastedTableRows`
 *  reads; null for other text. */
export function pastedTable(text) {
  const table = parseTabular(text);
  if (table) return table;
  const rows = pastedTableRows(text);
  return rows && { rows: markdownCells(rows) };
}

/** Cells (`pastedTable`) pasted over start..end of the source, in a table:
 *  its rows, after the row of the text cursor. With the whole table selected,
 *  or a table of empty cells, they are the table. The result is as
 *  `editNotesTable` has it; null outside a table, and for other text. */
export function pasteTableCells(text, start, end, pasted) {
  const at = notesTableAt(text, start);
  const cells = at && end <= at.to ? pastedTable(pasted) : null;
  if (!cells) return null;
  const { from, to, row, indent } = at;
  const whole = (start <= from && end === to) || at.rows.every((line) => !line || line.every((cell) => !cell));
  const rows = whole ? cells.rows : [...at.rows.slice(0, row + 1), ...cells.rows, ...at.rows.slice(row + 1)];
  const block = formatNotesTable({ rows, align: whole ? cells.align : at.align, indent });
  return { from, to, block, caret: from + (tableCellCaret(block, whole ? 0 : row + cells.rows.length, 0) ?? 0) };
}

// ----- tables in the source: tabular.js, one syntax for each table ---------------

export { editNotesTable, formatNotesTable, isTableStart, notesTableActions, notesTableAt, tableLineCells } from './tabular.js';

/**
 * Who wrote the notes: a line `Author: Ada Lovelace` (or `Authors: A, B`)
 * right under the notes' `#` title, or first when they have none (blank
 * lines between allowed). `{ author, line }`, the line's index in the
 * normalized notes; null when there is none.
 */
export function noteAuthor(notes) {
  const lines = normalizeNotes(notes).split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (/^#\s/.test(lines[i] || '')) {
    i++;
    while (i < lines.length && !lines[i].trim()) i++;
  }
  const match = (lines[i] || '').match(AUTHOR_LINE);
  return match ? { author: match[1], line: i } : null;
}

/** An author line's names, each a name: split at commas and "and". */
export function authorNames(author) {
  return String(author || '').split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map((name) => name.trim()).filter(Boolean);
}

/** Two author lines name the same people (case and order aside). */
export function sameAuthors(a, b) {
  const key = (author) => authorNames(author).map((name) => name.toLowerCase().replace(/\s+/g, ' ')).sort().join('|');
  return key(a) === key(b);
}

// ----- mentions ----------------------------------------------------------------

// `@` not inside a word or an address (a@b.com), then a braced name or a
// label-like one: letters, digits, underscores, an optional `_{...}`
// subscript and `^{...}` superscript.
const BARE_NAME = '[A-Za-z][A-Za-z0-9]*(?:_(?!\\{)[A-Za-z0-9]+)*(?:_\\{[^{}\\s]*\\})?(?:\\^\\{[^{}\\s]*\\})?';
/** What `@M1.W` can show, by the kind of the part (mention-values.js). A
 *  field of one letter is written in either case. */
export const MENTION_FIELDS = Object.freeze({ size: ['size', 'W', 'L', 'm'], value: ['value'] });
const FIELD = Object.values(MENTION_FIELDS).flat().map((field) => (field.length > 1 ? field : `[${field.toUpperCase()}${field.toLowerCase()}]`)).join('|');
// A field after it (`@M1.W`) is the third group.
export const MENTION = new RegExp(`(^|[^\\w@\\\\])@(\\{[^{}\\n]+\\}|${BARE_NAME})(?:\\.(${FIELD})(?![\\w.]*\\w))?`, 'g');
/** The character before a mention that a match of MENTION takes. */
const mentionLead = (match) => match[1].length;
const BARE = new RegExp(`^${BARE_NAME}$`);

/** The name a mention token spells: `{a b}` reads `a b`. */
export function tokenName(token) {
  return token.startsWith('{') ? token.slice(1, -1).trim() : token;
}

/** How a mention of `name` is written. */
export function mentionToken(name) {
  const text = String(name ?? '').trim();
  return BARE.test(text) ? `@${text}` : `@{${text}}`;
}

/** Each mention in `text`: `{ name, index, length }`, `index` at the `@`. */
export function findMentions(text) {
  const found = [];
  const source = String(text ?? '');
  for (const match of source.matchAll(MENTION)) {
    const index = match.index + match[1].length;
    found.push({ name: tokenName(match[2]), index, length: match[2].length + 1, ...(match[3] ? { field: match[3] } : {}) });
  }
  return found;
}

/** What `name` mentions in `circuit`: `{ kind: 'component', refdes }`,
 *  `{ kind: 'net', ids, name }` (each net of that name), or null. */
export function resolveMention(circuit, name) {
  const key = searchKey(name);
  if (!key) return null;
  for (const component of circuit.components.values()) {
    if (component.type === 'solder') continue;
    if (searchKey(component.refdes) !== key) continue;
    const label = circuit.labelOf(component.refdes)?.text;
    return { kind: 'component', refdes: component.refdes, ...(label && searchKey(label) === key ? { label } : {}) };
  }
  for (const component of circuit.components.values()) {
    const label = circuit.labelOf(component.refdes);
    if (label?.text && searchKey(label.text) === key && component.type !== 'solder') return { kind: 'component', refdes: component.refdes, label: label.text };
  }
  const nets = [...circuit.nets.values()].filter((net) => net.name && searchKey(net.name) === key);
  return nets.length ? { kind: 'net', ids: nets.map((net) => net.id), name: nets[0].name } : null;
}

/** `text` with each mention of `from` (compared through markup) written as
 *  a mention of `to`. Mentions inside code are left as they are. */
export function renameMentions(text, from, to) {
  const source = String(text ?? '');
  const key = searchKey(from);
  if (!key || !source.includes('@') || searchKey(from) === searchKey(to) && from === to) return source;
  return replaceOutsideCode(source, MENTION, (whole, before, token, field) => (
    searchKey(tokenName(token)) === key ? `${before}${mentionToken(to)}${field ? `.${field}` : ''}` : whole), mentionLead);
}

/**
 * The notes as plain Markdown, to read outside the editor: a mention as its
 * name (`$...$` math when it has a subscript or superscript, as it is
 * drawn), a design link as the design's name. Code is left as it is.
 * `value(name, field)` is what a field shows (mention-values.js).
 */
export function notesMarkdown(text, pictures = {}, { value = () => null } = {}) {
  const citations = noteCitations(text);
  const cited = replaceOutsideCode(text, CITATION, (whole, target) => `[${citationOf(citations, target).number}]`);
  const mentions = replaceOutsideCode(cited, MENTION, (whole, before, token, field) => {
    const name = tokenName(token);
    const shown = field ? value(name, field) : null;
    if (shown?.text || shown?.tex) return before + (shown.text ?? `$${shown.tex}$`);
    return before + (/[_^]\{/.test(name) ? `$${name}$` : name) + (field ? `.${field}` : '');
  }, mentionLead);
  const linked = replaceOutsideCode(mentions, DESIGN_LINK, (whole, name) => name.trim());
  // A picture travels inside the Markdown, as its data.
  const out = replaceOutsideCode(linked, PICTURE, (whole, caption, id) => (pictures[id] ? `![${caption}](${pictures[id]})` : whole));
  if (!citations.length) return out;
  const list = citations.map((c) => `${c.number}. ${[c.title, c.url].filter(Boolean).join(', ') || c.key}`);
  return `${out.replace(/\n+$/, '')}\n\n## References\n\n${list.join('\n')}\n`;
}

// ----- completion ----------------------------------------------------------------

/** Completions listed at most; the list scrolls. */
const COMPLETIONS = 100;

/** Whether `name` matches what was typed, and how well: 0 the start of its
 *  name, 1 anywhere in it, null not at all (compared as mentions are). */
function matchRank(name, typed) {
  const key = searchKey(typed);
  const own = searchKey(name);
  if (own.startsWith(key)) return 0;
  return own.includes(key) ? 1 : null;
}

/**
 * What to offer when `text` is typed with the text cursor at `caret`: after
 * `[[`, the designs, then the figures to refer to (put in as `[[#F2]]`);
 * after `![[` and `[[#`, what a figure can show, also found by the words
 * of its detail (`data`, `bode`); after
 * `@`, the parts and nets (those a mention of that name can find: a net
 * is left out when a part of its name wins).
 * `names`: `{ designs: [name], parts: [{ name, type, values }], nets: [name],
 * figures: [{ name, detail, section, reference }] }` (`reference`: a
 * table of the notes, which the completion offers after `[[#` and `[[` only; `section`: a design, which it offers
 * after `![[` only). After `@M1.` and a letter, that part's sizes or value (`values`:
 * `[{ field, text }]`).
 * Returns `{ kind: 'design'|'figure'|'mention'|'value', start, end, items: [{ name, kind,
 * detail, insert }] }`, the text from `start` to `end` replaced by an
 * item's `insert`; null when there is nothing to complete (inside code too).
 */
export function noteCompletion(text, caret, { designs = [], parts = [], nets = [], figures = [] } = {}) {
  const source = String(text ?? '');
  const before = source.slice(0, caret);
  // A sentinel after the text: code left open runs past the text cursor.
  if (codeRanges(`${source}\n\u0000`).some(([a, b]) => caret > a && caret < b)) return null;
  const ranked = (candidates, typed) => candidates
    .map((item) => ({ item, rank: matchRank(item.name, typed) ?? (item.kind === 'figure' && typed.trim() && searchKey(item.detail).includes(searchKey(typed)) ? 2 : null) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank || compareNames(a.item.name, b.item.name))
    .slice(0, COMPLETIONS)
    .map(({ item }) => item);
  const figure = before.match(/(!\[\[|\[\[#)([^[\]\n|#]*)$/);
  if (figure) {
    // A reference is to a figure; a design is embedded only, as a section;
    // a table of the notes is referred to only (`reference`).
    const choices = figure[1] === '![[' ? figures.filter((entry) => !entry.reference) : figures.filter((entry) => !entry.section);
    const items = ranked(choices.map(({ name, detail }) => ({ name, kind: 'figure', detail, insert: `${figure[1]}${name}]]` })), figure[2]);
    return offered({ kind: 'figure', start: caret - figure[0].length, end: closed(), items });
  }
  const link = before.match(/\[\[([^[\]\n|]*)$/);
  if (link) {
    const items = [
      ...ranked(designs.map((name) => ({ name, kind: 'design', detail: 'design', insert: `[[${name}]]` })), link[1]),
      ...ranked(figures.filter((entry) => !entry.section).map(({ name, detail }) => ({ name, kind: 'figure', detail, insert: `[[#${name}]]` })), link[1]),
    ];
    return offered({ kind: 'design', start: caret - link[0].length, end: closed(), items });
  }
  // A letter after the dot of `@M1.`: the part's size or value. The dot alone can end a sentence.
  const field = before.match(/(^|[^\w@\\])@(\{[^{}\n]+\}|[A-Za-z0-9_{}^]+)\.([A-Za-z]+)$/);
  if (field) {
    const part = parts.find((entry) => searchKey(entry.name) === searchKey(tokenName(field[2])));
    const items = ranked((part?.values || []).map(({ field: name, text }) => ({ name, kind: 'value', detail: text, insert: `@${field[2]}.${name}` })), field[3]);
    const start = caret - field[2].length - field[3].length - 2;
    return offered({ kind: 'value', start, end: caret + source.slice(caret).match(/^[A-Za-z]*/)[0].length, items });
  }
  const mention = before.match(/(^|[^\w@\\])@(\{[^{}\n]*|[A-Za-z0-9_{}^]*)$/);
  if (!mention) return null;
  const typed = mention[2].replace(/^\{/, '');
  const start = caret - mention[2].length - 1;
  const rest = source.slice(caret).match(mention[2].startsWith('{') ? /^[^{}\n]*\}/ : /^[A-Za-z0-9_{}^]*/);
  const end = caret + (rest ? rest[0].length : 0);
  const partKeys = new Set(parts.map((part) => searchKey(part.name)));
  const candidates = [
    ...parts.map((part) => ({ name: part.name, kind: 'part', detail: part.type || 'part', insert: mentionToken(part.name) })),
    ...[...new Set(nets)].filter((name) => !partKeys.has(searchKey(name))).map((name) => ({ name, kind: 'net', detail: 'net', insert: mentionToken(name) })),
  ];
  return offered({ kind: 'mention', start, end, items: ranked(candidates, typed) });

  // A link already closed after the text cursor is replaced with its close.
  function closed() {
    return caret + (source.slice(caret).match(/^[^[\]\n|]*\]\]/)?.[0].length || 0);
  }

  // Nothing to offer, or only what is written there already.
  function offered(found) {
    const written = source.slice(found.start, found.end);
    if (!found.items.length || (found.items.length === 1 && found.items[0].insert === written)) return null;
    return found;
  }
}

// ----- design links --------------------------------------------------------------

// Neither an embed (`![[...]]`) nor a figure reference (`[[#...]]`).
export const DESIGN_LINK = /(?<!!)\[\[(?!#)([^[\]\n|]+)\]\]/g;

/** The designs `text` links to, by name, each after. The designs that it
 *  embeds too: report.js `noteDesigns`. */
export function noteDesignLinks(text) {
  return uniqueNames(matchesOutsideCode(text, DESIGN_LINK).map((match) => match[1].trim()));
}

/** `names` without the empty ones and those named before (`figureKey`). */
export function uniqueNames(names) {
  const seen = new Set();
  return names.filter((name) => name && !seen.has(figureKey(name)) && seen.add(figureKey(name)));
}

/** `text` with its links to design `from` pointing at `to`; `count` is how many. */
export function relinkNotes(text, from, to) {
  let count = 0;
  const key = figureKey(from);
  const linked = replaceOutsideCode(text, DESIGN_LINK, (whole, name) => {
    if (figureKey(name) !== key) return whole;
    count += 1;
    return `[[${to}]]`;
  });
  // A design's notes embedded as a section follow it too. The drawing itself
  // and its beats come before a design of the same name.
  if (isFixedTarget(from)) return { text: linked, count };
  const result = replaceOutsideCode(linked, FIGURE_EMBED, (whole, name, caption) => {
    if (figureKey(name) !== key) return whole;
    count += 1;
    return embedText(to, caption);
  });
  return { text: result, count };
}

// ----- figures -------------------------------------------------------------------

/** `![[target]]` or `![[target|caption]]`: a figure of the drawing. */
export const FIGURE_EMBED = /!\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/g;
/** A line that is one embed, and nothing else. */
export const FIGURE_EMBED_LINE = /^\s*!\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]\s*$/;
/** `[[#target]]`: the number of the figure that embeds `target`. */
export const FIGURE_REFERENCE = /\[\[#([^[\]\n|]+)\]\]/g;

/** A figure target or a design's name as the notes compare it: `Beat  2`
 *  is `beat 2`. */
export const figureKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The figure target a beat is, by its index: `beat 2`. */
export const beatTarget = (index) => `beat ${index + 1}`;

/** Whether `name` is a target that each drawing can have (report.js
 *  `reportTargets`): no picture or design of that name is found. */
export const isFixedTarget = (name) => /^(circuit|drawing|(beat|picture) \d+)$/.test(figureKey(name));

/** Whether `name` reads as a figure, also one that is not there: `F3`,
 *  `beat 9`, or `removed beat 2` (beats.js). */
export const isFigureName = (name) => isFixedTarget(name) || /^([ft]\d+|removed beat \d+)$/.test(figureKey(name));

/** An embed's text: `![[name]]` or `![[name|caption]]`. */
export const embedText = (name, caption) => `![[${name}${caption === undefined ? '' : `|${caption}`}]]`;

/** `text` with its figures (embeds and references) renamed: `rename(key)`
 *  gives a target's new name, or null to keep it. */
export function renameNoteFigures(text, rename) {
  const embeds = replaceOutsideCode(text, FIGURE_EMBED, (whole, name, caption) => {
    const to = rename(figureKey(name));
    return to ? embedText(to, caption) : whole;
  });
  return replaceOutsideCode(embeds, FIGURE_REFERENCE, (whole, name) => {
    const to = rename(figureKey(name));
    return to ? `[[#${to}]]` : whole;
  });
}

/**
 * What the notes embed, in order: `[{ name, caption, number, design }]`,
 * each on a line of its own outside code -- a picture so placed
 * (`![caption](picture:2)`) too, as the target `picture 2`. An embed that `isDesign` says
 * names another design is that design's section (`design: true`, no
 * number); the rest are figures, and their numbers start at `first`. A target embedded
 * twice is two figures; a reference finds the first.
 */
export function noteFigures(text, { isDesign = () => false, isTable = () => false, first = 1, firstTable = 1 } = {}) {
  const source = normalizeNotes(text);
  const embeds = [];
  let number = first;
  let tableNumber = firstTable;
  // A quote's lines are embeds too: its text is rendered as notes.
  const lines = source.split('\n');
  const code = noteCodeLines(lines);
  const bare = lines.map(withoutQuote);
  const captions = notesTableCaptions(bare, code);
  for (let i = 0; i < bare.length; i++) {
    if (code[i]) continue;
    const line = bare[i];
    const match = line.match(FIGURE_EMBED_LINE);
    const picture = match ? null : line.match(PICTURE_LINE);
    const caption = captions.tables.get(i);
    if (match) {
      const name = match[1].trim();
      const caption = (match[2] || '').trim();
      if (isDesign(name)) embeds.push({ name, caption, number: null, design: true });
      else if (isTable(name)) embeds.push({ name, caption, number: tableNumber++, design: false, table: true });
      else embeds.push({ name, caption, number: number++, design: false });
    } else if (picture) {
      embeds.push({ name: pictureTarget(picture[2]), caption: picture[1].trim(), number: number++, design: false, picture: picture[2] });
    } else if (caption) {
      // A table of the notes with a caption: numbered with the tables.
      embeds.push({ name: caption.id || '', caption: caption.text, number: tableNumber++, design: false, table: true, captioned: true });
    }
  }
  return embeds;
}

/** A table's caption line in the notes: `Table: The corners. {#corners}`,
 *  its `{#name}` what `[[#corners]]` refers to it by. */
export const TABLE_CAPTION = /^\s*Table:\s*(.*?)\s*(?:\{#([^{}\s]+)\})?\s*$/i;

/**
 * The notes' tables that have a caption: a caption line right under a
 * table, else right over it, with no blank line between; never inside
 * fenced code; each caption line serves one table. `{ tables, lines }`:
 * `tables` by the line a table starts on, `{ text, id, line }`; `lines`
 * the caption lines so used. `code`: whether each line is code.
 */
export function notesTableCaptions(lines, code = noteCodeLines(lines)) {
  const tables = new Map();
  const used = new Set();
  const caption = (k) => {
    if (k < 0 || k >= lines.length || used.has(k) || code[k]) return null;
    const match = lines[k].match(TABLE_CAPTION);
    return match ? { text: match[1], id: match[2] || null, line: k } : null;
  };
  for (let i = 0; i < lines.length; i++) {
    if (code[i] || !isTableStart(lines, i)) continue;
    let end = i + 2;
    while (end < lines.length && isTableLine(lines[end])) end += 1;
    const below = caption(end);
    const above = below ? null : caption(i - 1);
    const found = below || above;
    if (found) {
      tables.set(i, found);
      used.add(found.line);
    }
    i = end - 1;
  }
  return { tables, lines: used };
}

/** What a numbered embed is called: `Table` or `Fig.`. */
export const figureWord = (entry) => (entry.table ? 'Table' : 'Fig.');

/** A numbered embed's anchor id: `table-N` or `fig-N`. */
export const figureAnchor = (entry) => `${entry.table ? 'table' : 'fig'}-${entry.number}`;

// ----- citations -----------------------------------------------------------------

/** `[^source]` or `[^source|title]`: a numbered citation. */
export const CITATION = /\[\^([^\]\n|]+)(?:\|([^\]\n]*))?\]/g;

const CITATION_URL = /^(https?:\/\/|mailto:)\S+$/i;

/** A cited source's link: a web address as written, `doi:` through doi.org. */
function citationUrl(source) {
  const doi = source.match(/^doi:\s*(\S+)$/i);
  if (doi) return `https://doi.org/${doi[1]}`;
  return CITATION_URL.test(source) ? source : null;
}

/**
 * The sources the notes cite, in the order first cited: `[{ key, url,
 * title, number }]`. One source (compared as written, case aside) is one
 * number however often it is cited; its title is the first one given. A
 * source that is no address (a book) is its own text, with no link.
 */
export function noteCitations(text) {
  const citations = [];
  for (const match of matchesOutsideCode(normalizeNotes(text), CITATION)) {
    const key = match[1].trim();
    const title = (match[2] || '').trim();
    const known = citationOf(citations, key);
    if (known) {
      if (!known.title && title) known.title = title;
      continue;
    }
    citations.push({ key, url: citationUrl(key), title, number: citations.length + 1 });
  }
  return citations;
}

/** The citation of `source` among `citations`, or undefined. */
export function citationOf(citations, source) {
  const key = String(source ?? '').trim().toLowerCase();
  return citations.find((citation) => citation.key.toLowerCase() === key);
}
