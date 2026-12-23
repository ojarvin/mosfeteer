import test from 'node:test';
import assert from 'node:assert/strict';
import { currentWay, inkLines } from '../src/web/power-on-path.js';

const line = (x1, y1, x2, y2) => ({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 } });
const part = (ref, type, ...pins) => ({ ref, type, pins: pins.map(([x, y]) => ({ x, y })) });

test('an ink path gives its lines, with a new start at each M', () => {
  assert.deepEqual(inkLines('M 0 0 L 40 0 L 40 -80 M 100 0 L 100 1.5e1'), [line(0, 0, 40, 0), line(40, 0, 40, -80), line(100, 0, 100, 15)]);
  assert.deepEqual(inkLines(''), []);
});

test('the current leaves the sources, divides where a wire ends on another, and goes through the parts', () => {
  // The supply feeds R1. Its far pin is on the middle of a wire from A to B.
  const way = currentWay(
    [line(0, 0, 0, 100), line(-200, 200, 300, 200)],
    [part('VDD', 'supply', [0, 0]), part('R1', 'resistor', [0, 100], [0, 200]), part('A', 'output', [-200, 200]), part('B', 'output', [300, 200])],
  );
  assert.deepEqual([...way.parts].map(([ref, { at }]) => [ref, at]), [['VDD', 0], ['R1', 100], ['A', 400], ['B', 500]]);
  assert.equal(way.end, 500);
  const left = way.runs.find((run) => run.b.x === -200);
  assert.deepEqual(left, { a: { x: 0, y: 200 }, b: { x: -200, y: 200 }, from: 200, to: 400 });
});

test('wires that only cross do not connect, and two currents meet on their wire', () => {
  const crossed = currentWay([line(0, 0, 200, 0), line(100, -100, 100, 100)], [part('U', 'input', [0, 0]), part('G', 'ground', [100, 100])]);
  assert.ok(crossed.runs.every((run) => run.a.y === 0 || run.from !== 100), 'no current turns at the crossing');
  const met = currentWay([line(0, 0, 200, 0)], [part('U', 'input', [0, 0]), part('V', 'input', [200, 0])]);
  assert.deepEqual(met.runs.map((run) => [run.a.x, run.b.x, run.from, run.to]), [[0, 100, 0, 100], [200, 100, 0, 100]]);
});

test('a drawing with no source starts at its left end, and each part gets its current', () => {
  const way = currentWay([line(0, 0, 100, 0), line(500, 0, 600, 0)], [part('R1', 'resistor', [100, 0], [200, 0]), part('R2', 'resistor', [600, 0], [700, 0])]);
  assert.equal(way.parts.size, 2);
  assert.ok([...way.parts.values()].every(({ at }) => Number.isFinite(at)));
  assert.equal(way.parts.get('R1').at, 100);
  assert.deepEqual(currentWay([], []), { runs: [], parts: new Map(), end: 0 });
});
