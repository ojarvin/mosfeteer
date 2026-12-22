/**
 * The toolbar and tool rail: fitting the toolbar to the window, the tool
 * buttons' pressed state and flyouts, the wire route mode, the document and
 * settings menus, and the theme, grid, guides, crosshair, scroll scheme,
 * and page guide toggles. Fitting's rules are in toolbar-fit.js.
 */

import { PAGE_GUIDE_UNITS, customPageGuide, normalizePageGuide, pageGuideCaption, pageGuideTitle } from '../core/page-guide.js';
import { minimalRevealScroll } from './toolbar.js';
import { chooseToolbarStage, toolbarFits, toolbarStageTokens } from './toolbar-fit.js';
import { canvasEl, circuitNameEl, modeToolbarEl, toolbarEl, railFlyoutProxyEl, railFlyoutEl, reduceMotionButton, hardwareAccelerationButton, scrollSchemeButton, themeButtons, gridBtn, crosshairBtn, guidesBtn } from './elements.js';
import { hardwareAcceleration, setHardwareAcceleration } from './gpu.js';
import { ICON_PATHS, syncToolCursor } from './icons.js';
import { logLine, hintLine } from './status-bar-ui.js';
import { runCheck } from './design-check-ui.js';
import { reduceMotionSetting, reducedMotion, setReduceMotionSetting } from './motion.js';
import { appendContextItem, openMenuAt } from './context-menu.js';
import { compactLayout } from './compact-layout.js';
import { usingTouch } from './touch-bar.js';
import { syncThemeColor } from './web-app.js';
import { saveCircuit } from './document-session.js';
import { editor } from './editor-state.js';
import { removeAllNetHighlights } from './annotation-tools.js';
import { activateAlign, activateAnnotation, activateCopy, activateDelete, activateHighlight, activateSketch, activateMove, activateNetLabel, activatePlace, activateSelect, activateShapeAnnotation, activateTable, activateWire, hasWireDraft, interactionState, render, restackSelected, selectedTransform } from './main.js';
import { setAttr, darkTheme } from './dom.js';

// The top toolbar drops button text in stages as its row runs out of space (see
// toolbar-fit.js). Refit when the bar resizes or the document title changes.
let toolbarFitFrame = 0;

let titleMeasureContext = null;

function titleTextWidth() {
  const style = getComputedStyle(circuitNameEl);
  titleMeasureContext ||= document.createElement('canvas').getContext('2d');
  titleMeasureContext.font = style.font;
  const text = circuitNameEl.value || circuitNameEl.placeholder || '';
  return titleMeasureContext.measureText(text).width
    + parseFloat(style.paddingLeft || '0') + parseFloat(style.paddingRight || '0');
}

/** How far `el`'s content runs past its box, in px (its scrollWidth less
 *  its clientWidth). An open menu hangs below the bar: what of it spills
 *  past the bar or a group is not counted. */
function overflowOf(el) {
  const over = el.scrollWidth - el.clientWidth;
  if (over <= 1 || !el.querySelector('.toolbar-menu:not([hidden])')) return over;
  const box = el.getBoundingClientRect();
  let right = box.left + el.clientLeft;
  for (const child of el.children) {
    const { position, display } = getComputedStyle(child);
    if (display === 'none' || position === 'absolute' || position === 'fixed') continue;
    right = Math.max(right, child.getBoundingClientRect().right);
  }
  return right + parseFloat(getComputedStyle(el).paddingRight || '0') - (box.left + el.clientLeft + el.clientWidth);
}

function fitToolbar() {
  toolbarFitFrame = 0;
  if (!toolbarEl) return;
  // In the Atlas the design's title steps aside for the workspace's.
  const atlasTitle = document.body.classList.contains('atlas-mode') ? document.getElementById('atlas-title') : null;
  const titleEl = atlasTitle || circuitNameEl;
  const wanted = atlasTitle ? atlasTitle.scrollWidth : titleTextWidth();
  const stage = chooseToolbarStage((count) => {
    toolbarEl.dataset.compact = toolbarStageTokens(count);
    return toolbarFits({
      scrollWidth: toolbarEl.clientWidth + overflowOf(toolbarEl),
      clientWidth: toolbarEl.clientWidth,
      titleWidth: titleEl.getBoundingClientRect().width,
      titleTextWidth: wanted,
      spilled: [...toolbarEl.querySelectorAll(':scope > *, .toolbar-cluster, .circuit-picker')]
        .some((group) => group.offsetParent && overflowOf(group) > 1),
    });
  });
  toolbarEl.dataset.compact = toolbarStageTokens(stage);
  // The menus hanging from the bar can have moved with its buttons.
  toolbarEl.dispatchEvent(new Event('toolbarfit'));
}

export function scheduleToolbarFit() {
  if (!toolbarFitFrame) toolbarFitFrame = requestAnimationFrame(fitToolbar);
}

/** Right-click on the highlight tool: its one bulk action. */
function openHighlightToolMenu(x, y) {
  const menu = openMenuAt(x, y, 'Net highlight');
  if (!menu) return;
  const highlighted = editor.circuit._netHighlightsJSON().netHighlights;
  appendContextItem(menu, 'Remove all highlights', removeAllNetHighlights, { disabled: !highlighted, shortcut: '8', danger: true });
  const rect = menu.getBoundingClientRect();
  if (rect.bottom > window.innerHeight - 4) menu.style.top = `${Math.max(4, window.innerHeight - 4 - rect.height)}px`;
  if (rect.right > window.innerWidth - 4) menu.style.left = `${Math.max(4, window.innerWidth - 4 - rect.width)}px`;
  // Keyboard focus starts on the first action, not the first swatch.
  (menu.querySelector('.context-menu-group button:not(:disabled)') || menu.querySelector('button:not(:disabled)'))?.focus();
}

const TOOLBAR_IDS = {
  normal: ['btn-mode-select', 'btn-select', 'mode-select'],
  place: ['btn-place', 'btn-insert', 'btn-mode-place', 'tool-place', 'tool-insert', 'mode-place'],
  wire: ['btn-wire', 'btn-mode-wire', 'tool-wire', 'mode-wire'],
  move: ['btn-move', 'btn-mode-move', 'tool-move', 'mode-move'],
  'move-detached': ['btn-move-detached', 'btn-detach-move', 'btn-mode-detach-move', 'btn-detached-move', 'tool-move-detached', 'mode-detached-move'],
  copy: ['btn-copy', 'btn-mode-copy', 'tool-copy', 'mode-copy'],
  delete: ['btn-delete', 'btn-mode-delete', 'tool-delete', 'mode-delete'],
  'send-back': ['btn-send-back'],
  'bring-front': ['btn-bring-front'],
  'net-label': ['btn-net-label', 'btn-mode-net-label', 'tool-net-label', 'mode-net-label'],
  highlight: ['btn-mode-highlight'],
  sketch: ['btn-mode-sketch'],
  annotation: ['btn-annotation', 'btn-mode-annotation', 'tool-annotation', 'mode-annotation'],
  arrow: ['btn-arrow', 'btn-mode-arrow', 'tool-arrow', 'mode-arrow'],
  box: ['btn-box', 'btn-mode-box', 'tool-box', 'mode-box'],
  circle: ['btn-mode-circle'],
  line: ['btn-line', 'btn-mode-line', 'tool-line', 'mode-line'],
  rotate: ['btn-rotate', 'tool-rotate'],
  'mirror-x': ['btn-mirror-x', 'btn-mirror-horizontal', 'tool-mirror-x', 'tool-mirror-horizontal'],
  'mirror-y': ['btn-mirror-y', 'btn-mirror-vertical', 'tool-mirror-y', 'tool-mirror-vertical'],
  check: ['btn-check', 'btn-evaluate', 'tool-check'],
  save: ['btn-save', 'btn-save-circuit', 'tool-save'],
};

/** Elements matched by `selectors`, cached: the toolbars are static markup and
 * each repaint syncs them, so re-query only one time a cached node was removed. */
const staticElementCache = new Map();

function staticElements(key, selectors) {
  const cached = staticElementCache.get(key);
  if (cached && cached.every((el) => el.isConnected)) return cached;
  const found = [...new Set(selectors().flatMap((selector) => [...document.querySelectorAll(selector)]))];
  staticElementCache.set(key, found);
  return found;
}

function toolbarElements(action) {
  return staticElements(`toolbar:${action}`, () => [
    ...(TOOLBAR_IDS[action] || []).map((id) => `#${id}`),
    `[data-interaction="${action}"]`, `[data-tool="${action}"]`, `[data-mode="${action}"]`, `[data-action="${action}"]`,
  ]);
}

/** Briefly pulse a rail button to confirm a tool or wire-shape change. */
function flashToolButton(button) {
  if (!button) return;
  button.classList.remove('tool-flash');
  void button.offsetWidth; // restart the animation when switching quickly
  button.classList.add('tool-flash');
  button.addEventListener('animationend', () => button.classList.remove('tool-flash'), { once: true });
}

let lastToolbarState = null;

let lastModeToolbarControl = null;

function modeToolbarControlFor(state) {
  if (!modeToolbarEl) return null;
  const direct = toolbarElements(state.toolbar).find((el) => (
    el.classList.contains('mode-control')
    && !el.hidden
    && el.closest('.mode-toolbar') === modeToolbarEl
  ));
  if (direct) return direct;
  // A tool in a strip shows on the strip's slot.
  const held = toolbarElements(state.toolbar);
  return railFlyouts.find(({ flyout }) => held.some((el) => flyout.contains(el)))?.proxy || null;
}

// Text, arrow, box, and line share one rail slot. The slot shows the last-used
// tool and activates it on click; hover, right-click, or a long press opens
// the strip with all of them. The real tool buttons live in the strip, so their
// bindings and pressed state are unchanged.
const RAIL_FLYOUT_TOOLS = ['annotation', 'arrow', 'box', 'circle', 'line'];

let railFlyoutTool = 'annotation';

function railFlyoutButton(tool) {
  return railFlyoutEl?.querySelector(`[data-action="${tool}"]`) || null;
}

function syncRailFlyout(state) {
  if (!railFlyoutProxyEl) return;
  // The small-screen layout puts the net label in the strip too (compact-layout.js).
  const inStrip = RAIL_FLYOUT_TOOLS.includes(state.toolbar) || toolbarElements(state.toolbar).some((el) => railFlyoutEl?.contains(el));
  if (inStrip) railFlyoutTool = state.toolbar;
  const active = inStrip;
  const tools = document.getElementById('btn-rail-tools');
  const toolsFlyout = document.getElementById('tools-flyout');
  if (tools && toolsFlyout) {
    const inTools = toolbarElements(state.toolbar).some((el) => toolsFlyout.contains(el));
    setAttr(tools, 'aria-pressed', String(inTools));
    tools.classList.toggle('active', inTools);
  }
  setAttr(railFlyoutProxyEl, 'aria-pressed', String(active));
  railFlyoutProxyEl.classList.toggle('active', active);
  const source = railFlyoutButton(railFlyoutTool);
  const icon = railFlyoutProxyEl.querySelector('.button-icon');
  if (source && icon && railFlyoutProxyEl.dataset.icon !== source.dataset.icon) {
    railFlyoutProxyEl.dataset.icon = source.dataset.icon;
    icon.innerHTML = ICON_PATHS[source.dataset.icon] || '';
  }
  if (source) setAttr(railFlyoutProxyEl, 'title', source.title);
}

/** Hover, right-click, or a long press on a rail slot opens its flyout strip
 * beside it; leaving both, picking a tool, a press elsewhere, or Escape
 * closes it. Clicking the slot itself stays the slot's own action. A finger
 * has no hover: a tap on the slot of the active tool opens the strip too.
 * Shared by the annotation tools and the wire shapes so both behave and look
 * the same. */
function bindRailFlyout(proxy, flyout) {
  if (!proxy || !flyout) return { close() {} };
  let timer = 0;
  let press = null; // the finger's press on the slot: { active, open, held }
  const open = () => {
    if (!flyout.hidden) return;
    for (const other of railFlyouts) if (other.flyout !== flyout) other.close();
    const pane = document.querySelector('.canvas-pane').getBoundingClientRect();
    const r = proxy.getBoundingClientRect();
    flyout.hidden = false;
    // Beside a vertical rail; below the horizontal strip a narrow window uses.
    const horizontal = modeToolbarEl && getComputedStyle(modeToolbarEl).flexDirection === 'row';
    flyout.style.left = `${horizontal ? r.left - pane.left - 5 : r.right - pane.left + 8}px`;
    flyout.style.top = `${horizontal ? r.bottom - pane.top + 8 : r.top - pane.top - 5}px`;
    proxy.setAttribute('aria-expanded', 'true');
  };
  const close = () => {
    window.clearTimeout(timer);
    if (flyout.hidden) return;
    flyout.hidden = true;
    proxy.setAttribute('aria-expanded', 'false');
  };
  proxy.addEventListener('click', (ev) => {
    const finger = press;
    press = null;
    window.clearTimeout(timer);
    if (finger && (finger.held || finger.open || finger.active)) {
      // The tap is about the strip: the tool stays as it is.
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (finger.held) return;
      if (finger.open) close();
      else open();
      return;
    }
    close();
  });
  proxy.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    open();
  });
  proxy.addEventListener('pointerdown', (ev) => {
    press = null;
    if (ev.pointerType === 'mouse') return;
    const finger = { active: proxy.getAttribute('aria-pressed') === 'true', open: !flyout.hidden, held: false };
    press = finger;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      finger.held = true;
      open();
    }, 400);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    proxy.addEventListener(type, (ev) => { if (ev.pointerType !== 'mouse') window.clearTimeout(timer); });
  }
  const hoverIn = (ev) => {
    if (ev.pointerType !== 'mouse') return;
    window.clearTimeout(timer);
    timer = window.setTimeout(open, 350);
  };
  const hoverOut = (ev) => {
    if (ev.pointerType !== 'mouse') return;
    if (flyout.contains(ev.relatedTarget) || proxy.contains(ev.relatedTarget)) return;
    window.clearTimeout(timer);
    timer = window.setTimeout(close, 220);
  };
  proxy.addEventListener('pointerenter', hoverIn);
  proxy.addEventListener('pointerleave', hoverOut);
  flyout.addEventListener('pointerenter', (ev) => { if (ev.pointerType === 'mouse') window.clearTimeout(timer); });
  flyout.addEventListener('pointerleave', hoverOut);
  flyout.addEventListener('click', (ev) => {
    if (ev.target.closest('button')) close();
  });
  flyout.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    ev.stopPropagation();
    close();
    proxy.focus();
  });
  const handle = { proxy, flyout, open, close };
  railFlyouts.push(handle);
  return handle;
}

const railFlyouts = [];

/** Close the strips that do not hold `target`. Returns whether one was open. */
export function closeRailFlyouts(target = null) {
  let closed = false;
  for (const { proxy, flyout, close } of railFlyouts) {
    if (flyout.hidden || flyout.contains(target) || proxy.contains(target)) continue;
    close();
    closed = true;
  }
  return closed;
}

// A finger on the drawing closes them in main.js: that tap does only this.
window.addEventListener('pointerdown', (ev) => {
  if (ev.pointerType !== 'mouse' && canvasEl.contains(ev.target)) return;
  closeRailFlyouts(ev.target);
}, true);

/** Reveal a newly selected mode with the smallest possible rail scroll. */
function revealModeToolbarControl(control) {
  if (!modeToolbarEl || !control) return;
  const horizontal = getComputedStyle(modeToolbarEl).flexDirection === 'row';
  const rail = modeToolbarEl.getBoundingClientRect();
  const visibleLeft = rail.left + modeToolbarEl.clientLeft;
  const visibleTop = rail.top + modeToolbarEl.clientTop;
  const visibleRight = visibleLeft + modeToolbarEl.clientWidth;
  const visibleBottom = visibleTop + modeToolbarEl.clientHeight;
  const target = control.getBoundingClientRect();
  const nextScroll = horizontal
    ? minimalRevealScroll(visibleLeft, visibleRight, target.left, target.right, modeToolbarEl.scrollLeft, Math.max(0, modeToolbarEl.scrollWidth - modeToolbarEl.clientWidth))
    : minimalRevealScroll(visibleTop, visibleBottom, target.top, target.bottom, modeToolbarEl.scrollTop, Math.max(0, modeToolbarEl.scrollHeight - modeToolbarEl.clientHeight));
  if (horizontal) {
    if (Math.abs(nextScroll - modeToolbarEl.scrollLeft) > 0.5) modeToolbarEl.scrollLeft = nextScroll;
  } else {
    if (Math.abs(nextScroll - modeToolbarEl.scrollTop) > 0.5) modeToolbarEl.scrollTop = nextScroll;
  }
}

/** Apply all interaction affordances from one derived state. */
export function syncInteractionUI() {
  const state = interactionState();
  const modeControl = modeToolbarControlFor(state);
  if (lastToolbarState !== null && state.toolbar !== lastToolbarState) {
    for (const el of toolbarElements(state.toolbar)) {
      if (el.classList.contains('mode-control') && !el.hidden) flashToolButton(el);
    }
  }
  if (modeControl && modeControl !== lastModeToolbarControl) revealModeToolbarControl(modeControl);
  lastToolbarState = state.toolbar;
  lastModeToolbarControl = modeControl;
  for (const action of Object.keys(TOOLBAR_IDS)) {
    const active = state.toolbar === action;
    for (const el of toolbarElements(action)) {
      setAttr(el, 'aria-pressed', String(active));
      setAttr(el, 'aria-current', String(active));
      el.classList.toggle('active', active);
    }
  }
  for (const kind of ['orthogonal', 'diagonal']) {
    // Like the annotation strip, a shape reads as pressed only when it is the
    // tool in use.
    const active = editor.routeMode === kind && state.toolbar === 'wire';
    for (const el of routeModeElements(kind)) {
      setAttr(el, 'aria-pressed', String(active));
      setAttr(el, 'aria-current', String(active));
      if (el.tagName === 'INPUT') el.checked = active;
      el.classList.toggle('active', active);
    }
  }
  for (const id of ['routing-mode', 'route-mode', 'route-mode-select', 'route-choice']) {
    const select = document.getElementById(id);
    if (select?.tagName === 'SELECT') select.value = editor.routeMode;
  }
  // Toggle only real changes: rewriting the canvas class invalidates style
  // for the whole drawing, and this runs on each repaint.
  for (const name of ['mode-normal', 'mode-place', 'mode-insert', 'mode-wire', 'mode-move', 'mode-detached-move', 'mode-copy', 'mode-delete', 'mode-net-label', 'mode-highlight', 'mode-sketch', 'mode-annotation']) {
    canvasEl.classList.toggle(name, name === state.canvasClass);
  }
  canvasEl.classList.toggle(state.canvasClass, true);
  canvasEl.classList.toggle('wire-mode', !!editor.wire || state.canvasClass === 'wire-mode');
  syncRailFlyout(state);
  syncToolCursor(state);
  return state;
}

const ROUTE_MODE_IDS = {
  orthogonal: ['route-orthogonal', 'route-mode-orthogonal', 'btn-route-orthogonal', 'btn-route-ortho', 'btn-orthogonal-route'],
  diagonal: ['route-diagonal', 'route-mode-diagonal', 'btn-route-diagonal', 'btn-diagonal-route'],
};

function routeModeElements(kind) {
  return staticElements(`route:${kind}`, () => [
    ...(ROUTE_MODE_IDS[kind] || []).map((id) => `#${id}`),
    `[data-route-mode="${kind}"]`, `[data-route="${kind}"]`,
  ]);
}

function routeChoiceContainers() {
  return ['route-mode-controls', 'route-controls', 'route-choice', 'route-mode']
    .map((id) => document.getElementById(id)).filter(Boolean)
    .filter((el) => !['SELECT', 'INPUT', 'BUTTON'].includes(el.tagName));
}

function exposeRouteChoice() {
  editor.routeChoiceExposed = true;
  for (const el of routeChoiceContainers()) {
    el.hidden = false;
    el.classList.add('exposed');
    el.setAttribute('aria-expanded', 'true');
  }
  for (const kind of ['orthogonal', 'diagonal']) for (const el of routeModeElements(kind)) el.hidden = false;
  for (const id of ['btn-route-mode', 'route-mode-toggle', 'btn-route-choice']) {
    const el = document.getElementById(id);
    if (el) el.setAttribute('aria-expanded', 'true');
  }
  for (const id of ['routing-mode', 'route-mode', 'route-mode-select', 'route-choice']) {
    const el = document.getElementById(id);
    if (el) el.hidden = false;
  }
}

function setRouteMode(next, announce = true) {
  const wanted = next === 'diagonal' ? 'diagonal' : 'orthogonal';
  editor.routeMode = wanted;
  if (editor.wire) {
    // Route choice is latched on the persistent wire command.  Changing F3 or
    // the selector when a draft is active therefore changes the exact model
    // options that the next commit will use, rather than merely changing the
    // status text or a preview.
    editor.wire.routeStyle = wanted;
    editor.wire.allowDiagonal = wanted === 'diagonal';
  }
  exposeRouteChoice();
  for (const kind of ['orthogonal', 'diagonal']) {
    for (const el of routeModeElements(kind)) {
      if (el.tagName === 'INPUT') el.checked = kind === wanted;
      el.setAttribute('aria-pressed', kind === wanted ? 'true' : 'false');
    }
  }
  const select = ['routing-mode', 'route-mode', 'route-mode-select', 'route-choice']
    .map((id) => document.getElementById(id)).find((el) => el?.tagName === 'SELECT');
  syncWireButtonRouteMode(announce);
  if (announce) logLine(`Route mode: ${wanted}.${hasWireDraft() ? ' The current wire changed too.' : ''}`);
  render();
}

/** The Wire tool button shows the active wire shape; a change briefly highlights it. */
function syncWireButtonRouteMode(flash = false) {
  const button = document.getElementById('btn-mode-wire');
  if (!button) return;
  const icon = button.querySelector('.button-icon');
  if (icon) icon.innerHTML = ICON_PATHS[editor.routeMode === 'diagonal' ? 'wire-diagonal' : 'wire'];
  button.dataset.routeShape = editor.routeMode;
  button.title = `Wire (w) · ${editor.routeMode}`;
  if (flash) flashToolButton(button);
}

export function toggleRouteMode() {
  exposeRouteChoice();
  setRouteMode(editor.routeMode === 'orthogonal' ? 'diagonal' : 'orthogonal');
}

function bindInteractionControls() {
  const actions = {
    normal: activateSelect,
    // A second press on Insert closes the parts list.
    place: () => (editor.mode === 'insert' && !editor.pendingPlace ? activateSelect() : activatePlace()),
    wire: activateWire,
    move: () => activateMove('connected'),
    'move-detached': () => activateMove('detached'),
    'detach-move': () => activateMove('detached'),
    copy: activateCopy,
    delete: activateDelete,
    align: activateAlign,
    'send-back': () => restackSelected('back'),
    'bring-front': () => restackSelected('front'),
    'net-label': activateNetLabel,
    highlight: activateHighlight,
    // The Sketch button, like j, arms the tool or leaves it.
    sketch: () => (editor.labelMode === 'sketch' ? activateSelect() : activateSketch()),
    annotation: activateAnnotation,
    arrow: () => activateShapeAnnotation('arrow'),
    box: () => activateShapeAnnotation('box'),
    circle: () => activateShapeAnnotation('circle'),
    line: () => activateShapeAnnotation('line'),
    rotate: () => selectedTransform('rotate'),
    'mirror-x': () => selectedTransform('mirror-x'),
    'mirror-y': () => selectedTransform('mirror-y'),
    check: runCheck,
    save: saveCircuit,
  };
  for (const [action, fn] of Object.entries(actions)) {
    for (const el of toolbarElements(action)) {
      if (el.dataset.interactionBound) continue;
      el.dataset.interactionBound = 'true';
      el.addEventListener('click', (ev) => { ev.preventDefault(); fn(); });
    }
  }

  for (const kind of ['orthogonal', 'diagonal']) {
    for (const el of routeModeElements(kind)) {
      if (el.tagName === 'INPUT' && el.checked) editor.routeMode = kind;
      if (el.dataset.routeBound) continue;
      el.dataset.routeBound = 'true';
      el.addEventListener('click', (ev) => { ev.preventDefault(); setRouteMode(kind); });
      if (el.tagName === 'INPUT') el.addEventListener('change', () => { if (el.checked) setRouteMode(kind); });
    }
  }
  const select = ['routing-mode', 'route-mode', 'route-mode-select', 'route-choice'].map((id) => document.getElementById(id)).find((el) => el?.tagName === 'SELECT');
  if (select && !select.dataset.routeBound) {
    if (select.value === 'diagonal' || select.value === 'orthogonal') editor.routeMode = select.value;
    select.dataset.routeBound = 'true';
    select.addEventListener('change', () => setRouteMode(select.value));
  }
  for (const el of ['btn-route-mode', 'route-mode-toggle', 'btn-route-choice', 'route-mode']
    .map((id) => document.getElementById(id)).filter(Boolean)) {
    if (el.dataset.routeBound) continue;
    el.dataset.routeBound = 'true';
    el.addEventListener('click', (ev) => { ev.preventDefault(); toggleRouteMode(); });
  }
  // Normalize each route control after reading the initial choice so the
  // selector, radio/button affordances, and the persistent draft state start
  // from one value.
  setRouteMode(editor.routeMode, false);
}

export const toolbarMenus = [
  [document.getElementById('btn-document-menu'), document.getElementById('document-menu')],
  [document.getElementById('btn-settings'), document.getElementById('settings-menu')],
  [document.getElementById('atlas-check'), document.getElementById('atlas-check-menu')],
  [document.getElementById('atlas-list'), document.getElementById('atlas-list-panel')],
  [document.getElementById('style-line-pattern'), document.getElementById('style-line-menu')],
  [document.getElementById('status-zoom'), document.getElementById('zoom-menu')],
].filter(([button, menu]) => button && menu);

export function closeToolbarMenu(button, menu, focusButton = false) {
  if (menu.hidden) return;
  menu.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (focusButton) button.focus();
}

// A narrow toolbar hides the window toggles; the More menu shows
// proxy items that click the real buttons, and mirror their pressed state.
function syncMenuProxies(menu) {
  for (const item of menu.querySelectorAll('[data-proxy-for][role="menuitemcheckbox"]')) {
    const target = document.getElementById(item.dataset.proxyFor);
    item.setAttribute('aria-checked', String(target?.getAttribute('aria-pressed') === 'true'));
  }
}

/** The touch layout folds the long part of the More menu into groups: show
 *  the items of one group, or of none (null). */
function openMenuGroup(menu, group) {
  for (const head of menu.querySelectorAll('[data-menu-group]')) {
    const open = head.dataset.menuGroup === group;
    head.setAttribute('aria-expanded', String(open));
    for (const item of menu.querySelectorAll(`[data-group="${head.dataset.menuGroup}"]`)) item.toggleAttribute('data-folded', !open);
    if (open) head.scrollIntoView({ block: 'start' });
  }
}

function dismissToolbarMenusOutside(ev) {
  for (const [button, menu] of toolbarMenus) {
    if (!menu.contains(ev.target) && !button.contains(ev.target)) closeToolbarMenu(button, menu);
  }
}

function syncScrollSchemeButton() {
  scrollSchemeButton?.setAttribute('aria-checked', String(editor.scrollScheme === 'trackpad'));
}

const THEME_KEY = 'mosfeteer:theme';

// The system's light or dark, followed when no theme is chosen here.
const systemDark = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function followsSystem() {
  try { return !localStorage.getItem(THEME_KEY); } catch { return true; }
}

function syncSystemThemeButton() {
  document.getElementById('btn-theme-system')?.setAttribute('aria-checked', String(followsSystem()));
}

function applyTheme(dark, { store = true } = {}) {
  document.documentElement.classList.toggle('dark', dark);
  syncToolCursor();
  syncThemeColor();
  for (const button of themeButtons) {
    // A menu item is a checkbox; a toolbar button a toggle.
    if (button.getAttribute('role') === 'menuitemcheckbox') {
      button.setAttribute('aria-checked', String(dark));
      continue;
    }
    button.setAttribute('aria-pressed', String(dark));
    button.title = 'Dark theme (Shift+D)';
    const icon = button.querySelector('.button-icon');
    if (icon) icon.innerHTML = ICON_PATHS[dark ? 'sun' : 'moon'];
  }
  if (store) {
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch { /* storage unavailable */ }
  }
  syncSystemThemeButton();
}

/** Follow the system's theme again, or keep the one shown as a choice. */
function setFollowSystem(on) {
  if (on) {
    try { localStorage.removeItem(THEME_KEY); } catch { /* storage unavailable */ }
    applyTheme(!!systemDark?.matches, { store: false });
  } else applyTheme(darkTheme());
  render();
  hintLine(on ? 'the theme follows the system' : 'the theme stays as it is');
}

export function toggleTheme() {
  const next = !darkTheme();
  // Redraw too: what is drawn per theme (a peek bubble's picture) follows.
  const apply = () => { applyTheme(next); render(); };
  // Crossfade the whole window where the browser supports view transitions.
  if (document.startViewTransition && !reducedMotion()) document.startViewTransition(apply);
  else apply();
}

/** Keep a view toggle for the next visit (main.js storedViewToggle). */
function storeViewToggle(name, on) {
  try { localStorage.setItem(`mosfeteer.${name}`, on ? '1' : '0'); } catch { /* per-session only */ }
}

/** Turn the placement grid on/off; keeps the Settings item and the '#'
 *  keybinding in sync. */
export function setGrid(on) {
  editor.showGrid = !!on;
  storeViewToggle('grid', editor.showGrid);
  if (gridBtn) {
    gridBtn.setAttribute('aria-checked', String(editor.showGrid));
  }
  render();
  hintLine(editor.showGrid ? 'grid shown' : 'grid hidden');
}

// Crosshair visibility is independent from pointer presence: the pointer
// leaving the canvas hides it, and this toggle controls whether it can
// render when the pointer is inside.
export function setCrosshair(on, announce = true) {
  editor.crosshairVisible = !!on;
  storeViewToggle('crosshair', editor.crosshairVisible);

  if (crosshairBtn) {
    crosshairBtn.setAttribute('aria-checked', String(editor.crosshairVisible));
  }
  render();
  if (announce) hintLine(editor.crosshairVisible ? 'crosshair shown' : 'crosshair hidden');
}

// Placement guides are advisory, so they are a view toggle like the grid and
// the crosshair rather than anything the document carries.
export function setGuides(on, announce = true) {
  editor.guidesVisible = !!on;
  storeViewToggle('guides', editor.guidesVisible);
  if (guidesBtn) {
    guidesBtn.setAttribute('aria-checked', String(editor.guidesVisible));
  }
  render();
  if (announce) hintLine(editor.guidesVisible ? 'placement guides shown' : 'placement guides hidden');
}

// Page guide: an app preference, like the other view toggles. It shows the
// width an export will be padded to (see core/page-guide.js). The custom
// guide's width and text size are kept beside it, to choose it again.
const PAGE_GUIDE_KEY = 'mosfeteer.pageGuide';
const CUSTOM_PAGE_GUIDE_KEY = 'mosfeteer.pageGuideCustom';

// The custom guide set in this session, for when storage is unavailable.
let sessionCustomPageGuide = null;

function storedCustomPageGuide() {
  try { return normalizePageGuide({ ...JSON.parse(localStorage.getItem(CUSTOM_PAGE_GUIDE_KEY) || 'null'), preset: 'custom' }) || sessionCustomPageGuide; } catch { return sessionCustomPageGuide; }
}

function syncPageGuideControls() {
  const custom = storedCustomPageGuide();
  for (const item of document.querySelectorAll('[data-page-guide="custom"], #export-page-guide option[value="custom"]')) {
    item.hidden = !custom;
    if (custom) item.textContent = pageGuideTitle(custom);
  }
  for (const item of document.querySelectorAll('[data-page-guide]')) {
    item.setAttribute('aria-checked', String((editor.pageGuide?.preset || '') === item.dataset.pageGuide));
  }
}

function setPageGuide(preset) {
  if (preset === 'custom' && !storedCustomPageGuide()) {
    openCustomPageGuide();
    return;
  }
  editor.pageGuide = preset === 'custom' ? storedCustomPageGuide() : normalizePageGuide(preset);
  try { localStorage.setItem(PAGE_GUIDE_KEY, editor.pageGuide?.preset || ''); } catch { /* per-session only */ }
  syncPageGuideControls();
  render();
  hintLine(editor.pageGuide ? `page guide: ${pageGuideCaption(editor.pageGuide)}` : 'page guide off');
}

/** The custom guide's dialog, filled with the custom guide, else the guide
 *  in use (in cm), else A4's width at 8 pt. */
export function openCustomPageGuide() {
  const dialog = document.getElementById('page-guide-dialog');
  if (!dialog) return;
  const current = storedCustomPageGuide();
  const base = editor.pageGuide || normalizePageGuide('a4');
  const width = current ? current.width : Math.round((base.widthPt / PAGE_GUIDE_UNITS.cm) * 100) / 100;
  document.getElementById('page-guide-width').value = String(width);
  document.getElementById('page-guide-unit').value = current?.unit || 'cm';
  document.getElementById('page-guide-text').value = String(current?.textPt ?? base.textPt);
  document.getElementById('page-guide-error').textContent = '';
  dialog.showModal();
}

function installCustomPageGuide() {
  const dialog = document.getElementById('page-guide-dialog');
  document.getElementById('btn-custom-page-guide')?.addEventListener('click', (ev) => {
    ev.preventDefault();
    openCustomPageGuide();
  });
  document.getElementById('page-guide-form')?.addEventListener('submit', (ev) => {
    if (ev.submitter?.value !== 'save') return;
    ev.preventDefault();
    const value = {
      width: document.getElementById('page-guide-width').value,
      unit: document.getElementById('page-guide-unit').value,
      textPt: document.getElementById('page-guide-text').value,
    };
    let guide;
    try { guide = customPageGuide(value, { strict: true }); } catch (err) {
      document.getElementById('page-guide-error').textContent = `${err.message[0].toUpperCase()}${err.message.slice(1)}.`;
      return;
    }
    sessionCustomPageGuide = guide;
    try { localStorage.setItem(CUSTOM_PAGE_GUIDE_KEY, JSON.stringify({ width: guide.width, unit: guide.unit, textPt: guide.textPt })); } catch { /* per-session only */ }
    dialog.close();
    setPageGuide('custom');
  });
}

let overflowFrame = 0;

/** Measure the rail's overflow at the next frame, one time for the changes
 *  before it. A measurement in a key's handler lays out the page an extra
 *  time. */
function scheduleModeToolbarOverflow() {
  if (!overflowFrame) overflowFrame = requestAnimationFrame(() => { overflowFrame = 0; syncModeToolbarOverflow(); });
}

export function syncModeToolbarOverflow() {
  if (!modeToolbarEl) return;
  const styles = getComputedStyle(modeToolbarEl);
  const remaining = styles.flexDirection === 'row'
    ? modeToolbarEl.scrollWidth - modeToolbarEl.clientWidth - modeToolbarEl.scrollLeft
    : modeToolbarEl.scrollHeight - modeToolbarEl.clientHeight - modeToolbarEl.scrollTop;
  modeToolbarEl.toggleAttribute('data-overflow-end', remaining > 1);
}

export function installToolbarUi() {
  document.getElementById('btn-table')?.addEventListener('click', activateTable);
  if (toolbarEl) {
    new ResizeObserver(scheduleToolbarFit).observe(toolbarEl);
    document.fonts?.ready?.then(scheduleToolbarFit);
  }

  document.getElementById('btn-mode-highlight')?.toggleAttribute('data-hold-menu', true);
  document.getElementById('btn-mode-highlight')?.addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    openHighlightToolMenu(ev.clientX, ev.clientY);
  });

  bindRailFlyout(railFlyoutProxyEl, railFlyoutEl);

  railFlyoutProxyEl?.addEventListener('click', (ev) => {
    ev.preventDefault();
    railFlyoutButton(railFlyoutTool)?.click();
  });

  // The wire shapes share the Wire rail slot the way the annotation tools share
  // theirs: clicking the slot draws with the current shape, and its flyout picks
  // a shape and starts drawing with it.
  bindRailFlyout(document.getElementById('btn-mode-wire'), document.getElementById('wire-flyout'));

  // The Tools slot of the small-screen layout only opens and closes its strip.
  const tools = bindRailFlyout(document.getElementById('btn-rail-tools'), document.getElementById('tools-flyout'));
  let toolsWereOpen = false;
  tools.proxy?.addEventListener('pointerdown', () => { toolsWereOpen = !tools.flyout.hidden; }, true);
  tools.proxy?.addEventListener('click', (ev) => {
    ev.stopImmediatePropagation();
    // A hold opened the strip already: the release keeps it open. A key has no press.
    if (ev.detail === 0 ? !tools.flyout.hidden : toolsWereOpen) tools.close();
    else tools.open();
    toolsWereOpen = false;
  }, true);

  document.getElementById('wire-flyout')?.addEventListener('click', (ev) => {
    if (!ev.target.closest('[data-route-mode]')) return;
    if (interactionState().toolbar !== 'wire') activateWire();
  });

  bindInteractionControls();

  // A pointer click on a rail tool hands the keyboard back to the canvas, so
  // Escape and the tool keys work immediately. (A focused button swallows canvas
  // keys; keyboard activation keeps focus on the rail for further tabbing.)
  for (const rail of document.querySelectorAll('.mode-toolbar, .rail-flyout')) {
    rail.addEventListener('click', (ev) => {
      if (ev.detail > 0 && ev.target.closest('button') && !document.activeElement?.closest('.label-prompt')) canvasEl.focus({ preventScroll: true });
    });
  }

  for (const [button, menu] of toolbarMenus) {
    button.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (!menu.hidden) { closeToolbarMenu(button, menu); return; }
      for (const [otherButton, otherMenu] of toolbarMenus) closeToolbarMenu(otherButton, otherMenu);
      syncMenuProxies(menu);
      openMenuGroup(menu, null);
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      // From the keyboard the first item takes focus. A click focuses the
      // menu itself: no item looks chosen until hovered, and the arrows
      // still start from the top.
      if (ev.detail === 0) [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')].find((item) => item.getClientRects().length)?.focus();
      else {
        menu.tabIndex = -1;
        menu.focus({ preventScroll: true });
      }
    });
    menu.addEventListener('click', (ev) => {
      const head = ev.target.closest?.('[data-menu-group]');
      if (head) openMenuGroup(menu, head.getAttribute('aria-expanded') === 'true' ? null : head.dataset.menuGroup);
      // In the touch layout the sheet covers the drawing: a toggle closes it too.
      if (ev.target.closest?.(compactLayout() ? '[role^="menuitem"]' : '[role="menuitem"]')) closeToolbarMenu(button, menu);
    });
    menu.addEventListener('mouseover', (ev) => {
      // The keyboard's place follows the mouse, as in the context menu: one
      // row is lit, and the arrows go on from it. A finger has no hover.
      if (usingTouch() || !menu.contains(document.activeElement)) return;
      const item = ev.target.closest?.('[role^="menuitem"]:not(:disabled)');
      if (item && menu.contains(item) && item !== document.activeElement) item.focus({ preventScroll: true });
    });
    menu.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      ev.preventDefault();
      // Items folded in only for narrow windows are display:none otherwise.
      const items = [...menu.querySelectorAll('[role^="menuitem"]:not(:disabled)')].filter((item) => item.getClientRects().length);
      const next = items.indexOf(document.activeElement) + (ev.key === 'ArrowDown' ? 1 : -1);
      items[(next + items.length) % items.length]?.focus();
    });
  }

  for (const item of document.querySelectorAll('[data-proxy-for]')) {
    item.addEventListener('click', (ev) => {
      ev.preventDefault();
      document.getElementById(item.dataset.proxyFor)?.click();
      syncMenuProxies(item.closest('[role="menu"]'));
    });
  }

  window.addEventListener('pointerdown', dismissToolbarMenusOutside, true);

  window.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    const open = toolbarMenus.find(([, menu]) => !menu.hidden);
    if (!open) return;
    ev.preventDefault();
    // A menu opened by a key from elsewhere (the Atlas's Shift+L) gives the
    // keys back there, not to its button, which was never pressed.
    const back = open[1].returnFocus;
    delete open[1].returnFocus;
    closeToolbarMenu(open[0], open[1], !back?.isConnected);
    if (back?.isConnected) back.focus({ preventScroll: true });
  });

  scrollSchemeButton?.addEventListener('click', () => {
    editor.scrollScheme = editor.scrollScheme === 'trackpad' ? 'mouse' : 'trackpad';
    try { localStorage.setItem('mosfeteer.scrollScheme', editor.scrollScheme); } catch { /* per-session only */ }
    syncScrollSchemeButton();
    hintLine(editor.scrollScheme === 'trackpad' ? 'trackpad scrolling: scroll pans, pinch zooms' : 'mouse scrolling: the wheel zooms');
  });

  syncScrollSchemeButton();

  reduceMotionButton?.addEventListener('click', () => {
    setReduceMotionSetting(!reduceMotionSetting());
    reduceMotionButton.setAttribute('aria-checked', String(reduceMotionSetting()));
    hintLine(reduceMotionSetting() ? 'animations reduced' : reducedMotion() ? 'animations still reduced: the system asks for reduced motion' : 'animations on');
  });
  reduceMotionButton?.setAttribute('aria-checked', String(reduceMotionSetting()));

  hardwareAccelerationButton?.addEventListener('click', () => {
    setHardwareAcceleration(!hardwareAcceleration());
    hardwareAccelerationButton.setAttribute('aria-checked', String(hardwareAcceleration()));
    hintLine(hardwareAcceleration() ? 'hardware acceleration on: the GPU draws where it can' : 'hardware acceleration off: drawn without the GPU');
  });
  hardwareAccelerationButton?.setAttribute('aria-checked', String(hardwareAcceleration()));

  // The theme chosen here. It stays across reloads; with none, the system's,
  // followed as it changes.
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved) applyTheme(saved === 'dark');
    else applyTheme(!!systemDark?.matches, { store: false });
  } catch { /* storage unavailable */ }
  systemDark?.addEventListener?.('change', (ev) => {
    if (!followsSystem()) return;
    applyTheme(ev.matches, { store: false });
    render();
  });
  document.getElementById('btn-theme-system')?.addEventListener('click', () => setFollowSystem(!followsSystem()));

  for (const button of themeButtons) button.addEventListener('click', toggleTheme);

  if (gridBtn) {
    gridBtn.addEventListener('click', () => setGrid(!editor.showGrid));
    gridBtn.setAttribute('aria-checked', String(editor.showGrid));
  }

  if (guidesBtn) {
    guidesBtn.addEventListener('click', () => setGuides(!editor.guidesVisible));
    guidesBtn.setAttribute('aria-checked', String(editor.guidesVisible));
  }

  for (const item of document.querySelectorAll('[data-page-guide]')) {
    item.addEventListener('click', (ev) => {
      ev.preventDefault();
      setPageGuide(item.dataset.pageGuide);
    });
  }

  installCustomPageGuide();
  syncPageGuideControls();

  if (crosshairBtn) {
    crosshairBtn.addEventListener('click', () => setCrosshair(!editor.crosshairVisible));
    crosshairBtn.setAttribute('aria-checked', String(editor.crosshairVisible));
  }

  if (modeToolbarEl) {
    modeToolbarEl.addEventListener('scroll', syncModeToolbarOverflow, { passive: true });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(syncModeToolbarOverflow).observe(modeToolbarEl);
    }
    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(scheduleModeToolbarOverflow).observe(modeToolbarEl, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'hidden', 'style'],
      });
    }
    syncModeToolbarOverflow();
  }
}
