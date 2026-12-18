/**
 * Code and quotes in the notes: which lines and ranges are code, where
 * nothing is a mention, a link, or a figure. Each reader of the notes uses
 * these rules, and they agree with what the renderer draws. Pure, and it
 * imports nothing.
 */

/** A line that opens or closes fenced code; the group is its language. */
export const CODE_FENCE = /^```\s*(\S*)/;

const QUOTE_LINE = /^\s*>/;

/** A line without the marks of the quotes that it is in. */
export const withoutQuote = (line) => line.replace(/^(\s*>)+\s?/, '');

/** Whether each of `lines` is in fenced code (its fences too). A quote has
 *  code of its own, which ends with the quote. */
export function noteCodeLines(lines) {
  const code = lines.map(() => false);
  let open = false;
  for (let i = 0; i < lines.length; i++) {
    if (CODE_FENCE.test(lines[i])) {
      code[i] = true;
      open = !open;
    } else if (open) {
      code[i] = true;
    } else if (QUOTE_LINE.test(lines[i])) {
      const start = i;
      while (i + 1 < lines.length && QUOTE_LINE.test(lines[i + 1])) i += 1;
      noteCodeLines(lines.slice(start, i + 1).map((line) => line.replace(/^\s*>\s?/, ''))).forEach((is, k) => { code[start + k] = is; });
    }
  }
  return code;
}

/** Where code is (fenced blocks and inline spans), as [start, end) ranges in order. */
export function codeRanges(text) {
  const lines = text.split('\n');
  const code = noteCodeLines(lines);
  const ranges = [];
  let at = 0;
  lines.forEach((line, i) => {
    if (code[i] && code[i - 1]) ranges.at(-1)[1] = at + line.length;
    else if (code[i]) ranges.push([at, at + line.length]);
    else for (const match of line.matchAll(/`[^`]+`/g)) ranges.push([at + match.index, at + match.index + match[0].length]);
    at += line.length + 1;
  });
  return ranges;
}

/** `text` with its code as spaces: the same length and lines. */
export function withoutCode(text) {
  const source = String(text ?? '');
  return codeRanges(source).reduce((out, [a, b]) => out.slice(0, a) + source.slice(a, b).replace(/[^\n]/g, ' ') + out.slice(b), source);
}

/** The matches of `pattern` (a global one) in `text` that do not start in
 *  code. `lead(match)`: the characters that a match takes before its reference. */
export function matchesOutsideCode(text, pattern, lead = () => 0) {
  const source = String(text ?? '');
  const matches = [...source.matchAll(pattern)];
  if (!matches.length) return matches;
  const code = codeRanges(source);
  return matches.filter((match) => {
    const at = match.index + lead(match);
    return !code.some(([a, b]) => at >= a && at < b);
  });
}

/** `text` with each such match replaced by `replace(...match)`. */
export function replaceOutsideCode(text, pattern, replace, lead) {
  const source = String(text ?? '');
  let out = '';
  let last = 0;
  for (const match of matchesOutsideCode(source, pattern, lead)) {
    out += source.slice(last, match.index) + replace(...match);
    last = match.index + match[0].length;
  }
  return out + source.slice(last);
}
