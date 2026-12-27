/** Copy for AI in a browser: the drawing task copies a prompt, tries the
 *  pasted script on a copy, shows the drawing it makes, and applies it as
 *  the script places it, one undo step; a script that fails changes
 *  nothing. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('Copy for AI', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ docs: { amp: amplifier() } });
    await h.open('amp');
    await h.evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; })()`);
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const editor = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const editor = m.editor; return ${expression}; })`);
  const openDialog = async () => {
    await h.click('#btn-document-menu');
    await h.click('#btn-ai');
    await h.until(`!!document.getElementById('ai-dialog')?.open`);
  };
  const paste = (text) => h.evaluate(`(() => { const f = document.getElementById('ai-answer'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const state = () => h.evaluate(`(() => {
    const d = document.getElementById('ai-dialog');
    const alert = d.querySelector('[role=alert]');
    return {
      error: alert.hidden ? '' : alert.textContent,
      warnings: [...d.querySelectorAll('.ai-warnings li')].map((n) => n.textContent),
      summary: d.querySelector('.ai-summary').hidden ? '' : d.querySelector('.ai-summary').textContent,
      preview: !d.querySelector('.ai-preview').hidden && !!d.querySelector('.ai-preview svg'),
      apply: !d.querySelector('#ai-apply').disabled,
      correct: !d.querySelector('#ai-correct').hidden,
    };
  })()`);

  test('on an empty design the drawing prompt asks for the circuit, and the script is applied where it places each part, one undo step', async () => {
    await h.evaluate(`window.__run('clear')`);
    await openDialog();
    assert.equal(await h.evaluate(`document.querySelector('#ai-task [aria-pressed=true]').dataset.task`), 'drawing');
    // A drawing needs a request.
    await h.click('#ai-copy');
    assert.equal((await state()).error, 'Type what the AI must draw or change.');
    await h.evaluate(`document.getElementById('ai-request').value = 'A common-source stage, with notes.'`);
    await h.click('#ai-copy');
    await h.until(`window.__copied?.includes('A common-source stage, with notes.')`);
    const prompt = await h.evaluate(`window.__copied`);
    assert.match(prompt, /The design is empty\. Draw the complete circuit\./);
    assert.match(prompt, /^- nmos: pins g\(-120,0\)/m);
    const mark = prompt.match(/%%% COMMANDS [0-9a-f]{8}/)[0];
    const notesMark = prompt.match(/%%% NOTES [0-9a-f]{8}/)[0];
    await paste([
      'Here is the stage.', '````', mark,
      '# The device and its load.',
      'add nmos M1 --at 40 320',
      'add resistor R1 --at 40 80 --rot 90',
      'add supply VDD --at 40 -80',
      'add ground GND --at 40 520',
      'connect R1.a VDD.p',
      'connect R1.b M1.d --name V_{OUT}',
      'connect M1.s GND.gnd',
      '%%% END', notesMark, '# Common-source stage', '', '@M1 drives @R1.', '%%% END', '````',
    ].join('\n'));
    const shown = await state();
    assert.equal(shown.error, '');
    assert.equal(shown.summary, 'The script has 7 commands. It adds 4 parts. It changes the notes.');
    assert.deepEqual([shown.preview, shown.apply], [true, true]);
    // Nothing is applied before Apply.
    assert.equal(await editor('editor.circuit.components.size'), 0);
    await h.click('#ai-apply');
    await h.until(`!document.getElementById('ai-dialog')`);
    assert.deepEqual(await editor(`['M1', 'R1', 'VDD', 'GND'].map((ref) => { const t = editor.circuit.components.get(ref).transform; return [ref, t.x, t.y, t.rotation]; })`),
      [['M1', 40, 320, 0], ['R1', 40, 80, 90], ['VDD', 40, -80, 0], ['GND', 40, 520, 0]]);
    assert.equal(await editor('editor.circuit.notes'), '# Common-source stage\n\n@M1 drives @R1.');
    // One undo takes the parts and the notes back.
    await h.evaluate(`document.activeElement?.blur()`);
    await h.key('u');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.size === 0 && !m.editor.circuit.notes)`);
  });

  test('a script that fails shows its line, applies nothing, and copies the problem for the chat', async () => {
    await h.evaluate(`window.__run('add nmos M1 --at 40 320')`);
    const before = await editor('JSON.stringify(editor.circuit.toJSON().components)');
    await openDialog();
    await h.evaluate(`document.getElementById('ai-request').value = 'Add a load.'`);
    await h.evaluate(`window.__copied = null`);
    await h.click('#ai-copy');
    await h.until(`!!window.__copied`);
    // The drawing has a part: the prompt gives its place and its pins.
    assert.match(await h.evaluate(`window.__copied`), /^- M1: nmos at \(40,320\); .*pins g\(-80,320\) d\(40,240\) s\(40,400\)$/m);
    const mark = await h.evaluate(`window.__copied.match(/%%% COMMANDS [0-9a-f]{8}/)[0]`);
    await paste(`${mark}\nadd resistor R1 --at 40 80 --rot 90\nconnect R1.b M9.d\n%%% END`);
    const shown = await state();
    assert.match(shown.error, /^Line 2 "connect R1\.b M9\.d": .*M9/);
    assert.deepEqual([shown.preview, shown.apply, shown.correct], [false, false, true]);
    await h.click('#ai-correct');
    await h.until(`window.__copied.includes('- Line 2 "connect R1.b M9.d"')`);
    assert.match(await h.evaluate(`window.__copied`), /write the complete script again/);
    // A file command is refused before it runs.
    await paste(`${mark}\nsvg out.svg\n%%% END`);
    assert.match((await state()).error, /cannot use "svg"/);
    await h.evaluate(`document.querySelector('#ai-dialog .dialog-actions button:not([id])').click()`);
    await h.until(`!document.getElementById('ai-dialog')`);
    assert.equal(await editor('JSON.stringify(editor.circuit.toJSON().components)'), before);
  });

  test('the notes task of the same dialog copies the notes prompt, and the notes window opens it there', async () => {
    await openDialog();
    await h.click('#ai-task [data-task="notes"]');
    assert.match(await h.evaluate(`document.querySelector('.ai-contains').textContent`), /The prompt contains the notes/);
    await h.evaluate(`window.__copied = null`);
    await h.click('#ai-copy');
    await h.until(`!!window.__copied`);
    assert.match(await h.evaluate(`window.__copied`), /%%% NOTES [0-9a-f]{8}/);
    await h.evaluate(`document.querySelector('#ai-dialog .dialog-actions button:not([id])').click()`);
    await h.until(`!document.getElementById('ai-dialog')`);
    // The dialog opens again on the task used last.
    await openDialog();
    assert.equal(await h.evaluate(`document.querySelector('#ai-task [aria-pressed=true]').dataset.task`), 'notes');
    await h.evaluate(`document.getElementById('ai-dialog').close()`);
  });

  test('an AI in the browser tests its answer on an empty drawing: it gets the problems and a picture, and the open design does not change', async () => {
    const answer = (...lines) => ['````', '%%% COMMANDS adc73fe2', ...lines, '%%% END', '````'].join('\n');
    const run = (text) => h.evaluate(`JSON.stringify(window.__tryAnswer(${JSON.stringify(text)}))`).then(JSON.parse);
    const design = () => h.evaluate(`JSON.stringify(window.__circuit())`);
    const before = await design();
    assert.deepEqual(await run(answer('add block A --at 0 0', 'add block B --right-of A', 'connect A B')), { ok: true, problems: [] });
    const box = await h.evaluate(`(() => { const r = document.querySelector('#answer-test[open] svg').getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; })()`);
    assert.ok(box[0] > box[2] / 2 && box[1] > box[3] / 2, String(box));
    const refused = await run(answer('add block A --at 0 0', 'connect A.right Z.a'));
    assert.equal(refused.ok, false);
    assert.match(refused.problems[0], /Line 2 "connect A\.right Z\.a"/);
    assert.equal(await h.evaluate(`document.querySelectorAll('#answer-test').length`), 1);
    assert.deepEqual(await run('text without a script'), { ok: false, problems: ['The answer has no line "%%% COMMANDS". Copy the complete code block from the chat.'] });
    assert.equal(await h.evaluate(`!!document.getElementById('answer-test')`), false);
    assert.equal(await design(), before);
  });
});
