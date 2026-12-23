/** Faults that random commands, parts, and texts found: each one a rule that
 *  holds for all inputs. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GRID } from '../src/core/grid.js';
import { Circuit } from '../src/core/model.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { analyzeLogic, minimalCover } from '../src/core/analysis/logic.js';
import { renderNotes } from '../src/core/notes-markdown.js';
import { timingMissing } from '../src/core/timing-diagram.js';
import { breakTex, estimateTexWidth } from '../src/core/tex-break.js';

const reload = (circuit) => Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON())));
const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line)).at(-1);

test('a command that fails leaves the circuit as it was, and the next one works on it', () => {
  const circuit = new Circuit();
  run(circuit, 'add input A --at 0 0', 'add resistor R1 --at 400 0');
  const before = JSON.stringify(circuit.toJSON());
  // The table is drawn before the port A is found to be there.
  assert.throws(() => run(circuit, 'synthesize logic A B Y=0110 --annotate'), /already has a part named A/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  run(circuit, 'rename R1 RX');
  assert.ok(circuit.components.has('RX'));
});

test('become() replaces the circuit in place: its labels are its own', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0');
  const state = circuit.toJSON();
  run(circuit, 'clear', 'add capacitor C1 --at 0 0');
  circuit.become(state);
  assert.deepEqual([...circuit.components.keys()], ['R1']);
  for (const label of circuit.labels.values()) assert.equal(label.circuit, circuit);
});

test('clear leaves no beats, timing, or colors of the drawing that is gone', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0', 'beat add', 'timing --add CLK', 'clear');
  const state = circuit.toJSON();
  assert.equal(state.beats, undefined);
  assert.equal(state.timing, undefined);
  assert.deepEqual(state.suppressedJunctions, []);
});

test('a report lists a table, which has no text size', () => {
  const circuit = new Circuit();
  run(circuit, 'table 0 0 | a | b | \\\\ | --- | --- | \\\\ | 1 | 2 |', 'notes outline');
  assert.match(run(circuit, 'report').text, /\(table\)/);
});

test('a dither source whose amplitude is named sine opens again', () => {
  const circuit = new Circuit();
  // As a swap from a gain that has this name leaves it.
  run(circuit, 'add gain D1 --at 0 0 --value sine', 'swap D1 dither');
  assert.equal(reload(circuit).components.get('D1').type, 'dither');
  // A dither drawn as a sine, of an older design, is a tone source.
  const old = circuit.toJSON();
  old.components[0].value = 'sine a_r f_r';
  assert.equal(Circuit.fromJSON(old).components.get('D1').type, 'tone');
});

test('a minimal cover is right, also of twelve variables', () => {
  let seed = 7;
  const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  for (const n of [1, 3, 5, 12]) {
    const ones = [];
    const free = [];
    for (let i = 0; i < 2 ** n; i += 1) {
      const r = random();
      if (r < 0.5) ones.push(i); else if (r < 0.6) free.push(i);
    }
    const cover = minimalCover(ones, free, n);
    const value = (i) => cover.some((product) => product.every(([k, v]) => ((i >> (n - 1 - k)) & 1) === v));
    const on = new Set(ones);
    const either = new Set(free);
    for (let i = 0; i < 2 ** n; i += 1) if (!either.has(i)) assert.equal(value(i), on.has(i), `${n} variables, row ${i}`);
  }
});

/** The truth table that the drawn gates have, output by output. */
function drawnTable(line) {
  const circuit = new Circuit();
  run(circuit, line);
  const logic = analyzeLogic(circuit);
  assert.equal(logic.ok, true, `${line}: ${logic.error}`);
  const plain = (signal) => signal.name.replace(/[_{}]/g, '');
  const order = logic.inputs.map(plain);
  assert.deepEqual(order, [...order].sort());
  return Object.fromEntries(logic.outputs.map((output, k) => [plain(output), logic.rows.map((row) => row.outputs[k]).join('')]));
}

test('gates drawn from a truth table have that table, also joined by name', () => {
  // A tri-state enabled by a signal that is an output too.
  assert.deepEqual(drawnTable('synthesize logic A B Y0=1011 Y1=0110 Y2=0Z00 --style nor --max-inputs 2'), { Y0: '1011', Y1: '0110', Y2: '0Z00' });
  // Two outputs with one table, not driven in places.
  assert.deepEqual(drawnTable('synthesize logic A Y0=0Z Y1=0Z --style nor'), { Y0: '0Z', Y1: '0Z' });
  // Five inputs are joined by name: a name with a number is the port's.
  const values = Array.from({ length: 32 }, (_, i) => ([3, 7, 12, 21, 22, 30].includes(i) ? 1 : 0)).join('');
  assert.deepEqual(drawnTable(`synthesize logic A0 A1 A2 A3 A4 Y0=${values}`), { Y0: values });
});

test('the text of a link in the notes can have code and math', () => {
  const html = (text) => { const out = renderNotes(text, {}); return out.html ?? out; };
  assert.match(html('[see `code`](http://a.b)'), /<a href="http:\/\/a\.b"[^>]*>see <code>code<\/code><\/a>/);
  assert.match(html('[a $x$ b](http://a.b)'), /<a [^>]*>a <math[^]*<\/math> b<\/a>/);
  assert.match(html('[[my $x$ design]]'), /data-design="my \$x\$ design"/);
  for (const text of ['[`a`](http://a.b)', '[[`a`]]', 'x[^`k`|t]', '![`a`](picture:1)']) assert.doesNotMatch(html(text), /\u0000/);
});

test('the width of a TeX text that is cut in a command is a number', () => {
  for (const tex of ['{\\,', '\\', 'a\\', '\\frac{\\', '^\\']) {
    assert.ok(Number.isFinite(estimateTexWidth(tex)), tex);
    breakTex(tex, { width: 4 });
  }
});

test('pins that touch are one net with no wire, and the design opens again', () => {
  // Parts moved without their wires, a pin on a pin, each pin in the body of the other part.
  for (const [type, moved, dx, dy, pins] of [
    [['nand2_gate', 240, 200, 180], ['resistor', 280, 640, 0], 160, -400, ['R1.a', 'U1.a']],
    [['inverter', 200, 360, 180], ['pmos', 320, 1240, 270], 80, -880, ['M1.s', 'U1.a']],
  ]) {
    const circuit = new Circuit();
    const place = ([name, x, y, rotation]) => circuit.addComponent(name, { x, y, rotation });
    place(type);
    const part = place(moved);
    part.transform.x += dx;
    part.transform.y += dy;
    circuit.connectCoincident(part.refdes);
    for (const drawn of [circuit, reload(circuit)]) {
      const nets = [...drawn.nets.values()].filter((net) => net.terminals.some((t) => `${t.comp}.${t.term}` === pins[0]));
      assert.equal(nets.length, 1);
      assert.deepEqual(nets[0].terminals.map((t) => `${t.comp}.${t.term}`).sort(), [...pins].sort());
    }
  }
});

/** Whether each pin of the net is on its wire, and the wire is one piece. */
function wiredTogether(circuit, net) {
  const group = new Map();
  const root = (key) => { while (group.has(key) && group.get(key) !== key) key = group.get(key); return key; };
  for (const { x1, y1, x2, y2 } of net.paths().flatMap((path) => path.slice(1).map((b, i) => ({ x1: path[i].x, y1: path[i].y, x2: b.x, y2: b.y })))) {
    const steps = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) / GRID;
    for (let i = 0; i < steps; i++) {
      const at = (k) => `${x1 + ((x2 - x1) * k) / steps},${y1 + ((y2 - y1) * k) / steps}`;
      for (const key of [at(i), at(i + 1)]) if (!group.has(key)) group.set(key, key);
      group.set(root(at(i)), root(at(i + 1)));
    }
  }
  const pins = net.terminalWorlds().map((p) => `${p.x},${p.y}`);
  return pins.every((key) => group.has(key)) && new Set(pins.map(root)).size === 1;
}

test('a part that turns keeps the wires between its own pins', () => {
  for (const [part, pins, turn] of [
    ['block B1', 'B1.T10 B1.T1 B1.T12', 'rotate B1 -90'],
    ['chopper CH1', 'CH1.op CH1.om CH1.ip', 'mirror CH1 y'],
    ['npn Q1', 'Q1.c Q1.b', 'rotate Q1 180'],
  ]) {
    const circuit = new Circuit();
    run(circuit, `add ${part} --at 0 0`, `connect ${pins}`, turn);
    const [net] = circuit.nets.values();
    assert.ok(net.branches?.length || net.route?.length, `${turn}: the net keeps a stored route`);
    assert.ok(wiredTogether(circuit, net), turn);
  }
});

test('a wire that is added to a diode connection keeps it after a turn', () => {
  const circuit = new Circuit();
  run(circuit, 'add pmos M1 --at -280 80 --mirrorX', 'connect M1.g M1.d', 'rotate M1 180', 'connect M1.g --at 280 480');
  assert.ok(wiredTogether(circuit, [...circuit.nets.values()][0]));
});

test('a part that moves off the pin of a different part leaves the wire there and stays joined', () => {
  for (const change of ['move R2 320 -160', 'rotate R2 90', 'rotate R2 -90']) {
    const circuit = new Circuit();
    run(circuit, 'add resistor R1 --at 0 0', 'add resistor R2 --at 320 0', 'connect R1.b R2.a', 'add capacitor C1 --at 240 80 --rot 90', change);
    const net = circuit.netOfTerminal('C1.a');
    assert.deepEqual(net.terminals.map((t) => `${t.comp}.${t.term}`).sort(), ['C1.a', 'R1.b', 'R2.a']);
    assert.ok(wiredTogether(circuit, net), change);
    // The wire that was there did not move.
    assert.ok(net.paths().some((path) => path.some((p) => p.x === 80 && p.y === 0)), change);
    assert.ok(wiredTogether(reload(circuit), reload(circuit).netOfTerminal('C1.a')), change);
  }
});

test('a move or a turn that is not a number is refused, and a part has only right angles', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 80 0');
  const before = JSON.stringify(circuit.toJSON());
  for (const line of ['move R1 a b', 'move R1 40', 'move R1', 'rotate R1 x', 'add resistor R2 --at 0 0 --rot x']) assert.throws(() => run(circuit, line), /usage|--rot/, line);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  // As rotate does: the nearest quarter turn. The pins and the drawing agree.
  run(circuit, 'add resistor R3 --at 400 0 --rot 80', 'add resistor R4 --at 800 0 --rot -90');
  assert.deepEqual(['R3', 'R4'].map((ref) => circuit.components.get(ref).transform.rotation), [90, 270]);
});

test('arrange takes rail symbols alone', () => {
  const circuit = new Circuit();
  run(circuit, 'add supply SUPPLY1 --at 400 160', 'rail SUPPLY1.p supply');
  assert.match(run(circuit, 'arrange SUPPLY2 SUPPLY1').text, /^arranged/);
});

test('replace does not change a text that the program makes from a value', () => {
  const circuit = new Circuit();
  run(circuit, 'add tone TONE1 --at 0 0 --value "0.01 0.37"', 'add gain K1 --at 400 0 --value a_1');
  const texts = (drawn) => [...drawn.labels.values()].filter((label) => label.role).map((label) => label.text).sort();
  const before = texts(circuit);
  run(circuit, 'replace f g', 'replace a b');
  assert.deepEqual(texts(circuit), before);
  assert.deepEqual(texts(reload(circuit)), before);
});

test('a pin on the middle or at a bend of a wire keeps its wire when a part moves or turns', () => {
  for (const lines of [
    ['add downsample --at 280 240', 'rail DEC1.in ground', 'rotate DEC1 180', 'add input --at 200 80', 'connect GROUND1.gnd VI1.p', 'move VI1 160 -280'],
    ['add chopper --at -120 360 --rot 90 --mirrorY', 'connect CH1.om CH1.im', 'connect CH1.ip --at -200 560', 'rotate CH1'],
    ['add gain --at 360 360 --rot 90', 'connect K1.in K1.out', 'connect K1.out --at -240 -400', 'add switch_open --at 440 -400 --mirrorX', 'move S1 -240 80', 'connect K1.in S1.a', 'move S1 320 -320'],
  ]) {
    const circuit = new Circuit();
    run(circuit, ...lines);
    for (const net of circuit.nets.values()) {
      if (net.terminals.length > 1) assert.ok(wiredTogether(circuit, net), `${lines.at(-1)}: ${net.id}`);
    }
  }
});

test('net add refuses a pin that is on a different net', () => {
  const circuit = new Circuit();
  run(circuit, 'add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'add resistor R3 --at 0 400', 'add resistor R4 --at 400 400', 'connect R1.b R2.a', 'connect R3.b R4.a');
  const before = JSON.stringify(circuit.toJSON());
  assert.throws(() => run(circuit, 'net N1 add R3.b'), /R3\.b is on net N2/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('a wire that is cut from its only pin is a net of its own', () => {
  const circuit = new Circuit();
  run(circuit, 'add switch_closed S1 --at -80 -320', 'mirror S1 x', 'connect S1.b --at 280 -440', 'net N1 segment-rm 0 3', 'add transformer T1 --at -320 400', 'connect T1.a2 --at 280 -440');
  assert.notEqual(circuit.netOfTerminal('T1.a2').id, circuit.netOfTerminal('S1.b').id);
});

test('a port that lands on the end of a named wire has one name with it, before and after a save', () => {
  const circuit = new Circuit();
  run(circuit, 'add input X1 --at -40 -160 --mirrorX', 'connect X1.p --at 440 440', 'move X1 -80 -160', 'disconnect X1.p', 'netlabel add N1 OUT -120 -160', 'mirror X1 x');
  const names = (drawn) => [[...drawn.components.keys()], [...drawn.nets.values()].map((net) => net.name)];
  assert.deepEqual(names(circuit), names(reload(circuit)));
});

test('a wire that lost its pins stays when another part goes', () => {
  const circuit = new Circuit();
  run(circuit, 'add chopper A --at 200 960 --mirrorX', 'add gain B --at 520 1160 --rot 270', 'connect A.op B.in',
    'net N1 segment-rm 0 1', 'net N1 segment-rm 0 2', 'add resistor R1 --at 2000 0');
  const islands = [...circuit.nets.values()].filter((net) => !net.terminals.length).map((net) => net.id);
  assert.equal(islands.length, 1);
  run(circuit, 'rm R1');
  assert.ok(circuit.nets.has(islands[0]));
});

test('a rename of a gain leaves the coefficient that has the same text', () => {
  const circuit = new Circuit();
  run(circuit, 'add gain K1 --at 0 0 --value K1');
  const coefficient = () => [...circuit.labels.values()].find((label) => label.owner && label.role)?.text;
  const before = coefficient();
  run(circuit, 'rename K1 K2');
  assert.equal(circuit.components.get('K2').value, 'K1');
  assert.equal(coefficient(), before);
});

test('a net label stays on its wire when a second label renames the net', () => {
  const circuit = new Circuit();
  run(circuit, 'add output --at 640 1000', 'add capacitor --at 160 560 --mirrorX', 'mirror VO1 x', 'add capacitor --at 1080 1080',
    'connect C2.b C1.b', 'rotate VO1 270', 'add chopper --at 1040 920', 'connect C2.a CH1.om VO1.p',
    'netlabel add N2 OUT 640 960', 'net N2 name X', 'move X 560 960', 'netlabel add N2 V_{IN} 560 920');
  assert.deepEqual(evaluate(circuit).issues.filter((issue) => issue.kind === 'malformed-net-label'), []);
});

test('a command that fails gives back a wire loop and the solder names', () => {
  const circuit = new Circuit();
  run(circuit, 'add input A --at 0 0', 'add resistor R1 --at 400 0', 'connect A.p R1.a');
  const net = [...circuit.nets.values()][0];
  // A loop as a load drops it: a drawn wire, not a part of the connection.
  const [start, end] = [net.paths()[0][0], net.paths()[0].at(-1)];
  net.branches = [[start, end], [start, { x: start.x, y: start.y + 160 }, { x: end.x, y: start.y + 160 }, end]];
  net.route = net.branches[0];
  const before = JSON.stringify(circuit.toJSON());
  assert.notEqual(JSON.stringify(reload(circuit).toJSON()), before);
  assert.throws(() => run(circuit, 'synthesize logic A B Y=0110 --annotate'), /already has a part named A/);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
});

test('load brings the beats, the timing, and the notes of the file', () => {
  const drawn = new Circuit();
  run(drawn, 'add resistor R1 --at 0 0', 'beat add', 'timing --add CLK', 'notes set hello');
  const text = JSON.stringify(drawn.toJSON());
  const circuit = new Circuit();
  runCommand(circuit, 'load a.json', { readTextFile: () => text });
  assert.deepEqual(circuit.toJSON(), Circuit.fromJSON(JSON.parse(text)).toJSON());
});

test('a phase that gets a new name on its switches keeps its timing row', () => {
  const circuit = new Circuit();
  run(circuit, 'add switch_open S1 --at 0 0', 'add switch_open S2 --at 400 0', 'add switch_open S3 --at 800 0',
    'value S1 φ1', 'value S3 φ1', 'value S2 φ2', 'timing φ1=0110 φ2=1001 --arrow φ1:2>φ2:4', 'value S1 φA', 'value S3 φA');
  assert.deepEqual(circuit.timing.rows.map((row) => [row.phase, row.source, row.bits]), [['φA', 'φA', '0110'], ['φ2', 'φ2', '1001']]);
  assert.equal(circuit.timing.arrows[0].from.row, 'φA');
  assert.deepEqual(timingMissing(circuit), []);
  // A phase that has a row of its own keeps that row.
  run(circuit, 'value S2 φA');
  assert.equal(circuit.timing.rows.find((row) => row.phase === 'φA').bits, '0110');
});
