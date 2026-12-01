<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo.svg" width="104" alt="">
  </picture>
</p>

<h1 align="center">Mosfeteer</h1>

<p align="center">
  <b>A design notebook for analog circuits.</b><br>
  Draw schematics and block diagrams quickly. Keep the math, the plots, and the notes next to them.
</p>

<p align="center">
  <img alt="Node 18+" src="https://img.shields.io/badge/node-18%2B-3c873a?style=flat-square">
  <img alt="Zero dependencies" src="https://img.shields.io/badge/dependencies-0-4078ff?style=flat-square">
  <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-8a93a3?style=flat-square">
</p>

<p align="center">
  <img src="docs/images/atlas.webp" alt="The Atlas in the dark theme. It shows a folder of 39 designs on one sheet. A folded-cascode OTA is selected. Lines go from it to the designs that use it.">
</p>

Mosfeteer is a drawing tool for analog designers. You can draw a circuit
or a block diagram, analyze it, and write notes about the results. The
drawing is ready for a paper or a slide. Each design is one small `.json`
file.

## Draw

To put a part on the drawing, press `i` and type its name. To draw a
wire, press `w`. When you move a part, the editor routes only the wires
that must change. Transistors, passive parts, op-amps, switches, logic
gates, and block-diagram parts all use the same grid and the same style.

## Analyze

Press `Shift+S` and select an input and an output. The analysis window
has five modes:

- **Circuit:** The gain, the impedances, the poles, the zeros, and the
  noise of a transistor circuit. The results are equations, as you write
  them by hand.
- **Signal flow:** The transfer functions of a block diagram, with the
  step response, the root locus, the swing, and a coefficient optimizer.
- **Switched-cap:** The exact z-domain response of a switched-capacitor
  circuit, with the kT/C noise of each switch.
- **Logic:** The truth table of a drawing of gates, and each output as a
  minimized sum of products.
- **Synthesis:** You type a truth table, and the editor draws the
  minimized gates.

Each symbol in an equation refers to the part that it comes from. You can
plot a result. With one click, you can put the plot or the equations on
the drawing.

<p align="center">
  <img src="docs/images/editor.webp" alt="A two-stage Miller OTA in the editor. Its gain and phase plots are below the schematic. On the right, the small-signal analysis window shows the input and output impedances and the voltage gain as equations.">
</p>

## Document

You can write notes next to the circuit, in Markdown with math. `@M1`
refers to a part on the drawing, and `[[amp]]` is a link to a different
design. You can draw the clock in the timing diagram tool. Then you can go
through the clock one phase at a time. Each phase shows its switches open
or closed, and the parts that are disconnected are dim.

<p align="center">
  <img src="docs/images/beats.webp" alt="A switched-capacitor integrator in the dark theme, at its second phase. The open switches show as open, and the parts that they disconnect are dim. A noise table, a timing diagram, and a frequency response are next to the circuit. On the right, the timing diagram tool shows each phase as a row of slots. It also shows which phases must not overlap.">
</p>

You can export SVG, PDF, or PNG. The frame fits the drawing. If you set
the page to an IEEE column, the text has the correct size. Each design
keeps its own save history.

Your notes can become a report. The report is a PDF with numbered
figures, equations, tables, and citations. It can include the notes of
other designs as sections. [The sample report](docs/report-example.pdf)
is the report example in Learn, made in Mosfeteer. Its authors and
references are placeholders.

<p align="center">
  <a href="docs/report-example.pdf"><img src="docs/images/report-example.webp" width="420" alt="The first page of the sample report, about a first-order delta-sigma modulator. The author is Claude, and the page shows that it is a sample document. It has numbered contents, an introduction with a list, and the start of the section on the loop."></a>
</p>

## Organize

The Atlas, at the top of this page, shows all designs in a folder. You
can search it for a part, a net, or a `#tag`. Select a design to see the
other designs that use it. A part can also represent a different design,
for example an op-amp symbol for its transistor circuit.

## Install

You need [Node.js](https://nodejs.org/) 18 or newer. You do not have to
install other software.

```sh
git clone https://github.com/ojarvin/mosfeteer.git
cd mosfeteer
node launch.mjs
```

The editor opens in its own window. Press `?` in the editor to see all
keys and the tutorials.

- **Windows:** Double-click `Mosfeteer.cmd`.
- **Linux or macOS:** To add Mosfeteer to your application menu, run
  `node launch.mjs --install`.
- **No Node.js:** Open [`browser-only/index.html`](browser-only/index.html)
  in your browser, and select a folder for your designs. Chrome and Edge
  save into this folder. Firefox and Safari save a downloaded copy.

The editor saves new designs in `~/Documents/Schematics`. You can select a
different folder.

## Development

```sh
npm run serve          # dev server at http://127.0.0.1:47280/
npm test               # unit tests
npm run test:browser   # the editor, driven in headless Chromium
npm run cli -- amp "add nmos M1 --at 120 120"   # script a design
```

The editor, the CLI, and the HTTP API use the same command language. The
[`docs/`](docs/) folder describes the model, the editor, and each
analysis.

## License

[MIT](LICENSE). The Latin Modern Math font in `src/web/fonts/` has its own
license, the [GUST Font License](src/web/fonts/GUST-FONT-LICENSE.txt).
