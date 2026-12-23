import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { issueFix } from '../src/core/tidy.js';
import { unroutedPins, unroutedText } from '../src/core/unrouted-pins.js';

const refs = (circuit) => unroutedPins(circuit).map((pin) => pin.ref);

/** P1.b turned to where the parts about it leave no room for a wire. */
function closedIn() {
  const circuit = new Circuit();
  for (const line of [
    'add inverter P0 --at 200 160', 'add resistor P1 --at 440 240', 'add inverter P2 --at 200 360', 'add capacitor P3 --at 400 320',
    'connect P0.y P1.a', 'connect P1.b P1.a',
  ]) assert.doesNotMatch(runCommand(circuit, line).text, /warning/, line);
  return { circuit, result: runCommand(circuit, 'rotate P1') };
}

test('a command that leaves a pin with no wire keeps the connection and says so', () => {
  const { circuit, result } = closedIn();
  assert.deepEqual(refs(circuit), ['P1.b']);
  assert.equal(circuit.netOfTerminal({ comp: 'P1', term: 'b' }), circuit.netOfTerminal({ comp: 'P0', term: 'y' }));
  assert.match(result.text, /warning: P1\.b is on net N1, but there is no room for its wire/);
  // Said when it happens, not after each later command.
  assert.doesNotMatch(runCommand(circuit, 'add resistor R9 --at 2000 0').text, /warning/);
  // A command that changes nothing has no warning.
  assert.doesNotMatch(runCommand(circuit, 'eval').text, /^warning/m);
});

test('Design Check has an error for the pin, and Reroute clears it when there is room', () => {
  const { circuit } = closedIn();
  const report = evaluate(circuit);
  const pin = circuit.components.get('P1').terminalWorld('b');
  assert.equal(report.ok, false);
  assert.deepEqual(report.unroutedPins, [`P1.b@(${pin.x},${pin.y})`]);
  const issue = report.issues.find((each) => each.kind === 'unrouted-pin');
  assert.equal(issue.severity, 'error');
  assert.deepEqual([issue.refs, issue.points, issue.netId], [['P1.b'], [{ x: pin.x, y: pin.y }], 'N1']);
  assert.match(runCommand(circuit, 'eval').text, /pins with no wire to their net: P1\.b/);
  // With no room, the repair changes nothing.
  assert.equal(issueFix(circuit, issue).label, 'Reroute');
  assert.equal(issueFix(circuit, issue).apply(circuit), false);
  runCommand(circuit, 'move P3 1200 1200');
  runCommand(circuit, 'move P2 1200 800');
  runCommand(circuit, 'fix');
  assert.deepEqual(refs(circuit), []);
  assert.ok(!evaluate(circuit).issues.some((each) => each.kind === 'unrouted-pin'));
});

test('pins that touch, crossing wires, and a net label are not mistaken for each other', () => {
  const circuit = new Circuit();
  runCommand(circuit, 'add resistor R1 --at 0 0');
  runCommand(circuit, 'add resistor R2 --at 160 0');
  assert.equal(circuit.netOfTerminal({ comp: 'R1', term: 'b' }), circuit.netOfTerminal({ comp: 'R2', term: 'a' }));
  assert.deepEqual(refs(circuit), [], 'pins that touch need no wire');
  // Two wires of one net that only cross are two pieces.
  const crossed = new Circuit();
  for (const [name, x, y, rotation] of [['A', -160, 0, 0], ['B', 160, 0, 0], ['C', 0, -160, 90], ['D', 0, 160, 90]]) crossed.addComponent('resistor', { refdes: name, x, y, rotation });
  const net = crossed.connect('A.b', 'B.a', 'C.b', 'D.a');
  assert.deepEqual(refs(crossed), []);
  net.route = null;
  net.junctions = [];
  net.branches = [[{ x: -80, y: 0 }, { x: 80, y: 0 }], [{ x: 0, y: -80 }, { x: 0, y: 80 }]];
  assert.equal(refs(crossed).length, 2);
  assert.match(unroutedText(unroutedPins(crossed)), /are on net/);
});

test('a layout that reaches fewer pins does not replace the drawing', () => {
  const circuit = new Circuit();
  for (const line of ['add nmos --at 200 440', 'connect M1.s M1.d', 'connect M1.d M1.g', 'add inverter --at 280 560']) runCommand(circuit, line);
  assert.doesNotMatch(runCommand(circuit, 'fix').text, /warning/);
  assert.deepEqual(refs(circuit), []);
});

test('a reopened drawing turns and mirrors a part as the open drawing does', () => {
  const lines = ['add inverter P0 --at 200 160', 'add resistor P1 --at 440 240', 'add inverter P2 --at 200 360', 'add capacitor P3 --at 400 320',
    'connect P0.y P1.a', 'connect P1.b P1.a'];
  for (const command of ['rotate P1', 'mirror P1 x', 'mirror P1 y', 'rotate P0']) {
    const open = new Circuit();
    for (const line of lines) runCommand(open, line);
    const reopened = Circuit.fromJSON(JSON.parse(JSON.stringify(open.toJSON())));
    const members = (circuit) => [...circuit.nets.values()].map((net) => net.terminals.map((t) => `${t.comp}.${t.term}`).sort());
    const before = members(reopened);
    runCommand(open, command);
    runCommand(reopened, command);
    assert.deepEqual(members(reopened), before, command);
    assert.deepEqual(refs(reopened), refs(open), command);
  }
});
