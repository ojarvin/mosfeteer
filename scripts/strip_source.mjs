/**
 * Make the browser-only build smaller with no change to what it does: the
 * comments, the indentation, and the empty lines of a script or a stylesheet
 * go. Names and line breaks stay, so an error names its function. Strings,
 * template texts, and regular expressions keep each character.
 */

const WORD = /[\w$\u0080-\uffff]/;
/** After these words a slash starts a regular expression, not a division. */
const BEFORE_VALUE = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'do', 'else', 'yield', 'await', 'instanceof']);
/** The parentheses of these words hold a condition: a value can follow. */
const CONDITIONS = new Set(['if', 'while', 'for', 'with']);

export function stripScript(source) {
  let out = '';
  let last = ''; // the last token: a word, or one character
  let before = ''; // the token before it
  let valueAfter = true; // a slash here starts a regular expression
  const parens = []; // for each open parenthesis: whether it holds a condition
  const braces = []; // for each open brace: whether it is a template's
  let i = 0;

  const take = (end) => { out += source.slice(i, end); i = end; };
  const token = (text, value) => { before = last; last = text; valueAfter = value; };
  const quoted = (quote) => {
    let end = i + 1;
    while (source[end] !== quote) {
      if (end >= source.length) throw new Error('strip: a string has no end');
      end += source[end] === '\\' ? 2 : 1;
    }
    take(end + 1);
    token('string', false);
  };
  /** The text of a template, to its end or to its next `${`. */
  const template = () => {
    let end = i;
    while (source[end] !== '`' && !(source[end] === '$' && source[end + 1] === '{')) {
      if (end >= source.length) throw new Error('strip: a template has no end');
      end += source[end] === '\\' ? 2 : 1;
    }
    if (source[end] === '`') {
      take(end + 1);
      token('string', false);
    } else {
      take(end + 2);
      braces.push(true);
      token('{', true);
    }
  };
  const regex = () => {
    let end = i + 1;
    for (let set = false; set || source[end] !== '/'; end += 1) {
      if (end >= source.length || source[end] === '\n') throw new Error(`strip: a regular expression has no end: ${source.slice(i, i + 40)}`);
      if (source[end] === '\\') end += 1;
      else if (source[end] === '[') set = true;
      else if (source[end] === ']') set = false;
    }
    end += 1;
    while (WORD.test(source[end] || '')) end += 1;
    take(end);
    token('regex', false);
  };

  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) {
      let end = i;
      while (end < source.length && /\s/.test(source[end])) end += 1;
      const space = source.slice(i, end).includes('\n') ? '\n' : ' ';
      i = end;
      // One break or one space, and a break in place of a space before it.
      if (space === '\n') out = `${out.endsWith(' ') ? out.slice(0, -1) : out}${out.endsWith('\n') ? '' : '\n'}`;
      else if (!/\s$/.test(out)) out += ' ';
    } else if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      i = end < 0 ? source.length : end;
    } else if (source.startsWith('/*', i)) {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) throw new Error('strip: a comment has no end');
      // A comment separates two words, and one with a line break ends a line.
      const space = source.slice(i, end).includes('\n') ? '\n' : ' ';
      if (!/\s$/.test(out)) out += space;
      i = end + 2;
    } else if (c === '"' || c === "'") quoted(c);
    else if (c === '`') {
      take(i + 1);
      template();
    } else if (c === '/' && valueAfter) regex();
    else if (WORD.test(c)) {
      let end = i;
      while (end < source.length && WORD.test(source[end])) end += 1;
      const word = source.slice(i, end);
      take(end);
      // A property can have the name of a keyword: `a.of / 2`.
      token(last === '.' ? 'name' : word, last !== '.' && BEFORE_VALUE.has(word));
    } else if (c === '(') {
      parens.push(CONDITIONS.has(last) || (last === 'await' && before === 'for'));
      take(i + 1);
      token('(', true);
    } else if (c === ')') {
      take(i + 1);
      token(')', !!parens.pop());
    } else if (c === '{') {
      braces.push(false);
      take(i + 1);
      token('{', true);
    } else if (c === '}') {
      take(i + 1);
      if (braces.pop()) template();
      // A slash after a block or an object: this code has only regular
      // expressions at the start of a line there, and divides no object.
      else token('}', true);
    } else {
      const step = (c === '+' || c === '-') && source[i + 1] === c;
      take(i + (step ? 2 : 1));
      // After `x++` a slash divides.
      token(c, step ? valueAfter : c !== ']');
    }
  }
  return out.trim();
}

/** A stylesheet with no comments, no indentation, and no empty lines. */
export function stripStyles(source) {
  return `${source
    .replace(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|\/\*[\s\S]*?\*\//g, (_whole, string) => string || ' ')
    .split('\n').map((line) => line.trim()).filter(Boolean).join('\n')}\n`;
}
