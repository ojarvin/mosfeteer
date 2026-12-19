/**
 * Hints and messages in the words of a finger. They are written for the mouse
 * and the keyboard; after touch input, a click is a tap, and the parts that
 * only name a key go. `Enter` is the touch bar's Finish on the drawing, and
 * Return of the keyboard on the screen in a text field.
 */

const NAMED_KEY = String.raw`(?:Ctrl|Cmd|Alt|Shift|Esc|Escape|Tab|Space|Backspace|Delete|F\d{1,2}|arrows?|arrow keys?)`;
/** A shortcut in parentheses: (Ctrl/Cmd+S), (r), (b twice). */
const SHORTCUT = new RegExp(String.raw`\s+\((?:[a-z/?+-]|dd|b twice|[^()]*\b${NAMED_KEY}\b[^()]*)\)`, 'g');
/** What only a keyboard or a mouse does: Esc cancels, 8 removes all, ? for
 *  all keys, / to search, then o shows it, hover. */
const KEY_PART = new RegExp([
  String.raw`\b${NAMED_KEY}\b`,
  String.raw`(?:^|\s)(?:or )?[^aA\s\w]? ?(?:[b-zA-Z0-9/?])(?::| (?:to|for|then|(?!has\b|is\b|was\b)[a-z]+s)\b)`,
  String.raw`\bpress [^\s.]{1,2}(?=[\s.,]|$)`,
  String.raw`\b(?:hover|point at)\b`,
].join('|'));

/** The words of a finger in place of those of a mouse. */
function inTaps(text) {
  return text
    .replace(/\b(?:right|double)-click/g, 'double-tap')
    .replace(/\b(?:Right|Double)-click/g, 'Double-tap')
    .replace(/\bclick\/Enter\b/g, 'tap')
    .replace(/\bEnter\/blur commit\b/g, 'tap elsewhere to keep it')
    .replace(/\bEnter ends\b/g, 'tap Finish to end')
    .replace(/\bEnter boxes\b/g, 'tap Finish to box')
    .replace(/\bEnter commits\b/g, 'tap Finish to commit')
    .replace(/\bpress Enter\b/g, 'tap Return')
    .replace(/\bPress Enter\b/g, 'Tap Return')
    .replace(/\bEnter (?=(?:alone|to|pick|[a-z]+s)\b)/g, 'Return ')
    .replace(/\b([Pp])ress \+/g, (_whole, p) => `${p === 'P' ? 'T' : 't'}ap +`)
    .replace(/\bUse the wheel to zoom\b/g, 'Pinch to zoom')
    .replace(/\bclick/g, 'tap')
    .replace(/\bClick/g, 'Tap');
}

/** What a sentence says of a mouse or a keyboard only. */
const MOUSE_PART = /\b(?:[Rr]ight-drag|[Aa]rrow keys|with Ctrl\+)/;

/** A message of whole sentences: one that names a key goes, the others stay. */
export function touchMessage(text) {
  return inTaps(text.replace(SHORTCUT, ''))
    .split(/(?<=\.) /)
    .filter((sentence) => !MOUSE_PART.test(sentence))
    .filter((sentence) => !/\b[Pp]ress\b/.test(sentence) || !KEY_PART.test(sentence.replace(/\bPress\b/, 'press')))
    .join(' ');
}

/** A hint of parts between dots, semicolons, or dashes: the parts that name a
 *  key go. The empty string is a hint with nothing for a finger. */
export function touchHint(text) {
  const tokens = inTaps(text.replace(SHORTCUT, '')).split(/( · |; | — )/);
  let hint = '';
  let separator = '';
  for (let i = 0; i < tokens.length; i += 2) {
    if (!KEY_PART.test(tokens[i]) && tokens[i].trim()) hint += `${hint ? separator : ''}${tokens[i]}`;
    separator = tokens[i + 1] || '';
  }
  return hint;
}

/** The title of a button without its key. */
export const withoutShortcut = (title) => title.replace(SHORTCUT, '');
