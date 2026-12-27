# Notes and save history

Two things a design carries in its own file besides the drawing: notes
about it, and the states it was saved in. Both travel with the file to
another designer; neither is ever drawn or exported with the figure. The
notes are the text of the design's report, below.

## Notes

`Circuit#notes` is Markdown text (`notes` in the file, left out when
empty). `Shift+N`, the toolbar's Notes, More → Notes, or `:notes` shows the notes
window (`src/web/notes-window.js`): the notes rendered, or -- Edit, a
double-click, Enter -- their source, until Esc or Ctrl/Cmd+Enter, which
leave the window the keyboard (Esc again closes it). Empty
notes open ready to write. A double-click puts the caret at the word it
landed on, its line at the height of the click: the rendered blocks name
their source lines (`data-lines`, `renderNotes`'s `sourceLines`), and
`noteSourceOffset` (`src/core/notes-place.js`) finds the word in them by
its neighbors and its place in the block. In the source, Tab indents the lines under the
caret or selection by two spaces and Shift+Tab takes up to two away (the
field's own Ctrl+Z undoes either). Typing `[[` lists the workspace's other
designs, then the figures (put in as `[[#F2]]`); `![[` and `[[#` the
figures; and `@` the design's parts and named nets (`noteCompletion`,
`src/web/notes-completion.js`): matches at the start of a name first,
then anywhere, then a figure's description (`figureDescription`: a data
plot by its columns and file), narrowed as you type; a net is left out
when a part of its name would win the mention. The list scrolls. Up/Down
choose, Enter or Tab puts the choice in, Esc closes the list only. While
a figure is being completed, the next click on the drawing puts in the
figure (or named picture) it lands on; while a mention (`@`) is, the part
or net it lands on. Any other click on the drawing is an ordinary one. **Copy** puts the notes on the
clipboard as plain Markdown (`notesMarkdown`): a mention as its name, in
`$...$` when it has a subscript or superscript, a design link as the
design's name; code is left as written.

**Insert…** shows while you write. It lists the targets that `![[` can
place, in groups (`notesInsertChoices`, `src/core/notes-outline.js`):

- The circuit and the drawing are items in the menu. Below them, while
  the notes miss a figure that Outline places, `N missing figures` adds
  them (below).
- Beats, Plots, Tables, Diagrams, Pictures, and Designs are submenus. A
  group with no items is left out.
- Tables include the annotated equations. The report sets them as a table.
- Diagrams are the other annotated figures. Pictures are the named
  pictures on the drawing.
- Designs lists the designs that parts link to first. The detail of such a
  design names those parts.

A choice goes in at the caret on a separate line. The line is the same
line that Outline writes, for example `![[T1|Table.]]`. The placeholder
caption is selected. A design is a section and has no caption.

The caption says what the figure shows (`figureCaption`,
`src/core/figure-captions.js`): a plot's curves, the quantities a table of
equations gives, a truth table's outputs, whether a parts table has sizes
or values. A name with a bracket, or more than four names, leaves the
general words (`Frequency response.`).

**Add to notes** is in the right-click menu of an annotated figure, a
named picture, a beat's chip, a part, and a named net. A figure goes where
`placeNoteFigure` says, and nothing else in the notes changes:

1. After the last figure of the same kind that the notes embed.
2. Else in the section with Outline's heading for that kind (`SECTIONS`:
   Circuit, Operation, Analysis, Sizing, Tables, Blocks; case ignored),
   before the first heading inside it.
3. Else at the end, under a new heading of that name.

The log says where it went; it is one undo step. The notes window does not
open for it. One that is open shows the figure, in the source with its
caption selected. A figure that the notes show already has **Show in
notes** instead. A part or a net gets a line `- @M1: ` (`placeNoteMention`:
after the last such line, else in the Circuit section), and the source
opens there. The missing figures (`missingNoteFigures`) are those that
Outline places and the notes do not embed; `![[drawing]]` counts as the
circuit. Nothing tells the user about them outside the Insert menu.
Scripted: `notes add FIGURE [--caption TEXT]`, `notes outline --missing`.

With the caret in a table (`notesTableAt`: a `|` heading line and its
rule, never in fenced code), Table… opens what to do with it instead of
the size grid (`editNotesTable`, `src/core/notes.js`): Format lines the
columns up (`formatNotesTable`: each cell padded to its column's widest by
its alignment, the rule's dashes as wide, its colons kept, a row short of
cells filled out empty); insert, move, or delete the caret's column or
row (the heading row is never moved or deleted, the last column never
deleted); align the column (left `:--`, center `:-:`, right `--:`, none).
Every edit lines the table up, is one edit of the field (its Ctrl+Z undoes
it), and leaves the caret in its cell. In the source, `Alt+Shift+F`
formats, `Alt+Shift+←/→` move the column, `Alt+Shift+↑/↓` the row. A cell
takes `\|` for a bar; the rendering draws the columns aligned. Cells
pasted with the caret in a table are its rows, after the caret's
(`pasteTableCells`), or the whole table when all of it is selected or it
is empty. The grid, the menu, the keys, and this paste are
`src/web/table-editing.js`, shared with a table on the drawing.

One table syntax serves the notes, the tables on the drawing, and the
report (`src/core/tabular.js`, pure: `parseTabular`, `tableHtml`,
`formatNotesTable`, `editNotesTable`). Two additions to GitHub's tables,
for the tools' tables: a rule line among the rows (`| --- | --- |`) is a
rule across the table there (`tr.rule-above`), and a row of one cell in a
table of more columns spans them all (a note under a table).

A line `Table: The corners. {#corners}` right under a table of the notes,
else right over it, is its caption; a blank line between separates them
(`notesTableCaptions`, `TABLE_CAPTION`, `src/core/notes.js`; never in
fenced code; a caption line serves one table). The table is then
numbered `Table N` with the drawing's tables, in the notes' order
(`noteFigures`: `captioned`), its number and caption over it, in the
window and the report alike; `{#corners}` is the name `[[#corners]]`
refers to it by, offered after `[[#`. Without a name it is numbered but
not referred to.

Text pasted into the source that reads as a table (`pastedTableRows`:
two lines or more, every one split into the same number of cells, two or
more, at tabs, else commas, else semicolons; a blank line inside or a
quoted cell running over lines reads as text) asks at the caret: Table
(the default) puts it in as a Markdown table (`markdownTable`, columns
lined up, `|` escaped) on lines of its own, Text as it is; closing the
menu any other way pastes the text.

A picture pasted into the source (a screenshot, a bench capture) is kept
in the design beside the notes (`Circuit#pictures`, `pictures` in the
file: PNG, JPEG, or WebP data URLs by number, compressed as a picture
pasted onto the drawing is, `storedImage`) and placed at the caret as
`![](picture:1)`; text in the brackets is its caption. On a line of its
own it is a figure (the target `picture 1`), numbered with the drawing's
figures, its caption under it, and `[[#picture 1]]` reads its number;
inside a line it is drawn where it stands, unnumbered. The window and the
report draw it, at most their width; one placed with no picture of its
number reads struck through. Only the pictures the notes place are saved, 64 at
most (`MAX_NOTE_PICTURES`; a paste past that is refused),
and an undo takes a picture back with the text that placed it. Copy puts
each picture into the Markdown as its data.

The notes are document data that never go stale, like the analysis
settings: typing marks the design unsaved (`markSettingsChanged`, and
`drawingOf` in main.js leaves `notes` out of what a settings edit may not
change), each finished edit -- a one-second pause or leaving the field --
is one undo step, and an undo of anything restores the notes of its
snapshot. Scripted: `notes`, `notes set TEXT`, `notes append TEXT` (a new
line; the rest of the command line is taken as written, so TeX keeps its
backslashes and an indented list item its indentation; `notes append`
alone, or `notes append ""`, an empty line), `notes load FILE` (the notes
from a Markdown file the CLI reads and sends, as `annotation dataplot`'s
file comes), `notes clear`, `notes markdown` (what Copy copies).

Rendering (`src/core/notes-markdown.js`, pure): `#` headings, paragraphs,
`-`/`*`/`1.` lists and `- [ ]` task lists (an item indented two spaces
more than the one before starts a sublist under it; any other line
indented past an item continues it; a tab counts as two spaces), `>` quotes, fenced code, `|`
tables, `---` rules, `**bold**`, `*italic*`, `~~struck~~`, `` `code` ``,
`[text](https://...)` links (http, https, mailto only), and `$...$` /
`$$...$$` math through the labels' own TeX (`texToMathML`). Everything else
is escaped: notes never put HTML into the page.

References (`src/core/notes.js`):

- **Mentions.** `@M1`, `@V_{out}`, or `@{a name with spaces}` names a part
  or a net of the design. Parts are found first, by name or label; nets by
  name; both compared through markup, as the Atlas search does (`@vout`
  finds `V_{out}`, and `@VDD` finds the supply part VDD before the net
  `V_{DD}`). A mention that finds nothing is drawn struck through. Hovering
  one glows its part or net on the canvas; a click selects it.
  `Circuit#renameComponent` and `#renameNet` rewrite the mentions of what
  they rename in the same undo step -- a net's once no other net keeps the
  old name (`resolveMention`) -- except inside code.
- **Values.** A field after a mention shows that part's size or value as it
  is now (`mentionValue`, `src/core/mention-values.js`): `@M1.W`, `@M1.L`,
  `@M1.m`, `@M1.size` (W over L), `@R1.value`; the case of the field is no
  matter. It is the same mention to a rename, a hover, and a click. A part
  with no size or value, or no such field, is struck through in the window
  and a warning of the report. After a net, or a name that is no sized or
  valued part, the dot is text. The completion offers a part's values
  after the dot and a letter: the dot alone can end a sentence. Add to
  notes writes `- @M1 (@M1.size): ` for a part that has one. Copy puts the
  value in the Markdown.
- **Design links.** `[[amp]]` names another design of the workspace; a
  click opens it, and its right-click menu also shows it in a reference
  window (the one showing it already, else an empty one, else a new one;
  `showDesignInReference`). Renaming a design relinks them like part links
  (`relinkDocumentState`); one to no design is struck through, and Design
  Check and the Atlas's Check list it with the broken links
  ([`hierarchy.md`](hierarchy.md)), as they do a section of no design
  (`noteDesigns`, report.js). Names compare with `figureKey`: case and the
  number of spaces aside.

What is code, where none of these is read, is one rule
(`src/core/notes-code.js`: `noteCodeLines`, `withoutCode`,
`replaceOutsideCode`), and math in a text is one pattern (`TEXT_MATH`,
tex-markup.js): the notes, their check, and the tables on the drawing and
in the report agree. A `$` with a digit after it closes no math, and `\$`
and `\@` are the signs.

The Atlas search reads the notes (`designIndex` keeps them as one search
key, `searchDesign` matches a word found there).

`Ctrl/Cmd+F` in the notes window opens its find bar (`find-scope.js`):
matches ignore case; in the notes as shown they are marked with the CSS
Custom Highlight API (`::highlight(notes-find)`, the current one
`notes-find-current`) and scrolled to. While editing, a field draws no
marks (nor its selection while the find bar has the focus), so a copy of
the source lies behind it (`.notes-source-marks`: the field's box, font,
and wrapping, scrolled with it) with the matches marked, the field clear
over it; the current one is scrolled to by its mark and selected. Text
typed in the source moves the marks, never the caret. `Enter` and `Shift+Enter` step through them
(wrapping), `Esc` closes the bar and gives the focus back to the notes.

## Check

The notes window's **Check** (`notes check`) lists what to look at, only
when the user opens it (`checkNotes`, `src/core/notes-check.js`): the
outline's lines not replaced (`OUTLINE_PLACEHOLDERS`); parts, nets, values,
figures, pictures, and designs named that do not exist; a caption line that
touches no table, a row with more cells than its table has columns, and TeX
commands the math does not know (`unknownTexCommands`); figures Outline
places that the notes do not embed; and parts not mentioned (no ports,
supplies, grounds, or what a tool drew). Code is not read. A row goes to
its line or its part; **Add** puts a figure in its place or starts a line
about the part. While the list is open it follows the notes. Nothing else
in the editor tells of it. The command knows the workspace's designs on
the server; without them it leaves the links to designs out.

## Copy for AI

**Copy for AI…** in the More menu, and **AI…** in the notes window, open
one dialog (`src/web/ai-dialog.js`) with two tasks: **Drawing** and
**Notes**. An AI chat with no link to the editor draws, changes, or
writes; the editor sends nothing. The marks, the fingerprints, and the
reading of a block are shared (`src/core/ai-exchange.js`).

### Notes

- **The prompt** (`notesPrompt`, `src/core/notes-prompt.js`): the request,
  rules, the syntax, the netlist (the parts with their sizes, values and the
  net on each pin, then each net group with its pins), what Check finds in
  the notes with the line it is in, the figures with the text of tables and equations, the free text on
  the drawing, the notes, and the form of the answer. Of other designs it
  has only the names of those linked to.
- **The answer** (`readNotesAnswer`) is the complete notes between
  `%%% NOTES <fingerprint>` and `%%% END`, with or without the chat's fence
  and words around them. No first mark, two sets of notes, no end mark (cut
  off), empty notes, or the prompt itself is refused with what to do.
- **The problems** (`checkNotesAnswer`) do not stop it: a fingerprint of
  other notes, names that do not exist (and were not wrong before), HTML,
  and figures or pictures left out (a picture the notes do not place is not
  saved). **Copy problems** is a message for the same chat that asks for a
  corrected answer (`correctionPrompt`).
- **The changes** (`src/core/notes-diff.js`, over `diffLines` of the save
  history) each have a check box, with the words that differ marked. Apply
  puts the chosen ones in, one undo step.

### Drawing

The AI places each part and gives each route: nothing in the dialog moves
a part, arranges, or tidies. The answer is a script of `runCommand` lines.

- **The prompt** (`circuitPrompt`, `src/core/circuit-prompt.js`): the
  request, the rules, how to draw by subject (the grid, the turn and mirror of a
  part, and the placement rules of `guidelines/style-guide.md` in short: lists of
  columns and rows for a circuit, places beside other parts for blocks and gates), how to draw a block
  diagram (a gain's coefficient is its value, an input's sign is a
  `polarity` command and never a label), how to draw gates and flip-flops
  (the layout rules of the synthesis tool, and `synthesize logic` for a
  circuit of gates only),
  each part type with its pins and body at the origin (types with the same
  shape share a line), the drawing with
  the place of each part, pin, wire, and label, each block's value and
  negative inputs (none for an empty design),
  the part of `commandHelp()` that draws, the sections of the kinds of
  drawing that the request or the drawing has (`KINDS`: transistors and
  op-amps, logic, block diagrams; all of them when none is named, and no
  block diagrams for a filter or an integrator of transistors or op-amps), and the form of the answer. The
  commands of a special subject (timing, beats, plots, logic, stacks) are
  there only when the request names it (`SUBJECT_COMMANDS`), and the notes
  and their syntax only when the design has notes or the request asks for
  them: each line costs the user tokens.
- **The answer** (`readCircuitAnswer`) is a script between
  `%%% COMMANDS <fingerprint>` and `%%% END`, one command a line, `#`
  lines skipped, and optional complete notes in a NOTES block. Commands
  that read or write files (`load`, `save`, `svg`, `report`, `history`,
  `sketch`, `notes load`) are refused before anything runs.
- **The trial** (`trialCircuitAnswer`) runs the script on a copy. A new
  label that touches a part or a label moves to the nearest clear place
  (`clearNewLabels`, tidy.js); Apply does the same. The
  commands that fail refuse it, and the answer has the line of each. The
  problems do not refuse it: a fingerprint of a different drawing (`circuitFingerprint`:
  parts, nets, labels), Design Check problems that the drawing did not
  have (by kind and names, so a moved part is no new problem), new hints on
  how the drawing looks (`drawingHints`, `src/core/drawing-quality.js`: a wire
  through a text, parts almost in line, a gate pair that does not face each
  other, a step of one cell, many bends, nets that cross two times or bend at
  one point, a band of the drawing with only wires in it), the differences from the answer's list of connections
  (`# M1: g=V_INP d=X s=TAIL` comment lines, `connectionHints`), and the
  problems of the new notes. A refused answer gets the hints too. The dialog draws the copy. **Copy problems**
  asks the same chat for the complete script again
  (`circuitCorrectionPrompt`).
- **The self-test.** The prompt of an empty design tells an AI that controls
  a browser to open the public page (`EDITOR_PAGE`) and to run
  `window.__tryAnswer(text)`: the trial on a new, empty drawing. It returns
  `{ ok, problems }` and shows the drawing for a screenshot. It never reads
  or changes the open design: the browser can be the user's own.
- **Apply** runs the script on the design and puts in the notes, one undo
  step; an error there puts the design back as it was.

## Report

The notes are also the text of the design's report (`src/core/report.js`,
`buildReport`): a printable HTML document, and the PDF the server prints
from it with headless Chromium (`printHtmlToPdf`; every PDF it prints has
Chromium's `/SA true` stroke adjustment blanked, `withoutStrokeAdjustment`,
so viewers that honor it draw lines at their true width beside fills). The export dialog's
**Report** (or the notes window's **Report…**) writes it as PDF and HTML.
Browser-only mode writes the HTML, and its PDF opens the report in the
browser's print dialog, where Save as PDF makes it (`src/web/print-pdf.js`);
drawing, beat, and Atlas PDFs go the same way, one page per picture at its
own size (`src/core/print-pages.js`). An app on the Home Screen of an iPad has no
print dialog: `src/web/picture-pdf.js` cuts the report into pages
(`src/core/page-breaks.js`), draws each as a picture, and gives the PDF
(`src/core/image-pdf.js`) to the share sheet. It measures the report only
after all its fonts load, and each page's picture holds only that page's
part of the document (a paragraph cut between pages continues with no new
indent), so a layout that differs from the measured one never cuts a line.
Scripted:
`report [--file F.html] [--guide G] [--name TITLE]` lists its figures and
warnings, and writes the HTML.

- **Figures.** A line that is only `![[target]]` or `![[target|caption]]`
  (a quote's lines too, never code) places a figure, numbered `Fig. N` in
  the order the notes place them (`noteFigures`); a table (`targetTable`:
  an annotated figure of a table kind holding one math table or a parts
  table) is numbered `Table N` apart, its anchor `table-N`. A table
  longer than a page breaks between its rows, its caption kept with the
  first ones. Each equation fits the page (`breakTex`, tex-break.js): a
  row of two equations breaks between them, a sum at its outermost + or -
  first, text between words, and a fraction too wide whose denominator is
  a sum is written to the power -1 so it breaks inside its parenthesis
  (`openWideFractions`). A line that still does not fit is set smaller,
  to 55 % at the least. A target is `circuit`
  (the drawing without the figures the tools annotated, as `coreBounds`
  counts it), `drawing` (all of it), `beat N` (the circuit as that beat
  shows it, with the timing diagram when one is drawn: its band marks
  the beat's place in the period; `beats.js` keeps it on its beat when
  beats are added, moved, or merged, and one of a removed beat becomes
  `removed beat N`, which Check lists), an annotated figure's id (`F2`, `T1`, `timing`; the `figures`
  command lists them), or a picture on the drawing by its name. An embed inside a line stays text. Typing `![[`
  offers the targets.
- **Named pictures.** A picture pasted onto the drawing is a figure once it
  has a name (`image.name`, `pictureName`: one line, no brackets or bar):
  a double-click on it, or its right-click **Picture…**, opens its options
  (`src/web/picture-options.js`); scripted, `pictures` lists them and
  `picture ID NAME` / `picture ID --unnamed` names one (`namePicture`,
  report.js). A name another target has or can get (`beat 4`) is refused
  (`pictureNameTaken`), and the notes follow a new name. The report draws it
  as pasted, at most the text's width, and the `circuit` figure leaves it
  out. A pasted copy has no name.
- **Sections.** `![[amp]]` on a line of its own, naming another design of
  the workspace (and no figure of this one), puts that design's notes there
  as a section: its `#` heading a level below the heading the embed stands
  under (the title's when none; its name when it has no `#` heading),
  its own figures, mentions and references, its figures numbered on from
  the report's, and its citations in the report's one list. Sections nest.
  A design is one section, where the report first embeds it: embedding it
  again, or the report's own design, reads "See amp", and a design link
  `[[amp]]` links to its section. A design whose notes place nothing is its
  circuit. Renaming a design follows into the embeds (`relinkNotes`), except
  where its name is a target of every drawing (`isFixedTarget`: `circuit`). The
  editor reads the designs from the workspace; the server gives the `report`
  command every design of the workspace (`embeddedDesignNames`).
- **References.** `[[#target]]` reads `Fig. N` (`Table N`), a link to the first figure
  of that target; one to no figure reads `Fig. ?` and is a warning. Typing
  `[[#` offers the targets. A mention links to the first figure that shows
  its part or net; a design link is the design's name.
- **Citations.** `[^https://...]`, `[^doi:10.1000/xyz]` (through
  doi.org), or `[^source|title]` reads `[N]`, numbered by first use; one
  source (as written, case aside) is one number, its title the first one
  given. A source that is no web address (a book) is listed as its text,
  with no link. The notes, in the window and the report, end with the
  numbered References list; a click on `[N]` goes to its entry. Copy puts
  `[N]` and the list in the Markdown (`noteCitations`).
- **Contents.** A `[TOC]` line (any case, never in code) puts the contents
  there and numbers the headings (1, 1.1, ...): every heading but the title
  (a `#` heading the notes start with), References included. Each entry
  links to its heading. One contents: the first
  `[TOC]` (`numberSections`); notes without one are not numbered. A
  report's entries keep a slot for their page, after a dotted leader
  (`reportWithPages`): the server prints the report once, reads where
  each section landed from the PDF's named destinations
  (`src/server/pdf-pages.js`), puts the numbers in, and prints again
  (`printReportToPdf`), so the PDF and the HTML it writes carry them.
  Chromium has no `target-counter()`, so the browser's print dialog
  (browser-only) prints the contents without page numbers. In a
  report the numbering runs through the included designs' sections, whose
  own `[TOC]` lines are dropped.
- **Outline.** Empty notes can start as a report: the notes window's
  **Outline** (shown while the notes are empty) or `notes outline` writes a
  heading, an author line (`Author: Your name`), a `[TOC]`, a Circuit section, an Operation section (the timing diagram, a figure a
  beat), an Analysis section (the annotated equations, models, plots,
  noise tables, and truth tables), a Sizing section (the parts tables), a
  Tables section (one's own tables), and a Blocks section
  embedding each design its parts link to, once, each figure with a
  caption and each section with a line to replace (`notesOutline`). Only
  what the drawing has is placed: an analysis is in it once annotated.
  One undo step; written notes are never replaced (`notes outline
  --missing` and Insert's missing figures only add to them).
- **Example.** Learn → Tutorial → **Report example** opens a first-order
  delta-sigma modulator as a new, unsaved design
  (`src/web/examples/report-example.js`); its integrator links to a
  switched-capacitor integrator with correlated level shifting, whose notes
  are a section of the modulator's report. No file is written: while the
  workspace has no design of its name, the integrator is known -- to the
  link and its peek, the notes, the report -- from the bundle
  (`src/web/example-designs.js`, an `example:` path), and opening it opens
  it unsaved. Saving the modulator saves the integrator beside it; one
  already there is left as it is. Its notes say they are a sample, by
  placeholder authors, citing placeholder references: `npm run
  report-example` (`scripts/build_report_example.mjs`) prints it as the
  README's `docs/report-example.pdf`, with its first page as
  `docs/images/report-example.webp`; run it after changing the example
  or the report's look.
- **In the notes window** a figure shows as its number, target, and caption,
  its target in red when there is nothing of that name to draw.
- **Tables.** A table is set as an HTML table in the report's type, never
  a picture (`tableFigureHtml`, `src/core/report-tables.js`), its caption
  above it, ruled as the notes' tables: a rule above, under the heading,
  and below. A table on the drawing (`tabular`, a Markdown table) goes
  through `tableHtml`, its `$...$` as MathML. Equations (a math table) have
  no heading, a `\hline` a rule, their cells MathML in display style,
  aligned by its `columns` (without them, right then left in turn, as
  TeX's align). An equation too wide for the room the page leaves its
  column is broken into lines (`breakTex`, `src/core/tex-break.js`), each
  a row: at a sign between terms or a relation, never inside a fraction,
  script, or group; a break inside `\left( ... \right)` leaves the line's
  fence open and starts the next with `\left.`; the lines after the first
  start under the right-hand side (or a quad in, when that leaves too
  little). The editor measures the MathML (`reportMathMeasure`,
  export-ui.js, `buildReport`'s `measureMath`); the `report` command
  estimates (`estimateTexWidth`). A term wider than the room alone runs
  over. A parts table's blocks each go under a heading row and a rule
  (`partsTableBlocks`).
- **Sizes.** Every figure is drawn at the page guide's width (the A4 one
  without a guide), centered: one narrower than the guide is padded to it,
  so its text is the guide's size; one wider is fitted to it, its text
  smaller, and the report warns when a page guide is chosen. The page is A4 with 25 mm margins, its side
  margins narrowing (to 12 mm) for a guide wider than 16 cm; a figure wider
  or taller than the page is scaled to fit, with the same warning. A
  caption that fits on one line is centered under its figure; a longer
  one is a justified paragraph as wide as the text, as IEEE papers set
  them. A plot
  is drawn again for the report (a copy keeping the editor's measured text
  widths; the drawing is left as it is), its legend measured again in the
  page at the size the report prints it (`measureLabels`, the editor's
  export; an embedded design was never measured, and glyph widths do not
  scale exactly with the zoom), its box resized in its own
  proportions to four fifths of the guide's width, its legend beside it,
  with its own text -- ticks, axis names, legend -- at the guide's size,
  the ticks and axis names drawn at the legend's size (`textSize` on the
  copy's box); on the canvas a plot's text is smaller than the labels'. The picture
  spans the guide with the box centered in it: ticks and legend reach past
  the box's share up to the guide's edges, the picture moved off center
  only as far as its legend needs; a legend wider than that narrows the
  box.
- **Authors.** A line `Author: Ada Lovelace` (or `Authors: A, B and C`)
  right under the notes' `#` title, or first without one, names who wrote
  them (`noteAuthor`, `src/core/notes.js`): the notes window shows it as a
  byline, and the report centers the names under its title, one column
  each. A section whose author line names other people (case and order
  aside, `sameAuthors`) shows its names under its heading; the same
  people's sections show none.
- **Layout.** The notes' `#` heading titles the report; without one the
  design's name does. Notes that place no figure get the whole drawing on
  top, unnumbered. Headings stay with what follows, figures are never split
  across pages, and pages are numbered. The type is a LaTeX article's:
  Latin Modern Roman (`src/web/fonts/lmroman10-*.woff2`, put in the report
  by the editor, `embeddedReportFontFaces`; the browser-only build carries
  them in its bundle), the title centered, bold numbered sections,
  justified and hyphenated paragraphs indented after the first, ruled
  tables. The page's margins hold only its number: its own empty margin
  boxes keep a browser's print headers and footers (date, title, address)
  off it. Firefox, which has no margin boxes, prints its own unless its
  print dialog's Headers and footers is off.

## Save history

A design's file keeps its save history (`history`, `src/core/save-history.js`):
the drawing as it was at each of the last ten Saves (save points), and any
of them pinned under a name and a comment as a checkpoint that is never
rotated out.

- **What a save point is.** `historyText(state)`: the document without its
  history, windows, saved names, and tags, one JSON value a line. Notes and
  analysis settings are in it; restoring a save point brings them back. Math
  labels (and aligned plain annotations) keep their measured size (`mathBox`), so a save point viewed
  outside the editor lays its math out as the editor did; a label merely
  measured again is no change of drawing (no new save point).
- **Storage.** Entries newest first, each a line patch from the entry before
  it -- the newest from the file's own drawing -- with the hash of its text;
  the history has the hash of the text its newest patch starts from
  (`base`). Ten save points of a 240 KB design take about 5 KB. The history
  also keeps that base text, compressed (`anchor`, raw DEFLATE in base64,
  `src/core/deflate.js`): about a seventh of the drawing's text, packed
  again only when the drawing changed.
- **Every writer carries it.** Whatever writes a document file passes the
  state through `settledHistory` with the file's previous contents: the
  server's `PUT /api/document` and command runs (`src/server/app.js`), and
  the browser-only adapter (`src/web/persistence.js`). The chain is read
  against the previous file, the state as sent, or a base text the editor
  sends (`historyBase`: a design saved under a new name, or first saved
  from a dropped file); failing those, the file's own history if it fits;
  failing both, the history is written as it came -- never applied, never
  dropped.
- **Edited outside the editor.** A file whose JSON another program changed
  (an agent writing the notes, a hand edit) has a history that fits no
  text; it is read against its anchor instead, once the anchor's text has
  the history's `base` hash. The drawing the file had before the edit is
  then the newest entry, marked `outside` (an entry already when the last
  write was a Save; else one added, with the time of that write), and no
  entry is the file's. Restoring it undoes the edit, which becomes a save
  point first, as any drawing in no entry does. The next write stores the
  history against the edited drawing; the edit itself is no save point
  until a Save. A history with no anchor that fits (written before anchors,
  or the anchor damaged) stays unreadable rather than guessed at, until the
  history window's **Remove it and start afresh** takes it out.
- **Save points.** Only the editor's Save (`savePoint`) adds one, and only
  when the history does not hold the drawing already; scripted commands, window-state
  writes, and tag or relink rewrites carry the history over without one.
  The oldest unpinned entries beyond ten go; pinned ones stay.
- **Not drawing.** `Circuit#history` is stored as read and never makes the
  design unsaved (`drawingText` in document-session.js). Undo, redo, and a
  preview transaction keep it as it is (`applyJson`, like the windows'
  state); the editor takes the history each write returns.

More → History, or `:history`, shows the history window
(`src/web/history-window.js`), which reads the history from the file each
time it shows it or the file changes, and writes every change straight to
the file -- unsaved drawing edits stay unsaved. After an edit outside the
editor it says so, and marks the entry from before it. Per entry: **View** shows it
in a reference window (read-only, not remembered with the windows);
**Restore** puts the drawing back as it was and writes it to the file with
no save point of its own, so the entry is marked as the file's and nothing
is left to save (one undo step; a drawing the file had that is in no entry
becomes a save point first);
the ⋯ menu pins it as a checkpoint (named, with a comment), renames or
unpins one, or starts a **new design from it** (unsaved, no history of its
own); × removes it (a checkpoint after asking). **Checkpoint…** pins the
drawing as it is now, saving it first when it has unsaved changes;
**Remove save points** removes every unpinned entry.

Scripted (`history`, `src/core/commands.js`; the CLI and HTTP, run on the
file): `history [list]`; `history checkpoint [NAME] [--comment TEXT]` pins
the drawing; `history pin ENTRY [NAME] [--comment TEXT]` pins or renames
one, `history unpin`, `remove`, and `restore ENTRY` -- ENTRY an id or a
checkpoint's name. A restore keeps the drawing it replaces as a save point
when it is none yet, as the window's does. `history list` marks the entry
from before an outside edit `before outside edit`. A history that fits no
drawing, even through its anchor, is refused. In the editor, where the drawing may be ahead of its file, a
`history` command with arguments points to the window instead.

Tests: `test/notes.test.js`, `test/save-history.test.js`, `test/deflate.test.js`, the history test
in `test/server-documents.test.js` and `test/browser-persistence.test.js`,
and `test/browser/notes.test.js`, `test/browser/history.test.js`.
