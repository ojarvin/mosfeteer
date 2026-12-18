/**
 * The changes from one text of the notes to another, to show side by side
 * and to apply one by one: lines by save-history.js's diff, then the words
 * of a changed line the same way.
 */

import { diffLines } from './save-history.js';

/** `patch` (diffLines) over `a` as runs: `{ same: [...] }` or
 *  `{ removed: [...], added: [...] }`, in order. */
function runs(a, patch) {
  const out = [];
  let at = 0;
  const change = () => {
    if (!out.at(-1)?.removed) out.push({ removed: [], added: [] });
    return out.at(-1);
  };
  for (const op of patch) {
    if (Array.isArray(op)) change().added.push(...op);
    else if (op < 0) { change().removed.push(...a.slice(at, at - op)); at -= op; } else { out.push({ same: a.slice(at, at + op) }); at += op; }
  }
  if (at < a.length) out.push({ same: a.slice(at) });
  return out;
}

/** The notes `before` and `after` as runs of lines (`runs`). */
export function notesDiff(before, after) {
  const a = String(before).split('\n');
  return runs(a, diffLines(a, String(after).split('\n')));
}

/** The text with only some of the changes: `accepted(index)` says for each
 *  change, counted from 0, whether it is taken. */
export function textWithChanges(diff, accepted = () => true) {
  let index = 0;
  return diff.flatMap((run) => run.same || (accepted(index++) ? run.added : run.removed)).join('\n');
}

/** Two lines with less than this share of their letters in common are
 *  different lines: the few words they share say nothing. */
const SAME_LINE_SHARE = 0.4;

const letters = (text) => text.replace(/[^\p{L}\p{N}]/gu, '').length;

/** The words of a changed line: `[{ text, kind }]`, `kind` 'same',
 *  'removed', or 'added'. Null for two lines with little in common. */
export function wordDiff(before, after) {
  const words = (line) => line.match(/\s+|[\p{L}\p{N}]+|[^\s\p{L}\p{N}]/gu) || [];
  const a = words(before);
  const parts = runs(a, diffLines(a, words(after))).flatMap((run) => (run.same
    ? [{ kind: 'same', text: run.same.join('') }]
    : [{ kind: 'removed', text: run.removed.join('') }, { kind: 'added', text: run.added.join('') }].filter((part) => part.text)));
  const shared = parts.filter((part) => part.kind === 'same').reduce((sum, part) => sum + letters(part.text), 0);
  return shared < SAME_LINE_SHARE * Math.max(letters(before), letters(after)) ? null : parts;
}
