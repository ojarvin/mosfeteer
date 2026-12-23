/**
 * Worker threads (optimize-worker.js) for work that can hold the page:
 * a Derive, the optimizer's scoring, the simulated spectrum. From the module
 * beside the page, or, in the browser-only build, which has no such file,
 * from the bundle's own source. It runs with the worker as its entry (a blob).
 */

import { afterPaint } from './busy-indicator.js';

let workerUrl = null;

/** A new worker thread, or null where none can start (the work then runs
 *  in this thread). */
export function startWorker() {
  if (typeof Worker === 'undefined') return null;
  try {
    const bundle = globalThis.__MOSFETEER_BUNDLE;
    if (!bundle) return new Worker('optimize-worker.js', { type: 'module' });
    workerUrl ||= URL.createObjectURL(new Blob([`(${bundle})("src/web/optimize-worker.js");`], { type: 'text/javascript' }));
    return new Worker(workerUrl);
  } catch {
    return null;
  }
}

/**
 * Runs of one `type` of work in a worker of their own, kept between runs,
 * the latest ask winning: a run still going for an older one is stopped.
 * `here(request)` does the work in this thread where no worker can run,
 * after the page paints. `ask(request, done)` runs one, `done(result)`
 * called only when no other ask came after it; `drop()` stops the run and forgets it.
 */
export function latestRunner(type, here) {
  let latest = 0;
  let worker = null;
  let busy = false;
  const stop = () => { worker?.terminate(); worker = null; busy = false; };
  return {
    drop() {
      latest += 1;
      if (busy) stop();
    },
    ask(request, done) {
      const run = ++latest;
      const finish = (result) => { if (run === latest) done(result); };
      if (busy) stop();
      worker ||= startWorker();
      if (!worker) { afterPaint(() => { if (run === latest) finish(here(request)); }); return; }
      busy = true;
      worker.onmessage = ({ data }) => {
        if (data.type !== type || data.id !== run) return;
        busy = false;
        finish(data);
      };
      worker.onerror = (ev) => {
        // A worker that cannot run: this thread takes the run, and the next one tries again.
        ev.preventDefault?.();
        stop();
        if (run === latest) finish(here(request));
      };
      worker.postMessage({ ...request, type, id: run });
    },
  };
}
