import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';

const draw = (...lines) => { const circuit = new Circuit(); for (const line of lines) runCommand(circuit, line); return circuit; };
const place = (circuit, ref) => { const { x, y } = circuit.getComponent(ref).terminalWorld('p'); return [x, y]; };

test('port puts an input one cell from a gate, with its name, on the side of the gate', () => {
  const circuit = draw('add nmos M1 --at 0 0', 'add nmos M2 --at 480 0 --mirrorX', 'port M1.g input V_{INP}', 'port M2.g input V_{INN}');
  assert.deepEqual(place(circuit, 'VINP'), [-160, 0]);
  assert.deepEqual(place(circuit, 'VINN'), [640, 0]);
  assert.equal(circuit.labelOf('VINP').text, 'V_{INP}');
  assert.equal(circuit.netOfTerminal('VINP.p'), circuit.netOfTerminal('M1.g'));
  assert.deepEqual(evaluate(circuit).issues.filter((issue) => !/unconnected/.test(issue.message)), []);
});

test('port joins the wire of a pin: the middle of a column, or in line with a wire', () => {
  const inverter = draw('add pmos M1 --at 0 0', 'add nmos M2 --at 0 320', 'connect M1.g M2.g', 'connect M1.d M2.d', 'port M1.g input V_{IN}', 'port M1.d output V_{OUT}');
  assert.deepEqual(place(inverter, 'VIN'), [-240, 160]);
  assert.deepEqual(place(inverter, 'VOUT'), [80, 160]);
  const follower = draw('add opamp A1 --at 0 40 --mirrorY', 'add capacitor C1 --at 0 -120', 'connect A1.o C1.b', 'port A1.o output V_{OUT}');
  assert.equal(place(follower, 'VOUT')[1], 40);
});

test('port gives a bias to two gates from above the middle of their wire', () => {
  const circuit = draw('add nmos M1 --at -240 0 --mirrorX', 'add nmos M2 --at 240 0', 'connect M1.g M2.g', 'port M1.g input V_{B}');
  assert.deepEqual(place(circuit, 'VB'), [0, -40]);
});

test('port keeps two outputs of a pair symmetrical with --side, and refuses a wrong side or type', () => {
  const circuit = draw('add pmos M1 --at -240 0 --mirrorX', 'add nmos M3 --at -240 320 --mirrorX', 'add pmos M2 --at 240 0', 'add nmos M4 --at 240 320',
    'connect M1.d M3.d', 'connect M2.d M4.d', 'port M1.d output V_{ON} --side left', 'port M2.d output V_{OP}');
  const [[xn, yn], [xp, yp]] = [place(circuit, 'VON'), place(circuit, 'VOP')];
  assert.deepEqual([xn, yn], [-xp, yp]);
  assert.throws(() => runCommand(circuit, 'port M1.s output A --side top'), /usage: port/);
  assert.throws(() => runCommand(circuit, 'port M1.s supply A'), /usage: port/);
});

test('a port that has no room changes nothing', () => {
  const circuit = draw('add nmos M1 --at -240 0 --mirrorX', 'add nmos M2 --at 240 0', 'connect M1.g M2.g');
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => runCommand(circuit, 'port M1.g input V_{B} --side left'), /no room for a port/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('a port on a pin goes past a wire in its way, and refuses when a part is there', () => {
  const past = draw('add nmos M1 --at 0 0', 'add resistor R1 --at -200 -200 --rot 90', 'add resistor R2 --at -200 200 --rot 90', 'connect R1.b R2.a', 'port M1.g input V_{IN}');
  assert.ok(place(past, 'VIN')[0] <= -240);
  assert.deepEqual(evaluate(past).issues.filter((issue) => !/unconnected/.test(issue.message)), []);
  const blocked = draw('add nmos M1 --at 0 0', 'add capacitor C1 --at -240 0');
  assert.throws(() => runCommand(blocked, 'port M1.g input V_{IN}'), /no room for a port at M1\.g\. Move C1 away from the pin/);
});

test('a second port of one name is a short wire with the name of the first', () => {
  const circuit = draw('add nmos M1 --at 0 0', 'add nmos M2 --at 480 0', 'port M1.g input V_{B}', 'port M2.g input V_{B}');
  assert.equal([...circuit.components.values()].filter((part) => part.type === 'input').length, 1);
  assert.equal(circuit.netOfTerminal('M2.g').name, circuit.netOfTerminal('M1.g').name);
});

test('a name with a TeX command shows as math, and a switch keeps its phase as its label', () => {
  const circuit = draw('add nmos M1 --at 0 0', 'port M1.g input \\overline{UP}', 'add switch_open S_{1} --at 0 400 --value $\\varphi_1$');
  const port = [...circuit.components.values()].find((part) => part.type === 'input');
  assert.equal(circuit.labelOf(port.refdes).text, '$\\overline{UP}$');
  assert.equal(circuit.labelOf(port.refdes).math, true);
  assert.equal(circuit.labelOf('S1').text, '$\\varphi_1$');
});

test('the name of a port keeps clear of a wire that crosses the wire of the gates', () => {
  const circuit = draw('add nmos M7 --at -240 640 --mirrorX', 'add nmos M8 --at 240 640', 'add nmos M9 --at -240 960 --mirrorX', 'add nmos M10 --at 240 960', 'connect M9.g M10.g',
    'connect M7.d --at 0 960 --via -240,480;0,480', 'connect M7.g M8.g', 'port M7.g input V_{B3}');
  const ink = circuit.labelOf('VB3').inkRect();
  for (const path of circuit.netOfTerminal('M7.d').paths()) {
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const apart = Math.max(a.x, b.x) <= ink.x || Math.min(a.x, b.x) >= ink.x + ink.w || Math.max(a.y, b.y) <= ink.y || Math.min(a.y, b.y) >= ink.y + ink.h;
      assert.ok(apart, `${a.x},${a.y} ${b.x},${b.y} over ${JSON.stringify(ink)}`);
    }
  }
});
