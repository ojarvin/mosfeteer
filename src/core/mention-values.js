/**
 * A part's size or value in the text of the notes: `@M1.W` reads 2 µm and
 * `@R1.value` reads 10 kΩ, from the part as it is now. The mention before
 * the dot is an ordinary one (notes.js), so a rename and a hover act on it
 * as on any other.
 */

import { mosSizeTex } from './mos-size.js';
import { resolveMention } from './notes.js';
import { isNumberValue, valueTex, valueText } from './part-value.js';
import { lengthText, partKind } from './parts-table.js';
import { stripMathDelimiters } from './tex-markup.js';

/** What each kind of part can show, by the field's name in lower case. */
const FIELDS = {
  size: {
    w: ({ size }) => ({ text: lengthText(size.w) }),
    l: ({ size }) => ({ text: lengthText(size.l) }),
    m: ({ size }) => ({ text: String(size.m) }),
    size: ({ size }) => ({ tex: stripMathDelimiters(mosSizeTex(size)) }),
  },
  value: {
    value: ({ value, type }) => (isNumberValue(value, type) ? { text: valueText(value, type) } : { tex: valueTex(value, type) }),
  },
};

/** The names of those fields as they are written. */
const FIELD_NAMES = { size: ['size', 'W', 'L', 'm'], value: ['value'] };

const filled = (component) => (partKind(component) === 'size' ? !!component.size : !!String(component.value ?? '').trim());

/**
 * What `@name.field` shows in `circuit`: `{ text }`, or `{ tex }` for math,
 * or `{ missing }` with the reason. Null when `name` is no part with a size
 * or a value: the dot is then text after an ordinary mention.
 */
export function mentionValue(circuit, name, field) {
  const found = resolveMention(circuit, name);
  const component = found?.kind === 'component' ? circuit.components.get(found.refdes) : null;
  const kind = partKind(component);
  if (!kind) return null;
  const read = FIELDS[kind][String(field).toLowerCase()];
  if (!read) return { missing: `${component.refdes} has no ${field}` };
  return filled(component) ? read(component) : { missing: `${component.refdes} has no ${kind}` };
}

/** The values a part can show now: `[{ field, text }]`, `text` plain. */
export function partValues(component) {
  const kind = partKind(component);
  if (!kind || !filled(component)) return [];
  const { size } = component;
  return FIELD_NAMES[kind].map((field) => {
    const shown = FIELDS[kind][field.toLowerCase()](component);
    return { field, text: field === 'size' ? `${lengthText(size.w)} / ${lengthText(size.l)}${size.m > 1 ? `, m = ${size.m}` : ''}` : shown.text ?? shown.tex };
  });
}
