/** The beats window's controls and the presenter's bar, with a mouse and
 *  with a finger: each does what its key does. */
import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { withBeats } from './fixtures.js';

describe('beats window', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { beats: withBeats(), hold: withBeats(), talk: withBeats(), low: withBeats(), sheet: withBeats() }, width: 1300, height: 850 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const ed = (expression) => h.evaluate(`${h.module('editor-state.js')}.then((m) => { const e = m.editor; const c = e.circuit; return ${expression}; })`);
  const beats = (call) => h.evaluate(`${h.module('beats-ui.js')}.then((m) => { m.${call}; })`);
  const select = (...refs) => h.evaluate(`${h.module('main.js')}.then((m) => { m.setSelection(${JSON.stringify(refs)}); m.render(); })`);
  const look = () => h.evaluate(`[...document.querySelectorAll('[data-beat-look]')].map((b) => (b.disabled ? '-' : b.getAttribute('aria-pressed') === 'true' ? b.dataset.beatLook : '')).filter(Boolean).join()`);
  const touch = (type, ...points) => h.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(({ x, y }, id) => ({ x, y, id })) });
  const middle = (selector) => h.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const menu = () => h.evaluate(`document.getElementById('component-context-menu').hidden ? null : document.getElementById('component-context-menu').textContent`);

  test('Show, Dim, and Hide show and set the look of the selection from the beat on', async () => {
    await h.open('beats');
    if (await h.evaluate(`document.getElementById('beat-strip').hidden`)) await beats('toggleBeatStrip()');
    await beats('stepBeat(1)');
    await select();
    assert.equal(await look(), '-,-,-', 'nothing selected');
    await select('R1');
    assert.equal(await look(), 'show');
    await h.click('[data-beat-look="dim"]');
    assert.equal(await look(), 'dim');
    await h.click('[data-beat-look="hide"]');
    assert.equal(await look(), 'hide');
    await h.key('h');
    assert.equal(await look(), 'show', 'the key and the buttons do the same');
    assert.equal(await h.evaluate(`document.getElementById('beat-flip').disabled`), true, 'no switch is selected');
    await h.click('#beat-menu');
    assert.match(await menu(), /Merge with the next beat/);
    await h.evaluate(`[...document.querySelectorAll('#component-context-menu button')].find((b) => b.textContent.startsWith('Merge with')).click()`);
    assert.equal(await ed('c.beats.length'), 1);
  });

  test('a hold on a beat opens its menu, and the lift does not press the beat', async () => {
    await h.open('hold');
    if (await h.evaluate(`document.getElementById('beat-strip').hidden`)) await beats('toggleBeatStrip()');
    const chip = await middle('.beat-chip-group:last-of-type .beat-chip');
    await touch('touchStart', chip);
    await h.runTimers(500);
    await h.settle();
    assert.match(await menu(), /Rename/);
    await touch('touchEnd');
    await h.settle();
    assert.match(await menu(), /Rename/, 'the menu stays');
    await h.key('Escape');
    await h.passTime(1000);
  });

  test('the window is as high as what it holds: with no beats it is lower, also as a sheet', async () => {
    const height = () => h.evaluate(`document.getElementById('beat-strip').offsetHeight`);
    const removeAll = async () => { await h.evaluate(`window.__run('beat rm 2')`); await h.evaluate(`window.__run('beat rm 1')`); await h.settle(); await h.settle(); };
    await h.evaluate(`localStorage.setItem('mosfeteer.window.beats', JSON.stringify({ w: 420, h: 300 }))`);
    await h.open('low');
    if (await h.evaluate(`document.getElementById('beat-strip').hidden`)) await beats('toggleBeatStrip()');
    await h.settle();
    const desk = await height();
    await removeAll();
    assert.equal(await ed('c.beats.length'), 0);
    assert.ok(await height() < desk - 20, `${desk} px, then ${await height()} px`);
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await h.open('sheet');
    if (await h.evaluate(`document.getElementById('beat-strip').hidden`)) await beats('toggleBeatStrip()');
    await h.settle();
    await h.settle();
    const sheet = await height();
    await removeAll();
    assert.ok(await height() < sheet - 20, `${sheet} px, then ${await height()} px`);
    assert.ok(await h.evaluate(`document.querySelector('#beat-strip .floating-window-header').offsetHeight <= 40`));
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 850, deviceScaleFactor: 1, mobile: false });
    await h.settle();
  });

  test('the presenter has a bar for its keys, and a swipe steps', async () => {
    await h.open('talk');
    await beats('openPresenter(0)');
    await h.until(`!!document.querySelector('.presenter-frame svg')`);
    const index = () => ed('e.presenter?.index ?? null');
    const bar = () => h.evaluate(`document.getElementById('presenter').classList.contains('bar-shown')`);
    assert.equal(await bar(), true);
    await h.runTimers(3000);
    assert.equal(await bar(), false, 'it goes');
    const swipe = async (from, to) => {
      await h.gesture(async () => {
        await touch('touchStart', { x: from, y: 300 });
        for (let k = 1; k <= 4; k += 1) await touch('touchMove', { x: from + ((to - from) * k) / 4, y: 300 });
        await touch('touchEnd');
      });
      await h.settle();
    };
    await swipe(700, 400);
    assert.equal(await index(), 1);
    await swipe(400, 700);
    assert.equal(await index(), 0);
    const press = (name) => h.evaluate(`document.querySelector('[data-present="${name}"]').click()`);
    await press('next');
    assert.equal(await index(), 1, 'one step: the press is no click on the screen');
    await press('back');
    assert.equal(await index(), 0);
    await press('sketch');
    assert.equal(await h.evaluate(`document.querySelector('[data-present="eraser"]').hidden`), false);
    await h.runTimers(3000);
    assert.equal(await bar(), true, 'it stays when sketching');
    await press('sketch');
    await press('blank');
    assert.equal(await ed('e.presenter.blank'), true);
    await press('close');
    await h.until(`document.getElementById('presenter').hidden`);
  });
});
