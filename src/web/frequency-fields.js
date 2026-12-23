/**
 * The frequency fields of the signal-flow windows: each reads f/fs, or
 * hertz for a filter with no sampler (test-frequency.js). A field marked with
 * `data-frequency` shows its unit beside it and in its name.
 */

import { blankFrequency, frequencyFieldText, frequencyUnit } from '../core/analysis/test-frequency.js';
import { editor } from './editor-state.js';

/** Set the unit of each marked field in `root`, and on a test's field the
 *  frequency that it means when it is blank (at the numbers `values`). */
export function refreshFrequencyFields(root, values) {
  const unit = frequencyUnit(editor.circuit);
  let blank = null;
  for (const field of root?.querySelectorAll('[data-frequency]') || []) {
    field.setAttribute('aria-label', field.getAttribute('aria-label').replace(/(f\/fs|Hz)$/, unit));
    const beside = field.closest('.control-pair')?.querySelector('.control-unit');
    if (beside) beside.textContent = unit;
    if (field.dataset.frequency !== 'test') continue;
    blank ??= frequencyFieldText(editor.circuit, blankFrequency(editor.circuit, values));
    field.placeholder = blank;
  }
}
