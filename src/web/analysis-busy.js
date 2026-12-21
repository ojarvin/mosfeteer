/**
 * The analysis window's busy dots (busy-indicator.js), beside its title
 * when a Derive runs, whichever mode's: `deriving(work)` shows them, runs
 * `work` after they are on screen, and leaves them up a moment past a quick
 * one, so a Derive reads as one even when it is fast.
 *
 * `deriveInThread(circuit, form, onProgress)` derives the small-signal
 * report in a worker thread (optimize-worker.js). The page stays
 * responsive, and `stopDerive()` stops the solve: the solve there has a
 * large budget, and `onProgress(steps)` tells how far it has come. Where no
 * worker starts, it derives here, with the default budget.
 */

import { afterPaint, busyIndicator } from './busy-indicator.js';
import { startWorker } from './worker-thread.js';
import { STOPPABLE_MAX_OPERATIONS } from '../core/analysis/rational.js';

const SHOWN_AT_LEAST = 250; // ms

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

let thread = null;
let threadJob = null;
let nextJob = 0;

/**
 * Derive in the worker thread, with the dots shown. Resolves to
 * `{ report }`, `{ error }`, `{ here: true }` when the page must derive it
 * itself, or `{ stopped: true }` after `stopDerive()`.
 */
export function deriveInThread(circuitJson, form, onProgress = () => {}) {
  stopDerive();
  thread ||= startWorker();
  if (!thread) return Promise.resolve({ here: true });
  const hide = showDots();
  const id = ++nextJob;
  return new Promise((resolve) => {
    const finish = (result) => {
      if (threadJob?.id !== id) return;
      threadJob = null;
      thread?.removeEventListener('message', onMessage);
      thread?.removeEventListener('error', onError);
      hide();
      resolve(result);
    };
    const onMessage = ({ data }) => {
      if (data?.id !== id) return;
      if (data.type === 'derive-progress') onProgress(data.steps);
      if (data.type !== 'derived') return;
      finish(data.here ? { here: true } : data.error ? { error: data.error } : { report: data.report });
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
    thread.postMessage({ type: 'derive', id, circuit: circuitJson, form: { ...form, maxOperations: STOPPABLE_MAX_OPERATIONS } });
  });
}

/** Stop the derive that runs: the thread ends, and a new one starts for
 *  the next Derive. Returns false when no derive runs. */
export function stopDerive() {
  if (!threadJob) return false;
  const { finish } = threadJob;
  thread?.terminate();
  thread = null;
  finish({ stopped: true });
  return true;
}
