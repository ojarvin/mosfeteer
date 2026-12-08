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

Mosfeteer is a drawing tool for analog circuits and block diagrams. You
draw a circuit, it works out the small-signal equations, and you can put
the results on the drawing next to the circuit. The drawings are made to go straight
into a paper, a slide, or your design notes. A design is a single JSON
file.

## Start

You need [Node.js](https://nodejs.org/) 18 or newer. There is nothing
else to install.

```sh
git clone https://github.com/ojarvin/mosfeteer.git
cd mosfeteer
node launch.mjs
```

The editor opens in its own window. Press `?` there for the list of keys
and the tutorials.

On Windows you can double-click `Mosfeteer.cmd` instead. On Linux and
macOS, `node launch.mjs --install` adds Mosfeteer to the application
menu. Without Node.js, open
[`browser-only/index.html`](browser-only/index.html) in Chrome or Edge
and pick a folder for your designs. Firefox and Safari also work, but
they save each design as a download.

New designs go in `~/Documents/Schematics` unless you choose another
folder.

## Draw

Most drawing is done from the keyboard. `i` opens a search for parts and
`w` starts a wire. When you move a part, only the wires that have to
change are rerouted. The rest stay as you drew them.

Transistors, passive parts, op-amps, switches, logic gates, and
block-diagram blocks all use the same grid and the same drawing style.
You can set transistor sizes and part values on each part, or for all
parts together in the sizing table (`Shift+Z`).

## Analyze

The analysis window (`Shift+S`) has five modes. In each of them you pick
an input and an output and click **Derive**.

| Mode | What you get |
| --- | --- |
| Circuit | Gain, impedances, poles and zeros, loop gain, and noise of a transistor circuit, as equations close to what you write by hand |
| Signal flow | Transfer functions, step response, root locus, and signal swing of a block diagram, with an optimizer for its coefficients |
| Switched-cap | The exact z-domain response of a switched-capacitor circuit and the kT/C noise of each switch |
| Logic | The truth table of a gate circuit and a minimized sum of products for each output |
| Synthesis | Minimized gates for a truth table that you type in |

The symbols in the equations are linked to the parts they come from. When
a result is worth keeping, **Annotate** puts it on the drawing as a plot,
an equation table, or the small-signal model. A plot can also show data
from a CSV file, for example a simulation or a lab measurement, on top of
the analysis.

## Document

Each design has its own notes, written in Markdown with math. In the
notes, `@M1` refers to a part on the drawing and `[[amp]]` links to
another design. You can turn the notes of one or more designs into a PDF
report with numbered figures, equations, tables, and citations.

For clocked circuits there is a timing diagram editor. After you draw the
clock phases, you can go through them one at a time on the drawing. The
switches open and close with the phase, and the parts that are cut off
are dimmed.

You can export a drawing as SVG, PDF, or PNG, and the export is cropped
to the drawing. If you set the page guide to an IEEE column, the text in
the export has the right size for the paper. Each design also keeps a
history of its saves, so you can go back to an earlier version.

<p align="center">
  <img src="docs/images/beats.webp" alt="The editor is in the dark theme and shows a switched-capacitor integrator at its second clock phase. The open switches are drawn open, and the parts that they disconnect are dimmed. A noise table, a timing diagram, and a frequency response are next to the circuit. On the right, the timing diagram window shows each phase as a row of slots and shows which phases must not overlap.">
</p>

The [sample report](docs/report-example.pdf) was made in Mosfeteer from
the report example in Learn. Its authors and references are placeholders.

<p align="center">
  <a href="docs/report-example.pdf"><img src="docs/images/report-example.webp" width="420" alt="This is the first page of the sample report, which is about a first-order delta-sigma modulator. The author is Claude, and the page marks the report as a sample document. The page has numbered contents, an introduction with a list, and the start of the section about the loop."></a>
</p>

## Organize

The Atlas (`Shift+Backspace`) shows all the designs in a folder on one
sheet. You can search it for a part, a net, some text, or a `#tag`. When
you select a design, lines show which other designs use it. A part can
stand for another design, for example an op-amp symbol for its
transistor-level circuit.

<p align="center">
  <img src="docs/images/atlas.webp" alt="The Atlas is in the dark theme and shows a folder of 44 designs on one sheet. A folded-cascode OTA is selected, and lines go from it to the designs that use it.">
</p>

## Development

```sh
npm run serve          # development server at http://127.0.0.1:47280/
npm test               # unit tests
npm run test:browser   # the editor, driven in headless Chromium
npm run cli -- amp "add nmos M1 --at 120 120"   # script a design
```

The editor, the CLI, and the HTTP API all use the same command language.
The [`docs/`](docs/) folder describes the model, the editor, and each
analysis in detail.

## License

Mosfeteer is released under the [MIT license](LICENSE). The Latin Modern
Math font in `src/web/fonts/` has its own license, the
[GUST Font License](src/web/fonts/GUST-FONT-LICENSE.txt).
