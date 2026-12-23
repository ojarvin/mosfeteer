/**
 * A busy indicator beside a window's title (the Plots window's, the analysis
 * window's, the run window's) when some work runs: a phasor that unrolls into
 * a wave. Its dots sit on a spiral that turns. Seen from its end the spiral
 * is a circle, the phasor. Seen from its side it is two waves in antiphase,
 * a differential signal. The view swings between the two. The dots move by
 * transform and opacity alone, so the browser keeps them going even when a
 * simulation holds the page's thread.
 */

import { element as el } from './dom.js';
import { reducedMotion } from './motion.js';

/** The dots of each of the two waves. */
const COLUMNS = 7;
/** The radius of the spiral, and the distance between two columns, in px.
 *  The box of the indicator (style.css `.busy-dots`) holds the two. */
const RADIUS = 5.5;
const PITCH = 4.6;
/** One loop, in ms: the turns of the spiral in it, and its keyframes. */
const LOOP_MS = 6400;
const TURNS = 4;
const SAMPLES = 128;
/** The angle from one column to the next, in the circle and in the waves. */
const CIRCLE_STEP = Math.PI / COLUMNS;
const WAVE_STEP = 0.9;
/** The point of the loop that shows with reduced motion: the waves. */
const STILL = 0.5;

const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const u = Math.min(1, Math.max(0, t)); return u * u * u * (u * (6 * u - 15) + 10); };
/** How far the spiral is unrolled at `t` (0 to 1) of the loop: 0 is the
 *  circle, 1 is the waves. It rests at each of the two. */
const unrolled = (t) => smooth((t - 0.14) / 0.2) - smooth((t - 0.74) / 0.2);

/** The place of dot `index` at `t` (0 to 1) of the loop, in px from the left
 *  and the middle of the box, with its scale and its opacity. */
export function busyDot(index, t) {
  const column = index % COLUMNS;
  const strand = Math.floor(index / COLUMNS);
  const open = unrolled(t);
  const angle = 2 * Math.PI * TURNS * t - column * mix(CIRCLE_STEP, WAVE_STEP, open) - strand * Math.PI;
  const x = RADIUS + mix(RADIUS * Math.cos(angle), column * PITCH, open);
  const y = RADIUS * Math.sin(angle);
  // In the waves, a near dot is large and a far dot is small. In the circle,
  // the dots get smaller from the head of a comet to its tail.
  const near = (1 + Math.cos(angle)) / 2;
  const head = 1 - index / (2 * COLUMNS - 1);
  const light = mix(head, near, open);
  return { x, y, scale: mix(0.35, 1.1, light), opacity: mix(0.25, 1, light) };
}

const style = ({ x, y, scale, opacity }) => ({
  transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${scale.toFixed(3)})`,
  opacity: opacity.toFixed(3),
});

let loops = null;
/** The keyframes of each dot, made at the first use. */
const dotLoops = () => (loops ||= Array.from({ length: 2 * COLUMNS }, (_, index) => (
  Array.from({ length: SAMPLES + 1 }, (_unused, k) => style(busyDot(index, k / SAMPLES))))));

/**
 * A new indicator, hidden until busy. `set(key, on)` marks one piece of
 * work (`'spectrum'`, `'swing'`) running or done; the dots show when any
 * is running, so overlapping work needs no counting. Returns `{ el, set,
 * busy() }`.
 */
export function busyIndicator({ label = 'Simulating' } = {}) {
  const dots = Array.from({ length: 2 * COLUMNS }, () => el('span'));
  const node = el('span', { class: 'busy-dots', role: 'status', 'aria-label': label, title: label, hidden: true }, dots);
  const running = new Set();
  let animations = [];
  const move = (on) => {
    for (const animation of animations) animation.cancel();
    animations = [];
    if (!on) return;
    dots.forEach((dot, index) => Object.assign(dot.style, style(busyDot(index, STILL))));
    if (reducedMotion()) return;
    animations = dots.map((dot, index) => dot.animate(dotLoops()[index], { duration: LOOP_MS, iterations: Infinity }));
  };
  return {
    el: node,
    set(key, on) {
      if (on) running.add(key);
      else running.delete(key);
      const show = running.size > 0;
      if (show !== node.hidden) return;
      node.hidden = !show;
      move(show);
    },
    busy: () => running.size > 0,
  };
}

/** Run `work` after the page has painted: what was just shown (the dots)
 *  is on screen before work that holds the thread starts. */
export function afterPaint(work) {
  requestAnimationFrame(() => setTimeout(work, 0));
}
