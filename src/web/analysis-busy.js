/**
 * The analysis window's busy dots (busy-indicator.js), beside its title
 * when a Derive runs, whichever mode's: `deriving(work)` shows them, runs
 * `work` after they are on screen, and leaves them up a moment past a quick
 * one, so a Derive reads as one even when it is fast.
 *
 * `analyzeInThread(job, button)` runs an analysis in a worker thread
 * (optimize-worker.js): the small-signal Derive (`derive`), the signal-flow
 * one (`signal-flow`), and the switched-capacitor one (`switched-cap`).
 * The page stays responsive, the solve there has a large budget, and Stop
 * ends it: the mode's Derive button is Stop during the run, and
 * `stopDerive()` stops it. A run longer than one second shows its time and
 * its steps above the window's buttons. Where no worker starts, the mode
 * derives here, with the default budget.
 */

import { afterPaint, busyIndicator } from './busy-indicator.js';
import { startWorker } from './worker-thread.js';
import { inputText } from './touch-bar.js';
import { numberText } from '../core/number-text.js';
import { analysisSignature } from '../core/model.js';
import { editor } from './editor-state.js';
import { revisionCurrent } from './main.js';

/** What an analysis reads now, for readingCurrent: the drawing's revision
 *  and its signature (model.js analysisSignature). `extra(circuit)` gives
 *  what the mode reads beside it, as a string. */
export function readDrawing(extra = () => '') {
  return { revision: editor.modelRevision, signature: `${analysisSignature(editor.circuit)}\n${extra(editor.circuit)}` };
}

/** Whether a result derived at `reading` still describes the drawing: no
 *  edit after it but settings changes, or none that an analysis reads (a
 *  table annotated, a label or a part moved). */
export function readingCurrent(reading, extra) {
  if (!reading) return false;
  return revisionCurrent(reading.revision) || readDrawing(extra).signature === reading.signature;
}

const SHOWN_AT_LEAST = 250; // ms
const PROGRESS_SHOWN_MS = 1000; // a run this long shows its progress

const busy = busyIndicator({ label: 'Deriving' });
let pending = 0;

function showDots() {
  if (!busy.el.isConnected) document.getElementById('analysis-dialog-title')?.after(busy.el);
  const run = ++pending;
  busy.set('derive', true);
  const shown = performance.now();
  // A newer Derive keeps them up until it is done.
  return () => setTimeout(() => { if (run === pending) busy.set('derive', false); }, Math.max(0, SHOWN_AT_LEAST - (performance.now() - shown)));
}

/** Run a Derive's `work` with the dots shown. */
export function deriving(work) {
  const hide = showDots();
  afterPaint(() => {
    try {
      work();
    } finally {
      hide();
    }
  });
}

/** A Derive button's label: Stop during its run. */
function setButtonBusy(button, on) {
  if (!button) return;
  const text = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
  if (text) text.textContent = on ? 'Stop' : 'Derive';
  button.title = on ? 'Stop the derivation (Enter)' : 'Derive (Enter)';
  button.classList.toggle('is-busy', on);
  button.closest('form')?.setAttribute('aria-busy', String(on));
}

/** The line above the window's buttons that tells how far a long run has
 *  come: its time and its steps, each second. Returns { steps(count), stop() }. */
function showProgress() {
  const el = document.getElementById('analysis-progress');
  const start = performance.now();
  let steps = 0;
  const show = () => {
    if (!el) return;
    const seconds = Math.round((performance.now() - start) / 1000);
    const done = steps ? `, ${numberText(steps / 1e6, 2)} million steps` : '';
    el.textContent = inputText(`Deriving: ${seconds} s${done}. To stop, click Stop.`);
    el.hidden = false;
  };
  let ticker = setTimeout(function tick() {
    show();
    ticker = setTimeout(tick, 1000);
  }, PROGRESS_SHOWN_MS);
  return {
    steps: (count) => { steps = count; },
    stop: () => {
      clearTimeout(ticker);
      if (el) el.hidden = true;
    },
  };
}

let thread = null;
let threadJob = null;
let nextJob = 0;

/**
 * Run `job` ({ type, ...its data }) in the worker thread, with the dots,
 * `button` as Stop, and the progress line. Resolves to `{ result }`,
 * `{ error }`, `{ here: true }` when the page must run it itself, or
 * `{ stopped: true }` after `stopDerive()` or a newer run.
 */
export function analyzeInThread(job, button = null) {
  stopDerive();
  thread ||= startWorker();
  if (!thread) return Promise.resolve({ here: true });
  const hide = showDots();
  const progress = showProgress();
  setButtonBusy(button, true);
  const id = ++nextJob;
  return new Promise((resolve) => {
    const finish = (outcome) => {
      if (threadJob?.id !== id) return;
      threadJob = null;
      thread?.removeEventListener('message', onMessage);
      thread?.removeEventListener('error', onError);
      hide();
      progress.stop();
      setButtonBusy(button, false);
      resolve(outcome);
    };
    const onMessage = ({ data }) => {
      if (data?.id !== id) return;
      if (data.type === 'analysis-progress') progress.steps(data.steps);
      if (data.type !== 'analyzed') return;
      finish(data.here ? { here: true } : data.error ? { error: data.error } : { result: data.result });
    };
    // A worker that cannot run answers nothing: the next Derive starts a new one.
    const onError = () => {
      if (threadJob?.id !== id) return;
      finish({ here: true });
      thread?.terminate();
      thread = null;
    };
    threadJob = { id, finish };
    thread.addEventListener('message', onMessage);
    thread.addEventListener('error', onError);
    thread.postMessage({ ...job, id });
  });
}

/** Stop the run that goes on: the thread ends, and a new one starts for
 *  the next Derive. Returns false when no run goes on. */
export function stopDerive() {
  if (!threadJob) return false;
  const { finish } = threadJob;
  thread?.terminate();
  thread = null;
  finish({ stopped: true });
  return true;
}
