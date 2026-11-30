/**
 * A design's notes (`Circuit#notes`): Markdown text with `$math$`, saved
 * with the design and never drawn. Two kinds of reference tie the text to
 * the workspace:
 *
 * - a mention, `@M1` or `@V_{out}` (`@{any name}` for one with spaces),
 *   names a part or a net of the design. Part names win over net names;
 *   both compare the way the Atlas search does (`@vout` finds `V_{out}`).
 *   Renaming the part or net rewrites its mentions in the same step
 *   (`Circuit#renameComponent`, `#renameNet`).
 * - a design link, `[[amp]]`, names another design of the workspace;
 *   renaming that design relinks it like a part's link
 *   (`relinkDocumentState`).
 *
 * Two more make the notes a report (report.js): `![[circuit]]` or
 * `![[circuit|caption]]` on a line of its own embeds a figure of the
 * drawing there, numbered in the order the notes embed them, and
 * `[[#circuit]]` refers to that figure by its number. `![[amp]]`, naming
 * another design, embeds that design's notes as a section.
 *
 * A citation, `[^https://doi.org/...]` or `[^https://...|Author, Title]`,
 * reads `[N]`, numbered in the order the notes first cite each source,
 * and the notes end with the list of them (`noteCitations`).
 *
 * A picture pasted into the notes is kept in the design beside them
 * (`Circuit#pictures`, by number) and placed by `![caption](picture:1)`.
 *
 * notes-markdown.js draws them.
 */

/** Names as mentions compare them: the Atlas search's key (design-index.js
 *  `searchKey`), lower case with markup and spacing gone. */
const searchKey = (text) => String(text ?? '').toLowerCase().replace(/[\s$\\_^{}]/g, '');

/** A picture placed in the notes: `![caption](picture:N)`. */
export const PICTURE = /!\[([^\]\n]*)\]\(picture:(\d+)\)/g;
/** A line that is one picture, and nothing else: a numbered figure. */
export const PICTURE_LINE = /^\s*!\[([^\]\n]*)\]\(picture:(\d+)\)\s*$/;
/** The figure target a picture is: `picture 2`. */
export const pictureTarget = (id) => `picture ${id}`;

/** The pictures the notes place, by number, each once, in order. */
export function notePictureIds(text) {
  return [...new Set([...String(text ?? '').matchAll(PICTURE)].map((match) => match[2]))];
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
 *  its cells empty, lined up: the notes window's Table. */
export function notesTable(columns, rows) {
  const row = () => Array.from({ length: columns }, () => '');
  return formatNotesTable({ rows: Array.from({ length: Math.max(1, rows) }, row) });
}

/** One line's cells at `separator`: double quotes hold a separator, and
 *  "" is a quote; null when a quote is left open (a cell running over
 *  lines, which a paste cannot be read as a table with). */
function separatedCells(line, separator) {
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
  if (quoted) return null;
  cells.push(cell.trim());
  return cells;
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
    const rows = lines.map((line) => separatedCells(line, separator));
    if (rows.some((row) => !row) || rows.some((row) => row.length !== rows[0].length)) continue;
    return rows;
  }
  return null;
}

/** Table rows as a Markdown table, its columns lined up in the source and
 *  a `|` in a cell escaped. */
export function markdownTable(rows) {
  return formatNotesTable({ rows: rows.map((row) => row.map((cell) => cell.replace(/\|/g, '\\|'))) });
}

// ----- tables in the source ------------------------------------------------------

/** A table line's cells: split at each `|` not escaped as `\|`, the outer
 *  bars left off, each trimmed (an escaped bar kept as written). */
export function tableLineCells(line) {
  const text = line.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1');
  const cells = [];
  let cell = '';
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && text[i + 1] === '|') { cell += '\\|'; i += 1; } else if (text[i] === '|') { cells.push(cell.trim()); cell = ''; } else cell += text[i];
  }
  cells.push(cell.trim());
  return cells;
}

const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const TABLE_LINE = /^\s*\|/;

/** Whether `lines[i]` and the rule after it start a table. */
export function isTableStart(lines, i) {
  return /^\s*\|.*\|\s*$/.test(lines[i] || '') && TABLE_RULE.test(lines[i + 1] || '');
}

/** A rule cell's alignment: left `:--`, right `--:`, center `:-:`, or null. */
function ruleAlign(cell) {
  const left = cell.startsWith(':');
  const right = cell.endsWith(':');
  return left && right ? 'center' : left ? 'left' : right ? 'right' : null;
}

/**
 * The Markdown table the source's `caret` stands in (never inside fenced
 * code): `{ from, to, indent, rows, align, row, column }` -- `from`..`to`
 * its lines' span, `rows` its cells (the heading row first, every row as
 * many cells as the widest), `align` each column's alignment, and the
 * caret's row (the rule counts as the heading's) and column. Null when the
 * caret is in no table.
 */
export function notesTableAt(text, caret) {
  const lines = String(text ?? '').split('\n');
  const starts = [];
  let at = 0;
  for (const line of lines) { starts.push(at); at += line.length + 1; }
  let line = starts.findLastIndex((start) => start <= caret);
  if (line < 0 || !TABLE_LINE.test(lines[line])) return null;
  let fence = false;
  let first = -1;
  for (let i = 0; i <= line; i++) {
    if (/^\s*```/.test(lines[i])) { fence = !fence; first = -1; continue; }
    if (fence) continue;
    if (first >= 0 && TABLE_LINE.test(lines[i])) continue;
    first = isTableStart(lines, i) ? i : -1;
  }
  if (fence || first < 0) return null;
  let last = first + 1;
  while (last + 1 < lines.length && TABLE_LINE.test(lines[last + 1])) last += 1;
  const rule = tableLineCells(lines[first + 1]);
  const body = [first, ...Array.from({ length: last - first - 1 }, (_, k) => first + 2 + k)].map((i) => tableLineCells(lines[i]));
  const columns = Math.max(rule.length, ...body.map((cells) => cells.length));
  const rows = body.map((cells) => Array.from({ length: columns }, (_, k) => cells[k] ?? ''));
  const align = Array.from({ length: columns }, (_, k) => (rule[k] ? ruleAlign(rule[k]) : null));
  // The caret's cell: the bars before it on its line, an escaped one aside.
  const before = lines[line].slice(0, caret - starts[line]).replace(/\\\|/g, '');
  const bars = (before.match(/\|/g) || []).length;
  const column = Math.max(0, Math.min(columns - 1, bars - (/^\s*\|/.test(before) ? 1 : 0)));
  const row = line <= first + 1 ? 0 : line - first - 1;
  return { from: starts[first], to: starts[last] + lines[last].length, indent: lines[first].match(/^\s*/)[0], rows, align, row, column };
}

/** The index of the next `|` from `start` not escaped as `\|`. */
function nextBar(line, start) {
  for (let i = start; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') i += 1;
    else if (line[i] === '|') return i;
  }
  return line.length;
}

/** Text's width as the source shows it: a character a column. */
const sourceWidth = (text) => [...text].length;

/** A table's source with its columns lined up: each cell padded to its
 *  column's widest (to the right, centered, or to the left by its
 *  alignment), the rule's dashes as wide, its colons kept. */
export function formatNotesTable({ rows, align = [], indent = '' }) {
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const widths = Array.from({ length: columns }, (_, k) => Math.max(3, ...rows.map((row) => sourceWidth(row[k] ?? ''))));
  const pad = (cell, k) => {
    const room = widths[k] - sourceWidth(cell);
    if (align[k] === 'right') return ' '.repeat(room) + cell;
    if (align[k] === 'center') return ' '.repeat(Math.floor(room / 2)) + cell + ' '.repeat(Math.ceil(room / 2));
    return cell + ' '.repeat(room);
  };
  const line = (row) => `${indent}| ${widths.map((_, k) => pad(row[k] ?? '', k)).join(' | ')} |`;
  const rule = widths.map((w, k) => {
    const a = align[k];
    return `${a === 'left' || a === 'center' ? ':' : '-'}${'-'.repeat(w - 2)}${a === 'right' || a === 'center' ? ':' : '-'}`;
  });
  return [line(rows[0] || []), `${indent}| ${rule.join(' | ')} |`, ...rows.slice(1).map(line)].join('\n');
}

/** What a table edit can do (`editNotesTable`), with whether it applies to
 *  `table` at its caret's cell. */
export function notesTableActions(table) {
  const columns = table.rows[0].length;
  const rows = table.rows.length;
  return {
    format: true,
    'insert-column-left': true,
    'insert-column-right': true,
    'move-column-left': table.column > 0,
    'move-column-right': table.column < columns - 1,
    'delete-column': columns > 1,
    'insert-row-above': table.row > 0,
    'insert-row-below': true,
    'move-row-up': table.row > 1,
    'move-row-down': table.row > 0 && table.row < rows - 1,
    'delete-row': table.row > 0,
    'align-left': true,
    'align-center': true,
    'align-right': true,
    'align-none': true,
  };
}

/**
 * The source after a table edit at the caret's cell: `action` one of
 * `notesTableActions`' (`format` lines the columns up; every edit does).
 * `{ text, caret }`, the caret at the start of the cell it was in, as the
 * edit moved it; null when the caret is in no table or the action does not
 * apply there.
 */
export function editNotesTable(text, caret, action) {
  const table = notesTableAt(text, caret);
  if (!table || !notesTableActions(table)[action]) return null;
  let { rows, align, row, column } = table;
  rows = rows.map((cells) => [...cells]);
  align = [...align];
  const swap = (list, a, b) => { [list[a], list[b]] = [list[b], list[a]]; };
  switch (action) {
    case 'insert-column-left':
    case 'insert-column-right': {
      const at = column + (action === 'insert-column-right' ? 1 : 0);
      for (const cells of rows) cells.splice(at, 0, '');
      align.splice(at, 0, null);
      column = at;
      break;
    }
    case 'move-column-left':
    case 'move-column-right': {
      const to = column + (action === 'move-column-left' ? -1 : 1);
      for (const cells of rows) swap(cells, column, to);
      swap(align, column, to);
      column = to;
      break;
    }
    case 'delete-column':
      for (const cells of rows) cells.splice(column, 1);
      align.splice(column, 1);
      column = Math.min(column, rows[0].length - 1);
      break;
    case 'insert-row-above':
    case 'insert-row-below': {
      const at = row + (action === 'insert-row-below' ? 1 : 0);
      rows.splice(at, 0, rows[0].map(() => ''));
      row = at;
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
  // The caret's cell: its line (the rule after the heading), past its bar.
  const lines = block.split('\n');
  const lineIndex = row === 0 ? 0 : row + 1;
  const offset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0);
  const line = lines[lineIndex];
  let bar = table.indent.length;
  for (let k = 0; k < column; k++) bar = nextBar(line, bar + 1);
  // At the cell's text, or just past its bar's space when it is empty.
  const end = nextBar(line, bar + 1);
  const inside = line.slice(bar + 1, end);
  const lead = inside.trim() ? inside.length - inside.trimStart().length : 1;
  return {
    text: text.slice(0, table.from) + block + text.slice(table.to),
    caret: table.from + offset + bar + 1 + lead,
    from: table.from, to: table.to, block,
  };
}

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
export const MENTION = new RegExp(`(^|[^\\w@\\\\])@(\\{[^{}\\n]+\\}|${BARE_NAME})`, 'g');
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

/** Every mention in `text`: `{ name, index, length }`, `index` at the `@`. */
export function findMentions(text) {
  const found = [];
  const source = String(text ?? '');
  for (const match of source.matchAll(MENTION)) {
    const index = match.index + match[1].length;
    found.push({ name: tokenName(match[2]), index, length: match[0].length - match[1].length });
  }
  return found;
}

/** What `name` mentions in `circuit`: `{ kind: 'component', refdes }`,
 *  `{ kind: 'net', ids, name }` (every net of that name), or null. */
export function resolveMention(circuit, name) {
  const key = searchKey(name);
  if (!key) return null;
  for (const component of circuit.components.values()) {
    if (component.type === 'solder') continue;
    if (searchKey(component.refdes) === key) return { kind: 'component', refdes: component.refdes };
  }
  for (const component of circuit.components.values()) {
    const label = circuit.labelOf(component.refdes);
    if (label?.text && searchKey(label.text) === key && component.type !== 'solder') return { kind: 'component', refdes: component.refdes };
  }
  const nets = [...circuit.nets.values()].filter((net) => net.name && searchKey(net.name) === key);
  return nets.length ? { kind: 'net', ids: nets.map((net) => net.id), name: nets[0].name } : null;
}

/** `text` with every mention of `from` (compared through markup) written as
 *  a mention of `to`. Mentions inside code are left as they are. */
export function renameMentions(text, from, to) {
  const source = String(text ?? '');
  const key = searchKey(from);
  if (!key || !source.includes('@') || searchKey(from) === searchKey(to) && from === to) return source;
  const code = codeRanges(source);
  let out = '';
  let last = 0;
  for (const mention of findMentions(source)) {
    if (searchKey(mention.name) !== key || code.some(([a, b]) => mention.index >= a && mention.index < b)) continue;
    out += source.slice(last, mention.index) + mentionToken(to);
    last = mention.index + mention.length;
  }
  return last ? out + source.slice(last) : source;
}

/**
 * The notes as plain Markdown, to read outside the editor: a mention as its
 * name (`$...$` math when it has a subscript or superscript, as it is
 * drawn), a design link as the design's name. Code is left as it is.
 */
export function notesMarkdown(text, pictures = {}) {
  // `lead`: the characters a match takes before its reference.
  const outsideCode = (source, pattern, replace, lead = () => 0) => {
    const code = codeRanges(source);
    return source.replace(pattern, (...match) => {
      const offset = match.at(-2) + lead(match);
      return code.some(([a, b]) => offset >= a && offset < b) ? match[0] : replace(...match);
    });
  };
  const citations = noteCitations(text);
  const cited = outsideCode(String(text ?? ''), CITATION, (whole, target) => `[${citationOf(citations, target).number}]`);
  const mentions = outsideCode(cited, MENTION, (whole, before, token) => {
    const name = tokenName(token);
    return before + (/[_^]\{/.test(name) ? `$${name}$` : name);
  }, (match) => match[1].length);
  const linked = outsideCode(mentions, DESIGN_LINK, (whole, name) => name.trim());
  // A picture travels inside the Markdown, as its data.
  const out = outsideCode(linked, PICTURE, (whole, caption, id) => (pictures[id] ? `![${caption}](${pictures[id]})` : whole));
  if (!citations.length) return out;
  const list = citations.map((c) => `${c.number}. ${[c.title, c.url].filter(Boolean).join(', ') || c.key}`);
  return `${out.replace(/\n+$/, '')}\n\n## References\n\n${list.join('\n')}\n`;
}

/** Where code is (fenced blocks and inline spans), as [start, end) ranges. */
function codeRanges(text) {
  const ranges = [];
  const fence = /^```[^\n]*\n[\s\S]*?(?:^```[^\n]*$|(?![\s\S]))/gm;
  for (const match of text.matchAll(fence)) ranges.push([match.index, match.index + match[0].length]);
  for (const match of text.matchAll(/`[^`\n]+`/g)) {
    if (!ranges.some(([a, b]) => match.index >= a && match.index < b)) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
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
 * What to offer while `text` is typed with the caret at `caret`: after
 * `[[`, the designs, then the figures to refer to (put in as `[[#F2]]`);
 * after `![[` and `[[#`, what a figure can show, also found by the words
 * of its detail (`data`, `bode`); after
 * `@`, the parts and nets (those a mention of that name would find: a net
 * is left out when a part of its name wins).
 * `names`: `{ designs: [name], parts: [{ name, type }], nets: [name],
 * figures: [{ name, detail, section }] }` (`section`: a design, offered
 * after `![[` only).
 * Returns `{ kind: 'design'|'figure'|'mention', start, end, items: [{ name, kind,
 * detail, insert }] }`, the text from `start` to `end` replaced by an
 * item's `insert`; null when there is nothing to complete (inside code too).
 */
export function noteCompletion(text, caret, { designs = [], parts = [], nets = [], figures = [] } = {}) {
  const source = String(text ?? '');
  const before = source.slice(0, caret);
  // A sentinel after the text: code left open runs past the caret.
  if (codeRanges(`${source}\n\u0000`).some(([a, b]) => caret > a && caret < b)) return null;
  const ranked = (candidates, typed) => candidates
    .map((item) => ({ item, rank: matchRank(item.name, typed) ?? (item.kind === 'figure' && typed.trim() && searchKey(item.detail).includes(searchKey(typed)) ? 2 : null) }))
    .filter(({ rank }) => rank !== null)
    .sort((a, b) => a.rank - b.rank || a.item.name.localeCompare(b.item.name, undefined, { numeric: true }))
    .slice(0, COMPLETIONS)
    .map(({ item }) => item);
  const figure = before.match(/(!\[\[|\[\[#)([^[\]\n|#]*)$/);
  if (figure) {
    const close = source.slice(caret).match(/^[^[\]\n|]*\]\]/);
    const end = close ? caret + close[0].length : caret;
    // A reference is to a figure; a design is embedded only, as a section.
    const choices = figure[1] === '![[' ? figures : figures.filter((entry) => !entry.section);
    const items = ranked(choices.map(({ name, detail }) => ({ name, kind: 'figure', detail, insert: `${figure[1]}${name}]]` })), figure[2]);
    return offered({ kind: 'figure', start: caret - figure[0].length, end, items });
  }
  const link = before.match(/\[\[([^[\]\n|]*)$/);
  if (link) {
    // A link already closed after the caret is replaced with its close.
    const close = source.slice(caret).match(/^[^[\]\n|]*\]\]/);
    const end = close ? caret + close[0].length : caret;
    const items = [
      ...ranked(designs.map((name) => ({ name, kind: 'design', detail: 'design', insert: `[[${name}]]` })), link[1]),
      ...ranked(figures.filter((entry) => !entry.section).map(({ name, detail }) => ({ name, kind: 'figure', detail, insert: `[[#${name}]]` })), link[1]),
    ];
    return offered({ kind: 'design', start: caret - link[0].length, end, items });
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

/** The designs `text` links to, by name, each once. */
export function noteDesignLinks(text) {
  return [...new Set([...String(text ?? '').matchAll(DESIGN_LINK)].map((match) => match[1].trim()).filter(Boolean))];
}

/** `text` with its links to design `from` pointing at `to`; `count` is how many. */
export function relinkNotes(text, from, to) {
  let count = 0;
  const source = String(text ?? '');
  const renamed = (name) => name.trim().toLowerCase() === String(from).trim().toLowerCase();
  const linked = source.replace(DESIGN_LINK, (whole, name) => {
    if (!renamed(name)) return whole;
    count += 1;
    return `[[${to}]]`;
  });
  // A design's notes embedded as a section follow it too.
  const result = linked.replace(FIGURE_EMBED, (whole, name, caption) => {
    if (!renamed(name)) return whole;
    count += 1;
    return `![[${to}${caption === undefined ? '' : `|${caption}`}]]`;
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

/** A figure target as compared: `Beat  2` is `beat 2`. */
export const figureKey = (name) => String(name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * What the notes embed, in order: `[{ name, caption, number, design }]`,
 * each on a line of its own outside code -- a picture so placed
 * (`![caption](picture:2)`) too, as the target `picture 2`. An embed that `isDesign` says
 * names another design is that design's section (`design: true`, no
 * number); the rest are figures, numbered from `first`. A target embedded
 * twice is two figures; a reference finds the first.
 */
export function noteFigures(text, { isDesign = () => false, isTable = () => false, first = 1, firstTable = 1 } = {}) {
  const source = normalizeNotes(text);
  const code = codeRanges(source);
  const embeds = [];
  let number = first;
  let tableNumber = firstTable;
  let offset = 0;
  for (const line of source.split('\n')) {
    // A quote's lines are embeds too: its text is rendered as notes.
    const bare = line.replace(/^(\s*>)+/, '');
    const match = bare.match(FIGURE_EMBED_LINE);
    const picture = match ? null : bare.match(PICTURE_LINE);
    const inCode = code.some(([a, b]) => offset >= a && offset < b);
    if (match && !inCode) {
      const name = match[1].trim();
      const caption = (match[2] || '').trim();
      if (isDesign(name)) embeds.push({ name, caption, number: null, design: true });
      else if (isTable(name)) embeds.push({ name, caption, number: tableNumber++, design: false, table: true });
      else embeds.push({ name, caption, number: number++, design: false });
    } else if (picture && !inCode) {
      embeds.push({ name: pictureTarget(picture[2]), caption: picture[1].trim(), number: number++, design: false, picture: picture[2] });
    }
    offset += line.length + 1;
  }
  return embeds;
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
  const source = normalizeNotes(text);
  const code = codeRanges(source);
  const citations = [];
  for (const match of source.matchAll(CITATION)) {
    if (code.some(([a, b]) => match.index >= a && match.index < b)) continue;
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
