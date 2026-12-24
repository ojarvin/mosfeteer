/**
 * Where the Atlas view puts each design, and how much detail a tile needs.
 *
 * Each design keeps its real size: one world unit is one drawing unit, so a
 * small cell sits beside a large system at their true proportions and a zoom
 * level means what it does in the editor. The designs are packed into one
 * loose ball -- the largest in the middle, each next one in the free spot
 * nearest the center -- so the desk reads as one crowded sheet rather than a
 * grid of cards. Slots are whole grid cells, so each design's own grid lines
 * continue the desk's. The same designs always pack the same way, and a desk
 * packed before keeps its designs where they were (`previous`).
 */

import { easeOut } from './easing.js';
import { GRID, snap } from '../core/grid.js';

/** Space between neighboring designs, and below each for its caption. */
export const ATLAS_GAP = 2 * GRID;
export const ATLAS_CAPTION = 2 * GRID;


/**
 * Pack `items` ({ id, w, h, tags } in drawing units, whole grid cells) around
 * the origin. `aspect` stretches the ball to a screen's shape. Each slot also
 * holds a caption band below its design.
 *
 * `previous` (id -> { x, y, w, h }, a slot from an earlier packing) keeps
 * the desk steady: a design stays where it was when its slot there is still
 * free. A design that changed size yields to those that did not: it keeps its
 * top-left, else its center, else moves to the free spot nearest its old one.
 * Only new designs and those are placed again.
 *
 * `related(a, b)` (0..1, core/design-related.js; by default a shared tag)
 * groups designs into neighborhoods: related designs are placed one after
 * another, each drawn toward those already down in proportion.
 *
 * Returns { tiles: [{ id, x, y, w, h }] (the designs' rectangles, captions
 * excluded), slots: Map id -> { x, y, w, h }, bounds }.
 */
export function layoutAtlas(items, { aspect = 1.6, gap = ATLAS_GAP, caption = ATLAS_CAPTION, previous = null, related = null } = {}) {
  if (!items.length) return { tiles: [], slots: new Map(), bounds: { x: 0, y: 0, w: 0, h: 0 } };
  const tagsOf = new Map(items.map((item) => [item.id, new Set(item.tags || [])]));
  const affinity = related || ((a, b) => ([...tagsOf.get(a)].some((tag) => tagsOf.get(b).has(tag)) ? 1 : 0));
  const order = neighborhoodOrder(items, affinity);
  const stretch = Math.sqrt(aspect);
  const placed = []; // slots: design plus caption band
  const distance2 = (x, y, w, h, to) => ((x + w / 2 - to.x) / stretch) ** 2 + ((y + h / 2 - to.y) * stretch) ** 2;
  const free = (x, y, w, h, near = placed) => near.every((p) =>
    x >= p.x + p.w + gap || p.x >= x + w + gap || y >= p.y + p.h + gap || p.y >= y + h + gap);
  const slotOf = (item) => ({ w: item.w, h: item.h + caption });
  // Where a design wants to be: its old spot, else the middle.
  const home = (item, w, h) => {
    const was = previous?.get(item.id);
    return was ? { x: was.x + (was.w ?? w) / 2, y: was.y + (was.h ?? h) / 2 } : { x: 0, y: 0 };
  };

  // Designs still fitting where they were stay put, those of the same size
  // first; a resized one tries its old corner, then its old center.
  const pending = [];
  const resized = [];
  for (const item of order) {
    const { w, h } = slotOf(item);
    const was = previous?.get(item.id);
    if (!was) pending.push(item);
    else if (was.w !== undefined && (was.w !== w || was.h !== h)) resized.push(item);
    else if (free(was.x, was.y, w, h)) placed.push({ id: item.id, x: was.x, y: was.y, w, h });
    else pending.push(item);
  }
  for (const item of resized) {
    const { w, h } = slotOf(item);
    const was = previous.get(item.id);
    const spots = [[was.x, was.y], [snap(was.x + was.w / 2 - w / 2), snap(was.y + was.h / 2 - h / 2)]];
    const spot = spots.find(([x, y]) => free(x, y, w, h));
    if (spot) placed.push({ id: item.id, x: spot[0], y: spot[1], w, h });
    else pending.unshift(item);
  }

  for (const item of pending) {
    const { w, h } = slotOf(item);
    if (!placed.length) {
      const at = home(item, w, h);
      placed.push({ id: item.id, x: snap(at.x - w / 2), y: snap(at.y - h / 2), w, h });
      continue;
    }
    const target = home(item, w, h);
    const mates = placed.map((slot) => ({ x: slot.x + slot.w / 2, y: slot.y + slot.h / 2, a: affinity(item.id, slot.id) })).filter(({ a }) => a >= RELATED);
    const pull = mates.reduce((sum, { a }) => sum + a, 0);
    const strongest = Math.max(0, ...mates.map(({ a }) => a));
    // Near its old spot (or the middle), and nearer still to the designs it
    // is related to, the closer the kin the harder the pull.
    const cost = (x, y) => distance2(x, y, w, h, target)
      + (pull ? 4 * strongest * mates.reduce((sum, mate) => sum + mate.a * distance2(x, y, w, h, mate), 0) / pull : 0);
    // Spots touching a placed slot on one side. They line up with an edge of a
    // slot nearby (or centered on the one it touches). Most are taken: only
    // the cost of a free one is counted. Equal costs go by place.
    let best = null;
    const consider = (x, y, near) => {
      if (!free(x, y, w, h, near) || !free(x, y, w, h)) return;
      const at = cost(x, y);
      if (!best || (at - best.cost || x - best.x || y - best.y) < 0) best = { cost: at, x, y };
    };
    for (const p of placed) {
      const near = placed.filter((q) => q.x < p.x + p.w + 2 * gap + w && p.x < q.x + q.w + 2 * gap + w &&
        q.y < p.y + p.h + 2 * gap + h && p.y < q.y + q.h + 2 * gap + h);
      const ys = new Set([snap(p.y + p.h / 2 - h / 2)]);
      const xs = new Set([snap(p.x + p.w / 2 - w / 2)]);
      for (const q of near) {
        for (const y of [q.y, q.y + q.h - h, q.y + q.h + gap, q.y - gap - h]) ys.add(y);
        for (const x of [q.x, q.x + q.w - w, q.x + q.w + gap, q.x - gap - w]) xs.add(x);
      }
      for (const y of ys) {
        if (y + h + gap < p.y || y > p.y + p.h + gap) continue;
        for (const x of [p.x + p.w + gap, p.x - gap - w]) consider(x, y, near);
      }
      for (const x of xs) {
        if (x + w + gap < p.x || x > p.x + p.w + gap) continue;
        for (const y of [p.y + p.h + gap, p.y - gap - h]) consider(x, y, near);
      }
    }
    placed.push({ id: item.id, x: best.x, y: best.y, w, h });
  }
  // Each design, nearest the middle first, slides toward the middle when it
  // can, so the gaps a design that shrank, moved, or went leaves behind close
  // up. A settled desk does not move: only a gap moves anything.
  // Tidying, a design far out moves into a hole much nearer the middle
  // first, and the desk then settles until nothing moves.
  settle(placed, gap);
  const byId = new Map(placed.map((slot) => [slot.id, slot]));
  const tiles = items.map(({ id, h }) => {
    const slot = byId.get(id);
    return { id, x: slot.x, y: slot.y, w: slot.w, h };
  });
  const x0 = Math.min(...placed.map((slot) => slot.x));
  const y0 = Math.min(...placed.map((slot) => slot.y));
  const x1 = Math.max(...placed.map((slot) => slot.x + slot.w));
  const y1 = Math.max(...placed.map((slot) => slot.y + slot.h));
  const slots = new Map(placed.map((slot) => [slot.id, { x: slot.x, y: slot.y, w: slot.w, h: slot.h }]));
  return { tiles, slots, bounds: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
}

/** Slide slots toward the middle of the desk (the origin, where packing
 *  starts), a grid cell at a time along each axis, when the way is free. */
function settle(placed, gap) {
  if (placed.length < 2) return;
  const middle = { x: 0, y: 0 };
  const free = (slot, x, y) => placed.every((p) => p === slot ||
    x >= p.x + p.w + gap || p.x >= x + slot.w + gap || y >= p.y + p.h + gap || p.y >= y + slot.h + gap);
  const away = (slot) => Math.hypot(slot.x + slot.w / 2 - middle.x, slot.y + slot.h / 2 - middle.y);
  for (let pass = 0; pass < 4; pass += 1) {
    let moved = false;
    for (const slot of [...placed].sort((a, b) => away(a) - away(b) || a.id.localeCompare(b.id))) {
      for (const axis of ['x', 'y']) {
        const size = axis === 'x' ? slot.w : slot.h;
        const toward = Math.sign(middle[axis] - (slot[axis] + size / 2));
        // Only when the step brings it nearer, never past the middle.
        while (toward && Math.abs(middle[axis] - (slot[axis] + toward * GRID + size / 2)) < Math.abs(middle[axis] - (slot[axis] + size / 2))
          && free(slot, axis === 'x' ? slot.x + toward * GRID : slot.x, axis === 'y' ? slot.y + toward * GRID : slot.y)) {
          slot[axis] += toward * GRID;
          moved = true;
        }
      }
    }
    if (!moved) break;
  }
}

/** Relatedness below this is no kinship at all. */
const RELATED = 0.3;

/**
 * Designs in packing order: neighborhoods (designs joined by relatedness of
 * at least RELATED), the largest neighborhood first; inside one, the largest
 * design first, then whichever is most related to those already placed.
 */
function neighborhoodOrder(items, affinity) {
  const bySize = [...items].sort((a, b) => b.w * b.h - a.w * a.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const parent = new Map(bySize.map((item) => [item.id, item.id]));
  const find = (id) => { while (parent.get(id) !== id) id = parent.get(id); return id; };
  for (let i = 0; i < bySize.length; i++) {
    for (let j = i + 1; j < bySize.length; j++) {
      if (affinity(bySize[i].id, bySize[j].id) >= RELATED) parent.set(find(bySize[j].id), find(bySize[i].id));
    }
  }
  const groups = new Map();
  for (const item of bySize) {
    const root = find(item.id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(item);
  }
  const area = (group) => group.reduce((sum, item) => sum + item.w * item.h, 0);
  const order = [];
  for (const group of [...groups.values()].sort((a, b) => area(b) - area(a))) {
    // `score`: how related each one left is to the nearest kin already placed.
    const rest = group.map((item) => ({ item, score: -1 }));
    let last = rest.shift().item;
    order.push(last);
    while (rest.length) {
      let best = 0;
      let bestScore = -1;
      rest.forEach((entry, index) => {
        entry.score = Math.max(entry.score, affinity(entry.item.id, last.id));
        if (entry.score > bestScore + 1e-9) { best = index; bestScore = entry.score; }
      });
      last = rest.splice(best, 1)[0].item;
      order.push(last);
    }
  }
  return order;
}

/** Longest side, in device pixels, of the three baked renderings. */
export const SMALL_PX = 256;
export const MEDIUM_PX = 640;
export const LARGE_PX = 1280;

/** The baked renderings, smallest first. */
export const IMAGE_LEVELS = ['small', 'medium', 'large'];

/**
 * How to draw a tile whose longest side covers `px` device pixels: the
 * small, medium or large rendering, and live vector drawing after even the
 * large one is blurred.
 */
export function tileDetail(px) {
  if (px <= SMALL_PX * 1.25) return 'small';
  if (px <= MEDIUM_PX * 1.25) return 'medium';
  if (px <= LARGE_PX * 1.25) return 'large';
  return 'vector';
}

export function rectsIntersect(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * How far each floating card moves so that no two cards overlap: `cards`
 * ({ id, x, y, w, h, fixed }) are the lifted cards in world units, `gap`
 * the space kept between them. Fixed cards (the picked designs) stay put;
 * the others, nearest first, each step out along the shorter way clear of
 * each card already placed, never doubling back on an axis; cards with a
 * lower `rank` (nearer the pick in the hierarchy) go before higher ones.
 * Returns id -> { dx, dy } for each card that floats.
 */
export function floatClear(cards, gap) {
  const center = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const placed = cards.filter((card) => card.fixed);
  const anchors = placed.map(center);
  const reach = (card) => Math.min(...anchors.map((a) => Math.hypot(center(card).x - a.x, center(card).y - a.y)));
  const floating = cards.filter((card) => !card.fixed).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || reach(a) - reach(b) || String(a.id).localeCompare(String(b.id)));
  const offsets = new Map();
  for (const card of floating) {
    let dx = 0;
    let dy = 0;
    for (let i = 0; i < 4 * cards.length; i++) {
      const r = { x: card.x + dx, y: card.y + dy, w: card.w, h: card.h };
      const hit = placed.find((o) => rectsIntersect({ x: r.x - gap, y: r.y - gap, w: r.w + 2 * gap, h: r.h + 2 * gap }, o));
      if (!hit) break;
      const c = center(r);
      const o = center(hit);
      // Each way out of the card hit, and the shortest that keeps going the way it went.
      const ways = [
        { dx: hit.x + hit.w + gap - r.x, dy: 0 }, { dx: hit.x - gap - (r.x + r.w), dy: 0 },
        { dx: 0, dy: hit.y + hit.h + gap - r.y }, { dx: 0, dy: hit.y - gap - (r.y + r.h) },
      ].filter((way) => way.dx * dx >= 0 && way.dy * dy >= 0);
      const away = ways.filter((way) => (way.dx || way.dy) * ((way.dx ? c.x - o.x : c.y - o.y) || 1) > 0);
      const way = (away.length ? away : ways).sort((a, b) => Math.abs(a.dx + a.dy) - Math.abs(b.dx + b.dy))[0];
      if (!way) break;
      dx += way.dx;
      dy += way.dy;
    }
    offsets.set(card.id, { dx, dy });
    placed.push({ x: card.x + dx, y: card.y + dy, w: card.w, h: card.h });
  }
  return offsets;
}

/** The tile under a world point, if any (a caption counts as its tile). */
export function tileAt(tiles, point, caption = ATLAS_CAPTION) {
  return tiles.find((tile) => point.x >= tile.x && point.x <= tile.x + tile.w &&
    point.y >= tile.y && point.y <= tile.y + tile.h + caption) || null;
}

/**
 * The next tile from `from` in an arrow direction ({ x, y } unit vector):
 * the nearest one ahead, favoring tiles straight in line over diagonal ones.
 */
export function neighborTile(tiles, from, direction) {
  const center = (tile) => ({ x: tile.x + tile.w / 2, y: tile.y + tile.h });
  const start = center(from);
  let best = null;
  let bestScore = Infinity;
  for (const tile of tiles) {
    if (tile === from) continue;
    const c = center(tile);
    const along = (c.x - start.x) * direction.x + (c.y - start.y) * direction.y;
    if (along <= 0) continue;
    const across = Math.abs((c.x - start.x) * direction.y - (c.y - start.y) * direction.x);
    const score = along + 2 * across;
    if (score < bestScore) {
      bestScore = score;
      best = tile;
    }
  }
  return best;
}

/** A view ({ x, y, w, h }) of aspect `paneW`:`paneH` that shows `rect` with a
 *  margin of `margin` of the pane on each side. */
export function viewFitting(rect, paneW, paneH, margin = 0.08) {
  const scale = Math.max(rect.w / (paneW * (1 - 2 * margin)), rect.h / (paneH * (1 - 2 * margin)), 1e-6);
  const w = paneW * scale;
  const h = paneH * scale;
  return { x: rect.x + rect.w / 2 - w / 2, y: rect.y + rect.h / 2 - h / 2, w, h };
}

/**
 * A view of the whole pane (`paneW` x `paneH` pixels) that shows `rect` with
 * a margin of `margin` inside `area` ({ top, bottom }: the pixels the top
 * bar and the hint bar take), so nothing fitted lies under them. Without an
 * area it is viewFitting's.
 */
export function viewFittingIn(rect, paneW, paneH, { top = 0, bottom = 0 } = {}, margin = 0.05) {
  const areaH = Math.max(1, paneH - top - bottom);
  const inner = viewFitting(rect, paneW, areaH, margin);
  const k = inner.w / paneW; // drawing units per pixel
  return { x: inner.x, y: inner.y - top * k, w: inner.w, h: paneH * k };
}

/**
 * Pack `items` as layoutAtlas does, holding the shape of the area it will be
 * shown in (`aspect`): relatedness pulls designs together and can leave the
 * desk taller or wider than its window. When the first packing misses the
 * shape by more than a little, a few nearby shapes are tried (the direction
 * of the miss first) and the one that will show largest when fitted is kept.
 * How many depends only on how many designs there are (a packing's cost
 * grows with their square), never on time: the same desk packs the same
 * way each time, so packing afresh with nothing changed changes nothing.
 */
export function extraShapeTries(count) {
  return count <= 80 ? 3 : count <= 160 ? 1 : 0;
}

export function layoutAtlasShaped(items, options = {}) {
  const aspect = options.aspect ?? 1.6;
  const first = layoutAtlas(items, options);
  const shape = (layout) => layout.bounds.w / Math.max(1, layout.bounds.h);
  if (items.length < 3 || Math.abs(Math.log(shape(first) / aspect)) < 0.08) return first;
  // How big the whole desk is when it fits the area: smaller shows larger.
  const span = (layout) => Math.max(layout.bounds.w / aspect, layout.bounds.h);
  const factors = (shape(first) > aspect ? [0.85, 0.7, 1.15] : [1.18, 1.4, 0.87]).slice(0, extraShapeTries(items.length));
  let best = first;
  for (const factor of factors) {
    const next = layoutAtlas(items, { ...options, aspect: aspect * factor });
    if (span(next) < span(best)) best = next;
  }
  return best;
}

/**
 * A rect on its way between the desk and the screen, in perspective:
 * the screen is depth 1, the desk lies behind it at depth 0, and something
 * `ratio` times larger at the screen than on the desk is that much nearer
 * the eye there. In between, `desk` and `screen` (screen rects) are blended
 * as a straight path in space projects: its size changes slowly when it
 * is far and quickly as it comes near. Depths a little past either end
 * carry on along the same path.
 */
export function throughDepth(desk, screen, depth, ratio) {
  const near = depth;
  const far = (1 - depth) * Math.max(ratio, 1e-3);
  const sum = near + far;
  const blend = (key) => (far * desk[key] + near * screen[key]) / sum;
  return { x: blend('x'), y: blend('y'), w: blend('w'), h: blend('h') };
}

/**
 * The view. It moves as little as it must to show `rect` whole with `margin`
 * (a share of the view) to spare, at the same zoom. A rect already in full
 * view leaves it as it is, so picking a design near the edge of a fitted
 * desk does not pan; one larger than the view is centered on that axis.
 */
export function viewShowing(view, rect, margin = 0.05) {
  const axis = (start, size, lo, len) => {
    const pad = size * margin;
    if (lo >= start && lo + len <= start + size) return start; // already whole in view
    if (len > size - 2 * pad) return lo + len / 2 - size / 2;
    if (lo < start + pad) return lo - pad;
    if (lo + len > start + size - pad) return lo + len - size + pad;
    return start;
  };
  const x = axis(view.x, view.w, rect.x, rect.w);
  const y = axis(view.y, view.h, rect.y, rect.h);
  return x === view.x && y === view.y ? view : { ...view, x, y };
}

// Where each design of a workspace sat on the desk, per workspace folder,
// kept in this browser (atlas.js).
export const DESK_KEY = 'mosfeteer.atlas.desk:';

/** A renamed design keeps its place on each remembered desk. */
export function carryDeskPlace(from, to, storage = globalThis.localStorage) {
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(DESK_KEY)) continue;
      const slots = JSON.parse(storage.getItem(key) || '{}');
      if (!slots[from]) continue;
      slots[to] = slots[from];
      delete slots[from];
      storage.setItem(key, JSON.stringify(slots));
    }
  } catch { /* the design is simply placed again */ }
}

// ----- the desk's passing effects (each a curve of elapsed time) ------------

const unit = (t) => Math.max(0, Math.min(1, t));

/** How out of focus the desk is (mipmap levels) with a design at `near`
 *  (0 on the desk, 1 at the glass). */
export const FOCUS_LEVELS = 2.5;
export function deskBlur(near) {
  const t = unit(near);
  return FOCUS_LEVELS * t * t * (3 - 2 * t);
}

export const BEAM_GROW_MS = 180;
export const BEAM_PULSE_MS = 620;
export const BEAM_STAGGER_MS = 90;

/** A beam `since` ms after it was asked for, `depth` down the hierarchy:
 *  how far it has grown, where its one pulse is (negative: none), and
 *  whether it is still moving. */
export function beamGrowth(since, depth = 1) {
  const t = since - (depth - 1) * BEAM_STAGGER_MS;
  const pulseT = (t - BEAM_GROW_MS * 0.4) / BEAM_PULSE_MS;
  return {
    reach: easeOut(unit(t / BEAM_GROW_MS)),
    pulse: pulseT >= 0 && pulseT < 1 ? pulseT * 1.3 - 0.15 : -1,
    moving: pulseT < 1,
  };
}

export const RIM_SWEEP_MS = 760;

/** The light going one time right round a picked card's rim, at a steady pace
 *  from the top back to the top, `since` ms after the pick: its angle and
 *  strength, or null after it has gone by. */
export function rimSweep(since) {
  const t = since / RIM_SWEEP_MS;
  if (t < 0 || t >= 1) return null;
  return { angle: -Math.PI / 2 + 2 * Math.PI * t, strength: Math.min(1, t / 0.1, (1 - t) / 0.1) };
}
