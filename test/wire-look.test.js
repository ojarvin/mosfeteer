// A wire keeps its look (the arrowheads at its pins, the style of its
// segments) through each edit that gives it other branches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Circuit, segmentStyles } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { hasPinArrowhead } from '../src/core/pin-arrowheads.js';

const draw = (...lines) => {
  const circuit = new Circuit();
  for (const line of lines) runCommand(circuit, line);
  return circuit;
};
const headed = (circuit) => [...circuit.nets.values()]
  .flatMap((net) => net.terminals.filter((pin) => hasPinArrowhead(circuit, pin)).map(({ comp, term }) => `${comp}.${term}`)).sort();
const pinName = (circuit, ref) => Object.values(circuit.resolveTerm(ref)).join('.');

test('a turned block leaves the arrowheads of its net at their pins', () => {
  const circuit = draw('add block B1 --at -320 600', 'add block B2 --at -240 -160 --size 400 240', 'add block B3 --at -440 -1040', 'add block B4 --at -520 480', 'connect B1.top B3.T8 B3.bottom');
  assert.deepEqual(headed(circuit), ['B3.T11', 'B3.T8']);
  runCommand(circuit, 'rotate B1');
  assert.deepEqual(headed(circuit), ['B3.T11', 'B3.T8']);
});

test('a moved block leaves the arrowhead of a branch in its direction', () => {
  const circuit = draw('add block B1 --at 1120 680 --size 320 400', 'add input U --at -1000 -840', 'connect B1.bottom U.p', 'add block B3 --at 400 -920 --rot 180', 'connect B3.T11 --at 880 960');
  assert.deepEqual(headed(circuit), ['B3.T11']);
  runCommand(circuit, 'move B1 680 -1000');
  assert.deepEqual(headed(circuit), ['B3.T11']);
});

test('tidy leaves the arrowheads at their pins', () => {
  const circuit = draw('add block B1 --at -80 -840 --size 160 320', 'add block B2 --at 720 920 --size 320 160', 'connect B1.left B1.bottom', 'arrow B1.bottom', 'connect B2.bottom --at -240 -720');
  const before = headed(circuit);
  assert.equal(before.length, 2);
  runCommand(circuit, 'tidy B1 B2');
  assert.deepEqual(headed(circuit), before);
});

test('two nets that a wire joins keep the arrowheads and the colors of their segments', () => {
  const circuit = draw('add block B1 --at 0 0', 'add block B2 --at 480 0', 'add block B3 --at 0 800', 'add block B4 --at 480 800', 'connect B1.right B2.left', 'connect B3.right B4.left');
  const second = circuit.netOfTerminal(circuit.resolveTerm('B4.left'));
  second.wireStyles['0:1'].color = '#d00';
  runCommand(circuit, 'connect B1.right B3.right');
  assert.deepEqual(headed(circuit), [pinName(circuit, 'B2.left'), pinName(circuit, 'B4.left')]);
  const [net] = circuit.nets.values();
  const red = net.wireSegments().filter(({ branch, index }) => net.wireStyles[`${branch}:${index}`]?.color === '#d00');
  assert.ok(red.length && red.every(({ a, b }) => a.y === 800 && b.y === 800), 'only the red wire is red');
});

test('a wire that is cut in two keeps its color and its arrowheads', () => {
  const circuit = draw('add block B1 --at 0 0', 'add block B2 --at 960 400', 'connect B1.right --at 880 400 --via 400,0;400,400', 'arrow B1.right');
  const net = [...circuit.nets.values()][0];
  net.setColor('#d00');
  circuit.deleteWireSegment(net.id, 0, 2);
  assert.deepEqual(headed(circuit), [pinName(circuit, 'B1.right'), pinName(circuit, 'B2.left')]);
  assert.deepEqual([...circuit.nets.values()].map(({ style }) => style.color), ['#d00', '#d00']);
});

test('an arrowhead does not go away when a design is opened again', () => {
  const circuit = draw('add input U --at 1000 480', 'add block B1 --at -120 -720 --size 80 400', 'add block S --at -840 -280', 'add block B2 --at -1000 -880',
    'connect U.p S.right', 'connect B2.bottom U.p', 'move S 760 960', 'connect B1.T20 --at 1040 800');
  const before = headed(circuit);
  assert.ok(before.includes(pinName(circuit, 'S.right')));
  assert.deepEqual(headed(Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())))), before);
});

test('a net with arrowheads that the router drew gets a new layout when a wire joins it, as one without them', () => {
  const joined = (arrowheads) => {
    const circuit = draw('add block B1 --at 0 0', 'add block B2 --at 800 -400', 'add block B3 --at 800 400', 'connect B1.right B2.left');
    if (!arrowheads) for (const net of circuit.nets.values()) net.wireStyles = {};
    circuit.wireTo('B3.left', circuit.getComponent('B1').terminalWorld(circuit.resolveTerm('B1.right').term), [], { freshJoin: true });
    return circuit;
  };
  const [arrows, plain] = [joined(true), joined(false)];
  assert.deepEqual([...arrows.nets.values()][0].paths(), [...plain.nets.values()][0].paths());
  assert.deepEqual(headed(arrows), [pinName(arrows, 'B2.left')]);
});

test('a mirrored part gets a wire to each pin when the old wire of one net was in the way of the next net', () => {
  const circuit = draw('add signal_sum S1 --at -200 400', 'add signal_sum S2 --at 1200 680', 'add block B1 --at 160 -1120', 'connect S2.w S1.n S1.e', 'connect B1.left S1.w');
  assert.doesNotMatch(runCommand(circuit, 'mirror S1 x').text, /no room/);
  assert.deepEqual(evaluate(circuit).issues, []);
});

test('a part with a wire at each side mirrors and turns by 180 degrees', () => {
  for (const [type, left, right] of [['resistor', 'a', 'b'], ['gain', 'in', 'out'], ['block', 'left', 'right']]) {
    for (const command of ['mirror X1 x', 'rotate X1 180']) {
      const circuit = draw(`add ${type} X1 --at 0 0`, 'add block P --at -480 0', 'add block Q --at 480 0', `connect X1.${left} P.right`, `connect X1.${right} Q.left`);
      const before = headed(circuit);
      const pins = [...circuit.nets.values()].map((net) => net.terminals.map(({ comp, term }) => `${comp}.${term}`));
      runCommand(circuit, command);
      assert.deepEqual([...circuit.nets.values()].map((net) => net.terminals.map(({ comp, term }) => `${comp}.${term}`)), pins);
      assert.deepEqual(headed(circuit), before, `${type}: ${command}`);
      assert.deepEqual(evaluate(circuit).issues.filter(({ kind }) => kind !== 'unconnected-terminal'), []);
    }
  }
});

test('a piece of a wire takes the arrowhead of its own end, also when it runs in the opposite direction', () => {
  const styled = [{ a: { x: 0, y: 0 }, b: { x: 400, y: 0 }, style: { color: '#cc0000', arrowhead: 'end' } }];
  const styles = (from, to) => segmentStyles([[{ x: from, y: 0 }, { x: to, y: 0 }]], styled)['0:1'];
  assert.deepEqual(styles(0, 400), { color: '#cc0000', arrowhead: 'end' });
  assert.deepEqual(styles(400, 0), { color: '#cc0000', arrowhead: 'start' });
  assert.deepEqual(styles(0, 200), { color: '#cc0000', arrowhead: 'none' });
  assert.equal(styles(440, 800), undefined);
});
