/**
 * Short TeX as plot and label markup (`_{}`, `^{}`, letters and symbols as
 * characters), for the texts drawn without a math typesetter: a plot's axis
 * titles and marker labels, menus, messages. Imports nothing, so the model
 * and the plot modules can use it alike.
 */

/** Math in a text: `$$...$$` (group 1), or `$...$` in a line (group 2).
 *  A `\$` is a dollar sign, and so is one with a digit after it as the close:
 *  `$5 and $6` is two prices. */
export const TEXT_MATH = /\$\$([^$]+)\$\$|(?<![\\$])\$([^$\n]+)\$(?!\d)/g;

/** A script without braces takes the whole run after it, as the analyses
 *  read a name: `V_out` is `V_{out}`. */
export const bracedScripts = (text) => String(text).replace(/([_^])([A-Za-z0-9]+)/g, '$1{$2}');

/** `text` as its pieces in order: `{ tex }` for math, `{ text }` between. */
export function mathPieces(text) {
  const source = String(text ?? '');
  const pieces = [];
  let last = 0;
  const plain = (end) => { if (end > last) pieces.push({ text: source.slice(last, end).replace(/\\\$/g, '$') }); };
  for (const match of source.matchAll(TEXT_MATH)) {
    plain(match.index);
    pieces.push({ tex: match[1] ?? match[2] });
    last = match.index + match[0].length;
  }
  plain(source.length);
  return pieces;
}

/** Strip the common inline/display math delimiters from an equation label.
 * The delimiters are retained in the editable source so users can see and
 * continue editing ordinary TeX, but never become visible glyphs. */
export function stripMathDelimiters(value) {
  const source = String(value ?? '').trim();
  if (source.length >= 4 && source.startsWith('$$') && source.endsWith('$$')) return source.slice(2, -2).trim();
  if (source.length >= 2 && source.startsWith('$') && source.endsWith('$')) return source.slice(1, -1).trim();
  return source;
}

// TeX sets lowercase Greek in math italic (an <mi> default) and uppercase
// Greek upright, which needs the explicit variant.
export const GREEK_LOWER = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', varpi: 'ϖ', rho: 'ρ',
  varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ', phi: 'ϕ',
  varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
};
export const GREEK_UPPER = {
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
  Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

/** TeX's symbol commands that read as one character. */
export const TEX_SYMBOLS = {
  parallel: '∥', cdot: '·', times: '×', pm: '±', mp: '∓', div: '÷',
  infty: '∞', approx: '≈', le: '≤', ge: '≥', leq: '≤', geq: '≥', neq: '≠', ne: '≠', to: '→', gg: '≫',
  ll: '≪', equiv: '≡', propto: '∝', partial: '∂', sim: '∼', lesssim: '≲', gtrsim: '≳',
  degree: '°', circ: '∘', ldots: '…', cdots: '⋯', prime: '′', sqrt: '√', angle: '∠', nabla: '∇',
  sum: '∑', int: '∫', simeq: '≃', in: '∈', dots: '…', Rightarrow: '⇒',
  rightarrow: '→', leftarrow: '←', leftrightarrow: '↔', uparrow: '↑', downarrow: '↓',
};

const symbol = (name) => GREEK_LOWER[name] || GREEK_UPPER[name] || TEX_SYMBOLS[name] || name;

/**
 * The TeX the math labels take beyond letters, Greek, and TEX_SYMBOLS:
 * each `{ tex, note }`, `tex` an example as typed between `$...$`. Learn's
 * Math tab lists them with the Greek and the symbols, each drawn.
 */
export const TEX_STRUCTURES = Object.freeze([
  { tex: 'V_{out}', note: 'subscript' },
  { tex: 'x^{2}', note: 'superscript' },
  { tex: '\\frac{g_m}{C_L}', note: 'fraction' },
  { tex: '\\sqrt{4kT\\gamma}', note: 'square root' },
  { tex: '\\text{dB}', note: 'upright text, for words and units' },
  { tex: '\\mathrm{d}t', note: 'upright letters inside a formula' },
  { tex: '\\operatorname{sinc}', note: 'a function name, upright' },
  { tex: '\\overline{Q}', note: 'a bar over the letters; \\bar also works' },
  { tex: '\\hat{x}', note: 'an accent; \\tilde, \\vec, \\dot, and \\ddot also work' },
  { tex: '\\underbrace{g_m r_o}_{\\text{stage 1}}', note: 'a brace with a text below it; \\overbrace{...}^{...} is above' },
  { tex: '\\underset{s \\to 0}{\\lim}', note: 'a text below a symbol; \\overset is above' },
  { tex: '\\left(1 + \\frac{1}{s}\\right)', note: 'brackets that grow to fit' },
  { tex: 'R_1 \\| R_2', note: 'the parallel sign; || also works' },
]);

/** TeX's spaces as widths in em, by command: thin, medium, thick,
 *  a word space. `\\quad` and `\\qquad` are 1 and 2 em. */
export const TEX_SPACE_WIDTHS = Object.freeze({ ',': '0.1667em', ':': '0.2222em', ';': '0.2778em', ' ': '0.3333em' });

/** The spaces as Learn lists them: each `{ tex, note }`, narrow to wide. */
export const TEX_SPACES = Object.freeze([
  { tex: 'a\\,b', note: 'thin space, 1/6 em' },
  { tex: 'a\\:b', note: 'medium space, 2/9 em' },
  { tex: 'a\\;b', note: 'thick space, 5/18 em' },
  { tex: 'a\\ b', note: 'word space, 1/3 em' },
  { tex: 'a\\quad b', note: 'quad, 1 em' },
  { tex: 'a\\qquad b', note: 'two quads, 2 em' },
]);

/** A short TeX phrase as label markup, for places that draw labels but not
 * math: $\phi_1$ becomes ϕ_{1}, $2\cdot f_s$ 2·f_{s}. Anything else is
 * returned as it is. */
export function texToLabelMarkup(source) {
  const text = String(source ?? '').trim();
  if (!(text.length >= 2 && text.startsWith('$') && text.endsWith('$'))) return text;
  return stripMathDelimiters(text)
    // An overbar (a complementary phase) as a combining overline on each
    // character under it, markup left as it is.
    .replace(/\\(?:overline|bar)\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, inner) => inner.replace(/\\([A-Za-z]+)/g, (__, name) => symbol(name))
      .replace(/([_^])([^{])/g, '$1{$2}').replace(/[^_^{}]/g, (ch) => `${ch}\u0305`))
    .replace(/\\(?:mathrm|text|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\[,;: ]/g, ' ').replace(/\\!/g, '')
    .replace(/\\([A-Za-z]+) ?/g, (_, name) => symbol(name))
    .replace(/\\([{}$%&#_])/g, '$1')
    .replace(/([_^])([^{])/g, '$1{$2}');
}

/** A name as plain text, for menus and messages: TeX in `$...$` as
 * plainTexText reads it, and label markup without the braces of its scripts.
 * In label markup a bare `_` is a character, and it stays: V_{BN} reads VBN,
 * CLK_EN reads CLK_EN. */
export function plainNameText(source) {
  const text = String(source ?? '');
  return /^\s*\$[\s\S]*\$\s*$/.test(text) ? plainTexText(text) : text.replace(/[_^]\{([^{}]*)\}/g, '$1');
}

/** Short TeX or label markup as readable plain text, for menus and
 * messages: $\phi_{1}$ reads ϕ1, V_{BN} reads VBN. */
export function plainTexText(source) {
  return stripMathDelimiters(source)
    // An overbar (a complementary phase, $\overline{\phi_1}$) as a combining
    // overline over each character it covers: ϕ̅1̅.
    .replace(/\\(?:overline|bar)\{((?:[^{}]|\{[^{}]*\})*)\}/g, (_, inner) => [...plainTexText(inner)].map((ch) => `${ch}\u0305`).join(''))
    .replace(/\\(?:mathrm|text|operatorname)\{([^{}]*)\}/g, '$1')
    .replace(/\\[,;: ]/g, ' ').replace(/\\!/g, '')
    .replace(/\\([A-Za-z]+) ?/g, (_, name) => symbol(name))
    .replace(/[_^]\{([^}]*)\}/g, '$1')
    .replace(/[_^{}]/g, '');
}

/** A plot text with each `$...$` in it as label markup (texToLabelMarkup):
 *  `Gain $A_v$ (dB)` reads Gain A_{v} (dB); `\$` is a dollar sign. */
export function plotTextMarkup(text) {
  const source = String(text ?? '');
  if (!source.includes('$')) return source;
  return source.replace(/(?<!\\)\$\$?((?:[^$\\]|\\.)+?)\$\$?/g, (_, tex) => texToLabelMarkup(`$${tex}$`)).replace(/\\\$/g, '$');
}

/** A plain text with `$...$` math in it (a trace's name) as one TeX
 *  string: the text in \text{...}, the math as written. */
export function textWithMathTex(text) {
  const parts = String(text ?? '').split(/(?<!\\)\$/);
  return parts.map((part, i) => (i % 2 ? part : part ? `\\text{${part.replace(/\\\$/g, '$').replace(/[\\{}%#&_^]/g, (ch) => `\\${ch}`)}}` : '')).join('');
}

/**
 * Label markup as TeX math. In label markup only `_{...}` and `^{...}` are
 * scripts; a bare `_` is a plain character (MILLER_SERIES), as the drawing
 * shows it (model.js parseLabelRuns). Here it is escaped, so TeX shows it
 * as it is.
 */
export function labelMarkupTex(text) {
  return String(text ?? '').replace(/(?<!\\)_(?!\{)/g, '\\_');
}
