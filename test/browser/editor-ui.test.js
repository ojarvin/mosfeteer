/**
 * The editor's chrome in a browser: menus, settings, the look shared by
 * the windows' cards and fields, and what makes a design unsaved.
 */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, sleep, browserSkip } from './harness.js';
import { amplifier, editing, modulator } from './fixtures.js';
import { Circuit } from '../../src/core/model.js';
import { runCommand } from '../../src/core/commands.js';
import { COLOR_PALETTE } from '../../src/core/style.js';

describe('editor chrome', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amplifier: amplifier(), modulator: modulator(), edit: editing() }, width: 1500, height: 950 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const style = (selector, property) => h.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? getComputedStyle(el).getPropertyValue(${JSON.stringify(property)}) : null; })()`);
  const at = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const unsaved = () => h.evaluate(`${h.module('document-session.js')}.then((m) => m.hasUnsavedChanges())`);

  test('a right click on a part opens its menu, Delete last in its own group, with no Close item', async () => {
    await h.open('amplifier');
    const p = await at(0, -320);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    // The menu's last group holds Delete alone.
    const last = await h.evaluate(`[...document.querySelector('.component-context-menu').lastElementChild.querySelectorAll('button')].map((b) => b.textContent.trim())`);
    assert.equal(last.length, 1);
    assert.match(last[0], /^Delete/);
    const items = await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].map((b) => b.textContent.trim())`);
    assert.ok(!items.some((item) => /^Close/.test(item)));
    await h.key('Escape');
  });

  test('a context menu opened low in the window moves up to fit, and its keys read one way', async () => {
    await h.open('amplifier');
    // Opened near the bottom: the menu is taller than the room under it.
    await h.evaluate(`Promise.all([${h.module('context-menu.js')}, ${h.module('editor-state.js')}]).then(([menu, { editor }]) => { const comp = [...editor.circuit.components.values()].find((c) => c.type === 'nmos'); menu.openComponentContextMenu({ kind: 'component', value: comp }, 300, innerHeight - 60); })`);
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.runTimers(1000);
    const box = await h.evaluate(`(() => { const m = document.querySelector('.component-context-menu'); return { top: parseFloat(m.style.top), height: m.offsetHeight, room: innerHeight }; })()`);
    assert.ok(box.top + box.height <= box.room - 4, JSON.stringify(box));
    const keys = await h.evaluate(`[...document.querySelectorAll('.component-context-menu kbd')].map((k) => k.textContent)`);
    assert.ok(keys.includes('Double-click') && keys.includes('Ctrl+R'), keys.join('|'));
    assert.ok(!keys.some((key) => /dbl|Ctrl\/Cmd/.test(key)), keys.join('|'));
    await h.key('Escape');
  });

  test('the count of a design check stays clear of the buttons in its heading', async () => {
    await h.open('amplifier');
    await h.click('#btn-check');
    await h.until(`!document.getElementById('btn-clear-check').hidden`);
    try {
      for (const width of [1500, 1280, 1000]) {
        await h.send('Emulation.setDeviceMetricsOverride', { width, height: 950, deviceScaleFactor: 1, mobile: false });
        await h.settle();
        const clear = await h.evaluate(`(() => {
          const count = document.getElementById('check-count').getBoundingClientRect();
          const again = document.getElementById('btn-check').getBoundingClientRect();
          return count.width > 0 && (count.right <= again.left || count.bottom <= again.top);
        })()`);
        assert.ok(clear, `a window ${width} px wide`);
      }
    } finally {
      await h.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
      await h.click('#btn-clear-check');
      await h.settle();
    }
  });

  test('the card of a tutorial shows over an open window', async () => {
    await h.open('amplifier');
    await h.evaluate(`document.getElementById('btn-window-plots').click()`);
    await h.until(`document.querySelector('.plots-window:not([hidden])')`);
    const front = await h.evaluate(`(() => {
      const card = document.getElementById('tutorial-card');
      const hidden = card.hidden;
      card.hidden = false;
      const r = document.querySelector('.plots-window').getBoundingClientRect();
      const pane = document.querySelector('.canvas-pane').getBoundingClientRect();
      card.style.left = (r.left - pane.left + 20) + 'px';
      const c = card.getBoundingClientRect();
      const on = document.elementFromPoint(c.left + c.width / 2, c.top + 4);
      const ok = card.contains(on);
      card.style.left = '';
      card.hidden = hidden;
      return ok;
    })()`);
    assert.ok(front);
    await h.click('.plots-window .floating-window-close');
  });

  test('the components list puts the rails and ports after the parts, under their own heading', async () => {
    await h.open('amplifier');
    const list = await h.evaluate(`[...document.getElementById('components-list').children].map((n) => n.classList.contains('list-subhead') ? '|' + n.textContent : n.dataset.type)`);
    const at = list.indexOf('|Rails and ports');
    assert.ok(at > 0, list.join(','));
    assert.ok(list.slice(0, at).every((type) => !['ground', 'supply', 'input', 'output'].includes(type)), list.join(','));
    assert.ok(list.slice(at + 1).every((type) => ['ground', 'supply', 'vcm', 'input', 'output', 'inputoutput', 'port', 'solder'].includes(type)), list.join(','));
  });

  test('a hint goes at Escape: the switch key with no switch selected says how, then Escape clears it', async () => {
    await h.open('amplifier');
    await h.key('Escape');
    await h.key('s');
    await h.until(`document.getElementById('status-message').textContent.startsWith('SWITCH:')`);
    await h.key('Escape');
    await h.until(`document.getElementById('status-message').textContent === ''`);
  });

  test('a menu entrance plays and lets go, so the glass behind its items blurs the drawing', async () => {
    await h.open('amplifier');
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    try {
      await h.until(`!document.documentElement.hasAttribute('data-reduce-motion')`);
      const p = await at(0, -320);
      await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
      await h.tap(p.x, p.y, { button: 'right' });
      await h.until(`!document.querySelector('.component-context-menu').hidden`);
      const menu = `document.querySelector('.component-context-menu')`;
      assert.ok(await h.evaluate(`${menu}.getAnimations({ subtree: true }).some((a) => a.animationName === 'context-menu-in')`), 'the entrance plays');
      // Held at its end, an opacity animation would keep the menu a backdrop
      // root, and the glass under its items would blur nothing.
      await h.until(`${menu}.getAnimations({ subtree: true }).length === 0`);
      assert.match(await h.evaluate(`getComputedStyle(${menu}, '::before').backdropFilter`), /blur/);
      // A submenu is a panel like the menu: it opens with the same entrance,
      // its items fade in with it, and it never fades as one of its parent's items.
      await h.evaluate(`[...${menu}.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith('Select')).click()`);
      await h.until(`!!${menu}.querySelector('.context-submenu.open')`);
      const sub = `${menu}.querySelector('.context-submenu.open')`;
      const played = await h.evaluate(`(() => { const s = ${sub}; const all = s.getAnimations({ subtree: true }); return { own: all.filter((a) => a.effect.target === s && !a.effect.pseudoElement).map((a) => a.animationName), glass: document.getAnimations().filter((a) => a.effect.target === s && a.effect.pseudoElement === '::before').map((a) => a.animationName), items: all.some((a) => a.effect.target !== s && a.animationName === 'menu-item-in') }; })()`);
      assert.deepEqual(played, { own: ['context-menu-in'], glass: ['glass-in'], items: true });
      await h.until(`${sub}.getAnimations({ subtree: true }).length === 0`);
      await h.key('Escape');
    } finally {
      await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    }
  });

  test('the insert tool is called Insert wherever it shows: its button, its mode, the analysis is Analysis', async () => {
    await h.open('amplifier');
    assert.equal(await h.evaluate(`document.getElementById('btn-mode-place').title`), 'Insert (i)');
    assert.equal(await h.evaluate(`document.getElementById('btn-analysis').title`), 'Analysis (Shift+S)');
    // What puts a figure on the drawing is Annotate (Annotate… where it offers
    // a choice); the rail's text, arrows, and boxes are Annotations.
    assert.equal(await h.evaluate(`document.getElementById('analysis-annotate').textContent.trim()`), 'Annotate…');
    assert.equal(await h.evaluate(`document.getElementById('btn-rail-annotate').textContent.trim()`), 'Annotations');
    assert.equal(await h.evaluate(`document.getElementById('btn-arrange-figures').textContent.trim()`), 'Arrange figures');
    await h.key('i');
    await h.until(`document.getElementById('status-mode').textContent === 'INSERT'`);
    await h.key('Escape');
    await h.key('Escape');
  });

  test('a new design\'s empty card lists the latest designs, and a click opens one', async () => {
    await h.open('amplifier');
    await h.click('#btn-new-document');
    await h.until(`!document.getElementById('empty-state').hidden && !document.querySelector('.empty-state-recent').hidden`);
    const names = await h.evaluate(`[...document.querySelectorAll('.empty-state-recent [data-recent-path] .empty-state-text')].map((n) => n.textContent)`);
    assert.deepEqual([...names].sort(), ['amplifier', 'edit', 'modulator']);
    await h.evaluate(`[...document.querySelectorAll('.empty-state-recent [data-recent-path]')].find((b) => b.textContent.includes('modulator')).click()`);
    await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => m.editor.currentDocumentPath?.endsWith('modulator.json'))`);
  });

  test('an on/off menu item ends in a switch that slides on and off; a one-of-several choice keeps its check mark', async () => {
    const knob = (selector) => h.evaluate(`(() => { const s = getComputedStyle(document.querySelector(${JSON.stringify(selector)}), '::after'); return { at: s.backgroundPosition, fill: s.backgroundColor, width: s.width, mark: s.content }; })()`);
    const was = await h.evaluate(`document.getElementById('btn-grid').getAttribute('aria-checked')`);
    const before = await knob('#btn-grid');
    await h.click('#btn-grid');
    const after = await knob('#btn-grid');
    await h.click('#btn-grid');
    const [on, off] = was === 'true' ? [before, after] : [after, before];
    assert.equal(on.at, '100% 50%');
    assert.equal(off.at, '0% 50%');
    assert.notEqual(on.fill, off.fill);
    assert.equal(on.width, '26px');
    // Items without a key hint end in the same switch.
    assert.equal((await knob('#btn-reduce-motion')).width, '26px');
    // The page guide is a choice among several: a check mark, not a switch.
    await h.click('#btn-settings');
    await h.until(`!document.getElementById('settings-menu').hidden`);
    assert.equal(await h.evaluate(`getComputedStyle(document.querySelector('#settings-menu [data-page-guide][aria-checked="true"]'), '::after').content`), '"✓"');
    await h.key('Escape');
    await h.until(`document.getElementById('settings-menu').hidden`);
  });

  test('the theme is a setting: its menu item switches the drawing dark and back', async () => {
    assert.ok(await h.evaluate(`!!document.querySelector('#settings-menu #btn-theme[role="menuitemcheckbox"]')`));
    const dark = () => h.evaluate(`document.documentElement.classList.contains('dark')`);
    const was = await dark();
    await h.click('#btn-theme');
    assert.equal(await dark(), !was);
    await h.click('#btn-theme');
    assert.equal(await dark(), was);
    // Chosen here, the theme no longer follows the system; asked to, it
    // follows the system's again, and keeps following it as it changes.
    const follows = () => h.evaluate(`document.getElementById('btn-theme-system').getAttribute('aria-checked')`);
    assert.equal(await follows(), 'false');
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }] });
    await h.click('#btn-theme-system');
    assert.equal(await follows(), 'true');
    await h.until(`document.documentElement.classList.contains('dark')`);
    await h.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
    await h.until(`!document.documentElement.classList.contains('dark')`);
    await h.click('#btn-theme');
    assert.equal(await follows(), 'false', 'a choice made here ends following');
    await h.click('#btn-theme');
  });

  test('every card opens with the same header, headings inside a card are quieter, hints sit close', async () => {
    await h.open('modulator');
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden`);
    await h.evaluate(`document.querySelector('.signal-flow-optimize').open = true`);
    for (const header of ['#analysis-signal-flow fieldset > legend', '.signal-flow-plots > .card-heading', '.signal-flow-optimize > summary']) {
      assert.equal(await style(header, 'text-transform'), 'uppercase', header);
    }
    assert.equal(await style('.signal-flow-optimize-heading', 'text-transform'), 'none');
    // A scrollbar appearing never reflows the window; a segmented control never wraps.
    assert.equal(await style('#analysis-dialog .analysis-scroll', 'scrollbar-gutter'), 'stable');
    assert.equal(await style('.analysis-mode', 'flex-wrap'), 'nowrap');
    // A hint stands below what it explains, pulled up inside a container that spaces its rows.
    assert.equal(await style('#analysis-signal-flow fieldset > .field-hint', 'margin-top'), '-4px');
    assert.equal(await style('#analysis-signal-flow .signal-flow-stale', 'margin-top') !== '-4px', true);
  });

  test('fields show what is typed: no ligatures join their characters', async () => {
    assert.equal(await style('#analysis-dialog input[type=text]', 'font-variant-ligatures'), 'none');
  });

  test('every floating window can be resized from each corner and each edge', async () => {
    await h.key('E');
    await h.until(`!!document.querySelector('.calculator-window:not([hidden])')`);
    const grips = await h.evaluate(`[...document.querySelectorAll('.floating-window')].filter((w) => !w.hidden).map((w) => w.querySelectorAll(':scope > .floating-window-grip').length)`);
    assert.ok(grips.length >= 2);
    assert.ok(grips.every((n) => n === 8), `${grips}`);
  });

  test('a calculator expression selects with the mouse; a click on a result still inserts it', async () => {
    await h.evaluate(`(() => { const line = document.querySelector('.calculator-line'); line.value = '20*log(123)'; line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.until(`!!document.querySelector('.calculator-entry:last-child .calculator-input')`);
    assert.equal(await style('.calculator-entry:last-child .calculator-input', 'user-select'), 'text');
    const box = await h.evaluate(`(() => { const r = document.querySelector('.calculator-entry:last-child .calculator-input').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2, w: r.width }; })()`);
    await h.mouse('mouseMoved', box.x + 1, box.y);
    await h.mouse('mousePressed', box.x + 1, box.y);
    await h.mouse('mouseMoved', box.x + box.w - 1, box.y, { buttons: 1 });
    await h.mouse('mouseReleased', box.x + box.w - 1, box.y);
    await h.settle();
    assert.equal(await h.evaluate(`String(window.getSelection())`), '20*log(123)');
    assert.equal(await h.evaluate(`document.querySelector('.calculator-line').value`), '', 'selecting is not inserting');
    await h.evaluate(`window.getSelection().removeAllRanges()`);
    await h.click('.calculator-entry:last-child');
    assert.match(await h.evaluate(`document.querySelector('.calculator-line').value`), /^41\.7/);
    await h.evaluate(`document.querySelector('.calculator-line').value = ''`);
  });

  test('the icons of the top bar and of the tool rail have one ink; only what is on is colored', async () => {
    const inks = `(() => {
      const found = {};
      for (const b of document.querySelectorAll('.toolbar button, .mode-toolbar button, #btn-fit')) {
        if (!b.getClientRects().length || !b.querySelector('svg') || b.id === 'btn-save' || b.getAttribute('aria-pressed') === 'true') continue;
        (found[getComputedStyle(b).color] ??= []).push(b.id || b.className);
      }
      return found;
    })()`;
    const wide = await h.evaluate(inks);
    assert.equal(Object.keys(wide).length, 1, JSON.stringify(wide));
    try {
      await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await h.settle();
      const phone = await h.evaluate(inks);
      assert.deepEqual(Object.keys(phone), Object.keys(wide), JSON.stringify(phone));
    } finally {
      await h.send('Emulation.clearDeviceMetricsOverride');
      await h.settle();
    }
  });

  test('the drawing of each icon in the top bar is at the middle height of its button', async () => {
    const off = await h.evaluate(`[...document.querySelectorAll('.toolbar .icon-button')]
      .filter((b) => b.getClientRects().length && b.querySelector('svg'))
      .map((b) => { const box = b.querySelector('svg').getBBox(); return [b.id, box.y + box.height / 2 - 12]; })
      .filter(([, y]) => Math.abs(y) > 0.3)`);
    assert.deepEqual(off, []);
  });

  test('window state never makes a design unsaved; an edit does, and leaving it asks to save, discard, or keep editing', async () => {
    await h.open('amplifier');
    assert.equal(await unsaved(), false);
    await h.evaluate(`(() => { const line = document.querySelector('.calculator-line'); line.value = '1+1'; line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); })()`);
    await h.settle();
    assert.equal(await unsaved(), false, 'a calculator result is window state');
    await h.evaluate(`window.__run('add resistor R9 --at 800 800')`);
    await h.settle();
    assert.equal(await unsaved(), true);
    await h.evaluate(`void ${h.module('document-session.js')}.then((m) => m.openDocumentPath(${JSON.stringify(`${h.workspace}/modulator.json`)}))`);
    await h.until(`document.getElementById('switch-dialog').open`);
    const choices = await h.evaluate(`[...document.querySelectorAll('#switch-dialog button[value]')].map((b) => b.value + ':' + b.textContent.trim())`);
    assert.deepEqual(choices.sort(), ['cancel:Keep editing', 'discard:Discard', 'save:Save']);
    await h.click('#switch-dialog button[value="cancel"]');
    assert.equal(await unsaved(), true, 'kept editing');
    await h.key('u');
  });

  const closeWindows = () => h.evaluate(`[...document.querySelectorAll('.floating-window:not([hidden]) .floating-window-close')].forEach((b) => b.click())`);
  const rightClick = async (x, y) => {
    await closeWindows();
    const p = await at(x, y);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.tap(p.x, p.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
  };

  test('a line\'s arrowheads are two toggles, its start and its end, sharing one setting', async () => {
    await h.open('edit');
    const line = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].find((l) => l.kind === 'line').id)`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection([${JSON.stringify(line)}]); m.render(); })`);
    const arrowhead = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(line)}).style.arrowhead || 'none')`);
    await h.click('#style-arrow-start');
    assert.equal(await arrowhead(), 'start');
    await h.click('#style-arrow-end');
    assert.equal(await arrowhead(), 'both');
    await h.click('#style-arrow-start');
    assert.equal(await arrowhead(), 'end');
    assert.equal(await h.evaluate(`document.getElementById('style-arrow-end').getAttribute('aria-pressed')`), 'true');
    for (const pattern of ['solid', 'dashed', 'dash-dot', 'dotted']) assert.ok(await h.evaluate(`!!document.querySelector('#style-panel [data-line-style="${pattern}"]')`), pattern);
  });

  test('Paste style in the context menu pastes all of a copied style, or one part of it, as it applies', async () => {
    const circuit = new Circuit();
    for (const line of ['add resistor R1 --at 0 400', 'annotation add A source 0 0 --align left', 'annotation add B target 0 200']) runCommand(circuit, line);
    Object.assign(circuit.labels.get('A').style, { color: 'red', mono: true, bold: false });
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const label = (id) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const l = m.editor.circuit.labels.get(${JSON.stringify(id)}); return { align: l.align, color: l.style.color ?? null, mono: l.style.mono === true, bold: l.style.bold !== false }; })`);
    const pasteItems = () => h.evaluate(`[...document.querySelectorAll('.component-context-menu .context-submenu[aria-label="Paste style"] button')].map((b) => b.childNodes[0].textContent.trim())`);
    const choose = (text) => h.evaluate(`[...document.querySelectorAll('.component-context-menu .context-submenu[aria-label="Paste style"] button')].find((b) => b.childNodes[0].textContent.trim() === ${JSON.stringify(text)}).click()`);
    const centre = (id) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const b = m.editor.circuit.labels.get(${JSON.stringify(id)}).bbox(); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })`);
    // Nothing copied yet: no Paste style.
    let at = await centre('B');
    await rightClick(at.x, at.y);
    assert.equal((await pasteItems()).length, 0);
    await h.key('Escape');
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection(['A']); m.render(); document.getElementById('canvas').focus(); })`);
    await h.key('c', { ctrlKey: true });
    at = await centre('B');
    await rightClick(at.x, at.y);
    assert.deepEqual(await pasteItems(), ['All', 'Color', 'Width', 'Bold', 'Italic', 'Monospace', 'Alignment']);
    // One part alone: the alignment, and nothing else.
    const before = await label('B');
    assert.notEqual(before.align, 'left');
    await choose('Alignment');
    assert.deepEqual(await label('B'), { ...before, align: 'left' });
    // Ctrl/Cmd+Shift+V, or All: the rest too.
    await h.evaluate(`document.getElementById('canvas').focus()`);
    await h.key('V', { ctrlKey: true, shiftKey: true });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get('B').style.color === 'red')`);
    assert.deepEqual(await label('B'), { align: 'left', color: 'red', mono: true, bold: false });
    // A part takes the color and width; the text's look does not apply to it.
    await rightClick(0, 400);
    assert.deepEqual(await pasteItems(), ['All', 'Color', 'Width']);
    await choose('Color');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('R1').style.color)`), 'red');
  });

  test('the context menu carries the style controls, keeps no duplicate ids, and stays open while styling', async () => {
    await h.open('edit');
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['R2']); m.render(); })`);
    await rightClick(600, 0);
    const strip = await h.evaluate(`(() => { const menu = document.querySelector('.component-context-menu'); return { controls: menu.querySelectorAll('[data-line-style], [data-arrow-end], [data-style-color], button[data-color]').length, ids: [...menu.querySelectorAll('[id]')].map((el) => el.id).filter((id) => document.querySelectorAll('#' + CSS.escape(id)).length > 1) }; })()`);
    assert.ok(strip.controls > 0, 'style controls in the menu');
    assert.deepEqual(strip.ids, [], 'no id twice in the page');
    await h.evaluate(`document.querySelector('.component-context-menu [data-line-style="dashed"]')?.click()`);
    assert.equal(await h.evaluate(`document.querySelector('.component-context-menu').hidden`), false, 'still open');
    await h.key('Escape');
  });

  test('Copy as image says the resolution it copied at', async () => {
    await h.open('amplifier');
    await h.evaluate(`(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async (items) => { for (const item of items) window.__copied.push(await item.getType('image/png')); } } }); })()`);
    await h.evaluate(`${h.module('export-ui.js')}.then((m) => m.copyAsImage())`);
    await h.until(`${h.module('editor-state.js')}.then((m) => /^Copied image/.test(m.editor.clipboardNotice || ''))`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.clipboardNotice)`), 'Copied image at 300 dpi');
    assert.equal(await h.evaluate(`window.__copied.length`), 1);
  });

  test('hovering another menu row closes the submenus it is not part of', async () => {
    await h.open('amplifier');
    await rightClick(-20, 0); // M1
    const row = (text) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    await h.evaluate(`${row('Small-signal attributes')}.click()`);
    const open = () => h.evaluate(`document.querySelectorAll('.component-context-menu .context-submenu.open').length`);
    assert.ok(await open() > 0);
    // Hovering inside the submenu keeps it.
    await h.evaluate(`${row('Device model')}.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    // Past the menu's 150 ms hover delay. Too short a wait on a busy machine
    // could only let a fault through, never fail the test.
    await sleep(250);
    assert.ok(await open() > 0, 'inside it, it stays');
    await h.evaluate(`[...document.querySelector('.component-context-menu').querySelectorAll(':scope > button, :scope > .context-menu-group > button')].find((b) => !b.textContent.includes('Small-signal')).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
    await h.until(`document.querySelectorAll('.component-context-menu .context-submenu.open').length === 0`);
    await h.key('Escape');
  });

  test('a submenu blurs the drawing behind it: nothing above it filters its backdrop', async () => {
    await h.open('amplifier');
    await rightClick(-20, 0); // M1
    const row = (text) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    await h.evaluate(`${row('Small-signal attributes')}.click()`);
    await h.evaluate(`${row('Device model')}.click()`);
    const glass = await h.evaluate(`(() => {
      const filter = (el, pseudo) => getComputedStyle(el, pseudo).backdropFilter;
      const open = [...document.querySelectorAll('.component-context-menu .context-submenu.open')];
      const ancestors = [];
      for (let el = open.at(-1).parentElement; el; el = el.parentElement) ancestors.push(filter(el));
      return { open: open.map((el) => filter(el, '::before')), menu: filter(document.querySelector('.component-context-menu'), '::before'), ancestors };
    })()`);
    assert.equal(glass.open.length, 2);
    for (const filter of [glass.menu, ...glass.open]) assert.match(filter, /blur/);
    assert.ok(glass.ancestors.every((filter) => filter === 'none'), glass.ancestors.join(', '));
    await h.key('Escape');
  });

  test("a bus net's menu hides its slash, and its bit count with it", async () => {
    const circuit = new Circuit();
    for (const line of ['add adc U1 --at 0 0', 'add output P1 --at 640 0', 'connect U1.d P1.p --name D[3:0]']) runCommand(circuit, line);
    const net = circuit.netOfTerminal({ comp: 'U1', term: 'd' });
    runCommand(circuit, `net ${net.id} bitcount on`);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    const [a, b] = net.route;
    await rightClick(Math.round((a.x + b.x) / 2 / 40) * 40, a.y);
    const row = (text) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))`;
    assert.equal(await h.evaluate(`${row('Show bus slash')}.classList.contains('context-item-active')`), true);
    await h.evaluate(`${row('Show bus slash')}.click()`);
    await h.until(`document.querySelectorAll('#canvas .bus-mark, #canvas .bus-count').length === 0`);
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.nets.values()].find((n) => n.name === 'D[3:0]').busSlashHidden)`), true);
    await rightClick(Math.round((a.x + b.x) / 2 / 40) * 40, a.y);
    assert.equal(await h.evaluate(`${row('Show bit count')}.disabled`), true);
    await h.evaluate(`${row('Show bus slash')}.click()`);
    await h.until(`document.querySelectorAll('#canvas .bus-mark').length === 2 && document.querySelectorAll('#canvas .bus-count').length === 2`);
  });

  test('the menu highlight follows the pointer: a left trigger goes dark at once, a plain row once the pointer leaves', async () => {
    await h.open('amplifier');
    await rightClick(-20, 0); // M1
    const lit = () => h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].filter((b) => b.getClientRects().length && (b.matches(':hover, :focus-visible') || b.classList.contains('context-item-open'))).map((b) => (b.firstChild?.textContent || "").trim())`);
    const move = async (text) => {
      const c = await h.evaluate(`(() => { const r = [...document.querySelectorAll('.component-context-menu button')].find((b) => (b.firstChild?.textContent || "").trim() === ${JSON.stringify(text)} && b.getClientRects().length).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await h.mouse('mouseMoved', c.x, c.y, { button: 'none', buttons: 0 });
    };
    await move('Small-signal attributes');
    await h.until(`document.querySelectorAll('.component-context-menu .context-submenu.open').length === 1`);
    await move('Rotate');
    // Before the hover delay closes the submenu, only the hovered row is lit.
    assert.deepEqual(await lit(), ['Rotate']);
    await move('Small-signal attributes');
    await move('Device model');
    assert.deepEqual(await lit(), ['Small-signal attributes', 'Device model']);
    // Off the menu, an open submenu's triggers stay lit.
    await h.mouse('mouseMoved', 5, 5, { button: 'none', buttons: 0 });
    assert.deepEqual(await lit(), ['Small-signal attributes', 'Device model']);
    await move('Rotate');
    await h.until(`document.querySelectorAll('.component-context-menu .context-submenu.open').length === 0`);
    await h.mouse('mouseMoved', 5, 5, { button: 'none', buttons: 0 });
    assert.deepEqual(await lit(), []);
    await h.key('Escape');
  });

  test('a toolbar menu lights one row: the mouse moves the place of the arrow keys', async () => {
    await h.open('amplifier');
    await h.click('#btn-document-menu');
    const lit = () => h.evaluate(`[...document.querySelectorAll('#document-menu button')].filter((b) => b.getClientRects().length && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)').map((b) => b.id)`);
    const box = await h.evaluate(`(() => { const r = document.getElementById('btn-history-menu')?.getBoundingClientRect() || document.querySelectorAll('#document-menu [role="menuitem"]')[2].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.mouse('mouseMoved', box.x, box.y, { button: 'none', buttons: 0 });
    const hovered = await h.evaluate(`document.activeElement.textContent.trim()`);
    assert.equal(await h.evaluate(`document.activeElement.closest('#document-menu') !== null && document.activeElement.matches('[role^="menuitem"]')`), true);
    await h.until(`[...document.querySelectorAll('#document-menu button')].filter((b) => b.getClientRects().length && getComputedStyle(b).backgroundColor !== 'rgba(0, 0, 0, 0)').length === 1`);
    assert.equal((await lit()).length, 1);
    // The arrows go on from the row under the mouse.
    await h.evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))`);
    const items = await h.evaluate(`[...document.querySelectorAll('#document-menu [role^="menuitem"]:not(:disabled)')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim())`);
    assert.equal(await h.evaluate(`document.activeElement.textContent.trim()`), items[items.indexOf(hovered) + 1]);
    await h.key('Escape');
  });

  test("the symbol sheet's category labels keep their placed boxes when the page measures labels", async () => {
    await h.evaluate(`${h.module('../core/symbol-sheet.js')}.then((m) => window.__load(m.symbolSheet().toJSON()))`);
    await h.evaluate(`${h.module('main.js')}.then((m) => m.render())`);
    // Measured in one pass: once the other labels are, a category label would be too.
    await h.until(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].some((l) => l.kind === 'label' && !l.id.startsWith('category_') && !!l._renderedTextBounds))`);
    const labels = await h.evaluate(`${h.module('editor-state.js')}.then((m) => [...m.editor.circuit.labels.values()].filter((l) => l.kind === 'label').map((l) => ({ category: l.id.startsWith('category_'), measured: !!l._renderedTextBounds })))`);
    const categories = labels.filter((l) => l.category);
    assert.ok(categories.length > 3);
    assert.ok(categories.every((l) => !l.measured), 'no category label measured');
    assert.ok(labels.some((l) => !l.category && l.measured), 'while the other labels are');
    await h.open('amplifier');
  });

  test('every editor command the command line offers has an action', async () => {
    const missing = await h.evaluate(`Promise.all([${h.module('command-line.js')}, ${h.module('command-line-ui.js')}]).then(([line, ui]) => line.EDITOR_COMMANDS.map((c) => c.name).filter((name) => typeof ui.ACTIONS[name] !== 'function'))`);
    assert.deepEqual(missing, []);
  });

  test('the chrome speaks one language: menu keys as kbd with no repeated titles, short placeholders, type names, and one close title', async () => {
    await h.open('amplifier');
    // A More menu item's text is its tooltip: no title repeats or explains it.
    // (Settings items explain themselves in one sentence: settings.test.js.)
    const titled = await h.evaluate(`[...document.querySelectorAll('#document-menu button')].filter((b) => b.textContent.trim() && b.title && !['The file stays on disk'].includes(b.title)).map((b) => b.textContent.trim())`);
    assert.deepEqual(titled, []);
    const open = await h.evaluate(`document.getElementById('btn-open-file').querySelector('kbd')?.textContent`);
    // A key chip shows the one key this computer has (Ctrl here, Cmd on a Mac).
    assert.equal(open, 'Ctrl+O');
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('[title*="Ctrl/Cmd"], kbd')].filter((el) => /Ctrl\\/Cmd/.test(el.title || el.textContent)).length`), 0);
    // A search field's placeholder fits it; its key is in the title.
    for (const id of ['panel-filter', 'atlas-search']) {
      const field = await h.evaluate(`(() => { const f = document.getElementById(${JSON.stringify(id)}); return { placeholder: f.placeholder, title: f.title }; })()`);
      assert.doesNotMatch(field.placeholder, /Ctrl|\(/, id);
      assert.match(field.title, /^Find \(/, id);
    }
    // The side panel names a part's type as the insert menu does.
    const types = await h.evaluate(`[...document.querySelectorAll('#components-list [data-type]')].map((row) => [row.dataset.type, row.textContent])`);
    const mos = types.find(([type]) => type === 'nmos');
    assert.ok(mos && /NMOS/.test(mos[1]) && !/nmos/.test(mos[1]), JSON.stringify(types));
    // Every window's close × is titled Close, with its key when it has one.
    for (const key of ['S', 'E', 'N', 'Z', 'K', 'B']) await h.key(key, { shiftKey: true });
    await h.settle();
    const closes = await h.evaluate(`[...document.querySelectorAll('.floating-window:not([hidden]) .floating-window-close')].map((b) => b.title)`);
    assert.ok(closes.length >= 5, JSON.stringify(closes));
    for (const title of closes) assert.match(title, /^Close( \(Shift\+[A-Z]\))?$/);
    await h.evaluate(`[...document.querySelectorAll('.floating-window:not([hidden]) .floating-window-close')].forEach((b) => b.click())`);
  });

  test('the footer is one status line with a log drawer over the drawing; live hints and check results stay out of the log', async () => {
    await h.open('edit');
    const bar = await h.evaluate(`(() => { const s = getComputedStyle(document.querySelector('footer.statusbar')); return { h: s.height, resize: s.resize }; })()`);
    assert.deepEqual(bar, { h: '26px', resize: 'none' });
    for (const id of ['status-mode', 'status-selection', 'status-cursor', 'status-zoom', 'status-check', 'status-message', 'btn-help']) assert.ok(await h.evaluate(`!!document.querySelector('footer.statusbar #${id}')`), id);
    assert.equal(await h.evaluate(`!!document.querySelector('#log-drawer #log') && !!document.querySelector('#log-drawer #cmd-input')`), true);
    assert.equal(await style('#log-drawer', 'position'), 'absolute', 'it floats, taking no room');
    assert.equal(await h.evaluate(`document.getElementById('log-drawer').hidden`), true);
    // The wiring hint shows in the status line only.
    await h.key('w');
    await h.until(`/click a terminal or point to start/.test(document.getElementById('status-message').textContent)`);
    assert.doesNotMatch(await h.evaluate(`document.getElementById('log').textContent`), /click a terminal or point to start/);
    await h.key('Escape');
    // A check with problems fills the panel and the chip; the log drawer stays shut.
    await h.evaluate(`${h.module('design-check-ui.js')}.then((m) => m.runCheck())`);
    assert.match(await h.evaluate(`document.getElementById('status-check').textContent`), /⚠/);
    await h.settle();
    assert.equal(await h.evaluate(`document.getElementById('log-drawer').hidden`), true, 'no peek');
    // Each category is one group, its rows without the category's name.
    const groups = await h.evaluate(`[...document.querySelectorAll('#check-summary details.check-group')].map((g) => ({ name: g.querySelector('summary span').textContent, rows: [...g.querySelectorAll('.check-issue')].map((b) => b.textContent) }))`);
    assert.ok(groups.length > 0);
    for (const group of groups) for (const row of group.rows) assert.ok(!row.includes(group.name), `${group.name}: ${row}`);
  });

  test('a pin with no room for its wire is circled, named in the status line, and a Design Check error', async () => {
    await h.open('edit');
    await h.evaluate(`window.__load(${JSON.stringify(new Circuit().toJSON())})`);
    for (const line of ['add inverter P0 --at 200 160', 'add resistor P1 --at 440 240', 'add inverter P2 --at 200 360', 'add capacitor P3 --at 400 320',
      'connect P0.y P1.a', 'connect P1.b P1.a']) await h.evaluate(`window.__run(${JSON.stringify(line)})`);
    await h.settle();
    const rings = () => h.evaluate(`document.querySelectorAll('#canvas .unrouted-pin').length`);
    assert.equal(await rings(), 0);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(['P1']); m.render(); })`);
    await h.key('r');
    await h.settle();
    assert.equal(await rings(), 1, await h.evaluate(`document.getElementById('status-message').textContent`));
    assert.match(await h.evaluate(`document.getElementById('status-message').textContent`), /P1\.b is on net N1, but there is no room for its wire/);
    const status = () => h.evaluate(`document.getElementById('status').textContent`);
    assert.match(await status(), /P1\.b: no room for the wire/);
    await h.evaluate(`${h.module('design-check-ui.js')}.then((m) => m.runCheck())`);
    const row = `[...document.querySelectorAll('#check-summary details.check-group')].find((g) => g.querySelector('summary').textContent.includes('Pins with no wire to their net'))?.querySelector('.check-issue')`;
    assert.match(await h.evaluate(`${row}.textContent`), /P1\.b/);
    await h.evaluate(`${row}.click()`);
    assert.deepEqual(await h.evaluate(`${h.module('main.js')}.then((m) => m.selectedComps().map((c) => c.refdes))`), ['P1']);
    // Undone, the warning goes away.
    await h.key('z', { ctrlKey: true });
    await h.settle();
    assert.equal(await rings(), 0);
    assert.doesNotMatch(await status(), /no room/);
  });

  test('a view of its own keeps its scale and top-left corner when the window resizes', async () => {
    await h.open('edit');
    // Zoomed by hand: no longer the fitted view, which refits instead.
    await h.evaluate(`(() => { const c = document.getElementById('canvas'); const r = c.getBoundingClientRect(); c.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, ctrlKey: true, clientX: r.x + r.width / 3, clientY: r.y + r.height / 3, bubbles: true, cancelable: true })); })()`);
    await h.settle();
    const view = () => h.evaluate(`${h.module('canvas-view.js')}.then((m) => { const a = m.worldToClient(0, 0); const b = m.worldToClient(400, 0); return { x: Math.round(a.x), y: Math.round(a.y), scale: Math.round((b.x - a.x) * 100) / 100 }; })`);
    const before = await view();
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await h.settle();
    const after = await view();
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 950, deviceScaleFactor: 1, mobile: false });
    await h.settle();
    assert.deepEqual(after, before);
  });

  test('the name shows a dot while unsaved; the annotation tools fold into one rail flyout; styling sits in the Selection panel', async () => {
    await h.open('amplifier');
    const dot = () => h.evaluate(`document.getElementById('dirty-dot').hidden`);
    assert.equal(await dot(), true);
    await h.evaluate(`window.__run('add resistor R9 --at 1600 1600')`);
    await h.until(`!document.getElementById('dirty-dot').hidden`);
    await h.key('u');
    for (const id of ['annotation', 'arrow', 'box', 'line']) {
      assert.equal(await h.evaluate(`!!document.querySelector('.mode-toolbar #btn-mode-${id}')`), false, `${id} not on the rail`);
      assert.equal(await h.evaluate(`!!document.querySelector('#rail-flyout #btn-mode-${id}')`), true, `${id} in the flyout`);
    }
    assert.ok(await h.evaluate(`!!document.querySelector('.mode-toolbar #btn-rail-annotate')`));
    for (const id of ['btn-bring-front', 'btn-send-back']) assert.equal(await h.evaluate(`!!document.getElementById('${id}')`), false, id);
    assert.equal(await h.evaluate(`document.getElementById('style-panel').closest('[data-panel]').dataset.panel`), 'terminals');
  });

  test('each tool of the rail shows as pressed when it is on, and only that one', async () => {
    await h.open('amplifier');
    const tools = ['align', 'select', 'place', 'wire', 'net-label', 'annotation', 'arrow', 'box', 'line', 'highlight'];
    for (const tool of tools) {
      await h.evaluate(`document.getElementById('btn-mode-${tool}').click()`);
      await h.settle();
      const pressed = await h.evaluate(`[...document.querySelectorAll('[id^="btn-mode-"][aria-pressed="true"]')].map((b) => b.id)`);
      assert.deepEqual(pressed, [`btn-mode-${tool}`]);
    }
    await h.key('Escape');
  });

  test('a side panel width kept from a larger window leaves room for the drawing', async () => {
    // A new page reads the width; the editor starts on the Atlas.
    const reload = async () => {
      await h.evaluate(`window.__oldPage = true`);
      await h.send('Page.reload');
      await h.until(`!window.__oldPage && document.readyState === 'complete' && typeof window.__run === 'function' && !document.getElementById('startup-cover')`);
      await h.evaluate(`document.getElementById('atlas').hidden || document.getElementById('atlas-close').click()`);
      await h.open('amplifier');
    };
    await h.open('amplifier');
    await h.evaluate(`localStorage.setItem('mosfeteer:panel-width', '1400')`);
    await reload();
    const panel = await h.evaluate(`document.getElementById('side-panel').getBoundingClientRect().width / window.innerWidth`);
    await h.evaluate(`localStorage.removeItem('mosfeteer:panel-width')`);
    await reload();
    assert.ok(panel <= 0.61, `the panel takes ${panel} of the window`);
  });

  test('Ctrl+Z undoes and Ctrl+Shift+Z redoes', async () => {
    await h.open('amplifier');
    const has = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.has('R9'))`);
    await h.evaluate(`window.__run('add resistor R9 --at 1600 1600')`);
    await h.key('z', { ctrlKey: true });
    assert.equal(await has(), false);
    await h.key('Z', { ctrlKey: true, shiftKey: true });
    assert.equal(await has(), true);
  });

  test('Settings holds the page guides, scrolling, and tips; More and Learn keep the rest', async () => {
    await h.click('#btn-settings');
    await h.until(`!document.getElementById('settings-menu').hidden`);
    const settings = await h.evaluate(`[...document.querySelectorAll('#settings-menu button')].map((b) => b.id || (b.dataset.accent !== undefined ? 'accent:' + b.dataset.accent : 'guide:' + (b.dataset.pageGuide ?? '')))`);
    const guides = settings.filter((id) => id.startsWith('guide:'));
    assert.deepEqual(guides, ['guide:', 'guide:ieee-1col', 'guide:ieee-2col', 'guide:a4', 'guide:custom']);
    assert.ok(settings.includes('btn-custom-page-guide'));
    // The accent colors: the default first, then the palette.
    const accents = settings.filter((id) => id.startsWith('accent:'));
    assert.equal(accents[0], 'accent:');
    assert.ok(accents.includes('accent:blue') && accents.length > 10, accents.join());
    for (const id of ['btn-scroll-scheme', 'btn-tips', 'btn-grid', 'btn-guides', 'btn-crosshair', 'btn-net-beams']) assert.ok(settings.includes(id), id);
    assert.equal(await h.evaluate(`document.getElementById('btn-tips').getAttribute('role')`), 'menuitemcheckbox');
    assert.deepEqual(await h.evaluate(`(() => { const card = document.getElementById('tip-card'); return [card.getAttribute('role'), card.hidden]; })()`), ['status', true]);
    for (const id of ['btn-tutorial', 'btn-symbols']) assert.ok(!settings.includes(id), id);
    await h.key('Escape');
    // The view toggles have no toolbar buttons of their own.
    assert.equal(await h.evaluate(`!!document.querySelector('.toolbar > .toolbar-cluster > :is(#btn-grid, #btn-guides, #btn-crosshair)')`), false);
    assert.equal(await h.evaluate(`!!document.querySelector('#document-menu :is(#btn-scroll-scheme, #btn-tips, #btn-tutorial, [data-page-guide])')`), false);
    assert.equal(await h.evaluate(`!!document.querySelector('#help-dialog #btn-tutorial')`), true, 'the tutorial is in Learn');
  });

  test('in a low window the toolbar menus scroll to their last item', async () => {
    await h.open('amplifier');
    const size = (height) => h.send('Emulation.setDeviceMetricsOverride', { width: 1100, height, deviceScaleFactor: 1, mobile: false });
    await size(700);
    try {
      for (const [button, menu] of [['#btn-settings', '#settings-menu'], ['#btn-document-menu', '#document-menu']]) {
        await h.click(button);
        await h.until(`!document.querySelector('${menu}').hidden`);
        await h.settle();
        const at = await h.evaluate(`(() => { const r = document.querySelector('${menu}').getBoundingClientRect(); return { x: r.x + 60, y: r.y + 60 }; })()`);
        await h.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at, deltaX: 0, deltaY: 3000 });
        await h.until(`(() => { const r = [...document.querySelectorAll('${menu} [role="menuitem"]')].filter((item) => item.getClientRects().length).at(-1).getBoundingClientRect(); return r.bottom <= innerHeight; })()`);
        await h.click(button);
      }
    } finally {
      await size(900);
    }
  });

  test('a mouse click on a button around the drawing gives the next key to the drawing', async () => {
    await h.open('amplifier');
    const press = async (selector) => {
      const at = await h.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await h.tap(at.x, at.y);
    };
    const type = async (key, code) => {
      await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: code });
      await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code });
      await h.settle();
    };
    const mode = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.mode)`);
    const inserts = async (what) => {
      await type('i', 73);
      assert.equal(await mode(), 'insert', what);
      await type('Escape', 27);
      await type('Escape', 27);
      assert.equal(await mode(), 'normal');
    };
    await h.evaluate(`window.__run('add resistor R91 --at 2000 0')`);
    await h.evaluate(`window.__run('add resistor R92 --at 2000 400')`);
    await press('#btn-undo');
    await inserts('Undo');
    await press('#btn-settings');
    await h.until(`!document.getElementById('settings-menu').hidden`);
    await type('Escape', 27);
    await h.until(`document.getElementById('settings-menu').hidden`);
    await inserts('Settings, closed by Escape');
    await press('#btn-help');
    await h.until(`document.getElementById('help-dialog').open`);
    await type('Escape', 27);
    await h.until(`!document.getElementById('help-dialog').open`);
    await inserts('Learn, closed by Escape');
    // The keys of the empty drawing's card, after a dialog opened from it.
    await h.click('#btn-new-document');
    await h.untilDiscarding(`!document.getElementById('empty-state').hidden`);
    await h.settle();
    await press('[data-empty-action="learn"]');
    await h.until(`document.getElementById('help-dialog').open`);
    await type('Escape', 27);
    await h.until(`!document.getElementById('help-dialog').open`);
    await inserts('Learn from the card');
  });

  test('a part picked with the mouse in the side panel takes the next tool key', async () => {
    await h.open('amplifier');
    await h.until(`!!document.querySelector('#side-panel [id^="component-option-"]')`);
    const row = await h.evaluate(`(() => { const row = document.querySelector('#side-panel [id^="component-option-"]'); const r = row.getBoundingClientRect(); return { refdes: row.id.slice('component-option-'.length), x: r.x + 30, y: r.y + r.height / 2 }; })()`);
    const rotation = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.components.get('${row.refdes}').transform.rotation)`);
    const before = await rotation();
    await h.tap(row.x, row.y);
    await h.settle();
    await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'r', windowsVirtualKeyCode: 82 });
    await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'r', windowsVirtualKeyCode: 82 });
    await h.settle();
    assert.equal(await rotation(), (before + 90) % 360);
  });

  test('a net picked in the side panel lets go of the part picked before', async () => {
    await h.open('amplifier');
    await h.until(`!!document.querySelector('#nets-list [role="option"]')`);
    const tap = async (selector) => {
      const at = await h.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
      await h.tap(at.x, at.y);
      await h.settle();
    };
    const picked = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => ({ parts: m.editor.multi.size, nets: m.editor.selectedNets.size }))`);
    await tap('#side-panel [id^="component-option-"]');
    assert.deepEqual(await picked(), { parts: 1, nets: 0 });
    await tap('#nets-list [role="option"]');
    assert.deepEqual(await picked(), { parts: 0, nets: 1 });
  });

  test('the tutorial is offered, never pushed: the empty drawing points to Learn, and starting it asks about unsaved changes', async () => {
    await h.open('amplifier');
    await h.click('#btn-new-document');
    await h.untilDiscarding(`${h.module('editor-state.js')}.then((m) => !m.editor.currentDocumentPath && m.editor.circuit.components.size === 0)`);
    await h.until(`!document.getElementById('empty-state').hidden`);
    const tutorial = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => !!m.editor.tutorial)`);
    assert.equal(await tutorial(), false, 'not started by itself');
    await h.click('#empty-state [data-empty-action="learn"]');
    await h.until(`document.getElementById('help-dialog').open`);
    await h.evaluate(`document.getElementById('help-dialog').close()`);
    assert.equal(await tutorial(), false);
    // With an edit unsaved, starting it asks first.
    await h.evaluate(`window.__run('add resistor R1 --at 0 0')`);
    await h.evaluate(`document.getElementById('btn-tutorial').click()`);
    await h.until(`document.getElementById('switch-dialog').open`);
    assert.equal(await tutorial(), false);
    await h.click('#switch-dialog [value="discard"]');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.tutorial)`);
    await h.evaluate(`${h.module('onboarding.js')}.then((m) => m.dropTutorial())`);
  });

  test('a guide shows on the drawing while a part is placed, not in the status line; the crosshair starts off', async () => {
    await h.open('edit');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.crosshairVisible)`), false);
    // R2 at 600 and R3 at 1000: a third resistor placed a pitch before them.
    await h.key('i');
    for (const ch of 'resistor') await h.key(ch);
    await h.key('Enter');
    await h.until(`${h.module('editor-state.js')}.then((m) => !!m.editor.pendingPlace)`);
    const p = await at(200, 0);
    await h.mouse('mouseMoved', p.x, p.y, { button: 'none', buttons: 0 });
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.cursor.x === 200 && m.editor.cursor.y === 0)`);
    await h.until(`!!document.querySelector('#canvas .placement-guides')`);
    const status = await h.evaluate(`document.querySelector('footer.statusbar').textContent`);
    assert.doesNotMatch(status, /\d+ cells/, 'the drawing carries the measure, not the status line');
    // A pitch measured from R2 and R3 to the part being placed.
    const guides = await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.activePlacementGuides.map((g) => ({ kind: g.kind, xs: g.points.map((p) => p.x), moving: g.points.filter((p) => p.moving).length })))`);
    assert.ok(guides.some((g) => g.kind === 'spacing' && g.xs.join() === '200,600,1000' && g.moving === 1), JSON.stringify(guides));
    await h.key('Escape');
    await h.key('Escape');
  });

  test('Align follows Style in the Selection panel and lines up a box\'s own label with a loose one', async () => {
    assert.equal(await h.evaluate(`(() => { const style = document.getElementById('style-panel'); const align = document.getElementById('align-panel'); return style.closest('[data-panel]') === align.closest('[data-panel]') && !!(style.compareDocumentPosition(align) & Node.DOCUMENT_POSITION_FOLLOWING); })()`), true);
    assert.equal(await h.evaluate(`document.querySelectorAll('#align-panel').length`), 1);
    const circuit = new Circuit();
    const box = circuit.addAnnotation('box', { x: 0, y: 0, end: { x: 400, y: 240 } });
    const child = circuit.addLabel({ text: 'inside', align: 'left', parent: box.id, x: 160, y: 120 });
    const loose = circuit.addLabel({ text: 'loose', align: 'left', x: 40, y: 480 });
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection(${JSON.stringify([child.id, loose.id])}); m.render(); })`);
    await h.click('[data-layout-align="left"]');
    const left = (id) => h.evaluate(`${h.module('editor-state.js')}.then((m) => Math.round(m.editor.circuit.labels.get(${JSON.stringify(id)}).inkRect().x))`);
    assert.equal(await left(child.id), await left(loose.id));
  });

  test('a box\'s Stack menu draws copies of it behind and repeats the wire between stacks, one undo step', async () => {
    const circuit = new Circuit();
    runCommand(circuit, 'add gain A1 --at 0 0');
    runCommand(circuit, 'add gain A2 --at 480 0');
    runCommand(circuit, 'connect A1.out A2.in');
    const one = runCommand(circuit, 'box A1').json.id;
    const two = runCommand(circuit, 'box A2').json.id;
    runCommand(circuit, `annotation stack ${two} 3`);
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    const box = circuit.labels.get(one).bbox();
    await rightClick(box.x, box.y + box.h / 2);
    const row = (text) => `[...document.querySelectorAll('.component-context-menu button')].find((b) => (b.firstChild?.textContent || '').trim() === ${JSON.stringify(text)})`;
    await h.evaluate(`${row('Stack')}.click()`);
    await h.evaluate(`${row('3 copies')}.click()`);
    const stack = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.labels.get(${JSON.stringify(one)}).stack)`);
    assert.deepEqual(await stack(), { copies: 3, dx: 20, dy: -20 });
    await h.until(`document.querySelectorAll('#canvas .box-stack').length === 2 && document.querySelectorAll('#canvas .wire-echo').length === 3`);
    await h.key('z', { ctrlKey: true });
    assert.equal(await stack(), null);
    await h.until(`document.querySelectorAll('#canvas .wire-echo').length === 0`);
  });

  test('a wire into a stack offers Fan in/out on its menu, which draws the fan', async () => {
    const circuit = new Circuit();
    for (const line of ['add gain A1 --at 0 0 --rot 90', 'add port VIN --at 0 -440', 'connect VIN.p A1.in']) runCommand(circuit, line);
    const box = runCommand(circuit, 'box A1').json.id;
    runCommand(circuit, `annotation stack ${box} 3`);
    const top = circuit.labels.get(box).bbox().y;
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.fitView())`);
    await rightClick(0, top - 70);
    const row = `[...document.querySelectorAll('.component-context-menu button')].find((b) => (b.firstChild?.textContent || '').trim() === 'Fan in/out')`;
    await h.evaluate(`${row}.click()`);
    const fans = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.circuit.netOfTerminal({ comp: 'A1', term: 'in' }).fans)`);
    assert.deepEqual(await fans(), [box]);
    await h.until(`document.querySelectorAll('#canvas .wire-echo').length === 3`);
    await h.key('z', { ctrlKey: true });
    assert.deepEqual(await fans(), []);
  });

  test('the style swatches offer every palette color, stored as its token', async () => {
    const swatches = await h.evaluate(`[...document.querySelectorAll('#style-color .swatch')].map((b) => ({ value: b.dataset.value, label: b.getAttribute('aria-label'), color: b.style.getPropertyValue('--swatch') }))`);
    for (const [token, value] of Object.entries(COLOR_PALETTE)) {
      const swatch = swatches.find((s) => s.value === token);
      assert.ok(swatch, `swatch for ${token}`);
      assert.equal(swatch.color, value, token);
      assert.equal(swatch.label, token === 'gray' ? 'Gray' : token[0].toUpperCase() + token.slice(1));
    }
  });

  test('a label toggled bold and back keeps its place: no creep on toggles', async () => {
    await h.open('edit');
    // A left-aligned formula: its measured box differs from the estimate.
    const circuit = new Circuit();
    const formula = circuit.addLabel({ text: '$\\frac{g_m}{C_L}$', x: 200, y: 200, math: true });
    formula.setAlign('left');
    await h.evaluate(`window.__load(${JSON.stringify(circuit.toJSON())})`);
    const id = formula.id;
    await h.evaluate(`${h.module('main.js')}.then((m) => { m.setLabelSelection([${JSON.stringify(id)}]); m.render(); })`);
    const box = () => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const r = m.editor.circuit.labels.get(${JSON.stringify(id)}).inkRect(); return [r.x, r.y, r.w, r.h].map((v) => Math.round(v * 10) / 10); })`);
    await h.settle();
    const before = await box();
    for (let i = 0; i < 6; i++) { await h.key('b', { ctrlKey: true }); await h.settle(); }
    assert.deepEqual(await box(), before);
  });

  test('the drawing shows the tool cursor of the mode, after a redraw and in another design too', async () => {
    await h.open('amplifier');
    await h.key('Escape');
    await h.settle();
    const cursor = () => h.evaluate(`getComputedStyle(document.querySelector('#canvas svg path[data-net-id]')).cursor`);
    const select = await cursor();
    assert.match(select, /^url\("data:image\/svg\+xml/);
    await h.key('w');
    await h.settle();
    const wire = await cursor();
    assert.notEqual(wire, select);
    // A redraw brings the drawing up to date in place: the cursor stays.
    await h.evaluate(`window.__run('add resistor RCURSOR --at 1600 1600')`);
    await h.settle();
    assert.equal(await cursor(), wire);
    await h.key('Escape');
    await h.settle();
    assert.equal(await cursor(), select);
    // Another design is a new drawing: it shows the cursors too.
    await h.open('modulator');
    await h.settle();
    const root = () => h.evaluate(`getComputedStyle(document.querySelector('#canvas svg')).cursor`);
    assert.equal(await root(), select);
    await h.key('w');
    await h.settle();
    assert.equal(await root(), wire);
    await h.key('Escape');
  });

  test('each form field in the editor and its windows has an id or a name', async () => {
    await h.open('modulator');
    const nameless = () => h.evaluate(`[...document.querySelectorAll('input, select, textarea')].filter((field) => !field.id && !field.name).map((field) => field.className || field.outerHTML.slice(0, 60))`);
    const found = new Set(await nameless());
    for (const key of ['S', 'W', 'N', 'Z', 'Y', 'K', 'E']) {
      await h.key(key, { shiftKey: true });
      await h.settle();
      for (const field of await nameless()) found.add(`Shift+${key}: ${field}`);
      await h.key(key, { shiftKey: true });
    }
    assert.deepEqual([...found], []);
  });

  test('the log keeps its last thousand lines', async () => {
    const kept = await h.evaluate(`${h.module('status-bar-ui.js')}.then((m) => {
      for (let i = 0; i < 1100; i++) m.logLine('line ' + i, 'status', { peek: false });
      const log = document.getElementById('log');
      return [log.childElementCount, log.lastElementChild.textContent, log.firstElementChild.textContent];
    })`);
    assert.deepEqual(kept, [1000, 'line 1099', 'line 100']);
  });
});

