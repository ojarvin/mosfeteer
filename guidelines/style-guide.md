# Schematic Style Guide

The visual and electrical standard every Mosfeteer drawing must meet. This is
the canonical source for layout, visual geometry, naming, and label-authoring
rules. `AGENTS.md` records cross-cutting runtime invariants; use the component
definitions and tests for exact geometry and the focused docs for feature
contracts.

Companion docs:

- [CIRCUIT-AUTHOR.md](./CIRCUIT-AUTHOR.md) — the workflow that produces a
  drawing meeting this standard.
- `AGENTS.md` — cross-cutting runtime invariants and agent workflow; the source
  modules and tests are authoritative for exact implementation details.

The reference aesthetic is the **classic textbook look**: ordered transistor
arrays, straight rails, logical signal flow, zero redundant wiring. The
deliverable must also report clean in `eval`.

---

## 1. Goal

- Signals flow **left to right**: inputs in on the left, outputs out on the
  right.
- Rows and columns everywhere; every array, pair, and stack reads at a
  glance.
- Supplies form a **straight horizontal line at the top**, one cell above the
  highest pin that needs one; grounds form a straight horizontal line at the
  **bottom**, one cell below the lowest.
- No overlaps, no stray long wires, no dangling terminals, no redundant
  parallel ground/supply runs. One device, one place, one purpose.
- A successful schematic is **electrically correct, readable, editable, and
  easy to review**. Passing `eval` alone is not sufficient — it doesn't
  check labels, signal-flow sense, or textbook polish.

### 1.1 Universal composition heuristics

When a topology-specific convention is unavailable, prefer the arrangement
that makes the electrical story obvious without relying on text:

- establish a primary reading direction and keep related signal paths
  visually parallel;
- use alignment, repetition, symmetry, and consistent spacing to expose
  functional relationships;
- separate functional blocks with whitespace and reserve corridors for wires,
  labels, and future edits;
- keep the shortest, clearest route for the most important signal paths;
  move a device rather than forcing a long or tangled wire;
- keep bias and reference circuitry visually distinct from the main signal path,
  but close enough that its purpose and controlled devices are easy to relate;
- make boundaries and ownership visible: a component label belongs in open
  space near its component, a port label faces the circuit, and a junction dot
  appears only where nets actually join;
- use names and labels to clarify external intent, not to compensate for an
  ambiguous or poorly routed topology.

These heuristics never authorize inventing electrical connections. If the
requested implementation leaves topology, polarity, biasing, feedback,
rail conventions, or port meaning ambiguous, the author must ask the user
before choosing among materially different circuits.

### 1.2 Visual balance and symmetry

“Pretty” means that the visual hierarchy is intentional, not merely that the
schematic has no errors. Review the whole fitted page as a figure:

- Keep the main signal path visually dominant: it should be the shortest,
  clearest path and should not be forced around secondary bias or feedback
  wiring.
- Balance visual mass around the page center. Avoid putting all large symbols,
  labels, or long routes on one side while leaving a large dead region on the
  other. Move blocks or widen the page rather than filling empty space with
  decorative wiring.
- Use consistent horizontal and vertical lanes. Parallel paths should share
  rows or have deliberate, repeated offsets; unrelated paths should not
  accidentally look like a matched group.
- Preserve symmetry wherever the circuit has a matched relationship:
  differential pairs, current mirrors, complementary devices, repeated stages,
  and cross-coupled structures. Symmetry includes device pitch, terminal rows,
  label clearance, bend positions, and route lengths—not only symbol placement.
  Mirror the passive parts and the sources too, not only the transistors, so
  that both names are on the outside (or both on the inside).
- Place shared circuitry on the true geometric centerline when it is shared by
  matched halves. Keep the centerline visible through the whitespace and do not
  let labels or unrelated routes obscure it.
- Make asymmetry intentional and local. A bias input, supply entry, output
  load, or feedback return may break global symmetry, but it should not make a
  matched structure appear accidentally misaligned.
- Prefer a slightly larger, balanced composition over a compact composition
  with uneven whitespace. Empty space is part of the figure's hierarchy.

As a final visual test, temporarily ignore the labels and ask whether the
device groups, signal direction, symmetry axes, and feedback paths are still
obvious. Then restore the labels and check that they reinforce rather than
compete with that structure.


---

## 2. The 40-grid contract

- The global grid step is `GRID = 40`. **Every** component transform origin,
  every terminal coordinate, and every wire/bend point must be a multiple of
  40.
- Symbol-internal graphics are exempt — symbol bodies sit between
  terminals. You only place *origins* and *terminals*.
- `add --at` / `move` snap automatically, but still use multiples of 40 so
  bbox edges, rails, and wire bends all land on grid lines.
- `eval` reports `gridViolations` for any off-grid origin or terminal. A
  dirty report fails the task.

### 2.1 Airy spacing (avoid crammed schematics)

A professional schematic has room to breathe. Crammed layouts are the most
common readability failure — they look "correct but busy".

- **Use even-cell gaps** (2, 4, 6, 8 … grid cells) between rows and
  columns so shared nodes sit on grid points and the layout reads as
  deliberate. Two cells (80 units) is the minimum vertical gap between
  stacked rows; give differential pairs and mirror pairs a wide horizontal
  pitch (12+ cells) so labels and wires have room.
- **Keep bodies apart**: at least one full empty cell around every device,
  and a wide pitch for matched pairs so each half has its own label space
  and a clean wire corridor.
- **Plan the wire lanes**: after placing devices, every net should have a
  short, straight, unobstructed path. If a wire must detour around a body,
  widen the layout rather than forcing the route.
- **Space stacked elements evenly.** When a junction or solder dot sits
  between two devices in a vertical stack (e.g. a bias reference above a
  current source), center it: the gap from the device above to the dot
  should equal the gap from the dot to the device below (one grid square
  each). A junction glued onto a terminal looks cramped and uneven.
- **When in doubt, space it out.** Extra whitespace costs nothing and
  prevents label collisions and tangled wires. A drawing that is slightly
  large but clearly readable is better than a tight one that is hard to
  follow.
- **Reserve corridors**: after placing devices, mentally walk each wire;
  every net should need only short straight segments through open lanes.
- Verify the result is airy by reviewing the fitted view (`f`), not just by
  a clean `eval`.

### 2.2 Placement planning before wiring

Place the complete component set before drawing any wire. Treat placement as a
topology plan, not as a sequence of local additions:

- Put PMOS devices on deliberate upper rows and NMOS devices on deliberate
  lower rows. Leave a real open corridor between the rows; four grid cells
  (160 units) is a useful starting gap for MOS rows when labels and vertical
  branches must pass between them.
- Use shared columns for stacked devices: align the upper source with the lower
  drain, with a straight wire between them, and all rows at one pitch (§4.4).
- Put differential pairs and matched loads on wide, symmetric pitches. Choose
  the polarity-aware orientation that keeps both input terminals readable from
  the input side; reserve an open centerline for tail/current circuitry and
  balanced junctions.
- Keep bias-generation devices and bias sources in a distinct, compact area
  near the devices they control, without blocking the main signal corridor.
  Keep second-stage devices and output/compensation parts to the right, with a
  clear central corridor for horizontal signal flow.
- Align devices that share a gate net whenever practical. A straight gate bus
  is easier to inspect than several long taps; the documented MOS gate-bus
  exception is a fallback for intentional shared-gate geometry, not a reason to
  compress unrelated rows.
- For a current mirror, align the control terminals on a common row or column
  and orient the diode-connected reference so its gate/drain tie meets the
  control bus through open space. Align mirror outputs with the stages they
  feed; do not make a bias reference leg carry an avoidable long detour.
- Fit and review this placement before routing. If routing later produces many
  failures, move rows/columns and re-review instead of accumulating detours.

This placement pass may be submitted as one batched command request. The
routing pass starts only after the placement review.

### 2.3 Columns and rows

The eye follows a route when parts line up. A part between two columns looks
placed at random, even when no rule of `eval` is broken. So a placement is
two short lists, written before any `add`: the **columns** (x values) and the
**rows** (y values), with equal gaps between them. Every part takes one of
each; an x or a y in neither list is a defect, or a reason to extend the list.

Common to every drawing:

- The main signal path fills the columns from left to right. A part in any
  other row, or in a branch, takes a column the main path already has.
- Parts with the same function share a line: loads one row, input devices one
  row, parallel gains one row, the ports of one side one column.
- Two parts joined by a wire that can be straight have those pins on one x or
  one y. A bend is for a change of row or column, not for a missed alignment.
- **Equal gaps, not equal pitch.** What the eye compares is the empty space
  between drawn edges. Equal center distances leave small parts adrift and
  large ones cramped; equal gaps give the drawing one even weight.
- When adding to a drawing, read its columns and rows from `list` first and
  continue them with the same gaps.

**Transistor schematics.** A column is one drain/source line and a row one
line of devices; §2.2 and §4 say what goes on each. The columns of matched
halves are at equal distances from the centerline. The pitch follows the
circuit (stack pitch, label room), so it is equal within a group rather than
over the whole drawing, and vertical two-terminal parts take the column of the
device they load.

**Block diagrams.** The gap between the drawn edges of neighbors is 4 cells
(160), whatever their size. Each column follows from the one before it:

`x = previous x + half of the previous part + 160 + half of this part`,
rounded up to the grid.

| part | drawn half size |
| --- | --- |
| sum, sampler, dither, tone | 40 |
| gain | 60 |
| quantizer, `1/s` | 80 |
| `tf_z`, `tf_dac`, a wider fraction | 120 |
| `block` | half of its `--size` |
| port (its pin is its edge) | 0 |

So gain to sum is 280, sum to `tf_z` 320, gain to `tf_z` 360. Rows follow the
same way from the half heights of the tallest parts in the two rows; a label
above a part (a sampler's, a quantizer's) counts as part of its height.

| what | where |
| --- | --- |
| main path: ports, gains, sums, blocks | one row, each part the next column |
| a tap, where a wire leaves the main path up or down | the middle of a gap, 2 cells after the part before it |
| the gain in a branch, and the sum at its end | the x of their tap: the branch is one straight line |
| each feedback or feedforward path | a row of its own; short loops nearest the main row, the outer loop outermost |
| a gain or block on such a row | the column of a main-path part, directly above or below it |
| gains into the same sum, or with the same function | one column |
| transfer-function blocks above each other | one column: a feedback row's block goes with a main-path block, not with the gain beside it |
| gains of parallel branches | one row |

A wire that passes a part stays 2 cells away from its drawn edge. A feedback
wire has two bends, one at its tap's x and one at its sum's x.

**System diagrams** of captioned `block` parts keep the same gaps, with:

- A size that fits the caption: width 30 per letter of the longest line + 40,
  rounded up to a multiple of 80. `\n` in `--value` breaks a line. `eval`
  reports a caption larger than its block.
- One size per function; a tall block where many signals enter, a wide bar
  for what many blocks share (supplies, a bus), its ends on the edges of the
  row's end blocks.
- Pins by place: `B1.left`, `B1.top+80` (offset from the side's middle).
- Wire in the direction of the signal, source first: the arrowhead goes into
  the block where the wire ends. Add one for a two-way link (`arrow
  B1.right`), and remove those of supply lines (`arrow B2.bottom off`).

---

## 3. Component reference

Command shape: `add <type> [refdes] [--at X Y] [--rot D] [--mirrorX] [--mirrorY] [--value V]`

`--mirrorX` / `--mirrorY` are **optional**: when omitted, the symbol's own
defaults apply (PMOS source-up, output ports facing right). A flag mirrors the
part from there: `add output --mirrorX` faces left.

| type | terminals | bbox (local units) |
|------|-----------|--------------------|
| resistor / capacitor / inductor / impedance / switch_open / switch_closed | `a` (left) `b` (right) | x:-80..80, y:-40..40; impedance is an 80×40 box labeled `Z_1` |
| diode | `a` (left) `b` (right) | x:-80..80, y:-40..40 |
| transformer | primary `a1` (top) `b1` (bottom) at x:-80, secondary `a2` `b2` at x:80 | x:-120..120, y:-80..80; the inductor's coil turned clockwise on the left and its mirror image on the right, two core lines between them, a polarity dot beside each a-end; drawing only |
| nmos / pmos | `g` (left) `d` (top) `s` (bottom) | bbox x −120..0, y −80..80 (`{x, y, w, h}` = `{-120,-80,120,160}`); drain and source leads end at their terminals and share the wire-cap overlap |
| nmosb / pmosb | `g` (left) `d` (top) `s` (bottom) `b` (channel center) | bbox as nmos/pmos; bulk pin points right with a visible internal path ending at the terminal and sharing the wire-cap overlap |
| npn / pnp | `b` (left) `c` (top) `e` (bottom) | x:-160..0, y:-120..120 |
| current_source / voltage_source | `a` (top) `b` (bottom) | body x:-40..40, y:-80..80; default label center offset x:-80 (bbox edge x:-40) |
| vccs / vcvs | `a` (top) `b` (bottom) | same footprint and label offset as the sources; 80×80 diamond, VCCS with an arrow toward `b`, VCVS with `+` toward `a` and `−` toward `b` inside; gain and control go in the label (`g_m v_{gs}`, `A v_{in}`) |
| ground | `gnd` (top edge) | x:0..80, y:0..120 |
| vcm | `vcm` (top edge) | x:-40..40, y:0..80 |
| supply | `p` (bottom edge) | x:-40..40, y:-80..0 |
| input / output / inputoutput | `p` (circuit side) | boxed port, id label on circuit-outer side |
| comparator / comparator_clocked | `ip` (+, top) `im` (−, bottom) inputs, `o` output; the clocked one adds `clk` at (−200,0), between the inputs | the single-ended op-amp's body and footprint (x:-200..160, y:-120..120) with a comparator mark in the middle: a rising edge crossed by a horizontal threshold line; the clock lead meets the left edge under the DFF clock wedge |
| adc / dac | ADC: `ain` in, `d` out; DAC: `d` in, `aout` out | ADC point-to-flat left-to-right; DAC flat-to-point left-to-right; no bus slash of its own (a bus-named net on the digital pin draws it); centered `ADC` / `DAC` label |
| adc_diff / dac_diff | ADC: `aip` (+, top) `aim` (−, bottom) in, `d` out; DAC: `d` in, `aop` (+, top) `aom` (−, bottom) out | the single-ended body and footprint; the analog pins at y=±40 meet the pointed end's slant, marked `+`/`−` inside like the op-amp's inputs; the label shifts toward the flat side |
| filter_lpf / filter_hpf / filter_bpf / filter_notch | `in` (left) `out` (right), on the box's edge | a block-diagram box x:-80..80, y:-80..80 with the magnitude response sketched inside in straight lines (flat passband, sloped roll-off); refdes `F`, label above |
| gm | `ip` (+, top) `im` (−, bottom) in, `om` (−, top) `op` (+, bottom) out | the fully differential op-amp's pins, footprint, and marks on a blunt trapezoid body (the point cut off by a vertical edge), `gm` inside; refdes `G` |
| `*2_gate` / `*3_gate` logic families | two-input gates use `a`, `b`, `y`; three-input variants use `a`, `b`, `c`, `y` in top-to-bottom order | `*3_gate` keeps the corresponding `*2_gate` body and adds the centered input lead |
| `tristate_inverter` / `tristate_buffer` | `a` / `y` plus bottom `en` input | Exact inverter/buffer body copy with a vertical enable lead at x=0 |
| `mux` | `a`, `b` inputs (to `h` with more), `y` output, bottom `s` select | 80-unit tapered body, six grid squares tall on the input side and four on the output side at two inputs, two squares taller per input more; upright `0`, `1`, … row labels |
| dff family | `D` / `CLK` or `CLKB` inputs, `Q` (and optional inverted `QB`) outputs; no reset, `RST`, or `RSTB` bottom input | 80×160 outlined body with `D` aligned to the D/Q row, a thin rising-edge clock marker, and inversion bubbles on active-low clock/reset and `QB` variants; reset-free variants have no bottom lead; owned component label sits above |
| latch family | `L` / `EN` or `ENB` inputs, `Q` (and optional inverted `QB`) outputs; no reset, `RST`, or `RSTB` bottom input | Same body and footprint as DFFs, with no clock marker and `L` aligned to the enable/output rows; reset-free variants have no bottom lead; owned component label sits above |
| block | `T1`…`T12`, every non-corner grid slot per side | resizable schematic shell (default 160×160) with centered editable caption; selected blocks expose eight resize handles, preserve connected attachment positions where possible, and unused terminals do not fail Design Check |
| chopper | `ip` `im` (top) `op` `om` (bottom), one cell in from each side | a box (default 8×2 cells) with a cross in wire stroke from pin to pin; refdes `CH`, no name label until named; selected, it resizes like a block; analyses read it as a short from each input to the output below |
| signal_sum / signal_multiply | `n`, `s`, `w` inputs and `e` output on the circle at the four cardinal directions | 80×80 signal-flow operator with a 40-unit-radius circle; sum uses a plus mark, multiply uses a × mark, unused terminals do not fail Design Check, and negative routed inputs carry a non-selectable `−` label one cell outward on the pin-entry side |
| sampler | `in` (left) `out` (right) | a sampling switch in a 160×160 footprint: leads to x=±40, an arm from the pivot at (-40,0) rising 40° (the input lead and the arm one stroke in the wire's ink, so the pivot is one mitred corner of the wire's width), and an arc arrow round the pivot across the arm, its filled head toward the contact; its value is the period (`T`), an owned math label three cells above (horizontal flow) or right (vertical), in world terms |
| dither | `out` (right, on the circle) | a source circle r = 40 with a noise squiggle inside; its shape and amplitude in full scale are an owned math label `tri ± 0.5 FS` three cells above (horizontal flow) or right (vertical) |
| tone | `out` (right, on the circle) | a source circle r = 40 with one sine period inside; its amplitude and f/fs are an owned math label `± 0.01 FS, f = 0.37 f_s`, placed as a dither's |
| quantizer | `in` (left) `out` (right) | a block-diagram box x:-80..80, y:-80..80 with a four-step staircase inside; its level count is an owned math label `N = 2` three cells above (horizontal flow) or right (vertical) |

Notes:

- **Two-terminal parts** at `rot=0` point `b` right — the default for a
  horizontal run; their origin is the electrical midpoint and `rot 90` makes
  them vertical.
- **MOS / BJT transistors** at `rot=0` have gate / base on the left and
  drain / collector at the channel origin, source / emitter below it. A
  **PMOS places source-up by default** (source top, drain bottom);
  verify `s` / `d` from the `add` output before wiring.
- Bulk variants add `b` at the channel center `(0,0)`, directed right
  (`dir:{x:1,y:0}`), with a symbol path joining the channel edge to that pin.
  Their owned bulk label is one cell toward the local drain, offset
  `{x:40,y:-40}`; transforms carry that offset toward the semantic drain.
- **Mirroring builds matched pairs**: `--mirrorX` flips the body across the
  gate line so the two halves of a differential pair open like a mirror —
  drains face the shared output rows, sources face the shared tail row.
- **Ground** attaches with `gnd` on its top edge (place it below the net,
  hanging down off the wire). **Supply** attaches `p` on its bottom edge
  (drop it onto the rail above the net). Ports face their `p` into the
  circuit. A rail marker wired straight onto a pin (`g`/`v`, `rail`, the pin
  ring, or a marker dropped on a pin) hangs the way that pin leads out, so a
  ground on a drain points up off the part; a swap between rail kinds keeps
  the direction.
- **Schematic blocks** mix functional abstraction into a transistor-level
  drawing. Double-click the body or its component-row entry to edit the
  centered caption. Their perimeter pins use ordinary schematic wires, and
  the body remains an obstacle for overlap and wire-through checks. Resize a
  selected block with the same eight resize handles as a box annotation; the
  opposite edges stay fixed (hold Ctrl to resize symmetrically about the
  center) or with `resize B1 W H`; touched managed nets are rerouted atomically,
  and the size is persisted per instance. Each side is an even number of grid
  cells, so the block's center origin and every perimeter pin stay on the grid
  after a move or rotation; a resize steps two cells at a time. Connected pins keep their authored
  perimeter positions when the new rectangle can contain them; shrinking
  stops before an occupied pin would be crossed. Terminal names remain stable
  when possible, but the attachment position is the visual invariant.
- Transform order is **mirror → rotate → translate**.

**Spacing**: keep at least one full 40-grid cell between adjacent
footprints. Bbox *edge touches* are legal (the overlap model is strict); a
deliberate touch is how stacks and mirrored pairs share a boundary — never
overlap.

---

## 4. Analog layout discipline

### 4.1 Supplies top rail, grounds bottom rail

- All `supply` symbols go on one line — the **top rail**. All `ground`
  symbols go on one line — the **bottom rail**.
- The outermost pins set the lines: the top rail is one cell above the
  highest pin that needs a supply, the bottom rail one cell below the lowest
  that needs a ground, and neither is farther away. `rail REF.TERM
  supply|ground` (`v` and `g` over the pin) puts those symbols there.
- A pin of a different row has its symbol on the same rail, on the pin's own
  column with one straight wire. Where a part blocks that wire, the symbol
  sits one cell from the pin instead.
- Connect each supply or ground symbol directly to the intended local net.
  Symbols on the same visual rail remain independent: never wire two supplies
  together or two grounds together unless the topology explicitly requires it.
  The symbol is the rail connection; extra rail-to-rail wiring is clutter.
- Only **local** device nets carry real wires: signal flow between gates /
  drains / sources and passives.

### 4.2 Rows and columns

- Place every transistor on a **row / column lattice**. NMOS devices occupy
  the **bottom rows**, PMOS devices the **top rows**. Rows are horizontal
  device lines (same `y`); columns are vertical stacks (same `x`).
- **A row** means devices side by side sharing a gate line. Ask: *which
  nets drive these gates?* Devices whose gates share a bias belong in the
  same row.
- **A column** means **stacking** — devices stacked so the source of the
  upper device and the drain of the lower device sit on the same grid
  line and connect with a straight, minimum-length wire.

### 4.3 Rows: the shared-gate bus

- If several devices carry the **same gate bias**, align them vertically
  (same `y`) and draw **one horizontal wire across the row** connecting all
  their gates.
- With three or more gates, connect them in one command (`connect M1.g M2.g
  M3.g`). The bus runs **straight through** the devices between its ends, and
  the name of each device it passes moves one cell off the gate row, to the
  side of the source. Do not loop the bus around a device.
- Connect a diode-connected device's drain in the same command. Its wire then
  has the one standard shape: a cell out from the drain, across, and onto the
  gate wire.
- The bus may pass *through* a MOS body's
  interior, including a bulk variant, when every MOS gate it crosses belongs
  to the same physical net. The crossing must touch that component's gate
  terminal and follow the gate axis; diode-connected gate/drain terminals and
  a current-source feed may share the net. `eval` and the autorouter recognize
  only this constrained MOS case; never use it for any other net.

### 4.4 Columns: shared source / drain

- When stacking (columns), put the shared terminal pair on one `x`: the upper
  device's lower pin and the lower device's upper pin join with a straight
  wire. Do not let the bodies touch.
- **Stacked transistor rows are at one pitch.** The connections set it: the
  pair of rows that needs the most room gives the distance for the input
  pair, the tail, and the sources. Resistors and other two-pin parts take
  only the distance that their own connections need: six cells between
  centers in series, eight where a wire joins. One busy place never makes the
  rest of the drawing taller; `explain eval` names a band with only wires. The gap between MOS bodies is **two cells**
  (pitch 240) with no tap, **four** (320) where a wire or a port taps a shared
  node, and **five** (360) where a wire also crosses a stacked pair above its
  bias port, as in a folded cascode, or where two nets leave between the
  rows, as the two feedback wires of a bandgap do.
- Turn an op-amp so that the input with the feedback faces the side where the
  feedback wire runs; that wire then does not cross the other input. Nested
  feedback paths are at equal distances, three cells apart.
- `port REF.TERM input|output NAME` puts a port at a pin or on the wire of its
  net, where there is room for it and its name.
- A bias port sits one cell above the middle of the wire between the gates.
- A tie from an upper drain to the lower gates of a cascode mirror runs down
  the center line between the gates. The diode device that biases the cascode
  gates sits on their row, so the bias line is one straight wire.
- A net leaves its column to the side one cell from the drain. Its ports and
  parts (an output, a compensation capacitor) sit on that row. Two nets that
  cross in one corridor take two rows: one cell below the upper drains, and
  one cell above the lower drains.

### 4.5 Differential symmetry

- Differential nets (`INP / INN`, `OUTP / OUTN`, …) must read as **mirror
  images**. The two matched devices go side by side; **one side carries
  `--mirrorX`** so the pair opens like a mirror.
- Choose a pitch that leaves label clearance and puts a 40-grid point at
  the exact symmetry axis. Do not merely place two identical unmirrored
  symbols side by side.
- Align corresponding drain / collector terminals on one row and source /
  emitter terminals on another. Center shared tail / source circuitry on
  the symmetry axis and orient its gate / base toward its bias source.
- Keep the two halves identically oriented except for the intentional
  mirror.
- **Align ports that share a side on one column.** When inputs (or an
  input and the output) both leave the same edge, put their terminals on
  the same `x` so the edge reads as a clean vertical line — e.g. the
  right-hand input and the single-ended output both on the right, aligned.
- For a three-terminal shared node, route to a centered junction, then
  split into balanced left / right branches. The router places a solder
  dot only at that true multi-branch junction — never add one by hand, and
  never expect one at an ordinary bend.

These rules apply equally to NMOS, PMOS, BJT, folded, cascode, active-
load, and complementary differential structures. Change the polarity and
terminal names as needed, but retain equal spacing, matched mirroring,
aligned rows, and centered shared circuitry.

### 4.5b Current mirrors, cascode pairs, and active loads

Use the topology—not a named amplifier—as the source of truth for orientation:

- **A gate-sharing pair faces itself.** Every current mirror, and every pair
  of cascode or bias devices sharing a gate net, is drawn side by side with
  the gates facing each other and joined by one short bus between them.
  This holds for every such pair in the drawing, NMOS and PMOS alike: a
  telescopic stage's PMOS cascodes, NMOS cascodes, and mirror all use it.
- Make the diode-connected reference unmistakable: its gate/drain tie enters
  open space, uses a short direct route, and avoids the body and source
  terminal. A mirror whose diode node is a cascode node (a low-voltage
  cascode mirror) ties that node to the bus; where that tie must cross
  another pair's bus, it crosses once, without a dot.
- Keep the bias reference separate from the main signal path but close to the
  mirror it controls. Preserve equal spacing and label clearance for matched
  devices.

### 4.5c Cross-coupled, fully differential structures

- Maintain consistent mirrored placement through the entire design, not only
  in the input pair or active load. Use one explicit centerline and preserve
  equal device rows, columns, and routing clearances on both sides.
- Choose the gate-facing convention from the topology: same-side gates may
  face each other as a paired bus, while cross-coupled gates must face the
  opposite-side outputs. Do not mix conventions between matched stages.
- Keep equal vertical gaps in stacked devices and align corresponding stack
  boundaries on the same rows.
- Place output ports at the outer routing corners, with enough open space for
  their labels; never let a port label cross a feedback route or device body.
- Both outputs sit on one row, the middle one, each wired straight out from its
  own column to its port. The two crossing wires run one cell above and one
  cell below that row.
- Draw cross-coupling routes as a matched pair. Their horizontal legs must be
  at equal `+/-` grid offsets from the vertical midpoint, with corresponding
  bends and clearances mirrored.
- Final manual cleanup may compress spacing and remove redundant bends, but
  it must preserve symmetry and must not introduce label crossings.

### 4.5d Cross-coupled gate latches

For a visually balanced NOR latch or similar cross-coupled gate pair:

- mirror both gates individually across the horizontal center axis so their
  instance labels face away from the central wiring corridor;
- place the two external input ports on symmetric outer rows;
- determine `Q` and `QB` from the Boolean equations, not from which gate is
  drawn uppermost. Swap output port identities if the initial placement gives
  the opposite polarity;
- use `cross A1 A2 B1 B2` for the crossing. The pins B are the mirror image of
  the pins A, as in `cross M1.g M2.d M2.g M1.d`. It draws an X on the center
  line with no solder dot at its center: 4 by 4 cells when that fits, or flatter,
  as 4 by 2, so the rows keep their usual pitch. It refuses
  when there is no room: put the rows farther apart. From a gate, the X starts
  at the end of the gate wire, with no vertical step;
- `connect`, and a wire drawn in the editor, make this X too when the second
  wire completes the pair: the feedback of two mirrored gates, or two mirrored
  wires of a transistor circuit, as in a cross-coupled pair. Feedback over some
  gates (a non-overlapping clock generator) gets a square X in the middle;
- if a deliberate diagonal fixed span is required, keep it in open space,
  symmetric, and free of solder dots at crossings. Add junction dots only
  where a feedback branch joins its own output wire;
- connect the output ports only after the X is complete when manual routing is
  required. A single multi-terminal autoroute may reduce or reshape the
  intended X.

After manual label edits, verify that the output symbols still have connected
electrical terminals. A visible `Q` or `QB` annotation does not itself connect
to a net; inspect `eval` and confirm the output terminal appears in the
corresponding net branch.

### 4.5e Bias generators

- Draw the bias generator left of the signal path, on the same PMOS and
  NMOS rows and the same supply and ground rails.
- The reference branch (the `I_{BIAS}` current source and the device it
  feeds) is the leftmost column; each following column derives from the
  one before it, so every mirror pair sits side by side, facing (§4.5b).
- A branch is one column: its PMOS on the top row, its NMOS or current
  source on the bottom row, the long drain wire between them carrying the
  bias node, labeled on its vertical run.
- Bias outputs reach the amplifier by net name: the same label on the bias
  wire and on the amplifier's gate stub or bus, rather than long wires
  across the signal path.
- Size each copy as the device it biases scaled by a multiplier at the same
  unit W/L (`size M9 11.5u/1u x4`, `size M10 11.5u/1u x1`).

---

## 5. Geometry and routing

- Place all origins, terminals, labels, and route points on the 40-unit
  grid.
- Keep component bounding boxes separated except for deliberate shared-boundary
  topology such as a stacked device pair.
- Keep wire segments horizontal or vertical by default. Diagonal segments are
  allowed only when they materially clarify a deliberate cross-coupled or
  otherwise topology-specific structure; use them sparingly and symmetrically.
  Do not use diagonals merely to save space. Two nets that change sides in a
  symmetrical circuit (a cross-coupled pair, a mixer quad) are such a case:
  draw them as an X with `cross`.
- Route around component interiors. Boundary-hugging is acceptable where
  the router and evaluator define the boundary as non-interior.
- Prefer short, direct orthogonal routes with few bends, but do not trade away
  readability. Avoid loops and redundant parallel branches; one branch should
  represent one intended connection.
- Use explicit routes for deliberate hand-edited wiring. Do not silently
  replace a user's manual route with a fresh autoroute.
- When moving a component, preserve the existing wire body whenever possible;
  use the editor's connected-move behavior to reroute or translate affected
  connectivity only as required to keep pins attached.
- Avoid wire crossings. If a crossing is unavoidable, make the connectivity
  distinction obvious. A real branching net gets one visible junction dot at
  its actual open-space T/cross junction; an ordinary bend or crossing gets no
  dot, and never add a `solder` component by hand. Two tees are drawn
  without one, as part of the symbols: a MOS gate bus run straight through
  the gates, and a bulk wired straight onto its own transistor's source pin.
- **Treat coincident physical nets as distinct.** Equal net names do not connect
  separate nets. A positive-length collinear overlap between different physical
  nets is an electrical violation, not a junction, and must never be repaired
  by auto-merging. Select or highlight one physical net when coincident
  geometry must be targeted for deliberate repair.
- **Same-net reconnects are normalized at repair boundaries.** When copy/move
  makes endpoint-coincident pieces of one managed net reconnect, positive
  collinear overlap is pruned. Reducer overlap boundaries are not junctions;
  reserve junction dots for actual joined topology.
- **Let wires END at ports; tap loads in open wire.** A port (input /
  output pin) should be a wire endpoint, not a pass-through junction — a
  junction dot directly on a port pin looks bad. Loads and load capacitors
  join the wire at a point between junctions, well clear of the port
  terminal.

### 5.1 Where a route runs

The router finds a legal route; these place it where a person would draw it.
Check each route against them and correct it with `net <id> segment-move`.

- **A wire leaves a pin along its lead.** It runs at least one cell away from
  the body before it turns, and no route point sits on the pin's own column
  (for a pin that points left or right) or row (for one that points up or
  down). A point there makes the wire step out and back, a jog.
- **Pins in line share one trunk.** Pins of one net on one column or row
  that point the same way join each other first, by one straight line a cell
  outside them. The other wires of the net join that trunk, not a pin.
- **A tap joins a straight run at its middle.** A branch leaving a straight
  wire between two pins (a drain-to-drain run in a stack) joins it at the
  grid point midway between the pins, not next to either; the junction then
  reads as the node between the two devices.
- **A run between two parts sits midway between their bodies.** A wire
  passing between two parts runs on the grid line nearest the middle of the
  gap between their bodies: the drawn symbol, not its pin leads (a MOS
  gate's lead is part of the gap, its gate plate is not). Rounding to the
  grid, prefer the side away from the wire's own pin.
- **Feedback goes around.** A wire from a later stage back to an earlier
  one (an op amp's output to its inverting input) runs around the outside
  of the drawing, above the supply bars or below the ground symbols,
  rather than across the stages; it then crosses nothing.
- **Correct by sliding.** Slide the run to its line rather than rerouting;
  the router keeps what was moved by hand.

---

Clipboard images use the same print-ready appearance as file exports: white
paper, no grid, editor overlays, cursor, or pin dots, and the embedded math font
when equations, plots, or parts tables are present. Copy as image renders only the selected objects
(including their owned labels and complete nets), with one grid cell of padding;
with nothing selected it uses the whole drawing. Editor theme and grid settings
remain independent of this appearance.

## 6. Visual structure

Unless circuit convention dictates otherwise, use supplies at the top, grounds or sinks at the bottom, inputs from the left, outputs to the right, grouped active loads/mirrors, and bias inputs near the devices they control. Leave whitespace for labels and future edits; never hide terminals or wires under labels; keep component IDs readable and unique.

For differential or matched structures, apply the full symmetry rules in §4.5: mirror the right-hand device across the vertical center axis, use an even pitch whose midpoint is on the 40-grid, center shared tail/source circuitry there, align corresponding output and shared terminals on common rows, orient bias terminals toward their source, and leave enough pitch for labels and wire corridors. Keep output leads straight where possible and align same-side endpoints. The same visual contract applies across MOS, BJT, folded/cascode, active-load, and complementary pairs: equal halves, one centerline, aligned rows, and centered shared circuitry.

For a three-terminal shared node, route first to a centered junction, then split into balanced left/right branches. Do not let terminal order make the tree asymmetric. Follow the junction rule in §5: multi-branch junctions receive an automatic `solder` component only at the real open-space T-junction; never add one by hand or expect one at an ordinary corner. Keep the shared branch off the terminal row, and never add a dot where different nets merely cross.

---

## 7. Naming

Signal names are lowercase-free, typed signal names with a leading
voltage or current letter and a subscript for the rest: `V_{INP}`,
`V_{INN}`, `V_{BIAS}`, `V_{OUT}`, `V_{DD}`, `I_{BIAS}`, `V_{REF}`. Port
refdes use the plain connectivity form (`VINP`, `VOUT`, `BIAS`), while an
interface pin's auto-named physical net preserves the authored label source
(`V_{INP}`, `V_{OUT}`). A port name must therefore be spellable as a refdes
(letters, digits, and `_`, after `_{...}` markup is flattened); a node that
needs a freer name (`N+`, `CLK/2`) is named with a net label. For digital or
control signals that are not naturally voltages or currents, use a concise
plain name such as `CLK`, `RESET`, or `EN` consistently at both the port and
net level.
Differential suffixes such as `P` / `N` are preferred over mixing them with
`+` / `-` notation. Name nets for their purpose
(`TAIL`, `VSS`, `VDD`, `VOUT`, `DIODE`, `BIAS`) — a net's name appears in
the editor's net list, so it should tell the reader what the node does.

`netId` identifies one physical net and its drawable geometry. Separate
physical nets may share a canonical name for a virtual electrical connection
and logical grouping even without a wire between them; their physical IDs and
drawable geometry remain separate, and small-signal analysis solves the group
as one node.

A port's label is its component identity, so **no two ports may carry the same
name**. Draw the virtual connection on the nets instead: give each node a wire
stub and a net label with the shared name. Renaming a net renames the single
port that names it, so the two never drift apart.

---

## 8. Labels

Use labels for external interfaces and important internal nodes. At
minimum, label:

- every input and output (the port labels);
- bias / reference nodes;
- feedback or mirror nodes when their purpose is not obvious.

**Do not add visible labels to supply or ground symbols unless the user
requests them.** The symbols already communicate their usual meaning.
Supply/ground net names may still be meaningful in the model and net list.
When a visible rail name is explicitly required, use one deliberate label,
not repeated labels on every symbol.

Labels are separate `LabelInstance` objects, not component types. There are
three roles: owned instance labels (`owner` = component refdes, with a local
offset), persistent electrical net labels (`netId` = one physical net), and
free annotations (`owner:null`, `netId:null`, independent text/anchor). Owned
labels identify components; net labels name a physical wire; free annotations
are independent text. Keep free annotations off component bodies and route
paths; net labels belong on drawable wire paths. Free text may run over
several lines, blank ones and indents included; a table (a truth table, a
pin list) reads best left-aligned in the monospace face (`style.mono`).

Use the canonical `addNetLabel`, `renameNet`, and `renameNetLabel` APIs for
electrical labels and net names. Net-label text follows the physical net name;
removing one label occurrence does not remove or rename its net. In the editor,
`l` asks for the names first -- several, separated by spaces,
a bus range spelled out bit by bit (`DOUT[3:0]` places `DOUT[3]` ...
`DOUT[0]`), a comma list (`A,B`) one label for its parallel nets -- and each click on an unambiguous physical wire places the next,
handing back to selection after the last (Enter on an empty field names each
wire after it is clicked instead); at a crossing, select/highlight the
intended net first. `n` likewise asks for its text first, places it
once, and returns to selection; `a` places a multi-point arrow by
clicking vertices, while `b` places one box. The generic insert-menu entry is
also an annotation. A picture pasted onto the drawing (Ctrl/Cmd+V with a PNG,
JPEG, WebP, GIF, or BMP on the clipboard; never SVG, which could carry script)
becomes a box annotation drawing it whole: kept in the document as a PNG,
JPEG, or WebP data URL (scaled to at most 1600 px, 4 MB), resized from its
handles keeping its proportions, and exported with the drawing; linked-design
bubbles leave it out. `Shift+L` draws a non-electrical multi-point line annotation with
rounded caps; its snapped vertices and segments remain editable. Line and
arrow drafts share the wire tool's keys: Enter ends at the cursor, Backspace
removes the last point, Shift locks the current leg orthogonal (as it locks a
move), and each tool places one annotation. An arrow caption
keeps its edge on the arrow start when its text is measured or edited.

A selected box annotation shows the same eight resize handles as a selected
block; Ctrl-dragging a handle resizes symmetrically about the center. The rest
of the outline moves the box (the pointer shows a move cursor), and the box's
text keeps its place relative to the nearest edge or the center. Arrow and line
vertices show drag handles when hovered or selected.

Selection and editing preserve these roles: owned labels follow their
components, net labels remain on their drawable paths, and annotations move
independently. Deleting a net-label occurrence leaves the physical net and its
name intact. Clipboard operations carry net labels only with a complete copied
physical net, using fresh net/label IDs and translated on-path anchors; they
never turn them into annotations.

**No font-12 value / refdes text.** Component identifiers are dedicated
owned label objects. Every labeled symbol, including ports, keeps its
component name and owned label synchronized; an approved virtual connection
may give an interface label a shared net name while preserving its unique
component refdes. Ports auto-create their
identifier label from the refdes (refPrefix `VI` / `VO` / `VIO`, so numeric
defaults use explicit textbook markup such as `V_{I1}`). Do not set component
`value` text to convey names.

Label text supports subscripts with `_{...}` markup (e.g. `C_{GS}`,
`M_{1}`); component names and owned instance labels are synchronized
and unique. Numeric defaults persist explicit markup (`M_{1}`) while the
connectivity id remains `M1`; plain trailing digits are never auto-subscripted.
Label bounds are stable,
grid-snapped, and centered on the anchor for every alignment. Alignment (center
/ left / right) changes only the text position within that box (left edge,
center, or right edge); changing text length may resize the box symmetrically
around the same center. The dimensions and markup metrics are shared with the
inline preview.

**Keep related input/output ports adjacent to their signal endpoints.** Put
inputs on the input side and outputs on the output side. A port sits one
grid cell of wire from the pin it drives, no more. When several ports share
an edge, they share one column: an output tapped from a node lines up with
the input port on its side, its wire as long as that takes.

**Port labels sit one grid square from the port symbol, aligned toward
it.** Left-of-port labels are `align: right`; right-of-port labels are
`align: left`. The label box edge is 40 units clear of the port box —
never overlapping the symbol. Use the same gap and baseline for a related set,
and use `_{...}` subscript markup consistently (`V_{INP}`, `V_{OUT}`).
Horizontal ports are the common case; keep the same one-square rule for any
label near a symbol.

**Edge symbols put their label on the OUTSIDE.** A current source,
capacitor, or other part at the edge of the drawing gets its label on
the outer side (mirror the symbol so the label flips outward). Small
labels need no extra spacing — keep them close to the symbol; only a
wide label or a body on the outer side calls for a bigger gap.

Owned instance labels for passives, macros, and logic default above their
body, with the symbol's own clear-space offset. Keep that placement when
there is room; move or mirror the component only when the surrounding
drawing requires a clearer side.

Do not add extra descriptive text or component values by default. Unless
the user asks for values, sizes, analysis figures, or notes, the only
component text should be the inherent instance label; what the user asks
for goes on through its command (`value`, `size`, `partstable`, `analyze
... --annotate`), never as free text. For mirror-symmetric parts such as
resistors, capacitors, inductors, diodes, and switches, choose the
available mirror / orientation that places the instance label in the
clearest open space. For example, a horizontal resistor with room above
should be mirrored vertically so its label is above the body rather than
below it.

**Clock phases.** A switch shows its phase, not its name: `value S1 $\varphi_1$`,
in math between `$` signs, with `\varphi_1` and `\varphi_2` for two phases that
do not overlap. Use `\varphi`, not `\phi`. A clock or a bias that
goes to devices far apart gets no long wire: one device, such as the tail
transistor, has the input port `CLK`, and the others get a stub with the net's
name, `stub S1.g S2.g --name CLK`, as `Space` draws it in the editor.

### 8.1 Net label placement

Place a net label where a person reading the circuit looks for it:

- **On a bus between a facing pair** (§4.5b): at the bus's center, above it.
- **One centerline.** The labels of a stack's buses and shared nodes sit on
  its symmetry axis, one under another (`V_{TAIL}`, `V_{CP}`, `V_{CN}`,
  `V_{MIR}` all at the center column). A node with a wire of its own on that
  axis is labeled there, rather than on a side tie.
- **Clear of a branch.** On a horizontal wire with a branch leaving its
  center (a tail node fed from above), the label goes on the other side
  (`--side below`).
- **On a long vertical run** (a bias distribution wire), beside it at mid
  height, on the side away from its devices.
- Keep labels off bodies, other labels, and other wires; `eval` reports
  overlaps, the image shows the rest.

### 8.2 Analysis annotations

Keep symbolic-analysis annotations compact and subordinate to the schematic.
The tools place each figure ([`docs/figures.md`](../docs/figures.md)): tables
right of the circuit, the small-signal model and plots below it, clear of the
circuit and of each other; `figures --arrange` packs them again. Use the order `Z_{in}(s)`, `Z_{in}(0)`, `Z_{out}(s)`,
`Z_{out}(0)`, `A_v(s)`, `A_v(0)`, poles, zeros, assumptions; omit rows that add
no information. AC rows, poles, and zeros appear only when reactive terms
remain after cancellation.

Prefer a proven expression that exposes the circuit's stages and loading:
signed effective transconductance times parallel output impedances, and a
product of gains at independent internal signal boundaries. Preserve finite
load and degeneration terms unless an explicit assumption removes them.
Use the shared MathML renderer in both the report and schematic annotations
so fractions, subscripts, and parallel operators appear as mathematical notation.
Feedback and reciprocal loading prevent an independent-stage split. Order powers of `s` from
highest to lowest, combine repeated factors as powers, keep useful common
factors in frequency expressions. Flatten small resistive branch sums, place
each transistor’s `g_m r_o` factors together, and remove redundant parentheses.
Compose nested fractions into one numerator and denominator, including
reciprocal sums in Miller identities. Keep proven parallel impedances intact.
Put all multiplying pole/zero factors in the numerator of the fraction.
Measure individual MathML lines and convert padding to screen units; do not
measure full-width multiline wrappers. Ignore sub-pixel measurement noise at
grid boundaries so label edges and fraction centerlines stay fixed across
zoom and reload. Persist the measured even-grid math footprint so the first
frame after loading uses the same aligned box. List only assumptions that change a
displayed equation, including any applied Miller modeling transform. Keep
DC-conducting feedback in the solved model and expose its verified compact
relations; do not invent resistor-loading or feedthrough assumptions. The complete exact result remains in the analysis report,
not as extra prose on the drawing.

---

## 9. Electrical correctness

- Implement the requested topology, not merely the requested component
  count.
- Use meaningful net names such as `VDD`, `VSS`, `VIN+`, `VIN-`, `OUT`,
  and bias names where they clarify intent.
- Connect every device terminal required by the topology.
- Leave only intentional external terminals dangling, and label them.
- Use the correct device polarity and orientation. For example, the
  default PMOS orientation has source up and drain down.
- Make current mirrors, diode connections, differential pairs, and tail
  sources visually and electrically unambiguous.

---

## 10. Verified micro-examples

These short command sequences build the core patterns. Verify with
`eval` after each, then fit the view (`f`).

### Mirrored differential pair (shared sources on the center column)

```sh
node src/cli/index.js <circuit> clear
node src/cli/index.js <circuit> "add nmos M1 --at 0 0"
node src/cli/index.js <circuit> "add nmos M2 --at 480 0 --mirrorX"
node src/cli/index.js <circuit> "connect M1.s M2.s --name TAIL"
```

The two sources align on one row and connect through a centered tail or
junction; `M1.d` and `M2.d` sit on one shared row for the load / output wiring.
Give the pair enough pitch for clean label space.

### Vertical stack (shared source / drain on one grid line)

```sh
node src/cli/index.js <circuit> "add nmos M1 --at 0 0"
node src/cli/index.js <circuit> "add nmos M2 --at 0 160"
node src/cli/index.js <circuit> "connect M1.s M2.d --name N"
```

`M1.s` and `M2.d` coincide; bboxes touch along the shared boundary. Extend
the column by adding the next device one symbol height (160 for MOS)
below.

### Supplies and grounds

```sh
node src/cli/index.js <circuit> "rail M3.s supply"
node src/cli/index.js <circuit> "rail M4.s supply"
node src/cli/index.js <circuit> "rail M1.s ground"
node src/cli/index.js <circuit> "rail M2.s ground"
```

M3 and M4 are the highest parts and M1 and M2 the lowest, so these set the top
and the bottom rail. A pin on a different row has its symbol on the same rail
(`add supply VDD3 --at X Y`, then `connect`). There is **no net between them** — each icon connects to its
own local physical net. Do not add visible `VDD` or `VSS` text unless requested;
the symbols provide that visual convention. If a visible rail name is requested,
use one deliberate label rather than labeling every icon.
---

## 11. Evaluation checklist

Run after each meaningful mutation or milestone, and before reporting success:

```sh
node src/cli/index.js <circuit> eval
```

**Treat any of these as a defect unless explicitly justified:**
- diagonal segments used without a clear cross-coupled or topology-specific
  purpose
- `unconnectedTerminals` — dangling pins that aren't intentional ports
- `unroutedPins` — a pin is on a net, but no wire of the net reaches it:
  move a part, then reroute the net with `tidy` or `fix`
- `overlappingBBoxes` — bodies intersect
- `gridViolations` — origin or terminal off the 40-grid
- `wireThroughBBoxes` — a wire runs through a body interior

`eval --json` gives the machine-readable report. `explain eval` also lists what
makes a correct drawing hard to read: wires through texts, parts almost in
line, small steps, many bends, and nets that cross two times. Correct these too.

`eval` reports electrical connectivity and wire geometry separately from label
placement. Check also reports label/component and label/label overlaps; label
boxes remain soft routing obstacles, so they steer routes but do not block a
connection. In addition to `eval`, verify:

- every terminal's world position appears in some net `branch` (a 3+
  terminal net stores one polyline per arm; `route` is only the first);
- no label box overlaps a component bbox (or another label box) — check
  the label bboxes against the component bboxes, since a moved part can
  land on an instance label.

Then inspect the SVG or browser view. Check that the visual interpretation
matches the electrical netlist, especially at coincident terminals and
multi-terminal junctions.

---

## 12. Review standard

The final result should let another engineer answer these questions
without opening the JSON:

1. What is the signal flow?
2. Which nodes are inputs, outputs, supply, ground, and bias?
3. Which devices form each functional block?
4. Are mirrored or diode-connected devices oriented correctly?
5. Can the design be modified without first untangling the wires?

If any answer requires reading the netlist, the drawing isn't done yet.
