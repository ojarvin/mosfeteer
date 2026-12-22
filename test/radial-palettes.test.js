import test from 'node:test';
import assert from 'node:assert/strict';
import { symbolTypeNames } from '../src/core/components/index.js';
import { drawingDomain } from '../src/core/components/categories.js';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { pinRun } from '../src/core/pin-run.js';
import { radialCenter, radialPages, radialPick, radialSector } from '../src/web/gestures.js';
import { BLOCKS, MORE, PALETTES, TILE_LABELS, WIRE_END } from '../src/web/radial-palettes.js';

const typesOf = (sectors) => sectors.flatMap((sector) => (sector === MORE ? [] : typeof sector === 'string' ? [sector] : sector.types));
const drawing = (...lines) => { const circuit = new Circuit(); for (const line of lines) runCommand(circuit, line); return circuit; };

test('the palettes reach each symbol, have eight sectors, and have More in the same place', () => {
  const reached = new Set([...Object.values(PALETTES).flatMap(({ sectors }) => typesOf(sectors)), ...BLOCKS.types]);
  assert.deepEqual(symbolTypeNames.filter((type) => type !== 'solder' && !reached.has(type)), []);
  for (const types of [reached, typesOf(Object.values(WIRE_END).flat()), Object.keys(TILE_LABELS)]) {
    assert.deepEqual([...types].filter((type) => !symbolTypeNames.includes(type)), [], 'only known types');
  }
  for (const [name, { sectors }] of Object.entries(PALETTES)) {
    assert.equal(sectors.length, 8, name);
    assert.equal(sectors.indexOf(MORE), 5, name);
  }
  for (const [name, sectors] of Object.entries(WIRE_END)) assert.equal(sectors.length, 5, name);
});

test('a drawing is of the kind that most of its parts are; ports and rails do not count', () => {
  assert.equal(drawingDomain(new Circuit()), 'circuit');
  assert.equal(drawingDomain(drawing('add input A --at 0 0', 'add ground G --at 200 0', 'add quantizer Q1 --at 400 0')), 'flow');
  assert.equal(drawingDomain(drawing('add nand2_gate X1 --at 0 0', 'add dff X2 --at 400 0', 'add resistor R1 --at 800 0')), 'logic');
  assert.equal(drawingDomain(drawing('add nmos M1 --at 0 0', 'add inverter X1 --at 400 0')), 'circuit', 'a tie is a circuit');
});

test('a ring near the edge of the page moves only as far as it must', () => {
  const size = { w: 400, h: 800 };
  assert.deepEqual(radialCenter({ x: 200, y: 400 }, 130, size), { x: 200, y: 400 });
  assert.deepEqual(radialCenter({ x: 390, y: 5 }, 130, size), { x: 262, y: 138 });
  assert.deepEqual(radialCenter({ x: 10, y: 400 }, 220, size), { x: 200, y: 400 }, 'too large: the middle');
});

test('a pointer picks the tile that it is on, else the direction from the press', () => {
  const ring = { center: { x: 200, y: 200 }, press: { x: 200, y: 200 }, radius: 100, count: 8, tile: 64, deadZone: 22 };
  assert.equal(radialPick({ x: 210, y: 205 }, ring), -1);
  assert.equal(radialPick({ x: 200, y: 160 }, ring), 0);
  assert.equal(radialPick({ x: 500, y: 200 }, ring), 2, 'far out too');
  const moved = { ...ring, press: { x: 280, y: 200 } };
  assert.equal(radialPick({ x: 280, y: 195 }, moved), -1, 'the press picks nothing, also under a tile');
  assert.equal(radialPick({ x: 280, y: 60 }, moved), 0, 'a flick up is up');
  assert.equal(radialPick({ x: 200, y: 300 }, moved), 4, 'the tile under the pointer');
  assert.equal(radialPick({ x: 205, y: 205 }, moved), -1, 'the center cancels');
  assert.equal(radialPick({ x: 300, y: 200 }, { ...ring, turn: 90 }), 0, 'a turned ring starts at its turn');
  assert.equal(radialSector(0, 50, 4, 18, 90), 1);
});

test('a long list of items goes on in more rings, with nothing left out', () => {
  const pages = (items) => radialPages(items, 10, (rest) => ({ rest: pages(rest) }));
  const items = Array.from({ length: 23 }, (_, i) => i);
  const flat = (list) => list.flatMap((item) => (item.rest ? flat(item.rest) : [item]));
  assert.equal(pages(items).length, 10);
  assert.deepEqual(flat(pages(items)), items);
  assert.equal(pages(items.slice(0, 10)).at(-1), 9, 'ten fit');
});

test('the wire at a pin runs to the next pin or junction, and deleting it disconnects the pin', () => {
  const circuit = drawing('add resistor R1 --at 0 0', 'add resistor R2 --at 400 200', 'connect R1.b R2.a');
  const ref = { comp: 'R1', term: 'b' };
  const net = circuit.netOfTerminal(ref);
  const run = pinRun(circuit, ref);
  assert.equal(run.length, net.paths()[0].length - 1, 'all of a wire between two pins');
  circuit.deleteWireSegments(net.id, run);
  assert.notEqual(circuit.netOfTerminal(ref)?.id, circuit.netOfTerminal({ comp: 'R2', term: 'a' })?.id || 'none');
  assert.equal(pinRun(circuit, { comp: 'R1', term: 'a' }), null, 'a pin with no wire');
});

test('at a junction the run of a pin stops, and the other pins stay connected', () => {
  const circuit = drawing('add resistor R1 --at 0 0', 'add resistor R2 --at 800 0', 'add resistor R3 --at 400 400 --rot 90', 'connect R1.b R2.a', 'connect R3.a R1.b');
  const ref = { comp: 'R3', term: 'a' };
  const net = circuit.netOfTerminal(ref);
  assert.equal(net.terminals.length, 3);
  const run = pinRun(circuit, ref);
  assert.ok(run?.length);
  circuit.deleteWireSegments(net.id, run);
  const id = (comp, term) => circuit.netOfTerminal({ comp, term })?.id;
  assert.ok(id('R1', 'b') && id('R1', 'b') === id('R2', 'a'));
  assert.notEqual(id('R3', 'a'), id('R1', 'b'));
});
