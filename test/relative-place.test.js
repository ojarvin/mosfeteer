import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand } from '../src/core/commands.js';
import { GRID } from '../src/core/grid.js';
import { Circuit } from '../src/core/model.js';
import { PLACE_GAP, TAP_DISTANCE } from '../src/core/relative-place.js';

const drawn = (...lines) => {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
};
const at = (circuit, ref) => {
  const { x, y } = circuit.getComponent(ref).transform;
  return { x, y };
};
const pin = (circuit, ref) => {
  const { comp, term } = circuit.resolveTerm(ref);
  return circuit.getComponent(comp).terminalWorld(term);
};
const wire = (circuit, ref) => circuit.netOfTerminal(circuit.resolveTerm(ref)).paths()[0];

test('add --right-of leaves an equal gap between the drawn edges, for small and large parts', () => {
  const circuit = drawn('add signal_sum S1 --at 0 0', 'add tf_z H1 --right-of S1', 'add gain A1 --right-of H1', 'add gain A2 --left-of S1');
  const box = (ref) => circuit.getComponent(ref).inkRectWorld();
  for (const [a, b] of [['A2', 'S1'], ['S1', 'H1'], ['H1', 'A1']]) {
    const gap = box(b).x - box(a).x - box(a).w;
    assert.ok(gap >= PLACE_GAP * GRID - GRID / 4 && gap < (PLACE_GAP + 1) * GRID, `${gap} between ${a} and ${b}`);
    assert.equal(at(circuit, b).y, 0);
  }
  const near = drawn('add gain A1 --at 0 0', 'add gain A2 --right-of A1 --gap 8');
  const far = drawn('add gain A1 --at 0 0', 'add gain A2 --right-of A1 --gap 4');
  assert.equal(at(near, 'A2').x - at(far, 'A2').x, 4 * GRID);
});

test('the pins that face each other are on one line, and --pin selects the pin', () => {
  const circuit = drawn('add nor2_gate U1 --at 0 0', 'add dff FF1 --right-of U1 --pin D', 'add dff FF2 --right-of FF1 --pin D', 'add nand2_gate U2 --right-of FF2 --pin b');
  assert.equal(pin(circuit, 'U1.y').y, pin(circuit, 'FF1.D').y);
  assert.equal(pin(circuit, 'FF1.Q').y, pin(circuit, 'FF2.D').y);
  assert.equal(pin(circuit, 'FF2.Q').y, pin(circuit, 'U2.b').y);
  const stack = drawn('add nmos M1 --at 0 0', 'add nmos M2 --above M1', 'add pmos M3 --above M2 --mirrorX');
  assert.equal(pin(stack, 'M1.d').x, pin(stack, 'M2.s').x);
  assert.equal(pin(stack, 'M2.d').x, pin(stack, 'M3.d').x);
  assert.ok(at(stack, 'M3').y < at(stack, 'M2').y);
});

test('--above with a pin uses the column of a branch, and --row and --column take a line of a part', () => {
  const circuit = drawn('add tf_z H1 --at 0 0', 'add gain C2 --right-of H1', 'add gain A1 --above H1.out --rot 270', 'add gain A2 --above C2 --row A1 --rot 270', 'add gain A3 --row A1 --column H1');
  assert.equal(at(circuit, 'A1').x, pin(circuit, 'H1.out').x + TAP_DISTANCE);
  assert.equal(at(circuit, 'A2').y, at(circuit, 'A1').y);
  assert.deepEqual(at(circuit, 'A3'), { x: 0, y: at(circuit, 'A1').y });
  const middle = drawn('add dff FF1 --at 0 0', 'add dff FF2 --at 0 640 --mirrorY', 'add and2_gate U1 --right-of FF1 --row FF1,FF2 --mirrorX');
  assert.equal(at(middle, 'U1').y, 320);
});

test('a text above a part is in the gap', () => {
  const plain = drawn('add tf_z Q1 --at 0 0', 'add gain A1 --above Q1');
  const named = drawn('add quantizer Q1 --at 0 0 --value 5', 'add gain A1 --above Q1');
  const top = [...named.labels.values()].filter((label) => label.owner === 'Q1').map((label) => label.inkRect().y);
  const box = named.getComponent('A1').inkRectWorld();
  assert.ok(Math.min(...top) - box.y - box.h >= PLACE_GAP * GRID - GRID / 4);
  assert.ok(at(plain, 'A1').y < 0);
});

test('a place that is not complete is refused, and nothing is added', () => {
  const circuit = drawn('add gain A1 --at 0 0');
  for (const [line, error] of [
    ['add gain A2 --right-of A9', /A9/],
    ['add gain A2 --right-of A1 --above A1', /only one/],
    ['add gain A2 --right-of A1 --at 0 0', /not both/],
    ['add gain A2 --row A1', /need each other/],
    ['add gain A2 --pin in', /--pin needs/],
    ['add gain A2 --right-of A1 --pin nope', /no pin nope.*in, out/],
    ['add gain A2 --right-of A1 --gap x', /cells/],
  ]) assert.throws(() => runCommand(circuit, line), error, line);
  assert.equal(circuit.components.size, 1);
});

test('connect finds the pins of blocks that make straight wires', () => {
  const circuit = drawn('add block B1 --at 0 0 --size 240 160', 'add block B2 --right-of B1 --size 320 400', 'add block B3 --below B1 --size 1040 80', 'connect B1 B2', 'connect B2 B1', 'connect B3 B2', 'add output OUT --right-of B2', 'connect B2 OUT.p');
  assert.equal(circuit.nets.size, 4);
  for (const net of circuit.nets.values()) assert.equal(net.paths()[0].length, 2, `${net.id} is straight`);
  assert.deepEqual(wire(circuit, 'B1.right').map(({ y }) => y), [0, 0]);
  // The second wire between the same blocks is beside the first one.
  assert.notEqual(circuit.netOfTerminal(circuit.resolveTerm('B1.right-40')), circuit.netOfTerminal(circuit.resolveTerm('B1.right')));
  const corner = drawn('add block B1 --at 0 0 --size 160 160', 'add block B2 --at 800 800 --size 160 160', 'connect B1 B2');
  assert.equal(corner.netOfTerminal(corner.resolveTerm('B1.right')), corner.netOfTerminal(corner.resolveTerm('B2.left')));
});
