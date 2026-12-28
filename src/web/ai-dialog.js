/**
 * Copy for AI: the design written with an AI chat that has no link to the
 * editor. The dialog has two tasks. Notes (core/notes-prompt.js) writes or
 * corrects the notes. Drawing (core/circuit-prompt.js) draws or changes the
 * circuit with a script of commands, and can change the notes too. The
 * dialog copies a prompt, takes the answer pasted back, says what is wrong
 * with it, and shows what changes. Apply makes the change, one undo step.
 * Nothing is sent from here: the user takes the prompt to the chat. The
 * drawing is as the script places it: nothing here moves a part.
 */

import { circuitCorrectionPrompt, circuitPrompt, readCircuitAnswer, trialCircuitAnswer } from '../core/circuit-prompt.js';
import { Circuit } from '../core/model.js';
import { clearNewLabels } from '../core/tidy.js';
import { runCommand } from '../core/commands.js';
import { checkNotes, notesCheckCount } from '../core/notes-check.js';
import { notesDiff, textWithChanges, wordDiff } from '../core/notes-diff.js';
import { checkNotesAnswer, correctionPrompt, DEFAULT_REQUEST, notesPrompt, readNotesAnswer } from '../core/notes-prompt.js';
import { svgString } from '../core/render.js';
import { element as el } from './dom.js';
import { editor } from './editor-state.js';
import { compactLayout } from './compact-layout.js';
import { workspaceDesigns } from './hierarchy.js';
import { applyJson, markModelChanged, recordHistoryEntry, render, snapshot } from './main.js';
import { changeNotes } from './notes-window.js';
import { logLine } from './status-bar-ui.js';

/** The tasks of the dialog. */
const AI_TASKS = Object.freeze(['drawing', 'notes']);

/** The lines shown around a change. */
const CONTEXT_LINES = 2;

/** The last request of each task, kept for the next prompt of this session. */
const lastRequest = { drawing: '', notes: '' };
/** The task of the last dialog. */
let lastTask = 'drawing';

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

/** The names of the workspace's designs, to find links to none. */
const designNames = () => workspaceDesigns().map((doc) => doc.name);

/** How many parts a drawing has, solder dots and tool figures left out. */
const partCount = (circuit) => [...circuit.components.values()].filter((part) => part.type !== 'solder' && !part.figure).length;

/**
 * Run the commands of an answer on the design, and put in its notes, one
 * undo step. At an error the design goes back as it was. Returns the error,
 * or null.
 */
function applyScript(commands, notes) {
  const before = snapshot();
  const labels = new Set(editor.circuit.labels.keys());
  for (const { line: at, text } of commands) {
    try {
      runCommand(editor.circuit, text);
    } catch (err) {
      applyJson(before);
      render();
      return `Line ${at} "${text}": ${err.message || err}`;
    }
  }
  clearNewLabels(editor.circuit, labels);
  if (notes !== null) editor.circuit.notes = notes;
  recordHistoryEntry(before);
  markModelChanged();
  render();
  return null;
}

/** What each task says, asks for, and does. */
const TASKS = {
  notes: {
    label: 'Notes',
    placeholder: () => DEFAULT_REQUEST,
    hint: () => {
      const found = notesCheckCount(checkNotes(editor.circuit, editor.circuit.notes || '', { designs: designNames() }));
      return `The prompt contains the notes, ${found ? `the ${found} item${found === 1 ? '' : 's'} that Check finds in them, ` : ''}the netlist, the values, and the equations of this design.`;
    },
    prompt: (request) => notesPrompt(editor.circuit, { name: editor.currentCircuitName || 'Design', request, designs: designNames() }),
    correction: (problems) => correctionPrompt(editor.circuit, problems),
  },
  drawing: {
    label: 'Drawing',
    placeholder: () => (partCount(editor.circuit) ? 'Change the circuit, for example: Add a cascode to M1.' : 'Describe the circuit to draw, for example: A two-stage Miller op amp with its bias.'),
    hint: () => `The prompt contains ${partCount(editor.circuit) ? 'the drawing with the place of each part and wire, ' : ''}the part types with their pins, the rules of a good drawing, ${(editor.circuit.notes || '').trim() ? 'the commands, and the notes' : 'and the commands'}.`,
    prompt: (request) => circuitPrompt(editor.circuit, { name: editor.currentCircuitName || 'Design', request }),
    correction: (problems) => circuitCorrectionPrompt(editor.circuit, problems),
  },
};

/**
 * Test the answer `text` of an AI that controls this browser
 * (`window.__tryAnswer`): the script runs on a new, empty drawing, and the
 * open design does not change. The result is shown above the page, for a
 * screenshot, until it closes or the next test starts.
 * Returns `{ ok, problems }`; `ok` is true if the editor can apply the script.
 */
export function tryAnswer(text) {
  document.getElementById('answer-test')?.remove();
  const read = readCircuitAnswer(String(text));
  if (!read.ok) return { ok: false, problems: [read.error] };
  const trial = trialCircuitAnswer(new Circuit(), read);
  const problems = trial.error ? [trial.error, ...trial.problems] : trial.problems;
  const picture = el('div', { class: 'ai-preview', role: 'img', 'aria-label': 'The drawing of the tested answer' });
  picture.innerHTML = svgString(trial.circuit, { terminals: false, junctions: false, background: false, themeInk: true, emptyHint: false });
  const close = el('button', { type: 'button', text: 'Close' });
  const dialog = el('dialog', { id: 'answer-test', class: 'confirm-dialog answer-test', 'aria-label': 'Test of an AI answer' }, [
    picture,
    el('p', { class: 'field-hint', text: problems.length ? `${problems.length} problem${problems.length === 1 ? '' : 's'}. The open design did not change.` : 'No problems. The open design did not change.' }),
    el('div', { class: 'dialog-actions' }, [close]),
  ]);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (ev) => ev.stopPropagation());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  return { ok: trial.ok, problems };
}

/**
 * Open the dialog on task `task` (AI_TASKS), else on the task of the last
 * one.
 */
export function openAiDialog({ task = lastTask } = {}) {
  document.getElementById('ai-dialog')?.remove();
  let current = AI_TASKS.includes(task) ? task : 'drawing';
  const tabs = AI_TASKS.map((name) => el('button', { type: 'button', 'data-task': name, 'aria-pressed': 'false', text: TASKS[name].label }));
  const taskRow = el('div', { id: 'ai-task', class: 'segmented ai-task', role: 'group', 'aria-label': 'Task' }, tabs);
  const request = el('textarea', { id: 'ai-request', rows: '3', spellcheck: 'true' });
  const copy = el('button', { type: 'button', id: 'ai-copy', class: 'confirm-action', text: 'Copy prompt' });
  const copied = el('span', { class: 'field-hint', role: 'status' });
  const hint = el('p', { class: 'field-hint ai-contains' });
  const answer = el('textarea', { id: 'ai-answer', rows: '3', placeholder: 'Paste the answer of the AI', spellcheck: 'false' });
  const error = el('p', { class: 'page-guide-error', role: 'alert', hidden: true });
  const warnings = el('ul', { class: 'ai-warnings', 'aria-label': 'Problems in the answer', hidden: true });
  const summary = el('p', { class: 'field-hint ai-summary', hidden: true });
  const preview = el('div', { class: 'ai-preview', role: 'img', 'aria-label': 'The drawing after the answer', hidden: true });
  const diffView = el('div', { class: 'notes-diff', role: 'group', 'aria-label': 'Changes', hidden: true });
  const correct = el('button', { type: 'button', id: 'ai-correct', title: 'Copy a message that asks the AI to correct these problems', text: 'Copy problems', hidden: true });
  const submit = el('button', { type: 'button', id: 'ai-apply', class: 'confirm-action', text: 'Apply', disabled: true });
  const cancel = el('button', { type: 'button', text: 'Cancel' });
  const help = el('button', { type: 'button', class: 'floating-window-help', title: 'Help', 'aria-label': 'Help', text: '?' });
  const dialog = el('dialog', { id: 'ai-dialog', class: 'confirm-dialog ai-dialog', 'aria-labelledby': 'ai-title' }, [
    el('div', { class: 'export-dialog-head' }, [el('h2', { id: 'ai-title', text: 'Copy for AI' }), help]),
    taskRow,
    el('label', { for: 'ai-request', text: 'Request' }), request,
    el('div', { class: 'ai-copy-row' }, [copy, copied]),
    hint,
    el('label', { for: 'ai-answer', text: 'Answer' }), answer,
    error, warnings, summary, preview, diffView,
    el('div', { class: 'dialog-actions' }, [correct, cancel, submit]),
  ]);

  // The state of the answer read last.
  let diff = [];
  let chosen = [];
  let problems = [];
  let base = '';
  let script = null;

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
    if (current === 'drawing') {
      submit.disabled = !script;
      submit.textContent = 'Apply';
      return;
    }
    const count = chosen.filter(Boolean).length;
    submit.disabled = !count;
    submit.textContent = count && count < chosen.length ? `Apply ${count} of ${chosen.length}` : 'Apply';
  };
  const showProblems = (listed) => {
    warnings.replaceChildren(...listed.map((message) => el('li', { text: message })));
    warnings.hidden = !listed.length;
    correct.hidden = !problems.length;
  };
  const fail = (message) => {
    problems = [message];
    error.textContent = message;
    error.hidden = false;
  };

  /** Read a notes answer: its error, or its problems and its changes. */
  const readNotes = (text) => {
    const result = readNotesAnswer(text);
    base = editor.circuit.notes || '';
    if (!result.ok) { fail(result.error); return; }
    // The line breaks at the end of the notes are no change.
    diff = notesDiff(base, result.notes + (base ? base.match(/\n*$/)[0] : '\n'));
    chosen = diff.filter((run) => !run.same).map(() => true);
    problems = checkNotesAnswer(editor.circuit, result, { designs: designNames() });
    if (!chosen.length) fail('The answer does not change the notes.');
    showProblems(chosen.length ? problems : []);
    diffView.replaceChildren(...(chosen.length ? diffNodes(diff, (index, on) => { chosen[index] = on; syncApply(); }) : []));
    diffView.hidden = !chosen.length;
  };

  /** Read a drawing answer: try it on a copy, then show its problems and
   *  the drawing it makes. */
  const readDrawing = (text) => {
    const result = readCircuitAnswer(text);
    if (!result.ok) { fail(result.error); return; }
    base = snapshot();
    const trial = trialCircuitAnswer(editor.circuit, result, { designs: designNames() });
    problems = trial.error ? [trial.error, ...trial.problems] : trial.problems;
    if (trial.error) {
      error.textContent = trial.error;
      error.hidden = false;
    }
    showProblems(trial.problems);
    if (!trial.ok) return;
    script = { commands: result.commands, notes: result.notes?.notes ?? null };
    const parts = partCount(trial.circuit) - partCount(editor.circuit);
    summary.textContent = `The script has ${result.commands.length} command${result.commands.length === 1 ? '' : 's'}. ${parts > 0 ? `It adds ${parts} part${parts === 1 ? '' : 's'}. ` : parts < 0 ? `It removes ${-parts} part${parts === -1 ? '' : 's'}. ` : ''}${script.notes !== null ? 'It changes the notes.' : ''}`.trim();
    summary.hidden = false;
    preview.innerHTML = svgString(trial.circuit, { terminals: false, junctions: false, background: false, themeInk: true, emptyHint: false });
    preview.hidden = false;
  };

  /** Read the answer again. */
  const read = () => {
    diff = [];
    chosen = [];
    problems = [];
    script = null;
    error.hidden = true;
    summary.hidden = true;
    preview.hidden = true;
    preview.replaceChildren();
    diffView.hidden = true;
    diffView.replaceChildren();
    showProblems([]);
    const text = answer.value;
    if (text.trim()) (current === 'drawing' ? readDrawing : readNotes)(text);
    syncApply();
  };

  const showTask = (name) => {
    if (request.value.trim() || !lastRequest[current]) lastRequest[current] = request.value;
    current = name;
    lastTask = name;
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.task === name));
    request.value = lastRequest[name];
    request.placeholder = TASKS[name].placeholder();
    hint.textContent = TASKS[name].hint();
    copied.textContent = '';
    read();
  };

  taskRow.addEventListener('click', (ev) => {
    const tab = ev.target.closest('[data-task]');
    if (tab && tab.dataset.task !== current) showTask(tab.dataset.task);
  });
  copy.addEventListener('click', () => {
    lastRequest[current] = request.value;
    if (current === 'drawing' && !request.value.trim()) {
      error.textContent = 'Type what the AI must draw or change.';
      error.hidden = false;
      request.focus();
      return;
    }
    void toClipboard(TASKS[current].prompt(request.value), 'Copied. Paste it into an AI chat.');
  });
  correct.addEventListener('click', () => void toClipboard(TASKS[current].correction(problems), 'Copied. Paste it into the same chat.'));
  answer.addEventListener('input', read);
  // A new answer replaces the one before it.
  answer.addEventListener('paste', () => answer.select());
  cancel.addEventListener('click', () => dialog.close());
  help.addEventListener('click', () => help.dispatchEvent(new CustomEvent('guide-request', { bubbles: true, detail: { id: 'ai' } })));
  submit.addEventListener('click', () => {
    if (current === 'drawing') {
      // Changed in the meantime (a script): try the answer again.
      if (!script || snapshot() !== base) { read(); return; }
      const { commands, notes } = script;
      dialog.close();
      const failed = applyScript(commands, notes);
      logLine(failed || `Applied the script of the AI: ${commands.length} command${commands.length === 1 ? '' : 's'}.`, failed ? 'error' : 'status');
      return;
    }
    if ((editor.circuit.notes || '') !== base) { read(); return; }
    const count = chosen.filter(Boolean).length;
    // Closed first: the notes' field takes no focus, and so no text, under an open dialog.
    const text = textWithChanges(diff, (index) => chosen[index]);
    dialog.close();
    changeNotes(text);
    logLine(`Applied ${count} change${count === 1 ? '' : 's'} to the notes.`, 'status');
  });
  // The editor's keys do not act under the dialog.
  dialog.addEventListener('keydown', (ev) => ev.stopPropagation());
  dialog.addEventListener('close', () => { lastRequest[current] = request.value; dialog.remove(); }, { once: true });
  showTask(current);
  document.body.append(dialog);
  dialog.showModal();
  // In the touch layout, the keyboard waits for a tap: it covers the dialog.
  if (!compactLayout()) request.focus();
}

/** The menu item Copy for AI… opens the dialog. */
export function installAiDialog() {
  document.getElementById('btn-ai')?.addEventListener('click', () => openAiDialog());
}
