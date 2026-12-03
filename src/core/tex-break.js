/**
 * Long equations broken into lines, as a TeX author breaks them by hand
 * (amsmath's split): at a `+` or `-` between terms, or a relation, never
 * inside a fraction, a script, or a braced group. A break inside
 * `\left( ... \right)` leaves the line's parenthesis open and opens the
 * next with `\left.`, so each line's delimiters stretch to that line. Each
 * line after the first starts with `{}` and its sign, keeping the sign's
 * binary spacing. Widths are in em: `measure(tex)` gives one (the browser
 * measures the MathML; `estimateTexWidth` stands in without one). A term
 * wider than the room alone is left whole: it runs over.
 */

const RELATIONS = new Set(['=', '<', '>', '\\approx', '\\le', '\\ge', '\\leq', '\\geq', '\\equiv', '\\sim', '\\simeq', '\\propto', '\\ne', '\\neq']);
const DELIMITER_NAMES = new Set(['\\{', '\\}', '\\|', '\\langle', '\\rangle', '\\lvert', '\\rvert', '\\lVert', '\\rVert', '\\lfloor', '\\rfloor', '\\lceil', '\\rceil']);

/** A delimiter after `\left` / `\right` at `at`: its source. */
function delimiterAt(text, at) {
  while (text[at] === ' ') at += 1;
  if (text[at] !== '\\') return text[at] ? { source: text[at], end: at + 1 } : { source: '', end: at };
  const name = text.slice(at).match(/^\\(?:[A-Za-z]+|.)/)[0];
  return DELIMITER_NAMES.has(name) || name.length === 2 ? { source: name, end: at + name.length } : { source: '', end: at };
}

/** A braced group from `at` (its `{`): its end, past the `}`. */
function groupEnd(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === '{') depth += 1;
    else if (text[i] === '}' && --depth === 0) return i + 1;
  }
  return text.length;
}

/**
 * A TeX expression's tokens, in order, each `{ text, kind, start }`: `open` a
 * `\left` with its delimiter, `close` a `\right` with its, `sign` a `+`
 * or `-`, `rel` a relation, `atom` the rest (a braced group whole, a
 * command, a character).
 */
export function texTokens(tex) {
  const text = String(tex);
  const tokens = [];
  for (let at = 0; at < text.length;) {
    const ch = text[at];
    if (/\s/.test(ch)) { at += 1; continue; }
    if (ch === '{') {
      const end = groupEnd(text, at);
      tokens.push({ text: text.slice(at, end), kind: 'atom', start: at });
      at = end;
      continue;
    }
    if (ch === '\\') {
      const name = text.slice(at).match(/^\\(?:[A-Za-z]+|.)/)[0];
      if (name === '\\left' || name === '\\right') {
        const delimiter = delimiterAt(text, at + name.length);
        tokens.push({ text: `${name}${delimiter.source.startsWith('\\') ? ' ' : ''}${delimiter.source}`, kind: name === '\\left' ? 'open' : 'close', start: at });
        at = delimiter.end;
        continue;
      }
      tokens.push({ text: name, kind: RELATIONS.has(name) ? 'rel' : 'atom', start: at });
      at += name.length;
      continue;
    }
    tokens.push({ text: ch, kind: ch === '+' || ch === '-' ? 'sign' : RELATIONS.has(ch) ? 'rel' : 'atom', start: at });
    at += 1;
  }
  return tokens;
}

/** Where a line can break: before a sign between two terms, or a relation
 *  after the first. */
function breakable(tokens, index, firstRelation) {
  const token = tokens[index];
  const before = tokens[index - 1];
  if (!before || ['sign', 'rel', 'open'].includes(before.kind) || ['^', '_'].includes(before.text)) return false;
  return token.kind === 'sign' || (token.kind === 'rel' && index > firstRelation);
}

/**
 * `tex` as lines no wider than `width` em where it can break:
 * `{ lines, lead }`, `lead` the width of what stands before its first
 * relation and the relation (`lhs =`), where the lines after the first
 * start (0 without a relation). One line when it fits.
 */
export function breakTex(tex, { width, measure = estimateTexWidth, indent = null } = {}) {
  const source = String(tex).trim();
  if (!(width > 0) || measure(source) <= width) return { lines: [source], lead: 0 };
  const tokens = texTokens(source);
  const relationAt = tokens.findIndex((token) => token.kind === 'rel');
  const lead = relationAt > 0 ? measure(source.slice(0, tokens[relationAt + 1]?.start ?? source.length)) : 0;
  // What later lines start under: the right-hand side, unless that leaves
  // them too little room; then a quad in.
  const start = indent ?? (lead > 0 && lead < width * 0.4 ? lead : Math.min(1, width * 0.1));
  // The fences open before each token.
  const open = [];
  let depth = 0;
  for (const token of tokens) {
    open.push(depth);
    if (token.kind === 'open') depth += 1;
    else if (token.kind === 'close') depth = Math.max(0, depth - 1);
  }
  // A line is the source as written, from one token to another.
  const line = (from, to) => {
    const body = source.slice(tokens[from].start, to < tokens.length ? tokens[to].start : source.length).trim();
    return from === 0 ? body : `${'\\left. '.repeat(open[from])}{} ${body}`;
  };
  const candidates = tokens.map((_, index) => index).filter((index) => breakable(tokens, index, relationAt));
  const lines = [];
  let from = 0;
  while (from < tokens.length) {
    const room = lines.length ? width - start : width;
    if (measure(line(from, tokens.length)) <= room) { lines.push(line(from, tokens.length)); break; }
    const ahead = candidates.filter((index) => index > from);
    // The latest break that fits; else the first (a term too wide runs over).
    let to = null;
    for (const index of ahead) {
      if (measure(line(from, index)) <= room) to = index;
      else break;
    }
    to ??= ahead[0];
    if (to === undefined) { lines.push(line(from, tokens.length)); break; }
    lines.push(line(from, to));
    from = to;
  }
  return { lines, lead: lines.length > 1 ? start : 0 };
}

// ----- a width estimate, in em of the math font -------------------------------------

const SCRIPT = 0.7;
const NARROW = /[.,;:!'|()[\]]/;

/** Close to a TeX expression's width set in Latin Modern Math, in em,
 *  without a browser: letters and digits half an em, a sign or relation
 *  with its spacing, a fraction its wider part, scripts smaller. */
export function estimateTexWidth(tex) {
  const text = String(tex);
  let width = 0;
  const group = (at) => {
    let i = at;
    while (text[i] === ' ') i += 1;
    if (text[i] === '{') {
      const end = groupEnd(text, i);
      return { width: estimateTexWidth(text.slice(i + 1, end - 1)), end };
    }
    if (text[i] === '\\') {
      const name = text.slice(i).match(/^\\(?:[A-Za-z]+|.)/)[0];
      return { width: 0.6, end: i + name.length };
    }
    return { width: text[i] ? 0.5 : 0, end: i + 1 };
  };
  for (let at = 0; at < text.length;) {
    const ch = text[at];
    if (ch === ' ') { at += 1; continue; }
    if (ch === '{') { const g = group(at); width += g.width; at = g.end; continue; }
    if (ch === '^' || ch === '_') { const g = group(at + 1); width += SCRIPT * g.width; at = g.end; continue; }
    if (ch === '\\') {
      const name = text.slice(at).match(/^\\(?:[A-Za-z]+|.)/)[0];
      at += name.length;
      if (name === '\\frac' || name === '\\dfrac' || name === '\\tfrac') {
        const top = group(at);
        const bottom = group(top.end);
        width += Math.max(top.width, bottom.width) + 0.2;
        at = bottom.end;
      } else if (name === '\\sqrt') {
        const g = group(at);
        width += g.width + 0.9;
        at = g.end;
      } else if (['\\text', '\\mathrm', '\\mathit', '\\mathbf', '\\operatorname', '\\overline', '\\underline', '\\hat', '\\bar', '\\tilde', '\\vec'].includes(name)) {
        const g = group(at);
        width += g.width;
        at = g.end;
      } else if (name === '\\left' || name === '\\right') {
        const delimiter = delimiterAt(text, at);
        width += delimiter.source === '.' ? 0 : 0.45;
        at = delimiter.end;
      } else if (name === '\\,' || name === '\\:' || name === '\\;') width += 0.2;
      else if (name === '\\quad') width += 1;
      else if (name === '\\qquad') width += 2;
      else if (name === '\\!') width -= 0.17;
      else if (RELATIONS.has(name)) width += 1.1;
      else if (name === '\\cdot' || name === '\\times' || name === '\\pm' || name === '\\parallel' || name === '\\|') width += 0.8;
      else width += 0.6;
      continue;
    }
    if (ch === '+' || ch === '-') width += 0.95;
    else if (RELATIONS.has(ch)) width += 1.1;
    else if (NARROW.test(ch)) width += 0.3;
    else if (/[A-Z]/.test(ch)) width += 0.7;
    else width += 0.5;
    at += 1;
  }
  return width;
}
