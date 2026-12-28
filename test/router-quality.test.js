// The look and the consistency of automatic wires, on real parts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { crossNetOverlaps, unitEdges } from '../src/core/wiring.js';

const drawn = (...lines) => { const circuit = new Circuit(); for (const line of lines) runCommand(circuit, line, {}); return circuit; };
const pathsOf = (circuit, pin) => circuit.netOfTerminal(pin).paths();
const text = (paths) => paths.map((path) => path.map((p) => `${p.x},${p.y}`).join(' ')).join(' | ');

/** A repeatable random number source. */
function random(seed) {
  let s = seed;
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
}

/** Parts in free places of a 5 x 5 table, and their pins in random order. */
function scene(seed, types, count) {
  const next = random(seed * 7919);
  for (let i = 0; i < 5; i++) next();
  const circuit = new Circuit();
  const taken = [];
  while (taken.length < count) {
    const [x, y] = [Math.floor(next() * 5), Math.floor(next() * 5)];
    if (taken.some(([u, v]) => Math.abs(u - x) <= 1 && Math.abs(v - y) <= 1 && (next() < 0.9 || (u === x && v === y)))) continue;
    taken.push([x, y]);
    const mirrorX = next() < 0.5;
    circuit.addComponent(types[Math.floor(next() * types.length)], { refdes: `U${taken.length}`, x: x * 200, y: y * 200, mirrorX });
  }
  circuit.labels.clear();
  const pins = [...circuit.components.values()].flatMap((part) => part.terminalDefs.map((t) => `${part.refdes}.${t.name}`));
  for (let i = pins.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [pins[i], pins[j]] = [pins[j], pins[i]]; }
  return { circuit, pins };
}
const KINDS = [['nmos', 'pmos', 'resistor'], ['inverter', 'nand2_gate', 'nor2_gate'], ['block', 'signal_sum']];
const eachScene = (count, run) => { for (const types of KINDS) for (let seed = 1; seed <= 12; seed++) run(() => scene(seed, types, count), `${types[0]} ${seed}`, seed, types); };

test('a wire that a click draws has its jog in the middle, not near one pin', () => {
  const circuit = drawn('add input A --at 0 0', 'add output B --at 1600 400');
  circuit.wireTo('A.p', circuit.getComponent('B').terminalWorld('p'));
  assert.equal(text(pathsOf(circuit, 'A.p')), '0,0 800,0 800,400 1600,400');
});

test('a click on two pins draws the same wire as the command, from each end', () => {
  eachScene(3, (make, name) => {
    const [command, click, back] = [make(), make(), make()];
    const [a, b] = command.pins;
    if (a.split('.')[0] === b.split('.')[0]) return;
    runCommand(command.circuit, `connect ${a} ${b}`, {});
    click.circuit.wireTo(a, click.circuit.getComponent(b.split('.')[0]).terminalWorld(b.split('.')[1]));
    back.circuit.wireTo(b, back.circuit.getComponent(a.split('.')[0]).terminalWorld(a.split('.')[1]));
    const [one, two, three] = [command, click, back].map(({ circuit }) => [...unitEdges(pathsOf(circuit, a))].sort());
    assert.deepEqual(two, one, `${name}: ${a} ${b}`);
    assert.deepEqual(three, one, `${name}: ${b} ${a}`);
  });
});

test('each end of an automatic wire is at a pin or at a branch', () => {
  eachScene(4, (make, name) => {
    const { circuit, pins } = make();
    const net = pins.slice(0, 4);
    runCommand(circuit, `connect ${net.join(' ')}`, {});
    const arms = new Map();
    for (const edge of unitEdges(pathsOf(circuit, net[0]))) for (const p of edge.split('|')) arms.set(p, (arms.get(p) ?? 0) + 1);
    const at = new Set(net.map((pin) => { const p = circuit.getComponent(pin.split('.')[0]).terminalWorld(pin.split('.')[1]); return `${p.x},${p.y}`; }));
    for (const [p, count] of arms) assert.ok(count > 1 || at.has(p), `${name}: loose end at ${p}`);
  });
});

test('a part can move in a full drawing, and only a pin with no way out gets no wire', () => {
  let refused = 0;
  let stuck = 0;
  eachScene(5, (make, name, seed) => {
    const { circuit, pins } = make();
    for (let i = 0; i + 3 <= pins.length && i < 9; i += 3) {
      try { runCommand(circuit, `connect ${pins.slice(i, i + 3).join(' ')}`, {}); } catch { refused++; }
    }
    const { x, y } = circuit.getComponent('U1').transform;
    try { runCommand(circuit, `move U1 ${x + (seed % 2 ? 80 : -40)} ${y - 80}`, {}); } catch { stuck++; }
  });
  // In one scene, two gates overlap, and the pin of one is in the body of the other.
  assert.ok(refused <= 1, `${refused} refused`);
  assert.equal(stuck, 0);
});

test('a net that a move puts on the wire of a different net is drawn again', () => {
  const circuit = drawn('add resistor R1 --at 0 0', 'add resistor R2 --at 800 0', 'add resistor R3 --at 0 200', 'add resistor R4 --at 800 200',
    'connect R1.b R2.a', 'connect R3.b R4.a');
  const upper = circuit.netOfTerminal('R1.b');
  const lower = circuit.netOfTerminal('R3.b');
  // The two wires lie on the same cells, as after a move that keeps their shape.
  lower.branches = [[{ x: 80, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 200 }, { x: 720, y: 200 }]];
  lower.route = lower.branches[0];
  circuit.invalidateRoutingCache();
  const covered = () => crossNetOverlaps([upper, lower].map((net) => ({ id: net.id, paths: net.paths() }))).length;
  assert.ok(covered());
  const before = text(upper.paths());
  circuit.separateMovedNets([lower.id]);
  assert.equal(covered(), 0);
  assert.equal(text(upper.paths()), before);
});

test('a gate gets its wire from the front, not through its own transistor', () => {
  const circuit = drawn('add current_source I1 --at -720 320', 'add nmos M8 --at -720 640', 'add nmos M5 --at 0 640', 'add nmos M7 --at 720 320',
    'connect I1.b M8.d M8.g M5.g M7.g');
  const gate = circuit.getComponent('M7').terminalWorld('g');
  assert.ok(pathsOf(circuit, 'M7.g').flat().every((p) => p.x <= gate.x), text(pathsOf(circuit, 'M7.g')));
});

test('the two X of a latch have one size, whichever is wired first', () => {
  const nmos = [['M1.d', 'M2.g'], ['M2.d', 'M1.g']];
  const pmos = [['M3.d', 'M4.g'], ['M4.d', 'M3.g']];
  const drains = [['M1.d', 'M3.d'], ['M2.d', 'M4.d']];
  const orders = { 'nmos, pmos, drains': [nmos, pmos, drains], 'pmos, nmos, drains': [pmos, nmos, drains], 'nmos, drains, pmos': [nmos, drains, pmos],
    'pmos, drains, nmos': [pmos, drains, nmos], 'drains, nmos, pmos': [drains, nmos, pmos], 'drains, pmos, nmos': [drains, pmos, nmos] };
  for (const [name, order] of Object.entries(orders)) {
    const circuit = drawn('add pmos M3 --at -200 0 --mirrorX', 'add pmos M4 --at 200 0', 'add nmos M1 --at -200 320 --mirrorX', 'add nmos M2 --at 200 320');
    for (const [from, to] of order.flat()) circuit.wireTo(from, circuit.getComponent(to.split('.')[0]).terminalWorld(to.split('.')[1]));
    const slopes = [...circuit.nets.values()].flatMap((net) => net.paths()).flatMap((path) => path.slice(1).map((p, i) => [path[i], p])).filter(([a, b]) => a.x !== b.x && a.y !== b.y);
    assert.equal(slopes.length, 4, name);
    assert.equal(new Set(slopes.map(([a, b]) => Math.abs(a.y - b.y))).size, 1, name);
    // Each X starts on the row of its gates.
    assert.deepEqual([...new Set(slopes.flat().map((p) => p.y))].filter((y) => y <= 0 || y >= 320).sort((a, b) => a - b), [0, 320], name);
  }
});

test('the X of one pair clears the drains by one cell, with or without a pair that faces it', () => {
  const wires = (circuit, pairs) => { for (const [from, to] of pairs) circuit.wireTo(from, circuit.getComponent(to.split('.')[0]).terminalWorld(to.split('.')[1])); };
  const rows = (circuit, pin) => [...new Set(pathsOf(circuit, pin).flat().map((p) => p.y))].sort((a, b) => a - b);
  const circuit = drawn('add nmos M1 --at -200 320 --mirrorX', 'add nmos M2 --at 200 320');
  wires(circuit, [['M1.d', 'M2.g'], ['M2.d', 'M1.g']]);
  assert.deepEqual(rows(circuit, 'M1.d'), [200, 240, 320]);
  // The second pair comes later, and gets the same size.
  for (const line of ['add pmos M3 --at -200 0 --mirrorX', 'add pmos M4 --at 200 0']) runCommand(circuit, line, {});
  wires(circuit, [['M3.d', 'M4.g'], ['M4.d', 'M3.g']]);
  assert.deepEqual(rows(circuit, 'M3.d'), [0, 80, 120]);
});
