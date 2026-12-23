/**
 * Where the current of the power-on animation (power-on.js) goes, and when
 * it arrives. The wires' ink is cut where a wire or a pin ends on it, and
 * the current then takes the shortest way through this graph and through the
 * parts. It starts at the supplies, the inputs, and the sources. Wires that
 * only cross do not connect, because no line ends at the crossing.
 */

import { MinHeap } from '../core/router.js';

/** The parts that the current starts at. */
const SOURCES = new Set(['supply', 'input', 'inputoutput', 'voltage_source', 'current_source', 'oscillator', 'dither', 'tone', 'constant']);
/** The longest way through a part, however far apart its pins are. */
const THROUGH_PART = 160;
/** How far a wire's end can be from a pin and still touch it. */
const TOUCH = 1;

const keyOf = (p) => `${Math.round(p.x / TOUCH)},${Math.round(p.y / TOUCH)}`;

/** The straight lines of an ink path: `[{ a, b }]`. A curve counts as the
 *  line between its ends. */
export function inkLines(d) {
  const lines = [];
  let at = null;
  let start = null;
  for (const [, command, rest] of String(d || '').matchAll(/([MLCQAZ])([^MLCQAZ]*)/g)) {
    if (command === 'Z') {
      if (at && start) lines.push({ a: at, b: start });
      at = start;
      continue;
    }
    const numbers = (rest.match(/-?[\d.]+(?:e-?\d+)?/g) || []).map(Number);
    const step = { M: 2, L: 2, Q: 4, C: 6, A: 7 }[command];
    for (let i = step - 1; i < numbers.length; i += step) {
      const p = { x: numbers[i - 1], y: numbers[i] };
      if (command === 'M' && i === 1) start = p;
      else if (at && (at.x !== p.x || at.y !== p.y)) lines.push({ a: at, b: p });
      at = p;
    }
  }
  return lines;
}

/** Each line cut at the points that are on it, `points` and the lines' own
 *  ends. */
function cutLines(lines, points) {
  const rows = new Map();
  const columns = new Map();
  const put = (map, key, value) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(value);
  };
  for (const p of [...points, ...lines.flatMap(({ a, b }) => [a, b])]) {
    put(rows, Math.round(p.y), p.x);
    put(columns, Math.round(p.x), p.y);
  }
  return lines.flatMap(({ a, b }) => {
    const level = Math.abs(a.y - b.y) < TOUCH;
    if (!level && Math.abs(a.x - b.x) >= TOUCH) return [{ a, b }];
    const [from, to] = level ? [a.x, b.x] : [a.y, b.y];
    const on = [...((level ? rows.get(Math.round(a.y)) : columns.get(Math.round(a.x))) || [])]
      .filter((v) => v > Math.min(from, to) + TOUCH && v < Math.max(from, to) - TOUCH)
      .sort((u, v) => (from < to ? u - v : v - u));
    const stops = [a, ...on.map((v) => (level ? { x: v, y: a.y } : { x: a.x, y: v })), b];
    return stops.slice(1).map((p, i) => ({ a: stops[i], b: p }));
  });
}

/**
 * The way of the current through `lines` (inkLines) and `parts`, each
 * `{ ref, type, pins: [{ x, y }] }`. Returns `{ runs, parts, end }`: `runs`
 * are `{ a, b, from, to }`, a line that the current crosses from `a` to `b`
 * between these two distances; `parts` maps a name to `{ at, x, y }`, the
 * distance and the pin of its arrival; `end` is the longest distance. A
 * piece of the drawing that no source reaches starts by itself, at its left
 * end: the more to the right it is, the later.
 */
export function currentWay(lines, parts) {
  const pieces = cutLines(lines, parts.flatMap((part) => part.pins));
  const nodes = new Map();
  const nodeOf = (p) => {
    const key = keyOf(p);
    if (!nodes.has(key)) nodes.set(key, { x: p.x, y: p.y, at: Infinity, links: [] });
    return nodes.get(key);
  };
  const link = (a, b, length) => { a.links.push([b, length]); b.links.push([a, length]); };
  const wires = pieces.map(({ a, b }) => {
    const wire = { a: nodeOf(a), b: nodeOf(b), length: Math.hypot(b.x - a.x, b.y - a.y) };
    link(wire.a, wire.b, wire.length);
    return wire;
  });
  const pinned = parts.map((part) => ({ ...part, pins: part.pins.map(nodeOf) }));
  for (const { pins } of pinned) {
    for (const pin of pins.slice(1)) link(pins[0], pin, Math.min(THROUGH_PART, Math.hypot(pin.x - pins[0].x, pin.y - pins[0].y)));
  }
  const flow = (starts) => {
    const heap = new MinHeap();
    for (const [node, at] of starts) if (at < node.at) { node.at = at; heap.push(at, node); }
    while (heap.size) {
      const [f, node] = heap.pop();
      if (f > node.at) continue;
      for (const [next, length] of node.links) {
        if (f + length >= next.at) continue;
        next.at = f + length;
        heap.push(next.at, next);
      }
    }
  };
  flow(pinned.filter((part) => SOURCES.has(part.type)).flatMap((part) => part.pins.map((pin) => [pin, 0])));
  const all = [...nodes.values()].sort((p, q) => p.x - q.x || p.y - q.y);
  const reached = all.reduce((most, node) => (node.at < Infinity ? Math.max(most, node.at) : most), 0);
  const left = all[0]?.x ?? 0;
  const width = (all.at(-1)?.x ?? 0) - left;
  // The flow of a piece reaches all of it, so each piece starts one time.
  for (const node of all) if (node.at === Infinity) flow([[node, width ? ((node.x - left) / width) * (reached / 2) : 0]]);

  const runs = [];
  for (const { a, b, length } of wires) {
    // From each end, up to where the two currents meet.
    const met = Math.max(0, Math.min(length, (length + b.at - a.at) / 2));
    const middle = length ? { x: a.x + ((b.x - a.x) * met) / length, y: a.y + ((b.y - a.y) * met) / length } : a;
    if (met > 0) runs.push({ a: { x: a.x, y: a.y }, b: middle, from: a.at, to: a.at + met });
    if (met < length) runs.push({ a: { x: b.x, y: b.y }, b: middle, from: b.at, to: b.at + length - met });
  }
  const arrivals = new Map(pinned.filter((part) => part.pins.length).map((part) => {
    const first = part.pins.reduce((best, pin) => (pin.at < best.at ? pin : best));
    return [part.ref, { at: first.at, x: first.x, y: first.y }];
  }));
  const end = runs.reduce((most, run) => Math.max(most, run.to), all.reduce((most, node) => Math.max(most, node.at), 0));
  return { runs, parts: arrivals, end };
}
