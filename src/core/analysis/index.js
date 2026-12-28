import { analyzeSmallSignalV2 } from './engine.js';
import { adaptCombinedReport } from './report-adapter.js';

/** Run one exact symbolic solve and expose the stable combined report shape. */
export function analyzeSmallSignal(circuit, options = {}) {
  return adaptCombinedReport(analyzeSmallSignalV2(circuit, options));
}
