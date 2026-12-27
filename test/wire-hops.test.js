import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOP_RADIUS, hopPath, wireHops } from '../src/core/wire-hops.js';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { editorOverlay, svgString } from '../src/core/render.js';
import { DRAWING_EXPORT_OPTIONS } from '../src/core/selection-drawing.js';
import { INK_FLOATS, SEGMENT, WIRE, createTags, svgInk } from '../src/web/atlas-ink.js';

const line = (...values) => Array.from({ length: values.length / 2 }, (_, i) => ({ x: values[2 * i], y: values[2 * i + 1] }));
const at = (x, y) => `${x} ${y}`;

test('a horizontal wire hops over the wires of other nets that go through it, also where a path is cut at the crossing', () => {
  const across = [line(0, 0, 80, 0), line(80, 0, 400, 0)];
  const hops = wireHops([across, [line(80, -80, 80, 80)], [line(200, -80, 200, 0), line(200, 0, 200, 80)], [line(240, 40, 320, -40)]]);
  assert.deepEqual([...hops], [[0, [80, 200, 280]]]);
  // A wire of the same net, one that only touches, and two slanted wires do not make a hop.
  assert.equal(wireHops([[...across, line(80, -80, 80, 80)]]).size, 0);
  assert.equal(wireHops([across, [line(80, 0, 80, 80)], [line(400, -80, 400, 80)]]).size, 0);
  assert.equal(wireHops([[line(0, 0, 80, 80)], [line(0, 80, 80, 0)]]).size, 0);
});

test('a hop goes up from the wire, whichever way the wire is drawn, and only where it has room', () => {
  const hops = new Map([[0, [80]]]);
  const r = HOP_RADIUS;
  assert.equal(hopPath(line(0, 0, 80, 0, 160, 0), hops, at), `M 0 0 L ${80 - r} 0 A ${r} ${r} 0 0 1 ${80 + r} 0 L 160 0`);
  assert.equal(hopPath(line(160, 0, 0, 0), hops, at), `M 160 0 L ${80 + r} 0 A ${r} ${r} 0 0 0 ${80 - r} 0 L 0 0`);
  assert.equal(hopPath(line(76, 0, 160, 0), hops, at), 'M 76 0 L 160 0');
  assert.equal(hopPath(line(0, 40, 160, 40), hops, at), 'M 0 40 L 160 40');
});

/** Two nets that cross at (200, 0). */
function crossing() {
  const circuit = new Circuit();
  for (const command of ['add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'add resistor R3 --at 200 -200 --rot 90', 'add resistor R4 --at 200 200 --rot 90', 'connect R1.b R2.a', 'connect R3.b R4.a']) runCommand(circuit, command);
  return circuit;
}

test('a drawing has hops only when they are asked for, solid and dashed, and the light on a wire follows them', () => {
  const circuit = crossing();
  const arcs = (svg) => (svg.match(/ A 14 14 0 0 [01] /g) || []).length;
  assert.equal(arcs(svgString(circuit)), 0);
  assert.equal(arcs(svgString(circuit, { wireHops: true })), 1);
  const net = circuit.netOfTerminal('R1.b');
  assert.equal(arcs(editorOverlay(circuit, { nets: [net], wireHops: true })), 2, 'its light and its line');
  assert.equal(arcs(editorOverlay(circuit, { nets: [net] })), 0);
  net.style = { ...net.style, lineStyle: 'dashed' };
  assert.equal(arcs(svgString(circuit, { wireHops: true })), 1);
  assert.equal(arcs(runCommand(circuit, 'svg --hops').json.svg), 1);
});

test('the Atlas gives the pieces of a hop the net of their wire', () => {
  const circuit = crossing();
  const tags = createTags();
  const ink = svgInk(svgString(circuit, { ...DRAWING_EXPORT_OPTIONS, wireHops: true }), tags);
  const slanted = Array.from({ length: ink.count }, (_, i) => [...ink.data.subarray(i * INK_FLOATS, (i + 1) * INK_FLOATS)])
    .filter((s) => s[13] === WIRE && s[7] === SEGMENT && s[0] !== s[2] && s[1] !== s[3] && Math.abs(s[0] - 200) < 20 && s[1] <= 0 && s[1] > -20);
  assert.ok(slanted.length > 3);
  for (const s of slanted) assert.equal(tags.list[s[12]], `net:${circuit.netOfTerminal('R1.b').id}`);
});
