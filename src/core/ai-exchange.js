/**
 * The parts that each exchange with an AI chat shares (notes-prompt.js,
 * circuit-prompt.js). The editor has no link to the chat: the user copies a
 * prompt into it and pastes its answer back. An answer is one or more
 * blocks, each between a start mark ("%%% NOTES 1a2b3c4d") and the end mark
 * ("%%% END"). The start mark has a fingerprint of what the prompt was made
 * from, so an answer for something else is known. An answer without the
 * end mark was cut off.
 */

/** The fence of the code block that holds an answer: four backticks, so the
 *  text in it can have code blocks of its own. */
export const FENCE = '````';
/** The last line of each block of an answer. */
export const END_MARK = '%%% END';

/** A short fingerprint of a text: eight hex digits. */
export function textFingerprint(text) {
  let hash = 0x811c9dc5;
  for (const ch of String(text)) hash = Math.imul(hash ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, '0');
}

/** The lines of a pasted answer, with Windows line breaks and a byte order
 *  mark removed. */
export function answerLines(answer) {
  return String(answer ?? '').replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split('\n');
}

/** The text in one fence around all of `text`, or `text` as it is. Only a
 *  fence of four backticks or more, or one named markdown, is a wrapper: the
 *  text itself can start and end with code. */
export function withoutFence(text) {
  const lines = text.trim().split('\n');
  const open = lines[0].match(/^(`{3,}|~{3,})\s*([\w-]*)\s*$/);
  if (!open || lines.length < 2 || lines.at(-1).trim() !== open[1]) return text;
  return open[1].length > 3 || /^(markdown|md)$/i.test(open[2]) ? lines.slice(1, -1).join('\n') : text;
}

/** The start mark of a block of kind `kind` (NOTES, COMMANDS). */
const startMark = (kind) => new RegExp(`^\\s*%%%\\s*${kind}\\b`, 'i');

/**
 * The block of kind `kind` in the lines of an answer: `null` when the
 * answer has none, `{ ok: true, text, id }` (the text without a fence
 * around it, `id` the fingerprint of its start mark or null), or
 * `{ ok: false, error }` for a block that is there more than one time or
 * has no end mark.
 */
export function markedBlock(lines, kind, what) {
  const starts = lines.flatMap((line, index) => (startMark(kind).test(line) ? [index] : []));
  if (!starts.length) return null;
  if (starts.length > 1) return { ok: false, error: `The answer has ${what} more than one time. Copy only the last code block.` };
  const [start] = starts;
  const end = lines.findIndex((line, index) => index > start && /^\s*%%%\s*END\b/i.test(line));
  if (end < 0) return { ok: false, error: `The answer has no line "${END_MARK}" after ${what}. The answer is not complete.` };
  const text = withoutFence(lines.slice(start + 1, end).join('\n')).replace(/^\n+/, '').trimEnd();
  const id = lines[start].match(new RegExp(`${kind}\\s+([0-9a-f]{8})\\b`, 'i'))?.[1].toLowerCase() || null;
  return { ok: true, text, id };
}

/** True for the prompt itself pasted back: it has the marks in its example. */
export const isPrompt = (lines) => lines.includes('## Your answer') && lines.includes('## Request');
