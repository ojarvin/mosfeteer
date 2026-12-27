# Model contracts

The rules every change to the drawing model, the symbols, the labels, and the
router keeps. `AGENTS.md` summarizes them; the tests named in each module
encode them exactly.

## Grid, transforms, and symbols

- `GRID` is 40. Component origins, terminals, wire points, and persisted label
  anchors are grid-aligned. Symbol-internal graphics may be off-grid.
- Component transforms are origin-anchored and pure. `r` rotates clockwise;
  horizontal and vertical mirrors use world axes. A component's
  `defaultMirrorX/Y` applies only when the corresponding option is omitted.
  The `add` command's `--mirrorX/Y` mirrors the part from that default.
- `add` takes a place beside a part instead of `--at` (`relativePlace`,
  `src/core/relative-place.js`): `--right-of`, `--left-of`, `--above`, and
  `--below REF` leave equal gaps between the drawn edges and line up the pins
  that face each other (`--pin` names one); `REF.PIN` is the column of a
  branch after that pin; `--row` and `--column` take a part's line, or the
  middle of two. It sets the place one time: the part does not follow later.
  `connect` takes the name of a block for its pin that makes the wire straight
  (`facingWires`): a source with inputs on two
  sides of it gets a wire on each side, and two paths into one block that is
  halfway between them go into its top and its bottom.
- The CLI must omit mirror flags unless the user explicitly supplied them, so
  symbol defaults (notably PMOS source-up and outward-facing output ports)
  remain effective.
- Symbol definitions live in `src/core/components/`; the registry is
  `components/index.js`. Geometry changes require a focused symbol test and an
  update to the visual guide when the standard changes.

The routing-sensitive symbol contract is:

| Family | Terminals at `rot=0` | Local footprint / default |
| --- | --- | --- |
| passives, switches, diode | `a=(-80,0)`, `b=(80,0)` | bbox `{-80,-40,160,80}` |
| NMOS / PMOS | `g=(-120,0)`, `d=(0,-80)`, `s=(0,80)` | bbox `{-120,-80,120,160}`; PMOS mirrors Y by default |
| transformer | `a1=(-80,-80)`, `b1=(-80,80)`, `a2=(80,-80)`, `b2=(80,80)` | bbox `{-120,-80,240,160}`; the inductor's coil turned clockwise (primary) and mirrored (secondary), two core lines between them, a dot beside each a-end; refdes `T`; no analysis models it (small-signal refuses it as a part with no model) |
| bulk MOS | plain MOS plus `b=(0,0)` | bulk label offset `{40,-40}` |
| NPN / PNP | `b=(-160,0)`, `c=(0,-120)`, `e=(0,120)` | bbox `{-160,-120,160,240}`; PNP collector/emitter are inverted |
| current/voltage source, VCCS, VCVS | `a=(0,-80)`, `b=(0,80)` | bbox `{-40,-80,80,160}`; VCCS/VCVS are the diamond controlled sources; a voltage source may show a sine, a pulse, or noise in its circle (`waveform`, `SOURCE_WAVEFORMS`), drawn only |
| opamp, comparator, gm | `ip=(-200,-40)`, `im=(-200,40)`, `o=(160,0)` | `+` on top; differential variant adds `om=(160,-40)`, `op=(160,40)`; `gm` is the differential pins on a blunt (trapezoid) body; comparators share the single-ended body, the clocked one adds `clk=(-200,0)` between the inputs |
| inverter/buffer | `a=(-120,0)`, `y=(120,0)` | tri-state variants add `en=(0,80)` |
| 2-input logic | `a=(-120,-40)`, `b=(-120,40)`, `y=(120,0)` | XOR/XNOR output is at `x=160`; 3-input adds `c` at `y=40` |
| mux | `a=(-80,-40)`, `b=(-80,40)`, `y=(80,0)`, `s=(0,160)` | tapered body; `inputs` 2–8 (`muxSymbol`, `inputs <refdes> N`): inputs `a`…`h` two cells apart centered on `y`, `s=(0,40(N+2))`, the body taller, never wider; dropping a wired input refuses |
| ADC / DAC | ADC `ain=(-200,0)`, `d=(200,0)`; reversed for DAC | bbox `{-200,-120,400,240}`; `adc_diff`/`dac_diff` replace the analog pin with `aip`/`aim` (`aop`/`aom`) at `y=-40`/`40` |
| DFF / latch | inputs at `(-80,-40)`, `(-80,40)`; outputs at `(80,-40)`, `(80,40)` | reset, when present, is `(0,120)`; bbox expands downward |
| ground / supply / VCM | ground `gnd=(0,0)`; supply `p=(0,0)`; VCM `vcm=(0,0)` | ground hangs down, supply hangs up, VCM is outline-only |
| ports | `p=(0,0)` | `port` is open-circle; boxed ports use `VI`/`VO`/`VIO` prefixes |
| block | `T1`…`T12` around the perimeter | default bbox `{-80,-80,160,160}`, resizable in even cell counts |
| chopper | `ip=(-w/2+40,-h/2)`, `im=(w/2-40,-h/2)` on top, `op`, `om` below at the same x | bbox `{-w/2,-h/2,w,h}`, 320×80 by default, resizable in even cell counts (at least 4 wide, 2 tall; `chopperSymbol(w, h)`, saved as `blockSize`); the direct paths (`ip`–`op`, `im`–`om`) and the cross are drawn as wire from pin to pin; no name label until named; every analysis takes it as a short `ip`–`op`, `im`–`om` |
| signal_sum / signal_multiply | `n`, `s`, `w` inputs and `e` output on the circle at `(0,-40)`, `(0,40)`, `(-40,0)`, `(40,0)` | bbox `{-40,-40,80,80}`, 40-unit-radius circle with plus or multiply mark; unused terminals do not fail Design Check; optional negative inputs are owned sign labels |
| filter blocks | `in=(-80,0)`, `out=(80,0)` | `filter_lpf`/`hpf`/`bpf`/`notch`: bbox `{-80,-80,160,160}`, a box with the response sketched inside |
| oscillator | `out=(80,0)` | bbox `{-80,-80,160,160}`, a four-cell circle holding one period of a sine; drawing only |
| gain | `in=(-80,0)`, `out=(80,0)` | `gain`: bbox `{-80,-80,160,160}`, a triangle with its tip on `out` and its centroid on the origin; its value is one coefficient, an owned math label inside it when short (`gainFitsInside`), else above it (horizontal flow) or right of it (vertical), in world terms |
| transfer function | `in=(-w/2,0)`, `out=(w/2,0)` | `tf_s`/`tf_z` (and the presets `tf_dac`, `tf_dac_rz`, `tf_delay`, `tf_zdelay`, which start with a DAC's NRZ or RZ pulse or a delay): the value is a MATLAB-style `tf([num], [den])` or a gain, in `s` highest power first and in `z` ascending powers of z^-1 (`'Variable','z'` for descending powers of z, `src/core/transfer-function.js`); an `s` block may instead be an expression in `s` with delays `exp(-s*T)` (or `'InputDelay', T`) drawn as an owned math label; the box (`ComponentInstance#bodySize`, at least `160x160`, whole pairs of cells) fits the equation by the model's own estimate, and a new definition reroutes its wires (`setPartValue`) |
| sampler | `in=(-80,0)`, `out=(80,0)` | `sampler`: bbox `{-80,-80,160,160}`, a sampling switch (s to z) whose value is its period `T`, drawn beside it like a long gain coefficient; z to s needs no part (an `H(s)` block reading a sampled signal is the DAC, its `H(s)` the pulse) |
| downsample / upsample | `in=(-80,0)`, `out=(80,0)` | `downsample`, `upsample`: bbox `{-80,-80,160,160}`, a box with its factor inside as an owned math label (`\downarrow 8`, `\uparrow 4`); the value is a whole number of at least 2 (`parseRate`); on the sampled side only |
| dither | `out=(40,0)` | `dither`: bbox `{-40,-40,80,80}`, a circle with a noise squiggle; its value is the shape and amplitude in full scale (`rect 1` is ±FS of the largest quantizer; `rect`/`tri` continuous, `bin`/`tern` two and three levels, `gauss` noise of that rms; `parseDither`), drawn beside it; a source in the transfer functions, random numbers in the simulations (each held for a period on a continuous signal), scaled into the loop by a gain after it |
| tone | `out=(40,0)` | `tone`: bbox `{-40,-40,80,80}`, a circle with one sine period; its value is the amplitude in full scale and the f/fs (`0.01 0.37`, either a coefficient; `parseTone`), drawn beside it; a source in the transfer functions, a sine in the simulations (sampled side only) |
| quantizer | `in=(-80,0)`, `out=(80,0)` | `quantizer`: bbox `{-80,-80,160,160}`, a box with a staircase; its value is the level count `N` (default 2), drawn `N = 2` beside it; Schreier's levels, full scale `N - 1`; a gain of 1 plus its own error source (`E_{QZ1}`) in the transfer functions, rounding in the swing simulation |

All symbol linework is textbook style: butt-ended normal symbol strokes,
mitered geometry, filled polygon bars/arrows/slabs, and one-cell terminal
clearance. Variable passives compose the plain symbol plus their adjustment
arrow. `solder` is a terminal-less annotation dot, not an electrical symbol.
A part's line width keeps its proportions (`src/core/stroke-weight.js`):
thin halves each stroke role's width and thick takes 1.5 times it
(`widthFactor`, style.js), so a gate's heavier bar stays heavier; filled
bars scale their thickness by 0.5 or 1.25 and arrowheads their size by the
square root, each about where its strokes meet it (a bar's edge its leads
reach, an arrowhead's tip on its line, or its base where a stroke ends
there). A ring keeps its outer edge, its radius taking up what its stroke
gives, so a switch's arm still meets its pivot and contact and a lead ending
on the ring's line still reaches it; a solder dot's radius scales as an
arrowhead's size does, by the square root.
Use the component definition and its tests for exact path coordinates.

## Labels, ports, and nets

`circuit.labels` contains three mutually exclusive label roles:

1. an owned instance label (`owner` is a component refdes and `offset` is
   local);
2. a persistent electrical label (`netId` identifies one physical net); or
3. a free annotation (`owner:null`, `netId:null`).

Labels do not create connectivity. Physical net IDs remain separate even when
equal names create a deliberate virtual electrical connection. Use
`addNetLabel`, `renameNet`, and `renameNetLabel`; editor code must not assign
`net.name` directly. Net-label text is derived from the net, and removing one
label occurrence does not remove the net or its name. A net's name may be
math as any label's text: wholly in TeX (`$V_{\mathrm{out}}$`), or words with
inline `$...$`; its labels draw it as math, and the panel lists it as its
markup. A net label never
becomes free text: copied with its wire it travels with it; copied alone it
carries only the name, and pasting it on a wire names that net (an unnamed net
takes it, a differently named one is renamed only after confirmation).
Any interactive name that would join a net to another named net or port asks
first, and the prompt names the parts with a terminal on both nets, which the
join shorts.

Component names and owned labels are one synchronized unique identity. Names
accept markup such as `M_{2}` and `R_{D}`; canonicalize for connectivity but
preserve authored markup for display. A descriptive name typed for a part
(`2-stage opamp`) keeps its text as the label and takes a derived identity
(`X2_stage_opamp`, `componentNameIdentity`). A sign at the end of a name or a
word is part of the identity: the ports `VIN+` and `VIN-` are `VIN_p` and
`VIN_n`. A file from before that rule keeps the part `VIN` with the label
`VIN+` (`namesComponent`); stored refdes and net-side port
renames stay strict. Default numeric labels use explicit
subscripts (`M_{1}`) while refdes connectivity remains `M1`. Never mutate the
circuit when rejecting a duplicate.

Owned and net labels default to the `parent` alignment: beside the part (or
at the side of its wire, for a net label) the text aligns toward it with the
full inset, and the box keeps the edge facing it fixed as the text grows;
above or below, the text is centered. A net label above or below its wire
that is aligned left or right keeps that edge where a two-cell box would have
it and grows away, so a wire stub's label edge stays on its terminal. Aligned text labels round their box up
to include that inset. A net label may sit wherever its box touches its own wire -- along
an edge, or by one corner at a wire end -- without the wire running through
its text (`netLabelBoxTouches`, `Circuit#netLabelFits`); its anchor need not
lie on the wire. Dragged out past a wire end it sits beyond that end on the
far side, centered on the endpoint and aligned toward it
(`Circuit#netLabelDragPlacement`).

Interface ports are components and therefore also require unique identities.
While a port is the only interface pin on its physical net, its authored label
names that net in both directions. Multiple ports on a net retain their own
identities; name the net to make a virtual connection. A net name that cannot
be a component identity remains a net-only name.

Unnamed `ground`, `supply`, and `vcm` markers name an attached unnamed net
`V_{SS}`, `V_{DD}`, or `V_{CM}` and form shared AC-reference groups; the plain
spellings `VSS`/`VDD`/`VCM` are the same rails (`src/core/rail-names.js`), and
older documents' marker-named nets load respelled. A local owned
marker label is distinct from the global rail name; deleting it clears the
marker value and restores the global behavior. `GND` remains a compatibility
alias for an unnamed ground marker.

A MOS part may carry a size (`ComponentInstance#size`, `src/core/mos-size.js`:
W, L, multiplier, authored as `2u/400n x4`); its owned `mos-size` role label
is a projection of it, TeX of the size alone (the multiplier before W in
the numerator: `4 · 2 µm` over `400 nm`), and deleting the label clears
the size. With `replacesName` the size label stands
in for the name label, which stays the identity but is neither drawn nor
picked (`sizeReplacedNameLabels`, alongside joined supply bars' hidden labels).
With `hidden` the size draws no label at all (the name label shows), for a
design whose sizes are shown in a parts table instead.

A passive's or source's value (`src/core/part-value.js`) draws nothing
unless its part asks (`ComponentInstance#valueLabel`): `beside` puts an
owned `part-value` math label with the value and its unit (`8 pF`, the
number as typed) a step past the name, away from the part; `replace` puts
it in the name's place and hides the name (`replacedNameLabels`, as a size
label's `replacesName` does). The label is a projection of the value;
deleting it hides it and keeps the value.

A circle is a plain box annotation with `shape: 'circle'`: drawn as the
ellipse its box holds (a circle when square), picked by its outline, and a
box in every other way -- moved, resized, its text and captions, its style.
The box tool draws one after a second `b` (and a box again after a third),
the annotation tools' Circle, a plain box's right-click Circle toggles it
(`Circuit#setBoxShape`; a stack goes, a circle never stacks), and
`annotation shape BOX box|circle`, `box ID... --shape circle` (the ellipse
through the boxed rectangle's corners) script it.

A free text label wholly in `$...$`, or mixing words and inline `$...$`, is
drawn as math (`LabelInstance#math`): a box's or a circle's caption
included. A schematic block's caption (its value) is too, centered in its
body. One larger than the body is a Design Check issue (`captionOverflow`,
the model's own width estimate; math is not estimated).

A block takes its size from `add block --size W H` or `resize REF W H`
(multiples of 80; connected pins limit a shrink). Its generated pin names
change with its size, so commands address a pin by place:
`ComponentInstance#sideTerminal` reads `left`, `right`, `top`, `bottom`,
with an offset (`left-40`) from the middle of the drawn side. `arrow REF.TERM
[on|off]` (`src/core/pin-arrowheads.js`) writes the arrowhead of the wire's
own style at that end, the one the style menu edits. A wire drawn into a
block (`connect`, the wire tool, a stroke) gets that arrowhead by itself, in
the direction it was drawn (`wireDirection`): into the pin where it ends, or,
for a branch that ends on a wire, into the pin where it starts. Only a net of
block-diagram parts gets one; a net with a circuit part has no direction.

A stacked box (`src/core/box-stack.js`) is a plain box annotation carrying
`stack: { copies, dx, dy }`: 1 to 8 copies of its outline behind it, each
`dx, dy` (at most two cells either way) past the one before, for a block
repeated in parallel (`annotation stack BOX N|off [--offset DX,DY]`, the
box's right-click Stack). The copies are ink only. Each copy draws the
part of its outline the nearer copies leave uncovered, joined into one
stroke per copy, so the stack has no fill. Stacking a dashed box makes it
solid. A caption above the box goes above the stack, centered, or slid a
cell at a time clear of the wires and fans there; stacking and fanning
place it again. A wire piece outside the boxes is repeated once per copy,
shifted by the step and cut where a nearer copy covers it, when it runs
from a stack to a stack of the same step and copy count, or from a stack
to a free wire end (`wireEchoes`). A wire into a stack, on any side, may
fan instead (`Net#fans`, box ids; `net <id> fan BOX on|off`, the wire's
right-click Fan in/out): a diagonal along the step, a cell clear of the
stack at both ends and as far out as the wire runs straight, and from it
one short wire into each copy, up to where a nearer copy covers it (on a
side the copies hide behind, the front box).
Exports frame the copies, the repeats, and the fans.

A parts table (`src/core/parts-table.js`) is a box annotation carrying
`table: { parts }`: the names it lists, or null for every part with a size
or value. It is a view, never a copy: it is drawn from the parts each time
(names as their labels write them, W, L, m, values), so it follows sizes,
values, and renames (`renameComponent` rewrites `parts`), and a deleted
part's row goes. Its box is the size of its layout (`syncTableBox`, whole
cells from its top-left corner), never resized by hand; anywhere on it
picks it. It is set as the math tables are (the equations, the kT/C
noise): all in the math font, headers upright as text, names and
symbolic values as math, each letter in the font's math italic as MathML
sets it (the font has no italic face to slant), digits upright (M_1),
numbers and units upright (`400 nm`,
a thin space between), and rules as thick as a table's `\hline`. All
tables space alike: each row a band 1.75 em tall (two grid cells at the
normal label size; the parts table's `ROW_PITCH`), its text's caps centered
in it, a rule between two bands in the middle of a little room of its
own (0.4 em, `TABLE_RULE_ROOM_EM`). Each table on the drawing has a
rule above it and a rule below it, like a table in the report. A math
label with `columns` (the equations that the tools write) gets these
rules as extra rows. If the text starts or ends with `\hline`, no rule
is added there. A
math table's cells share their row's baseline, as TeX's do; a row taller
than its band (a fraction) grows. A passive's or
source's value takes its unit (`valueText`: Ω, F, H, A, V; the number as
typed, `1.5n` reads 1.5 nF), and a value that is not a number reads as
typed, a script without braces taking its whole run (`valueMarkup`:
FSR_DPS is FSR_{DPS}, as analysis reads a name), alike in the Sizing
window, the table, and the value label; each column is as
wide as its widest text, estimated from measured glyph widths, so the gaps
between columns read equal. A new table goes right of the drawing, level
with its top.

Switches (`switch_open`, `switch_closed`) are the other role-labeled parts:
a switch's owned label names its phase (the controlling signal, stored as its
value; `$...$` is TeX drawn as math, compared by `phaseKey`), not its
identity, so several switches may share it. Switches on one
phase form a group that opens and closes together, in the drawing
(`setSwitchState`) and in beats; in beats a phase's complement (its name
with an overbar, `complementPhase`) stands opposite it, while the drawing
keeps each switch as drawn. Label text naming the switch's own refdes
clears the phase.

Supplies may join their bars (`joinBar`, `src/core/supply-bars.js`). A joined
bar is visual only: it never adds connectivity, and it breaks between
differently named supplies, across other parts, and across wires. Every supply
on a bar keeps the rail name in its own owned label; the bar shows one of them
and hides the rest only while it stays joined.

`solder` joins nets only when at least three wire arms meet at its grid point.
Fewer arms leave a plain annotation, which `syncJunctionSolders` may prune.
Placement is atomic: Escape or an outside click removes the pending dot.

Any interactive edit that shorts nets with different given names (a solder
dot, a wire or pin drag, a splice, a move onto a pin) asks which name the merged
net keeps, in one shared picker; Escape or an outside click cancels the whole
edit. Scripted commands never prompt: the model keeps one name and records a
`netNameWarnings` entry for Design Check. Joining an unnamed `ground`,
`supply`, or `vcm` marker to a net with another given name is the same kind of
short: the editor asks, in the same picker, to rename the net to the rail
(`V_{SS}`/`V_{DD}`/`V_{CM}`), and a cancel reverts the whole edit.

A net named with a bit range, `D[7:0]` or `D<7:0>`, is a bus
(`src/core/bus.js`): by the Virtuoso convention it stands for the parallel
nets `D[7]` ... `D[0]`, so a net named for one bit (`D[1]` or `D<1>`; the
brackets are one notation) is virtually connected to that bit
(`netNamesConnect`), while two different bits are not. A comma-separated
name lists parallel nets the same way: `A,B,C` is a bus of A, B, and C, and
`D<1>,D<0>` is `D<1:0>` (`netNameMembers`). A comma outside braces is only
that separator: the net's name is spelled without spaces around it
(`canonicalNetName`), and an empty listed name is refused. Two names
connect when they share a member net. Each bus or bit name is its own
`netGroupKey`, a list of bits spelled as the ranges they run
(`busGroupName`), and highlights keep probe order: a bus or bit net
shows the latest probe on any name it connects to (`busNetHighlight`), so a
bit's probe colors that bit and the bus, and a bus probe clears its bits' own
colors so they all show the bus color (`applyNetProbe`). The net list lists
bits and listed names under their bus, and hovering a bus glows (and beams
to) all its bits and names (a bit or name, the bus).
The renderer draws a one-cell 45-degree slash on a multi-bit net at each
pin, whole cells clear of the drawn part along the pin (`busTerminalMarks`: at
an ADC's terminal, a cell out from a port, two from a pin on a body's edge
such as a sum or block, for an arrowhead; two pins close together on one
plain wire share one slash mid-way). A bus net's right-click "Show bit
count" (`net <id> bitcount on|off`, `net.busCount`) puts its width beside each
slash; each count drags on its own, keeping its offset from its slash.
"Show bus slash" (`net <id> busslash on|off`, `net.busSlashHidden`) hides
the slashes, and the counts with them. A port named that way folds the range into its
identity (`D_{OUT}[3:0]` is `DOUT_3_0`) and keeps it in its label and net
name. Buses are for digital nets: small-signal analysis joins nets by exact
name only.

Persistent net highlights (`circuit.netHighlights`) are document data keyed
by `netGroupKey`, so one color covers a whole electrical group: equally named
nets and every net on one unnamed rail. Colors are unique palette tokens that
cycle forward and wrap to clear. The renderer paints the group's wires, net
labels, junction dots, rail markers, and interface ports (the parts a net
hover glows) in that color without changing their own styles.

## Rendering and math

- The renderer layers annotations below wires and components/labels above
  them. `drawOrder` only reorders objects within their category; the one
  exception is a chopper sent to the back (negative `drawOrder`,
  `ComponentInstance#behindWires`), drawn under the wires, which Design Check
  then lets cross its box.
- `style.js` owns the stroke-role table (`symbol`, `wire`, `annotation`,
  `emph`, `ground`, `supply`, plus legacy fallbacks) and the public helpers
  `strokeAttrs`, `styleAttrs`, `fontAttrs`, and `escapeSvg`.
- Solid wires and terminal leads share square-capped `wire-ink` paths so
  terminal joints rasterize once; within one, a lead and the wire that runs
  on from its pin (straight or at a right angle, two ends only) are one
  line (`src/core/ink-join.js`), the same ink with no overlap for a PDF
  viewer that smooths each piece apart to paint twice. Per-segment wire elements remain transparent
  hit targets; ghost/dashed strokes retain their own painted elements.
- Exports, the page guide, and fit-to-view frame the visible extent
  (`Circuit#inkBounds`: drawn symbol graphics, wires, label text), not the
  grid-rounded boxes, plus the export padding; only a drawn grid snaps the
  frame to whole cells. Design Check's label overlaps compare label text with
  other text and with a part's individual strokes (`inkTouches`), and labels
  steer the router by their text; placement still uses the grid boxes.
- An active page guide (`src/core/page-guide.js`, an app preference) pads a
  drawing export to its exact width, centered, so the figure at full column
  width gets the guide's text size. The editor draws the same frame. The
  presets are IEEE single and double column and an A4 page, at 8 pt; the
  custom guide (Settings → Custom page guide…) takes a width in in, cm, mm,
  or pt and a text size, kept beside the choice. A report sizes every
  figure with it ([`notes-and-history.md`](notes-and-history.md)).
- Labels support `_{...}` and `^{...}`. Only these are scripts: a bare `_`
  is a plain character (`MILLER_SERIES`) in labels and net names. Where a
  net name goes into TeX (an equation, a table title, the model figure),
  `labelMarkupTex` (`src/core/tex-markup.js`) escapes a bare `_`. Between
  `$` signs, TeX's own rules apply. A part's symbol in an equation has its
  textbook form (`symbolText`, present.js): `CLOAD` and `C_LOAD` both read
  C_{LOAD}. TeX in labels is a subset: the
  structures `TEX_STRUCTURES` lists, Greek, and the symbols `TEX_SYMBOLS`
  (`src/core/tex-markup.js`), one table for the drawing's math
  (`texToMathML`) and the plots' markup (`texToLabelMarkup`); Learn → Math
  lists them, and a command not listed draws as its name. Math uses the vendored Latin Modern
  Math face in `src/web/fonts/`; so do plots, on the drawing and in the
  windows: lone letters in its math italic, words, units, and numbers
  upright, minus signs true (`src/core/math-text.js`). Exports embed the
  face whenever their text is set in it. Persisted/exported text never contains provenance markers.
- A free label's text may mix words and inline TeX (`Edge after $f_s/2$
  delay`, a timing arrow's or span's text too): while it holds two
  unescaped `$` on a line and is not one formula wholly in `$...$`
  (`hasInlineMath`), it draws as math (`LabelInstance#math`, derived, not
  saved), each line's words as `\text{}` in the math face and its `$...$`
  parts as TeX (`inlineMathTex`; `\$` is a dollar sign). A part's or a
  net's label never mixes.

## Linked designs

A part may link loosely to another design of the workspace by name
(`ComponentInstance#link`, [`docs/hierarchy.md`](hierarchy.md)): no
connectivity, and a missing design is just a broken link. The editor peeks at
it in a bubble beside the drawing (`o`) or enters it with a trail back up
(`Alt+↓`/`Alt+↑`); bubbles and the trail are editor state, never saved, but
open bubbles export with the drawing (the design nested as vector SVG,
render.js `extras`).

## Beats

`circuit.beats` holds presentation steps over the one drawing
([`docs/beats.md`](beats.md), `src/core/beats.js`). Beats are view state
only: they list parts and labels to show, dim, or hide, switch positions, and
highlights as changes relative to the previous beat, and never copy or move
geometry; switch positions are kept per phase, so a switch added to a phase
follows its beats. Unmentioned objects show in every beat; wires, junction dots, and
owned labels follow what they join. Edit beats through the `beats.js` helpers,
which keep every other beat's look unchanged. The renderer takes one resolved
beat as `opts.beat`; the beat on screen is editor state and is never saved.

## Connectivity and routing

The model is topological; geometry is a route, not connectivity.

- A net owns terminals, managed branches, explicit junctions, and optional
  name. Crossings do not connect; a solder dot or an explicit wire endpoint
  does. A placed, moved, or pasted part's pin that is on no net and lands on
  the middle of exactly one managed wire tees into it with a junction
  (`Circuit#teeTerminalsOntoWires`); a pin already on a net never does. A
  moved or pasted wire's free end that lands on the middle of exactly one
  other net's wire tees into it the same way (`Circuit#teeWireEndsOntoWires`).
  A lone part placed, moved, copied, or pasted with both series pins free on
  one straight managed segment is spliced into it in series first
  (`Circuit#spliceIntoSegment`). The series pins are both pins of a
  two-terminal part, or the declared in-line pair (`seriesTerminalNames`):
  MOS d/s, BJT c/e, a sum's or multiplier's w/e, a flip-flop's or latch's
  data/Q, a tri-state gate's a/y, a three-input gate's middle input/y, a
  block's left/right midpoints (T12/T10). Whether the splice makes sense is
  the author's call; the other pins stay free. A pasted pin on no net that lands on a
  pasted wire's end joins that wire there (`Circuit#reconnectCoincidentNets`):
  a wire copied without the rest of its net pastes joined to the copied parts,
  as one wire where only two of its pieces meet. A net cut in two, by a
  deleted segment or a splice, is two signals: its name stays with the piece
  whose net label, port, or rail marker gives it, and the others are unnamed
  (`Circuit#_keepSplitNameAtSource`). `route` is a compatibility alias; new
  code uses `paths()` and `wireSegments()`.
- `smartRoute` is grid-based and keeps committed wire at least one cell from
  component bodies, except for the documented shared MOS gate-bus exception;
  from block-diagram and signal-flow parts it prefers two, where a short
  detour allows ([`wiring-architecture.md`](wiring-architecture.md)).
  Terminal escape directions are preferred. Cross-net collinear overlap is a
  Design Check error and is never auto-merged.
- `connect` with three or more MOS gates on one row draws one straight wire
  through the devices, and moves the name of each device it passes one cell off
  the row (`gate-bus-labels.js`). The other pins of the net join that wire.
- Fresh multi-terminal layouts may use the bounded Steiner router; topology
  growth normally appends one branch and preserves existing geometry (an
  editor join to a small net the router drew lays it out fresh,
  [`wiring-architecture.md`](wiring-architecture.md#automatic-routing)). Fixed or
  authored paths change only through an explicit edit, transform, reroute, or
  topology repair.
- Moving, rotating, mirroring, or resizing components reroutes touched managed
  nets whose terminal anchors move, while preserving geometry for touched nets
  whose connected terminals stay put. If all terminals share one displacement,
  translate the net rigidly. Otherwise only the legs at moved terminals change;
  a pin's leg slides along itself or moves sideways by stretching the next
  segment, and a junction travels with the move only when a moved arm cannot
  take it up that way, or when it is on wire selected with the moved parts. Detached moves split selected wire islands
  without moving unselected islands.
- Wire editing is transactional. A click without sufficient movement does not
  mutate the model; invalid overlaps restore the pre-drag document; mouseup or
  Enter creates one history entry.

`evaluate()` / Design Check reports dangling terminals, pins with no wire to
their net, body/wire and label
overlaps, illegal body crossings, diagonal managed wires, off-grid geometry,
and cross-net collinear overlap. Saving does not require a clean report.
The safe repairs -- a fresh reroute, snapping an off-grid part, moving a
crowded label to the nearest clear spot -- are `src/core/tidy.js`; the
editor offers them per issue and as Fix all, and `Shift+T` applies them to
a selection. Anything needing intent (a dangling pin, overlapping parts) is
never guessed.

A pin that parts close in gets no wire, but stays on its net: the analyses
read it as connected. `src/core/unrouted-pins.js` lists such pins, and each
warning reads that list: the text and `warnings` of the command that left one
(`runCommand`), the ring at the pin and the status line in the editor, and
the Design Check error `unrouted-pin`, which offers Reroute. A fresh layout
never replaces a drawing that reaches more pins (`_layoutNetFresh`).

When a drawn branch cannot follow a part that turns, mirrors, or resizes, the
net gets a new layout (`_layoutTurned`), and the action is refused only when
there is none. A move, and a net with authored diagonal wire, keep the refusal.

HTML in a `foreignObject` (math labels, tables) has no `position`, `transform`,
`opacity`, or `filter`: Safari draws such an element at a wrong place and size,
fixed to the screen. Move it with a margin (`mathTableHtml`,
`test/figures.test.js`).
