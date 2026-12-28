# Developer Guide

You are improving the application itself: code quality, cohesion, features,
tests, API surface, and the agent-facing documentation. This doc is your
operating manual.

For the **circuit-author** role (drawing circuits), see
[CIRCUIT-AUTHOR.md](./CIRCUIT-AUTHOR.md). For visual quality, see
[style-guide.md](./style-guide.md). For cross-cutting invariants, entry points,
and verification rules, see `AGENTS.md`; exact behavior lives in the source
modules, tests, and focused docs it links.

## Mission

Make Mosfeteer better for the next agent on the same project — and the
one after that. Your work should leave the codebase a little easier to
understand and a little faster to use than you found it.

- **Quality over churn.** Don't rename things for taste. Don't refactor what
  isn't broken. Don't add features nobody asked for.
- **Cohesion over cleverness.** A single, predictable path beats five clever
  ones. When you add a feature, integrate it into the existing command
  language, API, or symbol set — don't fork a parallel interface.
- **Tests travel with code.** A change without a test for the new behavior is
  not done. A change that breaks an existing test is not done.
- **Keep the right source authoritative.** Update `AGENTS.md` when a durable
  cross-cutting invariant changes. Update the relevant source, test, or focused
  doc for symbol, routing, analysis, or editor details; do not duplicate long
  implementation notes in the agent context.

## Architecture

```
src/
├── core/
│   ├── model.js        Circuit, Component, Net, LabelInstance. Pure data + ops.
│   ├── commands.js     Command language (runCommand). One entry point for
│   │                   the editor, the CLI, and any future API.
│   ├── router.js       smartRoute candidates; pin escapes; clearance.
│   ├── wiring.js       Wire geometry, branch joining, normalizePath.
│   ├── wireedit.js     Wire drag/edit primitives.
│   ├── part-moves.js   Nets a set of parts touches; rerouting them after a
│   │                   move or transform (shared by commands and the editor).
│   ├── render.js       SVG renderer (svgString, editorOverlay).
│   ├── figures.js      What the tools drew: one figure each, packed beside the circuit.
│   ├── math-figure.js  A tool's table on the drawing (the windows' Annotate and --annotate).
│   ├── analysis/       The analyses. derive.js runs the small-signal window's
│   │                   derive; annotation-tables.js builds each analysis's
│   │                   table for the drawing, for the windows and the commands.
│   │                   bode-plot.js builds the Bode plots, for the Plots window
│   │                   and analyze bode.
│   ├── components/
│   │   ├── index.js    Symbol registry: getSymbol(type), symbolTypeNames.
│   │   ├── nmos.js …   One file per symbol. Each exports a factory returning
│   │                   { def: { terminals, bbox, graphics, labelOffset, ... } }.
│   │   ├── transformer.js Two inductor coils, the secondary mirrored.
│   │   └── variable.js Composed symbols (variable_resistor/cap/inductor).
│   ├── grid.js         GRID = 40; snap/ceilGrid.
│   ├── label-column.js Labels set by their corner, stacked in a column (legends).
│   ├── geometry.js     bbox/transform helpers.
│   └── style.js        Stroke roles, the ink and palette, every font stack, escapes.
├── server/
│   ├── app.js          Static files + HTTP API (documents, workspace, commands, export).
│   ├── serve.js        Development entry (`npm run serve`).
│   ├── documents.js    Document files: names, atomic writes, listing, browsing.
│   ├── settings.js     data/settings.json: workspace folder and recent files.
│   └── request-guard.js  Loopback Host / same-origin checks.
├── web/
│   ├── persistence.js  Browser adapter over the document API.
│   ├── file-dialog.js  In-app Open / Save as / workspace folder browser.
│   ├── index.html      Single-page app entry.
│   ├── main.js         Editor core: state, undo/redo, render, pointer and keyboard
│   │                   input, selection, transforms, wire tools, boot.
│   ├── editor-state.js The `editor` accessor split-out modules read state through.
│   ├── elements.js     The page's fixed elements.
│   ├── dom.js          `element(tag, props, children)`: one-call DOM building.
│   ├── *-ui.js, …      Features split out of main.js: document-session, analysis-ui,
│   │                   context-menu, side-panel, toolbar-ui, beats-ui, export-ui,
│   │                   copy-paste, insert-menu, label-editor, style-controls, …
│   └── style.css       Layout, dark mode, toolbars.
└── cli/
    └── index.js        Thin HTTP client over the command endpoint.
test/                   Node test runner (`node --test`).
launch.mjs              End-user launcher; Mosfeteer.cmd wraps it on Windows.
guidelines/             Role docs + style guide.
AGENTS.md               Cross-cutting runtime invariants and agent context.
```

### Labels and physical nets

`LabelInstance` has exactly three roles: an owned instance label with an
`owner` refdes and local `offset`; a persistent electrical label with a
`netId`; or a free annotation with neither `owner` nor `netId`. A `netId` is a
physical net identity. Equal canonical names are the deliberate virtual
electrical connection for naming, reporting, and small-signal analysis, while
the physical geometry and terminal membership remain separate. A port's owned
label is its component identity like any other instance label, so ports never
share a name; the port additionally names its net while it is the only port on
it, in both directions.

Use `addNetLabel`, `renameNet`, and `renameNetLabel` for electrical-label and
net-name changes; do not write `net.name` from editor code. Net-label text is
derived from its physical net name, and removing one occurrence leaves the net
and its name intact. Net labels are placed where their box touches their
drawable wire (see `docs/model.md`); the editor's
`l` tool requires an unambiguous physical wire, using one selected/highlighted
net to resolve a crossing. `n` places one free annotation and then
returns to selection; `a` and `b` likewise place one arrow or box annotation.
`b` with a selection instead boxes it one cell out (`src/core/wrap-box.js`, the
`box` command); in the box tool, clicking objects picks them and Enter boxes them.

Selection, movement, deletion, routing, and Check must preserve the role: owned
labels follow components, net labels remain on their paths, and annotations are
independent. Complete copied physical nets carry their net labels through paste
with fresh IDs and translated anchors; a net label must never become an
annotation.

### Three entry points, one command language

`runCommand(circuit, line, io)` in `src/core/commands.js` is the single editing path. The editor command prompt, `window.__run`, CLI, and `POST /api/circuits/<name>/cmd` all call it. Add new commands to `dispatch` and `commandHelp()` so every entry point exposes them.

### State vs. file I/O

`runCommand` accepts an optional `io` object. `writeTextFile` and
`readTextFile` are used by `svg`, `save`, and `load`; nothing in the app
supplies them (the server saves mutated results itself and the CLI is an
HTTP client), so that seam exists only for an embedder that wants local file
I/O. The CLI does the file work on its side: it reads the file a command
names (`annotation dataplot FILE`, `notes load FILE`) and sends it with the
command, which reads it through `io.readDataFile`; it writes `svg FILE`'s
drawing itself. The server never reads a path it is given. `designs` (`{ circuit, name, path, time }`, newest first) is the
workspace's other designs for `report` and `notes check`; the server reads
them only for a batch that runs one of these. PNG export lives in the
browser and `/api/export`, not here.

## Workflow

1. **Read AGENTS.md first.** It identifies the relevant source of truth and the
   invariants that must not be broken.
2. **Read the relevant source.** Don't guess — open the file and the test.
3. **Plan in one paragraph.** "I will change X by doing Y because Z."
4. **Write the test first (or alongside) when adding behavior.**
5. **Run `npm test`** and confirm green before commit. For a browser-visible
   change, also run the browser test files of the area that changed; CI runs
   them all.
6. **Test it in the browser when the change is user-visible.** Add to
   `test/browser/`; see "Browser tests" below.
7. **Update the authoritative doc.** Touch `AGENTS.md` for cross-cutting
   invariants; update focused docs for feature contracts and role-facing
   behavior.
8. **Update guidelines/** if the change shifts role expectations or the style
   guide. A new command goes in CIRCUIT-AUTHOR's command reference; a new
   layout rule goes in style-guide.md.

### When to touch which doc

| Change | Touch |
|---|---|
| Symbol geometry, terminal names, bbox | component definition + component test; update `AGENTS.md` only for a cross-cutting invariant |
| Command language change | `CIRCUIT-AUTHOR.md` command reference + `commands.js#commandHelp()` |
| New HTTP route or CLI flag | `CIRCUIT-AUTHOR.md` (where the user sees it) |
| Routing rule or geometry rule | source + focused routing/style docs; update `AGENTS.md` only for a cross-cutting invariant |
| Workflow / role split change | The relevant role doc |
| Editor hotkey | `main.js`/toolbar help + focused role doc; update `AGENTS.md` only if it affects the shared vocabulary |

## Tests

`npm test` runs the unit tests, `test/*.test.js` (the browser-only build
check included): no browser, no timing, the same result on every run.
`npm run test:browser` runs `test/browser/`, with one file fewer at a time
than the processor has cores. A file whose tests take many seconds of solving
is split so it runs beside the others (`loop-break-*.test.js`). A browser test
waits for what it needs (`h.until`, `h.settle`), never for a set time: the
other files make the machine slower. Tests use plain
`node --test`; no Jest or transpilation. Shared test data lives under
`test/fixtures/`. Read one existing `test/<thing>.test.js` before writing a new one.
The browser rendering benchmark is `test/browser-performance.html`; serve the
repository over HTTP before opening it. `render()` runs on every pointer frame:
helpers it calls must write the DOM only when a value actually changes (a
same-value write still invalidates style or fires observers), and pan/zoom must
stay on the viewport-only path in `renderCanvas` rather than rebuilding the SVG.
Nothing on that path may serialize the document (`snapshot()`) or scan every
net or label per object: cache by `modelRevision` (and `previewRevision`
during a drag) instead, as the dirty dot and the net groups do. To find what
a large drawing pays for, profile it in headless Chromium (CDP `Profiler`).

Add a test for any new behavior, any new command, any new symbol, and any
edge case in `Circuit` that you touch. If a test would be slow, factor the
behavior into a pure helper and test the helper.

When you fix a bug, write the failing test first, watch it fail, then fix.

## Adding a new symbol

1. Create `src/core/components/<name>.js` exporting a factory:

   ```js
   export function my_symbol() {
     return {
       def: {
         refPrefix: 'X',                  // optional; auto-refdes base
         terminals: [
           { name: 'a', x: -80, y: 0,  dir: { x: -1, y: 0 } },
           { name: 'b', x: 80,  y: 0,  dir: { x:  1, y: 0 } },
         ],
         bbox: { x: -80, y: -40, w: 160, h: 80 },
         graphics: [
           // { kind:'line'|'polyline'|'polygon'|'circle'|'text'|'arc', ... }
           // style: 'symbol' | 'wire' | 'emph' | 'ground' | 'supply' | 'LINE' | 'THICK'
         ],
         labelOffset: { x: 0, y: 80 },   // one-square label gap, grid-snapped
         refPos: null,                   // owned label auto-created
       },
     };
   }
   ```

2. Register it in `src/core/components/index.js`.
3. Confirm it appears in `symbolTypeNames()` and `getSymbol(type)`.
4. Add a test in `test/components.test.js` (or a new file): symbol builds,
   `bboxWorld()` correct, terminals snap to grid, instance label auto-creates.
5. Add a browser test in `test/browser/` if the symbol has user-visible
   quirks (e.g. mirror defaults).
6. Update the component test and `style-guide.md` reference table; update
   `AGENTS.md` only if the symbol changes a cross-cutting invariant.

`Circuit.fromJSON` intentionally rejects types absent from the registry: the
model and renderer require a real symbol definition. `npm run serve` runs the
server in Node watch mode, so changing the imported registry restarts it
automatically. A server started with `npm start` or
`node src/server/serve.js` must be restarted after symbol-source changes.

## Adding a new CLI command or HTTP route

The command language lives in `src/core/commands.js`. Every command:

1. Has a parser entry in `dispatch()` that returns `{ text, json, mutated }`.
2. Is documented in `commandHelp()` (which the CLI prints on `help`).
3. Has a test in `test/commands.test.js` covering the happy path + at least
   one error case.

For a **new HTTP route** in `src/server/app.js`, follow the existing patterns
in `handleApi`: parse the URL, validate input (`absolutePath`,
`validDocumentName`), read/write through `documents.js` and
`loadDocument`/`toJSON`, and throw errors with a `status`. Every `/api/*` route
is behind `request-guard.js`; keep static serving limited to `src/web/` and
`src/core/`. Cover routes in `test/server-documents.test.js` with
`test/helpers/server.js`.

For a **new CLI flag**, edit `src/cli/index.js` and update the help text. CLI
flags are the user's only view of the CLI surface — keep them honest.

## Browser tests

What the editor does in a page is tested in `test/browser/`, by
`npm run test:browser` (skipped when no Chromium is found; set `CHROME` to point at one).
`harness.js` starts a server on temporary folders, with a home of its own, and
a headless Chromium on its own debugging port, over one CDP connection. Every
wait in `start()` has a deadline (node:test gives `before` hooks none), a
crashed page fails the call at once, and a failed or ended test file leaves
no server or browser running:

```js
const h = await start({ docs: { amp: amplifier() } }); // fixtures.js
await h.open('amp');
await h.evaluate(`window.__run('add nmos M1 --at 120 120')`);
await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('M1'))`);
await h.stop();
```

Test what the editor does, not its source text. A test never measures the
machine it runs on: it waits for what a step needs, never for a time.

- A state: `h.until(expression)`. A timed-out wait reports the open dialogs
  and the focused element.
- The page caught up after an action (a render, a resize, a layout):
  `h.settle()`, two frames and a task, however long they take.
- The live sync's view of a change on disk: run it to its end with
  `syncActiveCircuit()` (session.test.js's `synced()`) before asserting
  that nothing reloaded.
- A gesture the editor tells apart by time (a right tap from a right hold):
  `h.tap(x, y, { button: 'right' })`, or `h.gesture(steps)` around the
  events, which holds the page's timers until they are all handled. A hold
  waits for its menu with `h.until`.
- A delay the editor sets with `setTimeout` (a hold, a dwell, a message
  that goes after a time): `h.runTimers(ms)` runs now the timers due within
  `ms`, in their order.
- Clicks kept apart so they are not a double-click (the editor times them
  by `Date.now()`): `h.passTime(ms)` moves the page's `Date.now()` on by
  `ms` and runs the timers due in that time.

A fixed `sleep` stays only where a longer wait is always as good: a file on
disk polled from Node, or work in a worker that the page cannot run sooner.
Headless Chromium **never fires a native `dblclick`**: send
`h.mouse('mousePressed', x, y, { clickCount: 2 })`. Each file's `after` stops
the browser before it checks `h.exceptions()`.

A test that watches an animation on its way must not depend on the frame
rate: CI's headless Chromium draws on the CPU, and one frame can take as long
as a whole animation. Step the page's clock instead (atlas.test.js's
`motion()`: 16 ms at each frame drawn, whatever the real time), and try the test against a slow machine with `THROTTLE=8` (the
page's CPU slowed that many times) before pushing. CI runs `npm test` and, at
the same time, the browser tests in four jobs (`--test-shard`). Logic a browser test checks that needs no
page (a layout, a table edit) belongs in a unit test.

## Style & code quality

- **Pure functions where possible.** `Circuit` ops that take a `circuit`
  argument (vs. methods) are easier to test and easier to reason about.
- **Small, named helpers.** If a function fits on one screen and has a name,
  it's done.
- **No defensive `try/catch` around model code.** Errors should bubble — the
  command language surfaces them with file/line context.
- **Comments explain why, not what.** If a comment restates the code, delete
  it. If a comment explains a non-obvious invariant or trade-off, keep it.
- **One style per file.** Match surrounding code; if the file uses tabs,
  use tabs; if `const`, then `const`.
- **One design language for the UI.** `src/web/style.css` `:root` holds
  the tokens every window, view, and control uses: the type scale
  (`--text-xs` ... `--text-2xl`), the radii (`--radius-xs` ... `--radius-lg`,
  `--radius-pill`), the control heights (`--control-h`, `--control-h-sm`),
  `--focus-ring`, `--accent-tint`, `--shadow-window`. Write no literal font
  size, radius, or color in a new rule. The shared patterns: a group's
  heading is the small uppercase section label; a group of fields is one
  bordered, faintly filled box; a segmented control's choice is raised out
  of its track, while a toggle or chip that is on shows accent text on
  `--accent-tint`; a highlighted menu item is a solid accent row; a dialog
  or window ends in a row of plain-word actions (`.dialog-actions`, no
  icons), the default one filled (`.primary-action` or `.confirm-action`).
  A word button in a window's title bar (Clear, Edit, Checkpoint…) is
  `.window-action`, and its close × is titled `Close (<its key>)`. A field
  row is its name, then its control (`.analysis-node`,
  `.signal-flow-source`). A part's type shows by its display name
  (`shortPlacementLabel`), never its type id.
- **Tooltips say what a control is**, then its key: `Notes (Shift+N)`,
  `Save (Ctrl/Cmd+S)`. Add only live information (`Saved · <path>`, a
  value's numbers); how to use it belongs in Learn and the docs. A menu
  item shows its key as `<kbd>` and has no title repeating its text; an
  item that toggles a window has no ellipsis. A placeholder names what
  goes in the field and fits it; the key goes in the title.
- **Hints in windows are one plain sentence**: what to do, not how it
  works. A status-bar mode hint reads `MODE: action · action · Esc exits`.
- **Don't fight `eval`.** It is the single source of truth for "is this
  drawing OK?". Add a new violation category there, don't paper over it in
  the renderer.

## Debugging

- `node --inspect-brk src/server/serve.js` for the server.
- The editor exposes `window.__circuit()` (returns `{ comps, nets, labels }`)
  and `window.__run(cmd)` (returns what the command printed) from the dev
  console.
- `window.__load(state)` overwrites the visible circuit — useful for
  reproducing a bug from a saved `.json` document.
- The browser's revision-aware live sync polls every 500 ms while visible and
  applies changed external saves; see the authoritative behavior in
  `AGENTS.md`.
