import test from 'node:test';
import assert from 'node:assert/strict';
import { Circuit } from '../src/core/model.js';
import { runCommand } from '../src/core/commands.js';
import { newFigureId } from '../src/core/figures.js';
import { checkNotes } from '../src/core/notes-check.js';
import { notesDiff, textWithChanges, wordDiff } from '../src/core/notes-diff.js';
import { notesOutline } from '../src/core/notes-outline.js';
import { checkNotesAnswer, correctionPrompt, notesFingerprint, notesPrompt, readNotesAnswer } from '../src/core/notes-prompt.js';

const run = (circuit, ...lines) => lines.map((line) => runCommand(circuit, line));

function amp() {
  const circuit = new Circuit();
  run(circuit, 'add nmos M1 --at 0 240', 'add resistor R1 --at 0 0 --rot 90', 'add ground GND --at 0 480', 'add output OUT --at 400 120',
    'connect R1.b M1.d OUT.p --name V_{out}', 'connect M1.s GND.gnd', 'size M1 2u/400n x4', 'value R1 10k');
  circuit.addLabel({ text: '\\text{Gain} & A_v = -g_m R_1', math: true, x: 800, y: 0, figure: { id: newFigureId(circuit, 'equations'), kind: 'equations', source: 'small-signal' } });
  return circuit;
}

/** An AI's answer for the notes of `circuit` as they are. */
const answer = (circuit, notes) => `Here are the notes.\n\n\`\`\`\`markdown\n%%% NOTES ${notesFingerprint(circuit.notes)}\n${notes}\n%%% END\n\`\`\`\`\n\nTell me if you need more.`;

test('the check lists the outline text not written, names that do not exist, figures not shown, and parts not mentioned', () => {
  const circuit = amp();
  circuit.notes = notesOutline(circuit, { name: 'amp' });
  const outline = checkNotes(circuit, circuit.notes, { designs: ['amp'] });
  assert.deepEqual(outline.placeholders.map((item) => item.message), ['Author: Your name', 'Text about the circuit.', 'Text about the analysis.']);
  assert.deepEqual([outline.problems, outline.missing], [[], []]);
  assert.deepEqual(outline.unmentioned, ['M1', 'R1'], 'no port, no ground');
  const check = checkNotes(circuit, '@M1 and @M9, @M1.W, @V_{out}.W.\n\n![[F9]]\n\n[[#T1]] [[gone]] [[AMP]] ![](picture:4)\n\n`@M8` is code.\n\n```\n[[gone]]\n```', { designs: ['amp'] });
  assert.deepEqual(check.problems, [
    { line: 0, message: 'No part or net has the name M9.' },
    { line: 2, message: 'No figure or design has the name F9.' },
    { line: 4, message: 'The notes do not show T1, and [[#T1]] refers to it.' },
    { line: 4, message: 'No design has the name gone.' },
    { line: 4, message: 'The design has no picture 4.' },
  ]);
  assert.deepEqual(check.missing.map((item) => item.name), ['circuit', 'T1']);
  assert.deepEqual(check.unmentioned, ['R1']);
  // Without the workspace's designs, a link to one is not judged.
  assert.deepEqual(checkNotes(circuit, '[[gone]]\n\n![[other]]').problems, []);
  // Empty notes have nothing to look at.
  assert.deepEqual(checkNotes(circuit, ''), { placeholders: [], problems: [], missing: [], unmentioned: [] });
});

test('notes check prints the list, and changes nothing', () => {
  const circuit = amp();
  circuit.notes = 'Text about the circuit.\n\n@R1\n\n![[drawing]]\n\n![[T1]]';
  const [out] = run(circuit, 'notes check');
  assert.equal(out.text, 'line 1: not written yet: Text about the circuit.\nnot mentioned: @M1');
  assert.equal(out.mutated, false);
  const linked = runCommand(circuit, 'notes check', { designs: [{ name: 'bias' }], name: 'amp' });
  assert.deepEqual(linked.json.problems, []);
  circuit.notes = '@R1 @M1 [[amp]] [[bias]] [[gone]]\n\n![[drawing]]\n\n![[T1]]';
  assert.equal(runCommand(circuit, 'notes check', { designs: [{ name: 'bias' }], name: 'amp' }).text, 'line 1: No design has the name gone.');
  circuit.notes = '@R1 @M1\n\n![[drawing]]\n\n![[T1]]';
  assert.equal(run(circuit, 'notes check')[0].text, 'no issues found');
});

test('the prompt has the request, the design, and the notes, and of other designs only the linked names', () => {
  const circuit = amp();
  circuit.notes = '# Amp\n\nGain of @M1, biased by [[bias]].\n\n![[T1|Gain.]]';
  const prompt = notesPrompt(circuit, { name: 'amp', request: 'Explain the gain.' });
  for (const text of ['Explain the gain.', '- @M1: nmos; label M_{1}; size 2\u2009µm / 400\u2009nm, m = 4; pins: d = V_{out}', '- @R1: resistor; label R_{1}; value 10\u2009kΩ', '- T1: equations (small-signal) (in the notes)', 'A_v = -g_m R_1', '## Linked designs\n\n- bias', circuit.notes, `%%% NOTES ${notesFingerprint(circuit.notes)}`]) {
    assert.ok(prompt.includes(text), `the prompt has "${text}"`);
  }
  circuit.notes = '';
  assert.match(notesPrompt(circuit), /The notes are empty/);
  assert.match(notesPrompt(circuit), /Write the text that is missing/, 'a request of its own when the user writes none');
});

test('the prompt has the netlist by net, and what the check finds in the notes', () => {
  const circuit = amp();
  run(circuit, 'add resistor R2 --at 1200 0', 'add ground GND2 --at 1600 0', 'connect R2.b GND2.gnd');
  circuit.notes = 'Text about the circuit.\n\nThe load @R7 and [[gone]].\n\n![[F9]]\n\n![[circuit]]';
  const lines = notesPrompt(circuit, { designs: ['amp'] }).split('\n');
  const section = (title) => { const at = lines.indexOf(`## ${title}`); return lines.slice(at + 2, lines.indexOf('', at + 2)); };
  const nets = section('Netlist: nets');
  assert.ok(nets.some((line) => line.startsWith('- V_{out}: ') && ['R1.b', 'M1.d'].every((pin) => line.includes(pin))), nets.join('\n'));
  const ground = nets.filter((line) => line.startsWith('- V_{SS}: '));
  assert.equal(ground.length, 1, 'two grounds are one net');
  for (const pin of ['M1.s', 'GND.gnd', 'R2.b', 'GND2.gnd']) assert.ok(ground[0].includes(pin), pin);
  assert.deepEqual(section('Problems in the notes now'), [
    '- This line of the outline is not written yet: Text about the circuit.',
    '- No design has the name gone. The line: The load @R7 and [[gone]].',
    '- No part or net has the name R7. The line: The load @R7 and [[gone]].',
    '- No figure or design has the name F9. The line: ![[F9]]',
    '- The notes do not show the figure T1 (equations (small-signal)).',
    '- The notes do not mention these parts: @M1, @R1, @R2.',
  ]);
  // Notes with nothing to correct have no such list.
  circuit.notes = '@M1 @R1 @R2\n\n![[circuit]]\n\n![[T1]]';
  assert.ok(!notesPrompt(circuit, { designs: ['amp'] }).includes('## Problems in the notes now'));
});

test('an answer that takes out a figure or a picture that does not exist has no problem', () => {
  const circuit = amp();
  circuit.notes = '# Amp\n\n![[F9]]\n\n![](picture:4)\n\n![[T1]]';
  const problems = (notes) => checkNotesAnswer(circuit, readNotesAnswer(answer(circuit, notes)), { designs: ['amp'] });
  assert.deepEqual(problems('# Amp\n\n![[T1]]'), []);
  assert.deepEqual(problems('# Amp'), ['The answer does not show T1.']);
});

test('an answer is read from the chat\'s text, the block alone, or a fence inside the marks; one that is not complete is refused', () => {
  const circuit = amp();
  circuit.notes = '# Amp';
  const notes = '# Amp\n\nText with code:\n\n```\nx = 1\n```';
  const whole = answer(circuit, notes);
  assert.deepEqual(readNotesAnswer(whole), { ok: true, notes, id: notesFingerprint('# Amp') });
  assert.equal(readNotesAnswer(whole.replace(/\n/g, '\r\n')).notes, notes, 'Windows line ends');
  const block = whole.split('````')[1].replace(/^markdown\n/, '');
  assert.equal(readNotesAnswer(block).notes, notes, 'the block\'s copy button');
  assert.equal(readNotesAnswer(`%%% NOTES 00000000\n\`\`\`markdown\n${notes}\n\`\`\`\n%%% END`).notes, notes, 'a fence inside the marks');
  // Notes that start and end with code keep it.
  assert.equal(readNotesAnswer('%%% NOTES 00000000\n```\na\n```\n%%% END').notes, '```\na\n```');
  const refused = (text) => { const result = readNotesAnswer(text); assert.equal(result.ok, false); return result.error; };
  assert.match(refused('# Amp\n\nNew text.'), /no line "%%% NOTES"/);
  assert.match(refused(whole.slice(0, whole.indexOf('%%% END'))), /not complete/);
  assert.match(refused(`${whole}\n${whole}`), /more than one time/);
  assert.match(refused('%%% NOTES 00000000\n\n%%% END'), /empty/);
  assert.match(refused(notesPrompt(circuit)), /This is the prompt/);
});

test('what is wrong with an answer: other notes, new names that do not exist, and what it left out; old faults are not new', () => {
  const circuit = amp();
  circuit.pictures = { 1: 'data:image/png;base64,iVBORw0KGgo=' };
  circuit.notes = '# Amp\n\n@M7 was there before.\n\n![[T1|Gain.]]\n\n![](picture:1)';
  const check = (notes) => checkNotesAnswer(circuit, readNotesAnswer(answer(circuit, notes)), { designs: ['amp'] });
  assert.deepEqual(check(`${circuit.notes}\n\nMore about @M1.`), []);
  assert.deepEqual(check('# Amp\n\n@M7 and @M8 <br> text.'), ['No part or net has the name M8.', 'The answer does not show T1.', 'The answer does not have picture 1.', 'The answer has HTML. The notes show it as text.']);
  const late = readNotesAnswer(answer(circuit, circuit.notes));
  circuit.notes += '\n\nWritten later.';
  assert.match(checkNotesAnswer(circuit, late)[0], /different notes/);
  // The message for the chat names the problems and the mark of the notes now.
  const message = correctionPrompt(circuit, ['No part or net has the name M8.']);
  assert.ok(message.includes('- No part or net has the name M8.') && message.includes(`%%% NOTES ${notesFingerprint(circuit.notes)}`));
});

test('the changes between two notes apply one by one, all of them giving the new notes and none the old', () => {
  const before = '# Amp\n\nOne.\n\nTwo is here.\n\nThree.\n';
  const after = '# Amplifier\n\nOne.\n\nTwo was here.\n\nThree.\n\nFour.\n';
  const diff = notesDiff(before, after);
  const changes = diff.filter((change) => !change.same);
  assert.equal(changes.length, 3);
  assert.equal(textWithChanges(diff), after);
  assert.equal(textWithChanges(diff, () => false), before);
  assert.equal(textWithChanges(diff, (index) => index === 1), before.replace('is here', 'was here'));
  assert.deepEqual(notesDiff('a\nb', 'a\nb').filter((change) => !change.same), []);
  assert.equal(textWithChanges(notesDiff('', '# New\n')), '# New\n');
  assert.deepEqual(wordDiff('Two is here.', 'Two was here.'), [{ kind: 'same', text: 'Two ' }, { kind: 'removed', text: 'is' }, { kind: 'added', text: 'was' }, { kind: 'same', text: ' here.' }]);
  assert.equal(wordDiff('Text about the circuit.', 'The circuit is an amplifier, and @RD is the load.'), null, 'a line written anew');
});
