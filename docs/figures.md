# Figures

What the tools put on the drawing is a **figure**: an analysis's plot, a data plot, its
equations as a table, the signal-flow coefficients table, the kT/C noise table, the small-signal model, the
timing diagram, a parts table. Code: `src/core/figures.js` (identity,
listing, placement), `src/web/figure-annotate.js` (the tables); tests:
`test/figures.test.js`.

## Identity

Every member of a figure -- the labels and parts that draw it -- carries
the same `figure: { id, kind, source, key }`, saved with the design
(`LabelInstance#figure`, `ComponentInstance#figure`). A new figure's id is `T1`, `T2`, ... for a table (`equations`,
`coefficients`, `noise`, `table`: `figureTable`, the kinds a report sets
as tables), else `F1`, `F2`, ... (`newFigureId(circuit, kind)`); a design
saved before keeps its ids.

A table on the drawing is a label with `tabular`: its text a Markdown
table (`src/core/tabular.js`, the notes' syntax, `$...$` math in a cell),
drawn as the report sets tables -- a rule above, under the heading, and
below, a rule line among the rows a rule there (render.js `tabularHtml`)
-- and measured whole (`.schematic-table`, at its own width). Its text is
never read as TeX. It is edited with the notes' table tools
(`src/web/table-editing.js`, the one module for both): More →
Table…, then a click, opens the size grid and places an empty table (`notesTable`); a
double-click opens the inline editor with the caret at the place
double-clicked (`drawnTableOffset`), in the notes' type, with **Table…**
and **Done**, the Alt+Shift keys, Enter a line, and Esc done (the text is
kept; other labels' Esc cancels); cells pasted there are its rows
(`pasteTableCells`). Done lines the table up.
Table text pasted on the canvas (`pastedTable`, notes.js: what the notes
take, or a Markdown table) is a new table at the cursor; it comes before a
picture on the same clipboard, as a spreadsheet copies both. Its
right-click **Table** has the same menu (`appendDrawnTableMenu`) for the cell right-clicked (`tableCellCaret`), one undo
step each. The
tools write every table but equations this way (`writeMathFigure` through
`texTableMarkdown`): the rows above a first `\hline` the heading, a later
`\hline` a rule line, a line without `&` a spanning row, a `\text{...}`
cell or a number as text, any other cell's TeX in `$...$`. A table a tool
wrote before as TeX is written as Markdown the next time it is written;
until then it is drawn as before. Equations stay math tables (TeX, no
heading). A parts table draws a rule above and below it too.

The kinds:

| kind | source | drawn as |
| --- | --- | --- |
| `plot` | `small-signal`, `signal-flow`, `switched-cap` | a box with `plot` and its legend labels (`parent`); `key` its plot kind, quantity and role |
| `plot` | `data` | a data plot: a box with `plot` (`kind: 'data'`) and its legend labels |
| `equations` | `small-signal`, `signal-flow`, `switched-cap` | one math table label, one per tool |
| `coefficients` | `signal-flow` | one math table label: headings, a rule, a row per coefficient (name, value) |
| `noise` | `switched-cap` | one math table label: the kT/C calculator's numbers |
| `model` | `small-signal` | drawing-only parts, their wires and labels |
| `timing` | `timing` | the timing diagram's labels (`timing`) |
| `table` | `sizing` | a parts table box; `key` the parts it lists |
| `table` | `user` | a table of one's own: one table label (`addTable`, `src/core/math-figure.js`), placed by More → **Table…** (`placeTableAt`), a paste on the canvas, or `table X Y ROWS`; never packed or rewritten by a tool; a pasted copy is a new table |

`listFigures(circuit)` gathers them. A plot, parts table, or timing diagram
drawn before figures had an identity is known by what it carries; a plot of
that kind is any tool's. A pasted copy is no figure (plots and tables stay
known by their data).

## Annotating again

Snapshot figures -- plots, equation, coefficients and noise tables, the model -- are
updated when the tool's Annotate (or Place) is pressed again: the figure of
that identity that is selected, else the only one, else a new one
(`chooseFigure`). An update keeps the figure's place, size and style and
replaces what it shows: a plot its data and legend, a table its text (its
top-left corner kept once the browser has measured it), a model its parts
from the same top-left corner. A plot is updated at the numbers now from its right-click **Update plot**
too, or every plot by **Annotate… → Update all plots**
([`signal-flow-analysis.md`](signal-flow-analysis.md)). Any other snapshot
figure has a right-click **Update** of its kind (**Update equations**,
**Update coefficients**, **Update noise table**, **Update model**, **Update
table**: `figureUpdate`, `src/web/annotate-menu.js`): its tool's Annotate
item run on it, at the settings now; when that tool has nothing to draw it
from, the figure stays and the log says to derive first. Live figures
follow the design themselves:
a parts table is drawn from the parts, the timing diagram from the design's
timing once annotated.

## Placement

Figures are packed as one (`placeFigure`, given a new figure's size). The
circuit (`coreBounds`: everything in no figure) and the figures moved by
hand stay; the figures packing placed -- each remembers where
(`figure.placed`), and one still there is packing's to move -- and the new
one are packed again around them. Figures are measured by their ink (what
they draw, `inkRect`), not their labels' boxes. Each keeps three cells from
the circuit and two from every figure, never left of or above the circuit.
Several orders are tried (every one for up to five figures), each figure
taking the spot, among its kind's own place and the edges of what is there,
that leaves the drawing smallest; the layout whose drawing is smallest
wins. A drawing's size is its area, scaled by its aspect ratio past 3:1
(a 9:1 strip counts three times its area), so the figures of a wide, low
circuit make a block under it rather than a strip beside it; a layout is a little more
costly for each figure away from its kind's place
(`anchorFor`): a table goes in the column right of the circuit, under the
tables there; a model or plot continues that column while it still reaches
beside the circuit (the space under the equations, beside a taller
circuit), else goes under the circuit at its left edge; the timing diagram
is centered under it. Moves are whole cells, so parts stay on the grid. So
the order things are annotated in makes no difference, and a figure dragged
somewhere stays there.

A table is placed from its estimated size; once the browser has measured
it, it and the packed figures are packed again.

**More → Arrange figures** (`figures --arrange`, `arrangeFigures`)
packs every figure, those moved by hand too, one undo step. `figures`
lists them.

## Annotating

The analysis window's **Annotate…** (`src/web/annotate-menu.js`) lists
what the mode on screen can put on the drawing -- its equations, the
small-signal model, its graph, the coefficients table, the kT/C noise table -- each marked ✓ when
it is there already, choosing it updates it; **Everything** puts every one
there. Each mode registers its items (`registerAnnotations`). The Plots
window's and the noise calculator's own Annotate buttons do the same for
what they show.

A table's rows come from a builder in `src/core/analysis/annotation-tables.js`
(small-signal, logic, synthesis, switched-cap, signal-flow), written by
`writeMathFigure` (`src/core/math-figure.js`): the window's Annotate and the
commands' `--annotate` (`analyze equations`, `analyze logic`, `analyze
switched-cap`, `analyze signal-flow`, `synthesize logic`) both go through
them, so either gives the same figure and rewrites the other's in place. A
Bode plots go the same way: `bodeSketchOf` and `bodeResponsePlot`
(`src/core/analysis/bode-plot.js`) build the plot the Plots window shows,
and `writePlot` (`src/core/data-plot.js`) writes it, so the window's
Annotate and `analyze bode --annotate` give the same figure. A
table written by a command is placed at its estimated size (the window's
packs it again once the browser has measured it); `figures --arrange` packs
every figure again. The signal-flow and switched-capacitor plots and the
kT/C noise table read numbers their windows hold, so they come from those
windows only.

## Tables

A table is one math label whose lines are TeX rows: `&` between columns,
`\hline` a rule, a line without `&` across every column
(`mathTableHtml` in `render.js`). `columns` (`l`, `c`, `r` each) aligns
them, an em apart; without it they align as TeX's `align` does (right, then
left, touching). It measures and saves its size as any math label does.

A box's `plot` is replaced, never edited in place (`box.plot = { ...plot, ... }`):
the renderer keeps each plot object's drawn figure (`plotFigureSvgs`,
`src/core/render.js`) and draws it again only for a new object, size, font
size, color, or legend.

## Data plots

A data plot is columns of numbers read from a text file: CSV, TSV, or
columns separated by spaces (`src/core/csv-data.js`, `src/core/data-plot.js`,
`src/web/data-plot-ui.js`; tests `test/csv-data.test.js`,
`test/data-plot.test.js`, `test/browser/data-plot.test.js`).

- The file is read once and never kept. The plot keeps its traces as
  `[x, y]` points to six digits, every row read, up to 16 traces
  (`MAX_DATA_TRACES`; an analysis plot's added ones as many,
  `MAX_PLOT_EXTRA`) and 160000 points in all (`MAX_PLOT_POINTS`: one
  trace may have them all), each axis's name and scale (`linear`,
  `log`), its zoom (`view`), the file's name, and `every`: the file read
  one row in N (rows 1, N+1, 2N+1, ..., the same rows for every trace;
  `tableTraces`). Nothing is otherwise thinned or smoothed. Every row is
  read unless N is asked for; a file whose traces have more points than
  the plot keeps, with those it has (`leastEveryFor`), takes the least N
  that fits (the dialog starts there and goes back as columns are
  unticked, `annotation dataplot` refuses without `--every`, adding
  refuses past it), and one past 2000 rows is offered the N that keeps
  about 2000 (`suggestedEvery`). A design file with more (written by
  hand) keeps one point in the least N that fits (`fitPoints`).
- Reading guesses the separator (tab, semicolon, comma, spaces), the
  decimal sign (a comma when the separator is not one), and the rows
  before the data; the last of those names the columns when it has a
  name for each. Lines starting with `#`, `%`, or `//` are comments. A
  cell is a number or a value with an SI suffix (`2.2k`); anything else
  is a gap. The table is as wide as its widest row, so a shorter trace's
  columns beside a longer one's are there; a column of numbers has two
  or more, at least half of its filled cells. The x columns (`xs`) are
  the first column of numbers and those named as it is (`time,a,time,b`),
  or a file of x,y column pairs' (named `... X`, `... Y`, as Cadence
  ViVA exports them); each y column is read against the nearest x column
  before it, the first when none is (`columnX`), and against the row
  number with none. The other columns are the traces, but a column of
  the same values as an x column; a positive column over more than three
  decades is suggested a log scale.
- **More → Data plot…** chooses the file (or it is dropped on the
  drawing; dropped on a plot that takes files, it is added there) and
  shows the guesses, the first rows, and the columns: an X and a Y box
  each, **All** and **None** for the Y boxes, a box that cannot be
  ticked titled with why (text, an X column, the plot full); under them is the plot editor that
  **Plot settings…** (right-click, or double-click) shows too: the plot to
  pan and zoom, each axis's name and scale, and each trace's name, color
  (a palette swatch), place in the list, or removal: a trace lower in the
  list draws on top. The plot keeps the zoom shown. Place
  packs the new plot; Apply is one undo step. A double-click on the plot
  opens its settings.
- **Plot settings** is a floating window over the drawing
  (`openPlotSettings`; it docks as any window does), one at a time:
  another plot's settings replace it. The drawing stays in reach while it
  is open. It follows its plot through undo and redo, closes when the plot
  goes (deleted, undone, another design), and Escape closes it (but from a
  field). An analysis plot's **Update plot** there applies the edits, updates
  the plot, and leaves the window open on it. The file's dialog of More →
  Data plot… stays a dialog.
- Several files picked or dropped at once open the dialog on the first,
  with **Read the other files the same way** (ticked, while a trace of
  each fits): the others are read with its separator, decimal sign, and
  rows, its columns found in them by name (the same occurrence of a
  repeated name; by place without names), and each trace is named after
  its file (`file: column` for several columns); the traces a file may
  have are the plot's room shared among them, and Every Nth row counts
  them all. Unticked, each file has a dialog of its own after the first,
  adding to the plot it placed; Cancel leaves the rest unread.
- **Add file…** adds another file's traces to the plot, up to 16 in all,
  their legend entries under the others; the dialog shows the plot's own
  traces with them, to edit too. **Replace file…** replaces the traces,
  keeping the plot's place, axes, and zoom. The plot names every file its
  traces came from.
- An analysis plot (a response, step, waveform, swing, or root locus)
  takes traces from files too (`plot.extra`, `[x, y]` in its own units),
  drawn over its own curves and dashed on after them in black, their
  legend entries after its curves' (and after a simulated spectrum's,
  which has its own entry, gray in black). The plot's range holds them. Its **Plot settings…** (right-click,
  or a double-click anywhere on it) edits those traces and its zoom, and
  its own curves and spectra in the same rows (`plotTraceList`): each
  named (`name`, text with `$...$` math; empty gives back the analysis's
  TeX), colored (`keepColor`), and shown or hidden (`hidden`: kept in its
  data, with no legend entry while hidden; a root locus's one curve is
  always shown). A Bode plot's phase follows its magnitude. An update from
  the analysis keeps all three (`writePlot`, the trace found by its hold
  key or its name before the comma). One function, `setPlotTrace(circuit,
  box, id, ...)`, edits each trace of each kind by its id; a trace from a
  file is moved and removed, an analysis's is not. Its axes are the
  analysis's. Adding to a response reads x in rad/s or Hz
  (×2π) and a magnitude in dB or as a ratio (20 log10). Updating the plot
  from its analysis keeps them. A Bode sketch takes none, and a
  double-click on it opens nothing.
- **Markers** in the plot editor (`plot.cursors`, `src/core/plot-cursors.js`),
  up to 8: **Point** (`m`) sits on the trace nearest the pointer and reads
  its x and y; **Vertical** (`v`) and **Horizontal** (`h`) lines read each
  trace's y, or x, where they cross it. Each is placed where the pointer
  is, drags on the plot (a point to the trace nearest the pointer), and
  takes a typed x or y (a point its trace too): a number or a calculator
  expression (`1/64`, `2.7k/2.24M`). The numbers go small
  beside what they read, clear of one another; a marker's **Values** off
  leaves its numbers out (its `values: false`). A marker's optional
  **Label** (`label`): a vertical line's centered above the plot, which
  then leaves a row for it; a horizontal line's above it at the plot's
  right end; a point's before its numbers. The drawing's plot shows them
  as the editor does.
- A plot's texts (axis titles, marker labels) take TeX between `$` signs
  (`$2\cdot f_s$`), drawn as plot markup: letters, Greek, symbols, sub-
  and superscripts (`src/core/tex-markup.js` `plotTextMarkup`). A point names its trace by id (the plot's own traces from
  0, then those from files), followed when traces move or go; an update
  from the analysis keeps the markers.
- A renamed trace's legend entry keeps its left edge beside the plot, and
  a legend entry renamed on the drawing renames its trace.
- `annotation dataplot FILE` places a plot from the CLI, which reads the
  file and sends it with the command (`--x A,B` its x columns, `--into
  PLOT` adds it to a plot, `--hz` and `--ratio` for a response's units);
  `annotation plotaxis`, `plotview`, and `plottrace` (N the trace id from
  1, the analysis's traces first; `--color` a palette name, `--hide` and
  `--show`, `--position M` a place in the list) edit it.
- Each axis of any plot but a root locus is linear or log. A data plot's
  scales are with its axis names; an analysis plot keeps `xScale` and
  `yScale` only where they are not the usual ones (a response's x is log,
  the others linear), for the plot and for each pane (`paneScales`,
  `ownScales`, `src/core/plot-panes.js`; a pane without one has the
  plot's). `plot-spec.js` `onScales` puts a kind's usual spec on them. An
  update keeps them, but a spectrum's x scale is the one it was run for.
  `setPlotAxis`, Plot settings, the ring's Log axis, and `plotaxis` set
  them.
- Annotating and Update plots never touch a data plot of a file. A sweep
  plot (`plot.sweep`) is drawn again by its sweep, and its Plot settings
  show the sweep's editor over the plot editor
  ([`signal-flow-analysis.md`](signal-flow-analysis.md)).


## Subplots

Any plot that takes traces from files (a data plot, or a response, step,
waveform, swing, or root-locus plot) splits into subplots: panes in a grid
inside its one box, each trace in one pane (`src/core/plot-panes.js`;
tests `test/plot-panes.test.js`, `test/browser/plot-panes.test.js`).

- One pane is the plot as it always was. More keep `plot.panes`, in
  reading order: the first is the plot's own axes (`x`, `y`, `view`) and
  holds every trace no other pane names; each other pane names its traces
  by id (the plot's own traces from 0, then those from files: point
  markers' ids), and on a data plot keeps its own axes and zoom.
  `plot.share` (`{ x?, y? }`) shares an axis: the first pane's, fitted to
  every pane's data together, numbered and titled only on the outside --
  x under each column's lowest pane, y left of each row's first. A shared
  x names its marked lines in each column's highest pane.
- Panes without traces go, empty rows and columns close up, and the panes
  are put in reading order on every edit (`compactLayout`); a marker in a
  pane (`cursor.pane`) follows it. A vertical marker on a shared x crosses
  every pane, named over the highest and reading its x under the lowest.
- **Plot settings** shows one interactive plot per pane
  (`web/plot-pane-grid.js`), shared axes panning and zooming together.
  Each trace row has a handle (⠿): dragged to an edge of a pane, a new
  pane on that side (the cell there if empty, else a new row or column);
  to its middle, into that pane (`placeTrace`). A data plot's new pane
  takes the target's axes, its y named after the trace. A trace clicked
  in the list is picked (its row and its pane marked); Alt+arrows move it
  into the pane on that side, or a new pane there when there is none. The
  rows drawn anew keep the focus on the same control of the same trace,
  so the keys go on moving it; the pick lasts until a click away from the
  list and the plot, or Escape (a second Escape closes the window). Each
  row and each pane shows its pane's number. A pane's number dragged
  onto another pane swaps the two (`swapPanes`), each with its traces,
  axes, and zoom; Alt+Shift+arrows swap the picked trace's pane with the
  one on that side (`paneBeside`). The axis fields are drawn again
  whenever the panes change in number, and edit the pane the draft has
  then (each draw makes the panes anew). **Share x** and
  **Share y** show with two panes or more; a data plot's axis fields
  become a row per subplot. Apply writes the layout (`setPlotLayout`), one
  undo step with the rest.
- A pane fits its y axis to its curves; one holding only a spectrum
  (a background trace) fits it to that.
- On the drawing (`plotFigure`) the panes split the box: a shared axis's
  inner panes keep a gap of 0.9 em, the others the numbers' and title's
  room, 4.9 em left of a pane, more where its column's y numbers are
  wider (-40000; `numberWidthEm` estimates them, the layout run again
  with that room). A linear axis is numbered three times at least. Its
  numbers that would need powers of ten (under 0.001, from 100000) take
  an SI prefix, a to E, as Plotly numbers them (`siTicks`, plot-scale.js:
  one prefix for the axis, the largest tick's thousands: -30µ ... 20µ,
  0.5m), on the drawing and in the windows alike. A log axis numbers each decade as a power of ten, 1 and 10 too
  (`10^{0}`, `10^{1}`). The text size follows one row's height. A new plot's box grows
  half a plot taller for each row past the first (`plotBoxSize`). The
  legend stays one column beside the box; with rows of panes each row's
  entries (a note with the first trace's) start level with that row's
  top, as far below the first row's as the rows are apart
  (`plotLegendStack`, `stackPlotLegend`, data-plot.js; `paneRowTops`,
  plot-figure.js). A row's list that reaches past the next row's top
  pushes the next list down under it. The legend's order is kept. It is
  stacked so again when the panes change (by command, or the settings'
  Apply), when the box is resized, once the browser has measured it, and
  in a report.
- A legend's column is lined up again once the browser has measured its
  text (`alignLabelColumn`, `src/web/main.js`); until then it keeps its
  place against its plot, so a plot moved first (Arrange) takes it along.
- A Bode plot (the small-signal and switched-capacitor graphs' Annotate
  with phase, `analyze bode --annotate`) is the magnitude over the phase,
  x shared (`magnitudeOverPhase`): each phase is a trace with `phaseOf`,
  its trace's, which names it in the legend, gives its color and dash, and
  hides it with it. A phase pane has the phase's axis and takes no
  magnitude dropped into it. Update plot keeps the panes while the plot
  has as many traces.
- `annotation plotpane PLOT N into|above|below|left|right [M]` moves a
  trace, `annotation plotswap PLOT A B` swaps two panes, `annotation
  plotshare PLOT x|y|xy|none` shares axes, and
  `plotaxis`/`plotview` take `--pane M`.

## Expression traces

A trace can be drawn from an expression in x (or t), to illustrate a
signal rather than plot one measured (`src/core/expression-trace.js`;
tests `test/expression-trace.test.js`, `test/browser/plot-panes.test.js`).

- The expression is the calculator's arithmetic (`calculator.js`
  `compileExpression`) with its waveforms `square`, `tri`, `saw` (period
  2π, as `sin`), `step`, and `ramp`, evaluated from `from` to `to` at
  `points` (400) even steps, or with `every` only at from, from + every,
  ... (a sampled signal). The trace keeps `expr: { text, from, to,
  points, every? }` beside its points, so its settings can draw it again.
- Any file's or expression's trace is drawn as `draw`: a line (left out),
  `stairs` (held until the next point), or `stems` (a line from zero, or a
  log axis's bottom, and a dot). In black a stem stays solid and its
  legend sample has a dot; stairs take the trace's dash.
- **More → Waveform plot** places a data plot of ``sin(2pi x)`` from 0 to
  2 and opens its settings. **Add expression** there adds a trace after
  the others; an expression's row has its fields under it (y =, x from,
  to, every), each change drawing it again or saying why not, and every
  row has a **Draw as** choice. Learn's waveform guide walks through a
  sampled and held sinusoid; `test/expression-trace.test.js` draws each of
  its expressions.
- `annotation plotexpr EXPR [--range FROM TO] [--points N] [--every TS]
  [--draw line|stairs|stems] [--label TEXT] [--at X Y | --into PLOT]`
  plots one (into a plot, over its x by default; sampled, as stems unless
  `--draw` says); `annotation plottrace PLOT N --draw ...` sets how a trace
  is drawn.

## Exporting a plot's data

**Export data…** (any plot's right-click menu, `src/web/plot-export-ui.js`)
saves the numbers a plot keeps as CSV (`src/core/plot-export.js`; tests
`test/plot-export.test.js`, `test/browser/plot-export.test.js`): an
analysis plot's samples as rounded when annotated, a data plot's points as
kept. The traces to include, the separator (comma, semicolon, tab),
and the decimal sign are chosen over a preview; a decimal comma takes a
semicolon. Traces on the same x values share one x column; otherwise each
brings its own; traces added from files come after the plot's own. Save
asks where or downloads; Copy puts the text on the
clipboard. `annotation plotcsv PLOT` gives the same text.
