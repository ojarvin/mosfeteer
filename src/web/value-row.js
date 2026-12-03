/**
 * A value as the analysis windows set one: its symbol, a slider stepping
 * through E24 values (log scale), and a field to type a value. The
 * small-signal analysis's Values (bode-ui.js), the switched-capacitor
 * mode's capacitances (switched-cap-ui.js), and the signal-flow
 * coefficients (signal-flow-ui.js, with links and fractions in the field)
 * are rows of these.
 */

import { texToMathML } from '../core/render.js';
import { numberText } from '../core/number-text.js';
import { indexE24, stepE24 } from './e-series.js';
import { element as el, onFieldCommit } from './dom.js';

/** A positive number typed, its slider position that number. */
function positive(text) {
  const number = Number(text.trim());
  if (!(text.trim() !== '' && Number.isFinite(number) && number > 0)) throw new Error('A positive number');
  return number;
}

/**
 * `onValue(number)` hears the slider as it slides (an E24 value) and a
 * value typed in, after entered (Enter, or leaving the field); for the
 * slider it can return the text the field shows then. `onSlide(true)` and
 * `onSlide(false)` the slider taken and let go. `min`/`max` are the
 * slider's E24 steps (e-series.js PER_DECADE a decade). `field`: the
 * field's own `text`, `title`, and `commit(text)` -- it takes the typed
 * text and returns the magnitude the slider moves to (null: it stays),
 * or throws, its message the field's title; by default a positive number
 * is the value.
 */
export function valueRow({ name, tex, value, min, max, onValue, onSlide = () => {}, title = '', className = '', field: own = {} }) {
  const label = el('span', { class: 'signal-flow-coefficient-name' });
  label.innerHTML = texToMathML(tex);
  const slider = el('input', { type: 'range', min: String(min), max: String(max), step: '1', 'aria-label': `${name}: slide to change` });
  slider.value = String(indexE24(Math.abs(value) || 1));
  const fieldTitle = own.title ?? 'A positive number';
  const field = el('input', { type: 'text', class: 'signal-flow-coefficient-value', 'aria-label': `${name}: value`, title: fieldTitle, value: own.text ?? numberText(value) });
  const row = el('div', { class: `signal-flow-coefficient${className ? ` ${className}` : ''}`, 'data-name': name, ...(title ? { title } : {}) }, [label, slider, field]);
  slider.addEventListener('input', () => {
    onSlide(true);
    const next = stepE24(Number(slider.value));
    field.classList.remove('invalid');
    field.title = fieldTitle;
    field.value = onValue(next) ?? String(next);
  });
  slider.addEventListener('change', () => onSlide(false));
  const commit = own.commit || ((text) => {
    const number = positive(text);
    onValue(number);
    return number;
  });
  onFieldCommit(field, (text) => {
    field.classList.remove('invalid');
    field.title = fieldTitle;
    let magnitude;
    try {
      magnitude = commit(text);
    } catch (err) {
      field.classList.add('invalid');
      field.title = err.message;
      return;
    }
    if (magnitude) slider.value = String(indexE24(Math.abs(magnitude)));
  });
  return row;
}
