# Editor contracts

How the browser editor, its persistence, and its entry points behave:
the command language, documents and sync, the key vocabulary, the windows,
and what of them is saved with a design.

A command that fails changes nothing.
`runCommand(circuit, line, io)` in `src/core/commands.js` is the single command
language used by the prompt, `window.__run`, the CLI, and
`POST /api/circuits/<name>/cmd`. Add commands to both `dispatch()` and
`commandHelp()` and test success plus an error case.

The server serializes load/run/save per document and writes atomically. The
browser synchronizes the active document by revision/ETag and pauses polling
while hidden. Save invalidates stale sync responses. A window saves over the
version it is based on: every write of the open file sends that revision
(`baseRevision`), and the server (or the browser-only adapter) refuses one
over a file changed since with code `changed`. Save then asks before
overwriting; the window-state writes skip, also when the file is gone
(`existing`), so they never bring a deleted design back. The draft keeps the revision too,
so a file changed while the window was closed is found after a reload. A
write of the window's own (a tag, a checkpoint, a rename) moves the base on
only from that same version (`followOwnWrite`). The live sync leaves a newer file alone while the window has unsaved
changes, and keeps its base revision, so that Save asks; it offers each
newer version once (`offerDiskVersion`): Reload from disk, Overwrite the
file, or Decide later. A newer revision whose drawing is the window's base
(its own window-state write) is taken quietly. `src/server/documents.js`
and `src/web/persistence.js` are the persistence boundary; `data/` is not a
fixture directory. Each browser window keeps its own local draft
(`src/web/window-session.js`). A closed window's draft is dropped once a
new window starts, unless it holds unsaved changes; a new window adopts those
before a newer draft without any. An open window holds a browser lock, so a
window that a phone ended without `pagehide` counts as closed at once
(`adoptEnded`). A draft holds each picture one time (`packDraft`); a full
storage gives up the save history's packed drawing, then closed windows'
drafts, and a failed draft write is reported once. When the CLI switches the active document, only
the most recently focused window follows, and none does while another window
already shows it. A window with unsaved changes never follows: it says so in
the log.

A new design is named before its first save: its name field has focus, and
Enter there saves it. Ctrl+S with no name asks for one at the field (a ring
and a hint), except in browser-only mode with no writable folder, where the
save picker asks instead (suggesting `untitled.json`). Browser-only, the
first save to a file of its own (not into a folder) adds a one-time tip to
open a folder for the designs.

Touch on an element goes through `touchSurface` (`src/web/touch-surface.js`):
the drawing and the Atlas's desk each give it a host. A tablet can lose the
`pointerup` of a finger, else each later touch is a pinch: `watchFingers`
(`src/web/finger-watch.js`) links each pointer to its touch by where it landed,
in each order of the two events, and lets go of a pointer whose touch is gone.
It reads the page's touches at each touch event, on a control too: a touch
event with no touch on the glass lets go of each finger, so a lost finger
never keeps the toolbars dim (`onFingersChange`). With touch the toolbars dim
only when a finger is down. Safari does not always send `dblclick`, so
`installDoubleTaps` sends it for the lists and the windows; never rely on the
browser's after touch. A tablet shows its keyboard only for a field that gets
the focus inside the tap: no `setTimeout`, frame, or await between the tap and
`focus()` (a menu item that opens a field returns `afterMenu(...)`). A rename
from the menu uses the row of the side panel, or a `promptBox` by the menu when
the panel is hidden. A field that the editor places stays in `visibleSpan()` (`src/web/screen-keyboard.js`). The text in an inline edit on the drawing stays there too: the view
pans to put it above the keyboard (`revealInlineEdit`, `src/web/label-editor.js`).
A hover look is for a mouse only: each `:hover` rule in style.css starts at
`:where(:root:not([data-touch]))` (`test/style-tokens.test.js`), and a list
lights the entry that Enter picks only after a key (`data-keys`). A hold on
a button shows its title, or a swatch's name (`src/web/touch-tips.js`).
As an app, the toolbar and the status bar hold the screen's safe areas
(`--safe-top`, `--safe-bottom`), and `.screen-top-band` keeps iPadOS from a
blur over the toolbar. In the app a dialog has no `::backdrop`, because WebKit
takes it in place of the band; the dialog's shadow dims the page. An app has no page zoom, and the page goes back to its
place when no text field has the focus.

A browser with no folder picker (Safari on an iPad, Firefox) gets a folder
that the browser keeps for the site: `src/web/app-folder.js`, a directory
handle over IndexedDB, so the workspace, Save, rename, delete, and the Atlas
need no case of their own. `workspace().folder.inBrowser` marks it. There,
opened and dropped files are copied in, Save as asks only for a name, and
More has Copy to Files and Back up all designs (`shareCopies`, through the
share sheet on a touch device, else downloads: `src/web/share-files.js`). On
a web host the browser-only build is also an installable app
(`src/web/web-app.js`): a manifest, icons, and `service-worker.js`, which the
build completes with the file list of one version. The page comes from the
store immediately; the browser looks for a new `service-worker.js` at each
start, the new version goes into a store of its own (a file with an unchanged
address is copied, not downloaded), and a card offers it (`followUpdates`).
Each asset's address has a hash of its contents, so the files are of one
version. The fonts are data URLs in `fonts.js`, a script of its own that
changes only with them; the build strips comments and indentation from the
program (`scripts/strip_source.mjs`). A page opened from a file gets no
worker, but the same files.

No design saves itself, on a phone too: only Save writes the drawing, so a
different design asks to save or discard the edits. The draft keeps them, and
it is written at once when the page is hidden, because a phone can end a
hidden app.

Core keyboard vocabulary. The editor keys -- the keymap's first section,
'anywhere in the editor' (`EDITOR_KEYS`, `src/web/toolbar.js`): the window,
panel, and view toggles, `#`, `?`, `Shift+Backspace` -- answer wherever the
keyboard is (the drawing, a window, a panel, a toolbar button), taken in
the capture phase by main.js `EDITOR_KEY_ACTIONS`; not in a text field, the
insert search, a modal dialog, presenting, or the Atlas. A key there with
no action fails at load. Tool and edit keys stay with the drawing. A
window made for typing (the calculator, empty notes) holds the keyboard
itself, so the next editor key answers, and passes a typed character to
its field (`floatingWindow`'s `typeInto`).


| Context | Keys |
| --- | --- |
| normal | `i` insert, `w` wire, `l` net labels, `p` ports (the names typed first, then a click for each; `p` while placing steps input, output, inout; `src/web/port-tool.js`), `m` move, `Shift+M` detached move, `c` copy (with a selection, the first click is the anchor it moves or copies from, on paper or on another object, never a pick; with none, a click picks what it lands on; a selection of wires alone moves from a click on one of them), `Shift+A` align to (selection outline edge/point, then another object's), `r` rotate, `Shift+R`/`Ctrl+R` mirrors, `x` check, `u`/`Shift+U` undo/redo |
| view | `f` fit (as large as the drawing can be with its ink clear of the tool rail and open windows -- the rail may float over an empty corner, `Circuit#inkRects` -- and at that size as near the pane's middle as it can be; with no window open, on the pane's middle line, under the rail only where its ink clears it there; with a window open, under the rail for a wide drawing, beside the window; `src/web/fit-area.js`), `Shift+F` zoom to the selection (its ink, fitted as `f` fits the drawing; `f` when nothing is selected), `#` grid, `Shift+C` crosshair, `Shift+G` guides, `Shift+D` theme, `Shift+P` side panel, `Shift+S` analysis window, `Shift+V` reference windows (another design beside this one, `src/web/reference-window.js`), `Shift+E` calculator (`src/core/calculator.js`, `src/web/calculator-window.js`), `Shift+N` notes (Markdown about the design, with mentions of its parts and nets: [`docs/notes-and-history.md`](notes-and-history.md)), `Shift+Z` sizing (below), `Shift+Y` history (save points, below), `Shift+W` plots (a signal-flow diagram's responses, locus, swing, loop gain, and nets in time, `src/web/plots-window.js`), `Shift+Backspace` Atlas view ([`docs/atlas.md`](atlas.md)), `?` Learn (keys, guides, tutorials, symbols, math -- the TeX the labels take, from `tex-markup.js`'s tables, each drawn --, tips; `src/web/help.js`; the guides -- short numbered how-tos for the common tasks and the tool windows, with tables of what they read (the notes' syntax, the calculator's), found by Learn's search too -- are `src/web/guides.js`, each floating window's ? opening its own (`floatingWindow`'s `help`; the analysis window's follows its mode, the export dialog's what it exports), and `test/guides.test.js` holds them to the program: their controls in the editor's source, their keys in the keymap, their syntax rendered or calculated; the tutorials -- a 5T OTA drawn from scratch, a switched-cap integrator's clock, beats and H(z), a delta-sigma modulator's signal flow -- are `src/web/tutorial.js`, each step checked from the drawing or what the windows show (a `shown` step stays done after the window changes), with `text` for keys and a mouse and `touch` for a finger; in the touch layout the card is at the top, folds, and a fit keeps clear of it and keeps the marked spots in view; `tutorial sc` / `tutorial sdm` on the command line; the report example below them opens, unsaved, a design whose notes make a report with another as a section, `src/web/examples/report-example.js`), `:` command line (log drawer), which also searches and runs every editor action by description (`src/web/command-line.js`) |
| editing | `dd`/Delete delete, `Ctrl/Cmd+C`/`Ctrl/Cmd+V` copy/paste, `Ctrl/Cmd+Shift+V` paste one copied object's style (color, line style, width, arrowheads, and a text label's bold, italic, monospace, and alignment) onto the selection; the context menu's Paste style pastes all of it or one part (`pasteStyleChoices`, `src/web/style-controls.js`), `Ctrl/Cmd+S` save, `Ctrl/Cmd+O` open, `/` or `Ctrl/Cmd+F` find (in the Atlas: search every design; `Ctrl/Cmd+F` with the keyboard in a window or dialog that has a search of its own -- the notes' find bar, Learn's search, the sizing window's filter -- searches there, and in any other floating window the drawing's Find; `src/web/find-scope.js` `addFindScope`) / `Ctrl/Cmd+H` replace in label text (`src/core/label-search.js`), `9` net highlight tool, `8` remove all highlights, `Space` tap labeled wire stubs on the selected parts' unconnected terminals (`src/core/stubs.js`; a stub that would short is skipped), `q` one value for the selected parts and labels, else the one pointed at (`src/web/value-edit.js`: a part's value or size, a port's, rail's, or switch's name or phase, a label's text; a net label names its net and a name label renames its part; all take it as one undo step, none when one refuses it; a name that joins nets asks first, naming what it shorts; two parts never share a name), `z` swap the selected or pointed-at parts' type in place (`src/core/swap.js`), `-` with the cursor on a sum's or multiplier's wired input flips its sign, `g`/`v` over an unconnected pin wire a ground/supply to it (`src/core/pin-rails.js`), `Shift+Q` arrange the selected parts like another drawing of them ([`docs/arrange.md`](arrange.md)), `k` hold a symmetry axis (below), `Shift+T` tidy the selection, `t`/`=`/`F2` edit the selected or pointed-at text (several selected switches or rails take one phase or rail name, `src/core/shared-labels.js`) |
| beats | `Shift+B` beats window, `Shift+K` timing diagram editor, `+` add a beat, `Alt+→`/`Alt+←` (or PageDown/PageUp) step, `h` hide / `Shift+H` dim the selection from this beat on, `s` flip switches, `Shift+F5` present |
| wire/insert | Enter commits, Escape cancels; `F3` toggles new-wire routing mode; `/` flips the draft corner; hold `Alt` for symmetric placement/copy or cursor snapping to the nearest terminal or free wire end while wiring; an `Alt`-drag in the Wire tool with no draft is a stroke that wires the pins it passes, routed on release as one undo entry; letting go of `Alt` mid-stroke lifts the pen, and going back over the last pin or `Backspace` lets it go (rules in [`wiring-architecture.md`](wiring-architecture.md#stroke-wiring)); a click on a free wire end (`Circuit#openWireEnds`) finishes a draft there like a terminal; a placed, moved, or copied part's pin that will join a pin, a free wire end, or (unconnected) a wire's middle on commit is ringed first (`pinJoinPoints`) |
| pointer | drag from a multi-terminal pin wires (drop in space opens the ring for a wire's end); a drag from a free wire end (`Circuit#openWireEnds`) draws on from it, any way (drop on a pin, a wire, or another free end joins it; in space the wire ends there), or back along its wire shortens it (`Circuit#trimWireEnd`); a selected wire's free end moves the wire instead; Ctrl/Cmd-drag copies a part, label, or annotation, or branches a wire; right-hold for the radial menu of what is under it (see Radial menu), while a right-drag before the hold zooms to a box; Shift-drag in Delete is a knife that deletes every wire, part, and annotation it cuts; Space-drag pans; double-click paper inserts |

The side panel docks beside the drawing, toggled by the toolbar's panel
button between the window group and Settings (a folded toolbar keeps it)
or Shift+P; the beats, timing diagram,
analysis, and reference windows are floating windows over it
(`src/web/floating-window.js`): one title bar to drag, holding only its
title, a dock button, and a close × at its right (its actions are in a
footer), toggled from the toolbar's window group, the More
menu, or their keys. Docked (the button alone), a window becomes a section of the side panel that its title bar
folds and its top edge resizes; dragging the title bar out floats it
again. No window covers the tool rail itself (the paper below it is free).
A window's settings are a list, one setting a row, left-aligned: the name
in a column of `--name-w`, the field after it at one left edge, then the
unit in a slot of `--unit-w` that is there without a unit too (`controlPair`,
`dom.js`; the analysis rows, the dialogs, and the data-plot dialog set the
same columns in CSS). A field for one value (a number, a name, a choice) is
`--field-w` wide at most, a text field and a select alike; a field for an
expression or a list fills the row (`.wide-field`). A row of fields set as
a sentence (an optimizer spec) puts each part in a slot of its own, every
row the same slots, so the rows stand in columns; narrow, the slots go to
two lines at the same places. Equations and table text start at the left;
only columns of numbers are right-aligned.
While a window works, busy dots sit right after its title
(`src/web/busy-indicator.js`, a phasor that unrolls into two waves,
still with reduced motion): the Plots window's while it simulates (the
spectrum, in a worker thread, `worker-thread.js`; the swing; the time view), the analysis window's while it
derives (shown at least 250 ms, `analysis-busy.js`), and the optimizer's
run window's while it runs.
A field that takes several names (AC grounds, triode devices, the
synthesis inputs and outputs) takes them separated by spaces, commas, or
both, and shows them separated by spaces (`nameList`, `src/core/bus.js`).
Each window has a default place (its `place` option, `PLACE` in
`floating-window.js`): beats bottom center, the optimizer's run top center,
history and reference windows top left (each further reference window a
step lower and to the right), the calculator bottom left, the rest top
right, at the same margin from the right edge as from the top. A window not yet placed by hand opens clear of the windows already
open (`clearOfOthers`): beside the one its place would cover (the plots
beside the analysis), else a step down and left. A window docks only
by its dock button, never on its own. A resizable window resizes from each
edge (that size alone) and each corner. A window stays where it
is dragged (per window, in this browser); double-clicking its title bar
puts it back in its default place, keeping its size. The window with the
keyboard focus in it has an accent border and ring and its title at full
strength; the other windows' titles are dim. While a part, label, or wire is
moved, or a wire is drawn, the toolbar, tool rail, and floating windows dim
until it is let go (`src/web/chrome-quiet.js`), and so does a pan, from its
press to its release; a zoom box and a selection box leave them. Pressing
a window gives it the focus (the control pressed, else the window itself),
and keys go to it rather than the drawing until the drawing is pressed;
Escape with the focus anywhere in a window closes it unless in a field
being typed in or taken by what has the focus (a pick let go, the notes'
find bar closed: `defaultPrevented`); so does the window's own key
(`toggleKey`: Shift+S, Shift+N, ...) pressed in it, unless in a field being
typed in. A window opened by its key or button takes the keyboard (the
window itself: `takeKeyboard`); windows a design
reopens leave it with the drawing. In the sizing grid, Escape first lets a
range go to its one cell.
A reference window's × (or Escape) hides the last one shown, keeping its
design for Shift+V, and closes any other; with the keyboard in it, `f`
fits it, Ctrl+C copies its picture, and Shift+V hides the windows. Its
Clear, as the calculator's, empties it to pick a design or paste a picture.
A part picked in the ring or with the port tool (`beginPlacing`) did not open
the insert menu, so Escape there ends insert mode; one picked in the menu goes
back to the menu.

Escape on the drawing lets go of one thing a press: a tool's draft or a
pending key, then the selection, then the beat strip (showing the whole
drawing). It closes no other window. Inside a window,
Escape is the window's own first (a field being typed, a pick). A value
typed into a window's field (an analysis value, a calculator's number)
applies on Enter or when the focus leaves the field changed, never while it
is typed (`onFieldCommit`, `dom.js`); Enter there applies the field only.

A selected straight two-point arrow or line has a square bend handle at
its middle (hollow; solid once bent). Dragging it bends the shape through
that grid point as one quadratic bow (`LabelInstance#bendTo`,
`bentArrowheads` in `line-style.js`): saved as three points and `bent`,
drawn smooth, its heads along the curve; dropped on the straight line
between its ends, it is straight again. One undo step per drag. A bent
shape's ends still drag; a press on its bow moves it whole.

A placed part or a clicked copy is refused where its body is on another part
(`refuseStacked`, `Circuit#partUnder`, the Design Check's rule: bodies that
only touch are apart). A move and a dragged copy land where they are let go.

A field that offers or lists names of the drawing shows them with their
subscripts: `nameSelect` with `nameOption`s for a select, `nameInput` for a
text field (`src/web/name-field.js`). The native field stays the one with the
value, the events, and the focus. Never put a name in a plain `<option>`.

Every placing tool stays armed until Esc: insert, wire, move, copy,
delete, net labels and ports (asking for the next names once the typed
ones are placed), free text (asking for the next text), equations,
arrows, boxes, and lines. A press that closes the editor of the text just
placed only closes it. A press away from a tool's name or text field
closes the field as Enter on an empty one does (name or type after
placing); Esc there leaves the tool.

View toggles are handled before mode-specific keys, except printable insert
query text before a ghost exists. Any tool can be picked straight from another
(key or toolbar), dropping the old tool's uncommitted work as Escape would;
re-picking Wire keeps a half-drawn wire, and in Wire mode a letter naming a
terminal of the part being pointed at still picks that terminal.
`Ctrl+Shift+R` is intentionally unbound.
Selection is role-aware across components, labels, nets, annotations, and wire
runs; clicking a selected object again selects the next object stacked at that
point (`nextStackedSelection`), and a press there drags the selected one.
What lies under the pointer has one order, `targetsAt` (main.js): an
annotation's points, legs, caption, and outline; a text label on its text;
a pin; the wires; a label beside a wire; a part's body. A click, a
double-click, the context menu, the radial menu, the hover, and the stacked
click all read it; a new pointer action reads it too. The Move tool keeps
its own source rule (`selectedSetMoveSource`).
A ghost near an edge of the canvas (a part to place, a move, a copy, a
label, a wire on its way: `ghostFollowsPointer`, main.js) moves the view
slowly (`src/web/edge-pan.js`): faster nearer to the edge, eased in, and only
for a set distance with no move of the pointer. The edges are those of the
canvas without the tool rail and the bars (`clearCanvasArea`), and each step
gives the pointer's last event to `canvasMouseMove` again, so the ghost
stays under it. A pan, a box, a ring, and the sketch never do it.
A right press is a tap (the context menu on release), a hold (the radial
menu), or a drag (a zoom box). The browser's `contextmenu` event of a right
press never acts: `src/web/right-press.js` stops it, whether it comes before
the release (Linux) or after it (Windows). A `contextmenu` event with no
right press (the menu key, Shift+F10) opens the menu.
One button has the canvas at a time: a press of a second one does nothing
until its release, but the middle button pans.
**A ghost in hand** (a Move or a Copy) is no edit until the click that puts it
down. An undo, a redo, a save, the opening of another design, a command, or an
edit key puts it back first (`putBackGhost`, main.js), and the draft is written
without it (`committedCircuit`); Delete removes a copy in hand alone. A turn, a
mirror, and an arrow key change the ghost. A right press only draws a zoom
box, and the ghost stays. Escape in a drag puts back its start. What reads a
snapshot of the open document again uses `reloadedCircuit`: undo's data has
no save history, windows' state, or sketch.
**Radial menu.** Only the canvas and the Atlas desk open it, never a window
or a menu. The engine (`src/web/radial-menu.js`) knows no contents: the
canvas's are in `src/web/radial-rings.js`, the parts it adds in
`src/web/radial-palettes.js` (a test holds that each symbol is reachable),
the Atlas's in `atlas.js`; the geometry is in `gestures.js`. Rules:
- An item has one place. Copy, Delete, and Move are sectors 3, 4, and 5 of
  each ring of a part or a label, and More is sector 5 of each palette. An
  item that cannot act is dimmed, not left out.
- Pointing only lights. An item runs one time, on release; the center
  cancels. Children open when the pointer goes out past the tile, rests on
  it (380 ms), or lets go on a parent with no action (the ring then stays
  for clicks). The first child is in its parent's direction, so a flick that
  goes too far does what the parent stands for. One stroke opens one ring:
  a ring of children opens its own only after the pointer turns more than
  45°, or stops and moves again (`strokeEnded`). A rest in the center
  (550 ms) goes back one ring, which then shows around the pointer; the next
  one back needs a move out to its tiles first (`goBack`). More than ten items page.
- The whole ring stays in the window. The ring moves from the edge, but a
  flick is still measured from the press (`radialPick`).
- What is on the paper picks the palette: `drawingDomain`.
- A press on an object selects it as the context menu does, so a part or a
  label in a selection acts for all of it.
- A key that the ring does not take closes the ring and then does its work.
  An undo or a new document closes it too.
- A wire dropped in space keeps its ring open for a click; a typed letter
  opens the search, and a dismissal ends the wire. The part and its wire
  are one undo entry (`placeAtWireEnd`).
- With a part to place in hand, a right-hold's ring is the ghost's, which
  stays where it is until the ring closes.

Fingers and pens go through one recognizer (`src/web/touch-input.js`, with
no page of its own; its host is in main.js): a press waits until it is a
tap, a double tap (within 350 ms), a hold (450 ms), a drag, or two fingers,
and only then reaches `canvasMouseDown`, so a pinch never leaves an edit
behind. Two fingers move and zoom the view (`pinchedView`)
and cancel a drag in progress, except beside a ghost that one finger holds
(insert, copy, move, or a part's own drag: `turnableGhost`). A finger that
drags such a ghost aims `GHOST_LIFT_PX` above itself (`liftedPress`), so the
ghost shows above the finger and lands there; a pen aims at its tip. The
ghost stays with the first finger, and the second one, by what it does first,
twists (90 degrees a step), zooms, or taps (a flip: beside the first finger
left to right, above or below it top to bottom). A finger's drag on paper pans,
and so does its drag on a part, a label, or an annotation that is not
selected (`mustSelectBeforeDrag`): a tap selects first. On a selected object,
a wire, or a pin that starts a wire, it edits as the mouse's; a pen's drag
edits on any object and boxes on paper. A tool that
places (a ghost, a wire's next point, a label) aims while the finger is down
and acts where it lifts; with the Wire tool a drag draws from its press. A
double tap on a part or a text edits its text as a double-click does
(`editTextOf`, in the tap so the keyboard opens); on a sum or a multiply
junction, which shows no text, and on a different object it opens the context menu, and on paper the insert menu. The touch bar's More
opens the selection's menu. A hold
opens the radial menu, which stays open when it is let go in the center
(`keepRadialMenu`); with a ghost in hand it aims. A drag that follows a tap at the same place boxes where
the drag alone pans. While a finger stays on an object, each tap of a second
finger is a Shift-click there (`host.holds`, `host.pick`); if either finger
moves first, the two are a pinch. Two fingers that land together (within
`TOGETHER_MS`) and lift unmoved within `FINGERS_TAP_MS` undo, and three
redo (`host.fingersTap`); the view waits for `PINCH_SLOP`, so a tap does not
nudge it. The input is told by each event's `pointerType`, never
by the device. The touch bar (`src/web/touch-bar.js`) shows after touch or
pen input and goes after a mouse press; its buttons press the keys (Delete,
More, and Finish act directly: Finish ends a draft at its last tapped point,
because a finger has no cursor), and Select more stands for a held Shift. In that state
(`usingTouch`) hints, messages, and placeholders go through
`src/web/touch-text.js`, which turns clicks into taps and drops the parts
that name a key, so a new hint is written one time, for the mouse; the
key strip stays away. A tip with `touch` (`src/web/tips.js`) is for a finger
only, and the others are for the mouse only; the card lets a press through to
the drawing. x₂ and x² (`src/web/markup-bar.js`) show beside a
focused text field of `MARKUP_FIELDS` and press Ctrl+, and Ctrl+. in it. Its state also sets `data-touch` on the
page (after the press ends, so a tap acts where it landed), and the end of
`style.css` sizes the controls from it: `--touch-h`, `--touch-h-sm` in dense
rows, fields of 16 px, and submenus that open in place under their row. A
hold on a button shows its title (`touch-tips.js`); on an element with
`data-hold-menu` it sends the `contextmenu` event, which Safari on iOS never
does, so a new right-click menu outside the drawing sets that attribute. An
action that has a key also has a control in its window or on the touch bar.
During a wire the bar has `/` and Backspace. Select more counts in the lists
and the sizes table too. Plots and reference
windows take two fingers, a tap, and a double tap through `installPinch`
(`pinch-surface.js`), which stops their own drag. The toolbar's Undo and Redo always
show, dim when there is nothing to take back.
Shift/Ctrl/Cmd+click toggles one object in the selection; a part toggled out
takes its own labels, and a wire segment toggled out leaves its net no longer
selected whole. A box replaces the selection, Shift+box adds to it, and
Ctrl/Cmd+box takes out what it holds.
Component/managed-wire transactions are one undo entry.

A window has one part that scrolls up and down (`SCROLLERS`,
`src/web/scroll-edges.js`); what is inside it scrolls sideways at most
(`overflow: auto hidden`), so a finger never lands in a second scroller. The
scroller fades at its bottom edge when there is more below
(`data-more-below`): iOS shows no scroll bar at rest. In one that scrolls
(`data-scrolls`), a finger's vertical drag on a plot scrolls the window.

A window keeps its place when an edit rebuilds a part of it
(`scroll-edges.js`); code that scrolls a window up calls `scrolled()` after
it. An edit applies when a press takes the focus from its field, so a
rebuild of controls waits for the end of the press (`afterPress`,
`src/web/press.js`): else the pressed control is gone before its click. A
settings change does not refill an analysis form (`modeDerive`).

The touch layout (`src/web/compact-layout.js`) is the one layout of a phone
and a tablet: `COMPACT_QUERY` (a main pointer that is a finger,
`TOUCH_DEVICE_QUERY`; or a window at most 600 px wide, or at most 500 px
high and 1000 px wide) sets `data-layout="compact"` on the root, and the
side panel's sheet uses the same query. A computer with a touch screen has
a mouse as its main pointer: it keeps the wide layout, and its touch bar
shows after a touch. On a tablet stood up (at least 700 px wide) the cards
and the dock keep a phone's width (600 px, 480 px) in the middle. The rules sit in one block at
the end of `style.css`, keyed on `:root[data-layout]`. The tool rail is a
dock at the bottom (Select, Insert, Wire, Annotations, Tools); a control
without a slot moves by `COMPACT_PLACES` into the Tools strip, the Label
strip, or the top bar, keeps its listeners, and goes back to its own place
when the window grows. The touch bar is the selection bar above the dock: it
shows only its enabled actions and hides when it has none (`data-idle`); its
More opens the selection's context menu. The top bar keeps the design's
name, Undo, Redo, Save (its orange dot is the unsaved state), and More; More's `compact-only` proxies stand for
the hidden buttons, and each toolbar menu opens as a floating card that a
toggle also closes. The dock floats as a glass capsule clear of the screen's edges, low over the home indicator, and `--compact-dock` holds the room from its top edge to the pane's bottom (`--compact-rail`, on its side, from the pane's left edge to its right edge). `--compact-top` and `--compact-dock` hold the bars'
heights for what sits next to them. Each dock tool shows its name
(`data-dock-label`). More folds its long part into groups (`data-menu-group`,
`openMenuGroup`), and the menu of an object leaves out what the selection bar
has (`shortMenu`, `context-menu.js`). The insert menu is a grid with a row of
categories, and its recent parts stay on the device (`RECENT_KEY`). Help opens
on the `touch` guide after touch input.

In that layout a floating window is a sheet above the dock
(`floating-window.js`): a floating card, at one of `SHEET_DETENTS`
(its title bar, half of the pane, or all of it), kept per window with its
place. A window whose content needs more than half of a small pane gives
its half sheet a least height (`sheetMin`, the run window). A drag on the title bar sets the height and lets go at the nearest
detent; a tap folds it to the title bar or opens it. One sheet shows, the
last one raised (`syncSheets`), and `--compact-sheet` holds its height and
`--float-gap` so the selection bar stays above it. With two or more open, a row of tabs
(`#sheet-tabs`) above the sheet brings each to the front, a command that
shows an open window does too (`bringToFront`). A window's button or key
brings it from behind first (`broughtFromBehind`) and closes it only from the
front, and
`--sheet-tabs-room` keeps a full sheet under them. A docked window is a sheet there and docks
again in a wider window. The title bar cancels its `touchstart`: a fling
from it would eat the next tap. A drag that starts on a button of the title
bar (a picker's title) sets the height too, and its click is swallowed.

Each surface over the drawing in that layout floats in one way: the windows,
the side panel, the toolbar and context menus, the parts list, and the log
are glass cards inset by `--float-inset`, `--float-gap` above the dock or
the keyboard (`--float-bottom`), with `--radius-surface` corners (in this layout
`--radius-float`, which follows the dock capsule). On its side they keep
`--float-gap` from the screen's edges. The side panel is a card that a press
on the drawing closes. The log sits in the status line; while it is open the
status line drops its pill, as the pill's glass would hold the log inside
it. `screen-keyboard.js` keeps the height that the keyboard covers in
`--keyboard-h`, and each card sits above it. On a wide screen each floating
surface, window, dialog, menu, and bar alike, has `--radius-surface`
(`--radius-lg`) corners.

A compact window wider than high sets `data-orientation="landscape"`. The
dock is then a rail at the left edge (`--compact-rail` holds its width, and
`--compact-dock` is 0), and the front window and the side panel are panels
at the right edge (`--compact-side` holds the panel's width). A panel has no
height drag; a tap on its title bar still folds it. The selection bar is
centered between the rail and the panel. In the Atlas, the top bar shows
icons only, and the search field takes its own row upright or shares the
row on its side. The drawing and the top bar go to the edges of the screen;
what floats keeps clear of the camera (`--edge-left`, `--edge-right`). An
iPhone reports equal safe areas at both sides; `data-camera` (from the
angle of the screen) frees the side without the camera. A fit
leaves the safe areas free (`safeSides`, `canvas-view.js`). A turn of the phone
keeps the scale and the middle of the view; a fitted view fits again.
The round corners of the screen cut a line along its edges, so the sheet of
the drawing has its line only at the top, and More has no outline.

A finger that draws or drags a wire in the compact layout shows the loupe
(`src/web/loupe.js`): a circle above the finger with the drawing at twice
the size and a cross at the finger. It holds a copy of the drawing's layers,
made again after a change to them. A finger hits a pin from
`FINGER_PIN_REACH` px (`nearestTerminal`), at least half a cell and at most
one cell.

`syncThemeColor` (`src/web/web-app.js`) keeps the `theme-color` meta at the
top bar's color, so the status bar of a phone follows the light or dark
theme. The body turns off WebKit's tap highlight.

`src/web/main.js` owns the editor's state and its core interaction; feature
modules split out of it reach that state through the `editor` accessor
(`editor-state.js`) and import `main.js` only as `./main.js`, the URL the page
loads. A module's `installX()` runs its load-time wiring where `main.js` calls
it, so the call's position keeps the original load order.

What moves while the pointer does paints as little of the drawing as it
can, so it keeps up on a large or dense drawing at any display scale: a pan
slides the drawing, painted a quarter of the view beyond the pane on every
side while the pan lasts, and paints it again only when the view nears the
margin's edge or zooms (`canvas-view.js` `paintedFrame`, `slideLayers`); the
selection and zoom boxes are a layer of their own over the drawing; the
editor overlay changes only the elements that changed (`patchChildren`);
and a new wire draws itself in under a stroke of the paper pulling back,
on a layer of its own (`svg.landing-layer`, commit-flash.js), never a mask
over the drawing's wires.

A design shown in the editor (opened, from the Atlas or a file) switches on
(`src/web/power-on.js`): it is there dark from its first frame, and then a
current leaves the supplies,
inputs, and sources, follows the wires at one speed, divides at the
junctions, goes through the parts, and lights up each part and its labels
from the pin where it arrives (`power-on-path.js`, a shortest way over the
wires' ink; a crossing does not connect). It is one canvas over the
drawing, a veil of the paper that the current cuts away and its glow in the
accent, so the drawing itself never changes. A run takes 1 to 1.9 s and
goes at the first press, key, or wheel (a short fade). Reduced motion skips
it. A design never goes dark after it showed lit in the same place: from the
Atlas it loses its light on the flight up ([`atlas.md`](atlas.md)); through
a link, whose zoom goes into its lit picture, and for a file read again, the
current runs over the lit drawing with no veil.

Motion decorates a change and never holds its result back. A view move
(`f`, a zoom into a linked design's bubble) lands at once at the first
press or key (`finishViewAnimation`, canvas-view.js); a wheel stops it where
it is, to zoom on from there. Opening a linked design reads its file while
the view zooms in, and lets it in as the zoom lands. Results that rise in
(the derived equations, the optimizer's result) are all in within 250 ms.
While a pan is held, press to release, in the editor or the Atlas, the
root carries `data-view-moving` (canvas-view.js `holdViewMoving`): the
glass over the drawing drops its backdrop blur, a little more opaque
instead, since blurring what moves behind it every frame is what makes a
pan lag. The pan dims that chrome too, which hides the change, and at the
release the blur, its saturation, and its tint fade back in over the same
transition as the dimmed chrome (`--motion`; registered properties in
style.css). A wheel or a view animation leaves the blur as it is: without
the dimming, its return would show.

The status bar's zoom reads a percentage of print size: at 100% a normal
label shows at the page guide's text size (8 pt with no guide), 96 CSS
pixels to the inch (`printPxPerUnit`, `src/core/page-guide.js`). Fit
(`#btn-fit`) is a round button at the bottom right of the drawing, where the
Atlas has its own (`.corner-fit`): the selection, then all of the drawing. In
the touch layout it is above the dock or beside the panel, on the row of the
selection bar, and it rises with a sheet. A fit keeps the drawing clear of
it. A click on the zoom opens a menu: Fit (`f`), Zoom to selection (`Shift+F`), 50/100/200/400%,
and a field for a typed percentage, kept within the zoom range.

The Sketch tool (`j`, or `:sketch-tool`; `src/web/sketch-ui.js`,
`src/core/sketch.js`) draws marker strokes over the design while it is
discussed. It shows the sketch layer while armed; Esc (or `j` again, or
another tool) leaves it and hides the layer, and arming it again brings
the strokes back.

- A drag draws a stroke in the bar's color: smoothed, round-ended, see-through,
  a fixed width in world units, above everything else.
- Shift-drag, or the bar's Eraser, removes the strokes it crosses. Clear, or
  `sketch clear`, removes them all.
- Ctrl/Cmd+Z in the tool steps back through the sketch's own changes; the
  drawing's undo never touches it.
- The sketch is saved in the design file (`sketch`: strokes of color, width,
  and flat points) with the windows' state: it never makes the design unsaved.
- Nothing reads it but the renderer: no connectivity, check, analysis, or
  arrange. Export includes it when Include sketch is checked (offered when
  there is one), framing its ink with the drawing's.
- Presenting, `j` shows the sketch over the beat and a drag draws on it
  (a click then draws instead of stepping); Esc hides it, and a second Esc
  ends the talk.

Settings → Display → Accent color picks the interface's accent (selection,
the active tool, focus) from the drawing's palette, or the default teal
(`src/web/accent.js`): a browser preference like the theme, shaded for
each theme, never part of a design or its exports.

Settings → Display holds the view toggles: Grid (`#`), Placement guides
(`Shift+G`), Crosshair (`Shift+C`), Dark theme, Theme follows the system (on until a theme is
chosen here; it then follows the system's light or dark as it changes), Pictures
follow the theme (`invert-pictures`; in the dark theme, a pasted picture whose
edge is near white, or whose edge is transparent and ink dark, is shown
inverted with its hues kept, on the drawing, in the notes, and in a reference
window; the stored picture and exports are unchanged), Net beams
(`net-beams` on the command line; on by default), Wire hops (`wire-hops`;
off by default: where the wires of two nets cross, the horizontal one is drawn
with a half circle over the other, `src/core/wire-hops.js`; it shows in each
drawing of this browser, copies, exports, and the Atlas, and it changes no
wire and no saved design; `svg --hops` does it for the CLI), and Arrange suggestions (off by default;
[`docs/arrange.md`](arrange.md)). Every Settings choice is a browser
preference, kept between visits (`localStorage`). Hovering a Settings item shows
one plain sentence that says what it does (its `title`). With net
beams on, while the pointer is over a net, or a port, supply, ground, or
VCM on it, a beam arched over the top runs from the cursor (snapped to the
grid; a supply, ground, or VCM's own terminal) to each other physical net
its name virtually connects it to, landing on the terminal of a supply,
ground, or VCM there, else on that net's nearest wire (`src/core/net-beams.js`,
`src/web/net-beams.js`). A shader draws them over the drawing (`src/web/gpu.js`,
the one the Atlas's beams use), growing out from the cursor with one pulse of
light, or, without a GPU, an SVG layer. The beams show nothing during a drag or a
side-panel hover.

The symmetry axis (`k`, or `:symmetry-axis [vertical|horizontal|off]`;
`src/web/symmetry-axis.js`, `src/core/symmetry.js`) is held until released:
`k` holds a vertical line through the middle of the selected parts, else
the cursor, on a grid or half-grid line; `k` again turns it horizontal
about the same point, and once more releases it. It is drawn across the
view and named on the status bar. While it is held each recorded edit is
made on the other side too, in the same undo step (`mirrorEdit`): a part
added gets a twin (its value and size with it, named next in its series:
CS1's twin is CS2; none for a part on the axis), a part moved, turned, or
mirrored has its twin follow, a part removed takes its twin, a value or
size changed or a name label moved changes the twin's, a wire drawn is
drawn between the twins of what it joins (pins found where the mirror image
lands, so a wire to a differential op-amp's + input on a horizontal axis is
mirrored to its − input; not one across the axis, its own image), and a
wire deleted is deleted there too. A part being placed shows its twin, as
with Alt; Escape leaves the placement and insert mode as without the axis,
which stays. Twins are found by drawing, not remembered: two parts of a
type are twins where one is the other's mirror image. Net names and free
text are left to the hand. The axis is view state, never saved.

The sizing window (`Shift+Z`, `src/web/sizing-window.js`) is a grid of
every transistor's W, L, m and size-label placement and every passive's or
source's value (`tableParts`, `src/core/parts-table.js`), filled like a
spreadsheet: a range of cells (drag, Shift+click, Shift+arrows) selects its
parts on the canvas; typed text goes to every cell of the range whose column
accepts it, Delete clears, Ctrl/Cmd+C copies the range as tab-separated
text (Ctrl/Cmd+X cuts), and Ctrl/Cmd+V pastes it repeated over the range as
a spreadsheet does: one cell fills it, one row fills every row of it, a
larger block goes from its top-left cell. These keys stay the grid's: the
canvas copies and pastes no parts while it has focus. Each edit or paste is
one undo step; a cell that cannot take its text is skipped and counted. A
size made in the window draws no label (`hidden`): the parts table is where
it is read; the Label cell's menu (Hidden, Below the name, Instead of the
name), for a size or a passive's value alike, as the canvas menu's Sizing
and Value offer, changes the cell's row, or every row of the range when the range
holds it. A W or L typed without the other is held in the window (marked)
until both make a size; nothing else is kept there, so the grid redraws
from the design on every change. Annotate adds a
parts table to the drawing ([`model.md`](model.md)).

A double-click on a name renames the part as the canvas does (one undo
step; a name in use keeps the field open with the reason). A heading
sorts the rows by its column -- lengths and values by their numbers,
values one unit at a time, empty cells last -- a second click the other
way, a third back to the table's order; **By type** groups the rows under
their part type (`sortPartRows`, `groupPartRows`). Both are saved with the
design (`Circuit#windows.sizing`). The order is taken when it is chosen and
kept while cells are edited; parts added, removed, renamed, or filtered
take it again. Each column is as wide as it was made: dragging a heading's
right edge resizes that column alone, a double-click there fits it to its
widest cell, the room left goes to an empty last column, and columns wider
than the window scroll sideways. The widths are kept in this browser, as
the windows' places are.

A transistor's canvas menu, Sizing, has **Copy size** and **Paste size**:
the size goes on the clipboard as text too, and pastes onto every selected
transistor in one undo step, one without a size taking the copied one's
label placement. A passive's or source's Value menu has **Copy value** and
**Paste value**, which pastes onto the selected parts whose value is in
the same unit (Ω, F, H, A, V). Neither has a key.

A part's options with a few fixed choices sit in one group of its canvas
menu, after the actions: a sum's or multiplier's **Input polarity** (each
input Positive or Negative; the `-` key, **Signs** in the ring of the part, the ring
of an input pin, and the +/− buttons in the panel's pin table flip it too, all
through `src/web/signal-inputs.js`), a dither's **Dither shape**, a switch's
**Phase**, a voltage source's **Waveform**, and a supply's **Join supply
bars**. A choice applies to the selected parts of that kind (input polarity to the one part); free-form
values (a quantizer's levels, a gain) are edited as values.

The side panel's Selection shows one selected part's properties to edit in
place (`detailProperties`, `src/web/side-panel.js`): a transistor's Size
(`2u/180n x4`, as the sizing window reads it), a passive's or source's
Value, each applied on Enter or leaving the field as one undo step (a text
that does not read is refused and the field shows the part again), and its
small-signal attributes, summed up on a button that opens the context
menu's Small-signal attributes.

In the touch layout the side panel shows one section at a time under tabs
(`#panel-tabs`, `showPanelTab`): `.panel-sections` is its one scroller, no
list scrolls inside it, and no section folds. A search hides the tabs and
shows the found text, parts, and nets in one list. A row that must show
(a rename) opens its tab first.

The toolbar's History, More → History, or `Shift+Y` (`:history`) lists the design's save points and checkpoints,
kept in its file ([`docs/notes-and-history.md`](notes-and-history.md)).

What the editor's windows show for a design is saved with it
(`Circuit#windows`, `src/core/window-state.js`): the reference windows
(pasted pictures included), the calculator's results, the time-domain plot's
nets and stimulus, the small-signal form, and the sizing window's order. It is not drawing: undo and redo keep it
(`applyJson` replaces it only with `{ document: true }`), and it never makes
the design unsaved -- it is written with the next save, or on its own
(`saveWindowState`) when the design is left or the editor hidden with
nothing else unsaved. Leaving it and discarding its edits keeps the windows'
state too: the file's saved drawing is written with it
(`keepWindowStateOnDiscard`). Every window resets to the shown document's own state
through `onDocumentShown` (main.js, counted by document loads, not by
circuit objects), so nothing of one design is left
showing in another.

Two more things a file carries never make a design unsaved, and are only
written with a real save: the names it was saved under (`names`,
[`hierarchy.md`](hierarchy.md)), and the size this browser measured a math
label, or an aligned plain annotation, at (`mathBox`; reopened, the label
is measured against it rather than the estimate, so it never steps
sideways). Nor does its save history (`history`), which the
history window writes to the file as it changes. Opening a design, measuring its math, and leaving it
changes nothing on disk (`drawingText`, `windowsChanged` in
`src/web/document-session.js`).

The browser exposes `window.__circuit()`, `window.__run(command)` (it returns what the command printed, as the log shows it), and
`window.__load(state)` for isolated verification, and `window.__tryAnswer(text)`
(`tryAnswer`, `src/web/ai-dialog.js`) for an AI that tests its Copy for AI answer: it
runs the script on a new drawing, never on the open design. Headless browser tests must
use one persistent CDP connection, temporary ports/directories, real mouse
events for double-click (`clickCount: 2`), and only terminate processes they
started. Never use a broad `pkill`.
