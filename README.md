<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo.svg" width="104" alt="">
  </picture>
</p>

<h1 align="center">Mosfeteer</h1>

<p align="center">
  <b>A design notebook for analog circuits.</b><br>
  Draw a circuit, analyze it, and keep the equations, the plots, and the notes next to it.
</p>

<p align="center">
  <img alt="Node 18+" src="https://img.shields.io/badge/node-18%2B-3c873a?style=flat-square">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-4078ff?style=flat-square">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-8a93a3?style=flat-square">
</p>

<p align="center">
  <img src="docs/images/editor.webp" alt="A two-stage Miller OTA in the editor, with its loop-gain Bode plot below the schematic. On the right, the small-signal analysis window shows the impedances and the voltage gain as equations.">
</p>

Mosfeteer is a schematic editor for analog designers. It derives the
equations of the circuit you draw and keeps them on the page with the
plots and your notes. Figures are ready for a paper or a slide. Each
design is one `.json` file.

## Start

Mosfeteer needs [Node.js](https://nodejs.org/) 18 or newer, and nothing
else.

```sh
git clone https://github.com/ojarvin/mosfeteer.git
cd mosfeteer
node launch.mjs
```

The editor opens in its own window. `?` lists the keys and the tutorials.

- **Windows:** double-click `Mosfeteer.cmd`.
- **Linux or macOS:** `node launch.mjs --install` adds Mosfeteer to the
  application menu.
- **No Node.js:** open [`browser-only/index.html`](browser-only/index.html)
  in a browser and pick a folder for your designs. Chrome and Edge save to
  the folder; Firefox and Safari download a copy.

Designs go to `~/Documents/Schematics` unless you pick another folder.

## Draw

- `i` inserts a part by name, `w` draws a wire.
- A move reroutes only the wires that must change.
- Transistors, passives, op-amps, switches, gates, and blocks share one
  grid and one style.
- `Shift+Z` opens the sizing table: the sizes and values of all parts.

## Analyze

Press `Shift+S`, pick an input and an output, and click **Derive**.

| Mode | Result |
| --- | --- |
| **Circuit** | Gain, impedances, poles and zeros, loop gain, and noise of a transistor circuit, as readable equations |
| **Signal flow** | Transfer functions, step response, root locus, and swing of a block diagram, and a coefficient optimizer |
| **Switched-cap** | Exact z-domain response, and the kT/C noise of each switch |
| **Logic** | Truth table, and a minimized sum of products for each output |
| **Synthesis** | Minimized gates for a truth table you type |

Each symbol in an equation points to its part on the drawing. **Annotate**
puts a plot, an equation table, or the small-signal model on the drawing.
Plots can also show simulation or measurement data from CSV files.

## Document

- **Notes:** Markdown with math. `@M1` links to a part, `[[amp]]` to
  another design.
- **Timing and beats:** draw the clock, then step through its phases. Each
  phase shows its switch states and dims the disconnected parts.
- **Export:** SVG, PDF, or PNG, framed to the drawing. With an IEEE column
  as the page guide, the text comes out at the right size.
- **Reports:** a PDF from your notes, with numbered figures, equations,
  tables, and citations. Notes of other designs can be sections.
- **History:** each design keeps its saves, and you can go back to any of
  them.

<p align="center">
  <img src="docs/images/beats.webp" alt="A switched-capacitor integrator in the dark theme, at its second phase. The open switches show as open, and the parts that they disconnect are dim. A noise table, a timing diagram, and a frequency response are next to the circuit. On the right, the timing diagram window shows each phase as a row of slots, and which phases must not overlap.">
</p>

[The sample report](docs/report-example.pdf) is the report example from
Learn, made in Mosfeteer. Its authors and references are placeholders.

<p align="center">
  <a href="docs/report-example.pdf"><img src="docs/images/report-example.webp" width="420" alt="The first page of the sample report, about a first-order delta-sigma modulator. The author is Claude, and the page shows that it is a sample document. It has numbered contents, an introduction with a list, and the start of the section on the loop."></a>
</p>

## Organize

The Atlas (`Shift+Backspace`) shows a folder of designs on one sheet.
Search it by part, net, text, or `#tag`. Select a design to see which
designs use it. A part can stand for another design, for example an
op-amp symbol for its transistor circuit.

<p align="center">
  <img src="docs/images/atlas.webp" alt="The Atlas in the dark theme. It shows a folder of 44 designs on one sheet. A folded-cascode OTA is selected. Lines go from it to the designs that use it.">
</p>

## Development

```sh
npm run serve          # development server at http://127.0.0.1:47280/
npm test               # unit tests
npm run test:browser   # the editor, driven in headless Chromium
npm run cli -- amp "add nmos M1 --at 120 120"   # script a design
```

The editor, the CLI, and the HTTP API use the same command language. The
[`docs/`](docs/) folder describes the model, the editor, and each analysis.

## License

[MIT](LICENSE). The Latin Modern Math font in `src/web/fonts/` has its own
license, the [GUST Font License](src/web/fonts/GUST-FONT-LICENSE.txt).
