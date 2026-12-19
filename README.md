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
  <img src="docs/images/editor.webp" alt="The editor shows a two-stage Miller OTA with its loop-gain Bode plot below it. On the right, the small-signal analysis window shows the impedances and the voltage gain as equations.">
</p>

Mosfeteer is a drawing tool for analog circuits and block diagrams. It
can also analyze what you draw: it derives the small-signal equations of
a circuit, and you can put the results on the drawing as plots and
equation tables. Each design has its own notes, so the circuit, its
analysis, and its explanation stay together. The drawings are made for
papers, slides, and design documentation.

## Start

To use the editor without an installation, open
**[ojarvin.github.io/mosfeteer](https://ojarvin.github.io/mosfeteer/)** in
Chrome or Edge and select a folder for your designs. The designs stay on
your computer.

Firefox and Safari cannot write to a folder, so there the designs stay in the
browser's own storage, and you can copy them out as files. On an iPad, open
the page in Safari and tap Share, then Add to Home Screen. Mosfeteer then
works as an app, also without a network.

To install it, and to edit designs from the command line,
you need [Node.js](https://nodejs.org/) 18 or newer. There is nothing else
to install.

```sh
git clone https://github.com/ojarvin/mosfeteer.git
cd mosfeteer
node launch.mjs
```

The editor opens in its own window. On Windows, you can also start it
with a double-click on `Mosfeteer.cmd`. On Linux and
macOS, `node launch.mjs --install` adds Mosfeteer to the application
menu. To use the editor offline without Node.js, copy the folder
[`browser-only`](browser-only) and open its `index.html` in Chrome or Edge.

Each design is one JSON file. By default, new designs go in
`~/Documents/Schematics`, but you can choose another folder.

## Draw

To learn the editor, press `?`. It shows the keys and the tutorials.

You place parts from a list that you can search (`i`), and you connect
them with the wire tool (`w`). The wires stay connected when you move a
part. Transistors, passive parts, sources, op-amps, switches, logic
gates, and block-diagram blocks all have the same drawing style.

Transistors can have sizes, and other parts can have values. You can
show them next to the parts or in a parts table on the drawing. The
sizing window (`Shift+Z`) shows all sizes and values in one table, where
you can edit them.

## Analyze

To analyze a drawing, press `Shift+S` to open the analysis window. Then
select an input and an output, and click **Derive**. The window has five
modes:

| Mode | Result |
| --- | --- |
| Circuit | Gain, impedances, poles, zeros, loop gain, and noise of a transistor circuit, as symbolic equations |
| Signal flow | Transfer functions, step response, root locus, and signal swing of a block diagram, and an optimizer for its coefficients |
| Switched-cap | The exact z-domain response of a switched-capacitor circuit, and the kT/C noise of each switch |
| Logic | The truth table of a logic circuit, and a minimized expression for each output |
| Synthesis | A drawing of minimized gates for a truth table that you type |

**Annotate** puts a result on the drawing as a plot, an equation table,
or the small-signal model. A plot can also show data from a CSV file, so
you can compare the analysis with a simulation or a measurement.

## Clocked circuits

For a switched-capacitor circuit, you draw its clock phases in the timing
diagram window. Then you can step through the phases on the drawing. In
each phase, the switches show as open or closed, and the parts that are
disconnected are dimmed.

<p align="center">
  <img src="docs/images/beats.webp" alt="The editor is in the dark theme and shows a switched-capacitor integrator at its second clock phase. The open switches are drawn open, and the parts that they disconnect are dimmed. A noise table, a timing diagram, and a frequency response are next to the circuit. On the right, the timing diagram window shows each phase as a row of slots and shows which phases must not overlap.">
</p>

## Document

Each design has notes, which you write in Markdown with math. The notes
can mention the parts and nets of the drawing (`@M1`) and link to other
designs (`[[amp]]`).

The notes are also the text of a report. A report is a PDF that looks
like a LaTeX article, with numbered sections, figures from the drawing,
tables, equations, and citations. A design can include the notes of
another design as a section, and that design can include others in turn.
In this way, a block diagram and the designs of its blocks make one
document, and the sections follow the hierarchy of the design. The
[sample report](docs/report-example.pdf) shows the result.

<p align="center">
  <a href="docs/report-example.pdf"><img src="docs/images/report-example.webp" width="420" alt="This is the first page of the sample report, which is about a first-order delta-sigma modulator. The author is Claude, and the page marks the report as a sample document. The page has numbered contents, an introduction with a list, and the start of the section about the loop."></a>
</p>

You can export a drawing as SVG, PDF, or PNG, and the export is cropped
to the drawing. If you set the page guide to an IEEE column, the text in
the export has the correct size for the paper. Each design also keeps a
history of its saves, so you can go back to an earlier version.

## Organize

A part can link to another design, for example an op-amp symbol to its
transistor circuit. `Alt+↓` opens the linked design, and `Alt+↑` goes
back.

The Atlas (`Shift+Backspace`) shows all the designs in a folder on one
sheet, with linked designs near each other. You can search it for a
part, a net, a text, or a `#tag`. When you select a design, lines show
which other designs use it.

<p align="center">
  <img src="docs/images/atlas.webp" alt="The Atlas is in the dark theme and shows a folder of 44 designs on one sheet. A folded-cascode OTA is selected, and lines go from it to the designs that use it.">
</p>

## Development

```sh
npm run serve          # development server at http://127.0.0.1:47280/
npm test               # unit tests
npm run test:browser   # browser tests in headless Chromium
npm run cli -- amp "add nmos M1 --at 120 120"   # edit a design from a script
```

The editor, the CLI, and the HTTP API use the same command language. The
[`docs/`](docs/) folder describes the model, the editor, and each
analysis in detail.

## License

Mosfeteer is released under the [MIT license](LICENSE). The Latin Modern
Math font in `src/web/fonts/` has its own license, the
[GUST Font License](src/web/fonts/GUST-FONT-LICENSE.txt).
