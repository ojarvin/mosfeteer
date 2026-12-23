# Beats

A beat is one step of a figure that builds itself up: which parts and labels
it shows, dims, or hides, which way its switches point, and which nets are
highlighted. Beats
are view state over **one** drawing. They never copy geometry, so fixing the
drawing fixes every beat. Code: `src/core/beats.js`; tests:
`test/beats.test.js`.

## The rules

1. **Unmentioned means always shown.** A part or label that no beat mentions
   is visible in every beat. Drawing something new therefore needs no beat
   edits, except in the editor: a part drawn *while a beat is on screen*
   appears from that beat on.
2. **A change carries forward.** A change made on beat *n* applies to beat
   *n* and to the following beats that looked the same, stopping at the first
   beat that already differed. Hiding a placeholder at beat 3 hides it for the
   rest of the talk; showing a part at beat 2 that already appeared at beat 4
   makes it appear at beat 2 instead.
3. **Beats never disturb each other.** Adding, deleting, or moving a beat
   leaves every other beat looking exactly as before. A new beat starts as a
   copy of the one before it. The notes' figures of beats (`![[beat 2]]`)
   follow their beats.
4. **Wires, dots, and owned labels follow.** A beat draws only the wire
   needed to join what it shows: dangling ends are trimmed back to a shown
   terminal or a shown net label. A stub the drawing leaves open-ended stays
   whole while the wire or pin it hangs from shows, unless it runs through
   something hidden, such as the placeholder label it carried. A junction dot
   shows while three or more arms meet at it. An owned label shows with its
   part. A net label that no beat mentions follows the parts on its net.
   Wire that joins only dimmed parts is dimmed too, and a junction dot dims
   only when no shown wire runs through it. Dimmed parts are drawn in a
   solid gray (`--svg-dim` in the editor and presenter), so where faint
   strokes meet they do not double up.
5. **Switches and highlights are per beat** on top of the drawing's own
   positions and highlights, with the same carry-forward rule.
6. **A frame is per beat too.** A beat with no frame shows the whole
   drawing. A framed beat shows only its frame, a rectangle of the drawing,
   padded as an export pads the drawing. A frame carries forward like the
   other changes, and a beat can go back to the whole drawing from there on.
   Merged beats take the frame around all of theirs, or the whole drawing
   when any of them shows it.

## Switch phases

A switch's label names its **phase**, the signal that controls it: edit the
label, or run `value S1 $\phi_1$`. A phase in `$...$` is TeX and draws as math,
like an equation; plain text such as `φ_{1}` works too. TeX phases compare
by what they draw, so `$\phi_1$`, `$\phi_{1}$`, and `$ \phi_1 $` are one
phase (but `$\phi_1$` and `$\varphi_1$` are two). The refdes stays the
switch's unique identity. Switches with the same phase are one group: flipping
one (`s`, or `switch φ_{1} closed`) flips them all, in the drawing and in
beats. Beats store positions per phase, so a switch added to a phase later
follows its beats without edits. A switch joining a phase takes the phase's
position; a switch starting a new phase brings its old phase's beats, so a
phase can be renamed one switch at a time. The last switch to leave a phase
brings its timing row too (wave, arrows, marks, spans), unless the new phase
has a row already. Labeling a switch with its own
name (`S_{3}`) takes it out of any phase.

A switch's right-click menu has **Phase**, to put the selected switches on an
existing phase, on none, or on a new one, and **Select → Same switch phase**.

Every phase has a **complement**, its name with an overbar: `$\varphi_1$` and
`$\overline{\varphi_1}$` (a plain-text phase's bar is math:
`$\overline{CLK}$`). The Phase menu offers each phase's complement as soon as
the phase exists. In beats a complement's switches stand opposite the
phase's: flipping either on a beat flips both, and a complement's first switch
takes the phase's beats the other way round. The drawing itself keeps every
switch as drawn -- all open, say -- until one is flipped there.

**Make beats from phases** (More menu, or the timing editor's **Make
beats**; `beat phases`) follows one flow: switches name their phases, a timing
diagram (when one is drawn) says which phases are high when, and the beats
step through that. When the drawing already has beats, the editor asks
whether the new beats replace them or are added after the beat on screen
(`beat phases --replace` or `--after N`). With a diagram, it adds one beat per state the diagram
steps through -- a run of slots with the same phases high -- named after the
phases high in it, so overlapping phases close together; a wave that ends as
it starts goes round, its last state being its first. Without a diagram, it
guesses one phase at a time: a beat per phase, in the order the phases were
first drawn, closing that phase's switches and opening every other phase's (a
complement is closed wherever its phase is open). Each beat shows its
equivalent circuit: the open switches are dimmed, and the rest splits
into islands joined through anything but a rail. An island's ends are the
rails, pins, and named nets (a virtual connection) it touches. An island keeps
working and stays shown, with the pins and rail markers on its wires, when it
has a device in it (anything but switches, pins, and rail markers) and at
least one end -- an integrator holding its charge, say -- or when its closed
switches join two ends, such as an output reset to VCM, or when a closed
switch in it has a device on each side, such as capacitors sharing their
charge plate to plate or a capacitor reset. Anything else is cut off and
dimmed, a capacitor floating between open switches included, so the whole
circuit stays readable. So is a two-terminal part with a terminal wired to a
net nothing else shown is on, nor a rail, pin, or name: a feedback capacitor
behind its open series switch, a closed switch leading only to open ones.
Dimming one can leave the next part dangling. A stacked wire's repeats and fans look as the wire
they repeat. Switches without a phase keep their
drawn position. Only phases some switch is on make beats: a complement merely
offered in the menu makes none. The beats are ordinary beats, inserted after
the one on screen as one undoable edit.

While the beats are in step with a drawn timing diagram -- a run of
consecutive beats going through all its states in order, each closing
exactly the switches of the phases high in its state, as Make beats makes
them -- the beat on screen (in the editor, the presenter, and a beat's
export) shades the diagram's slots for its state in a pale accent band
under the waves; the non-overlap gaps between states stay unshaded
(`timingBeatBands` in `src/core/timing-diagram.js`). A beat edited out of
step shades nothing.

**Timing diagram** (More menu or `Shift+K`, which also closes it; `timing`) is one row per phase, drawn under the
drawing, in the phases' order with each complement right after its phase:
its wave, two cells tall with vertical edges, the waves centered on the
drawing's width, and the phase's name as a free label, right-aligned in a
column just left of them.
A wave is a row of slots, each high or low; a short wave holds its last
level. The waves repeat, so each row shows half a slot of its last level
before the start and of its first after the end, where its transitions are;
**Lead-in** in the editor (`timing --lead off|on`, saved as `lead: false`)
leaves that out, the waves starting at the first slot and ending with the
last.

Non-overlap is kept between the pairs of phases asked for: none in a new
diagram, or with `auto` every two that are never high in the same slot (a
diagram saved without the setting keeps `auto`). The timing window shows the
pairs as a square of checkboxes, the rows' names along two sides and the
diagonal blocked. Where one of a pair falls as the other rises, a
one-cell gap opens in every row; in it the pair's fall comes early and its
rise late, so the two are never high at once, and other phases change as the
gap opens. A complement is its phase inverted, high in the gaps.

The menu item opens an editor beside the drawing: a grid with a row of slots
per phase, started from the diagram already drawn, else from the beats (one
slot per beat, high where the phase's switches are closed; **Read the beats**
refills it). Click a slot to flip it, or move a cursor with the arrows and
type `1` or `0` (or an analog value, below); a key that moves the cursor
scrolls the grid to keep it in view; the empty cell after the last slot adds one. `+` repeats
the slot at the cursor in every row -- a state held one slot longer -- `*` (**Repeat period**) copies
every wave once after itself, a second period to edit, Shift+Delete (or
the − button) removes a slot, and Delete or Backspace clears the cell at
the cursor (low, or an analog slot unset). The slot width is in cells, and **Gaps** lists
every pair of phases to keep apart (**Auto** returns to the default).
A row's edges can also move off the slot boundaries by whole cells: `[` and
`]` move the cursor row's falling edges a cell earlier or later, `{` and `}`
its rising edges (or the **Fall** and **Rise** buttons) -- a bottom plate's
switch opening a cell before its top plate's is its phase's wave with the
fall a cell early. The row shows its shift (`↓−1`). A complement following
its phase takes the phase's shifts the other way round: the phase falling
early, it rises early. Every change is the design's timing at once
(`Circuit#timing`, set by `setTimingDiagram`): the clock the switched-cap
analysis and Make beats read, saved with the design. An editing session is
one undo entry. It goes on the drawing when asked, as a plot is
annotated: **Annotate** draws it (`annotateTimingDiagram`, one undo
step), and from then on every change redraws it in place. Opening
the editor changes nothing. A design saved before keeps only its drawn
diagram, which is its timing until the editor first changes it. A complement follows its phase inverted until one of its own
slots is changed; any other phase with no wave is low.

A signal row may be **analog** (a supply ramp, a sampled input): a value
from -1 to 1 at the start of the slots it is set for, joined straight
across the unset slots between or (**Hold**, `--hold`) held until the next;
no line is drawn before the first value or after the last, nor with fewer
than two, except that a value at the first slot is held back through the
lead-in and one at the last slot through it and the lead-out; analog rows
do not repeat. A
row with no value below zero runs from 0 at the bottom to 1 at the top;
one reaching below is drawn about a dashed zero line through its middle.
In the editor `.` or `-` begins a value (`.35`, `-.5`), digits go on, and
Enter, Tab, Space or an arrow sets it; F2 begins from the slot's own value,
and erased it leaves the slot unset (shown dashed), as Delete does. A value between the
levels makes a signal analog -- a signal low throughout (a new one) with
only that slot set, else its levels as values -- and **Analog** turns it
back (each value rounding to the nearer level, an unset one low);
`timing VDD=0,.35,.7,1` does the same from the command line, `_` or nothing
between commas leaving a slot unset (`VDD=0,,,1`); a list shorter than the
slots holds its last value. Switch phases stay digital. The row is
drawn as one box annotation on the grid with its curve inside
(`timing.analog`), so the curve's points need not be on the grid. Every
slot start of an analog row on its line is a point arrows, marks and spans take, as a
digital row's edges do (an arrow at the row's middle height); a mark on a
point between 0 and ±1 is a threshold, a dashed line at its level from the
row's start beside the mark's own. Any row may be taller: **Taller** and
**Shorter** (`--height ROW=4`) step it two cells at a time, its name staying
centered.

A signal row may be a **bus**: a letter or digit a slot (**Bus**, or `timing
--bus D=aabc`), each value in its own stretch of a bar, top and bottom lines
crossing in an X where the value changes (`timing.busWave`, in one box
annotation as an analog curve). The editor has a field below the grid for each
different value, what it stands for (`--word D:a=IDLE;D:b=$x_1$`); the same
letter is the same word. A stretch shows its value's word, or the letter when
there is none or it does not fit, and a value shortened anywhere is listed
beside the row (`a = IDLE`, a `legend` label). A lead-in or lead-out alone
shows no text. In a bus row a key that is a letter or digit sets the slot, so
Arrow, Mark, Span and Break are by their buttons there, and each change of
value is an edge they take. **Bus** again makes the row digital (its first
value low, the others high).

Rows need not be switch phases: **Signals** in the editor (or `timing
--add CLK,EN`) adds rows of the diagram's own -- a clock, an enable, every
row of a drawing with no switches at all -- low throughout to start with;
**Remove row** (`--rm`) takes one away, and the diagram goes with its last
row. The drawn diagram keeps them (`timing.signal`). A signal is drawn like
a phase, a barred one following it inverted, but it switches nothing: it
makes no beats, and is kept apart from another row only when its pair is
ticked.

A double-click on a signal's name in the editor (or `timing --rename
OLD=NEW`) renames it (`renameTimingSignal`): its wave, color, and the
arrows, marks, spans and non-overlap pairs on it follow the new key. A
switch phase is named by its switches and is refused. A name already in
the diagram is refused. `--rename` runs before the other flags, and is
undone if one of them fails.

Each row may have a palette color (`timing.color`, a token): the swatch
beside its name in the editor, or `timing --color ROW=red` (`ink` clears
it). The name label, the wave, and a bus legend draw in it; the default is
the ink. An arrow, a mark, or a span may have one too (its `color`, set by
the swatch beside it in the editor's Annotations list): its lines, its
guides, and its text draw in it.

The command takes the same waves: `timing φ1=10 φ2=01 --slot 2`, a phase
named by its text, TeX, row number, or `~φ1` for its complement; rows not
named keep their waves, `--beats` retakes them from the beats,
`--gaps auto|none|φ1:φ2,...` sets the pairs kept apart, and
`--fall φ1'=-1` / `--rise PHASE=N` shift edges by cells.

A new diagram is placed with its waves centered on the drawing's width, as
high as the drawing leaves room for it -- floating up into an empty part of
the drawing -- else below everything. After that it stays where it stands:
drag it anywhere, and updates keep it there. It does not move out of the way
of later drawing; **Move under drawing** (`timing --place`) redraws it where the drawing
has room again. Rows move up and down with Alt+↑/↓ (or the **Move** buttons;
`timing --order φ2,φ1`), and keep that order.

**Annotations** draws on the diagram, each thing tied to an edge -- a row
and the slot boundary it changes level at -- so it follows the edge as the
waves, gaps, shifts and slot width change, and inserted or removed slots
carry it along. An **Arrow** runs from an edge to the transition it causes:
a curve that always leaves the first edge heading right and arrives at the
other from the left, bending as far as it must (back on itself into an edge
at the same time or earlier); its optional text goes in the row it points
into, just after the edge. A **Mark** is a dashed line through every
row, reaching a cell above and below the waves. A **Span** is a time between two edges: a dashed
line at each, reaching below the waves to an arrow between them (pointing in
from outside when it is under three cells), its text under the arrow (just
after the right arrow's tail when narrow -- or before the left arrow's,
when the next span starts where it would be, or under the arrow, whichever
shares a lane and leaves the text clear of every other span's dashed
lines); the arrows run two cells below the waves; spans that overlap, or
whose text would run into another, take lanes of their own, while spans
that only meet at an edge share one. A lane is three cells below the one
above it when that one has a text under an arrow, else two. Texts are
placed at the width the browser measured them at in the diagram drawn
before. Arrows and spans draw one arrowhead size, the arrows'
(`TIMING_ARROWHEAD`, `src/core/line-style.js`). In the editor
the cursor's edge is the one at the left of its slot, or click the bar
between two slots: `a` begins an arrow and `a` at another edge ends it, `s`
the same for a span, `m` marks (or unmarks); Esc cancels. The list under the
buttons removes them and edits a span's text. Something whose edge has gone
(its slot changed level) is kept, struck through in the list, and drawn
again when the edge returns. The command takes them as `ROW:N`, the row's
edge at the start of slot N (slots+1 for the one after the last): `timing
--arrow "CLK:2>Q:2=$t_{cq}$" --mark CLK:4 --span "φ1:3>φ2:3=$t_{nov}$"`, `--clear
arrows,marks,spans,breaks|all`; one asked for that lands on no edge is refused.

A **Break** leaves time out of a slot: two S curves down its middle on
paper that hides the waves between them, through every row at once or
through each row on its own. It belongs to the slot rather than an edge, so
it moves with inserted or removed slots and goes with its slot's removal.
In the editor `b` breaks the cursor's slot through every row, again
through each row, again not at all; **Each row** in the list switches one.
The command takes slots: `timing --break 3,6:rows` (slot 3 through every
row, slot 6 through each); a slot past the end is refused. Breaks draw
above the waves (`drawOrder` 1), as boxes over their slot
(`timing.part: 'break'`) whose ink reaches past them: a cell above and
below the waves through every row, a little past each row through each.

The diagram's annotations remember their phase and wave, so drawing it again
replaces it rather than adding another. They are ordinary lines otherwise:
drag vertices to adjust one by hand (a redraw then replaces that edit).

Placeholders fall out of rule 4: to stand in for a bias transistor until it
appears, put a net label (or a port) on the gate net, hide it from the beat
where the transistor appears, and the wire to it disappears with it.

## Stored form

`circuit.beats` is an ordered list. Each beat stores only its changes
relative to the beat before (the first beat is relative to the drawing):

```json
"beats": [
  { "id": "b1", "name": "Signal path", "hide": ["M3", "M4"] },
  { "id": "b2", "name": "Bias", "show": ["M3", "M4"], "dim": ["M1"], "hide": ["L2"] },
  { "id": "b3", "name": "Phase 2", "switches": { "φ_{2}": "closed", "S5": "open" }, "highlights": { "name:VX": "red" } },
  { "id": "b4", "name": "Detail", "frame": { "x": 0, "y": -40, "w": 200, "h": 80 } },
  { "id": "b5", "name": "All again", "frame": null }
]
```

A `frame` is the ink rectangle the beat shows from then on (world units);
`null` goes back to the whole drawing.

An object whose first entry is a `show` is hidden before it. A document
without `beats` has none. References to deleted objects are dropped on save;
renaming a part renames its references.

## Where beats appear

- **Editor.** The beats window starts closed, showing the whole drawing;
  `Shift+B` (or its toolbar button, or More → Beats) shows it, and `+` adds a
  beat after the one on screen. `Alt+→`/`Alt+←` or PageDown/PageUp step
  through them, stopping at either end; before the first is the whole
  drawing. Escape on the drawing, with nothing selected, closes the window
  and shows the whole drawing. The beat on screen draws what it dims faint and what it hides
  fainter still; both stay selectable. `h` hides the selection from this beat
  on (or shows it again), `Shift+H` dims it, the chip's menu
  **Frame to selection** frames it (from this beat on) to the selection's ink
  and **Show the whole drawing** clears that, `s` flips selected switches (from
  this beat on, or in the drawing when no beat is shown), and the highlight
  tool colors nets for this beat on. The dot beside each beat says how the
  selection looks there; clicking it shows or hides it in that beat alone.
  Under the beats, **Show**, **Dim**, and **Hide** set the look of the
  selection from the beat on screen on (`syncBeatLook`; `h` and `Shift+H`
  toggle the last two), the switch button is `s`, and ⋯ opens the beat's menu.
  Drag a beat's chip along the strip to move it. Ctrl/Cmd-click or
  Shift-click beats to pick several; Delete (or the chip's menu) then
  removes them as one undoable edit, and the menu's **Merge** turns them into
  one beat at the first of them: each object as visible as in the most
  visible of them, every switch closed that any of them closes (two switch
  phases active at once), and a net's first highlight among them. TeX phase
  names join in one formula (`$\phi_1, \phi_2$`). The other beats keep
  their look.
  Stepping onto a framed beat moves the camera to its frame, outlined with a
  dashed line; stepping from one back to an unframed beat fits the whole
  drawing. Between unframed beats the camera stays where it is.
- **Presenting.** `Shift+F5` shows the beats full screen from the current one,
  in the editor's light or dark theme. Unframed beats keep the whole drawing's
  frame, so only what changes moves; a framed beat shows its frame. Between
  beats framed differently the camera first moves from one frame to the
  other, still showing the old beat (its middle evenly, its size by a
  constant ratio, `presenterFrameAt`), and the new beat fades in once it is
  there; with reduced motion it cuts.
  `j` shows the sketch over the beat and draws on it
  ([`editor.md`](editor.md), the Sketch tool); Esc hides it again.
  A bar with the presenter's keys (`#presenter-bar`) shows after the pointer
  moves or a tap, and stays when sketching; a swipe steps, a hold steps back.
- **Export.** The export dialog exports the whole drawing, one beat, or every
  beat: one PDF with a page per beat (`name.pdf`, vector where Chromium can
  print it, else a page of image each), and numbered SVG and PNG files
  (`name-1.svg`, `name-2.svg`, ...). Unframed beats share the drawing's
  frame, so their pages and files line up; a framed beat's page is its
  frame, and in the one PDF each page is the size of its own picture.
- **Commands.** `beat list|add|rm|rename|move|merge|show|dim|hide|switch|frame` and
  `svg --beat N`; see `help`.
