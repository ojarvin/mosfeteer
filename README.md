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

Mosfeteer is a drawing tool for analog designers. You draw a schematic or
a block diagram, and the editor derives its equations. The drawing is
ready for a paper or a slide. Each design is one small `.json` file.

## Start

You need [Node.js](https://nodejs.org/) 18 or newer. Mosfeteer has no
other dependencies.

```sh
git clone https://github.com/ojarvin/mosfeteer.git
cd mosfeteer
node launch.mjs
```

The editor opens in its own window. Press `?` to see all keys and the
tutorials.

- **Windows:** Double-click `Mosfeteer.cmd`.
- **Linux or macOS:** Run `node launch.mjs --install` to add Mosfeteer to
  the application menu.
- **No Node.js:** Open [`browser-only/index.html`](browser-only/index.html)
  in a browser, and select a folder for your designs. Chrome and Edge save
  into the folder. Firefox and Safari download a copy.

The editor saves designs in `~/Documents/Schematics`. You can select a
different folder.

## Draw

- Press `i` and type the name of a part to put it on the drawing.
- Press `w` to draw a wire.
- When you move a part, the editor routes only the wires that must change.
- Transistors, passive parts, op-amps, switches, logic gates, and blocks
  use the same grid and the same style.
- The sizing window (`Shift+Z`) shows the sizes and the values of all
  parts in one table.

## Analyze

Press `Shift+S`, select an input and an output, and click **Derive**.

| Mode | Result |
| --- | --- |
| **Circuit** | The gains, impedances, poles, zeros, loop gain, and noise of a transistor circuit, as equations that you can read |
| **Signal flow** | The transfer functions of a block diagram, its step response, root locus, and swing, and a coefficient optimizer |
| **Switched-cap** | The exact z-domain response of a switched-capacitor circuit, and the kT/C noise of each switch |
| **Logic** | The truth table of a gate circuit, and each output as a minimized sum of products |
| **Synthesis** | The minimized gates for a truth table that you type |

Each symbol in an equation refers to the part that it comes from. With one
click, a plot, an equation table, or the small-signal model goes on the
drawing. A plot can also show the traces of a simulation or a measurement
from a CSV file.

## Document

- **Notes:** Write notes in Markdown with math. `@M1` refers to a part,
  and `[[amp]]` is a link to a different design.
- **Timing and beats:** Draw the clock in the timing diagram. Then step
  through its phases. Each phase shows its switches open or closed, and
  dims the parts that are disconnected.
- **Export:** Export SVG, PDF, or PNG. The frame fits the drawing. Set the
  page guide to an IEEE column to get the correct text size.
- **Reports:** Make a PDF from your notes, with numbered figures,
  equations, tables, and citations. A report can include the notes of
  other designs as sections.
- **History:** Each design keeps its save history. You can go back to an
  earlier save.

<p align="center">
  <img src="docs/images/beats.webp" alt="A switched-capacitor integrator in the dark theme, at its second phase. The open switches show as open, and the parts that they disconnect are dim. A noise table, a timing diagram, and a frequency response are next to the circuit. On the right, the timing diagram window shows each phase as a row of slots, and which phases must not overlap.">
</p>

[The sample report](docs/report-example.pdf) is the report example in
Learn, made in Mosfeteer. Its authors and references are placeholders.

<p align="center">
  <a href="docs/report-example.pdf"><img src="docs/images/report-example.webp" width="420" alt="The first page of the sample report, about a first-order delta-sigma modulator. The author is Claude, and the page shows that it is a sample document. It has numbered contents, an introduction with a list, and the start of the section on the loop."></a>
</p>

## Organize

The Atlas (`Shift+Backspace`) shows all designs in a folder on one sheet.
Search it for a part, a net, a text, or a `#tag`. Select a design to see
the designs that use it. A part can represent a different design, for
example an op-amp symbol for its transistor circuit.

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
