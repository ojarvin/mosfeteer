/**
 * Copy for AI (the notes window's AI…): the notes written with an AI chat
 * that has no link to the editor. The dialog copies a prompt
 * (core/notes-prompt.js), takes the answer pasted back, says what is wrong
 * with it, and shows each change. Apply puts the chosen changes in the
 * notes, one undo step. Nothing is sent from here: the user takes the
 * prompt to the chat.
 */

import { checkNotes, notesCheckCount } from '../core/notes-check.js';
import { checkNotesAnswer, correctionPrompt, DEFAULT_REQUEST, notesPrompt, readNotesAnswer } from '../core/notes-prompt.js';
import { notesDiff, textWithChanges, wordDiff } from '../core/notes-diff.js';
import { element as el } from './dom.js';
import { editor } from './editor-state.js';
import { workspaceDesigns } from './hierarchy.js';
import { logLine } from './status-bar-ui.js';

/** The lines shown around a change. */
const CONTEXT_LINES = 2;

/** The last request, kept for the next prompt of this session. */
let lastRequest = '';

/** The words of a changed line, those on the other side left out. */
const wordNodes = (words, side) => words.filter((word) => word.kind !== (side === 'removed' ? 'added' : 'removed'))
  .map((word) => (word.kind === 'same' ? word.text : el(side === 'removed' ? 'del' : 'ins', { text: word.text })));

const line = (kind, children) => el('div', { class: `notes-diff-line ${kind}` }, children);

/** One change: its check box, its removed lines, then its added ones. */
function changeNode(change, index, onToggle) {
  const pairs = Math.min(change.removed.length, change.added.length);
  const words = Array.from({ length: pairs }, (_, i) => wordDiff(change.removed[i], change.added[i]));
  const side = (kind) => change[kind].map((text, i) => line(kind, words[i] ? wordNodes(words[i], kind) : [text]));
  const box = el('input', { type: 'checkbox', checked: true, 'aria-label': `Change ${index + 1}` });
  const node = el('label', { class: 'notes-diff-change' }, [box, el('div', { class: 'notes-diff-lines' }, [...side('removed'), ...side('added')])]);
  box.addEventListener('change', () => { node.classList.toggle('left-out', !box.checked); onToggle(index, box.checked); });
  return node;
}

/** The diff as rows: each change, with a few lines that stay around it. */
function diffNodes(diff, onToggle) {
  let index = 0;
  return diff.flatMap((run, at) => {
    if (!run.same) return [changeNode(run, index++, onToggle)];
    const head = at ? CONTEXT_LINES : 0;
    const tail = at < diff.length - 1 ? CONTEXT_LINES : 0;
    const same = (lines) => lines.map((text) => line('same', [text]));
    if (run.same.length <= head + tail + 1) return same(run.same);
    return [...same(run.same.slice(0, head)), line('gap', ['⋯']), ...same(tail ? run.same.slice(-tail) : [])];
  });
}

/**
 * Open the dialog. `notes()` reads the notes as they are now; `apply(text)`
 * puts new ones in (one undo step).
 */
export function openNotesAi({ notes, apply }) {
  document.getElementById('notes-ai-dialog')?.remove();
  const designs = () => workspaceDesigns().map((doc) => doc.name);
  const found = notesCheckCount(checkNotes(editor.circuit, notes(), { designs: designs() }));
  const request = el('textarea', { id: 'notes-ai-request', rows: '2', placeholder: DEFAULT_REQUEST, spellcheck: 'true' });
  request.value = lastRequest;
  const copy = el('button', { type: 'button', id: 'notes-ai-copy', class: 'confirm-action', text: 'Copy prompt' });
  const copied = el('span', { class: 'field-hint', role: 'status' });
  const answer = el('textarea', { id: 'notes-ai-answer', rows: '3', placeholder: 'Paste the answer of the AI', spellcheck: 'false' });
  const error = el('p', { class: 'page-guide-error', role: 'alert', hidden: true });
  const warnings = el('ul', { class: 'notes-ai-warnings', 'aria-label': 'Problems in the answer', hidden: true });
  const diffView = el('div', { class: 'notes-diff', role: 'group', 'aria-label': 'Changes', hidden: true });
  const correct = el('button', { type: 'button', id: 'notes-ai-correct', title: 'Copy a message that asks the AI to correct these problems', text: 'Copy problems', hidden: true });
  const submit = el('button', { type: 'button', id: 'notes-ai-apply', class: 'confirm-action', text: 'Apply', disabled: true });
  const cancel = el('button', { type: 'button', text: 'Cancel' });
  const help = el('button', { type: 'button', class: 'floating-window-help', title: 'Help', 'aria-label': 'Help', text: '?' });
  const dialog = el('dialog', { id: 'notes-ai-dialog', class: 'confirm-dialog notes-ai-dialog', 'aria-labelledby': 'notes-ai-title' }, [
    el('div', { class: 'export-dialog-head' }, [el('h2', { id: 'notes-ai-title', text: 'Copy for AI' }), help]),
    el('label', { for: 'notes-ai-request', text: 'Request' }), request,
    el('div', { class: 'notes-ai-copy-row' }, [copy, copied]),
    el('p', { class: 'field-hint', text: `The prompt contains the notes, ${found ? `the ${found} item${found === 1 ? '' : 's'} that Check finds in them, ` : ''}the netlist, the values, and the equations of this design.` }),
    el('label', { for: 'notes-ai-answer', text: 'Answer' }), answer,
    error, warnings, diffView,
    el('div', { class: 'dialog-actions' }, [correct, cancel, submit]),
  ]);

  let diff = [];
  let chosen = [];
  let problems = [];
  let base = '';
  const toClipboard = async (text, done) => {
    try {
      await navigator.clipboard.writeText(text);
      copied.textContent = done;
    } catch (err) {
      copied.textContent = '';
      error.textContent = `Cannot copy: ${err.message || err}`;
      error.hidden = false;
    }
  };
  const syncApply = () => {
    const count = chosen.filter(Boolean).length;
    submit.disabled = !count;
    submit.textContent = count && count < chosen.length ? `Apply ${count} of ${chosen.length}` : 'Apply';
  };
  /** Read the answer again: its error, or its problems and its changes. */
  const read = () => {
    diff = [];
    chosen = [];
    problems = [];
    error.hidden = true;
    const text = answer.value;
    if (text.trim()) {
      const result = readNotesAnswer(text);
      base = notes();
      if (!result.ok) problems = [error.textContent = result.error];
      else {
        // The line breaks at the end of the notes are no change.
        diff = notesDiff(base, result.notes + (base ? base.match(/\n*$/)[0] : '\n'));
        chosen = diff.filter((run) => !run.same).map(() => true);
        problems = checkNotesAnswer(editor.circuit, result, { designs: designs() });
        if (!chosen.length) error.textContent = 'The answer does not change the notes.';
      }
      error.hidden = result.ok && chosen.length > 0;
    }
    const listed = chosen.length ? problems : [];
    warnings.replaceChildren(...listed.map((message) => el('li', { text: message })));
    warnings.hidden = !listed.length;
    correct.hidden = !problems.length;
    diffView.replaceChildren(...(chosen.length ? diffNodes(diff, (index, on) => { chosen[index] = on; syncApply(); }) : []));
    diffView.hidden = !chosen.length;
    syncApply();
  };

  copy.addEventListener('click', () => {
    lastRequest = request.value;
    void toClipboard(notesPrompt(editor.circuit, { name: editor.currentCircuitName || 'Design', request: request.value, designs: designs() }), 'Copied. Paste it into an AI chat.');
  });
  correct.addEventListener('click', () => void toClipboard(correctionPrompt(editor.circuit, problems), 'Copied. Paste it into the same chat.'));
  answer.addEventListener('input', read);
  // A new answer replaces the one before it.
  answer.addEventListener('paste', () => answer.select());
  cancel.addEventListener('click', () => dialog.close());
  help.addEventListener('click', () => help.dispatchEvent(new CustomEvent('guide-request', { bubbles: true, detail: { id: 'notes-ai' } })));
  submit.addEventListener('click', () => {
    // Changed in the meantime (a script): show the changes to the notes as they are now.
    if (notes() !== base) { read(); return; }
    const count = chosen.filter(Boolean).length;
    // Closed first: the notes' field takes no focus, and so no text, under an open dialog.
    const text = textWithChanges(diff, (index) => chosen[index]);
    dialog.close();
    apply(text);
    logLine(`Applied ${count} change${count === 1 ? '' : 's'} to the notes.`, 'status');
  });
  // The editor's keys do not act under the dialog.
  dialog.addEventListener('keydown', (ev) => ev.stopPropagation());
  dialog.addEventListener('close', () => { lastRequest = request.value; dialog.remove(); }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  request.focus();
}
