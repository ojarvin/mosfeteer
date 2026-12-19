/**
 * Completion in the notes' source (notes-window.js): after `[[` the
 * workspace's designs and the figures, after `![[` and `[[#` the figures,
 * after `@` the design's parts and nets (`noteCompletion`, core/notes.js),
 * listed at the text cursor; the list scrolls. Up/Down choose, Enter or Tab puts
 * the choice in, Esc closes the list; typing on narrows it. When a figure
 * is being completed, the next click on the drawing puts in the figure it
 * lands on (`figureAt`). When a mention is, it puts in the part or net
 * (`mentionAt`).
 */

import { mentionToken, noteCompletion } from '../core/notes.js';
import { element as el, replaceFieldText } from './dom.js';
import { inputText } from './touch-bar.js';

/** Where the text cursor of `field` is, in pixels from the field's top-left
 *  (scrolling included): a hidden copy of the text up to the text cursor. */
export function caretPoint(field, index) {
  const style = getComputedStyle(field);
  const mirror = el('div');
  for (const key of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'tabSize', 'textTransform', 'wordSpacing']) mirror.style[key] = style[key];
  Object.assign(mirror.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', whiteSpace: 'pre-wrap', overflowWrap: 'break-word', overflow: 'hidden' });
  mirror.textContent = field.value.slice(0, index);
  const mark = el('span', { text: '​' });
  mirror.append(mark);
  document.body.append(mirror);
  const point = { x: mark.offsetLeft, y: mark.offsetTop + mark.offsetHeight };
  mirror.remove();
  return { x: point.x - field.scrollLeft, y: point.y - field.scrollTop };
}

/** Select start..end in `field`, scrolled to show it at `share` of the
 *  field's height. */
export function showInField(field, start, end = start, share = 1 / 2) {
  field.focus();
  field.setSelectionRange(start, end);
  field.scrollTop += caretPoint(field, start).y - field.clientHeight * share;
}

/**
 * Complete in `field`; `names()` gives `{ designs, parts, nets }` as they
 * are now. The list goes in the field's parent, which is positioned.
 */
export function attachNoteCompletion(field, names, { canvas = null, figureAt = null, mentionAt = null } = {}) {
  const list = el('ul', { class: 'notes-suggestions', id: 'notes-suggestions', role: 'listbox', 'aria-label': 'Completions', hidden: true });
  field.parentElement.append(list);
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-controls', list.id);
  let found = null;
  let active = 0;
  // A completion the field left for the drawing: the next click there puts
  // in the figure, or the part or net, it lands on.
  let armed = null;
  const picks = { figure: figureAt, design: figureAt, mention: mentionAt };
  const picksFrom = (kind) => (canvas && picks[kind]) || null;
  const hint = (kind) => inputText(kind === 'mention' ? 'Or click a part or a net on the drawing' : 'Or click a figure on the drawing');

  const close = () => {
    found = null;
    list.hidden = true;
    field.setAttribute('aria-expanded', 'false');
    field.removeAttribute('aria-activedescendant');
  };

  const show = () => {
    list.replaceChildren(...found.items.map((item, index) => {
      const row = el('li', { role: 'option', id: `notes-suggestion-${index}`, 'aria-selected': String(index === active), title: `${item.name}: ${item.detail}` }, [
        el('span', { class: 'notes-suggestion-name', text: item.name }),
        el('span', { class: 'notes-suggestion-detail', text: item.detail }),
      ]);
      // A press can leave the field and close the list first.
      row.addEventListener('pointerdown', (ev) => ev.preventDefault());
      row.addEventListener('click', () => accept(index));
      return row;
    }), ...(picksFrom(found.kind) ? [el('li', { class: 'notes-suggestion-hint', role: 'presentation', text: hint(found.kind) })] : []));
    list.hidden = false;
    const at = caretPoint(field, found.start);
    list.style.left = `${Math.max(0, Math.min(field.offsetLeft + at.x, field.offsetLeft + field.clientWidth - list.offsetWidth))}px`;
    const top = field.offsetTop + Math.min(at.y, field.clientHeight);
    list.style.top = `${top}px`;
    // As tall as the room under the text cursor, six rows at the least; it scrolls.
    list.style.maxHeight = `min(16rem, ${Math.max(120, field.offsetTop + field.clientHeight - top)}px)`;
    list.children[active]?.scrollIntoView({ block: 'nearest' });
    field.setAttribute('aria-expanded', 'true');
    field.setAttribute('aria-activedescendant', `notes-suggestion-${active}`);
  };

  const update = () => {
    const caret = field.selectionStart;
    const next = document.activeElement === field && caret === field.selectionEnd ? noteCompletion(field.value, caret, names()) : null;
    if (!next) { close(); return; }
    // The same kind still being typed keeps its choice where it can.
    const keep = found && found.start === next.start ? found.items[active]?.name : null;
    found = next;
    active = Math.max(0, found.items.findIndex((item) => item.name === keep));
    show();
  };

  const accept = (index) => {
    const item = found?.items[index];
    if (!item) return;
    const { start, end } = found;
    close();
    replaceFieldText(field, start, end, item.insert);
    // What was put in is complete: no list until the next keys.
    close();
  };

  field.addEventListener('keydown', (ev) => {
    if (!found || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[ev.key];
    if (step) {
      active = (active + step + found.items.length) % found.items.length;
      show();
    } else if ((ev.key === 'Enter' || ev.key === 'Tab') && !ev.shiftKey) {
      accept(active);
    } else if (ev.key === 'Escape') {
      close();
    } else {
      return;
    }
    // Before the field's own keys: Tab indents, Esc finishes editing.
    ev.preventDefault();
    ev.stopImmediatePropagation();
  });
  field.addEventListener('input', update);
  field.addEventListener('click', update);
  field.addEventListener('keyup', (ev) => {
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(ev.key)) update();
  });
  field.addEventListener('scroll', () => { if (found) show(); });
  // The completion open now, as a click on the drawing can finish it.
  const pending = () => (found && picksFrom(found.kind)
    ? { kind: found.kind, start: found.start, end: found.end, value: field.value, embed: field.value.startsWith('![[', found.start) }
    : null);
  // Whether the press that takes the focus away is on the drawing.
  let pressOnCanvas = false;
  window.addEventListener('pointerdown', (ev) => { pressOnCanvas = !!canvas?.contains(ev.target); }, true);
  field.addEventListener('blur', () => {
    armed = pressOnCanvas ? pending() : null;
    close();
  });
  field.addEventListener('focus', () => { armed = null; });
  canvas?.addEventListener('click', (ev) => {
    const pick = armed || pending();
    armed = null;
    if (!pick || field.value !== pick.value || !field.isConnected || field.offsetParent === null) return;
    const name = picksFrom(pick.kind)(ev.clientX, ev.clientY);
    if (!name) return;
    const insert = pick.kind === 'mention' ? mentionToken(name) : `${pick.embed ? '![[' : '[[#'}${name}]]`;
    found = { kind: pick.kind, start: pick.start, end: pick.end, items: [{ name, insert }] };
    accept(0);
  });
  return { close };
}
