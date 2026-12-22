/**
 * A worker thread for the coefficient optimizer (optimize-ui.js) and the
 * simulated spectrum (signal-flow-ui.js), so the editor stays responsive
 * when they run. For the optimizer it rebuilds the diagram from its JSON,
 * prepares the objective one time (core/analysis/optimize.js), and scores each
 * batch of coefficient numbers it is sent (the quick test, or the long one
 * for `{ verify }`). For `spectrum` it simulates the diagram one time and takes
 * its output's spectrum, `spectra` those of any nets, and `measures` measures one point of a sweep
 * (core/analysis/spectrum-run.js). For `derive`, `signal-flow`, and
 * `switched-cap` it runs the analysis window's Derive (`ANALYSES`).
 */

import { Circuit } from '../core/model.js';
import { prepareObjective, scoreRequest } from '../core/analysis/optimize.js';
import { simulatedMeasures, simulatedSpectra, simulatedSpectrum } from '../core/analysis/spectrum-run.js';
import { deriveSmallSignal } from '../core/analysis/derive.js';
import { STOPPABLE_MAX_OPERATIONS, watchOperationSteps } from '../core/analysis/rational.js';
import { analyzeSignalFlow } from '../core/analysis/signal-flow.js';
import { analyzeSwitchedCap, switchedCapStrays } from '../core/analysis/switched-cap.js';

const PROGRESS_MS = 250; // the least time between two progress messages of an analysis

/** The analyses that the window's Derive runs here (analysis-busy.js), each
 *  with the large budget: the page can stop them. */
const ANALYSES = {
  derive({ circuit, form }) {
    const report = deriveSmallSignal(Circuit.fromJSON(circuit), { ...form, maxOperations: STOPPABLE_MAX_OPERATIONS });
    // The solve's arithmetic (functions) stays here: the window does not read it.
    if (report.details?.pipeline?.system) delete report.details.pipeline.system.ops;
    return report;
  },
  'signal-flow': ({ circuit, options }) => analyzeSignalFlow(Circuit.fromJSON(circuit), options),
  'switched-cap'({ circuit, options, strays }) {
    const drawing = Circuit.fromJSON(circuit);
    const large = { maxOperations: STOPPABLE_MAX_OPERATIONS, strayMaxOperations: STOPPABLE_MAX_OPERATIONS };
    const result = analyzeSwitchedCap(drawing, { ...options, ...large });
    // The plates' strays, when asked for: H(z) again per plate node.
    return { result, strays: result.ok && strays ? switchedCapStrays(drawing, { ...options, ...large }) : null };
  },
};

/** Run one analysis of `ANALYSES`, and tell the page its steps on the way. */
function analyze(data) {
  // At most four times a second.
  let told = 0;
  watchOperationSteps((steps) => {
    const now = Date.now();
    if (now - told < PROGRESS_MS) return;
    told = now;
    self.postMessage({ type: 'analysis-progress', id: data.id, steps });
  });
  let result;
  try {
    result = ANALYSES[data.type](data);
  } catch (error) {
    self.postMessage({ type: 'analyzed', id: data.id, error: error.message });
    return;
  } finally {
    watchOperationSteps(null);
  }
  try {
    self.postMessage({ type: 'analyzed', id: data.id, result });
  } catch {
    // A result that cannot be copied: the page runs it again itself.
    self.postMessage({ type: 'analyzed', id: data.id, here: true });
  }
}

let objective = null;

self.addEventListener('message', ({ data }) => {
  if (data.type === 'init') {
    try {
      objective = prepareObjective(Circuit.fromJSON(data.circuit), data.problem);
      self.postMessage({ type: 'ready', ok: objective.ok, error: objective.error || null });
    } catch (error) {
      objective = null;
      self.postMessage({ type: 'ready', ok: false, error: error.message });
    }
  } else if (data.type === 'evaluate') {
    const scores = data.batch.map((request) => {
      try {
        return scoreRequest(objective, request);
      } catch (error) {
        return { violation: 1000, goal: 0, error: error.message };
      }
    });
    self.postMessage({ type: 'scores', id: data.id, scores });
  } else if (data.type === 'spectrum') {
    self.postMessage({ type: 'spectrum', id: data.id, ...simulatedSpectrum(data) });
  } else if (data.type === 'spectra') {
    self.postMessage({ type: 'spectra', id: data.id, ...simulatedSpectra(data) });
  } else if (Object.hasOwn(ANALYSES, data.type)) {
    analyze(data);
  } else if (data.type === 'measures') {
    self.postMessage({ type: 'measures', id: data.id, index: data.index, ...simulatedMeasures(data) });
  }
});
