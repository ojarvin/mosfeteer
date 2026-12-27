import test from 'node:test';
import assert from 'node:assert/strict';
import { runCommand } from '../src/core/commands.js';
import { connectionHints, drawingHints, listedConnections } from '../src/core/drawing-quality.js';
import { Circuit } from '../src/core/model.js';
import { readCircuitAnswer, trialCircuitAnswer, circuitFingerprint } from '../src/core/circuit-prompt.js';
import { builtInDrawings } from '../src/core/arrange-builtins.js';

const drawn = (...lines) => {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
};
const allHints = (...lines) => drawingHints(drawn(...lines)).map(({ message }) => message);
/** The hints without those on the size of the drawing: these tests put parts far apart. */
const hints = (...lines) => allHints(...lines).filter((hint) => !/the band is/.test(hint));

test('a wire through a text gets a hint, and a wire beside it does not', () => {
  const parts = ['add nmos M1 --at 0 0', 'add resistor R1 --at -400 -400', 'add resistor R2 --at 400 -400'];
  const label = drawn(...parts).labelOf('M1').inkRect();
  const x = Math.round((label.x + label.w / 2) / 40) * 40;
  const wire = (at) => `connect R1.b --at ${at} 400 --via ${at},-400`;
  assert.match(hints(...parts, wire(x))[0], /goes through the text "M_\{1\}"/);
  assert.deepEqual(hints(...parts, wire(x + 200)), []);
});

test('two parts that are almost in line get a hint, but not where a straight wire joins them', () => {
  assert.match(hints('add nmos M1 --at 0 0', 'add nmos M2 --at 480 40')[0], /M1 and M2 are almost on one row: y is 0 and 40/);
  assert.match(hints('add resistor R1 --at 0 0', 'add resistor R2 --at 80 400')[0], /almost on one column/);
  assert.deepEqual(hints('add nmos M1 --at 0 0', 'add nmos M2 --at 480 0', 'add nmos M3 --at 480 320'), []);
  assert.deepEqual(hints('add nand2_gate U1 --at 0 0', 'add nand2_gate U2 --right-of U1 --pin a', 'connect U1.y U2.a'), []);
});

test('two devices with one gate net must face each other, but an op-amp can drive them from the left', () => {
  const pair = (mirror) => ['add nmos M1 --at 0 0' + mirror, 'add nmos M2 --at 480 0', 'connect M1.g M2.g'];
  assert.match(hints(...pair(''))[0], /gates do not face each other.*M1, with --mirrorX/);
  assert.deepEqual(hints(...pair(' --mirrorX')), []);
  assert.deepEqual(hints('add opamp A1 --at -480 0', ...pair('').slice(0, 2), 'connect A1.o M1.g M2.g'), []);
});

test('a step of one cell in a wire names the part to move', () => {
  assert.match(hints('add resistor R1 --at 0 0', 'add resistor R2 --at 480 40', 'connect R1.b R2.a').join('\n'), /small step.*Move R/);
  assert.deepEqual(hints('add resistor R1 --at 0 0', 'add resistor R2 --at 480 0', 'connect R1.b R2.a'), []);
});

test('two nets that cross more than one time get a hint, but not the two crossings of a latch', () => {
  const latch = ['add pmos M3 --at -240 0 --mirrorX', 'add pmos M4 --at 240 0', 'add nmos M1 --at -240 320 --mirrorX', 'add nmos M2 --at 240 320', 'connect M1.d M3.d M2.g M4.g', 'connect M2.d M4.d M1.g M3.g'];
  assert.deepEqual(hints(...latch), []);
  const twice = ['add resistor R1 --at 0 0', 'add resistor R2 --at 800 0', 'connect R1.b R2.a', 'add resistor R3 --at 0 -400', 'add resistor R4 --at 800 -400', 'connect R3.b --at 720 -400 --via 200,-400;200,200;400,200;400,-400'];
  assert.match(hints(...twice)[0], /cross 2 times/);
});

test('the built-in drawings get no hint', () => {
  for (const { name, circuit } of builtInDrawings()) assert.deepEqual(drawingHints(circuit).map(({ message }) => message), [], name);
});

test('the list of connections is compared with the drawing', () => {
  const listed = listedConnections(['# M1: g=V_{INP} d=X s=GND', '# M2: g=X, d=X, s=GND', '# rows: 0 loads | 320 input', '# I_{B}: a=VDD b=X']);
  assert.equal(listed.length, 8);
  assert.deepEqual(listed[0], { ref: 'M1', pin: 'g', net: 'V_INP' });
  const parts = ['add nmos M1 --at 0 0', 'add nmos M2 --at 480 0', 'add current_source I_{B} --at 480 -320', 'rail M1.s ground', 'rail M2.s ground', 'rail IB.a supply'];
  assert.deepEqual(connectionHints(drawn(...parts, 'connect M1.d M2.d M2.g IB.b'), listed), []);
  const open = connectionHints(drawn(...parts, 'connect M2.d M2.g IB.b'), listed);
  assert.equal(open.length, 1);
  assert.match(open[0].message, /M1\.d and M2\.g are on the net X\. The drawing does not connect them/);
  const short = connectionHints(drawn(...parts, 'connect M1.g M1.d M2.d M2.g IB.b'), listed);
  assert.match(short[0].message, /The drawing connects M1\.g and M1\.d.*V_INP and X/);
});

test('a trial gives the hints that the answer adds, and not the ones that the drawing had', () => {
  const circuit = drawn('add nmos M1 --at 0 0', 'add nmos M2 --at 480 40');
  const answer = (line) => readCircuitAnswer(`\`\`\`\`\n%%% COMMANDS ${circuitFingerprint(circuit)}\n${line}\n%%% END\n\`\`\`\``);
  const about = (line) => trialCircuitAnswer(circuit, answer(line)).problems.filter((problem) => /almost/.test(problem));
  assert.deepEqual(about('add resistor R1 --at 0 800'), []);
  assert.equal(about('add nmos M3 --at 960 80').length, 1);
});

test('two nets that bend at one point get a hint', () => {
  const parts = ['add resistor R1 --at 0 0', 'add resistor R2 --at 800 800', 'connect R1.b --at 400 -400 --via 400,0'];
  assert.match(hints(...parts, 'connect R2.a --at 600 0 --via 400,800;400,0')[0], /R1\.b and R2\.a touch at \(400,0\), so they look connected/);
  assert.ok(!hints(...parts, 'connect R2.a --at 600 400 --via 400,800;400,400').some((hint) => /look connected/.test(hint)));
});

test('a bar over a name does not make its text wider', () => {
  const width = (name) => [...drawn('add nmos M1 --at 0 0', `port M1.g input ${name}`).labels.values()].find(({ text }) => text === name).inkRect().w;
  assert.equal(width('$\\overline{UP}$'), width('$UP$'));
});

test('two input wires of an op-amp that cross get the hint to turn the op-amp over, and not to swap the nets', () => {
  const drawing = (flip) => [`add opamp A1 --at -720 0${flip}`, 'add pmos MP1 --at -240 0', 'add pmos MP2 --at 240 0', 'add resistor R1 --at 240 320', 'add pnp Q1 --at -240 640', 'add pnp Q2 --at 240 640', 'connect A1.o MP1.g MP2.g', 'connect MP1.d Q1.e A1.ip', 'connect MP2.d R1.a A1.im', 'connect R1.b Q2.e'];
  const crossing = (flip) => hints(...drawing(flip)).filter((hint) => /cross/.test(hint));
  assert.match(crossing('')[0], /Turn A1 over.*--mirrorY.*Keep each net on its pin/);
  assert.deepEqual(crossing(' --mirrorY'), []);
});

test('a band with only wires in it gets the hint to move the parts together, and a normal distance does not', () => {
  const stack = (y) => allHints('add resistor R1 --at 0 0 --rot 90', `add resistor R2 --at 0 ${y} --rot 90`, 'connect R1.b R2.a');
  assert.deepEqual(stack(240), []);
  assert.deepEqual(stack(320), []);
  assert.match(stack(400)[0], /Between y 80 and y 320 .*6 cells high\. Move all that is below it up by 160 units/);
  // A part beside the wire fills the band.
  assert.deepEqual(allHints('add resistor R1 --at 0 0 --rot 90', 'add resistor R2 --at 0 400 --rot 90', 'connect R1.b R2.a', 'add nmos M1 --at 480 200'), []);
  assert.match(allHints('add resistor R1 --at 0 0', 'add resistor R2 --at 480 0', 'connect R1.b R2.a')[0], /8 cells wide.*to the left by 160 units/);
});
