/**
 * Reference windows: another design of the workspace shown beside the
 * drawing, to keep its context in view when editing this one -- the bias
 * generator next to the amplifier it feeds. Each is a floating window
 * (floating-window.js). Its title bar moves it and its corner resizes it,
 * holding a read-only picture of the design that zooms (wheel, or pinch)
 * and pans (drag) on its own, right-drag zooming to a box. Its title picks
 * another design, and its swap button trades places with the editor: the
 * design opens there and the one that was open moves into the window. It
 * follows the design's file as it is saved.
 *
 * A picture pasted (Ctrl+V) with the pointer over a window shows there
 * instead of a design: a datasheet figure, a sketch, a scope capture. The
 * copy button (or Ctrl+C with the pointer over the window) puts what the
 * window shows back on the clipboard as a picture.
 *
 * Which designs (or pictures) the windows show is saved with the design
 * being edited (`Circuit#windows`, window-state.js): another design opens
 * with its own windows, or none. `Shift+V` shows or hides them, opening a
 * first one (with its design picker) when there is none.
 */

import { compactLayout } from './compact-layout.js';
import { loadDocument } from '../core/document.js';
import { designPicture } from './drawing-export.js';
import { bringToFront, floatingWindow, broughtFromBehind } from './floating-window.js';
import { pinchOf, pinchedView, wheelIntent } from './gestures.js';
import { installPinch } from './pinch-surface.js';
import { buttonIcon } from './icons.js';
import { editor } from './editor-state.js';
import { persistence, openDocumentPath } from './document-session.js';
import { loadDesign } from './example-designs.js';
import { appendDesignChoices, workspaceDesigns } from './hierarchy.js';
import { closeComponentContextMenu, openMenuAt } from './context-menu.js';
import { storedImage, takePastedPictures } from './copy-paste.js';
import { logLine } from './status-bar-ui.js';
import { markSettingsChanged, onDocumentShown } from './main.js';
import { MAX_WINDOW_PICTURE } from '../core/window-state.js';
import { pngDataUrlBlob, writeDrawingToClipboard } from './clipboard.js';
import { darkTheme, element, followPointer } from './dom.js';

/** How often a shown window asks whether its design's file changed. */
const POLL_MS = 2000;
/** The closest zoom, in screen pixels per drawing unit (the editor's). */
const MAX_SCALE = 3;
const FIT_MARGIN = 0.06;

const windows = []; // { el, slot, doc | pasted, picture, view, fitted, etag, revision, chrome }
let hidden = false;
let pollTimer = null;


// ----- remembering ------------------------------------------------------------------

let restoring = false;

/** What the windows show as the design keeps it, `docOf` giving a window's design. */
const savedItems = (docOf = (win) => win.doc) => windows.map((win) => {
  const doc = docOf(win);
  return doc ? { ...doc } : win.pasted && win.pasted.src.length <= MAX_WINDOW_PICTURE ? { picture: win.pasted } : null;
}).filter(Boolean);

/** Keep what the windows show in the design, a settings change when it is new. */
function remember() {
  if (restoring) return;
  const items = savedItems();
  const next = items.length || hidden ? { items, ...(hidden ? { hidden: true } : {}) } : null;
  const state = editor.circuit.windows;
  if (JSON.stringify(next) === JSON.stringify(state.references || null)) return;
  if (next) state.references = next;
  else delete state.references;
  markSettingsChanged();
}

/** The open design's windows, as it was saved: the ones shown now close. */
function restoreWindows() {
  restoring = true;
  try {
    for (const win of [...windows]) closeWindow(win);
    const saved = editor.circuit.windows.references;
    hidden = !!saved?.hidden;
    for (const entry of saved?.items || []) {
      if (entry.picture) {
        setPicture(createWindow(), entry.picture);
      } else {
        // A design moved with the workspace is found again by its name.
        const designs = workspaceDesigns();
        const found = designs.find((doc) => doc.path === entry.path) || designs.find((doc) => doc.name === entry.name);
        createWindow(found ? { path: found.path, name: found.name } : entry);
      }
    }
  } finally {
    restoring = false;
  }
  syncButton();
}

// ----- the picture ------------------------------------------------------------------

function showMessage(win, text) {
  win.message.textContent = text || '';
  win.message.hidden = !text;
  win.image.hidden = !!text || !win.picture;
}

/** Show a drawing's `picture`, or that `name` is empty: fitted, but for a
 *  window on one the reader has moved in. */
function showPicture(win, picture, name) {
  const first = !win.picture;
  win.picture = picture;
  showMessage(win, picture ? '' : `${name} is empty`);
  if (first || win.fitted) fit(win);
  else draw(win);
}

/** Read the window's design from its file (or, unchanged, keep it). */
async function loadInto(win, { force = false } = {}) {
  const doc = win.doc;
  if (!doc) return;
  try {
    if (persistence.browserOnly && !force && win.revision) {
      const revision = await persistence.revision?.(doc.path);
      if (!revision || revision === win.revision) return;
    }
    const data = await loadDesign(doc, force || !win.etag ? {} : { ifNoneMatch: win.etag });
    if (win.doc !== doc || data.notModified) return;
    const picture = await designPicture(loadDocument(data.state));
    if (win.doc !== doc) return;
    win.etag = data.etag || null;
    win.revision = data.revision || null;
    showPicture(win, picture, doc.name);
  } catch (err) {
    if (win.doc !== doc) return;
    win.picture = null;
    // Read in full at the next try: the file can be the same as before.
    win.etag = null;
    win.revision = null;
    showMessage(win, err.status === 404 ? `${doc.name} is no longer in the workspace` : `${doc.name} cannot be read: ${err.message}`);
  }
}

// ----- the view ---------------------------------------------------------------------

function viewportSize(win) {
  return { w: win.viewport.clientWidth, h: win.viewport.clientHeight };
}

/** The whole design in the window, centered. */
function fit(win) {
  const box = win.picture?.box;
  const { w, h } = viewportSize(win);
  if (!box || !w || !h) return;
  const s = Math.min(MAX_SCALE, Math.min(w / box.w, h / box.h) * (1 - 2 * FIT_MARGIN));
  win.view = { s, x: box.x + box.w / 2 - w / 2 / s, y: box.y + box.h / 2 - h / 2 / s };
  win.fitted = true;
  draw(win);
}

/** Lay the picture out at the view: sized to the screen, so the vector
 *  image is drawn crisp at each zoom. */
function draw(win) {
  const picture = win.picture;
  if (!picture || !win.view) return;
  const { s, x, y } = win.view;
  const href = picture.href[darkTheme() ? 'dark' : 'light'];
  if (win.image.getAttribute('src') !== href) win.image.setAttribute('src', href);
  win.image.style.left = `${(picture.box.x - x) * s}px`;
  win.image.style.top = `${(picture.box.y - y) * s}px`;
  win.image.style.width = `${picture.box.w * s}px`;
  win.image.style.height = `${picture.box.h * s}px`;
}

/** Out no further than a quarter of the fitted size. */
function minScale(win, rect) {
  const { box } = win.picture;
  return Math.min(rect.width / box.w, rect.height / box.h) / 4;
}

/** The view the reader chose: no longer the fitted one. */
function lookAt(win, view) {
  win.view = view;
  win.fitted = false;
  draw(win);
}

function zoomAbout(win, factor, clientX, clientY) {
  if (!win.view || !win.picture) return;
  const rect = win.viewport.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  const { s, x, y } = win.view;
  const next = Math.min(MAX_SCALE, Math.max(minScale(win, rect), s * factor));
  lookAt(win, { s: next, x: x + px / s - px / next, y: y + py / s - py / next });
}

/** Right-drag: a box to zoom to, as on the drawing. */
function startZoomBox(win, ev) {
  const { viewport, zoomBox } = win;
  ev.preventDefault();
  const rect = viewport.getBoundingClientRect();
  const from = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  let to = null;
  followPointer(viewport, ev, (e) => {
    const at = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    to = Math.hypot(at.x - from.x, at.y - from.y) >= 4 ? at : null;
    zoomBox.hidden = !to;
    if (!to) return;
    Object.assign(zoomBox.style, {
      left: `${Math.min(from.x, to.x)}px`, top: `${Math.min(from.y, to.y)}px`,
      width: `${Math.abs(to.x - from.x)}px`, height: `${Math.abs(to.y - from.y)}px`,
    });
  }, () => {
    zoomBox.hidden = true;
    if (!to || !win.view) return;
    const { s, x, y } = win.view;
    const box = { x: x + Math.min(from.x, to.x) / s, y: y + Math.min(from.y, to.y) / s, w: Math.abs(to.x - from.x) / s, h: Math.abs(to.y - from.y) / s };
    const next = Math.min(MAX_SCALE, Math.min(rect.width / box.w, rect.height / box.h));
    lookAt(win, { s: next, x: box.x + box.w / 2 - rect.width / 2 / next, y: box.y + box.h / 2 - rect.height / 2 / next });
  });
}

function installViewport(win) {
  const { viewport } = win;
  let stopPan = null;
  let pinch = null;
  installPinch(viewport, {
    begin(points) {
      stopPan?.();
      if (!win.view) return;
      const { w, h } = viewportSize(win);
      pinch = pinchOf(points, { x: win.view.x, y: win.view.y, w: w / win.view.s, h: h / win.view.s });
    },
    move(points) {
      if (!pinch || !win.picture) return;
      const rect = viewport.getBoundingClientRect();
      const next = pinchedView(pinch, points, rect, { min: rect.width / MAX_SCALE, max: rect.width / minScale(win, rect) });
      lookAt(win, { s: rect.width / next.w, x: next.x, y: next.y });
    },
    end() { pinch = null; },
    doubleTap: () => fit(win),
  });
  viewport.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (!win.view) return;
    const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1;
    if (wheelIntent(ev, editor.scrollScheme) === 'pan') {
      lookAt(win, { ...win.view, x: win.view.x + (ev.deltaX * unit) / win.view.s, y: win.view.y + (ev.deltaY * unit) / win.view.s });
      return;
    }
    // The editor's zoom rates: pinch arrives as a ctrl-wheel with small deltas.
    zoomAbout(win, Math.pow(ev.ctrlKey && editor.scrollScheme === 'trackpad' ? 1.01 : 1.0016, -ev.deltaY * unit), ev.clientX, ev.clientY);
  }, { passive: false });
  viewport.addEventListener('contextmenu', (ev) => ev.preventDefault());
  viewport.addEventListener('pointerdown', (ev) => {
    if (ev.button === 2 && win.view) {
      startZoomBox(win, ev);
      return;
    }
    if ((ev.button !== 0 && ev.button !== 1) || !win.view) return;
    ev.preventDefault();
    viewport.classList.add('panning');
    const start = { x: ev.clientX, y: ev.clientY, view: { ...win.view } };
    stopPan = followPointer(viewport, ev, (e) => {
      win.view = { ...start.view, x: start.view.x - (e.clientX - start.x) / start.view.s, y: start.view.y - (e.clientY - start.y) / start.view.s };
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 2) win.fitted = false;
      draw(win);
    }, () => {
      stopPan = null;
      viewport.classList.remove('panning');
    });
  });
  // Double-click fits the whole design again.
  viewport.addEventListener('dblclick', () => fit(win));
  // A resized window keeps a fitted design fitted, else its center.
  let last = null;
  new ResizeObserver(() => {
    const size = viewportSize(win);
    if (win.fitted) fit(win);
    else if (last && win.view) {
      win.view = { ...win.view, x: win.view.x + (last.w - size.w) / 2 / win.view.s, y: win.view.y + (last.h - size.h) / 2 / win.view.s };
      draw(win);
    }
    last = size;
  }).observe(viewport);
}

// ----- windows ----------------------------------------------------------------------

function footerButton(name, icon, label, title, onclick) {
  return element('button', { type: 'button', class: `reference-button reference-${name}`, 'aria-label': label, title, onclick }, [buttonIcon(icon)]);
}

function freeSlot() {
  let slot = 1;
  while (windows.some((win) => win.slot === slot)) slot += 1;
  return slot;
}

/** A window on a design, a pasted picture, or (`model`) the small-signal
 *  model of the analysis, which follows each derive and is never saved. */
function createWindow(doc = null, { model = false } = {}) {
  const slot = freeSlot();
  // Its buttons act on it, and none is pressed before it is made.
  const win = { slot, doc: null, model, picture: null, view: null, fitted: true, etag: null, revision: null };
  win.title = element('button', {
    type: 'button', class: 'reference-title floating-window-title', title: model ? null : 'Pick a design', tabindex: model ? '-1' : null,
    text: model ? 'Small-signal model' : '', onclick: () => { if (!model) openPicker(win); },
  });
  const close = element('button', { type: 'button', class: 'floating-window-close', 'aria-label': model ? 'Close the small-signal model' : 'Close the reference window', title: 'Close', text: '×' });
  win.swap = footerButton('swap', 'repeat', 'Swap with the editor', 'Swap with the editor', () => void swapWithEditor(win));
  // Clear: nothing shown, as a new window, ready to pick a design or paste.
  win.clear = element('button', { type: 'button', class: 'window-clear window-action', text: 'Clear', onclick: () => setDocument(win, null) });
  win.image = element('img', { class: 'reference-picture', alt: '', draggable: 'false', hidden: true });
  win.message = element('p', { class: 'reference-message' });
  win.zoomBox = element('div', { class: 'reference-zoom-box', hidden: true });
  win.viewport = element('div', { class: 'reference-viewport' }, [win.image, win.message, win.zoomBox]);
  win.el = element('section', {
    class: `floating-window reference-window${model ? ' model-window' : ''}`, 'data-editor-edge': 'right',
    'aria-label': model ? 'Small-signal model' : 'Reference design', hidden,
  }, [
    element('header', { class: 'floating-window-header' }, [win.title, close]),
    win.viewport,
    element('footer', { class: 'window-footer' }, [
      footerButton('fit', 'fit', 'Fit', 'Fit (f)', () => fit(win)),
      footerButton('copy', 'copy', 'Copy the picture', 'Copy as picture (Ctrl/Cmd+C)', () => copyPicture(win)),
      ...(model ? [] : [
        win.swap,
        footerButton('new', 'plus', 'Another reference window', 'New reference window', () => openPicker(createWindow())),
        element('span', { class: 'window-footer-spacer' }),
        win.clear,
      ]),
    ]),
  ]);
  const { el } = win;
  document.querySelector('.canvas-pane').append(el);
  win.chrome = floatingWindow(el, {
    key: `reference-${slot}`,
    // The last one shown hides, keeping what it shows for Shift+V; another
    // goes.
    onClose: () => (model || windows.filter((other) => !other.model).length > 1 ? closeWindow(win) : setHidden(true)),
    // At the top left, each further window a step lower and to the right.
    place: () => ({ x: 8 + (slot - 1) * 36, y: 8 + (slot - 1) * 36 }),
    help: 'reference',
  });
  installViewport(win);
  // With the keyboard here, its keys are the window's: f fits it, Ctrl+C
  // copies its picture, Shift+V hides the windows.
  el.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.altKey || ev.target.closest('input, textarea, select')) return;
    const mod = ev.ctrlKey || ev.metaKey;
    const act = !mod && (ev.key === 'f' || ev.key === 'F') ? () => fit(win)
      : mod && !ev.shiftKey && ev.key.toLowerCase() === 'c' ? () => copyPicture(win)
        : !mod && ev.key === 'V' ? () => {
          setHidden(true);
          document.getElementById('canvas').focus({ preventScroll: true });
        } : null;
    if (!act) return;
    ev.preventDefault();
    ev.stopPropagation();
    act();
  });
  el.addEventListener('pointerenter', () => { hovered = win; });
  el.addEventListener('pointerleave', () => { if (hovered === win) hovered = null; });
  windows.push(win);
  if (model) showMessage(win, 'Deriving…');
  else setDocument(win, doc);
  win.chrome.place();
  ensurePolling();
  syncButton();
  return win;
}

/** Show something else: the design `doc`, the picture `pasted`, or neither,
 *  under `title` (null: nothing at all), with `message` until it is drawn. */
function setContents(win, title, { doc = null, pasted = null, message = '' }) {
  Object.assign(win, { doc, pasted, picture: null, etag: null, revision: null, fitted: true });
  win.swap.disabled = !doc;
  win.clear.disabled = title === null;
  win.title.textContent = `${title ?? 'Pick a design…'} ▾`;
  showMessage(win, message);
}

/** What a window that shows nothing says. */
const PICK_HINT = 'Pick a design from the title, or paste a picture';

/** Show a pasted picture ({ src, aspect, width }) in the window. */
function setPicture(win, { src, aspect, width }) {
  setContents(win, 'Pasted picture', { pasted: { src, aspect, width } });
  const w = width || 800;
  showPicture(win, { box: { x: 0, y: 0, w, h: w / aspect }, href: { light: src, dark: src } });
  remember();
}

/** Show a design's state that is no file (a save point from its history,
 *  history-window.js), titled `title`: read-only, never followed or saved
 *  with the windows. */
async function setState(win, title, state) {
  setContents(win, title, { message: 'Loading…' });
  remember();
  try {
    const picture = await designPicture(loadDocument(state));
    if (windows.includes(win) && !win.doc && !win.pasted) showPicture(win, picture, title);
  } catch (err) {
    showMessage(win, `${title} cannot be drawn: ${err.message}`);
  }
}

// ----- the small-signal model ----------------------------------------------------------

let modelWindow = null;

async function setModel(win, circuit) {
  if (!circuit) {
    win.picture = null;
    showMessage(win, 'No small-signal model: derive the analysis again');
    return;
  }
  const picture = await designPicture(circuit);
  if (!windows.includes(win)) return;
  showPicture(win, picture, 'The model');
}

/** Show the small-signal model drawing (a Circuit) in its own window,
 *  opening it. The analysis window's Annotate places it. */
export function showModelWindow(circuit) {
  if (hidden) setHidden(false);
  if (!modelWindow) modelWindow = createWindow(null, { model: true });
  void setModel(modelWindow, circuit);
  bringToFront(modelWindow.el);
  modelWindow.el.focus({ preventScroll: true });
}

/** A new derive redraws an open model window; without a model it says so. */
export function refreshModelWindow(circuit) {
  if (!modelWindow) return;
  void setModel(modelWindow, circuit);
}

/** A window on design `doc` ({ path, name }): the one showing it already,
 *  else an empty one, else a new one. */
export function showDesignInReference(doc) {
  if (hidden) setHidden(false);
  const designs = windows.filter((win) => !win.model);
  let win = designs.find((other) => other.doc?.path === doc.path)
    || designs.find((other) => !other.doc && !other.picture && !other.pasted);
  if (!win) win = createWindow(doc);
  else if (win.doc?.path !== doc.path) setDocument(win, doc);
  win.el.hidden = false;
  bringToFront(win.el);
  win.el.focus?.({ preventScroll: true });
  remember();
  syncButton();
}

/** Open a reference window on `state` (a save point), titled `title`. */
export function showStateInReference(title, state) {
  if (hidden) toggleReferenceWindows();
  void setState(createWindow(), title, state);
}

function setDocument(win, doc) {
  setContents(win, doc ? doc.name : null, { doc: doc && { path: doc.path, name: doc.name }, message: doc ? 'Loading…' : PICK_HINT });
  if (doc) void loadInto(win, { force: true });
  remember();
}

/** Open the window's design in the editor, and show the design that was
 *  open there in the window instead: the two trade places. */
async function swapWithEditor(win) {
  const shown = win.doc;
  if (!shown) {
    if (win.pasted) logLine('A pasted picture is not a design. The editor cannot open it.');
    return;
  }
  const path = editor.currentDocumentPath;
  if (!path) {
    logLine('Save this design first. Then the reference window can show it after the swap.', 'error');
    return;
  }
  if (path === shown.path) return;
  const current = { path, name: editor.currentCircuitName };
  // The windows come along: the same ones, this one now showing the design
  // that was open (opening another design can show its own windows).
  const carried = savedItems((other) => (other === win ? current : other.doc));
  if (!await openDocumentPath(shown.path)) return;
  editor.circuit.windows.references = { items: carried };
  markSettingsChanged();
  restoreWindows();
}

/** A picture as a PNG blob: a PNG as it is, any other kind drawn into a
 *  canvas at its own size. */
async function pngOf(src) {
  if (src.startsWith('data:image/png;base64,')) return pngDataUrlBlob(src);
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d').drawImage(image, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('cannot encode the picture'))), 'image/png'));
}

/** Put what the window shows on the clipboard: its design as the drawing's
 *  own copy draws it, or the pasted picture. */
function copyPicture(win) {
  if (!win.picture) {
    logLine('This window shows nothing to copy yet.');
    return;
  }
  const what = win.doc ? win.doc.name : win.model ? 'the small-signal model' : 'the pasted picture';
  let write;
  try {
    if (win.pasted) {
      if (!navigator.clipboard?.write || typeof ClipboardItem !== 'function') throw new Error('this browser cannot copy images');
      const png = pngOf(win.pasted.src);
      png.catch(() => {});
      write = navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    } else {
      write = writeDrawingToClipboard(win.picture.svg);
    }
  } catch (err) {
    logLine(`Cannot copy ${what}: ${err.message}`, 'error');
    return;
  }
  write.then(() => logLine(`Copied ${what} as a picture`), (err) => logLine(`Cannot copy ${what}: ${err.message}`, 'error'));
}

/** Run `act` on the window under the pointer that shows a picture: whether there was one. */
function onHovered(act) {
  if (!hovered?.picture) return false;
  act(hovered);
  return true;
}

/** Ctrl+C over a reference window copies its picture. Returns whether it did. */
export const copyHoveredReference = () => onHovered(copyPicture);

/** A window that goes takes its design picker with it. */
function closePicker() {
  if (document.querySelector('#component-context-menu:not([hidden]) .reference-picker')) closeComponentContextMenu();
}

function closeWindow(win) {
  const index = windows.indexOf(win);
  if (index < 0) return;
  closePicker();
  windows.splice(index, 1);
  if (modelWindow === win) modelWindow = null;
  if (hovered === win) hovered = null;
  win.chrome.dispose();
  win.el.remove();
  remember();
  syncButton();
}

/** The designs to show, by the window's title: typing narrows them. */
function openPicker(win) {
  const rect = win.title.getBoundingClientRect();
  const menu = openMenuAt(rect.left, rect.bottom + 4, 'Show in this window', { above: rect.top - 4 });
  const group = element('div', { class: 'context-menu-group reference-picker' });
  const search = appendDesignChoices(group, workspaceDesigns(), {
    current: win.doc?.name,
    label: 'Find a design to show',
    pick: (doc) => setDocument(win, doc),
  });
  menu.appendChild(group);
  // In the touch layout a focused field opens the keyboard over the list.
  if (!compactLayout()) search.focus();
}

// ----- following saves ----------------------------------------------------------------

function ensurePolling() {
  if (pollTimer || !windows.length) return;
  pollTimer = setInterval(() => {
    if (!windows.length) {
      clearInterval(pollTimer);
      pollTimer = null;
      return;
    }
    if (hidden || document.hidden) return;
    for (const win of windows) if (win.doc) void loadInto(win);
  }, POLL_MS);
}

// ----- the toggle ----------------------------------------------------------------------

function syncButton() {
  const button = document.getElementById('btn-window-reference');
  button?.setAttribute('aria-pressed', String(windows.some((win) => !win.model) && !hidden));
}

// The window under the pointer, which `f` fits instead of the drawing.
let hovered = null;

/** `f` over a reference window fits its design, not the drawing. Returns
 *  whether it did. */
export const fitHoveredReference = () => onHovered(fit);

/** Whether reference windows are open and shown. */
export function referenceWindowsShown() {
  return windows.length > 0 && !hidden;
}

/** Shift+V: show or hide the reference windows; with none, open one and
 *  its design picker. */
export function toggleReferenceWindows() {
  if (!windows.some((win) => !win.model)) {
    hidden = false;
    openPicker(createWindow());
    remember();
    return;
  }
  // One of them in front: they all hide.
  if (!hidden && !windows.some((win) => win.el.hasAttribute('data-sheet-front')) && broughtFromBehind(windows.at(-1).el)) return;
  setHidden(!hidden);
}

/** Hide the reference windows, keeping what they show, or show them again. */
function setHidden(on) {
  hidden = on;
  if (hidden) closePicker();
  for (const win of windows) {
    win.el.hidden = hidden;
    if (!hidden) {
      win.chrome.place();
      void loadInto(win);
    }
  }
  if (hidden) hovered = null;
  else for (const win of windows) if (win.fitted) fit(win);
  remember();
  syncButton();
  logLine(hidden ? 'Reference windows hidden (Shift+V shows them)' : 'Reference windows shown');
}

export function installReferenceWindows() {
  document.getElementById('btn-window-reference').addEventListener('click', () => toggleReferenceWindows());
  // Ctrl+V with the pointer over a window puts the picture there.
  takePastedPictures((file) => {
    const win = hovered;
    if (!win) return false;
    showMessage(win, 'Pasting…');
    storedImage(file).then((image) => {
      if (windows.includes(win)) setPicture(win, image);
      logLine('Picture pasted into the reference window');
    }, (err) => {
      if (windows.includes(win)) showMessage(win, win.picture ? '' : PICK_HINT);
      logLine(`Cannot paste the picture: ${err.message}`, 'error');
    });
    return true;
  });
  // A theme change swaps each picture for its other theme.
  new MutationObserver(() => windows.forEach(draw)).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  // Before window state was saved with designs, it was this browser's.
  try { localStorage.removeItem('mosfeteer.references'); } catch { /* storage unavailable */ }
  onDocumentShown(restoreWindows);
  syncButton();
}
