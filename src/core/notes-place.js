/**
 * From a place in the notes as shown to the same place in their source: a
 * double-click in the notes window opens the source with the text cursor
 * there. The renderer marks each block with its source lines
 * (`data-lines`, notes-markdown.js `sourceLines`). In the block, the word
 * at the click is found again in the source: markup (`**`, `@{...}`, a
 * link's address, math) makes the two texts differ, so each place of the
 * word is compared by the words next to it and by how far into the block it is.
 */

import { cellTextStart, tableCellSpan } from './tabular.js';

const WORD = /[\p{L}\p{N}]+/gu;
const LINK_ADDRESS = /\]\([^)\s]+\)/g;

/** The words of `text`: `[{ word, at }]`. */
const wordsOf = (text) => [...text.matchAll(WORD)].map((match) => ({ word: match[0].toLowerCase(), at: match.index }));

/**
 * The offset in `notes` of a place in a shown block. `from` and `to` are
 * the block's source lines; `before` and `after` the block's shown text on
 * each side of the place; `cell` the table cell it is in, `{ row, column }`.
 * Without a word to find, it is the start of the block.
 */
export function noteSourceOffset(notes, { from, to, before = '', after = '', cell = null }) {
  const lines = String(notes).split('\n');
  const start = lines.slice(0, from).reduce((sum, line) => sum + line.length + 1, 0);
  let source = lines.slice(from, to + 1).join('\n');
  let base = start;
  if (cell) {
    const span = tableCellSpan(source, cell.row, cell.column);
    if (span) {
      base += span.start;
      source = source.slice(span.start, span.end);
    }
  }
  // The address of a link is not shown: blank it, with the offsets kept.
  const places = wordsOf(source.replace(LINK_ADDRESS, (address) => ' '.repeat(address.length)));
  const shown = wordsOf(before + after);
  // The word the place is in or after, else the first one.
  const index = Math.max(0, shown.findLastIndex((entry) => entry.at <= before.length));
  const target = shown[index];
  if (!target) return base + (cell ? cellTextStart(source) : source.match(/^\s*/)[0].length);
  const score = (place, k) => {
    const same = (step) => (places[k + step]?.word === shown[index + step]?.word ? 1 : 0);
    const far = Math.abs(place.at / Math.max(1, source.length) - target.at / Math.max(1, before.length + after.length));
    return 2 * (same(-1) + same(1)) + same(-2) + same(2) - far;
  };
  let best = null;
  places.forEach((place, k) => {
    if (place.word !== target.word) return;
    const value = score(place, k);
    if (!best || value > best.value) best = { value, place };
  });
  // In a word: the same letter of it. After it: its end.
  if (best) return base + best.place.at + Math.min(target.word.length, Math.max(0, before.length - target.at));
  // Not in the source as shown (a figure's number, math): as far into it.
  return base + Math.round(source.length * before.length / Math.max(1, before.length + after.length));
}
