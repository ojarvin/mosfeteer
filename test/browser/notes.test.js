/** The notes window in a browser: writing Markdown, its rendered view,
 *  mentions that glow and select, renames that follow into the notes, one
 *  undo step per edit, and the notes saved with the design. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { start, sleep, browserSkip } from './harness.js';
import { amplifier } from './fixtures.js';

describe('design notes', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: amplifier(), child: amplifier() } }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const editor = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const editor = m.editor; return ${expression}; })`);
  const typeNotes = (text) => h.evaluate(`(() => {
    const field = document.querySelector('.notes-source');
    field.focus();
    field.value = ${JSON.stringify(text)};
    field.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const finish = () => h.evaluate(`document.querySelector('.notes-source').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  test('n opens empty notes ready to write, typing goes in; Esc shows them rendered, mentions and links live', async () => {
    await h.open('amp');
    await h.key('N', { shiftKey: true });
    // The window holds the keyboard (the next Shift+key opens another);
    // what is typed goes into the notes.
    await h.until(`!!document.querySelector('.notes-window:not([hidden]) .notes-source:not([hidden])') && document.activeElement === document.querySelector('.notes-window')`);
    await h.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX', text: 'x', windowsVirtualKeyCode: 88 });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'x', code: 'KeyX', windowsVirtualKeyCode: 88 });
    await h.until(`document.querySelector('.notes-source').value === 'x' && document.activeElement === document.querySelector('.notes-source')`);
    await typeNotes('# Bias\nGain from @M1 into @V_{SS}; see [[child]] and [[gone]]. $g_m r_o$');
    assert.equal(await editor('editor.circuit.notes'), '# Bias\nGain from @M1 into @V_{SS}; see [[child]] and [[gone]]. $g_m r_o$');
    assert.equal(await h.evaluate(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`), true, 'unsaved');
    await finish();
    await h.until(`!!document.querySelector('.notes-view:not([hidden]) h3')`);
    const view = await h.evaluate(`(() => {
      const v = document.querySelector('.notes-view');
      return {
        heading: v.querySelector('h3').textContent,
        part: v.querySelector('.note-mention-component')?.dataset.mention,
        net: v.querySelector('.note-mention-net')?.dataset.mention,
        link: v.querySelector('.note-design:not(.broken)')?.dataset.design,
        broken: v.querySelector('.note-design.broken')?.dataset.design,
        math: !!v.querySelector('math'),
        source: document.querySelector('.notes-source').hidden,
      };
    })()`);
    assert.deepEqual(view, { heading: 'Bias', part: 'M1', net: 'V_{SS}', link: 'child', broken: 'gone', math: true, source: true });
  });

  test('a mention glows its part or net while hovered, and a click selects it', async () => {
    await h.evaluate(`document.querySelector('.note-mention-component').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    assert.deepEqual(await editor('editor.hoverTarget'), { kind: 'component', refdes: 'M1' });
    await h.evaluate(`document.querySelector('.note-mention-component').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`);
    assert.equal(await editor('editor.hoverTarget'), null);
    await h.evaluate(`document.querySelector('.note-mention-net').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    assert.equal(await editor('editor.hoverTarget?.kind'), 'net');
    await h.evaluate(`document.querySelector('.note-mention-net').dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))`);
    await h.click('.note-mention-component');
    assert.deepEqual(await editor('[...editor.multi]'), ['M1']);
    await h.click('.note-mention-net');
    assert.equal(await editor('editor.selectedNets.size'), 1);
  });

  test('renaming a part rewrites its mention, and undo takes both back', async () => {
    await h.evaluate(`window.__run('rename M1 Min')`);
    await h.until(`document.querySelector('.note-mention-component')?.dataset.mention === 'Min'`);
    assert.match(await editor('editor.circuit.notes'), /Gain from @Min into/);
    await h.key('u');
    await h.until(`document.querySelector('.note-mention-component')?.dataset.mention === 'M1'`);
    assert.match(await editor('editor.circuit.notes'), /Gain from @M1 into/);
  });

  test('an edit is one undo step, and the notes are saved with the design', async () => {
    await h.click('.notes-edit');
    await typeNotes('First');
    await typeNotes('First line\nSecond');
    await finish();
    await h.until(`document.querySelector('.notes-view p')?.textContent.startsWith('First line')`);
    await h.key('u');
    await h.until(`document.querySelector('.notes-view h3')?.textContent === 'Bias'`);
    await h.key('U', { shiftKey: true });
    await h.until(`document.querySelector('.notes-view p')?.textContent.startsWith('First line')`);
    await h.key('s', { ctrlKey: true });
    await h.until(`${h.module('document-session.js')}.then((m) => !m.hasUnsavedChanges())`);
    const saved = JSON.parse(await readFile(join(h.workspace, 'amp.json'), 'utf8'));
    assert.equal(saved.notes, 'First line\nSecond');
  });

  test('a picture pasted into the source is kept in the design, placed at the caret, drawn, and saved', async () => {
    await h.click('.notes-edit');
    await typeNotes('Before\n\nAfter');
    // A real PNG on the clipboard, pasted with the caret after "Before\n\n".
    await h.evaluate(`(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 40; canvas.height = 20;
      const g = canvas.getContext('2d'); g.fillStyle = '#c00'; g.fillRect(0, 0, 40, 20);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const data = new DataTransfer();
      data.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
      const field = document.querySelector('.notes-source');
      field.setSelectionRange(8, 8);
      field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await h.until(`document.querySelector('.notes-source').value.includes('![](picture:1)')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').value`), 'Before\n\n![](picture:1)After');
    assert.match(await editor('editor.circuit.pictures[1]'), /^data:image\/(png|webp);base64,/);
    await finish();
    await h.until(`!!document.querySelector('.notes-view img.note-picture')`);
    // Nothing went onto the drawing.
    assert.equal(await editor('[...editor.circuit.labels.values()].some((l) => l.image)'), false);
    await h.key('s', { ctrlKey: true });
    await h.until(`${h.module('document-session.js')}.then((m) => !m.hasUnsavedChanges())`);
    const saved = JSON.parse(await readFile(join(h.workspace, 'amp.json'), 'utf8'));
    assert.match(saved.pictures['1'], /^data:image\//);
    // Undone with the notes: the reference and the picture go together.
    await h.key('u');
    await h.until(`!document.querySelector('.notes-view img.note-picture')`);
  });

  test('a picture still being read when another design opens goes into neither design', async () => {
    await h.click('.notes-edit');
    await h.evaluate(`(() => {
      const read = FileReader.prototype.readAsDataURL;
      FileReader.prototype.readAsDataURL = function (file) { window.__read = () => { FileReader.prototype.readAsDataURL = read; read.call(this, file); }; };
      const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'dot.png', { type: 'image/png' }));
      document.querySelector('.notes-source').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await h.until(`!!window.__read`);
    await h.open('child');
    await h.evaluate(`window.__read()`);
    await h.until(`/did not go into the notes/.test(document.getElementById('log').textContent)`);
    assert.deepEqual([await editor('editor.circuit.notes'), await editor('Object.keys(editor.circuit.pictures || {}).length')], ['', 0]);
    await h.open('amp');
    assert.doesNotMatch(await editor('editor.circuit.notes'), /picture:2/);
  });

  test('Copy puts the notes on the clipboard as plain Markdown', async () => {
    await h.click('.notes-edit');
    await typeNotes('Gain from @M1 into @V_{SS}, see [[child]]');
    await finish();
    await h.until(`document.querySelector('.notes-copy')?.disabled === false`);
    await h.evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; })()`);
    await h.click('.notes-copy');
    await h.until(`window.__copied !== null`);
    assert.equal(await h.evaluate(`window.__copied`), 'Gain from M1 into $V_{SS}$, see child');
    assert.equal(await editor('editor.circuit.notes'), 'Gain from @M1 into @V_{SS}, see [[child]]');
  });

  test('[[ completes design names and @ parts and nets, at the caret; Esc closes only the list', async () => {
    await h.click('.notes-edit');
    const key = (name) => h.evaluate(`document.querySelector('.notes-source').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(name)}, bubbles: true, cancelable: true }))`);
    const options = () => h.evaluate(`[...document.querySelectorAll('#notes-suggestions:not([hidden]) li[role=option]')].map((li) => li.querySelector('.notes-suggestion-name').textContent + (li.getAttribute('aria-selected') === 'true' ? '*' : ''))`);
    const value = () => h.evaluate(`document.querySelector('.notes-source').value`);

    await typeNotes('See [[');
    assert.equal(await h.evaluate(`document.querySelector('.notes-copy').disabled`), false, 'Copy follows the typing');
    assert.deepEqual((await options()).slice(0, 3), ['child*', 'circuit', 'drawing'], 'the other designs, not this one, then the figures');
    await key('Enter');
    assert.equal(await value(), 'See [[child]]');
    assert.deepEqual(await options(), []);

    await typeNotes('See [[child]] and @V');
    assert.deepEqual(await options(), ['V_{SS}*', 'VDD', 'VIN', 'VOUT'], 'the net V_{DD} is left out: @VDD finds the part');
    // The list sits at the caret, inside the window.
    const box = await h.evaluate(`(() => { const l = document.getElementById('notes-suggestions').getBoundingClientRect(); const f = document.querySelector('.notes-source').getBoundingClientRect(); return { inside: l.left >= f.left && l.top > f.top && l.top < f.bottom }; })()`);
    assert.deepEqual(box, { inside: true });
    await key('ArrowDown');
    assert.deepEqual(await options(), ['V_{SS}', 'VDD*', 'VIN', 'VOUT']);
    await key('Tab');
    assert.equal(await value(), 'See [[child]] and @VDD');
    assert.equal(await editor('editor.circuit.notes'), 'See [[child]] and @VDD');

    await typeNotes('See [[child]] and @VDD into @V_{S');
    assert.deepEqual(await options(), ['V_{SS}*']);
    await key('Escape');
    assert.deepEqual(await options(), []);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').hidden`), false, 'still editing');
    await finish();
  });

  test('a click on a figure on the drawing, while [[# is being completed, puts its name in', async () => {
    await h.evaluate(`window.__run('partstable')`);
    await h.click('.notes-edit');
    await typeNotes('See [[#');
    await h.until(`!document.getElementById('notes-suggestions').hidden`);
    assert.equal(await h.evaluate(`document.querySelector('#notes-suggestions .notes-suggestion-hint')?.textContent`), 'Or click a figure on the drawing');
    const id = await editor(`[...editor.circuit.labels.values()].find((l) => l.table).figure.id`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    // A point of the table the notes window does not cover.
    const p = await h.evaluate(`${h.module('editor-state.js')}.then(async (m) => {
      const view = await ${h.module('canvas-view.js')};
      const b = [...m.editor.circuit.labels.values()].find((l) => l.table).bbox();
      const canvas = document.getElementById('canvas');
      for (let fy = 0.2; fy < 1; fy += 0.2) for (let fx = 0.2; fx < 1; fx += 0.2) {
        const c = view.worldToClient(b.x + b.w * fx, b.y + b.h * fy);
        if (canvas.contains(document.elementFromPoint(c.x, c.y))) return c;
      }
      return null;
    })`);
    assert.ok(p, 'the table is in sight');
    await h.tap(p.x, p.y);
    await h.until(`document.querySelector('.notes-source').value === 'See [[#${id}]]'`);
    assert.equal(await h.evaluate(`document.activeElement === document.querySelector('.notes-source')`), true, 'back to writing');
    await finish();
  });

  test('a double-click on the notes opens the source with the text cursor at the place clicked', async () => {
    await h.click('.notes-edit');
    const filler = Array.from({ length: 30 }, (_, i) => `Line ${i} of the bias text.`).join('\n\n');
    const text = `# Bias\n\n${filler}\n\nThe **gain** is high and the gain of @{M1} is low.\n\n- one\n- two words\n\n| a | b |\n| --- | --- |\n| 1 | 1 |\n`;
    await typeNotes(text);
    await finish();
    await h.until(`!!document.querySelector('.notes-view td')`);
    // A double-click on the middle of the nth place of a word.
    const dblclick = async (selector, word, nth = 0) => {
      const p = await h.evaluate(`(() => {
        const block = document.querySelectorAll(${JSON.stringify(selector)});
        const el = block[block.length - 1];
        el.scrollIntoView({ block: 'center' });
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let left = ${nth};
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (let at = node.data.indexOf(${JSON.stringify(word)}); at >= 0; at = node.data.indexOf(${JSON.stringify(word)}, at + 1)) {
            if (left--) continue;
            const range = document.createRange();
            range.setStart(node, at); range.setEnd(node, at + ${word.length});
            const r = range.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
        }
        return null;
      })()`);
      await h.gesture(async () => {
        for (const clickCount of [1, 2]) {
          await h.mouse('mousePressed', p.x, p.y, { clickCount });
          await h.mouse('mouseReleased', p.x, p.y, { clickCount });
        }
      });
      await h.until(`!document.querySelector('.notes-source').hidden`);
      const at = await h.evaluate(`(async () => {
        const field = document.querySelector('.notes-source');
        const { caretPoint } = await ${h.module('notes-completion.js')};
        return { caret: field.selectionStart, end: field.selectionEnd, y: field.getBoundingClientRect().top + caretPoint(field, field.selectionStart).y, focused: document.activeElement === field };
      })()`);
      await finish();
      await h.until(`!document.querySelector('.notes-view').hidden`);
      return { ...at, clickY: p.y };
    };
    const inWord = (place, from, word) => assert.ok(place.caret === place.end && place.caret >= from && place.caret <= from + word.length, `${place.caret} in ${from}+${word.length}`);
    const second = await dblclick('.notes-view p', 'gain', 1);
    inWord(second, text.lastIndexOf('gain'), 'gain');
    assert.equal(second.focused, true);
    assert.ok(Math.abs(second.y - second.clickY) < 40, `the line stays at the click: ${second.y} and ${second.clickY}`);
    inWord(await dblclick('.notes-view p', 'gain', 0), text.indexOf('gain'), 'gain');
    inWord(await dblclick('.notes-view li', 'words'), text.indexOf('words'), 'words');
    // The second of two equal cells.
    const cell = await dblclick('.notes-view td', '1');
    assert.ok(cell.caret > text.lastIndexOf('| 1 |') && cell.caret <= text.lastIndexOf('| 1 |') + 4, `${cell.caret}`);
  });

  test('a click on a part or a net on the drawing, while @ is being completed, puts its mention in; another click does not', async () => {
    await h.open('amp');
    if (await h.evaluate(`document.querySelector('.notes-window').hidden`)) await h.key('N', { shiftKey: true });
    if (await h.evaluate(`document.querySelector('.notes-source').hidden`)) await h.click('.notes-edit');
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await h.settle();
    // A point of the drawing the notes window does not cover.
    const click = async (points) => {
      const p = await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('canvas-view.js')}]).then(([{ editor }, view]) => (${points}).map((q) => view.worldToClient(q.x, q.y)).find((c) => document.getElementById('canvas').contains(document.elementFromPoint(c.x, c.y))) || null)`);
      assert.ok(p, 'in sight');
      await h.tap(p.x, p.y);
    };
    const body = `(() => { const b = editor.circuit.components.get('RD').bboxWorld(); return [0.3, 0.5, 0.7].map((f) => ({ x: b.x + b.w / 2, y: b.y + b.h * f })); })()`;
    const value = () => h.evaluate(`document.querySelector('.notes-source').value`);
    await typeNotes('Load @');
    await h.until(`!document.getElementById('notes-suggestions').hidden`);
    assert.equal(await h.evaluate(`document.querySelector('#notes-suggestions .notes-suggestion-hint')?.textContent`), 'Or click a part or a net on the drawing');
    await click(body);
    await h.until(`document.querySelector('.notes-source').value === 'Load @RD'`);
    assert.equal(await h.evaluate(`document.activeElement === document.querySelector('.notes-source')`), true, 'back to writing');
    // With nothing being completed, a click only selects. The first click
    // selected the part too: a second one there would go on to what is under it.
    await typeNotes('Load');
    await h.evaluate(`${h.module('main.js')}.then((m) => m.setSelection([]))`);
    await h.passTime(1000);
    await click(body);
    await h.settle();
    assert.equal(await value(), 'Load');
    assert.deepEqual(await editor('[...editor.multi]'), ['RD']);
    await finish();
  });

  test('Tab indents the lines under the caret into a sublist, Shift+Tab takes them back', async () => {
    await h.click('.notes-edit');
    await typeNotes('- bias\n- tail\n- mirror');
    const tab = (shiftKey, from, to) => h.evaluate(`(() => {
      const field = document.querySelector('.notes-source');
      field.focus();
      field.setSelectionRange(${from}, ${to});
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: ${shiftKey}, bubbles: true, cancelable: true }));
      return field.value;
    })()`);
    // The caret in "- tail", then a selection over "- tail" and "- mirror".
    assert.equal(await tab(false, 10, 10), '- bias\n  - tail\n- mirror');
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').selectionStart`), 12, 'the caret moves with its text');
    assert.equal(await tab(false, 9, 24), '- bias\n    - tail\n  - mirror');
    assert.equal(await tab(true, 9, 26), '- bias\n  - tail\n- mirror');
    assert.equal(await editor('editor.circuit.notes'), '- bias\n  - tail\n- mirror');
    assert.equal(await h.evaluate(`document.activeElement === document.querySelector('.notes-source')`), true, 'Tab stays in the field');
    await finish();
    await h.until(`!!document.querySelector('.notes-view ul ul li')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-view ul ul li').textContent`), 'tail');
  });

  test('a design link\'s right-click menu opens it or shows it in a reference window', async () => {
    await h.click('.notes-edit');
    await typeNotes('See [[child]] and [[gone]]');
    await finish();
    await h.until(`!!document.querySelector('.notes-view .note-design.broken')`);
    const menuFor = async (selector) => {
      await h.evaluate(`(() => { const a = document.querySelector(${JSON.stringify(selector)}); const r = a.getBoundingClientRect(); a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 2, clientY: r.top + 2 })); })()`);
      return h.evaluate(`[...document.querySelectorAll('#component-context-menu:not([hidden]) button')].map((b) => b.textContent + (b.disabled ? ' (off)' : ''))`);
    };
    assert.deepEqual(await menuFor('.note-design.broken'), ['Open gone (off)', 'Show in a reference window (off)']);
    assert.deepEqual(await menuFor('.note-design:not(.broken)'), ['Open child', 'Show in a reference window']);
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent === 'Show in a reference window').click()`);
    await h.until(`[...document.querySelectorAll('.reference-window:not([hidden]) .reference-title')].some((t) => t.textContent.startsWith('child'))`);
    assert.equal(await editor('editor.currentCircuitName'), 'amp', 'the editor stays on its design');
    // Again: the window already showing it, not a second one.
    await menuFor('.note-design:not(.broken)');
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent === 'Show in a reference window').click()`);
    assert.equal(await h.evaluate(`document.querySelectorAll('.reference-window:not(.model-window)').length`), 1);
    await h.evaluate(`document.querySelector('.reference-window .floating-window-close')?.click()`);
  });

  test('a citation reads [N] and a click goes to its source in the list, in the window', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('notes set "Level shifting [^https://example.com/cls|CLS paper], again [^https://example.com/cls]."')`);
    if (await h.evaluate(`document.querySelector('.notes-window').hidden`)) await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-view:not([hidden]) .note-references')`);
    const view = await h.evaluate(`(() => {
      const v = document.querySelector('.notes-view');
      return { cites: [...v.querySelectorAll('.note-cite')].map((a) => a.textContent), entry: v.querySelector('#ref-1').textContent };
    })()`);
    assert.deepEqual(view, { cites: ['[1]', '[1]'], entry: 'CLS paper. https://example.com/cls' });
    await h.evaluate(`document.querySelector('.note-cite').click()`);
    assert.equal(await h.evaluate(`location.hash`), '', 'the page stays where it is');
    await h.evaluate(`window.__run('notes clear')`);
  });

  test('Outline starts empty notes from the drawing, one undo step, and leaves when there are notes', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('notes clear')`);
    if (await h.evaluate(`document.querySelector('.notes-window').hidden`)) await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden])')`);
    await h.until(`document.querySelector('.notes-outline').hidden === false`);
    await h.click('.notes-outline');
    await h.until(`document.querySelector('.notes-source').value.startsWith('# amp')`);
    assert.match(await editor('editor.circuit.notes'), /^# amp\n\nAuthor: Your name\n\n\[TOC\]\n\n## Circuit\n\nText about the circuit\.\n\n!\[\[circuit\|The circuit\.\]\]/);
    assert.equal(await h.evaluate(`document.querySelector('.notes-outline').hidden`), true);
    await h.evaluate(`document.querySelector('.notes-source').blur()`);
    await h.key('z', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes === '')`);
  });

  test('the report example keeps its math labels\' measured sizes: figures drawn outside the editor are framed as the editor frames them', async () => {
    const { reportExampleDesigns } = await import('../../src/web/examples/report-example.js');
    for (const { name, state } of reportExampleDesigns()) {
      await h.evaluate(`window.__load(${JSON.stringify(JSON.stringify(state))})`);
      const measured = await h.evaluate(`${h.module('main.js')}.then(async (m) => {
        const { editor } = await import('./editor-state.js');
        for (let i = 0; i < 4 && m.syncRenderedLabelMetrics(); i++) { editor.committedCanvasKey = ''; m.render(); }
        return Object.fromEntries(editor.circuit.toJSON().labels.filter((l) => l.mathBox).map((l) => [l.id, l.mathBox]));
      })`);
      const stored = Object.fromEntries(state.labels.filter((l) => l.mathBox).map((l) => [l.id, l.mathBox]));
      assert.deepEqual(stored, measured, `${name}: a stored math size is stale; measure the example again and save it`);
    }
  });

  test('Learn\'s report example opens unsaved, its integrator from the bundle, and saving keeps both designs', async () => {
    const exists = (name) => readFile(join(h.workspace, `${name}.json`), 'utf8').then(() => true, () => false);
    // Opened from Learn over the Atlas, it shows in the editor.
    await h.click('#app-mark');
    await h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return !!s && !s.busy; })`, 10000);
    await h.evaluate(`${h.module('help.js')}.then((m) => m.showHelp('tutorial'))`);
    await h.until(`!!document.getElementById('btn-report-example')?.getClientRects().length`);
    await h.click('#btn-report-example');
    // Unsaved changes are asked about first, as for any document.
    await h.until(`document.getElementById('switch-dialog').open || document.getElementById('circuit-name').value === 'report-example-modulator'`);
    if (await h.evaluate(`document.getElementById('switch-dialog').open`)) await h.click('#switch-dialog [value="discard"]');
    await h.until(`document.getElementById('circuit-name').value === 'report-example-modulator'`);
    await h.until(`${h.module('atlas.js')}.then((m) => !m.atlasSnapshot())`, 5000);
    assert.equal(await editor('editor.currentDocumentPath'), null, 'unsaved');
    assert.equal(await exists('report-example-modulator'), false);
    assert.equal(await exists('report-example-integrator'), false);
    // The integrator is known from the bundle: its section and link are whole.
    await h.until(`!!document.querySelector('.notes-view:not([hidden]) .note-section')`);
    assert.equal(await h.evaluate(`document.querySelector('.note-section .note-design').dataset.design`), 'report-example-integrator');
    assert.equal(await h.evaluate(`document.querySelector('.notes-view .note-design.broken')`), null);
    // H1's link peeks at it, unbroken.
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['H1']); m.render(); })`);
    if (!await h.evaluate(`${h.module('hierarchy.js')}.then((m) => m.linkBubbleFrames().length)`)) await h.key('o');
    await h.until(`!!document.querySelector('.link-bubble:not(.broken) image[href^="data:image/svg"]')`);
    assert.deepEqual(await h.evaluate(`${h.module('hierarchy.js')}.then((m) => m.openDesignBrokenLinks())`), []);
    await h.evaluate(`${h.module('export-ui.js')}.then((m) => m.exportCircuit({ content: 'report' }))`);
    await h.until(`document.getElementById('export-report-summary').textContent.includes('a section from another design')`);
    await h.evaluate(`document.getElementById('export-dialog').close()`);
    // The report's text faces load from the editor's fonts folder.
    assert.equal(await h.evaluate(`${h.module('drawing-export.js')}.then(async (m) => ((await m.embeddedReportFontFaces()).match(/font-family:"Latin Modern Roman";src:url\\(data:font\\/woff2;base64,/g) || []).length)`), 4);
    // Saving keeps the modulator, and the integrator beside it.
    await h.key('s', { ctrlKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.currentDocumentPath)`);
    // A file on disk, polled from Node.
    for (let i = 0; i < 50 && !await exists('report-example-integrator'); i++) await sleep(100);
    assert.equal(await exists('report-example-modulator'), true);
    const integrator = JSON.parse(await readFile(join(h.workspace, 'report-example-integrator.json'), 'utf8'));
    assert.match(integrator.notes, /^# SC integrator with correlated level shifting/);
  });

  test('Table, while writing, puts an empty table of the columns and rows picked at the caret', async () => {
    await h.click('.notes-edit');
    await typeNotes('Intro');
    assert.equal(await h.evaluate(`document.querySelector('.notes-table').hidden`), false, 'shown while writing');
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(5, 5); })()`);
    await h.click('.notes-table');
    await h.until(`!!document.querySelector('.table-size-grid')`);
    await h.evaluate(`document.querySelector('.table-size-cell[data-column="3"][data-row="2"]').dispatchEvent(new PointerEvent('pointerenter'))`);
    assert.equal(await h.evaluate(`document.querySelector('.context-menu-heading').textContent`), 'Table 3 × 2');
    assert.equal(await h.evaluate(`document.querySelectorAll('.table-size-cell.chosen').length`), 6);
    await h.click('.table-size-cell[data-column="3"][data-row="2"]');
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').value`), 'Intro\n\n|     |     |     |\n| --- | --- | --- |\n|     |     |     |\n');
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').selectionStart`), 9, 'the caret in the first heading cell');
    assert.match(await editor('editor.circuit.notes'), /\| --- \| --- \| --- \|/);
    await finish();
    await h.until(`!!document.querySelector('.notes-view table')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-table').hidden`), true, 'hidden when read');
  });

  test('Table, with the caret in a table, lines it up, moves and deletes its columns, and aligns one; Alt+Shift keys too', async () => {
    await h.click('.notes-edit');
    await typeNotes('| Part | W | L |\n|---|---|---|\n| M1 | 2u | 180n |');
    const value = () => h.evaluate(`document.querySelector('.notes-source').value`);
    const caretAt = (text) => h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); const at = f.value.indexOf(${JSON.stringify(text)}); f.setSelectionRange(at, at); })()`);
    const choose = async (label) => {
      await h.click('.notes-table');
      await h.until(`!!document.querySelector('.context-menu-heading')?.textContent.startsWith('Table 3')`);
      await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(label)})).click()`);
    };
    await caretAt('2u');
    await choose('Format');
    assert.equal(await value(), '| Part | W   | L    |\n| ---- | --- | ---- |\n| M1   | 2u  | 180n |');
    await choose('Move column right');
    assert.equal(await value(), '| Part | L    | W   |\n| ---- | ---- | --- |\n| M1   | 180n | 2u  |');
    assert.equal(await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); return f.value.slice(f.selectionStart, f.selectionStart + 2); })()`), '2u', 'the caret stays in its cell');
    // The heading row cannot be deleted.
    await caretAt('Part');
    await h.click('.notes-table');
    await h.until(`!!document.querySelector('.context-menu-heading')?.textContent.startsWith('Table 3')`);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith('Delete row')).disabled`), true);
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu .context-submenu button')].find((b) => b.textContent.startsWith('Right')).click()`);
    assert.equal(await value(), '| Part | L    | W   |\n| ---: | ---- | --- |\n|   M1 | 180n | 2u  |');
    // Alt+Shift+→ moves the caret's column; the field's own undo takes it back.
    const key = (k) => h.evaluate(`document.querySelector('.notes-source').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, altKey: true, shiftKey: true, bubbles: true, cancelable: true }))`);
    await caretAt('L ');
    await key('ArrowRight');
    assert.equal((await value()).split('\n')[0], '| Part | W   | L    |');
    await h.evaluate(`document.execCommand('undo')`);
    assert.equal((await value()).split('\n')[0], '| Part | L    | W   |');
    await caretAt('L ');
    await choose('Delete column');
    assert.equal(await value(), '| Part | W   |\n| ---: | --- |\n|   M1 | 2u  |');
    await finish();
    await h.until(`!!document.querySelector('.notes-view table')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-view th').style.textAlign`), 'right');
  });

  test('the Table menu stays in the window: with no room under its button it opens above it, and a submenu opens on the side with room', async () => {
    await h.click('.notes-edit');
    await typeNotes('| a | b |\n|---|---|\n| 1 | 2 |');
    const win = `document.querySelector('.notes-table').closest('.floating-window')`;
    // The window's footer at the page's bottom, its side at the right edge.
    // Moved until it stays there: its opening animation can still run, and
    // the window can place itself again when its size changes.
    const atTheCorner = `(() => { const w = ${win}; const box = w.getBoundingClientRect(); if (box.bottom > window.innerHeight - 12 && box.right > window.innerWidth - 12) return true; w.style.top = (parseFloat(getComputedStyle(w).top) + window.innerHeight - 8 - box.bottom) + 'px'; w.style.left = (parseFloat(getComputedStyle(w).left) + window.innerWidth - 8 - box.right) + 'px'; return false; })()`;
    await h.until(atTheCorner);
    await h.settle();
    await h.until(atTheCorner);
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(2, 2); })()`);
    await h.click('.notes-table');
    await h.until(`document.querySelector('#component-context-menu .context-menu-heading')?.textContent === 'Table 2 × 2'`);
    await h.settle();
    const [menu, button, height] = await h.evaluate(`[document.getElementById('component-context-menu').getBoundingClientRect().toJSON(), document.querySelector('.notes-table').getBoundingClientRect().toJSON(), window.innerHeight]`);
    assert.ok(menu.bottom <= height, `the menu ends at ${menu.bottom}, in the window's ${height}`);
    assert.ok(menu.bottom <= button.top, `the menu ends at ${menu.bottom}, above the button at ${button.top}`);
    // Align column's submenu opens on the side with room.
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith('Align column')).focus()`);
    const [submenu, width] = await h.evaluate(`[document.querySelector('#component-context-menu .context-submenu.open').getBoundingClientRect().toJSON(), window.innerWidth]`);
    assert.ok(submenu.right <= width && submenu.left >= 0, `the submenu spans ${submenu.left}..${submenu.right} of ${width}`);
    await h.evaluate(`document.getElementById('component-context-menu').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
    await h.until(`document.getElementById('component-context-menu').hidden`);
    await finish();
  });

  test('a table with a caption line is shown numbered, its caption over it; [[# offers its name', async () => {
    await h.click('.notes-edit');
    await typeNotes('See [[#gains]].\n\n| a | b |\n|---|---|\n| 1 | 2 |\nTable: Gains. {#gains}\n\n[[#ga');
    // Completion after [[# offers the table's name.
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await h.until(`[...document.querySelectorAll('#notes-suggestions .notes-suggestion-name')].some((o) => o.textContent === 'gains')`);
    await typeNotes('See [[#gains]].\n\n| a | b |\n|---|---|\n| 1 | 2 |\nTable: Gains. {#gains}');
    await finish();
    await h.until(`!!document.querySelector('.notes-view figure.note-table-figure table')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-view figure.note-table-figure figcaption').textContent`), 'Table 1 Gains.');
    assert.equal(await h.evaluate(`document.querySelector('.notes-view .note-figure-ref').textContent`), 'Table 1');
  });

  test('text pasted from a spreadsheet asks Table or Text at the caret; Esc pastes the text', async () => {
    await h.click('.notes-edit');
    await typeNotes('Intro');
    const paste = (text) => h.evaluate(`(() => {
      const f = document.querySelector('.notes-source');
      f.focus();
      f.setSelectionRange(f.value.length, f.value.length);
      const data = new DataTransfer();
      data.setData('text/plain', ${JSON.stringify(text)});
      f.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    const value = () => h.evaluate(`document.querySelector('.notes-source').value`);
    const choose = (text) => h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)})).click()`);
    const sheet = 'Part\tW\tL\r\nM1\t2u\t180n\r\nM2 | M3\t4u\t180n\r\n';
    await paste(sheet);
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu .context-menu-heading').textContent`), 'Paste');
    assert.equal(await h.evaluate(`document.activeElement.textContent`), 'Table (3 × 3)', 'Enter takes the table');
    await choose('Table');
    assert.equal(await value(), 'Intro\n\n| Part     | W   | L    |\n| -------- | --- | ---- |\n| M1       | 2u  | 180n |\n| M2 \\| M3 | 4u  | 180n |\n');
    await typeNotes('Intro ');
    await paste('a,b\n1,2');
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await choose('Text');
    assert.equal(await value(), 'Intro a,b\n1,2');
    await typeNotes('Intro ');
    await paste('a,b\n1,2');
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await h.until(`document.querySelector('.component-context-menu').hidden`);
    assert.equal(await value(), 'Intro a,b\n1,2', 'closed without a choice: the text');
    // In a table, the cells are its rows, with no question, as in a table on the drawing.
    await typeNotes('| a | b |\n| - | - |\n| 1 | 2 |');
    await paste('3,4\n5,6');
    assert.equal(await value(), '| a   | b   |\n| --- | --- |\n| 1   | 2   |\n| 3   | 4   |\n| 5   | 6   |');
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), true);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').hidden`), false, 'still writing');
    await finish();
  });

  test('a picture past the most that the notes keep is refused, and the button of a design opened reads Edit', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    await h.evaluate(`${h.module('editor-state.js')}.then(({ editor }) => {
      const ids = Array.from({ length: 64 }, (_, i) => i + 1);
      editor.circuit.pictures = Object.fromEntries(ids.map((id) => [id, ${JSON.stringify(png)}]));
    })`);
    if (await h.evaluate(`document.querySelector('.notes-source').hidden`)) await h.click('.notes-edit');
    const full = Array.from({ length: 64 }, (_, i) => `![](picture:${i + 1})`).join('\n\n');
    await typeNotes(full);
    await h.evaluate(`(() => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(4)], 'shot.png', { type: 'image/png' }));
      document.querySelector('.notes-source').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    })()`);
    await h.until(`document.body.textContent.includes('The notes have 64 pictures')`);
    assert.equal(await editor('Object.keys(editor.circuit.pictures).length'), 64);
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').value`), full);
    assert.equal(await h.evaluate(`document.querySelector('.notes-edit').title`), 'Done (Esc)');
    await h.evaluate(`${h.module('notes-window.js')}.then((m) => m.notesDocumentShown())`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-edit').title`), 'Edit (double-click)');
    await typeNotes('');
  });

  test('a double-click on a picture on the drawing opens its options; its name places it in the notes', async () => {
    const id = await h.evaluate(`Promise.all([${h.module('editor-state.js')}, ${h.module('main.js')}]).then(([s, m]) => {
      const box = s.editor.circuit.addAnnotation('box', { x: 2000, y: 0, end: { x: 2160, y: 120 }, image: { src: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', aspect: 4 / 3 } });
      m.render();
      return box.id;
    })`);
    const p = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(2080, 60))`);
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 1 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 1 });
    await h.mouse('mousePressed', p.x, p.y, { clickCount: 2 });
    await h.mouse('mouseReleased', p.x, p.y, { clickCount: 2 });
    await h.until(`!!document.querySelector('#picture-dialog[open]')`);
    // A name another target has is refused in the dialog.
    await h.evaluate(`(() => { const f = document.getElementById('picture-name'); f.value = 'circuit'; f.dispatchEvent(new Event('input')); })()`);
    await h.click('#picture-submit');
    assert.match(await h.evaluate(`document.querySelector('#picture-dialog .page-guide-error').textContent`), /taken/);
    await h.evaluate(`(() => { const f = document.getElementById('picture-name'); f.value = 'Scope'; f.dispatchEvent(new Event('input'));
      f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
    await h.until(`!document.getElementById('picture-dialog')`);
    assert.equal(await editor(`editor.circuit.labels.get(${JSON.stringify(id)}).image.name`), 'Scope');
    await h.click('.notes-edit');
    await typeNotes('See [[#scope]].\n\n![[Scope|The bench.]]');
    await finish();
    await h.until(`!!document.querySelector('.notes-view .note-figure-ref')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-view .note-figure-ref').textContent`), 'Fig. 1');
    // Undo takes the notes back, then the name.
    await h.key('u');
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.notes.includes('Scope'))`);
    await h.key('u');
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.labels.get(${JSON.stringify(id)})?.image.name)`);
  });

  test('Add to notes in a right-click menu puts a figure in its section; a part gets a line to write; Insert adds the missing figures', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('notes clear')`);
    if (await h.evaluate(`document.querySelector('.notes-window').hidden`)) await h.key('N', { shiftKey: true });
    await h.click('.notes-edit');
    await h.evaluate(`window.__run('partstable')`);
    await h.evaluate(`window.__run('beats add')`).catch(() => {});
    const menuItem = async (target, text) => {
      await h.evaluate(`Promise.all([${h.module('context-menu.js')}, ${h.module('editor-state.js')}]).then(([menu, { editor }]) => {
        const target = ${target};
        menu.selectContextTarget(target);
        menu.openComponentContextMenu(target, 300, 200);
        [...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith(${JSON.stringify(text)})).click();
      })`);
    };
    const table = `{ kind: 'label', value: [...editor.circuit.labels.values()].find((l) => l.table) }`;
    await typeNotes('# Amp\n\n## Sizing\n\nMy text.\n\n## Last\n\nEnd.');
    await finish();
    await menuItem(table, 'Add to notes');
    await h.until(`!!document.querySelector('.notes-view .note-figure')`);
    assert.match(await editor('editor.circuit.notes'), /## Sizing\n\nMy text\.\n\n!\[\[T\d+\|[^\]]+\]\]\n\n## Last\n\nEnd\.$/);
    // There already: the item shows it, and adds no second one.
    const once = await editor('editor.circuit.notes');
    await menuItem(table, 'Show in notes');
    await h.settle();
    assert.equal(await editor('editor.circuit.notes'), once);
    // One undo step.
    await h.key('u');
    await h.until(`${h.module('editor-state.js')}.then((m) => !m.editor.circuit.notes.includes('![['))`);
    // A part: a line about it, the text cursor at its end.
    await menuItem(`{ kind: 'component', value: editor.circuit.components.get('M1') }`, 'Add to notes');
    await h.until(`!document.querySelector('.notes-source').hidden && document.querySelector('.notes-source').value.includes('- @M1: ')`);
    const line = await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); return [f.value.slice(0, f.selectionStart).split('\\n').at(-1), document.activeElement === f]; })()`);
    assert.deepEqual(line, ['- @M1: ', true]);
    // Insert… adds what the notes do not show.
    await h.evaluate(`document.querySelector('.notes-insert').click()`);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => /missing figure/.test(b.textContent)).click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => /!\\[\\[circuit\\|/.test(m.editor.circuit.notes) && /!\\[\\[T\\d/.test(m.editor.circuit.notes))`);
    assert.match(await editor('editor.circuit.notes'), /My text\./);
    await h.evaluate(`document.querySelector('.notes-insert').click()`);
    assert.equal(await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].some((b) => /missing figure/.test(b.textContent))`), false, 'none missing now');
    await h.evaluate(`${h.module('context-menu.js')}.then((m) => m.closeComponentContextMenu())`);
    await finish();
  });

  test('Check lists what to look at, only when opened; a row goes to its line, and Add puts a figure in', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('notes clear')`);
    if (await h.evaluate(`document.querySelector('.notes-window').hidden`)) await h.key('N', { shiftKey: true });
    if (await h.evaluate(`document.querySelector('.notes-source').hidden`)) await h.click('.notes-edit');
    await typeNotes('# Amp\n\nText about the circuit.\n\n@M1 and @M9.');
    await finish();
    assert.equal(await h.evaluate(`document.querySelector('.notes-check').hidden`), true, 'not before the user asks');
    const off = await h.evaluate(`getComputedStyle(document.querySelector('.notes-check-run')).backgroundColor`);
    await h.click('.notes-check-run');
    // Open, the list is between the notes and its button, and the button shows it.
    await h.until(`getComputedStyle(document.querySelector('.notes-check-run')).backgroundColor !== ${JSON.stringify(off)}`);
    assert.deepEqual(await h.evaluate(`(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const list = box('.notes-check');
      return [list.top >= box('.notes-window .notes-body').bottom - 1, list.bottom <= box('.notes-check-run').top];
    })()`), [true, true]);
    const groups = () => h.evaluate(`[...document.querySelectorAll('.notes-check .check-group')].map((g) => [g.querySelector('summary span').textContent, [...g.querySelectorAll('.check-issue')].map((b) => b.textContent)])`);
    assert.deepEqual(await groups(), [
      ['Not written', ['Text about the circuit.']],
      ['Problems', ['No part or net has the name M9.']],
      ['Figures not in the notes', ['circuit: the drawing without its figures']],
      ['Parts not mentioned', ['RD']],
    ]);
    await h.click('.notes-check .check-issue');
    assert.equal(await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); return f.value.slice(f.selectionStart, f.selectionEnd); })()`), 'Text about the circuit.');
    // Written, the list follows.
    await typeNotes('# Amp\n\nA gain stage with @RD.\n\n@M1.');
    await finish();
    await h.until(`document.querySelectorAll('.notes-check .check-group').length === 1`);
    await h.click('.notes-check .check-fix');
    await h.until(`document.querySelector('.notes-check')?.textContent === 'No issues found'`);
    assert.match(await editor('editor.circuit.notes'), /!\[\[circuit\|The circuit\.\]\]/);
    await h.click('.notes-check-run');
    assert.equal(await h.evaluate(`document.querySelector('.notes-check').hidden`), true);
  });

  test('long notes leave the check list its room, and its top edge drags to another height, kept for the next time', async () => {
    await h.evaluate(`window.__run(${JSON.stringify(`notes set ${'A line of text. '.repeat(1500)}`)})`);
    await h.click('.notes-check-run');
    const sizes = () => h.evaluate(`(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const list = box('.notes-check');
      const edge = box('.notes-check-resizer');
      return { list: Math.round(list.height), window: Math.round(box('.notes-window').height), notes: Math.round(box('.notes-window .notes-body').height), x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
    })()`);
    const drag = async (dy) => {
      const { x, y } = await sizes();
      await h.mouse('mousePressed', x, y);
      await h.mouse('mouseMoved', x, y + dy / 2);
      await h.mouse('mouseMoved', x, y + dy);
      await h.mouse('mouseReleased', x, y + dy);
    };
    await h.evaluate(`window.__run('add resistor R20 --at 2000 0')`);
    for (let i = 21; i < 32; i += 1) await h.evaluate(`window.__run('add resistor R${i} --at ${i * 400} 0')`);
    await h.until(`document.querySelectorAll('.notes-check .check-issue').length > 12`);
    const first = await sizes();
    assert.ok(first.list > 200, `the list is ${first.list} px high`);
    await drag(-100);
    const larger = await sizes();
    assert.deepEqual([larger.list, larger.window], [first.list + 100, first.window], 'the notes give the room, not the window');
    // Dragged far, the notes keep a part of the window; so does the list.
    await drag(-2000);
    assert.equal((await sizes()).notes, 80);
    await drag(2000);
    assert.equal((await sizes()).list, 80);
    await drag(-70);
    await h.evaluate(`document.querySelector('.notes-check-resizer').focus()`);
    for (const type of ['rawKeyDown', 'keyUp']) await h.send('Input.dispatchKeyEvent', { type, key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    assert.equal((await sizes()).list, 166);
    // The source, when open, shares the window the same way.
    await h.click('.notes-edit');
    assert.equal((await sizes()).list, 166);
    assert.ok(await h.evaluate(`document.querySelector('.notes-source').getBoundingClientRect().bottom <= document.querySelector('.notes-check-resizer').getBoundingClientRect().top`));
    await finish();
    // A new page has the height too; the list itself opens only when asked.
    // From a design with no changes: the page asks about nothing.
    await h.open('child');
    await h.evaluate(`window.__oldPage = true`);
    await h.send('Page.reload');
    await h.until(`!window.__oldPage && document.readyState === 'complete' && typeof window.__run === 'function' && !document.getElementById('startup-cover')`);
    // The editor starts on the Atlas.
    await h.evaluate(`document.getElementById('atlas').hidden || document.getElementById('atlas-close').click()`);
    await h.open('amp');
    await h.evaluate(`window.__run(${JSON.stringify(`notes set ${'A line of text. '.repeat(1500)}`)})`);
    for (let i = 20; i < 32; i += 1) await h.evaluate(`window.__run('add resistor R${i} --at ${i * 400} 0')`);
    if (await h.evaluate(`document.querySelector('.notes-window')?.hidden ?? true`)) await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden])')`);
    assert.equal(await h.evaluate(`document.querySelector('.notes-check').hidden`), true);
    await h.click('.notes-check-run');
    assert.equal((await sizes()).list, 166, 'kept');
    await h.evaluate(`document.querySelector('.notes-check-resizer').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    assert.notEqual((await sizes()).list, 166);
    await h.click('.notes-check-run');
    for (let i = 20; i < 32; i += 1) await h.evaluate(`window.__run('rm R${i}')`);
  });

  test('AI… copies a prompt, reads the answer pasted back, shows its changes, and applies the chosen ones as one undo step', async () => {
    await h.evaluate(`(() => { window.__copied = null; navigator.clipboard.writeText = async (text) => { window.__copied = text; }; })()`);
    await h.evaluate(`window.__run('notes set # Amp')`);
    await h.evaluate(`window.__run('notes append The gain is low.')`);
    await h.evaluate(`window.__run('notes append Last line.')`);
    const before = await editor('editor.circuit.notes');
    await h.click('.notes-ai');
    await h.until(`!!document.getElementById('ai-dialog')?.open`);
    await h.evaluate(`document.getElementById('ai-request').value = 'Explain the gain.'`);
    await h.click('#ai-copy');
    await h.until(`window.__copied?.includes('Explain the gain.')`);
    assert.match(await h.evaluate(`window.__copied`), /## Netlist: nets\n[^#]*M1\.d[^#]*## [^]*The notes do not mention these parts: @M1, @RD\./);
    assert.match(await h.evaluate(`document.querySelector('.ai-dialog .ai-contains').textContent`), /the \d+ items that Check finds/);
    const mark = await h.evaluate(`window.__copied.match(/%%% NOTES [0-9a-f]{8}/)[0]`);
    const paste = (text) => h.evaluate(`(() => { const f = document.getElementById('ai-answer'); f.value = ${JSON.stringify(text)}; f.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const state = () => h.evaluate(`(() => {
      const d = document.getElementById('ai-dialog');
      const alert = d.querySelector('[role=alert]');
      return { error: alert.hidden ? '' : alert.textContent, warnings: [...d.querySelectorAll('.ai-warnings li')].map((n) => n.textContent), changes: d.querySelectorAll('.notes-diff-change').length, apply: d.querySelector('#ai-apply').disabled ? null : d.querySelector('#ai-apply').textContent };
    })()`);
    // Cut off: refused, with nothing to apply.
    await paste(`${mark}\n# Amp\nThe gain`);
    assert.deepEqual(await state(), { error: 'The answer has no line "%%% END" after the notes. The answer is not complete.', warnings: [], changes: 0, apply: null });
    await paste(`Sure!\n\n\`\`\`\`\n${mark}\n# Amp\nThe gain is high.\nLast line.\n\n@M1 and @M9 set it.\n%%% END\n\`\`\`\``);
    assert.deepEqual(await state(), { error: '', warnings: ['No part or net has the name M9.'], changes: 2, apply: 'Apply' });
    assert.deepEqual(await h.evaluate(`[document.querySelector('.notes-diff del').textContent, document.querySelector('.notes-diff ins').textContent]`), ['low', 'high']);
    await h.click('#ai-correct');
    await h.until(`window.__copied.includes('- No part or net has the name M9.')`);
    // The second change left out.
    await h.evaluate(`document.querySelectorAll('.notes-diff-change input')[1].click()`);
    assert.equal((await state()).apply, 'Apply 1 of 2');
    await h.click('#ai-apply');
    await h.until(`!document.getElementById('ai-dialog')`);
    assert.equal(await editor('editor.circuit.notes'), before.replace('low', 'high'));
    await h.evaluate(`document.activeElement?.blur()`);
    await h.key('u');
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.notes === ${JSON.stringify(before)})`);
  });

  test('an AI answer applied with the source open changes the source, a removed line too, and the field\'s own undo takes it back', async () => {
    await h.click('.notes-edit');
    const before = '# Amp\n\nOne line.\nA line to remove.\nLast line.';
    await typeNotes(before);
    const answer = async (text) => {
      await h.evaluate(`window.__copied = null`);
      await h.click('.notes-ai');
      await h.click('#ai-copy');
      await h.until(`!!window.__copied`);
      await h.evaluate(`(() => {
        const f = document.getElementById('ai-answer');
        f.value = window.__copied.match(/%%% NOTES [0-9a-f]{8}/)[0] + ${JSON.stringify(`\n${text}\n%%% END`)};
        f.dispatchEvent(new Event('input', { bubbles: true }));
        document.getElementById('ai-apply').click();
      })()`);
      await h.until(`!document.getElementById('ai-dialog')`);
      return [await h.evaluate(`document.querySelector('.notes-source').value`), await editor('editor.circuit.notes')];
    };
    const removed = before.replace('A line to remove.\n', '');
    assert.deepEqual(await answer(removed), [removed, removed]);
    const written = removed.replace('One line.', 'One longer line.');
    assert.deepEqual(await answer(written), [written, written]);
    await h.evaluate(`(() => { document.querySelector('.notes-source').focus(); document.execCommand('undo'); document.execCommand('undo'); })()`);
    await h.until(`document.querySelector('.notes-source').value === ${JSON.stringify(before)}`);
    await finish();
  });

  test('another design shows its own notes, and n closes the window', async () => {
    await h.open('child');
    await h.until(`!document.querySelector('.notes-view h3') && document.querySelector('.notes-source')?.hidden === false || !!document.querySelector('.notes-empty:not([hidden])')`);
    assert.equal(await editor('editor.circuit.notes'), '');
    await h.key('N', { shiftKey: true });
    assert.equal(await h.evaluate(`document.querySelector('.notes-window').hidden`), true);
  });

  test('Esc with the rendered notes clicked closes the window, as after the find bar closes', async () => {
    const escape = async () => {
      for (const type of ['rawKeyDown', 'keyUp']) await h.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
      await h.settle();
    };
    const openWith = async (text) => {
      await editor(`(editor.circuit.notes = ${JSON.stringify(text)}, true)`);
      await h.key('N', { shiftKey: true });
      await h.until(`!!document.querySelector('.notes-window:not([hidden]) .notes-view:not([hidden]) p')`);
      const p = await h.evaluate(`(() => { const r = document.querySelector('.notes-view p').getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2 }; })()`);
      await h.tap(p.x, p.y);
      await h.until(`document.activeElement === document.querySelector('.notes-view')`);
    };
    await h.open('amp');
    await openWith('Some notes on the bias.');
    await escape();
    await h.until(`document.querySelector('.notes-window').hidden`);
    await openWith('Some notes on the bias.');
    for (const type of ['rawKeyDown', 'keyUp']) await h.send('Input.dispatchKeyEvent', { type, key: 'f', code: 'KeyF', windowsVirtualKeyCode: 70, modifiers: 2 });
    await h.until(`document.activeElement === document.querySelector('.notes-find-input')`);
    await escape();
    assert.equal(await h.evaluate(`document.querySelector('.notes-window').hidden`), false, 'the first Esc closes the find bar');
    await escape();
    await h.until(`document.querySelector('.notes-window').hidden`);
  });

  test('Insert shows the drawing, the tables, and the other designs in groups. A choice goes in on a separate line with the caption selected', async () => {
    await h.open('amp');
    await h.evaluate(`window.__run('table 1200 0 | A | B | \\\\\\\\ | --- | --- | \\\\\\\\ | 1 | 2 |')`);
    await editor(`(editor.circuit.notes = 'Intro', true)`);
    await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden])')`);
    await h.click('.notes-edit');
    assert.equal(await h.evaluate(`document.querySelector('.notes-insert').hidden`), false, 'shown while writing');
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(5, 5); })()`);
    await h.click('.notes-insert');
    await h.until(`document.querySelector('.context-menu-heading')?.textContent === 'Insert'`);
    const menu = () => h.evaluate(`[...document.querySelectorAll('#component-context-menu > button, #component-context-menu > .context-menu-group > button')].map((b) => b.firstChild.textContent)`);
    assert.deepEqual(await menu(), ['circuit', 'drawing', '2 missing figures', 'Tables', 'Designs']);
    const submenu = (title) => h.evaluate(`(() => { const trigger = [...document.querySelectorAll('#component-context-menu > button')].find((b) => b.firstChild.textContent === ${JSON.stringify(title)}); trigger.click(); return [...trigger.nextElementSibling.querySelectorAll('button')].map((b) => [b.firstChild.textContent, b.querySelector('small').textContent]); })()`);
    // The earlier tests save more designs to the workspace.
    assert.deepEqual((await submenu('Designs')).find(([name]) => name === 'child'), ['child', 'design, as a section']);
    const tables = await submenu('Tables');
    assert.equal(tables.length, 1);
    assert.equal(tables[0][1], 'table');
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu .context-submenu.open button')][0].click()`);
    const id = tables[0][0];
    assert.equal(await h.evaluate(`document.querySelector('.notes-source').value`), `Intro\n\n![[${id}|Table.]]\n`);
    assert.equal(await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); return f.value.slice(f.selectionStart, f.selectionEnd); })()`), 'Table.', 'the caption selected');
    assert.equal(await editor('editor.circuit.notes'), `Intro\n\n![[${id}|Table.]]\n`);
    // A design is a section. It has no caption, and the text cursor goes after it.
    await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); })()`);
    await h.click('.notes-insert');
    await h.until(`document.querySelector('.context-menu-heading')?.textContent === 'Insert'`);
    await submenu('Designs');
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu .context-submenu.open button')].find((b) => b.firstChild.textContent === 'child').click()`);
    const field = await h.evaluate(`(() => { const f = document.querySelector('.notes-source'); return [f.value, f.selectionStart === f.selectionEnd && f.value.slice(0, f.selectionStart).endsWith('![[child]]')]; })()`);
    assert.deepEqual(field, [`Intro\n\n![[${id}|Table.]]\n\n![[child]]\n`, true]);
    await finish();
    await h.key('N', { shiftKey: true });
  });

  test('Undo a moment after typing takes back those notes alone, and Redo brings them back', async () => {
    await writeFile(join(h.workspace, 'undone.json'), JSON.stringify(amplifier()));
    await h.open('undone');
    if (!await h.evaluate(`!!document.querySelector('.notes-window:not([hidden])')`)) await h.key('N', { shiftKey: true });
    await h.until(`!!document.querySelector('.notes-window:not([hidden])')`);
    const kept = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => ({ notes: m.editor.circuit.notes, part: m.editor.circuit.components.has('R9') }))`);
    const before = await kept();
    await h.evaluate(`window.__run('add resistor R9 --at 2400 2400')`);
    if (await h.evaluate(`document.querySelector('.notes-source').hidden`)) await h.evaluate(`document.querySelector('.notes-view').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await h.until(`!document.querySelector('.notes-source').hidden`);
    const type = (text) => h.evaluate(`(() => { const field = document.querySelector('.notes-source'); field.focus(); field.value += ${JSON.stringify(text)}; field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    // No pause between the typing and Undo.
    await type(' one');
    const typed = await kept();
    await h.click('#btn-undo');
    assert.deepEqual(await kept(), { notes: before.notes, part: true }, 'only the notes');
    await h.runTimers(2000);
    await h.click('#btn-redo');
    assert.deepEqual(await kept(), typed);
    // A drawing edit at once after typing: two steps.
    await type(' two');
    await h.evaluate(`window.__run('rm R9')`);
    assert.equal((await kept()).part, false);
    await h.click('#btn-undo');
    assert.equal((await kept()).part, true);
    await h.click('#btn-undo');
    assert.deepEqual(await kept(), typed);
  });
});
