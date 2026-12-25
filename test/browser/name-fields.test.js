/** Names in the fields of the windows: with their subscripts, as on the
 *  drawing (src/web/name-field.js). */

import { describe, before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { start, browserSkip } from './harness.js';
import { amplifier, modulator } from './fixtures.js';
import { Circuit } from '../../src/core/model.js';

const named = () => {
  const c = Circuit.fromJSON(amplifier());
  c.labelOf('VIN').text = 'V_{IN}';
  c.labelOf('VOUT').text = 'V_{OUT}';
  return c.toJSON();
};

describe('names in the fields', { skip: browserSkip() }, () => {
  let h;
  before(async () => { h = await start({ docs: { amp: named(), modulator: modulator() }, width: 1400, height: 900 }); });
  after(async () => { const errors = h.exceptions(); await h.stop(); assert.deepEqual(errors, []); });

  const openAnalysis = () => h.evaluate(`document.getElementById('analysis-dialog').hidden && document.getElementById('btn-analysis').click()`);
  const shown = (id) => h.evaluate(`document.querySelector('${id}').parentNode.querySelector('.name-field-text').innerHTML`);
  const rows = () => h.evaluate(`[...document.querySelectorAll('.name-list-row')].map((row) => row.innerHTML)`);

  test('the input, the output and the AC grounds show subscripts, and the list takes the mouse and the keys', async () => {
    await h.open('amp');
    await openAnalysis();
    await h.settle();
    assert.equal(await shown('#analysis-input'), 'V<sub>IN</sub>');
    assert.equal(await shown('#analysis-target'), 'V<sub>OUT</sub>');
    const mid = await h.evaluate(`(() => { const r = document.getElementById('analysis-input').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await h.tap(mid.x, mid.y);
    assert.deepEqual((await rows()).filter((row) => /IN|OUT/.test(row)), ['V<sub>IN</sub>', 'V<sub>OUT</sub>']);
    await h.evaluate(`window.__changes = 0; document.getElementById('analysis-input').addEventListener('change', () => { window.__changes += 1; })`);
    const index = (await rows()).indexOf('V<sub>OUT</sub>') + 1;
    const p = await h.evaluate(`(() => { const r = document.querySelectorAll('.name-list-row')[${index - 1}].getBoundingClientRect(); return { x: r.x + 10, y: r.y + r.height / 2 }; })()`);
    await h.tap(p.x, p.y);
    assert.equal(await shown('#analysis-input'), 'V<sub>OUT</sub>');
    assert.equal(await h.evaluate('window.__changes'), 1);
    assert.deepEqual(await rows(), [], 'a choice closes the list');
    // The keys: the list opens, a letter or an arrow moves, Enter takes, Escape does not close the window.
    const key = async (name) => { await h.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: name }); await h.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name }); };
    assert.equal(await h.evaluate('document.activeElement.id'), 'analysis-input');
    await key('Enter');
    const at = await h.evaluate(`[...document.querySelectorAll('.name-list-row')].findIndex((row) => row.classList.contains('active'))`);
    await key('ArrowUp');
    await key('Enter');
    assert.equal(await h.evaluate(`document.getElementById('analysis-input').selectedIndex`), at - 1);
    await key('ArrowDown');
    await key('Escape');
    assert.deepEqual(await rows(), []);
    assert.equal(await h.evaluate(`document.getElementById('analysis-dialog').hidden`), false);

    await h.evaluate(`document.getElementById('analysis-ac-grounds').value = 'V_{OUT}'`);
    assert.equal(await shown('#analysis-ac-grounds'), 'V<sub>OUT</sub>');
    await h.evaluate(`document.getElementById('analysis-ac-grounds').focus()`);
    assert.equal(await shown('#analysis-ac-grounds'), '', 'the text as typed is there to edit');
    await h.evaluate(`document.getElementById('analysis-ac-grounds').value = ''; document.activeElement.blur()`);
  });

  test('the pickers of a signal-flow diagram show coefficients with subscripts', async () => {
    await h.open('modulator');
    await openAnalysis();
    await h.settle();
    const options = await h.evaluate(`(async () => {
      const { sineSourceMarkup, sineSourceText } = await ${h.module('../core/analysis/signal-flow.js')};
      const { nameOption } = await ${h.module('name-field.js')};
      const option = nameOption('k_1', 'k_{1}', { before: 'from ' });
      const source = { id: 'U', name: 'v_{in}' };
      return [option.textContent, option.dataset.markup, sineSourceMarkup(source), sineSourceText(source)];
    })()`);
    assert.deepEqual(options, ['from k1', 'from k_{1}', 'Test sine into v_{in}', 'Test sine into vin']);
    assert.equal(await h.evaluate(`document.querySelectorAll('.name-field select').length > 5`), true);
  });

  test('a tap opens the list on a phone and a tap on a name takes it', async () => {
    await h.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await h.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await h.open('amp');
    await h.settle();
    await openAnalysis();
    await h.settle();
    const middle = (expression) => h.evaluate(`(() => { const r = ${expression}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const finger = async (p) => {
      await h.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
      await h.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await h.settle();
    };
    // The first touch gives the page the sizes for a finger: then it stays in place.
    await finger({ x: 60, y: 200 });
    await h.runTimers(200);
    await h.until(`document.documentElement.hasAttribute('data-touch')`);
    await h.settle();
    await finger(await middle(`document.getElementById('analysis-input')`));
    const list = await h.evaluate(`(() => { const r = document.querySelector('.name-list')?.getBoundingClientRect(); return r && { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`);
    assert.ok(list && list.top >= 0 && list.bottom <= 844 && list.left >= 0 && list.right <= 390, JSON.stringify(list));
    await finger(await middle(`[...document.querySelectorAll('.name-list-row')].find((row) => row.textContent === 'VOUT')`));
    assert.equal(await shown('#analysis-input'), 'V<sub>OUT</sub>');
    assert.deepEqual(await rows(), []);
  });
});
