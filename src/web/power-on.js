/**
 * A design shown in the editor switches on. It is there dark at first, as
 * with its power off, and then the current comes: it leaves the supplies and
 * the inputs, follows the wires at one speed, divides at each junction, and
 * goes through the parts (power-on-path.js). Behind it the wires glow and
 * cool to their ink. Each part lights up from the pin where the current
 * arrives.
 *
 * A design never goes dark in the editor after it showed lit. From the
 * Atlas, it goes dark on its flight up (atlas.js drawFlight, DARK), and the
 * Atlas calls powerOn as it gives way to the editor. Where the view zooms
 * through a lit picture of the design (a linked design), or the design is on
 * screen already, the current runs over the lit drawing.
 *
 * All of it is on one canvas over the drawing: a veil of the paper that the
 * current cuts away, and the glow over it. The drawing itself does not
 * change, so it is complete at each moment that the canvas goes: at the
 * end, or at the first press, key, or wheel. Reduced motion skips it.
 */

import { canvasEl } from './elements.js';
import { atlasOpen } from './atlas.js';
import { editor } from './editor-state.js';
import { openingLink } from './hierarchy.js';
import { onDocumentShown } from './main.js';
import { reducedMotion } from './motion.js';
import { easeInOut, easeOut } from './easing.js';
import { currentWay, inkLines } from './power-on-path.js';

/** How long the design stays dark before the current comes. From the Atlas,
 *  it is dark before it gets here, and there is no wait. */
const HOLD_MS = 80;
/** How long the current runs: longer for a longer way, within limits. */
const RUN_MIN_MS = 1000;
const RUN_MAX_MS = 1900;
const RUN_MS_PER_UNIT = 0.35;
/** How long a wire and a part glow after the current reaches them, and how
 *  long a part takes to light up. */
const COOL_MS = 520;
const LIGHT_MS = 300;
/** The ring that leaves a part or a junction as the current arrives. */
const RING_MS = 460;
/** How much of the ink is gone in a design with its power off. */
export const DARK = 0.88;
/** The glow is drawn in this many steps of heat. */
const HEATS = 8;
/** The most pieces that the wires are cut into for the glow. */
const MAX_PIECES = 5000;

let show = null;
/** The file of the design that switched on last. */
let shownPath = null;

function stop({ fade = false } = {}) {
  if (!show) return;
  cancelAnimationFrame(show.frame);
  const { layer } = show;
  if (layer && fade) {
    layer.style.transition = 'opacity 120ms ease-out';
    layer.style.opacity = '0';
    setTimeout(() => layer.remove(), 120);
  } else layer?.remove();
  show.unlisten?.();
  show = null;
}

/** An SVG shape as a canvas path in the drawing's units, or null. */
function shapePath(el, toDrawing) {
  const n = (name) => Number(el.getAttribute(name)) || 0;
  let path = null;
  if (el.tagName === 'path') path = new Path2D(el.getAttribute('d'));
  else if (el.tagName === 'polygon' || el.tagName === 'polyline') path = new Path2D(`M ${el.getAttribute('points')}${el.tagName === 'polygon' ? ' Z' : ''}`);
  else if (el.tagName === 'line') path = new Path2D(`M ${n('x1')} ${n('y1')} L ${n('x2')} ${n('y2')}`);
  else if (el.tagName === 'rect') {
    path = new Path2D();
    path.rect(n('x'), n('y'), n('width'), n('height'));
  } else if (el.tagName === 'circle' || el.tagName === 'ellipse') {
    path = new Path2D();
    path.ellipse(n('cx'), n('cy'), n('r') || n('rx'), n('r') || n('ry'), 0, 0, 2 * Math.PI);
  }
  const own = path && el.getScreenCTM();
  if (!own) return null;
  const placed = new Path2D();
  placed.addPath(path, toDrawing.multiply(own));
  return placed;
}

/** The boxes that light up with a part (its body and its labels), and those
 *  that light up with a net (its labels). */
function litBoxes(circuit) {
  const parts = new Map([...circuit.components.values()].map((part) => [part.refdes, [part.bboxWorld()]]));
  const nets = new Map();
  for (const label of circuit.labels.values()) {
    let box = null;
    try { box = label.bbox(); } catch { /* A label without a box lights up with the rest. */ }
    if (!box) continue;
    if (parts.has(label.owner)) parts.get(label.owner).push(box);
    else if (label.netId) nets.set(label.netId, [...(nets.get(label.netId) || []), box]);
  }
  return { parts, nets };
}

/** What the animation plays, from the drawing on screen, or null. */
function score(pace) {
  const svg = editor.canvasSvgEl;
  const { circuit } = editor;
  const inks = [...svg.querySelectorAll('path.wire-ink')];
  const lines = inks.flatMap((ink) => inkLines(ink.getAttribute('d')));
  if (!lines.length) return null;
  const parts = [...circuit.components.values()].map((part) => ({ ref: part.refdes, type: part.type, pins: part.worldTerminals().map(({ x, y }) => ({ x, y })) }));
  const way = currentWay(lines, parts);
  if (!(way.end > 0)) return null;
  const runMs = pace * Math.min(RUN_MAX_MS, Math.max(RUN_MIN_MS, way.end * RUN_MS_PER_UNIT));
  const when = (distance) => (distance / way.end) * runMs;

  // The runs in short pieces, each with one heat at a time.
  const total = way.runs.reduce((sum, run) => sum + run.to - run.from, 0);
  const size = Math.max(way.end / 90, total / MAX_PIECES);
  const pieces = way.runs.flatMap(({ a, b, from, to }) => {
    const count = Math.max(1, Math.ceil((to - from) / size));
    const at = (i) => ({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count });
    return Array.from({ length: count }, (_, i) => ({ a: at(i), b: at(i + 1), from: when(from + ((to - from) * i) / count), to: when(from + ((to - from) * (i + 1)) / count) }));
  }).sort((p, q) => p.from - q.from);

  const boxes = litBoxes(circuit);
  const toDrawing = svg.getScreenCTM().inverse();
  const shapes = new Map();
  for (const group of svg.querySelectorAll('g.sym[data-ref]')) {
    const list = shapes.get(group.dataset.ref) || [];
    for (const el of group.querySelectorAll('path, polygon, polyline, line, rect, circle, ellipse')) {
      const path = shapePath(el, toDrawing);
      if (path) list.push({ path, filled: el.getAttribute('fill') === 'currentColor' });
    }
    shapes.set(group.dataset.ref, list);
  }
  const lights = [...way.parts].map(([ref, arrival]) => {
    const type = circuit.components.get(ref).type;
    return { at: when(arrival.at), x: arrival.x, y: arrival.y, junction: type === 'solder', port: type === 'output', boxes: boxes.parts.get(ref) || [], shapes: shapes.get(ref) || [] };
  });
  for (const [id, list] of boxes.nets) {
    const net = circuit.nets.get(id);
    const at = Math.min(...(net?.terminals || []).map(({ comp }) => way.parts.get(comp)?.at ?? Infinity));
    if (at < Infinity) for (const box of list) lights.push({ at: when(at), x: box.x, y: box.y + box.h / 2, boxes: [box], shapes: [] });
  }
  for (const light of lights) {
    // The farthest corner of its boxes: how far its light has to reach.
    light.reach = Math.max(0, ...light.boxes.flatMap((box) => [box.x, box.x + box.w].flatMap((x) => [box.y, box.y + box.h].map((y) => Math.hypot(x - light.x, y - light.y)))));
  }
  const ink = Math.max(...inks.map((el) => parseFloat(el.getAttribute('stroke-width')) || 6));
  return { pieces, lights, ink, runMs };
}

/** One frame, `now` ms after the design shows. */
function paint(now) {
  const { layer, ctx, play, colors, lit, hold } = show;
  const ratio = window.devicePixelRatio || 1;
  const pane = canvasEl.getBoundingClientRect();
  const frame = editor.canvasSvgEl.getScreenCTM();
  const width = Math.round(pane.width * ratio);
  const height = Math.round(pane.height * ratio);
  if (layer.width !== width || layer.height !== height) Object.assign(layer, { width, height });
  const scale = frame.a * ratio;
  const px = 1 / scale;
  const time = now - hold;
  const { runMs, pieces, lights } = play;
  const ink = Math.max(play.ink, 1.5 * px);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, width, height);
  // The veil thins as the current gets to the far end, so that what no
  // wire reaches (a note, a table) comes back with it.
  ctx.globalAlpha = lit ? 0 : DARK * (1 - easeInOut((time - runMs * 0.55) / (runMs * 0.45 + LIGHT_MS)));
  ctx.fillStyle = colors.paper;
  ctx.fillRect(0, 0, width, height);
  if (time < 0) return;
  ctx.setTransform(scale, 0, 0, scale, (frame.e - pane.left) * ratio, (frame.f - pane.top) * ratio);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // The wires that the current has crossed, and the glowing ones by heat.
  const live = new Path2D();
  const hot = Array.from({ length: HEATS }, () => new Path2D());
  const heads = [];
  for (const piece of pieces) {
    if (piece.from > time) break;
    const part = piece.to > time ? (time - piece.from) / (piece.to - piece.from) : 1;
    const x = piece.a.x + (piece.b.x - piece.a.x) * part;
    const y = piece.a.y + (piece.b.y - piece.a.y) * part;
    if (part < 1) heads.push({ x, y });
    const heat = 1 - (time - piece.from) / COOL_MS;
    for (const path of heat > 0 ? [live, hot[Math.min(HEATS - 1, Math.floor(heat * HEATS))]] : [live]) {
      path.moveTo(piece.a.x, piece.a.y);
      path.lineTo(x, y);
    }
  }

  // Cut out of the veil: these wires, and the parts from their first pin on.
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = 1;
  ctx.lineWidth = ink + 6 * px;
  ctx.stroke(live);
  for (const light of lights) {
    const t = (time - light.at) / LIGHT_MS;
    if (t <= 0) continue;
    ctx.save();
    if (t < 1) {
      ctx.beginPath();
      ctx.arc(light.x, light.y, light.reach * easeOut(t), 0, 2 * Math.PI);
      ctx.clip();
    }
    for (const box of light.boxes) ctx.fillRect(box.x - ink, box.y - ink, box.w + 2 * ink, box.h + 2 * ink);
    ctx.restore();
  }

  // The glow: a wide soft stroke, and the hot line in it.
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = colors.accent;
  ctx.fillStyle = colors.accent;
  // Each step is all that is at least so hot, laid over the step before:
  // the glow grows to the head of the current with no seam in it.
  const glow = new Path2D();
  for (let i = HEATS - 1; i >= 0; i--) {
    glow.addPath(hot[i]);
    for (const [wide, alpha] of [[ink + 24 * px, 0.022], [ink + 13 * px, 0.05], [ink + 2 * px, 0.36]]) {
      ctx.lineWidth = wide;
      ctx.globalAlpha = alpha;
      ctx.stroke(glow);
    }
  }
  for (const light of lights) {
    const age = time - light.at;
    if (age <= 0) continue;
    const heat = 1 - age / (COOL_MS + LIGHT_MS);
    if (heat > 0 && !light.junction) {
      for (const { path, filled } of light.shapes) {
        ctx.globalAlpha = 0.22 * heat;
        ctx.lineWidth = ink + 16 * px;
        ctx.stroke(path);
        ctx.globalAlpha = heat;
        ctx.lineWidth = ink;
        if (filled) ctx.fill(path);
        else ctx.stroke(path);
      }
    }
    if ((light.junction || light.port) && age < RING_MS) {
      const t = age / RING_MS;
      ctx.globalAlpha = 0.8 * (1 - t);
      ctx.lineWidth = 2.5 * px * (1 - t) + px;
      ctx.beginPath();
      ctx.arc(light.x, light.y, ink + (light.port ? 46 : 26) * px * easeOut(t), 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  // The heads of the current: a bright point in a halo.
  for (const [radius, alpha, color] of [[13, 0.16, colors.accent], [8, 0.35, colors.accent], [4.5, 1, colors.accent], [2.2, 1, colors.paper]]) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (const { x, y } of heads) {
      ctx.moveTo(x + radius * px, y);
      ctx.arc(x, y, radius * px, 0, 2 * Math.PI);
    }
    ctx.fill();
  }
}

function begin() {
  const play = editor.canvasSvgEl ? score(show.pace) : null;
  if (!play) {
    stop();
    return;
  }
  const { currentDocumentPath: path } = editor;
  if (path && path === shownPath) show.lit ||= !show.asked;
  shownPath = path;
  const layer = document.createElement('canvas');
  layer.className = 'power-on';
  layer.setAttribute('aria-hidden', 'true');
  canvasEl.appendChild(layer);
  const style = getComputedStyle(canvasEl);
  const color = (name) => style.getPropertyValue(name).trim();
  Object.assign(show, { layer, play, ctx: layer.getContext('2d'), colors: { accent: color('--accent'), paper: color('--paper') } });
  const life = show.hold + play.runMs + LIGHT_MS + COOL_MS;
  const started = performance.now();
  const step = () => {
    if (show?.layer !== layer) return;
    const now = performance.now() - started;
    if (now >= life || !editor.canvasSvgEl) {
      stop();
      return;
    }
    paint(now);
    show.frame = requestAnimationFrame(step);
  };
  step();
}

/** Switch on the design now shown, dark from its first frame, or `lit`: the
 *  current runs over the lit drawing. `pace` is a factor on its time. */
export function powerOn({ lit = false, pace = 1, asked = true } = {}) {
  stop();
  if (reducedMotion()) return;
  // Before the browser paints the design for the first time.
  show = { layer: null, lit, pace, asked, hold: asked ? 0 : HOLD_MS, frame: requestAnimationFrame(begin) };
  // A decoration, never in the way: any press, key, or wheel ends it.
  const end = () => stop({ fade: true });
  const events = ['pointerdown', 'keydown', 'wheel'];
  for (const type of events) window.addEventListener(type, end, { capture: true, passive: true });
  show.unlisten = () => { for (const type of events) window.removeEventListener(type, end, { capture: true }); };
}

export function installPowerOn() {
  // Behind the Atlas, a design waits for the Atlas to give way.
  onDocumentShown(() => { if (!atlasOpen()) powerOn({ lit: openingLink(), asked: false }); });
}
