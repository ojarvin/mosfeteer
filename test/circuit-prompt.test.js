import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { drawingHints } from '../src/core/drawing-quality.js';
import { evaluate, runCommand } from '../src/core/commands.js';
import { analyzeLogic } from '../src/core/analysis/logic.js';
import { symbolTypeNames } from '../src/core/components/index.js';
import { BLOCK_DIAGRAM_EXAMPLE, CROSS_EXAMPLE, LOGIC_EXAMPLE, OPAMP_EXAMPLE, SYSTEM_DIAGRAM_EXAMPLE, TWO_PATHS_EXAMPLE, TRANSISTOR_EXAMPLE, X_EXAMPLE, circuitCorrectionPrompt, circuitFingerprint, circuitPrompt, readCircuitAnswer, trialCircuitAnswer } from '../src/core/circuit-prompt.js';
import { markedBlock, textFingerprint, withoutFence } from '../src/core/ai-exchange.js';
import { notesFingerprint, notesPrompt } from '../src/core/notes-prompt.js';

const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line));

test('an answer with a wire that ends in space gets a problem', () => {
  const circuit = new Circuit();
  const text = answer(circuitFingerprint(circuit), ['add resistor R1 --at 0 0', 'add resistor R2 --at 400 0', 'connect R1.b R2.a', 'connect R1.a --at -120 200 --via -120,0']);
  const tried = trialCircuitAnswer(circuit, readCircuitAnswer(text));
  assert.ok(tried.problems.some((problem) => /wire from R1\.a ends at \(-120,200\)/.test(problem)), tried.problems.join('\n'));
});

test('the cross-coupled example is symmetrical, and each of its nets is one net', () => {
  assert.ok(circuitPrompt(new Circuit(), { request: 'x' }).includes(CROSS_EXAMPLE));
  const circuit = new Circuit();
  run(circuit, ...CROSS_EXAMPLE.split('\n'));
  const pins = (ref) => circuit.netOfTerminal(ref).terminals.map(({ comp, term }) => `${comp}.${term}`).sort().join(' ');
  assert.equal(pins('VOUTN.p'), 'M3.d M4.g M5.d M6.g VOUTN.p');
  assert.equal(pins('VOUTP.p'), 'M3.g M4.d M5.g M6.d VOUTP.p');
  assert.deepEqual(circuit.openWireEnds(), []);
  assert.deepEqual(evaluate(circuit).issues.filter((issue) => !/M\d\.s/.test(issue.message)), []);
  const dots = (ref) => circuit.netOfTerminal(ref).junctions.map(({ x, y }) => `${Math.abs(x)},${Math.abs(y - 160)}`).sort();
  assert.deepEqual(dots('VOUTN.p'), dots('VOUTP.p'));
});

test('the example with an X draws a square on the center line, and one net on each side', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'x' });
  assert.ok(prompt.includes(X_EXAMPLE));
  assert.match(prompt, /cross A1 A2 B1 B2/);
  const circuit = new Circuit();
  run(circuit, ...X_EXAMPLE.split('\n'));
  const pins = (ref) => circuit.netOfTerminal(ref).terminals.map(({ comp, term }) => `${comp}.${term}`).sort().join(' ');
  assert.equal(pins('VOUTN.p'), 'M1.d M2.g R1.b VOUTN.p');
  assert.equal(pins('VOUTP.p'), 'M1.g M2.d R2.b VOUTP.p');
  const diagonals = [...circuit.nets.values()].flatMap((net) => net.paths().flatMap((path) => path.slice(1).map((p, i) => [path[i], p])))
    .filter(([a, b]) => a.x !== b.x && a.y !== b.y);
  assert.equal(diagonals.length, 2);
  for (const [a, b] of diagonals) {
    assert.equal(a.x + b.x, 0);
    assert.deepEqual([Math.abs(a.x - b.x), Math.abs(a.y - b.y)], [160, 160]);
  }
  assert.deepEqual(circuit.openWireEnds(), []);
  assert.deepEqual(evaluate(circuit).issues.filter((issue) => !/M\d\.s|R\d\.a/.test(issue.message)), []);
});

test('a switch shows a phase with a subscript', () => {
  const circuit = new Circuit();
  const line = circuitPrompt(circuit, { request: 'x' }).match(/add switch_open S1 --at X Y --value \S+?(?=\.)/)[0].replace('X Y', '0 0');
  run(circuit, line);
  assert.equal(circuit.labelOf('S1').text, '$\\varphi_1$');
  assert.equal(circuit.labelOf('S1').math, true);
  // Its box does not reach the switch, before a browser measures it too.
  assert.deepEqual(evaluate(circuit).issues.filter((issue) => issue.kind === 'label-component-overlap'), []);
});

test('stub gives pins a short wire with one name, joined by that name to the port', () => {
  const circuit = new Circuit();
  run(circuit, 'add nmos M1 --at 0 0', 'add nmos M2 --at 600 0 --mirrorX', 'add nmos M7 --at 0 400', 'add input CLK --at -160 400',
    'connect CLK.p M7.g --name CLK', 'stub M1.g M2.g --name CLK');
  assert.deepEqual(['M1.g', 'M2.g', 'M7.g'].map((ref) => circuit.netOfTerminal(ref).name), ['CLK', 'CLK', 'CLK']);
  assert.equal(circuit.netOfTerminal('M1.d'), null);
  assert.deepEqual([...circuit.labels.values()].filter((label) => label.isNetLabel()).map((label) => label.netSide), ['above', 'above']);
  for (const [line, error] of [['stub M1.g --name X', /already on a net/], ['stub M1 --name X', /usage/], ['stub M1 M2.d', /usage/], ['stub M1.x --name X', /terminal/]]) {
    assert.throws(() => run(circuit, line), error);
  }
});

function stage() {
  const circuit = new Circuit();
  run(circuit, 'add nmos M1 --at 0 240', 'add resistor R1 --at 0 0 --rot 90', 'add ground GND --at 0 480', 'add output OUT --at 400 120',
    'connect R1.b M1.d OUT.p --name V_{out}', 'connect M1.s GND.gnd', 'size M1 2u/400n x4', 'value R1 10k');
  return circuit;
}

/** An answer as a chat gives it: text, then the code block, then text. */
const answer = (id, script, notes = null) => [
  'Here is the script.', '````', `%%% COMMANDS ${id}`, ...script, '%%% END',
  ...(notes === null ? [] : [`%%% NOTES ${notes.id}`, notes.text, '%%% END']), '````', 'I chose a 1.8 V supply.',
].join('\n');

test('the circuit prompt has the request, the part types, the drawing with places, the commands, and the marks', () => {
  const circuit = stage();
  const prompt = circuitPrompt(circuit, { name: 'amp', request: 'Add a supply above R1.' });
  assert.match(prompt, /change the circuit in the design "amp"/);
  assert.match(prompt, /## Request\n\nAdd a supply above R1\./);
  // Each part type with its pins and body at the origin.
  assert.match(prompt, /^- nmos: pins g\(-120,0\) d\(0,-80\) s\(0,80\); body \(-120,-80\) to \(0,80\)$/m);
  assert.doesNotMatch(prompt, /^- solder /m);
  // The drawing: each part with its place, turn, size, value, and pins on nets.
  assert.match(prompt, /^- R1: resistor at \(0,0\); rot 90; .*value 10.k.; pins a\(0,-80\) b\(0,80\)=V_\{out\}$/m);
  assert.match(prompt, /^- M1: nmos at \(0,240\); .*size 2.µm \/ 400.nm, m.=.4/m);
  assert.match(prompt, /^- N1 "V_\{out\}": pins R1\.b M1\.d \S+\.p; wires \(0,80\)-\(0,120\)/m);
  assert.match(prompt, /## Command reference\n\n````\nadd <type>/);
  assert.match(prompt, /The editor does not move your parts or change your routes\./);
  assert.match(prompt, new RegExp(`%%% COMMANDS ${circuitFingerprint(circuit)}\\n`));
  assert.doesNotMatch(prompt, /%%% NOTES|## The notes now/);
  // The notes are there when the request or the design has them.
  const noted = circuitPrompt(circuit, { request: 'Draw it and write notes.' });
  assert.match(noted, new RegExp(`%%% NOTES ${notesFingerprint('')}\\n`));
  assert.match(noted, /## The notes now\n\nThe notes are empty\./);
});

test('the circuit prompt of an empty design asks for the complete circuit and lists no drawing', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'Draw a common-source amplifier.' });
  assert.match(prompt, /help an engineer to draw a circuit/);
  assert.match(prompt, /The design is empty\. Draw the complete circuit\./);
  assert.doesNotMatch(prompt, /## The drawing now/);
});

test('the shared marks read a block, its fingerprint, and a fence of four backticks', () => {
  assert.equal(textFingerprint('abc'), textFingerprint('abc'));
  assert.notEqual(textFingerprint('abc'), textFingerprint('abd'));
  assert.equal(withoutFence('````\nx\n````'), 'x');
  assert.equal(withoutFence('```js\nx\n```'), '```js\nx\n```');
  assert.equal(markedBlock(['a'], 'NOTES', 'the notes'), null);
  assert.deepEqual(markedBlock(['%%% NOTES 0123abcd', 'x', '%%% END'], 'NOTES', 'the notes'), { ok: true, text: 'x', id: '0123abcd' });
  assert.equal(markedBlock(['%%% NOTES', 'x'], 'NOTES', 'the notes').ok, false);
});

test('an answer gives its commands with their line numbers, and its notes when they change', () => {
  const read = readCircuitAnswer(answer('0123abcd', ['# The supply.', 'add supply VDD --at 0 -160', '', 'connect R1.a VDD.p'], { id: 'aaaabbbb', text: '# Amp' }));
  assert.deepEqual(read, {
    ok: true,
    commands: [{ line: 2, text: 'add supply VDD --at 0 -160' }, { line: 4, text: 'connect R1.a VDD.p' }],
    connections: [],
    id: '0123abcd',
    notes: { notes: '# Amp', id: 'aaaabbbb' },
  });
  assert.equal(readCircuitAnswer(answer('0123abcd', ['rm R1'])).notes, null);
});

test('an answer that is not complete, is the prompt, or uses a file command is refused', () => {
  assert.match(readCircuitAnswer('add nmos M1').error, /no line "%%% COMMANDS"/);
  assert.match(readCircuitAnswer('%%% COMMANDS 0123abcd\nadd nmos M1').error, /not complete/);
  assert.match(readCircuitAnswer(circuitPrompt(stage(), { request: 'x' })).error, /This is the prompt/);
  assert.match(readCircuitAnswer(answer('0123abcd', ['add nmos M2', 'svg out.svg'])).error, /^Line 2: the answer cannot use "svg"/);
  assert.match(readCircuitAnswer(answer('0123abcd', ['notes load a.md'])).error, /cannot use "notes"/);
  assert.match(readCircuitAnswer(answer('0123abcd', ['# nothing'])).error, /script in the answer is empty/);
});

test('a trial runs the script on a copy, at the places the script gives', () => {
  const circuit = stage();
  const before = JSON.stringify(circuit.toJSON());
  const trial = trialCircuitAnswer(circuit, readCircuitAnswer(answer(circuitFingerprint(circuit), ['add supply VDD --at 0 -160', 'connect R1.a VDD.p --via 0,-120'])));
  assert.equal(trial.ok, true, trial.error);
  assert.deepEqual(trial.problems, []);
  assert.equal(JSON.stringify(circuit.toJSON()), before);
  assert.deepEqual([trial.circuit.components.get('VDD').transform.x, trial.circuit.components.get('VDD').transform.y], [0, -160]);
});

test('a trial names the first command that fails, a different drawing, and new Design Check problems', () => {
  const circuit = stage();
  const failed = trialCircuitAnswer(circuit, readCircuitAnswer(answer(circuitFingerprint(circuit), ['add supply VDD --at 0 -160', 'connect R9.a VDD.p'])));
  assert.equal(failed.ok, false);
  assert.match(failed.error, /^Line 2 "connect R9\.a VDD\.p": .*R9/);
  // All refused commands come back in one message.
  const two = trialCircuitAnswer(circuit, readCircuitAnswer(answer(circuitFingerprint(circuit), ['connect R9.a M1.d', 'add resistor R8 --at 800 0', 'connect R7.a R8.a'])));
  assert.match(two.error, /^Line 1 .*R9/);
  assert.equal(two.problems.length, 1);
  assert.match(two.problems[0], /^Line 3 .*R7/);
  // A text is named by its words, not by its id. A name of the drawing does not move for a new part.
  const name = circuit.labelOf('R1').anchorWorld();
  const covered = trialCircuitAnswer(circuit, readCircuitAnswer(answer(circuitFingerprint(circuit), [`add capacitor C8 --at ${name.x} ${name.y}`])));
  assert.ok(covered.problems.some((problem) => /the text "R_\{1\}"/.test(problem)), covered.problems.join('\n'));
  const other = trialCircuitAnswer(circuit, readCircuitAnswer(answer('0123abcd', ['add resistor R2 --at 0 240'])));
  assert.equal(other.ok, true);
  assert.match(other.problems[0], /for a different drawing/);
  assert.ok(other.problems.some((problem) => /^Design Check: /.test(problem)), other.problems.join('\n'));
  assert.match(trialCircuitAnswer(circuit, readCircuitAnswer(answer(circuitFingerprint(circuit), ['nets']))).error, /does not change the design/);
});

test('a trial puts the new notes on the copy and checks their names against the new drawing', () => {
  const circuit = stage();
  const id = circuitFingerprint(circuit);
  const notes = { id: notesFingerprint(''), text: '# Amp\n\n@VDD feeds @R1. @M9 is not there.' };
  const trial = trialCircuitAnswer(circuit, readCircuitAnswer(answer(id, ['add supply VDD --at 0 -160', 'connect R1.a VDD.p'], notes)));
  assert.equal(trial.ok, true, trial.error);
  assert.equal(trial.circuit.notes, notes.text);
  assert.equal(circuit.notes, '');
  assert.ok(trial.problems.some((problem) => /M9/.test(problem)), trial.problems.join('\n'));
  assert.ok(!trial.problems.some((problem) => /VDD/.test(problem)), trial.problems.join('\n'));
});

test('a correction prompt lists the problems and asks for the complete script again', () => {
  const circuit = stage();
  const text = circuitCorrectionPrompt(circuit, ['Line 2 "connect R9.a VDD.p": unknown component "R9"']);
  assert.match(text, /- Line 2 "connect R9\.a VDD\.p"/);
  assert.match(text, /write the complete script again/);
  assert.match(text, new RegExp(`%%% COMMANDS ${circuitFingerprint(circuit)}`));
});

test('for a block diagram, the prompt tells how to set a gain and an input sign, and shows them; a script that does so subtracts', () => {
  const empty = new Circuit();
  const prompt = circuitPrompt(empty, { request: 'Draw a first-order modulator.' });
  assert.match(prompt, /## Block diagrams\n/);
  assert.match(prompt, /add gain A1 --right-of H1 --value a_1/);
  assert.match(prompt, /polarity S1 s -/);
  assert.match(prompt, /Never write a minus sign as a label/);
  const script = ['add input U --at 0 0', 'add signal_sum S1 --at 400 0', 'add tf_z H1 --at 800 0 --value "tf([0 1], [1 -1])"', 'add gain A1 --at 1200 0 --value a_1', 'add output V --at 1600 0',
    'connect U.p S1.w', 'connect S1.e H1.in', 'connect H1.out A1.in', 'connect A1.out V.p --name V', 'connect S1.s V.p --via 400,280;1440,280', 'polarity S1 s -'];
  const trial = trialCircuitAnswer(empty, readCircuitAnswer(answer(circuitFingerprint(empty), script)));
  assert.equal(trial.ok, true, trial.error);
  const solved = runCommand(trial.circuit, 'analyze signal-flow --output V --input U').text;
  assert.match(solved, /\\left\(-1 \+ a_\{1\}\\right\)/, 'the loop subtracts: 1 + (a_1 - 1) z^-1');
  const next = circuitPrompt(trial.circuit, { request: 'x' });
  assert.match(next, /^- A1: gain at \(1200,0\); value a_1; pins /m);
  assert.match(next, /^- S1: signal_sum at \(400,0\); negative inputs s; pins /m);
  assert.match(next, /^- H1: tf_z at \(800,0\); value tf\(\[0 1\], \[1 -1\]\); pins /m);
});

test('polarity sets and shows the signs of connected inputs, and refuses what has none', () => {
  const circuit = new Circuit();
  run(circuit, 'add input U --at 0 0', 'add signal_sum S1 --at 400 0', 'add output V --at 800 0', 'add input W --at 0 400', 'connect U.p S1.w', 'connect W.p S1.s', 'connect S1.e V.p');
  const signs = () => [...circuit.getComponent('S1').negativeInputs].sort();
  assert.equal(runCommand(circuit, 'polarity S1').mutated, false);
  assert.match(runCommand(circuit, 'polarity S1 s,w -').text, /negative inputs: s, w/);
  assert.deepEqual(signs(), ['s', 'w']);
  runCommand(circuit, 'polarity S1 w +');
  assert.deepEqual(signs(), ['s']);
  assert.throws(() => runCommand(circuit, 'polarity S1 w,n -'), /S1\.n is not connected\. Connect the input first/);
  assert.deepEqual(signs(), ['s'], 'an error changes nothing');
  assert.throws(() => runCommand(circuit, 'polarity S1 e -'), /no input "e"/);
  assert.throws(() => runCommand(circuit, 'polarity S1 s'), /usage: polarity/);
  assert.throws(() => runCommand(circuit, 'polarity U p -'), /Only signal_sum and signal_multiply/);
});

test('the block diagram in the prompt draws clean, with equal gaps and room for each wire', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'x' });
  assert.ok(prompt.includes(BLOCK_DIAGRAM_EXAMPLE));
  const circuit = new Circuit();
  run(circuit, ...BLOCK_DIAGRAM_EXAMPLE.split('\n'));
  assert.deepEqual(evaluate(circuit).issues, []);
  const parts = [...circuit.components.values()].filter((part) => part.type !== 'solder');
  // The gap between the drawn edges on the main row is four cells, rounded up to the grid.
  const half = { input: 0, gain: 60, signal_sum: 40, tf_z: 120, quantizer: 80, output: 0 };
  const main = parts.filter((part) => part.transform.y === 0).sort((a, b) => a.transform.x - b.transform.x);
  assert.equal(main.length, 9);
  for (let i = 1; i < main.length; i += 1) {
    const [a, b] = [main[i - 1], main[i]];
    const gap = b.transform.x - half[b.type] - a.transform.x - half[a.type];
    assert.ok(gap >= 160 && gap < 200, `${gap} between ${a.refdes} and ${b.refdes}`);
  }
  assert.deepEqual([...circuit.components.get('S1').negativeInputs], ['s']);
  // A wire of a net that a part is not on stays two cells away from its body.
  for (const part of parts) {
    const box = part.bboxWorld();
    for (const net of circuit.nets.values()) {
      if (net.terminals.some(({ comp }) => comp === part.refdes)) continue;
      for (const run of net.branches?.length ? net.branches : [net.route]) {
        for (let i = 1; i < run.length; i += 1) {
          const [a, b] = [run[i - 1], run[i]];
          const dx = Math.max(box.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - box.x - box.w, 0);
          const dy = Math.max(box.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - box.y - box.h, 0);
          assert.ok(Math.max(dx, dy) >= 80, `${net.id} is ${Math.max(dx, dy)} from ${part.refdes}`);
        }
      }
    }
  }
});

test('the complete examples of the prompt draw clean, with each part in the lists of columns and rows', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'x' });
  for (const example of [TRANSISTOR_EXAMPLE, OPAMP_EXAMPLE]) {
    assert.ok(prompt.includes(example));
    const circuit = new Circuit();
    run(circuit, ...example.split('\n').filter((line) => !line.startsWith('#')));
    assert.deepEqual(evaluate(circuit).issues, []);
    assert.deepEqual(circuit.openWireEnds(), []);
    const list = (name) => example.match(new RegExp(`^# ${name}: (.*)$`, 'm'))[1].split(' | ').map((item) => Number(item.split(' ')[0]));
    const ports = /^(?:input|output|supply|ground|solder)$/;
    for (const part of circuit.components.values()) {
      if (ports.test(part.type)) continue;
      assert.ok(list('columns').includes(part.transform.x), part.refdes);
      assert.ok(list('rows').includes(part.transform.y), part.refdes);
    }
  }
});

test('the prompt puts the supply and the ground of the outermost pins one cell from them', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'x' });
  const commands = [...prompt.split('use rail: ')[1].split('\n')[0].matchAll(/rail M\d\.s (?:supply|ground)/g)].map(([text]) => text);
  assert.deepEqual(commands, ['rail M1.s supply', 'rail M2.s ground']);
  const circuit = new Circuit();
  run(circuit, 'add pmos M1 --at 0 0', 'add nmos M2 --at 0 320', ...commands);
  for (const net of circuit.nets.values()) assert.equal(net.paths()[0].reduce((sum, p, i, path) => sum + (i ? Math.abs(p.x - path[i - 1].x) + Math.abs(p.y - path[i - 1].y) : 0), 0), 40);
});

test('the system diagram in the prompt draws clean, with equal gaps, and the next prompt shows its sizes and arrowheads', () => {
  assert.ok(circuitPrompt(new Circuit(), { request: 'x' }).includes(SYSTEM_DIAGRAM_EXAMPLE));
  const circuit = new Circuit();
  run(circuit, ...SYSTEM_DIAGRAM_EXAMPLE.split('\n').filter((line) => !line.startsWith('#')));
  assert.deepEqual(evaluate(circuit).issues, []);
  const boxes = ['B1', 'B2', 'B3', 'B4'].map((ref) => circuit.getComponent(ref).bboxWorld());
  for (let i = 1; i < boxes.length; i += 1) assert.equal(boxes[i].x - boxes[i - 1].x - boxes[i - 1].w, 160);
  for (const net of circuit.nets.values()) assert.equal(net.paths()[0].length, 2, `${net.id} is one straight line`);
  const next = circuitPrompt(circuit, { request: 'x' });
  assert.match(next, /^- B2: block at \(400,0\); size 240 160; caption "Analog\\nfront end"; pins /m);
  assert.match(next, /; arrowheads into B2\.T\d+$/m);
});

test('the prompt has only the commands that draw, and the commands of a subject that the request names', () => {
  const heads = (request) => circuitPrompt(new Circuit(), { request }).split('## Command reference')[1].split('````')[1].split('\n').filter((line) => /^\S/.test(line)).map((line) => line.split(' ')[0]);
  const usual = heads('Draw an OTA.');
  for (const name of ['add', 'connect', 'cross', 'rail', 'stub', 'size', 'partstable', 'polarity', 'arrow', 'netlabel', 'annotation', 'table']) assert.ok(usual.includes(name), name);
  for (const name of ['analyze', 'beat', 'timing', 'synthesize', 'save', 'notes', 'history', 'picture']) assert.ok(!usual.includes(name), name);
  assert.match(circuitPrompt(new Circuit(), { request: 'x' }), /^annotation .* add /m);
  assert.ok(heads('Add a timing diagram.').includes('timing'));
  assert.ok(heads('Add beats for the two phases.').includes('beat'));
  assert.ok(heads('Make a full adder from its truth table.').includes('synthesize'));
  // The prompt of an empty design stays short: the user pays for each token.
  assert.ok(circuitPrompt(new Circuit(), { request: 'Draw an OTA.' }).length < 26000);
  for (const request of ['Draw a 3-bit counter.', 'Draw a full adder.', 'Draw a block diagram of a receiver.']) assert.ok(circuitPrompt(new Circuit(), { request }).length < 21600, request);
});

test('the prompt has the rules of the kinds of drawing that the request or the drawing has, and all of them if none is named', () => {
  const has = (request, circuit = new Circuit()) => {
    const prompt = circuitPrompt(circuit, { request });
    return { circuit: prompt.includes('### Op-amps and feedback'), logic: prompt.includes('## Logic circuits'), blocks: prompt.includes('## System diagrams') };
  };
  const all = { circuit: true, logic: true, blocks: true };
  for (const request of ['Draw a 3-bit counter with D flip-flops.', 'Draw a full adder.', 'Draw a phase-frequency detector.', 'Draw an XOR gate.']) assert.deepEqual(has(request), { circuit: false, logic: true, blocks: false }, request);
  for (const request of ['Draw a two-stage op-amp.', 'Draw an OTA.', 'Draw a gate bias circuit with PMOS transistors.']) assert.deepEqual(has(request), { circuit: true, logic: false, blocks: false }, request);
  assert.deepEqual(has('Draw a switched-capacitor integrator.'), { circuit: true, logic: false, blocks: false });
  assert.deepEqual(has('Draw a block diagram of a bandgap and an amplifier.'), { circuit: true, logic: false, blocks: true });
  assert.deepEqual(has('Draw a signal flow diagram of a biquad.'), { circuit: false, logic: false, blocks: true });
  assert.deepEqual(has('Draw something nice.'), all);
  assert.deepEqual(has('Draw a CMOS NAND gate.'), { ...all, blocks: false });
  // The parts of the drawing count too.
  const gates = new Circuit();
  run(gates, 'add dff FF1 --at 0 0');
  assert.deepEqual(has('Add one more.', gates), { circuit: false, logic: true, blocks: false });
});

test('the logic example draws clean, with the chain on straight wires', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'Draw a counter.' });
  assert.ok(prompt.includes(LOGIC_EXAMPLE));
  const circuit = new Circuit();
  run(circuit, ...LOGIC_EXAMPLE.split('\n').filter((line) => !line.startsWith('#')));
  assert.deepEqual(evaluate(circuit).issues, []);
  const wire = circuit.netOfTerminal({ comp: 'U1', term: 'y' });
  assert.equal(wire.paths()[0].length, 2);
  assert.equal(analyzeLogic(circuit).ok, true);
  assert.match(runCommand(new Circuit(), prompt.match(/synthesize logic A B C S=\d+ CO=\d+/)[0]).text, /S = A ⊕ B ⊕ C/);
});

test('the prompt has each part type, with the pins that the part has', () => {
  const lines = circuitPrompt(new Circuit(), { request: 'x' }).split('## Part types')[1].split('\n## ')[0].split('\n');
  const named = new Map(lines.filter((line) => line.startsWith('- ')).flatMap((line) => {
    const [, types, pins, body] = line.match(/^- ([^:]+): pins (.*); body (.*)$/);
    return types.split(', ').map((type) => [type, { pins, body }]);
  }));
  const shape = (type) => {
    const part = new Circuit().addComponent(type, { x: 0, y: 0 });
    const box = part.bboxWorld();
    return { pins: part.worldTerminals().map((pin) => `${pin.name}(${pin.x},${pin.y})`).join(' '), body: `(${box.x},${box.y}) to (${box.x + box.w},${box.y + box.h})` };
  };
  for (const type of symbolTypeNames) {
    if (type === 'solder') continue;
    if (named.has(type)) { assert.deepEqual(named.get(type), shape(type), type); continue; }
    // A flip-flop or a latch: its base type with the endings that the prompt gives.
    const [, base, low, reset, both] = type.match(/^(dff|latch)(_clkb|_enb)?(_rstb?)?(_qb)?$/);
    let { pins, body } = named.get(base);
    if (low) pins = pins.replace(/(CLK|EN)\(/, '$1B(');
    if (both) pins += ' QB(80,40)';
    if (reset) { pins += ` ${reset.slice(1).toUpperCase()}(0,120)`; body = body.replace('(80,80)', '(80,120)'); }
    assert.deepEqual({ pins, body }, shape(type), type);
  }
});

test('a new name on an op-amp moves clear of it, and the labels of the drawing stay', () => {
  const circuit = new Circuit();
  run(circuit, 'add opamp A9 --at 0 -800', 'add resistor R9 --at 0 -640');
  const place = circuit.labelOf('R9').anchorWorld();
  const text = answer(circuitFingerprint(circuit), ['add opamp A1 --at 0 0', 'add resistor R_{1A} --at 0 160']);
  const tried = trialCircuitAnswer(circuit, readCircuitAnswer(text));
  assert.equal(tried.ok, true);
  assert.deepEqual(tried.problems.filter((problem) => /overlap/.test(problem)), []);
  assert.equal(tried.circuit.components.get('A1').inkTouches(tried.circuit.labelOf('R1A').inkRect()), false);
  assert.deepEqual(tried.circuit.labelOf('R9').anchorWorld(), place);
});

test('a refused answer also gets the hints, and a port without room gets a second way', () => {
  const circuit = new Circuit();
  const script = ['add nmos M1 --at 0 0', 'add resistor C1 --at -160 0', 'add nmos M2 --at 480 40', 'port M1.g input V_{IN}'];
  const answer = trialCircuitAnswer(circuit, readCircuitAnswer([`%%% COMMANDS ${circuitFingerprint(circuit)}`, ...script, '%%% END'].join('\n')));
  assert.equal(answer.ok, false);
  assert.match(answer.error, /no room for a port.*before the `connect` commands/);
  assert.match(answer.problems.join('\n'), /M1 and M2 are almost on one row/);
});

test('the example of two paths draws clean, with the shared blocks halfway between the rows', () => {
  assert.ok(circuitPrompt(new Circuit(), { request: 'Draw a block diagram of a receiver.' }).includes(TWO_PATHS_EXAMPLE));
  const circuit = new Circuit();
  run(circuit, ...TWO_PATHS_EXAMPLE.split('\n'));
  assert.deepEqual(evaluate(circuit).issues, []);
  assert.deepEqual(drawingHints(circuit), []);
  const y = (ref) => circuit.getComponent(ref).transform.y;
  for (const ref of ['S1', 'D1']) assert.equal(y(ref) * 2, y('A1') + y('B1'));
  assert.equal(y('C1') + y('C2'), y('A1') + y('B1'));
});

test('the prompt of an empty design tells an AI with a browser how to test the script, with the mark that the page expects', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'Draw an OTA.' });
  assert.match(prompt, /## Test the script in a browser/);
  assert.ok(prompt.includes('window.__tryAnswer('));
  assert.ok(prompt.includes(`%%% COMMANDS ${circuitFingerprint(new Circuit())}`));
  const circuit = new Circuit();
  run(circuit, 'add nmos M1 --at 0 0');
  assert.doesNotMatch(circuitPrompt(circuit, { request: 'Add a load.' }), /__tryAnswer/);
});

test('the message with the problems tells the AI not to change the circuit for the looks of the drawing', () => {
  assert.match(circuitCorrectionPrompt(new Circuit(), ['The nets A and B cross 2 times.']), /change the places of the parts, and not the connections/);
});

test('the prompts for a drawing and for the notes ask for Simplified Technical English', () => {
  for (const prompt of [circuitPrompt, notesPrompt]) assert.match(prompt(new Circuit(), { request: 'Draw an OTA.' }), /^- Write all text in ASD-STE100 Simplified Technical English/m);
});
