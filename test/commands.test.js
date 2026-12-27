import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCommand, commandHelp, evaluate, splitArgs, parseArgs } from '../src/core/commands.js';
import { Circuit } from '../src/core/model.js';
import { rectsOverlap } from '../src/core/geometry.js';

function fresh() {
  return new Circuit();
}

/** A tiny wired circuit for report-shape / svg tests. */
function smallCircuit() {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 720, y: 0 });
  c.connect('R1.b', 'R2.a');
  return c;
}

function analysisCircuit({ capacitor = false } = {}) {
  const c = fresh();
  c.addComponent('input', { refdes: 'VIN', x: -240, y: 0 });
  c.addComponent('output', { refdes: 'VOUT', x: 240, y: 0 });
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 240, y: 160 });
  c.addComponent('ground', { refdes: 'GND', x: 400, y: 240 });
  if (capacitor) c.addComponent('capacitor', { refdes: 'C1', x: 480, y: 160 });
  const connect = (name, ...refs) => {
    const net = c._createNet(name);
    net.terminals = refs.map((ref) => c.resolveTerm(ref));
  };
  connect('VIN', 'VIN.p', 'R1.a');
  connect('VOUT', 'R1.b', 'R2.a', 'VOUT.p', ...(capacitor ? ['C1.a'] : []));
  connect('VSS', 'R2.b', 'GND.gnd', ...(capacitor ? ['C1.b'] : []));
  return c;
}

function triodeCircuit() {
  const c = fresh();
  c.addComponent('input', { refdes: 'VIN', x: -240, y: 0 });
  c.addComponent('output', { refdes: 'VOUT', x: 240, y: 0 });
  c.addComponent('nmos', { refdes: 'M1', x: 0, y: 0 });
  c.addComponent('resistor', { refdes: 'RD', x: 0, y: -160 });
  c.addComponent('ground', { refdes: 'GND', x: 160, y: 160 });
  const connect = (name, ...refs) => {
    const net = c._createNet(name);
    net.terminals = refs.map((ref) => c.resolveTerm(ref));
  };
  connect('VIN', 'VIN.p', 'M1.g');
  connect('VOUT', 'M1.d', 'RD.a', 'VOUT.p');
  connect('VSS', 'M1.s', 'RD.b', 'GND.gnd');
  return c;
}

test('splitArgs honors double-quoted strings', () => {
  assert.deepEqual(splitArgs('value R1 "10 kilohm"'), ['value', 'R1', '10 kilohm']);
  assert.deepEqual(splitArgs('add resistor --at 400 0'), ['add', 'resistor', '--at', '400', '0']);
});

test('parseArgs splits positionals and flags by arity', () => {
  assert.deepEqual(parseArgs(['add', 'resistor', '--at', '400', '0', '--mirrorX']), {
    pos: ['add', 'resistor'],
    flags: { at: ['400', '0'], mirrorX: true },
  });
  assert.throws(() => parseArgs(['x', '--nope']), /unknown flag/);
});

test('help returns help text', () => {
  const res = runCommand(fresh(), 'help');
  assert.equal(res.mutated, false);
  assert.ok(res.text.includes('add <type>'));
  assert.ok(res.text.includes('move <refdes>'));
  assert.ok(commandHelp().includes('eval'));
  assert.ok(commandHelp().includes('explain connect'));
  assert.ok(commandHelp().includes('segment-rm'));
  assert.ok(commandHelp().includes('--device-region REF=triode'));
  assert.doesNotMatch(commandHelp(), /current-source|--miller|--context|--mode|--dc-only|cascode/);
});

test('analyze selects one requested quantity from the combined solve', () => {
  const result = runCommand(
    analysisCircuit({ capacitor: true }),
    'analyze transfer-function VOUT --input VIN',
  );

  assert.equal(result.mutated, false);
  assert.equal(result.json.ok, true, result.json.error);
  assert.equal(result.json.query, 'voltage-transfer');
  assert.match(result.text, /^A_v\(s\) =/);
  assert.match(result.text, /DC: A_v\(0\) =/);
  assert.match(result.text, /pole: p_\{0\} =/);
  assert.doesNotMatch(result.text, /DC input impedance|DC output impedance/);
});

test('analyze model places the model below the drawing as drawing-only parts, leaving the analysis as it was', () => {
  const circuit = analysisCircuit({ capacitor: true });
  const before = runCommand(circuit, 'analyze transfer-function VOUT --input VIN').text;
  // The nets of this drawing have pins and no wire.
  const issues = () => evaluate(circuit).issues.map((issue) => issue.message);
  const issuesBefore = issues();
  const bottom = circuit.bounds().y + circuit.bounds().h;
  const existing = new Set(circuit.components.keys());
  const result = runCommand(circuit, 'analyze model VOUT --input VIN');
  assert.equal(result.mutated, true);
  assert.ok(result.json.components.length >= 3, result.text);
  for (const refdes of result.json.components) {
    assert.ok(!existing.has(refdes), `${refdes} is a new name`);
    const part = circuit.components.get(refdes);
    assert.equal(part.drawingOnly, true, refdes);
    assert.ok(part.bboxWorld().y >= bottom, `${refdes} sits below the drawing`);
  }
  assert.equal(runCommand(circuit, 'analyze transfer-function VOUT --input VIN').text, before);
  assert.deepEqual(issues(), issuesBefore, 'the model adds no issue');
  // Placed again, it replaces the model there, where it stood, under the same names.
  const corner = (refs) => ({ x: Math.min(...refs.map((r) => circuit.components.get(r).bboxWorld().x)), y: Math.min(...refs.map((r) => circuit.components.get(r).bboxWorld().y)) });
  const at = corner(result.json.components);
  const count = circuit.components.size;
  const again = runCommand(circuit, 'analyze model VOUT --input VIN');
  assert.match(again.text, /replaced the small-signal model in place/);
  assert.deepEqual([...again.json.components].sort(), [...result.json.components].sort());
  assert.equal(circuit.components.size, count);
  assert.deepEqual(corner(again.json.components), at);
  assert.equal(runCommand(circuit, 'analyze transfer-function VOUT --input VIN').text, before);
});

test('analyze model reports an analysis that cannot run, and places nothing', () => {
  const circuit = analysisCircuit();
  const count = circuit.components.size;
  assert.throws(() => runCommand(circuit, 'analyze model NOPE --input VIN'), /NOPE|output|port|net/i);
  assert.equal(circuit.components.size, count);
});

test('drawing-only marks parts that no analysis reads, and clears it', () => {
  const circuit = analysisCircuit();
  const refs = [...circuit.components.values()].filter((c) => c.type === 'resistor').map((c) => c.refdes);
  const on = runCommand(circuit, `drawing-only ${refs.join(',')} on`);
  assert.equal(on.mutated, true);
  assert.ok(on.json.every((entry) => entry.drawingOnly));
  assert.equal(Circuit.fromJSON(circuit.toJSON()).components.get(refs[0]).drawingOnly, true, 'saved with the design');
  assert.match(runCommand(circuit, `drawing-only ${refs[0]}`).text, /drawing only/);
  runCommand(circuit, `drawing-only ${refs.join(',')} off`);
  assert.equal(circuit.components.get(refs[0]).drawingOnly, false);
  assert.equal('drawingOnly' in circuit.components.get(refs[0]).toJSON(), false);
  assert.throws(() => runCommand(circuit, `drawing-only ${refs[0]} maybe`), /usage: drawing-only/);
  assert.throws(() => runCommand(circuit, 'drawing-only NOPE on'), /NOPE/);
});

test('analyze derives a current-output transfer function on request', () => {
  const result = runCommand(analysisCircuit({ capacitor: true }), 'analyze transconductance VOUT --input VIN');
  assert.equal(result.json.ok, true, result.json.error);
  assert.equal(result.json.query, 'transconductance');
  assert.match(result.text, /^G_m/);
  assert.throws(() => runCommand(analysisCircuit(), 'analyze transadmittance VOUT --input VIN'), /usage: analyze/);
});

test('analyze accepts canonical ports, grounds, regions, and approximations', () => {
  const result = runCommand(
    triodeCircuit(),
    'analyze output-impedance VOUT --input VIN --reference VSS --ac-ground VSS --device-region M1=triode --ignore-body-effect --gmro-large --ignore-channel-length-modulation --dominant-pole',
  );

  assert.equal(result.json.ok, true, result.json.error);
  assert.equal(result.json.query, 'output-impedance');
  assert.match(result.json.smallSignalNetlist, /RDS_M1/);
  assert.doesNotMatch(result.json.smallSignalNetlist, /G_M1/);
});

test('input impedance accepts an explicit output port', () => {
  const result = runCommand(
    analysisCircuit(),
    'analyze input-impedance VIN --output VOUT',
  );

  assert.equal(result.json.ok, true, result.json.error);
  assert.equal(result.json.query, 'input-impedance');
  assert.match(result.text, /^Z_\{in\} =/);
  assert.match(result.text, /input: VIN/);
  assert.match(result.text, /output: VOUT/);
});

test('analyze rejects removed legacy options and non-triode regions', () => {
  const circuit = analysisCircuit();
  for (const flag of ['--miller', '--context old', '--mode differential', '--dc-only', '--model M1=current-source']) {
    assert.throws(
      () => runCommand(circuit, `analyze transfer-function VOUT --input VIN ${flag}`),
      /unknown flag/,
    );
  }
  assert.throws(
    () => runCommand(circuit, 'analyze transfer-function VOUT --input VIN --device-region M1=current-source'),
    /REF=triode/,
  );
});

test('explain eval also lists what makes the drawing hard to read', () => {
  const c = new Circuit();
  for (const line of ['add resistor R1 --at 0 0', 'add resistor R2 --at 480 40']) runCommand(c, line);
  assert.match(runCommand(c, 'explain eval').text, /easier to read:\n {2}R1 and R2 are almost on one row/);
});

test('explain eval groups issues and provides repair hints', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  const result = runCommand(c, 'explain eval');
  assert.equal(result.mutated, false);
  assert.equal(result.json.ok, false);
  const dangling = result.json.groups.find((group) => group.kind === 'unconnected-terminal');
  assert.ok(dangling);
  assert.match(dangling.hint, /Connect/);
  assert.match(result.text, /unconnected-terminal/);
});

test('explain connect returns a non-mutating dry-run route', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'add resistor R2 --at 400 0');
  const before = JSON.stringify(c.toJSON());
  const result = runCommand(c, 'explain connect R1.b R2.a');
  assert.equal(result.mutated, false);
  assert.equal(result.json.routeable, true);
  assert.ok(result.json.path.length >= 2);
  assert.equal(JSON.stringify(c.toJSON()), before);
});

test('connect --explain attaches a route trace to the mutation result', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'add resistor R2 --at 400 0');
  const result = runCommand(c, 'connect R1.b R2.a --explain');
  assert.equal(result.mutated, true);
  assert.equal(result.json.explanation.routeable, true);
  assert.match(result.text, /Found a/);
});

test('add component with --at snaps to grid', () => {
  const c = fresh();
  const res = runCommand(c, 'add resistor --at 413 19');
  assert.equal(res.mutated, true);
  assert.equal(res.json.refdes, 'R1');
  assert.equal(res.json.at.x, 400);
  assert.equal(res.json.at.y, 0);
  assert.equal(c.components.get('R1').type, 'resistor');
});

test('add component with explicit refdes', () => {
  const c = fresh();
  const res = runCommand(c, 'add resistor R7 --at 400 0');
  assert.equal(res.json.refdes, 'R7');
  assert.ok(c.components.has('R7'));
});

test('CLI adds VCM and connects its vcm terminal', () => {
  const c = fresh();
  const added = runCommand(c, 'add vcm --at 400 0');
  assert.equal(added.mutated, true);
  assert.equal(added.json.refdes, 'VCM1');
  assert.deepEqual(added.json.terminals, [{ name: 'vcm', x: 400, y: 0 }]);

  // R1.a lands on VCM's attachment point, exercising touching-pin
  // connectivity without depending on a particular clearance route.
  runCommand(c, 'add resistor --at 480 0');
  const connected = runCommand(c, 'connect VCM1.vcm R1.a');
  assert.equal(connected.mutated, true);
  assert.equal(connected.json.terminals.length, 2);
  assert.ok(connected.json.terminals.some((t) => t.comp === 'VCM1' && t.term === 'vcm'));
  assert.ok(connected.json.terminals.some((t) => t.comp === 'R1' && t.term === 'a'));
  assert.equal(c.netOfTerminal('VCM1.vcm').id, c.netOfTerminal('R1.a').id);
});

test('add component with --rot and --value', () => {
  const c = fresh();
  const res = runCommand(c, 'add resistor --at 400 0 --rot 90 --value 1k');
  assert.equal(res.json.rotation, 90);
  assert.equal(c.getComponent('R1').value, '1k');
});

test('add unknown type throws', () => {
  assert.throws(() => runCommand(fresh(), 'add bogus'), /unknown component type/);
});

test('move uses positional X Y (not --to flag)', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0');
  const res = runCommand(c, 'move R1 400 80');
  assert.equal(res.mutated, true);
  assert.deepEqual(res.json, { refdes: 'R1', x: 400, y: 80 });
  assert.equal(c.getComponent('R1').transform.y, 80);
});

test('move --to is not a supported flag (throws)', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0');
  assert.throws(() => runCommand(c, 'move R1 --to 400 80'), /unknown flag --to/);
});

test('move snaps to grid', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0');
  runCommand(c, 'move R1 433 127');
  assert.equal(c.getComponent('R1').transform.x, 440);
  assert.equal(c.getComponent('R1').transform.y, 120);
});

test('rotate defaults to +90 and wraps', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0');
  runCommand(c, 'rotate R1');
  assert.equal(c.getComponent('R1').transform.rotation, 90);
  runCommand(c, 'rotate R1 270');
  assert.equal(c.getComponent('R1').transform.rotation, 0);
});

test('rotating a routed-in component re-routes the net to the new terminal', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 0 0'); // R1 (b at 80,0)
  runCommand(c, 'add resistor --at 400 0'); // R2 (a at 320,0)
  runCommand(c, 'connect R1.b R2.a');
  const net = [...c.nets.values()][0];
  assert.equal(net.route[net.route.length - 1].x, 320);
  runCommand(c, 'rotate R2');
  assert.deepEqual(net.route[net.route.length - 1], c.getComponent('R2').terminalWorld('a'));
});

test('mirroring a routed-in component re-routes the net to the new terminal', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 0 0'); // R1 (b at 160,0)
  runCommand(c, 'add resistor --at 400 0'); // R2 (a at 400,0)
  runCommand(c, 'connect R1.b R2.a');
  const net = [...c.nets.values()][0];
  runCommand(c, 'mirror R2 x'); // a flips from (400,0) to (280,0)
  assert.deepEqual(net.route[net.route.length - 1], c.getComponent('R2').terminalWorld('a'));
});

test('mirroring an unrelated terminal preserves authored geometry on a net', () => {
  const c = fresh();
  c.addComponent('nmos', { refdes: 'M2', x: 40, y: -80, mirrorX: false, mirrorY: false });
  c.addComponent('nmos', { refdes: 'M3', x: 440, y: -80, mirrorX: true, mirrorY: false });
  c.addComponent('nmos', { refdes: 'M1', x: 240, y: 160, mirrorX: false, mirrorY: false });
  const net = c.connect('M2.s', 'M3.s', 'M1.d');

  // This is a deliberate, valid reroute with a lower centered junction. The
  // mirror changes M2.g only; M2.s remains at the same world point, so this
  // authored tail geometry must not be replaced by a fresh autoroute.
  net.branches = [
    [{ x: 40, y: 0 }, { x: 40, y: 120 }, { x: 240, y: 120 }],
    [{ x: 440, y: 0 }, { x: 440, y: 120 }, { x: 240, y: 120 }],
    [{ x: 240, y: 80 }, { x: 240, y: 120 }],
  ];
  net.route = net.branches[0].map((point) => ({ ...point }));
  net.junctions = [{ x: 240, y: 120 }];
  const before = net.branches.map((path) => path.map((point) => ({ ...point })));
  const sourceBefore = c.getComponent('M2').terminalWorld('s');

  runCommand(c, 'mirror M2 x');

  assert.deepEqual(c.getComponent('M2').terminalWorld('s'), sourceBefore, 'the connected source terminal did not move');
  assert.deepEqual(net.branches, before, 'the net geometry is preserved');
  assert.deepEqual(net.junctions, [{ x: 240, y: 120 }], 'the authored junction is preserved');
});

test('mirror command uses world axes after rotation', () => {
  const c = fresh();
  runCommand(c, 'add nmosb M1 --at 120 80 --rot 90');
  const comp = c.getComponent('M1');
  const before = Object.fromEntries(comp.worldTerminals().map((t) => [
    t.name,
    { x: t.x - comp.transform.x, y: t.y - comp.transform.y },
  ]));

  runCommand(c, 'mirror M1 x');
  for (const t of comp.worldTerminals()) {
    const actual = { x: t.x - comp.transform.x, y: t.y - comp.transform.y };
    const expected = { x: -before[t.name].x, y: before[t.name].y };
    assert.ok(Math.abs(actual.x - expected.x) < 1e-9, `${t.name} reflects x in world space`);
    assert.equal(actual.y, expected.y, `${t.name} keeps y in world space`);
  }
  runCommand(c, 'mirror M1 x');
  for (const t of comp.worldTerminals()) {
    assert.equal(t.x - comp.transform.x, before[t.name].x, `${t.name} returns to its original x`);
    assert.equal(t.y - comp.transform.y, before[t.name].y, `${t.name} returns to its original y`);
  }
});


test('move, rotate, and mirror report forced reroute failure instead of success', () => {
  for (const command of ['move R2 400 400', 'rotate R2', 'mirror R2 x']) {
    const c = fresh();
    runCommand(c, 'add resistor --at 0 0');
    runCommand(c, 'add resistor --at 400 0');
    runCommand(c, 'connect R1.b R2.a');
    const net = [...c.nets.values()][0];
    const beforeRoute = net.route.map((p) => ({ ...p }));
    const beforeTransform = { ...c.getComponent('R2').transform };
    const baseEnv = c._netEnv();
    c._netEnv = () => ({
      ...baseEnv,
      rects: [...baseEnv.rects, { x: 120, y: -2000, w: 320, h: 4000 }],
    });

    assert.throws(() => runCommand(c, command), /no clear route for the wire/);
    assert.deepEqual(c.getComponent('R2').transform, beforeTransform, `${command} rolls back the component`);
    assert.deepEqual(net.route, beforeRoute, `${command} preserves the prior route`);
  }
});

test('connect joins terminals into a net and names it', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0'); // R1
  runCommand(c, 'add resistor --at 400 120'); // R2
  const res = runCommand(c, 'connect R1.a R2.a --name rail');
  assert.equal(res.mutated, true);
  assert.equal(res.json.name, 'rail');
  assert.equal(res.json.terminals.length, 2);
  assert.equal(c.nets.size, 1);
});

test('adding a terminal to an existing net draws a real wire to it', () => {
  // Adding a terminal to an existing net must add a drawn branch, not only a
  // terminal reference.
  const c = fresh();
  runCommand(c, 'add resistor --at 0 0');    // R1: a=(0,0)   b=(160,0)
  runCommand(c, 'add resistor --at 200 0');  // R2: a=(200,0) b=(360,0)
  runCommand(c, 'add resistor --at 400 0');  // R3: a=(400,0) b=(560,0)
  runCommand(c, 'connect R1.b R2.a --name N1');

  const n1 = c.nets.get('N1');
  assert.equal(n1.terminals.length, 2);
  assert.equal(n1.length(), 40);

  runCommand(c, 'connect R1.b R3.a --name N1');

  assert.equal(n1.terminals.length, 3, 'R3.a should be in the net');
  assert.ok(n1.length() >= 240, `net length should grow to cover R3.a's wire (got ${n1.length()})`);

  // Save/reload must preserve the branch to the new terminal.
  const reloaded = Circuit.fromJSON(c.toJSON());
  const nets = [...reloaded.nets.values()].filter((net) => net.terminals.length === 3);
  assert.equal(nets.length, 1, 'reloaded circuit must still have the merged 3-terminal net');
  const r3 = nets[0];
  const r3a = reloaded.getComponent('R3').terminalWorld('a');
  const pathPoints = r3.pathPoints();
  const r3aReachable = pathPoints.some((p) => p.x === r3a.x && p.y === r3a.y);
  assert.ok(r3aReachable, 'R3.a must appear in some branch polyline after reload');
  // The full net length on reload must still cover all three terminals.
  assert.ok(r3.length() >= 240, `reloaded net length should still cover R3.a (got ${r3.length()})`);
});

test('connect with too few refs throws', () => {
  assert.throws(() => runCommand(fresh(), 'connect R1.a'), /usage: connect/);
});

test('net segment-rm deletes wire geometry through the agent command', () => {
  const c = smallCircuit();
  const net = [...c.nets.values()][0];
  net.branches = [[{ x: 0, y: 0 }, { x: 0, y: 80 }, { x: 160, y: 80 }, { x: 160, y: 0 }]];
  net.route = net.branches[0];
  const out = runCommand(c, 'net N1 segment-rm 0 2');
  assert.equal(out.mutated, true);
  assert.equal(c.nets.size, 2);
  assert.deepEqual(out.json, c.nets.get(net.id).toJSON());
});

test('net segment-rm reports a removed net as post-operation state', () => {
  const c = smallCircuit();
  const out = runCommand(c, 'net N1 segment-rm 0 1');
  assert.equal(out.mutated, true);
  assert.equal(c.nets.size, 0);
  assert.equal(out.json, null);
});

test('net drop reports the remaining net after removing one terminal', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 320 0');
  runCommand(c, 'add resistor R2 --at 720 0');
  const connected = runCommand(c, 'connect R1.b R2.a');
  const out = runCommand(c, `net ${connected.json.netId} drop R1.b`);
  assert.equal(out.mutated, true);
  assert.deepEqual(out.json, c.nets.get(connected.json.netId).toJSON());
  assert.deepEqual(out.json.terminals, [{ comp: 'R2', term: 'a' }]);
});

function crossCircuit() {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 80, y: -160 });
  c.addComponent('resistor', { refdes: 'R2', x: 320, y: 160 });
  c.addComponent('resistor', { refdes: 'R3', x: 320, y: -160 });
  c.addComponent('resistor', { refdes: 'R4', x: 80, y: 160 });
  return c;
}

test('cross creates two matched diagonal routes with one unsoldered central crossing', () => {
  const c = crossCircuit();
  const res = runCommand(c, 'cross R1.a R2.a R3.a R4.a');
  assert.equal(res.mutated, true);
  assert.equal(res.json.nets.length, 2);
  assert.equal(c.nets.size, 2);
  const nets = [...c.nets.values()];
  for (const net of nets) {
    assert.equal(net.allowDiagonal, true);
    assert.equal(net.paths().length, 1);
    assert.equal(net.paths()[0].length, 2);
    assert.notEqual(net.paths()[0][0].y, net.paths()[0][1].y);
  }
  assert.deepEqual(nets[0].terminals.map((t) => `${t.comp}.${t.term}`).sort(), ['R1.a', 'R2.a']);
  assert.deepEqual(nets[1].terminals.map((t) => `${t.comp}.${t.term}`).sort(), ['R3.a', 'R4.a']);
  assert.equal([...c.components.values()].filter((x) => x.type === 'solder').length, 0);
  const reloaded = Circuit.fromJSON(JSON.parse(JSON.stringify(c.toJSON())));
  assert.equal(reloaded.nets.size, 2);
  assert.deepEqual([...reloaded.nets.values()].map((net) => net.paths()), nets.map((net) => net.paths()));
});

test('cross is idempotent for the same fixed pair and refuses connected endpoints', () => {
  const c = crossCircuit();
  const first = runCommand(c, 'cross R1.a R2.a R3.a R4.a');
  const second = runCommand(c, 'cross R1.a R2.a R3.a R4.a');
  assert.equal(second.mutated, false);
  assert.match(second.text, /already exists/);
  assert.deepEqual(second.json.nets.map((net) => net.id), first.json.nets.map((net) => net.id));

  const other = crossCircuit();
  other.connect('R1.a', 'R2.a');
  assert.throws(() => runCommand(other, 'cross R1.a R2.a R3.a R4.a'), /a terminal in the list is already on a net/);
});

test('cross rejects non-rectangular or non-diagonal endpoint pairings', () => {
  const c = crossCircuit();
  assert.throws(() => runCommand(c, 'cross R1.a R3.a R2.a R4.a'), /cannot cross these terminals/);
  assert.equal(c.nets.size, 0);
});

test('a pin-attached diagonal stretches with its pin and restores when moved back', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 480, y: 320 });
  const net = c.wireDirectTo('R1.b', 'R2.a');
  const before = net.paths();
  assert.equal(net.allowDiagonal, true);
  runCommand(c, 'move R1 0 40');
  assert.deepEqual(net.paths(), [[{ x: 80, y: 40 }, { x: 400, y: 320 }]], 'the diagonal end follows the pin');
  runCommand(c, 'move R1 0 0');
  assert.deepEqual(net.paths(), before);
});

test('list renders component rows', () => {
  const c = fresh();
  runCommand(c, 'add resistor --at 400 0');
  const res = runCommand(c, 'list');
  assert.ok(res.text.includes('R1'));
});

test('eval reports quality of a small circuit', () => {
  const c = fresh();
  runCommand(c, 'add supply SUPPLY1 --at 400 0');
  runCommand(c, 'add resistor R1 --at 400 80');
  runCommand(c, 'add ground GROUND1 --at 400 200');
  runCommand(c, 'connect SUPPLY1.p R1.a');
  runCommand(c, 'connect R1.b GROUND1.gnd');
  const res = runCommand(c, 'eval');
  const rep = res.json;
  assert.equal(rep.unconnectedTerminals.length, 0, JSON.stringify(rep.unconnectedTerminals));
  assert.equal(rep.overlappingBBoxes.length, 0);
  assert.equal(rep.gridViolations.length, 0);
  assert.equal(rep.terminalCount, 4);
  assert.equal(rep.nets.length, 2);
});

test('netlabel commands add, rename, list, and remove physical net labels', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 320 0');
  runCommand(c, 'add resistor R2 --at 720 0');
  const connected = runCommand(c, 'connect R1.b R2.a --name SIG');
  const netId = connected.json.netId;
  const added = runCommand(c, `netlabel add ${netId} SIG_LABEL SIG 520 0`);
  assert.equal(added.json.netId, netId);
  assert.equal(c.labels.get('SIG_LABEL').text, 'SIG');
  runCommand(c, `netlabel rename SIG_LABEL OUT`);
  assert.equal(c.nets.get(netId).name, 'OUT');
  assert.throws(() => runCommand(c, `net ${netId} name "   "`), /cannot clear the name/);
  assert.match(runCommand(c, `netlabel list ${netId}`).text, /SIG_LABEL.*OUT/);
  runCommand(c, 'netlabel rm SIG_LABEL');
  assert.equal(c.labels.has('SIG_LABEL'), false);
  runCommand(c, `netlabel add ${netId} DROP_LABEL OUT 520 0`);
  runCommand(c, `net ${netId} drop R1.b`);
  runCommand(c, `net ${netId} drop R2.a`);
  assert.equal(c.nets.has(netId), false);
  assert.equal(c.labels.has('DROP_LABEL'), false);
});

test('netlabel aliases and annotation commands are cohesive and require coordinates', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 320 0');
  runCommand(c, 'add resistor R2 --at 720 0');
  const connected = runCommand(c, 'connect R1.b R2.a --name SIG');
  assert.throws(() => runCommand(c, `net-label add ${connected.json.netId} BAD`), /usage: netlabel add/);
  runCommand(c, `wire-label add ${connected.json.netId} L1 SIG 520 0`);
  runCommand(c, `net ${connected.json.netId} label add L2 SIG 520 0`);
  assert.equal(c.labels.get('L2').netId, connected.json.netId);
  runCommand(c, 'annotate add NOTE "free note" 80 80');
  assert.equal(c.labels.get('NOTE').text, 'free note');
  runCommand(c, 'label rename NOTE changed');
  runCommand(c, 'annotation move NOTE 120 120');
  assert.deepEqual(c.labels.get('NOTE').anchor, { x: 120, y: 120 });
  runCommand(c, 'label rm NOTE');
  assert.equal(c.labels.has('NOTE'), false);
});

test('annotation add can right-align text and its bbox to a shared edge', () => {
  const c = fresh();
  runCommand(c, 'annotation add CATEGORY Transistors 0 0 --align right --right-edge -240');
  const label = c.labels.get('CATEGORY');
  assert.equal(label.align, 'right');
  assert.equal(label.bbox().x + label.bbox().w, -240);
  assert.equal(label.textPos().anchor, 'end');
});

test('evaluation reports only live structured malformed net labels', () => {
  const c = fresh();
  const net = c.createWireNet({ name: 'SIG', route: [{ x: 0, y: 0 }, { x: 80, y: 0 }] });
  const label = c.addNetLabel(net, { id: 'SIG_LABEL', x: 40, y: 0 });
  label.setNetId('N404');
  const rep = evaluate(c);
  assert.equal(rep.netLabelIssues.length, 1);
  assert.deepEqual(rep.netLabelIssues[0], {
    labelId: 'SIG_LABEL', netId: 'N404', message: 'net label SIG_LABEL targets missing net N404',
  });
  assert.equal(rep.issues.find((issue) => issue.kind === 'malformed-net-label').labelId, 'SIG_LABEL');
  const loaded = Circuit.fromJSON({
    version: 2, grid: 40, components: [], nets: [],
    labels: [{ id: 'ORPHAN', text: 'SIG', netId: 'N404', owner: null, anchor: { x: 0, y: 0 } }],
  });
  assert.deepEqual(evaluate(loaded).netLabelIssues, []);
});

test('managed VCM-to-VCM routes escape upward and clear both bodies', () => {
  const c = fresh();
  runCommand(c, 'add vcm --at 0 0');
  runCommand(c, 'add vcm --at 240 0');
  const result = runCommand(c, 'connect VCM1.vcm VCM2.vcm');
  const net = c.nets.get(result.json.netId);
  const path = net.paths()[0];
  const first = c.getComponent('VCM1').terminalWorld('vcm');
  const last = c.getComponent('VCM2').terminalWorld('vcm');

  assert.deepEqual(path[0], first);
  assert.deepEqual(path[path.length - 1], last);
  assert.equal(path[1].x, first.x);
  assert.ok(path[1].y < first.y, 'source terminal leg escapes upward');
  assert.equal(path[path.length - 2].x, last.x);
  assert.ok(path[path.length - 2].y < last.y, 'target terminal leg escapes upward');
  assert.deepEqual(evaluate(c).wireThroughBBoxes, []);
});

test('inputs gives a multiplexer 2 to 8 inputs, keeps its wiring, and saves the count', () => {
  const c = fresh();
  runCommand(c, 'add mux U1 --at 0 0 --inputs 3');
  runCommand(c, 'add input A --at -400 -80');
  runCommand(c, 'add output Y --at 400 0');
  runCommand(c, 'connect A.p U1.a');
  runCommand(c, 'connect U1.y Y.p');
  assert.equal(runCommand(c, 'inputs U1').text, 'U1 has 3 inputs');
  const res = runCommand(c, 'inputs U1 6');
  assert.equal(res.mutated, true);
  assert.deepEqual(res.json, { refdes: 'U1', inputs: 6 });
  const u1 = c.getComponent('U1');
  // The output stays put; the inputs spread around it, still wired.
  assert.deepEqual(u1.terminalWorld('y'), { x: 80, y: 0 });
  assert.deepEqual(u1.terminalWorld('a'), { x: -80, y: -200 });
  assert.deepEqual(u1.terminalWorld('f'), { x: -80, y: 200 });
  const wired = (term) => c.netOfTerminal({ comp: 'U1', term })?.terminals.map((t) => `${t.comp}.${t.term}`).sort();
  assert.deepEqual(wired('a'), ['A.p', 'U1.a']);
  assert.deepEqual(wired('y'), ['U1.y', 'Y.p']);
  assert.deepEqual(evaluate(c).wireThroughBBoxes, []);
  // The count is saved with the part; two inputs, the default, is not written.
  const saved = c.toJSON();
  assert.equal(saved.components.find((part) => part.refdes === 'U1').inputs, 6);
  assert.equal(Circuit.fromJSON(saved).getComponent('U1').muxInputs, 6);
  runCommand(c, 'inputs U1 2');
  assert.equal(c.toJSON().components.find((part) => part.refdes === 'U1').inputs, undefined);
});

test('a file saved with the old mux2 type loads it as a mux, wired as it was', () => {
  const c = fresh();
  runCommand(c, 'add mux U1 --at 0 0');
  runCommand(c, 'add input A --at -400 -40');
  runCommand(c, 'connect A.p U1.a');
  const old = JSON.parse(JSON.stringify(c.toJSON()).replaceAll('"type":"mux"', '"type":"mux2"'));
  assert.equal(old.components.find((part) => part.refdes === 'U1').type, 'mux2');
  const loaded = Circuit.fromJSON(old);
  assert.equal(loaded.getComponent('U1').type, 'mux');
  assert.deepEqual(loaded.netOfTerminal({ comp: 'U1', term: 'a' }).terminals.map((t) => `${t.comp}.${t.term}`).sort(), ['A.p', 'U1.a']);
});

test('inputs refuses another part, a count out of range, and dropping a wired input', () => {
  const c = fresh();
  runCommand(c, 'add mux U1 --at 0 0 --inputs 4');
  runCommand(c, 'add resistor R1 --at 400 400');
  runCommand(c, 'add input D --at -400 120');
  runCommand(c, 'connect D.p U1.d');
  assert.throws(() => runCommand(c, 'inputs R1 3'), /R1 is not a multiplexer/);
  assert.throws(() => runCommand(c, 'inputs U1 9'), /2 to 8 inputs, not "9"/);
  assert.throws(() => runCommand(c, 'inputs U1 two'), /2 to 8 inputs/);
  assert.throws(() => runCommand(c, 'add resistor R2 --inputs 3'), /--inputs is for a multiplexer/);
  const before = JSON.stringify(c.toJSON());
  assert.throws(() => runCommand(c, 'inputs U1 3'), /U1\.d is wired/);
  assert.equal(JSON.stringify(c.toJSON()), before);
  assert.ok(commandHelp().includes('inputs <refdes> [2..8]'));
});

test('unknown command throws', () => {
  assert.throws(() => runCommand(fresh(), 'frobnicate'), /unknown command/);
});

test('command result includes json and mutated flags', () => {
  const c = fresh();
  const res = runCommand(c, 'add resistor --at 400 0');
  assert.equal(res.mutated, true);
  assert.ok(res.json);
  assert.strictEqual(typeof res.text, 'string');
});

test('evaluate() returns structured report keys', () => {
  const rep = evaluate(smallCircuit());
  for (const k of [
    'components',
    'terminalCount',
    'unconnectedTerminals',
    'nets',
    'overlappingBBoxes',
    'wireThroughBBoxes',
    'gridViolations',
    'netNameWarnings',
  ]) {
    assert.ok(k in rep, `report has key ${k}`);
  }
  assert.ok(Array.isArray(rep.nets));
  for (const n of rep.nets) {
    assert.ok('id' in n && 'name' in n && 'n' in n && 'length' in n);
  }
});
test('evaluate reports merged net name warnings without making them errors', () => {
  const c = fresh();
  c.createWireNet({ name: 'A', route: [{ x: 0, y: 0 }, { x: 40, y: 0 }] });
  c.createWireNet({ name: 'B', route: [{ x: 40, y: 0 }, { x: 80, y: 0 }] });
  c.reconnectCoincidentNets();
  const rep = evaluate(c);
  assert.equal(rep.netNameWarnings.length, 1);
  assert.equal(rep.ok, true);
  assert.match(runCommand(c, 'eval').text, /net name conflicts/);
});

test('evaluate() reports a clean wired circuit with expected metrics', () => {
  const rep = evaluate(smallCircuit());
  assert.equal(rep.components.length, 2);
  assert.equal(rep.terminalCount, 4);
  assert.equal(rep.unconnectedTerminals.length, 2);
  assert.equal(rep.nets.length, 1);
  assert.deepEqual(rep.overlappingBBoxes, []);
  assert.deepEqual(rep.wireThroughBBoxes, []);
  assert.deepEqual(rep.gridViolations, []);
});

test('svg command returns SVG via json when no file I/O', () => {
  const c = smallCircuit();
  const res = runCommand(c, 'svg');
  assert.ok(res.json.svg.startsWith('<svg'));
});

test('evaluate flags a wire drilling through its own source body', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 720, y: 0 });
  const net = c.connect('R1.a', 'R2.b');
  // straight line leaving pin "a" right through R1's body
  net.route = [{ x: 240, y: 0 }, { x: 800, y: 0 }];
  const rep = evaluate(c);
  assert.ok(rep.wireThroughBBoxes.length >= 1, 'through-own-pin drill is a violation');
  assert.match(rep.wireThroughBBoxes.join('\n'), /through R1\(resistor\) bbox/);
  // same pins but routed over the top boundary hugs exactly y=-40 (legal)
  c.nets.get(net.id).route = [{ x: 240, y: 0 }, { x: 240, y: -40 }, { x: 800, y: -40 }, { x: 800, y: 0 }];
  const rep2 = evaluate(c);
  assert.deepEqual(rep2.wireThroughBBoxes, [], 'boundary-hugging route is clean');
});
test('cross draws an X between two mirrored pairs that already have wires, and refuses with no room', () => {
  const pair = (gap) => {
    const c = new Circuit();
    for (const line of ['add nmos M1 --at -480 400', 'add nmos M2 --at -160 400 --mirrorX', 'add nmos M3 --at 160 400', 'add nmos M4 --at 480 400 --mirrorX',
      `add resistor R1 --at -480 ${gap} --rot 90`, `add resistor R2 --at 480 ${gap} --rot 90`, 'connect R1.b M1.d', 'connect R2.b M4.d']) runCommand(c, line);
    return c;
  };
  const c = pair(0);
  runCommand(c, 'cross M3.d M1.d M2.d M4.d');
  assert.equal(c.netOfTerminal('M3.d'), c.netOfTerminal('R1.b'));
  assert.equal(c.netOfTerminal('M2.d'), c.netOfTerminal('R2.b'));
  assert.notEqual(c.netOfTerminal('M3.d'), c.netOfTerminal('M2.d'));
  assert.deepEqual(evaluate(c).issues.filter((issue) => issue.kind !== 'unconnected-terminal'), []);
  assert.throws(() => runCommand(c, 'cross M3.d M1.d M2.d M4.d'), /already connected/);
  // Rows at the usual distance: 4 cells wide, and 2 cells high.
  const usual = pair(80);
  runCommand(usual, 'cross M3.d M1.d M2.d M4.d');
  const [from, to] = usual.netOfTerminal('M3.d').paths().flatMap((path) => path.slice(1).map((p, i) => [path[i], p])).find(([p, q]) => p.x !== q.x && p.y !== q.y);
  assert.deepEqual([Math.abs(from.x - to.x), Math.abs(from.y - to.y)], [160, 80]);
  const tight = pair(200);
  const before = JSON.stringify(tight);
  assert.throws(() => runCommand(tight, 'cross M3.d M1.d M2.d M4.d'), /no room for the X/);
  assert.equal(JSON.stringify(tight), before);
  assert.throws(() => runCommand(pair(0), 'cross M3.d M1.d M2.d M4.g'), /mirror image/);
});

test('add --mirrorX swaps left and right after a turn too', () => {
  const pins = (options) => {
    const c = new Circuit();
    runCommand(c, `add resistor R1 --at 0 0 ${options}`);
    return [c.getComponent('R1').terminalWorld('a'), c.labelOf('R1').anchorWorld()];
  };
  const [pin, name] = pins('--rot 90');
  assert.deepEqual(pins('--rot 90 --mirrorX'), [pin, { x: -name.x, y: name.y }]);
  assert.deepEqual(pins('--rot 90 --mirrorY'), [{ x: pin.x, y: -pin.y }, name]);
});

test('evaluate accepts a two-gate bulk MOS bus crossing the participating bodies', () => {
  const c = fresh();
  c.addComponent('pmosb', { refdes: 'M1', x: 0, y: 0, mirrorY: false });
  c.addComponent('pmosb', { refdes: 'M2', x: 400, y: 0, mirrorY: false });
  const net = c.connect('M1.g', 'M2.g');
  net.route = [{ x: -120, y: 0 }, { x: 280, y: 0 }];
  assert.deepEqual(evaluate(c).wireThroughBBoxes, []);
});


test('evaluate allows fixed diagonals but reports diagonal body drills', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 720, y: 400 });
  c.wireDirectTo('R1.a', 'R2.a', [], { fixed: true });
  const rep = evaluate(c);
  assert.deepEqual(rep.diagonalWireSegments, []);
  assert.ok(rep.wireThroughBBoxes.some((x) => x.includes('through R1(resistor) bbox')));
});

test('automatic routing rejects blocked paths while explicit orthogonal waypoints remain reportable', () => {
  const auto = fresh();
  auto.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  auto.addComponent('resistor', { refdes: 'R2', x: 720, y: 0 });
  auto._netEnv = () => ({
    rects: [{ x: -10000, y: -10000, w: 20000, h: 20000 }],
    pins: new Map(), wires: [], labelRects: [],
  });
  assert.throws(() => auto.wireTo('R1.a', auto.getComponent('R2').terminalWorld('a')), /no clear route for the wire/);

  const explicit = fresh();
  explicit.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  explicit.addComponent('resistor', { refdes: 'R2', x: 720, y: 0 });
  const net = explicit.wireTo(
    'R1.a', explicit.getComponent('R2').terminalWorld('a'),
    [{ x: 320, y: 0 }], { routeStyle: 'orthogonal' },
  );
  assert.equal(net.allowDiagonal, false);
  assert.ok(evaluate(explicit).wireThroughBBoxes.some((x) => x.includes('through R1(resistor) bbox')));
});

test('explicit diagonal waypoints preserve body drills for Check to report', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 720, y: 400 });
  const net = c.wireTo(
    'R1.a', c.getComponent('R2').terminalWorld('a'),
    [{ x: 200, y: -80 }, { x: 440, y: 80 }], { routeStyle: 'diagonal' },
  );
  assert.equal(net.allowDiagonal, true);
  assert.ok(net.paths().some((path) => path.some((p, i) => i > 0 && p.x !== path[i - 1].x && p.y !== path[i - 1].y)));
  assert.ok(evaluate(c).wireThroughBBoxes.some((x) => x.includes('through R1(resistor) bbox')));
});

test('evaluate reports positive-span diagonal overlap between distinct nets', () => {
  const c = fresh();
  c.createWireNet({ allowDiagonal: true, branches: [[{ x: 0, y: 0 }, { x: 400, y: 400 }]] });
  c.createWireNet({ allowDiagonal: true, branches: [[{ x: 200, y: 200 }, { x: 600, y: 600 }]] });
  const rep = evaluate(c);
  assert.equal(rep.diagonalWireSegments.length, 0);
  assert.equal(rep.crossNetOverlaps.length, 1);
  assert.deepEqual(rep.crossNetOverlaps[0], {
    key: 'N1:0:1',
    otherKey: 'N2:0:1',
    x0: 200,
    y0: 200,
    x1: 400,
    y1: 400,
  });
  assert.ok(rep.issues.some((issue) => issue.kind === 'cross-net-overlap'));
});

test('evaluate() emits machine-usable issues for component overlap and dangling pins', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 40, y: 0 });

  const rep = evaluate(c);
  const overlap = rep.issues.find((issue) => issue.kind === 'component-overlap');
  const dangling = rep.issues.find((issue) => issue.kind === 'unconnected-terminal');
  assert.equal(rep.ok, false);
  assert.deepEqual(overlap.refs, ['R1', 'R2']);
  assert.equal(overlap.severity, 'error');
  assert.ok(overlap.points.length === 2);
  assert.deepEqual(dangling.refs, ['R1.a']);
  assert.deepEqual(dangling.points, [{ x: -80, y: 0 }]);
});

test('eval does not pass a managed wire through a component bbox', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 320, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 720, y: 0 });
  const net = c.connect('R1.a', 'R2.b');
  net.route = [{ x: 240, y: 0 }, { x: 800, y: 0 }];

  const res = runCommand(c, 'eval');
  assert.equal(res.json.ok, false);
  assert.ok(res.json.issues.some((issue) => issue.kind === 'wire-through-body'));
  assert.match(res.text, /wires through bboxes/);
  assert.doesNotMatch(res.text, /no dangling terminals, no bbox overlaps, all on grid/);
});

test('eval does not pass a managed diagonal wire', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addComponent('resistor', { refdes: 'R2', x: 400, y: 400 });
  const net = c.connect('R1.b', 'R2.a');
  net.route = [{ x: 80, y: 0 }, { x: 320, y: 400 }];

  const res = runCommand(c, 'eval');
  const diagonal = res.json.issues.find((issue) => issue.kind === 'managed-diagonal');
  assert.equal(res.json.ok, false);
  assert.equal(diagonal.severity, 'error');
  assert.deepEqual(diagonal.points, [{ x: 80, y: 0 }, { x: 320, y: 400 }]);
  assert.match(res.text, /managed diagonal wires/);
  assert.doesNotMatch(res.text, /no dangling terminals, no bbox overlaps, all on grid/);
});

test('evaluate reports free and owned label/component overlaps', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addLabel({ id: 'Lfree', text: 'VIN', x: 0, y: 0 });
  c.addComponent('nmos', { refdes: 'M1', x: 400, y: 0 });
  const owned = c.labelOf('M1');
  owned.offset = { x: 0, y: 0 }; // deliberately overlap the parent component

  const res = runCommand(c, 'eval');
  const rep = res.json;
  const issues = rep.issues.filter((entry) => entry.kind === 'label-component-overlap');
  assert.equal(rep.ok, false);
  assert.deepEqual(rep.labelComponentOverlaps.length, 2);
  assert.deepEqual(issues.map((entry) => entry.refs), [['Lfree', 'R1'], [owned.id, 'M1']]);
  assert.ok(issues.every((entry) => entry.severity === 'error'));
  assert.ok(issues.every((entry) => entry.points.length === 2));
  assert.match(res.text, /label-component overlaps/);
});

test('evaluate ignores visual arrow and box annotations', () => {
  const c = fresh();
  c.addComponent('resistor', { refdes: 'R1', x: 0, y: 0 });
  c.addAnnotation('box', { id: 'B1', x: -80, y: -40, end: { x: 80, y: 40 } });
  c.addAnnotation('arrow', { id: 'A1', x: -120, y: 0, end: { x: 120, y: 0 } });

  const rep = evaluate(c);
  assert.equal(rep.labelComponentOverlaps.length, 0);
  assert.equal(rep.labelOverlaps.length, 0);
  assert.equal(rep.issues.some((issue) => issue.labelId === 'B1' || issue.labelId === 'A1'), false);
});

test('evaluate reports a label touching a part\'s strokes, not one in an empty corner of it', () => {
  const c = fresh();
  c.addComponent('nmos', { refdes: 'M1', x: 400, y: 0 });
  // Above the gate lead, left of the gate plate: inside the outline, touching nothing.
  const corner = c.addLabel({ id: 'CORNER', text: 'V', x: 290, y: -60 });
  assert.ok(rectsOverlap(corner.inkRect(), c.getComponent('M1').inkRectWorld()));
  assert.equal(runCommand(c, 'eval').json.labelComponentOverlaps.length, 0);
  // On the gate lead itself.
  corner.moveTo(290, 0);
  const rep = runCommand(c, 'eval').json;
  assert.equal(rep.labelComponentOverlaps.length, 1);
  assert.deepEqual(rep.issues.find((entry) => entry.kind === 'label-component-overlap').refs, ['CORNER', 'M1']);
});

test('evaluate reports labels whose text overlaps, not merely their boxes', () => {
  const c = fresh();
  // Boxes overlap, but the single letters stand clear of each other.
  c.addLabel({ id: 'L1', text: 'A', x: 0, y: 0 });
  c.addLabel({ id: 'L2', text: 'B', x: 40, y: 0 });
  assert.ok(rectsOverlap(c.labels.get('L1').bbox(), c.labels.get('L2').bbox()));
  assert.equal(runCommand(c, 'eval').json.labelOverlaps.length, 0);

  c.labels.get('L2').setText('BBBB');
  const res = runCommand(c, 'eval');
  const rep = res.json;
  const issue = rep.issues.find((entry) => entry.kind === 'label-overlap');
  assert.equal(rep.ok, false);
  assert.equal(rep.labelOverlaps.length, 1);
  assert.deepEqual(issue.refs, ['L1', 'L2']);
  assert.equal(issue.severity, 'error');
  const [a, b] = [c.labels.get('L1').inkRect(), c.labels.get('L2').inkRect()];
  assert.deepEqual(issue.points, [
    { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) },
    { x: Math.min(a.x + a.w, b.x + b.w), y: Math.min(a.y + a.h, b.y + b.h) },
  ]);
  assert.match(res.text, /label overlaps/);
});

test('beat commands add, edit, list, and draw presentation steps', () => {
  const circuit = new Circuit();
  for (const line of ['add resistor R1 --at 0 0', 'add switch_open S1 --at 400 0', 'connect R1.b S1.a']) runCommand(circuit, line);
  assert.equal(runCommand(circuit, 'beat list').text, '(no beats)');
  assert.throws(() => runCommand(circuit, 'beat hide 1 R1'), /there are no beats/);
  runCommand(circuit, 'beat add Bias');
  runCommand(circuit, 'beat add');
  assert.equal(runCommand(circuit, 'beat add Phase --after 1').json.index, 2);
  runCommand(circuit, 'beat hide 1 S1');
  runCommand(circuit, 'beat show 2 S1');
  runCommand(circuit, 'beat switch 3 S1 closed');
  runCommand(circuit, 'beat dim 3 R1');
  assert.deepEqual(circuit.toJSON().beats[2].dim, ['R1']);
  assert.throws(() => runCommand(circuit, 'beat dim 3'), /usage: beat dim/);
  runCommand(circuit, 'beat rename 3 Closed');
  assert.equal(runCommand(circuit, 'beat list').text.split('\n').length, 3);
  assert.deepEqual(circuit.toJSON().beats.map((beat) => beat.name), ['Bias', 'Phase', 'Closed']);
  // Hidden in beat 1 and shown from 2: a leading show says both.
  assert.match(runCommand(circuit, 'beat list').text, /2 · Phase\s+show S1/);
  assert.ok(!runCommand(circuit, 'svg --beat 1').json.svg.includes('data-ref="S1"'));
  assert.ok(runCommand(circuit, 'svg --beat 3').json.svg.includes('-19.16'), 'closed blade in beat 3');
  runCommand(circuit, 'beat move 3 1');
  assert.deepEqual(circuit.toJSON().beats.map((beat) => beat.name), ['Closed', 'Bias', 'Phase']);
  runCommand(circuit, 'beat rm 1');
  assert.equal(circuit.beats.length, 2);
  assert.throws(() => runCommand(circuit, 'beat rm 5'), /no beat 5/);
  assert.throws(() => runCommand(circuit, 'beat switch 1 R1 closed'), /not a switch/);
  assert.throws(() => runCommand(circuit, 'beat phases'), /no switch has a phase/);
  runCommand(circuit, 'value S1 $\\phi_1$');
  assert.deepEqual(runCommand(circuit, 'beat phases --after 1').json, { index: 2, count: 1 });
  assert.equal(circuit.beats[1].name, '$\\phi_1$');
  // --replace makes the phase beats the only beats.
  assert.deepEqual(runCommand(circuit, 'beat phases --replace').json, { index: 1, count: 1 });
  assert.deepEqual(circuit.beats.map((beat) => beat.name), ['$\\phi_1$']);
  assert.throws(() => runCommand(circuit, 'beat phases --replace --after 1'), /do not go together/);
  runCommand(circuit, 'value S1 S1');
  runCommand(circuit, 'switch S1 closed');
  assert.equal(circuit.components.get('S1').type, 'switch_closed');
  assert.throws(() => runCommand(circuit, 'switch R1 open'), /not a switch/);
});

test('find lists matching texts and replace renames them through their roles', () => {
  const c = fresh();
  runCommand(c, 'add switch_open S1 --at 0 0');
  runCommand(c, 'value S1 phi1');
  runCommand(c, 'label add "Phi1 closes first" 0 400');
  const found = runCommand(c, 'find phi1');
  assert.deepEqual(found.json.map((entry) => entry.role), ['switch', 'text']);
  assert.deepEqual(runCommand(c, 'find phi1 --case').json.map((entry) => entry.role), ['switch']);
  const replaced = runCommand(c, 'replace "phi1" "ck"');
  assert.equal(replaced.mutated, true);
  assert.match(replaced.text, /replaced 2 texts/);
  assert.equal(c.getComponent('S1').value, 'ck');
  assert.equal(runCommand(c, 'replace nothing-here x').mutated, false);
  assert.throws(() => runCommand(c, 'replace onlyone'), /usage: replace/);
  assert.match(commandHelp(), /replace FIND WITH/);
});

test('find and replace take --regex, and look through markup without it', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'label add "R_{1} = 10 k" 0 400');
  assert.deepEqual(runCommand(c, 'find R1').json.map((entry) => entry.text).sort(), ['R_{1}', 'R_{1} = 10 k']);
  assert.deepEqual(runCommand(c, 'find "\\d+ k" --regex').json.map((entry) => entry.role), ['text']);
  const replaced = runCommand(c, 'replace "(\\d+) k" "$1 kΩ" --regex');
  assert.match(replaced.text, /text "R_\{1\} = 10 k" -> "R_\{1\} = 10 kΩ"/);
  assert.throws(() => runCommand(c, 'find "(" --regex'), /invalid pattern/);
  assert.match(commandHelp(), /find TEXT \[--case\] \[--regex\]/);
});

test('replace refuses a duplicate part name without changing anything', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'add resistor R2 --at 400 0');
  const before = JSON.stringify(c.toJSON());
  assert.throws(() => runCommand(c, 'replace R_{1} R_{2}'), /changed nothing/);
  assert.equal(JSON.stringify(c.toJSON()), before);
});

test('link and unlink name the design a part stands for', () => {
  const c = new Circuit();
  runCommand(c, 'add opamp OA1 --at 0 0');
  assert.match(runCommand(c, 'link OA1 two stage').text, /OA1 links to two stage/);
  assert.equal(c.components.get('OA1').link, 'two stage');
  assert.match(runCommand(c, 'unlink OA1').text, /unlinked/);
  assert.equal(c.components.get('OA1').link, null);
  assert.throws(() => runCommand(c, 'link NOPE amp'), /NOPE/);
});

test('annotation bend bends a two-point arrow through a point, straightens it on the line or by off, and is saved', () => {
  const circuit = new Circuit();
  const arrow = circuit.addAnnotation('arrow', { points: [{ x: 0, y: 0 }, { x: 0, y: 160 }] });
  const bent = runCommand(circuit, `annotation bend ${arrow.id} 40 80`);
  assert.equal(bent.text, `${arrow.id}: bent through 40,80`);
  assert.deepEqual(arrow.points, [{ x: 0, y: 0 }, { x: 40, y: 80 }, { x: 0, y: 160 }]);
  assert.equal(arrow.isBent(), true);
  // Saved and read back bent; its bounds take in the bow.
  const back = Circuit.fromJSON(JSON.parse(JSON.stringify(circuit.toJSON()))).labels.get(arrow.id);
  assert.equal(back.isBent(), true);
  assert.ok(back.bbox().w >= 40);
  // Off the grid, the nearest grid point; on the line, straight.
  runCommand(circuit, `annotation bend ${arrow.id} -50 70`);
  assert.deepEqual(arrow.points[1], { x: -40, y: 80 });
  assert.equal(runCommand(circuit, `annotation bend ${arrow.id} 0 120`).text, `${arrow.id}: straight`);
  assert.deepEqual(arrow.points, [{ x: 0, y: 0 }, { x: 0, y: 160 }]);
  assert.equal('bent' in arrow.toJSON(), false);
  runCommand(circuit, `annotation bend ${arrow.id} 40 80`);
  assert.equal(runCommand(circuit, `annotation bend ${arrow.id} off`).text, `${arrow.id}: straight`);
  assert.equal(arrow.isBent(), false);
});

test('annotation bend refuses a polyline, a curved timing arrow, and a bad point', () => {
  const circuit = new Circuit();
  const line = circuit.addAnnotation('line', { points: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 80 }] });
  assert.throws(() => runCommand(circuit, `annotation bend ${line.id} 40 40`), /only a straight two-point line or arrow bends/);
  const curved = circuit.addAnnotation('arrow', { points: [{ x: 0, y: 200 }, { x: 160, y: 280 }], curve: true });
  assert.throws(() => runCommand(circuit, `annotation bend ${curved.id} 80 200`), /cannot bend/);
  const arrow = circuit.addAnnotation('arrow', { points: [{ x: 0, y: 400 }, { x: 160, y: 400 }] });
  assert.throws(() => runCommand(circuit, `annotation bend ${arrow.id} 40`), /usage: annotation bend/);
  assert.throws(() => runCommand(circuit, 'annotation bend nothing 0 0'), /unknown line or arrow/);
  assert.equal(arrow.isBent(), false);
});

test('a bent arrow left with other than three points, a vertex removed, draws straight', () => {
  const circuit = new Circuit();
  const arrow = circuit.addAnnotation('arrow', { points: [{ x: 0, y: 0 }, { x: 0, y: 160 }] });
  arrow.bendTo(80, 80);
  assert.equal(arrow.removeVertex(1), true);
  assert.equal(arrow.isBent(), false);
  assert.equal(arrow.canBend(), true);
  assert.equal('bent' in arrow.toJSON(), false);
});

test('a part named with markup keeps it as its label, its plain form the refdes, and answers to either', () => {
  const c = fresh();
  assert.match(runCommand(c, 'add current_source I_{BIAS} --at 0 0').text, /^added IBIAS /);
  assert.equal(c.labelOf('IBIAS').text, 'I_{BIAS}');
  // Rename: the markup goes on the label, also when the refdes stays the same.
  runCommand(c, 'add resistor R1 --at 400 0');
  assert.match(runCommand(c, 'rename R1 R_{LOAD}').text, /renamed R1 -> RLOAD \(label R_\{LOAD\}\)/);
  assert.equal(c.labelOf('RLOAD').text, 'R_{LOAD}');
  runCommand(c, 'add resistor RD --at 800 0');
  runCommand(c, 'rename RD R_{D}');
  assert.equal(c.labelOf('RD').text, 'R_{D}');
  // The markup form addresses the part in other commands.
  runCommand(c, 'connect I_{BIAS}.a R_{LOAD}.a');
  assert.deepEqual(c.netOfTerminal('IBIAS.a').terminals.map((t) => `${t.comp}.${t.term}`).sort(), ['IBIAS.a', 'RLOAD.a']);
  assert.throws(() => runCommand(c, 'rename RD'), /usage: rename/);
  assert.throws(() => runCommand(c, 'rename RD R_{LOAD}'), /already in use/);
});

test('netlabel add --side and netlabel move place a net label along its wire and on either side', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'add resistor R2 --at 480 0');
  runCommand(c, 'connect R1.b R2.a --name V_{MID}');
  const net = c.netOfTerminal('R1.b');
  const added = runCommand(c, `netlabel add ${net.id} L1 V_{MID} 160 0 --side below`);
  assert.equal(added.json.netSide, 'below');
  const moved = runCommand(c, 'netlabel move L1 240 0 --side above');
  assert.match(moved.text, /moved net label L1 \(V_\{MID\}\) to \(240,0\), above its wire/);
  const label = c.labels.get('L1');
  assert.deepEqual([label.anchorWorld().x, label.anchorWorld().y, label.netSide], [240, 0, 'above']);
  // Off its wire, or a side that is no side, is refused and changes nothing.
  assert.throws(() => runCommand(c, 'netlabel move L1 240 400'), /must touch its net's wire/);
  assert.throws(() => runCommand(c, 'netlabel move L1 240 0 --side under'), /--side is above, below, left, right/);
  assert.deepEqual([label.anchorWorld().x, label.anchorWorld().y, label.netSide], [240, 0, 'above']);
});

test('net segment-move slides a run sideways, carrying its junction; refuses an overlap; says where it stopped', () => {
  const c = fresh();
  for (const line of ['add pmos M3 --at 0 -480', 'add nmos M1 --at 0 -160', 'add nmos M4 --at 0 160', 'add nmos M2 --at 360 160',
    'connect M3.d M1.d M2.g --name X', 'connect M1.s M4.d M2.d --name OUT']) runCommand(c, line);
  const x = c.netOfTerminal('M2.g');
  // The router taps the M3-M1 trunk at its middle. The tap moves away and
  // back, the trunk's branches with it.
  assert.match(runCommand(c, `net ${x.id} segment-move 40 -320 -280`).text, /to -280$/);
  assert.deepEqual(c.nets.get(x.id).junctions, [{ x: 0, y: -280 }]);
  assert.match(runCommand(c, `net ${x.id} segment-move 40 -280 -320`).text, /horizontal run of N\d+ from y=-280 to -320$/);
  assert.deepEqual(c.nets.get(x.id).junctions, [{ x: 0, y: -320 }]);
  assert.match(runCommand(c, `net ${x.id} segment-move 120 0 160`).text, /vertical run of N\d+ from x=120 to 160$/);
  const moved = JSON.stringify(c.nets.get(x.id).branches);
  assert.equal(moved, JSON.stringify([[{ x: 0, y: -240 }, { x: 0, y: -320 }], [{ x: 0, y: -320 }, { x: 0, y: -400 }], [{ x: 240, y: 160 }, { x: 160, y: 160 }, { x: 160, y: -320 }, { x: 0, y: -320 }]]));
  // Onto the other net: refused, nothing changed.
  assert.throws(() => runCommand(c, `net ${x.id} segment-move 160 0 -40`), /overlaps net/);
  assert.equal(JSON.stringify(c.nets.get(x.id).branches), moved);
  assert.match(runCommand(c, `net ${x.id} segment-move 160 0 400`).text, /to 240 \(as far as it goes toward 400/);
  assert.throws(() => runCommand(c, `net ${x.id} segment-move 1000 1000 0`), /no straight segment/);
  assert.throws(() => runCommand(c, `net ${x.id} segment-move 1 2`), /usage: net <id> segment-move/);
});

test('connect REF.TERM --at X Y --via draws a wire through the given points, joining a wire it ends on', () => {
  const c = fresh();
  runCommand(c, 'add resistor R1 --at 0 0');
  runCommand(c, 'add resistor R2 --at 400 0');
  runCommand(c, 'add resistor R3 --at 0 400');
  runCommand(c, 'connect R1.b R2.a --name N_{A}');
  // From R3.b, over the top and into the R1-R2 wire at (160,0).
  const done = runCommand(c, 'connect R3.b --at 160 0 --via 160,400');
  assert.equal(done.mutated, true);
  const net = c.netOfTerminal('R3.b');
  assert.equal(net, c.netOfTerminal('R1.b'));
  assert.ok(net.paths().some((path) => path.some((p) => p.x === 160 && p.y === 400)), JSON.stringify(net.paths()));
  assert.throws(() => runCommand(c, 'connect R3.a --at 160 0 --via 1,2,3'), /--via takes X,Y points/);
  assert.throws(() => runCommand(c, 'connect R3.a R1.a --at 0 0'), /usage: connect REF.TERM --at X Y/);
});
