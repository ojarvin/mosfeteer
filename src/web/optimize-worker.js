/**
 * A worker thread for the coefficient optimizer (optimize-ui.js) and the
 * simulated spectrum (signal-flow-ui.js), so the editor stays responsive
 * when they run. For the optimizer it rebuilds the diagram from its JSON,
 * prepares the objective after (core/analysis/optimize.js), and scores each
 * batch of coefficient numbers it is sent (the quick test, or the long one
 * for `{ verify }`). For `spectrum` it simulates the diagram after and takes
 * its output's spectrum, and `measures` measures one point of a sweep
 * (core/analysis/spectrum-run.js). For `derive` it derives the small-signal
 * report (core/analysis/derive.js) for the analysis window.
 */

import { Circuit } from '../core/model.js';
import { prepareObjective, scoreRequest } from '../core/analysis/optimize.js';
import { simulatedMeasures, simulatedSpectrum } from '../core/analysis/spectrum-run.js';
import { deriveSmallSignal } from '../core/analysis/derive.js';
import { watchOperationSteps } from '../core/analysis/rational.js';

const PROGRESS_MS = 250; // the least time between two progress messages of a derive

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
  } else if (data.type === 'derive') {
    let report;
    // The page shows how far a long solve has come, at most four times a second.
    let told = 0;
    watchOperationSteps((steps) => {
      const now = Date.now();
      if (now - told < PROGRESS_MS) return;
      told = now;
      self.postMessage({ type: 'derive-progress', id: data.id, steps });
    });
    try {
      report = deriveSmallSignal(Circuit.fromJSON(data.circuit), data.form);
    } catch (error) {
      self.postMessage({ type: 'derived', id: data.id, error: error.message });
      return;
    } finally {
      watchOperationSteps(null);
    }
    // The solve's arithmetic (functions) stays here: the window does not read it.
    if (report.details?.pipeline?.system) delete report.details.pipeline.system.ops;
    try {
      self.postMessage({ type: 'derived', id: data.id, report });
    } catch {
      // A report that cannot be copied: the page derives it again itself.
      self.postMessage({ type: 'derived', id: data.id, here: true });
    }
  } else if (data.type === 'measures') {
    self.postMessage({ type: 'measures', id: data.id, index: data.index, ...simulatedMeasures(data) });
  }
});
