/**
 * The radial (marking) menu: a ring of items around a press. The canvas and
 * the Atlas open it and give it its items (radial-rings.js, atlas.js); this
 * module draws the ring, follows the pointer, and runs the item picked.
 *
 * An item is { label, title?, symbol? | icon? | swatch? | wheel? | glyph?, danger?,
 * enabled?(radial), children?, run?(radial, at) }. `children` is a list, or a
 * function of the radial that gives one. They open as a ring of their own:
 *
 *   go out past the tile      immediately, around the pointer
 *   rest on the tile          around the same center
 *   let go on the tile        when the item has no action of its own
 *
 * One stroke opens one ring. A ring of children opens its own children only
 * after the pointer turns, or stops and moves again (strokeEnded): a long
 * flick leaves the second ring on the screen to be read.
 *
 * The first of the children is in the direction of its parent, so a flick that
 * goes too far still picks what the parent stands for. Sector 0 of the first
 * ring is up and indices run clockwise: a practiced flick needs no reading.
 * Pointing only lights a sector. An item runs one time, on release, and a
 * release in the center cancels. The geometry is in gestures.js.
 *
 * `radial` is the press, a plain object of the host: { startClient, done?(),
 * dismiss?(), key?(ev) }. `done` runs when the ring closes, before the item;
 * `dismiss` runs in place of an item when none is picked.
 */

import { radialCenter, radialPages, radialPick, radialRingRadius } from './gestures.js';
import { COLOR_PALETTE } from '../core/style.js';
import { ICON_PATHS } from './icons.js';
import { symbolPreviewSvg } from './insert-menu.js';

/** A wheel of colors, for an item that opens them. */
const WHEEL = `conic-gradient(${['red', 'yellow', 'green', 'teal', 'blue', 'purple', 'red'].map((name) => COLOR_PALETTE[name]).join(', ')})`;
const TILE = 64;
const GAP = 10;
const DEAD_ZONE = 22;
// Resting this long on a sector with children opens them.
const DWELL_MS = 380;
// Resting this long in the center of children goes back one ring: longer, so
// that a pointer on its way across the center stays.
const BACK_MS = 550;
// A tap in the center this soon after one that went back is the same tap.
const BACK_AGAIN_MS = 350;
// How far past the outside of the tiles the pointer goes to open the children.
const PAST = 6;
// A new stroke: a turn of this many degrees from the direction that opened the
// ring, or a stop of this long (within STILL px) and a move of DEAD_ZONE.
const TURN = 45;
const STOP_MS = 150;
const STILL = 4;
/** The most tiles in a ring: they fit across a phone. */
const RING_MAX = 10;

let open = null; // the radial on the screen
let menuEl = null;

const childrenOf = (radial, item) => (typeof item.children === 'function' ? item.children(radial) : item.children);
const pages = (items) => radialPages(items, RING_MAX, (rest) => ({ label: 'More', icon: 'more', children: pages(rest) }));

function itemEl(item, angle, index, enabled) {
  const el = document.createElement('div');
  el.className = `radial-item glass${item.danger ? ' danger' : ''}${enabled ? '' : ' disabled'}${item.children ? ' has-children' : ''}`;
  el.setAttribute('role', 'menuitem');
  if (!enabled) el.setAttribute('aria-disabled', 'true');
  // Placed by CSS from its angle, so the opening animation can sweep it
  // around the hub and out to the ring.
  el.style.setProperty('--radial-angle', `${angle}deg`);
  el.style.setProperty('--radial-delay', `${index * 14}ms`);
  if (item.wheel) {
    el.style.setProperty('--radial-wheel', WHEEL);
    el.innerHTML = '<span class="radial-swatch radial-wheel" aria-hidden="true"></span>';
  } else if (item.swatch) {
    el.classList.add('swatch-item');
    el.style.setProperty('--radial-swatch', item.swatch);
    el.innerHTML = '<span class="radial-swatch" aria-hidden="true"></span>';
  } else if (item.glyph) {
    el.innerHTML = `<b class="button-icon radial-glyph" aria-hidden="true">${item.glyph}</b>`;
  } else if (item.symbol) {
    el.classList.add('symbol-item');
    el.innerHTML = `<span class="radial-symbol" aria-hidden="true">${symbolPreviewSvg(item.symbol)}</span>`;
  } else {
    el.innerHTML = `<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATHS[item.icon] || ''}</svg>`;
  }
  el.title = item.title || item.label;
  const text = document.createElement('span');
  text.className = 'radial-label';
  text.textContent = item.label;
  el.appendChild(text);
  return el;
}

const angleOf = (ring, index) => ring.turn + (index / ring.items.length) * 360;
const reachOf = (ring) => ring.radius + TILE / 2;
const from = (ring, client) => Math.hypot(client.x - ring.center.x, client.y - ring.center.y);

/** A ring of `items` as near `point` as the page lets it be. */
function ringOf(radial, items, { hub, point, press = point, turn = 0, parent = null }) {
  const listed = pages(items);
  const radius = radialRingRadius(Math.max(listed.length, 6), TILE, GAP);
  const center = radialCenter(point, radius + TILE / 2, { w: window.innerWidth, h: window.innerHeight });
  return { items: listed, enabled: listed.map((item) => !item.enabled || !!item.enabled(radial)), hub, radius, center, press, turn, parent, active: -1, fresh: true, armed: false, locked: !!parent, still: null };
}

/** Draw the ring that is on top. */
function drawRing(radial) {
  const { ring } = radial;
  window.clearTimeout(radial.dwellTimer);
  ring.active = -1;
  menuEl.style.left = `${ring.center.x}px`;
  menuEl.style.top = `${ring.center.y}px`;
  menuEl.style.setProperty('--radial-radius', `${ring.radius}px`);
  menuEl.classList.toggle('nested', radial.stack.length > 0);
  menuEl.querySelector('.radial-hub').textContent = ring.hub;
  for (const el of menuEl.querySelectorAll('.radial-item')) el.remove();
  ring.items.forEach((item, index) => menuEl.appendChild(itemEl(item, angleOf(ring, index), index, ring.enabled[index])));
  drawTrail(ring, ring.press);
}

/** A trail from the press to the pointer: the flick drawn as it is made. */
function drawTrail(ring, client) {
  const line = menuEl.querySelector('.radial-trail line');
  for (const [name, value] of [['x1', ring.press.x - ring.center.x], ['y1', ring.press.y - ring.center.y], ['x2', client.x - ring.center.x], ['y2', client.y - ring.center.y]]) line.setAttribute(name, String(value));
}

/** The children of sector `index`, around the center of its ring or, with
 *  `client`, around the pointer. */
function openChildren(radial, index, client = null) {
  const { ring } = radial;
  const parent = ring.items[index];
  radial.stack.push(ring);
  radial.ring = ringOf(radial, childrenOf(radial, parent), { hub: parent.label, point: client || ring.center, press: client || ring.press, turn: angleOf(ring, index), parent });
  radial.ring.still = { at: client || radial.at || ring.center, time: Date.now() };
  if (radial.kept) radial.ring.press = radial.ring.center;
  drawRing(radial);
}

/** Back one ring. It shows where the ring of children was, so the pointer is
 *  in its center and on none of its tiles. To go back again, the pointer goes
 *  out to a tile first. */
function goBack(radial) {
  const { center } = radial.ring;
  const point = radial.kept ? center : radial.at || center;
  radial.ring = radial.stack.pop();
  Object.assign(radial.ring, { center: radialCenter(point, reachOf(radial.ring), { w: window.innerWidth, h: window.innerHeight }), press: point, armed: false, fresh: false, locked: false, away: false });
  radial.ring.back = Date.now();
  if (radial.kept) radial.ring.press = radial.ring.center;
  drawRing(radial);
}

/** Whether the stroke that opened `ring` is over and a new one began: the
 *  pointer turned from its direction, or stopped and moved again. */
function strokeEnded(ring, client) {
  const { still, press } = ring;
  const now = Date.now();
  const apart = Math.hypot(client.x - still.at.x, client.y - still.at.y);
  if (!still.stopped && now - still.time >= STOP_MS) still.stopped = true;
  if (still.stopped) {
    if (apart >= DEAD_ZONE) return true;
  } else if (apart > STILL) ring.still = { at: client, time: now };
  const dx = client.x - press.x;
  const dy = client.y - press.y;
  const far = Math.hypot(dx, dy);
  const turn = (ring.turn * Math.PI) / 180;
  const along = dx * Math.sin(turn) - dy * Math.cos(turn);
  return far >= DEAD_ZONE && along < far * Math.cos((TURN * Math.PI) / 180);
}

function sectorAt({ ring }, client) {
  const sector = radialPick(client, { ...ring, count: ring.items.length, tile: TILE, deadZone: DEAD_ZONE });
  return sector >= 0 && ring.enabled[sector] ? sector : -1;
}

function light({ ring }, sector) {
  ring.active = sector;
  [...menuEl.querySelectorAll('.radial-item')].forEach((el, index) => el.classList.toggle('active', index === sector));
}

/** Open `items` around the press `radial`, with `hub` in the center. */
export function openRadialMenu(radial, { items, hub }) {
  closeRadialMenu();
  open = radial;
  radial.stack = [];
  menuEl = document.createElement('div');
  menuEl.className = `radial-menu radial-${radial.kind}`;
  menuEl.setAttribute('role', 'menu');
  menuEl.style.setProperty('--radial-tile', `${TILE}px`);
  menuEl.innerHTML = '<svg class="radial-trail" aria-hidden="true"><line x1="0" y1="0" x2="0" y2="0"/></svg><div class="radial-hub glass"></div>';
  radial.ring = ringOf(radial, items, { hub, point: radial.startClient });
  drawRing(radial);
  document.body.appendChild(menuEl);
}

/** Follow the pointer: light its sector, and open the children of one that it
 *  goes past or rests on, one ring for each stroke. In the center of children, a rest goes back. */
export function moveRadialMenu(radial, client) {
  if (open !== radial || radial.kept) return;
  const { ring } = radial;
  radial.at = client;
  drawTrail(ring, client);
  const unlocked = ring.locked && strokeEnded(ring, client);
  if (unlocked) ring.locked = false;
  if (Math.hypot(client.x - ring.press.x, client.y - ring.press.y) >= DEAD_ZONE) ring.fresh = false;
  if (from(ring, client) >= ring.radius - TILE / 2) ring.away = true;
  const sector = sectorAt(radial, client);
  const inside = from(ring, client) <= reachOf(ring);
  if (inside) ring.armed = true;
  if (!ring.locked && !inside && ring.armed && sector >= 0 && ring.items[sector].children && from(ring, client) > reachOf(ring) + PAST) {
    openChildren(radial, sector, client);
    return;
  }
  if (sector === ring.active && !unlocked) return;
  light(radial, sector);
  window.clearTimeout(radial.dwellTimer);
  const rest = (action, ms = DWELL_MS) => { radial.dwellTimer = window.setTimeout(() => { if (open === radial && radial.ring === ring && ring.active === sector) action(); }, ms); };
  if (ring.items[sector]?.children && !ring.locked) rest(() => openChildren(radial, sector));
  else if (sector < 0 && radial.stack.length && !ring.fresh && ring.away !== false) rest(() => goBack(radial), BACK_MS);
}

/** Take the ring away. Nothing runs. */
export function closeRadialMenu() {
  if (!open) return;
  window.clearTimeout(open.dwellTimer);
  open.catcher?.remove();
  menuEl.remove();
  open = null;
  menuEl = null;
}

/** Close with no item picked. */
export function dismissRadialMenu(radial) {
  if (open !== radial) return;
  closeRadialMenu();
  radial.done?.();
  radial.dismiss?.();
}

/** Close the ring and run `item`. */
function pick(radial, item, client) {
  const tile = radial.ring.active >= 0 ? menuEl.querySelectorAll('.radial-item')[radial.ring.active] : null;
  // The chosen tile pulses as the menu goes.
  if (tile) {
    const ghost = menuEl.cloneNode(false);
    ghost.classList.add('radial-chosen');
    const copy = tile.cloneNode(true);
    ghost.appendChild(copy);
    document.body.appendChild(ghost);
    copy.addEventListener('animationend', () => ghost.remove(), { once: true });
    window.setTimeout(() => ghost.remove(), 400);
  }
  closeRadialMenu();
  radial.done?.();
  item.run(radial, { client: { ...client } });
}

/** The pointer that opened the ring let go at `client`. With `stay` (a
 *  finger), a release in the center keeps the ring for taps. */
export function releaseRadialMenu(radial, client, { stay = false } = {}) {
  if (open !== radial || radial.kept) return;
  window.clearTimeout(radial.dwellTimer);
  const { ring } = radial;
  // Children that just opened stand for their parent until the pointer moves.
  if (ring.fresh && ring.parent) {
    if (ring.parent.run) pick(radial, ring.parent, client);
    else keepRadialMenu(radial);
    return;
  }
  const sector = sectorAt(radial, client);
  light(radial, sector);
  const item = ring.items[sector];
  if (item?.run) pick(radial, item, client);
  else if (item) {
    openChildren(radial, sector);
    keepRadialMenu(radial);
  } else if (stay && from(ring, client) <= reachOf(ring)) keepRadialMenu(radial);
  else dismissRadialMenu(radial);
}

/** Keep the ring open with no pointer down: a tap or a click picks an item, or
 *  opens its children. One in the center goes back a ring, and one in the
 *  center of the first ring, or away from the ring, closes it. */
export function keepRadialMenu(radial) {
  if (open !== radial || radial.kept) return;
  radial.kept = true;
  for (const ring of [...radial.stack, radial.ring]) ring.press = ring.center;
  light(radial, -1);
  drawTrail(radial.ring, radial.ring.center);
  const catcher = document.createElement('div');
  catcher.className = 'radial-catcher';
  document.body.insertBefore(catcher, menuEl);
  radial.catcher = catcher;
  const clientOf = (ev) => ({ x: ev.clientX, y: ev.clientY });
  const over = (ev) => (from(radial.ring, clientOf(ev)) <= reachOf(radial.ring) + TILE / 2 ? sectorAt(radial, clientOf(ev)) : -1);
  let pressed = false;
  catcher.addEventListener('contextmenu', (ev) => ev.preventDefault());
  catcher.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    pressed = true;
    light(radial, over(ev));
  });
  catcher.addEventListener('pointermove', (ev) => { if (ev.buttons || ev.pointerType === 'mouse') light(radial, over(ev)); });
  catcher.addEventListener('pointerup', (ev) => {
    if (!pressed) return;
    pressed = false;
    const sector = over(ev);
    const item = radial.ring.items[sector];
    light(radial, sector);
    if (item?.children) openChildren(radial, sector);
    else if (item) pick(radial, item, clientOf(ev));
    else if (from(radial.ring, clientOf(ev)) < DEAD_ZONE && Date.now() - (radial.ring.back || 0) < BACK_AGAIN_MS) return;
    else if (radial.stack.length && from(radial.ring, clientOf(ev)) < DEAD_ZONE) goBack(radial);
    // A tap on a tile that is not available keeps the ring.
    else if (from(radial.ring, clientOf(ev)) < DEAD_ZONE || from(radial.ring, clientOf(ev)) > reachOf(radial.ring)) dismissRadialMenu(radial);
  });
}

// Escape closes the ring. The host can take other keys. A key that the host
// does not take closes the ring and then does its own work: the ring never
// stays open above a changed drawing.
window.addEventListener('keydown', (ev) => {
  if (!open) return;
  // 'close' takes the key and closes the ring; a different true value takes it.
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(ev.key)) return;
  const taken = ev.key === 'Escape' ? 'close' : open.key?.(ev);
  if (!taken) {
    dismissRadialMenu(open);
    return;
  }
  ev.preventDefault();
  ev.stopImmediatePropagation();
  if (taken === 'close') dismissRadialMenu(open);
}, true);
