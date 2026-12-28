/**
 * One source for each shared value: the grid, the ink and palette, the
 * fonts, the shape kinds, the escapes, the label columns. A value written
 * out again elsewhere drifts from its source; these scans fail on one,
 * naming the file and line. Add a new shared value to its source module
 * and to this list.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DARK_EXPORT, DEFAULT_INK, GRID_INK } from '../src/core/style.js';

const ROOT = new URL('..', import.meta.url).pathname;

/** Every source file under src/, but the symbols' own geometry and the example designs. */
function sources() {
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (!['components', 'examples', 'fonts'].includes(name)) walk(path);
      } else if (name.endsWith('.js')) out.push(path);
    }
  };
  walk(join(ROOT, 'src'));
  return out;
}

/** The code lines of a file (comment lines left out), with their numbers. */
function codeLines(path) {
  return readFileSync(path, 'utf8').split('\n').map((text, i) => ({ text, line: i + 1 }))
    .filter(({ text }) => !/^\s*(\/\/|\*|\/\*\*)/.test(text));
}

/** The places `pattern` is written outside its `home` files. */
function strays(pattern, home) {
  const found = [];
  for (const path of sources()) {
    const file = relative(ROOT, path);
    if (home.includes(file)) continue;
    for (const { text, line } of codeLines(path)) if (pattern.test(text)) found.push(`${file}:${line}: ${text.trim().slice(0, 100)}`);
  }
  return found;
}

const RULES = [
  { what: 'the grid (40): use GRID, snap, ceilGrid, floorGrid', pattern: /[*/] ?40\b|\b40 ?\*|grid: 40\b/, home: ['src/core/grid.js'] },
  { what: 'rounding to the grid: use snap, ceilGrid, floorGrid', pattern: /Math\.(floor|ceil|round)\(.*\/ ?GRID\) ?\* ?GRID/, home: ['src/core/grid.js'] },
  { what: 'the ink (#111): use DEFAULT_INK', pattern: /#111\b/, home: ['src/core/style.js'] },
  { what: 'the grid lines\' ink: use GRID_INK', pattern: /#e9e9e9\b/i, home: ['src/core/style.js'] },
  { what: 'the dark export\'s palette: use DARK_EXPORT', pattern: /#161618|#e8e8ec|#2b2b30|#55555a/i, home: ['src/core/style.js'] },
  { what: 'a font name or stack: use the *_FONT_* constants', pattern: /Latin Modern|sans-serif|monospace|system-ui/, home: ['src/core/style.js'] },
  { what: 'the shape kinds: use SHAPE_KINDS, isShapeKind', pattern: /'arrow', 'box', 'line'|kind === 'arrow' \|\| \w+\.kind === 'box'/, home: ['src/core/model.js'] },
  { what: 'an HTML or SVG escape: use escapeSvg, escapeHtml', pattern: /'&amp;'|&lt;'/, home: ['src/core/style.js'] },
  { what: 'base64 of bytes: use bytesToBase64', pattern: /btoa\(/, home: ['src/web/drawing-export.js'] },
  { what: 'a label set by its top-left corner: use placeTopLeft, stackLabels', pattern: /\.w \/ 2\), snap\(.*\.h \/ 2\)/, home: ['src/core/label-column.js'] },
  { what: 'the plot kinds plotFigure draws: use FIGURE_PLOT_KINDS', pattern: /'swing', 'step', 'wave'|'step', 'wave', 'swing'/, home: ['src/core/plot-figure.js'] },
  { what: 'a level in dB: use amplitudeDb, powerDb, dbfs (analysis/frequency.js)', pattern: /(10|20) \* Math\.log10/, home: ['src/core/analysis/frequency.js', 'src/core/calculator.js'] },
  { what: 'phase unwrapping or a response point: use unwrapDegrees, responsePoint(s)', pattern: /> 180\) \w+ -= 360|\* 180\) \/ Math\.PI/, home: ['src/core/analysis/frequency.js'] },
  { what: 'a log frequency grid\'s density: use POINTS_PER_DECADE, logFrequencies', pattern: /pointsPerDecade = \d|PER_DECADE = \d|i \/ pointsPerDecade|i \/ perDecade/, home: ['src/core/analysis/frequency.js'] },
  { what: 'complex arithmetic or Horner: use analysis/complex.js', pattern: /const (cmul|cdiv|cinv|cadd) = |function (cmul|cdiv|cinv|horner)\(|a \* re - b \* im/, home: ['src/core/analysis/complex.js'] },
  { what: 'a dense linear solve: use solveReal, solveComplex (analysis/linear.js)', pattern: /\(a\[pivot\]\[(k|col)\]\)/, home: ['src/core/analysis/linear.js'] },
  { what: 'trimming a polynomial: use trimPolynomial, cleanPolynomial', pattern: /while \(\w+\.length > 1 && (Math\.abs\()?\w+(\.at\(-1\)|\[\w+\.length - 1\])\)? (=== 0|<=)/, home: ['src/core/analysis/tolerance.js'] },
  { what: 'a stability or real-root test: use poleSettles, poleGrows, isRealRoot', pattern: /1 [-+] 1e-9|>= -1e-(9|12)\b|p\.re > 1e-9|\.im\) <= 1e-9/, home: ['src/core/analysis/tolerance.js'] },
  { what: 'a number shown to the reader: use numberText, numberTex, siText, rounded (number-text.js)', pattern: /toPrecision\((2|3|4|5)\)/, home: ['src/core/number-text.js', 'src/core/plot-scale.js', 'src/web/e-series.js'] },
  { what: 'an SI prefix table: use SI_INPUT, SI_SHOWN, shownPrefix (si.js)', pattern: /'-6': |\bu: '[µμ]'|\[1e-6, '|u: -6\b/, home: ['src/core/si.js'] },
  { what: 'the Greek μ for micro: show the micro sign µ (si.js MICRO)', pattern: /μ/, home: ['src/core/si.js', 'src/core/calculator.js', 'src/core/part-value.js', 'src/core/mos-size.js', 'src/core/tex-markup.js'] },
  { what: 'a segment walked a grid cell at a time: use gridSteps (wiring.js)', pattern: /Math\.sign\(\w+\.x - \w+\.x\) \* GRID;/, home: ['src/core/wiring.js'] },
  { what: 'a circuit copied by a JSON round trip: Circuit.fromJSON(circuit.toJSON()) copies it', pattern: /fromJSON\(JSON\.parse\(JSON\.stringify/, home: [] },
  { what: 'fenced code in the notes: use CODE_FENCE, noteCodeLines (notes-code.js)', pattern: /\^(\\s\*)?```/, home: ['src/core/notes-code.js'] },
  { what: 'a quote\'s marks in the notes: use withoutQuote (notes-code.js)', pattern: /\(\\s\*>\)\+/, home: ['src/core/notes-code.js'] },
  { what: 'math in a text: use TEXT_MATH, mathPieces (tex-markup.js)', pattern: /\\\$\(?\[\^\$(\\n)?\]\+\??\)?\\\$(?!\$?\/\.test|\$\/\))/, home: ['src/core/tex-markup.js', 'src/core/tabular.js'] },
  { what: 'text put in a field as typing does: use replaceFieldText (dom.js)', pattern: /execCommand\?\.\('insertText'/, home: ['src/web/dom.js'] },
  { what: 'the MOS part types: use MOS_TYPES (mos-size.js)', pattern: /'nmos', 'pmos', 'nmosb', 'pmosb'/, home: ['src/core/mos-size.js'] },
  { what: 'names in reading order: use compareNames (compare-names.js)', pattern: /localeCompare\([^;]*undefined, \{ numeric: true \}\)/, home: ['src/core/compare-names.js'] },
  { what: 'whether two points are the same place: use samePoint (geometry.js)', pattern: /const \w+ = \(a, b\) => a\.x === b\.x && a\.y === b\.y;/, home: ['src/core/geometry.js'] },
  { what: 'rects nearer than a gap: use rectsNearer (geometry.js)', pattern: /const \w+ = \(a, b, gap\) => a\.x < b\.x \+ b\.w \+ gap/, home: ['src/core/geometry.js'] },
  { what: 'a picture a document keeps: use isImageData, normalizeImage (model.js)', pattern: /base64,\[A-Za-z0-9\+\/\]\+=\*\$/, home: ['src/core/model.js'] },
];

for (const rule of RULES) {
  test(`one source: ${rule.what}`, () => {
    const found = strays(rule.pattern, rule.home);
    assert.equal(found.length, 0, `written out again; ${rule.what}:\n${found.join('\n')}`);
  });
}

/** A custom property's value in one block of style.css. */
function cssVar(block, name) {
  return block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].trim().toLowerCase();
}

/** `#abc` as `#aabbcc`. */
const long = (hex) => (hex.length === 4 ? `#${[...hex.slice(1)].map((c) => c + c).join('')}` : hex).toLowerCase();

test('one source: style.css sets the drawing\'s colors as style.js names them', () => {
  const css = readFileSync(join(ROOT, 'src/web/style.css'), 'utf8');
  const light = css.slice(css.indexOf(':root {'), css.indexOf('}', css.indexOf(':root {')));
  const dark = css.slice(css.indexOf('html.dark {'), css.indexOf('}', css.indexOf('html.dark {')));
  assert.equal(long(cssVar(light, 'svg-ink')), long(DEFAULT_INK));
  assert.equal(long(cssVar(light, 'grid')), long(GRID_INK));
  assert.equal(cssVar(dark, 'paper'), DARK_EXPORT.paper);
  assert.equal(cssVar(dark, 'svg-ink'), DARK_EXPORT.ink);
  assert.equal(cssVar(dark, 'grid'), DARK_EXPORT.grid);
  assert.equal(cssVar(dark, 'svg-dim'), DARK_EXPORT.dim);
});

/** The most lines that the program and its tests can have. A new feature makes
 *  room for itself: remove or merge code. Only the owner raises a limit. */
const SIZE_LIMITS = { src: 134500, test: 62000 };

test('the program and its tests stay below their size limits', () => {
  for (const [dir, limit] of Object.entries(SIZE_LIMITS)) {
    let lines = 0;
    for (const name of readdirSync(join(ROOT, dir), { recursive: true })) {
      if (/\.(js|css|html)$/.test(name)) lines += readFileSync(join(ROOT, dir, name), 'utf8').split('\n').length - 1;
    }
    assert.ok(lines <= limit, `${dir}/ has ${lines} lines, and its limit is ${limit}`);
  }
});
