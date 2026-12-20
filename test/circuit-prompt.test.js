import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { circuitCorrectionPrompt, circuitFingerprint, circuitPrompt, readCircuitAnswer, trialCircuitAnswer } from '../src/core/circuit-prompt.js';
import { markedBlock, textFingerprint, withoutFence } from '../src/core/ai-exchange.js';
import { notesFingerprint } from '../src/core/notes-prompt.js';

const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line));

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
  assert.match(prompt, /^- nmos \(NMOS Transistor\): pins g\(-120,0\) d\(0,-80\) s\(0,80\); body \(-120,-80\) to \(0,80\)$/m);
  assert.doesNotMatch(prompt, /^- solder /m);
  // The drawing: each part with its place, turn, size, value, and pins on nets.
  assert.match(prompt, /^- R1: resistor at \(0,0\); rot 90; .*value 10.k.; pins a\(0,-80\) b\(0,80\)=V_\{out\}$/m);
  assert.match(prompt, /^- M1: nmos at \(0,240\); .*size 2.µm \/ 400.nm, m.=.4/m);
  assert.match(prompt, /^- N1 "V_\{out\}": pins R1\.b M1\.d \S+\.p; wires \(0,80\)-\(0,120\)/m);
  assert.match(prompt, /## Command reference\n\n````\nCommands\n/);
  assert.match(prompt, /The editor does not move your parts or change your routes\./);
  assert.match(prompt, new RegExp(`%%% COMMANDS ${circuitFingerprint(circuit)}\\n`));
  assert.match(prompt, new RegExp(`%%% NOTES ${notesFingerprint('')}\\n`));
});

test('the circuit prompt of an empty design asks for the complete circuit and lists no drawing', () => {
  const prompt = circuitPrompt(new Circuit(), { request: 'Draw a common-source amplifier.' });
  assert.match(prompt, /help an engineer to draw a circuit/);
  assert.match(prompt, /The design is empty\. Draw the complete circuit\./);
  assert.doesNotMatch(prompt, /## The drawing now/);
  assert.match(prompt, /## The notes now\n\nThe notes are empty\./);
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
