/** Learn's tutorials and symbols in a browser: the switched-cap and
 *  delta-sigma tutorials started on a drawing of their own (over the Atlas
 *  too), their card following the steps -- edits, the beat on screen, and
 *  the analysis window's results; and the symbols, there to look at. */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip, sleep } from './harness.js';

describe('the switched-cap and delta-sigma tutorials', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ width: 1500, height: 950 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const heading = () => h.evaluate(`document.querySelector('#tutorial-step h3')?.textContent`);
  const run = (line) => h.evaluate(`window.__run(${JSON.stringify(line)})`);
  const begin = async (id) => {
    await h.evaluate(`document.querySelector('#help-tutorials [data-tutorial="${id}"]').click()`);
    // A new document: nothing unsaved to ask about yet, or say discard.
    await h.evaluate(`document.querySelector('.file-dialog [data-action="discard"], dialog[open] button[value="discard"]')?.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.tutorial?.id === ${JSON.stringify(id)})`);
  };

  test('Learn lists every tutorial with a Start button, then the report example', async () => {
    assert.deepEqual(await h.evaluate(`[...document.querySelectorAll('#help-tutorials .help-tutorial h3')].map((e) => e.textContent)`),
      ['Draw a five-transistor OTA', 'Clock a switched-capacitor integrator', 'Analyze a delta-sigma modulator', 'Report example']);
    assert.equal(await h.evaluate(`document.querySelector('#help-tutorials [data-tutorial="ota"]').id`), 'btn-tutorial');
  });

  test('started over the Atlas, a tutorial opens in the editor', async () => {
    await h.click('#app-mark');
    await h.until(`${h.module('atlas.js')}.then((m) => { const s = m.atlasSnapshot(); return !!s && !s.busy; })`, 10000);
    // Learn is reached from the Atlas too.
    await h.evaluate(`document.getElementById('atlas').dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true }))`);
    await h.until(`document.getElementById('help-dialog').open`);
    await h.evaluate(`document.querySelector('#help-dialog [data-help-tab="tutorial"]').click()`);
    await begin('ota');
    await h.until(`${h.module('atlas.js')}.then((m) => !m.atlasSnapshot())`, 5000);
    assert.equal(await h.evaluate(`document.getElementById('tutorial-card').hidden`), false);
    await h.click('#tutorial-close');
  });

  test('the switched-cap tutorial starts on its integrator and follows phases, clock, beats and the analysis', async () => {
    await begin('switched-cap');
    assert.equal(await h.evaluate(`document.getElementById('tutorial-title').textContent`), 'Tutorial · SC integrator');
    assert.deepEqual(await h.evaluate(`window.__circuit().comps.map((c) => c.refdes).filter((r) => /^S\\d/.test(r)).sort()`), ['S1', 'S2', 'S3', 'S4']);
    assert.equal(await heading(), 'Give the switches their phases');
    for (const line of ['value S1 $\\varphi_1$', 'value S3 $\\varphi_1$', 'value S2 $\\varphi_2$', 'value S4 $\\varphi_2$']) await run(line);
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Draw the clock'`);
    await run('timing 1=10 2=01 --gaps 1:2');
    await run('timing --span "1:2>2:2=$t_{nov}$"');
    await run('beat phases');
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Step through the clock'`);
    // The beat on screen, a window's result: no edit, the card still moves on.
    await h.key('ArrowRight', { altKey: true });
    await h.key('ArrowRight', { altKey: true });
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Find H(z)'`, 5000);
    await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden && !document.getElementById('analysis-switched-cap').hidden`);
    await h.evaluate(`document.querySelector('.sc-derive').click()`);
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Give the op-amp a finite gain'`, 5000);
    assert.match(await h.evaluate(`document.getElementById('tutorial-count').textContent`), /^6 \/ 7$/);
  });

  test('the delta-sigma tutorial: its loop closed, derived, a coefficient moved', async () => {
    await h.evaluate(`document.getElementById('analysis-dialog').hidden || document.querySelector('#analysis-dialog .floating-window-close')?.click()`);
    await h.evaluate(`document.querySelector('.plots-window .floating-window-close')?.click()`);
    await begin('sdm');
    assert.equal(await heading(), 'Wire the forward path');
    for (const line of ['connect S1.e K1.in', 'connect K1.out H1.in', 'connect H1.out QZ1.in']) await run(line);
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Close the loop with negative feedback'`);
    await run('connect V.p S1.s');
    // Wired back positive, the step waits for the input to be flipped -- from the sum's menu.
    assert.equal(await heading(), 'Close the loop with negative feedback');
    const sum = await h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(-800, 0))`);
    await h.mouse('mouseMoved', sum.x, sum.y, { button: 'none', buttons: 0 });
    await h.tap(sum.x, sum.y, { button: 'right' });
    await h.until(`!document.querySelector('.component-context-menu').hidden`);
    await h.evaluate(`[...document.querySelectorAll('.component-context-menu button')].find((b) => b.textContent.startsWith('Input polarity')).click()`);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="Input polarity"] button')].find((b) => b.textContent.startsWith('s input')).click()`);
    await h.evaluate(`[...document.querySelectorAll('.context-submenu[aria-label="s input"] button')].find((b) => b.textContent.trim() === 'Negative').click()`);
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Find the STF and the NTF'`);
    if (await h.evaluate(`document.getElementById('analysis-dialog').hidden`)) await h.key('S');
    await h.until(`!document.getElementById('analysis-dialog').hidden && !document.getElementById('analysis-signal-flow').hidden`);
    await h.click('.signal-flow-derive');
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'Move a coefficient'`, 8000);
    await h.evaluate(`(() => { const i = document.querySelector('.signal-flow-coefficient[data-name="a"] .signal-flow-coefficient-value'); i.value = '0.5'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await h.until(`document.querySelector('#tutorial-step h3')?.textContent === 'See the signals in time'`, 5000);
  });
});

describe('the tutorials on a phone', { skip: browserSkip() }, () => {
  let h;
  before(async () => {
    h = await start({ width: 390, height: 844 });
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await h.settle();
  });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const touch = (type, ...points) => h.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  const tapAt = async (point) => {
    await touch('touchStart', point);
    await touch('touchEnd');
    await h.settle();
    await h.passTime(900);
    await h.settle();
  };
  /** Tap an element, which must be the one on top at that point. */
  const tap = async (js) => {
    const at = await h.evaluate(`(() => {
      const el = ${js};
      if (!el) return null;
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      const top = document.elementFromPoint(x, y);
      return { x, y, onTop: !!top && (el.contains(top) || top.contains(el)) };
    })()`);
    assert.ok(at?.onTop, `in reach of a finger: ${js}`);
    await tapAt(at);
  };
  const button = (scope, text) => tap(`[...document.querySelectorAll('${scope} button')].find((b) => b.getClientRects().length && b.textContent.trim().startsWith(${JSON.stringify(text)}))`);
  const id = (name) => tap(`document.getElementById('${name}')`);
  const client = (x, y) => h.evaluate(`${h.module('canvas-view.js')}.then((m) => m.worldToClient(${x}, ${y}))`);
  const drag = async (a, b) => {
    await h.gesture(async () => {
      await touch('touchStart', a);
      for (let k = 1; k <= 6; k += 1) await touch('touchMove', { x: a.x + (b.x - a.x) * k / 6, y: a.y + (b.y - a.y) * k / 6 });
      await touch('touchEnd');
    });
    await h.settle();
    await h.passTime(900);
    // Chromium drops a tap that comes some 40 ms after a drag, as one that
    // stops a fling. A finger is not that fast.
    await sleep(400);
  };
  const pin = async (name) => {
    const [ref, term] = name.split('.');
    const at = await h.evaluate(`${h.module('editor-state.js')}.then((m) => { const { x, y } = m.editor.circuit.components.get('${ref}').terminalWorld('${term}'); return { x, y }; })`);
    return client(at.x, at.y);
  };
  const wire = async (a, b) => drag(await pin(a), await pin(b));
  const count = () => h.evaluate(`document.getElementById('tutorial-count').textContent`);
  const heading = (text) => h.until(`document.querySelector('#tutorial-step h3')?.textContent === ${JSON.stringify(text)}`, 5000);
  const begin = async (name) => {
    await h.evaluate(`${h.module('onboarding.js')}.then((m) => { m.offerTutorial('${name}'); })`);
    await h.settle();
    await h.evaluate(`[...document.querySelectorAll('#switch-dialog[open] button')].find((b) => b.textContent.startsWith('Discard'))?.click()`);
    await h.until(`${h.module('editor-state.js')}.then((m) => m.editor.tutorial?.id === '${name}')`);
    await h.settle();
  };
  const box = (selector) => h.evaluate(`(() => { const r = document.querySelector('${selector}').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`);

  test('the card is clear of the tools, folds, and tells a finger what to do', async () => {
    await begin('ota');
    const card = await box('#tutorial-card');
    assert.ok(card.top >= (await box('.toolbar')).bottom - 1, 'below the top bar');
    assert.ok(card.bottom < (await box('.mode-group.mode-toolbar')).top, 'above the dock');
    await id('tutorial-fold');
    const folded = await box('#tutorial-card');
    assert.ok(folded.bottom < card.bottom - 40);
    await id('tutorial-fold');
    assert.match(await h.evaluate(`document.querySelector('#tutorial-step p').textContent`), /^Tap Insert/);
    assert.ok((await box('#tutorial-card')).bottom > folded.bottom + 40, 'open again');
  });

  test('a part goes on its marked spot, and the next spots are in view', async () => {
    await id('btn-mode-place');
    await tap(`[...document.querySelectorAll('.insert-menu-item')].find((b) => b.getClientRects().length && b.textContent.includes('NMOS transistor'))`);
    const spot = await client(0, 320);
    await drag({ x: spot.x + 30, y: spot.y + 100 }, { x: spot.x, y: spot.y + 80 });
    await heading('Place the input pair');
    await id('btn-mode-select');
    await id('touch-fit');
    const card = await box('#tutorial-card');
    const dock = await box('.mode-group.mode-toolbar');
    for (const [x, y] of [[-240, 0], [240, 0], [-240, -320], [240, 320]]) {
      const at = await client(x, y);
      assert.ok(at.x > 0 && at.x < 390 && at.y > card.bottom && at.y < dock.top, `${x}, ${y} is in view: ${JSON.stringify(at)}`);
    }
  });

  test('a net name that is typed before a tap on a wire goes on that wire', async () => {
    await h.evaluate(`window.__run('add resistor R1 --at -240 -320'); window.__run('add resistor R2 --at 240 -320'); window.__run('connect R1.b R2.a')`);
    await h.evaluate(`document.getElementById('btn-mode-net-label').click()`);
    await h.until(`!!document.querySelector('.label-prompt input')`);
    const prompt = await box('.label-prompt');
    assert.ok(prompt.bottom <= (await box('.mode-group.mode-toolbar')).top, 'the field is above the dock');
    await h.evaluate(`document.querySelector('.label-prompt input').focus()`);
    await h.send('Input.insertText', { text: 'X' });
    await tapAt(await client(0, -320));
    await h.until(`window.__circuit().nets.some((net) => net.name === 'X')`, 5000);
    await id('btn-mode-select');
  });

  test('the delta-sigma tutorial goes to its end by touch', async () => {
    await begin('sdm');
    await id('btn-mode-wire');
    await wire('S1.e', 'K1.in');
    await wire('K1.out', 'H1.in');
    await wire('H1.out', 'QZ1.in');
    await heading('Close the loop with negative feedback');
    await wire('V.p', 'S1.s');
    await id('btn-mode-select');
    await tapAt(await client(-800, 0));
    await id('touch-menu');
    await button('#component-context-menu', 'Input polarity');
    await button('.context-submenu', 's input');
    await button('.context-submenu', 'Negative');
    await heading('Find the STF and the NTF');
    await id('btn-document-menu');
    await tap(`document.querySelector('[data-menu-group="windows"]')`);
    await button('#document-menu', 'Analysis');
    await tap(`document.querySelector('.signal-flow-derive')`);
    await heading('Move a coefficient');
    await button('#sheet-tabs', 'Signal-flow');
    const slider = await h.evaluate(`(() => { const el = document.querySelector('.signal-flow-coefficient[data-name="a"] input[type=range]'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; })()`);
    await drag({ x: slider.x + slider.w / 2, y: slider.y }, { x: slider.x + slider.w * 0.3, y: slider.y });
    await heading('See the signals in time');
    await button('#sheet-tabs', 'Plots');
    await button('.plots-window', 'Time');
    await heading('Put the graph on the drawing');
    // The Time step stays done after a different tab opens.
    await button('.plots-window', 'Magnitude');
    await button('.plots-window', 'Annotate');
    await heading('You analyzed a ΣΔ modulator!');
    assert.equal(await count(), '6 / 6');
  });
});

describe('Learn: the symbols', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start(); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  test('a symbol is there to look at: a click places nothing, hovering tells its type and pins', async () => {
    await h.key('?');
    await h.until(`document.getElementById('help-dialog').open`);
    await h.evaluate(`document.querySelector('#help-dialog [data-help-tab="symbols"]').click()`);
    await h.until(`document.querySelectorAll('#help-symbols .help-symbol').length > 20`);
    const tile = `[...document.querySelectorAll('#help-symbols .help-symbol')].find((t) => t.textContent.trim() === 'Resistor')`;
    assert.equal(await h.evaluate(`${tile}.tagName`), 'DIV', 'not a button');
    assert.match(await h.evaluate(`${tile}.title`), /type: resistor\npins: a, b/);
    const at = await h.evaluate(`(() => { const r = ${tile}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.mouse('mouseMoved', at.x, at.y, { button: 'none', buttons: 0 });
    await h.mouse('mousePressed', at.x, at.y);
    await h.mouse('mouseReleased', at.x, at.y);
    assert.equal(await h.evaluate(`document.getElementById('help-dialog').open`), true, 'Learn stays open');
    assert.equal(await h.evaluate(`${h.module('editor-state.js')}.then((m) => m.editor.mode)`), 'normal', 'no insert mode');
  });
});
