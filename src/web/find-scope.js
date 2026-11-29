/**
 * Where Ctrl/Cmd+F goes: to the search of the part of the window that has
 * the keyboard -- the notes' find bar in the notes window, Learn's search
 * in Learn, the parts filter in the sizing window. A window or dialog
 * names its own with `addFindScope(root, find)`; the one holding the focus
 * (the innermost, when one is inside another) gets the key. A floating
 * window with no search of its own passes it to the drawing's Find (the
 * side panel); elsewhere -- the drawing, the Atlas -- the key goes on to
 * their own handlers, as before.
 */

import { openFind } from './find-replace-ui.js';

const scopes = [];
let installed = false;

const isFind = (ev) => (ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'f';

function onKey(ev) {
  if (!isFind(ev) || ev.defaultPrevented) return;
  const at = document.activeElement;
  if (!at || at === document.body) return;
  const holding = scopes.filter(({ root }) => root.isConnected && !root.hidden && root.contains(at));
  // The innermost: no other one holding the focus inside it.
  const scope = holding.find((s) => !holding.some((other) => other !== s && s.root.contains(other.root)));
  if (scope) {
    ev.preventDefault();
    ev.stopPropagation();
    scope.find();
    return;
  }
  if (at.closest('.floating-window')) {
    ev.preventDefault();
    ev.stopPropagation();
    openFind();
  }
}

/** Ctrl/Cmd+F with the focus in `root` calls `find()`. */
export function addFindScope(root, find) {
  scopes.push({ root, find });
  if (installed) return;
  installed = true;
  // Before the windows' and the editor's own keys.
  window.addEventListener('keydown', onKey, true);
}
