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

test('a wire stays two cells from the wire of a different net, and goes around a name', () => {
  const circuit = new Circuit();
  for (const line of ['add opamp A1 --at -360 0', 'add pmos M1 --at 0 0', 'add pmos M2 --at 480 0',
    'add resistor R1 --at 0 360 --rot 90', 'add resistor R2 --at 480 360 --rot 90',
    'connect M1.d R1.a A1.im', 'connect M2.d R2.a A1.ip']) runCommand(circuit, line, {});
  const segments = (ref) => circuit.netOfTerminal(ref).paths().flatMap((path) => path.slice(1).map((p, i) => [path[i], p]));
  const [inner, outer] = [segments({ comp: 'A1', term: 'im' }), segments({ comp: 'A1', term: 'ip' })];
  const bottom = (wire) => Math.max(...wire.filter(([a, b]) => a.y === b.y).map(([a]) => a.y));
  const left = (wire) => Math.min(...wire.flat().map((p) => p.x));
  assert.ok(bottom(outer) - bottom(inner) >= 80, 'the rows');
  assert.ok(left(inner) - left(outer) >= 80, 'the columns');

  const follower = new Circuit();
  runCommand(follower, 'add opamp A1 --at 0 0', {});
  runCommand(follower, 'connect A1.o A1.im', {});
  const name = follower.labelOf('A1').inkRect();
  for (const path of follower.netOfTerminal({ comp: 'A1', term: 'o' }).paths()) {
    path.slice(1).forEach((p, i) => assert.ok(!(Math.min(p.y, path[i].y) < name.y + name.h && Math.max(p.y, path[i].y) > name.y
      && Math.min(p.x, path[i].x) < name.x + name.w && Math.max(p.x, path[i].x) > name.x), 'not through the name'));
  }
});

test('a wire between parts goes to its port with no step', () => {
  const circuit = new Circuit();
  for (const line of ['add pmos M1 --at 0 320', 'add nmos M2 --at 0 640', 'add resistor R1 --at 320 640 --rot 90',
    'add capacitor C2 --at 640 640 --rot 90', 'add output VO --at 800 440', 'connect M1.d M2.d R1.a C2.a VO.p']) runCommand(circuit, line, {});
  const paths = circuit.netOfTerminal({ comp: 'VO', term: 'p' }).paths();
  const rows = new Set(paths.flatMap((path) => path.slice(1).filter((p, i) => p.y === path[i].y).map((p) => p.y)));
  assert.deepEqual([...rows], [440]);
});

test('a wire joins a loop at its corner, in one straight line', () => {
  const circuit = new Circuit();
  for (const line of ['add opamp A1 --at 880 -40 --mirrorY', 'add capacitor C1 --at 880 -400', 'add output VO --at 1200 -40',
    'connect A1.o A1.im C1.b VO.p']) runCommand(circuit, line, {});
  const net = circuit.netOfTerminal({ comp: 'VO', term: 'p' });
  assert.equal(net.junctions.length, 2);
  assert.equal(net.junctions[0].x, net.junctions[1].x);
});

test('the wire between two inverters joins at the middle of the drains and of the gates', () => {
  const circuit = new Circuit();
  for (const line of ['add pmos M1 --at 0 0', 'add nmos M2 --at 0 320', 'add pmos M3 --at 480 0', 'add nmos M4 --at 480 320',
    'connect M1.d M2.d M3.g M4.g']) runCommand(circuit, line, {});
  assert.deepEqual(circuit.netOfTerminal({ comp: 'M1', term: 'd' }).junctions.map(({ x, y }) => [x, y]).sort((a, b) => a[0] - b[0]), [[0, 160], [320, 160]]);
});

test('the wire from an inverter to one gate starts at the middle between the drains', () => {
  const circuit = new Circuit();
  for (const line of ['add pmos M1 --at 0 0', 'add nmos M2 --at 0 320', 'add nmos M3 --at 480 320', 'connect M1.d M2.d M3.g']) runCommand(circuit, line);
  const [joint] = circuit.netOfTerminal('M1.d').junctions;
  assert.deepEqual([joint.x, joint.y], [0, 160]);
});

test('a gate wire stays straight beside the name of a part, and when a second command completes the mirror', () => {
  const run = (lines) => { const circuit = new Circuit(); for (const line of lines) runCommand(circuit, line); return circuit; };
  const straight = (circuit, ref, from, to) => circuit.netOfTerminal(ref).paths().flat().filter((p) => p.x > from && p.x < to).every((p) => p.y === 0);
  const beside = run(['add pmos M8 --at -720 0 --mirrorX', 'add pmos M5 --at 0 0', 'add pmos M7 --at 720 0', 'add resistor R_{Z} --at 480 120', 'connect M8.g M5.g M7.g']);
  assert.ok(straight(beside, 'M5.g', -600, 600));
  const mirror = run(['add pmos M8 --at -720 0 --mirrorX', 'add pmos M5 --at 0 0', 'add current_source I1 --at -720 320', 'connect M8.d I1.a', 'connect M8.d M8.g M5.g']);
  assert.ok(straight(mirror, 'M5.g', -520, -120));
  assert.equal(mirror.netOfTerminal('I1.a'), mirror.netOfTerminal('M5.g'));
});
