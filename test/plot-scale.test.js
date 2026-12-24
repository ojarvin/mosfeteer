import test from 'node:test';
import assert from 'node:assert/strict';
import { axisTicks, fitRange, siTicks, logMinorGrid, thinSeries, pinchedRanges, tickText, valueAt, zoomAbout, zoomAxes } from '../src/core/plot-scale.js';

test('a dragged box zooms the axis it runs along', () => {
  assert.equal(zoomAxes(200, 4), 'x');
  assert.equal(zoomAxes(3, 150), 'y');
  assert.equal(zoomAxes(120, 80), 'both');
  assert.equal(zoomAxes(2, 3), null);
  // A drag along x that wanders a little is still along x.
  assert.equal(zoomAxes(-180, 12), 'x');
});

test('ticks that would need powers of ten take one SI prefix, the largest tick\'s; plain ones and log axes are left as they are', () => {
  const text = (ticks) => ticks.map((t) => t.text);
  assert.deepEqual(text(siTicks(axisTicks('linear', -3e-5, 2.5e-5, { target: 6 }), 'linear')), ['-30µ', '-20µ', '-10µ', '0', '10µ', '20µ']);
  assert.deepEqual(text(siTicks(axisTicks('linear', 0, 2e-3, { target: 4 }), 'linear')), ['0', '0.5m', '1m', '1.5m', '2m']);
  assert.deepEqual(text(siTicks(axisTicks('linear', 0, 2.5e5, { target: 5 }), 'linear')), ['0', '50k', '100k', '150k', '200k', '250k']);
  assert.deepEqual(text(siTicks(axisTicks('linear', 0, 1e-6, { target: 5 }), 'linear')), ['0', '0.2µ', '0.4µ', '0.6µ', '0.8µ', '1µ']);
  assert.deepEqual(text(siTicks(axisTicks('linear', 0, 3e9, { target: 3 }), 'linear')), ['0', '1G', '2G', '3G']);
  // Plain numbers, a log axis, and numbers past the prefixes stay.
  assert.deepEqual(text(siTicks(axisTicks('linear', 0, 2000, { target: 4 }), 'linear')), ['0', '500', '1000', '1500', '2000']);
  assert.deepEqual(text(siTicks(axisTicks('log', -6, -2), 'log')), ['10^{-6}', '10^{-5}', '10^{-4}', '10^{-3}', '10^{-2}']);
  assert.ok(text(siTicks(axisTicks('linear', 0, 3e-21, { target: 3 }), 'linear')).some((t) => t.includes('10^')));
});

test('log axes tick decades, then 1-2-5, then plain numbers', () => {
  assert.deepEqual(axisTicks('log', -4, -0.3).map((t) => t.text), ['10^{-4}', '10^{-3}', '10^{-2}', '10^{-1}']);
  // 1 and 10 as powers of ten too, as the decades beside them.
  assert.deepEqual(axisTicks('log', -1, 3).map((t) => t.text), ['10^{-1}', '10^{0}', '10^{1}', '10^{2}', '10^{3}']);
  const near = axisTicks('log', -2, -0.5);
  assert.deepEqual(near.map((t) => t.text), ['0.01', '0.02', '0.05', '0.1', '0.2']);
  assert.deepEqual(near.filter((t) => t.major).map((t) => t.text), ['0.01', '0.1']);
  const zoomed = axisTicks('log', Math.log10(0.24), Math.log10(0.26));
  assert.ok(zoomed.length >= 3 && zoomed.every((t) => /^0\.2[4-6]\d*$/.test(t.text)), zoomed.map((t) => t.text).join());
  // Large and small numbers keep the figures that tell the ticks apart.
  assert.deepEqual(axisTicks('log', Math.log10(0.995e6), Math.log10(1.005e6), { target: 5 }).map((t) => t.text), ['9.96·10^{5}', '9.98·10^{5}', '10^{6}', '1.002·10^{6}', '1.004·10^{6}']);
  assert.equal(new Set(axisTicks('log', Math.log10(1.23e-4), Math.log10(1.235e-4)).map((t) => t.text)).size, axisTicks('log', Math.log10(1.23e-4), Math.log10(1.235e-4)).length);
  assert.ok(axisTicks('log', -12, 12).length <= 13, 'many decades are thinned');
});

test('linear axes tick 1-2-5 steps, or the step asked for', () => {
  assert.deepEqual(axisTicks('linear', -0.1, 1.05).map((t) => t.text), ['0', '0.2', '0.4', '0.6', '0.8', '1']);
  assert.deepEqual(axisTicks('linear', -100, 20, { step: 20 }).map((t) => t.text), ['-100', '-80', '-60', '-40', '-20', '0', '20']);
  assert.equal(tickText(3e-9), '3·10^{-9}');
  assert.equal(tickText(1e6), '10^{6}');
});

test('fitted ranges round out, and a flat series still gets one', () => {
  assert.deepEqual(fitRange([-37, 4], { step: 20 }), [-40, 20]);
  assert.deepEqual(fitRange([5, 5]), [4, 6]);
  assert.deepEqual(fitRange([]), [-1, 1]);
});

test('zooming keeps the point under the pointer', () => {
  const view = zoomAbout({ x: [0, 10], y: [-1, 1] }, { x: 2, y: 0 }, 0.5, 'x');
  assert.deepEqual(view, { x: [1, 6], y: [-1, 1] });
});

test('series are read between points and thinned without losing peaks', () => {
  const points = [[0, 0], [1, 10], [2, 0]];
  assert.equal(valueAt(points, 0.5), 5);
  assert.equal(valueAt(points, 0.5, { stairs: true }), 0);
  assert.equal(valueAt(points, 3), null);
  const long = Array.from({ length: 100000 }, (_, i) => [i, i === 54321 ? 99 : Math.sin(i / 50)]);
  const thin = thinSeries(long, 0, 99999, 200);
  assert.ok(thin.length < 2000, String(thin.length));
  assert.ok(thin.some((p) => p[1] === 99), 'the spike survives');
  assert.ok(thin.every((p, i) => !i || p[0] >= thin[i - 1][0]), 'in order');
});

test('a log axis has faint lines at 2 to 9 of each decade, not where it is ticked, nor zoomed in or crowded', () => {
  const lines = logMinorGrid(0, 2, { ticks: [0, 1, 2] });
  assert.equal(lines.length, 16);
  assert.ok(Math.abs(lines[0] - Math.log10(2)) < 1e-12);
  assert.ok(Math.abs(lines.at(-1) - (1 + Math.log10(9))) < 1e-12);
  // 2 and 5 ticked (a 1-2-5 axis) are not lined again.
  assert.equal(logMinorGrid(0, 1, { ticks: [0, Math.log10(2), Math.log10(5), 1] }).length, 6);
  assert.deepEqual(logMinorGrid(0, 0.5), [], 'zoomed in under a decade');
  assert.deepEqual(logMinorGrid(0, 10, { length: 300, minDecade: 40 }), [], 'decades too narrow');
});

test('a pinch keeps the point between the fingers, on its axes alone', () => {
  const view = { x: [0, 10], y: [0, 100] };
  const pane = { x: 50, y: 20, w: 500, h: 200 };
  const at = (v, p) => ({ x: v.x[0] + ((p.x - pane.x) / pane.w) * (v.x[1] - v.x[0]), y: v.y[1] - ((p.y - pane.y) / pane.h) * (v.y[1] - v.y[0]) });
  const from = { x: 150, y: 70 };
  const to = { x: 250, y: 120 };
  const both = pinchedRanges(view, { pane, from, to, factor: 0.5 });
  assert.equal(both.x[1] - both.x[0], 5);
  assert.equal(both.y[1] - both.y[0], 50);
  assert.deepEqual(at(both, to), at(view, from));
  const along = pinchedRanges(view, { pane, from, to, factor: 0.5, axes: 'x' });
  assert.deepEqual(along.y, view.y);
  assert.equal(at(along, to).x, at(view, from).x);
  assert.deepEqual(pinchedRanges(view, { pane, from, to: from, factor: 1 }), view);
});
