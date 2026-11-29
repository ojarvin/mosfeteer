import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';

const summary = (circuit) => [...circuit.nets.values()]
  .map((net) => [net.terminals.map((t) => `${t.comp}.${t.term}`).sort().join(','), net.paths()])
  .sort((a, b) => a[0].localeCompare(b[0]));

test('a two-terminal part splices into a straight wire and splits the net', () => {
  const circuit = new Circuit();
  circuit.addComponent('resistor', { x: 0, y: 0 });
  circuit.addComponent('resistor', { x: 800, y: 0 });
  const net = circuit.connect('R1.b', 'R2.a');
  const r3 = circuit.addComponent('resistor', { x: 400, y: 0 });
  circuit.spliceIntoSegment(r3.refdes, net.id, 0, 1);
  assert.deepEqual(summary(circuit), [
    ['R1.b,R3.a', [[{ x: 80, y: 0 }, { x: 320, y: 0 }]]],
    ['R2.a,R3.b', [[{ x: 480, y: 0 }, { x: 720, y: 0 }]]],
  ]);
});

test('splicing rejects parts off the segment or already connected, without mutating', () => {
  const circuit = new Circuit();
  circuit.addComponent('resistor', { x: 0, y: 0 });
  circuit.addComponent('resistor', { x: 800, y: 0 });
  const net = circuit.connect('R1.b', 'R2.a');
  const off = circuit.addComponent('resistor', { x: 400, y: 40 });
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => circuit.spliceIntoSegment(off.refdes, net.id, 0, 1), /does not lie on/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  assert.throws(() => circuit.spliceIntoSegment('R1', net.id, 0, 1), /already connected/);
  assert.throws(() => circuit.spliceIntoSegment(off.refdes, 'N404', 0, 1), /unknown net/);
});

test('a transistor splices its drain/source or collector/emitter into a vertical wire (cascode)', () => {
  for (const [type, pair] of [['nmos', ['d', 's']], ['nmosb', ['d', 's']], ['pmos', ['d', 's']], ['npn', ['c', 'e']]]) {
    const circuit = new Circuit();
    circuit.addComponent('resistor', { refdes: 'RT', x: 0, y: -400, rotation: 90 });
    circuit.addComponent('resistor', { refdes: 'RB', x: 0, y: 400, rotation: 90 });
    const net = circuit.connect('RT.b', 'RB.a');
    const device = circuit.addComponent(type, { x: 0, y: 0 });
    circuit.spliceIntoSegment(device.refdes, net.id, 0, 1);
    const nets = [...circuit.nets.values()].map((n) => n.terminals.map((t) => `${t.comp}.${t.term}`).sort().join(','));
    const [top, bottom] = device.worldTerminals()
      .filter((t) => pair.includes(t.name))
      .sort((a, b) => a.y - b.y)
      .map((t) => `${device.refdes}.${t.name}`);
    assert.deepEqual(nets.sort(), [[`RB.a`, bottom].sort().join(','), [`RT.b`, top].sort().join(',')].sort(), type);
    // The control terminal (and a bulk between the pins) stays free.
    assert.equal(circuit.netOfTerminal({ comp: device.refdes, term: type === 'npn' ? 'b' : 'g' }), null);
    if (type === 'nmosb') assert.equal(circuit.netOfTerminal({ comp: device.refdes, term: 'b' }), null);
  }
});

test('parts with an in-line pin pair splice it into a horizontal wire; their other pins stay free', () => {
  const cases = [
    ['signal_sum', ['w', 'e']], ['signal_multiply', ['w', 'e']],
    ['dff', ['D', 'Q']], ['dff_rst_qb', ['D', 'Q']], ['latch_enb', ['L', 'Q']],
    ['tristate_buffer', ['a', 'y']], ['tristate_inverter', ['a', 'y']],
    ['and3_gate', ['b', 'y']], ['xor3_gate', ['b', 'y']],
    ['block', ['T12', 'T10']],
  ];
  for (const [type, pair] of cases) {
    const circuit = new Circuit();
    circuit.addComponent('resistor', { refdes: 'RL', x: -600, y: 0 });
    circuit.addComponent('resistor', { refdes: 'RR', x: 600, y: 0 });
    const net = circuit.connect('RL.b', 'RR.a');
    const part = circuit.addComponent(type, { x: 0, y: type === 'dff' || type.startsWith('dff_') || type.startsWith('latch') ? 40 : 0 });
    circuit.spliceIntoSegment(part.refdes, net.id, 0, 1);
    const on = (term) => circuit.netOfTerminal({ comp: part.refdes, term })?.terminals.map((t) => `${t.comp}.${t.term}`).sort().join(',');
    assert.deepEqual([on(pair[0]), on(pair[1])], [[`${part.refdes}.${pair[0]}`, 'RL.b'].sort().join(), [`${part.refdes}.${pair[1]}`, 'RR.a'].sort().join()], type);
    for (const t of part.def.terminals) if (!pair.includes(t.name)) assert.equal(on(t.name), undefined, `${type}.${t.name} free`);
  }
});

test('a resized block splices by its left and right midpoint pins', () => {
  const circuit = new Circuit();
  circuit.addComponent('resistor', { refdes: 'RL', x: -600, y: 0 });
  circuit.addComponent('resistor', { refdes: 'RR', x: 600, y: 0 });
  const net = circuit.connect('RL.b', 'RR.a');
  const block = circuit.addComponent('block', { x: 0, y: 40, width: 240, height: 240 });
  const [left, right] = ['T12', 'T10'].map((term) => block.terminalWorld(term));
  assert.deepEqual([left.y, right.y], [0, 0]);
  circuit.spliceIntoSegment(block.refdes, net.id, 0, 1);
  assert.ok(circuit.netOfTerminal({ comp: block.refdes, term: 'T12' }).terminals.some((t) => t.comp === 'RL'));
  assert.ok(circuit.netOfTerminal({ comp: block.refdes, term: 'T10' }).terminals.some((t) => t.comp === 'RR'));
});

test('parts without a series pair do not splice', () => {
  const circuit = new Circuit();
  circuit.addComponent('resistor', { x: 0, y: 0 });
  circuit.addComponent('resistor', { x: 800, y: 0 });
  const net = circuit.connect('R1.b', 'R2.a');
  const gate = circuit.addComponent('opamp', { x: 400, y: 0 });
  assert.throws(() => circuit.spliceIntoSegment(gate.refdes, net.id, 0, 1), /series terminals/);
});

test('a splice cuts a named net into two signals: the name stays where it comes from', () => {
  const nameOf = (circuit, comp, term) => circuit.netOfTerminal({ comp, term })?.name || null;
  // A port names the net: only its side keeps the name.
  const ported = new Circuit();
  ported.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  ported.addComponent('output', { refdes: 'OUT', x: 800, y: 0 });
  const net = ported.connect('R1.b', 'OUT.p');
  assert.equal(net.name, 'OUT');
  const k = ported.addComponent('gain', { refdes: 'K1', x: 400, y: 0 });
  ported.spliceIntoSegment(k.refdes, net.id, 0, 1);
  assert.equal(nameOf(ported, 'K1', 'out'), 'OUT');
  assert.equal(nameOf(ported, 'K1', 'in'), null);
  // A wire between two ports carries one's name; cut, each side takes its own port's.
  const two = new Circuit();
  two.addComponent('input', { refdes: 'U', x: -400, y: 0 });
  two.addComponent('output', { refdes: 'Y', x: 400, y: 0 });
  const between = two.connect('U.p', 'Y.p');
  two.spliceIntoSegment(two.addComponent('gain', { refdes: 'K1', x: 0, y: 0 }).refdes, between.id, 0, 1);
  assert.deepEqual([nameOf(two, 'K1', 'in'), nameOf(two, 'K1', 'out')], ['U', 'Y']);
  // A name with no source on either side stays on the first piece alone.
  const plain = new Circuit();
  plain.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  plain.addComponent('resistor', { refdes: 'R2', x: 800, y: 0 });
  const named = plain.connect('R1.b', 'R2.a');
  plain.renameNet(named.id, 'VX');
  plain.spliceIntoSegment(plain.addComponent('resistor', { refdes: 'R3', x: 400, y: 0 }).refdes, named.id, 0, 1);
  assert.equal([nameOf(plain, 'R3', 'a'), nameOf(plain, 'R3', 'b')].filter(Boolean).length, 1);
});

test('a deleted segment cuts a named net in two: the name stays with its label, the other piece is unnamed', () => {
  const nameOf = (circuit, comp, term) => circuit.netOfTerminal({ comp, term })?.name || null;
  const circuit = new Circuit();
  circuit.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  circuit.addComponent('resistor', { refdes: 'R2', x: 800, y: 400 });
  const net = circuit.connect('R1.b', 'R2.a');
  circuit.renameNet(net, 'OUT');
  // The label sits on R2's side of the wire; the vertical leg is cut.
  circuit.addNetLabel(net.id, { anchor: { x: 400, y: 400 } });
  assert.deepEqual(net.paths()[0].map((p) => [p.x, p.y]), [[80, 0], [120, 0], [120, 400], [720, 400]]);
  circuit.deleteWireSegment(net.id, 0, 2);
  assert.equal(nameOf(circuit, 'R2', 'a'), 'OUT');
  assert.equal(nameOf(circuit, 'R1', 'b'), null, 'R1 keeps a stub of wire but not the name');
  assert.notEqual(circuit.netOfTerminal({ comp: 'R1', term: 'b' }), circuit.netOfTerminal({ comp: 'R2', term: 'a' }));
});
