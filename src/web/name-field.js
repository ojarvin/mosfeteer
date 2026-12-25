/**
 * Fields that show names of the drawing with their subscripts. A browser
 * draws the options of a select and the text of an input as plain text, so
 * V_{IN} shows as VIN in one and as V_{IN} in the other.
 *
 * Each field stays what it is, with its value, its events, and its focus. A
 * label over it draws the name, and a select opens a list of our own.
 */

import { plainNameText, texToLabelMarkup } from '../core/tex-markup.js';
import { appendMarkupText, element as el } from './dom.js';

/** An option whose name is `markup` (label markup, or TeX in `$`), after the
 *  plain words `before` and before the plain words `after`. */
export function nameOption(value, markup, { before = '', after = '', selected = false } = {}) {
  const name = texToLabelMarkup(markup);
  return el('option', { value, selected, text: `${before}${plainNameText(markup)}${after}`, 'data-markup': `${before}${name}${after}` });
}

const markupOf = (option) => option?.dataset.markup ?? option?.textContent ?? '';

/** Call `sync` also after `field.value = x`, which fires no event. */
function watchValue(field, sync) {
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value');
  Object.defineProperty(field, 'value', {
    configurable: true,
    get() { return own.get.call(this); },
    set(value) { own.set.call(this, value); sync(); },
  });
}

function wrap(field, shown) {
  const box = el('span', { class: 'name-field' });
  if (field.parentNode) field.replaceWith(box);
  box.append(field, shown);
  return box;
}

/** A text field of names: they show with their subscripts until it has the
 *  focus, and then as they are typed. Returns the box to put in its place. */
export function nameInput(input) {
  const shown = el('span', { class: 'name-field-text', 'aria-hidden': 'true' });
  const box = wrap(input, shown);
  const sync = () => {
    const rich = /[_^]\{/.test(input.value) && document.activeElement !== input;
    box.classList.toggle('rich', rich);
    shown.replaceChildren();
    if (rich) appendMarkupText(shown, input.value);
  };
  for (const type of ['input', 'change', 'focus', 'blur']) input.addEventListener(type, sync);
  watchValue(input, sync);
  sync();
  return box;
}

// The open list, of one select at a time.
let open = null;

function closeList() {
  if (!open) return;
  open.list.remove();
  open.select.removeAttribute('aria-expanded');
  window.removeEventListener('pointerdown', open.outside, true);
  window.removeEventListener('scroll', open.follow, true);
  window.removeEventListener('resize', open.follow);
  open = null;
}

function markRow(row) {
  if (!row) return;
  open.row?.classList.remove('active');
  open.row = row;
  row.classList.add('active');
  row.scrollIntoView({ block: 'nearest' });
}

function choose(select, option) {
  closeList();
  if (!option || option.disabled || option.value === select.value) return;
  select.value = option.value;
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Put the list below its field, or above it with more room there. */
function placeList(list, select) {
  const field = select.getBoundingClientRect();
  const below = window.innerHeight - field.bottom - 8;
  const above = field.top - 8;
  const up = below < Math.min(list.scrollHeight, 200) && above > below;
  list.style.minWidth = `${field.width}px`;
  list.style.maxHeight = `${Math.min(360, up ? above : below)}px`;
  list.style.left = `${Math.max(4, Math.min(field.left, window.innerWidth - list.offsetWidth - 4))}px`;
  list.style.top = `${up ? field.top - 4 - list.offsetHeight : field.bottom + 4}px`;
}

function openList(select) {
  closeList();
  if (select.disabled || !select.options.length) return;
  const list = el('div', { class: 'name-list', role: 'listbox', popover: 'manual' });
  const row = (option) => {
    const node = el('div', { class: 'name-list-row', role: 'option', 'aria-selected': String(option.selected), 'aria-disabled': option.disabled, onclick: () => choose(select, option) });
    appendMarkupText(node, markupOf(option));
    node.option = option;
    return node;
  };
  for (const child of select.children) {
    if (child.tagName === 'OPTGROUP') list.append(el('div', { class: 'name-list-group', text: child.label }), ...[...child.children].map(row));
    else list.append(row(child));
  }
  // A press on the list keeps the focus on the field.
  list.addEventListener('mousedown', (ev) => ev.preventDefault());
  (select.closest('dialog') || document.body).append(list);
  list.showPopover?.();
  placeList(list, select);
  const outside = (ev) => { if (!list.contains(ev.target) && !select.parentNode.contains(ev.target)) closeList(); };
  // A scroll of the window, or a phone that shows its address bar, moves the field.
  const follow = (ev) => { if (ev.target === window || !list.contains(ev.target)) placeList(list, select); };
  open = { select, list, row: null, outside, follow };
  select.setAttribute('aria-expanded', 'true');
  window.addEventListener('pointerdown', outside, true);
  window.addEventListener('scroll', follow, true);
  window.addEventListener('resize', follow);
  markRow([...list.querySelectorAll('.name-list-row')].find((node) => node.option.selected));
}

/** The keys of the field: the list's when it is open, and else those that
 *  open the browser's own list. A letter picks a name, as in each select. */
function onKey(ev) {
  const select = ev.currentTarget;
  if (open?.select !== select) {
    if (!['ArrowDown', 'ArrowUp', ' ', 'Enter', 'F4'].includes(ev.key) || ev.ctrlKey || ev.metaKey) return;
    ev.preventDefault();
    ev.stopPropagation();
    openList(select);
    return;
  }
  if (ev.key === 'Tab') { closeList(); return; }
  const rows = [...open.list.querySelectorAll('.name-list-row')];
  const at = rows.indexOf(open.row);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[ev.key];
  if (to !== undefined) markRow(rows[Math.max(0, Math.min(rows.length - 1, to))]);
  else if (ev.key === 'Enter' || ev.key === ' ') choose(select, open.row?.option);
  else if (ev.key === 'Escape') closeList();
  else if (ev.key.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    const starts = (node) => node.textContent.toLowerCase().startsWith(ev.key.toLowerCase());
    markRow(rows.slice(at + 1).find(starts) || rows.find(starts));
  } else return;
  ev.preventDefault();
  ev.stopPropagation();
}

/** A select of names, made of `nameOption`s. Returns the box to put in its
 *  place. */
export function nameSelect(select) {
  const shown = el('span', { class: 'name-field-text name-field-pick', 'aria-hidden': 'true' });
  const box = wrap(select, shown);
  box.classList.add('rich');
  const sync = () => {
    shown.replaceChildren();
    appendMarkupText(shown, markupOf(select.selectedOptions[0]));
    shown.title = select.title;
  };
  // The label is over the select: a press never opens the browser's list.
  // A finger gives it no focus: a phone opens its own list for that.
  let finger = false;
  shown.addEventListener('pointerdown', (ev) => { finger = ev.pointerType !== 'mouse'; });
  shown.addEventListener('mousedown', (ev) => {
    ev.preventDefault();
    if (!select.disabled && !finger) select.focus({ preventScroll: true });
  });
  shown.addEventListener('click', () => (open?.select === select ? closeList() : openList(select)));
  select.addEventListener('keydown', onKey);
  select.addEventListener('blur', () => { if (open?.select === select) closeList(); });
  select.addEventListener('change', sync);
  watchValue(select, sync);
  new MutationObserver(() => { if (open?.select === select) closeList(); sync(); }).observe(select, { childList: true, subtree: true });
  sync();
  return box;
}
