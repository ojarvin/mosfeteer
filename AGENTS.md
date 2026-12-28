# Mosfeteer — agent context

Mosfeteer is a zero-dependency, Node 18+ schematic editor. It stores a
connectivity model and renders it as SVG. The repository is `ojarvin/mosfeteer`;
`origin` uses HTTPS.

## Choose a role first

- **Developer:** improve the application, tests, APIs, or documentation. Read
  [`guidelines/DEVELOPER.md`](guidelines/DEVELOPER.md).
- **Circuit author:** create, revise, analyze, or document a drawing in the running editor. Read
  [`guidelines/CIRCUIT-AUTHOR.md`](guidelines/CIRCUIT-AUTHOR.md). Do not inspect or modify
  application source, tests, or configuration in this role.

Both roles follow [`guidelines/style-guide.md`](guidelines/style-guide.md).
This file is the short list of cross-cutting invariants. The full contracts
live in the focused docs below and, exactly, in the source and its tests;
read the one for the area you change before changing it.

| Area | Contract |
| --- | --- |
| Symbols, labels, nets, rendering, routing | [`docs/model.md`](docs/model.md) |
| Editor, persistence, keys, windows | [`docs/editor.md`](docs/editor.md) |
| Small-signal analysis | [`docs/symbolic-analysis.md`](docs/symbolic-analysis.md), [`docs/topological-small-signal.md`](docs/topological-small-signal.md); the open engine plan [`docs/small-signal-engine-plan.md`](docs/small-signal-engine-plan.md) |
| Signal-flow analysis, swing, optimizer | [`docs/signal-flow-analysis.md`](docs/signal-flow-analysis.md) |
| Switched-capacitor analysis | [`docs/switched-cap-analysis.md`](docs/switched-cap-analysis.md) |
| Logic analysis and synthesis | [`docs/logic-analysis.md`](docs/logic-analysis.md) |
| Wiring internals | [`docs/wiring-architecture.md`](docs/wiring-architecture.md) |
| Beats, linked designs, Atlas | [`docs/beats.md`](docs/beats.md), [`docs/hierarchy.md`](docs/hierarchy.md), [`docs/atlas.md`](docs/atlas.md) |
| Notes, reports, save history | [`docs/notes-and-history.md`](docs/notes-and-history.md) |
| Annotated figures, their placement | [`docs/figures.md`](docs/figures.md) |
| Arrange like (topology recognizer) | [`docs/arrange.md`](docs/arrange.md) |

## Repository map

- `src/core/` — pure model, symbols, geometry, routing, rendering, and
  symbolic analysis.
- `src/server/` — loopback HTTP server, document I/O, settings, and export.
- `src/web/` — browser editor, persistence adapter, interaction, and styles.
- `src/cli/index.js` — thin HTTP client for scripted editing.
- `browser-only/` — the generated single-folder build (`npm run browser-only`);
  CI publishes it at <https://ojarvin.github.io/mosfeteer/> after a push to
  `main` passes the tests.
- `test/` — Node test suite.
- `guidelines/` — role and visual-quality instructions.
- `docs/` — focused contracts and architecture.
- `launch.mjs`, `Mosfeteer.cmd` — launcher and its Windows double-click wrapper.

```sh
npm test                         # unit tests and the browser-only build check (under a minute)
npm run test:browser             # the browser tests, some files at a time (CI runs both)
npm run serve                    # watch server at 127.0.0.1:47280
npm run browser-only             # regenerate browser-only/
curl 127.0.0.1:47280/api/symbols.svg  # every symbol, drawn live (also Learn → Symbols)
npm run cli -- amp "add nmos M1 --at 120 120"
node launch.mjs <folder-or-file> # launch with a workspace or document
```

There are no npm dependencies. `data/` and `node_modules/` are runtime/local
state and are ignored. Documents are portable `<name>.json` files; do not add
personal documents or generated server state to the repository.

## Invariants

**Model.** `GRID` is 40: component origins, terminals, wire points, and
persisted label anchors are on it. Transforms are origin-anchored and pure
(`r` clockwise, mirrors on world axes); a symbol's `defaultMirrorX/Y` applies
only when the option is omitted, so the CLI omits mirror flags the user did
not give. Symbols live in `src/core/components/` (registry `index.js`); the
routing-sensitive terminal table is in `docs/model.md` and a geometry change
needs a symbol test.

**Connectivity is topological.** Geometry is a route, not connectivity.
Crossings never connect; a solder dot (three or more arms) or a wire endpoint
does. Labels never create connectivity, and physical net IDs stay separate
when equal names make a virtual connection. Edit names through
`addNetLabel`, `renameNet`, and `renameNetLabel`, never `net.name`. Component
names and owned labels are one unique identity; a rejected duplicate never
mutates the circuit. Interactive shorts of differently named nets ask in one
picker; scripted commands never prompt and record a `netNameWarnings` entry.

**Routing preserves authored geometry.** Committed wire keeps a cell clear of
bodies; moves reroute only the legs that must change; wire edits are
transactional (one undo entry, invalid drops restore). Cross-net collinear
overlap is a Design Check error and is never auto-merged. Tidy repairs
(`src/core/tidy.js`) never guess intent.

**Rendering.** Annotations draw under wires, parts and labels above;
`drawOrder` reorders only within a category, except that a chopper sent to
the back (`ComponentInstance#behindWires`) draws under the wires, which may
then cross it. Exports frame the ink
(`Circuit#inkBounds`). Persisted or exported text never carries provenance
markers.

**Analysis.** The small-signal GUI calls
`adaptCombinedReport(analyzeSmallSignalV2(...))`; every transfer function
and noise column comes from the one MNA solve; ambiguous selections return a
diagnostic, never a guess. Signal-flow, switched-capacitor, and logic
analysis refuse rather than guess too. Every analysis reads
`analyzedCircuit(circuit)`: a drawing-only part
(`ComponentInstance#drawingOnly`, such as a placed small-signal model) is
drawn and checked but never analyzed. A window never draws on its own: a
plot, an equation table, the model, or the timing diagram goes on the
drawing only by its Annotate, or by the command's `--annotate` (`analyze
model`, `timing`), which writes the same table through the same builder
(`src/core/analysis/annotation-tables.js`, `src/core/math-figure.js`); a
timing diagram, once drawn, then follows its editor. An edit that leaves
`analysisSignature(circuit)` unchanged (a table, a label, a move, a
drawing-only part) leaves derived equations current. What a tool draws is one figure (`figure` identity,
`src/core/figures.js`): annotating again updates it in place, never adds a
second. The timing is document data
(`Circuit#timing`) that the analyses and beats read. Analysis settings and slider values are document data
(`Circuit#analysisValues`): a change is `markSettingsChanged`, saved but never
stale, one undo entry per finished adjustment.

**Editor state.** `runCommand(circuit, line, io)` (`src/core/commands.js`) is
the one command language for the prompt, `window.__run`, the CLI, and the
HTTP API; a new command goes in `dispatch()` and `commandHelp()` with a
success and an error test. Beats, peek bubbles, and the trail are view
state, never geometry. What the windows show (`Circuit#windows`), the
sketch (`Circuit#sketch`, marker strokes nothing but the renderer reads),
and the save history (`Circuit#history`) are saved with the design but
never make it unsaved and survive undo; the notes (`Circuit#notes`) are settings-like
document data. Feature
modules reach editor state through `editor` (`editor-state.js`) and import
`main.js` only as `./main.js`.

**One source for each shared value.** A value or rule used in more than one
place is defined once and imported: the grid (`GRID`, `snap`, `ceilGrid`,
`src/core/grid.js`); the ink, the grid's ink, the dark export's palette,
every font name and stack, and the HTML/SVG escape (`src/core/style.js`,
which `src/web/style.css`'s `--svg-ink`, `--grid`, and dark palette
match); the shape kinds (`SHAPE_KINDS`, `isShapeKind`, model.js); a label
set by its corner or stacked in a column (`placeTopLeft`, `stackLabels`,
`labelsCorner`, `src/core/label-column.js`); names in reading order
(`compareNames`, `src/core/compare-names.js`); points and rects compared
(`samePoint`, `rectsNearer`, `src/core/geometry.js`); SI prefixes and the micro
sign µ (`src/core/si.js`); a number shown to the reader
(`numberText`, `numberTex`, `siText`, `src/core/number-text.js`); and in
the analyses complex arithmetic (`complex.js`), dense solves
(`linear.js`), frequency grids, dB and response points (`frequency.js`),
named tolerances and the stability tests (`tolerance.js`), and a refusal's
shape (`analysisFailure`, `shared.js`), all in `src/core/analysis/`. Before writing a helper, a
literal color, font, or a multiple of 40, search for the existing one;
give a new shared value a named constant in its module.
`test/single-source.test.js` fails on one written out again and names the
line; add each new shared value to it. A lookup in a loop over the
drawing groups its labels once (by `parent`, `owner`, `netId`) rather
than scanning them per item.

**Persistence.** The server serializes load/run/save per document and writes
atomically; `src/server/documents.js` and `src/web/persistence.js` are the
boundary. A window never overwrites a file changed since the version it is
based on (a command, another window) without asking: its writes send that
revision, and the server refuses a stale one. Only `.json` files that load as a design join a workspace. Every
writer of a document file passes it through `settledHistory`
(`src/core/save-history.js`) with the file's previous contents, so its save
history follows the drawing; only the editor's Save adds a save point.

## Workflow

- Read the relevant guideline, doc, source module, and tests first.
- Every behavior change gets a focused test; `npm test` must pass. For a
  browser-visible change, run only the browser test files of the area that
  changed (`node --test test/browser/touch.test.js test/browser/phone*.test.js`)
  and leave the full `npm run test:browser` to CI, which runs it on a pull
  request and on `main`. Run it all here only for a change to `harness.js` or
  `fixtures.js`, or when asked. Say which browser files you ran.
- `src/` and `test/` have a size limit in lines (`SIZE_LIMITS`,
  `test/single-source.test.js`). A new feature makes room for itself: look
  for code to reuse, merge, or remove first. Only the owner raises a limit;
  ask, never raise it to pass.
- Rebuild `browser-only/` (`npm run browser-only`) and commit it with the
  change; `test/browser-only-build.test.js` fails on a stale build.
- Browser-visible changes get a test in `test/browser/` (its `harness.js`
  isolates ports, folders, and home) that drives the editor rather than
  reading its source; stop only processes you started (never a broad
  `pkill`). `window.__circuit()`, `window.__run(command)`, and
  `window.__load(state)` serve isolated verification.
- User help lives once, in Learn's guides (`src/web/guides.js`), each tool
  window's ? opening its own; `docs/` is for agents and never duplicated
  there. A change to a window's controls, keys, or syntax updates its
  guide; `test/guides.test.js` fails on a control, key, figure target, or
  example the program no longer has, and on a window without a guide.
- GUI text (guides, keymap, tips, tutorials, hints, messages), code
  comments, and commit messages follow ASD-STE100 Simplified Technical
  English: one instruction per sentence, at most 20 words in a step and 25
  in a description, active voice, the articles kept, no "since", "may",
  "should", "while", "would", "once", or "every". `test/guides.test.js`
  holds the guides to it; `test/ste-language.test.js` holds the words of
  the comments, messages, and HTML in `src/` and `launch.mjs`.
- Update this file only for durable cross-cutting invariants; put feature
  contracts in the focused docs and implementation facts in source and
  tests. Remove stale prose instead of appending.
