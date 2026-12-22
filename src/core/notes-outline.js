/**
 * The figures of a drawing in its notes: the outline that starts empty
 * notes as a report, the choices of the notes window's Insert… menu, and
 * the place in written notes where a figure goes (Add to notes, the
 * missing figures). One table of sections (`SECTIONS`) says which heading
 * each kind of figure belongs under, so all of them agree.
 */

import { beatTitle } from './beats.js';
import { figureCaption } from './figure-captions.js';
import { listFigures } from './figures.js';
import { noteCodeLines } from './notes-code.js';
import { FIGURE_EMBED_LINE, beatTarget, embedText, figureKey, mentionToken, normalizeNotes, noteFigures } from './notes.js';
import { figureDescription, namedPictures, resolveReportTarget } from './report.js';
import { compareNames } from './compare-names.js';

// Where each annotated figure goes, in this order within its section: by
// kind, and for a table by who made it (a parts table is sizing, a truth
// table analysis, one's own a table of its own section).
const SECTIONS = [
  { title: 'Circuit', kinds: ['circuit', 'drawing', 'picture'] },
  { title: 'Operation', kinds: ['timing', 'beat'] },
  { title: 'Analysis', kinds: ['equations', 'model', 'plot', 'coefficients', 'noise', 'table:logic', 'table:synthesis'] },
  { title: 'Sizing', kinds: ['table:sizing'] },
  { title: 'Tables', kinds: ['table:user'] },
  { title: 'Blocks', kinds: ['design'] },
];

/** One figure as the notes place it: `{ name, kind, detail, caption,
 *  insert }`, `insert` the embed line. A section (a design) has no caption. */
const entry = (name, kind, detail, caption) => ({ name, kind, detail, caption, insert: embedText(name, caption || undefined) });

/** What the notes get from another design. */
export const SECTION_DETAIL = 'design, as a section';

const circuitEntry = () => entry('circuit', 'circuit', 'the drawing without its figures', 'The circuit.');

/** A beat's name in a caption. A name with a bracket is left out: a bracket ends the embed. */
const beatEntry = (circuit, beat, index) => entry(beatTarget(index), 'beat', `the circuit at ${beatTitle(circuit, index)}`, `Beat ${index + 1}${beat.name && !/[[\]\n]/.test(beat.name) ? `: ${beat.name}` : ''}.`);

/** An annotated figure's kind in SECTIONS. */
const sectionKind = (figure) => (figure.kind === 'table' ? `table:${figure.source}` : figure.kind);

const figureEntry = (circuit, figure) => entry(figure.id, sectionKind(figure), figureDescription(figure), figureCaption(circuit, figure));

const pictureEntry = (label) => entry(label.image.name, 'picture', 'a picture on the drawing', 'Picture.');

/** The designs that parts link to, each with those parts' names, by the
 *  first of them: Map of `figureKey` -> { name, parts }. */
function linkedDesigns(circuit) {
  const linked = new Map();
  for (const part of [...circuit.components.values()].filter((c) => c.link && !c.figure).sort((a, b) => compareNames(a.refdes, b.refdes))) {
    const key = figureKey(part.link);
    if (!linked.has(key)) linked.set(key, { name: part.link, parts: [] });
    linked.get(key).parts.push(part.refdes);
  }
  return linked;
}

/**
 * The choices of the notes window's Insert… menu, in groups:
 * `[{ title, items }]`. Each item is `{ name, kind, detail, insert, caption }`.
 * `insert` is the embed line. `caption` is the placeholder caption. A
 * design is a section, so its caption is ''.
 *
 * The groups are Drawing (the circuit and the drawing), Beats, Plots,
 * Tables, Diagrams (the other annotated figures), Pictures (the named
 * pictures on the drawing), and Designs. `designs` are the other designs
 * of the workspace. The designs that parts link to come first. A group
 * with no items is left out.
 */
export function notesInsertChoices(circuit, { designs = [] } = {}) {
  const groups = new Map(['Drawing', 'Beats', 'Plots', 'Tables', 'Diagrams', 'Pictures', 'Designs'].map((title) => [title, []]));
  groups.get('Drawing').push(circuitEntry(), entry('drawing', 'drawing', 'the whole drawing', 'The drawing.'));
  groups.get('Beats').push(...(circuit.beats || []).map((beat, index) => beatEntry(circuit, beat, index)));
  for (const figure of listFigures(circuit).sort((a, b) => compareNames(a.id, b.id))) groups.get(INSERT_GROUPS[figure.kind] || 'Diagrams').push(figureEntry(circuit, figure));
  groups.get('Pictures').push(...namedPictures(circuit).map(pictureEntry));
  // Designs that parts link to come first. The other designs follow.
  const linked = linkedDesigns(circuit);
  const ordered = [...designs].sort((a, b) => Number(!linked.has(figureKey(a))) - Number(!linked.has(figureKey(b))) || compareNames(a, b));
  for (const name of ordered) {
    const parts = linked.get(figureKey(name))?.parts;
    groups.get('Designs').push(entry(name, 'design', parts ? `sub-design of ${parts.join(', ')}` : SECTION_DETAIL, ''));
  }
  return [...groups].filter(([, items]) => items.length).map(([title, items]) => ({ title, items }));
}

// The Insert group of each kind of annotated figure. Other kinds go in Diagrams.
const INSERT_GROUPS = { plot: 'Plots', equations: 'Tables', coefficients: 'Tables', noise: 'Tables', table: 'Tables' };

/** Each figure an outline places, by section: `[{ title, entries }]`, only
 *  the sections that have one. */
function outlineSections(circuit) {
  const figures = listFigures(circuit).map((figure) => figureEntry(circuit, figure));
  const entries = [
    circuitEntry(),
    ...figures,
    ...(circuit.beats || []).map((beat, index) => beatEntry(circuit, beat, index)),
    // The designs its parts link to: their notes as sections.
    ...[...linkedDesigns(circuit).values()].map(({ name }) => entry(name, 'design', SECTION_DETAIL, '')),
  ];
  return SECTIONS.map(({ title, kinds }) => ({ title, entries: kinds.flatMap((kind) => entries.filter((item) => item.kind === kind)) }))
    .filter((section) => section.entries.length);
}

/**
 * Notes to start a report from: a heading, its contents, then a section
 * for the circuit (Circuit), the timing and beats (Operation), the
 * annotated equations, models, plots, noise and truth tables (Analysis),
 * the parts tables (Sizing), one's own tables (Tables), and the designs its
 * parts link to, each embedded one time as a section (Blocks) -- only what the
 * drawing has, each with a caption and a line to replace with text.
 * Nothing is computed: an analysis appears after it is annotated.
 */
export function notesOutline(circuit, { name = 'Design' } = {}) {
  const blocks = [`# ${name}`, OUTLINE_AUTHOR, '[TOC]'];
  for (const { title, entries } of outlineSections(circuit)) blocks.push(`## ${title}`, placeholderText(title), ...entries.map((item) => item.insert));
  return `${blocks.join('\n\n')}\n`;
}

/** The outline's author line, to fill in. */
export const OUTLINE_AUTHOR = 'Author: Your name';

/** The outline's line to replace with text, in the section `title`. */
const placeholderText = (title) => `Text about the ${title.toLowerCase()}.`;

/** Each line the outline writes for its user to replace. */
export const OUTLINE_PLACEHOLDERS = Object.freeze([OUTLINE_AUTHOR, ...SECTIONS.map(({ title }) => placeholderText(title))]);

// ----- a figure in written notes --------------------------------------------------

/** The entry that puts the target `name` in the notes: a figure of
 *  `circuit`, or a design of `designs`. Null for neither. */
export function noteFigureEntry(circuit, name, { designs = [] } = {}) {
  const key = figureKey(name);
  const own = resolveReportTarget(circuit, name);
  return notesInsertChoices(circuit, { designs: own ? [] : designs }).flatMap((group) => group.items).find((item) => figureKey(item.name) === key) || null;
}

/** The notes' lines, whether each is code, the figures they embed, and their headings. */
function readLines(notes) {
  const lines = normalizeNotes(notes).split('\n');
  const code = noteCodeLines(lines);
  const embeds = [];
  const headings = [];
  lines.forEach((line, index) => {
    if (code[index]) return;
    const embed = line.match(FIGURE_EMBED_LINE);
    if (embed) embeds.push({ index, name: embed[1].trim() });
    const heading = line.match(/^(#{1,6})\s+(.*?)\s*$/);
    if (heading) headings.push({ index, level: heading[1].length, title: heading[2].toLowerCase() });
  });
  return { lines, code, embeds, headings };
}

/** The targets that the notes embed, each on a line of its own, as `figureKey`. */
export const shownFigures = (notes) => new Set(noteFigures(notes).filter((figure) => !figure.captioned).map((figure) => figureKey(figure.name)));

/** Whether the notes embed the target `name`. */
export const notesShowFigure = (notes, name) => shownFigures(notes).has(figureKey(name));

/**
 * Written notes with `item` (noteFigureEntry's) put in, nothing else in
 * them changed: after the last figure of its kind that they embed; else
 * at the end of the section with its heading (SECTIONS), before a heading
 * in it; else at the end of the notes, under a new heading. Returns
 * `{ text, line, section, after }`: the line it is on, and the heading or
 * the figure it went under or after.
 */
function placeNoteFigure(notes, item, { kindOf = () => null } = {}) {
  const { lines, embeds, headings } = readLines(notes);
  const section = SECTIONS.find(({ kinds }) => kinds.includes(item.kind)) || SECTIONS[0];
  const put = (at, block, where) => {
    const before = lines.slice(0, at);
    while (before.length && !before.at(-1).trim()) before.pop();
    const after = lines.slice(at);
    while (after.length && !after[0].trim()) after.shift();
    const lead = before.length ? [...before, ''] : [];
    return { text: [...lead, ...block, '', ...after].join('\n'), line: lead.length + block.length - 1, ...where };
  };
  const same = embeds.filter((embed) => kindOf(embed.name) === item.kind).at(-1);
  if (same) return put(same.index + 1, [item.insert], { section: null, after: same.name });
  const heading = headings.find(({ title }) => title === section.title.toLowerCase());
  if (heading) {
    const next = headings.find(({ index }) => index > heading.index);
    return put(next ? next.index : lines.length, [item.insert], { section: section.title, after: null });
  }
  return put(lines.length, [`## ${section.title}`, '', item.insert], { section: section.title, after: null });
}

/** `placeNoteFigure` in the notes of `circuit`. `designs`: the names of the other designs. */
export function addNoteFigure(circuit, item, { notes = circuit.notes, designs = [] } = {}) {
  // A figure's name wins over a design's, as it does in the notes.
  const kinds = new Map(notesInsertChoices(circuit, { designs }).flatMap((group) => group.items).reverse().map((choice) => [figureKey(choice.name), choice.kind]));
  return placeNoteFigure(notes, item, { kindOf: (name) => kinds.get(figureKey(name)) ?? null });
}

/**
 * Written notes with a line to write about the part or net `name` in:
 * `- @M1: `, or `- @M1 (@M1.size): ` with `field`, after the last such
 * line, else at the end of the Circuit section, else at the end. Returns
 * `{ text, caret }`, `caret` the end of the line.
 */
export function placeNoteMention(notes, name, { field = null } = {}) {
  const { lines, code, headings } = readLines(notes);
  const item = `- ${mentionToken(name)}${field ? ` (${mentionToken(name)}.${field})` : ''}: `;
  const last = lines.findLastIndex((line, index) => !code[index] && /^- @\S.*?: /.test(`${line} `));
  const heading = headings.find(({ title }) => title === SECTIONS[0].title.toLowerCase());
  const next = heading && headings.find(({ index }) => index > heading.index);
  let at = last >= 0 ? last + 1 : next ? next.index : lines.length;
  if (last < 0) while (at > 0 && !lines[at - 1].trim()) at -= 1;
  const before = lines.slice(0, at);
  if (last < 0 && before.length) before.push('');
  const head = [...before, item].join('\n');
  const rest = lines.slice(at).join('\n');
  return { text: rest.trim() ? `${head}\n${rest}` : `${head}\n`, caret: head.length };
}

/** The figures an outline places that the notes do not show. The whole
 *  drawing (`![[drawing]]`) shows the circuit too. */
export function missingNoteFigures(circuit, notes = circuit.notes) {
  const shown = shownFigures(notes);
  return outlineSections(circuit).flatMap((section) => section.entries)
    .filter((item) => !shown.has(figureKey(item.name)) && !(item.kind === 'circuit' && shown.has('drawing')));
}

/** The notes with each missing figure in its place: `{ text, added }`, `added` their entries. */
export function addMissingNoteFigures(circuit, { notes = circuit.notes, designs = [] } = {}) {
  const added = missingNoteFigures(circuit, notes);
  return { text: added.reduce((text, item) => addNoteFigure(circuit, item, { notes: text, designs }).text, notes), added };
}
