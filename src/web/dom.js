import { parseLabelRuns } from '../core/model.js';
import { texToMathML } from '../core/render.js';

/** Whether the page shows the dark theme. */
export const darkTheme = () => document.documentElement.classList.contains('dark');

/**
 * A DOM element in one call: `props` sets `class`, `text`, `html`, `on…`
 * listeners, and attributes (true as a bare attribute; false, null, and
 * undefined left off), and `children` are appended.
 */
export function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children);
  if (FORM_FIELDS.has(tag) && !node.id && !node.name) {
    node.name = node.classList[0] || node.getAttribute('type') || tag;
    // The name is not for the browser to suggest values it saved.
    if (!node.hasAttribute('autocomplete')) node.setAttribute('autocomplete', 'off');
  }
  return node;
}

/** Show a dialog made for one use: its keys stay in it, and it leaves the
 *  page when it closes, which resolves the promise. */
export function showDialog(dialog) {
  dialog.addEventListener('keydown', (ev) => ev.stopPropagation());
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => { dialog.addEventListener('close', () => { dialog.remove(); resolve(); }, { once: true }); });
}

/** Follow a pressed pointer on `target` (captured there with `press`, the
 *  event of the press): `move` runs as it moves, and `end` when it goes up or is
 *  canceled. Returns a function that ends it. */
export function followPointer(target, press, move, end) {
  if (press) target.setPointerCapture(press.pointerId);
  const stop = (ev) => {
    target.removeEventListener('pointermove', move);
    for (const type of ['pointerup', 'pointercancel']) target.removeEventListener(type, stop);
    end(ev);
  };
  target.addEventListener('pointermove', move);
  for (const type of ['pointerup', 'pointercancel']) target.addEventListener(type, stop);
  return stop;
}

/** Edit in place in the field `input`: Enter ends it with `end(true)`, Escape
 *  with `end(false)`, and leaving the field with `end(leave)`, one time only
 *  (a field that is removed is left too). The keys typed in it go nowhere
 *  else. */
export function editInPlace(input, end, leave = false) {
  let open = true;
  const finish = (apply) => {
    if (open) {
      open = false;
      end(apply);
    }
  };
  input.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
    ev.preventDefault();
    finish(ev.key === 'Enter');
  });
  input.addEventListener('blur', () => finish(leave));
  input.focus();
  input.select();
}

/** The tags of the form fields. A field has an id or a name: the browser
 *  reports one without. */
const FORM_FIELDS = new Set(['input', 'select', 'textarea']);

/**
 * Put `text` in for start..end of a text field, as typing does: the field's
 * own undo (Ctrl+Z) takes it back. The field gets the focus, and the text
 * cursor goes after the text.
 */
export function replaceFieldText(field, start, end, text) {
  field.focus();
  field.setSelectionRange(start, end);
  if (!text && start === end) return;
  // With no text it is a delete.
  if (text ? document.execCommand?.('insertText', false, text) : document.execCommand?.('delete')) return;
  field.setRangeText(text, start, end, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Apply a text field when it is done with: Enter, or focus leaving it
 * changed -- never when it is being typed in. `apply(text)` hears each
 * new value one time; Enter applies the field only, so it stops there.
 */
export function onFieldCommit(input, apply) {
  let applied = input.value;
  // Typed after the last commit: a value set from elsewhere after it (by a
  // slider) and typed back to the one last applied applies too.
  let edited = false;
  const commit = () => {
    if (!edited && input.value === applied) return;
    edited = false;
    applied = input.value;
    apply(input.value);
  };
  input.addEventListener('input', () => { edited = true; });
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault();
    ev.stopPropagation();
    commit();
  });
}

/** Render `_{…}`/`^{…}` label markup as sub/superscript DOM text. */
export function appendMarkupText(el, text) {
  for (const run of parseLabelRuns(String(text))) {
    const node = run.sub || run.super ? document.createElement(run.sub ? 'sub' : 'sup') : document.createTextNode(run.text);
    if (run.sub || run.super) node.textContent = run.text;
    el.appendChild(node);
  }
}

/** An element whose text is label markup. */
export function markupElement(tag, props, text) {
  const node = element(tag, props);
  appendMarkupText(node, text);
  return node;
}

/** TeX as MathML in a span of `className`, inline or (`display`) on a line of its own. */
export function mathSpan(tex, className, display = false) {
  const span = element('span', { class: `${className}${display ? ' display' : ''}` });
  const markup = texToMathML(tex);
  span.innerHTML = display ? markup : markup.replace('display="block"', 'display="inline"');
  return span;
}

// Writes for what render() keeps up to date: it runs on each pointer
// frame, and a write of the same value still restyles or wakes observers.
export function setAttr(el, name, value) {
  if (el && el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function setText(el, text) {
  if (el && el.textContent !== text) el.textContent = text;
}

export function setHidden(el, hidden) {
  if (el && el.hidden !== hidden) el.hidden = hidden;
}

export function setClassName(el, name) {
  if (el && el.className !== name) el.className = name;
}

/** One named setting in a settings list (.signal-flow-swing-controls): its
 *  name in the names' column, then its controls in the field column (one
 *  width for each field) and, as text, its unit in the unit slot (empty
 *  without one). An empty name lines a button up under the fields. */
export function controlPair(name, ...controls) {
  const unit = controls.filter((control) => typeof control === 'string').join(' ');
  return element('div', { class: 'control-pair' }, [
    element('label', { text: name }),
    element('div', { class: 'control-value' }, [
      element('div', { class: 'control-field' }, controls.filter((control) => typeof control !== 'string')),
      element('span', { class: 'control-unit', text: unit }),
    ]),
  ]);
}
