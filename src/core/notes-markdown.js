/**
 * A design's notes as HTML (core/notes.js holds what they mean): a small
 * Markdown subset -- headings, paragraphs, lists and task lists, quotes,
 * fenced code, tables, rules, emphasis, links -- with `$...$` and `$$...$$`
 * math as MathML (the labels' own TeX, `texToMathML`), mentions as links
 * to the part or net, and `[[design]]` as links to another design. An
 * embed (`![[circuit|caption]]`) on a line of its own is a numbered figure,
 * and `[[#circuit]]` its number. A citation (`[^https://...|title]`) reads
 * `[N]`, and the notes end with the sources cited. Each other character is
 * escaped: notes never carry raw HTML into the page.
 */

import { texToMathML } from './render.js';
import { targetTable } from './figures.js';
import { CODE_FENCE } from './notes-code.js';
import { CITATION, DESIGN_LINK, FIGURE_EMBED, FIGURE_EMBED_LINE, FIGURE_REFERENCE, MENTION, PICTURE, PICTURE_LINE, citationOf, figureAnchor, figureKey, figureWord, normalizeNotes, noteAuthor, noteCitations, noteFigures, notesTableCaptions, tokenName } from './notes.js';
import { markupHtml } from './report-tables.js';
import { isTableLine, isTableStart, parseTabular, tableHtml } from './tabular.js';
import { TEXT_MATH, bracedScripts } from './tex-markup.js';
import { escapeHtml } from './style.js';

/** A mentioned name as the drawing writes it: the label of the part or the
 *  net's own name, with their scripts (`@CM` of `C_{M}`), when it spells the
 *  same name; else as the notes have it. */
function nameHtml(name, target) {
  const drawn = target?.label ?? (target?.kind === 'net' ? target.name : null);
  if (!drawn) return markupHtml(bracedScripts(name));
  const math = drawn.match(/^\$([^$]+)\$$/);
  return math ? mathHtml(math[1], false) : markupHtml(bracedScripts(drawn));
}

function mathHtml(tex, display) {
  try {
    const mathml = texToMathML(tex);
    return display ? mathml : mathml.replace('display="block"', 'display="inline"');
  } catch {
    return `<code class="note-math-error">${escapeHtml(tex)}</code>`;
  }
}

const SAFE_URL = /^(https?:|mailto:)/i;

/** A part's size or value (mention-values.js `{ text }`, `{ tex }`, or
 *  `{ missing }`): plain in a report, and in the notes window a mention of
 *  the part, to hover and click. */
function valueHtml(name, field, value, context) {
  const shown = value.missing ? escapeHtml(`${name}.${field}`) : value.tex ? mathHtml(value.tex, false) : escapeHtml(value.text);
  if (context.mentionHtml) return value.missing ? `<span class="missing-value">${shown}</span>` : shown;
  return `<a href="#" class="note-mention note-value ${value.missing ? 'note-mention-missing' : 'note-mention-component'}" data-mention="${escapeHtml(name)}" title="${escapeHtml(value.missing || `${name}.${field}`)}">${shown}</a>`;
}

/**
 * One line of inline Markdown as HTML. `context.mention(name)` says what a
 * mention resolves to (null: nothing), `context.design(name)` whether a
 * design of that name exists.
 */
function inlineHtml(text, context) {
  // Code spans and math first: nothing inside them is Markdown.
  const pieces = [];
  const written = []; // each piece as the notes have it
  const hold = (html, whole = '') => { written.push(whole); return `\u0000${pieces.push(html) - 1}\u0000`; };
  // A name or a title that has a piece in it reads as written.
  const asWritten = (part) => part?.replace(/\u0000(\d+)\u0000/g, (_, n) => written[Number(n)]);
  let source = String(text)
    .replace(/`([^`]+)`/g, (whole, code) => hold(`<code>${escapeHtml(code)}</code>`, whole))
    .replace(TEXT_MATH, (whole, display, inline) => hold(mathHtml(display ?? inline, display !== undefined), whole));
  // A citation stays on the line of the word before it, as LaTeX's ~\\cite.
  source = source.replace(/ +(?=\[\^)/g, '\u00a0');
  source = source.replace(CITATION, (whole, target) => {
    const citation = citationOf(context.citations || [], asWritten(target));
    if (!citation) return whole;
    const title = escapeHtml([citation.title, citation.url || citation.key].filter(Boolean).join(' · '));
    return hold(`<a href="#ref-${citation.number}" class="note-cite" title="${title}">[${citation.number}]</a>`);
  });
  // A pasted picture, from the design (`context.picture(id)`: its data URL).
  source = source.replace(PICTURE, (whole, held, id) => {
    const caption = asWritten(held);
    const src = context.picture?.(id);
    return hold(src && /^data:image\/(png|jpeg|webp);base64,/.test(src)
      ? `<img class="note-picture" src="${escapeHtml(src)}" alt="${escapeHtml(caption)}"${caption ? ` title="${escapeHtml(caption)}"` : ''}>`
      : `<span class="note-picture-missing" title="No picture ${escapeHtml(id)} in the design">${escapeHtml(caption || `picture ${id}`)}</span>`);
  });
  // An embed inside text shows as written: only one on its own line is a figure.
  source = source.replace(FIGURE_EMBED, (whole) => hold(escapeHtml(asWritten(whole))));
  source = source.replace(FIGURE_REFERENCE, (_, held) => {
    const name = asWritten(held);
    const figure = context.figures?.find((entry) => !entry.design && entry.number && figureKey(entry.name) === figureKey(name));
    return hold(figure
      ? `<a href="#${figure.id || figureAnchor(figure)}" class="note-figure-ref" data-figure="${escapeHtml(figure.name)}">${figureWord(figure)}\u00a0${figure.number}</a>`
      : `<span class="note-figure-ref broken" title="No figure of the notes shows ${escapeHtml(name.trim())}">Fig.\u00a0?</span>`);
  });
  source = source.replace(DESIGN_LINK, (_, held) => {
    const design = asWritten(held).trim();
    const exists = context.design?.(design) ?? true;
    if (context.designHtml) return hold(context.designHtml(design, exists));
    return hold(`<a href="#" class="note-design${exists ? '' : ' broken'}" data-design="${escapeHtml(design)}"${exists ? '' : ' title="No design of this name in the workspace"'}>${escapeHtml(design)}</a>`);
  });
  source = source.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label, url) => (SAFE_URL.test(url)
    ? hold(`<a href="${escapeHtml(asWritten(url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`)
    : whole));
  source = source.replace(MENTION, (_, before, token, field) => {
    const name = tokenName(token);
    const target = context.mention?.(name) ?? null;
    const value = field ? context.value?.(name, field) ?? null : null;
    if (value) return before + hold(valueHtml(name, field, value, context));
    const rest = field ? `.${field}` : '';
    if (context.mentionHtml) return before + hold(context.mentionHtml(name, target, nameHtml(name, target))) + rest;
    const kind = target?.kind || 'missing';
    const title = target ? '' : ' title="Nothing of this name in the design"';
    return before + hold(`<a href="#" class="note-mention note-mention-${kind}" data-mention="${escapeHtml(name)}"${title}>@${nameHtml(name, target)}</a>`) + rest;
  });
  // An escaped sign is the sign: \$ and \@.
  source = source.replace(/\\([$@])/g, '$1');
  // An abbreviation stays on the line of the number it names: Fig. 2, Eq. (3).
  source = source.replace(/\b([A-Z][a-z]{0,4}\.) (?=[(\d])/g, '$1\u00a0');
  let html = escapeHtml(source)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  // The text of a link can have pieces of its own.
  while (/\u0000\d+\u0000/.test(html)) html = html.replace(/\u0000(\d+)\u0000/g, (_, n) => pieces[Number(n)]);
  return html;
}

/** `html` with the lines of the notes it is from on its first element
 *  (`data-lines="3-5"`, from 0), when the context asks for them. A
 *  double-click in the notes window finds its place in the source by them. */
function sourceLines(html, from, to, context) {
  if (!context.sourceLines) return html;
  const first = context.firstLine || 0;
  return html.replace(/^<[a-z0-9]+/, (tag) => `${tag} data-lines="${first + from}-${first + to}"`);
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** How far a line is indented, a tab counting two spaces. */
function indentOf(line) {
  return line.match(/^[ \t]*/)[0].replace(/\t/g, '  ').length;
}

function listItemHtml({ text, children, from, to }, context) {
  const task = text.match(/^\[([ xX])\]\s+(.*)$/s);
  const body = (task ? task[2] : text).split('\n').map((part) => inlineHtml(part, context)).join('<br>') + children.join('');
  return sourceLines(task ? `<li class="note-task${task[1] === ' ' ? '' : ' done'}"><span class="note-check" aria-hidden="true"></span>${body}</li>` : `<li>${body}</li>`, from, to, context);
}

/**
 * The list starting at `lines[start]`, with the lists nested in it: an item
 * indented two or more spaces past this list's items starts a sublist under
 * the item before it, and any other line indented past them continues that
 * item. Returns `{ html, end }`, `end` the first line after it.
 */
function listBlock(lines, start, context) {
  const first = lines[start].match(LIST_ITEM);
  const indent = indentOf(lines[start]);
  const ordered = /\d/.test(first[2]);
  const items = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) break;
    const item = line.match(LIST_ITEM);
    const depth = indentOf(line);
    if (item && depth > indent + 1 && items.length) {
      const sub = listBlock(lines, i, context);
      items.at(-1).children.push(sub.html);
      i = sub.end;
    } else if (item && depth >= indent && /\d/.test(item[2]) === ordered) {
      items.push({ text: item[3], children: [], from: i, to: i });
      i += 1;
    } else if (!item && items.length && (depth > indent || (depth === indent && indent > 0))) {
      // More of the item: its text, or after its sublist a line of its own.
      const last = items.at(-1);
      if (last.children.length) last.children.push(`<div>${inlineHtml(line.trim(), context)}</div>`);
      else { last.text += `\n${line.trim()}`; last.to = i; }
      i += 1;
    } else break;
  }
  const tag = ordered ? 'ol' : 'ul';
  return { html: `<${tag}>${items.map((item) => listItemHtml(item, context)).join('')}</${tag}>`, end: i };
}

/** A table of the notes with a caption: its number and caption over it --
 *  as a report's table figures have theirs (`figureHtml` given), or as the
 *  notes window shows a figure's number. */
function captionedTableHtml(figure, table, context) {
  const caption = figure.caption ? ` ${inlineHtml(figure.caption, context)}` : '';
  const number = context.figureHtml
    ? `<span class="figure-number">${figureWord(figure)} ${figure.number}.</span>`
    : `<span class="note-figure-number">${figureWord(figure)} ${figure.number}</span>`;
  const cls = context.figureHtml ? 'table-figure' : 'note-table-figure';
  return `<figure id="${figureAnchor(figure)}" class="${cls}"${figure.name ? ` data-figure="${escapeHtml(figure.name)}"` : ''}><figcaption>${number}${caption}</figcaption>${table}</figure>`;
}

/** A figure as the notes window shows it: its number, what it shows, its caption. */
function figurePlaceholder(figure, context) {
  // A picture is shown itself, its number and caption under it.
  const src = figure.target?.kind === 'picture' ? context.picture?.(figure.target.id) : null;
  if (src) {
    const caption = figure.caption ? ` <span class="note-figure-caption">${inlineHtml(figure.caption, context)}</span>` : '';
    return `<figure id="fig-${figure.number}" class="note-picture-figure" data-figure="${escapeHtml(figure.name)}">`
      + `<img class="note-picture" src="${escapeHtml(src)}" alt="${escapeHtml(figure.caption)}">`
      + `<figcaption><span class="note-figure-number">Fig. ${figure.number}</span>${caption}</figcaption></figure>`;
  }
  const broken = !figure.target;
  const caption = figure.caption ? `<span class="note-figure-caption">${inlineHtml(figure.caption, context)}</span>` : '';
  return `<div id="${figureAnchor(figure)}" class="note-figure${broken ? ' broken' : ''}" data-figure="${escapeHtml(figure.name)}"${broken ? ' title="Nothing of this name to draw"' : ''}>`
    + `<span class="note-figure-number">${figureWord(figure)} ${figure.number}</span> <span class="note-figure-name">${escapeHtml(figure.name)}</span>${caption}</div>`;
}

/** Another design's notes, embedded as a section, as the notes window shows it. */
function sectionPlaceholder(entry, context) {
  const caption = entry.caption ? `<span class="note-figure-caption">${inlineHtml(entry.caption, context)}</span>` : '';
  return `<div class="note-figure note-section" data-design="${escapeHtml(entry.name)}"><span class="note-figure-number">Section</span> `
    + `<a href="#" class="note-design" data-design="${escapeHtml(entry.name)}">${escapeHtml(entry.name)}</a>${caption}</div>`;
}

/**
 * The notes as HTML. `context` (each field optional):
 * - `picture(id)`: a pasted picture's data URL (null: none).
 * - `mention(name)`: what a mention resolves to; `design(name)`: whether a
 *   linked design exists; `value(name, field)`: what `@M1.W` shows
 *   (mention-values.js); `figure(name)`: what an embed draws (null: nothing).
 * - `mentionHtml(name, target, nameHtml)`, `designHtml(name, exists)`,
 *   `figureHtml({ name, caption, captionHtml, number, target, under })`: draw
 *   those another way (the report's); `under` is the element level of the
 *   heading the embed stands under (null: none).
 * - `sourceLines`: whether each block names the lines it is from (`data-lines`).
 * - `headingLevel`: the element of a `#` heading (3: the window's own title is h2).
 * - `toc`: what a `[TOC]` line is -- the contents, its headings numbered
 *   (the default); `'place'`, only its place, for the caller to number
 *   (`numberSections`); `'drop'`, nothing.
 * - `isDesign(name)`: whether an embed names another design (its section);
 *   `figures`, `citations`: what the embeds and citations are, numbered
 *   (the report's, across its sections); `references: false` leaves the
 *   list of sources to the caller.
 * Blocks: `#`-`###` headings, paragraphs, `-`/`*`/`1.` lists (nested
 * by indenting two spaces), `>`
 * quotes, fenced code, `$$` display math, `|` tables, `---` rules,
 * figures (an embed on a line of its own), and `[TOC]`, the contents.
 */
export function renderNotes(source, context = {}) {
  const top = !context.figureAt;
  if (top) {
    // Numbered one time for the whole notes: a quote's figures count in order.
    context = {
      ...context,
      figures: context.figures ?? noteFigures(source, { isDesign: context.isDesign, isTable: (name) => !!targetTable(context.figure?.(name)) }),
      citations: context.citations ?? noteCitations(source),
      figureAt: { next: 0 },
    };
  }
  const lines = normalizeNotes(source).split('\n');
  const captions = notesTableCaptions(lines);
  // The author line (notes.js noteAuthor): a byline under the title, or
  // left out where the caller places it (`author: 'drop'`, a report).
  const byline = top ? noteAuthor(source) : null;
  const out = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) out.push(sourceLines(`<p>${paragraph.map((line) => inlineHtml(line, context)).join('<br>')}</p>`, paragraphEnd - paragraph.length, paragraphEnd - 1, context));
    paragraph = [];
  };
  let paragraphEnd = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const from = i;
    const put = (html) => out.push(sourceLines(html, from, Math.min(i, lines.length - 1), context));
    if (!line.trim()) { flush(); continue; }
    if (byline && i === byline.line) {
      flush();
      if (context.author !== 'drop') put(`<p class="note-author">${escapeHtml(byline.author)}</p>`);
      continue;
    }
    if (CODE_FENCE.test(line)) {
      flush();
      const body = [];
      for (i += 1; i < lines.length && !CODE_FENCE.test(lines[i]); i++) body.push(lines[i]);
      put(`<pre><code>${escapeHtml(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (/^\s*\$\$/.test(line)) {
      flush();
      const body = [line.replace(/^\s*\$\$/, '')];
      let closed = /\$\$\s*$/.test(body[0]) && body[0].trim() !== '';
      if (closed) body[0] = body[0].replace(/\$\$\s*$/, '');
      while (!closed && i + 1 < lines.length) {
        i += 1;
        if (/\$\$\s*$/.test(lines[i])) { body.push(lines[i].replace(/\$\$\s*$/, '')); closed = true; } else body.push(lines[i]);
      }
      put(`<div class="note-display-math">${mathHtml(body.join(' '), true)}</div>`);
      continue;
    }
    if (/^\s*\[TOC\]\s*$/i.test(line)) {
      flush();
      if (context.toc !== 'drop') out.push(TOC_PLACE);
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length + (context.headingLevel ?? 3) - 1, 6);
      context.figureAt.under = level;
      put(`<h${level}>${inlineHtml(heading[2], context)}</h${level}>`);
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      put('<hr>');
      continue;
    }
    // A table's caption line is drawn with its table.
    if (captions.lines.has(i)) {
      flush();
      continue;
    }
    if (isTableStart(lines, i)) {
      flush();
      const caption = captions.tables.get(i);
      const block = [line, lines[i + 1]];
      for (i += 2; i < lines.length && isTableLine(lines[i]); i++) block.push(lines[i]);
      i -= 1;
      const table = tableHtml(parseTabular(block.join('\n')), { cell: (text) => inlineHtml(text, context), ruleClass: 'rule-above' });
      // With a caption: numbered with the tables, its caption over it.
      const figure = caption ? context.figures[context.figureAt.next++] : null;
      // Its caption line under it is in the block too.
      out.push(sourceLines(figure ? captionedTableHtml(figure, table, context) : table, from, Math.max(i, caption?.line ?? 0), context));
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const body = [];
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) body.push(lines[i].replace(/^\s*>\s?/, ''));
      i -= 1;
      put(`<blockquote>${renderNotes(body.join('\n'), { ...context, firstLine: (context.firstLine || 0) + from })}</blockquote>`);
      continue;
    }
    if (FIGURE_EMBED_LINE.test(line) || PICTURE_LINE.test(line)) {
      flush();
      const figure = context.figures[context.figureAt.next++];
      if (figure?.design && !context.figureHtml) put(sectionPlaceholder(figure, context));
      else if (figure) {
        const entry = { ...figure, target: context.figure ? context.figure(figure.name) : true };
        put(context.figureHtml
          ? context.figureHtml({ ...entry, captionHtml: inlineHtml(figure.caption, context), under: context.figureAt.under ?? null })
          : figurePlaceholder(entry, context));
      }
      continue;
    }
    if (LIST_ITEM.test(line)) {
      flush();
      const list = listBlock(lines, i, context);
      out.push(list.html);
      i = list.end - 1;
      continue;
    }
    paragraph.push(line);
    paragraphEnd = i + 1;
  }
  flush();
  if (top && context.references !== false && context.citations.length) out.push(referencesHtml(context.citations, Math.min((context.headingLevel ?? 3) + 1, 6)));
  const html = out.join('\n');
  return top && context.toc === undefined ? numberSections(html, { titleLevel: context.headingLevel ?? 3 }) : html;
}

/** The sources cited, numbered, each linked when it is an address. */
export function referencesHtml(citations, level) {
  const items = citations.map((citation) => {
    const title = citation.title ? `${escapeHtml(citation.title)}${citation.url ? '. ' : ''}` : '';
    const source = citation.url
      ? `<a href="${escapeHtml(citation.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(citation.url)}</a>`
      : (citation.title ? '' : escapeHtml(citation.key));
    return `<li id="ref-${citation.number}">${title}${source}</li>`;
  });
  return `<section class="note-references"><h${level}>References</h${level}><ol>${items.join('')}</ol></section>`;
}

/** Where a `[TOC]` line puts the contents (`numberSections`). */
const TOC_PLACE = '<nav class="note-toc"></nav>';

/**
 * Notes with a table of contents: their headings numbered (1, 1.1, ...) and
 * the contents listed where the first `[TOC]` is, each entry a link; the
 * others are dropped. The title -- a heading of `titleLevel` the HTML starts
 * with -- is not numbered; the References are a section like any other.
 * Without a `[TOC]`, the HTML as it is.
 */
export function numberSections(html, { titleLevel = 1, pages = false } = {}) {
  if (!html.includes(TOC_PLACE)) return html;
  const heading = /<h([1-6])( data-lines="[^"]*")?>([\s\S]*?)<\/h\1>/g;
  const found = [...html.matchAll(heading)];
  const title = found[0] && found[0].index === html.search(/\S/) && Number(found[0][1]) === titleLevel ? found[0] : null;
  const top = Math.min(...found.filter((match) => match !== title).map((match) => Number(match[1])), 6);
  const counters = [];
  const entries = [];
  const out = html.replace(heading, (whole, level, lines = '', text, offset) => {
    if (title && offset === title.index) return whole;
    const depth = Math.max(0, Number(level) - top);
    counters.length = depth + 1;
    for (let i = 0; i < depth; i += 1) counters[i] ??= 1;
    counters[depth] = (counters[depth] || 0) + 1;
    const number = counters.join('.');
    const id = `sec-${number.replace(/\./g, '-')}`;
    entries.push({ depth, number, id, text });
    return `<h${level}${lines} id="${id}"><span class="section-number">${number}</span> ${text}</h${level}>`;
  });
  // With `pages` (a report), each entry keeps a slot for the page its
  // section starts on, a dotted leader before it: filled after the report is
  // printed (report.js reportWithPages), the slot the same width either way.
  const page = (entry) => (pages ? `<span class="toc-leader"></span><span class="toc-page" data-toc-page="${entry.id}"></span>` : '');
  const list = entries.map((entry) => `<li class="toc-level-${entry.depth}"><a href="#${entry.id}"><span class="section-number">${entry.number}</span> ${entry.text}</a>${page(entry)}</li>`).join('');
  const contents = `<nav class="note-toc"><h${top} class="note-toc-title">Contents</h${top}><ol>${list}</ol></nav>`;
  let placed = false;
  return out.replaceAll(TOC_PLACE, () => (placed ? '' : ((placed = true), contents)));
}
