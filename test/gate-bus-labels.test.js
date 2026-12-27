import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { steinerBranches } from '../src/core/router.js';

const drawn = (...lines) => {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
};
const mirror = ['add nmos M1 --at 0 0 --mirrorX', 'add nmos M2 --at 480 0', 'add nmos M3 --at 960 0', 'add nmos M4 --at 1440 0'];
const paths = (circuit, pin) => circuit.netOfTerminal(pin).paths();
const wire = (circuit, pin) => paths(circuit, pin).map((path) => path.map((p) => `${p.x},${p.y}`).join(' '));
const overlaps = (circuit) => evaluate(circuit).issues.filter((issue) => issue.kind !== 'unconnected-terminal');

test('three or more gates on a row get one straight wire, and each name it passes moves one cell', () => {
  const circuit = drawn(...mirror, 'connect M1.g M2.g M3.g M4.g');
  assert.ok(paths(circuit, 'M1.g').flat().every((p) => p.y === 0), wire(circuit, 'M1.g').join(' | '));
  assert.deepEqual(['M1', 'M2', 'M3', 'M4'].map((ref) => circuit.labelOf(ref).anchorWorld().y), [0, 40, 40, 0]);
  assert.deepEqual(overlaps(circuit), []);
});

test('the names stay where they are for two gates that face each other', () => {
  const circuit = drawn(...mirror, 'connect M1.g M2.g');
  assert.deepEqual(['M1', 'M2'].map((ref) => circuit.labelOf(ref).anchorWorld().y), [0, 0]);
});

test('a diode connection has the shape of a wire from the drain to the gate, whatever else is on the net', () => {
  const alone = wire(drawn(...mirror, 'connect M1.d M1.g'), 'M1.g')[0];
  assert.equal(alone, '0,-80 0,-120 160,-120 160,0 120,0');
  const circuit = drawn(...mirror, 'connect M1.d M1.g M2.g M3.g');
  assert.ok(wire(circuit, 'M1.g').includes(alone), wire(circuit, 'M1.g').join(' | '));
  // The diode device in the middle of the row uses its own gate.
  const middle = drawn(...mirror, 'connect M2.d M1.g M2.g M3.g');
  assert.ok(wire(middle, 'M1.g').includes('480,-80 480,-120 320,-120 320,0 360,0'), wire(middle, 'M1.g').join(' | '));
});

test('a refused gate wire leaves the names where they were', () => {
  const circuit = drawn(...mirror);
  assert.throws(() => runCommand(circuit, 'connect M1.g M2.g M3.g M3.g'));
  assert.deepEqual(['M1', 'M2', 'M3'].map((ref) => circuit.labelOf(ref).anchorWorld().y), [0, 0, 0]);
});

test('add --mirrorX and --mirrorY mirror a part from its default orientation', () => {
  const circuit = drawn('add output VA --at 0 0', 'add output VB --at 0 200 --mirrorX', 'add pmos M1 --at 400 0', 'add pmos M2 --at 800 0 --mirrorY');
  assert.equal(circuit.getComponent('VA').bboxWorld().x, 0);
  assert.equal(circuit.getComponent('VB').bboxWorld().x, -80);
  assert.equal(circuit.getComponent('M1').terminalWorld('s').y, -80);
  assert.equal(circuit.getComponent('M2').terminalWorld('s').y, 80);
});

test('a pin reference finds the part with or without the underscore of its name, and never guesses', () => {
  const circuit = drawn('add capacitor C_C --at 0 0', 'add resistor R1 --at 400 0', 'connect CC.b R1.a');
  assert.equal(circuit.netOfTerminal('C_C.b'), circuit.netOfTerminal('R1.a'));
  assert.throws(() => runCommand(drawn('add capacitor C_C1 --at 0 0', 'add capacitor CC_1 --at 400 0'), 'connect CC1.a CC1.b'), /unknown component/);
});

test('a wire of many pins runs on the row of a pin when that takes a bend away', () => {
  // The run between the columns is free on the rows 0 to 320; the last pin is on 200.
  const pins = [{ x: 0, y: 0 }, { x: 0, y: 320 }, { x: 320, y: 0 }, { x: 320, y: 320 }, { x: 520, y: 200 }];
  const points = steinerBranches(pins).flat();
  assert.ok(points.every((p) => [0, 320].includes(p.x) || p.y === 200), JSON.stringify(points));
});

test('a wire does not bend on the wire of a different net', () => {
  const circuit = drawn('add pmos M3 --at 0 0 --mirrorX', 'add pmos M4 --at 480 0', 'add nmos M1 --at 0 320 --mirrorX', 'add nmos M2 --at 480 320',
    'connect M4.d M2.d M4.g M3.g', 'connect M1.g M2.g M1.d M3.d');
  const [a, b] = [paths(circuit, 'M4.g'), paths(circuit, 'M1.g')];
  const on = (p, path) => path.some((q, i) => i && Math.min(q.x, path[i - 1].x) <= p.x && p.x <= Math.max(q.x, path[i - 1].x)
    && Math.min(q.y, path[i - 1].y) <= p.y && p.y <= Math.max(q.y, path[i - 1].y));
  assert.ok(!a.flat().some((p) => b.some((path) => on(p, path))) && !b.flat().some((p) => a.some((path) => on(p, path))));
});

test('a jog goes in the middle of its two legs, for two pins and for more', () => {
  const two = drawn('add input VA --at 0 0', 'add output VB --at 400 200', 'connect VA.p VB.p');
  assert.deepEqual(wire(two, 'VA.p'), ['0,0 200,0 200,200 400,200']);
  const more = drawn('add pmos M1 --at 0 320', 'add current_source I2 --at 0 640', 'add nmos M2 --at 480 640', 'connect M1.d I2.a M2.g');
  const jog = paths(more, 'M2.g').find((path) => path.length === 4);
  assert.deepEqual(jog.map((p) => p.x).sort((a, b) => a - b), [0, 200, 200, 360]);
});

test('a wire between two stacked pairs goes beside the name of a bias port, and not through it', () => {
  const circuit = drawn('add pmos M3 --at 360 0 --mirrorX', 'add pmos M4 --at 840 0', 'add pmos M5 --at 360 320 --mirrorX', 'add pmos M6 --at 840 320',
    'add input V_{B} --at 600 280 --rot 90', 'add nmos M2 --at -80 640 --mirrorX', 'connect M4.d M6.s M2.d');
  const name = circuit.labelOf('VB').inkRect();
  const through = paths(circuit, 'M2.d').some((path) => path.some((p, i) => i && p.y === path[i - 1].y && p.y >= name.y && p.y <= name.y + name.h
    && Math.min(p.x, path[i - 1].x) < name.x + name.w && Math.max(p.x, path[i - 1].x) > name.x));
  assert.equal(through, false, wire(circuit, 'M2.d').join(' | '));
});
